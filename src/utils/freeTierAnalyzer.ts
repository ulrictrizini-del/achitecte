import type { ProjectRecord } from '../types/studio';

export interface FreeTierPlatformOption {
  category: 'Hébergement' | 'Base de données' | 'Authentification' | 'E-mails' | 'IA Serveur';
  provider: string;
  planName: string;
  creditCardRequired: boolean;
  freeQuota: string;
  verdict: 'ideal' | 'compatible' | 'attention';
  caveat: string;
}

export interface FreeTierAnalysisReport {
  estimatedMonthlyCost: string;
  zeroEuroFeasible: boolean;
  readinessScore: number;
  summary: string;
  recommendedStack: FreeTierPlatformOption[];
  warnings: string[];
}

export function analyzeFreeTierReadiness(project: ProjectRecord): FreeTierAnalysisReport {
  const needs = project.framingData.technicalNeeds;
  const isVitrineOnly =
    project.framingData.projectTypes.includes('site_vitrine') &&
    !needs.authRequired &&
    !needs.paymentsRequired &&
    !needs.realtimeRequired;

  const warnings: string[] = [];
  const recommendedStack: FreeTierPlatformOption[] = [];

  if (isVitrineOnly) {
    recommendedStack.push({
      category: 'Hébergement',
      provider: 'Cloudflare Pages / Vercel Hobby',
      planName: 'Gratuit illimité (statique)',
      creditCardRequired: false,
      freeQuota: 'Bande passante généreuse, SSL auto, déploiement Git en 30s',
      verdict: 'ideal',
      caveat: 'Idéal sans backend Node.js persistant.',
    });
  } else {
    recommendedStack.push({
      category: 'Hébergement',
      provider: 'Render Web Service (Free) ou Railway/Fly',
      planName: 'Free Tier Node.js + Vite',
      creditCardRequired: false,
      freeQuota: '750 h/mois sur Render Free sans carte bancaire',
      verdict: 'compatible',
      caveat: 'Mise en veille après 15 min d’inactivité (cold start ~30s au premier appel).',
    });
    warnings.push(
      'Render Free met le serveur Express en veille après 15 min sans trafic : prévoyez un état de chargement clair.'
    );
  }

  if (needs.authRequired || needs.realtimeRequired || !isVitrineOnly) {
    recommendedStack.push({
      category: 'Base de données',
      provider: 'Firebase Firestore Spark + IndexedDB Local',
      planName: 'Spark (Gratuit sans CB)',
      creditCardRequired: false,
      freeQuota: '1 GiB stockage, 50k lectures/jour, 20k écritures/jour',
      verdict: 'ideal',
      caveat: 'Le mode Local-First (IndexedDB) réduit fortement les lectures Firestore.',
    });
    recommendedStack.push({
      category: 'Authentification',
      provider: 'Firebase Authentication (Google OAuth)',
      planName: 'Spark Gratuit',
      creditCardRequired: false,
      freeQuota: '50 000 utilisateurs actifs mensuels (MAU) gratuits',
      verdict: 'ideal',
      caveat: 'Ajoutez le domaine de production dans Firebase Console > Authorized domains.',
    });
  } else {
    recommendedStack.push({
      category: 'Base de données',
      provider: 'Aucune base requise (JSON / LocalStorage)',
      planName: '0 € natif',
      creditCardRequired: false,
      freeQuota: 'Illimité côté client',
      verdict: 'ideal',
      caveat: 'Aucune latence ni quota cloud.',
    });
  }

  recommendedStack.push({
    category: 'E-mails',
    provider: 'Brevo Free ou Resend Free',
    planName: 'Gratuit sans CB',
    creditCardRequired: false,
    freeQuota: '300 e-mails/jour (Brevo) ou 3 000 e-mails/mois (Resend)',
    verdict: 'ideal',
    caveat: 'Recommandé uniquement via route serveur (.env), jamais depuis le navigateur.',
  });

  recommendedStack.push({
    category: 'IA Serveur',
    provider: 'Google Gemini API (Free Tier) + Groq (Repli gratuit)',
    planName: 'Free Tier Développeur',
    creditCardRequired: false,
    freeQuota: 'Modèles Flash / Flash-Lite gratuits dans les limites RPM/RPD',
    verdict: 'ideal',
    caveat: 'Conservez GEMINI_API_KEY et GROQ_API_KEY strictement côté Express.',
  });

  if (needs.paymentsRequired) {
    warnings.push(
      'Les passerelles de paiement (Stripe, PayPal, FedaPay, Paystack) n’ont pas d’abonnement fixe, mais prélèvent une commission par transaction (~1.5% à 3.5%).'
    );
  }

  const maxMonthly = project.framingData.budget.maxMonthlyBudget || 0;
  const readinessScore = isVitrineOnly ? 98 : needs.paymentsRequired ? 88 : 94;

  return {
    estimatedMonthlyCost: '0 €/mois fixe',
    zeroEuroFeasible: true,
    readinessScore,
    summary:
      maxMonthly === 0
        ? 'Projet 100 % compatible avec un lancement à 0 €/mois sans carte bancaire grâce à l’architecture Local-First + paliers gratuits.'
        : `Lancement à 0 €/mois possible avant d’engager votre budget cible de ${maxMonthly} ${project.framingData.budget.currency}/mois.`,
    recommendedStack,
    warnings,
  };
}
