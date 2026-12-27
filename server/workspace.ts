import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import JSZip from 'jszip';

const execFileAsync = promisify(execFile);
const WORKSPACE_ROOT = path.resolve('/tmp', 'assane-workspaces');
const PUBLISHED_ROOT = path.resolve('/tmp', 'assane-published');

function sanitizeSegment(segment: string): string {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(segment)) {
    throw new Error('Identifiant de workspace invalide.');
  }
  return segment;
}

export function resolveProjectDir(uid: string, projectId: string): string {
  const safeUid = sanitizeSegment(uid);
  const safeProject = sanitizeSegment(projectId);
  const target = path.resolve(WORKSPACE_ROOT, safeUid, safeProject);
  if (!target.startsWith(WORKSPACE_ROOT + path.sep)) {
    throw new Error('Chemin de workspace non autorisé.');
  }
  fs.mkdirSync(target, { recursive: true });
  return target;
}

export function resolveSafeWorkspaceFile(projectDir: string, relativePath: string): string {
  const cleaned = relativePath.replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('..') || path.isAbsolute(cleaned)) {
    throw new Error(`Chemin de fichier interdit: ${relativePath}`);
  }
  const resolved = path.resolve(projectDir, cleaned);
  if (!resolved.startsWith(projectDir + path.sep)) {
    throw new Error(`Accès hors workspace bloqué: ${relativePath}`);
  }
  return resolved;
}

export function writeWorkspaceFile(
  uid: string,
  projectId: string,
  filePath: string,
  content: string
): { writtenPath: string; bytes: number } {
  const projectDir = resolveProjectDir(uid, projectId);
  const targetFile = resolveSafeWorkspaceFile(projectDir, filePath);
  fs.mkdirSync(path.dirname(targetFile), { recursive: true });
  fs.writeFileSync(targetFile, content, 'utf-8');
  return { writtenPath: filePath, bytes: Buffer.byteLength(content, 'utf-8') };
}

export function syncFilesToWorkspace(
  uid: string,
  projectId: string,
  files: Array<{ path: string; content: string }>
): { projectDir: string; writtenCount: number } {
  const projectDir = resolveProjectDir(uid, projectId);
  let writtenCount = 0;

  for (const file of files) {
    if (typeof file.path !== 'string' || typeof file.content !== 'string') continue;
    const targetFile = resolveSafeWorkspaceFile(projectDir, file.path);
    fs.mkdirSync(path.dirname(targetFile), { recursive: true });
    fs.writeFileSync(targetFile, file.content, 'utf-8');
    writtenCount += 1;
  }

  return { projectDir, writtenCount };
}

export type AllowedCommand =
  | 'ls'
  | 'node-version'
  | 'npm-version'
  | 'check-html'
  | 'check-js'
  | 'check-android'
  | 'check-toolchain'
  | 'run-dom-check'
  | 'compile-check'
  | 'npm-install'
  | 'npm-build';

function listFilesRecursive(dir: string, base: string): Array<{ path: string; bytes: number }> {
  const results: Array<{ path: string; bytes: number }> = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist') {
      continue;
    }
    const full = path.join(dir, entry.name);
    const rel = path.relative(base, full);
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(full, base));
    } else {
      const stat = fs.statSync(full);
      results.push({ path: rel, bytes: stat.size });
    }
  }
  return results;
}

function getEsbuildBinPath(): string | null {
  const candidate = path.resolve(process.cwd(), 'node_modules', '.bin', 'esbuild');
  return fs.existsSync(candidate) ? candidate : null;
}

function inferEsbuildLoader(filePath: string): 'ts' | 'tsx' | 'js' | 'jsx' | 'json' | 'css' | null {
  if (filePath.endsWith('.tsx')) return 'tsx';
  if (filePath.endsWith('.ts') && !filePath.endsWith('.d.ts')) return 'ts';
  if (filePath.endsWith('.jsx')) return 'jsx';
  if (filePath.endsWith('.js') || filePath.endsWith('.mjs') || filePath.endsWith('.cjs')) return 'js';
  if (filePath.endsWith('.json')) return 'json';
  if (filePath.endsWith('.css')) return 'css';
  return null;
}

