import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  AssanePlaywrightBrowser,
  assertLocalPreviewUrl,
  getPlaywrightAvailability,
} from '../server/playwrightBrowser.ts';
import { runCollaborativeAgents } from '../server/collaborativeAgents.ts';

let server: http.Server;
let baseUrl = '';

const GOOD_HTML = `<!doctype html>
<html lang="fr">
  <head><meta charset="utf-8"><title>ASSANE Test OK</title></head>
  <body>
    <h1>Bienvenue sur ASSANE</h1>
    <h2>Aperçu interactif</h2>
    <input id="name-input" type="text" placeholder="Votre nom" />
    <button id="greet-btn" type="button">Saluer</button>
    <p id="result">En attente</p>
    <a href="/about">À propos</a>
    <script>
      document.getElementById('greet-btn').addEventListener('click', () => {
        const val = document.getElementById('name-input').value || 'Anonyme';
        document.getElementById('result').textContent = 'Bonjour ' + val;
      });
    </script>
  </body>
</html>`;

const BROKEN_HTML = `<!doctype html>
<html lang="fr">
  <head><meta charset="utf-8"><title>ASSANE Test Erreurs</title></head>
  <body>
    <h1>Page avec erreurs volontaires</h1>
    <script>
      console.error('Console boom volontaire');
      fetch('/missing-404').catch(() => {});
      fetch('https://example.invalid/blocked-ssrf').catch(() => {});
      setTimeout(() => {
        throw new ReferenceError('variableInexistante is not defined');
      }, 20);
    </script>
  </body>
</html>`;

before(async () => {
  server = http.createServer((req, res) => {
    if (req.url === '/ok') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(GOOD_HTML);
      return;
    }
    if (req.url === '/broken') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(BROKEN_HTML);
      return;
    }
    if (req.url === '/about') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><title>À propos</title><h1>Page à propos</h1>');
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Introuvable');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('ASSANE real Playwright Chromium E2E tests', () => {
  it('detects installed Playwright package and executable Chromium binary', async () => {
    const avail = await getPlaywrightAvailability();
    assert.equal(avail.packageInstalled, true);
    assert.equal(avail.available, true, `Chromium non disponible : ${avail.error || ''}`);
    assert.ok(avail.executablePath && avail.executablePath.length > 0);
  });

  it('rejects external URLs, metadata IPs, and URLs with credentials (SSRF guard)', () => {
    assert.throws(() => assertLocalPreviewUrl('https://google.com'));
    assert.throws(() => assertLocalPreviewUrl('http://169.254.169.254/latest/meta-data/'));
    assert.throws(() => assertLocalPreviewUrl('http://user:pass@127.0.0.1:3000/'));
    assert.throws(() => assertLocalPreviewUrl('file:///etc/passwd'));
    assert.doesNotThrow(() => assertLocalPreviewUrl('http://127.0.0.1:3000/'));
    assert.doesNotThrow(() => assertLocalPreviewUrl('http://localhost:3000/ok'));
  });

  it('inspects a valid local page with real DOM, zero issues, PNG screenshot, and interaction', async () => {
    const browser = new AssanePlaywrightBrowser();
    try {
      const report = await browser.inspect(`${baseUrl}/ok`, {
        screenshot: true,
        width: 1280,
        height: 720,
      });
      assert.equal(report.ok, true, `Issues inattendues: ${JSON.stringify(report.issues)}`);
      assert.equal(report.title, 'ASSANE Test OK');
      assert.deepEqual(report.viewport, { width: 1280, height: 720 });
      assert.ok(report.headings.includes('Bienvenue sur ASSANE'));
      assert.ok(report.buttons.includes('Saluer'));
      assert.equal(report.inputs, 1);
      assert.equal(report.issues.length, 0);
      assert.ok(report.screenshotBase64 && report.screenshotBase64.length > 500);

      // Verify PNG magic signature (89 50 4E 47 0D 0A 1A 0A)
      const pngBytes = Buffer.from(report.screenshotBase64, 'base64');
      assert.equal(pngBytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');

      // Real interactive fill + click + navigation
      await browser.fill('#name-input', 'Assane');
      await browser.click('#greet-btn');
      await browser.navigate(`${baseUrl}/about`);
      const about = await browser.inspect(`${baseUrl}/about`, { screenshot: false });
      assert.equal(about.title, 'À propos');
      assert.ok(about.headings.includes('Page à propos'));
    } finally {
      await browser.close();
    }
  });

  it('detects console errors, uncaught JS pageerror, HTTP 404, and blocks non-local fetch (SSRF)', async () => {
    const browser = new AssanePlaywrightBrowser();
    try {
      const report = await browser.inspect(`${baseUrl}/broken`, {
        screenshot: true,
        width: 1024,
        height: 768,
      });
      assert.equal(report.ok, false);
      const types = new Set(report.issues.map((i) => i.type));
      assert.ok(types.has('console'), `console error manquant: ${JSON.stringify(report.issues)}`);
      assert.ok(types.has('pageerror'), `pageerror manquant: ${JSON.stringify(report.issues)}`);
      assert.ok(types.has('http'), `HTTP 404 manquant: ${JSON.stringify(report.issues)}`);
      assert.ok(types.has('requestfailed'), `requestfailed SSRF manquant: ${JSON.stringify(report.issues)}`);
      assert.ok(report.issues.some((i) => i.message.includes('variableInexistante')));
      assert.ok(report.issues.some((i) => i.message.includes('HTTP 404')));
      assert.ok(report.screenshotBase64 && report.screenshotBase64.length > 500);
    } finally {
      await browser.close();
    }
  });

  it('connects real Playwright results into collaborative agents (blocks downstream tasks on failure)', async () => {
    const runWithTarget = async (path: string) => {
      return runCollaborativeAgents({
        missionId: `pw_collab_${path.replace(/\W/g, '')}`,
        userRequest: 'Tester le site web',
        projectRoot: '/tmp/project',
        executeAgent: async ({ role }) => {
          if (role !== 'browser') {
            return { success: true, summary: `${role} ok` };
          }
          const browser = new AssanePlaywrightBrowser();
          try {
            const insp = await browser.inspect(`${baseUrl}${path}`, { screenshot: false });
            return {
              success: insp.ok,
              summary: insp.ok
                ? `Playwright OK : ${insp.title}`
                : `Playwright erreurs : ${insp.issues.length}`,
              findings: insp.issues.map((i) => `${i.type}: ${i.message}`),
              verification: [`Playwright ${insp.viewport.width}x${insp.viewport.height}: ok=${insp.ok}`],
              error: insp.ok ? undefined : `Erreurs navigateur détectées (${insp.issues.length})`,
            };
          } finally {
            await browser.close();
          }
        },
      });
    };

    const okReport = await runWithTarget('/ok');
    assert.equal(okReport.status, 'completed');
    assert.equal(okReport.failedTasks.length, 0);
    assert.equal(okReport.blockedTasks.length, 0);

    const failReport = await runWithTarget('/broken');
    assert.equal(failReport.status, 'partial');
    assert.ok(failReport.failedTasks.includes('browser'));
    assert.ok(failReport.blockedTasks.includes('debug'));
    assert.ok(failReport.blockedTasks.includes('review'));
  });
});
