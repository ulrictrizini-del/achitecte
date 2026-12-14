import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { jsPDF } from 'jspdf';
import { Document, Packer, Paragraph, TextRun } from 'docx';
import JSZip from 'jszip';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Cloud,
  CloudOff,
  Compass,
  Copy,
  CreditCard,
  Download,
  FolderKanban,
  HardDrive,
  Layers,
  LogIn,
  LogOut,
  Plus,
  RefreshCw,
  Rocket,
  Save,
  Sparkles,
  Trash2,
  TrendingUp,
  Wrench,
} from 'lucide-react';
import { auth, googleProvider } from './firebase';
import {
  createEmptyProject,
  FEATURES_CATALOG,
  PROJECT_TYPES_CATALOG,
  STACK_TOOLS_CATALOG,
  TARGET_AI_PLATFORMS,
} from './data/catalog';
import { studioApi, type SessionInfo } from './services/apiClient';
import {
  deleteProjectWithSync,
  flushPendingSyncQueue,
  loadProjectsWithRecovery,
  saveProjectLocally,
  syncProjectToFirestore,
} from './services/projectSyncService';
import { indexedDbStore } from './services/indexedDbStore';
import { normalizeProjectRecord } from './utils/firestoreNormalizer';
import { BuilderHubPanel } from './components/BuilderHubPanel';
import { PaymentArchitectPanel } from './components/PaymentArchitectPanel';
import { ProjectAuditorPanel } from './components/ProjectAuditorPanel';
import type {
  ArchitectureOutput,
  MarketingOutput,
  StudioProject,
  SyncStatusInfo,
  WorkflowAnalysisResult,
} from './types';

type StudioTab =
  | 'framing'
  | 'architecture'
  | 'prompts'
  | 'marketing'
  | 'hub'
  | 'payments'
  | 'auditor';

const LEGACY_LOCAL_STORAGE_KEY = 'ai_project_architect_studio_projects_v1';

function readLegacyLocalStorageProjects(): StudioProject[] {
  try {
    const raw = localStorage.getItem(LEGACY_LOCAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Array<Partial<StudioProject> & { id: string }>;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.id === 'string')
      .map((item) => normalizeProjectRecord(item));
  } catch {
    return [];
  }
}

function getSyncBadgeProps(syncStatus: SyncStatusInfo): {
  label: string;
  classes: string;
  Icon: typeof Cloud;
} {
  switch (syncStatus.state) {
    case 'synced':
      return {
        label: 'Synchronisé avec Firestore',
        classes: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
        Icon: Cloud,
      };
    case 'pending':
      return {
        label: `Synchronisation en attente (${syncStatus.pendingCount})`,
        classes: 'border-amber-500/30 bg-amber-500/10 text-amber-200',
        Icon: RefreshCw,
      };
    case 'error':
      return {
        label: 'Échec de synchronisation',
        classes: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
        Icon: AlertTriangle,
      };
    case 'local_only':
    default:
      return {
        label: 'Données conservées localement',
        classes: 'border-sky-500/30 bg-sky-500/10 text-sky-200',
        Icon: HardDrive,
      };
  }
}

