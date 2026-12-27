import { useEffect, useState } from 'react';
import {
  ArchiveRestore,
  CheckCircle2,
  FileCode2,
  FolderKanban,
  Hammer,
  History,
  Plus,
  Rocket,
  Save,
  Search,
  TestTube2,
  Trash2,
} from 'lucide-react';
import type {
  OperationLog,
  Project,
  ProjectFile,
  ProjectSnapshot,
} from '../types.ts';
import { ConfirmModal } from './ConfirmModal.tsx';

interface ProjectManagerViewProps {
  projects: Project[];
  activeProject: Project;
  files: ProjectFile[];
  snapshots: ProjectSnapshot[];
  operations: OperationLog[];
  onSelectProject: (projectId: string) => Promise<void>;
  onCreateProject: (input: { name: string; description: string }) => Promise<void>;
  onUpdateProjectMeta: (
    projectId: string,
    updates: { name: string; slug: string; description: string }
  ) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
  onOpenEditorFile: () => void;
  onCreateSnapshot: (label: string, note: string, version: string) => Promise<void>;
  onRestoreSnapshot: (snapshot: ProjectSnapshot) => Promise<void>;
  onDeleteSnapshot: (snapshotId: string) => Promise<void>;
  onRunAgentTool: (tool: 'analyze' | 'test' | 'build' | 'deploy') => Promise<{ ok: boolean; message: string }>;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 o';
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} Mo`;
}

function formatDate(ts: unknown): string {
  if (ts && typeof ts === 'object' && 'toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
    return (ts as { toDate: () => Date }).toDate().toLocaleString('fr-FR');
  }
  return 'À l’instant';
}

export function ProjectManagerView({
  projects,
  activeProject,
  files,
  snapshots,
  operations,
  onSelectProject,
  onCreateProject,
  onUpdateProjectMeta,
  onDeleteProject,
  onOpenEditorFile,
  onCreateSnapshot,
  onRestoreSnapshot,
  onDeleteSnapshot,
  onRunAgentTool,
}: ProjectManagerViewProps) {
  const [showNewForm, setShowNewForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [creating, setCreating] = useState(false);

  const [editName, setEditName] = useState(activeProject.name);
  const [editSlug, setEditSlug] = useState(activeProject.slug);
  const [editDesc, setEditDesc] = useState(activeProject.description);
  const [savingMeta, setSavingMeta] = useState(false);

  const [snapLabel, setSnapLabel] = useState('');
  const [snapVersion, setSnapVersion] = useState(activeProject.apkVersion || '1.0.0');
  const [snapNote, setSnapNote] = useState('');
  const [creatingSnap, setCreatingSnap] = useState(false);

  const [fileSearch, setFileSearch] = useState('');
  const [toolBusy, setToolBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const [confirmState, setConfirmState] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    danger?: boolean;
    action: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const syncDraftFromProject = (p: Project) => {
    setEditName(p.name);
    setEditSlug(p.slug);
    setEditDesc(p.description);
    setSnapVersion(p.apkVersion || '1.0.0');
  };

  useEffect(() => {
    syncDraftFromProject(activeProject);
  }, [activeProject.id, activeProject.name, activeProject.slug, activeProject.description, activeProject.apkVersion]);

  const filteredFiles = files.filter((f) =>
    f.path.toLowerCase().includes(fileSearch.trim().toLowerCase())
  );

  const handleRunTool = async (tool: 'analyze' | 'test' | 'build' | 'deploy') => {
    setToolBusy(tool);
    setFeedback(null);
    try {
      const res = await onRunAgentTool(tool);
      setFeedback({ ok: res.ok, text: res.message });
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Erreur exécution outil.',
      });
    } finally {
      setToolBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
            Gestionnaire de Projets &amp; Versions
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Créez, organisez, sauvegardez et restaurez vos projets avec historique complet des modifications.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowNewForm((v) => !v)}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-full shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Nouveau projet</span>
        </button>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-xl border text-xs ${
            feedback.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {showNewForm && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!newName.trim()) return;
            setCreating(true);
            setFeedback(null);
            try {
              await onCreateProject({ name: newName.trim(), description: newDesc.trim() });
              setNewName('');
              setNewDesc('');
              setShowNewForm(false);
              setFeedback({ ok: true, text: 'Nouveau projet créé et sélectionné.' });
            } catch (err) {
              setFeedback({
                ok: false,
                text: err instanceof Error ? err.message : 'Erreur création projet.',
              });
            } finally {
              setCreating(false);
            }
          }}
          className="p-5 rounded-2xl bg-white border border-indigo-200 shadow-xs space-y-3"
        >
          <h2 className="text-sm font-semibold text-slate-900">Créer un nouveau projet isolé</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              required
              placeholder="Nom du projet (ex: Boutique Dakar)"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:border-indigo-400 focus:bg-white"
            />
            <input
              type="text"
              placeholder="Description courte"
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              className="px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:border-indigo-400 focus:bg-white"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowNewForm(false)}
              className="px-3 py-1.5 text-xs text-slate-500 hover:text-slate-800"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={creating}
              className="px-4 py-1.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-full"
            >
              {creating ? 'Création...' : 'Créer le projet'}
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Left: Project list */}
        <div className="xl:col-span-4 rounded-2xl bg-white border border-slate-200 shadow-xs overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center gap-2 text-xs font-semibold text-slate-800">
            <FolderKanban className="w-4 h-4 text-indigo-600" />
            <span>Vos projets ({projects.length})</span>
          </div>
          <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
            {projects.map((p) => (
              <div
                key={p.id}
                onClick={async () => {
                  await onSelectProject(p.id);
                  syncDraftFromProject(p);
                }}
                className={`p-3.5 cursor-pointer transition-colors flex items-start justify-between gap-2 ${
                  p.id === activeProject.id ? 'bg-indigo-50/70' : 'hover:bg-slate-50'
                }`}
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="text-xs font-semibold text-slate-900 truncate">{p.name}</div>
                  <div className="text-[11px] font-mono text-slate-500 truncate">{p.slug}</div>
                  <div className="text-[11px] text-slate-500">
                    {p.fileCount} fichier(s) · {p.status}
                  </div>
                </div>
                {projects.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setConfirmState({
                        title: `Supprimer le projet « ${p.name} » ?`,
                        description:
                          'Cette action supprime le projet de la liste principale. Assurez-vous d’avoir exporté ou sauvegardé ce dont vous avez besoin.',
                        confirmLabel: 'Supprimer le projet',
                        danger: true,
                        action: async () => {
                          await onDeleteProject(p.id);
                          setFeedback({ ok: true, text: `Projet « ${p.name} » supprimé.` });
                        },
                      });
                    }}
                    title="Supprimer le projet"
                    className="p-1.5 text-slate-400 hover:text-rose-600 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Right: Active project details, tools, explorer, snapshots */}
        <div className="xl:col-span-8 space-y-5">
          {/* Metadata & Real Action Bar */}
          <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">
                Configuration de « {activeProject.name} »
              </h2>
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  disabled={Boolean(toolBusy)}
                  onClick={() => handleRunTool('analyze')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 rounded-lg"
                >
                  <CheckCircle2 className="w-3 h-3 text-sky-600" />
                  <span>{toolBusy === 'analyze' ? 'Analyse...' : 'Analyser'}</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(toolBusy)}
                  onClick={() => handleRunTool('test')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 rounded-lg"
                >
                  <TestTube2 className="w-3 h-3 text-emerald-600" />
                  <span>{toolBusy === 'test' ? 'Test...' : 'Tester'}</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(toolBusy)}
                  onClick={() => handleRunTool('build')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 rounded-lg"
                >
                  <Hammer className="w-3 h-3 text-amber-600" />
                  <span>{toolBusy === 'build' ? 'Build...' : 'Compiler'}</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(toolBusy)}
                  onClick={() => handleRunTool('deploy')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 rounded-lg"
                >
                  <Rocket className="w-3 h-3" />
                  <span>{toolBusy === 'deploy' ? 'Déploiement...' : 'Déployer'}</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] text-slate-500">Nom</label>
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:border-indigo-400 focus:bg-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-500">Slug public</label>
                <input
                  type="text"
                  value={editSlug}
                  onChange={(e) => setEditSlug(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:border-indigo-400 focus:bg-white"
                />
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-slate-500">Description</label>
              <textarea
                rows={2}
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-900 resize-none focus:outline-none focus:border-indigo-400 focus:bg-white"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                disabled={savingMeta}
                onClick={async () => {
                  setSavingMeta(true);
                  setFeedback(null);
                  try {
                    await onUpdateProjectMeta(activeProject.id, {
                      name: editName.trim() || activeProject.name,
                      slug: editSlug.trim() || activeProject.slug,
                      description: editDesc.trim(),
                    });
                    setFeedback({ ok: true, text: 'Métadonnées du projet enregistrées.' });
                  } catch (err) {
                    setFeedback({
                      ok: false,
                      text: err instanceof Error ? err.message : 'Erreur mise à jour.',
                    });
                  } finally {
                    setSavingMeta(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-full"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{savingMeta ? 'Enregistrement...' : 'Enregistrer'}</span>
              </button>
            </div>
          </div>

          {/* Snapshots & Persistent Version Backups */}
          <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-4">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-emerald-600" />
              <h2 className="text-sm font-semibold text-slate-900">
                Sauvegardes &amp; Versions ({snapshots.length})
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <input
                type="text"
                placeholder="Nom de la sauvegarde (ex: Avant refonte menu)"
                value={snapLabel}
                onChange={(e) => setSnapLabel(e.target.value)}
                className="sm:col-span-5 px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-900"
              />
              <input
                type="text"
                placeholder="Version (1.0.0)"
                value={snapVersion}
                onChange={(e) => setSnapVersion(e.target.value)}
                className="sm:col-span-2 px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-xl text-slate-900"
              />
              <input
                type="text"
                placeholder="Note optionnelle"
                value={snapNote}
                onChange={(e) => setSnapNote(e.target.value)}
                className="sm:col-span-3 px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-900"
              />
              <button
                type="button"
                disabled={creatingSnap || files.length === 0}
                onClick={async () => {
                  setCreatingSnap(true);
                  setFeedback(null);
                  try {
                    await onCreateSnapshot(
                      snapLabel.trim() || `Sauvegarde v${snapVersion || '1.0.0'}`,
                      snapNote.trim(),
                      snapVersion.trim() || '1.0.0'
                    );
                    setSnapLabel('');
                    setSnapNote('');
                    setFeedback({ ok: true, text: 'Sauvegarde créée dans ASSANE Cloud.' });
                  } catch (err) {
                    setFeedback({
                      ok: false,
                      text: err instanceof Error ? err.message : 'Erreur sauvegarde.',
                    });
                  } finally {
                    setCreatingSnap(false);
                  }
                }}
                className="sm:col-span-2 px-3 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl"
              >
                {creatingSnap ? '...' : 'Sauvegarder'}
              </button>
            </div>

            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-slate-50/50 max-h-64 overflow-y-auto">
              {snapshots.length === 0 ? (
                <div className="p-5 text-center text-xs text-slate-500">
                  Aucune sauvegarde pour ce projet. Une sauvegarde automatique est aussi créée avant chaque publication ou restauration.
                </div>
              ) : (
                snapshots.map((snap) => (
                  <div key={snap.id} className="p-3 flex items-center justify-between gap-3 bg-white hover:bg-slate-50">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-semibold text-slate-900">{snap.label}</span>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                          v{snap.version}
                        </span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600">
                          {snap.kind}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {snap.fileCount} fichier(s) · {formatBytes(snap.totalBytes)} · {formatDate(snap.createdAt)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmState({
                            title: `Restaurer « ${snap.label} » ?`,
                            description:
                              'Une sauvegarde automatique de l’état actuel sera créée avant de restaurer cette version.',
                            confirmLabel: 'Restaurer',
                            danger: false,
                            action: async () => {
                              await onRestoreSnapshot(snap);
                              setFeedback({ ok: true, text: `Version « ${snap.label} » restaurée.` });
                            },
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-white hover:bg-indigo-50 border border-slate-200 text-indigo-700 rounded-lg"
                      >
                        <ArchiveRestore className="w-3 h-3" />
                        <span>Restaurer</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmState({
                            title: `Supprimer la sauvegarde « ${snap.label} » ?`,
                            description: 'Cette version sauvegardée sera définitivement effacée.',
                            confirmLabel: 'Supprimer',
                            danger: true,
                            action: async () => {
                              await onDeleteSnapshot(snap.id);
                              setFeedback({ ok: true, text: 'Sauvegarde supprimée.' });
                            },
                          })
                        }
                        className="p-1.5 text-slate-400 hover:text-rose-600"
                        title="Supprimer la sauvegarde"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Searchable File Explorer + Change History */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-2xl bg-white border border-slate-200 shadow-xs overflow-hidden flex flex-col">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900">
                  Explorateur ({files.length})
                </span>
                <button
                  type="button"
                  onClick={onOpenEditorFile}
                  className="text-[11px] font-medium text-indigo-600 hover:text-indigo-800"
                >
                  Ouvrir l’éditeur →
                </button>
              </div>
              <div className="p-2.5 border-b border-slate-100">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                  <input
                    type="text"
                    value={fileSearch}
                    onChange={(e) => setFileSearch(e.target.value)}
                    placeholder="Filtrer les fichiers..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900"
                  />
                </div>
              </div>
              <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto">
                {filteredFiles.length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-500">Aucun fichier trouvé.</div>
                ) : (
                  filteredFiles.map((f) => (
                    <div key={f.id} className="px-3.5 py-2 flex items-center justify-between gap-2 hover:bg-slate-50">
                      <div className="flex items-center gap-2 min-w-0">
                        <FileCode2 className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                        <span className="text-[11px] font-mono text-slate-800 truncate">{f.path}</span>
                      </div>
                      <span className="text-[10px] text-slate-500 font-mono shrink-0">
                        {f.language}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="rounded-2xl bg-white border border-slate-200 shadow-xs overflow-hidden flex flex-col">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-900">
                Historique des modifications ({operations.length})
              </div>
              <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                {operations.length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-500">
                    Aucune opération enregistrée.
                  </div>
                ) : (
                  operations.slice(0, 15).map((op) => (
                    <div key={op.id} className="px-3.5 py-2.5 space-y-0.5 hover:bg-slate-50">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-slate-800 truncate">
                          {op.summary}
                        </span>
                        <span
                          className={`text-[10px] font-semibold uppercase ${
                            op.status === 'success'
                              ? 'text-emerald-700'
                              : op.status === 'error'
                                ? 'text-rose-700'
                                : 'text-sky-700'
                          }`}
                        >
                          {op.status}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-500 font-mono">
                        {op.kind} · {formatDate(op.createdAt)}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      <ConfirmModal
        open={Boolean(confirmState)}
        title={confirmState?.title || ''}
        description={confirmState?.description || ''}
        confirmLabel={confirmState?.confirmLabel}
        danger={confirmState?.danger}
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
