# Suivi des tests unitaires (partie 4)

Lancer : `npm test`

## Client — `src/client/gestionnairecommandes.js`

| Fonction | Testée | Fichier | Remarques |
|---|---|---|---|
| `parseCommand` | oui | `test/unit/commands.test.js` | 16 commandes (cas de l'énoncé + variantes), 28 saisies invalides |

## Client — `src/client/client.js`

| Fonction | Testée | Fichier | Remarques |
|---|---|---|---|
| Gestionnaire `rl.on('line')` | non | — | Lié au terminal et à la socket : partie 5 |
| Affichage des réponses serveur (`client.on('data')`) | non | — | Lié à la socket TCP : partie 5 |

## Serveur — `src/server/gestionnaireGroupe.js`

| Fonction | Testée | Fichier | Remarques |
|---|---|---|---|
| `create` | oui | `test/unit/groups.test.js` | Créatrice membre, nom vide, nom pris |
| `list` | oui | `test/unit/groups.test.js` | |
| `join` | oui | `test/unit/groups.test.js` | Inexistant, déjà membre, banni |
| `getMembers` | oui | `test/unit/groups.test.js` | |
| `leave` | oui | `test/unit/groups.test.js` | Inexistant, non-membre |
| `removeUser` | oui | `test/unit/groups.test.js` | Retrait de tous les groupes |
| `addMessage` | oui | `test/unit/groups.test.js` | Ordre, non-membre |
| `getMessages` | oui | `test/unit/groups.test.js` | Non-membre |
| `inviteUser` | oui | `test/unit/groups.test.js` | Non-membre, déjà membre, banni |
| `kickUser` | oui | `test/unit/groups.test.js` | Droits, créatrice, non-membre, retour possible |
| `banUser` | oui | `test/unit/groups.test.js` | Droits, créatrice, non-membre |
| `unbanUser` | oui | `test/unit/groups.test.js` | Droits, non banni, retour possible |
| `getStates` | oui | `test/unit/groups.test.js` | Non-membre |

Chaque refus vérifie que l'état des groupes est identique avant et après.

## Serveur — `src/server/server.js`

Sockets remplacées par des fakes Sinon (`write`, `end`) ; `gestionnaireGroupe` remplacé par `sinon.replace` pour les actions de groupe.

| Fonction | Testée | Fichier | Remarques |
|---|---|---|---|
| `getSocketByPseudo` | oui | `test/unit/server.test.js` | |
| `broadcast` | oui | `test/unit/server.test.js` | Exclusion, socket fermée |
| `traiterAction` — `client-hello` | oui | `test/unit/server.test.js` | Pseudo vide, pseudo déjà pris |
| `traiterAction` — commande avant présentation | oui | `test/unit/server.test.js` | |
| `traiterAction` — `client-send` | oui | `test/unit/server.test.js` | Destinataire absent, `sender` usurpé ignoré |
| `traiterAction` — `client-broadcast` | oui | `test/unit/server.test.js` | |
| `traiterAction` — `client-list-clients` | oui | `test/unit/server.test.js` | Aucune déconnexion |
| `traiterAction` — `client-quit` | oui | `test/unit/server.test.js` | Seule la fausse socket est fermée |
| `traiterAction` — action inconnue | oui | `test/unit/server.test.js` | Ignorée |
| `traiterAction` — `cgroupe`, `groups`, `join`, `members`, `leave` | oui | `test/unit/server.test.js` | Arguments transmis, refus relayés |
| `traiterAction` — `gbroadcast`, `msgs` | oui | `test/unit/server.test.js` | Notification des seuls autres membres connectés |
| `traiterAction` — `invite`, `kick`, `ban`, `unban`, `states` | oui | `test/unit/server.test.js` | Notification de la cible, refus sans notification |
| Gestionnaire `socket.on('data')` (découpage JSON) | non | — | Lié à la socket TCP : partie 5 |
| Gestionnaire `socket.on('close')` | non | — | Lié à la socket TCP : partie 5 |

## Comptes — `src/server/auth.js`, `src/server/database.js`

Base SQLite temporaire neuve pour chaque test (jamais `data/chat.db`).

| Fonction | Testée | Fichier | Remarques |
|---|---|---|---|
| `register` | oui | `test/unit/auth.test.js` | Hash bcrypt (coût 12), nom pris, nom/mot de passe invalides, erreur base (fake) |
| `authenticate` | oui | `test/unit/auth.test.js` | Succès, mauvais mot de passe et nom inconnu → même échec, injection SQL |
| `database.open` / `close` | oui | `test/unit/auth.test.js` | Persistance après fermeture puis réouverture |
| `database.initDatabase` | oui | `test/unit/auth.test.js` | Appelée avant chaque test |
| `database.createUser` / `getUserByName` | oui | `test/unit/auth.test.js` | Via `register` / `authenticate` |
| `database.saveMessage` / `getHistory` | oui | `test/unit/auth.test.js` | Clé étrangère vérifiée |

## Cas du README non testables en l'état

`auth.js` n'est pas encore branché dans `server.js` : il n'y a ni action `register`/`auth`, ni réponse `auth-result`, ni états de socket `connected` → `secure` → `authenticated`, ni enveloppe chiffrée (`src/common/crypto.js` absent).

| Cas | Statut |
|---|---|
| Commande avant authentification refusée | Non testable ; seul le refus avant `client-hello` existe et est testé |
| `session.userId` renseigné après succès | Non testable ; `authenticate` renvoie `user.id`, testé |
| Usurpation de `sender` | Le serveur ignore `sender` et utilise le pseudo de la socket (testé) |
