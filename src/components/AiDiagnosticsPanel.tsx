import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Play,
  RefreshCw,
  ShieldAlert,
  Terminal,
  XCircle,
} from 'lucide-react';
import { studioApi, type ModelsDiscoveryResponse } from '../services/apiClient';
import type { AiDiagnosticLogEntry, AiExecutionMode } from '../types/studio';
import {
  AI_EXECUTION_MODE_LABELS,
  getGlobalAiConfig,
  setGlobalAiConfig,
  setGlobalAiExecutionMode,
} from '../utils/aiConfig';

interface AiDiagnosticsPanelProps {
  onNotify: (type: 'success' | 'error', text: string) => void;
  onConfigUpdated?: () => void;
}

export function AiDiagnosticsPanel({ onNotify, onConfigUpdated }: AiDiagnosticsPanelProps) {
  const initialCfg = getGlobalAiConfig();
  const [executionMode, setExecutionMode] = useState<AiExecutionMode>(initialCfg.executionMode);
  const [selectedProvider, setSelectedProvider] = useState<string>(initialCfg.providerId);
  const [selectedModel, setSelectedModel] = useState<string>(initialCfg.model);
  const [customBaseUrl, setCustomBaseUrl] = useState<string>(initialCfg.customBaseUrl || '');
  const [customPrompt, setCustomPrompt] = useState<string>(
    'Réponds en une phrase courte en français pour confirmer ton identité et ta disponibilité.'
  );

  const [discovery, setDiscovery] = useState<ModelsDiscoveryResponse | null>(null);
  const [logs, setLogs] = useState<AiDiagnosticLogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [testing, setTesting] = useState(false);
  const [probeResult, setProbeResult] = useState<Record<string, unknown> | null>(null);

  const loadDiagnostics = useCallback(async () => {
    setLoading(true);
    try {
      const [modelsRes, diagRes] = await Promise.all([
        studioApi.discoverModels(),
        studioApi.getAiDiagnostics(),
      ]);
      setDiscovery(modelsRes);
      setLogs(diagRes.logs || []);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erreur chargement diagnostics IA.');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadDiagnostics();
  }, [loadDiagnostics]);

  const activeProviderMeta = discovery?.providers.find((p) => p.id === selectedProvider);
  const availableModelsForProvider =
    selectedProvider === 'google_gemini' && discovery?.gemini.availableModels?.length
      ? discovery.gemini.availableModels
      : activeProviderMeta?.availableModels || [];

  const handleSaveConfig = () => {
    setGlobalAiConfig(selectedProvider, selectedModel, executionMode, customBaseUrl);
    onConfigUpdated?.();
    onNotify(
      'success',
      `Configuration IA globale enregistrée : ${selectedProvider} / ${selectedModel} (${AI_EXECUTION_MODE_LABELS[executionMode].label}).`
    );
  };

  const handleModeChange = (mode: AiExecutionMode) => {
    setExecutionMode(mode);
    setGlobalAiExecutionMode(mode);
    onConfigUpdated?.();
  };

  const handleLiveDiagnosis = async () => {
    setTesting(true);
    setProbeResult(null);
    try {
      const res = await studioApi.runLiveAiDiagnosis({
        providerId: selectedProvider,
        model: selectedModel,
        baseUrl: selectedProvider === 'openai_compatible' ? customBaseUrl : undefined,
        customPrompt,
        runLiveProbe: true,
      });
      setProbeResult(res);
      await loadDiagnostics();
      onNotify(res.reachable ? 'success' : 'error', res.message);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur lors du test réel.';
      setProbeResult({ ok: false, reachable: false, message: msg });
      await loadDiagnostics();
      onNotify('error', msg);
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="space-y-6 max-w-6xl">
      {/* Mode d'exécution & Sélection fournisseur/modèle */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 sm:p-5 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Cpu className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              Diagnostic des intelligences artificielles & Modes d’exécution
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Vérifiez les fournisseurs configurés côté serveur, contrôlez la politique de fallback et testez un modèle en conditions réelles sans exposer aucune clé API.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadDiagnostics()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 min-h-[38px]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Actualiser l’état serveur
          </button>
        </div>

        {/* 3 Modes d'exécution */}
        <div className="space-y-2">
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Mode d’exécution IA global du Studio
          </label>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {(['strict_imposed', 'auto', 'local'] as AiExecutionMode[]).map((mode) => {
              const info = AI_EXECUTION_MODE_LABELS[mode];
              const active = executionMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() => handleModeChange(mode)}
                  className={`text-left rounded-xl border p-3.5 transition space-y-1 min-h-[84px] ${
                    active
                      ? 'border-sky-500 bg-sky-50 dark:bg-sky-500/10 ring-1 ring-sky-500/30'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">{info.label}</span>
                    {active && (
                      <span className="rounded bg-sky-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                        Actif
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    {info.description}
                  </p>
                </button>
              );
            })}
          </div>
          {executionMode === 'strict_imposed' && (
            <div className="rounded-xl border border-amber-300 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Mode strict actif : aucun repli automatique ni bascule vers le générateur local ne sera exécuté si le modèle choisi renvoie une erreur HTTP (401, 403, 404, 429, 503).
              </span>
            </div>
          )}
        </div>

        {/* Cartes état fournisseurs serveur */}
        {discovery && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {discovery.providers.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setSelectedProvider(p.id);
                  const nextDefault =
                    p.id === 'google_gemini' && discovery.gemini.recommendedModel
                      ? discovery.gemini.recommendedModel
                      : p.defaultModel;
                  setSelectedModel(nextDefault);
                }}
                className={`text-left rounded-xl border p-3 transition space-y-1.5 ${
                  selectedProvider === p.id
                    ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-500/10'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900 dark:text-white">{p.label}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                      p.configured
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                        : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                    }`}
                  >
                    {p.configured ? 'Clé serveur OK' : 'Non configurée'}
                  </span>
                </div>
                <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                  Défaut : {p.defaultModel}
                </p>
              </button>
            ))}
          </div>
        )}

        {/* Sélection fine & Test prompt réel */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Fournisseur IA</label>
              <select
                value={selectedProvider}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedProvider(id);
                  const meta = discovery?.providers.find((x) => x.id === id);
                  if (id === 'google_gemini' && discovery?.gemini.recommendedModel) {
                    setSelectedModel(discovery.gemini.recommendedModel);
                  } else if (meta) {
                    setSelectedModel(meta.defaultModel);
                  }
                }}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white min-h-[40px]"
              >
                <option value="google_gemini">Google Gemini (SDK serveur)</option>
                <option value="openrouter">OpenRouter</option>
                <option value="groq">Groq</option>
                <option value="openai_compatible">OpenAI / Endpoint compatible</option>
              </select>
            </div>

            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                Modèle vérifié / saisi
              </label>
              <input
                type="text"
                list="diag-models-list"
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-white min-h-[40px]"
              />
              <datalist id="diag-models-list">
                {availableModelsForProvider.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            </div>

            <div className="flex items-end">
              <button
                type="button"
                onClick={handleSaveConfig}
                className="w-full px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold min-h-[40px]"
              >
                Appliquer comme configuration globale
              </button>
            </div>
          </div>

          {selectedProvider === 'openai_compatible' && (
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                URL de base HTTPS personnalisée (optionnel, défaut : https://api.openai.com)
              </label>
              <input
                type="url"
                value={customBaseUrl}
                onChange={(e) => setCustomBaseUrl(e.target.value)}
                placeholder="https://api.mistral.ai ou https://api.together.xyz"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-white min-h-[40px]"
              />
            </div>
          )}

          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
              Prompt de test réel (vérifie la réponse directe du modèle choisi)
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={customPrompt}
                onChange={(e) => setCustomPrompt(e.target.value)}
                className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white min-h-[40px]"
              />
              <button
                type="button"
                onClick={() => void handleLiveDiagnosis()}
                disabled={testing}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold min-h-[40px]"
              >
                <Play className="w-3.5 h-3.5" />
                {testing ? 'Test en cours...' : 'Lancer test diagnostic réel'}
              </button>
            </div>
          </div>

          {probeResult && (
            <div
              className={`rounded-xl border p-3 text-xs space-y-1.5 ${
                probeResult.reachable
                  ? 'border-emerald-300 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-900 dark:text-emerald-200'
                  : 'border-rose-300 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 text-rose-900 dark:text-rose-200'
              }`}
            >
              <div className="flex flex-wrap items-center gap-2 font-semibold">
                {probeResult.reachable ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                ) : (
                  <XCircle className="w-4 h-4 text-rose-600" />
                )}
                <span>{String(probeResult.message || '')}</span>
                {probeResult.httpStatus !== undefined && (
                  <span className="font-mono text-[11px] opacity-80">HTTP {String(probeResult.httpStatus)}</span>
                )}
                {probeResult.latencyMs !== undefined && (
                  <span className="font-mono text-[11px] opacity-80">{String(probeResult.latencyMs)} ms</span>
                )}
              </div>
              {Boolean(probeResult.modelOutputPreview) && (
                <p className="font-mono text-[11px] bg-white/70 dark:bg-slate-950/70 rounded p-2">
                  Réponse brute modèle : {String(probeResult.modelOutputPreview)}
                </p>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Journaux serveur sanitisés */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Terminal className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            Journal des appels IA côté serveur (sans aucune clé en clair)
          </h3>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            {logs.length} entrée(s) récente(s)
          </span>
        </div>

        {logs.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Aucun appel IA enregistré depuis le démarrage du serveur.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3">Horodatage</th>
                  <th className="py-2 pr-3">Route</th>
                  <th className="py-2 pr-3">Mode</th>
                  <th className="py-2 pr-3">Demandé → Utilisé</th>
                  <th className="py-2 pr-3">Statut</th>
                  <th className="py-2 pr-3">Latence</th>
                  <th className="py-2">Détail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800/80">
                {logs.map((log) => (
                  <tr key={log.id} className="text-slate-700 dark:text-slate-300">
                    <td className="py-2 pr-3 font-mono text-[11px] whitespace-nowrap">
                      {new Date(log.timestamp).toLocaleTimeString('fr-FR')}
                    </td>
                    <td className="py-2 pr-3 font-mono text-[11px]">{log.route}</td>
                    <td className="py-2 pr-3 text-[11px]">{log.executionMode}</td>
                    <td className="py-2 pr-3 font-mono text-[11px]">
                      {log.providerSelected}/{log.modelSelected} → {log.providerUsed}/{log.modelUsed}
                      {log.fallbackUsed && (
                        <span className="ml-1.5 inline-flex items-center gap-0.5 rounded bg-amber-100 dark:bg-amber-500/20 px-1 py-0.5 text-[10px] text-amber-800 dark:text-amber-300">
                          <AlertTriangle className="w-2.5 h-2.5" />
                          repli
                        </span>
                      )}
                    </td>
                    <td className="py-2 pr-3">
                      <span
                        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          log.success
                            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                            : 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                        }`}
                      >
                        <Activity className="w-2.5 h-2.5" />
                        {log.success ? 'OK' : `HTTP ${log.httpStatus || 500}`}
                      </span>
                    </td>
                    <td className="py-2 pr-3 font-mono text-[11px]">{log.durationMs} ms</td>
                    <td className="py-2 text-[11px] max-w-xs truncate" title={log.message}>
                      {log.message}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
