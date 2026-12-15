import type { AuditorSnapshot, CatalogItem, ProjectRecord, StudioTaskRecord } from '../types/studio';

const DB_NAME = 'ai_project_architect_studio_idb';
const DB_VERSION = 3;
const STORE_PROJECTS = 'projects';
const STORE_SYNC_QUEUE = 'sync_queue';
const STORE_CATALOG = 'catalog_items';
const STORE_AUDIT_SNAPSHOTS = 'audit_snapshots';
const STORE_TASKS = 'studio_tasks';

export interface SyncQueueEntry {
  projectId: string;
  updatedAt: string;
  attempts: number;
  lastAttemptAt: string | null;
  lastError: string | null;
}

const memProjects = new Map<string, ProjectRecord>();
const memQueue = new Map<string, SyncQueueEntry>();
const memCatalog = new Map<string, CatalogItem>();
const memSnapshots = new Map<string, AuditorSnapshot[]>();
const memTasks = new Map<string, StudioTaskRecord>();

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_SYNC_QUEUE)) {
        db.createObjectStore(STORE_SYNC_QUEUE, { keyPath: 'projectId' });
      }
      if (!db.objectStoreNames.contains(STORE_CATALOG)) {
        db.createObjectStore(STORE_CATALOG, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_AUDIT_SNAPSHOTS)) {
        db.createObjectStore(STORE_AUDIT_SNAPSHOTS, { keyPath: 'auditKey' });
      }
      if (!db.objectStoreNames.contains(STORE_TASKS)) {
        db.createObjectStore(STORE_TASKS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
}

export async function idbGetAllProjects(): Promise<ProjectRecord[]> {
  if (!hasIndexedDb()) return Array.from(memProjects.values());
  try {
    const db = await openDatabase();
    return await new Promise<ProjectRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECTS, 'readonly');
      const req = tx.objectStore(STORE_PROJECTS).getAll();
      req.onsuccess = () => resolve((req.result as ProjectRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return Array.from(memProjects.values());
  }
}

export async function idbPutProject(project: ProjectRecord): Promise<void> {
  memProjects.set(project.id, project);
  if (!hasIndexedDb()) return;
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECTS, 'readwrite');
      tx.objectStore(STORE_PROJECTS).put(project);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // memory fallback updated
  }
}

export async function idbPutAllProjects(projects: ProjectRecord[]): Promise<void> {
  for (const p of projects) memProjects.set(p.id, p);
  if (!hasIndexedDb()) return;
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECTS, 'readwrite');
      const store = tx.objectStore(STORE_PROJECTS);
      for (const p of projects) store.put(p);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // memory fallback updated
  }
}

export async function idbDeleteProject(projectId: string): Promise<void> {
  memProjects.delete(projectId);
  memQueue.delete(projectId);
  if (!hasIndexedDb()) return;
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_PROJECTS, STORE_SYNC_QUEUE], 'readwrite');
      tx.objectStore(STORE_PROJECTS).delete(projectId);
      tx.objectStore(STORE_SYNC_QUEUE).delete(projectId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function idbGetSyncQueue(): Promise<SyncQueueEntry[]> {
  if (!hasIndexedDb()) return Array.from(memQueue.values());
  try {
    const db = await openDatabase();
    return await new Promise<SyncQueueEntry[]>((resolve, reject) => {
      const tx = db.transaction(STORE_SYNC_QUEUE, 'readonly');
      const req = tx.objectStore(STORE_SYNC_QUEUE).getAll();
      req.onsuccess = () => resolve((req.result as SyncQueueEntry[]) || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return Array.from(memQueue.values());
  }
}

export async function idbPutSyncQueueEntry(entry: SyncQueueEntry): Promise<void> {
  memQueue.set(entry.projectId, entry);
  if (!hasIndexedDb()) return;
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SYNC_QUEUE, 'readwrite');
      tx.objectStore(STORE_SYNC_QUEUE).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function idbRemoveSyncQueueEntry(projectId: string): Promise<void> {
  memQueue.delete(projectId);
  if (!hasIndexedDb()) return;
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SYNC_QUEUE, 'readwrite');
      tx.objectStore(STORE_SYNC_QUEUE).delete(projectId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function idbGetCustomCatalog(): Promise<CatalogItem[]> {
  if (!hasIndexedDb()) return Array.from(memCatalog.values());
  try {
    const db = await openDatabase();
    return await new Promise<CatalogItem[]>((resolve, reject) => {
      const tx = db.transaction(STORE_CATALOG, 'readonly');
      const req = tx.objectStore(STORE_CATALOG).getAll();
      req.onsuccess = () => resolve((req.result as CatalogItem[]) || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return Array.from(memCatalog.values());
  }
}

export async function idbPutCustomCatalog(items: CatalogItem[]): Promise<void> {
  memCatalog.clear();
  for (const item of items) memCatalog.set(item.id, item);
  if (!hasIndexedDb()) return;
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_CATALOG, 'readwrite');
      const store = tx.objectStore(STORE_CATALOG);
      store.clear();
      for (const item of items) store.put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function idbSaveAuditSnapshot(
  auditKey: string,
  snapshot: AuditorSnapshot
): Promise<AuditorSnapshot[]> {
  const existing = await idbGetAuditSnapshots(auditKey);
  const updated = [snapshot, ...existing].slice(0, 15);
  memSnapshots.set(auditKey, updated);
  if (!hasIndexedDb()) return updated;
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_AUDIT_SNAPSHOTS, 'readwrite');
      tx.objectStore(STORE_AUDIT_SNAPSHOTS).put({ auditKey, snapshots: updated });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
  return updated;
}

export async function idbGetAuditSnapshots(auditKey: string): Promise<AuditorSnapshot[]> {
  if (!hasIndexedDb()) return memSnapshots.get(auditKey) || [];
  try {
    const db = await openDatabase();
    const record = await new Promise<{ auditKey: string; snapshots: AuditorSnapshot[] } | undefined>(
      (resolve, reject) => {
        const tx = db.transaction(STORE_AUDIT_SNAPSHOTS, 'readonly');
        const req = tx.objectStore(STORE_AUDIT_SNAPSHOTS).get(auditKey);
        req.onsuccess = () =>
          resolve(req.result as { auditKey: string; snapshots: AuditorSnapshot[] } | undefined);
        req.onerror = () => reject(req.error);
      }
    );
    return record?.snapshots || [];
  } catch {
    return memSnapshots.get(auditKey) || [];
  }
}

export async function idbGetAllTasks(): Promise<StudioTaskRecord[]> {
  if (!hasIndexedDb()) {
    return Array.from(memTasks.values()).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }
  try {
    const db = await openDatabase();
    const items = await new Promise<StudioTaskRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_TASKS, 'readonly');
      const req = tx.objectStore(STORE_TASKS).getAll();
      req.onsuccess = () => resolve((req.result as StudioTaskRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
    return items.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  } catch {
    return Array.from(memTasks.values()).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }
}

export async function idbPutTask(task: StudioTaskRecord): Promise<void> {
  memTasks.set(task.id, task);
  if (!hasIndexedDb()) return;
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_TASKS, 'readwrite');
      tx.objectStore(STORE_TASKS).put(task);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function idbDeleteTask(taskId: string): Promise<void> {
  memTasks.delete(taskId);
  if (!hasIndexedDb()) return;
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_TASKS, 'readwrite');
      tx.objectStore(STORE_TASKS).delete(taskId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}
