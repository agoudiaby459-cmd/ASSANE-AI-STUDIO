import { useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Globe,
  Loader2,
  ShieldAlert,
  Users,
  XCircle,
} from 'lucide-react';

export type CollabTaskStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'blocked'
  | 'cancelled';

export interface CollabTaskView {
  id: string;
  role: string;
  label: string;
  description: string;
  readOnly: boolean;
  dependsOn: string[];
  status: CollabTaskStatus;
  summary?: string;
  error?: string;
  blockedBy?: string[];
  durationMs?: number;
  subEvents: string[];
}

export interface CollabReportView {
  runId: string;
  status: 'completed' | 'partial' | 'failed' | 'cancelled';
  summary: string;
  installedRuntimes: string[];
  missingRuntimes: string[];
  playwrightAvailable: boolean;
  executedChecks: string[];
  untestedOrBlocked: string[];
  deployConfirmationRequired: true;
  totalDurationMs: number;
  repairAttempts?: number;
  resumedFrom?: string;
}

export interface PlaywrightInspectView {
  ok: boolean;
  available: boolean;
  browserMode: string;
  url: string;
  finalUrl?: string;
  title?: string;
  viewport: { width: number; height: number };
  headings: string[];
  buttons: string[];
  links: Array<{ text: string; href: string }>;
  consoleErrors: string[];
  pageErrors: string[];
  failedRequests: Array<{ url: string; method: string; reason: string }>;
  httpErrors: Array<{ url: string; status: number; statusText: string }>;
  screenshotBase64?: string;
  durationMs: number;
  error?: string;
  limitations: string[];
}

export interface CollabMissionHistoryItem {
  missionId: string;
  userRequest: string;
  status: 'running' | 'completed' | 'partial' | 'failed' | 'cancelled';
  summary: string;
  totalDurationMs: number;
  source: 'firestore' | 'server' | 'both';
  updatedAtMs?: number;
}

const ROLE_LABELS: Record<string, string> = {
  master: 'Master Agent',
  inspector: 'Inspecteur',
  planner: 'Planificateur',
  architect: 'Architecte',
  developer: 'Développeur',
  frontend: 'Frontend',
  backend: 'Backend',
  database: 'Base de données',
  debugger: 'Débogueur',
  tester: 'Testeur QA',
  browser: 'Playwright',
  optimizer: 'Optimisation',
  security: 'Sécurité',
  reviewer: 'Réviseur',
  documentation: 'Documentation',
  deployment: 'Déploiement',
};

interface CollaborativeMissionPanelProps {
  tasks: CollabTaskView[];
  report: CollabReportView | null;
  installedRuntimes: string[];
  missingRuntimes: string[];
  playwrightAvailable: boolean | null;
  running: boolean;
  onStop?: () => void;
  onResume?: (missionId: string) => void;
  playwrightResult?: PlaywrightInspectView | null;
  onClearPlaywright?: () => void;
  history?: CollabMissionHistoryItem[];
  onSelectHistoryMission?: (missionId: string) => void;
  detectedStack?: string[];
  filesChanged?: string[];
}

