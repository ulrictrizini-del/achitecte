import { auth, isOpenAccessEnabled } from '../firebase';
import type {
  AiDiagnosticLogEntry,
  AiExecutionMeta,
  AiExecutionMode,
  GrowthUrlAuditReport,
} from '../types/studio';
import { getGlobalAiConfig } from '../utils/aiConfig';

export class ApiClientError extends Error {
  httpStatus: number;
  errorCode: string;
  providerTried?: string;
  modelTried?: string;

  constructor(params: {
    message: string;
    httpStatus: number;
    errorCode?: string;
    providerTried?: string;
    modelTried?: string;
  }) {
    super(params.message);
    this.name = 'ApiClientError';
    this.httpStatus = params.httpStatus;
    this.errorCode = params.errorCode || `HTTP_${params.httpStatus}`;
    this.providerTried = params.providerTried;
    this.modelTried = params.modelTried;
  }
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-studio-open-access': isOpenAccessEnabled() ? '1' : '0',
  };
  const user = auth.currentUser;
  if (user) {
    const token = await user.getIdToken();
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export async function apiRequest<T>(path: string, options?: RequestInit): Promise<T> {
  const headers = await getAuthHeaders();
  const resp = await fetch(path, {
    ...options,
    headers: {
      ...headers,
      ...(options?.headers || {}),
    },
  });

  const data = (await resp.json().catch(() => ({}))) as T & {
    error?: string;
    errorCode?: string;
    httpStatus?: number;
    providerTried?: string;
    modelTried?: string;
  };
  if (!resp.ok) {
    throw new ApiClientError({
      message: data.error || `Erreur serveur HTTP ${resp.status}`,
      httpStatus: data.httpStatus || resp.status,
      errorCode: data.errorCode,
      providerTried: data.providerTried,
      modelTried: data.modelTried,
    });
  }
  return data;
}

function enrichAiPayload(payload: Record<string, unknown>): Record<string, unknown> {
  const globalCfg = getGlobalAiConfig();
  return {
    providerId: globalCfg.providerId,
    model: globalCfg.model,
    executionMode: globalCfg.executionMode,
    ...(globalCfg.customBaseUrl ? { customBaseUrl: globalCfg.customBaseUrl } : {}),
    ...payload,
  };
}

export async function authorizedApiGet<T = Record<string, unknown>>(
  path: string,
  signal?: AbortSignal
): Promise<T> {
  return apiRequest<T>(path, { method: 'GET', signal });
}

export async function authorizedApiPost<T = Record<string, unknown>>(
  path: string,
  body: unknown,
  signal?: AbortSignal
): Promise<T> {
  return apiRequest<T>(path, {
    method: 'POST',
    body: JSON.stringify(body ?? {}),
    signal,
  });
}

export interface SessionInfo {
  ok: boolean;
  authorized: boolean;
  openAccessMode?: boolean;
  uid?: string;
  email?: string;
  emailVerified?: boolean;
  aiConfigured: boolean;
  provider: string;
  model: string;
  providers: Array<{
    id: string;
    label: string;
    defaultModel: string;
    availableModels?: string[];
    configured: boolean;
    supportsInteractionsApi?: boolean;
  }>;
  timestamp: string;
}

export interface ModelsDiscoveryResponse {
  ok: boolean;
  providers: Array<{
    id: string;
    label: string;
    defaultModel: string;
    availableModels: string[];
    configured: boolean;
    supportsInteractionsApi: boolean;
    supportsStreaming?: boolean;
  }>;
  gemini: {
    configured: boolean;
    verified: boolean;
    availableModels: string[];
    recommendedModel: string | null;
    interactionsApiSupportedInSdk: boolean;
    error?: string;
  };
  checkedAt: string;
}

export async function streamAiResponse(params: {
  contents: string;
  systemInstruction?: string;
  providerId?: string;
  model?: string;
  executionMode?: AiExecutionMode;
  customBaseUrl?: string;
  signal?: AbortSignal;
  onChunk: (accumulatedText: string, delta: string) => void;
}): Promise<{
  text: string;
  useLocalDeterministic?: boolean;
  aiMeta?: AiExecutionMeta;
}> {
  const headers = await getAuthHeaders();
  const payload = enrichAiPayload({
    contents: params.contents,
    systemInstruction: params.systemInstruction,
    ...(params.providerId ? { providerId: params.providerId } : {}),
    ...(params.model ? { model: params.model } : {}),
    ...(params.executionMode ? { executionMode: params.executionMode } : {}),
    ...(params.customBaseUrl ? { customBaseUrl: params.customBaseUrl } : {}),
  });

  const resp = await fetch('/api/ai/stream', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: params.signal,
  });

  if (!resp.ok || !resp.body) {
    const errJson = (await resp.json().catch(() => ({}))) as {
      error?: string;
      errorCode?: string;
      httpStatus?: number;
      providerTried?: string;
      modelTried?: string;
    };
    throw new ApiClientError({
      message: errJson.error || `Erreur SSE HTTP ${resp.status}`,
      httpStatus: errJson.httpStatus || resp.status,
      errorCode: errJson.errorCode,
      providerTried: errJson.providerTried,
      modelTried: errJson.modelTried,
    });
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';
  let finalMeta: AiExecutionMeta | undefined;
  let useLocalDeterministic = false;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const rawData = trimmed.slice(5).trim();
      if (!rawData) continue;
      const evt = JSON.parse(rawData) as {
        chunk?: string;
        done?: boolean;
        useLocalDeterministic?: boolean;
        meta?: AiExecutionMeta;
        error?: string;
        errorCode?: string;
        httpStatus?: number;
        providerTried?: string;
        modelTried?: string;
      };
      if (evt.error) {
        throw new ApiClientError({
          message: evt.error,
          httpStatus: evt.httpStatus || 502,
          errorCode: evt.errorCode,
          providerTried: evt.providerTried,
          modelTried: evt.modelTried,
        });
      }
      if (evt.chunk) {
        fullText += evt.chunk;
        params.onChunk(fullText, evt.chunk);
      }
      if (evt.meta) finalMeta = evt.meta;
      if (evt.useLocalDeterministic) useLocalDeterministic = true;
    }
  }

  return {
    text: fullText,
    useLocalDeterministic,
    aiMeta: finalMeta,
  };
}

