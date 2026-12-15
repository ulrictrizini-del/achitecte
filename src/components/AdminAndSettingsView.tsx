import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  LogOut,
  Moon,
  Plus,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import { studioApi, type ModelsDiscoveryResponse } from '../services/apiClient';
import { deleteCatalogItemHybrid, saveCatalogItemHybrid } from '../services/projectSyncService';
import {
  ActivityLogEntry,
  CatalogItem,
  ProjectRecord,
  SyncConflictRecord,
  UserProfile,
} from '../types/studio';
import { Activity, Lock, Unlock } from 'lucide-react';
import {
  AI_EXECUTION_MODE_LABELS,
  getGlobalAiConfig,
  setGlobalAiConfig,
  setGlobalAiExecutionMode,
} from '../utils/aiConfig';
import { normalizeProjectRecord } from '../utils/firestoreNormalizer';
import type { AiExecutionMode } from '../types/studio';

interface AdminAndSettingsViewProps {
  view: 'admin' | 'settings';
  userProfile: UserProfile | null;
  ownerEmail: string;
  sessionTimeoutMinutes: number;
  onChangeSessionTimeout: (minutes: number) => void;
  onForceReauthSignOut: () => Promise<void> | void;
  openAccessMode?: boolean;
  onToggleOpenAccess?: (enabled: boolean) => void;
  hasFirebaseUser?: boolean;
  onStartGoogleSignIn?: () => Promise<void> | void;
  onSyncProjectAiModel?: (providerId: string, model: string) => void;
  onOpenAiDiagnostics?: () => void;
  isOnline: boolean;
  darkMode: boolean;
  projects: ProjectRecord[];
  customCatalog: CatalogItem[];
  activities: ActivityLogEntry[];
  pendingSyncCount: number;
  syncStatusMessage: string;
  syncConflicts: SyncConflictRecord[];
  onResolveConflict: (
    conflict: SyncConflictRecord,
    resolution: 'keep_local' | 'keep_remote' | 'merge'
  ) => Promise<void> | void;
  onToggleDarkMode: () => void;
  onManualSync: () => Promise<void> | void;
  onImportProjectsBackup: (projects: ProjectRecord[]) => Promise<void> | void;
  onRefreshCatalog: () => Promise<void> | void;
}

