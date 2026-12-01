const { ACTIONS } = require('../common/protocol');

function parseCommand(line, username) {
    if (line.startsWith('s;')) {
        const cmd_mp = line.split(';');

        if (cmd_mp.length >= 3 && cmd_mp[1].trim() && cmd_mp.slice(2).join(';').trim()) {
            const dest = cmd_mp[1];
            const msg = cmd_mp.slice(2).join(';');
            return {
                sender: username,
                dest: dest,
                msg: msg,
                action: ACTIONS.CLIENT_SEND
            };
        } else {
            throw new Error('format invalide, veillez ecrire: s;destinataire;message');
        }
    }

    if (line.startsWith('b;')) {
        const msg = line.slice(2).trim();
        if (msg) {
            return {
                sender: username,
                msg: msg,
                action: ACTIONS.CLIENT_BROADCAST
            };
        } else {
            throw new Error('Veillez envoyer un message valide');
        }
    }

    if (line.trim() === 'ls;') {
        return {
            sender: username,
            action: ACTIONS.CLIENT_LIST_CLIENTS
        };
    }

    // Historique personnel persistant (partie 3)
    if (line.trim() === 'history;') {
        return {
            sender: username,
            action: ACTIONS.HISTORY
        };
    }

    if (line.trim() === 'q;') {
        return {
            sender: username,
            action: ACTIONS.CLIENT_QUIT
        };
    }

    if (line.startsWith('cg;')) {
        const grp = line.slice(3).trim();
        if (grp) {
            return {
                sender: username,
                group: grp,
                action: ACTIONS.CGROUPE
            };
        } else {
            throw new Error('Veillez renseigner un nom de groupe');
        }
    }

    if (line.trim() === 'groups;') {
        return {
            name: username,
            action: ACTIONS.GROUPS
        };
    }

    if (line.trim().startsWith('j;')) {
        const grp = line.trim().slice(2).trim();
        if (!grp) throw new Error('Format invalide, veillez ecrire : j;groupe');
        return {
            sender: username,
            group: grp,
            action: ACTIONS.JOIN
        };
    }

    if (line.startsWith('members;')) {
        const grp = line.slice(8).trim();
        if (!grp) throw new Error('Format invalide, veillez ecrire : members;groupe');
        return {
            sender: username,
            group: grp,
            action: ACTIONS.MEMBERS
        };
    }

    if (line.startsWith('leave;')) {
        const grp = line.slice(6).trim();
        if (!grp) throw new Error('Format invalide, veillez ecrire : leave;groupe');
        return {
            sender: username,
            group: grp,
            action: ACTIONS.LEAVE
        };
    }

    if (line.startsWith('bg;')) {
        const parts = line.split(';');
        if (parts.length >= 3 && parts[1].trim() && parts.slice(2).join(';').trim()) {
            const grp = parts[1];
            const message = parts.slice(2).join(';');
            return {
                sender: username,
                group: grp,
                msg: message,
                action: ACTIONS.GBROADCAST
            };
        } else {
            throw new Error('format invalide, veuillez écrire : bg;groupe;message');
        }
    }

    if (line.startsWith('messages;')){
        const grp = line.slice(9).trim();
        if (!grp) throw new Error('Format invalide, veillez ecrire : messages;groupe');
        return {
            sender: username,
            group: grp,
            action: ACTIONS.MSGS
        }
    }

    if(line.startsWith('invite;')){
        const parts = line.split(';');
        if(parts.length>=3 && parts[1].trim() && parts[2].trim()){
            const grp = parts[1];
            const dest = parts[2];
            return {
                sender: username,
                group: grp,
                dest: dest.trim(),
                action: ACTIONS.INVITE
            }
        } else {
            throw new Error('Format invalide, veillez ecrire : invite;groupe;destinataire');
        }
    }

    if (line.startsWith('kick;')){
        const parts = line.split(';');
        if(parts.length>=4 && parts[1].trim() && parts[2].trim() && parts.slice(3).join(';').trim()){
            return {
                sender: username,
                group: parts[1],
                dest: parts[2].trim(),
                reason: parts.slice(3).join(';'),
                action: ACTIONS.KICK
            }
        } else {
            throw new Error('Format invalide, veillez ecrire : kick;groupe;destinataire;raison');
        }
    }

    if (line.startsWith('ban;')){
        const parts = line.split(';');
        if(parts.length>=4 && parts[1].trim() && parts[2].trim() && parts.slice(3).join(';').trim()){
            return {
                sender: username,
                group: parts[1],
                dest: parts[2].trim(),
                reason: parts.slice(3).join(';'),
                action: ACTIONS.BAN
            }
        } else {
            throw new Error('Format invalide, veillez ecrire : ban;groupe;destinataire;raison');
        }
    }

    if (line.startsWith('unban;')){
        const parts = line.split(';');
        if(parts.length>=3 && parts[1].trim() && parts[2].trim()){
            return {
                sender: username,
                group: parts[1],
                dest: parts[2].trim(),
                action: ACTIONS.UNBAN
            }
        } else {
            throw new Error('Format invalide, veillez ecrire : unban;groupe;destinataire');
        }
    }

    if(line.startsWith('states;')){
        const grp = line.slice(7).trim();
        if (!grp) throw new Error('Format invalide, veillez ecrire : states;groupe');
        return { sender: username, group: grp, action: ACTIONS.STATES };
    }

    throw new Error(`Commande inconnue : ${line}`);
}

module.exports = {
    parseCommand
};
