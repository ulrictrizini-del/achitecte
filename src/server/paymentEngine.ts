import crypto from 'node:crypto';
import type { Express, NextFunction, Request, Response } from 'express';

export type PaymentProviderKind =
  | 'paypal'
  | 'bank_transfer'
  | 'crypto'
  | 'acquiring_card'
  | 'stripe'
  | 'mobile_money';

export type TransactionLifecycleStatus =
  | 'order_created'
  | 'payment_initialized'
  | 'pending_verification'
  | 'partially_paid'
  | 'confirmed'
  | 'failed'
  | 'wrong_network'
  | 'unidentified_transfer'
  | 'refunded';

export interface NormalizedPaymentOrder {
  orderId: string;
  reference: string;
  provider: PaymentProviderKind;
  environment: 'sandbox' | 'production';
  amount: number;
  paidAmount: number;
  currency: string;
  merchantCountry: string;
  customerCountry: string;
  status: TransactionLifecycleStatus;
  verificationSource: 'none' | 'server_api' | 'blockchain_rpc' | 'manual_admin' | 'webhook_verified';
  externalTransactionId: string | null;
  proofReference: string | null;
  events: Array<{ at: string; status: TransactionLifecycleStatus; note: string }>;
  createdAt: string;
  updatedAt: string;
}

export interface AcquiringSolutionComparison {
  id: string;
  name: string;
  architectureType: 'direct_acquirer' | 'bank_gateway' | 'alternative_processor' | 'direct_tokenized_3ds';
  supportedMerchantRegions: string[];
  supportedCurrencies: string[];
  cardSchemes: string[];
  typicalFees: string;
  fxFees: string;
  settlementDelay: string;
  rollingReserveRisk: string;
  kycKybRequirement: string;
  pciDssScope: string;
  threeDSecure: string;
  apiAndWebhooks: string;
  notes: string;
}

