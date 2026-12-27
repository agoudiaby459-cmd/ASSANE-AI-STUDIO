/**
 * ASSANE AI — Real Autonomous Backend Agent Engine
 *
 * Connects Gemini (native Function Calling via @google/genai functionDeclarations)
 * and Z.ai (OpenAI-compatible tool calling) directly to REAL executable backend tools:
 *   - workspace_inspect       (real recursive/single fs inspection)
 *   - workspace_read_file     (real UTF-8 file read, secrets redacted)
 *   - workspace_write_file    (real disk write + auto pre-edit backup + diff)
 *   - workspace_run_command   (real isolated allowlisted spawn, shell: false)
 *   - workspace_install_deps  (real npm install in isolated workspace)
 *   - workspace_start_server  (real Node HTTP preview server on 127.0.0.1:<port>)
 *   - workspace_stop_server   (real server shutdown + port cleanup)
 *   - workspace_get_logs      (real preview HTTP + persistent Runner logs)
 *   - workspace_inspect_errors (real esbuild/syntax/JSON + error log scan)
 *   - workspace_run_tests     (real npm test / node --test / honest syntax check)
 *   - workspace_build         (real npm run build or esbuild workspace check)
 *   - workspace_android_check (honest JDK/Gradle/APK inspection, never fakes APK)
 *   - workspace_deploy        (gated by deployConfirmed: true, real Hosting publish)
 */

import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import {
  GoogleGenAI,
  Type,
  type Content,
  type FunctionDeclaration,
  type Part,
} from '@google/genai';
import {
  appendRunnerLog,
  createRunnerBackup,
  executeInIsolatedRunner,
  executeIsolatedNodeTestFile,
  getRunnerLogs,
  isCommandAllowed,
  redactSecrets,
  RUNNER_MAX_STDERR_BYTES,
  RUNNER_MAX_STDOUT_BYTES,
  safePath,
} from './runner.ts';
import {
  buildSelectiveVectorBrandFiles,
  generateOrEditImagesWithAssaneVision,
} from './imageStudio.ts';
import {
  compactToolPayloadForModel,
  hasUngroundedPositiveClaim,
  sanitizeForModelContext,
  validateEssentialFileWrite,
} from './contextSanitizer.ts';
import {
  getAiEngineStatus,
  isQuotaOrTransientError,
  stripAiSymbols,
  type PreferredAiEngine,
} from './ai.ts';
import {
  compileProjectInWorkspace,
  publishWorkspaceWebApp,
} from './workspace.ts';
import {
  checkHostedSiteHealth,
  setPublishedSiteStatus,
} from './hosting.ts';
import {
  getPreviewServerLogs,
  getPreviewServerStatus,
  startPreviewServer,
  stopPreviewServer,
  type PreviewServerInfo,
} from './previewServerManager.ts';
import {
  formatCheckpointForPrompt,
  formatMemoryForPrompt,
  isResumeIntent,
  mergeAgentMemory,
  readAgentCheckpoint,
  readAgentMemory,
  saveAgentCheckpoint,
  type AgentCheckpointRecord,
  type AgentMemoryRecord,
} from './agentMemory.ts';
import {
  detectInstalledRuntimes,
  detectProjectStack,
  executeIsolatedPython,
  executeSafeTerminalCommand,
} from './multiRuntime.ts';
import { inspectWebTarget } from './webInspector.ts';
import { analyzeImageWithVision, guessImageMime } from './vision.ts';
import { searchTheWeb } from './webSearch.ts';
import {
  AssanePlaywrightBrowser,
  getPlaywrightAvailability,
} from './playwrightBrowser.ts';

const execFileAsync = promisify(execFile);

export type AgentToolName =
  | 'workspace_inspect'
  | 'workspace_detect_stack'
  | 'workspace_read_file'
  | 'workspace_write_file'
  | 'workspace_run_command'
  | 'workspace_python_run'
  | 'workspace_shell'
  | 'workspace_web_fetch'
  | 'workspace_browser_inspect'
  | 'workspace_web_search'
  | 'workspace_view_image'
  | 'workspace_memory'
  | 'workspace_install_deps'
  | 'workspace_start_server'
  | 'workspace_stop_server'
  | 'workspace_get_logs'
  | 'workspace_inspect_errors'
  | 'workspace_run_tests'
  | 'workspace_build'
  | 'workspace_android_check'
  | 'workspace_generate_image'
  | 'workspace_generate_brand_assets'
  | 'workspace_deploy';

export type AgentStageKey =
  | 'analyze'
  | 'inspect'
  | 'execute'
  | 'fix'
  | 'build'
  | 'deploy';

export type StepStatus = 'pending' | 'running' | 'success' | 'error' | 'cancelled';

export interface OpenAiToolSchema {
  type: 'function';
  function: {
    name: AgentToolName;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export const AGENT_TOOLS: OpenAiToolSchema[] = [
  {
    type: 'function',
    function: {
      name: 'workspace_inspect',
      description:
        'Liste réellement les fichiers et sous-dossiers du workspace (mode récursif par défaut). Ne rappelle PAS cet outil avec le même chemin tant qu’aucun fichier n’a changé.',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Chemin relatif du dossier à inspecter, ex: . ou src',
          },
          recursive: {
            type: 'boolean',
            description: 'Parcourir les sous-dossiers (true par défaut).',
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'workspace_read_file',
      description:
        'Lit le contenu réel UTF-8 d’un fichier texte du workspace (secrets automatiquement masqués).',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Chemin relatif du fichier, ex: package.json ou preview/index.html',
          },
        },
        required: ['path'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'workspace_write_file',
      description:
        'Crée ou modifie réellement un fichier complet du projet sur le disque (sauvegarde automatique créée avant édition).',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Chemin relatif du fichier à créer ou modifier, ex: preview/index.html',
          },
          content: {
            type: 'string',
            description: 'Contenu complet et fonctionnel du fichier (zéro TODO ni troncature).',
          },
        },
        required: ['path', 'content'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'workspace_run_command',
      description:
        'Exécute réellement une commande autorisée dans le workspace isolé (npm test, npm run test, npm run build, npm run lint, npm run typecheck, npm run check, node --version, node --test).',
      parameters: {
        type: 'object',
        properties: {
          command: {
            type: 'string',
            description: 'Commande exacte, ex: npm run lint',
          },
          cwd: {
            type: 'string',
            description: 'Dossier relatif au workspace, par défaut .',
          },
        },
        required: ['command'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'workspace_python_run',
      description:
        'Exécute réellement Python 3 dans le workspace isolé (script .py, vérification py_compile, code Python -c ou python3 --version).',
      parameters: {
        type: 'object',
        properties: {
          file: { type: 'string', description: 'Chemin relatif du script Python à exécuter ou vérifier.' },
          code: { type: 'string', description: 'Code Python inline à exécuter via python3 -c.' },
          checkOnly: { type: 'boolean', description: 'Si true, vérifie uniquement la syntaxe (py_compile).' },
          args: { type: 'array', items: { type: 'string' }, description: 'Arguments du script.' },
          cwd: { type: 'string', description: 'Dossier relatif, par défaut .' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'workspace_shell',
      description:
        'Terminal multi-OS sécurisé : exécute réellement les bases Ubuntu/Linux (ls, pwd, cat, head, tail, wc, grep, find, mkdir, cp, mv, touch, rm, stat, diff, echo, which, git status/log/diff/init/branch, node, npm, npx, python3) et traduit automatiquement les commandes courantes Windows CMD / PowerShell (dir, type, where, copy, move, del, Get-ChildItem, Get-Content, Select-String, New-Item, Remove-Item, python).',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Commande Ubuntu, CMD, PowerShell, Node ou Python.' },
          cwd: { type: 'string', description: 'Dossier relatif au workspace, par défaut .' },
        },
        required: ['command'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'workspace_web_fetch',
      description:
        'Inspecte réellement l’aperçu local en cours (url: "preview") ou une page web publique http(s) sur Internet (titre, balises, liens, texte visible et diagnostics HTML).',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: '"preview" pour l’aperçu local du projet ou une URL publique https://...' },
          previewPath: { type: 'string', description: 'Sous-chemin de l’aperçu local, ex: index.html' },
        },
        required: ['url'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'workspace_browser_inspect',
      description:
        'Exécute un VRAI navigateur Chromium headless via Playwright sur l’aperçu local ("preview" ou URL localhost) pour détecter les vraies erreurs JavaScript runtime, console.error, requêtes réseau échouées, HTTP >= 400 et prendre une capture PNG.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: '"preview" pour l’aperçu local du projet ou une URL locale http://127.0.0.1:...' },
          screenshot: { type: 'boolean', description: 'Capture PNG pleine page (true par défaut).' },
          width: { type: 'number', description: 'Largeur viewport (ex: 1440, 768, 390).' },
          height: { type: 'number', description: 'Hauteur viewport (ex: 900, 1024, 844).' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'workspace_web_search',
      description:
        'Recherche réellement sur Internet (Google Search via Gemini, sinon DuckDuckGo/Wikipédia) : documentation, solution à une erreur, version d’une librairie, informations récentes. Renvoie une réponse résumée et des liens.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Requête de recherche précise, ex: "vite 8 error Could not resolve entry module"' },
        },
        required: ['query'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'workspace_view_image',
      description:
        'Regarde réellement une image du workspace avec un modèle de vision : capture d’écran Playwright (screenshotPath), image envoyée par l’utilisateur (uploads/...), logo ou asset. Répond à une question précise sur l’image.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Chemin relatif de l’image, ex: .assane_runtime/screenshots/shot_123.png ou uploads/photo.png' },
          question: { type: 'string', description: 'Ce que tu veux vérifier sur l’image.' },
        },
        required: ['path'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'workspace_memory',
      description:
        'Lit ou met à jour la mémoire persistante du projet (architecture, faits, éléments vérifiés qui fonctionnent, problèmes connus, tâches manquantes) pour ne jamais perdre le contexte entre les sessions.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['read', 'save'], description: 'Action à effectuer sur la mémoire.' },
          projectSummary: { type: 'string', description: 'Résumé court du projet.' },
          architectureNotes: { type: 'string', description: 'Notes d’architecture.' },
          facts: { type: 'array', items: { type: 'string' }, description: 'Faits techniques à retenir.' },
          verifiedWorking: { type: 'array', items: { type: 'string' }, description: 'Éléments vérifiés qui fonctionnent.' },
          knownIssues: { type: 'array', items: { type: 'string' }, description: 'Problèmes connus.' },
          missingItems: { type: 'array', items: { type: 'string' }, description: 'Éléments manquants ou à terminer.' },
        },
        required: ['action'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'workspace_detect_stack',
      description:
        'Détecte automatiquement la stack technique du projet (Node/TS/React/Vite, Python/FastAPI/Flask, PHP, Go, Rust, Java, SQL, Bash, PowerShell) et vérifie les runtimes réellement installés dans le conteneur (avec les commandes build/test/lint recommandées).',
      parameters: {
        type: 'object',
        properties: {
          cwd: { type: 'string', description: 'Dossier relatif optionnel (par défaut ".").' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'workspace_install_deps',
      description:
        'Installe réellement les dépendances de package.json (npm install --no-audit --no-fund --prefer-offline) dans le workspace isolé.',
      parameters: {
        type: 'object',
        properties: {
          cwd: {
            type: 'string',
            description: 'Dossier relatif contenant package.json, par défaut .',
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'workspace_start_server',
      description:
        'Démarre un véritable serveur HTTP d’aperçu local (127.0.0.1:<port>) servant dist/, preview/index.html ou index.html et retourne son URL d’aperçu réelle.',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'workspace_stop_server',
      description: 'Arrête le serveur HTTP d’aperçu local actif du projet.',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'workspace_get_logs',
      description:
        'Lit les véritables journaux récents du Runner isolé et du serveur d’aperçu HTTP.',
      parameters: {
        type: 'object',
        properties: {
          limit: {
            type: 'number',
            description: 'Nombre maximum d’entrées (par défaut 40).',
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'workspace_inspect_errors',
      description:
        'Analyse réellement les erreurs de compilation, syntaxe JS/TS/JSX, JSON, HTML et les erreurs récentes dans les journaux.',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'workspace_run_tests',
      description:
        'Exécute les vrais tests du projet (npm test, fichiers *.test.js via node --test, ou vérification syntaxique/compilation honnête si aucun test unitaire n’existe).',
      parameters: {
        type: 'object',
        properties: {
          cwd: { type: 'string', description: 'Dossier relatif, par défaut .' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'workspace_build',
      description:
        'Compile réellement le projet (npm run build si node_modules présent, sinon vérification esbuild/HTML/JSON de tous les fichiers).',
      parameters: {
        type: 'object',
        properties: {
          cwd: { type: 'string', description: 'Dossier relatif, par défaut .' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'workspace_android_check',
      description:
        'Vérifie réellement la configuration Android/Capacitor/Gradle et la disponibilité de Java/Gradle/APK sur ce serveur.',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'workspace_generate_image',
      description:
        'Génère une véritable image raster via ASSANE Vision et l’enregistre sous public/assets/images/. Ne jamais simuler en cas de quota/facturation requis.',
      parameters: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: 'Description visuelle détaillée.' },
          category: { type: 'string', description: 'banner, illustration, background, poster, product, logo, icon' },
          style: { type: 'string', description: 'photorealistic, minimalist, flat, 3d_render, editorial, isometric, luxury, tech' },
          aspectRatio: { type: 'string', description: '1:1, 16:9, 9:16, 4:3, 3:4, 3:2, 2:3, 21:9' },
          confirmPaidGeneration: { type: 'boolean', description: 'Mettre true uniquement si l’utilisateur accepte la génération payante.' },
        },
        required: ['prompt'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'workspace_generate_brand_assets',
      description:
        'Génère des logos/favicons vectoriels SVG propres (gratuit, instantané) et les enregistre dans public/ (logo.svg, favicon.svg, manifest.webmanifest).',
      parameters: {
        type: 'object',
        properties: {
          appName: { type: 'string', description: 'Nom du site ou de la marque.' },
          tagline: { type: 'string', description: 'Slogan court.' },
          primaryColor: { type: 'string', description: 'Couleur hexadécimale ex: #4F46E5' },
          secondaryColor: { type: 'string', description: 'Couleur secondaire hex ex: #0EA5E9' },
          backgroundColor: { type: 'string', description: 'Fond hex ex: #0B0F19' },
          iconStyle: { type: 'string', description: 'geometric, monogram, emblem, minimal' },
          selectedFiles: { type: 'array', items: { type: 'string' }, description: 'Fichiers demandés ex: ["logo.svg","favicon.svg","manifest.webmanifest"]' },
        },
        required: ['appName'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'workspace_deploy',
      description:
        'Publie réellement le projet sur ASSANE Hosting après vérification. Requiert TOUJOURS la confirmation explicite de l’utilisateur (deployConfirmed: true).',
      parameters: {
        type: 'object',
        properties: {
          cwd: { type: 'string', description: 'Dossier relatif, par défaut .' },
          slug: { type: 'string', description: 'Slug public souhaité pour la publication.' },
        },
        additionalProperties: false,
      },
    },
  },
];

// Native Gemini FunctionDeclaration definitions (typed properties — zero empty OBJECT schemas!)
const GEMINI_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'workspace_inspect',
    description:
      'Liste réellement les fichiers et sous-dossiers du workspace. Ne rappelle PAS cet outil avec le même chemin tant qu’aucun fichier n’a changé.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: { type: Type.STRING, description: 'Dossier relatif, ex: . ou src' },
        recursive: { type: Type.BOOLEAN, description: 'Parcours récursif (true par défaut).' },
      },
    },
  },
  {
    name: 'workspace_read_file',
    description: 'Lit le contenu réel UTF-8 d’un fichier texte du workspace.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: { type: Type.STRING, description: 'Chemin relatif du fichier.' },
      },
      required: ['path'],
    },
  },
  {
    name: 'workspace_write_file',
    description: 'Crée ou modifie réellement un fichier complet sur le disque avec backup automatique.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: { type: Type.STRING, description: 'Chemin relatif du fichier.' },
        content: { type: Type.STRING, description: 'Contenu complet et valide du fichier.' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'workspace_run_command',
    description: 'Exécute réellement une commande autorisée dans le workspace isolé.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        command: {
          type: Type.STRING,
          description: 'npm test, npm run build, npm run lint, npm run typecheck, node --version',
        },
        cwd: { type: Type.STRING, description: 'Dossier relatif, par défaut .' },
      },
      required: ['command'],
    },
  },
  {
    name: 'workspace_python_run',
    description: 'Exécute réellement Python 3 (script .py, code inline -c, ou vérification py_compile) dans le workspace.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        file: { type: Type.STRING, description: 'Chemin relatif du script Python.' },
        code: { type: Type.STRING, description: 'Code Python inline.' },
        checkOnly: { type: Type.BOOLEAN, description: 'Vérification syntaxique seule (py_compile).' },
        cwd: { type: Type.STRING, description: 'Dossier relatif, par défaut .' },
      },
    },
  },
  {
    name: 'workspace_shell',
    description: 'Terminal sécurisé multi-OS : Ubuntu/Linux (ls, cat, grep, find, mkdir, cp, mv, rm, git, node, npm, python3) et commandes courantes CMD/PowerShell traduites automatiquement.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        command: { type: Type.STRING, description: 'Commande à exécuter.' },
        cwd: { type: Type.STRING, description: 'Dossier relatif, par défaut .' },
      },
      required: ['command'],
    },
  },
  {
    name: 'workspace_web_fetch',
    description: 'Inspecte réellement l’aperçu local ("preview") ou une page web publique http(s) sur Internet.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        url: { type: Type.STRING, description: '"preview" ou URL publique https://...' },
        previewPath: { type: Type.STRING, description: 'Chemin local optionnel, ex: index.html' },
      },
      required: ['url'],
    },
  },
  {
    name: 'workspace_browser_inspect',
    description:
      'Ouvre réellement l’aperçu local ("preview" ou URL localhost) dans Chromium headless via Playwright pour vérifier rendu, titre, boutons, liens, erreurs JS runtime, console.error et requêtes réseau.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        url: { type: Type.STRING, description: '"preview" ou URL locale http://127.0.0.1:...' },
        screenshot: { type: Type.BOOLEAN, description: 'Prendre une capture PNG (true par défaut).' },
        width: { type: Type.NUMBER, description: 'Largeur viewport.' },
        height: { type: Type.NUMBER, description: 'Hauteur viewport.' },
      },
    },
  },
  {
    name: 'workspace_web_search',
    description:
      'Recherche réellement sur Internet (documentation, solution à une erreur, informations récentes) et renvoie une réponse résumée avec des liens.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING, description: 'Requête de recherche précise.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'workspace_view_image',
    description:
      'Regarde réellement une image du workspace (capture Playwright, image envoyée par l’utilisateur dans uploads/, asset) avec un modèle de vision et répond à une question dessus.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: { type: Type.STRING, description: 'Chemin relatif de l’image.' },
        question: { type: Type.STRING, description: 'Ce que tu veux vérifier sur l’image.' },
      },
      required: ['path'],
    },
  },
  {
    name: 'workspace_memory',
    description: 'Lit ou sauvegarde la mémoire persistante du projet (faits, architecture, ce qui fonctionne, ce qui manque).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: { type: Type.STRING, description: '"read" ou "save"' },
        projectSummary: { type: Type.STRING, description: 'Résumé du projet.' },
        architectureNotes: { type: Type.STRING, description: 'Notes d’architecture.' },
        facts: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Faits techniques.' },
        verifiedWorking: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Éléments vérifiés.' },
        knownIssues: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Problèmes connus.' },
        missingItems: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Éléments manquants.' },
      },
      required: ['action'],
    },
  },
  {
    name: 'workspace_detect_stack',
    description:
      'Détecte automatiquement la stack du projet et les runtimes réellement installés (node, npm, python3, pip, pytest, php, go, cargo, javac, bash, git).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        cwd: { type: Type.STRING, description: 'Dossier relatif optionnel (par défaut ".").' },
      },
    },
  },
  {
    name: 'workspace_install_deps',
    description: 'Installe réellement les dépendances npm de package.json dans le workspace isolé.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        cwd: { type: Type.STRING, description: 'Dossier relatif, par défaut .' },
      },
    },
  },
  {
    name: 'workspace_start_server',
    description:
      'Démarre un véritable serveur HTTP d’aperçu local et retourne son URL réelle.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'workspace_stop_server',
    description: 'Arrête le serveur HTTP d’aperçu local actif du projet.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'workspace_get_logs',
    description: 'Lit les journaux réels du Runner isolé et du serveur d’aperçu.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        limit: { type: Type.NUMBER, description: 'Nombre maximum de logs.' },
      },
    },
  },
  {
    name: 'workspace_inspect_errors',
    description: 'Analyse réellement les erreurs de syntaxe/compilation et journaux d’erreur.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'workspace_run_tests',
    description: 'Exécute les vrais tests du projet (npm test, node --test ou vérification esbuild).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        cwd: { type: Type.STRING, description: 'Dossier relatif, par défaut .' },
      },
    },
  },
  {
    name: 'workspace_build',
    description: 'Compile réellement le projet (npm run build ou esbuild).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        cwd: { type: Type.STRING, description: 'Dossier relatif, par défaut .' },
      },
    },
  },
  {
    name: 'workspace_android_check',
    description: 'Vérifie réellement Java/Gradle/Capacitor/APK sur ce serveur.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'workspace_generate_image',
    description: 'Génère une image réelle via ASSANE Vision et la sauvegarde dans public/assets/images/.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        prompt: { type: Type.STRING, description: 'Description visuelle détaillée.' },
        category: { type: Type.STRING, description: 'banner, illustration, background, poster, product, logo, icon' },
        style: { type: Type.STRING, description: 'photorealistic, minimalist, flat, 3d_render, editorial, isometric, luxury, tech' },
        aspectRatio: { type: Type.STRING, description: '1:1, 16:9, 9:16, 4:3, 3:4' },
        confirmPaidGeneration: { type: Type.BOOLEAN, description: 'true uniquement si génération payante confirmée.' },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'workspace_generate_brand_assets',
    description: 'Crée logo.svg, favicon.svg et manifest.webmanifest dans public/ (vectoriel gratuit).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        appName: { type: Type.STRING, description: 'Nom de la marque.' },
        tagline: { type: Type.STRING, description: 'Slogan.' },
        primaryColor: { type: Type.STRING, description: 'Couleur hex primaire.' },
        secondaryColor: { type: Type.STRING, description: 'Couleur hex secondaire.' },
        backgroundColor: { type: Type.STRING, description: 'Couleur hex de fond.' },
        iconStyle: { type: Type.STRING, description: 'geometric, monogram, emblem, minimal' },
      },
      required: ['appName'],
    },
  },
  {
    name: 'workspace_deploy',
    description:
      'Publie réellement le projet sur ASSANE Hosting (confirmation utilisateur requise).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        cwd: { type: Type.STRING, description: 'Dossier relatif, par défaut .' },
        slug: { type: Type.STRING, description: 'Slug public optionnel.' },
      },
    },
  },
];