export async function compileProjectInWorkspace(
  uid: string,
  projectId: string,
  projectDirOverride?: string
): Promise<{
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  checkedFiles: number;
  failedFile?: string;
}> {
  const start = Date.now();
  const projectDir = projectDirOverride
    ? path.resolve(projectDirOverride)
    : resolveProjectDir(uid, projectId);
  const allFiles = listFilesRecursive(projectDir, projectDir);
  const esbuildBin = getEsbuildBinPath();
  const logs: string[] = [];
  const errors: string[] = [];
  let failedFile: string | undefined;
  let checkedFiles = 0;

  // 1. Validate JSON files (package.json, tsconfig.json, manifest.webmanifest, etc.)
  for (const f of allFiles.filter((x) => x.path.endsWith('.json') || x.path.endsWith('.webmanifest'))) {
    checkedFiles += 1;
    const full = resolveSafeWorkspaceFile(projectDir, f.path);
    const raw = fs.readFileSync(full, 'utf-8');
    try {
      JSON.parse(raw);
      logs.push(`OK JSON  ${f.path}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!failedFile) failedFile = f.path;
      errors.push(`[${f.path}] Erreur syntaxe JSON: ${msg}`);
    }
  }

  // 2. Compile / syntax-check all JS, JSX, TS, TSX, CSS files with esbuild (or node --check fallback)
  for (const f of allFiles) {
    const loader = inferEsbuildLoader(f.path);
    if (!loader || loader === 'json') continue;
    checkedFiles += 1;
    const full = resolveSafeWorkspaceFile(projectDir, f.path);
    const content = fs.readFileSync(full, 'utf-8');

    if (esbuildBin) {
      try {
        await execFileAsync(
          esbuildBin,
          [full, '--format=esm', '--jsx=automatic'],
          { cwd: projectDir, timeout: 10000 }
        );
        logs.push(`OK BUILD ${f.path}`);
      } catch (err) {
        const execErr = err as { stderr?: string; message?: string };
        const detail = (execErr.stderr || execErr.message || 'Erreur de compilation').trim();
        if (!failedFile) failedFile = f.path;
        errors.push(`[${f.path}]\n${detail}`);
      }
    } else if (loader === 'js') {
      try {
        await execFileAsync('node', ['--check', full], { cwd: projectDir, timeout: 5000 });
        logs.push(`OK JS    ${f.path}`);
      } catch (err) {
        const execErr = err as { stderr?: string; message?: string };
        if (!failedFile) failedFile = f.path;
        errors.push(`[${f.path}] ${(execErr.stderr || execErr.message || '').trim()}`);
      }
    }

    // Check for forbidden placeholder stubs requested by quality policy
    if (/\bonClick=\{?\(\)\s*=>\s*\{\s*\}\}?/.test(content)) {
      if (!failedFile) failedFile = f.path;
      errors.push(`[${f.path}] Bouton inactif détecté: onClick={() => {}} interdit.`);
    }
  }

  // 3. Validate HTML files (DOM structure + inline <script> JS compilation)
  for (const f of allFiles.filter((x) => x.path.endsWith('.html'))) {
    checkedFiles += 1;
    const full = resolveSafeWorkspaceFile(projectDir, f.path);
    const html = fs.readFileSync(full, 'utf-8');
    if (!/<body/i.test(html) || !/<\/body>/i.test(html)) {
      if (!failedFile) failedFile = f.path;
      errors.push(`[${f.path}] Structure HTML incomplète (balise <body> manquante).`);
      continue;
    }

    const scriptMatches = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    let inlineFailed = false;
    for (let idx = 0; idx < scriptMatches.length; idx += 1) {
      const attrs = scriptMatches[idx]?.[1] || '';
      const code = (scriptMatches[idx]?.[2] || '').trim();
      if (!code || /\bsrc\s*=/.test(attrs)) continue;
      const isBabel = /type=["']text\/babel["']/i.test(attrs);
      const loader = isBabel ? 'jsx' : 'js';
      if (esbuildBin) {
        const tmpScript = path.join(projectDir, `.assane_tmp_script_${idx}.${loader}`);
        try {
          fs.writeFileSync(tmpScript, code, 'utf-8');
          await execFileAsync(esbuildBin, [tmpScript, '--jsx=automatic'], {
            cwd: projectDir,
            timeout: 8000,
          });
        } catch (err) {
          inlineFailed = true;
          const execErr = err as { stderr?: string; message?: string };
          if (!failedFile) failedFile = f.path;
          errors.push(
            `[${f.path} <script #${idx + 1}>]\n${(execErr.stderr || execErr.message || '').trim()}`
          );
        } finally {
          if (fs.existsSync(tmpScript)) fs.unlinkSync(tmpScript);
        }
      }
    }
    if (!inlineFailed) {
      logs.push(`OK HTML  ${f.path} (${scriptMatches.length} script(s) vérifiés)`);
    }
  }

  // 4. Validate Android XML & Gradle presence when Android files exist
  for (const f of allFiles.filter((x) => x.path.startsWith('android/') && x.path.endsWith('.xml'))) {
    checkedFiles += 1;
    const full = resolveSafeWorkspaceFile(projectDir, f.path);
    const xml = fs.readFileSync(full, 'utf-8');
    if (!xml.includes('<') || !xml.includes('>')) {
      if (!failedFile) failedFile = f.path;
      errors.push(`[${f.path}] XML Android invalide ou vide.`);
    } else {
      logs.push(`OK XML   ${f.path}`);
    }
  }

  const exitCode = errors.length > 0 ? 1 : 0;
  return {
    exitCode,
    stdout: logs.join('\n') || `Vérification terminée (${checkedFiles} fichier(s)).`,
    stderr: errors.join('\n\n'),
    durationMs: Date.now() - start,
    checkedFiles,
    failedFile,
  };
}

