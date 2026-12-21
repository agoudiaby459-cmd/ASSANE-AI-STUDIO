import { useState } from 'react';
import {
  Activity,
  KeyRound,
  Lock,
  Plus,
  Power,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { ApiConnection, InfraStatusReport } from '../types.ts';
import { ConfirmModal } from './ConfirmModal.tsx';

interface ApiManagerViewProps {
  infraStatus: InfraStatusReport | null;
  connections: ApiConnection[];
  onCreateConnection: (input: {
    name: string;
    category: ApiConnection['category'];
    baseUrl: string;
    envVarName: string;
    authHeaderType: ApiConnection['authHeaderType'];
    description: string;
  }) => Promise<void>;
  onToggleEnabled: (conn: ApiConnection) => Promise<void>;
  onTestConnection: (conn: ApiConnection) => Promise<{ ok: boolean; message: string }>;
  onDeleteConnection: (connId: string) => Promise<void>;
}

const CATEGORIES: Array<{ value: ApiConnection['category']; label: string }> = [
  { value: 'ai', label: 'Intelligence Artificielle' },
  { value: 'database', label: 'Base de données' },
  { value: 'hosting', label: 'Hébergement / Cloud' },
  { value: 'payment', label: 'Paiement' },
  { value: 'messaging', label: 'SMS / Email / WhatsApp' },
  { value: 'analytics', label: 'Analytique' },
  { value: 'custom', label: 'Personnalisée' },
];

export function ApiManagerView({
  infraStatus,
  connections,
  onCreateConnection,
  onToggleEnabled,
  onTestConnection,
  onDeleteConnection,
}: ApiManagerViewProps) {
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [category, setCategory] = useState<ApiConnection['category']>('custom');
  const [baseUrl, setBaseUrl] = useState('https://');
  const [envVarName, setEnvVarName] = useState('');
  const [authHeaderType, setAuthHeaderType] = useState<ApiConnection['authHeaderType']>('bearer');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ApiConnection | null>(null);
  const [deleting, setDeleting] = useState(false);

  const lockedIntegrations = [
    {
      name: 'ASSANE Core AI',
      role: 'Moteur principal verrouillé',
      active: Boolean(infraStatus?.ai.geminiConfigured),
    },
    {
      name: 'ASSANE Flash AI',
      role: 'Moteur rapide / secours verrouillé',
      active: Boolean(infraStatus?.ai.zaiConfigured),
    },
    {
      name: 'Firebase & Firestore',
      role: 'Auth & persistance cloud',
      active: Boolean(infraStatus?.firebase.configured),
    },
    {
      name: 'Google Cloud Run',
      role: 'Hébergement HTTPS technique',
      active: Boolean(infraStatus?.backend.active),
    },
    {
      name: 'Supabase Storage / DB',
      role: 'Synchronisation optionnelle',
      active: Boolean(infraStatus?.integrations.supabase.configured),
    },
    {
      name: 'GitHub Actions APK',
      role: 'Compilation Android cloud',
      active: Boolean(infraStatus?.integrations.github.configured),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-white">
            Gestionnaire centralisé d’API
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Ajoutez et testez de nouvelles API externes sans modifier les intégrations existantes. Aucun secret brut n’est stocké dans le navigateur ni dans Firestore.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Ajouter une API</span>
        </button>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-xl border text-xs ${
            feedback.ok
              ? 'bg-emerald-950/40 border-emerald-700/60 text-emerald-200'
              : 'bg-rose-950/40 border-rose-700/60 text-rose-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Existing Locked Integrations */}
      <section className="space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-300">
          <Lock className="w-3.5 h-3.5 text-emerald-400" />
          <span>Intégrations natives protégées (lecture seule — non modifiables)</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {lockedIntegrations.map((item) => (
            <div
              key={item.name}
              className="p-3.5 rounded-xl bg-[#101626] border border-slate-800/90 flex items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white truncate">{item.name}</div>
                <div className="text-[11px] text-slate-400 truncate">{item.role}</div>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border shrink-0 ${
                  item.active
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                    : 'bg-slate-700/40 text-slate-300 border-slate-600/40'
                }`}
              >
                {item.active ? 'Protégée · Active' : 'En veille'}
              </span>
            </div>
          ))}
        </div>
      </section>

      {showForm && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!name.trim() || !baseUrl.trim().startsWith('https://')) {
              setFeedback({
                ok: false,
                text: 'Veuillez renseigner un nom et une URL de base commençant par https://.',
              });
              return;
            }
            setSaving(true);
            setFeedback(null);
            try {
              await onCreateConnection({
                name: name.trim(),
                category,
                baseUrl: baseUrl.trim(),
                envVarName: envVarName.trim().toUpperCase(),
                authHeaderType,
                description: description.trim(),
              });
              setName('');
              setBaseUrl('https://');
              setEnvVarName('');
              setDescription('');
              setShowForm(false);
              setFeedback({ ok: true, text: 'Nouvelle API enregistrée de façon sécurisée.' });
            } catch (err) {
              setFeedback({
                ok: false,
                text: err instanceof Error ? err.message : 'Erreur ajout API.',
              });
            } finally {
              setSaving(false);
            }
          }}
          className="p-5 rounded-xl bg-[#101626] border border-indigo-500/40 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-white">Nouvelle connexion API externe</h2>
            <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Clés protégées côté serveur</span>
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400">Nom de l’API</label>
              <input
                type="text"
                required
                placeholder="ex: Wave Sénégal API"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-[#0B0F19] border border-slate-800 rounded-lg text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400">Catégorie</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as ApiConnection['category'])}
                className="w-full px-3 py-2 text-xs bg-[#0B0F19] border border-slate-800 rounded-lg text-white"
              >
                {CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1 sm:col-span-2">
              <label className="text-[11px] text-slate-400">URL de base (HTTPS obligatoire)</label>
              <input
                type="url"
                required
                placeholder="https://api.exemple.com/v1"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono bg-[#0B0F19] border border-slate-800 rounded-lg text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400">
                Nom de la variable serveur (.env) — jamais la valeur secrète
              </label>
              <input
                type="text"
                placeholder="ex: WAVE_API_KEY"
                value={envVarName}
                onChange={(e) => setEnvVarName(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono bg-[#0B0F19] border border-slate-800 rounded-lg text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400">Type d’authentification</label>
              <select
                value={authHeaderType}
                onChange={(e) =>
                  setAuthHeaderType(e.target.value as ApiConnection['authHeaderType'])
                }
                className="w-full px-3 py-2 text-xs bg-[#0B0F19] border border-slate-800 rounded-lg text-white"
              >
                <option value="bearer">Authorization: Bearer</option>
                <option value="api-key">x-api-key</option>
                <option value="none">Aucune (API publique)</option>
              </select>
            </div>
            <div className="space-y-1 sm:col-span-2">
              <label className="text-[11px] text-slate-400">Description</label>
              <input
                type="text"
                placeholder="Usage prévu dans vos projets"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-[#0B0F19] border border-slate-800 rounded-lg text-white"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-3 py-1.5 text-xs text-slate-400 hover:text-white"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-1.5 text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg"
            >
              {saving ? 'Enregistrement...' : 'Enregistrer l’API'}
            </button>
          </div>
        </form>
      )}

      {/* Custom API Connections List */}
      <section className="rounded-xl bg-[#101626] border border-slate-800/90 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center gap-2 text-xs font-semibold text-white">
          <KeyRound className="w-4 h-4 text-indigo-400" />
          <span>Vos API personnalisées ({connections.length})</span>
        </div>

        <div className="divide-y divide-slate-800/60">
          {connections.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">
              Aucune API personnalisée ajoutée pour le moment. Cliquez sur « Ajouter une API » pour enregistrer un service externe.
            </div>
          ) : (
            connections.map((conn) => (
              <div
                key={conn.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-white">{conn.name}</span>
                    <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px]">
                      {conn.category}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                        conn.lastStatus === 'online'
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          : conn.lastStatus === 'error'
                            ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                            : 'bg-slate-700/40 text-slate-300 border-slate-600/40'
                      }`}
                    >
                      {conn.lastStatus === 'online'
                        ? `En ligne (${conn.lastHttpCode} · ${conn.lastLatencyMs} ms)`
                        : conn.lastStatus === 'error'
                          ? `Erreur (${conn.lastHttpCode || 'réseau'})`
                          : 'Non testée'}
                    </span>
                    {!conn.enabled && (
                      <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[10px]">
                        Désactivée
                      </span>
                    )}
                  </div>
                  <div className="text-xs font-mono text-indigo-300 truncate">{conn.baseUrl}</div>
                  <div className="text-[11px] text-slate-400">
                    {conn.envVarName ? `Variable serveur : ${conn.envVarName}` : 'Sans clé serveur'} · Auth : {conn.authHeaderType}
                    {conn.description ? ` — ${conn.description}` : ''}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={testingId === conn.id}
                    onClick={async () => {
                      setTestingId(conn.id);
                      setFeedback(null);
                      try {
                        const res = await onTestConnection(conn);
                        setFeedback({ ok: res.ok, text: `${conn.name} : ${res.message}` });
                      } catch (err) {
                        setFeedback({
                          ok: false,
                          text: err instanceof Error ? err.message : 'Erreur test API.',
                        });
                      } finally {
                        setTestingId(null);
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-[#0B0F19] hover:bg-slate-800 border border-slate-700 text-slate-200 rounded-md"
                  >
                    <Activity className="w-3 h-3 text-emerald-400" />
                    <span>{testingId === conn.id ? 'Test...' : 'Tester'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleEnabled(conn)}
                    title={conn.enabled ? 'Désactiver' : 'Activer'}
                    className="p-1.5 rounded-md bg-[#0B0F19] hover:bg-slate-800 border border-slate-700 text-slate-300"
                  >
                    <Power className={`w-3.5 h-3.5 ${conn.enabled ? 'text-emerald-400' : 'text-slate-500'}`} />
                  </button>

                  <button
                    type="button"
                    onClick={() => setDeleteTarget(conn)}
                    title="Supprimer"
                    className="p-1.5 rounded-md bg-[#0B0F19] hover:bg-rose-950/50 border border-slate-700 hover:border-rose-700 text-slate-400 hover:text-rose-300"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title={`Supprimer l’API « ${deleteTarget?.name || ''} » ?`}
        description="Cette référence d’API sera supprimée du gestionnaire. Les variables d’environnement du serveur restent intactes."
        confirmLabel="Supprimer"
        danger
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          setDeleting(true);
          try {
            await onDeleteConnection(deleteTarget.id);
            setFeedback({ ok: true, text: `API « ${deleteTarget.name} » supprimée.` });
          } finally {
            setDeleting(false);
            setDeleteTarget(null);
          }
        }}
      />
    </div>
  );
}
