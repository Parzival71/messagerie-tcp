const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sinon = require('sinon');
const database = require('../../src/server/database');
const gestionnaireGroupe = require('../../src/server/gestionnaireGroupe');
const { sessions, traiterAction, fermerSession } = require('../../src/server/server');

// Vrais comptes (bcrypt) et vraie base SQLite temporaire, sans reseau :
// les sockets restent des fakes.
function fauxSocket() {
    return { writable: true, write: sinon.fake(), end: sinon.fake() };
}

function envoyes(socket) {
    return socket.write.getCalls().map((appel) => JSON.parse(appel.args[0]));
}

async function connecterCompte(name, password) {
    const socket = fauxSocket();
    sessions.set(socket, { state: 'secure' });
    await traiterAction(socket, { action: 'auth', name, password });
    assert.equal(sessions.get(socket).state, 'authenticated');
    socket.write.resetHistory();
    return socket;
}

describe('session et historique (base SQLite temporaire)', function () {
    this.timeout(15000);

    let dossier;
    let fichier;

    beforeEach(async function () {
        sessions.clear();
        gestionnaireGroupe.groupes.clear();
        dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-session-'));
        fichier = path.join(dossier, 'test.db');
        await database.open(fichier);
        await database.initDatabase();

        for (const name of ['alice', 'david']) {
            const socket = fauxSocket();
            sessions.set(socket, { state: 'secure' });
            await traiterAction(socket, { action: 'register', name, password: 'secret123' });
            assert.deepEqual(envoyes(socket), [{ action: 'auth-result', ok: true, code: 'REGISTER_OK' }]);
        }
    });

    afterEach(async function () {
        sinon.restore();
        sessions.clear();
        await database.close();
        fs.rmSync(dossier, { recursive: true, force: true });
    });

    it('restitue l historique au meme compte apres redemarrage, et a lui seul', async function () {
        let alice = await connecterCompte('alice', 'secret123');
        let david = await connecterCompte('david', 'secret123');
        await traiterAction(alice, { action: 'client-send', sender: 'alice', dest: 'david', msg: 'hello world' });

        // Redemarrage : sessions effacees, base fermee puis rouverte
        fermerSession(alice);
        fermerSession(david);
        await database.close();
        await database.open(fichier);
        await database.initDatabase();

        alice = await connecterCompte('alice', 'secret123');
        await traiterAction(alice, { action: 'history', sender: 'alice' });

        const [reponse] = envoyes(alice);
        assert.equal(reponse.action, 'history-result');
        assert.deepEqual(
            reponse.messages.map(({ kind, from, to, msg }) => ({ kind, from, to, msg })),
            [{ kind: 'private', from: 'alice', to: 'david', msg: 'hello world' }]
        );

        // Un troisieme compte ne voit rien, meme en changeant le champ sender
        const carol = fauxSocket();
        sessions.set(carol, { state: 'secure' });
        await traiterAction(carol, { action: 'register', name: 'carol', password: 'secret123' });
        const carolSession = await connecterCompte('carol', 'secret123');
        await traiterAction(carolSession, { action: 'history', sender: 'alice' });
        await traiterAction(carolSession, { action: 'history', sender: 'carol' });

        assert.deepEqual(envoyes(carolSession), [
            { action: 'server-error', msg: "L'expéditeur ne correspond pas à l'utilisateur connecté" },
            { action: 'history-result', messages: [] }
        ]);
    });

    it('aucun mot de passe en clair dans la base', async function () {
        const ligne = await database.getUserByName('alice');

        assert.notEqual(ligne.password_hash, 'secret123');
        assert.match(ligne.password_hash, /^\$2b\$12\$/);
    });
});
