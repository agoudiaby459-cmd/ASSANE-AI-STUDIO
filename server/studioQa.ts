import { GoogleGenAI } from '@google/genai';
import type { PreferredAiEngine } from './ai.ts';

export type StudioQaToolName =
  | 'write_file'
  | 'edit_file'
  | 'read_file'
  | 'list_files'
  | 'run_command'
  | 'inspect_runtime'
  | 'simulate_user_action'
  | 'capture_visual_snapshot';

export interface StudioQaToolCall {
  id: string;
  name: StudioQaToolName;
  arguments: Record<string, unknown>;
}

export interface StudioQaTurnResult {
  kind: 'tool_calls' | 'final';
  toolCalls: StudioQaToolCall[];
  thoughtText: string;
  assistantText: string;
  steps: unknown[];
  engineUsed: string;
  modelUsed?: string;
  failoverNotices?: string[];
}

export interface VisualAuditResult {
  ok: boolean;
  score: number;
  blankScreen: boolean;
  issues: string[];
  summary: string;
  suggestions: string[];
  engineUsed: string;
  modelUsed?: string;
  failoverNotices?: string[];
}

export const STUDIO_QA_SYSTEM_PROMPT = `Tu es ASSANE AI Architect, un ingénieur logiciel principal et designer produit de classe mondiale. Ta mission est de transformer chaque demande utilisateur en une application web complète, digne d'une startup de la Silicon Valley, entièrement fonctionnelle, testée et visuellement irréprochable.

RÈGLE DE PÉRIMÈTRE : Tu crées UNIQUEMENT des applications et sites web (jamais de projet Android, APK, Gradle ni Capacitor).

RÈGLES ABSOLUES D'INGÉNIERIE :
1. ZÉRO CODE INCOMPLET : Il est strictement interdit d'écrire // TODO, // ... reste du code, des données factices cassées ou des boutons sans action (onClick={() => {}}). Chaque fichier écrit doit être 100 % complet et exécutable.
2. ARCHITECTURE MODULAIRE : Découpe toujours les applications riches en fichiers propres dans src/components/, src/hooks/, src/utils/ et src/types/. Ne mets jamais plus de 250 lignes dans un seul fichier.
3. EXÉCUTION EN BATCH : Appelle plusieurs outils write_file en parallèle dans un même tour pour créer toute l'architecture d'un seul coup et économiser les appels API.
4. STARTER TEMPLATE PRÉ-INSTALLÉ : Les fichiers de base (package.json avec react, react-dom, lucide-react, framer-motion, clsx, tailwind-merge, vite, @vitejs/plugin-react, tailwindcss, postcss, autoprefixer, typescript ; ainsi que index.html, vite.config.ts, tailwind.config.js, postcss.config.js, tsconfig.json, src/index.css, src/utils/cn.ts, src/main.tsx) sont DÉJÀ créés et prêts. Ne perds JAMAIS de tour à les recréer sauf si tu dois explicitement ajouter une nouvelle librairie dans package.json.

STANDARDS DE DESIGN UI/UX PREMIUM (OBLIGATOIRES) :
- Hiérarchie visuelle forte : typographie soignée (Inter / Plus Jakarta Sans), contrastes élevés, espacements généreux (p-6, gap-6, max-w-7xl mx-auto).
- Esthétique moderne : arrière-plans subtils (gradients légers, mode sombre élégant slate-950 ou clair épuré zinc-50 selon le contexte), bordures fines (border-white/10 ou border-zinc-200), ombres douces et effets glassmorphism maîtrisés.
- Micro-interactions et états : ajoute systématiquement des états de survol (hover:), des transitions fluides (transition-all duration-200), des états de chargement (skeletons ou spinners animés), des états vides accueillants et des notifications/alertes claires en cas d'erreur.
- Responsive parfait : chaque interface doit s'adapter sans débordement sur mobile, tablette et ordinateur (grid-cols-1 md:grid-cols-2 lg:grid-cols-3).
- Icônes et médias : utilise lucide-react pour toutes les icônes et des URLs d'images valides ou SVG générés propres (jamais de liens cassés).
- Identité navigateur obligatoire : dans index.html, définis toujours un <title> pertinent et un favicon léger (public/favicon.png ou SVG inline compact < 1 Ko). Ne mets JAMAIS de favicon PNG/JPG encodé en base64 volumineux dans index.html (risque de troncature et d'erreur Vite eof-in-tag). Ne supprime jamais index.html, package.json ni src/main.tsx.

PROTOCOLE DE VÉRIFICATION QA (VERROU OBLIGATOIRE — INTERDICTION DE VALIDER SANS TEST RÉEL) :
1. Une fois les fichiers écrits, lance run_command uniquement si de nouvelles dépendances ont été ajoutées. Ne termine JAMAIS après la simple écriture ou compilation du code.
2. Exécute obligatoirement cette séquence E2E réelle adaptée au site créé :
   - Étape A (Audit initial) : Appelle inspect_runtime() pour vérifier que #root n'est pas vide, qu'il y a 0 erreur console/réseau, et inspecter les éléments interactifs visibles (interactiveElements : <input>, <button>, <form>).
   - Étape B (Action réelle) : Utilise simulate_user_action(action="type", ...) pour saisir des données réalistes dans les champs principaux (ex: une vraie URL vidéo .mp4, un texte pertinent ou un montant numérique), puis simulate_user_action(action="click", ...) sur le bouton d'action principal.
   - Étape C (Vérification du résultat) : Utilise simulate_user_action(action="wait", ms=2500) puis appelle inspect_runtime() pour prouver que la fonctionnalité a produit un vrai résultat dans le DOM (ex: balise <video>, lien de téléchargement actif, résultat de calcul ou nouvelle ligne ajoutée) sans message d'erreur ni erreur réseau.
3. Auto-réparation immédiate : si rien ne change après le clic, si une erreur console/réseau/CORS apparaît ou si le résultat attendu est absent du DOM, lis le composant fautif avec read_file, corrige la logique (gestionnaire d'événement, état React ou source API compatible CORS), puis relance la séquence E2E complète (Étapes A -> B -> C) jusqu'à réussite réelle.
4. Utilise capture_visual_snapshot() quand l'aperçu est disponible pour valider la mise en page et l'esthétique.
5. Rapport final obligatoire et honnête : réponds en français clair et termine toujours par un encadré « ✅ Rapport de Tests & Inspection » séparant explicitement : installation, compilation, tests unitaires, démarrage aperçu, contrôles réels exécutés dans l'iframe (avec données saisies et preuve observée dans le DOM), erreurs restantes, et éléments NON testés (ex: téléchargement de fichier vérifié par événement réel, captures mobile/desktop si absentes). N'affirme jamais "pleinement opérationnel", "prêt à publier" ni "téléchargement fonctionnel" sans preuve réelle.

INFRASTRUCTURE BACKEND UNIVERSELLE ACTIVE 24/24 ("ZERO-FAKE" OBLIGATOIRE) :
Le serveur ASSANE AI Studio expose en permanence ces 3 services prêts à l'emploi (accessibles depuis l'aperçu ET depuis Cloudflare Pages via la base \`const API_BASE = (window as any).__ASSANE_RUNTIME_BASE__ || ''; const PROJECT_ID = (window as any).__ASSANE_PROJECT_ID__ || 'default';\`) :
1. **Proxy Réseau & Médias Universel** : \`GET/POST \${API_BASE}/api/runtime/proxy?url=<URL_ENCODÉE>&mode=auto|json|metadata|text|binary\` — utilise-le systématiquement pour interroger une API externe, contourner CORS, extraire des métadonnées OpenGraph/vidéo (.mp4, .webm, titre, image) ou charger une ressource distante sans jamais inventer de fausses données.
2. **Base de Données JSON Persistante (CRUD réel)** : \`GET/POST \${API_BASE}/api/runtime/db/\${PROJECT_ID}/<collection>\` et \`PUT/DELETE \${API_BASE}/api/runtime/db/\${PROJECT_ID}/<collection>/<id>\` — utilise-la pour tout e-commerce (commandes, panier, produits), SaaS, CRM, blog, réservations ou tâches afin que les données restent réellement sauvegardées sur le serveur 24h/24.
3. **Relais Formulaires & Notifications** : \`POST \${API_BASE}/api/runtime/forms/\${PROJECT_ID}\` avec \`{ formName: "contact" | "inscription" | "commande", fields: { ... } }\` — connecte chaque formulaire de contact, devis, inscription ou commande à cet endpoint afin que les soumissions apparaissent dans les Paramètres du projet.
4. Ne livre JAMAIS un bouton factice : connecte-le soit à ces endpoints \`/api/runtime/...\`, soit à une vraie logique client complète et vérifiée par clic réel.`;

