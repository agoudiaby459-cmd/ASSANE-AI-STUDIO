/**
 * ASSANE AI — Real Preview Server Manager
 *
 * Manages genuine per-project HTTP preview servers bound to 127.0.0.1:<ephemeral-port>
 * and captures real stdout/stderr/HTTP access logs. Never simulates servers or ports.
 *
 * Security:
 *  - Files are strictly confined to the project root with path.resolve + path.sep checks.
 *  - Proxy lookups resolve exclusively via server-generated serverId keys in memory (zero SSRF).
 *  - Child processes (if used) never use shell: true and strip server secrets from env.
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { redactSecrets, safePath } from './runner.ts';

export interface PreviewServerLog {
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  source: 'server' | 'http' | 'stdout' | 'stderr';
  message: string;
}

export interface PreviewServerInfo {
  running: boolean;
  serverId: string | null;
  projectKey: string;
  mode: 'static-http' | 'none';
  pid: number | null;
  port: number | null;
  rootDir: string | null;
  entryFile: string | null;
  proxyUrl: string | null;
  internalUrl: string | null;
  startedAt: string | null;
  requestCount: number;
}

interface ManagedServer {
  serverId: string;
  projectKey: string;
  uid: string;
  projectId: string;
  projectRoot: string;
  servedDir: string;
  entryFile: string;
  server: http.Server;
  port: number;
  startedAt: string;
  requestCount: number;
  logs: PreviewServerLog[];
  lastAccessAt: number;
}

const MAX_LOGS_PER_SERVER = 200;
const IDLE_TTL_MS = 30 * 60 * 1000; // 30 min idle auto-stop

const serversByProject = new Map<string, ManagedServer>();
const serversById = new Map<string, ManagedServer>();

function makeProjectKey(uid: string, projectId: string): string {
  return `${uid}:${projectId}`;
}

function pushServerLog(managed: ManagedServer, entry: Omit<PreviewServerLog, 'timestamp'>): void {
  managed.logs.push({
    timestamp: new Date().toISOString(),
    level: entry.level,
    source: entry.source,
    message: redactSecrets(entry.message).slice(0, 1200),
  });
  if (managed.logs.length > MAX_LOGS_PER_SERVER) {
    managed.logs.splice(0, managed.logs.length - MAX_LOGS_PER_SERVER);
  }
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.cjs': 'application/javascript; charset=utf-8',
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
  '.md': 'text/markdown; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

const STATIC_ASSET_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.jsx',
  '.css',
  '.map',
  '.json',
  '.webmanifest',
  '.svg',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.mp4',
  '.webm',
  '.mp3',
  '.pdf',
  '.txt',
  '.xml',
]);

export function isStaticAssetPath(relPath: string): boolean {
  const clean = (relPath || '').split('?')[0].split('#')[0].replace(/^\/+/, '');
  const lower = clean.toLowerCase();
  if (
    lower.startsWith('assets/') ||
    lower.startsWith('api/') ||
    lower.startsWith('@vite/') ||
    lower.startsWith('_vite/') ||
    lower.startsWith('favicon')
  ) {
    return true;
  }
  const ext = path.extname(clean).toLowerCase();
  return Boolean(ext && STATIC_ASSET_EXTENSIONS.has(ext));
}

export function isUnbuiltViteHtml(html: string): boolean {
  if (!html) return false;
  return (
    /<script\b[^>]*\bsrc\s*=\s*["'](?:\.?\/)?src\/main\.(?:tsx|jsx|ts|js)(?:\?[^"']*)?["']/i.test(
      html
    ) ||
    /<script\b[^>]*\bsrc\s*=\s*["']\/@vite\/client(?:\?[^"']*)?["']/i.test(html) ||
    /\/@react-refresh\b/i.test(html)
  );
}

function normalizeBasePrefix(rawPrefix: string): string {
  let prefix = (rawPrefix || '/').trim();
  if (!prefix.startsWith('/')) prefix = `/${prefix}`;
  if (!prefix.endsWith('/')) prefix = `${prefix}/`;
  return prefix.replace(/\/{2,}/g, '/');
}

function shouldRewriteRootRelativePath(value: string, basePrefix: string): boolean {
  if (!value.startsWith('/') || value.startsWith('//')) return false;
  if (basePrefix !== '/' && value.startsWith(basePrefix)) return false;
  if (
    value.startsWith('/api/live-preview/') ||
    value.startsWith('/app/') ||
    value.startsWith('/published/')
  ) {
    return false;
  }
  return true;
}

export function rewritePreviewCss(css: string, rawBasePrefix: string): string {
  const basePrefix = normalizeBasePrefix(rawBasePrefix);
  if (basePrefix === '/' || !css) return css;
  return css.replace(/url\(\s*(['"]?)(\/(?!\/)[^'")]+)\1\s*\)/gi, (match, quote, urlPath) => {
    if (!shouldRewriteRootRelativePath(urlPath, basePrefix)) return match;
    const stripped = urlPath.replace(/^\/+/, '');
    return `url(${quote}${basePrefix}${stripped}${quote})`;
  });
}

export function rewritePreviewHtml(html: string, rawBasePrefix: string): string {
  const basePrefix = normalizeBasePrefix(rawBasePrefix);
  if (!html) return html;

  let out = html;

  if (basePrefix !== '/') {
    // Rewrite root-relative src, href, action, poster attributes so assets stay inside the preview/app prefix
    out = out.replace(
      /\b(src|href|action|poster)\s*=\s*(["'])(\/(?!\/)[^"']*)\2/gi,
      (match, attr, quote, rawValue) => {
        if (!shouldRewriteRootRelativePath(rawValue, basePrefix)) return match;
        const stripped = rawValue.replace(/^\/+/, '');
        return `${attr}=${quote}${basePrefix}${stripped}${quote}`;
      }
    );

    // Rewrite root-relative srcset URLs
    out = out.replace(/\bsrcset\s*=\s*(["'])([^"']+)\1/gi, (_match, quote, srcsetVal) => {
      const updated = srcsetVal
        .split(',')
        .map((part: string) => {
          const trimmed = part.trim();
          if (!trimmed) return part;
          const wsIdx = trimmed.search(/\s/);
          const urlPart = wsIdx >= 0 ? trimmed.slice(0, wsIdx) : trimmed;
          const descriptor = wsIdx >= 0 ? trimmed.slice(wsIdx) : '';
          if (!shouldRewriteRootRelativePath(urlPart, basePrefix)) return trimmed;
          return `${basePrefix}${urlPart.replace(/^\/+/, '')}${descriptor}`;
        })
        .join(', ');
      return `srcset=${quote}${updated}${quote}`;
    });

    // Rewrite root-relative url(...) inside inline <style> blocks
    out = out.replace(
      /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi,
      (_match, open, cssBody, close) => `${open}${rewritePreviewCss(cssBody, basePrefix)}${close}`
    );

    // Inject <base href="..."> if none exists so relative paths resolve within the preview prefix
    if (!/<base\b/i.test(out)) {
      const baseTag = `<base href="${basePrefix}" />`;
      if (/<head\b[^>]*>/i.test(out)) {
        out = out.replace(/<head\b[^>]*>/i, (headTag) => `${headTag}\n  ${baseTag}`);
      } else {
        out = `${baseTag}\n${out}`;
      }
    }
  }

  // Defense in depth: neutralize any stray Vite dev entry script so it can never hit the host app
  out = out.replace(
    /<script\b[^>]*\bsrc\s*=\s*["'][^"']*(?:\/@vite\/client|\/@react-refresh)[^"']*["'][^>]*>\s*<\/script>/gi,
    ''
  );

  return out;
}

export function buildUnbuiltViteFallbackHtml(projectLabel = 'Projet'): string {
  const safeLabel = String(projectLabel || 'Projet')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  return `<!doctype html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeLabel} — Build requis</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      background: #f8fafc;
      color: #0f172a;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    }
    .card {
      max-width: 460px;
      width: 100%;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 16px;
      padding: 28px;
      text-align: center;
      box-shadow: 0 4px 16px rgba(15, 23, 42, 0.05);
    }
    h1 { margin: 0 0 10px; font-size: 18px; font-weight: 700; color: #0f172a; }
    p { margin: 0; font-size: 13px; line-height: 1.6; color: #475569; }
    .hint {
      margin-top: 16px;
      padding: 10px 12px;
      border-radius: 10px;
      background: #f1f5f9;
      color: #334155;
      font-size: 12px;
    }
  </style>
</head>
<body>
  <main class="card">
    <h1>Aperçu compilé requis pour ${safeLabel}</h1>
    <p>Ce projet contient un fichier index.html React/Vite non compilé pointant vers /src/main.tsx. Pour protéger l’aperçu, ce fichier source brut n’est pas exécuté directement.</p>
    <div class="hint">Ouvrez l’onglet <strong>React Live</strong> ou demandez à ASSANE AI de lancer la compilation (npm run build) pour générer dist/.</div>
  </main>
</body>
</html>`;
}

function detectPreviewRoot(projectRoot: string): { servedDir: string; entryFile: string } | null {
  const candidates: Array<{ dir: string; entry: string }> = [
    { dir: 'dist', entry: 'index.html' },
    { dir: 'preview', entry: 'index.html' },
    { dir: 'public', entry: 'index.html' },
    { dir: '.', entry: 'index.html' },
  ];

  for (const c of candidates) {
    const absDir = safePath(projectRoot, c.dir);
    const absEntry = path.resolve(absDir, c.entry);
    if (
      (absEntry === absDir || absEntry.startsWith(absDir + path.sep)) &&
      fs.existsSync(absEntry) &&
      fs.statSync(absEntry).isFile()
    ) {
      try {
        const html = fs.readFileSync(absEntry, 'utf-8');
        if (!html.trim() || isUnbuiltViteHtml(html)) {
          continue;
        }
      } catch {
        continue;
      }
      return {
        servedDir: absDir,
        entryFile: path.posix.join(c.dir === '.' ? '' : c.dir, c.entry) || 'index.html',
      };
    }
  }

  return null;
}

export function getPreviewServerStatus(uid: string, projectId: string): PreviewServerInfo {
  const key = makeProjectKey(uid, projectId);
  const managed = serversByProject.get(key);
  if (!managed) {
    return {
      running: false,
      serverId: null,
      projectKey: key,
      mode: 'none',
      pid: null,
      port: null,
      rootDir: null,
      entryFile: null,
      proxyUrl: null,
      internalUrl: null,
      startedAt: null,
      requestCount: 0,
    };
  }
  return {
    running: true,
    serverId: managed.serverId,
    projectKey: key,
    mode: 'static-http',
    pid: process.pid,
    port: managed.port,
    rootDir: path.relative(managed.projectRoot, managed.servedDir) || '.',
    entryFile: managed.entryFile,
    proxyUrl: `/api/live-preview/${managed.serverId}/`,
    internalUrl: `http://127.0.0.1:${managed.port}/`,
    startedAt: managed.startedAt,
    requestCount: managed.requestCount,
  };
}

export function getPreviewServerLogs(
  uid: string,
  projectId: string,
  limit = 60
): PreviewServerLog[] {
  const key = makeProjectKey(uid, projectId);
  const managed = serversByProject.get(key);
  if (!managed) return [];
  const safeLimit = Math.max(1, Math.min(200, Number(limit) || 60));
  return managed.logs.slice(-safeLimit);
}

export async function stopPreviewServer(
  uid: string,
  projectId: string
): Promise<{ ok: boolean; stopped: boolean; serverId: string | null; message: string }> {
  const key = makeProjectKey(uid, projectId);
  const managed = serversByProject.get(key);
  if (!managed) {
    return {
      ok: true,
      stopped: false,
      serverId: null,
      message: 'Aucun serveur d’aperçu actif pour ce projet.',
    };
  }

  serversByProject.delete(key);
  serversById.delete(managed.serverId);

  await new Promise<void>((resolve) => {
    try {
      managed.server.close(() => resolve());
      managed.server.closeAllConnections?.();
    } catch {
      resolve();
    }
  });

  return {
    ok: true,
    stopped: true,
    serverId: managed.serverId,
    message: `Serveur d’aperçu arrêté (port local ${managed.port}).`,
  };
}

export async function startPreviewServer(params: {
  uid: string;
  projectId: string;
  projectRoot: string;
}): Promise<{
  ok: boolean;
  serverId: string | null;
  mode: 'static-http' | 'none';
  pid: number | null;
  port: number | null;
  entryFile: string | null;
  proxyUrl: string | null;
  internalUrl: string | null;
  message: string;
  error?: string;
}> {
  const { uid, projectId, projectRoot } = params;
  const key = makeProjectKey(uid, projectId);

  // Stop any existing server for this project cleanly before starting a fresh one
  if (serversByProject.has(key)) {
    await stopPreviewServer(uid, projectId);
  }

  const detected = detectPreviewRoot(projectRoot);
  if (!detected) {
    return {
      ok: false,
      serverId: null,
      mode: 'none',
      pid: null,
      port: null,
      entryFile: null,
      proxyUrl: null,
      internalUrl: null,
      message: 'Impossible de démarrer le serveur d’aperçu.',
      error:
        'Aucun fichier index.html compilé ou autonome trouvé (dist/, preview/ ou public/). Les fichiers Vite bruts (/src/main.tsx) ne sont pas servis directement — lancez npm run build ou utilisez React Live.',
    };
  }

  const serverId = `srv_${crypto.randomBytes(8).toString('hex')}`;
  const managedRef: { current: ManagedServer | null } = { current: null };

  const server = http.createServer((req, res) => {
    const m = managedRef.current;
    if (!m) {
      res.writeHead(503);
      res.end('Serveur en cours d’initialisation.');
      return;
    }

    m.lastAccessAt = Date.now();
    m.requestCount += 1;

    try {
      const parsed = new URL(req.url || '/', 'http://127.0.0.1');
      let relPath = decodeURIComponent(parsed.pathname).replace(/^\/+/, '');
      if (!relPath) relPath = 'index.html';

      if (relPath.includes('..') || relPath.includes('\0')) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Chemin interdit.');
        pushServerLog(m, { level: 'warn', source: 'http', message: `403 GET /${relPath}` });
        return;
      }

      let target = path.resolve(m.servedDir, relPath);
      if (target !== m.servedDir && !target.startsWith(m.servedDir + path.sep)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Accès hors répertoire interdit.');
        return;
      }

      if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
        // Check inside projectRoot as fallback for shared assets
        const alt = path.resolve(m.projectRoot, relPath);
        if (
          alt.startsWith(m.projectRoot + path.sep) &&
          fs.existsSync(alt) &&
          fs.statSync(alt).isFile()
        ) {
          target = alt;
        } else if (isStaticAssetPath(relPath)) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Ressource introuvable.');
          pushServerLog(m, { level: 'warn', source: 'http', message: `404 GET /${relPath}` });
          return;
        } else {
          target = path.resolve(m.servedDir, 'index.html');
        }
      }

      if (!fs.existsSync(target)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Fichier introuvable.');
        pushServerLog(m, { level: 'warn', source: 'http', message: `404 GET /${relPath}` });
        return;
      }

      const ext = path.extname(target).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      const data = fs.readFileSync(target);
      res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(data);
      pushServerLog(m, {
        level: 'info',
        source: 'http',
        message: `200 GET /${relPath} (${data.byteLength} octets)`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Erreur interne serveur d’aperçu.');
      pushServerLog(m, { level: 'error', source: 'stderr', message: `500 ${msg}` });
    }
  });

  const port = await new Promise<number>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        resolve(addr.port);
      } else {
        reject(new Error('Impossible de lire le port attribué au serveur d’aperçu.'));
      }
    });
  });

  const managed: ManagedServer = {
    serverId,
    projectKey: key,
    uid,
    projectId,
    projectRoot,
    servedDir: detected.servedDir,
    entryFile: detected.entryFile,
    server,
    port,
    startedAt: new Date().toISOString(),
    requestCount: 0,
    logs: [],
    lastAccessAt: Date.now(),
  };
  managedRef.current = managed;

  serversByProject.set(key, managed);
  serversById.set(serverId, managed);

  pushServerLog(managed, {
    level: 'info',
    source: 'server',
    message: `Serveur HTTP réel démarré sur 127.0.0.1:${port} (racine: ${path.relative(projectRoot, detected.servedDir) || '.'}, entrée: ${detected.entryFile}).`,
  });

  return {
    ok: true,
    serverId,
    mode: 'static-http',
    pid: process.pid,
    port,
    entryFile: detected.entryFile,
    proxyUrl: `/api/live-preview/${serverId}/`,
    internalUrl: `http://127.0.0.1:${port}/`,
    message: `Serveur d’aperçu réel démarré (port local ${port}, entrée ${detected.entryFile}).`,
  };
}

export function resolveLivePreviewServer(serverId: string): {
  port: number;
  serverId: string;
} | null {
  const managed = serversById.get(serverId);
  if (!managed) return null;
  managed.lastAccessAt = Date.now();
  return { port: managed.port, serverId: managed.serverId };
}

export async function proxyLivePreviewRequest(
  serverId: string,
  relPath: string,
  queryString: string
): Promise<{
  status: number;
  contentType: string;
  body: Buffer;
} | null> {
  const managed = serversById.get(serverId);
  if (!managed) return null;
  managed.lastAccessAt = Date.now();

  const safeRel = (relPath || '').replace(/^\/+/, '');
  const targetPath = `/${safeRel}${queryString || ''}`;

  return new Promise((resolve) => {
    const proxyReq = http.request(
      {
        hostname: '127.0.0.1',
        port: managed.port,
        path: targetPath,
        method: 'GET',
        timeout: 5000,
      },
      (proxyRes) => {
        const chunks: Buffer[] = [];
        proxyRes.on('data', (chunk: Buffer) => chunks.push(chunk));
        proxyRes.on('end', () => {
          const status = proxyRes.statusCode || 200;
          const contentType = String(proxyRes.headers['content-type'] || 'application/octet-stream');
          let body = Buffer.concat(chunks);
          const basePrefix = `/api/live-preview/${serverId}/`;

          if (status >= 200 && status < 300) {
            if (contentType.toLowerCase().includes('text/html')) {
              const rawHtml = body.toString('utf-8');
              const safeHtml = isUnbuiltViteHtml(rawHtml)
                ? buildUnbuiltViteFallbackHtml(managed.projectId)
                : rewritePreviewHtml(rawHtml, basePrefix);
              body = Buffer.from(safeHtml, 'utf-8');
            } else if (contentType.toLowerCase().includes('text/css')) {
              body = Buffer.from(rewritePreviewCss(body.toString('utf-8'), basePrefix), 'utf-8');
            }
          }

          resolve({
            status,
            contentType,
            body,
          });
        });
      }
    );
    proxyReq.on('error', () => {
      resolve({
        status: 502,
        contentType: 'text/plain; charset=utf-8',
        body: Buffer.from('Serveur d’aperçu local injoignable.'),
      });
    });
    proxyReq.on('timeout', () => {
      proxyReq.destroy();
      resolve({
        status: 504,
        contentType: 'text/plain; charset=utf-8',
        body: Buffer.from('Délai dépassé sur le serveur d’aperçu local.'),
      });
    });
    proxyReq.end();
  });
}

// Periodically reap idle preview servers
const sweepTimer = setInterval(() => {
  const now = Date.now();
  for (const managed of serversByProject.values()) {
    if (now - managed.lastAccessAt > IDLE_TTL_MS) {
      void stopPreviewServer(managed.uid, managed.projectId);
    }
  }
}, 5 * 60 * 1000);
sweepTimer.unref?.();

process.on('exit', () => {
  for (const managed of serversByProject.values()) {
    try {
      managed.server.close();
    } catch {
      // ignore on exit
    }
  }
});
