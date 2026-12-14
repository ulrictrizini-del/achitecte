export type AmbitionLevel = 'simple' | 'professionnel' | 'avance' | 'entreprise';
export type ProjectStatus = 'preparation' | 'cadre' | 'prompt_genere' | 'finalise' | 'archive';

export type InstanceAccessScope = 'localhost' | 'local_network' | 'public_https';
export type SyncState = 'synced' | 'pending' | 'error' | 'local_only';

export interface SyncStatusInfo {
  state: SyncState;
  lastSyncedAt: string | null;
  lastLocalSavedAt: string | null;
  pendingCount: number;
  errorMessage: string | null;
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
  status: 'non_configure' | 'informations_fournies' | 'connexion_testee' | 'connexion_echouee' | 'non_verifiable_automatiquement';
  lastVerifiedAt: string | null;
  lastMessage: string;
  vaultMaskedFields: Record<string, string>;
}

export interface IntegrationCenterOutput {
  environment: 'sandbox' | 'production';
  services: Record<string, IntegrationServiceConfig>;
  lastUpdatedAt: string | null;
}

export type PaymentMethodKind =
  | 'paypal'
  | 'bank_transfer'
  | 'crypto'
  | 'acquiring_card'
  | 'stripe'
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
  integrationMaturity: 'architecture_generee' | 'code_produit' | 'config_externe_requise' | 'sandbox_testee';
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
  paymentArchitecture: PaymentArchitectureOutput;
  auditor: AuditorOutputSummary;
}

export interface StudioProject {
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
  createdAt: string;
  updatedAt: string;
}
