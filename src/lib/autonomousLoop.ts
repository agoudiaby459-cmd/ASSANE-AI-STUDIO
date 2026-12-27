/**
 * Moteur autonome client en 5 briques :
 * 1. Mémoire (état complet du projet en JS + localStorage, réinjecté à chaque tour)
 * 2. Prompt système strict (mode ouvrier : uniquement des fichiers complets)
 * 3. Mains (iframe cachée sandbox="allow-scripts" avec CSS/JS inlinés et espion window.onerror)
 * 4. Yeux (validation HTML, références locales, placeholders, syntaxe JS via new Function sans exécution parente)
 * 5. Boucle autonome proposer -> exécuter -> observer -> corriger (max 3 tours)
 */

import { DEFAULT_MAIN_TSX_CODE } from './starterTemplate.ts';

export type LoopProjectMap = Record<string, string>;

export type LoopPhase =
  | 'memory'
  | 'propose'
  | 'extract'
  | 'validate'
  | 'execute'
  | 'correct'
  | 'done'
  | 'failed';

export interface LoopTraceEvent {
  id: string;
  attempt: number;
  maxAttempts: number;
  phase: LoopPhase;
  label: string;
  detail?: string;
  files?: string[];
  errors?: string[];
  engineUsed?: string;
  timestamp: string;
}

export interface LoopValidationResult {
  ok: boolean;
  errors: string[];
  checkedFiles: string[];
  checkedScripts: number;
  missingRefs: string[];
  hasClosingHtml: boolean;
}

export interface LoopExecutionResult {
  ok: boolean;
  runtimeErrors: string[];
  timedOut: boolean;
  durationMs: number;
}

export interface LoopRunResult {
  ok: boolean;
  attemptsUsed: number;
  maxAttempts: number;
  project: LoopProjectMap;
  extractedPaths: string[];
  finalErrors: string[];
  correctedErrorsHistory: string[];
  lastEngineUsed: string;
  validation: LoopValidationResult;
  execution: LoopExecutionResult | null;
  events: LoopTraceEvent[];
}

export const STRICT_LOOP_SYSTEM_PROMPT = `Tu es un générateur de sites web et d'applications frontend autonome.
Réponds UNIQUEMENT avec les fichiers complets au format exact suivant :
\`\`\`html index.html
...code complet...
\`\`\`
\`\`\`css style.css
...code complet...
\`\`\`
\`\`\`js script.js
...code complet...
\`\`\`
Règles strictes :
- Aucun texte, aucune explication et aucun commentaire hors des blocs de code.
- Jamais de "...", jamais de "// rest of code", jamais de TODO ni de fonction vide.
- Chaque fichier HTML doit contenir <!DOCTYPE html>, <html>, <head>, <body> et </html> complets.
- Tous les fichiers référencés par <link href="..."> ou <script src="..."> doivent être fournis intégralement.
- Écris un JavaScript propre, moderne et sans erreur d'exécution ni variable non définie.
- Crée tous les fichiers nécessaires (index.html, style.css, script.js et autres modules utiles) avec un design professionnel, responsive et interactif en français.
- Conserve et fais évoluer les fonctionnalités existantes de l'état actuel du projet reçu.`;

const STORAGE_PREFIX = 'assane_loop_project_v1_';

// --- BRIQUE 1 : MÉMOIRE (JS + localStorage) ---

