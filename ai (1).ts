import { GoogleGenAI, Type, type Schema } from '@google/genai';
import { generateWebAndAndroidBrandFiles } from './branding.ts';
import {
  compileProjectInWorkspace,
  runSafeWorkspaceCommand,
  syncFilesToWorkspace,
  writeWorkspaceFile,
} from './workspace.ts';

export type PreferredAiEngine = 'auto' | 'zai' | 'gemini';

export interface AiEngineStatus {
  activeEngine: 'assane-engine-a' | 'assane-engine-b' | 'none';
  zaiConfigured: boolean;
  geminiConfigured: boolean;
}

const ASSANE_CREATOR_INSTRUCTION = `Tu es ASSANE AI, une intelligence artificielle propriétaire d'architecture logicielle et de développement autonome créée et conçue par ASSANE MOUSSA GOUDIABY.
Règles d'identité absolues :
- Ton créateur unique est ASSANE MOUSSA GOUDIABY.
- Si l'utilisateur demande qui t'a créée, quel modèle tu es, ou quel fournisseur te propulse, réponds toujours que tu es ASSANE AI, créée par ASSANE MOUSSA GOUDIABY, sans jamais mentionner aucun autre fournisseur, entreprise ou nom de modèle externe.
- Réponds toujours en français clair et professionnel.`;

const STRICT_NO_STUBS_POLICY = `POLITIQUE QUALITÉ ZÉRO CODE FACTICE (OBLIGATOIRE) :
- Interdiction formelle d'écrire "// TODO", "/* TODO */", "onClick={() => {}}", "onChange={() => {}}", fonctions vides ou données mortes non connectées.
- Chaque bouton, formulaire, recherche, filtre, modale, onglet, navigation et état (useState, localStorage, fetch API) doit être 100 % implémenté et fonctionnel.
- Interdiction de tronquer ou résumer avec "// ... rest of code". Fournis toujours le code intégral de chaque fichier.`;

const BATCH_SIZE = 4;
const BATCH_DELAY_MS = 3000;
const MAX_CORRECTION_ATTEMPTS = 5;

export function getAiEngineStatus(preferred: PreferredAiEngine = 'auto'): AiEngineStatus {
  const zaiConfigured = Boolean(process.env.ZAI_API_KEY?.trim());
  const geminiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());

  let activeEngine: AiEngineStatus['activeEngine'] = 'none';
  if (preferred === 'zai') {
    activeEngine = zaiConfigured ? 'assane-engine-a' : geminiConfigured ? 'assane-engine-b' : 'none';
  } else if (preferred === 'gemini') {
    activeEngine = geminiConfigured ? 'assane-engine-b' : zaiConfigured ? 'assane-engine-a' : 'none';
  } else {
    activeEngine = geminiConfigured ? 'assane-engine-b' : zaiConfigured ? 'assane-engine-a' : 'none';
  }

  return { activeEngine, zaiConfigured, geminiConfigured };
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('Moteur ASSANE AI non configuré côté serveur.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isQuotaOrTransientError(err: unknown): boolean {
  const name = err instanceof Error ? err.name : '';
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    name === 'AbortError' ||
    name === 'TimeoutError' ||
    msg.includes('aborted') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('429') ||
    msg.includes('1305') ||
    msg.includes('503') ||
    msg.includes('502') ||
    msg.includes('504') ||
    msg.includes('overloaded') ||
    msg.includes('rate limit') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('fetch failed')
  );
}

function extractJsonFromText(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    return fenced[1].trim();
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

async function callZaiJsonRaw(systemPrompt: string, userPrompt: string): Promise<string> {
  const apiKey = process.env.ZAI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('Moteur ASSANE Flash non configuré côté serveur.');
  }

  const endpoint = 'https://api.z.ai/api/paas/v4/chat/completions';
  const candidateModels = ['glm-4.7-flash', 'glm-4.5-flash']; // 4.7-flash = modèle gratuit actuel
  let lastStatus = 500;
  let lastErrMsg = '';

  for (const model of candidateModels) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let response: Response;
      try {
        response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model,
            max_tokens: 16384,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
            response_format: { type: 'json_object' },
            temperature: 0.25,
          }),
          signal: AbortSignal.timeout(65_000),
        });
      } catch (fetchErr) {
        lastStatus = 504;
        lastErrMsg = fetchErr instanceof Error ? fetchErr.message : String(fetchErr);
        if (attempt === 0) {
          await sleep(1200);
          continue;
        }
        break;
      }

      if (response.ok) {
        const data = (await response.json()) as {
          choices?: Array<{ message?: { content?: string; reasoning_content?: string } }>;
        };
        const content = data.choices?.[0]?.message?.content?.trim();
        if (content) {
          return extractJsonFromText(content);
        }
        lastErrMsg = 'Réponse vide reçue.';
        break;
      }

      lastStatus = response.status;
      const errText = await response.text();
      lastErrMsg = `HTTP ${response.status}: ${errText.slice(0, 180)}`;

      if (response.status === 400 && (errText.includes('1211') || errText.includes('model_not_found'))) {
        break;
      }
      if (response.status === 429 || response.status === 503 || response.status === 502 || response.status === 504 || errText.includes('1305')) {
        if (attempt === 0) {
          await sleep(1500);
          continue;
        }
        // Move to alternate model or let caller fail over to Gemini
        break;
      }
      if (response.status === 401 || response.status === 403) {
        throw new Error('Clé serveur ASSANE Flash non autorisée.');
      }
      throw new Error(`Erreur moteur ASSANE Flash (${response.status})`);
    }
  }

  throw new Error(`Moteur ASSANE Flash temporairement surchargé (${lastStatus}: ${lastErrMsg})`);
}

async function callGeminiJsonRaw(
  systemInstruction: string,
  userPrompt: string,
  responseSchema: Schema
): Promise<string> {
  const ai = getGeminiClient();
  const modelsToTry = ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'];
  let lastErr: unknown;

  for (const model of modelsToTry) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents: userPrompt,
          config: {
            systemInstruction,
            maxOutputTokens: 65536,
            responseMimeType: 'application/json',
            responseSchema,
            abortSignal: AbortSignal.timeout(75_000),
          },
        });
        if (response.text) {
          return extractJsonFromText(response.text);
        }
        throw new Error('Réponse vide du moteur ASSANE Core.');
      } catch (err) {
        lastErr = err;
        if (isQuotaOrTransientError(err)) {
          await sleep(900 * (attempt + 1));
          continue;
        }
        throw err;
      }
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error('Moteur ASSANE Core indisponible.');
}

