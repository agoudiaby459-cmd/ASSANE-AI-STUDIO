/**
 * ASSANE AI — Context Sanitizer & Essential File Safety Guards
 *
 * Prevents:
 *  - Huge files / minified bundles / inline base64 blobs from overflowing LLM context windows.
 *  - Broken JSON when capping tool results sent back to Gemini / Z.ai.
 *  - Accidental deletion or truncation of essential files (index.html, package.json, entry points).
 *  - Giant inline base64 favicons in index.html that cause Vite's `eof-in-tag` error.
 *  - Unchecked SPA HTML fallbacks served in place of JavaScript (`Unexpected token '<'`).
 *  - Overconfident final report claims unsupported by real test evidence.
 */

export const MAX_INLINE_BASE64_HTML_CHARS = 4096;
export const MAX_MODEL_CONTEXT_CHARS = 16_000;
export const MAX_MODEL_LINE_CHARS = 1200;

const ERROR_LINE_RE =
  /\b(error|err!|exception|syntaxerror|typeerror|referenceerror|rangeerror|eof-in-tag|unexpected token|could not resolve|failed|failure|cannot find|missing|enoent|eaddrinuse|404|500|502|503|traceback|assert(?:ion)?error|fatal)\b/i;

const ESSENTIAL_FILE_PATTERNS: readonly RegExp[] = [
  /^index\.html$/i,
  /^package\.json$/i,
  /^vite\.config\.(?:ts|js|mjs|cjs)$/i,
  /^tsconfig(?:\.app|\.node)?\.json$/i,
  /^src\/main\.(?:tsx|jsx|ts|js)$/i,
  /^src\/app\.(?:tsx|jsx|ts|js)$/i,
];

export function normalizeRelPath(relPath: string): string {
  return String(relPath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '');
}

export function isEssentialProjectFile(relPath: string): boolean {
  const norm = normalizeRelPath(relPath);
  if (!norm) return false;
  return ESSENTIAL_FILE_PATTERNS.some((re) => re.test(norm));
}

export interface FileValidationResult {
  ok: boolean;
  reason?: string;
  warnings: string[];
}

export function findGiantInlineBase64Blobs(content: string, threshold = 1024): Array<{ index: number; length: number; prefix: string }> {
  const found: Array<{ index: number; length: number; prefix: string }> = [];
  const re = /data:[a-zA-Z0-9.+/-]+;base64,[A-Za-z0-9+/=_-]*/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    if (m[0].length >= threshold) {
      found.push({
        index: m.index,
        length: m[0].length,
        prefix: m[0].slice(0, 48),
      });
    }
  }
  return found;
}

export function validateEssentialFileWrite(relPath: string, content: string): FileValidationResult {
  const norm = normalizeRelPath(relPath);
  const warnings: string[] = [];

  if (typeof content !== 'string') {
    return { ok: false, reason: 'Contenu de fichier invalide (chaîne attendue).', warnings };
  }

  const trimmed = content.trim();
  if (isEssentialProjectFile(norm) && trimmed.length === 0) {
    return {
      ok: false,
      reason: `Écriture refusée : impossible de vider le fichier essentiel "${norm}". Fournissez une version complète valide.`,
      warnings,
    };
  }

  if (/^package\.json$/i.test(norm)) {
    try {
      const parsed = JSON.parse(content);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return {
          ok: false,
          reason: 'Écriture refusée : package.json doit contenir un objet JSON valide.',
          warnings,
        };
      }
    } catch (err) {
      return {
        ok: false,
        reason: `Écriture refusée : package.json invalide (${err instanceof Error ? err.message : 'JSON malformé'}).`,
        warnings,
      };
    }
  }

  if (/(^|\/)index\.html$/i.test(norm)) {
    // Block giant inline base64 blobs (especially base64 favicons that cause eof-in-tag when truncated)
    const giantBlobs = findGiantInlineBase64Blobs(content, MAX_INLINE_BASE64_HTML_CHARS);
    if (giantBlobs.length > 0) {
      const largest = giantBlobs.reduce((a, b) => (b.length > a.length ? b : a));
      return {
        ok: false,
        reason: `Écriture refusée dans "${norm}" : donnée base64 inline trop volumineuse (${largest.length} caractères, "${largest.prefix}..."). Cela risque de tronquer le HTML et provoquer l'erreur Vite "eof-in-tag". Utilisez un fichier statique (ex: public/favicon.png) référencé par <link rel="icon" href="/favicon.png" /> ou un SVG compact (< 1 Ko).`,
        warnings,
      };
    }

    // Detect truncated data:image/... attribute or unclosed tag at EOF (classic eof-in-tag signature)
    if (/<link\b[^>]*href\s*=\s*["']data:image\/[^"']*$/i.test(trimmed)) {
      return {
        ok: false,
        reason: `Écriture refusée dans "${norm}" : balise <link> favicon base64 tronquée détectée en fin de fichier (risque eof-in-tag).`,
        warnings,
      };
    }
    if (/<[a-zA-Z][^>]*$/.test(trimmed) && !/-->\s*$/.test(trimmed)) {
      return {
        ok: false,
        reason: `Écriture refusée dans "${norm}" : balise HTML non fermée en fin de fichier (eof-in-tag). Complétez la balise et fermez </html>.`,
        warnings,
      };
    }

    // Ensure balanced critical container tags
    const scriptOpens = (content.match(/<script\b[^>]*>/gi) || []).length;
    const scriptCloses = (content.match(/<\/script>/gi) || []).length;
    if (scriptOpens !== scriptCloses) {
      return {
        ok: false,
        reason: `Écriture refusée dans "${norm}" : balises <script> déséquilibrées (${scriptOpens} ouvertes / ${scriptCloses} fermées).`,
        warnings,
      };
    }
    const styleOpens = (content.match(/<style\b[^>]*>/gi) || []).length;
    const styleCloses = (content.match(/<\/style>/gi) || []).length;
    if (styleOpens !== styleCloses) {
      return {
        ok: false,
        reason: `Écriture refusée dans "${norm}" : balises <style> déséquilibrées (${styleOpens} ouvertes / ${styleCloses} fermées).`,
        warnings,
      };
    }

    // Soft warnings for smaller inline base64 blobs
    const mediumBlobs = findGiantInlineBase64Blobs(content, 1024);
    if (mediumBlobs.length > 0) {
      warnings.push(
        `Attention : ${mediumBlobs.length} bloc(s) base64 inline détecté(s) (> 1 Ko) dans ${norm}. Préférez des fichiers dans public/.`
      );
    }
    if (!/<\/html>/i.test(content)) {
      warnings.push(`Balise </html> absente dans ${norm}.`);
    }
  }

  return { ok: true, warnings };
}

