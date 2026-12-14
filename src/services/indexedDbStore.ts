import type { AuditorSnapshot, StudioProject } from '../types';

const DB_NAME = 'ai_project_architect_studio_idb';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';
const STORE_SYNC_QUEUE = 'sync_queue';
const STORE_AUDIT_SNAPSHOTS = 'audit_snapshots';

export interface SyncQueueEntry {
  projectId: string;
  updatedAt: string;
  attempts: number;
  lastAttemptAt: string | null;
  lastError: string | null;
}

const memoryFallbackProjects = new Map<string, StudioProject>();
const memoryFallbackQueue = new Map<string, SyncQueueEntry>();
const memoryFallbackSnapshots = new Map<string, AuditorSnapshot[]>();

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
      if (!db.objectStoreNames.contains(STORE_AUDIT_SNAPSHOTS)) {
        db.createObjectStore(STORE_AUDIT_SNAPSHOTS, { keyPath: 'auditKey' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
}

export const indexedDbStore = {
  async getAllProjects(): Promise<StudioProject[]> {
    if (!hasIndexedDb()) {
      return Array.from(memoryFallbackProjects.values());
    }
    try {
      const db = await openDatabase();
      return await new Promise<StudioProject[]>((resolve, reject) => {
        const tx = db.transaction(STORE_PROJECTS, 'readonly');
        const store = tx.objectStore(STORE_PROJECTS);
        const req = store.getAll();
        req.onsuccess = () => resolve((req.result as StudioProject[]) || []);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return Array.from(memoryFallbackProjects.values());
    }
  },

  async saveProject(project: StudioProject): Promise<void> {
    memoryFallbackProjects.set(project.id, project);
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
      // memory fallback already updated
    }
  },

  async saveAllProjects(projects: StudioProject[]): Promise<void> {
    for (const p of projects) {
      memoryFallbackProjects.set(p.id, p);
    }
    if (!hasIndexedDb()) return;
    try {
      const db = await openDatabase();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_PROJECTS, 'readwrite');
        const store = tx.objectStore(STORE_PROJECTS);
        for (const p of projects) {
          store.put(p);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // memory fallback already updated
    }
  },

  async deleteProject(projectId: string): Promise<void> {
    memoryFallbackProjects.delete(projectId);
    memoryFallbackQueue.delete(projectId);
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
  },

  async enqueueSync(entry: SyncQueueEntry): Promise<void> {
    memoryFallbackQueue.set(entry.projectId, entry);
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
  },

  async removeSyncEntry(projectId: string): Promise<void> {
    memoryFallbackQueue.delete(projectId);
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
  },

  async getSyncQueue(): Promise<SyncQueueEntry[]> {
    if (!hasIndexedDb()) {
      return Array.from(memoryFallbackQueue.values());
    }
    try {
      const db = await openDatabase();
      return await new Promise<SyncQueueEntry[]>((resolve, reject) => {
        const tx = db.transaction(STORE_SYNC_QUEUE, 'readonly');
        const req = tx.objectStore(STORE_SYNC_QUEUE).getAll();
        req.onsuccess = () => resolve((req.result as SyncQueueEntry[]) || []);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return Array.from(memoryFallbackQueue.values());
    }
  },

  async saveAuditSnapshot(auditKey: string, snapshot: AuditorSnapshot): Promise<AuditorSnapshot[]> {
    const existing = await this.getAuditSnapshots(auditKey);
    const updated = [snapshot, ...existing].slice(0, 15);
    memoryFallbackSnapshots.set(auditKey, updated);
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
  },

  async getAuditSnapshots(auditKey: string): Promise<AuditorSnapshot[]> {
    if (!hasIndexedDb()) {
      return memoryFallbackSnapshots.get(auditKey) || [];
    }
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
      return memoryFallbackSnapshots.get(auditKey) || [];
    }
  },
};
