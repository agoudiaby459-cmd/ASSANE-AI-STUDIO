import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Cloud,
  Database,
  ExternalLink,
  Globe,
  Inbox,
  Loader2,
  Pencil,
  RefreshCw,
  Server,
  Trash2,
  Wrench,
} from 'lucide-react';
import type { HostedSite, Project } from '../types.ts';
import { getAuthHeaders } from '../lib/firebase.ts';

interface RuntimeServiceStatus {
  id: string;
  label: string;
  status: 'active' | 'degraded' | 'error' | 'configured-needed';
  badge: string;
  latencyMs: number;
  detail: string;
}

interface RuntimeHealthPayload {
  ok: boolean;
  timestamp: string;
  uptimeSeconds: number;
  services: RuntimeServiceStatus[];
}

interface ProjectRuntimeStat {
  dbCollections: number;
  dbRecords: number;
  formSubmissions: number;
  lastUpdatedAt: string | null;
}

interface ProjectOverviewPayload {
  ok: boolean;
  projectId: string;
  collections: Array<{ name: string; count: number; items: Array<Record<string, unknown>> }>;
  submissions: Array<{
    id: string;
    formName: string;
    fields: Record<string, unknown>;
    createdAt: string;
  }>;
}

interface UnifiedPublishedSite {
  key: string;
  projectId: string;
  hostedSite?: HostedSite;
  name: string;
  slug: string;
  url: string;
  deployedAt: string;
  sourceLabel: string;
}

interface RuntimeHostingPanelProps {
  projects: Project[];
  hostedSites: HostedSite[];
  onEditInStudio: (projectId: string) => Promise<void>;
  onRedeploySite: (projectId: string, hostedSite?: HostedSite) => Promise<void>;
  onDeleteHostedSite: (site: HostedSite) => Promise<void>;
}

