import { useEffect, useMemo, useRef, useState } from 'react';
import {
  SandpackConsole,
  SandpackLayout,
  SandpackPreview,
  SandpackProvider,
} from '@codesandbox/sandpack-react';
import {
  AlertCircle,
  Box,
  CheckCircle2,
  Cloud,
  Download,
  ExternalLink,
  Github,
  Globe,
  Loader2,
  Lock,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Tablet,
  Terminal,
  X,
  XCircle,
} from 'lucide-react';
import type { ProjectBranding, ProjectFile } from '../types.ts';
import { getAuthHeaders } from '../lib/firebase.ts';
import {
  createBridgeNonce,
  createPreviewBridgeController,
  injectBridgeIntoHtml,
  inlineProjectWithBridge,
  type BridgeDownloadCheckResult,
  type BridgeRuntimeAudit,
  type PreviewBridgeController,
} from '../lib/previewBridge.ts';
import { DEFAULT_MAIN_TSX_CODE } from '../lib/starterTemplate.ts';
import type { PlaywrightInspectView } from './CollaborativeMissionPanel.tsx';

interface LivePreviewPaneProps {
  projectId?: string;
  projectName: string;
  slug: string;
  files: ProjectFile[];
  branding: ProjectBranding | null;
  liveUrl?: string;
  previewServerUrl?: string | null;
  previewServerPort?: number | null;
  defaultMode?: 'web' | 'sandbox';
  onExportGitHub?: () => void;
  onDeployCloudflare?: () => void;
  deployBusy?: boolean;
  onBridgeReady?: (controller: PreviewBridgeController | null) => void;
  onRegisterRecompile?: (fn: ((overrideFiles?: Record<string, string>) => Promise<void>) | null) => void;
}

function isUnbuiltViteHtmlClient(html: string): boolean {
  if (!html) return false;
  return (
    /<script\b[^>]*\bsrc\s*=\s*["'](?:\.?\/)?src\/main\.(?:tsx|jsx|ts|js)(?:\?[^"']*)?["']/i.test(
      html
    ) ||
    /<script\b[^>]*\bsrc\s*=\s*["']\/@vite\/client(?:\?[^"']*)?["']/i.test(html) ||
    /\/@react-refresh\b/i.test(html)
  );
}

function sanitizeSrcDocHtml(html: string): string {
  return html
    .replace(
      /<script\b[^>]*\bsrc\s*=\s*["'](?:\/src\/|\/@vite\/|\/@react-refresh)[^"']*["'][^>]*>\s*<\/script>/gi,
      ''
    )
    .replace(
      /<link\b[^>]*\bhref\s*=\s*["']\/(?:src|assets|@vite)\/[^"']*["'][^>]*\/?>/gi,
      ''
    );
}

function isSafePreviewUrl(rawUrl?: string | null): boolean {
  const url = (rawUrl || '').trim();
  if (!url) return false;
  if (url.startsWith('/')) {
    return (
      url.startsWith('/api/live-preview/') ||
      url.startsWith('/app/') ||
      url.startsWith('/published/')
    );
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    if (typeof window !== 'undefined' && parsed.origin === window.location.origin) {
      return (
        parsed.pathname.startsWith('/api/live-preview/') ||
        parsed.pathname.startsWith('/app/') ||
        parsed.pathname.startsWith('/published/')
      );
    }
    return true;
  } catch {
    return false;
  }
}

