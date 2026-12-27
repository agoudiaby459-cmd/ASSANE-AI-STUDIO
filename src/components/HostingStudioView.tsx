import { useEffect, useState } from 'react';
import {
  Activity,
  Archive,
  Check,
  Copy,
  ExternalLink,
  Globe,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Rocket,
  ScrollText,
  Trash2,
} from 'lucide-react';
import type {
  HostedSite,
  HostingLog,
  Project,
  ProjectSnapshot,
  WorkspaceResourceUsage,
} from '../types.ts';
import { ConfirmModal } from './ConfirmModal.tsx';

interface HostingStudioViewProps {
  activeProject: Project;
  filesCount: number;
  hostedSites: HostedSite[];
  snapshots: ProjectSnapshot[];
  resources: WorkspaceResourceUsage | null;
  onLoadLogs: (siteId: string) => Promise<HostingLog[]>;
  onPublishActive: () => Promise<void>;
  onRedeploySite: (site: HostedSite) => Promise<void>;
  onToggleSiteStatus: (site: HostedSite) => Promise<void>;
  onCheckSiteHealth: (site: HostedSite) => Promise<{ message: string; online: boolean }>;
  onBackupActiveProject: (label: string) => Promise<void>;
  onRollbackSnapshot: (snapshot: ProjectSnapshot) => Promise<void>;
  onDeleteHostedSite: (site: HostedSite) => Promise<void>;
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
  return '—';
}

