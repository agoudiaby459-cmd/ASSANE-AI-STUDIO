/**
 * ASSANE AI — Safe Web & Local Preview Browser Inspector
 *
 * Allows the autonomous agent to genuinely inspect:
 *  - Its own running local preview server (via in-memory previewServerManager, zero SSRF)
 *  - Public http(s) web pages / docs on the internet with strict SSRF protection
 *    (scheme check, DNS resolution + private/loopback/link-local IP blocking, manual redirect hops).
 */

import dns from 'node:dns/promises';
import net from 'node:net';
import { getPreviewServerStatus, proxyLivePreviewRequest } from './previewServerManager.ts';
import { redactSecrets } from './runner.ts';
import {
  detectHtmlInJsPayload,
  extractBodySnippet,
  sanitizeForModelContext,
  stripGiantBase64,
  validateEssentialFileWrite,
} from './contextSanitizer.ts';

const MAX_WEB_BYTES = 250_000;
const WEB_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 3;

function isPrivateOrBlockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::' || lower === '0:0:0:0:0:0:0:1') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80:')) return true;
    if (lower.startsWith('::ffff:')) {
      return isPrivateOrBlockedIp(lower.slice(7));
    }
    return false;
  }
  return true;
}

async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('URL invalide.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Seuls les protocoles http et https sont autorisés.');
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('Accès aux adresses locales ou internes interdit.');
  }
  if (net.isIP(host)) {
    if (isPrivateOrBlockedIp(host)) {
      throw new Error('Adresse IP privée ou réservée bloquée par sécurité.');
    }
    return parsed;
  }

  const records = await dns.lookup(host, { all: true });
  if (records.length === 0) {
    throw new Error(`Domaine introuvable : ${host}`);
  }
  for (const rec of records) {
    if (isPrivateOrBlockedIp(rec.address)) {
      throw new Error('Le domaine résout vers une adresse interne bloquée.');
    }
  }
  return parsed;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

