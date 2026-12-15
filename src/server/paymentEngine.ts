import crypto from 'node:crypto';
import type { Express, NextFunction, Request, Response } from 'express';

export type PaymentProviderKind =
  | 'paygate_to'
  | 'stripe'
  | 'mollie'
  | 'paypal'
  | 'bank_transfer'
  | 'crypto'
  | 'nowpayments_polygon'
  | 'paymegate'
  | 'oxapay'
  | 'plisio'
  | 'btcpay'
  | 'acquiring_card'
  | 'mobile_money';

export const ALL_PAYMENT_PROVIDER_KINDS: PaymentProviderKind[] = [
  'paygate_to',
  'stripe',
  'mollie',
  'paypal',
  'bank_transfer',
  'crypto',
  'nowpayments_polygon',
  'paymegate',
  'oxapay',
  'plisio',
  'btcpay',
  'acquiring_card',
  'mobile_money',
];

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
  architectureType: 'direct_acquirer' | 'bank_gateway' | 'alternative_processor' | 'crypto_gateway';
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
    kycKybRequirement: 'KYC/KYB Stripe obligatoire selon pays éligible',
    pciDssScope: 'SAQ-A via Stripe Checkout / Stripe Elements',
    threeDSecure: '3DS2 dynamique (Radar + SCA DSP2)',
    apiAndWebhooks: 'API REST + Webhooks HMAC-SHA256 (Stripe-Signature)',
    notes: 'Référence internationale dans les pays couverts par Stripe.',
  },
  {
    id: 'mollie_eu',
    name: 'Mollie (Europe — Cartes, SEPA, Bancontact, iDEAL)',
    architectureType: 'bank_gateway',
    supportedMerchantRegions: ['FR', 'BE', 'NL', 'DE', 'AT', 'CH', 'IT', 'ES', 'PT', 'UK', 'GB', 'EU'],
    supportedCurrencies: ['EUR', 'GBP', 'CHF', 'USD'],
    cardSchemes: ['Visa', 'Mastercard', 'CB', 'Bancontact', 'iDEAL', 'SEPA', 'Klarna'],
    typicalFees: '1,8 % + 0,25 € (cartes EEE standard) — sans abonnement mensuel fixe',
    fxFees: 'Variable selon devise de règlement',
    settlementDelay: 'J+1 à J+3 ouvrés',
    rollingReserveRisk: 'Faible à modéré selon activité',
    kycKybRequirement: 'KYB entreprise / entrepreneur enregistré en Europe / UK',
    pciDssScope: 'SAQ-A via Mollie Checkout / Mollie Components',
    threeDSecure: '3DS2 natif conforme DSP2',
    apiAndWebhooks: 'API REST + Webhook ID -> relecture serveur GET /v2/payments/{id}',
    notes: 'Très forte adoption en Europe continentale (FR, BE, NL, DE) avec paiements locaux.',
  },
  {
    id: 'paypal_commerce',
    name: 'PayPal Business (Orders v2)',
    architectureType: 'alternative_processor',
    supportedMerchantRegions: ['FR', 'BE', 'CH', 'CA', 'US', 'UK', 'GB', 'DE', 'ES', 'IT', 'NL', 'MA', 'SN', 'ZA', 'AE', 'SG', 'AU'],
    supportedCurrencies: ['EUR', 'USD', 'GBP', 'CAD', 'CHF', 'AUD'],
    cardSchemes: ['Portefeuille PayPal', 'PayPal Pay in 4', 'Visa/Mastercard (selon pays)'],
    typicalFees: '2,9 % à 3,4 % + frais fixes selon zone',
    fxFees: '3 % à 4 % si conversion PayPal',
    settlementDelay: 'Instantané sur solde PayPal, J+1 à J+3 vers banque',
    rollingReserveRisk: 'Possible si litiges élevés',
    kycKybRequirement: 'Compte PayPal Business vérifié',
    pciDssScope: 'SAQ-A via PayPal JS SDK / Orders v2',
    threeDSecure: 'Géré par PayPal sur Advanced Card Payments',
    apiAndWebhooks: 'Orders v2 REST + vérification cryptographique Webhook ID PayPal',
    notes: 'Forte conversion en confiance acheteur ; attention aux restrictions de réception selon pays.',
  },
  {
    id: 'paygate_to',
    name: 'PayGate.to (Passerelle multi-fournisseurs vers USDC Polygon / Carte)',
    architectureType: 'crypto_gateway',
    supportedMerchantRegions: ['GLOBAL'],
    supportedCurrencies: ['USD', 'EUR', 'GBP', 'CAD', 'USDC (Polygon)'],
    cardSchemes: ['Fournisseurs on-ramp partenaires (MoonPay, Banxa, Wert, etc.)'],
    typicalFees: 'Variable selon fournisseur on-ramp sélectionné',
    fxFees: 'Conversion fiat -> USDC Polygon',
    settlementDelay: 'Règlement quasi-instantané sur portefeuille Polygon marchand',
    rollingReserveRisk: 'Réduit côté marchand après règlement on-chain (KYC côté client selon on-ramp)',
    kycKybRequirement: 'Vérifier conformité et disponibilité par pays/fournisseur',
    pciDssScope: 'Redirection complète vers hébergement fournisseur (zéro carte manipulée)',
    threeDSecure: 'Géré par le partenaire on-ramp fiat',
    apiAndWebhooks: 'Callback HTTP + adresse Polygon + vérification transaction on-chain',
    notes: 'Toujours vérifier la confirmation callback ET l’encaissement USDC réel sur Polygon avant livraison.',
  },
  {
    id: 'nowpayments_polygon',
    name: 'NOWPayments (USDC Polygon & Multi-crypto)',
    architectureType: 'crypto_gateway',
    supportedMerchantRegions: ['GLOBAL'],
    supportedCurrencies: ['USDC (MATIC/Polygon)', 'USDT', 'BTC', 'ETH', 'SOL'],
    cardSchemes: ['Crypto direct + option fiat on-ramp partenaire'],
    typicalFees: '0,5 % à 1 % + frais réseau (Polygon très faibles)',
    fxFees: 'Option auto-conversion USDC',
    settlementDelay: 'Minutes après confirmation Polygon',
    rollingReserveRisk: 'Aucun',
    kycKybRequirement: 'Inscription marchand + IPN Secret Key',
    pciDssScope: 'Hors périmètre carte',
    threeDSecure: 'Non applicable (crypto)',
    apiAndWebhooks: 'API REST v1 + Webhook IPN signé HMAC-SHA512 (x-nowpayments-sig)',
    notes: 'Idéal pour encaisser en USDC sur Polygon avec frais réseau minimes et IPN HMAC-SHA512.',
  },
  {
    id: 'paymegate',
    name: 'PayMeGate (Orchestration paiement & encaissements)',
    architectureType: 'alternative_processor',
    supportedMerchantRegions: ['EU', 'UK', 'US', 'GLOBAL'],
    supportedCurrencies: ['EUR', 'USD', 'GBP', 'Crypto'],
    cardSchemes: ['Selon connecteurs configurés sur compte PayMeGate'],
    typicalFees: 'Selon contrat marchand PayMeGate',
    fxFees: 'Selon devise de règlement',
    settlementDelay: 'Selon canal sous-jacent',
    rollingReserveRisk: 'Selon profil marchand',
    kycKybRequirement: 'Compte marchand PayMeGate + clé API serveur',
    pciDssScope: 'SAQ-A (Checkout hébergé / redirection)',
    threeDSecure: 'Selon acquéreur connecté',
    apiAndWebhooks: 'API REST + Webhook HMAC vérifié côté serveur',
    notes: 'Adaptateur modulaire isolé : vérifier les clés et signatures côté serveur uniquement.',
  },
  {
    id: 'oxapay',
    name: 'OxaPay (Passerelle Crypto & Paiements Marchands)',
    architectureType: 'crypto_gateway',
    supportedMerchantRegions: ['GLOBAL'],
    supportedCurrencies: ['USDT', 'USDC', 'BTC', 'ETH', 'TRX', 'TON', 'MATIC'],
    cardSchemes: ['Crypto Multi-chaînes'],
    typicalFees: '~0,4 % à 1 % selon configuration',
    fxFees: 'Conversion optionnelle interne',
    settlementDelay: 'Après confirmations blockchain',
    rollingReserveRisk: 'Aucun',
    kycKybRequirement: 'Merchant API Key OxaPay',
    pciDssScope: 'Hors périmètre carte',
    threeDSecure: 'Non applicable (crypto)',
    apiAndWebhooks: 'API /merchants/request + Webhook HMAC-SHA512 (HMAC header)',
    notes: 'Vérifier systématiquement la signature HMAC-SHA512 avec la Merchant Key avant confirmation.',
  },
  {
    id: 'plisio',
    name: 'Plisio (Passerelle Paiement Crypto Multi-devises)',
    architectureType: 'crypto_gateway',
    supportedMerchantRegions: ['GLOBAL'],
    supportedCurrencies: ['BTC', 'ETH', 'USDT', 'USDC', 'LTC', 'TRX'],
    cardSchemes: ['Crypto Multi-chaînes'],
    typicalFees: '0,5 % (ou white-label selon plan)',
    fxFees: 'Frais réseau selon blockchain choisie',
    settlementDelay: 'Confirmation blockchain',
    rollingReserveRisk: 'Aucun',
    kycKybRequirement: 'Secret Key Plisio',
    pciDssScope: 'Hors périmètre carte',
    threeDSecure: 'Non applicable',
    apiAndWebhooks: 'API /api/v1/invoices/new + vérification HMAC-SHA1 verify_hash callback',
    notes: 'Toujours vérifier verify_hash côté serveur et contrôler le montant exact reçu.',
  },
  {
    id: 'btcpay_server',
    name: 'BTCPay Server (Auto-hébergé Open Source 0 % commission)',
    architectureType: 'crypto_gateway',
    supportedMerchantRegions: ['GLOBAL'],
    supportedCurrencies: ['BTC', 'Lightning Network', 'Altcoins via plugins'],
    cardSchemes: ['Bitcoin On-chain & Lightning'],
    typicalFees: '0 % frais passerelle (uniquement frais réseau mineurs)',
    fxFees: 'Aucun',
    settlementDelay: 'Instantané (Lightning) ou 1-3 blocs (On-chain)',
    rollingReserveRisk: 'Aucun (self-custody totale)',
    kycKybRequirement: 'Aucun tiers KYC ; auto-hébergement serveur requis',
    pciDssScope: 'Hors périmètre carte',
    threeDSecure: 'Non applicable',
    apiAndWebhooks: 'Greenfield API + Webhook HMAC-SHA256 (BTCPay-Sig)',
    notes: 'Solution souveraine sans intermédiaire financier ; idéal pour autonomie complète.',
  },
  {
    id: 'direct_bank_acquirer',
    name: 'Contrat direct Banque Acquéreuse / Payplug / Adyen',
    architectureType: 'direct_acquirer',
    supportedMerchantRegions: ['FR', 'EU', 'UK', 'CH', 'US', 'CA'],
    supportedCurrencies: ['EUR', 'USD', 'GBP', 'CHF', 'CAD'],
    cardSchemes: ['Visa', 'Mastercard', 'Cartes Bancaires (CB)'],
    typicalFees: '0,4 % à 1,5 % + frais fixes',
    fxFees: '0,5 % à 1,5 %',
    settlementDelay: 'J+1 à J+3 ouvrés',
    rollingReserveRisk: '0 % à 10 % selon secteur',
    kycKybRequirement: 'Contrat VAD / KYB complet',
    pciDssScope: 'SAQ-A via page hébergée / iFrame tokenisée',
    threeDSecure: '3-D Secure v2 obligatoire (DSP2 / SCA)',
    apiAndWebhooks: 'API REST + Webhooks HMAC',
    notes: 'Solution directe banque sans dépendance à un agrégateur unique.',
  },
  {
    id: 'fedapay_paystack_africa',
    name: 'FedaPay / Paystack / Flutterwave (Afrique & Mobile Money)',
    architectureType: 'alternative_processor',
    supportedMerchantRegions: ['BJ', 'TG', 'CI', 'SN', 'NE', 'ML', 'BF', 'CM', 'NG', 'GH', 'KE', 'ZA'],
    supportedCurrencies: ['XOF', 'XAF', 'NGN', 'GHS', 'KES', 'ZAR', 'USD', 'EUR'],
    cardSchemes: ['MTN MoMo', 'Moov Money', 'Orange Money', 'Wave', 'Visa', 'Mastercard'],
    typicalFees: '1,5 % à 3,8 %',
    fxFees: 'Variable selon devise',
    settlementDelay: 'J+1 à J+3 ouvrés',
    rollingReserveRisk: 'Faible pour Mobile Money local',
    kycKybRequirement: 'KYB entreprise locale / RCCM',
    pciDssScope: 'SAQ-A (Page Checkout hébergée)',
    threeDSecure: 'OTP opérateur / 3DS2 carte',
    apiAndWebhooks: 'API REST + Webhook HMAC (x-fedapay-signature / x-paystack-signature)',
    notes: 'Indispensable en Afrique (UEMOA/CEMAC/Afrique de l’Ouest & Est).',
  },
];

