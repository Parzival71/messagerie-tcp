// Fragment pédagogique : ne pas exposer sur Internet.
var net = require('net');
const debug = require('debug')('server');
const { ACTIONS, MAX_MESSAGE_BYTES, sendJson, createDecoder, parseMessage } = require('../common/protocol');
const { creerParticipant, messageCle, lireCle, deriverCles, creerCanal, effacerCanal, ouvrir } = require('../common/crypto');
const gestionnaireGroupe = require('./gestionnaireGroupe');
const auth = require('./auth');
const database = require('./database');

const HOST = process.env.HOST || '127.0.0.1';
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 8080;

// Etats d'une connexion (partie 3) :
// connected (TCP) -> secure (apres ECDH) -> authenticated (apres auth)
const ETATS = {
    CONNECTED: 'connected',
    SECURE: 'secure',
    AUTHENTICATED: 'authenticated'
};

// socket -> { state, name, userId } ; name et userId seulement une fois authentifie.
// Les cles du canal sont portees par socket.canal (utilisees par sendJson).
const sessions = new Map();

function estAuthentifie(session) {
    if (!session) return false;
    return session.state === ETATS.AUTHENTICATED;
}

// Noms des utilisateurs authentifies
function nomsConnectes() {
    const noms = [];
    for (const session of sessions.values()) {
        if (estAuthentifie(session)) noms.push(session.name);
    }
    return noms;
}

// Trouve la socket d'un utilisateur authentifie par son pseudo
function getSocketByPseudo(pseudo) {
    for (const [sock, session] of sessions.entries()) {
        if (estAuthentifie(session) && session.name === pseudo) return sock;
    }
    return null;
}

// Diffuse un message aux utilisateurs authentifies (sauf à une socket si précisé)
function broadcast(payload, saufSocket = null) {
    for (const [sock, session] of sessions.entries()) {
        if (sock !== saufSocket && estAuthentifie(session)) {
            sendJson(sock, payload);
        }
    }
}

// Historique persistant (TP 06) : une ligne par compte concerne
// (expediteur et destinataires connectes), sans doublon.
async function enregistrerHistorique(userIds, kind, contenu) {
    const body = JSON.stringify(contenu);
    for (const userId of new Set(userIds)) {
        await database.saveMessage(userId, kind, body);
    }
}

async function traiterRegister(socket, msg) {
    const res = await auth.register(msg.name, msg.password);
    sendJson(socket, { action: ACTIONS.AUTH_RESULT, ok: res.success === true, code: res.code });
}

async function traiterAuth(socket, session, msg) {
    const res = await auth.authenticate(msg.name, msg.password);
    if (!res.success) {
        sendJson(socket, { action: ACTIONS.AUTH_RESULT, ok: false, code: res.code });
        return;
    }
    // La connexion a pu se fermer pendant la verification
    if (sessions.get(socket) !== session) return;

    const pseudo = res.user.name;
    if (getSocketByPseudo(pseudo)) {
        sendJson(socket, { action: ACTIONS.AUTH_RESULT, ok: false, code: auth.CODES.ALREADY_CONNECTED });
        return;
    }

    session.state = ETATS.AUTHENTICATED;
    session.name = pseudo;
    session.userId = res.user.id;

    sendJson(socket, { action: ACTIONS.AUTH_RESULT, ok: true, code: res.code });
    sendJson(socket, {
        sender: pseudo,
        action: ACTIONS.SERVER_HELLO,
        msg: `Bienvenue ${pseudo}`
    });
    broadcast({
        sender: pseudo,
        action: ACTIONS.SERVER_JOIN,
        msg: `${pseudo} est connecté`
    }, socket);
}