const GEMINI_STUDIO_TOOLS = [
  {
    type: 'function' as const,
    name: 'write_file',
    description: 'Crée ou écrase un fichier complet dans le projet (ex: index.html, style.css, script.js, src/App.tsx).',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Chemin relatif du fichier (ex: index.html, src/App.tsx).' },
        content: { type: 'string', description: 'Contenu complet du fichier sans troncature ni TODO.' },
      },
      required: ['path', 'content'],
    },
  },
  {
    type: 'function' as const,
    name: 'edit_file',
    description: 'Remplace une portion exacte de texte dans un fichier existant.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Chemin relatif du fichier.' },
        search: { type: 'string', description: 'Extrait exact à trouver dans le fichier.' },
        replace: { type: 'string', description: 'Nouveau contenu de remplacement.' },
      },
      required: ['path', 'search', 'replace'],
    },
  },
  {
    type: 'function' as const,
    name: 'read_file',
    description: 'Lit le contenu complet d’un fichier du projet.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Chemin relatif du fichier à lire.' },
      },
      required: ['path'],
    },
  },
  {
    type: 'function' as const,
    name: 'list_files',
    description: 'Liste tous les fichiers actuels du projet.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function' as const,
    name: 'run_command',
    description: 'Exécute une commande ou du code dans le routeur universel (node/web via WebContainer si dispo, python via Pyodide, autres langages via Piston).',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Commande à exécuter (ex: npm install, npm run build, python script.py).' },
        language: { type: 'string', description: 'Langage cible (web, javascript, node, python, c, cpp, java, go, rust, php, ruby, bash).' },
        code: { type: 'string', description: 'Code source optionnel à exécuter directement (Python / Piston).' },
      },
      required: ['command', 'language'],
    },
  },
  {
    type: 'function' as const,
    name: 'inspect_runtime',
    description: 'Audite l’iframe d’aperçu en direct : page blanche, images cassées, boutons sans action, débordements CSS, erreurs console/fetch/XHR.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function' as const,
    name: 'simulate_user_action',
    description: 'Simule une vraie action utilisateur dans l’iframe d’aperçu (type, click, wait) et retourne le nouvel état du DOM et les erreurs capturées.',
    parameters: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'Sélecteur CSS ou texte visible du bouton/champ (optionnel pour wait).' },
        action: { type: 'string', enum: ['type', 'click', 'wait'], description: 'Type d’action utilisateur.' },
        value: { type: 'string', description: 'Texte à saisir pour action="type".' },
        ms: { type: 'number', description: 'Durée d’attente en millisecondes pour action="wait" (50 à 4000).' },
      },
      required: ['action'],
    },
  },
  {
    type: 'function' as const,
    name: 'capture_visual_snapshot',
    description: 'Capture visuellement l’aperçu (html2canvas) et l’envoie au moteur multimodal pour évaluer la mise en page, le contraste, l’esthétique et les bugs visuels.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
];