const PAYPAL_SUPPORTED_COUNTRIES = new Set([
  'FR', 'BE', 'CH', 'CA', 'US', 'UK', 'GB', 'DE', 'ES', 'IT', 'NL', 'PT', 'LU',
  'MA', 'TN', 'SN', 'KE', 'ZA', 'AE', 'SG', 'AU', 'JP', 'BR', 'MX',
]);

const PAYPAL_ADVANCED_CARD_COUNTRIES = new Set([
  'FR', 'BE', 'DE', 'ES', 'IT', 'NL', 'UK', 'GB', 'US', 'CA', 'AU', 'JP',
]);

const STRIPE_COUNTRIES = new Set([
  'FR', 'BE', 'DE', 'ES', 'IT', 'NL', 'UK', 'GB', 'CH', 'US', 'CA', 'AU', 'SG', 'JP', 'PT', 'AT', 'IE', 'LU',
]);

const MOLLIE_COUNTRIES = new Set([
  'FR', 'BE', 'NL', 'DE', 'AT', 'CH', 'IT', 'ES', 'PT', 'UK', 'GB', 'LU', 'PL', 'SE', 'DK', 'NO', 'FI',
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

  if (params.selectedAdapters.includes('stripe')) {
    if (!STRIPE_COUNTRIES.has(country)) {
      warnings.push(
        `Stripe Direct n'est pas disponible pour une immatriculation dans le pays « ${country} ». Utilisez PayGate.to, NOWPayments, FedaPay/Paystack ou une banque acquéreuse locale.`
      );
    } else {
      recommendations.push(
        `Stripe est éligible pour « ${country} » : vérifiez obligatoirement l’en-tête Stripe-Signature avec STRIPE_WEBHOOK_SECRET sur le flux brut.`
      );
    }
  }

  if (params.selectedAdapters.includes('mollie')) {
    if (!MOLLIE_COUNTRIES.has(country)) {
      warnings.push(
        `Mollie est principalement réservé aux entités immatriculées dans l’EEE, au Royaume-Uni ou en Suisse (« ${country} » non pré-validé).`
      );
    } else {
      recommendations.push(
        `Mollie est éligible pour « ${country} » : lors d’un webhook Mollie (POST id=tr_xxx), rappelez systématiquement GET /v2/payments/{id} côté serveur pour confirmer le statut payé.`
      );
    }
  }

  if (params.selectedAdapters.includes('paypal')) {
    if (!PAYPAL_SUPPORTED_COUNTRIES.has(country)) {
      warnings.push(
        `PayPal Business n'est pas garanti ou peut être restreint en réception pour le pays « ${country} ». Vérifiez la liste officielle des pays PayPal Commerce.`
      );
    } else if (!PAYPAL_ADVANCED_CARD_COUNTRIES.has(country)) {
      warnings.push(
        `Pour « ${country} », les champs carte avancés sans compte PayPal peuvent être indisponibles ; seul le portefeuille PayPal standard est garanti.`
      );
    }
  }

  if (params.selectedAdapters.includes('paygate_to')) {
    recommendations.push(
      'PayGate.to : vérifiez toujours le callback serveur ET le solde/hash USDC reçu sur Polygon avant de livrer la commande.'
    );
  }

  if (params.selectedAdapters.includes('nowpayments_polygon')) {
    recommendations.push(
      'NOWPayments (USDC Polygon) : validez la signature HMAC-SHA512 (x-nowpayments-sig) avec NOWPAYMENTS_IPN_SECRET en triant les clés JSON.'
    );
  }

  if (params.selectedAdapters.includes('paymegate')) {
    recommendations.push(
      'PayMeGate : isolez PAYMEGATE_API_KEY et PAYMEGATE_WEBHOOK_SECRET exclusivement côté serveur.'
    );
  }

  if (params.selectedAdapters.includes('oxapay')) {
    recommendations.push(
      'OxaPay : vérifiez l’en-tête HMAC-SHA512 signé par votre OXAPAY_MERCHANT_KEY et contrôlez le statut « Paid » et le montant exact.'
    );
  }

  if (params.selectedAdapters.includes('plisio')) {
    recommendations.push(
      'Plisio : vérifiez verify_hash (HMAC-SHA1) côté serveur avec PLISIO_SECRET_KEY avant toute confirmation.'
    );
  }

  if (params.selectedAdapters.includes('btcpay')) {
    recommendations.push(
      'BTCPay Server : vérifiez l’en-tête BTCPay-Sig (sha256=...) sur le rawBody et attendez InvoiceSettled.'
    );
  }

  if (params.selectedAdapters.includes('bank_transfer')) {
    recommendations.push(
      'Virement bancaire (SEPA/International) : générez une référence unique par commande, autorisez la validation manuelle admin ou un connecteur Open Banking vérifié.'
    );
  }

  if (params.selectedAdapters.includes('crypto')) {
    recommendations.push(
      'Crypto Direct : vérifiez le hash on-chain (confirmations, réseau et adresse destinataire exacts) côté serveur ; ne validez jamais sur une simple capture d’écran.'
    );
  }

  if (params.selectedAdapters.includes('acquiring_card')) {
    const matching = ACQUIRING_SOLUTIONS_MATRIX.filter(
      (s) => s.supportedMerchantRegions.includes(country) || (country === 'GB' && s.supportedMerchantRegions.includes('UK'))
    );
    if (matching.length === 0) {
      warnings.push(
        `Aucune passerelle carte bancaire classique pré-validée pour « ${country} » : vérifiez une banque acquéreuse locale ou FedaPay/Paystack.`
      );
    }
    recommendations.push('Conformité obligatoire : KYB/KYC marchand, 3DS2, tokenisation PCI DSS SAQ-A, zéro PAN/CVV.');
  }

  if (params.selectedAdapters.includes('mobile_money')) {
    recommendations.push(
      'Mobile Money (FedaPay/Paystack/Wave/MTN/Orange) : exigez une signature HMAC serveur (x-fedapay-signature / x-paystack-signature).'
    );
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
      (s) =>
        s.supportedMerchantRegions.includes('GLOBAL') ||
        s.supportedMerchantRegions.includes(country) ||
        (country === 'GB' && s.supportedMerchantRegions.includes('UK')) ||
        (country === 'FR' && s.supportedMerchantRegions.includes('EU'))
    ),
  };
}

