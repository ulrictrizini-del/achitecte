import type { Express, NextFunction, Request, Response } from 'express';
import { ThinkingLevel, Type } from '@google/genai';
import {
  AiProviderError,
  executeAiWithMode,
  normalizeExecutionMode,
  type AiExecutionMode,
} from './aiProvider.ts';
import type { OutboundUrlValidator } from './aiProviderTester.ts';

interface GrowthRouteDeps {
  requireOwnerAuth: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  aiRateLimiter: (req: Request, res: Response, next: NextFunction) => void;
  validatePublicOutboundUrl: OutboundUrlValidator;
}

function buildDeterministicStrategy(params: {
  projectName: string;
  sector: string;
  operatingMode: 'self' | 'client';
  ownerCountry: string;
  targetCountries: string;
  reachScope: string;
  monthlyBudget: number;
  currency: string;
  platforms: string[];
}) {
  const lowBudget = params.monthlyBudget <= 100;
  return {
    readinessOverview: `Audit de préparation publicitaire pour « ${params.projectName} » (${params.sector || 'Numérique'}) — Mode : ${
      params.operatingMode === 'client' ? 'Prestation Client / Agence' : 'Pour soi-même'
    }, Exploitant : ${params.ownerCountry}, Cible : ${params.targetCountries} (${params.reachScope}).`,
    technicalPriorities: [
      'Viser LCP <= 2,5 s, INP <= 200 ms et CLS <= 0,1 sur mobile et ordinateur.',
      'Vérifier HTTPS strict, balises canonical, meta title/description, OpenGraph et schéma JSON-LD.',
      'Vérifier robots.txt, sitemap.xml et l’absence de redirections ou liens 404 sur les pages de destination.',
      'Assurer un tunnel de conversion rapide avec formulaire/panier testable sur Android et desktop.',
    ],
    legalChecklist: [
      `Adapter les mentions légales, politique de confidentialité et CGV/CGU aux règles applicables entre ${params.ownerCountry} et ${params.targetCountries} (à faire valider par un conseil juridique qualifié).`,
      'Mettre en place un bandeau cookies conforme (Consent Mode v2 en Europe/EEE) avant déclenchement des tags publicitaires.',
      'Vérifier les mentions de prix TTC/HT, délais de rétractation ou d’exécution, et coordonnées réelles de contact.',
    ],
    trackingPlan: [
      'Déployer Google Tag Manager (GTM) + GA4 avec plan de marquage structuré (view_item, generate_lead, begin_checkout, purchase).',
      'Configurer la déduplication événementielle navigateur + serveur (event_id unique entre Meta Pixel et Meta CAPI, TikTok Pixel et Events API).',
      'Standardiser le nommage UTM (utm_source, utm_medium, utm_campaign, utm_content, utm_term).',
    ],
    channelPlan: [
      {
        channel: lowBudget ? 'SEO Local / Google Search Exact' : 'Google Ads (Search + PMax)',
        role: 'Capter la demande intentionniste active.',
        priority: 'Priorité 1',
        recommendedFormat: 'Annonces Search ciblées + page de destination dédiée.',
      },
      {
        channel: 'Meta Ads (Facebook / Instagram)',
        role: 'Création de demande, démonstration visuelle et retargeting.',
        priority: lowBudget ? 'Priorité 2 (retargeting léger)' : 'Priorité 1',
        recommendedFormat: 'Reels verticaux 9:16 + carrousels preuve sociale.',
      },
      {
        channel: 'TikTok Ads / YouTube Ads',
        role: 'Notoriété et hooks vidéo courts orientés problème/solution.',
        priority: 'Priorité 2',
        recommendedFormat: 'Vidéo UGC 15-30 s avec sous-titres.',
      },
      ...(params.platforms.includes('linkedin_ads')
        ? [
            {
              channel: 'LinkedIn Ads',
              role: 'Ciblage B2B par fonction et taille d’entreprise.',
              priority: 'Priorité 2',
              recommendedFormat: 'Single Image / Lead Gen Form.',
            },
          ]
        : []),
    ],
  };
}