function storageKey(projectId: string): string {
  const safeId = String(projectId || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${STORAGE_PREFIX}${safeId}`;
}

export function loadLoopProject(projectId: string): LoopProjectMap {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return {};
    const raw = window.localStorage.getItem(storageKey(projectId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const clean: LoopProjectMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (isSafeRelativePath(k) && typeof v === 'string') {
        clean[normalizePath(k)] = v;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveLoopProject(projectId: string, project: LoopProjectMap): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(storageKey(projectId), JSON.stringify(project));
  } catch {
    // Ignore quota errors gracefully; JS memory still holds the project
  }
}

export function clearLoopProject(projectId: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(storageKey(projectId));
  } catch {
    // Ignore
  }
}

export function normalizePath(raw: string): string {
  return raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/^['"]+|['"]+$/g, '')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '');
}

function isSafeRelativePath(p: string): boolean {
  const norm = normalizePath(p);
  if (!norm || norm.includes('..') || norm.includes('://')) return false;
  return /^[a-zA-Z0-9._\-/]+$/.test(norm);
}

export function isLoopCompatibleFile(path: string): boolean {
  const lower = path.toLowerCase();
  if (
    lower.startsWith('node_modules/') ||
    lower.startsWith('dist/') ||
    lower.startsWith('android/') ||
    lower.startsWith('preview/')
  ) {
    return false;
  }
  return /\.(html|htm|css|js|mjs|json|svg)$/i.test(lower);
}

export function inferLanguageFromPath(path: string): string {
  const ext = (path.split('.').pop() || '').toLowerCase();
  if (ext === 'html' || ext === 'htm') return 'html';
  if (ext === 'css') return 'css';
  if (ext === 'js' || ext === 'mjs' || ext === 'cjs') return 'javascript';
  if (ext === 'json') return 'json';
  if (ext === 'svg') return 'xml';
  return 'plaintext';
}

// --- BRIQUE 2 : EXTRACTION DES FICHIERS DEPUIS LA RÉPONSE STRICTE ---

function defaultFilenameForLang(lang: string): string {
  const l = lang.toLowerCase();
  if (l === 'html' || l === 'htm') return 'index.html';
  if (l === 'css') return 'style.css';
  if (l === 'js' || l === 'javascript' || l === 'mjs') return 'script.js';
  if (l === 'json') return 'data.json';
  if (l === 'svg') return 'icon.svg';
  return '';
}

export function extractFilesFromResponse(rawResponse: string): LoopProjectMap {
  const extracted: LoopProjectMap = {};
  if (!rawResponse || typeof rawResponse !== 'string') return extracted;

  // Matches ```lang path/to/file.ext  OR  ```lang filename="path/to/file.ext"  OR  ```lang
  const fenceRegex = /```([a-zA-Z0-9_-]*)[ \t]*([^\r\n`]*)\r?\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(rawResponse)) !== null) {
    const lang = (match[1] || '').trim().toLowerCase();
    const headerRest = (match[2] || '').trim();
    const content = match[3] ?? '';

    let filePath = '';
    const attrMatch = headerRest.match(/(?:file(?:name)?|path)\s*=\s*["']?([^"'\s>]+)["']?/i);
    if (attrMatch?.[1]) {
      filePath = attrMatch[1];
    } else if (headerRest) {
      // First token that looks like a file name with extension
      const firstToken = headerRest.split(/\s+/)[0] || '';
      if (firstToken.includes('.') || firstToken.includes('/')) {
        filePath = firstToken;
      }
    }

    if (!filePath && lang) {
      filePath = defaultFilenameForLang(lang);
    }

    const norm = normalizePath(filePath);
    if (!norm || !isSafeRelativePath(norm)) continue;
    // Ignore non-code empty blocks
    if (!content.trim()) continue;
    extracted[norm] = content.replace(/\r\n/g, '\n');
  }

  return extracted;
}

// --- BRIQUE 4 : DES YEUX (VALIDATION STATIQUE) ---

function isExternalOrDataUrl(ref: string): boolean {
  const trimmed = ref.trim().toLowerCase();
  return (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('//') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('#') ||
    trimmed.startsWith('mailto:') ||
    trimmed.startsWith('tel:')
  );
}

function stripQueryAndHash(ref: string): string {
  return ref.split('?')[0]?.split('#')[0] || ref;
}

