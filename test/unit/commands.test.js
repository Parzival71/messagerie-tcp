const assert = require('node:assert/strict');
const { parseCommand } = require('../../src/client/gestionnairecommandes');

describe('parseCommand', function () {
    it('construit la requete client-send pour s;david;hello world', function () {
        const attendu = {
            sender: 'alice',
            dest: 'david',
            msg: 'hello world',
            action: 'client-send'
        };

        assert.deepEqual(parseCommand('s;david;hello world', 'alice'), attendu);
    });

    describe('commandes de base (s, b, ls, q)', function () {
        const cas = [
            {
                saisie: 's;david;hello world',
                sender: 'alice',
                attendu: { sender: 'alice', dest: 'david', msg: 'hello world', action: 'client-send' }
            },
            {
                saisie: 's;vincent;salut ca va ?',
                sender: 'bob',
                attendu: { sender: 'bob', dest: 'vincent', msg: 'salut ca va ?', action: 'client-send' }
            },
            {
                saisie: 's;carol;un;message;avec;points-virgules',
                sender: 'zoe',
                attendu: { sender: 'zoe', dest: 'carol', msg: 'un;message;avec;points-virgules', action: 'client-send' }
            },
            {
                saisie: 'b;hello world',
                sender: 'alice',
                attendu: { sender: 'alice', msg: 'hello world', action: 'client-broadcast' }
            },
            {
                saisie: 'b;bonjour a tous',
                sender: 'bob',
                attendu: { sender: 'bob', msg: 'bonjour a tous', action: 'client-broadcast' }
            },
            {
                saisie: 'ls;',
                sender: 'alice',
                attendu: { sender: 'alice', action: 'client-list-clients' }
            },
            {
                saisie: 'ls;',
                sender: 'bob',
                attendu: { sender: 'bob', action: 'client-list-clients' }
            },
            {
                saisie: 'q;',
                sender: 'alice',
                attendu: { sender: 'alice', action: 'client-quit' }
            },
            {
                saisie: 'q;',
                sender: 'bob',
                attendu: { sender: 'bob', action: 'client-quit' }
            },
            {
                saisie: 'history;',
                sender: 'alice',
                attendu: { sender: 'alice', action: 'history' }
            },
            {
                saisie: 'history;',
                sender: 'bob',
                attendu: { sender: 'bob', action: 'history' }
            }
        ];

        for (const { saisie, sender, attendu } of cas) {
            it(`${saisie} envoye par ${sender}`, function () {
                assert.deepEqual(parseCommand(saisie, sender), attendu);
            });
        }
    });

    describe('commandes de groupe', function () {
        const cas = [
            {
                saisie: 'cg;wob',
                sender: 'alice',
                attendu: { sender: 'alice', group: 'wob', action: 'cgroupe' }
            },
            {
                saisie: 'cg;devs',
                sender: 'bob',
                attendu: { sender: 'bob', group: 'devs', action: 'cgroupe' }
            },
            {
                saisie: 'j;wob',
                sender: 'alice',
                attendu: { sender: 'alice', group: 'wob', action: 'join' }
            },
            {
                saisie: 'j;devs',
                sender: 'bob',
                attendu: { sender: 'bob', group: 'devs', action: 'join' }
            },
            {
                saisie: 'bg;wob;hello world',
                sender: 'alice',
                attendu: { sender: 'alice', group: 'wob', msg: 'hello world', action: 'gbroadcast' }
            },
            {
                saisie: 'bg;devs;reunion a 14h;salle B',
                sender: 'bob',
                attendu: { sender: 'bob', group: 'devs', msg: 'reunion a 14h;salle B', action: 'gbroadcast' }
            },
            {
                saisie: 'members;wob',
                sender: 'alice',
                attendu: { sender: 'alice', group: 'wob', action: 'members' }
            },
            {
                saisie: 'members;devs',
                sender: 'bob',
                attendu: { sender: 'bob', group: 'devs', action: 'members' }
            },
            {
                saisie: 'messages;wob',
                sender: 'alice',
                attendu: { sender: 'alice', group: 'wob', action: 'msgs' }
            },
            {
                saisie: 'messages;devs',
                sender: 'bob',
                attendu: { sender: 'bob', group: 'devs', action: 'msgs' }
            },
            {
                saisie: 'groups;',
                sender: 'alice',
                attendu: { name: 'alice', action: 'groups' }
            },
            {
                saisie: 'groups;',
                sender: 'bob',
                attendu: { name: 'bob', action: 'groups' }
            },
            {
                saisie: 'leave;wob',
                sender: 'alice',
                attendu: { sender: 'alice', group: 'wob', action: 'leave' }
            },
            {
                saisie: 'leave;devs',
                sender: 'bob',
                attendu: { sender: 'bob', group: 'devs', action: 'leave' }
            },
            {
                saisie: 'invite;wob;david',
                sender: 'alice',
                attendu: { sender: 'alice', group: 'wob', dest: 'david', action: 'invite' }
            },
            {
                saisie: 'invite;devs;carol',
                sender: 'bob',
                attendu: { sender: 'bob', group: 'devs', dest: 'carol', action: 'invite' }
            },
            {
                saisie: 'kick;wob;david;raison',
                sender: 'alice',
                attendu: { sender: 'alice', group: 'wob', dest: 'david', reason: 'raison', action: 'kick' }
            },
            {
                saisie: 'kick;devs;carol;spam repete',
                sender: 'bob',
                attendu: { sender: 'bob', group: 'devs', dest: 'carol', reason: 'spam repete', action: 'kick' }
            },
            {
                saisie: 'ban;wob;david;raison',
                sender: 'alice',
                attendu: { sender: 'alice', group: 'wob', dest: 'david', reason: 'raison', action: 'ban' }
            },
            {
                saisie: 'ban;devs;carol;insultes',
                sender: 'bob',
                attendu: { sender: 'bob', group: 'devs', dest: 'carol', reason: 'insultes', action: 'ban' }
            },
            {
                saisie: 'unban;wob;david',
                sender: 'alice',
                attendu: { sender: 'alice', group: 'wob', dest: 'david', action: 'unban' }
            },
            {
                saisie: 'unban;devs;carol',
                sender: 'bob',
                attendu: { sender: 'bob', group: 'devs', dest: 'carol', action: 'unban' }
            },
            {
                saisie: 'states;wob',
                sender: 'alice',
                attendu: { sender: 'alice', group: 'wob', action: 'states' }
            },
            {
                saisie: 'states;devs',
                sender: 'bob',
                attendu: { sender: 'bob', group: 'devs', action: 'states' }
            }
        ];

        for (const { saisie, sender, attendu } of cas) {
            it(`${saisie} envoye par ${sender}`, function () {
                assert.deepEqual(parseCommand(saisie, sender), attendu);
            });
        }
    });

    describe('saisies invalides', function () {
        const saisies = [
            's;;hello world',
            's;david',
            's;david;',
            'b;',
            'b;   ',
            'cg;',
            'j;',
            'bg;wob',
            'bg;;hello world',
            'bg;wob;',
            'members;',
            'messages;',
            'leave;',
            'invite;wob',
            'invite;;david',
            'invite;wob;',
            'kick;wob;david',
            'kick;;david;raison',
            'kick;wob;;raison',
            'kick;wob;david;',
            'ban;wob;david',
            'ban;wob;;raison',
            'ban;wob;david;',
            'unban;wob',
            'unban;wob;',
            'states;',
            'inconnue;wob',
            'hello'
        ];

        for (const saisie of saisies) {
            it(`${saisie} leve une erreur`, function () {
                assert.throws(() => parseCommand(saisie, 'alice'), Error);
            });
        }
    });
});
