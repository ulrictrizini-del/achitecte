import React, { useMemo, useState } from 'react';
import { Check, Copy, GitGraph } from 'lucide-react';
import type { ProjectRecord } from '../types/studio';

interface ArchitectureDiagramCardProps {
  project: ProjectRecord;
}

export function generateMermaidArchitecture(project: ProjectRecord): string {
  const needs = project.framingData.technicalNeeds;
  const tier = project.outputs.chosenTier || 'equilibree';
  const payEnabled = needs.paymentsRequired || project.outputs.paymentArchitecture.enabled;

  const lines = [
    'flowchart LR',
    '  User["Navigateur / PWA (React + Vite)"] -->|Local-First| IDB[("IndexedDB Cache")]',
    '  User -->|HTTPS /api/*| Server["Proxy Express (Node.js)"]',
  ];

  if (needs.authRequired) {
    lines.push('  User -->|Google OAuth| Auth["Firebase Auth"]');
  }

  lines.push('  Server -->|Clé serveur .env| AI["Gemini / Groq / OpenRouter"]');

  if (needs.authRequired || needs.realtimeRequired || tier !== 'economique') {
    lines.push('  User <-->|Sync sécurisée| DB[("Firestore")]');
  }

  if (payEnabled) {
    lines.push('  Server -->|Webhooks HMAC| Pay["Stripe / PayPal / Mobile Money"]');
  }

  return lines.join('\n');
}

export const ArchitectureDiagramCard: React.FC<ArchitectureDiagramCardProps> = ({ project }) => {
  const [copied, setCopied] = useState(false);
  const mermaidCode = useMemo(() => generateMermaidArchitecture(project), [project]);

  const needs = project.framingData.technicalNeeds;
  const payEnabled = needs.paymentsRequired || project.outputs.paymentArchitecture.enabled;
  const showCloudDb =
    needs.authRequired || needs.realtimeRequired || (project.outputs.chosenTier || 'equilibree') !== 'economique';

  const handleCopyMermaid = async () => {
    await navigator.clipboard.writeText(mermaidCode).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="font-semibold text-sm flex items-center gap-2">
            <GitGraph className="h-4 w-4 text-blue-600" />
            Schéma d’Architecture Dynamique & Export Mermaid
          </h4>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Visualisation générée automatiquement selon vos besoins (Auth, Paiements, Sync, Proxy IA).
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleCopyMermaid()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? 'Mermaid copié' : 'Copier Mermaid.js'}
        </button>
      </div>

      {/* Responsive Clean SVG Architecture Diagram */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 overflow-x-auto">
        <svg
          viewBox="0 0 760 220"
          className="w-full min-w-[540px] h-auto"
          role="img"
          aria-label="Diagramme d'architecture applicative"
        >
          <defs>
            <marker
              id="arch-arrow"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#3b82f6" />
            </marker>
          </defs>

          {/* Connections */}
          <line x1="200" y1="110" x2="290" y2="110" stroke="#3b82f6" strokeWidth="2" markerEnd="url(#arch-arrow)" />
          <line x1="110" y1="145" x2="110" y2="168" stroke="#10b981" strokeWidth="2" markerEnd="url(#arch-arrow)" />
          <line x1="470" y1="95" x2="555" y2="55" stroke="#3b82f6" strokeWidth="2" markerEnd="url(#arch-arrow)" />
          {showCloudDb && (
            <line x1="470" y1="115" x2="555" y2="115" stroke="#3b82f6" strokeWidth="2" markerEnd="url(#arch-arrow)" />
          )}
          {payEnabled && (
            <line x1="470" y1="135" x2="555" y2="175" stroke="#10b981" strokeWidth="2" markerEnd="url(#arch-arrow)" />
          )}

          {/* Client Node */}
          <rect x="20" y="72" width="180" height="72" rx="12" fill="#eff6ff" stroke="#3b82f6" strokeWidth="1.5" />
          <text x="110" y="102" textAnchor="middle" fontSize="12" fontWeight="700" fill="#1e3a8a">
            Frontend PWA / SPA
          </text>
          <text x="110" y="122" textAnchor="middle" fontSize="10" fill="#3b82f6">
            React 19 + Tailwind CSS
          </text>

          {/* Local IndexedDB */}
          <rect x="20" y="168" width="180" height="40" rx="10" fill="#ecfdf5" stroke="#10b981" strokeWidth="1.5" />
          <text x="110" y="192" textAnchor="middle" fontSize="11" fontWeight="600" fill="#065f46">
            IndexedDB (Hors ligne)
          </text>

          {/* Express Server Node */}
          <rect x="292" y="72" width="178" height="72" rx="12" fill="#f8fafc" stroke="#475569" strokeWidth="1.5" />
          <text x="381" y="102" textAnchor="middle" fontSize="12" fontWeight="700" fill="#0f172a">
            Backend Proxy Express
          </text>
          <text x="381" y="122" textAnchor="middle" fontSize="10" fill="#475569">
            Clés .env · Coffre AES-256
          </text>

          {/* AI Node */}
          <rect x="558" y="24" width="182" height="52" rx="10" fill="#eef2ff" stroke="#6366f1" strokeWidth="1.5" />
          <text x="649" y="47" textAnchor="middle" fontSize="11" fontWeight="700" fill="#312e81">
            Modèles IA Serveur
          </text>
          <text x="649" y="63" textAnchor="middle" fontSize="10" fill="#4f46e5">
            Gemini / Groq / OpenRouter
          </text>

          {/* Firebase / DB Node */}
          <rect
            x="558"
            y="88"
            width="182"
            height="52"
            rx="10"
            fill={showCloudDb ? '#fff7ed' : '#f1f5f9'}
            stroke={showCloudDb ? '#f97316' : '#cbd5e1'}
            strokeWidth="1.5"
            strokeDasharray={showCloudDb ? undefined : '4 4'}
          />
          <text x="649" y="111" textAnchor="middle" fontSize="11" fontWeight="700" fill="#7c2d12">
            {needs.authRequired ? 'Firebase Auth + Firestore' : 'Firestore Cloud (Optionnel)'}
          </text>
          <text x="649" y="127" textAnchor="middle" fontSize="10" fill="#9a3412">
            {showCloudDb ? 'Règles strictes & Synchro' : 'Mode statique léger'}
          </text>

          {/* Payments Node */}
          <rect
            x="558"
            y="152"
            width="182"
            height="52"
            rx="10"
            fill={payEnabled ? '#ecfdf5' : '#f1f5f9'}
            stroke={payEnabled ? '#10b981' : '#cbd5e1'}
            strokeWidth="1.5"
            strokeDasharray={payEnabled ? undefined : '4 4'}
          />
          <text x="649" y="175" textAnchor="middle" fontSize="11" fontWeight="700" fill="#065f46">
            Passerelles Paiement
          </text>
          <text x="649" y="191" textAnchor="middle" fontSize="10" fill="#047857">
            {payEnabled ? 'Webhooks HMAC Idempotents' : 'Désactivé (0 €)'}
          </text>
        </svg>
      </div>
    </div>
  );
};