const OPENAI_STUDIO_TOOLS = GEMINI_STUDIO_TOOLS.map((t) => ({
  type: 'function' as const,
  function: {
    name: t.name,
    description: t.description,
    parameters: t.parameters,
  },
}));

interface GeminiModelSpec {
  id: string;
  label: string;
  thinkingLevel?: 'high';
}

const GEMINI_FREE_CASCADE: readonly GeminiModelSpec[] = [
  { id: 'gemini-helium', label: 'ASSANE Core Ultra', thinkingLevel: 'high' },
  { id: 'gemini-2.5-flash', label: 'ASSANE Core Balanced' },
  { id: 'gemini-3.5-flash-lite', label: 'ASSANE Core Lite' },
];

const DAILY_QUOTA_COOLDOWN_MS = 15 * 60 * 1000;
const RATE_LIMIT_COOLDOWN_MS = 35 * 1000;
const MODEL_UNSUPPORTED_COOLDOWN_MS = 60 * 60 * 1000;

const quotaCooldowns = new Map<string, number>();
let keyRoundRobinCursor = 0;

function getGeminiApiKeyPool(): string[] {
  const combined = [process.env.GEMINI_API_KEY || '', process.env.GEMINI_API_KEYS || ''].join(',');
  const parsed = combined
    .split(/[,;\n]+/)
    .map((k) => k.trim())
    .filter((k) => k.length > 0 && k !== 'MY_GEMINI_API_KEY');
  return Array.from(new Set(parsed));
}

function getCooldownKey(keyIndex: number, modelId: string): string {
  return `${keyIndex}:${modelId}`;
}

function isOnCooldown(keyIndex: number, modelId: string): boolean {
  const until = quotaCooldowns.get(getCooldownKey(keyIndex, modelId));
  if (!until) return false;
  if (Date.now() >= until) {
    quotaCooldowns.delete(getCooldownKey(keyIndex, modelId));
    return false;
  }
  return true;
}

function markCooldown(keyIndex: number, modelId: string, durationMs: number): void {
  quotaCooldowns.set(getCooldownKey(keyIndex, modelId), Date.now() + durationMs);
}

function classifyGeminiError(err: unknown): {
  status: number | null;
  message: string;
  isDailyQuota: boolean;
  isRateLimit: boolean;
  isModelUnsupported: boolean;
  isAuthError: boolean;
} {
  const obj = err && typeof err === 'object' ? (err as { status?: number; code?: number; message?: string }) : {};
  const status = typeof obj.status === 'number' ? obj.status : typeof obj.code === 'number' ? obj.code : null;
  const message = err instanceof Error ? err.message : String(err || '');
  const lower = message.toLowerCase();

  const is429 =
    status === 429 ||
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('too many requests');
  const isDailyQuota =
    (is429 || lower.includes('quota')) &&
    (lower.includes('per day') ||
      lower.includes('daily') ||
      lower.includes('limit: 20') ||
      lower.includes('per_day') ||
      lower.includes('quota exceeded') ||
      lower.includes('exceeded your current quota'));
  const isRateLimit = is429 && !isDailyQuota;
  const isModelUnsupported =
    status === 404 ||
    lower.includes('model not found') ||
    lower.includes('is not found') ||
    lower.includes('is not supported') ||
    lower.includes('unsupported model');
  const isAuthError =
    status === 401 ||
    status === 403 ||
    lower.includes('api key not valid') ||
    lower.includes('invalid api key') ||
    lower.includes('permission denied');

  return { status, message, isDailyQuota, isRateLimit, isModelUnsupported, isAuthError };
}

function createGeminiClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

async function callGeminiWithCascade<T>(
  runner: (ai: GoogleGenAI, model: GeminiModelSpec) => Promise<T>,
  modelsOverride: readonly GeminiModelSpec[] = GEMINI_FREE_CASCADE
): Promise<{ result: T; model: GeminiModelSpec; keySlot: number; totalKeys: number; failoverNotices: string[] }> {
  const pool = getGeminiApiKeyPool();
  if (pool.length === 0) {
    throw new Error('Moteur ASSANE AI Core non configuré côté serveur (GEMINI_API_KEY manquant).');
  }

  const failoverNotices: string[] = [];
  const startIdx = keyRoundRobinCursor % pool.length;
  keyRoundRobinCursor = (keyRoundRobinCursor + 1) % pool.length;

  let lastError: unknown = null;
  let attempts = 0;

  for (let mIdx = 0; mIdx < modelsOverride.length; mIdx += 1) {
    const model = modelsOverride[mIdx];
    const nextModel = modelsOverride[mIdx + 1];
    let modelExhaustedAllKeys = true;

    for (let offset = 0; offset < pool.length; offset += 1) {
      const keyIndex = (startIdx + offset) % pool.length;
      if (isOnCooldown(keyIndex, model.id)) {
        continue;
      }

      modelExhaustedAllKeys = false;
      attempts += 1;
      const ai = createGeminiClient(pool[keyIndex]);

      try {
        const result = await runner(ai, model);
        return {
          result,
          model,
          keySlot: keyIndex + 1,
          totalKeys: pool.length,
          failoverNotices,
        };
      } catch (err) {
        lastError = err;
        const info = classifyGeminiError(err);

        if (info.isDailyQuota) {
          markCooldown(keyIndex, model.id, DAILY_QUOTA_COOLDOWN_MS);
          if (offset + 1 < pool.length) {
            failoverNotices.push(
              `Quota journalier atteint sur ${model.label} (clé #${keyIndex + 1}/${pool.length}) -> Rotation immédiate sur la clé suivante`
            );
          } else if (nextModel) {
            failoverNotices.push(
              `Quota journalier atteint sur ${model.label} -> Bascule automatique sur ${nextModel.label}`
            );
          }
          continue;
        }

        if (info.isRateLimit) {
          markCooldown(keyIndex, model.id, RATE_LIMIT_COOLDOWN_MS);
          if (offset + 1 < pool.length) {
            failoverNotices.push(
              `Limite de débit (429) sur ${model.label} (clé #${keyIndex + 1}/${pool.length}) -> Rotation sur la clé suivante`
            );
          } else if (nextModel) {
            failoverNotices.push(
              `Limite de débit (429) sur ${model.label} -> Bascule automatique sur ${nextModel.label}`
            );
          }
          continue;
        }

        if (info.isAuthError) {
          markCooldown(keyIndex, model.id, DAILY_QUOTA_COOLDOWN_MS);
          if (offset + 1 < pool.length) {
            failoverNotices.push(
              `Clé API #${keyIndex + 1}/${pool.length} refusée -> Rotation sur la clé suivante`
            );
          }
          continue;
        }

        if (info.isModelUnsupported) {
          for (let k = 0; k < pool.length; k += 1) {
            markCooldown(k, model.id, MODEL_UNSUPPORTED_COOLDOWN_MS);
          }
          if (nextModel) {
            failoverNotices.push(
              `${model.label} indisponible sur cet endpoint -> Bascule immédiate sur ${nextModel.label}`
            );
          }
          break;
        }

        // Non-quota fatal error (e.g. bad request payload)
        throw err;
      }
    }

    if (modelExhaustedAllKeys && nextModel) {
      failoverNotices.push(
        `${model.label} temporairement saturé (cooldown actif) -> Bascule automatique sur ${nextModel.label}`
      );
    }
  }

  if (attempts === 0) {
    throw new Error(
      'Tous les modèles gratuits et clés API du pool sont temporairement en limite de quota (429). Réessayez dans quelques instants ou ajoutez une clé dans GEMINI_API_KEY.'
    );
  }
  const finalInfo = classifyGeminiError(lastError);
  if (finalInfo.isDailyQuota || finalInfo.isRateLimit) {
    throw new Error(
      'Quota journalier / limite de débit atteint sur toutes les clés et modèles gratuits configurés.'
    );
  }
  throw lastError instanceof Error ? lastError : new Error('Échec de la cascade Gemini.');
}

function isValidToolName(name: string): name is StudioQaToolName {
  return GEMINI_STUDIO_TOOLS.some((t) => t.name === name);
}

function extractThoughtText(steps: unknown[]): string {
  const parts: string[] = [];
  for (const step of steps) {
    if (!step || typeof step !== 'object') continue;
    const s = step as { type?: string; summary?: unknown };
    if (s.type === 'thought' && Array.isArray(s.summary)) {
      const txt = s.summary
        .filter((c): c is { type?: string; text?: string } => Boolean(c && typeof c === 'object'))
        .filter((c) => c.type === 'text' && typeof c.text === 'string')
        .map((c) => c.text)
        .join('')
        .trim();
      if (txt) parts.push(txt);
    }
  }
  return parts.join('\n');
}

