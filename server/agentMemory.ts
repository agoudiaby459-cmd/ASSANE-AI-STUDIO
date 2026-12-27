/**
 * ASSANE AI — Persistent Per-Project Agent Memory & Checkpoint Store
 *
 * Gives the autonomous agent durable memory across runs, errors, timeouts,
 * and browser reloads so it can always resume exactly where it stopped.
 * All paths are strictly confined via sanitizeIdentifier + path.resolve + path.sep.
 */

import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { sanitizeIdentifier } from './runner.ts';

const MEMORY_ROOT = path.resolve('/tmp', 'assane-agent-memory');

export interface AgentMemoryRecord {
  projectId: string;
  projectSummary: string;
  architectureNotes: string;
  conventions: string[];
  facts: string[];
  verifiedWorking: string[];
  knownIssues: string[];
  missingItems: string[];
  preferredRuntime?: string;
  updatedAt: string;
}

export interface AgentCheckpointRecord {
  runId: string;
  projectId: string;
  prompt: string;
  status: 'running' | 'paused' | 'error' | 'completed' | 'cancelled' | 'needs_confirmation';
  turn: number;
  engineUsed: string;
  lastError?: string;
  architecturePlan?: string;
  inspectedFiles: string[];
  createdFiles: string[];
  modifiedFiles: string[];
  completedActions: string[];
  pendingActions: string[];
  commandsSummary: string[];
  buildStatus: 'success' | 'error' | 'not_run';
  buildDetail: string;
  deployStatus: 'deployed' | 'awaiting_confirmation' | 'not_executed' | 'error';
  deployedUrl?: string;
  updatedAt: string;
}

function resolveProjectMemoryDir(uid: string, projectId: string): string {
  const safeUid = sanitizeIdentifier(uid, 'uid');
  const safeProject = sanitizeIdentifier(projectId, 'projectId');
  const dir = path.resolve(MEMORY_ROOT, safeUid, safeProject);
  if (!dir.startsWith(MEMORY_ROOT + path.sep)) {
    throw new Error('Répertoire de mémoire non autorisé.');
  }
  fsSync.mkdirSync(dir, { recursive: true });
  return dir;
}

function dedupeStrings(items: string[], max = 40): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const cleaned = String(raw || '').trim().slice(0, 400);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out.slice(-max);
}

export async function readAgentMemory(uid: string, projectId: string): Promise<AgentMemoryRecord> {
  const dir = resolveProjectMemoryDir(uid, projectId);
  const filePath = path.join(dir, 'memory.json');
  const empty: AgentMemoryRecord = {
    projectId,
    projectSummary: '',
    architectureNotes: '',
    conventions: [],
    facts: [],
    verifiedWorking: [],
    knownIssues: [],
    missingItems: [],
    updatedAt: new Date().toISOString(),
  };
  if (!fsSync.existsSync(filePath)) return empty;
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<AgentMemoryRecord>;
    return {
      projectId,
      projectSummary: typeof parsed.projectSummary === 'string' ? parsed.projectSummary.slice(0, 2000) : '',
      architectureNotes: typeof parsed.architectureNotes === 'string' ? parsed.architectureNotes.slice(0, 3000) : '',
      conventions: Array.isArray(parsed.conventions) ? dedupeStrings(parsed.conventions.map(String), 30) : [],
      facts: Array.isArray(parsed.facts) ? dedupeStrings(parsed.facts.map(String), 50) : [],
      verifiedWorking: Array.isArray(parsed.verifiedWorking) ? dedupeStrings(parsed.verifiedWorking.map(String), 40) : [],
      knownIssues: Array.isArray(parsed.knownIssues) ? dedupeStrings(parsed.knownIssues.map(String), 40) : [],
      missingItems: Array.isArray(parsed.missingItems) ? dedupeStrings(parsed.missingItems.map(String), 40) : [],
      preferredRuntime: typeof parsed.preferredRuntime === 'string' ? parsed.preferredRuntime.slice(0, 100) : undefined,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : empty.updatedAt,
    };
  } catch {
    return empty;
  }
}

