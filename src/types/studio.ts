export type AmbitionLevel = 'simple' | 'professionnel' | 'avance' | 'entreprise';
export type ProjectStatus = 'preparation' | 'cadre' | 'prompt_genere' | 'finalise' | 'archive';
export type SyncState = 'synced' | 'pending' | 'pending_sync' | 'error' | 'local_only';

export type InstanceAccessScope = 'localhost' | 'local_network' | 'public_https';

export type AiExecutionMode = 'strict_imposed' | 'auto' | 'local';
export type PromptFormat = 'execution' | 'technical_spec';

export interface AiExecutionMeta {
  executionMode: AiExecutionMode;
  providerSelected: string;
  modelSelected: string;
  providerUsed: string;
  modelUsed: string;
  fallbackUsed: boolean;
  fallbackReason?: string;
  durationMs?: number;
}

export interface AiDiagnosticLogEntry {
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

export type StudioTaskStatus =
  | 'pending'
  | 'preparing'
  | 'in_progress'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface StudioTaskRecord {
  id: string;
  title: string;
  moduleId: StudioModuleId;
  projectId: string | null;
  projectName: string;
  status: StudioTaskStatus;
  progress: number;
  currentStep: string;
  startedAt: string;
  updatedAt: string;
  finishedAt: string | null;
  providerSelected: string;
  modelSelected: string;
  providerUsed?: string;
  modelUsed?: string;
  executionMode: AiExecutionMode;
  fallbackUsed: boolean;
  fallbackReason: string | null;
  errorMessage: string | null;
  resultSummary: string | null;
  resultCopyText: string | null;
}

export type StudioModuleId =
  | 'dashboard'
  | 'framing'
  | 'architecture'
  | 'prompts'
  | 'builder_hub'
  | 'integrations'
  | 'deployment'
  | 'auditor'
  | 'growth_center'
  | 'history'
  | 'payments';

export interface ContextTransferPayload {
  id?: string;
  sourceModule: StudioModuleId;
  sourceLabel?: string;
  targetModule: StudioModuleId;
  targetLabel?: string;
  projectId?: string;
  title: string;
  summary: string;
  previewText: string;
  transferType?:
    | 'prompt_execution'
    | 'architecture_brief'
    | 'audit_repair_plan'
    | 'integration_env'
    | 'growth_tracking_tasks'
    | 'deployment_checklist'
    | 'builder_pack';
  data: Record<string, unknown>;
  createdAt?: string;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  role: 'user' | 'architect' | 'admin';
  photoURL?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ActivityLogEntry {
  id: string;
  userId: string;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
  createdAt: string;
}

export interface CatalogItem {
  id: string;
  kind:
    | 'project_type'
    | 'assemblage'
    | 'feature'
    | 'tool'
    | 'architecture'
    | 'technology'
    | 'ai_provider'
    | 'builder_platform'
    | 'prompt_template'
    | 'generation_rule'
    | 'design_style'
    | 'guide_template'
    | 'marketing_template'
    | 'budget_template';
  title: string;
  category: string;
  description?: string;
  isActive: boolean;
  sortOrder: number;
  metadata: Record<string, unknown>;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ToolServiceItem {
  id: string;
  name: string;
  category:
    | 'frontend'
    | 'backend'
    | 'database'
    | 'auth'
    | 'storage'
    | 'hosting'
    | 'payments'
    | 'ai'
    | 'automation'
    | 'analytics'
    | 'styling'
    | 'fullstack';
  functionSummary: string;
  pricingTier: 'gratuit' | 'freemium' | 'payant' | 'open_source';
  hostingMode: 'cloud' | 'self_hosted' | 'hybrid';
  buildApproach: 'code' | 'low_code' | 'no_code';
  pros: string[];
  cons: string[];
  difficulty: 'Débutant' | 'Intermédiaire' | 'Avancé';
  estimatedCost: string;
  costEstimateUnverified?: boolean;
  geoAvailability: string;
  freeTierLimits: string;
  apiIntegration: string;
  compatibleWith: string[];
  officialUrl: string;
}

export interface BuilderHubOutput {
  targetBuilder: 'bolt_diy' | 'budibase' | 'appsmith' | 'ai_studio' | 'custom';
  boltVersionTarget: 'v0.0.7+' | 'v1.x';
  instanceUrl: string;
  instanceScope: InstanceAccessScope;
  lastProbeStatus: 'non_verifie' | 'a_configurer' | 'connecte_et_fonctionnel' | 'non_disponible';
  lastProbeMessage: string;
  lastProbedAt: string | null;
  selectedAiProvider: string;
  selectedAiModel: string;
  lastGithubRepoUrl: string;
  lastGithubSummary: {
    owner: string;
    repo: string;
    defaultBranch: string;
    detectedStack: string[];
    manifestFiles: string[];
  } | null;
  lastExportedAt: string | null;
}

export interface IntegrationServiceConfig {
  serviceId: string;
  enabled: boolean;
  nonSecretValues: Record<string, string>;
  status:
    | 'non_configure'
    | 'informations_fournies'
    | 'connexion_testee'
    | 'connexion_echouee'
    | 'non_verifiable_automatiquement';
  lastVerifiedAt: string | null;
  lastMessage: string;
  vaultMaskedFields: Record<string, string>;
}

export interface IntegrationCenterOutput {
  environment: 'sandbox' | 'production';
  services: Record<string, IntegrationServiceConfig>;
  lastUpdatedAt: string | null;
}

export interface DeploymentCenterOutput {
  targetPlatform: 'render' | 'vercel' | 'railway' | 'vps_docker' | 'firebase_hosting';
  productionUrl: string;
  lastCheckedAt: string | null;
  lastCheckReachable: boolean | null;
  lastCheckMessage: string;
  checklistCompleted: string[];
}

export type PaymentMethodKind =
  | 'paygate_to'
  | 'stripe'
  | 'mollie'
  | 'paypal'
  | 'bank_transfer'
  | 'crypto'
  | 'nowpayments_polygon'
  | 'paymegate'
  | 'oxapay'
  | 'plisio'
  | 'btcpay'
  | 'acquiring_card'
  | 'mobile_money';

export interface PaymentAdapterConfig {
  kind: PaymentMethodKind;
  enabled: boolean;
  environment: 'sandbox' | 'production';
  mode: string;
  currencies: string[];
  notes: string;
  settings: Record<string, string | boolean | number>;
}

export interface PaymentEligibilityCheck {
  merchantCountry: string;
  customerRegions: string[];
  businessCategory: string;
  currencies: string[];
  checkedAt: string | null;
  warnings: string[];
  recommendations: string[];
}

export interface PaymentArchitectureOutput {
  enabled: boolean;
  defaultCurrency: string;
  merchantCountry: string;
  customerScope: string;
  businessType: string;
  requireServerVerification: boolean;
  webhookIdempotencyEnabled: boolean;
  adapters: Record<PaymentMethodKind, PaymentAdapterConfig>;
  eligibility: PaymentEligibilityCheck;
  integrationMaturity:
    | 'architecture_generee'
    | 'code_produit'
    | 'config_externe_requise'
    | 'sandbox_testee';
}

export interface AuditFindingItem {
  id: string;
  status: 'fonctionnel' | 'incomplet' | 'defaillant' | 'absent' | 'inverifiable';
  severity: 'critique' | 'haute' | 'moyenne' | 'basse' | 'info';
  area: string;
  title: string;
  evidence: string;
  recommendation: string;
}

export type AuditDiagnosticStatus =
  | 'Fonctionnel'
  | 'Partiellement fonctionnel'
  | 'Défectueux'
  | 'Manquant'
  | 'À améliorer'
  | 'Non vérifiable';

export interface AuditInventoryItem {
  id: string;
  zone: 'public_site' | 'admin_space';
  name: string;
  itemType: 'page' | 'section' | 'bouton' | 'formulaire' | 'module' | 'integration' | 'api' | 'route';
  location: string;
  detectedStatus: AuditDiagnosticStatus;
  desiredBehavior: string;
}

export interface AuditDiagnosticRow {
  id: string;
  name: string;
  itemType: string;
  location: string;
  currentBehavior: string;
  desiredBehavior: string;
  status: AuditDiagnosticStatus;
  problem: string;
  cause: string;
  causeCertainty: 'confirmée' | 'probable' | 'non vérifiable';
  priority: 'Critique' | 'Haute' | 'Moyenne' | 'Basse';
  recommendedFix: string;
  dependencies: string[];
}

export interface AuditorRepairStep {
  id: string;
  title: string;
  targetArea: string;
  description: string;
  patchPreview: string;
  authorized: boolean;
  applied: boolean;
}

export interface AuditorSnapshot {
  versionId: string;
  createdAt: string;
  label: string;
  projectSnapshotJson: string;
}

export interface AuditorOutputSummary {
  lastAuditId: string | null;
  sourceMode: 'zip' | 'github' | 'url';
  sourceLabel: string;
  expectationsText: string;
  healthScore: number | null;
  lastAuditedAt: string | null;
  findingsCount: number;
  appliedRepairsCount: number;
  inventoryItems?: AuditInventoryItem[];
  diagnosticRows?: AuditDiagnosticRow[];
  lastPatchInstructions?: string;
}

export type GrowthOperatingMode = 'self' | 'client';
export type GrowthPlatformStatus =
  | 'non_configure'
  | 'manuel'
  | 'api_compatible'
  | 'connecte'
  | 'en_attente'
  | 'indisponible';

export interface GrowthPlatformConfig {
  platformId: string;
  label: string;
  enabled: boolean;
  status: GrowthPlatformStatus;
  accountId: string;
  pixelOrTagId: string;
  conversionApiEnabled: boolean;
  notes: string;
}

export interface GrowthBudgetScenario {
  id: 'prudent' | 'intermediaire' | 'ambitieux';
  label: string;
  monthlyBudget: number;
  currency: string;
  testSharePct: number;
  validationSharePct: number;
  optimizationSharePct: number;
  scalingSharePct: number;
  reserveSharePct: number;
  estimatedCpc: number;
  estimatedConversionRatePct: number;
  averageOrderValue: number;
  grossMarginPct: number;
  hypothesisDisclaimer: string;
}

export interface GrowthUrlAuditReport {
  url: string;
  checkedAt: string;
  reachable: boolean;
  httpStatus?: number;
  https: boolean;
  ttfbMs?: number;
  htmlSizeBytes?: number;
  technical: {
    pageTitle: string | null;
    metaDescription: string | null;
    canonicalUrl: string | null;
    hasViewportMeta: boolean;
    h1Count: number;
    hasJsonLd: boolean;
    robotsTxtPresent: boolean | null;
    sitemapXmlPresent: boolean | null;
    linksCount: number;
    imagesWithoutAltCount: number;
    missingLegalHints: string[];
  };
  tracking: {
    gtmDetected: boolean;
    ga4Detected: boolean;
    googleAdsDetected: boolean;
    metaPixelDetected: boolean;
    tiktokPixelDetected: boolean;
    microsoftUetDetected: boolean;
    linkedinInsightDetected: boolean;
    pinterestTagDetected: boolean;
    snapchatPixelDetected: boolean;
    consentModeV2Detected: boolean;
    deduplicationHint: string;
  };
  commercialFindings: string[];
  policyWarnings: string[];
  honestLimitation: string;
}

export interface GrowthCenterOutput {
  operatingMode: GrowthOperatingMode;
  clientProfile: {
    clientName: string;
    domain: string;
    managedPages: string;
    adAccountRef: string;
    offerSummary: string;
  };
  geography: {
    ownerCountry: string;
    targetCountries: string;
    targetRegionsOrCities: string;
    reachScope: 'local' | 'national' | 'international';
    currency: string;
    language: string;
    timezone: string;
  };
  auditSourceMode: 'project' | 'url';
  targetUrl: string;
  sectorPolicyFocus: string;
  lastUrlAudit: GrowthUrlAuditReport | null;
  platforms: Record<string, GrowthPlatformConfig>;
  scenarios: GrowthBudgetScenario[];
  strategySummary: {
    readinessOverview: string;
    technicalPriorities: string[];
    legalChecklist: string[];
    trackingPlan: string[];
    channelPlan: Array<{
      channel: string;
      role: string;
      priority: string;
      recommendedFormat: string;
    }>;
    generatedBy?: string;
    generatedAt?: string;
  } | null;
  campaignsPack: {
    campaigns: Array<{
      platform: string;
      objective: string;
      audienceAngle: string;
      headlines: string[];
      descriptions: string[];
      hooks: string[];
      ctas: string[];
      videoScript: string;
      utmTemplate: string;
      conversionEvent: string;
    }>;
    abTests: Array<{
      hypothesis: string;
      variantA: string;
      variantB: string;
      primaryMetric: string;
    }>;
    generatedBy?: string;
    generatedAt?: string;
  } | null;
  boostGuideMarkdown: string;
  lastUpdatedAt: string | null;
}

export interface FramingData {
  identity: {
    name: string;
    brandName: string;
    sector: string;
    summary: string;
    targetAudience: string;
    ambitionLevel: AmbitionLevel;
  };
  projectTypes: string[];
  selectedFeatures: string[];
  workflowDescription: string;
  technicalNeeds: {
    estimatedUsers: string;
    storageNeeds: string;
    authRequired: boolean;
    paymentsRequired: boolean;
    realtimeRequired: boolean;
    integrations: string[];
  };
  budget: {
    globalPreference:
      | 'gratuit_uniquement'
      | 'freemium'
      | 'moins_cher_possible'
      | 'equilibre'
      | 'professionnel'
      | 'open_source_uniquement';
    maxMonthlyBudget: number;
    currency: 'EUR' | 'USD';
  };
  marketing: {
    monthlyAdBudget: number;
    monetizationModel: string;
    geographicScope: string;
    primaryChannels: string[];
  };
  existingProject: {
    isExisting: boolean;
    repoOrUrl: string;
    currentStack: string;
    updateGoals: string;
    selectedStrategy:
      | 'modification_minimale'
      | 'amelioration_architecture'
      | 'fusion_intelligente'
      | 'reconstruction_partielle';
    uploadedDocuments?: Array<{ name: string; docType: string; textExtract: string }>;
  };
}

export interface WorkflowAnalysisResult {
  processes?: Array<{
    id: string;
    title: string;
    actor: string;
    trigger: string;
    steps: string[];
    outputs: string[];
  }>;
  missingFeaturesDetected?: Array<{
    featureName: string;
    reason: string;
    recommendedFeatureId?: string;
  }>;
  dataEntitiesDetected?: string[];
  integrationPoints?: string[];
  generatedBy?: string;
  generatedAt?: string;
}

export interface ArchitectureComposition {
  tier: string;
  label: string;
  description: string;
  architectureStyle?: string;
  estimatedMonthlyRange: string;
  initialEstimatedCost?: string;
  recurringEstimatedCost?: string;
  implementationDifficulty?: string;
  compatibilitySummary?: string;
  technicalDependencies?: string[];
  pros?: string[];
  cons?: string[];
  limits?: string[];
  alternatives?: string[];
  budgetWarnings: string[];
  componentRoles?: Array<{ component: string; tool: string; role: string }>;
  toolsByCategory?: Record<string, string>;
}

export interface ArchitectureOutput {
  recommendedPatternId?: string;
  recommendedPatternName?: string;
  rationale?: string;
  components?: Array<{ layer: string; responsibility: string; recommendedTool: string }>;
  databaseDesign?: {
    engine?: string;
    tables?: Array<{ name: string; fields: string[]; relations: string[] }>;
  };
  storageSolution?: string;
  hostingSolution?: string;
  securityMeasures?: string[];
  compositions?: ArchitectureComposition[];
  generatedBy?: string;
  generatedAt?: string;
}

export interface MarketingOutput {
  marketAnalysis?: string;
  targetAudienceProfile?: string;
  commercialPositioning?: string;
  valueProposition?: string;
  seoStrategy?: string;
  keywords?: {
    primary?: string[];
    secondary?: string[];
    longTail?: string[];
  };
  contentStrategy?: string;
  socialMediaStrategy?: string;
  advertisingStrategy?: string;
  campaignPlan?: string;
  conversionPages?: string[];
  retentionStrategy?: string;
  marketingAutomations?: string[];
  disclaimer?: string;
  generatedBy?: string;
  generatedAt?: string;
}

export interface ProjectOutputs {
  workflowAnalysis: WorkflowAnalysisResult | null;
  architecture: ArchitectureOutput | null;
  chosenTier: string | null;
  universalPrompt: string;
  existingAnalysis: Record<string, unknown> | null;
  updatePrompt: string;
  marketing: MarketingOutput | null;
  builderHub: BuilderHubOutput;
  integrationCenter: IntegrationCenterOutput;
  deploymentCenter: DeploymentCenterOutput;
  paymentArchitecture: PaymentArchitectureOutput;
  auditor: AuditorOutputSummary;
  growthCenter: GrowthCenterOutput;
}

export interface ProjectRecord {
  id: string;
  ownerId: string;
  name: string;
  brandName: string;
  status: ProjectStatus;
  ambitionLevel: AmbitionLevel;
  sector: string;
  targetAI: string;
  projectTypes: string[];
  promptsCount: number;
  framingData: FramingData;
  outputs: ProjectOutputs;
  syncState?: SyncState;
  createdAt: string;
  updatedAt: string;
}

export type StudioProject = ProjectRecord;

export interface SyncStatusInfo {
  state: 'synced' | 'pending' | 'error' | 'local_only';
  lastSyncedAt: string | null;
  lastLocalSavedAt: string | null;
  pendingCount: number;
  errorMessage: string | null;
}

export interface SyncConflictRecord {
  projectId: string;
  localProject: ProjectRecord;
  remoteProject: ProjectRecord;
  detectedAt: string;
}
