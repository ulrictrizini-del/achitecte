import type {
  AuditorOutputSummary,
  BuilderHubOutput,
  DeploymentCenterOutput,
  FramingData,
  GrowthBudgetScenario,
  GrowthCenterOutput,
  GrowthPlatformConfig,
  IntegrationCenterOutput,
  PaymentAdapterConfig,
  PaymentArchitectureOutput,
  PaymentMethodKind,
  ProjectOutputs,
  ProjectRecord,
} from '../types/studio';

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

export function createInitialDeploymentCenter(): DeploymentCenterOutput {
  return {
    targetPlatform: 'render',
    productionUrl: '',
    lastCheckedAt: null,
    lastCheckReachable: null,
    lastCheckMessage: '',
    checklistCompleted: [],
  };
}

export function createInitialPaymentArchitecture(): PaymentArchitectureOutput {
  const adapters: Record<PaymentMethodKind, PaymentAdapterConfig> = {
    paygate_to: {
      kind: 'paygate_to',
      enabled: false,
      environment: 'sandbox',
      mode: 'instant_payout_wallet_redirect',
      currencies: ['USD', 'EUR', 'CAD', 'GBP'],
      notes: 'PayGate.to — lien de checkout carte sans KYC marchand préalable, reversement USDC Polygon + callback IPN vérifié.',
      settings: {
        payoutNetwork: 'polygon_usdc',
        requireCallbackVerification: true,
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
    mollie: {
      kind: 'mollie',
      enabled: false,
      environment: 'sandbox',
      mode: 'mollie_payments_v2',
      currencies: ['EUR', 'GBP', 'CHF'],
      notes: 'Mollie Europe (Cartes, SEPA, Bancontact, iDEAL) — vérification serveur GET /v2/payments/{id} sur webhook.',
      settings: {
        serverFetchVerifyRequired: true,
        supportedLocalMethods: 'Cartes, SEPA, Bancontact, iDEAL',
      },
    },
    paypal: {
      kind: 'paypal',
      enabled: false,
      environment: 'sandbox',
      mode: 'orders_v2_checkout',
      currencies: ['EUR', 'USD', 'GBP'],
      notes: 'PayPal Orders v2 + capture serveur + signature webhook PAYPAL_WEBHOOK_ID.',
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
      notes: 'Virement bancaire SEPA/SWIFT — référence unique par commande, justificatif et validation serveur.',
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
      notes: 'Crypto Direct — vérification blockchain serveur obligatoire ; capture d’écran jamais suffisante.',
      settings: {
        architecture: 'direct_wallet',
        btcNetwork: 'bitcoin_mainnet',
        evmNetwork: 'ethereum_erc20',
        minConfirmations: 2,
        gatewayName: 'Direct On-Chain RPC / Explorer',
      },
    },
    nowpayments_polygon: {
      kind: 'nowpayments_polygon',
      enabled: false,
      environment: 'sandbox',
      mode: 'usdc_polygon_ipn',
      currencies: ['USDC', 'USDT', 'EUR', 'USD'],
      notes: 'NOWPayments USDC (Polygon / MATIC) — IPN signé x-nowpayments-sig (HMAC-SHA512) + faible frais réseau.',
      settings: {
        payCurrency: 'usdcpolygon',
        payoutCurrency: 'usdcpolygon',
        hmacAlgo: 'sha512',
      },
    },
    paymegate: {
      kind: 'paymegate',
      enabled: false,
      environment: 'sandbox',
      mode: 'hosted_gateway_webhook',
      currencies: ['USD', 'EUR', 'XOF', 'XAF'],
      notes: 'PayMeGate — passerelle de paiement hébergée avec callback serveur HMAC.',
      settings: {
        serverVerifyRequired: true,
      },
    },
    oxapay: {
      kind: 'oxapay',
      enabled: false,
      environment: 'sandbox',
      mode: 'merchant_api_hmac',
      currencies: ['USDT', 'USDC', 'BTC', 'TRX', 'ETH'],
      notes: 'OxaPay — paiements crypto multi-réseaux avec vérification HMAC-SHA512 du header hmac.',
      settings: {
        underPaidCover: 0,
        lifetimeMinutes: 60,
      },
    },
    plisio: {
      kind: 'plisio',
      enabled: false,
      environment: 'sandbox',
      mode: 'white_label_invoice',
      currencies: ['BTC', 'ETH', 'USDT', 'USDC', 'TRX'],
      notes: 'Plisio — factures crypto avec validation callback verify_hash HMAC-SHA1 côté serveur.',
      settings: {
        verifyHashRequired: true,
      },
    },
    btcpay: {
      kind: 'btcpay',
      enabled: false,
      environment: 'sandbox',
      mode: 'greenfield_self_hosted',
      currencies: ['BTC', 'LN-BTC', 'USDT'],
      notes: 'BTCPay Server — souverain, zéro commission intermédiaire, webhook BTCPay-Sig HMAC-SHA256.',
      settings: {
        selfHostedRecommended: true,
        lightningEnabled: true,
      },
    },
    acquiring_card: {
      kind: 'acquiring_card',
      enabled: false,
      environment: 'sandbox',
      mode: 'hosted_page_acquirer',
      currencies: ['EUR', 'USD'],
      notes: 'Banque acquéreuse (Payplug / Adyen / Monext) — page hébergée & 3DS, PCI SAQ-A.',
      settings: {
        architecture: 'bank_gateway',
        providerName: 'Banque acquéreuse / Payplug / Adyen / Monext',
        threeDSecureRequired: true,
        pciScope: 'SAQ-A (Hosted / Tokenized)',
        kycKybRequired: true,
      },
    },
    mobile_money: {
      kind: 'mobile_money',
      enabled: false,
      environment: 'sandbox',
      mode: 'paystack_fedapay_momo',
      currencies: ['XOF', 'XAF', 'NGN', 'GHS', 'KES', 'USD'],
      notes:
        'Mobile Money (MTN MoMo, Orange Money, Wave, Moov) via FedaPay, Paystack ou Flutterwave + webhooks HMAC.',
      settings: {
        gateway: 'fedapay_or_paystack',
        operators: 'MTN MoMo, Orange Money, Wave, Moov',
        webhookSignatureHeader: 'x-fedapay-signature / x-paystack-signature',
        serverVerifyRequired: true,
      },
    },
  };

  return {
    enabled: false,
    defaultCurrency: 'EUR',
    merchantCountry: 'FR',
    customerScope: 'Europe & International',
    businessType: 'ecommerce_services',
    requireServerVerification: true,
    webhookIdempotencyEnabled: true,
    adapters,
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
    inventoryItems: [],
    diagnosticRows: [],
    lastPatchInstructions: '',
  };
}

export const DEFAULT_GROWTH_PLATFORM_DEFS: Array<{ platformId: string; label: string }> = [
  { platformId: 'google_ads', label: 'Google Ads (Search / PMax)' },
  { platformId: 'youtube_ads', label: 'YouTube Ads (Vidéo / Discovery)' },
  { platformId: 'meta_facebook', label: 'Meta Ads — Facebook' },
  { platformId: 'meta_instagram', label: 'Meta Ads — Instagram' },
  { platformId: 'tiktok_ads', label: 'TikTok Ads' },
  { platformId: 'microsoft_ads', label: 'Microsoft / Bing Ads' },
  { platformId: 'linkedin_ads', label: 'LinkedIn Ads (B2B)' },
  { platformId: 'pinterest_ads', label: 'Pinterest Ads' },
  { platformId: 'snapchat_ads', label: 'Snapchat Ads' },
  { platformId: 'x_ads', label: 'X (Twitter) Ads' },
  { platformId: 'reddit_ads', label: 'Reddit Ads' },
  { platformId: 'amazon_ads', label: 'Amazon Ads (E-commerce)' },
  { platformId: 'programmatic', label: 'Programmatique / Native / DSP' },
];

export function createDefaultGrowthPlatforms(): Record<string, GrowthPlatformConfig> {
  const out: Record<string, GrowthPlatformConfig> = {};
  for (const item of DEFAULT_GROWTH_PLATFORM_DEFS) {
    out[item.platformId] = {
      platformId: item.platformId,
      label: item.label,
      enabled: item.platformId === 'google_ads' || item.platformId === 'meta_facebook',
      status: 'non_configure',
      accountId: '',
      pixelOrTagId: '',
      conversionApiEnabled: false,
      notes: '',
    };
  }
  return out;
}

export function createDefaultGrowthScenarios(currency = 'EUR', baseBudget = 300): GrowthBudgetScenario[] {
  const safeBase = Number.isFinite(baseBudget) && baseBudget > 0 ? baseBudget : 300;
  return [
    {
      id: 'prudent',
      label: 'Scénario Prudent (Apprentissage & Validation)',
      monthlyBudget: Math.max(100, Math.round(safeBase * 0.6)),
      currency,
      testSharePct: 40,
      validationSharePct: 30,
      optimizationSharePct: 15,
      scalingSharePct: 5,
      reserveSharePct: 10,
      estimatedCpc: 0.9,
      estimatedConversionRatePct: 1.5,
      averageOrderValue: 65,
      grossMarginPct: 60,
      hypothesisDisclaimer: 'Hypothèses conservatrices indicatives à valider après 14 jours de diffusion réelle.',
    },
    {
      id: 'intermediaire',
      label: 'Scénario Intermédiaire (Équilibre Acquisition)',
      monthlyBudget: Math.max(250, Math.round(safeBase)),
      currency,
      testSharePct: 25,
      validationSharePct: 25,
      optimizationSharePct: 25,
      scalingSharePct: 15,
      reserveSharePct: 10,
      estimatedCpc: 0.75,
      estimatedConversionRatePct: 2.2,
      averageOrderValue: 75,
      grossMarginPct: 62,
      hypothesisDisclaimer: 'Scénario cible sous réserve de qualité du tunnel de conversion et du suivi CAPI.',
    },
    {
      id: 'ambitieux',
      label: 'Scénario Ambitieux (Croissance & Retargeting)',
      monthlyBudget: Math.max(600, Math.round(safeBase * 2.2)),
      currency,
      testSharePct: 15,
      validationSharePct: 20,
      optimizationSharePct: 25,
      scalingSharePct: 30,
      reserveSharePct: 10,
      estimatedCpc: 0.68,
      estimatedConversionRatePct: 2.8,
      averageOrderValue: 85,
      grossMarginPct: 65,
      hypothesisDisclaimer: 'Projection haute conditionnée à un taux de conversion stabilisé et au contrôle de saturation.',
    },
  ];
}

export function createInitialGrowthCenter(): GrowthCenterOutput {
  return {
    operatingMode: 'self',
    clientProfile: {
      clientName: '',
      domain: '',
      managedPages: '',
      adAccountRef: '',
      offerSummary: '',
    },
    geography: {
      ownerCountry: 'France',
      targetCountries: 'France, Belgique, Suisse',
      targetRegionsOrCities: '',
      reachScope: 'national',
      currency: 'EUR',
      language: 'fr-FR',
      timezone: 'Europe/Paris',
    },
    auditSourceMode: 'project',
    targetUrl: '',
    sectorPolicyFocus: 'general',
    lastUrlAudit: null,
    platforms: createDefaultGrowthPlatforms(),
    scenarios: createDefaultGrowthScenarios('EUR', 300),
    strategySummary: null,
    campaignsPack: null,
    boostGuideMarkdown: '',
    lastUpdatedAt: null,
  };
}

export function createInitialOutputs(partial?: Partial<ProjectOutputs> | null): ProjectOutputs {
  const baseBuilder = createInitialBuilderHub();
  const baseIntegration = createInitialIntegrationCenter();
  const baseDeployment = createInitialDeploymentCenter();
  const basePayment = createInitialPaymentArchitecture();
  const baseAuditor = createInitialAuditorSummary();
  const baseGrowth = createInitialGrowthCenter();

  const mergedAdapters = { ...basePayment.adapters };
  const partialAdapters = partial?.paymentArchitecture?.adapters;
  if (partialAdapters && typeof partialAdapters === 'object') {
    for (const key of Object.keys(basePayment.adapters) as PaymentMethodKind[]) {
      if (partialAdapters[key]) {
        mergedAdapters[key] = {
          ...basePayment.adapters[key],
          ...partialAdapters[key],
        };
      }
    }
  }

  const mergedGrowthPlatforms = { ...baseGrowth.platforms };
  if (partial?.growthCenter?.platforms && typeof partial.growthCenter.platforms === 'object') {
    for (const [k, v] of Object.entries(partial.growthCenter.platforms)) {
      if (v && typeof v === 'object') {
        mergedGrowthPlatforms[k] = {
          ...(mergedGrowthPlatforms[k] || {
            platformId: k,
            label: v.label || k,
            enabled: false,
            status: 'non_configure',
            accountId: '',
            pixelOrTagId: '',
            conversionApiEnabled: false,
            notes: '',
          }),
          ...v,
        };
      }
    }
  }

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
        Object.entries(partial?.integrationCenter?.services || {}).filter(([, v]) =>
          Boolean(v && typeof v === 'object')
        )
      ),
    },
    deploymentCenter: {
      ...baseDeployment,
      ...(partial?.deploymentCenter || {}),
      checklistCompleted: Array.isArray(partial?.deploymentCenter?.checklistCompleted)
        ? partial.deploymentCenter.checklistCompleted.filter((x): x is string => typeof x === 'string')
        : [],
    },
    paymentArchitecture: {
      ...basePayment,
      ...(partial?.paymentArchitecture || {}),
      adapters: mergedAdapters,
      eligibility: {
        ...basePayment.eligibility,
        ...(partial?.paymentArchitecture?.eligibility || {}),
      },
    },
    auditor: {
      ...baseAuditor,
      ...(partial?.auditor || {}),
      inventoryItems: Array.isArray(partial?.auditor?.inventoryItems)
        ? partial.auditor.inventoryItems
        : [],
      diagnosticRows: Array.isArray(partial?.auditor?.diagnosticRows)
        ? partial.auditor.diagnosticRows
        : [],
      lastPatchInstructions:
        typeof partial?.auditor?.lastPatchInstructions === 'string'
          ? partial.auditor.lastPatchInstructions
          : '',
    },
    growthCenter: {
      ...baseGrowth,
      ...(partial?.growthCenter || {}),
      clientProfile: {
        ...baseGrowth.clientProfile,
        ...(partial?.growthCenter?.clientProfile || {}),
      },
      geography: {
        ...baseGrowth.geography,
        ...(partial?.growthCenter?.geography || {}),
      },
      platforms: mergedGrowthPlatforms,
      scenarios:
        Array.isArray(partial?.growthCenter?.scenarios) && partial.growthCenter.scenarios.length > 0
          ? partial.growthCenter.scenarios
          : baseGrowth.scenarios,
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
    projectTypes: Array.isArray(raw?.projectTypes)
      ? raw.projectTypes.filter((x): x is string => typeof x === 'string')
      : ['saas_b2b'],
    selectedFeatures: Array.isArray(raw?.selectedFeatures)
      ? raw.selectedFeatures.filter((x): x is string => typeof x === 'string')
      : [],
    workflowDescription: typeof raw?.workflowDescription === 'string' ? raw.workflowDescription : '',
    technicalNeeds: {
      estimatedUsers: raw?.technicalNeeds?.estimatedUsers || '100 - 1 000 utilisateurs/mois',
      storageNeeds:
        raw?.technicalNeeds?.storageNeeds || 'Documents JSON et pièces jointes légères (< 5 Go)',
      authRequired: raw?.technicalNeeds?.authRequired ?? true,
      paymentsRequired: raw?.technicalNeeds?.paymentsRequired ?? false,
      realtimeRequired: raw?.technicalNeeds?.realtimeRequired ?? false,
      integrations: Array.isArray(raw?.technicalNeeds?.integrations)
        ? raw.technicalNeeds.integrations.filter((x): x is string => typeof x === 'string')
        : ['Firebase', 'Gemini API'],
    },
    budget: {
      globalPreference: raw?.budget?.globalPreference || 'freemium',
      maxMonthlyBudget:
        typeof raw?.budget?.maxMonthlyBudget === 'number' && Number.isFinite(raw.budget.maxMonthlyBudget)
          ? raw.budget.maxMonthlyBudget
          : 0,
      currency: raw?.budget?.currency || 'EUR',
    },
    marketing: {
      monthlyAdBudget:
        typeof raw?.marketing?.monthlyAdBudget === 'number' && Number.isFinite(raw.marketing.monthlyAdBudget)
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
      uploadedDocuments: Array.isArray(raw?.existingProject?.uploadedDocuments)
        ? raw.existingProject.uploadedDocuments
            .filter((d) => Boolean(d && typeof d.name === 'string'))
            .map((d) => ({
              name: String(d.name),
              docType: String(d.docType || 'markdown'),
              textExtract: String(d.textExtract || ''),
            }))
        : [],
    },
  };
}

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
  raw: Partial<ProjectRecord> & { id: string },
  fallbackOwnerId = 'local_owner'
): ProjectRecord {
  const now = new Date().toISOString();
  const safeId = sanitizeFirestoreDocId(raw.id);
  const framingData = normalizeFramingData(raw.framingData);
  const outputs = createInitialOutputs(raw.outputs);

  const normalized: ProjectRecord = {
    id: safeId,
    ownerId:
      typeof raw.ownerId === 'string' && raw.ownerId.trim() ? raw.ownerId.trim() : fallbackOwnerId,
    name: (raw.name || framingData.identity.name || 'Nouveau Projet Numérique').slice(0, 200),
    brandName: (raw.brandName ?? framingData.identity.brandName ?? '').slice(0, 200),
    status: raw.status || 'preparation',
    ambitionLevel: raw.ambitionLevel || framingData.identity.ambitionLevel || 'professionnel',
    sector: (raw.sector ?? framingData.identity.sector ?? '').slice(0, 160),
    targetAI: (raw.targetAI || 'Google AI Studio').slice(0, 80),
    projectTypes: Array.isArray(raw.projectTypes)
      ? raw.projectTypes.slice(0, 30)
      : framingData.projectTypes.slice(0, 30),
    promptsCount:
      typeof raw.promptsCount === 'number' && Number.isInteger(raw.promptsCount) && raw.promptsCount >= 0
        ? raw.promptsCount
        : 0,
    framingData,
    outputs,
    syncState: raw.syncState || 'local_only',
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : now,
  };

  return normalizeForFirestore(normalized);
}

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
