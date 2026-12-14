import type {
  AuditorOutputSummary,
  BuilderHubOutput,
  FramingData,
  IntegrationCenterOutput,
  PaymentArchitectureOutput,
  ProjectOutputs,
  StudioProject,
} from '../types';

export function createInitialBuilderHub(): BuilderHubOutput {
  return {
    targetBuilder: 'bolt_diy',
    boltVersionTarget: 'v1.x',
    instanceUrl: '',
    instanceScope: 'localhost',
    lastProbeStatus: 'non_verifie',
    lastProbeMessage: '',
    lastProbedAt: null,
    selectedAiProvider: 'google_gemini',
    selectedAiModel: 'gemini-3.5-flash-lite',
    lastGithubRepoUrl: '',
    lastGithubSummary: null,
    lastExportedAt: null,
  };
}

export function createInitialIntegrationCenter(): IntegrationCenterOutput {
  return {
    environment: 'sandbox',
    services: {},
    lastUpdatedAt: null,
  };
}

export function createInitialPaymentArchitecture(): PaymentArchitectureOutput {
  return {
    enabled: false,
    defaultCurrency: 'EUR',
    merchantCountry: 'FR',
    customerScope: 'Europe & International',
    businessType: 'ecommerce_services',
    requireServerVerification: true,
    webhookIdempotencyEnabled: true,
    adapters: {
      paypal: {
        kind: 'paypal',
        enabled: false,
        environment: 'sandbox',
        mode: 'orders_v2_checkout',
        currencies: ['EUR', 'USD'],
        notes: 'PayPal Orders v2 + capture serveur + webhooks vérifiés.',
        settings: {
          enableCardFields: true,
          webhookVerified: false,
        },
      },
      bank_transfer: {
        kind: 'bank_transfer',
        enabled: false,
        environment: 'sandbox',
        mode: 'sepa_swift_reference',
        currencies: ['EUR', 'USD'],
        notes: 'Référence unique par commande, justificatif et validation manuelle ou API bancaire.',
        settings: {
          ibanPlaceholder: '',
          bicPlaceholder: '',
          beneficiaryName: '',
          allowPartialPayments: true,
          autoOpenBankingHook: false,
        },
      },
      crypto: {
        kind: 'crypto',
        enabled: false,
        environment: 'sandbox',
        mode: 'direct_merchant_wallet',
        currencies: ['BTC', 'ETH', 'USDT', 'USDC'],
        notes: 'Vérification blockchain serveur obligatoire ; capture d’écran jamais suffisante.',
        settings: {
          architecture: 'direct_wallet',
          btcNetwork: 'bitcoin_mainnet',
          evmNetwork: 'ethereum_erc20',
          minConfirmations: 2,
          gatewayName: 'BTCPay Server / Direct RPC',
        },
      },
      acquiring_card: {
        kind: 'acquiring_card',
        enabled: false,
        environment: 'sandbox',
        mode: 'hosted_page_acquirer',
        currencies: ['EUR', 'USD'],
        notes: 'Contrat banque acquéreuse ou passerelle bancaire sans Stripe/Mollie ; tokenisation & 3DS.',
        settings: {
          architecture: 'bank_gateway',
          providerName: 'Banque acquéreuse / Payplug / Adyen / Monext',
          threeDSecureRequired: true,
          pciScope: 'SAQ-A (Hosted / Tokenized)',
          kycKybRequired: true,
        },
      },
      stripe: {
        kind: 'stripe',
        enabled: false,
        environment: 'sandbox',
        mode: 'checkout_and_payment_intents',
        currencies: ['EUR', 'USD', 'GBP', 'CAD'],
        notes: 'Stripe Checkout / PaymentIntents + webhooks HMAC signés (STRIPE_WEBHOOK_SECRET).',
        settings: {
          captureMethod: 'automatic',
          threeDSecureAutomatic: true,
          webhookIdempotency: true,
          pciScope: 'SAQ-A (Stripe Elements / Checkout)',
        },
      },
      mobile_money: {
        kind: 'mobile_money',
        enabled: false,
        environment: 'sandbox',
        mode: 'paystack_fedapay_momo',
        currencies: ['XOF', 'XAF', 'NGN', 'GHS', 'KES', 'USD'],
        notes: 'Mobile Money (MTN MoMo, Orange Money, Wave, Moov) via FedaPay, Paystack ou Flutterwave + webhooks HMAC.',
        settings: {
          gateway: 'fedapay_or_paystack',
          operators: 'MTN MoMo, Orange Money, Wave, Moov',
          webhookSignatureHeader: 'x-fedapay-signature / x-paystack-signature',
          serverVerifyRequired: true,
        },
      },
    },
    eligibility: {
      merchantCountry: 'FR',
      customerRegions: ['EU', 'International'],
      businessCategory: 'digital_or_commerce',
      currencies: ['EUR', 'USD'],
      checkedAt: null,
      warnings: [],
      recommendations: [],
    },
    integrationMaturity: 'architecture_generee',
  };
}

