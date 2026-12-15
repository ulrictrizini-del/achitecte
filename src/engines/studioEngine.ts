import type {
  ArchitectureOutput,
  CatalogItem,
  FramingData,
  MarketingOutput,
  ProjectRecord,
  PromptFormat,
  ToolServiceItem,
  WorkflowAnalysisResult,
} from '../types/studio';
import {
  createInitialOutputs,
  normalizeFramingData,
  normalizeProjectRecord,
} from '../utils/firestoreNormalizer';

export function createBlankProject(
  ownerId = 'local_guest',
  name = 'Nouveau Projet Numérique'
): ProjectRecord {
  const now = new Date().toISOString();
  const id = `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const framingData = normalizeFramingData({
    identity: {
      name,
      brandName: '',
      sector: 'SaaS / Productivité',
      summary: '',
      targetAudience: 'PME, indépendants et équipes produit',
      ambitionLevel: 'professionnel',
    },
  });

  return normalizeProjectRecord(
    {
      id,
      ownerId,
      name,
      brandName: '',
      status: 'preparation',
      ambitionLevel: 'professionnel',
      sector: 'SaaS / Productivité',
      targetAI: 'Google AI Studio',
      projectTypes: ['saas_b2b'],
      promptsCount: 0,
      framingData,
      outputs: createInitialOutputs(),
      syncState: 'local_only',
      createdAt: now,
      updatedAt: now,
    },
    ownerId
  );
}

export function offlineAnalyzeWorkflow(framingData: FramingData): WorkflowAnalysisResult {
  const name = framingData.identity.name || 'Application';
  const hasAuth = framingData.technicalNeeds.authRequired;
  const hasPay = framingData.technicalNeeds.paymentsRequired;

  return {
    processes: [
      {
        id: 'proc_onboarding',
        title: `Accès & Parcours principal (${name})`,
        actor: hasAuth ? 'Utilisateur authentifié' : 'Visiteur',
        trigger: 'Ouverture de l’application',
        steps: [
          hasAuth ? 'Connexion OAuth / vérification session' : 'Accès direct à la page d’accueil',
          'Saisie ou consultation des données métier',
          'Sauvegarde locale IndexedDB et synchronisation serveur',
        ],
        outputs: ['État persisté et journalisé'],
      },
      ...(hasPay
        ? [
            {
              id: 'proc_payment',
              title: 'Encaissement & Validation Webhook Serveur',
              actor: 'Client / Système de paiement',
              trigger: 'Création de commande',
              steps: [
                'Sélection du moyen de paiement éligible',
                'Redirection ou validation passerelle',
                'Vérification signature HMAC + idempotence serveur',
              ],
              outputs: ['Commande confirmée sans double comptabilisation'],
            },
          ]
        : []),
    ],
    missingFeaturesDetected: [
      {
        featureName: 'Journal d’audit & reprise hors ligne',
        reason: 'Recommandé pour éviter toute perte de données en mobilité.',
        recommendedFeatureId: 'audit_logs',
      },
    ],
    dataEntitiesDetected: ['UserProfile', 'ProjectRecord', ...(hasPay ? ['PaymentOrder'] : [])],
    integrationPoints: framingData.technicalNeeds.integrations,
    generatedBy: 'offline_engine',
    generatedAt: new Date().toISOString(),
  };
}

export function offlineGenerateArchitecture(
  framingData: FramingData,
  _tools: ToolServiceItem[]
): ArchitectureOutput {
  const isSimple =
    framingData.projectTypes.length === 1 &&
    framingData.projectTypes.includes('site_vitrine') &&
    !framingData.technicalNeeds.authRequired &&
    !framingData.technicalNeeds.paymentsRequired;

  return {
    recommendedPatternId: isSimple ? 'jamstack_light' : 'spa_express_firebase',
    recommendedPatternName: isSimple
      ? 'JAMstack Légère (Statique + CDN)'
      : 'SPA React + Proxy Express + Firestore / IndexedDB (Local-First)',
    rationale: isSimple
      ? 'Un site vitrine sans authentification ni paiement ne nécessite ni base de données lourde ni backend complexe.'
      : 'Architecture modulaire hors-ligne d’abord avec IndexedDB, synchronisation Firestore normalisée et proxy serveur Express pour protéger les secrets IA et webhooks.',
    components: [
      { layer: 'Frontend', responsibility: 'UI responsive, formulaires et cache IndexedDB', recommendedTool: 'React + Vite + Tailwind CSS' },
      { layer: 'Backend Proxy', responsibility: 'Clés API IA, chiffrement coffre AES-256-GCM, webhooks', recommendedTool: 'Node.js + Express' },
      { layer: 'Persistance', responsibility: 'Auth Google + Base documentaire sécurisée', recommendedTool: 'Firebase Auth + Firestore' },
    ],
    databaseDesign: {
      engine: isSimple ? 'Aucune base requise' : 'Firestore + IndexedDB miroir',
      tables: isSimple
        ? []
        : [
            { name: 'projects', fields: ['id', 'ownerId', 'name', 'framingData', 'outputs', 'updatedAt'], relations: ['ownerId -> users.uid'] },
            { name: 'integration_vault', fields: ['id', 'ownerUid', 'projectId', 'ciphertext'], relations: ['projectId -> projects.id'] },
          ],
    },
    storageSolution: 'IndexedDB local + Firestore / Storage selon volume',
    hostingSolution: 'Render Web Service (Node.js + Vite)',
    securityMeasures: [
      'Clés IA et secrets webhooks strictement côté serveur (.env)',
      'Normalisation récursive anti-undefined avant écriture Firestore',
      'Validation des schémas et contrôle d’accès par rôle côté serveur',
    ],
    compositions: [
      {
        tier: 'economique',
        label: 'Économique / Gratuit sans CB',
        description: 'Paliers gratuits permanents et outils open source sans carte bancaire requise.',
        architectureStyle: 'Local-First + Firebase Spark + Render Free',
        estimatedMonthlyRange: '0 €/mois (hors dépassement quota)',
        initialEstimatedCost: '0 €',
        recurringEstimatedCost: '0 €/mois',
        implementationDifficulty: 'Débutant',
        compatibilitySummary: 'Compatibilité directe React/Vite + Express + Firebase.',
        technicalDependencies: ['Node.js 22+', 'Compte Firebase Spark gratuit'],
        pros: ['Zéro coût initial', 'Pas de carte bancaire requise', 'Offline-first'],
        cons: ['Cold start Render Free après 15 min d’inactivité'],
        limits: ['50k lectures/j Firestore Spark'],
        alternatives: ['Vercel Hobby + Supabase Free'],
        budgetWarnings: ['Attention : Render Free met le conteneur en veille en cas d’inactivité.'],
        componentRoles: [
          { component: 'Frontend', tool: 'React + Vite + Tailwind', role: 'Interface et cache IndexedDB' },
          { component: 'Auth & BDD', tool: 'Firebase Spark', role: 'Authentification Google et Firestore' },
        ],
        toolsByCategory: { frontend: 'react_vite', database: 'firebase_firestore', hosting: 'render' },
      },
      {
        tier: 'equilibree',
        label: 'Équilibrée (Production PME)',
        description: 'Stabilité continue sans mise en veille et quotas confortables.',
        architectureStyle: 'Full-Stack Node/Express + Firestore Blaze / Supabase Pro',
        estimatedMonthlyRange: '7 à 25 €/mois (estimation)',
        initialEstimatedCost: '0 €',
        recurringEstimatedCost: '7 à 25 €/mois',
        implementationDifficulty: 'Intermédiaire',
        compatibilitySummary: 'Haute disponibilité API & Webhooks temps réel.',
        technicalDependencies: ['Nom de domaine HTTPS', 'Clés API IA serveur'],
        pros: ['Aucun cold start', 'Webhooks fiables 24/7', 'Sauvegardes régulières'],
        cons: ['Carte bancaire requise sur plan payant'],
        limits: ['Selon trafic IA mensuel'],
        alternatives: ['VPS Docker (Hetzner / Coolify)'],
        budgetWarnings: ['Prévoir un plafond de dépenses sur les API IA.'],
        componentRoles: [
          { component: 'Serveur API', tool: 'Render Starter', role: 'Backend Express continu' },
          { component: 'Base & Auth', tool: 'Firebase / Supabase', role: 'Données et utilisateurs' },
        ],
        toolsByCategory: { frontend: 'react_vite', backend: 'nodejs_express', hosting: 'render' },
      },
      {
        tier: 'professionnelle',
        label: 'Professionnelle / Critique',
        description: 'Haute tolérance aux pannes, observabilité, sauvegardes multi-zones et SLA.',
        architectureStyle: 'Multi-services découplés + Redis/Queues + Audit',
        estimatedMonthlyRange: '50 à 150 €/mois (estimation)',
        initialEstimatedCost: '0 à 100 €',
        recurringEstimatedCost: '50 à 150 €/mois',
        implementationDifficulty: 'Avancé',
        compatibilitySummary: 'Adapté aux forts volumes et conformité entreprise.',
        technicalDependencies: ['CI/CD automatisé', 'Monitoring & alertes'],
        pros: ['Scalabilité horizontale', 'SLA élevé', 'Isolation stricte'],
        cons: ['Complexité DevOps accrue'],
        limits: ['Budget mensuel récurrent'],
        alternatives: ['Google Cloud Run + Cloud SQL'],
        budgetWarnings: ['Nécessite une supervision des coûts cloud et IA.'],
        componentRoles: [
          { component: 'Runtime', tool: 'Cloud Run / Render Pro', role: 'Autoscaling conteneur' },
          { component: 'Paiements', tool: 'Moteur multi-passerelles HMAC', role: 'Encaissements audités' },
        ],
        toolsByCategory: { frontend: 'nextjs', backend: 'nodejs_express', database: 'supabase' },
      },
    ],
    generatedBy: 'offline_engine',
    generatedAt: new Date().toISOString(),
  };
}

export function offlineGenerateUniversalPrompt(
  project: ProjectRecord,
  _adminCatalog: CatalogItem[],
  promptFormat: PromptFormat = 'execution'
): string {
  const f = project.framingData;
  const arch = project.outputs.architecture;
  const enabledPay = Object.entries(project.outputs.paymentArchitecture.adapters)
    .filter(([, v]) => v?.enabled)
    .map(([k]) => k);

  if (promptFormat === 'technical_spec') {
    return [
      `# DOCUMENT TECHNIQUE EXHAUSTIF (FORMAT B — 23 SECTIONS) — ${f.identity.name}`,
      `Cible : ${project.targetAI} | Secteur : ${f.identity.sector} | Ambition : ${f.identity.ambitionLevel}`,
      '',
      '## 1. Identité et rôle de l’IA développeuse',
      'Agis en tant qu’architecte logiciel senior et ingénieur full-stack TypeScript.',
      '',
      '## 2. Contexte du projet',
      f.identity.summary || `Construire une application fiable pour : ${f.identity.targetAudience}.`,
      '',
      '## 3. Objectif général',
      `Livrer « ${f.identity.name} » (${f.identity.brandName || f.identity.name}) pour ${f.identity.targetAudience} avec zéro maquette factice.`,
      '',
      '## 4. Types de projet retenus',
      `- ${f.projectTypes.join(', ') || 'Application Web'}`,
      '',
      '## 5. Fonctionnalités détaillées',
      `- ${f.selectedFeatures.join('\n- ') || 'À définir selon cadrage'}`,
      '',
      '## 6. Parcours utilisateur',
      'Tableau de bord -> Cadrage -> Architecture -> Génération & Vérification -> Déploiement.',
      '',
      '## 7. Workflow métier',
      f.workflowDescription || 'Création, édition, sauvegarde locale IndexedDB et synchronisation cloud Firestore.',
      '',
      '## 8. Architecture logicielle recommandée',
      `- Patron : ${arch?.recommendedPatternName || 'SPA React + Express + Firestore & IndexedDB'}`,
      `- Hébergement cible : ${arch?.hostingSolution || 'Render / Cloud Run / Firebase Hosting'}`,
      '',
      '## 9. Technologies recommandées',
      `- Préférence budget : ${f.budget.globalPreference} (${f.budget.maxMonthlyBudget} ${f.budget.currency}/mois max)`,
      '- TypeScript, React, Vite, Express, Zod/validation serveur, normalisation récursive Firestore.',
      '',
      '## 10. Structure de la base de données',
      `- Moteur : ${arch?.databaseDesign?.engine || 'Firestore + IndexedDB miroir'}`,
      `- Volumétrie & stockage : ${f.technicalNeeds.storageNeeds}`,
      '',
      '## 11. Relations entre les données',
      '- Chaque projet appartient à un `ownerId` et porte `framingData` et `outputs` normalisés sans `undefined`.',
      '',
      '## 12. Authentification',
      `- Authentification requise : ${f.technicalNeeds.authRequired ? 'Oui (vérification token serveur)' : 'Optionnelle selon route'}`,
      '',
      '## 13. Permissions et sécurité',
      '- Contrôle RBAC côté serveur, zéro clé secrète côté client, variables documentées dans `.env.example`.',
      '',
      '## 14. API et intégrations externes',
      enabledPay.length > 0
        ? `- Passerelles paiement : ${enabledPay.join(', ')} (validation serveur + HMAC + idempotence).`
        : '- Aucun module de paiement requis pour ce périmètre.',
      `- Autres intégrations : ${f.technicalNeeds.integrations.join(', ') || 'Aucune'}`,
      '',
      '## 15. Gestion des fichiers et médias',
      '- Inspection ZIP/documents en mémoire sans exécution de code non fiable.',
      '',
      '## 16. Automatisations',
      '- Suivi des tâches longues en arrière-plan, annulation `AbortController` et reprise.',
      '',
      '## 17. Sauvegarde et synchronisation',
      '- Persistance immédiate IndexedDB + synchronisation Firestore normalisée.',
      '',
      '## 18. Responsive design',
      '- Interface 100 % française adaptée desktop, tablette et mobile Android (>= 40-44px zones tactiles).',
      '',
      '## 19. Tests fonctionnels',
      '- Vérification compilation `tsc`, lint, routes HTTP, protection SSRF et flux paiement/audit.',
      '',
      '## 20. Gestion des erreurs',
      '- Remontée explicite des statuts HTTP et messages sans masquage silencieux en mode strict.',
      '',
      '## 21. Déploiement',
      `- Plateforme cible : ${project.outputs.deploymentCenter.targetPlatform || 'render'} | Route santé \`/api/health\`.`,
      '',
      '## 22. Documentation',
      '- `README_SETUP.md`, `.env.example` sans secrets et dossier de 16 livrables.',
      '',
      '## 23. Critères de validation finale',
      '- Build propre, zéro `undefined` Firestore, zéro fuite de secret, parcours complet vérifié.',
    ].join('\n');
  }

  const opener = f.existingProject.isExisting
    ? 'Tu interviens directement sur mon projet existant pour l’analyser, préserver ce qui fonctionne, corriger les anomalies et implémenter les évolutions suivantes.'
    : `Tu construis de bout en bout l’application « ${f.identity.name} » destinée à ${project.targetAI}, avec du code réel, persistant et sans maquette factice.`;

  return [
    opener,
    '',
    `CIBLE D’EXÉCUTION : ${project.targetAI} | LANGUE UI : Français intégral | SECTEUR : ${f.identity.sector}`,
    '',
    '1. MISSION PRINCIPALE ET OBJECTIF',
    `- Concevoir et livrer « ${f.identity.name} » (${f.identity.ambitionLevel}) pour l’audience : ${f.identity.targetAudience}.`,
    `- Résumé opérationnel : ${f.identity.summary || 'Application métier complète prête pour la production.'}`,
    `- Types retenus : ${f.projectTypes.join(', ')}.`,
    '',
    '2. ANALYSE PRÉALABLE ET RÈGLES STRICTES DE PRÉSERVATION',
    '- Examine l’arborescence, les dépendances et les fichiers de configuration existants avant toute édition.',
    '- Préserve toutes les fonctionnalités déjà opérationnelles, les styles visuels et les schémas compatibles.',
    '- N’introduis ni doublon fonctionnel, ni composant factice, ni bouton sans action réelle.',
    '',
    '3. FONCTIONNALITÉS ET WORKFLOW MÉTIER À IMPLÉMENTER',
    `- Modules demandés : ${f.selectedFeatures.join(', ') || 'Modules de base selon le cadrage'}.`,
    `- Parcours et logique métier : ${f.workflowDescription || 'Création, édition, suivi, exports et synchronisation cloud/hors-ligne.'}`,
    '',
    '4. ARCHITECTURE, BACKEND ET BASE DE DONNÉES',
    `- Architecture cible : ${arch?.recommendedPatternName || 'SPA React + Backend Express + Firestore & IndexedDB'}.`,
    `- Base de données & stockage : ${arch?.databaseDesign?.engine || 'Firestore + IndexedDB miroir'} — ${f.technicalNeeds.storageNeeds}.`,
    '- Applique une normalisation récursive avant chaque `setDoc()` / `updateDoc()` afin d’éliminer toute valeur `undefined`.',
    `- Contrainte budgétaire : ${f.budget.globalPreference} (${f.budget.maxMonthlyBudget} ${f.budget.currency}/mois). Signale clairement tout service nécessitant carte bancaire ou quota temporaire.`,
    '',
    '5. INTERFACE FRONTEND, ERGONOMIE ET COMPATIBILITÉ ANDROID',
    '- Rédige 100 % des menus, libellés, alertes, statuts et boutons en français clair.',
    '- Assure un affichage responsive desktop, tablette et smartphone Android (zones tactiles >= 44px, tableaux scrollables, modales adaptatives).',
    '',
    '6. AUTHENTIFICATION, SÉCURITÉ ET INTÉGRATIONS',
    `- Authentification : ${f.technicalNeeds.authRequired ? 'Requise avec contrôle d’accès côté serveur (RBAC).' : 'Optionnelle / publique selon route.'}`,
    `- Intégrations externes : ${f.technicalNeeds.integrations.join(', ') || 'Aucune intégration externe supplémentaire'}.`,
    '- Ne place JAMAIS de clé API ou secret dans le frontend, les exports ZIP ou les prompts. Documente uniquement les noms de variables dans `.env.example`.',
    '',
    '7. MODULE DE PAIEMENTS MULTI-PASSERELLES (SI ACTIVÉ)',
    enabledPay.length > 0
      ? `- Implémente uniquement les adaptateurs activés : ${enabledPay.join(', ')} avec validation serveur, vérification de signature webhook HMAC et clé d’idempotence.`
      : '- Aucun module de paiement requis pour cette version.',
    '',
    '8. GESTION DES ERREURS, EXÉCUTION IA ET VALIDATION FINALE',
    '- N’utilise jamais de modèle IA obsolète (`gemini-1.5-*`, `gemini-2.0-*`, `gpt-3.5`).',
    '- Affiche les erreurs API réelles (statut HTTP et cause) sans fallback silencieux trompeur lorsque le mode imposé est actif.',
    '- Vérifie la compilation TypeScript (`tsc`), le lint et le démarrage serveur sur le port 3000 avant de livrer.',
  ].join('\n');
}

