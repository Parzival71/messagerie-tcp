const assert = require('node:assert/strict');
const sinon = require('sinon');
const gestionnaireGroupe = require('../../src/server/gestionnaireGroupe');
const auth = require('../../src/server/auth');
const database = require('../../src/server/database');
const { ETATS, sessions, getSocketByPseudo, broadcast, traiterAction, fermerSession } = require('../../src/server/server');

// La socket est la dependance reseau : on la remplace par des fakes Sinon.
function fauxSocket() {
    return { writable: true, write: sinon.fake(), end: sinon.fake() };
}

// Messages JSON ecrits sur une fausse socket, dans l'ordre d'envoi.
function envoyes(socket) {
    return socket.write.getCalls().map((appel) => JSON.parse(appel.args[0]));
}

// Cree une fausse socket deja authentifiee sous ce pseudo (id de compte = userId).
let prochainId;
function connecter(pseudo) {
    const socket = fauxSocket();
    sessions.set(socket, { state: ETATS.AUTHENTICATED, name: pseudo, userId: prochainId++ });
    return socket;
}

// Fausse socket dont le canal protege est etabli, pas encore authentifiee (etat secure)
function nouvelleConnexion() {
    const socket = fauxSocket();
    sessions.set(socket, { state: ETATS.SECURE });
    return socket;
}

