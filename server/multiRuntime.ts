/**
 * ASSANE AI — Safe Multi-Runtime & Cross-OS Terminal Executor
 *
 * Supports genuinely inside the isolated project workspace:
 *  - Python 3 (version, script execution, py_compile syntax check, pytest, inline code)
 *  - Node.js (version, script execution, --check syntax, --test)
 *  - Ubuntu / Linux POSIX basics (ls, pwd, cat, head, tail, wc, grep, find, mkdir,
 *    cp, mv, touch, rm, echo, stat, diff, which, git status/log/diff/init/branch)
 *  - Windows CMD / PowerShell command translation (dir, type, where, copy, move,
 *    del, cls, Get-ChildItem, Get-Content, Select-String, New-Item, Copy-Item,
 *    Move-Item, Remove-Item, python -> python3)
 *
 * Security:
 *  - ALWAYS executes with shell: false (zero shell injection).
 *  - Strictly strips server secrets from child process env.
 *  - Confines every path argument inside projectRoot via safePath.
 *  - Blocks dangerous commands, privilege escalation, env dumps, and path escapes.
 */

import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { isEssentialProjectFile } from './contextSanitizer.ts';
import {
  appendRunnerLog,
  redactSecrets,
  RUNNER_MAX_HEAP_MB,
  RUNNER_MAX_STDERR_BYTES,
  RUNNER_MAX_STDOUT_BYTES,
  safePath,
} from './runner.ts';

const DEFAULT_TIMEOUT_MS = 45_000;

export interface SafeExecOutput {
  ok: boolean;
  command: string;
  translatedFrom?: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  blocked?: boolean;
}

export interface RuntimeToolInfo {
  name: string;
  available: boolean;
  version: string;
  path: string;
}

export interface InstalledRuntimesReport {
  checkedAt: string;
  tools: Record<string, RuntimeToolInfo>;
  availableList: string[];
  missingList: string[];
}

export interface ProjectStackReport {
  languages: string[];
  frameworks: string[];
  packageManagers: string[];
  hasTests: boolean;
  recommendedBuildCmd: string | null;
  recommendedTestCmd: string | null;
  recommendedLintCmd: string | null;
  recommendedRunCmd: string | null;
  availableTools: string[];
  missingTools: string[];
  notes: string[];
}

const PROBED_BINARIES: Array<{ key: string; bin: string; versionArgs: string[] }> = [
  { key: 'node', bin: 'node', versionArgs: ['--version'] },
  { key: 'npm', bin: 'npm', versionArgs: ['--version'] },
  { key: 'npx', bin: 'npx', versionArgs: ['--version'] },
  { key: 'python3', bin: 'python3', versionArgs: ['--version'] },
  { key: 'pip', bin: 'pip3', versionArgs: ['--version'] },
  { key: 'pytest', bin: 'pytest', versionArgs: ['--version'] },
  { key: 'php', bin: 'php', versionArgs: ['-v'] },
  { key: 'go', bin: 'go', versionArgs: ['version'] },
  { key: 'cargo', bin: 'cargo', versionArgs: ['--version'] },
  { key: 'javac', bin: 'javac', versionArgs: ['-version'] },
  { key: 'java', bin: 'java', versionArgs: ['-version'] },
  { key: 'gradle', bin: 'gradle', versionArgs: ['--version'] },
  { key: 'bash', bin: 'bash', versionArgs: ['--version'] },
  { key: 'curl', bin: 'curl', versionArgs: ['--version'] },
  { key: 'git', bin: 'git', versionArgs: ['--version'] },
];

let cachedRuntimes: { report: InstalledRuntimesReport; expiresAt: number } | null = null;