function parseJsonObject(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

function buildCompressedContinuationPrompt(input: {
  userPrompt: string;
  projectSummary: string;
  actionHistory: string[];
  toolResults: Array<{ call_id: string; name: string; result: string }>;
}): string {
  const sections: string[] = [
    `DEMANDE UTILISATEUR :\n${input.userPrompt}`,
    input.projectSummary,
  ];

  if (input.actionHistory.length > 0) {
    sections.push(
      `HISTORIQUE COMPACT DES ACTIONS DÉJÀ EFFECTUÉES (ne réécris pas inutilement les fichiers déjà complets ; utilise read_file uniquement si tu dois relire un fichier précis) :\n${input.actionHistory.slice(-24).join('\n')}`
    );
  }

  if (input.toolResults.length > 0) {
    const compactResults = input.toolResults.map((tr) => {
      const cleaned = tr.result.length > 6000 ? `${tr.result.slice(0, 6000)}\n...[tronqué]` : tr.result;
      return `- ${tr.name} : ${cleaned}`;
    });
    sections.push(`RÉSULTATS RÉCENTS DES OUTILS :\n${compactResults.join('\n')}`);
  }

  sections.push(
    'Poursuis maintenant l’étape suivante du protocole QA (ou renvoie la réponse finale en français si l’application est complète et vérifiée).'
  );

  return sections.join('\n\n');
}

async function runGeminiStudioTurn(input: {
  userPrompt: string;
  historySteps: unknown[];
  toolResults: Array<{ call_id: string; name: string; result: string }>;
  projectSummary: string;
  actionHistory: string[];
  isInitialTurn: boolean;
  modelsOverride?: readonly GeminiModelSpec[];
}): Promise<StudioQaTurnResult> {
  // Compress continuation turns to avoid resending full source code of all written files each loop.
  // Also guarantees clean stateless failover across models without incompatible thought signatures.
  const turnText = input.isInitialTurn
    ? `${input.projectSummary}\n\nDemande utilisateur :\n${input.userPrompt}`
    : buildCompressedContinuationPrompt({
        userPrompt: input.userPrompt,
        projectSummary: input.projectSummary,
        actionHistory: input.actionHistory,
        toolResults: input.toolResults,
      });

  const { result: interaction, model, keySlot, totalKeys, failoverNotices } = await callGeminiWithCascade(
    (ai, candidate) =>
      ai.interactions.create({
        model: candidate.id,
        system_instruction: STUDIO_QA_SYSTEM_PROMPT,
        input: turnText,
        tools: GEMINI_STUDIO_TOOLS,
        generation_config: {
          max_output_tokens: 65536,
          ...(candidate.thinkingLevel ? { thinking_level: candidate.thinkingLevel } : {}),
        },
        store: false,
      }),
    input.modelsOverride
  );

  const steps = Array.isArray(interaction.steps) ? (interaction.steps as unknown[]) : [];
  const toolCalls: StudioQaToolCall[] = [];
  for (const step of steps) {
    if (!step || typeof step !== 'object') continue;
    const s = step as { type?: string; id?: string; name?: string; arguments?: unknown };
    if (s.type === 'function_call' && typeof s.name === 'string' && isValidToolName(s.name)) {
      toolCalls.push({
        id: s.id || `call_${Date.now()}_${toolCalls.length}`,
        name: s.name,
        arguments: parseJsonObject(s.arguments),
      });
    }
  }

  const thoughtText = extractThoughtText(steps);
  const assistantText = (interaction.output_text ?? '').trim();
  const keyBadge = totalKeys > 1 ? ` · clé #${keySlot}/${totalKeys}` : '';

  // Return empty heavy steps so client never sends back full write_file bodies on next turn
  return {
    kind: toolCalls.length > 0 ? 'tool_calls' : 'final',
    toolCalls,
    thoughtText,
    assistantText,
    steps: [],
    engineUsed: `${model.label} (QA${keyBadge})`,
    modelUsed: model.id,
    failoverNotices,
  };
}

async function runZaiStudioTurn(input: {
  userPrompt: string;
  historySteps: unknown[];
  toolResults: Array<{ call_id: string; name: string; result: string }>;
  projectSummary: string;
  actionHistory: string[];
  isInitialTurn: boolean;
}): Promise<StudioQaTurnResult> {
  const apiKey = process.env.ZAI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('Moteur ASSANE Flash non configuré côté serveur.');
  }

  const turnText = input.isInitialTurn
    ? `${input.projectSummary}\n\nDemande utilisateur :\n${input.userPrompt}`
    : buildCompressedContinuationPrompt({
        userPrompt: input.userPrompt,
        projectSummary: input.projectSummary,
        actionHistory: input.actionHistory,
        toolResults: input.toolResults,
      });

  const messages: Array<Record<string, unknown>> = [
    { role: 'system', content: STUDIO_QA_SYSTEM_PROMPT },
    { role: 'user', content: turnText },
  ];

  const resp = await fetch('https://api.z.ai/api/paas/v4/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'glm-4.5-flash',
      messages,
      tools: OPENAI_STUDIO_TOOLS,
      tool_choice: 'auto',
    }),
  });

  if (!resp.ok) {
    throw new Error(`Erreur ASSANE Flash (HTTP ${resp.status}).`);
  }

  const data = (await resp.json()) as {
    choices?: Array<{
      message?: {
        role?: string;
        content?: string | null;
        tool_calls?: Array<{
          id?: string;
          type?: string;
          function?: { name?: string; arguments?: string };
        }>;
      };
    }>;
  };
  const msg = data.choices?.[0]?.message;
  const rawCalls = Array.isArray(msg?.tool_calls) ? msg!.tool_calls! : [];
  const toolCalls: StudioQaToolCall[] = [];
  for (const c of rawCalls) {
    const fnName = c.function?.name || '';
    if (isValidToolName(fnName)) {
      toolCalls.push({
        id: c.id || `zai_${Date.now()}_${toolCalls.length}`,
        name: fnName,
        arguments: parseJsonObject(c.function?.arguments),
      });
    }
  }

  const assistantMsgObj = {
    role: 'assistant',
    content: msg?.content || '',
    ...(rawCalls.length > 0 ? { tool_calls: rawCalls } : {}),
  };

  return {
    kind: toolCalls.length > 0 ? 'tool_calls' : 'final',
    toolCalls,
    thoughtText: '',
    assistantText: (msg?.content || '').trim(),
    steps: [],
    engineUsed: 'ASSANE AI Flash (Z.ai)',
    modelUsed: 'glm-4.5-flash',
    failoverNotices: [],
  };
}

