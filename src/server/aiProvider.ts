import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { isValidConfiguredSecret } from './aiProviderTester.ts';

export type AiExecutionMode = 'strict_imposed' | 'auto' | 'local';

export const ALLOWED_GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-argon',
  'gemini-4-carbon',
] as const;

export const RECOMMENDED_FREE_GEMINI_MODEL = 'gemini-3.5-flash-lite';

export interface AiGenerateRequest {
  contents: string;
  model?: string;
  systemInstruction?: string;
  thinkingLevel?: ThinkingLevel;
  responseMimeType?: string;
  responseSchema?: Record<string, unknown>;
  useInteractionsApi?: boolean;
  customBaseUrl?: string;
}

export interface AiGenerateResult {
  text: string | undefined;
  modelUsed: string;
  apiSurface: 'generateContent' | 'interactions' | 'openai_compatible';
}

export interface AiProviderSummary {
  id: string;
  label: string;
  defaultModel: string;
  availableModels: string[];
  configured: boolean;
  supportsInteractionsApi: boolean;
  supportsStreaming: boolean;
}

export interface AiProviderAdapter {
  id: string;
  label: string;
  defaultModel: string;
  availableModels: string[];
  supportsInteractionsApi: boolean;
  supportsStreaming: boolean;
  isConfigured: () => boolean;
  generate: (req: AiGenerateRequest) => Promise<AiGenerateResult>;
  generateStream?: (req: AiGenerateRequest) => AsyncGenerator<string, { modelUsed: string }, unknown>;
}

export interface AiDiagnosticLogRecord {
  id: string;
  timestamp: string;
  route: string;
  executionMode: AiExecutionMode;
  providerSelected: string;
  modelSelected: string;
  providerUsed: string;
  modelUsed: string;
  fallbackUsed: boolean;
  fallbackReason?: string;
  success: boolean;
  httpStatus?: number;
  errorCode?: string;
  message: string;
  durationMs: number;
}

const MAX_DIAGNOSTIC_LOGS = 80;
const aiDiagnosticLogs: AiDiagnosticLogRecord[] = [];

export function sanitizeDiagnosticMessage(raw: string): string {
  return String(raw || '')
    .replace(/AIza[0-9A-Za-z_-]{15,}/g, '[CLE_MASQUEE]')
    .replace(/sk-(?:or-v1-|proj-)?[0-9A-Za-z_-]{12,}/g, '[CLE_MASQUEE]')
    .replace(/gsk_[0-9A-Za-z_-]{12,}/g, '[CLE_MASQUEE]')
    .replace(/Bearer\s+[0-9A-Za-z._-]{10,}/gi, 'Bearer [JETON_MASQUE]')
    .slice(0, 400);
}