export const ACQUIRING_SOLUTIONS_MATRIX: AcquiringSolutionComparison[] = [
  {
    id: 'direct_bank_acquirer',
    name: 'Contrat direct Banque Acquéreuse (ex. Worldline / Monext / Elavon)',
    architectureType: 'direct_acquirer',
    supportedMerchantRegions: ['FR', 'EU', 'UK', 'CH', 'US', 'CA'],
    supportedCurrencies: ['EUR', 'USD', 'GBP', 'CHF', 'CAD'],
    cardSchemes: ['Visa', 'Mastercard', 'Cartes Bancaires (CB)'],
    typicalFees: '0,4 % à 1,2 % + frais fixes acquéreur (selon volume et contrat VAD)',
    fxFees: '0,5 % à 1,5 % selon contrat de change',
    settlementDelay: 'J+1 à J+3 ouvrés directement sur IBAN professionnel',
    rollingReserveRisk: '0 % à 10 % selon secteur et historique marchand',
    kycKybRequirement: 'Contrat VAD / KYB complet (Kbis, statuts, bénéficiaires effectifs, conformité LCB-FT)',
    pciDssScope: 'SAQ-A via page hébergée / iFrame tokenisée de la banque',
    threeDSecure: '3-D Secure v2 (EMV 3DS) obligatoire en Europe (DSP2 / SCA)',
    apiAndWebhooks: 'API REST + notifications serveur signées (IPN / Webhooks HMAC)',
    notes: 'Solution la plus économique à volume élevé pour sociétés immatriculées éligibles au contrat VAD.',
  },
  {
    id: 'adyen_acquiring',
    name: 'Adyen (Passerelle + Acquéreur unifié)',
    architectureType: 'bank_gateway',
    supportedMerchantRegions: ['EU', 'UK', 'US', 'CA', 'AU', 'SG', 'JP'],
    supportedCurrencies: ['EUR', 'USD', 'GBP', 'CHF', 'CAD', 'AUD', 'JPY'],
    cardSchemes: ['Visa', 'Mastercard', 'Amex', 'CB', 'Bancontact'],
    typicalFees: 'Interchange++ (~0,6 % + 0,11 € + frais réseau)',
    fxFees: 'Configurable selon comptes multi-devises',
    settlementDelay: 'J+2 à J+3 ouvrés',
    rollingReserveRisk: 'Possible selon profil de risque (chargebacks)',
    kycKybRequirement: 'KYB strict, seuil de volume souvent recommandé pour PME/Entreprise',
    pciDssScope: 'SAQ-A (Drop-in / Web Components tokenisés)',
    threeDSecure: '3DS2 natif géré côté serveur',
    apiAndWebhooks: 'API Checkout + Webhooks HMAC-SHA256 obligatoires',
    notes: 'Alternative robuste à Stripe/Mollie pour commerce international multi-devises.',
  },
  {
    id: 'payplug_eu',
    name: 'Payplug (Groupe BPCE — Europe)',
    architectureType: 'bank_gateway',
    supportedMerchantRegions: ['FR', 'BE', 'IT', 'ES', 'EU'],
    supportedCurrencies: ['EUR'],
    cardSchemes: ['Visa', 'Mastercard', 'CB'],
    typicalFees: '1,2 % à 2,5 % + 0,25 € selon palier',
    fxFees: 'EUR principal',
    settlementDelay: 'J+1 à J+2 ouvrés',
    rollingReserveRisk: 'Faible pour commerce standard ; possible si risque élevé',
    kycKybRequirement: 'KYB société ou entrepreneur européen vérifié',
    pciDssScope: 'SAQ-A (Page hébergée ou champs intégrés tokenisés)',
    threeDSecure: '3DS2 intelligent conforme DSP2',
    apiAndWebhooks: 'API REST + Webhooks IPN vérifiables',
    notes: 'Alternative européenne directe orientée PME et e-commerce sans Stripe ni Mollie.',
  },
  {
    id: 'paystack_flutterwave_africa',
    name: 'Paystack / Flutterwave / DPO (Afrique & International)',
    architectureType: 'alternative_processor',
    supportedMerchantRegions: ['NG', 'GH', 'KE', 'ZA', 'CI', 'SN', 'CM'],
    supportedCurrencies: ['NGN', 'GHS', 'KES', 'ZAR', 'XOF', 'XAF', 'USD', 'EUR'],
    cardSchemes: ['Visa', 'Mastercard', 'Verve', 'Mobile Money'],
    typicalFees: '1,5 % à 3,8 % (local vs international)',
    fxFees: 'Variable selon devise de règlement',
    settlementDelay: 'J+1 à J+5 ouvrés (selon pays et devise)',
    rollingReserveRisk: 'Variable pour cartes internationales',
    kycKybRequirement: 'KYB entreprise locale obligatoire + compte bancaire local',
    pciDssScope: 'SAQ-A (Checkout hébergé / Inline tokenisé)',
    threeDSecure: '3DS2 / OTP supporté selon banque émettrice',
    apiAndWebhooks: 'API REST + Webhooks HMAC-SHA512 / Verif-Hash',
    notes: 'Indispensable lorsque le commerçant est immatriculé en Afrique où Stripe/Mollie ne couvrent pas le pays.',
  },
  {
    id: 'fedapay_uemoa',
    name: 'FedaPay (Afrique de l’Ouest / Zone CFA — Mobile Money & Cartes)',
    architectureType: 'alternative_processor',
    supportedMerchantRegions: ['BJ', 'TG', 'CI', 'SN', 'NE', 'ML', 'BF', 'CM'],
    supportedCurrencies: ['XOF', 'XAF', 'EUR', 'USD'],
    cardSchemes: ['MTN MoMo', 'Moov Money', 'Orange Money', 'Wave', 'Visa', 'Mastercard'],
    typicalFees: '1,8 % à 3,5 % selon opérateur Mobile Money ou carte',
    fxFees: 'Règlement direct en FCFA (XOF/XAF)',
    settlementDelay: 'J+1 à J+3 ouvrés vers compte bancaire ou mobile marchand',
    rollingReserveRisk: 'Faible pour Mobile Money local',
    kycKybRequirement: 'KYB entreprise / RCCM + pièce dirigeant',
    pciDssScope: 'SAQ-A (Page Checkout hébergée FedaPay)',
    threeDSecure: 'OTP opérateur Mobile Money / 3DS2 carte',
    apiAndWebhooks: 'API REST + Webhook signé HMAC (x-fedapay-signature)',
    notes: 'Référence UEMOA/CEMAC pour encaisser Mobile Money et cartes sans compte Stripe.',
  },
  {
    id: 'stripe_global',
    name: 'Stripe (Checkout / PaymentIntents — International)',
    architectureType: 'alternative_processor',
    supportedMerchantRegions: ['FR', 'BE', 'DE', 'ES', 'IT', 'NL', 'UK', 'GB', 'CH', 'US', 'CA', 'AU', 'SG', 'JP'],
    supportedCurrencies: ['EUR', 'USD', 'GBP', 'CHF', 'CAD', 'AUD', 'JPY'],
    cardSchemes: ['Visa', 'Mastercard', 'Amex', 'CB', 'Apple Pay', 'Google Pay', 'SEPA'],
    typicalFees: '1,5 % + 0,25 € (cartes EEE) à 3,25 % + 0,25 € (hors EEE)',
    fxFees: '1 % à 2 % selon conversion automatique',
    settlementDelay: 'J+2 à J+7 ouvrés',
    rollingReserveRisk: 'Possible sur nouveaux comptes ou secteurs à chargeback',
    kycKybRequirement: 'KYC/KYB Stripe Connect/Direct obligatoire selon pays éligible',
    pciDssScope: 'SAQ-A via Stripe Checkout / Stripe Elements',
    threeDSecure: '3DS2 dynamique (Radar + SCA DSP2)',
    apiAndWebhooks: 'API REST + Webhooks HMAC-SHA256 (Stripe-Signature)',
    notes: 'Optionnel dans l’architecture universelle lorsque le commerçant est immatriculé dans un pays couvert par Stripe.',
  },
];