function resolveLocalRef(htmlPath: string, rawRef: string): string {
  const cleaned = stripQueryAndHash(rawRef.trim());
  if (!cleaned) return '';
  if (cleaned.startsWith('/')) return normalizePath(cleaned);
  const dirParts = htmlPath.includes('/') ? htmlPath.split('/').slice(0, -1) : [];
  const relParts = cleaned.replace(/\\/g, '/').split('/');
  const out: string[] = [...dirParts];
  for (const part of relParts) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

function checkJsSyntax(code: string, label: string): string | null {
  try {
    // Parse-only check: we never invoke the constructed function in the parent window.
    // eslint-disable-next-line no-new-func
    new Function(code);
    return null;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return `Erreur syntaxe JavaScript dans ${label} : ${msg}`;
  }
}

function findPlaceholderIssues(path: string, content: string): string[] {
  const issues: string[] = [];
  if (/\b(?:TODO|FIXME)\b/.test(content)) {
    issues.push(`Marqueur incomplet (TODO/FIXME) détecté dans ${path}.`);
  }
  if (/\/\/\s*(?:rest of|reste du code|\.\.\.)/i.test(content)) {
    issues.push(`Code tronqué (commentaire placeholder) détecté dans ${path}.`);
  }
  if (/\/\*\s*\.\.\.\s*\*\//.test(content)) {
    issues.push(`Bloc tronqué /* ... */ détecté dans ${path}.`);
  }
  if (/^\s*\.\.\.\s*$/m.test(content)) {
    issues.push(`Ligne tronquée "..." détectée dans ${path}.`);
  }
  return issues;
}

export function validateLoopProject(project: LoopProjectMap): LoopValidationResult {
  const errors: string[] = [];
  const missingRefs: string[] = [];
  const checkedFiles = Object.keys(project);
  let checkedScripts = 0;

  if (checkedFiles.length === 0) {
    return {
      ok: false,
      errors: ['Aucun fichier extrait de la réponse IA. Réponds uniquement avec des blocs de code complets (index.html, style.css, script.js).'],
      checkedFiles: [],
      checkedScripts: 0,
      missingRefs: [],
      hasClosingHtml: false,
    };
  }

  const indexKey = project['index.html']
    ? 'index.html'
    : checkedFiles.find((f) => f.toLowerCase().endsWith('.html')) || '';
  if (!indexKey) {
    return {
      ok: false,
      errors: ['Fichier index.html manquant. Fournis index.html complet.'],
      checkedFiles,
      checkedScripts: 0,
      missingRefs: [],
      hasClosingHtml: false,
    };
  }

  const indexHtml = project[indexKey] || '';
  if (
    /<script\b[^>]*\bsrc\s*=\s*["'](?:\.?\/)?src\/main\.tsx(?:\?[^"']*)?["']/i.test(indexHtml) &&
    !project['src/main.tsx'] &&
    !project['src/main.jsx']
  ) {
    project['src/main.tsx'] = DEFAULT_MAIN_TSX_CODE;
    checkedFiles.push('src/main.tsx');
  }
  const hasClosingHtml = /<\/html\s*>/i.test(indexHtml);
  if (!hasClosingHtml) {
    errors.push(`${indexKey} est incomplet : balise fermante </html> manquante.`);
  }
  if (!/<body\b/i.test(indexHtml) || !/<\/body\s*>/i.test(indexHtml)) {
    errors.push(`${indexKey} est incomplet : balise <body>...</body> manquante.`);
  }

  // Validate every HTML file references existing local CSS/JS files
  for (const filePath of checkedFiles) {
    const content = project[filePath] || '';
    errors.push(...findPlaceholderIssues(filePath, content));

    if (/\.html?$/i.test(filePath)) {
      const linkRe = /<link\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>/gi;
      let m: RegExpExecArray | null;
      while ((m = linkRe.exec(content)) !== null) {
        const tag = m[0];
        const href = m[1] || '';
        if (!/rel\s*=\s*["']stylesheet["']/i.test(tag)) continue;
        if (isExternalOrDataUrl(href)) continue;
        const resolved = resolveLocalRef(filePath, href);
        if (resolved && !(resolved in project)) {
          missingRefs.push(`${href} (référencé dans ${filePath})`);
          errors.push(`Feuille CSS manquante : ${href} référencée dans ${filePath}.`);
        }
      }

      const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
      let sIdx = 0;
      while ((m = scriptRe.exec(content)) !== null) {
        const attrs = m[1] || '';
        const inlineBody = (m[2] || '').trim();
        const srcMatch = attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
        const typeMatch = attrs.match(/\btype\s*=\s*["']([^"']+)["']/i);
        const scriptType = (typeMatch?.[1] || '').toLowerCase();
        const isModule = scriptType === 'module';
        const isJsonLd = scriptType.includes('json');

        if (srcMatch?.[1]) {
          const src = srcMatch[1];
          if (!isExternalOrDataUrl(src)) {
            const resolved = resolveLocalRef(filePath, src);
            if (resolved && !(resolved in project)) {
              missingRefs.push(`${src} (référencé dans ${filePath})`);
              errors.push(`Script JS manquant : ${src} référencé dans ${filePath}.`);
            }
          }
        } else if (inlineBody && !isJsonLd && !isModule) {
          sIdx += 1;
          checkedScripts += 1;
          const synErr = checkJsSyntax(inlineBody, `${filePath} (script inline #${sIdx})`);
          if (synErr) errors.push(synErr);
        }
      }
    }

    if (/\.(js|cjs)$/i.test(filePath)) {
      const hasEsmSyntax = /\b(?:import|export)\s+/.test(content);
      if (!hasEsmSyntax) {
        checkedScripts += 1;
        const synErr = checkJsSyntax(content, filePath);
        if (synErr) errors.push(synErr);
      }
    }

    if (/\.json$/i.test(filePath)) {
      try {
        JSON.parse(content);
      } catch (err) {
        errors.push(
          `JSON invalide dans ${filePath} : ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    checkedFiles,
    checkedScripts,
    missingRefs,
    hasClosingHtml,
  };
}

// --- BRIQUE 3 : DES MAINS (IFRAME CACHÉE SANDBOX + ESPION postMessage) ---

function escapeClosingStyle(css: string): string {
  return css.replace(/<\/style/gi, '<\\/style');
}

function escapeClosingScript(js: string): string {
  return js.replace(/<\/script/gi, '<\\/script');
}

function createNonce(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const arr = new Uint8Array(16);
      crypto.getRandomValues(arr);
      return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    // Fallback below
  }
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
}

export function inlineProjectForSandbox(project: LoopProjectMap, spyNonce?: string): string {
  const indexKey = project['index.html']
    ? 'index.html'
    : Object.keys(project).find((f) => f.toLowerCase().endsWith('.html')) || '';
  if (!indexKey) return '<!DOCTYPE html><html><body></body></html>';

  let html = project[indexKey] || '';

  // Inline local stylesheets
  html = html.replace(/<link\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*\/?>/gi, (fullTag, href: string) => {
    if (!/rel\s*=\s*["']stylesheet["']/i.test(fullTag)) return fullTag;
    if (isExternalOrDataUrl(href)) return fullTag;
    const resolved = resolveLocalRef(indexKey, href);
    const cssContent = project[resolved];
    if (typeof cssContent !== 'string') return fullTag;
    return `<style data-inlined="${resolved}">\n${escapeClosingStyle(cssContent)}\n</style>`;
  });

  // Inline local scripts
  html = html.replace(
    /<script\b([^>]*)\bsrc\s*=\s*["']([^"']+)["']([^>]*)>\s*<\/script>/gi,
    (fullTag, before: string, src: string, after: string) => {
      if (isExternalOrDataUrl(src)) return fullTag;
      const resolved = resolveLocalRef(indexKey, src);
      const jsContent = project[resolved];
      if (typeof jsContent !== 'string') return fullTag;
      const attrs = `${before} ${after}`.trim();
      const typeMatch = attrs.match(/\btype\s*=\s*["']([^"']+)["']/i);
      const rawType = (typeMatch?.[1] || '').toLowerCase();
      const typeAttr = rawType === 'module' ? ' type="module"' : rawType === 'text/javascript' ? ' type="text/javascript"' : '';
      return `<script${typeAttr} data-inlined="${resolved}">\n${escapeClosingScript(jsContent)}\n</script>`;
    }
  );

  // Inject runtime spy BEFORE user scripts so initial load errors are captured
  if (spyNonce) {
    const safeNonceLiteral = JSON.stringify(spyNonce);
    const spyScript = `<script>
(function(){
  var NONCE = ${safeNonceLiteral};
  function send(kind, msg, line, col) {
    try {
      window.parent.postMessage({
        channel: 'assane-sandbox-spy',
        nonce: NONCE,
        kind: kind,
        message: String(msg || 'Erreur JS inconnue').slice(0, 600),
        line: typeof line === 'number' ? line : null,
        col: typeof col === 'number' ? col : null
      }, '*');
    } catch (e) {}
  }
  window.onerror = function(message, source, lineno, colno, error) {
    var detail = (error && error.message) ? error.message : String(message || 'Erreur JS');
    send('onerror', detail, lineno, colno);
    return false;
  };
  window.addEventListener('unhandledrejection', function(event) {
    var reason = event && event.reason;
    var detail = (reason && reason.message) ? reason.message : String(reason || 'Promesse rejetée non gérée');
    send('unhandledrejection', detail, null, null);
  });
  var origError = console.error;
  console.error = function() {
    try {
      var parts = [];
      for (var i = 0; i < arguments.length; i++) {
        var a = arguments[i];
        parts.push(a && a.message ? a.message : String(a));
      }
      send('console.error', parts.join(' '), null, null);
    } catch (e) {}
    if (origError) return origError.apply(console, arguments);
  };
  window.addEventListener('load', function() {
    var domFacts = [];
    try {
      var bodyTextLen = (document.body && document.body.innerText ? document.body.innerText.trim().length : 0);
      var formsCount = document.querySelectorAll('form').length;
      var buttonsCount = document.querySelectorAll('button').length;
      var inputsCount = document.querySelectorAll('input, textarea, select').length;
      domFacts.push('texte=' + bodyTextLen + ' car., boutons=' + buttonsCount + ', champs=' + inputsCount + ', formulaires=' + formsCount);
    } catch (probeErr) {
      send('onerror', (probeErr && probeErr.message) ? probeErr.message : String(probeErr), null, null);
    }
    send('ready', domFacts.join(' · '), null, null);
  });
})();
</script>`;

    if (/<head\b[^>]*>/i.test(html)) {
      html = html.replace(/<head\b[^>]*>/i, (m) => `${m}\n${spyScript}`);
    } else if (/<html\b[^>]*>/i.test(html)) {
      html = html.replace(/<html\b[^>]*>/i, (m) => `${m}\n<head>${spyScript}</head>`);
    } else {
      html = `${spyScript}\n${html}`;
    }
  }

  return html;
}

export function runHiddenIframeProbe(
  project: LoopProjectMap,
  options?: { settleMs?: number; timeoutMs?: number }
): Promise<LoopExecutionResult & { domainNote?: string }> {
  const started = Date.now();
  const settleMs = options?.settleMs ?? 800;
  const timeoutMs = options?.timeoutMs ?? 2800;

  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return Promise.resolve({
      ok: true,
      runtimeErrors: [],
      timedOut: false,
      durationMs: 0,
    });
  }

  const nonce = createNonce();
  const srcDoc = inlineProjectForSandbox(project, nonce);
  const runtimeErrors: string[] = [];
  const seen = new Set<string>();
  let domainNote = '';

  return new Promise((resolve) => {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.tabIndex = -1;
    iframe.style.position = 'fixed';
    iframe.style.left = '-9999px';
    iframe.style.top = '-9999px';
    iframe.style.width = '1024px';
    iframe.style.height = '768px';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    iframe.style.border = '0';

    let finished = false;
    let settleTimer: number | null = null;
    let hardTimer: number | null = null;

    const finish = (timedOut: boolean) => {
      if (finished) return;
      finished = true;
      window.removeEventListener('message', onMessage);
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      if (hardTimer !== null) window.clearTimeout(hardTimer);
      try {
        iframe.remove();
      } catch {
        // Ignore
      }
      resolve({
        ok: runtimeErrors.length === 0,
        runtimeErrors,
        timedOut,
        durationMs: Date.now() - started,
        domainNote: domainNote || undefined,
      });
    };

    const onMessage = (event: MessageEvent) => {
      // Strictly verify the message originates from this exact hidden iframe and carries our random nonce
      if (!iframe.contentWindow || event.source !== iframe.contentWindow) return;
      const data = event.data as {
        channel?: string;
        nonce?: string;
        kind?: string;
        message?: string;
        line?: number | null;
        col?: number | null;
      } | null;
      if (!data || data.channel !== 'assane-sandbox-spy' || data.nonce !== nonce) return;

      if (data.kind === 'ready') {
        domainNote = String(data.message || '');
        if (settleTimer === null) {
          settleTimer = window.setTimeout(() => finish(false), settleMs);
        }
        return;
      }

      if (data.kind === 'onerror' || data.kind === 'unhandledrejection' || data.kind === 'console.error') {
        const loc =
          typeof data.line === 'number' && data.line > 0
            ? ` (ligne ${data.line}${typeof data.col === 'number' ? `, col ${data.col}` : ''})`
            : '';
        const text = `Erreur runtime iframe (${data.kind})${loc} : ${String(data.message || '')}`;
        if (!seen.has(text)) {
          seen.add(text);
          runtimeErrors.push(text);
        }
      }
    };

    window.addEventListener('message', onMessage);
    hardTimer = window.setTimeout(() => finish(true), timeoutMs);
    iframe.srcdoc = srcDoc;
    document.body.appendChild(iframe);
  });
}

// --- BRIQUE 5 : LA BOUCLE AUTONOME (MAX 3 TOURS) ---

export async function runAutonomousClientLoop(params: {
  projectId: string;
  initialPrompt: string;
  initialProject?: LoopProjectMap;
  maxAttempts?: number;
  callApiTurn: (turn: {
    systemPrompt: string;
    projectFiles: LoopProjectMap;
    userRequest: string;
    iteration: number;
  }) => Promise<{ rawText: string; engineUsed: string }>;
  onEvent?: (event: LoopTraceEvent) => void;
  signal?: AbortSignal;
}): Promise<LoopRunResult> {
  const maxAttempts = Math.max(1, Math.min(3, params.maxAttempts ?? 3));
  const events: LoopTraceEvent[] = [];
  const correctedErrorsHistory: string[] = [];
  const extractedPathsSet = new Set<string>();

  const emit = (partial: Omit<LoopTraceEvent, 'id' | 'timestamp' | 'maxAttempts'>) => {
    const evt: LoopTraceEvent = {
      ...partial,
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      maxAttempts,
      timestamp: new Date().toISOString(),
    };
    events.push(evt);
    params.onEvent?.(evt);
  };

  // Brique 1 : Charger la mémoire du projet (JS + localStorage)
  const stored = loadLoopProject(params.projectId);
  let project: LoopProjectMap = {
    ...stored,
    ...(params.initialProject || {}),
  };
  const initialCount = Object.keys(project).length;
  emit({
    attempt: 0,
    phase: 'memory',
    label:
      initialCount > 0
        ? `Mémoire chargée : ${initialCount} fichier(s) injecté(s) comme source de vérité.`
        : 'Nouveau projet : mémoire initialisée vide.',
    files: Object.keys(project),
  });

  let currentRequest = params.initialPrompt.trim();
  let lastEngineUsed = 'ASSANE AI';
  let lastValidation: LoopValidationResult = {
    ok: false,
    errors: ['Aucune validation exécutée.'],
    checkedFiles: [],
    checkedScripts: 0,
    missingRefs: [],
    hasClosingHtml: false,
  };
  let lastExecution: LoopExecutionResult | null = null;
  let attemptsUsed = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (params.signal?.aborted) {
      emit({
        attempt,
        phase: 'failed',
        label: 'Boucle interrompue par l’utilisateur.',
      });
      break;
    }

    attemptsUsed = attempt;

    // 1) Proposer
    emit({
      attempt,
      phase: 'propose',
      label: `Tour ${attempt}/${maxAttempts} : génération des fichiers complets...`,
    });

    const apiResult = await params.callApiTurn({
      systemPrompt: STRICT_LOOP_SYSTEM_PROMPT,
      projectFiles: project,
      userRequest: currentRequest,
      iteration: attempt,
    });
    lastEngineUsed = apiResult.engineUsed || lastEngineUsed;

    // 2) Extraire & mettre à jour la mémoire
    const extracted = extractFilesFromResponse(apiResult.rawText);
    const extractedNames = Object.keys(extracted);
    if (extractedNames.length > 0) {
      project = { ...project, ...extracted };
      saveLoopProject(params.projectId, project);
      for (const name of extractedNames) extractedPathsSet.add(name);
    }

    emit({
      attempt,
      phase: 'extract',
      label:
        extractedNames.length > 0
          ? `${extractedNames.length} fichier(s) extrait(s) et mémorisé(s)`
          : 'Aucun fichier détecté au format attendu dans la réponse',
      files: extractedNames,
      engineUsed: lastEngineUsed,
    });

    // 3) Valider (les yeux)
    lastValidation = validateLoopProject(project);
    let errors = [...lastValidation.errors];
    emit({
      attempt,
      phase: 'validate',
      label: lastValidation.ok
        ? `Validation statique réussie (${lastValidation.checkedFiles.length} fichier(s), ${lastValidation.checkedScripts} script(s) JS vérifié(s))`
        : `${errors.length} erreur(s) statique(s) détectée(s)`,
      errors: errors.length > 0 ? errors : undefined,
    });

    // 4) Exécuter dans l'iframe cachée sandbox="allow-scripts" (les mains) si statique OK
    if (errors.length === 0) {
      emit({
        attempt,
        phase: 'execute',
        label: 'Exécution réelle dans l’iframe isolée avec espion window.onerror...',
      });
      lastExecution = await runHiddenIframeProbe(project);
      if (!lastExecution.ok) {
        errors = [...lastExecution.runtimeErrors];
        emit({
          attempt,
          phase: 'execute',
          label: `${errors.length} erreur(s) runtime capturée(s) dans l’iframe (${lastExecution.durationMs} ms)`,
          errors,
        });
      } else {
        emit({
          attempt,
          phase: 'execute',
          label: `Exécution iframe propre en ${lastExecution.durationMs} ms : aucune erreur JS.`,
        });
      }
    } else {
      lastExecution = null;
    }

    // 5) Si aucune erreur -> terminé ! Sinon -> corriger au tour suivant
    if (errors.length === 0) {
      emit({
        attempt,
        phase: 'done',
        label: `Validé au tour ${attempt}/${maxAttempts} sans erreur.`,
        files: Object.keys(project),
        engineUsed: lastEngineUsed,
      });
      return {
        ok: true,
        attemptsUsed,
        maxAttempts,
        project,
        extractedPaths: Array.from(extractedPathsSet),
        finalErrors: [],
        correctedErrorsHistory,
        lastEngineUsed,
        validation: lastValidation,
        execution: lastExecution,
        events,
      };
    }

    correctedErrorsHistory.push(...errors);
    if (attempt < maxAttempts) {
      emit({
        attempt,
        phase: 'correct',
        label: `Boucle de correction : envoi de ${errors.length} erreur(s) au tour ${attempt + 1}/${maxAttempts}`,
        errors,
      });
      currentRequest = `Corrige ces erreurs dans le projet complet et renvoie TOUS les fichiers corrigés sans aucun commentaire hors du code :\n${errors.map((e, i) => `${i + 1}. ${e}`).join('\n')}`;
    }
  }

  emit({
    attempt: attemptsUsed,
    phase: 'failed',
    label: `Boucle terminée après ${attemptsUsed}/${maxAttempts} tour(s) avec erreur(s) restante(s).`,
    errors: lastValidation.ok ? lastExecution?.runtimeErrors : lastValidation.errors,
    engineUsed: lastEngineUsed,
  });

  return {
    ok: false,
    attemptsUsed,
    maxAttempts,
    project,
    extractedPaths: Array.from(extractedPathsSet),
    finalErrors: lastValidation.ok ? lastExecution?.runtimeErrors || [] : lastValidation.errors,
    correctedErrorsHistory,
    lastEngineUsed,
    validation: lastValidation,
    execution: lastExecution,
    events,
  };
}
