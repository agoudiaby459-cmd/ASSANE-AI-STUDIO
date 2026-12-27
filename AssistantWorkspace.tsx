import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  ArrowUp,
  Check,
  Cloud,
  Code2,
  Copy,
  Database,
  ExternalLink,
  Eye,
  FolderTree,
  Globe,
  History,
  LayoutDashboard,
  Loader2,
  MessageSquare,
  MessageSquarePlus,
  Paperclip,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  SearchCheck,
  Sparkles,
  Terminal,
  Trash2,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react';
import AgentStepsFeed, {
  type AgentStep,
  describeToolCall,
  describeToolResult,
  loadStepsForMessage,
  saveStepsForMessage,
} from './AgentStepsFeed.tsx';
import type {
  ChatMessage,
  CollaborativeMissionDoc,
  CollaborativeMissionTaskDoc,
  Conversation,
  PreferredAiEngine,
  Project,
  ProjectBranding,
  ProjectFile,
  ProjectTable,
} from '../types.ts';
import { getAuthHeaders } from '../lib/firebase.ts';
import {
  listCollaborativeMissionDocs,
  saveCollaborativeMissionDoc,
} from '../lib/firestoreService.ts';
import { FileTreeExplorer } from './FileTreeExplorer.tsx';
import { LivePreviewPane } from './LivePreviewPane.tsx';
import { SyntaxCodeEditor } from './SyntaxCodeEditor.tsx';
import {
  isLoopCompatibleFile,
  runHiddenIframeProbe,
  saveLoopProject,
  validateLoopProject,
  type LoopTraceEvent,
} from '../lib/autonomousLoop.ts';
import { type PreviewBridgeController } from '../lib/previewBridge.ts';
import {
  runStudioQaLoop,
  type QaBadgeKind,
  type QaJournalEvent,
} from '../lib/studioAgentLoop.ts';
import { seedStarterTemplate } from '../lib/starterTemplate.ts';
import { consumeSseStream } from '../lib/sseClient.ts';
import {
  CollaborativeMissionPanel,
  type CollabMissionHistoryItem,
  type CollabReportView,
  type CollabTaskStatus,
  type CollabTaskView,
  type PlaywrightInspectView,
} from './CollaborativeMissionPanel.tsx';

function inferLangForStarter(filePath: string): string {
  const ext = (filePath.split('.').pop() || '').toLowerCase();
  if (ext === 'tsx' || ext === 'ts') return 'typescript';
  if (ext === 'jsx' || ext === 'js' || ext === 'mjs' || ext === 'cjs') return 'javascript';
  if (ext === 'html' || ext === 'htm') return 'html';
  if (ext === 'css') return 'css';
  if (ext === 'json') return 'json';
  return 'plaintext';
}

function getQaBadgeMeta(kind: QaBadgeKind): { icon: string; className: string } {
  switch (kind) {
    case 'write':
    case 'edit':
      return { icon: '📝', className: 'bg-indigo-50 border-indigo-200 text-indigo-900' };
    case 'exec':
      return { icon: '⚙️', className: 'bg-sky-50 border-sky-200 text-sky-900' };
    case 'test':
      return { icon: '🧪', className: 'bg-violet-50 border-violet-200 text-violet-900' };
    case 'inspect':
      return { icon: '🔍', className: 'bg-cyan-50 border-cyan-200 text-cyan-900' };
    case 'vision':
      return { icon: '👁️', className: 'bg-fuchsia-50 border-fuchsia-200 text-fuchsia-900' };
    case 'fallback':
      return { icon: '⚡', className: 'bg-yellow-50 border-yellow-300 text-yellow-950' };
    case 'fix':
      return { icon: '🛠️', className: 'bg-amber-50 border-amber-200 text-amber-900' };
    case 'ok':
      return { icon: '✅', className: 'bg-emerald-50 border-emerald-200 text-emerald-900' };
    case 'error':
      return { icon: '❌', className: 'bg-rose-50 border-rose-200 text-rose-900' };
    default:
      return { icon: '💭', className: 'bg-white border-slate-200 text-slate-700' };
  }
}

function cleanAiText(raw: string): string {
  return raw
    .replace(/```[a-zA-Z0-9_-]*\n?/g, '')
    .replace(/```/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/__([^_\n]+)__/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/~~([^~\n]+)~~/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/^\s*[-*•●▸▹►✓✗✔✘]\s+/gm, '')
    .replace(/^\s*>\s+/gm, '')
    .replace(/[✓✗✔✘▸▹►●★☆✨🚀🔥💡🎯✅❌⚡🛠️📦📁📄]/g, '')
    .replace(/[—–]/g, '-')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

interface TechnicalEntry {
  id: string;
  kind: 'cmd' | 'ok' | 'err' | 'stderr' | 'fix' | 'retry' | 'info';
  text: string;
  timestamp: string;
  exitCode?: number | null;
  durationMs?: number;
}

interface AssistantWorkspaceProps {
  userId?: string;
  project: Project;
  projects?: Project[];
  onSelectProject?: (projectId: string) => void;
  onOpenProjectsManager?: () => void;
  files: ProjectFile[];
  tables: ProjectTable[];
  branding: ProjectBranding | null;
  conversations: Conversation[];
  activeConversationId: string;
  messages: ChatMessage[];
  preferredEngine: PreferredAiEngine;
  autoTestOnGenerate: boolean;
  onChangeEngine?: (engine: PreferredAiEngine) => void;
  onGeneratingChange?: (generating: boolean) => void;
  onSelectConversation: (convId: string) => void;
  onNewConversation: () => Promise<string>;
  onRenameConversation: (convId: string, title: string) => Promise<void>;
  onDeleteConversation: (convId: string) => Promise<void>;
  onOpenFullHistory: () => void;
  onOpenFullDeploy: () => void;
  onSaveFileInline: (path: string, language: string, content: string) => Promise<void>;
  onAppendMessage: (
    convId: string,
    msg: { role: 'user' | 'assistant' | 'system'; agent: string; content: string; artifactsCount: number }
  ) => Promise<ChatMessage | void>;
  onQuickPublish?: () => Promise<void>;
  onExportGitHub?: () => Promise<void>;
  onDeployCloudflare?: (
    overrideSlug?: string
  ) => Promise<{ ok: boolean; url?: string; slug?: string; error?: string }>;
  onRenameProjectSite?: (newName: string, newSlug: string) => Promise<void>;
  deployBusy?: boolean;
  onQuickBackup?: (label: string) => Promise<void>;
  onRecordToolOperation?: (op: {
    kind: 'build' | 'test' | 'deploy' | 'terminal' | 'snapshot';
    status: 'success' | 'error';
    summary: string;
    logs: string;
  }) => Promise<void>;
  initialPrompt?: string;
  onClearInitialPrompt?: () => void;
}

type LiveLogEntry = {
  id: string;
  kind: 'speech' | 'file' | 'cmd' | 'cmd_ok' | 'cmd_err' | 'fix' | 'retry' | 'inspect';
  text: string;
  filePath?: string;
};

type WorkingFile = {
  path: string;
  language: string;
  content: string;
};

type WrittenFileLine = {
  path: string;
  action: 'created' | 'updated';
};

interface AgentMemoryState {
  projectSummary: string;
  architectureNotes: string;
  facts: string[];
  verifiedWorking: string[];
  knownIssues: string[];
  missingItems: string[];
  updatedAt: string;
}

interface AgentCheckpointState {
  runId: string;
  prompt: string;
  status: 'running' | 'paused' | 'error' | 'completed' | 'cancelled' | 'needs_confirmation';
  turn: number;
  engineUsed: string;
  lastError?: string;
  createdFiles: string[];
  modifiedFiles: string[];
  updatedAt: string;
}


async function resizeImageToDataUrl(file: File, maxSide: number): Promise<string> {
  const original = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Lecture de l’image impossible.'));
    reader.readAsDataURL(file);
  });
  if (file.type === 'image/gif') return original;
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Image illisible.'));
    el.src = original;
  });
  const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
  if (scale === 1 && file.size < 1_500_000) return original;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return original;
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.85);
}