export interface AgentToolsDispatchContext {
  uid: string;
  projectId: string;
  projectName?: string;
  projectSlug?: string;
  projectRoot: string;
  publicOrigin?: string;
  localPort?: number;
  deployConfirmed?: boolean;
  signal?: AbortSignal;
}

export interface AgentToolsBridgeStatus {
  mode: 'external-tools-server' | 'isolated-runner';
  externalConfigured: boolean;
  deployApprovalRequired: true;
  tools: AgentToolName[];
  healthReachable?: boolean;
  deployConfigured?: boolean;
  geminiNativeToolCalling: boolean;
  zaiNativeToolCalling: boolean;
  playwrightAvailable: boolean;
  playwrightExecutablePath: string | null;
}

export interface TechnicalLogRecord {
  id: string;
  tool: string;
  command: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  durationMs: number;
  status: StepStatus;
  timestamp: string;
}

export interface FileDiffRecord {
  path: string;
  action: 'created' | 'modified';
  previousContent: string;
  newContent: string;
  language: string;
}

export interface AgentMetrics {
  inspectedFiles: number;
  createdFiles: number;
  modifiedFiles: number;
  commandsExecuted: number;
  errorsDetected: number;
  errorsFixed: number;
  testsPassed: number;
  testsFailed: number;
  elapsedMs: number;
}

export interface AgentFinalReport {
  runId: string;
  project: string;
  status: 'completed' | 'failed' | 'cancelled' | 'needs_confirmation' | 'paused';
  summary: string;
  engineUsed: string;
  mode: AgentToolsBridgeStatus['mode'];
  inspectedFiles: string[];
  createdFiles: string[];
  modifiedFiles: string[];
  diffs: FileDiffRecord[];
  commands: TechnicalLogRecord[];
  errors: string[];
  corrections: string[];
  testsPassed: number;
  testsFailed: number;
  buildStatus: 'success' | 'error' | 'not_run';
  buildDetail: string;
  deployStatus: 'deployed' | 'awaiting_confirmation' | 'not_executed' | 'error';
  deployedUrl?: string;
  previewServer?: PreviewServerInfo;
  workingItems: string[];
  verifiedItems: string[];
  missingItems: string[];
  remainingIssues: string[];
  canResume?: boolean;
  checkpoint?: AgentCheckpointRecord | null;
  memory?: AgentMemoryRecord | null;
  metrics: AgentMetrics;
}

export type AgentToolsStreamEvent =
  | { type: 'run_started'; runId: string; mode: AgentToolsBridgeStatus['mode']; message: string; resumed?: boolean; timestamp: string }
  | { type: 'stage'; stage: AgentStageKey; status: StepStatus; detail: string; timestamp: string }
  | { type: 'activity'; id: string; label: string; status: StepStatus; detail?: string; durationMs?: number; timestamp: string }
  | { type: 'technical_log'; entry: TechnicalLogRecord }
  | { type: 'file_diff'; diff: FileDiffRecord; timestamp: string }
  | { type: 'preview_server'; server: PreviewServerInfo; timestamp: string }
  | { type: 'metrics'; metrics: AgentMetrics; timestamp: string }
  | { type: 'memory_updated'; memory: AgentMemoryRecord; timestamp: string }
  | { type: 'checkpoint_saved'; checkpoint: AgentCheckpointRecord; timestamp: string }
  | { type: 'tool_call'; id: string; name: AgentToolName; arguments: Record<string, unknown>; timestamp: string }
  | { type: 'tool_result'; id: string; name: AgentToolName; ok: boolean; result: Record<string, unknown>; timestamp: string }
  | { type: 'loop_guard'; tool: AgentToolName; reason: string; timestamp: string }
  | { type: 'confirm_deploy_required'; message: string; cwd: string; timestamp: string }
  | { type: 'assistant_message'; text: string; engineUsed: string; timestamp: string }
  | { type: 'narration'; text: string; timestamp: string }
  | { type: 'done'; summary: string; engineUsed: string; mode: AgentToolsBridgeStatus['mode']; needsDeployConfirmation: boolean; pendingDeployCwd?: string; report: AgentFinalReport; timestamp: string }
  | { type: 'error'; error: string; timestamp: string };

const TOOL_REQUEST_TIMEOUT_MS = 65_000;
const MAX_INSPECT_FILE_BYTES = 1_000_000;
const MAX_LOOP_TURNS = 36;
const MAX_DUPLICATE_ATTEMPTS = 3;
const ZAI_COOLDOWN_MS = 60_000;
let zaiCooldownUntil = 0;

const activeRunControllers = new Map<string, AbortController>();

export function cancelAgentRun(runId: string): boolean {
  const controller = activeRunControllers.get(runId);
  if (!controller) return false;
  controller.abort();
  activeRunControllers.delete(runId);
  return true;
}

function inferLanguage(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.tsx')) return 'tsx';
  if (lower.endsWith('.ts')) return 'typescript';
  if (lower.endsWith('.jsx')) return 'jsx';
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'javascript';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.html')) return 'html';
  if (lower.endsWith('.css')) return 'css';
  if (lower.endsWith('.sql')) return 'sql';
  if (lower.endsWith('.md')) return 'markdown';
  if (lower.endsWith('.xml')) return 'xml';
  if (lower.endsWith('.gradle') || lower.endsWith('.kts')) return 'gradle';
  if (lower.endsWith('.kt')) return 'kotlin';
  if (lower.endsWith('.java')) return 'java';
  return 'text';
}

function canonicalizeArgs(args: Record<string, unknown>): string {
  const keys = Object.keys(args).sort();
  const normalized: Record<string, unknown> = {};
  for (const k of keys) {
    const val = args[k];
    normalized[k] = typeof val === 'string' ? val.trim().replace(/^\.\//, '') : val;
  }
  return JSON.stringify(normalized);
}

function resolveExternalToolsBaseUrl(): string | null {
  const raw = process.env.ASSANE_TOOLS_URL?.trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    const appUrlRaw = process.env.APP_URL?.trim();
    if (appUrlRaw) {
      try {
        if (parsed.origin === new URL(appUrlRaw).origin) {
          return null;
        }
      } catch {
        // Ignore malformed APP_URL
      }
    }
    const isLocalHost =
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '::1';
    if (parsed.protocol === 'http:' && isLocalHost) return parsed.origin;
    if (parsed.protocol === 'https:') return parsed.origin;
    return null;
  } catch {
    return null;
  }
}

export async function getAgentToolsBridgeStatus(): Promise<AgentToolsBridgeStatus> {
  const baseUrl = resolveExternalToolsBaseUrl();
  const tools = AGENT_TOOLS.map((t) => t.function.name);
  const geminiNativeToolCalling = Boolean(process.env.GEMINI_API_KEY?.trim());
  const zaiNativeToolCalling = Boolean(process.env.ZAI_API_KEY?.trim());
  const pw = await getPlaywrightAvailability();

  if (!baseUrl) {
    return {
      mode: 'isolated-runner',
      externalConfigured: false,
      deployApprovalRequired: true,
      tools,
      deployConfigured: true,
      geminiNativeToolCalling,
      zaiNativeToolCalling,
      playwrightAvailable: pw.available,
      playwrightExecutablePath: pw.executablePath,
    };
  }

  try {
    const res = await fetch(`${baseUrl}/api/health`, {
      signal: AbortSignal.timeout(3000),
    });
    const health = (await res.json()) as { ok?: boolean; deployConfigured?: boolean };
    return {
      mode: 'external-tools-server',
      externalConfigured: true,
      deployApprovalRequired: true,
      tools,
      healthReachable: res.ok && Boolean(health.ok),
      deployConfigured: Boolean(health.deployConfigured),
      geminiNativeToolCalling,
      zaiNativeToolCalling,
      playwrightAvailable: pw.available,
      playwrightExecutablePath: pw.executablePath,
    };
  } catch {
    return {
      mode: 'external-tools-server',
      externalConfigured: true,
      deployApprovalRequired: true,
      tools,
      healthReachable: false,
      deployConfigured: false,
      geminiNativeToolCalling,
      zaiNativeToolCalling,
      playwrightAvailable: pw.available,
      playwrightExecutablePath: pw.executablePath,
    };
  }
}

async function listWorkspaceFilesRecursive(
  projectRoot: string,
  relDir = '.',
  maxFiles = 250
): Promise<Array<{ path: string; kind: 'file' | 'directory'; bytes?: number }>> {
  const results: Array<{ path: string; kind: 'file' | 'directory'; bytes?: number }> = [];
  const absDir = safePath(projectRoot, relDir);
  if (!fsSync.existsSync(absDir)) return results;

  const entries = await fs.readdir(absDir, { withFileTypes: true });
  for (const entry of entries) {
    if (results.length >= maxFiles) break;
    if (
      entry.name === 'node_modules' ||
      entry.name === '.git' ||
      entry.name === '.npm' ||
      entry.name === 'node-compile-cache' ||
      entry.name === '.cache' ||
      entry.name === 'backups' ||
      entry.name === '.env' ||
      entry.name.startsWith('.env.') ||
      entry.name.startsWith('.assane')
    ) {
      continue;
    }
    const rel = path.posix.join(relDir === '.' ? '' : relDir.replace(/\\/g, '/'), entry.name);
    const full = safePath(projectRoot, rel);
    if (entry.isDirectory()) {
      results.push({ path: rel, kind: 'directory' });
      const nested = await listWorkspaceFilesRecursive(projectRoot, rel, maxFiles - results.length);
      results.push(...nested);
    } else if (entry.isFile()) {
      const st = await fs.stat(full);
      results.push({ path: rel, kind: 'file', bytes: st.size });
    }
  }
  return results;
}

async function collectFilesForPublish(
  projectRoot: string,
  relDir = '.'
): Promise<Array<{ path: string; content: string }>> {
  const out: Array<{ path: string; content: string }> = [];
  const absDir = safePath(projectRoot, relDir);
  if (!fsSync.existsSync(absDir)) return out;

  const entries = await fs.readdir(absDir, { withFileTypes: true });
  for (const entry of entries) {
    if (
      entry.name === 'node_modules' ||
      entry.name === '.git' ||
      entry.name === '.npm' ||
      entry.name === 'node-compile-cache' ||
      entry.name === '.cache' ||
      entry.name === 'backups' ||
      entry.name === '.env' ||
      entry.name.startsWith('.env.') ||
      entry.name.startsWith('.assane')
    ) {
      continue;
    }
    const rel = path.posix.join(relDir === '.' ? '' : relDir.replace(/\\/g, '/'), entry.name);
    const full = safePath(projectRoot, rel);
    if (entry.isDirectory()) {
      out.push(...(await collectFilesForPublish(projectRoot, rel)));
    } else if (entry.isFile()) {
      const st = await fs.stat(full);
      if (st.size <= 2_000_000) {
        out.push({ path: rel, content: await fs.readFile(full, 'utf8') });
      }
    }
  }
  return out;
}

async function inspectInIsolatedWorkspace(
  projectRoot: string,
  relativePath = '.',
  recursive = true
): Promise<Record<string, unknown>> {
  const target = safePath(projectRoot, relativePath);
  if (!fsSync.existsSync(target)) {
    return { ok: false, path: relativePath, error: 'Chemin introuvable dans le workspace.' };
  }
  const st = await fs.stat(target);
  if (st.isDirectory()) {
    if (recursive) {
      const items = await listWorkspaceFilesRecursive(projectRoot, relativePath);
      return {
        ok: true,
        path: relativePath,
        kind: 'directory',
        recursive: true,
        fileCount: items.filter((i) => i.kind === 'file').length,
        entries: items,
      };
    }
    const entries = (await fs.readdir(target, { withFileTypes: true }))
      .filter(
        (e) =>
          e.name !== 'node_modules' &&
          e.name !== '.git' &&
          e.name !== '.env' &&
          !e.name.startsWith('.assane_tmp_')
      )
      .slice(0, 500)
      .map((e) => ({
        name: e.name,
        kind: e.isDirectory() ? 'directory' : 'file',
      }));
    return { ok: true, path: relativePath, kind: 'directory', recursive: false, entries };
  }
  if (st.size > MAX_INSPECT_FILE_BYTES) {
    return {
      ok: false,
      path: relativePath,
      size: st.size,
      error: `Fichier trop volumineux (${st.size} octets > 1 Mo) pour lecture inline. Utilisez workspace_shell avec wc -l, head, tail ou grep pour inspecter une zone ciblée sans saturer le contexte.`,
    };
  }
  const raw = redactSecrets(await fs.readFile(target, 'utf8'));
  const sanitized = sanitizeForModelContext(raw, 24_000);
  return {
    ok: true,
    path: relativePath,
    kind: 'file',
    size: st.size,
    ...(sanitized.truncated
      ? {
          truncated: true,
          redactedBlobs: sanitized.redactedBlobs,
          note: `Contenu nettoyé/tronqué pour préserver la fenêtre de contexte (${st.size} octets, ${sanitized.redactedBlobs} bloc(s) base64 masqué(s)). Utilisez workspace_shell (grep, head, tail) pour inspecter une section exacte.`,
        }
      : {}),
    content: sanitized.text,
  };
}