export function LivePreviewPane({
  projectId,
  projectName,
  slug,
  files,
  branding,
  liveUrl,
  previewServerUrl,
  previewServerPort,
  defaultMode = 'web',
  onExportGitHub,
  onDeployCloudflare,
  deployBusy = false,
  onBridgeReady,
  onRegisterRecompile,
}: LivePreviewPaneProps) {
  const [mode, setMode] = useState<'web' | 'sandbox'>(defaultMode);
  const [viewport, setViewport] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [showConsole, setShowConsole] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [compiling, setCompiling] = useState(false);
  const [bundledHtml, setBundledHtml] = useState<string | null>(null);
  const [bundleVersion, setBundleVersion] = useState(0);
  const [clientAudit, setClientAudit] = useState<BridgeRuntimeAudit | null>(null);
  const [downloadCheck, setDownloadCheck] = useState<BridgeDownloadCheckResult | null>(null);
  const [pwResult, setPwResult] = useState<PlaywrightInspectView | null>(null);
  const [qaChecking, setQaChecking] = useState<'runtime' | 'download' | 'playwright' | null>(null);
  const [qaPanelOpen, setQaPanelOpen] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const controllerRef = useRef<PreviewBridgeController | null>(null);
  const compileSeqRef = useRef(0);
  const bridgeNonce = useMemo(() => createBridgeNonce(), [projectName, slug, refreshTick, bundleVersion]);

  useEffect(() => {
    const ctrl = createPreviewBridgeController(() => iframeRef.current, bridgeNonce);
    controllerRef.current = ctrl;
    onBridgeReady?.(ctrl);
    return () => {
      controllerRef.current = null;
      onBridgeReady?.(null);
    };
  }, [bridgeNonce, onBridgeReady]);

  const safePreviewServerUrl = isSafePreviewUrl(previewServerUrl) ? previewServerUrl || '' : '';
  const safeLiveUrl = isSafePreviewUrl(liveUrl) ? liveUrl || '' : '';
  const activeUrl = safePreviewServerUrl || safeLiveUrl || '';

  const hasReactSource = useMemo(
    () =>
      files.some(
        (f) =>
          f.path === 'src/App.tsx' ||
          f.path === 'src/App.jsx' ||
          f.path === 'App.tsx' ||
          f.path === 'App.jsx' ||
          f.path === 'src/main.tsx' ||
          f.path === 'src/main.jsx'
      ),
    [files]
  );

  const standaloneHtmlFile = useMemo(
    () =>
      files.find((f) => f.path === 'dist/index.html' && !isUnbuiltViteHtmlClient(f.content)) ||
      files.find((f) => f.path === 'preview/index.html' && !isUnbuiltViteHtmlClient(f.content)) ||
      files.find((f) => f.path === 'index.html' && !isUnbuiltViteHtmlClient(f.content)) ||
      files.find((f) => f.path.endsWith('.html') && !isUnbuiltViteHtmlClient(f.content)) ||
      null,
    [files]
  );

  const hasOnlyUnbuiltViteHtml = useMemo(
    () =>
      !standaloneHtmlFile &&
      files.some((f) => f.path.endsWith('.html') && isUnbuiltViteHtmlClient(f.content)),
    [files, standaloneHtmlFile]
  );

  const filesSignature = useMemo(() => {
    let hash = `${files.length}:`;
    for (const f of files) {
      if (
        f.path === 'index.html' ||
        f.path.startsWith('src/') ||
        f.path.endsWith('.css') ||
        f.path.endsWith('.tsx') ||
        f.path.endsWith('.ts') ||
        f.path.endsWith('.jsx') ||
        f.path.endsWith('.js')
      ) {
        hash += `${f.path}:${f.content.length}:${f.content.slice(-32)}|`;
      }
    }
    return hash;
  }, [files]);

  const compileFromFileMap = useMemo(() => {
    return async (fileMap: Record<string, string>) => {
      const seq = ++compileSeqRef.current;
      setCompiling(true);
      setLoadError(null);
      try {
        const headers = await getAuthHeaders();
        const resp = await fetch('/api/preview/bundle', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ files: fileMap }),
        });
        const data = (await resp.json().catch(() => null)) as {
          ok?: boolean;
          html?: string;
          errors?: string[];
          error?: string;
        } | null;
        if (seq !== compileSeqRef.current) return;
        if (data && typeof data.html === 'string' && data.html.trim()) {
          controllerRef.current?.markReloading();
          setBundledHtml(data.html);
          setBundleVersion((v) => v + 1);
          // Switch back to bridge-enabled iframe if user was on Sandpack during QA sync
          setMode('web');
          if (data.ok === false && Array.isArray(data.errors) && data.errors.length > 0) {
            setLoadError(data.errors[0]);
          }
        } else {
          setLoadError(data?.error || 'Impossible de compiler l’aperçu.');
        }
      } catch (err) {
        if (seq !== compileSeqRef.current) return;
        setLoadError(err instanceof Error ? err.message : 'Erreur réseau lors de la compilation.');
      } finally {
        if (seq === compileSeqRef.current) {
          setCompiling(false);
        }
      }
    };
  }, []);

  // Register instant zero-debounce recompile callback for Studio QA loop
  useEffect(() => {
    if (!onRegisterRecompile) return;
    const fn = async (overrideFiles?: Record<string, string>) => {
      const map: Record<string, string> = {};
      if (overrideFiles && Object.keys(overrideFiles).length > 0) {
        Object.assign(map, overrideFiles);
      } else {
        for (const f of files) map[f.path] = f.content;
      }
      if (Object.keys(map).length === 0) return;
      await compileFromFileMap(map);
    };
    onRegisterRecompile(fn);
    return () => onRegisterRecompile(null);
  }, [onRegisterRecompile, files, compileFromFileMap]);

  // Automatically bundle React/TSX/Vite projects into bridge-enabled iframe on any file edit
  useEffect(() => {
    if (!hasReactSource && !hasOnlyUnbuiltViteHtml) {
      setBundledHtml(null);
      return;
    }
    if (safePreviewServerUrl) return;
    const timer = window.setTimeout(() => {
      const fileMap: Record<string, string> = {};
      for (const f of files) fileMap[f.path] = f.content;
      void compileFromFileMap(fileMap);
    }, 150);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filesSignature, hasReactSource, hasOnlyUnbuiltViteHtml, safePreviewServerUrl, refreshTick]);

  const previewHtml = useMemo(() => {
    const runtimeOpts = {
      runtimeOrigin: typeof window !== 'undefined' ? window.location.origin : '',
      projectId: projectId || slug || 'default',
    };
    if (bundledHtml) {
      return injectBridgeIntoHtml(bundledHtml, bridgeNonce, runtimeOpts);
    }
    if (standaloneHtmlFile?.content) {
      const fileMap: Record<string, string> = {};
      for (const f of files) {
        fileMap[f.path] = f.content;
      }
      // Inline local CSS/JS and inject nonce-authenticated bridge.js for live QA inspection & simulation
      const raw = inlineProjectWithBridge(
        {
          ...fileMap,
          'index.html': sanitizeSrcDocHtml(standaloneHtmlFile.content),
        },
        bridgeNonce,
        runtimeOpts
      );
      return raw;
    }

    const bg = branding?.backgroundColor || '#f8fafc';
    const appName = (branding?.appName || projectName)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

    return inlineProjectWithBridge(
      {
        'index.html': `<!doctype html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${appName}</title>
  <script src="https://cdn.tailwindcss.com"></script>
</head>
<body style="background:${bg};color:#334155;" class="min-h-screen flex items-center justify-center p-6 font-sans">
  <div class="max-w-sm w-full text-center space-y-2 bg-white border border-slate-200 rounded-2xl p-6 shadow-sm">
    <p class="text-sm font-semibold text-slate-900">${appName}</p>
    <p class="text-xs text-slate-500">Aucun aperçu HTML autonome ou compilé disponible. Ouvrez l’onglet React Live ou lancez Studio QA.</p>
  </div>
</body>
</html>`,
      },
      bridgeNonce,
      runtimeOpts
    );
  }, [bundledHtml, standaloneHtmlFile, files, branding, projectName, bridgeNonce, projectId, slug]);

  const sandpackConfig = useMemo(() => {
    const sandpackFiles: Record<string, string> = {};
    const isTsProject = files.some((f) => f.path.endsWith('.tsx') || f.path.endsWith('.ts'));

    for (const f of files) {
      if (
        f.path.startsWith('android/') ||
        f.path.startsWith('.github/') ||
        f.path.startsWith('sql/') ||
        f.path === 'preview/index.html' ||
        f.path === 'capacitor.config.ts'
      ) {
        continue;
      }
      if (f.path === 'src/App.tsx' || f.path === 'src/App.jsx') {
        sandpackFiles['/App.tsx'] = f.content;
      } else if (f.path === 'src/main.tsx' || f.path === 'src/main.jsx') {
        sandpackFiles['/index.tsx'] = f.content.replace(/['"]\.\/App(\.tsx)?['"]/g, "'./App'");
      } else if (f.path.startsWith('src/')) {
        sandpackFiles[`/${f.path.slice(4)}`] = f.content;
      } else if (f.path === 'App.tsx' || f.path === 'App.jsx' || f.path === 'styles.css') {
        sandpackFiles[`/${f.path}`] = f.content;
      }
    }

    if (!sandpackFiles['/App.tsx'] && !sandpackFiles['/App.jsx']) {
      sandpackFiles['/App.tsx'] = `export default function App() {
  return (
    <div style={{ padding: 24, fontFamily: 'sans-serif', color: '#e2e8f0', background: '#050914', minHeight: '100vh' }}>
      <h2>${branding?.appName || projectName}</h2>
      <p>Aperçu React actif.</p>
    </div>
  );
}`;
    }

    if (!sandpackFiles['/index.tsx'] && !sandpackFiles['/index.jsx']) {
      sandpackFiles['/index.tsx'] = DEFAULT_MAIN_TSX_CODE.replace(
        /['"]\.\/App(\.tsx)?['"]/g,
        "'./App'"
      );
    }

    const dependencies: Record<string, string> = {
      react: '^18.2.0',
      'react-dom': '^18.2.0',
      'lucide-react': '^0.454.0',
    };

    const pkgFile = files.find((f) => f.path === 'package.json');
    if (pkgFile) {
      try {
        const parsed = JSON.parse(pkgFile.content) as { dependencies?: Record<string, string> };
        if (parsed.dependencies && typeof parsed.dependencies === 'object') {
          for (const [dep, ver] of Object.entries(parsed.dependencies)) {
            if (
              typeof ver === 'string' &&
              !dep.startsWith('@capacitor/') &&
              dep !== 'express' &&
              dep !== 'pg'
            ) {
              dependencies[dep] = ver;
            }
          }
        }
      } catch {
        // Keep safe defaults
      }
    }

    return {
      template: isTsProject ? ('react-ts' as const) : ('react' as const),
      files: sandpackFiles,
      dependencies,
    };
  }, [files, branding?.appName, projectName]);

  const handleOpenNewTab = () => {
    if (activeUrl && (/^https?:\/\//i.test(activeUrl) || activeUrl.startsWith('/'))) {
      const a = document.createElement('a');
      a.href = activeUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }
    const blob = new Blob([previewHtml], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  const handleRunClientRuntimeAudit = async () => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    setQaChecking('runtime');
    setQaPanelOpen(true);
    try {
      const ready = await ctrl.waitForReady(3500);
      if (!ready) {
        setClientAudit(null);
        setLoadError('Le pont client de l’aperçu n’est pas encore prêt.');
        return;
      }
      const res = await ctrl.inspectRuntime();
      setClientAudit(res);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Erreur audit runtime client.');
    } finally {
      setQaChecking(null);
    }
  };

  const handleTestDownload = async () => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    setQaChecking('download');
    setQaPanelOpen(true);
    try {
      const ready = await ctrl.waitForReady(3500);
      if (!ready) {
        setDownloadCheck({
          status: 'unverified',
          triggered: false,
          source: 'none',
          reason: 'Aperçu client non prêt : impossible de déclencher le test de téléchargement.',
          newErrors: [],
        });
        return;
      }
      const res = await ctrl.verifyDownload();
      setDownloadCheck(res);
    } catch (err) {
      setDownloadCheck({
        status: 'unverified',
        triggered: false,
        source: 'none',
        reason: err instanceof Error ? err.message : 'Erreur vérification téléchargement.',
        newErrors: [],
      });
    } finally {
      setQaChecking(null);
    }
  };

  const handleRunLocalPlaywright = async () => {
    if (!safePreviewServerUrl || !safePreviewServerUrl.startsWith('/api/live-preview/')) return;
    setQaChecking('playwright');
    setQaPanelOpen(true);
    try {
      const headers = await getAuthHeaders();
      const vpWidth = viewport === 'mobile' ? 390 : viewport === 'tablet' ? 768 : 1440;
      const vpHeight = viewport === 'mobile' ? 844 : viewport === 'tablet' ? 1024 : 900;
      const localUrl = `http://127.0.0.1:3000${safePreviewServerUrl}`;
      const resp = await fetch('/api/agent-tools/browser/inspect', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: localUrl,
          screenshot: true,
          width: vpWidth,
          height: vpHeight,
        }),
      });
      const raw = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
      if (!resp.ok || !raw || typeof raw.error === 'string') {
        const errMsg = raw && typeof raw.error === 'string' ? raw.error : `HTTP ${resp.status}`;
        setPwResult({
          ok: false,
          available: false,
          browserMode: 'playwright-unavailable',
          url: localUrl,
          viewport: { width: vpWidth, height: vpHeight },
          headings: [],
          buttons: [],
          links: [],
          consoleErrors: [],
          pageErrors: [],
          failedRequests: [],
          httpErrors: [],
          durationMs: 0,
          error: errMsg,
          limitations: ['Playwright / Chromium non disponible ou URL refusée côté serveur.'],
        });
        return;
      }
      const issues = Array.isArray(raw.issues) ? (raw.issues as Array<{ type: string; message: string; url?: string }>) : [];
      setPwResult({
        ok: Boolean(raw.ok),
        available: true,
        browserMode: 'playwright-chromium',
        url: String(raw.url || localUrl),
        finalUrl: String(raw.url || localUrl),
        title: typeof raw.title === 'string' ? raw.title : undefined,
        viewport: (raw.viewport as { width: number; height: number }) || { width: vpWidth, height: vpHeight },
        headings: Array.isArray(raw.headings) ? raw.headings.map(String) : [],
        buttons: Array.isArray(raw.buttons) ? raw.buttons.map(String) : [],
        links: Array.isArray(raw.links) ? raw.links.map((l) => ({ text: String(l), href: '' })) : [],
        consoleErrors: issues.filter((i) => i.type === 'console').map((i) => i.message),
        pageErrors: issues.filter((i) => i.type === 'pageerror').map((i) => i.message),
        failedRequests: issues.filter((i) => i.type === 'requestfailed').map((i) => ({ url: i.url || '', method: 'GET', reason: i.message })),
        httpErrors: issues.filter((i) => i.type === 'http').map((i) => ({ url: i.url || '', status: Number(i.message.replace(/\D/g, '')) || 400, statusText: i.message })),
        screenshotBase64: typeof raw.screenshotBase64 === 'string' ? raw.screenshotBase64 : undefined,
        durationMs: typeof raw.durationMs === 'number' ? raw.durationMs : 0,
        limitations: [],
      });
    } catch (err) {
      setPwResult({
        ok: false,
        available: false,
        browserMode: 'playwright-unavailable',
        url: safePreviewServerUrl,
        viewport: { width: 1440, height: 900 },
        headings: [],
        buttons: [],
        links: [],
        consoleErrors: [],
        pageErrors: [],
        failedRequests: [],
        httpErrors: [],
        durationMs: 0,
        error: err instanceof Error ? err.message : 'Erreur appel Playwright.',
        limitations: ['Impossible de contacter /api/agent-tools/browser/inspect.'],
      });
    } finally {
      setQaChecking(null);
    }
  };

  const frameWidthClass =
    viewport === 'mobile'
      ? 'w-[375px] max-w-full rounded-[24px] border-4 border-slate-300 shadow-lg'
      : viewport === 'tablet'
        ? 'w-[768px] max-w-full rounded-xl border-2 border-slate-300 shadow-md'
        : 'w-full rounded-lg border border-slate-200 shadow-sm';

  return (
    <div className="flex flex-col h-full bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
      {/* Slim Light Browser Chrome Bar */}
      <div className="px-2.5 py-2 border-b border-slate-200 flex items-center gap-2 bg-white">
        <button
          type="button"
          onClick={() => {
            setLoadError(null);
            setRefreshTick((t) => t + 1);
          }}
          title="Actualiser l'aperçu"
          className="p-1 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100 shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5" />
        </button>

        {/* Real URL Pill */}
        <div className="flex-1 min-w-0 px-2.5 py-1 rounded-full bg-slate-50 border border-slate-200 flex items-center gap-1.5 text-[11px]">
          <Lock className="w-3 h-3 text-emerald-600 shrink-0" />
          <span className="font-mono text-slate-700 truncate flex-1">
            {safePreviewServerUrl
              ? `http://127.0.0.1:${previewServerPort ?? 'live'}/`
              : safeLiveUrl || `/${slug || 'projet'}`}
          </span>
          <span className="text-[10px] text-slate-400 hidden sm:inline shrink-0">
            {safePreviewServerUrl ? 'Serveur réel' : safeLiveUrl ? 'En ligne' : 'Local'}
          </span>
        </div>

        {/* Viewport switches */}
        <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 border border-slate-200 rounded-md shrink-0">
          <button
            type="button"
            onClick={() => setViewport('desktop')}
            title="Mode ordinateur"
            className={`px-1.5 py-1 rounded text-[11px] flex items-center gap-1 ${viewport === 'desktop' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-900'}`}
          >
            <Monitor className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setViewport('tablet')}
            title="Mode tablette"
            className={`px-1.5 py-1 rounded ${viewport === 'tablet' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-900'}`}
          >
            <Tablet className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setViewport('mobile')}
            title="Mode mobile"
            className={`px-1.5 py-1 rounded ${viewport === 'mobile' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-900'}`}
          >
            <Smartphone className="w-3.5 h-3.5" />
          </button>
        </div>

        {onExportGitHub && (
          <button
            type="button"
            onClick={onExportGitHub}
            disabled={deployBusy}
            title="Exporter vers GitHub"
            className="p-1 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md shrink-0 disabled:opacity-50"
          >
            <Github className="w-3.5 h-3.5" />
          </button>
        )}

        {onDeployCloudflare && (
          <button
            type="button"
            onClick={onDeployCloudflare}
            disabled={deployBusy}
            title="Déployer sur Cloudflare Pages"
            className="p-1 text-orange-600 hover:text-orange-700 hover:bg-orange-50 rounded-md shrink-0 disabled:opacity-50"
          >
            <Cloud className="w-3.5 h-3.5" />
          </button>
        )}

        <button
          type="button"
          onClick={handleOpenNewTab}
          title="Ouvrir dans un nouvel onglet"
          className="p-1 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md shrink-0"
        >
          <ExternalLink className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Mode Switch Strip */}
      <div className="px-2.5 py-1.5 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setLoadError(null);
              setMode('web');
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-0.5 text-[11px] font-medium rounded-full transition-colors ${
              mode === 'web'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/70'
            }`}
          >
            <Monitor className="w-3 h-3" />
            <span>Web</span>
          </button>

          {hasReactSource && (
            <button
              type="button"
              onClick={() => {
                setLoadError(null);
                setMode('sandbox');
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-0.5 text-[11px] font-medium rounded-full transition-colors ${
                mode === 'sandbox'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/70'
              }`}
            >
              <Box className="w-3 h-3" />
              <span>React Live</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap justify-end">
          {compiling && (
            <span className="text-[10px] font-medium text-indigo-600 animate-pulse">
              Compilation…
            </span>
          )}
          {mode === 'web' && (
            <>
              <button
                type="button"
                disabled={qaChecking !== null}
                onClick={() => void handleRunClientRuntimeAudit()}
                title="Vérifier JS runtime, console et réseau directement dans l’iframe navigateur (séparé de la sonde HTTP)"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              >
                {qaChecking === 'runtime' ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <ShieldCheck className="w-3 h-3 text-emerald-600" />
                )}
                <span>Vérif. client</span>
              </button>
              <button
                type="button"
                disabled={qaChecking !== null}
                onClick={() => void handleTestDownload()}
                title="Déclencher un vrai clic de téléchargement et vérifier le nom et la taille"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              >
                {qaChecking === 'download' ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Download className="w-3 h-3 text-indigo-600" />
                )}
                <span>Téléch.</span>
              </button>
              {safePreviewServerUrl.startsWith('/api/live-preview/') && (
                <button
                  type="button"
                  disabled={qaChecking !== null}
                  onClick={() => void handleRunLocalPlaywright()}
                  title="Inspection Playwright Chromium headless locale"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                >
                  {qaChecking === 'playwright' ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Globe className="w-3 h-3 text-sky-600" />
                  )}
                  <span>Playwright</span>
                </button>
              )}
            </>
          )}
          {mode === 'sandbox' && (
            <button
              type="button"
              onClick={() => setShowConsole((s) => !s)}
              title="Console aperçu"
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] ${
                showConsole
                  ? 'bg-indigo-100 text-indigo-800'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Terminal className="w-3 h-3" />
              <span>Console</span>
            </button>
          )}
        </div>
      </div>

      {qaPanelOpen && (clientAudit || downloadCheck || pwResult) && (
        <div className="px-3 py-2.5 bg-slate-50 border-b border-slate-200 text-[11px] space-y-2 max-h-56 overflow-y-auto">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-slate-800">
              Vérification navigateur réelle (séparée des sondes HTTP statiques)
            </span>
            <button
              type="button"
              onClick={() => setQaPanelOpen(false)}
              className="p-0.5 text-slate-400 hover:text-slate-800"
              aria-label="Fermer le panneau QA"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {clientAudit && (
            <div className="p-2 rounded-lg bg-white border border-slate-200 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-slate-900 inline-flex items-center gap-1">
                  {clientAudit.ok ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 text-rose-600" />
                  )}
                  Iframe navigateur client (JS exécuté : oui)
                </span>
                <span className="text-[10px] text-slate-500">
                  {clientAudit.blankScreen ? 'Écran blanc' : `${clientAudit.textLength} car.`}
                </span>
              </div>
              <div className="flex flex-wrap gap-3 text-[10px] text-slate-600">
                <span>
                  Erreurs JS runtime :{' '}
                  <strong className={clientAudit.runtimeJsErrors?.length ? 'text-rose-600' : 'text-emerald-700'}>
                    {clientAudit.runtimeJsErrors?.length ?? 0}
                  </strong>
                </span>
                <span>
                  Erreurs console :{' '}
                  <strong className={clientAudit.consoleErrors?.length ? 'text-rose-600' : 'text-emerald-700'}>
                    {clientAudit.consoleErrors?.length ?? 0}
                  </strong>
                </span>
                <span>
                  Réseau échoué :{' '}
                  <strong className={clientAudit.failedNetworkRequests?.length ? 'text-rose-600' : 'text-emerald-700'}>
                    {clientAudit.failedNetworkRequests?.length ?? 0}
                  </strong>
                </span>
                <span>Images cassées : {clientAudit.brokenImages.length}</span>
              </div>
              {clientAudit.capturedErrors.length > 0 && (
                <div className="mt-1 space-y-0.5 font-mono text-[10px] text-rose-700">
                  {clientAudit.capturedErrors.slice(-5).map((e, i) => (
                    <div key={i} className="truncate">
                      [{e.kind}] {e.message}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {downloadCheck && (
            <div
              className={`p-2 rounded-lg border text-[10px] space-y-0.5 ${
                downloadCheck.status === 'verified'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : downloadCheck.status === 'failed'
                    ? 'bg-rose-50 border-rose-200 text-rose-800'
                    : 'bg-amber-50 border-amber-200 text-amber-800'
              }`}
            >
              <div className="font-semibold">
                Test téléchargement :{' '}
                {downloadCheck.status === 'verified'
                  ? 'Vérifié'
                  : downloadCheck.status === 'failed'
                    ? 'Échec'
                    : 'Non vérifié'}
              </div>
              <div>{downloadCheck.reason}</div>
              {(downloadCheck.filename || downloadCheck.byteSize !== undefined) && (
                <div className="font-mono">
                  {downloadCheck.filename ? `Fichier: ${downloadCheck.filename}` : ''}{' '}
                  {downloadCheck.byteSize !== undefined ? `(${downloadCheck.byteSize} octets)` : ''}
                </div>
              )}
            </div>
          )}

          {pwResult && (
            <div
              className={`p-2 rounded-lg border text-[10px] space-y-1 ${
                !pwResult.available
                  ? 'bg-amber-50 border-amber-200 text-amber-800'
                  : pwResult.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              <div className="font-semibold">
                Playwright serveur ({pwResult.viewport.width}×{pwResult.viewport.height}) :{' '}
                {!pwResult.available ? 'Non installé' : pwResult.ok ? 'OK' : 'Erreurs détectées'}
              </div>
              {pwResult.error && <div>{pwResult.error}</div>}
              {pwResult.available && (
                <div className="flex flex-wrap gap-3">
                  <span>Console: {pwResult.consoleErrors.length}</span>
                  <span>JS: {pwResult.pageErrors.length}</span>
                  <span>Réseau: {pwResult.failedRequests.length}</span>
                  <span>HTTP≥400: {pwResult.httpErrors.length}</span>
                </div>
              )}
              {pwResult.screenshotBase64 && (
                <img
                  src={`data:image/png;base64,${pwResult.screenshotBase64}`}
                  alt="Capture Chromium locale"
                  className="max-h-32 w-auto rounded border border-slate-200"
                />
              )}
            </div>
          )}
        </div>
      )}

      {loadError && (
        <div className="px-3 py-2 bg-rose-50 border-b border-rose-200 flex items-center gap-2 text-[11px] text-rose-700">
          <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {/* Viewport */}
      <div className="flex-1 bg-[#F1F5F9] flex items-start justify-center p-2.5 overflow-auto min-h-[340px]">
        {mode === 'sandbox' && hasReactSource ? (
          <div className={`${frameWidthClass} h-full min-h-[420px] flex flex-col overflow-hidden bg-white`}>
            <SandpackProvider
              key={`sp-${refreshTick}-${files.length}`}
              template={sandpackConfig.template}
              theme="light"
              files={sandpackConfig.files}
              customSetup={{ dependencies: sandpackConfig.dependencies }}
              options={{
                autorun: true,
                recompileMode: 'delayed',
                recompileDelay: 500,
                externalResources: ['https://cdn.tailwindcss.com'],
              }}
            >
              <SandpackLayout className="!border-0 !bg-white flex-1 flex-col">
                <SandpackPreview
                  showOpenInCodeSandbox={false}
                  showRefreshButton={true}
                  style={{ height: showConsole ? '320px' : '440px', width: '100%' }}
                />
                {showConsole && (
                  <div className="border-t border-slate-200">
                    <SandpackConsole style={{ height: '130px' }} />
                  </div>
                )}
              </SandpackLayout>
            </SandpackProvider>
          </div>
        ) : (
          <iframe
            ref={iframeRef}
            key={`pv-${refreshTick}-${bridgeNonce}-${activeUrl || files.length}`}
            title={`Aperçu de ${projectName}`}
            src={activeUrl ? `${activeUrl}${activeUrl.includes('?') ? '&' : '?'}r=${refreshTick}` : undefined}
            srcDoc={activeUrl ? undefined : previewHtml}
            sandbox="allow-scripts allow-forms allow-modals allow-downloads"
            onError={() => setLoadError('Impossible de charger l’aperçu du projet.')}
            className={`${frameWidthClass} h-full min-h-[420px] bg-white`}
          />
        )}
      </div>
    </div>
  );
}
