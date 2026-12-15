import { useEffect, useState } from 'react';
import type { AiExecutionMode, StudioModuleId, StudioTaskRecord, StudioTaskStatus } from '../types/studio';
import { idbDeleteTask, idbGetAllTasks, idbPutTask } from './offlineDb';

type Listener = (tasks: StudioTaskRecord[]) => void;

const MAX_RETAINED_TASKS = 50;

class StudioTaskManager {
  private tasks: StudioTaskRecord[] = [];
  private listeners = new Set<Listener>();
  private controllers = new Map<string, AbortController>();
  private retryHandlers = new Map<string, () => Promise<void> | void>();
  private hydrated = false;

  constructor() {
    void this.hydrate();
  }

  private async hydrate(): Promise<void> {
    if (this.hydrated) return;
    this.hydrated = true;
    const saved = await idbGetAllTasks();
    if (!saved.length) return;
    // Les tâches restées "En cours" ou "En préparation" lors d'un rechargement de page ne peuvent plus recevoir leur flux serveur : on les marque en pause avec message clair.
    const reconciled = saved.slice(0, MAX_RETAINED_TASKS).map((t) => {
      if (t.status === 'in_progress' || t.status === 'preparing' || t.status === 'pending') {
        return {
          ...t,
          status: 'paused' as StudioTaskStatus,
          currentStep: 'Interrompue lors du rechargement de la page (prête à être relancée)',
          updatedAt: new Date().toISOString(),
        };
      }
      return t;
    });
    this.tasks = reconciled;
    for (const item of reconciled) {
      void idbPutTask(item);
    }
    this.emit();
  }

