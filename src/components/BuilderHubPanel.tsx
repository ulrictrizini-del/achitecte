import { useState } from 'react';
import JSZip from 'jszip';
import {
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  GitBranch,
  Globe,
  HardDriveUpload,
  KeyRound,
  Lock,
  RefreshCw,
  Server,
  ShieldAlert,
  Smartphone,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { studioApi, type ModelsDiscoveryResponse } from '../services/apiClient';
import type { InstanceAccessScope, StudioProject } from '../types';
import { inspectZipArchiveSafely, type SafeZipInspectionResult } from '../utils/zipImportGuard';

interface BuilderHubPanelProps {
  project: StudioProject;
  selectedProvider: string;
  selectedModel: string;
  onChangeProviderModel: (providerId: string, model: string) => void;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject) => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

function classifyInstanceUrl(rawUrl: string): InstanceAccessScope {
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
    if (u.protocol === 'https:') {
      return 'public_https';
    }
    return 'local_network';
  } catch {
    return 'localhost';
  }
}

export function BuilderHubPanel({
  project,
  selectedProvider,
  selectedModel,
  onChangeProviderModel,
  onUpdateProject,
  onNotify,
}: BuilderHubPanelProps) {
  const hub = project.outputs.builderHub;
  const integration = project.outputs.integrationCenter;

  const [busy, setBusy] = useState<string | null>(null);
  const [modelsDiscovery, setModelsDiscovery] = useState<ModelsDiscoveryResponse | null>(null);
  const [providerTestResult, setProviderTestResult] = useState<Record<string, unknown> | null>(null);
  const [githubInput, setGithubInput] = useState(hub.lastGithubRepoUrl || '');
  const [zipImportResult, setZipImportResult] = useState<SafeZipInspectionResult | null>(null);
  const [deployUrl, setDeployUrl] = useState('');
  const [deployResult, setDeployResult] = useState<Record<string, unknown> | null>(null);

  // Coffre d'intégration
  const [vaultStatus, setVaultStatus] = useState<{ vaultStorageEnabled: boolean; message: string } | null>(null);
  const [selectedServiceId, setSelectedServiceId] = useState('paypal');
  const [secretInputKey, setSecretInputKey] = useState('clientSecret');
  const [secretInputVal, setSecretInputVal] = useState('');
  const [nonSecretEndpoint, setNonSecretEndpoint] = useState('');

  const handleDiscoverModels = async () => {
    setBusy('discover');
    try {
      const res = await studioApi.discoverModels();
      setModelsDiscovery(res);
      if (res.gemini.verified && res.gemini.recommendedModel) {
        onChangeProviderModel('google_gemini', res.gemini.recommendedModel);
        onNotify('success', `Modèles vérifiés. Recommandé : ${res.gemini.recommendedModel}`);
      } else {
        onNotify('error', res.gemini.error || 'Clé Gemini non configurée ou inaccessible.');
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erreur de découverte des modèles.');
    } finally {
      setBusy(null);
    }
  };

  const handleTestProvider = async (runLiveProbe: boolean) => {
    setBusy('testProvider');
    try {
      const res = await studioApi.testAiProvider({
        providerId: selectedProvider,
        model: selectedModel,
        runLiveProbe,
      });
      setProviderTestResult(res);
      onNotify(res.reachable ? 'success' : 'error', res.message);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Échec du test fournisseur.');
    } finally {
      setBusy(null);
    }
  };

  const handleProbeInstance = async () => {
    const scope = classifyInstanceUrl(hub.instanceUrl);
    onUpdateProject((p) => ({
      ...p,
      outputs: {
        ...p.outputs,
        builderHub: {
          ...p.outputs.builderHub,
          instanceScope: scope,
        },
      },
    }));

    if (scope === 'localhost' || scope === 'local_network') {
      const msg =
        scope === 'localhost'
          ? 'Instance localhost détectée : non joignable depuis le serveur cloud AI Studio. Ouvrez directement votre instance sur ce poste.'
          : 'Instance réseau local (LAN) détectée : accessible uniquement sur votre réseau local (PC/Android même Wi-Fi), jamais sondée depuis le serveur cloud.';
      onUpdateProject((p) => ({
        ...p,
        outputs: {
          ...p.outputs,
          builderHub: {
            ...p.outputs.builderHub,
            instanceScope: scope,
            lastProbeStatus: 'a_configurer',
            lastProbeMessage: msg,
            lastProbedAt: new Date().toISOString(),
          },
        },
      }));
      onNotify('success', msg);
      return;
    }

    setBusy('probe');
    try {
      const res = await studioApi.probeBuilderInstance({
        url: hub.instanceUrl,
        builderId: hub.targetBuilder,
      });
      onUpdateProject((p) => ({
        ...p,
        outputs: {
          ...p.outputs,
          builderHub: {
            ...p.outputs.builderHub,
            instanceScope: scope,
            lastProbeStatus: res.status,
            lastProbeMessage: res.message,
            lastProbedAt: new Date().toISOString(),
          },
        },
      }));
      onNotify(res.reachable ? 'success' : 'error', res.message);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erreur sonde instance.');
    } finally {
      setBusy(null);
    }
  };

  const handleExportBoltTransferZip = async () => {
    setBusy('exportZip');
    try {
      const zip = new JSZip();
      const projectName = project.framingData.identity.name || project.name;
      const promptText =
        project.outputs.universalPrompt ||
        project.outputs.updatePrompt ||
        `# Prompt à générer\nProjet: ${projectName}\nRésumé: ${project.framingData.identity.summary}`;

      zip.file('PROMPT_UNIVERSAL.md', promptText);
      zip.file(
        'ARCHITECTURE.md',
        `# Architecture — ${projectName}\n\n` +
          `Patron: ${project.outputs.architecture?.recommendedPatternName || 'À définir'}\n\n` +
          `${project.outputs.architecture?.rationale || ''}\n\n` +
          `## Paiements configurés\n${JSON.stringify(project.outputs.paymentArchitecture, null, 2)}\n`
      );
      zip.file(
        'INSTRUCTIONS_BOLT_DIY.md',
        `# Transfert vers Bolt.diy (${hub.boltVersionTarget})\n\n` +
          `1. Ouvrez votre instance Bolt.diy (${hub.instanceUrl || 'localhost:5173 ou URL HTTPS publique'}).\n` +
          `2. Copiez le contenu de PROMPT_UNIVERSAL.md ou importez ce dossier.\n` +
          `3. Renseignez vos propres clés dans .env.local côté serveur (ne jamais commiter de secrets).\n` +
          `4. Fournisseur configuré : ${selectedProvider} / Modèle : ${selectedModel}.\n`
      );
      const enabledPayments = Object.entries(project.outputs.paymentArchitecture.adapters)
        .filter(([, v]) => v?.enabled)
        .map(([k]) => k);

      const paymentEnvLines: string[] = [];
      if (enabledPayments.length > 0) {
        paymentEnvLines.push('PAYMENT_MODE=sandbox', 'PAYMENT_WEBHOOK_HMAC_SECRET=');
      }
      if (enabledPayments.includes('paypal')) {
        paymentEnvLines.push('PAYPAL_CLIENT_ID=', 'PAYPAL_CLIENT_SECRET=', 'PAYPAL_WEBHOOK_ID=');
      }
      if (enabledPayments.includes('stripe')) {
        paymentEnvLines.push('STRIPE_SECRET_KEY=', 'STRIPE_WEBHOOK_SECRET=');
      }
      if (enabledPayments.includes('mobile_money')) {
        paymentEnvLines.push('FEDAPAY_SECRET_KEY=', 'FEDAPAY_WEBHOOK_SECRET=', 'PAYSTACK_SECRET_KEY=');
      }
      if (enabledPayments.includes('acquiring_card')) {
        paymentEnvLines.push('ACQUIRER_MERCHANT_ID=', 'ACQUIRER_API_KEY=', 'ACQUIRER_HMAC_SECRET=');
      }
      if (enabledPayments.includes('crypto')) {
        paymentEnvLines.push('BTCPAY_SERVER_URL=', 'BTCPAY_API_KEY=', 'BTCPAY_WEBHOOK_SECRET=');
      }

      zip.file(
        '.env.example',
        [
          '# Variables non sensibles pour transfert Bolt.diy — Aucune valeur secrète incluse',
          'GOOGLE_GENERATIVE_AI_API_KEY=',
          'GEMINI_API_KEY=',
          'OPEN_ROUTER_API_KEY=',
          'GROQ_API_KEY=',
          'OPENAI_API_KEY=',
          'VITE_LOG_LEVEL=info',
          hub.boltVersionTarget === 'v1.x' ? 'DEFAULT_NUM_CTX=32768' : '',
          ...paymentEnvLines,
        ]
          .filter(Boolean)
          .join('\n') + '\n'
      );
      zip.file(
        'transfer-manifest.json',
        JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            projectId: project.id,
            projectName,
            targetBuilder: hub.targetBuilder,
            boltVersionTarget: hub.boltVersionTarget,
            aiProvider: selectedProvider,
            aiModel: selectedModel,
            projectTypes: project.projectTypes,
            selectedFeatures: project.framingData.selectedFeatures,
            paymentAdaptersEnabled: Object.entries(project.outputs.paymentArchitecture.adapters)
              .filter(([, v]) => v.enabled)
              .map(([k]) => k),
          },
          null,
          2
        )
      );

      const blob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${project.id}-bolt-diy-pack.zip`;
      a.click();
      URL.revokeObjectURL(url);

      onUpdateProject((p) => ({
        ...p,
        outputs: {
          ...p.outputs,
          builderHub: {
            ...p.outputs.builderHub,
            lastExportedAt: new Date().toISOString(),
          },
        },
      }));
      onNotify('success', 'Pack ZIP de transfert Bolt.diy généré (sans secrets).');
    } finally {
      setBusy(null);
    }
  };

  const handleDownloadBoltEnvTemplate = () => {
    const lines = [
      `# Modèle .env.local compatible Bolt.diy (${hub.boltVersionTarget})`,
      '# Complétez vos clés API localement — ne partagez jamais ce fichier rempli.',
      `# Fournisseur sélectionné : ${selectedProvider} (${selectedModel})`,
      'GOOGLE_GENERATIVE_AI_API_KEY=',
      'OPEN_ROUTER_API_KEY=',
      'GROQ_API_KEY=',
      'OPENAI_API_KEY=',
      'OLLAMA_API_BASE_URL=http://127.0.0.1:11434',
      'VITE_LOG_LEVEL=info',
      hub.boltVersionTarget === 'v1.x' ? 'DEFAULT_NUM_CTX=32768' : '# DEFAULT_NUM_CTX=32768',
    ];
    const blob = new Blob([lines.join('\n') + '\n'], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = '.env.local.template';
    a.click();
    URL.revokeObjectURL(url);
    onNotify('success', 'Modèle .env.local téléchargé (variables exactes sans secrets).');
  };

  const handleImportZipFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy('importZip');
    try {
      const inspection = await inspectZipArchiveSafely(file);
      setZipImportResult(inspection);
      onNotify(
        'success',
        `Archive inspectée en lecture seule : ${inspection.acceptedFiles.length} fichier(s) sûr(s), ${inspection.rejectedPaths.length} chemin(s) rejeté(s).`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Archive ZIP invalide.');
    } finally {
      setBusy(null);
      e.target.value = '';
    }
  };

  const handleImportGithub = async () => {
    if (!githubInput.trim()) return;
    setBusy('github');
    try {
      const res = await studioApi.importGithubRepo(githubInput.trim());
      onUpdateProject((p) => ({
        ...p,
        outputs: {
          ...p.outputs,
          builderHub: {
            ...p.outputs.builderHub,
            lastGithubRepoUrl: githubInput.trim(),
            lastGithubSummary: {
              owner: String(res.owner || ''),
              repo: String(res.repo || ''),
              defaultBranch: String(res.defaultBranch || 'main'),
              detectedStack: Array.isArray(res.detectedStack) ? res.detectedStack.map(String) : [],
              manifestFiles: Array.isArray(res.manifestFiles) ? res.manifestFiles.map(String) : [],
            },
          },
        },
      }));
      onNotify('success', `Dépôt GitHub ${String(res.owner)}/${String(res.repo)} importé en lecture seule.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Échec d’import GitHub.');
    } finally {
      setBusy(null);
    }
  };

  const handleCheckVaultStatus = async () => {
    setBusy('vault');
    try {
      const st = await studioApi.getVaultStatus();
      setVaultStatus(st);
      onNotify(st.vaultStorageEnabled ? 'success' : 'error', st.message);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erreur lecture statut coffre.');
    } finally {
      setBusy(null);
    }
  };

  const handleSaveSecretToVault = async () => {
    if (!secretInputKey.trim() || !secretInputVal.trim()) {
      onNotify('error', 'Indiquez le nom du champ secret et sa valeur.');
      return;
    }
    setBusy('saveVault');
    try {
      const res = await studioApi.saveVaultSecrets(project.id, selectedServiceId, {
        [secretInputKey.trim()]: secretInputVal.trim(),
      });
      setSecretInputVal('');
      const maskedUpdate: Record<string, string> = {};
      for (const [k, v] of Object.entries(res.storedMeta || {})) {
        maskedUpdate[k] = v.maskedPreview;
      }
      onUpdateProject((p) => ({
        ...p,
        outputs: {
          ...p.outputs,
          integrationCenter: {
            ...p.outputs.integrationCenter,
            lastUpdatedAt: new Date().toISOString(),
            services: {
              ...p.outputs.integrationCenter.services,
              [selectedServiceId]: {
                serviceId: selectedServiceId,
                enabled: true,
                nonSecretValues: {
                  ...(p.outputs.integrationCenter.services[selectedServiceId]?.nonSecretValues || {}),
                  ...(nonSecretEndpoint ? { endpoint: nonSecretEndpoint } : {}),
                },
                status: 'informations_fournies',
                lastVerifiedAt: p.outputs.integrationCenter.services[selectedServiceId]?.lastVerifiedAt || null,
                lastMessage: res.message,
                vaultMaskedFields: {
                  ...(p.outputs.integrationCenter.services[selectedServiceId]?.vaultMaskedFields || {}),
                  ...maskedUpdate,
                },
              },
            },
          },
        },
      }));
      onNotify('success', res.message);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erreur sauvegarde coffre AES-256-GCM.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6 max-w-5xl">
      {/* 1. Bolt.diy Connector & Project Transfer */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <Wrench className="w-4 h-4 text-amber-400" />
              Connecteur Bolt.diy & Transfert de Projets
            </h2>
            <p className="text-xs text-slate-400">
              Distingue localhost, réseau local (LAN) et instance publique HTTPS. Compatibilité mobile Android incluse.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-300">
            <Smartphone className="w-3.5 h-3.5 text-sky-400" />
            Android : HTTPS public & export ZIP
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="md:col-span-2">
            <label className="block text-xs text-slate-400 mb-1">
              URL de votre instance Bolt.diy (A: localhost, B: LAN, C: HTTPS publique)
            </label>
            <input
              type="url"
              value={hub.instanceUrl}
              onChange={(e) => {
                const url = e.target.value;
                const scope = classifyInstanceUrl(url);
                onUpdateProject((p) => ({
                  ...p,
                  outputs: {
                    ...p.outputs,
                    builderHub: { ...p.outputs.builderHub, instanceUrl: url, instanceScope: scope },
                  },
                }));
              }}
              placeholder="http://localhost:5173 ou https://bolt.votre-domaine.com"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Version Bolt.diy ciblée</label>
            <select
              value={hub.boltVersionTarget}
              onChange={(e) =>
                onUpdateProject((p) => ({
                  ...p,
                  outputs: {
                    ...p.outputs,
                    builderHub: {
                      ...p.outputs.builderHub,
                      boltVersionTarget: e.target.value as 'v0.0.7+' | 'v1.x',
                    },
                  },
                }))
              }
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            >
              <option value="v1.x">Bolt.diy v1.x (récent)</option>
              <option value="v0.0.7+">Bolt.diy v0.0.7+</option>
            </select>
          </div>
        </div>

        {/* Instance scope explanation */}
        <div className="rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs text-slate-300 space-y-1">
          <p className="font-semibold text-sky-300">
            Portée détectée :{' '}
            {hub.instanceScope === 'localhost'
              ? 'A. Instance locale (localhost)'
              : hub.instanceScope === 'local_network'
              ? 'B. Réseau local (LAN)'
              : 'C. Instance publique HTTPS'}
          </p>
          <p className="text-slate-400">
            {hub.instanceScope === 'localhost' &&
              'Une instance localhost tourne uniquement sur votre machine et ne peut pas être vérifiée par le serveur cloud AI Studio. Sur Android, utilisez une instance publique HTTPS.'}
            {hub.instanceScope === 'local_network' &&
              'Accessible uniquement aux appareils connectés au même réseau Wi-Fi/LAN. Non accessible depuis le serveur cloud.'}
            {hub.instanceScope === 'public_https' &&
              'Instance publique HTTPS vérifiable côté serveur et ouvrable depuis PC Windows comme depuis un navigateur Android.'}
          </p>
          {hub.lastProbeMessage && (
            <p className="text-emerald-300 pt-1">Dernier contrôle : {hub.lastProbeMessage}</p>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleProbeInstance}
            disabled={busy === 'probe'}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
          >
            <Globe className="w-3.5 h-3.5" />
            Vérifier disponibilité
          </button>
          {hub.instanceUrl && (
            <a
              href={hub.instanceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Ouvrir Bolt.diy
            </a>
          )}
          <button
            type="button"
            onClick={() => {
              const txt = project.outputs.universalPrompt || project.outputs.updatePrompt || '';
              if (!txt) {
                onNotify('error', 'Générez d’abord un prompt dans l’onglet Prompts.');
                return;
              }
              void navigator.clipboard.writeText(txt);
              onNotify('success', 'Prompt copié pour Bolt.diy.');
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium"
          >
            <Copy className="w-3.5 h-3.5" />
            Copier Prompt
          </button>
          <button
            type="button"
            onClick={handleExportBoltTransferZip}
            disabled={busy === 'exportZip'}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
          >
            <Download className="w-3.5 h-3.5" />
            Exporter Pack ZIP Transfert
          </button>
          <button
            type="button"
            onClick={handleDownloadBoltEnvTemplate}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium"
          >
            <KeyRound className="w-3.5 h-3.5" />
            Modèle .env.local (sans secrets)
          </button>
        </div>

        {/* Safe ZIP & GitHub Import */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-800">
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-300">
              Importer un projet ZIP (inspection sécurisée, aucune exécution)
            </label>
            <label className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-slate-700 bg-slate-950 px-4 py-3 text-xs text-slate-300 cursor-pointer hover:border-sky-500/60">
              <HardDriveUpload className="w-4 h-4 text-sky-400" />
              <span>{busy === 'importZip' ? 'Analyse sécurisée...' : 'Choisir une archive .zip'}</span>
              <input type="file" accept=".zip" onChange={handleImportZipFile} className="hidden" />
            </label>
            {zipImportResult && (
              <div className="rounded-lg bg-slate-950 border border-slate-800 p-2.5 text-[11px] text-slate-300 space-y-1">
                <p>
                  <strong>{zipImportResult.archiveName}</strong> · {zipImportResult.acceptedFiles.length} fichiers inspectés
                </p>
                {zipImportResult.rejectedPaths.length > 0 && (
                  <p className="text-amber-300">
                    {zipImportResult.rejectedPaths.length} entrée(s) bloquée(s) par sécurité.
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-300">
              Importer un dépôt GitHub public (lecture seule)
            </label>
            <div className="flex gap-2">
              <input
                type="url"
                value={githubInput}
                onChange={(e) => setGithubInput(e.target.value)}
                placeholder="https://github.com/proprietaire/depot"
                className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              />
              <button
                type="button"
                onClick={handleImportGithub}
                disabled={busy === 'github'}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
              >
                <GitBranch className="w-3.5 h-3.5" />
                Importer
              </button>
            </div>
            {hub.lastGithubSummary && (
              <p className="text-[11px] text-emerald-300">
                {hub.lastGithubSummary.owner}/{hub.lastGithubSummary.repo} ({hub.lastGithubSummary.detectedStack.join(', ') || 'stack détectée'})
              </p>
            )}
          </div>
        </div>
      </section>

      {/* 2. Integration Center & AES-256-GCM Vault */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <Lock className="w-4 h-4 text-emerald-400" />
              AI Integration Center & Coffre Chiffré (AES-256-GCM)
            </h2>
            <p className="text-xs text-slate-400">
              Les secrets API sont chiffrés côté serveur dans Firestore. Aucun secret n’est stocké en clair dans le navigateur.
            </p>
          </div>
          <button
            type="button"
            onClick={handleCheckVaultStatus}
            disabled={busy === 'vault'}
            className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium"
          >
            Vérifier état du coffre
          </button>
        </div>

        {vaultStatus && (
          <div
            className={`rounded-xl border p-3 text-xs ${
              vaultStatus.vaultStorageEnabled
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-200'
            }`}
          >
            {vaultStatus.message}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Service</label>
            <select
              value={selectedServiceId}
              onChange={(e) => setSelectedServiceId(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            >
              <option value="paypal">PayPal</option>
              <option value="stripe">Stripe</option>
              <option value="fedapay">FedaPay (Mobile Money / Zone CFA)</option>
              <option value="paystack">Paystack (Afrique / Cartes & MoMo)</option>
              <option value="acquiring_bank">Banque Acquéreuse / Payplug / Adyen</option>
              <option value="crypto_gateway">Crypto Gateway / BTCPay</option>
              <option value="supabase">Supabase</option>
              <option value="vercel">Vercel</option>
              <option value="render">Render</option>
              <option value="github">GitHub</option>
              <option value="firebase">Firebase</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Clé du champ secret</label>
            <input
              type="text"
              value={secretInputKey}
              onChange={(e) => setSecretInputKey(e.target.value)}
              placeholder="apiKey / clientSecret / webhookSecret"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Valeur secrète (chiffrée serveur)</label>
            <input
              type="password"
              value={secretInputVal}
              onChange={(e) => setSecretInputVal(e.target.value)}
              placeholder="••••••••••••"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
          </div>
          <div className="flex items-end">
            <button
              type="button"
              onClick={handleSaveSecretToVault}
              disabled={busy === 'saveVault'}
              className="w-full px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
            >
              Sceller dans le coffre
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <input
            type="text"
            value={nonSecretEndpoint}
            onChange={(e) => setNonSecretEndpoint(e.target.value)}
            placeholder="URL ou identifiant non sensible (optionnel)"
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
          />
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Server className="w-4 h-4 shrink-0" />
            <span>
              Environnement actif :{' '}
              <strong className="text-white">{integration.environment.toUpperCase()}</strong> ·{' '}
              {Object.keys(integration.services).length} service(s) configuré(s)
            </span>
          </div>
        </div>
      </section>

      {/* 3. Deployment Center Probe */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-3">
        <h2 className="text-base font-bold text-white flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-sky-400" />
          AI Deployment Center — Sonde HTTPS Post-Déploiement
        </h2>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="url"
            value={deployUrl}
            onChange={(e) => setDeployUrl(e.target.value)}
            placeholder="https://votre-app.onrender.com"
            className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
          <button
            type="button"
            onClick={async () => {
              if (!deployUrl.trim()) return;
              setBusy('deploy');
              try {
                const res = await studioApi.checkDeploymentUrl(deployUrl.trim());
                setDeployResult(res);
                onNotify(res.reachable ? 'success' : 'error', res.message);
              } catch (err) {
                onNotify('error', err instanceof Error ? err.message : 'Échec sonde déploiement.');
              } finally {
                setBusy(null);
              }
            }}
            className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
          >
            Sonder l’application
          </button>
        </div>
        {deployResult && (
          <pre className="rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs font-mono text-slate-300 overflow-x-auto">
            {JSON.stringify(deployResult, null, 2)}
          </pre>
        )}
        <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
          <ShieldAlert className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          Ne jamais stocker ni exposer de secrets dans le frontend ou un ZIP exportable.
        </p>
      </section>

      {/* 4. Gemini & Multi-Provider Model Verification (Paramètres IA) */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-sky-400" />
              Moteur IA Multi-Fournisseurs & Vérification des Modèles
            </h2>
            <p className="text-xs text-slate-400">
              Vérifie dynamiquement les modèles accessibles avec la clé serveur (sans jamais présumer qu’un modèle fonctionne sans réponse API valide).
            </p>
          </div>
          <button
            type="button"
            onClick={handleDiscoverModels}
            disabled={busy === 'discover'}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy === 'discover' ? 'animate-spin' : ''}`} />
            Découvrir modèles Gemini réels
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Fournisseur IA</label>
            <select
              value={selectedProvider}
              onChange={(e) => {
                const nextProv = e.target.value;
                const defaultByProvider: Record<string, string> = {
                  google_gemini: modelsDiscovery?.gemini.recommendedModel || 'gemini-3.5-flash-lite',
                  openrouter: 'google/gemini-2.5-flash',
                  groq: 'llama-3.3-70b-versatile',
                  openai_compatible: 'gpt-4o-mini',
                };
                onChangeProviderModel(nextProv, defaultByProvider[nextProv] || selectedModel);
              }}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            >
              <option value="google_gemini">Google Gemini (Principal)</option>
              <option value="openrouter">OpenRouter</option>
              <option value="groq">Groq</option>
              <option value="openai_compatible">OpenAI Compatible</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Modèle actif</label>
            {selectedProvider === 'google_gemini' ? (
              <select
                value={selectedModel}
                onChange={(e) => onChangeProviderModel(selectedProvider, e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              >
                <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (Recommandé Lite)</option>
                <option value="gemini-4-hydrogen">gemini-4-hydrogen (Flash v4)</option>
                <option value="gemini-4-neon">gemini-4-neon (Pro v4)</option>
                <option value="gemini-4-argon">gemini-4-argon</option>
                <option value="gemini-4-carbon">gemini-4-carbon</option>
                {modelsDiscovery?.gemini.availableModels
                  .filter(
                    (m) =>
                      ![
                        'gemini-3.5-flash-lite',
                        'gemini-4-hydrogen',
                        'gemini-4-neon',
                        'gemini-4-argon',
                        'gemini-4-carbon',
                      ].includes(m)
                  )
                  .slice(0, 20)
                  .map((m) => (
                    <option key={m} value={m}>
                      {m} (vérifié)
                    </option>
                  ))}
              </select>
            ) : (
              <input
                type="text"
                value={selectedModel}
                onChange={(e) => onChangeProviderModel(selectedProvider, e.target.value)}
                placeholder="Identifiant du modèle fournisseur"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            )}
          </div>

          <div className="flex items-end gap-2">
            <button
              type="button"
              onClick={() => handleTestProvider(false)}
              disabled={busy === 'testProvider'}
              className="flex-1 px-3 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
            >
              Tester catalogue
            </button>
            <button
              type="button"
              onClick={() => handleTestProvider(true)}
              disabled={busy === 'testProvider'}
              className="flex-1 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
            >
              Test génération réel
            </button>
          </div>
        </div>

        {modelsDiscovery && (
          <div className="rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs space-y-1">
            <p className={modelsDiscovery.gemini.verified ? 'text-emerald-300' : 'text-amber-300'}>
              {modelsDiscovery.gemini.verified
                ? `API Gemini joignable · ${modelsDiscovery.gemini.availableModels.length} modèle(s) disponible(s) · Modèle recommandé : ${modelsDiscovery.gemini.recommendedModel}`
                : modelsDiscovery.gemini.error}
            </p>
            <p className="text-slate-400">
              Interactions API SDK :{' '}
              {modelsDiscovery.gemini.interactionsApiSupportedInSdk
                ? 'Disponible dans @google/genai (generateContent conservé par défaut pour les schémas JSON structurés)'
                : 'Non détectée'}
            </p>
          </div>
        )}

        {providerTestResult && (
          <pre className="rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs font-mono text-slate-300 overflow-x-auto">
            {JSON.stringify(providerTestResult, null, 2)}
          </pre>
        )}
      </section>
    </div>
  );
}
