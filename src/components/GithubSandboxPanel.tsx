import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileCode2,
  GitBranch,
  Loader2,
  Play,
  RefreshCw,
  ScrollText,
  Settings2,
  ShieldCheck,
  Smartphone,
  Terminal,
  Wrench,
  Globe,
  XCircle,
  Sparkles,
} from 'lucide-react';
import type { PreferredAiEngine, Project, ProjectFile } from '../types.ts';
import { getAuthHeaders } from '../lib/firebase.ts';

type SandboxTarget = 'web' | 'android';
type SandboxLoopMode = 'generate' | 'existing';
type PipelineStageKey =
  | 'generating'
  | 'pushing'
  | 'running'
  | 'inspecting'
  | 'repairing'
  | 'success';

interface GithubSandboxStatus {
  tokenConfigured: boolean;
  geminiConfigured: boolean;
  zaiConfigured: boolean;
  owner: string;
  repo: string;
  branchPrefix: string;
  ready: boolean;
  message: string;
}

interface GithubArtifactInfo {
  id: number;
  name: string;
  sizeInBytes: number;
  expired: boolean;
  createdAt: string;
  htmlUrl: string;
  isApk: boolean;
}

interface SandboxLoopResult {
  status: 'success' | 'failed';
  branch: string;
  target: SandboxTarget | 'auto';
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

interface SandboxLoopEvent {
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
  stage?: PipelineStageKey | 'failed';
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

interface GithubSandboxPanelProps {
  project: Project;
  files: ProjectFile[];
  preferredEngine: PreferredAiEngine;
  onChangeEngine: (engine: PreferredAiEngine) => void | Promise<void>;
  onSyncModifiedFiles: (
    modified: Array<{ path: string; language: string; content: string }>
  ) => Promise<void>;
  onRecordOperation: (op: {
    kind: 'build' | 'test' | 'deploy' | 'apk' | 'terminal' | 'snapshot';
    status: 'running' | 'success' | 'error' | 'blocked';
    summary: string;
    logs: string;
  }) => Promise<void>;
}

const PIPELINE_STEPS: Array<{
  key: PipelineStageKey;
  label: string;
  icon: typeof Sparkles;
}> = [
  { key: 'generating', label: 'Génération des fichiers', icon: FileCode2 },
  { key: 'pushing', label: 'Envoi sur GitHub', icon: GitBranch },
  { key: 'running', label: 'Exécution & Tests Sandbox', icon: Terminal },
  { key: 'inspecting', label: 'Inspection des logs', icon: ScrollText },
  { key: 'repairing', label: 'Auto-réparation', icon: Wrench },
  { key: 'success', label: 'Succès & Artefacts', icon: CheckCircle2 },
];

const STORAGE_KEY_REPO = 'assane_github_sandbox_repo_prefs';

function formatBytes(bytes: number): string {
  if (!bytes) return '0 o';
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} Mo`;
}

export function GithubSandboxPanel({
  project,
  files,
  preferredEngine,
  onChangeEngine,
  onSyncModifiedFiles,
  onRecordOperation,
}: GithubSandboxPanelProps) {
  const [owner, setOwner] = useState('');
  const [repo, setRepo] = useState('');
  const [branchPrefix, setBranchPrefix] = useState('assane-sandbox');
  const [target, setTarget] = useState<SandboxTarget>('web');
  const [mode, setMode] = useState<SandboxLoopMode>(
    files.length > 0 ? 'existing' : 'generate'
  );
  const [prompt, setPrompt] = useState('');
  const [maxAttempts, setMaxAttempts] = useState(5);

  const [status, setStatus] = useState<GithubSandboxStatus | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verifyMessage, setVerifyMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [showConfig, setShowConfig] = useState(true);

  const [isRunning, setIsRunning] = useState(false);
  const [activeStage, setActiveStage] = useState<PipelineStageKey | 'failed' | null>(null);
  const [completedStages, setCompletedStages] = useState<Set<PipelineStageKey>>(new Set());
  const [attempt, setAttempt] = useState(0);
  const [activeBranch, setActiveBranch] = useState('');
  const [activeRunUrl, setActiveRunUrl] = useState('');
  const [activeCommitUrl, setActiveCommitUrl] = useState('');
  const [events, setEvents] = useState<SandboxLoopEvent[]>([]);
  const [lastStderr, setLastStderr] = useState('');
  const [artifacts, setArtifacts] = useState<GithubArtifactInfo[]>([]);
  const [finalResult, setFinalResult] = useState<SandboxLoopResult | null>(null);
  const [errorBanner, setErrorBanner] = useState('');
  const [downloadingArtifactId, setDownloadingArtifactId] = useState<number | null>(null);

  const logEndRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Restore non-secret repo coordinates from localStorage (never stores tokens/keys)
  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_REPO);
      if (saved) {
        const parsed = JSON.parse(saved) as {
          owner?: string;
          repo?: string;
          branchPrefix?: string;
        };
        if (parsed.owner) setOwner(parsed.owner);
        if (parsed.repo) setRepo(parsed.repo);
        if (parsed.branchPrefix) setBranchPrefix(parsed.branchPrefix);
      }
    } catch {
      // Ignore storage parse error
    }
  }, []);

  const persistRepoPrefs = useCallback(
    (nextOwner: string, nextRepo: string, nextPrefix: string) => {
      try {
        localStorage.setItem(
          STORAGE_KEY_REPO,
          JSON.stringify({
            owner: nextOwner.trim(),
            repo: nextRepo.trim(),
            branchPrefix: nextPrefix.trim() || 'assane-sandbox',
          })
        );
      } catch {
        // Ignore storage errors
      }
    },
    []
  );

  const loadStatus = useCallback(
    async (ownerVal?: string, repoVal?: string, prefixVal?: string) => {
      try {
        const headers = await getAuthHeaders();
        const params = new URLSearchParams();
        const o = (ownerVal ?? owner).trim();
        const r = (repoVal ?? repo).trim();
        const p = (prefixVal ?? branchPrefix).trim();
        if (o) params.set('owner', o);
        if (r) params.set('repo', r);
        if (p) params.set('branchPrefix', p);

        const res = await fetch(`/api/sandbox/status?${params.toString()}`, { headers });
        if (!res.ok) return;
        const data = (await res.json()) as GithubSandboxStatus;
        setStatus(data);
        if (!o && data.owner) setOwner(data.owner);
        if (!r && data.repo) setRepo(data.repo);
      } catch {
        // Silent retry available via button
      }
    },
    [owner, repo, branchPrefix]
  );

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [events]);

  const handleVerifyRepo = async () => {
    setVerifying(true);
    setVerifyMessage(null);
    setErrorBanner('');
    persistRepoPrefs(owner, repo, branchPrefix);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/sandbox/verify', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          owner: owner.trim(),
          repo: repo.trim(),
          branchPrefix: branchPrefix.trim() || 'assane-sandbox',
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        fullName?: string;
        defaultBranch?: string;
        permissions?: { push?: boolean };
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setVerifyMessage({
          ok: false,
          text: data.error || 'Impossible de vérifier le dépôt GitHub.',
        });
      } else {
        setVerifyMessage({
          ok: true,
          text: `Connecté à ${data.fullName} (branche ${data.defaultBranch}${
            data.permissions?.push ? ', écriture autorisée' : ', lecture seule'
          }).`,
        });
        await loadStatus(owner, repo, branchPrefix);
      }
    } catch (err) {
      setVerifyMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Erreur réseau lors de la vérification.',
      });
    } finally {
      setVerifying(false);
    }
  };

  const handleEvent = useCallback((ev: SandboxLoopEvent) => {
    setEvents((prev) => [...prev.slice(-140), ev]);

    if (typeof ev.attempt === 'number') setAttempt(ev.attempt);
    if (ev.branch) setActiveBranch(ev.branch);
    if (ev.runUrl) setActiveRunUrl(ev.runUrl);
    if (ev.commitUrl) setActiveCommitUrl(ev.commitUrl);
    if (ev.stderr) setLastStderr(ev.stderr);
    if (ev.artifacts) setArtifacts(ev.artifacts);

    if (ev.type === 'stage' && ev.stage) {
      const stageOrder: PipelineStageKey[] = [
        'generating',
        'pushing',
        'running',
        'inspecting',
        'repairing',
        'success',
      ];
      const idx = stageOrder.indexOf(ev.stage as PipelineStageKey);
      if (idx > 0) {
        setCompletedStages((prev) => {
          const next = new Set(prev);
          for (let i = 0; i < idx; i += 1) {
            next.add(stageOrder[i]);
          }
          return next;
        });
      }
      setActiveStage(ev.stage);
    }

    if (ev.type === 'completed' && ev.result) {
      setFinalResult(ev.result);
      setArtifacts(ev.result.artifacts || []);
      if (ev.result.status === 'success') {
        setActiveStage('success');
        setCompletedStages(
          new Set(['generating', 'pushing', 'running', 'inspecting', 'repairing', 'success'])
        );
      } else {
        setActiveStage('failed');
      }
    }

    if (ev.type === 'error') {
      setActiveStage('failed');
      setErrorBanner(ev.message || 'Erreur lors de la boucle GitHub Sandbox.');
    }
  }, []);

  const handleStartLoop = async () => {
    if (isRunning) return;
    if (mode === 'generate' && !prompt.trim()) {
      setErrorBanner('Décrivez le projet Web ou Android à générer.');
      return;
    }
    if (!owner.trim() || !repo.trim()) {
      setErrorBanner('Renseignez GITHUB_OWNER et GITHUB_REPO dans la configuration ci-dessous.');
      setShowConfig(true);
      return;
    }

    persistRepoPrefs(owner, repo, branchPrefix);
    setErrorBanner('');
    setEvents([]);
    setLastStderr('');
    setArtifacts([]);
    setFinalResult(null);
    setActiveBranch('');
    setActiveRunUrl('');
    setActiveCommitUrl('');
    setAttempt(1);
    setActiveStage('generating');
    setCompletedStages(new Set());
    setIsRunning(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const headers = await getAuthHeaders();
      const response = await fetch('/api/sandbox/run/stream', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          projectId: project.id,
          projectName: project.name,
          appName: project.name,
          packageId: project.packageId || 'com.assaneai.app',
          prompt: prompt.trim(),
          mode,
          target,
          preferredEngine,
          existingFiles: files.map((f) => ({
            path: f.path,
            language: f.language,
            content: f.content,
          })),
          githubOwner: owner.trim(),
          githubRepo: repo.trim(),
          branchPrefix: branchPrefix.trim() || 'assane-sandbox',
          maxAttempts,
        }),
      });

      if (!response.ok || !response.body) {
        const errBody = await response.json().catch(() => ({}));
        throw new Error(
          (errBody as { error?: string }).error || `HTTP ${response.status} sur /api/sandbox/run/stream`
        );
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let loopResult: SandboxLoopResult | null = null;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() || '';
        for (const chunk of parts) {
          const line = chunk.trim();
          if (!line.startsWith('data:')) continue;
          try {
            const payload = JSON.parse(line.slice(5).trim()) as SandboxLoopEvent;
            handleEvent(payload);
            if (payload.type === 'completed' && payload.result) {
              loopResult = payload.result;
            }
          } catch {
            // Skip malformed heartbeat chunk
          }
        }
      }

      if (loopResult) {
        if (loopResult.files.length > 0) {
          await onSyncModifiedFiles(loopResult.files);
        }
        await onRecordOperation({
          kind: target === 'android' ? 'apk' : 'build',
          status: loopResult.status === 'success' ? 'success' : 'error',
          summary: `GitHub Sandbox (${target.toUpperCase()}) : ${loopResult.summary}`,
          logs: [
            `Branche : ${loopResult.branch}`,
            `Commit : ${loopResult.commitSha}`,
            `Run : ${loopResult.runUrl || '—'}`,
            `Tentatives : ${loopResult.attemptsUsed}/${loopResult.maxAttempts}`,
            loopResult.lastStderr ? `\nSTDERR :\n${loopResult.lastStderr}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
        });
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setActiveStage('failed');
        setErrorBanner(
          err instanceof Error ? err.message : 'Erreur lors de la boucle GitHub Actions.'
        );
      }
    } finally {
      setIsRunning(false);
      abortRef.current = null;
    }
  };

  const handleStopLoop = () => {
    abortRef.current?.abort();
    setIsRunning(false);
  };

  const handleDownloadArtifact = async (artifact: GithubArtifactInfo) => {
    const targetOwner = owner.trim() || status?.owner || '';
    const targetRepo = repo.trim() || status?.repo || '';
    if (!targetOwner || !targetRepo) return;
    setDownloadingArtifactId(artifact.id);
    setErrorBanner('');
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/sandbox/artifacts/${encodeURIComponent(targetOwner)}/${encodeURIComponent(
          targetRepo
        )}/${artifact.id}/download`,
        { headers }
      );
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${artifact.name}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Échec du téléchargement de l’artefact.'
      );
    } finally {
      setDownloadingArtifactId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="rounded-xl border border-slate-800/80 bg-[#0E1422] p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-600/20 text-indigo-400">
                <GitBranch className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-white">
                  GitHub Actions Sandbox (Boucle Autonome)
                </h2>
                <p className="text-xs text-slate-400">
                  Exécution cloud gratuite via Git Trees API → Ubuntu Runner → Inspection stderr → Auto-réparation (max {maxAttempts} essais)
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={preferredEngine}
              onChange={(e) => onChangeEngine(e.target.value as PreferredAiEngine)}
              disabled={isRunning}
              className="rounded-lg border border-slate-700/80 bg-[#121827] px-3 py-1.5 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
            >
              <option value="auto">Moteur : Auto (Secours)</option>
              <option value="gemini">Moteur : ASSANE Core</option>
              <option value="zai">Moteur : ASSANE Flash</option>
            </select>
            <button
              type="button"
              onClick={() => setShowConfig((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#121827] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              <Settings2 className="h-3.5 w-3.5" />
              Configuration sécurisée
            </button>
          </div>
        </div>

        {/* 6-Step Real-Time Pipeline */}
        <div className="mt-5 grid grid-cols-2 gap-2 md:grid-cols-3 lg:grid-cols-6">
          {PIPELINE_STEPS.map((step, index) => {
            const Icon = step.icon;
            const isActive = activeStage === step.key && isRunning;
            const isDone = completedStages.has(step.key);
            const isFailStep = activeStage === 'failed' && step.key === 'success';

            return (
              <div
                key={step.key}
                className={`rounded-lg border px-3 py-2.5 transition-colors ${
                  isFailStep
                    ? 'border-rose-500/50 bg-rose-500/10'
                    : isActive
                      ? 'border-indigo-500/70 bg-indigo-500/15'
                      : isDone
                        ? 'border-emerald-500/40 bg-emerald-500/10'
                        : 'border-slate-800 bg-[#101626]'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-medium text-slate-400">
                    {index + 1}.
                  </span>
                  {isActive ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400" />
                  ) : isFailStep ? (
                    <XCircle className="h-3.5 w-3.5 text-rose-400" />
                  ) : isDone ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Icon className="h-3.5 w-3.5 text-slate-500" />
                  )}
                </div>
                <p
                  className={`mt-1.5 text-[11px] font-medium leading-tight ${
                    isFailStep
                      ? 'text-rose-200'
                      : isActive
                        ? 'text-indigo-200'
                        : isDone
                          ? 'text-emerald-200'
                          : 'text-slate-400'
                  }`}
                >
                  {step.label}
                </p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Secure Configuration Drawer */}
      {showConfig && (
        <div className="rounded-xl border border-slate-800/80 bg-[#0E1422] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-800/70">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-white">
                Configuration sécurisée GitHub & Secrets serveur
              </h3>
            </div>
            <button
              type="button"
              onClick={() => void loadStatus()}
              className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-[#121827] px-2.5 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
            >
              <RefreshCw className="h-3 w-3" />
              Actualiser le statut
            </button>
          </div>

          <div className="mt-4 grid gap-4 md:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                GITHUB_OWNER
              </label>
              <input
                type="text"
                value={owner}
                onChange={(e) => setOwner(e.target.value)}
                placeholder="ex: assanegoudiaby"
                className="w-full rounded-lg border border-slate-700 bg-[#101626] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                GITHUB_REPO
              </label>
              <input
                type="text"
                value={repo}
                onChange={(e) => setRepo(e.target.value)}
                placeholder="ex: assane-sandbox-apps"
                className="w-full rounded-lg border border-slate-700 bg-[#101626] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Préfixe de branche sandbox
              </label>
              <input
                type="text"
                value={branchPrefix}
                onChange={(e) => setBranchPrefix(e.target.value)}
                placeholder="assane-sandbox"
                className="w-full rounded-lg border border-slate-700 bg-[#101626] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Read-only secret badges */}
          <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-slate-800 bg-[#101626] p-3">
            <span className="text-[11px] font-medium text-slate-400">
              Secrets serveur (lecture seule) :
            </span>
            {[
              { name: 'GITHUB_TOKEN', ok: Boolean(status?.tokenConfigured) },
              { name: 'GEMINI_API_KEY', ok: Boolean(status?.geminiConfigured) },
              { name: 'ZAI_API_KEY', ok: Boolean(status?.zaiConfigured) },
            ].map((item) => (
              <span
                key={item.name}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-mono ${
                  item.ok
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                    : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                }`}
              >
                {item.ok ? (
                  <CheckCircle2 className="h-3 w-3" />
                ) : (
                  <AlertCircle className="h-3 w-3" />
                )}
                {item.name}: {item.ok ? 'configuré' : 'manquant'}
              </span>
            ))}
          </div>
          <p className="mt-2 text-[11px] text-slate-400">
            Par sécurité, aucun jeton ni clé API n’est saisi ou stocké dans le navigateur. Définissez{' '}
            <code className="text-slate-200">GITHUB_TOKEN</code> (droits <code className="text-slate-200">repo</code> et <code className="text-slate-200">workflow</code>),{' '}
            <code className="text-slate-200">GEMINI_API_KEY</code> et <code className="text-slate-200">ZAI_API_KEY</code> uniquement dans les variables d’environnement du serveur (Settings → Secrets).
          </p>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void handleVerifyRepo()}
              disabled={verifying || !owner.trim() || !repo.trim()}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-800 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-50"
            >
              {verifying ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              )}
              Vérifier l’accès au dépôt
            </button>

            {verifyMessage && (
              <span
                className={`text-xs ${
                  verifyMessage.ok ? 'text-emerald-300' : 'text-rose-300'
                }`}
              >
                {verifyMessage.text}
              </span>
            )}
          </div>
        </div>
      )}

      {errorBanner && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{errorBanner}</span>
        </div>
      )}

      {/* Launcher + Live Inspector */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Launcher */}
        <div className="space-y-4 rounded-xl border border-slate-800/80 bg-[#0E1422] p-5 lg:col-span-5">
          <h3 className="text-sm font-semibold text-white">Lancer une exécution Sandbox</h3>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setTarget('web')}
              disabled={isRunning}
              className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition ${
                target === 'web'
                  ? 'border-indigo-500 bg-indigo-600/20 text-indigo-200'
                  : 'border-slate-800 bg-[#101626] text-slate-400 hover:text-slate-200'
              }`}
            >
              <Globe className="h-3.5 w-3.5" />
              Web (React / Vite)
            </button>
            <button
              type="button"
              onClick={() => setTarget('android')}
              disabled={isRunning}
              className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition ${
                target === 'android'
                  ? 'border-indigo-500 bg-indigo-600/20 text-indigo-200'
                  : 'border-slate-800 bg-[#101626] text-slate-400 hover:text-slate-200'
              }`}
            >
              <Smartphone className="h-3.5 w-3.5" />
              Android (APK)
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setMode('existing')}
              disabled={isRunning || files.length === 0}
              className={`rounded-lg border px-3 py-2 text-xs font-medium transition disabled:opacity-40 ${
                mode === 'existing'
                  ? 'border-slate-600 bg-slate-800 text-white'
                  : 'border-slate-800 bg-[#101626] text-slate-400'
              }`}
            >
              Projet actif ({files.length} fich.)
            </button>
            <button
              type="button"
              onClick={() => setMode('generate')}
              disabled={isRunning}
              className={`rounded-lg border px-3 py-2 text-xs font-medium transition ${
                mode === 'generate'
                  ? 'border-slate-600 bg-slate-800 text-white'
                  : 'border-slate-800 bg-[#101626] text-slate-400'
              }`}
            >
              Générer nouveau
            </button>
          </div>

          {mode === 'generate' && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Description du projet à créer et tester
              </label>
              <textarea
                rows={4}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                disabled={isRunning}
                placeholder={
                  target === 'android'
                    ? 'Ex : Application Android de gestion de tâches hors ligne avec écran d’accueil, filtres et statistiques.'
                    : 'Ex : Tableau de bord SaaS complet avec gestion de commandes, recherche, filtres et export CSV.'
                }
                className="w-full rounded-lg border border-slate-700 bg-[#101626] px-3 py-2.5 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          )}

          <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-[#101626] px-3 py-2">
            <span className="text-xs text-slate-300">Tentatives max d’auto-réparation</span>
            <select
              value={maxAttempts}
              onChange={(e) => setMaxAttempts(Number(e.target.value))}
              disabled={isRunning}
              className="rounded border border-slate-700 bg-[#121827] px-2 py-1 text-xs text-white"
            >
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n} essai{n > 1 ? 's' : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void handleStartLoop()}
              disabled={isRunning}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              {isRunning ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Boucle en cours ({attempt}/{maxAttempts})...
                </>
              ) : (
                <>
                  <Play className="h-4 w-4" />
                  Lancer le Sandbox GitHub Actions
                </>
              )}
            </button>

            {isRunning && (
              <button
                type="button"
                onClick={handleStopLoop}
                className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2.5 text-xs font-medium text-rose-200 hover:bg-rose-500/20"
              >
                Arrêter
              </button>
            )}
          </div>

          {/* Artifacts */}
          {artifacts.length > 0 && (
            <div className="space-y-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
              <p className="text-xs font-semibold text-emerald-300">
                Artefacts prêts au téléchargement
              </p>
              {artifacts.map((art) => (
                <div
                  key={art.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-slate-800 bg-[#101626] px-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-white">
                      {art.isApk ? '📱 ' : '🌐 '}
                      {art.name}
                    </p>
                    <p className="text-[10px] text-slate-400">
                      {formatBytes(art.sizeInBytes)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDownloadArtifact(art)}
                    disabled={downloadingArtifactId === art.id || art.expired}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-emerald-600 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    {downloadingArtifactId === art.id ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Download className="h-3 w-3" />
                    )}
                    Télécharger
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Quick Links */}
          {(activeBranch || activeCommitUrl || activeRunUrl) && (
            <div className="space-y-1.5 rounded-lg border border-slate-800 bg-[#101626] p-3 text-[11px]">
              {activeBranch && (
                <p className="truncate text-slate-300">
                  Branche : <span className="font-mono text-indigo-300">{activeBranch}</span>
                </p>
              )}
              <div className="flex flex-wrap gap-3 pt-1">
                {activeCommitUrl && (
                  <a
                    href={activeCommitUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-indigo-400 hover:text-indigo-300"
                  >
                    Voir le commit <ExternalLink className="h-3 w-3" />
                  </a>
                )}
                {activeRunUrl && (
                  <a
                    href={activeRunUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-300"
                  >
                    Voir le run GitHub Actions <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right: Live Terminal & Inspector */}
        <div className="flex flex-col rounded-xl border border-slate-800/80 bg-[#0E1422] lg:col-span-7">
          <div className="flex items-center justify-between border-b border-slate-800/80 px-4 py-3">
            <div className="flex items-center gap-2">
              <Terminal className="h-4 w-4 text-indigo-400" />
              <h3 className="text-sm font-semibold text-white">
                Terminal / Inspecteur en direct
              </h3>
            </div>
            {attempt > 0 && (
              <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] font-mono text-slate-300">
                Essai {attempt}/{maxAttempts}
              </span>
            )}
          </div>

          <div className="h-[320px] overflow-y-auto bg-[#080C15] p-4 font-mono text-[11px] leading-relaxed">
            {events.length === 0 ? (
              <p className="text-slate-500">
                En attente d’une exécution. Chaque commande, statut GitHub Actions, stderr et correctif IA apparaîtra ici en temps réel.
              </p>
            ) : (
              events.map((ev, idx) => (
                <div
                  key={`${ev.timestamp}-${idx}`}
                  className={`mb-1.5 ${
                    ev.type === 'error' || ev.type === 'stderr_extracted'
                      ? 'text-rose-300'
                      : ev.type === 'fix_applied'
                        ? 'text-amber-300'
                        : ev.type === 'artifacts' ||
                            (ev.type === 'completed' && ev.result?.status === 'success')
                          ? 'text-emerald-300'
                          : ev.type === 'push_done' || ev.type === 'stage'
                            ? 'text-indigo-300'
                            : 'text-slate-300'
                  }`}
                >
                  <span className="mr-2 text-slate-600">
                    {new Date(ev.timestamp).toLocaleTimeString('fr-FR')}
                  </span>
                  <span>{ev.message || ev.type}</span>
                </div>
              ))
            )}
            <div ref={logEndRef} />
          </div>

          {lastStderr && (
            <div className="border-t border-slate-800 bg-[#0B0F19] p-4">
              <p className="mb-1.5 text-xs font-semibold text-rose-300">
                Extrait stderr analysé par l’IA
              </p>
              <pre className="max-h-44 overflow-auto rounded-lg border border-rose-500/30 bg-[#070A12] p-3 font-mono text-[10px] text-rose-200 whitespace-pre-wrap">
                {lastStderr}
              </pre>
            </div>
          )}

          {finalResult && (
            <div
              className={`border-t px-4 py-3 text-xs ${
                finalResult.status === 'success'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
              }`}
            >
              <p className="font-semibold">{finalResult.summary}</p>
              {finalResult.fixesApplied.length > 0 && (
                <p className="mt-1 text-[11px] opacity-90">
                  Correctifs appliqués :{' '}
                  {finalResult.fixesApplied.map((f) => f.filePath).join(', ')}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
