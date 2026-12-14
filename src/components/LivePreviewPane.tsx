import { useMemo, useState } from 'react';
import {
  SandpackConsole,
  SandpackLayout,
  SandpackPreview,
  SandpackProvider,
} from '@codesandbox/sandpack-react';
import { Box, Monitor, RefreshCw, Smartphone, Terminal } from 'lucide-react';
import type { ProjectBranding, ProjectFile } from '../types.ts';

interface LivePreviewPaneProps {
  projectName: string;
  slug: string;
  files: ProjectFile[];
  branding: ProjectBranding | null;
  defaultMode?: 'web' | 'sandbox' | 'android';
}

export function LivePreviewPane({
  projectName,
  slug,
  files,
  branding,
  defaultMode = 'web',
}: LivePreviewPaneProps) {
  const [mode, setMode] = useState<'web' | 'sandbox' | 'android'>(defaultMode);
  const [showConsole, setShowConsole] = useState(true);
  const [refreshTick, setRefreshTick] = useState(0);

  const hasReactSource = useMemo(
    () =>
      files.some(
        (f) =>
          f.path === 'src/App.tsx' ||
          f.path === 'src/App.jsx' ||
          f.path === 'App.tsx' ||
          f.path === 'App.jsx'
      ),
    [files]
  );

  const previewHtml = useMemo(() => {
    const htmlFile =
      files.find((f) => f.path === 'preview/index.html') ||
      files.find((f) => f.path === 'index.html' && !f.content.includes('/src/main.')) ||
      files.find((f) => f.path.endsWith('.html'));

    if (htmlFile?.content) {
      return htmlFile.content;
    }

    const bg = branding?.backgroundColor || '#0B0F19';
    const appName = branding?.appName || projectName;

    return `<!doctype html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${appName}</title>
  <script src="https://cdn.tailwindcss.com"></script>
</head>
<body style="background:${bg};color:#94a3b8;" class="min-h-screen flex items-center justify-center p-6 font-sans">
  <div class="max-w-sm w-full text-center space-y-2">
    <p class="text-sm font-medium text-slate-300">${appName}</p>
    <p class="text-xs text-slate-500">Aucun aperçu généré pour le moment. Demandez à ASSANE AI de créer votre application.</p>
  </div>
</body>
</html>`;
  }, [files, branding, projectName]);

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
      // Map Vite-style src/ paths neatly into react-ts Sandpack conventions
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
    <div style={{ padding: 24, fontFamily: 'sans-serif', color: '#e2e8f0', background: '#0b0f19', minHeight: '100vh' }}>
      <h2>${branding?.appName || projectName}</h2>
      <p>Environnement Sandpack actif.</p>
    </div>
  );
}`;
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
        // Keep safe default dependencies
      }
    }

    return {
      template: isTsProject ? ('react-ts' as const) : ('react' as const),
      files: sandpackFiles,
      dependencies,
    };
  }, [files, branding?.appName, projectName]);

  const previewUrlLabel = `https://assane.ai.studio/app/${slug || 'mon-projet'}`;

  return (
    <div className="flex flex-col h-full bg-[#121827] border border-slate-800/80 rounded-xl overflow-hidden">
      {/* Toolbar */}
      <div className="px-3.5 py-2.5 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2 bg-[#0E1422]">
        <div className="flex items-center gap-1 p-0.5 bg-[#0B0F19] border border-slate-800 rounded-lg">
          <button
            type="button"
            onClick={() => setMode('web')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              mode === 'web'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Monitor className="w-3.5 h-3.5" />
            <span>Web</span>
          </button>

          {hasReactSource && (
            <button
              type="button"
              onClick={() => setMode('sandbox')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                mode === 'sandbox'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Box className="w-3.5 h-3.5" />
              <span>Sandbox npm</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setMode('android')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              mode === 'android'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span>Android APK</span>
          </button>
        </div>

        <div className="hidden xl:flex items-center gap-2 px-3 py-1 bg-[#0B0F19] border border-slate-800 rounded-md text-xs font-mono text-slate-400 truncate max-w-[230px]">
          <span className="truncate">
            {mode === 'android' ? `capacitor://${slug || 'app'}` : previewUrlLabel}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {mode === 'sandbox' && (
            <button
              type="button"
              onClick={() => setShowConsole((s) => !s)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border rounded-lg transition-colors ${
                showConsole
                  ? 'bg-indigo-600/20 border-indigo-500/60 text-indigo-300'
                  : 'bg-[#0B0F19] border-slate-800 text-slate-300'
              }`}
            >
              <Terminal className="w-3.5 h-3.5" />
              <span>Console</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setRefreshTick((t) => t + 1)}
            title="Actualiser l'aperçu"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-300 hover:text-white bg-[#0B0F19] border border-slate-800 rounded-lg transition-colors shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Actualiser</span>
          </button>
        </div>
      </div>

      {/* Viewport */}
      <div className="flex-1 bg-[#090D16] flex items-center justify-center p-3 overflow-auto min-h-[420px]">
        {mode === 'sandbox' && hasReactSource ? (
          <div className="w-full h-full min-h-[460px] flex flex-col">
            <SandpackProvider
              key={`sp-${refreshTick}-${files.length}`}
              template={sandpackConfig.template}
              theme="dark"
              files={sandpackConfig.files}
              customSetup={{ dependencies: sandpackConfig.dependencies }}
              options={{
                autorun: true,
                recompileMode: 'delayed',
                recompileDelay: 500,
                externalResources: ['https://cdn.tailwindcss.com'],
              }}
            >
              <SandpackLayout className="!border-slate-800 !bg-[#0B0F19] !rounded-lg flex-1 flex-col">
                <SandpackPreview
                  showOpenInCodeSandbox={false}
                  showRefreshButton={true}
                  style={{ height: showConsole ? '340px' : '460px', width: '100%' }}
                />
                {showConsole && (
                  <div className="border-t border-slate-800">
                    <SandpackConsole style={{ height: '140px' }} />
                  </div>
                )}
              </SandpackLayout>
            </SandpackProvider>
          </div>
        ) : mode === 'web' ? (
          <iframe
            key={`web-${refreshTick}`}
            title="Aperçu Web en direct"
            sandbox="allow-scripts allow-forms allow-modals"
            srcDoc={previewHtml}
            className="w-full h-full min-h-[460px] rounded-lg border border-slate-800 bg-slate-950"
          />
        ) : (
          <div className="w-[340px] h-[640px] rounded-[34px] border-[6px] border-slate-700 bg-[#0B0F19] shadow-2xl flex flex-col overflow-hidden shrink-0">
            {/* Android Status Bar */}
            <div className="h-7 px-5 bg-black/70 flex items-center justify-between text-[11px] font-mono text-slate-300 shrink-0">
              <span>09:41</span>
              <span className="truncate max-w-[140px] font-sans font-medium">
                {branding?.appName || projectName}
              </span>
              <span>5G · 100%</span>
            </div>
            <iframe
              key={`android-${refreshTick}`}
              title="Aperçu Android Capacitor"
              sandbox="allow-scripts allow-forms allow-modals"
              srcDoc={previewHtml}
              className="flex-1 w-full bg-slate-950 border-0"
            />
            {/* Android Navigation Bar */}
            <div className="h-8 bg-black/80 border-t border-slate-800 flex items-center justify-around text-slate-400 text-xs shrink-0">
              <span>◁</span>
              <span>◯</span>
              <span>▢</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
