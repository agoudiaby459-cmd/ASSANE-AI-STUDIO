/**
 * ASSANE AI — Server-Side Integration Secrets Store & Direct Deployers
 * (GitHub REST / Git Data API + Cloudflare Pages Direct Upload API)
 *
 * Security:
 *  - Server-side `process.env` ALWAYS takes priority over user-supplied credentials.
 *  - User-supplied tokens are encrypted at rest with AES-256-GCM (0o600 permissions).
 *  - Raw secret values are NEVER returned to the browser; status endpoints return masked hints only.
 *  - Export filters out .env, private keys, node_modules, .git, and temporary runner artifacts.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { blake3 } from '@noble/hashes/blake3.js';
import { redactSecrets, safePath } from './runner.ts';

const execFileAsync = promisify(execFile);

const INTEGRATIONS_DIR = path.resolve('/tmp', 'assane-integrations');
const MASTER_KEY_FILE = path.join(INTEGRATIONS_DIR, '.master.key');

export type IntegrationSecretKey =
  | 'GITHUB_TOKEN'
  | 'CLOUDFLARE_API_TOKEN'
  | 'CLOUDFLARE_ACCOUNT_ID';

const ALLOWED_KEYS: readonly IntegrationSecretKey[] = [
  'GITHUB_TOKEN',
  'CLOUDFLARE_API_TOKEN',
  'CLOUDFLARE_ACCOUNT_ID',
];

export interface IntegrationFieldStatus {
  key: IntegrationSecretKey;
  configured: boolean;
  source: 'env' | 'saved' | 'none';
  maskedHint: string;
}

export interface IntegrationsStatusPayload {
  github: {
    configured: boolean;
    fields: Record<'GITHUB_TOKEN', IntegrationFieldStatus>;
  };
  cloudflare: {
    configured: boolean;
    fields: Record<'CLOUDFLARE_API_TOKEN' | 'CLOUDFLARE_ACCOUNT_ID', IntegrationFieldStatus>;
  };
  note: string;
}

function sanitizeUid(uid: string): string {
  const cleaned = String(uid || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleaned || cleaned.length > 128) {
    throw new Error('Identifiant utilisateur invalide.');
  }
  return cleaned;
}

function ensureDir(): void {
  fs.mkdirSync(INTEGRATIONS_DIR, { recursive: true, mode: 0o700 });
}

function getEncryptionKey(): Buffer {
  ensureDir();
  const envKey = process.env.INTEGRATIONS_ENCRYPTION_KEY?.trim();
  if (envKey) {
    return crypto.createHash('sha256').update(envKey).digest();
  }
  if (fs.existsSync(MASTER_KEY_FILE)) {
    const raw = fs.readFileSync(MASTER_KEY_FILE, 'utf-8').trim();
    if (/^[a-f0-9]{64}$/i.test(raw)) {
      return Buffer.from(raw, 'hex');
    }
  }
  const generated = crypto.randomBytes(32);
  fs.writeFileSync(MASTER_KEY_FILE, generated.toString('hex'), { encoding: 'utf-8', mode: 0o600 });
  return generated;
}

function getUserSecretsPath(uid: string): string {
  const safeUid = sanitizeUid(uid);
  const full = path.resolve(INTEGRATIONS_DIR, `${safeUid}.enc`);
  if (!full.startsWith(INTEGRATIONS_DIR + path.sep)) {
    throw new Error('Chemin de configuration non autorisé.');
  }
  return full;
}

function readUserSavedSecrets(uid: string): Partial<Record<IntegrationSecretKey, string>> {
  try {
    const file = getUserSecretsPath(uid);
    if (!fs.existsSync(file)) return {};
    const payload = fs.readFileSync(file, 'utf-8');
    const [ivHex, tagHex, dataHex] = payload.split(':');
    if (!ivHex || !tagHex || !dataHex) return {};
    const key = getEncryptionKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]).toString('utf-8');
    const parsed = JSON.parse(decrypted) as Record<string, unknown>;
    const out: Partial<Record<IntegrationSecretKey, string>> = {};
    for (const k of ALLOWED_KEYS) {
      if (typeof parsed[k] === 'string' && parsed[k].trim()) {
        out[k] = parsed[k].trim();
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeUserSavedSecrets(
  uid: string,
  secrets: Partial<Record<IntegrationSecretKey, string>>
): void {
  ensureDir();
  const file = getUserSecretsPath(uid);
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(secrets), 'utf-8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  fs.writeFileSync(file, `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`, {
    encoding: 'utf-8',
    mode: 0o600,
  });
}

function maskSecret(val: string, key: IntegrationSecretKey): string {
  if (!val) return '';
  if (key === 'CLOUDFLARE_ACCOUNT_ID') {
    if (val.length <= 8) return `${val.slice(0, 2)}••••`;
    return `${val.slice(0, 4)}••••${val.slice(-4)}`;
  }
  return val.length >= 6 ? `••••${val.slice(-4)}` : '••••';
}

export function resolveIntegrationSecret(
  uid: string | undefined,
  key: IntegrationSecretKey
): { value: string; source: 'env' | 'saved' | 'none' } {
  const fromEnv = process.env[key]?.trim();
  if (fromEnv) {
    return { value: fromEnv, source: 'env' };
  }
  if (uid) {
    const saved = readUserSavedSecrets(uid);
    const val = saved[key]?.trim();
    if (val) {
      return { value: val, source: 'saved' };
    }
  }
  return { value: '', source: 'none' };
}

export function resolveGithubToken(uid?: string): string {
  return resolveIntegrationSecret(uid, 'GITHUB_TOKEN').value;
}

export function resolveCloudflareCredentials(uid?: string): {
  token: string;
  accountId: string;
} {
  return {
    token: resolveIntegrationSecret(uid, 'CLOUDFLARE_API_TOKEN').value,
    accountId: resolveIntegrationSecret(uid, 'CLOUDFLARE_ACCOUNT_ID').value,
  };
}

export function getIntegrationsStatus(uid?: string): IntegrationsStatusPayload {
  const fieldStatus = (key: IntegrationSecretKey): IntegrationFieldStatus => {
    const res = resolveIntegrationSecret(uid, key);
    return {
      key,
      configured: Boolean(res.value),
      source: res.source,
      maskedHint: maskSecret(res.value, key),
    };
  };

  const ghToken = fieldStatus('GITHUB_TOKEN');
  const cfToken = fieldStatus('CLOUDFLARE_API_TOKEN');
  const cfAccount = fieldStatus('CLOUDFLARE_ACCOUNT_ID');

  return {
    github: {
      configured: ghToken.configured,
      fields: { GITHUB_TOKEN: ghToken },
    },
    cloudflare: {
      configured: cfToken.configured && cfAccount.configured,
      fields: {
        CLOUDFLARE_API_TOKEN: cfToken,
        CLOUDFLARE_ACCOUNT_ID: cfAccount,
      },
    },
    note: 'Les variables serveur (.env / Secrets) sont prioritaires. Les clés saisies dans Paramètres sont chiffrées côté serveur (AES-256-GCM) et ne sont jamais renvoyées au navigateur.',
  };
}

export function saveUserIntegrationSecrets(
  uid: string,
  input: Partial<Record<IntegrationSecretKey, string>>
): IntegrationsStatusPayload {
  const current = readUserSavedSecrets(uid);
  const next: Partial<Record<IntegrationSecretKey, string>> = { ...current };

  for (const key of ALLOWED_KEYS) {
    if (!(key in input)) continue;
    const raw = input[key];
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue; // Ignore blank fields so existing values aren't accidentally wiped
    if (trimmed.length > 512) {
      throw new Error(`Valeur trop longue pour ${key}.`);
    }
    if (key === 'CLOUDFLARE_ACCOUNT_ID' && !/^[a-f0-9-]{8,64}$/i.test(trimmed)) {
      throw new Error('Format CLOUDFLARE_ACCOUNT_ID invalide (identifiant hexadécimal attendu).');
    }
    next[key] = trimmed;
  }

  writeUserSavedSecrets(uid, next);
  return getIntegrationsStatus(uid);
}

export function clearUserIntegrationSecret(
  uid: string,
  key: IntegrationSecretKey
): IntegrationsStatusPayload {
  if (!ALLOWED_KEYS.includes(key)) {
    throw new Error('Clé d’intégration non reconnue.');
  }
  const current = readUserSavedSecrets(uid);
  delete current[key];
  writeUserSavedSecrets(uid, current);
  return getIntegrationsStatus(uid);
}

// =====================================================================
// User Custom Secrets Vault (AES-256-GCM Encrypted Per-User Storage)
// Allows users to safely store their own project API keys & credentials
// without ever exposing raw values back to the browser or generated code.
// =====================================================================

const RESERVED_SERVER_SECRET_KEYS = new Set([
  'GEMINI_API_KEY',
  'GEMINI_API_KEYS',
  'ZAI_API_KEY',
  'INTEGRATIONS_ENCRYPTION_KEY',
  'FIREBASE_PROJECT_ID',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'ADMIN_EMAILS',
  'PORT',
  'NODE_ENV',
  'PATH',
  'HOME',
]);

export interface UserCustomSecretEntry {
  key: string;
  description: string;
  maskedHint: string;
  updatedAt: string;
}

interface StoredCustomSecretRecord {
  value: string;
  description: string;
  updatedAt: string;
}

function getUserCustomSecretsPath(uid: string): string {
  const safeUid = sanitizeUid(uid);
  const full = path.resolve(INTEGRATIONS_DIR, `${safeUid}.custom.enc`);
  if (!full.startsWith(INTEGRATIONS_DIR + path.sep)) {
    throw new Error('Chemin du coffre de secrets non autorisé.');
  }
  return full;
}

function readUserCustomSecretsMap(uid: string): Record<string, StoredCustomSecretRecord> {
  try {
    const file = getUserCustomSecretsPath(uid);
    if (!fs.existsSync(file)) return {};
    const payload = fs.readFileSync(file, 'utf-8');
    const [ivHex, tagHex, dataHex] = payload.split(':');
    if (!ivHex || !tagHex || !dataHex) return {};
    const key = getEncryptionKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]).toString('utf-8');
    const parsed = JSON.parse(decrypted) as Record<string, unknown>;
    const out: Record<string, StoredCustomSecretRecord> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (
        v &&
        typeof v === 'object' &&
        typeof (v as StoredCustomSecretRecord).value === 'string' &&
        (v as StoredCustomSecretRecord).value.trim()
      ) {
        const rec = v as StoredCustomSecretRecord;
        out[k] = {
          value: rec.value,
          description: typeof rec.description === 'string' ? rec.description.slice(0, 160) : '',
          updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : new Date().toISOString(),
        };
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeUserCustomSecretsMap(
  uid: string,
  map: Record<string, StoredCustomSecretRecord>
): void {
  ensureDir();
  const file = getUserCustomSecretsPath(uid);
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(map), 'utf-8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  fs.writeFileSync(file, `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`, {
    encoding: 'utf-8',
    mode: 0o600,
  });
}

function normalizeCustomSecretKey(rawKey: string): string {
  const key = String(rawKey || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '_');
  if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(key)) {
    throw new Error(
      'Nom de secret invalide. Utilisez des MAJUSCULES, chiffres et underscores (ex: STRIPE_SECRET_KEY).'
    );
  }
  if (RESERVED_SERVER_SECRET_KEYS.has(key)) {
    throw new Error('Ce nom de variable est réservé au système ASSANE.');
  }
  return key;
}

function maskGenericSecret(val: string): string {
  if (!val) return '';
  if (val.length <= 6) return '••••';
  return `••••${val.slice(-4)}`;
}

export function listUserCustomSecrets(uid: string): UserCustomSecretEntry[] {
  const map = readUserCustomSecretsMap(uid);
  return Object.entries(map)
    .map(([key, rec]) => ({
      key,
      description: rec.description,
      maskedHint: maskGenericSecret(rec.value),
      updatedAt: rec.updatedAt,
    }))
    .sort((a, b) => a.key.localeCompare(b.key));
}

export function saveUserCustomSecret(
  uid: string,
  rawKey: string,
  rawValue: string,
  rawDescription?: string
): UserCustomSecretEntry[] {
  const key = normalizeCustomSecretKey(rawKey);
  const value = String(rawValue || '').trim();
  if (!value) {
    throw new Error('La valeur du secret ne peut pas être vide.');
  }
  if (value.length > 4096) {
    throw new Error('Valeur trop longue (maximum 4096 caractères).');
  }
  const current = readUserCustomSecretsMap(uid);
  if (!(key in current) && Object.keys(current).length >= 50) {
    throw new Error('Limite maximale de 50 secrets personnalisés atteinte.');
  }
  current[key] = {
    value,
    description: String(rawDescription || '').trim().slice(0, 160),
    updatedAt: new Date().toISOString(),
  };
  writeUserCustomSecretsMap(uid, current);
  return listUserCustomSecrets(uid);
}

export function deleteUserCustomSecret(uid: string, rawKey: string): UserCustomSecretEntry[] {
  const key = normalizeCustomSecretKey(rawKey);
  const current = readUserCustomSecretsMap(uid);
  if (!(key in current)) {
    throw new Error('Secret introuvable dans votre coffre ASSANE.');
  }
  delete current[key];
  writeUserCustomSecretsMap(uid, current);
  return listUserCustomSecrets(uid);
}

export function resolveUserCustomSecret(uid: string, rawKey: string): string {
  const key = normalizeCustomSecretKey(rawKey);
  const current = readUserCustomSecretsMap(uid);
  return current[key]?.value || '';
}



// =====================================================================
// Safe File Filtering & Sanitizing for Exports / Deploys
// =====================================================================

function sanitizeRepoOrProjectName(raw: string, fallback = 'assane-project'): string {
  const cleaned = String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 58);
  return cleaned || fallback;
}

function isExportableFilePath(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('..') || path.isAbsolute(normalized)) return false;
  const parts = normalized.split('/');
  for (const part of parts) {
    if (
      part === 'node_modules' ||
      part === '.git' ||
      part === '.npm' ||
      part === 'node-compile-cache' ||
      part.startsWith('.assane_tmp_')
    ) {
      return false;
    }
  }
  const base = parts[parts.length - 1].toLowerCase();
  if (
    base === '.env' ||
    (base.startsWith('.env.') && base !== '.env.example') ||
    base.endsWith('.pem') ||
    base.endsWith('.key') ||
    base.endsWith('.p12') ||
    base.endsWith('.keystore')
  ) {
    return false;
  }
  return true;
}

// =====================================================================
// Real GitHub Export (Create or Update Repository via Git Data API)
// =====================================================================

export interface GitHubExportResult {
  ok: boolean;
  repoUrl?: string;
  owner?: string;
  repoName?: string;
  branch?: string;
  created?: boolean;
  filesUploaded: number;
  commitSha?: string;
  message: string;
  error?: string;
}

async function ghFetch(
  token: string,
  url: string,
  options: RequestInit = {}
): Promise<Response> {
  return fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'ASSANE-AI-Platform',
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    signal: AbortSignal.timeout(20_000),
  });
}

export async function exportProjectToGitHub(params: {
  uid: string;
  repoName: string;
  description?: string;
  isPrivate?: boolean;
  branch?: string;
  files: Array<{ path: string; content: string }>;
  onProgress?: (step: string, detail: string) => void;
}): Promise<GitHubExportResult> {
  const token = resolveGithubToken(params.uid);
  if (!token) {
    return {
      ok: false,
      filesUploaded: 0,
      message: 'GITHUB_TOKEN non configuré.',
      error:
        'Configurez GITHUB_TOKEN dans Paramètres > API / Secrets (ou dans les variables serveur) avant d’exporter vers GitHub.',
    };
  }

  const cleanFiles = params.files.filter(
    (f) => typeof f.path === 'string' && typeof f.content === 'string' && isExportableFilePath(f.path)
  );
  if (cleanFiles.length === 0) {
    return {
      ok: false,
      filesUploaded: 0,
      message: 'Aucun fichier exportable trouvé.',
      error: 'Le projet ne contient aucun fichier propre à envoyer vers GitHub.',
    };
  }

  const repoName = sanitizeRepoOrProjectName(params.repoName, 'assane-app');
  const branch = (params.branch || 'main').replace(/[^a-zA-Z0-9._/-]/g, '') || 'main';
  params.onProgress?.('auth', 'Vérification du compte GitHub...');

  const userResp = await ghFetch(token, 'https://api.github.com/user');
  if (!userResp.ok) {
    return {
      ok: false,
      filesUploaded: 0,
      message: 'Authentification GitHub refusée.',
      error: `Impossible de vérifier GITHUB_TOKEN (HTTP ${userResp.status}). Vérifiez les droits repo du token.`,
    };
  }
  const userData = (await userResp.json()) as { login?: string };
  const owner = userData.login || '';
  if (!owner) {
    return {
      ok: false,
      filesUploaded: 0,
      message: 'Compte GitHub introuvable.',
      error: 'Réponse GitHub sans nom d’utilisateur.',
    };
  }

  params.onProgress?.('repo', `Vérification du dépôt ${owner}/${repoName}...`);
  let created = false;
  let repoUrl = `https://github.com/${owner}/${repoName}`;
  let targetBranch = branch;

  const repoCheck = await ghFetch(token, `https://api.github.com/repos/${owner}/${repoName}`);
  if (repoCheck.status === 404) {
    params.onProgress?.('repo', `Création du dépôt ${owner}/${repoName}...`);
    const createResp = await ghFetch(token, 'https://api.github.com/user/repos', {
      method: 'POST',
      body: JSON.stringify({
        name: repoName,
        description: (params.description || 'Projet créé et exporté par ASSANE AI').slice(0, 200),
        private: Boolean(params.isPrivate),
        auto_init: true,
      }),
    });
    if (!createResp.ok) {
      const errBody = (await createResp.json().catch(() => ({}))) as { message?: string };
      return {
        ok: false,
        filesUploaded: 0,
        message: 'Échec de création du dépôt GitHub.',
        error: redactSecrets(errBody.message || `HTTP ${createResp.status}`),
      };
    }
    const createdRepo = (await createResp.json()) as { html_url?: string; default_branch?: string };
    repoUrl = createdRepo.html_url || repoUrl;
    targetBranch = createdRepo.default_branch || targetBranch;
    created = true;
    // Brief wait so GitHub initializes the default branch commit
    await new Promise((r) => setTimeout(r, 1200));
  } else if (repoCheck.ok) {
    const existing = (await repoCheck.json()) as { html_url?: string; default_branch?: string };
    repoUrl = existing.html_url || repoUrl;
    targetBranch = existing.default_branch || targetBranch;
  } else {
    const errBody = (await repoCheck.json().catch(() => ({}))) as { message?: string };
    return {
      ok: false,
      filesUploaded: 0,
      message: 'Erreur d’accès au dépôt GitHub.',
      error: redactSecrets(errBody.message || `HTTP ${repoCheck.status}`),
    };
  }

  // Resolve current branch HEAD commit (initialize README if repo is completely empty)
  let baseCommitSha: string | null = null;
  let baseTreeSha: string | null = null;

  const refResp = await ghFetch(
    token,
    `https://api.github.com/repos/${owner}/${repoName}/git/ref/heads/${encodeURIComponent(targetBranch)}`
  );
  if (refResp.ok) {
    const refData = (await refResp.json()) as { object?: { sha?: string } };
    baseCommitSha = refData.object?.sha || null;
  } else if (refResp.status === 404 || refResp.status === 409) {
    // Empty repo: seed with README via Contents API
    const seedResp = await ghFetch(
      token,
      `https://api.github.com/repos/${owner}/${repoName}/contents/README.md`,
      {
        method: 'PUT',
        body: JSON.stringify({
          message: 'Initialisation du dépôt via ASSANE AI',
          content: Buffer.from(`# ${repoName}\n\nProjet généré avec ASSANE AI.\n`, 'utf-8').toString('base64'),
          branch: targetBranch,
        }),
      }
    );
    if (seedResp.ok) {
      const seeded = (await seedResp.json()) as { commit?: { sha?: string } };
      baseCommitSha = seeded.commit?.sha || null;
    }
  }

  if (baseCommitSha) {
    const commitResp = await ghFetch(
      token,
      `https://api.github.com/repos/${owner}/${repoName}/git/commits/${baseCommitSha}`
    );
    if (commitResp.ok) {
      const commitData = (await commitResp.json()) as { tree?: { sha?: string } };
      baseTreeSha = commitData.tree?.sha || null;
    }
  }

  // Upload blobs in parallel batches of 6
  params.onProgress?.('upload', `Envoi de ${cleanFiles.length} fichier(s) vers GitHub...`);
  const treeItems: Array<{ path: string; mode: '100644'; type: 'blob'; sha: string }> = [];
  const batchSize = 6;
  for (let i = 0; i < cleanFiles.length; i += batchSize) {
    const batch = cleanFiles.slice(i, i + batchSize);
    const createdBlobs = await Promise.all(
      batch.map(async (file) => {
        const cleanPath = file.path.replace(/\\/g, '/').replace(/^\/+/, '');
        const blobResp = await ghFetch(
          token,
          `https://api.github.com/repos/${owner}/${repoName}/git/blobs`,
          {
            method: 'POST',
            body: JSON.stringify({
              content: Buffer.from(file.content, 'utf-8').toString('base64'),
              encoding: 'base64',
            }),
          }
        );
        if (!blobResp.ok) {
          throw new Error(`Échec upload GitHub de ${cleanPath} (HTTP ${blobResp.status})`);
        }
        const blob = (await blobResp.json()) as { sha: string };
        return { path: cleanPath, mode: '100644' as const, type: 'blob' as const, sha: blob.sha };
      })
    );
    treeItems.push(...createdBlobs);
  }

  params.onProgress?.('commit', 'Création du commit et mise à jour de la branche...');
  const treeResp = await ghFetch(
    token,
    `https://api.github.com/repos/${owner}/${repoName}/git/trees`,
    {
      method: 'POST',
      body: JSON.stringify({
        ...(baseTreeSha ? { base_tree: baseTreeSha } : {}),
        tree: treeItems,
      }),
    }
  );
  if (!treeResp.ok) {
    const errBody = (await treeResp.json().catch(() => ({}))) as { message?: string };
    return {
      ok: false,
      filesUploaded: 0,
      message: 'Échec de création de l’arbre Git.',
      error: redactSecrets(errBody.message || `HTTP ${treeResp.status}`),
    };
  }
  const treeData = (await treeResp.json()) as { sha: string };

  const newCommitResp = await ghFetch(
    token,
    `https://api.github.com/repos/${owner}/${repoName}/git/commits`,
    {
      method: 'POST',
      body: JSON.stringify({
        message: `Synchronisation ASSANE AI (${treeItems.length} fichiers)`,
        tree: treeData.sha,
        ...(baseCommitSha ? { parents: [baseCommitSha] } : {}),
      }),
    }
  );
  if (!newCommitResp.ok) {
    const errBody = (await newCommitResp.json().catch(() => ({}))) as { message?: string };
    return {
      ok: false,
      filesUploaded: 0,
      message: 'Échec de création du commit Git.',
      error: redactSecrets(errBody.message || `HTTP ${newCommitResp.status}`),
    };
  }
  const newCommit = (await newCommitResp.json()) as { sha: string };

  const updateRefResp = await ghFetch(
    token,
    `https://api.github.com/repos/${owner}/${repoName}/git/refs/heads/${encodeURIComponent(targetBranch)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ sha: newCommit.sha, force: false }),
    }
  );
  if (!updateRefResp.ok) {
    const createRefResp = await ghFetch(
      token,
      `https://api.github.com/repos/${owner}/${repoName}/git/refs`,
      {
        method: 'POST',
        body: JSON.stringify({
          ref: `refs/heads/${targetBranch}`,
          sha: newCommit.sha,
        }),
      }
    );
    if (!createRefResp.ok) {
      const errBody = (await createRefResp.json().catch(() => ({}))) as { message?: string };
      return {
        ok: false,
        filesUploaded: 0,
        message: 'Échec de mise à jour de la branche GitHub.',
        error: redactSecrets(errBody.message || `HTTP ${createRefResp.status}`),
      };
    }
  }

  params.onProgress?.('done', `Dépôt GitHub prêt : ${repoUrl}`);
  return {
    ok: true,
    repoUrl,
    owner,
    repoName,
    branch: targetBranch,
    created,
    filesUploaded: treeItems.length,
    commitSha: newCommit.sha,
    message: created
      ? `Dépôt créé et synchronisé (${treeItems.length} fichier(s)) sur ${repoUrl}.`
      : `Dépôt mis à jour (${treeItems.length} fichier(s)) sur ${repoUrl}.`,
  };
}

// =====================================================================
// Real Cloudflare Pages Direct Upload Deployment
// =====================================================================

const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml',
};

function collectDeployFiles(baseDir: string, current = '.'): Array<{ webPath: string; fullPath: string; bytes: Buffer }> {
  const results: Array<{ webPath: string; fullPath: string; bytes: Buffer }> = [];
  const dir = safePath(baseDir, current);
  if (!fs.existsSync(dir)) return results;

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === 'node_modules' ||
      entry.name === '.git' ||
      entry.name.startsWith('.assane_tmp_') ||
      entry.name === '.env'
    ) {
      continue;
    }
    const rel = path.posix.join(current === '.' ? '' : current.replace(/\\/g, '/'), entry.name);
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectDeployFiles(baseDir, rel));
    } else if (entry.isFile()) {
      results.push({
        webPath: `/${rel}`,
        fullPath: full,
        bytes: fs.readFileSync(full),
      });
    }
  }
  return results;
}

export interface CloudflareDeployResult {
  ok: boolean;
  projectName?: string;
  deploymentId?: string;
  url?: string;
  filesDeployed: number;
  buildRan: boolean;
  buildOutput?: string;
  message: string;
  error?: string;
}

function isUnbuiltIndexHtml(content: string): boolean {
  return (
    /<script\b[^>]*\bsrc\s*=\s*["'](?:\.?\/)?src\/main\.(?:tsx|jsx|ts|js)(?:\?[^"']*)?["']/i.test(
      content
    ) || /\/@vite\/client/i.test(content)
  );
}

function computeCloudflareAssetHash(bytes: Buffer, webPath: string): string {
  const ext = path.extname(webPath).replace(/^\./, '').toLowerCase();
  const b64 = bytes.toString('base64');
  const digest = blake3(Buffer.from(`${b64}${ext}`, 'utf-8'));
  return Buffer.from(digest).toString('hex').slice(0, 32);
}

const STATIC_EXCLUDE_FILES = new Set([
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'tsconfig.app.json',
  'tsconfig.node.json',
  'vite.config.ts',
  'vite.config.js',
  'tailwind.config.js',
  'tailwind.config.ts',
  'postcss.config.js',
  'postcss.config.cjs',
  '.gitignore',
  'README.md',
]);

function filterStaticDeployFiles(
  items: Array<{ webPath: string; fullPath: string; bytes: Buffer }>,
  isRootFallback: boolean
): Array<{ webPath: string; fullPath: string; bytes: Buffer }> {
  if (!isRootFallback) return items;
  return items.filter((item) => {
    const clean = item.webPath.replace(/^\/+/, '');
    if (clean.startsWith('src/') || clean.startsWith('server/') || clean.startsWith('dist/') || clean.startsWith('preview/')) {
      return false;
    }
    if (STATIC_EXCLUDE_FILES.has(clean)) return false;
    return true;
  });
}

export async function deployProjectToCloudflare(params: {
  uid: string;
  projectRoot: string;
  projectName: string;
  runtimeProjectId?: string;
  runtimeBaseUrl?: string;
  siteMeta?: {
    title?: string;
    description?: string;
    faviconDataUrl?: string;
  };
  onProgress?: (step: string, detail: string) => void;
}): Promise<CloudflareDeployResult> {
  const { token, accountId } = resolveCloudflareCredentials(params.uid);
  if (!token || !accountId) {
    return {
      ok: false,
      filesDeployed: 0,
      buildRan: false,
      message: 'Identifiants Cloudflare incomplets.',
      error:
        'Configurez CLOUDFLARE_API_TOKEN et CLOUDFLARE_ACCOUNT_ID dans Paramètres > API / Secrets (ou dans les variables serveur) avant de déployer.',
    };
  }

  const cfProjectName = sanitizeRepoOrProjectName(params.projectName, 'assane-site');
  const distDir = path.join(params.projectRoot, 'dist');
  const publicDir = path.join(params.projectRoot, 'public');
  const previewDir = path.join(params.projectRoot, 'preview');
  const pkgJsonPath = path.join(params.projectRoot, 'package.json');
  const rootIndexPath = path.join(params.projectRoot, 'index.html');
  const hasRootSourceDir = fs.existsSync(path.join(params.projectRoot, 'src'));

  // Always remove stale build output so old artifacts never leak to production
  if (fs.existsSync(distDir)) {
    fs.rmSync(distDir, { recursive: true, force: true });
  }

  let buildRan = false;
  let buildOutput = '';
  let buildExpected = false;

  const baseEnv: NodeJS.ProcessEnv = {
    PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
    HOME: params.projectRoot,
    TMPDIR: params.projectRoot,
    CI: 'true',
    NO_COLOR: '1',
  };

  // Pre-build guard: materialize favicon.png physically in public/ and strip giant base64 data URLs from root index.html
  // (Prevents Vite HTML parser "eof-in-tag" errors on large inline icons)
  const extractDataImageToBuffer = (dataUrl: string): { buf: Buffer; ext: string; mime: string } | null => {
    const m = dataUrl.match(
      /^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml|x-icon|vnd\.microsoft\.icon)(?:;charset=[^;,]+)?(;base64)?,([\s\S]+)$/i
    );
    if (!m) return null;
    const subtype = m[1].toLowerCase();
    const isBase64 = Boolean(m[2]);
    const buf = isBase64
      ? Buffer.from(m[3], 'base64')
      : Buffer.from(decodeURIComponent(m[3]), 'utf-8');
    if (buf.byteLength === 0 || buf.byteLength > 1_500_000) return null;
    const ext =
      subtype === 'svg+xml'
        ? 'svg'
        : subtype === 'jpeg' || subtype === 'jpg'
          ? 'jpg'
          : subtype === 'webp'
            ? 'webp'
            : subtype === 'gif'
              ? 'gif'
              : subtype === 'x-icon' || subtype === 'vnd.microsoft.icon'
                ? 'ico'
                : 'png';
    const mime = subtype === 'svg+xml' ? 'image/svg+xml' : subtype === 'jpg' ? 'image/jpeg' : `image/${subtype}`;
    return { buf, ext, mime };
  };

  let materializedFavicon: { fileName: string; mime: string; buf: Buffer } | null = null;
  if (params.siteMeta?.faviconDataUrl?.trim()) {
    const parsedIcon = extractDataImageToBuffer(params.siteMeta.faviconDataUrl.trim());
    if (parsedIcon) {
      const fileName = `favicon.${parsedIcon.ext}`;
      if (!fs.existsSync(publicDir)) fs.mkdirSync(publicDir, { recursive: true });
      fs.writeFileSync(path.join(publicDir, fileName), parsedIcon.buf);
      materializedFavicon = { fileName, mime: parsedIcon.mime, buf: parsedIcon.buf };
    }
  }

  if (fs.existsSync(rootIndexPath)) {
    try {
      let rootHtml = fs.readFileSync(rootIndexPath, 'utf-8');
      let mutated = false;
      // Extract any inline data:image icon into public/favicon.* before Vite parses index.html
      rootHtml = rootHtml.replace(
        /<link\b[^>]*\brel\s*=\s*["'](?:shortcut\s+)?icon["'][^>]*\bhref\s*=\s*["'](data:image\/[^"']+)["'][^>]*\/?>/gi,
        (_full, href: string) => {
          if (!materializedFavicon) {
            const parsedIcon = extractDataImageToBuffer(href);
            if (parsedIcon) {
              const fileName = `favicon.${parsedIcon.ext}`;
              if (!fs.existsSync(publicDir)) fs.mkdirSync(publicDir, { recursive: true });
              fs.writeFileSync(path.join(publicDir, fileName), parsedIcon.buf);
              materializedFavicon = { fileName, mime: parsedIcon.mime, buf: parsedIcon.buf };
            }
          }
          if (materializedFavicon) {
            mutated = true;
            return `<link rel="icon" type="${materializedFavicon.mime}" href="/${materializedFavicon.fileName}" />`;
          }
          mutated = true;
          return '';
        }
      );
      // Strip giant inline base64 og:image tags before Vite build (replaced after build with public https URL)
      rootHtml = rootHtml.replace(
        /<meta\b[^>]*\bproperty\s*=\s*["']og:image["'][^>]*\bcontent\s*=\s*["']data:image\/[^"']+["'][^>]*\/?>/gi,
        () => {
          mutated = true;
          return '';
        }
      );
      if (mutated) {
        fs.writeFileSync(rootIndexPath, rootHtml, 'utf-8');
      }
    } catch {
      // Keep root index.html untouched on parse issue
    }
  }

  // Step 1: Compile with npm install (if needed) + npm run build when package.json defines a build script
  if (fs.existsSync(pkgJsonPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf-8')) as {
        scripts?: Record<string, string>;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      if (pkg.scripts?.build) {
        buildExpected = true;
        buildRan = true;
        const needsViteBin = Boolean(pkg.devDependencies?.vite || pkg.dependencies?.vite);
        const viteBin = path.join(params.projectRoot, 'node_modules', '.bin', 'vite');
        const hasNodeModules = fs.existsSync(path.join(params.projectRoot, 'node_modules'));

        if (!hasNodeModules || (needsViteBin && !fs.existsSync(viteBin))) {
          params.onProgress?.('install', 'Installation des dépendances (npm install)...');
          await execFileAsync('npm', ['install', '--no-audit', '--no-fund', '--prefer-offline'], {
            cwd: params.projectRoot,
            timeout: 120_000,
            env: baseEnv,
          });
        }

        params.onProgress?.('build', 'Compilation de production (npm run build)...');
        const { stdout, stderr } = await execFileAsync('npm', ['run', 'build'], {
          cwd: params.projectRoot,
          timeout: 90_000,
          env: baseEnv,
        });
        buildOutput = redactSecrets(`${stdout}\n${stderr}`.trim()).slice(-1500);
      }
    } catch (err) {
      const execErr = err as { stdout?: string; stderr?: string; message?: string };
      const detail = redactSecrets(
        [execErr.stderr, execErr.stdout, execErr.message].filter(Boolean).join('\n').trim()
      ).slice(0, 1200);
      return {
        ok: false,
        filesDeployed: 0,
        buildRan: true,
        buildOutput: detail,
        message: 'Échec de la compilation avant déploiement Cloudflare.',
        error: `npm run build a échoué : ${detail}`,
      };
    }
  }

  // Step 2: Select & verify deployable output directory (fresh dist/ first, never stale preview when Vite project exists)
  params.onProgress?.('verify', 'Vérification du bundle dist/ et des ressources...');
  let deployDir: string | null = null;
  let isRootFallback = false;

  if (fs.existsSync(path.join(distDir, 'index.html'))) {
    const html = fs.readFileSync(path.join(distDir, 'index.html'), 'utf-8');
    if (!isUnbuiltIndexHtml(html)) deployDir = distDir;
  }
  if (!deployDir && !buildExpected && fs.existsSync(rootIndexPath)) {
    const html = fs.readFileSync(rootIndexPath, 'utf-8');
    if (!isUnbuiltIndexHtml(html)) {
      deployDir = params.projectRoot;
      isRootFallback = true;
    }
  }
  if (!deployDir && !buildExpected && !hasRootSourceDir && fs.existsSync(path.join(previewDir, 'index.html'))) {
    const html = fs.readFileSync(path.join(previewDir, 'index.html'), 'utf-8');
    if (!isUnbuiltIndexHtml(html)) deployDir = previewDir;
  }
  if (!deployDir && !buildExpected && fs.existsSync(path.join(publicDir, 'index.html'))) {
    const html = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf-8');
    if (!isUnbuiltIndexHtml(html)) deployDir = publicDir;
  }

  if (!deployDir) {
    return {
      ok: false,
      filesDeployed: 0,
      buildRan,
      buildOutput,
      message: 'Dossier de build dist/ invalide ou absent.',
      error:
        'Aucun index.html compilé ou autonome trouvé dans dist/. Vérifiez que npm run build génère dist/index.html avant de déployer sur Cloudflare Pages.',
    };
  }

  // Inject canonical SEO tags and emit real favicon.<ext> asset for crawlers & browser tabs
  const deployIndexPath = path.join(deployDir, 'index.html');
  if (fs.existsSync(deployIndexPath)) {
    try {
      let distHtml = fs.readFileSync(deployIndexPath, 'utf-8');
      const escapeAttr = (v: string) =>
        String(v || '')
          .replace(/&/g, '&amp;')
          .replace(/"/g, '&quot;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');
      const escapeTxt = (v: string) =>
        String(v || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const upsertMeta = (attr: 'name' | 'property', key: string, content: string) => {
        const tag = `<meta ${attr}="${key}" content="${escapeAttr(content)}" />`;
        const re = new RegExp(
          `<meta\\b[^>]*\\b${attr}\\s*=\\s*["']${key}["'][^>]*\\/?>`,
          'gi'
        );
        distHtml = re.test(distHtml)
          ? distHtml.replace(re, tag)
          : distHtml.replace(/<\/head>/i, `    ${tag}\n  </head>`);
      };

      const siteTitle = params.siteMeta?.title?.trim();
      const siteDesc = params.siteMeta?.description?.trim();
      if (siteTitle) {
        if (/<title[^>]*>[\s\S]*?<\/title>/i.test(distHtml)) {
          distHtml = distHtml.replace(/<title[^>]*>[\s\S]*?<\/title>/i, `<title>${escapeTxt(siteTitle)}</title>`);
        } else {
          distHtml = distHtml.replace(/<\/head>/i, `    <title>${escapeTxt(siteTitle)}</title>\n  </head>`);
        }
        upsertMeta('property', 'og:title', siteTitle);
      }
      if (siteDesc) {
        upsertMeta('name', 'description', siteDesc);
        upsertMeta('property', 'og:description', siteDesc);
      }

      // Emit physical binary favicon asset (already extracted or from siteMeta/distHtml)
      if (!materializedFavicon) {
        let rawIconData = params.siteMeta?.faviconDataUrl?.trim() || '';
        if (!rawIconData) {
          const iconMatch =
            distHtml.match(/<link\b[^>]*\brel\s*=\s*["'](?:shortcut\s+)?icon["'][^>]*\bhref\s*=\s*["'](data:image\/[^"']+)["'][^>]*>/i) ||
            distHtml.match(/<link\b[^>]*\bhref\s*=\s*["'](data:image\/[^"']+)["'][^>]*\brel\s*=\s*["'](?:shortcut\s+)?icon["'][^>]*>/i);
          if (iconMatch) rawIconData = iconMatch[1];
        }
        const parsedIcon = rawIconData ? extractDataImageToBuffer(rawIconData) : null;
        if (parsedIcon) {
          materializedFavicon = {
            fileName: `favicon.${parsedIcon.ext}`,
            mime: parsedIcon.mime,
            buf: parsedIcon.buf,
          };
        }
      }
      if (materializedFavicon) {
        fs.writeFileSync(path.join(deployDir, materializedFavicon.fileName), materializedFavicon.buf);
        const linkTag = `<link rel="icon" type="${materializedFavicon.mime}" href="/${materializedFavicon.fileName}" />`;
        const iconRe = /<link\b[^>]*\brel\s*=\s*["'](?:shortcut\s+)?icon["'][^>]*>/gi;
        distHtml = iconRe.test(distHtml)
          ? distHtml.replace(iconRe, linkTag)
          : distHtml.replace(/<\/head>/i, `    ${linkTag}\n  </head>`);
        upsertMeta('property', 'og:image', `https://${cfProjectName}.pages.dev/${materializedFavicon.fileName}`);
      }

      // Inject live 24/7 ASSANE Runtime API base URL so deployed *.pages.dev sites persist data/forms seamlessly
      if (params.runtimeBaseUrl && /^https?:\/\//i.test(params.runtimeBaseUrl)) {
        const safeBase = JSON.stringify(params.runtimeBaseUrl.replace(/\/+$/, ''));
        const safePid = JSON.stringify(
          String(params.runtimeProjectId || cfProjectName).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)
        );
        const runtimeTag = `<script data-assane-runtime="true">window.__ASSANE_RUNTIME_BASE__=${safeBase};window.__ASSANE_PROJECT_ID__=${safePid};</script>`;
        if (!distHtml.includes('data-assane-runtime="true"')) {
          distHtml = distHtml.replace(/<\/head>/i, `    ${runtimeTag}\n  </head>`);
        }
      }

      fs.writeFileSync(deployIndexPath, distHtml, 'utf-8');
    } catch {
      // Keep original compiled index.html if metadata enrichment fails
    }
  }

  const deployFiles = filterStaticDeployFiles(collectDeployFiles(deployDir), isRootFallback);
  if (deployFiles.length === 0) {
    return {
      ok: false,
      filesDeployed: 0,
      buildRan,
      buildOutput,
      message: 'Aucun fichier à déployer.',
      error: 'Le dossier de sortie dist/ est vide.',
    };
  }

  // Step 3: Ensure Cloudflare Pages project exists
  params.onProgress?.('project', `Vérification du projet Cloudflare Pages (${cfProjectName})...`);
  const baseApi = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/pages/projects`;
  const checkResp = await fetch(`${baseApi}/${encodeURIComponent(cfProjectName)}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(15_000),
  });

  if (checkResp.status === 404) {
    const createResp = await fetch(baseApi, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: cfProjectName,
        production_branch: 'main',
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const createData = (await createResp.json().catch(() => ({}))) as {
      success?: boolean;
      errors?: Array<{ message: string }>;
    };
    if (!createResp.ok || !createData.success) {
      return {
        ok: false,
        filesDeployed: 0,
        buildRan,
        buildOutput,
        message: 'Impossible de créer le projet Cloudflare Pages.',
        error: redactSecrets(
          createData.errors?.[0]?.message || `HTTP ${createResp.status} lors de la création du projet.`
        ),
      };
    }
  } else if (!checkResp.ok) {
    const errData = (await checkResp.json().catch(() => ({}))) as {
      errors?: Array<{ message: string }>;
    };
    return {
      ok: false,
      filesDeployed: 0,
      buildRan,
      buildOutput,
      message: 'Erreur d’accès au compte Cloudflare Pages.',
      error: redactSecrets(
        errData.errors?.[0]?.message || `HTTP ${checkResp.status} — vérifiez CLOUDFLARE_API_TOKEN et CLOUDFLARE_ACCOUNT_ID.`
      ),
    };
  }

  // Step 4: Official Cloudflare Pages Direct Upload flow (BLAKE3 + upload-token + check-missing + assets/upload + upsert-hashes + deployments)
  const manifest: Record<string, string> = {};
  const assetsByHash = new Map<string, { hash: string; b64: string; contentType: string; bytesLen: number }>();

  for (const file of deployFiles) {
    // Skip special Cloudflare control files from asset hash manifest (attached directly in FormData)
    if (file.webPath === '/_headers' || file.webPath === '/_redirects' || file.webPath === '/_routes.json') {
      continue;
    }
    const hash = computeCloudflareAssetHash(file.bytes, file.webPath);
    const b64 = file.bytes.toString('base64');
    const contentType = MIME_BY_EXT[path.extname(file.webPath).toLowerCase()] || 'application/octet-stream';
    manifest[file.webPath] = hash;
    if (!assetsByHash.has(hash)) {
      assetsByHash.set(hash, { hash, b64, contentType, bytesLen: file.bytes.byteLength });
    }
  }

  const allHashes = Array.from(assetsByHash.keys());
  params.onProgress?.('upload-token', 'Authentification Direct Upload auprès de Cloudflare...');
  const tokenResp = await fetch(`${baseApi}/${encodeURIComponent(cfProjectName)}/upload-token`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(15_000),
  });
  const tokenData = (await tokenResp.json().catch(() => ({}))) as {
    success?: boolean;
    result?: { jwt?: string };
    errors?: Array<{ message: string }>;
  };

  if (!tokenResp.ok || !tokenData.success || !tokenData.result?.jwt) {
    return {
      ok: false,
      filesDeployed: 0,
      buildRan,
      buildOutput,
      message: 'Impossible d’obtenir le jeton Direct Upload Cloudflare.',
      error: redactSecrets(
        tokenData.errors?.[0]?.message ||
          `HTTP ${tokenResp.status} sur /upload-token (vérifiez la permission Cloudflare Pages : Edit).`
      ),
    };
  }

  const uploadJwt = tokenData.result.jwt;
  const cfAssetsBase = 'https://api.cloudflare.com/client/v4/pages/assets';

  // 4a. Check which asset hashes are missing on Cloudflare's edge store
  const checkMissingResp = await fetch(`${cfAssetsBase}/check-missing`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${uploadJwt}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ hashes: allHashes }),
    signal: AbortSignal.timeout(20_000),
  });
  const checkMissingData = (await checkMissingResp.json().catch(() => ({}))) as {
    success?: boolean;
    result?: string[];
    errors?: Array<{ message: string }>;
  };
  if (!checkMissingResp.ok || !checkMissingData.success) {
    return {
      ok: false,
      filesDeployed: 0,
      buildRan,
      buildOutput,
      message: 'Échec de vérification des ressources Cloudflare.',
      error: redactSecrets(
        checkMissingData.errors?.[0]?.message || `HTTP ${checkMissingResp.status} sur /pages/assets/check-missing.`
      ),
    };
  }

  const missingHashes = Array.isArray(checkMissingData.result) ? checkMissingData.result : allHashes;

  // 4b. Upload missing assets in safe batches
  if (missingHashes.length > 0) {
    params.onProgress?.('upload', `Envoi de ${missingHashes.length} ressource(s) vers Cloudflare Pages...`);
    const MAX_BATCH_BYTES = 18 * 1024 * 1024;
    const MAX_BATCH_COUNT = 25;
    let batch: Array<{ key: string; value: string; metadata: { contentType: string }; base64: true }> = [];
    let batchBytes = 0;

    const flushBatch = async () => {
      if (batch.length === 0) return;
      const uploadResp = await fetch(`${cfAssetsBase}/upload`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${uploadJwt}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(batch),
        signal: AbortSignal.timeout(60_000),
      });
      const uploadData = (await uploadResp.json().catch(() => ({}))) as {
        success?: boolean;
        errors?: Array<{ message: string }>;
      };
      if (!uploadResp.ok || !uploadData.success) {
        throw new Error(
          uploadData.errors?.[0]?.message || `HTTP ${uploadResp.status} sur /pages/assets/upload.`
        );
      }
      batch = [];
      batchBytes = 0;
    };

    try {
      for (const h of missingHashes) {
        const asset = assetsByHash.get(h);
        if (!asset) continue;
        if (batch.length > 0 && (batch.length >= MAX_BATCH_COUNT || batchBytes + asset.bytesLen > MAX_BATCH_BYTES)) {
          await flushBatch();
        }
        batch.push({
          key: asset.hash,
          value: asset.b64,
          metadata: { contentType: asset.contentType },
          base64: true,
        });
        batchBytes += asset.bytesLen;
      }
      await flushBatch();
    } catch (uploadErr) {
      return {
        ok: false,
        filesDeployed: 0,
        buildRan,
        buildOutput,
        message: 'Échec de l’envoi des fichiers vers Cloudflare Pages.',
        error: redactSecrets(uploadErr instanceof Error ? uploadErr.message : String(uploadErr)),
      };
    }
  }

  // 4c. Finalize hashes in Cloudflare's project asset pool
  const upsertResp = await fetch(`${cfAssetsBase}/upsert-hashes`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${uploadJwt}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ hashes: allHashes }),
    signal: AbortSignal.timeout(20_000),
  });
  const upsertData = (await upsertResp.json().catch(() => ({}))) as {
    success?: boolean;
    errors?: Array<{ message: string }>;
  };
  if (!upsertResp.ok || !upsertData.success) {
    return {
      ok: false,
      filesDeployed: 0,
      buildRan,
      buildOutput,
      message: 'Échec d’enregistrement des empreintes Cloudflare.',
      error: redactSecrets(
        upsertData.errors?.[0]?.message || `HTTP ${upsertResp.status} sur /pages/assets/upsert-hashes.`
      ),
    };
  }

  // 4d. Commit deployment with verified BLAKE3 manifest
  params.onProgress?.('commit', 'Publication du manifeste de production Cloudflare Pages...');
  const form = new FormData();
  form.append('branch', 'main');
  form.append('manifest', JSON.stringify(manifest));

  for (const file of deployFiles) {
    if (file.webPath === '/_headers' || file.webPath === '/_redirects' || file.webPath === '/_routes.json') {
      const name = file.webPath.replace(/^\/+/, '');
      form.append(name, new Blob([new Uint8Array(file.bytes)], { type: 'text/plain; charset=utf-8' }), name);
    }
  }

  const deployResp = await fetch(`${baseApi}/${encodeURIComponent(cfProjectName)}/deployments`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
    signal: AbortSignal.timeout(60_000),
  });

  const deployData = (await deployResp.json().catch(() => ({}))) as {
    success?: boolean;
    result?: { id?: string; url?: string };
    errors?: Array<{ message: string }>;
  };

  if (!deployResp.ok || !deployData.success) {
    const errMsg = deployData.errors?.[0]?.message || `HTTP ${deployResp.status}`;
    return {
      ok: false,
      filesDeployed: 0,
      buildRan,
      buildOutput,
      message: 'Échec de l’activation du déploiement Cloudflare Pages.',
      error: redactSecrets(errMsg),
    };
  }

  // Prefer canonical production domain https://<project>.pages.dev
  const productionUrl = `https://${cfProjectName}.pages.dev`;

  params.onProgress?.('done', `Site en ligne sur ${productionUrl}`);
  return {
    ok: true,
    projectName: cfProjectName,
    deploymentId: deployData.result?.id,
    url: productionUrl,
    filesDeployed: Object.keys(manifest).length,
    buildRan,
    buildOutput,
    message: `Déployé sur Cloudflare Pages (${Object.keys(manifest).length} fichier(s)) : ${productionUrl}`,
  };
}