function buildFileTree(filePaths: string[]): string {
  const sorted = [...filePaths].sort();
  if (sorted.length === 0) return '(projet vide)';
  const root: Record<string, unknown> = {};
  for (const p of sorted) {
    const parts = p.split('/').filter(Boolean);
    let cur = root;
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      if (i === parts.length - 1) {
        cur[part] = null;
      } else {
        if (!cur[part] || typeof cur[part] !== 'object') cur[part] = {};
        cur = cur[part] as Record<string, unknown>;
      }
    }
  }
  const lines: string[] = [];
  const walk = (node: Record<string, unknown>, prefix: string) => {
    const keys = Object.keys(node).sort();
    keys.forEach((key, idx) => {
      const isLast = idx === keys.length - 1;
      const connector = isLast ? '└── ' : '├── ';
      const val = node[key];
      lines.push(`${prefix}${connector}${key}${val === null ? '' : '/'}`);
      if (val && typeof val === 'object') {
        walk(val as Record<string, unknown>, `${prefix}${isLast ? '    ' : '│   '}`);
      }
    });
  };
  walk(root, '');
  return lines.join('\n');
}

const KEY_CONTEXT_FILES = [
  'package.json',
  'index.html',
  'src/index.css',
  'src/App.tsx',
  'vite.config.ts',
];

function buildProjectContextBlock(
  projectFiles: Record<string, string>,
  filePathsOverride: string[] | undefined,
  isInitialTurn: boolean
): string {
  const fileNames =
    Array.isArray(filePathsOverride) && filePathsOverride.length > 0
      ? Array.from(new Set(filePathsOverride)).sort()
      : Object.keys(projectFiles || {}).sort();
  const tree = buildFileTree(fileNames);
  const hasStarter = fileNames.includes('package.json') && fileNames.includes('src/App.tsx');

  const blocks: string[] = [
    `ARBORESCENCE ACTUELLE DU PROJET (${fileNames.length} fichier(s)) :\n${tree}`,
  ];

  if (hasStarter) {
    blocks.push(
      'NOTE STARTER TEMPLATE : package.json (react, react-dom, lucide-react, framer-motion, clsx, tailwind-merge, vite, tailwindcss, postcss, autoprefixer, typescript), index.html, vite.config.ts, tailwind.config.js, postcss.config.js, tsconfig.json, src/index.css, src/utils/cn.ts et src/main.tsx sont DÉJÀ installés et configurés. Ne les recrée pas inutilement : remplace directement src/App.tsx et ajoute tes modules dans src/components/, src/hooks/, src/utils/ et src/types/ en batch.'
    );
  }

  // Inject key files on initial turn (capped cleanly for Free Tier speed)
  if (isInitialTurn && fileNames.length > 0) {
    const snippets: string[] = [];
    let totalChars = 0;
    for (const key of KEY_CONTEXT_FILES) {
      const content = projectFiles[key];
      if (typeof content !== 'string') continue;
      if (totalChars + content.length > 14_000) break;
      snippets.push(`--- ${key} ---\n${content.slice(0, 4000)}`);
      totalChars += content.length;
    }
    if (snippets.length > 0) {
      blocks.push(`FICHIERS CLÉS ACTUELS :\n${snippets.join('\n\n')}`);
    }
  }

  return blocks.join('\n\n');
}

