import fs from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';

export interface SandboxFileEntry {
  path: string;
  content: string;
  language?: string;
}

export interface GithubSandboxConfig {
  token: string;
  owner: string;
  repo: string;
  branchPrefix: string;
  target: 'auto' | 'web' | 'android';
}

export interface GithubSandboxStatus {
  tokenConfigured: boolean;
  geminiConfigured: boolean;
  zaiConfigured: boolean;
  owner: string;
  repo: string;
  branchPrefix: string;
  ready: boolean;
  message: string;
}

export interface GithubRepoInfo {
  ok: boolean;
  fullName: string;
  defaultBranch: string;
  isPrivate: boolean;
  htmlUrl: string;
  permissions: {
    push: boolean;
    pull: boolean;
    admin: boolean;
  };
}

export interface GithubPushResult {
  branch: string;
  commitSha: string;
  commitUrl: string;
  pushedFilesCount: number;
  workflowInjected: boolean;
  method: 'git-trees' | 'contents-fallback';
}

export interface GithubWorkflowRun {
  id: number;
  name: string;
  status: 'queued' | 'in_progress' | 'completed' | 'waiting' | 'requested' | 'pending' | string;
  conclusion: 'success' | 'failure' | 'cancelled' | 'timed_out' | 'skipped' | 'action_required' | null | string;
  headSha: string;
  headBranch: string;
  htmlUrl: string;
  createdAt: string;
  updatedAt: string;
  runNumber: number;
}

export interface GithubArtifactInfo {
  id: number;
  name: string;
  sizeInBytes: number;
  expired: boolean;
  createdAt: string;
  htmlUrl: string;
  isApk: boolean;
}

export interface ExtractedSandboxLogs {
  summary: string;
  stderr: string;
  failingFiles: string[];
  inspectedEntries: string[];
  truncated: boolean;
}

const GITHUB_API_BASE = 'https://api.github.com';
const WORKFLOW_REPO_PATH = '.github/workflows/assane-sandbox.yml';
const MAX_LOG_ZIP_BYTES = 25 * 1024 * 1024;
const MAX_ARTIFACT_BYTES = 150 * 1024 * 1024;
const MAX_STDERR_CHARS = 14000;
const BLOB_CONCURRENCY = 5;

const FALLBACK_WORKFLOW_YML = `name: ASSANE AI Sandbox
on:
  push:
    branches:
      - "assane-sandbox/**"
  workflow_dispatch:
permissions:
  contents: read
jobs:
  web-sandbox:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: "20"
      - run: npm install --no-audit --no-fund
      - run: npm run build
`;

export function validateRepoOwner(owner: string): string {
  const cleaned = owner.trim();
  if (!/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/.test(cleaned)) {
    throw new Error(`Propriétaire GitHub invalide : "${cleaned}".`);
  }
  return cleaned;
}

export function validateRepoName(repo: string): string {
  const cleaned = repo.trim();
  if (
    cleaned === '.' ||
    cleaned === '..' ||
    !/^[a-zA-Z0-9._-]{1,100}$/.test(cleaned)
  ) {
    throw new Error(`Nom de dépôt GitHub invalide : "${cleaned}".`);
  }
  return cleaned;
}

export function validateBranchName(branch: string): string {
  const cleaned = branch.trim();
  if (
    !cleaned ||
    cleaned.length > 120 ||
    cleaned.includes('..') ||
    cleaned.includes('//') ||
    cleaned.startsWith('/') ||
    cleaned.endsWith('/') ||
    !/^[a-zA-Z0-9._/-]+$/.test(cleaned)
  ) {
    throw new Error(`Nom de branche GitHub invalide : "${cleaned}".`);
  }
  return cleaned;
}

export function validateFilePath(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/').replace(/^\.\//, '').trim();
  if (
    !normalized ||
    normalized.length > 300 ||
    normalized.startsWith('/') ||
    normalized.includes('\0') ||
    /[\x00-\x1f]/.test(normalized)
  ) {
    throw new Error(`Chemin de fichier interdit : "${filePath}".`);
  }
  const segments = normalized.split('/');
  if (segments.some((s) => !s || s === '.' || s === '..')) {
    throw new Error(`Traversée de chemin interdite : "${filePath}".`);
  }
  return normalized;
}

