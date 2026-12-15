import type { Express, NextFunction, Request, Response } from 'express';
import { ThinkingLevel, Type } from '@google/genai';
import {
  AiProviderError,
  executeAiWithMode,
  normalizeExecutionMode,
  type AiExecutionMode,
} from './aiProvider.ts';
import type { OutboundUrlValidator } from './aiProviderTester.ts';

interface AuditorRouteDeps {
  requireOwnerAuth: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  aiRateLimiter: (req: Request, res: Response, next: NextFunction) => void;
  validatePublicOutboundUrl: OutboundUrlValidator;
}

interface RawInventoryCandidate {
  id: string;
  zone: 'public_site' | 'admin_space';
  name: string;
  itemType: 'page' | 'section' | 'bouton' | 'formulaire' | 'module' | 'integration' | 'api' | 'route';
  location: string;
  detectedStatus:
    | 'Fonctionnel'
    | 'Partiellement fonctionnel'
    | 'Défectueux'
    | 'Manquant'
    | 'À améliorer'
    | 'Non vérifiable';
  desiredBehavior: string;
}

function buildDeterministicInventory(params: {
  sourceMode: 'zip' | 'github' | 'url';
  filesSummary?: {
    acceptedFiles?: Array<{ path: string; contentPreview?: string }>;
    manifestFiles?: string[];
    files?: Array<{ path: string; contentPreview?: string }>;
  } | null;
  publicProbeResult?: {
    reachable?: boolean;
    httpStatus?: number;
    pageTitle?: string | null;
    detectedButtonsCount?: number;
    detectedLinksCount?: number;
    detectedFormsCount?: number;
    detectedSections?: string[];
  } | null;
  framingSummary?: {
    selectedFeatures?: string[];
    authRequired?: boolean;
    paymentsRequired?: boolean;
  } | null;
}): RawInventoryCandidate[] {
  const items: RawInventoryCandidate[] = [];
  const filePaths = new Set<string>();

  if (Array.isArray(params.filesSummary?.acceptedFiles)) {
    for (const f of params.filesSummary.acceptedFiles) {
      if (f?.path) filePaths.add(f.path);
    }
  }
  if (Array.isArray(params.filesSummary?.files)) {
    for (const f of params.filesSummary.files) {
      if (f?.path) filePaths.add(f.path);
    }
  }
  if (Array.isArray(params.filesSummary?.manifestFiles)) {
    for (const m of params.filesSummary.manifestFiles) {
      if (m) filePaths.add(m);
    }
  }

  const allPathsLower = Array.from(filePaths).map((p) => p.toLowerCase());
  const isUrlOnly = params.sourceMode === 'url';

  const publicBlueprints: Array<{
    key: string;
    name: string;
    itemType: RawInventoryCandidate['itemType'];
    keywords: string[];
    defaultLocation: string;
  }> = [
    { key: 'pub_home', name: 'Accueil', itemType: 'page', keywords: ['home', 'accueil', 'index', 'landing'], defaultLocation: '/' },
    { key: 'pub_about', name: 'Présentation / À propos', itemType: 'page', keywords: ['about', 'apropos', 'presentation'], defaultLocation: '/a-propos' },
    { key: 'pub_services', name: 'Services', itemType: 'section', keywords: ['service', 'prestation'], defaultLocation: '/services' },
    { key: 'pub_products', name: 'Produits / Catalogue', itemType: 'page', keywords: ['product', 'produit', 'catalog', 'shop', 'boutique'], defaultLocation: '/catalogue' },
    { key: 'pub_blog', name: 'Blog / Articles', itemType: 'page', keywords: ['blog', 'article', 'news', 'actualite'], defaultLocation: '/blog' },
    { key: 'pub_contact', name: 'Contact & Formulaires', itemType: 'formulaire', keywords: ['contact', 'form', 'lead'], defaultLocation: '/contact' },
    { key: 'pub_payment', name: 'Paiement / Tunnel de commande', itemType: 'module', keywords: ['payment', 'checkout', 'stripe', 'paypal', 'cart', 'panier'], defaultLocation: '/paiement' },
    { key: 'pub_booking', name: 'Réservation / Prise de RDV', itemType: 'module', keywords: ['booking', 'reservation', 'calendar', 'rdv'], defaultLocation: '/reservation' },
    { key: 'pub_auth', name: 'Connexion / Inscription', itemType: 'page', keywords: ['login', 'auth', 'signup', 'register', 'signin'], defaultLocation: '/connexion' },
    { key: 'pub_client_area', name: 'Espace client', itemType: 'page', keywords: ['account', 'compte', 'profile', 'client'], defaultLocation: '/espace-client' },
    { key: 'pub_legal', name: 'Pages légales (Mentions, Confidentialité, CGV)', itemType: 'page', keywords: ['legal', 'privacy', 'confidentialite', 'terms', 'cgv', 'cgu'], defaultLocation: '/mentions-legales' },
  ];

  for (const bp of publicBlueprints) {
    const matchedPath = Array.from(filePaths).find((p) =>
      bp.keywords.some((kw) => p.toLowerCase().includes(kw))
    );
    let status: RawInventoryCandidate['detectedStatus'] = 'Non vérifiable';
    if (matchedPath) {
      status = 'Fonctionnel';
    } else if (!isUrlOnly && filePaths.size > 0) {
      status = 'Manquant';
    } else if (isUrlOnly && bp.key === 'pub_home') {
      status = params.publicProbeResult?.reachable ? 'Fonctionnel' : 'Défectueux';
    } else if (isUrlOnly && bp.key === 'pub_contact' && (params.publicProbeResult?.detectedFormsCount || 0) > 0) {
      status = 'Partiellement fonctionnel';
    }
    items.push({
      id: bp.key,
      zone: 'public_site',
      name: bp.name,
      itemType: bp.itemType,
      location: matchedPath || bp.defaultLocation,
      detectedStatus: status,
      desiredBehavior: '',
    });
  }

  // Détection explicite de fichiers détectés non couverts ci-dessus
  for (const fp of Array.from(filePaths).slice(0, 12)) {
    const lower = fp.toLowerCase();
    const isAdmin = lower.includes('admin') || lower.includes('dashboard') || lower.includes('settings') || lower.includes('role') || lower.includes('vault');
    if (lower.endsWith('.tsx') || lower.endsWith('.ts') || lower.endsWith('.jsx') || lower.endsWith('.js')) {
      items.push({
        id: `code_${fp.replace(/[^a-zA-Z0-9]/g, '_').slice(0, 40)}`,
        zone: isAdmin ? 'admin_space' : 'public_site',
        name: fp.split('/').pop() || fp,
        itemType: lower.includes('api') || lower.includes('server') ? 'api' : 'module',
        location: fp,
        detectedStatus: 'Fonctionnel',
        desiredBehavior: '',
      });
    }
  }

  const adminBlueprints: Array<{
    key: string;
    name: string;
    itemType: RawInventoryCandidate['itemType'];
    keywords: string[];
    defaultLocation: string;
  }> = [
    { key: 'adm_dashboard', name: 'Tableau de bord Admin', itemType: 'page', keywords: ['dashboard', 'admin'], defaultLocation: '/admin' },
    { key: 'adm_users', name: 'Gestion des utilisateurs & clients', itemType: 'module', keywords: ['user', 'client', 'member'], defaultLocation: '/admin/utilisateurs' },
    { key: 'adm_catalog', name: 'Produits & Services (Admin)', itemType: 'module', keywords: ['catalog', 'product', 'service'], defaultLocation: '/admin/catalogue' },
    { key: 'adm_orders_pay', name: 'Commandes & Paiements', itemType: 'module', keywords: ['order', 'payment', 'invoice', 'commande'], defaultLocation: '/admin/paiements' },
    { key: 'adm_cms', name: 'Contenus & Médias', itemType: 'module', keywords: ['media', 'upload', 'cloudinary', 'storage', 'cms'], defaultLocation: '/admin/contenus' },
    { key: 'adm_forms_rdv', name: 'Formulaires & Rendez-vous', itemType: 'module', keywords: ['booking', 'form', 'appointment', 'lead'], defaultLocation: '/admin/demandes' },
    { key: 'adm_settings_rbac', name: 'Paramètres, Rôles & Permissions', itemType: 'module', keywords: ['role', 'permission', 'rbac', 'rules', 'settings'], defaultLocation: '/admin/parametres' },
    { key: 'adm_notif_integ', name: 'Notifications & Intégrations', itemType: 'integration', keywords: ['webhook', 'integration', 'email', 'notif', 'vault'], defaultLocation: '/admin/integrations' },
  ];

  for (const abp of adminBlueprints) {
    const matchedPath = Array.from(filePaths).find((p) =>
      abp.keywords.some((kw) => p.toLowerCase().includes(kw))
    );
    const hasFiles = filePaths.size > 0;
    const status: RawInventoryCandidate['detectedStatus'] = isUrlOnly
      ? 'Non vérifiable'
      : matchedPath
      ? 'Fonctionnel'
      : hasFiles && allPathsLower.some((p) => p.includes('admin'))
      ? 'À améliorer'
      : hasFiles
      ? 'Manquant'
      : 'Non vérifiable';

    items.push({
      id: abp.key,
      zone: 'admin_space',
      name: abp.name,
      itemType: abp.itemType,
      location: matchedPath || abp.defaultLocation,
      detectedStatus: status,
      desiredBehavior: '',
    });
  }

  return items;
}

