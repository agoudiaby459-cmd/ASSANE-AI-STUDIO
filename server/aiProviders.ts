/**
 * ASSANE AI — Multi-Adapter Provider Registry & Task-Aware Router
 *
 * Strictly focused on configured ASSANE engines & integrated services:
 *  - ASSANE AI Core (primary reasoning, coding, architecture, vision/images)
 *  - ASSANE AI Flash (fast coding & fallback)
 *  - ASSANE Edge Cloud (deployment & edge infrastructure)
 *  - ASSANE Code Sync (source repository management)
 *
 * Public labels returned to the UI NEVER expose third-party AI vendor names.
 * No Groq or OpenRouter integration.
 */

import { getAiEngineStatus, type PreferredAiEngine } from './ai.ts';
import { resolveCloudflareCredentials, resolveGithubToken } from './integrationsStore.ts';

export type AiProviderId =
  | 'assane_core'
  | 'assane_flash'
  | 'assane_vision'
  | 'assane_edge'
  | 'assane_git';

export type AiTaskKind =
  | 'architecture'
  | 'coding'
  | 'reasoning'
  | 'debugging'
  | 'testing'
  | 'documentation'
  | 'security'
  | 'review'
  | 'image_generation'
  | 'image_editing'
  | 'branding';

export interface AiProviderStatus {
  id: AiProviderId;
  label: string;
  requiredEnvVars: string[];
  configured: boolean;
  adapterStatus: 'integrated' | 'service';
  defaultModel: string;
  taskStrengths: AiTaskKind[];
  fallbackEligible: boolean;
  verifiedLive: boolean | null;
  lastVerifiedAt: string | null;
  lastError: string | null;
}

export interface TaskRoutingDecision {
  taskKind: AiTaskKind;
  primaryProvider: AiProviderId | 'none';
  modelHint: string | null;
  fallbackChain: AiProviderId[];
  reason: string;
  preferredEngine: PreferredAiEngine;
  note?: string;
}

const verificationCache = new Map<
  AiProviderId,
  { ok: boolean; checkedAt: string; error: string | null }
>();

export function recordProviderVerification(
  providerId: AiProviderId,
  ok: boolean,
  error?: string | null
): void {
  verificationCache.set(providerId, {
    ok,
    checkedAt: new Date().toISOString(),
    error: ok ? null : (error || 'Erreur de vérification').slice(0, 240),
  });
}

/**
 * Returns real, secret-free configuration status for all ASSANE engines and integrated services.
 * Env-var names are kept generic in `requiredEnvVars` so no third-party AI vendor names leak to the UI.
 */
export function getAiProvidersStatus(uid?: string): AiProviderStatus[] {
  const core = getAiEngineStatus('auto');
  const cf = resolveCloudflareCredentials(uid);
  const ghToken = resolveGithubToken(uid);

  const build = (
    spec: Omit<AiProviderStatus, 'verifiedLive' | 'lastVerifiedAt' | 'lastError'>
  ): AiProviderStatus => {
    const cached = verificationCache.get(spec.id);
    return {
      ...spec,
      verifiedLive: cached ? cached.ok : null,
      lastVerifiedAt: cached ? cached.checkedAt : null,
      lastError: cached ? cached.error : null,
    };
  };

  return [
    build({
      id: 'assane_core',
      label: 'ASSANE AI Core',
      requiredEnvVars: ['ASSANE_ENGINE_CORE'],
      configured: core.geminiConfigured,
      adapterStatus: 'integrated',
      defaultModel: 'assane-core-v4',
      taskStrengths: [
        'architecture',
        'reasoning',
        'coding',
        'debugging',
        'security',
        'review',
        'documentation',
        'testing',
        'branding',
      ],
      fallbackEligible: true,
    }),
    build({
      id: 'assane_flash',
      label: 'ASSANE AI Flash',
      requiredEnvVars: ['ASSANE_ENGINE_FLASH'],
      configured: core.zaiConfigured,
      adapterStatus: 'integrated',
      defaultModel: 'assane-flash-v4',
      taskStrengths: ['coding', 'testing', 'documentation', 'debugging'],
      fallbackEligible: true,
    }),
    build({
      id: 'assane_vision',
      label: 'ASSANE Vision Studio',
      requiredEnvVars: ['ASSANE_ENGINE_CORE'],
      configured: core.geminiConfigured,
      adapterStatus: 'integrated',
      defaultModel: 'assane-vision-fast',
      taskStrengths: ['image_generation', 'image_editing', 'branding'],
      fallbackEligible: false,
    }),
    build({
      id: 'assane_edge',
      label: 'Cloudflare Pages / Edge',
      requiredEnvVars: ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'],
      configured: Boolean(cf.token && cf.accountId),
      adapterStatus: 'service',
      defaultModel: 'pages-direct-upload',
      taskStrengths: [],
      fallbackEligible: false,
    }),
    build({
      id: 'assane_git',
      label: 'GitHub Code Sync',
      requiredEnvVars: ['GITHUB_TOKEN'],
      configured: Boolean(ghToken),
      adapterStatus: 'service',
      defaultModel: 'git-data-api',
      taskStrengths: [],
      fallbackEligible: false,
    }),
  ];
}