function formatDateLabel(raw: unknown): string {
  if (!raw) return 'Récent';
  if (
    typeof raw === 'object' &&
    raw !== null &&
    'toDate' in raw &&
    typeof (raw as { toDate: () => Date }).toDate === 'function'
  ) {
    return (raw as { toDate: () => Date }).toDate().toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  }
  const d = new Date(String(raw));
  if (Number.isNaN(d.getTime())) return 'Récent';
  return d.toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function getServiceIcon(id: string) {
  if (id === 'runtime-api') return Server;
  if (id === 'build-engine') return Wrench;
  if (id === 'persistent-db') return Database;
  return Cloud;
}

export function RuntimeHostingPanel({
  projects,
  hostedSites,
  onEditInStudio,
  onRedeploySite,
  onDeleteHostedSite,
}: RuntimeHostingPanelProps) {
  const [health, setHealth] = useState<RuntimeHealthPayload | null>(null);
  const [statsByProject, setStatsByProject] = useState<Record<string, ProjectRuntimeStat>>({});
  const [loading, setLoading] = useState(false);
  const [expandedProjectId, setExpandedProjectId] = useState<string | null>(null);
  const [overview, setOverview] = useState<ProjectOverviewPayload | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const refreshMonitor = useCallback(async () => {
    setLoading(true);
    try {
      const [hResp, headers] = await Promise.all([
        fetch('/api/runtime/health'),
        getAuthHeaders(),
      ]);
      if (hResp.ok) {
        setHealth((await hResp.json()) as RuntimeHealthPayload);
      }
      const sResp = await fetch('/api/runtime/stats', { headers });
      if (sResp.ok) {
        const data = (await sResp.json()) as { stats?: Record<string, ProjectRuntimeStat> };
        if (data.stats) setStatsByProject(data.stats);
      }
    } catch {
      // Keep previous snapshot
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshMonitor();
  }, [refreshMonitor]);

  const loadProjectOverview = useCallback(async (projectId: string) => {
    setLoadingOverview(true);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch(`/api/runtime/project/${encodeURIComponent(projectId)}/overview`, {
        headers,
      });
      if (resp.ok) {
        setOverview((await resp.json()) as ProjectOverviewPayload);
      }
    } catch {
      setOverview(null);
    } finally {
      setLoadingOverview(false);
    }
  }, []);

  const handleToggleDetails = (projectId: string) => {
    if (expandedProjectId === projectId) {
      setExpandedProjectId(null);
      setOverview(null);
      return;
    }
    setExpandedProjectId(projectId);
    void loadProjectOverview(projectId);
  };

  const handleDeleteSubmission = async (projectId: string, submissionId: string) => {
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch(
        `/api/runtime/forms/${encodeURIComponent(projectId)}/${encodeURIComponent(submissionId)}`,
        { method: 'DELETE', headers }
      );
      if (resp.ok) {
        setFeedback('Soumission supprimée.');
        await loadProjectOverview(projectId);
        await refreshMonitor();
      }
    } catch {
      setFeedback('Impossible de supprimer cette soumission.');
    }
  };

  const unifiedSites = useMemo<UnifiedPublishedSite[]>(() => {
    const out: UnifiedPublishedSite[] = [];
    const seenProjects = new Set<string>();

    for (const s of hostedSites) {
      seenProjects.add(s.projectId);
      out.push({
        key: `hosted-${s.id}`,
        projectId: s.projectId,
        hostedSite: s,
        name: s.projectName,
        slug: s.slug,
        url: s.url,
        deployedAt: formatDateLabel(s.lastDeployedAt || s.updatedAt || s.createdAt),
        sourceLabel: s.url.includes('pages.dev') ? 'Cloudflare Pages' : 'ASSANE Hosting',
      });
    }

    for (const p of projects) {
      if (p.webUrl && !seenProjects.has(p.id)) {
        out.push({
          key: `proj-${p.id}`,
          projectId: p.id,
          name: p.name,
          slug: p.slug,
          url: p.webUrl,
          deployedAt: formatDateLabel(p.updatedAt || p.createdAt),
          sourceLabel: p.webUrl.includes('pages.dev') ? 'Cloudflare Pages' : 'En ligne',
        });
      }
    }

    return out;
  }, [hostedSites, projects]);

  const uptimeMinutes = health ? Math.floor((health.uptimeSeconds || 0) / 60) : 0;

  return (
    <div className="space-y-5">
      {/* 1. 24/7 Server Status Monitor */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-emerald-600" />
              <h3 className="font-display text-base font-semibold text-slate-900">
                Moniteur d&apos;état des serveurs 24/24
              </h3>
            </div>
            <p className="text-xs text-slate-500">
              Infrastructure permanente Cloud Run · Uptime session : {uptimeMinutes} min · Proxy, DB REST et formulaires prêts à l&apos;emploi.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void refreshMonitor()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg disabled:opacity-60"
          >
            {loading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            <span>Actualiser</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {(health?.services || []).map((svc) => {
            const Icon = getServiceIcon(svc.id);
            const isGreen = svc.status === 'active';
            const isAmber = svc.status === 'configured-needed' || svc.status === 'degraded';
            return (
              <div
                key={svc.id}
                className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="w-8 h-8 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0">
                    <Icon className={`w-4 h-4 ${isGreen ? 'text-emerald-600' : isAmber ? 'text-amber-600' : 'text-rose-600'}`} />
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                      isGreen
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                        : isAmber
                          ? 'bg-amber-50 border-amber-200 text-amber-800'
                          : 'bg-rose-50 border-rose-200 text-rose-700'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        isGreen ? 'bg-emerald-500 animate-pulse' : isAmber ? 'bg-amber-500' : 'bg-rose-500'
                      }`}
                    />
                    {svc.badge}
                  </span>
                </div>
                <div>
                  <p className="text-xs font-semibold text-slate-900">{svc.label}</p>
                  <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">{svc.detail}</p>
                </div>
                <div className="text-[10px] font-mono text-slate-500 pt-1 border-t border-slate-200/70">
                  Latence : <span className="text-slate-900 font-semibold">{svc.latencyMs} ms</span>
                </div>
              </div>
            );
          })}
          {!health && (
            <div className="col-span-full py-6 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Vérification des services 24/24...</span>
            </div>
          )}
        </div>
      </section>

      {/* 2. Catalog of Hosted & Published Sites */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Globe className="w-4 h-4 text-indigo-600" />
              <h3 className="font-display text-base font-semibold text-slate-900">
                Mes Sites Publiés ({unifiedSites.length})
              </h3>
            </div>
            <p className="text-xs text-slate-500">
              Gérez vos sites en ligne, leurs bases de données JSON persistantes et les soumissions de formulaires reçues.
            </p>
          </div>
          {feedback && (
            <span className="text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1">
              {feedback}
            </span>
          )}
        </div>

        {unifiedSites.length === 0 ? (
          <div className="p-6 rounded-xl bg-slate-50 border border-dashed border-slate-200 text-center space-y-1.5">
            <Globe className="w-6 h-6 text-slate-400 mx-auto" />
            <p className="text-xs font-medium text-slate-700">Aucun site publié pour le moment</p>
            <p className="text-[11px] text-slate-500">
              Créez une application dans le Studio puis cliquez sur « Déployer sur Cloudflare » pour la retrouver ici.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {unifiedSites.map((site) => {
              const st = statsByProject[site.projectId];
              const isExpanded = expandedProjectId === site.projectId;
              const isBusy = busyKey === site.key;
              return (
                <div
                  key={site.key}
                  className="border border-slate-200 rounded-xl overflow-hidden bg-slate-50/40"
                >
                  <div className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-white border border-slate-200 flex items-center justify-center shrink-0">
                        <Globe className="w-5 h-5 text-indigo-600" />
                      </div>
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-slate-900 truncate">
                            {site.name}
                          </span>
                          <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-700">
                            {site.sourceLabel}
                          </span>
                          <span className="text-[10px] text-slate-500">
                            Publié le {site.deployedAt}
                          </span>
                        </div>
                        <a
                          href={site.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-mono text-indigo-700 hover:text-indigo-900 truncate max-w-full"
                        >
                          <span className="truncate">{site.url}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 pt-0.5">
                          <span className="inline-flex items-center gap-1">
                            <Database className="w-3 h-3 text-emerald-600" />
                            {st?.dbRecords || 0} donnée(s) DB ({st?.dbCollections || 0} coll.)
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Inbox className="w-3 h-3 text-amber-600" />
                            {st?.formSubmissions || 0} soumission(s) formulaire
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <a
                        href={site.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-white hover:bg-slate-100 border border-slate-200 text-slate-800 rounded-lg"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>Ouvrir le site</span>
                      </a>
                      <button
                        type="button"
                        onClick={() => void onEditInStudio(site.projectId)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-white hover:bg-indigo-50 border border-slate-200 text-indigo-700 rounded-lg"
                      >
                        <Pencil className="w-3 h-3" />
                        <span>Modifier dans le Studio</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={async () => {
                          setBusyKey(site.key);
                          try {
                            await onRedeploySite(site.projectId, site.hostedSite);
                            setFeedback(`Redéploiement ouvert pour « ${site.name} ».`);
                          } finally {
                            setBusyKey(null);
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-orange-50 hover:bg-orange-100 border border-orange-200 text-orange-900 rounded-lg disabled:opacity-50"
                      >
                        {isBusy ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3 h-3" />
                        )}
                        <span>Redéployer</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleDetails(site.projectId)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg"
                      >
                        {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                        <span>Données</span>
                      </button>
                      {site.hostedSite && (
                        <button
                          type="button"
                          onClick={async () => {
                            await onDeleteHostedSite(site.hostedSite!);
                            setFeedback(`Site « ${site.name} » retiré du catalogue.`);
                          }}
                          title="Supprimer du catalogue"
                          className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Expanded DB & Form Submissions Drawer */}
                  {isExpanded && (
                    <div className="border-t border-slate-200 bg-white p-4 space-y-4 text-xs">
                      {loadingOverview ? (
                        <div className="py-4 text-center text-slate-500 flex items-center justify-center gap-2">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Chargement des données runtime...</span>
                        </div>
                      ) : !overview || (overview.collections.length === 0 && overview.submissions.length === 0) ? (
                        <p className="text-[11px] text-slate-500">
                          Aucune donnée ni soumission enregistrée pour l&apos;instant via{' '}
                          <code className="font-mono bg-slate-100 px-1 rounded">
                            /api/runtime/db/{site.projectId}/&lt;collection&gt;
                          </code>{' '}
                          ou{' '}
                          <code className="font-mono bg-slate-100 px-1 rounded">
                            /api/runtime/forms/{site.projectId}
                          </code>.
                        </p>
                      ) : (
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                          <div className="space-y-2">
                            <h4 className="font-semibold text-slate-800 flex items-center gap-1.5">
                              <Database className="w-3.5 h-3.5 text-emerald-600" />
                              Collections DB ({overview.collections.length})
                            </h4>
                            {overview.collections.length === 0 ? (
                              <p className="text-[11px] text-slate-500">Aucune collection créée.</p>
                            ) : (
                              overview.collections.map((col) => (
                                <div key={col.name} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                                  <div className="flex items-center justify-between font-mono text-[11px]">
                                    <span className="font-semibold text-slate-900">{col.name}</span>
                                    <span className="text-slate-500">{col.count} enr.</span>
                                  </div>
                                  <pre className="text-[10px] text-slate-600 overflow-x-auto max-h-28 whitespace-pre-wrap break-all">
                                    {JSON.stringify(col.items.slice(0, 3), null, 2)}
                                  </pre>
                                </div>
                              ))
                            )}
                          </div>

                          <div className="space-y-2">
                            <h4 className="font-semibold text-slate-800 flex items-center gap-1.5">
                              <Inbox className="w-3.5 h-3.5 text-amber-600" />
                              Soumissions formulaires ({overview.submissions.length})
                            </h4>
                            {overview.submissions.length === 0 ? (
                              <p className="text-[11px] text-slate-500">Aucune soumission reçue.</p>
                            ) : (
                              <div className="space-y-2 max-h-56 overflow-y-auto">
                                {overview.submissions.map((sub) => (
                                  <div key={sub.id} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                                    <div className="flex items-center justify-between gap-2 text-[10px]">
                                      <span className="font-semibold uppercase text-amber-800">
                                        {sub.formName}
                                      </span>
                                      <div className="flex items-center gap-2">
                                        <span className="text-slate-500">
                                          {new Date(sub.createdAt).toLocaleString('fr-FR')}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => void handleDeleteSubmission(site.projectId, sub.id)}
                                          className="text-slate-400 hover:text-rose-600"
                                          title="Supprimer"
                                        >
                                          <Trash2 className="w-3 h-3" />
                                        </button>
                                      </div>
                                    </div>
                                    <pre className="text-[10px] text-slate-700 whitespace-pre-wrap break-all">
                                      {JSON.stringify(sub.fields, null, 2)}
                                    </pre>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
