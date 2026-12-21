import fs from 'fs';
import path from 'path';
import net from 'net';
import {
  resolveProjectDir,
  sanitizeSlug,
  syncFilesToWorkspace,
} from './workspace.ts';

const WORKSPACE_ROOT = path.resolve('/tmp', 'assane-workspaces');
const PUBLISHED_ROOT = path.resolve('/tmp', 'assane-published');
const HOSTING_STATE_FILE = path.resolve('/tmp', 'assane-hosting-state.json');

export type HostingRuntimeStatus = 'active' | 'suspended';

interface HostingStateEntry {
  status: HostingRuntimeStatus;
  updatedAt: string;
  reason?: string;
}

type HostingStateMap = Record<string, HostingStateEntry>;

function readHostingStateMap(): HostingStateMap {
  try {
    if (!fs.existsSync(HOSTING_STATE_FILE)) return {};
    const raw = fs.readFileSync(HOSTING_STATE_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as HostingStateMap;
  } catch {
    return {};
  }
}

function writeHostingStateMap(state: HostingStateMap): void {
  fs.mkdirSync(path.dirname(HOSTING_STATE_FILE), { recursive: true });
  fs.writeFileSync(HOSTING_STATE_FILE, JSON.stringify(state, null, 2), 'utf-8');
}

export function getPublishedSiteState(slug: string): HostingStateEntry {
  const safeSlug = sanitizeSlug(slug);
  const map = readHostingStateMap();
  return (
    map[safeSlug] || {
      status: 'active',
      updatedAt: new Date(0).toISOString(),
    }
  );
}

export function setPublishedSiteStatus(
  slug: string,
  status: HostingRuntimeStatus,
  reason?: string
): HostingStateEntry {
  const safeSlug = sanitizeSlug(slug);
  const map = readHostingStateMap();
  const entry: HostingStateEntry = {
    status,
    updatedAt: new Date().toISOString(),
    ...(reason ? { reason: String(reason).slice(0, 200) } : {}),
  };
  map[safeSlug] = entry;
  writeHostingStateMap(map);
  return entry;
}

export function isPublishedSiteSuspended(slug: string): boolean {
  return getPublishedSiteState(slug).status === 'suspended';
}

export function buildSuspendedMaintenanceHtml(slug: string): string {
  const safeName = sanitizeSlug(slug).replace(/[<>&"]/g, '');
  return `<!doctype html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Site suspendu — ASSANE AI Hosting</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #0B0F19;
      color: #E2E8F0;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      padding: 24px;
    }
    .card {
      max-width: 480px;
      width: 100%;
      background: #101626;
      border: 1px solid #1E293B;
      border-radius: 16px;
      padding: 32px;
      text-align: center;
    }
    .badge {
      display: inline-block;
      padding: 4px 12px;
      border-radius: 999px;
      background: rgba(245, 158, 11, 0.12);
      border: 1px solid rgba(245, 158, 11, 0.35);
      color: #FCD34D;
      font-size: 12px;
      font-weight: 600;
      margin-bottom: 16px;
    }
    h1 {
      margin: 0 0 10px;
      font-size: 22px;
      color: #F8FAFC;
    }
    p {
      margin: 0;
      font-size: 14px;
      line-height: 1.6;
      color: #94A3B8;
    }
    code {
      display: inline-block;
      margin-top: 18px;
      padding: 6px 12px;
      border-radius: 8px;
      background: #0B0F19;
      border: 1px solid #1E293B;
      color: #818CF8;
      font-size: 12px;
    }
  </style>
</head>
<body>
  <main class="card">
    <div class="badge">HTTP 503 — Maintenance</div>
    <h1>Application temporairement suspendue</h1>
    <p>Ce site hébergé sur <strong>ASSANE AI Hosting</strong> a été mis en pause par son propriétaire. Il redeviendra accessible immédiatement après sa réactivation.</p>
    <code>${safeName}</code>
  </main>
</body>
</html>`;
}

function measureDirRecursive(dir: string): { files: number; bytes: number } {
  let files = 0;
  let bytes = 0;
  if (!fs.existsSync(dir)) return { files, bytes };

  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const sub = measureDirRecursive(full);
      files += sub.files;
      bytes += sub.bytes;
    } else if (entry.isFile()) {
      try {
        bytes += fs.statSync(full).size;
        files += 1;
      } catch {
        // Ignore transient file races
      }
    }
  }
  return { files, bytes };
}

export function getWorkspaceResourceUsage(uid: string): {
  workspaceFiles: number;
  workspaceBytes: number;
  publishedApps: number;
  publishedBytes: number;
  heapUsedMb: number;
  heapTotalMb: number;
  uptimeSeconds: number;
} {
  const safeUid = uid.replace(/[^a-zA-Z0-9_-]/g, '');
  const userWsDir = path.resolve(WORKSPACE_ROOT, safeUid);
  const ws = userWsDir.startsWith(WORKSPACE_ROOT + path.sep)
    ? measureDirRecursive(userWsDir)
    : { files: 0, bytes: 0 };

  let publishedApps = 0;
  let publishedBytes = 0;
  if (fs.existsSync(PUBLISHED_ROOT)) {
    for (const entry of fs.readdirSync(PUBLISHED_ROOT, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      publishedApps += 1;
      publishedBytes += measureDirRecursive(path.join(PUBLISHED_ROOT, entry.name)).bytes;
    }
  }

  const mem = process.memoryUsage();
  return {
    workspaceFiles: ws.files,
    workspaceBytes: ws.bytes,
    publishedApps,
    publishedBytes,
    heapUsedMb: Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10,
    heapTotalMb: Math.round((mem.heapTotal / (1024 * 1024)) * 10) / 10,
    uptimeSeconds: Math.floor(process.uptime()),
  };
}

export interface ProjectAnalysisReport {
  fileCount: number;
  totalBytes: number;
  totalLines: number;
  languages: Record<string, number>;
  features: {
    hasPackageJson: boolean;
    hasPreviewHtml: boolean;
    hasReactApp: boolean;
    hasAndroidManifest: boolean;
    hasApkWorkflow: boolean;
    hasBackend: boolean;
  };
  warnings: string[];
  emptyFiles: string[];
  todoMatches: Array<{ path: string; line: number; snippet: string }>;
}

function collectFilesRecursively(dir: string, base: string): Array<{ rel: string; full: string }> {
  const list: Array<{ rel: string; full: string }> = [];
  if (!fs.existsSync(dir)) return list;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      list.push(...collectFilesRecursively(full, base));
    } else if (entry.isFile()) {
      list.push({ rel: path.relative(base, full), full });
    }
  }
  return list;
}

