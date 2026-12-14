import { useState } from 'react';
import { Copy, Database, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type { Project, ProjectTable, TableColumn } from '../types.ts';
import { getAuthHeaders } from '../lib/firebase.ts';

interface DatabaseStudioProps {
  project: Project;
  tables: ProjectTable[];
  onCreateOrUpdateTable: (
    table: Omit<ProjectTable, 'id' | 'ownerId' | 'projectId' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  onDeleteTable: (tableId: string) => Promise<void>;
}

export function DatabaseStudio({
  project,
  tables,
  onCreateOrUpdateTable,
  onDeleteTable,
}: DatabaseStudioProps) {
  const [selectedTableId, setSelectedTableId] = useState<string>(tables[0]?.id || '');
  const [showNewForm, setShowNewForm] = useState(false);
  const [newTableName, setNewTableName] = useState('');
  const [newTableDesc, setNewTableDesc] = useState('');
  const [newColumns, setNewColumns] = useState<TableColumn[]>([
    { name: 'id', type: 'uuid', nullable: false, primaryKey: true },
    { name: 'user_id', type: 'text', nullable: false, primaryKey: false },
    { name: 'created_at', type: 'timestamptz', nullable: false, primaryKey: false },
  ]);
  const [saving, setSaving] = useState(false);
  const [supabaseStatus, setSupabaseStatus] = useState<{
    configured: boolean;
    connected: boolean;
    message: string;
  } | null>(null);
  const [testingSupabase, setTestingSupabase] = useState(false);

  const selectedTable = tables.find((t) => t.id === selectedTableId) || tables[0] || null;

  const handleAddColumnRow = () => {
    setNewColumns((prev) => [
      ...prev,
      { name: 'nouvelle_colonne', type: 'text', nullable: true, primaryKey: false },
    ]);
  };

  const handleCreateTable = async () => {
    const cleanName = newTableName.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
    if (!cleanName) return;
    setSaving(true);
    try {
      const colSql = newColumns
        .filter((c) => c.name.trim())
        .map(
          (c) =>
            `  ${c.name.trim().replace(/[^a-z0-9_]/gi, '_')} ${c.type.toUpperCase()}${
              c.primaryKey ? ' PRIMARY KEY' : ''
            }${!c.nullable ? ' NOT NULL' : ''}`
        )
        .join(',\n');

      const sqlMigration = `CREATE TABLE IF NOT EXISTS ${cleanName} (\n${colSql}\n);\n\nALTER TABLE ${cleanName} ENABLE ROW LEVEL SECURITY;`;

      await onCreateOrUpdateTable({
        name: cleanName,
        description: newTableDesc.trim() || `Table ${cleanName} du projet ${project.name}`,
        columns: newColumns,
        sampleRows: [],
        sqlMigration,
      });

      setShowNewForm(false);
      setNewTableName('');
      setNewTableDesc('');
    } finally {
      setSaving(false);
    }
  };

  const handleTestSupabase = async () => {
    setTestingSupabase(true);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/database/test-supabase', {
        method: 'POST',
        headers,
      });
      const data = await resp.json();
      setSupabaseStatus(data);
    } catch (err) {
      setSupabaseStatus({
        configured: false,
        connected: false,
        message: err instanceof Error ? err.message : 'Erreur test ASSANE Vault DB.',
      });
    } finally {
      setTestingSupabase(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <h2 className="font-display text-xl font-bold text-white">
            Gestionnaire de Base de Données & Migrations SQL
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            Schémas isolés pour {project.name}, stockés dans ASSANE Cloud DB et prêts pour le déploiement SQL.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={handleTestSupabase}
            disabled={testingSupabase}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-[#121827] hover:bg-slate-800 border border-slate-700 text-slate-200 rounded-lg transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${testingSupabase ? 'animate-spin' : ''}`} />
            <span>Tester ASSANE Vault DB</span>
          </button>

          <button
            type="button"
            onClick={() => setShowNewForm((v) => !v)}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Nouvelle table</span>
          </button>
        </div>
      </div>

      {supabaseStatus && (
        <div
          className={`p-3.5 rounded-lg border text-sm ${
            supabaseStatus.connected
              ? 'bg-emerald-950/50 border-emerald-800/70 text-emerald-200'
              : 'bg-amber-950/40 border-amber-800/70 text-amber-200'
          }`}
        >
          {supabaseStatus.message}
        </div>
      )}

      {showNewForm && (
        <div className="bg-[#121827] border border-indigo-500/40 rounded-xl p-5 space-y-4">
          <h3 className="font-display text-sm font-semibold text-white">Créer une table SQL</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1">
              <span className="text-xs text-slate-300">Nom de la table (snake_case)</span>
              <input
                type="text"
                placeholder="ex: orders"
                value={newTableName}
                onChange={(e) => setNewTableName(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-[#0B0F19] border border-slate-800 rounded-lg text-white font-mono"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-slate-300">Description</span>
              <input
                type="text"
                placeholder="ex: Commandes des clients"
                value={newTableDesc}
                onChange={(e) => setNewTableDesc(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-[#0B0F19] border border-slate-800 rounded-lg text-white"
              />
            </label>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-300">Colonnes</span>
              <button
                type="button"
                onClick={handleAddColumnRow}
                className="text-xs text-indigo-400 hover:text-indigo-300 font-medium"
              >
                + Ajouter colonne
              </button>
            </div>
            <div className="space-y-2">
              {newColumns.map((col, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <input
                    type="text"
                    value={col.name}
                    onChange={(e) => {
                      const next = [...newColumns];
                      next[idx] = { ...col, name: e.target.value };
                      setNewColumns(next);
                    }}
                    className="col-span-5 px-2.5 py-1.5 text-xs font-mono bg-[#0B0F19] border border-slate-800 rounded-md text-white"
                  />
                  <select
                    value={col.type}
                    onChange={(e) => {
                      const next = [...newColumns];
                      next[idx] = { ...col, type: e.target.value };
                      setNewColumns(next);
                    }}
                    className="col-span-3 px-2 py-1.5 text-xs font-mono bg-[#0B0F19] border border-slate-800 rounded-md text-slate-200"
                  >
                    <option value="uuid">uuid</option>
                    <option value="text">text</option>
                    <option value="integer">integer</option>
                    <option value="numeric">numeric</option>
                    <option value="boolean">boolean</option>
                    <option value="timestamptz">timestamptz</option>
                    <option value="jsonb">jsonb</option>
                  </select>
                  <label className="col-span-2 flex items-center gap-1.5 text-xs text-slate-300">
                    <input
                      type="checkbox"
                      checked={col.primaryKey}
                      onChange={(e) => {
                        const next = [...newColumns];
                        next[idx] = { ...col, primaryKey: e.target.checked };
                        setNewColumns(next);
                      }}
                    />
                    PK
                  </label>
                  <label className="col-span-2 flex items-center gap-1.5 text-xs text-slate-300">
                    <input
                      type="checkbox"
                      checked={!col.nullable}
                      onChange={(e) => {
                        const next = [...newColumns];
                        next[idx] = { ...col, nullable: !e.target.checked };
                        setNewColumns(next);
                      }}
                    />
                    Not Null
                  </label>
                </div>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setShowNewForm(false)}
              className="px-3.5 py-1.5 text-xs text-slate-300 hover:text-white"
            >
              Annuler
            </button>
            <button
              type="button"
              onClick={handleCreateTable}
              disabled={saving}
              className="px-4 py-1.5 text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg"
            >
              {saving ? 'Enregistrement...' : 'Enregistrer la table'}
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Table List */}
        <div className="lg:col-span-4 bg-[#121827] border border-slate-800/80 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-300">
              Tables du projet ({tables.length})
            </span>
          </div>
          {tables.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-400">
              Aucune table définie pour le moment.
            </div>
          ) : (
            <div className="divide-y divide-slate-800/70">
              {tables.map((t) => (
                <div
                  key={t.id}
                  onClick={() => setSelectedTableId(t.id)}
                  className={`px-4 py-3 flex items-center justify-between cursor-pointer transition-colors ${
                    selectedTable?.id === t.id ? 'bg-indigo-600/15' : 'hover:bg-slate-800/40'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Database className="w-4 h-4 text-indigo-400 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm font-mono font-medium text-white truncate">{t.name}</p>
                      <p className="text-xs text-slate-400 tabular-nums">
                        {t.columns.length} colonne(s)
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteTable(t.id);
                    }}
                    title="Supprimer la table"
                    className="p-1.5 text-slate-500 hover:text-rose-400 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Table Detail & SQL */}
        <div className="lg:col-span-8 space-y-5">
          {selectedTable ? (
            <>
              <div className="bg-[#121827] border border-slate-800/80 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
                  <div>
                    <h3 className="font-mono text-sm font-semibold text-white">
                      {selectedTable.name}
                    </h3>
                    <p className="text-xs text-slate-400">{selectedTable.description}</p>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#0E1422] text-slate-400 border-b border-slate-800">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">Colonne</th>
                        <th className="px-4 py-2.5 font-medium">Type SQL</th>
                        <th className="px-4 py-2.5 font-medium">Clé</th>
                        <th className="px-4 py-2.5 font-medium">Nullable</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {selectedTable.columns.map((col) => (
                        <tr key={col.name} className="hover:bg-slate-800/30">
                          <td className="px-4 py-2.5 font-mono text-slate-100">{col.name}</td>
                          <td className="px-4 py-2.5 font-mono text-indigo-300">{col.type}</td>
                          <td className="px-4 py-2.5 text-slate-300">
                            {col.primaryKey ? 'PRIMARY KEY' : '—'}
                          </td>
                          <td className="px-4 py-2.5 text-slate-400">
                            {col.nullable ? 'Oui' : 'NOT NULL'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="bg-[#121827] border border-slate-800/80 rounded-xl overflow-hidden">
                <div className="px-5 py-3 border-b border-slate-800 flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-300">Migration SQL générée</span>
                  <button
                    type="button"
                    onClick={() => navigator.clipboard.writeText(selectedTable.sqlMigration)}
                    className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-white"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copier SQL</span>
                  </button>
                </div>
                <pre className="p-4 text-xs font-mono text-slate-200 overflow-x-auto bg-[#0B0F19]">
                  {selectedTable.sqlMigration}
                </pre>
              </div>
            </>
          ) : (
            <div className="bg-[#121827] border border-slate-800/80 rounded-xl p-10 text-center text-sm text-slate-400">
              Sélectionnez ou créez une table pour consulter sa structure et sa migration SQL.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