const PAYPAL_SUPPORTED_COUNTRIES = new Set([
  'FR', 'BE', 'CH', 'CA', 'US', 'UK', 'GB', 'DE', 'ES', 'IT', 'NL', 'PT', 'LU',
  'MA', 'TN', 'SN', 'KE', 'ZA', 'AE', 'SG', 'AU', 'JP', 'BR', 'MX',
]);

const PAYPAL_ADVANCED_CARD_COUNTRIES = new Set([
  'FR', 'BE', 'DE', 'ES', 'IT', 'NL', 'UK', 'GB', 'US', 'CA', 'AU', 'JP',
]);

export function evaluatePaymentEligibility(params: {
  merchantCountry: string;
  customerRegions: string[];
  businessCategory: string;
  currencies: string[];
  selectedAdapters: PaymentProviderKind[];
}) {
  const country = (params.merchantCountry || 'FR').trim().toUpperCase();
  const warnings: string[] = [];
  const recommendations: string[] = [];

  if (params.selectedAdapters.includes('paypal')) {
    if (!PAYPAL_SUPPORTED_COUNTRIES.has(country)) {
      warnings.push(
        `PayPal Business n'est pas garanti ou peut être restreint en réception pour le pays « ${country} ». Vérifiez la liste officielle des pays PayPal Commerce avant déploiement.`
      );
      recommendations.push(
        'En cas d’indisponibilité de réception PayPal dans ce pays, privilégiez Virement bancaire (SWIFT) + passerelle régionale ou Crypto directe.'
      );
    } else if (!PAYPAL_ADVANCED_CARD_COUNTRIES.has(country)) {
      warnings.push(
        `Pour le pays « ${country} », les paiements par carte sans compte PayPal (Advanced Credit & Debit Card Payments) peuvent être indisponibles ; seul le portefeuille PayPal standard est garanti.`
      );
    }
  }

  if (params.selectedAdapters.includes('acquiring_card')) {
    const matchingSolutions = ACQUIRING_SOLUTIONS_MATRIX.filter(
      (s) => s.supportedMerchantRegions.includes(country) || (country === 'GB' && s.supportedMerchantRegions.includes('UK'))
    );
    if (matchingSolutions.length === 0) {
      warnings.push(
        `Aucune passerelle carte de la matrice standard n’est pré-validée pour « ${country} ». Vérifiez un contrat VAD auprès d’une banque acquéreuse locale ou DPO/Paystack/Flutterwave selon la zone.`
      );
    } else {
      recommendations.push(
        `Solutions carte éligibles identifiées pour « ${country} » : ${matchingSolutions.map((m) => m.name).join(' ; ')}.`
      );
    }
    recommendations.push(
      'Conformité obligatoire : KYB/KYC marchand, 3-D Secure v2, pages hébergées/tokenisation PCI DSS SAQ-A. Ne jamais stocker de numéro de carte ni CVV.'
    );
  }

  if (params.selectedAdapters.includes('bank_transfer')) {
    recommendations.push(
      'Virement bancaire : utilisez une référence de commande unique, autorisez la validation manuelle admin et n’activez la confirmation automatique qu’avec un connecteur Open Banking / DSP2 vérifié.'
    );
  }

  if (params.selectedAdapters.includes('crypto')) {
    recommendations.push(
      'Crypto : vérifiez toujours le hash de transaction on-chain côté serveur (confirmations min. + vérification réseau et adresse destinataire) ; ne validez jamais sur capture d’écran.'
    );
  }

  if (params.selectedAdapters.includes('stripe')) {
    const stripeSol = ACQUIRING_SOLUTIONS_MATRIX.find((s) => s.id === 'stripe_global');
    const stripeSupported = Boolean(
      stripeSol?.supportedMerchantRegions.includes(country) ||
        (country === 'GB' && stripeSol?.supportedMerchantRegions.includes('UK'))
    );
    if (!stripeSupported) {
      warnings.push(
        `Stripe Direct n'est pas disponible pour une immatriculation dans le pays « ${country} ». Utilisez Paystack, FedaPay, une banque acquéreuse locale ou PayPal/Crypto.`
      );
    } else {
      recommendations.push(
        `Stripe est éligible pour « ${country} » : vérifiez obligatoirement l’en-tête Stripe-Signature avec STRIPE_WEBHOOK_SECRET sur le flux brut (rawBody).`
      );
    }
  }

  if (params.selectedAdapters.includes('mobile_money')) {
    const momoSol = ACQUIRING_SOLUTIONS_MATRIX.filter((s) =>
      s.cardSchemes.some((c) => c.toLowerCase().includes('mobile money') || c.toLowerCase().includes('momo'))
    );
    const matchingMomo = momoSol.filter((s) => s.supportedMerchantRegions.includes(country));
    if (matchingMomo.length === 0) {
      recommendations.push(
        `Mobile Money : pour « ${country} », vérifiez la disponibilité régionale auprès de FedaPay, Paystack, Flutterwave ou d’un agrégateur opérateur local (MTN/Orange/Wave).`
      );
    } else {
      recommendations.push(
        `Passerelles Mobile Money éligibles pour « ${country} » : ${matchingMomo.map((m) => m.name).join(' ; ')}.`
      );
    }
  }

  return {
    merchantCountry: country,
    customerRegions: params.customerRegions,
    businessCategory: params.businessCategory,
    currencies: params.currencies,
    checkedAt: new Date().toISOString(),
    warnings,
    recommendations,
    paypalCardFieldsLikelyAvailable: PAYPAL_ADVANCED_CARD_COUNTRIES.has(country),
    matchingAcquirers: ACQUIRING_SOLUTIONS_MATRIX.filter(
      (s) => s.supportedMerchantRegions.includes(country) || (country === 'GB' && s.supportedMerchantRegions.includes('UK'))
    ),
  };
}

