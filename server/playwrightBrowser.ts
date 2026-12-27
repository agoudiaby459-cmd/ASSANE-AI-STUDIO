/**
 * ASSANE server-side Playwright browser for trusted local preview URLs only.
 * Enforces strict loopback SSRF isolation, no persistent profile/cookies,
 * disabled downloads, and dynamic resolution of pre-installed Chromium binaries.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Browser, BrowserContext, Page } from 'playwright';

export interface BrowserIssue {
  type: 'console' | 'pageerror' | 'requestfailed' | 'http';
  message: string;
  url?: string;
}

export interface BrowserInspection {
  ok: boolean;
  url: string;
  title: string;
  viewport: { width: number; height: number };
  headings: string[];
  links: string[];
  buttons: string[];
  inputs: number;
  issues: BrowserIssue[];
  screenshotBase64?: string;
  executablePath?: string;
  durationMs: number;
}

export interface PlaywrightAvailability {
  available: boolean;
  packageInstalled: boolean;
  executablePath: string | null;
  browsersPath: string | null;
  error?: string;
}

const APPROVED_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

const SECURE_CHROMIUM_ARGS = [
  '--no-sandbox',
  '--disable-setuid-sandbox',
  '--disable-dev-shm-usage',
  '--disable-gpu',
  '--disable-extensions',
  '--disable-background-networking',
  '--disable-sync',
  '--disable-translate',
  '--no-first-run',
  '--mute-audio',
];

function isFileExecutable(filePath: string): boolean {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function scanBrowsersDir(rootDir: string): string | null {
  if (!rootDir || !fs.existsSync(rootDir)) return null;
  let entries: string[];
  try {
    entries = fs.readdirSync(rootDir).sort().reverse();
  } catch {
    return null;
  }
  const candidates: string[] = [];
  for (const entry of entries) {
    const base = path.join(rootDir, entry);
    candidates.push(
      path.join(base, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
      path.join(base, 'chrome-linux64', 'chrome'),
      path.join(base, 'chrome-linux', 'chrome'),
      path.join(base, 'chrome-headless-shell'),
      path.join(base, 'chrome')
    );
  }
  candidates.push(
    path.join(rootDir, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
    path.join(rootDir, 'chrome-linux64', 'chrome')
  );
  for (const candidate of candidates) {
    if (isFileExecutable(candidate)) return candidate;
  }
  return null;
}

/** Resolves a working Chromium executable without unnecessary downloads. */
export function resolveChromiumExecutablePath(defaultExecutablePath?: string): string | null {
  const explicit = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim();
  if (explicit && isFileExecutable(explicit)) return explicit;

  if (defaultExecutablePath && isFileExecutable(defaultExecutablePath)) {
    return defaultExecutablePath;
  }

  const envDir = process.env.PLAYWRIGHT_BROWSERS_PATH?.trim();
  const searchDirs = [
    ...(envDir && envDir !== '0' ? [envDir] : []),
    '/ms-playwright',
    path.join(os.homedir(), '.cache', 'ms-playwright'),
    '/root/.cache/ms-playwright',
  ];
  for (const dir of searchDirs) {
    const found = scanBrowsersDir(dir);
    if (found) return found;
  }

  const systemPaths = [
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
  ];
  for (const sysPath of systemPaths) {
    if (isFileExecutable(sysPath)) return sysPath;
  }

  return null;
}

