import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  auth,
  AUTHORIZED_OWNER_EMAIL,
  db,
  handleFirestoreError,
  isAuthorizedOwnerEmail,
  OperationType,
} from './firebase';
import type {
  ActivityLogEntry,
  CatalogItem,
  ProjectRecord,
  SyncConflictRecord,
  UserProfile,
} from '../types/studio';
import {
  findUndefinedPaths,
  normalizeForFirestore,
  normalizeProjectRecord,
  sanitizeFirestoreDocId,
} from '../utils/firestoreNormalizer';
import {
  idbDeleteProject,
  idbGetAllProjects,
  idbGetCustomCatalog,
  idbGetSyncQueue,
  idbPutAllProjects,
  idbPutCustomCatalog,
  idbPutProject,
  idbPutSyncQueueEntry,
  idbRemoveSyncQueueEntry,
} from './offlineDb';

export function ensureValidDocId(rawId: string, prefix = 'proj'): string {
  const sanitized = sanitizeFirestoreDocId(rawId);
  return sanitized || `${prefix}_${Date.now()}`;
}

function toIsoStringSafe(val: unknown): string {
  if (typeof (val as { toDate?: () => Date })?.toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === 'string' && val) return val;
  return new Date().toISOString();
}

export async function ensureUserProfile(): Promise<UserProfile | null> {
  const current = auth.currentUser;
  if (!current || !isAuthorizedOwnerEmail(current.email)) return null;

  const userRef = doc(db, 'users', current.uid);
  try {
    const snap = await getDoc(userRef);
    const nowIso = new Date().toISOString();
    if (snap.exists()) {
      const data = snap.data() as Record<string, unknown>;
      return {
        uid: current.uid,
        displayName: String(data.displayName || current.displayName || 'Propriétaire'),
        email: String(data.email || current.email || AUTHORIZED_OWNER_EMAIL),
        role: (data.role as UserProfile['role']) || 'admin',
        photoURL: data.photoURL ? String(data.photoURL) : current.photoURL || undefined,
        createdAt: toIsoStringSafe(data.createdAt),
        updatedAt: toIsoStringSafe(data.updatedAt),
      };
    }

    const payload = normalizeForFirestore({
      uid: current.uid,
      displayName: (current.displayName || 'Propriétaire Studio').slice(0, 120),
      email: current.email || AUTHORIZED_OWNER_EMAIL,
      role: 'admin',
      ...(current.photoURL ? { photoURL: current.photoURL.slice(0, 500) } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await setDoc(userRef, payload);

    return {
      uid: current.uid,
      displayName: (current.displayName || 'Propriétaire Studio').slice(0, 120),
      email: current.email || AUTHORIZED_OWNER_EMAIL,
      role: 'admin',
      photoURL: current.photoURL || undefined,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (err) {
    console.warn('ensureUserProfile fallback:', err);
    return {
      uid: current.uid,
      displayName: current.displayName || 'Propriétaire Studio',
      email: current.email || AUTHORIZED_OWNER_EMAIL,
      role: 'admin',
      photoURL: current.photoURL || undefined,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }
}

export async function loadProjectsHybridWithConflicts(
  uid: string,
  isOnline: boolean
): Promise<{ projects: ProjectRecord[]; conflicts: SyncConflictRecord[] }> {
  const isLocalOnlySession = !uid || uid === 'local_owner' || uid === 'local_guest' || !auth.currentUser;
  const localRaw = await idbGetAllProjects();
  const localList = localRaw
    .filter((p) => p.ownerId === uid || p.ownerId === 'local_guest' || p.ownerId === 'local_owner')
    .map((p) => normalizeProjectRecord({ ...p, ownerId: uid || 'local_owner' }, uid || 'local_owner'));

  if (!isOnline || isLocalOnlySession) {
    return {
      projects: localList.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      conflicts: [],
    };
  }

  try {
    const q = query(collection(db, 'projects'), where('ownerId', '==', uid), limit(60));
    const snap = await getDocs(q);
    const remoteMap = new Map<string, ProjectRecord>();

    snap.docs.forEach((docSnap) => {
      const data = docSnap.data() as Record<string, unknown>;
      const normalized = normalizeProjectRecord(
        {
          ...(data as unknown as Partial<ProjectRecord>),
          id: docSnap.id,
          ownerId: String(data.ownerId || uid),
          syncState: 'synced',
          createdAt: toIsoStringSafe(data.createdAt),
          updatedAt: toIsoStringSafe(data.updatedAt),
        },
        uid
      );
      remoteMap.set(normalized.id, normalized);
    });

    const queue = await idbGetSyncQueue();
    const pendingIds = new Set(queue.map((e) => e.projectId));
    const conflicts: SyncConflictRecord[] = [];
    const mergedMap = new Map<string, ProjectRecord>(remoteMap);

    for (const localProj of localList) {
      const remoteProj = remoteMap.get(localProj.id);
      if (!remoteProj) {
        mergedMap.set(localProj.id, { ...localProj, syncState: pendingIds.has(localProj.id) ? 'pending_sync' : 'local_only' });
      } else if (pendingIds.has(localProj.id)) {
        const diffMs = Math.abs(
          new Date(localProj.updatedAt).getTime() - new Date(remoteProj.updatedAt).getTime()
        );
        if (remoteProj.updatedAt > localProj.updatedAt && diffMs > 5000) {
          conflicts.push({
            projectId: localProj.id,
            localProject: localProj,
            remoteProject: remoteProj,
            detectedAt: new Date().toISOString(),
          });
        } else {
          mergedMap.set(localProj.id, { ...localProj, syncState: 'pending_sync' });
        }
      }
    }

    const merged = Array.from(mergedMap.values()).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt)
    );
    await idbPutAllProjects(merged);

    return { projects: merged, conflicts };
  } catch (err) {
    console.warn('Firestore loadProjectsHybrid fallback to IndexedDB:', err);
    return {
      projects: localList.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      conflicts: [],
    };
  }
}

export async function saveProjectHybrid(
  rawProject: ProjectRecord,
  uid: string | null,
  isOnline: boolean
): Promise<ProjectRecord> {
  const docId = ensureValidDocId(rawProject.id, 'proj');
  const nowIso = new Date().toISOString();
  const isRemoteEligible = Boolean(uid && uid !== 'local_owner' && uid !== 'local_guest' && auth.currentUser && isOnline);
  const ownerId = uid || rawProject.ownerId || 'local_owner';

  const normalizedProject = normalizeProjectRecord(
    {
      ...rawProject,
      id: docId,
      ownerId,
      updatedAt: nowIso,
      syncState: isRemoteEligible ? 'synced' : auth.currentUser ? 'pending_sync' : 'local_only',
    },
    ownerId
  );

  // Sauvegarde IndexedDB prioritaire
  await idbPutProject(normalizedProject);

  if (!isRemoteEligible || !uid) {
    await idbPutSyncQueueEntry({
      projectId: docId,
      updatedAt: nowIso,
      attempts: 0,
      lastAttemptAt: null,
      lastError: null,
    });
    return normalizedProject;
  }

  const docRef = doc(db, 'projects', docId);
  try {
    const existingSnap = await getDoc(docRef);
    const isExisting = existingSnap.exists();
    if (isExisting) {
      const existingData = existingSnap.data() as Record<string, unknown>;
      if (existingData.status === 'archive' && normalizedProject.status === 'archive') {
        throw new Error(
          'Ce projet est archivé dans Firestore. Rouvrez-le avant de le modifier.'
        );
      }
    }

    const sanitizedFraming = normalizeForFirestore(normalizedProject.framingData);
    const sanitizedOutputs = normalizeForFirestore(normalizedProject.outputs);

    const undefFraming = findUndefinedPaths(sanitizedFraming, 'framingData');
    const undefOutputs = findUndefinedPaths(sanitizedOutputs, 'outputs');
    if (undefFraming.length > 0 || undefOutputs.length > 0) {
      throw new Error(
        `Valeurs undefined résiduelles détectées : ${[...undefFraming, ...undefOutputs].join(', ')}`
      );
    }

    // Respect strict des clés autorisées dans firestore.rules (sans syncState)
    const firestorePayload: Record<string, unknown> = normalizeForFirestore({
      id: docId,
      ownerId: uid,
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
      firestorePayload.createdAt = serverTimestamp();
    }
    firestorePayload.updatedAt = serverTimestamp();

    await setDoc(docRef, firestorePayload, { merge: isExisting });
    await idbRemoveSyncQueueEntry(docId);

    const syncedRecord: ProjectRecord = { ...normalizedProject, syncState: 'synced' };
    await idbPutProject(syncedRecord);
    return syncedRecord;
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    await idbPutSyncQueueEntry({
      projectId: docId,
      updatedAt: nowIso,
      attempts: 1,
      lastAttemptAt: nowIso,
      lastError: errMsg,
    });
    const localErrorRecord: ProjectRecord = { ...normalizedProject, syncState: 'error' };
    await idbPutProject(localErrorRecord);

    if (errMsg.includes('Missing or insufficient permissions')) {
      handleFirestoreError(err, OperationType.WRITE, `projects/${docId}`);
    }
    throw err;
  }
}

export async function deleteProjectHybrid(
  projectId: string,
  uid: string | null,
  isOnline: boolean
): Promise<void> {
  await idbDeleteProject(projectId);
  if (uid && uid !== 'local_owner' && uid !== 'local_guest' && auth.currentUser && isOnline) {
    const docId = ensureValidDocId(projectId, 'proj');
    try {
      await deleteDoc(doc(db, 'projects', docId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `projects/${docId}`);
    }
  }
}

export async function syncPendingChanges(
  uid: string
): Promise<{ syncedCount: number; errorCount: number; conflictCount: number }> {
  const queue = await idbGetSyncQueue();
  if (queue.length === 0) {
    return { syncedCount: 0, errorCount: 0, conflictCount: 0 };
  }

  const allLocal = await idbGetAllProjects();
  let syncedCount = 0;
  let errorCount = 0;

  for (const entry of queue) {
    const localProj = allLocal.find((p) => p.id === entry.projectId);
    if (!localProj) {
      await idbRemoveSyncQueueEntry(entry.projectId);
      continue;
    }
    try {
      await saveProjectHybrid(localProj, uid, true);
      syncedCount++;
    } catch {
      errorCount++;
    }
  }

  return { syncedCount, errorCount, conflictCount: 0 };
}

export async function resolveSyncConflict(
  conflict: SyncConflictRecord,
  resolution: 'keep_local' | 'keep_remote' | 'merge',
  uid: string | null,
  isOnline: boolean
): Promise<ProjectRecord> {
  if (resolution === 'keep_remote') {
    const remote = normalizeProjectRecord({ ...conflict.remoteProject, syncState: 'synced' }, uid || undefined);
    await idbPutProject(remote);
    await idbRemoveSyncQueueEntry(remote.id);
    return remote;
  }

  if (resolution === 'merge') {
    const mergedRaw: ProjectRecord = normalizeProjectRecord(
      {
        ...conflict.remoteProject,
        ...conflict.localProject,
        framingData: {
          ...conflict.remoteProject.framingData,
          ...conflict.localProject.framingData,
        },
        outputs: {
          ...conflict.remoteProject.outputs,
          ...conflict.localProject.outputs,
        },
        updatedAt: new Date().toISOString(),
      },
      uid || undefined
    );
    return await saveProjectHybrid(mergedRaw, uid, isOnline);
  }

  return await saveProjectHybrid(conflict.localProject, uid, isOnline);
}

export async function loadCustomCatalogHybrid(
  isOnline: boolean,
  isAdminUser: boolean
): Promise<CatalogItem[]> {
  const localCatalog = await idbGetCustomCatalog();
  if (!isOnline || !auth.currentUser) return localCatalog;

  try {
    const q = isAdminUser
      ? query(collection(db, 'catalog_items'), limit(100))
      : query(collection(db, 'catalog_items'), where('isActive', '==', true), limit(100));
    const snap = await getDocs(q);
    const items: CatalogItem[] = snap.docs.map((docSnap) => {
      const data = docSnap.data() as Record<string, unknown>;
      return {
        id: docSnap.id,
        kind: (data.kind as CatalogItem['kind']) || 'tool',
        title: String(data.title || docSnap.id),
        category: String(data.category || 'general'),
        description: data.description ? String(data.description) : undefined,
        isActive: Boolean(data.isActive ?? true),
        sortOrder: Number(data.sortOrder ?? 0),
        metadata: (data.metadata as Record<string, unknown>) || {},
        updatedBy: String(data.updatedBy || 'admin'),
        createdAt: toIsoStringSafe(data.createdAt),
        updatedAt: toIsoStringSafe(data.updatedAt),
      };
    });
    await idbPutCustomCatalog(items);
    return items.sort((a, b) => a.sortOrder - b.sortOrder);
  } catch (err) {
    console.warn('loadCustomCatalogHybrid fallback:', err);
    return localCatalog;
  }
}

export async function saveCatalogItemHybrid(item: CatalogItem, uid: string): Promise<void> {
  const docId = ensureValidDocId(item.id, 'cat');
  const existingLocal = await idbGetCustomCatalog();
  const normalizedItem: CatalogItem = { ...item, id: docId, updatedBy: uid || 'local_owner' };
  const mergedLocal = [
    ...existingLocal.filter((c) => c.id !== docId),
    normalizedItem,
  ];
  await idbPutCustomCatalog(mergedLocal);

  if (!auth.currentUser || uid === 'local_owner' || uid === 'local_guest') {
    return;
  }

  const existingRef = doc(db, 'catalog_items', docId);
  const existingSnap = await getDoc(existingRef);
  const isExisting = existingSnap.exists();

  const payload = normalizeForFirestore({
    id: docId,
    kind: item.kind,
    title: item.title.slice(0, 160),
    category: item.category.slice(0, 120),
    ...(item.description ? { description: item.description.slice(0, 2000) } : {}),
    isActive: Boolean(item.isActive),
    sortOrder: Math.max(0, Math.floor(Number(item.sortOrder) || 0)),
    metadata: item.metadata || {},
    updatedBy: uid,
    createdAt: isExisting ? existingSnap.data()?.createdAt || serverTimestamp() : serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  await setDoc(existingRef, payload);
}

export async function deleteCatalogItemHybrid(itemId: string): Promise<void> {
  const docId = ensureValidDocId(itemId, 'cat');
  const existingLocal = await idbGetCustomCatalog();
  await idbPutCustomCatalog(existingLocal.filter((c) => c.id !== docId && c.id !== itemId));

  if (!auth.currentUser) {
    return;
  }
  await deleteDoc(doc(db, 'catalog_items', docId));
}

export async function loadRecentActivity(
  uid: string,
  _isAdminUser: boolean
): Promise<ActivityLogEntry[]> {
  if (!auth.currentUser || uid === 'local_owner' || uid === 'local_guest') {
    return [];
  }
  try {
    const q = query(
      collection(db, 'activity_logs'),
      where('userId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(25)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        userId: String(data.userId || uid),
        action: String(data.action || ''),
        entityType: String(data.entityType || ''),
        entityId: String(data.entityId || ''),
        details: String(data.details || ''),
        createdAt: toIsoStringSafe(data.createdAt),
      };
    });
  } catch {
    // Index composite ou absence d'activité : ne jamais bloquer l'UI
    return [];
  }
}

export async function logActivity(
  action: string,
  entityType: string,
  entityId: string,
  details: string
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !isAuthorizedOwnerEmail(user.email)) return;

  const logId = `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  try {
    await setDoc(
      doc(db, 'activity_logs', logId),
      normalizeForFirestore({
        id: logId,
        userId: user.uid,
        action: action.slice(0, 120),
        entityType: entityType.slice(0, 60),
        entityId: ensureValidDocId(entityId, 'ent'),
        details: details.slice(0, 500),
        createdAt: serverTimestamp(),
      })
    );
  } catch {
    // Journalisation non bloquante
  }
}