export function generatePaymentWebhookBlueprint(selectedAdapters: PaymentProviderKind[]): {
  envVars: string[];
  envExampleContent: string;
  webhookHandlerTs: string;
} {
  const active =
    selectedAdapters.length > 0 ? selectedAdapters : (['stripe', 'paypal', 'bank_transfer'] as PaymentProviderKind[]);
  const envVars: string[] = ['PAYMENT_MODE=sandbox', 'PAYMENT_WEBHOOK_HMAC_SECRET='];

  if (active.includes('paygate_to')) {
    envVars.push('PAYGATE_TO_POLYGON_WALLET=', 'PAYGATE_TO_CALLBACK_SECRET=');
  }
  if (active.includes('stripe')) {
    envVars.push('STRIPE_SECRET_KEY=', 'STRIPE_WEBHOOK_SECRET=');
  }
  if (active.includes('mollie')) {
    envVars.push('MOLLIE_API_KEY=');
  }
  if (active.includes('paypal')) {
    envVars.push('PAYPAL_CLIENT_ID=', 'PAYPAL_CLIENT_SECRET=', 'PAYPAL_WEBHOOK_ID=');
  }
  if (active.includes('bank_transfer')) {
    envVars.push('OPEN_BANKING_WEBHOOK_SECRET=');
  }
  if (active.includes('crypto')) {
    envVars.push('CRYPTO_DIRECT_BTC_ADDRESS=', 'CRYPTO_DIRECT_EVM_ADDRESS=', 'EVM_RPC_URL=');
  }
  if (active.includes('nowpayments_polygon')) {
    envVars.push('NOWPAYMENTS_API_KEY=', 'NOWPAYMENTS_IPN_SECRET=');
  }
  if (active.includes('paymegate')) {
    envVars.push('PAYMEGATE_API_KEY=', 'PAYMEGATE_WEBHOOK_SECRET=');
  }
  if (active.includes('oxapay')) {
    envVars.push('OXAPAY_MERCHANT_API_KEY=');
  }
  if (active.includes('plisio')) {
    envVars.push('PLISIO_SECRET_KEY=');
  }
  if (active.includes('btcpay')) {
    envVars.push('BTCPAY_SERVER_URL=', 'BTCPAY_STORE_ID=', 'BTCPAY_API_KEY=', 'BTCPAY_WEBHOOK_SECRET=');
  }
  if (active.includes('acquiring_card')) {
    envVars.push('ACQUIRER_MERCHANT_ID=', 'ACQUIRER_API_KEY=', 'ACQUIRER_HMAC_SECRET=');
  }
  if (active.includes('mobile_money')) {
    envVars.push('FEDAPAY_SECRET_KEY=', 'FEDAPAY_WEBHOOK_SECRET=', 'PAYSTACK_SECRET_KEY=');
  }

  const uniqueEnvVars = Array.from(new Set(envVars));
  const envExampleContent =
    [
      '# Variables de paiement générées — Compléter uniquement côté serveur (.env)',
      '# Ne jamais exposer de secret avec VITE_ ou NEXT_PUBLIC_',
      ...uniqueEnvVars,
    ].join('\n') + '\n';

  const webhookHandlerTs = `import crypto from 'node:crypto';
import type { Request, Response } from 'express';

const processedEvents = new Set<string>();

export function verifyHmacTimingSafe(
  rawBody: Buffer | string,
  signature: string,
  secret: string,
  algorithm: 'sha256' | 'sha512' | 'sha1' = 'sha256'
): boolean {
  if (!secret || !signature) return false;
  const expected = crypto.createHmac(algorithm, secret).update(rawBody).digest('hex');
  const provided = signature.replace(/^(sha256|sha512|sha1)=/i, '').trim();
  if (expected.length !== provided.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(provided, 'utf8'));
}

export async function handleUniversalPaymentWebhook(req: Request, res: Response) {
  const provider = String(req.params.provider || '').toLowerCase();
  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody || JSON.stringify(req.body ?? {});

  // Cas spécial Mollie : le webhook envoie uniquement l'ID, confirmation obligatoire via API Mollie
  if (provider === 'mollie') {
    const paymentId = String(req.body?.id || '');
    if (!paymentId || !process.env.MOLLIE_API_KEY) {
      return res.status(400).json({ error: 'ID paiement Mollie ou MOLLIE_API_KEY manquant' });
    }
    const mollieResp = await fetch(\`https://api.mollie.com/v2/payments/\${encodeURIComponent(paymentId)}\`, {
      headers: { Authorization: \`Bearer \${process.env.MOLLIE_API_KEY}\` },
    });
    if (!mollieResp.ok) return res.status(401).json({ error: 'Vérification Mollie échouée' });
    const paymentData = (await mollieResp.json()) as { status?: string };
    return res.json({ ok: true, provider, paymentId, status: paymentData.status });
  }

  const sigHeader = String(
    req.headers['x-webhook-signature'] ||
    req.headers['btcpay-sig'] ||
    req.headers['x-nowpayments-sig'] ||
    req.headers['hmac'] ||
    req.headers['x-fedapay-signature'] ||
    req.headers['x-paystack-signature'] ||
    req.headers['stripe-signature'] ||
    req.body?.verify_hash ||
    ''
  );

  const secretByProvider: Record<string, { secret?: string; algo: 'sha256' | 'sha512' | 'sha1' }> = {
    paygate_to: { secret: process.env.PAYGATE_TO_CALLBACK_SECRET, algo: 'sha256' },
    stripe: { secret: process.env.STRIPE_WEBHOOK_SECRET, algo: 'sha256' },
    paypal: { secret: process.env.PAYPAL_WEBHOOK_ID, algo: 'sha256' },
    nowpayments_polygon: { secret: process.env.NOWPAYMENTS_IPN_SECRET, algo: 'sha512' },
    paymegate: { secret: process.env.PAYMEGATE_WEBHOOK_SECRET, algo: 'sha256' },
    oxapay: { secret: process.env.OXAPAY_MERCHANT_API_KEY, algo: 'sha512' },
    plisio: { secret: process.env.PLISIO_SECRET_KEY, algo: 'sha1' },
    btcpay: { secret: process.env.BTCPAY_WEBHOOK_SECRET, algo: 'sha256' },
    mobile_money: { secret: process.env.FEDAPAY_WEBHOOK_SECRET || process.env.PAYSTACK_SECRET_KEY, algo: 'sha256' },
    acquiring_card: { secret: process.env.ACQUIRER_HMAC_SECRET, algo: 'sha256' },
    bank_transfer: { secret: process.env.OPEN_BANKING_WEBHOOK_SECRET, algo: 'sha256' },
    crypto: { secret: process.env.PAYMENT_WEBHOOK_HMAC_SECRET, algo: 'sha256' },
  };

  const cfg = secretByProvider[provider] || { secret: process.env.PAYMENT_WEBHOOK_HMAC_SECRET, algo: 'sha256' as const };
  if (!verifyHmacTimingSafe(rawBody, sigHeader, cfg.secret || '', cfg.algo)) {
    return res.status(401).json({ error: 'Signature webhook invalide' });
  }

  const eventId = String(req.body?.id || req.body?.eventId || req.body?.payment_id || req.body?.trackId || '');
  if (!eventId) return res.status(400).json({ error: 'Identifiant événement requis' });
  if (processedEvents.has(eventId)) return res.json({ ok: true, duplicate: true });

  processedEvents.add(eventId);
  // TODO: Vérifier le montant et la devise côté base de données avant passage en confirmed
  return res.json({ ok: true, provider, eventId, status: 'verified_server_side' });
}
`;

  return { envVars: uniqueEnvVars, envExampleContent, webhookHandlerTs };
}

