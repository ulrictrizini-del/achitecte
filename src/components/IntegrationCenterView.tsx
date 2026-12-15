import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  KeyRound,
  Lock,
  Plug,
  RefreshCw,
  Rocket,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { studioApi } from '../services/apiClient';
import {
  ContextTransferPayload,
  IntegrationServiceConfig,
  ProjectRecord,
} from '../types/studio';
import { normalizeProjectRecord } from '../utils/firestoreNormalizer';

interface IntegrationCenterViewProps {
  projects: ProjectRecord[];
  activeProject: ProjectRecord | null;
  isOnline: boolean;
  onSelectProject: (projectId: string) => void;
  onChangeProject: (updated: ProjectRecord) => void;
  onSaveProject: (updated: ProjectRecord) => Promise<void> | void;
  onNavigateToDeployment: () => void;
  onTransferContext?: (payload: ContextTransferPayload) => void;
}

const INTEGRATIONS_LIST = [
  { id: 'paygate_to', label: 'PayGate.to (Cartes -> USDC Polygon)', fields: ['walletAddress', 'callbackSecret'] },
  { id: 'stripe', label: 'Stripe Checkout & Webhooks', fields: ['publishableKey', 'secretKey', 'webhookSecret'] },
  { id: 'mollie', label: 'Mollie Europe (Cartes / SEPA)', fields: ['apiKey', 'profileId'] },
  { id: 'paypal', label: 'PayPal Orders v2', fields: ['clientId', 'clientSecret', 'webhookId'] },
  { id: 'nowpayments_polygon', label: 'NOWPayments (Crypto & Polygon)', fields: ['apiKey', 'ipnSecret'] },
  { id: 'paymegate', label: 'PayMeGate (Cartes & Wallets)', fields: ['merchantKey', 'apiSecret', 'webhookSecret'] },
  { id: 'oxapay', label: 'OxaPay (Crypto Gateway)', fields: ['merchantApiKey', 'webhookSecret'] },
  { id: 'plisio', label: 'Plisio (Crypto Invoicing)', fields: ['secretKey'] },
  { id: 'btcpay', label: 'BTCPay Server (Auto-hébergé)', fields: ['apiKey', 'webhookSecret'] },
  { id: 'mobile_money', label: 'Mobile Money (FedaPay / Paystack)', fields: ['publicKey', 'secretKey', 'webhookSecret'] },
  { id: 'firebase', label: 'Firebase / Google Cloud', fields: ['projectId', 'serviceAccountEmail'] },
  { id: 'github', label: 'GitHub Repository / Actions', fields: ['repoOwner', 'personalAccessToken'] },
  { id: 'bolt_diy', label: 'Bolt.diy Instance API', fields: ['instanceUrl', 'apiKey'] },
];