export const AdminAndSettingsView: React.FC<AdminAndSettingsViewProps> = ({
  view,
  userProfile,
  ownerEmail,
  sessionTimeoutMinutes,
  onChangeSessionTimeout,
  onForceReauthSignOut,
  openAccessMode = true,
  onToggleOpenAccess,
  hasFirebaseUser = false,
  onStartGoogleSignIn,
  onSyncProjectAiModel,
  onOpenAiDiagnostics,
  isOnline,
  darkMode,
  projects,
  customCatalog,
  activities,
  pendingSyncCount,
  syncStatusMessage,
  syncConflicts,
  onResolveConflict,
  onToggleDarkMode,
  onManualSync,
  onImportProjectsBackup,
  onRefreshCatalog,
}) => {
  // Dynamic AI Provider & Gemini model discovery state
  const [selectedProvider, setSelectedProvider] = useState<string>(() => getGlobalAiConfig().providerId);
  const [selectedModel, setSelectedModel] = useState<string>(() => getGlobalAiConfig().model);
  const [executionMode, setExecutionMode] = useState<AiExecutionMode>(() => getGlobalAiConfig().executionMode);
  const [modelsDiscovery, setModelsDiscovery] = useState<ModelsDiscoveryResponse | null>(null);
  const [modelProbeResult, setModelProbeResult] = useState<string>('');
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Admin Catalog form
  const [newTitle, setNewTitle] = useState('');
  const [newKind, setNewKind] = useState<CatalogItem['kind']>('tool');
  const [newCategory, setNewCategory] = useState('backend');
  const [newDescription, setNewDescription] = useState('');

  useEffect(() => {
    if (view !== 'settings' || !isOnline) return;
    let mounted = true;
    studioApi
      .discoverModels()
      .then((res) => {
        if (!mounted) return;
        setModelsDiscovery(res);
      })
      .catch(() => undefined);
    return () => {
      mounted = false;
    };
  }, [view, isOnline]);

  const persistAiSelection = (providerId: string, model: string, modeOverride?: AiExecutionMode) => {
    setSelectedProvider(providerId);
    setSelectedModel(model);
    if (modeOverride) {
      setExecutionMode(modeOverride);
    }
    setGlobalAiConfig(providerId, model, modeOverride || executionMode);
    onSyncProjectAiModel?.(providerId, model);
  };

  const handleDiscoverGeminiModels = async () => {
    setBusy('discover');
    setNotice(null);
    try {
      const res = await studioApi.discoverModels();
      setModelsDiscovery(res);
      if (res.gemini.verified && res.gemini.recommendedModel) {
        persistAiSelection('google_gemini', res.gemini.recommendedModel);
        setNotice({
          type: 'success',
          text: `${res.gemini.availableModels.length} modèle(s) Gemini disponibles. Modèle recommandé sélectionné : ${res.gemini.recommendedModel}`,
        });
      } else {
        setNotice({
          type: 'error',
          text: res.gemini.error || 'Clé Gemini non configurée ou inaccessible côté serveur.',
        });
      }
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Erreur lors du listage des modèles Gemini.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleTestLiveModel = async () => {
    setBusy('testModel');
    setModelProbeResult('');
    try {
      const res = await studioApi.testAiProvider({
        providerId: selectedProvider,
        model: selectedModel,
        runLiveProbe: true,
      });
      setModelProbeResult(
        `${res.message}${res.modelOutputPreview ? ` — Réponse : "${res.modelOutputPreview}"` : ''}`
      );
      setNotice({ type: res.reachable ? 'success' : 'error', text: res.message });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Échec du test modèle en direct.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleExportJsonBackup = () => {
    const safeProjects = projects.map((p) => normalizeProjectRecord(p, p.ownerId));
    const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), projects: safeProjects }, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ai-architect-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJsonBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const raw = JSON.parse(await file.text()) as { projects?: ProjectRecord[] } | ProjectRecord[];
      const list = Array.isArray(raw) ? raw : raw.projects || [];
      const normalized = list
        .filter((p) => p && typeof p.id === 'string')
        .map((p) => normalizeProjectRecord(p, userProfile?.uid || p.ownerId));
      await onImportProjectsBackup(normalized);
      setNotice({ type: 'success', text: `${normalized.length} dossier(s) importé(s) et normalisé(s).` });
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Fichier JSON invalide.' });
    } finally {
      e.target.value = '';
    }
  };

  const handleAddCatalogItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    const actorUid = userProfile?.uid || 'local_owner';
    setBusy('addCat');
    try {
      const now = new Date().toISOString();
      const item: CatalogItem = {
        id: `cat_${Date.now()}`,
        kind: newKind,
        title: newTitle.trim(),
        category: newCategory.trim() || 'general',
        description: newDescription.trim() || undefined,
        isActive: true,
        sortOrder: customCatalog.length + 1,
        metadata: {},
        updatedBy: actorUid,
        createdAt: now,
        updatedAt: now,
      };
      await saveCatalogItemHybrid(item, actorUid);
      setNewTitle('');
      setNewDescription('');
      await onRefreshCatalog();
      setNotice({
        type: 'success',
        text: hasFirebaseUser
          ? 'Élément ajouté au catalogue Firestore.'
          : 'Élément ajouté au catalogue local (IndexedDB).',
      });
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Erreur ajout catalogue.' });
    } finally {
      setBusy(null);
    }
  };

  const handleDeleteCatalogItem = async (id: string) => {
    setBusy(`del_${id}`);
    try {
      await deleteCatalogItemHybrid(id);
      await onRefreshCatalog();
      setNotice({ type: 'success', text: 'Élément supprimé du catalogue.' });
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Erreur suppression.' });
    } finally {
      setBusy(null);
    }
  };

  if (view === 'admin') {
    return (
      <div className="space-y-6 max-w-5xl">
        <div>
          <h2 className="font-display text-lg font-bold flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-blue-600" />
            Administration du Studio & Catalogue Dynamique
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Gérez les éléments personnalisés du catalogue Firestore et consultez le journal d’audit.
          </p>
        </div>

        {notice && (
          <div
            className={`rounded-xl border px-4 py-3 text-xs font-medium flex items-center gap-2 ${
              notice.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200'
                : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200'
            }`}
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{notice.text}</span>
          </div>
        )}

        <form
          onSubmit={handleAddCatalogItem}
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3"
        >
          <h3 className="font-semibold text-sm">Ajouter un élément au catalogue Firestore</h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Titre (ex: Coolify Auto-hébergé)"
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
            />
            <select
              value={newKind}
              onChange={(e) => setNewKind(e.target.value as CatalogItem['kind'])}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
            >
              <option value="tool">Outil / SDK</option>
              <option value="architecture">Architecture</option>
              <option value="project_type">Type de projet</option>
              <option value="prompt_template">Modèle de prompt</option>
            </select>
            <input
              type="text"
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value)}
              placeholder="Catégorie (ex: hosting, backend...)"
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={newDescription}
              onChange={(e) => setNewDescription(e.target.value)}
              placeholder="Description courte..."
              className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
            />
            <button
              type="submit"
              disabled={busy === 'addCat' || !isOnline}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white"
            >
              <Plus className="h-4 w-4" />
              Ajouter
            </button>
          </div>
        </form>

        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <h3 className="font-semibold text-sm">Catalogue personnalisé ({customCatalog.length})</h3>
          {customCatalog.length === 0 ? (
            <p className="text-xs text-slate-500">Aucun élément personnalisé enregistré.</p>
          ) : (
            <div className="space-y-2">
              {customCatalog.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs"
                >
                  <div>
                    <strong>{item.title}</strong>{' '}
                    <span className="text-slate-500">
                      ({item.kind} · {item.category})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteCatalogItem(item.id)}
                    className="p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <h3 className="font-semibold text-sm">Journal d’activité propriétaire ({activities.length})</h3>
          <div className="space-y-1.5 max-h-64 overflow-y-auto">
            {activities.map((a) => (
              <div
                key={a.id}
                className="flex items-center justify-between rounded-xl bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs"
              >
                <span>
                  <strong>{a.action}</strong> — {a.details}
                </span>
                <span className="text-[11px] text-slate-400">
                  {new Date(a.createdAt).toLocaleString('fr-FR')}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>
    );
  }

  // SETTINGS VIEW (Includes Dynamic Gemini Model Selector & Test + Sync + Backup + Security)
  const currentProviderModels =
    modelsDiscovery?.providers.find((p) => p.id === selectedProvider)?.availableModels ||
    (selectedProvider === 'google_gemini'
      ? modelsDiscovery?.gemini.availableModels || ['gemini-3.5-flash-lite', 'gemini-4-hydrogen']
      : []);

  return (
    <div className="space-y-6 max-w-5xl">
      <div>
        <h2 className="font-display text-lg font-bold flex items-center gap-2">
          <Settings className="h-5 w-5 text-blue-600" />
          Paramètres IA, Synchronisation & Sécurité
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Compte propriétaire : {ownerEmail} · Statut synchro : {syncStatusMessage}
        </p>
      </div>

      {notice && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs font-medium flex items-center gap-2 ${
            notice.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200'
              : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200'
          }`}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice.text}</span>
        </div>
      )}

      {/* Dynamic Gemini & AI Provider Selector */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-semibold text-sm flex items-center gap-2">
              <Cpu className="h-4 w-4 text-blue-600" />
              Sélection Dynamique du Fournisseur & Modèle Gemini
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Liste en direct les modèles réellement accessibles par votre clé serveur (évite toute erreur 404).
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {onOpenAiDiagnostics && (
              <button
                type="button"
                onClick={onOpenAiDiagnostics}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[40px]"
              >
                <Activity className="h-3.5 w-3.5 text-sky-600" />
                Console Diagnostic IA
              </button>
            )}
            <button
              type="button"
              disabled={busy === 'discover' || !isOnline}
              onClick={handleDiscoverGeminiModels}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold min-h-[40px]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busy === 'discover' ? 'animate-spin' : ''}`} />
              Actualiser modèles Gemini
            </button>
            <button
              type="button"
              disabled={busy === 'testModel' || !isOnline}
              onClick={handleTestLiveModel}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-white min-h-[40px]"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {busy === 'testModel' ? 'Test en cours...' : 'Tester le modèle en direct'}
            </button>
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
            Mode d’exécution IA global
          </p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            {(['strict_imposed', 'auto', 'local'] as AiExecutionMode[]).map((mode) => {
              const info = AI_EXECUTION_MODE_LABELS[mode];
              const active = executionMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    setExecutionMode(mode);
                    setGlobalAiExecutionMode(mode);
                    setNotice({
                      type: 'success',
                      text: `Mode IA réglé sur : ${info.label}`,
                    });
                  }}
                  className={`text-left rounded-xl border p-3 transition min-h-[56px] ${
                    active
                      ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/30'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950'
                  }`}
                >
                  <p className="text-xs font-semibold">{info.shortLabel}</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                    {info.description}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-slate-500 mb-1">Fournisseur IA actif</label>
            <select
              value={selectedProvider}
              onChange={(e) => {
                const nextProv = e.target.value;
                const found = modelsDiscovery?.providers.find((p) => p.id === nextProv);
                persistAiSelection(nextProv, found?.defaultModel || selectedModel);
              }}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
            >
              {(modelsDiscovery?.providers || [
                { id: 'google_gemini', label: 'Google Gemini (Serveur)', configured: true },
                { id: 'openrouter', label: 'OpenRouter (Serveur)', configured: false },
                { id: 'groq', label: 'Groq (Serveur)', configured: false },
                { id: 'openai_compatible', label: 'OpenAI Compatible (Serveur)', configured: false },
              ]).map((prov) => (
                <option key={prov.id} value={prov.id}>
                  {prov.label} {prov.configured ? '(Configuré)' : '(Clé serveur absente)'}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-500 mb-1">Modèle sélectionné</label>
            <div className="flex gap-2">
              {currentProviderModels.length > 0 ? (
                <select
                  value={selectedModel}
                  onChange={(e) => persistAiSelection(selectedProvider, e.target.value)}
                  className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                >
                  {!currentProviderModels.includes(selectedModel) && (
                    <option value={selectedModel}>{selectedModel}</option>
                  )}
                  {currentProviderModels.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={selectedModel}
                  onChange={(e) => persistAiSelection(selectedProvider, e.target.value)}
                  className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
              )}
            </div>
          </div>
        </div>

        {modelProbeResult && (
          <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 text-xs">
            {modelProbeResult}
          </div>
        )}
      </section>

      {/* Sync & Conflicts */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-semibold text-sm">Synchronisation Firestore & File locale IndexedDB</h3>
            <p className="text-xs text-slate-500">
              {pendingSyncCount} élément(s) en attente · {syncStatusMessage}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void onManualSync()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Synchroniser maintenant
            </button>
            <button
              type="button"
              onClick={handleExportJsonBackup}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold"
            >
              <Download className="h-3.5 w-3.5" />
              Exporter JSON
            </button>
            <label className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold cursor-pointer">
              <Upload className="h-3.5 w-3.5" />
              Importer JSON
              <input type="file" accept=".json" onChange={handleImportJsonBackup} className="hidden" />
            </label>
          </div>
        </div>

        {syncConflicts.length > 0 && (
          <div className="space-y-2 pt-2">
            <p className="text-xs font-semibold text-amber-600 flex items-center gap-1.5">
              <AlertTriangle className="h-4 w-4" />
              Conflits détectés ({syncConflicts.length})
            </p>
            {syncConflicts.map((c) => (
              <div
                key={c.projectId}
                className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/20 p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <span>Projet : {c.localProject.name}</span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void onResolveConflict(c, 'keep_local')}
                    className="rounded-lg bg-blue-600 px-2.5 py-1 text-white"
                  >
                    Garder local
                  </button>
                  <button
                    type="button"
                    onClick={() => void onResolveConflict(c, 'keep_remote')}
                    className="rounded-lg bg-slate-700 px-2.5 py-1 text-white"
                  >
                    Garder cloud
                  </button>
                  <button
                    type="button"
                    onClick={() => void onResolveConflict(c, 'merge')}
                    className="rounded-lg bg-emerald-600 px-2.5 py-1 text-white"
                  >
                    Fusionner
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Security & Access Mode Control */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="font-semibold text-sm flex items-center gap-2">
              {openAccessMode ? (
                <Unlock className="h-4 w-4 text-amber-500" />
              ) : (
                <Lock className="h-4 w-4 text-emerald-600" />
              )}
              Mode d’accès & Sécurité du Studio
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {openAccessMode
                ? 'Accès libre temporaire activé : utilisation immédiate sans écran de blocage. Pensez à réactiver la sécurité Google stricte avant une mise en ligne publique.'
                : `Accès strict activé : connexion Google vérifiée requise (${ownerEmail}).`}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {!hasFirebaseUser && onStartGoogleSignIn && (
              <button
                type="button"
                onClick={() => void onStartGoogleSignIn()}
                disabled={!isOnline}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-white"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                Connecter Google (Synchro Cloud)
              </button>
            )}
            {onToggleOpenAccess && (
              <button
                type="button"
                onClick={() => onToggleOpenAccess(!openAccessMode)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold border ${
                  openAccessMode
                    ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200'
                    : 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200'
                }`}
              >
                {openAccessMode ? (
                  <>
                    <Lock className="h-3.5 w-3.5" />
                    Réactiver la sécurité Google
                  </>
                ) : (
                  <>
                    <Unlock className="h-3.5 w-3.5" />
                    Activer Accès Libre temporaire
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Theme & Security timeout */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <h3 className="font-semibold text-sm">Apparence & Session de sécurité</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
          <div className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 px-4 py-3">
            <span className="text-xs font-medium">Thème d’interface</span>
            <button
              type="button"
              onClick={onToggleDarkMode}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold"
            >
              {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              {darkMode ? 'Passer en mode clair' : 'Passer en mode sombre'}
            </button>
          </div>
          <div className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 px-4 py-3 gap-3">
            <span className="text-xs font-medium">Verrouillage d’inactivité</span>
            <select
              value={sessionTimeoutMinutes}
              onChange={(e) => onChangeSessionTimeout(Number(e.target.value))}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs"
            >
              <option value={15}>15 minutes</option>
              <option value={30}>30 minutes</option>
              <option value={60}>60 minutes</option>
              <option value={0}>Désactivé</option>
            </select>
          </div>
        </div>
        {hasFirebaseUser && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => void onForceReauthSignOut()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 dark:border-rose-900/60 text-rose-600 px-3.5 py-2 text-xs font-semibold"
            >
              <LogOut className="h-3.5 w-3.5" />
              Déconnexion Google
            </button>
          </div>
        )}
      </section>
    </div>
  );
};
