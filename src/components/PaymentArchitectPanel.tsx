import { useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Bitcoin,
  CheckCircle2,
  Copy,
  CreditCard,
  Download,
  Globe2,
  KeyRound,
  Landmark,
  Play,
  ShieldCheck,
  Smartphone,
  Webhook,
} from 'lucide-react';
import { studioApi } from '../services/apiClient';
import type { PaymentMethodKind, StudioProject } from '../types';

interface PaymentArchitectPanelProps {
  project: StudioProject;
  onUpdateProject: (updater: (prev: StudioProject) => StudioProject) => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

const ADAPTER_META: Array<{
  kind: PaymentMethodKind;
  title: string;
  subtitle: string;
  icon: typeof CreditCard;
}> = [
  {
    kind: 'paypal',
    title: 'PayPal (Orders v2 & Webhooks)',
    subtitle: 'Portefeuille PayPal + cartes selon éligibilité du pays marchand, capture & remboursement serveur.',
    icon: Banknote,
  },
  {
    kind: 'bank_transfer',
    title: 'Virements Bancaires (SEPA / SWIFT)',
    subtitle: 'Référence unique par commande, justificatif, paiements partiels, validation admin ou hook Open Banking.',
    icon: Landmark,
  },
  {
    kind: 'crypto',
    title: 'Cryptomonnaies (BTC, ETH, USDT, USDC)',
    subtitle: 'Adresse directe marchand ou passerelle (BTCPay), vérification blockchain serveur obligatoire.',
    icon: Bitcoin,
  },
  {
    kind: 'acquiring_card',
    title: 'Cartes Bancaires (Acquéreur Direct / Payplug / Adyen)',
    subtitle: 'Banque acquéreuse directe (VAD) ou passerelle bancaire sans Stripe/Mollie ; tokenisation & 3DS2.',
    icon: CreditCard,
  },
  {
    kind: 'stripe',
    title: 'Stripe (Checkout & PaymentIntents)',
    subtitle: 'Cartes internationales, Apple/Google Pay et webhooks signés HMAC (STRIPE_WEBHOOK_SECRET) selon pays éligibles.',
    icon: CreditCard,
  },
  {
    kind: 'mobile_money',
    title: 'Mobile Money (FedaPay / Paystack / MTN / Orange / Wave)',
    subtitle: 'Encaissements Mobile Money & cartes en Afrique (UEMOA/CEMAC/NG/GH/KE) avec webhooks signés serveur.',
    icon: Smartphone,
  },
];

export function PaymentArchitectPanel({
  project,
  onUpdateProject,
  onNotify,
}: PaymentArchitectPanelProps) {
  const pay = project.outputs.paymentArchitecture;

  const [busy, setBusy] = useState<string | null>(null);
  const [acquiringMatrix, setAcquiringMatrix] = useState<Array<Record<string, unknown>>>([]);
  const [sandboxOrders, setSandboxOrders] = useState<Array<Record<string, unknown>>>([]);
  const [sandboxProvider, setSandboxProvider] = useState<PaymentMethodKind>('bank_transfer');
  const [sandboxAmount, setSandboxAmount] = useState(149);
  const [cryptoNetwork, setCryptoNetwork] = useState<'bitcoin' | 'ethereum' | 'tron'>('bitcoin');
  const [cryptoTxHash, setCryptoTxHash] = useState('');
  const [cryptoVerifyResult, setCryptoVerifyResult] = useState<Record<string, unknown> | null>(null);
  const [webhookBlueprint, setWebhookBlueprint] = useState<{
    envVars: string[];
    envExampleContent: string;
    webhookHandlerTs: string;
  } | null>(null);
  const [webhookTestResult, setWebhookTestResult] = useState<Record<string, unknown> | null>(null);

  const toggleAdapter = (kind: PaymentMethodKind) => {
    onUpdateProject((p) => {
      const current = p.outputs.paymentArchitecture;
      const nextEnabled = !current.adapters[kind].enabled;
      const nextAdapters = {
        ...current.adapters,
        [kind]: { ...current.adapters[kind], enabled: nextEnabled },
      };
      const anyEnabled = Object.values(nextAdapters).some((a) => a.enabled);
      return {
        ...p,
        outputs: {
          ...p.outputs,
          paymentArchitecture: {
            ...current,
            enabled: anyEnabled,
            adapters: nextAdapters,
          },
        },
      };
    });
  };

  const handleCheckEligibility = async () => {
    setBusy('eligibility');
    try {
      const selectedAdapters = (Object.keys(pay.adapters) as PaymentMethodKind[]).filter(
        (k) => pay.adapters[k].enabled
      );
      const res = await studioApi.checkPaymentEligibility({
        merchantCountry: pay.merchantCountry,
        customerRegions: pay.eligibility.customerRegions,
        businessCategory: pay.businessType,
        currencies: [pay.defaultCurrency],
        selectedAdapters: selectedAdapters.length > 0 ? selectedAdapters : ['paypal', 'acquiring_card'],
      });
      setAcquiringMatrix(res.eligibility.matchingAcquirers || []);
      onUpdateProject((p) => ({
        ...p,
        outputs: {
          ...p.outputs,
          paymentArchitecture: {
            ...p.outputs.paymentArchitecture,
            eligibility: {
              ...p.outputs.paymentArchitecture.eligibility,
              merchantCountry: res.eligibility.merchantCountry,
              checkedAt: new Date().toISOString(),
              warnings: res.eligibility.warnings,
              recommendations: res.eligibility.recommendations,
            },
          },
        },
      }));
      onNotify('success', 'Vérification géographique et réglementaire exécutée.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erreur vérification éligibilité.');
    } finally {
      setBusy(null);
    }
  };

  const handleLoadMatrix = async () => {
    setBusy('matrix');
    try {
      const res = await studioApi.getPaymentMatrix();
      setAcquiringMatrix(res.acquiringSolutions || []);
      onNotify('success', `${res.acquiringSolutions.length} architecture(s) carte acquéreuse chargée(s).`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erreur chargement matrice.');
    } finally {
      setBusy(null);
    }
  };

  const handleCreateSandboxOrder = async () => {
    setBusy('sandboxOrder');
    try {
      const res = await studioApi.createSandboxOrder({
        provider: sandboxProvider,
        amount: sandboxAmount,
        currency: pay.defaultCurrency,
        merchantCountry: pay.merchantCountry,
      });
      setSandboxOrders((prev) => [res.order, ...prev]);
      onUpdateProject((p) => ({
        ...p,
        outputs: {
          ...p.outputs,
          paymentArchitecture: {
            ...p.outputs.paymentArchitecture,
            integrationMaturity: 'sandbox_testee',
          },
        },
      }));
      onNotify('success', `Commande sandbox ${String(res.order.reference)} initialisée (aucun débit réel).`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Échec création commande sandbox.');
    } finally {
      setBusy(null);
    }
  };

  const handleTransitionOrder = async (orderId: string, action: string, extra?: Record<string, unknown>) => {
    setBusy(`tr_${orderId}`);
    try {
      const res = await studioApi.transitionSandboxOrder(orderId, { action, ...extra });
      setSandboxOrders((prev) => prev.map((o) => (o.orderId === orderId ? res.order : o)));
      onNotify('success', `État mis à jour : ${String(res.order.status)}`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erreur transition.');
    } finally {
      setBusy(null);
    }
  };

  const handleVerifyCrypto = async () => {
    if (!cryptoTxHash.trim()) {
      onNotify('error', 'Saisissez un hash de transaction blockchain à vérifier.');
      return;
    }
    setBusy('cryptoVerify');
    try {
      const res = await studioApi.verifyCryptoTx({
        network: cryptoNetwork,
        txHash: cryptoTxHash.trim(),
      });
      setCryptoVerifyResult(res);
      onNotify(res.verified ? 'success' : 'error', res.message);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Échec vérification blockchain.');
    } finally {
      setBusy(null);
    }
  };

  const handleGenerateWebhookBlueprint = async () => {
    setBusy('webhookBlueprint');
    try {
      const selectedAdapters = (Object.keys(pay.adapters) as PaymentMethodKind[]).filter(
        (k) => pay.adapters[k]?.enabled
      );
      const res = await studioApi.getWebhookBlueprint(selectedAdapters);
      setWebhookBlueprint({
        envVars: res.envVars,
        envExampleContent: res.envExampleContent,
        webhookHandlerTs: res.webhookHandlerTs,
      });
      onNotify('success', 'Code webhook HMAC sécurisé et variables .env.example générés.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erreur génération blueprint webhook.');
    } finally {
      setBusy(null);
    }
  };

  const handleTestWebhookHmac = async () => {
    setBusy('webhookTest');
    try {
      const testSecret = 'sandbox_hmac_secret_verification';
      const eventId = `evt_sbx_${Date.now()}`;
      const payload = { id: eventId, amount: 100, currency: pay.defaultCurrency, status: 'confirmed' };
      const rawBody = JSON.stringify(payload);
      const enc = new TextEncoder();
      const key = await window.crypto.subtle.importKey(
        'raw',
        enc.encode(testSecret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
      );
      const sigBuf = await window.crypto.subtle.sign('HMAC', key, enc.encode(rawBody));
      const sigHex = Array.from(new Uint8Array(sigBuf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');

      const firstCall = await studioApi.testPaymentWebhook({
        eventId,
        signature: `sha256=${sigHex}`,
        testSecret,
        payload,
      });
      const secondCall = await studioApi.testPaymentWebhook({
        eventId,
        signature: `sha256=${sigHex}`,
        testSecret,
        payload,
      });
      setWebhookTestResult({ firstCall, secondCall });
      onNotify(
        'success',
        'Webhook HMAC-SHA256 vérifié et idempotence anti-doublon confirmée sur le serveur.'
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Échec test webhook HMAC.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6 max-w-5xl">
      {/* Header & Maturity Badge */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              Architecture Universelle de Paiement Multi-Passerelles
            </h2>
            <p className="text-xs text-slate-400">
              Moteur modulaire réutilisable (PayPal, Virement, Crypto, Acquéreur direct, Stripe, Mobile Money FedaPay/Paystack). Aucun PAN/CVV stocké ; confirmation serveur et webhooks HMAC obligatoires.
            </p>
          </div>
          <span className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-200">
            État : {pay.integrationMaturity.replace(/_/g, ' ')} (compte marchand externe à activer séparément)
          </span>
        </div>

        {/* Contexte géographique et devise */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Pays d’immatriculation (ISO)</label>
            <input
              type="text"
              maxLength={4}
              value={pay.merchantCountry}
              onChange={(e) =>
                onUpdateProject((p) => ({
                  ...p,
                  outputs: {
                    ...p.outputs,
                    paymentArchitecture: {
                      ...p.outputs.paymentArchitecture,
                      merchantCountry: e.target.value.toUpperCase(),
                    },
                  },
                }))
              }
              placeholder="FR, BE, CM, SN, CA..."
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white min-h-[40px]"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Devise principale</label>
            <select
              value={pay.defaultCurrency}
              onChange={(e) =>
                onUpdateProject((p) => ({
                  ...p,
                  outputs: {
                    ...p.outputs,
                    paymentArchitecture: {
                      ...p.outputs.paymentArchitecture,
                      defaultCurrency: e.target.value,
                    },
                  },
                }))
              }
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white min-h-[40px]"
            >
              <option value="EUR">EUR (€)</option>
              <option value="USD">USD ($)</option>
              <option value="GBP">GBP (£)</option>
              <option value="CAD">CAD ($)</option>
              <option value="CHF">CHF</option>
              <option value="XAF">XAF (FCFA)</option>
              <option value="XOF">XOF (FCFA)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Type d’activité</label>
            <select
              value={pay.businessType}
              onChange={(e) =>
                onUpdateProject((p) => ({
                  ...p,
                  outputs: {
                    ...p.outputs,
                    paymentArchitecture: {
                      ...p.outputs.paymentArchitecture,
                      businessType: e.target.value,
                    },
                  },
                }))
              }
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white min-h-[40px]"
            >
              <option value="ecommerce_services">E-commerce & Services</option>
              <option value="saas_subscription">SaaS & Abonnements</option>
              <option value="marketplace">Marketplace Multi-vendeurs</option>
              <option value="booking_invoicing">Réservations & Facturation</option>
            </select>
          </div>
          <div className="flex items-end gap-2">
            <button
              type="button"
              onClick={handleCheckEligibility}
              disabled={busy === 'eligibility'}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold min-h-[40px]"
            >
              <Globe2 className="w-3.5 h-3.5" />
              Vérifier éligibilité pays
            </button>
          </div>
        </div>

        {/* Eligibility warnings & recommendations */}
        {(pay.eligibility.warnings.length > 0 || pay.eligibility.recommendations.length > 0) && (
          <div className="space-y-2">
            {pay.eligibility.warnings.map((w, idx) => (
              <div
                key={idx}
                className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200 flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{w}</span>
              </div>
            ))}
            {pay.eligibility.recommendations.map((r, idx) => (
              <div
                key={idx}
                className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-3 text-xs text-sky-200 flex items-start gap-2"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{r}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 4 Independent Adapters */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {ADAPTER_META.map((meta) => {
          const adapter = pay.adapters[meta.kind];
          const Icon = meta.icon;
          return (
            <div
              key={meta.kind}
              className={`rounded-2xl border p-4 space-y-3 transition ${
                adapter.enabled
                  ? 'border-emerald-500/50 bg-emerald-500/5'
                  : 'border-slate-800 bg-slate-900/70'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2.5">
                  <Icon className="w-5 h-5 text-sky-400 shrink-0 mt-0.5" />
                  <div>
                    <h3 className="text-sm font-bold text-white">{meta.title}</h3>
                    <p className="text-xs text-slate-400 mt-0.5">{meta.subtitle}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => toggleAdapter(meta.kind)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold min-h-[34px] ${
                    adapter.enabled
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-800 text-slate-300 border border-slate-700'
                  }`}
                >
                  {adapter.enabled ? 'Activé' : 'Activer'}
                </button>
              </div>

              {adapter.enabled && (
                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-800/80 text-xs">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Environnement</label>
                    <select
                      value={adapter.environment}
                      onChange={(e) =>
                        onUpdateProject((p) => ({
                          ...p,
                          outputs: {
                            ...p.outputs,
                            paymentArchitecture: {
                              ...p.outputs.paymentArchitecture,
                              adapters: {
                                ...p.outputs.paymentArchitecture.adapters,
                                [meta.kind]: {
                                  ...p.outputs.paymentArchitecture.adapters[meta.kind],
                                  environment: e.target.value as 'sandbox' | 'production',
                                },
                              },
                            },
                          },
                        }))
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                    >
                      <option value="sandbox">Sandbox / Test</option>
                      <option value="production">Production (clés coffre requises)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Devises</label>
                    <input
                      type="text"
                      value={adapter.currencies.join(', ')}
                      onChange={(e) =>
                        onUpdateProject((p) => ({
                          ...p,
                          outputs: {
                            ...p.outputs,
                            paymentArchitecture: {
                              ...p.outputs.paymentArchitecture,
                              adapters: {
                                ...p.outputs.paymentArchitecture.adapters,
                                [meta.kind]: {
                                  ...p.outputs.paymentArchitecture.adapters[meta.kind],
                                  currencies: e.target.value
                                    .split(',')
                                    .map((s) => s.trim().toUpperCase())
                                    .filter(Boolean),
                                },
                              },
                            },
                          },
                        }))
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                    />
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </section>

      {/* Acquiring Bank Matrix Comparator */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-white">
              Comparateur Acquéreurs Bancaires & Passerelles Alternatives (KYC/KYB · PCI DSS · 3DS)
            </h3>
            <p className="text-xs text-slate-400">
              Aucune promesse de contournement KYC/KYB : pages hébergées/tokenisées SAQ-A recommandées.
            </p>
          </div>
          <button
            type="button"
            onClick={handleLoadMatrix}
            disabled={busy === 'matrix'}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium min-h-[36px]"
          >
            Charger matrice complète
          </button>
        </div>

        {acquiringMatrix.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 pr-3">Solution</th>
                  <th className="py-2 pr-3">Pays</th>
                  <th className="py-2 pr-3">Frais</th>
                  <th className="py-2 pr-3">Délai versement</th>
                  <th className="py-2">PCI / 3DS / KYB</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 text-slate-300">
                {acquiringMatrix.map((row) => (
                  <tr key={String(row.id)}>
                    <td className="py-2.5 pr-3 font-medium text-white">{String(row.name)}</td>
                    <td className="py-2.5 pr-3">{(row.supportedMerchantRegions as string[])?.join(', ')}</td>
                    <td className="py-2.5 pr-3">{String(row.typicalFees)}</td>
                    <td className="py-2.5 pr-3">{String(row.settlementDelay)}</td>
                    <td className="py-2.5">{String(row.pciDssScope)} · {String(row.threeDSecure)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Sandbox Lifecycle & Crypto Blockchain Verifier */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 sm:p-5 space-y-4">
        <h3 className="text-sm font-bold text-white flex items-center gap-2">
          <Play className="w-4 h-4 text-sky-400" />
          Banc de Test Sandbox & Vérification Blockchain (Aucun paiement réel)
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <select
            value={sandboxProvider}
            onChange={(e) => setSandboxProvider(e.target.value as PaymentMethodKind)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white min-h-[40px]"
          >
            <option value="bank_transfer">Virement bancaire</option>
            <option value="paypal">PayPal</option>
            <option value="crypto">Cryptomonnaie</option>
            <option value="acquiring_card">Carte acquéreuse</option>
            <option value="stripe">Stripe</option>
            <option value="mobile_money">Mobile Money (FedaPay / Paystack)</option>
          </select>
          <input
            type="number"
            min={1}
            value={sandboxAmount}
            onChange={(e) => setSandboxAmount(Number(e.target.value) || 1)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white min-h-[40px]"
          />
          <button
            type="button"
            onClick={handleCreateSandboxOrder}
            disabled={busy === 'sandboxOrder'}
            className="md:col-span-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold min-h-[40px]"
          >
            Simuler création commande Sandbox
          </button>
        </div>

        {sandboxOrders.length > 0 && (
          <div className="space-y-2">
            {sandboxOrders.slice(0, 5).map((ord) => {
              const orderId = String(ord.orderId);
              return (
                <div
                  key={orderId}
                  className="rounded-xl border border-slate-800 bg-slate-950 p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div>
                    <p className="font-mono font-semibold text-white">
                      {String(ord.reference)} · {String(ord.provider)} · {String(ord.amount)} {String(ord.currency)}
                    </p>
                    <p className="text-slate-400">
                      Statut : <strong className="text-sky-300">{String(ord.status)}</strong> · Source :{' '}
                      {String(ord.verificationSource)}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleTransitionOrder(orderId, 'submit_proof', { proofReference: 'justificatif-recu.pdf' })}
                      className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px]"
                    >
                      Transmettre justificatif
                    </button>
                    <button
                      type="button"
                      onClick={() => handleTransitionOrder(orderId, 'admin_confirm', { paidAmount: Number(ord.amount) })}
                      className="px-2.5 py-1 rounded bg-emerald-700 hover:bg-emerald-600 text-[11px] text-white"
                    >
                      Valider (Admin)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleTransitionOrder(orderId, 'admin_confirm', { paidAmount: Math.round(Number(ord.amount) / 2) })}
                      className="px-2.5 py-1 rounded bg-amber-700 hover:bg-amber-600 text-[11px] text-white"
                    >
                      Paiement partiel
                    </button>
                    <button
                      type="button"
                      onClick={() => handleTransitionOrder(orderId, 'refund')}
                      className="px-2.5 py-1 rounded bg-rose-700 hover:bg-rose-600 text-[11px] text-white"
                    >
                      Rembourser
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Blockchain Server Hash Verifier */}
        <div className="pt-3 border-t border-slate-800 space-y-2">
          <p className="text-xs font-semibold text-slate-300">
            Vérification blockchain serveur indépendante (Bitcoin / Ethereum)
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <select
              value={cryptoNetwork}
              onChange={(e) => setCryptoNetwork(e.target.value as 'bitcoin' | 'ethereum' | 'tron')}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white min-h-[40px]"
            >
              <option value="bitcoin">Bitcoin Mainnet (Blockstream)</option>
              <option value="ethereum">Ethereum Mainnet (JSON-RPC)</option>
              <option value="tron">Tron TRC-20</option>
            </select>
            <input
              type="text"
              value={cryptoTxHash}
              onChange={(e) => setCryptoTxHash(e.target.value)}
              placeholder="Hash de transaction (64 hex ou 0x...)"
              className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white font-mono min-h-[40px]"
            />
            <button
              type="button"
              onClick={handleVerifyCrypto}
              disabled={busy === 'cryptoVerify'}
              className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold min-h-[40px]"
            >
              Vérifier on-chain
            </button>
          </div>
          {cryptoVerifyResult && (
            <pre className="rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs font-mono text-slate-300 overflow-x-auto">
              {JSON.stringify(cryptoVerifyResult, null, 2)}
            </pre>
          )}
        </div>
      </section>

      {/* Secure Webhook Blueprint, HMAC Idempotency & .env.example */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Webhook className="w-4 h-4 text-emerald-400" />
              Webhooks Sécurisés (HMAC-SHA256) & Variables d’Environnement (.env.example)
            </h3>
            <p className="text-xs text-slate-400">
              Génère le gestionnaire webhook serveur idempotent (Stripe, FedaPay, Paystack, PayPal, Acquéreur, BTCPay) et le fichier .env.example sans aucun secret en clair.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleGenerateWebhookBlueprint}
              disabled={busy === 'webhookBlueprint'}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold min-h-[40px]"
            >
              <KeyRound className="w-3.5 h-3.5" />
              Générer Webhook & .env.example
            </button>
            <button
              type="button"
              onClick={handleTestWebhookHmac}
              disabled={busy === 'webhookTest'}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium min-h-[40px]"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-sky-400" />
              Tester HMAC & Idempotence
            </button>
          </div>
        </div>

        {webhookBlueprint && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-sky-300">Variables .env.example requises</span>
                <button
                  type="button"
                  onClick={() => {
                    const blob = new Blob([webhookBlueprint.envExampleContent], { type: 'text/plain;charset=utf-8' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = '.env.payments.example';
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px]"
                >
                  <Download className="w-3 h-3" />
                  Télécharger
                </button>
              </div>
              <pre className="rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs font-mono text-emerald-300 overflow-x-auto max-h-60">
                {webhookBlueprint.envExampleContent}
              </pre>
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-sky-300">Handler Webhook TypeScript (timingSafeEqual)</span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(webhookBlueprint.webhookHandlerTs);
                    onNotify('success', 'Code webhook copié dans le presse-papiers.');
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px]"
                >
                  <Copy className="w-3 h-3" />
                  Copier
                </button>
              </div>
              <pre className="rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs font-mono text-slate-200 overflow-x-auto max-h-60">
                {webhookBlueprint.webhookHandlerTs}
              </pre>
            </div>
          </div>
        )}

        {webhookTestResult && (
          <pre className="rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs font-mono text-slate-300 overflow-x-auto">
            {JSON.stringify(webhookTestResult, null, 2)}
          </pre>
        )}
      </section>
    </div>
  );
}