async function traiterAction(socket, msg) {
    if (!sessions.has(socket)) {
        sessions.set(socket, { state: ETATS.CONNECTED });
    }
    const session = sessions.get(socket);

    // La presentation de la partie 1 est remplacee par auth
    if (msg.action === ACTIONS.CLIENT_HELLO) {
        sendJson(socket, {
            action: ACTIONS.SERVER_ERROR,
            msg: 'La présentation client-hello est remplacée par auth'
        });
        return;
    }

    // register et auth ne sont acceptes qu'apres l'etablissement du canal protege
    if (session.state === ETATS.CONNECTED) {
        sendJson(socket, { action: ACTIONS.SERVER_ERROR, msg: 'Canal protégé requis' });
        return;
    }

    // Avant authentification : seuls register et auth sont acceptes
    if (!estAuthentifie(session)) {
        if (msg.action === ACTIONS.REGISTER) return traiterRegister(socket, msg);
        if (msg.action === ACTIONS.AUTH) return traiterAuth(socket, session, msg);
        sendJson(socket, { action: ACTIONS.SERVER_ERROR, msg: 'Authentification requise' });
        return;
    }

    if (msg.action === ACTIONS.REGISTER || msg.action === ACTIONS.AUTH) {
        sendJson(socket, { action: ACTIONS.SERVER_ERROR, msg: 'Vous êtes déjà authentifié' });
        return;
    }

    // Identite incoherente : le nom annonce doit etre celui de la session
    // (champ name pour groups, sender pour les autres actions).
    const annonce = msg.action === ACTIONS.GROUPS ? msg.name : msg.sender;
    if (annonce !== session.name) {
        sendJson(socket, {
            action: ACTIONS.SERVER_ERROR,
            msg: "L'expéditeur ne correspond pas à l'utilisateur connecté"
        });
        return;
    }

    switch (msg.action) {
        case ACTIONS.CLIENT_SEND: {
            const destsocket = getSocketByPseudo(msg.dest);
            
            if (!destsocket) {
                sendJson(socket, {
                    action: ACTIONS.SERVER_ERROR,
                    msg: `L'utilisateur ${msg.dest} est introuvable ou n'est pas connecté`
                });
                break;
            }

            await enregistrerHistorique(
                [session.userId, sessions.get(destsocket).userId],
                'private',
                { from: session.name, to: msg.dest, msg: msg.msg }
            );
            sendJson(destsocket, {
                sender: session.name,
                msg: msg.msg,
                action: ACTIONS.SERVER_MESSAGE,
            });
            break;
        }
        
        case ACTIONS.CLIENT_BROADCAST: {
            // Expediteur et utilisateurs connectes qui recoivent la diffusion
            const userIds = [session.userId];
            for (const [sock, s] of sessions.entries()) {
                if (sock !== socket && estAuthentifie(s)) userIds.push(s.userId);
            }
            await enregistrerHistorique(
                userIds,
                'broadcast',
                { from: session.name, msg: msg.msg }
            );
            broadcast({
                sender: session.name,
                msg: msg.msg,
                action: ACTIONS.SERVER_BROADCAST
            }, socket);
            break;
        }

        case ACTIONS.HISTORY: {
            const lignes = await database.getHistory(session.userId);
            const messages = [];
            for (const ligne of lignes) {
                const contenu = JSON.parse(ligne.body);
                messages.push({
                    kind: ligne.kind,
                    from: contenu.from,
                    to: contenu.to,       // seulement pour un message prive
                    group: contenu.group, // seulement pour un message de groupe
                    msg: contenu.msg,
                    date: ligne.created_at
                });
            }
            sendJson(socket, { action: ACTIONS.HISTORY_RESULT, messages: messages });
            break;
        }
        
        case ACTIONS.CLIENT_LIST_CLIENTS: {
            sendJson(socket, {
                sender: session.name,
                clients: nomsConnectes(),
                action: ACTIONS.SERVER_LIST_CLIENTS
            });
            break;
        }

        case ACTIONS.CLIENT_QUIT: {
            sendJson(socket, {
                sender: session.name,
                msg: 'Vous êtes deconnecté !',
                action: ACTIONS.SERVER_QUIT
            });
            socket.end();
            break;
        }


        case ACTIONS.CGROUPE: {
            const groupName = msg.group ? msg.group.trim() : "";
            const createur = session.name;
            const res = gestionnaireGroupe.create(groupName, createur);

            if (res.error) {
                sendJson(socket, { 
                    action: ACTIONS.SERVER_ERROR, 
                    msg: res.error 
                });
            } else {
                sendJson(socket, {
                    action: ACTIONS.SERVER_HELLO, 
                    sender: res.sender, 
                    msg: res.msg 
                });
            }
            break;
        }

        case ACTIONS.GROUPS: {
            sendJson(socket, {
                groups: gestionnaireGroupe.list(),
                action: ACTIONS.SERVER_GROUPS_LIST
            });
            break;
        }
        
        case ACTIONS.JOIN: {
            const groupRequest = (msg.group || "").trim();
            const requester = session.name;
            const res = gestionnaireGroupe.join(groupRequest, requester);

            if (res.error) {
                sendJson(socket, { action: ACTIONS.SERVER_ERROR, msg: res.error });
            } else {
                sendJson(socket, { action: ACTIONS.SERVER_HELLO, msg: res.msg });
            }
            break;
        }
        
        case ACTIONS.MEMBERS: {
            const membersGroup = (msg.group || '').trim();
            const res = gestionnaireGroupe.getMembers(membersGroup);

            if (res.error) {
                sendJson(socket, { action: ACTIONS.SERVER_ERROR, msg: res.error });
            } else {
                sendJson(socket, {
                    group: res.group,
                    members: res.members,
                    action: ACTIONS.SERVER_GROUP_MEMBERS
                });
            }
            break;
        }
        
        case ACTIONS.LEAVE: {
            const groupLeave = (msg.group || '').trim();
            const quitter = session.name;
            const res = gestionnaireGroupe.leave(groupLeave, quitter);

            if (res.error) {
                sendJson(socket, { action: ACTIONS.SERVER_ERROR, msg: res.error });
            } else {
                sendJson(socket, { action: ACTIONS.SERVER_HELLO, msg: res.msg });
            }
            break;
        }

        case ACTIONS.GBROADCAST: {
            const sender = session.name;
            const res = gestionnaireGroupe.addMessage(msg.group, sender, msg.msg);
            if(res.error){
                sendJson(socket, {action: ACTIONS.SERVER_ERROR, msg: res.error});
            } else {
                // Membres connectes du groupe, sauf l'expediteur
                const destsockets = [];
                const userIds = [session.userId];
                for (const membre of res.members) {
                    const sock = getSocketByPseudo(membre);
                    if (membre !== sender && sock) {
                        destsockets.push(sock);
                        userIds.push(sessions.get(sock).userId);
                    }
                }
                await enregistrerHistorique(
                    userIds,
                    'group',
                    { from: sender, group: msg.group, msg: msg.msg }
                );
                for (const sock of destsockets) {
                    sendJson(sock, {action: ACTIONS.SERVER_GROUP_MESSAGE, group: msg.group, sender: sender, msg:msg.msg});
                }
            }
            break;
        }

        case ACTIONS.MSGS: {
            const sender = session.name;
            const res = gestionnaireGroupe.getMessages(msg.group, sender);
            if (res.error){
                sendJson(socket, {action: ACTIONS.SERVER_ERROR, msg: res.error});
            } else {
                sendJson(socket, {action:ACTIONS.SERVER_GROUP_MSGS, group: res.group, messages: res.messages});
            }
            break;
        }

        case ACTIONS.INVITE: {
            const sender = session.name;
            const res = gestionnaireGroupe.inviteUser(msg.group, sender, msg.dest);
            if (res.error){
                sendJson(socket, {action: ACTIONS.SERVER_ERROR, msg: res.error});
            } else {
                sendJson(socket, {action: ACTIONS.SERVER_HELLO, msg: `Invitation envoyée à ${msg.dest}`});
                const destsocket = getSocketByPseudo(res.dest);
                if (destsocket){
                    sendJson(destsocket, {action: ACTIONS.SERVER_INVITED, msg: `${sender} vous invite à rejoindre le groupe ${res.group}`});
                }
            }
            break;
        }

        case ACTIONS.KICK: {
            const sender = session.name;
            const res = gestionnaireGroupe.kickUser(msg.group, sender, msg.dest, msg.reason);
            if(res.error){
                sendJson(socket, {action: ACTIONS.SERVER_ERROR, msg: res.error});
            } else {
                sendJson(socket, {action: ACTIONS.SERVER_HELLO, msg: `${res.dest} a été exclu`});
                const destsocket = getSocketByPseudo(res.dest);
                if (destsocket){
                    sendJson(destsocket, { action: ACTIONS.SERVER_HELLO, msg:`Vous avez été exclu de ${res.group} par ${sender}. Raison : ${res.reason}`});
                }
            }
            break;
        }

        case ACTIONS.BAN: {
            const sender = session.name;
            const res = gestionnaireGroupe.banUser(msg.group, sender, msg.dest, msg.reason);
            if(res.error){
                sendJson(socket, {action: ACTIONS.SERVER_ERROR, msg: res.error});
            } else {
                sendJson(socket, {action: ACTIONS.SERVER_HELLO, msg: `${res.dest} a été banni`});
                const destsocket = getSocketByPseudo(res.dest);
                if (destsocket){
                    sendJson(destsocket, { action: ACTIONS.SERVER_HELLO, msg:`Vous avez été banni de ${res.group} par ${sender}. Raison : ${res.reason}`});
                }
            }
            break;
        }

        case ACTIONS.UNBAN: {
            const sender = session.name;
            const res = gestionnaireGroupe.unbanUser(msg.group, sender, msg.dest);
            if(res.error){
                sendJson(socket, {action: ACTIONS.SERVER_ERROR, msg: res.error});
            } else {
                sendJson(socket, {action: ACTIONS.SERVER_HELLO, msg: `${res.dest} n'est plus banni`});
                const destsocket = getSocketByPseudo(res.dest);
                if (destsocket){
                    sendJson(destsocket, { action: ACTIONS.SERVER_HELLO, msg:`Vous n'êtes plus sur la liste des bannis de ${res.group}`});
                }
            }
            break;
        }

        case ACTIONS.STATES: {
            const sender = session.name;
            const res = gestionnaireGroupe.getStates(msg.group, sender);
            if (res.error) {
                sendJson(socket, { action: ACTIONS.SERVER_ERROR, msg: res.error });
            } else {
                sendJson(socket, {
                    action: ACTIONS.SERVER_GROUP_STATES,
                    group: res.group,
                    states: res.states
                });
            }
            break;
        }

        default: {
            sendJson(socket, {
                action: ACTIONS.SERVER_ERROR,
                msg: `Action inconnue : ${msg.action}`
            });
            break;
        }
    }
}