function statusBadge(status: CollabTaskStatus) {
  switch (status) {
    case 'completed':
      return {
        icon: <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />,
        label: 'Terminé',
        cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      };
    case 'running':
      return {
        icon: <Loader2 className="w-3.5 h-3.5 text-indigo-600 animate-spin shrink-0" />,
        label: 'En cours',
        cls: 'bg-indigo-50 text-indigo-700 border-indigo-200',
      };
    case 'failed':
      return {
        icon: <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />,
        label: 'Échec',
        cls: 'bg-rose-50 text-rose-700 border-rose-200',
      };
    case 'blocked':
      return {
        icon: <Ban className="w-3.5 h-3.5 text-amber-600 shrink-0" />,
        label: 'Bloqué',
        cls: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    case 'cancelled':
      return {
        icon: <AlertTriangle className="w-3.5 h-3.5 text-slate-500 shrink-0" />,
        label: 'Annulé',
        cls: 'bg-slate-100 text-slate-600 border-slate-200',
      };
    default:
      return {
        icon: <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />,
        label: 'En attente',
        cls: 'bg-slate-50 text-slate-500 border-slate-200',
      };
  }
}

export function CollaborativeMissionPanel({
  tasks,
  report,
  installedRuntimes,
  missingRuntimes,
  playwrightAvailable,
  running,
  onStop,
  onResume,
  playwrightResult,
  onClearPlaywright,
  history = [],
  onSelectHistoryMission,
  detectedStack = [],
  filesChanged = [],
}: CollaborativeMissionPanelProps) {
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  const completedCount = tasks.filter((t) => t.status === 'completed').length;
  const progressPct = tasks.length > 0 ? Math.round((completedCount / tasks.length) * 100) : 0;

  if (tasks.length === 0 && !report && !playwrightResult && history.length === 0) return null;

  return (
    <div className="space-y-3">
      {(tasks.length > 0 || report) && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-xs">
          <div className="px-3.5 py-2.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Users className="w-4 h-4 text-indigo-600 shrink-0" />
              <span className="text-xs font-semibold text-slate-900 truncate">
                Équipe collaborative
              </span>
              {report && (
                <span
                  className={`px-2 py-0.5 text-[10px] font-medium rounded-full border ${
                    report.status === 'completed'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : report.status === 'partial'
                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : report.status === 'cancelled'
                          ? 'bg-slate-100 text-slate-600 border-slate-200'
                          : 'bg-rose-50 text-rose-700 border-rose-200'
                  }`}
                >
                  {report.status}
                </span>
              )}
            </div>
            {running && onStop && (
              <button
                type="button"
                onClick={onStop}
                className="px-2.5 py-1 text-[10px] font-medium rounded-full border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
              >
                Arrêter
              </button>
            )}
          </div>

          {tasks.length > 0 && (
            <div className="px-3.5 py-2 border-b border-slate-100 bg-white space-y-1.5">
              <div className="flex items-center justify-between text-[10px] text-slate-600">
                <span>
                  Progression : <strong className="text-slate-900">{completedCount}/{tasks.length}</strong> tâche(s)
                  {report?.repairAttempts ? ` · ${report.repairAttempts} réparation(s)` : ''}
                  {filesChanged.length > 0 ? ` · ${filesChanged.length} fichier(s)` : ''}
                </span>
                <span className="font-mono font-semibold text-indigo-700">{progressPct}%</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${
                    report?.status === 'failed'
                      ? 'bg-rose-500'
                      : report?.status === 'partial'
                        ? 'bg-amber-500'
                        : 'bg-indigo-600'
                  }`}
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              {detectedStack.length > 0 && (
                <div className="text-[10px] text-slate-500">
                  <strong className="text-slate-700">Stack détectée :</strong> {detectedStack.join(', ')}
                </div>
              )}
            </div>
          )}

          {/* Honest runtime inventory */}
          {(installedRuntimes.length > 0 || missingRuntimes.length > 0 || playwrightAvailable !== null) && (
            <div className="px-3.5 py-2 border-b border-slate-100 bg-white text-[10px] text-slate-600 flex flex-wrap gap-x-3 gap-y-1">
              {installedRuntimes.length > 0 && (
                <span>
                  <strong className="text-emerald-700">Runtimes présents :</strong>{' '}
                  {installedRuntimes.join(', ')}
                </span>
              )}
              {missingRuntimes.length > 0 && (
                <span>
                  <strong className="text-amber-700">Absents :</strong>{' '}
                  {missingRuntimes.join(', ')}
                </span>
              )}
              {playwrightAvailable !== null && (
                <span>
                  <strong className={playwrightAvailable ? 'text-emerald-700' : 'text-amber-700'}>
                    Playwright serveur :
                  </strong>{' '}
                  {playwrightAvailable ? 'disponible' : 'non installé'}
                </span>
              )}
            </div>
          )}

          {/* Task list */}
          <div className="divide-y divide-slate-100">
            {tasks.map((task) => {
              const badge = statusBadge(task.status);
              const isExpanded = expandedTaskId === task.id;
              return (
                <div key={task.id} className="px-3.5 py-2.5 bg-white">
                  <button
                    type="button"
                    onClick={() => setExpandedTaskId(isExpanded ? null : task.id)}
                    className="w-full flex items-center justify-between gap-2 text-left"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {badge.icon}
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-semibold text-slate-900">{task.label}</span>
                          <span className="text-[10px] text-indigo-700/80 font-medium">
                            {ROLE_LABELS[task.role] || task.role}
                          </span>
                          <span className="text-[10px] text-slate-400">
                            {task.readOnly ? 'lecture seule' : 'écriture sérialisée'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 truncate">
                          {task.summary || task.description}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {task.durationMs !== undefined && task.durationMs > 0 && (
                        <span className="text-[10px] font-mono text-slate-400 tabular-nums">
                          {task.durationMs} ms
                        </span>
                      )}
                      <span className={`px-2 py-0.5 text-[10px] font-medium rounded-full border ${badge.cls}`}>
                        {badge.label}
                      </span>
                      {isExpanded ? (
                        <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                      )}
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="mt-2 pt-2 border-t border-slate-100 space-y-1.5 text-[11px] text-slate-600">
                      {task.dependsOn.length > 0 && (
                        <p>
                          <strong>Dépendances :</strong> {task.dependsOn.join(', ')}
                        </p>
                      )}
                      {task.blockedBy && task.blockedBy.length > 0 && (
                        <p className="text-amber-800">
                          <strong>Bloqué par :</strong> {task.blockedBy.join(', ')}
                        </p>
                      )}
                      {task.error && (
                        <p className="text-rose-700 font-medium">
                          <strong>Erreur :</strong> {task.error}
                        </p>
                      )}
                      {task.summary && <p className="whitespace-pre-wrap">{task.summary}</p>}
                      {task.subEvents.length > 0 && (
                        <div className="rounded-lg bg-slate-50 border border-slate-200 p-2 max-h-36 overflow-y-auto font-mono text-[10px] space-y-0.5">
                          {task.subEvents.slice(-20).map((line, i) => (
                            <div key={i} className="truncate text-slate-700">
                              {line}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {report && (
            <div className="px-3.5 py-3 border-t border-slate-200 bg-slate-50 space-y-2 text-[11px]">
              <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                <Bot className="w-3.5 h-3.5 text-indigo-600" />
                <span>Rapport collaboratif</span>
              </div>
              <p className="text-slate-700">{report.summary}</p>
              {report.executedChecks.length > 0 && (
                <div>
                  <div className="font-semibold text-emerald-800">Vérifications exécutées :</div>
                  <ul className="list-disc pl-4 text-emerald-700 space-y-0.5">
                    {report.executedChecks.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
              {report.untestedOrBlocked.length > 0 && (
                <div>
                  <div className="font-semibold text-amber-800">Non exécuté / bloqué / limites :</div>
                  <ul className="list-disc pl-4 text-amber-700 space-y-0.5">
                    {report.untestedOrBlocked.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500 flex-wrap">
                <div className="flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5 text-slate-400" />
                  <span>Déploiement automatique désactivé : confirmation explicite requise.</span>
                </div>
                {onResume && !running && report.status !== 'completed' && report.runId && (
                  <button
                    type="button"
                    onClick={() => onResume(report.runId)}
                    className="px-2.5 py-1 rounded-full border border-indigo-200 bg-indigo-50 text-indigo-700 font-medium hover:bg-indigo-100"
                  >
                    Reprendre la mission
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {history.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-xs">
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className="w-full px-3.5 py-2 bg-slate-50 flex items-center justify-between gap-2 text-left hover:bg-slate-100 transition-colors"
          >
            <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-700">
              <Clock className="w-3.5 h-3.5 text-indigo-600" />
              <span>Historique des missions ({history.length})</span>
            </div>
            {showHistory ? (
              <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            )}
          </button>
          {showHistory && (
            <div className="divide-y divide-slate-100 max-h-52 overflow-y-auto">
              {history.map((item) => (
                <button
                  key={item.missionId}
                  type="button"
                  onClick={() => onSelectHistoryMission?.(item.missionId)}
                  className="w-full px-3.5 py-2 text-left hover:bg-indigo-50/50 transition-colors flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-slate-800 truncate">
                      {item.userRequest || item.missionId}
                    </div>
                    <div className="text-[10px] text-slate-500 truncate">
                      {item.summary || item.missionId}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-[9px] uppercase tracking-wide text-slate-400">
                      {item.source === 'both' ? 'Cloud+Srv' : item.source === 'firestore' ? 'Firestore' : 'Serveur'}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 text-[10px] font-medium rounded border ${
                        item.status === 'completed'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : item.status === 'partial'
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : 'bg-rose-50 text-rose-700 border-rose-200'
                      }`}
                    >
                      {item.status}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {playwrightResult && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-xs">
          <div className="px-3.5 py-2 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
              <Globe className="w-3.5 h-3.5 text-indigo-600" />
              <span>Inspection Playwright serveur (locale isolée)</span>
              <span
                className={`px-2 py-0.5 text-[10px] font-medium rounded-full border ${
                  !playwrightResult.available
                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                    : playwrightResult.ok
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-rose-50 text-rose-700 border-rose-200'
                }`}
              >
                {!playwrightResult.available
                  ? 'Non installé'
                  : playwrightResult.ok
                    ? 'OK'
                    : 'Erreurs'}
              </span>
            </div>
            {onClearPlaywright && (
              <button
                type="button"
                onClick={onClearPlaywright}
                className="text-[10px] text-slate-500 hover:text-slate-900"
              >
                Fermer
              </button>
            )}
          </div>
          <div className="p-3.5 space-y-2 text-[11px] text-slate-700">
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10px] font-mono text-slate-500">
              <span>URL: {playwrightResult.finalUrl || playwrightResult.url}</span>
              <span>
                Viewport: {playwrightResult.viewport.width}×{playwrightResult.viewport.height}
              </span>
              {playwrightResult.title && <span>Titre: {playwrightResult.title}</span>}
              <span>{playwrightResult.durationMs} ms</span>
            </div>
            {playwrightResult.error && (
              <div className="p-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-800">
                {playwrightResult.error}
              </div>
            )}
            {playwrightResult.available && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px]">
                <div className="p-2 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-slate-500">Console errors</div>
                  <div className={`font-bold ${playwrightResult.consoleErrors.length ? 'text-rose-600' : 'text-emerald-700'}`}>
                    {playwrightResult.consoleErrors.length}
                  </div>
                </div>
                <div className="p-2 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-slate-500">JS pageerrors</div>
                  <div className={`font-bold ${playwrightResult.pageErrors.length ? 'text-rose-600' : 'text-emerald-700'}`}>
                    {playwrightResult.pageErrors.length}
                  </div>
                </div>
                <div className="p-2 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-slate-500">Requêtes échouées</div>
                  <div className={`font-bold ${playwrightResult.failedRequests.length ? 'text-rose-600' : 'text-emerald-700'}`}>
                    {playwrightResult.failedRequests.length}
                  </div>
                </div>
                <div className="p-2 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-slate-500">HTTP ≥ 400</div>
                  <div className={`font-bold ${playwrightResult.httpErrors.length ? 'text-rose-600' : 'text-emerald-700'}`}>
                    {playwrightResult.httpErrors.length}
                  </div>
                </div>
              </div>
            )}
            {playwrightResult.consoleErrors.length > 0 && (
              <div className="text-rose-700 font-mono text-[10px]">
                <strong>Console :</strong> {playwrightResult.consoleErrors.join(' | ')}
              </div>
            )}
            {playwrightResult.pageErrors.length > 0 && (
              <div className="text-rose-700 font-mono text-[10px]">
                <strong>JS runtime :</strong> {playwrightResult.pageErrors.join(' | ')}
              </div>
            )}
            {playwrightResult.screenshotBase64 && (
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <img
                  src={`data:image/png;base64,${playwrightResult.screenshotBase64}`}
                  alt="Capture Chromium headless locale"
                  className="w-full h-auto"
                />
              </div>
            )}
            {playwrightResult.limitations.length > 0 && (
              <ul className="list-disc pl-4 text-[10px] text-slate-500 space-y-0.5">
                {playwrightResult.limitations.map((lim, i) => (
                  <li key={i}>{lim}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
