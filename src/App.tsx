import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Boxes,
  CheckCircle2,
  Clock,
  Compass,
  Cpu,
  CreditCard,
  FileText,
  FolderKanban,
  FolderPlus,
  Hammer,
  LayoutDashboard,
  ListTodo,
  LogOut,
  Megaphone,
  Menu,
  Moon,
  Plug,
  RefreshCw,
  Rocket,
  ScanSearch,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  TrendingUp,
  Unlock,
  Wifi,
  WifiOff,
  Wrench,
  X,
} from 'lucide-react';
import {
  ActivityLogEntry,
  CatalogItem,
  ContextTransferPayload,
  ProjectRecord,
  StudioModuleId,
  SyncConflictRecord,
  ToolServiceItem,
  UserProfile,
} from './types/studio';
import {
  auth,
  AUTHORIZED_OWNER_EMAIL,
  googleProvider,
  isAuthorizedOwnerEmail,
  isOpenAccessEnabled,
  setOpenAccessEnabled,
  testFirestoreConnection,
} from './services/firebase';
import { authorizedApiGet } from './services/apiClient';
import { idbPutProject } from './services/offlineDb';
import {
  deleteProjectHybrid,
  ensureUserProfile,
  ensureValidDocId,
  loadCustomCatalogHybrid,
  loadProjectsHybridWithConflicts,
  loadRecentActivity,
  logActivity,
  resolveSyncConflict,
  saveProjectHybrid,
  syncPendingChanges,
} from './services/projectSyncService';
import { createBlankProject } from './engines/studioEngine';
import { instantiateProjectFromTemplate, ProjectTemplate } from './data/projectTemplates';
import { normalizeProjectRecord } from './utils/firestoreNormalizer';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { useInactivityTimeout } from './hooks/useInactivityTimeout';
import { PWAInstallButton } from './components/PWAInstallButton';
import { LoginView } from './components/LoginView';
import { DashboardView } from './components/DashboardView';
import { FramingStudio } from './components/FramingStudio';
import { ArchitectureAndPromptView } from './components/ArchitectureAndPromptView';
import { MarketingAndDossierView } from './components/MarketingAndDossierView';
import { LibrariesView } from './components/LibrariesView';
import { AdminAndSettingsView } from './components/AdminAndSettingsView';
import { AppBuilderHubView } from './components/AppBuilderHubView';
import { IntegrationCenterView } from './components/IntegrationCenterView';
import { DeploymentCenterView } from './components/DeploymentCenterView';
import { ProjectAuditorView } from './components/ProjectAuditorView';
import { PaymentArchitectPanel } from './components/PaymentArchitectPanel';
import { GlobalTaskBar } from './components/GlobalTaskBar';
import { TaskManagerView } from './components/TaskManagerView';
import { AiDiagnosticsPanel } from './components/AiDiagnosticsPanel';
import { GrowthCenterView } from './components/GrowthCenterView';
import { ContextTransferModal } from './components/ContextTransferModal';
import { createInitialGrowthCenter } from './utils/firestoreNormalizer';

type NavSection =
  | 'dashboard'
  | 'projects'
  | 'framing'
  | 'library_types'
  | 'library_tools'
  | 'library_architectures'
  | 'architecture'
  | 'prompts'
  | 'builder_hub'
  | 'integration_center'
  | 'deployment_center'
  | 'auditor'
  | 'guides'
  | 'marketing'
  | 'dossier'
  | 'growth_center'
  | 'admin'
  | 'settings'
  | 'payments'
  | 'tasks'
  | 'ai_diagnostics';

interface NavGroup {
  label: string;
  items: Array<{ id: NavSection; label: string; icon: React.ReactNode }>;
}

const MODULE_TO_SECTION: Record<StudioModuleId, NavSection> = {
  dashboard: 'dashboard',
  framing: 'framing',
  architecture: 'architecture',
  prompts: 'prompts',
  builder_hub: 'builder_hub',
  integrations: 'integration_center',
  deployment: 'deployment_center',
  auditor: 'auditor',
  growth_center: 'growth_center',
  history: 'projects',
  payments: 'payments',
};

const PROJECT_WORKFLOW_SECTIONS = new Set<NavSection>([
  'framing',
  'architecture',
  'payments',
  'prompts',
  'builder_hub',
  'integration_center',
  'deployment_center',
  'auditor',
  'guides',
  'marketing',
  'dossier',
  'growth_center',
]);

