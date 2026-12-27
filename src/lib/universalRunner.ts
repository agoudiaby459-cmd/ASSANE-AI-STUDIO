/**
 * ASSANE AI Studio — Universal Multi-Language Client Execution Router
 *
 * Routes commands cleanly across 3 real runtimes:
 * 1. Web / Node.js / React / Vite -> @webcontainer/api (when SharedArrayBuffer / COOP+COEP active),
 *    otherwise honest fallback to sandboxed iframe preview mode.
 * 2. Python -> Pyodide WASM in browser (lazy-loaded CDN, supports micropip).
 * 3. All other languages (C, C++, Java, Go, Rust, PHP, Ruby, Bash, etc.) ->
 *    authenticated server proxy to Piston API (/api/execute/piston).
 */

import { getAuthHeaders } from './firebase.ts';

export interface UniversalRunResult {
  ok: boolean;
  runner: 'webcontainer' | 'iframe-fallback' | 'pyodide' | 'piston';
  command: string;
  language: string;
  stdout: string;
  stderr: string;
  exitCode: number;
  previewUrl?: string;
}

type WebContainerInstance = {
  mount: (tree: Record<string, unknown>) => Promise<void>;
  spawn: (cmd: string, args: string[]) => Promise<{
    output: ReadableStream<string>;
    exit: Promise<number>;
  }>;
  on: (event: 'server-ready', cb: (port: number, url: string) => void) => void;
};

let wcInstancePromise: Promise<WebContainerInstance | null> | null = null;
let lastWebContainerUrl: string | undefined;

export function isWebContainerSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean((window as unknown as { crossOriginIsolated?: boolean }).crossOriginIsolated) &&
    typeof SharedArrayBuffer !== 'undefined'
  );
}

function buildWebContainerTree(files: Record<string, string>): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  for (const [rawPath, content] of Object.entries(files)) {
    const clean = rawPath.replace(/^\/+/, '').replace(/\\/g, '/');
    if (!clean || clean.includes('..')) continue;
    const parts = clean.split('/');
    let cursor = root;
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      if (!part) continue;
      if (i === parts.length - 1) {
        cursor[part] = { file: { contents: content } };
      } else {
        if (!cursor[part]) {
          cursor[part] = { directory: {} };
        }
        const dirNode = cursor[part] as { directory: Record<string, unknown> };
        cursor = dirNode.directory;
      }
    }
  }
  return root;
}

async function getOrBootWebContainer(): Promise<WebContainerInstance | null> {
  if (!isWebContainerSupported()) return null;
  if (!wcInstancePromise) {
    wcInstancePromise = (async () => {
      try {
        const mod = await import('@webcontainer/api');
        const wc = (await mod.WebContainer.boot()) as unknown as WebContainerInstance;
        wc.on('server-ready', (_port, url) => {
          lastWebContainerUrl = url;
        });
        return wc;
      } catch {
        wcInstancePromise = null;
        return null;
      }
    })();
  }
  return wcInstancePromise;
}

async function runViaWebContainer(
  command: string,
  files: Record<string, string>,
  onLog?: (chunk: string) => void
): Promise<UniversalRunResult> {
  const wc = await getOrBootWebContainer();
  if (!wc) {
    return {
      ok: true,
      runner: 'iframe-fallback',
      command,
      language: 'web',
      stdout:
        'WebContainer indisponible dans ce contexte navigateur (SharedArrayBuffer / crossOriginIsolated inactif). Exécution basculée proprement sur l’iframe d’aperçu sandboxée.',
      stderr: '',
      exitCode: 0,
    };
  }

  await wc.mount(buildWebContainerTree(files));
  const tokens = command.trim().split(/\s+/).filter(Boolean);
  const bin = tokens[0] || 'npm';
  const args = tokens.slice(1);
  const proc = await wc.spawn(bin, args);

  let out = '';
  const reader = proc.output.getReader();
  const isDevServer = /\bdev\b|\bstart\b/.test(command);
  const readPromise = (async () => {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        out += value;
        if (out.length > 20_000) out = out.slice(-20_000);
        onLog?.(value);
      }
    }
  })();

  if (isDevServer) {
    // Give dev server up to 5 seconds to bind and emit server-ready
    await Promise.race([
      readPromise,
      new Promise<void>((resolve) => setTimeout(resolve, 5000)),
    ]);
    return {
      ok: true,
      runner: 'webcontainer',
      command,
      language: 'web',
      stdout: out || 'Serveur de développement démarré dans WebContainer.',
      stderr: '',
      exitCode: 0,
      previewUrl: lastWebContainerUrl,
    };
  }

  const exitCode = await proc.exit;
  await readPromise.catch(() => {});
  return {
    ok: exitCode === 0,
    runner: 'webcontainer',
    command,
    language: 'web',
    stdout: out,
    stderr: exitCode !== 0 ? out.slice(-2000) : '',
    exitCode,
    previewUrl: lastWebContainerUrl,
  };
}

type PyodideInstance = {
  runPythonAsync: (code: string) => Promise<unknown>;
  loadPackage: (pkg: string | string[]) => Promise<void>;
  setStdout: (opts: { batched: (line: string) => void }) => void;
  setStderr: (opts: { batched: (line: string) => void }) => void;
};

let pyodidePromise: Promise<PyodideInstance> | null = null;

function loadExternalScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Impossible de charger ${src}`));
    document.head.appendChild(script);
  });
}

async function getOrLoadPyodide(): Promise<PyodideInstance> {
  if (!pyodidePromise) {
    pyodidePromise = (async () => {
      const cdn = 'https://cdn.jsdelivr.net/pyodide/v0.27.4/full/pyodide.js';
      await loadExternalScript(cdn);
      const loader = (window as unknown as {
        loadPyodide?: (opts: { indexURL: string }) => Promise<PyodideInstance>;
      }).loadPyodide;
      if (typeof loader !== 'function') {
        throw new Error('Runtime Pyodide indisponible après chargement.');
      }
      return loader({ indexURL: 'https://cdn.jsdelivr.net/pyodide/v0.27.4/full/' });
    })();
  }
  return pyodidePromise;
}

async function runViaPyodide(
  command: string,
  files: Record<string, string>,
  directCode?: string
): Promise<UniversalRunResult> {
  let code = directCode?.trim() || '';
  if (!code) {
    // Extract script path from command like "python main.py"
    const match = command.match(/([a-zA-Z0-9._\-/]+\.py)\b/);
    if (match && files[match[1]]) {
      code = files[match[1]];
    } else if (files['main.py']) {
      code = files['main.py'];
    } else if (command.includes('-c ')) {
      const idx = command.indexOf('-c ');
      code = command.slice(idx + 3).replace(/^['"]|['"]$/g, '');
    } else {
      return {
        ok: false,
        runner: 'pyodide',
        command,
        language: 'python',
        stdout: '',
        stderr: 'Aucun code Python ni fichier .py trouvé à exécuter.',
        exitCode: 1,
      };
    }
  }

  let stdout = '';
  let stderr = '';
  try {
    const py = await getOrLoadPyodide();
    py.setStdout({
      batched: (line) => {
        stdout += `${line}\n`;
      },
    });
    py.setStderr({
      batched: (line) => {
        stderr += `${line}\n`;
      },
    });

    // Optional micropip install support when command starts with pip install
    if (/^\s*(?:pip|micropip)\s+install\s+/i.test(command)) {
      const pkgs = command
        .replace(/^\s*(?:pip|micropip)\s+install\s+/i, '')
        .split(/\s+/)
        .filter((p) => p && !p.startsWith('-'));
      if (pkgs.length > 0) {
        await py.loadPackage('micropip');
        await py.runPythonAsync(
          `import micropip\nawait micropip.install(${JSON.stringify(pkgs)})`
        );
        return {
          ok: true,
          runner: 'pyodide',
          command,
          language: 'python',
          stdout: `Paquets installés via micropip : ${pkgs.join(', ')}`,
          stderr: stderr.trim(),
          exitCode: 0,
        };
      }
    }

    const result = await py.runPythonAsync(code);
    if (result !== undefined && result !== null && !stdout.trim()) {
      stdout += `${String(result)}\n`;
    }
    return {
      ok: true,
      runner: 'pyodide',
      command,
      language: 'python',
      stdout: stdout.trim(),
      stderr: stderr.trim(),
      exitCode: 0,
    };
  } catch (err) {
    return {
      ok: false,
      runner: 'pyodide',
      command,
      language: 'python',
      stdout: stdout.trim(),
      stderr: `${stderr}${err instanceof Error ? err.message : String(err)}`.trim(),
      exitCode: 1,
    };
  }
}

async function runViaPistonProxy(
  command: string,
  language: string,
  files: Record<string, string>,
  directCode?: string
): Promise<UniversalRunResult> {
  let code = directCode?.trim() || '';
  if (!code) {
    const fileKeys = Object.keys(files);
    const matching = fileKeys.find((k) => {
      const lower = k.toLowerCase();
      return (
        lower.endsWith(`.${language.toLowerCase()}`) ||
        command.includes(k)
      );
    });
    if (matching) {
      code = files[matching];
    } else if (language.toLowerCase() === 'bash' || language.toLowerCase() === 'sh') {
      code = command;
    } else {
      return {
        ok: false,
        runner: 'piston',
        command,
        language,
        stdout: '',
        stderr: `Aucun code source fourni pour le langage "${language}". Passez le paramètre code ou créez le fichier correspondant.`,
        exitCode: 1,
      };
    }
  }

  try {
    const headers = await getAuthHeaders();
    const resp = await fetch('/api/execute/piston', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ language, code }),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      stdout?: string;
      stderr?: string;
      exitCode?: number;
      error?: string;
    };
    if (!resp.ok) {
      return {
        ok: false,
        runner: 'piston',
        command,
        language,
        stdout: '',
        stderr: data.error || `Erreur proxy Piston (HTTP ${resp.status}).`,
        exitCode: 1,
      };
    }
    return {
      ok: Boolean(data.ok),
      runner: 'piston',
      command,
      language,
      stdout: data.stdout || '',
      stderr: data.stderr || '',
      exitCode: typeof data.exitCode === 'number' ? data.exitCode : data.ok ? 0 : 1,
    };
  } catch (err) {
    return {
      ok: false,
      runner: 'piston',
      command,
      language,
      stdout: '',
      stderr: err instanceof Error ? err.message : 'Échec exécution Piston.',
      exitCode: 1,
    };
  }
}

export async function runUniversalCommand(params: {
  command: string;
  language: string;
  files: Record<string, string>;
  code?: string;
  onLog?: (chunk: string) => void;
}): Promise<UniversalRunResult> {
  const lang = (params.language || 'web').trim().toLowerCase();
  if (
    lang === 'web' ||
    lang === 'node' ||
    lang === 'nodejs' ||
    lang === 'javascript' ||
    lang === 'js' ||
    lang === 'typescript' ||
    lang === 'ts' ||
    lang === 'react' ||
    lang === 'vite'
  ) {
    return runViaWebContainer(params.command, params.files, params.onLog);
  }
  if (lang === 'python' || lang === 'py' || lang === 'python3') {
    return runViaPyodide(params.command, params.files, params.code);
  }
  return runViaPistonProxy(params.command, lang, params.files, params.code);
}
