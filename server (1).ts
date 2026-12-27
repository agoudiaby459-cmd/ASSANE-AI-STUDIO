import 'dotenv/config';
import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { requireFirebaseAuth, type AuthenticatedRequest } from './server/auth.ts';
import {
  createExistingAiToolProvider,
  generateBrandIdentityWithAi,
  generateFixWithAi,
  getAiEngineStatus,
  runAiOrchestrator,
  runAutonomousAiAgentStream,
  runConversationalChat,
  runRawCodeLoopTurn,
  type PreferredAiEngine,
} from './server/ai.ts';
import {
  getAiProvidersStatus,
  selectProviderForTask,
  taskKindForAgentRole,
  toPreferredEngine,
} from './server/aiProviders.ts';
import {
  auditVisualSnapshotWithGemini,
  executeViaPiston,
  runStudioQaAgentTurn,
} from './server/studioQa.ts';
import { bundleProjectForPreview } from './server/previewBundler.ts';
import { registerRuntimeServices } from './server/runtimeServices.ts';
import {
  getRunnerLogs,
  getRunnerStatus,
  listRunnerBackups,
  runAutonomousAgent,
} from './server/autonomousEngine.ts';
import {
  buildDefaultLogoSvg,
  generateWebAndAndroidBrandFiles,
  type BrandSpec,
} from './server/branding.ts';
import fs from 'fs';
import {
  buildProjectZipBuffer,
  hydratePublishedAppFromSupabase,
  publishWorkspaceWebApp,
  resolveProjectDir,
  resolvePublishedFilePath,
  resolveSafeWorkspaceFile,
  runSafeWorkspaceCommand,
  syncFilesToWorkspace,
  writeWorkspaceFile,
  type AllowedCommand,
} from './server/workspace.ts';
import {
  analyzeProjectWorkspace,
  buildSuspendedMaintenanceHtml,
  checkHostedSiteHealth,
  getWorkspaceResourceUsage,
  isPublishedSiteSuspended,
  probeManagedApiConnection,
  resolvePublicOriginFromRequest,
  setPublishedSiteStatus,
} from './server/hosting.ts';
import {
  getInfraStatusReport,
  probeExternalHttpsUrl,
  testSupabaseConnection,
  verifyCloudflarePagesAccount,
  verifyGithubAccount,
} from './server/infra.ts';
import {
  clearUserIntegrationSecret,
  deleteUserCustomSecret,
  deployProjectToCloudflare,
  exportProjectToGitHub,
  getIntegrationsStatus,
  listUserCustomSecrets,
  resolveUserCustomSecret,
  saveUserCustomSecret,
  saveUserIntegrationSecrets,
  type IntegrationSecretKey,
} from './server/integrationsStore.ts';
import {
  buildSelectiveVectorBrandFiles,
  deleteProjectMediaAsset,
  generateOrEditImagesWithAssaneVision,
  getImageStudioStatus,
  listProjectMediaAssets,
} from './server/imageStudio.ts';
import {
  detectInstalledRuntimes,
  detectProjectStack,
} from './server/multiRuntime.ts';
import {
  AGENT_TOOLS,
  cancelAgentRun,
  dispatchAgentTool,
  getAgentToolsBridgeStatus,
  runOpenAiAgentToolsLoop,
} from './server/agentToolsBridge.ts';
import {
  buildUnbuiltViteFallbackHtml,
  getPreviewServerLogs,
  getPreviewServerStatus,
  isUnbuiltViteHtml,
  proxyLivePreviewRequest,
  rewritePreviewCss,
  rewritePreviewHtml,
  stopPreviewServer,
} from './server/previewServerManager.ts';
import {
  formatSharedContextForAgent,
  runCollaborativeAgents,
  runIndependentReviewChecks,
  type AgentArtifact,
} from './server/collaborativeAgents.ts';
import {
  AssanePlaywrightBrowser,
  getPlaywrightAvailability,
  withAssaneBrowser,
} from './server/playwrightBrowser.ts';
import {
  clearAgentCheckpoint,
  clearAgentMemory,
  clearCollaborativeMissions,
  formatMemoryForPrompt,
  listCollaborativeMissions,
  mergeAgentMemory,
  readAgentCheckpoint,
  readAgentMemory,
  readCollaborativeMission,
  saveCollaborativeMission,
} from './server/agentMemory.ts';
import { analyzeImageWithVision } from './server/vision.ts';

