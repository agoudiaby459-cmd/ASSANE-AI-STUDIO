/**
 * ASSANE AI Studio — Fast In-Memory Preview Bundler (esbuild)
 *
 * Compiles generated React/TSX/Vite projects in memory (no temp disk writes)
 * into a self-contained HTML document ready for sandboxed iframe preview and
 * live QA bridge inspection/simulation.
 */

import * as esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';

export interface PreviewBundleResult {
  ok: boolean;
  html: string;
  errors: string[];
  mode: 'bundled' | 'standalone' | 'error';
  durationMs: number;
}

const VIRTUAL_NS = 'assane-virtual';
const SHIM_NS = 'assane-shim';

const SOURCE_EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js', '.mjs', '.cjs', '.json'];

const SHIMS: Record<string, string> = {
  clsx: `
export function clsx() {
  var i = 0, tmp, str = '', len = arguments.length;
  for (; i < len; i++) {
    if ((tmp = arguments[i])) {
      if (typeof tmp === 'string' || typeof tmp === 'number') {
        str += (str && ' ') + tmp;
      } else if (Array.isArray(tmp)) {
        var inner = clsx.apply(null, tmp);
        if (inner) str += (str && ' ') + inner;
      } else if (typeof tmp === 'object') {
        for (var k in tmp) {
          if (tmp[k]) str += (str && ' ') + k;
        }
      }
    }
  }
  return str;
}
export default clsx;
`,
  'tailwind-merge': `
export function twMerge() {
  var parts = [];
  for (var i = 0; i < arguments.length; i++) {
    var v = arguments[i];
    if (!v) continue;
    if (typeof v === 'string') parts.push(v);
    else if (Array.isArray(v)) parts.push(twMerge.apply(null, v));
  }
  return parts.join(' ').replace(/\\s+/g, ' ').trim();
}
export default twMerge;
`,
  'class-variance-authority': `
export function cva(base, config) {
  return function(props) {
    var out = [base || ''];
    if (config && config.variants) {
      var p = Object.assign({}, config.defaultVariants || {}, props || {});
      for (var k in config.variants) {
        var val = p[k];
        if (val != null && config.variants[k][val]) out.push(config.variants[k][val]);
      }
    }
    if (props && props.className) out.push(props.className);
    if (props && props.class) out.push(props.class);
    return out.filter(Boolean).join(' ');
  };
}
export default cva;
`,
};

function normalizePath(p: string): string {
  return String(p || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '');
}