describe('server', function () {
    // La base est une dependance : saveMessage est remplace par un fake.
    let saveMessage;

    beforeEach(function () {
        sessions.clear();
        gestionnaireGroupe.groupes.clear();
        prochainId = 1;
        saveMessage = sinon.fake.resolves({ id: 1 });
        sinon.replace(database, 'saveMessage', saveMessage);
    });

    afterEach(function () {
        sinon.restore();
    });

    describe('getSocketByPseudo', function () {
        it('renvoie la socket du pseudo connecte', async function () {
            const alice = connecter('alice');
            const bob = connecter('bob');

            assert.equal(getSocketByPseudo('alice'), alice);
            assert.equal(getSocketByPseudo('bob'), bob);
        });

        it('renvoie null pour un pseudo absent', async function () {
            connecter('alice');

            assert.equal(getSocketByPseudo('david'), null);
        });
    });

    describe('broadcast', function () {
        it('envoie le message a toutes les sockets sauf celle exclue', async function () {
            const alice = connecter('alice');
            const bob = connecter('bob');
            const carol = connecter('carol');
            const payload = { action: 'server-broadcast', sender: 'alice', msg: 'salut' };

            broadcast(payload, alice);

            assert.equal(alice.write.callCount, 0);
            assert.deepEqual(envoyes(bob), [payload]);
            assert.deepEqual(envoyes(carol), [payload]);
        });

        it('envoie a tout le monde sans exclusion', async function () {
            const alice = connecter('alice');
            const bob = connecter('bob');

            broadcast({ action: 'server-leave', sender: 'zoe', msg: 'zoe est deconnecté' });

            assert.equal(alice.write.callCount, 1);
            assert.equal(bob.write.callCount, 1);
        });

        it('n ecrit pas sur une socket fermee', async function () {
            const alice = connecter('alice');
            alice.writable = false;

            broadcast({ action: 'server-broadcast', sender: 'bob', msg: 'hello' });

            assert.equal(alice.write.callCount, 0);
        });
    });

    describe('traiterAction : comptes et etats de session', function () {
        it('refuse register et auth tant que le canal protege n est pas etabli', async function () {
            const register = sinon.fake();
            const authenticate = sinon.fake();
            sinon.replace(auth, 'register', register);
            sinon.replace(auth, 'authenticate', authenticate);
            const socket = fauxSocket();
            sessions.set(socket, { state: ETATS.CONNECTED });

            await traiterAction(socket, { action: 'register', name: 'alice', password: 'secret123' });
            await traiterAction(socket, { action: 'auth', name: 'alice', password: 'secret123' });

            const refus = { action: 'server-error', msg: 'Canal protégé requis' };
            assert.deepEqual(envoyes(socket), [refus, refus]);
            assert.equal(register.callCount, 0);
            assert.equal(authenticate.callCount, 0);
        });

        it('register repond auth-result sans authentifier la socket', async function () {
            const register = sinon.fake.resolves({ success: true, code: 'REGISTER_OK', user: { id: 1, name: 'alice' } });
            sinon.replace(auth, 'register', register);
            const socket = nouvelleConnexion();

            await traiterAction(socket, { action: 'register', name: 'alice', password: 'secret123' });

            assert.deepEqual(register.firstCall.args, ['alice', 'secret123']);
            assert.deepEqual(envoyes(socket), [{ action: 'auth-result', ok: true, code: 'REGISTER_OK' }]);
            assert.deepEqual(sessions.get(socket), { state: 'secure' });
        });

        it('register relaie le code de refus', async function () {
            sinon.replace(auth, 'register', sinon.fake.resolves({ error: 'pris', code: 'NAME_TAKEN' }));
            const socket = nouvelleConnexion();

            await traiterAction(socket, { action: 'register', name: 'alice', password: 'secret123' });

            assert.deepEqual(envoyes(socket), [{ action: 'auth-result', ok: false, code: 'NAME_TAKEN' }]);
        });

        it('auth reussi : session authentifiee, bienvenue et annonce aux autres', async function () {
            sinon.replace(auth, 'authenticate', sinon.fake.resolves({ success: true, code: 'AUTH_OK', user: { id: 7, name: 'alice' } }));
            const bob = connecter('bob');
            const socket = nouvelleConnexion();

            await traiterAction(socket, { action: 'auth', name: 'alice', password: 'secret123' });

            assert.deepEqual(sessions.get(socket), { state: 'authenticated', name: 'alice', userId: 7 });
            assert.deepEqual(envoyes(socket), [
                { action: 'auth-result', ok: true, code: 'AUTH_OK' },
                { sender: 'alice', action: 'server-hello', msg: 'Bienvenue alice' }
            ]);
            assert.deepEqual(envoyes(bob), [
                { sender: 'alice', action: 'server-join', msg: 'alice est connecté' }
            ]);
        });

        it('auth echoue : reponse generique et session inchangee', async function () {
            sinon.replace(auth, 'authenticate', sinon.fake.resolves({ error: 'x', code: 'AUTH_FAILED' }));
            const bob = connecter('bob');
            const socket = nouvelleConnexion();

            await traiterAction(socket, { action: 'auth', name: 'alice', password: 'mauvais' });

            assert.deepEqual(envoyes(socket), [{ action: 'auth-result', ok: false, code: 'AUTH_FAILED' }]);
            assert.deepEqual(sessions.get(socket), { state: 'secure' });
            assert.equal(bob.write.callCount, 0);
            assert.equal(socket.end.callCount, 0);
        });

        it('auth refuse un compte deja connecte sur une autre socket', async function () {
            sinon.replace(auth, 'authenticate', sinon.fake.resolves({ success: true, code: 'AUTH_OK', user: { id: 1, name: 'alice' } }));
            const premiere = connecter('alice');
            const socket = nouvelleConnexion();

            await traiterAction(socket, { action: 'auth', name: 'alice', password: 'secret123' });

            assert.deepEqual(envoyes(socket), [{ action: 'auth-result', ok: false, code: 'ALREADY_CONNECTED' }]);
            assert.deepEqual(sessions.get(socket), { state: 'secure' });
            assert.equal(getSocketByPseudo('alice'), premiere);
        });

        it('n authentifie pas une socket fermee pendant la verification', async function () {
            const socket = nouvelleConnexion();
            sinon.replace(auth, 'authenticate', async () => {
                fermerSession(socket);
                return { success: true, code: 'AUTH_OK', user: { id: 1, name: 'alice' } };
            });

            await traiterAction(socket, { action: 'auth', name: 'alice', password: 'secret123' });

            assert.equal(sessions.has(socket), false);
            assert.equal(socket.write.callCount, 0);
        });

        it('une erreur de base pendant auth est remontee sans authentifier', async function () {
            sinon.replace(auth, 'authenticate', sinon.fake.rejects(new Error('Base indisponible')));
            const socket = nouvelleConnexion();

            await assert.rejects(traiterAction(socket, { action: 'auth', name: 'alice', password: 'x' }), /Base indisponible/);
            assert.deepEqual(sessions.get(socket), { state: 'secure' });
        });

        it('refuse toute commande de messagerie avant authentification, sans rien executer', async function () {
            const create = sinon.fake.returns({ success: true });
            sinon.replace(gestionnaireGroupe, 'create', create);
            const david = connecter('david');
            const socket = nouvelleConnexion();

            await traiterAction(socket, { action: 'client-send', sender: 'alice', dest: 'david', msg: 'hello' });
            await traiterAction(socket, { action: 'cgroupe', sender: 'alice', group: 'wob' });
            await traiterAction(socket, { action: 'history', sender: 'alice' });

            const refus = { action: 'server-error', msg: 'Authentification requise' };
            assert.deepEqual(envoyes(socket), [refus, refus, refus]);
            assert.equal(david.write.callCount, 0);
            assert.equal(create.callCount, 0);
            assert.equal(saveMessage.callCount, 0);
            assert.equal(socket.end.callCount, 0);
        });

        it('refuse client-hello, remplace par auth', async function () {
            const socket = nouvelleConnexion();

            await traiterAction(socket, { action: 'client-hello', sender: 'alice' });

            assert.deepEqual(envoyes(socket), [
                { action: 'server-error', msg: 'La présentation client-hello est remplacée par auth' }
            ]);
            assert.deepEqual(sessions.get(socket), { state: 'secure' });
        });

        it('refuse register et auth une fois authentifie', async function () {
            const authenticate = sinon.fake();
            sinon.replace(auth, 'authenticate', authenticate);
            const alice = connecter('alice');

            await traiterAction(alice, { action: 'auth', name: 'bob', password: 'x' });
            await traiterAction(alice, { action: 'register', name: 'bob', password: 'x' });

            const refus = { action: 'server-error', msg: 'Vous êtes déjà authentifié' };
            assert.deepEqual(envoyes(alice), [refus, refus]);
            assert.equal(authenticate.callCount, 0);
            assert.equal(sessions.get(alice).name, 'alice');
        });
    });

    describe('fermerSession', function () {
        it('efface la session, retire des groupes et previent les autres', async function () {
            const removeUser = sinon.fake();
            sinon.replace(gestionnaireGroupe, 'removeUser', removeUser);
            const alice = connecter('alice');
            const bob = connecter('bob');

            fermerSession(alice);

            assert.equal(sessions.has(alice), false);
            assert.deepEqual(removeUser.firstCall.args, ['alice']);
            assert.deepEqual(envoyes(bob), [
                { sender: 'alice', msg: 'alice est deconnecté', action: 'server-leave' }
            ]);
        });

        it('ne fait rien la seconde fois (close apres error)', async function () {
            const alice = connecter('alice');
            const bob = connecter('bob');

            fermerSession(alice);
            fermerSession(alice);

            assert.equal(bob.write.callCount, 1);
        });

        it('n annonce pas le depart d une connexion non authentifiee', async function () {
            const socket = nouvelleConnexion();
            const bob = connecter('bob');

            fermerSession(socket);

            assert.equal(sessions.has(socket), false);
            assert.equal(bob.write.callCount, 0);
        });
    });

    describe('traiterAction : historique', function () {
        it('client-send enregistre le message pour l expediteur et le destinataire', async function () {
            const alice = connecter('alice'); // userId 1
            connecter('david');               // userId 2

            await traiterAction(alice, { action: 'client-send', sender: 'alice', dest: 'david', msg: 'hello' });

            const body = JSON.stringify({ from: 'alice', to: 'david', msg: 'hello' });
            assert.deepEqual(saveMessage.getCalls().map((c) => c.args), [
                [1, 'private', body],
                [2, 'private', body]
            ]);
        });

        it('client-broadcast enregistre pour l expediteur et chaque destinataire connecte', async function () {
            const alice = connecter('alice'); // 1
            connecter('bob');                 // 2
            connecter('david');               // 3
            nouvelleConnexion();              // non authentifie : ni message ni historique

            await traiterAction(alice, { action: 'client-broadcast', sender: 'alice', msg: 'salut' });

            assert.deepEqual(saveMessage.getCalls().map((c) => c.args[0]), [1, 2, 3]);
            assert.equal(saveMessage.firstCall.args[1], 'broadcast');
        });

        it('gbroadcast enregistre pour l expediteur et les membres connectes', async function () {
            sinon.replace(gestionnaireGroupe, 'addMessage', sinon.fake.returns({ success: true, members: ['alice', 'bob', 'zoe'] }));
            const alice = connecter('alice'); // 1
            connecter('bob');                 // 2
            connecter('david');               // 3, pas membre

            await traiterAction(alice, { action: 'gbroadcast', sender: 'alice', group: 'wob', msg: 'hello' });

            const body = JSON.stringify({ from: 'alice', group: 'wob', msg: 'hello' });
            assert.deepEqual(saveMessage.getCalls().map((c) => c.args), [
                [1, 'group', body],
                [2, 'group', body]
            ]);
        });

        it('n envoie rien si l enregistrement echoue', async function () {
            database.saveMessage = sinon.fake.rejects(new Error('Base indisponible'));
            const alice = connecter('alice');
            const david = connecter('david');

            await assert.rejects(
                traiterAction(alice, { action: 'client-send', sender: 'alice', dest: 'david', msg: 'hello' }),
                /Base indisponible/
            );
            assert.equal(david.write.callCount, 0);
        });

        it('history renvoie l historique du compte de la session', async function () {
            const getHistory = sinon.fake.resolves([
                { id: 1, kind: 'private', body: '{"from":"alice","to":"david","msg":"hello"}', created_at: '2026-12-01 10:00:00' }
            ]);
            sinon.replace(database, 'getHistory', getHistory);
            connecter('bob');
            const alice = connecter('alice'); // userId 2

            await traiterAction(alice, { action: 'history', sender: 'alice' });

            assert.deepEqual(getHistory.firstCall.args, [2]);
            assert.deepEqual(envoyes(alice), [{
                action: 'history-result',
                messages: [{ kind: 'private', from: 'alice', to: 'david', msg: 'hello', date: '2026-12-01 10:00:00' }]
            }]);
        });

        it('history refuse de lire le compte d un autre via le champ sender', async function () {
            const getHistory = sinon.fake.resolves([]);
            sinon.replace(database, 'getHistory', getHistory);
            const bob = connecter('bob');
            connecter('alice');

            await traiterAction(bob, { action: 'history', sender: 'alice' });

            assert.equal(getHistory.callCount, 0);
            assert.equal(envoyes(bob)[0].action, 'server-error');
        });
    });

    describe('traiterAction : messagerie', function () {
        it('client-send transmet le message au seul destinataire', async function () {
            const alice = connecter('alice');
            const david = connecter('david');
            const bob = connecter('bob');

            await traiterAction(alice, { action: 'client-send', sender: 'alice', dest: 'david', msg: 'hello world' });

            assert.deepEqual(envoyes(david), [
                { sender: 'alice', msg: 'hello world', action: 'server-message' }
            ]);
            assert.equal(alice.write.callCount, 0);
            assert.equal(bob.write.callCount, 0);
        });

        it('client-send signale un destinataire absent', async function () {
            const alice = connecter('alice');

            await traiterAction(alice, { action: 'client-send', sender: 'alice', dest: 'vincent', msg: 'hello' });

            assert.deepEqual(envoyes(alice), [
                { action: 'server-error', msg: "L'utilisateur vincent est introuvable ou n'est pas connecté" }
            ]);
        });

        it('refuse un sender usurpe sans rien transmettre', async function () {
            const alice = connecter('alice');
            const david = connecter('david');
            const bob = connecter('bob');

            await traiterAction(alice, { action: 'client-send', sender: 'bob', dest: 'david', msg: 'je suis bob' });
            await traiterAction(alice, { action: 'client-broadcast', sender: 'bob', msg: 'je suis bob' });

            const refus = { action: 'server-error', msg: "L'expéditeur ne correspond pas à l'utilisateur connecté" };
            assert.deepEqual(envoyes(alice), [refus, refus]);
            assert.equal(david.write.callCount, 0);
            assert.equal(bob.write.callCount, 0);
            assert.equal(alice.end.callCount, 0);
        });

        it('refuse une requete sans sender', async function () {
            const alice = connecter('alice');
            connecter('david');

            await traiterAction(alice, { action: 'client-send', dest: 'david', msg: 'hello' });

            assert.deepEqual(envoyes(alice), [
                { action: 'server-error', msg: "L'expéditeur ne correspond pas à l'utilisateur connecté" }
            ]);
        });

        it('refuse groups si name ne correspond pas a la socket', async function () {
            const alice = connecter('alice');
            const list = sinon.fake.returns([]);
            sinon.replace(gestionnaireGroupe, 'list', list);

            await traiterAction(alice, { action: 'groups', name: 'bob' });

            assert.equal(list.callCount, 0);
            assert.deepEqual(envoyes(alice), [
                { action: 'server-error', msg: "L'expéditeur ne correspond pas à l'utilisateur connecté" }
            ]);
        });

        it('refuse un ban usurpe sans modifier le groupe', async function () {
            const alice = connecter('alice');
            const banUser = sinon.fake.returns({ success: true, group: 'wob', dest: 'david', reason: 'x' });
            sinon.replace(gestionnaireGroupe, 'banUser', banUser);

            await traiterAction(alice, { action: 'ban', sender: 'bob', group: 'wob', dest: 'david', reason: 'x' });

            assert.equal(banUser.callCount, 0);
            assert.equal(envoyes(alice)[0].action, 'server-error');
        });

        it('client-broadcast diffuse a tous sauf l expediteur', async function () {
            const alice = connecter('alice');
            const bob = connecter('bob');
            const david = connecter('david');

            await traiterAction(bob, { action: 'client-broadcast', sender: 'bob', msg: 'bonjour a tous' });

            const attendu = [{ sender: 'bob', msg: 'bonjour a tous', action: 'server-broadcast' }];
            assert.deepEqual(envoyes(alice), attendu);
            assert.deepEqual(envoyes(david), attendu);
            assert.equal(bob.write.callCount, 0);
        });

        it('client-list-clients renvoie la liste sans deconnecter', async function () {
            const alice = connecter('alice');
            connecter('bob');

            await traiterAction(alice, { action: 'client-list-clients', sender: 'alice' });

            assert.deepEqual(envoyes(alice), [
                { sender: 'alice', clients: ['alice', 'bob'], action: 'server-list-clients' }
            ]);
            assert.equal(alice.end.callCount, 0);
        });

        it('client-quit confirme et ferme uniquement la fausse socket', async function () {
            const alice = connecter('alice');

            await traiterAction(alice, { action: 'client-quit', sender: 'alice' });

            assert.deepEqual(envoyes(alice), [
                { sender: 'alice', msg: 'Vous êtes deconnecté !', action: 'server-quit' }
            ]);
            assert.equal(alice.end.callCount, 1);
        });

        it('repond server-error a une action inconnue sans deconnecter', async function () {
            const alice = connecter('alice');

            await traiterAction(alice, { action: 'inconnue', sender: 'alice' });

            assert.deepEqual(envoyes(alice), [
                { action: 'server-error', msg: 'Action inconnue : inconnue' }
            ]);
            assert.equal(alice.end.callCount, 0);
        });
    });

    describe('traiterAction : groupes (gestionnaireGroupe remplace par des fakes)', function () {
        it('cgroupe appelle create avec le nom nettoye et le createur', async function () {
            const create = sinon.fake.returns({ success: true, sender: 'alice', msg: 'Le groupe wob a été crée avec succès' });
            sinon.replace(gestionnaireGroupe, 'create', create);
            const alice = connecter('alice');

            await traiterAction(alice, { action: 'cgroupe', sender: 'alice', group: ' wob ' });

            assert.equal(create.callCount, 1);
            assert.deepEqual(create.firstCall.args, ['wob', 'alice']);
            assert.deepEqual(envoyes(alice), [
                { action: 'server-hello', sender: 'alice', msg: 'Le groupe wob a été crée avec succès' }
            ]);
        });

        it('groups renvoie la liste fournie par list', async function () {
            sinon.replace(gestionnaireGroupe, 'list', sinon.fake.returns(['wob', 'devs']));
            const alice = connecter('alice');

            await traiterAction(alice, { action: 'groups', name: 'alice' });

            assert.deepEqual(envoyes(alice), [{ groups: ['wob', 'devs'], action: 'server-groups-list' }]);
        });

        it('join relaie le refus renvoye par le gestionnaire', async function () {
            const join = sinon.fake.returns({ error: 'Vous êtes banni de ce groupe' });
            sinon.replace(gestionnaireGroupe, 'join', join);
            const david = connecter('david');

            await traiterAction(david, { action: 'join', sender: 'david', group: 'wob' });

            assert.deepEqual(join.firstCall.args, ['wob', 'david']);
            assert.deepEqual(envoyes(david), [{ action: 'server-error', msg: 'Vous êtes banni de ce groupe' }]);
        });

        it('join confirme l adhesion', async function () {
            sinon.replace(gestionnaireGroupe, 'join', sinon.fake.returns({ success: true, msg: 'Vous avez rejoint devs' }));
            const bob = connecter('bob');

            await traiterAction(bob, { action: 'join', sender: 'bob', group: 'devs' });

            assert.deepEqual(envoyes(bob), [{ action: 'server-hello', msg: 'Vous avez rejoint devs' }]);
        });

        it('members renvoie les membres du groupe', async function () {
            const getMembers = sinon.fake.returns({ success: true, group: 'wob', members: ['alice', 'david'] });
            sinon.replace(gestionnaireGroupe, 'getMembers', getMembers);
            const alice = connecter('alice');

            await traiterAction(alice, { action: 'members', sender: 'alice', group: 'wob' });

            assert.deepEqual(getMembers.firstCall.args, ['wob']);
            assert.deepEqual(envoyes(alice), [
                { group: 'wob', members: ['alice', 'david'], action: 'server-group-members' }
            ]);
        });

        it('leave appelle leave avec le groupe et le membre', async function () {
            const leave = sinon.fake.returns({ success: true, msg: 'Vous avez quitté wob' });
            sinon.replace(gestionnaireGroupe, 'leave', leave);
            const david = connecter('david');

            await traiterAction(david, { action: 'leave', sender: 'david', group: 'wob' });

            assert.deepEqual(leave.firstCall.args, ['wob', 'david']);
            assert.deepEqual(envoyes(david), [{ action: 'server-hello', msg: 'Vous avez quitté wob' }]);
        });

        it('gbroadcast notifie chaque autre membre connecte, une seule fois', async function () {
            const addMessage = sinon.fake.returns({ success: true, members: ['alice', 'david', 'carol', 'absent'] });
            sinon.replace(gestionnaireGroupe, 'addMessage', addMessage);
            const alice = connecter('alice');
            const david = connecter('david');
            const carol = connecter('carol');
            const horsGroupe = connecter('bob');

            await traiterAction(alice, { action: 'gbroadcast', sender: 'alice', group: 'wob', msg: 'hello world' });

            assert.deepEqual(addMessage.firstCall.args, ['wob', 'alice', 'hello world']);
            const attendu = [{ action: 'server-group-message', group: 'wob', sender: 'alice', msg: 'hello world' }];
            assert.deepEqual(envoyes(david), attendu);
            assert.deepEqual(envoyes(carol), attendu);
            assert.equal(alice.write.callCount, 0);
            assert.equal(horsGroupe.write.callCount, 0);
        });

        it('gbroadcast relaie un refus sans notifier personne', async function () {
            sinon.replace(gestionnaireGroupe, 'addMessage', sinon.fake.returns({ error: 'Vous devez être membre pour écrire dans ce groupe' }));
            const carol = connecter('carol');
            const alice = connecter('alice');

            await traiterAction(carol, { action: 'gbroadcast', sender: 'carol', group: 'wob', msg: 'hello' });

            assert.deepEqual(envoyes(carol), [
                { action: 'server-error', msg: 'Vous devez être membre pour écrire dans ce groupe' }
            ]);
            assert.equal(alice.write.callCount, 0);
        });

        it('msgs renvoie l historique du groupe', async function () {
            const messages = [{ sender: 'alice', msg: 'bienvenue', date: '2026-01-01T00:00:00.000Z' }];
            const getMessages = sinon.fake.returns({ success: true, group: 'wob', messages });
            sinon.replace(gestionnaireGroupe, 'getMessages', getMessages);
            const alice = connecter('alice');

            await traiterAction(alice, { action: 'msgs', sender: 'alice', group: 'wob' });

            assert.deepEqual(getMessages.firstCall.args, ['wob', 'alice']);
            assert.deepEqual(envoyes(alice), [{ action: 'server-group-msgs', group: 'wob', messages }]);
        });

        it('invite confirme a l expediteur et notifie l invite', async function () {
            const inviteUser = sinon.fake.returns({ success: true, group: 'wob', dest: 'david' });
            sinon.replace(gestionnaireGroupe, 'inviteUser', inviteUser);
            const alice = connecter('alice');
            const david = connecter('david');

            await traiterAction(alice, { action: 'invite', sender: 'alice', group: 'wob', dest: 'david' });

            assert.deepEqual(inviteUser.firstCall.args, ['wob', 'alice', 'david']);
            assert.deepEqual(envoyes(alice), [{ action: 'server-hello', msg: 'Invitation envoyée à david' }]);
            assert.deepEqual(envoyes(david), [
                { action: 'server-invited', msg: 'alice vous invite à rejoindre le groupe wob' }
            ]);
        });

        it('invite d un utilisateur deconnecte ne notifie personne d autre', async function () {
            sinon.replace(gestionnaireGroupe, 'inviteUser', sinon.fake.returns({ success: true, group: 'wob', dest: 'zoe' }));
            const alice = connecter('alice');
            const bob = connecter('bob');

            await traiterAction(alice, { action: 'invite', sender: 'alice', group: 'wob', dest: 'zoe' });

            assert.deepEqual(envoyes(alice), [{ action: 'server-hello', msg: 'Invitation envoyée à zoe' }]);
            assert.equal(bob.write.callCount, 0);
        });

        it('kick confirme et previent la personne exclue', async function () {
            const kickUser = sinon.fake.returns({ success: true, group: 'wob', dest: 'david', reason: 'spam' });
            sinon.replace(gestionnaireGroupe, 'kickUser', kickUser);
            const alice = connecter('alice');
            const david = connecter('david');

            await traiterAction(alice, { action: 'kick', sender: 'alice', group: 'wob', dest: 'david', reason: 'spam' });

            assert.deepEqual(kickUser.firstCall.args, ['wob', 'alice', 'david', 'spam']);
            assert.deepEqual(envoyes(alice), [{ action: 'server-hello', msg: 'david a été exclu' }]);
            assert.deepEqual(envoyes(david), [
                { action: 'server-hello', msg: 'Vous avez été exclu de wob par alice. Raison : spam' }
            ]);
        });

        it('ban confirme et previent la personne bannie', async function () {
            const banUser = sinon.fake.returns({ success: true, group: 'devs', dest: 'carol', reason: 'insultes' });
            sinon.replace(gestionnaireGroupe, 'banUser', banUser);
            const bob = connecter('bob');
            const carol = connecter('carol');

            await traiterAction(bob, { action: 'ban', sender: 'bob', group: 'devs', dest: 'carol', reason: 'insultes' });

            assert.deepEqual(banUser.firstCall.args, ['devs', 'bob', 'carol', 'insultes']);
            assert.deepEqual(envoyes(bob), [{ action: 'server-hello', msg: 'carol a été banni' }]);
            assert.deepEqual(envoyes(carol), [
                { action: 'server-hello', msg: 'Vous avez été banni de devs par bob. Raison : insultes' }
            ]);
        });

        it('unban confirme et previent la personne debannie', async function () {
            const unbanUser = sinon.fake.returns({ success: true, group: 'wob', dest: 'david' });
            sinon.replace(gestionnaireGroupe, 'unbanUser', unbanUser);
            const alice = connecter('alice');
            const david = connecter('david');

            await traiterAction(alice, { action: 'unban', sender: 'alice', group: 'wob', dest: 'david' });

            assert.deepEqual(unbanUser.firstCall.args, ['wob', 'alice', 'david']);
            assert.deepEqual(envoyes(alice), [{ action: 'server-hello', msg: "david n'est plus banni" }]);
            assert.deepEqual(envoyes(david), [
                { action: 'server-hello', msg: "Vous n'êtes plus sur la liste des bannis de wob" }
            ]);
        });

        it('kick, ban et unban relaient un refus sans notifier la cible', async function () {
            const refus = { error: 'Seul le créateur peut exclure un membre' };
            sinon.replace(gestionnaireGroupe, 'kickUser', sinon.fake.returns(refus));
            sinon.replace(gestionnaireGroupe, 'banUser', sinon.fake.returns(refus));
            sinon.replace(gestionnaireGroupe, 'unbanUser', sinon.fake.returns(refus));
            const carol = connecter('carol');
            const david = connecter('david');

            await traiterAction(carol, { action: 'kick', sender: 'carol', group: 'wob', dest: 'david', reason: 'x' });
            await traiterAction(carol, { action: 'ban', sender: 'carol', group: 'wob', dest: 'david', reason: 'x' });
            await traiterAction(carol, { action: 'unban', sender: 'carol', group: 'wob', dest: 'david' });

            const erreur = { action: 'server-error', msg: refus.error };
            assert.deepEqual(envoyes(carol), [erreur, erreur, erreur]);
            assert.equal(david.write.callCount, 0);
        });

        it('states renvoie le journal du groupe', async function () {
            const states = [{ type: 'created', user: 'alice', date: '2026-01-01T00:00:00.000Z' }];
            const getStates = sinon.fake.returns({ success: true, group: 'wob', states });
            sinon.replace(gestionnaireGroupe, 'getStates', getStates);
            const alice = connecter('alice');

            await traiterAction(alice, { action: 'states', sender: 'alice', group: 'wob' });

            assert.deepEqual(getStates.firstCall.args, ['wob', 'alice']);
            assert.deepEqual(envoyes(alice), [{ action: 'server-group-states', group: 'wob', states }]);
        });
    });
});
