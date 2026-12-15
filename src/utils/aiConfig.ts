import type { AiExecutionMode, ProjectRecord } from '../types/studio';

export const AI_PROVIDER_STORAGE_KEY = 'studio_ai_provider';
export const AI_MODEL_STORAGE_KEY = 'studio_ai_model';
export const AI_EXECUTION_MODE_STORAGE_KEY = 'studio_ai_execution_mode';
export const AI_CUSTOM_ENDPOINT_STORAGE_KEY = 'studio_ai_custom_endpoint';

export const DEFAULT_AI_PROVIDER = 'google_gemini';
export const DEFAULT_AI_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_AI_EXECUTION_MODE: AiExecutionMode = 'auto';

export const AI_EXECUTION_MODE_LABELS: Record<
  AiExecutionMode,
  { label: string; shortLabel: string; description: string }
> = {
  strict_imposed: {
    label: 'Mode fournisseur imposé (sans repli)',
    shortLabel: 'Fournisseur imposé',
    description:
      'Utilise uniquement le fournisseur et le modèle choisis. Aucun basculement ni moteur local silencieux : toute erreur réelle (401, 404, 429, 503, réseau) est affichée clairement.',
  },
  auto: {
    label: 'Mode automatique (fournisseur vérifié + repli signalé)',
    shortLabel: 'Automatique',
    description:
      'Utilise le fournisseur configuré et bascule uniquement si nécessaire vers un autre fournisseur serveur vérifié (ou moteur local) avec avertissement explicite.',
  },
  local: {
    label: 'Mode local (moteurs déterministes hors IA)',
    shortLabel: 'Local uniquement',
    description:
      'Génère instantanément via les moteurs déterministes locaux sans consommer de quota API externe.',
  },
};

export function getGlobalAiConfig(): {
  providerId: string;
  model: string;
  executionMode: AiExecutionMode;
  customBaseUrl?: string;
} {
  if (typeof localStorage === 'undefined') {
    return {
      providerId: DEFAULT_AI_PROVIDER,
      model: DEFAULT_AI_MODEL,
      executionMode: DEFAULT_AI_EXECUTION_MODE,
    };
  }
  const providerId = localStorage.getItem(AI_PROVIDER_STORAGE_KEY) || DEFAULT_AI_PROVIDER;
  const model = localStorage.getItem(AI_MODEL_STORAGE_KEY) || DEFAULT_AI_MODEL;
  const rawMode = localStorage.getItem(AI_EXECUTION_MODE_STORAGE_KEY);
  const executionMode: AiExecutionMode =
    rawMode === 'strict_imposed' || rawMode === 'auto' || rawMode === 'local'
      ? rawMode
      : DEFAULT_AI_EXECUTION_MODE;
  const customBaseUrl = localStorage.getItem(AI_CUSTOM_ENDPOINT_STORAGE_KEY) || undefined;
  return { providerId, model, executionMode, customBaseUrl };
}

export function setGlobalAiConfig(
  providerId: string,
  model: string,
  executionMode?: AiExecutionMode,
  customBaseUrl?: string
): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(AI_PROVIDER_STORAGE_KEY, providerId);
  localStorage.setItem(AI_MODEL_STORAGE_KEY, model);
  if (executionMode) {
    localStorage.setItem(AI_EXECUTION_MODE_STORAGE_KEY, executionMode);
  }
  if (typeof customBaseUrl === 'string') {
    if (customBaseUrl.trim()) {
      localStorage.setItem(AI_CUSTOM_ENDPOINT_STORAGE_KEY, customBaseUrl.trim());
    } else {
      localStorage.removeItem(AI_CUSTOM_ENDPOINT_STORAGE_KEY);
    }
  }
}

export function setGlobalAiExecutionMode(mode: AiExecutionMode): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(AI_EXECUTION_MODE_STORAGE_KEY, mode);
}

/**
 * Résout le fournisseur, le modèle et le mode d'exécution IA effectifs.
 * Donne priorité à la préférence globale choisie dans Paramètres / Diagnostic IA.
 */
export function getEffectiveAiConfig(project?: ProjectRecord | null): {
  providerId: string;
  model: string;
  executionMode: AiExecutionMode;
  customBaseUrl?: string;
} {
  const global = getGlobalAiConfig();
  if (!project) return global;

  const hub = project.outputs?.builderHub;
  const hasGlobalOverride =
    typeof localStorage !== 'undefined' &&
    (Boolean(localStorage.getItem(AI_PROVIDER_STORAGE_KEY)) ||
      Boolean(localStorage.getItem(AI_MODEL_STORAGE_KEY)));

  if (hasGlobalOverride) {
    return global;
  }

  return {
    providerId: hub?.selectedAiProvider || global.providerId,
    model: hub?.selectedAiModel || global.model,
    executionMode: global.executionMode,
    customBaseUrl: global.customBaseUrl,
  };
}