export function analyzeProjectWorkspace(
  uid: string,
  projectId: string,
  files?: Array<{ path: string; content: string }>
): ProjectAnalysisReport {
  if (Array.isArray(files) && files.length > 0) {
    syncFilesToWorkspace(uid, projectId, files);
  }
  const projectDir = resolveProjectDir(uid, projectId);
  const entries = collectFilesRecursively(projectDir, projectDir);

  let totalBytes = 0;
  let totalLines = 0;
  const languages: Record<string, number> = {};
  const emptyFiles: string[] = [];
  const todoMatches: Array<{ path: string; line: number; snippet: string }> = [];
  const warnings: string[] = [];

  const relSet = new Set(entries.map((e) => e.rel.replace(/\\/g, '/')));

  for (const entry of entries) {
    const rel = entry.rel.replace(/\\/g, '/');
    const ext = path.extname(rel).replace(/^\./, '').toLowerCase() || 'autre';
    languages[ext] = (languages[ext] || 0) + 1;

    const raw = fs.readFileSync(entry.full, 'utf-8');
    const bytes = Buffer.byteLength(raw, 'utf-8');
    totalBytes += bytes;
    const lines = raw.split(/\r?\n/);
    totalLines += lines.length;

    if (!raw.trim()) {
      emptyFiles.push(rel);
      continue;
    }

    if (todoMatches.length < 25) {
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        if (/\b(TODO|FIXME)\b/.test(line) || /\bonClick=\{?\(\)\s*=>\s*\{\s*\}\}?/.test(line)) {
          todoMatches.push({ path: rel, line: i + 1, snippet: line.trim().slice(0, 120) });
          if (todoMatches.length >= 25) break;
        }
      }
    }
  }

  const features = {
    hasPackageJson: relSet.has('package.json'),
    hasPreviewHtml: relSet.has('preview/index.html') || relSet.has('index.html'),
    hasReactApp: relSet.has('src/App.tsx') || relSet.has('src/App.jsx'),
    hasAndroidManifest: [...relSet].some((p) => p.endsWith('AndroidManifest.xml')),
    hasApkWorkflow: relSet.has('.github/workflows/build-apk.yml'),
    hasBackend: [...relSet].some((p) => p.startsWith('server') || p.includes('/api/')),
  };

  if (entries.length === 0) warnings.push('Aucun fichier présent dans ce projet.');
  if (!features.hasPreviewHtml && entries.length > 0) {
    warnings.push('Aucun fichier index.html ou preview/index.html détecté pour l’aperçu web.');
  }
  if (emptyFiles.length > 0) {
    warnings.push(`${emptyFiles.length} fichier(s) vide(s) détecté(s).`);
  }
  if (todoMatches.length > 0) {
    warnings.push(`${todoMatches.length} TODO/stub(s) ou gestionnaire vide(s) détecté(s).`);
  }

  return {
    fileCount: entries.length,
    totalBytes,
    totalLines,
    languages,
    features,
    warnings,
    emptyFiles,
    todoMatches,
  };
}