export async function runSafeWorkspaceCommand(
  uid: string,
  projectId: string,
  command: AllowedCommand
): Promise<{ exitCode: number; stdout: string; stderr: string; durationMs: number }> {
  const start = Date.now();
  const projectDir = resolveProjectDir(uid, projectId);

  try {
    if (command === 'ls') {
      const files = listFilesRecursive(projectDir, projectDir);
      const lines =
        files.length === 0
          ? ['(Workspace vide — synchronisez ou générez des fichiers d\'abord)']
          : files.map((f) => `${String(f.bytes).padStart(7, ' ')} octets  ${f.path}`);
      return {
        exitCode: 0,
        stdout: lines.join('\n'),
        stderr: '',
        durationMs: Date.now() - start,
      };
    }

    if (command === 'compile-check') {
      const res = await compileProjectInWorkspace(uid, projectId);
      return {
        exitCode: res.exitCode,
        stdout: res.stdout,
        stderr: res.stderr,
        durationMs: res.durationMs,
      };
    }

    if (command === 'npm-install') {
      const pkgPath = path.join(projectDir, 'package.json');
      if (!fs.existsSync(pkgPath)) {
        return {
          exitCode: 1,
          stdout: '',
          stderr: 'Aucun package.json trouvé dans le workspace.',
          durationMs: Date.now() - start,
        };
      }
      try {
        const { stdout, stderr } = await execFileAsync(
          'npm',
          ['install', '--no-audit', '--no-fund', '--prefer-offline'],
          { cwd: projectDir, timeout: 90000 }
        );
        return {
          exitCode: 0,
          stdout: stdout.trim() || 'Dépendances installées avec succès.',
          stderr: stderr.trim(),
          durationMs: Date.now() - start,
        };
      } catch (err) {
        const execErr = err as { code?: number; stdout?: string; stderr?: string; message?: string };
        return {
          exitCode: typeof execErr.code === 'number' ? execErr.code : 1,
          stdout: (execErr.stdout || '').trim(),
          stderr: (execErr.stderr || execErr.message || 'Échec npm install').trim(),
          durationMs: Date.now() - start,
        };
      }
    }

    if (command === 'npm-build') {
      const pkgPath = path.join(projectDir, 'package.json');
      if (!fs.existsSync(pkgPath)) {
        const compiled = await compileProjectInWorkspace(uid, projectId);
        return {
          exitCode: compiled.exitCode,
          stdout: compiled.stdout,
          stderr: compiled.stderr,
          durationMs: compiled.durationMs,
        };
      }
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8')) as { scripts?: Record<string, string> };
      if (fs.existsSync(path.join(projectDir, 'node_modules')) && pkg.scripts?.build) {
        try {
          const { stdout, stderr } = await execFileAsync('npm', ['run', 'build'], {
            cwd: projectDir,
            timeout: 90000,
          });
          return {
            exitCode: 0,
            stdout: stdout.trim() || 'npm run build terminé avec succès.',
            stderr: stderr.trim(),
            durationMs: Date.now() - start,
          };
        } catch (err) {
          const execErr = err as { code?: number; stdout?: string; stderr?: string; message?: string };
          return {
            exitCode: typeof execErr.code === 'number' ? execErr.code : 1,
            stdout: (execErr.stdout || '').trim(),
            stderr: (execErr.stderr || execErr.message || 'Échec npm run build').trim(),
            durationMs: Date.now() - start,
          };
        }
      }
      // Fast real compilation via esbuild across the workspace files
      const compiled = await compileProjectInWorkspace(uid, projectId);
      return {
        exitCode: compiled.exitCode,
        stdout: compiled.stdout,
        stderr: compiled.stderr,
        durationMs: compiled.durationMs,
      };
    }

    if (command === 'node-version') {
      const { stdout, stderr } = await execFileAsync('node', ['--version'], {
        cwd: projectDir,
        timeout: 5000,
      });
      return { exitCode: 0, stdout: stdout.trim(), stderr: stderr.trim(), durationMs: Date.now() - start };
    }

    if (command === 'npm-version') {
      const { stdout, stderr } = await execFileAsync('npm', ['--version'], {
        cwd: projectDir,
        timeout: 5000,
      });
      return { exitCode: 0, stdout: `npm v${stdout.trim()}`, stderr: stderr.trim(), durationMs: Date.now() - start };
    }

    if (command === 'check-html') {
      const htmlPath = resolveSafeWorkspaceFile(projectDir, 'preview/index.html');
      if (!fs.existsSync(htmlPath)) {
        return {
          exitCode: 1,
          stdout: '',
          stderr: 'Fichier preview/index.html introuvable dans le workspace.',
          durationMs: Date.now() - start,
        };
      }
      const html = fs.readFileSync(htmlPath, 'utf-8');
      const checks: string[] = [];
      checks.push(`Taille preview/index.html : ${Buffer.byteLength(html, 'utf-8')} octets`);
      checks.push(`Balise <!doctype html> : ${/<!doctype html>/i.test(html) ? 'OK' : 'ABSENTE'}`);
      checks.push(`Balise <title> : ${/<title>[\s\S]*?<\/title>/i.test(html) ? 'OK' : 'ABSENTE'}`);
      checks.push(`Scripts inline : ${(html.match(/<script\b/gi) || []).length}`);
      return {
        exitCode: 0,
        stdout: checks.join('\n'),
        stderr: '',
        durationMs: Date.now() - start,
      };
    }

    if (command === 'check-js') {
      const compiled = await compileProjectInWorkspace(uid, projectId);
      return {
        exitCode: compiled.exitCode,
        stdout: compiled.stdout,
        stderr: compiled.stderr,
        durationMs: compiled.durationMs,
      };
    }

    if (command === 'check-android') {
      const requiredPaths = [
        'capacitor.config.ts',
        'android/build.gradle',
        'android/app/build.gradle',
        'android/app/src/main/AndroidManifest.xml',
        'android/app/src/main/res/values/strings.xml',
        'android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml',
        'android/app/src/main/res/drawable/ic_launcher_foreground.xml',
        'android/app/src/main/res/drawable/splash.xml',
        'public/favicon.svg',
        'public/manifest.webmanifest',
      ];
      const report: string[] = [];
      let missing = 0;
      for (const rel of requiredPaths) {
        const full = resolveSafeWorkspaceFile(projectDir, rel);
        const exists = fs.existsSync(full);
        if (!exists) missing += 1;
        report.push(`${exists ? 'OK     ' : 'MANQUANT'}  ${rel}`);
      }
      const hasJava = await commandExists('java');
      const hasGradle = await commandExists('gradle');
      report.push('');
      report.push(`Java JDK sur ce conteneur : ${hasJava ? 'Disponible' : 'Non installé'}`);
      report.push(`Gradle sur ce conteneur : ${hasGradle ? 'Disponible' : 'Non installé (export ZIP Capacitor prêt)'}`);
      return {
        exitCode: missing > 0 ? 1 : 0,
        stdout: report.join('\n'),
        stderr: missing > 0 ? `${missing} ressource(s) Android/APK manquante(s).` : '',
        durationMs: Date.now() - start,
      };
    }

    if (command === 'check-toolchain') {
      const tools = ['node', 'npm', 'docker', 'java', 'gradle', 'git'];
      const lines: string[] = [];
      for (const t of tools) {
        const present = await commandExists(t);
        lines.push(`${t.padEnd(10, ' ')} : ${present ? 'Disponible' : 'Non installé sur ce serveur'}`);
      }
      return {
        exitCode: 0,
        stdout: lines.join('\n'),
        stderr: '',
        durationMs: Date.now() - start,
      };
    }

    if (command === 'run-dom-check') {
      const htmlPath = resolveSafeWorkspaceFile(projectDir, 'preview/index.html');
      if (!fs.existsSync(htmlPath)) {
        return {
          exitCode: 1,
          stdout: '',
          stderr: 'preview/index.html introuvable : générez d\'abord une application.',
          durationMs: Date.now() - start,
        };
      }
      const html = fs.readFileSync(htmlPath, 'utf-8');
      const issues: string[] = [];
      if (!/<body/i.test(html)) issues.push('Balise <body> manquante');
      if (!/<main|<section|<div/i.test(html)) issues.push('Structure DOM principale manquante');
      if (/undefined|NaN/.test(html) && !/typeof\s+.*undefined/i.test(html)) {
        issues.push('Texte "undefined" ou "NaN" détecté dans le rendu');
      }
      const compiled = await compileProjectInWorkspace(uid, projectId);
      if (compiled.exitCode !== 0 && compiled.stderr) {
        issues.push(compiled.stderr);
      }
      const summary = [
        `Audit structurel DOM & compilation exécuté`,
        `Fichiers vérifiés : ${compiled.checkedFiles}`,
        `Erreurs détectées : ${issues.length}`,
        ...(issues.length ? issues : ['Toutes les vérifications DOM et syntaxiques sont valides.']),
      ];
      return {
        exitCode: issues.length > 0 ? 1 : 0,
        stdout: summary.join('\n'),
        stderr: issues.join('\n'),
        durationMs: Date.now() - start,
      };
    }

    return {
      exitCode: 1,
      stdout: '',
      stderr: `Commande non autorisée: ${command}`,
      durationMs: Date.now() - start,
    };
  } catch (err) {
    return {
      exitCode: 1,
      stdout: '',
      stderr: err instanceof Error ? err.message : String(err),
      durationMs: Date.now() - start,
    };
  }
}

