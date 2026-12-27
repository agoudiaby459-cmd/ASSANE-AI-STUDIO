import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Bot,
  Check,
  Download,
  History,
  MessageSquarePlus,
  Pencil,
  Search,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import type { ChatMessage, Conversation, Project } from '../types.ts';

interface HistoryViewProps {
  project: Project;
  conversations: Conversation[];
  activeConversationId: string;
  onLoadMessages: (convId: string) => Promise<ChatMessage[]>;
  onResumeConversation: (convId: string) => void;
  onNewConversation: () => Promise<string>;
  onRenameConversation: (convId: string, title: string) => Promise<void>;
  onDeleteConversation: (convId: string) => Promise<void>;
}

function formatFirestoreDate(ts: unknown): string {
  if (
    ts &&
    typeof ts === 'object' &&
    'toDate' in ts &&
    typeof (ts as { toDate: () => Date }).toDate === 'function'
  ) {
    return (ts as { toDate: () => Date }).toDate().toLocaleString('fr-FR', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  return 'À l’instant';
}

export function HistoryView({
  project,
  conversations,
  activeConversationId,
  onLoadMessages,
  onResumeConversation,
  onNewConversation,
  onRenameConversation,
  onDeleteConversation,
}: HistoryViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedConvId, setSelectedConvId] = useState<string>(
    activeConversationId || conversations[0]?.id || ''
  );
  const [previewMessages, setPreviewMessages] = useState<ChatMessage[]>([]);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedConvId && conversations[0]) {
      setSelectedConvId(conversations[0].id);
    } else if (selectedConvId && !conversations.some((c) => c.id === selectedConvId)) {
      setSelectedConvId(conversations[0]?.id || '');
    }
  }, [conversations, selectedConvId]);

  useEffect(() => {
    if (!selectedConvId) {
      setPreviewMessages([]);
      return;
    }
    let cancelled = false;
    setLoadingPreview(true);
    onLoadMessages(selectedConvId)
      .then((msgs) => {
        if (!cancelled) setPreviewMessages(msgs);
      })
      .catch(() => {
        if (!cancelled) setPreviewMessages([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingPreview(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedConvId, onLoadMessages]);

  const filteredConversations = conversations.filter((c) =>
    c.title.toLowerCase().includes(searchQuery.trim().toLowerCase())
  );
  const selectedConversation =
    conversations.find((c) => c.id === selectedConvId) || filteredConversations[0] || null;

  const handleCreateAndOpen = async () => {
    setBusyId('new');
    try {
      const id = await onNewConversation();
      if (id) {
        setSelectedConvId(id);
        onResumeConversation(id);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveRename = async (convId: string) => {
    if (!editingTitle.trim()) {
      setEditingId(null);
      return;
    }
    setBusyId(convId);
    try {
      await onRenameConversation(convId, editingTitle.trim());
      setEditingId(null);
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (convId: string) => {
    setBusyId(convId);
    try {
      await onDeleteConversation(convId);
    } finally {
      setBusyId(null);
    }
  };

  const handleExportMarkdown = () => {
    if (!selectedConversation) return;
    const lines = [
      `# ${selectedConversation.title}`,
      `Projet : ${project.name} (${project.packageId})`,
      `Date : ${formatFirestoreDate(selectedConversation.updatedAt)}`,
      '',
      ...previewMessages.map(
        (m) =>
          `## ${m.role === 'user' ? 'Utilisateur' : m.agent || 'ASSANE AI'}\n\n${m.content}\n`
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.slug}-${selectedConversation.id}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5 max-w-6xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-900">
            Historique des discussions
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            Retrouvez, renommez, exportez et reprenez toutes vos sessions de création Assane AI Studio pour {project.name}.
          </p>
        </div>

        <button
          type="button"
          onClick={handleCreateAndOpen}
          disabled={busyId === 'new'}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white rounded-full transition-colors whitespace-nowrap shrink-0"
        >
          <MessageSquarePlus className="w-4 h-4" />
          <span>Nouvelle discussion</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 min-h-[540px]">
        {/* Left Thread List */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col shadow-xs">
          <div className="p-3 border-b border-slate-200 bg-slate-50/60">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Rechercher une discussion..."
                className="w-full pl-8 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-full text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-indigo-400"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
            {filteredConversations.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <History className="w-6 h-6 text-slate-300 mx-auto" />
                <p className="text-xs text-slate-500">
                  Aucune discussion trouvée dans ce projet.
                </p>
              </div>
            ) : (
              filteredConversations.map((conv) => {
                const isSelected = selectedConversation?.id === conv.id;
                const isEditing = editingId === conv.id;
                return (
                  <div
                    key={conv.id}
                    onClick={() => setSelectedConvId(conv.id)}
                    className={`px-4 py-3.5 cursor-pointer transition-colors ${
                      isSelected ? 'bg-indigo-50/70 border-l-2 border-indigo-600' : 'hover:bg-slate-50'
                    }`}
                  >
                    {isEditing ? (
                      <div
                        className="flex items-center gap-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="text"
                          value={editingTitle}
                          onChange={(e) => setEditingTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleSaveRename(conv.id);
                            if (e.key === 'Escape') setEditingId(null);
                          }}
                          autoFocus
                          className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-indigo-400 rounded-md text-slate-900 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveRename(conv.id)}
                          disabled={busyId === conv.id}
                          className="p-1.5 text-emerald-600 hover:text-emerald-800"
                          title="Enregistrer"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="p-1.5 text-slate-400 hover:text-slate-900"
                          title="Annuler"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 space-y-1">
                          <p className="text-sm font-medium text-slate-900 truncate">{conv.title}</p>
                          <div className="flex items-center gap-2 text-[11px] text-slate-500 tabular-nums">
                            <span className="font-mono text-indigo-600">{conv.agentMode}</span>
                            <span aria-hidden="true">·</span>
                            <span>{formatFirestoreDate(conv.updatedAt || conv.createdAt)}</span>
                          </div>
                        </div>

                        <div
                          className="flex items-center gap-1 shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(conv.id);
                              setEditingTitle(conv.title);
                            }}
                            title="Renommer"
                            className="p-1.5 text-slate-400 hover:text-slate-900 rounded-md hover:bg-slate-200/70"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(conv.id)}
                            disabled={busyId === conv.id}
                            title="Supprimer"
                            className="p-1.5 text-slate-400 hover:text-rose-600 rounded-md hover:bg-rose-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right Transcript Preview */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col shadow-xs">
          {selectedConversation ? (
            <>
              <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/60 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="font-display text-sm font-semibold text-slate-900 truncate">
                    {selectedConversation.title}
                  </h3>
                  <p className="text-xs text-slate-500 tabular-nums">
                    {previewMessages.length} message(s) enregistré(s)
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleExportMarkdown}
                    disabled={previewMessages.length === 0}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 rounded-full disabled:opacity-50"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Exporter (.md)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onResumeConversation(selectedConversation.id)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-full"
                  >
                    <span>Ouvrir dans Chat IA</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-4 bg-[#F8FAFC] max-h-[540px]">
                {loadingPreview ? (
                  <div className="py-12 text-center text-xs text-slate-500">
                    Chargement des échanges...
                  </div>
                ) : previewMessages.length === 0 ? (
                  <div className="py-12 text-center text-xs text-slate-500">
                    Aucun message dans cette discussion pour le moment.
                  </div>
                ) : (
                  previewMessages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`flex gap-3 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                    >
                      {msg.role !== 'user' && (
                        <div className="w-7 h-7 rounded-full bg-indigo-50 border border-indigo-200 flex items-center justify-center shrink-0 mt-0.5">
                          <Bot className="w-4 h-4 text-indigo-600" />
                        </div>
                      )}

                      <div
                        className={`max-w-[85%] rounded-2xl px-4 py-3 text-xs leading-relaxed space-y-1.5 ${
                          msg.role === 'user'
                            ? 'bg-slate-900 text-white'
                            : 'bg-white border border-slate-200 text-slate-800 shadow-xs'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3 text-[11px] opacity-70">
                          <span className="font-medium">
                            {msg.role === 'user' ? 'Vous' : msg.agent || 'ASSANE AI'}
                          </span>
                          <span className="font-mono tabular-nums">
                            {formatFirestoreDate(msg.createdAt)}
                          </span>
                        </div>
                        <div className="whitespace-pre-wrap">{msg.content}</div>
                      </div>

                      {msg.role === 'user' && (
                        <div className="w-7 h-7 rounded-full bg-slate-200 flex items-center justify-center shrink-0 mt-0.5">
                          <UserIcon className="w-4 h-4 text-slate-700" />
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center p-10 text-sm text-slate-500">
              Sélectionnez ou créez une discussion pour consulter son historique.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
