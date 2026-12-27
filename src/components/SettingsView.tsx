import { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  Check,
  Cloud,
  Code2,
  Database,
  FolderKanban,
  Github,
  Globe,
  GraduationCap,
  Image as ImageIcon,
  KeyRound,
  LayoutDashboard,
  Loader2,
  Palette,
  Plus,
  Rocket,
  ShieldCheck,
  Terminal,
  Trash2,
  UserCheck,
} from 'lucide-react';
import type {
  HostedSite,
  InfraStatusReport,
  IntegrationSecretKey,
  IntegrationsStatusPayload,
  PreferredAiEngine,
  Project,
  UserProfile,
  UserSettings,
  WorkspaceView,
} from '../types.ts';
import { getAuthHeaders, signOutAccount } from '../lib/firebase.ts';
import { RuntimeHostingPanel } from './RuntimeHostingPanel.tsx';

interface SettingsViewProps {
  profile: UserProfile | null;
  settings: UserSettings | null;
  infraStatus: InfraStatusReport | null;
  projects: Project[];
  hostedSites: HostedSite[];
  onNavigateView: (view: WorkspaceView) => void;
  onEditProjectInStudio: (projectId: string) => Promise<void>;
  onRedeploySite: (projectId: string, hostedSite?: HostedSite) => Promise<void>;
  onDeleteHostedSite: (site: HostedSite) => Promise<void>;
  onSaveSettings: (
    updates: Pick<UserSettings, 'preferredAiEngine' | 'defaultPackagePrefix' | 'autoTestOnGenerate'>
  ) => Promise<void>;
  onIntegrationsUpdated?: () => Promise<void>;
}

const SETTINGS_MENU_ITEMS: Array<{
  id: WorkspaceView;
  label: string;
  description: string;
  icon: typeof LayoutDashboard;
}> = [
  {
    id: 'dashboard',
    label: 'Tableau de bord',
    description: 'Vue d’ensemble des projets et sites hébergés',
    icon: LayoutDashboard,
  },
  {
    id: 'projects',
    label: 'Projets & Versions',
    description: 'Gérer vos projets, sauvegardes et restaurations',
    icon: FolderKanban,
  },
  {
    id: 'hosting',
    label: 'ASSANE Hosting',
    description: 'Sites publiés, statuts et contrôles de santé',
    icon: Globe,
  },
  {
    id: 'apis',
    label: 'Gestionnaire API',
    description: 'Connexions API externes et vérifications',
    icon: KeyRound,
  },
  {
    id: 'editor',
    label: 'Éditeur avancé',
    description: 'Parcourir et modifier les fichiers du projet',
    icon: Code2,
  },
  {
    id: 'terminal',
    label: 'Exécution avancée',
    description: 'Journal des opérations et outils de build',
    icon: Terminal,
  },
  {
    id: 'database',
    label: 'Base de données',
    description: 'Schémas SQL et structure des tables',
    icon: Database,
  },
  {
    id: 'branding',
    label: 'Identité & Icônes',
    description: 'Logo, palette visuelle et métadonnées app',
    icon: Palette,
  },
  {
    id: 'deploy',
    label: 'Déploiement Web',
    description: 'Publication Cloudflare Pages, GitHub et ASSANE Hosting',
    icon: Rocket,
  },
  {
    id: 'infrastructure',
    label: 'ASSANE Cloud',
    description: 'État réel du serveur et des services connectés',
    icon: Cloud,
  },
  {
    id: 'multimedia',
    label: 'Création multimédia',
    description: 'Raccourcis vers vos prompts images et médias',
    icon: ImageIcon,
  },
  {
    id: 'education',
    label: 'Éducation',
    description: 'Outils pédagogiques, cours et exercices guidés',
    icon: GraduationCap,
  },
];

