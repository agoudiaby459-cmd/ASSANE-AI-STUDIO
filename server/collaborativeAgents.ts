/**
 * ASSANE AI — Autonomous Multi-Agent Collaborative Engine
 *
 * Provides:
 *  - Polyglot, stack-aware autonomous planning (`buildCollaborativePlan`)
 *  - Shared structured mission context / blackboard (`SharedMissionContext`)
 *  - Parallel execution for independent read-only tasks, serialized writes for mutations
 *  - Optional automatic repair & re-verification loop (`autoRepair: true`)
 *  - Mission resume from persisted state (`resumeFrom`)
 *  - Deterministic independent review checks (`runIndependentReviewChecks`)
 *  - Honest status tracking (never turns failed/blocked tasks into success)
 */

import fs from 'node:fs';
import path from 'node:path';

export type AgentRole =
  | 'master'
  | 'inspector'
  | 'planner'
  | 'architect'
  | 'developer'
  | 'frontend'
  | 'backend'
  | 'database'
  | 'debugger'
  | 'tester'
  | 'browser'
  | 'optimizer'
  | 'security'
  | 'reviewer'
  | 'documentation'
  | 'deployment';

export interface AgentTask {
  id: string;
  role: Exclude<AgentRole, 'master'>;
  title: string;
  objective: string;
  dependsOn: string[];
  readOnly: boolean;
}

export interface AgentArtifact {
  taskId: string;
  role: AgentRole;
  summary: string;
  findings: string[];
  filesChanged: string[];
  verification: string[];
  blocked?: boolean;
}

export interface MissionPlanProfile {
  languages?: string[];
  frameworks?: string[];
  hasWebUi?: boolean;
  playwrightAvailable?: boolean;
  testScripts?: string[];
  installedRuntimes?: string[];
  missingRuntimes?: string[];
  memorySummary?: string;
}

export interface SharedMissionContext {
  missionId: string;
  userRequest: string;
  detectedStack: string[];
  installedRuntimes: string[];
  missingRuntimes: string[];
  playwrightAvailable: boolean;
  memorySummary: string;
  filesChanged: string[];
  openIssues: string[];
  verifiedChecks: string[];
  artifactsByTask: Record<string, AgentArtifact>;
  repairAttempt: number;
  maxRepairAttempts: number;
}

export interface AgentExecutionInput {
  missionId: string;
  role: AgentRole;
  taskId?: string;
  systemBrief: string;
  objective: string;
  userRequest: string;
  projectRoot: string;
  context: AgentArtifact[];
  sharedContext?: SharedMissionContext;
  attempt?: number;
  signal?: AbortSignal;
}

export interface AgentExecutionResult {
  success: boolean;
  summary: string;
  findings?: string[];
  filesChanged?: string[];
  verification?: string[];
  blocked?: boolean;
  error?: string;
}

export interface CollaborativeEvent {
  type: 'plan' | 'agent_start' | 'agent_finish' | 'agent_error' | 'mission_finish';
  taskId?: string;
  role?: AgentRole;
  message: string;
  status?: 'running' | 'completed' | 'failed' | 'blocked';
  attempt?: number;
  durationMs?: number;
  tasks?: AgentTask[];
  detectedStack?: string[];
  installedRuntimes?: string[];
  missingRuntimes?: string[];
  playwrightAvailable?: boolean;
  resumedFrom?: string;
}

export interface CollaborativeStateSnapshot {
  statuses: Record<string, 'pending' | 'running' | 'completed' | 'failed' | 'blocked' | 'cancelled'>;
  attempts: Record<string, number>;
  durations: Record<string, number>;
  summaries: Record<string, string>;
  errors: Record<string, string>;
  artifacts: AgentArtifact[];
  repairAttempts: number;
}

export interface CollaborativeRunOptions {
  missionId: string;
  userRequest: string;
  projectRoot: string;
  signal?: AbortSignal;
  maxParallelReadOnly?: number;
  planProfile?: MissionPlanProfile;
  autoRepair?: boolean;
  maxRepairAttempts?: number;
  resumeFrom?: {
    missionId: string;
    completedTaskIds: string[];
    artifacts: AgentArtifact[];
  };
  executeAgent(input: AgentExecutionInput): Promise<AgentExecutionResult>;
  onEvent?: (event: CollaborativeEvent) => void;
  onStateChange?: (snapshot: CollaborativeStateSnapshot) => Promise<void> | void;
}