function probeOneBinary(spec: {
  key: string;
  bin: string;
  versionArgs: string[];
}): Promise<RuntimeToolInfo> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (info: RuntimeToolInfo) => {
      if (settled) return;
      settled = true;
      resolve(info);
    };

    const whichProc = spawn('which', [spec.bin], {
      shell: false,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    let binPath = '';
    whichProc.stdout.on('data', (c: Buffer) => {
      binPath += c.toString('utf8');
    });
    const whichTimer = setTimeout(() => {
      whichProc.kill('SIGKILL');
      done({ name: spec.key, available: false, version: '', path: '' });
    }, 2000);
    whichProc.on('error', () => {
      clearTimeout(whichTimer);
      done({ name: spec.key, available: false, version: '', path: '' });
    });
    whichProc.on('close', (code) => {
      clearTimeout(whichTimer);
      const cleanPath = binPath.trim().split('\n')[0] || '';
      if (code !== 0 || !cleanPath) {
        done({ name: spec.key, available: false, version: '', path: '' });
        return;
      }
      const verProc = spawn(spec.bin, spec.versionArgs, {
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let verOut = '';
      verProc.stdout.on('data', (c: Buffer) => {
        if (verOut.length < 300) verOut += c.toString('utf8');
      });
      verProc.stderr.on('data', (c: Buffer) => {
        if (verOut.length < 300) verOut += c.toString('utf8');
      });
      const verTimer = setTimeout(() => {
        verProc.kill('SIGKILL');
        done({ name: spec.key, available: true, version: 'installé', path: cleanPath });
      }, 2500);
      verProc.on('error', () => {
        clearTimeout(verTimer);
        done({ name: spec.key, available: true, version: 'installé', path: cleanPath });
      });
      verProc.on('close', () => {
        clearTimeout(verTimer);
        const firstLine = verOut.trim().split(/\r?\n/)[0]?.slice(0, 80) || 'installé';
        done({ name: spec.key, available: true, version: firstLine, path: cleanPath });
      });
    });
  });
}

export async function detectInstalledRuntimes(forceRefresh = false): Promise<InstalledRuntimesReport> {
  if (!forceRefresh && cachedRuntimes && Date.now() < cachedRuntimes.expiresAt) {
    return cachedRuntimes.report;
  }
  const results = await Promise.all(PROBED_BINARIES.map((spec) => probeOneBinary(spec)));
  const tools: Record<string, RuntimeToolInfo> = {};
  const availableList: string[] = [];
  const missingList: string[] = [];
  for (const info of results) {
    tools[info.name] = info;
    if (info.available) availableList.push(info.name);
    else missingList.push(info.name);
  }
  const report: InstalledRuntimesReport = {
    checkedAt: new Date().toISOString(),
    tools,
    availableList,
    missingList,
  };
  cachedRuntimes = { report, expiresAt: Date.now() + 60_000 };
  return report;
}

function collectRelPaths(root: string, rel = '.', depth = 0, out: string[] = []): string[] {
  if (depth > 4 || out.length > 400) return out;
  const dir = path.resolve(root, rel);
  if (!fsSync.existsSync(dir)) return out;
  try {
    for (const entry of fsSync.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist') continue;
      const childRel = path.posix.join(rel === '.' ? '' : rel, entry.name);
      if (entry.isDirectory()) collectRelPaths(root, childRel, depth + 1, out);
      else if (entry.isFile()) out.push(childRel);
    }
  } catch {
    // ignore read errors
  }
  return out;
}

export async function detectProjectStack(projectRoot: string): Promise<ProjectStackReport> {
  const runtimes = await detectInstalledRuntimes();
  const relFiles = collectRelPaths(projectRoot);
  const fileSet = new Set(relFiles);
  const languages = new Set<string>();
  const frameworks = new Set<string>();
  const packageManagers = new Set<string>();
  const notes: string[] = [];
  const neededTools = new Set<string>();

  let hasTests = false;
  let recommendedBuildCmd: string | null = null;
  let recommendedTestCmd: string | null = null;
  let recommendedLintCmd: string | null = null;
  let recommendedRunCmd: string | null = null;

  for (const f of relFiles) {
    const lower = f.toLowerCase();
    if (/\.(ts|tsx)$/.test(lower)) languages.add('TypeScript');
    if (/\.(js|jsx|mjs|cjs)$/.test(lower)) languages.add('JavaScript');
    if (/\.py$/.test(lower)) languages.add('Python');
    if (/\.php$/.test(lower)) languages.add('PHP');
    if (/\.go$/.test(lower)) languages.add('Go');
    if (/\.rs$/.test(lower)) languages.add('Rust');
    if (/\.java$/.test(lower)) languages.add('Java');
    if (/\.kts?$/.test(lower)) languages.add('Kotlin');
    if (/\.swift$/.test(lower)) languages.add('Swift');
    if (/\.(c|h)$/.test(lower)) languages.add('C');
    if (/\.(cpp|cc|cxx|hpp)$/.test(lower)) languages.add('C++');
    if (/\.cs$/.test(lower)) languages.add('C#');
    if (/\.dart$/.test(lower)) languages.add('Dart');
    if (/\.sql$/.test(lower)) languages.add('SQL');
    if (/\.sh$/.test(lower)) languages.add('Bash');
    if (/\.ps1$/.test(lower)) languages.add('PowerShell');
    if (/\.html?$/.test(lower)) languages.add('HTML');
    if (/\.css$/.test(lower)) languages.add('CSS');
    if (/(test|spec)\.(ts|tsx|js|jsx|mjs|cjs|py)$|_test\.go$|test_.*\.py$/.test(lower)) {
      hasTests = true;
    }
  }

  if (fileSet.has('pubspec.yaml') || languages.has('Dart')) {
    frameworks.add('Flutter / Dart');
    notes.push('Projet Dart/Flutter détecté (vérification native requiert le SDK Flutter/Dart).');
  }
  if (fileSet.has('Package.swift') || languages.has('Swift')) {
    notes.push('Code Swift détecté (compilation native non disponible sur conteneur Linux standard sans toolchain Swift).');
  }
  if (fileSet.has('CMakeLists.txt') || languages.has('C') || languages.has('C++')) {
    notes.push('Code C/C++ détecté (vérifier la disponibilité de gcc/clang/cmake avant compilation).');
  }
  if (relFiles.some((f) => f.endsWith('.csproj')) || languages.has('C#')) {
    notes.push('Code C#/.NET détecté (vérifier la disponibilité du SDK dotnet).');
  }
  if (languages.has('Kotlin')) {
    notes.push('Code Kotlin détecté (requiert Java JDK / Gradle ou kotlinc).');
  }

  if (fileSet.has('package.json')) {
    packageManagers.add('npm');
    neededTools.add('node');
    neededTools.add('npm');
    try {
      const pkg = JSON.parse(fsSync.readFileSync(path.join(projectRoot, 'package.json'), 'utf-8')) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
        scripts?: Record<string, string>;
      };
      const allDeps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
      if (allDeps.react) frameworks.add('React');
      if (allDeps.vite) frameworks.add('Vite');
      if (allDeps.next) frameworks.add('Next.js');
      if (allDeps.express) frameworks.add('Express');
      if (allDeps.tailwindcss) frameworks.add('Tailwind CSS');
      if (allDeps.vitest) frameworks.add('Vitest');
      if (allDeps.jest) frameworks.add('Jest');

      if (pkg.scripts?.build) recommendedBuildCmd = 'npm run build';
      if (pkg.scripts?.test) recommendedTestCmd = 'npm test';
      else if (allDeps.vitest) recommendedTestCmd = 'npx vitest run';
      if (pkg.scripts?.lint) recommendedLintCmd = 'npm run lint';
      else if (allDeps.typescript || fileSet.has('tsconfig.json')) recommendedLintCmd = 'npx tsc --noEmit';
      if (pkg.scripts?.dev) recommendedRunCmd = 'npm run dev';
      else if (pkg.scripts?.start) recommendedRunCmd = 'npm start';
    } catch {
      notes.push('package.json détecté mais JSON invalide.');
    }
  }

  if (fileSet.has('requirements.txt') || fileSet.has('pyproject.toml') || languages.has('Python')) {
    neededTools.add('python3');
    if (fileSet.has('requirements.txt')) {
      packageManagers.add('pip');
      neededTools.add('pip');
      try {
        const reqs = fsSync.readFileSync(path.join(projectRoot, 'requirements.txt'), 'utf-8').toLowerCase();
        if (reqs.includes('fastapi')) frameworks.add('FastAPI');
        if (reqs.includes('flask')) frameworks.add('Flask');
        if (reqs.includes('django')) frameworks.add('Django');
        if (reqs.includes('pytest')) frameworks.add('Pytest');
      } catch {
        // ignore
      }
    }
    if (!recommendedTestCmd) {
      recommendedTestCmd = runtimes.tools.pytest?.available
        ? 'python3 -m pytest'
        : 'python3 -m unittest discover';
    }
    if (!recommendedBuildCmd) {
      recommendedBuildCmd = 'python3 -m py_compile';
    }
    if (!runtimes.tools.pytest?.available) {
      notes.push('pytest absent dans le conteneur : fallback automatique sur python3 -m unittest.');
    }
  }

  if (fileSet.has('composer.json') || languages.has('PHP')) {
    neededTools.add('php');
    if (!runtimes.tools.php?.available) {
      notes.push('Runtime PHP absent dans le conteneur (vérification syntaxique PHP indisponible).');
    } else if (!recommendedBuildCmd) {
      recommendedBuildCmd = 'php -l';
    }
  }

  if (fileSet.has('go.mod') || languages.has('Go')) {
    neededTools.add('go');
    if (!runtimes.tools.go?.available) {
      notes.push('Runtime Go absent dans le conteneur.');
    } else {
      if (!recommendedBuildCmd) recommendedBuildCmd = 'go build ./...';
      if (!recommendedTestCmd) recommendedTestCmd = 'go test ./...';
    }
  }

  if (fileSet.has('Cargo.toml') || languages.has('Rust')) {
    neededTools.add('cargo');
    if (!runtimes.tools.cargo?.available) {
      notes.push('Toolchain Rust/Cargo absente dans le conteneur.');
    } else {
      if (!recommendedBuildCmd) recommendedBuildCmd = 'cargo check';
      if (!recommendedTestCmd) recommendedTestCmd = 'cargo test';
    }
  }

  if (fileSet.has('pom.xml') || fileSet.has('build.gradle') || languages.has('Java')) {
    neededTools.add('javac');
    neededTools.add('java');
    if (!runtimes.tools.javac?.available) {
      notes.push('Java JDK/javac absent dans le conteneur.');
    }
  }

  if (languages.has('Bash')) {
    neededTools.add('bash');
  }

  const availableTools = Array.from(neededTools).filter((t) => runtimes.tools[t]?.available);
  const missingTools = Array.from(neededTools).filter((t) => !runtimes.tools[t]?.available);

  if (!recommendedTestCmd && hasTests && runtimes.tools.node?.available) {
    recommendedTestCmd = 'node --test';
  }

  return {
    languages: Array.from(languages),
    frameworks: Array.from(frameworks),
    packageManagers: Array.from(packageManagers),
    hasTests,
    recommendedBuildCmd,
    recommendedTestCmd,
    recommendedLintCmd,
    recommendedRunCmd,
    availableTools,
    missingTools,
    notes,
  };
}

