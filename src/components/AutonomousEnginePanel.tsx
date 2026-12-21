import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Archive,
  CheckCircle2,
  Cpu,
  ExternalLink,
  FileCode2,
  Hammer,
  Loader2,
  Play,
  RefreshCw,
  ScrollText,
  SearchCheck,
  ShieldCheck,
  Terminal,
  TestTube2,
  Wrench,
  XCircle,
} from 'lucide-react';
import type {
  PreferredAiEngine,
  Project,
  ProjectFile,
} from '../types.ts';
import { getAuthHeaders } from '../lib/firebase.ts';

interface AutonomousCommandRecord {
  command: string;
  success: boolean;
  exitCode: number | null;
  durationMs: number;
  output: string;
  error?: string;
}

interface AutonomousReport {
  status: 'completed' | 'failed' | 'needs_attention';
  objective: string;
  summary: string;
  engineUsed: string;
  runnerMode: 'external-http' | 'isolated-child-process';
  inspectedFiles: string[];
  modifiedFiles: string[];
  modifiedFilePayloads: Array<{ path: string; language: string; content: string }>;
  commandsExecuted: AutonomousCommandRecord[];
  testResults: Array<{ tool: string; success: boolean; detail: string }>;
  errorsEncountered: string[];
  correctionsApplied: string[];
  buildResult: { ran: boolean; success: boolean; detail: string };
  verificationPassed: boolean;
  verificationDetail: string;
  deployedUrl?: string;
  limitations: string[];
  steps: Array<{ action: string; success: boolean; output: string; durationMs?: number }>;
}

interface LiveTimelineItem {
  id: string;
  kind: 'stage' | 'tool_start' | 'tool_result' | 'file' | 'error' | 'correction';
  label: string;
  detail: string;
  success?: boolean;
  durationMs?: number;
}

interface RunnerStatus {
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
}

interface RunnerLogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'success' | 'warn' | 'error';
  source: string;
  message: string;
  exitCode?: number | null;
  durationMs?: number;
}

interface AutonomousEnginePanelProps {
  project: Project;
  files: ProjectFile[];
  preferredEngine: PreferredAiEngine;
  onChangeEngine?: (engine: PreferredAiEngine) => void;
  onSyncModifiedFiles: (
    modified: Array<{ path: string; language: string; content: string }>
  ) => Promise<void>;
  onRecordOperation: (op: {
    kind: 'build' | 'test' | 'deploy' | 'terminal' | 'snapshot';
    status: 'success' | 'error' | 'blocked';
    summary: string;
    logs: string;
  }) => Promise<void>;
}

const STAGES = [
  { id: 'inspection', label: 'Inspection', icon: SearchCheck },
  { id: 'analysis', label: 'Analyse', icon: Activity },
  { id: 'files', label: 'Fichiers', icon: FileCode2 },
  { id: 'commands', label: 'Commandes', icon: Terminal },
  { id: 'tests', label: 'Tests & Qualité', icon: TestTube2 },
  { id: 'errors', label: 'Erreurs', icon: AlertCircle },
  { id: 'corrections', label: 'Corrections', icon: Wrench },
  { id: 'build', label: 'Compilation', icon: Hammer },
  { id: 'deployment', label: 'Déploiement', icon: ExternalLink },
  { id: 'verification', label: 'Vérification', icon: ShieldCheck },
];