export function buildDeterministicDiagnosticReport(params: {
  title: string;
  sourceMode: 'zip' | 'github' | 'url';
  sourceLabel: string;
  expectations: string;
  inventoryItems: RawInventoryCandidate[];
  publicProbeResult?: Record<string, unknown> | null;
}) {
  const isUrlOnly = params.sourceMode === 'url';
  const rows = params.inventoryItems.map((item) => {
    const hasExpectation = Boolean(item.desiredBehavior && item.desiredBehavior.trim());
    const status = isUrlOnly && item.zone === 'admin_space' ? 'Non vérifiable' : item.detectedStatus;
    const problem =
      status === 'Fonctionnel'
        ? 'Aucun dysfonctionnement majeur détecté sur l’inventaire statique.'
        : status === 'Non vérifiable'
        ? 'Inspection impossible depuis la source actuelle (URL publique sans accès serveur/code).'
        : status === 'Manquant'
        ? 'Élément attendu ou standard non détecté dans l’arborescence analysée.'
        : 'Implémentation partielle nécessitant une vérification complète des flux.';

    return {
      id: item.id,
      name: item.name,
      itemType: item.itemType,
      location: item.location,
      currentBehavior:
        status === 'Non vérifiable'
          ? 'Non observable directement sans code source ou accès back-office.'
          : status === 'Manquant'
          ? 'Absent de l’inventaire observé.'
          : `Détecté à l’emplacement ${item.location}.`,
      desiredBehavior: hasExpectation ? item.desiredBehavior : 'Standard / Non spécifié (aucune exigence supplémentaire)',
      status,
      problem,
      cause:
        status === 'Non vérifiable'
          ? 'Absence d’accès au code backend / base de données en mode URL.'
          : status === 'Manquant'
          ? 'Module non encore créé ou nommé différemment.'
          : 'État nominal ou à compléter selon parcours cible.',
      causeCertainty: status === 'Non vérifiable' ? 'non vérifiable' : status === 'Fonctionnel' ? 'confirmée' : 'probable',
      priority: status === 'Défectueux' ? 'Critique' : status === 'Manquant' ? 'Haute' : status === 'Non vérifiable' ? 'Moyenne' : 'Basse',
      recommendedFix:
        status === 'Fonctionnel'
          ? 'Conserver intact et couvrir par tests de non-régression.'
          : status === 'Non vérifiable'
          ? 'Importer une archive ZIP ou un dépôt GitHub pour auditer le code réel.'
          : `Implémenter ou compléter ${item.name} (${item.location}) sans casser l’existant.`,
      dependencies: item.zone === 'admin_space' ? ['Authentification', 'RBAC serveur'] : ['Navigation publique'],
    };
  });

  const functionalCount = rows.filter((r) => r.status === 'Fonctionnel').length;
  const totalAuditable = Math.max(1, rows.filter((r) => r.status !== 'Non vérifiable').length);
  const score = Math.round((functionalCount / totalAuditable) * 100);

  return {
    healthScore: Math.max(25, Math.min(95, score)),
    summary: `Audit structuré de « ${params.title} » (${rows.length} éléments inventoriés entre site public et espace administrateur).`,
    sourceHonestyNotice: isUrlOnly
      ? 'Analyse via URL publique uniquement : le code backend, les règles de base de données et l’espace administrateur privé restent strictement classés « Non vérifiable ».'
      : 'Analyse basée uniquement sur les fichiers et attentes fournis sans inventer d’éléments non observés.',
    findings: rows.slice(0, 14).map((r, i) => ({
      id: r.id || `finding_${i + 1}`,
      status:
        r.status === 'Fonctionnel'
          ? 'fonctionnel'
          : r.status === 'Partiellement fonctionnel' || r.status === 'À améliorer'
          ? 'incomplet'
          : r.status === 'Défectueux'
          ? 'defaillant'
          : r.status === 'Manquant'
          ? 'absent'
          : 'inverifiable',
      severity: r.priority === 'Critique' ? 'critique' : r.priority === 'Haute' ? 'haute' : 'moyenne',
      area: r.location,
      title: r.name,
      evidence: r.currentBehavior,
      recommendation: r.recommendedFix,
    })),
    diagnosticRows: rows,
    repairPlan: rows
      .filter((r) => r.status === 'Défectueux' || r.status === 'Manquant' || r.status === 'Partiellement fonctionnel' || r.status === 'À améliorer')
      .slice(0, 8)
      .map((r, idx) => ({
        id: `repair_${idx + 1}`,
        title: `Corriger / Compléter : ${r.name}`,
        targetArea: r.location,
        description: `${r.problem} Action : ${r.recommendedFix}`,
        patchPreview: `// Cible : ${r.location}\n// Priorité : ${r.priority}\n// Objectif : ${r.desiredBehavior || r.recommendedFix}`,
      })),
  };
}

