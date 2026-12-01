const net = require('net');
const readline = require('readline');
const yargs = require('yargs/yargs');
const { hideBin } = require('yargs/helpers');
const debug = require('debug')('client');
const { ACTIONS, MAX_MESSAGE_BYTES, sendJson, createDecoder, parseMessage } = require('../common/protocol');
const { parseCommand } = require('./gestionnairecommandes');
const { creerParticipant, messageCle, lireCle, deriverCles, creerCanal, effacerCanal, ouvrir } = require('../common/crypto');

// 1. On récupère les options tapées dans la commande (ex: --name david [--register])
const argv = yargs(hideBin(process.argv))
    .option('name', {
        type: 'string',
        description: "Nom de l'utilisateur",
        demandOption: true
    })
    .option('register', {
        type: 'boolean',
        default: false,
        description: 'Créer le compte avant de se connecter'
    })
    .help()
    .argv;

const username = argv.name;

// Meme configuration que le serveur : variables d'environnement HOST et PORT.
const HOST = process.env.HOST || '127.0.0.1';
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 8080;

// Textes affiches pour les codes de auth-result
const TEXTES_CODES = {
    REGISTER_OK: 'Compte créé',
    NAME_TAKEN: 'Ce nom est déjà utilisé',
    INVALID_INPUT: 'Nom (3 à 20 caractères) ou mot de passe (au moins 4 caractères) invalide',
    AUTH_OK: 'Authentification réussie',
    AUTH_FAILED: 'Identifiant ou mot de passe incorrect',
    ALREADY_CONNECTED: 'Ce compte est déjà connecté'
};

// Etape de la connexion : 'negociation', puis 'register' et 'auth', puis 'pret' (commandes autorisees)
let etape = null;
let motDePasse = null;
let participant = null; // paire ECDH ephemere, oubliee une fois le canal etabli

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

function envoyerAuth() {
    etape = 'auth';
    sendJson(client, { action: ACTIONS.AUTH, name: username, password: motDePasse });
    motDePasse = null; // plus besoin de le garder en memoire
}

// 2. On prépare la socket de connexion
const client = new net.Socket();

// Le mot de passe est demande au clavier avant la connexion
rl.question('Mot de passe : ', function (reponse) {
    motDePasse = reponse;
    client.connect(PORT, HOST, function () {
        console.log('Connexion au server...');
        // 1. Negociation ECDH, en clair : aucun mot de passe avant le canal protege
        etape = 'negociation';
        participant = creerParticipant();
        sendJson(client, messageCle(ACTIONS.CLIENT_KEY, 'clientNonce', participant));
    });
});

// Traite la reponse server-key : etablit le canal puis envoie register ou auth.
function finirNegociation(msg) {
    if (msg && msg.action === ACTIONS.SERVER_ERROR) {
        console.error(`[ERREUR] ${msg.msg}`);
        client.destroy();
        return;
    }
    const cle = lireCle(msg, ACTIONS.SERVER_KEY, 'serverNonce');
    let cles = null;
    if (cle) {
        try {
            cles = deriverCles(participant.ecdh, cle.publicKey, participant.nonce, cle.nonce);
        } catch (err) {
            cles = null;
        }
    }
    participant = null;
    if (!cles) {
        console.error('[ERREUR] Négociation refusée, déconnexion');
        client.destroy();
        return;
    }
    client.canal = creerCanal(cles);

    // 2. Dans le canal protege : register puis auth
    if (argv.register) {
        etape = 'register';
        sendJson(client, { action: ACTIONS.REGISTER, name: username, password: motDePasse });
    } else {
        envoyerAuth();
    }
}