export function AutonomousEnginePanel({
  project,
  files,
  preferredEngine,
  onChangeEngine,
  onSyncModifiedFiles,
  onRecordOperation,
}: AutonomousEnginePanelProps) {
  const [objective, setObjective] = useState('');
  const [running, setRunning] = useState(false);
  const [seenStages, setSeenStages] = useState<string[]>([]);
  const [activeStage, setActiveStage] = useState<string>('');
  const [timeline, setTimeline] = useState<LiveTimelineItem[]>([]);
  const [report, setReport] = useState<AutonomousReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [runnerStatus, setRunnerStatus] = useState<RunnerStatus | null>(null);
  const [runnerLogs, setRunnerLogs] = useState<RunnerLogEntry[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [backupsCount, setBackupsCount] = useState<number>(0);

  const timelineEndRef = useRef<HTMLDivElement | null>(null);

  const refreshRunnerInfo = useCallback(async () => {
    setLoadingLogs(true);
    try {
      const headers = await getAuthHeaders();
      const [statusResp, logsResp, bakResp] = await Promise.all([
        fetch('/api/runner/status', { headers }),
        fetch(`/api/agent/autonomous/logs/${encodeURIComponent(project.id)}`, { headers }),
        fetch(`/api/agent/autonomous/backups/${encodeURIComponent(project.id)}`, { headers }),
      ]);
      if (statusResp.ok) setRunnerStatus(await statusResp.json());
      if (logsResp.ok) {
        const data = await logsResp.json();
        setRunnerLogs(Array.isArray(data.logs) ? data.logs : []);
      }
      if (bakResp.ok) {
        const data = await bakResp.json();
        setBackupsCount(Array.isArray(data.backups) ? data.backups.length : 0);
      }
    } catch {
      // Ignore transient network hiccups
    } finally {
      setLoadingLogs(false);
    }
  }, [project.id]);

  useEffect(() => {
    refreshRunnerInfo();
  }, [refreshRunnerInfo]);

  useEffect(() => {
    timelineEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [timeline.length]);

  const pushTimeline = (item: Omit<LiveTimelineItem, 'id'>) => {
    setTimeline((prev) => [
      ...prev,
      { id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, ...item },
    ]);
  };

  const handleRun = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const requestText = objective.trim();
    if (!requestText || running) return;

    setRunning(true);
    setError(null);
    setReport(null);
    setSeenStages([]);
    setActiveStage('inspection');
    setTimeline([]);

    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/agent/autonomous/stream', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          projectId: project.id,
          projectSlug: project.slug,
          deployedUrl: project.webUrl,
          userRequest: requestText,
          preferredEngine,
          files: files.map((f) => ({ path: f.path, language: f.language, content: f.content })),
        }),
      });

      if (!resp.ok || !resp.body) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error(errData.error || `Erreur serveur (HTTP ${resp.status}).`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let finalReport: AutonomousReport | null = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() || '';

        for (const raw of events) {
          const line = raw.split('\n').find((l) => l.startsWith('data: '));
          if (!line) continue;
          let evt: Record<string, unknown>;
          try {
            evt = JSON.parse(line.slice(6));
          } catch {
            continue;
          }

          if (evt.type === 'stage' && typeof evt.stage === 'string') {
            const st = evt.stage;
            setActiveStage(st);
            setSeenStages((prev) => (prev.includes(st) ? prev : [...prev, st]));
            pushTimeline({
              kind: 'stage',
              label: st,
              detail: String(evt.detail || ''),
            });
          } else if (evt.type === 'tool_start') {
            pushTimeline({
              kind: 'tool_start',
              label: String(evt.tool || 'outil'),
              detail: JSON.stringify(evt.args || {}),
            });
          } else if (evt.type === 'tool_result') {
            pushTimeline({
              kind: 'tool_result',
              label: String(evt.tool || 'outil'),
              detail: String(evt.output || '').slice(0, 500),
              success: Boolean(evt.success),
              durationMs: typeof evt.durationMs === 'number' ? evt.durationMs : undefined,
            });
          } else if (evt.type === 'file_modified') {
            pushTimeline({
              kind: 'file',
              label: `Fichier modifié : ${String(evt.path || '')}`,
              detail: `${String(evt.bytes || 0)} octets écrits dans le workspace isolé`,
              success: true,
            });
          } else if (evt.type === 'error_detected') {
            pushTimeline({
              kind: 'error',
              label: `Erreur détectée (${String(evt.source || 'runner')})`,
              detail: String(evt.message || ''),
              success: false,
            });
          } else if (evt.type === 'correction_applied') {
            pushTimeline({
              kind: 'correction',
              label: `Correction appliquée : ${String(evt.filePath || '')}`,
              detail: String(evt.detail || ''),
              success: true,
            });
          } else if (evt.type === 'final_report' && evt.report) {
            finalReport = evt.report as AutonomousReport;
            setReport(finalReport);
          } else if (evt.type === 'error') {
            throw new Error(String(evt.error || 'Erreur exécution autonome.'));
          }
        }
      }

      if (finalReport) {
        if (finalReport.modifiedFilePayloads.length > 0) {
          await onSyncModifiedFiles(finalReport.modifiedFilePayloads);
        }
        await onRecordOperation({
          kind: 'terminal',
          status:
            finalReport.status === 'completed'
              ? 'success'
              : finalReport.status === 'failed'
                ? 'error'
                : 'blocked',
          summary: `Agent autonome : ${requestText.slice(0, 70)}`,
          logs: `Statut: ${finalReport.status}\nModifiés: ${finalReport.modifiedFiles.join(', ') || 'Aucun'}\nCommandes: ${finalReport.commandsExecuted.length}\nVérification: ${finalReport.verificationDetail}`,
        }).catch(() => {});
      }

      await refreshRunnerInfo();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de l’exécution autonome.');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-white">
            Moteur d’Exécution Autonome
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Exécution réelle dans un Runner isolé sur « {project.name} » : inspection, modification, tests, auto-correction et rapport vérifié.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {runnerStatus && (
            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#101626] border border-slate-700 text-[11px] text-slate-200">
              <Cpu className="w-3.5 h-3.5 text-emerald-400" />
              <span>
                {runnerStatus.mode === 'external-http'
                  ? 'Runner distant isolé'
                  : 'Runner isolé (processus séparé)'}
              </span>
              <span className="text-slate-500">·</span>
              <span className="font-mono text-indigo-300">{runnerStatus.limits.maxHeapMb} Mo</span>
            </div>
          )}
          <button
            type="button"
            onClick={refreshRunnerInfo}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#121827] hover:bg-slate-800 border border-slate-700 text-slate-200 rounded-lg"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-indigo-400 ${loadingLogs ? 'animate-spin' : ''}`} />
            <span>Actualiser</span>
          </button>
        </div>
      </div>

      {/* Task Composer */}
      <form
        onSubmit={handleRun}
        className="p-4 sm:p-5 rounded-xl bg-[#101626] border border-slate-800/90 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="autonomous-objective" className="text-xs font-semibold text-white">
            Objectif à exécuter sur le projet
          </label>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
              <Archive className="w-3 h-3 text-emerald-400" />
              <span>{backupsCount} sauvegarde(s)</span>
            </span>
            <select
              value={preferredEngine}
              onChange={(e) => onChangeEngine?.(e.target.value as PreferredAiEngine)}
              className="px-2.5 py-1 text-[11px] bg-[#0B0F19] border border-slate-800 rounded-md text-emerald-300"
            >
              <option value="auto">ASSANE Auto (Dual 429)</option>
              <option value="zai">ASSANE Flash</option>
              <option value="gemini">ASSANE Core</option>
            </select>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <textarea
            id="autonomous-objective"
            rows={2}
            value={objective}
            onChange={(e) => setObjective(e.target.value)}
            placeholder="Ex : Inspecte le projet, vérifie les erreurs TypeScript, lance les tests, corrige toute erreur trouvée puis fais un build vérifié."
            className="flex-1 resize-none px-3.5 py-2.5 text-sm bg-[#0B0F19] border border-slate-800 rounded-xl text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
          />
          <button
            type="submit"
            disabled={running || !objective.trim()}
            className="sm:self-end inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white rounded-xl shrink-0"
          >
            {running ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Exécution...</span>
              </>
            ) : (
              <>
                <Play className="w-4 h-4" />
                <span>Lancer l’agent</span>
              </>
            )}
          </button>
        </div>

        {error && (
          <div className="p-2.5 rounded-lg bg-rose-950/50 border border-rose-700/70 text-xs text-rose-200">
            {error}
          </div>
        )}
      </form>

      {/* Real Stage Tracker (strictly driven by real SSE events — zero fake animation) */}
      <div className="grid grid-cols-2 sm:grid-cols-5 lg:grid-cols-10 gap-2">
        {STAGES.map((st) => {
          const Icon = st.icon;
          const reached = seenStages.includes(st.id);
          const isCurrent = running && activeStage === st.id;
          return (
            <div
              key={st.id}
              className={`px-2 py-2 rounded-lg border text-center space-y-1 transition-colors ${
                isCurrent
                  ? 'bg-indigo-600/20 border-indigo-500 text-indigo-200'
                  : reached
                    ? 'bg-emerald-950/35 border-emerald-700/60 text-emerald-300'
                    : 'bg-[#0E1422] border-slate-800/80 text-slate-500'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 mx-auto ${isCurrent ? 'animate-pulse' : ''}`} />
              <div className="text-[10px] font-medium leading-tight truncate">{st.label}</div>
            </div>
          );
        })}
      </div>

      {/* Live Execution Stream + Runner Logs */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-7 rounded-xl bg-[#101626] border border-slate-800/90 overflow-hidden flex flex-col max-h-[420px]">
          <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-2 text-xs font-semibold text-white">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-indigo-400" />
              <span>Flux d’exécution réel ({timeline.length})</span>
            </div>
            {running && <span className="text-[11px] text-indigo-300">Actif</span>}
          </div>

          <div className="flex-1 overflow-y-auto p-3.5 space-y-2 text-xs">
            {timeline.length === 0 ? (
              <div className="py-10 text-center text-slate-400">
                Lancez une tâche ci-dessus pour observer les appels d’outils, sorties réelles, codes de sortie et corrections en direct.
              </div>
            ) : (
              timeline.map((item) => (
                <div
                  key={item.id}
                  className={`p-2.5 rounded-lg border space-y-1 ${
                    item.kind === 'error' || item.success === false
                      ? 'bg-rose-950/30 border-rose-800/60 text-rose-200'
                      : item.kind === 'file' || item.kind === 'correction' || item.success === true
                        ? 'bg-emerald-950/25 border-emerald-800/50 text-emerald-200'
                        : 'bg-[#0B0F19] border-slate-800 text-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-[11px]">{item.label}</span>
                    {item.durationMs !== undefined && (
                      <span className="text-[10px] font-mono text-slate-400">{item.durationMs} ms</span>
                    )}
                  </div>
                  {item.detail && (
                    <pre className="whitespace-pre-wrap break-words font-mono text-[10px] opacity-90 max-h-24 overflow-y-auto">
                      {item.detail}
                    </pre>
                  )}
                </div>
              ))
            )}
            <div ref={timelineEndRef} />
          </div>
        </div>

        <div className="xl:col-span-5 rounded-xl bg-[#101626] border border-slate-800/90 overflow-hidden flex flex-col max-h-[420px]">
          <div className="px-4 py-3 border-b border-slate-800 flex items-center gap-2 text-xs font-semibold text-white">
            <ScrollText className="w-4 h-4 text-emerald-400" />
            <span>Journaux Runner isolé ({runnerLogs.length})</span>
          </div>
          <div className="flex-1 overflow-y-auto divide-y divide-slate-800/60">
            {runnerLogs.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">
                Aucun journal Runner pour ce projet.
              </div>
            ) : (
              runnerLogs.slice(0, 40).map((log) => (
                <div key={log.id} className="px-3.5 py-2.5 space-y-0.5 text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`font-mono font-semibold ${
                        log.level === 'success'
                          ? 'text-emerald-400'
                          : log.level === 'error'
                            ? 'text-rose-400'
                            : log.level === 'warn'
                              ? 'text-amber-400'
                              : 'text-sky-400'
                      }`}
                    >
                      {log.source}
                    </span>
                    <span className="text-[10px] text-slate-500">
                      {log.exitCode !== undefined && log.exitCode !== null ? `code ${log.exitCode} · ` : ''}
                      {log.durationMs !== undefined ? `${log.durationMs} ms` : ''}
                    </span>
                  </div>
                  <p className="text-slate-300 font-mono text-[10px] break-words line-clamp-3">
                    {log.message}
                  </p>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Final Verified Report (Section H) */}
      {report && (
        <section className="p-5 rounded-xl bg-[#101626] border border-indigo-500/40 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2.5">
              {report.status === 'completed' ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-400" />
              ) : report.status === 'failed' ? (
                <XCircle className="w-5 h-5 text-rose-400" />
              ) : (
                <AlertCircle className="w-5 h-5 text-amber-400" />
              )}
              <div>
                <h2 className="text-sm font-bold text-white">Rapport final d’exécution</h2>
                <p className="text-[11px] text-slate-400">
                  Moteur : {report.engineUsed} · Runner : {report.runnerMode}
                </p>
              </div>
            </div>
            <span
              className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                report.status === 'completed'
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                  : report.status === 'failed'
                    ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                    : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
              }`}
            >
              {report.status === 'completed'
                ? 'Vérifié & Terminé'
                : report.status === 'failed'
                  ? 'Échec'
                  : 'Attention requise'}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="p-3 rounded-lg bg-[#0B0F19] border border-slate-800 space-y-1">
              <div className="font-semibold text-slate-300">Objectif demandé</div>
              <p className="text-slate-200">{report.objective}</p>
            </div>
            <div className="p-3 rounded-lg bg-[#0B0F19] border border-slate-800 space-y-1">
              <div className="font-semibold text-slate-300">Vérification finale</div>
              <p className={report.verificationPassed ? 'text-emerald-300' : 'text-amber-300'}>
                {report.verificationDetail}
              </p>
              {report.deployedUrl && (
                <a
                  href={report.deployedUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-indigo-300 hover:text-indigo-200"
                >
                  <span>{report.deployedUrl}</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-[#0B0F19] border border-slate-800">
              <div className="text-slate-400">Fichiers inspectés</div>
              <div className="text-lg font-bold text-white mt-0.5 tabular-nums">
                {report.inspectedFiles.length}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[#0B0F19] border border-slate-800">
              <div className="text-slate-400">Fichiers modifiés</div>
              <div className="text-lg font-bold text-indigo-300 mt-0.5 tabular-nums">
                {report.modifiedFiles.length}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[#0B0F19] border border-slate-800">
              <div className="text-slate-400">Commandes exécutées</div>
              <div className="text-lg font-bold text-white mt-0.5 tabular-nums">
                {report.commandsExecuted.length}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-[#0B0F19] border border-slate-800">
              <div className="text-slate-400">Erreurs / Corrections</div>
              <div className="text-lg font-bold text-white mt-0.5 tabular-nums">
                {report.errorsEncountered.length} / {report.correctionsApplied.length}
              </div>
            </div>
          </div>

          {report.summary && (
            <div className="p-3 rounded-lg bg-[#0B0F19] border border-slate-800 text-xs text-slate-200 whitespace-pre-wrap leading-relaxed">
              {report.summary}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-[11px]">
            <div className="space-y-1">
              <div className="font-semibold text-slate-300">Tests &amp; Compilation</div>
              <div className="p-2.5 rounded-lg bg-[#0B0F19] border border-slate-800 space-y-1">
                {report.testResults.length === 0 ? (
                  <span className="text-slate-500">Aucun test enregistré.</span>
                ) : (
                  report.testResults.map((t, idx) => (
                    <div key={idx} className={t.success ? 'text-emerald-300' : 'text-rose-300'}>
                      {t.success ? '✓' : '✗'} {t.tool}
                    </div>
                  ))
                )}
                <div className="pt-1 border-t border-slate-800 text-slate-300">
                  Build : {report.buildResult.ran ? (report.buildResult.success ? 'Réussi' : 'Échoué') : 'Non exécuté'}
                </div>
              </div>
            </div>

            <div className="space-y-1">
              <div className="font-semibold text-slate-300">Fichiers modifiés &amp; Limitations</div>
              <div className="p-2.5 rounded-lg bg-[#0B0F19] border border-slate-800 space-y-1 font-mono">
                {report.modifiedFiles.length === 0 ? (
                  <div className="text-slate-500">Aucun fichier modifié.</div>
                ) : (
                  report.modifiedFiles.map((f) => (
                    <div key={f} className="text-indigo-300 truncate">{f}</div>
                  ))
                )}
                {report.limitations.length > 0 && (
                  <div className="pt-1 border-t border-slate-800 text-amber-300 font-sans">
                    {report.limitations.join(' · ')}
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
