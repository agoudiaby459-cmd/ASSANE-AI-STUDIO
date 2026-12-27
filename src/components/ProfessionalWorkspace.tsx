import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Code2,
  Folder,
  FolderOpen,
  FileCode2,
  FilePlus2,
  FileText,
  GitCompareArrows,
  Loader2,
  RefreshCw,
  Rocket,
  Save,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  StopCircle,
  User,
  X,
  XCircle,
} from 'lucide-react';
import type {
  PreferredAiEngine,
  Project,
  ProjectBranding,
  ProjectFile,
} from '../types.ts';
import { getAuthHeaders } from '../lib/firebase.ts';
import { LivePreviewPane } from './LivePreviewPane.tsx';

type AgentStageKey = 'analyze' | 'inspect' | 'execute' | 'fix' | 'build' | 'deploy';
type StepStatus = 'pending' | 'running' | 'success' | 'error' | 'cancelled';

interface PreviewServerInfo {
  running: boolean;
  serverId: string | null;
  port: number | null;
  entryFile: string | null;
  proxyUrl: string | null;
  internalUrl: string | null;
  requestCount: number;
}

interface ActivityItem {
  id: string;
  label: string;
  status: StepStatus;
  detail?: string;
  durationMs?: number;
  timestamp: string;
}

interface TechnicalLogEntry {
  id: string;
  tool: string;
  command: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  durationMs: number;
  status: StepStatus;
  timestamp: string;
}

interface FileDiffRecord {
  path: string;
  action: 'created' | 'modified';
  previousContent: string;
  newContent: string;
  language: string;
}

interface AgentMetrics {
  inspectedFiles: number;
  createdFiles: number;
  modifiedFiles: number;
  commandsExecuted: number;
  errorsDetected: number;
  errorsFixed: number;
  testsPassed: number;
  testsFailed: number;
  elapsedMs: number;
}

interface AgentFinalReport {
  runId: string;
  project: string;
  status: 'completed' | 'failed' | 'cancelled' | 'needs_confirmation';
  summary: string;
  engineUsed: string;
  mode: string;
  inspectedFiles: string[];
  createdFiles: string[];
  modifiedFiles: string[];
  diffs: FileDiffRecord[];
  commands: TechnicalLogEntry[];
  errors: string[];
  corrections: string[];
  testsPassed: number;
  testsFailed: number;
  buildStatus: 'success' | 'error' | 'not_run';
  buildDetail: string;
  deployStatus: 'deployed' | 'awaiting_confirmation' | 'not_executed' | 'error';
  deployedUrl?: string;
  previewServer?: PreviewServerInfo;
  remainingIssues: string[];
  metrics: AgentMetrics;
}

interface TreeNode {
  name: string;
  path: string;
  kind: 'folder' | 'file';
  children: TreeNode[];
  file?: ProjectFile;
}

interface ProfessionalWorkspaceProps {
  project: Project;
  files: ProjectFile[];
  branding: ProjectBranding | null;
  preferredEngine: PreferredAiEngine;
  onChangeEngine: (engine: PreferredAiEngine) => void;
  onSaveFile: (path: string, language: string, content: string) => Promise<void>;
  onSyncModifiedFiles: (
    modified: Array<{ path: string; language: string; content: string }>
  ) => Promise<void>;
  onQuickPublish: () => Promise<void>;
  onRecordOperation: (op: {
    kind: 'build' | 'test' | 'deploy' | 'terminal' | 'snapshot';
    status: 'success' | 'error';
    summary: string;
    logs: string;
  }) => Promise<void>;
  onOpenHosting: () => void;
}

const STAGES: Array<{ key: AgentStageKey; label: string }> = [
  { key: 'analyze', label: 'Analyse de la demande' },
  { key: 'inspect', label: 'Inspection des fichiers' },
  { key: 'execute', label: 'Exécution des commandes' },
  { key: 'fix', label: 'Correction des erreurs' },
  { key: 'build', label: 'Compilation du projet' },
  { key: 'deploy', label: 'Déploiement et aperçu' },
];

const INITIAL_STAGES: Record<AgentStageKey, { status: StepStatus; detail: string }> = {
  analyze: { status: 'pending', detail: '' },
  inspect: { status: 'pending', detail: '' },
  execute: { status: 'pending', detail: '' },
  fix: { status: 'pending', detail: '' },
  build: { status: 'pending', detail: '' },
  deploy: { status: 'pending', detail: '' },
};

const INITIAL_METRICS: AgentMetrics = {
  inspectedFiles: 0,
  createdFiles: 0,
  modifiedFiles: 0,
  commandsExecuted: 0,
  errorsDetected: 0,
  errorsFixed: 0,
  testsPassed: 0,
  testsFailed: 0,
  elapsedMs: 0,
};

function formatDuration(ms?: number): string {
  if (ms === undefined || ms < 0) return '';
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

function buildFileTree(files: ProjectFile[]): TreeNode[] {
  const root: TreeNode = { name: '', path: '', kind: 'folder', children: [] };
  const sorted = [...files].sort((a, b) => a.path.localeCompare(b.path));

  for (const file of sorted) {
    const parts = file.path.split('/').filter(Boolean);
    let current = root;
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      const fullPath = parts.slice(0, i + 1).join('/');
      const isLast = i === parts.length - 1;
      if (isLast) {
        current.children.push({
          name: part,
          path: fullPath,
          kind: 'file',
          children: [],
          file,
        });
      } else {
        let folder = current.children.find((c) => c.kind === 'folder' && c.name === part);
        if (!folder) {
          folder = { name: part, path: fullPath, kind: 'folder', children: [] };
          current.children.push(folder);
        }
        current = folder;
      }
    }
  }

  const sortNodes = (nodes: TreeNode[]): TreeNode[] =>
    nodes
      .sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
        return a.name.localeCompare(b.name);
      })
      .map((n) => ({ ...n, children: sortNodes(n.children) }));

  return sortNodes(root.children);
}