export interface CollaborativeRunReport {
  missionId: string;
  status: 'completed' | 'partial' | 'failed' | 'cancelled';
  artifacts: AgentArtifact[];
  failedTasks: string[];
  blockedTasks: string[];
  summary: string;
  detectedStack: string[];
  installedRuntimes: string[];
  missingRuntimes: string[];
  playwrightAvailable: boolean;
  executedChecks: string[];
  untestedOrBlocked: string[];
  repairAttempts: number;
  resumedFrom?: string;
  totalDurationMs: number;
  deployConfirmationRequired: true;
}

export const ROLE_LABELS_FR: Record<AgentRole, string> = {
  master: 'Master Agent (Coordinateur)',
  inspector: 'Inspecteur dépôt',
  planner: 'Planificateur',
  architect: 'Architecte',
  developer: 'Développeur',
  frontend: 'Agent Frontend',
  backend: 'Agent Backend',
  database: 'Agent Base de données',
  debugger: 'Débogueur',
  tester: 'Testeur QA',
  browser: 'Navigateur Playwright',
  optimizer: 'Optimisation',
  security: 'Sécurité',
  reviewer: 'Réviseur indépendant',
  documentation: 'Documentation',
  deployment: 'Déploiement',
};

const ROLE_BRIEFS: Record<AgentRole, string> = {
  master: 'Tu es ASSANE MASTER. Tu coordonnes les spécialistes, arbitres les dépendances et ne déclares jamais une tâche réussie sans preuve.',
  inspector: 'Tu es Inspecteur senior polyglotte. Déduis la stack depuis les fichiers réels, lis les conventions et signale les risques. Ne modifie rien pendant l’inspection.',
  planner: 'Tu es Planificateur produit & technique. Découpe la mission en livrables concrets, ordonnés et vérifiables sans inventer de travail inutile.',
  architect: 'Tu es Architecte logiciel senior. Propose une architecture compatible avec le dépôt existant, ses langages, versions et contraintes.',
  developer: 'Tu es Développeur senior polyglotte. Implémente uniquement l’objectif assigné en respectant les conventions existantes et en utilisant les outils réels.',
  frontend: 'Tu es Ingénieur Frontend senior (React, TypeScript, HTML, CSS, responsive, accessibilité). Construis une interface soignée, fonctionnelle et sans code factice.',
  backend: 'Tu es Ingénieur Backend senior (Node.js, Express, Python, API REST, validation des entrées). Respecte la sécurité, la gestion d’erreurs et l’architecture existante.',
  database: 'Tu es Ingénieur Base de données (SQL, Firestore, modélisation, règles d’accès, intégrité des schémas). N’expose aucune donnée sensible.',
  debugger: 'Tu es Débogueur senior. Reproduis et isole les causes, corrige le problème minimalement, puis relance les vérifications pertinentes.',
  tester: 'Tu es Ingénieur QA. Lance les tests et commandes réellement disponibles. Distingue tests exécutés, non exécutés et résultats.',
  browser: 'Tu es Ingénieur QA navigateur. Utilise Playwright réel (`workspace_browser_inspect`) pour parcourir le site, vérifier console, réseau, rendu et tailles d’écran.',
  optimizer: 'Tu es Ingénieur performance. Mesure avant de modifier, évite les optimisations spéculatives et rapporte les mesures.',
  security: 'Tu es Ingénieur sécurité applicative. Recherche secrets exposés, entrées non validées, permissions excessives et dépendances risquées. Ne révèle jamais les secrets.',
  reviewer: 'Tu es Réviseur indépendant. Vérifie les changements, tests et preuves. Signale toute affirmation non démontrée.',
  documentation: 'Tu es Rédacteur technique senior. Produis une documentation claire, concise et exacte alignée sur les fichiers réellement présents.',
  deployment: 'Tu prépares le déploiement. Vérifie les prérequis et prépare les étapes; toute publication réelle exige la confirmation explicite de l’utilisateur.',
};

