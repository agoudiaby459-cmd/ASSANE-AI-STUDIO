'use strict';
// Prototype LOCAL : shell libre = exécution de code arbitraire. Rester en localhost.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const PORT = Number(process.env.PORT || 4173);
const ROOT = path.resolve(process.env.WORKSPACE || path.join(__dirname, 'workspace'));
const MAX_OUTPUT = 100_000;
const TIMEOUT_MS = Math.min(Number(process.env.COMMAND_TIMEOUT_MS || 60_000), 300_000);
fs.mkdirSync(ROOT, { recursive: true });
function safePath(relative = '.') {
  const target = path.resolve(ROOT, String(relative));
  if (target !== ROOT && !target.startsWith(ROOT + path.sep)) throw new Error('Chemin hors du workspace refusé.');
  return target;
}
function send(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(value));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', d => { body += d; if (body.length > 32_000) { reject(new Error('Requête trop volumineuse')); req.destroy(); } });
    req.on('end', () => { try { resolve(JSON.parse(body || '{}')); } catch { reject(new Error('JSON invalide')); } });
  });
}
function run(command, cwd = '.') {
  if (typeof command !== 'string' || !command.trim() || command.length > 8_000) throw new Error('Commande absente ou trop longue.');
  const dir = safePath(cwd);
  if (!fs.statSync(dir).isDirectory()) throw new Error('Le dossier courant est invalide.');
  return new Promise(resolve => {
    // Exécution libre avec le workspace comme cwd, mais non confinée au niveau OS.
    const child = spawn(command, { cwd: dir, shell: true, detached: process.platform !== 'win32', env: { ...process.env, PWD: dir, CI: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', settled = false, timedOut = false;
    const timer = setTimeout(() => { timedOut = true; try { if (child.pid && process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL'); } catch {} }, TIMEOUT_MS);
    child.stdout.on('data', d => { stdout = (stdout + d.toString()).slice(-MAX_OUTPUT); });
    child.stderr.on('data', d => { stderr = (stderr + d.toString()).slice(-MAX_OUTPUT); });
    const finish = result => { if (!settled) { settled = true; clearTimeout(timer); resolve({ ...result, stdout, stderr, timedOut, cwd: dir }); } };
    child.on('error', e => finish({ ok: false, exitCode: -1, error: e.message }));
    child.on('close', code => finish({ ok: code === 0 && !timedOut, exitCode: code }));
  });
}
function inspect(relative = '.') {
  const target = safePath(relative), st = fs.statSync(target);
  if (st.isDirectory()) return { path: relative, kind: 'directory', entries: fs.readdirSync(target, { withFileTypes: true }).slice(0, 500).map(e => ({ name: e.name, kind: e.isDirectory() ? 'directory' : 'file' })) };
  if (st.size > 300_000) throw new Error('Fichier trop volumineux pour l’inspection inline.');
  return { path: relative, kind: 'file', size: st.size, content: fs.readFileSync(target, 'utf8') };
}
async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(fs.readFileSync(path.join(__dirname, 'public/index.html'))); }
  if (req.method === 'GET' && url.pathname === '/api/health') return send(res, 200, { ok: true, workspace: ROOT, freeShell: true, deployConfigured: Boolean(process.env.DEPLOY_COMMAND), timeoutMs: TIMEOUT_MS });
  if (req.method === 'POST') {
    try {
      const body = await readBody(req);
      if (url.pathname === '/api/terminal' || url.pathname === '/api/run') return send(res, 200, await run(body.command, body.cwd));
      if (url.pathname === '/api/inspect') return send(res, 200, inspect(body.path || '.'));
      if (url.pathname === '/api/test') return send(res, 200, await run('npm test', body.cwd));
      if (url.pathname === '/api/build') return send(res, 200, await run('npm run build', body.cwd));
      if (url.pathname === '/api/deploy') {
        const build = await run('npm run build', body.cwd);
        if (!build.ok) return send(res, 400, { ok: false, stage: 'build', build });
        if (!process.env.DEPLOY_COMMAND) return send(res, 501, { ok: false, stage: 'adapter-required', build, message: 'Build réussi, mais DEPLOY_COMMAND n’est pas configurée côté serveur. Configure-la selon ton hébergeur.' });
        const deployment = await run(process.env.DEPLOY_COMMAND, body.cwd);
        return send(res, deployment.ok ? 200 : 502, { ok: deployment.ok, stage: 'deploy', deploymentId: crypto.randomUUID(), build, deployment });
      }
      return send(res, 404, { error: 'Route inconnue' });
    } catch (e) { return send(res, 400, { error: e.message }); }
  }
  send(res, 404, { error: 'Route inconnue' });
}
http.createServer((req, res) => handle(req, res).catch(e => send(res, 500, { error: e.message })))
  .listen(PORT, '127.0.0.1', () => console.log(`ASSANE AI local tools: http://127.0.0.1:${PORT}\nWorkspace: ${ROOT}\nFree shell enabled (local only)`));