function buildCleanEnv(projectRoot: string): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
    HOME: projectRoot,
    TMPDIR: projectRoot,
    CI: 'true',
    NO_COLOR: '1',
    PYTHONDONTWRITEBYTECODE: '1',
    PYTHONUNBUFFERED: '1',
    NODE_OPTIONS: `--max-old-space-size=${RUNNER_MAX_HEAP_MB}`,
    npm_config_audit: 'false',
    npm_config_fund: 'false',
    npm_config_update_notifier: 'false',
  };
}

function tokenizeSimpleCommand(input: string): string[] | null {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let escaping = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (escaping) {
      current += ch;
      escaping = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      // Preserve Windows backslash separators only when followed by non-quote/non-space
      const next = input[i + 1];
      if (next === '"' || next === "'" || next === ' ') {
        escaping = true;
      } else {
        current += '/';
      }
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    current += ch;
  }
  if (quote) return null; // unclosed quote
  if (current.length > 0) tokens.push(current);
  return tokens;
}

function spawnSafe(params: {
  binary: string;
  args: string[];
  cwd: string;
  projectRoot: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<{ stdout: string; stderr: string; exitCode: number | null; timedOut: boolean; durationMs: number }> {
  const started = Date.now();
  const timeoutMs = Math.min(90_000, Math.max(2_000, params.timeoutMs || DEFAULT_TIMEOUT_MS));
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let finished = false;
    let timedOut = false;

    const child = spawn(params.binary, params.args, {
      cwd: params.cwd,
      shell: false,
      windowsHide: true,
      env: buildCleanEnv(params.projectRoot),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const finalize = (code: number | null, extraErr?: string) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (params.signal) params.signal.removeEventListener('abort', onAbort);
      const safeOut = redactSecrets(stdout).trim();
      const safeErr = redactSecrets([stderr, extraErr].filter(Boolean).join('\n')).trim();
      resolve({
        stdout: safeOut,
        stderr: safeErr,
        exitCode: code,
        timedOut,
        durationMs: Date.now() - started,
      });
    };

    const onAbort = () => {
      child.kill('SIGTERM');
      finalize(null, 'Commande annulée.');
    };
    params.signal?.addEventListener('abort', onAbort, { once: true });

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < RUNNER_MAX_STDOUT_BYTES) stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < RUNNER_MAX_STDERR_BYTES) stderr += chunk.toString('utf8');
    });
    child.on('close', (code) => {
      finalize(code, timedOut ? `Délai dépassé (${Math.round(timeoutMs / 1000)} s).` : undefined);
    });
    child.on('error', (err) => {
      finalize(null, err.message);
    });
  });
}

