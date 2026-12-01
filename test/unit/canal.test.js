const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const sinon = require('sinon');
const c = require('../../src/common/crypto');
const auth = require('../../src/server/auth');
const database = require('../../src/server/database');
const gestionnaireGroupe = require('../../src/server/gestionnaireGroupe');
const { sessions, gererConnexion } = require('../../src/server/server');

// Fausse socket TCP : le test emet les evenements data et lit les ecritures.
function fauxSocket() {
    const socket = new EventEmitter();
    socket.writable = true;
    socket.write = sinon.fake();
    socket.end = sinon.fake();
    socket.destroy = sinon.fake();
    socket.remoteAddress = '127.0.0.1';
    socket.remotePort = 50000;
    return socket;
}

// Laisse s'executer la file d'attente des requetes (promesses).
async function vider() {
    for (let i = 0; i < 10; i++) {
        await new Promise((resolve) => setImmediate(resolve));
    }
}

function ligne(obj) {
    return Buffer.from(JSON.stringify(obj) + '\n');
}

// Client de test : une fausse socket branchee sur le serveur, le canal
// negocie et le nombre de reponses du serveur deja lues.
function nouveauClient() {
    const socket = fauxSocket();
    gererConnexion(socket);
    return { socket: socket, canal: null, lues: 0 };
}

// Toutes les lignes ecrites par le serveur sur la socket du client
function ecritures(client) {
    return client.socket.write.getCalls().map((appel) => JSON.parse(appel.args[0]));
}

// Envoie client-key, lit server-key et calcule les cles du canal
function negocier(client) {
    const participant = c.creerParticipant();
    client.socket.emit('data', ligne(c.messageCle('client-key', 'clientNonce', participant)));
    const serverKey = ecritures(client)[0];
    client.lues = 1;
    const cle = c.lireCle(serverKey, 'server-key', 'serverNonce');
    assert.ok(cle, 'server-key valide attendu');
    client.canal = c.creerCanal(c.deriverCles(participant.ecdh, cle.publicKey, participant.nonce, cle.nonce));
    return client;
}

// Protege un objet et l'envoie au serveur
function envoyer(client, obj) {
    client.socket.emit('data', ligne(c.proteger(client.canal, obj)));
}

// Nouvelles reponses du serveur depuis le dernier appel, dechiffrees
function recus(client) {
    const nouvelles = ecritures(client).slice(client.lues);
    client.lues = client.lues + nouvelles.length;
    return nouvelles.map((env) => JSON.parse(c.ouvrir(client.canal, env)));
}

// Client negocie puis authentifie
async function clientAuthentifie(name) {
    const client = negocier(nouveauClient());
    envoyer(client, { action: 'auth', name: name, password: 'secret123' });
    await vider();
    assert.equal(recus(client)[0].code, 'AUTH_OK');
    return client;
}