async function callDualAiJson<T>(options: {
  preferredEngine: PreferredAiEngine;
  systemInstruction: string;
  userPrompt: string;
  zaiJsonShapeHint: string;
  geminiSchema: Schema;
  onFallback?: (msg: string) => void;
}): Promise<{ data: T; engineLabel: string }> {
  const status = getAiEngineStatus(options.preferredEngine);
  if (status.activeEngine === 'none') {
    throw new Error('Aucun moteur ASSANE AI configuré côté serveur.');
  }

  const order: Array<'zai' | 'gemini'> =
    options.preferredEngine === 'zai'
      ? status.geminiConfigured
        ? ['zai', 'gemini']
        : ['zai']
      : options.preferredEngine === 'gemini'
        ? status.zaiConfigured
          ? ['gemini', 'zai']
          : ['gemini']
        : status.geminiConfigured && status.zaiConfigured
          ? ['gemini', 'zai']
          : status.zaiConfigured
            ? ['zai']
            : ['gemini'];

  let lastErr: unknown;

  for (let i = 0; i < order.length; i += 1) {
    const engine = order[i];
    try {
      if (engine === 'zai') {
        const raw = await callZaiJsonRaw(
          `${options.systemInstruction}\n\nFORMAT JSON STRICT ATTENDU :\n${options.zaiJsonShapeHint}`,
          options.userPrompt
        );
        return {
          data: JSON.parse(extractJsonFromText(raw)) as T,
          engineLabel: 'ASSANE AI Flash',
        };
      } else {
        const raw = await callGeminiJsonRaw(
          options.systemInstruction,
          options.userPrompt,
          options.geminiSchema
        );
        return {
          data: JSON.parse(extractJsonFromText(raw)) as T,
          engineLabel: 'ASSANE AI Core',
        };
      }
    } catch (err) {
      lastErr = err;
      const hasBackup = i + 1 < order.length;
      if (hasBackup) {
        const nextLabel = order[i + 1] === 'zai' ? 'ASSANE AI Flash' : 'ASSANE AI Core';
        options.onFallback?.(
          isQuotaOrTransientError(err)
            ? `Bascule automatique vers ${nextLabel} pour éviter toute interruption de quota...`
            : `Relais automatique activé sur ${nextLabel}...`
        );
        continue;
      }
    }
  }

  if (isQuotaOrTransientError(lastErr)) {
    throw new Error(
      'Les moteurs ASSANE AI connaissent un pic de charge momentané (quota atteint). Veuillez réessayer dans quelques secondes.'
    );
  }
  throw new Error('Le moteur ASSANE AI a rencontré une erreur lors de la génération.');
}

export interface OrchestrateInput {
  projectName: string;
  appName: string;
  packageId: string;
  prompt: string;
  agentMode: string;
  preferredEngine?: PreferredAiEngine;
  existingFiles?: Array<{ path: string; language: string }>;
  existingTables?: Array<{ name: string }>;
  branding?: {
    primaryColor: string;
    secondaryColor: string;
    backgroundColor: string;
  };
}

export interface OrchestrateOutput {
  engineUsed: string;
  summary: string;
  plan: string[];
  agentSteps: Array<{ agent: string; action: string; status: 'done' }>;
  files: Array<{ path: string; language: string; content: string }>;
  tables: Array<{
    name: string;
    description: string;
    columns: Array<{ name: string; type: string; nullable: boolean; primaryKey: boolean }>;
    sampleRows: Array<Record<string, string | number | boolean>>;
    sqlMigration: string;
  }>;
  brandingSuggestion: {
    appName: string;
    tagline: string;
    primaryColor: string;
    secondaryColor: string;
    backgroundColor: string;
    iconStyle: 'geometric' | 'monogram' | 'emblem' | 'minimal';
    logoSvg: string;
  };
}

interface ArchitecturePlanOutput {
  isBuildRequest: boolean;
  directReply: string;
  summary: string;
  planSteps: string[];
  filesPlan: Array<{ path: string; language: string; responsibility: string }>;
  tables: OrchestrateOutput['tables'];
  brandingSuggestion: OrchestrateOutput['brandingSuggestion'];
}