async function commandExists(cmd: string): Promise<boolean> {
  try {
    await execFileAsync('which', [cmd], { timeout: 2500 });
    return true;
  } catch {
    return false;
  }
}

export async function buildProjectZipBuffer(
  projectSlug: string,
  files: Array<{ path: string; content: string }>
): Promise<Buffer> {
  const zip = new JSZip();
  const rootFolder = zip.folder(projectSlug || 'assane-project') || zip;
  for (const file of files) {
    const cleaned = file.path.replace(/^\/+/, '');
    if (!cleaned || cleaned.includes('..')) continue;
    rootFolder.file(cleaned, file.content);
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

export function sanitizeSlug(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || 'app-assane';
}

async function persistPublishedToSupabase(
  slug: string,
  projectName: string,
  files: Array<{ path: string; content: string }>
): Promise<boolean> {
  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  const supabaseKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || process.env.SUPABASE_ANON_KEY?.trim();
  if (!supabaseUrl || !supabaseKey) return false;

  try {
    const parsed = new URL(supabaseUrl);
    const resp = await fetch(`${parsed.origin}/rest/v1/assane_published_apps`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        Prefer: 'resolution=merge-duplicates',
      },
      body: JSON.stringify({
        slug,
        project_name: projectName,
        files,
        updated_at: new Date().toISOString(),
      }),
      signal: AbortSignal.timeout(5000),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

export async function hydratePublishedAppFromSupabase(slug: string): Promise<boolean> {
  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  const supabaseKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || process.env.SUPABASE_ANON_KEY?.trim();
  if (!supabaseUrl || !supabaseKey) return false;

  const safeSlug = sanitizeSlug(slug);
  try {
    const parsed = new URL(supabaseUrl);
    const resp = await fetch(
      `${parsed.origin}/rest/v1/assane_published_apps?slug=eq.${encodeURIComponent(safeSlug)}&select=slug,project_name,files&limit=1`,
      {
        headers: {
          apikey: supabaseKey,
          Authorization: `Bearer ${supabaseKey}`,
        },
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!resp.ok) return false;
    const rows = (await resp.json()) as Array<{
      slug: string;
      project_name: string;
      files: Array<{ path: string; content: string }>;
    }>;
    const row = rows[0];
    if (!row || !Array.isArray(row.files) || row.files.length === 0) return false;
    await publishWorkspaceWebApp(row.slug, row.project_name || 'ASSANE AI App', row.files);
    return true;
  } catch {
    return false;
  }
}

export async function publishWorkspaceWebApp(
  slug: string,
  projectName: string,
  files: Array<{ path: string; content: string }>,
  previousSlug?: string
): Promise<{ slug: string; fileCount: number; supabaseSynced: boolean }> {
  const safeSlug = sanitizeSlug(slug);
  const targetDir = path.resolve(PUBLISHED_ROOT, safeSlug);
  if (!targetDir.startsWith(PUBLISHED_ROOT + path.sep)) {
    throw new Error('Identifiant de publication invalide.');
  }

  if (previousSlug) {
    const oldSafe = sanitizeSlug(previousSlug);
    if (oldSafe !== safeSlug) {
      const oldDir = path.resolve(PUBLISHED_ROOT, oldSafe);
      if (oldDir.startsWith(PUBLISHED_ROOT + path.sep) && fs.existsSync(oldDir)) {
        fs.rmSync(oldDir, { recursive: true, force: true });
      }
    }
  }

  fs.mkdirSync(targetDir, { recursive: true });

  let written = 0;
  for (const file of files) {
    if (typeof file.path !== 'string' || typeof file.content !== 'string') continue;
    const cleaned = file.path.replace(/^\/+/, '');
    if (!cleaned || cleaned.includes('..') || path.isAbsolute(cleaned)) continue;
    const dest = path.resolve(targetDir, cleaned);
    if (!dest.startsWith(targetDir + path.sep)) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, file.content, 'utf-8');
    written += 1;
  }

  const rootIndex = path.join(targetDir, 'index.html');
  const distIndex = path.join(targetDir, 'dist', 'index.html');
  const previewIndex = path.join(targetDir, 'preview', 'index.html');
  const hasUsableDist =
    fs.existsSync(distIndex) &&
    !/\/src\/main\.(?:tsx|jsx|ts|js)/i.test(fs.readFileSync(distIndex, 'utf-8'));

  if (!hasUsableDist && fs.existsSync(previewIndex)) {
    const previewContent = fs.readFileSync(previewIndex, 'utf-8');
    if (previewContent.trim() && !/\/src\/main\.(?:tsx|jsx|ts|js)/i.test(previewContent)) {
      fs.copyFileSync(previewIndex, rootIndex);
    }
  } else if (!hasUsableDist && !fs.existsSync(rootIndex)) {
    const escapedTitle = projectName.replace(/[<>&"]/g, '');
    const fileListHtml = files
      .map((f) => `<li><code>${f.path.replace(/[<>&"]/g, '')}</code></li>`)
      .join('');
    fs.writeFileSync(
      rootIndex,
      `<!doctype html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapedTitle}</title>
  <script src="https://cdn.tailwindcss.com"></script>
</head>
<body class="min-h-screen bg-slate-950 text-slate-100 p-8 font-sans">
  <main class="max-w-2xl mx-auto space-y-6 bg-slate-900 border border-slate-800 rounded-2xl p-8">
    <h1 class="text-2xl font-bold text-white">${escapedTitle}</h1>
    <p class="text-sm text-slate-300">Application publiée via ASSANE AI (${written} fichier(s)).</p>
    <ul class="space-y-1 text-xs text-indigo-300">${fileListHtml}</ul>
  </main>
</body>
</html>`,
      'utf-8'
    );
  }

  const supabaseSynced = await persistPublishedToSupabase(safeSlug, projectName, files);
  return { slug: safeSlug, fileCount: written, supabaseSynced };
}

const PUBLISHED_ASSET_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.jsx',
  '.css',
  '.map',
  '.json',
  '.webmanifest',
  '.svg',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.mp4',
  '.webm',
  '.mp3',
  '.pdf',
  '.txt',
  '.xml',
]);

function isUsablePublishedHtml(filePath: string): boolean {
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    return Boolean(
      raw.trim() &&
        !/<script\b[^>]*\bsrc\s*=\s*["'](?:\.?\/)?src\/main\.(?:tsx|jsx|ts|js)(?:\?[^"']*)?["']/i.test(
          raw
        ) &&
        !/\/@vite\/client/i.test(raw)
    );
  } catch {
    return false;
  }
}

export function resolvePublishedFilePath(slug: string, relPath = 'index.html'): string | null {
  const safeSlug = sanitizeSlug(slug);
  const baseDir = path.resolve(PUBLISHED_ROOT, safeSlug);
  if (!baseDir.startsWith(PUBLISHED_ROOT + path.sep) || !fs.existsSync(baseDir)) {
    return null;
  }
  const cleaned = (relPath || 'index.html').replace(/^\/+/, '') || 'index.html';
  if (cleaned.includes('..') || path.isAbsolute(cleaned)) {
    return null;
  }

  const distDir = path.resolve(baseDir, 'dist');
  const distIndex = path.join(distDir, 'index.html');
  const previewIndex = path.join(baseDir, 'preview', 'index.html');
  const rootIndex = path.join(baseDir, 'index.html');
  const preferDist = fs.existsSync(distIndex) && isUsablePublishedHtml(distIndex);

  if (cleaned === 'index.html') {
    if (preferDist) return distIndex;
    if (fs.existsSync(previewIndex) && isUsablePublishedHtml(previewIndex)) return previewIndex;
    if (fs.existsSync(rootIndex)) return rootIndex;
    return null;
  }

  // Prefer built dist assets when dist/index.html is active
  if (preferDist) {
    const distTarget = path.resolve(distDir, cleaned);
    if (
      distTarget.startsWith(distDir + path.sep) &&
      fs.existsSync(distTarget) &&
      fs.statSync(distTarget).isFile()
    ) {
      return distTarget;
    }
  }

  const target = path.resolve(baseDir, cleaned);
  if (!target.startsWith(baseDir + path.sep)) {
    return null;
  }
  if (fs.existsSync(target) && fs.statSync(target).isFile()) {
    return target;
  }

  // Never serve index.html as a fallback for missing static assets
  const ext = path.extname(cleaned.split('?')[0]).toLowerCase();
  if (ext && PUBLISHED_ASSET_EXTENSIONS.has(ext)) {
    return null;
  }

  if (preferDist) return distIndex;
  if (fs.existsSync(previewIndex) && isUsablePublishedHtml(previewIndex)) return previewIndex;
  return fs.existsSync(rootIndex) ? rootIndex : null;
}
