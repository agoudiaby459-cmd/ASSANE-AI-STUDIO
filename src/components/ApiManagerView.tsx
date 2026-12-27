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
      name: 'Runner isolé ASSANE',
      role: 'Exécution et compilation sécurisées',
      active: Boolean(infraStatus?.backend.active),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
            Gestionnaire centralisé d’API
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Ajoutez et testez de nouvelles API externes sans modifier les intégrations existantes. Aucun secret brut n’est stocké dans le navigateur ni dans Firestore.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-full shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Ajouter une API</span>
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

      {/* Existing Locked Integrations */}
      <section className="space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
          <Lock className="w-3.5 h-3.5 text-emerald-600" />
          <span>Intégrations natives protégées (lecture seule — non modifiables)</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {lockedIntegrations.map((item) => (
            <div
              key={item.name}
              className="p-3.5 rounded-2xl bg-white border border-slate-200 shadow-xs flex items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 truncate">{item.name}</div>
                <div className="text-[11px] text-slate-500 truncate">{item.role}</div>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border shrink-0 ${
                  item.active
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-slate-100 text-slate-600 border-slate-200'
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
          className="p-5 rounded-2xl bg-white border border-indigo-200 shadow-xs space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">Nouvelle connexion API externe</h2>
            <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 font-medium">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Clés protégées côté serveur</span>
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] text-slate-500">Nom de l’API</label>
              <input
                type="text"
                required
                placeholder="ex: Wave Sénégal API"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-900"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-slate-500">Catégorie</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as ApiConnection['category'])}
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-900"
              >
                {CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1 sm:col-span-2">
              <label className="text-[11px] text-slate-500">URL de base (HTTPS obligatoire)</label>
              <input
                type="url"
                required
                placeholder="https://api.exemple.com/v1"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-xl text-slate-900"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-slate-500">
                Nom de la variable serveur (.env) — jamais la valeur secrète
              </label>
              <input
                type="text"
                placeholder="ex: WAVE_API_KEY"
                value={envVarName}
                onChange={(e) => setEnvVarName(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-xl text-slate-900"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-slate-500">Type d’authentification</label>
              <select
                value={authHeaderType}
                onChange={(e) =>
                  setAuthHeaderType(e.target.value as ApiConnection['authHeaderType'])
                }
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-900"
              >
                <option value="bearer">Authorization: Bearer</option>
                <option value="api-key">x-api-key</option>
                <option value="none">Aucune (API publique)</option>
              </select>
            </div>
            <div className="space-y-1 sm:col-span-2">
              <label className="text-[11px] text-slate-500">Description</label>
              <input
                type="text"
                placeholder="Usage prévu dans vos projets"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-900"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-3 py-1.5 text-xs text-slate-500 hover:text-slate-800"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-1.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-full"
            >
              {saving ? 'Enregistrement...' : 'Enregistrer l’API'}
            </button>
          </div>
        </form>
      )}

      {/* Custom API Connections List */}
      <section className="rounded-2xl bg-white border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex items-center gap-2 text-xs font-semibold text-slate-900">
          <KeyRound className="w-4 h-4 text-indigo-600" />
          <span>Vos API personnalisées ({connections.length})</span>
        </div>

        <div className="divide-y divide-slate-100">
          {connections.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Aucune API personnalisée ajoutée pour le moment. Cliquez sur « Ajouter une API » pour enregistrer un service externe.
            </div>
          ) : (
            connections.map((conn) => (
              <div
                key={conn.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/60"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-slate-900">{conn.name}</span>
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px]">
                      {conn.category}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                        conn.lastStatus === 'online'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : conn.lastStatus === 'error'
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : 'bg-slate-100 text-slate-600 border-slate-200'
                      }`}
                    >
                      {conn.lastStatus === 'online'
                        ? `En ligne (${conn.lastHttpCode} · ${conn.lastLatencyMs} ms)`
                        : conn.lastStatus === 'error'
                          ? `Erreur (${conn.lastHttpCode || 'réseau'})`
                          : 'Non testée'}
                    </span>
                    {!conn.enabled && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px]">
                        Désactivée
                      </span>
                    )}
                  </div>
                  <div className="text-xs font-mono text-indigo-600 truncate">{conn.baseUrl}</div>
                  <div className="text-[11px] text-slate-500">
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
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg"
                  >
                    <Activity className="w-3 h-3 text-emerald-600" />
                    <span>{testingId === conn.id ? 'Test...' : 'Tester'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleEnabled(conn)}
                    title={conn.enabled ? 'Désactiver' : 'Activer'}
                    className="p-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-600"
                  >
                    <Power className={`w-3.5 h-3.5 ${conn.enabled ? 'text-emerald-600' : 'text-slate-400'}`} />
                  </button>

                  <button
                    type="button"
                    onClick={() => setDeleteTarget(conn)}
                    title="Supprimer"
                    className="p-1.5 rounded-lg bg-white hover:bg-rose-50 border border-slate-200 hover:border-rose-200 text-slate-400 hover:text-rose-600"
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