export function HostingStudioView({
  activeProject,
  filesCount,
  hostedSites,
  snapshots,
  resources,
  onLoadLogs,
  onPublishActive,
  onRedeploySite,
  onToggleSiteStatus,
  onCheckSiteHealth,
  onBackupActiveProject,
  onRollbackSnapshot,
  onDeleteHostedSite,
}: HostingStudioViewProps) {
  const [selectedSiteId, setSelectedSiteId] = useState<string>(hostedSites[0]?.id || '');
  const [logs, setLogs] = useState<HostingLog[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busySiteId, setBusySiteId] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const [confirmState, setConfirmState] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    danger?: boolean;
    action: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const selectedSite = hostedSites.find((s) => s.id === selectedSiteId) || hostedSites[0] || null;

  useEffect(() => {
    if (!selectedSite) {
      setLogs([]);
      return;
    }
    if (selectedSite.id !== selectedSiteId) {
      setSelectedSiteId(selectedSite.id);
    }
    let cancelled = false;
    setLoadingLogs(true);
    onLoadLogs(selectedSite.id)
      .then((res) => {
        if (!cancelled) setLogs(res);
      })
      .finally(() => {
        if (!cancelled) setLoadingLogs(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedSite?.id, onLoadLogs]);

  const handleCopy = async (id: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
    } catch {
      // Clipboard ignored
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
            ASSANE AI HOSTING
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Hébergement automatique sur URL techniques HTTPS Google Cloud — aucun domaine personnalisé requis.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            disabled={filesCount === 0}
            onClick={async () => {
              setFeedback(null);
              await onBackupActiveProject(`Backup Hosting ${activeProject.name}`);
              setFeedback({ ok: true, text: 'Sauvegarde du projet actif enregistrée.' });
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white hover:bg-slate-50 disabled:opacity-50 border border-slate-200 text-slate-700 rounded-full"
          >
            <Archive className="w-3.5 h-3.5 text-emerald-600" />
            <span>Sauvegarder</span>
          </button>
          <button
            type="button"
            disabled={publishing || filesCount === 0}
            onClick={async () => {
              setPublishing(true);
              setFeedback(null);
              try {
                await onPublishActive();
                setFeedback({ ok: true, text: `Site « ${activeProject.name} » publié et vérifié.` });
              } catch (err) {
                setFeedback({
                  ok: false,
                  text: err instanceof Error ? err.message : 'Erreur publication.',
                });
              } finally {
                setPublishing(false);
              }
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-amber-50 hover:bg-amber-100 border border-amber-200 disabled:opacity-50 text-amber-900 rounded-full"
          >
            <Rocket className="w-3.5 h-3.5" />
            <span>{publishing ? 'Publication...' : 'Publier le projet actif'}</span>
          </button>
        </div>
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

      {/* Hosting Metrics Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs">
          <div className="text-xs text-slate-500">Sites hébergés</div>
          <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">{hostedSites.length}</div>
        </div>
        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs">
          <div className="text-xs text-slate-500">En ligne</div>
          <div className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">
            {hostedSites.filter((s) => s.status === 'active').length}
          </div>
        </div>
        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs">
          <div className="text-xs text-slate-500">Suspendus (HTTP 503)</div>
          <div className="text-2xl font-bold text-amber-700 mt-1 tabular-nums">
            {hostedSites.filter((s) => s.status === 'suspended').length}
          </div>
        </div>
        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs">
          <div className="text-xs text-slate-500">Espace publié</div>
          <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
            {resources ? formatBytes(resources.publishedBytes) : '—'}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Sites list */}
        <div className="xl:col-span-7 space-y-3">
          {hostedSites.length === 0 ? (
            <div className="p-8 rounded-2xl bg-white border border-slate-200 shadow-xs text-center space-y-2">
              <Globe className="w-8 h-8 text-indigo-600 mx-auto" />
              <p className="text-sm font-semibold text-slate-900">Aucun site publié pour le moment</p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Cliquez sur « Publier le projet actif » pour déployer automatiquement votre application sur une URL HTTPS Google Cloud.
              </p>
            </div>
          ) : (
            hostedSites.map((site) => {
              const isSelected = selectedSite?.id === site.id;
              const isSuspended = site.status === 'suspended';
              return (
                <div
                  key={site.id}
                  onClick={() => setSelectedSiteId(site.id)}
                  className={`p-4 rounded-2xl border shadow-xs transition-colors cursor-pointer space-y-3 ${
                    isSelected
                      ? 'bg-indigo-50/40 border-indigo-300'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold text-slate-900">{site.projectName}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                            isSuspended
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : site.status === 'active'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-rose-50 text-rose-700 border-rose-200'
                          }`}
                        >
                          {isSuspended ? 'Suspendu (503)' : site.status === 'active' ? 'En ligne' : site.status}
                        </span>
                        <span className="text-[10px] font-mono text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded-full">
                          v{site.version}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-xs font-mono text-slate-600">
                        <a
                          href={site.url}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 text-indigo-600 hover:text-indigo-800 truncate max-w-[340px]"
                        >
                          <span className="truncate">{site.url}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleCopy(site.id, site.url);
                          }}
                          className="p-1 text-slate-400 hover:text-slate-700"
                          title="Copier l’URL"
                        >
                          {copiedId === site.id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="text-right text-[11px] font-mono text-slate-500">
                      <div>
                        HTTP {site.lastHttpStatus || '—'} · {site.lastLatencyMs || 0} ms
                      </div>
                      <div>
                        {site.fileCount} fichier(s) · {formatBytes(site.totalBytes)}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      disabled={busySiteId === site.id}
                      onClick={async (e) => {
                        e.stopPropagation();
                        setBusySiteId(site.id);
                        try {
                          const res = await onCheckSiteHealth(site);
                          setFeedback({ ok: res.online, text: `${site.projectName} : ${res.message}` });
                          const refreshed = await onLoadLogs(site.id);
                          setLogs(refreshed);
                        } finally {
                          setBusySiteId(null);
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg"
                    >
                      <Activity className="w-3 h-3 text-emerald-600" />
                      <span>Vérifier santé</span>
                    </button>

                    <button
                      type="button"
                      disabled={busySiteId === site.id}
                      onClick={async (e) => {
                        e.stopPropagation();
                        setBusySiteId(site.id);
                        try {
                          await onRedeploySite(site);
                          setFeedback({ ok: true, text: `Site « ${site.projectName} » redéployé.` });
                          const refreshed = await onLoadLogs(site.id);
                          setLogs(refreshed);
                        } finally {
                          setBusySiteId(null);
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-white hover:bg-indigo-50 border border-slate-200 text-indigo-700 rounded-lg"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Redéployer</span>
                    </button>

                    <button
                      type="button"
                      disabled={busySiteId === site.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (isSuspended) {
                          setBusySiteId(site.id);
                          onToggleSiteStatus(site)
                            .then(async () => {
                              setFeedback({ ok: true, text: `Site « ${site.projectName} » réactivé.` });
                              setLogs(await onLoadLogs(site.id));
                            })
                            .finally(() => setBusySiteId(null));
                        } else {
                          setConfirmState({
                            title: `Suspendre « ${site.projectName} » ?`,
                            description:
                              'Les visiteurs verront immédiatement une page de maintenance HTTP 503 jusqu’à la réactivation.',
                            confirmLabel: 'Suspendre le site',
                            danger: false,
                            action: async () => {
                              await onToggleSiteStatus(site);
                              setFeedback({ ok: true, text: `Site « ${site.projectName} » suspendu (HTTP 503).` });
                              setLogs(await onLoadLogs(site.id));
                            },
                          });
                        }
                      }}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-lg border ${
                        isSuspended
                          ? 'bg-emerald-50 hover:bg-emerald-100 border-emerald-200 text-emerald-700'
                          : 'bg-amber-50 hover:bg-amber-100 border-amber-200 text-amber-800'
                      }`}
                    >
                      {isSuspended ? (
                        <>
                          <PlayCircle className="w-3 h-3" />
                          <span>Réactiver</span>
                        </>
                      ) : (
                        <>
                          <PauseCircle className="w-3 h-3" />
                          <span>Suspendre</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setConfirmState({
                          title: `Retirer « ${site.projectName} » du suivi Hosting ?`,
                          description:
                            'L’entrée et ses journaux Hosting seront supprimés. Les fichiers de votre projet restent intacts.',
                          confirmLabel: 'Retirer',
                          danger: true,
                          action: async () => {
                            await onDeleteHostedSite(site);
                            setFeedback({ ok: true, text: `Entrée Hosting « ${site.projectName} » supprimée.` });
                          },
                        });
                      }}
                      className="ml-auto p-1 text-slate-400 hover:text-rose-600"
                      title="Retirer du suivi Hosting"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Right: Logs & Versions rollback */}
        <div className="xl:col-span-5 space-y-4">
          <div className="rounded-2xl bg-white border border-slate-200 shadow-xs overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center gap-2 text-xs font-semibold text-slate-900">
              <ScrollText className="w-4 h-4 text-indigo-600" />
              <span>
                Journaux Hosting {selectedSite ? `— ${selectedSite.projectName}` : ''}
              </span>
            </div>
            <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
              {loadingLogs ? (
                <div className="p-5 text-center text-xs text-slate-500">Chargement des logs...</div>
              ) : logs.length === 0 ? (
                <div className="p-5 text-center text-xs text-slate-500">
                  Aucun événement Hosting enregistré pour ce site.
                </div>
              ) : (
                logs.map((log) => (
                  <div key={log.id} className="px-4 py-2.5 space-y-0.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`font-mono text-[10px] uppercase font-semibold ${
                          log.level === 'success'
                            ? 'text-emerald-700'
                            : log.level === 'error'
                              ? 'text-rose-700'
                              : log.level === 'warn'
                                ? 'text-amber-700'
                                : 'text-sky-700'
                        }`}
                      >
                        {log.event}
                      </span>
                      <span className="text-[10px] text-slate-500">{formatDate(log.createdAt)}</span>
                    </div>
                    <p className="text-[11px] text-slate-700 leading-relaxed">{log.message}</p>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="rounded-2xl bg-white border border-slate-200 shadow-xs overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-900">
              Versions sauvegardées ({snapshots.length})
            </div>
            <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto">
              {snapshots.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">
                  Aucune sauvegarde disponible pour le projet actif.
                </div>
              ) : (
                snapshots.slice(0, 8).map((snap) => (
                  <div key={snap.id} className="px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-slate-50">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-900 truncate">{snap.label}</div>
                      <div className="text-[10px] text-slate-500 font-mono">
                        v{snap.version} · {snap.fileCount} fichier(s)
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmState({
                          title: `Revenir à « ${snap.label} » ?`,
                          description:
                            'Une sauvegarde de sécurité de l’état actuel sera créée avant le retour arrière.',
                          confirmLabel: 'Restaurer',
                          danger: false,
                          action: async () => {
                            await onRollbackSnapshot(snap);
                            setFeedback({ ok: true, text: `Version « ${snap.label} » restaurée.` });
                          },
                        })
                      }
                      className="px-2.5 py-1 text-[11px] font-medium bg-white hover:bg-indigo-50 border border-slate-200 text-indigo-700 rounded-lg shrink-0"
                    >
                      Restaurer
                    </button>
                  </div>
                ))
              )}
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