export interface SanitizedTextResult {
  text: string;
  truncated: boolean;
  redactedBlobs: number;
  originalChars: number;
}

export function stripGiantBase64(text: string, minBlobChars = 512): { text: string; count: number } {
  if (!text || text.length < minBlobChars) return { text: text || '', count: 0 };
  let count = 0;
  const cleaned = text.replace(
    /data:[a-zA-Z0-9.+/-]+;base64,[A-Za-z0-9+/=_-]{512,}/g,
    (match) => {
      count += 1;
      const mimeMatch = match.match(/^data:([^;]+);base64,/);
      const mime = mimeMatch ? mimeMatch[1] : 'binary';
      return `[BASE64_OMITTED:${mime}:${match.length}_CHARS]`;
    }
  );
  return { text: cleaned, count };
}

export function sanitizeForModelContext(
  rawText: string,
  maxChars = MAX_MODEL_CONTEXT_CHARS
): SanitizedTextResult {
  const input = String(rawText ?? '');
  const originalChars = input.length;

  // 1. Strip huge base64 blobs first so they never bloat lines or context
  const blobStripped = stripGiantBase64(input, 512);
  let text = blobStripped.text;
  let truncated = blobStripped.count > 0;

  // 2. Cap ultra-long single lines (minified JS/CSS/JSON)
  const lines = text.split(/\r?\n/);
  const cappedLines = lines.map((line) => {
    if (line.length <= MAX_MODEL_LINE_CHARS) return line;
    truncated = true;
    const headLen = Math.floor(MAX_MODEL_LINE_CHARS * 0.6);
    const tailLen = Math.floor(MAX_MODEL_LINE_CHARS * 0.25);
    return `${line.slice(0, headLen)} ... [LINE_TRUNCATED_${line.length}_CHARS] ... ${line.slice(-tailLen)}`;
  });
  text = cappedLines.join('\n');

  // 3. If still over maxChars, keep head + error-bearing lines + tail
  if (text.length > maxChars) {
    truncated = true;
    const headBudget = Math.floor(maxChars * 0.35);
    const tailBudget = Math.floor(maxChars * 0.35);
    const errBudget = Math.max(800, maxChars - headBudget - tailBudget - 200);

    const head = text.slice(0, headBudget);
    const tail = text.slice(-tailBudget);
    const middleLines = text.slice(headBudget, text.length - tailBudget).split('\n');

    const errorLines: string[] = [];
    let errLen = 0;
    for (const ln of middleLines) {
      if (ERROR_LINE_RE.test(ln)) {
        const snippet = ln.slice(0, 400);
        if (errLen + snippet.length + 1 <= errBudget) {
          errorLines.push(snippet);
          errLen += snippet.length + 1;
        }
      }
    }

    const middleBlock =
      errorLines.length > 0
        ? `\n... [TRUNCATED_MIDDLE — ${errorLines.length} error/signal line(s) kept] ...\n${errorLines.join('\n')}\n... [END_ERRORS] ...\n`
        : `\n... [CONTENT_TRUNCATED: ${originalChars} chars total, showing head + tail] ...\n`;

    text = `${head}${middleBlock}${tail}`;
  }

  return {
    text,
    truncated,
    redactedBlobs: blobStripped.count,
    originalChars,
  };
}

