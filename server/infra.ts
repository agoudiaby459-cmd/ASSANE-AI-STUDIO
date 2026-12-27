import { execFile } from 'child_process';
import { promisify } from 'util';
import net from 'net';
import { getConfiguredFirebaseProjectId } from './auth.ts';
import { getAiEngineStatus } from './ai.ts';
import { getAiProvidersStatus, type AiProviderStatus } from './aiProviders.ts';
import {
  resolveCloudflareCredentials,
  resolveGithubToken,
} from './integrationsStore.ts';
import { detectInstalledRuntimes, type InstalledRuntimesReport } from './multiRuntime.ts';
import { getPlaywrightAvailability, type PlaywrightAvailability } from './playwrightBrowser.ts';

const execFileAsync = promisify(execFile);

async function probeBinary(cmd: string): Promise<boolean> {
  try {
    await execFileAsync('which', [cmd], { timeout: 2000 });
    return true;
  } catch {
    return false;
  }
}

export interface InfraStatusReport {
  timestamp: string;
  backend: {
    active: boolean;
    nodeVersion: string;
    uptimeSeconds: number;
  };
  firebase: {
    configured: boolean;
    projectId: string;
  };
  ai: {
    zaiConfigured: boolean;
    geminiConfigured: boolean;
    activeEngine: string;
  };
  integrations: {
    supabase: { configured: boolean; missingVars: string[] };
    cloudflare: { configured: boolean; missingVars: string[] };
    googleCloud: { configured: boolean; missingVars: string[] };
    github: { configured: boolean; missingVars: string[] };
  };
  toolchain: {
    docker: boolean;
    java: boolean;
    gradle: boolean;
    playwright: boolean;
    chromium: boolean;
  };
  browser?: PlaywrightAvailability;
  providers?: AiProviderStatus[];
  containerLimitations?: string[];
  runtimes?: InstalledRuntimesReport;
}

export async function getInfraStatusReport(uid?: string): Promise<InfraStatusReport> {
  const aiStatus = getAiEngineStatus('auto');
  const providers = getAiProvidersStatus(uid);
  const firebaseProjectId = getConfiguredFirebaseProjectId();

  const [docker, java, gradle, pwAvail, runtimes] = await Promise.all([
    probeBinary('docker'),
    probeBinary('java'),
    probeBinary('gradle'),
    getPlaywrightAvailability(),
    detectInstalledRuntimes(),
  ]);

  const supabaseMissing: string[] = [];
  if (!process.env.SUPABASE_URL?.trim()) supabaseMissing.push('SUPABASE_URL');
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()) supabaseMissing.push('SUPABASE_SERVICE_ROLE_KEY');

  const cfCreds = resolveCloudflareCredentials(uid);
  const cloudflareMissing: string[] = [];
  if (!cfCreds.token) cloudflareMissing.push('CLOUDFLARE_API_TOKEN');
  if (!cfCreds.accountId) cloudflareMissing.push('CLOUDFLARE_ACCOUNT_ID');

  const gcpMissing: string[] = [];
  if (!process.env.GCP_PROJECT_ID?.trim()) gcpMissing.push('GCP_PROJECT_ID');

  const ghToken = resolveGithubToken(uid);
  const githubMissing: string[] = [];
  if (!ghToken) githubMissing.push('GITHUB_TOKEN');

  return {
    timestamp: new Date().toISOString(),
    backend: {
      active: true,
      nodeVersion: process.version,
      uptimeSeconds: Math.round(process.uptime()),
    },
    firebase: {
      configured: Boolean(firebaseProjectId),
      projectId: firebaseProjectId,
    },
    ai: {
      zaiConfigured: aiStatus.zaiConfigured,
      geminiConfigured: aiStatus.geminiConfigured,
      activeEngine: aiStatus.activeEngine === 'none' ? 'Non configuré' : 'ASSANE AI Core',
    },
    integrations: {
      supabase: {
        configured: supabaseMissing.length === 0,
        missingVars: supabaseMissing,
      },
      cloudflare: {
        configured: cloudflareMissing.length === 0,
        missingVars: cloudflareMissing,
      },
      googleCloud: {
        configured: gcpMissing.length === 0,
        missingVars: gcpMissing,
      },
      github: {
        configured: githubMissing.length === 0,
        missingVars: githubMissing,
      },
    },
    toolchain: {
      docker,
      java,
      gradle,
      playwright: pwAvail.packageInstalled,
      chromium: pwAvail.available,
    },
    browser: pwAvail,
    providers,
    containerLimitations: [
      ...(docker
        ? []
        : [
            'Docker Engine absent ou non autorisé dans ce conteneur Cloud Run/gVisor : ASSANE exécute les projets dans un workspace isolé sans Docker (shell: false, limites mémoire/timeout).',
          ]),
      ...(pwAvail.available
        ? []
        : ['Chromium Playwright absent : installez Chromium pour activer les audits navigateur réels.']),
      ...(aiStatus.zaiConfigured
        ? []
        : ['Moteur secondaire ASSANE Flash non activé : bascule automatique sur ASSANE Core si disponible.']),
    ],
    runtimes,
  };
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === 'localhost' || lower.endsWith('.local') || lower === 'metadata.google.internal') {
    return true;
  }
  if (net.isIP(lower)) {
    if (lower === '::1' || lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) {
      return true;
    }
    const parts = lower.split('.').map(Number);
    if (parts.length === 4) {
      if (
        parts[0] === 127 ||
        parts[0] === 10 ||
        parts[0] === 0 ||
        (parts[0] === 169 && parts[1] === 254) ||
        (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
        (parts[0] === 192 && parts[1] === 168)
      ) {
        return true;
      }
    }
  }
  return false;
}