function escapeHtmlText(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function resolveVirtualFile(files: Map<string, string>, baseDir: string, spec: string): string | null {
  const cleanedSpec = spec.split('?')[0].split('#')[0];
  let candidate: string;
  if (cleanedSpec.startsWith('@/')) {
    candidate = `src/${cleanedSpec.slice(2)}`;
  } else if (cleanedSpec.startsWith('/')) {
    candidate = cleanedSpec.replace(/^\/+/, '');
  } else {
    candidate = normalizePath(path.posix.join(baseDir || '.', cleanedSpec));
  }

  const tries = [
    candidate,
    ...SOURCE_EXTENSIONS.map((ext) => candidate + ext),
    ...SOURCE_EXTENSIONS.map((ext) => `${candidate}/index${ext}`),
    candidate + '.css',
  ];

  for (const t of tries) {
    if (files.has(t)) return t;
  }
  return null;
}

function stripUnbuiltViteScripts(html: string): string {
  return html
    .replace(
      /<script\b[^>]*\bsrc\s*=\s*["'](?:\.?\/)?(?:src\/|@vite\/|@react-refresh)[^"']*["'][^>]*>\s*<\/script>/gi,
      ''
    )
    .replace(
      /<link\b[^>]*\bhref\s*=\s*["'](?:\.?\/)?(?:src\/|@vite\/)[^"']*["'][^>]*\/?>/gi,
      ''
    );
}

function sanitizeTailwindDirectives(css: string): string {
  return css
    .replace(/@import\s+["']tailwindcss["'];?/gi, '')
    .replace(/@tailwind\s+(?:base|components|utilities);?/gi, '')
    .replace(/@apply\s+[^;]+;/gi, '');
}

function detectLocalPackageExists(pkgName: string): boolean {
  const baseName = pkgName.startsWith('@')
    ? pkgName.split('/').slice(0, 2).join('/')
    : pkgName.split('/')[0];
  return fs.existsSync(path.join(process.cwd(), 'node_modules', baseName));
}

function buildErrorHtml(errors: string[], baseHtml?: string): string {
  const listHtml = errors
    .slice(0, 6)
    .map((e) => `<pre style="margin:0;white-space:pre-wrap;word-break:break-word;font-size:12px;line-height:1.45;">${escapeHtmlText(e)}</pre>`)
    .join('<hr style="border:0;border-top:1px solid #fecdd3;margin:10px 0;"/>');
  const titleMatch = baseHtml?.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1] : 'Erreur de compilation';

  return `<!doctype html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}</title>
</head>
<body style="margin:0;padding:24px;font-family:system-ui,-apple-system,sans-serif;background:#fff1f2;color:#881337;">
  <div id="root">
    <div style="max-width:760px;margin:0 auto;background:#ffffff;border:1px solid #fecdd3;border-radius:14px;padding:18px 20px;box-shadow:0 1px 3px rgba(0,0,0,0.05);">
      <h2 style="margin:0 0 8px 0;font-size:15px;font-weight:700;color:#be123c;">Erreur de compilation de l’aperçu</h2>
      <div role="alert" class="error">${listHtml}</div>
    </div>
  </div>
  <script>console.error(${JSON.stringify(errors.join('\n').slice(0, 1200))});</script>
</body>
</html>`;
}

function composeFinalHtml(params: {
  rawIndexHtml: string;
  collectedCss: string[];
  jsBundle: string;
  externalImports: string[];
}): string {
  let html = params.rawIndexHtml && /<html\b/i.test(params.rawIndexHtml)
    ? stripUnbuiltViteScripts(params.rawIndexHtml)
    : `<!doctype html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Aperçu ASSANE AI Studio</title>
</head>
<body>
  <div id="root"></div>
</body>
</html>`;

  if (!/id\s*=\s*["']root["']/i.test(html)) {
    html = html.replace(/<\/body>/i, '<div id="root"></div>\n</body>');
  }

  const headInjections: string[] = [];

  if (!/cdn\.tailwindcss\.com/i.test(html)) {
    headInjections.push('<script src="https://cdn.tailwindcss.com"></script>');
  }

  if (params.externalImports.length > 0) {
    const importsMap: Record<string, string> = {};
    for (const pkg of params.externalImports) {
      importsMap[pkg] = `https://esm.sh/${pkg}?external=react,react-dom`;
    }
    headInjections.push(
      `<script type="importmap">${JSON.stringify({ imports: importsMap }).replace(/<\/script/gi, '<\\/script')}</script>`
    );
  }

  if (params.collectedCss.length > 0) {
    const mergedCss = params.collectedCss.join('\n\n').replace(/<\/style/gi, '<\\/style');
    headInjections.push(`<style data-assane-bundled-css="true">\n${mergedCss}\n</style>`);
  }

  if (/<head\b[^>]*>/i.test(html)) {
    html = html.replace(/<\/head>/i, `${headInjections.join('\n')}\n</head>`);
  } else {
    html = html.replace(/<html\b[^>]*>/i, (m) => `${m}\n<head>${headInjections.join('\n')}</head>`);
  }

  const safeJs = params.jsBundle.replace(/<\/script/gi, '<\\/script');
  const scriptTag = `<script type="module" data-assane-bundled-js="true">\n${safeJs}\n</script>`;

  if (/<\/body>/i.test(html)) {
    html = html.replace(/<\/body>/i, `${scriptTag}\n</body>`);
  } else {
    html += `\n${scriptTag}`;
  }

  return html;
}

export async function bundleProjectForPreview(
  rawFiles: Record<string, string>
): Promise<PreviewBundleResult> {
  const start = Date.now();
  const files = new Map<string, string>();
  for (const [k, v] of Object.entries(rawFiles || {})) {
    if (typeof v === 'string') {
      files.set(normalizePath(k), v);
    }
  }

  const rawIndexHtml = files.get('index.html') || files.get('public/index.html') || '';
  const hasReactEntry =
    files.has('src/main.tsx') ||
    files.has('src/main.jsx') ||
    files.has('src/main.ts') ||
    files.has('src/main.js') ||
    files.has('src/App.tsx') ||
    files.has('src/App.jsx') ||
    files.has('App.tsx') ||
    files.has('App.jsx');

  // If it's a pure standalone HTML project, inline local CSS/JS directly
  const isUnbuiltViteIndex =
    /<script\b[^>]*\bsrc\s*=\s*["'](?:\.?\/)?src\/main\.(?:tsx|jsx|ts|js)(?:\?[^"']*)?["']/i.test(
      rawIndexHtml
    );
  if (!hasReactEntry || (rawIndexHtml && !isUnbuiltViteIndex && !files.has('src/App.tsx') && !files.has('src/App.jsx'))) {
    let html = rawIndexHtml || `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Aperçu</title></head><body><div id="root"></div></body></html>`;
    const isExt = (ref: string) => /^(?:https?:|\/\/|data:|blob:|#|mailto:|tel:)/i.test(ref.trim());
    html = html.replace(/<link\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*\/?>/gi, (full, href: string) => {
      if (!/rel\s*=\s*["']stylesheet["']/i.test(full) || isExt(href)) return full;
      const css = files.get(normalizePath(href));
      if (typeof css !== 'string') return full;
      return `<style data-inlined="${normalizePath(href)}">\n${css.replace(/<\/style/gi, '<\\/style')}\n</style>`;
    });
    html = html.replace(
      /<script\b([^>]*)\bsrc\s*=\s*["']([^"']+)["']([^>]*)>\s*<\/script>/gi,
      (full, before: string, src: string, after: string) => {
        if (isExt(src)) return full;
        const js = files.get(normalizePath(src));
        if (typeof js !== 'string') return full;
        const isMod = /\btype\s*=\s*["']module["']/i.test(`${before} ${after}`);
        return `<script${isMod ? ' type="module"' : ''} data-inlined="${normalizePath(src)}">\n${js.replace(/<\/script/gi, '<\\/script')}\n</script>`;
      }
    );
    return {
      ok: true,
      html,
      errors: [],
      mode: 'standalone',
      durationMs: Date.now() - start,
    };
  }

  // Synthesize entry file if src/App exists without src/main
  let entryPath =
    ['src/main.tsx', 'src/main.jsx', 'src/main.ts', 'src/main.js'].find((p) => files.has(p)) || '';

  if (!entryPath) {
    const appPath = ['src/App.tsx', 'src/App.jsx', 'App.tsx', 'App.jsx'].find((p) => files.has(p)) || 'src/App.tsx';
    const cssImport = files.has('src/index.css') ? "import './src/index.css';\n" : '';
    const virtualEntry = '__assane_entry__.tsx';
    files.set(
      virtualEntry,
      `import React from 'react';
import { createRoot } from 'react-dom/client';
${cssImport}import App from './${appPath.replace(/\.(tsx|jsx|ts|js)$/, '')}';
const rootEl = document.getElementById('root') || document.body.appendChild(document.createElement('div'));
if (!rootEl.id) rootEl.id = 'root';
createRoot(rootEl).render(<App />);
`
    );
    entryPath = virtualEntry;
  }

  const collectedCss: string[] = [];
  const seenCss = new Set<string>();
  const externalImports = new Set<string>();

  const rootResolveDir = process.cwd();

  const virtualPlugin: esbuild.Plugin = {
    name: 'assane-virtual-preview',
    setup(build) {
      build.onResolve({ filter: /.*/ }, async (args) => {
        const spec = args.path;
        if (!spec || spec.startsWith('data:') || spec.startsWith('http://') || spec.startsWith('https://')) {
          return { path: spec, external: true };
        }

        // Resolve relative & @/ imports inside virtual project files
        if (
          args.kind === 'entry-point' ||
          (args.namespace === VIRTUAL_NS &&
            (spec.startsWith('.') || spec.startsWith('@/') || spec.startsWith('/src/')))
        ) {
          const baseDir = args.importer && args.namespace === VIRTUAL_NS
            ? path.posix.dirname(args.importer)
            : '';
          const resolved = resolveVirtualFile(files, baseDir, spec);
          if (resolved) {
            return { path: resolved, namespace: VIRTUAL_NS };
          }
          // Missing local asset/CSS: stub cleanly
          if (/\.css$/i.test(spec)) {
            return { path: spec, namespace: SHIM_NS, pluginData: { kind: 'empty-css' } };
          }
        }

        // Only intercept bare specifiers coming from our virtual project files
        if (args.namespace !== VIRTUAL_NS && args.kind !== 'entry-point') {
          return undefined;
        }

        // Alias framer-motion to installed motion/react
        if (spec === 'framer-motion') {
          const motionEntry = requireResolveSafe('motion/react');
          if (motionEntry) return { path: motionEntry };
          return build.resolve('motion/react', { resolveDir: rootResolveDir, kind: args.kind });
        }

        // Check local node_modules (react, react-dom, lucide-react, motion, etc.)
        if (detectLocalPackageExists(spec)) {
          return build.resolve(spec, { resolveDir: rootResolveDir, kind: args.kind });
        }

        // Built-in lightweight shims for common utility packages
        if (spec in SHIMS) {
          return { path: spec, namespace: SHIM_NS, pluginData: { kind: 'js-shim', code: SHIMS[spec] } };
        }

        // Any other external package -> esm.sh importmap (avoids hard bundle crash)
        if (/^[@a-z0-9]/i.test(spec)) {
          externalImports.add(spec);
          return { path: spec, external: true };
        }

        return undefined;
      });

      build.onLoad({ filter: /.*/, namespace: SHIM_NS }, (args) => {
        const data = args.pluginData as { kind?: string; code?: string } | undefined;
        if (data?.kind === 'empty-css') {
          return { contents: '', loader: 'js', resolveDir: rootResolveDir };
        }
        return { contents: data?.code || 'export default {};', loader: 'js', resolveDir: rootResolveDir };
      });

      build.onLoad({ filter: /.*/, namespace: VIRTUAL_NS }, (args) => {
        const content = files.get(args.path) ?? '';
        const ext = path.posix.extname(args.path).toLowerCase();

        if (ext === '.css') {
          if (!seenCss.has(args.path)) {
            seenCss.add(args.path);
            collectedCss.push(sanitizeTailwindDirectives(content));
          }
          return { contents: '/* css collected */', loader: 'js', resolveDir: rootResolveDir };
        }
        if (ext === '.json') {
          return { contents: content, loader: 'json', resolveDir: rootResolveDir };
        }
        if (ext === '.tsx') return { contents: content, loader: 'tsx', resolveDir: rootResolveDir };
        if (ext === '.ts') return { contents: content, loader: 'ts', resolveDir: rootResolveDir };
        if (ext === '.jsx') return { contents: content, loader: 'jsx', resolveDir: rootResolveDir };
        if (ext === '.svg') {
          return {
            contents: `export default ${JSON.stringify(`data:image/svg+xml,${encodeURIComponent(content)}`)};`,
            loader: 'js',
            resolveDir: rootResolveDir,
          };
        }
        return { contents: content, loader: 'js', resolveDir: rootResolveDir };
      });
    },
  };

  try {
    const result = await esbuild.build({
      entryPoints: [entryPath],
      bundle: true,
      minify: true,
      keepNames: true,
      write: false,
      format: 'esm',
      platform: 'browser',
      target: ['es2020'],
      jsx: 'automatic',
      jsxImportSource: 'react',
      define: {
        'process.env.NODE_ENV': '"development"',
      },
      nodePaths: [path.join(process.cwd(), 'node_modules')],
      plugins: [virtualPlugin],
      logLevel: 'silent',
    });

    const jsOutput = result.outputFiles?.[0]?.text || '';
    const html = composeFinalHtml({
      rawIndexHtml,
      collectedCss,
      jsBundle: jsOutput,
      externalImports: Array.from(externalImports),
    });

    return {
      ok: true,
      html,
      errors: [],
      mode: 'bundled',
      durationMs: Date.now() - start,
    };
  } catch (err) {
    const buildErr = err as { errors?: Array<{ text?: string; location?: { file?: string; line?: number; column?: number } | null }>; message?: string };
    const formattedErrors =
      Array.isArray(buildErr.errors) && buildErr.errors.length > 0
        ? buildErr.errors.map((e) => {
            const loc = e.location
              ? `${e.location.file || 'fichier'}:${e.location.line ?? 0}:${e.location.column ?? 0} — `
              : '';
            return `${loc}${e.text || 'Erreur de syntaxe'}`;
          })
        : [buildErr.message || 'Erreur inconnue de compilation'];

    return {
      ok: false,
      html: buildErrorHtml(formattedErrors, rawIndexHtml),
      errors: formattedErrors,
      mode: 'error',
      durationMs: Date.now() - start,
    };
  }
}

function requireResolveSafe(spec: string): string | null {
  try {
    const pkgPath = path.join(process.cwd(), 'node_modules', 'motion', 'dist', 'es', 'react.mjs');
    if (spec === 'motion/react' && fs.existsSync(pkgPath)) return pkgPath;
    const alt = path.join(process.cwd(), 'node_modules', 'motion', 'react.js');
    if (spec === 'motion/react' && fs.existsSync(alt)) return alt;
  } catch {
    // Fallback to normal node resolution
  }
  return null;
}