function buildDeterministicCampaigns(params: {
  projectName: string;
  offerSummary: string;
  targetCountries: string;
  platforms: string[];
  language: string;
}) {
  const activePlatforms = params.platforms.length > 0 ? params.platforms : ['google_ads', 'meta_facebook', 'tiktok_ads'];
  const offer = params.offerSummary || `Découvrez ${params.projectName}, une solution fiable et rapide.`;

  const campaigns = activePlatforms.slice(0, 6).map((plat) => ({
    platform: plat,
    objective: plat.includes('google') ? 'Génération de leads / Conversions Search' : 'Acquisition & Conversions Web',
    audienceAngle: `Audience ciblée (${params.targetCountries}) en langue ${params.language}`,
    headlines: [
      `${params.projectName} — Passez à l’action dès aujourd’hui`,
      `Gagnez du temps avec ${params.projectName}`,
      `Solution vérifiée pour vos besoins`,
    ],
    descriptions: [
      `${offer.slice(0, 90)}`,
      `Démarrez facilement avec un accompagnement clair et transparent.`,
    ],
    hooks: [
      'Vous perdez encore du temps sur des tâches manuelles évitables ?',
      'Voici comment simplifier votre parcours en moins de 3 minutes.',
    ],
    ctas: ['Demander un devis', 'Découvrir l’offre', 'Démarrer maintenant'],
    videoScript: `[0-3s Hook] Stop ! Voici pourquoi ${params.projectName} change la donne.\n[3-15s Valeur] ${offer.slice(0, 120)}\n[15-25s Preuve & CTA] Testez directement sur notre site dès maintenant.`,
    utmTemplate: `?utm_source=${plat}&utm_medium=cpc&utm_campaign=launch_test&utm_content=var_a`,
    conversionEvent: 'generate_lead / purchase (avec event_id dédupliqué)',
  }));

  return {
    campaigns,
    abTests: [
      {
        hypothesis: 'Une accroche centrée sur le bénéfice mesurable réduit le coût par clic vs une accroche générique.',
        variantA: 'Titre axé bénéfice direct + preuve chiffrée vérifiable',
        variantB: 'Titre axé question problème + urgence modérée',
        primaryMetric: 'CTR & Coût par conversion (CPA)',
      },
      {
        hypothesis: 'Une page de destination dédiée sans menu complexe améliore le taux de conversion.',
        variantA: 'Landing page focalisée 1 CTA au-dessus de la ligne de flottaison',
        variantB: 'Page produit standard avec navigation complète',
        primaryMetric: 'Taux de conversion formulaire / checkout',
      },
    ],
  };
}