  private emit(): void {
    const snapshot = [...this.tasks];
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  private async trimOldTasks(): Promise<void> {
    if (this.tasks.length <= MAX_RETAINED_TASKS) return;
    const toRemove = this.tasks.slice(MAX_RETAINED_TASKS);
    this.tasks = this.tasks.slice(0, MAX_RETAINED_TASKS);
    for (const item of toRemove) {
      this.controllers.delete(item.id);
      this.retryHandlers.delete(item.id);
      await idbDeleteTask(item.id);
    }
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener([...this.tasks]);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getTasks(): StudioTaskRecord[] {
    return [...this.tasks];
  }

  startTask(input: {
    title: string;
    moduleId: StudioModuleId;
    projectId: string | null;
    projectName: string;
    currentStep?: string;
    providerSelected?: string;
    modelSelected?: string;
    executionMode?: AiExecutionMode;
    onRetry?: () => Promise<void> | void;
  }): { taskId: string; signal: AbortSignal } {
    const now = new Date().toISOString();
    const id = `task_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const controller = new AbortController();
    this.controllers.set(id, controller);
    if (input.onRetry) {
      this.retryHandlers.set(id, input.onRetry);
    }

    const record: StudioTaskRecord = {
      id,
      title: input.title,
      moduleId: input.moduleId,
      projectId: input.projectId,
      projectName: input.projectName || 'Projet sans titre',
      status: 'preparing',
      progress: 8,
      currentStep: input.currentStep || 'Préparation du contexte...',
      startedAt: now,
      updatedAt: now,
      finishedAt: null,
      providerSelected: input.providerSelected || 'google_gemini',
      modelSelected: input.modelSelected || 'par défaut',
      executionMode: input.executionMode || 'auto',
      fallbackUsed: false,
      fallbackReason: null,
      errorMessage: null,
      resultSummary: null,
      resultCopyText: null,
    };

    this.tasks = [record, ...this.tasks];
    void idbPutTask(record);
    void this.trimOldTasks();
    this.emit();
    return { taskId: id, signal: controller.signal };
  }

  updateTask(
    taskId: string,
    patch: Partial<
      Pick<
        StudioTaskRecord,
        | 'status'
        | 'progress'
        | 'currentStep'
        | 'providerUsed'
        | 'modelUsed'
        | 'fallbackUsed'
        | 'fallbackReason'
      >
    >
  ): void {
    const idx = this.tasks.findIndex((t) => t.id === taskId);
    if (idx < 0) return;
    const current = this.tasks[idx];
    if (current.status === 'cancelled') return;

    const next: StudioTaskRecord = {
      ...current,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.tasks[idx] = next;
    void idbPutTask(next);
    this.emit();
  }

  completeTask(
    taskId: string,
    summary: string,
    options?: {
      copyText?: string;
      providerUsed?: string;
      modelUsed?: string;
      fallbackUsed?: boolean;
      fallbackReason?: string | null;
    }
  ): void {
    const idx = this.tasks.findIndex((t) => t.id === taskId);
    if (idx < 0) return;
    const current = this.tasks[idx];
    if (current.status === 'cancelled') return;

    const now = new Date().toISOString();
    const next: StudioTaskRecord = {
      ...current,
      status: 'completed',
      progress: 100,
      currentStep: 'Terminé avec succès',
      finishedAt: now,
      updatedAt: now,
      errorMessage: null,
      resultSummary: summary,
      resultCopyText: options?.copyText ?? current.resultCopyText,
      providerUsed: options?.providerUsed ?? current.providerUsed,
      modelUsed: options?.modelUsed ?? current.modelUsed,
      fallbackUsed: options?.fallbackUsed ?? current.fallbackUsed,
      fallbackReason: options?.fallbackReason ?? current.fallbackReason,
    };
    this.tasks[idx] = next;
    this.controllers.delete(taskId);
    void idbPutTask(next);
    this.emit();
  }

  failTask(taskId: string, errorMessage: string): void {
    const idx = this.tasks.findIndex((t) => t.id === taskId);
    if (idx < 0) return;
    const current = this.tasks[idx];
    if (current.status === 'cancelled') return;

    const now = new Date().toISOString();
    const next: StudioTaskRecord = {
      ...current,
      status: 'failed',
      currentStep: 'Échec de l’opération',
      finishedAt: now,
      updatedAt: now,
      errorMessage,
    };
    this.tasks[idx] = next;
    this.controllers.delete(taskId);
    void idbPutTask(next);
    this.emit();
  }

  cancelTask(taskId: string): void {
    const controller = this.controllers.get(taskId);
    if (controller) {
      controller.abort();
      this.controllers.delete(taskId);
    }
    const idx = this.tasks.findIndex((t) => t.id === taskId);
    if (idx < 0) return;
    const now = new Date().toISOString();
    const next: StudioTaskRecord = {
      ...this.tasks[idx],
      status: 'cancelled',
      currentStep: 'Annulée par l’utilisateur',
      finishedAt: now,
      updatedAt: now,
    };
    this.tasks[idx] = next;
    void idbPutTask(next);
    this.emit();
  }

  pauseTask(taskId: string): void {
    const controller = this.controllers.get(taskId);
    if (controller) {
      controller.abort();
      this.controllers.delete(taskId);
    }
    const idx = this.tasks.findIndex((t) => t.id === taskId);
    if (idx < 0) return;
    const next: StudioTaskRecord = {
      ...this.tasks[idx],
      status: 'paused',
      currentStep: 'Mise en pause (prête à être relancée)',
      updatedAt: new Date().toISOString(),
    };
    this.tasks[idx] = next;
    void idbPutTask(next);
    this.emit();
  }

  canRetry(taskId: string): boolean {
    return this.retryHandlers.has(taskId);
  }

  async retryTask(taskId: string): Promise<boolean> {
    const handler = this.retryHandlers.get(taskId);
    if (!handler) return false;
    await handler();
    return true;
  }

  async deleteTask(taskId: string): Promise<void> {
    this.controllers.delete(taskId);
    this.retryHandlers.delete(taskId);
    this.tasks = this.tasks.filter((t) => t.id !== taskId);
    await idbDeleteTask(taskId);
    this.emit();
  }

  async clearFinishedTasks(): Promise<void> {
    const active: StudioTaskRecord[] = [];
    for (const t of this.tasks) {
      if (t.status === 'pending' || t.status === 'preparing' || t.status === 'in_progress') {
        active.push(t);
      } else {
        this.controllers.delete(t.id);
        this.retryHandlers.delete(t.id);
        await idbDeleteTask(t.id);
      }
    }
    this.tasks = active;
    this.emit();
  }
}

export const taskManager = new StudioTaskManager();

export function useTaskManager() {
  const [tasks, setTasks] = useState<StudioTaskRecord[]>(() => taskManager.getTasks());

  useEffect(() => {
    return taskManager.subscribe(setTasks);
  }, []);

  const activeTasks = tasks.filter(
    (t) => t.status === 'pending' || t.status === 'preparing' || t.status === 'in_progress'
  );

  return {
    tasks,
    activeTasks,
    cancelTask: (id: string) => taskManager.cancelTask(id),
    pauseTask: (id: string) => taskManager.pauseTask(id),
    retryTask: (id: string) => taskManager.retryTask(id),
    canRetry: (id: string) => taskManager.canRetry(id),
    deleteTask: (id: string) => taskManager.deleteTask(id),
    clearFinishedTasks: () => taskManager.clearFinishedTasks(),
  };
}
