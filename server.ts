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
  type PreferredAiEngine,
} from './server/ai.ts';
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
  downloadRunArtifact,
  getGithubSandboxStatus,
  resolveGithubSandboxConfig,
  verifyGithubRepoAccess,
} from './server/githubSandboxService.ts';
import {
  runGithubSandboxAgentLoop,
  type SandboxLoopMode,
  type SandboxTarget,
} from './server/agentLoop.ts';

async function startServer(): Promise<void> {
  const app = express();
  const port = Number(process.env.PORT) || 3000;

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4mb' }));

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

  // Verify Firebase session token from client
  app.post('/api/auth/verify', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    res.json({
      verified: true,
      user: req.user,
    });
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

  const servePublishedApp = async (slug: string, relPath: string, res: express.Response) => {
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
      res.status(404).send('Application publiée introuvable.');
      return;
    }
    res.sendFile(filePath);
  };

  app.get('/app/:slug', async (req, res) => {
    await servePublishedApp(req.params.slug, 'index.html', res);
  });

  app.get('/app/:slug/*', async (req, res) => {
    const wildcard = (req.params as Record<string, string>)['0'] || 'index.html';
    await servePublishedApp(req.params.slug, wildcard, res);
  });

  app.get('/published/:slug', async (req, res) => {
    await servePublishedApp(req.params.slug, 'index.html', res);
  });

  app.get('/published/:slug/*', async (req, res) => {
    const wildcard = (req.params as Record<string, string>)['0'] || 'index.html';
    await servePublishedApp(req.params.slug, wildcard, res);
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

  app.post('/api/deploy/test-cloudflare', requireFirebaseAuth, async (_req, res) => {
    try {
      const result = await verifyCloudflarePagesAccount();
      res.status(result.configured ? 200 : 412).json(result);
    } catch (err) {
      res.status(500).json({
        configured: true,
        connected: false,
        message: err instanceof Error ? err.message : 'Erreur test ASSANE Edge Web.',
      });
    }
  });

  app.post('/api/deploy/test-github', requireFirebaseAuth, async (_req, res) => {
    try {
      const result = await verifyGithubAccount();
      res.status(result.configured ? 200 : 412).json(result);
    } catch (err) {
      res.status(500).json({
        configured: true,
        connected: false,
        message: err instanceof Error ? err.message : 'Erreur test ASSANE Code Sync.',
      });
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

  // GitHub Actions Sandbox Agentic Loop endpoints (secrets strictly server-side in process.env)
  app.get('/api/sandbox/status', requireFirebaseAuth, (req, res) => {
    const owner = typeof req.query.owner === 'string' ? req.query.owner : undefined;
    const repo = typeof req.query.repo === 'string' ? req.query.repo : undefined;
    const branchPrefix =
      typeof req.query.branchPrefix === 'string' ? req.query.branchPrefix : undefined;
    res.json(getGithubSandboxStatus(owner, repo, branchPrefix));
  });

  app.post('/api/sandbox/verify', requireFirebaseAuth, async (req, res) => {
    try {
      const { owner, repo, branchPrefix } = req.body || {};
      const config = resolveGithubSandboxConfig({
        owner: typeof owner === 'string' ? owner : undefined,
        repo: typeof repo === 'string' ? repo : undefined,
        branchPrefix: typeof branchPrefix === 'string' ? branchPrefix : undefined,
      });
      const info = await verifyGithubRepoAccess(config);
      res.json(info);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Échec vérification dépôt GitHub.',
      });
    }
  });

  app.post('/api/sandbox/run/stream', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const {
      projectId,
      projectName,
      appName,
      packageId,
      prompt,
      mode,
      target,
      preferredEngine,
      existingFiles,
      githubOwner,
      githubRepo,
      branchPrefix,
      maxAttempts,
    } = req.body || {};

    if (!req.user?.uid) {
      res.status(401).json({ error: 'Authentification requise.' });
      return;
    }

    const safeMode: SandboxLoopMode = mode === 'existing' ? 'existing' : 'generate';
    const safeTarget: SandboxTarget =
      target === 'android' || target === 'auto' ? target : 'web';

    if (safeMode === 'generate' && (typeof prompt !== 'string' || !prompt.trim())) {
      res.status(400).json({ error: 'Décrivez le projet à générer dans le Sandbox.' });
      return;
    }

    if (
      safeMode === 'existing' &&
      (!Array.isArray(existingFiles) || existingFiles.length === 0)
    ) {
      res.status(400).json({ error: 'Aucun fichier dans le projet actif à tester.' });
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
      const safeProjectId = String(projectId || 'sandbox-project').replace(
        /[^a-zA-Z0-9_-]/g,
        '_'
      );
      const result = await runGithubSandboxAgentLoop(
        {
          prompt: typeof prompt === 'string' ? prompt.trim() : '',
          projectName: String(projectName || 'Projet ASSANE'),
          appName: String(appName || projectName || 'MonApp'),
          packageId: String(packageId || 'com.assaneai.app'),
          mode: safeMode,
          target: safeTarget,
          preferredEngine: (preferredEngine as PreferredAiEngine) || 'auto',
          existingFiles: Array.isArray(existingFiles) ? existingFiles : [],
          githubOwner: typeof githubOwner === 'string' ? githubOwner : undefined,
          githubRepo: typeof githubRepo === 'string' ? githubRepo : undefined,
          branchPrefix: typeof branchPrefix === 'string' ? branchPrefix : undefined,
          maxAttempts: typeof maxAttempts === 'number' ? maxAttempts : 5,
        },
        sendEvent
      );

      if (result.files.length > 0) {
        syncFilesToWorkspace(req.user.uid, safeProjectId, result.files);
      }
    } catch (err) {
      sendEvent({
        type: 'error',
        stage: 'failed',
        message: err instanceof Error ? err.message : 'Erreur boucle GitHub Sandbox.',
        timestamp: new Date().toISOString(),
      });
    } finally {
      clearInterval(heartbeat);
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  app.get(
    '/api/sandbox/artifacts/:owner/:repo/:artifactId/download',
    requireFirebaseAuth,
    async (req, res) => {
      try {
        const artifactId = Number(req.params.artifactId);
        const config = resolveGithubSandboxConfig({
          owner: req.params.owner,
          repo: req.params.repo,
        });
        const file = await downloadRunArtifact(config, artifactId);
        res.setHeader('Content-Type', file.contentType);
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="${file.fileName.replace(/"/g, '')}"`
        );
        res.send(file.buffer);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Échec téléchargement artefact.',
        });
      }
    }
  );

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
