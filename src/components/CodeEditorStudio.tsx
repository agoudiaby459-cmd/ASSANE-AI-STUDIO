import { useEffect, useMemo, useState } from 'react';
import {
  Bot,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  FileCode2,
  Hammer,
  Loader2,
  Plus,
  Save,
  SearchCheck,
  Terminal,
  TestTube2,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type {
  OperationLog,
  PreferredAiEngine,
  Project,
  ProjectBranding,
  ProjectFile,
} from '../types.ts';
import { getAuthHeaders } from '../lib/firebase.ts';
import { ConfirmModal } from './ConfirmModal.tsx';
import { FileTreeExplorer, type TreeFileItem } from './FileTreeExplorer.tsx';
import { LivePreviewPane } from './LivePreviewPane.tsx';
import { SyntaxCodeEditor } from './SyntaxCodeEditor.tsx';

interface CodeEditorStudioProps {
  project: Project;
  files: ProjectFile[];
  branding?: ProjectBranding | null;
  operations?: OperationLog[];
  preferredEngine: PreferredAiEngine;
  onSaveFile: (path: string, language: string, content: string) => Promise<void>;
  onDeleteFile: (fileId: string) => Promise<void>;
  onDeleteAllFiles?: () => Promise<void>;
  onOpenAssistant?: () => void;
  onRunAgentTool?: (tool: 'analyze' | 'test' | 'build' | 'deploy') => Promise<{ ok: boolean; message: string }>;
}

export function CodeEditorStudio({
  project,
  files,
  branding = null,
  operations = [],
  preferredEngine,
  onSaveFile,
  onDeleteFile,
  onDeleteAllFiles,
  onOpenAssistant,
  onRunAgentTool,
}: CodeEditorStudioProps) {
  const [openTabIds, setOpenTabIds] = useState<string[]>([]);
  const [selectedFileId, setSelectedFileId] = useState<string>('');
  const [draftContent, setDraftContent] = useState<string>('');
  const [createdPaths, setCreatedPaths] = useState<Record<string, 'created' | 'updated'>>({});
  const [newPath, setNewPath] = useState('');
  const [showNewFile, setShowNewFile] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fixErrorInput, setFixErrorInput] = useState('');
  const [showFixPanel, setShowFixPanel] = useState(false);
  const [fixing, setFixing] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [showPreview, setShowPreview] = useState(true);
  const [terminalOpen, setTerminalOpen] = useState(true);
  const [runningTool, setRunningTool] = useState<string | null>(null);
  const [localLogs, setLocalLogs] = useState<Array<{ id: string; ok: boolean; cmd: string; output: string; time: string }>>([]);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    action: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const selectedFile = files.find((f) => f.id === selectedFileId) || null;
  const isDirty = Boolean(selectedFile && draftContent !== selectedFile.content);

  // Auto-open the first relevant file when switching projects or loading files
  useEffect(() => {
    setOpenTabIds((prev) => prev.filter((id) => files.some((f) => f.id === id)));
    if (!selectedFileId && files.length > 0) {
      const preferred =
        files.find((f) => f.path === 'src/App.tsx') ||
        files.find((f) => f.path === 'App.tsx') ||
        files.find((f) => f.path === 'index.html') ||
        files[0];
      if (preferred) {
        setSelectedFileId(preferred.id);
        setOpenTabIds([preferred.id]);
      }
    }
  }, [project.id, files, selectedFileId]);

  useEffect(() => {
    if (selectedFile) {
      setDraftContent(selectedFile.content);
    } else {
      setDraftContent('');
    }
  }, [selectedFile?.id, selectedFile?.content]);

  const lineCount = useMemo(() => {
    if (!draftContent) return 1;
    return draftContent.split('\n').length;
  }, [draftContent]);

  const handleSelectTreeFile = (item: TreeFileItem) => {
    setSelectedFileId(item.id);
    setOpenTabIds((prev) => (prev.includes(item.id) ? prev : [...prev, item.id]));
  };

  const handleCloseTab = (fileId: string) => {
    setOpenTabIds((prev) => {
      const next = prev.filter((id) => id !== fileId);
      if (selectedFileId === fileId) {
        setSelectedFileId(next[next.length - 1] || '');
      }
      return next;
    });
  };

  const handleSaveCurrent = async () => {
    if (!selectedFile) return;
    setSaving(true);
    setFeedback(null);
    try {
      await onSaveFile(selectedFile.path, selectedFile.language, draftContent);
      setCreatedPaths((prev) => ({ ...prev, [selectedFile.path]: 'updated' }));
      setFeedback({ ok: true, text: `Fichier ${selectedFile.path} enregistré.` });
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Erreur lors de la sauvegarde.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleCreateFile = async () => {
    const clean = newPath.trim().replace(/^\/+/, '');
    if (!clean) return;
    const ext = clean.split('.').pop() || 'ts';
    setSaving(true);
    setFeedback(null);
    try {
      await onSaveFile(clean, ext, `// ${clean}\n`);
      setCreatedPaths((prev) => ({ ...prev, [clean]: 'created' }));
      setNewPath('');
      setShowNewFile(false);
      setFeedback({ ok: true, text: `Fichier ${clean} créé.` });
    } finally {
      setSaving(false);
    }
  };

  const handleAiFix = async () => {
    if (!selectedFile || !fixErrorInput.trim()) return;
    setFixing(true);
    setFeedback(null);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/ai/fix', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          filePath: selectedFile.path,
          fileContent: draftContent,
          errorOutput: fixErrorInput.trim(),
          preferredEngine,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Échec correction IA.');
      }
      setDraftContent(data.patchedContent);
      await onSaveFile(selectedFile.path, selectedFile.language, data.patchedContent);
      setCreatedPaths((prev) => ({ ...prev, [selectedFile.path]: 'updated' }));
      setFeedback({ ok: true, text: `Correction appliquée (${data.engineUsed}) : ${data.explanation}` });
      setShowFixPanel(false);
      setFixErrorInput('');
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Erreur correction IA.' });
    } finally {
      setFixing(false);
    }
  };

  const handleExecuteRealTool = async (tool: 'analyze' | 'test' | 'build') => {
    if (!onRunAgentTool || runningTool) return;
    setRunningTool(tool);
    setTerminalOpen(true);
    const time = new Date().toLocaleTimeString('fr-FR');
    try {
      const result = await onRunAgentTool(tool);
      setLocalLogs((prev) => [
        {
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          ok: result.ok,
          cmd: `assane-runner ${tool}`,
          output: result.message,
          time,
        },
        ...prev.slice(0, 19),
      ]);
    } catch (err) {
      setLocalLogs((prev) => [
        {
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          ok: false,
          cmd: `assane-runner ${tool}`,
          output: err instanceof Error ? err.message : 'Erreur d’exécution.',
          time,
        },
        ...prev.slice(0, 19),
      ]);
    } finally {
      setRunningTool(null);
    }
  };

  const openTabs = openTabIds
    .map((id) => files.find((f) => f.id === id))
    .filter((f): f is ProjectFile => Boolean(f));

  return (
    <div className="flex flex-col lg:flex-row h-[calc(100vh-48px)] min-h-[600px] bg-[#F8F9FA] text-slate-900 overflow-hidden">
      {/* Left Explorer Column */}
      <aside className="w-full lg:w-64 border-b lg:border-b-0 lg:border-r border-slate-200 bg-white flex flex-col shrink-0 max-h-60 lg:max-h-none">
        <div className="h-10 px-3 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <span className="text-[11px] font-semibold text-slate-700 tracking-wide truncate">
            Explorateur · {project.slug || project.name}
          </span>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setShowNewFile((v) => !v)}
              title="Nouveau fichier"
              className="p-1 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            {files.length > 0 && onDeleteAllFiles && (
              <button
                type="button"
                onClick={() =>
                  setConfirmState({
                    title: 'Effacer tous les fichiers du projet ?',
                    description: `Les ${files.length} fichier(s) de ${project.name} seront supprimés.`,
                    confirmLabel: 'Tout effacer',
                    action: async () => {
                      await onDeleteAllFiles();
                      setSelectedFileId('');
                      setOpenTabIds([]);
                      setDraftContent('');
                      setFeedback({ ok: true, text: 'Tous les fichiers ont été effacés.' });
                    },
                  })
                }
                title="Tout effacer"
                className="p-1 text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {showNewFile && (
          <div className="p-2.5 border-b border-slate-200 bg-slate-50 flex items-center gap-1.5">
            <input
              type="text"
              placeholder="src/App.tsx"
              value={newPath}
              onChange={(e) => setNewPath(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleCreateFile();
                }
              }}
              className="flex-1 min-w-0 px-2 py-1 text-[11px] font-mono bg-white border border-slate-200 rounded text-slate-900 focus:outline-none focus:border-indigo-400"
            />
            <button
              type="button"
              onClick={() => void handleCreateFile()}
              className="px-2 py-1 text-[11px] font-medium bg-slate-900 hover:bg-slate-800 text-white rounded shrink-0"
            >
              Créer
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto">
          <FileTreeExplorer
            files={files}
            selectedPath={selectedFile?.path || null}
            fileStatuses={createdPaths}
            onSelectFile={handleSelectTreeFile}
            onDeleteFile={(file) =>
              setConfirmState({
                title: `Supprimer « ${file.path} » ?`,
                description: 'Ce fichier sera retiré du projet actif.',
                confirmLabel: 'Supprimer',
                action: async () => {
                  await onDeleteFile(file.id);
                  handleCloseTab(file.id);
                  setFeedback({ ok: true, text: `Fichier ${file.path} supprimé.` });
                },
              })
            }
          />
        </div>

        {onOpenAssistant && (
          <div className="p-2.5 border-t border-slate-200 shrink-0 hidden lg:block">
            <button
              type="button"
              onClick={onOpenAssistant}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 flex items-center gap-2.5 text-left transition-colors"
            >
              <div className="w-6 h-6 rounded-lg bg-indigo-50 border border-indigo-200 flex items-center justify-center shrink-0">
                <Bot className="w-3.5 h-3.5 text-indigo-600" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-slate-900 truncate">Assane AI</div>
                <div className="text-[10px] text-slate-500 truncate">Ouvrir le chat agent</div>
              </div>
            </button>
          </div>
        )}
      </aside>

      {/* Center Column: Tabbed Code Editor + Bottom Live Terminal */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Editor Tab Bar */}
        <div className="h-10 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2 px-2 shrink-0">
          <div className="flex items-center gap-0.5 overflow-x-auto min-w-0">
            {openTabs.length === 0 ? (
              <span className="px-2.5 text-xs text-slate-500">Aucun fichier ouvert</span>
            ) : (
              openTabs.map((tab) => {
                const name = tab.path.split('/').pop() || tab.path;
                const active = tab.id === selectedFile?.id;
                return (
                  <div
                    key={tab.id}
                    onClick={() => setSelectedFileId(tab.id)}
                    className={`group flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-t-md cursor-pointer whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                      active
                        ? 'bg-white text-slate-900 border-indigo-600 font-medium'
                        : 'text-slate-500 hover:text-slate-900 border-transparent hover:bg-slate-200/50'
                    }`}
                  >
                    <FileCode2 className="w-3 h-3 text-indigo-600 shrink-0" />
                    <span>{name}</span>
                    {active && isDirty && <span className="text-amber-600 text-[10px]">●</span>}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleCloseTab(tab.id);
                      }}
                      className="p-0.5 text-slate-400 hover:text-slate-900 rounded"
                      aria-label={`Fermer ${name}`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {selectedFile && (
              <>
                <button
                  type="button"
                  onClick={() => setShowFixPanel((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-indigo-700 hover:text-indigo-900 bg-white hover:bg-indigo-50 border border-slate-200 rounded-full whitespace-nowrap"
                >
                  <Wrench className="w-3 h-3" />
                  <span className="hidden xl:inline">Corriger</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveCurrent()}
                  disabled={saving || !isDirty}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-slate-900 hover:bg-slate-800 disabled:opacity-45 text-white rounded-full whitespace-nowrap"
                >
                  <Save className="w-3 h-3" />
                  <span>{saving ? '...' : 'Sauvegarder'}</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setShowPreview((v) => !v)}
              title={showPreview ? 'Masquer l’aperçu' : 'Afficher l’aperçu'}
              className="hidden xl:inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:text-slate-900 bg-white border border-slate-200 rounded-full whitespace-nowrap"
            >
              {showPreview ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
              <span>Aperçu</span>
            </button>
          </div>
        </div>

        {/* Feedback / Fix Banner */}
        {feedback && (
          <div
            className={`px-3 py-1.5 text-[11px] border-b border-slate-200 flex items-center justify-between gap-2 ${
              feedback.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'
            }`}
          >
            <span className="truncate">{feedback.text}</span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-slate-400 hover:text-slate-900"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        {showFixPanel && selectedFile && (
          <div className="p-3 bg-indigo-50/60 border-b border-slate-200 space-y-2 shrink-0">
            <div className="flex items-center justify-between text-[11px] text-indigo-800 font-medium">
              <span>Corriger {selectedFile.path} avec ASSANE AI</span>
              <button type="button" onClick={() => setShowFixPanel(false)} className="text-slate-500 hover:text-slate-900">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                placeholder="Collez le message d'erreur TypeScript, Node ou Vite..."
                value={fixErrorInput}
                onChange={(e) => setFixErrorInput(e.target.value)}
                className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-indigo-400"
              />
              <button
                type="button"
                onClick={() => void handleAiFix()}
                disabled={fixing || !fixErrorInput.trim()}
                className="px-3 py-1.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-md whitespace-nowrap"
              >
                {fixing ? 'Correction...' : 'Appliquer'}
              </button>
            </div>
          </div>
        )}

        {/* Code Area with Colored Syntax Highlighting */}
        <div className="flex-1 min-h-[200px] bg-white overflow-hidden flex flex-col">
          {!selectedFile ? (
            <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-xs text-slate-500 space-y-2">
              <FileCode2 className="w-7 h-7 text-slate-300" />
              <p>Sélectionnez un fichier dans l’explorateur pour afficher et éditer son code.</p>
            </div>
          ) : (
            <SyntaxCodeEditor
              value={draftContent}
              onChange={setDraftContent}
              language={selectedFile.language}
            />
          )}

          {/* Clean Editor Footer Bar */}
          <div className="h-7 px-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-[11px] text-slate-500 font-mono shrink-0">
            <div className="flex items-center gap-3 truncate">
              <span className="truncate">{selectedFile?.path || project.name}</span>
              {selectedFile && <span>{selectedFile.language}</span>}
            </div>
            <div className="flex items-center gap-3 shrink-0 tabular-nums">
              {selectedFile && <span>{lineCount} ligne(s)</span>}
              {selectedFile && (
                <span className={isDirty ? 'text-amber-700' : 'text-emerald-700'}>
                  {isDirty ? 'Modifié' : 'Enregistré'}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Bottom Collapsible Real Execution Terminal */}
        <div
          className={`border-t border-slate-200 bg-[#FAFAFC] flex flex-col shrink-0 transition-all ${
            terminalOpen ? 'h-48 lg:h-56' : 'h-9'
          }`}
        >
          <div className="h-9 px-3 bg-white border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setTerminalOpen((v) => !v)}
              className="inline-flex items-center gap-2 text-[11px] font-semibold text-slate-700 hover:text-slate-900"
            >
              <Terminal className="w-3.5 h-3.5 text-emerald-600" />
              <span className="font-mono">Terminal · assane-ai-runner</span>
              {terminalOpen ? (
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              ) : (
                <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
              )}
            </button>

            {onRunAgentTool && (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={Boolean(runningTool)}
                  onClick={() => void handleExecuteRealTool('analyze')}
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-full"
                >
                  {runningTool === 'analyze' ? (
                    <Loader2 className="w-2.5 h-2.5 animate-spin" />
                  ) : (
                    <SearchCheck className="w-2.5 h-2.5 text-sky-600" />
                  )}
                  <span>Analyser</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(runningTool)}
                  onClick={() => void handleExecuteRealTool('test')}
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-full"
                >
                  {runningTool === 'test' ? (
                    <Loader2 className="w-2.5 h-2.5 animate-spin" />
                  ) : (
                    <TestTube2 className="w-2.5 h-2.5 text-emerald-600" />
                  )}
                  <span>Tester</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(runningTool)}
                  onClick={() => void handleExecuteRealTool('build')}
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-full"
                >
                  {runningTool === 'build' ? (
                    <Loader2 className="w-2.5 h-2.5 animate-spin" />
                  ) : (
                    <Hammer className="w-2.5 h-2.5" />
                  )}
                  <span>Compiler</span>
                </button>
              </div>
            )}
          </div>

          {terminalOpen && (
            <div className="flex-1 overflow-y-auto p-3 font-mono text-[11px] space-y-2">
              {localLogs.length === 0 && operations.length === 0 ? (
                <p className="text-slate-500">
                  Prêt. Lancez Analyser, Tester ou Compiler pour afficher la sortie réelle du backend.
                </p>
              ) : (
                <>
                  {localLogs.map((ln) => (
                    <div key={ln.id} className="space-y-0.5">
                      <div className="flex items-center gap-2 text-slate-500">
                        <span className="text-emerald-700">assane@workspace$</span>
                        <span className="text-slate-900">{ln.cmd}</span>
                        <span className="text-[10px] text-slate-400 ml-auto">{ln.time}</span>
                      </div>
                      <pre
                        className={`whitespace-pre-wrap break-words pl-2 ${
                          ln.ok ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {ln.output}
                      </pre>
                    </div>
                  ))}
                  {operations.slice(0, 6).map((op) => (
                    <div key={op.id} className="space-y-0.5 border-t border-slate-200 pt-1.5">
                      <div className="flex items-center gap-2">
                        <span className={op.status === 'success' ? 'text-emerald-700' : 'text-rose-700'}>
                          {op.status === 'success' ? 'ok' : 'err'}
                        </span>
                        <span className="text-slate-800">{op.summary}</span>
                      </div>
                      {op.logs && (
                        <pre className="whitespace-pre-wrap break-words pl-4 text-slate-500 text-[10px]">
                          {op.logs.slice(0, 280)}
                        </pre>
                      )}
                    </div>
                  ))}
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Right Column: Light Live Browser Preview */}
      {showPreview && (
        <div className="hidden xl:flex w-[40%] min-w-[360px] max-w-[580px] border-l border-slate-200 bg-[#F8F9FA] p-2.5 flex-col shrink-0">
          <div className="flex-1 min-h-0">
            <LivePreviewPane
              projectName={project.name}
              slug={project.slug}
              files={files}
              branding={branding}
              liveUrl={project.webUrl}
            />
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(confirmState)}
        title={confirmState?.title || ''}
        description={confirmState?.description || ''}
        confirmLabel={confirmState?.confirmLabel}
        danger
        loading={confirmBusy}
        onCancel={() => setConfirmState(null)}
        onConfirm={async () => {
          if (!confirmState) return;
          setConfirmBusy(true);
          try {
            await confirmState.action();
          } finally {
            setConfirmBusy(false);
            setConfirmState(null);
          }
        }}
      />
    </div>
  );
}
