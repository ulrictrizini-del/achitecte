import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Copy,
  FolderOpen,
  Pause,
  RotateCcw,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { useTaskManager } from '../services/taskManager';
import type { StudioModuleId, StudioTaskStatus } from '../types/studio';

interface TaskManagerViewProps {
  onOpenModule: (moduleId: StudioModuleId, projectId: string | null) => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

const STATUS_LABELS: Record<StudioTaskStatus, { label: string; badgeClass: string }> = {
  pending: {
    label: 'En attente',
    badgeClass: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  },
  preparing: {
    label: 'En préparation',
    badgeClass: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300',
  },
  in_progress: {
    label: 'En cours',
    badgeClass: 'bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300',
  },
  paused: {
    label: 'En pause',
    badgeClass: 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300',
  },
  completed: {
    label: 'Terminé',
    badgeClass: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300',
  },
  failed: {
    label: 'Échec',
    badgeClass: 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300',
  },
  cancelled: {
    label: 'Annulé',
    badgeClass: 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400',
  },
};

const MODULE_LABELS: Record<StudioModuleId, string> = {
  dashboard: 'Tableau de Bord',
  framing: 'Architecte de Projets',
  architecture: 'Architecte Stack',
  prompts: 'Générateur de Prompts',
  builder_hub: 'Centre de Création Apps',
  integrations: 'Centre des Intégrations',
  deployment: 'Centre de Déploiement',
  auditor: 'Auditeur & Réparateur',
  growth_center: 'Centre Publicité & Croissance',
  history: 'Historique',
  payments: 'Architecture Paiements',
};

function elapsedLabel(startedAt: string, finishedAt: string | null): string {
  const start = Date.parse(startedAt);
  const end = finishedAt ? Date.parse(finishedAt) : Date.now();
  const s = Math.max(0, Math.floor((end - start) / 1000));
  if (s < 60) return `${s} s`;
  return `${Math.floor(s / 60)} min ${s % 60} s`;
}

export function TaskManagerView({ onOpenModule, onNotify }: TaskManagerViewProps) {
  const { tasks, cancelTask, pauseTask, retryTask, canRetry, deleteTask, clearFinishedTasks } =
    useTaskManager();
  const [filter, setFilter] = useState<'all' | 'active' | 'completed' | 'failed'>('all');

  const filteredTasks = useMemo(() => {
    if (filter === 'active') {
      return tasks.filter((t) =>
        t.status === 'pending' || t.status === 'preparing' || t.status === 'in_progress' || t.status === 'paused'
      );
    }
    if (filter === 'completed') return tasks.filter((t) => t.status === 'completed');
    if (filter === 'failed') return tasks.filter((t) => t.status === 'failed' || t.status === 'cancelled');
    return tasks;
  }, [tasks, filter]);

  const counts = useMemo(
    () => ({
      all: tasks.length,
      active: tasks.filter((t) => t.status === 'pending' || t.status === 'preparing' || t.status === 'in_progress' || t.status === 'paused').length,
      completed: tasks.filter((t) => t.status === 'completed').length,
      failed: tasks.filter((t) => t.status === 'failed' || t.status === 'cancelled').length,
    }),
    [tasks]
  );

  return (
    <div className="space-y-6 max-w-6xl">
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Gestion des tâches et traitements en arrière-plan
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Suivi en temps réel, persistance locale IndexedDB après rechargement, reprise et copie directe des résultats générés.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              void clearFinishedTasks();
              onNotify('success', 'Historique des tâches terminées nettoyé.');
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 min-h-[40px]"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Effacer les tâches terminées
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          {(
            [
              { id: 'all', label: `Toutes (${counts.all})` },
              { id: 'active', label: `Actives / Pause (${counts.active})` },
              { id: 'completed', label: `Terminées (${counts.completed})` },
              { id: 'failed', label: `Échecs / Annulées (${counts.failed})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium min-h-[36px] border ${
                filter === tab.id
                  ? 'bg-sky-600 text-white border-sky-600'
                  : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </section>

      {filteredTasks.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-8 text-center text-xs text-slate-500 dark:text-slate-400">
          Aucune tâche enregistrée dans cette catégorie pour le moment. Lancez une analyse, un audit, une génération de prompt ou de stratégie pour la suivre ici.
        </div>
      ) : (
        <div className="space-y-3">
          {filteredTasks.map((task) => {
            const st = STATUS_LABELS[task.status];
            const isRunning =
              task.status === 'pending' || task.status === 'preparing' || task.status === 'in_progress';
            const retryable = canRetry(task.id);

            return (
              <div
                key={task.id}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded px-2 py-0.5 text-[11px] font-semibold ${st.badgeClass}`}>
                        {st.label}
                      </span>
                      <span className="text-sm font-bold text-slate-900 dark:text-white">{task.title}</span>
                      <span className="rounded bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                        {MODULE_LABELS[task.moduleId] || task.moduleId}
                      </span>
                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        {task.progress}%
                      </span>
                    </div>

                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      Projet : <strong>{task.projectName}</strong> · Étape : {task.currentStep}
                    </p>

                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        Durée : {elapsedLabel(task.startedAt, task.finishedAt)}
                      </span>
                      <span>
                        Fournisseur : {task.providerUsed || task.providerSelected} ({task.modelUsed || task.modelSelected})
                      </span>
                      <span>Mode : {task.executionMode}</span>
                    </div>

                    {task.fallbackUsed && task.fallbackReason && (
                      <p className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-lg px-2.5 py-1.5 mt-1">
                        Repli signalé : {task.fallbackReason}
                      </p>
                    )}

                    {task.errorMessage && (
                      <div className="flex items-start gap-2 text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 rounded-lg p-2.5 mt-1">
                        <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{task.errorMessage}</span>
                      </div>
                    )}

                    {task.resultSummary && (
                      <div className="flex items-start gap-2 text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 rounded-lg p-2.5 mt-1">
                        <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{task.resultSummary}</span>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenModule(task.moduleId, task.projectId)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 min-h-[38px]"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      Ouvrir le module
                    </button>

                    {isRunning && (
                      <>
                        <button
                          type="button"
                          onClick={() => pauseTask(task.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 dark:bg-amber-500/20 text-xs text-amber-800 dark:text-amber-200 min-h-[38px]"
                        >
                          <Pause className="w-3.5 h-3.5" />
                          Pause
                        </button>
                        <button
                          type="button"
                          onClick={() => cancelTask(task.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-100 hover:bg-rose-200 dark:bg-rose-500/20 text-xs text-rose-700 dark:text-rose-200 min-h-[38px]"
                        >
                          <X className="w-3.5 h-3.5" />
                          Annuler
                        </button>
                      </>
                    )}

                    {retryable && !isRunning && (
                      <button
                        type="button"
                        onClick={() => void retryTask(task.id)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold min-h-[38px]"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Relancer
                      </button>
                    )}

                    {task.resultCopyText && (
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(task.resultCopyText || '');
                          onNotify('success', 'Résultat copié dans le presse-papiers.');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold min-h-[38px]"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        Copier résultat
                      </button>
                    )}

                    {!isRunning && (
                      <button
                        type="button"
                        onClick={() => void deleteTask(task.id)}
                        className="inline-flex items-center justify-center p-2 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[38px] min-w-[38px]"
                        title="Supprimer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full ${
                      task.status === 'failed'
                        ? 'bg-rose-500'
                        : task.status === 'completed'
                        ? 'bg-emerald-500'
                        : 'bg-sky-500'
                    }`}
                    style={{ width: `${Math.max(4, Math.min(100, task.progress))}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