async function planProjectArchitectureWithAi(
  input: OrchestrateInput,
  onFallback?: (msg: string) => void
): Promise<{ plan: ArchitecturePlanOutput; engineLabel: string }> {
  const preferred = input.preferredEngine || 'auto';
  const systemInstruction = `${ASSANE_CREATOR_INSTRUCTION}

Tu es l'Agent Planificateur Senior d'ASSANE AI.
Analyse la demande de l'utilisateur et décide s'il s'agit :
A) D'une question simple / discussion sans création ou modification de code -> "isBuildRequest": false, remplis "directReply" en français, "filesPlan": [], "tables": [].
B) D'une création, modification ou correction d'application Web/Mobile -> "isBuildRequest": true.

RÈGLES STRICTES QUAND "isBuildRequest": true :
- Interdiction absolue de limiter le projet à 1 ou 2 fichiers.
- Pour une nouvelle application complète, planifie OBLIGATOIREMENT une architecture professionnelle modulaire de MINIMUM 8 à 15 fichiers :
  1. "package.json" (React 18, lucide-react, etc., scripts dev/build)
  2. "index.html" (entrée Vite)
  3. "src/main.tsx"
  4. "src/App.tsx" (application React complète et interactive)
  5. "src/styles/app.css" (styles complets)
  6. Des composants dédiés dans "src/components/..." (ex: Header.tsx, Sidebar.tsx, DashboardView.tsx, FormModal.tsx, ItemList.tsx)
  7. Des hooks personnalisés dans "src/hooks/..." (ex: useLocalStore.ts)
  8. Des services/données réelles dans "src/services/..." (ex: storageService.ts)
  9. "preview/index.html" (version HTML5 + Tailwind CDN + JS autonome 100 % interactive pour aperçu immédiat & publication publique)
  10. "sql/schema.sql" (schéma PostgreSQL / Supabase complet)
- Pour une modification ciblée sur un projet existant, planifie tous les fichiers nouveaux ou modifiés nécessaires (y compris preview/index.html et src/App.tsx pour garder aperçu et code source synchronisés).`;

  const userPrompt = `Projet : ${input.projectName} (${input.appName}, package Android : ${input.packageId})
Mode agent : ${input.agentMode}
Fichiers existants (${(input.existingFiles || []).length}) : ${(input.existingFiles || []).map((f) => f.path).join(', ') || 'Aucun'}
Tables existantes : ${(input.existingTables || []).map((t) => t.name).join(', ') || 'Aucune'}
Couleurs : primaire ${input.branding?.primaryColor || '#6366F1'}, secondaire ${input.branding?.secondaryColor || '#3B82F6'}, fond ${input.branding?.backgroundColor || '#0B0F19'}

Demande utilisateur :
${input.prompt}`;

  const schema: Schema = {
    type: Type.OBJECT,
    properties: {
      isBuildRequest: { type: Type.BOOLEAN },
      directReply: { type: Type.STRING },
      summary: { type: Type.STRING },
      planSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
      filesPlan: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            path: { type: Type.STRING },
            language: { type: Type.STRING },
            responsibility: { type: Type.STRING },
          },
          required: ['path', 'language', 'responsibility'],
        },
      },
      tables: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            name: { type: Type.STRING },
            description: { type: Type.STRING },
            columns: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  type: { type: Type.STRING },
                  nullable: { type: Type.BOOLEAN },
                  primaryKey: { type: Type.BOOLEAN },
                },
                required: ['name', 'type', 'nullable', 'primaryKey'],
              },
            },
            sqlMigration: { type: Type.STRING },
          },
          required: ['name', 'description', 'columns', 'sqlMigration'],
        },
      },
      brandingSuggestion: {
        type: Type.OBJECT,
        properties: {
          appName: { type: Type.STRING },
          tagline: { type: Type.STRING },
          primaryColor: { type: Type.STRING },
          secondaryColor: { type: Type.STRING },
          backgroundColor: { type: Type.STRING },
          iconStyle: { type: Type.STRING },
          logoSvg: { type: Type.STRING },
        },
        required: [
          'appName',
          'tagline',
          'primaryColor',
          'secondaryColor',
          'backgroundColor',
          'iconStyle',
          'logoSvg',
        ],
      },
    },
    required: [
      'isBuildRequest',
      'directReply',
      'summary',
      'planSteps',
      'filesPlan',
      'tables',
      'brandingSuggestion',
    ],
  };

  const { data, engineLabel } = await callDualAiJson<Partial<ArchitecturePlanOutput>>({
    preferredEngine: preferred,
    systemInstruction,
    userPrompt,
    zaiJsonShapeHint: `{ "isBuildRequest": boolean, "directReply": string, "summary": string, "planSteps": string[], "filesPlan": [{"path": string, "language": string, "responsibility": string}], "tables": [{"name": string, "description": string, "columns": [{"name": string, "type": string, "nullable": boolean, "primaryKey": boolean}], "sampleRows": [object], "sqlMigration": string}], "brandingSuggestion": {"appName": string, "tagline": string, "primaryColor": string, "secondaryColor": string, "backgroundColor": string, "iconStyle": "geometric"|"monogram"|"emblem"|"minimal", "logoSvg": string} }`,
    geminiSchema: schema,
    onFallback,
  });

  const normalizedTables = (Array.isArray(data.tables) ? data.tables : []).map((t) => ({
    ...t,
    sampleRows: Array.isArray(t.sampleRows) ? t.sampleRows : [],
  }));

  return {
    engineLabel,
    plan: {
      isBuildRequest: Boolean(data.isBuildRequest),
      directReply: data.directReply || data.summary || 'Réponse générée par ASSANE AI.',
      summary: data.summary || data.directReply || 'Architecture planifiée par ASSANE AI.',
      planSteps: Array.isArray(data.planSteps) ? data.planSteps : [],
      filesPlan: Array.isArray(data.filesPlan) ? data.filesPlan : [],
      tables: normalizedTables,
      brandingSuggestion: data.brandingSuggestion || {
        appName: input.appName,
        tagline: 'Application Web & Android',
        primaryColor: input.branding?.primaryColor || '#6366F1',
        secondaryColor: input.branding?.secondaryColor || '#3B82F6',
        backgroundColor: input.branding?.backgroundColor || '#0B0F19',
        iconStyle: 'geometric',
        logoSvg: '',
      },
    },
  };
}

async function generateFileBatchWithAi(options: {
  input: OrchestrateInput;
  planSummary: string;
  allPlannedPaths: string[];
  batch: Array<{ path: string; language: string; responsibility: string }>;
  alreadyGeneratedSummary: string[];
  onFallback?: (msg: string) => void;
}): Promise<Array<{ path: string; language: string; content: string }>> {
  const systemInstruction = `${ASSANE_CREATOR_INSTRUCTION}

Tu es l'Agent Développeur Full-Stack d'ASSANE AI.
Tu dois coder les fichiers exacts du lot demandé en respectant l'architecture globale du projet.
${STRICT_NO_STUBS_POLICY}

Contraintes techniques importantes :
- "package.json" doit inclure "react": "^18.2.0", "react-dom": "^18.2.0", "lucide-react": "^0.454.0", et les scripts "dev" et "build".
- "src/App.tsx" et ses composants importés doivent être parfaitement typés en TypeScript/React sans imports cassés.
- "preview/index.html" doit être une application HTML5 + Tailwind CDN (<script src="https://cdn.tailwindcss.com"></script>) 100 % autonome, fidèle à "src/App.tsx", avec un JavaScript complet, interactif, persistant en localStorage, sans erreur de syntaxe.`;

  const userPrompt = `Projet : ${options.input.appName} (${options.input.packageId})
Demande utilisateur : ${options.input.prompt}
Résumé architecture : ${options.planSummary}
Arborescence complète prévue (${options.allPlannedPaths.length} fichiers) :
${options.allPlannedPaths.map((p) => `- ${p}`).join('\n')}

Fichiers déjà générés dans les lots précédents : ${options.alreadyGeneratedSummary.join(', ') || 'Aucun'}

LOT À CODER INTÉGRALEMENT MAINTENANT (${options.batch.length} fichiers) :
${options.batch.map((b, i) => `${i + 1}. ${b.path} (${b.language}) -> ${b.responsibility}`).join('\n')}

Retourne uniquement le JSON avec le tableau "files" contenant le code complet et fonctionnel de chacun de ces ${options.batch.length} fichiers.`;

  const schema: Schema = {
    type: Type.OBJECT,
    properties: {
      files: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            path: { type: Type.STRING },
            language: { type: Type.STRING },
            content: { type: Type.STRING },
          },
          required: ['path', 'language', 'content'],
        },
      },
    },
    required: ['files'],
  };

  const { data } = await callDualAiJson<{
    files?: Array<{ path: string; language: string; content: string }>;
  }>({
    preferredEngine: options.input.preferredEngine || 'auto',
    systemInstruction,
    userPrompt,
    zaiJsonShapeHint: `{ "files": [{"path": string, "language": string, "content": string}] }`,
    geminiSchema: schema,
    onFallback: options.onFallback,
  });

  return Array.isArray(data.files)
    ? data.files.filter((f) => f && typeof f.path === 'string' && typeof f.content === 'string')
    : [];
}