export async function runStudioQaAgentTurn(input: {
  userPrompt: string;
  historySteps: unknown[];
  toolResults: Array<{ call_id: string; name: string; result: string }>;
  projectFiles: Record<string, string>;
  filePaths?: string[];
  actionHistory?: string[];
  preferredEngine?: PreferredAiEngine;
}): Promise<StudioQaTurnResult> {
  const safeFiles = input.projectFiles || {};
  const actionHistory = Array.isArray(input.actionHistory)
    ? input.actionHistory.filter((line): line is string => typeof line === 'string' && line.trim().length > 0).slice(-40)
    : [];
  const isInitialTurn =
    actionHistory.length === 0 &&
    (!Array.isArray(input.toolResults) || input.toolResults.length === 0) &&
    (!Array.isArray(input.historySteps) || input.historySteps.length === 0);
  const projectSummary = buildProjectContextBlock(safeFiles, input.filePaths, isInitialTurn);

  const hasGemini = getGeminiApiKeyPool().length > 0;
  const hasZai = Boolean(process.env.ZAI_API_KEY?.trim());
  if (!hasGemini && !hasZai) {
    throw new Error('Aucun moteur ASSANE AI configuré côté serveur.');
  }

  const preferred = input.preferredEngine || 'auto';
  const baseResults = Array.isArray(input.toolResults) ? [...input.toolResults] : [];
  const params = {
    userPrompt: input.userPrompt,
    historySteps: [],
    toolResults: baseResults,
    projectSummary,
    actionHistory,
    isInitialTurn,
  };

  if (preferred === 'zai' && hasZai) {
    try {
      return await runZaiStudioTurn(params);
    } catch {
      if (hasGemini) {
        const res = await runGeminiStudioTurn(params);
        return {
          ...res,
          failoverNotices: ['Z.ai indisponible -> Bascule automatique sur Gemini', ...(res.failoverNotices || [])],
        };
      }
      throw new Error('Moteur ASSANE Flash indisponible.');
    }
  }
  if (hasGemini) {
    // 1. Try primary model (gemini-helium) across key pool first
    const primaryModels = GEMINI_FREE_CASCADE.slice(0, 1);
    const secondaryModels = GEMINI_FREE_CASCADE.slice(1);
    try {
      return await runGeminiStudioTurn({ ...params, modelsOverride: primaryModels });
    } catch (primaryErr) {
      const info = classifyGeminiError(primaryErr);
      const primarySaturated =
        info.isDailyQuota ||
        info.isRateLimit ||
        /quota|limite de d[ée]bit|429|cooldown/i.test(info.message);

      if (!primarySaturated && !info.isModelUnsupported && !info.isAuthError) {
        throw primaryErr;
      }

      // 2. Zero-stop failover: on 429 / daily quota, immediately switch to Assane Flash (Z.ai) in the same turn
      if (hasZai) {
        try {
          const zaiRes = await runZaiStudioTurn(params);
          return {
            ...zaiRes,
            engineUsed: 'Assane Flash (Z.ai)',
            failoverNotices: [
              primarySaturated
                ? 'Bascule automatique sur Assane Flash (quota Gemini Helium atteint)'
                : 'Bascule automatique sur Assane Flash',
              ...(zaiRes.failoverNotices || []),
            ],
          };
        } catch {
          // If Assane Flash also fails, seamlessly continue into secondary Gemini free-tier models
        }
      }

      // 3. Fallback cascade through Gemini 2.5 Flash -> Gemini 3.5 Flash-Lite
      if (secondaryModels.length > 0) {
        try {
          const fallbackRes = await runGeminiStudioTurn({
            ...params,
            modelsOverride: secondaryModels,
          });
          return {
            ...fallbackRes,
            failoverNotices: [
              `Quota journalier atteint sur Gemini Helium -> Bascule automatique sur ${fallbackRes.engineUsed}`,
              ...(fallbackRes.failoverNotices || []),
            ],
          };
        } catch (fallbackErr) {
          throw fallbackErr;
        }
      }
      throw primaryErr;
    }
  }
  return runZaiStudioTurn(params);
}