export function generatePaymentWebhookBlueprint(selectedAdapters: PaymentProviderKind[]): {
  envVars: string[];
  envExampleContent: string;
  webhookHandlerTs: string;
} {
  const active = selectedAdapters.length > 0 ? selectedAdapters : (['paypal', 'bank_transfer'] as PaymentProviderKind[]);
  const envVars: string[] = ['PAYMENT_MODE=sandbox', 'PAYMENT_WEBHOOK_HMAC_SECRET='];

  if (active.includes('paypal')) {
    envVars.push('PAYPAL_CLIENT_ID=', 'PAYPAL_CLIENT_SECRET=', 'PAYPAL_WEBHOOK_ID=');
  }
  if (active.includes('stripe')) {
    envVars.push('STRIPE_SECRET_KEY=', 'STRIPE_WEBHOOK_SECRET=');
  }
  if (active.includes('mobile_money')) {
    envVars.push(
      'FEDAPAY_SECRET_KEY=',
      'FEDAPAY_WEBHOOK_SECRET=',
      'PAYSTACK_SECRET_KEY='
    );
  }
  if (active.includes('acquiring_card')) {
    envVars.push('ACQUIRER_MERCHANT_ID=', 'ACQUIRER_API_KEY=', 'ACQUIRER_HMAC_SECRET=');
  }
  if (active.includes('bank_transfer')) {
    envVars.push('OPEN_BANKING_WEBHOOK_SECRET=');
  }
  if (active.includes('crypto')) {
    envVars.push('BTCPAY_SERVER_URL=', 'BTCPAY_API_KEY=', 'BTCPAY_WEBHOOK_SECRET=', 'EVM_RPC_URL=');
  }

  const envExampleContent =
    [
      '# Variables de paiement générées — Compléter uniquement côté serveur (.env)',
      '# Ne jamais exposer de secret avec VITE_ ou NEXT_PUBLIC_',
      ...envVars,
    ].join('\n') + '\n';

  const webhookHandlerTs = `import crypto from 'node:crypto';
import type { Request, Response } from 'express';

const processedEvents = new Set<string>();

export function verifyHmacTimingSafe(rawBody: Buffer | string, signature: string, secret: string): boolean {
  if (!secret || !signature) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const provided = signature.replace(/^sha256=/i, '').trim();
  if (expected.length !== provided.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(provided, 'utf8'));
}

export async function handleUniversalPaymentWebhook(req: Request, res: Response) {
  const provider = String(req.params.provider || '').toLowerCase();
  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody || JSON.stringify(req.body ?? {});
  const sigHeader = String(
    req.headers['x-webhook-signature'] ||
    req.headers['x-fedapay-signature'] ||
    req.headers['x-paystack-signature'] ||
    req.headers['stripe-signature'] ||
    ''
  );

  const secretByProvider: Record<string, string | undefined> = {
    paypal: process.env.PAYPAL_WEBHOOK_ID,
    stripe: process.env.STRIPE_WEBHOOK_SECRET,
    mobile_money: process.env.FEDAPAY_WEBHOOK_SECRET || process.env.PAYSTACK_SECRET_KEY,
    acquiring_card: process.env.ACQUIRER_HMAC_SECRET,
    crypto: process.env.BTCPAY_WEBHOOK_SECRET,
    bank_transfer: process.env.OPEN_BANKING_WEBHOOK_SECRET,
  };

  const secret = secretByProvider[provider] || process.env.PAYMENT_WEBHOOK_HMAC_SECRET || '';
  if (!verifyHmacTimingSafe(rawBody, sigHeader, secret)) {
    return res.status(401).json({ error: 'Signature webhook invalide' });
  }

  const eventId = String(req.body?.id || req.body?.eventId || '');
  if (!eventId) return res.status(400).json({ error: 'Identifiant événement requis' });
  if (processedEvents.has(eventId)) return res.json({ ok: true, duplicate: true });

  processedEvents.add(eventId);
  // TODO: Vérifier le montant/devise côté API fournisseur puis mettre à jour la commande en base
  return res.json({ ok: true, provider, eventId, status: 'verified_server_side' });
}
`;

  return { envVars, envExampleContent, webhookHandlerTs };
}

