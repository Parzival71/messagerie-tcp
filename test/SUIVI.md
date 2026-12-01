# Suivi des tests unitaires (partie 4)

Lancer : `npm test`

## Client — `src/client/gestionnairecommandes.js`

| Fonction | Testée | Fichier | Remarques |
|---|---|---|---|
| `parseCommand` | oui | `test/unit/commands.test.js` | 16 commandes de l'énoncé + `history;`, variantes, 28 saisies invalides |

## Commun — `src/common/protocol.js`

| Fonction | Testée | Fichier | Remarques |
|---|---|---|---|
| `createDecoder` | oui | `test/unit/protocol.test.js` | Message entier, coupé, deux messages groupés, UTF-8 coupé, limite 64 Kio (fragment et ligne) |
| `parseMessage` | oui | `test/unit/protocol.test.js` | JSON invalide, `null`, nombre, chaîne, tableau |
| `sendJson` | indirect | `test/unit/server.test.js` | Via les fausses sockets |

## Commun — `src/common/crypto.js`

| Fonction | Testée | Fichier | Remarques |
|---|---|---|---|
| `creerParticipant`, `messageCle` | oui | `test/unit/crypto.test.js` | Paire et nonce neufs, champs du message |
| `lireCle` | oui | `test/unit/crypto.test.js` | Action, courbe, base64, tailles, point compressé, null |
| `deriverCles` | oui | `test/unit/crypto.test.js` | Mêmes clés des deux côtés, ordre des nonces, HKDF vérifié, point hors courbe |
| `proteger` / `ouvrir` | oui | `test/unit/crypto.test.js` | Aller-retour, IV neuf à chaque envoi, altération de chaque champ, rejeu, saut, dépassement, HMAC vérifié avant déchiffrement |
| `effacerCanal` | oui | `test/unit/crypto.test.js`, `test/unit/canal.test.js` | Clés remises à zéro |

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
| `join` | oui | `test/unit/groups.test.js` | Groupe ouvert, consommation de l'invitation, inexistant, déjà membre, banni |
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

Sockets remplacées par des fakes Sinon (`write`, `end`) ; `gestionnaireGroupe`, `auth` et `database` remplacés par `sinon.replace` selon les tests.

| Fonction | Testée | Fichier | Remarques |
|---|---|---|---|
| `getSocketByPseudo` | oui | `test/unit/server.test.js` | Seulement les sessions authentifiées |
| `broadcast` | oui | `test/unit/server.test.js` | Exclusion, socket fermée |
| `fermerSession` | oui | `test/unit/server.test.js` | Annonce, retrait des groupes, idempotence, connexion non authentifiée |
| `traiterAction` — `register` | oui | `test/unit/server.test.js`, `test/unit/session.test.js` | Succès sans authentifier, code de refus relayé |
| `traiterAction` — `auth` | oui | `test/unit/server.test.js`, `test/unit/session.test.js` | Succès, échec générique, compte déjà connecté, socket fermée pendant la vérification, erreur de base |
| `traiterAction` — commandes avant `auth` | oui | `test/unit/server.test.js` | Refus sans exécution ni historique |
| `traiterAction` — `client-hello` | oui | `test/unit/server.test.js` | Refusé (remplacé par `auth`) |
| `traiterAction` — `register`/`auth` une fois authentifié | oui | `test/unit/server.test.js` | Refus |
| `traiterAction` — `client-send` | oui | `test/unit/server.test.js` | Destinataire absent, historique des deux comptes, rien n'est envoyé si la base échoue |
| `traiterAction` — identité incohérente | oui | `test/unit/server.test.js` | `sender` usurpé, `sender` absent, `name` de `groups`, `ban` usurpé, `history` d'un autre : refus sans effet |
| `traiterAction` — `client-broadcast` | oui | `test/unit/server.test.js` | Historique de l'expéditeur et des destinataires authentifiés |
| `traiterAction` — `client-list-clients` | oui | `test/unit/server.test.js` | Aucune déconnexion |
| `traiterAction` — `client-quit` | oui | `test/unit/server.test.js` | Seule la fausse socket est fermée |
| `traiterAction` — `history` | oui | `test/unit/server.test.js`, `test/unit/session.test.js` | Compte de la session, restitution après redémarrage (vraie base) |
| `traiterAction` — action inconnue | oui | `test/unit/server.test.js` | `server-error`, connexion conservée |
| `traiterAction` — `cgroupe`, `groups`, `join`, `members`, `leave` | oui | `test/unit/server.test.js` | Arguments transmis, refus relayés |
| `traiterAction` — `gbroadcast`, `msgs` | oui | `test/unit/server.test.js` | Notification des seuls autres membres connectés, historique |
| `traiterAction` — `invite`, `kick`, `ban`, `unban`, `states` | oui | `test/unit/server.test.js` | Notification de la cible, refus sans notification |
| `gererConnexion` (négociation, cadrage des enveloppes, refus) | oui | `test/unit/canal.test.js` | Socket simulée par un `EventEmitter` : négociation, refus en clair, enveloppe octet par octet, deux enveloppes groupées, rejeu et altérations sans effet sur base, groupes et historique, effacement des clés |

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

## Cas du README partie 4

| Cas | Statut |
|---|---|
| Commande avant authentification refusée | Testé (`server.test.js`) |
| `session.userId` renseigné après succès | Testé (`server.test.js`) |
| Usurpation de `sender` | Refusée par `server-error` (testé) |
| Reconnexion après redémarrage | Testé avec une vraie base temporaire (`session.test.js`) |
| Enveloppe chiffrée, état `secure` | Testé (`crypto.test.js`, `canal.test.js`) |