export function offlineGenerateUpdatePrompt(
  project: ProjectRecord,
  promptFormat: PromptFormat = 'execution'
): string {
  const ex = project.framingData.existingProject;
  if (promptFormat === 'technical_spec') {
    return [
      `# DOCUMENT TECHNIQUE DE MISE À JOUR NON RÉGRESSIVE (FORMAT B) — ${project.framingData.identity.name}`,
      `Cible : ${project.targetAI} | Stratégie : ${ex.selectedStrategy}`,
      `Dépôt / URL : ${ex.repoOrUrl || 'Non renseigné'}`,
      '',
      '## Règles strictes de non-régression',
      '1. Inspecter les fichiers existants avant toute modification.',
      '2. Conserver les routes, schémas, données utilisateurs et styles visuels en place.',
      '3. Appliquer uniquement des migrations additives avec sauvegarde préalable.',
      '',
      '## Évolutions demandées',
      ex.updateGoals || 'Fiabilisation, normalisation Firestore et amélioration ciblée.',
    ].join('\n');
  }

  return [
    'Tu interviens directement sur mon projet existant pour l’analyser, préserver ce qui fonctionne, corriger les anomalies et implémenter les évolutions suivantes.',
    '',
    `PROJET : ${project.framingData.identity.name} | CIBLE : ${project.targetAI} | STRATÉGIE : ${ex.selectedStrategy}`,
    `DÉPÔT / URL DE RÉFÉRENCE : ${ex.repoOrUrl || 'Dépôt local actif'}`,
    '',
    '1. AUDIT ET INVENTAIRE PRÉALABLE OBLIGATOIRES',
    '- Inspecte le code source réel (`package.json`, routes API, composants UI, configuration base de données et règles de sécurité) avant d’écrire la moindre ligne.',
    '- Sépare strictement ce qui est confirmé dans le code de ce qui reste à vérifier ; n’invente aucune route ni variable inexistante.',
    '',
    '2. RÈGLES NON NÉGOCIABLES DE NON-RÉGRESSION',
    '- Préserve 100 % des fonctionnalités opérationnelles, des parcours utilisateurs et du design visuel existant.',
    '- Ne réinitialise aucune donnée, n’écrase aucune table ou collection, et applique uniquement des migrations additives rétrocompatibles.',
    '- Effectue une sauvegarde / point de restauration logique avant toute retouche structurelle.',
    '',
    '3. ÉVOLUTIONS ET CORRECTIONS À IMPLÉMENTER',
    ex.updateGoals || '- Fiabilisation des flux existants, normalisation récursive Firestore (zéro undefined) et renforcement des contrôles serveur.',
    '',
    '4. VÉRIFICATIONS ET LIVRAISON',
    '- N’expose aucun secret côté client ; documente toute nouvelle variable dans `.env.example`.',
    '- Teste chaque flux modifié, vérifie la compilation TypeScript et le lint avant de conclure.',
  ].join('\n');
}