export function redactSecrets(input: string, extraSecrets: string[] = []): string {
  let out = input;
  const envSecrets = [
    process.env.GITHUB_TOKEN,
    process.env.GEMINI_API_KEY,
    process.env.ZAI_API_KEY,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    process.env.CLOUDFLARE_API_TOKEN,
    ...extraSecrets,
  ];
  for (const secret of envSecrets) {
    const trimmed = secret?.trim();
    if (trimmed && trimmed.length >= 6) {
      out = out.split(trimmed).join('[REDACTED]');
    }
  }
  out = out
    .replace(/\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{20,}\b/g, '[REDACTED_GITHUB_TOKEN]')
    .replace(/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, '[REDACTED_GITHUB_TOKEN]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED_API_KEY]')
    .replace(/\bBearer\s+[A-Za-z0-9._-]{16,}\b/gi, 'Bearer [REDACTED]');
  return out;
}

export function getGithubSandboxStatus(
  ownerOverride?: string,
  repoOverride?: string,
  branchPrefixOverride?: string
): GithubSandboxStatus {
  const tokenConfigured = Boolean(process.env.GITHUB_TOKEN?.trim());
  const geminiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());
  const zaiConfigured = Boolean(process.env.ZAI_API_KEY?.trim());

  const owner = (ownerOverride || process.env.GITHUB_OWNER || '').trim();
  const repo = (repoOverride || process.env.GITHUB_REPO || '').trim();
  const branchPrefix = (branchPrefixOverride || 'assane-sandbox').trim();

  const missing: string[] = [];
  if (!tokenConfigured) missing.push('GITHUB_TOKEN');
  if (!owner) missing.push('GITHUB_OWNER');
  if (!repo) missing.push('GITHUB_REPO');

  const ready = missing.length === 0;
  const message = ready
    ? `Sandbox GitHub Actions prêt pour ${owner}/${repo}.`
    : `Configuration requise : ${missing.join(', ')}.`;

  return {
    tokenConfigured,
    geminiConfigured,
    zaiConfigured,
    owner,
    repo,
    branchPrefix,
    ready,
    message,
  };
}

export function resolveGithubSandboxConfig(input?: {
  owner?: string;
  repo?: string;
  branchPrefix?: string;
  target?: 'auto' | 'web' | 'android';
}): GithubSandboxConfig {
  const token = process.env.GITHUB_TOKEN?.trim() || '';
  if (!token) {
    throw new Error(
      'GITHUB_TOKEN manquant côté serveur. Ajoutez-le dans les variables d’environnement (Settings -> Secrets).'
    );
  }
  const rawOwner = input?.owner?.trim() || process.env.GITHUB_OWNER?.trim() || '';
  const rawRepo = input?.repo?.trim() || process.env.GITHUB_REPO?.trim() || '';
  if (!rawOwner || !rawRepo) {
    throw new Error('GITHUB_OWNER et GITHUB_REPO sont requis pour cibler votre dépôt GitHub.');
  }
  const rawPrefix = (input?.branchPrefix?.trim() || 'assane-sandbox').replace(/\/+$/, '');
  const branchPrefix = validateBranchName(rawPrefix);

  return {
    token,
    owner: validateRepoOwner(rawOwner),
    repo: validateRepoName(rawRepo),
    branchPrefix,
    target: input?.target || 'auto',
  };
}

async function githubFetch(
  config: GithubSandboxConfig,
  apiPath: string,
  init: RequestInit = {}
): Promise<Response> {
  const url = `${GITHUB_API_BASE}${apiPath}`;
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/vnd.github+json');
  headers.set('Authorization', `Bearer ${config.token}`);
  headers.set('X-GitHub-Api-Version', '2022-11-28');
  headers.set('User-Agent', 'ASSANE-AI-Sandbox/1.0');
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  return fetch(url, {
    ...init,
    headers,
    signal: init.signal || AbortSignal.timeout(30000),
  });
}

async function readGithubError(response: Response, config: GithubSandboxConfig): Promise<string> {
  let body = '';
  try {
    const json = (await response.json()) as { message?: string };
    body = json.message || '';
  } catch {
    try {
      body = (await response.text()).slice(0, 300);
    } catch {
      body = '';
    }
  }
  return redactSecrets(
    `GitHub API HTTP ${response.status}${body ? ` : ${body}` : ''}`,
    [config.token]
  );
}

