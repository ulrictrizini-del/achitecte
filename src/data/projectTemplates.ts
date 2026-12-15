import type { ProjectRecord } from '../types/studio';
import {
  createInitialOutputs,
  normalizeFramingData,
  normalizeProjectRecord,
} from '../utils/firestoreNormalizer';

export interface ProjectTemplate {
  id: string;
  title: string;
  badge: string;
  description: string;
  monthlyCostLabel: string;
  sector: string;
  targetAI: string;
  projectTypes: string[];
  selectedFeatures: string[];
  authRequired: boolean;
  paymentsRequired: boolean;
  realtimeRequired: boolean;
  workflowDescription: string;
  monetizationModel: string;
  defaultTargetPlatform: 'render' | 'vercel' | 'firebase_hosting';
}

export const FREE_PROJECT_TEMPLATES: ProjectTemplate[] = [
  {
    id: 'tpl_saas_freemium',
    title: 'SaaS B2B Freemium 0€',
    badge: 'Le plus populaire',
    description:
      'Application web avec authentification Google, espace client, tableau de bord et quota gratuit sans carte bancaire.',
    monthlyCostLabel: '0 €/mois (Firebase Spark + Render/Vercel)',
    sector: 'SaaS / Productivité',
    targetAI: 'Google AI Studio',
    projectTypes: ['saas_b2b', 'app_web_metier'],
    selectedFeatures: ['auth_oauth', 'dashboard_kpi', 'offline_sync', 'export_pdf_docx'],
    authRequired: true,
    paymentsRequired: false,
    realtimeRequired: false,
    workflowDescription:
      '1. L’utilisateur se connecte en 1 clic.\n2. Il crée et édite ses dossiers métier avec sauvegarde instantanée hors ligne.\n3. Il exporte ses livrables en PDF/DOCX ou synchronise avec le cloud.',
    monetizationModel: 'Freemium avec palier Pro mensuel',
    defaultTargetPlatform: 'render',
  },
  {
    id: 'tpl_vitrine_statique',
    title: 'Site Vitrine & SEO Rapide',
    badge: 'Zéro serveur',
    description:
      'Site vitrine ultra-rapide, formulaire de contact sans serveur et référencement naturel optimisé.',
    monthlyCostLabel: '0 €/mois à vie (Cloudflare Pages / Vercel)',
    sector: 'Services & Agence',
    targetAI: 'Bolt.diy',
    projectTypes: ['site_vitrine', 'landing_page'],
    selectedFeatures: ['seo_meta', 'contact_form', 'analytics_privacy'],
    authRequired: false,
    paymentsRequired: false,
    realtimeRequired: false,
    workflowDescription:
      '1. Le visiteur découvre l’offre et les réalisations.\n2. Il soumet une demande de devis qualifiée via le formulaire.\n3. Notification immédiate par e-mail sans base de données complexe.',
    monetizationModel: 'Génération de leads & devis',
    defaultTargetPlatform: 'vercel',
  },
  {
    id: 'tpl_ecommerce_global',
    title: 'Boutique Multi-Paiements EU / Afrique',
    badge: 'Multi-devises',
    description:
      'Catalogue produits/services avec PayPal, Stripe, Mobile Money (FedaPay/Paystack), virement SEPA et webhooks sécurisés.',
    monthlyCostLabel: '0 € fixe (commissions par transaction)',
    sector: 'E-commerce & Services Numériques',
    targetAI: 'Google AI Studio',
    projectTypes: ['ecommerce', 'marketplace'],
    selectedFeatures: ['auth_oauth', 'payments_multi', 'webhooks_hmac', 'admin_panel'],
    authRequired: true,
    paymentsRequired: true,
    realtimeRequired: false,
    workflowDescription:
      '1. Le client sélectionne un produit ou service.\n2. Il paie via Stripe, PayPal, Mobile Money ou virement avec référence unique.\n3. Le serveur vérifie la signature HMAC du webhook et débloque la commande sans doublon.',
    monetizationModel: 'Vente directe & paiements multi-passerelles',
    defaultTargetPlatform: 'render',
  },
  {
    id: 'tpl_pwa_offline',
    title: 'Outil Terrain Offline-First (PWA)',
    badge: 'Installable Mobile',
    description:
      'Application installable sur Android/Desktop fonctionnant sans Internet grâce à IndexedDB avec resynchronisation différée.',
    monthlyCostLabel: '0 €/mois (Firebase Hosting + Spark)',
    sector: 'Logistique / Terrain / Artisanat',
    targetAI: 'Google AI Studio',
    projectTypes: ['app_web_metier', 'pwa_mobile'],
    selectedFeatures: ['offline_sync', 'pwa_install', 'export_pdf_docx', 'audit_logs'],
    authRequired: true,
    paymentsRequired: false,
    realtimeRequired: true,
    workflowDescription:
      '1. L’opérateur saisit ses rapports sur le terrain même sans réseau.\n2. IndexedDB stocke chaque modification instantanément.\n3. Au retour du réseau, la synchronisation résout les conflits et met à jour Firestore.',
    monetizationModel: 'Licence équipe ou outil interne',
    defaultTargetPlatform: 'firebase_hosting',
  },
];

