import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildCollaborativePlan,
  formatSharedContextForAgent,
  runCollaborativeAgents,
  runIndependentReviewChecks,
  type AgentArtifact,
} from '../server/collaborativeAgents.ts';
import {
  clearCollaborativeMissions,
  listCollaborativeMissions,
  readCollaborativeMission,
  saveCollaborativeMission,
} from '../server/agentMemory.ts';

describe('ASSANE collaborative agent scheduler', () => {
  it('creates dependency-aware specialist tasks', () => {
    const plan = buildCollaborativePlan('Créer une application web');
    assert.ok(plan.some((task) => task.role === 'architect'));
    assert.ok(plan.some((task) => task.role === 'browser'));
    assert.ok(plan.find((task) => task.id === 'implementation')?.dependsOn.includes('architecture'));
  });

  it('continues independent work and marks dependent work blocked after a failure', async () => {
    const ran: string[] = [];
    const report = await runCollaborativeAgents({
      missionId: 'test-mission',
      userRequest: 'Créer une application web',
      projectRoot: '/tmp/project',
      executeAgent: async ({ role }) => {
        ran.push(role);
        if (role === 'architect') return { success: false, summary: 'architecture failed', error: 'test failure' };
        return { success: true, summary: `${role} done` };
      },
    });
    assert.ok(ran.includes('security'));
    assert.ok(!ran.includes('developer'));
    assert.ok(report.blockedTasks.includes('implementation'));
    assert.equal(report.status, 'partial');
  });

  it('adapts plan polyglot-style (skips browser for non-web CLI, adds optimization when requested)', () => {
    const pyPlan = buildCollaborativePlan('Créer un script CLI Python rapide', {
      languages: ['Python'],
      frameworks: ['pytest'],
      hasWebUi: false,
      testScripts: ['pytest'],
    });
    assert.equal(pyPlan.some((t) => t.id === 'browser'), false);
    assert.equal(pyPlan.some((t) => t.id === 'optimization'), true);
    assert.ok(pyPlan.find((t) => t.id === 'tests')?.objective.includes('pytest'));
  });

  it('shares structured context blackboard and executes parallel read-only tasks', async () => {
    const activeReadOnly = new Set<string>();
    let maxConcurrentReadOnly = 0;
    let sawSharedFiles = false;
    const report = await runCollaborativeAgents({
      missionId: 'shared-ctx-test',
      userRequest: 'Créer une application web',
      projectRoot: '/tmp/project',
      planProfile: {
        languages: ['TypeScript'],
        frameworks: ['React', 'Vite'],
        hasWebUi: true,
        playwrightAvailable: true,
        installedRuntimes: ['node', 'npm'],
      },
      executeAgent: async ({ taskId, role, sharedContext }) => {
        if (role === 'architect' || role === 'security') {
          activeReadOnly.add(role);
          maxConcurrentReadOnly = Math.max(maxConcurrentReadOnly, activeReadOnly.size);
          await new Promise((r) => setTimeout(r, 30));
          activeReadOnly.delete(role);
        }
        if (taskId === 'implementation') {
          return {
            success: true,
            summary: 'Implemented App',
            filesChanged: ['src/App.tsx'],
            verification: ['write src/App.tsx OK'],
          };
        }
        if (taskId === 'review' && sharedContext) {
          const text = formatSharedContextForAgent(sharedContext);
          sawSharedFiles = text.includes('src/App.tsx') && text.includes('TypeScript');
        }
        return { success: true, summary: `${role} ok` };
      },
    });
    assert.equal(report.status, 'completed');
    assert.equal(maxConcurrentReadOnly, 2, 'architect and security should execute in parallel');
    assert.equal(sawSharedFiles, true, 'reviewer should receive shared files and stack context');
  });

  it('auto-repairs failing verification tasks and re-runs them before completing', async () => {
    let browserCalls = 0;
    let debugCalls = 0;
    let debugSawError = false;
    const report = await runCollaborativeAgents({
      missionId: 'auto-repair-test',
      userRequest: 'Corriger et vérifier le site web',
      projectRoot: '/tmp/project',
      autoRepair: true,
      maxRepairAttempts: 2,
      executeAgent: async ({ taskId, sharedContext }) => {
        if (taskId === 'browser') {
          browserCalls += 1;
          if (browserCalls === 1) {
            return {
              success: false,
              summary: 'ReferenceError: boom',
              findings: ['pageerror: boom is not defined'],
              error: 'pageerror: boom is not defined',
            };
          }
          return { success: true, summary: 'Browser OK after fix', verification: ['Playwright OK'] };
        }
        if (taskId === 'debug') {
          debugCalls += 1;
          if (sharedContext?.openIssues.some((line) => line.includes('boom'))) {
            debugSawError = true;
          }
          return { success: true, summary: 'Fixed boom ReferenceError', filesChanged: ['src/App.tsx'] };
        }
        return { success: true, summary: `${taskId} ok` };
      },
    });
    assert.equal(report.status, 'completed');
    assert.equal(browserCalls, 2, 'browser check must re-run after debugger repair');
    assert.equal(debugCalls >= 1, true);
    assert.equal(debugSawError, true, 'debugger must receive exact error in shared context');
    assert.equal(report.repairAttempts, 1);
  });

  it('persists collaborative missions and resumes without re-running completed tasks', async () => {
    const uid = 'test_resume_uid';
    const projectId = `test_resume_${Date.now()}`;
    try {
      const priorArtifacts: AgentArtifact[] = [
        { taskId: 'inspect', role: 'inspector', summary: 'Stack detected', findings: [], filesChanged: [], verification: [] },
        { taskId: 'architecture', role: 'architect', summary: 'Plan ready', findings: [], filesChanged: [], verification: [] },
        { taskId: 'security-precheck', role: 'security', summary: 'Security ok', findings: [], filesChanged: [], verification: [] },
      ];
      await saveCollaborativeMission(uid, projectId, {
        missionId: 'm_prev',
        projectId,
        userRequest: 'Créer une app web',
        status: 'partial',
        detectedStack: ['TypeScript'],
        installedRuntimes: ['node'],
        missingRuntimes: [],
        playwrightAvailable: true,
        tasks: priorArtifacts.map((a) => ({
          id: a.taskId,
          role: a.role,
          title: a.taskId,
          objective: a.summary,
          dependsOn: [],
          readOnly: true,
          status: 'completed',
          summary: a.summary,
          attempts: 1,
        })),
        artifacts: priorArtifacts,
        failedTasks: ['implementation'],
        blockedTasks: ['tests'],
        repairAttempts: 0,
        summary: '3/9 terminées',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      const saved = await readCollaborativeMission(uid, projectId, 'm_prev');
      assert.ok(saved);
      const list = await listCollaborativeMissions(uid, projectId);
      assert.equal(list.length, 1);

      const executedIds: string[] = [];
      const resumed = await runCollaborativeAgents({
        missionId: 'm_resumed',
        userRequest: 'Créer une app web',
        projectRoot: '/tmp/project',
        resumeFrom: {
          missionId: saved.missionId,
          completedTaskIds: saved.tasks.filter((t) => t.status === 'completed').map((t) => t.id),
          artifacts: saved.artifacts as AgentArtifact[],
        },
        executeAgent: async ({ taskId }) => {
          if (taskId) executedIds.push(taskId);
          return { success: true, summary: `${taskId} ok` };
        },
      });
      assert.equal(resumed.status, 'completed');
      assert.equal(resumed.resumedFrom, 'm_prev');
      assert.equal(executedIds.includes('inspect'), false, 'completed inspect must be skipped');
      assert.equal(executedIds.includes('architecture'), false, 'completed architecture must be skipped');
      assert.equal(executedIds.includes('implementation'), true, 'failed implementation must execute');
    } finally {
      await clearCollaborativeMissions(uid, projectId);
    }
  });

  it('runs deterministic independent review checks catching secrets, conflict markers, and bad JSON', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'assane-review-test-'));
    try {
      fs.writeFileSync(path.join(tmpDir, 'clean.ts'), 'export const answer = 42;\n');
      const okRes = runIndependentReviewChecks(tmpDir, ['clean.ts']);
      assert.equal(okRes.ok, true);
      assert.equal(okRes.issues.length, 0);

      fs.writeFileSync(path.join(tmpDir, 'broken.json'), '{ bad json');
      fs.writeFileSync(path.join(tmpDir, 'conflict.ts'), '<<<<<<< HEAD\nconst a = 1;\n=======\nconst a = 2;\n>>>>>>> main\n');
      fs.writeFileSync(path.join(tmpDir, 'leak.ts'), 'const k = "ghp_1234567890123456789012345678901234";\n');
      const badRes = runIndependentReviewChecks(tmpDir, ['broken.json', 'conflict.ts', 'leak.ts', 'missing.ts']);
      assert.equal(badRes.ok, false);
      assert.ok(badRes.issues.some((i) => i.includes('JSON invalide')));
      assert.ok(badRes.issues.some((i) => i.includes('conflit Git')));
      assert.ok(badRes.issues.some((i) => i.includes('GitHub')));
      assert.ok(badRes.issues.some((i) => i.includes('introuvable')));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('registers all 15 requested specialist roles plus inspector and builds selective plans', async () => {
    const { ROLE_LABELS_FR } = await import('../server/collaborativeAgents.ts');
    const expectedRoles = [
      'master',
      'planner',
      'inspector',
      'architect',
      'frontend',
      'backend',
      'database',
      'developer',
      'tester',
      'browser',
      'debugger',
      'security',
      'optimizer',
      'reviewer',
      'documentation',
      'deployment',
    ] as const;
    for (const role of expectedRoles) {
      assert.ok(ROLE_LABELS_FR[role], `Missing ROLE_LABELS_FR entry for ${role}`);
    }

    const fullStackPlan = buildCollaborativePlan(
      'Créer une app SaaS full-stack avec API REST, base de données Firestore, interface UI responsive, documentation README et optimisation performance',
      {
        languages: ['TypeScript'],
        frameworks: ['React', 'Express'],
        hasWebUi: true,
        playwrightAvailable: true,
      }
    );
    const roles = new Set(fullStackPlan.map((t) => t.role));
    assert.ok(roles.has('planner'));
    assert.ok(roles.has('frontend'));
    assert.ok(roles.has('backend'));
    assert.ok(roles.has('database'));
    assert.ok(roles.has('documentation'));
    assert.ok(roles.has('optimizer'));
    assert.ok(roles.has('browser'));
  });

  it('white-labels AI providers to ASSANE only (no Gemini/Z.ai/Groq/OpenRouter) and never exposes secrets', async () => {
    const {
      getAiProvidersStatus,
      selectProviderForTask,
      taskKindForAgentRole,
      toPreferredEngine,
    } = await import('../server/aiProviders.ts');

    const prevGemini = process.env.GEMINI_API_KEY;
    const prevZai = process.env.ZAI_API_KEY;
    try {
      process.env.GEMINI_API_KEY = 'fake-test-secret-gemini-value-12345';
      delete process.env.ZAI_API_KEY;

      const status = getAiProvidersStatus('test_uid');
      const serialized = JSON.stringify(status);
      assert.equal(serialized.includes('fake-test-secret-gemini-value-12345'), false);
      assert.equal(/gemini|z\.ai|glm|groq|openrouter/i.test(serialized), false, 'Provider UI status must be fully ASSANE white-labeled');
      assert.ok(status.some((p) => p.id === 'assane_core' && p.configured === true));
      assert.ok(status.some((p) => p.id === 'assane_flash' && p.configured === false));
      assert.ok(status.some((p) => p.id === 'assane_vision' && p.configured === true));

      const decision = selectProviderForTask('coding', 'zai', 'test_uid');
      assert.equal(decision.primaryProvider, 'assane_core');
      assert.equal(toPreferredEngine(decision), 'gemini');
      assert.ok(decision.note && decision.note.includes('ASSANE'));
      assert.equal(taskKindForAgentRole('security'), 'security');
      assert.equal(taskKindForAgentRole('documentation'), 'documentation');
    } finally {
      if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGemini;
      if (prevZai === undefined) delete process.env.ZAI_API_KEY;
      else process.env.ZAI_API_KEY = prevZai;
    }
  });

  it('encrypts user custom secrets, blocks reserved server keys, and masks values', async () => {
    const {
      deleteUserCustomSecret,
      listUserCustomSecrets,
      resolveUserCustomSecret,
      saveUserCustomSecret,
    } = await import('../server/integrationsStore.ts');

    const uid = `test_vault_${Date.now()}`;
    const rawVal = 'sk_test_super_secret_token_987654';
    try {
      assert.throws(() => saveUserCustomSecret(uid, 'GEMINI_API_KEY', 'override'), /réservé/i);
      const afterSave = saveUserCustomSecret(uid, 'STRIPE_SECRET_KEY', rawVal, 'Paiements');
      assert.equal(afterSave.length, 1);
      assert.equal(afterSave[0].key, 'STRIPE_SECRET_KEY');
      assert.equal(afterSave[0].maskedHint, '••••7654');
      assert.equal(JSON.stringify(afterSave).includes(rawVal), false);
      assert.equal(resolveUserCustomSecret(uid, 'STRIPE_SECRET_KEY'), rawVal);

      const listed = listUserCustomSecrets(uid);
      assert.equal(listed.length, 1);
      assert.equal(JSON.stringify(listed).includes(rawVal), false);

      const afterDelete = deleteUserCustomSecret(uid, 'STRIPE_SECRET_KEY');
      assert.equal(afterDelete.length, 0);
      assert.equal(resolveUserCustomSecret(uid, 'STRIPE_SECRET_KEY'), '');
    } finally {
      try {
        deleteUserCustomSecret(uid, 'STRIPE_SECRET_KEY');
      } catch {
        // Ignore already deleted
      }
    }
  });

  it('exposes white-labeled ASSANE Vision profiles, enforces paid confirmation, and builds selective SVG brand packs', async () => {
    const {
      buildSelectiveVectorBrandFiles,
      generateOrEditImagesWithAssaneVision,
      getImageStudioStatus,
    } = await import('../server/imageStudio.ts');

    const status = getImageStudioStatus();
    const serialized = JSON.stringify(status);
    assert.equal(/gemini|google|nano banana|groq|openrouter|z\.ai/i.test(serialized), false, 'Image status must not expose third-party vendor names');
    assert.ok(status.profiles.length >= 4);

    // Must refuse unconfirmed paid generation rather than simulating an image
    const unconfirmed = await generateOrEditImagesWithAssaneVision({
      uid: 'test_media_uid',
      projectId: 'test_media_proj',
      prompt: 'A modern SaaS hero banner',
      confirmPaidGeneration: false,
    });
    assert.equal(unconfirmed.ok, false);
    assert.equal(unconfirmed.billingRequired, true);
    assert.equal(unconfirmed.assets.length, 0);

    // Selective SVG builder produces ONLY checked files with light/dark variants
    const pack = buildSelectiveVectorBrandFiles({
      appName: 'Boutique Dakar',
      tagline: 'Mode moderne',
      primaryColor: '#4F46E5',
      secondaryColor: '#0EA5E9',
      backgroundColor: '#0B0F19',
      iconStyle: 'geometric',
      variant: 'light',
      selectedFiles: ['logo.svg', 'favicon.svg'],
    });
    assert.equal(pack.files.length, 2);
    assert.ok(pack.files.some((f) => f.path === 'public/logo.svg'));
    assert.ok(pack.files.some((f) => f.path === 'public/favicon.svg'));
    assert.equal(pack.files.some((f) => f.path === 'public/manifest.webmanifest'), false);
    assert.ok(pack.logoLightSvg.includes('#FFFFFF'));
  });
});
