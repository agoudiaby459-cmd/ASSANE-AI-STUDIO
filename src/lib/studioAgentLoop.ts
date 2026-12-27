/**
 * ASSANE AI Studio — 6-Iteration Autonomous Self-Healing QA Orchestrator
 *
 * Implements the real while-loop (max 6 iterations) driving Function Calling tools:
 * write_file, edit_file, read_file, list_files, run_command, inspect_runtime,
 * simulate_user_action, capture_visual_snapshot.
 */

import { getAuthHeaders } from './firebase.ts';
import type { PreferredAiEngine } from '../types.ts';
import type { PreviewBridgeController } from './previewBridge.ts';
import { runUniversalCommand } from './universalRunner.ts';
import { ensureMainTsxEntry } from './starterTemplate.ts';

export type QaBadgeKind =
  | 'think'
  | 'write'
  | 'edit'
  | 'read'
  | 'list'
  | 'exec'
  | 'inspect'
  | 'test'
  | 'vision'
  | 'fallback'
  | 'fix'
  | 'ok'
  | 'error';

export interface QaJournalEvent {
  id: string;
  iteration: number;
  kind: QaBadgeKind;
  label: string;
  detail?: string;
  filePath?: string;
  timestamp: string;
}

export interface StudioQaRunResult {
  ok: boolean;
  iterationsUsed: number;
  maxIterations: number;
  finalSummary: string;
  filesWritten: Array<{ path: string; action: 'created' | 'updated' }>;
  engineUsed: string;
  events: QaJournalEvent[];
}

interface TurnResponse {
  kind: 'tool_calls' | 'final';
  toolCalls: Array<{
    id: string;
    name: string;
    arguments: Record<string, unknown>;
  }>;
  thoughtText: string;
  assistantText: string;
  steps: unknown[];
  engineUsed: string;
  modelUsed?: string;
  failoverNotices?: string[];
}

function normalizeSafePath(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '');
}

function inferLang(filePath: string): string {
  const ext = (filePath.split('.').pop() || '').toLowerCase();
  if (ext === 'tsx' || ext === 'ts') return 'typescript';
  if (ext === 'jsx' || ext === 'js' || ext === 'mjs' || ext === 'cjs') return 'javascript';
  if (ext === 'html' || ext === 'htm') return 'html';
  if (ext === 'css') return 'css';
  if (ext === 'json') return 'json';
  if (ext === 'py') return 'python';
  if (ext === 'sql') return 'sql';
  if (ext === 'md') return 'markdown';
  if (ext === 'svg' || ext === 'xml') return 'xml';
  return 'plaintext';
}

