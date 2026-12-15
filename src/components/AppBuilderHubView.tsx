import React, { useEffect, useState } from 'react';
import JSZip from 'jszip';
import {
  ArrowRight,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FolderPlus,
  GitBranch,
  Globe,
  HardDriveUpload,
  Rocket,
  Server,
  ShieldAlert,
} from 'lucide-react';
import { studioApi } from '../services/apiClient';
import { CatalogItem, ContextTransferPayload, InstanceAccessScope, ProjectRecord } from '../types/studio';
import { generateMermaidArchitecture } from './ArchitectureDiagramCard';
import { normalizeProjectRecord } from '../utils/firestoreNormalizer';
import { inspectZipArchiveSafely, SafeZipInspectionResult } from '../utils/zipImportGuard';

interface AppBuilderHubViewProps {
  projects: ProjectRecord[];
  activeProject: ProjectRecord | null;
  isOnline: boolean;
  adminCatalog: CatalogItem[];
  onSelectProject: (projectId: string) => void;
  onCreateProject: () => void;
  onChangeProject: (updated: ProjectRecord) => void;
  onSaveProject: (updated: ProjectRecord) => Promise<void> | void;
  onContinueToIntegrationGuides: () => void;
  onTransferContext?: (payload: ContextTransferPayload) => void;
}

function classifyScope(rawUrl: string): InstanceAccessScope {
  const lower = rawUrl.trim().toLowerCase();
  if (!lower) return 'localhost';
  try {
    const u = new URL(lower);
    const h = u.hostname;
    if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '0.0.0.0') {
      return 'localhost';
    }
    if (
      h.endsWith('.local') ||
      h.endsWith('.internal') ||
      /^192\.168\./.test(h) ||
      /^10\./.test(h) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(h)
    ) {
      return 'local_network';
    }
    return u.protocol === 'https:' ? 'public_https' : 'local_network';
  } catch {
    return 'localhost';
  }
}