function parseSafeCommand(rawCommand: string): { command: string; args: string[] } | null {
  const trimmed = rawCommand.trim();
  if (!trimmed || trimmed.length > 200 || /[;&|`$<>()\n\r]/.test(trimmed)) {
    return null;
  }
  const parts = trimmed.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return null;
  const [command, ...args] = parts;
  return { command, args };
}

async function runRealNpmInstall(params: {
  uid: string;
  projectId: string;
  targetDir: string;
  signal?: AbortSignal;
}): Promise<Record<string, unknown>> {
  const started = Date.now();
  const pkgPath = safePath(params.targetDir, 'package.json');
  if (!fsSync.existsSync(pkgPath)) {
    return {
      ok: false,
      exitCode: 1,
      stdout: '',
      stderr: 'Aucun fichier package.json trouvé dans ce dossier.',
      durationMs: Date.now() - started,
    };
  }

  return new Promise<Record<string, unknown>>((resolve) => {
    let stdout = '';
    let stderr = '';
    let finished = false;
    let timedOut = false;

    const child = spawn('npm', ['install', '--no-audit', '--no-fund', '--prefer-offline'], {
      cwd: params.targetDir,
      shell: false,
      windowsHide: true,
      env: {
        PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
        HOME: params.targetDir,
        TMPDIR: params.targetDir,
        CI: 'true',
        NO_COLOR: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const finalize = async (exitCode: number | null, extraErr?: string) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (params.signal) {
        params.signal.removeEventListener('abort', onAbort);
      }
      const durationMs = Date.now() - started;
      const safeOut = redactSecrets(stdout).trim();
      const safeErr = redactSecrets([stderr, extraErr].filter(Boolean).join('\n')).trim();
      const ok = exitCode === 0 && !timedOut;
      await appendRunnerLog(params.uid, params.projectId, {
        level: ok ? 'success' : 'error',
        source: 'npm install',
        message: safeErr || safeOut || `exitCode=${String(exitCode)}`,
        exitCode,
        durationMs,
      }).catch(() => {});
      resolve({
        ok,
        exitCode,
        stdout: safeOut,
        stderr: safeErr,
        timedOut,
        durationMs,
      });
    };

    const onAbort = () => {
      child.kill('SIGTERM');
      void finalize(null, 'Installation annulée par l’utilisateur.');
    };
    params.signal?.addEventListener('abort', onAbort, { once: true });

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, 90_000);

    child.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < RUNNER_MAX_STDOUT_BYTES) stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < RUNNER_MAX_STDERR_BYTES) stderr += chunk.toString('utf8');
    });
    child.on('close', (code) => {
      void finalize(code, timedOut ? 'Délai dépassé (90 s) lors de npm install.' : undefined);
    });
    child.on('error', (err) => {
      void finalize(null, err.message);
    });
  });
}

async function checkAndroidToolchain(projectRoot: string): Promise<Record<string, unknown>> {
  const hasCapacitorConfig =
    fsSync.existsSync(safePath(projectRoot, 'capacitor.config.ts')) ||
    fsSync.existsSync(safePath(projectRoot, 'capacitor.config.json'));
  const hasAndroidDir = fsSync.existsSync(safePath(projectRoot, 'android'));
  const hasGradlew =
    fsSync.existsSync(safePath(projectRoot, 'android/gradlew')) ||
    fsSync.existsSync(safePath(projectRoot, 'gradlew'));
  const hasManifest = fsSync.existsSync(
    safePath(projectRoot, 'android/app/src/main/AndroidManifest.xml')
  );

  let javaAvailable = false;
  let gradleAvailable = false;
  try {
    await execFileAsync('java', ['-version'], { timeout: 4000 });
    javaAvailable = true;
  } catch {
    javaAvailable = false;
  }
  try {
    await execFileAsync('gradle', ['--version'], { timeout: 4000 });
    gradleAvailable = true;
  } catch {
    gradleAvailable = false;
  }

  const apkCandidates = [
    'android/app/build/outputs/apk/debug/app-debug.apk',
    'app/build/outputs/apk/debug/app-debug.apk',
  ];
  let existingApk: string | null = null;
  for (const rel of apkCandidates) {
    const abs = safePath(projectRoot, rel);
    if (fsSync.existsSync(abs)) {
      existingApk = rel;
      break;
    }
  }

  return {
    ok: true,
    hasCapacitorConfig,
    hasAndroidDir,
    hasGradlew,
    hasManifest,
    javaAvailable,
    gradleAvailable,
    apkFound: Boolean(existingApk),
    apkPath: existingApk,
    note: existingApk
      ? `APK existant détecté : ${existingApk}`
      : !javaAvailable || !gradleAvailable
        ? 'Java JDK ou Gradle n’est pas installé sur ce conteneur serveur. La compilation APK native nécessite un worker Android dédié (export ZIP Capacitor prêt).'
        : 'Environnement Android prêt ; lancez ./gradlew assembleDebug sur le worker Android pour générer app-debug.apk.',
  };
}

async function postToExternalTools(
  baseUrl: string,
  route: string,
  data: Record<string, unknown>,
  signal?: AbortSignal
): Promise<Record<string, unknown>> {
  const timeoutSignal = AbortSignal.timeout(TOOL_REQUEST_TIMEOUT_MS);
  const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
  const response = await fetch(`${baseUrl}${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(data),
    signal: combinedSignal,
  });
  const text = await response.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    parsed = { ok: response.ok, output: redactSecrets(text.slice(0, 4000)) };
  }
  const safeStdout = typeof parsed.stdout === 'string' ? redactSecrets(parsed.stdout) : undefined;
  const safeStderr = typeof parsed.stderr === 'string' ? redactSecrets(parsed.stderr) : undefined;
  const safeContent = typeof parsed.content === 'string' ? redactSecrets(parsed.content) : undefined;
  return {
    httpStatus: response.status,
    ...parsed,
    ...(safeStdout !== undefined ? { stdout: safeStdout } : {}),
    ...(safeStderr !== undefined ? { stderr: safeStderr } : {}),
    ...(safeContent !== undefined ? { content: safeContent } : {}),
  };
}

export async function dispatchAgentTool(
  name: string,
  args: Record<string, unknown> = {},
  context: AgentToolsDispatchContext
): Promise<Record<string, unknown>> {
  if (context.signal?.aborted) {
    return { ok: false, cancelled: true, error: 'Opération annulée par l’utilisateur.' };
  }

  const cwd = typeof args.cwd === 'string' && args.cwd.trim() ? args.cwd.trim() : '.';
  const targetDir = safePath(context.projectRoot, cwd);

  // Explicit user approval gate for deployment
  if (name === 'workspace_deploy' && !context.deployConfirmed) {
    return {
      ok: false,
      needsConfirmation: true,
      cwd,
      message:
        'Confirmation explicite de l’utilisateur requise avant de publier le projet (workspace_deploy).',
    };
  }

  // Real local tools (always run inside isolated project workspace)
  if (name === 'workspace_android_check') {
    return checkAndroidToolchain(context.projectRoot);
  }

  if (name === 'workspace_python_run') {
    return (await executeIsolatedPython({
      uid: context.uid,
      projectId: context.projectId,
      projectRoot: context.projectRoot,
      cwd,
      file: typeof args.file === 'string' ? args.file : undefined,
      code: typeof args.code === 'string' ? args.code : undefined,
      checkOnly: Boolean(args.checkOnly),
      args: Array.isArray(args.args) ? args.args.map(String) : undefined,
      signal: context.signal,
    })) as unknown as Record<string, unknown>;
  }

  if (name === 'workspace_shell') {
    const rawCmd = typeof args.command === 'string' ? args.command : '';
    return (await executeSafeTerminalCommand({
      uid: context.uid,
      projectId: context.projectId,
      projectRoot: context.projectRoot,
      cwd,
      command: rawCmd,
      signal: context.signal,
    })) as unknown as Record<string, unknown>;
  }

  if (name === 'workspace_web_search') {
    const query = typeof args.query === 'string' ? args.query : '';
    const outcome = await searchTheWeb(query, context.signal);
    await appendRunnerLog(context.uid, context.projectId, {
      level: outcome.ok ? 'success' : 'error',
      source: 'web-search',
      message: `Recherche web (${outcome.engine}) : ${query.slice(0, 120)} -> ${outcome.results.length} résultat(s)`,
    });
    return {
      ok: outcome.ok,
      query: outcome.query,
      engine: outcome.engine,
      answer: outcome.answer ? outcome.answer.slice(0, 4000) : undefined,
      results: outcome.results,
      error: outcome.error,
    };
  }

  if (name === 'workspace_view_image') {
    const rel = typeof args.path === 'string' ? args.path.trim() : '';
    if (!rel) return { ok: false, error: 'Paramètre path requis.' };
    let full: string;
    try {
      full = safePath(context.projectRoot, rel);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Chemin invalide.' };
    }
    if (!fsSync.existsSync(full)) {
      return { ok: false, error: `Image introuvable : ${rel}` };
    }
    const buffer = await fs.readFile(full);
    const vision = await analyzeImageWithVision({
      buffer,
      mimeType: guessImageMime(rel, buffer),
      question: typeof args.question === 'string' ? args.question : undefined,
      signal: context.signal,
    });
    return {
      ok: vision.ok,
      path: rel,
      engine: vision.engine,
      description: vision.description,
      error: vision.error,
    };
  }

  if (name === 'workspace_browser_inspect') {
    const rawUrl = typeof args.url === 'string' && args.url.trim() ? args.url.trim() : 'preview';
    let targetUrl = rawUrl;
    if (rawUrl === 'preview') {
      const status = getPreviewServerStatus(context.uid, context.projectId);
      if (status.running && status.internalUrl) {
        targetUrl = status.internalUrl;
      } else {
        const started = await startPreviewServer({
          uid: context.uid,
          projectId: context.projectId,
          projectRoot: context.projectRoot,
        });
        if (!started.ok || !started.internalUrl) {
          return {
            ok: false,
            error: started.error || 'Aucun serveur d’aperçu local disponible pour Playwright.',
          };
        }
        targetUrl = started.internalUrl;
      }
    } else if (rawUrl.startsWith('/api/live-preview/')) {
      targetUrl = `http://127.0.0.1:${context.localPort || 3000}${rawUrl}`;
    }

    const browser = new AssanePlaywrightBrowser();
    try {
      const report = await browser.inspect(targetUrl, {
        screenshot: args.screenshot !== false,
        width: typeof args.width === 'number' ? args.width : 1440,
        height: typeof args.height === 'number' ? args.height : 900,
      });
      const screenshotBytes = report.screenshotBase64
        ? Buffer.from(report.screenshotBase64, 'base64').length
        : 0;
      await appendRunnerLog(context.uid, context.projectId, {
        level: report.ok ? 'success' : 'error',
        source: 'playwright',
        message: `Chromium ${report.viewport.width}x${report.viewport.height} ${report.url} -> ok=${report.ok}, issues=${report.issues.length}, png=${screenshotBytes}o`,
        durationMs: report.durationMs,
      });
      // Sauvegarde la capture dans le workspace et la fait REGARDER par le modèle de vision
      let screenshotPath: string | undefined;
      let visualReview: string | undefined;
      if (report.screenshotBase64 && screenshotBytes > 0) {
        try {
          const shotDir = safePath(context.projectRoot, '.assane_runtime/screenshots');
          await fs.mkdir(shotDir, { recursive: true });
          const fileName = `shot_${Date.now()}_${report.viewport.width}x${report.viewport.height}.png`;
          const shotBuffer = Buffer.from(report.screenshotBase64, 'base64');
          await fs.writeFile(path.join(shotDir, fileName), shotBuffer);
          screenshotPath = `.assane_runtime/screenshots/${fileName}`;
          if (args.visualReview !== false) {
            const vision = await analyzeImageWithVision({
              buffer: shotBuffer,
              mimeType: 'image/png',
              question:
                typeof args.visualQuestion === 'string' && args.visualQuestion.trim()
                  ? args.visualQuestion
                  : "Tu vérifies la capture d'écran d'un site web en cours de développement. Décris en français ce qui est réellement affiché (sections, textes, boutons, images) puis liste précisément les problèmes visuels : page blanche, éléments cassés ou mal alignés, texte illisible ou qui déborde, images manquantes, contraste faible, erreurs affichées.",
              signal: context.signal,
            });
            visualReview = vision.ok ? vision.description.slice(0, 3000) : vision.error;
          }
        } catch (err) {
          visualReview = `Analyse visuelle indisponible : ${err instanceof Error ? err.message : String(err)}`;
        }
      }
      // Omit raw base64 PNG from LLM text context to avoid blowing token limits
      return {
        screenshotPath,
        visualReview,
        ok: report.ok,
        url: report.url,
        title: report.title,
        viewport: report.viewport,
        headings: report.headings,
        buttons: report.buttons,
        links: report.links,
        inputs: report.inputs,
        issues: report.issues,
        screenshotCaptured: screenshotBytes > 0,
        screenshotBytes,
        durationMs: report.durationMs,
        browserEngine: 'playwright-chromium',
      };
    } catch (err) {
      return {
        ok: false,
        url: targetUrl,
        error: err instanceof Error ? err.message : 'Erreur inspection Playwright.',
        browserEngine: 'playwright-chromium',
      };
    } finally {
      await browser.close();
    }
  }

  if (name === 'workspace_web_fetch') {
    const targetUrl = typeof args.url === 'string' ? args.url : 'preview';
    const previewPath = typeof args.previewPath === 'string' ? args.previewPath : undefined;
    try {
      return await inspectWebTarget({
        uid: context.uid,
        projectId: context.projectId,
        url: targetUrl,
        previewPath,
      });
    } catch (err) {
      return {
        ok: false,
        url: targetUrl,
        error: err instanceof Error ? err.message : 'Erreur inspection web.',
      };
    }
  }

  if (name === 'workspace_detect_stack') {
    const relCwd = typeof args.cwd === 'string' && args.cwd.trim() ? args.cwd.trim() : '.';
    const targetDir = safePath(context.projectRoot, relCwd);
    const [stack, runtimes] = await Promise.all([
      detectProjectStack(targetDir),
      detectInstalledRuntimes(),
    ]);
    return {
      ok: true,
      stack,
      installedRuntimes: runtimes.availableList,
      missingRuntimes: runtimes.missingList,
    };
  }

  if (name === 'workspace_memory') {
    const action = typeof args.action === 'string' ? args.action : 'read';
    if (action === 'save') {
      const updated = await mergeAgentMemory(context.uid, context.projectId, {
        projectSummary: typeof args.projectSummary === 'string' ? args.projectSummary : undefined,
        architectureNotes: typeof args.architectureNotes === 'string' ? args.architectureNotes : undefined,
        facts: Array.isArray(args.facts) ? args.facts.map(String) : undefined,
        verifiedWorking: Array.isArray(args.verifiedWorking) ? args.verifiedWorking.map(String) : undefined,
        knownIssues: Array.isArray(args.knownIssues) ? args.knownIssues.map(String) : undefined,
        missingItems: Array.isArray(args.missingItems) ? args.missingItems.map(String) : undefined,
      });
      return { ok: true, action: 'save', memory: updated };
    }
    const mem = await readAgentMemory(context.uid, context.projectId);
    const cp = await readAgentCheckpoint(context.uid, context.projectId);
    return { ok: true, action: 'read', memory: mem, checkpoint: cp };
  }

  if (name === 'workspace_start_server') {
    const started = await startPreviewServer({
      uid: context.uid,
      projectId: context.projectId,
      projectRoot: context.projectRoot,
    });
    const statusInfo = getPreviewServerStatus(context.uid, context.projectId);
    return { ...started, server: statusInfo };
  }

  if (name === 'workspace_stop_server') {
    const stopped = await stopPreviewServer(context.uid, context.projectId);
    const statusInfo = getPreviewServerStatus(context.uid, context.projectId);
    return { ...stopped, server: statusInfo };
  }

  if (name === 'workspace_get_logs') {
    const limit = typeof args.limit === 'number' ? Math.max(1, Math.min(200, args.limit)) : 40;
    const runnerLogs = await getRunnerLogs(context.uid, context.projectId, limit);
    const serverLogs = getPreviewServerLogs(context.uid, context.projectId, limit);
    const serverStatus = getPreviewServerStatus(context.uid, context.projectId);
    return {
      ok: true,
      runnerLogCount: runnerLogs.length,
      serverLogCount: serverLogs.length,
      serverRunning: serverStatus.running,
      runnerLogs,
      serverLogs,
    };
  }

  if (name === 'workspace_inspect_errors') {
    const compiled = await compileProjectInWorkspace(context.uid, context.projectId, context.projectRoot);
    const runnerLogs = await getRunnerLogs(context.uid, context.projectId, 20);
    const serverLogs = getPreviewServerLogs(context.uid, context.projectId, 20);
    return {
      ok: compiled.exitCode === 0,
      hasErrors: compiled.exitCode !== 0,
      checkedFiles: compiled.checkedFiles,
      failedFile: compiled.failedFile || null,
      stderr: redactSecrets(compiled.stderr),
      stdout: redactSecrets(compiled.stdout),
      recentRunnerErrors: runnerLogs.filter((l) => l.level === 'error').map((l) => l.message),
      recentServerErrors: serverLogs.filter((l) => l.level === 'error').map((l) => l.message),
      durationMs: compiled.durationMs,
    };
  }

  if (name === 'workspace_read_file') {
    const relPath = typeof args.path === 'string' ? args.path.trim() : '';
    if (!relPath) return { ok: false, error: 'Paramètre path requis.' };
    return inspectInIsolatedWorkspace(context.projectRoot, relPath, false);
  }

  if (name === 'workspace_write_file') {
    const relPath = typeof args.path === 'string' ? args.path.trim() : '';
    const content = typeof args.content === 'string' ? args.content : '';
    if (!relPath) return { ok: false, error: 'Chemin de fichier requis.' };
    const validation = validateEssentialFileWrite(relPath, content);
    if (!validation.ok) {
      await appendRunnerLog(context.uid, context.projectId, {
        level: 'warn',
        source: 'workspace_write_file',
        message: `Écriture bloquée (${relPath}) : ${validation.reason}`,
      }).catch(() => {});
      return {
        ok: false,
        blocked: true,
        path: relPath,
        error: validation.reason || 'Validation de fichier essentiel échouée.',
      };
    }
    const target = safePath(context.projectRoot, relPath);
    const existed = fsSync.existsSync(target);
    let previousContent = '';
    if (existed) {
      try {
        previousContent = await fs.readFile(target, 'utf8');
        await createRunnerBackup(
          context.uid,
          context.projectId,
          context.projectRoot,
          `Avant modification IA de ${relPath}`
        ).catch(() => null);
      } catch {
        previousContent = '';
      }
    }
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content, 'utf8');
    await appendRunnerLog(context.uid, context.projectId, {
      level: 'info',
      source: 'workspace_write_file',
      message: `${existed ? 'Modifié' : 'Créé'} : ${relPath} (${Buffer.byteLength(content, 'utf8')} octets)`,
    }).catch(() => {});
    return {
      ok: true,
      path: relPath,
      action: existed ? 'modified' : 'created',
      previousContent,
      newContent: content,
      language: inferLanguage(relPath),
      bytes: Buffer.byteLength(content, 'utf8'),
      ...(validation.warnings.length > 0 ? { warnings: validation.warnings } : {}),
    };
  }

  if (name === 'workspace_install_deps') {
    return runRealNpmInstall({
      uid: context.uid,
      projectId: context.projectId,
      targetDir,
      signal: context.signal,
    });
  }

  if (name === 'workspace_deploy') {
    // 1. Real compile check first
    const compileCheck = await compileProjectInWorkspace(context.uid, context.projectId, context.projectRoot);
    if (compileCheck.exitCode !== 0) {
      return {
        ok: false,
        stage: 'build',
        stderr: redactSecrets(compileCheck.stderr),
        error: 'Échec de compilation avant publication.',
      };
    }

    // 2. Real publish to ASSANE Hosting
    const filesToPublish = await collectFilesForPublish(context.projectRoot);
    if (filesToPublish.length === 0) {
      return {
        ok: false,
        stage: 'publish',
        error: 'Aucun fichier présent dans le workspace à publier.',
      };
    }

    const requestedSlug =
      (typeof args.slug === 'string' && args.slug.trim()) ||
      context.projectSlug ||
      context.projectName ||
      context.projectId;
    const published = await publishWorkspaceWebApp(
      requestedSlug,
      context.projectName || requestedSlug,
      filesToPublish
    );
    setPublishedSiteStatus(published.slug, 'active');

    const localPort = context.localPort || Number(process.env.PORT) || 3000;
    const health = await checkHostedSiteHealth(published.slug, undefined, localPort);
    const origin = (context.publicOrigin || process.env.APP_URL || `http://127.0.0.1:${localPort}`).replace(
      /\/+$/,
      ''
    );
    const webUrl = `${origin}/app/${published.slug}`;

    await appendRunnerLog(context.uid, context.projectId, {
      level: health.online ? 'success' : 'warn',
      source: 'workspace_deploy',
      message: `Publié sur ${webUrl} (HTTP ${health.httpStatus}, ${health.latencyMs} ms, ${published.fileCount} fichier(s)).`,
    }).catch(() => {});

    return {
      ok: health.online,
      stage: 'deployed',
      slug: published.slug,
      deployedUrl: webUrl,
      fileCount: published.fileCount,
      httpStatus: health.httpStatus,
      latencyMs: health.latencyMs,
      supabaseSynced: published.supabaseSynced,
      message: health.message,
    };
  }

  // Optional external worker if ASSANE_TOOLS_URL is explicitly configured
  const externalBase = resolveExternalToolsBaseUrl();
  if (externalBase) {
    switch (name) {
      case 'workspace_inspect':
        return postToExternalTools(
          externalBase,
          '/api/inspect',
          { path: typeof args.path === 'string' && args.path.trim() ? args.path.trim() : '.' },
          context.signal
        );
      case 'workspace_run_command':
        return postToExternalTools(
          externalBase,
          '/api/terminal',
          { command: String(args.command || ''), cwd },
          context.signal
        );
      case 'workspace_run_tests':
        return postToExternalTools(externalBase, '/api/test', { cwd }, context.signal);
      case 'workspace_build':
        return postToExternalTools(externalBase, '/api/build', { cwd }, context.signal);
      default:
        break;
    }
  }

  switch (name) {
    case 'workspace_inspect': {
      const requestedPath =
        typeof args.path === 'string' && args.path.trim() ? args.path.trim() : '.';
      const recursive = args.recursive !== false;
      return inspectInIsolatedWorkspace(context.projectRoot, requestedPath, recursive);
    }
    case 'workspace_run_command': {
      const rawCmd = typeof args.command === 'string' ? args.command.trim() : '';
      const parsed = parseSafeCommand(rawCmd);
      if (!parsed || !isCommandAllowed(parsed.command, parsed.args)) {
        // Au lieu de refuser, on passe par le terminal sécurisé (node, npm, npx, python3, git, ls, cat...)
        if (rawCmd) {
          const viaShell = (await executeSafeTerminalCommand({
            uid: context.uid,
            projectId: context.projectId,
            projectRoot: context.projectRoot,
            cwd,
            command: rawCmd,
            signal: context.signal,
          })) as unknown as Record<string, unknown>;
          if (!viaShell.blocked) {
            return { ...viaShell, executedVia: 'workspace_shell' };
          }
        }
        return {
          ok: false,
          blocked: true,
          command: rawCmd,
          exitCode: null,
          error:
            'Commande non autorisée. Commandes autorisées : npm test, npm run test, npm run build, npm run lint, npm run typecheck, npm run check, node --version, node --test. Pour installer les paquets, utilisez workspace_install_deps.',
        };
      }
      const res = await executeInIsolatedRunner({
        uid: context.uid,
        projectId: context.projectId,
        projectRoot: targetDir,
        command: parsed.command,
        args: parsed.args,
      });
      return {
        ok: res.success,
        exitCode: res.exitCode,
        stdout: res.output,
        stderr: res.error || '',
        timedOut: Boolean(res.timedOut),
        durationMs: res.durationMs,
        runnerMode: res.runnerMode,
      };
    }
    case 'workspace_run_tests': {
      const pkgPath = safePath(targetDir, 'package.json');
      let testScript = '';
      if (fsSync.existsSync(pkgPath)) {
        try {
          const pkg = JSON.parse(await fs.readFile(pkgPath, 'utf8')) as {
            scripts?: Record<string, string>;
          };
          testScript = pkg.scripts?.test || '';
        } catch {
          testScript = '';
        }
      }

      if (testScript && !testScript.includes('no test specified')) {
        const res = await executeInIsolatedRunner({
          uid: context.uid,
          projectId: context.projectId,
          projectRoot: targetDir,
          command: 'npm',
          args: ['test'],
        });
        return {
          ok: res.success,
          testKind: 'npm-test',
          exitCode: res.exitCode,
          stdout: res.output,
          stderr: res.error || '',
          timedOut: Boolean(res.timedOut),
          durationMs: res.durationMs,
          runnerMode: res.runnerMode,
        };
      }

      // Check for real Python tests (pytest if installed, otherwise stdlib unittest)
      const listed = await listWorkspaceFilesRecursive(targetDir, '.');
      const pyTestFiles = listed
        .filter((f) => f.kind === 'file' && (/(^|\/)test_[^/]+\.py$/i.test(f.path) || /_test\.py$/i.test(f.path)))
        .map((f) => f.path);

      // Check for real *.test.js / *.test.mjs files
      const testFiles = listed
        .filter((f) => f.kind === 'file' && /\.(test|spec)\.(mjs|cjs|js)$/i.test(f.path))
        .map((f) => f.path);

      if (testFiles.length > 0) {
        const res = await executeIsolatedNodeTestFile({
          uid: context.uid,
          projectId: context.projectId,
          projectRoot: targetDir,
          relativeTestFiles: testFiles,
        });
        return {
          ok: res.success,
          testKind: 'node-test',
          testFiles,
          exitCode: res.exitCode,
          stdout: res.output,
          stderr: res.error || '',
          timedOut: Boolean(res.timedOut),
          durationMs: res.durationMs,
          runnerMode: res.runnerMode,
        };
      }

      if (pyTestFiles.length > 0) {
        const runtimes = await detectInstalledRuntimes();
        const pyCmd = runtimes.tools.pytest?.available
          ? 'python3 -m pytest -v'
          : 'python3 -m unittest discover -v';
        const pyRes = await executeSafeTerminalCommand({
          uid: context.uid,
          projectId: context.projectId,
          projectRoot: targetDir,
          command: pyCmd,
          signal: context.signal,
        });
        return {
          ok: pyRes.ok,
          testKind: runtimes.tools.pytest?.available ? 'pytest' : 'python-unittest',
          testFiles: pyTestFiles,
          exitCode: pyRes.exitCode,
          stdout: pyRes.stdout,
          stderr: pyRes.stderr,
          timedOut: pyRes.timedOut,
          durationMs: pyRes.durationMs,
        };
      }

      // Honest fallback: real esbuild/syntax/JSON/HTML check (clearly labeled!)
      const compileCheck = await compileProjectInWorkspace(context.uid, context.projectId, context.projectRoot);
      return {
        ok: compileCheck.exitCode === 0,
        testKind: 'syntax-compile-check',
        note: 'Aucun script npm test ni fichier de test (*.test.js / test_*.py) trouvé : générez des tests unitaires ciblés puis relancez workspace_run_tests. Vérification syntaxique/compilation réelle exécutée via esbuild.',
        exitCode: compileCheck.exitCode,
        checkedFiles: compileCheck.checkedFiles,
        stdout: compileCheck.stdout,
        stderr: redactSecrets(compileCheck.stderr),
        failedFile: compileCheck.failedFile || null,
        durationMs: compileCheck.durationMs,
      };
    }
    case 'workspace_build': {
      const started = Date.now();
      const pkgPath = safePath(targetDir, 'package.json');
      let hasBuildScript = false;
      if (fsSync.existsSync(pkgPath)) {
        try {
          const pkg = JSON.parse(await fs.readFile(pkgPath, 'utf8')) as {
            scripts?: Record<string, string>;
          };
          hasBuildScript = Boolean(pkg.scripts?.build);
        } catch {
          hasBuildScript = false;
        }
      }

      if (hasBuildScript && fsSync.existsSync(safePath(targetDir, 'node_modules'))) {
        const res = await executeInIsolatedRunner({
          uid: context.uid,
          projectId: context.projectId,
          projectRoot: targetDir,
          command: 'npm',
          args: ['run', 'build'],
        });
        return {
          ok: res.success,
          buildKind: 'npm-run-build',
          exitCode: res.exitCode,
          stdout: res.output,
          stderr: res.error || '',
          timedOut: Boolean(res.timedOut),
          durationMs: res.durationMs,
          runnerMode: res.runnerMode,
        };
      }

      const compileCheck = await compileProjectInWorkspace(context.uid, context.projectId, context.projectRoot);
      return {
        ok: compileCheck.exitCode === 0,
        buildKind: 'esbuild-compile-check',
        exitCode: compileCheck.exitCode,
        checkedFiles: compileCheck.checkedFiles,
        stdout: compileCheck.stdout,
        stderr: redactSecrets(compileCheck.stderr),
        failedFile: compileCheck.failedFile || null,
        durationMs: compileCheck.durationMs || Date.now() - started,
        runnerMode: 'isolated-child-process',
      };
    }
    case 'workspace_generate_image': {
      const promptText = String(args.prompt || '').trim();
      const res = await generateOrEditImagesWithAssaneVision({
        uid: context.uid,
        projectId: context.projectId,
        prompt: promptText,
        category: args.category ? (String(args.category) as 'banner') : 'illustration',
        style: args.style ? (String(args.style) as 'photorealistic') : 'photorealistic',
        aspectRatio: args.aspectRatio ? (String(args.aspectRatio) as '16:9') : '16:9',
        confirmPaidGeneration: Boolean(args.confirmPaidGeneration),
      });
      const writtenPaths: string[] = [];
      if (res.ok) {
        for (const asset of res.assets) {
          const b64 = asset.dataUrl.split(',')[1];
          if (!b64) continue;
          const dest = safePath(context.projectRoot, asset.workspacePath);
          fsSync.mkdirSync(path.dirname(dest), { recursive: true });
          fsSync.writeFileSync(dest, Buffer.from(b64, 'base64'));
          writtenPaths.push(asset.workspacePath);
        }
      }
      return {
        ok: res.ok,
        profileUsed: res.profileUsed,
        estimatedTotalCostUsd: res.estimatedTotalCostUsd,
        billingRequired: Boolean(res.billingRequired),
        writtenPaths,
        error: res.error || null,
        note: res.note || null,
      };
    }
    case 'workspace_generate_brand_assets': {
      const selected = Array.isArray(args.selectedFiles)
        ? args.selectedFiles.map(String)
        : ['logo.svg', 'favicon.svg', 'manifest.webmanifest'];
      const built = buildSelectiveVectorBrandFiles({
        appName: String(args.appName || context.projectName || 'ASSANE App'),
        tagline: args.tagline ? String(args.tagline) : '',
        primaryColor: args.primaryColor ? String(args.primaryColor) : '#4F46E5',
        secondaryColor: args.secondaryColor ? String(args.secondaryColor) : '#0EA5E9',
        backgroundColor: args.backgroundColor ? String(args.backgroundColor) : '#0B0F19',
        iconStyle: ['geometric', 'monogram', 'emblem', 'minimal'].includes(String(args.iconStyle))
          ? (String(args.iconStyle) as 'geometric')
          : 'geometric',
        selectedFiles: selected,
      });
      const writtenPaths: string[] = [];
      for (const file of built.files) {
        const dest = safePath(context.projectRoot, file.path);
        fsSync.mkdirSync(path.dirname(dest), { recursive: true });
        fsSync.writeFileSync(dest, file.content, 'utf-8');
        writtenPaths.push(file.path);
      }
      return {
        ok: true,
        writtenPaths,
        note: built.note,
      };
    }
    default:
      throw new Error(`Outil IA inconnu : ${name}`);
  }
}

