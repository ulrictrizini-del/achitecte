import React, { useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Compass,
  FolderGit2,
  Save,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  FEATURES_CATALOG,
  PROJECT_TYPES_CATALOG,
  TARGET_AI_PLATFORMS,
} from '../data/catalog';
import { offlineAnalyzeWorkflow } from '../engines/studioEngine';
import { ApiClientError, studioApi } from '../services/apiClient';
import { taskManager } from '../services/taskManager';
import {
  CatalogItem,
  ContextTransferPayload,
  ProjectRecord,
  ToolServiceItem,
  WorkflowAnalysisResult,
} from '../types/studio';
import { AI_EXECUTION_MODE_LABELS, getEffectiveAiConfig } from '../utils/aiConfig';
import { normalizeProjectRecord } from '../utils/firestoreNormalizer';

interface FramingStudioProps {
  project: ProjectRecord;
  isOnline: boolean;
  customTools: ToolServiceItem[];
  adminCatalog: CatalogItem[];
  onChangeProject: (updated: ProjectRecord) => void;
  onSaveProject: (updated: ProjectRecord) => Promise<void> | void;
  onFinishToArchitecture: () => void;
  onTransferContext?: (payload: ContextTransferPayload) => void;
}

export const FramingStudio: React.FC<FramingStudioProps> = ({
  project,
  isOnline,
  onChangeProject,
  onSaveProject,
  onFinishToArchitecture,
  onTransferContext,
}) => {
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const patchProject = (updater: (p: ProjectRecord) => ProjectRecord) => {
    const next = normalizeProjectRecord(
      { ...updater(project), updatedAt: new Date().toISOString() },
      project.ownerId
    );
    onChangeProject(next);
  };

  const toggleProjectType = (typeId: string) => {
    patchProject((p) => {
      const exists = p.framingData.projectTypes.includes(typeId);
      const nextTypes = exists
        ? p.framingData.projectTypes.filter((t) => t !== typeId)
        : [...p.framingData.projectTypes, typeId];
      return {
        ...p,
        projectTypes: nextTypes,
        framingData: { ...p.framingData, projectTypes: nextTypes },
      };
    });
  };

  const toggleFeature = (featId: string) => {
    patchProject((p) => {
      const exists = p.framingData.selectedFeatures.includes(featId);
      const nextFeats = exists
        ? p.framingData.selectedFeatures.filter((f) => f !== featId)
        : [...p.framingData.selectedFeatures, featId];
      return {
        ...p,
        framingData: { ...p.framingData, selectedFeatures: nextFeats },
      };
    });
  };

  const handleSuggestFeatures = async () => {
    const aiCfg = getEffectiveAiConfig(project);
    if (!isOnline || aiCfg.executionMode === 'local') {
      setNotice({
        type: 'error',
        text: !isOnline
          ? 'Mode hors ligne : sélectionnez vos fonctionnalités manuellement ci-dessous.'
          : 'Mode local actif : basculez sur Automatique ou Fournisseur imposé pour obtenir des suggestions IA.',
      });
      return;
    }

    const { taskId, signal } = taskManager.startTask({
      title: 'Suggestions de fonctionnalités par IA',
      moduleId: 'framing',
      projectId: project.id,
      projectName: project.name,
      currentStep: 'Analyse du secteur et du besoin fonctionnel...',
      providerSelected: aiCfg.providerId,
      modelSelected: aiCfg.model,
      executionMode: aiCfg.executionMode,
      onRetry: () => void handleSuggestFeatures(),
    });

    setBusy('features');
    setNotice(null);
    try {
      taskManager.updateTask(taskId, { status: 'in_progress', progress: 45 });
      const res = await studioApi.suggestFeatures(
        {
          providerId: aiCfg.providerId,
          model: aiCfg.model,
          executionMode: aiCfg.executionMode,
          customBaseUrl: aiCfg.customBaseUrl,
          framingData: project.framingData,
          availableFeatures: FEATURES_CATALOG,
        },
        signal
      );
      const suggestions = res.suggestions || [];
      const idsToAdd = suggestions
        .map((s) => s.featureId)
        .filter((id) => FEATURES_CATALOG.some((f) => f.id === id));
      if (idsToAdd.length > 0) {
        patchProject((p) => ({
          ...p,
          framingData: {
            ...p.framingData,
            selectedFeatures: Array.from(new Set([...p.framingData.selectedFeatures, ...idsToAdd])),
          },
        }));
      }
      const msg = `${suggestions.length} suggestion(s) analysée(s) et appliquée(s).`;
      taskManager.completeTask(taskId, msg, {
        providerUsed: res.aiMeta?.providerUsed,
        modelUsed: res.aiMeta?.modelUsed,
        fallbackUsed: res.aiMeta?.fallbackUsed,
        fallbackReason: res.aiMeta?.fallbackReason,
      });
      setNotice({ type: 'success', text: msg });
    } catch (err) {
      const msg =
        err instanceof ApiClientError
          ? `[HTTP ${err.httpStatus}] ${err.message}`
          : err instanceof Error
          ? err.message
          : 'Erreur suggestions IA.';
      taskManager.failTask(taskId, msg);
      setNotice({ type: 'error', text: msg });
    } finally {
      setBusy(null);
    }
  };

  const handleAnalyzeWorkflow = async () => {
    const aiCfg = getEffectiveAiConfig(project);
    const { taskId, signal } = taskManager.startTask({
      title: 'Analyse & structuration du workflow métier',
      moduleId: 'framing',
      projectId: project.id,
      projectName: project.name,
      currentStep: `Exécution (${AI_EXECUTION_MODE_LABELS[aiCfg.executionMode].shortLabel})...`,
      providerSelected: aiCfg.providerId,
      modelSelected: aiCfg.model,
      executionMode: aiCfg.executionMode,
      onRetry: () => void handleAnalyzeWorkflow(),
    });

    setBusy('workflow');
    setNotice(null);
    try {
      taskManager.updateTask(taskId, { status: 'in_progress', progress: 45 });
      let analysis: WorkflowAnalysisResult;
      let usedMeta: { providerUsed?: string; modelUsed?: string; fallbackUsed?: boolean; fallbackReason?: string } = {};

      if (!isOnline || aiCfg.executionMode === 'local') {
        analysis = offlineAnalyzeWorkflow(project.framingData);
        usedMeta = { providerUsed: 'local_engine', modelUsed: 'deterministic_v1', fallbackUsed: false };
      } else {
        const res = await studioApi.analyzeWorkflow(
          {
            providerId: aiCfg.providerId,
            model: aiCfg.model,
            executionMode: aiCfg.executionMode,
            customBaseUrl: aiCfg.customBaseUrl,
            projectIdentity: project.framingData.identity,
            projectTypes: project.framingData.projectTypes,
            selectedFeatures: project.framingData.selectedFeatures,
            workflowDescription: project.framingData.workflowDescription,
          },
          signal
        );
        if (res.useLocalDeterministic) {
          analysis = offlineAnalyzeWorkflow(project.framingData);
          usedMeta = {
            providerUsed: 'local_engine',
            modelUsed: 'deterministic_v1',
            fallbackUsed: true,
            fallbackReason: res.aiMeta?.fallbackReason,
          };
        } else {
          analysis = res as unknown as WorkflowAnalysisResult;
          usedMeta = {
            providerUsed: res.aiMeta?.providerUsed,
            modelUsed: res.aiMeta?.modelUsed,
            fallbackUsed: res.aiMeta?.fallbackUsed,
            fallbackReason: res.aiMeta?.fallbackReason,
          };
        }
      }

      const updated = normalizeProjectRecord(
        {
          ...project,
          status: project.status === 'preparation' ? 'cadre' : project.status,
          outputs: { ...project.outputs, workflowAnalysis: analysis },
          updatedAt: new Date().toISOString(),
        },
        project.ownerId
      );
      onChangeProject(updated);
      await onSaveProject(updated);
      const okMsg = usedMeta.fallbackUsed
        ? `Workflow structuré avec repli signalé (${usedMeta.fallbackReason || usedMeta.providerUsed}).`
        : !isOnline || aiCfg.executionMode === 'local'
        ? 'Workflow structuré via le moteur déterministe local.'
        : 'Workflow analysé et enregistré.';
      taskManager.completeTask(taskId, okMsg, usedMeta);
      setNotice({ type: 'success', text: okMsg });
    } catch (err) {
      const msg =
        err instanceof ApiClientError
          ? `[HTTP ${err.httpStatus}] ${err.message}`
          : err instanceof Error
          ? err.message
          : 'Erreur IA lors de l’analyse du workflow.';
      taskManager.failTask(taskId, msg);
      setNotice({ type: 'error', text: msg });
    } finally {
      setBusy(null);
    }
  };

  const handleDocumentExtract = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text().catch(() => '');
    const extract = text.slice(0, 6000);
    patchProject((p) => ({
      ...p,
      framingData: {
        ...p.framingData,
        existingProject: {
          ...p.framingData.existingProject,
          uploadedDocuments: [
            ...(p.framingData.existingProject.uploadedDocuments || []),
            {
              name: file.name,
              docType: file.type || 'text/plain',
              textExtract: extract,
            },
          ],
        },
      },
    }));
    setNotice({ type: 'success', text: `Document « ${file.name} » ajouté au cadrage.` });
    e.target.value = '';
  };

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold flex items-center gap-2">
            <Compass className="h-5 w-5 text-blue-600" />
            Studio de Cadrage & Workflow
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Définissez l’identité du projet, le périmètre fonctionnel, le budget et le fonctionnement métier.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onTransferContext && (
            <button
              type="button"
              onClick={() =>
                onTransferContext({
                  sourceModule: 'framing',
                  targetModule: 'growth_center',
                  projectId: project.id,
                  title: 'Transférer le cadrage vers Publicité & Croissance',
                  summary: `Projet « ${project.framingData.identity.name} » (${project.framingData.identity.sector}) prêt pour la stratégie d’acquisition.`,
                  previewText: [
                    `Secteur : ${project.framingData.identity.sector}`,
                    `Cible : ${project.framingData.identity.targetAudience}`,
                    `Budget pub mensuel : ${project.framingData.marketing.monthlyAdBudget}`,
                  ].join('\n'),
                  data: {
                    sector: project.framingData.identity.sector,
                    targetUrl: project.framingData.existingProject.repoOrUrl || '',
                  },
                })
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[40px]"
            >
              <ArrowRight className="h-3.5 w-3.5" />
              Vers Publicité & Croissance
            </button>
          )}
          <button
            type="button"
            onClick={() => void onSaveProject(project)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[40px]"
          >
            <Save className="h-3.5 w-3.5" />
            Enregistrer
          </button>
          <button
            type="button"
            onClick={onFinishToArchitecture}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 px-4 py-2 text-xs font-semibold text-white min-h-[40px]"
          >
            Passer à l’Architecture
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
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

      {/* Identity */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <h3 className="font-semibold text-sm">1. Identité du projet</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Nom du projet</label>
            <input
              type="text"
              value={project.framingData.identity.name}
              onChange={(e) =>
                patchProject((p) => ({
                  ...p,
                  name: e.target.value,
                  framingData: {
                    ...p.framingData,
                    identity: { ...p.framingData.identity, name: e.target.value },
                  },
                }))
              }
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Marque / Nom commercial</label>
            <input
              type="text"
              value={project.framingData.identity.brandName}
              onChange={(e) =>
                patchProject((p) => ({
                  ...p,
                  brandName: e.target.value,
                  framingData: {
                    ...p.framingData,
                    identity: { ...p.framingData.identity, brandName: e.target.value },
                  },
                }))
              }
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Secteur d’activité</label>
            <input
              type="text"
              value={project.framingData.identity.sector}
              onChange={(e) =>
                patchProject((p) => ({
                  ...p,
                  sector: e.target.value,
                  framingData: {
                    ...p.framingData,
                    identity: { ...p.framingData.identity, sector: e.target.value },
                  },
                }))
              }
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Public cible</label>
            <input
              type="text"
              value={project.framingData.identity.targetAudience}
              onChange={(e) =>
                patchProject((p) => ({
                  ...p,
                  framingData: {
                    ...p.framingData,
                    identity: { ...p.framingData.identity, targetAudience: e.target.value },
                  },
                }))
              }
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Niveau d’ambition</label>
            <select
              value={project.framingData.identity.ambitionLevel}
              onChange={(e) =>
                patchProject((p) => ({
                  ...p,
                  ambitionLevel: e.target.value as ProjectRecord['ambitionLevel'],
                  framingData: {
                    ...p.framingData,
                    identity: {
                      ...p.framingData.identity,
                      ambitionLevel: e.target.value as ProjectRecord['ambitionLevel'],
                    },
                  },
                }))
              }
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
            >
              <option value="simple">Simple / MVP Rapide</option>
              <option value="professionnel">Professionnel</option>
              <option value="avance">Avancé</option>
              <option value="entreprise">Entreprise / Critique</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">IA / Constructeur cible</label>
            <select
              value={project.targetAI}
              onChange={(e) => patchProject((p) => ({ ...p, targetAI: e.target.value }))}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
            >
              {TARGET_AI_PLATFORMS.map((ai) => (
                <option key={ai} value={ai}>
                  {ai}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Résumé & proposition de valeur</label>
          <textarea
            rows={3}
            value={project.framingData.identity.summary}
            onChange={(e) =>
              patchProject((p) => ({
                ...p,
                framingData: {
                  ...p.framingData,
                  identity: { ...p.framingData.identity, summary: e.target.value },
                },
              }))
            }
            placeholder="Décrivez l’objectif du projet et les problèmes résolus..."
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
          />
        </div>
      </section>

      {/* Project types & features */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <h3 className="font-semibold text-sm">2. Types de projet & Fonctionnalités</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          {PROJECT_TYPES_CATALOG.map((pt) => {
            const active = project.framingData.projectTypes.includes(pt.id);
            return (
              <button
                key={pt.id}
                type="button"
                onClick={() => toggleProjectType(pt.id)}
                className={`rounded-xl border px-3 py-2 text-left text-xs font-medium transition ${
                  active
                    ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-200'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300'
                }`}
              >
                {pt.label}
              </button>
            );
          })}
        </div>

        <div className="pt-2 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold">Fonctionnalités retenues</span>
            <button
              type="button"
              disabled={busy === 'features'}
              onClick={handleSuggestFeatures}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-white"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {busy === 'features' ? 'Analyse...' : 'Suggérer via IA'}
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {FEATURES_CATALOG.map((feat) => {
              const checked = project.framingData.selectedFeatures.includes(feat.id);
              return (
                <label
                  key={feat.id}
                  className="flex items-center gap-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleFeature(feat.id)}
                    className="accent-blue-600"
                  />
                  <span>{feat.name}</span>
                </label>
              );
            })}
          </div>
        </div>
      </section>

      {/* Budget & Technical Needs */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <h3 className="font-semibold text-sm">3. Besoins techniques & Budget</h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Préférence budget</label>
            <select
              value={project.framingData.budget.globalPreference}
              onChange={(e) =>
                patchProject((p) => ({
                  ...p,
                  framingData: {
                    ...p.framingData,
                    budget: {
                      ...p.framingData.budget,
                      globalPreference: e.target.value as ProjectRecord['framingData']['budget']['globalPreference'],
                    },
                  },
                }))
              }
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
            >
              <option value="gratuit_uniquement">Gratuit uniquement (sans CB)</option>
              <option value="moins_cher_possible">Moins cher possible</option>
              <option value="freemium">Freemium</option>
              <option value="equilibre">Équilibré</option>
              <option value="professionnel">Professionnel</option>
              <option value="open_source_uniquement">Open Source uniquement</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Budget max mensuel</label>
            <input
              type="number"
              min={0}
              value={project.framingData.budget.maxMonthlyBudget}
              onChange={(e) =>
                patchProject((p) => ({
                  ...p,
                  framingData: {
                    ...p.framingData,
                    budget: { ...p.framingData.budget, maxMonthlyBudget: Number(e.target.value) || 0 },
                  },
                }))
              }
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Devise</label>
            <select
              value={project.framingData.budget.currency}
              onChange={(e) =>
                patchProject((p) => ({
                  ...p,
                  framingData: {
                    ...p.framingData,
                    budget: { ...p.framingData.budget, currency: e.target.value as 'EUR' | 'USD' },
                  },
                }))
              }
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
            >
              <option value="EUR">EUR (€)</option>
              <option value="USD">USD ($)</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap gap-4 pt-1 text-xs">
          {[
            { key: 'authRequired', label: 'Authentification requise' },
            { key: 'paymentsRequired', label: 'Paiements en ligne requis' },
            { key: 'realtimeRequired', label: 'Temps réel / Sync live' },
          ].map((flag) => (
            <label key={flag.key} className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(
                  project.framingData.technicalNeeds[
                    flag.key as 'authRequired' | 'paymentsRequired' | 'realtimeRequired'
                  ]
                )}
                onChange={(e) =>
                  patchProject((p) => ({
                    ...p,
                    framingData: {
                      ...p.framingData,
                      technicalNeeds: {
                        ...p.framingData.technicalNeeds,
                        [flag.key]: e.target.checked,
                      },
                    },
                  }))
                }
                className="accent-blue-600"
              />
              <span>{flag.label}</span>
            </label>
          ))}
        </div>
      </section>

      {/* Workflow description & analysis */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold text-sm">4. Description libre du workflow métier</h3>
          <button
            type="button"
            disabled={busy === 'workflow'}
            onClick={handleAnalyzeWorkflow}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-white"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {busy === 'workflow' ? 'Structuration...' : 'Analyser & Structurer le workflow'}
          </button>
        </div>

        <textarea
          rows={4}
          value={project.framingData.workflowDescription}
          onChange={(e) =>
            patchProject((p) => ({
              ...p,
              framingData: { ...p.framingData, workflowDescription: e.target.value },
            }))
          }
          placeholder="Décrivez étape par étape les parcours utilisateurs, validations et automatisations..."
          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
        />

        {project.outputs.workflowAnalysis?.processes && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {project.outputs.workflowAnalysis.processes.map((proc) => (
              <div
                key={proc.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3.5 space-y-1.5"
              >
                <p className="text-xs font-bold text-blue-600 dark:text-blue-400">{proc.title}</p>
                <p className="text-[11px] text-slate-500">
                  Acteur : {proc.actor} · Déclencheur : {proc.trigger}
                </p>
                <ul className="list-disc list-inside text-xs space-y-0.5">
                  {proc.steps.map((s, idx) => (
                    <li key={idx}>{s}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Existing project reprise context */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold text-sm flex items-center gap-2">
            <FolderGit2 className="h-4 w-4 text-indigo-500" />
            5. Contexte de reprise d’un projet existant (optionnel)
          </h3>
          <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={project.framingData.existingProject.isExisting}
              onChange={(e) =>
                patchProject((p) => ({
                  ...p,
                  framingData: {
                    ...p.framingData,
                    existingProject: {
                      ...p.framingData.existingProject,
                      isExisting: e.target.checked,
                    },
                  },
                }))
              }
              className="accent-blue-600"
            />
            <span>Ce dossier concerne une évolution d’application existante</span>
          </label>
        </div>

        {project.framingData.existingProject.isExisting && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <input
                type="text"
                value={project.framingData.existingProject.repoOrUrl}
                onChange={(e) =>
                  patchProject((p) => ({
                    ...p,
                    framingData: {
                      ...p.framingData,
                      existingProject: {
                        ...p.framingData.existingProject,
                        repoOrUrl: e.target.value,
                      },
                    },
                  }))
                }
                placeholder="URL dépôt GitHub ou URL application"
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
              />
              <input
                type="text"
                value={project.framingData.existingProject.currentStack}
                onChange={(e) =>
                  patchProject((p) => ({
                    ...p,
                    framingData: {
                      ...p.framingData,
                      existingProject: {
                        ...p.framingData.existingProject,
                        currentStack: e.target.value,
                      },
                    },
                  }))
                }
                placeholder="Stack actuelle (ex: React, Express, Firebase)"
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <textarea
              rows={2}
              value={project.framingData.existingProject.updateGoals}
              onChange={(e) =>
                patchProject((p) => ({
                  ...p,
                  framingData: {
                    ...p.framingData,
                    existingProject: {
                      ...p.framingData.existingProject,
                      updateGoals: e.target.value,
                    },
                  },
                }))
              }
              placeholder="Objectifs de mise à jour non régressive..."
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
            />
            <label className="inline-flex items-center gap-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 px-3 py-2 text-xs cursor-pointer">
              <Upload className="h-3.5 w-3.5" />
              <span>Importer un cahier des charges / README (.md, .txt, .json)</span>
              <input type="file" accept=".md,.txt,.json" onChange={handleDocumentExtract} className="hidden" />
            </label>
            {(project.framingData.existingProject.uploadedDocuments || []).length > 0 && (
              <div className="space-y-1.5 pt-1">
                {(project.framingData.existingProject.uploadedDocuments || []).map((docItem, idx) => (
                  <div
                    key={`${docItem.name}-${idx}`}
                    className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs"
                  >
                    <span className="truncate font-medium">
                      {docItem.name} ({docItem.textExtract.length} car.)
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        patchProject((p) => ({
                          ...p,
                          framingData: {
                            ...p.framingData,
                            existingProject: {
                              ...p.framingData.existingProject,
                              uploadedDocuments: (
                                p.framingData.existingProject.uploadedDocuments || []
                              ).filter((_, i) => i !== idx),
                            },
                          },
                        }))
                      }
                      className="p-1 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded"
                      title="Retirer ce document"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
