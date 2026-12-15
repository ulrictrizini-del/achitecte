import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import fs from 'node:fs';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { type DecodedIdToken, getAuth } from 'firebase-admin/auth';
import { ThinkingLevel, Type } from '@google/genai';
import {
  aiRegistry,
  AiProviderError,
  classifyAiError,
  executeAiWithMode,
  getAiDiagnosticLogs,
  normalizeExecutionMode,
  recordAiDiagnosticLog,
  sanitizeDiagnosticMessage,
} from './src/server/aiProvider.ts';
import {
  discoverAvailableGeminiModels,
  executeProviderConnectionTest,
  isValidConfiguredSecret,
} from './src/server/aiProviderTester.ts';
import {
  createFirestoreRestVaultBackend,
  getProjectVaultMeta,
  getVaultStatusInfo,
  migrateLegacyLocalVaultToFirestore,
  readDecryptedSecret,
  revokeVaultSecrets,
  storeEncryptedSecrets,
  VaultStorageError,
} from './src/server/integrationVault.ts';
import { registerAuditorRoutes } from './src/server/projectAuditorServer.ts';
import { registerPaymentRoutes } from './src/server/paymentEngine.ts';
import { registerGrowthRoutes } from './src/server/growthCenterServer.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);

interface FirebaseClientConfig {
  projectId: string;
}

const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8')) as FirebaseClientConfig;

const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

const AUTHORIZED_OWNER_EMAIL = (process.env.OWNER_EMAIL || 'ulrichzamb@gmail.com').trim().toLowerCase();
const SERVER_STRICT_AUTH = process.env.STUDIO_STRICT_AUTH === 'true';

interface AuthenticatedRequest extends Request {
  ownerToken?: DecodedIdToken;
  ownerIdToken?: string;
  isOpenAccessSession?: boolean;
}

interface RateBucket {
  count: number;
  resetAt: number;
  lockedUntil?: number;
}

const loginAttemptBuckets = new Map<string, RateBucket>();
const aiRateBuckets = new Map<string, RateBucket>();

const MAX_LOGIN_ATTEMPTS = 5;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_LOCKOUT_MS = 5 * 60 * 1000;

const AI_RATE_WINDOW_MS = 10 * 60 * 1000;
const AI_RATE_MAX_REQUESTS = 60;

// Nettoyage périodique des compteurs expirés (prévention fuite mémoire sur instance longue durée)
const bucketCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, b] of loginAttemptBuckets.entries()) {
    if ((b.lockedUntil && b.lockedUntil <= now) || (!b.lockedUntil && b.resetAt <= now)) {
      loginAttemptBuckets.delete(key);
    }
  }
  for (const [key, b] of aiRateBuckets.entries()) {
    if (b.resetAt <= now) {
      aiRateBuckets.delete(key);
    }
  }
}, 5 * 60 * 1000);
bucketCleanupTimer.unref();

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || 'unknown';
}

function getLoginBucketState(ip: string): {
  locked: boolean;
  remainingAttempts: number;
  retryAfterSeconds: number;
} {
  const now = Date.now();
  const bucket = loginAttemptBuckets.get(ip);
  if (!bucket) {
    return { locked: false, remainingAttempts: MAX_LOGIN_ATTEMPTS, retryAfterSeconds: 0 };
  }
  if (bucket.lockedUntil && bucket.lockedUntil > now) {
    return {
      locked: true,
      remainingAttempts: 0,
      retryAfterSeconds: Math.ceil((bucket.lockedUntil - now) / 1000),
    };
  }
  if (now > bucket.resetAt || (bucket.lockedUntil && bucket.lockedUntil <= now)) {
    loginAttemptBuckets.delete(ip);
    return { locked: false, remainingAttempts: MAX_LOGIN_ATTEMPTS, retryAfterSeconds: 0 };
  }
  return {
    locked: false,
    remainingAttempts: Math.max(0, MAX_LOGIN_ATTEMPTS - bucket.count),
    retryAfterSeconds: 0,
  };
}

function recordFailedLoginAttempt(ip: string): {
  locked: boolean;
  remainingAttempts: number;
  retryAfterSeconds: number;
} {
  const now = Date.now();
  const existing = loginAttemptBuckets.get(ip);
  if (existing && existing.lockedUntil && existing.lockedUntil > now) {
    return {
      locked: true,
      remainingAttempts: 0,
      retryAfterSeconds: Math.ceil((existing.lockedUntil - now) / 1000),
    };
  }

  const bucket: RateBucket =
    !existing || now > existing.resetAt || (existing.lockedUntil && existing.lockedUntil <= now)
      ? { count: 1, resetAt: now + LOGIN_WINDOW_MS }
      : { ...existing, count: existing.count + 1 };

  if (bucket.count >= MAX_LOGIN_ATTEMPTS) {
    bucket.lockedUntil = now + LOGIN_LOCKOUT_MS;
    loginAttemptBuckets.set(ip, bucket);
    console.warn(`[SECURITY] Brute-force lockout activated for IP=${ip} (${bucket.count} failures)`);
    return {
      locked: true,
      remainingAttempts: 0,
      retryAfterSeconds: Math.ceil(LOGIN_LOCKOUT_MS / 1000),
    };
  }

  loginAttemptBuckets.set(ip, bucket);
  return {
    locked: false,
    remainingAttempts: Math.max(0, MAX_LOGIN_ATTEMPTS - bucket.count),
    retryAfterSeconds: 0,
  };
}

function aiRateLimiter(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const now = Date.now();
  const key = req.ownerToken?.uid || getClientIp(req);
  const existing = aiRateBuckets.get(key);

  if (!existing || now > existing.resetAt) {
    aiRateBuckets.set(key, { count: 1, resetAt: now + AI_RATE_WINDOW_MS });
    next();
    return;
  }

  if (existing.count >= AI_RATE_MAX_REQUESTS) {
    const retryAfter = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
    res.setHeader('Retry-After', String(retryAfter));
    res.status(429).json({
      error: `Limite de requêtes IA atteinte. Veuillez patienter ${retryAfter} seconde(s).`,
    });
    return;
  }

  existing.count += 1;
  aiRateBuckets.set(key, existing);
  next();
}

async function requireOwnerAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const clientOpenHeader = String(req.headers['x-studio-open-access'] || '');
  const allowOpenAccess = !SERVER_STRICT_AUTH && clientOpenHeader !== '0';
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    if (allowOpenAccess) {
      req.isOpenAccessSession = true;
      next();
      return;
    }
    res.status(401).json({
      error: 'Authentification requise : jeton session manquant.',
    });
    return;
  }

  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken) {
    if (allowOpenAccess) {
      req.isOpenAccessSession = true;
      next();
      return;
    }
    res.status(401).json({
      error: 'Authentification requise : jeton session vide.',
    });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    const tokenEmail = (decoded.email || '').trim().toLowerCase();

    if (!allowOpenAccess && (!tokenEmail || tokenEmail !== AUTHORIZED_OWNER_EMAIL)) {
      console.warn(`[SECURITY] Rejected API access on ${req.path} from unauthorized account.`);
      res.status(403).json({
        error: 'Accès refusé : cette application est réservée exclusivement au propriétaire autorisé.',
      });
      return;
    }

    if (!allowOpenAccess && decoded.email_verified !== true) {
      res.status(403).json({
        error: 'Adresse e-mail non vérifiée : veuillez vérifier votre e-mail avant d’utiliser l’API.',
      });
      return;
    }

    req.ownerToken = decoded;
    req.ownerIdToken = idToken;
    next();
  } catch {
    if (allowOpenAccess) {
      req.isOpenAccessSession = true;
      next();
      return;
    }
    res.status(401).json({
      error: 'Session expirée ou invalide. Veuillez vous reconnecter.',
    });
  }
}

function sanitizeText(val: unknown, maxLen = 25000): string {
  if (typeof val !== 'string') return '';
  return val.slice(0, maxLen);
}

function parseJsonSafe<T>(raw: string | undefined, fallbackErrorMsg: string): T {
  if (!raw) {
    throw new Error(fallbackErrorMsg);
  }
  const cleaned = raw
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  return JSON.parse(cleaned) as T;
}

const UPDATE_SAFEGUARD_RULES = [
  'Ne pas supprimer de fonctionnalités existantes sans demande explicite.',
  'Ne pas écraser ni réinitialiser les données ou enregistrements en base de données.',
  'Ne pas modifier les schémas ou tables existantes sans script/stratégie de migration explicite et rétrocompatible.',
  'Ne pas casser les API, webhooks ou intégrations externes déjà connectées.',
  'Ne pas changer les rôles, permissions ni règles d’accès existantes sans justification et vérification serveur.',
  'Ne pas modifier les parcours utilisateurs existants qui fonctionnent déjà.',
  'Ne pas renommer ou déplacer sans précaution les routes, URLs ou identifiants déjà utilisés.',
  'Ne pas remplacer une technologie existante sans justification architecturale validée.',
  'Ne pas introduire de dépendances incompatibles ou redondantes avec la stack en place.',
  'Ne pas exposer de clés API, tokens ou secrets dans le code frontend ou les journaux.',
  'Ne pas supprimer ou désactiver les protections de sécurité et contrôles RBAC existants.',
  'Ne pas introduire de régression visuelle, fonctionnelle ou de performance sur les modules existants.',
];

const UPDATE_EXECUTION_PROTOCOL = [
  '1. Analyse préalable de l’existant et séparation stricte entre faits confirmés, éléments fournis par l’utilisateur, hypothèses et inconnues.',
  '2. Inventaire complet des fichiers, composants, routes, tables, API et services conservés, modifiés ou ajoutés.',
  '3. Sauvegarde logique / point de restauration avant toute modification structurelle.',
  '4. Plan de modification structuré par étapes atomiques et vérifiables.',
  '5. Modifications progressives et ciblées sans réécriture aveugle.',
  '6. Migrations sécurisées et non destructives (si indispensables, avec rétrocompatibilité).',
  '7. Tests fonctionnels de toutes les nouvelles fonctionnalités et des parcours modifiés.',
  '8. Vérification de non-régression sur l’ensemble des parcours et données existants.',
  '9. Plan de retour arrière (rollback) documenté pour chaque couche touchée (code, base, variables, services).',
  '10. Rapport final détaillant exactement les changements effectués, fichiers modifiés, migrations et vérifications.',
];

