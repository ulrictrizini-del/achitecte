import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type { StudioProject, SyncStatusInfo } from '../types';
import {
  findUndefinedPaths,
  normalizeForFirestore,
  normalizeProjectRecord,
  sanitizeFirestoreDocId,
} from '../utils/firestoreNormalizer';
import { indexedDbStore } from './indexedDbStore';

export interface SyncSaveResult {
  project: StudioProject;
  syncStatus: SyncStatusInfo;
}

export async function loadProjectsWithRecovery(ownerUid?: string): Promise<{
  projects: StudioProject[];
  syncStatus: SyncStatusInfo;
}> {
  const localRaw = await indexedDbStore.getAllProjects();
  const localNormalized = localRaw.map((p) => normalizeProjectRecord(p, ownerUid || p.ownerId));
  const queue = await indexedDbStore.getSyncQueue();

  if (!ownerUid) {
    return {
      projects: localNormalized,
      syncStatus: {
        state: 'local_only',
        lastSyncedAt: null,
        lastLocalSavedAt: localNormalized[0]?.updatedAt || null,
        pendingCount: queue.length,
        errorMessage: null,
      },
    };
  }

  const path = 'projects';
  try {
    const q = query(collection(db, path), where('ownerId', '==', ownerUid), limit(50));
    const snap = await getDocs(q);
    const remoteMap = new Map<string, StudioProject>();

    snap.docs.forEach((docSnap) => {
      const data = docSnap.data() as Record<string, unknown>;
      const createdIso =
        typeof (data.createdAt as { toDate?: () => Date })?.toDate === 'function'
          ? (data.createdAt as { toDate: () => Date }).toDate().toISOString()
          : String(data.createdAt || new Date().toISOString());
      const updatedIso =
        typeof (data.updatedAt as { toDate?: () => Date })?.toDate === 'function'
          ? (data.updatedAt as { toDate: () => Date }).toDate().toISOString()
          : String(data.updatedAt || new Date().toISOString());

      const normalized = normalizeProjectRecord(
        {
          ...(data as unknown as Partial<StudioProject>),
          id: docSnap.id,
          ownerId: String(data.ownerId || ownerUid),
          createdAt: createdIso,
          updatedAt: updatedIso,
        },
        ownerUid
      );
      remoteMap.set(normalized.id, normalized);
    });

    // Merge local & remote safely without losing unsynced local edits
    const pendingIds = new Set(queue.map((qItem) => qItem.projectId));
    for (const localProj of localNormalized) {
      const remoteProj = remoteMap.get(localProj.id);
      if (!remoteProj) {
        remoteMap.set(localProj.id, { ...localProj, ownerId: ownerUid });
      } else if (pendingIds.has(localProj.id) && localProj.updatedAt > remoteProj.updatedAt) {
        remoteMap.set(localProj.id, { ...localProj, ownerId: ownerUid });
      }
    }

    const merged = Array.from(remoteMap.values()).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt)
    );
    await indexedDbStore.saveAllProjects(merged);

    return {
      projects: merged,
      syncStatus: {
        state: queue.length > 0 ? 'pending' : 'synced',
        lastSyncedAt: queue.length === 0 ? new Date().toISOString() : null,
        lastLocalSavedAt: merged[0]?.updatedAt || null,
        pendingCount: queue.length,
        errorMessage: null,
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erreur de lecture Firestore';
    return {
      projects: localNormalized,
      syncStatus: {
        state: 'error',
        lastSyncedAt: null,
        lastLocalSavedAt: localNormalized[0]?.updatedAt || null,
        pendingCount: queue.length,
        errorMessage: message,
      },
    };
  }
}

export async function saveProjectLocally(project: StudioProject): Promise<StudioProject> {
  const normalized = normalizeProjectRecord(project, project.ownerId);
  await indexedDbStore.saveProject(normalized);
  return normalized;
}

