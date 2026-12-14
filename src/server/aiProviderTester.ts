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
  validatePublicOutboundUrl: OutboundUrlValidator;
}

export interface GeminiDiscoveryResult {
  configured: boolean;
  verified: boolean;
  availableModels: string[];
  recommendedModel: string | null;
  interactionsApiSupportedInSdk: boolean;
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
        error: `Google Gemini ListModels a répondu HTTP ${resp.status}: ${body.slice(0, 220)}`,
      };
    }

    const json = (await resp.json()) as {
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
    };

    const models = (json.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m) => (m.name || '').replace(/^models\//, ''))
      .filter(Boolean);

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
    };
  } catch (err) {
    return {
      configured: true,
      verified: false,
      availableModels: [],
      recommendedModel: null,
      interactionsApiSupportedInSdk: sdkHasInteractions,
      error: err instanceof Error ? err.message : 'Erreur réseau lors de la découverte des modèles Gemini.',
    };
  }
}

export async function executeProviderConnectionTest(input: ProviderTestInput): Promise<Record<string, unknown>> {
  const { providerId, model, baseUrl, suppliedKey, runLiveProbe, validatePublicOutboundUrl } = input;
  const started = Date.now();

  if (providerId === 'google_gemini') {
    const key = (suppliedKey || process.env.GEMINI_API_KEY || '').trim();
    if (!isValidConfiguredSecret(key)) {
      return {
        ok: true,
        reachable: false,
        configured: false,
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
        verifiedModels: [],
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
        verifiedModels: discovery.availableModels.slice(0, 30),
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
          contents: 'Réponds uniquement par: OK',
        });
        const latencyMs = Date.now() - started;
        return {
          ok: true,
          reachable: true,
          configured: true,
          testedModel: targetModel,
          modelOutputPreview: (probeResp.text || '').trim().slice(0, 60),
          verifiedModels: discovery.availableModels.slice(0, 30),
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
          testedModel: targetModel,
          verifiedModels: discovery.availableModels.slice(0, 30),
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
      testedModel: targetModel,
      verifiedModels: discovery.availableModels.slice(0, 30),
      recommendedModel: discovery.recommendedModel,
      interactionsApiSupportedInSdk: discovery.interactionsApiSupportedInSdk,
      latencyMs,
      message: `Connexion Gemini validée et modèle « ${targetModel} » confirmé disponible (${latencyMs} ms).`,
    };
  }

  if (providerId === 'openrouter') {
    const key = (suppliedKey || process.env.OPENROUTER_API_KEY || '').trim();
    if (!isValidConfiguredSecret(key)) {
      return {
        ok: true,
        reachable: false,
        configured: false,
        message: 'Clé OPENROUTER_API_KEY absente ou invalide.',
      };
    }
    const resp = await fetch('https://openrouter.ai/api/v1/models', {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(7000),
    });
    const latencyMs = Date.now() - started;
    if (!resp.ok) {
      return {
        ok: true,
        reachable: false,
        configured: true,
        httpStatus: resp.status,
        latencyMs,
        message: `OpenRouter a répondu HTTP ${resp.status}.`,
      };
    }
    const json = (await resp.json().catch(() => ({}))) as { data?: Array<{ id?: string }> };
    const models = (json.data || []).map((m) => m.id).filter((id): id is string => Boolean(id)).slice(0, 40);
    return {
      ok: true,
      reachable: true,
      configured: true,
      httpStatus: resp.status,
      verifiedModels: models,
      latencyMs,
      message: `OpenRouter accessible (${models.length} modèles listés en ${latencyMs} ms).`,
    };
  }

  if (providerId === 'groq') {
    const key = (suppliedKey || process.env.GROQ_API_KEY || '').trim();
    if (!isValidConfiguredSecret(key)) {
      return {
        ok: true,
        reachable: false,
        configured: false,
        message: 'Clé GROQ_API_KEY absente ou invalide.',
      };
    }
    const resp = await fetch('https://api.groq.com/openai/v1/models', {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(7000),
    });
    const latencyMs = Date.now() - started;
    const json = resp.ok ? ((await resp.json().catch(() => ({}))) as { data?: Array<{ id?: string }> }) : {};
    const models = (json.data || []).map((m) => m.id).filter((id): id is string => Boolean(id));
    return {
      ok: true,
      reachable: resp.ok,
      configured: true,
      httpStatus: resp.status,
      verifiedModels: models,
      latencyMs,
      message: resp.ok
        ? `Groq accessible (${models.length} modèles en ${latencyMs} ms).`
        : `Groq a répondu HTTP ${resp.status}.`,
    };
  }

  if (providerId === 'openai_compatible') {
    const key = (suppliedKey || process.env.OPENAI_API_KEY || '').trim();
    if (!isValidConfiguredSecret(key)) {
      return {
        ok: true,
        reachable: false,
        configured: false,
        message: 'Clé OPENAI_API_KEY absente ou invalide.',
      };
    }

    let endpoint = 'https://api.openai.com/v1/models';
    if (baseUrl) {
      const check = await validatePublicOutboundUrl(baseUrl);
      if (!check.allowed) {
        return {
          ok: true,
          reachable: false,
          configured: true,
          message: check.reason,
        };
      }
      endpoint = new URL('/v1/models', check.url.origin).toString();
    }

    const resp = await fetch(endpoint, {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(7000),
    });
    const latencyMs = Date.now() - started;
    return {
      ok: true,
      reachable: resp.ok,
      configured: true,
      httpStatus: resp.status,
      latencyMs,
      message: resp.ok
        ? `Fournisseur OpenAI-compatible accessible (HTTP ${resp.status} en ${latencyMs} ms).`
        : `Le point de terminaison a répondu HTTP ${resp.status}.`,
    };
  }

  throw new Error('Fournisseur IA inconnu.');
}