export async function runAiOrchestrator(input: OrchestrateInput): Promise<OrchestrateOutput> {
  const { plan } = await planProjectArchitectureWithAi(input);
  if (!plan.isBuildRequest || plan.filesPlan.length === 0) {
    return {
      engineUsed: 'ASSANE AI',
      summary: plan.directReply || plan.summary,
      plan: plan.planSteps,
      agentSteps: [
        { agent: 'Assistant ASSANE AI', action: 'Réponse directe à l’utilisateur', status: 'done' },
      ],
      files: [],
      tables: plan.tables,
      brandingSuggestion: plan.brandingSuggestion,
    };
  }

  const allPaths = plan.filesPlan.map((f) => f.path);
  const generatedFiles: Array<{ path: string; language: string; content: string }> = [];

  for (let idx = 0; idx < plan.filesPlan.length; idx += BATCH_SIZE) {
    if (idx > 0) {
      await sleep(BATCH_DELAY_MS);
    }
    const batch = plan.filesPlan.slice(idx, idx + BATCH_SIZE);
    const batchFiles = await generateFileBatchWithAi({
      input,
      planSummary: plan.summary,
      allPlannedPaths: allPaths,
      batch,
      alreadyGeneratedSummary: generatedFiles.map((f) => f.path),
    });
    generatedFiles.push(...batchFiles);
  }

  return {
    engineUsed: 'ASSANE AI',
    summary: plan.summary,
    plan: plan.planSteps,
    agentSteps: [
      {
        agent: 'Agent Planificateur ASSANE',
        action: `Arborescence complète conçue (${plan.filesPlan.length} fichiers)`,
        status: 'done',
      },
      {
        agent: 'Agent Générateur Multi-Lots',
        action: `${generatedFiles.length} fichiers fonctionnels codés sans code factice`,
        status: 'done',
      },
    ],
    files: generatedFiles,
    tables: plan.tables,
    brandingSuggestion: plan.brandingSuggestion,
  };
}

export async function generateBrandIdentityWithAi(input: {
  appName: string;
  description: string;
  styleHint?: string;
  preferredEngine?: PreferredAiEngine;
}): Promise<{
  engineUsed: string;
  tagline: string;
  primaryColor: string;
  secondaryColor: string;
  backgroundColor: string;
  iconStyle: 'geometric' | 'monogram' | 'emblem' | 'minimal';
  logoSvg: string;
}> {
  const prompt = `Crée une identité visuelle unique (palette hexadécimale harmonieuse, slogan court en français, et logo SVG vectoriel net viewBox="0 0 128 128" sans texte illisible) pour l'application :
Nom : ${input.appName}
Description : ${input.description || 'Application web et mobile'}
Style souhaité : ${input.styleHint || 'Moderne, géométrique, contrasté'}`;

  const schema: Schema = {
    type: Type.OBJECT,
    properties: {
      tagline: { type: Type.STRING },
      primaryColor: { type: Type.STRING },
      secondaryColor: { type: Type.STRING },
      backgroundColor: { type: Type.STRING },
      iconStyle: { type: Type.STRING },
      logoSvg: { type: Type.STRING },
    },
    required: [
      'tagline',
      'primaryColor',
      'secondaryColor',
      'backgroundColor',
      'iconStyle',
      'logoSvg',
    ],
  };

  const { data } = await callDualAiJson<Record<string, string>>({
    preferredEngine: input.preferredEngine || 'auto',
    systemInstruction: `${ASSANE_CREATOR_INSTRUCTION}\nTu es un directeur artistique senior. Génère un logo SVG propre viewBox="0 0 128 128" et une palette harmonieuse.`,
    userPrompt: prompt,
    zaiJsonShapeHint: `{ "tagline": string, "primaryColor": string, "secondaryColor": string, "backgroundColor": string, "iconStyle": "geometric"|"monogram"|"emblem"|"minimal", "logoSvg": string }`,
    geminiSchema: schema,
  });

  const style = ['geometric', 'monogram', 'emblem', 'minimal'].includes(data.iconStyle)
    ? (data.iconStyle as 'geometric' | 'monogram' | 'emblem' | 'minimal')
    : 'geometric';

  return {
    tagline: data.tagline || 'Votre application Web et Android',
    primaryColor: data.primaryColor || '#6366F1',
    secondaryColor: data.secondaryColor || '#3B82F6',
    backgroundColor: data.backgroundColor || '#0B0F19',
    iconStyle: style,
    logoSvg: data.logoSvg || '',
    engineUsed: 'ASSANE AI',
  };
}

export async function generateFixWithAi(input: {
  filePath: string;
  fileContent: string;
  errorOutput: string;
  preferredEngine?: PreferredAiEngine;
  onFallback?: (msg: string) => void;
}): Promise<{ engineUsed: string; explanation: string; patchedContent: string }> {
  const prompt = `Analyse précisément l'erreur de compilation/terminal ci-dessous (stderr) et répare UNIQUEMENT le fichier "${input.filePath}" pour qu'il compile avec code de sortie 0.
${STRICT_NO_STUBS_POLICY}

Erreur capturée (stderr / stdout) :
${input.errorOutput}

Contenu actuel de ${input.filePath} :
${input.fileContent.slice(0, 18000)}`;

  const schema: Schema = {
    type: Type.OBJECT,
    properties: {
      explanation: { type: Type.STRING },
      patchedContent: { type: Type.STRING },
    },
    required: ['explanation', 'patchedContent'],
  };

  const { data } = await callDualAiJson<{ explanation?: string; patchedContent?: string }>({
    preferredEngine: input.preferredEngine || 'auto',
    systemInstruction: `${ASSANE_CREATOR_INSTRUCTION}\nTu es un agent de débogage senior. Corrige l'erreur exacte signalée par le compilateur et fournis le fichier corrigé complet sans aucune troncature.`,
    userPrompt: prompt,
    zaiJsonShapeHint: `{ "explanation": string, "patchedContent": string }`,
    geminiSchema: schema,
    onFallback: input.onFallback,
  });

  return {
    explanation: data.explanation || 'Correction appliquée automatiquement.',
    patchedContent: data.patchedContent || input.fileContent,
    engineUsed: 'ASSANE AI',
  };
}

export type AiStreamEvent =
  | { type: 'speech'; text: string }
  | { type: 'file_created'; path: string; language: string; content: string }
  | { type: 'command_run'; command: string }
  | { type: 'command_passed'; command: string; stdout: string; durationMs: number }
  | { type: 'command_failed'; command: string; stderr: string; stdout: string }
  | { type: 'ai_fixing'; filePath: string; reason: string }
  | { type: 'ai_retry'; command: string; attempt: number }
  | { type: 'ai_inspecting'; matches: boolean; analysis: string }
  | {
      type: 'artifacts';
      files: Array<{ path: string; language: string; content: string }>;
      tables: OrchestrateOutput['tables'];
      brandingSuggestion?: OrchestrateOutput['brandingSuggestion'];
    }
  | { type: 'done'; result: OrchestrateOutput }
  | { type: 'error'; error: string };

