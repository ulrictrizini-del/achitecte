import { auth } from '../firebase';

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const user = auth.currentUser;
  if (user) {
    const token = await user.getIdToken();
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function apiRequest<T>(path: string, options?: RequestInit): Promise<T> {
  const headers = await getAuthHeaders();
  const resp = await fetch(path, {
    ...options,
    headers: {
      ...headers,
      ...(options?.headers || {}),
    },
  });

  const data = (await resp.json().catch(() => ({}))) as T & { error?: string };
  if (!resp.ok) {
    throw new Error(data.error || `Erreur serveur HTTP ${resp.status}`);
  }
  return data;
}

export interface SessionInfo {
  ok: boolean;
  authorized: boolean;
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

export const studioApi = {
  health: () => apiRequest<{ ok: boolean; status: string; timestamp: string }>('/api/health'),
  checkSession: () => apiRequest<SessionInfo>('/api/auth/session'),
  discoverModels: () => apiRequest<ModelsDiscoveryResponse>('/api/ai/models'),

  analyzeWorkflow: (payload: Record<string, unknown>) =>
    apiRequest<Record<string, unknown>>('/api/ai/analyze-workflow', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  suggestFeatures: (payload: Record<string, unknown>) =>
    apiRequest<{ suggestions?: Array<{ featureId: string; name: string; priority: string; rationale: string }> }>(
      '/api/ai/suggest-features',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  generateArchitecture: (payload: Record<string, unknown>) =>
    apiRequest<Record<string, unknown>>('/api/ai/architecture-and-stack', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  generatePrompt: (payload: Record<string, unknown>) =>
    apiRequest<{ prompt: string; modelUsed?: string; mode: string; generatedAt: string }>('/api/ai/generate-prompt', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  analyzeExistingProject: (payload: Record<string, unknown>) =>
    apiRequest<Record<string, unknown>>('/api/ai/analyze-existing-project', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  generateUpdatePrompt: (payload: Record<string, unknown>) =>
    apiRequest<{ prompt: string; mode: string; generatedAt: string }>('/api/ai/generate-update-prompt', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  generateMarketing: (payload: Record<string, unknown>) =>
    apiRequest<Record<string, unknown>>('/api/ai/generate-marketing', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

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
  }) =>
    apiRequest<{
      ok: boolean;
      reachable: boolean;
      configured?: boolean;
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
    apiRequest<{ ok: boolean; revokedCount: number; message: string }>('/api/integration-center/vault/revoke', {
      method: 'POST',
      body: JSON.stringify({ projectId, serviceId, fieldKeys }),
    }),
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
  verifyCryptoTx: (payload: { network: 'bitcoin' | 'ethereum' | 'tron'; txHash: string; expectedAddress?: string }) =>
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
  analyzeAudit: (payload: Record<string, unknown>) =>
    apiRequest<{ ok: boolean; modelUsed?: string; report: Record<string, unknown>; generatedAt: string }>(
      '/api/auditor/analyze',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  generateAuditorRepair: (payload: Record<string, unknown>) =>
    apiRequest<{ ok: boolean; patchInstructions: string; generatedAt: string }>('/api/auditor/repair-prompt', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  verifyAuditUrl: (url: string) =>
    apiRequest<Record<string, unknown>>('/api/auditor/verify-url', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),
};