const decoder = createDecoder();
// 3. Quand le serveur nous répond
client.on('data', function (data) {

    let lignes;
    try {
        lignes = decoder.push(data);
    } catch (err) {
        console.error(`[ERREUR] Message du serveur trop volumineux (maximum ${MAX_MESSAGE_BYTES} octets), déconnexion`);
        client.destroy();
        return;
    }

    for (const ligne of lignes) {
        if (!ligne.trim()) continue; // On ignore les lignes vides
        if (client.destroyed) return;

        if (!client.canal) {
            finirNegociation(parseMessage(ligne));
            continue;
        }

        // Enveloppe du serveur alteree, rejouee ou en clair : refus et fermeture
        const texte = ouvrir(client.canal, parseMessage(ligne));
        if (texte === null) {
            console.error('[ERREUR] Message du serveur refusé, déconnexion');
            client.destroy();
            return;
        }

        const msg = parseMessage(texte);
        if (!msg) {
            debug(`Message JSON invalide recu du serveur`);
            continue;
        }

        switch (msg.action) {
            case ACTIONS.AUTH_RESULT: {
                const texte = TEXTES_CODES[msg.code] || msg.code;
                if (!msg.ok) {
                    console.error(`[ERREUR] ${texte}`);
                    client.end();
                } else if (etape === 'register') {
                    console.log(`[+] ${texte}`);
                    envoyerAuth();
                } else {
                    etape = 'pret';
                }
                break;
            }

            case ACTIONS.HISTORY_RESULT:
                console.log(`Votre historique (${msg.messages.length}) :`);
                for (const m of msg.messages) {
                    let origine = `général - ${m.from}`;
                    if (m.kind === 'private') origine = `privé ${m.from} -> ${m.to}`;
                    if (m.kind === 'group') origine = `groupe ${m.group} - ${m.from}`;
                    console.log(`  [${m.date}] ${origine} : ${m.msg}`);
                }
                break;

            case ACTIONS.SERVER_HELLO:
                console.log(`[+] ${msg.msg}`);
                break;

            case ACTIONS.SERVER_MESSAGE:
                console.log(`[Message de ${msg.sender}] : ${msg.msg}`);
                break;

            case ACTIONS.SERVER_BROADCAST:
                console.log(`[GÉNÉRAL - ${msg.sender}] : ${msg.msg}`);
                break;

            case ACTIONS.SERVER_LIST_CLIENTS:
                console.log(`Utilisateurs en ligne (${msg.clients.length}) : ${msg.clients.join(', ')}`);
                break;

            case ACTIONS.SERVER_JOIN:
                console.log(`[+] ${msg.msg}`);
                break;

            case ACTIONS.SERVER_LEAVE:
                console.log(`[-] ${msg.msg}`);
                break;

            case ACTIONS.SERVER_ERROR:
                console.error(`[ERREUR] ${msg.msg}`);
                break;

            case ACTIONS.SERVER_QUIT:
                console.log(msg.msg);
                process.exit(0);
                break;
            
            case ACTIONS.SERVER_GROUPS_LIST:
                console.log(`Liste des groupes (${msg.groups.length}) : ${msg.groups.join(', ')} `);
                break;

            case ACTIONS.SERVER_GROUP_MEMBERS:
                console.log(`Membre de ${msg.group} (${msg.members.length}) : ${msg.members.join(', ')}`);
                break;

            case ACTIONS.SERVER_GROUP_MESSAGE:
                console.log(`GROUPE${msg.group} - ${msg.sender} : ${msg.msg}`);
                break;

            case ACTIONS.SERVER_GROUP_MSGS:
                console.log(`Historique des messages du groupe ${msg.group} :`);
                for (const m of msg.messages){
                    console.log(`[${m.sender}] : ${m.msg}`);
                }
                break;

            case ACTIONS.SERVER_INVITED:
                console.log(`[invitation] : ${msg.msg}`);
                break;

            case ACTIONS.SERVER_GROUP_STATES:
                console.log(`Événements du groupe ${msg.group} (${msg.states.length})`);
                for (const e of msg.states) {
                    let details = `[${e.type.toUpperCase()}] par ${e.user}`;
                    if (e.dest) details += ` -> cible : ${e.dest}`;
                    if (e.reason) details += ` (Raison : ${e.reason})`;
                    console.log(`  ${details}`);
                }
                break;
        }
    }
});

rl.on('line', (line) => {
    if (!line.trim()) return;
    if (etape !== 'pret') {
        console.log('Authentification en cours...');
        return;
    }
    try {
        const payload = parseCommand(line, username);
        sendJson(client, payload);
    } catch (err) {
        console.log(err.message);
    }
});

client.on('close', () => {
    if (client.canal) effacerCanal(client.canal);
    debug(`Server down`);
    process.exit(0);
});