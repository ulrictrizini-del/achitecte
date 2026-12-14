import type { FramingData, StudioProject } from '../types';
import { createInitialOutputs, normalizeFramingData } from '../utils/firestoreNormalizer';

export const PROJECT_TYPES_CATALOG = [
  { id: 'site_vitrine', label: 'Site Vitrine / Landing Page' },
  { id: 'saas_b2b', label: 'Application SaaS B2B / B2C' },
  { id: 'ecommerce', label: 'Boutique E-Commerce' },
  { id: 'crm_erp', label: 'CRM / ERP / Outil Métier' },
  { id: 'marketplace', label: 'Marketplace Multi-Vendeurs' },
  { id: 'lms_formation', label: 'Plateforme E-Learning / LMS' },
  { id: 'portail_client', label: 'Portail Client & Facturation' },
  { id: 'pwa_mobile', label: 'Web App Mobile / PWA' },
];

export const FEATURES_CATALOG = [
  { id: 'auth_oauth', name: 'Authentification & Comptes (Google / OAuth / RBAC)' },
  { id: 'dashboard_kpi', name: 'Tableau de bord analytique & KPIs' },
  { id: 'crud_gestion', name: 'Gestion complète des données (CRUD + filtres + recherche)' },
  { id: 'paiement_universel', name: 'Moteur universel de paiements (PayPal, Virement, Crypto, Acquéreur)' },
  { id: 'export_docs', name: 'Export PDF / DOCX / CSV / ZIP' },
  { id: 'notifications_email', name: 'Notifications e-mail & alertes in-app' },
  { id: 'ia_assistee', name: 'Génération / Analyse assistée par IA (côté serveur)' },
  { id: 'upload_medias', name: 'Gestion de fichiers & médias sécurisée' },
  { id: 'audit_logs', name: 'Journal d’activité & historique des modifications' },
  { id: 'seo_ssr', name: 'SEO technique, métadonnées & OpenGraph' },
  { id: 'webhooks_api', name: 'API REST & Webhooks / Automatisations' },
  { id: 'multi_tenant', name: 'Espaces multi-organisations / Permissions par rôle' },
];

export const STACK_TOOLS_CATALOG = [
  { id: 'react_vite', name: 'React + Vite + TypeScript', category: 'frontend', pricing: 'Gratuit / Open Source' },
  { id: 'nextjs', name: 'Next.js (App Router)', category: 'fullstack', pricing: 'Gratuit / Open Source' },
  { id: 'tailwind', name: 'Tailwind CSS', category: 'styling', pricing: 'Gratuit / Open Source' },
  { id: 'nodejs_express', name: 'Node.js + Express', category: 'backend', pricing: 'Gratuit / Open Source' },
  { id: 'firebase_firestore', name: 'Firebase Auth + Firestore', category: 'database', pricing: 'Freemium (Spark gratuit sans CB)' },
  { id: 'supabase', name: 'Supabase (PostgreSQL + Auth)', category: 'database', pricing: 'Freemium (2 projets gratuits sans CB)' },
  { id: 'render', name: 'Render Web Service', category: 'hosting', pricing: 'Freemium (Free tier sans CB)' },
  { id: 'vercel', name: 'Vercel Hosting', category: 'hosting', pricing: 'Freemium (Hobby gratuit sans CB)' },
  { id: 'paypal_checkout', name: 'PayPal Orders v2 & Webhooks', category: 'payments', pricing: 'Commission par transaction' },
  { id: 'crypto_btcpay', name: 'BTCPay Server / Direct Blockchain RPC', category: 'payments', pricing: 'Gratuit / Open Source' },
  { id: 'acquiring_gateway', name: 'Banque Acquéreuse / Payplug / Adyen', category: 'payments', pricing: 'Contrat marchand' },
  { id: 'cloudinary', name: 'Cloudinary Media', category: 'storage', pricing: 'Freemium (25 crédits gratuits)' },
  { id: 'gemini_api', name: 'Google Gemini API (@google/genai)', category: 'ai', pricing: 'Palier gratuit & payant' },
];

export const TARGET_AI_PLATFORMS = [
  'Google AI Studio',
  'Bolt.diy',
  'Bolt.new',
  'Lovable',
  'Replit Agent',
  'Cursor / Claude Code',
  'v0 by Vercel',
];

export function createDefaultFramingData(): FramingData {
  return normalizeFramingData();
}

export function createEmptyProject(ownerId = 'local_owner'): StudioProject {
  const now = new Date().toISOString();
  const id = `proj_${Date.now()}`;
  return {
    id,
    ownerId,
    name: 'Nouveau Projet Numérique',
    brandName: '',
    status: 'preparation',
    ambitionLevel: 'professionnel',
    sector: 'SaaS / Productivité',
    targetAI: 'Google AI Studio',
    projectTypes: ['saas_b2b'],
    promptsCount: 0,
    framingData: createDefaultFramingData(),
    outputs: createInitialOutputs(),
    createdAt: now,
    updatedAt: now,
  };
}
