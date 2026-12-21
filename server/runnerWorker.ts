/**
 * ASSANE AI - Standalone Isolated Runner Service
 * Can be deployed on a separate restricted container / Cloud Run service
 * with strict CPU, memory, and VPC egress limits.
 * Configure ASSANE_RUNNER_URL and ASSANE_RUNNER_TOKEN on the main server to connect.
 */
import express from 'express';
import crypto from 'node:crypto';
import {
  executeInIsolatedRunner,
  getRunnerStatus,
  resolveIsolatedProjectRoot,
} from './runner.ts';

function startStandaloneRunner(): void {
  const app = express();
  const port = Number(process.env.RUNNER_PORT) || 4100;
  const requiredToken = process.env.ASSANE_RUNNER_TOKEN?.trim() || '';

  app.use(express.json({ limit: '2mb' }));

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'assane-isolated-runner', ...getRunnerStatus() });
  });

  app.use((req, res, next) => {
    if (!requiredToken) {
      res.status(503).json({ error: 'ASSANE_RUNNER_TOKEN non configuré sur le Runner.' });
      return;
    }
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const a = Buffer.from(token);
    const b = Buffer.from(requiredToken);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      res.status(401).json({ error: 'Jeton Runner invalide.' });
      return;
    }
    next();
  });

  app.post('/exec', async (req, res) => {
    try {
      const { uid, projectId, command, args, timeoutMs } = req.body || {};
      if (
        typeof uid !== 'string' ||
        typeof projectId !== 'string' ||
        typeof command !== 'string' ||
        !Array.isArray(args)
      ) {
        res.status(400).json({ error: 'Paramètres Runner incomplets.' });
        return;
      }
      const projectRoot = resolveIsolatedProjectRoot(uid, projectId);
      const result = await executeInIsolatedRunner({
        uid,
        projectId,
        projectRoot,
        command,
        args: args.map(String),
        timeoutMs: typeof timeoutMs === 'number' ? timeoutMs : undefined,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({
        success: false,
        output: '',
        error: err instanceof Error ? err.message : 'Erreur Runner isolé.',
        exitCode: null,
        durationMs: 0,
      });
    }
  });

  app.listen(port, '127.0.0.1', () => {
    console.log(`ASSANE Isolated Runner listening on http://127.0.0.1:${port}`);
  });
}

if (process.argv[1]?.endsWith('runnerWorker.ts')) {
  startStandaloneRunner();
}