export function compactToolPayloadForModel(
  payload: Record<string, unknown>,
  maxJsonChars = 14_000
): Record<string, unknown> {
  const sanitizeValue = (val: unknown, depth = 0): unknown => {
    if (val === null || val === undefined) return val;
    if (typeof val === 'string') {
      const cap = depth <= 1 ? 6000 : 2200;
      const cleaned = sanitizeForModelContext(val, cap);
      return cleaned.text;
    }
    if (typeof val === 'number' || typeof val === 'boolean') return val;
    if (depth >= 4) return '[NESTED_OMITTED]';
    if (Array.isArray(val)) {
      const slice = val.slice(0, depth <= 1 ? 40 : 20);
      const out = slice.map((item) => sanitizeValue(item, depth + 1));
      if (val.length > slice.length) {
        out.push(`[+${val.length - slice.length} élément(s) omis]`);
      }
      return out;
    }
    if (typeof val === 'object') {
      const out: Record<string, unknown> = {};
      const entries = Object.entries(val as Record<string, unknown>).slice(0, 40);
      for (const [k, v] of entries) {
        out[k] = sanitizeValue(v, depth + 1);
      }
      return out;
    }
    return String(val).slice(0, 200);
  };

  const sanitized = sanitizeValue(payload, 0) as Record<string, unknown>;
  const serialized = JSON.stringify(sanitized);
  if (serialized.length <= maxJsonChars) {
    return sanitized;
  }

  // Aggressive second pass keeping essential diagnostic fields intact as valid JSON
  const priorityKeys = [
    'ok',
    'error',
    'reason',
    'blocked',
    'mustChangeStrategy',
    'blockedDuplicateFailure',
    'note',
    'path',
    'url',
    'httpStatus',
    'status',
    'contentType',
    'browserMode',
    'jsExecuted',
    'playwrightAvailable',
    'bodySnippet',
    'exitCode',
    'failedFile',
    'visualHealth',
    'htmlFallbackIssues',
    'brokenAssets',
    'mimeIssues',
    'diagnostics',
    'recoveryGuidance',
    'stderr',
    'stdout',
  ];
  const compact: Record<string, unknown> = {};
  for (const key of priorityKeys) {
    if (key in sanitized) {
      const v = sanitized[key];
      compact[key] =
        typeof v === 'string'
          ? sanitizeForModelContext(v, key === 'stderr' || key === 'stdout' ? 2800 : 800).text
          : v;
    }
  }
  compact.truncatedForContext = true;
  compact.originalJsonChars = serialized.length;
  return compact;
}

export function extractBodySnippet(input: Buffer | string, maxChars = 200): string {
  const raw = Buffer.isBuffer(input) ? input.subarray(0, maxChars * 4).toString('utf8') : String(input || '');
  const stripped = stripGiantBase64(raw, 128).text;
  return stripped.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, maxChars);
}

export function detectHtmlInJsPayload(bodyStart: string): boolean {
  const sample = String(bodyStart || '').trimStart().slice(0, 120).toLowerCase();
  if (!sample) return false;
  return (
    sample.startsWith('<!doctype html') ||
    sample.startsWith('<html') ||
    sample.startsWith('<head') ||
    sample.startsWith('<body') ||
    sample.startsWith('<?xml') ||
    /^<[a-z!]/i.test(sample)
  );
}

export function hasUngroundedPositiveClaim(text: string): string[] {
  const checks: Array<{ label: string; re: RegExp }> = [
    { label: 'pleinement opérationnel', re: /pleinement op[eé]rationnel(?:le)?/i },
    { label: 'prêt à publier / production', re: /pr[eê]t[e]?\s+[aà]\s+(?:publier|d[eé]ployer|la production)/i },
    { label: 'téléchargement fonctionnel', re: /t[eé]l[eé]chargement\s+(?:est\s+)?fonctionnel/i },
    { label: 'zéro erreur console', re: /(?:z[eé]ro|aucune)\s+erreur\s+(?:en\s+)?console/i },
    { label: '100% fonctionnel', re: /100\s*%\s*fonctionnel(?:le)?/i },
  ];
  return checks.filter((c) => c.re.test(text)).map((c) => c.label);
}