export const studioApi = {
  health: () => apiRequest<{ ok: boolean; status: string; timestamp: string }>('/api/health'),
  checkSession: () => apiRequest<SessionInfo>('/api/auth/session'),
  discoverModels: () => apiRequest<ModelsDiscoveryResponse>('/api/ai/models'),
  getAiDiagnostics: () =>
    apiRequest<{
      ok: boolean;
      providers: ModelsDiscoveryResponse['providers'];
      logs: AiDiagnosticLogEntry[];
      checkedAt: string;
    }>('/api/ai/diagnostics'),
  getAiLogs: (limit = 40) =>
    apiRequest<{ ok: boolean; logs: AiDiagnosticLogEntry[]; checkedAt: string }>(
      `/api/ai/logs?limit=${encodeURIComponent(String(limit))}`
    ),
  runLiveAiDiagnosis: (payload: {
    providerId: string;
    model?: string;
    baseUrl?: string;
    customPrompt?: string;
    runLiveProbe?: boolean;
  }) =>
    apiRequest<{
      ok: boolean;
      reachable: boolean;
      configured?: boolean;
      httpStatus?: number;
      errorCode?: string;
      testedModel?: string;
      modelOutputPreview?: string;
      verifiedModels?: string[];
      recommendedModel?: string | null;
      interactionsApiSupportedInSdk?: boolean;
      latencyMs?: number;
      message: string;
    }>('/api/ai/diagnose', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  analyzeWorkflow: (payload: Record<string, unknown>, signal?: AbortSignal) =>
    apiRequest<Record<string, unknown> & { useLocalDeterministic?: boolean; aiMeta?: AiExecutionMeta }>(
      '/api/ai/analyze-workflow',
      {
        method: 'POST',
        body: JSON.stringify(enrichAiPayload(payload)),
        signal,
      }
    ),
  suggestFeatures: (payload: Record<string, unknown>, signal?: AbortSignal) =>
    apiRequest<{
      suggestions?: Array<{ featureId: string; name: string; priority: string; rationale: string }>;
      useLocalDeterministic?: boolean;
      aiMeta?: AiExecutionMeta;
    }>('/api/ai/suggest-features', {
      method: 'POST',
      body: JSON.stringify(enrichAiPayload(payload)),
      signal,
    }),
  generateArchitecture: (payload: Record<string, unknown>, signal?: AbortSignal) =>
    apiRequest<Record<string, unknown> & { useLocalDeterministic?: boolean; aiMeta?: AiExecutionMeta }>(
      '/api/ai/architecture-and-stack',
      {
        method: 'POST',
        body: JSON.stringify(enrichAiPayload(payload)),
        signal,
      }
    ),
  generatePrompt: (payload: Record<string, unknown>, signal?: AbortSignal) =>
    apiRequest<{
      prompt?: string;
      promptFormat?: 'execution' | 'technical_spec';
      modelUsed?: string;
      mode?: string;
      useLocalDeterministic?: boolean;
      aiMeta?: AiExecutionMeta;
      generatedAt: string;
    }>('/api/ai/generate-prompt', {
      method: 'POST',
      body: JSON.stringify(enrichAiPayload(payload)),
      signal,
    }),
  analyzeExistingProject: (payload: Record<string, unknown>, signal?: AbortSignal) =>
    apiRequest<Record<string, unknown> & { useLocalDeterministic?: boolean; aiMeta?: AiExecutionMeta }>(
      '/api/ai/analyze-existing-project',
      {
        method: 'POST',
        body: JSON.stringify(enrichAiPayload(payload)),
        signal,
      }
    ),
  generateUpdatePrompt: (payload: Record<string, unknown>, signal?: AbortSignal) =>
    apiRequest<{
      prompt?: string;
      promptFormat?: 'execution' | 'technical_spec';
      modelUsed?: string;
      mode?: string;
      useLocalDeterministic?: boolean;
      aiMeta?: AiExecutionMeta;
      generatedAt: string;
    }>('/api/ai/generate-update-prompt', {
      method: 'POST',
      body: JSON.stringify(enrichAiPayload(payload)),
      signal,
    }),
  generateMarketing: (payload: Record<string, unknown>, signal?: AbortSignal) =>
    apiRequest<Record<string, unknown> & { useLocalDeterministic?: boolean; aiMeta?: AiExecutionMeta }>(
      '/api/ai/generate-marketing',
      {
        method: 'POST',
        body: JSON.stringify(enrichAiPayload(payload)),
        signal,
      }
    ),

  // Builder Hub & Bolt.diy
  getServerProviders: () =>
    apiRequest<{ ok: boolean; providers: Array<{ id: string; envVar: string; configured: boolean }> }>(
      '/api/builder-hub/server-providers'
    ),
  probeBuilderInstance: (payload: { url: string; builderId?: string; apiKey?: string; appId?: string }) =>
    apiRequest<{
      ok: boolean;
      reachable: boolean;
      requiresClientLocalCheck?: boolean;
      status: 'a_configurer' | 'connecte_et_fonctionnel' | 'non_disponible';
      httpStatus?: number;
      latencyMs?: number;
      detectedSignature?: string;
      message: string;
    }>('/api/builder-hub/probe', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  testAiProvider: (payload: {
    providerId: string;
    model?: string;
    baseUrl?: string;
    apiKey?: string;
    runLiveProbe?: boolean;
    customPrompt?: string;
  }) =>
    apiRequest<{
      ok: boolean;
      reachable: boolean;
      configured?: boolean;
      httpStatus?: number;
      errorCode?: string;
      testedModel?: string;
      modelOutputPreview?: string;
      verifiedModels?: string[];
      recommendedModel?: string | null;
      interactionsApiSupportedInSdk?: boolean;
      latencyMs?: number;
      message: string;
    }>('/api/builder-hub/test-ai-provider', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  importGithubRepo: (repoUrl: string) =>
    apiRequest<Record<string, unknown>>('/api/builder-hub/import-github', {
      method: 'POST',
      body: JSON.stringify({ repoUrl }),
    }),

  // Integration Center & Vault
  getVaultStatus: () =>
    apiRequest<{ ok: boolean; vaultStorageEnabled: boolean; legacyLocalVaultDetected: boolean; message: string }>(
      '/api/integration-center/vault-status'
    ),
  getProjectVaultStatus: (projectId: string, serviceIds: string[]) =>
    apiRequest<{
      ok: boolean;
      vault: { vaultStorageEnabled: boolean; message: string };
      metaByService: Record<string, Record<string, { maskedPreview: string; updatedAt: string }>>;
    }>('/api/integration-center/vault/status', {
      method: 'POST',
      body: JSON.stringify({ projectId, serviceIds }),
    }),
  saveVaultSecrets: (projectId: string, serviceId: string, secrets: Record<string, string>) =>
    apiRequest<{ ok: boolean; storedMeta: Record<string, { maskedPreview: string }>; message: string }>(
      '/api/integration-center/vault/save',
      {
        method: 'POST',
        body: JSON.stringify({ projectId, serviceId, secrets }),
      }
    ),
  revokeVaultSecrets: (projectId: string, serviceId: string, fieldKeys?: string[]) =>
    apiRequest<{ ok: boolean; revokedCount: number; message: string }>(
      '/api/integration-center/vault/revoke',
      {
        method: 'POST',
        body: JSON.stringify({ projectId, serviceId, fieldKeys }),
      }
    ),
  verifyIntegration: (payload: {
    projectId: string;
    serviceId: string;
    nonSecretValues?: Record<string, string>;
    sessionSecrets?: Record<string, string>;
  }) =>
    apiRequest<{ ok: boolean; status: string; verified: boolean; message: string }>(
      '/api/integration-center/verify',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  // Deployment Center
  checkDeploymentUrl: (url: string) =>
    apiRequest<{
      ok: boolean;
      reachable: boolean;
      httpStatus?: number;
      latencyMs?: number;
      healthChecked?: boolean;
      healthOk?: boolean;
      message: string;
    }>('/api/deployment-center/check-url', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),

  // Universal Payment Engine
  getPaymentMatrix: () =>
    apiRequest<{
      ok: boolean;
      acquiringSolutions: Array<Record<string, unknown>>;
      paypalSupportedCount: number;
      paypalAdvancedCardCountries: string[];
    }>('/api/payments/matrix'),
  checkPaymentEligibility: (payload: Record<string, unknown>) =>
    apiRequest<{
      ok: boolean;
      eligibility: {
        merchantCountry: string;
        warnings: string[];
        recommendations: string[];
        paypalCardFieldsLikelyAvailable: boolean;
        matchingAcquirers: Array<Record<string, unknown>>;
      };
    }>('/api/payments/eligibility', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  createSandboxOrder: (payload: Record<string, unknown>) =>
    apiRequest<{ ok: boolean; order: Record<string, unknown> }>('/api/payments/sandbox/orders', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listSandboxOrders: () =>
    apiRequest<{ ok: boolean; orders: Array<Record<string, unknown>> }>('/api/payments/sandbox/orders'),
  transitionSandboxOrder: (orderId: string, payload: Record<string, unknown>) =>
    apiRequest<{ ok: boolean; order: Record<string, unknown> }>(
      `/api/payments/sandbox/orders/${encodeURIComponent(orderId)}/transition`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  verifyCryptoTx: (payload: {
    network: 'bitcoin' | 'ethereum' | 'tron' | 'polygon';
    txHash: string;
    expectedAddress?: string;
  }) =>
    apiRequest<{ ok: boolean; verified: boolean; confirmations: number; status: string; message: string }>(
      '/api/payments/crypto/verify',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  getWebhookBlueprint: (selectedAdapters: string[]) =>
    apiRequest<{ ok: boolean; envVars: string[]; envExampleContent: string; webhookHandlerTs: string }>(
      '/api/payments/webhook-blueprint',
      {
        method: 'POST',
        body: JSON.stringify({ selectedAdapters }),
      }
    ),
  testPaymentWebhook: (payload: {
    eventId: string;
    signature: string;
    testSecret: string;
    payload: Record<string, unknown>;
  }) =>
    apiRequest<{ ok: boolean; duplicate: boolean; message: string }>('/api/payments/webhook-test', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // AI Project Auditor & Repair
  getAuditorInventory: (payload: Record<string, unknown>, signal?: AbortSignal) =>
    apiRequest<{
      ok: boolean;
      items: Array<Record<string, unknown>>;
      publicSiteItems?: Array<Record<string, unknown>>;
      adminSpaceItems?: Array<Record<string, unknown>>;
      allItems?: Array<Record<string, unknown>>;
      generatedAt?: string;
    }>('/api/auditor/inventory', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
    }),
  analyzeAudit: (payload: Record<string, unknown>, signal?: AbortSignal) =>
    apiRequest<{
      ok: boolean;
      modelUsed?: string;
      useLocalDeterministic?: boolean;
      aiMeta?: AiExecutionMeta;
      report: Record<string, unknown>;
      generatedAt: string;
    }>('/api/auditor/analyze', {
      method: 'POST',
      body: JSON.stringify(enrichAiPayload(payload)),
      signal,
    }),
  generateAuditorRepair: (payload: Record<string, unknown>, signal?: AbortSignal) =>
    apiRequest<{
      ok: boolean;
      patchInstructions: string;
      aiMeta?: AiExecutionMeta;
      generatedAt: string;
    }>('/api/auditor/repair-prompt', {
      method: 'POST',
      body: JSON.stringify(enrichAiPayload(payload)),
      signal,
    }),
  verifyAuditUrl: (url: string) =>
    apiRequest<Record<string, unknown>>('/api/auditor/verify-url', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),

  // Centre Publicité et Croissance
  analyzeGrowthUrl: (url: string, signal?: AbortSignal) =>
    apiRequest<{ ok: boolean; report: GrowthUrlAuditReport }>('/api/growth/analyze-url', {
      method: 'POST',
      body: JSON.stringify({ url }),
      signal,
    }),
  generateGrowthStrategy: (payload: Record<string, unknown>, signal?: AbortSignal) =>
    apiRequest<{
      ok: boolean;
      strategy: Record<string, unknown>;
      aiMeta?: AiExecutionMeta;
      generatedAt: string;
    }>('/api/growth/generate-strategy', {
      method: 'POST',
      body: JSON.stringify(enrichAiPayload(payload)),
      signal,
    }),
  generateGrowthCampaigns: (payload: Record<string, unknown>, signal?: AbortSignal) =>
    apiRequest<{
      ok: boolean;
      campaignsPack: Record<string, unknown>;
      aiMeta?: AiExecutionMeta;
      generatedAt: string;
    }>('/api/growth/generate-campaigns', {
      method: 'POST',
      body: JSON.stringify(enrichAiPayload(payload)),
      signal,
    }),
};