export async function probeExternalHttpsUrl(rawUrl: string): Promise<{
  ok: boolean;
  status: number;
  url: string;
  latencyMs: number;
  error?: string;
}> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('URL invalide.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Seules les URL HTTPS publiques sont autorisées.');
  }
  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    throw new Error('Accès aux adresses locales ou privées interdit.');
  }

  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const resp = await fetch(parsed.toString(), {
      method: 'HEAD',
      signal: controller.signal,
    });
    return {
      ok: resp.ok,
      status: resp.status,
      url: parsed.toString(),
      latencyMs: Date.now() - start,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      url: parsed.toString(),
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function testSupabaseConnection(): Promise<{
  configured: boolean;
  connected: boolean;
  status: number;
  message: string;
}> {
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) {
    return {
      configured: false,
      connected: false,
      status: 412,
      message: 'ASSANE Vault DB non configuré côté serveur.',
    };
  }
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || isPrivateOrLoopbackHost(parsed.hostname)) {
    throw new Error('URL ASSANE Vault DB invalide.');
  }
  const resp = await fetch(`${parsed.origin}/rest/v1/`, {
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
    },
  });
  return {
    configured: true,
    connected: resp.ok,
    status: resp.status,
    message: resp.ok
      ? 'Connexion ASSANE Vault DB vérifiée.'
      : `Réponse ASSANE Vault DB HTTP ${resp.status}.`,
  };
}

export async function verifyCloudflarePagesAccount(uid?: string): Promise<{
  configured: boolean;
  connected: boolean;
  projectsCount?: number;
  message: string;
}> {
  const { token, accountId } = resolveCloudflareCredentials(uid);
  if (!token || !accountId) {
    return {
      configured: false,
      connected: false,
      message: 'Cloudflare Pages non configuré (renseignez CLOUDFLARE_API_TOKEN et CLOUDFLARE_ACCOUNT_ID dans Paramètres > API / Secrets).',
    };
  }
  const resp = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/pages/projects`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
      signal: AbortSignal.timeout(12_000),
    }
  );
  const data = (await resp.json().catch(() => ({}))) as {
    success?: boolean;
    result?: unknown[];
    errors?: Array<{ message: string }>;
  };
  if (!resp.ok || !data.success) {
    return {
      configured: true,
      connected: false,
      message: data.errors?.[0]?.message || `Erreur Cloudflare Pages HTTP ${resp.status}.`,
    };
  }
  const count = Array.isArray(data.result) ? data.result.length : 0;
  return {
    configured: true,
    connected: true,
    projectsCount: count,
    message: `Cloudflare Pages connecté (${count} projet(s)).`,
  };
}

export async function verifyGithubAccount(uid?: string): Promise<{
  configured: boolean;
  connected: boolean;
  login?: string;
  message: string;
}> {
  const token = resolveGithubToken(uid);
  if (!token) {
    return {
      configured: false,
      connected: false,
      message: 'GitHub non configuré (renseignez GITHUB_TOKEN dans Paramètres > API / Secrets).',
    };
  }
  const resp = await fetch('https://api.github.com/user', {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'ASSANE-AI',
    },
    signal: AbortSignal.timeout(12_000),
  });
  if (!resp.ok) {
    return {
      configured: true,
      connected: false,
      message: `Erreur GitHub HTTP ${resp.status} — vérifiez la validité et les droits repo du token.`,
    };
  }
  const user = (await resp.json()) as { login?: string };
  return {
    configured: true,
    connected: true,
    login: user.login,
    message: `GitHub connecté (@${user.login || 'compte'}).`,
  };
}