export const AppBuilderHubView: React.FC<AppBuilderHubViewProps> = ({
  projects,
  activeProject,
  isOnline,
  onSelectProject,
  onCreateProject,
  onChangeProject,
  onSaveProject,
  onContinueToIntegrationGuides,
  onTransferContext,
}) => {
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [githubInput, setGithubInput] = useState(
    activeProject?.outputs.builderHub.lastGithubRepoUrl || ''
  );
  const [zipInspection, setZipInspection] = useState<SafeZipInspectionResult | null>(null);
  const [serverProviders, setServerProviders] = useState<
    Array<{ id: string; envVar: string; configured: boolean }>
  >([]);

  useEffect(() => {
    if (!isOnline) return;
    let mounted = true;
    studioApi
      .getServerProviders()
      .then((res) => {
        if (mounted && Array.isArray(res.providers)) {
          setServerProviders(res.providers);
        }
      })
      .catch(() => undefined);
    return () => {
      mounted = false;
    };
  }, [isOnline]);

  if (!activeProject) {
    return (
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center space-y-3">
        <p className="text-sm text-slate-500">Aucun projet sélectionné.</p>
        <button
          type="button"
          onClick={onCreateProject}
          className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white min-h-[42px]"
        >
          <FolderPlus className="h-4 w-4" />
          Créer un projet
        </button>
      </div>
    );
  }

  const hub = activeProject.outputs.builderHub;

  const buildBoltEnvLocal = (): string => {
    const versionNote =
      hub.boltVersionTarget === 'v1.x'
        ? '# Configuration Bolt.diy v1.x — Modèle sécurisé sans valeurs secrètes'
        : '# Configuration Bolt.diy v0.0.7+ — Modèle sécurisé sans valeurs secrètes';
    const providerLines =
      serverProviders.length > 0
        ? serverProviders.map(
            (p) =>
              `# ${p.id} (${p.configured ? 'clé détectée côté Studio serveur' : 'non configuré côté Studio'})\n${p.envVar}=`
          )
        : ['GEMINI_API_KEY=', 'OPENROUTER_API_KEY=', 'GROQ_API_KEY=', 'OPENAI_API_KEY='];

    return [
      versionNote,
      '# Renseignez vos clés localement uniquement dans .env.local (ne jamais commiter).',
      'GOOGLE_GENERATIVE_AI_API_KEY=',
      ...providerLines,
      'VITE_LOG_LEVEL=info',
      '',
    ].join('\n');
  };

  const patchHub = async (patch: Partial<ProjectRecord['outputs']['builderHub']>, msg?: string) => {
    const next = normalizeProjectRecord(
      {
        ...activeProject,
        outputs: {
          ...activeProject.outputs,
          builderHub: { ...activeProject.outputs.builderHub, ...patch },
        },
        updatedAt: new Date().toISOString(),
      },
      activeProject.ownerId
    );
    onChangeProject(next);
    await onSaveProject(next);
    if (msg) setNotice({ type: 'success', text: msg });
  };

  const handleProbeInstance = async () => {
    const scope = classifyScope(hub.instanceUrl);
    if (scope === 'localhost' || scope === 'local_network') {
      const msg =
        scope === 'localhost'
          ? 'Instance localhost détectée : accessible directement depuis votre navigateur local (jamais sondée depuis le serveur cloud).'
          : 'Instance réseau local (LAN) détectée : accessible sur votre réseau local uniquement.';
      await patchHub(
        {
          instanceScope: scope,
          lastProbeStatus: 'a_configurer',
          lastProbeMessage: msg,
          lastProbedAt: new Date().toISOString(),
        },
        msg
      );
      return;
    }

    if (!isOnline) {
      setNotice({ type: 'error', text: 'Impossible de sonder une URL HTTPS publique hors ligne.' });
      return;
    }

    setBusy('probe');
    try {
      const res = await studioApi.probeBuilderInstance({
        url: hub.instanceUrl,
        builderId: hub.targetBuilder,
      });
      await patchHub({
        instanceScope: scope,
        lastProbeStatus: res.status,
        lastProbeMessage: res.message,
        lastProbedAt: new Date().toISOString(),
      });
      setNotice({ type: res.reachable ? 'success' : 'error', text: res.message });
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Erreur sonde instance.' });
    } finally {
      setBusy(null);
    }
  };

  const handleImportGithub = async () => {
    if (!githubInput.trim()) return;
    setBusy('github');
    try {
      const res = (await studioApi.importGithubRepo(githubInput.trim())) as {
        owner: string;
        repo: string;
        defaultBranch: string;
        detectedStack: string[];
        manifestFiles: string[];
      };
      await patchHub(
        {
          lastGithubRepoUrl: githubInput.trim(),
          lastGithubSummary: {
            owner: res.owner,
            repo: res.repo,
            defaultBranch: res.defaultBranch,
            detectedStack: res.detectedStack || [],
            manifestFiles: res.manifestFiles || [],
          },
        },
        `Dépôt ${res.owner}/${res.repo} analysé (${(res.manifestFiles || []).length} fichiers).`
      );
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Erreur import GitHub.' });
    } finally {
      setBusy(null);
    }
  };

  const handleZipInspect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy('zip');
    try {
      const inspected = await inspectZipArchiveSafely(file);
      setZipInspection(inspected);
      setNotice({
        type: 'success',
        text: `Archive inspectée : ${inspected.acceptedFiles.length} fichier(s) lus, ${inspected.rejectedPaths.length} rejeté(s).`,
      });
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Erreur lecture ZIP.' });
    } finally {
      setBusy(null);
      e.target.value = '';
    }
  };

  const handleExportBoltZip = async () => {
    setBusy('export');
    try {
      const safe = normalizeProjectRecord(activeProject, activeProject.ownerId);
      const zip = new JSZip();
      zip.file(
        'PROMPT_UNIVERSEL.md',
        safe.outputs.universalPrompt ||
          safe.outputs.updatePrompt ||
          `# ${safe.name}\n\n${safe.framingData.identity.summary}`
      );
      zip.file(
        'ARCHITECTURE.md',
        `# Architecture — ${safe.name}\n\n${safe.outputs.architecture?.rationale || 'À générer'}\n`
      );
      zip.file('project.json', JSON.stringify(safe, null, 2));
      zip.file('ARCHITECTURE_DIAGRAM.mmd', `${generateMermaidArchitecture(safe)}\n`);
      zip.file(
        'README_SETUP.md',
        [
          `# ${safe.name} — Pack de transfert ${hub.targetBuilder}`,
          '',
          '1. Importer le dossier dans Bolt.diy ou votre IDE.',
          '2. Copier `.env.example` vers `.env` et renseigner uniquement les clés nécessaires côté serveur.',
          '3. Lancer `npm install && npm run dev`.',
          '',
        ].join('\n')
      );
      zip.file(
        '.env.example',
        '# Aucune clé secrète exportée dans ce ZIP\nGEMINI_API_KEY=\nOPENROUTER_API_KEY=\nGROQ_API_KEY=\nINTEGRATION_VAULT_KEY=\n'
      );
      const blob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${safe.id}-bolt-diy-pack.zip`;
      a.click();
      URL.revokeObjectURL(url);
      await patchHub(
        { lastExportedAt: new Date().toISOString() },
        'Pack de transfert Bolt.diy exporté (zéro secret).'
      );
    } finally {
      setBusy(null);
    }
  };

  const downloadEnvLocal = () => {
    const content = buildBoltEnvLocal();
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = '.env.local';
    a.click();
    URL.revokeObjectURL(url);
    setNotice({ type: 'success', text: 'Fichier modèle .env.local téléchargé (aucun secret en clair).' });
  };

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold flex items-center gap-2">
            <Rocket className="h-5 w-5 text-blue-600" />
            Centre de Création d’Applications & Connecteur Bolt.diy
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Connectez votre instance Bolt.diy (localhost, réseau local ou HTTPS public), inspectez un ZIP/GitHub, générez `.env.local` et exportez un pack propre.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={activeProject.id}
            onChange={(e) => onSelectProject(e.target.value)}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs min-h-[42px]"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={onContinueToIntegrationGuides}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold min-h-[42px]"
          >
            Voir les guides
          </button>
          {onTransferContext && (
            <button
              type="button"
              onClick={() =>
                onTransferContext({
                  sourceModule: 'builder_hub',
                  targetModule: 'integrations',
                  title: 'Transférer vers Centre des Intégrations & Coffre',
                  summary: `Plateforme : ${hub.targetBuilder} (${hub.boltVersionTarget}) · URL : ${hub.instanceUrl || 'non renseignée'}`,
                  previewText: buildBoltEnvLocal(),
                  data: { targetBuilder: hub.targetBuilder, instanceUrl: hub.instanceUrl },
                })
              }
              className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 px-3 py-2 text-xs font-semibold text-white min-h-[42px]"
            >
              <ArrowRight className="h-3.5 w-3.5" />
              Vers Intégrations
            </button>
          )}
        </div>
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

      {/* Builder instance configuration */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <h3 className="font-semibold text-sm flex items-center gap-2">
          <Server className="h-4 w-4 text-blue-600" />
          Instance Constructeur IA
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs text-slate-500 mb-1">Plateforme cible</label>
            <select
              value={hub.targetBuilder}
              onChange={(e) =>
                void patchHub({
                  targetBuilder: e.target.value as ProjectRecord['outputs']['builderHub']['targetBuilder'],
                })
              }
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm min-h-[42px]"
            >
              <option value="bolt_diy">Bolt.diy</option>
              <option value="ai_studio">Google AI Studio</option>
              <option value="budibase">Budibase</option>
              <option value="appsmith">Appsmith</option>
              <option value="custom">Autre IDE / Constructeur</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Version Bolt.diy</label>
            <select
              value={hub.boltVersionTarget}
              onChange={(e) =>
                void patchHub({ boltVersionTarget: e.target.value as 'v0.0.7+' | 'v1.x' })
              }
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm min-h-[42px]"
            >
              <option value="v1.x">v1.x (Moderne)</option>
              <option value="v0.0.7+">v0.0.7+</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Portée détectée</label>
            <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm font-mono min-h-[42px] flex items-center">
              {classifyScope(hub.instanceUrl)}
            </div>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="url"
            value={hub.instanceUrl}
            onChange={(e) => {
              const url = e.target.value;
              onChangeProject(
                normalizeProjectRecord(
                  {
                    ...activeProject,
                    outputs: {
                      ...activeProject.outputs,
                      builderHub: {
                        ...hub,
                        instanceUrl: url,
                        instanceScope: classifyScope(url),
                      },
                    },
                  },
                  activeProject.ownerId
                )
              );
            }}
            placeholder="http://localhost:5173 ou https://votre-bolt.exemple.com"
            className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm min-h-[42px]"
          />
          <button
            type="button"
            disabled={busy === 'probe'}
            onClick={() => void handleProbeInstance()}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 px-4 py-2 text-xs font-semibold text-white min-h-[42px]"
          >
            <Globe className="h-4 w-4" />
            {busy === 'probe' ? 'Vérification...' : 'Tester connexion'}
          </button>
          {hub.instanceUrl && (
            <a
              href={hub.instanceUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold min-h-[42px]"
            >
              Ouvrir
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>

        {hub.lastProbeMessage && (
          <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 text-xs text-slate-600 dark:text-slate-300 flex items-start gap-2">
            <ShieldAlert className="h-4 w-4 text-blue-500 shrink-0 mt-0.5" />
            <span>{hub.lastProbeMessage}</span>
          </div>
        )}
      </section>

      {/* Générateur .env.local pour Bolt.diy */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-semibold text-sm flex items-center gap-2">
              <FileCode2 className="h-4 w-4 text-blue-600" />
              Générateur `.env.local` pour Bolt.diy ({hub.boltVersionTarget})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Modèle sécurisé adapté à votre version Bolt.diy (aucune valeur secrète exportée côté navigateur).
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(buildBoltEnvLocal());
                setNotice({ type: 'success', text: 'Modèle .env.local copié dans le presse-papiers.' });
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold min-h-[40px]"
            >
              <Copy className="h-3.5 w-3.5" />
              Copier .env.local
            </button>
            <button
              type="button"
              onClick={downloadEnvLocal}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white min-h-[40px]"
            >
              <Download className="h-3.5 w-3.5" />
              Télécharger .env.local
            </button>
          </div>
        </div>
        <pre className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 text-xs font-mono whitespace-pre-wrap overflow-x-auto">
          {buildBoltEnvLocal()}
        </pre>
      </section>

      {/* GitHub & Safe ZIP Import + Export Pack */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <h3 className="font-semibold text-sm flex items-center gap-2">
            <GitBranch className="h-4 w-4 text-indigo-500" />
            Import Dépôt GitHub
          </h3>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="url"
              value={githubInput}
              onChange={(e) => setGithubInput(e.target.value)}
              placeholder="https://github.com/utilisateur/depot"
              className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm min-h-[42px]"
            />
            <button
              type="button"
              disabled={busy === 'github'}
              onClick={() => void handleImportGithub()}
              className="rounded-xl bg-indigo-600 hover:bg-indigo-700 px-4 py-2 text-xs font-semibold text-white min-h-[42px]"
            >
              {busy === 'github' ? 'Import...' : 'Analyser'}
            </button>
          </div>
          {hub.lastGithubSummary && (
            <div className="rounded-xl bg-slate-50 dark:bg-slate-950 p-3 text-xs space-y-1">
              <p className="font-semibold">
                {hub.lastGithubSummary.owner}/{hub.lastGithubSummary.repo} ({hub.lastGithubSummary.defaultBranch})
              </p>
              <p className="text-slate-500">
                Stack : {hub.lastGithubSummary.detectedStack.join(', ') || 'Non détectée'}
              </p>
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <h3 className="font-semibold text-sm flex items-center gap-2">
            <HardDriveUpload className="h-4 w-4 text-emerald-500" />
            Inspection ZIP Sécurisée & Export Bolt.diy
          </h3>
          <div className="flex flex-wrap gap-2">
            <label className="inline-flex items-center gap-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs cursor-pointer min-h-[42px]">
              <HardDriveUpload className="h-3.5 w-3.5" />
              <span>Inspecter un ZIP (zéro exécution)</span>
              <input type="file" accept=".zip" onChange={handleZipInspect} className="hidden" />
            </label>
            <button
              type="button"
              disabled={busy === 'export'}
              onClick={() => void handleExportBoltZip()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-xs font-semibold text-white min-h-[42px]"
            >
              <Download className="h-3.5 w-3.5" />
              Exporter Pack Bolt.diy (.zip)
            </button>
          </div>
          {zipInspection && (
            <p className="text-xs text-slate-500">
              {zipInspection.archiveName} : {zipInspection.acceptedFiles.length} fichiers inspectés (stack :{' '}
              {zipInspection.detectedStack.join(', ') || 'générique'}).
            </p>
          )}
        </section>
      </div>
    </div>
  );
};
