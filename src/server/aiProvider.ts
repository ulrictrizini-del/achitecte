import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { isValidConfiguredSecret } from './aiProviderTester.ts';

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
}

export interface AiProviderAdapter {
  id: string;
  label: string;
  defaultModel: string;
  availableModels: string[];
  supportsInteractionsApi: boolean;
  isConfigured: () => boolean;
  generate: (req: AiGenerateRequest) => Promise<AiGenerateResult>;
}

function resolveGeminiModel(requested?: unknown): string {
  if (typeof requested === 'string' && requested.trim()) {
    const clean = requested.trim();
    // Bloquer explicitement les anciens modèles dépréciés
    if (
      clean.startsWith('gemini-1.5-') ||
      clean.startsWith('gemini-2.0-') ||
      clean === 'gemini-pro' ||
      clean === 'gemini-2.5-flash'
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
    // gemini-3.5-flash-lite supporte MINIMAL par défaut et évite les niveaux incompatibles
    return level === ThinkingLevel.HIGH ? ThinkingLevel.MEDIUM : level;
  }
  if (model.startsWith('gemini-4-')) {
    if (level === ThinkingLevel.MINIMAL) return ThinkingLevel.LOW;
    return level;
  }
  return level;
}

function createGeminiProvider(): AiProviderAdapter {
  const defaultModel = RECOMMENDED_FREE_GEMINI_MODEL;

  return {
    id: 'google_gemini',
    label: 'Google Gemini',
    defaultModel,
    availableModels: [...ALLOWED_GEMINI_MODELS],
    supportsInteractionsApi: true,
    isConfigured: () => isValidConfiguredSecret(process.env.GEMINI_API_KEY),
    generate: async (req: AiGenerateRequest): Promise<AiGenerateResult> => {
      const apiKey = (process.env.GEMINI_API_KEY || '').trim();
      if (!isValidConfiguredSecret(apiKey)) {
        throw new Error('Clé API GEMINI_API_KEY non configurée côté serveur.');
      }

      const selectedModel = resolveGeminiModel(req.model);
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      // Mode Interactions API (uniquement si demandé explicitement et sans responseSchema complexe)
      if (req.useInteractionsApi && !req.responseSchema && typeof ai.interactions?.create === 'function') {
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
        return {
          text: interaction.output_text ?? undefined,
          modelUsed: selectedModel,
          apiSurface: 'interactions',
        };
      }

      const config: Record<string, unknown> = {};
      if (req.systemInstruction) {
        config.systemInstruction = req.systemInstruction;
      }
      const mappedThinking = mapThinkingLevelForModel(selectedModel, req.thinkingLevel);
      if (mappedThinking) {
        config.thinkingConfig = { thinkingLevel: mappedThinking };
      }
      if (req.responseMimeType) {
        config.responseMimeType = req.responseMimeType;
      }
      if (req.responseSchema) {
        config.responseSchema = req.responseSchema;
      }

      const response = await ai.models.generateContent({
        model: selectedModel,
        contents: req.contents,
        config,
      });

      return {
        text: response.text,
        modelUsed: selectedModel,
        apiSurface: 'generateContent',
      };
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
  return {
    id: options.id,
    label: options.label,
    defaultModel: options.defaultModel,
    availableModels: options.availableModels,
    supportsInteractionsApi: false,
    isConfigured: () => isValidConfiguredSecret(process.env[options.envVar]),
    generate: async (req: AiGenerateRequest): Promise<AiGenerateResult> => {
      const apiKey = (process.env[options.envVar] || '').trim();
      if (!isValidConfiguredSecret(apiKey)) {
        throw new Error(`Clé API ${options.envVar} non configurée côté serveur.`);
      }

      const modelToUse =
        typeof req.model === 'string' && req.model.trim() ? req.model.trim() : options.defaultModel;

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

      const resp = await fetch(options.endpoint, {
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
        throw new Error(`HTTP ${resp.status} depuis ${options.label}${errBody ? `: ${errBody.slice(0, 200)}` : ''}`);
      }

      const data = (await resp.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      return {
        text: data.choices?.[0]?.message?.content,
        modelUsed: modelToUse,
        apiSurface: 'openai_compatible',
      };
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
  listSummaries(): AiProviderSummary[] {
    return providers.map((p) => ({
      id: p.id,
      label: p.label,
      defaultModel: p.defaultModel,
      availableModels: p.availableModels,
      configured: p.isConfigured(),
      supportsInteractionsApi: p.supportsInteractionsApi,
    }));
  },
};