export function instantiateProjectFromTemplate(
  template: ProjectTemplate,
  ownerId: string
): ProjectRecord {
  const now = new Date().toISOString();
  const id = `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const outputs = createInitialOutputs();
  outputs.deploymentCenter.targetPlatform = template.defaultTargetPlatform;
  outputs.paymentArchitecture.enabled = template.paymentsRequired;
  if (template.paymentsRequired) {
    outputs.paymentArchitecture.adapters.stripe.enabled = true;
    outputs.paymentArchitecture.adapters.mobile_money.enabled = true;
    outputs.paymentArchitecture.adapters.paypal.enabled = true;
    outputs.paymentArchitecture.adapters.bank_transfer.enabled = true;
  }

  const framingData = normalizeFramingData({
    identity: {
      name: template.title,
      brandName: '',
      sector: template.sector,
      summary: template.description,
      targetAudience: 'PME, indépendants et clients web/mobile',
      ambitionLevel: 'professionnel',
    },
    projectTypes: template.projectTypes,
    selectedFeatures: template.selectedFeatures,
    workflowDescription: template.workflowDescription,
    budget: {
      globalPreference: 'gratuit_uniquement',
      maxMonthlyBudget: 0,
      currency: 'EUR',
    },
    technicalNeeds: {
      estimatedUsers: '100 - 5 000 utilisateurs/mois',
      storageNeeds: '< 1 GiB (Firestore Spark + IndexedDB)',
      authRequired: template.authRequired,
      paymentsRequired: template.paymentsRequired,
      realtimeRequired: template.realtimeRequired,
      integrations: template.paymentsRequired
        ? ['Firebase Auth', 'Firestore', 'Webhooks HMAC']
        : ['Firebase Auth', 'IndexedDB'],
    },
    marketing: {
      monthlyAdBudget: 0,
      monetizationModel: template.monetizationModel,
      geographicScope: 'Francophonie & International',
      primaryChannels: ['SEO Organique', 'LinkedIn / Contenu', 'Communauté'],
    },
  });

  return normalizeProjectRecord(
    {
      id,
      ownerId,
      name: template.title,
      brandName: '',
      status: 'preparation',
      ambitionLevel: 'professionnel',
      sector: template.sector,
      targetAI: template.targetAI,
      projectTypes: template.projectTypes,
      promptsCount: 0,
      framingData,
      outputs,
      syncState: ownerId === 'local_owner' ? 'local_only' : 'pending_sync',
      createdAt: now,
      updatedAt: now,
    },
    ownerId
  );
}
