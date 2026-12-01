# Spécification du protocole — Messagerie TCP

**Version : équipe v0.4 (provisoire).** Changement depuis la v0.3 : le numéro de séquence est codé sur 4 octets (au lieu de 8) dans le calcul du HMAC (§2.3 et §2.4). Cette version est celle de notre équipe. Elle sera remplacée par la version commune dès que la classe se sera mise d'accord (partie 2, TP 09). Les requêtes client → serveur sont imposées par l'énoncé ; les réponses, erreurs, limites et règles ci-dessous sont nos choix.

Les choix encore à trancher sont regroupés au §8.

---

## 1. Transport et cadrage

| Règle | Valeur |
|---|---|
| Transport | TCP, `HOST` / `PORT` lus dans l'environnement (défaut `127.0.0.1:8080`), pour le client comme pour le serveur |
| Cadrage | Un objet JSON par ligne, terminé par LF (`\n`), dans les deux sens |
| Encodage | UTF-8 |
| Taille maximale d'un message | 65 536 octets (64 Kio), LF non compris |
| Lignes vides | Ignorées |

Réception : chaque connexion a son propre tampon d'octets. Tous les messages complets d'un événement `data` sont extraits et traités dans l'ordre ; le fragment restant est conservé pour la suite.

Toutes les lignes sont en clair jusqu'à la fin de la négociation (§2), puis ce sont toutes des enveloppes `secure`. La limite de 64 Kio s'applique à l'enveloppe : avec le base64, le contenu chiffré peut faire environ 48 Kio.

| Situation | Comportement du serveur |
|---|---|
| Message (ou fragment en attente) > 64 Kio | `server-error` puis fermeture de la connexion |
| Avant la négociation : tout ce qui n'est pas un `client-key` valide (JSON invalide, autre action, courbe, encodage ou taille incorrects, point hors de la courbe) | `server-error` « Message refusé » **en clair**, puis fermeture |
| Après la négociation : enveloppe refusée (§2.3), message en clair, JSON invalide | `server-error` « Message refusé » (dans le canal), puis fermeture ; les données déjà reçues ensuite sont ignorées |
| Enveloppe valide dont le contenu déchiffré n'est pas un objet JSON | `server-error` « Message JSON invalide », connexion conservée |
| Objet JSON valide avec une `action` inconnue | `server-error`, connexion conservée |

Le message d'erreur ne précise jamais l'étape cryptographique en échec.

Le client applique les mêmes règles aux messages du serveur : au-delà de 64 Kio, ou pour un `server-key` ou une enveloppe refusés, il affiche une erreur et se déconnecte.

## 2. Canal protégé (partie 3, TP 07 à 10)

> Protocole pédagogique : il protège contre un observateur passif, **pas** contre un attaquant actif (homme du milieu), car la clé publique du serveur n'est pas authentifiée. En production, il faudrait utiliser TLS (`node:tls`) avec validation du certificat.

### 2.1 Négociation ECDH (en clair)

Premier message obligatoire du client, puis réponse du serveur :

```json
{ "action": "client-key", "curve": "prime256v1", "publicKey": "base64…", "clientNonce": "base64…" }
{ "action": "server-key", "curve": "prime256v1", "publicKey": "base64…", "serverNonce": "base64…" }
```

| Champ | Contrainte |
|---|---|
| `curve` | Exactement `prime256v1` |
| `publicKey` | Base64 d'un point non compressé : 65 octets, premier octet `0x04`, point de la courbe |
| `clientNonce`, `serverNonce` | Base64 de **32 octets** aléatoires |

Chaque connexion utilise une paire ECDH éphémère et des nonces neufs. Les clés privées ne quittent jamais leur processus.

### 2.2 Dérivation des clés

`HKDF-SHA-256(secret ECDH, sel = clientNonce ‖ serverNonce, info = "messagerie-tcp-v1", 64 octets)` : octets 0 à 31 = clé AES-256, octets 32 à 63 = clé HMAC. Le secret brut est effacé après la dérivation ; les clés sont effacées à la fermeture.

