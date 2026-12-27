/**
 * ASSANE AI - AUTONOMOUS EXECUTION ENGINE
 * Node.js + TypeScript
 *
 * Connects to existing Gemini & Z.ai provider adapters via AIProvider,
 * and delegates command execution to the isolated Runner client (server/runner.ts).
 */

import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  appendRunnerLog,
  cleanupTempRunnerArtifacts,
  createRunnerBackup,
  executeInIsolatedRunner,
  executeIsolatedNodeTestFile,
  getRunnerLogs,
  getRunnerStatus,
  listRunnerBackups,
  redactSecrets,
  restoreRunnerBackup,
  safePath,
  type RunnerResult,
} from './runner.ts';
import { checkHostedSiteHealth } from './hosting.ts';
import { compileProjectInWorkspace } from './workspace.ts';
import { sanitizeForModelContext, validateEssentialFileWrite } from './contextSanitizer.ts';

const execFileAsync = promisify(execFile);

export type AgentStatus = 'completed' | 'failed' | 'needs_attention';

export type { RunnerResult };

export interface AIProvider {
  engineLabel?: string;
  generateWithTools(input: {
    messages: Array<{ role: string; content: string }>;
    tools: Array<{
      name: string;
      description: string;
      parameters: Record<string, unknown>;
    }>;
  }): Promise<{
    text?: string;
    toolCalls?: Array<{
      id: string;
      name: string;
      arguments: Record<string, unknown>;
    }>;
    engineUsed?: string;
  }>;
}

export interface AgentCommandRecord {
  command: string;
  success: boolean;
  exitCode: number | null;
  durationMs: number;
  output: string;
  error?: string;
}

export interface AgentTestRecord {
  tool: string;
  success: boolean;
  detail: string;
}

export interface AgentReport {
  status: AgentStatus;
  objective: string;
  summary: string;
  engineUsed: string;
  runnerMode: 'external-http' | 'isolated-child-process';
  inspectedFiles: string[];
  modifiedFiles: string[];
  modifiedFilePayloads: Array<{ path: string; language: string; content: string }>;
  commandsExecuted: AgentCommandRecord[];
  testResults: AgentTestRecord[];
  errorsEncountered: string[];
  correctionsApplied: string[];
  buildResult: {
    ran: boolean;
    success: boolean;
    detail: string;
  };
  verificationPassed: boolean;
  verificationDetail: string;
  deployedUrl?: string;
  limitations: string[];
  steps: Array<{
    action: string;
    success: boolean;
    output: string;
    durationMs?: number;
  }>;
}

export type AutonomousStreamEvent =
  | { type: 'stage'; stage: string; detail: string }
  | { type: 'tool_start'; tool: string; args: Record<string, unknown> }
  | { type: 'tool_result'; tool: string; success: boolean; output: string; durationMs: number }
  | { type: 'file_modified'; path: string; bytes: number }
  | { type: 'error_detected'; source: string; message: string }
  | { type: 'correction_applied'; filePath: string; detail: string }
  | { type: 'final_report'; report: AgentReport }
  | { type: 'error'; error: string };

export async function inspectFiles(root: string, directory = '.'): Promise<string[]> {
  const target = safePath(root, directory);
  if (!fsSync.existsSync(target)) return [];
  const entries = await fs.readdir(target, { withFileTypes: true });
  const results: string[] = [];

  for (const entry of entries) {
    if (
      entry.name === 'node_modules' ||
      entry.name === '.git' ||
      entry.name === '.env' ||
      entry.name === 'dist' ||
      entry.name.startsWith('.assane_tmp_')
    ) {
      continue;
    }

    const relative = path.join(directory, entry.name).replace(/\\/g, '/').replace(/^\.\//, '');
    if (entry.isDirectory()) {
      results.push(...(await inspectFiles(root, relative)));
    } else if (entry.isFile()) {
      results.push(relative);
    }
  }
  return results.sort();
}

export async function readProjectFile(root: string, filename: string): Promise<string> {
  const target = safePath(root, filename);
  const stat = await fs.stat(target);
  const content = await fs.readFile(target, 'utf8');
  const redacted = redactSecrets(content);
  const sanitized = sanitizeForModelContext(redacted, 24_000);
  if (sanitized.truncated) {
    return `[Fichier ${filename} : ${stat.size} octets, tronqué/nettoyé pour le contexte (${sanitized.redactedBlobs} bloc(s) base64 masqué(s)). Utilisez grep/head/tail pour inspecter une zone précise.]\n${sanitized.text}`;
  }
  return sanitized.text;
}

export async function writeProjectFile(
  root: string,
  filename: string,
  content: string
): Promise<string> {
  const validation = validateEssentialFileWrite(filename, content);
  if (!validation.ok) {
    throw new Error(validation.reason || `Écriture refusée dans ${filename}`);
  }
  const target = safePath(root, filename);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, content, 'utf8');
  const warnNote = validation.warnings.length > 0 ? ` (${validation.warnings.join(' ')})` : '';
  return `Fichier enregistré : ${filename}${warnNote}`;
}

