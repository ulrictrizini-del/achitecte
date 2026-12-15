import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Download,
  FileText,
  Globe2,
  Megaphone,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Target,
  TrendingUp,
} from 'lucide-react';
import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';
import { jsPDF } from 'jspdf';
import { ApiClientError, studioApi } from '../services/apiClient';
import { taskManager } from '../services/taskManager';
import type {
  ContextTransferPayload,
  GrowthBudgetScenario,
  GrowthPlatformStatus,
  StudioProject,
} from '../types/studio';
import { getGlobalAiConfig } from '../utils/aiConfig';
import {
  createDefaultGrowthScenarios,
  createInitialGrowthCenter,
} from '../utils/firestoreNormalizer';

interface GrowthCenterViewProps {
  project: StudioProject;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject) => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
  onTransferContext: (payload: ContextTransferPayload) => void;
}

const PLATFORM_STATUS_OPTIONS: Array<{ value: GrowthPlatformStatus; label: string }> = [
  { value: 'non_configure', label: 'Non configuré' },
  { value: 'manuel', label: 'Manuel (sans API)' },
  { value: 'api_compatible', label: 'API compatible' },
  { value: 'connecte', label: 'Connecté' },
  { value: 'en_attente', label: 'En attente de validation' },
  { value: 'indisponible', label: 'Indisponible' },
];

const SECTOR_POLICY_WARNINGS: Record<string, string[]> = {
  general: [
    'Éviter toute promesse chiffrée absolue (« 100 % garanti », « résultats immédiats »).',
    'Afficher mentions légales, politique de confidentialité et bandeau consentement avant activation des pixels.',
  ],
  finance_crypto: [
    'Finance / Crypto : agréments, avertissements sur les risques de perte en capital et certification annonceur souvent exigés (Google Ads Financial Services, Meta).',
  ],
  sante_bien_etre: [
    'Santé / Bien-être : interdiction des allégations médicales non approuvées, pas de ciblage sur caractéristiques personnelles sensibles.',
  ],
  ecommerce: [
    'E-commerce : prix TTC, frais de livraison, délais d’expédition, politique de retour/rétractation et coordonnées vérifiables obligatoires pour Google Merchant Center.',
  ],
  saas_b2b: [
    'SaaS B2B : transparence sur les tarifs, conditions d’essai ou d’abonnement et conformité RGPD/traitement des données.',
  ],
};

function computeScenarioMetrics(s: GrowthBudgetScenario) {
  const budget = Math.max(0, Number(s.monthlyBudget) || 0);
  const cpc = Math.max(0.05, Number(s.estimatedCpc) || 0.5);
  const convPct = Math.max(0, Number(s.estimatedConversionRatePct) || 0);
  const aov = Math.max(0, Number(s.averageOrderValue) || 0);
  const marginPct = Math.max(0, Math.min(100, Number(s.grossMarginPct) || 0));

  const clicks = Math.round(budget / cpc);
  const conversions = Number(((clicks * convPct) / 100).toFixed(1));
  const revenue = Math.round(conversions * aov);
  const grossMargin = Math.round(revenue * (marginPct / 100));
  const netProfit = grossMargin - budget;
  const roas = budget > 0 ? Number((revenue / budget).toFixed(2)) : 0;
  const roiPct = budget > 0 ? Math.round(((grossMargin - budget) / budget) * 100) : 0;

  return { clicks, conversions, revenue, grossMargin, netProfit, roas, roiPct };
}