export async function getPlaywrightAvailability(): Promise<PlaywrightAvailability> {
  const browsersPath = process.env.PLAYWRIGHT_BROWSERS_PATH?.trim() || null;
  try {
    const pw = await import('playwright');
    const defaultPath = pw.chromium.executablePath();
    const resolved = resolveChromiumExecutablePath(defaultPath);
    if (!resolved) {
      return {
        available: false,
        packageInstalled: true,
        executablePath: null,
        browsersPath,
        error: 'Paquet playwright installé mais aucun binaire Chromium exécutable trouvé.',
      };
    }
    return {
      available: true,
      packageInstalled: true,
      executablePath: resolved,
      browsersPath,
    };
  } catch (err) {
    return {
      available: false,
      packageInstalled: false,
      executablePath: null,
      browsersPath,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function assertLocalPreviewUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('URL d’aperçu invalide.');
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('Seules les URL HTTP(S) sont acceptées.');
  }
  const host = url.hostname.toLowerCase();
  if (!APPROVED_HOSTS.has(host)) {
    throw new Error('Playwright est limité aux aperçus locaux autorisés.');
  }
  if (url.username || url.password) {
    throw new Error('Les identifiants intégrés dans l’URL sont interdits.');
  }
  return url;
}

export class AssanePlaywrightBrowser {
  private browser?: Browser;
  private context?: BrowserContext;
  private page?: Page;
  private executablePath?: string;
  private issues: BrowserIssue[] = [];

  async start(): Promise<void> {
    if (this.browser) return;
    const { chromium } = await import('playwright');
    const defaultPath = chromium.executablePath();
    const resolved = resolveChromiumExecutablePath(defaultPath);
    if (!resolved) {
      throw new Error(
        'Aucun binaire Chromium exécutable détecté. Installez Chromium via `npx playwright install chromium` ou configurez PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH.'
      );
    }
    this.executablePath = resolved;
    this.browser = await chromium.launch({
      headless: true,
      executablePath: resolved,
      args: SECURE_CHROMIUM_ARGS,
    });
    this.context = await this.browser.newContext({
      viewport: { width: 1440, height: 900 },
      ignoreHTTPSErrors: false,
      acceptDownloads: false,
      serviceWorkers: 'block',
      javaScriptEnabled: true,
    });
    this.page = await this.context.newPage();

    // Block redirects, subresources and fetches to non-loopback destinations (SSRF defense).
    await this.page.route('**/*', async (route) => {
      const raw = route.request().url();
      if (/^(data:|blob:|about:)/i.test(raw)) {
        await route.continue();
        return;
      }
      try {
        const target = new URL(raw);
        const local = APPROVED_HOSTS.has(target.hostname.toLowerCase());
        if (local && (target.protocol === 'http:' || target.protocol === 'https:')) {
          await route.continue();
        } else {
          await route.abort('blockedbyclient');
        }
      } catch {
        await route.abort('blockedbyclient');
      }
    });

    this.page.on('console', (msg) => {
      if (msg.type() === 'error') {
        this.push({
          type: 'console',
          message: msg.text().slice(0, 1000),
          url: msg.location().url,
        });
      }
    });
    this.page.on('pageerror', (err) => {
      this.push({ type: 'pageerror', message: err.message.slice(0, 1000) });
    });
    this.page.on('requestfailed', (req) => {
      this.push({
        type: 'requestfailed',
        message: (req.failure()?.errorText || 'Échec réseau').slice(0, 500),
        url: req.url(),
      });
    });
    this.page.on('response', (res) => {
      if (res.status() >= 400) {
        this.push({ type: 'http', message: `HTTP ${res.status()}`, url: res.url() });
      }
    });
  }

  private push(issue: BrowserIssue): void {
    if (this.issues.length < 200) this.issues.push(issue);
  }

  private getPage(): Page {
    if (!this.page) throw new Error('Le navigateur Playwright n’est pas démarré.');
    return this.page;
  }

  async inspect(
    rawUrl: string,
    options: { screenshot?: boolean; width?: number; height?: number } = {}
  ): Promise<BrowserInspection> {
    const url = assertLocalPreviewUrl(rawUrl);
    await this.start();
    const page = this.getPage();
    this.issues = [];
    const width = Math.max(320, Math.min(1920, options.width || 1440));
    const height = Math.max(568, Math.min(1400, options.height || 900));
    await page.setViewportSize({ width, height });
    const started = Date.now();
    const response = await page
      .goto(url.toString(), { waitUntil: 'networkidle', timeout: 30000 })
      .catch(async () => page.goto(url.toString(), { waitUntil: 'domcontentloaded', timeout: 20000 }));
    await page.waitForTimeout(350);
    const data = await page.evaluate(() => ({
      title: document.title,
      headings: Array.from(document.querySelectorAll('h1,h2,h3'))
        .slice(0, 30)
        .map((e) => (e.textContent || '').trim().slice(0, 180))
        .filter(Boolean),
      links: Array.from(document.querySelectorAll('a[href]'))
        .slice(0, 40)
        .map((e) => ({
          text: (e.textContent || '').trim().slice(0, 100),
          href: (e as HTMLAnchorElement).href,
        })),
      buttons: Array.from(document.querySelectorAll('button,[role=button]'))
        .slice(0, 40)
        .map((e) => (e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 100)),
      inputs: document.querySelectorAll('input,textarea,select').length,
    }));
    const screenshotBase64 = options.screenshot
      ? (
          await page.screenshot({
            type: 'png',
            fullPage: true,
            animations: 'disabled',
          })
        ).toString('base64')
      : undefined;
    return {
      ok: Boolean(response && response.status() < 400) && this.issues.length === 0,
      url: page.url(),
      title: data.title,
      viewport: { width, height },
      headings: data.headings,
      links: data.links.map((l) => `${l.text || '(sans libellé)'} → ${l.href}`),
      buttons: data.buttons,
      inputs: data.inputs,
      issues: [...this.issues],
      ...(screenshotBase64 ? { screenshotBase64 } : {}),
      ...(this.executablePath ? { executablePath: this.executablePath } : {}),
      durationMs: Date.now() - started,
    };
  }

  async click(selector: string): Promise<void> {
    if (!selector || selector.length > 500) throw new Error('Sélecteur invalide.');
    await this.getPage().locator(selector).first().click({ timeout: 10000 });
  }

  async fill(selector: string, value: string): Promise<void> {
    if (!selector || selector.length > 500 || value.length > 10000) {
      throw new Error('Paramètres de saisie invalides.');
    }
    await this.getPage().locator(selector).first().fill(value, { timeout: 10000 });
  }

  async navigate(rawUrl: string): Promise<void> {
    const url = assertLocalPreviewUrl(rawUrl);
    await this.getPage().goto(url.toString(), { waitUntil: 'domcontentloaded', timeout: 20000 });
  }

  async inspectResponsive(
    rawUrl: string,
    viewports: Array<{ name: string; width: number; height: number }> = [
      { name: 'desktop', width: 1440, height: 900 },
      { name: 'tablet', width: 768, height: 1024 },
      { name: 'mobile', width: 390, height: 844 },
    ]
  ): Promise<Array<{ name: string; inspection: BrowserInspection }>> {
    const results: Array<{ name: string; inspection: BrowserInspection }> = [];
    for (const vp of viewports.slice(0, 4)) {
      const inspection = await this.inspect(rawUrl, {
        width: vp.width,
        height: vp.height,
        screenshot: vp.name === 'desktop',
      });
      results.push({ name: vp.name, inspection });
    }
    return results;
  }

  async close(): Promise<void> {
    const page = this.page;
    const context = this.context;
    const browser = this.browser;
    this.page = undefined;
    this.context = undefined;
    this.browser = undefined;
    await page?.close().catch(() => undefined);
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }
}

export async function withAssaneBrowser<T>(
  fn: (browser: AssanePlaywrightBrowser) => Promise<T>
): Promise<T> {
  const browser = new AssanePlaywrightBrowser();
  try {
    return await fn(browser);
  } finally {
    await browser.close();
  }
}
