import crypto from 'node:crypto';
import {
  generateFixWithAi,
  getAiEngineStatus,
  runAiOrchestrator,
  type PreferredAiEngine,
} from './ai.ts';
import {
  extractRunErrorLogs,
  findWorkflowRunForCommit,
  listRunArtifacts,
  pollWorkflowRun,
  pushFilesAtomically,
  redactSecrets,
  resolveGithubSandboxConfig,
  type GithubArtifactInfo,
  type SandboxFileEntry,
} from './githubSandboxService.ts';

export type SandboxTarget = 'web' | 'android' | 'auto';
export type SandboxLoopMode = 'generate' | 'existing';

export type SandboxLoopStage =
  | 'generating'
  | 'pushing'
  | 'running'
  | 'inspecting'
  | 'repairing'
  | 'success'
  | 'failed';

export interface SandboxLoopEvent {
  type:
    | 'stage'
    | 'log'
    | 'files_ready'
    | 'push_done'
    | 'run_update'
    | 'stderr_extracted'
    | 'fix_applied'
    | 'artifacts'
    | 'completed'
    | 'error';
  stage?: SandboxLoopStage;
  attempt?: number;
  maxAttempts?: number;
  message?: string;
  branch?: string;
  commitSha?: string;
  commitUrl?: string;
  runId?: number;
  runUrl?: string;
  status?: string;
  conclusion?: string | null;
  elapsedMs?: number;
  filesCount?: number;
  filePath?: string;
  explanation?: string;
  stderr?: string;
  failingFiles?: string[];
  artifacts?: GithubArtifactInfo[];
  result?: SandboxLoopResult;
  timestamp: string;
}

export interface SandboxLoopOptions {
  prompt: string;
  projectName: string;
  appName: string;
  packageId: string;
  mode: SandboxLoopMode;
  target: SandboxTarget;
  preferredEngine: PreferredAiEngine;
  existingFiles?: SandboxFileEntry[];
  githubOwner?: string;
  githubRepo?: string;
  branchPrefix?: string;
  maxAttempts?: number;
}

export interface SandboxLoopResult {
  status: 'success' | 'failed';
  branch: string;
  target: SandboxTarget;
  attemptsUsed: number;
  maxAttempts: number;
  commitSha: string;
  commitUrl: string;
  runId: number | null;
  runUrl: string;
  conclusion: string | null;
  summary: string;
  lastStderr: string;
  fixesApplied: Array<{ attempt: number; filePath: string; explanation: string }>;
  artifacts: GithubArtifactInfo[];
  files: Array<{ path: string; language: string; content: string }>;
}

function nowIso(): string {
  return new Date().toISOString();
}

function slugifyBranchSegment(input: string): string {
  return (
    input
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'app'
  );
}

function inferLanguage(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.tsx')) return 'tsx';
  if (lower.endsWith('.ts')) return 'typescript';
  if (lower.endsWith('.jsx')) return 'jsx';
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'javascript';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.html')) return 'html';
  if (lower.endsWith('.css')) return 'css';
  if (lower.endsWith('.yml') || lower.endsWith('.yaml')) return 'yaml';
  if (lower.endsWith('.gradle') || lower.endsWith('.kts')) return 'gradle';
  if (lower.endsWith('.xml')) return 'xml';
  if (lower.endsWith('.kt')) return 'kotlin';
  if (lower.endsWith('.java')) return 'java';
  if (lower.endsWith('.md')) return 'markdown';
  return 'text';
}