function encodeRefPath(branch: string): string {
  return branch.split('/').map(encodeURIComponent).join('/');
}

export async function loadSandboxWorkflowContent(): Promise<string> {
  try {
    const localPath = path.resolve(process.cwd(), WORKFLOW_REPO_PATH);
    return await fs.readFile(localPath, 'utf-8');
  } catch {
    return FALLBACK_WORKFLOW_YML;
  }
}

export async function verifyGithubRepoAccess(
  config: GithubSandboxConfig
): Promise<GithubRepoInfo> {
  const res = await githubFetch(config, `/repos/${config.owner}/${config.repo}`);
  if (!res.ok) {
    throw new Error(await readGithubError(res, config));
  }
  const data = (await res.json()) as {
    full_name: string;
    default_branch: string;
    private: boolean;
    html_url: string;
    permissions?: { push?: boolean; pull?: boolean; admin?: boolean };
  };
  return {
    ok: true,
    fullName: data.full_name,
    defaultBranch: data.default_branch || 'main',
    isPrivate: Boolean(data.private),
    htmlUrl: data.html_url,
    permissions: {
      push: Boolean(data.permissions?.push),
      pull: Boolean(data.permissions?.pull),
      admin: Boolean(data.permissions?.admin),
    },
  };
}

async function createBlobsBatched(
  config: GithubSandboxConfig,
  files: Array<{ path: string; content: string }>
): Promise<Array<{ path: string; sha: string }>> {
  const results: Array<{ path: string; sha: string }> = [];

  for (let i = 0; i < files.length; i += BLOB_CONCURRENCY) {
    const chunk = files.slice(i, i + BLOB_CONCURRENCY);
    const chunkResults = await Promise.all(
      chunk.map(async (file) => {
        const encoded = Buffer.from(file.content, 'utf-8').toString('base64');
        const res = await githubFetch(
          config,
          `/repos/${config.owner}/${config.repo}/git/blobs`,
          {
            method: 'POST',
            body: JSON.stringify({
              content: encoded,
              encoding: 'base64',
            }),
          }
        );
        if (!res.ok) {
          throw new Error(
            `Échec création blob (${file.path}) — ${await readGithubError(res, config)}`
          );
        }
        const data = (await res.json()) as { sha: string };
        return { path: file.path, sha: data.sha };
      })
    );
    results.push(...chunkResults);
  }

  return results;
}

async function pushFilesViaContentsFallback(
  config: GithubSandboxConfig,
  branch: string,
  files: Array<{ path: string; content: string }>,
  commitMessage: string
): Promise<GithubPushResult> {
  let lastSha = '';
  let lastHtmlUrl = `https://github.com/${config.owner}/${config.repo}/tree/${encodeRefPath(branch)}`;

  for (const file of files) {
    const encodedPath = file.path.split('/').map(encodeURIComponent).join('/');
    const getRes = await githubFetch(
      config,
      `/repos/${config.owner}/${config.repo}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`
    );
    let existingSha: string | undefined;
    if (getRes.ok) {
      const existing = (await getRes.json()) as { sha?: string };
      existingSha = existing.sha;
    }

    const putRes = await githubFetch(
      config,
      `/repos/${config.owner}/${config.repo}/contents/${encodedPath}`,
      {
        method: 'PUT',
        body: JSON.stringify({
          message: commitMessage,
          content: Buffer.from(file.content, 'utf-8').toString('base64'),
          branch,
          ...(existingSha ? { sha: existingSha } : {}),
        }),
      }
    );
    if (!putRes.ok) {
      throw new Error(
        `Échec envoi fichier (${file.path}) — ${await readGithubError(putRes, config)}`
      );
    }
    const data = (await putRes.json()) as {
      commit?: { sha?: string; html_url?: string };
    };
    if (data.commit?.sha) lastSha = data.commit.sha;
    if (data.commit?.html_url) lastHtmlUrl = data.commit.html_url;
  }

  return {
    branch,
    commitSha: lastSha,
    commitUrl: lastHtmlUrl,
    pushedFilesCount: files.length,
    workflowInjected: files.some((f) => f.path === WORKFLOW_REPO_PATH),
    method: 'contents-fallback',
  };
}