function buildBoostGuideMarkdown(project: StudioProject): string {
  const g = project.outputs.growthCenter;
  const activePlatforms = Object.values(g.platforms).filter((p) => p.enabled);
  const lines: string[] = [
    `# GUIDE DE BOOST PUBLICITÉ & CROISSANCE — ${project.framingData.identity.name}`,
    `Mode d’exploitation : ${g.operatingMode === 'client' ? `Pour compte client (${g.clientProfile.clientName || 'Client'})` : 'Pour son propre compte'}`,
    `Zone exploitant : ${g.geography.ownerCountry} | Cible : ${g.geography.targetCountries} (${g.geography.reachScope})`,
    `Devise : ${g.geography.currency} | Langue : ${g.geography.language} | Fuseau : ${g.geography.timezone}`,
    '',
    '## 1. Préparation & Audit Publicitaire',
  ];

  if (g.lastUrlAudit) {
    lines.push(`- URL auditée : ${g.lastUrlAudit.url} (HTTP ${g.lastUrlAudit.httpStatus || 'N/A'}, TTFB ${g.lastUrlAudit.ttfbMs || 'N/A'} ms)`);
    lines.push(`- HTTPS : ${g.lastUrlAudit.https ? 'Oui' : 'Non'} | robots.txt : ${g.lastUrlAudit.technical.robotsTxtPresent ? 'Oui' : 'Non'} | sitemap.xml : ${g.lastUrlAudit.technical.sitemapXmlPresent ? 'Oui' : 'Non'}`);
    lines.push(`- Consent Mode v2 : ${g.lastUrlAudit.tracking.consentModeV2Detected ? 'Détecté' : 'Non détecté'}`);
    lines.push(`- Déduplication : ${g.lastUrlAudit.tracking.deduplicationHint}`);
  } else {
    lines.push(`- Source analysée : Projet Studio (${project.framingData.identity.sector})`);
  }

  if (g.strategySummary) {
    lines.push('', '## 2. Synthèse stratégique', g.strategySummary.readinessOverview);
    lines.push('', '### Priorités techniques & tracking');
    g.strategySummary.technicalPriorities.forEach((p) => lines.push(`- ${p}`));
    lines.push('', '### Checklist légale indicative (à valider localement)');
    g.strategySummary.legalChecklist.forEach((l) => lines.push(`- ${l}`));
    lines.push('', '### Plan de tracking & déduplication');
    g.strategySummary.trackingPlan.forEach((t) => lines.push(`- ${t}`));
  }

  lines.push('', '## 3. Plateformes publicitaires retenues');
  if (activePlatforms.length === 0) {
    lines.push('- Aucune régie activée pour le moment.');
  } else {
    activePlatforms.forEach((p) => {
      lines.push(`- **${p.label}** — Statut : ${p.status} | Compte : ${p.accountId || 'à renseigner'} | Pixel/Tag : ${p.pixelOrTagId || 'à renseigner'} | CAPI serveur : ${p.conversionApiEnabled ? 'Oui' : 'Non'}`);
    });
  }

  lines.push('', '## 4. Scénarios budgétaires (Hypothèses éditables non garanties)');
  g.scenarios.forEach((s) => {
    const m = computeScenarioMetrics(s);
    lines.push(
      `- **${s.label}** (${s.monthlyBudget} ${s.currency}/mois) : ${m.clicks} clics est., ${m.conversions} conv., CA est. ${m.revenue} ${s.currency}, ROAS ${m.roas}x, Bénéfice net est. ${m.netProfit} ${s.currency} (ROI ${m.roiPct}%).`
    );
  });

  if (g.campaignsPack) {
    lines.push('', '## 5. Campagnes, Copies & UTM générés');
    g.campaignsPack.campaigns.forEach((c) => {
      lines.push(`### ${c.platform} — ${c.objective}`);
      lines.push(`- Angle audience : ${c.audienceAngle}`);
      lines.push(`- Titres : ${c.headlines.join(' | ')}`);
      lines.push(`- Descriptions : ${c.descriptions.join(' | ')}`);
      lines.push(`- Script vidéo court : ${c.videoScript}`);
      lines.push(`- UTM : \`${c.utmTemplate}\``);
      lines.push(`- Événement conversion : \`${c.conversionEvent}\``);
    });
  }

  return lines.join('\n');
}