export function createInitialAuditorSummary(): AuditorOutputSummary {
  return {
    lastAuditId: null,
    sourceMode: 'zip',
    sourceLabel: '',
    expectationsText: '',
    healthScore: null,
    lastAuditedAt: null,
    findingsCount: 0,
    appliedRepairsCount: 0,
  };
}

export function createInitialOutputs(partial?: Partial<ProjectOutputs> | null): ProjectOutputs {
  const baseBuilder = createInitialBuilderHub();
  const baseIntegration = createInitialIntegrationCenter();
  const basePayment = createInitialPaymentArchitecture();
  const baseAuditor = createInitialAuditorSummary();

  return {
    workflowAnalysis: partial?.workflowAnalysis ?? null,
    architecture: partial?.architecture ?? null,
    chosenTier: partial?.chosenTier ?? null,
    universalPrompt: typeof partial?.universalPrompt === 'string' ? partial.universalPrompt : '',
    existingAnalysis: partial?.existingAnalysis ?? null,
    updatePrompt: typeof partial?.updatePrompt === 'string' ? partial.updatePrompt : '',
    marketing: partial?.marketing ?? null,
    builderHub: {
      ...baseBuilder,
      ...(partial?.builderHub || {}),
    },
    integrationCenter: {
      ...baseIntegration,
      ...(partial?.integrationCenter || {}),
      services: Object.fromEntries(
        Object.entries(partial?.integrationCenter?.services || {}).filter(([, v]) => Boolean(v && typeof v === 'object'))
      ),
    },
    paymentArchitecture: {
      ...basePayment,
      ...(partial?.paymentArchitecture || {}),
      adapters: {
        paypal: {
          ...basePayment.adapters.paypal,
          ...(partial?.paymentArchitecture?.adapters?.paypal || {}),
        },
        bank_transfer: {
          ...basePayment.adapters.bank_transfer,
          ...(partial?.paymentArchitecture?.adapters?.bank_transfer || {}),
        },
        crypto: {
          ...basePayment.adapters.crypto,
          ...(partial?.paymentArchitecture?.adapters?.crypto || {}),
        },
        acquiring_card: {
          ...basePayment.adapters.acquiring_card,
          ...(partial?.paymentArchitecture?.adapters?.acquiring_card || {}),
        },
        stripe: {
          ...basePayment.adapters.stripe,
          ...(partial?.paymentArchitecture?.adapters?.stripe || {}),
        },
        mobile_money: {
          ...basePayment.adapters.mobile_money,
          ...(partial?.paymentArchitecture?.adapters?.mobile_money || {}),
        },
      },
      eligibility: {
        ...basePayment.eligibility,
        ...(partial?.paymentArchitecture?.eligibility || {}),
      },
    },
    auditor: {
      ...baseAuditor,
      ...(partial?.auditor || {}),
    },
  };
}

export function normalizeFramingData(raw?: Partial<FramingData> | null): FramingData {
  return {
    identity: {
      name: raw?.identity?.name || 'Nouveau Projet Numérique',
      brandName: raw?.identity?.brandName || '',
      sector: raw?.identity?.sector || 'SaaS / Productivité',
      summary: raw?.identity?.summary || '',
      targetAudience: raw?.identity?.targetAudience || 'PME, indépendants et équipes produit',
      ambitionLevel: raw?.identity?.ambitionLevel || 'professionnel',
    },
    projectTypes: Array.isArray(raw?.projectTypes) ? raw.projectTypes.filter((x): x is string => typeof x === 'string') : ['saas_b2b'],
    selectedFeatures: Array.isArray(raw?.selectedFeatures) ? raw.selectedFeatures.filter((x): x is string => typeof x === 'string') : [],
    workflowDescription: typeof raw?.workflowDescription === 'string' ? raw.workflowDescription : '',
    technicalNeeds: {
      estimatedUsers: raw?.technicalNeeds?.estimatedUsers || '100 - 1 000 utilisateurs/mois',
      storageNeeds: raw?.technicalNeeds?.storageNeeds || 'Documents JSON et pièces jointes légères (< 5 Go)',
      authRequired: raw?.technicalNeeds?.authRequired ?? true,
      paymentsRequired: raw?.technicalNeeds?.paymentsRequired ?? false,
      realtimeRequired: raw?.technicalNeeds?.realtimeRequired ?? false,
      integrations: Array.isArray(raw?.technicalNeeds?.integrations)
        ? raw.technicalNeeds.integrations.filter((x): x is string => typeof x === 'string')
        : ['Firebase', 'Gemini API'],
    },
    budget: {
      globalPreference: raw?.budget?.globalPreference || 'freemium',
      maxMonthlyBudget: typeof raw?.budget?.maxMonthlyBudget === 'number' && Number.isFinite(raw.budget.maxMonthlyBudget)
        ? raw.budget.maxMonthlyBudget
        : 0,
      currency: raw?.budget?.currency || 'EUR',
    },
    marketing: {
      monthlyAdBudget: typeof raw?.marketing?.monthlyAdBudget === 'number' && Number.isFinite(raw.marketing.monthlyAdBudget)
        ? raw.marketing.monthlyAdBudget
        : 0,
      monetizationModel: raw?.marketing?.monetizationModel || 'Freemium + Abonnement mensuel',
      geographicScope: raw?.marketing?.geographicScope || 'Francophonie / Europe',
      primaryChannels: Array.isArray(raw?.marketing?.primaryChannels)
        ? raw.marketing.primaryChannels.filter((x): x is string => typeof x === 'string')
        : ['SEO organique'],
    },
    existingProject: {
      isExisting: Boolean(raw?.existingProject?.isExisting),
      repoOrUrl: raw?.existingProject?.repoOrUrl || '',
      currentStack: raw?.existingProject?.currentStack || '',
      updateGoals: raw?.existingProject?.updateGoals || '',
      selectedStrategy: raw?.existingProject?.selectedStrategy || 'fusion_intelligente',
    },
  };
}

