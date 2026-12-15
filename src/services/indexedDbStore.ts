import type { AuditorSnapshot, StudioProject } from '../types';
import {
  idbDeleteProject,
  idbGetAllProjects,
  idbGetAuditSnapshots,
  idbGetSyncQueue,
  idbPutAllProjects,
  idbPutProject,
  idbPutSyncQueueEntry,
  idbRemoveSyncQueueEntry,
  idbSaveAuditSnapshot,
  type SyncQueueEntry,
} from './offlineDb';

export type { SyncQueueEntry };

// Unification sur la base IndexedDB canonique (offlineDb v2) pour éviter tout VersionError
export const indexedDbStore = {
  getAllProjects: (): Promise<StudioProject[]> => idbGetAllProjects(),
  saveProject: (project: StudioProject): Promise<void> => idbPutProject(project),
  saveAllProjects: (projects: StudioProject[]): Promise<void> => idbPutAllProjects(projects),
  deleteProject: (projectId: string): Promise<void> => idbDeleteProject(projectId),
  enqueueSync: (entry: SyncQueueEntry): Promise<void> => idbPutSyncQueueEntry(entry),
  removeSyncEntry: (projectId: string): Promise<void> => idbRemoveSyncQueueEntry(projectId),
  getSyncQueue: (): Promise<SyncQueueEntry[]> => idbGetSyncQueue(),
  saveAuditSnapshot: (auditKey: string, snapshot: AuditorSnapshot): Promise<AuditorSnapshot[]> =>
    idbSaveAuditSnapshot(auditKey, snapshot),
  getAuditSnapshots: (auditKey: string): Promise<AuditorSnapshot[]> =>
    idbGetAuditSnapshots(auditKey),
};