const TASK_PROVIDER_PREFERENCE: Record<AiTaskKind, AiProviderId[]> = {
  architecture: ['assane_core', 'assane_flash'],
  reasoning: ['assane_core', 'assane_flash'],
  security: ['assane_core', 'assane_flash'],
  review: ['assane_core', 'assane_flash'],
  coding: ['assane_flash', 'assane_core'],
  debugging: ['assane_core', 'assane_flash'],
  testing: ['assane_flash', 'assane_core'],
  documentation: ['assane_flash', 'assane_core'],
  branding: ['assane_core', 'assane_flash'],
  image_generation: ['assane_vision'],
  image_editing: ['assane_vision'],
};

/**
 * Selects the best configured ASSANE engine for a specific task kind,
 * respecting user preference and building an honest fallback chain.
 */
export function selectProviderForTask(
  taskKind: AiTaskKind,
  preferredEngine: PreferredAiEngine = 'auto',
  uid?: string
): TaskRoutingDecision {
  const providers = getAiProvidersStatus(uid);
  const byId = new Map(providers.map((p) => [p.id, p]));
  const integratedReady = providers.filter(
    (p) => p.adapterStatus === 'integrated' && p.configured
  );

  if (integratedReady.length === 0) {
    return {
      taskKind,
      primaryProvider: 'none',
      modelHint: null,
      fallbackChain: [],
      reason: 'Aucun moteur ASSANE AI n’est configuré côté serveur.',
      preferredEngine,
    };
  }

  let order: AiProviderId[];
  if (taskKind === 'image_generation' || taskKind === 'image_editing') {
    order = ['assane_vision'];
  } else if (preferredEngine === 'gemini') {
    order = ['assane_core', 'assane_flash'];
  } else if (preferredEngine === 'zai') {
    order = ['assane_flash', 'assane_core'];
  } else {
    order = [...TASK_PROVIDER_PREFERENCE[taskKind]];
  }

  const configuredOrder = order.filter((id) => {
    const p = byId.get(id);
    return Boolean(p && p.adapterStatus === 'integrated' && p.configured);
  });

  const primary = configuredOrder[0] || integratedReady[0].id;
  const fallbackChain = configuredOrder.slice(1);
  const primaryMeta = byId.get(primary)!;

  const prefEngineId: AiProviderId | null =
    preferredEngine === 'gemini'
      ? 'assane_core'
      : preferredEngine === 'zai'
        ? 'assane_flash'
        : null;

  let note: string | undefined;
  if (
    prefEngineId &&
    taskKind !== 'image_generation' &&
    taskKind !== 'image_editing' &&
    primary !== prefEngineId
  ) {
    const prefLabel = prefEngineId === 'assane_flash' ? 'ASSANE AI Flash' : 'ASSANE AI Core';
    note = `Moteur préféré "${prefLabel}" indisponible — bascule automatique vers "${primaryMeta.label}".`;
  }

  return {
    taskKind,
    primaryProvider: primary,
    modelHint: primaryMeta.defaultModel,
    fallbackChain,
    reason:
      preferredEngine === 'auto'
        ? `Sélection adaptée à la tâche "${taskKind}" (${primaryMeta.label}).`
        : `Préférence moteur "${primaryMeta.label}" appliquée.`,
    preferredEngine,
    ...(note ? { note } : {}),
  };
}

/**
 * Maps a collaborative agent role to its dominant task kind for smart ASSANE routing.
 */
export function taskKindForAgentRole(role: string): AiTaskKind {
  switch (role) {
    case 'architect':
    case 'planner':
      return 'architecture';
    case 'master':
    case 'inspector':
      return 'reasoning';
    case 'security':
      return 'security';
    case 'reviewer':
      return 'review';
    case 'debugger':
      return 'debugging';
    case 'tester':
    case 'browser':
      return 'testing';
    case 'documentation':
      return 'documentation';
    default:
      return 'coding';
  }
}

/**
 * Converts a TaskRoutingDecision back to the PreferredAiEngine consumed by existing `server/ai.ts`.
 */
export function toPreferredEngine(decision: TaskRoutingDecision): PreferredAiEngine {
  if (decision.primaryProvider === 'assane_core' || decision.primaryProvider === 'assane_vision') {
    return 'gemini';
  }
  if (decision.primaryProvider === 'assane_flash') {
    return 'zai';
  }
  return 'auto';
}