export async function searchInProjectFiles(
  root: string,
  query: string,
  maxMatches = 40
): Promise<Array<{ file: string; line: number; text: string }>> {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) return [];
  const needle = cleanQuery.toLowerCase();
  const files = await inspectFiles(root);
  const matches: Array<{ file: string; line: number; text: string }> = [];

  for (const file of files) {
    if (matches.length >= maxMatches) break;
    try {
      const full = safePath(root, file);
      const stat = await fs.stat(full);
      if (stat.size > 512_000) continue;
      const content = redactSecrets(await fs.readFile(full, 'utf8'));
      const lines = content.split(/\r?\n/);
      for (let i = 0; i < lines.length; i += 1) {
        if (lines[i].toLowerCase().includes(needle)) {
          matches.push({ file, line: i + 1, text: lines[i].trim().slice(0, 180) });
          if (matches.length >= maxMatches) break;
        }
      }
    } catch {
      // Skip unreadable/binary files
    }
  }
  return matches;
}

export async function analyzeProjectDependencies(root: string): Promise<{
  hasPackageJson: boolean;
  name?: string;
  scripts: Record<string, string>;
  dependencies: string[];
  devDependencies: string[];
  hasNodeModules: boolean;
  missingInstalled: string[];
}> {
  const pkgPath = safePath(root, 'package.json');
  if (!fsSync.existsSync(pkgPath)) {
    return {
      hasPackageJson: false,
      scripts: {},
      dependencies: [],
      devDependencies: [],
      hasNodeModules: false,
      missingInstalled: [],
    };
  }
  const pkg = JSON.parse(await fs.readFile(pkgPath, 'utf8')) as {
    name?: string;
    scripts?: Record<string, string>;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const deps = Object.keys(pkg.dependencies || {});
  const devDeps = Object.keys(pkg.devDependencies || {});
  const nmDir = path.join(path.resolve(root), 'node_modules');
  const hasNodeModules = fsSync.existsSync(nmDir);
  const missingInstalled: string[] = [];
  if (hasNodeModules) {
    for (const d of [...deps, ...devDeps]) {
      if (!fsSync.existsSync(path.join(nmDir, d))) {
        missingInstalled.push(d);
      }
    }
  }
  return {
    hasPackageJson: true,
    name: pkg.name,
    scripts: pkg.scripts || {},
    dependencies: deps,
    devDependencies: devDeps,
    hasNodeModules,
    missingInstalled,
  };
}

function inferLanguage(filePath: string): string {
  const ext = path.extname(filePath).replace(/^\./, '').toLowerCase();
  return ext || 'txt';
}

export function createAutonomousTools() {
  return [
    {
      name: 'inspect_project',
      description: 'Inspecter la liste des fichiers du projet isolé.',
      parameters: {
        type: 'object',
        properties: {
          directory: { type: 'string' },
        },
      },
    },
    {
      name: 'read_file',
      description: 'Lire le contenu réel d’un fichier (secrets masqués).',
      parameters: {
        type: 'object',
        properties: {
          filename: { type: 'string' },
        },
        required: ['filename'],
      },
    },
    {
      name: 'write_file',
      description: 'Créer ou modifier réellement un fichier dans le projet isolé.',
      parameters: {
        type: 'object',
        properties: {
          filename: { type: 'string' },
          content: { type: 'string' },
        },
        required: ['filename', 'content'],
      },
    },
    {
      name: 'run_command',
      description: 'Exécuter une commande autorisée dans le Runner isolé.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string' },
          args: { type: 'array', items: { type: 'string' } },
        },
        required: ['command', 'args'],
      },
    },
    {
      name: 'search_in_files',
      description: 'Rechercher un texte ou symbole dans tous les fichiers du projet.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string' },
        },
        required: ['query'],
      },
    },
    {
      name: 'analyze_dependencies',
      description: 'Analyser package.json, les scripts disponibles et node_modules.',
      parameters: { type: 'object', properties: {} },
    },
    {
      name: 'inspect_errors',
      description: 'Examiner les erreurs de compilation, syntaxe, JSON et stubs détectés.',
      parameters: { type: 'object', properties: {} },
    },
    {
      name: 'run_tests',
      description: 'Exécuter les tests réels du projet (npm test, node --test ou vérification DOM/syntaxe).',
      parameters: { type: 'object', properties: {} },
    },
    {
      name: 'run_linter',
      description: 'Vérifier la qualité du code (npm run lint ou analyse syntaxique/stubs).',
      parameters: { type: 'object', properties: {} },
    },
    {
      name: 'typecheck',
      description: 'Vérifier les types TypeScript du projet.',
      parameters: { type: 'object', properties: {} },
    },
    {
      name: 'build_project',
      description: 'Compiler réellement le projet (npm run build ou compilation esbuild).',
      parameters: { type: 'object', properties: {} },
    },
    {
      name: 'verify_deployment',
      description: 'Vérifier réellement l’URL publiée (statut HTTP, latence, état actif/suspendu).',
      parameters: {
        type: 'object',
        properties: {
          slug: { type: 'string' },
          url: { type: 'string' },
        },
      },
    },
    {
      name: 'get_execution_logs',
      description: 'Récupérer les véritables journaux persistants du Runner isolé.',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'number' },
        },
      },
    },
    {
      name: 'create_backup',
      description: 'Créer une sauvegarde versionnée réelle du projet dans le Runner.',
      parameters: {
        type: 'object',
        properties: {
          label: { type: 'string' },
        },
      },
    },
    {
      name: 'restore_backup',
      description: 'Restaurer une sauvegarde existante (crée une sauvegarde de sécurité automatique avant).',
      parameters: {
        type: 'object',
        properties: {
          backupId: { type: 'string' },
        },
        required: ['backupId'],
      },
    },
  ];
}

