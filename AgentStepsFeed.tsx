/**
 * AgentStepsFeed — affiche le travail d'Assane étape par étape DANS le chat,
 * comme un vrai agent : explications, fichiers lus/créés/modifiés, commandes
 * avec leur sortie, erreurs en rouge, recherches web, captures analysées.
 */
import { useState } from 'react';
import {
  AlertTriangle,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Eye,
  FileCode2,
  FilePen,
  FlaskConical,
  FolderSearch,
  Globe,
  Hammer,
  Loader2,
  MonitorPlay,
  Package,
  Rocket,
  Search,
  Server,
  Terminal,
  X,
} from 'lucide-react';

export type AgentStepStatus = 'running' | 'ok' | 'error';

export interface AgentStep {
  id: string;
  kind: 'narration' | 'tool' | 'error';
  name?: string;
  label: string;
  status: AgentStepStatus;
  detail?: string;
  startedAt: number;
  durationMs?: number;
}

const MAX_DETAIL = 6000;

function iconFor(name?: string) {
  switch (name) {
    case 'workspace_read_file':
      return FileCode2;
    case 'workspace_write_file':
      return FilePen;
    case 'workspace_inspect':
    case 'workspace_detect_stack':
      return FolderSearch;
    case 'workspace_run_command':
    case 'workspace_shell':
    case 'workspace_python_run':
      return Terminal;
    case 'workspace_web_fetch':
      return Globe;
    case 'workspace_web_search':
      return Search;
    case 'workspace_view_image':
      return Eye;
    case 'workspace_browser_inspect':
      return MonitorPlay;
    case 'workspace_memory':
      return Brain;
    case 'workspace_install_deps':
      return Package;
    case 'workspace_build':
    case 'workspace_inspect_errors':
      return Hammer;
    case 'workspace_run_tests':
      return FlaskConical;
    case 'workspace_start_server':
    case 'workspace_stop_server':
    case 'workspace_get_logs':
      return Server;
    case 'workspace_deploy':
      return Rocket;
    default:
      return Terminal;
  }
}

function str(v: unknown): string {
  if (v === undefined || v === null) return '';
  if (typeof v === 'string') return v;
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
}

/** Libellé humain d'un appel d'outil, à partir de ses arguments. */
export function describeToolCall(name: string, args: Record<string, unknown>): string {
  const p = str(args.path || args.file || '');
  switch (name) {
    case 'workspace_read_file':
      return `Lecture de ${p || 'fichier'}`;
    case 'workspace_write_file':
      return `Écriture de ${p || 'fichier'}`;
    case 'workspace_inspect':
      return `Exploration de ${p || 'du projet'}`;
    case 'workspace_detect_stack':
      return 'Détection des langages et outils du projet';
    case 'workspace_run_command':
    case 'workspace_shell':
      return `Commande : ${str(args.command).slice(0, 90)}`;
    case 'workspace_python_run':
      return p ? `Python : ${p}` : 'Exécution de code Python';
    case 'workspace_web_fetch':
      return `Inspection de ${str(args.url || 'l’aperçu').slice(0, 70)}`;
    case 'workspace_web_search':
      return `Recherche web : ${str(args.query).slice(0, 80)}`;
    case 'workspace_view_image':
      return `Analyse de l’image ${p}`;
    case 'workspace_browser_inspect':
      return `Test dans le navigateur : ${str(args.url || 'aperçu').slice(0, 60)}`;
    case 'workspace_memory':
      return args.action === 'save' ? 'Mise à jour de la mémoire' : 'Lecture de la mémoire';
    case 'workspace_install_deps':
      return 'Installation des dépendances';
    case 'workspace_build':
      return 'Compilation du projet';
    case 'workspace_run_tests':
      return 'Lancement des tests';
    case 'workspace_inspect_errors':
      return 'Analyse des erreurs';
    case 'workspace_start_server':
      return 'Démarrage de l’aperçu';
    case 'workspace_stop_server':
      return 'Arrêt de l’aperçu';
    case 'workspace_get_logs':
      return 'Lecture des journaux';
    case 'workspace_deploy':
      return 'Publication du site';
    default:
      return name.replace(/^workspace_/, '').replace(/_/g, ' ');
  }
}

