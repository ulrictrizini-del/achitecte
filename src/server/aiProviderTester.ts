import { GoogleGenAI } from '@google/genai';

export function isValidConfiguredSecret(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (trimmed.length < 8) return false;
  const lower = trimmed.toLowerCase();
  if (
    lower.includes('your_') ||
    lower.includes('placeholder') ||
    lower === 'changeme' ||
    lower === 'none' ||
    lower === 'null'
  ) {
    return false;
  }
  return true;
}

export type OutboundUrlValidator = (
  rawUrl: string
) => Promise<{ allowed: true; url: URL } | { allowed: false; isLocalTarget: boolean; reason: string }>;

export interface ProviderTestInput {
  providerId: string;
  model?: string;
  baseUrl?: string;
  suppliedKey?: string;
  runLiveProbe?: boolean;
  customPrompt?: string;
  validatePublicOutboundUrl: OutboundUrlValidator;
}

export interface GeminiDiscoveryResult {
  configured: boolean;
  verified: boolean;
  availableModels: string[];
  recommendedModel: string | null;
  interactionsApiSupportedInSdk: boolean;
  httpStatus?: number;
  error?: string;
}

export async function discoverAvailableGeminiModels(suppliedKey?: string): Promise<GeminiDiscoveryResult> {
  const key = (suppliedKey || process.env.GEMINI_API_KEY || '').trim();
  const sdkHasInteractions = typeof new GoogleGenAI({ apiKey: 'dummy' }).interactions?.create === 'function';

  if (!isValidConfiguredSecret(key)) {
    return {
      configured: false,
      verified: false,
      availableModels: [],
      recommendedModel: null,
      interactionsApiSupportedInSdk: sdkHasInteractions,
      httpStatus: 503,
      error: 'Aucune clé GEMINI_API_KEY configurée côté serveur.',
    };
  }

  try {
    const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=100', {
      headers: { 'x-goog-api-key': key },
      signal: AbortSignal.timeout(7000),
    });

    if (!resp.ok) {
      const body = await resp.text().catch(() => '');
      return {
        configured: true,
        verified: false,
        availableModels: [],
        recommendedModel: null,
        interactionsApiSupportedInSdk: sdkHasInteractions,
        httpStatus: resp.status,
        error: `Google Gemini ListModels a répondu HTTP ${resp.status}: ${body.slice(0, 220)}`,
      };
    }

    const json = (await resp.json()) as {
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
    };

    const models = (json.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m) => (m.name || '').replace(/^models\//, ''))
      .filter(
        (m) =>
          Boolean(m) &&
          !m.startsWith('gemini-1.5-') &&
          !m.startsWith('gemini-2.0-') &&
          m !== 'gemini-pro'
      );

    const preferenceOrder = [
      'gemini-3.5-flash-lite',
      'gemini-4-hydrogen',
      'gemini-4-neon',
      'gemini-4-argon',
    ];
    const recommendedModel =
      preferenceOrder.find((cand) => models.includes(cand)) ||
      models.find((m) => m.includes('gemini')) ||
      models[0] ||
      null;

    return {
      configured: true,
      verified: true,
      availableModels: models,
      recommendedModel,
      interactionsApiSupportedInSdk: sdkHasInteractions,
      httpStatus: resp.status,
    };
  } catch (err) {
    return {
      configured: true,
      verified: false,
      availableModels: [],
      recommendedModel: null,
      interactionsApiSupportedInSdk: sdkHasInteractions,
      httpStatus: 502,
      error: err instanceof Error ? err.message : 'Erreur réseau lors de la découverte des modèles Gemini.',
    };
  }
}

