import { useState } from 'react';
import { Play, RefreshCw, Terminal as TerminalIcon } from 'lucide-react';
import type { OperationLog, Project, ProjectFile } from '../types.ts';
import { getAuthHeaders } from '../lib/firebase.ts';

interface TerminalRunnerProps {
  project: Project;
  files: ProjectFile[];
  operations: OperationLog[];
  onRecordOperation: (
    op: Omit<OperationLog, 'id' | 'ownerId' | 'projectId' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
}

const COMMANDS = [
  { id: 'compile-check', label: 'Compiler & vérifier TS/JSX/HTML' },
  { id: 'npm-install', label: 'npm install (workspace)' },
  { id: 'npm-build', label: 'npm run build (workspace)' },
  { id: 'ls', label: 'Lister fichiers workspace (ls)' },
  { id: 'check-html', label: 'Auditer preview/index.html' },
  { id: 'check-js', label: 'Vérifier syntaxe JS/TS' },
  { id: 'run-dom-check', label: 'Exécuter audit DOM ASSANE' },
  { id: 'check-toolchain', label: 'Inspecter runtimes serveur (Node/Python/Bash)' },
] as const;

export function TerminalRunner({
  project,
  files,
  operations,
  onRecordOperation,
}: TerminalRunnerProps) {
  const [selectedCmd, setSelectedCmd] = useState<(typeof COMMANDS)[number]['id']>('ls');
  const [running, setRunning] = useState(false);
  const [output, setOutput] = useState<string>(
    'Prêt. Sélectionnez une commande contrôlée à exécuter dans le workspace isolé du projet.'
  );
  const [lastExitCode, setLastExitCode] = useState<number | null>(null);
  const [lastDurationMs, setLastDurationMs] = useState<number | null>(null);

  const handleRun = async (cmdId = selectedCmd) => {
    setSelectedCmd(cmdId);
    setRunning(true);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/workspace/exec', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          projectId: project.id,
          command: cmdId,
          files: files.map((f) => ({ path: f.path, content: f.content })),
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Erreur exécution commande.');
      }

      const combined = [
        `$ assane-exec ${cmdId}`,
        data.stdout || '',
        data.stderr ? `\n[stderr]\n${data.stderr}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      setOutput(combined);
      setLastExitCode(data.exitCode);
      setLastDurationMs(data.durationMs);

      await onRecordOperation({
        kind: cmdId === 'run-dom-check' ? 'test' : 'terminal',
        status: data.exitCode === 0 ? 'success' : 'error',
        summary: `Commande ${cmdId} terminée (code ${data.exitCode})`,
        logs: combined,
        version: project.apkVersion || '1.0.0',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur inconnue';
      setOutput(`Erreur : ${msg}`);
      setLastExitCode(1);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-900">
            Terminal Sécurisé & Journal des Opérations
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            Exécutez des vérifications réelles dans le répertoire isolé du projet sans accès shell non contrôlé.
          </p>
        </div>

        <button
          type="button"
          onClick={() => handleRun(selectedCmd)}
          disabled={running}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white rounded-full transition-colors whitespace-nowrap shrink-0"
        >
          {running ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
          <span>{running ? 'Exécution...' : 'Exécuter'}</span>
        </button>
      </div>

      {/* Quick command bar */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        {COMMANDS.map((cmd) => (
          <button
            key={cmd.id}
            type="button"
            onClick={() => handleRun(cmd.id)}
            disabled={running}
            className={`text-left px-3.5 py-2.5 rounded-xl border text-xs font-medium transition-colors ${
              selectedCmd === cmd.id
                ? 'bg-indigo-50 border-indigo-300 text-indigo-800'
                : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-50'
            }`}
          >
            {cmd.label}
          </button>
        ))}
      </div>

      {/* Terminal Output */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
        <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
          <div className="flex items-center gap-2 text-slate-700 font-mono">
            <TerminalIcon className="w-3.5 h-3.5 text-indigo-600" />
            <span>workspace/{project.slug}</span>
          </div>
          {lastExitCode !== null && (
            <div className="flex items-center gap-3 font-mono tabular-nums">
              <span className={lastExitCode === 0 ? 'text-emerald-700 font-medium' : 'text-rose-700 font-medium'}>
                exit {lastExitCode}
              </span>
              {lastDurationMs !== null && (
                <span className="text-slate-500">{lastDurationMs} ms</span>
              )}
            </div>
          )}
        </div>
        <pre className="p-4 text-xs font-mono text-slate-800 whitespace-pre-wrap min-h-[220px] max-h-[360px] overflow-y-auto leading-relaxed bg-white">
          {output}
        </pre>
      </div>

      {/* Persisted Operation History */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700">
          Historique des exécutions & builds ({operations.length})
        </div>
        {operations.length === 0 ? (
          <div className="p-6 text-center text-sm text-slate-500">
            Aucune opération enregistrée pour ce projet.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 max-h-[320px] overflow-y-auto">
            {operations.map((op) => (
              <div key={op.id} className="px-4 py-3 flex items-start justify-between gap-4 hover:bg-slate-50 transition-colors">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-mono text-indigo-700">{op.kind}</span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span
                      className={
                        op.status === 'success'
                          ? 'text-emerald-700 font-medium'
                          : op.status === 'error'
                            ? 'text-rose-700 font-medium'
                            : 'text-amber-700 font-medium'
                      }
                    >
                      {op.status}
                    </span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className="text-slate-500 font-mono tabular-nums">v{op.version}</span>
                  </div>
                  <p className="text-sm text-slate-800">{op.summary}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setOutput(op.logs)}
                  className="text-xs font-medium text-indigo-600 hover:text-indigo-800 shrink-0"
                >
                  Voir logs
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
