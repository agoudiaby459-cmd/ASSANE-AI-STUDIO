import { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  FolderArchive,
  Github,
  Globe,
  Pencil,
  Rocket,
  XCircle,
} from 'lucide-react';
import type { InfraStatusReport, Project, ProjectFile } from '../types.ts';
import { getAuthHeaders } from '../lib/firebase.ts';

interface DeployAndInfraProps {
  mode: 'deploy' | 'infrastructure';
  project: Project;
  files: ProjectFile[];
  infraStatus: InfraStatusReport | null;
  onRefreshInfra: () => Promise<void>;
  onUpdateProjectUrls: (updates: Partial<Pick<Project, 'status' | 'webUrl' | 'apiUrl'>>) => Promise<void>;
  onExportGitHub?: () => Promise<void>;
  onDeployCloudflare?: () => Promise<void>;
  deployBusy?: boolean;
}

export function DeployAndInfra({
  mode,
  project,
  files,
  infraStatus,
  onRefreshInfra,
  onUpdateProjectUrls,
  onExportGitHub,
  onDeployCloudflare,
  deployBusy = false,
}: DeployAndInfraProps) {
  const [exportingZip, setExportingZip] = useState(false);
  const [probeUrl, setProbeUrl] = useState(project.webUrl || '');
  const [probeResult, setProbeResult] = useState<string | null>(null);
  const [providerMsg, setProviderMsg] = useState<string | null>(null);
  const [busyProvider, setBusyProvider] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [editingSlug, setEditingSlug] = useState(false);
  const [slugDraft, setSlugDraft] = useState(project.slug);

  const handleAutoPublishInView = async (customSlug?: string) => {
    if (files.length === 0) {
      setProviderMsg("Générez d'abord une application avec ASSANE AI avant de publier.");
      return;
    }
    setBusyProvider('publish');
    setProviderMsg(null);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/deploy/publish', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          projectId: project.id,
          slug: (customSlug ?? slugDraft) || project.slug,
          previousSlug: project.slug,
          projectName: project.name,
          files: files.map((f) => ({ path: f.path, content: f.content })),
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Erreur publication.');
      await onUpdateProjectUrls({ status: 'deployed', webUrl: data.webUrl });
      setSlugDraft(data.slug || project.slug);
      setEditingSlug(false);
      setProviderMsg(`Publié automatiquement : ${data.webUrl}`);
    } catch (err) {
      setProviderMsg(err instanceof Error ? err.message : 'Erreur publication.');
    } finally {
      setBusyProvider(null);
    }
  };

  const handleExportZip = async () => {
    setExportingZip(true);
    setProviderMsg(null);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/workspace/export-zip', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          projectSlug: project.slug,
          files: files.map((f) => ({ path: f.path, content: f.content })),
        }),
      });
      if (!resp.ok) {
        const errData = await resp.json();
        throw new Error(errData.error || 'Erreur export ZIP.');
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${project.slug}-web.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setProviderMsg(
        `Archive ${project.slug}-web.zip téléchargée (${files.length} fichier(s) Web).`
      );
    } catch (err) {
      setProviderMsg(err instanceof Error ? err.message : 'Erreur export ZIP.');
    } finally {
      setExportingZip(false);
    }
  };

  const handleTestProvider = async (endpoint: string, label: string) => {
    setBusyProvider(label);
    setProviderMsg(null);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch(endpoint, { method: 'POST', headers });
      const data = await resp.json();
      setProviderMsg(`${label} : ${data.message}`);
    } catch (err) {
      setProviderMsg(`${label} : ${err instanceof Error ? err.message : 'Erreur réseau'}`);
    } finally {
      setBusyProvider(null);
    }
  };

  const handleProbeHttps = async () => {
    if (!probeUrl.trim()) return;
    setBusyProvider('probe');
    setProbeResult(null);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/deploy/probe-url', {
        method: 'POST',
        headers,
        body: JSON.stringify({ url: probeUrl.trim() }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Échec vérification URL.');
      }
      if (data.ok) {
        await onUpdateProjectUrls({ webUrl: data.url, status: 'deployed' });
        setProbeResult(`URL vérifiée HTTP ${data.status} en ${data.latencyMs} ms.`);
      } else {
        setProbeResult(
          `URL inaccessible (${data.error || `HTTP ${data.status}`}). Aucune URL fictive n'a été validée.`
        );
      }
    } catch (err) {
      setProbeResult(err instanceof Error ? err.message : 'Erreur vérification URL.');
    } finally {
      setBusyProvider(null);
    }
  };

  if (mode === 'infrastructure') {
    const services = [
      {
        name: 'Serveur Central ASSANE',
        ok: Boolean(infraStatus?.backend.active),
        detail: infraStatus?.backend.active
          ? `${infraStatus.backend.nodeVersion} · Uptime ${infraStatus.backend.uptimeSeconds}s`
          : 'Hors ligne',
      },
      {
        name: 'ASSANE Auth & Cloud DB',
        ok: Boolean(infraStatus?.firebase.configured),
        detail: infraStatus?.firebase.configured
          ? 'Instance ASSANE Cloud active'
          : 'Non configuré',
      },
      {
        name: 'Moteur IA ASSANE',
        ok: Boolean(infraStatus?.ai.zaiConfigured || infraStatus?.ai.geminiConfigured),
        detail: infraStatus?.ai.activeEngine || 'Aucun moteur configuré',
      },
      {
        name: 'ASSANE Vault DB (SQL)',
        ok: Boolean(infraStatus?.integrations.supabase.configured),
        detail: infraStatus?.integrations.supabase.configured
          ? 'Configuré'
          : 'Configuration serveur requise',
      },
      {
        name: 'Cloudflare Pages / Edge Web',
        ok: Boolean(infraStatus?.integrations.cloudflare.configured),
        detail: infraStatus?.integrations.cloudflare.configured
          ? 'Configuré'
          : 'Configurez dans Paramètres > API / Secrets',
      },
      {
        name: 'GitHub Export & Sync',
        ok: Boolean(infraStatus?.integrations.github.configured),
        detail: infraStatus?.integrations.github.configured
          ? 'Configuré'
          : 'Configurez dans Paramètres > API / Secrets',
      },
      {
        name: 'ASSANE Cloud & Mobile Build',
        ok: Boolean(infraStatus?.integrations.googleCloud.configured),
        detail: infraStatus?.integrations.googleCloud.configured
          ? 'Configuré'
          : 'Configuration serveur requise',
      },
    ];

    const runtimeEntries = infraStatus?.runtimes?.tools
      ? Object.values(infraStatus.runtimes.tools)
      : [];

    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h2 className="font-display text-xl font-bold text-slate-900">
              ASSANE CLOUD & INFRASTRUCTURE
            </h2>
            <p className="text-sm text-slate-600 mt-1">
              État vérifié en temps réel des services backend, fournisseurs Cloud et runtimes polyglottes du conteneur.
            </p>
          </div>
          <button
            type="button"
            onClick={onRefreshInfra}
            className="px-4 py-2 text-xs font-medium bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 rounded-full transition-colors whitespace-nowrap shrink-0"
          >
            Actualiser les diagnostics
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {services.map((svc) => (
            <div
              key={svc.name}
              className="bg-white border border-slate-200 shadow-xs rounded-2xl p-5 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-display text-sm font-semibold text-slate-900">{svc.name}</span>
                {svc.ok ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <XCircle className="w-4 h-4 text-amber-600 shrink-0" />
                )}
              </div>
              <p className="text-xs text-slate-500 font-mono break-words">{svc.detail}</p>
            </div>
          ))}
        </div>

        <div className="bg-white border border-slate-200 shadow-xs rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Chaîne technique &amp; runtimes détectés sur le serveur d&apos;exécution
            </h3>
            <span className="font-mono text-[11px] text-slate-500">
              {infraStatus?.runtimes?.availableList.length || 0} runtime(s) disponible(s) ·{' '}
              {infraStatus?.runtimes?.missingList.length || 0} absent(s)
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 text-xs font-mono">
            <ToolchainBadge
              label="Docker Engine"
              active={Boolean(infraStatus?.toolchain.docker)}
            />
            <ToolchainBadge
              label="Playwright (paquet)"
              active={Boolean(infraStatus?.browser?.packageInstalled ?? infraStatus?.toolchain.playwright)}
            />
            <ToolchainBadge
              label="Chromium headless"
              active={Boolean(infraStatus?.browser?.available ?? infraStatus?.toolchain.chromium)}
              detail={infraStatus?.browser?.executablePath ? 'binaire détecté' : undefined}
            />
            <ToolchainBadge
              label="Cloudflare Pages"
              active={Boolean(infraStatus?.integrations.cloudflare.configured)}
            />
          </div>
          {runtimeEntries.length > 0 && (
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <div className="text-xs font-medium text-slate-800">
                Runtimes polyglottes &amp; outils système (état réel vérifié)
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 text-[11px] font-mono">
                {runtimeEntries.map((tool) => (
                  <div
                    key={tool.name}
                    title={tool.available ? `${tool.version || 'OK'} (${tool.path})` : 'Absent dans ce conteneur'}
                    className={`px-2.5 py-2 rounded-lg border flex flex-col gap-0.5 ${
                      tool.available
                        ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                        : 'bg-slate-50 border-slate-200 text-slate-400'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="truncate font-semibold">{tool.name}</span>
                      <span className="shrink-0 text-[10px]">
                        {tool.available ? 'Disponible' : 'Absent'}
                      </span>
                    </div>
                    {tool.available && tool.version && (
                      <span className="truncate text-[9px] text-emerald-700/80">
                        {tool.version}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {infraStatus?.providers && infraStatus.providers.length > 0 && (
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <div className="text-xs font-medium text-slate-800">
                Fournisseurs IA &amp; slots extensibles (aucune valeur de clé affichée)
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 text-[11px]">
                {infraStatus.providers.map((prov) => (
                  <div
                    key={prov.id}
                    className="p-2.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-800 truncate">{prov.label}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded border text-[9px] font-medium shrink-0 ${
                          prov.configured
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-white text-slate-500 border-slate-200'
                        }`}
                      >
                        {prov.configured ? 'Configuré' : 'Absent'}
                      </span>
                    </div>
                    <div className="font-mono text-[10px] text-slate-500 truncate">
                      {prov.requiredEnvVars.join(' + ')} ·{' '}
                      {prov.adapterStatus === 'integrated' ? 'intégré' : 'slot extensible'}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {infraStatus?.containerLimitations && infraStatus.containerLimitations.length > 0 && (
            <div className="pt-3 border-t border-slate-100 space-y-1.5">
              <div className="text-xs font-medium text-amber-900">
                Limitations réelles de l&apos;hébergement détectées
              </div>
              <ul className="list-disc pl-4 text-xs text-amber-800/90 space-y-1">
                {infraStatus.containerLimitations.map((lim, i) => (
                  <li key={i}>{lim}</li>
                ))}
              </ul>
            </div>
          )}

          <p className="text-xs text-slate-500 leading-relaxed">
            Les services et runtimes non installés affichent leur état réel sans simulation. L&apos;agent s&apos;adapte automatiquement aux outils disponibles sur ce serveur.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-900">
            Déploiement Web & Cloudflare Pages
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            Déployez directement votre site sur Cloudflare Pages, exportez vers GitHub ou téléchargez le code source complet (.zip).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => handleAutoPublishInView()}
            disabled={busyProvider !== null}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-amber-50 hover:bg-amber-100 border border-amber-200 disabled:opacity-60 text-amber-900 rounded-full transition-colors whitespace-nowrap"
          >
            <Rocket className="w-4 h-4" />
            <span>{busyProvider === 'publish' ? 'Publication...' : 'Publier en ligne'}</span>
          </button>

          <button
            type="button"
            onClick={handleExportZip}
            disabled={exportingZip}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white rounded-full transition-colors whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>{exportingZip ? 'Préparation ZIP...' : 'Télécharger Bundle (.zip)'}</span>
          </button>
        </div>
      </div>

      {providerMsg && (
        <div className="p-3.5 rounded-xl bg-white border border-slate-200 shadow-xs text-sm text-slate-800">
          {providerMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Web Deployment & URL Verification */}
        <div className="bg-white border border-slate-200 shadow-xs rounded-2xl p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Globe className="w-5 h-5 text-indigo-600" />
              <h3 className="font-display text-base font-semibold text-slate-900">Déploiement Web</h3>
            </div>
            <span className="text-xs font-mono text-slate-500">
              {infraStatus?.integrations.cloudflare.configured
                ? 'ASSANE Edge Web configuré'
                : 'ASSANE Edge Web non configuré'}
            </span>
          </div>

          <div className="space-y-2 text-sm text-slate-600">
            <p>
              Votre application inclut <span className="font-mono text-slate-900">public/favicon.svg</span> et{' '}
              <span className="font-mono text-slate-900">public/manifest.webmanifest</span>.
            </p>
            {!infraStatus?.integrations.cloudflare.configured && (
              <p className="text-xs text-amber-700">
                Configuration serveur requise pour publication ASSANE Edge Web directe.
              </p>
            )}
          </div>

          <div className="flex flex-wrap gap-2.5">
            {onExportGitHub && (
              <button
                type="button"
                onClick={() => void onExportGitHub()}
                disabled={busyProvider !== null || deployBusy}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white rounded-xl"
              >
                <Github className="w-3.5 h-3.5" />
                <span>Exporter vers GitHub</span>
              </button>
            )}
            {onDeployCloudflare && (
              <button
                type="button"
                onClick={() => void onDeployCloudflare()}
                disabled={busyProvider !== null || deployBusy}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold bg-orange-600 hover:bg-orange-700 disabled:opacity-60 text-white rounded-xl"
              >
                <Cloud className="w-3.5 h-3.5" />
                <span>Déployer sur Cloudflare</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => handleTestProvider('/api/deploy/test-github', 'GitHub')}
              disabled={busyProvider !== null || deployBusy}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-xl"
            >
              <Github className="w-3.5 h-3.5 text-slate-700" />
              <span>Tester GitHub</span>
            </button>
            <button
              type="button"
              onClick={() => handleTestProvider('/api/deploy/test-cloudflare', 'Cloudflare Pages')}
              disabled={busyProvider !== null || deployBusy}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-xl"
            >
              <Cloud className="w-3.5 h-3.5 text-orange-600" />
              <span>Tester Cloudflare</span>
            </button>
          </div>

          <div className="pt-4 border-t border-slate-100 space-y-2.5">
            <label className="block text-xs font-medium text-slate-700">
              Vérifier et associer une URL publique HTTPS déployée
            </label>
            <div className="flex gap-2">
              <input
                type="url"
                placeholder="https://mon-projet.assane.ai"
                value={probeUrl}
                onChange={(e) => setProbeUrl(e.target.value)}
                className="flex-1 px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:border-indigo-400 focus:bg-white"
              />
              <button
                type="button"
                onClick={handleProbeHttps}
                disabled={busyProvider !== null}
                className="px-3.5 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-xl whitespace-nowrap"
              >
                Tester HTTP
              </button>
            </div>
            {probeResult && <p className="text-xs text-slate-600">{probeResult}</p>}
            {project.webUrl && (
              <div className="pt-2 space-y-2">
                {editingSlug ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={slugDraft}
                      onChange={(e) => setSlugDraft(e.target.value)}
                      className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-indigo-300 rounded-lg text-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => handleAutoPublishInView(slugDraft)}
                      className="px-3 py-1.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg"
                    >
                      Republier
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingSlug(false)}
                      className="px-2 py-1.5 text-xs text-slate-500"
                    >
                      Annuler
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={project.webUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs text-indigo-600 hover:text-indigo-800 font-mono break-all"
                    >
                      <span>{project.webUrl}</span>
                      <ExternalLink className="w-3 h-3 shrink-0" />
                    </a>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!project.webUrl) return;
                        await navigator.clipboard.writeText(project.webUrl).catch(() => {});
                        setCopiedUrl(true);
                        setTimeout(() => setCopiedUrl(false), 2000);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] bg-slate-50 border border-slate-200 text-slate-700 rounded-lg"
                    >
                      {copiedUrl ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3 text-indigo-600" />}
                      <span>{copiedUrl ? 'Copié' : 'Copier le lien public'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingSlug(true)}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] bg-slate-50 border border-slate-200 text-slate-700 rounded-lg"
                    >
                      <Pencil className="w-3 h-3 text-indigo-600" />
                      <span>Modifier</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Export Web Archive & Site Summary */}
        <div className="bg-white border border-slate-200 shadow-xs rounded-2xl p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <FolderArchive className="w-5 h-5 text-indigo-600" />
              <h3 className="font-display text-base font-semibold text-slate-900">
                Export Web & Identifiant du site
              </h3>
            </div>
            <span className="text-xs font-mono text-slate-500">
              {files.length} fichier(s)
            </span>
          </div>

          <div className="space-y-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-xl p-4 text-slate-700">
            <div>Nom du projet : {project.name}</div>
            <div>Nom de site (slug Cloudflare) : {project.slug}</div>
            <div>URL de production : {project.webUrl || 'Non encore publié'}</div>
            <div>
              Cloudflare Pages :{' '}
              {infraStatus?.integrations.cloudflare.configured
                ? 'Connecté et prêt'
                : 'À configurer dans Paramètres > API / Secrets'}
            </div>
            <div>
              GitHub Export :{' '}
              {infraStatus?.integrations.github.configured
                ? 'Connecté et prêt'
                : 'À configurer dans Paramètres > API / Secrets'}
            </div>
          </div>

          <p className="text-xs text-slate-500 leading-relaxed">
            Votre site web est prêt pour un déploiement direct sur Cloudflare Pages (<span className="font-mono text-slate-900">{project.slug}.pages.dev</span>) ou en export ZIP autonome.
          </p>

          <button
            type="button"
            onClick={handleExportZip}
            disabled={exportingZip}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 rounded-xl"
          >
            <FolderArchive className="w-4 h-4 text-indigo-600" />
            <span>Télécharger le site Web (.zip)</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function ToolchainBadge({ label, active, detail }: { label: string; active: boolean; detail?: string }) {
  return (
    <div
      title={detail}
      className="px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between gap-2"
    >
      <span className="text-slate-700 truncate">{label}</span>
      <span className={active ? 'text-emerald-700 font-semibold shrink-0' : 'text-slate-400 shrink-0'}>
        {active ? 'Disponible' : 'Absent'}
      </span>
    </div>
  );
}