export function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [sessionInfo, setSessionInfo] = useState<SessionInfo | null>(null);
  const [authError, setAuthError] = useState<string>('');

  const [projects, setProjects] = useState<StudioProject[]>(() => {
    const legacy = readLegacyLocalStorageProjects();
    return legacy.length > 0 ? legacy : [createEmptyProject()];
  });
  const [activeProjectId, setActiveProjectId] = useState<string>(() => {
    const legacy = readLegacyLocalStorageProjects();
    return legacy.length > 0 ? legacy[0].id : 'initial';
  });
  const [activeTab, setActiveTab] = useState<StudioTab>('framing');

  const [syncStatus, setSyncStatus] = useState<SyncStatusInfo>({
    state: 'local_only',
    lastSyncedAt: null,
    lastLocalSavedAt: null,
    pendingCount: 0,
    errorMessage: null,
  });

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const activeProject = projects.find((p) => p.id === activeProjectId) || projects[0];
  const selectedProvider = activeProject.outputs.builderHub.selectedAiProvider || 'google_gemini';
  const selectedModel = activeProject.outputs.builderHub.selectedAiModel || 'gemini-3.5-flash-lite';

  const sessionRef = useRef<{ user: User | null; authorized: boolean }>({
    user: null,
    authorized: false,
  });

  useEffect(() => {
    sessionRef.current = {
      user,
      authorized: Boolean(sessionInfo?.authorized),
    };
  }, [user, sessionInfo]);

  // Initialisation IndexedDB + récupération legacy localStorage sans perte
  useEffect(() => {
    let active = true;
    (async () => {
      const legacy = readLegacyLocalStorageProjects();
      const existingIdb = await indexedDbStore.getAllProjects();
      if (existingIdb.length === 0 && legacy.length > 0) {
        await indexedDbStore.saveAllProjects(legacy);
      }
      const recovered = await loadProjectsWithRecovery();
      if (!active) return;
      if (recovered.projects.length > 0) {
        setProjects(recovered.projects);
        setActiveProjectId((prev) =>
          recovered.projects.some((p) => p.id === prev) ? prev : recovered.projects[0].id
        );
        setSyncStatus(recovered.syncStatus);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Authentification Firebase + chargement Firestore + reprise file d'attente
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      setAuthError('');
      setSessionInfo(null);

      if (!firebaseUser) {
        const recoveredLocal = await loadProjectsWithRecovery();
        setSyncStatus(recoveredLocal.syncStatus);
        return;
      }

      try {
        const session = await studioApi.checkSession();
        setSessionInfo(session);
        if (session.authorized) {
          // Rejouer les modifications locales en attente vers Firestore si besoin
          await flushPendingSyncQueue({
            ownerUid: firebaseUser.uid,
            authorizedOwner: true,
          });
          const loaded = await loadProjectsWithRecovery(firebaseUser.uid);
          if (loaded.projects.length > 0) {
            setProjects(loaded.projects);
            setActiveProjectId((prev) =>
              loaded.projects.some((p) => p.id === prev) ? prev : loaded.projects[0].id
            );
          }
          setSyncStatus(loaded.syncStatus);
        } else {
          setSyncStatus((prev) => ({ ...prev, state: 'local_only' }));
        }
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Vérification de session refusée.');
        setSyncStatus((prev) => ({ ...prev, state: 'local_only' }));
      }
    });
    return unsub;
  }, []);

  // Reprise automatique de la file d'attente dès que la connexion réseau revient
  useEffect(() => {
    const handleOnline = () => {
      const current = sessionRef.current;
      if (current.user && current.authorized) {
        void flushPendingSyncQueue({
          ownerUid: current.user.uid,
          authorizedOwner: true,
        })
          .then(setSyncStatus)
          .catch((err) => {
            setSyncStatus((prev) => ({
              ...prev,
              state: 'error',
              errorMessage: err instanceof Error ? err.message : 'Erreur de reprise réseau Firestore',
            }));
          });
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, []);

  const notify = useCallback((type: 'success' | 'error', text: string) => {
    setFeedback({ type, text });
  }, []);

  const updateActiveProject = useCallback(
    (updater: (prev: StudioProject) => StudioProject) => {
      setProjects((prevList) => {
        const target = prevList.find((p) => p.id === activeProject.id) || prevList[0];
        if (!target) return prevList;
        const updatedRaw = updater(target);
        const nowIso = new Date().toISOString();
        const normalized = normalizeProjectRecord(
          { ...updatedRaw, updatedAt: nowIso },
          target.ownerId
        );
        const nextList = prevList.map((p) => (p.id === target.id ? normalized : p));

        void saveProjectLocally(normalized);
        void indexedDbStore
          .enqueueSync({
            projectId: normalized.id,
            updatedAt: nowIso,
            attempts: 0,
            lastAttemptAt: null,
            lastError: null,
          })
          .then(() => indexedDbStore.getSyncQueue())
          .then((queue) => {
            setSyncStatus((prev) => ({
              ...prev,
              state: sessionRef.current.authorized ? 'pending' : 'local_only',
              lastLocalSavedAt: nowIso,
              pendingCount: queue.length,
            }));
          });

        return nextList;
      });
    },
    [activeProject.id]
  );

  const handleChangeProviderModel = useCallback(
    (providerId: string, model: string) => {
      updateActiveProject((p) => ({
        ...p,
        outputs: {
          ...p.outputs,
          builderHub: {
            ...p.outputs.builderHub,
            selectedAiProvider: providerId,
            selectedAiModel: model,
          },
        },
      }));
    },
    [updateActiveProject]
  );

  const handleSignIn = async () => {
    setAuthError('');
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Échec de connexion Google.');
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setSessionInfo(null);
    setSyncStatus((prev) => ({ ...prev, state: 'local_only' }));
  };

  const handleCreateProject = () => {
    const proj = createEmptyProject(user?.uid || 'local_owner');
    setProjects((prev) => [proj, ...prev]);
    setActiveProjectId(proj.id);
    void saveProjectLocally(proj);
    setFeedback({ type: 'success', text: 'Nouveau dossier projet créé et conservé localement.' });
  };

  const handleSaveToFirestore = async () => {
    setBusyAction('save');
    setFeedback(null);
    try {
      const authorized = Boolean(user && sessionInfo?.authorized);
      const result = await syncProjectToFirestore(activeProject, {
        ownerUid: user?.uid,
        authorizedOwner: authorized,
      });

      setProjects((prev) => prev.map((p) => (p.id === result.project.id ? result.project : p)));
      setSyncStatus(result.syncStatus);

      if (result.syncStatus.state === 'synced') {
        setFeedback({ type: 'success', text: 'Projet normalisé et synchronisé avec Firestore.' });
      } else if (result.syncStatus.state === 'local_only') {
        setFeedback({
          type: 'success',
          text: 'Données conservées localement dans IndexedDB. Connectez-vous en tant que propriétaire pour synchroniser avec Firestore.',
        });
      } else if (result.syncStatus.state === 'error') {
        setFeedback({
          type: 'error',
          text: `Échec de synchronisation Firestore (${result.syncStatus.errorMessage || 'erreur inconnue'}). Les données restent conservées localement dans IndexedDB.`,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur de sauvegarde Firestore.';
      setSyncStatus((prev) => ({
        ...prev,
        state: 'error',
        errorMessage: msg,
      }));
      setFeedback({
        type: 'error',
        text: `Échec de synchronisation Firestore : ${msg}. Données conservées localement.`,
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRetryPendingQueue = async () => {
    if (!user || !sessionInfo?.authorized) {
      setFeedback({
        type: 'error',
        text: 'Connectez-vous en tant que propriétaire vérifié pour synchroniser la file d’attente Firestore.',
      });
      return;
    }
    setBusyAction('syncQueue');
    try {
      const status = await flushPendingSyncQueue({
        ownerUid: user.uid,
        authorizedOwner: true,
      });
      setSyncStatus(status);
      setFeedback({
        type: status.state === 'synced' ? 'success' : 'error',
        text:
          status.state === 'synced'
            ? 'Toutes les modifications en attente sont synchronisées avec Firestore.'
            : `Synchronisation incomplète : ${status.errorMessage || 'vérifiez la connexion ou le statut du projet.'}`,
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteProject = async (id: string) => {
    if (projects.length <= 1) return;
    const filtered = projects.filter((p) => p.id !== id);
    setProjects(filtered);
    if (activeProjectId === id) {
      setActiveProjectId(filtered[0].id);
    }
    try {
      await deleteProjectWithSync(id, {
        ownerUid: user?.uid,
        authorizedOwner: Boolean(user && sessionInfo?.authorized),
      });
      setFeedback({ type: 'success', text: 'Dossier supprimé.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Erreur lors de la suppression.',
      });
    }
  };

  const handleRestoreProjectSnapshot = useCallback((restored: StudioProject) => {
    const normalized = normalizeProjectRecord(restored, restored.ownerId);
    setProjects((prev) => prev.map((p) => (p.id === normalized.id ? normalized : p)));
    void saveProjectLocally(normalized);
    setSyncStatus((prev) => ({
      ...prev,
      state: sessionRef.current.authorized ? 'pending' : 'local_only',
      lastLocalSavedAt: new Date().toISOString(),
    }));
  }, []);

  const runServerAction = async (actionName: string, fn: () => Promise<void>) => {
    setBusyAction(actionName);
    setFeedback(null);
    try {
      await fn();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Erreur lors de l’opération.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleAnalyzeWorkflow = () =>
    runServerAction('workflow', async () => {
      const result = (await studioApi.analyzeWorkflow({
        providerId: selectedProvider,
        model: selectedModel,
        projectIdentity: activeProject.framingData.identity,
        projectTypes: activeProject.framingData.projectTypes,
        selectedFeatures: activeProject.framingData.selectedFeatures,
        workflowDescription: activeProject.framingData.workflowDescription,
      })) as WorkflowAnalysisResult;
      updateActiveProject((p) => ({
        ...p,
        status: 'cadre',
        outputs: { ...p.outputs, workflowAnalysis: result },
      }));
      setFeedback({ type: 'success', text: 'Analyse du fonctionnement générée.' });
    });

  const handleSuggestFeatures = () =>
    runServerAction('features', async () => {
      const result = await studioApi.suggestFeatures({
        providerId: selectedProvider,
        model: selectedModel,
        framingData: activeProject.framingData,
        availableFeatures: FEATURES_CATALOG,
      });
      const suggestions = result.suggestions || [];
      setFeedback({
        type: 'success',
        text: `${suggestions.length} suggestion(s) de fonctionnalités générée(s).`,
      });
      if (suggestions.length > 0) {
        const idsToAdd = suggestions
          .map((s) => s.featureId)
          .filter((id) => FEATURES_CATALOG.some((f) => f.id === id));
        if (idsToAdd.length > 0) {
          updateActiveProject((p) => ({
            ...p,
            framingData: {
              ...p.framingData,
              selectedFeatures: Array.from(
                new Set([...p.framingData.selectedFeatures, ...idsToAdd])
              ),
            },
          }));
        }
      }
    });

  const handleGenerateArchitecture = () =>
    runServerAction('architecture', async () => {
      const result = (await studioApi.generateArchitecture({
        providerId: selectedProvider,
        model: selectedModel,
        framingData: activeProject.framingData,
        catalogTools: STACK_TOOLS_CATALOG,
      })) as ArchitectureOutput;
      updateActiveProject((p) => ({
        ...p,
        status: 'cadre',
        outputs: { ...p.outputs, architecture: result, chosenTier: 'equilibree' },
      }));
      setFeedback({ type: 'success', text: 'Architecture et 3 paliers technologiques générés.' });
    });

  const handleGenerateUniversalPrompt = () =>
    runServerAction('prompt', async () => {
      const arch = activeProject.outputs.architecture;
      const chosenStack = arch?.compositions?.find(
        (c) => c.tier === (activeProject.outputs.chosenTier || 'equilibree')
      );
      const result = await studioApi.generatePrompt({
        providerId: selectedProvider,
        model: selectedModel,
        framingData: activeProject.framingData,
        architecture: arch,
        chosenStack,
        paymentArchitecture: activeProject.outputs.paymentArchitecture,
        targetAI: activeProject.targetAI,
      });
      updateActiveProject((p) => ({
        ...p,
        status: 'prompt_genere',
        promptsCount: p.promptsCount + 1,
        outputs: { ...p.outputs, universalPrompt: result.prompt },
      }));
      setFeedback({
        type: 'success',
        text: `Prompt universel en 23 sections généré${result.modelUsed ? ` (${result.modelUsed})` : ''}.`,
      });
    });

  const handleAnalyzeExisting = () =>
    runServerAction('existing', async () => {
      const result = await studioApi.analyzeExistingProject({
        providerId: selectedProvider,
        model: selectedModel,
        existingProject: activeProject.framingData.existingProject,
        framingData: activeProject.framingData,
        architecture: activeProject.outputs.architecture,
      });
      updateActiveProject((p) => ({
        ...p,
        outputs: { ...p.outputs, existingAnalysis: result },
      }));
      setFeedback({ type: 'success', text: 'Inventaire et analyse comparative générés.' });
    });

  const handleGenerateUpdatePrompt = () =>
    runServerAction('updatePrompt', async () => {
      const result = await studioApi.generateUpdatePrompt({
        providerId: selectedProvider,
        model: selectedModel,
        existingProject: activeProject.framingData.existingProject,
        analysis: activeProject.outputs.existingAnalysis,
        architecture: activeProject.outputs.architecture,
        paymentArchitecture: activeProject.outputs.paymentArchitecture,
        targetAI: activeProject.targetAI,
        strategy: activeProject.framingData.existingProject.selectedStrategy,
      });
      updateActiveProject((p) => ({
        ...p,
        status: 'prompt_genere',
        promptsCount: p.promptsCount + 1,
        outputs: { ...p.outputs, updatePrompt: result.prompt },
      }));
      setFeedback({ type: 'success', text: 'Prompt de mise à jour non régressive généré.' });
    });

  const handleGenerateMarketing = () =>
    runServerAction('marketing', async () => {
      const result = (await studioApi.generateMarketing({
        providerId: selectedProvider,
        model: selectedModel,
        framingData: activeProject.framingData,
      })) as MarketingOutput;
      updateActiveProject((p) => ({
        ...p,
        outputs: { ...p.outputs, marketing: result },
      }));
      setFeedback({ type: 'success', text: 'Stratégie SEO & marketing générée.' });
    });

  const handleCopyText = async (text: string) => {
    await navigator.clipboard.writeText(text);
    setFeedback({ type: 'success', text: 'Contenu copié dans le presse-papiers.' });
  };

  const handleExportPdf = (title: string, content: string) => {
    const pdf = new jsPDF({ unit: 'pt', format: 'a4' });
    const lines = pdf.splitTextToSize(`${title}\n\n${content}`, 515);
    let y = 48;
    for (const line of lines) {
      if (y > 790) {
        pdf.addPage();
        y = 48;
      }
      pdf.text(String(line), 40, y);
      y += 15;
    }
    pdf.save(`${activeProject.id}-dossier.pdf`);
  };

  const handleExportDocx = async (title: string, content: string) => {
    const paragraphs = [title, '', ...content.split('\n')].map(
      (line) => new Paragraph({ children: [new TextRun(line)] })
    );
    const docFile = new Document({ sections: [{ children: paragraphs }] });
    const blob = await Packer.toBlob(docFile);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeProject.id}-cahier.docx`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportZip = async () => {
    const safeProject = normalizeProjectRecord(activeProject);
    const zip = new JSZip();
    zip.file('project.json', JSON.stringify(safeProject, null, 2));
    if (safeProject.outputs.universalPrompt) {
      zip.file('prompt-universel.md', safeProject.outputs.universalPrompt);
    }
    if (safeProject.outputs.updatePrompt) {
      zip.file('prompt-mise-a-jour.md', safeProject.outputs.updatePrompt);
    }
    zip.file(
      '.env.example',
      '# Aucun secret inclus dans ce bundle\nGEMINI_API_KEY=\nINTEGRATION_VAULT_KEY=\nOWNER_EMAIL=\n'
    );
    const blob = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeProject.id}-bundle.zip`;
    a.click();
    URL.revokeObjectURL(url);
    setFeedback({ type: 'success', text: 'Bundle ZIP exporté (sans secrets).' });
  };

  const toggleProjectType = (typeId: string) => {
    updateActiveProject((p) => {
      const exists = p.framingData.projectTypes.includes(typeId);
      const next = exists
        ? p.framingData.projectTypes.filter((t) => t !== typeId)
        : [...p.framingData.projectTypes, typeId];
      return {
        ...p,
        projectTypes: next,
        framingData: { ...p.framingData, projectTypes: next },
      };
    });
  };

  const toggleFeature = (featId: string) => {
    updateActiveProject((p) => {
      const exists = p.framingData.selectedFeatures.includes(featId);
      const next = exists
        ? p.framingData.selectedFeatures.filter((f) => f !== featId)
        : [...p.framingData.selectedFeatures, featId];
      return {
        ...p,
        framingData: { ...p.framingData, selectedFeatures: next },
      };
    });
  };

  const syncBadge = getSyncBadgeProps(syncStatus);
  const SyncIcon = syncBadge.Icon;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      {/* Top Header */}
      <header className="border-b border-slate-800 bg-slate-900/90 backdrop-blur px-6 py-3.5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 rounded-xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center text-sky-400">
            <Compass className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-base font-bold tracking-tight text-white">
              AI Project Architect Studio
            </h1>
            <p className="text-xs text-slate-400">
              Cadrage, Architecture, Prompts & Stratégie Marketing
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {authReady && user ? (
            <div className="flex items-center gap-3">
              <div className="text-right hidden sm:block">
                <p className="text-xs font-medium text-slate-200">{user.email}</p>
                <p className="text-[11px] text-slate-400">
                  {sessionInfo?.authorized
                    ? sessionInfo.aiConfigured
                      ? 'Session vérifiée · IA serveur active'
                      : 'Session vérifiée · Clé IA serveur non configurée'
                    : authError || 'Mode local uniquement'}
                </p>
              </div>
              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 text-xs font-medium transition"
              >
                <LogOut className="w-3.5 h-3.5" />
                Déconnexion
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleSignIn}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold transition"
            >
              <LogIn className="w-3.5 h-3.5" />
              Connexion Google
            </button>
          )}
        </div>
      </header>

      {/* Main Workspace */}
      <div className="flex-1 flex flex-col lg:flex-row">
        {/* Sidebar: Projects List */}
        <aside className="w-full lg:w-72 border-b lg:border-b-0 lg:border-r border-slate-800 bg-slate-900/50 p-4 flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <FolderKanban className="w-3.5 h-3.5" />
              Dossiers ({projects.length})
            </span>
            <button
              type="button"
              onClick={handleCreateProject}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium transition"
            >
              <Plus className="w-3.5 h-3.5" />
              Nouveau
            </button>
          </div>

          <div className="space-y-1.5 max-h-60 lg:max-h-[calc(100vh-240px)] overflow-y-auto">
            {projects.map((proj) => {
              const isSelected = proj.id === activeProject.id;
              return (
                <div
                  key={proj.id}
                  className={`group flex items-center justify-between rounded-xl px-3 py-2.5 text-left transition cursor-pointer border ${
                    isSelected
                      ? 'bg-sky-500/15 border-sky-500/40 text-white'
                      : 'bg-slate-900/70 border-slate-800/80 text-slate-300 hover:bg-slate-800/70'
                  }`}
                  onClick={() => setActiveProjectId(proj.id)}
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium truncate">
                      {proj.framingData.identity.name || proj.name}
                    </p>
                    <p className="text-[11px] text-slate-400 truncate">
                      {proj.targetAI} · {proj.promptsCount} prompt(s)
                    </p>
                  </div>
                  {projects.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteProject(proj.id);
                      }}
                      className="opacity-0 group-hover:opacity-100 p-1 text-slate-400 hover:text-rose-400 transition"
                      title="Supprimer ce dossier"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          <div className="mt-auto pt-3 border-t border-slate-800 flex flex-col gap-2">
            <button
              type="button"
              onClick={handleSaveToFirestore}
              disabled={busyAction === 'save'}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold transition"
            >
              <Save className="w-3.5 h-3.5" />
              {busyAction === 'save' ? 'Synchronisation...' : 'Sauvegarder sur Firestore'}
            </button>
            <button
              type="button"
              onClick={handleExportZip}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium transition"
            >
              <Download className="w-3.5 h-3.5" />
              Exporter Bundle ZIP
            </button>

            {/* Indicateur discret de synchronisation Firestore / IndexedDB */}
            <div
              className={`mt-1 flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium ${syncBadge.classes}`}
              title={syncStatus.errorMessage || syncStatus.lastSyncedAt || syncStatus.lastLocalSavedAt || ''}
            >
              <span className="inline-flex items-center gap-1.5 min-w-0">
                <SyncIcon className={`w-3.5 h-3.5 shrink-0 ${syncStatus.state === 'pending' ? 'animate-spin' : ''}`} />
                <span className="truncate">{syncBadge.label}</span>
              </span>
              {syncStatus.pendingCount > 0 && user && sessionInfo?.authorized && (
                <button
                  type="button"
                  onClick={handleRetryPendingQueue}
                  disabled={busyAction === 'syncQueue'}
                  className="shrink-0 px-2 py-0.5 rounded bg-amber-600 hover:bg-amber-500 text-white text-[10px] font-semibold"
                >
                  Synchroniser
                </button>
              )}
            </div>
            {syncStatus.state === 'error' && syncStatus.errorMessage && (
              <p className="text-[11px] text-rose-300 flex items-start gap-1.5 pt-0.5">
                <CloudOff className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{syncStatus.errorMessage}</span>
              </p>
            )}
          </div>
        </aside>

        {/* Main Studio Content */}
        <main className="flex-1 p-6 overflow-y-auto">
          {/* Navigation Tabs */}
          <div className="flex flex-wrap gap-2 mb-6 border-b border-slate-800 pb-4">
            {[
              { id: 'framing', label: '1. Cadrage & Workflow', icon: Compass },
              { id: 'architecture', label: '2. Architecture & Stack', icon: Layers },
              { id: 'prompts', label: '3. Prompts', icon: Bot },
              { id: 'marketing', label: '4. SEO & Marketing', icon: TrendingUp },
              { id: 'hub', label: '5. Bolt.diy & Coffre', icon: Rocket },
              { id: 'payments', label: '6. Paiements Universels', icon: CreditCard },
              { id: 'auditor', label: '7. Auditor & Repair', icon: Wrench },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id as StudioTab)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition border ${
                    active
                      ? 'bg-sky-600 border-sky-500 text-white shadow-sm'
                      : 'bg-slate-900 border-slate-800 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>

          {feedback && (
            <div
              className={`mb-5 rounded-xl px-4 py-3 text-xs font-medium border flex items-center gap-2 ${
                feedback.type === 'success'
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
              }`}
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{feedback.text}</span>
            </div>
          )}

          {/* TAB 1: FRAMING & WORKFLOW */}
          {activeTab === 'framing' && (
            <div className="space-y-6 max-w-5xl">
              <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
                <h2 className="text-base font-bold text-white">Identité du projet</h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Nom du projet</label>
                    <input
                      type="text"
                      value={activeProject.framingData.identity.name}
                      onChange={(e) =>
                        updateActiveProject((p) => ({
                          ...p,
                          name: e.target.value,
                          framingData: {
                            ...p.framingData,
                            identity: { ...p.framingData.identity, name: e.target.value },
                          },
                        }))
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Secteur / Domaine</label>
                    <input
                      type="text"
                      value={activeProject.framingData.identity.sector}
                      onChange={(e) =>
                        updateActiveProject((p) => ({
                          ...p,
                          sector: e.target.value,
                          framingData: {
                            ...p.framingData,
                            identity: { ...p.framingData.identity, sector: e.target.value },
                          },
                        }))
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Niveau d’ambition</label>
                    <select
                      value={activeProject.framingData.identity.ambitionLevel}
                      onChange={(e) =>
                        updateActiveProject((p) => ({
                          ...p,
                          ambitionLevel: e.target.value as StudioProject['ambitionLevel'],
                          framingData: {
                            ...p.framingData,
                            identity: {
                              ...p.framingData.identity,
                              ambitionLevel: e.target.value as StudioProject['ambitionLevel'],
                            },
                          },
                        }))
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    >
                      <option value="simple">Simple / MVP Rapide</option>
                      <option value="professionnel">Professionnel</option>
                      <option value="avance">Avancé</option>
                      <option value="entreprise">Entreprise / Critique</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">IA de développement cible</label>
                    <select
                      value={activeProject.targetAI}
                      onChange={(e) =>
                        updateActiveProject((p) => ({ ...p, targetAI: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    >
                      {TARGET_AI_PLATFORMS.map((ai) => (
                        <option key={ai} value={ai}>
                          {ai}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Résumé & objectif</label>
                  <textarea
                    rows={2}
                    value={activeProject.framingData.identity.summary}
                    onChange={(e) =>
                      updateActiveProject((p) => ({
                        ...p,
                        framingData: {
                          ...p.framingData,
                          identity: { ...p.framingData.identity, summary: e.target.value },
                        },
                      }))
                    }
                    placeholder="Décrivez l’objectif principal et la valeur pour les utilisateurs..."
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
              </section>

              <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
                <h2 className="text-base font-bold text-white">Types de projet & Fonctionnalités</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                  {PROJECT_TYPES_CATALOG.map((pt) => {
                    const checked = activeProject.framingData.projectTypes.includes(pt.id);
                    return (
                      <button
                        key={pt.id}
                        type="button"
                        onClick={() => toggleProjectType(pt.id)}
                        className={`text-left px-3 py-2 rounded-lg border text-xs font-medium transition ${
                          checked
                            ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                            : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
                        }`}
                      >
                        {pt.label}
                      </button>
                    );
                  })}
                </div>

                <div className="pt-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <span className="text-xs font-semibold text-slate-300">
                      Fonctionnalités retenues
                    </span>
                    <button
                      type="button"
                      onClick={handleSuggestFeatures}
                      disabled={busyAction === 'features'}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-medium transition"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      {busyAction === 'features' ? 'Analyse...' : 'Suggérer via IA'}
                    </button>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {FEATURES_CATALOG.map((feat) => {
                      const checked = activeProject.framingData.selectedFeatures.includes(feat.id);
                      return (
                        <label
                          key={feat.id}
                          className="flex items-center gap-2.5 rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-300 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleFeature(feat.id)}
                            className="accent-sky-500"
                          />
                          <span>{feat.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              </section>

              <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-base font-bold text-white">
                    Description libre du fonctionnement
                  </h2>
                  <button
                    type="button"
                    onClick={handleAnalyzeWorkflow}
                    disabled={busyAction === 'workflow'}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-semibold transition"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {busyAction === 'workflow' ? 'Analyse IA...' : 'Structurer le workflow IA'}
                  </button>
                </div>
                <textarea
                  rows={4}
                  value={activeProject.framingData.workflowDescription}
                  onChange={(e) =>
                    updateActiveProject((p) => ({
                      ...p,
                      framingData: { ...p.framingData, workflowDescription: e.target.value },
                    }))
                  }
                  placeholder="Expliquez étape par étape comment les utilisateurs et administrateurs utilisent l’application..."
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />

                {activeProject.outputs.workflowAnalysis?.processes && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
                    {activeProject.outputs.workflowAnalysis.processes.map((proc) => (
                      <div
                        key={proc.id}
                        className="rounded-xl border border-slate-800 bg-slate-950 p-3.5 space-y-1.5"
                      >
                        <p className="text-xs font-bold text-sky-300">{proc.title}</p>
                        <p className="text-[11px] text-slate-400">
                          Acteur: {proc.actor} · Déclencheur: {proc.trigger}
                        </p>
                        <ul className="list-disc list-inside text-xs text-slate-300 space-y-0.5">
                          {proc.steps.map((s, idx) => (
                            <li key={idx}>{s}</li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* TAB 2: ARCHITECTURE & STACK */}
          {activeTab === 'architecture' && (
            <div className="space-y-6 max-w-5xl">
              <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold text-white">
                      Contraintes techniques & Budget
                    </h2>
                    <p className="text-xs text-slate-400">
                      L’architecte IA génère 3 propositions (Économique, Équilibrée, Professionnelle).
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleGenerateArchitecture}
                    disabled={busyAction === 'architecture'}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-semibold transition"
                  >
                    <Layers className="w-4 h-4" />
                    {busyAction === 'architecture'
                      ? 'Conception en cours...'
                      : 'Générer Architecture & 3 Stacks'}
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Préférence budget</label>
                    <select
                      value={activeProject.framingData.budget.globalPreference}
                      onChange={(e) =>
                        updateActiveProject((p) => ({
                          ...p,
                          framingData: {
                            ...p.framingData,
                            budget: {
                              ...p.framingData.budget,
                              globalPreference: e.target.value as StudioProject['framingData']['budget']['globalPreference'],
                            },
                          },
                        }))
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    >
                      <option value="gratuit_uniquement">Gratuit uniquement (sans CB)</option>
                      <option value="moins_cher_possible">Moins cher possible</option>
                      <option value="freemium">Freemium</option>
                      <option value="equilibre">Équilibré</option>
                      <option value="professionnel">Professionnel</option>
                      <option value="open_source_uniquement">Open Source uniquement</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      Budget mensuel max ({activeProject.framingData.budget.currency})
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={activeProject.framingData.budget.maxMonthlyBudget}
                      onChange={(e) =>
                        updateActiveProject((p) => ({
                          ...p,
                          framingData: {
                            ...p.framingData,
                            budget: {
                              ...p.framingData.budget,
                              maxMonthlyBudget: Number(e.target.value) || 0,
                            },
                          },
                        }))
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      Volume utilisateurs estimé
                    </label>
                    <input
                      type="text"
                      value={activeProject.framingData.technicalNeeds.estimatedUsers}
                      onChange={(e) =>
                        updateActiveProject((p) => ({
                          ...p,
                          framingData: {
                            ...p.framingData,
                            technicalNeeds: {
                              ...p.framingData.technicalNeeds,
                              estimatedUsers: e.target.value,
                            },
                          },
                        }))
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    />
                  </div>
                </div>
              </section>

              {activeProject.outputs.architecture && (
                <section className="space-y-4">
                  <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
                    <h3 className="text-sm font-bold text-sky-300 mb-1">
                      Patron recommandé : {activeProject.outputs.architecture.recommendedPatternName}
                    </h3>
                    <p className="text-xs text-slate-300 leading-relaxed">
                      {activeProject.outputs.architecture.rationale}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {(activeProject.outputs.architecture.compositions || []).map((comp) => {
                      const selected = (activeProject.outputs.chosenTier || 'equilibree') === comp.tier;
                      return (
                        <div
                          key={comp.tier}
                          onClick={() =>
                            updateActiveProject((p) => ({
                              ...p,
                              outputs: { ...p.outputs, chosenTier: comp.tier },
                            }))
                          }
                          className={`rounded-2xl border p-4 cursor-pointer transition space-y-2.5 ${
                            selected
                              ? 'border-sky-500 bg-sky-500/10'
                              : 'border-slate-800 bg-slate-900/70 hover:border-slate-700'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold uppercase text-sky-400">
                              {comp.label || comp.tier}
                            </span>
                            <span className="text-xs font-mono text-emerald-300">
                              {comp.estimatedMonthlyRange}
                            </span>
                          </div>
                          <p className="text-xs text-slate-300">{comp.description}</p>
                          {comp.budgetWarnings && comp.budgetWarnings.length > 0 && (
                            <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 p-2 text-[11px] text-amber-200">
                              {comp.budgetWarnings.join(' · ')}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}
            </div>
          )}

          {/* TAB 3: PROMPT GENERATORS */}
          {activeTab === 'prompts' && (
            <div className="space-y-6 max-w-5xl">
              <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold text-white">
                      Générateur A : Prompt Universel (Nouveau Projet)
                    </h2>
                    <p className="text-xs text-slate-400">Cible : {activeProject.targetAI}</p>
                  </div>
                  <button
                    type="button"
                    onClick={handleGenerateUniversalPrompt}
                    disabled={busyAction === 'prompt'}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-semibold transition"
                  >
                    <Bot className="w-4 h-4" />
                    {busyAction === 'prompt' ? 'Génération...' : 'Générer Prompt Universel'}
                  </button>
                </div>

                {activeProject.outputs.universalPrompt && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => handleCopyText(activeProject.outputs.universalPrompt || '')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        Copier
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleExportPdf(
                            activeProject.framingData.identity.name,
                            activeProject.outputs.universalPrompt || ''
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs"
                      >
                        <Download className="w-3.5 h-3.5" />
                        PDF
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void handleExportDocx(
                            activeProject.framingData.identity.name,
                            activeProject.outputs.universalPrompt || ''
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs"
                      >
                        <Download className="w-3.5 h-3.5" />
                        DOCX
                      </button>
                    </div>
                    <pre className="rounded-xl border border-slate-800 bg-slate-950 p-4 text-xs font-mono text-slate-200 whitespace-pre-wrap max-h-96 overflow-y-auto">
                      {activeProject.outputs.universalPrompt}
                    </pre>
                  </div>
                )}
              </section>

              <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
                <h2 className="text-base font-bold text-white">
                  Générateur B : Reprise & Mise à jour non régressive
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      URL / Dépôt du projet existant
                    </label>
                    <input
                      type="text"
                      value={activeProject.framingData.existingProject.repoOrUrl}
                      onChange={(e) =>
                        updateActiveProject((p) => ({
                          ...p,
                          framingData: {
                            ...p.framingData,
                            existingProject: {
                              ...p.framingData.existingProject,
                              isExisting: true,
                              repoOrUrl: e.target.value,
                            },
                          },
                        }))
                      }
                      placeholder="https://github.com/..."
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Stratégie de migration</label>
                    <select
                      value={activeProject.framingData.existingProject.selectedStrategy}
                      onChange={(e) =>
                        updateActiveProject((p) => ({
                          ...p,
                          framingData: {
                            ...p.framingData,
                            existingProject: {
                              ...p.framingData.existingProject,
                              selectedStrategy: e.target.value as StudioProject['framingData']['existingProject']['selectedStrategy'],
                            },
                          },
                        }))
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    >
                      <option value="modification_minimale">Modification minimale (chirurgicale)</option>
                      <option value="amelioration_architecture">Amélioration architecture</option>
                      <option value="fusion_intelligente">Fusion intelligente (recommandée)</option>
                      <option value="reconstruction_partielle">Reconstruction partielle ciblée</option>
                    </select>
                  </div>
                </div>
                <textarea
                  rows={3}
                  value={activeProject.framingData.existingProject.updateGoals}
                  onChange={(e) =>
                    updateActiveProject((p) => ({
                      ...p,
                      framingData: {
                        ...p.framingData,
                        existingProject: {
                          ...p.framingData.existingProject,
                          isExisting: true,
                          updateGoals: e.target.value,
                        },
                      },
                    }))
                  }
                  placeholder="Évolutions demandées et contraintes de non-régression..."
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={handleAnalyzeExisting}
                    disabled={busyAction === 'existing'}
                    className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold transition"
                  >
                    {busyAction === 'existing' ? 'Analyse...' : '1. Analyser l’existant'}
                  </button>
                  <button
                    type="button"
                    onClick={handleGenerateUpdatePrompt}
                    disabled={busyAction === 'updatePrompt'}
                    className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition"
                  >
                    {busyAction === 'updatePrompt' ? 'Génération...' : '2. Générer Prompt de Mise à Jour'}
                  </button>
                </div>

                {activeProject.outputs.updatePrompt && (
                  <pre className="rounded-xl border border-slate-800 bg-slate-950 p-4 text-xs font-mono text-slate-200 whitespace-pre-wrap max-h-80 overflow-y-auto">
                    {activeProject.outputs.updatePrompt}
                  </pre>
                )}
              </section>
            </div>
          )}

          {/* TAB 4: MARKETING */}
          {activeTab === 'marketing' && (
            <div className="space-y-6 max-w-5xl">
              <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold text-white">
                      Stratégie SEO, Acquisition & Rentabilisation
                    </h2>
                    <p className="text-xs text-slate-400">
                      Plan en 17 points adapté à votre budget publicitaire.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleGenerateMarketing}
                    disabled={busyAction === 'marketing'}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-semibold transition"
                  >
                    <TrendingUp className="w-4 h-4" />
                    {busyAction === 'marketing' ? 'Génération...' : 'Générer Stratégie Marketing'}
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      Budget publicitaire mensuel ({activeProject.framingData.budget.currency})
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={activeProject.framingData.marketing.monthlyAdBudget}
                      onChange={(e) =>
                        updateActiveProject((p) => ({
                          ...p,
                          framingData: {
                            ...p.framingData,
                            marketing: {
                              ...p.framingData.marketing,
                              monthlyAdBudget: Number(e.target.value) || 0,
                            },
                          },
                        }))
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Modèle de rentabilisation</label>
                    <input
                      type="text"
                      value={activeProject.framingData.marketing.monetizationModel}
                      onChange={(e) =>
                        updateActiveProject((p) => ({
                          ...p,
                          framingData: {
                            ...p.framingData,
                            marketing: {
                              ...p.framingData.marketing,
                              monetizationModel: e.target.value,
                            },
                          },
                        }))
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                    />
                  </div>
                </div>

                {activeProject.outputs.marketing && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                    <div className="rounded-xl border border-slate-800 bg-slate-950 p-4 space-y-2">
                      <h3 className="text-xs font-bold uppercase text-sky-400">Positionnement & Valeur</h3>
                      <p className="text-xs text-slate-300">
                        {activeProject.outputs.marketing.valueProposition}
                      </p>
                      <p className="text-xs text-slate-400">
                        {activeProject.outputs.marketing.commercialPositioning}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-800 bg-slate-950 p-4 space-y-2">
                      <h3 className="text-xs font-bold uppercase text-emerald-400">Stratégie SEO</h3>
                      <p className="text-xs text-slate-300">
                        {activeProject.outputs.marketing.seoStrategy}
                      </p>
                    </div>
                  </div>
                )}
              </section>
            </div>
          )}

          {/* TAB 5: BOLT.DIY, INTEGRATION VAULT & DEPLOYMENT CENTER */}
          {activeTab === 'hub' && (
            <BuilderHubPanel
              project={activeProject}
              selectedProvider={selectedProvider}
              selectedModel={selectedModel}
              onChangeProviderModel={handleChangeProviderModel}
              onUpdateProject={updateActiveProject}
              onNotify={notify}
            />
          )}

          {/* TAB 6: UNIVERSAL PAYMENT ENGINE */}
          {activeTab === 'payments' && (
            <PaymentArchitectPanel
              project={activeProject}
              onUpdateProject={updateActiveProject}
              onNotify={notify}
            />
          )}

          {/* TAB 7: AI PROJECT AUDITOR & REPAIR */}
          {activeTab === 'auditor' && (
            <ProjectAuditorPanel
              project={activeProject}
              selectedProvider={selectedProvider}
              selectedModel={selectedModel}
              onUpdateProject={updateActiveProject}
              onRestoreProjectSnapshot={handleRestoreProjectSnapshot}
              onNotify={notify}
            />
          )}
        </main>
      </div>
    </div>
  );
}

export default App;