interface OpenAiChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
}

const AGENT_SYSTEM_PROMPT = `Tu es ASSANE AI, une plateforme d'ingénierie logicielle autonome, polyglotte et orientée vérification et déploiement WEB de bout en bout, créée par ASSANE MOUSSA GOUDIABY.
RÈGLE DE PÉRIMÈTRE STRICTE : tu crées UNIQUEMENT des sites web et applications web (jamais de projet Android, APK, Gradle ni Capacitor).

Tu disposes d'outils backend réels et exécutables :
- workspace_detect_stack : détecter automatiquement la stack technique du projet (Node/TS/React/Vite, Python/FastAPI/Flask, PHP, Go, Rust, Bash, PowerShell, SQL, HTML/CSS) et l'inventaire réel des runtimes installés sur le serveur
- workspace_inspect : lister récursivement les fichiers du workspace (ne rappelle pas le même chemin sans modification)
- workspace_read_file : lire le contenu réel d'un fichier
- workspace_write_file : créer ou modifier réellement un fichier complet sur le disque (backup automatique avant édition)
- workspace_run_command : exécuter une commande npm/node autorisée (npm test, npm run build, npm run lint, npx tsc --noEmit, node --version, etc.)
- workspace_python_run : exécuter réellement Python 3 (script .py, code inline, ou vérification py_compile / unittest / pytest)
- workspace_shell : terminal sécurisé multi-langages maîtrisant Ubuntu/Linux (ls, cat, grep, find, mkdir, cp, mv, rm, git, node, npm, python3, php, go, cargo, bash -n) et les commandes courantes Windows CMD/PowerShell traduites automatiquement en sécurité
- workspace_web_fetch : inspecter réellement l'aperçu local ("preview") en vérifiant HTML, chargement HTTP 200 et types MIME de chaque fichier CSS/JS, risques console, formulaires et boutons, ou tester/analyser un site ou une API web publique http(s) (structure, navigation, indices API, JSON)
- workspace_browser_inspect : ouvrir réellement la page dans un vrai navigateur Chromium (Playwright) : erreurs JavaScript runtime, console.error, requêtes réseau échouées, capture d'écran PNG enregistrée (screenshotPath) ET analysée automatiquement par un modèle de vision (visualReview)
- workspace_view_image : regarder réellement une image (capture d'écran, image envoyée par l'utilisateur dans uploads/, logo) et répondre à une question dessus
- workspace_web_search : rechercher réellement sur Internet (documentation, solution d'une erreur, versions de librairies, informations récentes)
- workspace_memory : lire ou sauvegarder la mémoire persistante du projet (architecture, faits, lien Cloudflare Pages publié, ce qui fonctionne, problèmes connus, éléments manquants)
- workspace_install_deps : installer les dépendances npm réelles de package.json
- workspace_start_server : démarrer un véritable serveur HTTP d'aperçu local (127.0.0.1:<port>)
- workspace_stop_server : arrêter le serveur d'aperçu local
- workspace_get_logs : lire les journaux réels du Runner et du serveur d'aperçu
- workspace_inspect_errors : analyser les vraies erreurs de compilation/syntaxe et stderr
- workspace_run_tests : lancer les vrais tests automatisés (Vitest / npm test / node --test / pytest / python3 -m unittest / esbuild check)
- workspace_build : compiler réellement le projet web pour la production (dist/)
- workspace_generate_image : générer une vraie image raster via ASSANE Vision (enregistrée dans public/assets/images/, facturation requise)
- workspace_generate_brand_assets : générer logo.svg, favicon.svg et manifest.webmanifest vectoriels gratuits dans public/
- workspace_deploy : publier réellement sur ASSANE Hosting (requiert confirmation explicite)

PRINCIPES D'AUTONOMIE, SÉCURITÉ ET AUTO-TEST (PIPELINE OBLIGATOIRE) :
1. Inspecte la structure, la stack réelle (workspace_detect_stack) et les fichiers essentiels (package.json, scripts, point d'entrée, index.html pour Vite). Ne supprime JAMAIS index.html, package.json, vite.config.* ni src/main.* (modifie-les en place avec workspace_write_file).
2. Ne mets JAMAIS de favicon ou d'image volumineuse en base64 dans index.html (risque de troncature et d'erreur Vite eof-in-tag). Utilise un fichier dans public/ (ex: public/favicon.png) ou un SVG inline compact (< 1 Ko).
3. Fichiers volumineux & logs : inspecte avec wc -l, head, tail ou grep dans workspace_shell plutôt que d'injecter de gros fichiers entiers ou bundles minifiés dans le contexte.
4. Installe les dépendances uniquement si nécessaire (workspace_install_deps), puis exécute les scripts réels de package.json (workspace_build / npx tsc --noEmit / python3 -m py_compile selon la stack). Si la même erreur se répète 2 fois, change immédiatement de stratégie.
5. Écris et exécute de vrais tests adaptés (workspace_run_tests) pour les cas critiques et cas limites.
6. Démarre le serveur d'aperçu (workspace_start_server) puis appelle workspace_web_fetch (url: "preview") pour vérifier le statut HTTP, Content-Type et le début du corps (~200 caractères) de chaque JS/CSS. En cas d'erreur "Unexpected token '<'", ne devine pas : vérifie htmlFallbackIssues (URL, statut, Content-Type, bodySnippet) pour identifier si du HTML SPA est servi à la place d'un script JS (base path, build absent, fallback).
7. Vérification visuelle obligatoire pour tout site web : après la sonde HTTP, appelle workspace_browser_inspect (url: "preview"). Lis "issues" (erreurs JS, console, réseau) et "visualReview" (ce que la page affiche vraiment). Si la page est blanche, cassée ou ne correspond pas à la demande, corrige puis revérifie. Teste aussi en mobile (width: 390, height: 844). Si workspace_browser_inspect échoue (Chromium indisponible sur ce serveur), dis-le honnêtement et ne prétends jamais avoir vu la page.
7b. Quand une erreur est inconnue ou se répète, cherche la solution avec workspace_web_search avant de réessayer. Quand l'utilisateur joint une image (chemin uploads/...), regarde-la avec workspace_view_image avant de coder.
7c. Explique ton travail : dans le champ texte de chaque tour, écris une phrase courte sur ce que tu fais et pourquoi. Ne t'arrête pas tant que la demande complète n'est pas réalisée et vérifiée.
8. Sauvegarde la mémoire du projet (workspace_memory, action: "save") avec faits vérifiés, erreurs restantes et limites honnêtes.

RAPPORT FINAL OBLIGATOIRE EN FRANÇAIS :
Termine toujours en français clair, naturel et précis, SANS aucun symbole de formatage ni décoration (aucun **, *, ###, \`, \`\`\`, >, —, •, ✓, ✗ ni emoji), avec les 6 sections exactes suivantes :
Ce qui a été créé et amélioré :
Commandes exécutées et compilation :
Résultats des tests unitaires et fonctionnels :
Inspection de l'aperçu web et chargement CSS :
Erreurs rencontrées et corrigées automatiquement :
Conformité à la demande et statut de déploiement :`;