export function isPrivateOrLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().trim().replace(/^\[|\]$/g, '');
  if (!lower) return true;
  if (
    lower === 'localhost' ||
    lower === 'metadata.google.internal' ||
    lower === 'metadata' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower.endsWith('.localhost')
  ) {
    return true;
  }

  const ipVersion = net.isIP(lower);
  if (ipVersion === 4) {
    const parts = lower.split('.').map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }

  if (ipVersion === 6) {
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
    if (lower.startsWith('fe80:')) return true;
    if (lower.startsWith('::ffff:')) {
      return isPrivateOrLoopbackHost(lower.slice(7));
    }
    return false;
  }

  // Block integer-encoded IPv4 strings like http://2130706433
  if (/^\d+$/.test(lower) || /^0x[0-9a-f]+$/i.test(lower)) {
    return true;
  }

  return false;
}

export async function checkHostedSiteHealth(
  slug: string,
  externalUrl?: string,
  localPort = Number(process.env.PORT) || 3000
): Promise<{
  slug: string;
  runtimeStatus: HostingRuntimeStatus;
  online: boolean;
  httpStatus: number;
  latencyMs: number;
  fileCount: number;
  totalBytes: number;
  checkedUrl: string;
  message: string;
}> {
  const safeSlug = sanitizeSlug(slug);
  const state = getPublishedSiteState(safeSlug);
  const siteDir = path.resolve(PUBLISHED_ROOT, safeSlug);
  const stats =
    siteDir.startsWith(PUBLISHED_ROOT + path.sep) && fs.existsSync(siteDir)
      ? measureDirRecursive(siteDir)
      : { files: 0, bytes: 0 };

  let targetUrl = `http://127.0.0.1:${localPort}/app/${safeSlug}`;
  let checkedLabel = `/app/${safeSlug}`;

  if (externalUrl && externalUrl.trim()) {
    try {
      const parsed = new URL(externalUrl.trim());
      if (parsed.protocol === 'https:' && !isPrivateOrLoopbackHost(parsed.hostname)) {
        // Only probe external HTTPS URL if it's NOT our own /app/:slug (use loopback for self-check)
        if (!parsed.pathname.startsWith(`/app/${safeSlug}`)) {
          targetUrl = parsed.toString();
          checkedLabel = parsed.origin + parsed.pathname;
        }
      }
    } catch {
      // Keep local loopback self-check
    }
  }

  const start = Date.now();
  try {
    const resp = await fetch(targetUrl, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(7000),
    });
    const latencyMs = Date.now() - start;
    const online = resp.status >= 200 && resp.status < 400;
    const message =
      state.status === 'suspended'
        ? `Site suspendu (HTTP ${resp.status} maintenance active)`
        : online
          ? `En ligne (HTTP ${resp.status} · ${latencyMs} ms)`
          : `Réponse anormale (HTTP ${resp.status})`;

    return {
      slug: safeSlug,
      runtimeStatus: state.status,
      online,
      httpStatus: resp.status,
      latencyMs,
      fileCount: stats.files,
      totalBytes: stats.bytes,
      checkedUrl: checkedLabel,
      message,
    };
  } catch (err) {
    return {
      slug: safeSlug,
      runtimeStatus: state.status,
      online: false,
      httpStatus: 0,
      latencyMs: Date.now() - start,
      fileCount: stats.files,
      totalBytes: stats.bytes,
      checkedUrl: checkedLabel,
      message: err instanceof Error ? err.message : 'Site injoignable.',
    };
  }
}