| Donnée | Transmise ? |
|---|---|
| Clés publiques, nonces | Oui, en clair |
| Clés privées, secret ECDH, clés dérivées | Non, mémoire locale uniquement |

### 2.3 Enveloppe `secure`

```json
{ "action": "secure", "version": 1, "sequence": 1, "iv": "base64…", "ciphertext": "base64…", "mac": "base64…" }
```

- `ciphertext` = AES-256-CBC (`createCipheriv`) du texte JSON du message, avec un **IV aléatoire de 16 octets neuf pour chaque message**.
- `mac` = HMAC-SHA-256 (clé HMAC) sur des champs à taille fixe :

```text
version (1 octet) | sequence (4 octets, entier non signé big-endian) | IV (16 octets) | ciphertext
```

Ordre des contrôles à la réception, **avant toute commande** : `action` = `secure`, `version` = 1, `sequence` = exactement le précédent + 1, tailles (IV 16 octets, MAC 32 octets, chiffré non vide et multiple de 16), HMAC comparé avec `timingSafeEqual`, puis seulement déchiffrement.

### 2.4 Numéros de séquence

- Chaque sens a son propre compteur, qui commence à 1.
- Seule la valeur **précédente + 1** est acceptée : un rejeu (valeur égale ou plus ancienne) et un saut (message supprimé) sont refusés.
- Dépassement : au-delà de 2^32 − 1 (plus grand entier sur 4 octets), la connexion est fermée.
- Reconnexion : nouvelle négociation, nouvelles clés, compteurs remis à 1. Une enveloppe d'une ancienne connexion ne peut pas être acceptée (autres clés).

## 3. Format des erreurs

Toutes les erreurs ont la même forme :

```json
{ "action": "server-error", "msg": "texte lisible" }
```

## 4. Comptes, sessions et identité (partie 3)

Ordre imposé : TCP → ECDH → canal protégé → `register` / `auth` → commandes.

### 4.1 États d'une connexion

