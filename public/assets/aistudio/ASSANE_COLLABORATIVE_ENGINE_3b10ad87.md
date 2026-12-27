# ASSANE AI — moteur collaboratif et navigateur Playwright

## Ajouts à cette version

- `server/collaborativeAgents.ts` : plan de mission, rôles spécialisés, dépendances, exécution concurrente limitée aux tâches en lecture seule, sérialisation des tâches qui modifient le workspace, transmission des rapports et statut partiel en cas d'échec.
- `server/playwrightBrowser.ts` : Chromium headless, inspection DOM, interactions click/fill/navigation, capture console/page errors/requêtes échouées/réponses HTTP en erreur, viewport responsive et capture PNG encodée en base64.
- `POST /api/agent-tools/collaborative-stream` : équipe collaborative branchée sur le `runOpenAiAgentToolsLoop` existant, donc réutilise les vrais outils workspace et Gemini/Z.ai déjà présents.
- `POST /api/agent-tools/browser/inspect` : inspection Playwright authentifiée d'un aperçu local.
- `workspace_browser_inspect` est également exposé directement au pont d'outils IA; les agents peuvent donc demander une inspection Chromium depuis leur boucle de tool-calling.

## Installation

```bash
npm install
npx playwright install chromium
```

Sur un serveur Linux sans dépendances système, installer aussi les bibliothèques Chromium nécessaires selon la distribution (par exemple `npx playwright install --with-deps chromium` dans une image Debian/Ubuntu autorisée).

## API équipe collaborative

`POST /api/agent-tools/collaborative-stream` (Firebase Auth obligatoire), corps JSON :

```json
{
  "projectId": "mon-projet",
  "projectName": "Mon projet",
  "prompt": "Construis et vérifie la fonctionnalité demandée",
  "preferredEngine": "auto"
}
```

Réponse en Server-Sent Events. Les événements `agent_start`, `agent_finish`, `agent_error`, `specialist_event` et `collaborative_report` décrivent la progression. Le statut final peut être `completed`, `partial`, `failed` ou `cancelled`. Une tâche dépendante est marquée bloquée lorsqu'un prérequis échoue; les tâches indépendantes peuvent continuer.

## API navigateur

`POST /api/agent-tools/browser/inspect` (Firebase Auth obligatoire) :

```json
{
  "url": "http://127.0.0.1:4173/",
  "screenshot": true,
  "width": 1440,
  "height": 900
}
```

Le navigateur est volontairement limité à `localhost`, `127.0.0.1`, `::1` et `host.docker.internal` pour éviter qu'une requête contrôlée par un utilisateur serve à scanner le réseau privé ou des services internes. Il ne navigue pas librement sur Internet. La capture éventuelle est retournée dans `screenshotBase64`.

## Langages et frameworks

Les agents ne reposent pas sur une liste fermée de langages. L'Inspecteur doit déduire la stack depuis les fichiers de configuration, extensions, lockfiles et scripts. Les agents doivent ensuite utiliser les outils et runtimes réellement présents dans l'environnement. La couverture dépend des compilateurs, SDK, runtimes, documentation et quotas IA installés/configurés; il ne faut jamais annoncer une maîtrise ou une compilation réussie sans exécution réelle.

## Règles d'autonomie et de sécurité

- Les tâches en lecture seule indépendantes peuvent être exécutées en parallèle (maximum configurable, 3 par défaut).
- Les tâches mutantes sont sérialisées pour éviter les écritures concurrentes sur les mêmes fichiers.
- Un échec ne stoppe pas les tâches indépendantes; les dépendances non satisfaites sont marquées `blocked`.
- Les déploiements restent sans confirmation (`deployConfirmed: false`) dans le mode collaboratif.
- Le navigateur est limité aux aperçus locaux; les actions sensibles et l'accès aux secrets ne sont pas confiés au navigateur.
- Les endpoints sont protégés par `requireFirebaseAuth`.

## À vérifier avant production

1. Installer les dépendances et Chromium dans l'image/runtime de déploiement.
2. Vérifier que le runner autorise le port de preview réellement utilisé.
3. Tester les deux endpoints avec un compte Firebase authentifié.
4. Tester un projet représentatif pour chaque runtime visé (Node, Python, Java/Gradle, PHP, etc.).
5. Vérifier limites CPU/RAM, timeout et nettoyage des sessions Chromium sur l'infrastructure cible.
6. Vérifier l'interface frontend qui consomme les nouveaux flux SSE et les résultats de capture.

Le code livré ajoute les endpoints serveur et le moteur; il ne prétend pas que Chromium ou les runtimes de tous les langages sont déjà installés sur l'hébergement.