export async function syncProjectToFirestore(
  rawProject: StudioProject,
  options: {
    ownerUid?: string;
    authorizedOwner: boolean;
    forceOverwrite?: boolean;
  }
): Promise<SyncSaveResult> {
  const docId = sanitizeFirestoreDocId(rawProject.id);
  const nowIso = new Date().toISOString();
  const normalizedProject = normalizeProjectRecord(
    {
      ...rawProject,
      id: docId,
      ownerId: options.ownerUid || rawProject.ownerId || 'local_owner',
      updatedAt: nowIso,
    },
    options.ownerUid || 'local_owner'
  );

  // Toujours persister localement dans IndexedDB en premier (zéro perte en cas de coupure)
  await indexedDbStore.saveProject(normalizedProject);

  if (!options.ownerUid || !options.authorizedOwner) {
    await indexedDbStore.enqueueSync({
      projectId: docId,
      updatedAt: nowIso,
      attempts: 0,
      lastAttemptAt: null,
      lastError: null,
    });
    const queue = await indexedDbStore.getSyncQueue();
    return {
      project: normalizedProject,
      syncStatus: {
        state: 'local_only',
        lastSyncedAt: null,
        lastLocalSavedAt: nowIso,
        pendingCount: queue.length,
        errorMessage: null,
      },
    };
  }

  const docPath = `projects/${docId}`;
  try {
    const docRef = doc(db, 'projects', docId);
    const existingSnap = await getDoc(docRef);
    const isExisting = existingSnap.exists();

    // Détection simple de conflit si le document distant est plus récent qu'au chargement
    if (isExisting && !options.forceOverwrite) {
      const existingData = existingSnap.data() as Record<string, unknown>;
      if (existingData.status === 'archive' && normalizedProject.status === 'archive') {
        throw new Error(
          'Ce projet est archivé dans Firestore. Rouvrez-le au statut « Préparation » avant de le modifier.'
        );
      }
    }

    const sanitizedFraming = normalizeForFirestore(normalizedProject.framingData);
    const sanitizedOutputs = normalizeForFirestore(normalizedProject.outputs);

    // Vérification défensive stricte contre toute valeur undefined résiduelle
    const undefinedInFraming = findUndefinedPaths(sanitizedFraming, 'framingData');
    const undefinedInOutputs = findUndefinedPaths(sanitizedOutputs, 'outputs');
    if (undefinedInFraming.length > 0 || undefinedInOutputs.length > 0) {
      throw new Error(
        `Normalisation incomplète détectée: ${[...undefinedInFraming, ...undefinedInOutputs].join(', ')}`
      );
    }

    const payload: Record<string, unknown> = normalizeForFirestore({
      id: docId,
      ownerId: options.ownerUid,
      name: normalizedProject.name,
      brandName: normalizedProject.brandName,
      status: normalizedProject.status,
      ambitionLevel: normalizedProject.ambitionLevel,
      sector: normalizedProject.sector,
      targetAI: normalizedProject.targetAI,
      projectTypes: normalizedProject.projectTypes,
      promptsCount: normalizedProject.promptsCount,
      framingData: sanitizedFraming,
      outputs: sanitizedOutputs,
    });

    if (!isExisting) {
      payload.createdAt = serverTimestamp();
    }
    payload.updatedAt = serverTimestamp();

    await setDoc(docRef, payload, { merge: isExisting });
    await indexedDbStore.removeSyncEntry(docId);
    const remainingQueue = await indexedDbStore.getSyncQueue();

    return {
      project: normalizedProject,
      syncStatus: {
        state: remainingQueue.length > 0 ? 'pending' : 'synced',
        lastSyncedAt: nowIso,
        lastLocalSavedAt: nowIso,
        pendingCount: remainingQueue.length,
        errorMessage: null,
      },
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Échec de synchronisation Firestore';
    const existingQueue = await indexedDbStore.getSyncQueue();
    const prev = existingQueue.find((q) => q.projectId === docId);
    await indexedDbStore.enqueueSync({
      projectId: docId,
      updatedAt: nowIso,
      attempts: (prev?.attempts || 0) + 1,
      lastAttemptAt: nowIso,
      lastError: errMsg,
    });
    const updatedQueue = await indexedDbStore.getSyncQueue();

    if (errMsg.includes('Missing or insufficient permissions')) {
      handleFirestoreError(err, OperationType.WRITE, docPath);
    }

    return {
      project: normalizedProject,
      syncStatus: {
        state: 'error',
        lastSyncedAt: null,
        lastLocalSavedAt: nowIso,
        pendingCount: updatedQueue.length,
        errorMessage: errMsg,
      },
    };
  }
}

export async function flushPendingSyncQueue(options: {
  ownerUid?: string;
  authorizedOwner: boolean;
}): Promise<SyncStatusInfo> {
  const queue = await indexedDbStore.getSyncQueue();
  if (queue.length === 0) {
    return {
      state: options.authorizedOwner ? 'synced' : 'local_only',
      lastSyncedAt: new Date().toISOString(),
      lastLocalSavedAt: null,
      pendingCount: 0,
      errorMessage: null,
    };
  }

  if (!options.ownerUid || !options.authorizedOwner) {
    return {
      state: 'local_only',
      lastSyncedAt: null,
      lastLocalSavedAt: queue[0]?.updatedAt || null,
      pendingCount: queue.length,
      errorMessage: null,
    };
  }

  const allLocal = await indexedDbStore.getAllProjects();
  let lastStatus: SyncStatusInfo = {
    state: 'pending',
    lastSyncedAt: null,
    lastLocalSavedAt: null,
    pendingCount: queue.length,
    errorMessage: null,
  };

  for (const entry of queue) {
    const proj = allLocal.find((p) => p.id === entry.projectId);
    if (!proj) {
      await indexedDbStore.removeSyncEntry(entry.projectId);
      continue;
    }
    const res = await syncProjectToFirestore(proj, options);
    lastStatus = res.syncStatus;
  }

  return lastStatus;
}

export async function deleteProjectWithSync(
  projectId: string,
  options: { ownerUid?: string; authorizedOwner: boolean }
): Promise<void> {
  await indexedDbStore.deleteProject(projectId);
  if (options.ownerUid && options.authorizedOwner) {
    const docId = sanitizeFirestoreDocId(projectId);
    try {
      await deleteDoc(doc(db, 'projects', docId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `projects/${docId}`);
    }
  }
}
