import { useEffect, useState } from 'react';
import { FileCode2, Plus, Save, Trash2, Wrench } from 'lucide-react';
import type { PreferredAiEngine, Project, ProjectFile } from '../types.ts';
import { getAuthHeaders } from '../lib/firebase.ts';
import { ConfirmModal } from './ConfirmModal.tsx';

interface CodeEditorStudioProps {
  project: Project;
  files: ProjectFile[];
  preferredEngine: PreferredAiEngine;
  onSaveFile: (path: string, language: string, content: string) => Promise<void>;
  onDeleteFile: (fileId: string) => Promise<void>;
  onDeleteAllFiles?: () => Promise<void>;
}

export function CodeEditorStudio({
  project,
  files,
  preferredEngine,
  onSaveFile,
  onDeleteFile,
  onDeleteAllFiles,
}: CodeEditorStudioProps) {
  const [selectedFileId, setSelectedFileId] = useState<string>('');
  const selectedFile = files.find((f) => f.id === selectedFileId) || null;

  const [draftContent, setDraftContent] = useState<string>(selectedFile?.content || '');
  const [newPath, setNewPath] = useState('');
  const [showNewFile, setShowNewFile] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fixErrorInput, setFixErrorInput] = useState('');
  const [showFixPanel, setShowFixPanel] = useState(false);
  const [fixing, setFixing] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    action: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  useEffect(() => {
    if (selectedFile) {
      setDraftContent(selectedFile.content);
    }
  }, [selectedFile?.id, selectedFile?.content]);

  const handleSaveCurrent = async () => {
    if (!selectedFile) return;
    setSaving(true);
    setFeedback(null);
    try {
      await onSaveFile(selectedFile.path, selectedFile.language, draftContent);
      setFeedback(`Fichier ${selectedFile.path} enregistré.`);
    } finally {
      setSaving(false);
    }
  };

  const handleCreateFile = async () => {
    const clean = newPath.trim().replace(/^\/+/, '');
    if (!clean) return;
    const ext = clean.split('.').pop() || 'ts';
    setSaving(true);
    try {
      await onSaveFile(clean, ext, `// ${clean}\n`);
      setNewPath('');
      setShowNewFile(false);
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
      setFeedback(`Correction appliquée (${data.engineUsed}) : ${data.explanation}`);
      setShowFixPanel(false);
      setFixErrorInput('');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Erreur correction IA.');
    } finally {
      setFixing(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <h2 className="font-display text-xl font-bold text-white">
            Éditeur de Code & Gestionnaire de Fichiers
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            Modifiez les fichiers sources Web, Backend, SQL et Android de {project.name}.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowNewFile((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#121827] hover:bg-slate-800 border border-slate-700 text-slate-200 rounded-lg"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Nouveau fichier</span>
          </button>

          <button
            type="button"
            onClick={() => setShowFixPanel((v) => !v)}
            disabled={!selectedFile}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#121827] hover:bg-slate-800 border border-slate-700 text-indigo-300 rounded-lg"
          >
            <Wrench className="w-3.5 h-3.5" />
            <span>Corriger avec IA</span>
          </button>

          {files.length > 0 && onDeleteAllFiles && (
            <button
              type="button"
              onClick={() => {
                setConfirmState({
                  title: 'Effacer tous les fichiers du projet ?',
                  description: `Les ${files.length} fichier(s) de ${project.name} seront supprimés. Créez une sauvegarde dans Projets si vous souhaitez pouvoir revenir en arrière.`,
                  confirmLabel: 'Tout effacer',
                  action: async () => {
                    await onDeleteAllFiles();
                    setSelectedFileId('');
                    setDraftContent('');
                    setFeedback('Tous les fichiers ont été effacés.');
                  },
                });
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#121827] hover:bg-rose-950/50 border border-slate-700 hover:border-rose-700 text-rose-300 rounded-lg"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Tout effacer</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleSaveCurrent}
            disabled={!selectedFile || saving}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white rounded-lg"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? 'Sauvegarde...' : 'Sauvegarder'}</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div className="p-3 rounded-lg bg-[#121827] border border-slate-700 text-xs text-slate-200">
          {feedback}
        </div>
      )}

      {showNewFile && (
        <div className="p-4 bg-[#121827] border border-slate-800 rounded-xl flex flex-wrap items-center gap-3">
          <input
            type="text"
            placeholder="ex: src/components/Header.tsx"
            value={newPath}
            onChange={(e) => setNewPath(e.target.value)}
            className="flex-1 min-w-[220px] px-3 py-2 text-xs font-mono bg-[#0B0F19] border border-slate-800 rounded-lg text-white"
          />
          <button
            type="button"
            onClick={handleCreateFile}
            className="px-4 py-2 text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg"
          >
            Créer
          </button>
        </div>
      )}

      {showFixPanel && selectedFile && (
        <div className="p-4 bg-[#121827] border border-indigo-500/40 rounded-xl space-y-3">
          <p className="text-xs font-semibold text-indigo-300">
            Agent Debug : coller l&apos;erreur pour corriger {selectedFile.path}
          </p>
          <textarea
            rows={3}
            placeholder="Collez le message d'erreur TypeScript, Vite, Node ou Gradle..."
            value={fixErrorInput}
            onChange={(e) => setFixErrorInput(e.target.value)}
            className="w-full p-3 text-xs font-mono bg-[#0B0F19] border border-slate-800 rounded-lg text-white"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowFixPanel(false)}
              className="px-3 py-1.5 text-xs text-slate-400"
            >
              Fermer
            </button>
            <button
              type="button"
              onClick={handleAiFix}
              disabled={fixing || !fixErrorInput.trim()}
              className="px-4 py-1.5 text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg"
            >
              {fixing ? 'Correction en cours...' : 'Corriger le fichier'}
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 min-h-[500px]">
        {/* File Tree */}
        <div className="lg:col-span-4 bg-[#121827] border border-slate-800/80 rounded-xl overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-800 text-xs font-semibold text-slate-300">
            Fichiers ({files.length})
          </div>
          <div className="flex-1 overflow-y-auto divide-y divide-slate-800/50">
            {files.map((f) => (
              <div
                key={f.id}
                onClick={() => setSelectedFileId(f.id)}
                className={`px-3.5 py-2.5 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                  selectedFile?.id === f.id ? 'bg-indigo-600/15' : 'hover:bg-slate-800/40'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <FileCode2 className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                  <span className="text-xs font-mono text-slate-200 truncate">{f.path}</span>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setConfirmState({
                      title: `Supprimer « ${f.path} » ?`,
                      description: 'Ce fichier sera retiré du projet actif.',
                      confirmLabel: 'Supprimer',
                      action: async () => {
                        await onDeleteFile(f.id);
                        if (selectedFileId === f.id) {
                          setSelectedFileId('');
                          setDraftContent('');
                        }
                        setFeedback(`Fichier ${f.path} supprimé.`);
                      },
                    });
                  }}
                  title="Supprimer le fichier"
                  className="p-1 text-slate-500 hover:text-rose-400 shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Code Editor — visible only when user clicks a file */}
        <div className="lg:col-span-8 bg-[#0B0F19] border border-slate-800 rounded-xl overflow-hidden flex flex-col">
          {!selectedFile ? (
            <div className="flex-1 flex items-center justify-center p-8 text-center text-xs text-slate-400 min-h-[440px]">
              Appuyez sur un fichier dans la liste pour afficher son code.
            </div>
          ) : (
            <>
              <div className="px-4 py-2.5 bg-[#121827] border-b border-slate-800 flex items-center justify-between text-xs font-mono text-slate-300">
                <span>{selectedFile.path}</span>
                <span className="text-slate-500">{selectedFile.language}</span>
              </div>
              <textarea
                value={draftContent}
                onChange={(e) => setDraftContent(e.target.value)}
                spellCheck={false}
                className="flex-1 w-full p-4 bg-[#0B0F19] text-xs font-mono text-slate-100 leading-relaxed resize-none focus:outline-none min-h-[440px]"
              />
            </>
          )}
        </div>
      </div>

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