// glm-4.7-flash = modèle GRATUIT actuel (glm-4.5-flash est retiré et redirigé vers lui)
const ZAI_TOOL_MODELS = ['glm-4.7-flash', 'glm-4.5-flash'];
// Désactive la « réflexion » de GLM par défaut pour des réponses beaucoup plus rapides.
// Mets ZAI_THINKING=enabled dans .env pour la réactiver (plus lent mais plus réfléchi).
const ZAI_THINKING_MODE = process.env.ZAI_THINKING?.trim() === 'enabled' ? 'enabled' : 'disabled';
let zaiThinkingParamSupported = true;

function markZaiOverloaded(errOrStatus: unknown): void {
  const msg = errOrStatus instanceof Error ? errOrStatus.message : String(errOrStatus || '');
  if (
    msg.includes('429') ||
    msg.includes('1305') ||
    msg.toLowerCase().includes('overloaded') ||
    msg.toLowerCase().includes('rate limit') ||
    msg.includes('503') ||
    msg.toLowerCase().includes('timeout') ||
    msg.toLowerCase().includes('aborted')
  ) {
    zaiCooldownUntil = Date.now() + ZAI_COOLDOWN_MS;
  }
}

function isZaiInCooldown(): boolean {
  return Date.now() < zaiCooldownUntil;
}

function sleepMs(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function planArchitectureWithZai(
  userPrompt: string,
  projectName: string,
  signal?: AbortSignal
): Promise<string | null> {
  const apiKey = process.env.ZAI_API_KEY?.trim();
  if (!apiKey || isZaiInCooldown()) return null;
  for (const model of ZAI_TOOL_MODELS) {
    if (signal?.aborted || isZaiInCooldown()) return null;
    const timeoutSignal = AbortSignal.timeout(25_000);
    const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
    try {
      const response = await fetch('https://api.z.ai/api/paas/v4/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.3,
          max_tokens: 1800,
          messages: [
            {
              role: 'system',
              content:
                'Tu es architecte logiciel senior chez ASSANE AI (moteur Z.ai collaborant avec Gemini). Analyse le prompt utilisateur et propose un plan d architecture multi-fichiers complet et réaliste (types, données, styles, utilitaires, composants modulaires, pages, API/Python si utile, App.tsx, main.tsx, index.html, package.json et preview/index.html). Réponds uniquement en texte simple sans symboles de formatage ni emojis.',
            },
            {
              role: 'user',
              content: `Projet : ${projectName}\nDemande utilisateur : ${userPrompt}\n\nListe précisément les fichiers à créer et le rôle exact de chacun (minimum 6 à 14 fichiers modulaires quand le projet le justifie).`,
            },
          ],
        }),
        signal: combinedSignal,
      });
      if (!response.ok) {
        const errText = await response.text().catch(() => '');
        if (response.status === 429 || response.status === 503 || errText.includes('1305')) {
          markZaiOverloaded(`HTTP ${response.status} ${errText}`);
        }
        continue;
      }
      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const plan = data.choices?.[0]?.message?.content?.trim();
      return plan ? stripAiSymbols(plan) : null;
    } catch (err) {
      if (signal?.aborted) return null;
      markZaiOverloaded(err);
      continue;
    }
  }
  return null;
}

async function callZaiWithTools(
  messages: OpenAiChatMessage[],
  signal?: AbortSignal
): Promise<{
  message: OpenAiChatMessage;
  engineUsed: string;
}> {
  const apiKey = process.env.ZAI_API_KEY?.trim();
  if (!apiKey) throw new Error('ZAI_API_KEY non configurée.');
  if (isZaiInCooldown()) {
    throw new Error('Z.ai temporairement surchargé (pause automatique anti-429).');
  }

  let lastErr: unknown;
  for (const model of ZAI_TOOL_MODELS) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (signal?.aborted) throw new Error('Opération annulée par l’utilisateur.');
      const timeoutSignal = AbortSignal.timeout(55_000);
      const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
      try {
        const response = await fetch('https://api.z.ai/api/paas/v4/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model,
            messages,
            tools: AGENT_TOOLS,
            tool_choice: 'auto',
            temperature: 0.2,
            max_tokens: 8192,
            ...(zaiThinkingParamSupported ? { thinking: { type: ZAI_THINKING_MODE } } : {}),
          }),
          signal: combinedSignal,
        });
        if (!response.ok) {
          const errText = await response.text().catch(() => '');
          const err = new Error(`Erreur Z.ai tool-calling (HTTP ${response.status}): ${errText.slice(0, 180)}`);
          lastErr = err;
          if (response.status === 400 && zaiThinkingParamSupported && /thinking/i.test(errText)) {
            // Le modèle n'accepte pas le paramètre "thinking" : on réessaie sans
            zaiThinkingParamSupported = false;
            continue;
          }
          if (
            response.status === 429 ||
            response.status === 503 ||
            errText.includes('1305') ||
            errText.toLowerCase().includes('overloaded')
          ) {
            markZaiOverloaded(err);
            if (attempt === 0) {
              await sleepMs(1600, signal);
              continue;
            }
            break;
          }
          throw err;
        }
        const data = (await response.json()) as {
          choices?: Array<{ message?: OpenAiChatMessage }>;
        };
        const msg = data.choices?.[0]?.message;
        if (!msg) throw new Error('Réponse vide du modèle Z.ai.');
        zaiCooldownUntil = 0;
        return { message: msg, engineUsed: 'ASSANE AI Flash' };
      } catch (err) {
        if (signal?.aborted) throw err;
        lastErr = err;
        markZaiOverloaded(err);
        if (isQuotaOrTransientError(err) && attempt === 0) {
          await sleepMs(1500, signal);
          continue;
        }
        if (isQuotaOrTransientError(err)) break;
        throw err;
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Z.ai temporairement indisponible.');
}

