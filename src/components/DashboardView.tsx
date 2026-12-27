import {
  Activity,
  AlertCircle,
  Bot,
  Cpu,
  ExternalLink,
  FolderKanban,
  Globe,
  HardDrive,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Rocket,
  ShieldCheck,
  Terminal,
  Wrench,
} from 'lucide-react';
import type {
  ApiConnection,
  HostedSite,
  OperationLog,
  Project,
  WorkspaceResourceUsage,
} from '../types.ts';

interface DashboardViewProps {
  projects: Project[];
  activeProjectId: string;
  hostedSites: HostedSite[];
  operations: OperationLog[];
  apiConnections: ApiConnection[];
  resources: WorkspaceResourceUsage | null;
  onRefreshResources: () => Promise<void>;
  onOpenProjectChat: (projectId: string) => Promise<void>;
  onOpenProjectManager: (projectId: string) => Promise<void>;
  onOpenHosting: () => void;
  onOpenApis: () => void;
  onRunQuickTool: (projectId: string, tool: 'test' | 'build' | 'analyze') => Promise<void>;
  onPublishProject: (projectId: string) => Promise<void>;
  onToggleSiteStatus: (site: HostedSite) => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 Ko';
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} Mo`;
}

function formatUptime(sec: number): string {
  if (sec < 60) return `${sec} s`;
  if (sec < 3600) return `${Math.floor(sec / 60)} min`;
  return `${Math.floor(sec / 3600)} h ${Math.floor((sec % 3600) / 60)} min`;
}

const STATUS_STYLES: Record<string, string> = {
  deployed: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  active: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  ready: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  building: 'bg-sky-50 text-sky-700 border-sky-200',
  draft: 'bg-slate-100 text-slate-600 border-slate-200',
  suspended: 'bg-amber-50 text-amber-800 border-amber-200',
  error: 'bg-rose-50 text-rose-700 border-rose-200',
};

const STATUS_LABELS: Record<string, string> = {
  deployed: 'Publié',
  active: 'Actif',
  ready: 'Prêt',
  building: 'En cours',
  draft: 'Brouillon',
  suspended: 'Suspendu',
  error: 'Erreur',
};

export function DashboardView({
  projects,
  activeProjectId,
  hostedSites,
  operations,
  apiConnections,
  resources,
  onRefreshResources,
  onOpenProjectChat,
  onOpenProjectManager,
  onOpenHosting,
  onOpenApis,
  onRunQuickTool,
  onPublishProject,
  onToggleSiteStatus,
}: DashboardViewProps) {
  const activeSitesCount = hostedSites.filter((s) => s.status === 'active').length;
  const suspendedSitesCount = hostedSites.filter((s) => s.status === 'suspended').length;
  const inProgressCount = projects.filter(
    (p) => p.status === 'draft' || p.status === 'building' || p.status === 'ready'
  ).length;
  const errorOpsCount = operations.filter((o) => o.status === 'error').length;
  const deployOpsCount = operations.filter((o) => o.kind === 'deploy').length + hostedSites.length;

  const siteByProjectId = new Map<string, HostedSite>();
  for (const s of hostedSites) {
    siteByProjectId.set(s.projectId, s);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
            Tableau de bord ASSANE AI HOSTING
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Vue globale de vos projets, sites publiés sur Google Cloud, opérations et ressources en temps réel.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={onRefreshResources}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 rounded-full shadow-xs"
          >
            <RefreshCw className="w-3.5 h-3.5 text-indigo-600" />
            <span>Actualiser</span>
          </button>
          <button
            type="button"
            onClick={onOpenHosting}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-full"
          >
            <Globe className="w-3.5 h-3.5" />
            <span>Ouvrir Hosting</span>
          </button>
        </div>
      </div>

      {/* KPI Metrics Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3.5">
        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-1.5">
          <div className="flex items-center justify-between text-slate-500 text-xs">
            <span>Projets</span>
            <FolderKanban className="w-4 h-4 text-indigo-600" />
          </div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums">{projects.length}</div>
          <div className="text-[11px] text-slate-500">{inProgressCount} en cours</div>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-1.5">
          <div className="flex items-center justify-between text-slate-500 text-xs">
            <span>Sites actifs</span>
            <Globe className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums">{activeSitesCount}</div>
          <div className="text-[11px] text-amber-700">{suspendedSitesCount} suspendu(s)</div>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-1.5">
          <div className="flex items-center justify-between text-slate-500 text-xs">
            <span>Déploiements</span>
            <Rocket className="w-4 h-4 text-sky-600" />
          </div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums">{deployOpsCount}</div>
          <div className="text-[11px] text-slate-500">Cloud Run HTTPS</div>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-1.5">
          <div className="flex items-center justify-between text-slate-500 text-xs">
            <span>Erreurs</span>
            <AlertCircle className={`w-4 h-4 ${errorOpsCount > 0 ? 'text-rose-600' : 'text-emerald-600'}`} />
          </div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums">{errorOpsCount}</div>
          <div className="text-[11px] text-slate-500">Projet actif</div>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-1.5">
          <div className="flex items-center justify-between text-slate-500 text-xs">
            <span>Stockage</span>
            <HardDrive className="w-4 h-4 text-violet-600" />
          </div>
          <div className="text-xl font-bold text-slate-900 tabular-nums">
            {resources ? formatBytes(resources.workspaceBytes + resources.publishedBytes) : '—'}
          </div>
          <div className="text-[11px] text-slate-500">
            {resources ? `${resources.workspaceFiles} fichier(s) ws` : 'Mesure...'}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-1.5">
          <div className="flex items-center justify-between text-slate-500 text-xs">
            <span>Serveur</span>
            <Cpu className="w-4 h-4 text-sky-600" />
          </div>
          <div className="text-xl font-bold text-slate-900 tabular-nums">
            {resources ? `${resources.heapUsedMb} Mo` : '—'}
          </div>
          <div className="text-[11px] text-slate-500">
            {resources ? `Uptime ${formatUptime(resources.uptimeSeconds)}` : 'Actif'}
          </div>
        </div>
      </div>

      {/* Projects Management Table */}
      <section className="rounded-2xl bg-white border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FolderKanban className="w-4 h-4 text-indigo-600" />
            <h2 className="text-sm font-semibold text-slate-900">
              Projets &amp; commandes rapides ({projects.length})
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onOpenProjectManager(activeProjectId || projects[0]?.id || '')}
            className="text-xs font-medium text-indigo-600 hover:text-indigo-800"
          >
            Ouvrir le gestionnaire →
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <th className="py-2.5 px-4 font-medium">Projet</th>
                <th className="py-2.5 px-3 font-medium">Statut</th>
                <th className="py-2.5 px-3 font-medium">Fichiers</th>
                <th className="py-2.5 px-3 font-medium">URL Hébergée</th>
                <th className="py-2.5 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {projects.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
                    Aucun projet enregistré.
                  </td>
                </tr>
              ) : (
                projects.map((p) => {
                  const site = siteByProjectId.get(p.id);
                  const displayStatus = site?.status || p.status;
                  return (
                    <tr
                      key={p.id}
                      className={`hover:bg-slate-50 transition-colors ${
                        p.id === activeProjectId ? 'bg-indigo-50/40' : ''
                      }`}
                    >
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{p.name}</div>
                        <div className="text-[11px] font-mono text-slate-500">{p.slug}</div>
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                            STATUS_STYLES[displayStatus] || STATUS_STYLES.draft
                          }`}
                        >
                          {STATUS_LABELS[displayStatus] || displayStatus}
                        </span>
                      </td>
                      <td className="py-3 px-3 font-mono text-slate-700 tabular-nums">
                        {p.fileCount} · {p.tableCount} tbl
                      </td>
                      <td className="py-3 px-3">
                        {site?.url || p.webUrl ? (
                          <a
                            href={site?.url || p.webUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-mono text-indigo-600 hover:text-indigo-800 max-w-[220px] truncate"
                          >
                            <span className="truncate">{site?.url || p.webUrl}</span>
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </a>
                        ) : (
                          <span className="text-slate-400">Non publié</span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-end gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => onOpenProjectChat(p.id)}
                            title="Ouvrir Chat IA"
                            className="inline-flex items-center gap-1 px-2 py-1 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg"
                          >
                            <Bot className="w-3 h-3 text-indigo-600" />
                            <span>Chat</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenProjectManager(p.id)}
                            title="Gérer fichiers et versions"
                            className="inline-flex items-center gap-1 px-2 py-1 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg"
                          >
                            <Wrench className="w-3 h-3 text-sky-600" />
                            <span>Gérer</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onRunQuickTool(p.id, 'test')}
                            title="Lancer un test DOM/Syntaxe"
                            className="px-2 py-1 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg"
                          >
                            Tester
                          </button>
                          <button
                            type="button"
                            onClick={() => onRunQuickTool(p.id, 'build')}
                            title="Compiler le projet"
                            className="px-2 py-1 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg"
                          >
                            Build
                          </button>
                          <button
                            type="button"
                            onClick={() => onPublishProject(p.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 rounded-lg font-medium"
                          >
                            <Rocket className="w-3 h-3" />
                            <span>{site ? 'Redéployer' : 'Publier'}</span>
                          </button>
                          {site && (
                            <button
                              type="button"
                              onClick={() => onToggleSiteStatus(site)}
                              title={site.status === 'suspended' ? 'Réactiver' : 'Suspendre'}
                              className={`p-1 rounded-lg border ${
                                site.status === 'suspended'
                                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                  : 'bg-amber-50 border-amber-200 text-amber-700'
                              }`}
                            >
                              {site.status === 'suspended' ? (
                                <PlayCircle className="w-3.5 h-3.5" />
                              ) : (
                                <PauseCircle className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Bottom Split: Recent Operations & API/Security Overview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 rounded-2xl bg-white border border-slate-200 shadow-xs overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex items-center gap-2">
            <Activity className="w-4 h-4 text-emerald-600" />
            <h2 className="text-sm font-semibold text-slate-900">Historique des opérations récentes</h2>
          </div>
          <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
            {operations.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Aucune opération enregistrée pour le projet actif.
              </div>
            ) : (
              operations.slice(0, 10).map((op) => (
                <div key={op.id} className="px-5 py-3 flex items-start justify-between gap-3 hover:bg-slate-50">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2">
                      <Terminal className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="text-xs font-medium text-slate-900 truncate">{op.summary}</span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 truncate">
                      {op.kind} · v{op.version}
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase shrink-0 border ${
                      op.status === 'success'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : op.status === 'error'
                          ? 'bg-rose-50 text-rose-700 border-rose-200'
                          : 'bg-sky-50 text-sky-700 border-sky-200'
                    }`}
                  >
                    {op.status}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="lg:col-span-5 rounded-2xl bg-white border border-slate-200 shadow-xs p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-indigo-600" />
              <h2 className="text-sm font-semibold text-slate-900">Sécurité &amp; Intégrations</h2>
            </div>
            <button
              type="button"
              onClick={onOpenApis}
              className="text-xs font-medium text-indigo-600 hover:text-indigo-800"
            >
              Gérer les API →
            </button>
          </div>
          <div className="space-y-2.5 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
              <span className="text-slate-700">Moteurs IA principaux (verrouillés)</span>
              <span className="text-emerald-700 font-semibold">Actifs</span>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
              <span className="text-slate-700">Isolation utilisateurs &amp; workspaces</span>
              <span className="text-emerald-700 font-semibold">Activée</span>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
              <span className="text-slate-700">API personnalisées enregistrées</span>
              <span className="text-slate-900 font-mono font-semibold">{apiConnections.length}</span>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
              <span className="text-slate-700">URL techniques Google Cloud</span>
              <span className="text-sky-700 font-medium">HTTPS Actif</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