function validateSafeRelativeArg(projectRoot: string, cwd: string, rawArg: string): string {
  if (!rawArg || rawArg.includes('\0')) {
    throw new Error('Chemin invalide.');
  }
  if (rawArg.startsWith('/') || /^[a-zA-Z]:/.test(rawArg) || rawArg.startsWith('~')) {
    throw new Error(`Chemin absolu interdit hors du workspace : ${rawArg}`);
  }
  const abs = safePath(cwd, rawArg);
  const rootAbs = path.resolve(projectRoot);
  if (abs !== rootAbs && !abs.startsWith(rootAbs + path.sep)) {
    throw new Error(`Accès interdit hors du workspace : ${rawArg}`);
  }
  return abs;
}

const WINDOWS_TO_POSIX_MAP: Record<string, string> = {
  dir: 'ls',
  type: 'cat',
  where: 'which',
  copy: 'cp',
  move: 'mv',
  del: 'rm',
  erase: 'rm',
  rd: 'rmdir',
  md: 'mkdir',
  python: 'python3',
  py: 'python3',
  'get-childitem': 'ls',
  gci: 'ls',
  'get-content': 'cat',
  gc: 'cat',
  'select-string': 'grep',
  sls: 'grep',
  'new-item': 'touch',
  'copy-item': 'cp',
  cpi: 'cp',
  'move-item': 'mv',
  mi: 'mv',
  'remove-item': 'rm',
  ri: 'rm',
  'get-location': 'pwd',
  gl: 'pwd',
};

const BLOCKED_BINARIES = new Set([
  'sudo',
  'su',
  'chmod',
  'chown',
  'chgrp',
  'chroot',
  'mount',
  'umount',
  'kill',
  'killall',
  'pkill',
  'shutdown',
  'reboot',
  'ssh',
  'scp',
  'sftp',
  'nc',
  'netcat',
  'nmap',
  'wget',
  'env',
  'printenv',
  'export',
  'set',
  'apt',
  'apt-get',
  'yum',
  'dnf',
  'docker',
  'systemctl',
  'crontab',
  'dd',
]);

const ALLOWED_POSIX_FS_BINARIES = new Set([
  'ls',
  'pwd',
  'cat',
  'head',
  'tail',
  'wc',
  'grep',
  'find',
  'mkdir',
  'cp',
  'mv',
  'touch',
  'rm',
  'rmdir',
  'stat',
  'diff',
  'echo',
  'which',
]);

