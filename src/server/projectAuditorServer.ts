import type { Express, NextFunction, Request, Response } from 'express';
import { ThinkingLevel, Type } from '@google/genai';
import type { AiProviderAdapter } from './aiProvider.ts';
import type { OutboundUrlValidator } from './aiProviderTester.ts';

interface AuditorRouteDeps {
  requireOwnerAuth: (req: Request, res: Response, next: NextFunction) => Promise<void>;
  aiRateLimiter: (req: Request, res: Response, next: NextFunction) => void;
  validatePublicOutboundUrl: OutboundUrlValidator;
  aiRegistry: {
    get: (providerId?: unknown) => AiProviderAdapter;
  };
}

export function registerAuditorRoutes(app: Express, deps: AuditorRouteDeps): void {
  const { requireOwnerAuth, aiRateLimiter, validatePublicOutboundUrl, aiRegistry } = deps;

  app.post('/api/auditor/analyze', requireOwnerAuth, aiRateLimiter, async (req: Request, res: Response) => {
    const provider = aiRegistry.get(req.body?.providerId);
    const model = typeof req.body?.model === 'string' ? req.body.model : undefined;
    if (!provider.isConfigured()) {
      res.status(503).json({
        error: 'Clé API IA non configurée côté serveur. Vérifiez les secrets d’environnement.',
      });
      return;
    }

    try {
      const { title, sourceMode, sourceLabel, filesSummary, expectations, publicProbeResult } = req.body ?? {};
      const isPublicUrlOnly = sourceMode === 'url';

      const aiRes = await provider.generate({
        model,
        contents: `Tu es AI Project Auditor & Repair. Analyse ce projet et compare-le aux attentes formulées par l'utilisateur.
Titre: ${String(title || 'Projet')}
Mode source: ${String(sourceMode || 'zip')}
Source: ${String(sourceLabel || '')}
Attentes libres de l'utilisateur (pages, sections, modules, boutons, intégrations):
${typeof expectations === 'string' ? expectations : JSON.stringify(expectations ?? {})}

Données observées (fichiers/manifeste ou sonde HTTP publique):
${JSON.stringify({ filesSummary, publicProbeResult })}

RÈGLES D'HONNÊTETÉ ABSOLUES:
1. Classe chaque constat STRICTEMENT avec un statut parmi: "fonctionnel" | "incomplet" | "defaillant" | "absent" | "inverifiable".
2. ${isPublicUrlOnly ? "IMPORTANT: L'entrée est uniquement une URL publique ; tu n'as PAS accès au code backend ni à la base de données. Tout élément backend, schéma DB ou règle serveur doit être classé 'inverifiable'." : 'Appuie-toi uniquement sur les fichiers et configurations effectivement fournis.'}
3. Propose un plan de réparation priorisé (repairPlan) avec aperçu du correctif ciblé sans réécriture destructrice.`,
        systemInstruction:
          'Tu es un auditeur logiciel principal spécialisé en diagnostic honnête et réparation contrôlée. Réponds uniquement en JSON valide en français.',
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
      });

      const cleaned = (aiRes.text || '{}')
        .trim()
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/```\s*$/i, '')
        .trim();
      const report = JSON.parse(cleaned) as Record<string, unknown>;
      res.json({
        ok: true,
        modelUsed: aiRes.modelUsed,
        report,
        generatedAt: new Date().toISOString(),
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Erreur lors de l’audit technique.',
      });
    }
  });

  app.post('/api/auditor/repair-prompt', requireOwnerAuth, aiRateLimiter, async (req: Request, res: Response) => {
    const provider = aiRegistry.get(req.body?.providerId);
    const model = typeof req.body?.model === 'string' ? req.body.model : undefined;
    if (!provider.isConfigured()) {
      res.status(503).json({
        error: 'Clé API IA non configurée côté serveur.',
      });
      return;
    }

    const { title, approvedSteps, snapshotId } = req.body ?? {};
    if (!Array.isArray(approvedSteps) || approvedSteps.length === 0) {
      res.status(400).json({ error: 'Aucune correction explicitement autorisée par l’utilisateur.' });
      return;
    }

    try {
      const aiRes = await provider.generate({
        model,
        contents: `Génère un plan d'application des correctifs autorisés pour « ${String(title || 'Projet')} » (sauvegarde préalable ${String(snapshotId || 'locale')}).
Correctifs autorisés par l'utilisateur :
${JSON.stringify(approvedSteps)}
Inclure: modifications ciblées uniquement, préservation des modules existants, procédure de vérification post-correction et rollback vers la sauvegarde.`,
        systemInstruction:
          'Tu es un ingénieur de fiabilité logicielle. Produis des instructions de patch non régressives en Markdown français.',
        thinkingLevel: ThinkingLevel.LOW,
      });

      res.json({
        ok: true,
        patchInstructions: aiRes.text || '',
        generatedAt: new Date().toISOString(),
      });
    } catch (err) {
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
        signal: AbortSignal.timeout(6000),
      });
      const latencyMs = Date.now() - started;
      const htmlSnippet = resp.ok ? (await resp.text().catch(() => '')).slice(0, 8000) : '';
      const titleMatch = htmlSnippet.match(/<title>([^<]+)<\/title>/i);
      const hasRootDiv = /id=["'](root|app|__next)["']/i.test(htmlSnippet);
      const detectedButtonsCount = (htmlSnippet.match(/<button[\s>]/gi) || []).length;
      const detectedLinksCount = (htmlSnippet.match(/<a[\s>]/gi) || []).length;

      res.json({
        ok: true,
        reachable: resp.status >= 200 && resp.status < 400,
        httpStatus: resp.status,
        latencyMs,
        pageTitle: titleMatch ? titleMatch[1].trim() : null,
        hasSpaMountPoint: hasRootDiv,
        detectedButtonsCount,
        detectedLinksCount,
        honestLimitation:
          'Analyse HTML publique uniquement : le code source backend, la base de données et les variables serveur privées ne sont pas accessibles via cette URL.',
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
