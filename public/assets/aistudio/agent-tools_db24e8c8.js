'use strict';
// Enregistrement tool-calling compatible avec les outils OpenAI Chat Completions.
// Importer AGENT_TOOLS dans la requête modèle; pour chaque tool_call reçu,
// exécuter dispatchAgentTool(name, JSON.parse(arguments)), puis renvoyer son
// résultat comme message role:'tool' avec tool_call_id correspondant.
const BASE_URL = process.env.ASSANE_TOOLS_URL || 'http://127.0.0.1:4173';
const DEFAULT_CWD = process.env.WORKSPACE || '/home/ubuntu/assane-ai-tools/workspace';

const AGENT_TOOLS = [
  { type: 'function', function: { name: 'workspace_inspect', description: 'Inspecte le workspace du projet : liste un dossier ou lit un fichier texte. Utilise avant de modifier du code.', parameters: { type: 'object', properties: { path: { type: 'string', description: 'Chemin relatif au workspace, par exemple . ou src/App.jsx' } }, additionalProperties: false } } },
  { type: 'function', function: { name: 'workspace_run_command', description: 'Exécute une commande shell nécessaire au travail demandé dans le workspace du projet (terminal libre). Inspecte d’abord les fichiers; évite toute commande destructive ou hors besoin; vérifie ensuite le code retour et la sortie.', parameters: { type: 'object', properties: { command: { type: 'string', description: 'Commande à lancer, par exemple npm install, npm run dev ou git status --short' }, cwd: { type: 'string', description: 'Dossier relatif au workspace, par défaut .' } }, required: ['command'], additionalProperties: false } } },
  { type: 'function', function: { name: 'workspace_run_tests', description: 'Lance npm test dans le projet et retourne les sorties et le code retour.', parameters: { type: 'object', properties: { cwd: { type: 'string', description: 'Dossier relatif au workspace, par défaut .' } }, additionalProperties: false } } },
  { type: 'function', function: { name: 'workspace_build', description: 'Lance npm run build et retourne les sorties et le code retour.', parameters: { type: 'object', properties: { cwd: { type: 'string', description: 'Dossier relatif au workspace, par défaut .' } }, additionalProperties: false } } },
  { type: 'function', function: { name: 'workspace_deploy', description: 'Publie le projet avec la commande de déploiement préconfigurée après un build valide. N’appelle cet outil qu’après avoir demandé et obtenu la confirmation explicite de l’utilisateur pour publier.', parameters: { type: 'object', properties: { cwd: { type: 'string', description: 'Dossier relatif au workspace, par défaut .' } }, additionalProperties: false } } }
];

async function post(route, data) {
  const response = await fetch(`${BASE_URL}${route}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
  const result = await response.json();
  return { httpStatus: response.status, ...result };
}
async function dispatchAgentTool(name, args = {}) {
  const cwd = args.cwd || '.';
  switch (name) {
    case 'workspace_inspect': return post('/api/inspect', { path: args.path || '.' });
    case 'workspace_run_command': return post('/api/terminal', { command: args.command, cwd });
    case 'workspace_run_tests': return post('/api/test', { cwd });
    case 'workspace_build': return post('/api/build', { cwd });
    case 'workspace_deploy': return post('/api/deploy', { cwd });
    default: throw new Error(`Outil IA inconnu : ${name}`);
  }
}
module.exports = { AGENT_TOOLS, dispatchAgentTool, DEFAULT_CWD };