export function AssistantWorkspace({
  userId,
  project,
  projects = [],
  onSelectProject,
  onOpenProjectsManager,
  files,
  tables,
  branding,
  conversations,
  activeConversationId,
  messages,
  preferredEngine,
  onChangeEngine,
  onGeneratingChange,
  onSelectConversation,
  onNewConversation,
  onRenameConversation,
  onDeleteConversation,
  onOpenFullHistory,
  onOpenFullDeploy,
  onSaveFileInline,
  onAppendMessage,
  onQuickPublish,
  onExportGitHub,
  onDeployCloudflare,
  onRenameProjectSite,
  deployBusy = false,
  onRecordToolOperation,
  initialPrompt,
  onClearInitialPrompt,
}: AssistantWorkspaceProps) {
  const [prompt, setPrompt] = useState('');
  const [attachedContext, setAttachedContext] = useState<{ name: string; content: string } | null>(null);
  const [leftTab, setLeftTab] = useState<'chat' | 'explorer' | 'history'>('chat');

  // Code preview is ONLY visible when user explicitly clicks a file that AI is coding or has coded
  const [inspectedFilePath, setInspectedFilePath] = useState<string | null>(null);
  const [rightMode, setRightMode] = useState<'preview' | 'code' | 'terminal' | 'database'>('preview');
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [codeDraft, setCodeDraft] = useState<string>('');
  const [savingCode, setSavingCode] = useState(false);

  // AI modes: Agent autonome (Mission QA), Équipe collaborative (DAG multi-agents) and Discussion
  const [executionMode, setExecutionMode] = useState<'mission-qa' | 'collaborative' | 'chat'>('mission-qa');
  const [collabTasks, setCollabTasks] = useState<CollabTaskView[]>([]);
  const [collabReport, setCollabReport] = useState<CollabReportView | null>(null);
  const [collabInstalledRuntimes, setCollabInstalledRuntimes] = useState<string[]>([]);
  const [collabMissingRuntimes, setCollabMissingRuntimes] = useState<string[]>([]);
  const [collabPlaywrightAvailable, setCollabPlaywrightAvailable] = useState<boolean | null>(null);
  const [collabPlaywrightResult, setCollabPlaywrightResult] = useState<PlaywrightInspectView | null>(null);
  const [collabDetectedStack, setCollabDetectedStack] = useState<string[]>([]);
  const [collabFilesChanged, setCollabFilesChanged] = useState<string[]>([]);
  const [missionHistoryDocs, setMissionHistoryDocs] = useState<CollaborativeMissionDoc[]>([]);
  const [missionHistoryItems, setMissionHistoryItems] = useState<CollabMissionHistoryItem[]>([]);
  const collabAbortRef = useRef<AbortController | null>(null);
  const [loopEvents, setLoopEvents] = useState<LoopTraceEvent[]>([]);
  const [qaEvents, setQaEvents] = useState<QaJournalEvent[]>([]);
  const bridgeRef = useRef<PreviewBridgeController | null>(null);
  const recompilePreviewRef = useRef<((overrideFiles?: Record<string, string>) => Promise<void>) | null>(null);
  const qaAbortRef = useRef<AbortController | null>(null);
  const handleBridgeReady = useCallback((ctrl: PreviewBridgeController | null) => {
    bridgeRef.current = ctrl;
  }, []);
  const handleRegisterRecompile = useCallback(
    (fn: ((overrideFiles?: Record<string, string>) => Promise<void>) | null) => {
      recompilePreviewRef.current = fn;
    },
    []
  );
  const [cfPrompt, setCfPrompt] = useState<'idle' | 'ask-publish' | 'publishing' | 'ask-rename' | 'done'>('idle');
  const [cfPublishedUrl, setCfPublishedUrl] = useState('');
  const [cfNameDraft, setCfNameDraft] = useState('');
  const [cfSlugDraft, setCfSlugDraft] = useState('');
  const [cfError, setCfError] = useState<string | null>(null);
  const [cfBusy, setCfBusy] = useState(false);
  const [previewServer, setPreviewServer] = useState<{
    running: boolean;
    proxyUrl: string | null;
    port: number | null;
  } | null>(null);
  const [terminalLines, setTerminalLines] = useState<TechnicalEntry[]>([]);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [pendingDeployConfirm, setPendingDeployConfirm] = useState<{
    message: string;
    cwd: string;
  } | null>(null);

  const [generating, setGenerating] = useState(false);
  const [streamingFiles, setStreamingFiles] = useState<WorkingFile[]>([]);
  const [liveEntries, setLiveEntries] = useState<LiveLogEntry[]>([]);
  const [liveSteps, setLiveSteps] = useState<AgentStep[]>([]);
  const liveStepsRef = useRef<AgentStep[]>([]);
  const updateLiveSteps = (fn: (prev: AgentStep[]) => AgentStep[]) => {
    liveStepsRef.current = fn(liveStepsRef.current);
    setLiveSteps(liveStepsRef.current);
  };
  const [stepsByMessage, setStepsByMessage] = useState<Record<string, AgentStep[]>>({});
  const [writtenFilesHistory, setWrittenFilesHistory] = useState<WrittenFileLine[]>([]);
  const [forcePreviewOpen, setForcePreviewOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [historySearch, setHistorySearch] = useState('');
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [runningTool, setRunningTool] = useState<string | null>(null);
  const [agentMemory, setAgentMemory] = useState<AgentMemoryState | null>(null);
  const [agentCheckpoint, setAgentCheckpoint] = useState<AgentCheckpointState | null>(null);
  const [canResume, setCanResume] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // During generation, show files currently coded/streamed; after completion, show saved project files
  const activeFilesList: WorkingFile[] = generating
    ? streamingFiles
    : files.map((f) => ({ path: f.path, language: f.language, content: f.content }));

  const inspectedFile = inspectedFilePath
    ? activeFilesList.find((f) => f.path === inspectedFilePath) ||
      files.find((f) => f.path === inspectedFilePath) ||
      null
    : null;

  // Web preview MUST NOT appear while AI is working or when 0 files exist
  const canShowWebApkPreview = !generating && files.length > 0;
  // Empty calm hero when starting fresh with no messages and no open side panel
  const isHeroEmptyState =
    leftTab === 'chat' &&
    messages.length === 0 &&
    !generating &&
    !inspectedFile &&
    !terminalOpen &&
    !forcePreviewOpen;
  // Right panel fills in automatically after work begins/finishes or when user clicks a file/details
  const showRightPanel =
    !isHeroEmptyState && (canShowWebApkPreview || Boolean(inspectedFile) || terminalOpen);

  const pushTerminalLine = (
    kind: TechnicalEntry['kind'],
    text: string,
    extra?: { exitCode?: number | null; durationMs?: number }
  ) => {
    setTerminalLines((prev) => [
      ...prev.slice(-240),
      {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        kind,
        text,
        timestamp: new Date().toISOString(),
        exitCode: extra?.exitCode,
        durationMs: extra?.durationMs,
      },
    ]);
  };

  useEffect(() => {
    if (initialPrompt) {
      setPrompt(initialPrompt);
      onClearInitialPrompt?.();
    }
  }, [initialPrompt, onClearInitialPrompt]);

  useEffect(() => {
    onGeneratingChange?.(generating);
  }, [generating, onGeneratingChange]);

  const loadAgentMemoryAndCheckpoint = async (pid: string) => {
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch(`/api/agent-tools/memory/${encodeURIComponent(pid)}`, { headers });
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        memory?: AgentMemoryState | null;
        checkpoint?: AgentCheckpointState | null;
      };
      setAgentMemory(data.memory || null);
      const cp = data.checkpoint || null;
      setAgentCheckpoint(cp);
      setCanResume(Boolean(cp && cp.status !== 'completed'));
    } catch {
      // Ignore silent memory prefetch failure
    }
  };

  const applyMissionToPanel = useCallback((doc: CollaborativeMissionDoc) => {
    setCollabInstalledRuntimes(doc.installedRuntimes || []);
    setCollabMissingRuntimes(doc.missingRuntimes || []);
    setCollabPlaywrightAvailable(Boolean(doc.playwrightAvailable));
    setCollabDetectedStack(Array.isArray(doc.detectedStack) ? doc.detectedStack : []);
    setCollabPlaywrightResult(null);
    setCollabFilesChanged([]);
    setCollabTasks(
      (doc.tasks || []).map((t) => ({
        id: t.id,
        role: t.role,
        label: t.label || t.role,
        description: t.description || '',
        readOnly: Boolean(t.readOnly),
        dependsOn: Array.isArray(t.dependsOn) ? t.dependsOn : [],
        status: t.status,
        summary: t.summary,
        error: t.error,
        blockedBy: t.blockedBy,
        durationMs: t.durationMs,
        subEvents: [],
      }))
    );
    setCollabReport({
      runId: doc.missionId,
      status: doc.status === 'running' ? 'partial' : doc.status,
      summary: doc.summary || '',
      installedRuntimes: doc.installedRuntimes || [],
      missingRuntimes: doc.missingRuntimes || [],
      playwrightAvailable: Boolean(doc.playwrightAvailable),
      executedChecks: doc.executedChecks || [],
      untestedOrBlocked: doc.untestedOrBlocked || [],
      deployConfirmationRequired: true,
      totalDurationMs: doc.totalDurationMs || 0,
      repairAttempts: doc.repairAttempts || 0,
      resumedFrom: doc.resumedFrom,
    });
  }, []);

  const loadMissionHistory = useCallback(async (pid: string) => {
    const mergedDocs = new Map<string, CollaborativeMissionDoc>();
    const sources = new Map<string, 'firestore' | 'server' | 'both'>();

    if (userId) {
      try {
        const fsDocs = await listCollaborativeMissionDocs(userId, pid, 15);
        for (const d of fsDocs) {
          mergedDocs.set(d.missionId, d);
          sources.set(d.missionId, 'firestore');
        }
      } catch {
        // Fallback silently to server API if Firestore read is unavailable
      }
    }

    try {
      const headers = await getAuthHeaders();
      const resp = await fetch(`/api/agent-tools/missions/${encodeURIComponent(pid)}`, { headers });
      if (resp.ok) {
        const data = (await resp.json()) as {
          missions?: Array<{
            missionId: string;
            projectId: string;
            userRequest: string;
            status: CollaborativeMissionDoc['status'];
            summary: string;
            detectedStack?: string[];
            installedRuntimes?: string[];
            missingRuntimes?: string[];
            playwrightAvailable?: boolean;
            tasks?: Array<{
              id: string;
              role: string;
              title?: string;
              objective?: string;
              readOnly?: boolean;
              dependsOn?: string[];
              status: CollaborativeMissionTaskDoc['status'];
              summary?: string;
              error?: string;
              durationMs?: number;
            }>;
            failedTasks?: string[];
            blockedTasks?: string[];
            repairAttempts?: number;
            resumedFrom?: string;
            updatedAt?: string;
          }>;
        };
        for (const m of data.missions || []) {
          const prevSource = sources.get(m.missionId);
          if (prevSource === 'firestore') {
            sources.set(m.missionId, 'both');
            continue;
          }
          const normalized: CollaborativeMissionDoc = {
            missionId: m.missionId,
            ownerId: userId || '',
            projectId: m.projectId || pid,
            userRequest: m.userRequest || '',
            status: m.status,
            summary: m.summary || '',
            detectedStack: m.detectedStack || [],
            installedRuntimes: m.installedRuntimes || [],
            missingRuntimes: m.missingRuntimes || [],
            playwrightAvailable: Boolean(m.playwrightAvailable),
            tasks: (m.tasks || []).map((t) => ({
              id: t.id,
              role: t.role,
              label: t.title || t.role,
              description: t.objective || '',
              readOnly: Boolean(t.readOnly),
              dependsOn: t.dependsOn || [],
              status: t.status,
              summary: t.summary,
              error: t.error,
              durationMs: t.durationMs,
            })),
            failedTasks: m.failedTasks || [],
            blockedTasks: m.blockedTasks || [],
            executedChecks: [],
            untestedOrBlocked: [],
            repairAttempts: m.repairAttempts || 0,
            totalDurationMs: 0,
            resumedFrom: m.resumedFrom,
            updatedAt: m.updatedAt,
          };
          mergedDocs.set(m.missionId, normalized);
          sources.set(m.missionId, 'server');
        }
      }
    } catch {
      // Ignore server fallback failure
    }

    const docs = Array.from(mergedDocs.values());
    setMissionHistoryDocs(docs);
    setMissionHistoryItems(
      docs.map((d) => ({
        missionId: d.missionId,
        userRequest: d.userRequest,
        status: d.status,
        summary: d.summary,
        totalDurationMs: d.totalDurationMs,
        source: sources.get(d.missionId) || 'server',
      }))
    );
    if (docs.length > 0 && !collabAbortRef.current) {
      applyMissionToPanel(docs[0]);
    }
  }, [userId, applyMissionToPanel]);

  useEffect(() => {
    setError(null);
    setInspectedFilePath(null);
    setStreamingFiles([]);
    setWrittenFilesHistory([]);
    setForcePreviewOpen(false);
    setPreviewServer(null);
    setAgentMemory(null);
    setAgentCheckpoint(null);
    setCanResume(false);
    setLoopEvents([]);
    setCollabTasks([]);
    setCollabReport(null);
    setCollabPlaywrightResult(null);
    setCollabDetectedStack([]);
    setCollabFilesChanged([]);
    setMissionHistoryDocs([]);
    setMissionHistoryItems([]);
    setCfPrompt('idle');
    setCfPublishedUrl('');
    setCfNameDraft(project.name);
    setCfSlugDraft(project.slug);
    setCfError(null);
    void loadAgentMemoryAndCheckpoint(project.id);
    void loadMissionHistory(project.id);
  }, [project.id, loadMissionHistory]);

  useEffect(() => {
    if (inspectedFile) {
      setCodeDraft(inspectedFile.content);
    }
  }, [inspectedFile?.path, inspectedFile?.content]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, liveEntries.length, generating]);

  const pushLiveEntry = (kind: LiveLogEntry['kind'], text: string, filePath?: string) => {
    setLiveEntries((prev) => [
      ...prev,
      { id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, kind, text, filePath },
    ]);
  };

  const handleClickFileToInspect = (filePath: string) => {
    if (inspectedFilePath === filePath && rightMode === 'code') {
      setInspectedFilePath(null);
      if (canShowWebApkPreview) setRightMode('preview');
      return;
    }
    setInspectedFilePath(filePath);
    setRightMode('code');
  };

  const handleAttachFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.type.startsWith('image/')) {
      // L'image est réduite, enregistrée dans uploads/ du projet puis ANALYSÉE par la vision :
      // l'IA reçoit sa description et peut la revoir avec workspace_view_image.
      setAttachedContext({ name: file.name, content: `[Analyse de l'image ${file.name} en cours...]` });
      e.target.value = '';
      try {
        const dataUrl = await resizeImageToDataUrl(file, 1600);
        const headers = await getAuthHeaders();
        const resp = await fetch('/api/agent-tools/upload-image', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ projectId: project.id, fileName: file.name, dataUrl }),
        });
        const data = (await resp.json().catch(() => ({}))) as {
          path?: string;
          description?: string;
          visionError?: string;
          error?: string;
        };
        if (!resp.ok || !data.path) throw new Error(data.error || `HTTP ${resp.status}`);
        setAttachedContext({
          name: file.name,
          content:
            `[Image jointe par l'utilisateur : ${file.name}, enregistrée dans le workspace sous ${data.path}. ` +
            `Regarde-la avec workspace_view_image (path: "${data.path}") si tu as besoin de détails.]\n` +
            (data.description
              ? `[Description de l'image par ASSANE Vision]\n${data.description.slice(0, 4000)}`
              : `[Analyse visuelle indisponible : ${data.visionError || 'erreur inconnue'}]`),
        });
      } catch (err) {
        setAttachedContext({
          name: file.name,
          content: `[Image jointe : ${file.name} — échec de l'envoi (${err instanceof Error ? err.message : 'erreur'}). L'IA ne peut pas la voir.]`,
        });
      }
      return;
    } else {
      const text = await file.text();
      setAttachedContext({
        name: file.name,
        content: `[Contenu du fichier ${file.name}]\n${text.slice(0, 6000)}`,
      });
    }
    e.target.value = '';
  };

  const handleSaveInlineCode = async () => {
    if (!inspectedFile || generating) return;
    setSavingCode(true);
    try {
      await onSaveFileInline(inspectedFile.path, inspectedFile.language, codeDraft);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur sauvegarde du fichier.');
    } finally {
      setSavingCode(false);
    }
  };

  const handleCopyMessage = async (msgId: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMsgId(msgId);
      setTimeout(() => {
        setCopiedMsgId((curr) => (curr === msgId ? null : curr));
      }, 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleRunAgentTool = async (
    tool: 'analyze' | 'install-deps' | 'test' | 'build' | 'deploy' | 'verify'
  ) => {
    if (generating || runningTool) return;
    setRunningTool(tool);
    setTerminalOpen(true);
    setRightMode('terminal');
    pushTerminalLine('cmd', `Exécution outil : ${tool}`);
    try {
      if (tool === 'deploy' && onQuickPublish) {
        await onQuickPublish();
        const msg = `Application « ${project.name} » publiée et vérifiée en ligne.`;
        pushTerminalLine('ok', msg);
        return;
      }

      const headers = await getAuthHeaders();
      const resp = await fetch('/api/agent/tool', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          tool,
          projectId: project.id,
          projectName: project.name,
          slug: project.slug,
          files: files.map((f) => ({ path: f.path, content: f.content })),
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || `Échec de l’outil ${tool}.`);
      }

      if (tool === 'analyze' && data.report) {
        const r = data.report;
        const warns = Array.isArray(r.warnings) && r.warnings.length > 0 ? `\n• ${r.warnings.join('\n• ')}` : '\nAucun avertissement détecté.';
        const detail = `${r.fileCount} fichier(s), ${r.totalLines} ligne(s), ${Math.round(r.totalBytes / 1024)} Ko.${warns}`;
        pushTerminalLine('ok', detail);
        await onRecordToolOperation?.({ kind: 'terminal', status: 'success', summary: 'Analyse autonome du projet', logs: detail });
      } else if (tool === 'verify' && data.health) {
        const h = data.health;
        pushTerminalLine(h.online ? 'ok' : 'err', h.message);
        await onRecordToolOperation?.({ kind: 'test', status: h.online ? 'success' : 'error', summary: 'Vérification HTTP site hébergé', logs: h.message });
      } else {
        const ok = Boolean(data.ok);
        const detail = String(data.stdout || data.stderr || data.message || (ok ? 'Terminé.' : 'Échec.')).slice(0, 1200);
        const labels: Record<string, string> = {
          'install-deps': 'Installation dépendances',
          test: 'Tests DOM & syntaxe',
          build: 'Compilation du projet',
          deploy: 'Déploiement',
        };
        pushTerminalLine(ok ? 'ok' : 'err', detail);
        const kind = tool === 'build' ? 'build' : tool === 'test' ? 'test' : tool === 'deploy' ? 'deploy' : 'terminal';
        await onRecordToolOperation?.({ kind, status: ok ? 'success' : 'error', summary: labels[tool] || tool, logs: detail });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur exécution outil autonome.';
      pushTerminalLine('err', msg);
    } finally {
      setRunningTool(null);
    }
  };

  const handleCancelActiveRun = async () => {
    if (!activeRunId) return;
    try {
      const headers = await getAuthHeaders();
      await fetch('/api/agent-tools/cancel', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId: activeRunId }),
      });
      pushTerminalLine('retry', 'Demande d’annulation envoyée à l’agent.');
    } catch {
      // Ignore cancel hiccup
    }
  };

  const normalizeSiteSlug = (raw: string): string => {
    const cleaned = raw
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50);
    return cleaned || 'mon-site';
  };

  const runFiveBrickVerification = async (
    projectMap: Record<string, string>
  ): Promise<{ note: string | null; errors: string[] }> => {
    const paths = Object.keys(projectMap);
    if (paths.length === 0) return { note: null, errors: [] };
    saveLoopProject(project.id, projectMap);

    const makeEvt = (
      phase: LoopTraceEvent['phase'],
      label: string,
      extra?: Partial<Pick<LoopTraceEvent, 'files' | 'errors'>>
    ): LoopTraceEvent => ({
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      attempt: 1,
      maxAttempts: 1,
      phase,
      label,
      files: extra?.files,
      errors: extra?.errors,
      timestamp: new Date().toISOString(),
    });

    const events: LoopTraceEvent[] = [
      makeEvt('memory', `Mémoire synchronisée (${paths.length} fichier(s) web).`, {
        files: paths.slice(0, 12),
      }),
    ];

    const validation = validateLoopProject(projectMap);
    if (!validation.ok) {
      events.push(
        makeEvt(
          'validate',
          `${validation.errors.length} erreur(s) statique(s) détectée(s)`,
          { errors: validation.errors }
        )
      );
      setLoopEvents(events);
      pushTerminalLine('err', `Validation statique : ${validation.errors.join(' | ')}`);
      return {
        note: `Validation statique : ${validation.errors.length} erreur(s) détectée(s) (${validation.errors[0]}).`,
        errors: validation.errors,
      };
    }

    events.push(
      makeEvt(
        'validate',
        `Validation statique réussie (${validation.checkedFiles.length} fichier(s), ${validation.checkedScripts} script(s) JS vérifié(s))`
      )
    );
    const probe = await runHiddenIframeProbe(projectMap);
    if (!probe.ok) {
      events.push(
        makeEvt(
          'execute',
          `${probe.runtimeErrors.length} erreur(s) runtime capturée(s) dans l'iframe (${probe.durationMs} ms)`,
          { errors: probe.runtimeErrors }
        )
      );
      setLoopEvents(events);
      pushTerminalLine('err', `Iframe isolée : ${probe.runtimeErrors.join(' | ')}`);
      return {
        note: `Sonde navigateur isolée : ${probe.runtimeErrors.length} erreur(s) runtime détectée(s) (${probe.runtimeErrors[0]}).`,
        errors: probe.runtimeErrors,
      };
    }

    const probeLabel = probe.domainNote
      ? `Sonde navigateur propre (${probe.durationMs} ms) · ${probe.domainNote}`
      : `Sonde navigateur propre (${probe.durationMs} ms) : aucune erreur JS.`;
    events.push(makeEvt('done', probeLabel));
    setLoopEvents(events);
    pushTerminalLine('ok', probeLabel);
    return { note: probeLabel, errors: [] };
  };

  const handleCfPublishClick = async (overrideSlug?: string) => {
    if (!onDeployCloudflare || cfBusy || deployBusy) return;
    setCfBusy(true);
    setCfError(null);
    setCfPrompt('publishing');
    setTerminalOpen(true);
    const slugToUse = overrideSlug ? normalizeSiteSlug(overrideSlug) : undefined;
    pushTerminalLine(
      'cmd',
      `Publication automatique Cloudflare Pages${slugToUse ? ` (${slugToUse})` : ''}...`
    );
    try {
      const res = await onDeployCloudflare(slugToUse);
      if (res.ok && res.url) {
        const finalSlug = res.slug || slugToUse || project.slug;
        setCfPublishedUrl(res.url);
        setCfSlugDraft(finalSlug);
        setCfNameDraft(project.name);
        setCfPrompt('ask-rename');
        pushTerminalLine('ok', `Cloudflare Pages en ligne : ${res.url}`);
        const convId = activeConversationId || (await onNewConversation());
        if (convId) {
          await onAppendMessage(convId, {
            role: 'assistant',
            agent: 'ASSANE AI · Cloudflare Pages',
            content: `Site publié sur Cloudflare Pages et relié à ce projet !\nURL en ligne : ${res.url}\nIdentifiant actuel (slug) : ${finalSlug}\nSouhaitez-vous modifier le nom du projet ou le nom du site (URL Cloudflare) ?`,
            artifactsCount: 0,
          });
        }
      } else {
        const errMsg = res.error || 'Échec du déploiement Cloudflare Pages.';
        setCfError(errMsg);
        setCfPrompt('ask-publish');
        pushTerminalLine('err', errMsg);
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Erreur publication Cloudflare Pages.';
      setCfError(errMsg);
      setCfPrompt('ask-publish');
      pushTerminalLine('err', errMsg);
    } finally {
      setCfBusy(false);
    }
  };

  const handleCfRenameSave = async (redeployAfter: boolean) => {
    if (!onRenameProjectSite || cfBusy || deployBusy) return;
    const cleanName = cfNameDraft.trim() || project.name;
    const cleanSlug = normalizeSiteSlug(cfSlugDraft || cleanName);
    setCfBusy(true);
    setCfError(null);
    try {
      await onRenameProjectSite(cleanName, cleanSlug);
      setCfNameDraft(cleanName);
      setCfSlugDraft(cleanSlug);
      const convId = activeConversationId || (await onNewConversation());
      if (convId) {
        await onAppendMessage(convId, {
          role: 'assistant',
          agent: 'ASSANE AI',
          content: redeployAfter
            ? `Projet renommé en « ${cleanName} » (${cleanSlug}). Republication automatique sur Cloudflare Pages en cours...`
            : `Nom mis à jour : « ${cleanName} » (identifiant : ${cleanSlug}).`,
          artifactsCount: 0,
        });
      }
      if (redeployAfter) {
        setCfBusy(false);
        await handleCfPublishClick(cleanSlug);
        return;
      }
      setCfPrompt('done');
    } catch (err) {
      setCfError(err instanceof Error ? err.message : 'Erreur lors du renommage.');
    } finally {
      setCfBusy(false);
    }
  };

  const handleRunAutonomousRunnerFromChat = async (
    userText: string,
    options?: {
      resumeFromCheckpoint?: boolean;
      autoFixAttempt?: number;
      skipUserMessage?: boolean;
      conversationId?: string;
      preserveHistory?: boolean;
      overrideFiles?: Array<{ path: string; language: string; content: string }>;
    }
  ) => {
    const isResume = Boolean(options?.resumeFromCheckpoint);
    const autoFixAttempt = options?.autoFixAttempt ?? 0;
    setLeftTab('chat');
    setError(null);
    setLiveEntries([]);
    setLoopEvents([]);
    setCfError(null);
    if (!isResume && autoFixAttempt === 0 && !options?.preserveHistory) {
      setStreamingFiles([]);
      setWrittenFilesHistory([]);
      setCfPrompt('idle');
    }
    setPendingDeployConfirm(null);
    setForcePreviewOpen(true);
    setTerminalOpen(true);
    setRightMode('terminal');
    setGenerating(true);

    try {
      let convId = options?.conversationId || activeConversationId;
      if (!convId) convId = await onNewConversation();
      if (!convId) throw new Error("Impossible d'initialiser la discussion.");
      const activeConv = conversations.find((c) => c.id === convId);
      if (
        !isResume &&
        !options?.skipUserMessage &&
        activeConv &&
        messages.length === 0 &&
        (activeConv.title === 'Session initiale' || activeConv.title.startsWith('Session '))
      ) {
        const autoTitle = userText.slice(0, 48) + (userText.length > 48 ? '...' : '');
        onRenameConversation(convId, autoTitle).catch(() => {});
      }
      if (!isResume && autoFixAttempt === 0 && !options?.skipUserMessage) {
        setPrompt('');
        await onAppendMessage(convId, {
          role: 'user',
          agent: 'Vous',
          content: userText,
          artifactsCount: 0,
        });
      }

      const runId = `chat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      setActiveRunId(runId);
      pushTerminalLine(
        'cmd',
        isResume
          ? `Reprise depuis la mémoire : "${userText.slice(0, 80)}"`
          : `Agent backend : "${userText.slice(0, 80)}"`
      );
      const headers = await getAuthHeaders();
      const requestFiles =
        options?.overrideFiles ??
        files.map((f) => ({ path: f.path, language: f.language, content: f.content }));
      const resp = await fetch('/api/agent-tools/stream', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          runId,
          projectId: project.id,
          projectName: project.name,
          projectSlug: project.slug,
          prompt: userText,
          preferredEngine,
          deployConfirmed: false,
          resumeFromCheckpoint: isResume,
          files: requestFiles,
        }),
      });

      if (!resp.ok || !resp.body) {
        if (resp.status === 405) {
          throw new Error(
            'HTTP 405 (Méthode non autorisée) sur /api/agent-tools/stream. Vérifiez que le serveur API est actif et redémarrez si nécessaire.'
          );
        }
        const errBody = await resp.json().catch(() => ({}));
        throw new Error(
          (errBody as { error?: string }).error || `HTTP ${resp.status} sur /api/agent-tools/stream`
        );
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      if (!autoFixAttempt) updateLiveSteps(() => []);
      const transcript: string[] = [];
      const latestDiffs = new Map<string, WorkingFile>();
      let doneSummary = '';
      let doneEngine = 'ASSANE Agent Tools';
      let doneStatus = 'completed';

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
          if (evt.type === 'run_started' && typeof evt.message === 'string') {
            pushLiveEntry('speech', evt.message);
            pushTerminalLine('info', evt.message);
          } else if (evt.type === 'memory_updated' && evt.memory && typeof evt.memory === 'object') {
            setAgentMemory(evt.memory as AgentMemoryState);
          } else if (evt.type === 'checkpoint_saved' && evt.checkpoint && typeof evt.checkpoint === 'object') {
            const cp = evt.checkpoint as AgentCheckpointState;
            setAgentCheckpoint(cp);
            setCanResume(cp.status !== 'completed');
          } else if (evt.type === 'activity' && typeof evt.label === 'string') {
            const st = String(evt.status || '');
            pushLiveEntry(
              st === 'error' ? 'cmd_err' : st === 'success' ? 'cmd_ok' : st === 'cancelled' ? 'retry' : 'inspect',
              evt.label
            );
          } else if (evt.type === 'technical_log' && evt.entry && typeof evt.entry === 'object') {
            const entry = evt.entry as {
              command?: string;
              stdout?: string;
              stderr?: string;
              exitCode?: number | null;
              durationMs?: number;
              status?: string;
            };
            const txt = `$ ${entry.command || ''}\n${entry.stdout || ''}${entry.stderr ? `\nSTDERR: ${entry.stderr}` : ''}`.trim();
            pushTerminalLine(entry.status === 'error' ? 'err' : 'ok', txt, {
              exitCode: entry.exitCode,
              durationMs: entry.durationMs,
            });
          } else if (evt.type === 'file_diff' && evt.diff && typeof evt.diff === 'object') {
            const d = evt.diff as { path: string; language: string; newContent: string; action: string };
            const action: 'created' | 'updated' = d.action === 'created' ? 'created' : 'updated';
            pushLiveEntry(
              'file',
              `Fichier ${action === 'created' ? 'créé' : 'modifié'} : ${d.path}`,
              d.path
            );
            const next: WorkingFile = {
              path: d.path,
              language: d.language || 'text',
              content: d.newContent || '',
            };
            latestDiffs.set(d.path, next);
            setStreamingFiles((prev) => {
              const idx = prev.findIndex((f) => f.path === d.path);
              if (idx >= 0) {
                const copy = [...prev];
                copy[idx] = next;
                return copy;
              }
              return [...prev, next];
            });
            setWrittenFilesHistory((prev) => {
              const filtered = prev.filter((item) => item.path !== d.path);
              return [...filtered, { path: d.path, action }];
            });
            await onSaveFileInline(d.path, d.language || 'text', d.newContent || '').catch(() => {});
          } else if (evt.type === 'loop_guard' && typeof evt.reason === 'string') {
            pushLiveEntry('retry', evt.reason);
            pushTerminalLine('retry', evt.reason);
          } else if (evt.type === 'tool_call') {
            const name = String(evt.name || '');
            const rawArgs = (evt.arguments && typeof evt.arguments === 'object' ? evt.arguments : {}) as Record<string, unknown>;
            const preview =
              name === 'workspace_write_file'
                ? `path=${String(rawArgs.path || '')}, bytes=${String(rawArgs.content || '').length}`
                : JSON.stringify(rawArgs).slice(0, 280);
            transcript.push(`> ${name}(${preview})`);
            const stepId = String(evt.id || `${Date.now()}`);
            updateLiveSteps((prev) => [
              ...prev,
              {
                id: stepId,
                kind: 'tool',
                name,
                label: describeToolCall(name, rawArgs),
                status: 'running',
                startedAt: Date.now(),
              },
            ]);
          } else if (evt.type === 'narration' && typeof evt.text === 'string') {
            const text = cleanAiText(evt.text).trim();
            if (text) {
              updateLiveSteps((prev) => [
                ...prev,
                { id: `nar_${Date.now()}_${prev.length}`, kind: 'narration', label: text, status: 'ok', startedAt: Date.now() },
              ]);
            }
          } else if (evt.type === 'tool_result') {
            const ok = Boolean(evt.ok);
            const stepId = String(evt.id || '');
            const resName = String(evt.name || '');
            const resObj = (evt.result && typeof evt.result === 'object' ? evt.result : {}) as Record<string, unknown>;
            const isBlocked = Boolean(resObj.blocked);
            updateLiveSteps((prev) =>
              prev.map((st) =>
                st.id === stepId
                  ? {
                      ...st,
                      status: ok && !isBlocked ? 'ok' : 'error',
                      detail: describeToolResult(resName, resObj),
                      durationMs: Date.now() - st.startedAt,
                    }
                  : st
              )
            );
            const resultPreview = JSON.stringify(evt.result || {}).slice(0, 260);
            transcript.push(`${ok ? 'OK' : 'ERR'} ${String(evt.name || '')} : ${resultPreview}`);
          } else if (evt.type === 'confirm_deploy_required') {
            setPendingDeployConfirm({
              message: String(evt.message || 'Confirmer la publication (workspace_deploy) ?'),
              cwd: String(evt.cwd || '.'),
            });
            pushTerminalLine('retry', 'Confirmation explicite requise avant workspace_deploy.');
          } else if (evt.type === 'assistant_message' && typeof evt.text === 'string') {
            doneSummary = evt.text;
            if (typeof evt.engineUsed === 'string') doneEngine = evt.engineUsed;
          } else if (evt.type === 'preview_server' && evt.server && typeof evt.server === 'object') {
            const srv = evt.server as { running?: boolean; proxyUrl?: string | null; port?: number | null };
            if (srv.running && srv.proxyUrl) {
              setPreviewServer({ running: true, proxyUrl: srv.proxyUrl, port: srv.port ?? null });
              pushLiveEntry('cmd_ok', `Serveur d’aperçu réel actif (port ${srv.port ?? '?'})`);
              setRightMode('preview');
            } else {
              setPreviewServer(null);
            }
          } else if (evt.type === 'done') {
            if (typeof evt.summary === 'string' && evt.summary) doneSummary = evt.summary;
            if (typeof evt.engineUsed === 'string') doneEngine = evt.engineUsed;
            const rep = evt.report as
              | {
                  status?: string;
                  canResume?: boolean;
                  checkpoint?: AgentCheckpointState | null;
                  memory?: AgentMemoryState | null;
                  previewServer?: { running?: boolean; proxyUrl?: string | null; port?: number | null };
                }
              | undefined;
            if (rep?.status) doneStatus = rep.status;
            if (rep?.checkpoint !== undefined) setAgentCheckpoint(rep.checkpoint);
            if (rep?.memory) setAgentMemory(rep.memory);
            setCanResume(Boolean(rep?.canResume || (rep?.checkpoint && rep.checkpoint.status !== 'completed')));
            if (rep?.previewServer?.running && rep.previewServer.proxyUrl) {
              setPreviewServer({
                running: true,
                proxyUrl: rep.previewServer.proxyUrl,
                port: rep.previewServer.port ?? null,
              });
              setRightMode('preview');
            }
          } else if (evt.type === 'error' && typeof evt.error === 'string') {
            throw new Error(evt.error);
          }
        }
      }

      // Run neutral isolated browser probe automatically on generated web files
      const mergedWebFiles: Record<string, string> = {};
      for (const f of files) {
        if (isLoopCompatibleFile(f.path)) mergedWebFiles[f.path] = f.content;
      }
      for (const wf of latestDiffs.values()) {
        if (isLoopCompatibleFile(wf.path)) mergedWebFiles[wf.path] = wf.content;
      }
      const hasHtml = Object.keys(mergedWebFiles).some((p) => /\.html?$/i.test(p));
      let probeResult: { note: string | null; errors: string[] } = { note: null, errors: [] };
      if (hasHtml) {
        probeResult = await runFiveBrickVerification(mergedWebFiles);
      }

      if (doneSummary || transcript.length > 0 || probeResult.note) {
        const cleanedSummary = cleanAiText(doneSummary || '');
        const baseContent =
          cleanedSummary ||
          'Travail terminé. Les fichiers créés ou modifiés sont disponibles ci-dessous et les détails techniques sont dans le terminal réel.';
        const finalContent = probeResult.note ? `${baseContent}\n\n${probeResult.note}` : baseContent;
        const savedMsg = await onAppendMessage(convId, {
          role: 'assistant',
          agent: doneEngine,
          content: finalContent,
          artifactsCount: latestDiffs.size,
        });
        if (savedMsg && savedMsg.id && liveStepsRef.current.length) {
          const finishedSteps = liveStepsRef.current.map((st) =>
            st.status === 'running' ? { ...st, status: 'error' as const, detail: st.detail || 'Interrompu.' } : st
          );
          saveStepsForMessage(savedMsg.id, finishedSteps);
          setStepsByMessage((prev) => ({ ...prev, [savedMsg.id]: finishedSteps }));
          updateLiveSteps(() => []);
        }
        try {
          await onRecordToolOperation?.({
            kind: 'terminal',
            status: doneStatus === 'failed' || probeResult.errors.length > 0 ? 'error' : 'success',
            summary: `Mission : ${(doneSummary || 'Session terminée').slice(0, 120)}`,
            logs: transcript.slice(-120).join('\n').slice(0, 60000),
          });
        } catch (logErr) {
          pushTerminalLine(
            'retry',
            `Journal d'opération non archivé : ${logErr instanceof Error ? logErr.message : String(logErr)}`
          );
        }
      }

      // If the browser probe found real errors, automatically send them back to the AI to fix & re-test
      if (probeResult.errors.length > 0 && autoFixAttempt < 1 && doneStatus !== 'failed') {
        const errSummary = probeResult.errors.slice(0, 5).map((e, idx) => `${idx + 1}. ${e}`).join('\n');
        pushTerminalLine(
          'retry',
          `Auto-correction lancée : envoi de ${probeResult.errors.length} erreur(s) réelle(s) à l'IA...`
        );
        await handleRunAutonomousRunnerFromChat(
          `La vérification navigateur isolée a détecté les erreurs réelles suivantes dans ce que tu viens de créer. Lis les fichiers concernés, corrige la cause racine, relance tes tests et revérifie l'aperçu :\n${errSummary}`,
          { autoFixAttempt: autoFixAttempt + 1 }
        );
        return;
      }

      // After a genuinely passing creation/update, offer automatic Cloudflare Pages publishing
      if (
        onDeployCloudflare &&
        doneStatus !== 'failed' &&
        probeResult.errors.length === 0 &&
        (latestDiffs.size > 0 || files.length > 0)
      ) {
        setCfNameDraft(project.name);
        setCfSlugDraft(project.slug || normalizeSiteSlug(project.name));
        setCfError(null);
        setCfPrompt('ask-publish');
        if (latestDiffs.size > 0) {
          setRightMode('preview');
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur agent-tools backend.';
      setError(`${msg} La progression est sauvegardée : envoie un nouveau message ou clique sur Reprendre, Assane poursuivra là où il s'est arrêté.`);
      pushTerminalLine('err', msg);
      updateLiveSteps((prev) => [
        ...prev.map((st) => (st.status === 'running' ? { ...st, status: 'error' as const, detail: st.detail || 'Interrompu.' } : st)),
        { id: `err_${Date.now()}`, kind: 'error', label: 'Le travail a été interrompu', status: 'error', detail: msg, startedAt: Date.now() },
      ]);
      await loadAgentMemoryAndCheckpoint(project.id);
    } finally {
      setActiveRunId(null);
      setGenerating(false);
      setLiveEntries([]);
    }
  };

  const handleResumeLastRun = async () => {
    if (generating || !agentCheckpoint) return;
    await handleRunAutonomousRunnerFromChat(agentCheckpoint.prompt || 'Reprends le travail en cours.', {
      resumeFromCheckpoint: true,
    });
  };

  const handleDismissCheckpoint = async () => {
    try {
      const headers = await getAuthHeaders();
      await fetch(`/api/agent-tools/checkpoint/${encodeURIComponent(project.id)}`, {
        method: 'DELETE',
        headers,
      });
    } catch {
      // Ignore clear hiccup
    }
    setAgentCheckpoint(null);
    setCanResume(false);
  };

  const handleConfirmDeployTool = async () => {
    if (!pendingDeployConfirm || generating) return;
    const { cwd } = pendingDeployConfirm;
    setPendingDeployConfirm(null);
    setGenerating(true);
    setTerminalOpen(true);
    setRightMode('terminal');
    pushTerminalLine('cmd', `workspace_deploy confirmé par l’utilisateur (cwd: ${cwd})`);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/agent-tools/deploy-confirm', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: project.id,
          projectName: project.name,
          projectSlug: project.slug,
          cwd,
          confirmed: true,
          files: files.map((f) => ({ path: f.path, language: f.language, content: f.content })),
        }),
      });
      const data = (await resp.json()) as { ok?: boolean; message?: string; error?: string };
      const msg = data.message || data.error || (data.ok ? 'Déploiement terminé.' : 'Déploiement non effectué.');
      pushTerminalLine(data.ok ? 'ok' : 'err', msg);
      if (activeConversationId) {
        await onAppendMessage(activeConversationId, {
          role: 'assistant',
          agent: 'ASSANE Agent Tools',
          content: `workspace_deploy : ${msg}`,
          artifactsCount: 0,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur confirmation déploiement.';
      setError(msg);
      pushTerminalLine('err', msg);
    } finally {
      setGenerating(false);
    }
  };

  const handleRunStudioQaLoop = async (userText: string, isRegenerate: boolean) => {
    setLeftTab('chat');
    setError(null);
    setLiveEntries([]);
    setLoopEvents([]);
    setQaEvents([]);
    setWrittenFilesHistory([]);
    setCfPrompt('idle');
    setCfError(null);
    setForcePreviewOpen(true);
    setRightMode('preview');
    setGenerating(true);

    const controller = new AbortController();
    qaAbortRef.current = controller;

    try {
      let convId = activeConversationId;
      if (!convId) convId = await onNewConversation();
      if (!convId) throw new Error("Impossible d'initialiser la discussion.");

      if (!isRegenerate) {
        setPrompt('');
        setAttachedContext(null);
        await onAppendMessage(convId, {
          role: 'user',
          agent: 'Vous',
          content: userText,
          artifactsCount: 0,
        });
      }

      const activeConv = conversations.find((c) => c.id === convId);
      if (
        activeConv &&
        messages.length === 0 &&
        (activeConv.title === 'Session initiale' || activeConv.title.startsWith('Session '))
      ) {
        const autoTitle = userText.slice(0, 48) + (userText.length > 48 ? '...' : '');
        onRenameConversation(convId, autoTitle).catch(() => {});
      }

      let initialFiles: Record<string, string> = {};
      for (const f of files) {
        initialFiles[f.path] = f.content;
      }

      const indexReferencesMainTsx =
        /<script\b[^>]*\bsrc\s*=\s*["'](?:\.?\/)?src\/main\.tsx(?:\?[^"']*)?["']/i.test(
          initialFiles['index.html'] || ''
        );
      const isStandaloneHtmlOnly =
        Boolean(initialFiles['index.html']) &&
        !indexReferencesMainTsx &&
        !initialFiles['package.json'] &&
        !initialFiles['src/App.tsx'];
      const shouldSeedStarter =
        Object.keys(initialFiles).length === 0 || !isStandaloneHtmlOnly;

      if (shouldSeedStarter) {
        const { files: seededFiles, seededPaths } = seedStarterTemplate(initialFiles);
        if (seededPaths.length > 0) {
          initialFiles = seededFiles;
          for (const p of seededPaths) {
            await onSaveFileInline(p, inferLangForStarter(p), seededFiles[p]);
          }
          setWrittenFilesHistory((prev) => {
            const existing = new Set(prev.map((item) => item.path));
            const added = seededPaths
              .filter((p) => !existing.has(p))
              .map((p) => ({ path: p, action: 'created' as const }));
            return [...prev, ...added];
          });
          setQaEvents((prev) => [
            ...prev,
            {
              id: `starter-${Date.now()}`,
              iteration: 0,
              kind: 'exec',
              label: `Starter Template pré-configuré (${seededPaths.length} fichiers)`,
              detail: seededPaths.join(', '),
              timestamp: new Date().toISOString(),
            },
          ]);
          pushTerminalLine(
            'info',
            `Starter Template injecté (${seededPaths.length} fichiers) : ${seededPaths.join(', ')}`
          );
        }
      }

      const latestFilesMap: Record<string, string> = { ...initialFiles };
      pushTerminalLine('cmd', `Mission QA unifiée (max 8 itér. + tests E2E obligatoires) : "${userText.slice(0, 80)}"`);

      const result = await runStudioQaLoop({
        userPrompt: userText,
        initialFiles,
        preferredEngine,
        maxIterations: 8,
        signal: controller.signal,
        getBridge: () => bridgeRef.current,
        onSyncPreview: async (currentFiles) => {
          setForcePreviewOpen(true);
          setRightMode('preview');
          if (recompilePreviewRef.current) {
            await recompilePreviewRef.current(currentFiles);
          }
        },
        onSaveFile: async (path, lang, content) => {
          latestFilesMap[path] = content;
          await onSaveFileInline(path, lang, content);
          setWrittenFilesHistory((prev) => {
            const exists = prev.some((item) => item.path === path);
            const filtered = prev.filter((item) => item.path !== path);
            return [...filtered, { path, action: exists ? 'updated' : 'created' }];
          });
        },
        onEvent: (evt) => {
          setQaEvents((prev) => [...prev, evt]);
        },
        onTerminalLog: (kind, text) => {
          pushTerminalLine(kind, text);
        },
        onWebContainerUrl: (url) => {
          setPreviewServer({ running: true, proxyUrl: url, port: null });
        },
      });

      // Run neutral isolated HTML probe when standalone HTML output exists
      const htmlContent = latestFilesMap['index.html'] || '';
      const isUnbuiltViteEntry =
        Boolean(latestFilesMap['package.json']) &&
        /<script[^>]+type=["']module["'][^>]+src=["']\/?src\//i.test(htmlContent);
      const standaloneWebFiles: Record<string, string> = {};
      if (!isUnbuiltViteEntry) {
        for (const [p, c] of Object.entries(latestFilesMap)) {
          if (isLoopCompatibleFile(p)) standaloneWebFiles[p] = c;
        }
      }
      let probeResult: { note: string | null; errors: string[] } = { note: null, errors: [] };
      if (
        !controller.signal.aborted &&
        Object.keys(standaloneWebFiles).some((p) => /\.html?$/i.test(p))
      ) {
        probeResult = await runFiveBrickVerification(standaloneWebFiles);
      }

      const needsBackendEscalation =
        !controller.signal.aborted &&
        (!result.ok ||
          probeResult.errors.length > 0 ||
          /\b(backend|express|fastify|fastapi|flask|django|php|postgres|mysql|sqlite|sql|prisma|drizzle|docker|nginx|tsc|npm run build|vite build|build prod|build production|serveur réel|déploi|deploy|publish|publier sur|terminal serveur)\b/i.test(
            userText
          ));

      if (needsBackendEscalation) {
        const escalationReasons: string[] = [];
        if (!result.ok) escalationReasons.push('points restants après la boucle Studio QA');
        if (probeResult.errors.length > 0)
          escalationReasons.push(`${probeResult.errors.length} erreur(s) dans la sonde navigateur isolée`);
        if (escalationReasons.length === 0)
          escalationReasons.push('tâche backend / build / terminal / déploiement détectée');

        setQaEvents((prev) => [
          ...prev,
          {
            id: `escalate-${Date.now()}`,
            iteration: result.iterationsUsed,
            kind: 'exec',
            label: 'Relais backend Mission activé',
            detail: escalationReasons.join(' · '),
            timestamp: new Date().toISOString(),
          },
        ]);
        pushTerminalLine(
          'info',
          `Relais backend Mission activé (${escalationReasons.join(', ')})...`
        );

        const overrideFiles = Object.entries(latestFilesMap).map(([path, content]) => ({
          path,
          language: inferLangForStarter(path),
          content,
        }));
        const probeErrorsBlock =
          probeResult.errors.length > 0
            ? `\n\nErreurs réelles détectées par la sonde navigateur isolée :\n${probeResult.errors
                .slice(0, 6)
                .map((e, i) => `${i + 1}. ${e}`)
                .join('\n')}`
            : '';
        const qaBrief = result.finalSummary ? `\n\nRésumé de la phase Studio QA :\n${cleanAiText(result.finalSummary)}` : '';
        const escalationPrompt = `${userText}${qaBrief}${probeErrorsBlock}\n\nPoursuis directement sur les fichiers déjà présents dans le workspace : vérifie la compilation réelle, corrige toute erreur restante, lance les tests serveur/build nécessaires et vérifie le rendu final.`;

        qaAbortRef.current = null;
        await handleRunAutonomousRunnerFromChat(escalationPrompt, {
          skipUserMessage: true,
          conversationId: convId,
          preserveHistory: true,
          overrideFiles,
        });
        return;
      }

      const cleanedQaSummary = cleanAiText(result.finalSummary);
      const finalQaContent = probeResult.note
        ? `${cleanedQaSummary}\n\n${probeResult.note}`
        : cleanedQaSummary;

      await onAppendMessage(convId, {
        role: 'assistant',
        agent: `${result.engineUsed} · Mission QA ${result.iterationsUsed}/${result.maxIterations}`,
        content: finalQaContent,
        artifactsCount: result.filesWritten.length,
      });

      await onRecordToolOperation?.({
        kind: 'test',
        status: result.ok && probeResult.errors.length === 0 ? 'success' : 'error',
        summary: `Mission QA (${result.iterationsUsed}/${result.maxIterations} itér., ${result.filesWritten.length} fichier(s))`,
        logs: result.events.map((e) => `[${e.iteration}] ${e.label}${e.detail ? ` — ${e.detail}` : ''}`).join('\n'),
      }).catch(() => {});

      if (
        onDeployCloudflare &&
        result.ok &&
        probeResult.errors.length === 0 &&
        (result.filesWritten.length > 0 || Object.keys(latestFilesMap).length > 0)
      ) {
        setCfNameDraft(project.name);
        setCfSlugDraft(project.slug || normalizeSiteSlug(project.name));
        setCfError(null);
        setCfPrompt('ask-publish');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur dans la boucle Mission QA.';
      setError(msg);
      pushTerminalLine('err', msg);
    } finally {
      qaAbortRef.current = null;
      setGenerating(false);
    }
  };

  const handleRunCollaborativeMission = async (
    userText: string,
    isRegenerate = false,
    resumeMissionId?: string
  ) => {
    setLeftTab('chat');
    setError(null);
    setLiveEntries([]);
    setCollabTasks([]);
    setCollabReport(null);
    setCollabInstalledRuntimes([]);
    setCollabMissingRuntimes([]);
    setCollabPlaywrightAvailable(null);
    setCollabPlaywrightResult(null);
    setCollabDetectedStack([]);
    setCollabFilesChanged([]);
    setGenerating(true);

    const abortController = new AbortController();
    collabAbortRef.current = abortController;

    try {
      let convId = activeConversationId;
      if (!convId) convId = await onNewConversation();
      if (!convId) throw new Error("Impossible d'initialiser la discussion.");

      if (!isRegenerate && !resumeMissionId) {
        setPrompt('');
        setAttachedContext(null);
        await onAppendMessage(convId, {
          role: 'user',
          agent: 'Vous',
          content: userText,
          artifactsCount: 0,
        });
      }

      const headers = await getAuthHeaders();
      const latestDiffs = new Map<string, WorkingFile>();
      const latestTasksMap = new Map<string, CollabTaskView>();
      let latestInstalledRuntimes: string[] = [];
      let latestMissingRuntimes: string[] = [];
      let latestPlaywrightAvailable = false;
      let latestDetectedStack: string[] = [];
      let latestFailedTasks: string[] = [];
      let latestBlockedTasks: string[] = [];
      let latestRepairAttempts = 0;
      let finalCollabReport: CollabReportView | null = null;

      await consumeSseStream<Record<string, unknown>>({
        url: '/api/agent-tools/collaborative-stream',
        headers,
        signal: abortController.signal,
        body: {
          projectId: project.id,
          projectName: project.name,
          projectSlug: project.slug,
          prompt: userText,
          preferredEngine,
          files: files.map((f) => ({ path: f.path, language: f.language, content: f.content })),
          ...(resumeMissionId ? { resumeMissionId } : {}),
        },
        onEvent: async (evt) => {
          const type = String(evt.type || '');
          if (type === 'plan') {
            if (typeof evt.message === 'string') {
              pushLiveEntry('inspect', evt.message);
            }
            if (Array.isArray(evt.tasks)) {
              latestInstalledRuntimes = Array.isArray(evt.installedRuntimes) ? evt.installedRuntimes.map(String) : [];
              latestMissingRuntimes = Array.isArray(evt.missingRuntimes) ? evt.missingRuntimes.map(String) : [];
              latestPlaywrightAvailable = typeof evt.playwrightAvailable === 'boolean' ? evt.playwrightAvailable : false;
              latestDetectedStack = Array.isArray(evt.detectedStack) ? evt.detectedStack.map(String) : [];
              setCollabInstalledRuntimes(latestInstalledRuntimes);
              setCollabMissingRuntimes(latestMissingRuntimes);
              setCollabDetectedStack(latestDetectedStack);
              setCollabPlaywrightAvailable(
                typeof evt.playwrightAvailable === 'boolean' ? evt.playwrightAvailable : null
              );
              const mappedTasks = evt.tasks.map((t) => {
                const taskObj = t as Record<string, unknown>;
                const taskView: CollabTaskView = {
                  id: String(taskObj.id || ''),
                  role: String(taskObj.role || ''),
                  label: String(taskObj.label || taskObj.title || taskObj.role || ''),
                  description: String(taskObj.description || taskObj.objective || ''),
                  readOnly: Boolean(taskObj.readOnly),
                  dependsOn: Array.isArray(taskObj.dependsOn) ? taskObj.dependsOn.map(String) : [],
                  status: 'pending' as CollabTaskStatus,
                  subEvents: [],
                };
                if (taskView.id) latestTasksMap.set(taskView.id, taskView);
                return taskView;
              });
              setCollabTasks(mappedTasks);
            }
          } else if (type === 'agent_start' && typeof evt.taskId === 'string') {
            const tid = evt.taskId;
            const role = String(evt.role || tid);
            const msg = typeof evt.message === 'string' ? evt.message : `${role} démarre.`;
            setCollabTasks((prev) => {
              const exists = prev.some((t) => t.id === tid);
              if (exists) {
                return prev.map((t) => (t.id === tid ? { ...t, status: 'running', summary: msg } : t));
              }
              return [
                ...prev,
                {
                  id: tid,
                  role,
                  label: role,
                  description: msg,
                  readOnly: role === 'inspector' || role === 'architect' || role === 'security' || role === 'reviewer' || role === 'deployment',
                  dependsOn: [],
                  status: 'running' as CollabTaskStatus,
                  summary: msg,
                  subEvents: [],
                },
              ];
            });
            pushLiveEntry('inspect', `[${role}] ${msg}`);
          } else if (type === 'specialist_event' && evt.event && typeof evt.event === 'object') {
            const tid = typeof evt.taskId === 'string' ? evt.taskId : '';
            const roleKey = typeof evt.role === 'string' ? evt.role : '';
            const inner = evt.event as Record<string, unknown>;
            const innerType = String(inner.type || '');
            let line = '';
            if (innerType === 'activity' && typeof inner.label === 'string') {
              line = inner.label;
            } else if (innerType === 'technical_log' && inner.entry && typeof inner.entry === 'object') {
              const e = inner.entry as { command?: string; status?: string; exitCode?: number | null };
              line = `$ ${e.command || ''} -> ${e.status || ''} (exit ${e.exitCode ?? '?'})`;
              pushTerminalLine(e.status === 'error' ? 'err' : 'ok', line);
            } else if (innerType === 'file_diff' && inner.diff && typeof inner.diff === 'object') {
              const d = inner.diff as { path: string; language: string; newContent: string; action: string };
              line = `Fichier ${d.action === 'created' ? 'créé' : 'modifié'} : ${d.path}`;
              const nextFile: WorkingFile = {
                path: d.path,
                language: d.language || inferLangForStarter(d.path),
                content: d.newContent,
              };
              latestDiffs.set(d.path, nextFile);
              setStreamingFiles(Array.from(latestDiffs.values()));
              setCollabFilesChanged((prev) => (prev.includes(d.path) ? prev : [...prev, d.path]));
              await onSaveFileInline(nextFile.path, nextFile.language, nextFile.content).catch(() => {});
            } else if (innerType === 'preview_server' && inner.server && typeof inner.server === 'object') {
              const srv = inner.server as { running?: boolean; proxyUrl?: string | null; port?: number | null };
              if (srv.running && srv.proxyUrl) {
                setPreviewServer({ running: true, proxyUrl: srv.proxyUrl, port: srv.port ?? null });
                setRightMode('preview');
              }
            } else if (innerType === 'playwright_inspection' && inner.inspection && typeof inner.inspection === 'object') {
              const insp = inner.inspection as {
                ok?: boolean;
                url?: string;
                title?: string;
                headings?: string[];
                buttons?: string[];
                links?: string[];
                issues?: Array<{ type: string; message: string; url?: string }>;
                consoleErrors?: string[];
                pageErrors?: string[];
                failedRequests?: Array<{ url: string; method: string; reason: string }>;
                httpErrors?: Array<{ url: string; status: number; statusText: string }>;
                screenshotBase64?: string;
                screenshotBytes?: number;
                durationMs?: number;
                viewport?: { width: number; height: number };
              };
              const issueCount = Array.isArray(insp.issues) ? insp.issues.length : 0;
              const vp = insp.viewport ? `${insp.viewport.width}x${insp.viewport.height}` : '';
              line = `Chromium Playwright (${vp}) : ${insp.ok ? 'OK' : `${issueCount} erreur(s)`}${insp.title ? ` · "${insp.title}"` : ''}${insp.screenshotBytes ? ` · PNG ${insp.screenshotBytes}o` : ''}`;
              pushLiveEntry(insp.ok ? 'cmd_ok' : 'cmd_err', line);
              setCollabPlaywrightResult({
                ok: Boolean(insp.ok),
                available: true,
                browserMode: 'chromium-headless-isolated',
                url: insp.url || '',
                finalUrl: insp.url || '',
                title: insp.title,
                viewport: insp.viewport || { width: 1440, height: 900 },
                headings: Array.isArray(insp.headings) ? insp.headings : [],
                buttons: Array.isArray(insp.buttons) ? insp.buttons : [],
                links: Array.isArray(insp.links)
                  ? insp.links.map((l) => ({ text: l, href: l }))
                  : [],
                consoleErrors: Array.isArray(insp.consoleErrors) ? insp.consoleErrors : [],
                pageErrors: Array.isArray(insp.pageErrors) ? insp.pageErrors : [],
                failedRequests: Array.isArray(insp.failedRequests) ? insp.failedRequests : [],
                httpErrors: Array.isArray(insp.httpErrors) ? insp.httpErrors : [],
                screenshotBase64: insp.screenshotBase64,
                durationMs: insp.durationMs || 0,
                limitations: ['Isolation SSRF active : seules les URL locales autorisées sont accessibles.'],
              });
            }
            if (line) {
              setCollabTasks((prev) => {
                const targetIdx = tid
                  ? prev.findIndex((t) => t.id === tid)
                  : [...prev].reverse().findIndex((t) => t.role === roleKey);
                if (targetIdx < 0) return prev;
                const realIdx = tid ? targetIdx : prev.length - 1 - targetIdx;
                return prev.map((t, idx) =>
                  idx === realIdx ? { ...t, subEvents: [...t.subEvents.slice(-30), line] } : t
                );
              });
            }
          } else if (type === 'agent_error' && typeof evt.taskId === 'string') {
            const tid = evt.taskId;
            const role = String(evt.role || tid);
            const errStatus = evt.status === 'blocked' ? 'blocked' : 'failed';
            const errMsg = String(evt.error || evt.message || (errStatus === 'blocked' ? 'Bloquée par une dépendance.' : 'Erreur'));
            const prevErrTask = latestTasksMap.get(tid);
            latestTasksMap.set(tid, {
              id: tid,
              role,
              label: prevErrTask?.label || role,
              description: prevErrTask?.description || errMsg,
              readOnly: prevErrTask?.readOnly ?? true,
              dependsOn: prevErrTask?.dependsOn || [],
              status: errStatus as CollabTaskStatus,
              error: errMsg,
              summary: errMsg,
              subEvents: prevErrTask?.subEvents || [],
            });
            setCollabTasks((prev) => {
              const exists = prev.some((t) => t.id === tid);
              if (exists) {
                return prev.map((t) =>
                  t.id === tid
                    ? { ...t, status: errStatus as CollabTaskStatus, error: errMsg, summary: errMsg }
                    : t
                );
              }
              return [
                ...prev,
                {
                  id: tid,
                  role,
                  label: role,
                  description: errMsg,
                  readOnly: true,
                  dependsOn: [],
                  status: errStatus as CollabTaskStatus,
                  error: errMsg,
                  summary: errMsg,
                  subEvents: [],
                },
              ];
            });
            pushLiveEntry(errStatus === 'blocked' ? 'retry' : 'cmd_err', `[${role}] ${errMsg}`);
          } else if (type === 'agent_finish' && typeof evt.taskId === 'string') {
            const tid = evt.taskId;
            const st = String(evt.status || 'completed') as CollabTaskStatus;
            const summaryText = typeof evt.summary === 'string' ? evt.summary : typeof evt.message === 'string' ? evt.message : '';
            const prevDoneTask = latestTasksMap.get(tid);
            if (prevDoneTask) {
              latestTasksMap.set(tid, {
                ...prevDoneTask,
                status: st,
                summary: summaryText || prevDoneTask.summary,
                blockedBy: Array.isArray(evt.blockedBy) ? evt.blockedBy.map(String) : prevDoneTask.blockedBy,
                durationMs: typeof evt.durationMs === 'number' ? evt.durationMs : prevDoneTask.durationMs,
              });
            }
            setCollabTasks((prev) =>
              prev.map((t) =>
                t.id === tid
                  ? {
                      ...t,
                      status: st,
                      summary: summaryText || t.summary,
                      blockedBy: Array.isArray(evt.blockedBy) ? evt.blockedBy.map(String) : t.blockedBy,
                      durationMs: typeof evt.durationMs === 'number' ? evt.durationMs : t.durationMs,
                    }
                  : t
              )
            );
            pushLiveEntry(
              st === 'completed' ? 'cmd_ok' : st === 'blocked' ? 'retry' : 'cmd_err',
              `[${String(evt.role || tid)}] ${st} : ${summaryText.slice(0, 140)}`
            );
          } else if (type === 'collaborative_report' && evt.report && typeof evt.report === 'object') {
            const raw = evt.report as Record<string, unknown>;
            const artifacts = Array.isArray(raw.artifacts) ? (raw.artifacts as Array<Record<string, unknown>>) : [];
            const failedTasks = Array.isArray(raw.failedTasks) ? raw.failedTasks.map(String) : [];
            const blockedTasks = Array.isArray(raw.blockedTasks) ? raw.blockedTasks.map(String) : [];
            latestFailedTasks = failedTasks;
            latestBlockedTasks = blockedTasks;
            latestRepairAttempts = typeof raw.repairAttempts === 'number' ? raw.repairAttempts : 0;
            const executedChecks = Array.isArray(raw.executedChecks)
              ? raw.executedChecks.map(String)
              : artifacts
                  .filter((a) => !a.blocked && !failedTasks.includes(String(a.taskId || '')))
                  .flatMap((a) => (Array.isArray(a.verification) ? a.verification.map(String) : []));
            const untestedOrBlocked = Array.isArray(raw.untestedOrBlocked)
              ? raw.untestedOrBlocked.map(String)
              : [
                  ...failedTasks.map((id) => `Échec : ${id}`),
                  ...blockedTasks.map((id) => `Bloquée : ${id}`),
                ];
            finalCollabReport = {
              runId: String(raw.runId || raw.missionId || 'collab'),
              status: (['completed', 'partial', 'failed', 'cancelled'].includes(String(raw.status))
                ? String(raw.status)
                : 'failed') as CollabReportView['status'],
              summary: String(raw.summary || ''),
              installedRuntimes: Array.isArray(raw.installedRuntimes) ? raw.installedRuntimes.map(String) : latestInstalledRuntimes,
              missingRuntimes: Array.isArray(raw.missingRuntimes) ? raw.missingRuntimes.map(String) : latestMissingRuntimes,
              playwrightAvailable: typeof raw.playwrightAvailable === 'boolean' ? raw.playwrightAvailable : latestPlaywrightAvailable,
              executedChecks,
              untestedOrBlocked,
              deployConfirmationRequired: true,
              totalDurationMs: typeof raw.totalDurationMs === 'number' ? raw.totalDurationMs : 0,
              repairAttempts: latestRepairAttempts,
              resumedFrom: typeof raw.resumedFrom === 'string' ? raw.resumedFrom : resumeMissionId,
            };
            setCollabReport(finalCollabReport);
          } else if (type === 'mission_finish' && typeof evt.message === 'string') {
            pushLiveEntry(evt.status === 'completed' ? 'cmd_ok' : 'cmd_err', evt.message);
          }
        },
      });

      if (finalCollabReport) {
        const rep = finalCollabReport as CollabReportView;
        // Persist collaborative mission record to Firestore so history survives reloads and container restarts
        if (userId) {
          const persisted = await saveCollaborativeMissionDoc(userId, project.id, {
            missionId: rep.runId,
            userRequest: userText,
            status: rep.status,
            summary: rep.summary,
            detectedStack: latestDetectedStack,
            installedRuntimes: rep.installedRuntimes,
            missingRuntimes: rep.missingRuntimes,
            playwrightAvailable: rep.playwrightAvailable,
            tasks: Array.from(latestTasksMap.values()).map((t) => ({
              id: t.id,
              role: t.role,
              label: t.label,
              description: t.description,
              readOnly: t.readOnly,
              dependsOn: t.dependsOn,
              status: t.status,
              summary: t.summary,
              error: t.error,
              blockedBy: t.blockedBy,
              durationMs: t.durationMs,
            })),
            failedTasks: latestFailedTasks,
            blockedTasks: latestBlockedTasks,
            executedChecks: rep.executedChecks,
            untestedOrBlocked: rep.untestedOrBlocked,
            repairAttempts: rep.repairAttempts ?? latestRepairAttempts,
            totalDurationMs: rep.totalDurationMs,
            resumedFrom: rep.resumedFrom,
          }).catch(() => null);
          if (persisted) {
            setMissionHistoryDocs((prev) => [persisted, ...prev.filter((d) => d.missionId !== persisted.missionId)].slice(0, 15));
            setMissionHistoryItems((prev) => [
              {
                missionId: persisted.missionId,
                userRequest: persisted.userRequest,
                status: persisted.status,
                summary: persisted.summary,
                totalDurationMs: persisted.totalDurationMs,
                source: 'both' as const,
              },
              ...prev.filter((i) => i.missionId !== persisted.missionId),
            ].slice(0, 15));
          }
        }
        await onAppendMessage(convId, {
          role: 'assistant',
          agent: 'ASSANE AI · Équipe collaborative',
          content: [
            rep.summary,
            rep.executedChecks.length ? `\nExécuté :\n- ${rep.executedChecks.join('\n- ')}` : '',
            rep.untestedOrBlocked.length
              ? `\nNon exécuté / bloqué / limites :\n- ${rep.untestedOrBlocked.join('\n- ')}`
              : '',
          ]
            .filter(Boolean)
            .join('\n'),
          artifactsCount: latestDiffs.size,
        });
      }
    } catch (err) {
      if (!abortController.signal.aborted) {
        setError(err instanceof Error ? err.message : 'Erreur équipe collaborative.');
      }
    } finally {
      collabAbortRef.current = null;
      setGenerating(false);
    }
  };

  const handleSend = async (overridePrompt?: string) => {
    const baseText = (overridePrompt !== undefined ? overridePrompt : prompt).trim();
    if (!baseText || generating) return;
    const isRegenerate = overridePrompt !== undefined;
    const fullText = !isRegenerate && attachedContext
      ? `${baseText}\n\n${attachedContext.content}`
      : baseText;

    if (executionMode === 'collaborative') {
      await handleRunCollaborativeMission(fullText, isRegenerate);
      return;
    }

    if (executionMode === 'mission-qa') {
      await handleRunStudioQaLoop(fullText, isRegenerate);
      return;
    }

    // Pure Discussion mode (no tool execution, no workspace writes)
    setLeftTab('chat');
    setError(null);
    setLiveEntries([]);
    setGenerating(true);

    try {
      let convId = activeConversationId;
      if (!convId) {
        convId = await onNewConversation();
      }
      if (!convId) {
        throw new Error("Impossible d'initialiser la discussion.");
      }

      if (!isRegenerate) {
        setPrompt('');
        setAttachedContext(null);
      }

      const activeConv = conversations.find((c) => c.id === convId);
      if (
        activeConv &&
        messages.length === 0 &&
        (activeConv.title === 'Session initiale' || activeConv.title.startsWith('Session '))
      ) {
        const autoTitle = baseText.slice(0, 48) + (baseText.length > 48 ? '...' : '');
        onRenameConversation(convId, autoTitle).catch(() => {});
      }

      if (!isRegenerate) {
        await onAppendMessage(convId, {
          role: 'user',
          agent: 'Vous',
          content: baseText,
          artifactsCount: 0,
        });
      }

      const headers = await getAuthHeaders();
      const history = messages
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .slice(-10)
        .map((m) => ({
          role: m.role as 'user' | 'assistant',
          content: m.content,
        }));

      const resp = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: fullText,
          history,
          preferredEngine,
          projectName: project.name,
        }),
      });

      const data = (await resp.json().catch(() => ({}))) as {
        reply?: string;
        engineUsed?: string;
        error?: string;
      };
      if (!resp.ok || !data.reply) {
        throw new Error(data.error || `Erreur discussion IA (HTTP ${resp.status}).`);
      }

      await onAppendMessage(convId, {
        role: 'assistant',
        agent: `${data.engineUsed || 'ASSANE AI'} · Discussion`,
        content: data.reply,
        artifactsCount: 0,
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erreur lors de la discussion avec ASSANE AI.'
      );
    } finally {
      setGenerating(false);
    }
  };

  const filteredConversations = conversations.filter((c) =>
    c.title.toLowerCase().includes(historySearch.trim().toLowerCase())
  );

  if (isHeroEmptyState) {
    const quickPrompts: Array<{ label: string; prompt: string; mode: 'mission-qa' | 'chat'; icon: typeof Globe; iconColor: string }> = [
      {
        label: 'Téléchargeur vidéo',
        prompt: 'Crée un site web moderne pour analyser et télécharger une vidéo via son lien URL avec champ de saisie, bouton d’analyse, aperçu et vérification du lien. Teste réellement le champ et le bouton.',
        mode: 'mission-qa',
        icon: Globe,
        iconColor: 'text-emerald-600',
      },
      {
        label: 'Site vitrine moderne',
        prompt: 'Crée un site vitrine moderne et responsive pour mon entreprise avec section héros, services, témoignages et formulaire de contact.',
        mode: 'mission-qa',
        icon: LayoutDashboard,
        iconColor: 'text-indigo-600',
      },
      {
        label: 'Tableau de bord SaaS',
        prompt: 'Crée un tableau de bord SaaS clair et fluide avec suivi des projets, filtres, statistiques et graphiques interactifs.',
        mode: 'mission-qa',
        icon: SearchCheck,
        iconColor: 'text-sky-600',
      },
      {
        label: 'Expliquer un concept',
        prompt: 'Explique-moi simplement comment structurer une application web moderne avec frontend et backend.',
        mode: 'chat',
        icon: MessageSquare,
        iconColor: 'text-violet-600',
      },
    ];

    const surpriseIdeas = [
      'Crée une application de gestion de notes avec dossiers, étiquettes, recherche instantanée et mode lecture.',
      'Crée un site e-commerce minimaliste de produits tech avec catalogue filtrable, fiche produit et panier interactif.',
      'Crée une application de suivi de budget personnel avec catégories, dépenses récentes et graphiques mensuels.',
      'Crée un portfolio moderne pour développeur full-stack avec présentation, projets filtrables et contact.',
    ];

    return (
      <div className="relative min-h-[calc(100vh-48px)] w-full flex flex-col bg-[#FAFAFC] text-slate-900 overflow-x-hidden">
        {/* Subtle studio halo */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[420px] bg-[radial-gradient(ellipse_60%_50%_at_50%_0%,rgba(99,102,241,0.08)_0%,rgba(248,250,252,0)_75%)]"
        />

        {/* Minimal utility strip */}
        <div className="relative z-10 max-w-5xl w-full mx-auto px-4 sm:px-6 pt-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs">
            {conversations.length > 0 && (
              <button
                type="button"
                onClick={() => setLeftTab('history')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 transition-colors whitespace-nowrap"
              >
                <History className="w-3.5 h-3.5" />
                <span className="tabular-nums">Discussions ({conversations.length})</span>
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {files.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setForcePreviewOpen(true);
                  setRightMode('preview');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 bg-white hover:bg-slate-50 border border-slate-200 rounded-full transition-colors whitespace-nowrap shadow-xs"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Aperçu du projet</span>
              </button>
            )}
          </div>
        </div>

        {/* Centered Hero Content (Image 2) */}
        <div className="relative z-10 flex-1 flex flex-col items-center px-4 sm:px-6 pt-12 sm:pt-16 pb-12 space-y-12">
          <div className="w-full max-w-[740px] flex flex-col items-center text-center space-y-6">
            {/* Pill Badge */}
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white border border-slate-200 shadow-xs text-xs font-medium text-slate-800">
              <span className="w-5 h-5 rounded-full bg-gradient-to-br from-indigo-950 via-indigo-700 to-violet-600 flex items-center justify-center text-white">
                <Sparkles className="w-3 h-3" />
              </span>
              <span>Assane AI Studio</span>
            </div>

            <h1 className="font-display text-3xl sm:text-[42px] font-medium tracking-tight text-slate-900 leading-[1.15] [text-wrap:balance]">
              Créez vos idées avec Assane AI
            </h1>

            {error && (
              <div className="w-full p-3 rounded-2xl bg-rose-50 border border-rose-200 flex items-start gap-2 text-left text-xs text-rose-700">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span className="flex-1">{error}</span>
              </div>
            )}

            {canResume && agentCheckpoint && !generating && (
              <div className="w-full p-3.5 rounded-2xl bg-indigo-50/80 border border-indigo-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-left text-xs text-indigo-950">
                <div className="space-y-0.5 min-w-0">
                  <div className="font-semibold">
                    Session sauvegardée en mémoire ({agentCheckpoint.status === 'error' ? 'erreur' : 'en pause'})
                  </div>
                  <div className="text-indigo-700 truncate">
                    {agentCheckpoint.createdFiles.length + agentCheckpoint.modifiedFiles.length} fichier(s) conservé(s) · Tour {agentCheckpoint.turn}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleResumeLastRun()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-900 hover:bg-slate-800 text-white font-semibold text-[11px] whitespace-nowrap"
                  >
                    <Play className="w-3 h-3" />
                    <span>Reprendre</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDismissCheckpoint()}
                    className="px-2.5 py-1.5 rounded-full bg-white hover:bg-slate-100 border border-slate-200 text-slate-600 text-[11px]"
                  >
                    Ignorer
                  </button>
                </div>
              </div>
            )}

            {/* Centered Large White Rounded Composer */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSend();
              }}
              className="w-full bg-white border border-slate-200/90 rounded-[26px] shadow-[0_6px_28px_rgba(15,23,42,0.06)] p-4 sm:p-5 space-y-3 text-left transition-shadow focus-within:shadow-[0_8px_32px_rgba(79,70,229,0.10)] focus-within:border-slate-300"
            >
              {attachedContext && (
                <div className="px-3 py-1.5 rounded-full bg-indigo-50 border border-indigo-200 flex items-center justify-between gap-2 text-[11px] text-indigo-800">
                  <span className="truncate font-mono">Pièce jointe : {attachedContext.name}</span>
                  <button
                    type="button"
                    onClick={() => setAttachedContext(null)}
                    className="text-indigo-500 hover:text-indigo-900"
                  >
                    Retirer
                  </button>
                </div>
              )}

              <textarea
                rows={3}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSend();
                  }
                }}
                placeholder={
                  executionMode === 'mission-qa'
                    ? 'Décrivez l’app web à créer : architecte, code, exécution, tests E2E & relais backend automatique...'
                    : 'Posez une question ou discutez librement avec Assane AI...'
                }
                className="w-full resize-none bg-transparent text-sm sm:text-base text-slate-900 placeholder:text-slate-400 focus:outline-none leading-relaxed"
              />

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*,.txt,.ts,.tsx,.js,.json,.sql,.md,.html,.css"
                    onChange={handleAttachFile}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    title="Joindre un fichier"
                    className="w-8 h-8 rounded-full bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-600 hover:text-slate-900 flex items-center justify-center transition-colors shrink-0"
                  >
                    <Paperclip className="w-3.5 h-3.5" />
                  </button>

                  <div className="inline-flex items-center p-0.5 rounded-full bg-slate-100 border border-slate-200/80">
                    <button
                      type="button"
                      disabled={generating}
                      onClick={() => setExecutionMode('mission-qa')}
                      title="Mission QA unifiée : Starter Template, architecte IA (65k tokens + raisonnement), exécution multi-langages, tests E2E utilisateur, sonde isolée et relais backend terminal/build/déploiement"
                      className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-full transition-colors whitespace-nowrap ${
                        executionMode === 'mission-qa'
                          ? 'bg-white text-indigo-700 shadow-xs'
                          : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      <SearchCheck className="w-3 h-3" />
                      <span>Agent autonome</span>
                    </button>
                    <button
                      type="button"
                      disabled={generating}
                      onClick={() => setExecutionMode('collaborative')}
                      title="Équipe collaborative : inspecteur, architecte, sécurité, développeur, testeur, navigateur, débogueur et réviseur via /api/agent-tools/collaborative-stream"
                      className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-full transition-colors whitespace-nowrap ${
                        executionMode === 'collaborative'
                          ? 'bg-white text-indigo-700 shadow-xs'
                          : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      <Users className="w-3 h-3" />
                      <span>Équipe</span>
                    </button>
                    <button
                      type="button"
                      disabled={generating}
                      onClick={() => setExecutionMode('chat')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-full transition-colors whitespace-nowrap ${
                        executionMode === 'chat'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      <MessageSquare className="w-3 h-3" />
                      <span>Discussion</span>
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      const pick = surpriseIdeas[Math.floor(Math.random() * surpriseIdeas.length)];
                      setExecutionMode('mission-qa');
                      setPrompt(pick);
                    }}
                    className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-full transition-colors"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                    <span>Surprends-moi</span>
                  </button>

                  <select
                    value={preferredEngine}
                    onChange={(e) => onChangeEngine?.(e.target.value as PreferredAiEngine)}
                    title="Sélecteur de moteur ASSANE AI"
                    className="px-2 py-1 text-xs text-slate-600 hover:text-slate-900 bg-transparent hover:bg-slate-100 rounded-full focus:outline-none cursor-pointer"
                  >
                    <option value="auto">Auto</option>
                    <option value="zai">Flash</option>
                    <option value="gemini">Core</option>
                  </select>

                  <button
                    type="submit"
                    disabled={generating || !prompt.trim()}
                    aria-label="Envoyer"
                    className="w-8 h-8 rounded-full bg-slate-900 hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-400 text-white flex items-center justify-center transition-colors shrink-0"
                  >
                    <ArrowUp className="w-4 h-4 stroke-[2.25]" />
                  </button>
                </div>
              </div>
            </form>

            {/* Quick Rounded Suggestion Pills */}
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              {quickPrompts.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => {
                      setExecutionMode(item.mode);
                      setPrompt(item.prompt);
                    }}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-full shadow-xs transition-colors whitespace-nowrap"
                  >
                    <Icon className={`w-3.5 h-3.5 ${item.iconColor}`} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Bottom Mes projets Section (Image 2) */}
          {projects.length > 0 && (
            <div className="w-full max-w-5xl bg-white border border-slate-200 rounded-3xl p-5 sm:p-6 shadow-xs space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <span className="px-3.5 py-1.5 text-xs font-semibold text-slate-900 bg-slate-100 rounded-full">
                    Mes projets
                  </span>
                  <span className="text-xs text-slate-400 tabular-nums">
                    {projects.length}
                  </span>
                </div>
                {onOpenProjectsManager && (
                  <button
                    type="button"
                    onClick={onOpenProjectsManager}
                    className="text-xs font-medium text-slate-700 hover:text-slate-900 transition-colors"
                  >
                    Tout afficher →
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                {projects.slice(0, 4).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onSelectProject?.(p.id)}
                    className={`group text-left rounded-2xl border overflow-hidden transition-all hover:border-indigo-300 hover:shadow-sm ${
                      p.id === project.id ? 'border-indigo-300 ring-1 ring-indigo-200' : 'border-slate-200'
                    }`}
                  >
                    <div className="h-24 bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-800 p-3 flex flex-col justify-between text-white">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-mono text-indigo-200/90 truncate">
                          {p.slug || 'app'}
                        </span>
                        <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                      </div>
                      <span className="font-display text-sm font-semibold truncate">
                        {p.name}
                      </span>
                    </div>
                    <div className="px-3 py-2 bg-white flex items-center justify-between text-[11px] text-slate-500">
                      <span>{p.fileCount || 0} fichier(s)</span>
                      <span className="capitalize">{p.status || 'draft'}</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 h-[calc(100vh-48px)] min-h-[600px] bg-[#F8F9FA]">
      {/* Left Panel: Light Chat / Real FileTreeExplorer / History (Image 3) */}
      <div
        className={`${
          showRightPanel ? 'xl:col-span-5' : 'xl:col-span-12'
        } flex flex-col bg-white border-r border-slate-200 overflow-hidden h-full`}
      >
        {/* Clean Light Panel Header */}
        <div className="px-3.5 py-2 border-b border-slate-200 bg-white flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setLeftTab('chat')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-full transition-colors whitespace-nowrap ${
                leftTab === 'chat'
                  ? 'bg-slate-100 text-slate-900'
                  : 'text-slate-500 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
              <span>Assane AI</span>
            </button>
            <button
              type="button"
              onClick={() => setLeftTab('explorer')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-full transition-colors whitespace-nowrap ${
                leftTab === 'explorer'
                  ? 'bg-slate-100 text-slate-900'
                  : 'text-slate-500 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <FolderTree className="w-3.5 h-3.5" />
              <span className="tabular-nums">Fichiers ({activeFilesList.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setLeftTab('history')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-full transition-colors whitespace-nowrap ${
                leftTab === 'history'
                  ? 'bg-slate-100 text-slate-900'
                  : 'text-slate-500 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span className="tabular-nums hidden sm:inline">({conversations.length})</span>
            </button>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {agentMemory &&
              (agentMemory.facts.length > 0 || agentMemory.verifiedWorking.length > 0) && (
                <span
                  title={`Mémoire active : ${agentMemory.facts.length} fait(s), ${agentMemory.verifiedWorking.length} vérification(s)`}
                  className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full bg-indigo-50 border border-indigo-200 text-[10px] font-medium text-indigo-700 tabular-nums"
                >
                  Mémoire ({agentMemory.facts.length + agentMemory.verifiedWorking.length})
                </span>
              )}
            <button
              type="button"
              onClick={() => {
                if (terminalOpen && rightMode === 'terminal') {
                  setTerminalOpen(false);
                  if (canShowWebApkPreview) setRightMode('preview');
                } else {
                  setTerminalOpen(true);
                  setRightMode('terminal');
                }
              }}
              title="Ouvrir le terminal réel"
              className={`p-1.5 rounded-full transition-colors ${
                terminalOpen && rightMode === 'terminal'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'
              }`}
            >
              <Terminal className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={async () => {
                await onNewConversation();
                setLeftTab('chat');
                setInspectedFilePath(null);
                setTerminalOpen(false);
                setForcePreviewOpen(false);
                setWrittenFilesHistory([]);
              }}
              title="Nouvelle discussion"
              className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-full shrink-0"
            >
              <MessageSquarePlus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Active Conversation Sub-bar */}
        {leftTab === 'chat' && conversations.length > 1 && (
          <div className="px-3.5 py-2 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between gap-2 text-xs shrink-0">
            <select
              value={activeConversationId}
              onChange={(e) => onSelectConversation(e.target.value)}
              className="flex-1 min-w-0 px-2.5 py-1 text-xs bg-white border border-slate-200 rounded-full text-slate-700 truncate focus:outline-none"
            >
              {conversations.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={onOpenFullHistory}
              className="text-[11px] font-medium text-indigo-600 hover:text-indigo-800 whitespace-nowrap shrink-0"
            >
              Tout voir
            </button>
          </div>
        )}

        {/* Tab Content */}
        {leftTab === 'history' ? (
          <div className="flex-1 flex flex-col overflow-hidden bg-white">
            <div className="p-3 border-b border-slate-100">
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Filtrer les discussions..."
                className="w-full px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-full text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-indigo-400"
              />
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {filteredConversations.map((c) => (
                <div
                  key={c.id}
                  onClick={() => {
                    onSelectConversation(c.id);
                    setLeftTab('chat');
                  }}
                  className={`px-4 py-3 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                    c.id === activeConversationId ? 'bg-indigo-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-900 truncate">{c.title}</p>
                    <p className="text-[11px] text-slate-500 font-mono">{c.agentMode}</p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectConversation(c.id);
                        onOpenFullHistory();
                      }}
                      title="Gérer / Renommer"
                      className="p-1.5 text-slate-400 hover:text-slate-900"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteConversation(c.id)}
                      title="Supprimer"
                      className="p-1.5 text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : leftTab === 'explorer' ? (
          <div className="flex-1 overflow-y-auto bg-white">
            <div className="px-3.5 py-2 border-b border-slate-100 text-[11px] font-mono text-slate-500">
              {project.slug || project.name} · {activeFilesList.length} fichier(s)
            </div>
            <FileTreeExplorer
              files={activeFilesList.map((f) => ({ id: f.path, path: f.path, language: f.language }))}
              selectedPath={inspectedFilePath}
              fileStatuses={Object.fromEntries(writtenFilesHistory.map((item) => [item.path, item.action]))}
              onSelectFile={(item) => handleClickFileToInspect(item.path)}
            />
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-[#FAFAFC]">
            {messages.length === 0 && !generating ? (
              <div className="p-5 text-sm text-slate-500 leading-relaxed">
                Décrivez votre demande ci-dessous pour commencer.
              </div>
            ) : (
              messages.map((msg, msgIdx) => {
                let precedingUserPrompt = '';
                for (let j = msgIdx - 1; j >= 0; j -= 1) {
                  if (messages[j]?.role === 'user') {
                    precedingUserPrompt = messages[j].content;
                    break;
                  }
                }
                return (
                  <div
                    key={msg.id}
                    className={`flex gap-2.5 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    {msg.role !== 'user' && (
                      <div className="w-6 h-6 rounded-full bg-indigo-50 border border-indigo-200 flex items-center justify-center shrink-0 mt-0.5">
                        <Sparkles className="w-3 h-3 text-indigo-600" />
                      </div>
                    )}

                    <div
                      className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed space-y-2 ${
                        msg.role === 'user'
                          ? 'bg-slate-900 text-white'
                          : 'bg-white border border-slate-200 text-slate-800 shadow-xs'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3 text-[11px] opacity-65">
                        <span className="font-medium">
                          {msg.role === 'user' ? 'Vous' : msg.agent || 'Assane AI'}
                        </span>
                        {msg.artifactsCount > 0 && (
                          <span className="font-mono tabular-nums text-emerald-700">
                            {msg.artifactsCount} artefact(s)
                          </span>
                        )}
                      </div>
                      {msg.role === 'assistant' &&
                        (stepsByMessage[msg.id] || loadStepsForMessage(msg.id)).length > 0 && (
                          <AgentStepsFeed
                            steps={stepsByMessage[msg.id] || loadStepsForMessage(msg.id)}
                            collapsedByDefault
                          />
                        )}
                      <div className="whitespace-pre-wrap">
                        {msg.role === 'assistant' ? cleanAiText(msg.content) : msg.content}
                      </div>
                      {msg.role !== 'user' && msg.artifactsCount > 0 && canShowWebApkPreview && (
                        <div className="flex flex-wrap items-center gap-3 pt-1.5 border-t border-slate-100">
                          <button
                            type="button"
                            onClick={() => {
                              setInspectedFilePath(null);
                              setRightMode('preview');
                            }}
                            className="text-[11px] font-medium text-indigo-600 hover:text-indigo-800"
                          >
                            Voir l&apos;aperçu Web →
                          </button>
                          <button
                            type="button"
                            onClick={onOpenFullDeploy}
                            className="text-[11px] font-medium text-emerald-700 hover:text-emerald-900"
                          >
                            Déploiement Web
                          </button>
                        </div>
                      )}

                      {msg.role === 'assistant' && (
                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                          <button
                            type="button"
                            onClick={() => handleCopyMessage(msg.id, cleanAiText(msg.content))}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-md transition-colors"
                          >
                            {copiedMsgId === msg.id ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-600" />
                                <span>Copié</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3 text-slate-500" />
                                <span>Copier</span>
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={generating || !precedingUserPrompt}
                            onClick={() => handleSend(precedingUserPrompt)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-slate-50 hover:bg-slate-100 disabled:opacity-50 border border-slate-200 text-slate-700 rounded-md transition-colors"
                          >
                            <RotateCcw className="w-3 h-3 text-slate-500" />
                            <span>Régénérer</span>
                          </button>
                        </div>
                      )}
                    </div>

                    {msg.role === 'user' && (
                      <div className="w-6 h-6 rounded-full bg-slate-200 flex items-center justify-center shrink-0 mt-0.5">
                        <UserIcon className="w-3.5 h-3.5 text-slate-700" />
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {/* Clean Written File Card matching Image 3 */}
            {!generating && writtenFilesHistory.length > 0 && (
              <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-1.5 shadow-xs">
                <div className="text-[11px] font-semibold text-slate-500">
                  Fichiers traités ({writtenFilesHistory.length})
                </div>
                {writtenFilesHistory.map((item) => (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => handleClickFileToInspect(item.path)}
                    className="w-full text-left px-2 py-1 rounded-md hover:bg-slate-50 font-mono text-[11px] text-slate-700 hover:text-indigo-700 transition-colors flex items-center justify-between gap-2"
                  >
                    <span className="truncate">{item.path}</span>
                    <span className={`text-[10px] shrink-0 ${item.action === 'created' ? 'text-emerald-700' : 'text-amber-700'}`}>
                      {item.action === 'created' ? 'créé' : 'modifié'}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {/* Collaborative multi-agent task DAG panel & persisted mission history */}
            {(collabTasks.length > 0 || collabReport || missionHistoryItems.length > 0 || collabPlaywrightResult) && (
              <CollaborativeMissionPanel
                tasks={collabTasks}
                report={collabReport}
                installedRuntimes={collabInstalledRuntimes}
                missingRuntimes={collabMissingRuntimes}
                playwrightAvailable={collabPlaywrightAvailable}
                playwrightResult={collabPlaywrightResult}
                onClearPlaywright={() => setCollabPlaywrightResult(null)}
                detectedStack={collabDetectedStack}
                filesChanged={collabFilesChanged}
                running={generating && Boolean(collabAbortRef.current)}
                history={missionHistoryItems}
                onSelectHistoryMission={(missionId) => {
                  const found = missionHistoryDocs.find((d) => d.missionId === missionId);
                  if (found) {
                    applyMissionToPanel(found);
                    setCollabDetectedStack(found.detectedStack || []);
                  }
                }}
                onStop={() => collabAbortRef.current?.abort()}
                onResume={(missionId) => {
                  const targetDoc = missionHistoryDocs.find((d) => d.missionId === missionId);
                  const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user');
                  const reqText = targetDoc?.userRequest || lastUserMsg?.content;
                  if (reqText) {
                    void handleRunCollaborativeMission(reqText, true, missionId);
                  }
                }}
              />
            )}

            {/* Travail interrompu : les étapes et l'erreur restent visibles dans l'interface */}
            {!generating && liveSteps.length > 0 && (
              <div className="bg-white border border-rose-200 rounded-2xl p-3.5 space-y-2.5 shadow-xs">
                <div className="text-xs font-medium text-rose-700">Travail interrompu · la progression est sauvegardée</div>
                <div className="max-h-[55vh] overflow-y-auto pr-1">
                  <AgentStepsFeed steps={liveSteps} live />
                </div>
              </div>
            )}

            {/* Real-time Agent Run Card matching Image 3 */}
            {generating && (
              <div className="bg-white border border-slate-200 rounded-2xl p-3.5 space-y-2.5 shadow-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-2 text-xs font-medium text-slate-800">
                    <Loader2 className="w-3.5 h-3.5 text-indigo-600 animate-spin" />
                    <span>Assane travaille…</span>
                  </div>
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                </div>
                {liveSteps.length > 0 ? (
                  <div className="max-h-[55vh] overflow-y-auto pr-1">
                    <AgentStepsFeed steps={liveSteps} live />
                  </div>
                ) : liveEntries.length === 0 ? (
                  <p className="text-slate-500 text-xs">Analyse de votre demande en cours...</p>
                ) : (
                  <div className="space-y-1 max-h-64 overflow-y-auto">
                    {liveEntries.map((entry) =>
                      entry.kind === 'file' && entry.filePath ? (
                        <button
                          key={entry.id}
                          type="button"
                          onClick={() => handleClickFileToInspect(entry.filePath!)}
                          className="w-full text-left px-2 py-1 rounded hover:bg-slate-50 font-mono text-[11px] text-indigo-700 transition-colors"
                        >
                          {entry.text}
                        </button>
                      ) : (
                        <div
                          key={entry.id}
                          className={`leading-relaxed px-1 ${
                            entry.kind === 'cmd_err'
                              ? 'text-rose-700 font-mono text-[11px]'
                              : entry.kind === 'cmd_ok'
                                ? 'text-emerald-700 font-mono text-[11px]'
                                : entry.kind === 'cmd' || entry.kind === 'retry' || entry.kind === 'fix'
                                  ? 'text-amber-700 font-mono text-[11px]'
                                  : entry.kind === 'inspect'
                                    ? 'text-sky-700 text-xs'
                                    : 'text-slate-700 text-xs'
                          }`}
                        >
                          {entry.text}
                        </div>
                      )
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Live Studio QA Journal with clear real-time badges */}
            {qaEvents.length > 0 && (
              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                    <SearchCheck className="w-3.5 h-3.5 text-indigo-600" />
                    <span>Journal QA &amp; Tests E2E ({qaEvents.length})</span>
                  </span>
                  {!generating && (
                    <button
                      type="button"
                      onClick={() => setQaEvents([])}
                      className="text-[11px] text-slate-400 hover:text-slate-700"
                    >
                      Effacer
                    </button>
                  )}
                </div>
                <div className="space-y-1.5 max-h-72 overflow-y-auto">
                  {qaEvents.map((evt) => {
                    const meta = getQaBadgeMeta(evt.kind);
                    return (
                      <div
                        key={evt.id}
                        className={`px-2.5 py-1.5 rounded-lg border text-[11px] leading-snug flex items-start gap-2 ${meta.className}`}
                      >
                        <span className="shrink-0" aria-hidden="true">{meta.icon}</span>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            {evt.filePath ? (
                              <button
                                type="button"
                                onClick={() => handleClickFileToInspect(evt.filePath!)}
                                className="font-medium text-left hover:underline truncate"
                              >
                                {evt.label}
                              </button>
                            ) : (
                              <span className="font-medium">{evt.label}</span>
                            )}
                            <span className="font-mono text-[10px] opacity-65 shrink-0">
                              #{evt.iteration}
                            </span>
                          </div>
                          {evt.detail && (
                            <p className="font-mono text-[10px] opacity-80 mt-0.5 break-words">
                              {evt.detail}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {loopEvents.length > 0 && (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                    <RefreshCw
                      className={`w-3.5 h-3.5 text-indigo-600 ${generating && executionMode === 'mission-qa' ? 'animate-spin' : ''}`}
                    />
                    <span>Sonde navigateur isolée (erreurs JS &amp; DOM)</span>
                  </span>
                  {!generating && (
                    <button
                      type="button"
                      onClick={() => setLoopEvents([])}
                      className="text-[11px] text-slate-400 hover:text-slate-700"
                    >
                      Effacer
                    </button>
                  )}
                </div>
                <div className="space-y-1.5">
                  {loopEvents.map((evt) => (
                    <div
                      key={evt.id}
                      className={`px-2.5 py-1.5 rounded-lg border text-[11px] leading-snug ${
                        evt.phase === 'done'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : evt.phase === 'failed' || (evt.errors && evt.errors.length > 0)
                            ? 'bg-rose-50 border-rose-200 text-rose-800'
                            : evt.phase === 'correct'
                              ? 'bg-amber-50 border-amber-200 text-amber-900'
                              : 'bg-white border-slate-200 text-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium">{evt.label}</span>
                        {evt.attempt > 0 && (
                          <span className="font-mono text-[10px] opacity-75 shrink-0">
                            {evt.attempt}/{evt.maxAttempts}
                          </span>
                        )}
                      </div>
                      {evt.files && evt.files.length > 0 && (
                        <div className="font-mono text-[10px] opacity-80 mt-0.5 truncate">
                          {evt.files.join(', ')}
                        </div>
                      )}
                      {evt.errors && evt.errors.length > 0 && (
                        <ul className="mt-1 space-y-0.5 font-mono text-[10px] list-disc list-inside">
                          {evt.errors.slice(0, 4).map((e, idx) => (
                            <li key={idx}>{e}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Post-creation Cloudflare Pages publish -> link -> rename workflow */}
            {!generating && cfPrompt === 'ask-publish' && (
              <div className="p-3.5 rounded-2xl bg-sky-50 border border-sky-200 space-y-2.5 text-xs text-slate-900 shadow-xs">
                <div className="flex items-start gap-2.5">
                  <Cloud className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                  <div className="space-y-1 flex-1 min-w-0">
                    <div className="font-semibold text-slate-900">
                      Site web prêt ! Voulez-vous publier avec Cloudflare Pages ?
                    </div>
                    <p className="text-[11px] text-slate-600">
                      En cliquant sur Oui, ASSANE AI lancera automatiquement le déploiement Cloudflare Pages et reliera l&apos;URL générée à ce projet.
                    </p>
                    {cfError && (
                      <p className="text-[11px] text-rose-700 font-medium">{cfError}</p>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 pl-6">
                  <button
                    type="button"
                    disabled={cfBusy || deployBusy}
                    onClick={() => void handleCfPublishClick()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white font-semibold text-[11px] transition-colors"
                  >
                    <Cloud className="w-3.5 h-3.5" />
                    <span>Oui, publier avec Cloudflare</span>
                  </button>
                  <button
                    type="button"
                    disabled={cfBusy || deployBusy}
                    onClick={() => setCfPrompt('idle')}
                    className="px-3 py-1.5 rounded-full bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-[11px] font-medium"
                  >
                    Ignorer
                  </button>
                </div>
              </div>
            )}

            {cfPrompt === 'publishing' && (
              <div className="p-3 rounded-2xl bg-sky-50 border border-sky-200 flex items-center gap-2.5 text-xs text-sky-900 shadow-xs">
                <Loader2 className="w-4 h-4 text-sky-600 animate-spin shrink-0" />
                <span>Publication automatique sur Cloudflare Pages en cours...</span>
              </div>
            )}

            {!generating && cfPrompt === 'ask-rename' && (
              <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-3 text-xs text-slate-900 shadow-xs">
                <div className="space-y-1">
                  <div className="font-semibold text-emerald-900">
                    Site publié et relié au projet !
                  </div>
                  {cfPublishedUrl && (
                    <a
                      href={cfPublishedUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-700 hover:text-emerald-900 underline break-all"
                    >
                      <span>{cfPublishedUrl}</span>
                      <ExternalLink className="w-3 h-3 shrink-0" />
                    </a>
                  )}
                  <p className="text-[11px] text-slate-600 pt-0.5">
                    Voulez-vous modifier le nom du projet ou le nom du site (slug Cloudflare) ?
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-[10px] font-semibold text-slate-600 uppercase tracking-wide">
                      Nom du projet
                    </span>
                    <input
                      type="text"
                      value={cfNameDraft}
                      onChange={(e) => setCfNameDraft(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-emerald-200 rounded-lg focus:outline-none focus:border-emerald-500"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] font-semibold text-slate-600 uppercase tracking-wide">
                      Nom du site (slug)
                    </span>
                    <input
                      type="text"
                      value={cfSlugDraft}
                      onChange={(e) => setCfSlugDraft(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-emerald-200 rounded-lg focus:outline-none focus:border-emerald-500"
                    />
                  </label>
                </div>

                {cfError && (
                  <p className="text-[11px] text-rose-700 font-medium">{cfError}</p>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={cfBusy || deployBusy || !onRenameProjectSite}
                    onClick={() => void handleCfRenameSave(false)}
                    className="px-3 py-1.5 rounded-full bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-semibold text-[11px]"
                  >
                    Enregistrer le nom
                  </button>
                  <button
                    type="button"
                    disabled={cfBusy || deployBusy || !onRenameProjectSite || !onDeployCloudflare}
                    onClick={() => void handleCfRenameSave(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white font-semibold text-[11px]"
                  >
                    <Cloud className="w-3.5 h-3.5" />
                    <span>Enregistrer &amp; Republier</span>
                  </button>
                  <button
                    type="button"
                    disabled={cfBusy || deployBusy}
                    onClick={() => setCfPrompt('done')}
                    className="px-3 py-1.5 rounded-full bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-[11px] font-medium"
                  >
                    Garder tel quel
                  </button>
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>
        )}

        {/* Clean Light Composer (Image 3) */}
        <div className="border-t border-slate-200 bg-white p-3 space-y-2 shrink-0">
          {pendingDeployConfirm && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-900">
              <span>{pendingDeployConfirm.message}</span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleConfirmDeployTool()}
                  disabled={generating}
                  className="px-2.5 py-1 rounded-full bg-slate-900 hover:bg-slate-800 text-white font-semibold text-[11px]"
                >
                  Confirmer
                </button>
                <button
                  type="button"
                  onClick={() => setPendingDeployConfirm(null)}
                  className="px-2.5 py-1 rounded-full bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-[11px]"
                >
                  Annuler
                </button>
              </div>
            </div>
          )}

          {canResume && agentCheckpoint && !generating && (
            <div className="p-2.5 rounded-xl bg-indigo-50/80 border border-indigo-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-indigo-950">
              <span className="truncate">
                Reprise disponible · {agentCheckpoint.createdFiles.length + agentCheckpoint.modifiedFiles.length} fichier(s) mémorisé(s)
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleResumeLastRun()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-900 hover:bg-slate-800 text-white font-semibold text-[11px]"
                >
                  <Play className="w-3 h-3" />
                  <span>Reprendre</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDismissCheckpoint()}
                  className="px-2 py-1 rounded-full bg-white hover:bg-slate-100 border border-slate-200 text-slate-600 text-[11px]"
                >
                  Ignorer
                </button>
              </div>
            </div>
          )}

          {error && (
            <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 flex items-start gap-2 text-xs text-rose-700">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span className="flex-1">{error}</span>
            </div>
          )}

          {attachedContext && (
            <div className="px-3 py-1 rounded-full bg-indigo-50 border border-indigo-200 flex items-center justify-between gap-2 text-[11px] text-indigo-800">
              <span className="truncate font-mono">Pièce jointe : {attachedContext.name}</span>
              <button
                type="button"
                onClick={() => setAttachedContext(null)}
                className="text-indigo-500 hover:text-indigo-900"
              >
                Retirer
              </button>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSend();
            }}
            className="bg-white border border-slate-200 rounded-2xl shadow-xs p-3 space-y-2 focus-within:border-slate-300"
          >
            <textarea
              rows={2}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder={
                executionMode === 'mission-qa'
                  ? 'Décrivez l’app web : création, tests E2E, auto-correction et relais backend...'
                  : 'Discutez librement avec Assane AI...'
              }
              className="w-full resize-none bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none leading-relaxed"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 flex-wrap">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,.txt,.ts,.tsx,.js,.json,.sql,.md,.html,.css"
                  onChange={handleAttachFile}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  title="Joindre"
                  className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-full transition-colors"
                >
                  <Paperclip className="w-3.5 h-3.5" />
                </button>

                <div className="inline-flex items-center p-0.5 rounded-full bg-slate-100 border border-slate-200/80">
                  <button
                    type="button"
                    disabled={generating}
                    onClick={() => setExecutionMode('mission-qa')}
                    title="Mission QA unifiée : Starter Template, architecte IA, tests E2E, sonde isolée et relais backend terminal/build/déploiement"
                    className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-full transition-colors whitespace-nowrap ${
                      executionMode === 'mission-qa'
                        ? 'bg-white text-indigo-700 shadow-xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <SearchCheck className="w-3 h-3" />
                    <span>Agent</span>
                  </button>
                  <button
                    type="button"
                    disabled={generating}
                    onClick={() => setExecutionMode('collaborative')}
                    title="Équipe collaborative multi-agents"
                    className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-full transition-colors whitespace-nowrap ${
                      executionMode === 'collaborative'
                        ? 'bg-white text-indigo-700 shadow-xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <Users className="w-3 h-3" />
                    <span>Équipe</span>
                  </button>
                  <button
                    type="button"
                    disabled={generating}
                    onClick={() => setExecutionMode('chat')}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-full transition-colors whitespace-nowrap ${
                      executionMode === 'chat'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <MessageSquare className="w-3 h-3" />
                    <span>Discussion</span>
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {generating && collabAbortRef.current && (
                  <button
                    type="button"
                    onClick={() => collabAbortRef.current?.abort()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-full border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                  >
                    <X className="w-3 h-3" />
                    <span>Arrêter</span>
                  </button>
                )}
                {generating && qaAbortRef.current && (
                  <button
                    type="button"
                    onClick={() => qaAbortRef.current?.abort()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-full border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                  >
                    <X className="w-3 h-3" />
                    <span>Arrêter</span>
                  </button>
                )}
                {activeRunId && generating && (
                  <button
                    type="button"
                    onClick={() => void handleCancelActiveRun()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-full border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                  >
                    <X className="w-3 h-3" />
                    <span>Arrêter</span>
                  </button>
                )}
                <select
                  value={preferredEngine}
                  onChange={(e) => onChangeEngine?.(e.target.value as PreferredAiEngine)}
                  title="Sélecteur de moteur ASSANE AI"
                  className="px-2 py-1 text-[11px] bg-transparent hover:bg-slate-100 text-slate-600 rounded-full focus:outline-none cursor-pointer"
                >
                  <option value="auto">Auto</option>
                  <option value="zai">Flash</option>
                  <option value="gemini">Core</option>
                </select>
                <button
                  type="submit"
                  disabled={generating || !prompt.trim()}
                  aria-busy={generating}
                  title={generating ? 'Assane AI travaille...' : 'Envoyer'}
                  className="w-8 h-8 rounded-full bg-slate-900 hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-400 text-white flex items-center justify-center transition-colors shrink-0"
                >
                  {generating ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ArrowUp className="w-4 h-4 stroke-[2.25]" />
                  )}
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>

      {/* Right Panel: Light Toolbar + Preview / Code / Terminal / SQL (Image 3) */}
      {showRightPanel && (
        <div className="xl:col-span-7 flex flex-col gap-2.5 h-full min-h-[580px] p-2.5 bg-[#F8F9FA]">
          <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 shrink-0 shadow-xs">
            <div className="flex items-center gap-1 flex-wrap">
              {canShowWebApkPreview && (
                <button
                  type="button"
                  onClick={() => {
                    setInspectedFilePath(null);
                    setRightMode('preview');
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-full transition-colors whitespace-nowrap ${
                    rightMode === 'preview'
                      ? 'bg-slate-100 text-slate-900'
                      : 'text-slate-500 hover:text-slate-900 hover:bg-slate-50'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>Preview</span>
                </button>
              )}

              {inspectedFile && (
                <button
                  type="button"
                  onClick={() => setRightMode('code')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-full transition-colors whitespace-nowrap ${
                    rightMode === 'code'
                      ? 'bg-slate-100 text-slate-900'
                      : 'text-slate-500 hover:text-slate-900 hover:bg-slate-50'
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" />
                  <span className="font-mono">{inspectedFile.path}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setTerminalOpen(true);
                  setRightMode('terminal');
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-full transition-colors whitespace-nowrap ${
                  rightMode === 'terminal'
                    ? 'bg-slate-100 text-slate-900'
                    : 'text-slate-500 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                <Terminal className="w-3.5 h-3.5" />
                <span>Terminal réel</span>
              </button>

              {canShowWebApkPreview && tables.length > 0 && (
                <button
                  type="button"
                  onClick={() => setRightMode('database')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-full transition-colors whitespace-nowrap ${
                    rightMode === 'database'
                      ? 'bg-slate-100 text-slate-900'
                      : 'text-slate-500 hover:text-slate-900 hover:bg-slate-50'
                  }`}
                >
                  <Database className="w-3.5 h-3.5" />
                  <span>SQL ({tables.length})</span>
                </button>
              )}
            </div>

            {(inspectedFile || terminalOpen) && (
              <button
                type="button"
                onClick={() => {
                  if (rightMode === 'terminal') {
                    setTerminalOpen(false);
                    if (canShowWebApkPreview) setRightMode('preview');
                    else if (inspectedFile) setRightMode('code');
                  } else {
                    setInspectedFilePath(null);
                    if (canShowWebApkPreview) setRightMode('preview');
                  }
                }}
                title="Fermer le panneau"
                className="p-1.5 text-slate-400 hover:text-slate-900 rounded-full hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {rightMode === 'code' && inspectedFile ? (
              <div className="flex-1 min-h-0 flex flex-col bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
                <div className="px-3.5 py-2 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
                  <span className="text-xs font-mono text-slate-800 truncate">
                    {inspectedFile.path}
                  </span>
                  {!generating && (
                    <button
                      type="button"
                      onClick={handleSaveInlineCode}
                      disabled={savingCode}
                      className="px-3 py-1 text-[11px] font-semibold bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-full"
                    >
                      {savingCode ? 'Sauvegarde...' : 'Sauvegarder'}
                    </button>
                  )}
                </div>
                <SyntaxCodeEditor
                  value={codeDraft}
                  onChange={setCodeDraft}
                  language={inspectedFile.language}
                  readOnly={generating}
                />
                <div className="h-7 px-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-[11px] font-mono text-slate-500 shrink-0 tabular-nums">
                  <span>{inspectedFile.language}</span>
                  <span>{Math.max(1, codeDraft.split('\n').length)} ligne(s)</span>
                </div>
              </div>
            ) : rightMode === 'database' && canShowWebApkPreview ? (
              <div className="flex-1 min-h-0 bg-white border border-slate-200 rounded-xl overflow-y-auto p-4 space-y-3 shadow-xs">
                {tables.map((t) => (
                  <div
                    key={t.id}
                    className="bg-slate-50 border border-slate-200 rounded-xl overflow-hidden"
                  >
                    <div className="px-3.5 py-2 border-b border-slate-200 bg-white flex items-center justify-between">
                      <span className="text-xs font-mono font-semibold text-slate-900">{t.name}</span>
                      <span className="text-[11px] text-slate-500 tabular-nums">
                        {t.columns.length} colonne(s)
                      </span>
                    </div>
                    <pre className="p-3 text-[11px] font-mono text-slate-700 overflow-x-auto">
                      {t.sqlMigration}
                    </pre>
                  </div>
                ))}
              </div>
            ) : rightMode === 'terminal' ? (
              <div className="flex-1 min-h-0 flex flex-col bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
                <div className="px-3.5 py-2.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800">Détails techniques (exécution réelle)</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={generating || Boolean(runningTool)}
                      onClick={() => void handleRunAgentTool('analyze')}
                      className="px-2.5 py-1 text-[10px] font-medium bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-full"
                    >
                      Analyser
                    </button>
                    <button
                      type="button"
                      disabled={generating || Boolean(runningTool)}
                      onClick={() => void handleRunAgentTool('test')}
                      className="px-2.5 py-1 text-[10px] font-medium bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-full"
                    >
                      Tester
                    </button>
                    <button
                      type="button"
                      disabled={generating || Boolean(runningTool)}
                      onClick={() => void handleRunAgentTool('build')}
                      className="px-2.5 py-1 text-[10px] font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-full"
                    >
                      Compiler
                    </button>
                    {terminalLines.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setTerminalLines([])}
                        className="px-2 py-1 text-[10px] text-slate-500 hover:text-slate-900"
                      >
                        Effacer
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex-1 overflow-y-auto p-3 space-y-2 font-mono text-[11px] bg-[#FAFAFC]">
                  {terminalLines.length === 0 ? (
                    <p className="text-slate-500">
                      Aucune commande exécutée pour le moment. Les opérations réelles de l’agent apparaîtront ici.
                    </p>
                  ) : (
                    terminalLines.map((ln) => (
                      <div
                        key={ln.id}
                        className={`p-2.5 rounded-lg border whitespace-pre-wrap break-words ${
                          ln.kind === 'err' || ln.kind === 'stderr'
                            ? 'bg-rose-50 border-rose-200 text-rose-800'
                            : ln.kind === 'ok'
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              : ln.kind === 'retry' || ln.kind === 'fix'
                                ? 'bg-amber-50 border-amber-200 text-amber-800'
                                : 'bg-white border-slate-200 text-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[10px] opacity-70 mb-1">
                          <span>{ln.kind.toUpperCase()}</span>
                          <span>
                            {ln.exitCode !== undefined && ln.exitCode !== null ? `exit ${ln.exitCode} · ` : ''}
                            {ln.durationMs !== undefined ? `${ln.durationMs} ms · ` : ''}
                            {new Date(ln.timestamp).toLocaleTimeString('fr-FR')}
                          </span>
                        </div>
                        {ln.text}
                      </div>
                    ))
                  )}
                </div>
              </div>
            ) : canShowWebApkPreview ? (
              <div className="flex-1 min-h-0">
                <LivePreviewPane
                  projectId={project.id}
                  projectName={project.name}
                  slug={project.slug}
                  files={files}
                  branding={branding}
                  liveUrl={project.webUrl}
                  previewServerUrl={previewServer?.running ? previewServer.proxyUrl : null}
                  previewServerPort={previewServer?.running ? previewServer.port : null}
                  onExportGitHub={onExportGitHub ? () => void onExportGitHub() : undefined}
                  onDeployCloudflare={onDeployCloudflare ? () => void handleCfPublishClick() : undefined}
                  deployBusy={deployBusy || cfBusy}
                  onBridgeReady={handleBridgeReady}
                  onRegisterRecompile={handleRegisterRecompile}
                />
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