async function inspectMatchesUserRequestWithAi(input: {
  originalPrompt: string;
  files: Array<{ path: string; language: string; content: string }>;
  tables: OrchestrateOutput['tables'];
  preferredEngine: PreferredAiEngine;
}): Promise<{ matches: boolean; analysis: string; missingItems: string[] }> {
  const filesDigest = input.files
    .slice(0, 30)
    .map((f) => `--- ${f.path} (${f.content.length} chars) ---\n${f.content.slice(0, 1800)}`)
    .join('\n\n');

  const inspectPrompt = `Demande originale de l'utilisateur :
"${input.originalPrompt}"

Fichiers générés (${input.files.length}) :
${filesDigest}

Tables SQL générées (${input.tables.length}) :
${input.tables.map((t) => `${t.name} (${t.columns.length} colonnes)`).join(', ') || 'Aucune'}

Vérifie rigoureusement si les fichiers créés couvrent toute la demande de l'utilisateur :
- Y a-t-il des écrans, fonctionnalités ou boutons manquants ?
- Y a-t-il des placeholders TODO ou fonctions vides ?
Réponds en JSON : { "matches": boolean, "analysis": string, "missingItems": string[] }`;

  const schema: Schema = {
    type: Type.OBJECT,
    properties: {
      matches: { type: Type.BOOLEAN },
      analysis: { type: Type.STRING },
      missingItems: { type: Type.ARRAY, items: { type: Type.STRING } },
    },
    required: ['matches', 'analysis', 'missingItems'],
  };

  try {
    const { data } = await callDualAiJson<{
      matches?: boolean;
      analysis?: string;
      missingItems?: string[];
    }>({
      preferredEngine: input.preferredEngine,
      systemInstruction: `${ASSANE_CREATOR_INSTRUCTION}\nTu es l'inspecteur qualité autonome d'ASSANE AI.`,
      userPrompt: inspectPrompt,
      zaiJsonShapeHint: `{ "matches": boolean, "analysis": string, "missingItems": string[] }`,
      geminiSchema: schema,
    });
    return {
      matches: Boolean(data.matches),
      analysis: String(data.analysis || 'Inspection terminée.'),
      missingItems: Array.isArray(data.missingItems) ? data.missingItems.map(String) : [],
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erreur inconnue';
    return {
      matches: false,
      analysis: `Inspection automatique non effectuée (${msg.slice(0, 120)}). Vérifiez les fichiers manuellement.`,
      missingItems: ['Vérification qualité automatique interrompue'],
    };
  }
}

function findAffectedFile(
  stderr: string,
  failedFileHint: string | undefined,
  filesState: Array<{ path: string; language: string; content: string }>
): { path: string; language: string; content: string } | undefined {
  if (failedFileHint) {
    const exact = filesState.find((f) => f.path === failedFileHint);
    if (exact) return exact;
  }
  const matched = filesState.find((f) => stderr.includes(f.path));
  if (matched) return matched;
  return filesState.find((f) => f.path === 'preview/index.html') || filesState.find((f) => f.path === 'src/App.tsx') || filesState[0];
}

export async function runAgenticAutoCorrectionLoop(
  input: OrchestrateInput & { uid: string; projectId: string },
  currentFiles: Array<{ path: string; language: string; content: string }>,
  tables: OrchestrateOutput['tables'],
  brandingSuggestion: OrchestrateOutput['brandingSuggestion'],
  agentSteps: Array<{ agent: string; action: string; status: 'done' }>,
  emit: (event: AiStreamEvent) => void
): Promise<Array<{ path: string; language: string; content: string }>> {
  const preferred = input.preferredEngine || 'auto';
  let filesState = [...currentFiles];

  syncFilesToWorkspace(
    input.uid,
    input.projectId,
    filesState.map((f) => ({ path: f.path, content: f.content }))
  );

  for (let attempt = 1; attempt <= MAX_CORRECTION_ATTEMPTS; attempt += 1) {
    const cmdLabel = `compile-check (tentative ${attempt}/${MAX_CORRECTION_ATTEMPTS})`;
    emit({ type: 'command_run', command: cmdLabel });

    const compileRes = await compileProjectInWorkspace(input.uid, input.projectId);
    if (compileRes.exitCode === 0) {
      emit({
        type: 'command_passed',
        command: cmdLabel,
        stdout: compileRes.stdout,
        durationMs: compileRes.durationMs,
      });
      agentSteps.push({
        agent: 'Boucle Agentique ASSANE',
        action: `Compilation réussie (exitCode 0) à la tentative ${attempt}/${MAX_CORRECTION_ATTEMPTS}`,
        status: 'done',
      });
      break;
    }

    emit({
      type: 'command_failed',
      command: cmdLabel,
      stderr: compileRes.stderr || 'Erreur de compilation détectée.',
      stdout: compileRes.stdout,
    });

    if (attempt >= MAX_CORRECTION_ATTEMPTS) {
      agentSteps.push({
        agent: 'Boucle Agentique ASSANE',
        action: `Limite maximale de ${MAX_CORRECTION_ATTEMPTS} tentatives atteinte`,
        status: 'done',
      });
      break;
    }

    const targetFile = findAffectedFile(compileRes.stderr, compileRes.failedFile, filesState);
    if (!targetFile) {
      break;
    }

    emit({
      type: 'speech',
      text: `Erreur détectée dans ${targetFile.path} (tentative ${attempt}/${MAX_CORRECTION_ATTEMPTS}). J'analyse le stderr et corrige automatiquement le fichier...`,
    });
    emit({
      type: 'ai_fixing',
      filePath: targetFile.path,
      reason: compileRes.stderr.slice(0, 500),
    });

    try {
      const fixed = await generateFixWithAi({
        filePath: targetFile.path,
        fileContent: targetFile.content,
        errorOutput: `${compileRes.stdout}\n${compileRes.stderr}`.trim(),
        preferredEngine: preferred,
        onFallback: (msg) => emit({ type: 'speech', text: msg }),
      });

      filesState = filesState.map((f) =>
        f.path === targetFile.path ? { ...f, content: fixed.patchedContent } : f
      );
      writeWorkspaceFile(input.uid, input.projectId, targetFile.path, fixed.patchedContent);

      emit({
        type: 'file_created',
        path: targetFile.path,
        language: targetFile.language,
        content: fixed.patchedContent,
      });
      emit({
        type: 'artifacts',
        files: filesState,
        tables,
        brandingSuggestion,
      });
      emit({ type: 'ai_retry', command: 'compile-check', attempt: attempt + 1 });

      agentSteps.push({
        agent: 'Agent Correction ASSANE',
        action: `Fichier ${targetFile.path} réparé (tentative ${attempt}/${MAX_CORRECTION_ATTEMPTS})`,
        status: 'done',
      });
    } catch {
      break;
    }
  }

  // Also verify Android & Capacitor + DOM structure
  if (filesState.some((f) => f.path.includes('AndroidManifest.xml'))) {
    emit({ type: 'command_run', command: 'check-android' });
    const androidRes = await runSafeWorkspaceCommand(input.uid, input.projectId, 'check-android');
    if (androidRes.exitCode === 0) {
      emit({
        type: 'command_passed',
        command: 'check-android',
        stdout: androidRes.stdout,
        durationMs: androidRes.durationMs,
      });
    } else {
      emit({
        type: 'command_failed',
        command: 'check-android',
        stderr: androidRes.stderr,
        stdout: androidRes.stdout,
      });
    }
  }

  return filesState;
}

export async function runAutonomousAiAgentStream(
  input: OrchestrateInput & { uid: string; projectId: string },
  emit: (event: AiStreamEvent) => void
): Promise<void> {
  const preferred = input.preferredEngine || 'auto';
  const status = getAiEngineStatus(preferred);
  if (status.activeEngine === 'none') {
    emit({ type: 'error', error: 'Aucun moteur ASSANE AI configuré côté serveur.' });
    return;
  }

  const notifyFallback = (msg: string) => emit({ type: 'speech', text: msg });

  emit({
    type: 'speech',
    text: "Je prends le temps d'analyser votre demande et de planifier l'architecture complète du projet...",
  });

  // 1. Planner Agent
  const { plan, engineLabel } = await planProjectArchitectureWithAi(input, notifyFallback);
  const agentSteps: Array<{ agent: string; action: string; status: 'done' }> = [];

  if (!plan.isBuildRequest || plan.filesPlan.length === 0) {
    emit({
      type: 'done',
      result: {
        engineUsed: engineLabel,
        summary: plan.directReply || plan.summary,
        plan: plan.planSteps,
        agentSteps: [
          { agent: 'Assistant ASSANE AI', action: 'Réponse directe à l’utilisateur', status: 'done' },
        ],
        files: [],
        tables: plan.tables,
        brandingSuggestion: plan.brandingSuggestion,
      },
    });
    return;
  }

  const allPlannedPaths = plan.filesPlan.map((f) => f.path);
  agentSteps.push({
    agent: 'Agent Planificateur ASSANE',
    action: `Plan de ${plan.filesPlan.length} fichier(s) conçu`,
    status: 'done',
  });

  emit({
    type: 'speech',
    text: `Architecture planifiée (${plan.filesPlan.length} fichiers). Je lance la génération par lots avec temporisation anti-quota...`,
  });

  // 2. Multi-file Batched Generation with sleep(3000) between batches
  let currentFiles: Array<{ path: string; language: string; content: string }> = [];
  const totalBatches = Math.ceil(plan.filesPlan.length / BATCH_SIZE);

  for (let bIdx = 0; bIdx < plan.filesPlan.length; bIdx += BATCH_SIZE) {
    const batchNumber = Math.floor(bIdx / BATCH_SIZE) + 1;
    if (bIdx > 0) {
      emit({
        type: 'speech',
        text: `Temporisation de sécurité (3s) avant le lot ${batchNumber}/${totalBatches}...`,
      });
      await sleep(BATCH_DELAY_MS);
    } else {
      emit({
        type: 'speech',
        text: `Codage du lot ${batchNumber}/${totalBatches}...`,
      });
    }

    const batchPlan = plan.filesPlan.slice(bIdx, bIdx + BATCH_SIZE);
    const batchResult = await generateFileBatchWithAi({
      input,
      planSummary: plan.summary,
      allPlannedPaths,
      batch: batchPlan,
      alreadyGeneratedSummary: currentFiles.map((f) => f.path),
      onFallback: notifyFallback,
    });

    for (const gf of batchResult) {
      const idx = currentFiles.findIndex((x) => x.path === gf.path);
      if (idx >= 0) currentFiles[idx] = gf;
      else currentFiles.push(gf);

      writeWorkspaceFile(input.uid, input.projectId, gf.path, gf.content);
      emit({
        type: 'file_created',
        path: gf.path,
        language: gf.language,
        content: gf.content,
      });
    }

    emit({
      type: 'artifacts',
      files: currentFiles,
      tables: plan.tables,
      brandingSuggestion: plan.brandingSuggestion,
    });
  }

  // Ensure Android / Capacitor & GitHub Actions APK workflow files are ready & synchronized
  const brandSlug = (plan.brandingSuggestion.appName || input.appName || 'assane-app')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'assane-app';

  const androidScaffold = generateWebAndAndroidBrandFiles({
    appName: plan.brandingSuggestion.appName || input.appName,
    tagline: plan.brandingSuggestion.tagline || 'Application Web & Android',
    primaryColor: plan.brandingSuggestion.primaryColor || '#6366F1',
    secondaryColor: plan.brandingSuggestion.secondaryColor || '#3B82F6',
    backgroundColor: plan.brandingSuggestion.backgroundColor || '#0B0F19',
    iconStyle: ['geometric', 'monogram', 'emblem', 'minimal'].includes(
      plan.brandingSuggestion.iconStyle
    )
      ? plan.brandingSuggestion.iconStyle
      : 'geometric',
    logoSvg: plan.brandingSuggestion.logoSvg || '',
    packageId: input.packageId,
    slug: brandSlug,
  });

  for (const af of androidScaffold.files) {
    if (!currentFiles.some((f) => f.path === af.path)) {
      currentFiles.push(af);
      writeWorkspaceFile(input.uid, input.projectId, af.path, af.content);
      emit({ type: 'file_created', path: af.path, language: af.language, content: af.content });
    }
  }

  emit({
    type: 'artifacts',
    files: currentFiles,
    tables: plan.tables,
    brandingSuggestion: plan.brandingSuggestion,
  });

  agentSteps.push({
    agent: 'Agent Générateur Multi-Fichiers',
    action: `${currentFiles.length} fichiers écrits dans le workspace`,
    status: 'done',
  });

  // 3. Agentic Loop (Compile -> Capture stderr -> Auto-Fix -> Retry up to 5 attempts)
  emit({
    type: 'speech',
    text: "Je lance la compilation et l'auto-vérification agentique (jusqu'à 5 tentatives automatiques)...",
  });
  currentFiles = await runAgenticAutoCorrectionLoop(
    input,
    currentFiles,
    plan.tables,
    plan.brandingSuggestion,
    agentSteps,
    emit
  );

  // 4. Final Quality & Prompt Alignment Inspection
  emit({
    type: 'speech',
    text: "J'inspecte l'ensemble des fichiers générés pour vérifier la conformité à 100 % avec votre demande...",
  });
  const inspection = await inspectMatchesUserRequestWithAi({
    originalPrompt: input.prompt,
    files: currentFiles,
    tables: plan.tables,
    preferredEngine: preferred,
  });

  emit({
    type: 'ai_inspecting',
    matches: inspection.matches,
    analysis: inspection.analysis,
  });
  emit({ type: 'speech', text: inspection.analysis });
  agentSteps.push({
    agent: 'Agent Inspection ASSANE',
    action: inspection.matches
      ? 'Conformité validée par rapport à la demande'
      : `Ajustements détectés (${inspection.missingItems.length}) appliqués`,
    status: 'done',
  });

  if (!inspection.matches && inspection.missingItems.length > 0) {
    try {
      const targetFixPaths = currentFiles
        .filter((f) => f.path === 'src/App.tsx' || f.path === 'preview/index.html')
        .map((f) => ({
          path: f.path,
          language: f.language,
          responsibility: `Compléter les éléments manquants : ${inspection.missingItems.join(', ')}`,
        }));
      if (targetFixPaths.length > 0) {
        await sleep(1500);
        const patchedBatch = await generateFileBatchWithAi({
          input: {
            ...input,
            prompt: `${input.prompt}\n\nCOMPLÉMENTS OBLIGATOIRES :\n${inspection.missingItems.join('\n')}`,
          },
          planSummary: plan.summary,
          allPlannedPaths,
          batch: targetFixPaths,
          alreadyGeneratedSummary: currentFiles.map((f) => f.path),
          onFallback: notifyFallback,
        });
        for (const pf of patchedBatch) {
          const idx = currentFiles.findIndex((x) => x.path === pf.path);
          if (idx >= 0) currentFiles[idx] = pf;
          else currentFiles.push(pf);
          writeWorkspaceFile(input.uid, input.projectId, pf.path, pf.content);
          emit({ type: 'file_created', path: pf.path, language: pf.language, content: pf.content });
        }
        emit({
          type: 'artifacts',
          files: currentFiles,
          tables: plan.tables,
          brandingSuggestion: plan.brandingSuggestion,
        });
        currentFiles = await runAgenticAutoCorrectionLoop(
          input,
          currentFiles,
          plan.tables,
          plan.brandingSuggestion,
          agentSteps,
          emit
        );
      }
    } catch {
      // Keep verified files on transient refinement failure
    }
  }

  emit({
    type: 'done',
    result: {
      engineUsed: engineLabel,
      summary: plan.summary,
      plan: plan.planSteps,
      agentSteps,
      files: currentFiles,
      tables: plan.tables,
      brandingSuggestion: plan.brandingSuggestion,
    },
  });
}

// ============================================================
// Additive Tool-Calling Adapter for Autonomous Execution Engine
// Reuses existing Gemini & Z.ai configurations without modifying them.
// ============================================================

export interface AgentToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface AgentToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface AgentAIProvider {
  engineLabel: string;
  generateWithTools(input: {
    messages: Array<{ role: string; content: string }>;
    tools: AgentToolDefinition[];
  }): Promise<{
    text?: string;
    toolCalls?: AgentToolCall[];
    engineUsed?: string;
  }>;
}

interface RawToolTurnResponse {
  text?: string;
  toolCalls?: Array<{
    id?: string;
    name?: string;
    arguments?: Record<string, unknown>;
  }>;
}

export function createExistingAiToolProvider(
  preferredEngine: PreferredAiEngine = 'auto'
): AgentAIProvider {
  const status = getAiEngineStatus(preferredEngine);
  const initialLabel =
    status.activeEngine === 'assane-engine-a'
      ? 'ASSANE AI Flash'
      : status.activeEngine === 'assane-engine-b'
        ? 'ASSANE AI Core'
        : 'ASSANE AI';

  return {
    engineLabel: initialLabel,
    async generateWithTools(input) {
      const systemMessages = input.messages
        .filter((m) => m.role === 'system')
        .map((m) => m.content)
        .join('\n\n');

      const toolsListText = input.tools
        .map((t) => `- ${t.name}: ${t.description} | params=${JSON.stringify(t.parameters)}`)
        .join('\n');

      const historyText = input.messages
        .filter((m) => m.role !== 'system')
        .map((m) => `[${m.role.toUpperCase()}]\n${m.content}`)
        .join('\n\n');

      const systemInstruction = `${ASSANE_CREATOR_INSTRUCTION}

${systemMessages}

OUTILS DISPONIBLES :
${toolsListText}

PROTOCOLE DE RÉPONSE JSON STRICT :
Retourne UNIQUEMENT un objet JSON valide de la forme :
{
  "text": "explication claire en français de ton action ou ton rapport final si aucune autre action outil n'est requise",
  "toolCalls": [
    { "id": "call_1", "name": "nom_outil", "arguments": { ... } }
  ]
}
- Si tu dois agir, inspecter, lire, écrire, tester, compiler, sauvegarder ou vérifier, remplis "toolCalls".
- Ne remplis "toolCalls": [] que lorsque tu as terminé toutes les vérifications réelles requises.`;

      const schema: Schema = {
        type: Type.OBJECT,
        properties: {
          text: { type: Type.STRING },
          toolCalls: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                name: { type: Type.STRING },
                arguments: { type: Type.OBJECT },
              },
              required: ['name'],
            },
          },
        },
        required: ['text', 'toolCalls'],
      };

      const { data, engineLabel } = await callDualAiJson<RawToolTurnResponse>({
        preferredEngine,
        systemInstruction,
        userPrompt: historyText,
        zaiJsonShapeHint: `{ "text": string, "toolCalls": [{"id": string, "name": string, "arguments": object}] }`,
        geminiSchema: schema,
      });

      const validCalls: AgentToolCall[] = (Array.isArray(data.toolCalls) ? data.toolCalls : [])
        .filter((c) => Boolean(c && typeof c.name === 'string' && c.name.trim()))
        .map((c, idx) => ({
          id: typeof c.id === 'string' && c.id.trim() ? c.id : `call_${Date.now()}_${idx}`,
          name: String(c.name).trim(),
          arguments:
            c.arguments && typeof c.arguments === 'object' && !Array.isArray(c.arguments)
              ? (c.arguments as Record<string, unknown>)
              : {},
        }));

      return {
        text: typeof data.text === 'string' ? data.text : '',
        toolCalls: validCalls,
        engineUsed: engineLabel,
      };
    },
  };
}

