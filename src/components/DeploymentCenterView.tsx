import React, { useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  CheckSquare,
  Download,
  Globe,
  Plug,
  Rocket,
  Square,
} from 'lucide-react';
import { studioApi } from '../services/apiClient';
import { ContextTransferPayload, ProjectRecord } from '../types/studio';
import { analyzeFreeTierReadiness } from '../utils/freeTierAnalyzer';
import { normalizeProjectRecord } from '../utils/firestoreNormalizer';

interface DeploymentCenterViewProps {
  projects: ProjectRecord[];
  activeProject: ProjectRecord | null;
  isOnline: boolean;
  onSelectProject: (projectId: string) => void;
  onChangeProject: (updated: ProjectRecord) => void;
  onSaveProject: (updated: ProjectRecord) => Promise<void> | void;
  onNavigateToIntegrations: () => void;
  onTransferContext?: (payload: ContextTransferPayload) => void;
}

const CHECKLIST_ITEMS = [
  { id: 'env_server', label: 'Variables secrètes (.env) configurées uniquement côté serveur' },
  { id: 'firestore_rules', label: 'Règles Firestore validées et déployées (ESLint security-rules)' },
  { id: 'health_route', label: 'Route /api/health répond HTTP 200 en production' },
  { id: 'webhooks_hmac', label: 'Signatures HMAC webhooks et idempotence vérifiées' },
  { id: 'backup_export', label: 'Export de secours JSON/ZIP généré sans secrets' },
];