export function App() {
  const isOnline = useOnlineStatus();
  const [authLoading, setAuthLoading] = useState(true);
  const [openAccessMode, setOpenAccessMode] = useState<boolean>(() => isOpenAccessEnabled());
  const [openBannerDismissed, setOpenBannerDismissed] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [section, setSection] = useState<NavSection>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [customCatalog, setCustomCatalog] = useState<CatalogItem[]>([]);
  const [activities, setActivities] = useState<ActivityLogEntry[]>([]);
  const [syncMessage, setSyncMessage] = useState<string>('Synchronisé');
  const [syncConflicts, setSyncConflicts] = useState<SyncConflictRecord[]>([]);
  const [isSyncing, setIsSyncing] = useState(false);
  const [sessionNotice, setSessionNotice] = useState<string>('');
  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [pendingTransfer, setPendingTransfer] = useState<ContextTransferPayload | null>(null);

  const [sessionTimeoutMinutes, setSessionTimeoutMinutes] = useState<number>(() => {
    const saved = localStorage.getItem('studio_inactivity_timeout_min');
    const parsed = saved ? Number(saved) : 30;
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 30;
  });

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    return localStorage.getItem('studio_dark_mode') === '1';
  });

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((type: 'success' | 'error', text: string) => {
    setToast({ type, text });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 4200);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    localStorage.setItem('studio_dark_mode', darkMode ? '1' : '0');
  }, [darkMode]);

  const effectiveUid = useMemo(() => {
    if (firebaseUser && firebaseUser.emailVerified && isAuthorizedOwnerEmail(firebaseUser.email)) {
      return firebaseUser.uid;
    }
    return openAccessMode ? 'local_owner' : '';
  }, [firebaseUser, openAccessMode]);

  const handleChangeSessionTimeout = (minutes: number) => {
    setSessionTimeoutMinutes(minutes);
    localStorage.setItem('studio_inactivity_timeout_min', String(minutes));
  };

  const refreshWorkspace = useCallback(
    async (uid: string, onlineState: boolean) => {
      if (!uid) return;
      setIsSyncing(true);
      const isCloudSession = Boolean(uid !== 'local_owner' && auth.currentUser);
      try {
        const [{ projects: loadedProjects, conflicts }, catalog, logs] = await Promise.all([
          loadProjectsHybridWithConflicts(uid, onlineState && isCloudSession),
          loadCustomCatalogHybrid(onlineState && isCloudSession, true),
          onlineState && isCloudSession ? loadRecentActivity(uid, true) : Promise.resolve([]),
        ]);
        const normalizedList = loadedProjects.map((p) => normalizeProjectRecord(p, uid));
        setProjects(normalizedList);
        setSyncConflicts(conflicts);
        setCustomCatalog(catalog);
        setActivities(logs);
        setActiveProjectId((prev) =>
          prev && normalizedList.some((p) => p.id === prev)
            ? prev
            : normalizedList[0]?.id || null
        );
        if (conflicts.length > 0) {
          setSyncMessage(`${conflicts.length} conflit(s) de synchro à résoudre`);
        } else if (!isCloudSession) {
          setSyncMessage('Sauvegarde locale IndexedDB');
        } else if (!onlineState) {
          setSyncMessage('Données conservées localement');
        } else if (normalizedList.some((p) => p.syncState === 'error')) {
          setSyncMessage('Échec de synchronisation');
        } else if (
          normalizedList.some((p) => p.syncState === 'pending' || p.syncState === 'pending_sync')
        ) {
          setSyncMessage('Synchronisation en attente');
        } else {
          setSyncMessage('Synchronisé avec Firestore');
        }
      } finally {
        setIsSyncing(false);
      }
    },
    []
  );

  // Surveillance Auth Firebase avec support Mode Accès Libre temporaire
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setAuthLoading(true);
      if (!user) {
        setFirebaseUser(null);
        if (isOpenAccessEnabled()) {
          const now = new Date().toISOString();
          setUserProfile({
            uid: 'local_owner',
            displayName: 'Mode Accès Libre',
            email: AUTHORIZED_OWNER_EMAIL,
            role: 'admin',
            createdAt: now,
            updatedAt: now,
          });
          setSessionNotice('');
          if (isOnline) {
            await authorizedApiGet('/api/auth/session').catch(() => undefined);
          }
          await refreshWorkspace('local_owner', isOnline);
        } else {
          setUserProfile(null);
          setProjects([]);
          setActivities([]);
          setSyncConflicts([]);
        }
        setAuthLoading(false);
        return;
      }

      if (!isAuthorizedOwnerEmail(user.email)) {
        await signOut(auth).catch(() => undefined);
        setSessionNotice(
          `Accès refusé : le compte ${user.email || 'inconnu'} n'est pas le propriétaire autorisé.`
        );
        setFirebaseUser(null);
        if (!isOpenAccessEnabled()) {
          setUserProfile(null);
        }
        setAuthLoading(false);
        return;
      }

      setFirebaseUser(user);

      if (!user.emailVerified && !isOpenAccessEnabled()) {
        setAuthLoading(false);
        return;
      }

      try {
        const profile = await ensureUserProfile();
        setUserProfile(profile);
        setSessionNotice('');

        if (isOnline) {
          await testFirestoreConnection();
          await authorizedApiGet('/api/auth/session').catch(() => undefined);
          await syncPendingChanges(user.uid);
        }

        await refreshWorkspace(user.uid, isOnline);
      } catch (err) {
        console.error('Erreur initialisation session:', err);
        await refreshWorkspace(user.uid, false).catch(() => undefined);
      } finally {
        setAuthLoading(false);
      }
    });

    return () => unsub();
  }, [isOnline, refreshWorkspace]);

  // Synchro automatique au retour en ligne pour sessions Google authentifiées
  useEffect(() => {
    if (isOnline && firebaseUser && firebaseUser.emailVerified && isAuthorizedOwnerEmail(firebaseUser.email)) {
      syncPendingChanges(firebaseUser.uid)
        .then((res) => {
          if (res.syncedCount > 0) {
            setSyncMessage(`Synchronisé avec Firestore (${res.syncedCount} envoyé(s))`);
          }
          return refreshWorkspace(firebaseUser.uid, true);
        })
        .catch(() => undefined);
    } else if (!isOnline && effectiveUid) {
      setSyncMessage('Données conservées localement');
    }
  }, [isOnline, firebaseUser, effectiveUid, refreshWorkspace]);

  // Déconnexion automatique après inactivité (uniquement quand sécurité Google active)
  const handleTimeoutLogout = useCallback(async () => {
    setSessionNotice(
      'Votre session a été verrouillée automatiquement après inactivité pour protéger votre espace.'
    );
    await signOut(auth).catch(() => undefined);
  }, []);

  const inactivity = useInactivityTimeout({
    enabled: Boolean(
      !openAccessMode &&
        firebaseUser &&
        firebaseUser.emailVerified &&
        isAuthorizedOwnerEmail(firebaseUser.email)
    ),
    timeoutMinutes: sessionTimeoutMinutes,
    onTimeout: handleTimeoutLogout,
  });

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || null,
    [projects, activeProjectId]
  );

  const customTools: ToolServiceItem[] = useMemo(() => {
    return customCatalog
      .filter((item) => item.kind === 'tool' && item.isActive)
      .map((item) => {
        const meta = item.metadata || {};
        return {
          id: item.id,
          name: item.title,
          category: (meta.category as ToolServiceItem['category']) || 'backend',
          functionSummary: item.description || String(meta.functionSummary || 'Outil personnalisé'),
          pricingTier: (meta.pricingTier as ToolServiceItem['pricingTier']) || 'freemium',
          hostingMode: (meta.hostingMode as ToolServiceItem['hostingMode']) || 'cloud',
          buildApproach: (meta.buildApproach as ToolServiceItem['buildApproach']) || 'code',
          pros: Array.isArray(meta.pros) ? (meta.pros as string[]) : ['Configuré par l’administrateur'],
          cons: Array.isArray(meta.cons) ? (meta.cons as string[]) : [],
          difficulty: (meta.difficulty as ToolServiceItem['difficulty']) || 'Intermédiaire',
          estimatedCost: String(meta.estimatedCost || 'Variable'),
          geoAvailability: String(meta.geoAvailability || 'Mondial'),
          freeTierLimits: String(meta.freeTierLimits || 'Voir documentation officielle'),
          apiIntegration: String(meta.apiIntegration || 'REST / SDK'),
          compatibleWith: Array.isArray(meta.compatibleWith) ? (meta.compatibleWith as string[]) : [],
          officialUrl: String(meta.officialUrl || ''),
        };
      });
  }, [customCatalog]);

  const pendingSyncCount = useMemo(
    () =>
      projects.filter(
        (p) => p.syncState === 'pending' || p.syncState === 'pending_sync' || p.syncState === 'error'
      ).length,
    [projects]
  );

  const handleSaveProject = useCallback(
    async (projectToSave: ProjectRecord) => {
      if (!effectiveUid) return;
      const normalized = normalizeProjectRecord(
        {
          ...projectToSave,
          id: ensureValidDocId(projectToSave.id, 'proj'),
          ownerId: effectiveUid,
        },
        effectiveUid
      );
      setIsSyncing(true);
      try {
        const isCloud = Boolean(firebaseUser && effectiveUid !== 'local_owner');
        const saved = await saveProjectHybrid(normalized, effectiveUid, isOnline && isCloud);
        setProjects((prev) => {
          const exists = prev.some((p) => p.id === saved.id);
          return exists ? prev.map((p) => (p.id === saved.id ? saved : p)) : [saved, ...prev];
        });
        setSyncMessage(
          saved.syncState === 'synced'
            ? 'Synchronisé avec Firestore'
            : saved.syncState === 'error'
            ? 'Échec de synchronisation'
            : !isCloud
            ? 'Sauvegarde locale IndexedDB'
            : isOnline
            ? 'Synchronisation en attente'
            : 'Données conservées localement'
        );
      } catch (err) {
        console.error('Erreur sauvegarde projet:', err);
        setSyncMessage('Échec de synchronisation');
      } finally {
        setIsSyncing(false);
      }
    },
    [effectiveUid, firebaseUser, isOnline]
  );

  const handleChangeProject = useCallback(
    (updated: ProjectRecord) => {
      const targetUid = effectiveUid || updated.ownerId || 'local_owner';
      const normalized = normalizeProjectRecord(updated, targetUid);
      setProjects((prev) => prev.map((p) => (p.id === normalized.id ? normalized : p)));
      // Persistance immédiate locale pour éviter toute perte si l'utilisateur quitte l'onglet
      void idbPutProject(normalized);
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        void handleSaveProject(normalized);
      }, 900);
    },
    [effectiveUid, handleSaveProject]
  );

  const handleCreateProject = useCallback(
    async (initialType?: string) => {
      const uid = effectiveUid || 'local_owner';
      const blank = createBlankProject(
        uid,
        initialType ? `Nouveau Projet (${initialType})` : 'Nouveau Projet Numérique'
      );
      if (initialType) {
        blank.projectTypes = [initialType];
        blank.framingData.projectTypes = [initialType];
      }
      const normalized = normalizeProjectRecord(blank, uid);
      setProjects((prev) => [normalized, ...prev]);
      setActiveProjectId(normalized.id);
      setSection('framing');
      await handleSaveProject(normalized);
      if (firebaseUser) {
        await logActivity('Création projet', 'project', normalized.id, normalized.name);
        const logs = await loadRecentActivity(firebaseUser.uid, true);
        setActivities(logs);
      }
      showToast('success', `Dossier « ${normalized.name} » créé.`);
    },
    [effectiveUid, firebaseUser, handleSaveProject, showToast]
  );

  const handleCreateFromTemplate = useCallback(
    async (tpl: ProjectTemplate) => {
      const uid = effectiveUid || 'local_owner';
      const created = instantiateProjectFromTemplate(tpl, uid);
      setProjects((prev) => [created, ...prev]);
      setActiveProjectId(created.id);
      setSection('framing');
      await handleSaveProject(created);
      showToast('success', `Modèle « ${tpl.title} » prêt à configurer.`);
    },
    [effectiveUid, handleSaveProject, showToast]
  );

  const handleDuplicateProject = async (source: ProjectRecord) => {
    const uid = effectiveUid || 'local_owner';
    const now = new Date().toISOString();
    const copy = normalizeProjectRecord(
      {
        ...source,
        id: ensureValidDocId(`proj_${Date.now()}`),
        name: `${source.name} (Copie)`,
        status: 'preparation',
        framingData: {
          ...source.framingData,
          identity: {
            ...source.framingData.identity,
            name: `${source.framingData.identity.name} (Copie)`,
          },
        },
        createdAt: now,
        updatedAt: now,
      },
      uid
    );
    await handleSaveProject(copy);
    setActiveProjectId(copy.id);
    if (firebaseUser) {
      await logActivity('Duplication projet', 'project', copy.id, copy.name);
    }
    showToast('success', `Projet dupliqué : ${copy.name}`);
  };

  const handleArchiveProject = async (proj: ProjectRecord) => {
    const updated = normalizeProjectRecord(
      {
        ...proj,
        status: proj.status === 'archive' ? 'preparation' : 'archive',
        updatedAt: new Date().toISOString(),
      },
      proj.ownerId
    );
    await handleSaveProject(updated);
    if (firebaseUser) {
      await logActivity(
        updated.status === 'archive' ? 'Archivage projet' : 'Désarchivage projet',
        'project',
        updated.id,
        updated.name
      );
    }
    showToast(
      'success',
      updated.status === 'archive' ? 'Projet archivé.' : 'Projet désarchivé.'
    );
  };

  const handleDeleteProject = async (projectId: string) => {
    const uid = effectiveUid || 'local_owner';
    await deleteProjectHybrid(projectId, uid, isOnline && Boolean(firebaseUser));
    setProjects((prev) => prev.filter((p) => p.id !== projectId));
    if (activeProjectId === projectId) {
      setActiveProjectId(null);
    }
    if (firebaseUser) {
      await logActivity('Suppression projet', 'project', projectId, projectId);
    }
    showToast('success', 'Dossier supprimé.');
  };

  const handleManualSync = async () => {
    if (!effectiveUid) return;
    if (!firebaseUser) {
      await refreshWorkspace('local_owner', false);
      showToast('success', 'Dossiers locaux vérifiés dans IndexedDB.');
      return;
    }
    if (!isOnline) return;
    setIsSyncing(true);
    try {
      const res = await syncPendingChanges(firebaseUser.uid);
      await refreshWorkspace(firebaseUser.uid, true);
      setSyncMessage(
        res.conflictCount > 0
          ? `${res.conflictCount} conflit(s) détecté(s)`
          : res.errorCount > 0
          ? 'Échec de synchronisation'
          : `Synchronisé avec Firestore (${res.syncedCount} envoyé(s))`
      );
      showToast('success', 'Synchronisation cloud effectuée.');
    } catch {
      setSyncMessage('Échec de synchronisation');
      showToast('error', 'Erreur lors de la synchronisation cloud.');
    } finally {
      setIsSyncing(false);
    }
  };

  const handleResolveConflict = async (
    conflict: SyncConflictRecord,
    resolution: 'keep_local' | 'keep_remote' | 'merge'
  ) => {
    if (!effectiveUid) return;
    setIsSyncing(true);
    try {
      const resolved = await resolveSyncConflict(
        conflict,
        resolution,
        effectiveUid,
        isOnline && Boolean(firebaseUser)
      );
      setProjects((prev) => prev.map((p) => (p.id === resolved.id ? resolved : p)));
      setSyncConflicts((prev) => prev.filter((c) => c.projectId !== conflict.projectId));
      if (firebaseUser) {
        await logActivity('Résolution conflit synchro', 'project', resolved.id, resolution);
      }
      setSyncMessage('Synchronisé avec Firestore');
    } finally {
      setIsSyncing(false);
    }
  };

  const handleImportProjectsBackup = async (imported: ProjectRecord[]) => {
    const uid = effectiveUid || 'local_owner';
    for (const item of imported) {
      const normalized = normalizeProjectRecord(
        {
          ...item,
          id: ensureValidDocId(item.id, 'proj'),
          ownerId: uid,
          updatedAt: new Date().toISOString(),
        },
        uid
      );
      await handleSaveProject(normalized);
    }
    await refreshWorkspace(uid, isOnline);
  };

  const handleForceSignOut = async () => {
    await signOut(auth).catch(() => undefined);
    if (!openAccessMode) {
      setSessionNotice('Vous avez été déconnecté. Reconnectez-vous avec Google pour continuer.');
    } else {
      showToast('success', 'Session Google fermée (Mode Accès Libre maintenu).');
    }
  };

  const handleStartGoogleSignIn = async () => {
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      if (!isAuthorizedOwnerEmail(cred.user.email)) {
        await signOut(auth).catch(() => undefined);
        showToast(
          'error',
          `Accès refusé pour ${cred.user.email || 'ce compte'}. Propriétaire attendu : ${AUTHORIZED_OWNER_EMAIL}`
        );
        return;
      }
      showToast('success', 'Compte Google connecté : synchronisation Firestore active.');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Connexion Google annulée.');
    }
  };

  const handleToggleOpenAccess = (enabled: boolean) => {
    setOpenAccessEnabled(enabled);
    setOpenAccessMode(enabled);
    if (enabled) {
      const now = new Date().toISOString();
      if (!firebaseUser) {
        setUserProfile({
          uid: 'local_owner',
          displayName: 'Mode Accès Libre',
          email: AUTHORIZED_OWNER_EMAIL,
          role: 'admin',
          createdAt: now,
          updatedAt: now,
        });
        void refreshWorkspace('local_owner', isOnline);
      }
      showToast('success', 'Mode Accès Libre temporaire activé.');
    } else {
      if (!firebaseUser) {
        setSessionNotice('Sécurité Google réactivée : connectez-vous pour accéder au studio.');
      } else {
        showToast('success', 'Sécurité Google stricte réactivée.');
      }
    }
  };

  const handleConfirmContextTransfer = async (payload: ContextTransferPayload) => {
    const targetProject =
      projects.find((p) => p.id === payload.projectId) || activeProject || null;
    if (targetProject) {
      let next = targetProject;
      const data = payload.data || {};

      if (payload.targetModule === 'prompts') {
        const currentGoals = targetProject.framingData.existingProject.updateGoals || '';
        const injectedNote =
          typeof data.updateGoalPatch === 'string' && data.updateGoalPatch.trim()
            ? data.updateGoalPatch.trim()
            : typeof data.paymentSummary === 'string' && data.paymentSummary.trim()
            ? `Intégrer l’architecture de paiement : ${data.paymentSummary}`
            : payload.previewText;
        const mergedGoals = currentGoals.includes(injectedNote)
          ? currentGoals
          : [currentGoals, injectedNote].filter(Boolean).join('\n\n');
        next = {
          ...targetProject,
          framingData: {
            ...targetProject.framingData,
            existingProject: {
              ...targetProject.framingData.existingProject,
              isExisting: true,
              updateGoals: mergedGoals,
            },
          },
        };
      } else if (payload.targetModule === 'growth_center') {
        const currentGrowth = targetProject.outputs.growthCenter || createInitialGrowthCenter();
        next = {
          ...targetProject,
          outputs: {
            ...targetProject.outputs,
            growthCenter: {
              ...currentGrowth,
              targetUrl:
                typeof data.targetUrl === 'string' && data.targetUrl.trim()
                  ? data.targetUrl.trim()
                  : currentGrowth.targetUrl,
              lastUpdatedAt: new Date().toISOString(),
            },
          },
        };
      } else if (payload.targetModule === 'integrations') {
        const adapterNote =
          Array.isArray(data.enabledAdapters) && data.enabledAdapters.length > 0
            ? `Passerelles activées : ${(data.enabledAdapters as string[]).join(', ')}`
            : payload.summary;
        next = {
          ...targetProject,
          outputs: {
            ...targetProject.outputs,
            integrationCenter: {
              ...targetProject.outputs.integrationCenter,
              lastUpdatedAt: new Date().toISOString(),
            },
          },
          framingData: {
            ...targetProject.framingData,
            existingProject: {
              ...targetProject.framingData.existingProject,
              updateGoals: [targetProject.framingData.existingProject.updateGoals, adapterNote]
                .filter(Boolean)
                .join('\n'),
            },
          },
        };
      }

      const uid = effectiveUid || targetProject.ownerId || 'local_owner';
      const normalized = normalizeProjectRecord(
        { ...next, updatedAt: new Date().toISOString() },
        uid
      );
      setProjects((prev) => prev.map((p) => (p.id === normalized.id ? normalized : p)));
      setActiveProjectId(normalized.id);
      void idbPutProject(normalized);
      await handleSaveProject(normalized);
    }

    setPendingTransfer(null);
    setSection(MODULE_TO_SECTION[payload.targetModule] || 'dashboard');
    showToast('success', `Contexte transféré vers ${payload.targetModule} et sauvegardé.`);
  };

  const handleVerifiedRefresh = async () => {
    if (!auth.currentUser) return;
    await auth.currentUser.reload();
    if (auth.currentUser.emailVerified && isAuthorizedOwnerEmail(auth.currentUser.email)) {
      setFirebaseUser(auth.currentUser);
      const profile = await ensureUserProfile();
      setUserProfile(profile);
      await testFirestoreConnection();
      await refreshWorkspace(auth.currentUser.uid, isOnline);
    }
  };

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300">
        <div className="flex flex-col items-center gap-3">
          <div className="h-10 w-10 rounded-full border-4 border-blue-600 border-t-transparent animate-spin" />
          <p className="text-sm font-medium">Chargement de AI Project Architect Studio...</p>
        </div>
      </div>
    );
  }

  if (!openAccessMode && (!firebaseUser || !firebaseUser.emailVerified || !isAuthorizedOwnerEmail(firebaseUser.email))) {
    return (
      <LoginView
        isOnline={isOnline}
        darkMode={darkMode}
        onToggleDarkMode={() => setDarkMode((d) => !d)}
        unverifiedUser={firebaseUser && !firebaseUser.emailVerified ? firebaseUser : null}
        sessionNotice={sessionNotice}
        onVerifiedRefresh={handleVerifiedRefresh}
      />
    );
  }

  const navGroups: NavGroup[] = [
    {
      label: 'Pilotage',
      items: [
        { id: 'dashboard', label: 'Tableau de bord', icon: <LayoutDashboard className="h-4 w-4" /> },
        { id: 'projects', label: 'Projets', icon: <FolderKanban className="h-4 w-4" /> },
      ],
    },
    {
      label: 'Conception & Architecture',
      items: [
        { id: 'framing', label: 'Cadrage & Workflow', icon: <Compass className="h-4 w-4" /> },
        { id: 'architecture', label: 'Architecte Stack', icon: <Sparkles className="h-4 w-4" /> },
        { id: 'payments', label: 'Paiements Universels', icon: <CreditCard className="h-4 w-4" /> },
        { id: 'prompts', label: 'Générateurs Prompts', icon: <FileText className="h-4 w-4" /> },
      ],
    },
    {
      label: 'Réalisation & Vérification',
      items: [
        { id: 'builder_hub', label: 'App Builder Hub', icon: <Hammer className="h-4 w-4" /> },
        { id: 'integration_center', label: 'Centre Intégrations', icon: <Plug className="h-4 w-4" /> },
        { id: 'auditor', label: 'AI Project Auditor', icon: <ScanSearch className="h-4 w-4" /> },
        { id: 'deployment_center', label: 'Déploiement', icon: <Rocket className="h-4 w-4" /> },
      ],
    },
    {
      label: 'Stratégie & Livrables',
      items: [
        { id: 'guides', label: "Guides d'intégration", icon: <BookOpen className="h-4 w-4" /> },
        { id: 'marketing', label: 'SEO & Marketing', icon: <TrendingUp className="h-4 w-4" /> },
        { id: 'dossier', label: 'Dossier (16 docs)', icon: <FileText className="h-4 w-4" /> },
        { id: 'growth_center', label: 'Publicité & Croissance', icon: <Megaphone className="h-4 w-4" /> },
      ],
    },
    {
      label: 'Bibliothèques & Système',
      items: [
        { id: 'library_types', label: 'Types de projets', icon: <Boxes className="h-4 w-4" /> },
        { id: 'library_tools', label: 'Outils & Services', icon: <Wrench className="h-4 w-4" /> },
        { id: 'library_architectures', label: 'Architectures', icon: <Cpu className="h-4 w-4" /> },
        { id: 'admin', label: 'Administration', icon: <ShieldCheck className="h-4 w-4" /> },
        { id: 'settings', label: 'Paramètres & Synchro', icon: <Settings className="h-4 w-4" /> },
        { id: 'tasks', label: 'Gestion des tâches', icon: <ListTodo className="h-4 w-4" /> },
        { id: 'ai_diagnostics', label: 'Diagnostic IA', icon: <Activity className="h-4 w-4" /> },
      ],
    },
  ];

  const ensureProjectOrEmpty = (renderFn: (proj: ProjectRecord) => React.ReactNode) => {
    if (!activeProject) {
      return (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center space-y-4">
          <h2 className="font-display text-xl font-bold">Aucun projet actif sélectionné</h2>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            Créez un nouveau dossier de cadrage ou sélectionnez un projet existant pour démarrer.
          </p>
          <button
            type="button"
            onClick={() => void handleCreateProject()}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-700"
          >
            <FolderPlus className="h-4 w-4" />
            Créer un nouveau projet
          </button>
        </div>
      );
    }
    return renderFn(activeProject);
  };

  const guidedSteps = activeProject
    ? [
        {
          id: 'framing' as NavSection,
          num: 1,
          label: 'Cadrage',
          done: Boolean(activeProject.outputs.workflowAnalysis || activeProject.framingData.identity.summary),
        },
        {
          id: 'architecture' as NavSection,
          num: 2,
          label: 'Architecture',
          done: Boolean(activeProject.outputs.architecture),
        },
        {
          id: 'payments' as NavSection,
          num: 3,
          label: 'Paiements',
          done: Boolean(
            !activeProject.framingData.technicalNeeds.paymentsRequired ||
              activeProject.outputs.paymentArchitecture.enabled
          ),
        },
        {
          id: 'prompts' as NavSection,
          num: 4,
          label: 'Prompts',
          done: Boolean(activeProject.outputs.universalPrompt || activeProject.outputs.updatePrompt),
        },
        {
          id: 'auditor' as NavSection,
          num: 5,
          label: 'Audit & Builder',
          done: Boolean(
            activeProject.outputs.auditor.lastAuditedAt || activeProject.outputs.builderHub.lastExportedAt
          ),
        },
        {
          id: 'dossier' as NavSection,
          num: 6,
          label: 'Dossier 16 docs',
          done: Boolean(activeProject.outputs.deploymentCenter.checklistCompleted.length > 0),
        },
      ]
    : [];

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Header */}
      <header className="sticky top-0 z-30 h-16 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur px-4 lg:px-6 flex items-center justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="lg:hidden rounded-lg p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Ouvrir le menu"
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-9 w-9 shrink-0 rounded-xl bg-blue-600 text-white flex items-center justify-center shadow-sm">
              <Compass className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="font-display font-bold text-sm leading-tight truncate">
                AI Project Architect Studio
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[180px] sm:max-w-[320px]">
                {activeProject ? `Actif : ${activeProject.name}` : 'Studio de cadrage & architecture'}
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <PWAInstallButton />

          <button
            type="button"
            onClick={() => void handleManualSync()}
            disabled={isSyncing}
            title={syncMessage}
            className={`hidden sm:inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
              syncConflicts.length > 0
                ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300'
                : isOnline
                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                : 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
            }`}
          >
            {isSyncing ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : isOnline ? (
              <Wifi className="h-3.5 w-3.5" />
            ) : (
              <WifiOff className="h-3.5 w-3.5" />
            )}
            <span>{syncMessage}</span>
            {pendingSyncCount > 0 && firebaseUser && (
              <span className="rounded-full bg-amber-600 text-white px-1.5 py-0.5 text-[10px]">
                {pendingSyncCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => void handleCreateProject()}
            className="hidden md:inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            Nouveau projet
          </button>

          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            title="Basculer thème"
          >
            {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          <div className="hidden md:flex items-center gap-2 pl-2 border-l border-slate-200 dark:border-slate-800">
            <div className="text-right">
              <p className="text-xs font-semibold leading-none">
                {userProfile?.displayName || firebaseUser?.displayName || 'Mode Accès Libre'}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {firebaseUser ? `Connecté · ${firebaseUser.email}` : 'Accès libre · Local-First'}
              </p>
            </div>
            {firebaseUser ? (
              <button
                type="button"
                onClick={handleForceSignOut}
                className="rounded-lg p-2 text-slate-500 hover:text-rose-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                title="Déconnexion Google"
              >
                <LogOut className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleStartGoogleSignIn()}
                disabled={!isOnline}
                className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                title="Connexion Google optionnelle pour Firestore"
              >
                Connexion Google
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Bandeau discret Mode Accès Libre temporaire */}
      {openAccessMode && !firebaseUser && !openBannerDismissed && (
        <div className="bg-amber-50 dark:bg-amber-950/30 border-b border-amber-200 dark:border-amber-900/60 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200">
          <span className="inline-flex items-center gap-2">
            <Unlock className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              <strong>Mode Accès Libre temporaire actif :</strong> utilisation immédiate complète (sauvegarde locale IndexedDB + IA serveur).
            </span>
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSection('settings')}
              className="rounded-lg border border-amber-300 dark:border-amber-700 px-2.5 py-1 font-semibold hover:bg-amber-100 dark:hover:bg-amber-900/40"
            >
              Sécurité & Paramètres
            </button>
            <button
              type="button"
              onClick={() => setOpenBannerDismissed(true)}
              className="p-1 rounded hover:bg-amber-100 dark:hover:bg-amber-900/40"
              aria-label="Masquer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Bandeau d'alerte d'inactivité */}
      {inactivity.showWarning && (
        <div className="bg-amber-500 text-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-medium">
          <span className="inline-flex items-center gap-2">
            <Clock className="h-4 w-4" />
            Session inactive : verrouillage automatique dans {inactivity.secondsRemaining} seconde(s).
          </span>
          <button
            type="button"
            onClick={inactivity.resetActivity}
            className="rounded-lg bg-white text-amber-800 px-3 py-1 font-semibold hover:bg-amber-50"
          >
            Rester connecté
          </button>
        </div>
      )}

      {/* Bandeau conflit de synchro */}
      {syncConflicts.length > 0 && (
        <div className="bg-rose-50 dark:bg-rose-950/40 border-b border-rose-200 dark:border-rose-900 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-800 dark:text-rose-200">
          <span className="inline-flex items-center gap-2 font-medium">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {syncConflicts.length} conflit(s) détecté(s) entre vos modifications locales hors ligne et Firestore.
          </span>
          <button
            type="button"
            onClick={() => setSection('settings')}
            className="rounded-lg bg-rose-600 text-white px-3 py-1 font-semibold hover:bg-rose-700"
          >
            Résoudre maintenant
          </button>
        </div>
      )}

      {/* Main layout */}
      <div className="flex-1 flex">
        {/* Sidebar Desktop */}
        <aside className="hidden lg:flex w-64 shrink-0 flex-col border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 justify-between">
          <nav className="space-y-4">
            {navGroups.map((group) => (
              <div key={group.label} className="space-y-1">
                <p className="px-3 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  {group.label}
                </p>
                {group.items.map((item) => {
                  const active = section === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSection(item.id)}
                      className={`w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition ${
                        active
                          ? 'bg-blue-600 text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {item.icon}
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>

          {projects.length > 0 && (
            <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <p className="px-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Dossier actif
              </p>
              <select
                value={activeProject?.id || ''}
                onChange={(e) => setActiveProjectId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 text-xs font-medium"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <div className="px-2 pt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span className="truncate">{syncMessage}</span>
                {pendingSyncCount > 0 && firebaseUser && (
                  <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-300">
                    {pendingSyncCount}
                  </span>
                )}
              </div>
            </div>
          )}
        </aside>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-40 lg:hidden flex">
            <div
              className="fixed inset-0 bg-slate-900/50"
              onClick={() => setMobileMenuOpen(false)}
            />
            <div className="relative w-72 max-w-full bg-white dark:bg-slate-900 p-4 overflow-y-auto z-50 space-y-3">
              <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
                <span className="font-display font-bold text-sm">Navigation</span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {navGroups.map((group) => (
                <div key={group.label} className="space-y-1">
                  <p className="px-2 pt-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {group.label}
                  </p>
                  {group.items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setSection(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium ${
                        section === item.id
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {item.icon}
                      {item.label}
                    </button>
                  ))}
                </div>
              ))}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <button
                  type="button"
                  onClick={() => {
                    void handleCreateProject();
                    setMobileMenuOpen(false);
                  }}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-3 py-2.5 text-xs font-semibold text-white"
                >
                  <FolderPlus className="h-4 w-4" />
                  Nouveau projet
                </button>
                {firebaseUser && (
                  <button
                    type="button"
                    onClick={handleForceSignOut}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-rose-600"
                  >
                    <LogOut className="h-4 w-4" />
                    Déconnexion
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Main Workspace */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto space-y-5">
          {/* Barre live globale des tâches en arrière-plan */}
          <GlobalTaskBar onOpenTaskManager={() => setSection('tasks')} />

          {/* Guided Project Workflow Stepper */}
          {activeProject && PROJECT_WORKFLOW_SECTIONS.has(section) && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Parcours guidé :
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {guidedSteps.map((step) => {
                  const isCurrent = section === step.id;
                  return (
                    <button
                      key={step.id}
                      type="button"
                      onClick={() => setSection(step.id)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                        isCurrent
                          ? 'bg-blue-600 text-white'
                          : step.done
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 hover:bg-emerald-100'
                          : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 hover:bg-slate-200'
                      }`}
                    >
                      <span className="font-mono text-[10px]">{step.num}.</span>
                      <span>{step.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {(section === 'dashboard' || section === 'projects') && (
            <DashboardView
              projects={projects}
              activeProjectId={activeProjectId}
              activities={activities}
              mode={section}
              onCreateProject={() => void handleCreateProject()}
              onCreateFromTemplate={(tpl) => void handleCreateFromTemplate(tpl)}
              onSelectProject={(id) => {
                setActiveProjectId(id);
                setSection('framing');
              }}
              onDuplicateProject={(p) => void handleDuplicateProject(p)}
              onArchiveProject={(p) => void handleArchiveProject(p)}
              onDeleteProject={(id) => void handleDeleteProject(id)}
              onNavigate={(s) => setSection(s)}
            />
          )}

          {section === 'framing' &&
            ensureProjectOrEmpty((proj) => (
              <FramingStudio
                project={proj}
                isOnline={isOnline}
                customTools={customTools}
                adminCatalog={customCatalog}
                onChangeProject={handleChangeProject}
                onSaveProject={handleSaveProject}
                onFinishToArchitecture={() => setSection('architecture')}
                onTransferContext={setPendingTransfer}
              />
            ))}

          {(section === 'library_types' ||
            section === 'library_tools' ||
            section === 'library_architectures') && (
            <LibrariesView
              view={section}
              customTools={customTools}
              onStartProjectWithType={(typeId) => void handleCreateProject(typeId)}
            />
          )}

          {(section === 'architecture' || section === 'prompts' || section === 'guides') &&
            ensureProjectOrEmpty((proj) => (
              <ArchitectureAndPromptView
                project={proj}
                activeTab={section}
                isOnline={isOnline}
                customTools={customTools}
                adminCatalog={customCatalog}
                onChangeTab={(tab) => setSection(tab)}
                onChangeProject={handleChangeProject}
                onSaveProject={handleSaveProject}
                onRefreshCatalog={() =>
                  effectiveUid ? refreshWorkspace(effectiveUid, isOnline) : Promise.resolve()
                }
                onTransferContext={setPendingTransfer}
              />
            ))}

          {section === 'builder_hub' && (
            <AppBuilderHubView
              projects={projects}
              activeProject={activeProject}
              isOnline={isOnline}
              adminCatalog={customCatalog}
              onSelectProject={(id) => setActiveProjectId(id)}
              onCreateProject={() => void handleCreateProject()}
              onChangeProject={handleChangeProject}
              onSaveProject={handleSaveProject}
              onContinueToIntegrationGuides={() => setSection('guides')}
              onTransferContext={setPendingTransfer}
            />
          )}

          {section === 'integration_center' && (
            <IntegrationCenterView
              projects={projects}
              activeProject={activeProject}
              isOnline={isOnline}
              onSelectProject={(id) => setActiveProjectId(id)}
              onChangeProject={handleChangeProject}
              onSaveProject={handleSaveProject}
              onNavigateToDeployment={() => setSection('deployment_center')}
              onTransferContext={setPendingTransfer}
            />
          )}

          {section === 'deployment_center' && (
            <DeploymentCenterView
              projects={projects}
              activeProject={activeProject}
              isOnline={isOnline}
              onSelectProject={(id) => setActiveProjectId(id)}
              onChangeProject={handleChangeProject}
              onSaveProject={handleSaveProject}
              onNavigateToIntegrations={() => setSection('integration_center')}
              onTransferContext={setPendingTransfer}
            />
          )}

          {section === 'auditor' && (
            <ProjectAuditorView
              ownerUid={effectiveUid || 'local_owner'}
              projects={projects}
              activeProject={activeProject}
              isOnline={isOnline}
              onProjectUpdated={(updated) =>
                setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
              }
              onTransferContext={setPendingTransfer}
            />
          )}

          {(section === 'marketing' || section === 'dossier') &&
            ensureProjectOrEmpty((proj) => (
              <MarketingAndDossierView
                project={proj}
                mode={section}
                isOnline={isOnline}
                adminCatalog={customCatalog}
                onChangeProject={handleChangeProject}
                onSaveProject={handleSaveProject}
                onTransferContext={setPendingTransfer}
              />
            ))}

          {section === 'growth_center' &&
            ensureProjectOrEmpty((proj) => (
              <GrowthCenterView
                project={proj}
                onUpdateProject={(updater) => {
                  const next = normalizeProjectRecord(
                    { ...updater(proj), updatedAt: new Date().toISOString() },
                    proj.ownerId
                  );
                  handleChangeProject(next);
                }}
                onNotify={showToast}
                onTransferContext={setPendingTransfer}
              />
            ))}

          {(section === 'admin' || section === 'settings') && (
            <AdminAndSettingsView
              view={section}
              userProfile={userProfile}
              ownerEmail={firebaseUser?.email || AUTHORIZED_OWNER_EMAIL}
              sessionTimeoutMinutes={sessionTimeoutMinutes}
              onChangeSessionTimeout={handleChangeSessionTimeout}
              onForceReauthSignOut={handleForceSignOut}
              openAccessMode={openAccessMode}
              onToggleOpenAccess={handleToggleOpenAccess}
              hasFirebaseUser={Boolean(firebaseUser)}
              onStartGoogleSignIn={handleStartGoogleSignIn}
              onSyncProjectAiModel={(providerId, model) => {
                if (!activeProject) return;
                handleChangeProject({
                  ...activeProject,
                  outputs: {
                    ...activeProject.outputs,
                    builderHub: {
                      ...activeProject.outputs.builderHub,
                      selectedAiProvider: providerId,
                      selectedAiModel: model,
                    },
                  },
                });
              }}
              onOpenAiDiagnostics={() => setSection('ai_diagnostics')}
              isOnline={isOnline}
              darkMode={darkMode}
              projects={projects}
              customCatalog={customCatalog}
              activities={activities}
              pendingSyncCount={pendingSyncCount}
              syncStatusMessage={syncMessage}
              syncConflicts={syncConflicts}
              onResolveConflict={handleResolveConflict}
              onToggleDarkMode={() => setDarkMode((d) => !d)}
              onManualSync={handleManualSync}
              onImportProjectsBackup={handleImportProjectsBackup}
              onRefreshCatalog={() =>
                effectiveUid ? refreshWorkspace(effectiveUid, isOnline) : Promise.resolve()
              }
            />
          )}

          {section === 'payments' &&
            ensureProjectOrEmpty((proj) => (
              <PaymentArchitectPanel
                project={proj}
                onUpdateProject={(updater) => {
                  const next = normalizeProjectRecord(
                    { ...updater(proj), updatedAt: new Date().toISOString() },
                    proj.ownerId
                  );
                  handleChangeProject(next);
                }}
                onNotify={showToast}
                onTransferContext={setPendingTransfer}
              />
            ))}

          {section === 'tasks' && (
            <TaskManagerView
              onOpenModule={(moduleId, projId) => {
                if (projId) setActiveProjectId(projId);
                setSection(MODULE_TO_SECTION[moduleId] || 'dashboard');
              }}
              onNotify={showToast}
            />
          )}

          {section === 'ai_diagnostics' && (
            <AiDiagnosticsPanel
              onNotify={showToast}
              onConfigUpdated={() => {
                showToast('success', 'Paramètres IA globaux synchronisés pour les modules.');
              }}
            />
          )}
        </main>
      </div>

      {/* Modale de transfert de contexte inter-modules */}
      <ContextTransferModal
        payload={pendingTransfer}
        onCancel={() => setPendingTransfer(null)}
        onConfirm={(p) => {
          void handleConfirmContextTransfer(p);
        }}
      />

      {/* Toast Notifications */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 max-w-sm rounded-xl border px-4 py-3 shadow-lg text-xs font-medium flex items-center gap-2.5 ${
            toast.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100'
              : 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-100'
          }`}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{toast.text}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="ml-auto p-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

export default App;