export async function saveAgentMemory(
  uid: string,
  projectId: string,
  memory: AgentMemoryRecord
): Promise<AgentMemoryRecord> {
  const dir = resolveProjectMemoryDir(uid, projectId);
  const filePath = path.join(dir, 'memory.json');
  const next: AgentMemoryRecord = {
    ...memory,
    projectId,
    projectSummary: (memory.projectSummary || '').slice(0, 2000),
    architectureNotes: (memory.architectureNotes || '').slice(0, 3000),
    conventions: dedupeStrings(memory.conventions || [], 30),
    facts: dedupeStrings(memory.facts || [], 50),
    verifiedWorking: dedupeStrings(memory.verifiedWorking || [], 40),
    knownIssues: dedupeStrings(memory.knownIssues || [], 40),
    missingItems: dedupeStrings(memory.missingItems || [], 40),
    updatedAt: new Date().toISOString(),
  };
  await fs.writeFile(filePath, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

export async function mergeAgentMemory(
  uid: string,
  projectId: string,
  patch: Partial<{
    projectSummary: string;
    architectureNotes: string;
    conventions: string[];
    facts: string[];
    verifiedWorking: string[];
    knownIssues: string[];
    missingItems: string[];
    preferredRuntime: string;
    removeKnownIssue: string;
    removeMissingItem: string;
  }>
): Promise<AgentMemoryRecord> {
  const current = await readAgentMemory(uid, projectId);
  let knownIssues = [...current.knownIssues, ...(patch.knownIssues || [])];
  if (patch.removeKnownIssue) {
    const needle = patch.removeKnownIssue.toLowerCase().trim();
    knownIssues = knownIssues.filter((i) => !i.toLowerCase().includes(needle));
  }
  let missingItems = [...current.missingItems, ...(patch.missingItems || [])];
  if (patch.removeMissingItem) {
    const needle = patch.removeMissingItem.toLowerCase().trim();
    missingItems = missingItems.filter((i) => !i.toLowerCase().includes(needle));
  }
  return saveAgentMemory(uid, projectId, {
    ...current,
    projectSummary: patch.projectSummary ? patch.projectSummary : current.projectSummary,
    architectureNotes: patch.architectureNotes ? patch.architectureNotes : current.architectureNotes,
    preferredRuntime: patch.preferredRuntime ? patch.preferredRuntime : current.preferredRuntime,
    conventions: [...current.conventions, ...(patch.conventions || [])],
    facts: [...current.facts, ...(patch.facts || [])],
    verifiedWorking: [...current.verifiedWorking, ...(patch.verifiedWorking || [])],
    knownIssues,
    missingItems,
    updatedAt: new Date().toISOString(),
  });
}

export async function readAgentCheckpoint(
  uid: string,
  projectId: string
): Promise<AgentCheckpointRecord | null> {
  const dir = resolveProjectMemoryDir(uid, projectId);
  const filePath = path.join(dir, 'checkpoint.json');
  if (!fsSync.existsSync(filePath)) return null;
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw) as AgentCheckpointRecord;
  } catch {
    return null;
  }
}

