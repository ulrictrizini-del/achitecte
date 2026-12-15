import { ArrowRight, CheckCircle2, X } from 'lucide-react';
import type { ContextTransferPayload, StudioModuleId } from '../types/studio';

interface ContextTransferModalProps {
  payload: ContextTransferPayload | null;
  onCancel: () => void;
  onConfirm: (payload: ContextTransferPayload) => void;
}

const MODULE_TITLES: Record<StudioModuleId, string> = {
  dashboard: 'Tableau de Bord des Projets',
  framing: 'Architecte de Projets',
  architecture: 'Architecte Stack & Outils',
  prompts: 'Générateur de Prompts',
  builder_hub: "Centre de Création d'Applications",
  integrations: 'Centre des Intégrations',
  deployment: 'Centre de Déploiement',
  auditor: 'Auditeur et Réparateur de Projets',
  growth_center: 'Centre Publicité et Croissance',
  history: 'Historique des Projets',
  payments: 'Architecture Paiements',
};

export function ContextTransferModal({
  payload,
  onCancel,
  onConfirm,
}: ContextTransferModalProps) {
  if (!payload) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <span>{MODULE_TITLES[payload.sourceModule]}</span>
              <ArrowRight className="w-4 h-4 text-sky-500" />
              <span className="text-sky-600 dark:text-sky-400">{MODULE_TITLES[payload.targetModule]}</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {payload.title}
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[38px] min-w-[38px]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto">
          <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
            {payload.summary}
          </p>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Aperçu du contexte transféré (aucun secret inclus)
            </p>
            <pre className="text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words max-h-60 overflow-y-auto">
              {payload.previewText}
            </pre>
          </div>

          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Une fois confirmé, le contexte sera appliqué au module cible, persisté localement dans IndexedDB (et synchronisé Firestore si actif), puis le module s’ouvrira immédiatement.
          </p>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 min-h-[40px]"
          >
            Annuler
          </button>
          <button
            type="button"
            onClick={() => onConfirm(payload)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold min-h-[40px]"
          >
            <CheckCircle2 className="w-4 h-4" />
            Confirmer le transfert et ouvrir
          </button>
        </div>
      </div>
    </div>
  );
}