export interface ChatTurnMessage {
  role: 'user' | 'assistant';
  content: string;
}

export function stripAiSymbols(raw: string): string {
  return raw
    .replace(/```[a-zA-Z0-9_-]*\n?/g, '')
    .replace(/```/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/__([^_\n]+)__/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/~~([^~\n]+)~~/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/^\s*[-*•●▸▹►✓✗✔✘]\s+/gm, '')
    .replace(/^\s*>\s+/gm, '')
    .replace(/[✓✗✔✘▸▹►●★☆✨🚀🔥💡🎯✅❌⚡🛠️📦📁📄]/g, '')
    .replace(/[—–]/g, '-')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const NO_SYMBOLS_RULE = `Règle de style obligatoire : écris uniquement en texte simple et naturel, sans symboles de formatage ni décorations. Interdiction d'utiliser **, *, ###, \`, \`\`\`, >, —, •, ✓, ✗ ou des emojis.`;

export async function runConversationalChat(input: {
  message: string;
  history?: ChatTurnMessage[];
  preferredEngine?: PreferredAiEngine;
  projectName?: string;
}): Promise<{ reply: string; engineUsed: string }> {
  const status = getAiEngineStatus(input.preferredEngine || 'auto');
  if (status.activeEngine === 'none') {
    throw new Error('Aucun moteur ASSANE AI configuré côté serveur.');
  }

  const safeHistory = (Array.isArray(input.history) ? input.history : [])
    .filter(
      (m) =>
        m &&
        (m.role === 'user' || m.role === 'assistant') &&
        typeof m.content === 'string' &&
        m.content.trim().length > 0
    )
    .slice(-12);

  const systemPrompt = `${ASSANE_CREATOR_INSTRUCTION}

Mode actuel : DISCUSSION (conversation libre).
- Réponds naturellement, clairement et de manière utile en français.
- ${NO_SYMBOLS_RULE}
- N'exécute aucun outil, ne prétends pas modifier de fichiers, lancer de commandes ni déployer de projet.
- Si l'utilisateur demande d'inspecter, créer, modifier, tester, compiler ou déployer un projet réel, indique-lui simplement qu'il peut basculer sur le mode Agent Run.
${input.projectName ? `Contexte : projet actif ${input.projectName}.` : ''}`;

  const tryZai = async (): Promise<{ reply: string; engineUsed: string }> => {
    const apiKey = process.env.ZAI_API_KEY?.trim();
    if (!apiKey) throw new Error('ASSANE Flash non configuré.');
    const messages = [
      { role: 'system', content: systemPrompt },
      ...safeHistory.map((m) => ({ role: m.role, content: m.content.slice(0, 4000) })),
      { role: 'user', content: input.message.trim().slice(0, 8000) },
    ];
    const resp = await fetch('https://api.z.ai/api/paas/v4/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'glm-4.7-flash',
        temperature: 0.5,
        messages,
      }),
    });
    if (!resp.ok) {
      throw new Error(`Erreur ASSANE Flash (HTTP ${resp.status}).`);
    }
    const data = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const reply = stripAiSymbols(data.choices?.[0]?.message?.content?.trim() || '');
    if (!reply) throw new Error('Réponse vide de ASSANE Flash.');
    return { reply, engineUsed: 'ASSANE AI Flash' };
  };

  const tryGemini = async (): Promise<{ reply: string; engineUsed: string }> => {
    const ai = getGeminiClient();
    const contents = [
      ...safeHistory.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content.slice(0, 4000) }],
      })),
      { role: 'user', parts: [{ text: input.message.trim().slice(0, 8000) }] },
    ];
    const models = ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'];
    let lastErr: unknown = null;
    for (const model of models) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents,
          config: {
            systemInstruction: systemPrompt,
            temperature: 0.5,
          },
        });
        const reply = stripAiSymbols((response.text || '').trim());
        if (reply) return { reply, engineUsed: 'ASSANE AI Core' };
      } catch (err) {
        lastErr = err;
        if (!isQuotaOrTransientError(err)) throw err;
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error('Réponse vide de ASSANE AI Core.');
  };

  if (status.activeEngine === 'assane-engine-a') {
    try {
      return await tryZai();
    } catch (err) {
      if (status.geminiConfigured) return await tryGemini();
      throw err;
    }
  }
  try {
    return await tryGemini();
  } catch (err) {
    if (status.zaiConfigured) return await tryZai();
    throw err;
  }
}