// XSS-safe React token syntax highlighter (zero dangerouslySetInnerHTML)
const KEYWORDS = new Set([
  'import', 'export', 'from', 'default', 'function', 'const', 'let', 'var',
  'return', 'if', 'else', 'for', 'while', 'switch', 'case', 'break', 'continue',
  'try', 'catch', 'finally', 'throw', 'new', 'async', 'await', 'type', 'interface',
  'extends', 'implements', 'class', 'true', 'false', 'null', 'undefined', 'void',
  'boolean', 'string', 'number', 'Record', 'Array', 'Promise',
]);

function highlightLineTokens(line: string, lineIndex: number) {
  const tokenRegex =
    /(\/\/.*$|\/\*.*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b|<\/?[A-Za-z][A-Za-z0-9.-]*)/g;
  const parts: Array<{ key: string; text: string; cls: string }> = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let tokenIdx = 0;

  while ((match = tokenRegex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      parts.push({
        key: `${lineIndex}-p-${tokenIdx++}`,
        text: line.slice(lastIndex, match.index),
        cls: 'text-slate-200',
      });
    }
    const tok = match[0];
    let cls = 'text-slate-200';
    if (tok.startsWith('//') || tok.startsWith('/*')) cls = 'text-slate-500 italic';
    else if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith('`')) cls = 'text-emerald-300';
    else if (/^\d/.test(tok)) cls = 'text-amber-300';
    else if (tok.startsWith('<')) cls = 'text-cyan-300';
    else if (KEYWORDS.has(tok)) cls = 'text-violet-300 font-medium';
    else if (/^[A-Z][A-Za-z0-9_]*$/.test(tok)) cls = 'text-sky-300';

    parts.push({ key: `${lineIndex}-t-${tokenIdx++}`, text: tok, cls });
    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < line.length) {
    parts.push({ key: `${lineIndex}-end`, text: line.slice(lastIndex), cls: 'text-slate-200' });
  }

  if (parts.length === 0) return <span className="text-slate-600">{' '}</span>;
  return (
    <Fragment>
      {parts.map((p) => (
        <span key={p.key} className={p.cls}>
          {p.text}
        </span>
      ))}
    </Fragment>
  );
}

function computeSimpleDiff(previous: string, next: string) {
  const a = previous ? previous.split('\n') : [];
  const b = next ? next.split('\n') : [];
  const out: Array<{ type: 'same' | 'add' | 'del'; text: string }> = [];
  const max = Math.max(a.length, b.length);
  for (let i = 0; i < max; i += 1) {
    if (a[i] === b[i]) {
      out.push({ type: 'same', text: a[i] ?? '' });
    } else {
      if (i < a.length) out.push({ type: 'del', text: a[i] });
      if (i < b.length) out.push({ type: 'add', text: b[i] });
    }
  }
  return out;
}