// Registre en mémoire pour les commandes sandbox et l'idempotence webhook (jamais de paiement réel)
const sandboxOrders = new Map<string, NormalizedPaymentOrder>();
const processedWebhookKeys = new Set<string>();

export async function verifyCryptoTransactionOnChain(params: {
  network: 'bitcoin' | 'ethereum' | 'tron';
  txHash: string;
  expectedAddress?: string;
}): Promise<{
  verified: boolean;
  confirmations: number;
  status: TransactionLifecycleStatus;
  message: string;
}> {
  const hash = params.txHash.trim();
  if (!hash || hash.length < 16) {
    return {
      verified: false,
      confirmations: 0,
      status: 'failed',
      message: 'Hash de transaction invalide.',
    };
  }

  if (params.network === 'bitcoin') {
    if (!/^[a-fA-F0-9]{64}$/.test(hash)) {
      return {
        verified: false,
        confirmations: 0,
        status: 'wrong_network',
        message: 'Format de hash Bitcoin invalide (64 caractères hexadécimaux attendus).',
      };
    }
    try {
      const resp = await fetch(`https://blockstream.info/api/tx/${encodeURIComponent(hash)}`, {
        signal: AbortSignal.timeout(6000),
      });
      if (resp.status === 404) {
        return {
          verified: false,
          confirmations: 0,
          status: 'pending_verification',
          message: 'Transaction Bitcoin introuvable sur Blockstream (non diffusée ou autre réseau).',
        };
      }
      if (!resp.ok) {
        return {
          verified: false,
          confirmations: 0,
          status: 'pending_verification',
          message: `Explorateur Blockstream indisponible (HTTP ${resp.status}).`,
        };
      }
      const tx = (await resp.json()) as {
        status?: { confirmed?: boolean; block_height?: number };
        vout?: Array<{ scriptpubkey_address?: string; value?: number }>;
      };
      const addressMatched =
        !params.expectedAddress ||
        (tx.vout || []).some((out) => out.scriptpubkey_address === params.expectedAddress);

      if (!addressMatched) {
        return {
          verified: false,
          confirmations: 0,
          status: 'wrong_network',
          message: 'La transaction existe mais ne crédite pas l’adresse de réception configurée.',
        };
      }

      const confirmed = Boolean(tx.status?.confirmed);
      return {
        verified: confirmed,
        confirmations: confirmed ? 1 : 0,
        status: confirmed ? 'confirmed' : 'pending_verification',
        message: confirmed
          ? `Transaction Bitcoin confirmée dans le bloc #${tx.status?.block_height ?? '?'}.`
          : 'Transaction détectée dans le mempool Bitcoin, en attente de confirmation bloc.',
      };
    } catch (err) {
      return {
        verified: false,
        confirmations: 0,
        status: 'pending_verification',
        message: err instanceof Error ? `Erreur sonde blockchain : ${err.message}` : 'Sonde blockchain impossible.',
      };
    }
  }

  if (params.network === 'ethereum') {
    if (!/^0x[a-fA-F0-9]{64}$/.test(hash)) {
      return {
        verified: false,
        confirmations: 0,
        status: 'wrong_network',
        message: 'Format de hash EVM invalide (0x + 64 caractères hexadécimaux attendus).',
      };
    }
    try {
      const rpcResp = await fetch('https://cloudflare-eth.com', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'eth_getTransactionReceipt',
          params: [hash],
        }),
        signal: AbortSignal.timeout(6000),
      });
      if (!rpcResp.ok) {
        return {
          verified: false,
          confirmations: 0,
          status: 'pending_verification',
          message: `RPC Ethereum indisponible (HTTP ${rpcResp.status}).`,
        };
      }
      const rpcJson = (await rpcResp.json()) as {
        result?: { status?: string; to?: string; blockNumber?: string } | null;
      };
      if (!rpcJson.result) {
        return {
          verified: false,
          confirmations: 0,
          status: 'pending_verification',
          message: 'Transaction EVM non minée ou appartenant à un autre réseau (Polygon/BSC/Tron).',
        };
      }
      const ok = rpcJson.result.status === '0x1';
      return {
        verified: ok,
        confirmations: ok ? 1 : 0,
        status: ok ? 'confirmed' : 'failed',
        message: ok
          ? `Transaction Ethereum confirmée (${rpcJson.result.blockNumber}).`
          : 'Transaction Ethereum exécutée mais en échec (status 0x0).',
      };
    } catch (err) {
      return {
        verified: false,
        confirmations: 0,
        status: 'pending_verification',
        message: err instanceof Error ? `Erreur RPC EVM : ${err.message}` : 'Vérification RPC impossible.',
      };
    }
  }

  return {
    verified: false,
    confirmations: 0,
    status: 'pending_verification',
    message: 'Vérification automatique non branchée pour ce réseau : utilisez BTCPay/passerelle ou un fournisseur RPC dédié.',
  };
}