export function offlineGenerateMarketing(framingData: FramingData): MarketingOutput {
  const name = framingData.identity.name || 'Votre Projet';
  const lowBudget = framingData.marketing.monthlyAdBudget <= 50;
  return {
    marketAnalysis: `Positionnement sur le secteur « ${framingData.identity.sector} » à destination de : ${framingData.identity.targetAudience}.`,
    targetAudienceProfile: framingData.identity.targetAudience,
    commercialPositioning: `${name} — solution pragmatique axée sur la fiabilité et le retour sur investissement rapide.`,
    valueProposition: framingData.identity.summary || `Simplifier le quotidien de vos utilisateurs avec ${name}.`,
    seoStrategy: lowBudget
      ? 'Budget publicitaire restreint : priorité absolue au SEO longue traîne, pages piliers, fiches comparatives et partenariats organiques.'
      : 'Combinaison SEO éditorial + campagnes d’acquisition ciblées sur requêtes à forte intention.',
    keywords: {
      primary: [name.toLowerCase(), framingData.identity.sector.toLowerCase()],
      secondary: ['logiciel métier', 'solution cloud sécurisée'],
      longTail: [`meilleur outil ${framingData.identity.sector.toLowerCase()}`, `alternative simple ${framingData.identity.sector.toLowerCase()}`],
    },
    contentStrategy: 'Guides pratiques, études de cas clients, tutoriels vidéo courts et documentation publique indexable.',
    socialMediaStrategy: 'LinkedIn (B2B), YouTube Shorts / tutoriels et présence communautaire ciblée.',
    advertisingStrategy: lowBudget ? '0 € en ads payantes au démarrage ; retargeting léger après validation organique.' : 'Tests A/B Google Search & LinkedIn Ads avec plafond strict.',
    campaignPlan: 'Semaine 1-4 : fondations SEO & page de capture ; Mois 2-3 : publication hebdomadaire et partenariats.',
    conversionPages: ['Page d’accueil claire', 'Page Tarifs transparente', 'Page Cas d’usage', 'Page Contact / Démo'],
    retentionStrategy: 'Onboarding guidé, emails transactionnels utiles et suivi de santé compte.',
    marketingAutomations: ['Séquence de bienvenue (J+0, J+3, J+7)', 'Relance panier/essai inactif'],
    disclaimer: 'Projections indicatives sans garantie chiffrée de chiffre d’affaires ; à valider par expérimentation réelle.',
    generatedBy: 'offline_engine',
    generatedAt: new Date().toISOString(),
  };
}