describe('canal protege dans le serveur (TP 09 et 10)', function () {
    let saveMessage;

    beforeEach(function () {
        sessions.clear();
        gestionnaireGroupe.groupes.clear();
        saveMessage = sinon.fake.resolves({ id: 1 });
        sinon.replace(database, 'saveMessage', saveMessage);
        const ids = { alice: 1, david: 2, vincent: 3 };
        sinon.replace(auth, 'authenticate', async (name) => ({
            success: true, code: 'AUTH_OK', user: { id: ids[name], name }
        }));
    });

    afterEach(function () {
        sinon.restore();
        sessions.clear();
    });

    describe('negociation', function () {
        it('repond server-key et passe la connexion a l etat secure', function () {
            const client = negocier(nouveauClient());

            const [serverKey] = ecritures(client);
            assert.equal(serverKey.action, 'server-key');
            assert.equal(serverKey.curve, 'prime256v1');
            assert.equal(sessions.get(client.socket).state, 'secure');
        });

        it('ordre complet : TCP, ECDH, canal, auth, puis commandes', async function () {
            const alice = await clientAuthentifie('alice');

            envoyer(alice, { sender: 'alice', action: 'client-list-clients' });
            await vider();

            assert.equal(sessions.get(alice.socket).state, 'authenticated');
            assert.deepEqual(recus(alice), [
                { sender: 'alice', clients: ['alice'], action: 'server-list-clients' }
            ]);
        });

        const invalides = {
            'une commande avant client-key': { sender: 'alice', action: 'client-list-clients' },
            'auth en clair avant le canal': { action: 'auth', name: 'alice', password: 'secret123' },
            'une autre courbe': { ...c.messageCle('client-key', 'clientNonce', c.creerParticipant()), curve: 'secp384r1' },
            'un point hors de la courbe': {
                ...c.messageCle('client-key', 'clientNonce', c.creerParticipant()),
                publicKey: Buffer.concat([Buffer.from([0x04]), Buffer.alloc(64, 1)]).toString('base64')
            }
        };
        for (const [cas, msg] of Object.entries(invalides)) {
            it(`refuse ${cas} en clair, ferme et reste utilisable`, function () {
                const authenticate = sinon.fake();
                sinon.restore();
                sinon.replace(auth, 'authenticate', authenticate);
                const client = nouveauClient();

                client.socket.emit('data', ligne(msg));

                assert.deepEqual(ecritures(client), [{ action: 'server-error', msg: 'Message refusé' }]);
                assert.equal(client.socket.end.callCount, 1);
                assert.equal(authenticate.callCount, 0);
                assert.equal(client.socket.canal, undefined);
                // Le serveur accepte toujours une nouvelle connexion
                negocier(nouveauClient());
            });
        }

        it('refuse une ligne qui n est pas du JSON avant la negociation', function () {
            const client = nouveauClient();

            client.socket.emit('data', Buffer.from('pas du json\n'));

            assert.deepEqual(ecritures(client), [{ action: 'server-error', msg: 'Message refusé' }]);
            assert.equal(client.socket.end.callCount, 1);
        });
    });

    describe('cadrage des enveloppes', function () {
        it('reconstitue une enveloppe recue octet par octet', async function () {
            const alice = negocier(nouveauClient());
            const octets = ligne(c.proteger(alice.canal, { action: 'auth', name: 'alice', password: 'secret123' }));

            for (let i = 0; i < octets.length; i++) {
                alice.socket.emit('data', octets.subarray(i, i + 1));
            }
            await vider();

            assert.equal(recus(alice)[0].code, 'AUTH_OK');
        });

        it('traite dans l ordre deux enveloppes recues ensemble', async function () {
            const alice = negocier(nouveauClient());
            const deux = Buffer.concat([
                ligne(c.proteger(alice.canal, { action: 'auth', name: 'alice', password: 'secret123' })),
                ligne(c.proteger(alice.canal, { sender: 'alice', action: 'client-list-clients' }))
            ]);

            alice.socket.emit('data', deux);
            await vider();

            assert.deepEqual(recus(alice).map((m) => m.action), ['auth-result', 'server-hello', 'server-list-clients']);
        });

        it('repond Message JSON invalide a un contenu dechiffre non JSON, sans fermer', async function () {
            const alice = await clientAuthentifie('alice');
            recus(alice);
            // Enveloppe authentique dont le contenu n'est pas un objet JSON
            alice.socket.emit('data', ligne(c.proteger(alice.canal, 'texte')));
            await vider();

            assert.deepEqual(recus(alice).slice(-1), [{ action: 'server-error', msg: 'Message JSON invalide' }]);
            assert.equal(alice.socket.end.callCount, 0);
        });
    });

    describe('rejeu et alterations : refus avant execution', function () {
        let alice;
        let david;

        beforeEach(async function () {
            alice = await clientAuthentifie('alice');
            david = await clientAuthentifie('david');
            gestionnaireGroupe.create('wob', 'alice');
            recus(alice);
            recus(david);
        });

        // Etat observable avant/apres : base, groupes, messages recus par david
        function etat() {
            const wob = gestionnaireGroupe.groupes.get('wob');
            return {
                enregistrements: saveMessage.callCount,
                membres: Array.from(wob.members),
                messages: wob.messages.length,
                ecrituresDavid: david.socket.write.callCount
            };
        }

        it('refuse le rejeu d une enveloppe valide : le message n est pas repete', async function () {
            const enveloppe = c.proteger(alice.canal, { sender: 'alice', dest: 'david', msg: 'hello', action: 'client-send' });
            alice.socket.emit('data', ligne(enveloppe));
            await vider();
            assert.deepEqual(recus(david), [{ sender: 'alice', msg: 'hello', action: 'server-message' }]);
            const avant = etat();

            alice.socket.emit('data', ligne(enveloppe));
            await vider();

            assert.deepEqual(etat(), avant);
            assert.deepEqual(recus(alice), [{ action: 'server-error', msg: 'Message refusé' }]);
            assert.equal(alice.socket.end.callCount, 1);
        });

        const alterations = {
            iv: (env) => ({ ...env, iv: Buffer.from(env.iv, 'base64').fill(0).toString('base64') }),
            ciphertext: (env) => {
                const octets = Buffer.from(env.ciphertext, 'base64');
                octets[0] ^= 1;
                return { ...env, ciphertext: octets.toString('base64') };
            },
            mac: (env) => {
                const octets = Buffer.from(env.mac, 'base64');
                octets[0] ^= 1;
                return { ...env, mac: octets.toString('base64') };
            },
            sequence: (env) => ({ ...env, sequence: env.sequence + 1 }),
            version: (env) => ({ ...env, version: 2 }),
            action: (env) => ({ ...env, action: 'gbroadcast' })
        };

        for (const [champ, alterer] of Object.entries(alterations)) {
            it(`refuse une enveloppe au champ ${champ} modifie, sans toucher base, groupes ni historique`, async function () {
                const avant = etat();
                const enveloppe = c.proteger(alice.canal, { sender: 'alice', group: 'wob', msg: 'hello', action: 'gbroadcast' });

                alice.socket.emit('data', ligne(alterer(enveloppe)));
                await vider();

                assert.deepEqual(etat(), avant);
                assert.equal(alice.socket.end.callCount, 1);
            });
        }

        it('refuse un message en clair apres la negociation', async function () {
            const avant = etat();

            alice.socket.emit('data', ligne({ sender: 'alice', dest: 'david', msg: 'clair', action: 'client-send' }));
            await vider();

            assert.deepEqual(etat(), avant);
            assert.deepEqual(recus(alice), [{ action: 'server-error', msg: 'Message refusé' }]);
            assert.equal(alice.socket.end.callCount, 1);
        });

        it('ignore les enveloppes valides arrivees apres un refus', async function () {
            const bonne = c.proteger(alice.canal, { sender: 'alice', dest: 'david', msg: 'hello', action: 'client-send' });
            const avant = etat();

            alice.socket.emit('data', Buffer.concat([Buffer.from('{"action":"secure"}\n'), ligne(bonne)]));
            await vider();

            assert.deepEqual(etat(), avant);
        });
    });

    it('efface les cles et la session a la fermeture', async function () {
        const alice = await clientAuthentifie('alice');
        const canal = alice.socket.canal;

        alice.socket.emit('close');

        assert.equal(alice.socket.canal, null);
        assert.ok(canal.encryptionKey.every((o) => o === 0));
        assert.equal(sessions.has(alice.socket), false);
    });
});