// Negociation ECDH : le premier message doit etre un client-key valide.
// Renvoie true si le canal est etabli.
function negocier(socket, session, msg) {
    const cle = lireCle(msg, ACTIONS.CLIENT_KEY, 'clientNonce');
    if (!cle) return false;

    const participant = creerParticipant();
    let cles;
    try {
        cles = deriverCles(participant.ecdh, cle.publicKey, cle.nonce, participant.nonce);
    } catch (err) {
        return false; // point invalide sur la courbe
    }
    // server-key part en clair, avant l'activation du canal
    sendJson(socket, messageCle(ACTIONS.SERVER_KEY, 'serverNonce', participant));
    socket.canal = creerCanal(cles);
    session.state = ETATS.SECURE;
    return true;
}

// Traitement d'une connexion : cadrage, negociation, ouverture des enveloppes,
// puis file d'attente des requetes. Exporte pour les tests.
function gererConnexion(socket) {
    debug(`CONNECTED from ${socket.remoteAddress}:${socket.remotePort}`);
    const session = { state: ETATS.CONNECTED };
    sessions.set(socket, session);

    const decoder = createDecoder();
    let rejete = false;
    // Les requetes d'une connexion sont traitees une par une, dans l'ordre
    // d'arrivee, meme quand le traitement attend la base ou bcrypt.
    let file = Promise.resolve();

    // Entree rejetee : erreur generique (sans l'etape en echec) puis fermeture.
    function refuser(msg) {
        rejete = true;
        sendJson(socket, { action: ACTIONS.SERVER_ERROR, msg });
        socket.end();
    }

    socket.on('data', function (data) {
        if (rejete) return;

        let lignes;
        try {
            lignes = decoder.push(data);
        } catch (err) {
            // Message trop grand : le cadrage n'est plus fiable, on ferme.
            debug(`Message trop volumineux de ${socket.remoteAddress}:${socket.remotePort}`);
            refuser(`Message trop volumineux (maximum ${MAX_MESSAGE_BYTES} octets)`);
            return;
        }

        for (const ligne of lignes) {
            if (rejete) return;
            if (!ligne.trim()) continue;

            const recu = parseMessage(ligne);

            // 1. Negociation, en clair
            if (!socket.canal) {
                if (!negocier(socket, session, recu)) {
                    debug(`Negociation refusee de ${socket.remoteAddress}:${socket.remotePort}`);
                    refuser('Message refusé');
                }
                continue;
            }

            // 2. Canal etabli : seules les enveloppes secure valides sont acceptees
            const texte = ouvrir(socket.canal, recu);
            if (texte === null) {
                debug(`Enveloppe refusee de ${socket.remoteAddress}:${socket.remotePort}`);
                refuser('Message refusé');
                return;
            }

            const msg = parseMessage(texte);
            if (!msg) {
                sendJson(socket, { action: ACTIONS.SERVER_ERROR, msg: 'Message JSON invalide' });
                continue;
            }

            // Seule l'action est journalisee : jamais le contenu (mot de passe)
            debug(`DATA received from ${socket.remoteAddress}(${socket.remotePort}) : action ${msg.action}`);
            // On accroche la requete a la fin de la file : elle ne demarre que
            // quand la precedente est terminee. Sans cela, une commande envoyee
            // juste apres auth serait traitee pendant que bcrypt verifie encore
            // le mot de passe, donc refusee avec « Authentification requise ».
            file = file
                .then(() => traiterAction(socket, msg))
                .catch((err) => {
                    debug(`Erreur interne : ${err.message}`);
                    sendJson(socket, { action: ACTIONS.SERVER_ERROR, msg: 'Erreur interne du serveur' });
                });
        }
    });

    socket.on('close', () => {
        fermerSession(socket);
        debug(`connexion close from ${socket.remoteAddress} : ${socket.remotePort}`);
    });

    socket.on('error', (err) => {
        debug(`Error socket from ${socket.remoteAddress} : ${socket.remotePort} : ${err.message}`);
        fermerSession(socket);
    });
}

var server = net.createServer(gererConnexion);

// Efface l'etat de session (close et error) ; sans effet si deja fait.
function fermerSession(socket) {
    if (socket.canal) {
        effacerCanal(socket.canal);
        socket.canal = null;
    }
    const session = sessions.get(socket);
    if (!session) return;
    sessions.delete(socket);
    if (estAuthentifie(session)) {
        gestionnaireGroupe.removeUser(session.name);
        broadcast({
            sender: session.name,
            msg: `${session.name} est deconnecté`,
            action: ACTIONS.SERVER_LEAVE,
        });
    }
}

// N'ecoute que si le fichier est lance directement (pas lors d'un require dans les tests)
if (require.main === module) {
    database.open()
        .then(() => database.initDatabase())
        .then(() => {
            server.listen(PORT, HOST, () => {
                debug(`Server listening on ${HOST} : ${PORT}`);
            });
        })
        .catch((err) => {
            console.error(`Impossible d'ouvrir la base : ${err.message}`);
            process.exit(1);
        });
}

module.exports = {
    ETATS,
    sessions,
    getSocketByPseudo,
    broadcast,
    traiterAction,
    gererConnexion,
    fermerSession
};