export interface ToolExecutionContext {
  uid: string;
  projectId: string;
  projectRoot: string;
  projectSlug?: string;
  deployedUrl?: string;
  localPort?: number;
}

export interface SingleToolOutcome {
  success: boolean;
  output: string;
  durationMs: number;
  commandRecord?: AgentCommandRecord;
  testRecord?: AgentTestRecord;
  inspectedFile?: string;
  inspectedList?: string[];
  modifiedFile?: string;
  errorText?: string;
  buildOutcome?: { success: boolean; detail: string };
  deploymentVerification?: { online: boolean; detail: string; url?: string };
  limitation?: string;
}

export async function executeAutonomousTool(
  ctx: ToolExecutionContext,
  name: string,
  args: Record<string, unknown>
): Promise<SingleToolOutcome> {
  const started = Date.now();
  const { uid, projectId, projectRoot } = ctx;

  if (name === 'inspect_project') {
    const dir = typeof args.directory === 'string' && args.directory.trim() ? args.directory : '.';
    const files = await inspectFiles(projectRoot, dir);
    return {
      success: true,
      output: JSON.stringify(files),
      durationMs: Date.now() - started,
      inspectedList: files,
    };
  }

  if (name === 'read_file') {
    const filename = String(args.filename || '');
    if (!filename) throw new Error('filename requis pour read_file.');
    const content = await readProjectFile(projectRoot, filename);
    return {
      success: true,
      output: content,
      durationMs: Date.now() - started,
      inspectedFile: filename,
    };
  }

  if (name === 'write_file') {
    const filename = String(args.filename || '');
    const content = typeof args.content === 'string' ? args.content : '';
    if (!filename) throw new Error('filename requis pour write_file.');
    const msg = await writeProjectFile(projectRoot, filename, content);
    await appendRunnerLog(uid, projectId, {
      level: 'info',
      source: 'write_file',
      message: `${filename} (${Buffer.byteLength(content, 'utf8')} octets)`,
    });
    return {
      success: true,
      output: msg,
      durationMs: Date.now() - started,
      modifiedFile: filename,
    };
  }

  if (name === 'search_in_files') {
    const query = String(args.query || '');
    const matches = await searchInProjectFiles(projectRoot, query);
    return {
      success: true,
      output: JSON.stringify({ query, count: matches.length, matches }),
      durationMs: Date.now() - started,
    };
  }

  if (name === 'analyze_dependencies') {
    const deps = await analyzeProjectDependencies(projectRoot);
    return {
      success: true,
      output: JSON.stringify(deps),
      durationMs: Date.now() - started,
    };
  }

  if (name === 'run_command') {
    const command = String(args.command || '');
    const cmdArgs = Array.isArray(args.args) ? args.args.map(String) : [];
    const res = await executeInIsolatedRunner({ uid, projectId, projectRoot, command, args: cmdArgs });
    const commandLabel = `${command} ${cmdArgs.join(' ')}`.trim();
    return {
      success: res.success,
      output: JSON.stringify(res),
      durationMs: res.durationMs,
      commandRecord: {
        command: commandLabel,
        success: res.success,
        exitCode: res.exitCode,
        durationMs: res.durationMs,
        output: res.output.slice(0, 1500),
        error: res.error?.slice(0, 1500),
      },
      errorText: !res.success ? res.error || res.output || `Échec commande ${commandLabel}` : undefined,
      limitation: res.exitCode === null ? res.error : undefined,
    };
  }

  if (name === 'inspect_errors') {
    const compiled = await compileProjectInWorkspace(uid, projectId);
    const recentLogs = await getRunnerLogs(uid, projectId, 15);
    const recentErrors = recentLogs.filter((l) => l.level === 'error').map((l) => l.message);
    return {
      success: true,
      output: JSON.stringify({
        compileExitCode: compiled.exitCode,
        failedFile: compiled.failedFile || null,
        stderr: redactSecrets(compiled.stderr),
        recentRunnerErrors: recentErrors,
      }),
      durationMs: Date.now() - started,
      errorText: compiled.exitCode !== 0 ? redactSecrets(compiled.stderr) : undefined,
    };
  }

  if (name === 'run_tests') {
    const deps = await analyzeProjectDependencies(projectRoot);
    const allFiles = await inspectFiles(projectRoot);
    const testFiles = allFiles.filter((f) => /\.(test|spec)\.(mjs|cjs|js)$/i.test(f));

    if (deps.hasPackageJson && deps.scripts.test && !deps.scripts.test.includes('no test specified')) {
      const res = await executeInIsolatedRunner({
        uid,
        projectId,
        projectRoot,
        command: 'npm',
        args: ['test'],
      });
      const detail = (res.output || res.error || `exitCode=${String(res.exitCode)}`).slice(0, 1500);
      return {
        success: res.success,
        output: JSON.stringify({ runner: 'npm test', ...res }),
        durationMs: res.durationMs,
        commandRecord: {
          command: 'npm test',
          success: res.success,
          exitCode: res.exitCode,
          durationMs: res.durationMs,
          output: res.output.slice(0, 1500),
          error: res.error?.slice(0, 1500),
        },
        testRecord: { tool: 'run_tests (npm test)', success: res.success, detail },
        errorText: !res.success ? detail : undefined,
      };
    }

    if (testFiles.length > 0) {
      const res = await executeIsolatedNodeTestFile({
        uid,
        projectId,
        projectRoot,
        relativeTestFiles: testFiles,
      });
      const detail = (res.output || res.error || `exitCode=${String(res.exitCode)}`).slice(0, 1500);
      return {
        success: res.success,
        output: JSON.stringify({ runner: 'node --test', testFiles, ...res }),
        durationMs: res.durationMs,
        commandRecord: {
          command: res.commandLabel || 'node --test',
          success: res.success,
          exitCode: res.exitCode,
          durationMs: res.durationMs,
          output: res.output.slice(0, 1500),
          error: res.error?.slice(0, 1500),
        },
        testRecord: { tool: `run_tests (node --test)`, success: res.success, detail },
        errorText: !res.success ? detail : undefined,
      };
    }

    // Fallback real syntax + DOM verification if no unit test script or test file exists
    const compiled = await compileProjectInWorkspace(uid, projectId);
    const ok = compiled.exitCode === 0;
    const detail = redactSecrets((ok ? compiled.stdout : compiled.stderr).slice(0, 1500));
    return {
      success: ok,
      output: JSON.stringify({
        runner: 'compile-and-syntax-check',
        exitCode: compiled.exitCode,
        checkedFiles: compiled.checkedFiles,
        stdout: compiled.stdout,
        stderr: redactSecrets(compiled.stderr),
        failedFile: compiled.failedFile,
      }),
      durationMs: compiled.durationMs,
      testRecord: { tool: 'run_tests (syntax/compile)', success: ok, detail },
      errorText: !ok ? detail : undefined,
      limitation: 'Aucun script npm test ni fichier *.test.js détecté : vérification syntaxique/compilation réelle effectuée.',
    };
  }

  if (name === 'run_linter') {
    const deps = await analyzeProjectDependencies(projectRoot);
    if (deps.hasPackageJson && deps.scripts.lint && deps.hasNodeModules) {
      const res = await executeInIsolatedRunner({
        uid,
        projectId,
        projectRoot,
        command: 'npm',
        args: ['run', 'lint'],
      });
      const detail = (res.output || res.error || `exitCode=${String(res.exitCode)}`).slice(0, 1500);
      return {
        success: res.success,
        output: JSON.stringify({ runner: 'npm run lint', ...res }),
        durationMs: res.durationMs,
        commandRecord: {
          command: 'npm run lint',
          success: res.success,
          exitCode: res.exitCode,
          durationMs: res.durationMs,
          output: res.output.slice(0, 1500),
          error: res.error?.slice(0, 1500),
        },
        testRecord: { tool: 'run_linter', success: res.success, detail },
        errorText: !res.success ? detail : undefined,
      };
    }

    const compiled = await compileProjectInWorkspace(uid, projectId);
    const ok = compiled.exitCode === 0;
    const detail = redactSecrets((ok ? compiled.stdout : compiled.stderr).slice(0, 1500));
    return {
      success: ok,
      output: JSON.stringify({
        runner: 'assane-syntax-lint',
        exitCode: compiled.exitCode,
        checkedFiles: compiled.checkedFiles,
        stdout: compiled.stdout,
        stderr: redactSecrets(compiled.stderr),
      }),
      durationMs: compiled.durationMs,
      testRecord: { tool: 'run_linter (syntax/stubs)', success: ok, detail },
      errorText: !ok ? detail : undefined,
    };
  }

  if (name === 'typecheck') {
    const deps = await analyzeProjectDependencies(projectRoot);
    if (deps.hasPackageJson && deps.scripts.typecheck && deps.hasNodeModules) {
      const res = await executeInIsolatedRunner({
        uid,
        projectId,
        projectRoot,
        command: 'npm',
        args: ['run', 'typecheck'],
      });
      const detail = (res.output || res.error || `exitCode=${String(res.exitCode)}`).slice(0, 1500);
      return {
        success: res.success,
        output: JSON.stringify(res),
        durationMs: res.durationMs,
        commandRecord: {
          command: 'npm run typecheck',
          success: res.success,
          exitCode: res.exitCode,
          durationMs: res.durationMs,
          output: res.output.slice(0, 1500),
          error: res.error?.slice(0, 1500),
        },
        testRecord: { tool: 'typecheck', success: res.success, detail },
        errorText: !res.success ? detail : undefined,
      };
    }

    const tsconfigExists = fsSync.existsSync(safePath(projectRoot, 'tsconfig.json'));
    const tscBin = path.resolve(process.cwd(), 'node_modules', '.bin', 'tsc');
    if (tsconfigExists && fsSync.existsSync(tscBin)) {
      try {
        const { stdout, stderr } = await execFileAsync(tscBin, ['--noEmit', '-p', projectRoot], {
          timeout: 30_000,
        });
        const detail = redactSecrets((stdout || stderr || 'Typecheck TypeScript OK.').trim());
        return {
          success: true,
          output: JSON.stringify({ success: true, runner: 'tsc --noEmit', output: detail }),
          durationMs: Date.now() - started,
          testRecord: { tool: 'typecheck (tsc)', success: true, detail },
        };
      } catch (err) {
        const e = err as { stdout?: string; stderr?: string; message?: string };
        const detail = redactSecrets((e.stdout || e.stderr || e.message || 'Erreur TypeScript').trim());
        return {
          success: false,
          output: JSON.stringify({ success: false, runner: 'tsc --noEmit', error: detail }),
          durationMs: Date.now() - started,
          testRecord: { tool: 'typecheck (tsc)', success: false, detail },
          errorText: detail,
        };
      }
    }

    const compiled = await compileProjectInWorkspace(uid, projectId);
    const ok = compiled.exitCode === 0;
    const detail = redactSecrets((ok ? compiled.stdout : compiled.stderr).slice(0, 1500));
    return {
      success: ok,
      output: JSON.stringify({ success: ok, runner: 'esbuild-ts-check', detail }),
      durationMs: compiled.durationMs,
      testRecord: { tool: 'typecheck (esbuild)', success: ok, detail },
      errorText: !ok ? detail : undefined,
    };
  }

  if (name === 'build_project') {
    const deps = await analyzeProjectDependencies(projectRoot);
    if (deps.hasPackageJson && deps.scripts.build && deps.hasNodeModules) {
      const res = await executeInIsolatedRunner({
        uid,
        projectId,
        projectRoot,
        command: 'npm',
        args: ['run', 'build'],
      });
      const detail = (res.output || res.error || `exitCode=${String(res.exitCode)}`).slice(0, 1500);
      return {
        success: res.success,
        output: JSON.stringify(res),
        durationMs: res.durationMs,
        commandRecord: {
          command: 'npm run build',
          success: res.success,
          exitCode: res.exitCode,
          durationMs: res.durationMs,
          output: res.output.slice(0, 1500),
          error: res.error?.slice(0, 1500),
        },
        buildOutcome: { success: res.success, detail },
        errorText: !res.success ? detail : undefined,
      };
    }

    const compiled = await compileProjectInWorkspace(uid, projectId);
    const ok = compiled.exitCode === 0;
    const detail = redactSecrets((ok ? compiled.stdout : compiled.stderr).slice(0, 1500));
    return {
      success: ok,
      output: JSON.stringify({
        success: ok,
        runner: 'esbuild-workspace-build',
        exitCode: compiled.exitCode,
        checkedFiles: compiled.checkedFiles,
        output: compiled.stdout,
        error: redactSecrets(compiled.stderr),
      }),
      durationMs: compiled.durationMs,
      buildOutcome: { success: ok, detail },
      errorText: !ok ? detail : undefined,
    };
  }

  if (name === 'verify_deployment') {
    const targetSlug = (typeof args.slug === 'string' && args.slug.trim()) || ctx.projectSlug || '';
    if (!targetSlug) {
      return {
        success: false,
        output: JSON.stringify({ success: false, error: 'Aucun slug de déploiement disponible à vérifier.' }),
        durationMs: Date.now() - started,
        limitation: 'Ce projet n’a pas encore été publié.',
      };
    }
    const targetUrl = (typeof args.url === 'string' && args.url.trim()) || ctx.deployedUrl;
    const health = await checkHostedSiteHealth(targetSlug, targetUrl, ctx.localPort || 3000);
    await appendRunnerLog(uid, projectId, {
      level: health.online ? 'success' : 'error',
      source: 'verify_deployment',
      message: health.message,
      exitCode: health.online ? 0 : 1,
      durationMs: health.latencyMs,
    });
    return {
      success: health.online,
      output: JSON.stringify(health),
      durationMs: health.latencyMs,
      deploymentVerification: {
        online: health.online,
        detail: health.message,
        url: targetUrl || health.checkedUrl,
      },
      errorText: !health.online ? health.message : undefined,
    };
  }

  if (name === 'get_execution_logs') {
    const limit = typeof args.limit === 'number' ? args.limit : 40;
    const logs = await getRunnerLogs(uid, projectId, limit);
    return {
      success: true,
      output: JSON.stringify({ count: logs.length, logs }),
      durationMs: Date.now() - started,
    };
  }

  if (name === 'create_backup') {
    const label = typeof args.label === 'string' && args.label.trim() ? args.label.trim() : 'Sauvegarde autonome';
    const info = await createRunnerBackup(uid, projectId, projectRoot, label);
    return {
      success: true,
      output: JSON.stringify(info),
      durationMs: Date.now() - started,
    };
  }

  if (name === 'restore_backup') {
    const backupId = String(args.backupId || '').trim();
    if (!backupId) throw new Error('backupId requis pour restore_backup.');
    const res = await restoreRunnerBackup(uid, projectId, projectRoot, backupId);
    return {
      success: true,
      output: JSON.stringify(res),
      durationMs: Date.now() - started,
    };
  }

  throw new Error(`Outil inconnu : ${name}`);
}