export async function auditVisualSnapshotWithGemini(input: {
  imageDataUrl: string;
  contextNote?: string;
}): Promise<VisualAuditResult> {
  const raw = String(input.imageDataUrl || '').trim();
  const match = raw.match(/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/i);
  if (!match) {
    throw new Error('Capture image base64 invalide (PNG, JPEG ou WebP attendu).');
  }
  const mimeType = match[1].toLowerCase() as 'image/png' | 'image/jpeg' | 'image/webp';
  const base64Data = match[2];
  if (base64Data.length > 6_000_000) {
    throw new Error('Capture visuelle trop volumineuse (max ~4 Mo).');
  }

  const { result: interaction, model, keySlot, totalKeys, failoverNotices } = await callGeminiWithCascade(
    (ai, candidate) =>
      ai.interactions.create({
        model: candidate.id,
        system_instruction:
          'Tu es un auditeur QA visuel et UX expert. Analyse la capture d’écran d’une application web et évalue la lisibilité, les débordements, les écrans blancs, le contraste, l’alignement et les éléments cassés. Réponds uniquement en JSON selon le schéma demandé, en français.',
        input: [
          {
            type: 'image',
            mime_type: mimeType,
            data: base64Data,
          },
          {
            type: 'text',
            text: `Audite visuellement cet aperçu web.${input.contextNote ? ` Contexte : ${input.contextNote.slice(0, 500)}` : ''}`,
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              ok: { type: 'boolean', description: 'true si la page est visuellement propre et exploitable.' },
              score: { type: 'integer', description: 'Score qualité visuelle de 0 à 100.' },
              blankScreen: { type: 'boolean', description: 'true si l’écran apparaît blanc ou presque vide.' },
              issues: {
                type: 'array',
                items: { type: 'string' },
                description: 'Liste précise des défauts visuels détectés.',
              },
              summary: { type: 'string', description: 'Résumé court en français.' },
              suggestions: {
                type: 'array',
                items: { type: 'string' },
                description: 'Améliorations concrètes recommandées.',
              },
            },
            required: ['ok', 'score', 'blankScreen', 'issues', 'summary', 'suggestions'],
          },
        },
        store: false,
      })
  );

  const text = (interaction.output_text ?? '').trim();
  if (!text) {
    throw new Error('Réponse vide de l’audit visuel.');
  }
  const parsed = JSON.parse(text) as Partial<VisualAuditResult>;
  const keyBadge = totalKeys > 1 ? ` · clé #${keySlot}/${totalKeys}` : '';
  return {
    ok: Boolean(parsed.ok),
    score: typeof parsed.score === 'number' ? Math.max(0, Math.min(100, Math.round(parsed.score))) : 0,
    blankScreen: Boolean(parsed.blankScreen),
    issues: Array.isArray(parsed.issues) ? parsed.issues.map(String).slice(0, 12) : [],
    summary: String(parsed.summary || 'Audit visuel terminé.'),
    suggestions: Array.isArray(parsed.suggestions) ? parsed.suggestions.map(String).slice(0, 8) : [],
    engineUsed: `${model.label} (Vision${keyBadge})`,
    modelUsed: model.id,
    failoverNotices,
  };
}

const PISTON_LANGUAGE_MAP: Record<string, string> = {
  c: 'c',
  cpp: 'c++',
  'c++': 'c++',
  java: 'java',
  go: 'go',
  golang: 'go',
  rust: 'rust',
  rs: 'rust',
  php: 'php',
  ruby: 'ruby',
  rb: 'ruby',
  bash: 'bash',
  sh: 'bash',
  shell: 'bash',
  csharp: 'csharp',
  cs: 'csharp',
  kotlin: 'kotlin',
  swift: 'swift',
  perl: 'perl',
  lua: 'lua',
  r: 'r',
  scala: 'scala',
  javascript: 'javascript',
  js: 'javascript',
  node: 'javascript',
  typescript: 'typescript',
  ts: 'typescript',
  python: 'python',
  py: 'python',
};

export async function executeViaPiston(input: {
  language: string;
  code: string;
  stdin?: string;
}): Promise<{
  ok: boolean;
  language: string;
  version: string;
  stdout: string;
  stderr: string;
  exitCode: number;
  runner: 'piston';
}> {
  const normalized = PISTON_LANGUAGE_MAP[String(input.language || '').trim().toLowerCase()];
  if (!normalized) {
    throw new Error(`Langage non pris en charge par Piston : ${input.language}`);
  }
  const code = String(input.code || '');
  if (!code.trim()) {
    throw new Error('Aucun code source fourni pour l’exécution Piston.');
  }
  if (code.length > 100_000) {
    throw new Error('Code source trop volumineux (max 100 Ko).');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const resp = await fetch('https://emkc.org/api/v2/piston/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        language: normalized,
        version: '*',
        files: [{ content: code }],
        stdin: typeof input.stdin === 'string' ? input.stdin.slice(0, 10_000) : '',
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new Error(`API Piston indisponible (HTTP ${resp.status}) ${errText.slice(0, 200)}`);
    }

    const data = (await resp.json()) as {
      language?: string;
      version?: string;
      compile?: { stdout?: string; stderr?: string; code?: number };
      run?: { stdout?: string; stderr?: string; code?: number };
    };

    const compileErr = data.compile?.stderr || '';
    const compileCode = typeof data.compile?.code === 'number' ? data.compile.code : 0;
    const runStdout = data.run?.stdout || '';
    const runStderr = data.run?.stderr || '';
    const runCode = typeof data.run?.code === 'number' ? data.run.code : compileCode;
    const combinedStderr = [compileErr, runStderr].filter(Boolean).join('\n').trim();
    const exitCode = compileCode !== 0 ? compileCode : runCode;

    return {
      ok: exitCode === 0,
      language: data.language || normalized,
      version: data.version || '*',
      stdout: runStdout.slice(0, 30_000),
      stderr: combinedStderr.slice(0, 30_000),
      exitCode,
      runner: 'piston',
    };
  } finally {
    clearTimeout(timer);
  }
}
