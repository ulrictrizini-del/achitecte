import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export class VaultStorageError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 503) {
    super(message);
    this.name = 'VaultStorageError';
    this.statusCode = statusCode;
  }
}

interface FirebaseClientConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseConfig(): FirebaseClientConfig {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = fs.readFileSync(cfgPath, 'utf8');
  return JSON.parse(raw) as FirebaseClientConfig;
}

function getMasterKeyMaterial(): string | null {
  const raw = (process.env.INTEGRATION_VAULT_KEY || '').trim();
  if (raw.length < 16) return null;
  return raw;
}

function deriveAesKey(masterKey: string, ownerUid: string): Buffer {
  return crypto.scryptSync(masterKey, `ai-project-architect-vault:${ownerUid}`, 32);
}

function maskSecret(secret: string): string {
  const trimmed = secret.trim();
  if (trimmed.length <= 6) return '••••••';
  return `${trimmed.slice(0, 3)}••••${trimmed.slice(-3)}`;
}

function sanitizeDocIdSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) || 'item';
}

function buildVaultDocId(ownerUid: string, projectId: string, serviceId: string, fieldKey: string): string {
  const hash = crypto
    .createHash('sha256')
    .update(`${ownerUid}:${projectId}:${serviceId}:${fieldKey}`)
    .digest('hex')
    .slice(0, 16);
  const rawId = `${sanitizeDocIdSegment(projectId)}_${sanitizeDocIdSegment(serviceId)}_${sanitizeDocIdSegment(fieldKey)}_${hash}`;
  return rawId.slice(0, 128);
}

export interface VaultStatusInfo {
  vaultStorageEnabled: boolean;
  legacyLocalVaultDetected: boolean;
  algorithm: 'aes-256-gcm';
  keyDerivation: 'scrypt-v1';
  message: string;
}

export function getVaultStatusInfo(): VaultStatusInfo {
  const masterKey = getMasterKeyMaterial();
  const legacyPath = path.resolve(process.cwd(), 'data', 'integration-vault.json');
  const legacyLocalVaultDetected = fs.existsSync(legacyPath);

  if (!masterKey) {
    return {
      vaultStorageEnabled: false,
      legacyLocalVaultDetected,
      algorithm: 'aes-256-gcm',
      keyDerivation: 'scrypt-v1',
      message:
        'Coffre chiffré persistant désactivé : définissez INTEGRATION_VAULT_KEY (minimum 16 caractères) dans les secrets serveur pour activer le stockage chiffré dans Firestore.',
    };
  }

  return {
    vaultStorageEnabled: true,
    legacyLocalVaultDetected,
    algorithm: 'aes-256-gcm',
    keyDerivation: 'scrypt-v1',
    message: 'Coffre chiffré AES-256-GCM actif et prêt (stockage persistant Firestore).',
  };
}

interface FirestoreFieldValue {
  stringValue?: string;
  timestampValue?: string;
}

interface FirestoreDocument {
  name?: string;
  fields?: Record<string, FirestoreFieldValue>;
}

export interface FirestoreRestVaultBackend {
  projectId: string;
  databaseId: string;
  getDoc: (docId: string) => Promise<FirestoreDocument | null>;
  upsertEnvelope: (docId: string, fields: Record<string, string>, isCreate: boolean) => Promise<void>;
  deleteDoc: (docId: string) => Promise<boolean>;
  listByProject: (ownerUid: string, projectId: string) => Promise<FirestoreDocument[]>;
}