/** Détail lisible d'un résultat d'outil : sortie de commande, erreurs, analyse visuelle... */
export function describeToolResult(name: string, result: Record<string, unknown>): string {
  const parts: string[] = [];
  const err = str(result.error);
  if (err) parts.push(`Erreur : ${err}`);
  if (result.command) parts.push(`$ ${str(result.command)}`);
  if (result.exitCode !== undefined && result.exitCode !== null) parts.push(`Code de sortie : ${str(result.exitCode)}`);
  const stdout = str(result.stdout || result.output);
  const stderr = str(result.stderr);
  if (stdout.trim()) parts.push(stdout.trim());
  if (stderr.trim()) parts.push(`STDERR :\n${stderr.trim()}`);
  if (name === 'workspace_web_search') {
    if (result.answer) parts.push(str(result.answer));
    const results = Array.isArray(result.results) ? (result.results as Array<{ title?: string; url?: string }>) : [];
    results.slice(0, 6).forEach((r) => parts.push(`• ${r.title || ''} — ${r.url || ''}`));
  }
  if (name === 'workspace_view_image' && result.description) parts.push(str(result.description));
  if (name === 'workspace_browser_inspect') {
    const issues = Array.isArray(result.issues) ? result.issues : [];
    if (issues.length) parts.push(`Problèmes détectés :\n${issues.map((i) => `• ${str(i)}`).join('\n')}`);
    if (result.visualReview) parts.push(`Ce que la page affiche :\n${str(result.visualReview)}`);
    if (result.screenshotPath) parts.push(`Capture : ${str(result.screenshotPath)}`);
  }
  if (name === 'workspace_write_file' && result.path) {
    parts.push(`${result.action === 'created' ? 'Créé' : 'Modifié'} : ${str(result.path)}${result.bytes ? ` (${str(result.bytes)} octets)` : ''}`);
  }
  if (Array.isArray(result.errors) && result.errors.length) {
    parts.push(`Erreurs :\n${(result.errors as unknown[]).map((e) => `• ${str(e)}`).join('\n')}`);
  }
  if (!parts.length) {
    const compact = { ...result };
    delete compact.content;
    delete compact.previousContent;
    delete compact.newContent;
    parts.push(str(compact));
  }
  return parts.join('\n\n').slice(0, MAX_DETAIL);
}

function StepRow({ step }: { step: AgentStep }) {
  const [open, setOpen] = useState(step.status === 'error');
  if (step.kind === 'narration') {
    return <p className="text-[13px] leading-relaxed text-slate-700 whitespace-pre-wrap py-1">{step.label}</p>;
  }
  const Icon = step.kind === 'error' ? AlertTriangle : iconFor(step.name);
  const hasDetail = Boolean(step.detail && step.detail.trim());
  const isError = step.status === 'error';
  return (
    <div className={`rounded-lg border ${isError ? 'border-rose-200 bg-rose-50/60' : 'border-slate-200 bg-white'}`}>
      <button
        type="button"
        onClick={() => hasDetail && setOpen((v) => !v)}
        className={`w-full flex items-center gap-2 px-2.5 py-1.5 text-left ${hasDetail ? 'cursor-pointer' : 'cursor-default'}`}
      >
        <Icon className={`w-3.5 h-3.5 shrink-0 ${isError ? 'text-rose-600' : 'text-slate-500'}`} />
        <span className={`flex-1 min-w-0 truncate text-[12px] ${isError ? 'text-rose-800 font-medium' : 'text-slate-800'}`}>
          {step.label}
        </span>
        {typeof step.durationMs === 'number' && step.status !== 'running' && (
          <span className="text-[10px] tabular-nums text-slate-400 shrink-0">
            {step.durationMs < 1000 ? `${step.durationMs} ms` : `${(step.durationMs / 1000).toFixed(1)} s`}
          </span>
        )}
        {step.status === 'running' ? (
          <Loader2 className="w-3.5 h-3.5 text-indigo-600 animate-spin shrink-0" />
        ) : isError ? (
          <X className="w-3.5 h-3.5 text-rose-600 shrink-0" />
        ) : (
          <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
        )}
        {hasDetail &&
          (open ? (
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          ))}
      </button>
      {open && hasDetail && (
        <pre
          className={`mx-2.5 mb-2 max-h-72 overflow-auto rounded-md px-2.5 py-2 text-[11px] leading-relaxed whitespace-pre-wrap break-words font-mono ${
            isError ? 'bg-rose-950 text-rose-100' : 'bg-slate-900 text-slate-100'
          }`}
        >
          {step.detail}
        </pre>
      )}
    </div>
  );
}

export default function AgentStepsFeed({
  steps,
  live = false,
  collapsedByDefault = false,
}: {
  steps: AgentStep[];
  live?: boolean;
  collapsedByDefault?: boolean;
}) {
  const [expanded, setExpanded] = useState(!collapsedByDefault);
  if (!steps.length) return null;
  const toolSteps = steps.filter((s) => s.kind !== 'narration');
  const errors = steps.filter((s) => s.status === 'error').length;
  return (
    <div className="space-y-1.5">
      {!live && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-500 hover:text-slate-800"
        >
          {expanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
          {toolSteps.length} action(s)
          {errors > 0 && <span className="text-rose-600">· {errors} erreur(s)</span>}
        </button>
      )}
      {(live || expanded) && (
        <div className="space-y-1.5">
          {steps.map((s) => (
            <StepRow key={s.id} step={s} />
          ))}
        </div>
      )}
    </div>
  );
}

const STORAGE_PREFIX = 'assane_steps_';

export function saveStepsForMessage(messageId: string, steps: AgentStep[]) {
  try {
    const compact = steps.slice(-120).map((s) => ({ ...s, detail: s.detail?.slice(0, 2500) }));
    localStorage.setItem(STORAGE_PREFIX + messageId, JSON.stringify(compact));
  } catch {
    // stockage plein : on ignore
  }
}

export function loadStepsForMessage(messageId: string): AgentStep[] {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + messageId);
    return raw ? (JSON.parse(raw) as AgentStep[]) : [];
  } catch {
    return [];
  }
}