async function createServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // En-têtes de sécurité HTTP (compatibles avec l'iframe AI Studio et Firebase Auth)
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  app.use(express.json({ limit: '5mb' }));

  function isPrivateIpAddress(ip: string): boolean {
    const cleanIp = ip.replace(/^::ffff:/i, '');
    if (net.isIPv4(cleanIp)) {
      const parts = cleanIp.split('.').map(Number);
      if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
      const [a, b] = parts;
      if (a === 0 || a === 10 || a === 127) return true;
      if (a === 169 && b === 254) return true;
      if (a === 172 && b >= 16 && b <= 31) return true;
      if (a === 192 && b === 168) return true;
      if (a === 100 && b >= 64 && b <= 127) return true;
      if (a >= 224) return true;
      return false;
    }
    if (net.isIPv6(cleanIp)) {
      const lower = cleanIp.toLowerCase();
      if (lower === '::1' || lower === '::') return true;
      if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) return true;
      return false;
    }
    return true;
  }

  async function validatePublicOutboundUrl(rawUrl: string): Promise<
    | { allowed: true; url: URL }
    | { allowed: false; isLocalTarget: boolean; reason: string }
  > {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl.trim());
    } catch {
      return { allowed: false, isLocalTarget: false, reason: 'URL invalide.' };
    }

    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { allowed: false, isLocalTarget: false, reason: 'Seuls les protocoles HTTP/HTTPS sont acceptés.' };
    }

    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === '0.0.0.0' ||
      host === '169.254.169.254'
    ) {
      return {
        allowed: false,
        isLocalTarget: true,
        reason:
          'Adresse locale ou interne détectée : le serveur cloud ne sonde pas localhost/réseau privé pour des raisons de sécurité réseau. Vérifiez ou ouvrez l’instance directement depuis votre poste.',
      };
    }

    if (net.isIP(host)) {
      if (isPrivateIpAddress(host)) {
        return {
          allowed: false,
          isLocalTarget: true,
          reason:
            'Adresse IP privée ou loopback détectée : sonde serveur bloquée par sécurité. Utilisez une URL HTTPS publique ou lancez l’instance localement.',
        };
      }
      if (parsed.protocol !== 'https:') {
        return {
          allowed: false,
          isLocalTarget: false,
          reason: 'Une URL distante publique doit utiliser HTTPS.',
        };
      }
      return { allowed: true, url: parsed };
    }

    if (parsed.protocol !== 'https:') {
      return {
        allowed: false,
        isLocalTarget: false,
        reason: 'Une URL publique auto-hébergée doit utiliser HTTPS.',
      };
    }

    try {
      const records = await dns.lookup(host, { all: true });
      if (!records.length || records.some((r) => isPrivateIpAddress(r.address))) {
        return {
          allowed: false,
          isLocalTarget: true,
          reason: 'Le domaine cible résout vers une adresse non publique ; sonde bloquée.',
        };
      }
    } catch {
      return {
        allowed: false,
        isLocalTarget: false,
        reason: `Impossible de résoudre le nom d’hôte « ${host} ».`,
      };
    }

    return { allowed: true, url: parsed };
  }

  async function resolveSafeCustomBaseUrl(raw: unknown): Promise<string | undefined> {
    if (typeof raw !== 'string' || !raw.trim()) return undefined;
    const validation = await validatePublicOutboundUrl(raw.trim());
    if (!validation.allowed) {
      throw new AiProviderError({
        message: `Endpoint personnalisé refusé : ${validation.reason}`,
        httpStatus: 400,
        errorCode: 'INVALID_CUSTOM_ENDPOINT',
        providerId: 'openai_compatible',
        model: 'custom',
      });
    }
    return validation.url.origin;
  }

  function sendAiErrorResponse(res: Response, err: unknown, fallbackPrefix: string): void {
    if (err instanceof AiProviderError) {
      res.status(err.httpStatus).json({
        error: err.message,
        errorCode: err.errorCode,
        httpStatus: err.httpStatus,
        providerTried: err.providerId,
        modelTried: err.model,
      });
      return;
    }
    const msg = sanitizeDiagnosticMessage(err instanceof Error ? err.message : 'Erreur fournisseur IA');
    res.status(502).json({
      error: `${fallbackPrefix} : ${msg}`,
      errorCode: 'PROVIDER_ERROR',
      httpStatus: 502,
    });
  }

  // Sonde de disponibilité (Render / hébergement Node.js, aucune donnée sensible exposée)
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      status: 'up',
      timestamp: new Date().toISOString(),
    });
  });

  // Protection anti-force brute sur les tentatives de connexion
  app.post('/api/auth/login-guard', (req: Request, res: Response) => {
    const ip = getClientIp(req);
    const action = typeof req.body?.action === 'string' ? req.body.action : 'status';

    if (action === 'failure') {
      const state = recordFailedLoginAttempt(ip);
      if (state.locked) {
        res.setHeader('Retry-After', String(state.retryAfterSeconds));
        res.status(429).json(state);
        return;
      }
      res.json(state);
      return;
    }

    const state = getLoginBucketState(ip);
    if (state.locked) {
      res.setHeader('Retry-After', String(state.retryAfterSeconds));
      res.status(429).json(state);
      return;
    }
    res.json(state);
  });

  // Vérification de session et configuration IA (supporte le mode accès libre temporaire)
  app.get('/api/auth/session', requireOwnerAuth, (req: AuthenticatedRequest, res: Response) => {
    loginAttemptBuckets.delete(getClientIp(req));
    const primaryProvider = aiRegistry.get();
    res.json({
      ok: true,
      authorized: true,
      openAccessMode: Boolean(req.isOpenAccessSession),
      uid: req.ownerToken?.uid || 'local_owner',
      email: req.ownerToken?.email || AUTHORIZED_OWNER_EMAIL,
      emailVerified: Boolean(req.ownerToken?.email_verified ?? req.isOpenAccessSession),
      aiConfigured: primaryProvider.isConfigured(),
      provider: primaryProvider.id,
      model: primaryProvider.defaultModel,
      providers: aiRegistry.listSummaries(),
      timestamp: new Date().toISOString(),
    });
  });

  // Découverte réelle des modèles Gemini disponibles pour la clé configurée + compatibilité Interactions API
  app.get('/api/ai/models', requireOwnerAuth, async (_req: Request, res: Response) => {
    const geminiDiscovery = await discoverAvailableGeminiModels();
    res.json({
      ok: true,
      providers: aiRegistry.listSummaries(),
      gemini: geminiDiscovery,
      checkedAt: new Date().toISOString(),
    });
  });

  // Journaux & état global du moteur IA (aucun secret ou clé en clair)
  app.get('/api/ai/diagnostics', requireOwnerAuth, (_req: Request, res: Response) => {
    res.json({
      ok: true,
      providers: aiRegistry.listSummaries(),
      logs: getAiDiagnosticLogs(50),
      checkedAt: new Date().toISOString(),
    });
  });

  app.get('/api/ai/logs', requireOwnerAuth, (req: Request, res: Response) => {
    const rawLimit = Number(req.query?.limit || 40);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(rawLimit, 80)) : 40;
    res.json({
      ok: true,
      logs: getAiDiagnosticLogs(limit),
      checkedAt: new Date().toISOString(),
    });
  });

  // Test diagnostic réel d'un fournisseur / modèle avec prompt personnalisé
  app.post('/api/ai/diagnose', requireOwnerAuth, aiRateLimiter, async (req: Request, res: Response) => {
    const started = Date.now();
    const providerId = sanitizeText(req.body?.providerId || 'google_gemini', 60).trim();
    const model = sanitizeText(req.body?.model, 100).trim();
    const baseUrl = sanitizeText(req.body?.baseUrl, 300).trim();
    const customPrompt = sanitizeText(req.body?.customPrompt, 500).trim();
    const runLiveProbe = req.body?.runLiveProbe !== false;

    try {
      const result = await executeProviderConnectionTest({
        providerId,
        model: model || undefined,
        baseUrl: baseUrl || undefined,
        runLiveProbe,
        customPrompt: customPrompt || undefined,
        validatePublicOutboundUrl,
      });
      const latencyMs = typeof result.latencyMs === 'number' ? result.latencyMs : Date.now() - started;
      recordAiDiagnosticLog({
        route: '/api/ai/diagnose',
        executionMode: 'strict_imposed',
        providerSelected: providerId,
        modelSelected: model || String(result.testedModel || 'default'),
        providerUsed: providerId,
        modelUsed: String(result.testedModel || model || 'default'),
        fallbackUsed: false,
        success: Boolean(result.reachable),
        httpStatus: typeof result.httpStatus === 'number' ? result.httpStatus : result.reachable ? 200 : 502,
        errorCode: typeof result.errorCode === 'string' ? result.errorCode : undefined,
        message: String(result.message || 'Test diagnostic terminé.'),
        durationMs: latencyMs,
      });
      res.json(result);
    } catch (err) {
      const durationMs = Date.now() - started;
      const typed = classifyAiError(err, providerId, model || 'default');
      recordAiDiagnosticLog({
        route: '/api/ai/diagnose',
        executionMode: 'strict_imposed',
        providerSelected: providerId,
        modelSelected: model || 'default',
        providerUsed: providerId,
        modelUsed: model || 'default',
        fallbackUsed: false,
        success: false,
        httpStatus: typed.httpStatus,
        errorCode: typed.errorCode,
        message: typed.message,
        durationMs,
      });
      res.status(typed.httpStatus).json({
        ok: false,
        reachable: false,
        httpStatus: typed.httpStatus,
        errorCode: typed.errorCode,
        message: typed.message,
      });
    }
  });

  // Streaming SSE unifié des réponses IA (générateur de prompts / diagnostics temps réel)
  app.post('/api/ai/stream', requireOwnerAuth, aiRateLimiter, async (req: Request, res: Response) => {
    const executionMode = normalizeExecutionMode(req.body?.executionMode);
    const providerId = sanitizeText(req.body?.providerId || 'google_gemini', 60);
    const model = typeof req.body?.model === 'string' ? sanitizeText(req.body.model, 100).trim() : undefined;
    const contents = sanitizeText(req.body?.contents, 40000);
    const systemInstruction = sanitizeText(req.body?.systemInstruction, 4000) || undefined;

    if (!contents.trim()) {
      res.status(400).json({ error: 'Le contenu du prompt à diffuser est vide.' });
      return;
    }

    let customBaseUrl: string | undefined;
    try {
      customBaseUrl = await resolveSafeCustomBaseUrl(req.body?.customBaseUrl);
    } catch (err) {
      sendAiErrorResponse(res, err, 'Endpoint personnalisé invalide');
      return;
    }

    if (executionMode === 'local') {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.write(`data: ${JSON.stringify({ done: true, useLocalDeterministic: true })}\n\n`);
      res.end();
      return;
    }

    const adapter = aiRegistry.get(providerId);
    const targetModel = model || adapter.defaultModel;

    if (executionMode === 'strict_imposed' && !adapter.isConfigured()) {
      const err = new AiProviderError({
        message: `Mode fournisseur imposé actif : le fournisseur « ${adapter.label} » n’a aucune clé API valide configurée côté serveur.`,
        httpStatus: 503,
        errorCode: 'PROVIDER_NOT_CONFIGURED',
        providerId: adapter.id,
        model: targetModel,
      });
      recordAiDiagnosticLog({
        route: '/api/ai/stream',
        executionMode,
        providerSelected: adapter.id,
        modelSelected: targetModel,
        providerUsed: adapter.id,
        modelUsed: targetModel,
        fallbackUsed: false,
        success: false,
        httpStatus: err.httpStatus,
        errorCode: err.errorCode,
        message: err.message,
        durationMs: 0,
      });
      sendAiErrorResponse(res, err, 'Fournisseur non configuré');
      return;
    }

    const candidate = adapter.isConfigured()
      ? adapter
      : executionMode === 'auto'
      ? aiRegistry.getAll().find((p) => p.isConfigured())
      : undefined;

    if (!candidate) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.write(
        `data: ${JSON.stringify({
          done: true,
          useLocalDeterministic: true,
          meta: {
            executionMode,
            providerSelected: adapter.id,
            modelSelected: targetModel,
            providerUsed: 'local_deterministic',
            modelUsed: 'offline_engine',
            fallbackUsed: true,
            fallbackReason: 'Aucun fournisseur IA configuré ; repli local notifié.',
          },
        })}\n\n`
      );
      res.end();
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');

    const started = Date.now();
    const modelForCandidate = candidate.id === adapter.id ? targetModel : candidate.defaultModel;
    const fallbackUsed = candidate.id !== adapter.id;
    const fallbackReason = fallbackUsed
      ? `${adapter.label} non configuré ; diffusion via ${candidate.label} (${modelForCandidate}).`
      : undefined;

    try {
      let modelUsed = modelForCandidate;
      if (candidate.generateStream) {
        const gen = candidate.generateStream({
          contents,
          model: modelForCandidate,
          systemInstruction,
          customBaseUrl,
        });
        while (true) {
          const step = await gen.next();
          if (step.done) {
            if (step.value?.modelUsed) modelUsed = step.value.modelUsed;
            break;
          }
          if (step.value) {
            res.write(`data: ${JSON.stringify({ chunk: step.value })}\n\n`);
          }
        }
      } else {
        const result = await candidate.generate({
          contents,
          model: modelForCandidate,
          systemInstruction,
          customBaseUrl,
        });
        modelUsed = result.modelUsed;
        if (result.text) {
          res.write(`data: ${JSON.stringify({ chunk: result.text })}\n\n`);
        }
      }

      const durationMs = Date.now() - started;
      const meta = {
        executionMode,
        providerSelected: adapter.id,
        modelSelected: targetModel,
        providerUsed: candidate.id,
        modelUsed,
        fallbackUsed,
        fallbackReason,
        durationMs,
      };
      recordAiDiagnosticLog({
        route: '/api/ai/stream',
        ...meta,
        success: true,
        httpStatus: 200,
        message: `Flux SSE terminé via ${candidate.label} (${modelUsed}) en ${durationMs} ms.`,
      });
      res.write(`data: ${JSON.stringify({ done: true, meta })}\n\n`);
      res.end();
    } catch (err) {
      const typed = classifyAiError(err, candidate.id, modelForCandidate);
      recordAiDiagnosticLog({
        route: '/api/ai/stream',
        executionMode,
        providerSelected: adapter.id,
        modelSelected: targetModel,
        providerUsed: candidate.id,
        modelUsed: modelForCandidate,
        fallbackUsed,
        fallbackReason,
        success: false,
        httpStatus: typed.httpStatus,
        errorCode: typed.errorCode,
        message: typed.message,
        durationMs: Date.now() - started,
      });
      res.write(
        `data: ${JSON.stringify({
          error: typed.message,
          errorCode: typed.errorCode,
          httpStatus: typed.httpStatus,
          providerTried: typed.providerId,
          modelTried: typed.model,
        })}\n\n`
      );
      res.end();
    }
  });

  // 1. Analyse et structuration du fonctionnement libre (Module 2 - Étape D)
  app.post('/api/ai/analyze-workflow', requireOwnerAuth, aiRateLimiter, async (req: Request, res: Response) => {
    try {
      const { projectIdentity, projectTypes, selectedFeatures, workflowDescription } = req.body ?? {};
      const desc = sanitizeText(workflowDescription, 15000);
      if (!desc.trim()) {
        res.status(400).json({ error: "Veuillez décrire le fonctionnement souhaité avant de lancer l'analyse." });
        return;
      }

      const executionMode = normalizeExecutionMode(req.body?.executionMode);
      const customBaseUrl = await resolveSafeCustomBaseUrl(req.body?.customBaseUrl);
      const model = typeof req.body?.model === 'string' ? req.body.model : undefined;

      const outcome = await executeAiWithMode({
        route: '/api/ai/analyze-workflow',
        executionMode,
        providerId: req.body?.providerId,
        model,
        request: {
          model,
          customBaseUrl,
          useInteractionsApi: Boolean(req.body?.useInteractionsApi),
          contents: `Analyse ce projet numérique et transforme l'explication libre en processus métiers structurés.
Identité du projet: ${JSON.stringify(projectIdentity ?? {})}
Types de sites/logiciels: ${JSON.stringify(projectTypes ?? [])}
Fonctionnalités déjà cochées: ${JSON.stringify(selectedFeatures ?? [])}
Description libre du fonctionnement:
${desc}

Réponds uniquement en JSON valide selon le schéma demandé, en français professionnel.`,
          systemInstruction:
            "Tu es un architecte logiciel senior et analyste métier. Transforme les descriptions utilisateurs en processus métiers rigoureux, identifie les entités de données, les points d'intégration et détecte les fonctionnalités critiques manquantes sans rien inventer de farfelu.",
          thinkingLevel: ThinkingLevel.MEDIUM,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              processes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    title: { type: Type.STRING },
                    actor: { type: Type.STRING },
                    trigger: { type: Type.STRING },
                    steps: { type: Type.ARRAY, items: { type: Type.STRING } },
                    outputs: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                },
              },
              missingFeaturesDetected: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    featureName: { type: Type.STRING },
                    reason: { type: Type.STRING },
                    recommendedFeatureId: { type: Type.STRING },
                  },
                },
              },
              dataEntitiesDetected: { type: Type.ARRAY, items: { type: Type.STRING } },
              integrationPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
          },
        },
      });

      if (outcome.useLocalDeterministic) {
        res.json({
          useLocalDeterministic: true,
          aiMeta: outcome.meta,
          generatedAt: new Date().toISOString(),
        });
        return;
      }

      const parsed = parseJsonSafe<Record<string, unknown>>(
        outcome.result.text,
        "Réponse IA vide lors de l'analyse de fonctionnement."
      );
      res.json({
        ...parsed,
        generatedBy: outcome.meta.providerUsed,
        modelUsed: outcome.meta.modelUsed,
        aiMeta: outcome.meta,
        generatedAt: new Date().toISOString(),
      });
    } catch (err) {
      sendAiErrorResponse(res, err, "Erreur lors de l'analyse IA");
    }
  });

  // 2. Suggestion de fonctionnalités complémentaires (Module 2 - Étape C & F)
  app.post('/api/ai/suggest-features', requireOwnerAuth, aiRateLimiter, async (req: Request, res: Response) => {
    try {
      const { framingData, availableFeatures } = req.body ?? {};
      const executionMode = normalizeExecutionMode(req.body?.executionMode);
      const customBaseUrl = await resolveSafeCustomBaseUrl(req.body?.customBaseUrl);
      const model = typeof req.body?.model === 'string' ? req.body.model : undefined;

      const outcome = await executeAiWithMode({
        route: '/api/ai/suggest-features',
        executionMode,
        providerId: req.body?.providerId,
        model,
        request: {
          model,
          customBaseUrl,
          contents: `En fonction du cadrage suivant, suggère 5 à 8 fonctionnalités complémentaires pertinentes parmi les fonctionnalités disponibles ou sous forme de modules personnalisés.
Projet: ${JSON.stringify(framingData?.identity ?? {})}
Besoins techniques & volume: ${JSON.stringify(framingData?.technicalNeeds ?? {})}
Types: ${JSON.stringify(framingData?.projectTypes ?? [])}
Fonctionnalités déjà sélectionnées: ${JSON.stringify(framingData?.selectedFeatures ?? [])}
Catalogue disponible (IDs et noms): ${JSON.stringify((availableFeatures ?? []).slice(0, 60))}`,
          systemInstruction:
            "Tu es un chef de produit senior. Suggère uniquement des fonctionnalités à forte valeur métier adaptées au niveau d'ambition et au modèle économique du projet, en français.",
          thinkingLevel: ThinkingLevel.LOW,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              suggestions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    featureId: { type: Type.STRING },
                    name: { type: Type.STRING },
                    priority: { type: Type.STRING },
                    rationale: { type: Type.STRING },
                  },
                },
              },
            },
          },
        },
      });

      if (outcome.useLocalDeterministic) {
        res.json({
          suggestions: [],
          useLocalDeterministic: true,
          aiMeta: outcome.meta,
        });
        return;
      }

      const parsed = parseJsonSafe<Record<string, unknown>>(outcome.result.text, 'Réponse IA vide');
      res.json({
        ...parsed,
        aiMeta: outcome.meta,
      });
    } catch (err) {
      sendAiErrorResponse(res, err, 'Erreur lors de la suggestion IA');
    }
  });

  // 3. Architecture intelligente & Recommandations enrichies (3 niveaux + 10 critères complets)
  app.post('/api/ai/architecture-and-stack', requireOwnerAuth, aiRateLimiter, async (req: Request, res: Response) => {
    try {
      const { framingData, catalogTools, adminRules } = req.body ?? {};
      const pref = String(framingData?.budget?.globalPreference || 'freemium');
      const maxMonthly = Number(framingData?.budget?.maxMonthlyBudget ?? 0);
      const isFreePref = ['gratuit_uniquement', 'moins_cher_possible', 'open_source_uniquement'].includes(pref) || maxMonthly === 0;
      const executionMode = normalizeExecutionMode(req.body?.executionMode);
      const customBaseUrl = await resolveSafeCustomBaseUrl(req.body?.customBaseUrl);
      const model = typeof req.body?.model === 'string' ? req.body.model : undefined;

      const outcome = await executeAiWithMode({
        route: '/api/ai/architecture-and-stack',
        executionMode,
        providerId: req.body?.providerId,
        model,
        request: {
          model,
          customBaseUrl,
          contents: `Conçois l'architecture logicielle et les 3 propositions technologiques (economique, equilibree, professionnelle) pour ce projet.
CRITÈRES D'ANALYSE OBLIGATOIRES :
- Type et catégorie du projet, fonctionnalités demandées.
- Nombre d'utilisateurs estimé, besoins de stockage et traitement, automatisations, intégrations externes, sécurité, contraintes géographiques, budget disponible (${maxMonthly} ${framingData?.budget?.currency ?? 'EUR'}/mois), préférence (${pref}) et potentiel d'évolution.
- RÈGLES IMPÉRATIVES :
  1. Ne recommande PAS systématiquement des architectures complexes : un simple site vitrine/portfolio/landing sans compte ni paiement doit rester léger (JAMstack / statique + formulaire email, sans base relationnelle superflue ni CRM).
  2. ${isFreePref ? "L'utilisateur privilégie le GRATUIT / BUDGET MINIMAL : la proposition 'economique' doit privilégier uniquement des paliers gratuits permanents ou open source SANS carte bancaire requise." : "Propose 3 niveaux cohérents avec le cadrage."}
  3. TRANSPARENCE TARIFAIRE STRICTE : ne présente JAMAIS un essai temporaire (ex. crédits Railway limités dans le temps, AWS Free Tier 12 mois) comme un forfait gratuit permanent. Si un outil exige une carte bancaire à l'inscription (ex. Railway, Amazon S3, Cloudflare R2), signale-le explicitement dans budgetWarnings et limits.
  4. Pour CHAQUE composition (economique, equilibree, professionnelle), fournis obligatoirement : architectureStyle, componentRoles (rôle de chaque composant), pros, cons, compatibilitySummary, technicalDependencies, implementationDifficulty (Débutant/Intermédiaire/Avancé), initialEstimatedCost, recurringEstimatedCost, limits, alternatives et budgetWarnings.
  5. N'invente pas de prix exacts non vérifiés : présente les coûts comme des estimations à confirmer.
  6. Utilise en priorité les IDs d'outils du catalogue fourni.
${adminRules && adminRules.length > 0 ? `\nRÈGLES ET RÉFÉRENTIELS ADMIN ACTIFS : ${JSON.stringify(adminRules)}` : ''}

Données de cadrage: ${JSON.stringify(framingData ?? {})}
Outils disponibles (résumé): ${JSON.stringify((catalogTools ?? []).slice(0, 90))}`,
          systemInstruction:
            'Tu es un architecte cloud et logiciel principal. Produis une analyse architecturale rigoureuse, proportionnée, honnête sur les coûts, les cartes bancaires requises et les essais temporaires, et complète sur les 3 paliers demandés.',
          thinkingLevel: ThinkingLevel.HIGH,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              recommendedPatternId: { type: Type.STRING },
              recommendedPatternName: { type: Type.STRING },
              rationale: { type: Type.STRING },
              alternatives: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    patternId: { type: Type.STRING },
                    patternName: { type: Type.STRING },
                    tradeoff: { type: Type.STRING },
                  },
                },
              },
              components: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    layer: { type: Type.STRING },
                    responsibility: { type: Type.STRING },
                    recommendedTool: { type: Type.STRING },
                  },
                },
              },
              dependencies: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    from: { type: Type.STRING },
                    to: { type: Type.STRING },
                    protocol: { type: Type.STRING },
                  },
                },
              },
              databaseDesign: {
                type: Type.OBJECT,
                properties: {
                  engine: { type: Type.STRING },
                  tables: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        name: { type: Type.STRING },
                        fields: { type: Type.ARRAY, items: { type: Type.STRING } },
                        relations: { type: Type.ARRAY, items: { type: Type.STRING } },
                      },
                    },
                  },
                },
              },
              storageSolution: { type: Type.STRING },
              hostingSolution: { type: Type.STRING },
              apiNeeds: { type: Type.ARRAY, items: { type: Type.STRING } },
              automationsNeeded: { type: Type.ARRAY, items: { type: Type.STRING } },
              securityMeasures: { type: Type.ARRAY, items: { type: Type.STRING } },
              maintenanceAndBackup: { type: Type.STRING },
              compositions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    tier: { type: Type.STRING },
                    label: { type: Type.STRING },
                    description: { type: Type.STRING },
                    architectureStyle: { type: Type.STRING },
                    estimatedMonthlyRange: { type: Type.STRING },
                    initialEstimatedCost: { type: Type.STRING },
                    recurringEstimatedCost: { type: Type.STRING },
                    implementationDifficulty: { type: Type.STRING },
                    compatibilitySummary: { type: Type.STRING },
                    technicalDependencies: { type: Type.ARRAY, items: { type: Type.STRING } },
                    pros: { type: Type.ARRAY, items: { type: Type.STRING } },
                    cons: { type: Type.ARRAY, items: { type: Type.STRING } },
                    limits: { type: Type.ARRAY, items: { type: Type.STRING } },
                    alternatives: { type: Type.ARRAY, items: { type: Type.STRING } },
                    budgetWarnings: { type: Type.ARRAY, items: { type: Type.STRING } },
                    componentRoles: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          component: { type: Type.STRING },
                          tool: { type: Type.STRING },
                          role: { type: Type.STRING },
                        },
                      },
                    },
                    toolsList: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          category: { type: Type.STRING },
                          toolId: { type: Type.STRING },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      });

      if (outcome.useLocalDeterministic) {
        res.json({
          useLocalDeterministic: true,
          aiMeta: outcome.meta,
          generatedAt: new Date().toISOString(),
        });
        return;
      }

      const rawParsed = parseJsonSafe<{
        compositions?: Array<{
          tier: string;
          label: string;
          description: string;
          architectureStyle?: string;
          estimatedMonthlyRange: string;
          initialEstimatedCost?: string;
          recurringEstimatedCost?: string;
          implementationDifficulty?: 'Débutant' | 'Intermédiaire' | 'Avancé';
          compatibilitySummary?: string;
          technicalDependencies?: string[];
          pros?: string[];
          cons?: string[];
          limits?: string[];
          alternatives?: string[];
          budgetWarnings: string[];
          componentRoles?: { component: string; tool: string; role: string }[];
          toolsList?: Array<{ category: string; toolId: string }>;
        }>;
        [key: string]: unknown;
      }>(outcome.result.text, 'Réponse IA architecture vide');

      const compositions = (rawParsed.compositions ?? []).map((comp) => {
        const toolsByCategory: Record<string, string> = {};
        for (const item of comp.toolsList ?? []) {
          if (item.category && item.toolId) {
            toolsByCategory[item.category] = item.toolId;
          }
        }
        return {
          tier: comp.tier,
          label: comp.label,
          description: comp.description,
          architectureStyle: comp.architectureStyle || '',
          estimatedMonthlyRange: comp.estimatedMonthlyRange,
          initialEstimatedCost: comp.initialEstimatedCost || 'À confirmer',
          recurringEstimatedCost: comp.recurringEstimatedCost || comp.estimatedMonthlyRange,
          implementationDifficulty: comp.implementationDifficulty || 'Intermédiaire',
          compatibilitySummary: comp.compatibilitySummary || '',
          technicalDependencies: comp.technicalDependencies ?? [],
          pros: comp.pros ?? [],
          cons: comp.cons ?? [],
          limits: comp.limits ?? [],
          alternatives: comp.alternatives ?? [],
          budgetWarnings: comp.budgetWarnings ?? [],
          componentRoles: comp.componentRoles ?? [],
          toolsByCategory,
        };
      });

      res.json({
        ...rawParsed,
        compositions,
        generatedBy: outcome.meta.providerUsed,
        modelUsed: outcome.meta.modelUsed,
        aiMeta: outcome.meta,
        generatedAt: new Date().toISOString(),
      });
    } catch (err) {
      sendAiErrorResponse(res, err, "Erreur lors de la génération d'architecture");
    }
  });

  // 4. Générateur A : Prompt d'Exécution (Format A par défaut) ou Document Technique 23 sections (Format B)
  app.post('/api/ai/generate-prompt', requireOwnerAuth, aiRateLimiter, async (req: Request, res: Response) => {
    try {
      const { framingData, architecture, chosenStack, paymentArchitecture, targetAI, adminRulesAndTemplates } = req.body ?? {};
      const target = sanitizeText(targetAI || 'Google AI Studio', 80);
      const promptFormat = req.body?.promptFormat === 'technical_spec' ? 'technical_spec' : 'execution';
      const isExistingContext = Boolean(framingData?.existingProject?.isExisting);
      const executionMode = normalizeExecutionMode(req.body?.executionMode);
      const customBaseUrl = await resolveSafeCustomBaseUrl(req.body?.customBaseUrl);
      const model = typeof req.body?.model === 'string' ? req.body.model : undefined;

      const executionInstruction = `Génère UN PROMPT D'EXÉCUTION DIRECTEMENT EXPLOITABLE (Format A) prêt à être collé tel quel dans l'IA de développement cible : ${target}.

FORMAT OBLIGATOIRE DU PROMPT PRODUIT :
- Ne produis PAS un article descriptif ni une simple fiche de cadrage : rédige un ORDRE D'EXÉCUTION IMPÉRATIF adressé directement à l'IA développeuse cible.
- ${isExistingContext ? 'Commence IMPÉRATIVEMENT la première ligne par : "Tu interviens directement sur mon projet existant pour l’analyser, préserver ce qui fonctionne, corriger les anomalies et implémenter les évolutions suivantes."' : 'Commence IMPÉRATIVEMENT par une instruction impérative directe (ex. "Tu construis de bout en bout l’application professionnelle décrite ci-dessous, avec code réel, persistance sécurisée et zéro maquette factice.").'}
- Utilise des verbes d’action directs : Analyse, Examine, Crée, Modifie, Corrige, Connecte, Configure, Implémente, Vérifie, Teste, Préserve, Intègre, Finalise.
- Couvre obligatoirement les 13 domaines suivants en consignes opérationnelles concrètes :
  1. Mission principale et objectif du projet
  2. Architecture et liste des couches / fichiers à créer ou inspecter
  3. Règles strictes de préservation (aucune régression, aucune suppression gratuite, aucun doublon)
  4. Frontend, ergonomie, responsive mobile/Android et interface 100 % français
  5. Backend, routes API, validation d'entrées et authentification / RBAC côté serveur
  6. Base de données, schémas, normalisation anti-undefined avant Firestore et règles de sécurité
  7. Paiements modulaires multi-passerelles sans exposer de secrets ni imposer un fournisseur non voulu (webhooks HMAC vérifiés + idempotence)
  8. Intégrations externes et variables d'environnement documentées dans .env.example (ZÉRO clé secrète en clair dans le prompt)
  9. Gestion stricte des erreurs (aucun fallback silencieux trompeur)
  10. Tests fonctionnels, vérification TypeScript, lint et build
  11. Critères de validation finale et checklist avant livraison
- Adapte précisément le ton et les commandes à la plateforme cible (${target}).`;

      const technicalSpecInstruction = `Génère UN DOCUMENT TECHNIQUE COMPLET (Format B — Cahier des charges structuré en 23 sections adaptatives en Markdown) destiné à ${target} :
1. Identité et rôle de l'IA développeuse
2. Contexte du projet
3. Objectif général
4. Fonctionnalités détaillées
5. Parcours utilisateur
6. Interface utilisateur
7. Espace administrateur
8. Architecture technique
9. Technologies recommandées
10. Structure de la base de données
11. Relations entre les données
12. Authentification
13. Permissions et sécurité
14. API et intégrations externes
15. Gestion des fichiers et médias
16. Automatisations
17. Sauvegarde et synchronisation
18. Responsive design
19. Tests fonctionnels
20. Gestion des erreurs
21. Déploiement
22. Documentation
23. Critères de validation finale`;

      const outcome = await executeAiWithMode({
        route: '/api/ai/generate-prompt',
        executionMode,
        providerId: req.body?.providerId,
        model,
        request: {
          model,
          customBaseUrl,
          useInteractionsApi: Boolean(req.body?.useInteractionsApi),
          contents: `${promptFormat === 'execution' ? executionInstruction : technicalSpecInstruction}

EXIGENCES CRITIQUES À RESPECTER :
- Système réellement fonctionnel (zéro maquette factice, zéro bouton sans action).
- N'invente AUCUNE fonctionnalité ni intégration externe non demandée dans le cadrage.
- Vérification des permissions/rôles côté serveur ; aucune clé API secrète dans le code navigateur ; documenter les variables dans \`.env.example\`.
- Signaler explicitement si un service choisi implique un essai temporaire ou une carte bancaire requise ; respecter strictement la préférence budgétaire (gratuit/open source si demandée).
- N'utiliser aucun modèle IA obsolète (jamais gemini-1.5-*, gemini-2.0-* ni gpt-3.5).
- Si l'architecture de paiement universelle est activée dans le cadrage, intégrer le moteur modulaire multi-passerelles activées (PayGate.to, Stripe, Mollie, PayPal, Virement, Crypto, NOWPayments USDC Polygon, PayMeGate, OxaPay, Plisio, BTCPay Server), vérification serveur, idempotence webhooks, zéro stockage PAN/CVV.
${adminRulesAndTemplates && adminRulesAndTemplates.length > 0 ? `\nRÈGLES ET MODÈLES ADMIN À RESPECTER :\n${JSON.stringify(adminRulesAndTemplates)}` : ''}

DONNÉES DU PROJET :
Cadrage complet : ${JSON.stringify(framingData ?? {})}
Architecture retenue : ${JSON.stringify(architecture ?? {})}
Stack retenue : ${JSON.stringify(chosenStack ?? {})}
Architecture Paiement Universelle (sans secrets) : ${JSON.stringify(paymentArchitecture ?? null)}`,
          systemInstruction:
            promptFormat === 'execution'
              ? `Tu es un directeur technique (CTO). Tu rédiges un PROMPT D'EXÉCUTION IMPÉRATIF en français directement prêt à être collé dans ${target} pour piloter la construction ou l'évolution d'une application réelle sans rien casser ni omettre.`
              : `Tu es un directeur technique (CTO) expert en cahiers des charges logiciels pour ${target}. Rédige une spécification technique exhaustive en 23 sections Markdown en français.`,
          thinkingLevel: ThinkingLevel.HIGH,
        },
      });

      if (outcome.useLocalDeterministic) {
        res.json({
          useLocalDeterministic: true,
          promptFormat,
          aiMeta: outcome.meta,
          generatedAt: new Date().toISOString(),
        });
        return;
      }

      res.json({
        prompt: outcome.result.text || '',
        promptFormat,
        modelUsed: outcome.meta.modelUsed,
        mode: outcome.meta.providerUsed,
        aiMeta: outcome.meta,
        generatedAt: new Date().toISOString(),
      });
    } catch (err) {
      sendAiErrorResponse(res, err, 'Erreur lors de la génération du prompt');
    }
  });

  // 5. Analyse d'un projet existant (Inventaire strict + Fusion intelligente + Analyse comparative)
  app.post('/api/ai/analyze-existing-project', requireOwnerAuth, aiRateLimiter, async (req: Request, res: Response) => {
    try {
      const { existingProject, framingData, architecture, adminRules } = req.body ?? {};
      const docsSummary = Array.isArray(existingProject?.uploadedDocuments)
        ? existingProject.uploadedDocuments.map((d: Record<string, unknown>) => ({
            name: sanitizeText(d.name, 160),
            docType: sanitizeText(d.docType, 60),
            textExtract: sanitizeText(d.textExtract, 4000),
          }))
        : [];
      const executionMode = normalizeExecutionMode(req.body?.executionMode);
      const customBaseUrl = await resolveSafeCustomBaseUrl(req.body?.customBaseUrl);
      const model = typeof req.body?.model === 'string' ? req.body.model : undefined;

      const outcome = await executeAiWithMode({
        route: '/api/ai/analyze-existing-project',
        executionMode,
        providerId: req.body?.providerId,
        model,
        request: {
          model,
          customBaseUrl,
          contents: `Effectue l'inventaire technique honnête, l'analyse de fusion intelligente et l'analyse comparative d'un PROJET EXISTANT avant la génération du prompt de mise à jour.

RÈGLES D'HONNÊTETÉ ABSOLUES (INTERDICTION D'INVENTER) :
- Distingue STRICTEMENT :
  1. confirmedInfo : informations techniquement confirmées par des fichiers ou cahiers des charges fournis.
  2. userProvidedInfo : informations déclarées par l'utilisateur dans le formulaire.
  3. observedElements : uniquement ce qui a été fourni textuellement ou via documents joints (si seule une URL est fournie, tu n'as PAS accédé ni inspecté le code source, la base de données ou la configuration interne).
  4. hypotheses : déductions techniques plausibles mais NON confirmées.
  5. unknownInfo : zones d'ombre critiques (schéma exact, version dépendances, variables d'env, règles RBAC internes, etc.).
  6. missingInfoToClarify : questions ou pièces à demander avant modification critique.
  7. inspectionNotice : rappel explicite que l'URL seule ne permet pas d'inspecter le code source, la base de données ou la configuration serveur interne.

- Produis aussi :
  - fusion : analyse de fusion entre l'existant, les anciens prompts/documents, les nouvelles demandes et les recommandations du studio (composants réutilisables, bases/services conservés, doublons à éviter, incompatibilités ou contradictions entre anciennes et nouvelles instructions, migrations strictement nécessaires, éléments critiques à préserver : comptes, commandes, fichiers, intégrations, et liste exacte à ajouter / modifier / remplacer).
  - comparative : avantages/inconvénients de l'architecture existante vs nouvelle architecture, risques de migration, coûts comparés, problèmes de compatibilité, gains attendus, fonctionnalités affectées, stratégie recommandée ('modification_minimale' | 'amelioration_architecture' | 'fusion_intelligente' | 'reconstruction_partielle') et justification finale. Évite toute réécriture totale par défaut.

${adminRules && adminRules.length > 0 ? `RÈGLES ADMIN ACTIVES : ${JSON.stringify(adminRules)}\n` : ''}
PROJET EXISTANT : ${JSON.stringify({ ...existingProject, uploadedDocuments: docsSummary })}
CADRAGE CIBLE DU STUDIO : ${JSON.stringify({ identity: framingData?.identity, technicalNeeds: framingData?.technicalNeeds, budget: framingData?.budget })}
ARCHITECTURE CIBLE DU STUDIO : ${JSON.stringify(architecture ? { recommendedPatternName: architecture.recommendedPatternName, databaseDesign: architecture.databaseDesign, hostingSolution: architecture.hostingSolution } : null)}`,
          systemInstruction:
            "Tu es un architecte logiciel principal spécialisé en reprise, audit et évolution non régressive d'applications en production. Ne prétends jamais avoir inspecté un code source ou une base de données sans preuve documentaire fournie.",
          thinkingLevel: ThinkingLevel.HIGH,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              inventory: {
                type: Type.OBJECT,
                properties: {
                  confirmedInfo: { type: Type.ARRAY, items: { type: Type.STRING } },
                  userProvidedInfo: { type: Type.ARRAY, items: { type: Type.STRING } },
                  observedElements: { type: Type.ARRAY, items: { type: Type.STRING } },
                  hypotheses: { type: Type.ARRAY, items: { type: Type.STRING } },
                  unknownInfo: { type: Type.ARRAY, items: { type: Type.STRING } },
                  missingInfoToClarify: { type: Type.ARRAY, items: { type: Type.STRING } },
                  inspectionNotice: { type: Type.STRING },
                },
              },
              fusion: {
                type: Type.OBJECT,
                properties: {
                  reusableComponents: { type: Type.ARRAY, items: { type: Type.STRING } },
                  preservedDatabasesAndServices: { type: Type.ARRAY, items: { type: Type.STRING } },
                  duplicatesDetected: { type: Type.ARRAY, items: { type: Type.STRING } },
                  incompatibilitiesAndContradictions: { type: Type.ARRAY, items: { type: Type.STRING } },
                  necessaryMigrationsOnly: { type: Type.ARRAY, items: { type: Type.STRING } },
                  preservedCriticalAssets: { type: Type.ARRAY, items: { type: Type.STRING } },
                  elementsToAdd: { type: Type.ARRAY, items: { type: Type.STRING } },
                  elementsToModify: { type: Type.ARRAY, items: { type: Type.STRING } },
                  elementsToReplace: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
              },
              comparative: {
                type: Type.OBJECT,
                properties: {
                  existingArchPros: { type: Type.ARRAY, items: { type: Type.STRING } },
                  existingArchCons: { type: Type.ARRAY, items: { type: Type.STRING } },
                  newArchPros: { type: Type.ARRAY, items: { type: Type.STRING } },
                  newArchCons: { type: Type.ARRAY, items: { type: Type.STRING } },
                  migrationRisks: { type: Type.ARRAY, items: { type: Type.STRING } },
                  costComparison: { type: Type.STRING },
                  compatibilityIssues: { type: Type.ARRAY, items: { type: Type.STRING } },
                  expectedGains: { type: Type.ARRAY, items: { type: Type.STRING } },
                  affectedFeatures: { type: Type.ARRAY, items: { type: Type.STRING } },
                  recommendedStrategy: { type: Type.STRING },
                  finalRecommendationRationale: { type: Type.STRING },
                },
              },
            },
          },
        },
      });

      if (outcome.useLocalDeterministic) {
        res.json({
          useLocalDeterministic: true,
          aiMeta: outcome.meta,
          generatedAt: new Date().toISOString(),
        });
        return;
      }

      const parsed = parseJsonSafe<Record<string, unknown>>(outcome.result.text, "Réponse vide lors de l'analyse de l'existant.");
      res.json({
        ...parsed,
        generatedBy: outcome.meta.providerUsed,
        modelUsed: outcome.meta.modelUsed,
        aiMeta: outcome.meta,
        generatedAt: new Date().toISOString(),
      });
    } catch (err) {
      sendAiErrorResponse(res, err, "Erreur lors de l'analyse du projet existant");
    }
  });

  // 6. Générateur B : Prompt de Mise à Jour Non Régressive d'un Projet Existant (Format A d'exécution ou Format B technique)
  app.post('/api/ai/generate-update-prompt', requireOwnerAuth, aiRateLimiter, async (req: Request, res: Response) => {
    try {
      const { existingProject, analysis, architecture, targetAI, strategy, adminRulesAndTemplates } = req.body ?? {};
      const target = sanitizeText(targetAI || 'Google AI Studio', 80);
      const promptFormat = req.body?.promptFormat === 'technical_spec' ? 'technical_spec' : 'execution';
      const rawStrategy = sanitizeText(strategy || existingProject?.selectedStrategy || 'fusion_intelligente', 40);
      const strategyMap: Record<string, string> = {
        conserver: 'modification_minimale',
        modification_minimale: 'modification_minimale',
        comparative: 'amelioration_architecture',
        amelioration_architecture: 'amelioration_architecture',
        fusion: 'fusion_intelligente',
        fusion_intelligente: 'fusion_intelligente',
        nouvelle: 'reconstruction_partielle',
        reconstruction_partielle: 'reconstruction_partielle',
      };
      const chosenStrategy = strategyMap[rawStrategy] || 'fusion_intelligente';

      const docsSummary = Array.isArray(existingProject?.uploadedDocuments)
        ? existingProject.uploadedDocuments.map((d: Record<string, unknown>) => ({
            name: sanitizeText(d.name, 160),
            docType: sanitizeText(d.docType, 60),
            textExtract: sanitizeText(d.textExtract, 5000),
          }))
        : [];
      const executionMode = normalizeExecutionMode(req.body?.executionMode);
      const customBaseUrl = await resolveSafeCustomBaseUrl(req.body?.customBaseUrl);
      const model = typeof req.body?.model === 'string' ? req.body.model : undefined;

      const formatHeader =
        promptFormat === 'execution'
          ? `FORMAT A — PROMPT D'EXÉCUTION DIRECTEMENT COLLABLE DANS ${target} :
Commence IMPÉRATIVEMENT la toute première ligne par :
"Tu interviens directement sur mon projet existant pour l’analyser, préserver ce qui fonctionne, corriger les anomalies et implémenter les évolutions suivantes."
Rédige ensuite uniquement des consignes impératives exécutables étape par étape (Inspecte, Préserve, Corrige, Implémente, Connecte, Vérifie, Compile, Teste), zéro blabla théorique et zéro secret exposé.`
          : `FORMAT B — DOCUMENT TECHNIQUE STRUCTURÉ DE REPRISE (${chosenStrategy}) POUR ${target} :`;

      const outcome = await executeAiWithMode({
        route: '/api/ai/generate-update-prompt',
        executionMode,
        providerId: req.body?.providerId,
        model,
        request: {
          model,
          customBaseUrl,
          contents: `Génère UN PROMPT DE MISE À JOUR NON RÉGRESSIVE (Générateur B — Projet existant) directement exploitable dans l'IA cible : ${target}.
${formatHeader}
Stratégie architecturale retenue : ${chosenStrategy}.

EXIGENCES OBLIGATOIRES À INTÉGRER EXHAUSTIVEMENT DANS LE PROMPT :
A. INVENTAIRE ET AUDIT PRÉALABLE :
- Exiger d'inspecter le code source réel (package.json, schémas, routes, config) avant toute modification.
- Rappeler clairement ce qui est confirmé, ce qui vient de l'utilisateur, ce qui reste inconnu et l'interdiction absolue d'inventer le code source non fourni.
B. DIRECTIVE DE STRATÉGIE ARCHITECTURALE (${chosenStrategy}) :
- Si 'modification_minimale' : conserver strictement stack, BDD, tables/relations, APIs, services externes, authentification, rôles, conventions et hébergement. Modifications chirurgicales uniquement.
- Si 'amelioration_architecture' : maintenir le socle et les données en place tout en modularisant, sécurisant et corrigeant les anomalies après analyse comparative.
- Si 'fusion_intelligente' : réutiliser les modules sains, conserver données/intégrations, supprimer doublons, résoudre contradictions et appliquer uniquement des migrations additives.
- Si 'reconstruction_partielle' : refondre UNIQUEMENT un sous-système défaillant identifié (jamais de réécriture totale par défaut) avec sauvegarde intégrale, migration rétrocompatible progressive, adaptateurs sans coupure, tests complets et rollback immédiat.
C. LES 12 RÈGLES DE PROTECTION OBLIGATOIRES :
${UPDATE_SAFEGUARD_RULES.map((r, i) => `${i + 1}. ${r}`).join('\n')}
D. PLAN DE MIGRATION ADDITIVE, SAUVEGARDE ET RETOUR ARRIÈRE (ROLLBACK) + PROTOCOLE EN 10 ÉTAPES :
${UPDATE_EXECUTION_PROTOCOL.join('\n')}

${adminRulesAndTemplates && adminRulesAndTemplates.length > 0 ? `RÈGLES & TEMPLATES ADMIN :\n${JSON.stringify(adminRulesAndTemplates)}\n` : ''}
DONNÉES DU PROJET EXISTANT : ${JSON.stringify({ ...existingProject, uploadedDocuments: docsSummary })}
ANALYSE & INVENTAIRE : ${JSON.stringify(analysis ?? {})}
ARCHITECTURE CIBLE ÉVENTUELLE : ${JSON.stringify(architecture ? { recommendedPatternName: architecture.recommendedPatternName, databaseDesign: architecture.databaseDesign, hostingSolution: architecture.hostingSolution } : null)}`,
          systemInstruction:
            "Tu es un architecte logiciel principal expert en évolution de systèmes en production sans régression. Rédige un prompt de mise à jour ultra-précis en français, adapté à l'IA cible, immédiatement exécutable sans altérer l'existant fonctionnel.",
          thinkingLevel: ThinkingLevel.HIGH,
        },
      });

      if (outcome.useLocalDeterministic) {
        res.json({
          useLocalDeterministic: true,
          promptFormat,
          aiMeta: outcome.meta,
          generatedAt: new Date().toISOString(),
        });
        return;
      }

      res.json({
        prompt: outcome.result.text || '',
        promptFormat,
        modelUsed: outcome.meta.modelUsed,
        mode: outcome.meta.providerUsed,
        aiMeta: outcome.meta,
        generatedAt: new Date().toISOString(),
      });
    } catch (err) {
      sendAiErrorResponse(res, err, 'Erreur lors de la génération du prompt de mise à jour');
    }
  });

  // 7. Générateur de Stratégie SEO, Marketing et Rentabilisation (Module 7)
  app.post('/api/ai/generate-marketing', requireOwnerAuth, aiRateLimiter, async (req: Request, res: Response) => {
    try {
      const { framingData } = req.body ?? {};
      const executionMode = normalizeExecutionMode(req.body?.executionMode);
      const customBaseUrl = await resolveSafeCustomBaseUrl(req.body?.customBaseUrl);
      const model = typeof req.body?.model === 'string' ? req.body.model : undefined;

      const outcome = await executeAiWithMode({
        route: '/api/ai/generate-marketing',
        executionMode,
        providerId: req.body?.providerId,
        model,
        request: {
          model,
          customBaseUrl,
          contents: `Génère une stratégie SEO, marketing digital et rentabilisation complète en 17 points adaptée à ce projet et à son budget publicitaire.
RÈGLES IMPÉRATIVES:
- Si le budget publicitaire mensuel est nul ou très limité, privilégie le SEO, le contenu organique, les partenariats et les canaux gratuits.
- Ne garantis JAMAIS un nombre exact de ventes ou de prospects : présente toutes les estimations comme des hypothèses à valider.

Données du projet: ${JSON.stringify({
            identity: framingData?.identity,
            projectTypes: framingData?.projectTypes,
            marketing: framingData?.marketing,
          })}`,
          systemInstruction:
            'Tu es un expert en acquisition, SEO et croissance SaaS/E-commerce. Réponds uniquement en JSON valide en français, avec pragmatisme et rigueur.',
          thinkingLevel: ThinkingLevel.MEDIUM,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              marketAnalysis: { type: Type.STRING },
              targetAudienceProfile: { type: Type.STRING },
              commercialPositioning: { type: Type.STRING },
              valueProposition: { type: Type.STRING },
              seoStrategy: { type: Type.STRING },
              keywords: {
                type: Type.OBJECT,
                properties: {
                  primary: { type: Type.ARRAY, items: { type: Type.STRING } },
                  secondary: { type: Type.ARRAY, items: { type: Type.STRING } },
                  longTail: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
              },
              contentStrategy: { type: Type.STRING },
              socialMediaStrategy: { type: Type.STRING },
              advertisingStrategy: { type: Type.STRING },
              editorialCalendar: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    week: { type: Type.STRING },
                    theme: { type: Type.STRING },
                    channels: { type: Type.ARRAY, items: { type: Type.STRING } },
                    deliverable: { type: Type.STRING },
                  },
                },
              },
              campaignPlan: { type: Type.STRING },
              budgetAllocation: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    channel: { type: Type.STRING },
                    sharePercent: { type: Type.INTEGER },
                    estimatedAmount: { type: Type.STRING },
                    hypothesisNote: { type: Type.STRING },
                  },
                },
              },
              conversionPages: { type: Type.ARRAY, items: { type: Type.STRING } },
              salesFunnel: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    stage: { type: Type.STRING },
                    action: { type: Type.STRING },
                    kpi: { type: Type.STRING },
                  },
                },
              },
              retentionStrategy: { type: Type.STRING },
              marketingAutomations: { type: Type.ARRAY, items: { type: Type.STRING } },
              kpis: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    targetHypothesis: { type: Type.STRING },
                    measurementTool: { type: Type.STRING },
                  },
                },
              },
              disclaimer: { type: Type.STRING },
            },
          },
        },
      });

      if (outcome.useLocalDeterministic) {
        res.json({
          useLocalDeterministic: true,
          aiMeta: outcome.meta,
          generatedAt: new Date().toISOString(),
        });
        return;
      }

      const parsed = parseJsonSafe<Record<string, unknown>>(outcome.result.text, 'Réponse marketing vide');
      res.json({
        ...parsed,
        generatedBy: outcome.meta.providerUsed,
        modelUsed: outcome.meta.modelUsed,
        aiMeta: outcome.meta,
        generatedAt: new Date().toISOString(),
      });
    } catch (err) {
      sendAiErrorResponse(res, err, 'Erreur lors de la génération marketing');
    }
  });

  // =========================================================================
  // AI APP BUILDER HUB — Endpoints sécurisés (propriétaire authentifié uniquement)
  // =========================================================================

  // Contrôle SSRF centralisé défini plus haut dans createServer()

  // Statut des clés fournisseurs IA côté serveur (booléens uniquement, jamais de valeurs secrètes)
  app.get('/api/builder-hub/server-providers', requireOwnerAuth, (_req: Request, res: Response) => {
    res.json({
      ok: true,
      providers: [
        { id: 'google_gemini', envVar: 'GEMINI_API_KEY', configured: isValidConfiguredSecret(process.env.GEMINI_API_KEY) },
        { id: 'openrouter', envVar: 'OPENROUTER_API_KEY', configured: isValidConfiguredSecret(process.env.OPENROUTER_API_KEY) },
        { id: 'groq', envVar: 'GROQ_API_KEY', configured: isValidConfiguredSecret(process.env.GROQ_API_KEY) },
        { id: 'openai_compatible', envVar: 'OPENAI_API_KEY', configured: isValidConfiguredSecret(process.env.OPENAI_API_KEY) },
      ],
    });
  });

  // Vérification honnête de disponibilité d'une instance (Bolt.diy, Budibase, Appsmith)
  app.post('/api/builder-hub/probe', requireOwnerAuth, aiRateLimiter, async (req: Request, res: Response) => {
    const rawUrl = sanitizeText(req.body?.url, 400);
    const builderId = sanitizeText(req.body?.builderId, 60);
    const apiKey = sanitizeText(req.body?.apiKey, 300).trim();
    const appId = sanitizeText(req.body?.appId, 160).trim();

    if (!rawUrl.trim()) {
      res.status(400).json({ error: 'Veuillez fournir une URL d’instance à vérifier.' });
      return;
    }

    const validation = await validatePublicOutboundUrl(rawUrl);
    if (!validation.allowed) {
      res.json({
        ok: true,
        reachable: false,
        requiresClientLocalCheck: validation.isLocalTarget,
        status: validation.isLocalTarget ? 'a_configurer' : 'non_disponible',
        message: validation.reason,
      });
      return;
    }

    const targetUrl = validation.url;
    const started = Date.now();
    try {
      // Sonde API Budibase authentifiée si clé fournie et instance HTTPS publique
      if (builderId === 'budibase' && apiKey) {
        const apiPath = appId
          ? `/api/public/v1/applications/${encodeURIComponent(appId)}`
          : '/api/public/v1/applications/search';
        const endpoint = new URL(apiPath, targetUrl.origin);
        const resp = await fetch(endpoint.toString(), {
          method: appId ? 'GET' : 'POST',
          headers: {
            'x-budibase-api-key': apiKey,
            'Content-Type': 'application/json',
          },
          body: appId ? undefined : JSON.stringify({}),
          redirect: 'manual',
          signal: AbortSignal.timeout(5500),
        });
        const latencyMs = Date.now() - started;
        if (resp.ok) {
          res.json({
            ok: true,
            reachable: true,
            httpStatus: resp.status,
            latencyMs,
            status: 'connecte_et_fonctionnel',
            detectedSignature: 'Budibase Public API',
            message: `API Budibase connectée et vérifiée (HTTP ${resp.status} en ${latencyMs} ms).`,
          });
          return;
        }
        res.json({
          ok: true,
          reachable: false,
          httpStatus: resp.status,
          latencyMs,
          status: 'non_disponible',
          message: `L’instance a répondu HTTP ${resp.status}. Vérifiez votre clé API Budibase ou l’identifiant d’application.`,
        });
        return;
      }

      const resp = await fetch(targetUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: { Accept: 'text/html,application/json;q=0.9,*/*;q=0.8' },
        signal: AbortSignal.timeout(5500),
      });
      const latencyMs = Date.now() - started;
      const okHttp = resp.status >= 200 && resp.status < 400;
      let detectedSignature: string | undefined;

      if (okHttp) {
        const snippet = (await resp.text().catch(() => '')).slice(0, 4000).toLowerCase();
        if (snippet.includes('bolt')) detectedSignature = 'Interface compatible Bolt';
        else if (snippet.includes('budibase')) detectedSignature = 'Interface Budibase';
        else if (snippet.includes('appsmith')) detectedSignature = 'Interface Appsmith';
      }

      res.json({
        ok: true,
        reachable: okHttp,
        httpStatus: resp.status,
        latencyMs,
        status: okHttp ? 'connecte_et_fonctionnel' : 'non_disponible',
        detectedSignature,
        message: okHttp
          ? `Instance joignable en HTTPS (HTTP ${resp.status} en ${latencyMs} ms).`
          : `L’instance a renvoyé HTTP ${resp.status}. Vérifiez qu’elle est bien démarrée.`,
      });
    } catch (err) {
      res.json({
        ok: true,
        reachable: false,
        status: 'non_disponible',
        message:
          err instanceof Error
            ? `Échec de connexion vers l’instance : ${err.message}`
            : 'Instance injoignable.',
      });
    }
  });

  // Vérification temps réel des fournisseurs & modèles IA (fallback serveur sans stockage ni fuite de clé)
  app.post('/api/builder-hub/test-ai-provider', requireOwnerAuth, aiRateLimiter, async (req: Request, res: Response) => {
    const providerId = sanitizeText(req.body?.providerId, 60);
    const model = sanitizeText(req.body?.model, 100).trim();
    const baseUrl = sanitizeText(req.body?.baseUrl, 300).trim();
    const suppliedKey = sanitizeText(req.body?.apiKey, 300).trim();
    const runLiveProbe = req.body?.runLiveProbe === true;

    try {
      const result = await executeProviderConnectionTest({
        providerId,
        model: model || undefined,
        baseUrl,
        suppliedKey,
        runLiveProbe,
        validatePublicOutboundUrl,
      });
      res.json(result);
    } catch (err) {
      if (err instanceof Error && err.message === 'Fournisseur IA inconnu.') {
        res.status(400).json({ error: 'Fournisseur IA inconnu.' });
        return;
      }
      res.json({
        ok: true,
        reachable: false,
        message: err instanceof Error ? `Test fournisseur échoué : ${err.message}` : 'Erreur de test fournisseur.',
      });
    }
  });

  // Importation de métadonnées & fichiers clés d'un dépôt GitHub public (lecture seule, aucune exécution)
  app.post('/api/builder-hub/import-github', requireOwnerAuth, aiRateLimiter, async (req: Request, res: Response) => {
    const repoUrl = sanitizeText(req.body?.repoUrl, 300).trim();
    let parsed: URL;
    try {
      parsed = new URL(repoUrl);
    } catch {
      res.status(400).json({ error: 'URL GitHub invalide (exemple : https://github.com/utilisateur/projet).' });
      return;
    }

    if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'github.com') {
      res.status(400).json({ error: 'Seules les URLs https://github.com/<proprietaire>/<depot> sont autorisées.' });
      return;
    }

    const segments = parsed.pathname.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '').split('/');
    if (segments.length < 2 || !/^[a-zA-Z0-9_.-]{1,100}$/.test(segments[0]) || !/^[a-zA-Z0-9_.-]{1,100}$/.test(segments[1])) {
      res.status(400).json({ error: 'Format de dépôt GitHub invalide. Utilisez https://github.com/proprietaire/depot.' });
      return;
    }

    const owner = segments[0];
    const repo = segments[1];
    const ghHeaders = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'ai-project-architect-studio',
    };

    try {
      const repoResp = await fetch(`https://api.github.com/repos/${owner}/${repo}`, {
        headers: ghHeaders,
        signal: AbortSignal.timeout(6000),
      });
      if (!repoResp.ok) {
        res.status(repoResp.status === 404 ? 404 : 502).json({
          error:
            repoResp.status === 404
              ? 'Dépôt GitHub introuvable ou privé (seuls les dépôts publics accessibles via l’API GitHub peuvent être inspectés ici).'
              : `Erreur API GitHub (HTTP ${repoResp.status}).`,
        });
        return;
      }

      const repoInfo = (await repoResp.json()) as {
        html_url: string;
        description?: string;
        default_branch?: string;
        private?: boolean;
        stargazers_count?: number;
      };

      const [langsResp, contentsResp] = await Promise.all([
        fetch(`https://api.github.com/repos/${owner}/${repo}/languages`, {
          headers: ghHeaders,
          signal: AbortSignal.timeout(5000),
        }),
        fetch(`https://api.github.com/repos/${owner}/${repo}/contents`, {
          headers: ghHeaders,
          signal: AbortSignal.timeout(5000),
        }),
      ]);

      const langsJson = langsResp.ok ? ((await langsResp.json()) as Record<string, number>) : {};
      const contentsJson = contentsResp.ok
        ? ((await contentsResp.json()) as Array<{ name: string; path: string; size: number; type: string; download_url?: string }>)
        : [];

      const manifestFiles = Array.isArray(contentsJson)
        ? contentsJson.slice(0, 40).map((c) => (c.type === 'dir' ? `${c.path}/` : c.path))
        : [];

      const inspectCandidates = ['package.json', 'README.md', '.env.example', 'tsconfig.json', 'docker-compose.yml', 'Dockerfile'];
      const inspectedFiles: Array<{ path: string; size: number; isBinary: boolean; contentPreview?: string }> = [];

      if (Array.isArray(contentsJson)) {
        for (const item of contentsJson.slice(0, 30)) {
          if (item.type !== 'file') continue;
          let contentPreview: string | undefined;
          if (inspectCandidates.includes(item.name) && item.download_url && item.download_url.startsWith('https://raw.githubusercontent.com/')) {
            const rawResp = await fetch(item.download_url, {
              headers: { 'User-Agent': 'ai-project-architect-studio' },
              signal: AbortSignal.timeout(4000),
            }).catch(() => null);
            if (rawResp && rawResp.ok) {
              contentPreview = (await rawResp.text()).slice(0, 18000);
            }
          }
          inspectedFiles.push({
            path: item.path,
            size: item.size || 0,
            isBinary: false,
            contentPreview,
          });
        }
      }

      const detectedStack = new Set<string>(Object.keys(langsJson).slice(0, 8));
      const pkgEntry = inspectedFiles.find((f) => f.path === 'package.json');
      if (pkgEntry?.contentPreview) {
        try {
          const pkg = JSON.parse(pkgEntry.contentPreview) as {
            dependencies?: Record<string, string>;
            devDependencies?: Record<string, string>;
          };
          const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
          if (deps.react) detectedStack.add('React');
          if (deps.next) detectedStack.add('Next.js');
          if (deps.vite) detectedStack.add('Vite');
          if (deps.tailwindcss || deps['@tailwindcss/vite']) detectedStack.add('Tailwind CSS');
          if (deps.express) detectedStack.add('Express');
          if (deps.firebase) detectedStack.add('Firebase');
        } catch {
          // package.json non valide
        }
      }

      res.json({
        ok: true,
        owner,
        repo,
        repoUrl: repoInfo.html_url || `https://github.com/${owner}/${repo}`,
        description: repoInfo.description || '',
        defaultBranch: repoInfo.default_branch || 'main',
        isPrivate: Boolean(repoInfo.private),
        stars: repoInfo.stargazers_count || 0,
        languages: Object.keys(langsJson),
        detectedStack: Array.from(detectedStack).slice(0, 20),
        manifestFiles,
        files: inspectedFiles,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur réseau GitHub';
      res.status(502).json({ error: `Impossible de lire le dépôt GitHub : ${msg}` });
    }
  });

  // ============================================================================
  // AI INTEGRATION CENTER — COFFRE CHIFFRÉ PERSISTANT FIRESTORE & VÉRIFICATIONS
  // ============================================================================
  app.get('/api/integration-center/vault-status', requireOwnerAuth, (_req: Request, res: Response) => {
    res.json({
      ok: true,
      ...getVaultStatusInfo(),
    });
  });

  app.post('/api/integration-center/vault/migrate', requireOwnerAuth, async (req: AuthenticatedRequest, res: Response) => {
    const ownerUid = req.ownerToken?.uid || '';
    const ownerIdToken = req.ownerIdToken || '';
    if (!ownerUid || !ownerIdToken) {
      res.json({
        ok: true,
        status: 'no_legacy',
        migratedCount: 0,
        message: 'Mode accès libre local actif : connectez votre compte Google pour migrer le coffre vers Firestore.',
      });
      return;
    }

    try {
      const backend = createFirestoreRestVaultBackend(ownerIdToken);
      const report = await migrateLegacyLocalVaultToFirestore({ ownerUid, backend });
      res.status(report.status === 'partial_error' ? 500 : 200).json({
        ok: report.status !== 'partial_error',
        ...report,
      });
    } catch (err) {
      const status = err instanceof VaultStorageError ? err.statusCode : 503;
      res.status(status).json({
        error:
          err instanceof Error
            ? err.message
            : 'Firestore inaccessible lors de la migration. L’ancien fichier local a été conservé intact.',
      });
    }
  });

  app.post('/api/integration-center/vault/status', requireOwnerAuth, async (req: AuthenticatedRequest, res: Response) => {
    const ownerUid = req.ownerToken?.uid || '';
    const ownerIdToken = req.ownerIdToken || '';
    const projectId = sanitizeText(req.body?.projectId, 128).trim();
    const serviceIds = Array.isArray(req.body?.serviceIds)
      ? req.body.serviceIds.filter((s: unknown): s is string => typeof s === 'string').slice(0, 25)
      : [];
    if (!projectId) {
      res.status(400).json({ error: 'Identifiant de projet requis.' });
      return;
    }

    if (!ownerUid || !ownerIdToken) {
      res.json({
        ok: true,
        vault: {
          ...getVaultStatusInfo(),
          vaultStorageEnabled: false,
          message:
            'Mode accès libre actif : la vérification/test des connecteurs fonctionne en session. Connectez Google (optionnel) pour stocker les clés chiffrées dans Firestore.',
        },
        metaByService: {},
      });
      return;
    }

    try {
      const backend = createFirestoreRestVaultBackend(ownerIdToken);
      const vaultInfo = getVaultStatusInfo();
      let migration;
      if (vaultInfo.legacyLocalVaultDetected && vaultInfo.vaultStorageEnabled) {
        migration = await migrateLegacyLocalVaultToFirestore({ ownerUid, backend });
      }
      const metaByService = await getProjectVaultMeta({
        ownerUid,
        projectId,
        serviceIds,
        backend,
      });
      res.json({
        ok: true,
        vault: getVaultStatusInfo(),
        metaByService,
        migration,
      });
    } catch (err) {
      const status = err instanceof VaultStorageError ? err.statusCode : 503;
      res.status(status).json({
        error:
          err instanceof Error
            ? err.message
            : 'Firestore inaccessible : impossible de vérifier le coffre chiffré.',
      });
    }
  });

  app.post('/api/integration-center/vault/save', requireOwnerAuth, async (req: AuthenticatedRequest, res: Response) => {
    const ownerUid = req.ownerToken?.uid || '';
    const ownerIdToken = req.ownerIdToken || '';
    const projectId = sanitizeText(req.body?.projectId, 128).trim();
    const serviceId = sanitizeText(req.body?.serviceId, 60).trim();
    const rawSecrets = req.body?.secrets;

    if (!projectId || !serviceId || !rawSecrets || typeof rawSecrets !== 'object') {
      res.status(400).json({ error: 'Paramètres invalides pour le stockage sécurisé.' });
      return;
    }

    if (!ownerUid || !ownerIdToken) {
      res.status(412).json({
        error:
          'Vous utilisez le mode accès libre sans connexion Google : connectez un compte Google dans Paramètres pour activer la persistance chiffrée Firestore.',
      });
      return;
    }

    const vaultStatus = getVaultStatusInfo();
    if (!vaultStatus.vaultStorageEnabled) {
      res.status(412).json({
        error: vaultStatus.message,
        vaultStorageEnabled: false,
      });
      return;
    }

    const cleanSecrets: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawSecrets as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim().length > 0) {
        cleanSecrets[sanitizeText(k, 80)] = sanitizeText(v, 16000);
      }
    }

    try {
      const backend = createFirestoreRestVaultBackend(ownerIdToken);
      const storedMeta = await storeEncryptedSecrets({
        ownerUid,
        projectId,
        serviceId,
        secrets: cleanSecrets,
        backend,
      });
      res.json({
        ok: true,
        serviceId,
        storedMeta,
        message: 'Secrets chiffrés AES-256-GCM enregistrés de manière persistante dans Firestore.',
      });
    } catch (err) {
      const status = err instanceof VaultStorageError ? err.statusCode : 503;
      res.status(status).json({
        error:
          err instanceof Error
            ? err.message
            : 'Erreur lors de la sauvegarde chiffrée dans Firestore. Vos secrets restent uniquement en mémoire temporaire de session.',
      });
    }
  });

  app.post('/api/integration-center/vault/revoke', requireOwnerAuth, async (req: AuthenticatedRequest, res: Response) => {
    const ownerUid = req.ownerToken?.uid || '';
    const ownerIdToken = req.ownerIdToken || '';
    const projectId = sanitizeText(req.body?.projectId, 128).trim();
    const serviceId = sanitizeText(req.body?.serviceId, 60).trim();
    const fieldKeys = Array.isArray(req.body?.fieldKeys)
      ? req.body.fieldKeys.filter((k: unknown): k is string => typeof k === 'string').slice(0, 20)
      : undefined;

    if (!projectId || !serviceId) {
      res.status(400).json({ error: 'Identifiant de projet et de service requis.' });
      return;
    }

    if (!ownerUid || !ownerIdToken) {
      res.json({
        ok: true,
        revokedCount: 0,
        meta: {},
        message: 'Session locale réinitialisée (aucun secret Firestore à révoquer sans compte Google).',
      });
      return;
    }

    try {
      const backend = createFirestoreRestVaultBackend(ownerIdToken);
      const { revokedCount } = await revokeVaultSecrets({
        ownerUid,
        projectId,
        serviceId,
        fieldKeys,
        backend,
      });
      const metaByService = await getProjectVaultMeta({
        ownerUid,
        projectId,
        serviceIds: [serviceId],
        backend,
      });
      res.json({
        ok: true,
        revokedCount,
        meta: metaByService[serviceId] || {},
        message:
          revokedCount > 0
            ? `${revokedCount} secret(s) révoqué(s) de Firestore.`
            : 'Aucun secret stocké à révoquer pour ce service.',
      });
    } catch (err) {
      const status = err instanceof VaultStorageError ? err.statusCode : 503;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Erreur lors de la révocation dans Firestore.',
      });
    }
  });

  app.post('/api/integration-center/verify', requireOwnerAuth, aiRateLimiter, async (req: AuthenticatedRequest, res: Response) => {
    const ownerUid = req.ownerToken?.uid || '';
    const ownerIdToken = req.ownerIdToken || '';
    const projectId = sanitizeText(req.body?.projectId, 128).trim();
    const serviceId = sanitizeText(req.body?.serviceId, 60).trim();
    const nonSecretValues = (req.body?.nonSecretValues && typeof req.body.nonSecretValues === 'object'
      ? req.body.nonSecretValues
      : {}) as Record<string, string>;
    const sessionSecrets = (req.body?.sessionSecrets && typeof req.body.sessionSecrets === 'object'
      ? req.body.sessionSecrets
      : {}) as Record<string, string>;

    const backend = ownerIdToken ? createFirestoreRestVaultBackend(ownerIdToken) : null;

    const resolveField = async (key: string, isSecret = false): Promise<string> => {
      if (isSecret) {
        const direct = typeof sessionSecrets[key] === 'string' ? sessionSecrets[key].trim() : '';
        if (direct) return direct;
        if (ownerUid && projectId && backend) {
          return (
            (await readDecryptedSecret({
              ownerUid,
              projectId,
              serviceId,
              fieldKey: key,
              backend,
            })) || ''
          );
        }
        return '';
      }
      return typeof nonSecretValues[key] === 'string' ? nonSecretValues[key].trim() : '';
    };

    try {
      if (serviceId === 'supabase') {
        const projectUrl = await resolveField('projectUrl');
        const publishableKey = await resolveField('publishableKey');
        if (!projectUrl || !publishableKey) {
          res.json({
            ok: true,
            status: 'informations_fournies',
            verified: false,
            message: 'Project URL et Publishable Key sont requis pour tester la connexion Supabase.',
          });
          return;
        }
        const validation = await validatePublicOutboundUrl(projectUrl);
        if (!validation.allowed || validation.url.protocol !== 'https:') {
          res.json({
            ok: true,
            status: 'connexion_echouee',
            verified: false,
            message: !validation.allowed ? validation.reason : 'URL Supabase HTTPS invalide.',
          });
          return;
        }
        const endpoint = new URL('/rest/v1/', validation.url.origin);
        const resp = await fetch(endpoint.toString(), {
          method: 'GET',
          headers: {
            apikey: publishableKey,
            Authorization: `Bearer ${publishableKey}`,
          },
          redirect: 'manual',
          signal: AbortSignal.timeout(6000),
        });
        if (resp.ok) {
          res.json({
            ok: true,
            status: 'connexion_testee',
            verified: true,
            httpStatus: resp.status,
            message: `API Supabase joignable et clé publique acceptée (GET /rest/v1/ -> HTTP ${resp.status}).`,
          });
          return;
        }
        res.json({
          ok: true,
          status: 'connexion_echouee',
          verified: false,
          httpStatus: resp.status,
          message: `Supabase a répondu HTTP ${resp.status}. Vérifiez Project URL et Publishable Key.`,
        });
        return;
      }

      if (serviceId === 'vercel') {
        const apiToken = await resolveField('apiToken', true);
        const vercelProjectId = await resolveField('projectId');
        if (!apiToken) {
          res.json({
            ok: true,
            status: 'informations_fournies',
            verified: false,
            message: 'Vercel Personal Access Token requis pour exécuter le test API.',
          });
          return;
        }
        const userResp = await fetch('https://api.vercel.com/v2/user', {
          headers: { Authorization: `Bearer ${apiToken}` },
          signal: AbortSignal.timeout(6000),
        });
        if (!userResp.ok) {
          res.json({
            ok: true,
            status: 'connexion_echouee',
            verified: false,
            httpStatus: userResp.status,
            message: `Jeton Vercel refusé (HTTP ${userResp.status}).`,
          });
          return;
        }
        if (vercelProjectId) {
          const projResp = await fetch(
            `https://api.vercel.com/v9/projects/${encodeURIComponent(vercelProjectId)}`,
            {
              headers: { Authorization: `Bearer ${apiToken}` },
              signal: AbortSignal.timeout(6000),
            }
          );
          if (!projResp.ok) {
            res.json({
              ok: true,
              status: 'connexion_echouee',
              verified: false,
              httpStatus: projResp.status,
              message: `Compte Vercel valide mais projet « ${vercelProjectId} » introuvable ou inaccessible (HTTP ${projResp.status}).`,
            });
            return;
          }
        }
        res.json({
          ok: true,
          status: 'connexion_testee',
          verified: true,
          message: vercelProjectId
            ? `Token Vercel valide et projet « ${vercelProjectId} » vérifié en lecture seule.`
            : 'Token Vercel authentifié avec succès.',
        });
        return;
      }

      if (serviceId === 'render') {
        const apiKey = await resolveField('apiKey', true);
        const renderServiceId = await resolveField('serviceId');
        if (!apiKey) {
          res.json({
            ok: true,
            status: 'informations_fournies',
            verified: false,
            message: 'Render API Key requise pour interroger l’API Render.',
          });
          return;
        }
        const url = renderServiceId
          ? `https://api.render.com/v1/services/${encodeURIComponent(renderServiceId)}`
          : 'https://api.render.com/v1/owners?limit=1';
        const resp = await fetch(url, {
          headers: {
            Authorization: `Bearer ${apiKey}`,
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(6000),
        });
        if (resp.ok) {
          res.json({
            ok: true,
            status: 'connexion_testee',
            verified: true,
            httpStatus: resp.status,
            message: renderServiceId
              ? `Service Render « ${renderServiceId} » vérifié avec succès (HTTP ${resp.status}).`
              : `Clé API Render authentifiée (HTTP ${resp.status}).`,
          });
          return;
        }
        res.json({
          ok: true,
          status: 'connexion_echouee',
          verified: false,
          httpStatus: resp.status,
          message: `API Render a répondu HTTP ${resp.status}. Vérifiez API Key et Service ID.`,
        });
        return;
      }

      if (serviceId === 'github') {
        const repoUrl = await resolveField('repoUrl');
        const accessToken = await resolveField('accessToken', true);
        let parsed: URL;
        try {
          parsed = new URL(repoUrl);
        } catch {
          res.json({
            ok: true,
            status: 'informations_fournies',
            verified: false,
            message: 'URL de dépôt GitHub invalide.',
          });
          return;
        }
        if (parsed.hostname.toLowerCase() !== 'github.com') {
          res.json({
            ok: true,
            status: 'connexion_echouee',
            verified: false,
            message: 'L’URL doit pointer vers https://github.com/<owner>/<repo>.',
          });
          return;
        }
        const segs = parsed.pathname.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '').split('/');
        if (segs.length < 2) {
          res.json({
            ok: true,
            status: 'informations_fournies',
            verified: false,
            message: 'URL GitHub incomplète (propriétaire/dépôt requis).',
          });
          return;
        }
        const headers: Record<string, string> = {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'ai-project-architect-studio',
        };
        if (accessToken) {
          headers.Authorization = `Bearer ${accessToken}`;
        }
        const resp = await fetch(`https://api.github.com/repos/${encodeURIComponent(segs[0])}/${encodeURIComponent(segs[1])}`, {
          headers,
          signal: AbortSignal.timeout(6000),
        });
        if (resp.ok) {
          res.json({
            ok: true,
            status: 'connexion_testee',
            verified: true,
            httpStatus: resp.status,
            message: `Dépôt GitHub ${segs[0]}/${segs[1]} accessible (HTTP ${resp.status}).`,
          });
          return;
        }
        res.json({
          ok: true,
          status: 'connexion_echouee',
          verified: false,
          httpStatus: resp.status,
          message:
            resp.status === 404
              ? 'Dépôt introuvable ou privé sans jeton GITHUB_TOKEN valide.'
              : `API GitHub a renvoyé HTTP ${resp.status}.`,
        });
        return;
      }

      if (serviceId === 'cloudinary') {
        const cloudName = await resolveField('cloudName');
        const apiKey = await resolveField('apiKey');
        const apiSecret = await resolveField('apiSecret', true);
        if (!cloudName || !apiKey || !apiSecret) {
          res.json({
            ok: true,
            status: 'informations_fournies',
            verified: false,
            message: 'Cloud Name, API Key et API Secret sont requis pour le ping Cloudinary.',
          });
          return;
        }
        const authBasic = Buffer.from(`${apiKey}:${apiSecret}`).toString('base64');
        const resp = await fetch(
          `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/ping`,
          {
            method: 'GET',
            headers: { Authorization: `Basic ${authBasic}` },
            signal: AbortSignal.timeout(6000),
          }
        );
        if (resp.ok) {
          res.json({
            ok: true,
            status: 'connexion_testee',
            verified: true,
            httpStatus: resp.status,
            message: `Espace Cloudinary « ${cloudName} » vérifié via /ping (HTTP ${resp.status}).`,
          });
          return;
        }
        res.json({
          ok: true,
          status: 'connexion_echouee',
          verified: false,
          httpStatus: resp.status,
          message: `Échec du ping Cloudinary (HTTP ${resp.status}). Vérifiez Cloud Name, API Key et API Secret.`,
        });
        return;
      }

      if (serviceId === 'stripe') {
        const secretKey = await resolveField('secretKey', true);
        if (!secretKey) {
          res.json({
            ok: true,
            status: 'informations_fournies',
            verified: false,
            message: 'Secret Key Stripe requise pour tester l’API en lecture seule.',
          });
          return;
        }
        const resp = await fetch('https://api.stripe.com/v1/balance', {
          headers: { Authorization: `Bearer ${secretKey}` },
          signal: AbortSignal.timeout(6000),
        });
        if (resp.ok) {
          res.json({
            ok: true,
            status: 'connexion_testee',
            verified: true,
            httpStatus: resp.status,
            message: `Clé Stripe authentifiée en lecture seule (/v1/balance -> HTTP ${resp.status}).`,
          });
          return;
        }
        res.json({
          ok: true,
          status: 'connexion_echouee',
          verified: false,
          httpStatus: resp.status,
          message: `Clé Stripe refusée (HTTP ${resp.status}).`,
        });
        return;
      }

      if (serviceId === 'make') {
        const webhookUrl = await resolveField('webhookUrl', true);
        const apiToken = await resolveField('apiToken', true);
        const zone = (await resolveField('zone')) || 'eu2.make.com';
        if (!apiToken) {
          res.json({
            ok: true,
            status: 'non_verifiable_automatiquement',
            verified: false,
            message: webhookUrl
              ? 'Format du webhook Make validé. Aucun appel POST envoyé afin de ne pas déclencher votre scénario ; ajoutez un Make API Token pour un test lecture seule ou testez depuis votre scénario Make.'
              : 'Renseignez l’URL webhook Make (ou un API Token pour lecture seule).',
          });
          return;
        }
        const allowedZones = ['eu1.make.com', 'eu2.make.com', 'us1.make.com', 'us2.make.com'];
        const safeZone = allowedZones.includes(zone) ? zone : 'eu2.make.com';
        const resp = await fetch(`https://${safeZone}/api/v2/users/me`, {
          headers: { Authorization: `Token ${apiToken}` },
          signal: AbortSignal.timeout(6000),
        });
        if (resp.ok) {
          res.json({
            ok: true,
            status: 'connexion_testee',
            verified: true,
            httpStatus: resp.status,
            message: `API Make (${safeZone}) authentifiée en lecture seule sans déclencher de scénario.`,
          });
          return;
        }
        res.json({
          ok: true,
          status: 'connexion_echouee',
          verified: false,
          httpStatus: resp.status,
          message: `API Make (${safeZone}) a répondu HTTP ${resp.status}.`,
        });
        return;
      }

      if (serviceId === 'firebase') {
        const apiKey = await resolveField('apiKey');
        const projectIdField = await resolveField('projectId');
        if (!apiKey || !projectIdField) {
          res.json({
            ok: true,
            status: 'informations_fournies',
            verified: false,
            message: 'Project ID et Web API Key Firebase requis.',
          });
          return;
        }
        const resp = await fetch(
          `https://identitytoolkit.googleapis.com/v1/recaptchaParams?key=${encodeURIComponent(apiKey)}`,
          { signal: AbortSignal.timeout(6000) }
        );
        if (resp.ok) {
          res.json({
            ok: true,
            status: 'connexion_testee',
            verified: true,
            httpStatus: resp.status,
            message: `Clé Web Firebase active vérifiée en lecture seule (HTTP ${resp.status}). Vérifiez toutefois les règles Firestore manuellement.`,
          });
          return;
        }
        res.json({
          ok: true,
          status: 'connexion_echouee',
          verified: false,
          httpStatus: resp.status,
          message: `Vérification Firebase Web API Key refusée (HTTP ${resp.status}).`,
        });
        return;
      }

      res.json({
        ok: true,
        status: 'non_verifiable_automatiquement',
        verified: false,
        message:
          'Ce fournisseur ne propose pas de sonde lecture seule sans effet de bord : le format des variables est vérifié et prêt pour l’export.',
      });
    } catch (err) {
      res.json({
        ok: true,
        status: 'connexion_echouee',
        verified: false,
        message: err instanceof Error ? `Erreur réseau lors de la vérification : ${err.message}` : 'Échec du test réseau.',
      });
    }
  });

  app.post('/api/integration-center/export-private', requireOwnerAuth, async (req: AuthenticatedRequest, res: Response) => {
    const ownerUid = req.ownerToken?.uid || '';
    const ownerIdToken = req.ownerIdToken || '';
    const projectId = sanitizeText(req.body?.projectId, 128).trim();
    const explicitConfirmation = req.body?.explicitConfirmation === true;
    const requestedEntries = Array.isArray(req.body?.entries) ? req.body.entries : [];

    if (!explicitConfirmation) {
      res.status(400).json({
        error: 'Confirmation explicite du propriétaire requise pour inclure des secrets dans un export .env privé.',
      });
      return;
    }

    const vaultStatus = getVaultStatusInfo();
    if (!vaultStatus.vaultStorageEnabled) {
      res.status(412).json({
        error: 'Le coffre serveur chiffré n’est pas actif (INTEGRATION_VAULT_KEY absente). Utilisez le mode sans secrets ou exportez avec les secrets saisis en session uniquement.',
      });
      return;
    }

    if (!ownerUid || !ownerIdToken || !projectId) {
      res.status(400).json({ error: 'Contexte propriétaire ou identifiant de projet manquant.' });
      return;
    }

    try {
      const backend = createFirestoreRestVaultBackend(ownerIdToken);
      const lines: string[] = [
        '# ============================================================================',
        '# EXPORT PRIVÉ AVEC SECRETS — CONFIDENTIEL — NE JAMAIS COMMITER SUR GIT',
        `# Généré le ${new Date().toISOString()}`,
        '# ============================================================================',
        '',
      ];

      for (const raw of requestedEntries) {
        const entry = raw as {
          serviceId?: string;
          fieldKey?: string;
          envVarName?: string;
          isSecret?: boolean;
          nonSecretValue?: string;
        };
        if (!entry.envVarName || !/^[A-Z][A-Z0-9_]*$/.test(entry.envVarName)) continue;

        let value = '';
        if (entry.isSecret && entry.serviceId && entry.fieldKey) {
          value =
            (await readDecryptedSecret({
              ownerUid,
              projectId,
              serviceId: entry.serviceId,
              fieldKey: entry.fieldKey,
              backend,
            })) || '';
        } else if (typeof entry.nonSecretValue === 'string') {
          value = entry.nonSecretValue;
        }

        const escaped = value.replace(/\r?\n/g, '\\n').replace(/"/g, '\\"');
        lines.push(`${entry.envVarName}="${escaped}"`);
      }

      res.json({
        ok: true,
        envContent: lines.join('\n') + '\n',
      });
    } catch (err) {
      const status = err instanceof VaultStorageError ? err.statusCode : 503;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Erreur lors du déchiffrement pour export privé.',
      });
    }
  });

  // ============================================================================
  // AI DEPLOYMENT CENTER — SONDE HTTP POST-DÉPLOIEMENT SÉCURISÉE
  // ============================================================================
  app.post('/api/deployment-center/check-url', requireOwnerAuth, aiRateLimiter, async (req: Request, res: Response) => {
    const rawUrl = sanitizeText(req.body?.url, 400).trim();
    if (!rawUrl) {
      res.status(400).json({ error: 'Veuillez indiquer l’URL HTTPS publique déployée.' });
      return;
    }

    const validation = await validatePublicOutboundUrl(rawUrl);
    if (!validation.allowed) {
      res.json({
        ok: true,
        reachable: false,
        message: validation.reason,
      });
      return;
    }

    const started = Date.now();
    try {
      const resp = await fetch(validation.url.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(7000),
      });
      const latencyMs = Date.now() - started;

      let healthChecked = false;
      let healthOk = false;
      try {
        const healthUrl = new URL('/api/health', validation.url.origin);
        const healthResp = await fetch(healthUrl.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(4000),
        });
        healthChecked = true;
        healthOk = healthResp.ok;
      } catch {
        healthChecked = false;
      }

      const okHttp = resp.status >= 200 && resp.status < 400;
      const securityHeaders = {
        https: validation.url.protocol === 'https:',
        xContentTypeOptions: Boolean(resp.headers.get('x-content-type-options')),
        strictTransportSecurity: Boolean(resp.headers.get('strict-transport-security')),
      };

      res.json({
        ok: true,
        reachable: okHttp,
        httpStatus: resp.status,
        latencyMs,
        healthChecked,
        healthOk,
        securityHeaders,
        message: okHttp
          ? `URL accessible (HTTP ${resp.status} en ${latencyMs} ms)${healthChecked ? (healthOk ? ' · /api/health OK' : ' · /api/health indisponible (normal si site statique)') : ''}.`
          : `L’URL a répondu HTTP ${resp.status}. Vérifiez les logs de votre plateforme de déploiement.`,
      });
    } catch (err) {
      res.json({
        ok: true,
        reachable: false,
        message: err instanceof Error ? `Sonde échouée : ${err.message}` : 'Serveur déployé injoignable.',
      });
    }
  });

  // ============================================================================
  // AI PROJECT AUDITOR & REPAIR — ENDPOINTS SÉCURISÉS
  // ============================================================================
  registerAuditorRoutes(app, {
    requireOwnerAuth,
    aiRateLimiter,
    validatePublicOutboundUrl,
  });

  // ============================================================================
  // CENTRE PUBLICITÉ ET CROISSANCE — AUDIT URL & STRATÉGIE MULTI-CANAUX
  // ============================================================================
  registerGrowthRoutes(app, {
    requireOwnerAuth,
    aiRateLimiter,
    validatePublicOutboundUrl,
  });

  // ============================================================================
  // UNIVERSAL PAYMENT ENGINE — ENDPOINTS SÉCURISÉS (SANDBOX & ÉLIGIBILITÉ)
  // ============================================================================
  registerPaymentRoutes(app, {
    requireOwnerAuth,
    aiRateLimiter,
  });

  // Toute route API inconnue retourne 404 JSON (jamais index.html)
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Point de terminaison API introuvable.' });
  });

  // Error handler for invalid JSON payloads
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    res.status(400).json({ error: err.message || 'Requête invalide' });
  });

  // Middleware Vite (développement) ou fichiers statiques compilés (production Render / Node.js)
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    const indexHtmlPath = path.join(distPath, 'index.html');
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          if (
            filePath.endsWith('index.html') ||
            filePath.endsWith('sw.js') ||
            filePath.endsWith('registerSW.js') ||
            filePath.endsWith('manifest.webmanifest')
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get('*', (_req: Request, res: Response) => {
      if (!fs.existsSync(indexHtmlPath)) {
        res.status(503).send('Build frontend introuvable. Exécutez npm run build avant de démarrer en production.');
        return;
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(indexHtmlPath);
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`AI Project Architect Studio server listening on port ${PORT}`);
  });

  const gracefulShutdown = (signal: string) => {
    console.log(`Received ${signal}, closing HTTP server gracefully...`);
    clearInterval(bucketCleanupTimer);
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
}

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
