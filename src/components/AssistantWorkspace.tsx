import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  Archive,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Database,
  Eye,
  FileCode2,
  Hammer,
  History,
  Loader2,
  MessageSquarePlus,
  Package,
  Paperclip,
  Pencil,
  Rocket,
  RotateCcw,
  SearchCheck,
  Send,
  Sparkles,
  TestTube2,
  Trash2,
  User as UserIcon,
  Wrench,
  X,
} from 'lucide-react';
import type {
  ChatMessage,
  Conversation,
  PreferredAiEngine,
  Project,
  ProjectBranding,
  ProjectFile,
  ProjectTable,
} from '../types.ts';
import { getAuthHeaders } from '../lib/firebase.ts';
import { LivePreviewPane } from './LivePreviewPane.tsx';

interface AssistantWorkspaceProps {
  project: Project;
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
  ) => Promise<void>;
  onApplyOrchestrationResult: (result: {
    files: Array<{ path: string; language: string; content: string }>;
    tables: Array<{
      name: string;
      description: string;
      columns: Array<{ name: string; type: string; nullable: boolean; primaryKey: boolean }>;
      sampleRows: Array<Record<string, string | number | boolean>>;
      sqlMigration: string;
    }>;
    brandingSuggestion?: {
      appName: string;
      tagline: string;
      primaryColor: string;
      secondaryColor: string;
      backgroundColor: string;
      iconStyle: 'geometric' | 'monogram' | 'emblem' | 'minimal';
      logoSvg: string;
    };
  }) => Promise<void>;
  onRunAutoCheck: () => Promise<void>;
  onQuickPublish?: () => Promise<void>;
  onQuickBackup?: (label: string) => Promise<void>;
  onRecordToolOperation?: (op: {
    kind: 'build' | 'test' | 'deploy' | 'terminal' | 'snapshot';
    status: 'success' | 'error';
    summary: string;
    logs: string;
  }) => Promise<void>;
}

const AGENT_MODES = [
  { id: 'orchestrator', label: 'Orchestrateur complet' },
  { id: 'chat', label: 'Discussion rapide' },
  { id: 'frontend', label: 'Agent Frontend' },
  { id: 'backend', label: 'Agent Backend' },
  { id: 'database', label: 'Agent Base de données' },
  { id: 'android', label: 'Agent Android' },
];

type LiveLogEntry = {
  id: string;
  kind: 'speech' | 'file' | 'cmd' | 'cmd_ok' | 'cmd_err' | 'fix' | 'retry' | 'inspect';
  text: string;
};

type WorkingFile = {
  path: string;
  language: string;
  content: string;
};