export const IntegrationCenterView: React.FC<IntegrationCenterViewProps> = ({
  projects,
  activeProject,
  isOnline,
  onSelectProject,
  onChangeProject,
  onSaveProject,
  onNavigateToDeployment,
  onTransferContext,
}) => {
  const [selectedServiceId, setSelectedServiceId] = useState('paygate_to');
  const [vaultEnabled, setVaultEnabled] = useState<boolean | null>(null);
  const [vaultMessage, setVaultMessage] = useState('');
  const [metaByService, setMetaByService] = useState<
    Record<string, Record<string, { maskedPreview: string; updatedAt: string }>>
  >({});
  const [secretKeyName, setSecretKeyName] = useState('clientSecret');
  const [secretValue, setSecretValue] = useState('');
  const [nonSecretEndpoint, setNonSecretEndpoint] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!activeProject || !isOnline) return;
    let mounted = true;
    studioApi
      .getProjectVaultStatus(
        activeProject.id,
        INTEGRATIONS_LIST.map((i) => i.id)
      )
      .then((res) => {
        if (!mounted) return;
        setVaultEnabled(res.vault.vaultStorageEnabled);
        setVaultMessage(res.vault.message);
        setMetaByService(res.metaByService || {});
      })
      .catch(() => {
        if (!mounted) return;
        setVaultEnabled(false);
      });
    return () => {
      mounted = false;
    };
  }, [activeProject, isOnline]);

  const activeEndpointValue =
    activeProject?.outputs.integrationCenter.services[selectedServiceId]?.nonSecretValues?.endpoint || '';

  useEffect(() => {
    setNonSecretEndpoint(activeEndpointValue);
  }, [selectedServiceId, activeProject?.id, activeEndpointValue]);

  if (!activeProject) {
    return (
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center">
        <p className="text-sm text-slate-500">Sélectionnez un projet pour gérer ses intégrations.</p>
      </div>
    );
  }

  const integration = activeProject.outputs.integrationCenter;
  const currentService: IntegrationServiceConfig = integration.services[selectedServiceId] || {
    serviceId: selectedServiceId,
    enabled: false,
    nonSecretValues: {},
    status: 'non_configure',
    lastVerifiedAt: null,
    lastMessage: '',
    vaultMaskedFields: {},
  };

  const patchIntegration = async (
    updater: (prev: ProjectRecord['outputs']['integrationCenter']) => ProjectRecord['outputs']['integrationCenter'],
    msg?: string
  ) => {
    const next = normalizeProjectRecord(
      {
        ...activeProject,
        outputs: {
          ...activeProject.outputs,
          integrationCenter: {
            ...updater(activeProject.outputs.integrationCenter),
            lastUpdatedAt: new Date().toISOString(),
          },
        },
        updatedAt: new Date().toISOString(),
      },
      activeProject.ownerId
    );
    onChangeProject(next);
    await onSaveProject(next);
    if (msg) setNotice({ type: 'success', text: msg });
  };

  const handleSaveSecret = async () => {
    if (!secretKeyName.trim() || !secretValue.trim()) {
      setNotice({ type: 'error', text: 'Renseignez le nom du champ et la clé secrète.' });
      return;
    }
    setBusy('saveSecret');
    try {
      const res = await studioApi.saveVaultSecrets(activeProject.id, selectedServiceId, {
        [secretKeyName.trim()]: secretValue.trim(),
      });
      const maskedUpdate: Record<string, string> = {};
      for (const [k, v] of Object.entries(res.storedMeta || {})) {
        maskedUpdate[k] = v.maskedPreview;
      }
      setMetaByService((prev) => ({
        ...prev,
        [selectedServiceId]: {
          ...(prev[selectedServiceId] || {}),
          ...Object.fromEntries(
            Object.entries(maskedUpdate).map(([k, m]) => [
              k,
              { maskedPreview: m, updatedAt: new Date().toISOString() },
            ])
          ),
        },
      }));
      setSecretValue('');
      await patchIntegration(
        (ic) => ({
          ...ic,
          services: {
            ...ic.services,
            [selectedServiceId]: {
              ...currentService,
              enabled: true,
              status: 'informations_fournies',
              nonSecretValues: nonSecretEndpoint
                ? { ...currentService.nonSecretValues, endpoint: nonSecretEndpoint }
                : currentService.nonSecretValues,
              vaultMaskedFields: {
                ...currentService.vaultMaskedFields,
                ...maskedUpdate,
              },
              lastMessage: res.message,
            },
          },
        }),
        'Secret chiffré AES-256-GCM dans le coffre serveur (aucun secret en clair côté navigateur).'
      );
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Erreur coffre serveur.' });
    } finally {
      setBusy(null);
    }
  };

  const handleVerifyIntegration = async () => {
    setBusy('verify');
    try {
      const res = await studioApi.verifyIntegration({
        projectId: activeProject.id,
        serviceId: selectedServiceId,
        nonSecretValues: currentService.nonSecretValues,
      });
      await patchIntegration((ic) => ({
        ...ic,
        services: {
          ...ic.services,
          [selectedServiceId]: {
            ...currentService,
            status: res.verified ? 'connexion_testee' : 'non_verifiable_automatiquement',
            lastVerifiedAt: new Date().toISOString(),
            lastMessage: res.message,
          },
        },
      }));
      setNotice({ type: res.verified ? 'success' : 'error', text: res.message });
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Échec vérification.' });
    } finally {
      setBusy(null);
    }
  };

  const handleRevokeSecrets = async () => {
    setBusy('revoke');
    try {
      const res = await studioApi.revokeVaultSecrets(activeProject.id, selectedServiceId);
      setMetaByService((prev) => {
        const copy = { ...prev };
        delete copy[selectedServiceId];
        return copy;
      });
      await patchIntegration(
        (ic) => ({
          ...ic,
          services: {
            ...ic.services,
            [selectedServiceId]: {
              ...currentService,
              vaultMaskedFields: {},
              status: 'non_configure',
              lastMessage: res.message,
            },
          },
        }),
        `${res.revokedCount} secret(s) révoqué(s) du coffre serveur.`
      );
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Erreur révocation.' });
    } finally {
      setBusy(null);
    }
  };

  const storedMeta = metaByService[selectedServiceId] || {};

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold flex items-center gap-2">
            <Plug className="h-5 w-5 text-blue-600" />
            Centre d’Intégrations & Coffre Chiffré (AES-256-GCM)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Configurez vos connecteurs externes en environnement Sandbox ou Production sans jamais stocker de clés en clair côté client.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={activeProject.id}
            onChange={(e) => onSelectProject(e.target.value)}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs min-h-[40px]"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {onTransferContext && (
            <button
              type="button"
              onClick={() => {
                const activeIds = Object.values(integration.services)
                  .filter((s) => s.enabled)
                  .map((s) => `${s.serviceId} (${s.status})`);
                onTransferContext({
                  sourceModule: 'integrations',
                  targetModule: 'deployment',
                  projectId: activeProject.id,
                  title: 'Transférer l’état des intégrations vers le Déploiement',
                  summary: `Services configurés (${integration.environment}) : ${activeIds.join(', ') || 'aucun encore'}.`,
                  previewText: [
                    `Environnement : ${integration.environment}`,
                    `Services configurés : ${activeIds.join(', ') || 'Aucun'}`,
                    'Vérifiez les variables serveur correspondantes dans le centre de déploiement (zéro secret exporté).',
                  ].join('\n'),
                  data: {
                    integrationEnvironment: integration.environment,
                    configuredServices: activeIds,
                  },
                });
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[40px]"
            >
              <ArrowRight className="h-3.5 w-3.5" />
              Transférer vers Déploiement
            </button>
          )}
          <button
            type="button"
            onClick={onNavigateToDeployment}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white min-h-[40px]"
          >
            <Rocket className="h-3.5 w-3.5" />
            Déploiement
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

      {/* Environment & Vault status */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Lock className="h-5 w-5 text-emerald-600" />
          <div>
            <p className="text-sm font-semibold">
              Coffre serveur :{' '}
              {vaultEnabled === null
                ? 'Vérification...'
                : vaultEnabled
                ? 'Actif (AES-256-GCM)'
                : 'Clé serveur INTEGRATION_VAULT_KEY non définie'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {vaultMessage || 'Les secrets chiffrés ne sont jamais renvoyés en clair dans le navigateur.'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-500">Environnement :</span>
          <select
            value={integration.environment}
            onChange={(e) =>
              void patchIntegration((ic) => ({
                ...ic,
                environment: e.target.value as 'sandbox' | 'production',
              }))
            }
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs font-semibold"
          >
            <option value="sandbox">Sandbox / Test</option>
            <option value="production">Production</option>
          </select>
        </div>
      </section>

      {/* Services selector + Secret form */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-1.5">
          {INTEGRATIONS_LIST.map((item) => {
            const cfg = integration.services[item.id];
            const active = selectedServiceId === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setSelectedServiceId(item.id);
                  setSecretKeyName(item.fields[0] || 'apiKey');
                }}
                className={`w-full text-left rounded-xl px-3 py-2.5 text-xs font-medium flex items-center justify-between transition ${
                  active
                    ? 'bg-blue-600 text-white'
                    : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                }`}
              >
                <span>{item.label}</span>
                {cfg?.enabled && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] ${
                      active ? 'bg-white/20 text-white' : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                    }`}
                  >
                    Actif
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="lg:col-span-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-semibold text-sm">
                {INTEGRATIONS_LIST.find((i) => i.id === selectedServiceId)?.label}
              </h3>
              <p className="text-xs text-slate-500">
                Statut : <strong>{currentService.status}</strong>
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy === 'verify' || !isOnline}
                onClick={handleVerifyIntegration}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${busy === 'verify' ? 'animate-spin' : ''}`} />
                Tester la connexion
              </button>
              <button
                type="button"
                disabled={busy === 'revoke' || !isOnline}
                onClick={handleRevokeSecrets}
                className="inline-flex items-center gap-1 rounded-xl border border-rose-200 dark:border-rose-900/60 text-rose-600 px-3 py-1.5 text-xs font-semibold"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Révoquer
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-500 mb-1">Nom du champ secret</label>
              <input
                type="text"
                value={secretKeyName}
                onChange={(e) => setSecretKeyName(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">Endpoint / Identifiant public (non secret)</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={nonSecretEndpoint}
                  onChange={(e) => setNonSecretEndpoint(e.target.value)}
                  placeholder="ex: sandbox ou ID marchand"
                  className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs min-h-[40px]"
                />
                <button
                  type="button"
                  onClick={() =>
                    void patchIntegration(
                      (ic) => ({
                        ...ic,
                        services: {
                          ...ic.services,
                          [selectedServiceId]: {
                            ...currentService,
                            enabled: Boolean(nonSecretEndpoint.trim() || Object.keys(storedMeta).length > 0),
                            nonSecretValues: {
                              ...currentService.nonSecretValues,
                              endpoint: nonSecretEndpoint.trim(),
                            },
                            status:
                              currentService.status === 'non_configure' && nonSecretEndpoint.trim()
                                ? 'informations_fournies'
                                : currentService.status,
                          },
                        },
                      }),
                      'Identifiant public enregistré.'
                    )
                  }
                  className="rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[40px]"
                >
                  Enregistrer
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="password"
              value={secretValue}
              onChange={(e) => setSecretValue(e.target.value)}
              placeholder="Coller la clé / token (chiffré côté serveur, jamais stocké en clair)"
              className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs min-h-[40px]"
            />
            <button
              type="button"
              disabled={busy === 'saveSecret' || !isOnline}
              onClick={handleSaveSecret}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white min-h-[40px]"
            >
              <KeyRound className="h-3.5 w-3.5" />
              Chiffrer dans le coffre
            </button>
          </div>

          {Object.keys(storedMeta).length > 0 && (
            <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 space-y-1.5">
              <p className="text-xs font-semibold flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
                Champs chiffrés enregistrés (aperçu masqué)
              </p>
              {Object.entries(storedMeta).map(([k, meta]) => (
                <div key={k} className="flex justify-between text-xs font-mono">
                  <span>{k}</span>
                  <span className="text-slate-500">{meta.maskedPreview}</span>
                </div>
              ))}
            </div>
          )}

          {currentService.lastMessage && (
            <p className="text-xs text-slate-500 dark:text-slate-400">{currentService.lastMessage}</p>
          )}
        </div>
      </div>
    </div>
  );
};