export function buildCollaborativePlan(
  request: string,
  profile?: MissionPlanProfile
): AgentTask[] {
  const lower = request.toLowerCase();
  const asksForOptimization = /optimis|performance|rapide|lenteur|bundle|latence/.test(lower);
  const asksForDocs = /\b(doc|docs|documentation|readme|guide|tutoriel|manuel)\b/.test(lower);
  const asksForDatabase = /\b(base de donn|database|sql|postgres|mysql|sqlite|firestore|supabase|prisma|drizzle|schema|schéma|table|migration)\b/.test(lower);
  const asksForBackend = /\b(api|backend|back-end|serveur|server|express|fastapi|flask|django|endpoint|route|rest|webhook|auth)\b/.test(lower);
  const asksForFrontend = /\b(ui|ux|interface|frontend|front-end|design|react|tailwind|css|html|dashboard|landing|page|composant|responsive|formulaire)\b/.test(lower);

  const stackLanguages = profile?.languages || [];
  const stackFrameworks = profile?.frameworks || [];
  const stackJoined = [...stackLanguages, ...stackFrameworks].join(' ').toLowerCase();

  const stackLabel = [...stackLanguages, ...stackFrameworks].filter(Boolean).join(', ');
  const stackSuffix = stackLabel ? ` (stack détectée : ${stackLabel})` : '';
  const includeBrowser = profile?.hasWebUi !== false;
  const includeFrontend = includeBrowser && (asksForFrontend || /react|next|vue|svelte|html|css|tailwind/.test(stackJoined));
  const includeBackend = asksForBackend || /express|fastapi|flask|django|php|go|rust|java/.test(stackJoined);
  const includeDatabase = asksForDatabase || /\bsql\b/.test(stackJoined);
  const testHint =
    profile?.testScripts && profile.testScripts.length > 0
      ? ` Scripts détectés : ${profile.testScripts.join(', ')}.`
      : '';

  const tasks: AgentTask[] = [
    {
      id: 'inspect',
      role: 'inspector',
      title: 'Inspection du dépôt',
      objective: `Identifier la stack, les points d’entrée, les scripts, les conventions et les contraintes du projet.${stackSuffix}`,
      dependsOn: [],
      readOnly: true,
    },
    {
      id: 'architecture',
      role: 'architect',
      title: 'Architecture et plan technique',
      objective: `Transformer la demande en plan de changements précis, compatible avec le dépôt.${stackSuffix}`,
      dependsOn: ['inspect'],
      readOnly: true,
    },
    {
      id: 'security-precheck',
      role: 'security',
      title: 'Pré-contrôle sécurité',
      objective: 'Identifier les contraintes de sécurité (secrets, entrées, SSRF, auth, dépendances) qui doivent encadrer les changements.',
      dependsOn: ['inspect'],
      readOnly: true,
    },
  ];

  // Specialist planning runs in parallel with architecture & security for multi-layer requests
  if (includeFrontend || includeBackend || includeDatabase || request.length > 120) {
    tasks.push({
      id: 'plan',
      role: 'planner',
      title: 'Découpage opérationnel',
      objective: 'Prioriser les livrables concrets, dépendances et critères de vérification adaptés à la demande.',
      dependsOn: ['inspect'],
      readOnly: true,
    });
  }

  const implDeps = ['architecture', 'security-precheck'];
  if (tasks.some((t) => t.id === 'plan')) {
    implDeps.push('plan');
  }

  if (includeDatabase) {
    tasks.push({
      id: 'database',
      role: 'database',
      title: 'Modélisation et données',
      objective: `Concevoir ou adapter les modèles de données, schémas et règles d’accès en toute sécurité.${stackSuffix}`,
      dependsOn: implDeps,
      readOnly: false,
    });
  }

  if (includeBackend) {
    tasks.push({
      id: 'backend',
      role: 'backend',
      title: 'Logique serveur & API',
      objective: `Implémenter ou adapter les routes API, validations et services backend.${stackSuffix}`,
      dependsOn: includeDatabase ? ['database'] : implDeps,
      readOnly: false,
    });
  }

  const devDeps = includeBackend
    ? ['backend']
    : includeDatabase
      ? ['database']
      : implDeps;

  tasks.push({
    id: 'implementation',
    role: 'developer',
    title: 'Implémentation',
    objective: `Réaliser les changements prévus par l’architecte en respectant les conclusions de sécurité.${stackSuffix}`,
    dependsOn: devDeps,
    readOnly: false,
  });

  if (includeFrontend) {
    tasks.push({
      id: 'frontend',
      role: 'frontend',
      title: 'Interface & expérience utilisateur',
      objective: 'Soigner les composants UI, l’état interactif, le responsive mobile/tablette/desktop et l’absence de code factice.',
      dependsOn: ['implementation'],
      readOnly: false,
    });
  }

  const testDeps = includeFrontend ? ['frontend'] : ['implementation'];

  tasks.push({
    id: 'tests',
    role: 'tester',
    title: 'Tests et compilation',
    objective: `Exécuter les scripts de tests, contrôles statiques et build disponibles.${testHint}`,
    dependsOn: testDeps,
    readOnly: false,
  });

  const verifyDeps = ['tests'];
  if (includeBrowser) {
    tasks.push({
      id: 'browser',
      role: 'browser',
      title: 'Vérification navigateur',
      objective: 'Tester l’application dans Chromium via Playwright : navigation, interactions, console, réseau et tailles d’écran.',
      dependsOn: testDeps,
      readOnly: false,
    });
    verifyDeps.push('browser');
  }

  if (asksForOptimization) {
    tasks.push({
      id: 'optimization',
      role: 'optimizer',
      title: 'Contrôle performance',
      objective: 'Mesurer les performances et appliquer uniquement des optimisations justifiées.',
      dependsOn: testDeps,
      readOnly: false,
    });
  }

  tasks.push({
    id: 'debug',
    role: 'debugger',
    title: 'Correction des échecs',
    objective: 'Corriger les problèmes démontrés par les tests et le navigateur, sans masquer les échecs.',
    dependsOn: verifyDeps,
    readOnly: false,
  });

  if (asksForDocs) {
    tasks.push({
      id: 'documentation',
      role: 'documentation',
      title: 'Documentation technique',
      objective: 'Mettre à jour la documentation (README, guide d’usage, limites) alignée sur le code vérifié.',
      dependsOn: ['debug'],
      readOnly: false,
    });
  }

  tasks.push(
    {
      id: 'review',
      role: 'reviewer',
      title: 'Revue indépendante',
      objective: 'Vérifier les changements, les preuves d’exécution, l’absence de secrets ou marqueurs de conflit, et les limites restantes.',
      dependsOn: asksForDocs ? ['documentation'] : ['debug'],
      readOnly: true,
    },
    {
      id: 'deploy-prep',
      role: 'deployment',
      title: 'Préparation publication',
      objective: 'Vérifier les prérequis de déploiement sans publier sans confirmation explicite.',
      dependsOn: ['review'],
      readOnly: true,
    }
  );

  return tasks;
}