function pickFilesToRepair(
  projectFiles: Array<{ path: string; language: string; content: string }>,
  stderr: string,
  failingCandidates: string[]
): Array<{ path: string; language: string; content: string }> {
  const selected = new Map<string, { path: string; language: string; content: string }>();

  const normalize = (p: string) => p.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();

  for (const candidate of failingCandidates) {
    const normCand = normalize(candidate);
    const exact = projectFiles.find(
      (f) =>
        normalize(f.path) === normCand ||
        normalize(f.path).endsWith(`/${normCand}`) ||
        normCand.endsWith(`/${normalize(f.path)}`)
    );
    if (exact && !exact.path.startsWith('.github/')) {
      selected.set(exact.path, exact);
    }
    if (selected.size >= 3) break;
  }

  // Fallback heuristics based on error text
  if (selected.size === 0) {
    const lowerErr = stderr.toLowerCase();
    const fallbacks: string[] = [];
    if (
      lowerErr.includes('npm err') ||
      lowerErr.includes('cannot find module') ||
      lowerErr.includes('missing script') ||
      lowerErr.includes('json')
    ) {
      fallbacks.push('package.json');
    }
    if (lowerErr.includes('gradle') || lowerErr.includes('android')) {
      fallbacks.push('android/app/build.gradle', 'android/build.gradle', 'capacitor.config.json');
    }
    if (lowerErr.includes('index.html')) {
      fallbacks.push('index.html');
    }
    fallbacks.push('src/App.tsx', 'src/main.tsx', 'vite.config.ts', 'package.json');

    for (const candidate of fallbacks) {
      const match = projectFiles.find((f) => normalize(f.path) === normalize(candidate));
      if (match) {
        selected.set(match.path, match);
        if (selected.size >= 2) break;
      }
    }
  }

  if (selected.size === 0 && projectFiles.length > 0) {
    const firstSource =
      projectFiles.find((f) => !f.path.startsWith('.github/')) || projectFiles[0];
    selected.set(firstSource.path, firstSource);
  }

  return Array.from(selected.values());
}