async function executeSingleSegment(params: {
  uid: string;
  projectId: string;
  projectRoot: string;
  cwd: string;
  segment: string;
  signal?: AbortSignal;
}): Promise<SafeExecOutput> {
  const started = Date.now();
  const trimmed = params.segment.trim();
  if (!trimmed) {
    return { ok: true, command: '', stdout: '', stderr: '', exitCode: 0, timedOut: false, durationMs: 0 };
  }

  // Block dangerous shell metacharacters (injection prevention)
  if (/[;`|<>]|\$\(|\$\{/.test(trimmed)) {
    return {
      ok: false,
      blocked: true,
      command: trimmed,
      stdout: '',
      stderr:
        'Opérateurs shell complexes (; | ` < > $()) non autorisés dans le terminal isolé. Exécutez des commandes simples ou chaînées avec &&.',
      exitCode: null,
      timedOut: false,
      durationMs: Date.now() - started,
    };
  }

  if (trimmed.toLowerCase() === 'cls' || trimmed.toLowerCase() === 'clear' || trimmed.toLowerCase() === 'clear-host') {
    return {
      ok: true,
      command: trimmed,
      translatedFrom: trimmed.toLowerCase() === 'clear' ? undefined : 'CMD/PowerShell',
      stdout: 'Terminal prêt.',
      stderr: '',
      exitCode: 0,
      timedOut: false,
      durationMs: Date.now() - started,
    };
  }

  const tokens = tokenizeSimpleCommand(trimmed);
  if (!tokens || tokens.length === 0) {
    return {
      ok: false,
      command: trimmed,
      stdout: '',
      stderr: 'Syntaxe de commande invalide (guillemet non fermé).',
      exitCode: 1,
      timedOut: false,
      durationMs: Date.now() - started,
    };
  }

  const rawBin = tokens[0];
  const lowerBin = rawBin.toLowerCase();
  const args = tokens.slice(1);

  if (BLOCKED_BINARIES.has(lowerBin)) {
    return {
      ok: false,
      blocked: true,
      command: trimmed,
      stdout: '',
      stderr: `Commande "${rawBin}" bloquée pour la sécurité du serveur.`,
      exitCode: null,
      timedOut: false,
      durationMs: Date.now() - started,
    };
  }

  const mapped = WINDOWS_TO_POSIX_MAP[lowerBin];
  const bin = mapped || rawBin;
  const translatedFrom = mapped ? `${rawBin} -> ${mapped}` : undefined;

  // Handle PowerShell-style "-Path" / "-ItemType" flags cleanly when translated
  let cleanArgs = [...args];
  if (mapped === 'ls' && args.length === 0) cleanArgs = ['-la'];
  if (lowerBin === 'new-item') {
    const filtered = args.filter((a) => !/^-itemtype$/i.test(a) && !/^file$/i.test(a) && !/^-path$/i.test(a));
    cleanArgs = filtered;
  }
  if (['get-content', 'copy-item', 'move-item', 'remove-item'].includes(lowerBin)) {
    cleanArgs = args.filter((a) => !/^-(path|destination|literalpath|recurse|force)$/i.test(a));
  }

  // Validate Python 3
  if (bin === 'python3') {
    const allowedPython =
      cleanArgs.length === 0 ||
      cleanArgs[0] === '--version' ||
      cleanArgs[0] === '-V' ||
      (cleanArgs[0] === '-c' && typeof cleanArgs[1] === 'string') ||
      (cleanArgs[0] === '-m' && ['py_compile', 'pytest', 'unittest', 'json.tool'].includes(cleanArgs[1] || '')) ||
      cleanArgs[0].endsWith('.py');

    if (!allowedPython) {
      return {
        ok: false,
        blocked: true,
        command: trimmed,
        stdout: '',
        stderr:
          'Usage Python autorisé : python3 --version, python3 -c "code", python3 -m py_compile fichier.py, python3 -m unittest, python3 -m pytest, ou python3 script.py.',
        exitCode: null,
        timedOut: false,
        durationMs: Date.now() - started,
      };
    }

    if (cleanArgs[0] === '--version' || cleanArgs[0] === '-V') {
      const res = await spawnSafe({ binary: 'python3', args: ['--version'], cwd: params.cwd, projectRoot: params.projectRoot, signal: params.signal });
      return { ok: res.exitCode === 0, command: trimmed, translatedFrom, ...res };
    }
    if (cleanArgs[0] === '-c') {
      const res = await spawnSafe({ binary: 'python3', args: ['-c', cleanArgs.slice(1).join(' ')], cwd: params.cwd, projectRoot: params.projectRoot, signal: params.signal });
      return { ok: res.exitCode === 0, command: trimmed, translatedFrom, ...res };
    }
    if (cleanArgs[0] === '-m') {
      const mod = cleanArgs[1];
      const modArgs = cleanArgs.slice(2);
      if (mod === 'py_compile' || mod === 'json.tool') {
        for (const p of modArgs) {
          if (!p.startsWith('-')) validateSafeRelativeArg(params.projectRoot, params.cwd, p);
        }
      }
      const res = await spawnSafe({ binary: 'python3', args: ['-m', mod, ...modArgs], cwd: params.cwd, projectRoot: params.projectRoot, signal: params.signal });
      return { ok: res.exitCode === 0, command: trimmed, translatedFrom, ...res };
    }
    // Run script file inside workspace
    const scriptAbs = validateSafeRelativeArg(params.projectRoot, params.cwd, cleanArgs[0]);
    if (!fsSync.existsSync(scriptAbs)) {
      return {
        ok: false,
        command: trimmed,
        stdout: '',
        stderr: `Script Python introuvable : ${cleanArgs[0]}`,
        exitCode: 1,
        timedOut: false,
        durationMs: Date.now() - started,
      };
    }
    const res = await spawnSafe({
      binary: 'python3',
      args: [cleanArgs[0], ...cleanArgs.slice(1)],
      cwd: params.cwd,
      projectRoot: params.projectRoot,
      signal: params.signal,
    });
    return { ok: res.exitCode === 0, command: trimmed, translatedFrom, ...res };
  }

  // Validate Node.js
  if (bin === 'node') {
    const first = cleanArgs[0] || '';
    const allowedNode =
      first === '--version' ||
      first === '-v' ||
      first === '--test' ||
      first === '--check' ||
      first === '-e' ||
      /\.(js|mjs|cjs)$/i.test(first);
    if (!allowedNode) {
      return {
        ok: false,
        blocked: true,
        command: trimmed,
        stdout: '',
        stderr: 'Usage Node autorisé : node --version, node -e "code", node --check fichier.js, node --test fichier.test.js, ou node script.js.',
        exitCode: null,
        timedOut: false,
        durationMs: Date.now() - started,
      };
    }
    if ((first === '--check' || /\.(js|mjs|cjs)$/i.test(first)) && cleanArgs[first === '--check' ? 1 : 0]) {
      validateSafeRelativeArg(params.projectRoot, params.cwd, cleanArgs[first === '--check' ? 1 : 0]);
    }
    const res = await spawnSafe({ binary: 'node', args: cleanArgs, cwd: params.cwd, projectRoot: params.projectRoot, signal: params.signal });
    return { ok: res.exitCode === 0, command: trimmed, translatedFrom, ...res };
  }

  // Validate npm & npx
  if (bin === 'npm') {
    const sub = cleanArgs[0] || '';
    const allowedSub = ['test', 'run', 'install', 'ci', 'list', 'ls', '--version', '-v', 'init', 'pkg'].includes(sub);
    if (!allowedSub) {
      return {
        ok: false,
        blocked: true,
        command: trimmed,
        stdout: '',
        stderr: 'Sous-commande npm autorisée : test, run, install, list, init, --version.',
        exitCode: null,
        timedOut: false,
        durationMs: Date.now() - started,
      };
    }
    const finalArgs = sub === 'install' ? ['install', '--no-audit', '--no-fund', ...cleanArgs.slice(1)] : cleanArgs;
    const res = await spawnSafe({ binary: 'npm', args: finalArgs, cwd: params.cwd, projectRoot: params.projectRoot, timeoutMs: 85_000, signal: params.signal });
    return { ok: res.exitCode === 0, command: trimmed, translatedFrom, ...res };
  }

  if (bin === 'npx') {
    const tool = cleanArgs[0] || '';
    if (!['tsc', 'esbuild', 'vite', 'eslint', 'prettier', 'vitest'].includes(tool)) {
      return {
        ok: false,
        blocked: true,
        command: trimmed,
        stdout: '',
        stderr: 'Outil npx autorisé : tsc, esbuild, vite, eslint, prettier, vitest.',
        exitCode: null,
        timedOut: false,
        durationMs: Date.now() - started,
      };
    }
    const res = await spawnSafe({ binary: 'npx', args: ['--no-install', ...cleanArgs], cwd: params.cwd, projectRoot: params.projectRoot, timeoutMs: 60_000, signal: params.signal });
    return { ok: res.exitCode === 0, command: trimmed, translatedFrom, ...res };
  }

  // Validate git (read/local safe operations only)
  if (bin === 'git') {
    const sub = cleanArgs[0] || '';
    if (!['status', 'log', 'diff', 'init', 'branch', 'show', '--version'].includes(sub)) {
      return {
        ok: false,
        blocked: true,
        command: trimmed,
        stdout: '',
        stderr: 'Sous-commandes git autorisées : status, log, diff, init, branch, show, --version.',
        exitCode: null,
        timedOut: false,
        durationMs: Date.now() - started,
      };
    }
    const res = await spawnSafe({ binary: 'git', args: cleanArgs, cwd: params.cwd, projectRoot: params.projectRoot, signal: params.signal });
    return { ok: res.exitCode === 0, command: trimmed, translatedFrom, ...res };
  }

  // Safe polyglot runtimes (auto-checked against installed binaries)
  if (bin === 'php' || bin === 'go' || bin === 'cargo' || bin === 'javac' || bin === 'bash') {
    const rt = await detectInstalledRuntimes();
    if (!rt.tools[bin]?.available) {
      return {
        ok: false,
        command: trimmed,
        stdout: '',
        stderr: `Runtime "${bin}" non installé dans ce conteneur. Outils disponibles : ${rt.availableList.join(', ')}.`,
        exitCode: 127,
        timedOut: false,
        durationMs: Date.now() - started,
      };
    }

    if (bin === 'bash') {
      if (cleanArgs[0] !== '-n' || !cleanArgs[1]) {
        return {
          ok: false,
          blocked: true,
          command: trimmed,
          stdout: '',
          stderr: 'Usage bash autorisé dans le sandbox : bash -n script.sh (vérification syntaxique uniquement).',
          exitCode: null,
          timedOut: false,
          durationMs: Date.now() - started,
        };
      }
      validateSafeRelativeArg(params.projectRoot, params.cwd, cleanArgs[1]);
      const res = await spawnSafe({ binary: 'bash', args: ['-n', cleanArgs[1]], cwd: params.cwd, projectRoot: params.projectRoot, signal: params.signal });
      return { ok: res.exitCode === 0, command: trimmed, translatedFrom, ...res };
    }

    if (bin === 'php') {
      const okPhp = cleanArgs[0] === '-v' || cleanArgs[0] === '--version' || (cleanArgs[0] === '-l' && Boolean(cleanArgs[1])) || Boolean(cleanArgs[0]?.endsWith('.php'));
      if (!okPhp) {
        return { ok: false, blocked: true, command: trimmed, stdout: '', stderr: 'Usage PHP autorisé : php -v, php -l fichier.php, ou php fichier.php.', exitCode: null, timedOut: false, durationMs: Date.now() - started };
      }
      if (cleanArgs[0] === '-l' && cleanArgs[1]) validateSafeRelativeArg(params.projectRoot, params.cwd, cleanArgs[1]);
      if (cleanArgs[0]?.endsWith('.php')) validateSafeRelativeArg(params.projectRoot, params.cwd, cleanArgs[0]);
      const res = await spawnSafe({ binary: 'php', args: cleanArgs, cwd: params.cwd, projectRoot: params.projectRoot, signal: params.signal });
      return { ok: res.exitCode === 0, command: trimmed, translatedFrom, ...res };
    }

    if (bin === 'go') {
      const sub = cleanArgs[0] || '';
      if (!['version', 'vet', 'test', 'build', 'fmt'].includes(sub)) {
        return { ok: false, blocked: true, command: trimmed, stdout: '', stderr: 'Sous-commandes Go autorisées : version, vet, test, build, fmt.', exitCode: null, timedOut: false, durationMs: Date.now() - started };
      }
      const res = await spawnSafe({ binary: 'go', args: cleanArgs, cwd: params.cwd, projectRoot: params.projectRoot, timeoutMs: 60_000, signal: params.signal });
      return { ok: res.exitCode === 0, command: trimmed, translatedFrom, ...res };
    }

    if (bin === 'cargo') {
      const sub = cleanArgs[0] || '';
      if (!['--version', 'check', 'test', 'build'].includes(sub)) {
        return { ok: false, blocked: true, command: trimmed, stdout: '', stderr: 'Sous-commandes Cargo autorisées : --version, check, test, build.', exitCode: null, timedOut: false, durationMs: Date.now() - started };
      }
      const res = await spawnSafe({ binary: 'cargo', args: cleanArgs, cwd: params.cwd, projectRoot: params.projectRoot, timeoutMs: 85_000, signal: params.signal });
      return { ok: res.exitCode === 0, command: trimmed, translatedFrom, ...res };
    }

    if (bin === 'javac') {
      if (cleanArgs[0] !== '-version' && cleanArgs[0] !== '--version') {
        for (const arg of cleanArgs) {
          if (!arg.startsWith('-')) validateSafeRelativeArg(params.projectRoot, params.cwd, arg);
        }
      }
      const res = await spawnSafe({ binary: 'javac', args: cleanArgs, cwd: params.cwd, projectRoot: params.projectRoot, timeoutMs: 60_000, signal: params.signal });
      return { ok: res.exitCode === 0, command: trimmed, translatedFrom, ...res };
    }
  }

  if (bin === 'curl') {
    return {
      ok: false,
      blocked: true,
      command: trimmed,
      stdout: '',
      stderr: 'Utilisez l’outil workspace_web_fetch pour inspecter une URL HTTP/HTTPS (protection SSRF active).',
      exitCode: null,
      timedOut: false,
      durationMs: Date.now() - started,
    };
  }

  // Safe POSIX / Ubuntu filesystem basics
  if (ALLOWED_POSIX_FS_BINARIES.has(bin)) {
    if (bin === 'pwd') {
      const rel = path.relative(params.projectRoot, params.cwd) || '.';
      return {
        ok: true,
        command: trimmed,
        translatedFrom,
        stdout: `/workspace/${rel === '.' ? '' : rel}`.replace(/\/$/, ''),
        stderr: '',
        exitCode: 0,
        timedOut: false,
        durationMs: Date.now() - started,
      };
    }
    if (bin === 'echo') {
      return {
        ok: true,
        command: trimmed,
        translatedFrom,
        stdout: cleanArgs.join(' '),
        stderr: '',
        exitCode: 0,
        timedOut: false,
        durationMs: Date.now() - started,
      };
    }
    if (bin === 'which') {
      const target = cleanArgs[0] || '';
      if (!/^[a-zA-Z0-9._-]+$/.test(target)) {
        return { ok: false, command: trimmed, stdout: '', stderr: 'Nom de binaire invalide.', exitCode: 1, timedOut: false, durationMs: Date.now() - started };
      }
      const res = await spawnSafe({ binary: 'which', args: [target], cwd: params.cwd, projectRoot: params.projectRoot, signal: params.signal });
      return { ok: res.exitCode === 0, command: trimmed, translatedFrom, ...res };
    }

    // Validate all non-flag arguments stay inside projectRoot (except grep pattern first arg)
    if (bin === 'grep') {
      let seenPattern = false;
      for (const a of cleanArgs) {
        if (a.startsWith('-')) continue;
        if (!seenPattern) {
          seenPattern = true;
          continue;
        }
        validateSafeRelativeArg(params.projectRoot, params.cwd, a);
      }
    } else if (bin === 'find') {
      for (const a of cleanArgs) {
        if (a.startsWith('-') || ['(', ')', '!', '-name', '-iname', '-type', '-maxdepth'].includes(a)) break;
        validateSafeRelativeArg(params.projectRoot, params.cwd, a);
      }
    } else if (bin === 'rm' || bin === 'rmdir') {
      const nonFlags = cleanArgs.filter((a) => !a.startsWith('-'));
      if (nonFlags.length === 0) {
        return { ok: false, command: trimmed, stdout: '', stderr: 'Cible requise.', exitCode: 1, timedOut: false, durationMs: Date.now() - started };
      }
      for (const a of nonFlags) {
        const abs = validateSafeRelativeArg(params.projectRoot, params.cwd, a);
        const relFromRoot = path.relative(path.resolve(params.projectRoot), abs).replace(/\\/g, '/');
        if (abs === path.resolve(params.projectRoot)) {
          return {
            ok: false,
            blocked: true,
            command: trimmed,
            stdout: '',
            stderr: 'Suppression de la racine du workspace interdite.',
            exitCode: null,
            timedOut: false,
            durationMs: Date.now() - started,
          };
        }
        if (isEssentialProjectFile(relFromRoot)) {
          return {
            ok: false,
            blocked: true,
            command: trimmed,
            stdout: '',
            stderr: `Suppression refusée : "${relFromRoot}" est un fichier essentiel du projet (risque "Could not resolve entry module"). Remplacez ou corrigez son contenu avec workspace_write_file au lieu de le supprimer.`,
            exitCode: null,
            timedOut: false,
            durationMs: Date.now() - started,
          };
        }
      }
    } else {
      for (const a of cleanArgs) {
        if (a.startsWith('-')) continue;
        validateSafeRelativeArg(params.projectRoot, params.cwd, a);
      }
    }

    // Block reading .env files directly
    if (['cat', 'head', 'tail', 'grep'].includes(bin) && cleanArgs.some((a) => /(^|\/)\.env(\.|$)/.test(a))) {
      return {
        ok: false,
        blocked: true,
        command: trimmed,
        stdout: '',
        stderr: 'Lecture des fichiers .env bloquée pour protéger les secrets.',
        exitCode: null,
        timedOut: false,
        durationMs: Date.now() - started,
      };
    }

    const res = await spawnSafe({ binary: bin, args: cleanArgs, cwd: params.cwd, projectRoot: params.projectRoot, signal: params.signal });
    return { ok: res.exitCode === 0, command: trimmed, translatedFrom, ...res };
  }

  return {
    ok: false,
    blocked: true,
    command: trimmed,
    stdout: '',
    stderr: `Commande "${rawBin}" non reconnue ou non autorisée. Disponibles : python3, node, npm, npx, git (status/log/diff/init/branch), et commandes Ubuntu/CMD/PowerShell de base (ls/dir, cat/type, grep/Select-String, find, mkdir, cp/copy, mv/move, touch, rm/del, head, tail, wc, pwd, stat, diff, echo, which/where).`,
    exitCode: null,
    timedOut: false,
    durationMs: Date.now() - started,
  };
}

