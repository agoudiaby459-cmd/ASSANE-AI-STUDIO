import { useState } from 'react';
import { Check, KeyRound, ShieldCheck, UserCheck } from 'lucide-react';
import type { InfraStatusReport, PreferredAiEngine, UserProfile, UserSettings } from '../types.ts';
import { getAuthHeaders, signOutAccount } from '../lib/firebase.ts';

interface SettingsViewProps {
  profile: UserProfile | null;
  settings: UserSettings | null;
  infraStatus: InfraStatusReport | null;
  onSaveSettings: (
    updates: Pick<UserSettings, 'preferredAiEngine' | 'defaultPackagePrefix' | 'autoTestOnGenerate'>
  ) => Promise<void>;
}

export function SettingsView({
  profile,
  settings,
  infraStatus,
  onSaveSettings,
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

  const envVarsChecklist = [
    { name: 'ASSANE_ENGINE_CORE', ok: Boolean(infraStatus?.ai.geminiConfigured), role: 'Moteur ASSANE AI Core' },
    { name: 'ASSANE_ENGINE_FLASH', ok: Boolean(infraStatus?.ai.zaiConfigured), role: 'Moteur ASSANE AI Flash' },
    { name: 'ASSANE_VAULT_DB', ok: Boolean(infraStatus?.integrations.supabase.configured), role: 'ASSANE Vault DB (SQL)' },
    { name: 'ASSANE_EDGE_WEB', ok: Boolean(infraStatus?.integrations.cloudflare.configured), role: 'ASSANE Edge Web Hosting' },
    { name: 'ASSANE_CLOUD_BUILD', ok: Boolean(infraStatus?.integrations.googleCloud.configured), role: 'ASSANE Cloud & Mobile Build' },
    { name: 'ASSANE_CODE_SYNC', ok: Boolean(infraStatus?.integrations.github.configured), role: 'ASSANE Code Sync' },
  ];

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="border-b border-slate-800 pb-4">
        <h2 className="font-display text-xl font-bold text-white">
          Paramètres & Compte Utilisateur
        </h2>
        <p className="text-sm text-slate-400 mt-1">
          Gérez votre session, vos préférences de génération ASSANE AI et consultez l&apos;état des services configurés côté serveur.
        </p>
      </div>

      {/* User Profile */}
      <div className="bg-[#121827] border border-slate-800/80 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            {profile?.photoURL ? (
              <img
                src={profile.photoURL}
                alt={profile.displayName}
                referrerPolicy="no-referrer"
                className="w-12 h-12 rounded-full border border-slate-700 object-cover"
              />
            ) : (
              <div className="w-12 h-12 rounded-full bg-indigo-600/20 border border-indigo-500/40 flex items-center justify-center text-indigo-300 font-bold">
                {(profile?.displayName?.[0] || 'A').toUpperCase()}
              </div>
            )}
            <div>
              <h3 className="font-display text-base font-semibold text-white">
                {profile?.displayName || 'Utilisateur ASSANE AI'}
              </h3>
              <p className="text-sm text-slate-400">{profile?.email}</p>
              <p className="text-xs font-mono text-slate-500 mt-0.5">UID : {profile?.uid}</p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleVerifySessionBackend}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#0B0F19] hover:bg-slate-900 border border-slate-700 text-slate-200 rounded-lg"
            >
              <UserCheck className="w-3.5 h-3.5 text-emerald-400" />
              <span>Vérifier session serveur</span>
            </button>
            <button
              type="button"
              onClick={() => signOutAccount()}
              className="px-3.5 py-2 text-xs font-medium bg-rose-950/60 hover:bg-rose-900/60 border border-rose-800/60 text-rose-200 rounded-lg"
            >
              Déconnexion
            </button>
          </div>
        </div>

        {sessionCheckMsg && (
          <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-800/60 text-xs text-emerald-200">
            {sessionCheckMsg}
          </div>
        )}
      </div>

      {/* Preferences */}
      <div className="bg-[#121827] border border-slate-800/80 rounded-xl p-6 space-y-5">
        <h3 className="font-display text-sm font-semibold text-white">
          Préférences de l&apos;atelier
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">Moteur IA préféré</span>
            <select
              value={preferredAiEngine}
              onChange={(e) => setPreferredAiEngine(e.target.value as PreferredAiEngine)}
              className="w-full px-3 py-2 text-sm bg-[#0B0F19] border border-slate-800 rounded-lg text-white"
            >
              <option value="auto">ASSANE AI Automatique (Bascule intelligente)</option>
              <option value="zai">ASSANE AI Flash (Priorité rapidité)</option>
              <option value="gemini">ASSANE AI Core (Priorité précision)</option>
            </select>
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">Préfixe Package Android</span>
            <input
              type="text"
              value={defaultPackagePrefix}
              onChange={(e) => setDefaultPackagePrefix(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono bg-[#0B0F19] border border-slate-800 rounded-lg text-white"
            />
          </label>
        </div>

        <label className="flex items-center gap-2.5 text-sm text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={autoTestOnGenerate}
            onChange={(e) => setAutoTestOnGenerate(e.target.checked)}
          />
          <span>Exécuter automatiquement l&apos;audit DOM après chaque génération IA</span>
        </label>

        <div className="flex items-center justify-between pt-2">
          {savedMsg ? <span className="text-xs text-emerald-400">{savedMsg}</span> : <span />}
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg"
          >
            <Check className="w-4 h-4" />
            <span>{saving ? 'Enregistrement...' : 'Enregistrer'}</span>
          </button>
        </div>
      </div>

      {/* Read-only Server Environment Checklist (no key input forms) */}
      <div className="bg-[#121827] border border-slate-800/80 rounded-xl p-6 space-y-4">
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-indigo-400" />
          <h3 className="font-display text-sm font-semibold text-white">
            Secrets & variables d&apos;environnement côté serveur (lecture seule)
          </h3>
        </div>
        <p className="text-xs text-slate-400 leading-relaxed">
          Toutes les clés API restent strictement côté serveur dans l&apos;environnement sécurisé. Pour activer un service supplémentaire, configurez la variable correspondante dans le panneau Secrets de votre hébergement.
        </p>
        <div className="divide-y divide-slate-800/70 border border-slate-800 rounded-lg overflow-hidden">
          {envVarsChecklist.map((item) => (
            <div
              key={item.name}
              className="px-4 py-2.5 bg-[#0B0F19] flex items-center justify-between gap-4 text-xs"
            >
              <div>
                <span className="font-mono text-slate-100">{item.name}</span>
                <span className="text-slate-500 ml-2">· {item.role}</span>
              </div>
              <span className={item.ok ? 'text-emerald-400 font-medium' : 'text-amber-400'}>
                {item.ok ? 'Configuré' : 'Non défini'}
              </span>
            </div>
          ))}
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-400">
          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>Aucune clé privée n&apos;est exposée dans le navigateur React.</span>
        </div>
      </div>
    </div>
  );
}