export function registerAuditorRoutes(app: Express, deps: AuditorRouteDeps): void {
  const { requireOwnerAuth, aiRateLimiter, validatePublicOutboundUrl } = deps;

  app.post('/api/auditor/inventory', requireOwnerAuth, (req: Request, res: Response) => {
    const sourceMode = (req.body?.sourceMode || 'zip') as 'zip' | 'github' | 'url';
    const framingData = req.body?.framingData;
    const framingSummary =
      req.body?.framingSummary ||
      (framingData
        ? {
            selectedFeatures: framingData.selectedFeatures,
            authRequired: framingData.technicalNeeds?.authRequired,
            paymentsRequired: framingData.technicalNeeds?.paymentsRequired,
          }
        : null);
    const items = buildDeterministicInventory({
      sourceMode,
      filesSummary: req.body?.filesSummary,
      publicProbeResult: req.body?.publicProbeResult,
      framingSummary,
    });
    res.json({
      ok: true,
      items,
      publicSiteItems: items.filter((i) => i.zone === 'public_site'),
      adminSpaceItems: items.filter((i) => i.zone === 'admin_space'),
      allItems: items,
      generatedAt: new Date().toISOString(),
    });
  });

  app.post('/api/auditor/analyze', requireOwnerAuth, aiRateLimiter, async (req: Request, res: Response) => {
    const executionMode: AiExecutionMode = normalizeExecutionMode(req.body?.executionMode);
    const providerId = req.body?.providerId;
    const model = typeof req.body?.model === 'string' ? req.body.model : undefined;
    const {
      title,
      sourceMode,
      sourceLabel,
      filesSummary,
      expectations,
      publicProbeResult,
      inventoryItems,
    } = req.body ?? {};

    const resolvedSourceMode = (sourceMode === 'github' || sourceMode === 'url' ? sourceMode : 'zip') as
      | 'zip'
      | 'github'
      | 'url';
    const baseInventory: RawInventoryCandidate[] =
      Array.isArray(inventoryItems) && inventoryItems.length > 0
        ? inventoryItems
        : buildDeterministicInventory({
            sourceMode: resolvedSourceMode,
            filesSummary,
            publicProbeResult,
          });

    const isPublicUrlOnly = resolvedSourceMode === 'url';

    try {
      const outcome = await executeAiWithMode({
        route: '/api/auditor/analyze',
        executionMode,
        providerId,
        model,
        request: {
          contents: `Tu es AI Project Auditor & Repair. Analyse ce projet avec une rigueur chirurgicale.
Titre: ${String(title || 'Projet')}
Mode source: ${resolvedSourceMode}
Source: ${String(sourceLabel || '')}
Attentes globales de l'utilisateur (peuvent être vides — si vides, ne jamais les considérer comme des erreurs):
${typeof expectations === 'string' ? expectations : JSON.stringify(expectations ?? {})}

Inventaire structuré (Site public vs Espace administrateur) avec fonctionnement souhaité optionnel par élément:
${JSON.stringify(baseInventory.slice(0, 45))}

Données observées (fichiers/manifeste ou sonde HTTP publique):
${JSON.stringify({ filesSummary, publicProbeResult })}

RÈGLES D'HONNÊTETÉ ABSOLUES:
1. Dans diagnosticRows, classe chaque élément avec un statut STRICT parmi: "Fonctionnel" | "Partiellement fonctionnel" | "Défectueux" | "Manquant" | "À améliorer" | "Non vérifiable".
2. Dans findings, classe status parmi: "fonctionnel" | "incomplet" | "defaillant" | "absent" | "inverifiable".
3. Si desiredBehavior d'un élément est vide, NE JAMAIS marquer l'élément comme erreur simplement parce que le champ est vide.
4. ${isPublicUrlOnly ? "IMPORTANT: L'entrée est uniquement une URL publique ; tu n'as PAS accès au code backend, aux schémas DB ni à l'espace administrateur privé. Tout élément backend, schéma DB ou espace admin privé DOIT être classé 'Non vérifiable' (et 'inverifiable' dans findings)." : 'Appuie-toi uniquement sur les fichiers, configurations et attentes fournis sans inventer.'}
5. Indique causeCertainty parmi "confirmée" | "probable" | "non vérifiable".`,
          systemInstruction:
            'Tu es un auditeur logiciel principal spécialisé en diagnostic honnête, séparation site public vs espace administrateur et réparation contrôlée. Réponds uniquement en JSON valide en français.',
          thinkingLevel: ThinkingLevel.MEDIUM,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              healthScore: { type: Type.INTEGER },
              summary: { type: Type.STRING },
              sourceHonestyNotice: { type: Type.STRING },
              findings: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    status: { type: Type.STRING },
                    severity: { type: Type.STRING },
                    area: { type: Type.STRING },
                    title: { type: Type.STRING },
                    evidence: { type: Type.STRING },
                    recommendation: { type: Type.STRING },
                  },
                },
              },
              diagnosticRows: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    name: { type: Type.STRING },
                    itemType: { type: Type.STRING },
                    location: { type: Type.STRING },
                    currentBehavior: { type: Type.STRING },
                    desiredBehavior: { type: Type.STRING },
                    status: { type: Type.STRING },
                    problem: { type: Type.STRING },
                    cause: { type: Type.STRING },
                    causeCertainty: { type: Type.STRING },
                    priority: { type: Type.STRING },
                    recommendedFix: { type: Type.STRING },
                    dependencies: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                },
              },
              repairPlan: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    title: { type: Type.STRING },
                    targetArea: { type: Type.STRING },
                    description: { type: Type.STRING },
                    patchPreview: { type: Type.STRING },
                  },
                },
              },
            },
          },
        },
      });

      if (outcome.useLocalDeterministic) {
        const localReport = buildDeterministicDiagnosticReport({
          title: String(title || 'Projet'),
          sourceMode: resolvedSourceMode,
          sourceLabel: String(sourceLabel || ''),
          expectations: typeof expectations === 'string' ? expectations : '',
          inventoryItems: baseInventory,
          publicProbeResult,
        });
        res.json({
          ok: true,
          report: localReport,
          aiMeta: outcome.meta,
          generatedAt: new Date().toISOString(),
        });
        return;
      }

      const cleaned = (outcome.result.text || '{}')
        .trim()
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/```\s*$/i, '')
        .trim();
      const report = JSON.parse(cleaned) as Record<string, unknown>;
      res.json({
        ok: true,
        modelUsed: outcome.meta.modelUsed,
        aiMeta: outcome.meta,
        report,
        generatedAt: new Date().toISOString(),
      });
    } catch (err) {
      if (err instanceof AiProviderError) {
        res.status(err.httpStatus).json({
          error: err.message,
          errorCode: err.errorCode,
          httpStatus: err.httpStatus,
          providerTried: err.providerId,
          modelTried: err.model,
        });
        return;
      }
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Erreur lors de l’audit technique.',
      });
    }
  });

  app.post('/api/auditor/repair-prompt', requireOwnerAuth, aiRateLimiter, async (req: Request, res: Response) => {
    const executionMode: AiExecutionMode = normalizeExecutionMode(req.body?.executionMode);
    const providerId = req.body?.providerId;
    const model = typeof req.body?.model === 'string' ? req.body.model : undefined;
    const { title, approvedSteps, snapshotId } = req.body ?? {};
    if (!Array.isArray(approvedSteps) || approvedSteps.length === 0) {
      res.status(400).json({ error: 'Aucune correction explicitement autorisée par l’utilisateur.' });
      return;
    }

    try {
      const outcome = await executeAiWithMode({
        route: '/api/auditor/repair-prompt',
        executionMode,
        providerId,
        model,
        request: {
          contents: `Tu interviens directement sur mon projet existant « ${String(title || 'Projet')} » (sauvegarde préalable ${String(snapshotId || 'locale')}).