export function registerGrowthRoutes(app: Express, deps: GrowthRouteDeps): void {
  const { requireOwnerAuth, aiRateLimiter, validatePublicOutboundUrl } = deps;

  app.post('/api/growth/analyze-url', requireOwnerAuth, aiRateLimiter, async (req: Request, res: Response) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!rawUrl) {
      res.status(400).json({ error: 'Veuillez fournir une URL publique à analyser.' });
      return;
    }

    const validation = await validatePublicOutboundUrl(rawUrl);
    if (!validation.allowed) {
      res.status(400).json({ error: validation.reason });
      return;
    }

    const targetUrl = validation.url;
    const started = Date.now();

    try {
      const resp = await fetch(targetUrl.toString(), {
        method: 'GET',
        redirect: 'follow',
        headers: {
          'User-Agent': 'AIProjectArchitectStudio-GrowthAuditor/1.0',
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        },
        signal: AbortSignal.timeout(9000),
      });
      const ttfbMs = Date.now() - started;
      const html = resp.ok ? (await resp.text().catch(() => '')).slice(0, 120000) : '';
      const htmlLower = html.toLowerCase();

      // Vérifier robots.txt et sitemap.xml sur la même origine validée
      const [robotsOk, sitemapOk] = await Promise.all([
        fetch(new URL('/robots.txt', targetUrl.origin).toString(), {
          method: 'GET',
          signal: AbortSignal.timeout(3500),
        })
          .then((r) => r.ok)
          .catch(() => null),
        fetch(new URL('/sitemap.xml', targetUrl.origin).toString(), {
          method: 'GET',
          signal: AbortSignal.timeout(3500),
        })
          .then((r) => r.ok)
          .catch(() => null),
      ]);

      const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const metaDescMatch = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i);
      const canonicalMatch = html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']*)["']/i);
      const hasViewportMeta = /<meta[^>]+name=["']viewport["']/i.test(html);
      const h1Count = (html.match(/<h1[\s>]/gi) || []).length;
      const hasJsonLd = /type=["']application\/ld\+json["']/i.test(html);
      const linksCount = (html.match(/<a[\s>]/gi) || []).length;

      const imgTags = html.match(/<img\b[^>]*>/gi) || [];
      const imagesWithoutAltCount = imgTags.filter((tag) => !/\balt\s*=\s*["'][^"']+["']/i.test(tag)).length;

      const missingLegalHints: string[] = [];
      if (!htmlLower.includes('mentions') && !htmlLower.includes('legal')) {
        missingLegalHints.push('Lien « Mentions légales » non détecté dans le HTML public.');
      }
      if (!htmlLower.includes('confidential') && !htmlLower.includes('privacy')) {
        missingLegalHints.push('Lien « Politique de confidentialité » non détecté dans le HTML public.');
      }
      if (!htmlLower.includes('cgv') && !htmlLower.includes('cgu') && !htmlLower.includes('terms')) {
        missingLegalHints.push('Lien « CGV / CGU / Conditions » non détecté dans le HTML public.');
      }

      const gtmDetected = /GTM-[A-Z0-9]{4,}/i.test(html);
      const ga4Detected = /\bG-[A-Z0-9]{6,}/i.test(html);
      const googleAdsDetected = /\bAW-[0-9]{6,}/i.test(html);
      const metaPixelDetected = /connect\.facebook\.net|fbq\s*\(/i.test(html);
      const tiktokPixelDetected = /analytics\.tiktok\.com|ttq\.load/i.test(html);
      const microsoftUetDetected = /bat\.bing\.com|uetq/i.test(html);
      const linkedinInsightDetected = /snap\.licdn\.com|_linkedin_partner_id/i.test(html);
      const pinterestTagDetected = /ct\.pinterest\.com|pintrk\s*\(/i.test(html);
      const snapchatPixelDetected = /sc-static\.net\/scevent\.min\.js|snaptr\s*\(/i.test(html);
      const consentModeV2Detected = /gtag\s*\(\s*['"]consent['"]/i.test(html) || /ad_user_data|ad_personalization/i.test(html);

      const commercialFindings: string[] = [];
      if (!titleMatch) commercialFindings.push('Balise <title> absente : impact direct SEO et CTR.');
      if (!metaDescMatch) commercialFindings.push('Meta description absente : les extraits moteurs seront générés automatiquement.');
      if (h1Count === 0) commercialFindings.push('Aucun titre <h1> détecté dans le HTML initial (vérifier si rendu SPA client).');
      if (ttfbMs > 1200) commercialFindings.push(`Temps de réponse initial élevé (${ttfbMs} ms) : optimiser cache CDN/serveur pour préserver le ROAS.`);
      if (!hasViewportMeta) commercialFindings.push('Meta viewport mobile absente : risque critique d’expérience mobile et rejet qualité.');

      const policyWarnings: string[] = [
        'Aucune garantie d’approbation publicitaire automatique : les plateformes (Google, Meta, TikTok) appliquent leurs propres revues éditoriales.',
      ];
      if (!consentModeV2Detected) {
        policyWarnings.push('Google Consent Mode v2 non détecté dans le HTML initial : obligatoire pour le ciblage/mesure publicitaire dans l’EEE/Royaume-Uni.');
      }
      if (missingLegalHints.length > 0) {
        policyWarnings.push('Pages légales incomplètes dans le HTML public : motif fréquent de suspension Merchant Center / Meta Ads.');
      }

      res.json({
        ok: true,
        audit: {
          url: targetUrl.toString(),
          checkedAt: new Date().toISOString(),
          reachable: resp.status >= 200 && resp.status < 400,
          httpStatus: resp.status,
          https: targetUrl.protocol === 'https:',
          ttfbMs,
          htmlSizeBytes: Buffer.byteLength(html, 'utf8'),
          technical: {
            pageTitle: titleMatch ? titleMatch[1].trim() : null,
            metaDescription: metaDescMatch ? metaDescMatch[1].trim() : null,
            canonicalUrl: canonicalMatch ? canonicalMatch[1].trim() : null,
            hasViewportMeta,
            h1Count,
            hasJsonLd,
            robotsTxtPresent: robotsOk,
            sitemapXmlPresent: sitemapOk,
            linksCount,
            imagesWithoutAltCount,
            missingLegalHints,
          },
          tracking: {
            gtmDetected,
            ga4Detected,
            googleAdsDetected,
            metaPixelDetected,
            tiktokPixelDetected,
            microsoftUetDetected,
            linkedinInsightDetected,
            pinterestTagDetected,
            snapchatPixelDetected,
            consentModeV2Detected,
            deduplicationHint:
              'La déduplication serveur (Meta CAPI / TikTok Events API / Google Enhanced Conversions) ne peut pas être prouvée par le seul HTML public : vérifier les logs serveur et Gestionnaire d’événements.',
          },
          commercialFindings,
          policyWarnings,
          honestLimitation:
            'Analyse réalisée exclusivement sur la réponse HTTP/HTML publique (sans exécution navigateur complète ni accès backend/CRM). Pour les SPA rendues côté client, certains tags injectés dynamiquement peuvent nécessiter une vérification dans Google Tag Assistant / Pixel Helper.',
        },
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? `Impossible d’analyser l’URL : ${err.message}` : 'Échec analyse URL.',
      });
    }
  });

  app.post('/api/growth/generate-strategy', requireOwnerAuth, aiRateLimiter, async (req: Request, res: Response) => {
    const executionMode: AiExecutionMode = normalizeExecutionMode(req.body?.executionMode);
    const providerId = req.body?.providerId;
    const model = typeof req.body?.model === 'string' ? req.body.model : undefined;
    const body = req.body ?? {};
    const projectName = String(body.projectName || 'Projet');
    const sector = String(body.sector || 'Numérique');
    const operatingMode = body.operatingMode === 'client' ? 'client' : 'self';
    const ownerCountry = String(body.ownerCountry || 'FR');
    const targetCountries = String(body.targetCountries || 'France / Europe');
    const reachScope = String(body.reachScope || 'national');
    const monthlyBudget = Number(body.monthlyBudget || 0);
    const currency = String(body.currency || 'EUR');
    const platforms = Array.isArray(body.platforms) ? body.platforms.map(String) : [];

    try {
      const outcome = await executeAiWithMode({
        route: '/api/growth/generate-strategy',
        executionMode,
        providerId,
        model,
        request: {
          contents: `Élabore une stratégie complète de préparation publicitaire et de croissance réaliste pour :
Projet : ${projectName} (${sector})
Mode : ${operatingMode === 'client' ? 'Pour quelqu’un d’autre (Client/Agence)' : 'Pour soi-même'}
Profil client éventuel : ${JSON.stringify(body.clientProfile ?? {})}
Pays exploitant : ${ownerCountry} | Zone cible : ${targetCountries} (Portée : ${reachScope})
Budget mensuel indicatif : ${monthlyBudget} ${currency}
Plateformes ciblées : ${platforms.join(', ') || 'À recommander'}
Audit URL éventuel : ${JSON.stringify(body.urlAudit ?? null)}

RÈGLES D'HONNÊTETÉ ABSOLUES :
- Ne garantis JAMAIS l'approbation d'un compte publicitaire ni un chiffre d'affaires garanti.
- N'invente aucun texte de loi : formule des points de vérification conformité à valider selon les pays concernés (${ownerCountry} -> ${targetCountries}).
- Distingue clairement technique, commercial, légal, tracking/déduplication et priorisation des canaux.`,
          systemInstruction:
            'Tu es un directeur Growth & Acquisition senior. Réponds uniquement en JSON valide en français.',
          thinkingLevel: ThinkingLevel.MEDIUM,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              readinessOverview: { type: Type.STRING },
              technicalPriorities: { type: Type.ARRAY, items: { type: Type.STRING } },
              legalChecklist: { type: Type.ARRAY, items: { type: Type.STRING } },
              trackingPlan: { type: Type.ARRAY, items: { type: Type.STRING } },
              channelPlan: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    channel: { type: Type.STRING },
                    role: { type: Type.STRING },
                    priority: { type: Type.STRING },
                    recommendedFormat: { type: Type.STRING },
                  },
                },
              },
            },
          },
        },
      });

      if (outcome.useLocalDeterministic) {
        const strategy = buildDeterministicStrategy({
          projectName,
          sector,
          operatingMode,
          ownerCountry,
          targetCountries,
          reachScope,
          monthlyBudget,
          currency,
          platforms,
        });
        res.json({
          ok: true,
          strategy: { ...strategy, generatedBy: 'offline_engine', generatedAt: new Date().toISOString() },
          aiMeta: outcome.meta,
        });
        return;
      }

      const cleaned = (outcome.result.text || '{}')
        .trim()
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/```\s*$/i, '')
        .trim();
      const parsed = JSON.parse(cleaned) as Record<string, unknown>;
      res.json({
        ok: true,
        strategy: {
          ...parsed,
          generatedBy: `${outcome.meta.providerUsed}:${outcome.meta.modelUsed}`,
          generatedAt: new Date().toISOString(),
        },
        aiMeta: outcome.meta,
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
        error: err instanceof Error ? err.message : 'Erreur génération stratégie publicitaire.',
      });
    }
  });

  app.post('/api/growth/generate-campaigns', requireOwnerAuth, aiRateLimiter, async (req: Request, res: Response) => {
    const executionMode: AiExecutionMode = normalizeExecutionMode(req.body?.executionMode);
    const providerId = req.body?.providerId;
    const model = typeof req.body?.model === 'string' ? req.body.model : undefined;
    const body = req.body ?? {};
    const projectName = String(body.projectName || 'Projet');
    const offerSummary = String(body.offerSummary || '');
    const targetCountries = String(body.targetCountries || 'France');
    const language = String(body.language || 'Français');
    const platforms = Array.isArray(body.platforms) ? body.platforms.map(String) : ['google_ads', 'meta_facebook'];

    try {
      const outcome = await executeAiWithMode({
        route: '/api/growth/generate-campaigns',
        executionMode,
        providerId,
        model,
        request: {
          contents: `Génère un pack complet de campagnes publicitaires prêtes à lancer et de tests A/B pour :
Projet / Offre : ${projectName} — ${offerSummary}
Zone cible : ${targetCountries} | Langue : ${language}
Plateformes sélectionnées : ${platforms.join(', ')}

Pour chaque plateforme (max 6 principales parmi la liste), fournis :
- platform, objective, audienceAngle
- 3 headlines percutantes sans promesse trompeuse
- 2 descriptions claires
- 2 hooks vidéo/visuels
- 3 CTA
- 1 videoScript court (Hook / Problème-Solution / Preuve / CTA)
- 1 utmTemplate complet
- conversionEvent recommandé
Et 3 hypothèses de tests A/B structurées.`,
          systemInstruction:
            'Tu es un media buyer & copywriter senior multi-plateformes. Réponds uniquement en JSON valide.',
          thinkingLevel: ThinkingLevel.MEDIUM,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              campaigns: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    platform: { type: Type.STRING },
                    objective: { type: Type.STRING },
                    audienceAngle: { type: Type.STRING },
                    headlines: { type: Type.ARRAY, items: { type: Type.STRING } },
                    descriptions: { type: Type.ARRAY, items: { type: Type.STRING } },
                    hooks: { type: Type.ARRAY, items: { type: Type.STRING } },
                    ctas: { type: Type.ARRAY, items: { type: Type.STRING } },
                    videoScript: { type: Type.STRING },
                    utmTemplate: { type: Type.STRING },
                    conversionEvent: { type: Type.STRING },
                  },
                },
              },
              abTests: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    hypothesis: { type: Type.STRING },
                    variantA: { type: Type.STRING },
                    variantB: { type: Type.STRING },
                    primaryMetric: { type: Type.STRING },
                  },
                },
              },
            },
          },
        },
      });

      if (outcome.useLocalDeterministic) {
        const pack = buildDeterministicCampaigns({
          projectName,
          offerSummary,
          targetCountries,
          platforms,
          language,
        });
        res.json({
          ok: true,
          campaignsPack: { ...pack, generatedBy: 'offline_engine', generatedAt: new Date().toISOString() },
          aiMeta: outcome.meta,
        });
        return;
      }

      const cleaned = (outcome.result.text || '{}')
        .trim()
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/```\s*$/i, '')
        .trim();
      const parsed = JSON.parse(cleaned) as Record<string, unknown>;
      res.json({
        ok: true,
        campaignsPack: {
          ...parsed,
          generatedBy: `${outcome.meta.providerUsed}:${outcome.meta.modelUsed}`,
          generatedAt: new Date().toISOString(),
        },
        aiMeta: outcome.meta,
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
        error: err instanceof Error ? err.message : 'Erreur génération campagnes publicitaires.',
      });
    }
  });
}