export function GrowthCenterView({
  project,
  onUpdateProject,
  onNotify,
  onTransferContext,
}: GrowthCenterViewProps) {
  const growth = project.outputs.growthCenter || createInitialGrowthCenter();
  const [busy, setBusy] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  const updateGrowth = (patch: Partial<typeof growth>) => {
    onUpdateProject((prev) => ({
      ...prev,
      outputs: {
        ...prev.outputs,
        growthCenter: {
          ...(prev.outputs.growthCenter || createInitialGrowthCenter()),
          ...patch,
          lastUpdatedAt: new Date().toISOString(),
        },
      },
    }));
  };

  const handleAnalyzeUrl = async () => {
    if (!growth.targetUrl.trim()) {
      onNotify('error', 'Veuillez saisir une URL HTTPS publique à inspecter.');
      return;
    }
    const aiCfg = getGlobalAiConfig();
    const { taskId, signal } = taskManager.startTask({
      title: 'Audit publicitaire & tracking d’URL publique',
      moduleId: 'growth_center',
      projectId: project.id,
      projectName: project.name,
      currentStep: `Inspection HTML, robots.txt, sitemap et pixels de ${growth.targetUrl}...`,
      providerSelected: 'server_http',
      modelSelected: 'ssrf_probe',
      executionMode: aiCfg.executionMode,
      onRetry: () => void handleAnalyzeUrl(),
    });
    setBusy('url');
    setAiError(null);
    try {
      taskManager.updateTask(taskId, { status: 'in_progress', progress: 45 });
      const res = await studioApi.analyzeGrowthUrl(growth.targetUrl.trim(), signal);
      updateGrowth({ lastUrlAudit: res.report, auditSourceMode: 'url' });
      taskManager.completeTask(
        taskId,
        res.report.reachable
          ? `URL inspectée (HTTP ${res.report.httpStatus}, TTFB ${res.report.ttfbMs} ms).`
          : 'Inspection terminée : URL injoignable ou bloquée.'
      );
      onNotify(
        res.report.reachable ? 'success' : 'error',
        res.report.reachable
          ? `Audit réel terminé (HTTP ${res.report.httpStatus} · TTFB ${res.report.ttfbMs} ms).`
          : `URL non atteignable (${res.report.commercialFindings[0] || 'vérifiez l’adresse'}).`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur audit URL.';
      taskManager.failTask(taskId, msg);
      setAiError(msg);
      onNotify('error', msg);
    } finally {
      setBusy(null);
    }
  };

  const handleGenerateStrategy = async () => {
    const aiCfg = getGlobalAiConfig();
    const { taskId, signal } = taskManager.startTask({
      title: 'Stratégie de préparation & croissance publicitaire',
      moduleId: 'growth_center',
      projectId: project.id,
      projectName: project.name,
      currentStep: 'Analyse du marché, conformité géographique et plan de tracking...',
      providerSelected: aiCfg.providerId,
      modelSelected: aiCfg.model,
      executionMode: aiCfg.executionMode,
      onRetry: () => void handleGenerateStrategy(),
    });
    setBusy('strategy');
    setAiError(null);
    try {
      taskManager.updateTask(taskId, { status: 'in_progress', progress: 40 });
      const res = await studioApi.generateGrowthStrategy(
        {
          framingData: project.framingData,
          growthConfig: growth,
          urlAudit: growth.lastUrlAudit,
        },
        signal
      );
      const strategy = res.strategy as NonNullable<typeof growth.strategySummary>;
      updateGrowth({
        strategySummary: strategy,
        boostGuideMarkdown: buildBoostGuideMarkdown({
          ...project,
          outputs: {
            ...project.outputs,
            growthCenter: { ...growth, strategySummary: strategy },
          },
        }),
      });
      taskManager.completeTask(taskId, 'Stratégie de préparation publicitaire générée.', {
        providerUsed: res.aiMeta?.providerUsed,
        modelUsed: res.aiMeta?.modelUsed,
        fallbackUsed: res.aiMeta?.fallbackUsed,
        fallbackReason: res.aiMeta?.fallbackReason,
      });
      onNotify('success', 'Stratégie de préparation publicitaire générée et enregistrée.');
    } catch (err) {
      const msg =
        err instanceof ApiClientError
          ? `[HTTP ${err.httpStatus}] ${err.message}`
          : err instanceof Error
          ? err.message
          : 'Erreur génération stratégie.';
      taskManager.failTask(taskId, msg);
      setAiError(msg);
      onNotify('error', msg);
    } finally {
      setBusy(null);
    }
  };

  const handleGenerateCampaigns = async () => {
    const aiCfg = getGlobalAiConfig();
    const { taskId, signal } = taskManager.startTask({
      title: 'Génération des campagnes, copies A/B & UTMs',
      moduleId: 'growth_center',
      projectId: project.id,
      projectName: project.name,
      currentStep: 'Création des variantes publicitaires, hooks vidéo et plans de test A/B...',
      providerSelected: aiCfg.providerId,
      modelSelected: aiCfg.model,
      executionMode: aiCfg.executionMode,
      onRetry: () => void handleGenerateCampaigns(),
    });
    setBusy('campaigns');
    setAiError(null);
    try {
      taskManager.updateTask(taskId, { status: 'in_progress', progress: 45 });
      const res = await studioApi.generateGrowthCampaigns(
        {
          framingData: project.framingData,
          growthConfig: growth,
        },
        signal
      );
      const campaignsPack = res.campaignsPack as NonNullable<typeof growth.campaignsPack>;
      const nextMd = buildBoostGuideMarkdown({
        ...project,
        outputs: {
          ...project.outputs,
          growthCenter: { ...growth, campaignsPack },
        },
      });
      updateGrowth({ campaignsPack, boostGuideMarkdown: nextMd });
      taskManager.completeTask(taskId, `${campaignsPack.campaigns?.length || 0} campagne(s) générée(s).`, {
        copyText: nextMd,
        providerUsed: res.aiMeta?.providerUsed,
        modelUsed: res.aiMeta?.modelUsed,
        fallbackUsed: res.aiMeta?.fallbackUsed,
        fallbackReason: res.aiMeta?.fallbackReason,
      });
      onNotify('success', 'Pack de campagnes, copies A/B, scripts vidéo et UTMs généré.');
    } catch (err) {
      const msg =
        err instanceof ApiClientError
          ? `[HTTP ${err.httpStatus}] ${err.message}`
          : err instanceof Error
          ? err.message
          : 'Erreur génération campagnes.';
      taskManager.failTask(taskId, msg);
      setAiError(msg);
      onNotify('error', msg);
    } finally {
      setBusy(null);
    }
  };

  const handleExportMarkdown = () => {
    const md = buildBoostGuideMarkdown(project);
    updateGrowth({ boostGuideMarkdown: md });
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `guide-boost-${project.id}.md`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('success', 'Guide de Boost exporté en Markdown.');
  };

  const handleExportPdf = () => {
    const md = buildBoostGuideMarkdown(project);
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    const lines = doc.splitTextToSize(md, 515);
    let y = 45;
    doc.setFontSize(10);
    for (const line of lines) {
      if (y > 780) {
        doc.addPage();
        y = 45;
      }
      doc.text(line, 40, y);
      y += 14;
    }
    doc.save(`guide-boost-${project.id}.pdf`);
    onNotify('success', 'Guide de Boost exporté en PDF.');
  };

  const handleExportDocx = async () => {
    const md = buildBoostGuideMarkdown(project);
    const paragraphs = md.split('\n').map((line) => {
      if (line.startsWith('# ')) {
        return new Paragraph({ text: line.slice(2), heading: HeadingLevel.HEADING_1 });
      }
      if (line.startsWith('## ')) {
        return new Paragraph({ text: line.slice(3), heading: HeadingLevel.HEADING_2 });
      }
      return new Paragraph({ children: [new TextRun(line)] });
    });
    const docxDoc = new Document({ sections: [{ children: paragraphs }] });
    const blob = await Packer.toBlob(docxDoc);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `guide-boost-${project.id}.docx`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('success', 'Guide de Boost exporté en DOCX.');
  };

  const enabledPlatformCount = Object.values(growth.platforms).filter((p) => p.enabled).length;

  return (
    <div className="space-y-6 max-w-6xl">
      {/* En-tête & Mode d'exploitation */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Megaphone className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              Centre Publicité et Croissance (Multi-Régies, Tracking, Budget & Campagnes)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Préparez vos lancements publicitaires pour votre propre activité ou pour un client, auditez une URL publique ou votre projet Studio, pilotez vos budgets sans promesse mensongère et exportez votre Guide de Boost.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() =>
                onTransferContext({
                  sourceModule: 'growth_center',
                  targetModule: 'prompts',
                  title: 'Injecter le plan de tracking & SEO/Ads dans le Générateur de Prompts',
                  summary: `Zone cible : ${growth.geography.targetCountries} (${growth.geography.currency}), ${enabledPlatformCount} régie(s) activée(s).`,
                  previewText: buildBoostGuideMarkdown(project).slice(0, 1400),
                  data: { growthSummary: buildBoostGuideMarkdown(project).slice(0, 2500) },
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold min-h-[38px]"
            >
              <ArrowRight className="w-3.5 h-3.5" />
              Transférer vers Prompts
            </button>
          </div>
        </div>

        {/* Sélecteur Mode Soi-même vs Client */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => updateGrowth({ operatingMode: 'self' })}
            className={`text-left rounded-xl border p-3.5 transition ${
              growth.operatingMode === 'self'
                ? 'border-sky-500 bg-sky-50 dark:bg-sky-500/10'
                : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60'
            }`}
          >
            <p className="text-xs font-bold text-slate-900 dark:text-white">
              Mode 1 — Exploiter pour moi-même
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Utilise directement l’identité, le secteur et le cadrage de votre projet « {project.framingData.identity.name} ».
            </p>
          </button>
          <button
            type="button"
            onClick={() => updateGrowth({ operatingMode: 'client' })}
            className={`text-left rounded-xl border p-3.5 transition ${
              growth.operatingMode === 'client'
                ? 'border-sky-500 bg-sky-50 dark:bg-sky-500/10'
                : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60'
            }`}
          >
            <p className="text-xs font-bold text-slate-900 dark:text-white">
              Mode 2 — Exploiter pour un client / projet tiers
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Fiche dédiée : client, domaine, pages gérées, comptes pub et résumé de l’offre client.
            </p>
          </button>
        </div>

        {growth.operatingMode === 'client' && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Nom du client / marque</label>
              <input
                type="text"
                value={growth.clientProfile.clientName}
                onChange={(e) =>
                  updateGrowth({
                    clientProfile: { ...growth.clientProfile, clientName: e.target.value },
                  })
                }
                placeholder="Ex. Clinique Horizon"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white min-h-[40px]"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Domaine principal</label>
              <input
                type="text"
                value={growth.clientProfile.domain}
                onChange={(e) =>
                  updateGrowth({
                    clientProfile: { ...growth.clientProfile, domain: e.target.value },
                  })
                }
                placeholder="https://client-exemple.com"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white min-h-[40px]"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Référence compte pub / BM</label>
              <input
                type="text"
                value={growth.clientProfile.adAccountRef}
                onChange={(e) =>
                  updateGrowth({
                    clientProfile: { ...growth.clientProfile, adAccountRef: e.target.value },
                  })
                }
                placeholder="Ex. BM-12345 / MCC-9876"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white min-h-[40px]"
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Offre & pages gérées</label>
              <input
                type="text"
                value={growth.clientProfile.offerSummary}
                onChange={(e) =>
                  updateGrowth({
                    clientProfile: { ...growth.clientProfile, offerSummary: e.target.value },
                  })
                }
                placeholder="Produit/service promu, panier moyen, argumentaire principal..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white min-h-[40px]"
              />
            </div>
          </div>
        )}

        {/* Géolocalisation & Zone de Chalandise */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Pays de l’exploitant</label>
            <input
              type="text"
              value={growth.geography.ownerCountry}
              onChange={(e) =>
                updateGrowth({ geography: { ...growth.geography, ownerCountry: e.target.value } })
              }
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-white min-h-[40px]"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Pays cibles (diffusion pub)</label>
            <input
              type="text"
              value={growth.geography.targetCountries}
              onChange={(e) =>
                updateGrowth({ geography: { ...growth.geography, targetCountries: e.target.value } })
              }
              placeholder="France, Canada, Côte d’Ivoire..."
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-white min-h-[40px]"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Régions ou villes cibles</label>
            <input
              type="text"
              value={growth.geography.targetRegionsOrCities}
              onChange={(e) =>
                updateGrowth({
                  geography: { ...growth.geography, targetRegionsOrCities: e.target.value },
                })
              }
              placeholder="Île-de-France, Lyon, Douala, Montréal..."
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-white min-h-[40px]"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Portée géographique</label>
            <select
              value={growth.geography.reachScope}
              onChange={(e) =>
                updateGrowth({
                  geography: {
                    ...growth.geography,
                    reachScope: e.target.value as 'local' | 'national' | 'international',
                  },
                })
              }
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-white min-h-[40px]"
            >
              <option value="local">Locale (ville / zone de chalandise)</option>
              <option value="national">Nationale</option>
              <option value="international">Internationale / Multi-pays</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Devise / Langue</label>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={growth.geography.currency}
                onChange={(e) =>
                  updateGrowth({
                    geography: { ...growth.geography, currency: e.target.value.toUpperCase() },
                  })
                }
                placeholder="EUR"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-white min-h-[40px]"
              />
              <input
                type="text"
                value={growth.geography.language}
                onChange={(e) =>
                  updateGrowth({
                    geography: { ...growth.geography, language: e.target.value },
                  })
                }
                placeholder="fr-FR"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-white min-h-[40px]"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Sensibilité secteur (Conformité Ads)</label>
            <select
              value={growth.sectorPolicyFocus}
              onChange={(e) => updateGrowth({ sectorPolicyFocus: e.target.value })}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-white min-h-[40px]"
            >
              <option value="general">Général / Services standards</option>
              <option value="ecommerce">E-commerce & Produits physiques</option>
              <option value="saas_b2b">SaaS / Logiciel B2B</option>
              <option value="finance_crypto">Finance / Paiement / Crypto</option>
              <option value="sante_bien_etre">Santé / Bien-être / Cosmétique</option>
            </select>
          </div>
        </div>
      </section>

      {/* Mode A (Projet) vs Mode B (URL Publique) & Préparation Publicitaire */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Globe2 className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            Source d’audit : Mode A (Projet Studio) ou Mode B (URL publique)
          </h3>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => updateGrowth({ auditSourceMode: 'project' })}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium min-h-[36px] ${
                growth.auditSourceMode === 'project'
                  ? 'bg-sky-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              Mode A : Projet Studio
            </button>
            <button
              type="button"
              onClick={() => updateGrowth({ auditSourceMode: 'url' })}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium min-h-[36px] ${
                growth.auditSourceMode === 'url'
                  ? 'bg-sky-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              Mode B : URL publique
            </button>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="url"
            value={growth.targetUrl}
            onChange={(e) => updateGrowth({ targetUrl: e.target.value })}
            placeholder="https://votre-site-public.com (Mode B : inspection HTML, SEO, robots.txt, sitemap, Consent Mode & pixels)"
            className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-white min-h-[40px]"
          />
          <button
            type="button"
            onClick={() => void handleAnalyzeUrl()}
            disabled={busy === 'url'}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-xs font-semibold min-h-[40px]"
          >
            <Search className="w-3.5 h-3.5" />
            {busy === 'url' ? 'Inspection...' : 'Auditer l’URL publique'}
          </button>
        </div>

        {growth.lastUrlAudit && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 p-4 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-900 dark:text-white">
                Résultat d’inspection : {growth.lastUrlAudit.url}
              </span>
              <span
                className={`rounded px-2 py-0.5 text-[11px] font-mono font-semibold ${
                  growth.lastUrlAudit.reachable
                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                    : 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                }`}
              >
                {growth.lastUrlAudit.reachable
                  ? `HTTP ${growth.lastUrlAudit.httpStatus} · TTFB ${growth.lastUrlAudit.ttfbMs} ms`
                  : 'Injoignable'}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-1">
                <p className="font-bold text-slate-900 dark:text-white">Technique & SEO</p>
                <p>HTTPS : {growth.lastUrlAudit.https ? 'Oui' : 'Non'}</p>
                <p>robots.txt : {growth.lastUrlAudit.technical.robotsTxtPresent ? 'Présent' : 'Absent'}</p>
                <p>sitemap.xml : {growth.lastUrlAudit.technical.sitemapXmlPresent ? 'Présent' : 'Absent'}</p>
                <p>Viewport mobile : {growth.lastUrlAudit.technical.hasViewportMeta ? 'Oui' : 'Non'}</p>
                <p>JSON-LD : {growth.lastUrlAudit.technical.hasJsonLd ? 'Présent' : 'Absent'}</p>
                <p>H1 : {growth.lastUrlAudit.technical.h1Count} · Images sans alt : {growth.lastUrlAudit.technical.imagesWithoutAltCount}</p>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-1">
                <p className="font-bold text-slate-900 dark:text-white">Tracking & Consentement</p>
                <p>GTM : {growth.lastUrlAudit.tracking.gtmDetected ? 'Détecté' : 'Non'}</p>
                <p>GA4 : {growth.lastUrlAudit.tracking.ga4Detected ? 'Détecté' : 'Non'}</p>
                <p>Google Ads : {growth.lastUrlAudit.tracking.googleAdsDetected ? 'Détecté' : 'Non'}</p>
                <p>Meta Pixel : {growth.lastUrlAudit.tracking.metaPixelDetected ? 'Détecté' : 'Non'}</p>
                <p>TikTok / LinkedIn : {growth.lastUrlAudit.tracking.tiktokPixelDetected ? 'TikTok ' : ''}{growth.lastUrlAudit.tracking.linkedinInsightDetected ? 'LinkedIn' : (!growth.lastUrlAudit.tracking.tiktokPixelDetected ? 'Aucun' : '')}</p>
                <p>Consent Mode v2 : {growth.lastUrlAudit.tracking.consentModeV2Detected ? 'Oui' : 'Non détecté'}</p>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-1">
                <p className="font-bold text-slate-900 dark:text-white">Pages légales & Limites</p>
                <p>
                  {growth.lastUrlAudit.technical.missingLegalHints.length > 0
                    ? growth.lastUrlAudit.technical.missingLegalHints.join(' ; ')
                    : 'Liens légaux de base repérés dans le HTML.'}
                </p>
                <p className="text-[11px] text-amber-700 dark:text-amber-300 pt-1">
                  {growth.lastUrlAudit.honestLimitation}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Avertissements de conformité secteur */}
        <div className="rounded-xl border border-amber-300 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200 space-y-1">
          <p className="font-semibold flex items-center gap-1.5">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            Points de vigilance politiques publicitaires & conformité ({growth.geography.targetCountries})
          </p>
          {(SECTOR_POLICY_WARNINGS[growth.sectorPolicyFocus] || SECTOR_POLICY_WARNINGS.general).map((w, i) => (
            <p key={i}>• {w}</p>
          ))}
        </div>
      </section>

      {/* Gestionnaire des 13 plateformes publicitaires */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Target className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              Gestionnaire des Régies & Plateformes Publicitaires ({enabledPlatformCount} activée{enabledPlatformCount > 1 ? 's' : ''})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Statuts réels sans connexion inventée : renseignez vos comptes, identifiants pixel/tag et activez Conversion API (CAPI) côté serveur pour la déduplication.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {Object.values(growth.platforms).map((plat) => (
            <div
              key={plat.platformId}
              className={`rounded-xl border p-3.5 space-y-2.5 text-xs ${
                plat.enabled
                  ? 'border-sky-500/50 bg-sky-50/40 dark:bg-sky-500/5'
                  : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-900 dark:text-white">{plat.label}</span>
                <button
                  type="button"
                  onClick={() =>
                    updateGrowth({
                      platforms: {
                        ...growth.platforms,
                        [plat.platformId]: { ...plat, enabled: !plat.enabled },
                      },
                    })
                  }
                  className={`px-2.5 py-1 rounded text-[11px] font-semibold min-h-[30px] ${
                    plat.enabled
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {plat.enabled ? 'Activée' : 'Activer'}
                </button>
              </div>

              <select
                value={plat.status}
                onChange={(e) =>
                  updateGrowth({
                    platforms: {
                      ...growth.platforms,
                      [plat.platformId]: {
                        ...plat,
                        status: e.target.value as GrowthPlatformStatus,
                      },
                    },
                  })
                }
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
              >
                {PLATFORM_STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    Statut : {opt.label}
                  </option>
                ))}
              </select>

              {plat.enabled && (
                <div className="space-y-2 pt-1">
                  <input
                    type="text"
                    value={plat.accountId}
                    onChange={(e) =>
                      updateGrowth({
                        platforms: {
                          ...growth.platforms,
                          [plat.platformId]: { ...plat, accountId: e.target.value },
                        },
                      })
                    }
                    placeholder="ID Compte pub (facultatif)"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-[11px] font-mono text-slate-900 dark:text-white"
                  />
                  <input
                    type="text"
                    value={plat.pixelOrTagId}
                    onChange={(e) =>
                      updateGrowth({
                        platforms: {
                          ...growth.platforms,
                          [plat.platformId]: { ...plat, pixelOrTagId: e.target.value },
                        },
                      })
                    }
                    placeholder="ID Pixel / Tag (ex. GTM-..., AW-..., Pixel...)"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-[11px] font-mono text-slate-900 dark:text-white"
                  />
                  <label className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={plat.conversionApiEnabled}
                      onChange={(e) =>
                        updateGrowth({
                          platforms: {
                            ...growth.platforms,
                            [plat.platformId]: { ...plat, conversionApiEnabled: e.target.checked },
                          },
                        })
                      }
                    />
                    Conversion API serveur (CAPI + event_id)
                  </label>
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Calculateur budgétaire éditable sur 3 scénarios */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              Calculateur Budgétaire Éditable (3 Scénarios — Distinction stricte CA / ROAS / ROI / Bénéfice Net)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Modifiez directement vos hypothèses (CPC, taux de conversion, panier moyen, marge brute) pour simuler chaque palier sans chiffre inventé ni promesse garantie.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              updateGrowth({
                scenarios: createDefaultGrowthScenarios(
                  growth.geography.currency,
                  project.framingData.marketing.monthlyAdBudget || 300
                ),
              })
            }
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-200 min-h-[36px]"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Réinitialiser les 3 scénarios
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {growth.scenarios.map((scen, idx) => {
            const m = computeScenarioMetrics(scen);
            const updateScen = (patch: Partial<GrowthBudgetScenario>) => {
              const next = growth.scenarios.map((item, i) => (i === idx ? { ...item, ...patch } : item));
              updateGrowth({ scenarios: next });
            };
            return (
              <div
                key={scen.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 p-4 space-y-3 text-xs"
              >
                <p className="font-bold text-slate-900 dark:text-white">{scen.label}</p>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-500">Budget/mois ({growth.geography.currency})</label>
                    <input
                      type="number"
                      min={0}
                      value={scen.monthlyBudget}
                      onChange={(e) => updateScen({ monthlyBudget: Number(e.target.value) || 0 })}
                      className="w-full rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 font-mono text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500">CPC estimé</label>
                    <input
                      type="number"
                      step="0.05"
                      min={0.05}
                      value={scen.estimatedCpc}
                      onChange={(e) => updateScen({ estimatedCpc: Number(e.target.value) || 0.1 })}
                      className="w-full rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 font-mono text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500">Taux conv. (%)</label>
                    <input
                      type="number"
                      step="0.1"
                      min={0.1}
                      value={scen.estimatedConversionRatePct}
                      onChange={(e) =>
                        updateScen({ estimatedConversionRatePct: Number(e.target.value) || 0.1 })
                      }
                      className="w-full rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 font-mono text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500">Panier moyen</label>
                    <input
                      type="number"
                      min={1}
                      value={scen.averageOrderValue}
                      onChange={(e) => updateScen({ averageOrderValue: Number(e.target.value) || 1 })}
                      className="w-full rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 font-mono text-slate-900 dark:text-white"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-[11px] text-slate-500">Marge brute avant pub (%)</label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={scen.grossMarginPct}
                      onChange={(e) => updateScen({ grossMarginPct: Number(e.target.value) || 1 })}
                      className="w-full rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 font-mono text-slate-900 dark:text-white"
                    />
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-1 font-mono text-[11px]">
                  <p>Clics estimés : <strong>{m.clicks}</strong> · Conversions est. : <strong>{m.conversions}</strong></p>
                  <p>Chiffre d’affaires (CA est.) : <strong>{m.revenue} {growth.geography.currency}</strong></p>
                  <p>Marge brute est. : <strong>{m.grossMargin} {growth.geography.currency}</strong></p>
                  <p className={m.netProfit >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                    Bénéfice net est. (après pub) : <strong>{m.netProfit} {growth.geography.currency}</strong>
                  </p>
                  <p>ROAS est. : <strong>{m.roas}x</strong> · ROI net est. : <strong>{m.roiPct}%</strong></p>
                </div>

                <p className="text-[10px] text-slate-500 dark:text-slate-400">
                  Phase : Test {scen.testSharePct}% · Validation {scen.validationSharePct}% · Optim. {scen.optimizationSharePct}% · Scaling {scen.scalingSharePct}% · Réserve {scen.reserveSharePct}%
                </p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Génération Stratégie, Campagnes A/B, Scripts Vidéo & Export Guide de Boost */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              Stratégie Publicitaire, Campagnes A/B, Scripts Vidéo & Guide de Boost
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Toutes les générations respectent le mode IA global configuré dans Diagnostic IA / Paramètres.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleGenerateStrategy()}
              disabled={busy !== null}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold min-h-[40px]"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {busy === 'strategy' ? 'Génération...' : 'Générer stratégie'}
            </button>
            <button
              type="button"
              onClick={() => void handleGenerateCampaigns()}
              disabled={busy !== null}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold min-h-[40px]"
            >
              <Megaphone className="w-3.5 h-3.5" />
              {busy === 'campaigns' ? 'Génération...' : 'Générer campagnes & A/B'}
            </button>
          </div>
        </div>

        {aiError && (
          <div className="rounded-xl border border-rose-300 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 p-3 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{aiError}</span>
          </div>
        )}

        {growth.strategySummary && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 space-y-3 text-xs">
            <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              Synthèse de préparation publicitaire
            </p>
            <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
              {growth.strategySummary.readinessOverview}
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <p className="font-semibold text-sky-700 dark:text-sky-300 mb-1">Priorités techniques</p>
                <ul className="list-disc pl-4 space-y-1 text-slate-600 dark:text-slate-300">
                  {growth.strategySummary.technicalPriorities.map((x, i) => (
                    <li key={i}>{x}</li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="font-semibold text-amber-700 dark:text-amber-300 mb-1">Checklist légale</p>
                <ul className="list-disc pl-4 space-y-1 text-slate-600 dark:text-slate-300">
                  {growth.strategySummary.legalChecklist.map((x, i) => (
                    <li key={i}>{x}</li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="font-semibold text-emerald-700 dark:text-emerald-300 mb-1">Plan tracking & CAPI</p>
                <ul className="list-disc pl-4 space-y-1 text-slate-600 dark:text-slate-300">
                  {growth.strategySummary.trackingPlan.map((x, i) => (
                    <li key={i}>{x}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        )}

        {growth.campaignsPack && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {growth.campaignsPack.campaigns.map((camp, i) => (
                <div
                  key={i}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 space-y-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-900 dark:text-white">{camp.platform}</span>
                    <span className="rounded bg-sky-100 dark:bg-sky-500/20 px-2 py-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                      {camp.objective}
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300">
                    <strong>Angle :</strong> {camp.audienceAngle}
                  </p>
                  <p className="text-slate-600 dark:text-slate-300">
                    <strong>Titres :</strong> {camp.headlines.join(' · ')}
                  </p>
                  <p className="text-slate-600 dark:text-slate-300">
                    <strong>Script vidéo :</strong> {camp.videoScript}
                  </p>
                  <p className="font-mono text-[11px] bg-white dark:bg-slate-900 rounded p-2 text-emerald-700 dark:text-emerald-300 break-all">
                    {camp.utmTemplate}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={handleExportMarkdown}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 min-h-[38px]"
          >
            <Download className="w-3.5 h-3.5" />
            Exporter Guide de Boost (.md)
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 min-h-[38px]"
          >
            <FileText className="w-3.5 h-3.5" />
            Exporter PDF
          </button>
          <button
            type="button"
            onClick={() => void handleExportDocx()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 min-h-[38px]"
          >
            <FileText className="w-3.5 h-3.5" />
            Exporter DOCX
          </button>
        </div>
      </section>
    </div>
  );
}