export async function runGithubSandboxAgentLoop(
  options: SandboxLoopOptions,
  emit: (event: SandboxLoopEvent) => void
): Promise<SandboxLoopResult> {
  const maxAttempts = Math.min(Math.max(Number(options.maxAttempts) || 5, 1), 5);
  const config = resolveGithubSandboxConfig({
    owner: options.githubOwner,
    repo: options.githubRepo,
    branchPrefix: options.branchPrefix,
    target: options.target,
  });

  const engineStatus = getAiEngineStatus(options.preferredEngine);
  if (engineStatus.activeEngine === 'none') {
    throw new Error('Aucun moteur ASSANE AI configuré côté serveur (GEMINI_API_KEY / ZAI_API_KEY).');
  }

  const shortId = crypto.randomBytes(3).toString('hex');
  const branch = `${config.branchPrefix}/${slugifyBranchSegment(options.projectName)}-${shortId}`;

  const send = (ev: Omit<SandboxLoopEvent, 'timestamp'>) => {
    emit({
      ...ev,
      timestamp: nowIso(),
    });
  };

  let projectFiles: Array<{ path: string; language: string; content: string }> = [];

  // ÉTAPE 1 : Génération multi-fichiers ou récupération du projet actif
  send({
    type: 'stage',
    stage: 'generating',
    attempt: 1,
    maxAttempts,
    message:
      options.mode === 'existing'
        ? 'Préparation des fichiers du projet actif pour le Sandbox GitHub Actions...'
        : `Génération de l’arborescence complète (${options.target.toUpperCase()}) via ASSANE AI...`,
  });

  if (options.mode === 'existing' && options.existingFiles && options.existingFiles.length > 0) {
    projectFiles = options.existingFiles.map((f) => ({
      path: f.path,
      language: f.language || inferLanguage(f.path),
      content: f.content,
    }));
    send({
      type: 'files_ready',
      stage: 'generating',
      filesCount: projectFiles.length,
      message: `${projectFiles.length} fichiers du projet actif prêts pour l’envoi.`,
    });
  } else {
    const targetDirective =
      options.target === 'android'
        ? `Cible obligatoire : Application mobile Android (React/Vite + Capacitor + fichiers android/build.gradle, android/app/build.gradle, capacitor.config.json, package.json complet). Assure-toi que le build Web et Gradle sont cohérents.`
        : `Cible obligatoire : Application Web complète React + Vite + TypeScript + Tailwind (package.json avec scripts "build" et "lint" valides, tsconfig.json, vite.config.ts, index.html, src/main.tsx, src/App.tsx et composants fonctionnels sans aucun TODO ni code factice).`;

    const generated = await runAiOrchestrator({
      projectName: options.projectName,
      appName: options.appName,
      packageId: options.packageId,
      prompt: `${options.prompt.trim()}\n\n${targetDirective}`,
      agentMode: 'orchestrator',
      preferredEngine: options.preferredEngine,
      existingFiles: (options.existingFiles || []).map((f) => ({
        path: f.path,
        language: f.language || inferLanguage(f.path),
      })),
    });

    projectFiles = generated.files.map((f) => ({
      path: f.path,
      language: f.language || inferLanguage(f.path),
      content: f.content,
    }));

    if (projectFiles.length === 0) {
      throw new Error('Aucun fichier n’a été généré par ASSANE AI.');
    }

    send({
      type: 'files_ready',
      stage: 'generating',
      filesCount: projectFiles.length,
      message: `${projectFiles.length} fichiers générés (${generated.engineUsed}).`,
    });
  }

  let lastCommitSha = '';
  let lastCommitUrl = '';
  let lastRunId: number | null = null;
  let lastRunUrl = '';
  let lastConclusion: string | null = null;
  let lastStderr = '';
  let artifacts: GithubArtifactInfo[] = [];
  const fixesApplied: Array<{ attempt: number; filePath: string; explanation: string }> = [];

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    // ÉTAPE 2 : Push atomique via GitHub Git Trees API
    send({
      type: 'stage',
      stage: 'pushing',
      attempt,
      maxAttempts,
      branch,
      message:
        attempt === 1
          ? `Push atomique de ${projectFiles.length} fichiers + workflow assane-sandbox.yml sur ${branch}...`
          : `Envoi du correctif (tentative ${attempt}/${maxAttempts}) sur ${branch}...`,
    });

    const commitMsg =
      attempt === 1
        ? `feat(assane-sandbox): initial build (${options.target}) for ${options.projectName}`
        : `fix(assane-sandbox): auto-repair attempt ${attempt}/${maxAttempts}`;

    const pushResult = await pushFilesAtomically(config, projectFiles, {
      branch,
      commitMessage: commitMsg,
      ensureWorkflow: true,
    });

    lastCommitSha = pushResult.commitSha;
    lastCommitUrl = pushResult.commitUrl;

    send({
      type: 'push_done',
      stage: 'pushing',
      attempt,
      maxAttempts,
      branch: pushResult.branch,
      commitSha: pushResult.commitSha,
      commitUrl: pushResult.commitUrl,
      filesCount: pushResult.pushedFilesCount,
      message: `Commit ${pushResult.commitSha.slice(0, 7)} poussé via ${pushResult.method} (${pushResult.pushedFilesCount} fichiers).`,
    });

    // ÉTAPE 3 : Détection & suivi du workflow GitHub Actions
    send({
      type: 'stage',
      stage: 'running',
      attempt,
      maxAttempts,
      branch: pushResult.branch,
      commitSha: pushResult.commitSha,
      message: `Attente du démarrage du runner Ubuntu GitHub Actions (tentative ${attempt}/${maxAttempts})...`,
    });

    const initialRun = await findWorkflowRunForCommit(
      config,
      pushResult.commitSha,
      pushResult.branch,
      {
        target: options.target,
        onTick: (elapsedMs) => {
          send({
            type: 'log',
            stage: 'running',
            attempt,
            maxAttempts,
            elapsedMs,
            message: `Recherche du run GitHub Actions pour ${pushResult.commitSha.slice(0, 7)} (${Math.round(elapsedMs / 1000)}s)...`,
          });
        },
      }
    );

    lastRunId = initialRun.id;
    lastRunUrl = initialRun.htmlUrl;

    send({
      type: 'run_update',
      stage: 'running',
      attempt,
      maxAttempts,
      runId: initialRun.id,
      runUrl: initialRun.htmlUrl,
      status: initialRun.status,
      conclusion: initialRun.conclusion,
      message: `Run #${initialRun.runNumber} lancé (${initialRun.status}).`,
    });

    const completedRun = await pollWorkflowRun(config, initialRun.id, {
      onUpdate: (run, elapsedMs) => {
        send({
          type: 'run_update',
          stage: 'running',
          attempt,
          maxAttempts,
          runId: run.id,
          runUrl: run.htmlUrl,
          status: run.status,
          conclusion: run.conclusion,
          elapsedMs,
          message: `Run #${run.runNumber} : ${run.status}${run.conclusion ? ` (${run.conclusion})` : ''} — ${Math.round(elapsedMs / 1000)}s`,
        });
      },
    });

    lastRunId = completedRun.id;
    lastRunUrl = completedRun.htmlUrl;
    lastConclusion = completedRun.conclusion;

    // ÉTAPE 4 : Inspection du résultat & récupération des logs / artefacts
    send({
      type: 'stage',
      stage: 'inspecting',
      attempt,
      maxAttempts,
      runId: completedRun.id,
      runUrl: completedRun.htmlUrl,
      conclusion: completedRun.conclusion,
      message:
        completedRun.conclusion === 'success'
          ? 'Build réussi ! Récupération des artefacts générés...'
          : `Échec détecté (${completedRun.conclusion || 'failure'}). Téléchargement et analyse des logs stderr...`,
    });

    if (completedRun.conclusion === 'success') {
      try {
        artifacts = await listRunArtifacts(config, completedRun.id);
      } catch {
        artifacts = [];
      }

      send({
        type: 'artifacts',
        stage: 'success',
        attempt,
        maxAttempts,
        runId: completedRun.id,
        runUrl: completedRun.htmlUrl,
        artifacts,
        message:
          artifacts.length > 0
            ? `${artifacts.length} artefact(s) prêt(s) au téléchargement.`
            : 'Compilation réussie sans artefact supplémentaire.',
      });

      const successResult: SandboxLoopResult = {
        status: 'success',
        branch: pushResult.branch,
        target: options.target,
        attemptsUsed: attempt,
        maxAttempts,
        commitSha: lastCommitSha,
        commitUrl: lastCommitUrl,
        runId: lastRunId,
        runUrl: lastRunUrl,
        conclusion: lastConclusion,
        summary: `Projet validé et compilé avec succès sur GitHub Actions en ${attempt} tentative(s).`,
        lastStderr: '',
        fixesApplied,
        artifacts,
        files: projectFiles,
      };

      send({
        type: 'completed',
        stage: 'success',
        attempt,
        maxAttempts,
        result: successResult,
        message: successResult.summary,
      });

      return successResult;
    }

    const extracted = await extractRunErrorLogs(config, completedRun.id);
    lastStderr = redactSecrets(extracted.stderr);

    send({
      type: 'stderr_extracted',
      stage: 'inspecting',
      attempt,
      maxAttempts,
      runId: completedRun.id,
      runUrl: completedRun.htmlUrl,
      stderr: lastStderr,
      failingFiles: extracted.failingFiles,
      message: `Erreur extraite : ${extracted.summary}`,
    });

    if (attempt >= maxAttempts) {
      break;
    }

    // ÉTAPE 5 : Auto-réparation ciblée avec les logs stderr exacts
    send({
      type: 'stage',
      stage: 'repairing',
      attempt,
      maxAttempts,
      message: `Analyse des erreurs stderr et réparation ciblée des fichiers en échec (essai ${attempt}/${maxAttempts})...`,
    });

    const filesToPatch = pickFilesToRepair(
      projectFiles,
      lastStderr,
      extracted.failingFiles
    );

    if (filesToPatch.length === 0) {
      send({
        type: 'log',
        stage: 'repairing',
        attempt,
        maxAttempts,
        message: 'Aucun fichier source modifiable identifié pour appliquer un correctif automatique.',
      });
      break;
    }

    for (const targetFile of filesToPatch) {
      send({
        type: 'log',
        stage: 'repairing',
        attempt,
        maxAttempts,
        filePath: targetFile.path,
        message: `Correction IA en cours sur ${targetFile.path}...`,
      });

      const fix = await generateFixWithAi({
        filePath: targetFile.path,
        fileContent: targetFile.content,
        errorOutput: lastStderr,
        preferredEngine: options.preferredEngine,
        onFallback: (fallbackMsg) => {
          send({
            type: 'log',
            stage: 'repairing',
            attempt,
            maxAttempts,
            message: fallbackMsg,
          });
        },
      });

      if (fix.patchedContent && fix.patchedContent.trim().length > 0) {
        projectFiles = projectFiles.map((f) =>
          f.path === targetFile.path ? { ...f, content: fix.patchedContent } : f
        );
        fixesApplied.push({
          attempt,
          filePath: targetFile.path,
          explanation: fix.explanation,
        });

        send({
          type: 'fix_applied',
          stage: 'repairing',
          attempt,
          maxAttempts,
          filePath: targetFile.path,
          explanation: fix.explanation,
          message: `Correctif appliqué sur ${targetFile.path} : ${fix.explanation}`,
        });
      }
    }
  }

  const failedResult: SandboxLoopResult = {
    status: 'failed',
    branch,
    target: options.target,
    attemptsUsed: maxAttempts,
    maxAttempts,
    commitSha: lastCommitSha,
    commitUrl: lastCommitUrl,
    runId: lastRunId,
    runUrl: lastRunUrl,
    conclusion: lastConclusion,
    summary: `Échec après ${maxAttempts} tentative(s) sur GitHub Actions. Consultez les logs stderr extraits ci-dessous.`,
    lastStderr,
    fixesApplied,
    artifacts,
    files: projectFiles,
  };

  send({
    type: 'completed',
    stage: 'failed',
    attempt: maxAttempts,
    maxAttempts,
    result: failedResult,
    message: failedResult.summary,
  });

  return failedResult;
}