export async function executeSafeTerminalCommand(params: {
  uid: string;
  projectId: string;
  projectRoot: string;
  cwd?: string;
  command: string;
  signal?: AbortSignal;
}): Promise<SafeExecOutput> {
  const started = Date.now();
  const safeCwd = safePath(params.projectRoot, params.cwd || '.');
  if (!fsSync.existsSync(safeCwd)) {
    return {
      ok: false,
      command: params.command,
      stdout: '',
      stderr: `Dossier introuvable : ${params.cwd || '.'}`,
      exitCode: 1,
      timedOut: false,
      durationMs: Date.now() - started,
    };
  }

  const raw = String(params.command || '').trim();
  if (!raw || raw.length > 500) {
    return {
      ok: false,
      command: raw,
      stdout: '',
      stderr: 'Commande vide ou trop longue (> 500 caractères).',
      exitCode: 1,
      timedOut: false,
      durationMs: Date.now() - started,
    };
  }

  // Safely support chained "&&" commands (up to 4 segments) without shell: true
  const segments = raw.split(/\s*&&\s*/).filter(Boolean).slice(0, 4);
  const stdouts: string[] = [];
  const stderrs: string[] = [];
  const translations: string[] = [];
  let lastExit: number | null = 0;
  let anyTimedOut = false;
  let anyBlocked = false;

  for (const seg of segments) {
    const out = await executeSingleSegment({
      uid: params.uid,
      projectId: params.projectId,
      projectRoot: params.projectRoot,
      cwd: safeCwd,
      segment: seg,
      signal: params.signal,
    });
    if (out.translatedFrom) translations.push(out.translatedFrom);
    if (out.stdout) stdouts.push(segments.length > 1 ? `[$ ${seg}]\n${out.stdout}` : out.stdout);
    if (out.stderr) stderrs.push(segments.length > 1 ? `[$ ${seg}]\n${out.stderr}` : out.stderr);
    lastExit = out.exitCode;
    if (out.timedOut) anyTimedOut = true;
    if (out.blocked) anyBlocked = true;
    if (!out.ok) break;
  }

  const result: SafeExecOutput = {
    ok: lastExit === 0 && !anyTimedOut && !anyBlocked,
    command: raw,
    ...(translations.length > 0 ? { translatedFrom: translations.join(', ') } : {}),
    stdout: stdouts.join('\n\n'),
    stderr: stderrs.join('\n\n'),
    exitCode: lastExit,
    timedOut: anyTimedOut,
    durationMs: Date.now() - started,
    ...(anyBlocked ? { blocked: true } : {}),
  };

  await appendRunnerLog(params.uid, params.projectId, {
    level: result.ok ? 'success' : 'error',
    source: 'workspace_shell',
    message: `$ ${raw} -> ${result.ok ? 'OK' : result.stderr || `exit ${String(result.exitCode)}`}`.slice(0, 1000),
    exitCode: result.exitCode,
    durationMs: result.durationMs,
  }).catch(() => {});

  return result;
}