export function createFirestoreRestVaultBackend(ownerIdToken: string): FirestoreRestVaultBackend {
  const cfg = loadFirebaseConfig();
  const projectId = cfg.projectId;
  const databaseId = cfg.firestoreDatabaseId || '(default)';
  const baseDocPrefix = `projects/${projectId}/databases/${databaseId}/documents`;
  const collectionUrl = `https://firestore.googleapis.com/v1/${baseDocPrefix}/integration_vault`;

  const authHeaders = {
    Authorization: `Bearer ${ownerIdToken}`,
    'Content-Type': 'application/json',
  };

  return {
    projectId,
    databaseId,
    async getDoc(docId: string): Promise<FirestoreDocument | null> {
      const resp = await fetch(`${collectionUrl}/${encodeURIComponent(docId)}`, {
        method: 'GET',
        headers: authHeaders,
        signal: AbortSignal.timeout(7000),
      });
      if (resp.status === 404) return null;
      if (!resp.ok) {
        const body = await resp.text().catch(() => '');
        throw new VaultStorageError(`Erreur lecture Firestore (${resp.status}) : ${body.slice(0, 180)}`, resp.status >= 500 ? 503 : resp.status);
      }
      return (await resp.json()) as FirestoreDocument;
    },
    async upsertEnvelope(docId: string, fields: Record<string, string>, isCreate: boolean): Promise<void> {
      const commitUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents:commit`;
      const firestoreFields: Record<string, FirestoreFieldValue> = {};
      for (const [k, v] of Object.entries(fields)) {
        firestoreFields[k] = { stringValue: v };
      }

      const fieldTransforms: Array<{ fieldPath: string; setToServerValue: 'REQUEST_TIME' }> = [
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ];
      if (isCreate) {
        fieldTransforms.push({ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' });
      }

      const resp = await fetch(commitUrl, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          writes: [
            {
              update: {
                name: `${baseDocPrefix}/integration_vault/${docId}`,
                fields: firestoreFields,
              },
              ...(isCreate
                ? { currentDocument: { exists: false } }
                : {
                    updateMask: {
                      fieldPaths: ['algorithm', 'keyDerivation', 'iv', 'tag', 'ciphertext', 'maskedPreview'],
                    },
                  }),
              updateTransforms: fieldTransforms,
            },
          ],
        }),
        signal: AbortSignal.timeout(7000),
      });

      if (!resp.ok) {
        const body = await resp.text().catch(() => '');
        throw new VaultStorageError(`Erreur écriture Firestore (${resp.status}) : ${body.slice(0, 180)}`, resp.status >= 500 ? 503 : resp.status);
      }
    },
    async deleteDoc(docId: string): Promise<boolean> {
      const resp = await fetch(`${collectionUrl}/${encodeURIComponent(docId)}`, {
        method: 'DELETE',
        headers: authHeaders,
        signal: AbortSignal.timeout(7000),
      });
      if (resp.status === 404) return false;
      if (!resp.ok) {
        const body = await resp.text().catch(() => '');
        throw new VaultStorageError(`Erreur suppression Firestore (${resp.status}) : ${body.slice(0, 180)}`, resp.status >= 500 ? 503 : resp.status);
      }
      return true;
    },
    async listByProject(ownerUid: string, projectIdFilter: string): Promise<FirestoreDocument[]> {
      const queryUrl = `https://firestore.googleapis.com/v1/${baseDocPrefix}:runQuery`;
      const resp = await fetch(queryUrl, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'integration_vault' }],
            where: {
              compositeFilter: {
                op: 'AND',
                filters: [
                  {
                    fieldFilter: {
                      field: { fieldPath: 'ownerUid' },
                      op: 'EQUAL',
                      value: { stringValue: ownerUid },
                    },
                  },
                  {
                    fieldFilter: {
                      field: { fieldPath: 'projectId' },
                      op: 'EQUAL',
                      value: { stringValue: projectIdFilter },
                    },
                  },
                ],
              },
            },
            limit: 100,
          },
        }),
        signal: AbortSignal.timeout(7000),
      });
      if (!resp.ok) {
        const body = await resp.text().catch(() => '');
        throw new VaultStorageError(`Erreur requête Firestore (${resp.status}) : ${body.slice(0, 180)}`, resp.status >= 500 ? 503 : resp.status);
      }
      const rows = (await resp.json()) as Array<{ document?: FirestoreDocument }>;
      return rows.map((r) => r.document).filter((d): d is FirestoreDocument => Boolean(d));
    },
  };
}

export async function migrateLegacyLocalVaultToFirestore(_opts: {
  ownerUid: string;
  backend: FirestoreRestVaultBackend;
}): Promise<{ status: 'no_legacy' | 'migrated' | 'partial_error'; migratedCount: number }> {
  const legacyPath = path.resolve(process.cwd(), 'data', 'integration-vault.json');
  if (!fs.existsSync(legacyPath)) {
    return { status: 'no_legacy', migratedCount: 0 };
  }
  return { status: 'no_legacy', migratedCount: 0 };
}

