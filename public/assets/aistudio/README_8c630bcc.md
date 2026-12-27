# Atelier IA — terminal libre local

## Démarrer

Node.js 18+. Dans le dossier du projet : `node server.js`, puis ouvrir http://127.0.0.1:4173. Le workspace par défaut est `./workspace`. Pour le changer : `WORKSPACE=/chemin/absolu node server.js`.

## Outils appelables par l’IA

`GET /api/health` donne l’état, le workspace et si le déploiement est configuré. `POST /api/terminal` (ou `/api/run`) reçoit `{"command":"npm run test","cwd":"."}` et exécute une commande shell libre dans le dossier de travail. `POST /api/inspect` reçoit `{"path":"."}` pour lister un dossier ou lire un petit fichier. `POST /api/test` et `/api/build` lancent respectivement `npm test` et `npm run build`. Les réponses comprennent les sorties stdout/stderr, le code retour et l’indication de timeout.

## Déploiement

Le endpoint `POST /api/deploy` lance `npm run build`, puis la valeur de `DEPLOY_COMMAND` configurée **côté serveur** (jamais fournie depuis le navigateur ou par le modèle). Exemple indicatif à adapter au fournisseur : `DEPLOY_COMMAND='npx wrangler deploy' node server.js`. Les identifiants doivent être préalablement configurés dans l’environnement serveur; ne les coller ni dans le chat, ni dans le navigateur, ni dans Git. Certains fournisseurs exigent une configuration de projet supplémentaire. Vérifier l’URL et l’état chez le fournisseur après publication.

## Avertissement important

Ce prototype utilise un shell libre et n’est pas sécurisé pour Internet ou pour des projets d’utilisateurs non fiables. Une commande peut lire/modifier des fichiers accessibles au compte système, contacter le réseau, ou lancer du code destructif. Le dossier indiqué est le répertoire courant, **pas une sandbox de sécurité**. Le serveur écoute seulement sur `127.0.0.1`. Avant intégration multi-utilisateur, il faut conteneurs éphémères sans privilèges, limites CPU/mémoire/disque/temps, filtrage réseau, authentification, permissions par projet, journalisation et secrets injectés côté serveur. Le déploiement en production doit exiger une confirmation de l’utilisateur et idéalement un mécanisme de rollback.

## Brancher réellement les outils à l’IA

`agent-tools.js` exporte `AGENT_TOOLS` (schémas function calling) et `dispatchAgentTool`. Dans la requête de l’orchestrateur, fournir `tools: AGENT_TOOLS`. Lorsque le modèle retourne un appel d’outil, exécuter `dispatchAgentTool(toolCall.function.name, JSON.parse(toolCall.function.arguments))`, puis remettre le résultat au modèle sous le rôle `tool` avec le même identifiant d’appel; continuer jusqu’à une réponse finale. Ainsi c’est bien l’agent qui choisit et appelle les fonctions, pas l’utilisateur qui tape les commandes.

Exemple générique de boucle (adapter au SDK/modèle de l’application) :

```js
const { AGENT_TOOLS, dispatchAgentTool } = require('./agent-tools');
// Dans la requête de chat de l’agent : tools: AGENT_TOOLS
// Pour chaque tool_call dans la réponse du modèle :
const args = JSON.parse(toolCall.function.arguments || '{}');
const result = await dispatchAgentTool(toolCall.function.name, args);
// Ajouter ensuite au fil de messages :
// { role: 'tool', tool_call_id: toolCall.id, content: JSON.stringify(result) }
// Renvoyer le fil au modèle; répéter tant qu’il demande un outil.
```

Le runtime doit imposer l’approbation utilisateur avant `workspace_deploy`. Les commandes shell doivent respecter les permissions du projet et être exécutées dans un environnement isolé en production.