export function recordAiDiagnosticLog(entry: Omit<AiDiagnosticLogRecord, 'id' | 'timestamp'>): void {
  aiDiagnosticLogs.unshift({
    id: `ailog_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    ...entry,
    message: sanitizeDiagnosticMessage(entry.message),
    fallbackReason: entry.fallbackReason ? sanitizeDiagnosticMessage(entry.fallbackReason) : undefined,
  });
  if (aiDiagnosticLogs.length > MAX_DIAGNOSTIC_LOGS) {
    aiDiagnosticLogs.length = MAX_DIAGNOSTIC_LOGS;
  }
}

export function getAiDiagnosticLogs(limit = 40): AiDiagnosticLogRecord[] {
  return aiDiagnosticLogs.slice(0, Math.max(1, Math.min(limit, MAX_DIAGNOSTIC_LOGS)));
}

export class AiProviderError extends Error {
  httpStatus: number;
  errorCode: string;
  providerId: string;
  model: string;

  constructor(params: {
    message: string;
    httpStatus: number;
    errorCode: string;
    providerId: string;
    model: string;
  }) {
    super(params.message);
    this.name = 'AiProviderError';
    this.httpStatus = params.httpStatus;
    this.errorCode = params.errorCode;
    this.providerId = params.providerId;
    this.model = params.model;
  }
}

export function classifyAiError(err: unknown, providerId: string, model: string): AiProviderError {
  if (err instanceof AiProviderError) return err;

  const rawMsg = err instanceof Error ? err.message : String(err || 'Erreur fournisseur IA inconnue');
  const cleanMsg = sanitizeDiagnosticMessage(rawMsg);
  const lower = cleanMsg.toLowerCase();

  let httpStatus = 502;
  let errorCode = 'PROVIDER_ERROR';

  const explicitHttpMatch = cleanMsg.match(/\bHTTP\s*(\d{3})\b/i) || cleanMsg.match(/"status"\s*:\s*(\d{3})/);
  if (explicitHttpMatch) {
    const code = Number(explicitHttpMatch[1]);
    if (code >= 400 && code <= 599) httpStatus = code;
  }

  const errObj = err as { status?: number; code?: string | number; name?: string } | null;
  if (errObj && typeof errObj.status === 'number' && errObj.status >= 400 && errObj.status <= 599) {
    httpStatus = errObj.status;
  }

  if (errObj?.name === 'TimeoutError' || errObj?.name === 'AbortError' || lower.includes('timed out') || lower.includes('timeout')) {
    httpStatus = 504;
    errorCode = 'TIMEOUT';
  } else if (httpStatus === 401 || lower.includes('unauthorized') || lower.includes('api key not valid') || lower.includes('invalid api key')) {
    httpStatus = 401;
    errorCode = 'UNAUTHORIZED_OR_INVALID_KEY';
  } else if (httpStatus === 403 || lower.includes('permission denied') || lower.includes('forbidden')) {
    httpStatus = 403;
    errorCode = 'FORBIDDEN';
  } else if (httpStatus === 404 || lower.includes('not_found') || lower.includes('not found') || lower.includes('model') && lower.includes('does not exist')) {
    httpStatus = 404;
    errorCode = 'MODEL_NOT_FOUND';
  } else if (httpStatus === 429 || lower.includes('quota') || lower.includes('rate limit') || lower.includes('resource_exhausted')) {
    httpStatus = 429;
    errorCode = 'RATE_LIMIT_OR_QUOTA';
  } else if (httpStatus === 400 || lower.includes('bad request') || lower.includes('invalid argument')) {
    httpStatus = 400;
    errorCode = 'BAD_REQUEST';
  } else if (httpStatus === 503 || lower.includes('unavailable') || lower.includes('overloaded')) {
    httpStatus = 503;
    errorCode = 'SERVICE_UNAVAILABLE';
  } else if (httpStatus >= 500 && httpStatus !== 502) {
    errorCode = 'PROVIDER_INTERNAL_ERROR';
  } else if (lower.includes('fetch failed') || lower.includes('enotfound') || lower.includes('econnrefused') || lower.includes('network')) {
    httpStatus = 502;
    errorCode = 'NETWORK_ERROR';
  } else if (lower.includes('vide')) {
    httpStatus = 502;
    errorCode = 'EMPTY_RESPONSE';
  }

  return new AiProviderError({
    message: cleanMsg,
    httpStatus,
    errorCode,
    providerId,
    model,
  });
}

function resolveGeminiModel(requested?: unknown): string {
  if (typeof requested === 'string' && requested.trim()) {
    const clean = requested.trim();
    // Bloquer uniquement les anciens modèles dépréciés
    if (
      clean.startsWith('gemini-1.5-') ||
      clean.startsWith('gemini-2.0-') ||
      clean === 'gemini-pro'
    ) {
      return RECOMMENDED_FREE_GEMINI_MODEL;
    }
    if (/^[a-zA-Z0-9._-]{3,80}$/.test(clean)) {
      return clean;
    }
  }
  return RECOMMENDED_FREE_GEMINI_MODEL;
}

function mapThinkingLevelForModel(model: string, level?: ThinkingLevel): ThinkingLevel | undefined {
  if (!level) return undefined;
  if (model === 'gemini-3.5-flash-lite') {
    return level === ThinkingLevel.HIGH ? ThinkingLevel.MEDIUM : level;
  }
  if (model.startsWith('gemini-4-')) {
    if (level === ThinkingLevel.MINIMAL) return ThinkingLevel.LOW;
    return level;
  }
  if (model.startsWith('gemini-3') || model.startsWith('gemini-2.5')) {
    return level;
  }
  return undefined;
}

function createGeminiProvider(): AiProviderAdapter {
  const defaultModel = RECOMMENDED_FREE_GEMINI_MODEL;

  return {
    id: 'google_gemini',
    label: 'Google Gemini',
    defaultModel,
    availableModels: [...ALLOWED_GEMINI_MODELS],
    supportsInteractionsApi: true,
    supportsStreaming: true,
    isConfigured: () => isValidConfiguredSecret(process.env.GEMINI_API_KEY),
    generate: async (req: AiGenerateRequest): Promise<AiGenerateResult> => {
      const apiKey = (process.env.GEMINI_API_KEY || '').trim();
      const selectedModel = resolveGeminiModel(req.model);
      if (!isValidConfiguredSecret(apiKey)) {
        throw new AiProviderError({
          message: 'Clé API GEMINI_API_KEY non configurée côté serveur.',
          httpStatus: 503,
          errorCode: 'PROVIDER_NOT_CONFIGURED',
          providerId: 'google_gemini',
          model: selectedModel,
        });
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      if (req.useInteractionsApi && !req.responseSchema && typeof ai.interactions?.create === 'function') {
        try {
          const genConfig: Record<string, unknown> = {};
          const mappedThinking = mapThinkingLevelForModel(selectedModel, req.thinkingLevel);
          if (mappedThinking && selectedModel.startsWith('gemini-4-')) {
            genConfig.thinking_level = String(mappedThinking).toLowerCase();
          }
          const interaction = await ai.interactions.create({
            model: selectedModel,
            input: req.contents,
            ...(req.systemInstruction ? { system_instruction: req.systemInstruction } : {}),
            ...(Object.keys(genConfig).length > 0 ? { generation_config: genConfig } : {}),
          });
          if (interaction.output_text && interaction.output_text.trim()) {
            return {
              text: interaction.output_text,
              modelUsed: selectedModel,
              apiSurface: 'interactions',
            };
          }
        } catch {
          // Basculer sur generateContent sur le même fournisseur/modèle
        }
      }

      const baseConfig: Record<string, unknown> = {};
      if (req.systemInstruction) baseConfig.systemInstruction = req.systemInstruction;
      if (req.responseMimeType) baseConfig.responseMimeType = req.responseMimeType;
      if (req.responseSchema) baseConfig.responseSchema = req.responseSchema;

      const mappedThinking = mapThinkingLevelForModel(selectedModel, req.thinkingLevel);
      const configWithThinking: Record<string, unknown> = {
        ...baseConfig,
        ...(mappedThinking ? { thinkingConfig: { thinkingLevel: mappedThinking } } : {}),
      };

      try {
        const response = await ai.models.generateContent({
          model: selectedModel,
          contents: req.contents,
          config: configWithThinking,
        });
        if (!response.text || !response.text.trim()) {
          throw new AiProviderError({
            message: `Réponse vide reçue du modèle Gemini « ${selectedModel} ».`,
            httpStatus: 502,
            errorCode: 'EMPTY_RESPONSE',
            providerId: 'google_gemini',
            model: selectedModel,
          });
        }
        return {
          text: response.text,
          modelUsed: selectedModel,
          apiSurface: 'generateContent',
        };
      } catch (err) {
        const firstErr = classifyAiError(err, 'google_gemini', selectedModel);
        if (mappedThinking && firstErr.httpStatus === 400) {
          try {
            const retryResp = await ai.models.generateContent({
              model: selectedModel,
              contents: req.contents,
              config: baseConfig,
            });
            if (!retryResp.text || !retryResp.text.trim()) {
              throw new AiProviderError({
                message: `Réponse vide reçue du modèle Gemini « ${selectedModel} ».`,
                httpStatus: 502,
                errorCode: 'EMPTY_RESPONSE',
                providerId: 'google_gemini',
                model: selectedModel,
              });
            }
            return {
              text: retryResp.text,
              modelUsed: selectedModel,
              apiSurface: 'generateContent',
            };
          } catch (retryErr) {
            throw classifyAiError(retryErr, 'google_gemini', selectedModel);
          }
        }
        throw firstErr;
      }
    },
    generateStream: async function* (req: AiGenerateRequest) {
      const apiKey = (process.env.GEMINI_API_KEY || '').trim();
      const selectedModel = resolveGeminiModel(req.model);
      if (!isValidConfiguredSecret(apiKey)) {
        throw new AiProviderError({
          message: 'Clé API GEMINI_API_KEY non configurée côté serveur.',
          httpStatus: 503,
          errorCode: 'PROVIDER_NOT_CONFIGURED',
          providerId: 'google_gemini',
          model: selectedModel,
        });
      }
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
      const config: Record<string, unknown> = {};
      if (req.systemInstruction) config.systemInstruction = req.systemInstruction;

      const streamResult = await ai.models.generateContentStream({
        model: selectedModel,
        contents: req.contents,
        config,
      });
      for await (const chunk of streamResult) {
        if (chunk.text) {
          yield chunk.text;
        }
      }
      return { modelUsed: selectedModel };
    },
  };
}

function createOpenAiCompatibleProvider(options: {
  id: string;
  label: string;
  envVar: 'OPENROUTER_API_KEY' | 'GROQ_API_KEY' | 'OPENAI_API_KEY';
  endpoint: string;
  defaultModel: string;
  availableModels: string[];
}): AiProviderAdapter {
  const resolveEndpoint = (customBaseUrl?: string): string => {
    if (options.id === 'openai_compatible' && customBaseUrl && customBaseUrl.trim()) {
      const parsed = new URL(customBaseUrl.trim());
      return new URL('/v1/chat/completions', parsed.origin).toString();
    }
    return options.endpoint;
  };

  return {
    id: options.id,
    label: options.label,
    defaultModel: options.defaultModel,
    availableModels: options.availableModels,
    supportsInteractionsApi: false,
    supportsStreaming: true,
    isConfigured: () => isValidConfiguredSecret(process.env[options.envVar]),
    generate: async (req: AiGenerateRequest): Promise<AiGenerateResult> => {
      const apiKey = (process.env[options.envVar] || '').trim();
      const modelToUse =
        typeof req.model === 'string' && req.model.trim() ? req.model.trim() : options.defaultModel;

      if (!isValidConfiguredSecret(apiKey)) {
        throw new AiProviderError({
          message: `Clé API ${options.envVar} non configurée côté serveur.`,
          httpStatus: 503,
          errorCode: 'PROVIDER_NOT_CONFIGURED',
          providerId: options.id,
          model: modelToUse,
        });
      }

      const messages: Array<{ role: 'system' | 'user'; content: string }> = [];
      if (req.systemInstruction) {
        messages.push({ role: 'system', content: req.systemInstruction });
      }
      messages.push({ role: 'user', content: req.contents });

      const body: Record<string, unknown> = {
        model: modelToUse,
        messages,
      };
      if (req.responseMimeType === 'application/json') {
        body.response_format = { type: 'json_object' };
      }

      try {
        const endpoint = resolveEndpoint(req.customBaseUrl);
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(45000),
        });

        if (!resp.ok) {
          const errBody = await resp.text().catch(() => '');
          throw new AiProviderError({
            message: `HTTP ${resp.status} depuis ${options.label}${errBody ? `: ${sanitizeDiagnosticMessage(errBody).slice(0, 220)}` : ''}`,
            httpStatus: resp.status,
            errorCode: resp.status === 401 ? 'UNAUTHORIZED_OR_INVALID_KEY' : resp.status === 404 ? 'MODEL_NOT_FOUND' : resp.status === 429 ? 'RATE_LIMIT_OR_QUOTA' : 'PROVIDER_HTTP_ERROR',
            providerId: options.id,
            model: modelToUse,
          });
        }

        const data = (await resp.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const content = data.choices?.[0]?.message?.content;
        if (!content || !content.trim()) {
          throw new AiProviderError({
            message: `Réponse vide reçue de ${options.label} (${modelToUse}).`,
            httpStatus: 502,
            errorCode: 'EMPTY_RESPONSE',
            providerId: options.id,
            model: modelToUse,
          });
        }

        return {
          text: content,
          modelUsed: modelToUse,
          apiSurface: 'openai_compatible',
        };
      } catch (err) {
        throw classifyAiError(err, options.id, modelToUse);
      }
    },
    generateStream: async function* (req: AiGenerateRequest) {
      const apiKey = (process.env[options.envVar] || '').trim();
      const modelToUse =
        typeof req.model === 'string' && req.model.trim() ? req.model.trim() : options.defaultModel;
      if (!isValidConfiguredSecret(apiKey)) {
        throw new AiProviderError({
          message: `Clé API ${options.envVar} non configurée côté serveur.`,
          httpStatus: 503,
          errorCode: 'PROVIDER_NOT_CONFIGURED',
          providerId: options.id,
          model: modelToUse,
        });
      }
      const messages: Array<{ role: 'system' | 'user'; content: string }> = [];
      if (req.systemInstruction) messages.push({ role: 'system', content: req.systemInstruction });
      messages.push({ role: 'user', content: req.contents });

      const resp = await fetch(resolveEndpoint(req.customBaseUrl), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ model: modelToUse, messages, stream: true }),
        signal: AbortSignal.timeout(45000),
      });
      if (!resp.ok || !resp.body) {
        const errBody = await resp.text().catch(() => '');
        throw new AiProviderError({
          message: `HTTP ${resp.status} SSE depuis ${options.label}: ${sanitizeDiagnosticMessage(errBody).slice(0, 180)}`,
          httpStatus: resp.status || 502,
          errorCode: 'STREAM_ERROR',
          providerId: options.id,
          model: modelToUse,
        });
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const dataStr = trimmed.slice(5).trim();
          if (dataStr === '[DONE]') break;
          try {
            const parsed = JSON.parse(dataStr) as {
              choices?: Array<{ delta?: { content?: string } }>;
            };
            const piece = parsed.choices?.[0]?.delta?.content;
            if (piece) yield piece;
          } catch {
            // ignore non-json SSE keepalive lines
          }
        }
      }
      return { modelUsed: modelToUse };
    },
  };
}

const providers: AiProviderAdapter[] = [
  createGeminiProvider(),
  createOpenAiCompatibleProvider({
    id: 'openrouter',
    label: 'OpenRouter',
    envVar: 'OPENROUTER_API_KEY',
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    defaultModel: 'google/gemini-2.5-flash',
    availableModels: ['google/gemini-2.5-flash', 'anthropic/claude-3.5-sonnet', 'openai/gpt-4o-mini'],
  }),
  createOpenAiCompatibleProvider({
    id: 'groq',
    label: 'Groq',
    envVar: 'GROQ_API_KEY',
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    defaultModel: 'llama-3.3-70b-versatile',
    availableModels: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'mixtral-8x7b-32768'],
  }),
  createOpenAiCompatibleProvider({
    id: 'openai_compatible',
    label: 'OpenAI Compatible',
    envVar: 'OPENAI_API_KEY',
    endpoint: 'https://api.openai.com/v1/chat/completions',
    defaultModel: 'gpt-4o-mini',
    availableModels: ['gpt-4o-mini', 'gpt-4o'],
  }),
];

export const aiRegistry = {
  get(providerId?: unknown): AiProviderAdapter {
    if (typeof providerId === 'string' && providerId.trim()) {
      const found = providers.find((p) => p.id === providerId.trim());
      if (found) return found;
    }
    return providers[0];
  },
  getAll(): AiProviderAdapter[] {
    return providers;
  },
  listSummaries(): AiProviderSummary[] {
    return providers.map((p) => ({
      id: p.id,
      label: p.label,
      defaultModel: p.defaultModel,
      availableModels: p.availableModels,
      configured: p.isConfigured(),
      supportsInteractionsApi: p.supportsInteractionsApi,
      supportsStreaming: p.supportsStreaming,
    }));
  },
};

export interface ExecutedAiOutcome {
  ok: true;
  useLocalDeterministic?: false;
  result: AiGenerateResult;
  meta: {
    executionMode: AiExecutionMode;
    providerSelected: string;
    modelSelected: string;
    providerUsed: string;
    modelUsed: string;
    fallbackUsed: boolean;
    fallbackReason?: string;
    durationMs: number;
  };
}

export interface LocalDeterministicOutcome {
  ok: true;
  useLocalDeterministic: true;
  meta: {
    executionMode: AiExecutionMode;
    providerSelected: string;
    modelSelected: string;
    providerUsed: 'local_deterministic';
    modelUsed: 'offline_engine';
    fallbackUsed: boolean;
    fallbackReason?: string;
    durationMs: number;
  };
}

export function normalizeExecutionMode(raw: unknown): AiExecutionMode {
  if (raw === 'strict_imposed' || raw === 'auto' || raw === 'local') {
    return raw;
  }
  return 'auto';
}

/**
 * Exécute un appel IA en respectant strictement le mode choisi :
 * - 'local' : aucun appel externe, renvoie useLocalDeterministic: true.
 * - 'strict_imposed' : uniquement le fournisseur et modèle sélectionnés ; aucun fallback silencieux ; lève AiProviderError avec statut HTTP réel en cas d'erreur.
 * - 'auto' : essaie le fournisseur sélectionné ; si absent ou en erreur, tente un fournisseur serveur configuré alternatif avec fallbackUsed=true + fallbackReason explicite, ou signale useLocalDeterministic si aucun fournisseur n'est utilisable.
 */
export async function executeAiWithMode(params: {
  route: string;
  executionMode: AiExecutionMode;
  providerId?: unknown;
  model?: string;
  request: AiGenerateRequest;
}): Promise<ExecutedAiOutcome | LocalDeterministicOutcome> {
  const started = Date.now();
  const mode = normalizeExecutionMode(params.executionMode);
  const selectedAdapter = aiRegistry.get(params.providerId);
  const modelSelected =
    (typeof params.model === 'string' && params.model.trim()) || selectedAdapter.defaultModel;

  if (mode === 'local') {
    const durationMs = Date.now() - started;
    recordAiDiagnosticLog({
      route: params.route,
      executionMode: mode,
      providerSelected: selectedAdapter.id,
      modelSelected,
      providerUsed: 'local_deterministic',
      modelUsed: 'offline_engine',
      fallbackUsed: false,
      success: true,
      httpStatus: 200,
      message: 'Exécution en mode local déterministe (aucun appel API externe).',
      durationMs,
    });
    return {
      ok: true,
      useLocalDeterministic: true,
      meta: {
        executionMode: mode,
        providerSelected: selectedAdapter.id,
        modelSelected,
        providerUsed: 'local_deterministic',
        modelUsed: 'offline_engine',
        fallbackUsed: false,
        durationMs,
      },
    };
  }

  if (mode === 'strict_imposed') {
    if (!selectedAdapter.isConfigured()) {
      const err = new AiProviderError({
        message: `Mode fournisseur imposé actif : le fournisseur « ${selectedAdapter.label} » n’a aucune clé API valide configurée côté serveur.`,
        httpStatus: 503,
        errorCode: 'PROVIDER_NOT_CONFIGURED',
        providerId: selectedAdapter.id,
        model: modelSelected,
      });
      recordAiDiagnosticLog({
        route: params.route,
        executionMode: mode,
        providerSelected: selectedAdapter.id,
        modelSelected,
        providerUsed: selectedAdapter.id,
        modelUsed: modelSelected,
        fallbackUsed: false,
        success: false,
        httpStatus: err.httpStatus,
        errorCode: err.errorCode,
        message: err.message,
        durationMs: Date.now() - started,
      });
      throw err;
    }

    try {
      const result = await selectedAdapter.generate({
        ...params.request,
        model: modelSelected,
      });
      const durationMs = Date.now() - started;
      recordAiDiagnosticLog({
        route: params.route,
        executionMode: mode,
        providerSelected: selectedAdapter.id,
        modelSelected,
        providerUsed: selectedAdapter.id,
        modelUsed: result.modelUsed,
        fallbackUsed: false,
        success: true,
        httpStatus: 200,
        message: `Succès strict via ${selectedAdapter.label} (${result.modelUsed}) en ${durationMs} ms.`,
        durationMs,
      });
      return {
        ok: true,
        result,
        meta: {
          executionMode: mode,
          providerSelected: selectedAdapter.id,
          modelSelected,
          providerUsed: selectedAdapter.id,
          modelUsed: result.modelUsed,
          fallbackUsed: false,
          durationMs,
        },
      };
    } catch (err) {
      const typed = classifyAiError(err, selectedAdapter.id, modelSelected);
      recordAiDiagnosticLog({
        route: params.route,
        executionMode: mode,
        providerSelected: selectedAdapter.id,
        modelSelected,
        providerUsed: selectedAdapter.id,
        modelUsed: modelSelected,
        fallbackUsed: false,
        success: false,
        httpStatus: typed.httpStatus,
        errorCode: typed.errorCode,
        message: typed.message,
        durationMs: Date.now() - started,
      });
      throw typed;
    }
  }

  // Mode 'auto'
  const candidateProviders: AiProviderAdapter[] = [];
  if (selectedAdapter.isConfigured()) {
    candidateProviders.push(selectedAdapter);
  }
  for (const p of providers) {
    if (p.id !== selectedAdapter.id && p.isConfigured()) {
      candidateProviders.push(p);
    }
  }

  if (candidateProviders.length === 0) {
    const durationMs = Date.now() - started;
    const reason = 'Aucune clé API fournisseur IA configurée côté serveur ; basculement vers moteur local déterministe.';
    recordAiDiagnosticLog({
      route: params.route,
      executionMode: mode,
      providerSelected: selectedAdapter.id,
      modelSelected,
      providerUsed: 'local_deterministic',
      modelUsed: 'offline_engine',
      fallbackUsed: true,
      fallbackReason: reason,
      success: true,
      httpStatus: 200,
      message: reason,
      durationMs,
    });
    return {
      ok: true,
      useLocalDeterministic: true,
      meta: {
        executionMode: mode,
        providerSelected: selectedAdapter.id,
        modelSelected,
        providerUsed: 'local_deterministic',
        modelUsed: 'offline_engine',
        fallbackUsed: true,
        fallbackReason: reason,
        durationMs,
      },
    };
  }

  let firstFailureReason = '';
  let lastError: AiProviderError | null = null;

  for (let i = 0; i < candidateProviders.length; i++) {
    const candidate = candidateProviders[i];
    const isFallbackProvider = candidate.id !== selectedAdapter.id;
    const modelForCandidate = !isFallbackProvider ? modelSelected : candidate.defaultModel;

    try {
      const result = await candidate.generate({
        ...params.request,
        model: modelForCandidate,
      });
      const durationMs = Date.now() - started;
      const fallbackUsed = isFallbackProvider || (!selectedAdapter.isConfigured() && candidate.id !== selectedAdapter.id);
      const fallbackReason = fallbackUsed
        ? firstFailureReason || `${selectedAdapter.label} non configuré ; exécution via ${candidate.label} (${result.modelUsed}).`
        : undefined;

      recordAiDiagnosticLog({
        route: params.route,
        executionMode: mode,
        providerSelected: selectedAdapter.id,
        modelSelected,
        providerUsed: candidate.id,
        modelUsed: result.modelUsed,
        fallbackUsed,
        fallbackReason,
        success: true,
        httpStatus: 200,
        message: fallbackUsed
          ? `Repli signalé vers ${candidate.label} (${result.modelUsed}) : ${fallbackReason}`
          : `Succès via ${candidate.label} (${result.modelUsed}) en ${durationMs} ms.`,
        durationMs,
      });

      return {
        ok: true,
        result,
        meta: {
          executionMode: mode,
          providerSelected: selectedAdapter.id,
          modelSelected,
          providerUsed: candidate.id,
          modelUsed: result.modelUsed,
          fallbackUsed,
          fallbackReason,
          durationMs,
        },
      };
    } catch (err) {
      const typed = classifyAiError(err, candidate.id, modelForCandidate);
      lastError = typed;
      if (!firstFailureReason) {
        firstFailureReason = `${candidate.label} (${modelForCandidate}) a échoué [HTTP ${typed.httpStatus}]: ${typed.message}`;
      }
    }
  }

  // Tous les fournisseurs IA configurés ont échoué en mode auto
  const durationMs = Date.now() - started;
  if (lastError) {
    recordAiDiagnosticLog({
      route: params.route,
      executionMode: mode,
      providerSelected: selectedAdapter.id,
      modelSelected,
      providerUsed: lastError.providerId,
      modelUsed: lastError.model,
      fallbackUsed: false,
      fallbackReason: firstFailureReason,
      success: false,
      httpStatus: lastError.httpStatus,
      errorCode: lastError.errorCode,
      message: lastError.message,
      durationMs,
    });
    throw lastError;
  }

  throw new AiProviderError({
    message: 'Aucun fournisseur IA disponible.',
    httpStatus: 503,
    errorCode: 'NO_PROVIDER',
    providerId: selectedAdapter.id,
    model: modelSelected,
  });
}
