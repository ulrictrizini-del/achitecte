import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import { Document, Packer, Paragraph, TextRun } from 'docx';
import JSZip from 'jszip';
import { buildSixteenDeliverables, offlineGenerateMarketing } from '../engines/studioEngine';
import { ApiClientError, studioApi } from '../services/apiClient';
import { taskManager } from '../services/taskManager';
import {
  CatalogItem,
  ContextTransferPayload,
  MarketingOutput,
  ProjectRecord,
} from '../types/studio';
import { getEffectiveAiConfig } from '../utils/aiConfig';
import { generateMermaidArchitecture } from './ArchitectureDiagramCard';
import { normalizeProjectRecord } from '../utils/firestoreNormalizer';

interface MarketingAndDossierViewProps {
  project: ProjectRecord;
  mode: 'marketing' | 'dossier';
  isOnline: boolean;
  adminCatalog: CatalogItem[];
  onChangeProject: (updated: ProjectRecord) => void;
  onSaveProject: (updated: ProjectRecord) => Promise<void> | void;
  onTransferContext?: (payload: ContextTransferPayload) => void;
}

export const MarketingAndDossierView: React.FC<MarketingAndDossierViewProps> = ({
  project,
  mode,
  isOnline,
  onChangeProject,
  onSaveProject,
  onTransferContext,
}) => {
  const [busy, setBusy] = useState(false);
  const [selectedDocIndex, setSelectedDocIndex] = useState(1);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const deliverables = useMemo(() => buildSixteenDeliverables(project), [project]);
  const activeDeliverable =
    deliverables.find((d) => d.index === selectedDocIndex) || deliverables[0];

  const handleGenerateMarketing = async () => {
    const aiCfg = getEffectiveAiConfig(project);
    const { taskId, signal } = taskManager.startTask({
      title: 'Génération stratégie SEO & Marketing',
      moduleId: 'growth_center',
      projectId: project.id,
      projectName: project.name,
      currentStep: 'Analyse positionnement, mots-clés et acquisition...',
      providerSelected: aiCfg.providerId,
      modelSelected: aiCfg.model,
      executionMode: aiCfg.executionMode,
      onRetry: () => void handleGenerateMarketing(),
    });

    setBusy(true);
    setNotice(null);
    try {
      taskManager.updateTask(taskId, { status: 'in_progress', progress: 45 });
      let mkt: MarketingOutput;
      let usedMeta: { providerUsed?: string; modelUsed?: string; fallbackUsed?: boolean; fallbackReason?: string } = {};

      if (!isOnline || aiCfg.executionMode === 'local') {
        mkt = offlineGenerateMarketing(project.framingData);
        usedMeta = { providerUsed: 'local_engine', modelUsed: 'deterministic_v1', fallbackUsed: false };
      } else {
        const res = await studioApi.generateMarketing(
          {
            providerId: aiCfg.providerId,
            model: aiCfg.model,
            executionMode: aiCfg.executionMode,
            customBaseUrl: aiCfg.customBaseUrl,
            framingData: project.framingData,
          },
          signal
        );
        if (res.useLocalDeterministic) {
          mkt = offlineGenerateMarketing(project.framingData);
          usedMeta = {
            providerUsed: 'local_engine',
            modelUsed: 'deterministic_v1',
            fallbackUsed: true,
            fallbackReason: res.aiMeta?.fallbackReason,
          };
        } else {
          mkt = res as unknown as MarketingOutput;
          usedMeta = {
            providerUsed: res.aiMeta?.providerUsed,
            modelUsed: res.aiMeta?.modelUsed,
            fallbackUsed: res.aiMeta?.fallbackUsed,
            fallbackReason: res.aiMeta?.fallbackReason,
          };
        }
      }

      const next = normalizeProjectRecord(
        {
          ...project,
          outputs: { ...project.outputs, marketing: mkt },
          updatedAt: new Date().toISOString(),
        },
        project.ownerId
      );
      onChangeProject(next);
      await onSaveProject(next);
      const okMsg = usedMeta.fallbackUsed
        ? `Stratégie SEO & Marketing générée avec repli signalé (${usedMeta.fallbackReason || usedMeta.providerUsed}).`
        : 'Stratégie SEO & Marketing générée et sauvegardée.';
      taskManager.completeTask(taskId, okMsg, usedMeta);
      setNotice({ type: 'success', text: okMsg });
    } catch (err) {
      const msg =
        err instanceof ApiClientError
          ? `[HTTP ${err.httpStatus}] ${err.message}`
          : err instanceof Error
          ? err.message
          : 'Erreur IA lors de la génération marketing.';
      taskManager.failTask(taskId, msg);
      setNotice({ type: 'error', text: msg });
    } finally {
      setBusy(false);
    }
  };

  const handleExportFullPdf = () => {
    const pdf = new jsPDF({ unit: 'pt', format: 'a4' });
    const fullText = deliverables.map((d) => `${d.title}\n${'-'.repeat(40)}\n${d.content}`).join('\n\n');
    const lines = pdf.splitTextToSize(fullText, 515);
    let y = 48;
    for (const line of lines) {
      if (y > 790) {
        pdf.addPage();
        y = 48;
      }
      pdf.text(String(line), 40, y);
      y += 14;
    }
    pdf.save(`${project.id}-dossier-16-docs.pdf`);
  };

  const handleExportFullDocx = async () => {
    const paragraphs = deliverables.flatMap((d) => [
      new Paragraph({ children: [new TextRun({ text: d.title, bold: true })] }),
      ...d.content.split('\n').map((l) => new Paragraph({ children: [new TextRun(l)] })),
      new Paragraph({ children: [new TextRun('')] }),
    ]);
    const docFile = new Document({ sections: [{ children: paragraphs }] });
    const blob = await Packer.toBlob(docFile);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.id}-dossier-16-docs.docx`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportZip = async () => {
    const safeProject = normalizeProjectRecord(project, project.ownerId);
    const zip = new JSZip();
    zip.file('project.json', JSON.stringify(safeProject, null, 2));
    for (const docItem of deliverables) {
      const slug = `doc-${String(docItem.index).padStart(2, '0')}.md`;
      zip.file(`dossier/${slug}`, `# ${docItem.title}\n\n${docItem.content}\n`);
    }
    zip.file(
      '.env.example',
      '# Export sécurisé sans secrets\nGEMINI_API_KEY=\nINTEGRATION_VAULT_KEY=\nOWNER_EMAIL=\nVITE_OWNER_EMAIL=\n'
    );
    zip.file('ARCHITECTURE_DIAGRAM.mmd', `${generateMermaidArchitecture(safeProject)}\n`);
    zip.file(
      'README_SETUP.md',
      [
        `# ${safeProject.name} — Guide de démarrage rapide`,
        '',
        `Secteur : ${safeProject.sector}`,
        `IA cible : ${safeProject.targetAI}`,
        '',
        '## Installation locale (0 €)',
        '```bash',
        'npm install',
        'cp .env.example .env',
        'npm run dev',
        '```',
        '',
        '## Vérification avant déploiement',
        '- Renseigner `GEMINI_API_KEY` uniquement côté serveur (`.env`).',
        '- Exécuter `npm run build` avant mise en production.',
        '- Vérifier `ARCHITECTURE_DIAGRAM.mmd` et les 16 livrables dans `dossier/`.',
        '',
      ].join('\n')
    );
    const blob = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeProject.id}-dossier-complet.zip`;
    a.click();
    URL.revokeObjectURL(url);
    setNotice({ type: 'success', text: 'Dossier complet exporté en ZIP (zéro secret).' });
  };

  return (
    <div className="space-y-6 max-w-5xl">
      {notice && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs font-medium flex items-center gap-2 ${
            notice.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200'
              : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200'
          }`}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice.text}</span>
        </div>
      )}

      {mode === 'marketing' ? (
        <div className="space-y-5">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-bold flex items-center gap-2">
                <TrendingUp className="h-5 w-5 text-blue-600" />
                Stratégie SEO, Acquisition & Marketing
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Positionnement commercial, mots-clés SEO, contenu, campagnes et automatisations adaptées au budget pub.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {onTransferContext && (
                <button
                  type="button"
                  onClick={() =>
                    onTransferContext({
                      sourceModule: 'growth_center',
                      targetModule: 'growth_center',
                      projectId: project.id,
                      title: 'Ouvrir le Centre Publicité & Croissance',
                      summary: `Positionnement et budget (${project.framingData.marketing.monthlyAdBudget}) prêts pour les campagnes multicanales et le calculateur ROI.`,
                      previewText: [
                        `Monétisation : ${project.framingData.marketing.monetizationModel || 'À préciser'}`,
                        `Mots-clés SEO : ${(project.outputs.marketing?.keywords?.primary || []).join(', ')}`,
                      ].join('\n'),
                      data: {
                        monthlyBudget: project.framingData.marketing.monthlyAdBudget,
                      },
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[40px]"
                >
                  <ArrowRight className="h-3.5 w-3.5" />
                  Centre Publicité & Croissance
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={handleGenerateMarketing}
                className="inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white min-h-[40px]"
              >
                <Sparkles className="h-4 w-4" />
                {busy ? 'Analyse marketing...' : 'Générer la stratégie SEO & Marketing'}
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs text-slate-500 mb-1">Budget pub mensuel (€/$)</label>
              <input
                type="number"
                min={0}
                value={project.framingData.marketing.monthlyAdBudget}
                onChange={(e) =>
                  onChangeProject(
                    normalizeProjectRecord(
                      {
                        ...project,
                        framingData: {
                          ...project.framingData,
                          marketing: {
                            ...project.framingData.marketing,
                            monthlyAdBudget: Number(e.target.value) || 0,
                          },
                        },
                      },
                      project.ownerId
                    )
                  )
                }
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">Modèle de monétisation</label>
              <input
                type="text"
                value={project.framingData.marketing.monetizationModel}
                onChange={(e) =>
                  onChangeProject(
                    normalizeProjectRecord(
                      {
                        ...project,
                        framingData: {
                          ...project.framingData,
                          marketing: {
                            ...project.framingData.marketing,
                            monetizationModel: e.target.value,
                          },
                        },
                      },
                      project.ownerId
                    )
                  )
                }
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">Portée géographique</label>
              <input
                type="text"
                value={project.framingData.marketing.geographicScope}
                onChange={(e) =>
                  onChangeProject(
                    normalizeProjectRecord(
                      {
                        ...project,
                        framingData: {
                          ...project.framingData,
                          marketing: {
                            ...project.framingData.marketing,
                            geographicScope: e.target.value,
                          },
                        },
                      },
                      project.ownerId
                    )
                  )
                }
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
          </div>

          {project.outputs.marketing && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[
                { title: 'Analyse de marché', body: project.outputs.marketing.marketAnalysis },
                { title: 'Positionnement & Valeur', body: `${project.outputs.marketing.commercialPositioning || ''}\n\n${project.outputs.marketing.valueProposition || ''}` },
                { title: 'Stratégie SEO & Mots-clés', body: `${project.outputs.marketing.seoStrategy || ''}\n\nMots-clés : ${(project.outputs.marketing.keywords?.primary || []).join(', ')}` },
                { title: 'Contenu & Réseaux sociaux', body: `${project.outputs.marketing.contentStrategy || ''}\n\n${project.outputs.marketing.socialMediaStrategy || ''}` },
                { title: 'Plan de campagne & Publicité', body: `${project.outputs.marketing.campaignPlan || ''}\n\n${project.outputs.marketing.advertisingStrategy || ''}` },
                { title: 'Rétention & Automatisations', body: `${project.outputs.marketing.retentionStrategy || ''}\n\n${(project.outputs.marketing.marketingAutomations || []).join('\n- ')}` },
              ].map((card, i) => (
                <div
                  key={i}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2"
                >
                  <h4 className="font-semibold text-sm">{card.title}</h4>
                  <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-line">
                    {card.body}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-5">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-bold flex items-center gap-2">
                <FileText className="h-5 w-5 text-blue-600" />
                Dossier Complet — 16 Livrables d’Architecture
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Consultez ou exportez l’ensemble des documents du projet (PDF, DOCX ou ZIP propre).
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleExportFullPdf}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold"
              >
                <Download className="h-3.5 w-3.5" />
                PDF
              </button>
              <button
                type="button"
                onClick={() => void handleExportFullDocx()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold"
              >
                <Download className="h-3.5 w-3.5" />
                DOCX
              </button>
              <button
                type="button"
                onClick={() => void handleExportZip()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 px-4 py-2 text-xs font-semibold text-white"
              >
                <Download className="h-3.5 w-3.5" />
                Bundle ZIP
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-1 max-h-[540px] overflow-y-auto">
              {deliverables.map((d) => (
                <button
                  key={d.index}
                  type="button"
                  onClick={() => setSelectedDocIndex(d.index)}
                  className={`w-full text-left rounded-xl px-3 py-2 text-xs font-medium transition ${
                    selectedDocIndex === d.index
                      ? 'bg-blue-600 text-white'
                      : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {d.title}
                </button>
              ))}
            </div>
            <div className="lg:col-span-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold text-sm">{activeDeliverable.title}</h3>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(activeDeliverable.content);
                    setNotice({ type: 'success', text: 'Document copié.' });
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs"
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copier
                </button>
              </div>
              <pre className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 text-xs font-mono whitespace-pre-wrap max-h-[460px] overflow-y-auto">
                {activeDeliverable.content}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