const sandboxOrders = new Map<string, NormalizedPaymentOrder>();
const processedWebhookKeys = new Set<string>();

export async function verifyCryptoTransactionOnChain(params: {
  network: 'bitcoin' | 'ethereum' | 'polygon' | 'tron';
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

  if (params.network === 'ethereum' || params.network === 'polygon') {
    if (!/^0x[a-fA-F0-9]{64}$/.test(hash)) {
      return {
        verified: false,
        confirmations: 0,
        status: 'wrong_network',
        message: 'Format de hash EVM invalide (0x + 64 caractères hexadécimaux attendus).',
      };
    }
    const rpcEndpoint =
      params.network === 'polygon' ? 'https://polygon-rpc.com' : 'https://cloudflare-eth.com';
    try {
      const rpcResp = await fetch(rpcEndpoint, {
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
          message: `RPC ${params.network} indisponible (HTTP ${rpcResp.status}).`,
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
          message: `Transaction introuvable sur ${params.network} (non minée ou autre réseau).`,
        };
      }
      const ok = rpcJson.result.status === '0x1';
      return {
        verified: ok,
        confirmations: ok ? 1 : 0,
        status: ok ? 'confirmed' : 'failed',
        message: ok
          ? `Transaction ${params.network} confirmée (${rpcJson.result.blockNumber}).`
          : `Transaction ${params.network} exécutée mais en échec (status 0x0).`,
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
    message: 'Vérification automatique non branchée pour Tron : utilisez NOWPayments / OxaPay ou un nœud TronGrid dédié.',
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
    const selectedAdapters = Array.isArray(body.selectedAdapters)
      ? body.selectedAdapters.filter((a: unknown): a is PaymentProviderKind =>
          ALL_PAYMENT_PROVIDER_KINDS.includes(String(a) as PaymentProviderKind)
        )
      : (['stripe', 'paypal', 'bank_transfer'] as PaymentProviderKind[]);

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
    const selectedAdapters = Array.isArray(req.body?.selectedAdapters)
      ? req.body.selectedAdapters.filter((a: unknown): a is PaymentProviderKind =>
          ALL_PAYMENT_PROVIDER_KINDS.includes(String(a) as PaymentProviderKind)
        )
      : (['stripe', 'paypal', 'bank_transfer'] as PaymentProviderKind[]);
    const blueprint = generatePaymentWebhookBlueprint(selectedAdapters);
    res.json({ ok: true, ...blueprint });
  });

  app.post('/api/payments/sandbox/orders', requireOwnerAuth, (req: Request, res: Response) => {
    const body = req.body ?? {};
    const provider = String(body.provider || 'bank_transfer') as PaymentProviderKind;
    if (!ALL_PAYMENT_PROVIDER_KINDS.includes(provider)) {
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
    const network = String(req.body?.network || 'bitcoin') as 'bitcoin' | 'ethereum' | 'polygon' | 'tron';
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
