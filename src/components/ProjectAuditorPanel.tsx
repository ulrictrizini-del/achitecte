import { useEffect, useState } from 'react';
import {
  CheckSquare,
  GitBranch,
  Globe,
  HardDriveUpload,
  History,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Square,
  Wrench,
} from 'lucide-react';
import { studioApi } from '../services/apiClient';
import { indexedDbStore } from '../services/indexedDbStore';
import type {
  AuditFindingItem,
  AuditorRepairStep,
  AuditorSnapshot,
  StudioProject,
} from '../types';
import { inspectZipArchiveSafely, type SafeZipInspectionResult } from '../utils/zipImportGuard';

interface ProjectAuditorPanelProps {
  project: StudioProject;
  selectedProvider: string;
  selectedModel: string;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject) => void;
  onRestoreProjectSnapshot: (restored: StudioProject) => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

const STATUS_BADGE: Record<AuditFindingItem['status'], string> = {
  fonctionnel: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  incomplet: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  defaillant: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  absent: 'bg-purple-500/15 text-purple-300 border-purple-500/30',
  inverifiable: 'bg-slate-700/40 text-slate-300 border-slate-600',
};

export function ProjectAuditorPanel({
  project,
  selectedProvider,
  selectedModel,
  onUpdateProject,
  onRestoreProjectSnapshot,
  onNotify,
}: ProjectAuditorPanelProps) {
  const auditor = project.outputs.auditor;

  const [sourceMode, setSourceMode] = useState<'zip' | 'github' | 'url'>(auditor.sourceMode || 'zip');
  const [sourceLabel, setSourceLabel] = useState(auditor.sourceLabel || '');
  const [expectationsText, setExpectationsText] = useState(auditor.expectationsText || '');

  const [zipData, setZipData] = useState<SafeZipInspectionResult | null>(null);
  const [githubData, setGithubData] = useState<Record<string, unknown> | null>(null);
  const [urlProbeData, setUrlProbeData] = useState<Record<string, unknown> | null>(null);

  const [healthScore, setHealthScore] = useState<number | null>(auditor.healthScore);
  const [summary, setSummary] = useState('');
  const [honestyNotice, setHonestyNotice] = useState('');
  const [findings, setFindings] = useState<AuditFindingItem[]>([]);
  const [repairSteps, setRepairSteps] = useState<AuditorRepairStep[]>([]);
  const [patchInstructions, setPatchInstructions] = useState('');
  const [snapshots, setSnapshots] = useState<AuditorSnapshot[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    void indexedDbStore.getAuditSnapshots(project.id).then(setSnapshots);
  }, [project.id]);

  const handleZipUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy('zip');
    try {
      const inspected = await inspectZipArchiveSafely(file);
      setZipData(inspected);
      setSourceLabel(file.name);
      onNotify(
        'success',
        `ZIP inspecté en toute sécurité (${inspected.acceptedFiles.length} fichiers lus, aucune exécution).`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Échec lecture archive ZIP.');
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
      onNotify('success', `Dépôt GitHub ${String(res.owner)}/${String(res.repo)} chargé pour audit.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erreur import GitHub.');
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
      onNotify(res.reachable ? 'success' : 'error', String(res.message || 'Sonde effectuée.'));
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erreur sonde URL.');
    } finally {
      setBusy(null);
    }
  };

  const handleRunAudit = async () => {
    setBusy('analyze');
    try {
      let filesSummary: unknown = null;
      if (sourceMode === 'zip') filesSummary = zipData;
      else if (sourceMode === 'github') filesSummary = githubData;

      const res = await studioApi.analyzeAudit({
        providerId: selectedProvider,
        model: selectedModel,
        title: project.framingData.identity.name || project.name,
        sourceMode,
        sourceLabel: sourceLabel || project.name,
        expectations: expectationsText,
        filesSummary,
        publicProbeResult: sourceMode === 'url' ? urlProbeData : null,
      });

      const report = res.report as {
        healthScore?: number;
        summary?: string;
        sourceHonestyNotice?: string;
        findings?: AuditFindingItem[];
        repairPlan?: Array<{
          id?: string;
          title?: string;
          targetArea?: string;
          description?: string;
          patchPreview?: string;
        }>;
      };

      const mappedFindings = (report.findings || []).map((f, idx) => ({
        id: f.id || `finding_${idx + 1}`,
        status: (['fonctionnel', 'incomplet', 'defaillant', 'absent', 'inverifiable'].includes(f.status)
          ? f.status
          : 'inverifiable') as AuditFindingItem['status'],
        severity: f.severity || 'moyenne',
        area: f.area || 'Général',
        title: f.title || 'Constat',
        evidence: f.evidence || '',
        recommendation: f.recommendation || '',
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
      setRepairSteps(mappedRepairs);

      onUpdateProject((p) => ({
        ...p,
        outputs: {
          ...p.outputs,
          auditor: {
            ...p.outputs.auditor,
            lastAuditId: `audit_${Date.now()}`,
            sourceMode,
            sourceLabel: sourceLabel || p.name,
            expectationsText,
            healthScore: typeof report.healthScore === 'number' ? report.healthScore : null,
            lastAuditedAt: new Date().toISOString(),
            findingsCount: mappedFindings.length,
          },
        },
      }));
      onNotify('success', `Audit terminé (${mappedFindings.length} constats classifiés).`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erreur pendant l’audit.');
    } finally {
      setBusy(null);
    }
  };

  const toggleRepairAuthorization = (stepId: string) => {
    setRepairSteps((prev) =>
      prev.map((s) => (s.id === stepId ? { ...s, authorized: !s.authorized } : s))
    );
  };

  const handleApplyAuthorizedRepairs = async () => {
    const approved = repairSteps.filter((s) => s.authorized && !s.applied);
    if (approved.length === 0) {
      onNotify('error', 'Cochez au moins une réparation pour donner votre autorisation explicite.');
      return;
    }

    setBusy('repair');
    try {
      // Sauvegarde automatique obligatoire avant toute correction
      const snapshot: AuditorSnapshot = {
        versionId: `snap_${Date.now()}`,
        createdAt: new Date().toISOString(),
        label: `Avant ${approved.length} correctif(s) — ${new Date().toLocaleTimeString('fr-FR')}`,
        projectSnapshotJson: JSON.stringify(project),
      };
      const updatedSnaps = await indexedDbStore.saveAuditSnapshot(project.id, snapshot);
      setSnapshots(updatedSnaps);

      const res = await studioApi.generateAuditorRepair({
        providerId: selectedProvider,
        model: selectedModel,
        title: project.framingData.identity.name || project.name,
        approvedSteps: approved,
        snapshotId: snapshot.versionId,
      });

      setPatchInstructions(res.patchInstructions);
      setRepairSteps((prev) =>
        prev.map((s) => (s.authorized ? { ...s, applied: true } : s))
      );

      onUpdateProject((p) => ({
        ...p,
        outputs: {
          ...p.outputs,
          auditor: {
            ...p.outputs.auditor,
            appliedRepairsCount: p.outputs.auditor.appliedRepairsCount + approved.length,
          },
        },
      }));
      onNotify('success', `Sauvegarde ${snapshot.versionId} créée et correctifs autorisés générés.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Échec génération correctifs.');
    } finally {
      setBusy(null);
    }
  };

  const handleRestoreSnapshot = (snap: AuditorSnapshot) => {
    try {
      const parsed = JSON.parse(snap.projectSnapshotJson) as StudioProject;
      onRestoreProjectSnapshot(parsed);
      onNotify('success', `Dossier restauré à l’état « ${snap.label} ».`);
    } catch {
      onNotify('error', 'Impossible de restaurer cette sauvegarde.');
    }
  };

  return (
    <div className="space-y-6 max-w-5xl">
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 sm:p-5 space-y-4">
        <div>
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <Wrench className="w-4 h-4 text-sky-400" />
            AI Project Auditor & Repair
          </h2>
          <p className="text-xs text-slate-400">
            Audite un projet ZIP, un dépôt GitHub ou un site web public par rapport à vos attentes, distingue les éléments invérifiables et exige votre autorisation avant toute correction avec sauvegarde préalable.
          </p>
        </div>

        {/* Source selector */}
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
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border min-h-[38px] ${
                  active
                    ? 'bg-sky-600 border-sky-500 text-white'
                    : 'bg-slate-950 border-slate-800 text-slate-300'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {m.label}
              </button>
            );
          })}
        </div>

        {sourceMode === 'zip' && (
          <label className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-slate-700 bg-slate-950 px-4 py-3 text-xs text-slate-300 cursor-pointer hover:border-sky-500/60 min-h-[44px]">
            <HardDriveUpload className="w-4 h-4 text-sky-400" />
            <span>
              {zipData
                ? `${zipData.archiveName} (${zipData.acceptedFiles.length} fichiers prêts)`
                : 'Importer un fichier .zip à auditer (jamais exécuté)'}
            </span>
            <input type="file" accept=".zip" onChange={handleZipUpload} className="hidden" />
          </label>
        )}

        {sourceMode !== 'zip' && (
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="url"
              value={sourceLabel}
              onChange={(e) => setSourceLabel(e.target.value)}
              placeholder={
                sourceMode === 'github'
                  ? 'https://github.com/proprietaire/depot'
                  : 'https://votre-site-public.com'
              }
              className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white min-h-[40px]"
            />
            <button
              type="button"
              onClick={sourceMode === 'github' ? handleFetchGithub : handleProbeUrl}
              disabled={busy === 'github' || busy === 'url'}
              className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold min-h-[40px]"
            >
              {sourceMode === 'github' ? 'Charger dépôt' : 'Sonder URL'}
            </button>
          </div>
        )}

        {sourceMode === 'url' && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200 flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Audit par URL publique : seul le rendu HTTP/HTML public est observable. Le code backend, la base de données et les règles serveur restent marqués « invérifiable » sans archive ZIP ou dépôt source.
            </span>
          </div>
        )}

        <div>
          <label className="block text-xs text-slate-400 mb-1">
            Ce que le projet, la page ou le module est censé faire (attentes libres)
          </label>
          <textarea
            rows={3}
            value={expectationsText}
            onChange={(e) => setExpectationsText(e.target.value)}
            placeholder="Ex. La page d'accueil doit présenter l'offre, le bouton Commander doit créer une commande vérifiée côté serveur, l'admin doit pouvoir valider les virements..."
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
        </div>

        <button
          type="button"
          onClick={handleRunAudit}
          disabled={busy === 'analyze'}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold min-h-[40px]"
        >
          <Sparkles className="w-4 h-4" />
          {busy === 'analyze' ? 'Audit en cours...' : 'Lancer l’audit complet'}
        </button>
      </section>

      {/* Audit Findings */}
      {(findings.length > 0 || summary) && (
        <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-white">Rapport d’Audit Technique</h3>
            {healthScore !== null && (
              <span className="rounded-lg bg-sky-500/15 border border-sky-500/30 px-3 py-1 text-xs font-mono text-sky-300">
                Score d’alignement : {healthScore}/100
              </span>
            )}
          </div>
          {summary && <p className="text-xs text-slate-300">{summary}</p>}
          {honestyNotice && <p className="text-[11px] text-amber-300">{honestyNotice}</p>}

          <div className="space-y-2">
            {findings.map((f) => (
              <div key={f.id} className="rounded-xl border border-slate-800 bg-slate-950 p-3 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white">
                    [{f.area}] {f.title}
                  </span>
                  <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold uppercase ${STATUS_BADGE[f.status]}`}>
                    {f.status}
                  </span>
                </div>
                {f.evidence && <p className="text-[11px] text-slate-400">Constat : {f.evidence}</p>}
                {f.recommendation && (
                  <p className="text-[11px] text-sky-300">Action : {f.recommendation}</p>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Repair Plan with Explicit Authorization */}
      {repairSteps.length > 0 && (
        <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-white">
                Plan de Réparation Contrôlé (Autorisation explicite requise)
              </h3>
              <p className="text-xs text-slate-400">
                Une sauvegarde complète est créée automatiquement avant l’application de tout correctif.
              </p>
            </div>
            <button
              type="button"
              onClick={handleApplyAuthorizedRepairs}
              disabled={busy === 'repair'}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold min-h-[40px]"
            >
              {busy === 'repair' ? 'Sauvegarde & Patch...' : 'Sauvegarder & Appliquer les correctifs cochés'}
            </button>
          </div>

          <div className="space-y-2">
            {repairSteps.map((step) => (
              <div
                key={step.id}
                onClick={() => toggleRepairAuthorization(step.id)}
                className={`rounded-xl border p-3 cursor-pointer transition space-y-1 ${
                  step.authorized
                    ? 'border-emerald-500/40 bg-emerald-500/10'
                    : 'border-slate-800 bg-slate-950'
                }`}
              >
                <div className="flex items-center gap-2">
                  {step.authorized ? (
                    <CheckSquare className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-500 shrink-0" />
                  )}
                  <span className="text-xs font-semibold text-white">
                    {step.title} ({step.targetArea})
                  </span>
                  {step.applied && (
                    <span className="ml-auto text-[10px] text-emerald-300 font-semibold">
                      PATCH GÉNÉRÉ
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-300 pl-6">{step.description}</p>
              </div>
            ))}
          </div>

          {patchInstructions && (
            <pre className="rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs font-mono text-slate-200 whitespace-pre-wrap max-h-72 overflow-y-auto">
              {patchInstructions}
            </pre>
          )}
        </section>
      )}

      {/* Snapshots & Restore */}
      {snapshots.length > 0 && (
        <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 sm:p-5 space-y-3">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <History className="w-4 h-4 text-amber-400" />
            Sauvegardes & Points de Restauration Locaux (IndexedDB)
          </h3>
          <div className="space-y-2">
            {snapshots.map((snap) => (
              <div
                key={snap.versionId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs"
              >
                <span className="text-slate-300">{snap.label}</span>
                <button
                  type="button"
                  onClick={() => handleRestoreSnapshot(snap)}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Restaurer
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