export function ProfessionalWorkspace({
  project,
  files,
  branding,
  preferredEngine,
  onChangeEngine,
  onSaveFile,
  onSyncModifiedFiles,
  onQuickPublish,
  onRecordOperation,
  onOpenHosting,
}: ProfessionalWorkspaceProps) {
  const [rightView, setRightView] = useState<'preview' | 'files' | 'editor'>('preview');
  const [treeSearch, setTreeSearch] = useState('');
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(() => new Set(['src', 'public']));
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [activeTabPath, setActiveTabPath] = useState<string>('');
  const [editorMode, setEditorMode] = useState<'view' | 'edit' | 'diff'>('view');
  const [codeDraft, setCodeDraft] = useState('');
  const [savingFile, setSavingFile] = useState(false);

  const [prompt, setPrompt] = useState('');
  const [lastPrompt, setLastPrompt] = useState('');
  const [assistantText, setAssistantText] = useState('');
  const [isRunning, setIsRunning] = useState(false);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [stages, setStages] = useState(INITIAL_STAGES);
  const [activities, setActivities] = useState<ActivityItem[]>([]);
  const [technicalLogs, setTechnicalLogs] = useState<TechnicalLogEntry[]>([]);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [metrics, setMetrics] = useState<AgentMetrics>(INITIAL_METRICS);
  const [fileDiffs, setFileDiffs] = useState<Record<string, FileDiffRecord>>({});
  const [finalReport, setFinalReport] = useState<AgentFinalReport | null>(null);
  const [previewServer, setPreviewServer] = useState<PreviewServerInfo | null>(null);
  const [deployedUrl, setDeployedUrl] = useState<string>('');
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [deployConfirmOpen, setDeployConfirmOpen] = useState(false);
  const [deployConfirmNote, setDeployConfirmNote] = useState('');
  const [pendingDeployCwd, setPendingDeployCwd] = useState('.');
  const [publishingNow, setPublishingNow] = useState(false);

  const activityEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setStages(INITIAL_STAGES);
    setActivities([]);
    setTechnicalLogs([]);
    setMetrics(INITIAL_METRICS);
    setFileDiffs({});
    setFinalReport(null);
    setPreviewServer(null);
    setDeployedUrl(project.webUrl || '');
    setLastPrompt('');
    setAssistantText('');
    setWorkspaceError(null);
    setRightView('preview');

    const preferred =
      files.find((f) => f.path === 'src/App.tsx') ||
      files.find((f) => f.path === 'index.html') ||
      files[0];
    if (preferred) {
      setOpenTabs([preferred.path]);
      setActiveTabPath(preferred.path);
      setCodeDraft(preferred.content);
    } else {
      setOpenTabs([]);
      setActiveTabPath('');
      setCodeDraft('');
    }
    // Load existing live preview server status if still running on backend
    void (async () => {
      try {
        const headers = await getAuthHeaders();
        const resp = await fetch(`/api/agent-tools/preview/${encodeURIComponent(project.id)}`, {
          headers,
        });
        if (resp.ok) {
          const data = (await resp.json()) as { status?: PreviewServerInfo };
          if (data.status?.running && data.status.proxyUrl) {
            setPreviewServer(data.status);
          }
        }
      } catch {
        // Ignore offline probe
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);

  const activeFile = useMemo(
    () => files.find((f) => f.path === activeTabPath) || null,
    [files, activeTabPath]
  );

  useEffect(() => {
    if (activeFile && editorMode !== 'edit') {
      setCodeDraft(activeFile.content);
    }
  }, [activeFile?.path, activeFile?.content, editorMode]);

  useEffect(() => {
    activityEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [activities.length]);

  const filteredFiles = useMemo(() => {
    const q = treeSearch.trim().toLowerCase();
    if (!q) return files;
    return files.filter((f) => f.path.toLowerCase().includes(q));
  }, [files, treeSearch]);

  const tree = useMemo(() => buildFileTree(filteredFiles), [filteredFiles]);
  const activeDiff = activeTabPath ? fileDiffs[activeTabPath] || null : null;

  // Real progress percentage computed strictly from executed stage outcomes
  const completedStages = STAGES.filter(
    (st) => stages[st.key].status === 'success'
  ).length;
  const hasRunningStage = STAGES.some((st) => stages[st.key].status === 'running');
  const progressPct = Math.round(
    ((completedStages + (hasRunningStage ? 0.5 : 0)) / STAGES.length) * 100
  );
  const ringRadius = 18;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - progressPct / 100);

  const openFileTab = (filePath: string, mode: 'view' | 'edit' | 'diff' = 'view') => {
    setOpenTabs((prev) => (prev.includes(filePath) ? prev : [...prev, filePath]));
    setActiveTabPath(filePath);
    const f = files.find((item) => item.path === filePath);
    if (f) setCodeDraft(f.content);
    setEditorMode(mode);
    setRightView('editor');
  };

  const closeTab = (filePath: string) => {
    setOpenTabs((prev) => {
      const next = prev.filter((p) => p !== filePath);
      if (activeTabPath === filePath) {
        const fallback = next[next.length - 1] || '';
        setActiveTabPath(fallback);
        const f = files.find((item) => item.path === fallback);
        setCodeDraft(f?.content || '');
      }
      return next;
    });
  };

  const toggleFolder = (folderPath: string) => {
    setExpandedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folderPath)) next.delete(folderPath);
      else next.add(folderPath);
      return next;
    });
  };

  const handleSaveCurrentFile = async () => {
    if (!activeFile || savingFile) return;
    setSavingFile(true);
    setWorkspaceError(null);
    try {
      await onSaveFile(activeFile.path, activeFile.language, codeDraft);
      setEditorMode('view');
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'Erreur sauvegarde.');
    } finally {
      setSavingFile(false);
    }
  };

  const handleStopPreviewServer = async () => {
    try {
      const headers = await getAuthHeaders();
      await fetch(`/api/agent-tools/preview/${encodeURIComponent(project.id)}/stop`, {
        method: 'POST',
        headers,
      });
      setPreviewServer(null);
    } catch {
      // Ignore
    }
  };

  const handleCancelRun = async () => {
    if (!activeRunId) return;
    try {
      const headers = await getAuthHeaders();
      await fetch('/api/agent-tools/cancel', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId: activeRunId }),
      });
    } catch {
      // Ignore
    }
  };

  const handleRunAgentPrompt = async (userPrompt: string) => {
    const cleanPrompt = userPrompt.trim();
    if (!cleanPrompt || isRunning) return;

    const runId = `ws_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    setLastPrompt(cleanPrompt);
    setPrompt('');
    setAssistantText('');
    setActiveRunId(runId);
    setIsRunning(true);
    setWorkspaceError(null);
    setFinalReport(null);
    setStages(INITIAL_STAGES);
    setActivities([]);
    setTechnicalLogs([]);
    setMetrics(INITIAL_METRICS);

    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/agent-tools/stream', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          runId,
          projectId: project.id,
          projectName: project.name,
          projectSlug: project.slug,
          prompt: cleanPrompt,
          preferredEngine,
          deployConfirmed: false,
          files: files.map((f) => ({ path: f.path, language: f.language, content: f.content })),
        }),
      });

      if (!resp.ok || !resp.body) {
        const errBody = await resp.json().catch(() => ({}));
        throw new Error(
          (errBody as { error?: string }).error || `HTTP ${resp.status} sur /api/agent-tools/stream`
        );
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split('\n\n');
        buffer = chunks.pop() || '';

        for (const raw of chunks) {
          const line = raw.split('\n').find((l) => l.startsWith('data: '));
          if (!line) continue;
          let evt: Record<string, unknown>;
          try {
            evt = JSON.parse(line.slice(6));
          } catch {
            continue;
          }

          if (evt.type === 'stage' && typeof evt.stage === 'string') {
            const key = evt.stage as AgentStageKey;
            if (key in INITIAL_STAGES) {
              setStages((prev) => ({
                ...prev,
                [key]: {
                  status: (evt.status as StepStatus) || 'running',
                  detail: String(evt.detail || ''),
                },
              }));
            }
          } else if (evt.type === 'activity' && typeof evt.id === 'string') {
            const item: ActivityItem = {
              id: evt.id,
              label: String(evt.label || ''),
              status: (evt.status as StepStatus) || 'running',
              detail: typeof evt.detail === 'string' ? evt.detail : undefined,
              durationMs: typeof evt.durationMs === 'number' ? evt.durationMs : undefined,
              timestamp: String(evt.timestamp || new Date().toISOString()),
            };
            setActivities((prev) => {
              const idx = prev.findIndex((a) => a.id === item.id);
              if (idx >= 0) {
                const next = [...prev];
                next[idx] = item;
                return next;
              }
              return [...prev, item];
            });
          } else if (evt.type === 'technical_log' && evt.entry && typeof evt.entry === 'object') {
            setTechnicalLogs((prev) => [...prev, evt.entry as TechnicalLogEntry]);
          } else if (evt.type === 'file_diff' && evt.diff && typeof evt.diff === 'object') {
            const diff = evt.diff as FileDiffRecord;
            setFileDiffs((prev) => ({ ...prev, [diff.path]: diff }));
            await onSyncModifiedFiles([
              { path: diff.path, language: diff.language, content: diff.newContent },
            ]);
            setOpenTabs((prev) => (prev.includes(diff.path) ? prev : [...prev, diff.path]));
            setActiveTabPath(diff.path);
          } else if (evt.type === 'preview_server' && evt.server && typeof evt.server === 'object') {
            const srv = evt.server as PreviewServerInfo;
            setPreviewServer(srv.running ? srv : null);
            if (srv.running) setRightView('preview');
          } else if (evt.type === 'metrics' && evt.metrics && typeof evt.metrics === 'object') {
            setMetrics(evt.metrics as AgentMetrics);
          } else if (evt.type === 'assistant_message' && typeof evt.text === 'string') {
            setAssistantText(evt.text);
          } else if (evt.type === 'confirm_deploy_required') {
            setPendingDeployCwd(typeof evt.cwd === 'string' ? evt.cwd : '.');
            setDeployConfirmNote(
              String(
                evt.message ||
                  'ASSANE AI demande votre confirmation explicite avant de publier ce projet.'
              )
            );
            setDeployConfirmOpen(true);
          } else if (evt.type === 'done' && evt.report && typeof evt.report === 'object') {
            const report = evt.report as AgentFinalReport;
            setFinalReport(report);
            setMetrics(report.metrics);
            if (report.previewServer?.running) {
              setPreviewServer(report.previewServer);
            }
            if (report.deployedUrl) {
              setDeployedUrl(report.deployedUrl);
            }
            if (!assistantText && report.summary) {
              setAssistantText(report.summary);
            }
            await onRecordOperation({
              kind: report.buildStatus !== 'not_run' ? 'build' : 'terminal',
              status: report.status === 'failed' ? 'error' : 'success',
              summary: `Agent : ${report.summary.slice(0, 120)}`,
              logs: `${report.inspectedFiles.length} inspecté(s), ${report.createdFiles.length} créé(s), ${report.modifiedFiles.length} modifié(s), ${report.commands.length} commande(s).`,
            }).catch(() => {});
          } else if (evt.type === 'error' && typeof evt.error === 'string') {
            setWorkspaceError(evt.error);
          }
        }
      }
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'Erreur exécution agent.');
    } finally {
      setIsRunning(false);
      setActiveRunId(null);
    }
  };

  const handleConfirmPublish = async () => {
    setDeployConfirmOpen(false);
    setPublishingNow(true);
    setWorkspaceError(null);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/agent-tools/deploy-confirm', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: project.id,
          projectName: project.name,
          projectSlug: project.slug,
          cwd: pendingDeployCwd,
          confirmed: true,
          files: files.map((f) => ({ path: f.path, language: f.language, content: f.content })),
        }),
      });
      const result = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        deployedUrl?: string;
        message?: string;
        error?: string;
      };
      if (!resp.ok || !result.ok) {
        // Fallback to standard Hosting quick publish if needed
        if (result.error) throw new Error(result.error);
        await onQuickPublish();
        setStages((prev) => ({
          ...prev,
          deploy: { status: 'success', detail: 'Publication terminée.' },
        }));
      } else {
        if (result.deployedUrl) setDeployedUrl(result.deployedUrl);
        setStages((prev) => ({
          ...prev,
          deploy: { status: 'success', detail: result.message || 'Publication vérifiée en ligne.' },
        }));
        setRightView('preview');
      }
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'Erreur lors du déploiement.');
      setStages((prev) => ({
        ...prev,
        deploy: { status: 'error', detail: 'Échec de publication.' },
      }));
    } finally {
      setPublishingNow(false);
    }
  };

  const renderTreeNodes = (nodes: TreeNode[], depth = 0) =>
    nodes.map((node) => {
      if (node.kind === 'folder') {
        const expanded = treeSearch.trim().length > 0 || expandedFolders.has(node.path);
        return (
          <div key={node.path}>
            <button
              type="button"
              onClick={() => toggleFolder(node.path)}
              style={{ paddingLeft: `${8 + depth * 12}px` }}
              className="w-full flex items-center gap-1.5 py-1.5 pr-2 text-xs text-slate-300 hover:bg-blue-500/10 rounded-md transition-colors"
            >
              {expanded ? (
                <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              )}
              {expanded ? (
                <FolderOpen className="w-3.5 h-3.5 text-blue-400 shrink-0" />
              ) : (
                <Folder className="w-3.5 h-3.5 text-blue-400/80 shrink-0" />
              )}
              <span className="truncate font-medium">{node.name}</span>
            </button>
            {expanded && <div>{renderTreeNodes(node.children, depth + 1)}</div>}
          </div>
        );
      }

      const diff = fileDiffs[node.path];
      const active = activeTabPath === node.path;
      return (
        <button
          key={node.path}
          type="button"
          onClick={() => openFileTab(node.path, 'view')}
          style={{ paddingLeft: `${22 + depth * 12}px` }}
          className={`w-full flex items-center justify-between gap-2 py-1.5 pr-2 text-xs rounded-md transition-colors ${
            active
              ? 'bg-blue-600/25 text-white border border-blue-500/40'
              : 'text-slate-300 hover:bg-slate-800/60 border border-transparent'
          }`}
        >
          <span className="flex items-center gap-1.5 min-w-0">
            {node.name.endsWith('.tsx') || node.name.endsWith('.ts') || node.name.endsWith('.js') ? (
              <FileCode2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            ) : (
              <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            )}
            <span className="truncate font-mono text-[11px]">{node.name}</span>
          </span>
          {diff && (
            <span
              className={`text-[9px] font-bold px-1 py-0.5 rounded shrink-0 ${
                diff.action === 'created'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-amber-500/20 text-amber-300'
              }`}
            >
              {diff.action === 'created' ? 'NEW' : 'MOD'}
            </span>
          )}
        </button>
      );
    });

  const codeLines = activeFile ? activeFile.content.split('\n') : [];
  const diffLines = activeDiff
    ? computeSimpleDiff(activeDiff.previousContent, activeDiff.newContent)
    : [];
  const effectiveLiveUrl = deployedUrl || project.webUrl || '';

  return (
    <div className="flex flex-col gap-3 min-h-[calc(100vh-7rem)]">
      {/* Compact Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2 min-w-0">
          <h1 className="font-display text-sm sm:text-base font-bold text-white truncate">
            {project.name}
          </h1>
          <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-400">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                isRunning
                  ? 'bg-blue-400 animate-pulse'
                  : finalReport?.status === 'failed'
                    ? 'bg-rose-400'
                    : 'bg-emerald-400'
              }`}
            />
            {isRunning ? 'En cours' : previewServer?.running ? `Serveur :${previewServer.port}` : 'Prêt'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* On-demand drawers: Aperçu / Fichiers / Éditeur */}
          <div className="inline-flex items-center p-0.5 rounded-xl bg-[#0A1022] border border-slate-800">
            {(
              [
                { id: 'preview', label: 'Aperçu' },
                { id: 'files', label: `Fichiers (${files.length})` },
                { id: 'editor', label: 'Éditeur' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setRightView(tab.id)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-lg transition-colors ${
                  rightView === tab.id
                    ? 'bg-gradient-to-r from-blue-600 to-violet-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <select
            value={preferredEngine}
            onChange={(e) => onChangeEngine(e.target.value as PreferredAiEngine)}
            className="px-2 py-1.5 text-[11px] bg-[#0A1022] border border-slate-800 rounded-xl text-emerald-300"
          >
            <option value="auto">ASSANE Auto</option>
            <option value="gemini">ASSANE Core</option>
            <option value="zai">ASSANE Flash</option>
          </select>

          {previewServer?.running && (
            <button
              type="button"
              onClick={() => void handleStopPreviewServer()}
              title="Arrêter le serveur d’aperçu"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300"
            >
              <Square className="w-3 h-3 text-amber-400" />
              <span>Stopper</span>
            </button>
          )}

          <button
            type="button"
            disabled={isRunning || publishingNow}
            onClick={() => {
              setPendingDeployCwd('.');
              setDeployConfirmNote(
                `Confirmez-vous la publication en ligne de « ${project.name} » (${files.length} fichier(s)) ?`
              );
              setDeployConfirmOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 text-white disabled:opacity-50"
          >
            {publishingNow ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Rocket className="w-3.5 h-3.5" />
            )}
            <span>Déployer</span>
          </button>
        </div>
      </div>

      {/* Main Compact 2-Column Layout matching user's screenshot */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-3 min-h-[560px]">
        {/* LEFT: Conversation + Live Agent Card + Collapsible Technical Details + Composer */}
        <div className="lg:col-span-5 flex flex-col gap-3 min-h-[520px]">
          <div className="flex-1 flex flex-col gap-3 overflow-y-auto pr-0.5">
            {/* User Prompt Bubble */}
            {lastPrompt ? (
              <div className="flex items-start gap-2.5">
                <div className="w-8 h-8 rounded-full bg-gradient-to-br from-blue-500 to-violet-600 flex items-center justify-center shrink-0">
                  <User className="w-4 h-4 text-white" />
                </div>
                <div className="flex-1 rounded-2xl bg-[#0C1329] border border-blue-500/20 px-4 py-2.5 text-sm text-slate-100 leading-relaxed">
                  {lastPrompt}
                </div>
              </div>
            ) : (
              <div className="rounded-2xl bg-[#0C1329] border border-blue-500/20 p-4 space-y-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-600 to-violet-600 flex items-center justify-center shrink-0">
                    <Sparkles className="w-5 h-5 text-white" />
                  </div>
                  <div>
                    <h2 className="text-sm font-bold text-white">ASSANE AI est prêt</h2>
                    <p className="text-xs text-slate-400">
                      Décrivez votre objectif : j’inspecte, modifie, teste, compile et lance l’aperçu réel.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    'Inspecte les fichiers du projet et résume l’architecture',
                    'Vérifie les erreurs et lance les tests du projet',
                    'Compile le projet et démarre le serveur d’aperçu',
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      disabled={isRunning}
                      onClick={() => void handleRunAgentPrompt(preset)}
                      className="px-2.5 py-1.5 rounded-xl bg-[#070B18] hover:bg-blue-950/60 border border-slate-800 hover:border-blue-500/40 text-[11px] text-slate-200 transition-colors text-left"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Live Agent Status Card with Real Progress Ring & 6-Stage Checklist */}
            {(isRunning || activities.length > 0 || finalReport) && (
              <div className="rounded-2xl bg-gradient-to-b from-[#0C1329] to-[#080D1D] border border-blue-500/25 p-4 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-600/30 to-violet-600/30 border border-blue-500/40 flex items-center justify-center shrink-0">
                      {isRunning ? (
                        <Loader2 className="w-5 h-5 text-blue-300 animate-spin" />
                      ) : finalReport?.status === 'failed' ? (
                        <XCircle className="w-5 h-5 text-rose-400" />
                      ) : (
                        <Sparkles className="w-5 h-5 text-blue-300" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-white truncate">
                        {isRunning
                          ? 'ASSANE AI travaille pour vous...'
                          : finalReport?.status === 'failed'
                            ? 'Exécution interrompue avec erreurs'
                            : finalReport?.status === 'cancelled'
                              ? 'Opération annulée'
                              : 'Tâche terminée'}
                      </h3>
                      <p className="text-xs text-slate-400 truncate">
                        {metrics.commandsExecuted > 0
                          ? `${metrics.commandsExecuted} commande(s) · ${metrics.createdFiles + metrics.modifiedFiles} fichier(s) mis à jour`
                          : 'Exécution réelle côté backend'}
                      </p>
                    </div>
                  </div>

                  {/* Real SVG Progress Ring */}
                  <div className="relative w-11 h-11 shrink-0 flex items-center justify-center">
                    <svg className="w-11 h-11 -rotate-90" viewBox="0 0 44 44">
                      <circle
                        cx="22"
                        cy="22"
                        r={ringRadius}
                        stroke="rgba(51,65,85,0.55)"
                        strokeWidth="3.5"
                        fill="none"
                      />
                      <circle
                        cx="22"
                        cy="22"
                        r={ringRadius}
                        stroke={finalReport?.status === 'failed' ? '#f43f5e' : '#3b82f6'}
                        strokeWidth="3.5"
                        strokeLinecap="round"
                        fill="none"
                        strokeDasharray={ringCircumference}
                        strokeDashoffset={ringOffset}
                        className="transition-all duration-300"
                      />
                    </svg>
                    <span className="absolute text-[10px] font-bold text-white tabular-nums">
                      {progressPct}%
                    </span>
                  </div>
                </div>

                {/* Vertical 6-Stage Checklist */}
                <div className="space-y-2">
                  {STAGES.map((st) => {
                    const s = stages[st.key];
                    return (
                      <div key={st.key} className="flex items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {s.status === 'success' ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                          ) : s.status === 'running' ? (
                            <Loader2 className="w-4 h-4 text-blue-400 animate-spin shrink-0" />
                          ) : s.status === 'error' ? (
                            <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                          ) : s.status === 'cancelled' ? (
                            <StopCircle className="w-4 h-4 text-amber-400 shrink-0" />
                          ) : (
                            <span className="w-4 h-4 rounded-full border border-slate-600 shrink-0" />
                          )}
                          <span
                            className={`truncate ${
                              s.status === 'pending'
                                ? 'text-slate-500'
                                : s.status === 'error'
                                  ? 'text-rose-200'
                                  : 'text-slate-100'
                            }`}
                          >
                            {st.label}
                          </span>
                        </div>
                        {s.detail && (
                          <span className="text-[10px] text-slate-400 truncate max-w-[140px]">
                            {s.detail}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Compact Real Activity List */}
                {activities.length > 0 && (
                  <div className="pt-2 border-t border-slate-800/80 space-y-1.5 max-h-36 overflow-y-auto">
                    {activities.slice(-8).map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 text-[11px]"
                      >
                        <span className="text-slate-300 truncate">{item.label}</span>
                        <span
                          className={`shrink-0 tabular-nums font-mono text-[10px] ${
                            item.status === 'error'
                              ? 'text-rose-400'
                              : item.status === 'success'
                                ? 'text-emerald-400'
                                : 'text-blue-300'
                          }`}
                        >
                          {item.durationMs !== undefined ? formatDuration(item.durationMs) : '...'}
                        </span>
                      </div>
                    ))}
                    <div ref={activityEndRef} />
                  </div>
                )}

                {/* Invisible Terminal: Collapsible Technical Details ONLY */}
                <div className="pt-2 border-t border-slate-800/80">
                  <button
                    type="button"
                    onClick={() => setDetailsOpen((v) => !v)}
                    className="w-full flex items-center justify-between px-3 py-1.5 rounded-xl bg-[#060A16] hover:bg-slate-900/90 border border-slate-800 text-[11px] font-medium text-slate-300"
                  >
                    <span>Détails techniques ({technicalLogs.length})</span>
                    {detailsOpen ? (
                      <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                    )}
                  </button>

                  {detailsOpen && (
                    <div className="mt-2 rounded-xl bg-[#050812] border border-slate-800/90 p-2.5 space-y-2 max-h-52 overflow-y-auto">
                      {technicalLogs.length === 0 ? (
                        <p className="text-[11px] text-slate-500">
                          Aucune opération technique enregistrée.
                        </p>
                      ) : (
                        technicalLogs.map((log) => (
                          <div
                            key={log.id}
                            className="font-mono text-[10px] space-y-0.5 pb-2 border-b border-slate-800/60 last:border-b-0 last:pb-0"
                          >
                            <div className="flex items-center justify-between gap-2 text-blue-300">
                              <span className="truncate">$ {log.command}</span>
                              <span className="text-slate-500 shrink-0 tabular-nums">
                                exit:{log.exitCode ?? '—'} · {formatDuration(log.durationMs)}
                              </span>
                            </div>
                            {log.stdout && (
                              <pre className="whitespace-pre-wrap break-words text-emerald-300/90 max-h-24 overflow-y-auto">
                                {log.stdout}
                              </pre>
                            )}
                            {log.stderr && (
                              <pre className="whitespace-pre-wrap break-words text-rose-300 max-h-24 overflow-y-auto">
                                {log.stderr}
                              </pre>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>

                {/* Assistant summary text */}
                {assistantText && (
                  <div className="pt-2 border-t border-slate-800/80 text-xs text-slate-200 leading-relaxed whitespace-pre-wrap max-h-40 overflow-y-auto">
                    {assistantText}
                  </div>
                )}
              </div>
            )}

            {/* Error Banner */}
            {workspaceError && (
              <div className="p-3 rounded-xl bg-rose-950/50 border border-rose-700/60 flex items-start gap-2 text-xs text-rose-200">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span className="flex-1">{workspaceError}</span>
                <button
                  type="button"
                  onClick={() => setWorkspaceError(null)}
                  className="text-rose-300 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Real Completion Card */}
            {finalReport && (
              <div
                className={`rounded-2xl border p-3.5 flex items-center justify-between gap-3 ${
                  finalReport.status === 'failed'
                    ? 'bg-rose-950/30 border-rose-500/40'
                    : finalReport.status === 'cancelled'
                      ? 'bg-amber-950/30 border-amber-500/40'
                      : 'bg-gradient-to-r from-emerald-950/40 to-[#0C1329] border-emerald-500/40'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {finalReport.status === 'failed' ? (
                    <XCircle className="w-5 h-5 text-rose-400 shrink-0" />
                  ) : finalReport.status === 'cancelled' ? (
                    <StopCircle className="w-5 h-5 text-amber-400 shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white truncate">
                      {finalReport.status === 'failed'
                        ? 'Erreurs détectées'
                        : finalReport.status === 'cancelled'
                          ? 'Exécution annulée'
                          : 'Projet prêt !'}
                    </div>
                    <div className="text-[11px] text-slate-400 truncate">
                      Build: {finalReport.buildStatus} · Tests: {finalReport.testsPassed}/{finalReport.testsFailed} · {finalReport.engineUsed}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (effectiveLiveUrl && finalReport.deployStatus === 'deployed') {
                      window.open(effectiveLiveUrl, '_blank', 'noopener,noreferrer');
                    } else if (previewServer?.proxyUrl) {
                      setRightView('preview');
                    } else {
                      setRightView('preview');
                      if (effectiveLiveUrl) onOpenHosting();
                    }
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white shrink-0"
                >
                  <span>Voir le projet</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Bottom Prompt Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleRunAgentPrompt(prompt);
            }}
            className="rounded-2xl bg-[#0C1329] border border-blue-500/30 p-2 flex items-center gap-2"
          >
            <Sparkles className="w-4 h-4 text-violet-400 shrink-0 ml-1.5" />
            <input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              disabled={isRunning}
              placeholder="Décrivez ce que vous voulez..."
              className="flex-1 bg-transparent text-sm text-white placeholder:text-slate-500 focus:outline-none min-w-0"
            />
            {isRunning && activeRunId ? (
              <button
                type="button"
                onClick={() => void handleCancelRun()}
                title="Annuler l’opération"
                className="p-2 rounded-xl bg-rose-600/25 hover:bg-rose-600/35 border border-rose-500/50 text-rose-200 shrink-0"
              >
                <StopCircle className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={isRunning || !prompt.trim()}
                className="p-2 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 disabled:opacity-50 text-white shrink-0"
              >
                <Send className="w-4 h-4" />
              </button>
            )}
          </form>
        </div>

        {/* RIGHT: Live Preview (default) OR On-Demand Files Explorer OR Code Editor */}
        <div className="lg:col-span-7 flex flex-col min-h-[520px]">
          {rightView === 'files' ? (
            <section className="flex-1 flex flex-col rounded-2xl bg-[#0A1022] border border-blue-500/25 overflow-hidden">
              <div className="px-3.5 py-2.5 border-b border-slate-800/80 flex items-center justify-between gap-2 bg-[#0D152B]">
                <div className="flex items-center gap-2 min-w-0">
                  <Folder className="w-4 h-4 text-blue-400 shrink-0" />
                  <span className="text-xs font-semibold text-white truncate">
                    Fichiers du projet ({files.length})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setRightView('preview')}
                  className="p-1 text-slate-400 hover:text-white rounded-md hover:bg-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-2.5 border-b border-slate-800/70">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={treeSearch}
                    onChange={(e) => setTreeSearch(e.target.value)}
                    placeholder="Rechercher un fichier..."
                    className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-[#050914] border border-slate-800 rounded-lg text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500/60"
                  />
                </div>
              </div>
              <div className="flex-1 overflow-y-auto p-2.5 space-y-0.5">
                {tree.length === 0 ? (
                  <div className="py-12 px-3 text-center text-xs text-slate-500 space-y-1">
                    <FilePlus2 className="w-5 h-5 mx-auto text-slate-600" />
                    <p>Aucun fichier trouvé dans le workspace.</p>
                  </div>
                ) : (
                  renderTreeNodes(tree)
                )}
              </div>
            </section>
          ) : rightView === 'editor' ? (
            <section className="flex-1 flex flex-col rounded-2xl bg-[#070B18] border border-blue-500/25 overflow-hidden">
              <div className="flex items-center justify-between gap-2 border-b border-slate-800/90 bg-[#0D152B] px-2 py-1.5">
                <div className="flex items-center gap-1 overflow-x-auto min-w-0">
                  {openTabs.length === 0 ? (
                    <span className="text-xs text-slate-500 px-2 py-1">Aucun fichier ouvert</span>
                  ) : (
                    openTabs.map((tabPath) => {
                      const shortName = tabPath.split('/').pop() || tabPath;
                      const active = tabPath === activeTabPath;
                      return (
                        <div
                          key={tabPath}
                          onClick={() => openFileTab(tabPath, 'view')}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs cursor-pointer shrink-0 border ${
                            active
                              ? 'bg-[#070B18] border-blue-500/50 text-white'
                              : 'bg-transparent border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
                          }`}
                        >
                          <Code2 className="w-3 h-3 text-sky-400" />
                          <span className="font-mono text-[11px]">{shortName}</span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              closeTab(tabPath);
                            }}
                            className="text-slate-500 hover:text-white"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>

                {activeFile && (
                  <div className="flex items-center gap-1 shrink-0">
                    {activeDiff && (
                      <button
                        type="button"
                        onClick={() => setEditorMode(editorMode === 'diff' ? 'view' : 'diff')}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-semibold border ${
                          editorMode === 'diff'
                            ? 'bg-violet-600/30 border-violet-500/50 text-violet-200'
                            : 'bg-[#050914] border-slate-800 text-slate-300'
                        }`}
                      >
                        <GitCompareArrows className="w-3 h-3" />
                        <span>Diff</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setEditorMode(editorMode === 'edit' ? 'view' : 'edit')}
                      className="px-2 py-1 rounded-md text-[10px] font-semibold border bg-[#050914] border-slate-800 text-slate-300"
                    >
                      {editorMode === 'edit' ? 'Coloré' : 'Éditer'}
                    </button>
                    {editorMode === 'edit' && (
                      <button
                        type="button"
                        disabled={savingFile}
                        onClick={() => void handleSaveCurrentFile()}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] font-semibold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50"
                      >
                        <Save className="w-3 h-3" />
                        <span>{savingFile ? '...' : 'Sauvegarder'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setRightView('files')}
                      title="Ouvrir l’explorateur"
                      className="p-1 text-slate-400 hover:text-white rounded-md"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>

              <div className="flex-1 overflow-auto font-mono text-[12px] leading-relaxed">
                {!activeFile ? (
                  <div className="h-full flex items-center justify-center p-6 text-center text-xs text-slate-500">
                    Ouvrez l’onglet Fichiers pour sélectionner un fichier.
                  </div>
                ) : editorMode === 'edit' ? (
                  <textarea
                    value={codeDraft}
                    onChange={(e) => setCodeDraft(e.target.value)}
                    spellCheck={false}
                    className="w-full h-full min-h-[420px] p-4 bg-[#070B18] text-slate-100 resize-none focus:outline-none font-mono text-[12px] leading-relaxed"
                  />
                ) : editorMode === 'diff' && activeDiff ? (
                  <div className="divide-y divide-slate-800/40">
                    {diffLines.map((dl, idx) => (
                      <div
                        key={idx}
                        className={`px-3 py-0.5 whitespace-pre-wrap break-all flex gap-3 ${
                          dl.type === 'add'
                            ? 'bg-emerald-950/50 text-emerald-200'
                            : dl.type === 'del'
                              ? 'bg-rose-950/50 text-rose-200 line-through opacity-80'
                              : 'text-slate-400'
                        }`}
                      >
                        <span className="w-4 shrink-0 select-none text-center font-bold">
                          {dl.type === 'add' ? '+' : dl.type === 'del' ? '-' : ' '}
                        </span>
                        <span className="flex-1">{dl.text || ' '}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="py-2 min-w-max">
                    {codeLines.map((line, i) => (
                      <div key={i} className="flex px-3 hover:bg-slate-800/30">
                        <span className="w-10 pr-3 text-right text-slate-600 select-none shrink-0 tabular-nums">
                          {i + 1}
                        </span>
                        <span className="whitespace-pre">{highlightLineTokens(line, i)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          ) : (
            <LivePreviewPane
              projectName={project.name}
              slug={project.slug}
              files={files}
              branding={branding}
              liveUrl={effectiveLiveUrl || undefined}
              previewServerUrl={previewServer?.running ? previewServer.proxyUrl : null}
              previewServerPort={previewServer?.running ? previewServer.port : null}
            />
          )}
        </div>
      </div>

      {/* Explicit Deploy Confirmation Modal */}
      {deployConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75">
          <div className="max-w-md w-full rounded-2xl bg-[#0A1022] border border-amber-500/50 p-5 space-y-4">
            <div className="flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-bold text-white">Confirmation de déploiement requise</h3>
                <p className="text-xs text-slate-300 mt-1">{deployConfirmNote}</p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeployConfirmOpen(false)}
                className="px-3.5 py-2 text-xs font-medium rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmPublish()}
                className="px-3.5 py-2 text-xs font-semibold rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 text-white"
              >
                Confirmer et publier
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
