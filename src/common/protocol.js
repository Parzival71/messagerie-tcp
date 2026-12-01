// src/common/protocol.js
const { proteger } = require('./crypto');

const ACTIONS = {
    // Actions envoyées par le Client
    CLIENT_HELLO: 'client-hello',
    CLIENT_SEND: 'client-send',
    CLIENT_BROADCAST: 'client-broadcast',
    CLIENT_LIST_CLIENTS: 'client-list-clients',
    CLIENT_QUIT: 'client-quit',
    // Action de Groupe
    CGROUPE: 'cgroupe',
    GROUPS: 'groups',
    JOIN: 'join',
    MEMBERS: 'members',
    LEAVE: 'leave',
    GBROADCAST: 'gbroadcast',
    MSGS: 'msgs',
    INVITE: 'invite',
    KICK: 'kick',
    BAN: 'ban',
    UNBAN: 'unban',
    STATES: 'states',
    // Comptes et historique (partie 3)
    REGISTER: 'register',
    AUTH: 'auth',
    HISTORY: 'history',
    // Canal protege (partie 3)
    CLIENT_KEY: 'client-key',
    SERVER_KEY: 'server-key',
    SECURE: 'secure',


    // Actions envoyées par le Serveur
    SERVER_HELLO: 'server-hello',
    SERVER_MESSAGE: 'server-message',
    SERVER_BROADCAST: 'server-broadcast',
    SERVER_LIST_CLIENTS: 'server-list-clients',
    SERVER_QUIT: 'server-quit',
    SERVER_JOIN: 'server-join',
    SERVER_LEAVE: 'server-leave',
    SERVER_ERROR: 'server-error',
    //action de groupe
    SERVER_GROUPS_LIST: 'server-groups-list',
    SERVER_GROUP_MEMBERS: 'server-group-members',
    SERVER_GROUP_MSGS: 'server-group-msgs',
    SERVER_GROUP_STATES: 'server-group-states',
    SERVER_GROUP_MESSAGE: 'server-group-message',
    SERVER_INVITED: 'server-invited',
    // comptes et historique (partie 3)
    AUTH_RESULT: 'auth-result',
    HISTORY_RESULT: 'history-result'
};

// Cadrage TCP : un objet JSON en UTF-8 sur une ligne, termine par LF (\n).
// Taille maximale d'un message, LF non compris.
const MAX_MESSAGE_BYTES = 64 * 1024;

// Envoie un objet du protocole. Une fois le canal etabli (socket.canal),
// l'objet part dans une enveloppe secure chiffree et authentifiee.
function sendJson(socket, obj) {
    if (!socket.writable) return;
    let aEnvoyer = obj;
    if (socket.canal) {
        try {
            aEnvoyer = proteger(socket.canal, obj);
        } catch (err) {
            // Numeros de sequence epuises : le canal ne peut plus servir
            socket.destroy();
            return;
        }
    }
    socket.write(JSON.stringify(aEnvoyer) + '\n');
}

// Reconstitue les messages d'une connexion a partir des morceaux recus.
// Le tampon reste en octets : un caractere UTF-8 coupe entre deux
// evenements data n'est decode qu'une fois la ligne complete.
// push(chunk) renvoie les lignes completes (texte) et leve une erreur
// si un message depasse MAX_MESSAGE_BYTES.
function createDecoder(maxBytes = MAX_MESSAGE_BYTES) {
    let pending = Buffer.alloc(0);
    return {
        push(chunk) {
            pending = Buffer.concat([pending, chunk]);
            const lignes = [];
            let fin;
            while ((fin = pending.indexOf(0x0a)) !== -1) {
                const ligne = pending.subarray(0, fin);
                pending = pending.subarray(fin + 1);
                if (ligne.length > maxBytes) {
                    throw new Error('MESSAGE_TOO_LARGE');
                }
                lignes.push(ligne.toString('utf8'));
            }
            if (pending.length > maxBytes) {
                throw new Error('MESSAGE_TOO_LARGE');
            }
            return lignes;
        }
    };
}

// Analyse une ligne : renvoie l'objet, ou null si ce n'est pas un objet JSON.
function parseMessage(ligne) {
    try {
        const msg = JSON.parse(ligne);
        if (msg !== null && typeof msg === 'object' && !Array.isArray(msg)) {
            return msg;
        }
    } catch (err) {
        // JSON invalide : traite comme un message non conforme
    }
    return null;
}

// On exporte l'objet pour qu'il soit utilisable ailleurs
module.exports = {
    ACTIONS, MAX_MESSAGE_BYTES, sendJson, createDecoder, parseMessage
};