import React, { useMemo, useState } from 'react';
import {
  Archive,
  Clock,
  Compass,
  Copy,
  FileText,
  FolderPlus,
  Layers,
  Megaphone,
  Rocket,
  ScanSearch,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { FREE_PROJECT_TEMPLATES, ProjectTemplate } from '../data/projectTemplates';
import { ActivityLogEntry, ProjectRecord } from '../types/studio';

interface DashboardViewProps {
  projects: ProjectRecord[];
  activeProjectId: string | null;
  activities: ActivityLogEntry[];
  mode: 'dashboard' | 'projects';
  onCreateProject: () => void;
  onCreateFromTemplate?: (template: ProjectTemplate) => void;
  onSelectProject: (projectId: string) => void;
  onDuplicateProject: (project: ProjectRecord) => void;
  onArchiveProject: (project: ProjectRecord) => void;
  onDeleteProject: (projectId: string) => void;
  onNavigate: (section: any) => void;
}

const STATUS_LABELS: Record<ProjectRecord['status'], string> = {
  preparation: 'En préparation',
  cadre: 'Cadré',
  prompt_genere: 'Prompt généré',
  finalise: 'Finalisé',
  archive: 'Archivé',
};

const STATUS_BADGE: Record<ProjectRecord['status'], string> = {
  preparation: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  cadre: 'bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300',
  prompt_genere: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300',
  finalise: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300',
  archive: 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300',
};

export const DashboardView: React.FC<DashboardViewProps> = ({
  projects,
  activeProjectId,
  activities,
  mode,
  onCreateProject,
  onCreateFromTemplate,
  onSelectProject,
  onDuplicateProject,
  onArchiveProject,
  onDeleteProject,
  onNavigate,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ProjectRecord['status']>('all');

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || projects[0] || null,
    [projects, activeProjectId]
  );

  const filteredProjects = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return projects.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sector.toLowerCase().includes(q) ||
        p.targetAI.toLowerCase().includes(q) ||
        (p.brandName || '').toLowerCase().includes(q)
      );
    });
  }, [projects, searchTerm, statusFilter]);

  const stats = useMemo(() => {
    const activeCount = projects.filter((p) => p.status !== 'archive').length;
    const promptsTotal = projects.reduce((sum, p) => sum + (p.promptsCount || 0), 0);
    const framedCount = projects.filter((p) => Boolean(p.outputs.architecture)).length;
    const pendingSyncCount = projects.filter(
      (p) => p.syncState === 'pending' || p.syncState === 'pending_sync' || p.syncState === 'error'
    ).length;
    return { activeCount, promptsTotal, framedCount, pendingSyncCount };
  }, [projects]);

  return (
    <div className="space-y-6">
      {mode === 'dashboard' && (
        <>
          {/* Hero KPI strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Projets actifs</p>
              <p className="mt-2 text-2xl font-bold font-display">{stats.activeCount}</p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {projects.length} dossier(s) au total
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Architectures générées</p>
              <p className="mt-2 text-2xl font-bold font-display text-blue-600 dark:text-blue-400">
                {stats.framedCount}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Stacks comparées & chiffrées</p>
            </div>
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Prompts produits</p>
              <p className="mt-2 text-2xl font-bold font-display text-indigo-600 dark:text-indigo-400">
                {stats.promptsTotal}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Création & mise à jour</p>
            </div>
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Synchronisation</p>
              <p className="mt-2 text-2xl font-bold font-display text-emerald-600 dark:text-emerald-400">
                {stats.pendingSyncCount === 0 ? 'À jour' : `${stats.pendingSyncCount} en attente`}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">IndexedDB + Firestore</p>
            </div>
          </div>

          {/* Active project quick launch */}
          {activeProject && (
            <div className="rounded-2xl border border-blue-200 dark:border-blue-900/60 bg-gradient-to-br from-blue-50/80 to-white dark:from-blue-950/30 dark:to-slate-900 p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
              <div className="space-y-1">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300">
                  <Sparkles className="h-3.5 w-3.5" />
                  Dossier actif
                </span>
                <h2 className="text-xl font-bold font-display">{activeProject.name}</h2>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  {activeProject.sector} · IA cible : {activeProject.targetAI} ·{' '}
                  {STATUS_LABELS[activeProject.status]}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => onNavigate('framing')}
                  className="inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 px-4 py-2 text-xs font-semibold text-white min-h-[40px]"
                >
                  <Compass className="h-4 w-4" />
                  Continuer le cadrage
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('architecture')}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-700 min-h-[40px]"
                >
                  <Layers className="h-4 w-4" />
                  Architecture
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('builder_hub')}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-700 min-h-[40px]"
                >
                  <Rocket className="h-4 w-4" />
                  Builder Hub
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('auditor')}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-700 min-h-[40px]"
                >
                  <ScanSearch className="h-4 w-4" />
                  Auditeur
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('growth_center')}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-700 min-h-[40px]"
                >
                  <Megaphone className="h-4 w-4" />
                  Publicité & Croissance
                </button>
              </div>
            </div>
          )}

          {/* Starter Templates 0€ */}
          {onCreateFromTemplate && (
            <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-sm font-bold flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-emerald-600" />
                    Démarrer depuis un modèle 100 % gratuit (1 clic)
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Modèles pré-cadrés sans carte bancaire requise pour lancer un projet en quelques secondes.
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {FREE_PROJECT_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => onCreateFromTemplate(tpl)}
                    className="text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 hover:border-blue-500 p-4 space-y-2 transition flex flex-col justify-between"
                  >
                    <div className="space-y-1.5">
                      <span className="inline-block rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 px-2 py-0.5 text-[10px] font-semibold">
                        {tpl.badge}
                      </span>
                      <h3 className="font-semibold text-xs text-slate-900 dark:text-white">
                        {tpl.title}
                      </h3>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-3">
                        {tpl.description}
                      </p>
                    </div>
                    <p className="text-[11px] font-medium text-blue-600 dark:text-blue-400 pt-1">
                      {tpl.monthlyCostLabel}
                    </p>
                  </button>
                ))}
              </div>
            </section>
          )}
        </>
      )}

      {/* Projects list & search */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold">
              {mode === 'projects' ? 'Gestion des projets' : 'Vos dossiers récents'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Sélectionnez, dupliquez ou archivez un dossier. Tous vos choix sont persistés localement et sur Firestore.
            </p>
          </div>
          <button
            type="button"
            onClick={onCreateProject}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 px-4 py-2 text-xs font-semibold text-white"
          >
            <FolderPlus className="h-4 w-4" />
            Nouveau projet
          </button>
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Rechercher par nom, secteur, marque ou IA cible..."
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 py-2 text-sm"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | ProjectRecord['status'])}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
          >
            <option value="all">Tous les statuts</option>
            <option value="preparation">En préparation</option>
            <option value="cadre">Cadré</option>
            <option value="prompt_genere">Prompt généré</option>
            <option value="finalise">Finalisé</option>
            <option value="archive">Archivé</option>
          </select>
        </div>

        {filteredProjects.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-700 p-8 text-center space-y-3">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Aucun projet trouvé pour ce filtre.
            </p>
            <button
              type="button"
              onClick={onCreateProject}
              className="inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 px-4 py-2 text-xs font-semibold text-white"
            >
              <FolderPlus className="h-4 w-4" />
              Créer un premier projet
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredProjects.map((proj) => {
              const isSelected = proj.id === activeProjectId;
              return (
                <div
                  key={proj.id}
                  onClick={() => onSelectProject(proj.id)}
                  className={`rounded-xl border p-4 cursor-pointer transition space-y-3 ${
                    isSelected
                      ? 'border-blue-500 bg-blue-50/40 dark:bg-blue-950/20'
                      : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="font-semibold text-sm truncate">
                        {proj.framingData.identity.name || proj.name}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {proj.sector} · {proj.targetAI}
                      </p>
                    </div>
                    <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium ${STATUS_BADGE[proj.status]}`}>
                      {STATUS_LABELS[proj.status]}
                    </span>
                  </div>

                  <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                    {proj.framingData.identity.summary || 'Aucune description renseignée pour le moment.'}
                  </p>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500">
                    <span>
                      {proj.promptsCount} prompt(s) · MàJ{' '}
                      {new Date(proj.updatedAt).toLocaleDateString('fr-FR')}
                    </span>
                    <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectProject(proj.id);
                          onNavigate('dossier');
                        }}
                        className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                        title="Ouvrir dossier 16 livrables"
                      >
                        <FileText className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDuplicateProject(proj)}
                        className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                        title="Dupliquer"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onArchiveProject(proj)}
                        className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                        title={proj.status === 'archive' ? 'Désarchiver' : 'Archiver'}
                      >
                        <Archive className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteProject(proj.id)}
                        className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                        title="Supprimer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Activity timeline */}
      {mode === 'dashboard' && activities.length > 0 && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <h3 className="font-display text-sm font-bold flex items-center gap-2">
            <Clock className="h-4 w-4 text-blue-500" />
            Activité récente
          </h3>
          <div className="space-y-2">
            {activities.slice(0, 8).map((act) => (
              <div
                key={act.id}
                className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs"
              >
                <div>
                  <span className="font-semibold">{act.action}</span>{' '}
                  <span className="text-slate-500 dark:text-slate-400">— {act.details}</span>
                </div>
                <span className="text-[11px] text-slate-400 shrink-0">
                  {new Date(act.createdAt).toLocaleTimeString('fr-FR', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