export const DeploymentCenterView: React.FC<DeploymentCenterViewProps> = ({
  projects,
  activeProject,
  isOnline,
  onSelectProject,
  onChangeProject,
  onSaveProject,
  onNavigateToIntegrations,
  onTransferContext,
}) => {
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  if (!activeProject) {
    return (
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center">
        <p className="text-sm text-slate-500">Sélectionnez un projet pour préparer son déploiement.</p>
      </div>
    );
  }

  const deploy = activeProject.outputs.deploymentCenter;

  const patchDeploy = async (
    patch: Partial<ProjectRecord['outputs']['deploymentCenter']>,
    saveImmediately = false
  ) => {
    const next = normalizeProjectRecord(
      {
        ...activeProject,
        outputs: {
          ...activeProject.outputs,
          deploymentCenter: { ...deploy, ...patch },
        },
        updatedAt: new Date().toISOString(),
      },
      activeProject.ownerId
    );
    onChangeProject(next);
    if (saveImmediately) {
      await onSaveProject(next);
    }
  };

  const handleCheckUrl = async () => {
    if (!deploy.productionUrl.trim()) {
      setNotice({ type: 'error', text: 'Saisissez une URL HTTPS de préproduction ou production.' });
      return;
    }
    setChecking(true);
    setNotice(null);
    try {
      const res = await studioApi.checkDeploymentUrl(deploy.productionUrl.trim());
      await patchDeploy(
        {
          lastCheckedAt: new Date().toISOString(),
          lastCheckReachable: res.reachable,
          lastCheckMessage: res.message,
        },
        true
      );
      setNotice({ type: res.reachable ? 'success' : 'error', text: res.message });
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Erreur sonde URL.' });
    } finally {
      setChecking(false);
    }
  };

  const toggleChecklist = (id: string) => {
    const exists = deploy.checklistCompleted.includes(id);
    const nextList = exists
      ? deploy.checklistCompleted.filter((x) => x !== id)
      : [...deploy.checklistCompleted, id];
    void patchDeploy({ checklistCompleted: nextList }, true);
  };

  const downloadEnvExample = () => {
    const content = [
      '# Modèle sécurisé de variables serveur (ne jamais commiter de vraie clé)',
      'GEMINI_API_KEY=',
      'OPENROUTER_API_KEY=',
      'GROQ_API_KEY=',
      'OPENAI_API_KEY=',
      'INTEGRATION_VAULT_KEY=',
      'OWNER_EMAIL=',
      'VITE_OWNER_EMAIL=',
      '',
    ].join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = '.env.example';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold flex items-center gap-2">
            <Rocket className="h-5 w-5 text-blue-600" />
            Centre de Déploiement & Mise en Production
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Vérifiez votre URL déployée, générez le modèle `.env.example` et validez la checklist de sécurité.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={activeProject.id}
            onChange={(e) => onSelectProject(e.target.value)}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs min-h-[40px]"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {onTransferContext && (
            <button
              type="button"
              onClick={() =>
                onTransferContext({
                  sourceModule: 'deployment',
                  targetModule: 'growth_center',
                  projectId: activeProject.id,
                  title: 'Auditer l’URL déployée dans Publicité & Croissance',
                  summary: `URL cible : ${deploy.productionUrl || 'À renseigner'} · Plateforme : ${deploy.targetPlatform}.`,
                  previewText: [
                    `Plateforme : ${deploy.targetPlatform}`,
                    `URL production : ${deploy.productionUrl || 'Non définie'}`,
                    `Checklist : ${deploy.checklistCompleted.length}/${CHECKLIST_ITEMS.length} validée(s)`,
                  ].join('\n'),
                  data: {
                    targetUrl: deploy.productionUrl,
                  },
                })
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[40px]"
            >
              <ArrowRight className="h-3.5 w-3.5" />
              Vers Publicité & Croissance
            </button>
          )}
          <button
            type="button"
            onClick={onNavigateToIntegrations}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold min-h-[40px]"
          >
            <Plug className="h-3.5 w-3.5" />
            Intégrations
          </button>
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

      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs text-slate-500 mb-1">Plateforme d’hébergement</label>
            <select
              value={deploy.targetPlatform}
              onChange={(e) =>
                void patchDeploy(
                  {
                    targetPlatform: e.target.value as ProjectRecord['outputs']['deploymentCenter']['targetPlatform'],
                  },
                  true
                )
              }
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
            >
              <option value="render">Render Web Service</option>
              <option value="vercel">Vercel</option>
              <option value="railway">Railway</option>
              <option value="vps_docker">VPS / Docker</option>
              <option value="firebase_hosting">Firebase Hosting</option>
            </select>
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs text-slate-500 mb-1">URL publique de l’application</label>
            <div className="flex gap-2">
              <input
                type="url"
                value={deploy.productionUrl}
                onChange={(e) => void patchDeploy({ productionUrl: e.target.value }, false)}
                placeholder="https://mon-application.onrender.com"
                className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
              />
              <button
                type="button"
                disabled={checking || !isOnline}
                onClick={handleCheckUrl}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white"
              >
                <Globe className="h-4 w-4" />
                {checking ? 'Test...' : 'Sonder URL'}
              </button>
            </div>
          </div>
        </div>

        {deploy.lastCheckMessage && (
          <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 text-xs">
            <strong>Dernier contrôle :</strong> {deploy.lastCheckMessage}
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="button"
            onClick={downloadEnvExample}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold"
          >
            <Download className="h-3.5 w-3.5" />
            Télécharger .env.example
          </button>
        </div>
      </section>

      {(() => {
        const free = analyzeFreeTierReadiness(activeProject);
        const hostOpt = free.recommendedStack[0];
        return (
          <section className="rounded-2xl border border-emerald-200 dark:border-emerald-900/60 bg-white dark:bg-slate-900 p-5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold text-sm text-emerald-700 dark:text-emerald-300">
                Recommandation d’hébergement gratuit (0 €/mois)
              </h3>
              <span className="text-xs font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                {free.estimatedMonthlyCost}
              </span>
            </div>
            {hostOpt && (
              <p className="text-xs text-slate-600 dark:text-slate-300">
                <strong>{hostOpt.provider}</strong> ({hostOpt.planName}) — {hostOpt.freeQuota}. {hostOpt.caveat}
              </p>
            )}
          </section>
        );
      })()}

      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
        <h3 className="font-semibold text-sm">Checklist de mise en production</h3>
        <div className="space-y-2">
          {CHECKLIST_ITEMS.map((item) => {
            const done = deploy.checklistCompleted.includes(item.id);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => toggleChecklist(item.id)}
                className="w-full flex items-center gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-left text-xs"
              >
                {done ? (
                  <CheckSquare className="h-4 w-4 text-emerald-600 shrink-0" />
                ) : (
                  <Square className="h-4 w-4 text-slate-400 shrink-0" />
                )}
                <span className={done ? 'line-through text-slate-400' : ''}>{item.label}</span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
};