Applique UNIQUEMENT les correctifs autorisés ci-dessous sans casser les modules existants :
${JSON.stringify(approvedSteps)}

Exigences impératives :
- Modifications ciblées fichier par fichier.
- Préservation absolue des données, routes, APIs et styles existants.
- Vérification de compilation, lint et test fonctionnel après correction.
- Procédure de rollback vers ${String(snapshotId || 'la sauvegarde')}.`,
          systemInstruction:
            'Tu es un ingénieur de fiabilité logicielle. Produis un prompt d’exécution impératif et des instructions de patch non régressives en Markdown français.',
          thinkingLevel: ThinkingLevel.LOW,
        },
      });

      if (outcome.useLocalDeterministic) {
        const localPatch = [
          `# PLAN DE RÉPARATION CONTRÔLÉ — ${String(title || 'Projet')}`,
          `Sauvegarde préalable : ${String(snapshotId || 'locale')}`,
          '',
          'Tu interviens directement sur mon projet existant. Préserve toutes les fonctionnalités, routes, styles et données en place.',
          '',
          '## Correctifs autorisés à appliquer',
          ...approvedSteps.map(
            (s: { title?: string; targetArea?: string; description?: string }, i: number) =>
              `${i + 1}. **${s.title || 'Correctif'}** (${s.targetArea || 'module'}) — ${s.description || ''}`
          ),
          '',
          '## Vérification finale & Rollback',
          '- Exécuter build et lint sans erreur.',
          `- En cas d’anomalie, restaurer immédiatement la sauvegarde \`${String(snapshotId || 'locale')}\`.`,
        ].join('\n');

        res.json({
          ok: true,
          patchInstructions: localPatch,
          aiMeta: outcome.meta,
          generatedAt: new Date().toISOString(),
        });
        return;
      }

      res.json({
        ok: true,
        patchInstructions: outcome.result.text || '',
        aiMeta: outcome.meta,
        generatedAt: new Date().toISOString(),
      });
    } catch (err) {
      if (err instanceof AiProviderError) {
        res.status(err.httpStatus).json({
          error: err.message,
          errorCode: err.errorCode,
          httpStatus: err.httpStatus,
          providerTried: err.providerId,
          modelTried: err.model,
        });
        return;
      }
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Erreur lors de la génération du correctif.',
      });
    }
  });

  app.post('/api/auditor/verify-url', requireOwnerAuth, aiRateLimiter, async (req: Request, res: Response) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!rawUrl) {
      res.status(400).json({ error: 'URL requise.' });
      return;
    }
    const validation = await validatePublicOutboundUrl(rawUrl);
    if (!validation.allowed) {
      res.json({ ok: true, reachable: false, message: validation.reason });
      return;
    }

    const started = Date.now();
    try {
      const resp = await fetch(validation.url.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(7000),
      });
      const latencyMs = Date.now() - started;
      const htmlSnippet = resp.ok ? (await resp.text().catch(() => '')).slice(0, 24000) : '';
      const titleMatch = htmlSnippet.match(/<title>([^<]+)<\/title>/i);
      const hasRootDiv = /id=["'](root|app|__next)["']/i.test(htmlSnippet);
      const detectedButtonsCount = (htmlSnippet.match(/<button[\s>]/gi) || []).length;
      const detectedLinksCount = (htmlSnippet.match(/<a[\s>]/gi) || []).length;
      const detectedFormsCount = (htmlSnippet.match(/<form[\s>]/gi) || []).length;

      res.json({
        ok: true,
        reachable: resp.status >= 200 && resp.status < 400,
        httpStatus: resp.status,
        latencyMs,
        pageTitle: titleMatch ? titleMatch[1].trim() : null,
        hasSpaMountPoint: hasRootDiv,
        detectedButtonsCount,
        detectedLinksCount,
        detectedFormsCount,
        honestLimitation:
          'Analyse HTML publique uniquement : le code source backend, la base de données et l’espace administrateur privé ne sont pas inspectables via cette URL.',
        message: `Réponse HTTP ${resp.status} reçue en ${latencyMs} ms.`,
      });
    } catch (err) {
      res.json({
        ok: true,
        reachable: false,
        message: err instanceof Error ? err.message : 'URL inaccessible.',
      });
    }
  });
}