export async function pushFilesAtomically(
  config: GithubSandboxConfig,
  rawFiles: SandboxFileEntry[],
  options: {
    branch: string;
    commitMessage: string;
    ensureWorkflow?: boolean;
  }
): Promise<GithubPushResult> {
  const branch = validateBranchName(options.branch);
  const ensureWorkflow = options.ensureWorkflow !== false;

  const deduped = new Map<string, string>();
  for (const file of rawFiles) {
    const safePath = validateFilePath(file.path);
    deduped.set(safePath, file.content ?? '');
  }

  let workflowInjected = false;
  if (ensureWorkflow && !deduped.has(WORKFLOW_REPO_PATH)) {
    const workflowContent = await loadSandboxWorkflowContent();
    deduped.set(WORKFLOW_REPO_PATH, workflowContent);
    workflowInjected = true;
  }

  const normalizedFiles = Array.from(deduped.entries()).map(([filePath, content]) => ({
    path: filePath,
    content,
  }));

  if (normalizedFiles.length === 0) {
    throw new Error('Aucun fichier à envoyer vers GitHub.');
  }

  const repoInfo = await verifyGithubRepoAccess(config);
  const defaultBranch = repoInfo.defaultBranch;

  // Check whether the target sandbox branch already exists
  const targetRefRes = await githubFetch(
    config,
    `/repos/${config.owner}/${config.repo}/git/ref/heads/${encodeRefPath(branch)}`
  );

  let branchExists = false;
  let baseCommitSha: string | null = null;

  if (targetRefRes.ok) {
    branchExists = true;
    const refData = (await targetRefRes.json()) as { object?: { sha?: string } };
    baseCommitSha = refData.object?.sha || null;
  } else if (targetRefRes.status === 404 || targetRefRes.status === 409) {
    const defaultRefRes = await githubFetch(
      config,
      `/repos/${config.owner}/${config.repo}/git/ref/heads/${encodeRefPath(defaultBranch)}`
    );
    if (defaultRefRes.ok) {
      const refData = (await defaultRefRes.json()) as { object?: { sha?: string } };
      baseCommitSha = refData.object?.sha || null;
    } else if (defaultRefRes.status === 404 || defaultRefRes.status === 409) {
      // Completely empty repository — fallback to Contents API
      return pushFilesViaContentsFallback(
        config,
        defaultBranch,
        normalizedFiles,
        options.commitMessage
      );
    } else {
      throw new Error(await readGithubError(defaultRefRes, config));
    }
  } else {
    throw new Error(await readGithubError(targetRefRes, config));
  }

  if (!baseCommitSha) {
    return pushFilesViaContentsFallback(
      config,
      defaultBranch,
      normalizedFiles,
      options.commitMessage
    );
  }

  // Get base tree SHA from base commit
  const commitRes = await githubFetch(
    config,
    `/repos/${config.owner}/${config.repo}/git/commits/${encodeURIComponent(baseCommitSha)}`
  );
  if (!commitRes.ok) {
    throw new Error(await readGithubError(commitRes, config));
  }
  const baseCommitData = (await commitRes.json()) as { tree?: { sha?: string } };
  const baseTreeSha = baseCommitData.tree?.sha;

  // Create blobs for all files in parallel batches
  const blobs = await createBlobsBatched(config, normalizedFiles);

  // Create atomic Git Tree
  const treePayload: {
    base_tree?: string;
    tree: Array<{ path: string; mode: string; type: string; sha: string }>;
  } = {
    ...(baseTreeSha ? { base_tree: baseTreeSha } : {}),
    tree: blobs.map((b) => ({
      path: b.path,
      mode: '100644',
      type: 'blob',
      sha: b.sha,
    })),
  };

  const treeRes = await githubFetch(
    config,
    `/repos/${config.owner}/${config.repo}/git/trees`,
    {
      method: 'POST',
      body: JSON.stringify(treePayload),
    }
  );
  if (!treeRes.ok) {
    throw new Error(await readGithubError(treeRes, config));
  }
  const treeData = (await treeRes.json()) as { sha: string };

  // Create atomic commit
  const newCommitRes = await githubFetch(
    config,
    `/repos/${config.owner}/${config.repo}/git/commits`,
    {
      method: 'POST',
      body: JSON.stringify({
        message: options.commitMessage,
        tree: treeData.sha,
        parents: [baseCommitSha],
      }),
    }
  );
  if (!newCommitRes.ok) {
    throw new Error(await readGithubError(newCommitRes, config));
  }
  const newCommitData = (await newCommitRes.json()) as {
    sha: string;
    html_url?: string;
  };

  // Update existing branch ref or create new branch ref
  if (branchExists) {
    const updateRefRes = await githubFetch(
      config,
      `/repos/${config.owner}/${config.repo}/git/refs/heads/${encodeRefPath(branch)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          sha: newCommitData.sha,
          force: false,
        }),
      }
    );
    if (!updateRefRes.ok) {
      throw new Error(await readGithubError(updateRefRes, config));
    }
  } else {
    const createRefRes = await githubFetch(
      config,
      `/repos/${config.owner}/${config.repo}/git/refs`,
      {
        method: 'POST',
        body: JSON.stringify({
          ref: `refs/heads/${branch}`,
          sha: newCommitData.sha,
        }),
      }
    );
    if (!createRefRes.ok) {
      throw new Error(await readGithubError(createRefRes, config));
    }
  }

  return {
    branch,
    commitSha: newCommitData.sha,
    commitUrl:
      newCommitData.html_url ||
      `https://github.com/${config.owner}/${config.repo}/commit/${newCommitData.sha}`,
    pushedFilesCount: normalizedFiles.length,
    workflowInjected,
    method: 'git-trees',
  };
}

function mapWorkflowRun(raw: Record<string, unknown>): GithubWorkflowRun {
  return {
    id: Number(raw.id),
    name: String(raw.name || 'ASSANE AI Sandbox'),
    status: String(raw.status || 'queued'),
    conclusion: raw.conclusion ? String(raw.conclusion) : null,
    headSha: String(raw.head_sha || ''),
    headBranch: String(raw.head_branch || ''),
    htmlUrl: String(raw.html_url || ''),
    createdAt: String(raw.created_at || ''),
    updatedAt: String(raw.updated_at || ''),
    runNumber: Number(raw.run_number || 0),
  };
}

export async function triggerWorkflowDispatch(
  config: GithubSandboxConfig,
  branch: string,
  target: 'auto' | 'web' | 'android' = 'auto'
): Promise<boolean> {
  const safeBranch = validateBranchName(branch);
  const res = await githubFetch(
    config,
    `/repos/${config.owner}/${config.repo}/actions/workflows/assane-sandbox.yml/dispatches`,
    {
      method: 'POST',
      body: JSON.stringify({
        ref: safeBranch,
        inputs: { target },
      }),
    }
  );
  return res.status === 204 || res.ok;
}

export async function findWorkflowRunForCommit(
  config: GithubSandboxConfig,
  commitSha: string,
  branch: string,
  options?: {
    maxWaitMs?: number;
    pollIntervalMs?: number;
    target?: 'auto' | 'web' | 'android';
    onTick?: (elapsedMs: number) => void;
  }
): Promise<GithubWorkflowRun> {
  const safeBranch = validateBranchName(branch);
  const maxWaitMs = options?.maxWaitMs ?? 60_000;
  const pollIntervalMs = options?.pollIntervalMs ?? 3_500;
  const start = Date.now();
  let dispatchedFallback = false;

  while (Date.now() - start < maxWaitMs) {
    const res = await githubFetch(
      config,
      `/repos/${config.owner}/${config.repo}/actions/runs?branch=${encodeURIComponent(safeBranch)}&per_page=15`
    );
    if (res.ok) {
      const data = (await res.json()) as {
        workflow_runs?: Array<Record<string, unknown>>;
      };
      const runs = data.workflow_runs || [];
      const exact = runs.find(
        (r) => String(r.head_sha || '').toLowerCase() === commitSha.toLowerCase()
      );
      if (exact) {
        return mapWorkflowRun(exact);
      }
    }

    const elapsed = Date.now() - start;
    if (!dispatchedFallback && elapsed > 18_000) {
      dispatchedFallback = true;
      await triggerWorkflowDispatch(config, safeBranch, options?.target || config.target).catch(
        () => false
      );
    }

    options?.onTick?.(elapsed);
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }

  throw new Error(
    `Aucun workflow GitHub Actions détecté pour le commit ${commitSha.slice(0, 7)} sur ${safeBranch}. Vérifiez que Actions est activé sur le dépôt.`
  );
}

export async function pollWorkflowRun(
  config: GithubSandboxConfig,
  runId: number,
  options?: {
    maxWaitMs?: number;
    pollIntervalMs?: number;
    onUpdate?: (run: GithubWorkflowRun, elapsedMs: number) => void;
  }
): Promise<GithubWorkflowRun> {
  const maxWaitMs = options?.maxWaitMs ?? 8 * 60 * 1000;
  const pollIntervalMs = options?.pollIntervalMs ?? 5_000;
  const start = Date.now();

  while (Date.now() - start < maxWaitMs) {
    const res = await githubFetch(
      config,
      `/repos/${config.owner}/${config.repo}/actions/runs/${encodeURIComponent(String(runId))}`
    );
    if (!res.ok) {
      throw new Error(await readGithubError(res, config));
    }
    const run = mapWorkflowRun((await res.json()) as Record<string, unknown>);
    options?.onUpdate?.(run, Date.now() - start);
    if (run.status === 'completed') {
      return run;
    }
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }

  throw new Error(`Délai dépassé en attendant la fin du run GitHub Actions #${runId}.`);
}

const ERROR_LINE_PATTERN =
  /(##\[error\]|\bERROR\b|\bError:|TypeError:|SyntaxError:|ReferenceError:|FAILURE:|FAILED|npm ERR!|Command failed|exited with code [1-9]|Cannot find module|TS\d{4}:|error TS\d+|BUILD FAILED|What went wrong|Exception in thread|No such file or directory)/i;

const FILE_CANDIDATE_PATTERN =
  /\b([a-zA-Z0-9_./-]+\.(?:tsx|ts|jsx|js|mjs|cjs|json|html|css|gradle|kt|java|xml|yml|yaml))\b/g;

export async function extractRunErrorLogs(
  config: GithubSandboxConfig,
  runId: number
): Promise<ExtractedSandboxLogs> {
  const res = await githubFetch(
    config,
    `/repos/${config.owner}/${config.repo}/actions/runs/${encodeURIComponent(String(runId))}/logs`,
    {
      redirect: 'follow',
      signal: AbortSignal.timeout(45000),
    }
  );

  if (!res.ok) {
    throw new Error(
      `Impossible de télécharger les logs du run #${runId} — ${await readGithubError(res, config)}`
    );
  }

  const contentLengthHeader = Number(res.headers.get('content-length') || 0);
  if (contentLengthHeader > MAX_LOG_ZIP_BYTES) {
    throw new Error('Archive de logs GitHub Actions trop volumineuse (> 25 Mo).');
  }

  const arrayBuffer = await res.arrayBuffer();
  if (arrayBuffer.byteLength > MAX_LOG_ZIP_BYTES) {
    throw new Error('Archive de logs GitHub Actions trop volumineuse (> 25 Mo).');
  }

  const zip = await JSZip.loadAsync(arrayBuffer);
  const entryNames = Object.keys(zip.files)
    .filter((name) => !zip.files[name].dir && name.endsWith('.txt'))
    .sort();

  const snippets: string[] = [];
  const fallbackLines: string[] = [];
  const failingFilesSet = new Set<string>();

  for (const name of entryNames) {
    const text = await zip.files[name].async('string');
    const lines = text.split(/\r?\n/);

    // Track contextual error blocks
    const matchedIndices = new Set<number>();
    for (let i = 0; i < lines.length; i += 1) {
      if (ERROR_LINE_PATTERN.test(lines[i])) {
        const start = Math.max(0, i - 2);
        const end = Math.min(lines.length - 1, i + 4);
        for (let j = start; j <= end; j += 1) {
          matchedIndices.add(j);
        }
      }
    }

    if (matchedIndices.size > 0) {
      const sorted = Array.from(matchedIndices).sort((a, b) => a - b);
      const block = sorted.map((idx) => lines[idx]).join('\n');
      snippets.push(`=== ${name} ===\n${block}`);

      let fileMatch: RegExpExecArray | null;
      FILE_CANDIDATE_PATTERN.lastIndex = 0;
      while ((fileMatch = FILE_CANDIDATE_PATTERN.exec(block)) !== null) {
        const candidate = fileMatch[1].replace(/^\.\//, '');
        if (!candidate.includes('node_modules/') && !candidate.startsWith('/')) {
          failingFilesSet.add(candidate);
        }
      }
    } else if (lines.length > 0) {
      const tail = lines.slice(-60).join('\n');
      if (tail.trim()) {
        fallbackLines.push(`=== ${name} (fin) ===\n${tail}`);
      }
    }
  }

  const rawCombined =
    snippets.length > 0 ? snippets.join('\n\n') : fallbackLines.slice(-2).join('\n\n');
  const redacted = redactSecrets(rawCombined || 'Aucun détail stderr trouvé dans les logs.', [
    config.token,
  ]);
  const truncated = redacted.length > MAX_STDERR_CHARS;
  const stderr = truncated ? redacted.slice(-MAX_STDERR_CHARS) : redacted;

  const firstErrorLine =
    stderr
      .split(/\r?\n/)
      .find((line) => ERROR_LINE_PATTERN.test(line))
      ?.trim()
      .slice(0, 220) || 'Échec détecté dans le workflow GitHub Actions.';

  return {
    summary: firstErrorLine,
    stderr,
    failingFiles: Array.from(failingFilesSet).slice(0, 12),
    inspectedEntries: entryNames.slice(0, 20),
    truncated,
  };
}

export async function listRunArtifacts(
  config: GithubSandboxConfig,
  runId: number
): Promise<GithubArtifactInfo[]> {
  const res = await githubFetch(
    config,
    `/repos/${config.owner}/${config.repo}/actions/runs/${encodeURIComponent(String(runId))}/artifacts`
  );
  if (!res.ok) {
    throw new Error(await readGithubError(res, config));
  }
  const data = (await res.json()) as {
    artifacts?: Array<{
      id: number;
      name: string;
      size_in_bytes: number;
      expired: boolean;
      created_at: string;
    }>;
  };
  return (data.artifacts || []).map((a) => ({
    id: a.id,
    name: a.name,
    sizeInBytes: a.size_in_bytes || 0,
    expired: Boolean(a.expired),
    createdAt: a.created_at || '',
    htmlUrl: `https://github.com/${config.owner}/${config.repo}/actions/runs/${runId}`,
    isApk: a.name.toLowerCase().includes('apk') || a.name.toLowerCase().includes('android'),
  }));
}

export async function downloadRunArtifact(
  config: GithubSandboxConfig,
  artifactId: number
): Promise<{ buffer: Buffer; fileName: string; contentType: string }> {
  if (!Number.isInteger(artifactId) || artifactId <= 0) {
    throw new Error('Identifiant d’artefact invalide.');
  }

  const metaRes = await githubFetch(
    config,
    `/repos/${config.owner}/${config.repo}/actions/artifacts/${artifactId}`
  );
  let baseName = `assane-artifact-${artifactId}`;
  if (metaRes.ok) {
    const meta = (await metaRes.json()) as { name?: string; size_in_bytes?: number };
    if (meta.name) {
      baseName = meta.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    }
    if ((meta.size_in_bytes || 0) > MAX_ARTIFACT_BYTES) {
      throw new Error('Artefact trop volumineux (> 150 Mo).');
    }
  }

  const zipRes = await githubFetch(
    config,
    `/repos/${config.owner}/${config.repo}/actions/artifacts/${artifactId}/zip`,
    {
      redirect: 'follow',
      signal: AbortSignal.timeout(90000),
    }
  );
  if (!zipRes.ok) {
    throw new Error(await readGithubError(zipRes, config));
  }

  const ab = await zipRes.arrayBuffer();
  if (ab.byteLength > MAX_ARTIFACT_BYTES) {
    throw new Error('Artefact trop volumineux (> 150 Mo).');
  }

  return {
    buffer: Buffer.from(ab),
    fileName: `${baseName}.zip`,
    contentType: 'application/zip',
  };
}
