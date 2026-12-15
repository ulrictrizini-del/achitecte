import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  CheckSquare,
  GitBranch,
  Globe,
  HardDriveUpload,
  History,
  ListChecks,
  RotateCcw,
  ScanSearch,
  ShieldAlert,
  Sparkles,
  Square,
} from 'lucide-react';
import { ApiClientError, studioApi } from '../services/apiClient';
import { idbGetAuditSnapshots, idbSaveAuditSnapshot } from '../services/offlineDb';
import { saveProjectHybrid } from '../services/projectSyncService';
import { taskManager } from '../services/taskManager';
import {
  AuditDiagnosticRow,
  AuditDiagnosticStatus,
  AuditFindingItem,
  AuditInventoryItem,
  AuditorRepairStep,
  AuditorSnapshot,
  ContextTransferPayload,
  ProjectRecord,
} from '../types/studio';
import { getEffectiveAiConfig } from '../utils/aiConfig';
import { normalizeProjectRecord } from '../utils/firestoreNormalizer';
import { inspectZipArchiveSafely, SafeZipInspectionResult } from '../utils/zipImportGuard';

interface ProjectAuditorViewProps {
  ownerUid: string;
  projects: ProjectRecord[];
  activeProject: ProjectRecord | null;
  isOnline: boolean;
  onProjectUpdated?: (updated: ProjectRecord) => void;
  onTransferContext?: (payload: ContextTransferPayload) => void;
}

const STATUS_BADGE: Record<AuditFindingItem['status'], string> = {
  fonctionnel: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800',
  incomplet: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800',
  defaillant: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800',
  absent: 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-800',
  inverifiable: 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
};

const DIAGNOSTIC_STATUS_BADGE: Record<AuditDiagnosticStatus, string> = {
  Fonctionnel: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800',
  'Partiellement fonctionnel': 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800',
  Défectueux: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800',
  Manquant: 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-800',
  'À améliorer': 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800',
  'Non vérifiable': 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
};