export async function probeManagedApiConnection(params: {
  baseUrl: string;
  envVarName: string;
  authHeaderType: 'bearer' | 'api-key' | 'none';
}): Promise<{
  configured: boolean;
  online: boolean;
  status: number;
  latencyMs: number;
  message: string;
}> {
  let parsed: URL;
  try {
    parsed = new URL(params.baseUrl.trim());
  } catch {
    throw new Error('URL de base invalide.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Seules les URL HTTPS publiques sont autorisées.');
  }

  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    throw new Error('Adresse locale, privée ou métadonnées cloud bloquée (sécurité SSRF).');
  }

  const cleanEnv = (params.envVarName || '').trim();
  if (cleanEnv && !/^[A-Z][A-Z0-9_]{1,63}$/.test(cleanEnv)) {
    throw new Error('Nom de variable d’environnement invalide.');
  }

  const secretValue = cleanEnv ? process.env[cleanEnv]?.trim() : undefined;
  const configured = params.authHeaderType === 'none' || !cleanEnv || Boolean(secretValue);

  const headers: Record<string, string> = {
    'User-Agent': 'ASSANE-AI-Hosting-Probe/1.0',
  };
  if (secretValue) {
    if (params.authHeaderType === 'bearer') {
      headers.Authorization = `Bearer ${secretValue}`;
    } else if (params.authHeaderType === 'api-key') {
      headers['x-api-key'] = secretValue;
    }
  }

  const start = Date.now();
  try {
    let resp = await fetch(parsed.toString(), {
      method: 'HEAD',
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(7000),
    });

    if (resp.status === 405 || resp.status === 501) {
      resp = await fetch(parsed.toString(), {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: AbortSignal.timeout(7000),
      });
    }

    const latencyMs = Date.now() - start;
    const online = resp.status >= 200 && resp.status < 500;
    const authNote = !configured
      ? ` (Variable serveur ${cleanEnv} absente — test sans authentification)`
      : '';
    return {
      configured,
      online,
      status: resp.status,
      latencyMs,
      message: `HTTP ${resp.status} en ${latencyMs} ms${authNote}`,
    };
  } catch (err) {
    return {
      configured,
      online: false,
      status: 0,
      latencyMs: Date.now() - start,
      message: err instanceof Error ? err.message : 'Erreur réseau lors du test.',
    };
  }
}

export function resolvePublicOriginFromRequest(req: {
  protocol?: string;
  get: (name: string) => string | undefined;
}): string {
  const configuredAppUrl = process.env.APP_URL?.trim();
  if (configuredAppUrl && configuredAppUrl !== 'MY_APP_URL') {
    try {
      const parsed = new URL(configuredAppUrl);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.origin;
      }
    } catch {
      // Fallback to request headers
    }
  }

  const forwardedProto = req.get('x-forwarded-proto')?.split(',')[0]?.trim();
  const proto = forwardedProto || req.protocol || 'https';
  const host = req.get('x-forwarded-host')?.split(',')[0]?.trim() || req.get('host') || 'localhost:3000';
  return `${proto}://${host}`;
}