async function startServer(): Promise<void> {
  const app = express();
  const port = Number(process.env.PORT) || 3000;

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4mb' }));

  // Enable crossOriginIsolated so @webcontainer/api works on both preview and published domains
  app.use((req, res, next) => {
    if (!req.path.startsWith('/api/')) {
      res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
      res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
    }
    next();
  });

  // Wildcard custom subdomain routing (https://[nom-du-projet].assane.ai)
  app.use(async (req, res, next) => {
    const rawHost = (req.hostname || req.headers.host || '').toLowerCase().split(':')[0];
    const subMatch = rawHost.match(/^([a-z0-9-]+)\.assane\.ai$/);
    const reserved = new Set(['www', 'api', 'studio', 'app', 'assane', 'admin']);
    if (subMatch && subMatch[1] && !reserved.has(subMatch[1]) && !req.path.startsWith('/api/')) {
      const slug = subMatch[1];
      if (isPublishedSiteSuspended(slug)) {
        res.status(503).type('html').send(buildSuspendedMaintenanceHtml(slug));
        return;
      }
      let filePath = resolvePublishedFilePath(slug, req.path === '/' ? 'index.html' : req.path);
      if (!filePath) {
        const hydrated = await hydratePublishedAppFromSupabase(slug);
        if (hydrated) {
          filePath = resolvePublishedFilePath(slug, req.path === '/' ? 'index.html' : req.path);
        }
      }
      if (filePath) {
        const ext = path.extname(filePath).toLowerCase();
        if (ext === '.html' || ext === '.htm') {
          const rawHtml = fs.readFileSync(filePath, 'utf-8');
          const safeHtml = isUnbuiltViteHtml(rawHtml)
            ? buildUnbuiltViteFallbackHtml(slug)
            : rewritePreviewHtml(rawHtml, '/');
          res
            .status(200)
            .type('text/html; charset=utf-8')
            .setHeader('Cache-Control', 'no-store')
            .setHeader('X-Content-Type-Options', 'nosniff')
            .send(safeHtml);
          return;
        }
        res.sendFile(filePath);
        return;
      }
    }
    next();
  });

  // Public health & capability status (no secrets exposed)
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'assane-ai-backend', timestamp: new Date().toISOString() });
  });

  // Universal 24/7 runtime services for all generated web apps (/api/runtime/*)
  registerRuntimeServices(app);

  app.get('/api/infra/status', async (_req, res) => {
    try {
      const report = await getInfraStatusReport();
      res.json(report);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur lecture infrastructure.',
      });
    }
  });

  app.get('/api/infra/status/me', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const report = await getInfraStatusReport(req.user?.uid);
      res.json(report);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur lecture infrastructure utilisateur.',
      });
    }
  });

  app.get('/api/runtimes/status', requireFirebaseAuth, async (req, res) => {
    try {
      const force = req.query.refresh === '1' || req.query.refresh === 'true';
      const report = await detectInstalledRuntimes(force);
      res.json(report);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur détection des runtimes.',
      });
    }
  });

  app.get('/api/ai/providers/status', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      res.json({
        checkedAt: new Date().toISOString(),
        providers: getAiProvidersStatus(req.user?.uid),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur statut fournisseurs IA.',
      });
    }
  });

  app.post('/api/workspace/detect-stack', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { projectId, files } = req.body || {};
      const safeProjectId = String(projectId || 'default-workspace').replace(/[^a-zA-Z0-9_-]/g, '_');
      const projectRoot = resolveProjectDir(req.user!.uid, safeProjectId);
      if (Array.isArray(files) && files.length > 0) {
        syncFilesToWorkspace(req.user!.uid, safeProjectId, files);
      }
      const stack = await detectProjectStack(projectRoot);
      res.json(stack);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur détection de la stack du projet.',
      });
    }
  });

  // Server-side encrypted GitHub & Cloudflare integration credentials (write-only for raw tokens!)
  app.get('/api/settings/integrations', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    try {
      res.json(getIntegrationsStatus(req.user?.uid));
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur lecture statut intégrations.',
      });
    }
  });

  app.post('/api/settings/integrations', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    try {
      const { GITHUB_TOKEN, CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID } = req.body || {};
      const status = saveUserIntegrationSecrets(req.user!.uid, {
        ...(typeof GITHUB_TOKEN === 'string' ? { GITHUB_TOKEN } : {}),
        ...(typeof CLOUDFLARE_API_TOKEN === 'string' ? { CLOUDFLARE_API_TOKEN } : {}),
        ...(typeof CLOUDFLARE_ACCOUNT_ID === 'string' ? { CLOUDFLARE_ACCOUNT_ID } : {}),
      });
      res.json(status);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Impossible d’enregistrer les clés.',
      });
    }
  });

  app.delete('/api/settings/integrations/:key', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    try {
      const key = String(req.params.key || '') as IntegrationSecretKey;
      const status = clearUserIntegrationSecret(req.user!.uid, key);
      res.json(status);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Impossible de supprimer la clé.',
      });
    }
  });

  // Encrypted User Custom Secrets Vault (write-only for raw values; never leaks plaintext)
  app.get('/api/settings/secrets', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    try {
      res.json({
        secrets: listUserCustomSecrets(req.user!.uid),
        note: 'Les secrets personnalisés sont chiffrés côté serveur (AES-256-GCM). Seuls les indices masqués sont affichés.',
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur lecture coffre de secrets.',
      });
    }
  });

  app.post('/api/settings/secrets', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    try {
      const { key, value, description } = req.body || {};
      const secrets = saveUserCustomSecret(
        req.user!.uid,
        String(key || ''),
        String(value || ''),
        typeof description === 'string' ? description : ''
      );
      res.json({
        ok: true,
        secrets,
        message: 'Secret enregistré et chiffré dans votre coffre ASSANE.',
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Impossible d’enregistrer ce secret.',
      });
    }
  });

  app.delete('/api/settings/secrets/:key', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    try {
      const secrets = deleteUserCustomSecret(req.user!.uid, String(req.params.key || ''));
      res.json({
        ok: true,
        secrets,
        message: 'Secret supprimé du coffre ASSANE.',
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Impossible de supprimer ce secret.',
      });
    }
  });

  // SSRF-guarded server-side connector injecting a user's saved secret without exposing it to client code
  app.post('/api/runtime/secret-proxy', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { url, method = 'GET', secretKey, authMode = 'bearer', headerName, body } = req.body || {};
      if (typeof url !== 'string' || !url.trim()) {
        res.status(400).json({ error: 'URL cible requise.' });
        return;
      }
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        res.status(400).json({ error: 'URL invalide.' });
        return;
      }
      if (parsed.protocol !== 'https:') {
        res.status(400).json({ error: 'Seules les requêtes HTTPS publiques sont autorisées.' });
        return;
      }
      const host = parsed.hostname.toLowerCase();
      if (
        host === 'localhost' ||
        host.endsWith('.local') ||
        host === 'metadata.google.internal' ||
        /^127\.|^10\.|^0\.|^169\.254\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
        host === '::1'
      ) {
        res.status(403).json({ error: 'Accès aux adresses privées ou locales interdit.' });
        return;
      }

      const secretVal = secretKey ? resolveUserCustomSecret(req.user!.uid, String(secretKey)) : '';
      if (secretKey && !secretVal) {
        res.status(404).json({ error: `Secret "${String(secretKey)}" introuvable dans votre coffre ASSANE.` });
        return;
      }

      const outHeaders: Record<string, string> = {
        Accept: 'application/json, text/plain, */*',
      };
      if (secretVal) {
        if (authMode === 'x-api-key') {
          outHeaders['x-api-key'] = secretVal;
        } else if (authMode === 'header' && typeof headerName === 'string' && /^[a-zA-Z0-9-]{2,64}$/.test(headerName)) {
          outHeaders[headerName] = secretVal;
        } else {
          outHeaders.Authorization = `Bearer ${secretVal}`;
        }
      }

      const upperMethod = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(String(method).toUpperCase())
        ? String(method).toUpperCase()
        : 'GET';
      const fetchInit: RequestInit = {
        method: upperMethod,
        headers: outHeaders,
        signal: AbortSignal.timeout(15_000),
      };
      if (body !== undefined && upperMethod !== 'GET') {
        outHeaders['Content-Type'] = 'application/json';
        fetchInit.body = typeof body === 'string' ? body : JSON.stringify(body);
      }

      const upstream = await fetch(parsed.toString(), fetchInit);
      const rawText = await upstream.text();
      // Never echo the secret back even if the remote service reflects it
      const safeText = secretVal ? rawText.split(secretVal).join('[SECRET_MASQUÉ]') : rawText;
      res.status(upstream.status).json({
        ok: upstream.ok,
        status: upstream.status,
        contentType: upstream.headers.get('content-type') || 'text/plain',
        data: safeText.slice(0, 120_000),
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Erreur proxy secret ASSANE.',
      });
    }
  });

  // ASSANE Vision & Image Generation Studio routes
  app.get('/api/media/status', requireFirebaseAuth, (_req: AuthenticatedRequest, res) => {
    res.json(getImageStudioStatus());
  });

  app.get('/api/media/gallery/:projectId', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    try {
      const assets = listProjectMediaAssets(req.user!.uid, String(req.params.projectId || 'default'));
      res.json({ assets });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur lecture galerie médias.',
      });
    }
  });

  app.post('/api/media/generate', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const {
        projectId,
        prompt,
        mode,
        profileId,
        category,
        style,
        aspectRatio,
        resolution,
        variants,
        sourceImageDataUrl,
        confirmPaidGeneration,
        saveToWorkspace,
      } = req.body || {};

      const pid = String(projectId || 'default');
      const result = await generateOrEditImagesWithAssaneVision({
        uid: req.user!.uid,
        projectId: pid,
        prompt: String(prompt || ''),
        mode,
        profileId,
        category,
        style,
        aspectRatio,
        resolution,
        variants: typeof variants === 'number' ? variants : Number(variants || 1),
        sourceImageDataUrl,
        confirmPaidGeneration: Boolean(confirmPaidGeneration),
      });

      if (result.ok && saveToWorkspace !== false && pid !== 'default') {
        try {
          const projectRoot = resolveProjectDir(req.user!.uid, pid);
          for (const asset of result.assets) {
            const b64 = asset.dataUrl.split(',')[1];
            if (!b64) continue;
            const dest = path.resolve(projectRoot, asset.workspacePath);
            if (!dest.startsWith(projectRoot + path.sep)) continue;
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.writeFileSync(dest, Buffer.from(b64, 'base64'));
          }
        } catch {
          // Non-blocking workspace mirror write
        }
      }

      res.status(result.ok ? 200 : result.billingRequired ? 402 : 400).json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        assets: [],
        error: err instanceof Error ? err.message : 'Erreur génération image ASSANE Vision.',
      });
    }
  });

  app.delete('/api/media/:projectId/:assetId', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    try {
      const ok = deleteProjectMediaAsset(
        req.user!.uid,
        String(req.params.projectId || 'default'),
        String(req.params.assetId || '')
      );
      if (!ok) {
        res.status(404).json({ error: 'Ressource introuvable.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Impossible de supprimer cette ressource.',
      });
    }
  });

  // Selective vector identity builder (light/dark variants + only checked files)
  app.post('/api/brand/build-selective', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    try {
      const {
        appName,
        tagline,
        primaryColor,
        secondaryColor,
        backgroundColor,
        iconStyle,
        variant,
        selectedFiles,
        logoSvgOverride,
      } = req.body || {};

      if (typeof appName !== 'string' || !appName.trim()) {
        res.status(400).json({ error: 'Nom d’application requis.' });
        return;
      }

      const built = buildSelectiveVectorBrandFiles({
        appName: appName.trim(),
        tagline: typeof tagline === 'string' ? tagline : '',
        primaryColor: String(primaryColor || '#4F46E5'),
        secondaryColor: String(secondaryColor || '#0EA5E9'),
        backgroundColor: String(backgroundColor || '#0B0F19'),
        iconStyle: ['geometric', 'monogram', 'emblem', 'minimal'].includes(iconStyle)
          ? iconStyle
          : 'geometric',
        variant: variant === 'light' ? 'light' : 'dark',
        selectedFiles: Array.isArray(selectedFiles) ? selectedFiles.map(String) : ['logo.svg', 'favicon.svg'],
        logoSvgOverride: typeof logoSvgOverride === 'string' ? logoSvgOverride : undefined,
      });

      res.json(built);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erreur génération vectorielle.',
      });
    }
  });

  // Verify Firebase session token from client
  app.post('/api/auth/verify', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    res.json({
      verified: true,
      user: req.user,
    });
  });

  // Pure conversational chat (no workspace tool execution)
  app.post('/api/ai/chat', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { message, history, preferredEngine, projectName } = req.body || {};
      if (typeof message !== 'string' || !message.trim()) {
        res.status(400).json({ error: 'Le message est requis.' });
        return;
      }
      const result = await runConversationalChat({
        message: message.trim(),
        history: Array.isArray(history) ? history : [],
        preferredEngine: (preferredEngine as PreferredAiEngine) || 'auto',
        projectName: typeof projectName === 'string' ? projectName : undefined,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur lors de la discussion IA.',
      });
    }
  });

  // Strict code-only proxy turn for the 5-brick client autonomous loop
  app.post('/api/ai/loop-generate', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { systemPrompt, projectFiles, userRequest, preferredEngine, iteration } = req.body || {};
      if (typeof userRequest !== 'string' || !userRequest.trim()) {
        res.status(400).json({ error: 'La demande est requise.' });
        return;
      }
      if (typeof systemPrompt !== 'string' || !systemPrompt.trim()) {
        res.status(400).json({ error: 'Le prompt système strict est requis.' });
        return;
      }
      const normalizedFiles: Record<string, string> = {};
      if (projectFiles && typeof projectFiles === 'object' && !Array.isArray(projectFiles)) {
        for (const [k, v] of Object.entries(projectFiles as Record<string, unknown>)) {
          if (
            typeof k === 'string' &&
            k.trim() &&
            !k.includes('..') &&
            !k.startsWith('/') &&
            typeof v === 'string' &&
            v.length <= 200_000
          ) {
            normalizedFiles[k.trim().replace(/\\/g, '/')] = v;
          }
        }
      }
      const result = await runRawCodeLoopTurn({
        systemPrompt: systemPrompt.trim(),
        projectFiles: normalizedFiles,
        userRequest: userRequest.trim(),
        preferredEngine: (preferredEngine as PreferredAiEngine) || 'auto',
        iteration: typeof iteration === 'number' ? iteration : 1,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur lors du tour de génération autonome.',
      });
    }
  });

  // Expert QA Studio Agent (Function Calling turn via Gemini Interactions API / Z.ai fallback)
  app.post('/api/ai/studio-agent-turn', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { userPrompt, historySteps, toolResults, projectFiles, filePaths, actionHistory, preferredEngine } =
        req.body || {};
      if (typeof userPrompt !== 'string' || !userPrompt.trim()) {
        res.status(400).json({ error: 'La demande utilisateur est requise.' });
        return;
      }
      const normalizedFiles: Record<string, string> = {};
      if (projectFiles && typeof projectFiles === 'object' && !Array.isArray(projectFiles)) {
        for (const [k, v] of Object.entries(projectFiles as Record<string, unknown>)) {
          if (
            typeof k === 'string' &&
            k.trim() &&
            !k.includes('..') &&
            !k.startsWith('/') &&
            typeof v === 'string' &&
            v.length <= 250_000
          ) {
            normalizedFiles[k.trim().replace(/\\/g, '/')] = v;
          }
        }
      }
      const safeFilePaths = Array.isArray(filePaths)
        ? filePaths
            .filter((p): p is string => typeof p === 'string' && p.trim().length > 0 && !p.includes('..') && !p.startsWith('/'))
            .map((p) => p.trim().replace(/\\/g, '/'))
            .slice(0, 500)
        : undefined;
      const safeActionHistory = Array.isArray(actionHistory)
        ? actionHistory
            .filter((line): line is string => typeof line === 'string' && line.trim().length > 0)
            .map((line) => line.trim().slice(0, 260))
            .slice(-40)
        : undefined;
      const safeToolResults = Array.isArray(toolResults)
        ? toolResults
            .filter(
              (tr): tr is { call_id: string; name: string; result: string } =>
                Boolean(tr && typeof tr === 'object' && typeof tr.call_id === 'string' && typeof tr.name === 'string')
            )
            .map((tr) => ({
              call_id: tr.call_id,
              name: tr.name,
              result: typeof tr.result === 'string' ? tr.result.slice(0, 40_000) : JSON.stringify(tr.result).slice(0, 40_000),
            }))
        : [];
      const result = await runStudioQaAgentTurn({
        userPrompt: userPrompt.trim(),
        historySteps: Array.isArray(historySteps) ? historySteps : [],
        toolResults: safeToolResults,
        projectFiles: normalizedFiles,
        filePaths: safeFilePaths,
        actionHistory: safeActionHistory,
        preferredEngine: (preferredEngine as PreferredAiEngine) || 'auto',
      });
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur lors du tour de l’agent QA.';
      const status = /quota|limite de d[ée]bit|429/i.test(msg) ? 429 : 500;
      res.status(status).json({ error: msg });
    }
  });

  // Multimodal visual snapshot QA audit powered by Gemini Interactions API
  app.post('/api/ai/visual-audit', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { imageDataUrl, contextNote } = req.body || {};
      if (typeof imageDataUrl !== 'string' || !imageDataUrl.startsWith('data:image/')) {
        res.status(400).json({ error: 'Une capture image data URL valide est requise.' });
        return;
      }
      const audit = await auditVisualSnapshotWithGemini({
        imageDataUrl,
        contextNote: typeof contextNote === 'string' ? contextNote : undefined,
      });
      res.json(audit);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur lors de l’audit visuel IA.';
      const status = /quota|limite de d[ée]bit|429/i.test(msg) ? 429 : 500;
      res.status(status).json({ error: msg });
    }
  });

  // Multi-language safe proxy to Piston API (C, C++, Java, Go, Rust, PHP, Ruby, Bash, etc.)
  app.post('/api/execute/piston', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { language, code, stdin } = req.body || {};
      if (typeof language !== 'string' || typeof code !== 'string') {
        res.status(400).json({ error: 'Les champs language et code sont requis.' });
        return;
      }
      const result = await executeViaPiston({
        language,
        code,
        stdin: typeof stdin === 'string' ? stdin : undefined,
      });
      res.json(result);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Erreur lors de l’exécution Piston.',
      });
    }
  });

  // Multi-agent AI Orchestrator (ASSANE AI)
  app.post('/api/ai/orchestrate', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const {
        projectName,
        appName,
        packageId,
        prompt,
        agentMode,
        existingFiles,
        existingTables,
        branding,
        preferredEngine,
      } = req.body || {};

      if (typeof prompt !== 'string' || !prompt.trim()) {
        res.status(400).json({ error: 'Le prompt est requis.' });
        return;
      }

      const engineStatus = getAiEngineStatus(preferredEngine as PreferredAiEngine);
      if (engineStatus.activeEngine === 'none') {
        res.status(503).json({
          error: 'Aucun moteur ASSANE AI configuré côté serveur.',
        });
        return;
      }

      const result = await runAiOrchestrator({
        projectName: String(projectName || 'Projet ASSANE'),
        appName: String(appName || projectName || 'MonApp'),
        packageId: String(packageId || 'com.assaneai.app'),
        prompt: prompt.trim(),
        agentMode: String(agentMode || 'orchestrator'),
        preferredEngine: (preferredEngine as PreferredAiEngine) || 'auto',
        existingFiles: Array.isArray(existingFiles) ? existingFiles : [],
        existingTables: Array.isArray(existingTables) ? existingTables : [],
        branding,
      });

      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur lors de la génération IA.',
      });
    }
  });

  // Autonomous Streaming AI Agent (live speech + file generation + command execution + auto-fix/retry)
  app.post('/api/ai/stream', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const {
      projectId,
      projectName,
      appName,
      packageId,
      prompt,
      agentMode,
      existingFiles,
      existingTables,
      branding,
      preferredEngine,
    } = req.body || {};

    if (typeof prompt !== 'string' || !prompt.trim()) {
      res.status(400).json({ error: 'Le prompt est requis.' });
      return;
    }

    const engineStatus = getAiEngineStatus(preferredEngine as PreferredAiEngine);
    if (engineStatus.activeEngine === 'none') {
      res.status(503).json({
        error: 'Aucun moteur ASSANE AI configuré côté serveur.',
      });
      return;
    }

    req.setTimeout(0);
    res.setTimeout(0);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 12000);

    const sendEvent = (payload: unknown) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    try {
      await runAutonomousAiAgentStream(
        {
          uid: req.user!.uid,
          projectId: String(projectId || 'default-workspace').replace(/[^a-zA-Z0-9_-]/g, '_'),
          projectName: String(projectName || 'Mon Espace ASSANE'),
          appName: String(appName || projectName || 'MonApp'),
          packageId: String(packageId || 'com.assaneai.app'),
          prompt: prompt.trim(),
          agentMode: String(agentMode || 'orchestrator'),
          preferredEngine: (preferredEngine as PreferredAiEngine) || 'auto',
          existingFiles: Array.isArray(existingFiles) ? existingFiles : [],
          existingTables: Array.isArray(existingTables) ? existingTables : [],
          branding,
        },
        sendEvent
      );
    } catch (err) {
      sendEvent({
        type: 'error',
        error: err instanceof Error ? err.message : 'Erreur lors de la génération IA.',
      });
    } finally {
      clearInterval(heartbeat);
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  // AI Brand & Icon Studio generator
  app.post('/api/ai/generate-brand', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { appName, description, styleHint, packageId, slug, preferredEngine } = req.body || {};
      if (typeof appName !== 'string' || !appName.trim()) {
        res.status(400).json({ error: 'Le nom de l\'application est requis.' });
        return;
      }

      const generated = await generateBrandIdentityWithAi({
        appName: appName.trim(),
        description: String(description || ''),
        styleHint: String(styleHint || ''),
        preferredEngine: (preferredEngine as PreferredAiEngine) || 'auto',
      });

      const brand: BrandSpec = {
        appName: appName.trim(),
        tagline: generated.tagline,
        primaryColor: generated.primaryColor,
        secondaryColor: generated.secondaryColor,
        backgroundColor: generated.backgroundColor,
        iconStyle: generated.iconStyle,
        logoSvg:
          generated.logoSvg && generated.logoSvg.includes('<svg')
            ? generated.logoSvg
            : buildDefaultLogoSvg(
                appName.trim(),
                generated.primaryColor,
                generated.secondaryColor,
                generated.backgroundColor,
                generated.iconStyle
              ),
        packageId: String(packageId || 'com.assaneai.app'),
        slug: String(slug || 'assane-app'),
      };

      const assets = generateWebAndAndroidBrandFiles(brand);
      res.json({
        ...generated,
        logoSvg: brand.logoSvg,
        files: assets.files,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur génération identité visuelle.',
      });
    }
  });

  // Deterministic Web & Android Brand Assets sync (no AI required when customizing colors/name/style)
  app.post('/api/brand/build-assets', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    try {
      const {
        appName,
        tagline,
        primaryColor,
        secondaryColor,
        backgroundColor,
        iconStyle,
        logoSvg,
        packageId,
        slug,
      } = req.body || {};

      if (typeof appName !== 'string' || !appName.trim()) {
        res.status(400).json({ error: 'Nom d\'application requis.' });
        return;
      }

      const safeStyle = ['geometric', 'monogram', 'emblem', 'minimal'].includes(iconStyle)
        ? iconStyle
        : 'geometric';

      const finalSvg =
        typeof logoSvg === 'string' && logoSvg.includes('<svg')
          ? logoSvg
          : buildDefaultLogoSvg(
              appName.trim(),
              String(primaryColor || '#6366F1'),
              String(secondaryColor || '#3B82F6'),
              String(backgroundColor || '#0B0F19'),
              safeStyle
            );

      const assets = generateWebAndAndroidBrandFiles({
        appName: appName.trim(),
        tagline: String(tagline || ''),
        primaryColor: String(primaryColor || '#6366F1'),
        secondaryColor: String(secondaryColor || '#3B82F6'),
        backgroundColor: String(backgroundColor || '#0B0F19'),
        iconStyle: safeStyle,
        logoSvg: finalSvg,
        packageId: String(packageId || 'com.assaneai.app'),
        slug: String(slug || 'assane-app'),
      });

      res.json({ logoSvg: finalSvg, files: assets.files });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur construction des icônes.',
      });
    }
  });

  // AI Debug / Auto-fix route
  app.post('/api/ai/fix', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { filePath, fileContent, errorOutput, preferredEngine } = req.body || {};
      if (typeof filePath !== 'string' || typeof fileContent !== 'string' || typeof errorOutput !== 'string') {
        res.status(400).json({ error: 'Paramètres de correction incomplets.' });
        return;
      }
      const result = await generateFixWithAi({
        filePath,
        fileContent,
        errorOutput,
        preferredEngine: (preferredEngine as PreferredAiEngine) || 'auto',
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur lors de la correction IA.',
      });
    }
  });

  // Confined Workspace Sync & Execution
  app.post('/api/workspace/sync', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    try {
      const { projectId, files } = req.body || {};
      if (!req.user?.uid || typeof projectId !== 'string' || !Array.isArray(files)) {
        res.status(400).json({ error: 'projectId et files requis.' });
        return;
      }
      const result = syncFilesToWorkspace(req.user.uid, projectId, files);
      res.json({ ok: true, writtenCount: result.writtenCount });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erreur synchronisation workspace.',
      });
    }
  });

  app.post('/api/workspace/exec', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { projectId, command, files } = req.body || {};
      const allowed: AllowedCommand[] = [
        'ls',
        'node-version',
        'npm-version',
        'check-html',
        'check-js',
        'check-android',
        'check-toolchain',
        'run-dom-check',
        'compile-check',
        'npm-install',
        'npm-build',
      ];
      if (!req.user?.uid || typeof projectId !== 'string' || !allowed.includes(command)) {
        res.status(400).json({ error: 'Commande non autorisée ou paramètres invalides.' });
        return;
      }
      if (Array.isArray(files) && files.length > 0) {
        syncFilesToWorkspace(req.user.uid, projectId, files);
      }
      const result = await runSafeWorkspaceCommand(req.user.uid, projectId, command);
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur exécution commande.',
      });
    }
  });

  app.post('/api/workspace/export-zip', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { projectSlug, files } = req.body || {};
      if (!Array.isArray(files) || files.length === 0) {
        res.status(400).json({ error: 'Aucun fichier à exporter.' });
        return;
      }
      const safeSlug = String(projectSlug || 'assane-project').replace(/[^a-zA-Z0-9_-]/g, '-');
      const buffer = await buildProjectZipBuffer(safeSlug, files);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${safeSlug}-web-android.zip"`);
      res.send(buffer);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur export ZIP.',
      });
    }
  });

  // Automatic one-click web publication + live public /app/[slug] route
  app.post('/api/deploy/publish', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { projectId, slug, previousSlug, projectName, files } = req.body || {};
      if (!req.user?.uid || typeof slug !== 'string' || !Array.isArray(files)) {
        res.status(400).json({ error: 'Paramètres de publication invalides.' });
        return;
      }
      if (files.length === 0) {
        res.status(400).json({ error: 'Aucun fichier généré à publier pour le moment.' });
        return;
      }

      if (typeof projectId === 'string' && projectId) {
        syncFilesToWorkspace(req.user.uid, projectId, files);
      }

      const published = await publishWorkspaceWebApp(
        slug,
        String(projectName || 'ASSANE AI App'),
        files,
        typeof previousSlug === 'string' ? previousSlug : undefined
      );

      // Re-activate site runtime status whenever published/redeployed
      setPublishedSiteStatus(published.slug, 'active');

      const origin = resolvePublicOriginFromRequest(req);
      const webUrl = `${origin}/app/${published.slug}`;
      const subdomainUrl = `https://${published.slug}.assane.ai`;
      const health = await checkHostedSiteHealth(published.slug, undefined, port);

      res.json({
        ok: true,
        slug: published.slug,
        fileCount: published.fileCount,
        totalBytes: health.totalBytes,
        httpStatus: health.httpStatus,
        latencyMs: health.latencyMs,
        supabaseSynced: published.supabaseSynced,
        webUrl,
        publicUrl: webUrl,
        subdomainUrl,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur lors de la publication automatique.',
      });
    }
  });

  const servePublishedApp = async (
    slug: string,
    relPath: string,
    res: express.Response,
    basePrefix: string
  ) => {
    if (isPublishedSiteSuspended(slug)) {
      res.status(503).type('html').send(buildSuspendedMaintenanceHtml(slug));
      return;
    }
    let filePath = resolvePublishedFilePath(slug, relPath);
    if (!filePath) {
      const hydrated = await hydratePublishedAppFromSupabase(slug);
      if (hydrated) {
        filePath = resolvePublishedFilePath(slug, relPath);
      }
    }
    if (!filePath) {
      res.status(404).type('text/plain').send('Application publiée introuvable.');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    if (ext === '.html' || ext === '.htm') {
      const rawHtml = fs.readFileSync(filePath, 'utf-8');
      const safeHtml = isUnbuiltViteHtml(rawHtml)
        ? buildUnbuiltViteFallbackHtml(slug)
        : rewritePreviewHtml(rawHtml, basePrefix);
      res
        .status(200)
        .type('text/html; charset=utf-8')
        .setHeader('Cache-Control', 'no-store')
        .setHeader('X-Content-Type-Options', 'nosniff')
        .send(safeHtml);
      return;
    }
    if (ext === '.css' && basePrefix !== '/') {
      const rawCss = fs.readFileSync(filePath, 'utf-8');
      res
        .status(200)
        .type('text/css; charset=utf-8')
        .setHeader('Cache-Control', 'no-store')
        .setHeader('X-Content-Type-Options', 'nosniff')
        .send(rewritePreviewCss(rawCss, basePrefix));
      return;
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(filePath);
  };

  app.get('/app/:slug', async (req, res) => {
    const safeSlug = encodeURIComponent(req.params.slug);
    await servePublishedApp(req.params.slug, 'index.html', res, `/app/${safeSlug}/`);
  });

  app.get('/app/:slug/*', async (req, res) => {
    const safeSlug = encodeURIComponent(req.params.slug);
    const wildcard = (req.params as Record<string, string>)['0'] || 'index.html';
    await servePublishedApp(req.params.slug, wildcard, res, `/app/${safeSlug}/`);
  });

  app.get('/published/:slug', async (req, res) => {
    const safeSlug = encodeURIComponent(req.params.slug);
    await servePublishedApp(req.params.slug, 'index.html', res, `/published/${safeSlug}/`);
  });

  app.get('/published/:slug/*', async (req, res) => {
    const safeSlug = encodeURIComponent(req.params.slug);
    const wildcard = (req.params as Record<string, string>)['0'] || 'index.html';
    await servePublishedApp(req.params.slug, wildcard, res, `/published/${safeSlug}/`);
  });

  // Real provider verification routes (never simulate success!)
  app.post('/api/deploy/probe-url', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { url } = req.body || {};
      if (typeof url !== 'string' || !url.trim()) {
        res.status(400).json({ error: 'URL requise.' });
        return;
      }
      const result = await probeExternalHttpsUrl(url.trim());
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Échec vérification URL.',
      });
    }
  });

  app.post('/api/database/test-supabase', requireFirebaseAuth, async (_req, res) => {
    try {
      const result = await testSupabaseConnection();
      res.status(result.configured ? 200 : 412).json(result);
    } catch (err) {
      res.status(500).json({
        configured: true,
        connected: false,
        message: err instanceof Error ? err.message : 'Erreur test ASSANE Vault DB.',
      });
    }
  });

  app.post('/api/deploy/test-cloudflare', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const result = await verifyCloudflarePagesAccount(req.user?.uid);
      res.status(result.configured ? 200 : 412).json(result);
    } catch (err) {
      res.status(500).json({
        configured: true,
        connected: false,
        message: err instanceof Error ? err.message : 'Erreur test Cloudflare Pages.',
      });
    }
  });

  app.post('/api/deploy/test-github', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const result = await verifyGithubAccount(req.user?.uid);
      res.status(result.configured ? 200 : 412).json(result);
    } catch (err) {
      res.status(500).json({
        configured: true,
        connected: false,
        message: err instanceof Error ? err.message : 'Erreur test GitHub.',
      });
    }
  });

  // Direct GitHub repository export (SSE progress stream)
  app.post('/api/deploy/github', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const { projectId, repoName, description, isPrivate, branch, files } = req.body || {};
    if (!Array.isArray(files) || files.length === 0) {
      res.status(400).json({ ok: false, error: 'Aucun fichier projet à exporter vers GitHub.' });
      return;
    }

    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    const writeStep = (payload: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`${JSON.stringify(payload)}\n`);
      }
    };

    try {
      if (typeof projectId === 'string' && projectId.trim()) {
        const safeProjectId = projectId.replace(/[^a-zA-Z0-9_-]/g, '_');
        syncFilesToWorkspace(req.user!.uid, safeProjectId, files);
      }
      const result = await exportProjectToGitHub({
        uid: req.user!.uid,
        repoName: typeof repoName === 'string' && repoName.trim() ? repoName : 'assane-project',
        description: typeof description === 'string' ? description : undefined,
        isPrivate: Boolean(isPrivate),
        branch: typeof branch === 'string' && branch.trim() ? branch : 'main',
        files,
        onProgress: (step, detail) => writeStep({ type: 'progress', step, detail }),
      });
      writeStep({ type: 'result', ...result });
    } catch (err) {
      writeStep({
        type: 'result',
        ok: false,
        filesUploaded: 0,
        message: 'Erreur export GitHub.',
        error: err instanceof Error ? err.message : 'Erreur export GitHub.',
      });
    } finally {
      if (!res.writableEnded) res.end();
    }
  });

  // Fast in-memory React/TSX/Vite preview bundler for instant bridge-enabled QA preview
  app.post('/api/preview/bundle', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { files } = req.body || {};
      const fileMap: Record<string, string> = {};
      if (Array.isArray(files)) {
        for (const entry of files) {
          if (entry && typeof entry.path === 'string' && typeof entry.content === 'string') {
            fileMap[entry.path] = entry.content;
          }
        }
      } else if (files && typeof files === 'object') {
        for (const [k, v] of Object.entries(files)) {
          if (typeof v === 'string') fileMap[k] = v;
        }
      }
      if (Object.keys(fileMap).length === 0) {
        res.status(400).json({ ok: false, error: 'Aucun fichier projet à compiler.' });
        return;
      }
      const bundled = await bundleProjectForPreview(fileMap);
      res.json(bundled);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Erreur de compilation de l’aperçu.',
        errors: [err instanceof Error ? err.message : 'Erreur de compilation de l’aperçu.'],
      });
    }
  });

  // Direct Cloudflare Pages deployment (build + dist/ validation + direct upload with NDJSON progress)
  app.post('/api/deploy/cloudflare', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const { projectId, projectName, slug, files, siteMeta } = req.body || {};
    if (!Array.isArray(files) || files.length === 0) {
      res.status(400).json({ ok: false, error: 'Aucun fichier projet à déployer sur Cloudflare Pages.' });
      return;
    }

    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    const writeStep = (payload: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`${JSON.stringify(payload)}\n`);
      }
    };

    try {
      const safeProjectId = String(projectId || 'default-workspace').replace(/[^a-zA-Z0-9_-]/g, '_');
      const projectRoot = resolveProjectDir(req.user!.uid, safeProjectId);

      // Clean stale source/build artifacts while keeping cached node_modules/ for speed
      for (const staleEntry of ['dist', 'preview', 'src', 'public', 'index.html']) {
        const target = path.join(projectRoot, staleEntry);
        if (fs.existsSync(target)) {
          fs.rmSync(target, { recursive: true, force: true });
        }
      }
      syncFilesToWorkspace(req.user!.uid, safeProjectId, files);

      const cleanSiteMeta =
        siteMeta && typeof siteMeta === 'object'
          ? {
              title: typeof siteMeta.title === 'string' ? siteMeta.title.slice(0, 140) : undefined,
              description:
                typeof siteMeta.description === 'string'
                  ? siteMeta.description.slice(0, 320)
                  : undefined,
              faviconDataUrl:
                typeof siteMeta.faviconDataUrl === 'string'
                  ? siteMeta.faviconDataUrl
                  : undefined,
            }
          : undefined;

      const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
      const host = String(req.headers['x-forwarded-host'] || req.get('host') || '').split(',')[0].trim();
      const runtimeBaseUrl =
        process.env.APP_URL?.trim() ||
        (host ? `${proto}://${host}` : '');

      const result = await deployProjectToCloudflare({
        uid: req.user!.uid,
        projectRoot,
        projectName:
          typeof slug === 'string' && slug.trim()
            ? slug
            : typeof projectName === 'string' && projectName.trim()
              ? projectName
              : safeProjectId,
        runtimeProjectId: safeProjectId,
        runtimeBaseUrl,
        siteMeta: cleanSiteMeta,
        onProgress: (step, detail) => writeStep({ type: 'progress', step, detail }),
      });
      writeStep({ type: 'result', ...result });
    } catch (err) {
      writeStep({
        type: 'result',
        ok: false,
        filesDeployed: 0,
        buildRan: false,
        message: 'Erreur déploiement Cloudflare Pages.',
        error: err instanceof Error ? err.message : 'Erreur déploiement Cloudflare Pages.',
      });
    } finally {
      if (!res.writableEnded) res.end();
    }
  });

  // ASSANE AI HOSTING runtime management & monitoring
  app.post('/api/hosting/status', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    try {
      const { slug, status, reason } = req.body || {};
      if (typeof slug !== 'string' || !slug.trim()) {
        res.status(400).json({ error: 'Slug du site requis.' });
        return;
      }
      if (status !== 'active' && status !== 'suspended') {
        res.status(400).json({ error: 'Statut invalide (active ou suspended attendu).' });
        return;
      }
      const entry = setPublishedSiteStatus(slug, status, typeof reason === 'string' ? reason : undefined);
      res.json({ ok: true, slug, ...entry });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur changement de statut hosting.',
      });
    }
  });

  app.post('/api/hosting/health', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { slug, externalUrl } = req.body || {};
      if (typeof slug !== 'string' || !slug.trim()) {
        res.status(400).json({ error: 'Slug requis pour le contrôle de santé.' });
        return;
      }
      const result = await checkHostedSiteHealth(
        slug,
        typeof externalUrl === 'string' ? externalUrl : undefined,
        port
      );
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur contrôle de santé.',
      });
    }
  });

  app.get('/api/hosting/resources', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    try {
      const usage = getWorkspaceResourceUsage(req.user!.uid);
      res.json(usage);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur lecture des ressources.',
      });
    }
  });

  // Autonomous Development Agent real tool execution endpoint
  app.post('/api/agent/tool', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const {
        tool,
        projectId,
        projectName,
        slug,
        files,
        filePath,
        content,
      } = req.body || {};

      if (!req.user?.uid || typeof projectId !== 'string' || !projectId.trim()) {
        res.status(400).json({ error: 'projectId requis.' });
        return;
      }

      const safeFiles = Array.isArray(files) ? files : [];

      if (tool === 'analyze') {
        const report = analyzeProjectWorkspace(req.user.uid, projectId, safeFiles);
        res.json({ ok: true, tool, report });
        return;
      }

      if (tool === 'read-file') {
        if (typeof filePath !== 'string' || !filePath.trim()) {
          res.status(400).json({ error: 'filePath requis.' });
          return;
        }
        if (safeFiles.length > 0) {
          syncFilesToWorkspace(req.user.uid, projectId, safeFiles);
        }
        const projectDir = resolveProjectDir(req.user.uid, projectId);
        const resolved = resolveSafeWorkspaceFile(projectDir, filePath);
        if (!fs.existsSync(resolved)) {
          res.status(404).json({ error: `Fichier introuvable: ${filePath}` });
          return;
        }
        const fileContent = fs.readFileSync(resolved, 'utf-8');
        res.json({ ok: true, tool, filePath, content: fileContent, bytes: Buffer.byteLength(fileContent, 'utf-8') });
        return;
      }

      if (tool === 'write-file') {
        if (typeof filePath !== 'string' || typeof content !== 'string') {
          res.status(400).json({ error: 'filePath et content requis.' });
          return;
        }
        const written = writeWorkspaceFile(req.user.uid, projectId, filePath, content);
        res.json({ ok: true, tool, ...written });
        return;
      }

      if (tool === 'install-deps') {
        if (safeFiles.length > 0) syncFilesToWorkspace(req.user.uid, projectId, safeFiles);
        const execResult = await runSafeWorkspaceCommand(req.user.uid, projectId, 'npm-install');
        res.json({ ok: execResult.exitCode === 0, tool, ...execResult });
        return;
      }

      if (tool === 'test') {
        if (safeFiles.length > 0) syncFilesToWorkspace(req.user.uid, projectId, safeFiles);
        const execResult = await runSafeWorkspaceCommand(req.user.uid, projectId, 'run-dom-check');
        res.json({ ok: execResult.exitCode === 0, tool, ...execResult });
        return;
      }

      if (tool === 'build') {
        if (safeFiles.length > 0) syncFilesToWorkspace(req.user.uid, projectId, safeFiles);
        const execResult = await runSafeWorkspaceCommand(req.user.uid, projectId, 'npm-build');
        res.json({ ok: execResult.exitCode === 0, tool, ...execResult });
        return;
      }

      if (tool === 'deploy') {
        if (typeof slug !== 'string' || !slug.trim() || safeFiles.length === 0) {
          res.status(400).json({ error: 'slug et fichiers requis pour déployer.' });
          return;
        }
        syncFilesToWorkspace(req.user.uid, projectId, safeFiles);
        const published = await publishWorkspaceWebApp(slug, String(projectName || 'ASSANE AI App'), safeFiles);
        setPublishedSiteStatus(published.slug, 'active');
        const origin = resolvePublicOriginFromRequest(req);
        const webUrl = `${origin}/app/${published.slug}`;
        const health = await checkHostedSiteHealth(published.slug, undefined, port);
        res.json({
          ok: health.online,
          tool,
          slug: published.slug,
          webUrl,
          fileCount: published.fileCount,
          totalBytes: health.totalBytes,
          httpStatus: health.httpStatus,
          latencyMs: health.latencyMs,
          supabaseSynced: published.supabaseSynced,
          message: health.message,
        });
        return;
      }

      if (tool === 'verify') {
        if (typeof slug !== 'string' || !slug.trim()) {
          res.status(400).json({ error: 'slug requis pour vérifier.' });
          return;
        }
        const health = await checkHostedSiteHealth(slug, undefined, port);
        res.json({ ok: health.online, tool, health });
        return;
      }

      res.status(400).json({ error: `Outil autonome inconnu: ${String(tool)}` });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur exécution outil autonome.',
      });
    }
  });

  // Centralized API manager SSRF-safe connection probe (reads secret solely from process.env)
  app.post('/api/apis/test', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { baseUrl, envVarName, authHeaderType } = req.body || {};
      if (typeof baseUrl !== 'string' || !baseUrl.trim()) {
        res.status(400).json({ error: 'URL de base requise.' });
        return;
      }
      const safeAuth =
        authHeaderType === 'bearer' || authHeaderType === 'api-key' ? authHeaderType : 'none';
      const result = await probeManagedApiConnection({
        baseUrl: baseUrl.trim(),
        envVarName: typeof envVarName === 'string' ? envVarName.trim() : '',
        authHeaderType: safeAuth,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Échec test API externe.',
      });
    }
  });

  // Isolated Runner & Autonomous Execution Engine endpoints
  app.get('/api/runner/status', requireFirebaseAuth, (_req, res) => {
    res.json(getRunnerStatus());
  });

  app.get('/api/agent/autonomous/logs/:projectId', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const logs = await getRunnerLogs(req.user!.uid, req.params.projectId, 80);
      res.json({ logs });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erreur lecture journaux Runner.',
      });
    }
  });

  app.get('/api/agent/autonomous/backups/:projectId', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const backups = await listRunnerBackups(req.user!.uid, req.params.projectId);
      res.json({ backups });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erreur lecture sauvegardes Runner.',
      });
    }
  });

  app.post('/api/agent/autonomous/stream', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const {
      projectId,
      projectSlug,
      deployedUrl,
      userRequest,
      preferredEngine,
      files,
    } = req.body || {};

    if (!req.user?.uid || typeof projectId !== 'string' || !projectId.trim()) {
      res.status(400).json({ error: 'projectId requis.' });
      return;
    }
    if (typeof userRequest !== 'string' || !userRequest.trim()) {
      res.status(400).json({ error: 'Objectif (userRequest) requis.' });
      return;
    }

    const engineStatus = getAiEngineStatus(preferredEngine as PreferredAiEngine);
    if (engineStatus.activeEngine === 'none') {
      res.status(503).json({
        error: 'Aucun moteur ASSANE AI configuré côté serveur.',
      });
      return;
    }

    req.setTimeout(0);
    res.setTimeout(0);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 12000);

    const sendEvent = (payload: unknown) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    try {
      const safeProjectId = projectId.replace(/[^a-zA-Z0-9_-]/g, '_');
      const projectRoot = resolveProjectDir(req.user.uid, safeProjectId);
      if (Array.isArray(files) && files.length > 0) {
        syncFilesToWorkspace(req.user.uid, safeProjectId, files);
      }

      const provider = createExistingAiToolProvider(
        (preferredEngine as PreferredAiEngine) || 'auto'
      );

      await runAutonomousAgent({
        provider,
        uid: req.user.uid,
        projectId: safeProjectId,
        projectRoot,
        projectSlug: typeof projectSlug === 'string' ? projectSlug : undefined,
        deployedUrl: typeof deployedUrl === 'string' ? deployedUrl : undefined,
        userRequest: userRequest.trim(),
        localPort: port,
        onEvent: sendEvent,
      });
    } catch (err) {
      sendEvent({
        type: 'error',
        error: err instanceof Error ? err.message : 'Erreur exécution autonome.',
      });
    } finally {
      clearInterval(heartbeat);
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  // Backend Autonomous Agent Engine (anti-loop, cancellation, diffs, technical logs, final report)
  app.get('/api/agent-tools/status', requireFirebaseAuth, async (_req, res) => {
    try {
      const status = await getAgentToolsBridgeStatus();
      res.json({
        ...status,
        schemas: AGENT_TOOLS.map((t) => t.function.name),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur lecture statut agent.',
      });
    }
  });

  app.post('/api/agent-tools/cancel', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    if (!req.user?.uid) {
      res.status(401).json({ error: 'Authentification requise.' });
      return;
    }
    const { runId } = req.body || {};
    if (typeof runId !== 'string' || !runId.trim()) {
      res.status(400).json({ error: 'runId requis.' });
      return;
    }
    const cancelled = cancelAgentRun(runId.trim());
    res.json({ ok: cancelled, runId: runId.trim() });
  });

  // Live Preview HTTP Proxy (zero SSRF: serverId resolves solely via in-memory server-generated Map key)
  const handleLivePreview = async (req: express.Request, res: express.Response, relPath: string) => {
    const serverId = String(req.params.serverId || '');
    if (!/^srv_[a-f0-9]{16}$/.test(serverId)) {
      res.status(404).type('text/plain').send('Aperçu en direct introuvable.');
      return;
    }
    const qIdx = (req.originalUrl || '').indexOf('?');
    const queryString = qIdx >= 0 ? req.originalUrl.slice(qIdx) : '';
    const proxied = await proxyLivePreviewRequest(serverId, relPath, queryString);
    if (!proxied) {
      res.status(404).type('text/plain').send('Serveur d’aperçu arrêté ou expiré.');
      return;
    }
    res
      .status(proxied.status)
      .setHeader('Content-Type', proxied.contentType)
      .setHeader('Cache-Control', 'no-store')
      .setHeader('X-Content-Type-Options', 'nosniff')
      .send(proxied.body);
  };

  app.get('/api/live-preview/:serverId', async (req, res) => {
    await handleLivePreview(req, res, 'index.html');
  });

  app.get('/api/live-preview/:serverId/*', async (req, res) => {
    const wildcard = (req.params as Record<string, string>)['0'] || 'index.html';
    await handleLivePreview(req, res, wildcard);
  });

  app.get('/api/agent-tools/preview/:projectId', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    if (!req.user?.uid) {
      res.status(401).json({ error: 'Authentification requise.' });
      return;
    }
    const safeProjectId = String(req.params.projectId || 'default-workspace').replace(
      /[^a-zA-Z0-9_-]/g,
      '_'
    );
    const status = getPreviewServerStatus(req.user.uid, safeProjectId);
    const logs = getPreviewServerLogs(req.user.uid, safeProjectId, 80);
    res.json({ status, logs });
  });

  app.post('/api/agent-tools/preview/:projectId/stop', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    if (!req.user?.uid) {
      res.status(401).json({ error: 'Authentification requise.' });
      return;
    }
    const safeProjectId = String(req.params.projectId || 'default-workspace').replace(
      /[^a-zA-Z0-9_-]/g,
      '_'
    );
    const result = await stopPreviewServer(req.user.uid, safeProjectId);
    res.json(result);
  });

  app.get('/api/agent-tools/memory/:projectId', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      if (!req.user?.uid) {
        res.status(401).json({ error: 'Authentification requise.' });
        return;
      }
      const safeProjectId = String(req.params.projectId || 'default-workspace').replace(
        /[^a-zA-Z0-9_-]/g,
        '_'
      );
      const [memory, checkpoint] = await Promise.all([
        readAgentMemory(req.user.uid, safeProjectId),
        readAgentCheckpoint(req.user.uid, safeProjectId),
      ]);
      res.json({ memory, checkpoint });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur lecture mémoire de l’agent.',
      });
    }
  });

  app.delete('/api/agent-tools/checkpoint/:projectId', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      if (!req.user?.uid) {
        res.status(401).json({ error: 'Authentification requise.' });
        return;
      }
      const safeProjectId = String(req.params.projectId || 'default-workspace').replace(
        /[^a-zA-Z0-9_-]/g,
        '_'
      );
      await clearAgentCheckpoint(req.user.uid, safeProjectId);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur suppression du point de reprise.',
      });
    }
  });

  // Full isolated workspace & synced memory wipe for "Effacer" / "Nouveau Projet"
  app.delete('/api/workspace/reset/:projectId', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      if (!req.user?.uid) {
        res.status(401).json({ error: 'Authentification requise.' });
        return;
      }
      const safeProjectId = String(req.params.projectId || 'default-workspace').replace(
        /[^a-zA-Z0-9_-]/g,
        '_'
      );
      stopPreviewServer(req.user.uid, safeProjectId);
      await Promise.all([
        clearAgentCheckpoint(req.user.uid, safeProjectId),
        clearAgentMemory(req.user.uid, safeProjectId),
        clearCollaborativeMissions(req.user.uid, safeProjectId),
      ]);
      const projectDir = resolveProjectDir(req.user.uid, safeProjectId);
      if (fs.existsSync(projectDir)) {
        for (const entry of fs.readdirSync(projectDir)) {
          fs.rmSync(path.join(projectDir, entry), { recursive: true, force: true });
        }
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur réinitialisation du workspace.',
      });
    }
  });

  app.post('/api/agent-tools/stream', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const {
      runId,
      projectId,
      projectName,
      projectSlug,
      prompt,
      preferredEngine,
      files,
      deployConfirmed,
      resumeFromCheckpoint,
    } = req.body || {};
    if (!req.user?.uid) {
      res.status(401).json({ error: 'Authentification requise.' });
      return;
    }
    if (typeof prompt !== 'string' || !prompt.trim()) {
      res.status(400).json({ error: 'Le prompt est requis.' });
      return;
    }

    req.setTimeout(0);
    res.setTimeout(0);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 12000);

    const reqAbort = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) {
        reqAbort.abort();
      }
    });

    const sendEvent = (payload: unknown) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    try {
      const safeProjectId = String(projectId || 'default-workspace').replace(
        /[^a-zA-Z0-9_-]/g,
        '_'
      );
      const projectRoot = resolveProjectDir(req.user.uid, safeProjectId);
      if (Array.isArray(files) && files.length > 0) {
        syncFilesToWorkspace(req.user.uid, safeProjectId, files);
      }

      await runOpenAiAgentToolsLoop(
        {
          runId: typeof runId === 'string' && runId.trim() ? runId.trim() : undefined,
          userPrompt: prompt.trim(),
          preferredEngine: (preferredEngine as PreferredAiEngine) || 'auto',
          resumeFromCheckpoint: resumeFromCheckpoint === true,
          context: {
            uid: req.user.uid,
            projectId: safeProjectId,
            projectName: typeof projectName === 'string' ? projectName : safeProjectId,
            projectSlug: typeof projectSlug === 'string' && projectSlug.trim() ? projectSlug.trim() : undefined,
            projectRoot,
            publicOrigin: resolvePublicOriginFromRequest(req),
            localPort: port,
            deployConfirmed: deployConfirmed === true,
            signal: reqAbort.signal,
          },
        },
        sendEvent
      );
    } catch (err) {
      sendEvent({
        type: 'error',
        error: err instanceof Error ? err.message : 'Erreur agent autonome.',
        timestamp: new Date().toISOString(),
      });
    } finally {
      clearInterval(heartbeat);
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  // Images envoyées par l'utilisateur : enregistrées dans uploads/ du projet + analysées par la vision
  app.post('/api/agent-tools/upload-image', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    if (!req.user?.uid) {
      res.status(401).json({ error: 'Authentification requise.' });
      return;
    }
    const { projectId, fileName, dataUrl, question } = req.body || {};
    const match = typeof dataUrl === 'string' ? /^data:(image\/(png|jpeg|jpg|webp|gif));base64,(.+)$/.exec(dataUrl) : null;
    if (!match) {
      res.status(400).json({ error: 'Image invalide (formats acceptés : PNG, JPEG, WEBP, GIF).' });
      return;
    }
    try {
      const safeProjectId = String(projectId || 'default-workspace').replace(/[^a-zA-Z0-9_-]/g, '_');
      const projectRoot = resolveProjectDir(req.user.uid, safeProjectId);
      const buffer = Buffer.from(match[3], 'base64');
      if (buffer.length > 6 * 1024 * 1024) {
        res.status(413).json({ error: 'Image trop lourde (max 6 Mo).' });
        return;
      }
      const ext = match[2] === 'jpeg' || match[2] === 'jpg' ? 'jpg' : match[2];
      const baseName = String(fileName || 'image')
        .replace(/\.[a-z0-9]+$/i, '')
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 40) || 'image';
      const relPath = `uploads/${Date.now()}_${baseName}.${ext}`;
      const uploadDir = path.join(projectRoot, 'uploads');
      fs.mkdirSync(uploadDir, { recursive: true });
      fs.writeFileSync(path.join(projectRoot, relPath), buffer);
      const vision = await analyzeImageWithVision({
        buffer,
        mimeType: match[1] === 'image/jpg' ? 'image/jpeg' : match[1],
        question: typeof question === 'string' && question.trim() ? question : undefined,
      });
      res.json({
        ok: true,
        path: relPath,
        bytes: buffer.length,
        description: vision.ok ? vision.description : '',
        visionEngine: vision.engine,
        visionError: vision.ok ? undefined : vision.error,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erreur enregistrement image.' });
    }
  });

  // List persistent collaborative missions for a project (enables resume-after-failure across reloads)
  app.get('/api/agent-tools/missions/:projectId', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      if (!req.user?.uid) { res.status(401).json({ error: 'Authentification requise.' }); return; }
      const safeProjectId = String(req.params.projectId || 'default-workspace').replace(/[^a-zA-Z0-9_-]/g, '_');
      const missions = await listCollaborativeMissions(req.user.uid, safeProjectId, 15);
      res.json({ missions });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur lecture des missions collaboratives.',
      });
    }
  });

  // Collaborative agent team: polyglot stack-aware planning, shared context, auto-repair, Playwright & resume.
  app.post('/api/agent-tools/collaborative-stream', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const { projectId, projectName, projectSlug, prompt, preferredEngine, files, resumeMissionId } = req.body || {};
    if (!req.user?.uid) { res.status(401).json({ error: 'Authentification requise.' }); return; }
    if (typeof prompt !== 'string' || !prompt.trim()) { res.status(400).json({ error: 'Le prompt est requis.' }); return; }
    req.setTimeout(0); res.setTimeout(0);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive'); res.setHeader('X-Accel-Buffering', 'no'); res.flushHeaders?.();
    const heartbeat = setInterval(() => { if (!res.writableEnded) res.write(': keepalive\n\n'); }, 12000);
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    const sendEvent = (payload: unknown) => { if (!res.writableEnded) res.write(`data: ${JSON.stringify(payload)}\n\n`); };
    try {
      const safeProjectId = String(projectId || 'default-workspace').replace(/[^a-zA-Z0-9_-]/g, '_');
      const projectRoot = resolveProjectDir(req.user.uid, safeProjectId);
      if (Array.isArray(files) && files.length) syncFilesToWorkspace(req.user.uid, safeProjectId, files);

      // Analyze real repository stack, available runtimes, Playwright & project memory before planning
      const [stack, runtimes, pwAvail, projectMemory] = await Promise.all([
        detectProjectStack(projectRoot),
        detectInstalledRuntimes(),
        getPlaywrightAvailability(),
        readAgentMemory(req.user.uid, safeProjectId),
      ]);

      const hasHtmlFile = fs.existsSync(path.join(projectRoot, 'index.html'));
      const asksForWebUi = /\b(site|page web|interface|frontend|react|vite|next|vue|svelte|html|css|dashboard|landing|app web)\b/i.test(prompt);
      const hasWebFramework = stack.frameworks.some((f) => /react|vite|next|vue|svelte|astro|angular|nuxt/i.test(f));
      const hasWebUi = hasHtmlFile || hasWebFramework || asksForWebUi;
      const testScripts = [stack.recommendedTestCmd, stack.recommendedLintCmd, stack.recommendedBuildCmd].filter(
        (s): s is string => Boolean(s)
      );

      // Load prior mission if resuming after failure/cancellation
      let resumeFrom:
        | { missionId: string; completedTaskIds: string[]; artifacts: AgentArtifact[] }
        | undefined;
      if (typeof resumeMissionId === 'string' && resumeMissionId.trim()) {
        const prev = await readCollaborativeMission(req.user.uid, safeProjectId, resumeMissionId.trim());
        if (prev) {
          resumeFrom = {
            missionId: prev.missionId,
            completedTaskIds: prev.tasks.filter((t) => t.status === 'completed').map((t) => t.id),
            artifacts: prev.artifacts as AgentArtifact[],
          };
        }
      }

      const missionId = `team_${Date.now().toString(36)}`;
      const createdAt = new Date().toISOString();
      let plannedTasks: Array<{
        id: string;
        role: string;
        title: string;
        objective: string;
        dependsOn: string[];
        readOnly: boolean;
      }> = [];

      const report = await runCollaborativeAgents({
        missionId,
        userRequest: prompt.trim(),
        projectRoot,
        signal: controller.signal,
        autoRepair: true,
        maxRepairAttempts: 2,
        resumeFrom,
        planProfile: {
          languages: stack.languages,
          frameworks: stack.frameworks,
          hasWebUi,
          playwrightAvailable: pwAvail.available,
          testScripts,
          installedRuntimes: runtimes.availableList,
          missingRuntimes: runtimes.missingList,
          memorySummary: formatMemoryForPrompt(projectMemory),
        },
        onEvent: (evt) => {
          if (evt.type === 'plan' && Array.isArray(evt.tasks)) {
            plannedTasks = evt.tasks;
          }
          sendEvent(evt);
        },
        onStateChange: async (snap) => {
          await saveCollaborativeMission(req.user!.uid, safeProjectId, {
            missionId,
            projectId: safeProjectId,
            userRequest: prompt.trim(),
            status: 'running',
            detectedStack: [...stack.languages, ...stack.frameworks],
            installedRuntimes: runtimes.availableList,
            missingRuntimes: runtimes.missingList,
            playwrightAvailable: pwAvail.available,
            tasks: plannedTasks.map((t) => ({
              ...t,
              status: snap.statuses[t.id] || 'pending',
              summary: snap.summaries[t.id],
              error: snap.errors[t.id],
              attempts: snap.attempts[t.id] || 0,
              durationMs: snap.durations[t.id],
            })),
            artifacts: snap.artifacts,
            failedTasks: Object.entries(snap.statuses).filter(([, s]) => s === 'failed').map(([id]) => id),
            blockedTasks: Object.entries(snap.statuses).filter(([, s]) => s === 'blocked').map(([id]) => id),
            repairAttempts: snap.repairAttempts,
            resumedFrom: resumeFrom?.missionId,
            summary: `Mission en cours (${Object.values(snap.statuses).filter((s) => s === 'completed').length}/${plannedTasks.length} terminées).`,
            createdAt,
            updatedAt: new Date().toISOString(),
          }).catch(() => {});
        },
        executeAgent: async (agentInput) => {
          const sharedBlock = agentInput.sharedContext
            ? formatSharedContextForAgent(agentInput.sharedContext)
            : JSON.stringify(agentInput.context).slice(0, 12000);
          const taskKind = taskKindForAgentRole(agentInput.role);
          const routing = selectProviderForTask(
            taskKind,
            (preferredEngine as PreferredAiEngine) || 'auto',
            req.user!.uid
          );
          sendEvent({
            type: 'specialist_event',
            role: agentInput.role,
            taskId: agentInput.taskId,
            event: {
              type: 'activity',
              label: `Routage IA (${taskKind}) : ${routing.primaryProvider}${routing.fallbackChain.length ? ` (secours : ${routing.fallbackChain.join(', ')})` : ''}`,
            },
          });
          const result = await runOpenAiAgentToolsLoop({
            runId: `${agentInput.missionId}_${agentInput.taskId || agentInput.role}_a${agentInput.attempt || 1}`,
            userPrompt: `${agentInput.systemBrief}\n\nMISSION GLOBALE:\n${agentInput.userRequest}\n\nTÂCHE SPÉCIALISÉE (${agentInput.taskId || agentInput.role}):\n${agentInput.objective}\n\n${sharedBlock}\n\nTravaille uniquement sur cette tâche. Utilise les outils réels du workspace (workspace_shell, workspace_python_run, workspace_run_tests, workspace_build, workspace_browser_inspect, workspace_write_file, etc.). N'affirme pas avoir vérifié une chose si tu ne l'as pas exécutée.`,
            preferredEngine: toPreferredEngine(routing),
            context: {
              uid: req.user!.uid, projectId: safeProjectId,
              projectName: typeof projectName === 'string' ? projectName : safeProjectId,
              projectSlug: typeof projectSlug === 'string' ? projectSlug : undefined,
              projectRoot, publicOrigin: resolvePublicOriginFromRequest(req), localPort: port,
              deployConfirmed: false, signal: controller.signal,
            },
          }, (event) => sendEvent({ type: 'specialist_event', role: agentInput.role, taskId: agentInput.taskId, event }));

          const findings = [result.summary, ...(result.errors || [])].slice(0, 20);
          const verification = [
            result.metrics ? JSON.stringify(result.metrics) : '',
            ...(result.commands || []).map((c) => `${c.command}: ${c.status}`),
          ]
            .filter(Boolean)
            .slice(0, 30);
          const filesChanged = [...(result.createdFiles || []), ...(result.modifiedFiles || [])];
          let taskOk = result.status === 'completed';
          let taskError = result.status === 'failed' ? result.summary : undefined;

          // Connect real Playwright Chromium responsive inspection directly to the collaborative browser agent
          if (agentInput.role === 'browser' && !controller.signal.aborted) {
            const preview = getPreviewServerStatus(req.user!.uid, safeProjectId);
            if (preview.running && preview.internalUrl) {
              try {
                const responsive = await withAssaneBrowser((browser) =>
                  browser.inspectResponsive(preview.internalUrl!, [
                    { name: 'desktop', width: 1440, height: 900 },
                    { name: 'mobile', width: 390, height: 844 },
                  ])
                );
                const desktop = responsive[0]?.inspection;
                const mobile = responsive[1]?.inspection;
                const allIssues = responsive.flatMap((r) =>
                  r.inspection.issues.map((i) => `[${r.name}] ${i.type}: ${i.message}`)
                );
                const shotBytes = desktop?.screenshotBase64
                  ? Buffer.from(desktop.screenshotBase64, 'base64').length
                  : 0;
                sendEvent({
                  type: 'specialist_event',
                  role: 'browser',
                  taskId: agentInput.taskId,
                  event: {
                    type: 'playwright_inspection',
                    inspection: desktop
                      ? {
                          ...desktop,
                          screenshotBytes: shotBytes,
                          consoleErrors: responsive.flatMap((r) => r.inspection.issues.filter((i) => i.type === 'console').map((i) => `[${r.name}] ${i.message}`)),
                          pageErrors: responsive.flatMap((r) => r.inspection.issues.filter((i) => i.type === 'pageerror').map((i) => `[${r.name}] ${i.message}`)),
                          failedRequests: responsive.flatMap((r) => r.inspection.issues.filter((i) => i.type === 'requestfailed').map((i) => ({ url: i.url || '', method: 'GET', reason: `[${r.name}] ${i.message}` }))),
                          httpErrors: responsive.flatMap((r) => r.inspection.issues.filter((i) => i.type === 'http').map((i) => ({ url: i.url || '', status: Number((i.message.match(/\d{3}/) || [0])[0]), statusText: `[${r.name}] ${i.message}` }))),
                        }
                      : null,
                  },
                });
                verification.push(
                  `Playwright Chromium responsive (1440x900 + 390x844): desktop=${desktop?.ok ? 'OK' : 'ERR'}, mobile=${mobile?.ok ? 'OK' : 'ERR'}, issues=${allIssues.length}, png=${shotBytes}o`
                );
                if (allIssues.length > 0) {
                  findings.push(...allIssues.slice(0, 12));
                  taskOk = false;
                  taskError = `Playwright a détecté ${allIssues.length} erreur(s) navigateur : ${allIssues.slice(0, 3).join(' | ')}`;
                } else {
                  findings.push(`Navigation Playwright desktop+mobile OK : "${desktop?.title || 'sans titre'}" (${desktop?.headings.length || 0} titre(s), ${desktop?.buttons.length || 0} bouton(s)).`);
                }
              } catch (pwErr) {
                const msg = pwErr instanceof Error ? pwErr.message : String(pwErr);
                verification.push(`Playwright Chromium: échec (${msg})`);
                findings.push(`Erreur Playwright : ${msg}`);
                taskOk = false;
                taskError = msg;
              }
            } else {
              verification.push('Playwright Chromium: non exécuté (aucun serveur d’aperçu local actif).');
            }
          }

          // Deterministic independent code review check (cannot be spoofed by LLM text)
          if (agentInput.role === 'reviewer' && !controller.signal.aborted) {
            const allChanged = [
              ...(agentInput.sharedContext?.filesChanged || []),
              ...filesChanged,
            ];
            const reviewCheck = runIndependentReviewChecks(projectRoot, allChanged);
            verification.push(...reviewCheck.checksExecuted);
            if (!reviewCheck.ok) {
              findings.push(...reviewCheck.issues);
              taskOk = false;
              taskError = `Revue indépendante échouée : ${reviewCheck.issues.slice(0, 3).join(' | ')}`;
            }
          }

          return {
            success: taskOk,
            summary: taskError && (agentInput.role === 'browser' || agentInput.role === 'reviewer') ? taskError : result.summary,
            findings: findings.slice(0, 25),
            filesChanged,
            verification: verification.slice(0, 30),
            blocked: result.status === 'paused' || result.status === 'needs_confirmation',
            error: taskError,
          };
        },
      });

      // Persist final mission state and merge verified facts/issues into project memory
      await saveCollaborativeMission(req.user.uid, safeProjectId, {
        missionId,
        projectId: safeProjectId,
        userRequest: prompt.trim(),
        status: report.status,
        detectedStack: report.detectedStack,
        installedRuntimes: report.installedRuntimes,
        missingRuntimes: report.missingRuntimes,
        playwrightAvailable: report.playwrightAvailable,
        tasks: plannedTasks.map((t) => {
          const art = report.artifacts.find((a) => a.taskId === t.id);
          const st = report.failedTasks.includes(t.id)
            ? 'failed'
            : report.blockedTasks.includes(t.id)
              ? 'blocked'
              : 'completed';
          return {
            ...t,
            status: st,
            summary: art?.summary,
            attempts: 1,
          };
        }),
        artifacts: report.artifacts,
        failedTasks: report.failedTasks,
        blockedTasks: report.blockedTasks,
        repairAttempts: report.repairAttempts,
        resumedFrom: report.resumedFrom,
        summary: report.summary,
        createdAt,
        updatedAt: new Date().toISOString(),
      }).catch(() => {});

      await mergeAgentMemory(req.user.uid, safeProjectId, {
        facts: report.detectedStack.length ? [`Stack détectée : ${report.detectedStack.join(', ')}`] : undefined,
        verifiedWorking: report.executedChecks.slice(-8),
        knownIssues: report.untestedOrBlocked.slice(-8),
      }).catch(() => {});

      sendEvent({ type: 'collaborative_report', report });
    } catch (err) {
      sendEvent({ type: 'error', error: err instanceof Error ? err.message : 'Erreur équipe collaborative.' });
    } finally { clearInterval(heartbeat); if (!res.writableEnded) res.end(); }
  });

  // Authenticated real Chromium inspection of a local preview only.
  app.post('/api/agent-tools/browser/inspect', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const { url, screenshot, width, height } = req.body || {};
    if (typeof url !== 'string' || !url.trim()) { res.status(400).json({ error: 'URL d’aperçu requise.' }); return; }
    const trimmed = url.trim();
    const resolvedUrl = /^\/api\/live-preview\/srv_[a-f0-9]{16}(\/|$|\?)/.test(trimmed)
      ? `http://127.0.0.1:${port}${trimmed}`
      : trimmed;
    const browser = new AssanePlaywrightBrowser();
    try {
      const report = await browser.inspect(resolvedUrl, { screenshot: screenshot === true, width: Number(width) || 1440, height: Number(height) || 900 });
      res.json(report);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Échec Playwright.';
      const status = /introuvable|détecté|Cannot find package|executable/i.test(msg) ? 503 : 400;
      res.status(status).json({ error: msg });
    } finally { await browser.close(); }
  });

  app.post('/api/agent-tools/deploy-confirm', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      if (!req.user?.uid) {
        res.status(401).json({ error: 'Authentification requise.' });
        return;
      }
      const { projectId, projectName, projectSlug, cwd, files, confirmed } = req.body || {};
      if (confirmed !== true) {
        res.status(400).json({ error: 'Confirmation explicite requise (confirmed: true).' });
        return;
      }
      const safeProjectId = String(projectId || 'default-workspace').replace(
        /[^a-zA-Z0-9_-]/g,
        '_'
      );
      const projectRoot = resolveProjectDir(req.user.uid, safeProjectId);
      if (Array.isArray(files) && files.length > 0) {
        syncFilesToWorkspace(req.user.uid, safeProjectId, files);
      }
      const result = await dispatchAgentTool(
        'workspace_deploy',
        {
          cwd: typeof cwd === 'string' && cwd.trim() ? cwd.trim() : '.',
          ...(typeof projectSlug === 'string' && projectSlug.trim() ? { slug: projectSlug.trim() } : {}),
        },
        {
          uid: req.user.uid,
          projectId: safeProjectId,
          projectName: typeof projectName === 'string' ? projectName : safeProjectId,
          projectSlug: typeof projectSlug === 'string' && projectSlug.trim() ? projectSlug.trim() : undefined,
          projectRoot,
          publicOrigin: resolvePublicOriginFromRequest(req),
          localPort: port,
          deployConfirmed: true,
        }
      );
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur exécution déploiement.',
      });
    }
  });

  // Prevent unknown /api/* routes from falling through to static SPA handlers (fixes HTTP 405)
  app.all('/api/*', (req, res) => {
    res.status(404).json({
      error: `Route API introuvable : ${req.method} ${req.path}`,
    });
  });

  // Vite middleware in dev / static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`ASSANE AI server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start ASSANE AI server:', err);
  process.exit(1);
});