const INTEGRATION_FIELDS: Array<{
  key: IntegrationSecretKey;
  label: string;
  placeholder: string;
  help: string;
  group: 'github' | 'cloudflare';
}> = [
  {
    key: 'GITHUB_TOKEN',
    label: 'GITHUB_TOKEN',
    placeholder: 'ghp_... ou github_pat_...',
    help: 'Jeton personnel GitHub avec permission repo pour créer un dépôt et envoyer vos fichiers.',
    group: 'github',
  },
  {
    key: 'CLOUDFLARE_API_TOKEN',
    label: 'CLOUDFLARE_API_TOKEN',
    placeholder: 'Jeton API Cloudflare Pages...',
    help: 'Jeton API avec droit Cloudflare Pages : Edit pour déployer votre dossier dist/.',
    group: 'cloudflare',
  },
  {
    key: 'CLOUDFLARE_ACCOUNT_ID',
    label: 'CLOUDFLARE_ACCOUNT_ID',
    placeholder: 'Identifiant de compte (32 caractères hex)...',
    help: 'Disponible dans votre tableau de bord Cloudflare, colonne de droite.',
    group: 'cloudflare',
  },
];

export function SettingsView({
  profile,
  settings,
  infraStatus,
  projects,
  hostedSites,
  onNavigateView,
  onEditProjectInStudio,
  onRedeploySite,
  onDeleteHostedSite,
  onSaveSettings,
  onIntegrationsUpdated,
}: SettingsViewProps) {
  const [preferredAiEngine, setPreferredAiEngine] = useState<PreferredAiEngine>(
    settings?.preferredAiEngine || 'auto'
  );
  const [defaultPackagePrefix, setDefaultPackagePrefix] = useState(
    settings?.defaultPackagePrefix || 'com.assaneai'
  );
  const [autoTestOnGenerate, setAutoTestOnGenerate] = useState(
    settings?.autoTestOnGenerate ?? true
  );
  const [saving, setSaving] = useState(false);
  const [sessionCheckMsg, setSessionCheckMsg] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  // GitHub & Cloudflare encrypted server-side credentials state (never persisted in localStorage)
  const [integrationsStatus, setIntegrationsStatus] = useState<IntegrationsStatusPayload | null>(null);
  const [loadingIntegrations, setLoadingIntegrations] = useState(false);
  const [secretDrafts, setSecretDrafts] = useState<Partial<Record<IntegrationSecretKey, string>>>({});
  const [savingSecrets, setSavingSecrets] = useState(false);
  const [busyIntegration, setBusyIntegration] = useState<string | null>(null);
  const [integrationFeedback, setIntegrationFeedback] = useState<{
    kind: 'ok' | 'error';
    text: string;
  } | null>(null);

  // User Custom Secrets Vault state (write-only for raw values; server returns masked hints only)
  const [customSecrets, setCustomSecrets] = useState<
    Array<{ key: string; description: string; maskedHint: string; updatedAt: string }>
  >([]);
  const [loadingCustomSecrets, setLoadingCustomSecrets] = useState(false);
  const [newSecretKey, setNewSecretKey] = useState('');
  const [newSecretValue, setNewSecretValue] = useState('');
  const [newSecretDesc, setNewSecretDesc] = useState('');
  const [savingCustomSecret, setSavingCustomSecret] = useState(false);
  const [customSecretFeedback, setCustomSecretFeedback] = useState<{
    kind: 'ok' | 'error';
    text: string;
  } | null>(null);

  const loadIntegrationsStatus = useCallback(async () => {
    setLoadingIntegrations(true);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/settings/integrations', { headers });
      if (resp.ok) {
        setIntegrationsStatus(await resp.json());
      }
    } catch {
      // Keep previous status on transient network hiccup
    } finally {
      setLoadingIntegrations(false);
    }
  }, []);

  const loadCustomSecrets = useCallback(async () => {
    setLoadingCustomSecrets(true);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/settings/secrets', { headers });
      if (resp.ok) {
        const data = await resp.json();
        setCustomSecrets(Array.isArray(data.secrets) ? data.secrets : []);
      }
    } catch {
      // Keep previous state on transient network hiccup
    } finally {
      setLoadingCustomSecrets(false);
    }
  }, []);

  useEffect(() => {
    void loadIntegrationsStatus();
    void loadCustomSecrets();
  }, [loadIntegrationsStatus, loadCustomSecrets]);

  const handleSave = async () => {
    setSaving(true);
    setSavedMsg(null);
    try {
      await onSaveSettings({
        preferredAiEngine,
        defaultPackagePrefix: defaultPackagePrefix.trim() || 'com.assaneai',
        autoTestOnGenerate,
      });
      setSavedMsg('Préférences enregistrées dans ASSANE Cloud.');
    } finally {
      setSaving(false);
    }
  };

  const handleVerifySessionBackend = async () => {
    setSessionCheckMsg(null);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/auth/verify', { method: 'POST', headers });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Vérification impossible.');
      setSessionCheckMsg(
        `Session ASSANE vérifiée côté serveur pour ${data.user.email} (UID ${data.user.uid}).`
      );
    } catch (err) {
      setSessionCheckMsg(err instanceof Error ? err.message : 'Erreur vérification session.');
    }
  };

  const handleSaveSecrets = async () => {
    const payload: Partial<Record<IntegrationSecretKey, string>> = {};
    for (const f of INTEGRATION_FIELDS) {
      const val = (secretDrafts[f.key] || '').trim();
      if (val) payload[f.key] = val;
    }
    if (Object.keys(payload).length === 0) {
      setIntegrationFeedback({
        kind: 'error',
        text: 'Renseignez au moins un champ avant de cliquer sur Enregistrer.',
      });
      return;
    }
    setSavingSecrets(true);
    setIntegrationFeedback(null);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/settings/integrations', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Impossible d’enregistrer les secrets.');
      }
      // Clear raw credentials from browser memory immediately after saving server-side
      setSecretDrafts({});
      if (data.status) setIntegrationsStatus(data.status);
      else await loadIntegrationsStatus();
      await onIntegrationsUpdated?.();
      setIntegrationFeedback({
        kind: 'ok',
        text: data.message || 'Identifiants enregistrés et chiffrés côté serveur.',
      });
    } catch (err) {
      setIntegrationFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Erreur lors de la sauvegarde.',
      });
    } finally {
      setSavingSecrets(false);
    }
  };

  const handleDeleteSecret = async (key: IntegrationSecretKey) => {
    setBusyIntegration(`delete-${key}`);
    setIntegrationFeedback(null);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch(`/api/settings/integrations/${encodeURIComponent(key)}`, {
        method: 'DELETE',
        headers,
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Impossible d’effacer ce secret.');
      }
      if (data.status) setIntegrationsStatus(data.status);
      else await loadIntegrationsStatus();
      await onIntegrationsUpdated?.();
      setIntegrationFeedback({
        kind: 'ok',
        text: data.message || `${key} supprimé de votre coffre serveur.`,
      });
    } catch (err) {
      setIntegrationFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Erreur lors de la suppression.',
      });
    } finally {
      setBusyIntegration(null);
    }
  };

  const handleTestIntegration = async (provider: 'github' | 'cloudflare') => {
    setBusyIntegration(`test-${provider}`);
    setIntegrationFeedback(null);
    try {
      const headers = await getAuthHeaders();
      const endpoint = provider === 'github' ? '/api/deploy/test-github' : '/api/deploy/test-cloudflare';
      const resp = await fetch(endpoint, { method: 'POST', headers });
      const data = await resp.json();
      setIntegrationFeedback({
        kind: data.ok ? 'ok' : 'error',
        text: `${provider === 'github' ? 'GitHub' : 'Cloudflare Pages'} : ${data.message}`,
      });
    } catch (err) {
      setIntegrationFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Erreur réseau lors du test.',
      });
    } finally {
      setBusyIntegration(null);
    }
  };

  const handleSaveCustomSecret = async () => {
    const cleanKey = newSecretKey.trim().toUpperCase();
    if (!cleanKey || !newSecretValue.trim()) {
      setCustomSecretFeedback({
        kind: 'error',
        text: 'Renseignez le nom et la valeur du secret avant d’enregistrer.',
      });
      return;
    }
    setSavingCustomSecret(true);
    setCustomSecretFeedback(null);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/settings/secrets', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          key: cleanKey,
          value: newSecretValue.trim(),
          description: newSecretDesc.trim(),
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Impossible d’enregistrer ce secret.');
      }
      setCustomSecrets(Array.isArray(data.secrets) ? data.secrets : []);
      setNewSecretKey('');
      setNewSecretValue('');
      setNewSecretDesc('');
      setCustomSecretFeedback({
        kind: 'ok',
        text: data.message || `Secret ${cleanKey} enregistré et chiffré côté serveur.`,
      });
    } catch (err) {
      setCustomSecretFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Erreur lors de la sauvegarde.',
      });
    } finally {
      setSavingCustomSecret(false);
    }
  };

  const handleDeleteCustomSecret = async (key: string) => {
    setBusyIntegration(`custom-del-${key}`);
    setCustomSecretFeedback(null);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch(`/api/settings/secrets/${encodeURIComponent(key)}`, {
        method: 'DELETE',
        headers,
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Impossible de supprimer ce secret.');
      }
      setCustomSecrets(Array.isArray(data.secrets) ? data.secrets : []);
      setCustomSecretFeedback({
        kind: 'ok',
        text: data.message || `Secret ${key} supprimé.`,
      });
    } catch (err) {
      setCustomSecretFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Erreur lors de la suppression.',
      });
    } finally {
      setBusyIntegration(null);
    }
  };

  const getFieldStatus = (key: IntegrationSecretKey) => {
    if (!integrationsStatus) return null;
    if (key === 'GITHUB_TOKEN') return integrationsStatus.github.fields.GITHUB_TOKEN;
    return integrationsStatus.cloudflare.fields[key];
  };

  const envVarsChecklist = [
    { name: 'ASSANE_ENGINE_CORE', ok: Boolean(infraStatus?.ai.geminiConfigured), role: 'Moteur ASSANE AI Core' },
    { name: 'ASSANE_ENGINE_FLASH', ok: Boolean(infraStatus?.ai.zaiConfigured), role: 'Moteur ASSANE AI Flash' },
    { name: 'ASSANE_VAULT_DB', ok: Boolean(infraStatus?.integrations.supabase.configured), role: 'ASSANE Vault DB (SQL)' },
    { name: 'ASSANE_EDGE_WEB', ok: Boolean(infraStatus?.integrations.cloudflare.configured), role: 'Cloudflare Pages / Edge Web' },
    { name: 'ASSANE_CLOUD_BUILD', ok: Boolean(infraStatus?.integrations.googleCloud.configured), role: 'ASSANE Cloud & Mobile Build' },
    { name: 'ASSANE_CODE_SYNC', ok: Boolean(infraStatus?.integrations.github.configured), role: 'GitHub Export & Sync' },
  ];

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      <div className="border-b border-slate-200 pb-4">
        <h2 className="font-display text-xl font-bold text-slate-900">
          Paramètres &amp; Hébergement ASSANE
        </h2>
        <p className="text-sm text-slate-500 mt-1">
          Surveillez vos serveurs actifs 24/24, gérez vos sites publiés, consultez vos données runtime et configurez vos accès Cloudflare / GitHub.
        </p>
      </div>

      {/* 24/7 Server Monitor & Published Sites Catalog */}
      <RuntimeHostingPanel
        projects={projects}
        hostedSites={hostedSites}
        onEditInStudio={onEditProjectInStudio}
        onRedeploySite={onRedeploySite}
        onDeleteHostedSite={onDeleteHostedSite}
      />

      {/* Moved Menus & Tools Grid */}
      <section className="space-y-3">
        <div>
          <h3 className="font-display text-sm font-semibold text-slate-900">
            Menus & outils avancés
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Tous les outils de gestion, déploiement, base de données et API restent accessibles en un clic.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {SETTINGS_MENU_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigateView(item.id)}
                className="group text-left bg-white hover:bg-slate-50 border border-slate-200 hover:border-indigo-300 rounded-xl p-4 flex items-start gap-3 transition-colors shadow-xs"
              >
                <div className="w-9 h-9 rounded-lg bg-slate-50 border border-slate-200 group-hover:border-indigo-200 group-hover:bg-indigo-50 flex items-center justify-center shrink-0">
                  <Icon className="w-4 h-4 text-indigo-600" />
                </div>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-slate-900 truncate">
                      {item.label}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-indigo-600 shrink-0 transition-transform group-hover:translate-x-0.5" />
                  </div>
                  <p className="text-xs text-slate-500 leading-snug">
                    {item.description}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* API / Secrets Configuration (GitHub & Cloudflare Pages) */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-indigo-600" />
              <h3 className="font-display text-base font-semibold text-slate-900">
                API / Secrets · GitHub & Cloudflare Pages
              </h3>
            </div>
            <p className="text-xs text-slate-500 leading-relaxed max-w-2xl">
              Renseignez vos jetons GitHub et Cloudflare pour activer l&apos;export direct vers vos dépôts et le déploiement sur Cloudflare Pages. Les valeurs sont chiffrées côté serveur et ne sont jamais renvoyées ni stockées dans le navigateur.
            </p>
          </div>
          {loadingIntegrations && (
            <Loader2 className="w-4 h-4 text-slate-400 animate-spin shrink-0" />
          )}
        </div>

        <div className="grid grid-cols-1 gap-4">
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="text-xs font-mono font-semibold text-slate-900">
                ASSANE_ENGINE_CORE
              </span>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Moteur principal ASSANE géré uniquement côté serveur (jamais saisi ni exposé dans le navigateur).
              </p>
            </div>
            <span
              className={`text-[11px] font-medium px-2 py-0.5 rounded-md border ${
                infraStatus?.ai.geminiConfigured
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : 'bg-amber-50 border-amber-200 text-amber-700'
              }`}
            >
              {infraStatus?.ai.geminiConfigured ? 'Configuré côté serveur' : 'Non défini'}
            </span>
          </div>

          {INTEGRATION_FIELDS.map((field) => {
            const status = getFieldStatus(field.key);
            const isEnv = status?.source === 'env';
            const isSaved = status?.source === 'saved';
            return (
              <div
                key={field.key}
                className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {field.group === 'github' ? (
                      <Github className="w-4 h-4 text-slate-700" />
                    ) : (
                      <Cloud className="w-4 h-4 text-amber-600" />
                    )}
                    <label
                      htmlFor={`secret-${field.key}`}
                      className="text-xs font-mono font-semibold text-slate-900"
                    >
                      {field.label}
                    </label>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-[11px] font-medium px-2 py-0.5 rounded-md border ${
                        isEnv
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                          : isSaved
                            ? 'bg-indigo-50 border-indigo-200 text-indigo-700'
                            : 'bg-amber-50 border-amber-200 text-amber-700'
                      }`}
                    >
                      {isEnv
                        ? `Env serveur · ${status?.maskedHint || 'actif'}`
                        : isSaved
                          ? `Configuré · ${status?.maskedHint || 'masqué'}`
                          : 'Non défini'}
                    </span>
                    {isSaved && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteSecret(field.key)}
                        disabled={busyIntegration !== null}
                        title={`Effacer ${field.label}`}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-rose-700 bg-white hover:bg-rose-50 border border-rose-200 rounded-md disabled:opacity-50"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Effacer</span>
                      </button>
                    )}
                  </div>
                </div>

                <input
                  id={`secret-${field.key}`}
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={secretDrafts[field.key] || ''}
                  onChange={(e) =>
                    setSecretDrafts((prev) => ({ ...prev, [field.key]: e.target.value }))
                  }
                  placeholder={
                    isEnv
                      ? 'Géré par la variable d’environnement serveur'
                      : isSaved
                        ? 'Laissez vide pour conserver la valeur actuelle'
                        : field.placeholder
                  }
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-400"
                />
                <p className="text-[11px] text-slate-500">{field.help}</p>
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleTestIntegration('github')}
              disabled={busyIntegration !== null || savingSecrets}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 rounded-lg disabled:opacity-60"
            >
              {busyIntegration === 'test-github' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Github className="w-3.5 h-3.5" />
              )}
              <span>Tester GitHub</span>
            </button>
            <button
              type="button"
              onClick={() => void handleTestIntegration('cloudflare')}
              disabled={busyIntegration !== null || savingSecrets}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 rounded-lg disabled:opacity-60"
            >
              {busyIntegration === 'test-cloudflare' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Cloud className="w-3.5 h-3.5 text-amber-600" />
              )}
              <span>Tester Cloudflare</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleSaveSecrets()}
            disabled={savingSecrets || busyIntegration !== null}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg disabled:opacity-60"
          >
            {savingSecrets ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Check className="w-3.5 h-3.5" />
            )}
            <span>{savingSecrets ? 'Enregistrement...' : 'Enregistrer'}</span>
          </button>
        </div>

        {integrationFeedback && (
          <div
            className={`p-3 rounded-lg border text-xs ${
              integrationFeedback.kind === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            {integrationFeedback.text}
          </div>
        )}

        <div className="flex items-start gap-2 text-xs text-slate-500">
          <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <span>
            Les identifiants saisis ici sont chiffrés côté serveur et prioritaires uniquement si la variable d&apos;environnement serveur correspondante n&apos;est pas définie. Pour une persistance permanente après redémarrage du conteneur, vous pouvez aussi les définir dans les Secrets de votre hébergement.
          </span>
        </div>
      </section>

      {/* Coffre-fort de Secrets ASSANE (APIs & identifiants personnalisés des sites de l'utilisateur) */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-indigo-600" />
              <h3 className="font-display text-base font-semibold text-slate-900">
                Coffre-fort de Secrets ASSANE · APIs &amp; Identifiants de vos sites
              </h3>
            </div>
            <p className="text-xs text-slate-500 leading-relaxed max-w-2xl">
              Protégez les clés API, jetons webhooks et identifiants utilisés par vos sites web. Chaque valeur est chiffrée côté serveur (AES-256-GCM), jamais renvoyée en clair au navigateur et injectable via le connecteur sécurisé{' '}
              <code className="font-mono text-[11px] bg-slate-100 px-1 py-0.5 rounded">
                POST /api/runtime/secret-proxy
              </code>
              .
            </p>
          </div>
          {loadingCustomSecrets && (
            <Loader2 className="w-4 h-4 text-slate-400 animate-spin shrink-0" />
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 p-4 rounded-xl bg-slate-50 border border-slate-200">
          <label className="md:col-span-3 space-y-1">
            <span className="text-[11px] font-medium text-slate-700">Nom du secret</span>
            <input
              type="text"
              value={newSecretKey}
              onChange={(e) => setNewSecretKey(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_'))}
              placeholder="STRIPE_SECRET_KEY"
              className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-400"
            />
          </label>
          <label className="md:col-span-4 space-y-1">
            <span className="text-[11px] font-medium text-slate-700">Valeur (masquée &amp; chiffrée)</span>
            <input
              type="password"
              autoComplete="new-password"
              spellCheck={false}
              value={newSecretValue}
              onChange={(e) => setNewSecretValue(e.target.value)}
              placeholder="sk_live_... ou jeton privé"
              className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-400"
            />
          </label>
          <label className="md:col-span-3 space-y-1">
            <span className="text-[11px] font-medium text-slate-700">Usage (optionnel)</span>
            <input
              type="text"
              value={newSecretDesc}
              onChange={(e) => setNewSecretDesc(e.target.value)}
              placeholder="Paiement boutique, email..."
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-400"
            />
          </label>
          <div className="md:col-span-2 flex items-end">
            <button
              type="button"
              onClick={() => void handleSaveCustomSecret()}
              disabled={savingCustomSecret}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg disabled:opacity-60"
            >
              {savingCustomSecret ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Plus className="w-3.5 h-3.5" />
              )}
              <span>Ajouter</span>
            </button>
          </div>
        </div>

        {customSecretFeedback && (
          <div
            className={`p-3 rounded-lg border text-xs ${
              customSecretFeedback.kind === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            {customSecretFeedback.text}
          </div>
        )}

        {customSecrets.length === 0 ? (
          <div className="text-xs text-slate-500 bg-slate-50 border border-dashed border-slate-200 rounded-xl p-4">
            Aucun secret personnalisé enregistré pour le moment. Ajoutez vos propres clés API ou identifiants pour connecter vos sites en toute sécurité.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
            {customSecrets.map((sec) => (
              <div
                key={sec.key}
                className="px-4 py-3 bg-white flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-slate-900">{sec.key}</span>
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-indigo-700">
                      {sec.maskedHint}
                    </span>
                  </div>
                  {sec.description && (
                    <p className="text-[11px] text-slate-500">{sec.description}</p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void handleDeleteCustomSecret(sec.key)}
                  disabled={busyIntegration !== null}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-rose-700 bg-white hover:bg-rose-50 border border-rose-200 rounded-md disabled:opacity-50"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Supprimer</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* User Profile */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            {profile?.photoURL ? (
              <img
                src={profile.photoURL}
                alt={profile.displayName}
                referrerPolicy="no-referrer"
                className="w-12 h-12 rounded-full border border-slate-200 object-cover"
              />
            ) : (
              <div className="w-12 h-12 rounded-full bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-700 font-bold">
                {(profile?.displayName?.[0] || 'A').toUpperCase()}
              </div>
            )}
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900">
                {profile?.displayName || 'Utilisateur ASSANE AI'}
              </h3>
              <p className="text-sm text-slate-600">{profile?.email}</p>
              <p className="text-xs font-mono text-slate-400 mt-0.5">UID : {profile?.uid}</p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleVerifySessionBackend}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 rounded-lg"
            >
              <UserCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span>Vérifier session serveur</span>
            </button>
            <button
              type="button"
              onClick={() => signOutAccount()}
              className="px-3.5 py-2 text-xs font-medium bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 rounded-lg"
            >
              Déconnexion
            </button>
          </div>
        </div>

        {sessionCheckMsg && (
          <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
            {sessionCheckMsg}
          </div>
        )}
      </div>

      {/* Preferences */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5 shadow-xs">
        <h3 className="font-display text-sm font-semibold text-slate-900">
          Préférences de l&apos;atelier
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700">Moteur IA préféré</span>
            <select
              value={preferredAiEngine}
              onChange={(e) => setPreferredAiEngine(e.target.value as PreferredAiEngine)}
              className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900"
            >
              <option value="auto">ASSANE AI Automatique (Bascule intelligente)</option>
              <option value="zai">ASSANE AI Flash (Priorité rapidité)</option>
              <option value="gemini">ASSANE AI Core (Priorité précision)</option>
            </select>
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700">Préfixe d&apos;identifiant de site</span>
            <input
              type="text"
              value={defaultPackagePrefix}
              onChange={(e) => setDefaultPackagePrefix(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900"
            />
          </label>
        </div>

        <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={autoTestOnGenerate}
            onChange={(e) => setAutoTestOnGenerate(e.target.checked)}
          />
          <span>Exécuter automatiquement l&apos;audit DOM après chaque génération IA</span>
        </label>

        <div className="flex items-center justify-between pt-2">
          {savedMsg ? <span className="text-xs text-emerald-700">{savedMsg}</span> : <span />}
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg"
          >
            <Check className="w-4 h-4" />
            <span>{saving ? 'Enregistrement...' : 'Enregistrer'}</span>
          </button>
        </div>
      </div>

      {/* Read-only Server Environment Checklist */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 shadow-xs">
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-indigo-600" />
          <h3 className="font-display text-sm font-semibold text-slate-900">
            État global des services côté serveur
          </h3>
        </div>
        <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden">
          {envVarsChecklist.map((item) => (
            <div
              key={item.name}
              className="px-4 py-2.5 bg-slate-50/60 flex items-center justify-between gap-4 text-xs"
            >
              <div>
                <span className="font-mono text-slate-900">{item.name}</span>
                <span className="text-slate-500 ml-2">· {item.role}</span>
              </div>
              <span className={item.ok ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                {item.ok ? 'Configuré' : 'Non défini'}
              </span>
            </div>
          ))}
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>Aucune clé privée n&apos;est exposée dans le navigateur React.</span>
        </div>
      </div>
    </div>
  );
}