export async function executeProviderConnectionTest(input: ProviderTestInput): Promise<Record<string, unknown>> {
  const { providerId, model, baseUrl, suppliedKey, runLiveProbe, customPrompt, validatePublicOutboundUrl } = input;
  const started = Date.now();
  const promptText = (customPrompt && customPrompt.trim()) || 'Réponds uniquement par: OK';

  if (providerId === 'google_gemini') {
    const key = (suppliedKey || process.env.GEMINI_API_KEY || '').trim();
    if (!isValidConfiguredSecret(key)) {
      return {
        ok: true,
        reachable: false,
        configured: false,
        httpStatus: 503,
        errorCode: 'PROVIDER_NOT_CONFIGURED',
        verifiedModels: [],
        message: 'Aucune clé GEMINI_API_KEY valide détectée côté serveur ou fournie pour le test.',
      };
    }

    const discovery = await discoverAvailableGeminiModels(key);
    if (!discovery.verified) {
      return {
        ok: true,
        reachable: false,
        configured: true,
        httpStatus: discovery.httpStatus || 502,
        errorCode: 'LIST_MODELS_FAILED',
        verifiedModels: [],
        latencyMs: Date.now() - started,
        message: discovery.error || 'Impossible de lister les modèles Gemini.',
      };
    }

    const targetModel = (model && model.trim()) || discovery.recommendedModel || 'gemini-3.5-flash-lite';
    const isModelInCatalog = discovery.availableModels.includes(targetModel);

    if (!isModelInCatalog) {
      return {
        ok: true,
        reachable: false,
        configured: true,
        httpStatus: 404,
        errorCode: 'MODEL_NOT_FOUND',
        testedModel: targetModel,
        verifiedModels: discovery.availableModels.slice(0, 40),
        recommendedModel: discovery.recommendedModel,
        latencyMs: Date.now() - started,
        message: `Clé valide, mais le modèle « ${targetModel} » est indisponible (404 NOT_FOUND) pour cette clé. Modèle accessible recommandé : ${discovery.recommendedModel || 'aucun'}.`,
      };
    }

    if (runLiveProbe) {
      const ai = new GoogleGenAI({
        apiKey: key,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
      try {
        const probeResp = await ai.models.generateContent({
          model: targetModel,
          contents: promptText,
        });
        const latencyMs = Date.now() - started;
        return {
          ok: true,
          reachable: true,
          configured: true,
          httpStatus: 200,
          testedModel: targetModel,
          modelOutputPreview: (probeResp.text || '').trim().slice(0, 220),
          verifiedModels: discovery.availableModels.slice(0, 40),
          recommendedModel: discovery.recommendedModel,
          interactionsApiSupportedInSdk: discovery.interactionsApiSupportedInSdk,
          latencyMs,
          message: `Modèle « ${targetModel} » vérifié par génération réelle (${latencyMs} ms).`,
        };
      } catch (err) {
        const latencyMs = Date.now() - started;
        const msg = err instanceof Error ? err.message : 'Échec generateContent';
        return {
          ok: true,
          reachable: false,
          configured: true,
          httpStatus: 502,
          errorCode: 'LIVE_PROBE_FAILED',
          testedModel: targetModel,
          verifiedModels: discovery.availableModels.slice(0, 40),
          recommendedModel: discovery.recommendedModel,
          latencyMs,
          message: `Le modèle « ${targetModel} » figure dans la liste mais a échoué au test d’appel : ${msg}`,
        };
      }
    }

    const latencyMs = Date.now() - started;
    return {
      ok: true,
      reachable: true,
      configured: true,
      httpStatus: 200,
      testedModel: targetModel,
      verifiedModels: discovery.availableModels.slice(0, 40),
      recommendedModel: discovery.recommendedModel,
      interactionsApiSupportedInSdk: discovery.interactionsApiSupportedInSdk,
      latencyMs,
      message: `Connexion Gemini validée et modèle « ${targetModel} » confirmé disponible (${latencyMs} ms).`,
    };
  }

  if (providerId === 'openrouter' || providerId === 'groq' || providerId === 'openai_compatible') {
    const envName =
      providerId === 'openrouter'
        ? 'OPENROUTER_API_KEY'
        : providerId === 'groq'
        ? 'GROQ_API_KEY'
        : 'OPENAI_API_KEY';
    const key = (suppliedKey || process.env[envName] || '').trim();
    if (!isValidConfiguredSecret(key)) {
      return {
        ok: true,
        reachable: false,
        configured: false,
        httpStatus: 503,
        errorCode: 'PROVIDER_NOT_CONFIGURED',
        message: `Clé ${envName} absente ou invalide côté serveur.`,
      };
    }

    let modelsUrl =
      providerId === 'openrouter'
        ? 'https://openrouter.ai/api/v1/models'
        : providerId === 'groq'
        ? 'https://api.groq.com/openai/v1/models'
        : 'https://api.openai.com/v1/models';
    let chatUrl =
      providerId === 'openrouter'
        ? 'https://openrouter.ai/api/v1/chat/completions'
        : providerId === 'groq'
        ? 'https://api.groq.com/openai/v1/chat/completions'
        : 'https://api.openai.com/v1/chat/completions';

    if (providerId === 'openai_compatible' && baseUrl) {
      const check = await validatePublicOutboundUrl(baseUrl);
      if (!check.allowed) {
        return {
          ok: true,
          reachable: false,
          configured: true,
          httpStatus: 400,
          errorCode: 'INVALID_ENDPOINT',
          message: check.reason,
        };
      }
      modelsUrl = new URL('/v1/models', check.url.origin).toString();
      chatUrl = new URL('/v1/chat/completions', check.url.origin).toString();
    }

    const resp = await fetch(modelsUrl, {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(7000),
    });
    const latencyListMs = Date.now() - started;
    if (!resp.ok) {
      return {
        ok: true,
        reachable: false,
        configured: true,
        httpStatus: resp.status,
        errorCode: resp.status === 401 ? 'UNAUTHORIZED' : 'HTTP_ERROR',
        latencyMs: latencyListMs,
        message: `${providerId} a répondu HTTP ${resp.status}.`,
      };
    }
    const json = (await resp.json().catch(() => ({}))) as { data?: Array<{ id?: string }> };
    const models = (json.data || []).map((m) => m.id).filter((id): id is string => Boolean(id)).slice(0, 40);
    const targetModel =
      (model && model.trim()) ||
      models[0] ||
      (providerId === 'openrouter'
        ? 'google/gemini-2.5-flash'
        : providerId === 'groq'
        ? 'llama-3.3-70b-versatile'
        : 'gpt-4o-mini');

    if (runLiveProbe) {
      const chatResp = await fetch(chatUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: targetModel,
          messages: [{ role: 'user', content: promptText }],
        }),
        signal: AbortSignal.timeout(15000),
      });
      const totalMs = Date.now() - started;
      if (!chatResp.ok) {
        const errText = await chatResp.text().catch(() => '');
        return {
          ok: true,
          reachable: false,
          configured: true,
          httpStatus: chatResp.status,
          errorCode: 'LIVE_PROBE_FAILED',
          testedModel: targetModel,
          verifiedModels: models,
          latencyMs: totalMs,
          message: `Test réel sur ${targetModel} échoué (HTTP ${chatResp.status}) : ${errText.slice(0, 180)}`,
        };
      }
      const chatData = (await chatResp.json().catch(() => ({}))) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const preview = (chatData.choices?.[0]?.message?.content || '').trim().slice(0, 220);
      return {
        ok: true,
        reachable: true,
        configured: true,
        httpStatus: chatResp.status,
        testedModel: targetModel,
        modelOutputPreview: preview,
        verifiedModels: models,
        latencyMs: totalMs,
        message: `Modèle « ${targetModel} » vérifié par requête réelle (${totalMs} ms).`,
      };
    }

    return {
      ok: true,
      reachable: true,
      configured: true,
      httpStatus: resp.status,
      testedModel: targetModel,
      verifiedModels: models,
      latencyMs: latencyListMs,
      message: `${providerId} accessible (${models.length} modèles listés en ${latencyListMs} ms).`,
    };
  }

  throw new Error('Fournisseur IA inconnu.');
}
