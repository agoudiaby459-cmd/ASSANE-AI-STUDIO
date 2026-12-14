import { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  FolderArchive,
  Globe,
  Pencil,
  Rocket,
  Server,
  Smartphone,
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
}

export function DeployAndInfra({
  mode,
  project,
  files,
  infraStatus,
  onRefreshInfra,
  onUpdateProjectUrls,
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
      a.download = `${project.slug}-web-android.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setProviderMsg(
        `Archive ${project.slug}-web-android.zip téléchargée (${files.length} fichier(s) Web + Capacitor Android).`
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
        name: 'ASSANE Edge Web Hosting',
        ok: Boolean(infraStatus?.integrations.cloudflare.configured),
        detail: infraStatus?.integrations.cloudflare.configured
          ? 'Configuré'
          : 'Configuration serveur requise',
      },
      {
        name: 'ASSANE Cloud & Mobile Build',
        ok: Boolean(infraStatus?.integrations.googleCloud.configured),
        detail: infraStatus?.integrations.googleCloud.configured
          ? 'Configuré'
          : 'Configuration serveur requise',
      },
      {
        name: 'ASSANE Code Sync',
        ok: Boolean(infraStatus?.integrations.github.configured),
        detail: infraStatus?.integrations.github.configured
          ? 'Configuré'
          : 'Configuration serveur requise',
      },
    ];

    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <h2 className="font-display text-xl font-bold text-white">
              ASSANE CLOUD & INFRASTRUCTURE
            </h2>
            <p className="text-sm text-slate-400 mt-1">
              État vérifié en temps réel des services backend, fournisseurs Cloud et outils de compilation du conteneur.
            </p>
          </div>
          <button
            type="button"
            onClick={onRefreshInfra}
            className="px-4 py-2 text-xs font-medium bg-[#121827] hover:bg-slate-800 border border-slate-700 text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            Actualiser les diagnostics
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {services.map((svc) => (
            <div
              key={svc.name}
              className="bg-[#121827] border border-slate-800/80 rounded-xl p-5 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-display text-sm font-semibold text-white">{svc.name}</span>
                {svc.ok ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <XCircle className="w-4 h-4 text-amber-400 shrink-0" />
                )}
              </div>
              <p className="text-xs text-slate-400 font-mono break-words">{svc.detail}</p>
            </div>
          ))}
        </div>

        <div className="bg-[#121827] border border-slate-800/80 rounded-xl p-5 space-y-3">
          <h3 className="font-display text-sm font-semibold text-white">
            Chaîne technique détectée sur le serveur d&apos;exécution
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono">
            <ToolchainBadge label="Docker Engine" active={Boolean(infraStatus?.toolchain.docker)} />
            <ToolchainBadge label="Java JDK" active={Boolean(infraStatus?.toolchain.java)} />
            <ToolchainBadge label="Gradle Android" active={Boolean(infraStatus?.toolchain.gradle)} />
            <ToolchainBadge label="Audit DOM ASSANE" active={Boolean(infraStatus?.toolchain.playwright)} />
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Les services non configurés affichent leur état exact. Pour les activer, renseignez leurs paramètres côté serveur dans votre espace administrateur.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <h2 className="font-display text-xl font-bold text-white">
            Déploiement Web & Package Android
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            Exportez le code source complet Web + Android avec icônes générées, vérifiez les services ASSANE Cloud et testez vos URL publiques.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => handleAutoPublishInView()}
            disabled={busyProvider !== null}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white rounded-lg transition-colors whitespace-nowrap"
          >
            <Rocket className="w-4 h-4" />
            <span>{busyProvider === 'publish' ? 'Publication...' : 'Publier en ligne'}</span>
          </button>

          <button
            type="button"
            onClick={handleExportZip}
            disabled={exportingZip}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white rounded-lg transition-colors whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>{exportingZip ? 'Préparation ZIP...' : 'Télécharger Bundle (.zip)'}</span>
          </button>
        </div>
      </div>

      {providerMsg && (
        <div className="p-3.5 rounded-lg bg-[#121827] border border-slate-700 text-sm text-slate-200">
          {providerMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Web Deployment & URL Verification */}
        <div className="bg-[#121827] border border-slate-800/80 rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Globe className="w-5 h-5 text-indigo-400" />
              <h3 className="font-display text-base font-semibold text-white">Déploiement Web</h3>
            </div>
            <span className="text-xs font-mono text-slate-400">
              {infraStatus?.integrations.cloudflare.configured
                ? 'ASSANE Edge Web configuré'
                : 'ASSANE Edge Web non configuré'}
            </span>
          </div>

          <div className="space-y-2 text-sm text-slate-300">
            <p>
              Votre application inclut <span className="font-mono text-white">public/favicon.svg</span> et{' '}
              <span className="font-mono text-white">public/manifest.webmanifest</span>.
            </p>
            {!infraStatus?.integrations.cloudflare.configured && (
              <p className="text-xs text-amber-300">
                Configuration serveur requise pour publication ASSANE Edge Web directe.
              </p>
            )}
          </div>

          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => handleTestProvider('/api/deploy/test-cloudflare', 'ASSANE Edge Web')}
              disabled={busyProvider !== null}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-[#0B0F19] hover:bg-slate-900 border border-slate-700 text-slate-200 rounded-lg"
            >
              <Cloud className="w-3.5 h-3.5 text-indigo-400" />
              <span>Vérifier ASSANE Edge Web</span>
            </button>

            <button
              type="button"
              onClick={() => handleTestProvider('/api/deploy/test-github', 'ASSANE Code Sync')}
              disabled={busyProvider !== null}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-[#0B0F19] hover:bg-slate-900 border border-slate-700 text-slate-200 rounded-lg"
            >
              <Server className="w-3.5 h-3.5 text-indigo-400" />
              <span>Vérifier ASSANE Code Sync</span>
            </button>
          </div>

          <div className="pt-4 border-t border-slate-800/80 space-y-2.5">
            <label className="block text-xs font-medium text-slate-300">
              Vérifier et associer une URL publique HTTPS déployée
            </label>
            <div className="flex gap-2">
              <input
                type="url"
                placeholder="https://mon-projet.assane.ai"
                value={probeUrl}
                onChange={(e) => setProbeUrl(e.target.value)}
                className="flex-1 px-3 py-2 text-xs font-mono bg-[#0B0F19] border border-slate-800 rounded-lg text-white focus:outline-none focus:border-indigo-500"
              />
              <button
                type="button"
                onClick={handleProbeHttps}
                disabled={busyProvider !== null}
                className="px-3.5 py-2 text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg whitespace-nowrap"
              >
                Tester HTTP
              </button>
            </div>
            {probeResult && <p className="text-xs text-slate-300">{probeResult}</p>}
            {project.webUrl && (
              <div className="pt-2 space-y-2">
                {editingSlug ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={slugDraft}
                      onChange={(e) => setSlugDraft(e.target.value)}
                      className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-[#0B0F19] border border-indigo-500/60 rounded text-white"
                    />
                    <button
                      type="button"
                      onClick={() => handleAutoPublishInView(slugDraft)}
                      className="px-3 py-1.5 text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white rounded"
                    >
                      Republier
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingSlug(false)}
                      className="px-2 py-1.5 text-xs text-slate-400"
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
                      className="inline-flex items-center gap-1.5 text-xs text-indigo-400 hover:text-indigo-300 font-mono break-all"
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
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] bg-[#0B0F19] border border-slate-700 text-slate-200 rounded"
                    >
                      {copiedUrl ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3 text-indigo-400" />}
                      <span>{copiedUrl ? 'Copié' : 'Copier le lien public'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingSlug(true)}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] bg-[#0B0F19] border border-slate-700 text-slate-200 rounded"
                    >
                      <Pencil className="w-3 h-3 text-indigo-400" />
                      <span>Modifier</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Android Capacitor APK Readiness */}
        <div className="bg-[#121827] border border-slate-800/80 rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Smartphone className="w-5 h-5 text-indigo-400" />
              <h3 className="font-display text-base font-semibold text-white">
                Compilation Android APK (Capacitor)
              </h3>
            </div>
            <span className="text-xs font-mono text-slate-400">
              {infraStatus?.toolchain.gradle ? 'Gradle prêt' : 'ASSANE Cloud Build requis'}
            </span>
          </div>

          <div className="space-y-2 text-xs font-mono bg-[#0B0F19] border border-slate-800 rounded-lg p-4 text-slate-300">
            <div>Package ID : {project.packageId}</div>
            <div>Version : {project.apkVersion || '1.0.0'}</div>
            <div>
              AndroidManifest & Mipmap :{' '}
              {files.some((f) => f.path.includes('AndroidManifest.xml'))
                ? 'Générés et synchronisés'
                : 'À synchroniser dans Identité & Icônes'}
            </div>
            <div>
              Workflow GitHub Actions APK (.github/workflows/build-apk.yml) :{' '}
              {files.some((f) => f.path === '.github/workflows/build-apk.yml')
                ? 'Prêt (./gradlew assembleDebug)'
                : 'À générer via Identité & Icônes ou Chat IA'}
            </div>
            <div>
              Java JDK local : {infraStatus?.toolchain.java ? 'Disponible' : 'Absent (compilation cloud GitHub Actions)'}
            </div>
            <div>
              Gradle local : {infraStatus?.toolchain.gradle ? 'Disponible' : 'Absent (compilation cloud GitHub Actions)'}
            </div>
          </div>

          <p className="text-xs text-slate-400 leading-relaxed">
            Votre projet inclut <span className="font-mono text-white">capacitor.config.ts</span>,{' '}
            <span className="font-mono text-white">android/app/build.gradle</span> et le workflow{' '}
            <span className="font-mono text-white">.github/workflows/build-apk.yml</span> pour compiler{' '}
            <span className="font-mono text-white">./gradlew assembleDebug</span> gratuitement sur GitHub Actions et télécharger votre fichier <span className="font-mono text-white">.apk</span>.
          </p>

          <button
            type="button"
            onClick={handleExportZip}
            disabled={exportingZip}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-[#0B0F19] hover:bg-slate-900 border border-slate-700 text-slate-100 rounded-lg"
          >
            <FolderArchive className="w-4 h-4 text-indigo-400" />
            <span>Exporter le projet Android Capacitor (.zip)</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function ToolchainBadge({ label, active }: { label: string; active: boolean }) {
  return (
    <div className="px-3 py-2.5 bg-[#0B0F19] border border-slate-800 rounded-lg flex items-center justify-between gap-2">
      <span className="text-slate-300">{label}</span>
      <span className={active ? 'text-emerald-400' : 'text-slate-500'}>
        {active ? 'Prêt' : 'Absent'}
      </span>
    </div>
  );
}
