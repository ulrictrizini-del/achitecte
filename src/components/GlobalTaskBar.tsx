import { useEffect, useState } from 'react';
import { Activity, CheckCircle2, Clock, Pause, X, XCircle } from 'lucide-react';
import { useTaskManager } from '../services/taskManager';

interface GlobalTaskBarProps {
  onOpenTaskManager: () => void;
}

function formatDuration(startedAt: string, finishedAt?: string | null): string {
  const start = Date.parse(startedAt);
  const end = finishedAt ? Date.parse(finishedAt) : Date.now();
  const secs = Math.max(0, Math.floor((end - start) / 1000));
  if (secs < 60) return `${secs}s`;
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${m}m ${s.toString().padStart(2, '0')}s`;
}

export function GlobalTaskBar({ onOpenTaskManager }: GlobalTaskBarProps) {
  const { tasks, activeTasks, cancelTask, pauseTask } = useTaskManager();
  const [, setTick] = useState(0);

  useEffect(() => {
    if (activeTasks.length === 0) return;
    const timer = window.setInterval(() => setTick((t) => t + 1), 1000);
    return () => window.clearInterval(timer);
  }, [activeTasks.length]);

  const latestFinished = tasks.find(
    (t) =>
      (t.status === 'completed' || t.status === 'failed') &&
      t.finishedAt &&
      Date.now() - Date.parse(t.finishedAt) < 12000
  );

  if (activeTasks.length === 0 && !latestFinished) {
    return null;
  }

  const primary = activeTasks[0] || latestFinished!;
  const isRunning = primary.status === 'in_progress' || primary.status === 'preparing' || primary.status === 'pending';

  return (
    <div className="mb-4 rounded-xl border border-sky-200 dark:border-sky-500/30 bg-white dark:bg-slate-900/90 px-4 py-3 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          {isRunning ? (
            <Activity className="w-4 h-4 text-sky-600 dark:text-sky-400 animate-pulse shrink-0" />
          ) : primary.status === 'completed' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          ) : (
            <XCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
          )}

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-slate-900 dark:text-white truncate">{primary.title}</span>
              <span className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[11px] font-mono text-slate-600 dark:text-slate-300">
                {primary.progress}%
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                <Clock className="w-3 h-3" />
                {formatDuration(primary.startedAt, primary.finishedAt)}
              </span>
              {activeTasks.length > 1 && (
                <span className="rounded bg-sky-100 dark:bg-sky-500/20 px-1.5 py-0.5 text-[11px] font-medium text-sky-700 dark:text-sky-300">
                  +{activeTasks.length - 1} autre(s)
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
              {primary.errorMessage || primary.currentStep} · Modèle : {primary.modelUsed || primary.modelSelected}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isRunning && (
            <>
              <button
                type="button"
                onClick={() => pauseTask(primary.id)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs text-slate-700 dark:text-slate-200 min-h-[34px]"
                title="Mettre en pause"
              >
                <Pause className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Pause</span>
              </button>
              <button
                type="button"
                onClick={() => cancelTask(primary.id)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/15 dark:hover:bg-rose-500/25 text-xs text-rose-700 dark:text-rose-300 min-h-[34px]"
                title="Annuler la tâche"
              >
                <X className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Annuler</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onOpenTaskManager}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold min-h-[34px]"
          >
            Gestion des tâches
          </button>
        </div>
      </div>

      <div className="mt-2 h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
        <div
          className={`h-full transition-all duration-300 ${
            primary.status === 'failed'
              ? 'bg-rose-500'
              : primary.status === 'completed'
              ? 'bg-emerald-500'
              : 'bg-sky-500'
          }`}
          style={{ width: `${Math.max(4, Math.min(100, primary.progress))}%` }}
        />
      </div>
    </div>
  );
}