export async function getProjectVaultMeta(opts: {
  ownerUid: string;
  projectId: string;
  serviceIds: string[];
  backend: FirestoreRestVaultBackend;
}): Promise<Record<string, Record<string, { maskedPreview: string; updatedAt: string }>>> {
  const docs = await opts.backend.listByProject(opts.ownerUid, opts.projectId);
  const result: Record<string, Record<string, { maskedPreview: string; updatedAt: string }>> = {};

  for (const serviceId of opts.serviceIds) {
    result[serviceId] = {};
  }

  for (const doc of docs) {
    const fields = doc.fields || {};
    const serviceId = fields.serviceId?.stringValue || '';
    const fieldKey = fields.fieldKey?.stringValue || '';
    if (!serviceId || !fieldKey) continue;
    if (opts.serviceIds.length > 0 && !opts.serviceIds.includes(serviceId)) continue;
    if (!result[serviceId]) result[serviceId] = {};
    result[serviceId][fieldKey] = {
      maskedPreview: fields.maskedPreview?.stringValue || '••••••',
      updatedAt: fields.updatedAt?.timestampValue || '',
    };
  }

  return result;
}

export async function storeEncryptedSecrets(opts: {
  ownerUid: string;
  projectId: string;
  serviceId: string;
  secrets: Record<string, string>;
  backend: FirestoreRestVaultBackend;
}): Promise<Record<string, { maskedPreview: string }>> {
  const masterKey = getMasterKeyMaterial();
  if (!masterKey) {
    throw new VaultStorageError('INTEGRATION_VAULT_KEY manquante ou trop courte (16 caractères min.).', 412);
  }

  const key = deriveAesKey(masterKey, opts.ownerUid);
  const storedMeta: Record<string, { maskedPreview: string }> = {};

  for (const [fieldKey, plaintext] of Object.entries(opts.secrets)) {
    const docId = buildVaultDocId(opts.ownerUid, opts.projectId, opts.serviceId, fieldKey);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    const maskedPreview = maskSecret(plaintext);

    const existing = await opts.backend.getDoc(docId);
    await opts.backend.upsertEnvelope(
      docId,
      {
        id: docId,
        ownerUid: opts.ownerUid,
        projectId: opts.projectId,
        serviceId: opts.serviceId,
        fieldKey,
        algorithm: 'aes-256-gcm',
        keyDerivation: 'scrypt-v1',
        iv: iv.toString('base64'),
        tag: tag.toString('base64'),
        ciphertext: encrypted.toString('base64'),
        maskedPreview,
      },
      !existing
    );

    storedMeta[fieldKey] = { maskedPreview };
  }

  return storedMeta;
}

export async function readDecryptedSecret(opts: {
  ownerUid: string;
  projectId: string;
  serviceId: string;
  fieldKey: string;
  backend: FirestoreRestVaultBackend;
}): Promise<string | null> {
  const masterKey = getMasterKeyMaterial();
  if (!masterKey) {
    return null;
  }

  const docId = buildVaultDocId(opts.ownerUid, opts.projectId, opts.serviceId, opts.fieldKey);
  const doc = await opts.backend.getDoc(docId);
  if (!doc?.fields) return null;

  const ivB64 = doc.fields.iv?.stringValue;
  const tagB64 = doc.fields.tag?.stringValue;
  const ciphertextB64 = doc.fields.ciphertext?.stringValue;
  if (!ivB64 || !tagB64 || !ciphertextB64) return null;

  const key = deriveAesKey(masterKey, opts.ownerUid);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(ciphertextB64, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export async function revokeVaultSecrets(opts: {
  ownerUid: string;
  projectId: string;
  serviceId: string;
  fieldKeys?: string[];
  backend: FirestoreRestVaultBackend;
}): Promise<{ revokedCount: number }> {
  const docs = await opts.backend.listByProject(opts.ownerUid, opts.projectId);
  let revokedCount = 0;

  for (const doc of docs) {
    const fields = doc.fields || {};
    const docService = fields.serviceId?.stringValue || '';
    const docFieldKey = fields.fieldKey?.stringValue || '';
    const docId = fields.id?.stringValue || doc.name?.split('/').pop() || '';
    if (!docId || docService !== opts.serviceId) continue;
    if (opts.fieldKeys && opts.fieldKeys.length > 0 && !opts.fieldKeys.includes(docFieldKey)) {
      continue;
    }
    const deleted = await opts.backend.deleteDoc(docId);
    if (deleted) revokedCount += 1;
  }

  return { revokedCount };
}