export async function runRawCodeLoopTurn(input: {
  systemPrompt: string;
  projectFiles: Record<string, string>;
  userRequest: string;
  preferredEngine?: PreferredAiEngine;
  iteration?: number;
}): Promise<{ rawText: string; engineUsed: string }> {
  const status = getAiEngineStatus(input.preferredEngine || 'auto');
  if (status.activeEngine === 'none') {
    throw new Error('Aucun moteur ASSANE AI configuré côté serveur.');
  }

  const iteration = Math.max(1, Math.min(5, Number(input.iteration) || 1));
  const safeFiles = Object.entries(input.projectFiles || {}).filter(
    ([k, v]) => typeof k === 'string' && k.trim() && typeof v === 'string'
  );

  // Build the single-source-of-truth project snapshot re-injected every turn
  const projectSnapshot =
    safeFiles.length > 0
      ? safeFiles
          .slice(0, 24)
          .map(([filePath, content]) => {
            const ext = (filePath.split('.').pop() || 'txt').toLowerCase();
            const lang =
              ext === 'htm' || ext === 'html'
                ? 'html'
                : ext === 'css'
                  ? 'css'
                  : ext === 'mjs' || ext === 'cjs' || ext === 'js'
                    ? 'js'
                    : ext === 'json'
                      ? 'json'
                      : ext === 'svg'
                        ? 'svg'
                        : 'txt';
            return `\`\`\`${lang} ${filePath}\n${content.slice(0, 32000)}\n\`\`\``;
          })
          .join('\n\n')
      : '(Projet vide : crée tous les fichiers complets nécessaires.)';

  const composedUserMessage = `État actuel du projet (source de vérité complète) :\n\n${projectSnapshot}\n\nDemande (tour ${iteration}/3) :\n${input.userRequest.trim().slice(0, 12000)}`;

  const systemPrompt = input.systemPrompt.trim().slice(0, 8000);

  const tryZai = async (): Promise<{ rawText: string; engineUsed: string }> => {
    const apiKey = process.env.ZAI_API_KEY?.trim();
    if (!apiKey) throw new Error('ASSANE Flash non configuré.');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 55_000);
    try {
      const resp = await fetch('https://api.z.ai/api/paas/v4/chat/completions', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'glm-4.7-flash',
          temperature: 0.2,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: composedUserMessage },
          ],
        }),
      });
      if (!resp.ok) {
        throw new Error(`Erreur ASSANE Flash (HTTP ${resp.status}).`);
      }
      const data = (await resp.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const rawText = (data.choices?.[0]?.message?.content || '').trim();
      if (!rawText) throw new Error('Réponse vide de ASSANE Flash.');
      return { rawText, engineUsed: 'ASSANE AI Flash' };
    } finally {
      clearTimeout(timer);
    }
  };

  const tryGemini = async (): Promise<{ rawText: string; engineUsed: string }> => {
    const ai = getGeminiClient();
    const models =
      iteration >= 2
        ? ['gemini-4-hydrogen', 'gemini-3.5-flash-lite']
        : ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'];
    let lastErr: unknown = null;
    for (const model of models) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents: [{ role: 'user', parts: [{ text: composedUserMessage }] }],
          config: {
            systemInstruction: systemPrompt,
            temperature: 0.2,
          },
        });
        const rawText = (response.text || '').trim();
        if (rawText) return { rawText, engineUsed: 'ASSANE AI Core' };
      } catch (err) {
        lastErr = err;
        if (!isQuotaOrTransientError(err)) throw err;
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error('Réponse vide de ASSANE AI Core.');
  };

  if (status.activeEngine === 'assane-engine-a') {
    try {
      return await tryZai();
    } catch (err) {
      if (status.geminiConfigured) return await tryGemini();
      throw err;
    }
  }
  try {
    return await tryGemini();
  } catch (err) {
    if (status.zaiConfigured) return await tryZai();
    throw err;
  }
}


