import React, { useMemo, useState } from 'react';
import { ArrowRight, Boxes, Cpu, ExternalLink, Search, Wrench } from 'lucide-react';
import {
  ARCHITECTURES_CATALOG,
  PROJECT_TYPES_CATALOG,
  STACK_TOOLS_CATALOG,
} from '../data/catalog';
import { ToolServiceItem } from '../types/studio';

interface LibrariesViewProps {
  view: 'library_types' | 'library_tools' | 'library_architectures';
  customTools: ToolServiceItem[];
  onStartProjectWithType: (typeId: string) => void;
}

export const LibrariesView: React.FC<LibrariesViewProps> = ({
  view,
  customTools,
  onStartProjectWithType,
}) => {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');

  const allTools = useMemo(() => {
    const merged = [...STACK_TOOLS_CATALOG];
    for (const ct of customTools) {
      if (!merged.some((t) => t.id === ct.id)) {
        merged.push(ct);
      }
    }
    return merged;
  }, [customTools]);

  const filteredTools = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allTools.filter((t) => {
      if (categoryFilter !== 'all' && t.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.functionSummary.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q)
      );
    });
  }, [allTools, search, categoryFilter]);

  if (view === 'library_types') {
    return (
      <div className="space-y-5">
        <div>
          <h2 className="font-display text-lg font-bold flex items-center gap-2">
            <Boxes className="h-5 w-5 text-blue-600" />
            Bibliothèque des Types de Projets
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Démarrez directement un nouveau dossier avec un modèle pré-cadré selon le type d’application.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {PROJECT_TYPES_CATALOG.map((pt) => (
            <div
              key={pt.id}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-2">
                <span className="inline-block rounded-md bg-blue-50 dark:bg-blue-950/50 px-2 py-0.5 text-[11px] font-medium text-blue-700 dark:text-blue-300">
                  {pt.category}
                </span>
                <h3 className="font-semibold text-sm">{pt.label}</h3>
                <p className="text-xs text-slate-600 dark:text-slate-300">{pt.summary}</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Public type : {pt.typicalUsers}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onStartProjectWithType(pt.id)}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 px-3 py-2 text-xs font-semibold text-white"
              >
                Démarrer ce type de projet
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (view === 'library_tools') {
    const categories = Array.from(new Set(allTools.map((t) => t.category)));
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold flex items-center gap-2">
              <Wrench className="h-5 w-5 text-blue-600" />
              Catalogue des Outils, SDK & Services ({filteredTools.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Technologies validées utilisées par l’architecte pour composer les 3 paliers de stack.
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filtrer un outil ou service..."
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 py-2 text-sm"
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
          >
            <option value="all">Toutes catégories</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredTools.map((tool) => (
            <div
              key={tool.id}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="font-semibold text-sm">{tool.name}</h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {tool.category} · {tool.pricingTier} · {tool.difficulty}
                  </p>
                </div>
                {tool.officialUrl && (
                  <a
                    href={tool.officialUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    Site
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300">{tool.functionSummary}</p>
              <div className="flex flex-wrap gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5">
                  Coût : {tool.estimatedCost}
                </span>
                <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5">
                  Palier gratuit : {tool.freeTierLimits}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="font-display text-lg font-bold flex items-center gap-2">
          <Cpu className="h-5 w-5 text-blue-600" />
          Patrons d’Architectures Logiciels
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Modèles d’architecture éprouvés selon votre niveau d’ambition, contraintes budgétaires et sécurité.
        </p>
      </div>

      <div className="space-y-4">
        {ARCHITECTURES_CATALOG.map((arch) => (
          <div
            key={arch.id}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold text-base">{arch.name}</h3>
              <span className="rounded-lg bg-indigo-50 dark:bg-indigo-950/50 px-2.5 py-1 text-xs font-medium text-indigo-700 dark:text-indigo-300">
                {arch.style}
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">{arch.summary}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              <strong>Idéal pour :</strong> {arch.bestFor}
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 text-xs">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-950 p-3">
                <p className="font-semibold mb-1">Couches</p>
                <ul className="list-disc list-inside space-y-0.5 text-slate-600 dark:text-slate-300">
                  {arch.layers.map((l, i) => (
                    <li key={i}>{l}</li>
                  ))}
                </ul>
              </div>
              <div className="rounded-xl bg-emerald-50/50 dark:bg-emerald-950/20 p-3">
                <p className="font-semibold mb-1 text-emerald-700 dark:text-emerald-300">Avantages</p>
                <ul className="list-disc list-inside space-y-0.5 text-slate-600 dark:text-slate-300">
                  {arch.pros.map((p, i) => (
                    <li key={i}>{p}</li>
                  ))}
                </ul>
              </div>
              <div className="rounded-xl bg-amber-50/50 dark:bg-amber-950/20 p-3">
                <p className="font-semibold mb-1 text-amber-700 dark:text-amber-300">Points d’attention</p>
                <ul className="list-disc list-inside space-y-0.5 text-slate-600 dark:text-slate-300">
                  {arch.cons.map((c, i) => (
                    <li key={i}>{c}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