export const ProjectAuditorView: React.FC<ProjectAuditorViewProps> = ({
  ownerUid,
  projects,
  activeProject,
  isOnline,
  onProjectUpdated,
  onTransferContext,
}) => {
  const project = activeProject || projects[0] || null;
  const [sourceMode, setSourceMode] = useState<'zip' | 'github' | 'url'>(
    project?.outputs.auditor.sourceMode || 'zip'
  );
  const [sourceLabel, setSourceLabel] = useState(project?.outputs.auditor.sourceLabel || '');
  const [expectationsText, setExpectationsText] = useState(
    project?.outputs.auditor.expectationsText || ''
  );
  const [zipData, setZipData] = useState<SafeZipInspectionResult | null>(null);
  const [githubData, setGithubData] = useState<Record<string, unknown> | null>(null);
  const [urlProbeData, setUrlProbeData] = useState<Record<string, unknown> | null>(null);

  const [inventoryItems, setInventoryItems] = useState<AuditInventoryItem[]>(
    project?.outputs.auditor.inventoryItems || []
  );
  const [diagnosticRows, setDiagnosticRows] = useState<AuditDiagnosticRow[]>(
    project?.outputs.auditor.diagnosticRows || []
  );
  const [inventoryZoneFilter, setInventoryZoneFilter] = useState<'all' | 'public_site' | 'admin_space'>('all');

  const [healthScore, setHealthScore] = useState<number | null>(
    project?.outputs.auditor.healthScore ?? null
  );
  const [summary, setSummary] = useState('');
  const [honestyNotice, setHonestyNotice] = useState('');
  const [findings, setFindings] = useState<AuditFindingItem[]>([]);
  const [repairSteps, setRepairSteps] = useState<AuditorRepairStep[]>([]);
  const [patchInstructions, setPatchInstructions] = useState(
    project?.outputs.auditor.lastPatchInstructions || ''
  );
  const [snapshots, setSnapshots] = useState<AuditorSnapshot[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!project) return;
    setSourceMode(project.outputs.auditor.sourceMode || 'zip');
    setSourceLabel(project.outputs.auditor.sourceLabel || '');
    setExpectationsText(project.outputs.auditor.expectationsText || '');
    setInventoryItems(project.outputs.auditor.inventoryItems || []);
    setDiagnosticRows(project.outputs.auditor.diagnosticRows || []);
    setPatchInstructions(project.outputs.auditor.lastPatchInstructions || '');
    setHealthScore(project.outputs.auditor.healthScore ?? null);
    void idbGetAuditSnapshots(project.id).then(setSnapshots);
  }, [project?.id]);

  if (!project) {
    return (
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center">
        <p className="text-sm text-slate-500">Créez ou sélectionnez un projet pour lancer un audit.</p>
      </div>
    );
  }

  const aiCfg = getEffectiveAiConfig(project);

  const persistAuditorState = async (
    patch: Partial<ProjectRecord['outputs']['auditor']>
  ) => {
    const updated = normalizeProjectRecord(
      {
        ...project,
        outputs: {
          ...project.outputs,
          auditor: {
            ...project.outputs.auditor,
            ...patch,
          },
        },
        updatedAt: new Date().toISOString(),
      },
      ownerUid
    );
    await saveProjectHybrid(updated, ownerUid, isOnline).catch(() => undefined);
    onProjectUpdated?.(updated);
    return updated;
  };

  const handleGenerateInventory = async (
    overrideSource?: {
      mode?: 'zip' | 'github' | 'url';
      zip?: SafeZipInspectionResult | null;
      github?: Record<string, unknown> | null;
      urlProbe?: Record<string, unknown> | null;
    }
  ) => {
    const effectiveMode = overrideSource?.mode || sourceMode;
    const filesSummary =
      effectiveMode === 'zip'
        ? overrideSource?.zip ?? zipData
        : effectiveMode === 'github'
        ? overrideSource?.github ?? githubData
        : null;
    const probe = effectiveMode === 'url' ? overrideSource?.urlProbe ?? urlProbeData : null;

    setBusy('inventory');
    try {
      const res = await studioApi.getAuditorInventory({
        sourceMode: effectiveMode,
        filesSummary,
        publicProbeResult: probe,
        framingData: project.framingData,
      });
      const existingById = new Map(inventoryItems.map((i) => [i.id, i]));
      const mergedItems: AuditInventoryItem[] = (res.items || []).map((raw, idx) => {
        const id = String(raw.id || `inv_${idx + 1}`);
        const prev = existingById.get(id);
        return {
          id,
          zone: raw.zone === 'admin_space' ? 'admin_space' : 'public_site',
          name: String(raw.name || `Élément #${idx + 1}`),
          itemType: (raw.itemType as AuditInventoryItem['itemType']) || 'module',
          location: String(raw.location || 'Application'),
          detectedStatus: (raw.detectedStatus as AuditDiagnosticStatus) || 'Non vérifiable',
          desiredBehavior: prev?.desiredBehavior || String(raw.desiredBehavior || ''),
        };
      });
      setInventoryItems(mergedItems);
      await persistAuditorState({ inventoryItems: mergedItems });
      setNotice({
        type: 'success',
        text: `Inventaire généré : ${mergedItems.filter((i) => i.zone === 'public_site').length} élément(s) Site public, ${mergedItems.filter((i) => i.zone === 'admin_space').length} élément(s) Espace administrateur.`,
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Impossible de générer l’inventaire automatique.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleZipUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy('zip');
    try {
      const inspected = await inspectZipArchiveSafely(file);
      setZipData(inspected);
      setSourceLabel(file.name);
      setNotice({
        type: 'success',
        text: `Archive inspectée en sécurité (${inspected.acceptedFiles.length} fichiers lus, zéro exécution).`,
      });
      await handleGenerateInventory({ mode: 'zip', zip: inspected });
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Erreur lecture ZIP.' });
    } finally {
      setBusy(null);
      e.target.value = '';
    }
  };

  const handleFetchGithub = async () => {
    if (!sourceLabel.trim()) return;
    setBusy('github');
    try {
      const res = await studioApi.importGithubRepo(sourceLabel.trim());
      setGithubData(res);
      setNotice({
        type: 'success',
        text: `Dépôt ${String(res.owner)}/${String(res.repo)} chargé pour audit.`,
      });
      await handleGenerateInventory({ mode: 'github', github: res });
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Erreur import GitHub.' });
    } finally {
      setBusy(null);
    }
  };

  const handleProbeUrl = async () => {
    if (!sourceLabel.trim()) return;
    setBusy('url');
    try {
      const res = await studioApi.verifyAuditUrl(sourceLabel.trim());
      setUrlProbeData(res);
      setNotice({
        type: res.reachable ? 'success' : 'error',
        text: String(res.message || 'Sonde HTTP effectuée.'),
      });
      await handleGenerateInventory({ mode: 'url', urlProbe: res });
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Erreur sonde URL.' });
    } finally {
      setBusy(null);
    }
  };

  const updateDesiredBehavior = (itemId: string, desiredBehavior: string) => {
    setInventoryItems((prev) =>
      prev.map((item) => (item.id === itemId ? { ...item, desiredBehavior } : item))
    );
  };

  const handleRunAudit = async () => {
    if (!isOnline && aiCfg.executionMode !== 'local') {
      setNotice({ type: 'error', text: 'L’audit IA nécessite une connexion au serveur (ou passez en mode Local).' });
      return;
    }
    const { taskId, signal } = taskManager.startTask({
      title: `Audit complet (${sourceMode.toUpperCase()})`,
      moduleId: 'auditor',
      projectId: project.id,
      projectName: project.name,
      currentStep: 'Analyse de l’inventaire, du code/HTML et production du tableau de diagnostic...',
      providerSelected: aiCfg.providerId,
      modelSelected: aiCfg.model,
      executionMode: aiCfg.executionMode,
      onRetry: () => void handleRunAudit(),
    });
    setBusy('analyze');
    setNotice(null);
    try {
      taskManager.updateTask(taskId, { status: 'in_progress', progress: 40 });
      const filesSummary =
        sourceMode === 'zip' ? zipData : sourceMode === 'github' ? githubData : null;
      const res = await studioApi.analyzeAudit(
        {
          providerId: aiCfg.providerId,
          model: aiCfg.model,
          executionMode: aiCfg.executionMode,
          title: project.framingData.identity.name || project.name,
          sourceMode,
          sourceLabel: sourceLabel || project.name,
          expectations: expectationsText,
          inventoryItems,
          filesSummary,
          publicProbeResult: sourceMode === 'url' ? urlProbeData : null,
        },
        signal
      );

      const report = res.report as {
        healthScore?: number;
        summary?: string;
        sourceHonestyNotice?: string;
        findings?: AuditFindingItem[];
        diagnosticRows?: AuditDiagnosticRow[];
        repairPlan?: Array<{
          id?: string;
          title?: string;
          targetArea?: string;
          description?: string;
          patchPreview?: string;
        }>;
      };

      const mappedFindings: AuditFindingItem[] = (report.findings || []).map((f, idx) => ({
        id: f.id || `finding_${idx + 1}`,
        status: (['fonctionnel', 'incomplet', 'defaillant', 'absent', 'inverifiable'].includes(
          f.status
        )
          ? f.status
          : 'inverifiable') as AuditFindingItem['status'],
        severity: f.severity || 'moyenne',
        area: f.area || 'Général',
        title: f.title || 'Constat',
        evidence: f.evidence || '',
        recommendation: f.recommendation || '',
      }));

      const mappedRows: AuditDiagnosticRow[] = (report.diagnosticRows || []).map((r, idx) => ({
        id: r.id || `diag_${idx + 1}`,
        name: r.name || `Élément #${idx + 1}`,
        itemType: r.itemType || 'module',
        location: r.location || 'Application',
        currentBehavior: r.currentBehavior || 'Constaté lors de l’analyse',
        desiredBehavior: r.desiredBehavior || 'Non précisé (aucune erreur implicite)',
        status: (['Fonctionnel', 'Partiellement fonctionnel', 'Défectueux', 'Manquant', 'À améliorer', 'Non vérifiable'].includes(
          r.status
        )
          ? r.status
          : 'Non vérifiable') as AuditDiagnosticStatus,
        problem: r.problem || 'Aucun problème bloquant détecté',
        cause: r.cause || 'Inspection statique / HTTP',
        causeCertainty: r.causeCertainty || 'non vérifiable',
        priority: r.priority || 'Moyenne',
        recommendedFix: r.recommendedFix || 'Aucune action immédiate',
        dependencies: Array.isArray(r.dependencies) ? r.dependencies : [],
      }));

      const mappedRepairs: AuditorRepairStep[] = (report.repairPlan || []).map((r, idx) => ({
        id: r.id || `repair_${idx + 1}`,
        title: r.title || `Correctif #${idx + 1}`,
        targetArea: r.targetArea || 'Module',
        description: r.description || '',
        patchPreview: r.patchPreview || '',
        authorized: false,
        applied: false,
      }));

      setHealthScore(typeof report.healthScore === 'number' ? report.healthScore : null);
      setSummary(report.summary || '');
      setHonestyNotice(report.sourceHonestyNotice || '');
      setFindings(mappedFindings);
      setDiagnosticRows(mappedRows);
      setRepairSteps(mappedRepairs);

      await persistAuditorState({
        lastAuditId: `audit_${Date.now()}`,
        sourceMode,
        sourceLabel: sourceLabel || project.name,
        expectationsText,
        healthScore: typeof report.healthScore === 'number' ? report.healthScore : null,
        lastAuditedAt: new Date().toISOString(),
        findingsCount: mappedRows.length || mappedFindings.length,
        inventoryItems,
        diagnosticRows: mappedRows,
      });

      const summaryText = `Audit terminé : ${mappedRows.length} ligne(s) de diagnostic, ${mappedFindings.length} constat(s).`;
      taskManager.completeTask(taskId, summaryText, {
        providerUsed: res.aiMeta?.providerUsed,
        modelUsed: res.aiMeta?.modelUsed || res.modelUsed,
        fallbackUsed: res.aiMeta?.fallbackUsed || Boolean(res.useLocalDeterministic),
        fallbackReason: res.aiMeta?.fallbackReason,
      });
      setNotice({ type: 'success', text: summaryText });
    } catch (err) {
      const msg =
        err instanceof ApiClientError
          ? `[HTTP ${err.httpStatus}] ${err.message}`
          : err instanceof Error
          ? err.message
          : 'Erreur audit.';
      taskManager.failTask(taskId, msg);
      setNotice({ type: 'error', text: msg });
    } finally {
      setBusy(null);
    }
  };

  const handleApplyRepairs = async () => {
    const approved = repairSteps.filter((s) => s.authorized && !s.applied);
    if (approved.length === 0) {
      setNotice({ type: 'error', text: 'Cochez au moins un correctif à autoriser.' });
      return;
    }
    const { taskId, signal } = taskManager.startTask({
      title: `Génération du patch (${approved.length} correctif(s))`,
      moduleId: 'auditor',
      projectId: project.id,
      projectName: project.name,
      currentStep: 'Création du point de restauration IndexedDB puis génération des instructions...',
      providerSelected: aiCfg.providerId,
      modelSelected: aiCfg.model,
      executionMode: aiCfg.executionMode,
      onRetry: () => void handleApplyRepairs(),
    });
    setBusy('repair');
    try {
      const snap: AuditorSnapshot = {
        versionId: `snap_${Date.now()}`,
        createdAt: new Date().toISOString(),
        label: `Avant ${approved.length} correctif(s) — ${new Date().toLocaleTimeString('fr-FR')}`,
        projectSnapshotJson: JSON.stringify(project),
      };
      const updatedSnaps = await idbSaveAuditSnapshot(project.id, snap);
      setSnapshots(updatedSnaps);

      taskManager.updateTask(taskId, {
        status: 'in_progress',
        progress: 50,
        currentStep: 'Génération des instructions de réparation non régressives...',
      });

      const res = await studioApi.generateAuditorRepair(
        {
          providerId: aiCfg.providerId,
          model: aiCfg.model,
          executionMode: aiCfg.executionMode,
          title: project.name,
          approvedSteps: approved,
          snapshotId: snap.versionId,
        },
        signal
      );

      setPatchInstructions(res.patchInstructions);
      setRepairSteps((prev) => prev.map((s) => (s.authorized ? { ...s, applied: true } : s)));
      await persistAuditorState({
        lastPatchInstructions: res.patchInstructions,
        appliedRepairsCount: (project.outputs.auditor.appliedRepairsCount || 0) + approved.length,
      });

      taskManager.completeTask(taskId, `Patch généré après sauvegarde ${snap.versionId}.`, {
        copyText: res.patchInstructions,
        providerUsed: res.aiMeta?.providerUsed,
        modelUsed: res.aiMeta?.modelUsed,
      });
      setNotice({
        type: 'success',
        text: `Sauvegarde ${snap.versionId} créée et correctifs autorisés générés.`,
      });
    } catch (err) {
      const msg =
        err instanceof ApiClientError
          ? `[HTTP ${err.httpStatus}] ${err.message}`
          : err instanceof Error
          ? err.message
          : 'Échec réparation.';
      taskManager.failTask(taskId, msg);
      setNotice({ type: 'error', text: msg });
    } finally {
      setBusy(null);
    }
  };

  const handleRestoreSnapshot = async (snap: AuditorSnapshot) => {
    try {
      const parsed = normalizeProjectRecord(
        JSON.parse(snap.projectSnapshotJson) as ProjectRecord,
        ownerUid
      );
      await saveProjectHybrid(parsed, ownerUid, isOnline);
      onProjectUpdated?.(parsed);
      setNotice({ type: 'success', text: `Dossier restauré depuis « ${snap.label} ».` });
    } catch {
      setNotice({ type: 'error', text: 'Impossible de restaurer cette sauvegarde.' });
    }
  };

  const filteredInventory = inventoryItems.filter((item) =>
    inventoryZoneFilter === 'all' ? true : item.zone === inventoryZoneFilter
  );

  return (
    <div className="space-y-6 max-w-6xl">
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold flex items-center gap-2">
              <ScanSearch className="h-5 w-5 text-blue-600" />
              Auditeur et Réparateur de Projets
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Auditez un ZIP, dépôt GitHub ou site web public, séparez l’inventaire Site public vs Espace administrateur, consultez le tableau de diagnostic en 11 colonnes et appliquez vos correctifs avec sauvegarde IndexedDB préalable.
            </p>
          </div>
          {onTransferContext && (diagnosticRows.length > 0 || patchInstructions) && (
            <button
              type="button"
              onClick={() =>
                onTransferContext({
                  sourceModule: 'auditor',
                  targetModule: 'prompts',
                  title: 'Injecter le plan de correction dans le Prompt de Mise à Jour (B)',
                  summary: `${diagnosticRows.length} élément(s) diagnostiqué(s)${patchInstructions ? ' + instructions de patch générées' : ''}.`,
                  previewText:
                    patchInstructions ||
                    diagnosticRows
                      .slice(0, 8)
                      .map((r) => `- [${r.status}] ${r.name} (${r.location}) -> ${r.recommendedFix}`)
                      .join('\n'),
                  data: {
                    updateGoals: patchInstructions
                      ? patchInstructions.slice(0, 2500)
                      : diagnosticRows
                          .filter((r) => r.status !== 'Fonctionnel')
                          .map((r) => `${r.name}: ${r.recommendedFix}`)
                          .join(' | '),
                  },
                })
              }
              className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 px-3.5 py-2 text-xs font-semibold text-white min-h-[40px]"
            >
              <ArrowRight className="h-3.5 w-3.5" />
              Transférer vers Prompts
            </button>
          )}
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

        <div className="flex flex-wrap gap-2">
          {[
            { id: 'zip', label: 'Archive ZIP', icon: HardDriveUpload },
            { id: 'github', label: 'Dépôt GitHub', icon: GitBranch },
            { id: 'url', label: 'Site Web Public (HTTPS)', icon: Globe },
          ].map((m) => {
            const Icon = m.icon;
            const active = sourceMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setSourceMode(m.id as 'zip' | 'github' | 'url')}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold border min-h-[40px] ${
                  active
                    ? 'bg-blue-600 border-blue-600 text-white'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {m.label}
              </button>
            );
          })}
        </div>

        {sourceMode === 'zip' ? (
          <label className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-4 py-3 text-xs cursor-pointer min-h-[44px]">
            <HardDriveUpload className="h-4 w-4 text-blue-600" />
            <span>
              {zipData
                ? `${zipData.archiveName} (${zipData.acceptedFiles.length} fichiers prêts)`
                : 'Importer un fichier .zip à auditer (zéro exécution)'}
            </span>
            <input type="file" accept=".zip" onChange={handleZipUpload} className="hidden" />
          </label>
        ) : (
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="url"
              value={sourceLabel}
              onChange={(e) => setSourceLabel(e.target.value)}
              placeholder={
                sourceMode === 'github'
                  ? 'https://github.com/utilisateur/depot'
                  : 'https://votre-application.com'
              }
              className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm min-h-[40px]"
            />
            <button
              type="button"
              disabled={busy === 'github' || busy === 'url'}
              onClick={sourceMode === 'github' ? handleFetchGithub : handleProbeUrl}
              className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold min-h-[40px]"
            >
              {sourceMode === 'github' ? 'Charger dépôt' : 'Sonder URL'}
            </button>
          </div>
        )}

        {sourceMode === 'url' && (
          <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
            <span>
              Audit par URL publique : seul le rendu HTTP/HTML public est inspectable. Le code backend et les règles Firestore restent marqués « Non vérifiable » sans ZIP ou GitHub.
            </span>
          </div>
        )}

        <textarea
          rows={3}
          value={expectationsText}
          onChange={(e) => setExpectationsText(e.target.value)}
          placeholder="Attentes globales (optionnel) — décrivez ce que le projet ou la page doit accomplir..."
          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
        />

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy === 'inventory'}
            onClick={() => void handleGenerateInventory()}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-4 py-2 text-xs font-semibold min-h-[42px]"
          >
            <ListChecks className="h-4 w-4 text-blue-600" />
            {busy === 'inventory' ? 'Inventaire...' : 'Générer inventaire (Public & Admin)'}
          </button>

          <button
            type="button"
            disabled={busy === 'analyze'}
            onClick={() => void handleRunAudit()}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white min-h-[42px]"
          >
            <Sparkles className="h-4 w-4" />
            {busy === 'analyze' ? 'Audit en cours...' : 'Lancer l’audit complet (11 colonnes)'}
          </button>
        </div>
      </section>

      {/* Inventaire Automatique : Site Public vs Espace Administrateur */}
      {inventoryItems.length > 0 && (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-semibold text-sm flex items-center gap-2">
                <ListChecks className="h-4 w-4 text-blue-600" />
                Inventaire Automatique ({inventoryItems.length} élément(s))
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Fonctionnement souhaité par élément (<strong>optionnel</strong> : un champ laissé vide n’est jamais signalé comme une erreur).
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'all', label: `Tout (${inventoryItems.length})` },
                  {
                    id: 'public_site',
                    label: `Site public (${inventoryItems.filter((i) => i.zone === 'public_site').length})`,
                  },
                  {
                    id: 'admin_space',
                    label: `Espace admin (${inventoryItems.filter((i) => i.zone === 'admin_space').length})`,
                  },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setInventoryZoneFilter(tab.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium border min-h-[36px] ${
                    inventoryZoneFilter === tab.id
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
            {filteredInventory.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 grid grid-cols-1 lg:grid-cols-12 gap-2 items-center text-xs"
              >
                <div className="lg:col-span-5 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                        item.zone === 'admin_space'
                          ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300'
                          : 'bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300'
                      }`}
                    >
                      {item.zone === 'admin_space' ? 'Espace admin' : 'Site public'}
                    </span>
                    <span className="font-semibold text-slate-900 dark:text-white">{item.name}</span>
                    <span className="text-[10px] font-mono text-slate-500">({item.itemType})</span>
                  </div>
                  <p className="text-[11px] font-mono text-slate-500 truncate">{item.location}</p>
                </div>

                <div className="lg:col-span-2">
                  <span
                    className={`inline-block rounded border px-2 py-0.5 text-[10px] font-semibold ${
                      DIAGNOSTIC_STATUS_BADGE[item.detectedStatus] || DIAGNOSTIC_STATUS_BADGE['Non vérifiable']
                    }`}
                  >
                    {item.detectedStatus}
                  </span>
                </div>

                <div className="lg:col-span-5">
                  <input
                    type="text"
                    value={item.desiredBehavior}
                    onChange={(e) => updateDesiredBehavior(item.id, e.target.value)}
                    placeholder="Fonctionnement souhaité (optionnel)..."
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs min-h-[36px]"
                  />
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Tableau de Diagnostic Complet en 11 Colonnes */}
      {(diagnosticRows.length > 0 || findings.length > 0 || summary) && (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold text-sm">Rapport & Tableau de Diagnostic Détaillé (11 colonnes)</h3>
            {healthScore !== null && (
              <span className="rounded-lg bg-blue-50 dark:bg-blue-950/50 px-3 py-1 text-xs font-mono text-blue-700 dark:text-blue-300">
                Score : {healthScore}/100
              </span>
            )}
          </div>
          {summary && <p className="text-xs text-slate-600 dark:text-slate-300">{summary}</p>}
          {honestyNotice && <p className="text-[11px] text-amber-600 dark:text-amber-400">{honestyNotice}</p>}

          {diagnosticRows.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left border-collapse text-[11px] min-w-[1150px]">
                <thead className="bg-slate-100 dark:bg-slate-950 text-slate-700 dark:text-slate-300 uppercase text-[10px]">
                  <tr>
                    <th className="p-2.5 border-b border-slate-200 dark:border-slate-800">Nom</th>
                    <th className="p-2.5 border-b border-slate-200 dark:border-slate-800">Type</th>
                    <th className="p-2.5 border-b border-slate-200 dark:border-slate-800">Emplacement</th>
                    <th className="p-2.5 border-b border-slate-200 dark:border-slate-800">Fonctionnement actuel</th>
                    <th className="p-2.5 border-b border-slate-200 dark:border-slate-800">Fonctionnement souhaité</th>
                    <th className="p-2.5 border-b border-slate-200 dark:border-slate-800">Statut</th>
                    <th className="p-2.5 border-b border-slate-200 dark:border-slate-800">Problème</th>
                    <th className="p-2.5 border-b border-slate-200 dark:border-slate-800">Cause confirmée / probable</th>
                    <th className="p-2.5 border-b border-slate-200 dark:border-slate-800">Priorité</th>
                    <th className="p-2.5 border-b border-slate-200 dark:border-slate-800">Action corrective</th>
                    <th className="p-2.5 border-b border-slate-200 dark:border-slate-800">Dépendances</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {diagnosticRows.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50 dark:hover:bg-slate-950/60 align-top">
                      <td className="p-2.5 font-semibold text-slate-900 dark:text-white">{row.name}</td>
                      <td className="p-2.5 font-mono text-slate-500">{row.itemType}</td>
                      <td className="p-2.5 font-mono text-slate-500">{row.location}</td>
                      <td className="p-2.5 text-slate-600 dark:text-slate-300">{row.currentBehavior}</td>
                      <td className="p-2.5 text-slate-600 dark:text-slate-300">{row.desiredBehavior}</td>
                      <td className="p-2.5 whitespace-nowrap">
                        <span
                          className={`inline-block rounded border px-2 py-0.5 text-[10px] font-semibold ${
                            DIAGNOSTIC_STATUS_BADGE[row.status] || DIAGNOSTIC_STATUS_BADGE['Non vérifiable']
                          }`}
                        >
                          {row.status}
                        </span>
                      </td>
                      <td className="p-2.5 text-slate-600 dark:text-slate-300">{row.problem}</td>
                      <td className="p-2.5 text-slate-600 dark:text-slate-300">
                        {row.cause}{' '}
                        <span className="text-[10px] text-slate-400">({row.causeCertainty})</span>
                      </td>
                      <td className="p-2.5 font-semibold">{row.priority}</td>
                      <td className="p-2.5 text-blue-700 dark:text-blue-300">{row.recommendedFix}</td>
                      <td className="p-2.5 font-mono text-slate-500">
                        {row.dependencies.length > 0 ? row.dependencies.join(', ') : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {findings.length > 0 && (
            <div className="space-y-2 pt-2">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Synthèse des constats ({findings.length})
              </p>
              {findings.map((f) => (
                <div
                  key={f.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold">
                      [{f.area}] {f.title}
                    </span>
                    <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold uppercase ${STATUS_BADGE[f.status]}`}>
                      {f.status}
                    </span>
                  </div>
                  {f.evidence && <p className="text-[11px] text-slate-500">{f.evidence}</p>}
                  {f.recommendation && (
                    <p className="text-[11px] text-blue-600 dark:text-blue-400">Action : {f.recommendation}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {repairSteps.length > 0 && (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-semibold text-sm">Plan de Réparation Contrôlé</h3>
              <p className="text-xs text-slate-500">Une sauvegarde IndexedDB est créée avant génération des correctifs.</p>
            </div>
            <button
              type="button"
              disabled={busy === 'repair'}
              onClick={() => void handleApplyRepairs()}
              className="rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-xs font-semibold text-white min-h-[40px]"
            >
              {busy === 'repair' ? 'Sauvegarde & Patch...' : 'Sauvegarder & Appliquer cochés'}
            </button>
          </div>
          <div className="space-y-2">
            {repairSteps.map((step) => (
              <div
                key={step.id}
                onClick={() =>
                  setRepairSteps((prev) =>
                    prev.map((s) => (s.id === step.id ? { ...s, authorized: !s.authorized } : s))
                  )
                }
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 cursor-pointer space-y-1"
              >
                <div className="flex items-center gap-2 text-xs font-semibold">
                  {step.authorized ? (
                    <CheckSquare className="h-4 w-4 text-emerald-600 shrink-0" />
                  ) : (
                    <Square className="h-4 w-4 text-slate-400 shrink-0" />
                  )}
                  <span>
                    {step.title} ({step.targetArea})
                  </span>
                </div>
                <p className="text-xs text-slate-500 pl-6">{step.description}</p>
              </div>
            ))}
          </div>
          {patchInstructions && (
            <pre className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 text-xs font-mono whitespace-pre-wrap max-h-64 overflow-y-auto">
              {patchInstructions}
            </pre>
          )}
        </section>
      )}

      {snapshots.length > 0 && (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2">
          <h3 className="font-semibold text-sm flex items-center gap-2">
            <History className="h-4 w-4 text-amber-500" />
            Points de Restauration Locaux (IndexedDB)
          </h3>
          {snapshots.map((snap) => (
            <div
              key={snap.versionId}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs"
            >
              <span>{snap.label}</span>
              <button
                type="button"
                onClick={() => void handleRestoreSnapshot(snap)}
                className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-3 py-1.5 text-white font-semibold min-h-[36px]"
              >
                <RotateCcw className="h-3 w-3" />
                Restaurer
              </button>
            </div>
          ))}
        </section>
      )}
    </div>
  );
};
