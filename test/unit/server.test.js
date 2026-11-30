const assert = require('node:assert/strict');
const sinon = require('sinon');
const gestionnaireGroupe = require('../../src/server/gestionnaireGroupe');
const { clients, getSocketByPseudo, broadcast, traiterAction } = require('../../src/server/server');

// La socket est la dependance reseau : on la remplace par des fakes Sinon.
function fauxSocket() {
    return { writable: true, write: sinon.fake(), end: sinon.fake() };
}

// Messages JSON ecrits sur une fausse socket, dans l'ordre d'envoi.
function envoyes(socket) {
    return socket.write.getCalls().map((appel) => JSON.parse(appel.args[0]));
}

// Cree une fausse socket deja presentee au serveur sous ce pseudo.
function connecter(pseudo) {
    const socket = fauxSocket();
    clients.set(socket, pseudo);
    return socket;
}

describe('server', function () {
    beforeEach(function () {
        clients.clear();
        gestionnaireGroupe.groupes.clear();
    });

    afterEach(function () {
        sinon.restore();
    });

    describe('getSocketByPseudo', function () {
        it('renvoie la socket du pseudo connecte', function () {
            const alice = connecter('alice');
            const bob = connecter('bob');

            assert.equal(getSocketByPseudo('alice'), alice);
            assert.equal(getSocketByPseudo('bob'), bob);
        });

        it('renvoie null pour un pseudo absent', function () {
            connecter('alice');

            assert.equal(getSocketByPseudo('david'), null);
        });
    });

    describe('broadcast', function () {
        it('envoie le message a toutes les sockets sauf celle exclue', function () {
            const alice = connecter('alice');
            const bob = connecter('bob');
            const carol = connecter('carol');
            const payload = { action: 'server-broadcast', sender: 'alice', msg: 'salut' };

            broadcast(payload, alice);

            assert.equal(alice.write.callCount, 0);
            assert.deepEqual(envoyes(bob), [payload]);
            assert.deepEqual(envoyes(carol), [payload]);
        });

        it('envoie a tout le monde sans exclusion', function () {
            const alice = connecter('alice');
            const bob = connecter('bob');

            broadcast({ action: 'server-leave', sender: 'zoe', msg: 'zoe est deconnecté' });

            assert.equal(alice.write.callCount, 1);
            assert.equal(bob.write.callCount, 1);
        });

        it('n ecrit pas sur une socket fermee', function () {
            const alice = connecter('alice');
            alice.writable = false;

            broadcast({ action: 'server-broadcast', sender: 'bob', msg: 'hello' });

            assert.equal(alice.write.callCount, 0);
        });
    });

    describe('traiterAction : presentation', function () {
        it('enregistre le client, lui souhaite la bienvenue et previent les autres', function () {
            const bob = connecter('bob');
            const socket = fauxSocket();

            traiterAction(socket, { action: 'client-hello', sender: 'alice' });

            assert.equal(clients.get(socket), 'alice');
            assert.deepEqual(envoyes(socket), [
                { sender: 'alice', action: 'server-hello', msg: 'Bienvenue alice' }
            ]);
            assert.deepEqual(envoyes(bob), [
                { sender: 'alice', action: 'server-join', msg: 'alice est connecté' }
            ]);
        });

        it('refuse un pseudo vide et ferme la connexion', function () {
            const socket = fauxSocket();

            traiterAction(socket, { action: 'client-hello', sender: '   ' });

            assert.equal(clients.has(socket), false);
            assert.deepEqual(envoyes(socket), [
                { action: 'server-error', msg: 'Veuillez renseigner un nom d"utilisateur' }
            ]);
            assert.equal(socket.end.callCount, 1);
        });

        it('refuse un pseudo deja connecte et ferme la connexion', function () {
            connecter('alice');
            const socket = fauxSocket();

            traiterAction(socket, { action: 'client-hello', sender: 'alice' });

            assert.equal(clients.has(socket), false);
            assert.deepEqual(envoyes(socket), [
                { action: 'server-error', msg: 'Cet utilisateur est deja connecté' }
            ]);
            assert.equal(socket.end.callCount, 1);
        });

        it('refuse toute commande avant la presentation et ferme la connexion', function () {
            const socket = fauxSocket();

            traiterAction(socket, { action: 'client-send', sender: 'alice', dest: 'bob', msg: 'hello' });

            assert.deepEqual(envoyes(socket), [
                { action: 'server-error', msg: 'Veillez vous presenter !' }
            ]);
            assert.equal(socket.end.callCount, 1);
        });
    });

    describe('traiterAction : messagerie', function () {
        it('client-send transmet le message au seul destinataire', function () {
            const alice = connecter('alice');
            const david = connecter('david');
            const bob = connecter('bob');

            traiterAction(alice, { action: 'client-send', sender: 'alice', dest: 'david', msg: 'hello world' });

            assert.deepEqual(envoyes(david), [
                { sender: 'alice', msg: 'hello world', action: 'server-message' }
            ]);
            assert.equal(alice.write.callCount, 0);
            assert.equal(bob.write.callCount, 0);
        });

        it('client-send signale un destinataire absent', function () {
            const alice = connecter('alice');

            traiterAction(alice, { action: 'client-send', sender: 'alice', dest: 'vincent', msg: 'hello' });

            assert.deepEqual(envoyes(alice), [
                { action: 'server-error', msg: "L'utilisateur vincent est introuvable ou n'est pas connecté" }
            ]);
        });

        it('ignore un sender usurpe et utilise le pseudo de la socket', function () {
            const alice = connecter('alice');
            const david = connecter('david');
            const bob = connecter('bob');

            traiterAction(alice, { action: 'client-send', sender: 'bob', dest: 'david', msg: 'je suis bob' });
            traiterAction(alice, { action: 'client-broadcast', sender: 'bob', msg: 'je suis bob' });

            assert.deepEqual(envoyes(david), [
                { sender: 'alice', msg: 'je suis bob', action: 'server-message' },
                { sender: 'alice', msg: 'je suis bob', action: 'server-broadcast' }
            ]);
            assert.deepEqual(envoyes(bob), [
                { sender: 'alice', msg: 'je suis bob', action: 'server-broadcast' }
            ]);
        });

        it('client-broadcast diffuse a tous sauf l expediteur', function () {
            const alice = connecter('alice');
            const bob = connecter('bob');
            const david = connecter('david');

            traiterAction(bob, { action: 'client-broadcast', sender: 'bob', msg: 'bonjour a tous' });

            const attendu = [{ sender: 'bob', msg: 'bonjour a tous', action: 'server-broadcast' }];
            assert.deepEqual(envoyes(alice), attendu);
            assert.deepEqual(envoyes(david), attendu);
            assert.equal(bob.write.callCount, 0);
        });

        it('client-list-clients renvoie la liste sans deconnecter', function () {
            const alice = connecter('alice');
            connecter('bob');

            traiterAction(alice, { action: 'client-list-clients', sender: 'alice' });

            assert.deepEqual(envoyes(alice), [
                { sender: 'alice', clients: ['alice', 'bob'], action: 'server-list-clients' }
            ]);
            assert.equal(alice.end.callCount, 0);
        });

        it('client-quit confirme et ferme uniquement la fausse socket', function () {
            const alice = connecter('alice');

            traiterAction(alice, { action: 'client-quit', sender: 'alice' });

            assert.deepEqual(envoyes(alice), [
                { sender: 'alice', msg: 'Vous êtes deconnecté !', action: 'server-quit' }
            ]);
            assert.equal(alice.end.callCount, 1);
        });

        it('ignore une action inconnue', function () {
            const alice = connecter('alice');

            traiterAction(alice, { action: 'inconnue', sender: 'alice' });

            assert.equal(alice.write.callCount, 0);
            assert.equal(alice.end.callCount, 0);
        });
    });

    describe('traiterAction : groupes (gestionnaireGroupe remplace par des fakes)', function () {
        it('cgroupe appelle create avec le nom nettoye et le createur', function () {
            const create = sinon.fake.returns({ success: true, sender: 'alice', msg: 'Le groupe wob a été crée avec succès' });
            sinon.replace(gestionnaireGroupe, 'create', create);
            const alice = connecter('alice');

            traiterAction(alice, { action: 'cgroupe', sender: 'alice', group: ' wob ' });

            assert.equal(create.callCount, 1);
            assert.deepEqual(create.firstCall.args, ['wob', 'alice']);
            assert.deepEqual(envoyes(alice), [
                { action: 'server-hello', sender: 'alice', msg: 'Le groupe wob a été crée avec succès' }
            ]);
        });

        it('groups renvoie la liste fournie par list', function () {
            sinon.replace(gestionnaireGroupe, 'list', sinon.fake.returns(['wob', 'devs']));
            const alice = connecter('alice');

            traiterAction(alice, { action: 'groups', name: 'alice' });

            assert.deepEqual(envoyes(alice), [{ groups: ['wob', 'devs'], action: 'server-groups-list' }]);
        });

        it('join relaie le refus renvoye par le gestionnaire', function () {
            const join = sinon.fake.returns({ error: 'Vous êtes banni de ce groupe' });
            sinon.replace(gestionnaireGroupe, 'join', join);
            const david = connecter('david');

            traiterAction(david, { action: 'join', sender: 'david', group: 'wob' });

            assert.deepEqual(join.firstCall.args, ['wob', 'david']);
            assert.deepEqual(envoyes(david), [{ action: 'server-error', msg: 'Vous êtes banni de ce groupe' }]);
        });

        it('join confirme l adhesion', function () {
            sinon.replace(gestionnaireGroupe, 'join', sinon.fake.returns({ success: true, msg: 'Vous avez rejoint devs' }));
            const bob = connecter('bob');

            traiterAction(bob, { action: 'join', sender: 'bob', group: 'devs' });

            assert.deepEqual(envoyes(bob), [{ action: 'server-hello', msg: 'Vous avez rejoint devs' }]);
        });

        it('members renvoie les membres du groupe', function () {
            const getMembers = sinon.fake.returns({ success: true, group: 'wob', members: ['alice', 'david'] });
            sinon.replace(gestionnaireGroupe, 'getMembers', getMembers);
            const alice = connecter('alice');

            traiterAction(alice, { action: 'members', sender: 'alice', group: 'wob' });

            assert.deepEqual(getMembers.firstCall.args, ['wob']);
            assert.deepEqual(envoyes(alice), [
                { group: 'wob', members: ['alice', 'david'], action: 'server-group-members' }
            ]);
        });

        it('leave appelle leave avec le groupe et le membre', function () {
            const leave = sinon.fake.returns({ success: true, msg: 'Vous avez quitté wob' });
            sinon.replace(gestionnaireGroupe, 'leave', leave);
            const david = connecter('david');

            traiterAction(david, { action: 'leave', sender: 'david', group: 'wob' });

            assert.deepEqual(leave.firstCall.args, ['wob', 'david']);
            assert.deepEqual(envoyes(david), [{ action: 'server-hello', msg: 'Vous avez quitté wob' }]);
        });

        it('gbroadcast notifie chaque autre membre connecte, une seule fois', function () {
            const addMessage = sinon.fake.returns({ success: true, members: ['alice', 'david', 'carol', 'absent'] });
            sinon.replace(gestionnaireGroupe, 'addMessage', addMessage);
            const alice = connecter('alice');
            const david = connecter('david');
            const carol = connecter('carol');
            const horsGroupe = connecter('bob');

            traiterAction(alice, { action: 'gbroadcast', sender: 'alice', group: 'wob', msg: 'hello world' });

            assert.deepEqual(addMessage.firstCall.args, ['wob', 'alice', 'hello world']);
            const attendu = [{ action: 'server-group-message', group: 'wob', sender: 'alice', msg: 'hello world' }];
            assert.deepEqual(envoyes(david), attendu);
            assert.deepEqual(envoyes(carol), attendu);
            assert.equal(alice.write.callCount, 0);
            assert.equal(horsGroupe.write.callCount, 0);
        });

        it('gbroadcast relaie un refus sans notifier personne', function () {
            sinon.replace(gestionnaireGroupe, 'addMessage', sinon.fake.returns({ error: 'Vous devez être membre pour écrire dans ce groupe' }));
            const carol = connecter('carol');
            const alice = connecter('alice');

            traiterAction(carol, { action: 'gbroadcast', sender: 'carol', group: 'wob', msg: 'hello' });

            assert.deepEqual(envoyes(carol), [
                { action: 'server-error', msg: 'Vous devez être membre pour écrire dans ce groupe' }
            ]);
            assert.equal(alice.write.callCount, 0);
        });

        it('msgs renvoie l historique du groupe', function () {
            const messages = [{ sender: 'alice', msg: 'bienvenue', date: '2026-01-01T00:00:00.000Z' }];
            const getMessages = sinon.fake.returns({ success: true, group: 'wob', messages });
            sinon.replace(gestionnaireGroupe, 'getMessages', getMessages);
            const alice = connecter('alice');

            traiterAction(alice, { action: 'msgs', sender: 'alice', group: 'wob' });

            assert.deepEqual(getMessages.firstCall.args, ['wob', 'alice']);
            assert.deepEqual(envoyes(alice), [{ action: 'server-group-msgs', group: 'wob', messages }]);
        });

        it('invite confirme a l expediteur et notifie l invite', function () {
            const inviteUser = sinon.fake.returns({ success: true, group: 'wob', dest: 'david' });
            sinon.replace(gestionnaireGroupe, 'inviteUser', inviteUser);
            const alice = connecter('alice');
            const david = connecter('david');

            traiterAction(alice, { action: 'invite', sender: 'alice', group: 'wob', dest: 'david' });

            assert.deepEqual(inviteUser.firstCall.args, ['wob', 'alice', 'david']);
            assert.deepEqual(envoyes(alice), [{ action: 'server-hello', msg: 'Invitation envoyée à david' }]);
            assert.deepEqual(envoyes(david), [
                { action: 'server-invited', msg: 'alice vous invite à rejoindre le groupe wob' }
            ]);
        });

        it('invite d un utilisateur deconnecte ne notifie personne d autre', function () {
            sinon.replace(gestionnaireGroupe, 'inviteUser', sinon.fake.returns({ success: true, group: 'wob', dest: 'zoe' }));
            const alice = connecter('alice');
            const bob = connecter('bob');

            traiterAction(alice, { action: 'invite', sender: 'alice', group: 'wob', dest: 'zoe' });

            assert.deepEqual(envoyes(alice), [{ action: 'server-hello', msg: 'Invitation envoyée à zoe' }]);
            assert.equal(bob.write.callCount, 0);
        });

        it('kick confirme et previent la personne exclue', function () {
            const kickUser = sinon.fake.returns({ success: true, group: 'wob', dest: 'david', reason: 'spam' });
            sinon.replace(gestionnaireGroupe, 'kickUser', kickUser);
            const alice = connecter('alice');
            const david = connecter('david');

            traiterAction(alice, { action: 'kick', sender: 'alice', group: 'wob', dest: 'david', reason: 'spam' });

            assert.deepEqual(kickUser.firstCall.args, ['wob', 'alice', 'david', 'spam']);
            assert.deepEqual(envoyes(alice), [{ action: 'server-hello', msg: 'david a été exclu' }]);
            assert.deepEqual(envoyes(david), [
                { action: 'server-hello', msg: 'Vous avez été exclu de wob par alice. Raison : spam' }
            ]);
        });

        it('ban confirme et previent la personne bannie', function () {
            const banUser = sinon.fake.returns({ success: true, group: 'devs', dest: 'carol', reason: 'insultes' });
            sinon.replace(gestionnaireGroupe, 'banUser', banUser);
            const bob = connecter('bob');
            const carol = connecter('carol');

            traiterAction(bob, { action: 'ban', sender: 'bob', group: 'devs', dest: 'carol', reason: 'insultes' });

            assert.deepEqual(banUser.firstCall.args, ['devs', 'bob', 'carol', 'insultes']);
            assert.deepEqual(envoyes(bob), [{ action: 'server-hello', msg: 'carol a été banni' }]);
            assert.deepEqual(envoyes(carol), [
                { action: 'server-hello', msg: 'Vous avez été banni de devs par bob. Raison : insultes' }
            ]);
        });

        it('unban confirme et previent la personne debannie', function () {
            const unbanUser = sinon.fake.returns({ success: true, group: 'wob', dest: 'david' });
            sinon.replace(gestionnaireGroupe, 'unbanUser', unbanUser);
            const alice = connecter('alice');
            const david = connecter('david');

            traiterAction(alice, { action: 'unban', sender: 'alice', group: 'wob', dest: 'david' });

            assert.deepEqual(unbanUser.firstCall.args, ['wob', 'alice', 'david']);
            assert.deepEqual(envoyes(alice), [{ action: 'server-hello', msg: "david n'est plus banni" }]);
            assert.deepEqual(envoyes(david), [
                { action: 'server-hello', msg: "Vous n'êtes plus sur la liste des bannis de wob" }
            ]);
        });

        it('kick, ban et unban relaient un refus sans notifier la cible', function () {
            const refus = { error: 'Seul le créateur peut exclure un membre' };
            sinon.replace(gestionnaireGroupe, 'kickUser', sinon.fake.returns(refus));
            sinon.replace(gestionnaireGroupe, 'banUser', sinon.fake.returns(refus));
            sinon.replace(gestionnaireGroupe, 'unbanUser', sinon.fake.returns(refus));
            const carol = connecter('carol');
            const david = connecter('david');

            traiterAction(carol, { action: 'kick', sender: 'carol', group: 'wob', dest: 'david', reason: 'x' });
            traiterAction(carol, { action: 'ban', sender: 'carol', group: 'wob', dest: 'david', reason: 'x' });
            traiterAction(carol, { action: 'unban', sender: 'carol', group: 'wob', dest: 'david' });

            const erreur = { action: 'server-error', msg: refus.error };
            assert.deepEqual(envoyes(carol), [erreur, erreur, erreur]);
            assert.equal(david.write.callCount, 0);
        });

        it('states renvoie le journal du groupe', function () {
            const states = [{ type: 'created', user: 'alice', date: '2026-01-01T00:00:00.000Z' }];
            const getStates = sinon.fake.returns({ success: true, group: 'wob', states });
            sinon.replace(gestionnaireGroupe, 'getStates', getStates);
            const alice = connecter('alice');

            traiterAction(alice, { action: 'states', sender: 'alice', group: 'wob' });

            assert.deepEqual(getStates.firstCall.args, ['wob', 'alice']);
            assert.deepEqual(envoyes(alice), [{ action: 'server-group-states', group: 'wob', states }]);
        });
    });
});