export async function runAutonomousAgent(params: {
  provider: AIProvider;
  uid: string;
  projectId: string;
  projectRoot: string;
  projectSlug?: string;
  deployedUrl?: string;
  userRequest: string;
  maxSteps?: number;
  maxCorrectionAttempts?: number;
  localPort?: number;
  onEvent?: (event: AutonomousStreamEvent) => void;
}): Promise<AgentReport> {
  const {
    provider,
    uid,
    projectId,
    projectRoot,
    projectSlug,
    deployedUrl,
    userRequest,
    maxSteps = 20,
    maxCorrectionAttempts = 5,
    localPort = Number(process.env.PORT) || 3000,
    onEvent,
  } = params;

  const emit = (evt: AutonomousStreamEvent) => {
    onEvent?.(evt);
  };

  const ctx: ToolExecutionContext = {
    uid,
    projectId,
    projectRoot,
    projectSlug,
    deployedUrl,
    localPort,
  };

  const inspectedFiles = new Set<string>();
  const modifiedFiles = new Set<string>();
  const commandsExecuted: AgentCommandRecord[] = [];
  const testResults: AgentTestRecord[] = [];
  const errorsEncountered: string[] = [];
  const correctionsApplied: string[] = [];
  const limitations = new Set<string>();
  const steps: AgentReport['steps'] = [];

  let buildResult: AgentReport['buildResult'] = {
    ran: false,
    success: false,
    detail: 'Build non exécuté.',
  };
  let verificationPassed = false;
  let verificationDetail = 'Vérification finale non validée.';
  let lastFailedFile: string | null = null;
  let correctionAttempts = 0;
  let finalSummary = '';
  let engineUsed = provider.engineLabel || 'ASSANE AI';
  let finalDeployedUrl = deployedUrl;

  const isDeployRequest = /\b(d[eé]ploie|publi|mise en ligne|h[eé]berg)\b/i.test(userRequest);

  emit({ type: 'stage', stage: 'inspection', detail: 'Initialisation du moteur autonome & Runner isolé...' });
  await appendRunnerLog(uid, projectId, {
    level: 'info',
    source: 'agent',
    message: `Démarrage tâche autonome : ${userRequest.slice(0, 200)}`,
  });

  const messages: Array<{ role: string; content: string }> = [
    {
      role: 'system',
      content: `Tu es ASSANE AI, un agent autonome de développement opérant sur un projet réel dans un Runner isolé.

RÈGLES OBLIGATOIRES :
1. Inspecte le projet avant toute modification (inspect_project).
2. Lis les fichiers concernés (read_file) et analyse les dépendances (analyze_dependencies).
3. Avant des modifications importantes, crée une sauvegarde (create_backup).
4. Modifie réellement les fichiers si nécessaire (write_file).
5. Exécute les vérifications réelles (run_tests, typecheck, run_linter, build_project).
6. Si une erreur apparaît, analyse-la (inspect_errors), corrige le fichier concerné (write_file) et relance immédiatement les tests pour vérifier que l'erreur a disparu.
7. Si la demande concerne un déploiement, appelle verify_deployment avec le slug réel.
8. Ne prétends JAMAIS avoir exécuté une opération sans résultat d'outil.
9. Ne déclare JAMAIS une tâche terminée si les vérifications échouent.
10. Si un outil ou script manque, signale clairement cette limitation.`,
    },
    {
      role: 'user',
      content: `${userRequest}\n\nContexte : projectId=${projectId}, slug=${projectSlug || 'non-publie'}, deployedUrl=${deployedUrl || 'aucune'}.`,
    },
  ];

  const tools = createAutonomousTools();

  try {
    for (let i = 0; i < maxSteps; i += 1) {
      const response = await provider.generateWithTools({ messages, tools });
      if (response.engineUsed) engineUsed = response.engineUsed;

      if (!response.toolCalls || response.toolCalls.length === 0) {
        finalSummary = response.text || finalSummary;

        // Enforce mandatory verification before allowing completion
        const verifiedForTask = isDeployRequest
          ? verificationPassed && commandsExecuted.length >= 0
          : verificationPassed;

        if (verifiedForTask) {
          emit({ type: 'stage', stage: 'verification', detail: 'Vérifications réelles validées.' });
          break;
        }

        if (i >= maxSteps - 2) {
          limitations.add('Nombre maximal d’étapes atteint avant validation complète.');
          break;
        }

        messages.push({ role: 'assistant', content: finalSummary });
        messages.push({
          role: 'user',
          content: isDeployRequest
            ? 'Tu dois encore vérifier le déploiement réel (verify_deployment) et contrôler les tests avant de conclure.'
            : 'Tu dois encore exécuter les vérifications réelles (run_tests, build_project ou typecheck) avant de conclure.',
        });
        continue;
      }

      for (const call of response.toolCalls) {
        const stageMap: Record<string, string> = {
          inspect_project: 'inspection',
          read_file: 'inspection',
          search_in_files: 'analysis',
          analyze_dependencies: 'analysis',
          inspect_errors: 'errors',
          write_file: lastFailedFile ? 'corrections' : 'files',
          run_command: 'commands',
          run_tests: 'tests',
          run_linter: 'tests',
          typecheck: 'tests',
          build_project: 'build',
          verify_deployment: 'deployment',
          get_execution_logs: 'verification',
          create_backup: 'backup',
          restore_backup: 'backup',
        };
        emit({ type: 'stage', stage: stageMap[call.name] || 'commands', detail: `Exécution outil : ${call.name}` });
        emit({ type: 'tool_start', tool: call.name, args: call.arguments });

        try {
          const outcome = await executeAutonomousTool(ctx, call.name, call.arguments);

          if (outcome.inspectedList) {
            for (const f of outcome.inspectedList) inspectedFiles.add(f);
          }
          if (outcome.inspectedFile) {
            inspectedFiles.add(outcome.inspectedFile);
          }
          if (outcome.modifiedFile) {
            modifiedFiles.add(outcome.modifiedFile);
            const fullMod = safePath(projectRoot, outcome.modifiedFile);
            const bytes = fsSync.existsSync(fullMod) ? fsSync.statSync(fullMod).size : 0;
            emit({ type: 'file_modified', path: outcome.modifiedFile, bytes });

            if (lastFailedFile) {
              const msg = `Correction appliquée sur ${outcome.modifiedFile} suite à l’erreur précédente.`;
              correctionsApplied.push(msg);
              emit({ type: 'correction_applied', filePath: outcome.modifiedFile, detail: msg });
              correctionAttempts += 1;
              lastFailedFile = null;
            }
          }
          if (outcome.commandRecord) {
            commandsExecuted.push(outcome.commandRecord);
          }
          if (outcome.testRecord) {
            testResults.push(outcome.testRecord);
          }
          if (outcome.buildOutcome) {
            buildResult = { ran: true, success: outcome.buildOutcome.success, detail: outcome.buildOutcome.detail };
          }
          if (outcome.deploymentVerification) {
            if (outcome.deploymentVerification.url) finalDeployedUrl = outcome.deploymentVerification.url;
            if (outcome.deploymentVerification.online) {
              verificationPassed = true;
              verificationDetail = `Déploiement vérifié : ${outcome.deploymentVerification.detail}`;
            } else {
              verificationPassed = false;
              verificationDetail = `Échec vérification déploiement : ${outcome.deploymentVerification.detail}`;
            }
          }
          if (outcome.limitation) {
            limitations.add(outcome.limitation);
          }
          if (!outcome.success && outcome.errorText) {
            errorsEncountered.push(`[${call.name}] ${outcome.errorText.slice(0, 600)}`);
            lastFailedFile = call.name;
            emit({ type: 'error_detected', source: call.name, message: outcome.errorText.slice(0, 600) });

            if (correctionAttempts >= maxCorrectionAttempts) {
              limitations.add(`Limite de ${maxCorrectionAttempts} tentatives de correction atteinte.`);
            }
          }

          if ((call.name === 'run_tests' || call.name === 'build_project') && outcome.success) {
            if (!isDeployRequest) {
              verificationPassed = true;
              verificationDetail =
                call.name === 'build_project'
                  ? 'Compilation réussie avec vérification réelle.'
                  : 'Tests réels exécutés avec succès (exitCode 0).';
            }
          }
          if ((call.name === 'run_tests' || call.name === 'build_project') && !outcome.success) {
            verificationPassed = false;
            verificationDetail = `Échec sur ${call.name} : correction requise.`;
          }

          steps.push({
            action: call.name,
            success: outcome.success,
            output: redactSecrets(outcome.output).slice(0, 2000),
            durationMs: outcome.durationMs,
          });
          emit({
            type: 'tool_result',
            tool: call.name,
            success: outcome.success,
            output: redactSecrets(outcome.output).slice(0, 1000),
            durationMs: outcome.durationMs,
          });

          messages.push({ role: 'assistant', content: `Appel outil : ${call.name}(${JSON.stringify(call.arguments)})` });
          messages.push({
            role: 'user',
            content: `Résultat réel de ${call.name} (success=${outcome.success}) : ${redactSecrets(outcome.output).slice(0, 6000)}`,
          });
        } catch (err) {
          const message = redactSecrets(err instanceof Error ? err.message : String(err));
          errorsEncountered.push(`[${call.name}] ${message}`);
          steps.push({ action: call.name, success: false, output: message });
          emit({ type: 'error_detected', source: call.name, message });
          emit({ type: 'tool_result', tool: call.name, success: false, output: message, durationMs: 0 });
          messages.push({ role: 'user', content: `Échec de l'outil ${call.name} : ${message}` });
        }
      }
    }
  } finally {
    await cleanupTempRunnerArtifacts(projectRoot);
  }

  // Load modified file contents so client can persist them cleanly to Firestore
  const modifiedFilePayloads: Array<{ path: string; language: string; content: string }> = [];
  for (const rel of modifiedFiles) {
    try {
      const full = safePath(projectRoot, rel);
      if (fsSync.existsSync(full)) {
        const content = await fs.readFile(full, 'utf8');
        modifiedFilePayloads.push({ path: rel, language: inferLanguage(rel), content });
      }
    } catch {
      // Ignore vanished temp files
    }
  }

  const lastTestOrBuildFailed =
    testResults.length > 0 && !testResults[testResults.length - 1].success;
  const status: AgentStatus = lastTestOrBuildFailed
    ? 'failed'
    : errorsEncountered.length > 0 && !verificationPassed
      ? 'needs_attention'
      : verificationPassed
        ? 'completed'
        : errorsEncountered.length > 0
          ? 'needs_attention'
          : 'failed';

  const report: AgentReport = {
    status,
    objective: userRequest,
    summary:
      finalSummary ||
      (verificationPassed
        ? 'Tâche exécutée et vérifiée dans le Runner isolé.'
        : 'Certaines vérifications ou corrections restent à finaliser.'),
    engineUsed,
    runnerMode: getRunnerStatus().mode,
    inspectedFiles: [...inspectedFiles],
    modifiedFiles: [...modifiedFiles],
    modifiedFilePayloads,
    commandsExecuted,
    testResults,
    errorsEncountered,
    correctionsApplied,
    buildResult,
    verificationPassed,
    verificationDetail,
    deployedUrl: finalDeployedUrl,
    limitations: [...limitations],
    steps,
  };

  await appendRunnerLog(uid, projectId, {
    level: status === 'completed' ? 'success' : status === 'failed' ? 'error' : 'warn',
    source: 'agent-report',
    message: `Statut final: ${status} | Vérification: ${verificationPassed} | Modifiés: ${modifiedFiles.size} | Erreurs: ${errorsEncountered.length}`,
  }).catch(() => {});

  emit({ type: 'final_report', report });
  return report;
}

export { listRunnerBackups, getRunnerLogs, getRunnerStatus };
