import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const WORKSPACE_ROOT = path.resolve('/tmp', 'assane-workspaces');
const RUNNER_LOGS_ROOT = path.resolve('/tmp', 'assane-runner-logs');
const RUNNER_BACKUPS_ROOT = path.resolve('/tmp', 'assane-runner-backups');

export const RUNNER_MAX_TIMEOUT_MS = 120_000;
export const RUNNER_MAX_STDOUT_BYTES = 100_000;
export const RUNNER_MAX_STDERR_BYTES = 50_000;
export const RUNNER_MAX_HEAP_MB = 256;
export const RUNNER_MAX_LOGS_PER_PROJECT = 200;

export interface RunnerResult {
  success: boolean;
  output: string;
  error?: string;
  exitCode: number | null;
  durationMs: number;
  commandLabel?: string;
  timedOut?: boolean;
  truncated?: boolean;
  runnerMode: 'external-http' | 'isolated-child-process';
}

export interface RunnerLogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'success' | 'warn' | 'error';
  source: string;
  message: string;
  exitCode?: number | null;
  durationMs?: number;
}

export interface RunnerBackupInfo {
  backupId: string;
  label: string;
  createdAt: string;
  fileCount: number;
  totalBytes: number;
}

export interface RunnerStatusInfo {
  mode: 'external-http' | 'isolated-child-process';
  externalConfigured: boolean;
  limits: {
    timeoutMs: number;
    maxHeapMb: number;
    maxStdoutBytes: number;
    maxStderrBytes: number;
    networkRestricted: boolean;
    shellDisabled: boolean;
  };
  allowedCommands: Record<string, string[][]>;
}

// Strict command allowlist — zero shell execution allowed
export const ALLOWED_COMMANDS: Record<string, string[][]> = {
  npm: [
    ['test'],
    ['run', 'test'],
    ['run', 'build'],
    ['run', 'lint'],
    ['run', 'typecheck'],
    ['run', 'check'],
  ],
  node: [['--version'], ['--test']],
};

export function sanitizeIdentifier(value: string, label = 'identifiant'): string {
  const cleaned = String(value || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleaned || cleaned.length > 128) {
    throw new Error(`${label} invalide.`);
  }
  return cleaned;
}

export function safePath(root: string, requested: string): string {
  const base = path.resolve(root);
  const cleaned = String(requested || '.').replace(/^\/+/, '');
  const target = path.resolve(base, cleaned || '.');
  if (target !== base && !target.startsWith(base + path.sep)) {
    throw new Error('Accès au chemin interdit (hors workspace isolé).');
  }
  return target;
}

