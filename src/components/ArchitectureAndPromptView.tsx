import React, { useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Bot,
  CheckCircle2,
  Copy,
  Download,
  Layers,
  Radio,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import { Document, Packer, Paragraph, TextRun } from 'docx';
import { INTEGRATION_GUIDES_CATALOG, STACK_TOOLS_CATALOG } from '../data/catalog';
import {
  offlineGenerateArchitecture,
  offlineGenerateUniversalPrompt,
  offlineGenerateUpdatePrompt,
} from '../engines/studioEngine';
import { ApiClientError, streamAiResponse, studioApi } from '../services/apiClient';
import { taskManager } from '../services/taskManager';
import {
  AiExecutionMeta,
  ArchitectureOutput,
  CatalogItem,
  ContextTransferPayload,
  ProjectRecord,
  PromptFormat,
  ToolServiceItem,
} from '../types/studio';
import { AI_EXECUTION_MODE_LABELS, getEffectiveAiConfig } from '../utils/aiConfig';
import { analyzeFreeTierReadiness } from '../utils/freeTierAnalyzer';
import { ArchitectureDiagramCard } from './ArchitectureDiagramCard';
import { normalizeProjectRecord } from '../utils/firestoreNormalizer';

interface ArchitectureAndPromptViewProps {
  project: ProjectRecord;
  activeTab: 'architecture' | 'prompts' | 'guides';
  isOnline: boolean;
  customTools: ToolServiceItem[];
  adminCatalog: CatalogItem[];
  onChangeTab: (tab: 'architecture' | 'prompts' | 'guides') => void;
  onChangeProject: (updated: ProjectRecord) => void;
  onSaveProject: (updated: ProjectRecord) => Promise<void> | void;
  onRefreshCatalog?: () => Promise<void> | void;
  onTransferContext?: (payload: ContextTransferPayload) => void;
}

export const ArchitectureAndPromptView: React.FC<ArchitectureAndPromptViewProps> = ({
  project,
  activeTab,
  isOnline,
  customTools,
  adminCatalog,
  onChangeTab,
  onChangeProject,
  onSaveProject,
  onTransferContext,
}) => {
  const [busy, setBusy] = useState<string | null>(null);
  const [promptFormat, setPromptFormat] = useState<PromptFormat>('execution');
  const [lastAiMeta, setLastAiMeta] = useState<AiExecutionMeta | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const aiCfg = getEffectiveAiConfig(project);

  const patchAndSave = async (updater: (p: ProjectRecord) => ProjectRecord, msg?: string) => {
    const next = normalizeProjectRecord(
      { ...updater(project), updatedAt: new Date().toISOString() },
      project.ownerId
    );
    onChangeProject(next);
    await onSaveProject(next);
    if (msg) setNotice({ type: 'success', text: msg });
  };

  const formatApiError = (err: unknown): string => {
    if (err instanceof ApiClientError) {
      return `[HTTP ${err.httpStatus}${err.errorCode ? ` · ${err.errorCode}` : ''}] ${err.message}`;
    }
    return err instanceof Error ? err.message : 'Erreur serveur IA.';
  };

  const handleGenerateArchitecture = async () => {
    const mergedTools = [...STACK_TOOLS_CATALOG, ...customTools];
    const { taskId, signal } = taskManager.startTask({
      title: 'Conception de l’architecture & 3 paliers technologiques',
      moduleId: 'architecture',
      projectId: project.id,
      projectName: project.name,
      currentStep: 'Analyse des besoins techniques et sélection des outils...',
      providerSelected: aiCfg.providerId,
      modelSelected: aiCfg.model,
      executionMode: aiCfg.executionMode,
      onRetry: () => void handleGenerateArchitecture(),
    });
    setBusy('arch');
    setNotice(null);

    try {
      let arch: ArchitectureOutput;
      let usedFallback = false;
      let fallbackReason: string | null = null;
      let usedMeta: AiExecutionMeta | undefined;

      if (!isOnline || aiCfg.executionMode === 'local') {
        taskManager.updateTask(taskId, {
          status: 'in_progress',
          progress: 65,
          currentStep: 'Génération via moteur déterministe local...',
        });
        arch = offlineGenerateArchitecture(project.framingData, mergedTools);
      } else {
        taskManager.updateTask(taskId, {
          status: 'in_progress',
          progress: 40,
          currentStep: `Appel serveur (${aiCfg.providerId} · ${aiCfg.model})...`,
        });
        const res = await studioApi.generateArchitecture(
          {
            providerId: aiCfg.providerId,
            model: aiCfg.model,
            executionMode: aiCfg.executionMode,
            framingData: project.framingData,
            catalogTools: mergedTools,
          },
          signal
        );
        usedMeta = res.aiMeta;
        if (res.useLocalDeterministic) {
          usedFallback = true;
          fallbackReason = res.aiMeta?.fallbackReason || 'Basculé vers le moteur local en mode auto';
          arch = offlineGenerateArchitecture(project.framingData, mergedTools);
        } else {
          arch = res as unknown as ArchitectureOutput;
        }
      }

      if (usedMeta) setLastAiMeta(usedMeta);

      await patchAndSave(
        (p) => ({
          ...p,
          status: p.status === 'preparation' ? 'cadre' : p.status,
          outputs: {
            ...p.outputs,
            architecture: arch,
            chosenTier: p.outputs.chosenTier || 'equilibree',
          },
        }),
        usedFallback
          ? `Architecture générée via moteur local (repli signalé : ${fallbackReason}).`
          : 'Architecture et 3 paliers technologiques générés.'
      );
      taskManager.completeTask(taskId, `Patron ${arch.recommendedPatternName || 'recommandé'} généré.`, {
        providerUsed: usedMeta?.providerUsed || (!isOnline || aiCfg.executionMode === 'local' ? 'local' : aiCfg.providerId),
        modelUsed: usedMeta?.modelUsed || (!isOnline || aiCfg.executionMode === 'local' ? 'deterministe' : aiCfg.model),
        fallbackUsed: usedFallback || Boolean(usedMeta?.fallbackUsed),
        fallbackReason: fallbackReason || usedMeta?.fallbackReason || null,
      });
    } catch (err) {
      const msg = formatApiError(err);
      taskManager.failTask(taskId, msg);
      setNotice({ type: 'error', text: msg });
    } finally {
      setBusy(null);
    }
  };

  const handleGenerateUniversalPrompt = async () => {
    const formatLabel = promptFormat === 'execution' ? 'Format A — Prompt d’exécution' : 'Format B — Document technique (23 sections)';
    const { taskId, signal } = taskManager.startTask({
      title: `Génération Prompt Création (${formatLabel})`,
      moduleId: 'prompts',
      projectId: project.id,
      projectName: project.name,
      currentStep: `Préparation du contexte ${project.targetAI}...`,
      providerSelected: aiCfg.providerId,
      modelSelected: aiCfg.model,
      executionMode: aiCfg.executionMode,
      onRetry: () => void handleGenerateUniversalPrompt(),
    });
    setBusy('promptA');
    setNotice(null);

    try {
      const arch = project.outputs.architecture;
      const chosenStack = arch?.compositions?.find(
        (c) => c.tier === (project.outputs.chosenTier || 'equilibree')
      );
      let promptText = '';
      let modelUsed = '';
      let usedMeta: AiExecutionMeta | undefined;
      let usedFallback = false;

      if (!isOnline || aiCfg.executionMode === 'local') {
        taskManager.updateTask(taskId, {
          status: 'in_progress',
          progress: 65,
          currentStep: 'Assemblage local du prompt exécutable...',
        });
        promptText = offlineGenerateUniversalPrompt(project, adminCatalog, promptFormat);
        modelUsed = 'moteur_local';
      } else {
        taskManager.updateTask(taskId, {
          status: 'in_progress',
          progress: 40,
          currentStep: `Génération IA (${aiCfg.providerId} · ${aiCfg.model})...`,
        });
        const res = await studioApi.generatePrompt(
          {
            providerId: aiCfg.providerId,
            model: aiCfg.model,
            executionMode: aiCfg.executionMode,
            promptFormat,
            framingData: project.framingData,
            architecture: arch,
            chosenStack,
            paymentArchitecture: project.outputs.paymentArchitecture,
            growthCenter: project.outputs.growthCenter,
            targetAI: project.targetAI,
          },
          signal
        );
        usedMeta = res.aiMeta;
        if (res.useLocalDeterministic || !res.prompt) {
          usedFallback = true;
          promptText = offlineGenerateUniversalPrompt(project, adminCatalog, promptFormat);
          modelUsed = 'moteur_local';
        } else {
          promptText = res.prompt;
          modelUsed = res.modelUsed || usedMeta?.modelUsed || aiCfg.model;
        }
      }

      if (usedMeta) setLastAiMeta(usedMeta);

      await patchAndSave(
        (p) => ({
          ...p,
          status: 'prompt_genere',
          promptsCount: (p.promptsCount || 0) + 1,
          outputs: { ...p.outputs, universalPrompt: promptText },
        }),
        `${formatLabel} généré${modelUsed ? ` via ${modelUsed}` : ''}${usedFallback ? ' (repli local signalé)' : ''}.`
      );
      taskManager.completeTask(taskId, `${formatLabel} généré (${promptText.length} car.).`, {
        copyText: promptText,
        providerUsed: usedMeta?.providerUsed || (!isOnline || aiCfg.executionMode === 'local' ? 'local' : aiCfg.providerId),
        modelUsed,
        fallbackUsed: usedFallback || Boolean(usedMeta?.fallbackUsed),
        fallbackReason: usedMeta?.fallbackReason || null,
      });
    } catch (err) {
      const msg = formatApiError(err);
      taskManager.failTask(taskId, msg);
      setNotice({ type: 'error', text: msg });
    } finally {
      setBusy(null);
    }
  };

  const handleStreamUniversalPrompt = async () => {
    if (!isOnline || aiCfg.executionMode === 'local') {
      await handleGenerateUniversalPrompt();
      return;
    }
    const baseOutline = offlineGenerateUniversalPrompt(project, adminCatalog, promptFormat);
    const { taskId, signal } = taskManager.startTask({
      title: 'Diffusion temps réel SSE — Prompt d’exécution',
      moduleId: 'prompts',
      projectId: project.id,
      projectName: project.name,
      currentStep: `Connexion au flux SSE (${aiCfg.providerId} · ${aiCfg.model})...`,
      providerSelected: aiCfg.providerId,
      modelSelected: aiCfg.model,
      executionMode: aiCfg.executionMode,
      onRetry: () => void handleStreamUniversalPrompt(),
    });
    setBusy('streamA');
    setNotice(null);

    try {
      taskManager.updateTask(taskId, {
        status: 'in_progress',
        progress: 25,
        currentStep: 'Réception des tokens en streaming...',
      });
      const systemInstruction =
        promptFormat === 'execution'
          ? `Tu es un architecte logiciel senior. Produis UNIQUEMENT un ordre d'exécution direct, complet et immédiatement exécutable en français pour ${project.targetAI}. Ne pose aucune question, n'invente aucune clé ni résultat d'exécution.`
          : `Tu es un architecte logiciel senior. Produis une spécification technique structurée complète en 23 sections en français pour ${project.targetAI}, sans aucun secret.`;

      const contents = `Enrichis et finalise ce cahier pour le projet "${project.framingData.identity.name}" (${project.framingData.identity.sector}) avec les passerelles de paiement et contraintes du projet :\n\n${baseOutline.slice(0, 7500)}`;

      const streamRes = await streamAiResponse({
        contents,
        systemInstruction,
        providerId: aiCfg.providerId,
        model: aiCfg.model,
        executionMode: aiCfg.executionMode,
        customBaseUrl: aiCfg.customBaseUrl,
        signal,
        onChunk: (accumulated) => {
          onChangeProject(
            normalizeProjectRecord(
              {
                ...project,
                outputs: { ...project.outputs, universalPrompt: accumulated },
              },
              project.ownerId
            )
          );
        },
      });

      const finalText = streamRes.useLocalDeterministic || !streamRes.text.trim() ? baseOutline : streamRes.text;
      if (streamRes.aiMeta) setLastAiMeta(streamRes.aiMeta);

      await patchAndSave(
        (p) => ({
          ...p,
          status: 'prompt_genere',
          promptsCount: (p.promptsCount || 0) + 1,
          outputs: { ...p.outputs, universalPrompt: finalText },
        }),
        `Prompt diffusé en direct (${finalText.length} caractères).`
      );
      taskManager.completeTask(taskId, `Diffusion SSE terminée (${finalText.length} car.).`, {
        copyText: finalText,
        providerUsed: streamRes.aiMeta?.providerUsed || aiCfg.providerId,
        modelUsed: streamRes.aiMeta?.modelUsed || aiCfg.model,
        fallbackUsed: Boolean(streamRes.aiMeta?.fallbackUsed || streamRes.useLocalDeterministic),
        fallbackReason: streamRes.aiMeta?.fallbackReason || null,
      });
    } catch (err) {
      const msg = formatApiError(err);
      taskManager.failTask(taskId, msg);
      setNotice({ type: 'error', text: msg });
    } finally {
      setBusy(null);
    }
  };

  const handleAnalyzeExisting = async () => {
    const { taskId, signal } = taskManager.startTask({
      title: 'Analyse comparative du projet existant',
      moduleId: 'prompts',
      projectId: project.id,
      projectName: project.name,
      currentStep: 'Comparaison entre pile existante et objectifs de mise à jour...',
      providerSelected: aiCfg.providerId,
      modelSelected: aiCfg.model,
      executionMode: aiCfg.executionMode,
      onRetry: () => void handleAnalyzeExisting(),
    });
    setBusy('existing');
    setNotice(null);
    try {
      if (!isOnline || aiCfg.executionMode === 'local') {
        throw new Error(
          aiCfg.executionMode === 'local'
            ? 'Passez en mode Automatique ou Fournisseur imposé pour exécuter l’analyse comparative IA.'
            : 'L’analyse comparative requiert une connexion serveur.'
        );
      }
      taskManager.updateTask(taskId, { status: 'in_progress', progress: 45 });
      const res = await studioApi.analyzeExistingProject(
        {
          providerId: aiCfg.providerId,
          model: aiCfg.model,
          executionMode: aiCfg.executionMode,
          existingProject: project.framingData.existingProject,
          framingData: project.framingData,
          architecture: project.outputs.architecture,
        },
        signal
      );
      if (res.aiMeta) setLastAiMeta(res.aiMeta);
      await patchAndSave(
        (p) => ({
          ...p,
          outputs: { ...p.outputs, existingAnalysis: res },
        }),
        'Analyse comparative du projet existant terminée.'
      );
      taskManager.completeTask(taskId, 'Analyse comparative terminée.', {
        providerUsed: res.aiMeta?.providerUsed,
        modelUsed: res.aiMeta?.modelUsed,
      });
    } catch (err) {
      const msg = formatApiError(err);
      taskManager.failTask(taskId, msg);
      setNotice({ type: 'error', text: msg });
    } finally {
      setBusy(null);
    }
  };

  const handleGenerateUpdatePrompt = async () => {
    const { taskId, signal } = taskManager.startTask({
      title: 'Génération Prompt B — Mise à jour non régressive',
      moduleId: 'prompts',
      projectId: project.id,
      projectName: project.name,
      currentStep: 'Construction des instructions d’intervention sur projet existant...',
      providerSelected: aiCfg.providerId,
      modelSelected: aiCfg.model,
      executionMode: aiCfg.executionMode,
      onRetry: () => void handleGenerateUpdatePrompt(),
    });
    setBusy('promptB');
    setNotice(null);

    try {
      let promptText = '';
      let usedMeta: AiExecutionMeta | undefined;
      let usedFallback = false;

      if (!isOnline || aiCfg.executionMode === 'local') {
        taskManager.updateTask(taskId, {
          status: 'in_progress',
          progress: 65,
          currentStep: 'Assemblage local du prompt de reprise non régressive...',
        });
        promptText = offlineGenerateUpdatePrompt(project, promptFormat);
      } else {
        taskManager.updateTask(taskId, { status: 'in_progress', progress: 45 });
        const res = await studioApi.generateUpdatePrompt(
          {
            providerId: aiCfg.providerId,
            model: aiCfg.model,
            executionMode: aiCfg.executionMode,
            promptFormat,
            existingProject: project.framingData.existingProject,
            analysis: project.outputs.existingAnalysis,
            architecture: project.outputs.architecture,
            paymentArchitecture: project.outputs.paymentArchitecture,
            growthCenter: project.outputs.growthCenter,
            targetAI: project.targetAI,
            strategy: project.framingData.existingProject.selectedStrategy,
          },
          signal
        );
        usedMeta = res.aiMeta;
        if (res.useLocalDeterministic || !res.prompt) {
          usedFallback = true;
          promptText = offlineGenerateUpdatePrompt(project, promptFormat);
        } else {
          promptText = res.prompt;
        }
      }

      if (usedMeta) setLastAiMeta(usedMeta);

      await patchAndSave(
        (p) => ({
          ...p,
          status: 'prompt_genere',
          promptsCount: (p.promptsCount || 0) + 1,
          outputs: { ...p.outputs, updatePrompt: promptText },
        }),
        `Prompt de mise à jour non régressive (B) généré${usedFallback ? ' (repli local signalé)' : ''}.`
      );
      taskManager.completeTask(taskId, `Prompt B généré (${promptText.length} car.).`, {
        copyText: promptText,
        providerUsed: usedMeta?.providerUsed || (!isOnline || aiCfg.executionMode === 'local' ? 'local' : aiCfg.providerId),
        modelUsed: usedMeta?.modelUsed || aiCfg.model,
        fallbackUsed: usedFallback || Boolean(usedMeta?.fallbackUsed),
        fallbackReason: usedMeta?.fallbackReason || null,
      });
    } catch (err) {
      const msg = formatApiError(err);
      taskManager.failTask(taskId, msg);
      setNotice({ type: 'error', text: msg });
    } finally {
      setBusy(null);
    }
  };

  const exportPdf = (title: string, text: string) => {
    const pdf = new jsPDF({ unit: 'pt', format: 'a4' });
    const lines = pdf.splitTextToSize(`${title}\n\n${text}`, 515);
    let y = 48;
    for (const line of lines) {
      if (y > 790) {
        pdf.addPage();
        y = 48;
      }
      pdf.text(String(line), 40, y);
      y += 14;
    }
    pdf.save(`${project.id}-${activeTab}.pdf`);
  };

  const exportDocx = async (title: string, text: string) => {
    const paragraphs = [title, '', ...text.split('\n')].map(
      (line) => new Paragraph({ children: [new TextRun(line)] })
    );
    const docFile = new Document({ sections: [{ children: paragraphs }] });
    const blob = await Packer.toBlob(docFile);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.id}-${activeTab}.docx`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6 max-w-5xl">
      {/* Sub-navigation + Active AI Mode Badge */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {[
            { id: 'architecture', label: 'Architecture & 3 Stacks', icon: Layers },
            { id: 'prompts', label: 'Générateurs de Prompts (A & B)', icon: Bot },
            { id: 'guides', label: 'Guides d’Intégration', icon: BookOpen },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onChangeTab(tab.id as 'architecture' | 'prompts' | 'guides')}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold border transition min-h-[40px] ${
                  active
                    ? 'bg-blue-600 border-blue-600 text-white'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                <Icon className="h-4 w-4" />
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-slate-600 dark:text-slate-300">
            IA : <strong>{aiCfg.providerId}</strong> ({aiCfg.model}) ·{' '}
            <span className="text-blue-600 dark:text-blue-400 font-semibold">
              {AI_EXECUTION_MODE_LABELS[aiCfg.executionMode].shortLabel}
            </span>
          </span>
          {lastAiMeta && (
            <span
              className={`rounded-lg border px-2.5 py-1.5 font-mono ${
                lastAiMeta.fallbackUsed
                  ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200'
                  : 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-200'
              }`}
            >
              Exécuté : {lastAiMeta.providerUsed}/{lastAiMeta.modelUsed}
              {lastAiMeta.fallbackUsed ? ' (repli signalé)' : ''}
            </span>
          )}
        </div>
      </div>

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

      {activeTab === 'architecture' && (
        <div className="space-y-5">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-bold">Architecte Technologique & 3 Paliers</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Comparez les piles Économique, Équilibrée et Professionnelle selon votre budget ({project.framingData.budget.globalPreference}).
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {onTransferContext && project.outputs.architecture && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      onTransferContext({
                        sourceModule: 'architecture',
                        targetModule: 'prompts',
                        title: 'Injecter la stack retenue dans le Générateur de Prompts',
                        summary: `Patron : ${project.outputs.architecture?.recommendedPatternName || 'Architecture'} · Palier : ${project.outputs.chosenTier || 'equilibree'}`,
                        previewText: `${project.outputs.architecture?.rationale || ''}\nPalier retenu : ${project.outputs.chosenTier || 'equilibree'}`,
                        data: { chosenTier: project.outputs.chosenTier || 'equilibree' },
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold min-h-[40px]"
                  >
                    <ArrowRight className="h-3.5 w-3.5 text-blue-600" />
                    Vers Prompts
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onTransferContext({
                        sourceModule: 'architecture',
                        targetModule: 'growth_center',
                        title: 'Transférer le contexte vers Centre Publicité & Croissance',
                        summary: `Projet ${project.name} (${project.sector}) prêt pour audit marketing et budget pub.`,
                        previewText: `Nom : ${project.framingData.identity.name}\nSecteur : ${project.framingData.identity.sector}\nPublic : ${project.framingData.identity.targetAudience}\nStack : ${project.outputs.architecture?.recommendedPatternName || 'Standard'}`,
                        data: { sector: project.framingData.identity.sector },
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold min-h-[40px]"
                  >
                    <ArrowRight className="h-3.5 w-3.5 text-emerald-600" />
                    Vers Publicité & Croissance
                  </button>
                </>
              )}
              <button
                type="button"
                disabled={busy === 'arch'}
                onClick={() => void handleGenerateArchitecture()}
                className="inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white min-h-[40px]"
              >
                <Sparkles className="h-4 w-4" />
                {busy === 'arch' ? 'Conception...' : 'Générer l’Architecture & Stacks'}
              </button>
            </div>
          </div>

          {project.outputs.architecture && (
            <>
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
                <h4 className="font-semibold text-sm">
                  Patron recommandé : {project.outputs.architecture.recommendedPatternName}
                </h4>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  {project.outputs.architecture.rationale}
                </p>
                {project.outputs.architecture.components && (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2">
                    {project.outputs.architecture.components.map((c, idx) => (
                      <div
                        key={idx}
                        className="rounded-xl bg-slate-50 dark:bg-slate-950 p-3 text-xs space-y-1"
                      >
                        <p className="font-semibold text-blue-600 dark:text-blue-400">{c.layer}</p>
                        <p className="font-medium">{c.recommendedTool}</p>
                        <p className="text-slate-500 dark:text-slate-400">{c.responsibility}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                {(project.outputs.architecture.compositions || []).map((comp) => {
                  const chosen = (project.outputs.chosenTier || 'equilibree') === comp.tier;
                  return (
                    <div
                      key={comp.tier}
                      onClick={() =>
                        void patchAndSave((p) => ({
                          ...p,
                          outputs: { ...p.outputs, chosenTier: comp.tier },
                        }))
                      }
                      className={`rounded-2xl border p-5 cursor-pointer transition space-y-3 ${
                        chosen
                          ? 'border-blue-500 bg-blue-50/40 dark:bg-blue-950/25'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="font-bold text-sm">{comp.label}</h4>
                        {chosen && (
                          <span className="rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-semibold text-white">
                            Retenue
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400">{comp.description}</p>
                      <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                        {comp.estimatedMonthlyRange}
                      </p>
                      {comp.componentRoles && (
                        <ul className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                          {comp.componentRoles.map((r, idx) => (
                            <li key={idx}>
                              <strong>{r.component} :</strong> {r.tool}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {/* Architecture Visual Diagram & Zero-Euro Free Tier Analyzer */}
          <ArchitectureDiagramCard project={project} />

          {(() => {
            const freeReport = analyzeFreeTierReadiness(project);
            return (
              <section className="rounded-2xl border border-emerald-200 dark:border-emerald-900/60 bg-white dark:bg-slate-900 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="font-semibold text-sm flex items-center gap-2 text-emerald-700 dark:text-emerald-300">
                      Analyseur Zéro-Euro (Lancement 0 €/mois sans carte bancaire)
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {freeReport.summary}
                    </p>
                  </div>
                  <span className="rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 px-3 py-1 text-xs font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                    Compatibilité : {freeReport.readinessScore}/100 · {freeReport.estimatedMonthlyCost}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {freeReport.recommendedStack.map((item, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 space-y-1 text-xs"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-semibold text-blue-600 dark:text-blue-400">
                          {item.category}
                        </span>
                        <span className="text-[10px] font-medium rounded px-1.5 py-0.5 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                          Sans CB
                        </span>
                      </div>
                      <p className="font-semibold text-slate-900 dark:text-white">{item.provider}</p>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300">{item.freeQuota}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">{item.caveat}</p>
                    </div>
                  ))}
                </div>

                {freeReport.warnings.length > 0 && (
                  <div className="space-y-1 text-[11px] text-amber-700 dark:text-amber-300">
                    {freeReport.warnings.map((w, i) => (
                      <p key={i}>• {w}</p>
                    ))}
                  </div>
                )}
              </section>
            );
          })()}
        </div>
      )}

      {activeTab === 'prompts' && (
        <div className="space-y-6">
          {/* Format Selector A vs B */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold text-slate-900 dark:text-white">
                Format de génération des prompts
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Choisissez le Format A (ordre d’exécution direct prêt à coller) par défaut ou le Format B (cahier technique structuré en 23 sections).
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setPromptFormat('execution')}
                className={`rounded-xl px-3.5 py-2 text-xs font-semibold border min-h-[40px] ${
                  promptFormat === 'execution'
                    ? 'bg-blue-600 border-blue-600 text-white'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                Format A — Prompt d’exécution (Défaut)
              </button>
              <button
                type="button"
                onClick={() => setPromptFormat('technical_spec')}
                className={`rounded-xl px-3.5 py-2 text-xs font-semibold border min-h-[40px] ${
                  promptFormat === 'technical_spec'
                    ? 'bg-blue-600 border-blue-600 text-white'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                Format B — Document technique (23 sections)
              </button>
            </div>
          </section>

          {/* Prompt A */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold">
                  {promptFormat === 'execution'
                    ? 'Prompt d’Exécution Directe (Générateur A)'
                    : 'Cahier Technique 23 Sections (Générateur A)'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Cible : {project.targetAI} · Stack retenue : {project.outputs.chosenTier || 'equilibree'}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void handleGenerateUniversalPrompt()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white min-h-[40px]"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {busy === 'promptA' ? 'Génération...' : 'Générer Prompt A'}
                </button>
                {isOnline && aiCfg.executionMode !== 'local' && (
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void handleStreamUniversalPrompt()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-white min-h-[40px]"
                    title="Afficher les tokens en direct via SSE"
                  >
                    <Radio className="h-3.5 w-3.5" />
                    {busy === 'streamA' ? 'Diffusion...' : 'Diffusion SSE'}
                  </button>
                )}
                {project.outputs.universalPrompt && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(project.outputs.universalPrompt);
                        setNotice({ type: 'success', text: 'Prompt A copié.' });
                      }}
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium min-h-[40px]"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Copier
                    </button>
                    <button
                      type="button"
                      onClick={() => exportPdf(project.name, project.outputs.universalPrompt)}
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium min-h-[40px]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => void exportDocx(project.name, project.outputs.universalPrompt)}
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium min-h-[40px]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      DOCX
                    </button>
                    {onTransferContext && (
                      <button
                        type="button"
                        onClick={() =>
                          onTransferContext({
                            sourceModule: 'prompts',
                            targetModule: 'builder_hub',
                            title: 'Envoyer le prompt vers Centre de Création d’Applications (Bolt.diy)',
                            summary: `Prompt prêt (${project.outputs.universalPrompt.length} car.) pour ${project.targetAI}.`,
                            previewText: project.outputs.universalPrompt.slice(0, 1200),
                            data: { universalPrompt: project.outputs.universalPrompt },
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 px-3 py-2 text-xs font-semibold min-h-[40px]"
                      >
                        <ArrowRight className="h-3.5 w-3.5" />
                        Vers Builder Hub
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>

            <textarea
              rows={14}
              value={project.outputs.universalPrompt}
              onChange={(e) =>
                onChangeProject(
                  normalizeProjectRecord(
                    {
                      ...project,
                      outputs: { ...project.outputs, universalPrompt: e.target.value },
                    },
                    project.ownerId
                  )
                )
              }
              placeholder="Cliquez sur « Générer Prompt A » pour produire votre ordre d’exécution ou cahier technique..."
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-xs font-mono"
            />
          </section>

          {/* Prompt B */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold">
                  Prompt de Mise à Jour Non Régressive (Générateur B)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Commence par « Tu interviens directement sur mon projet existant... » et préserve tous les modules opérationnels.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void handleAnalyzeExisting()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold min-h-[40px]"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${busy === 'existing' ? 'animate-spin' : ''}`} />
                  Analyser existant
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void handleGenerateUpdatePrompt()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white min-h-[40px]"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {busy === 'promptB' ? 'Génération...' : 'Générer Prompt B'}
                </button>
                {project.outputs.updatePrompt && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(project.outputs.updatePrompt);
                        setNotice({ type: 'success', text: 'Prompt B copié.' });
                      }}
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium min-h-[40px]"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Copier
                    </button>
                    {onTransferContext && (
                      <button
                        type="button"
                        onClick={() =>
                          onTransferContext({
                            sourceModule: 'prompts',
                            targetModule: 'builder_hub',
                            title: 'Envoyer le prompt de mise à jour vers Centre de Création d’Applications',
                            summary: `Prompt B prêt (${project.outputs.updatePrompt.length} car.)`,
                            previewText: project.outputs.updatePrompt.slice(0, 1200),
                            data: { updatePrompt: project.outputs.updatePrompt },
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 px-3 py-2 text-xs font-semibold min-h-[40px]"
                      >
                        <ArrowRight className="h-3.5 w-3.5" />
                        Vers Builder Hub
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>

            <textarea
              rows={10}
              value={project.outputs.updatePrompt}
              onChange={(e) =>
                onChangeProject(
                  normalizeProjectRecord(
                    {
                      ...project,
                      outputs: { ...project.outputs, updatePrompt: e.target.value },
                    },
                    project.ownerId
                  )
                )
              }
              placeholder="Le prompt de reprise non régressive apparaîtra ici..."
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-xs font-mono"
            />
          </section>
        </div>
      )}

      {activeTab === 'guides' && (
        <div className="space-y-4">
          {INTEGRATION_GUIDES_CATALOG.map((guide) => (
            <div
              key={guide.id}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2.5"
            >
              <h3 className="font-semibold text-sm">{guide.title}</h3>
              <ol className="list-decimal list-inside space-y-1 text-xs text-slate-600 dark:text-slate-300">
                {guide.steps.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