function inspectHtmlContent(html: string): {
  title: string;
  metaDescription: string;
  headings: string[];
  links: string[];
  stylesheets: string[];
  scripts: string[];
  images: string[];
  navItems: string[];
  apiHints: string[];
  scriptCount: number;
  formsCount: number;
  buttonsCount: number;
  inputsCount: number;
  textSnippet: string;
  issues: string[];
} {
  // Inspect raw HTML for eof-in-tag / giant inline base64 favicon risks BEFORE stripping blobs
  const htmlValidation = validateEssentialFileWrite('index.html', html);
  const cleanHtml = stripGiantBase64(html, 512).text;

  const titleMatch = cleanHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, ' ').trim()) : '';

  const metaDescMatch =
    cleanHtml.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']*)["'][^>]*>/i) ||
    cleanHtml.match(/<meta[^>]*content=["']([^"']*)["'][^>]*name=["']description["'][^>]*>/i);
  const metaDescription = metaDescMatch ? decodeHtmlEntities(metaDescMatch[1].trim()) : '';

  const headings: string[] = [];
  const headingRegex = /<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi;
  let hm: RegExpExecArray | null;
  while ((hm = headingRegex.exec(cleanHtml)) && headings.length < 15) {
    const txt = decodeHtmlEntities(hm[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    if (txt) headings.push(txt.slice(0, 140));
  }

  const links: string[] = [];
  const apiHints: string[] = [];
  const linkRegex = /<a[^>]*href=["']([^"'#]+)["'][^>]*>/gi;
  let lm: RegExpExecArray | null;
  while ((lm = linkRegex.exec(cleanHtml)) && links.length < 25) {
    const href = lm[1].trim();
    if (href && !/^javascript:/i.test(href) && !/^data:/i.test(href)) {
      if (!links.includes(href)) links.push(href);
      if (/\/api\/|openapi|swagger|graphql|docs\.|developer\./i.test(href) && !apiHints.includes(href)) {
        apiHints.push(href);
      }
    }
  }

  const stylesheets: string[] = [];
  const cssLinkRegex = /<link\b[^>]*>/gi;
  let cm: RegExpExecArray | null;
  while ((cm = cssLinkRegex.exec(cleanHtml)) && stylesheets.length < 20) {
    const tag = cm[0];
    if (!/\brel\s*=\s*["'][^"']*stylesheet[^"']*["']/i.test(tag)) continue;
    const hrefMatch = tag.match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (hrefMatch?.[1] && !stylesheets.includes(hrefMatch[1].trim())) {
      stylesheets.push(hrefMatch[1].trim());
    }
  }

  const scripts: string[] = [];
  const scriptSrcRegex = /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi;
  let sm: RegExpExecArray | null;
  while ((sm = scriptSrcRegex.exec(cleanHtml)) && scripts.length < 25) {
    if (sm[1] && !scripts.includes(sm[1].trim())) {
      scripts.push(sm[1].trim());
    }
  }

  const images: string[] = [];
  const imgRegex = /<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi;
  let im: RegExpExecArray | null;
  while ((im = imgRegex.exec(cleanHtml)) && images.length < 20) {
    if (im[1] && !im[1].startsWith('data:') && !images.includes(im[1].trim())) {
      images.push(im[1].trim());
    }
  }

  const navItems: string[] = [];
  const navMatch = cleanHtml.match(/<nav\b[^>]*>([\s\S]*?)<\/nav>/i);
  if (navMatch?.[1]) {
    const navLinkRegex = /<a\b[^>]*>([\s\S]*?)<\/a>/gi;
    let nm: RegExpExecArray | null;
    while ((nm = navLinkRegex.exec(navMatch[1])) && navItems.length < 15) {
      const label = decodeHtmlEntities(nm[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
      if (label && !navItems.includes(label)) navItems.push(label.slice(0, 60));
    }
  }

  const scriptOpens = (cleanHtml.match(/<script\b[^>]*>/gi) || []).length;
  const scriptCloses = (cleanHtml.match(/<\/script>/gi) || []).length;
  const formsCount = (cleanHtml.match(/<form\b/gi) || []).length;
  const buttonsCount = (cleanHtml.match(/<button\b/gi) || []).length;
  const inputsCount = (cleanHtml.match(/<(?:input|textarea|select)\b/gi) || []).length;
  const hasInlineStyle = /<style\b/i.test(cleanHtml) || /\bstyle\s*=/i.test(cleanHtml);
  const textOnly = decodeHtmlEntities(
    cleanHtml
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );

  // Detect obvious HTML / script / favicon integrity issues
  const issues: string[] = [];
  if (!htmlValidation.ok && htmlValidation.reason) {
    issues.push(htmlValidation.reason);
  }
  for (const w of htmlValidation.warnings) {
    issues.push(w);
  }
  if (!title) issues.push('Balise title manquante.');
  if (scriptOpens !== scriptCloses) {
    issues.push(`Balises script déséquilibrées (${scriptOpens} ouvertes / ${scriptCloses} fermées).`);
  }
  if (textOnly.length < 20 && !/id=["'](root|app)["']/i.test(cleanHtml)) {
    issues.push('Contenu textuel très court ou page potentiellement vide.');
  }
  if (!/<meta[^>]*viewport/i.test(cleanHtml)) {
    issues.push('Meta viewport absente (affichage mobile non optimisé).');
  }
  if (stylesheets.length === 0 && !hasInlineStyle && !/tailwindcss/i.test(cleanHtml)) {
    issues.push('Aucune feuille de style CSS ni Tailwind détectée : la page risque de s’afficher sans style.');
  }
  if (/\/src\/main\.(?:tsx|jsx|ts|js)/i.test(cleanHtml)) {
    issues.push('index.html non compilé détecté (/src/main.*) : lancez npm run build pour générer dist/.');
  }

  return {
    title,
    metaDescription,
    headings,
    links,
    stylesheets,
    scripts,
    images,
    navItems,
    apiHints,
    scriptCount: scriptOpens,
    formsCount,
    buttonsCount,
    inputsCount,
    textSnippet: redactSecrets(textOnly.slice(0, 3500)),
    issues,
  };
}

export async function inspectWebTarget(params: {
  uid: string;
  projectId: string;
  url: string;
  previewPath?: string;
}): Promise<Record<string, unknown>> {
  const started = Date.now();
  const rawUrl = String(params.url || '').trim();

  // Mode 1: Inspect the project's own live local preview server (safe in-memory lookup)
  if (!rawUrl || rawUrl === 'preview' || rawUrl === 'local' || rawUrl.startsWith('/api/live-preview/')) {
    const status = getPreviewServerStatus(params.uid, params.projectId);
    if (!status.running || !status.serverId) {
      return {
        ok: false,
        target: 'preview',
        error:
          'Aucun serveur d’aperçu local n’est actif. Appelez d’abord workspace_start_server pour démarrer l’aperçu avant de l’inspecter.',
      };
    }
    let relPath = (params.previewPath || 'index.html').replace(/^\/+/, '');
    if (rawUrl.startsWith('/api/live-preview/')) {
      const rest = rawUrl.replace(/^\/api\/live-preview\/srv_[a-f0-9]+\/?/, '');
      if (rest) relPath = rest;
    }
    const qIdx = relPath.indexOf('?');
    const queryString = qIdx >= 0 ? relPath.slice(qIdx) : '';
    const cleanRel = qIdx >= 0 ? relPath.slice(0, qIdx) : relPath;

    const proxied = await proxyLivePreviewRequest(status.serverId, cleanRel, queryString);
    if (!proxied) {
      return {
        ok: false,
        target: 'preview',
        error: 'Serveur d’aperçu inaccessible ou arrêté.',
      };
    }
    const bodyText = proxied.body.toString('utf8').slice(0, MAX_WEB_BYTES);
    const isHtml = proxied.contentType.toLowerCase().includes('html');
    const htmlInfo = isHtml ? inspectHtmlContent(bodyText) : null;

    // Actively verify every local CSS & JS asset referenced in preview HTML (HTTP 200, MIME & body start)
    const cssAssets: Array<{
      path: string;
      status: number;
      contentType: string;
      bytes: number;
      ok: boolean;
      bodySnippet?: string;
      issue?: string;
    }> = [];
    const jsAssets: Array<{
      path: string;
      status: number;
      contentType: string;
      bytes: number;
      ok: boolean;
      bodySnippet?: string;
      issue?: string;
      htmlServedAsJs?: boolean;
    }> = [];
    const brokenAssets: string[] = [];
    const mimeIssues: string[] = [];
    const htmlFallbackIssues: Array<{
      url: string;
      status: number;
      contentType: string;
      bodySnippet: string;
      probableCauses: string[];
    }> = [];
    const sourcePatternSignals: string[] = [];

    if (htmlInfo && status.serverId) {
      const prefix = `/api/live-preview/${status.serverId}/`;
      const normalizeLocalRef = (ref: string): string | null => {
        if (/^(?:https?:)?\/\//i.test(ref) || ref.startsWith('data:') || ref.startsWith('blob:')) {
          return null;
        }
        let cleaned = ref;
        if (cleaned.startsWith(prefix)) cleaned = cleaned.slice(prefix.length);
        cleaned = cleaned.replace(/^\.\//, '').replace(/^\/+/, '').split('?')[0].split('#')[0];
        return cleaned || null;
      };

      for (const href of htmlInfo.stylesheets.slice(0, 12)) {
        const localRel = normalizeLocalRef(href);
        if (!localRel) continue;
        const assetRes = await proxyLivePreviewRequest(status.serverId, localRel, '');
        const aStatus = assetRes?.status ?? 404;
        const aType = (assetRes?.contentType || '').toLowerCase();
        const aBytes = assetRes?.body.byteLength ?? 0;
        const snippet = assetRes ? extractBodySnippet(assetRes.body, 200) : '';
        let issue: string | undefined;
        if (aStatus < 200 || aStatus >= 400) {
          issue = `CSS introuvable (HTTP ${aStatus})`;
          brokenAssets.push(`${localRel} (HTTP ${aStatus})`);
        } else if (!aType.includes('css')) {
          issue = `Mauvais type MIME CSS (${aType || 'inconnu'})`;
          mimeIssues.push(`${localRel} -> ${aType || 'inconnu'} (attendu text/css, début: "${snippet.slice(0, 80)}")`);
        } else if (aBytes === 0) {
          issue = 'Fichier CSS vide (0 octet)';
        }
        cssAssets.push({
          path: localRel,
          status: aStatus,
          contentType: aType,
          bytes: aBytes,
          ok: !issue,
          ...(issue ? { issue, bodySnippet: snippet } : {}),
        });
      }

      for (const src of htmlInfo.scripts.slice(0, 15)) {
        const localRel = normalizeLocalRef(src);
        if (!localRel) continue;
        const assetRes = await proxyLivePreviewRequest(status.serverId, localRel, '');
        const aStatus = assetRes?.status ?? 404;
        const aType = (assetRes?.contentType || '').toLowerCase();
        const aBytes = assetRes?.body.byteLength ?? 0;
        const snippet = assetRes ? extractBodySnippet(assetRes.body, 200) : '';
        const isHtmlPayload = aStatus >= 200 && aStatus < 400 && detectHtmlInJsPayload(snippet);
        let issue: string | undefined;
        if (aStatus < 200 || aStatus >= 400) {
          issue = `JS introuvable (HTTP ${aStatus})`;
          brokenAssets.push(`${localRel} (HTTP ${aStatus})`);
        } else if (isHtmlPayload) {
          issue = `HTML servi à la place d'un script JS — cause directe de "Unexpected token '<'" (HTTP ${aStatus}, Content-Type: ${aType || 'inconnu'})`;
          mimeIssues.push(`${localRel} -> HTML reçu (${aType || 'inconnu'}) au lieu de JavaScript. Début: "${snippet.slice(0, 120)}"`);
          htmlFallbackIssues.push({
            url: `${prefix}${localRel}`,
            status: aStatus,
            contentType: aType || 'inconnu',
            bodySnippet: snippet,
            probableCauses: [
              'Fallback SPA servant index.html pour une ressource JS absente',
              'Configuration Vite base incorrecte ou chemin public erroné',
              'Build dist/ obsolète ou fichier script manquant',
            ],
          });
        } else if (!aType.includes('javascript') && !aType.includes('ecmascript')) {
          issue = `Mauvais type MIME JS (${aType || 'inconnu'})`;
          mimeIssues.push(`${localRel} -> ${aType || 'inconnu'} (attendu application/javascript, début: "${snippet.slice(0, 80)}")`);
        } else if (aBytes === 0) {
          issue = 'Fichier JS vide (0 octet)';
        } else {
          const jsPreview = assetRes!.body.toString('utf8').slice(0, 40000);
          if (/SyntaxError|Uncaught|ReferenceError/.test(jsPreview) && !/catch|throw new Error|console\.error\(['"]/.test(jsPreview)) {
            sourcePatternSignals.push(`Mot-clé d'erreur trouvé dans le texte source de ${localRel} (analyse statique, PAS une erreur console réelle).`);
          }
        }
        jsAssets.push({
          path: localRel,
          status: aStatus,
          contentType: aType,
          bytes: aBytes,
          ok: !issue,
          ...(isHtmlPayload ? { htmlServedAsJs: true } : {}),
          ...(issue ? { issue, bodySnippet: snippet } : {}),
        });
      }
    }

    const probeLimitations = [
      'Sonde serveur HTTP/HTML statique uniquement : Playwright/Chromium n’est pas installé sur ce serveur.',
      'JavaScript non exécuté côté serveur : les vraies erreurs console/runtime, clics, formulaires, téléchargements et captures écran mobile/desktop doivent être testés via l’aperçu iframe client ou un vrai navigateur.',
    ];

    const combinedDiagnostics = [
      ...(htmlInfo?.issues || []),
      ...brokenAssets.map((a) => `Ressource cassée : ${a}`),
      ...mimeIssues.map((m) => `Erreur MIME : ${m}`),
      ...sourcePatternSignals,
    ];
    const visualHealth =
      brokenAssets.length > 0 || mimeIssues.length > 0 || htmlFallbackIssues.length > 0 || proxied.status >= 400
        ? 'broken'
        : combinedDiagnostics.length > 0
          ? 'degraded'
          : 'ok';

    return {
      ok:
        proxied.status >= 200 &&
        proxied.status < 400 &&
        brokenAssets.length === 0 &&
        mimeIssues.length === 0 &&
        htmlFallbackIssues.length === 0,
      target: 'preview',
      browserMode: 'http-static-probe',
      jsExecuted: false,
      playwrightAvailable: false,
      realConsoleErrorsCaptured: false,
      probeLimitations,
      url: `${status.proxyUrl || ''}${cleanRel}`,
      httpStatus: proxied.status,
      contentType: proxied.contentType,
      bytes: proxied.body.byteLength,
      durationMs: Date.now() - started,
      visualHealth,
      ...(htmlInfo
        ? {
            title: htmlInfo.title,
            metaDescription: htmlInfo.metaDescription,
            headings: htmlInfo.headings,
            navItems: htmlInfo.navItems,
            links: htmlInfo.links,
            scriptCount: htmlInfo.scriptCount,
            formsCount: htmlInfo.formsCount,
            buttonsCount: htmlInfo.buttonsCount,
            inputsCount: htmlInfo.inputsCount,
            cssAssets,
            jsAssets,
            brokenAssets,
            mimeIssues,
            htmlFallbackIssues,
            sourcePatternSignals,
            textSnippet: htmlInfo.textSnippet,
            diagnostics: combinedDiagnostics,
          }
        : {
            textSnippet: redactSecrets(sanitizeForModelContext(bodyText, 3500).text),
          }),
    };
  }

  // Mode 2: Inspect a public URL on the internet with strict SSRF protection
  let currentUrl = rawUrl;
  let hops = 0;

  while (hops <= MAX_REDIRECTS) {
    const safeUrl = await assertSafePublicUrl(currentUrl);
    const resp = await fetch(safeUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': 'ASSANE-AI-Inspector/1.0 (+https://assane.ai)',
        Accept: 'text/html,application/json,text/plain;q=0.9,*/*;q=0.5',
      },
      signal: AbortSignal.timeout(WEB_TIMEOUT_MS),
    });

    if ([301, 302, 303, 307, 308].includes(resp.status)) {
      const location = resp.headers.get('location');
      if (!location) {
        return {
          ok: false,
          url: safeUrl.toString(),
          httpStatus: resp.status,
          error: 'Redirection sans URL de destination.',
        };
      }
      currentUrl = new URL(location, safeUrl).toString();
      hops += 1;
      continue;
    }

    const contentType = String(resp.headers.get('content-type') || 'text/plain');
    const reader = resp.body?.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    if (reader) {
      while (total < MAX_WEB_BYTES) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          total += value.byteLength;
        }
      }
      reader.cancel().catch(() => {});
    }
    const rawBody = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8').slice(0, MAX_WEB_BYTES);
    const isHtml = contentType.toLowerCase().includes('html');
    const isJson = contentType.toLowerCase().includes('json');
    const htmlInfo = isHtml ? inspectHtmlContent(rawBody) : null;
    let jsonKeys: string[] | undefined;
    if (isJson) {
      try {
        const parsedJson = JSON.parse(rawBody);
        if (parsedJson && typeof parsedJson === 'object' && !Array.isArray(parsedJson)) {
          jsonKeys = Object.keys(parsedJson).slice(0, 25);
        }
      } catch {
        // leave undefined if truncated JSON
      }
    }

    return {
      ok: resp.ok,
      target: 'internet',
      browserMode: 'http-static-probe',
      jsExecuted: false,
      playwrightAvailable: false,
      url: safeUrl.toString(),
      httpStatus: resp.status,
      contentType,
      bytes: total,
      durationMs: Date.now() - started,
      ...(htmlInfo
        ? {
            title: htmlInfo.title,
            metaDescription: htmlInfo.metaDescription,
            headings: htmlInfo.headings,
            navItems: htmlInfo.navItems,
            links: htmlInfo.links,
            apiHints: htmlInfo.apiHints,
            stylesheets: htmlInfo.stylesheets,
            formsCount: htmlInfo.formsCount,
            buttonsCount: htmlInfo.buttonsCount,
            scriptCount: htmlInfo.scriptCount,
            textSnippet: htmlInfo.textSnippet,
            diagnostics: htmlInfo.issues,
          }
        : {
            ...(jsonKeys ? { jsonKeys } : {}),
            textSnippet: redactSecrets(sanitizeForModelContext(rawBody, 3500).text),
          }),
    };
  }

  return {
    ok: false,
    url: rawUrl,
    error: 'Trop de redirections HTTP (limite de 3 atteinte).',
  };
}