export async function saveAgentCheckpoint(
  uid: string,
  projectId: string,
  checkpoint: AgentCheckpointRecord
): Promise<AgentCheckpointRecord> {
  const dir = resolveProjectMemoryDir(uid, projectId);
  const filePath = path.join(dir, 'checkpoint.json');
  const next: AgentCheckpointRecord = {
    ...checkpoint,
    projectId,
    prompt: String(checkpoint.prompt || '').slice(0, 4000),
    architecturePlan: checkpoint.architecturePlan ? checkpoint.architecturePlan.slice(0, 4000) : undefined,
    inspectedFiles: dedupeStrings(checkpoint.inspectedFiles || [], 80),
    createdFiles: dedupeStrings(checkpoint.createdFiles || [], 80),
    modifiedFiles: dedupeStrings(checkpoint.modifiedFiles || [], 80),
    completedActions: dedupeStrings(checkpoint.completedActions || [], 60),
    pendingActions: dedupeStrings(checkpoint.pendingActions || [], 40),
    commandsSummary: dedupeStrings(checkpoint.commandsSummary || [], 40),
    buildDetail: String(checkpoint.buildDetail || '').slice(0, 600),
    lastError: checkpoint.lastError ? String(checkpoint.lastError).slice(0, 600) : undefined,
    updatedAt: new Date().toISOString(),
  };
  await fs.writeFile(filePath, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

export async function clearAgentCheckpoint(uid: string, projectId: string): Promise<void> {
  const dir = resolveProjectMemoryDir(uid, projectId);
  const filePath = path.join(dir, 'checkpoint.json');
  if (fsSync.existsSync(filePath)) {
    await fs.unlink(filePath).catch(() => {});
  }
}

export async function clearAgentMemory(uid: string, projectId: string): Promise<void> {
  const dir = resolveProjectMemoryDir(uid, projectId);
  const filePath = path.join(dir, 'memory.json');
  if (fsSync.existsSync(filePath)) {
    await fs.unlink(filePath).catch(() => {});
  }
}

export function formatMemoryForPrompt(memory: AgentMemoryRecord): string {
  const parts: string[] = [];
  if (memory.projectSummary) parts.push(`Résumé du projet : ${memory.projectSummary}`);
  if (memory.architectureNotes) parts.push(`Architecture : ${memory.architectureNotes}`);
  if (memory.preferredRuntime) parts.push(`Environnement principal : ${memory.preferredRuntime}`);
  if (memory.conventions.length > 0) parts.push(`Conventions : ${memory.conventions.join(' | ')}`);
  if (memory.facts.length > 0) parts.push(`Faits mémorisés : ${memory.facts.slice(-15).join(' | ')}`);
  if (memory.verifiedWorking.length > 0) {
    parts.push(`Déjà vérifié fonctionnel : ${memory.verifiedWorking.slice(-12).join(' | ')}`);
  }
  if (memory.knownIssues.length > 0) {
    parts.push(`Problèmes connus : ${memory.knownIssues.slice(-10).join(' | ')}`);
  }
  if (memory.missingItems.length > 0) {
    parts.push(`Éléments encore manquants : ${memory.missingItems.slice(-10).join(' | ')}`);
  }
  return parts.join('\n');
}

export function formatCheckpointForPrompt(cp: AgentCheckpointRecord): string {
  const parts: string[] = [
    `Reprise de la session précédente (${cp.status}, tour ${cp.turn}) :`,
    `Demande d'origine : ${cp.prompt.slice(0, 600)}`,
  ];
  if (cp.createdFiles.length > 0) parts.push(`Fichiers déjà créés : ${cp.createdFiles.join(', ')}`);
  if (cp.modifiedFiles.length > 0) parts.push(`Fichiers déjà modifiés : ${cp.modifiedFiles.join(', ')}`);
  if (cp.inspectedFiles.length > 0) {
    parts.push(`Fichiers déjà inspectés : ${cp.inspectedFiles.slice(0, 30).join(', ')}`);
  }
  if (cp.completedActions.length > 0) {
    parts.push(`Actions déjà effectuées : ${cp.completedActions.slice(-12).join(' | ')}`);
  }
  if (cp.commandsSummary.length > 0) {
    parts.push(`Commandes exécutées : ${cp.commandsSummary.slice(-8).join(' | ')}`);
  }
  if (cp.buildStatus !== 'not_run') {
    parts.push(`Dernier build : ${cp.buildStatus} (${cp.buildDetail})`);
  }
  if (cp.lastError) {
    parts.push(`Dernière erreur ayant interrompu la session : ${cp.lastError}`);
  }
  if (cp.pendingActions.length > 0) {
    parts.push(`Tâches restantes : ${cp.pendingActions.join(' | ')}`);
  }
  if (cp.architecturePlan) {
    parts.push(`Plan déjà validé :\n${cp.architecturePlan.slice(0, 1200)}`);
  }
  parts.push(
    'Reprends exactement là où tu t’es arrêté sans recommencer inutilement les fichiers déjà terminés, corrige les erreurs restantes, vérifie avec build/tests/aperçu, puis résume clairement ce qui fonctionne, ce qui a été vérifié et ce qui manque.'
  );
  return parts.join('\n');
}

export function isResumeIntent(prompt: string): boolean {
  const lower = prompt.trim().toLowerCase();
  return /^(reprends?|reprendre|continue|continuer|poursuis|poursuivre|resume|relance|finir|termine|terminez)\b/.test(
    lower
  );
}

export interface CollaborativeMissionTaskState {
  id: string;
  role: string;
  title: string;
  objective: string;
  dependsOn: string[];
  readOnly: boolean;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'blocked' | 'cancelled';
  summary?: string;
  error?: string;
  attempts: number;
  durationMs?: number;
}

export interface CollaborativeMissionRecord {
  missionId: string;
  projectId: string;
  userRequest: string;
  status: 'running' | 'completed' | 'partial' | 'failed' | 'cancelled';
  detectedStack: string[];
  installedRuntimes: string[];
  missingRuntimes: string[];
  playwrightAvailable: boolean;
  tasks: CollaborativeMissionTaskState[];
  artifacts: Array<{
    taskId: string;
    role: string;
    summary: string;
    findings: string[];
    filesChanged: string[];
    verification: string[];
    blocked?: boolean;
  }>;
  failedTasks: string[];
  blockedTasks: string[];
  repairAttempts: number;
  resumedFrom?: string;
  summary: string;
  createdAt: string;
  updatedAt: string;
}

function resolveMissionsDir(uid: string, projectId: string): string {
  const dir = path.join(resolveProjectMemoryDir(uid, projectId), 'missions');
  fsSync.mkdirSync(dir, { recursive: true });
  return dir;
}

async function writeJsonAtomic(filePath: string, payload: unknown): Promise<void> {
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
  await fs.rename(tmpPath, filePath);
}

export async function saveCollaborativeMission(
  uid: string,
  projectId: string,
  record: CollaborativeMissionRecord
): Promise<CollaborativeMissionRecord> {
  const safeMissionId = sanitizeIdentifier(record.missionId, 'missionId');
  const dir = resolveMissionsDir(uid, projectId);
  const next: CollaborativeMissionRecord = {
    ...record,
    missionId: safeMissionId,
    projectId,
    userRequest: String(record.userRequest || '').slice(0, 4000),
    summary: String(record.summary || '').slice(0, 1200),
    detectedStack: dedupeStrings(record.detectedStack || [], 20),
    installedRuntimes: dedupeStrings(record.installedRuntimes || [], 30),
    missingRuntimes: dedupeStrings(record.missingRuntimes || [], 30),
    artifacts: (record.artifacts || []).slice(-40).map((a) => ({
      ...a,
      summary: String(a.summary || '').slice(0, 1000),
      findings: dedupeStrings(a.findings || [], 25),
      filesChanged: dedupeStrings(a.filesChanged || [], 60),
      verification: dedupeStrings(a.verification || [], 30),
    })),
    updatedAt: new Date().toISOString(),
  };
  await writeJsonAtomic(path.join(dir, `${safeMissionId}.json`), next);
  await writeJsonAtomic(path.join(dir, 'latest.json'), {
    missionId: safeMissionId,
    status: next.status,
    updatedAt: next.updatedAt,
  });
  return next;
}

export async function readCollaborativeMission(
  uid: string,
  projectId: string,
  missionId: string
): Promise<CollaborativeMissionRecord | null> {
  const safeMissionId = sanitizeIdentifier(missionId, 'missionId');
  const filePath = path.join(resolveMissionsDir(uid, projectId), `${safeMissionId}.json`);
  if (!fsSync.existsSync(filePath)) return null;
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw) as CollaborativeMissionRecord;
  } catch {
    return null;
  }
}

export async function listCollaborativeMissions(
  uid: string,
  projectId: string,
  limit = 15
): Promise<CollaborativeMissionRecord[]> {
  const dir = resolveMissionsDir(uid, projectId);
  let entries: string[] = [];
  try {
    entries = await fs.readdir(dir);
  } catch {
    return [];
  }
  const records: CollaborativeMissionRecord[] = [];
  for (const name of entries) {
    if (!name.endsWith('.json') || name === 'latest.json' || name.includes('.tmp')) continue;
    try {
      const raw = await fs.readFile(path.join(dir, name), 'utf8');
      const parsed = JSON.parse(raw) as CollaborativeMissionRecord;
      if (parsed && typeof parsed.missionId === 'string') {
        records.push(parsed);
      }
    } catch {
      // Skip corrupted snapshot
    }
  }
  return records
    .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
    .slice(0, Math.max(1, limit));
}

export async function clearCollaborativeMissions(uid: string, projectId: string): Promise<void> {
  const dir = resolveMissionsDir(uid, projectId);
  if (fsSync.existsSync(dir)) {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