| État | Actions acceptées |
|---|---|
| `connected` (dès l'ouverture TCP) | `client-key` uniquement (§2.1) |
| `secure` (après la négociation) | `register`, `auth` ; toute autre action → `server-error` « Authentification requise » (connexion conservée) |
| `authenticated` | toutes les actions de messagerie et de groupes ; `register` et `auth` → `server-error` « Vous êtes déjà authentifié » |

L'état de session est effacé à `close` et à `error` (une seule fois).

`client-hello` (partie 1) est **remplacé par `auth`** : il reçoit toujours `server-error`.

### 4.2 Requêtes et réponses

| Requête | Réponse |
|---|---|
| `{action:"register", name, password}` | `{action:"auth-result", ok, code}` ; ne rend **pas** la connexion authentifiée |
| `{action:"auth", name, password}` | `{action:"auth-result", ok, code}` ; en cas de succès, suivie de `{sender, action:"server-hello", msg}` et de `server-join` envoyé aux autres |

| `code` | `ok` | Cas |
|---|---|---|
| `REGISTER_OK` | true | Compte créé |
| `NAME_TAKEN` | false | Nom déjà utilisé |
| `INVALID_INPUT` | false | Nom hors 3 à 20 caractères, ou mot de passe de moins de 4 caractères |
| `AUTH_OK` | true | Connexion authentifiée |
| `AUTH_FAILED` | false | Nom inconnu **ou** mauvais mot de passe : réponse identique, pour ne pas révéler si le nom existe |
| `ALREADY_CONNECTED` | false | Bon mot de passe, mais le compte est déjà connecté sur une autre socket |

Erreur interne (base indisponible, etc.) : `server-error` « Erreur interne du serveur », sans détail.

### 4.3 Stockage des mots de passe

Hachage bcrypt, coût 12. Mesure sur la machine de développement : environ 200 ms par hachage et environ 200 ms par vérification (coût 10 : 55 ms, coût 13 : 370 ms). Ni le mot de passe, ni le candidat, ni le hachage ne sont journalisés : les traces du serveur ne contiennent que le nom de l'action.

### 4.4 Identité de session

Après `auth`, le serveur utilise le nom et l'identifiant du compte associés à la socket. Le champ `sender` (ou `name` pour `groups`) **doit être égal** à ce nom. Sinon, la requête est refusée par `server-error` et **rien n'est modifié** (la connexion est conservée).

## 5. Messagerie (partie 1)

| Requête (imposée) | Réponse au demandeur | Événements envoyés à d'autres |
|---|---|---|
| `{sender, dest, msg, action:"client-send"}` | aucune en cas de succès | au destinataire : `{sender, msg, action:"server-message"}` |
| `{sender, msg, action:"client-broadcast"}` | aucune (l'expéditeur ne reçoit pas sa diffusion) | à tous les autres : `{sender, msg, action:"server-broadcast"}` |
| `{sender, action:"client-list-clients"}` | `{sender, clients:[noms], action:"server-list-clients"}` | — |
| `{sender, action:"client-quit"}` | `{sender, msg, action:"server-quit"}` puis fermeture | à tous les autres : `{sender, msg, action:"server-leave"}` |

Déconnexion brutale (sans `client-quit`) : même `server-leave` aux autres ; l'utilisateur est retiré de la liste et de tous les groupes.

Les messages et événements ne sont envoyés qu'aux connexions authentifiées.

Erreur : destinataire absent (`server-error`).

### 5.1 Historique personnel (persistant)

Conservé dans SQLite (`messages` : `user_id`, `kind`, `body`, `created_at`), une ligne par compte concerné : l'expéditeur et chaque destinataire **authentifié qui a effectivement reçu** le message.

| `kind` | `body` (JSON) | Origine |
|---|---|---|
| `private` | `{from, to, msg}` | `client-send` |
| `broadcast` | `{from, msg}` | `client-broadcast` |
| `group` | `{from, group, msg}` | `gbroadcast` |

Le message est enregistré **avant** d'être transmis ; si l'enregistrement échoue, rien n'est transmis.

| Requête | Réponse |
|---|---|
| `{sender, action:"history"}` (commande `history;`) | `{action:"history-result", messages:[{kind, from, to?, group?, msg, date}]}`, dans l'ordre d'enregistrement |

Seul l'historique du compte de la session est renvoyé ; `sender` doit correspondre (§4.4).

## 6. Groupes (partie 2)

### 6.1 Modèle et règles

| Élément | Règle |
|---|---|
| Nom | Non vide, unique |
| Créateur | Devient membre ; seul modérateur (`kick`, `ban`, `unban`) ; ne peut être ni exclu ni banni |
| Adhésion | **Groupe ouvert** : tout utilisateur non banni peut rejoindre. Si une invitation existe pour lui, `join` la consomme |
| Invitation | Par un membre ; refusée si la cible est déjà membre ou bannie |
| `kick` | Retire un membre ; il peut revenir avec `join` |
| `ban` | Retire un membre et l'empêche de revenir jusqu'à `unban` |
| `unban` | Lève le bannissement **sans** rendre membre |
| Durée de vie | Tout est en mémoire : un redémarrage du serveur efface groupes, bannissements et historiques |

### 6.2 Requêtes et réponses

Succès générique pour les commandes sans donnée à renvoyer : `{action:"server-hello", msg}`.

| Requête (imposée) | Droits | Réponse au demandeur | Événements |
|---|---|---|---|
| `{sender, group, action:"cgroupe"}` | tous | `{action:"server-hello", sender, msg}` | — |
| `{name, action:"groups"}` | tous | `{groups:[noms], action:"server-groups-list"}` | — |
| `{sender, group, action:"join"}` | non banni | `{action:"server-hello", msg}` | — |
| `{sender, group, action:"members"}` | tous | `{group, members:[noms], action:"server-group-members"}` | — |
| `{sender, group, action:"leave"}` | membre | `{action:"server-hello", msg}` | — |
| `{sender, group, msg, action:"gbroadcast"}` | membre | aucune | aux autres membres connectés : `{action:"server-group-message", group, sender, msg}` |
| `{sender, group, action:"msgs"}` | membre | `{action:"server-group-msgs", group, messages:[{sender, msg, date}]}` | — |
| `{sender, group, dest, action:"invite"}` | membre | `{action:"server-hello", msg}` | à l'invité connecté : `{action:"server-invited", msg}` |
| `{sender, group, dest, reason, action:"kick"}` | créateur | `{action:"server-hello", msg}` | à l'exclu connecté : `{action:"server-hello", msg}` |
| `{sender, group, dest, reason, action:"ban"}` | créateur | `{action:"server-hello", msg}` | au banni connecté : `{action:"server-hello", msg}` |
| `{sender, group, dest, action:"unban"}` | créateur | `{action:"server-hello", msg}` | au débanni connecté : `{action:"server-hello", msg}` |
| `{sender, group, action:"states"}` | membre | `{action:"server-group-states", group, states:[événement]}` | — |

Événement de `states` : `{type, user, dest?, reason?, date}`, avec `type` parmi `created`, `join`, `leave`, `invite`, `kick`, `ban`, `unban` ; `date` est une chaîne ISO 8601. L'historique `msgs` (messages) est distinct de `states` (changements d'état).

Toute requête refusée renvoie `server-error` et laisse le groupe inchangé.

## 7. Exemples

Après la négociation (§2.1), chaque ligne ci-dessous voyage chiffrée dans une enveloppe `secure` ; sur le réseau, on ne voit que `client-key`, `server-key` puis des enveloppes `secure`.

```text
C→S {"action":"register","name":"alice","password":"mot-de-passe-fictif"}
S→C {"action":"auth-result","ok":true,"code":"REGISTER_OK"}
C→S {"action":"auth","name":"alice","password":"mot-de-passe-fictif"}
S→C {"action":"auth-result","ok":true,"code":"AUTH_OK"}
S→C {"sender":"alice","action":"server-hello","msg":"Bienvenue alice"}
C→S {"sender":"alice","group":"wob","action":"cgroupe"}
S→C {"action":"server-hello","sender":"alice","msg":"Le groupe wob a été crée avec succès"}
C→S {"sender":"bob","action":"client-list-clients"}
S→C {"action":"server-error","msg":"L'expéditeur ne correspond pas à l'utilisateur connecté"}
C→S {"sender":"alice","action":"zzz"}
S→C {"action":"server-error","msg":"Action inconnue : zzz"}
```

## 8. Points ouverts (à décider en équipe, puis avec la classe)

- Les notifications de `kick`, `ban` et `unban` utilisent `server-hello`, comme les réponses directes : un client ne peut pas distinguer une réponse d'un événement spontané (question posée en partie 2).
- `server-invited` ne porte que du texte (`msg`), sans champ `group` ni `sender` exploitable par un client.
- Pas d'accusé de réception pour `client-send`, `client-broadcast` et `gbroadcast`.
- Pas de limite de longueur pour un pseudo à la présentation ni pour un nom de groupe, et pas de limite de taille pour l'historique `msgs` (l'énoncé demande d'en fixer une).
- Le créateur peut quitter son groupe avec `leave` ; le groupe reste alors sans modérateur présent.
- `members` est accessible aux non-membres.
- Pas de codes d'erreur stables : seul le texte `msg` décrit l'erreur.
- `history-result` et `msgs` n'ont pas de limite : au-delà de 64 Kio, la réponse dépasserait la taille maximale d'un message et le client se déconnecterait.
- Conservation de l'historique : aucune durée limite, et rien n'est prévu pour la suppression d'un compte (question de raisonnement du TP 06).
- Une commande envoyée avant `auth` est refusée sans fermer la connexion (en partie 1, la connexion était fermée).
- Taille du numéro de séquence dans le HMAC : 4 octets big-endian dans notre version (§2.3). L'énoncé n'impose pas de taille, il demande seulement une représentation sans ambiguïté et un comportement défini en cas de dépassement. Toute la classe doit utiliser la même taille, sinon les HMAC ne correspondent pas et toutes les enveloppes de l'autre équipe sont refusées.
- Le canal ne résiste pas à un homme du milieu (clé publique du serveur non authentifiée) : à analyser au TP 11, avec la proposition TLS.