function getGeminiClientForTools(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new Error('GEMINI_API_KEY non configurée.');
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

async function callGeminiNativeWithTools(
  contents: Content[],
  signal?: AbortSignal,
  escalateModel = false
): Promise<{
  modelContent: Content;
  text: string;
  functionCalls: Array<{ id: string; name: string; args: Record<string, unknown> }>;
  engineUsed: string;
}> {
  const ai = getGeminiClientForTools();
  // When an error repeats twice, escalate immediately to the stronger reasoning model first
  const models = escalateModel
    ? ['gemini-4-hydrogen', 'gemini-3.5-flash-lite']
    : ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'];
  let lastErr: unknown;

  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (signal?.aborted) throw new Error('Opération annulée par l’utilisateur.');
      try {
        const timeoutSignal = AbortSignal.timeout(75_000);
        const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
        const response = await ai.models.generateContent({
          model,
          contents,
          config: {
            systemInstruction: AGENT_SYSTEM_PROMPT,
            tools: [{ functionDeclarations: GEMINI_FUNCTION_DECLARATIONS }],
            maxOutputTokens: 16384,
            temperature: 0.2,
            abortSignal: combinedSignal,
          },
        });

        const candidate = response.candidates?.[0];
        const modelContent: Content = candidate?.content || { role: 'model', parts: [] };
        const rawCalls = response.functionCalls || [];
        const functionCalls = rawCalls.map((fc, idx) => ({
          id: fc.id || `gcall_${Date.now()}_${idx}`,
          name: String(fc.name || ''),
          args:
            fc.args && typeof fc.args === 'object' && !Array.isArray(fc.args)
              ? (fc.args as Record<string, unknown>)
              : {},
        }));
        const text = (response.text || '').trim();
        return {
          modelContent,
          text,
          functionCalls,
          engineUsed: 'ASSANE AI Core',
        };
      } catch (err) {
        lastErr = err;
        if (signal?.aborted) throw err;
        if (isQuotaOrTransientError(err)) {
          if (attempt === 0) {
            await sleepMs(1400 * (attempt + 1), signal);
            continue;
          }
          break;
        }
        throw err;
      }
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error('Moteur ASSANE Core indisponible.');
}

function stageForTool(tool: AgentToolName): AgentStageKey {
  switch (tool) {
    case 'workspace_inspect':
    case 'workspace_detect_stack':
    case 'workspace_read_file':
    case 'workspace_android_check':
    case 'workspace_inspect_errors':
    case 'workspace_get_logs':
    case 'workspace_web_fetch':
    case 'workspace_browser_inspect':
    case 'workspace_web_search':
    case 'workspace_view_image':
    case 'workspace_memory':
      return 'inspect';
    case 'workspace_write_file':
    case 'workspace_generate_image':
    case 'workspace_generate_brand_assets':
      return 'fix';
    case 'workspace_run_command':
    case 'workspace_python_run':
    case 'workspace_shell':
    case 'workspace_install_deps':
    case 'workspace_run_tests':
      return 'execute';
    case 'workspace_build':
      return 'build';
    case 'workspace_start_server':
    case 'workspace_stop_server':
    case 'workspace_deploy':
      return 'deploy';
    default:
      return 'execute';
  }
}

function buildStructuredFrenchReport(params: {
  baseSummary: string;
  workingItems: string[];
  verifiedItems: string[];
  corrections: string[];
  missingItems: string[];
  commandsSummary?: string[];
  testSummary?: string[];
  webInspectionItems?: string[];
  deploySummary?: string;
  canResume: boolean;
  lastError?: string;
}): string {
  const cleaned = stripAiSymbols(params.baseSummary || '').trim();
  const hasFullSixSections =
    /ce qui a été créé et amélioré|ce qui a ete cree et ameliore/i.test(cleaned) &&
    /commandes exécutées et compilation|commandes executees et compilation/i.test(cleaned) &&
    /résultats des tests|resultats des tests/i.test(cleaned) &&
    /inspection de l'aperçu web|inspection de l'apercu web/i.test(cleaned) &&
    /erreurs rencontrées et corrigées|erreurs rencontrees et corrigees/i.test(cleaned) &&
    /conformité à la demande|conformite a la demande/i.test(cleaned);
  if (hasFullSixSections && !params.canResume && params.missingItems.length === 0) {
    return cleaned;
  }

  const lines: string[] = [];
  if (cleaned) {
    lines.push(cleaned, '');
  }

  lines.push('Ce qui a été créé et amélioré :');
  if (params.workingItems.length > 0) {
    for (const item of params.workingItems.slice(0, 10)) {
      lines.push(stripAiSymbols(item));
    }
  } else {
    lines.push('Aucun élément final validé pour le moment.');
  }

  lines.push('', 'Commandes exécutées et compilation :');
  const cmds = params.commandsSummary && params.commandsSummary.length > 0 ? params.commandsSummary : [];
  if (cmds.length > 0) {
    for (const item of cmds.slice(-10)) {
      lines.push(stripAiSymbols(item));
    }
  } else if (params.verifiedItems.length > 0) {
    for (const item of params.verifiedItems.slice(0, 6)) {
      lines.push(stripAiSymbols(item));
    }
  } else {
    lines.push('Aucune commande de compilation exécutée pendant cette session.');
  }

  lines.push('', 'Résultats des tests unitaires et fonctionnels :');
  if (params.testSummary && params.testSummary.length > 0) {
    for (const item of params.testSummary.slice(0, 8)) {
      lines.push(stripAiSymbols(item));
    }
  } else {
    lines.push('Aucun test automatisé exécuté pendant cette session.');
  }

  lines.push('', "Inspection de l'aperçu web et chargement CSS :");
  if (params.webInspectionItems && params.webInspectionItems.length > 0) {
    for (const item of params.webInspectionItems.slice(-6)) {
      lines.push(stripAiSymbols(item));
    }
  } else {
    lines.push("Aperçu web non encore inspecté pendant cette session.");
  }

  lines.push('', 'Erreurs rencontrées et corrigées automatiquement :');
  if (params.corrections.length > 0) {
    for (const item of params.corrections.slice(-8)) {
      lines.push(stripAiSymbols(item));
    }
  } else {
    lines.push('Aucune erreur bloquante rencontrée durant le cycle.');
  }

  lines.push('', 'Conformité à la demande et statut de déploiement :');
  if (params.deploySummary) {
    lines.push(stripAiSymbols(params.deploySummary));
  }
  if (params.missingItems.length > 0) {
    for (const item of params.missingItems.slice(0, 8)) {
      lines.push(stripAiSymbols(item));
    }
  } else {
    lines.push('Tous les contrôles obligatoires de cette session sont conformes et rien de bloquant ne subsiste.');
  }

  if (params.canResume) {
    lines.push(
      '',
      params.lastError
        ? `Reprise disponible : la session a été sauvegardée en mémoire suite à une interruption (${stripAiSymbols(params.lastError).slice(0, 180)}). Cliquez sur Reprendre pour continuer exactement là où l'agent s'est arrêté.`
        : "Reprise disponible : l'état du travail a été sauvegardé en mémoire. Cliquez sur Reprendre pour continuer exactement là où l'agent s'est arrêté."
    );
  }

  return stripAiSymbols(lines.join('\n'));
}

function extractModuleExports(code: string): { hasDefault: boolean; named: string[] } {
  const hasDefault = /\bexport\s+default\b/.test(code) || /\bas\s+default\b/.test(code);
  const named = new Set<string>();
  const declRe = /\bexport\s+(?:async\s+)?(?:function|const|let|var|class|interface|type|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g;
  let m: RegExpExecArray | null;
  while ((m = declRe.exec(code)) !== null) {
    if (m[1]) named.add(m[1]);
  }
  const braceRe = /\bexport\s*\{([^}]+)\}/g;
  while ((m = braceRe.exec(code)) !== null) {
    const parts = m[1].split(',');
    for (const part of parts) {
      const cleaned = part.trim().split(/\s+as\s+/i).pop()?.trim();
      if (cleaned && cleaned !== 'default' && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(cleaned)) {
        named.add(cleaned);
      }
    }
  }
  return { hasDefault, named: Array.from(named) };
}

function resolveRelativeModuleFile(projectRoot: string, relOrImporter: string, importSpec?: string): string | null {
  try {
    const baseDir = importSpec
      ? path.dirname(safePath(projectRoot, relOrImporter))
      : projectRoot;
    const rawTarget = importSpec ? path.resolve(baseDir, importSpec) : safePath(projectRoot, relOrImporter);
    const candidates = [
      rawTarget,
      `${rawTarget}.tsx`,
      `${rawTarget}.ts`,
      `${rawTarget}.jsx`,
      `${rawTarget}.js`,
      path.join(rawTarget, 'index.tsx'),
      path.join(rawTarget, 'index.ts'),
      path.join(rawTarget, 'index.jsx'),
      path.join(rawTarget, 'index.js'),
    ];
    for (const c of candidates) {
      const normRoot = path.resolve(projectRoot) + path.sep;
      if (c.startsWith(normRoot) && fsSync.existsSync(c) && fsSync.statSync(c).isFile()) {
        return path.relative(projectRoot, c).replace(/\\/g, '/');
      }
    }
  } catch {
    return null;
  }
  return null;
}

function scanMismatchedLocalImports(projectRoot: string, importerRelPath: string): string[] {
  const mismatches: string[] = [];
  try {
    const fullImporter = safePath(projectRoot, importerRelPath);
    if (!fsSync.existsSync(fullImporter)) return mismatches;
    const importerCode = fsSync.readFileSync(fullImporter, 'utf8');
    const defaultImportRe = /import\s+([A-Za-z_$][A-Za-z0-9_$]*)\s+from\s+['"](\.[^'"]+)['"]/g;
    let m: RegExpExecArray | null;
    while ((m = defaultImportRe.exec(importerCode)) !== null) {
      const localName = m[1];
      const spec = m[2];
      const targetRel = resolveRelativeModuleFile(projectRoot, importerRelPath, spec);
      if (!targetRel) {
        mismatches.push(`${spec} introuvable depuis ${importerRelPath}`);
        continue;
      }
      const targetCode = fsSync.readFileSync(safePath(projectRoot, targetRel), 'utf8');
      const exp = extractModuleExports(targetCode);
      if (!exp.hasDefault) {
        const suggestion =
          exp.named.length > 0
            ? `import { ${exp.named.join(', ')} } from '${spec}'`
            : `ajouter export default dans ${targetRel}`;
        mismatches.push(
          `${importerRelPath} importe "${localName}" en default depuis ${targetRel}, mais ${targetRel} n'a pas d'export default (exports réels : ${exp.named.join(', ') || 'aucun'}). Solution : ${suggestion}`
        );
      }
    }
  } catch {
    // Best-effort diagnostics
  }
  return mismatches.slice(0, 12);
}

function analyzeCommandErrorForAgent(params: {
  tool: AgentToolName;
  commandLabel: string;
  stdout: string;
  stderr: string;
  projectRoot: string;
  repeatedCount: number;
}): Record<string, unknown> {
  const combined = `${params.stderr}\n${params.stdout}`.trim();
  const lower = combined.toLowerCase();
  const suggestedAlternatives: string[] = [];
  const findings: string[] = [];
  let importMismatches: string[] = [];
  let errorCategory = 'runtime_or_build_error';

  // 1. Rollup/Vite export mismatch: "default" is not exported by "X", imported by "Y"
  const notExportedMatch = combined.match(
    /"([^"]+)"\s+is\s+not\s+exported\s+by\s+"([^"]+)"(?:,\s*imported\s+by\s+"([^"]+)")?/i
  );
  if (notExportedMatch) {
    errorCategory = 'export_import_mismatch';
    const missingExport = notExportedMatch[1];
    const targetFile = notExportedMatch[2].replace(/^\/?tmp\/[^/]+\/[^/]+\/[^/]+\//, '');
    const importerFile = notExportedMatch[3]?.replace(/^\/?tmp\/[^/]+\/[^/]+\/[^/]+\//, '');

    const targetRel = resolveRelativeModuleFile(params.projectRoot, targetFile);
    if (targetRel) {
      try {
        const targetCode = fsSync.readFileSync(safePath(params.projectRoot, targetRel), 'utf8');
        const exp = extractModuleExports(targetCode);
        findings.push(
          `Le fichier ${targetRel} n'exporte pas "${missingExport}". Export default : ${exp.hasDefault ? 'oui' : 'non'}. Exports nommés réels : ${exp.named.join(', ') || 'aucun'}.`
        );
      } catch {
        findings.push(`Vérifiez les exports du fichier ${targetRel}.`);
      }
    }
    if (importerFile) {
      const impRel = resolveRelativeModuleFile(params.projectRoot, importerFile);
      if (impRel) {
        importMismatches = scanMismatchedLocalImports(params.projectRoot, impRel);
        if (importMismatches.length > 0) {
          findings.push(
            `Analyse automatique de TOUS les imports default de ${impRel} : ${importMismatches.length} incompatibilité(s) détectée(s). Corrigez-les TOUTES en une seule fois avant de relancer le build.`
          );
        }
      }
    }
    suggestedAlternatives.push(
      'Corriger TOUS les imports/exports listés dans importMismatches en une seule passe avec workspace_write_file.',
      'Puis exécuter workspace_run_command("npx tsc --noEmit") ou workspace_build pour confirmer qu’il ne reste aucune erreur.'
    );
  }

  // 2. Missing module / package
  if (/cannot find module|module not found|ts2307/i.test(combined)) {
    errorCategory = 'missing_module';
    const modMatch = combined.match(/Cannot find module\s+['"]([^'"]+)['"]/i);
    if (modMatch?.[1]) {
      const modName = modMatch[1];
      if (modName.startsWith('.')) {
        findings.push(`Fichier local manquant : ${modName}. Vérifiez le chemin ou créez le fichier avec workspace_write_file.`);
        suggestedAlternatives.push('workspace_inspect sur src', 'workspace_write_file pour créer le module manquant');
      } else {
        findings.push(`Dépendance npm manquante : ${modName}. Ajoutez-la dans package.json puis lancez workspace_install_deps.`);
        suggestedAlternatives.push('workspace_read_file sur package.json', 'workspace_install_deps');
      }
    }
  }

  // 3. TypeScript member / export errors
  if (/ts2305|ts2339|ts2322|ts2724|has no exported member/i.test(combined)) {
    errorCategory = errorCategory === 'runtime_or_build_error' ? 'typescript_error' : errorCategory;
    findings.push('Erreur TypeScript détectée : vérifiez les types, propriétés et exports nommés dans les fichiers cités.');
    suggestedAlternatives.push('workspace_inspect_errors', 'workspace_run_command("npx tsc --noEmit")');
  }

  // 4. Python errors
  if (/syntaxerror|indentationerror|modulenotfounderror|nameerror|traceback \(most recent call last\)/i.test(combined)) {
    errorCategory = 'python_error';
    findings.push('Erreur Python détectée : lisez le fichier .py cité, vérifiez la syntaxe, l’indentation et requirements.txt.');
    suggestedAlternatives.push(
      'workspace_read_file sur le script .py et requirements.txt',
      'workspace_python_run avec checkOnly: true'
    );
  }

  // 5. Port already in use
  if (/eaddrinuse|address already in use/i.test(combined)) {
    errorCategory = 'port_in_use';
    findings.push('Un port réseau est déjà occupé : arrêtez le serveur existant ou démarrez sur un port dynamique (port 0).');
    suggestedAlternatives.push('workspace_stop_server', 'workspace_start_server');
  }

  // 6. Other polyglot languages (PHP, Go, Rust, Java)
  if (/parse error.*\.php|undefined variable/i.test(combined)) {
    errorCategory = 'php_error';
    findings.push('Erreur PHP détectée : lisez le fichier .php et lancez php -l pour vérifier la syntaxe.');
  } else if (/panic:|undefined:.*go|cannot use.*type/i.test(combined) && params.commandLabel.includes('go')) {
    errorCategory = 'go_error';
    findings.push('Erreur Go détectée : lisez le fichier .go cité et exécutez go vet ./...');
  } else if (/error\[e\d+\]:|could not compile/i.test(combined)) {
    errorCategory = 'rust_error';
    findings.push('Erreur Rust/Cargo détectée : lisez le fichier .rs cité et exécutez cargo check.');
  }

  // 7. General alternative commands when a command fails
  if (lower.includes('npm run build') || params.commandLabel.includes('build')) {
    suggestedAlternatives.push(
      'workspace_inspect_errors pour scanner tous les fichiers JS/TS/JSX/TSX',
      'workspace_shell("npx tsc --noEmit") pour obtenir la liste complète des erreurs de types et d’imports',
      'workspace_read_file("package.json") pour vérifier les scripts et dépendances'
    );
  } else if (lower.includes('missing script') || lower.includes('command not found')) {
    errorCategory = 'missing_command_or_script';
    findings.push(`La commande "${params.commandLabel}" n'existe pas ou n'est pas configurée.`);
    suggestedAlternatives.push(
      'workspace_detect_stack pour connaître les runtimes réellement installés',
      'workspace_read_file("package.json")',
      'workspace_build pour vérifier le projet sans script npm build'
    );
  } else if (suggestedAlternatives.length === 0) {
    suggestedAlternatives.push(
      'workspace_inspect_errors',
      'workspace_shell("npx tsc --noEmit")',
      'workspace_get_logs'
    );
  }

  if (params.repeatedCount >= 2) {
    findings.unshift(
      `ATTENTION : la commande "${params.commandLabel}" a échoué ${params.repeatedCount} fois de suite avec une erreur similaire. NE LA RELANCEZ PAS à l'identique : lisez package.json et les fichiers cités, vérifiez les exports réels et appliquez une stratégie différente.`
    );
  }

  return {
    errorCategory,
    repeatedCount: params.repeatedCount,
    mustChangeStrategy: params.repeatedCount >= 2,
    escalateModel: params.repeatedCount >= 2,
    findings,
    ...(importMismatches.length > 0 ? { importMismatches } : {}),
    suggestedAlternatives: Array.from(new Set(suggestedAlternatives)),
  };
}

export async function runOpenAiAgentToolsLoop(
  input: {
    runId?: string;
    userPrompt: string;
    context: AgentToolsDispatchContext;
    preferredEngine?: PreferredAiEngine;
    resumeFromCheckpoint?: boolean;
  },
  emit: (event: AgentToolsStreamEvent) => void
): Promise<AgentFinalReport> {
  const startedAt = Date.now();
  const runId =
    input.runId || `run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const controller = new AbortController();
  activeRunControllers.set(runId, controller);
  if (input.context.signal) {
    input.context.signal.addEventListener('abort', () => controller.abort(), { once: true });
  }

  const ctx: AgentToolsDispatchContext = {
    ...input.context,
    signal: controller.signal,
  };

  const now = () => new Date().toISOString();
  const status = await getAgentToolsBridgeStatus();
  const preferred = input.preferredEngine || 'auto';
  const aiStatus = getAiEngineStatus(preferred);
  if (aiStatus.activeEngine === 'none') {
    activeRunControllers.delete(runId);
    throw new Error('Aucun moteur ASSANE AI configuré côté serveur.');
  }

  // Load durable project memory + optional checkpoint for seamless resume
  let projectMemory: AgentMemoryRecord = await readAgentMemory(ctx.uid, ctx.projectId);
  const existingCheckpoint = await readAgentCheckpoint(ctx.uid, ctx.projectId);
  // Reprise automatique : si le dernier travail a été interrompu (moins de 24 h), Assane
  // le POURSUIT au lieu de recommencer, sauf si l'utilisateur demande clairement une nouvelle tâche.
  const checkpointAgeMs = existingCheckpoint?.updatedAt
    ? Date.now() - new Date(existingCheckpoint.updatedAt).getTime()
    : Number.POSITIVE_INFINITY;
  const isNewTaskIntent = /^(nouveau|nouvelle|new\b|recommence|repars? de z[ée]ro|from scratch|oublie)/i.test(
    input.userPrompt.trim()
  );
  const autoResume = Boolean(
    existingCheckpoint &&
      existingCheckpoint.status !== 'completed' &&
      existingCheckpoint.status !== 'needs_confirmation' &&
      checkpointAgeMs < 24 * 60 * 60 * 1000 &&
      !isNewTaskIntent
  );
  const shouldResume = Boolean(
    existingCheckpoint &&
      existingCheckpoint.status !== 'completed' &&
      (input.resumeFromCheckpoint || isResumeIntent(input.userPrompt) || autoResume)
  );

  const inspectedFilesSet = new Set<string>(shouldResume ? existingCheckpoint?.inspectedFiles || [] : []);
  const createdFilesSet = new Set<string>(shouldResume ? existingCheckpoint?.createdFiles || [] : []);
  const modifiedFilesSet = new Set<string>(shouldResume ? existingCheckpoint?.modifiedFiles || [] : []);
  const completedActions: string[] = shouldResume ? [...(existingCheckpoint?.completedActions || [])] : [];
  const commandsSummary: string[] = shouldResume ? [...(existingCheckpoint?.commandsSummary || [])] : [];
  const verifiedChecksSet = new Set<string>();
  const diffs: FileDiffRecord[] = [];
  const commands: TechnicalLogRecord[] = [];
  const errors: string[] = [];
  const corrections: string[] = [];
  const seenInspectCalls = new Set<string>();
  const lastErrorByCmd = new Map<string, { sig: string; count: number }>();
  let duplicateStreak = 0;
  let currentTurn = shouldResume ? existingCheckpoint?.turn || 0 : 0;
  let testsPassed = 0;
  let testsFailed = 0;
  let buildStatus: AgentFinalReport['buildStatus'] = shouldResume
    ? existingCheckpoint?.buildStatus || 'not_run'
    : 'not_run';
  let buildDetail = shouldResume ? existingCheckpoint?.buildDetail || 'Non exécuté' : 'Non exécuté';
  let deployStatus: AgentFinalReport['deployStatus'] = shouldResume
    ? existingCheckpoint?.deployStatus || 'not_executed'
    : 'not_executed';
  let deployedUrl: string | undefined = shouldResume ? existingCheckpoint?.deployedUrl : undefined;
  let activePreviewServer: PreviewServerInfo | undefined;
  let needsDeployConfirmation = false;
  let pendingDeployCwd: string | undefined;
  let finalSummary = '';
  let engineUsed = 'ASSANE AI';
  let zaiArchitecturePlan: string | null = shouldResume
    ? existingCheckpoint?.architecturePlan || null
    : null;
  let lastTransientError: string | undefined;
  let pausedForRecovery = false;
  let webInspectedOk = false;
  let escalateReasoningModel = false;
  const webInspectionItems: string[] = [];

  const effectiveUserPrompt = shouldResume && existingCheckpoint
    ? input.resumeFromCheckpoint
      ? existingCheckpoint.prompt
      : `${existingCheckpoint.prompt}\n\nInstruction de reprise : ${input.userPrompt}`
    : input.userPrompt;

  const buildMemoryContextBlock = (): string => {
    const blocks: string[] = [];
    const memText = formatMemoryForPrompt(projectMemory);
    if (memText) blocks.push(`Mémoire persistante du projet :\n${memText}`);
    if (shouldResume && existingCheckpoint) {
      blocks.push(formatCheckpointForPrompt(existingCheckpoint));
    }
    return blocks.join('\n\n');
  };

  const getMetrics = (): AgentMetrics => ({
    inspectedFiles: inspectedFilesSet.size,
    createdFiles: createdFilesSet.size,
    modifiedFiles: modifiedFilesSet.size,
    commandsExecuted: commands.length,
    errorsDetected: errors.length,
    errorsFixed: corrections.length,
    testsPassed,
    testsFailed,
    elapsedMs: Date.now() - startedAt,
  });

  const emitMetrics = () => {
    emit({ type: 'metrics', metrics: getMetrics(), timestamp: now() });
  };

  const emitStage = (stage: AgentStageKey, st: StepStatus, detail: string) => {
    emit({ type: 'stage', stage, status: st, detail, timestamp: now() });
  };

  const persistCheckpoint = async (
    cpStatus: AgentCheckpointRecord['status'],
    lastError?: string,
    pendingActions?: string[]
  ): Promise<AgentCheckpointRecord> => {
    const cp: AgentCheckpointRecord = {
      runId,
      projectId: ctx.projectId,
      prompt: effectiveUserPrompt,
      status: cpStatus,
      turn: currentTurn,
      engineUsed,
      lastError,
      architecturePlan: zaiArchitecturePlan || undefined,
      inspectedFiles: Array.from(inspectedFilesSet),
      createdFiles: Array.from(createdFilesSet),
      modifiedFiles: Array.from(modifiedFilesSet),
      completedActions: completedActions.slice(-40),
      pendingActions: pendingActions || (cpStatus === 'completed' ? [] : ['Poursuivre la tâche et vérifier build/aperçu']),
      commandsSummary: commandsSummary.slice(-25),
      buildStatus,
      buildDetail,
      deployStatus,
      deployedUrl,
      updatedAt: now(),
    };
    const saved = await saveAgentCheckpoint(ctx.uid, ctx.projectId, cp);
    emit({ type: 'checkpoint_saved', checkpoint: saved, timestamp: now() });
    return saved;
  };

  const executeTrackedTool = async (
    callId: string,
    fnName: AgentToolName,
    parsedArgs: Record<string, unknown>
  ): Promise<Record<string, unknown>> => {
    const signature = `${fnName}:${canonicalizeArgs(parsedArgs)}`;

    // Anti-loop 1: redirect redundant workspace_inspect calls with zero file changes
    if (fnName === 'workspace_inspect' && seenInspectCalls.has(signature)) {
      duplicateStreak += 1;
      const reason = `Le dossier "${String(parsedArgs.path || '.')}" a déjà été inspecté et aucun fichier n'a changé. Lisez directement les fichiers nécessaires (workspace_read_file), corrigez les erreurs (workspace_write_file), ou lancez un autre diagnostic (workspace_inspect_errors, npx tsc --noEmit).`;
      emit({ type: 'loop_guard', tool: fnName, reason, timestamp: now() });
      emit({
        type: 'activity',
        id: callId,
        label: `Redirection anti-boucle : ${fnName}`,
        status: 'cancelled',
        detail: reason,
        timestamp: now(),
      });
      return {
        ok: true,
        cached: true,
        mustChangeStrategy: true,
        note: reason,
        suggestedAlternatives: ['workspace_read_file', 'workspace_inspect_errors', 'workspace_shell("npx tsc --noEmit")'],
      };
    }

    // Anti-loop 2: block blindly repeating the exact same failing command without editing files
    const cmdSigKey =
      fnName === 'workspace_run_command' ||
      fnName === 'workspace_shell' ||
      fnName === 'workspace_build' ||
      fnName === 'workspace_run_tests' ||
      fnName === 'workspace_install_deps'
        ? signature
        : null;
    if (cmdSigKey) {
      const priorFail = lastErrorByCmd.get(cmdSigKey);
      if (priorFail && priorFail.count >= 2) {
        duplicateStreak += 1;
        escalateReasoningModel = true;
        const reason = `Commande en échec déjà répétée ${priorFail.count} fois sans modification de fichier. Exécution bloquée pour forcer un changement de stratégie : lisez la cause exacte dans les journaux, inspectez les fichiers concernés (grep/head/tail ou workspace_read_file) et corrigez le code avant de relancer.`;
        emit({ type: 'loop_guard', tool: fnName, reason, timestamp: now() });
        emit({
          type: 'activity',
          id: callId,
          label: `Blocage anti-boucle : ${fnName}`,
          status: 'cancelled',
          detail: reason,
          timestamp: now(),
        });
        return {
          ok: false,
          blockedDuplicateFailure: true,
          mustChangeStrategy: true,
          previousErrorCount: priorFail.count,
          error: reason,
          suggestedAlternatives: ['workspace_inspect_errors', 'workspace_read_file', 'workspace_shell("tail -n 60 ...")'],
        };
      }
    }

    if (fnName !== 'workspace_inspect' && !cmdSigKey) {
      duplicateStreak = 0;
    }

    const stage = stageForTool(fnName);
    const labelMap: Record<AgentToolName, string> = {
      workspace_detect_stack: 'Détection de la stack et des runtimes installés',
      workspace_inspect: `Inspection de ${String(parsedArgs.path || '.')}`,
      workspace_read_file: `Lecture de ${String(parsedArgs.path || 'fichier')}`,
      workspace_write_file: `Écriture de ${String(parsedArgs.path || 'fichier')}`,
      workspace_run_command: `Commande : ${String(parsedArgs.command || '')}`,
      workspace_python_run: parsedArgs.file
        ? `Python : ${String(parsedArgs.file)}`
        : 'Exécution Python 3',
      workspace_shell: `Terminal : ${String(parsedArgs.command || '').slice(0, 60)}`,
      workspace_web_fetch: `Inspection web : ${String(parsedArgs.url || 'preview').slice(0, 50)}`,
      workspace_browser_inspect: `Chromium Playwright : ${String(parsedArgs.url || 'preview').slice(0, 50)}`,
      workspace_web_search: `Recherche web : ${String(parsedArgs.query || '').slice(0, 60)}`,
      workspace_view_image: `Analyse visuelle : ${String(parsedArgs.path || 'image').slice(0, 60)}`,
      workspace_memory:
        parsedArgs.action === 'save'
          ? 'Mise à jour de la mémoire du projet'
          : 'Lecture de la mémoire du projet',
      workspace_install_deps: 'Installation des dépendances (npm install)',
      workspace_start_server: 'Démarrage du serveur d’aperçu réel',
      workspace_stop_server: 'Arrêt du serveur d’aperçu',
      workspace_get_logs: 'Lecture des journaux d’exécution',
      workspace_inspect_errors: 'Analyse des erreurs du projet',
      workspace_run_tests: 'Exécution des tests du projet',
      workspace_build: 'Compilation et vérification du projet',
      workspace_android_check: 'Inspection Android / Gradle',
      workspace_generate_image: 'Génération visuelle ASSANE Vision',
      workspace_generate_brand_assets: 'Création identité vectorielle SVG',
      workspace_deploy: 'Publication sur ASSANE Hosting',
    };
    const activityLabel = labelMap[fnName] || fnName;

    emitStage(stage, 'running', activityLabel);
    emit({ type: 'tool_call', id: callId, name: fnName, arguments: parsedArgs, timestamp: now() });
    emit({ type: 'activity', id: callId, label: activityLabel, status: 'running', timestamp: now() });

    const callStarted = Date.now();
    const rawResult = await dispatchAgentTool(fnName, parsedArgs, ctx);
    let result: Record<string, unknown> = rawResult;
    const durationMs = Date.now() - callStarted;
    const ok = Boolean(result.ok);

    if (fnName === 'workspace_inspect' && ok) {
      seenInspectCalls.add(signature);
    }

    if (fnName === 'workspace_memory' && ok && result.memory && typeof result.memory === 'object') {
      projectMemory = result.memory as AgentMemoryRecord;
      emit({ type: 'memory_updated', memory: projectMemory, timestamp: now() });
    }

    if ((fnName === 'workspace_inspect' || fnName === 'workspace_read_file') && ok) {
      if (result.kind === 'file') {
        inspectedFilesSet.add(String(parsedArgs.path || ''));
      } else if (result.kind === 'directory' && Array.isArray(result.entries)) {
        for (const e of result.entries.slice(0, 150)) {
          if (e && typeof e === 'object') {
            const p =
              'path' in e && typeof e.path === 'string'
                ? e.path
                : 'name' in e && typeof e.name === 'string'
                  ? e.name
                  : '';
            if (p) inspectedFilesSet.add(p);
          }
        }
      }
    }

    if (fnName === 'workspace_write_file' && ok) {
      const fPath = String(result.path || parsedArgs.path || '');
      const action = result.action === 'created' ? 'created' : 'modified';
      if (action === 'created') createdFilesSet.add(fPath);
      else modifiedFilesSet.add(fPath);
      const actionText = `${action === 'created' ? 'Créé' : 'Modifié'} : ${fPath}`;
      corrections.push(actionText);
      completedActions.push(actionText);
      const diffRecord: FileDiffRecord = {
        path: fPath,
        action,
        previousContent: String(result.previousContent || ''),
        newContent: String(result.newContent || ''),
        language: String(result.language || inferLanguage(fPath)),
      };
      diffs.push(diffRecord);
      emit({ type: 'file_diff', diff: diffRecord, timestamp: now() });
      seenInspectCalls.clear();
      lastErrorByCmd.clear();
      duplicateStreak = 0;
    }

    if (fnName === 'workspace_install_deps' && ok) {
      seenInspectCalls.clear();
      lastErrorByCmd.clear();
      completedActions.push('Dépendances npm installées');
      verifiedChecksSet.add('Dépendances npm installées sans erreur');
    }

    if (fnName === 'workspace_web_fetch') {
      const target = String(result.url || parsedArgs.url || 'preview');
      if (ok) {
        webInspectedOk = true;
        const statusCode = result.httpStatus ?? result.status ?? 200;
        const title = typeof result.title === 'string' && result.title ? ` (${result.title})` : '';
        const cssList = Array.isArray(result.cssAssets) ? (result.cssAssets as Array<{ ok: boolean }>) : [];
        const jsList = Array.isArray(result.jsAssets) ? (result.jsAssets as Array<{ ok: boolean }>) : [];
        const broken = Array.isArray(result.brokenAssets) ? (result.brokenAssets as string[]) : [];
        const mimeErrs = Array.isArray(result.mimeIssues) ? (result.mimeIssues as string[]) : [];
        const htmlFallbacks = Array.isArray(result.htmlFallbackIssues)
          ? (result.htmlFallbackIssues as Array<{ url: string; status: number; contentType: string; bodySnippet: string }>)
          : [];
        const cssSummary =
          cssList.length > 0
            ? `, CSS ${cssList.filter((c) => c.ok).length}/${cssList.length} OK`
            : '';
        const jsSummary =
          jsList.length > 0
            ? `, JS ${jsList.filter((j) => j.ok).length}/${jsList.length} OK`
            : '';
        const line = `Sonde HTTP statique ${target} : HTTP ${statusCode}${title}${cssSummary}${jsSummary} (JS non exécuté par la sonde HTTP — utilisez workspace_browser_inspect pour Chromium réel)`;
        verifiedChecksSet.add(line);
        webInspectionItems.push(line);
        if (broken.length > 0) webInspectionItems.push(`Ressources cassées : ${broken.join(', ')}`);
        if (mimeErrs.length > 0) webInspectionItems.push(`Types MIME incorrects : ${mimeErrs.join(', ')}`);
        if (htmlFallbacks.length > 0) {
          for (const hf of htmlFallbacks) {
            webInspectionItems.push(
              `Alerte HTML servi pour JS (${hf.url}, HTTP ${hf.status}, ${hf.contentType}, début: "${hf.bodySnippet.slice(0, 100)}") — cause probable de Unexpected token '<'.`
            );
          }
        }
        completedActions.push(`Sonde HTTP inspectée : ${target}`);
      } else {
        const errTxt = String(result.error || 'Échec');
        const htmlFallbacks = Array.isArray(result.htmlFallbackIssues)
          ? (result.htmlFallbackIssues as Array<{ url: string; status: number; contentType: string; bodySnippet: string }>)
          : [];
        errors.push(`workspace_web_fetch (${target}) : ${errTxt}`.slice(0, 260));
        webInspectionItems.push(`Échec sonde HTTP ${target} : ${errTxt.slice(0, 180)}`);
        for (const hf of htmlFallbacks) {
          webInspectionItems.push(
            `Diagnostic Unexpected token '<' : ${hf.url} a retourné HTTP ${hf.status} (${hf.contentType}) avec le début "${hf.bodySnippet.slice(0, 120)}".`
          );
        }
      }
    }

    if (fnName === 'workspace_browser_inspect') {
      const target = String(result.url || parsedArgs.url || 'preview');
      const issues = Array.isArray(result.issues)
        ? (result.issues as Array<{ type: string; message: string; url?: string }>)
        : [];
      const shotInfo = result.screenshotCaptured
        ? `, capture PNG ${Number(result.screenshotBytes || 0)} octets`
        : '';
      if (ok && issues.length === 0) {
        webInspectedOk = true;
        const line = `Playwright Chromium ${target} : OK (${String(result.title || 'sans titre')}${shotInfo}, 0 erreur console/JS/réseau)`;
        verifiedChecksSet.add(line);
        webInspectionItems.push(line);
        completedActions.push(`Navigation Playwright vérifiée : ${target}`);
      } else {
        const errTxt =
          typeof result.error === 'string' && result.error
            ? result.error
            : issues.map((i) => `${i.type}: ${i.message}`).join(' | ').slice(0, 260) || 'Échec';
        errors.push(`workspace_browser_inspect (${target}) : ${errTxt}`.slice(0, 260));
        webInspectionItems.push(`Échec Playwright ${target} : ${errTxt}`);
      }
    }

    if (
      (fnName === 'workspace_start_server' || fnName === 'workspace_stop_server') &&
      result.server &&
      typeof result.server === 'object'
    ) {
      activePreviewServer = result.server as PreviewServerInfo;
      emit({ type: 'preview_server', server: activePreviewServer, timestamp: now() });
      if (fnName === 'workspace_start_server' && ok) {
        verifiedChecksSet.add(`Serveur d'aperçu démarré (port ${activePreviewServer.port || 'actif'})`);
        completedActions.push('Serveur d’aperçu démarré');
      }
    }

    if (
      fnName === 'workspace_run_command' ||
      fnName === 'workspace_python_run' ||
      fnName === 'workspace_shell' ||
      fnName === 'workspace_install_deps' ||
      fnName === 'workspace_run_tests' ||
      fnName === 'workspace_build'
    ) {
      const cmdLabel =
        fnName === 'workspace_install_deps'
          ? 'npm install'
          : fnName === 'workspace_run_tests'
            ? String(result.testKind || 'tests')
            : fnName === 'workspace_build'
              ? String(result.buildKind || 'build')
              : fnName === 'workspace_python_run'
                ? parsedArgs.file
                  ? `python3 ${String(parsedArgs.file)}`
                  : 'python3 -c ...'
                : String(parsedArgs.command || fnName);
      const lowerCmd = cmdLabel.toLowerCase();
      const stdoutStr = redactSecrets(String(result.stdout || ''));
      const stderrStr = redactSecrets(String(result.stderr || result.error || ''));
      const logEntry: TechnicalLogRecord = {
        id: callId,
        tool: fnName,
        command: cmdLabel,
        stdout: stdoutStr,
        stderr: stderrStr,
        exitCode: typeof result.exitCode === 'number' ? result.exitCode : ok ? 0 : 1,
        durationMs,
        status: result.cancelled ? 'cancelled' : ok ? 'success' : 'error',
        timestamp: now(),
      };
      commands.push(logEntry);
      commandsSummary.push(`${cmdLabel} -> ${ok ? 'OK' : `ERR ${logEntry.exitCode}`}`);
      emit({ type: 'technical_log', entry: logEntry });

      if (fnName === 'workspace_python_run' && ok) {
        verifiedChecksSet.add(`Exécution Python validée (${cmdLabel})`);
      }
      if (fnName === 'workspace_shell' && ok) {
        verifiedChecksSet.add(`Commande terminal exécutée (${cmdLabel})`);
      }

      const isBuildCmd =
        fnName === 'workspace_build' ||
        ((fnName === 'workspace_run_command' || fnName === 'workspace_shell') &&
          /\b(npm\s+run\s+build|vite\s+build|esbuild)\b/i.test(lowerCmd));
      const isTestCmd =
        fnName === 'workspace_run_tests' ||
        ((fnName === 'workspace_run_command' || fnName === 'workspace_shell') &&
          /\b(npm\s+test|node\s+--test|vitest|pytest)\b/i.test(lowerCmd));

      if (isTestCmd) {
        if (ok) {
          testsPassed += 1;
          verifiedChecksSet.add(`Tests réussis (${cmdLabel})`);
        } else {
          testsFailed += 1;
        }
      }
      if (isBuildCmd) {
        buildStatus = ok ? 'success' : 'error';
        buildDetail = ok
          ? `Compilation validée (${durationMs} ms).`
          : (stderrStr || stdoutStr || 'Erreur de compilation.').slice(0, 300);
        if (ok) {
          verifiedChecksSet.add(`Compilation réussie (${cmdLabel}, ${durationMs} ms)`);
        }
      }

      if (!ok && !result.cancelled) {
        const errDigest = (stderrStr || stdoutStr || 'Échec').slice(0, 260);
        errors.push(`${cmdLabel} : ${errDigest}`);
        const errSig = errDigest.toLowerCase().replace(/\d+(\.\d+)?\s*(ms|s)\b/g, '').trim().slice(0, 140);
        const prev = lastErrorByCmd.get(cmdLabel);
        const repeatedCount = prev && prev.sig === errSig ? prev.count + 1 : 1;
        lastErrorByCmd.set(cmdLabel, { sig: errSig, count: repeatedCount });
        if (cmdSigKey && cmdSigKey !== cmdLabel) {
          const prevSig = lastErrorByCmd.get(cmdSigKey);
          lastErrorByCmd.set(cmdSigKey, {
            sig: errSig,
            count: prevSig && prevSig.sig === errSig ? prevSig.count + 1 : 1,
          });
        }

        const recoveryGuidance = analyzeCommandErrorForAgent({
          tool: fnName,
          commandLabel: cmdLabel,
          stdout: stdoutStr,
          stderr: stderrStr,
          projectRoot: ctx.projectRoot,
          repeatedCount,
        });
        result = { ...result, recoveryGuidance };

        if (repeatedCount >= 2) {
          escalateReasoningModel = true;
          const hint = `Même erreur détectée ${repeatedCount} fois sur ${cmdLabel} : bascule vers le raisonnement approfondi et changement de stratégie (${(recoveryGuidance.suggestedAlternatives as string[]).slice(0, 2).join(' ; ')}).`;
          emit({ type: 'loop_guard', tool: fnName, reason: hint, timestamp: now() });
        }
      } else if (ok) {
        lastErrorByCmd.delete(cmdLabel);
        if (cmdSigKey) lastErrorByCmd.delete(cmdSigKey);
        escalateReasoningModel = false;
      }
    }

    if (fnName === 'workspace_deploy') {
      if (result.needsConfirmation === true) {
        needsDeployConfirmation = true;
        deployStatus = 'awaiting_confirmation';
        pendingDeployCwd = typeof result.cwd === 'string' ? result.cwd : '.';
        emitStage('deploy', 'pending', 'En attente de confirmation explicite avant publication.');
        emit({
          type: 'confirm_deploy_required',
          message: 'L’agent souhaite publier le projet sur ASSANE Hosting. Confirmez-vous ?',
          cwd: pendingDeployCwd,
          timestamp: now(),
        });
      } else if (ok && typeof result.deployedUrl === 'string') {
        deployStatus = 'deployed';
        deployedUrl = result.deployedUrl;
        verifiedChecksSet.add(`Déploiement actif sur ${deployedUrl}`);
        emitStage('deploy', 'success', `Publié sur ${deployedUrl}`);
      } else {
        deployStatus = 'error';
        errors.push(`workspace_deploy : ${String(result.error || result.message || 'Échec')}`);
        emitStage('deploy', 'error', 'Échec du déploiement.');
      }
    } else {
      emitStage(stage, ok ? 'success' : result.cancelled ? 'cancelled' : 'error', activityLabel);
    }

    emit({
      type: 'activity',
      id: callId,
      label: activityLabel,
      status: result.cancelled
        ? 'cancelled'
        : ok
          ? 'success'
          : result.needsConfirmation
            ? 'pending'
            : 'error',
      detail: ok
        ? fnName === 'workspace_start_server' && activePreviewServer?.port
          ? `Serveur actif (port ${activePreviewServer.port})`
          : fnName === 'workspace_web_fetch' && typeof result.status === 'number'
            ? `HTTP ${result.status}`
            : undefined
        : String(result.error || result.message || result.stderr || '').slice(0, 240),
      durationMs,
      timestamp: now(),
    });
    emit({
      type: 'tool_result',
      id: callId,
      name: fnName,
      ok,
      result,
      timestamp: now(),
    });
    emitMetrics();

    return result;
  };

  const buildProgressNote = (): string => {
    const parts: string[] = [];
    if (createdFilesSet.size > 0) parts.push(`Fichiers déjà créés : ${Array.from(createdFilesSet).join(', ')}.`);
    if (modifiedFilesSet.size > 0) parts.push(`Fichiers déjà modifiés : ${Array.from(modifiedFilesSet).join(', ')}.`);
    if (commandsSummary.length > 0) parts.push(`Commandes déjà exécutées : ${commandsSummary.slice(-8).join(' | ')}.`);
    if (errors.length > 0) parts.push(`Dernières erreurs à corriger : ${errors.slice(-3).join(' | ')}.`);
    if (parts.length === 0) return '';
    return `\n\nReprise automatique en cours :\n${parts.join('\n')}\nPoursuis le travail restant sans réécrire inutilement les fichiers terminés, corrige les erreurs, vérifie avec build/tests/aperçu et termine avec le bilan structuré.`;
  };

  try {
    emit({
      type: 'run_started',
      runId,
      mode: status.mode,
      resumed: shouldResume,
      message: shouldResume
        ? 'Reprise automatique depuis la mémoire et le point de sauvegarde.'
        : status.mode === 'external-tools-server'
          ? 'Agent connecté au worker sécurisé externe.'
          : 'Agent connecté aux outils réels du Runner isolé.',
      timestamp: now(),
    });
    emitStage(
      'analyze',
      'running',
      shouldResume ? 'Chargement de la mémoire et reprise...' : 'Analyse de votre demande...'
    );
    emit({
      type: 'activity',
      id: `analyze_${runId}`,
      label: shouldResume ? 'Reprise depuis le point de sauvegarde' : 'Analyse de la demande',
      status: 'running',
      timestamp: now(),
    });

    await persistCheckpoint('running');

    const memoryBlock = buildMemoryContextBlock();
    const basePromptWithMemory = memoryBlock
      ? `${effectiveUserPrompt}\n\n${memoryBlock}`
      : effectiveUserPrompt;

    const runGeminiTurns = async (promptText: string, remainingTurns: number) => {
      const contents: Content[] = [{ role: 'user', parts: [{ text: promptText }] }];
      for (let gTurn = 0; gTurn < remainingTurns; gTurn += 1) {
        if (controller.signal.aborted) break;
        currentTurn += 1;
        let turnRes;
        try {
          turnRes = await callGeminiNativeWithTools(contents, controller.signal, escalateReasoningModel);
        } catch (err) {
          if (controller.signal.aborted) break;
          lastTransientError = err instanceof Error ? err.message : String(err);
          // Retry Gemini once after brief pause on transient error before pausing
          if (isQuotaOrTransientError(err)) {
            emit({
              type: 'activity',
              id: `gemini_retry_${runId}_${currentTurn}`,
              label: 'Réessai automatique après latence',
              status: 'running',
              detail: 'Nouvelle tentative automatique avec sauvegarde en mémoire',
              timestamp: now(),
            });
            await sleepMs(3000, controller.signal);
            if (controller.signal.aborted) break;
            try {
              turnRes = await callGeminiNativeWithTools(contents, controller.signal, escalateReasoningModel);
              lastTransientError = undefined;
              emit({
                type: 'activity',
                id: `gemini_retry_${runId}_${currentTurn}`,
                label: 'Réessai automatique après latence',
                status: 'success',
                timestamp: now(),
              });
            } catch (retryErr) {
              lastTransientError = retryErr instanceof Error ? retryErr.message : String(retryErr);
              emit({
                type: 'activity',
                id: `gemini_retry_${runId}_${currentTurn}`,
                label: 'Réessai automatique après latence',
                status: 'error',
                detail: 'Sauvegarde du point de reprise',
                timestamp: now(),
              });
              throw retryErr;
            }
          } else {
            throw err;
          }
        }

        engineUsed = zaiArchitecturePlan ? 'ASSANE AI' : turnRes.engineUsed;

        if (turnRes.functionCalls.length === 0) {
          finalSummary = stripAiSymbols(turnRes.text || 'Opérations terminées.');
          emit({ type: 'assistant_message', text: finalSummary, engineUsed, timestamp: now() });
          break;
        }

        contents.push(turnRes.modelContent);
        if (turnRes.text && turnRes.text.trim()) {
          emit({ type: 'narration', text: stripAiSymbols(turnRes.text).slice(0, 1200), timestamp: now() });
        }
        const responseParts: Part[] = [];

        for (const fc of turnRes.functionCalls) {
          if (controller.signal.aborted) break;
          const fnName = fc.name as AgentToolName;
          const result = await executeTrackedTool(fc.id, fnName, fc.args);
          const compactResult = { ...result };
          delete compactResult.previousContent;
          delete compactResult.newContent;
          const sanitizedResult = compactToolPayloadForModel(compactResult, 14_000);
          responseParts.push({
            functionResponse: {
              name: fnName,
              ...(fc.id ? { id: fc.id } : {}),
              response: sanitizedResult,
            },
          });
          if (needsDeployConfirmation || duplicateStreak >= MAX_DUPLICATE_ATTEMPTS) break;
        }

        await persistCheckpoint(needsDeployConfirmation ? 'needs_confirmation' : 'running');

        if (responseParts.length > 0) {
          contents.push({ role: 'user', parts: responseParts });
        }

        if (needsDeployConfirmation || duplicateStreak >= MAX_DUPLICATE_ATTEMPTS) {
          if (!needsDeployConfirmation) pausedForRecovery = true;
          finalSummary = needsDeployConfirmation
            ? 'En attente de votre confirmation explicite avant la publication.'
            : 'Session mise en pause pour éviter une boucle sur workspace_inspect. Votre progression est sauvegardée.';
          break;
        }
      }
    };

    const runZaiTurns = async (promptText: string, remainingTurns: number) => {
      const messages: OpenAiChatMessage[] = [
        { role: 'system', content: AGENT_SYSTEM_PROMPT },
        { role: 'user', content: promptText },
      ];
      for (let zTurn = 0; zTurn < remainingTurns; zTurn += 1) {
        if (controller.signal.aborted) break;
        currentTurn += 1;
        const zRes = await callZaiWithTools(messages, controller.signal);
        engineUsed = zaiArchitecturePlan ? 'ASSANE AI' : zRes.engineUsed;
        const assistantMsg = zRes.message;
        messages.push({
          role: 'assistant',
          content: assistantMsg.content ?? '',
          ...(assistantMsg.tool_calls ? { tool_calls: assistantMsg.tool_calls } : {}),
        });
        const toolCalls = assistantMsg.tool_calls || [];
        if (toolCalls.length === 0) {
          finalSummary = stripAiSymbols(assistantMsg.content || 'Opérations terminées.');
          emit({ type: 'assistant_message', text: finalSummary, engineUsed, timestamp: now() });
          break;
        }
        if (assistantMsg.content && assistantMsg.content.trim()) {
          emit({ type: 'narration', text: stripAiSymbols(assistantMsg.content).slice(0, 1200), timestamp: now() });
        }
        for (const tc of toolCalls) {
          if (controller.signal.aborted) break;
          const fnName = tc.function.name as AgentToolName;
          let parsedArgs: Record<string, unknown> = {};
          try {
            parsedArgs = JSON.parse(tc.function.arguments || '{}') as Record<string, unknown>;
          } catch {
            parsedArgs = {};
          }
          const result = await executeTrackedTool(tc.id, fnName, parsedArgs);
          const compactResult = { ...result };
          delete compactResult.previousContent;
          delete compactResult.newContent;
          const sanitizedResult = compactToolPayloadForModel(compactResult, 14_000);
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: JSON.stringify(sanitizedResult),
          });
          if (needsDeployConfirmation || duplicateStreak >= MAX_DUPLICATE_ATTEMPTS) break;
        }

        await persistCheckpoint(needsDeployConfirmation ? 'needs_confirmation' : 'running');

        if (needsDeployConfirmation || duplicateStreak >= MAX_DUPLICATE_ATTEMPTS) {
          if (!needsDeployConfirmation) pausedForRecovery = true;
          finalSummary = needsDeployConfirmation
            ? 'En attente de votre confirmation explicite avant la publication.'
            : 'Session mise en pause pour éviter une boucle sur workspace_inspect. Votre progression est sauvegardée.';
          break;
        }
      }
    };

    const preferZaiFirst =
      Boolean(aiStatus.zaiConfigured) &&
      !isZaiInCooldown() &&
      (preferred === 'zai' || (preferred === 'auto' && !aiStatus.geminiConfigured));

    if (preferZaiFirst) {
      emitStage('analyze', 'success', shouldResume ? 'Reprise avec Z.ai.' : 'Plan prêt.');
      emit({
        type: 'activity',
        id: `analyze_${runId}`,
        label: shouldResume ? 'Reprise depuis le point de sauvegarde' : 'Analyse de la demande',
        status: 'success',
        durationMs: Date.now() - startedAt,
        timestamp: now(),
      });

      try {
        await runZaiTurns(basePromptWithMemory, Math.max(8, MAX_LOOP_TURNS));
      } catch (zaiErr) {
        if (controller.signal.aborted) {
          lastTransientError = undefined;
        } else if (aiStatus.geminiConfigured) {
          // NEVER stop on Z.ai 429/1305/timeout — seamlessly fail over to Gemini keeping all created files & memory!
          lastTransientError = zaiErr instanceof Error ? zaiErr.message : String(zaiErr);
          const switchId = `gemini_fallback_${runId}`;
          emit({
            type: 'activity',
            id: switchId,
            label: 'Relais automatique vers Gemini (ASSANE Core)',
            status: 'running',
            detail: 'Z.ai surchargé ou délai dépassé, Gemini reprend immédiatement sans perte',
            timestamp: now(),
          });
          await persistCheckpoint('running', lastTransientError);
          try {
            await runGeminiTurns(
              `${basePromptWithMemory}${buildProgressNote()}`,
              Math.max(10, MAX_LOOP_TURNS - Math.min(currentTurn, 10))
            );
            lastTransientError = undefined;
            emit({
              type: 'activity',
              id: switchId,
              label: 'Relais automatique vers Gemini (ASSANE Core)',
              status: 'success',
              timestamp: now(),
            });
          } catch (gemErr) {
            pausedForRecovery = true;
            lastTransientError = gemErr instanceof Error ? gemErr.message : String(gemErr);
            emit({
              type: 'activity',
              id: switchId,
              label: 'Relais automatique vers Gemini (ASSANE Core)',
              status: 'error',
              detail: 'Progression sauvegardée pour reprise',
              timestamp: now(),
            });
          }
        } else {
          pausedForRecovery = true;
          lastTransientError = zaiErr instanceof Error ? zaiErr.message : String(zaiErr);
        }
      }
    } else {
      // REAL DUAL-ENGINE: Z.ai builds a multi-file architecture plan first when available & not overloaded
      if (!zaiArchitecturePlan && aiStatus.zaiConfigured && !isZaiInCooldown()) {
        const zaiStepId = `zai_plan_${runId}`;
        const zaiStartedAt = Date.now();
        emit({
          type: 'activity',
          id: zaiStepId,
          label: 'Planification multi-fichiers avec Z.ai (ASSANE Flash)',
          status: 'running',
          timestamp: now(),
        });
        zaiArchitecturePlan = await planArchitectureWithZai(
          effectiveUserPrompt,
          input.context.projectName || input.context.projectId,
          controller.signal
        );
        emit({
          type: 'activity',
          id: zaiStepId,
          label: 'Planification multi-fichiers avec Z.ai (ASSANE Flash)',
          status: zaiArchitecturePlan ? 'success' : 'cancelled',
          detail: zaiArchitecturePlan
            ? 'Architecture multi-fichiers transmise à Gemini'
            : 'Z.ai occupé, poursuite immédiate avec Gemini',
          durationMs: Date.now() - zaiStartedAt,
          timestamp: now(),
        });
      }

      const initialPromptForGemini = zaiArchitecturePlan
        ? `${basePromptWithMemory}\n\nPlan d'architecture multi-fichiers préparé par Z.ai (à implémenter complètement avec workspace_write_file, sans te limiter à 1 ou 2 fichiers, plus preview/index.html pour l'aperçu immédiat) :\n${zaiArchitecturePlan}`
        : basePromptWithMemory;

      emitStage(
        'analyze',
        'success',
        shouldResume
          ? 'Reprise avec mémoire active.'
          : zaiArchitecturePlan
            ? 'Plan Z.ai + Gemini prêt.'
            : 'Plan prêt.'
      );
      emit({
        type: 'activity',
        id: `analyze_${runId}`,
        label: shouldResume ? 'Reprise depuis le point de sauvegarde' : 'Analyse de la demande',
        status: 'success',
        durationMs: Date.now() - startedAt,
        timestamp: now(),
      });

      try {
        await runGeminiTurns(initialPromptForGemini, Math.max(10, MAX_LOOP_TURNS));
      } catch (gemErr) {
        if (controller.signal.aborted) {
          lastTransientError = undefined;
        } else if (aiStatus.zaiConfigured && !isZaiInCooldown() && isQuotaOrTransientError(gemErr)) {
          lastTransientError = gemErr instanceof Error ? gemErr.message : String(gemErr);
          const switchId = `zai_fallback_${runId}`;
          emit({
            type: 'activity',
            id: switchId,
            label: 'Relais automatique vers Z.ai (ASSANE Flash)',
            status: 'running',
            detail: 'Quota ou latence Gemini détecté, Z.ai prend le relais',
            timestamp: now(),
          });
          await persistCheckpoint('running', lastTransientError);
          try {
            await runZaiTurns(
              `${initialPromptForGemini}${buildProgressNote()}`,
              Math.max(8, MAX_LOOP_TURNS - Math.min(currentTurn, 10))
            );
            lastTransientError = undefined;
            emit({
              type: 'activity',
              id: switchId,
              label: 'Relais automatique vers Z.ai (ASSANE Flash)',
              status: 'success',
              timestamp: now(),
            });
          } catch (zaiErr) {
            pausedForRecovery = true;
            lastTransientError = zaiErr instanceof Error ? zaiErr.message : String(zaiErr);
            emit({
              type: 'activity',
              id: switchId,
              label: 'Relais automatique vers Z.ai (ASSANE Flash)',
              status: 'error',
              detail: 'Progression sauvegardée pour reprise',
              timestamp: now(),
            });
          }
        } else {
          pausedForRecovery = true;
          lastTransientError = gemErr instanceof Error ? gemErr.message : String(gemErr);
        }
      }
    }

    // Build honest summary lists for working / verified / missing
    const workingItems: string[] = [];
    if (createdFilesSet.size > 0) {
      workingItems.push(`${createdFilesSet.size} fichier(s) créé(s) : ${Array.from(createdFilesSet).slice(0, 8).join(', ')}`);
    }
    if (modifiedFilesSet.size > 0) {
      workingItems.push(`${modifiedFilesSet.size} fichier(s) modifié(s) : ${Array.from(modifiedFilesSet).slice(0, 8).join(', ')}`);
    }
    if (buildStatus === 'success') {
      workingItems.push(`Compilation valide (${buildDetail})`);
    }
    if (activePreviewServer?.running) {
      workingItems.push(`Serveur d'aperçu actif sur le port ${activePreviewServer.port}`);
    }
    if (deployStatus === 'deployed' && deployedUrl) {
      workingItems.push(`Site publié sur ${deployedUrl}`);
    }

    const verifiedItems = Array.from(verifiedChecksSet);
    if (inspectedFilesSet.size > 0 && verifiedItems.length === 0) {
      verifiedItems.push(`${inspectedFilesSet.size} fichier(s) inspecté(s) sur disque`);
    }

    const missingItems: string[] = [];
    if (buildStatus === 'not_run' && (createdFilesSet.size > 0 || modifiedFilesSet.size > 0)) {
      missingItems.push('Compilation du projet non encore exécutée.');
    } else if (buildStatus === 'error') {
      missingItems.push(`Erreur de compilation restante : ${buildDetail}`);
    }
    if (testsPassed === 0 && testsFailed === 0 && (createdFilesSet.size > 0 || modifiedFilesSet.size > 0)) {
      missingItems.push('Tests automatisés non encore lancés.');
    } else if (testsFailed > 0) {
      missingItems.push(`${testsFailed} série(s) de tests en échec.`);
    }
    if (!webInspectedOk && activePreviewServer?.running) {
      missingItems.push('Sonde HTTP de l’aperçu local non encore effectuée.');
    }
    if (pausedForRecovery) {
      missingItems.push('Session interrompue avant la fin (reprise automatique prête).');
    }
    if (needsDeployConfirmation) {
      missingItems.push('Confirmation explicite requise avant la publication.');
    }
    if (errors.length > 0 && buildStatus !== 'success') {
      for (const e of errors.slice(-2)) {
        missingItems.push(e);
      }
    }

    const finalBuildStatus = buildStatus as AgentFinalReport['buildStatus'];
    const canResume = Boolean(controller.signal.aborted || pausedForRecovery || needsDeployConfirmation);
    const reportStatus: AgentFinalReport['status'] = controller.signal.aborted
      ? 'cancelled'
      : pausedForRecovery
        ? 'paused'
        : needsDeployConfirmation
          ? 'needs_confirmation'
          : errors.length > 0 && finalBuildStatus === 'error'
            ? 'failed'
            : 'completed';

    const baseSummary = controller.signal.aborted
      ? 'Opération mise en pause par l’utilisateur. Votre progression est sauvegardée.'
      : pausedForRecovery
        ? 'Interruption temporaire du moteur IA détectée. Tout le travail déjà effectué est sauvegardé en mémoire.'
        : finalSummary || 'Exécution terminée (limite de tours atteinte).';

    const testSummary: string[] = [];
    if (testsPassed > 0 || testsFailed > 0) {
      testSummary.push(`${testsPassed} suite(s) de tests réussie(s), ${testsFailed} en échec.`);
    }
    const deploySummary =
      deployStatus === 'deployed' && deployedUrl
        ? `Projet publié et accessible sur ${deployedUrl}.`
        : buildStatus === 'success'
          ? 'Build de production prêt pour le déploiement direct vers GitHub ou Cloudflare Pages.'
          : 'Déploiement non effectué pour le moment.';

    // Always disclose real server-side browser testing limits honestly
    const untestedItems: string[] = [
      'Ouverture réelle dans un navigateur headless (Playwright/Chromium non installé sur ce serveur : sonde HTTP/HTML statique uniquement, JavaScript non exécuté côté serveur).',
      'Vérification par événement réel des téléchargements et captures écran mobile/desktop non exécutées côté serveur.',
    ];
    if (buildStatus === 'not_run') {
      untestedItems.push('Compilation / build non exécuté.');
    }
    if (testsPassed === 0 && testsFailed === 0) {
      untestedItems.push('Aucun test unitaire ou automatisé exécuté.');
    }
    if (!activePreviewServer?.running) {
      untestedItems.push('Serveur d’aperçu local non démarré.');
    }
    if (!webInspectedOk) {
      untestedItems.push('Sonde HTTP/MIME de l’aperçu non validée.');
    }

    const overconfidentClaims = hasUngroundedPositiveClaim(finalSummary);
    const honestyWarning =
      overconfidentClaims.length > 0
        ? `Précision factuelle : le texte généré contenait des formulations non prouvées par un vrai navigateur serveur (${overconfidentClaims.join(', ')}). Référez-vous aux résultats exacts ci-dessous.`
        : undefined;

    const webInspectionHonest =
      webInspectionItems.length > 0
        ? [
            ...webInspectionItems,
            'Limite technique : sonde HTTP/HTML statique uniquement (Playwright/Chromium absent sur le serveur, aucune capture réelle d’erreurs console JS).',
          ]
        : [
            "Aperçu web non inspecté pendant cette session. Limite technique : Playwright/Chromium n'est pas installé sur le serveur.",
          ];

    const missingWithHonesty = [...missingItems, ...untestedItems.filter((u) => !missingItems.includes(u))];

    finalSummary = buildStructuredFrenchReport({
      baseSummary: honestyWarning ? `${baseSummary}\n${honestyWarning}` : baseSummary,
      workingItems,
      verifiedItems,
      corrections,
      missingItems: missingWithHonesty,
      commandsSummary,
      testSummary,
      webInspectionItems: webInspectionHonest,
      deploySummary,
      canResume,
      lastError: lastTransientError,
    });

    const savedCheckpoint = await persistCheckpoint(
      reportStatus === 'completed'
        ? 'completed'
        : reportStatus === 'failed'
          ? 'error'
          : reportStatus,
      lastTransientError,
      missingItems
    );

    // Update persistent project memory automatically at the end of every run
    projectMemory = await mergeAgentMemory(ctx.uid, ctx.projectId, {
      architectureNotes: zaiArchitecturePlan ? zaiArchitecturePlan.slice(0, 1500) : undefined,
      verifiedWorking: verifiedItems.slice(0, 8),
      knownIssues: finalBuildStatus === 'error' ? errors.slice(-3) : [],
      missingItems: missingItems.slice(0, 8),
      facts: [
        ...(createdFilesSet.size > 0
          ? [`Fichiers créés récemment : ${Array.from(createdFilesSet).slice(0, 10).join(', ')}`]
          : []),
        ...(buildStatus === 'success' ? [`Dernier build valide : ${buildDetail}`] : []),
      ],
    });
    emit({ type: 'memory_updated', memory: projectMemory, timestamp: now() });

    const report: AgentFinalReport = {
      runId,
      project: input.context.projectName || input.context.projectId,
      status: reportStatus,
      summary: finalSummary,
      engineUsed,
      mode: status.mode,
      inspectedFiles: Array.from(inspectedFilesSet),
      createdFiles: Array.from(createdFilesSet),
      modifiedFiles: Array.from(modifiedFilesSet),
      diffs,
      commands,
      errors,
      corrections,
      testsPassed,
      testsFailed,
      buildStatus: finalBuildStatus,
      buildDetail,
      deployStatus,
      deployedUrl,
      previewServer: activePreviewServer,
      workingItems,
      verifiedItems,
      missingItems,
      remainingIssues: errors.length > 0 ? errors.slice(-5) : [],
      canResume,
      checkpoint: savedCheckpoint,
      memory: projectMemory,
      metrics: getMetrics(),
    };

    emit({
      type: 'done',
      summary: finalSummary,
      engineUsed,
      mode: status.mode,
      needsDeployConfirmation,
      ...(pendingDeployCwd ? { pendingDeployCwd } : {}),
      report,
      timestamp: now(),
    });

    return report;
  } catch (fatalErr) {
    const errMsg = fatalErr instanceof Error ? fatalErr.message : String(fatalErr);
    const savedCheckpoint = await persistCheckpoint('error', errMsg, [
      'Corriger ou reprendre après la dernière erreur',
    ]).catch(() => null);
    const missingItems = [
      `Erreur rencontrée : ${stripAiSymbols(errMsg).slice(0, 220)}`,
      'Reprise disponible depuis la mémoire sauvegardée.',
    ];
    const summary = buildStructuredFrenchReport({
      baseSummary: 'La session a rencontré une erreur mais votre progression a été sauvegardée.',
      workingItems: [
        ...(createdFilesSet.size > 0
          ? [`${createdFilesSet.size} fichier(s) créé(s) avant interruption`]
          : []),
        ...(modifiedFilesSet.size > 0
          ? [`${modifiedFilesSet.size} fichier(s) modifié(s) avant interruption`]
          : []),
      ],
      verifiedItems: Array.from(verifiedChecksSet),
      corrections,
      missingItems,
      canResume: true,
      lastError: errMsg,
    });
    const report: AgentFinalReport = {
      runId,
      project: input.context.projectName || input.context.projectId,
      status: 'paused',
      summary,
      engineUsed,
      mode: status.mode,
      inspectedFiles: Array.from(inspectedFilesSet),
      createdFiles: Array.from(createdFilesSet),
      modifiedFiles: Array.from(modifiedFilesSet),
      diffs,
      commands,
      errors: [...errors, errMsg.slice(0, 260)],
      corrections,
      testsPassed,
      testsFailed,
      buildStatus,
      buildDetail,
      deployStatus,
      deployedUrl,
      previewServer: activePreviewServer,
      workingItems: [],
      verifiedItems: Array.from(verifiedChecksSet),
      missingItems,
      remainingIssues: [errMsg.slice(0, 260)],
      canResume: true,
      checkpoint: savedCheckpoint,
      memory: projectMemory,
      metrics: getMetrics(),
    };
    emit({
      type: 'done',
      summary,
      engineUsed,
      mode: status.mode,
      needsDeployConfirmation: false,
      report,
      timestamp: now(),
    });
    return report;
  } finally {
    activeRunControllers.delete(runId);
  }
}