function waitFrames(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runStudioQaLoop(params: {
  userPrompt: string;
  initialFiles: Record<string, string>;
  preferredEngine: PreferredAiEngine;
  maxIterations?: number;
  getBridge: () => PreviewBridgeController | null;
  onSaveFile: (path: string, language: string, content: string) => Promise<void>;
  onEvent: (event: QaJournalEvent) => void;
  onTerminalLog?: (kind: 'cmd' | 'ok' | 'err' | 'info', text: string) => void;
  onWebContainerUrl?: (url: string) => void;
  onSyncPreview?: (files: Record<string, string>) => Promise<void>;
  signal?: AbortSignal;
}): Promise<StudioQaRunResult> {
  const maxIterations = Math.max(1, Math.min(8, params.maxIterations ?? 8));
  const files: Record<string, string> = { ...params.initialFiles };
  const writtenMap = new Map<string, 'created' | 'updated'>();
  const events: QaJournalEvent[] = [];

  const emit = (
    iteration: number,
    kind: QaBadgeKind,
    label: string,
    extra?: { detail?: string; filePath?: string }
  ) => {
    const evt: QaJournalEvent = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      iteration,
      kind,
      label,
      detail: extra?.detail,
      filePath: extra?.filePath,
      timestamp: new Date().toISOString(),
    };
    events.push(evt);
    params.onEvent(evt);
  };

  let actionHistory: string[] = [];
  let toolResults: Array<{ call_id: string; name: string; result: string }> = [];
  let iterationsUsed = 0;
  let lastEngineUsed = 'Gemini Helium (QA)';
  let finalSummary = '';
  let hadUnresolvedErrors = false;

  // Hard functional verification lock (resets whenever any file is written or edited)
  let hasPassedFunctionalTest = false;
  let hasInspectedAfterEdit = false;
  let hasSimulatedAfterEdit = false;
  let hasSimulatedRealAction = false;
  let testedActionsLog: string[] = [];
  let enteredValuesLog: string[] = [];
  let lastAuditSnapshot: {
    blankScreen: boolean;
    errorsCount: number;
    buttonsCount: number;
    inputsCount: number;
    formsCount: number;
    videosCount: number;
    downloadLinksCount: number;
  } | null = null;

  const resetFunctionalTestLock = () => {
    hasPassedFunctionalTest = false;
    hasInspectedAfterEdit = false;
    hasSimulatedAfterEdit = false;
    hasSimulatedRealAction = false;
  };

  const shouldSyncForPath = (filePath: string) =>
    filePath === 'index.html' ||
    filePath === 'src/App.tsx' ||
    filePath === 'src/App.jsx' ||
    filePath === 'src/main.tsx' ||
    filePath === 'src/main.jsx' ||
    filePath.startsWith('src/') ||
    filePath.endsWith('.css') ||
    filePath.endsWith('.html');

  const syncPreviewNow = async () => {
    if (!params.onSyncPreview) return;
    try {
      await params.onSyncPreview({ ...files });
    } catch {
      // Non-fatal: bridge wait below will retry if needed
    }
  };

  const ensureBridgeReady = async (iter: number): Promise<PreviewBridgeController | null> => {
    let bridge = params.getBridge();
    if (bridge) {
      const ready = await bridge.waitForReady(5000);
      if (ready) return bridge;
    }
    // Recompile & re-inject preview once if bridge was missing or iframe empty/stale
    emit(iter, 'exec', 'Recompilation automatique de l’aperçu pour connexion QA...');
    await syncPreviewNow();
    await waitFrames(300);
    bridge = params.getBridge();
    if (bridge) {
      const ready = await bridge.waitForReady(5000);
      if (ready) return bridge;
    }
    return null;
  };

  while (iterationsUsed < maxIterations) {
    if (params.signal?.aborted) {
      emit(iterationsUsed, 'error', 'Boucle QA interrompue par l’utilisateur.');
      finalSummary = 'Session QA interrompue.';
      hadUnresolvedErrors = true;
      break;
    }

    iterationsUsed += 1;
    const iter = iterationsUsed;

    const headers = await getAuthHeaders();
    const isInitialTurn = iter === 1 && actionHistory.length === 0 && toolResults.length === 0;
    const resp = await fetch('/api/ai/studio-agent-turn', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      signal: params.signal,
      body: JSON.stringify({
        userPrompt: params.userPrompt,
        historySteps: [],
        toolResults,
        // On continuation turns, only send the fileTree list + compact actionHistory (saves Free Tier tokens)
        ...(isInitialTurn ? { projectFiles: files } : { filePaths: Object.keys(files).sort() }),
        actionHistory,
        preferredEngine: params.preferredEngine,
      }),
    });

    if (!resp.ok) {
      const errBody = await resp.json().catch(() => ({}));
      const msg = (errBody as { error?: string }).error || `HTTP ${resp.status} sur /api/ai/studio-agent-turn`;
      emit(iter, 'error', `Erreur moteur QA : ${msg}`);
      throw new Error(msg);
    }

    const turn = (await resp.json()) as TurnResponse;
    lastEngineUsed = turn.engineUsed || lastEngineUsed;

    if (Array.isArray(turn.failoverNotices) && turn.failoverNotices.length > 0) {
      for (const notice of turn.failoverNotices) {
        emit(iter, 'fallback', notice);
        params.onTerminalLog?.('info', `[Bascule auto] ${notice}`);
      }
    }

    if (turn.thoughtText) {
      emit(iter, 'think', turn.thoughtText.slice(0, 180));
    }

    if (turn.kind === 'final' || turn.toolCalls.length === 0) {
      const bridge = params.getBridge();

      // Hard Lock #1: Never allow completion without inspect_runtime() + simulate_user_action() after last edit
      if (writtenMap.size > 0 && !hasPassedFunctionalTest && iter < maxIterations) {
        const missingParts: string[] = [];
        if (!hasInspectedAfterEdit) missingParts.push('inspect_runtime()');
        if (!hasSimulatedAfterEdit) missingParts.push('simulate_user_action(type/click)');
        emit(
          iter,
          'fix',
          `Verrou QA actif : test fonctionnel obligatoire (${missingParts.join(' + ') || 'à relancer'})`
        );
        actionHistory.push(
          `Itér.${iter}: verrou QA -> fin refusée (manque: ${missingParts.join(', ') || 'test fonctionnel réussi'})`
        );
        toolResults = [
          {
            call_id: `qa_lock_${iter}`,
            name: 'inspect_runtime',
            result:
              "Le code est écrit, mais tu n'as pas encore testé le fonctionnement réel du site. Lance `inspect_runtime()` et utilise `simulate_user_action()` pour tester la fonctionnalité principale comme un vrai utilisateur. Séquence obligatoire : Étape A (inspect_runtime), Étape B (type avec données réalistes + click sur le bouton principal), Étape C (wait 2500ms + vérification du DOM résultant sans erreur)." +
              (missingParts.length > 0 ? ` Éléments encore manquants : ${missingParts.join(', ')}.` : ''),
          },
        ];
        hadUnresolvedErrors = true;
        continue;
      }

      // Hard Lock #2: Run one final bridge error check so we never sign off on live console/network errors
      if (bridge && writtenMap.size > 0 && iter < maxIterations) {
        const liveErrs = bridge.getErrors();
        if (liveErrs.length > 0) {
          hasPassedFunctionalTest = false;
          emit(
            iter,
            'fix',
            `Correction requise : ${liveErrs.length} erreur(s) runtime encore détectée(s)`
          );
          const errSummary = JSON.stringify(liveErrs.slice(-6));
          actionHistory.push(
            `Itér.${iter}: vérif finale -> ${liveErrs.length} erreur(s) runtime restante(s)`
          );
          toolResults = [
            {
              call_id: `final_check_${iter}`,
              name: 'inspect_runtime',
              result: `Des erreurs runtime réelles sont encore présentes dans l’aperçu : ${errSummary}. Corrige-les avec read_file / edit_file / write_file puis relance inspect_runtime() et simulate_user_action().`,
            },
          ];
          hadUnresolvedErrors = true;
          continue;
        }
      }

      hadUnresolvedErrors = writtenMap.size > 0 && !hasPassedFunctionalTest;
      finalSummary = turn.assistantText || 'Tâche terminée et vérifiée.';
      emit(
        iter,
        hadUnresolvedErrors ? 'fix' : 'ok',
        hadUnresolvedErrors
          ? 'Itérations atteintes : vérifications fonctionnelles partielles'
          : 'Vérifié par tests fonctionnels E2E'
      );
      break;
    }

    // Execute every tool call requested in this iteration
    const nextToolResults: Array<{ call_id: string; name: string; result: string }> = [];
    let stepHadError = false;

    for (const call of turn.toolCalls) {
      const args = call.arguments || {};
      let output: unknown;

      try {
        if (call.name === 'list_files') {
          const list = Object.keys(files).sort();
          emit(iter, 'list', `Inspection des fichiers (${list.length})`);
          output = { ok: true, files: list };
        } else if (call.name === 'read_file') {
          const p = normalizeSafePath(String(args.path || ''));
          emit(iter, 'read', `Lecture de ${p}`, { filePath: p });
          if (p in files) {
            output = { ok: true, path: p, content: files[p] };
          } else {
            output = { ok: false, error: `Fichier introuvable : ${p}` };
            stepHadError = true;
          }
        } else if (call.name === 'write_file') {
          const p = normalizeSafePath(String(args.path || ''));
          const content = String(args.content ?? '');
          if (!p || p.includes('..')) {
            output = { ok: false, error: `Chemin de fichier invalide : ${p}` };
            stepHadError = true;
          } else {
            const action: 'created' | 'updated' = p in files ? 'updated' : 'created';
            files[p] = content;
            writtenMap.set(p, writtenMap.has(p) ? 'updated' : action);
            resetFunctionalTestLock();
            await params.onSaveFile(p, inferLang(p), content);
            emit(iter, 'write', `Écriture de ${p}`, { filePath: p });
            params.onTerminalLog?.('ok', `[write_file] ${p} (${content.length} octets)`);
            const ensured = ensureMainTsxEntry(files);
            if (ensured.created) {
              files['src/main.tsx'] = ensured.files['src/main.tsx'];
              writtenMap.set('src/main.tsx', 'created');
              await params.onSaveFile('src/main.tsx', 'typescript', files['src/main.tsx']);
              emit(iter, 'fix', 'Auto-création de src/main.tsx (point d’entrée React manquant)', {
                filePath: 'src/main.tsx',
              });
              params.onTerminalLog?.('info', '[auto-heal] src/main.tsx généré automatiquement.');
            }
            if (shouldSyncForPath(p) || ensured.created) {
              await syncPreviewNow();
            }
            output = { ok: true, path: p, action, bytes: content.length };
          }
        } else if (call.name === 'edit_file') {
          const p = normalizeSafePath(String(args.path || ''));
          const search = String(args.search ?? '');
          const replace = String(args.replace ?? '');
          if (!(p in files)) {
            output = { ok: false, error: `Fichier introuvable : ${p}` };
            stepHadError = true;
          } else if (!search || !files[p].includes(search)) {
            output = { ok: false, error: `Extrait introuvable dans ${p}. Utilisez read_file pour vérifier le contenu exact.` };
            stepHadError = true;
          } else {
            const updated = files[p].replace(search, replace);
            files[p] = updated;
            writtenMap.set(p, 'updated');
            resetFunctionalTestLock();
            await params.onSaveFile(p, inferLang(p), updated);
            emit(iter, 'edit', `Modification de ${p}`, { filePath: p });
            params.onTerminalLog?.('ok', `[edit_file] ${p}`);
            if (shouldSyncForPath(p)) {
              await syncPreviewNow();
            }
            output = { ok: true, path: p, bytes: updated.length };
          }
        } else if (call.name === 'run_command') {
          const command = String(args.command || '');
          const language = String(args.language || 'web');
          const code = typeof args.code === 'string' ? args.code : undefined;
          emit(iter, 'exec', `Exécution (${language}) : ${command.slice(0, 60)}`);
          params.onTerminalLog?.('cmd', `$ [${language}] ${command}`);
          const res = await runUniversalCommand({
            command,
            language,
            files,
            code,
            onLog: (chunk) => params.onTerminalLog?.('info', chunk),
          });
          if (res.previewUrl) params.onWebContainerUrl?.(res.previewUrl);
          if (!res.ok) {
            stepHadError = true;
            params.onTerminalLog?.('err', res.stderr || `exit ${res.exitCode}`);
            emit(iter, 'fix', `Erreur détectée (${res.runner}, exit ${res.exitCode})`, {
              detail: (res.stderr || '').slice(0, 180),
            });
          } else {
            params.onTerminalLog?.('ok', res.stdout.slice(0, 1200) || `OK (${res.runner})`);
          }
          output = res;
        } else if (call.name === 'inspect_runtime') {
          const bridge = await ensureBridgeReady(iter);
          if (!bridge) {
            emit(iter, 'inspect', 'Aperçu non encore prêt pour inspection');
            output = { ok: false, error: 'Bridge d’aperçu non connecté après recompilation et attente de 5s.' };
            stepHadError = true;
          } else {
            const audit = await bridge.inspectRuntime();
            lastAuditSnapshot = {
              blankScreen: audit.blankScreen,
              errorsCount: audit.capturedErrors.length,
              buttonsCount: audit.buttonsCount,
              inputsCount: audit.inputsCount,
              formsCount: audit.formsCount,
              videosCount: audit.videosCount,
              downloadLinksCount: audit.downloadLinksCount,
            };
            if (!audit.ok || audit.capturedErrors.length > 0 || audit.blankScreen) {
              stepHadError = true;
              hasInspectedAfterEdit = false;
              hasPassedFunctionalTest = false;
              emit(
                iter,
                'fix',
                `Audit runtime : ${audit.blankScreen ? 'page blanche' : `${audit.capturedErrors.length} erreur(s), ${audit.brokenImages.length} img cassée(s)`}`
              );
            } else {
              hasInspectedAfterEdit = true;
              hasPassedFunctionalTest = hasInspectedAfterEdit && hasSimulatedAfterEdit;
              emit(
                iter,
                'inspect',
                `Audit runtime propre (${audit.buttonsCount} boutons, ${audit.inputsCount} champs, ${audit.formsCount} formulaire(s))`
              );
            }
            output = audit;
          }
        } else if (call.name === 'simulate_user_action') {
          const action = (args.action === 'type' || args.action === 'wait' ? args.action : 'click') as
            | 'type'
            | 'click'
            | 'wait';
          const selector = typeof args.selector === 'string' ? args.selector : undefined;
          const value = typeof args.value === 'string' ? args.value : undefined;
          const ms = typeof args.ms === 'number' ? args.ms : undefined;
          const shortLabel =
            action === 'type'
              ? `Test utilisateur : saisie dans ${selector || 'champ'}`
              : action === 'click'
                ? `Test utilisateur : clic sur "${selector || 'élément'}"`
                : `Test utilisateur : attente ${ms || 600} ms`;
          emit(iter, 'test', shortLabel);

          const bridge = await ensureBridgeReady(iter);
          if (!bridge) {
            emit(iter, 'fix', 'Aperçu non encore prêt pour simulation');
            output = { ok: false, error: 'Bridge iframe non connecté après recompilation et attente de 5s.' };
            stepHadError = true;
          } else {
            const res = await bridge.simulateUserAction({ selector, action, value, ms });
            if (!res.ok || res.newErrors.length > 0 || res.domState.errorTexts.length > 0) {
              stepHadError = true;
              hasPassedFunctionalTest = false;
              emit(iter, 'fix', `Anomalie test : ${res.message}`, {
                detail: res.newErrors[0]?.message || res.domState.errorTexts[0],
              });
            } else {
              if (action === 'type') {
                const entry = `Saisie dans ${selector || 'champ'} : "${(value || '').slice(0, 80)}"`;
                enteredValuesLog.push(entry);
                testedActionsLog.push(entry);
                hasSimulatedRealAction = true;
              } else if (action === 'click') {
                testedActionsLog.push(`Clic sur "${res.matchedText || selector || 'bouton'}" -> OK`);
                hasSimulatedRealAction = true;
              } else {
                testedActionsLog.push(
                  `Attente ${ms || 600} ms -> DOM vérifié (${res.domState.videos.length} vidéo(s), ${res.domState.downloadLinks.length} lien(s) téléchargement)`
                );
              }
              hasSimulatedAfterEdit = hasSimulatedRealAction;
              hasPassedFunctionalTest = hasInspectedAfterEdit && hasSimulatedAfterEdit;
            }
            output = res;
          }
        } else if (call.name === 'capture_visual_snapshot') {
          emit(iter, 'vision', 'Capture visuelle & audit multimodal...');
          const bridge = params.getBridge();
          if (!bridge) {
            output = { ok: false, error: 'Iframe non montée pour la capture visuelle.' };
          } else {
            const shot = await bridge.captureVisualSnapshot();
            if (!shot.ok || !shot.imageDataUrl) {
              output = { ok: true, skipped: true, note: shot.fallbackNote };
            } else {
              const vHeaders = await getAuthHeaders();
              const vResp = await fetch('/api/ai/visual-audit', {
                method: 'POST',
                headers: { ...vHeaders, 'Content-Type': 'application/json' },
                signal: params.signal,
                body: JSON.stringify({
                  imageDataUrl: shot.imageDataUrl,
                  contextNote: params.userPrompt.slice(0, 300),
                }),
              });
              const vData = await vResp.json().catch(() => ({}));
              if (!vResp.ok) {
                output = { ok: false, error: (vData as { error?: string }).error || 'Erreur audit visuel' };
              } else {
                const vNotices = (vData as { failoverNotices?: string[] }).failoverNotices;
                if (Array.isArray(vNotices) && vNotices.length > 0) {
                  for (const notice of vNotices) {
                    emit(iter, 'fallback', notice);
                    params.onTerminalLog?.('info', `[Bascule vision] ${notice}`);
                  }
                }
                const score = (vData as { score?: number }).score ?? 0;
                const ok = Boolean((vData as { ok?: boolean }).ok);
                emit(iter, ok ? 'vision' : 'fix', `Audit visuel : score ${score}/100`);
                if (!ok) stepHadError = true;
                output = vData;
              }
            }
          }
        } else {
          output = { ok: false, error: `Outil inconnu : ${call.name}` };
          stepHadError = true;
        }
      } catch (toolErr) {
        stepHadError = true;
        const msg = toolErr instanceof Error ? toolErr.message : String(toolErr);
        emit(iter, 'error', `Échec ${call.name} : ${msg}`);
        output = { ok: false, error: msg };
      }

      const compactOut = output && typeof output === 'object' ? (output as Record<string, unknown>) : {};
      const statusTag = compactOut.ok === false ? 'ERR' : 'OK';
      const targetHint =
        typeof args.path === 'string'
          ? ` ${normalizeSafePath(args.path)}`
          : typeof args.selector === 'string'
            ? ` (${args.action}: "${args.selector}")`
            : typeof args.command === 'string'
              ? ` "${String(args.command).slice(0, 40)}"`
              : '';
      const bytesHint =
        typeof compactOut.bytes === 'number' ? ` (${compactOut.bytes} octets)` : '';
      actionHistory.push(`Itér.${iter}: ${call.name}${targetHint} -> ${statusTag}${bytesHint}`);
      if (actionHistory.length > 40) {
        actionHistory = actionHistory.slice(-40);
      }

      // Avoid echoing huge written file contents back inside toolResults on the next turn
      const serializedOutput = JSON.stringify(output);
      nextToolResults.push({
        call_id: call.id,
        name: call.name,
        result: serializedOutput.slice(0, call.name === 'read_file' ? 18_000 : 8_000),
      });
    }

    hadUnresolvedErrors = stepHadError;
    toolResults = nextToolResults;
  }

  if (!finalSummary) {
    finalSummary = hadUnresolvedErrors
      ? `Boucle QA arrêtée après ${iterationsUsed}/${maxIterations} itérations avec des points restants à corriger.`
      : `Session QA terminée en ${iterationsUsed}/${maxIterations} itération(s).`;
  }

  // Append truthful QA proof report box built from actual executed tool calls
  const alreadyHasReport = /Rapport de Tests & Inspection/i.test(finalSummary);
  if (!alreadyHasReport && (lastAuditSnapshot || testedActionsLog.length > 0)) {
    const reportLines: string[] = [
      hasPassedFunctionalTest
        ? '✅ Rapport de Tests & Inspection'
        : '⚠️ Rapport de Tests & Inspection (partiel)',
    ];
    if (lastAuditSnapshot) {
      reportLines.push(
        `- Audit DOM initial : ${lastAuditSnapshot.blankScreen ? 'page blanche détectée' : 'rendu actif'} (${lastAuditSnapshot.errorsCount} erreur(s) console/réseau, ${lastAuditSnapshot.inputsCount} champ(s), ${lastAuditSnapshot.buttonsCount} bouton(s), ${lastAuditSnapshot.formsCount} formulaire(s))`
      );
      if (lastAuditSnapshot.videosCount > 0 || lastAuditSnapshot.downloadLinksCount > 0) {
        reportLines.push(
          `- Preuves média/téléchargement : ${lastAuditSnapshot.videosCount} lecteur(s) vidéo, ${lastAuditSnapshot.downloadLinksCount} lien(s) de téléchargement`
        );
      }
    }
    if (enteredValuesLog.length > 0) {
      reportLines.push(`- Données saisies : ${enteredValuesLog.slice(-5).join(' ; ')}`);
    }
    if (testedActionsLog.length > 0) {
      reportLines.push(`- Actions testées : ${testedActionsLog.slice(-6).join(' | ')}`);
    }
    finalSummary = `${finalSummary}\n\n${reportLines.join('\n')}`;
  }

  return {
    ok: !hadUnresolvedErrors && (writtenMap.size === 0 || hasPassedFunctionalTest),
    iterationsUsed,
    maxIterations,
    finalSummary,
    filesWritten: Array.from(writtenMap.entries()).map(([path, action]) => ({ path, action })),
    engineUsed: lastEngineUsed,
    events,
  };
}