export function AssistantWorkspace({
  project,
  files,
  tables,
  branding,
  conversations,
  activeConversationId,
  messages,
  preferredEngine,
  autoTestOnGenerate,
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
  onApplyOrchestrationResult,
  onRunAutoCheck,
  onQuickPublish,
  onQuickBackup,
  onRecordToolOperation,
}: AssistantWorkspaceProps) {
  const [prompt, setPrompt] = useState('');
  const [attachedContext, setAttachedContext] = useState<{ name: string; content: string } | null>(null);
  const [agentMode, setAgentMode] = useState('orchestrator');
  const [leftTab, setLeftTab] = useState<'chat' | 'history' | 'pipeline'>('chat');

  // Code preview is ONLY visible when user explicitly clicks a file that AI is coding or has coded
  const [inspectedFilePath, setInspectedFilePath] = useState<string | null>(null);
  const [rightMode, setRightMode] = useState<'preview' | 'code' | 'database'>('preview');
  const [codeDraft, setCodeDraft] = useState<string>('');
  const [savingCode, setSavingCode] = useState(false);

  const [generating, setGenerating] = useState(false);
  const [streamingFiles, setStreamingFiles] = useState<WorkingFile[]>([]);
  const [liveEntries, setLiveEntries] = useState<LiveLogEntry[]>([]);
  const [agentSteps, setAgentSteps] = useState<Array<{ agent: string; action: string; status: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [historySearch, setHistorySearch] = useState('');
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [toolsExpanded, setToolsExpanded] = useState(false);
  const [runningTool, setRunningTool] = useState<string | null>(null);
  const [toolOutput, setToolOutput] = useState<{ ok: boolean; title: string; detail: string } | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // During generation, show files currently coded/streamed; after completion, show saved project files
  const activeFilesList: WorkingFile[] = generating
    ? streamingFiles
    : files.map((f) => ({ path: f.path, language: f.language, content: f.content }));

  const inspectedFile = inspectedFilePath
    ? activeFilesList.find((f) => f.path === inspectedFilePath) || null
    : null;

  // Web/APK preview MUST NOT appear while AI is working or when 0 files exist
  const canShowWebApkPreview = !generating && files.length > 0;
  // Right panel only exists if (1) AI finished with generated files, OR (2) user clicked a file to inspect code
  const showRightPanel = canShowWebApkPreview || Boolean(inspectedFile);

  useEffect(() => {
    onGeneratingChange?.(generating);
  }, [generating, onGeneratingChange]);

  useEffect(() => {
    setError(null);
    setInspectedFilePath(null);
    setStreamingFiles([]);
  }, [project.id]);

  useEffect(() => {
    if (inspectedFile) {
      setCodeDraft(inspectedFile.content);
    }
  }, [inspectedFile?.path, inspectedFile?.content]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, liveEntries.length, generating]);

  const pushLiveEntry = (kind: LiveLogEntry['kind'], text: string) => {
    setLiveEntries((prev) => [
      ...prev,
      { id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, kind, text },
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
      setAttachedContext({
        name: file.name,
        content: `[Image jointe par l'utilisateur : ${file.name} (${Math.round(file.size / 1024)} Ko)]`,
      });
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
    setToolOutput(null);
    try {
      if (tool === 'deploy' && onQuickPublish) {
        await onQuickPublish();
        setToolOutput({
          ok: true,
          title: 'Déploiement & vérification',
          detail: `Application « ${project.name} » publiée et vérifiée en ligne.`,
        });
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
        setToolOutput({ ok: true, title: 'Analyse du projet', detail });
        await onRecordToolOperation?.({ kind: 'terminal', status: 'success', summary: 'Analyse autonome du projet', logs: detail });
      } else if (tool === 'verify' && data.health) {
        const h = data.health;
        setToolOutput({ ok: Boolean(h.online), title: 'Vérification en ligne', detail: h.message });
        await onRecordToolOperation?.({ kind: 'test', status: h.online ? 'success' : 'error', summary: 'Vérification HTTP site hébergé', logs: h.message });
      } else {
        const ok = Boolean(data.ok);
        const detail = String(data.stdout || data.stderr || data.message || (ok ? 'Terminé.' : 'Échec.')).slice(0, 800);
        const labels: Record<string, string> = {
          'install-deps': 'Installation dépendances',
          test: 'Tests DOM & syntaxe',
          build: 'Compilation du projet',
          deploy: 'Déploiement',
        };
        setToolOutput({ ok, title: labels[tool] || tool, detail });
        const kind = tool === 'build' ? 'build' : tool === 'test' ? 'test' : tool === 'deploy' ? 'deploy' : 'terminal';
        await onRecordToolOperation?.({ kind, status: ok ? 'success' : 'error', summary: labels[tool] || tool, logs: detail });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur exécution outil autonome.';
      setToolOutput({ ok: false, title: `Outil ${tool}`, detail: msg });
    } finally {
      setRunningTool(null);
    }
  };

  const handleSend = async (overridePrompt?: string) => {
    const baseText = (overridePrompt !== undefined ? overridePrompt : prompt).trim();
    if (!baseText || generating) return;
    const isRegenerate = overridePrompt !== undefined;
    const fullText = !isRegenerate && attachedContext
      ? `${baseText}\n\n${attachedContext.content}`
      : baseText;

    setLeftTab('chat');
    setError(null);
    setLiveEntries([]);
    setStreamingFiles([]);
    // Eliminate code, site & APK previews while AI works
    setInspectedFilePath(null);
    setRightMode('preview');
    setGenerating(true);

    try {
      let convId = activeConversationId;
      if (!convId) {
        convId = await onNewConversation();
      }
      if (!convId) {
        throw new Error('Impossible d\'initialiser la discussion.');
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
      const controller = new AbortController();
      // Generous 10-minute window so ASSANE AI takes all the time needed without rushing
      const timeoutId = setTimeout(() => controller.abort(), 600000);

      type StreamDoneResult = {
        summary?: string;
        plan?: string[];
        engineUsed?: string;
        files?: Array<{ path: string; language: string; content: string }>;
        tables?: Array<{
          name: string;
          description: string;
          columns: Array<{ name: string; type: string; nullable: boolean; primaryKey: boolean }>;
          sampleRows: Array<Record<string, string | number | boolean>>;
          sqlMigration: string;
        }>;
        agentSteps?: Array<{ agent: string; action: string; status: string }>;
        brandingSuggestion?: {
          appName: string;
          tagline: string;
          primaryColor: string;
          secondaryColor: string;
          backgroundColor: string;
          iconStyle: 'geometric' | 'monogram' | 'emblem' | 'minimal';
          logoSvg: string;
        };
      };

      let finalDoneResult: StreamDoneResult | null = null;
      const streamTranscript: string[] = [];

      try {
        const resp = await fetch('/api/ai/stream', {
          method: 'POST',
          headers,
          signal: controller.signal,
          body: JSON.stringify({
            projectId: project.id,
            projectName: project.name,
            appName: branding?.appName || project.name,
            packageId: project.packageId,
            prompt: fullText,
            agentMode,
            preferredEngine,
            existingFiles: files.map((f) => ({ path: f.path, language: f.language })),
            existingTables: tables.map((t) => ({ name: t.name })),
            branding: branding
              ? {
                  primaryColor: branding.primaryColor,
                  secondaryColor: branding.secondaryColor,
                  backgroundColor: branding.backgroundColor,
                }
              : undefined,
          }),
        });

        if (!resp.ok) {
          const rawErr = await resp.text();
          let errMsg = `Erreur serveur ASSANE AI (HTTP ${resp.status}).`;
          try {
            const parsedErr = JSON.parse(rawErr);
            if (parsedErr?.error) errMsg = parsedErr.error;
          } catch {
            // Keep HTTP status fallback
          }
          throw new Error(errMsg);
        }

        if (!resp.body) {
          throw new Error('Flux de réponse ASSANE AI indisponible.');
        }

        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const events = buffer.split('\n\n');
          buffer = events.pop() || '';

          for (const rawEvent of events) {
            const dataLine = rawEvent
              .split('\n')
              .find((l) => l.startsWith('data: '));
            if (!dataLine) continue;

            let evt: Record<string, unknown>;
            try {
              evt = JSON.parse(dataLine.slice(6));
            } catch {
              continue;
            }

            if (evt.type === 'speech' && typeof evt.text === 'string') {
              pushLiveEntry('speech', evt.text);
              streamTranscript.push(evt.text);
            } else if (evt.type === 'file_created' && typeof evt.path === 'string') {
              const fileObj: WorkingFile = {
                path: evt.path,
                language: typeof evt.language === 'string' ? evt.language : 'txt',
                content: typeof evt.content === 'string' ? evt.content : '',
              };
              setStreamingFiles((prev) => {
                const idx = prev.findIndex((x) => x.path === fileObj.path);
                if (idx >= 0) {
                  const next = [...prev];
                  next[idx] = fileObj;
                  return next;
                }
                return [...prev, fileObj];
              });
              pushLiveEntry('file', `Fichier codé : ${evt.path}`);
            } else if (evt.type === 'command_run' && typeof evt.command === 'string') {
              const line = `Exécution commande : ${evt.command}`;
              pushLiveEntry('cmd', line);
              streamTranscript.push(`> ${line}`);
            } else if (evt.type === 'command_passed' && typeof evt.command === 'string') {
              const line = `Commande ${evt.command} validée (${evt.durationMs} ms)`;
              pushLiveEntry('cmd_ok', line);
              streamTranscript.push(`✓ ${line}`);
            } else if (evt.type === 'command_failed' && typeof evt.command === 'string') {
              const errDetails = String(evt.stderr || evt.stdout || 'Échec');
              const line = `Échec commande ${evt.command} : ${errDetails}`;
              pushLiveEntry('cmd_err', line);
              streamTranscript.push(`✗ ${line}`);
            } else if (evt.type === 'ai_fixing' && typeof evt.filePath === 'string') {
              const line = `Correction automatique sur ${evt.filePath}...`;
              pushLiveEntry('fix', line);
              streamTranscript.push(`⚙ ${line}`);
            } else if (evt.type === 'ai_retry' && typeof evt.command === 'string') {
              const line = `Nouvel essai commande : ${evt.command} (tentative ${evt.attempt})`;
              pushLiveEntry('retry', line);
              streamTranscript.push(`↻ ${line}`);
            } else if (evt.type === 'ai_inspecting' && typeof evt.analysis === 'string') {
              const line = `Inspection conformité : ${evt.analysis}`;
              pushLiveEntry('inspect', line);
              streamTranscript.push(`🔍 ${line}`);
            } else if (evt.type === 'artifacts') {
              const partialFiles = Array.isArray(evt.files)
                ? (evt.files as WorkingFile[])
                : [];
              if (partialFiles.length > 0) {
                setStreamingFiles(partialFiles);
              }
            } else if (evt.type === 'done' && evt.result && typeof evt.result === 'object') {
              finalDoneResult = evt.result as StreamDoneResult;
            } else if (evt.type === 'error' && typeof evt.error === 'string') {
              throw new Error(evt.error);
            }
          }
        }
      } finally {
        clearTimeout(timeoutId);
      }

      if (!finalDoneResult) {
        throw new Error('ASSANE AI n\'a pas terminé sa réponse. Veuillez réessayer.');
      }

      const generatedFiles = Array.isArray(finalDoneResult.files) ? finalDoneResult.files : [];
      const generatedTables = Array.isArray(finalDoneResult.tables) ? finalDoneResult.tables : [];
      const steps = Array.isArray(finalDoneResult.agentSteps) ? finalDoneResult.agentSteps : [];
      setAgentSteps(steps);

      if (generatedFiles.length > 0 || generatedTables.length > 0) {
        await onApplyOrchestrationResult({
          files: generatedFiles,
          tables: generatedTables,
          brandingSuggestion: finalDoneResult.brandingSuggestion,
        });
        if (autoTestOnGenerate) {
          await onRunAutoCheck();
        }
      }

      const finalSummary = finalDoneResult.summary || 'Réponse générée par ASSANE AI.';
      const uniqueTranscript = streamTranscript.filter((line) => line !== finalSummary);
      const traceBlock =
        uniqueTranscript.length > 0 ? `${uniqueTranscript.join('\n')}\n\n` : '';
      const planText =
        Array.isArray(finalDoneResult.plan) && finalDoneResult.plan.length > 0
          ? `\n\nÉtapes réalisées :\n${finalDoneResult.plan.map((p, i) => `${i + 1}. ${p}`).join('\n')}`
          : '';

      await onAppendMessage(convId, {
        role: 'assistant',
        agent: finalDoneResult.engineUsed || 'ASSANE AI',
        content: `${traceBlock}${finalSummary}${planText}`,
        artifactsCount: generatedFiles.length + generatedTables.length,
      });

      // Now that AI has completely finished, show Web & APK preview automatically (without auto-opening raw code)
      setRightMode('preview');
    } catch (err) {
      const message =
        err instanceof Error && err.name === 'AbortError'
          ? 'Délai maximal dépassé lors de la génération ASSANE AI. Veuillez réessayer.'
          : err instanceof Error
            ? err.message
            : 'Erreur lors de la communication avec ASSANE AI.';
      setError(message);
    } finally {
      setGenerating(false);
      setLiveEntries([]);
    }
  };

  const filteredConversations = conversations.filter((c) =>
    c.title.toLowerCase().includes(historySearch.trim().toLowerCase())
  );

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 h-[calc(100vh-104px)] min-h-[620px]">
      {/* Larger Chat Panel: full width when preview/code is hidden, 6 columns when preview or clicked file is open */}
      <div
        className={`${
          showRightPanel ? 'xl:col-span-6' : 'xl:col-span-12'
        } flex flex-col bg-[#101626] border border-slate-800/90 rounded-xl overflow-hidden h-full`}
      >
        {/* Chat Panel Header Tabs */}
        <div className="px-3.5 py-2.5 border-b border-slate-800 bg-[#0C111E] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setLeftTab('chat')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                leftTab === 'chat'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Chat IA</span>
            </button>
            <button
              type="button"
              onClick={() => setLeftTab('history')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                leftTab === 'history'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span className="tabular-nums">Historique ({conversations.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setLeftTab('pipeline')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                leftTab === 'pipeline'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              <span className="tabular-nums">Actions ({agentSteps.length})</span>
            </button>
          </div>

          <button
            type="button"
            onClick={async () => {
              await onNewConversation();
              setLeftTab('chat');
            }}
            title="Nouvelle discussion"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-[#131B2E] hover:bg-slate-800 border border-slate-700/80 text-slate-200 rounded-lg shrink-0"
          >
            <MessageSquarePlus className="w-3.5 h-3.5 text-indigo-400" />
            <span>Nouveau</span>
          </button>
        </div>

        {/* Active Conversation Sub-bar */}
        {leftTab === 'chat' && (
          <div className="px-3.5 py-2 border-b border-slate-800/70 bg-[#0E1422]/70 flex items-center justify-between gap-2 text-xs shrink-0">
            <select
              value={activeConversationId}
              onChange={(e) => onSelectConversation(e.target.value)}
              className="flex-1 min-w-0 px-2.5 py-1 text-xs bg-[#0B0F19] border border-slate-800 rounded-md text-slate-200 truncate"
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
              className="text-[11px] text-indigo-400 hover:text-indigo-300 whitespace-nowrap shrink-0"
            >
              Tout voir
            </button>
          </div>
        )}

        {/* Tab Content */}
        {leftTab === 'history' ? (
          <div className="flex-1 flex flex-col overflow-hidden">
            <div className="p-3 border-b border-slate-800/80">
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Filtrer les discussions..."
                className="w-full px-3 py-1.5 text-xs bg-[#0B0F19] border border-slate-800 rounded-lg text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-slate-800/60">
              {filteredConversations.map((c) => (
                <div
                  key={c.id}
                  onClick={() => {
                    onSelectConversation(c.id);
                    setLeftTab('chat');
                  }}
                  className={`px-4 py-3 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                    c.id === activeConversationId ? 'bg-indigo-600/15' : 'hover:bg-slate-800/40'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-white truncate">{c.title}</p>
                    <p className="text-[11px] text-slate-400 font-mono">{c.agentMode}</p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectConversation(c.id);
                        onOpenFullHistory();
                      }}
                      title="Gérer / Renommer"
                      className="p-1.5 text-slate-400 hover:text-white"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteConversation(c.id)}
                      title="Supprimer"
                      className="p-1.5 text-slate-400 hover:text-rose-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : leftTab === 'pipeline' ? (
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {agentSteps.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400 bg-[#0B0F19] border border-slate-800 rounded-xl">
                Aucune action exécutée pour le moment.
              </div>
            ) : (
              agentSteps.map((step, idx) => (
                <div
                  key={idx}
                  className="p-3.5 rounded-xl bg-[#0B0F19] border border-slate-800 flex items-start justify-between gap-3"
                >
                  <div className="space-y-0.5">
                    <p className="text-xs font-semibold text-indigo-300">{step.agent}</p>
                    <p className="text-xs text-slate-200 leading-relaxed">{step.action}</p>
                  </div>
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                </div>
              ))
            )}
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
            {messages.length === 0 && !generating ? (
              <div className="max-w-2xl mx-auto p-6 rounded-xl bg-[#0B0F19] border border-slate-800/80 space-y-2 mt-6">
                <div className="flex items-center gap-2 text-indigo-400 text-sm font-semibold">
                  <Sparkles className="w-4 h-4" />
                  <span>ASSANE AI</span>
                </div>
                <p className="text-sm text-slate-400 leading-relaxed">
                  Décrivez votre application ou posez votre question ci-dessous. ASSANE AI prend le temps nécessaire pour concevoir les fichiers, exécuter, tester, corriger et inspecter la conformité avant d&apos;afficher l&apos;aperçu final.
                </p>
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
                    className={`flex gap-3 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    {msg.role !== 'user' && (
                      <div className="w-7 h-7 rounded-lg bg-indigo-600/20 border border-indigo-500/40 flex items-center justify-center shrink-0 mt-0.5">
                        <svg className="w-4 h-4" viewBox="0 0 128 128" fill="none" aria-hidden="true">
                          <path d="M64 20L104 100H82L64 62L46 100H24L64 20Z" fill="#818CF8" />
                          <path d="M49 84H79" stroke="#F8FAFC" strokeWidth="7" strokeLinecap="round" />
                        </svg>
                      </div>
                    )}

                    <div
                      className={`max-w-[88%] rounded-xl px-4 py-3 text-xs sm:text-sm leading-relaxed space-y-2 ${
                        msg.role === 'user'
                          ? 'bg-indigo-600 text-white'
                          : 'bg-[#0B0F19] border border-slate-800 text-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3 text-[11px] opacity-75">
                        <span className="font-medium">
                          {msg.role === 'user' ? 'Vous' : msg.agent || 'ASSANE AI'}
                        </span>
                        {msg.artifactsCount > 0 && (
                          <span className="font-mono tabular-nums text-emerald-300">
                            {msg.artifactsCount} artefact(s)
                          </span>
                        )}
                      </div>
                      <div className="whitespace-pre-wrap">{msg.content}</div>
                      {msg.role !== 'user' && msg.artifactsCount > 0 && canShowWebApkPreview && (
                        <div className="flex flex-wrap items-center gap-3 pt-1.5 border-t border-slate-800/80">
                          <button
                            type="button"
                            onClick={() => {
                              setInspectedFilePath(null);
                              setRightMode('preview');
                            }}
                            className="text-[11px] font-medium text-indigo-300 hover:text-indigo-200"
                          >
                            Voir l&apos;aperçu Web &amp; APK →
                          </button>
                          <button
                            type="button"
                            onClick={onOpenFullDeploy}
                            className="text-[11px] font-medium text-emerald-300 hover:text-emerald-200"
                          >
                            Déploiement &amp; APK
                          </button>
                        </div>
                      )}

                      {msg.role === 'assistant' && (
                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/80">
                          <button
                            type="button"
                            onClick={() => handleCopyMessage(msg.id, msg.content)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium bg-[#101626] hover:bg-slate-800 border border-slate-700/80 text-slate-200 rounded-md transition-colors"
                          >
                            {copiedMsgId === msg.id ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-400" />
                                <span>Copié</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3 text-indigo-400" />
                                <span>Copier</span>
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={generating || !precedingUserPrompt}
                            onClick={() => handleSend(precedingUserPrompt)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium bg-[#101626] hover:bg-slate-800 disabled:opacity-50 border border-slate-700/80 text-slate-200 rounded-md transition-colors"
                          >
                            <RotateCcw className="w-3 h-3 text-indigo-400" />
                            <span>Régénérer</span>
                          </button>
                        </div>
                      )}
                    </div>

                    {msg.role === 'user' && (
                      <div className="w-7 h-7 rounded-lg bg-slate-800 flex items-center justify-center shrink-0 mt-0.5">
                        <UserIcon className="w-4 h-4 text-slate-300" />
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {/* Real-time AI Speech, Live Coded Files (clickable!), Command Execution, Fix, Retry & Inspection */}
            {generating && (
              <div className="flex gap-3 justify-start">
                <div className="w-7 h-7 rounded-lg bg-indigo-600/20 border border-indigo-500/40 flex items-center justify-center shrink-0 mt-0.5">
                  <Loader2 className="w-4 h-4 text-indigo-400 animate-spin" />
                </div>
                <div className="max-w-[90%] rounded-xl px-4 py-3 bg-[#0B0F19] border border-indigo-500/40 text-xs sm:text-sm text-slate-200 space-y-2.5">
                  <div className="flex items-center gap-2 text-[11px] font-semibold text-indigo-300">
                    <span>ASSANE AI travaille...</span>
                  </div>
                  {liveEntries.length === 0 ? (
                    <p className="text-slate-400 text-xs">Analyse de votre demande en cours...</p>
                  ) : (
                    <div className="space-y-1.5">
                      {liveEntries.map((entry) => (
                        <div
                          key={entry.id}
                          className={`leading-relaxed ${
                            entry.kind === 'cmd_err'
                              ? 'text-rose-300 font-mono text-[11px]'
                              : entry.kind === 'cmd_ok'
                                ? 'text-emerald-300 font-mono text-[11px]'
                                : entry.kind === 'cmd' || entry.kind === 'retry' || entry.kind === 'fix'
                                  ? 'text-amber-300 font-mono text-[11px]'
                                  : entry.kind === 'inspect'
                                    ? 'text-sky-300 text-xs'
                                    : entry.kind === 'file'
                                      ? 'text-indigo-300 font-mono text-[11px]'
                                      : 'text-slate-200 text-xs sm:text-sm'
                          }`}
                        >
                          {entry.text}
                        </div>
                      ))}
                    </div>
                  )}

                  {streamingFiles.length > 0 && (
                    <div className="pt-2 border-t border-slate-800/80 space-y-1.5">
                      <p className="text-[11px] text-slate-400">
                        Appuyez sur un fichier pour voir son code en direct :
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {streamingFiles.map((f) => (
                          <button
                            key={f.path}
                            type="button"
                            onClick={() => handleClickFileToInspect(f.path)}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono rounded-md border transition-colors ${
                              inspectedFilePath === f.path
                                ? 'bg-indigo-600 text-white border-indigo-500'
                                : 'bg-[#101626] hover:bg-slate-800 text-indigo-300 border-slate-700'
                            }`}
                          >
                            <FileCode2 className="w-3 h-3 shrink-0" />
                            <span>{f.path}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>
        )}

        {/* Clickable Coded Files Strip (appears only when files exist & user wants to inspect a specific file) */}
        {!generating && files.length > 0 && (
          <div className="px-3.5 py-2 border-t border-slate-800/80 bg-[#0D1322] flex items-center gap-2 overflow-x-auto shrink-0">
            <span className="text-[11px] text-slate-400 shrink-0">Fichiers :</span>
            {files.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => handleClickFileToInspect(f.path)}
                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-mono rounded border whitespace-nowrap shrink-0 transition-colors ${
                  inspectedFilePath === f.path && rightMode === 'code'
                    ? 'bg-indigo-600 text-white border-indigo-500'
                    : 'bg-[#0B0F19] hover:bg-slate-800 text-slate-300 border-slate-800'
                }`}
              >
                <FileCode2 className="w-3 h-3 text-indigo-400 shrink-0" />
                <span>{f.path}</span>
              </button>
            ))}
          </div>
        )}

        {/* Autonomous Agent Real Tool Strip */}
        {!generating && (
          <div className="border-t border-slate-800/80 bg-[#0D1322] px-3.5 py-2 space-y-2 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setToolsExpanded((v) => !v)}
                className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-300 hover:text-white"
              >
                <Wrench className="w-3.5 h-3.5 text-indigo-400" />
                <span>Outils d’exécution autonome</span>
                {toolsExpanded ? (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                ) : (
                  <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                )}
              </button>
              {runningTool && (
                <span className="inline-flex items-center gap-1 text-[11px] text-indigo-300">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span>Exécution...</span>
                </span>
              )}
            </div>

            {toolsExpanded && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={Boolean(runningTool)}
                    onClick={() => handleRunAgentTool('analyze')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-[#0B0F19] hover:bg-slate-800 border border-slate-700 text-slate-200 rounded-md"
                  >
                    <SearchCheck className="w-3 h-3 text-sky-400" />
                    <span>Analyser</span>
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(runningTool)}
                    onClick={() => handleRunAgentTool('install-deps')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-[#0B0F19] hover:bg-slate-800 border border-slate-700 text-slate-200 rounded-md"
                  >
                    <Package className="w-3 h-3 text-violet-400" />
                    <span>Installer deps</span>
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(runningTool)}
                    onClick={() => handleRunAgentTool('test')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-[#0B0F19] hover:bg-slate-800 border border-slate-700 text-slate-200 rounded-md"
                  >
                    <TestTube2 className="w-3 h-3 text-emerald-400" />
                    <span>Tester</span>
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(runningTool)}
                    onClick={() => handleRunAgentTool('build')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-[#0B0F19] hover:bg-slate-800 border border-slate-700 text-slate-200 rounded-md"
                  >
                    <Hammer className="w-3 h-3 text-amber-400" />
                    <span>Compiler</span>
                  </button>
                  {onQuickBackup && (
                    <button
                      type="button"
                      disabled={Boolean(runningTool) || files.length === 0}
                      onClick={async () => {
                        setRunningTool('backup');
                        try {
                          await onQuickBackup(`Sauvegarde rapide ${project.name}`);
                          setToolOutput({
                            ok: true,
                            title: 'Sauvegarde version',
                            detail: `${files.length} fichier(s) sauvegardé(s) dans ASSANE Cloud.`,
                          });
                        } finally {
                          setRunningTool(null);
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-[#0B0F19] hover:bg-slate-800 disabled:opacity-50 border border-slate-700 text-slate-200 rounded-md"
                    >
                      <Archive className="w-3 h-3 text-emerald-400" />
                      <span>Sauvegarder</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={Boolean(runningTool) || files.length === 0}
                    onClick={() => handleRunAgentTool('deploy')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-indigo-600/90 hover:bg-indigo-500 disabled:opacity-50 text-white rounded-md"
                  >
                    <Rocket className="w-3 h-3" />
                    <span>Déployer</span>
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(runningTool)}
                    onClick={() => handleRunAgentTool('verify')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-[#0B0F19] hover:bg-slate-800 border border-slate-700 text-slate-200 rounded-md"
                  >
                    <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                    <span>Vérifier URL</span>
                  </button>
                </div>

                {toolOutput && (
                  <div
                    className={`p-2.5 rounded-lg border text-[11px] flex items-start justify-between gap-2 ${
                      toolOutput.ok
                        ? 'bg-emerald-950/35 border-emerald-700/60 text-emerald-200'
                        : 'bg-rose-950/35 border-rose-700/60 text-rose-200'
                    }`}
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="font-semibold">{toolOutput.title}</div>
                      <pre className="whitespace-pre-wrap font-mono text-[10px] leading-relaxed max-h-28 overflow-y-auto">
                        {toolOutput.detail}
                      </pre>
                    </div>
                    <button
                      type="button"
                      onClick={() => setToolOutput(null)}
                      className="text-slate-400 hover:text-white shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Composer + Error Banner + Spinning Circular Send Button */}
        <div className="border-t border-slate-800 bg-[#0C111E] p-3.5 space-y-2.5 shrink-0">
          {error && (
            <div className="p-2.5 rounded-lg bg-rose-950/60 border border-rose-800/70 flex items-start gap-2 text-xs text-rose-200">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span className="flex-1">{error}</span>
            </div>
          )}

          {attachedContext && (
            <div className="px-2.5 py-1.5 rounded-md bg-indigo-950/50 border border-indigo-700/50 flex items-center justify-between gap-2 text-[11px] text-indigo-200">
              <span className="truncate font-mono">Pièce jointe : {attachedContext.name}</span>
              <button
                type="button"
                onClick={() => setAttachedContext(null)}
                className="text-slate-400 hover:text-white"
              >
                Retirer
              </button>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
            className="space-y-2"
          >
            <div className="flex items-end gap-2.5">
              <textarea
                rows={3}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                placeholder="Écrivez votre demande à ASSANE AI..."
                className="flex-1 resize-none px-3.5 py-2.5 text-sm bg-[#0B0F19] border border-slate-800 rounded-xl text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
              />
              <button
                type="submit"
                disabled={generating || !prompt.trim()}
                aria-busy={generating}
                title={generating ? 'ASSANE AI répond...' : 'Envoyer'}
                className={`w-11 h-11 flex items-center justify-center rounded-full transition-colors shrink-0 ${
                  generating
                    ? 'bg-indigo-600/90 text-white cursor-wait'
                    : 'bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white'
                }`}
              >
                {generating ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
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
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium bg-[#0B0F19] hover:bg-slate-900 border border-slate-800 text-slate-300 rounded-md"
                >
                  <Paperclip className="w-3 h-3 text-indigo-400" />
                  <span>Importer fichier / image</span>
                </button>

                <select
                  value={agentMode}
                  onChange={(e) => setAgentMode(e.target.value)}
                  className="px-2 py-1 text-[11px] bg-[#0B0F19] border border-slate-800 rounded-md text-indigo-300"
                >
                  {AGENT_MODES.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>

                <select
                  value={preferredEngine}
                  onChange={(e) => onChangeEngine?.(e.target.value as PreferredAiEngine)}
                  title="Sélecteur Double Moteur ASSANE AI (Bascule 429 automatique)"
                  className="px-2 py-1 text-[11px] bg-[#0B0F19] border border-slate-800 rounded-md text-emerald-300"
                >
                  <option value="auto">ASSANE Auto (Dual 429)</option>
                  <option value="zai">ASSANE Flash (Lots rapides)</option>
                  <option value="gemini">ASSANE Core (Précision)</option>
                </select>
              </div>

              <span className="text-[11px] text-slate-500 font-mono tabular-nums">
                {activeFilesList.length} fichier(s) · {tables.length} table(s)
              </span>
            </div>
          </form>
        </div>
      </div>

      {/* Right Panel: ONLY shown when AI finished (Site + APK preview) OR when user clicked a specific file to inspect its code */}
      {showRightPanel && (
        <div className="xl:col-span-6 flex flex-col gap-3 h-full min-h-[580px]">
          <div className="flex items-center justify-between gap-2 bg-[#101626] border border-slate-800/90 rounded-xl px-3 py-2 shrink-0">
            <div className="flex items-center gap-1 flex-wrap">
              {canShowWebApkPreview && (
                <button
                  type="button"
                  onClick={() => {
                    setInspectedFilePath(null);
                    setRightMode('preview');
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                    rightMode === 'preview'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>Aperçu Web &amp; APK</span>
                </button>
              )}

              {inspectedFile && (
                <button
                  type="button"
                  onClick={() => setRightMode('code')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                    rightMode === 'code'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" />
                  <span className="font-mono">{inspectedFile.path}</span>
                </button>
              )}

              {canShowWebApkPreview && tables.length > 0 && (
                <button
                  type="button"
                  onClick={() => setRightMode('database')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                    rightMode === 'database'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
                  }`}
                >
                  <Database className="w-3.5 h-3.5" />
                  <span>SQL ({tables.length})</span>
                </button>
              )}
            </div>

            {inspectedFile && (
              <button
                type="button"
                onClick={() => {
                  setInspectedFilePath(null);
                  if (canShowWebApkPreview) setRightMode('preview');
                }}
                title="Fermer l'aperçu du code"
                className="p-1.5 text-slate-400 hover:text-white rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {rightMode === 'code' && inspectedFile ? (
              <div className="flex-1 min-h-0 flex flex-col bg-[#0B0F19] border border-slate-800/90 rounded-xl overflow-hidden">
                <div className="px-3.5 py-2 border-b border-slate-800 bg-[#0E1422] flex items-center justify-between gap-2">
                  <span className="text-xs font-mono text-slate-200 truncate">
                    {inspectedFile.path}
                  </span>
                  {!generating && (
                    <button
                      type="button"
                      onClick={handleSaveInlineCode}
                      disabled={savingCode}
                      className="px-3 py-1 text-[11px] font-semibold bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white rounded-md"
                    >
                      {savingCode ? 'Sauvegarde...' : 'Sauvegarder'}
                    </button>
                  )}
                </div>
                <textarea
                  value={codeDraft}
                  onChange={(e) => setCodeDraft(e.target.value)}
                  readOnly={generating}
                  spellCheck={false}
                  className="flex-1 w-full p-4 bg-[#0B0F19] text-xs font-mono text-slate-100 leading-relaxed resize-none focus:outline-none"
                />
              </div>
            ) : rightMode === 'database' && canShowWebApkPreview ? (
              <div className="flex-1 min-h-0 bg-[#101626] border border-slate-800/90 rounded-xl overflow-y-auto p-4 space-y-3">
                {tables.map((t) => (
                  <div
                    key={t.id}
                    className="bg-[#0B0F19] border border-slate-800 rounded-lg overflow-hidden"
                  >
                    <div className="px-3.5 py-2 border-b border-slate-800 flex items-center justify-between">
                      <span className="text-xs font-mono font-semibold text-white">{t.name}</span>
                      <span className="text-[11px] text-slate-400 tabular-nums">
                        {t.columns.length} colonne(s)
                      </span>
                    </div>
                    <pre className="p-3 text-[11px] font-mono text-slate-300 overflow-x-auto">
                      {t.sqlMigration}
                    </pre>
                  </div>
                ))}
              </div>
            ) : canShowWebApkPreview ? (
              <div className="flex-1 min-h-0">
                <LivePreviewPane
                  projectName={project.name}
                  slug={project.slug}
                  files={files}
                  branding={branding}
                />
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