/**
 * Normalisation récursive stricte pour Firestore :
 * - Supprime toute propriété dont la valeur est `undefined` (sans jamais écraser les autres valeurs).
 * - Filtre les trous `undefined` dans les tableaux et normalise chaque élément récursivement.
 * - Convertit `NaN` / `Infinity` en `null`.
 * - Convertit les objets `Date` en chaîne ISO.
 * - Préserve les FieldValue Firestore (ex. serverTimestamp()) via détection de propriété interne `_methodName`.
 */
export function normalizeForFirestore<T>(value: T, depth = 0): T {
  if (depth > 24) {
    return null as unknown as T;
  }

  if (value === undefined) {
    return undefined as unknown as T;
  }

  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return value;
  }

  if (typeof value === 'number') {
    return (Number.isFinite(value) ? value : null) as unknown as T;
  }

  if (typeof value === 'bigint') {
    return Number(value) as unknown as T;
  }

  if (typeof value === 'function' || typeof value === 'symbol') {
    return undefined as unknown as T;
  }

  if (value instanceof Date) {
    return value.toISOString() as unknown as T;
  }

  // Préserver les sentinelles Firestore (serverTimestamp, increment, deleteField...)
  if (
    typeof value === 'object' &&
    value !== null &&
    ('_methodName' in value || 'isEqual' in value) &&
    Object.prototype.toString.call(value) === '[object Object]' &&
    typeof (value as { _methodName?: unknown })._methodName === 'string'
  ) {
    return value;
  }

  if (Array.isArray(value)) {
    const cleanedArray: unknown[] = [];
    for (const item of value) {
      if (item === undefined) continue;
      const normalizedItem = normalizeForFirestore(item, depth + 1);
      if (normalizedItem !== undefined) {
        cleanedArray.push(normalizedItem);
      }
    }
    return cleanedArray as unknown as T;
  }

  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (val === undefined) continue;
      const normalizedVal = normalizeForFirestore(val, depth + 1);
      if (normalizedVal !== undefined) {
        out[key] = normalizedVal;
      }
    }
    return out as unknown as T;
  }

  return value;
}

export function sanitizeFirestoreDocId(rawId: string): string {
  const cleaned = rawId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned || `proj_${Date.now()}`;
}

export function normalizeProjectRecord(
  raw: Partial<StudioProject> & { id: string },
  fallbackOwnerId = 'local_owner'
): StudioProject {
  const now = new Date().toISOString();
  const safeId = sanitizeFirestoreDocId(raw.id);
  const framingData = normalizeFramingData(raw.framingData);
  const outputs = createInitialOutputs(raw.outputs);

  const normalized: StudioProject = {
    id: safeId,
    ownerId: typeof raw.ownerId === 'string' && raw.ownerId.trim() ? raw.ownerId.trim() : fallbackOwnerId,
    name: (raw.name || framingData.identity.name || 'Nouveau Projet Numérique').slice(0, 200),
    brandName: (raw.brandName ?? framingData.identity.brandName ?? '').slice(0, 200),
    status: raw.status || 'preparation',
    ambitionLevel: raw.ambitionLevel || framingData.identity.ambitionLevel || 'professionnel',
    sector: (raw.sector ?? framingData.identity.sector ?? '').slice(0, 160),
    targetAI: (raw.targetAI || 'Google AI Studio').slice(0, 80),
    projectTypes: Array.isArray(raw.projectTypes) ? raw.projectTypes.slice(0, 30) : framingData.projectTypes.slice(0, 30),
    promptsCount: typeof raw.promptsCount === 'number' && Number.isInteger(raw.promptsCount) && raw.promptsCount >= 0
      ? raw.promptsCount
      : 0,
    framingData,
    outputs,
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : now,
  };

  return normalizeForFirestore(normalized);
}

/**
 * Vérifie qu'un objet ne contient aucune valeur `undefined` imbriquée (utilisé en validation & tests).
 */
export function findUndefinedPaths(value: unknown, prefix = ''): string[] {
  const paths: string[] = [];
  if (value === undefined) {
    paths.push(prefix || '<root>');
    return paths;
  }
  if (value === null || typeof value !== 'object') {
    return paths;
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) => {
      paths.push(...findUndefinedPaths(item, `${prefix}[${idx}]`));
    });
    return paths;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const nextPath = prefix ? `${prefix}.${k}` : k;
    paths.push(...findUndefinedPaths(v, nextPath));
  }
  return paths;
}