export function verifyWebhookHmacSignature(params: {
  rawBody: string;
  signatureHeader: string;
  secret: string;
}): boolean {
  if (!params.secret || !params.signatureHeader) return false;
  const expected = crypto
    .createHmac('sha256', params.secret)
    .update(params.rawBody, 'utf8')
    .digest('hex');
  const provided = params.signatureHeader.replace(/^sha256=/i, '').trim();
  if (expected.length !== provided.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(provided, 'utf8'));
}

export function registerPaymentRoutes(
  app: Express,
  deps: {
    requireOwnerAuth: (req: Request, res: Response, next: NextFunction) => Promise<void>;
    aiRateLimiter: (req: Request, res: Response, next: NextFunction) => void;
  }
): void {
  const { requireOwnerAuth, aiRateLimiter } = deps;

  app.get('/api/payments/matrix', requireOwnerAuth, (_req: Request, res: Response) => {
    res.json({
      ok: true,
      acquiringSolutions: ACQUIRING_SOLUTIONS_MATRIX,
      paypalSupportedCount: PAYPAL_SUPPORTED_COUNTRIES.size,
      paypalAdvancedCardCountries: Array.from(PAYPAL_ADVANCED_CARD_COUNTRIES),
    });
  });

  app.post('/api/payments/eligibility', requireOwnerAuth, (req: Request, res: Response) => {
    const body = req.body ?? {};
    const validKinds: PaymentProviderKind[] = [
      'paypal',
      'bank_transfer',
      'crypto',
      'acquiring_card',
      'stripe',
      'mobile_money',
    ];
    const selectedAdapters = Array.isArray(body.selectedAdapters)
      ? body.selectedAdapters.filter((a: unknown): a is PaymentProviderKind =>
          validKinds.includes(String(a) as PaymentProviderKind)
        )
      : (['paypal', 'bank_transfer'] as PaymentProviderKind[]);

    const result = evaluatePaymentEligibility({
      merchantCountry: String(body.merchantCountry || 'FR'),
      customerRegions: Array.isArray(body.customerRegions) ? body.customerRegions.map(String) : ['EU'],
      businessCategory: String(body.businessCategory || 'ecommerce_services'),
      currencies: Array.isArray(body.currencies) ? body.currencies.map(String) : ['EUR'],
      selectedAdapters,
    });

    res.json({ ok: true, eligibility: result });
  });

  app.post('/api/payments/webhook-blueprint', requireOwnerAuth, (req: Request, res: Response) => {
    const validKinds: PaymentProviderKind[] = [
      'paypal',
      'bank_transfer',
      'crypto',
      'acquiring_card',
      'stripe',
      'mobile_money',
    ];
    const selectedAdapters = Array.isArray(req.body?.selectedAdapters)
      ? req.body.selectedAdapters.filter((a: unknown): a is PaymentProviderKind =>
          validKinds.includes(String(a) as PaymentProviderKind)
        )
      : (['paypal', 'bank_transfer'] as PaymentProviderKind[]);
    const blueprint = generatePaymentWebhookBlueprint(selectedAdapters);
    res.json({ ok: true, ...blueprint });
  });

  // Cycle de vie normalisé en mode SANDBOX uniquement (aucun paiement réel débité)
  app.post('/api/payments/sandbox/orders', requireOwnerAuth, (req: Request, res: Response) => {
    const body = req.body ?? {};
    const provider = String(body.provider || 'bank_transfer') as PaymentProviderKind;
    if (
      !['paypal', 'bank_transfer', 'crypto', 'acquiring_card', 'stripe', 'mobile_money'].includes(
        provider
      )
    ) {
      res.status(400).json({ error: 'Adaptateur de paiement inconnu.' });
      return;
    }

    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      res.status(400).json({ error: 'Montant invalide.' });
      return;
    }

    const now = new Date().toISOString();
    const orderId = `sbx_${crypto.randomBytes(5).toString('hex')}`;
    const reference = `PAY-${now.slice(0, 10).replace(/-/g, '')}-${orderId.slice(-5).toUpperCase()}`;

    const order: NormalizedPaymentOrder = {
      orderId,
      reference,
      provider,
      environment: 'sandbox',
      amount,
      paidAmount: 0,
      currency: String(body.currency || 'EUR').slice(0, 10).toUpperCase(),
      merchantCountry: String(body.merchantCountry || 'FR').slice(0, 4).toUpperCase(),
      customerCountry: String(body.customerCountry || 'FR').slice(0, 4).toUpperCase(),
      status: 'payment_initialized',
      verificationSource: 'none',
      externalTransactionId: null,
      proofReference: null,
      events: [
        { at: now, status: 'order_created', note: 'Commande sandbox créée.' },
        { at: now, status: 'payment_initialized', note: `Adaptateur ${provider} initialisé (mode sandbox).` },
      ],
      createdAt: now,
      updatedAt: now,
    };

    sandboxOrders.set(orderId, order);
    res.json({ ok: true, order });
  });

  app.get('/api/payments/sandbox/orders', requireOwnerAuth, (_req: Request, res: Response) => {
    res.json({
      ok: true,
      orders: Array.from(sandboxOrders.values()).slice(-25).reverse(),
    });
  });

  app.post('/api/payments/sandbox/orders/:orderId/transition', requireOwnerAuth, (req: Request, res: Response) => {
    const order = sandboxOrders.get(req.params.orderId);
    if (!order) {
      res.status(404).json({ error: 'Commande sandbox introuvable.' });
      return;
    }

    const action = String(req.body?.action || '');
    const now = new Date().toISOString();

    if (action === 'submit_proof') {
      // Une preuve/capture seule passe uniquement en attente de vérification admin — JAMAIS confirmée automatiquement
      order.status = 'pending_verification';
      order.proofReference = String(req.body?.proofReference || 'justificatif-fourni').slice(0, 160);
      order.events.push({
        at: now,
        status: 'pending_verification',
        note: 'Justificatif transmis. Vérification serveur/admin requise (jamais confirmé automatiquement).',
      });
    } else if (action === 'admin_confirm') {
      const paid = Number(req.body?.paidAmount ?? order.amount);
      if (paid > 0 && paid < order.amount) {
        order.paidAmount = paid;
        order.status = 'partially_paid';
        order.verificationSource = 'manual_admin';
        order.events.push({
          at: now,
          status: 'partially_paid',
          note: `Paiement partiel enregistré (${paid} ${order.currency} / ${order.amount}).`,
        });
      } else {
        order.paidAmount = order.amount;
        order.status = 'confirmed';
        order.verificationSource = 'manual_admin';
        order.events.push({
          at: now,
          status: 'confirmed',
          note: 'Paiement validé manuellement côté serveur après rapprochement.',
        });
      }
    } else if (action === 'mark_unidentified') {
      order.status = 'unidentified_transfer';
      order.events.push({
        at: now,
        status: 'unidentified_transfer',
        note: 'Virement reçu sans référence correspondante — placé en file de réconciliation.',
      });
    } else if (action === 'refund') {
      if (order.status !== 'confirmed' && order.status !== 'partially_paid') {
        res.status(400).json({ error: 'Seule une commande confirmée ou partiellement payée peut être remboursée.' });
        return;
      }
      order.status = 'refunded';
      order.events.push({
        at: now,
        status: 'refunded',
        note: 'Remboursement sandbox enregistré.',
      });
    } else {
      res.status(400).json({ error: 'Action de transition non reconnue.' });
      return;
    }

    order.updatedAt = now;
    sandboxOrders.set(order.orderId, order);
    res.json({ ok: true, order });
  });

  app.post('/api/payments/crypto/verify', requireOwnerAuth, aiRateLimiter, async (req: Request, res: Response) => {
    const network = String(req.body?.network || 'bitcoin') as 'bitcoin' | 'ethereum' | 'tron';
    const txHash = String(req.body?.txHash || '').trim();
    const expectedAddress = typeof req.body?.expectedAddress === 'string' ? req.body.expectedAddress.trim() : undefined;

    const result = await verifyCryptoTransactionOnChain({ network, txHash, expectedAddress });
    res.json({ ok: true, ...result });
  });

  app.post('/api/payments/webhook-test', requireOwnerAuth, (req: Request, res: Response) => {
    const eventId = String(req.body?.eventId || '').trim();
    const signature = String(req.headers['x-webhook-signature'] || req.body?.signature || '').trim();
    const secret = String(req.body?.testSecret || '').trim();
    const payloadStr = JSON.stringify(req.body?.payload ?? {});

    if (!eventId) {
      res.status(400).json({ error: 'eventId requis pour la protection idempotente.' });
      return;
    }
    if (processedWebhookKeys.has(eventId)) {
      res.json({ ok: true, duplicate: true, message: 'Événement déjà traité (idempotence respectée).' });
      return;
    }
    if (!verifyWebhookHmacSignature({ rawBody: payloadStr, signatureHeader: signature, secret })) {
      res.status(401).json({ error: 'Signature HMAC webhook invalide.' });
      return;
    }
    processedWebhookKeys.add(eventId);
    res.json({ ok: true, duplicate: false, message: 'Webhook authentifié et enregistré de manière idempotente.' });
  });
}