export function redactSecrets(text: string): string {
  if (!text) return text;
  return text
    .replace(
      /(API_KEY|SECRET|PASSWORD|TOKEN|PRIVATE_KEY|AUTHORIZATION)(\s*[:=]\s*)(["']?)([^"'\s\r\n]+)\3/gi,
      '$1$2$3[REDACTED]$3'
    )
    .replace(/\b(AIza[0-9A-Za-z_-]{20,})\b/g, '[REDACTED_KEY]')
    .replace(/\b(sk-[0-9A-Za-z_-]{20,})\b/g, '[REDACTED_KEY]')
    .replace(/\b(ghp_[0-9A-Za-z]{20,})\b/g, '[REDACTED_TOKEN]')
    .replace(/Bearer\s+[0-9A-Za-z._-]{20,}/gi, 'Bearer [REDACTED]');
}

export function resolveIsolatedProjectRoot(uid: string, projectId: string): string {
  const safeUid = sanitizeIdentifier(uid, 'uid');
  const safeProject = sanitizeIdentifier(projectId, 'projectId');
  const root = path.resolve(WORKSPACE_ROOT, safeUid, safeProject);
  if (!root.startsWith(WORKSPACE_ROOT + path.sep)) {
    throw new Error('Répertoire de projet non autorisé.');
  }
  fsSync.mkdirSync(root, { recursive: true });
  return root;
}

function getRunnerLogFile(uid: string, projectId: string): string {
  const safeUid = sanitizeIdentifier(uid, 'uid');
  const safeProject = sanitizeIdentifier(projectId, 'projectId');
  const dir = path.resolve(RUNNER_LOGS_ROOT, safeUid);
  fsSync.mkdirSync(dir, { recursive: true });
  return path.join(dir, `${safeProject}.json`);
}

function getRunnerBackupDir(uid: string, projectId: string): string {
  const safeUid = sanitizeIdentifier(uid, 'uid');
  const safeProject = sanitizeIdentifier(projectId, 'projectId');
  const dir = path.resolve(RUNNER_BACKUPS_ROOT, safeUid, safeProject);
  if (!dir.startsWith(RUNNER_BACKUPS_ROOT + path.sep)) {
    throw new Error('Répertoire de sauvegarde non autorisé.');
  }
  fsSync.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getRunnerStatus(): RunnerStatusInfo {
  const externalUrl = process.env.ASSANE_RUNNER_URL?.trim();
  const externalConfigured = Boolean(externalUrl && /^https?:\/\//i.test(externalUrl));
  return {
    mode: externalConfigured ? 'external-http' : 'isolated-child-process',
    externalConfigured,
    limits: {
      timeoutMs: RUNNER_MAX_TIMEOUT_MS,
      maxHeapMb: RUNNER_MAX_HEAP_MB,
      maxStdoutBytes: RUNNER_MAX_STDOUT_BYTES,
      maxStderrBytes: RUNNER_MAX_STDERR_BYTES,
      networkRestricted: true,
      shellDisabled: true,
    },
    allowedCommands: ALLOWED_COMMANDS,
  };
}

export async function appendRunnerLog(
  uid: string,
  projectId: string,
  entry: Omit<RunnerLogEntry, 'id' | 'timestamp'>
): Promise<RunnerLogEntry> {
  const logFile = getRunnerLogFile(uid, projectId);
  let entries: RunnerLogEntry[] = [];
  try {
    if (fsSync.existsSync(logFile)) {
      const raw = await fs.readFile(logFile, 'utf-8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) entries = parsed;
    }
  } catch {
    entries = [];
  }

  const created: RunnerLogEntry = {
    id: `rlog_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    level: entry.level,
    source: String(entry.source || 'runner').slice(0, 60),
    message: redactSecrets(String(entry.message || '')).slice(0, 4000),
    ...(entry.exitCode !== undefined ? { exitCode: entry.exitCode } : {}),
    ...(entry.durationMs !== undefined ? { durationMs: entry.durationMs } : {}),
  };

  entries.push(created);
  if (entries.length > RUNNER_MAX_LOGS_PER_PROJECT) {
    entries = entries.slice(-RUNNER_MAX_LOGS_PER_PROJECT);
  }
  await fs.writeFile(logFile, JSON.stringify(entries, null, 2), 'utf-8');
  return created;
}

export async function getRunnerLogs(
  uid: string,
  projectId: string,
  limit = 60
): Promise<RunnerLogEntry[]> {
  const logFile = getRunnerLogFile(uid, projectId);
  try {
    if (!fsSync.existsSync(logFile)) return [];
    const raw = await fs.readFile(logFile, 'utf-8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const safeLimit = Math.max(1, Math.min(200, Number(limit) || 60));
    return parsed.slice(-safeLimit).reverse();
  } catch {
    return [];
  }
}

export function isCommandAllowed(command: string, args: string[]): boolean {
  const permitted = ALLOWED_COMMANDS[command];
  if (!permitted || !Array.isArray(args)) return false;
  return permitted.some(
    (item) => item.length === args.length && item.every((val, idx) => val === args[idx])
  );
}

// Execute a command inside the external HTTP Runner if configured,
// otherwise in an isolated child process with stripped env & strict limits.
export async function executeInIsolatedRunner(params: {
  uid: string;
  projectId: string;
  projectRoot: string;
  command: string;
  args: string[];
  timeoutMs?: number;
}): Promise<RunnerResult> {
  const { uid, projectId, projectRoot, command, args } = params;
  const timeoutMs = Math.min(
    RUNNER_MAX_TIMEOUT_MS,
    Math.max(1_000, params.timeoutMs || RUNNER_MAX_TIMEOUT_MS)
  );
  const commandLabel = `${command} ${args.join(' ')}`.trim();

  if (!isCommandAllowed(command, args)) {
    const errMsg = `Commande non autorisée par la politique du Runner : ${commandLabel}`;
    await appendRunnerLog(uid, projectId, {
      level: 'warn',
      source: 'security',
      message: errMsg,
      exitCode: null,
      durationMs: 0,
    });
    return {
      success: false,
      output: '',
      error: errMsg,
      exitCode: null,
      durationMs: 0,
      commandLabel,
      runnerMode: getRunnerStatus().mode,
    };
  }

  const externalUrl = process.env.ASSANE_RUNNER_URL?.trim();
  const externalToken = process.env.ASSANE_RUNNER_TOKEN?.trim();

  if (externalUrl && /^https?:\/\//i.test(externalUrl)) {
    const started = Date.now();
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (externalToken) {
        headers.Authorization = `Bearer ${externalToken}`;
      }
      const resp = await fetch(`${externalUrl.replace(/\/+$/, '')}/exec`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ uid, projectId, command, args, timeoutMs }),
        signal: AbortSignal.timeout(timeoutMs + 5_000),
      });
      const data = (await resp.json()) as Partial<RunnerResult>;
      const result: RunnerResult = {
        success: Boolean(data.success),
        output: redactSecrets(String(data.output || '')),
        error: data.error ? redactSecrets(String(data.error)) : undefined,
        exitCode: typeof data.exitCode === 'number' ? data.exitCode : null,
        durationMs: typeof data.durationMs === 'number' ? data.durationMs : Date.now() - started,
        commandLabel,
        runnerMode: 'external-http',
      };
      await appendRunnerLog(uid, projectId, {
        level: result.success ? 'success' : 'error',
        source: commandLabel,
        message: result.error || result.output || `exitCode=${result.exitCode}`,
        exitCode: result.exitCode,
        durationMs: result.durationMs,
      });
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await appendRunnerLog(uid, projectId, {
        level: 'error',
        source: 'external-runner',
        message: `Échec Runner distant: ${msg}`,
      });
      return {
        success: false,
        output: '',
        error: `Runner distant inaccessible : ${msg}`,
        exitCode: null,
        durationMs: Date.now() - started,
        commandLabel,
        runnerMode: 'external-http',
      };
    }
  }

  // Isolated child process execution with stripped environment (zero secrets leaked!)
  const cwd = safePath(projectRoot, '.');
  return new Promise<RunnerResult>((resolve) => {
    const started = Date.now();
    let output = '';
    let errorOutput = '';
    let finished = false;
    let timedOut = false;
    let truncated = false;

    const cleanEnv: NodeJS.ProcessEnv = {
      PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
      HOME: cwd,
      TMPDIR: cwd,
      CI: 'true',
      NODE_ENV: 'test',
      NO_COLOR: '1',
      NODE_OPTIONS: `--max-old-space-size=${RUNNER_MAX_HEAP_MB}`,
      npm_config_audit: 'false',
      npm_config_fund: 'false',
      npm_config_update_notifier: 'false',
      npm_config_offline: 'true',
    };

    const child = spawn(command, args, {
      cwd,
      shell: false,
      windowsHide: true,
      env: cleanEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const finalize = async (code: number | null, extraErr?: string) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);

      const finalOut = redactSecrets(output);
      const combinedErr = [errorOutput, extraErr].filter(Boolean).join('\n').trim();
      const finalErr = combinedErr ? redactSecrets(combinedErr) : undefined;
      const durationMs = Date.now() - started;
      const success = code === 0 && !timedOut && !truncated;

      await appendRunnerLog(uid, projectId, {
        level: success ? 'success' : 'error',
        source: commandLabel,
        message: finalErr || finalOut || `Commande terminée (code ${String(code)})`,
        exitCode: code,
        durationMs,
      }).catch(() => {});

      resolve({
        success,
        output: finalOut,
        error: finalErr,
        exitCode: code,
        durationMs,
        commandLabel,
        timedOut,
        truncated,
        runnerMode: 'isolated-child-process',
      });
    };

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8');
      if (output.length > RUNNER_MAX_STDOUT_BYTES) {
        output = output.slice(0, RUNNER_MAX_STDOUT_BYTES);
        truncated = true;
        child.kill('SIGKILL');
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      errorOutput += chunk.toString('utf8');
      if (errorOutput.length > RUNNER_MAX_STDERR_BYTES) {
        errorOutput = errorOutput.slice(0, RUNNER_MAX_STDERR_BYTES);
        truncated = true;
        child.kill('SIGKILL');
      }
    });

    child.on('close', (code) => {
      const reason = timedOut
        ? `Exécution interrompue après ${Math.round(timeoutMs / 1000)}s (limite de durée).`
        : truncated
          ? 'Exécution interrompue (limite de sortie dépassée).'
          : undefined;
      void finalize(code, reason);
    });

    child.on('error', (err) => {
      void finalize(null, err.message);
    });
  });
}

// Run an allowed single test file directly via `node --test <file>` inside isolated workspace
export async function executeIsolatedNodeTestFile(params: {
  uid: string;
  projectId: string;
  projectRoot: string;
  relativeTestFiles: string[];
  timeoutMs?: number;
}): Promise<RunnerResult> {
  const { uid, projectId, projectRoot, relativeTestFiles } = params;
  const timeoutMs = Math.min(RUNNER_MAX_TIMEOUT_MS, Math.max(1_000, params.timeoutMs || 60_000));
  const safeTargets: string[] = [];
  for (const rel of relativeTestFiles.slice(0, 20)) {
    const resolved = safePath(projectRoot, rel);
    if (!fsSync.existsSync(resolved)) continue;
    if (!/\.(test|spec)\.(mjs|cjs|js)$/i.test(rel)) continue;
    safeTargets.push(path.relative(projectRoot, resolved));
  }

  if (safeTargets.length === 0) {
    return {
      success: false,
      output: '',
      error: 'Aucun fichier de test JS/MJS/CJS compatible trouvé (*.test.js / *.test.mjs).',
      exitCode: null,
      durationMs: 0,
      commandLabel: 'node --test',
      runnerMode: 'isolated-child-process',
    };
  }

  const commandLabel = `node --test ${safeTargets.join(' ')}`;
  return new Promise<RunnerResult>((resolve) => {
    const started = Date.now();
    let output = '';
    let errorOutput = '';
    let finished = false;
    let timedOut = false;

    const child = spawn('node', ['--test', ...safeTargets], {
      cwd: safePath(projectRoot, '.'),
      shell: false,
      windowsHide: true,
      env: {
        PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
        HOME: projectRoot,
        TMPDIR: projectRoot,
        CI: 'true',
        NODE_ENV: 'test',
        NO_COLOR: '1',
        NODE_OPTIONS: `--max-old-space-size=${RUNNER_MAX_HEAP_MB}`,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const finalize = async (code: number | null, extraErr?: string) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      const finalOut = redactSecrets(output);
      const combinedErr = [errorOutput, extraErr].filter(Boolean).join('\n').trim();
      const finalErr = combinedErr ? redactSecrets(combinedErr) : undefined;
      const durationMs = Date.now() - started;
      const success = code === 0 && !timedOut;
      await appendRunnerLog(uid, projectId, {
        level: success ? 'success' : 'error',
        source: commandLabel,
        message: finalErr || finalOut || `exitCode=${String(code)}`,
        exitCode: code,
        durationMs,
      }).catch(() => {});
      resolve({
        success,
        output: finalOut,
        error: finalErr,
        exitCode: code,
        durationMs,
        commandLabel,
        timedOut,
        runnerMode: 'isolated-child-process',
      });
    };

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      if (output.length < RUNNER_MAX_STDOUT_BYTES) output += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (errorOutput.length < RUNNER_MAX_STDERR_BYTES) errorOutput += chunk.toString('utf8');
    });
    child.on('close', (code) => {
      void finalize(code, timedOut ? 'Timeout du test isolé.' : undefined);
    });
    child.on('error', (err) => {
      void finalize(null, err.message);
    });
  });
}

// Persistent disk backups inside the isolated Runner backup namespace
async function collectAllProjectFiles(
  root: string,
  directory = '.'
): Promise<Array<{ rel: string; full: string; bytes: number }>> {
  const target = safePath(root, directory);
  const entries = await fs.readdir(target, { withFileTypes: true });
  const results: Array<{ rel: string; full: string; bytes: number }> = [];
  for (const entry of entries) {
    if (
      entry.name === 'node_modules' ||
      entry.name === '.git' ||
      entry.name === '.env' ||
      entry.name === 'dist'
    ) {
      continue;
    }
    const rel = path.join(directory, entry.name).replace(/\\/g, '/').replace(/^\.\//, '');
    const full = safePath(root, rel);
    if (entry.isDirectory()) {
      results.push(...(await collectAllProjectFiles(root, rel)));
    } else if (entry.isFile()) {
      const stat = await fs.stat(full);
      results.push({ rel, full, bytes: stat.size });
    }
  }
  return results;
}

export async function createRunnerBackup(
  uid: string,
  projectId: string,
  projectRoot: string,
  label = 'Sauvegarde agent'
): Promise<RunnerBackupInfo> {
  const backupsBase = getRunnerBackupDir(uid, projectId);
  const backupId = `bak_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const destDir = path.join(backupsBase, backupId);
  const filesDir = path.join(destDir, 'files');
  await fs.mkdir(filesDir, { recursive: true });

  const allFiles = await collectAllProjectFiles(projectRoot);
  let totalBytes = 0;

  for (const f of allFiles) {
    const destFile = safePath(filesDir, f.rel);
    await fs.mkdir(path.dirname(destFile), { recursive: true });
    await fs.copyFile(f.full, destFile);
    totalBytes += f.bytes;
  }

  const info: RunnerBackupInfo = {
    backupId,
    label: String(label || 'Sauvegarde agent').slice(0, 120),
    createdAt: new Date().toISOString(),
    fileCount: allFiles.length,
    totalBytes,
  };

  await fs.writeFile(path.join(destDir, 'meta.json'), JSON.stringify(info, null, 2), 'utf-8');
  await appendRunnerLog(uid, projectId, {
    level: 'info',
    source: 'backup',
    message: `Sauvegarde créée (${backupId}) : ${info.fileCount} fichier(s), ${info.totalBytes} octets.`,
  });
  return info;
}

export async function listRunnerBackups(uid: string, projectId: string): Promise<RunnerBackupInfo[]> {
  const backupsBase = getRunnerBackupDir(uid, projectId);
  const entries = await fs.readdir(backupsBase, { withFileTypes: true });
  const list: RunnerBackupInfo[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const metaPath = path.join(backupsBase, entry.name, 'meta.json');
    try {
      const raw = await fs.readFile(metaPath, 'utf-8');
      list.push(JSON.parse(raw) as RunnerBackupInfo);
    } catch {
      // Skip incomplete backup folders
    }
  }
  return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function restoreRunnerBackup(
  uid: string,
  projectId: string,
  projectRoot: string,
  backupId: string
): Promise<{ restoredCount: number; safetyBackupId: string }> {
  const safeBackupId = sanitizeIdentifier(backupId, 'backupId');
  const backupsBase = getRunnerBackupDir(uid, projectId);
  const filesDir = path.join(backupsBase, safeBackupId, 'files');
  if (!filesDir.startsWith(backupsBase + path.sep) || !fsSync.existsSync(filesDir)) {
    throw new Error(`Sauvegarde introuvable : ${safeBackupId}`);
  }

  // Always create a safety backup before restoring
  const safety = await createRunnerBackup(uid, projectId, projectRoot, `Auto-backup avant restore ${safeBackupId}`);
  const backupFiles = await collectAllProjectFiles(filesDir);
  let restoredCount = 0;

  for (const f of backupFiles) {
    const target = safePath(projectRoot, f.rel);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(f.full, target);
    restoredCount += 1;
  }

  await appendRunnerLog(uid, projectId, {
    level: 'success',
    source: 'restore',
    message: `Restauration réussie depuis ${safeBackupId} (${restoredCount} fichier(s)). Backup sécurité : ${safety.backupId}.`,
  });

  return { restoredCount, safetyBackupId: safety.backupId };
}

export async function cleanupTempRunnerArtifacts(projectRoot: string): Promise<number> {
  const safeRoot = safePath(projectRoot, '.');
  let removed = 0;
  try {
    const entries = await fs.readdir(safeRoot, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.assane_tmp_')) {
        const full = safePath(safeRoot, entry.name);
        await fs.rm(full, { recursive: true, force: true });
        removed += 1;
      }
    }
  } catch {
    // Ignore cleanup errors
  }
  return removed;
}