export async function executeIsolatedPython(params: {
  uid: string;
  projectId: string;
  projectRoot: string;
  cwd?: string;
  code?: string;
  file?: string;
  args?: string[];
  checkOnly?: boolean;
  signal?: AbortSignal;
}): Promise<SafeExecOutput> {
  const started = Date.now();
  const safeCwd = safePath(params.projectRoot, params.cwd || '.');
  if (!fsSync.existsSync(safeCwd)) {
    await fs.mkdir(safeCwd, { recursive: true });
  }

  const extraArgs = Array.isArray(params.args)
    ? params.args.filter((a) => typeof a === 'string').slice(0, 12)
    : [];

  let pyArgs: string[];
  let label: string;

  if (params.file && params.file.trim()) {
    const cleanFile = params.file.trim();
    validateSafeRelativeArg(params.projectRoot, safeCwd, cleanFile);
    if (params.checkOnly) {
      pyArgs = ['-m', 'py_compile', cleanFile];
      label = `python3 -m py_compile ${cleanFile}`;
    } else {
      pyArgs = [cleanFile, ...extraArgs];
      label = `python3 ${cleanFile}${extraArgs.length ? ' ' + extraArgs.join(' ') : ''}`;
    }
  } else if (params.code && params.code.trim()) {
    pyArgs = ['-c', params.code];
    label = 'python3 -c <script>';
  } else {
    pyArgs = ['--version'];
    label = 'python3 --version';
  }

  const res = await spawnSafe({
    binary: 'python3',
    args: pyArgs,
    cwd: safeCwd,
    projectRoot: params.projectRoot,
    timeoutMs: 45_000,
    signal: params.signal,
  });

  const output: SafeExecOutput = {
    ok: res.exitCode === 0 && !res.timedOut,
    command: label,
    ...res,
  };

  await appendRunnerLog(params.uid, params.projectId, {
    level: output.ok ? 'success' : 'error',
    source: 'workspace_python_run',
    message: `${label} -> ${output.ok ? output.stdout || 'OK' : output.stderr || `exit ${String(output.exitCode)}`}`.slice(0, 1000),
    exitCode: output.exitCode,
    durationMs: output.durationMs || Date.now() - started,
  }).catch(() => {});

  return output;
}