export function buildSixteenDeliverables(project: ProjectRecord): Array<{
  index: number;
  title: string;
  content: string;
}> {
  const f = project.framingData;
  const arch = project.outputs.architecture;
  const mkt = project.outputs.marketing;
  const wf = project.outputs.workflowAnalysis;
  const pay = project.outputs.paymentArchitecture;
  const hub = project.outputs.builderHub;
  const growth = project.outputs.growthCenter;

  return [
    { index: 1, title: '01. Fiche d’identité & Vision produit', content: `Nom : ${f.identity.name}\nMarque : ${f.identity.brandName || f.identity.name}\nSecteur : ${f.identity.sector}\nAudience : ${f.identity.targetAudience}\nAmbition : ${f.identity.ambitionLevel}\nRésumé : ${f.identity.summary}` },
    { index: 2, title: '02. Périmètre & Types de projet', content: `Types retenus : ${f.projectTypes.join(', ')}\nIA cible : ${project.targetAI}` },
    { index: 3, title: '03. Catalogue des fonctionnalités', content: f.selectedFeatures.length ? f.selectedFeatures.join('\n- ') : 'Aucune fonctionnalité cochée pour le moment.' },
    { index: 4, title: '04. Description & Analyse du Workflow', content: `${f.workflowDescription || 'Non renseignée'}\n\nProcessus structurés :\n${JSON.stringify(wf?.processes || [], null, 2)}` },
    { index: 5, title: '05. Contraintes techniques & Volumétrie', content: `Utilisateurs : ${f.technicalNeeds.estimatedUsers}\nStockage : ${f.technicalNeeds.storageNeeds}\nAuth : ${f.technicalNeeds.authRequired ? 'Oui' : 'Non'}\nPaiements : ${f.technicalNeeds.paymentsRequired ? 'Oui' : 'Non'}\nTemps réel : ${f.technicalNeeds.realtimeRequired ? 'Oui' : 'Non'}` },
    { index: 6, title: '06. Cadre budgétaire', content: `Préférence : ${f.budget.globalPreference}\nBudget mensuel max : ${f.budget.maxMonthlyBudget} ${f.budget.currency}` },
    { index: 7, title: '07. Architecture logicielle recommandée', content: `Patron : ${arch?.recommendedPatternName || 'Non généré'}\nJustification : ${arch?.rationale || ''}` },
    { index: 8, title: '08. Comparatif des 3 Stacks (Éco / Équilibrée / Pro)', content: JSON.stringify(arch?.compositions || [], null, 2) },
    { index: 9, title: '09. Modèle de données & Stockage', content: JSON.stringify(arch?.databaseDesign || { engine: 'À générer' }, null, 2) },
    { index: 10, title: '10. Sécurité, RBAC & Conformité', content: (arch?.securityMeasures || ['Clés serveur uniquement', 'Règles Firestore strictes', 'Normalisation anti-undefined']).join('\n') },
    { index: 11, title: '11. Architecture Paiements Universelle', content: JSON.stringify(pay, null, 2) },
    { index: 12, title: '12. Intégrations & Coffre chiffré', content: `Environnement : ${project.outputs.integrationCenter.environment}\nServices configurés : ${Object.keys(project.outputs.integrationCenter.services).join(', ') || 'Aucun'}` },
    { index: 13, title: '13. Stratégie de transfert Bolt.diy & Déploiement', content: `Cible : ${hub.targetBuilder} (${hub.boltVersionTarget})\nURL : ${hub.instanceUrl || 'Non renseignée'}\nModèle IA : ${hub.selectedAiProvider} / ${hub.selectedAiModel}` },
    { index: 14, title: '14. Prompt Universel (Générateur A)', content: project.outputs.universalPrompt || 'Non encore généré.' },
    { index: 15, title: '15. Prompt de Reprise Non Régressive (Générateur B)', content: project.outputs.updatePrompt || 'Non encore généré.' },
    {
      index: 16,
      title: '16. Stratégie SEO, Marketing, Publicité & Rentabilisation',
      content: [
        mkt ? `${mkt.valueProposition || ''}\n\nSEO : ${mkt.seoStrategy || ''}\n\nCampagne : ${mkt.campaignPlan || ''}` : 'Stratégie marketing classique non encore générée.',
        growth?.boostGuideMarkdown ? `\n\n--- GUIDE PUBLICITÉ & CROISSANCE ---\n${growth.boostGuideMarkdown}` : '',
      ].join(''),
    },
  ];
}