export interface IndependentReviewCheckResult {
  ok: boolean;
  checksExecuted: string[];
  issues: string[];
}

const SECRET_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'Clé Google API exposée', regex: /AIza[0-9A-Za-z_-]{32,}/ },
  { label: 'Clé OpenAI/API privée exposée', regex: /\bsk-[0-9A-Za-z_-]{24,}\b/ },
  { label: 'Jeton GitHub exposé', regex: /\bghp_[0-9A-Za-z]{30,}\b/ },
  { label: 'Clé AWS exposée', regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { label: 'Clé privée PEM exposée', regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
];

/** Deterministic code sanity verification independent from LLM self-reporting. */
export function runIndependentReviewChecks(
  projectRoot: string,
  filesChanged: string[]
): IndependentReviewCheckResult {
  const checksExecuted: string[] = [];
  const issues: string[] = [];
  const resolvedRoot = path.resolve(projectRoot);
  const uniqueFiles = [...new Set(filesChanged.filter((f) => typeof f === 'string' && f.trim()))].slice(0, 60);

  if (uniqueFiles.length === 0) {
    checksExecuted.push('Aucun fichier modifié à contrôler statiquement.');
    return { ok: true, checksExecuted, issues };
  }

  let checkedCount = 0;
  for (const rel of uniqueFiles) {
    const cleanRel = rel.replace(/\\/g, '/').replace(/^\/+/, '');
    if (cleanRel.includes('..')) {
      issues.push(`Chemin suspect hors workspace ignoré : ${rel}`);
      continue;
    }
    const full = path.resolve(resolvedRoot, cleanRel);
    if (!full.startsWith(resolvedRoot + path.sep) && full !== resolvedRoot) {
      issues.push(`Chemin hors workspace : ${rel}`);
      continue;
    }
    if (!fs.existsSync(full)) {
      issues.push(`Fichier annoncé modifié introuvable sur disque : ${cleanRel}`);
      continue;
    }
    const stat = fs.statSync(full);
    if (!stat.isFile()) continue;
    if (stat.size > 1_000_000) {
      checksExecuted.push(`Fichier volumineux ignoré (>1 Mo) : ${cleanRel}`);
      continue;
    }
    const content = fs.readFileSync(full, 'utf8');
    checkedCount += 1;

    if (cleanRel === 'index.html' && content.trim().length < 20) {
      issues.push('index.html est vide ou tronqué (<20 caractères).');
    }
    if (/^(<{7}|={7}|>{7})\s/m.test(content)) {
      issues.push(`Marqueur de conflit Git détecté dans ${cleanRel}.`);
    }
    for (const pat of SECRET_PATTERNS) {
      if (pat.regex.test(content)) {
        issues.push(`${pat.label} dans ${cleanRel}.`);
      }
    }
    if (cleanRel.toLowerCase().endsWith('.json')) {
      try {
        JSON.parse(content);
      } catch (err) {
        issues.push(`JSON invalide dans ${cleanRel} : ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  checksExecuted.push(`Revue déterministe exécutée sur ${checkedCount}/${uniqueFiles.length} fichier(s).`);
  return { ok: issues.length === 0, checksExecuted, issues };
}

export function formatSharedContextForAgent(shared: SharedMissionContext): string {
  const lines: string[] = [
    `=== CONTEXTE PARTAGÉ DE MISSION (${shared.missionId}) ===`,
    `Stack détectée : ${shared.detectedStack.length ? shared.detectedStack.join(', ') : 'inconnue (à inspecter)'}`,
    `Runtimes présents : ${shared.installedRuntimes.length ? shared.installedRuntimes.join(', ') : 'non précisé'}`,
    `Playwright Chromium : ${shared.playwrightAvailable ? 'DISPONIBLE' : 'non disponible'}`,
  ];
  if (shared.missingRuntimes.length) {
    lines.push(`Runtimes absents : ${shared.missingRuntimes.join(', ')}`);
  }
  if (shared.memorySummary) {
    lines.push(`Mémoire projet :\n${shared.memorySummary.slice(0, 1200)}`);
  }
  if (shared.filesChanged.length) {
    lines.push(`Fichiers modifiés jusqu'ici : ${shared.filesChanged.slice(-30).join(', ')}`);
  }
  if (shared.verifiedChecks.length) {
    lines.push(`Vérifications réussies : ${shared.verifiedChecks.slice(-12).join(' | ')}`);
  }
  if (shared.openIssues.length) {
    lines.push(`Erreurs / problèmes ouverts à corriger :\n- ${shared.openIssues.slice(-15).join('\n- ')}`);
  }
  const artifactLines = Object.values(shared.artifactsByTask)
    .slice(-8)
    .map((a) => `[${a.taskId} / ${a.role}] ${a.summary.slice(0, 260)}`);
  if (artifactLines.length) {
    lines.push(`Synthèse des agents précédents :\n${artifactLines.join('\n')}`);
  }
  if (shared.repairAttempt > 0) {
    lines.push(`Cycle de réparation automatique : tentative ${shared.repairAttempt}/${shared.maxRepairAttempts}`);
  }
  return lines.join('\n');
}

/**
 * Dependency-aware scheduler.
 * - Independent read-only tasks run concurrently (up to maxParallelReadOnly).
 * - Mutating tasks are strictly serialized to prevent competing writes.
 * - When `autoRepair: true`, failures in `tests`/`browser` trigger `debugger` + re-verification
 *   (up to `maxRepairAttempts`) instead of immediately aborting downstream verification.
 * - Supports resuming a prior mission without re-running already-completed tasks.
 */
export async function runCollaborativeAgents(
  options: CollaborativeRunOptions
): Promise<CollaborativeRunReport> {
  const startedAt = Date.now();
  const plan = buildCollaborativePlan(options.userRequest, options.planProfile);
  const byId = new Map(plan.map((t) => [t.id, t]));
  const emit = options.onEvent || (() => undefined);

  const detectedStack = [
    ...(options.planProfile?.languages || []),
    ...(options.planProfile?.frameworks || []),
  ].filter(Boolean);
  const installedRuntimes = options.planProfile?.installedRuntimes || [];
  const missingRuntimes = options.planProfile?.missingRuntimes || [];
  const playwrightAvailable = Boolean(options.planProfile?.playwrightAvailable);
  const maxRepairAttempts = Math.max(0, Math.min(4, options.maxRepairAttempts ?? 2));
  const autoRepair = options.autoRepair === true;

  const artifacts: AgentArtifact[] = [];
  const status = new Map<string, 'completed' | 'failed' | 'blocked'>();
  const attempts = new Map<string, number>();
  const durations = new Map<string, number>();
  const summaries = new Map<string, string>();
  const errors = new Map<string, string>();
  const pending = new Map(plan.map((task) => [task.id, task]));

  const sharedContext: SharedMissionContext = {
    missionId: options.missionId,
    userRequest: options.userRequest,
    detectedStack,
    installedRuntimes,
    missingRuntimes,
    playwrightAvailable,
    memorySummary: options.planProfile?.memorySummary || '',
    filesChanged: [],
    openIssues: [],
    verifiedChecks: [],
    artifactsByTask: {},
    repairAttempt: 0,
    maxRepairAttempts,
  };

  const syncSharedFromArtifact = (artifact: AgentArtifact, passed: boolean, errMsg?: string) => {
    sharedContext.artifactsByTask[artifact.taskId] = artifact;
    for (const f of artifact.filesChanged) {
      if (f && !sharedContext.filesChanged.includes(f)) {
        sharedContext.filesChanged.push(f);
      }
    }
    if (passed) {
      for (const v of artifact.verification) {
        if (v && !sharedContext.verifiedChecks.includes(v)) {
          sharedContext.verifiedChecks.push(v);
        }
      }
    } else {
      const issueLines = [
        ...(errMsg ? [`[${artifact.taskId}] ${errMsg}`] : []),
        ...artifact.findings.map((f) => `[${artifact.taskId}] ${f}`),
      ];
      for (const line of issueLines) {
        if (line && !sharedContext.openIssues.includes(line)) {
          sharedContext.openIssues.push(line);
        }
      }
    }
  };

  const persistSnapshot = async () => {
    if (!options.onStateChange) return;
    const statusObj: CollaborativeStateSnapshot['statuses'] = {};
    for (const t of plan) {
      statusObj[t.id] = status.get(t.id) || (pending.has(t.id) ? 'pending' : 'cancelled');
    }
    await options.onStateChange({
      statuses: statusObj,
      attempts: Object.fromEntries(attempts),
      durations: Object.fromEntries(durations),
      summaries: Object.fromEntries(summaries),
      errors: Object.fromEntries(errors),
      artifacts: [...artifacts],
      repairAttempts: sharedContext.repairAttempt,
    });
  };

  // Seed resumed completed tasks if resuming from a prior mission
  if (options.resumeFrom) {
    const completedSet = new Set(options.resumeFrom.completedTaskIds);
    for (const prevArt of options.resumeFrom.artifacts || []) {
      if (completedSet.has(prevArt.taskId) && byId.has(prevArt.taskId)) {
        status.set(prevArt.taskId, 'completed');
        pending.delete(prevArt.taskId);
        summaries.set(prevArt.taskId, prevArt.summary);
        artifacts.push(prevArt);
        syncSharedFromArtifact(prevArt, true);
      }
    }
  }

  emit({
    type: 'plan',
    message: options.resumeFrom
      ? `Reprise de la mission ${options.resumeFrom.missionId} : ${status.size} tâche(s) déjà terminée(s), ${pending.size} restante(s).`
      : `Plan créé: ${plan.length} tâches, ${new Set(plan.map((t) => t.role)).size} rôles spécialisés.`,
    tasks: plan,
    detectedStack,
    installedRuntimes,
    missingRuntimes,
    playwrightAvailable,
    resumedFrom: options.resumeFrom?.missionId,
  });

  await persistSnapshot();

  while (pending.size && !options.signal?.aborted) {
    const ready = [...pending.values()].filter((task) =>
      task.dependsOn.every((dep) => status.has(dep))
    );
    if (!ready.length) break;

    const readyNow: AgentTask[] = [];
    const newlyBlocked: AgentTask[] = [];

    for (const task of ready) {
      const allDepsOk = task.dependsOn.every((dep) => status.get(dep) === 'completed');
      if (allDepsOk) {
        readyNow.push(task);
        continue;
      }
      // Auto-repair path: allow `debug` to run when ONLY verification tasks (`tests`/`browser`) failed
      if (
        autoRepair &&
        task.id === 'debug' &&
        sharedContext.repairAttempt < maxRepairAttempts &&
        task.dependsOn.some((dep) => status.get(dep) === 'failed') &&
        task.dependsOn.every((dep) => {
          const s = status.get(dep);
          return s === 'completed' || (s === 'failed' && (dep === 'tests' || dep === 'browser'));
        })
      ) {
        readyNow.push(task);
        continue;
      }
      newlyBlocked.push(task);
    }

    for (const task of newlyBlocked) {
      status.set(task.id, 'blocked');
      pending.delete(task.id);
      const msg = 'Bloquée car une dépendance a échoué.';
      summaries.set(task.id, msg);
      const blockedArt: AgentArtifact = {
        taskId: task.id,
        role: task.role,
        summary: msg,
        findings: [],
        filesChanged: [],
        verification: [],
        blocked: true,
      };
      artifacts.push(blockedArt);
      syncSharedFromArtifact(blockedArt, false, msg);
      emit({
        type: 'agent_error',
        taskId: task.id,
        role: task.role,
        status: 'blocked',
        message: `Tâche ${task.title} bloquée par une dépendance.`,
      });
    }

    if (newlyBlocked.length > 0) {
      await persistSnapshot();
    }

    if (!readyNow.length) continue;

    const readonlyBatch = readyNow.filter((t) => t.readOnly);
    const batch =
      readonlyBatch.length > 1
        ? readonlyBatch.slice(0, Math.max(1, options.maxParallelReadOnly || 3))
        : [readyNow[0]];

    const results = await Promise.all(
      batch.map(async (task) => {
        const nextAttempt = (attempts.get(task.id) || 0) + 1;
        attempts.set(task.id, nextAttempt);
        const taskStart = Date.now();
        const isRepairDebug =
          autoRepair &&
          task.id === 'debug' &&
          task.dependsOn.some((dep) => status.get(dep) === 'failed');

        if (isRepairDebug) {
          sharedContext.repairAttempt += 1;
        }

        emit({
          type: 'agent_start',
          taskId: task.id,
          role: task.role,
          status: 'running',
          attempt: nextAttempt,
          message: isRepairDebug
            ? `${task.title} démarre (réparation automatique ${sharedContext.repairAttempt}/${maxRepairAttempts}).`
            : `${task.title} démarre.`,
        });

        try {
          const result = await options.executeAgent({
            missionId: options.missionId,
            role: task.role,
            taskId: task.id,
            systemBrief: ROLE_BRIEFS[task.role],
            objective: isRepairDebug
              ? `${task.objective}\n\nPROBLÈMES DÉTECTÉS À CORRIGER :\n${sharedContext.openIssues.slice(-15).join('\n')}`
              : task.objective,
            userRequest: options.userRequest,
            projectRoot: options.projectRoot,
            context: [...artifacts],
            sharedContext: { ...sharedContext, artifactsByTask: { ...sharedContext.artifactsByTask } },
            attempt: nextAttempt,
            signal: options.signal,
          });
          return { task, result, durationMs: Date.now() - taskStart, isRepairDebug, attempt: nextAttempt };
        } catch (error) {
          return {
            task,
            result: {
              success: false,
              error: error instanceof Error ? error.message : String(error),
              summary: 'Agent interrompu par une erreur.',
            } as AgentExecutionResult,
            durationMs: Date.now() - taskStart,
            isRepairDebug,
            attempt: nextAttempt,
          };
        }
      })
    );

    for (const { task, result, durationMs, isRepairDebug, attempt } of results) {
      durations.set(task.id, durationMs);
      const passed = result.success && !result.blocked;
      const art: AgentArtifact = {
        taskId: task.id,
        role: task.role,
        summary: result.summary,
        findings: result.findings || [],
        filesChanged: result.filesChanged || [],
        verification: result.verification || [],
        blocked: result.blocked,
      };
      artifacts.push(art);

      if (passed && isRepairDebug) {
        // Re-queue failed verification tasks so we NEVER trust a fix without re-running checks!
        const failedChecks = task.dependsOn.filter((dep) => status.get(dep) === 'failed');
        sharedContext.openIssues = [];
        for (const depId of failedChecks) {
          const depTask = byId.get(depId);
          if (depTask) {
            status.delete(depId);
            pending.set(depId, depTask);
          }
        }
        // Keep `debug` pending until the re-run checks succeed
        summaries.set(task.id, `${result.summary} (re-vérification lancée : ${failedChecks.join(', ')})`);
        syncSharedFromArtifact(art, true);
        emit({
          type: 'agent_finish',
          taskId: task.id,
          role: task.role,
          status: 'completed',
          attempt,
          durationMs,
          message: `Correctif appliqué — re-vérification de : ${failedChecks.join(', ')}.`,
        });
      } else {
        status.set(task.id, passed ? 'completed' : 'failed');
        pending.delete(task.id);
        summaries.set(task.id, result.summary);
        if (!passed && result.error) errors.set(task.id, result.error);
        syncSharedFromArtifact(art, passed, result.error);
        emit({
          type: passed ? 'agent_finish' : 'agent_error',
          taskId: task.id,
          role: task.role,
          status: passed ? 'completed' : 'failed',
          attempt,
          durationMs,
          message: result.error || result.summary,
        });
      }
    }

    await persistSnapshot();
  }

  for (const task of pending.values()) {
    status.set(task.id, 'blocked');
    const msg = 'Non exécutée: mission annulée ou dépendance non disponible.';
    summaries.set(task.id, msg);
    artifacts.push({
      taskId: task.id,
      role: task.role,
      summary: msg,
      findings: [],
      filesChanged: [],
      verification: [],
      blocked: true,
    });
  }

  const failedTasks = [...status].filter(([, s]) => s === 'failed').map(([id]) => id);
  const blockedTasks = [...status].filter(([, s]) => s === 'blocked').map(([id]) => id);
  const completed = [...status].filter(([, s]) => s === 'completed').length;

  const untestedOrBlocked = [
    ...failedTasks.map((id) => `Échec : ${byId.get(id)?.title || id}`),
    ...blockedTasks.map((id) => `Bloquée / non exécutée : ${byId.get(id)?.title || id}`),
    ...(!playwrightAvailable && plan.some((t) => t.id === 'browser')
      ? ['Playwright / Chromium non disponible sur cet environnement']
      : []),
  ];

  const report: CollaborativeRunReport = {
    missionId: options.missionId,
    status: options.signal?.aborted
      ? 'cancelled'
      : failedTasks.length === 0 && blockedTasks.length === 0
        ? 'completed'
        : completed > 0
          ? 'partial'
          : 'failed',
    artifacts,
    failedTasks,
    blockedTasks,
    summary: `${completed}/${plan.length} tâches terminées; ${failedTasks.length} échec(s); ${blockedTasks.length} tâche(s) bloquée(s)${sharedContext.repairAttempt > 0 ? `; ${sharedContext.repairAttempt} cycle(s) de réparation` : ''}.`,
    detectedStack,
    installedRuntimes,
    missingRuntimes,
    playwrightAvailable,
    executedChecks: sharedContext.verifiedChecks.slice(-30),
    untestedOrBlocked,
    repairAttempts: sharedContext.repairAttempt,
    ...(options.resumeFrom ? { resumedFrom: options.resumeFrom.missionId } : {}),
    totalDurationMs: Date.now() - startedAt,
    deployConfirmationRequired: true,
  };

  await persistSnapshot();
  emit({
    type: 'mission_finish',
    message: report.summary,
    status: report.status === 'completed' ? 'completed' : 'failed',
  });
  return report;
}
