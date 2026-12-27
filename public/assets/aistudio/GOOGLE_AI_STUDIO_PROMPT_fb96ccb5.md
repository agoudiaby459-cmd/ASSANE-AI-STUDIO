# Prompt à coller dans Google AI Studio — intégration ASSANE AI

Tu interviens sur le dépôt ASSANE AI existant. Tu dois intégrer les nouvelles capacités sans reconstruire l'application, sans remplacer les outils existants et sans supprimer de fonctionnalités.

## Objectif

Raccorder l'interface existante au moteur collaboratif et au navigateur Playwright déjà ajoutés côté serveur. Le moteur serveur reste la source de vérité pour l'exécution des agents, des outils, du terminal et des fichiers.

## Règles impératives

1. Commence par inspecter le dépôt, `package.json`, `server.ts`, les appels API existants, l'auth Firebase et le composant d'interface qui lance les missions.
2. Ne recrée pas le terminal, le workspace, Firebase, les adaptateurs Gemini/Z.ai, le moteur autonome, les sauvegardes, le système de preview ou le déploiement.
3. Ne mets aucune clé API dans le frontend. Ne contourne jamais `requireFirebaseAuth`.
4. Conserve le flux SSE et implémente correctement `data:` multi-événements, reconnexion/annulation et fermeture de flux.
5. Le endpoint d'équipe est `POST /api/agent-tools/collaborative-stream`. Il exige l'auth Firebase et reçoit `projectId`, `projectName`, `projectSlug`, `prompt`, `preferredEngine` et éventuellement `files`.
6. Le endpoint navigateur est `POST /api/agent-tools/browser/inspect`. Il exige l'auth Firebase et reçoit `url`, `screenshot`, `width`, `height`. Il est limité aux URL de preview locales. N'envoie pas une URL publique ou un site arbitraire.
7. Affiche les rôles, les tâches, leur état (running/completed/failed/blocked), les événements techniques, le rapport final, les erreurs et les vérifications réelles. Ne transforme jamais une tâche `blocked` ou `failed` en succès.
8. Les déploiements restent soumis à une confirmation explicite. Ne lance jamais une publication automatiquement.
9. Respecte le code style, les composants, le thème et le responsive déjà présents. N'invente pas de nouvelle architecture frontend si un composant ou store existant convient.
10. Après intégration, lance les scripts existants de lint/build/tests, corrige les erreurs introduites et fournis la liste exacte des fichiers changés et des tests réellement exécutés.

## Comportement produit attendu

- Un utilisateur décrit son projet ou la modification souhaitée.
- L'interface peut proposer le mode « Agent autonome » et « Équipe collaborative ».
- En mode équipe, l'interface consomme `/api/agent-tools/collaborative-stream` et affiche les agents spécialisés : inspecteur, architecte, sécurité, développeur, testeur, navigateur, débogueur, optimiseur, réviseur et préparation du déploiement selon le plan.
- Les événements SSE `plan`, `agent_start`, `agent_finish`, `agent_error`, `specialist_event`, `mission_finish` et `collaborative_report` sont affichés sans perdre les sous-événements du moteur existant.
- Les résultats Playwright peuvent afficher titre, URL, viewport, titres, boutons, liens, erreurs console, erreurs JavaScript, requêtes échouées et réponses HTTP en erreur. Si `screenshotBase64` existe, afficher la capture PNG.
- Le navigateur de test ne doit pas accéder aux comptes personnels, mots de passe, cookies d'un vrai profil ou systèmes externes. Utilise uniquement le contexte headless isolé du serveur.

## Exigence de vérité

Les agents doivent adapter leurs méthodes aux langages et frameworks détectés dans le dépôt (par exemple JavaScript/TypeScript, Python, Java/Kotlin, PHP, Go, Rust, C/C++, Swift, Dart, SQL, Bash, PowerShell). La couverture réelle dépend des runtimes/SDK installés et des outils disponibles. L'interface ne doit jamais promettre que chaque langage est compilable dans chaque environnement. Elle doit indiquer les runtimes absents et distinguer les tests exécutés des tests non exécutés.

Commence par l'audit du code actuel, puis implémente uniquement les raccordements nécessaires. Ne réponds pas par une maquette ou un plan : modifie le code existant, teste-le et rapporte précisément ce qui reste à faire.
