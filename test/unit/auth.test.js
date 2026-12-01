const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const bcrypt = require('bcrypt');
const sinon = require('sinon');
const database = require('../../src/server/database');
const auth = require('../../src/server/auth');

const ECHEC_GENERIQUE = { error: 'Identifiant ou mot de passe incorrect', code: 'AUTH_FAILED' };

describe('auth (base SQLite temporaire)', function () {
    // bcrypt avec un cout de 12 prend plusieurs centaines de ms par appel
    this.timeout(10000);

    let dossier;
    let fichier;

    beforeEach(async function () {
        // Jamais data/chat.db : une base neuve pour chaque test
        dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-test-'));
        fichier = path.join(dossier, 'test.db');
        await database.open(fichier);
        await database.initDatabase();
    });

    afterEach(async function () {
        sinon.restore();
        await database.close();
        fs.rmSync(dossier, { recursive: true, force: true });
    });

    describe('register', function () {
        it('cree le compte et renvoie son id et son nom', async function () {
            const res = await auth.register('alice', 'secret123');

            assert.deepEqual(res, { success: true, code: 'REGISTER_OK', user: { id: 1, name: 'alice' } });
        });

        it('stocke le mot de passe hache avec bcrypt, jamais en clair', async function () {
            await auth.register('alice', 'secret123');

            const ligne = await database.getUserByName('alice');
            assert.notEqual(ligne.password_hash, 'secret123');
            assert.match(ligne.password_hash, /^\$2b\$12\$/);
            assert.equal(await bcrypt.compare('secret123', ligne.password_hash), true);
        });

        it('donne un id different a chaque compte', async function () {
            const alice = await auth.register('alice', 'secret123');
            const bob = await auth.register('bob', 'motdepasse');

            assert.deepEqual(bob, { success: true, code: 'REGISTER_OK', user: { id: 2, name: 'bob' } });
            assert.notEqual(alice.user.id, bob.user.id);
        });

        it('nettoie les espaces autour du nom', async function () {
            const res = await auth.register('  carol  ', 'secret123');

            assert.deepEqual(res, { success: true, code: 'REGISTER_OK', user: { id: 1, name: 'carol' } });
        });

        it('refuse un nom deja pris sans modifier le compte existant', async function () {
            await auth.register('alice', 'secret123');
            const avant = await database.getUserByName('alice');

            const res = await auth.register('alice', 'autre-mot');

            assert.deepEqual(res, { error: "Ce nom d'utilisateur est déjà utilisé", code: 'NAME_TAKEN' });
            assert.deepEqual(await database.getUserByName('alice'), avant);
        });

        const refus = [
            { nom: 'al', mdp: 'secret123', erreur: 'Le pseudo doit comporter entre 3 et 20 caractères' },
            { nom: 'a'.repeat(21), mdp: 'secret123', erreur: 'Le pseudo doit comporter entre 3 et 20 caractères' },
            { nom: '   ', mdp: 'secret123', erreur: 'Le pseudo doit comporter entre 3 et 20 caractères' },
            { nom: undefined, mdp: 'secret123', erreur: 'Le pseudo doit comporter entre 3 et 20 caractères' },
            { nom: 'david', mdp: 'abc', erreur: 'Le mot de passe doit comporter au moins 4 caractères' },
            { nom: 'david', mdp: '', erreur: 'Le mot de passe doit comporter au moins 4 caractères' },
            { nom: 'david', mdp: undefined, erreur: 'Le mot de passe doit comporter au moins 4 caractères' }
        ];

        for (const { nom, mdp, erreur } of refus) {
            it(`refuse nom=${JSON.stringify(nom)} / mdp=${JSON.stringify(mdp)} sans rien creer`, async function () {
                const res = await auth.register(nom, mdp);

                assert.deepEqual(res, { error: erreur, code: 'INVALID_INPUT' });
                assert.equal(await database.getUserByName((nom || '').trim()), undefined);
            });
        }
    });

    describe('authenticate', function () {
        let alice;

        beforeEach(async function () {
            alice = await auth.register('alice', 'secret123');
        });

        it('accepte les bons identifiants et renvoie l id du compte', async function () {
            const res = await auth.authenticate('alice', 'secret123');

            assert.deepEqual(res, { success: true, code: 'AUTH_OK', user: { id: alice.user.id, name: 'alice' } });
        });

        it('identifie le bon compte parmi plusieurs', async function () {
            const bob = await auth.register('bob', 'motdepasse');

            const res = await auth.authenticate('bob', 'motdepasse');

            assert.deepEqual(res, { success: true, code: 'AUTH_OK', user: { id: bob.user.id, name: 'bob' } });
        });

        it('refuse un mauvais mot de passe avec l echec generique', async function () {
            assert.deepEqual(await auth.authenticate('alice', 'mauvais'), ECHEC_GENERIQUE);
        });

        it('refuse un nom inconnu avec exactement le meme echec', async function () {
            const nomInconnu = await auth.authenticate('vincent', 'secret123');
            const mauvaisMdp = await auth.authenticate('alice', 'mauvais');

            assert.deepEqual(nomInconnu, ECHEC_GENERIQUE);
            assert.deepEqual(nomInconnu, mauvaisMdp);
        });

        it('refuse un mot de passe vide', async function () {
            assert.deepEqual(await auth.authenticate('alice', ''), ECHEC_GENERIQUE);
        });

        it('refuse le mot de passe d un autre compte', async function () {
            await auth.register('bob', 'motdepasse');

            assert.deepEqual(await auth.authenticate('alice', 'motdepasse'), ECHEC_GENERIQUE);
        });
    });

    describe('persistance', function () {
        it('le compte existe toujours apres un redemarrage (fermeture puis reouverture)', async function () {
            const alice = await auth.register('alice', 'secret123');

            await database.close();
            await database.open(fichier);
            await database.initDatabase();

            assert.deepEqual(await auth.authenticate('alice', 'secret123'), {
                success: true,
                code: 'AUTH_OK',
                user: { id: alice.user.id, name: 'alice' }
            });
        });
    });

    describe('messages et cles etrangeres', function () {
        it('enregistre et relit l historique d un utilisateur', async function () {
            const alice = await auth.register('alice', 'secret123');

            await database.saveMessage(alice.user.id, 'broadcast', 'hello world');
            await database.saveMessage(alice.user.id, 'private', 'salut david');

            const historique = await database.getHistory(alice.user.id);
            assert.deepEqual(
                historique.map(({ kind, body }) => ({ kind, body })),
                [
                    { kind: 'broadcast', body: 'hello world' },
                    { kind: 'private', body: 'salut david' }
                ]
            );
        });

        it('refuse un message pour un utilisateur inexistant', async function () {
            await assert.rejects(database.saveMessage(999, 'broadcast', 'hello'), /FOREIGN KEY/);
        });

        it('traite une injection SQL comme un simple nom', async function () {
            await auth.register('alice', 'secret123');

            assert.deepEqual(await auth.authenticate("' OR '1'='1", 'secret123'), ECHEC_GENERIQUE);
        });
    });

    describe('avec des fakes Sinon (dependance base de donnees remplacee)', function () {
        it('n appelle pas bcrypt.compare quand le nom est inconnu', async function () {
            sinon.replace(database, 'getUserByName', sinon.fake.resolves(undefined));
            const compare = sinon.fake.resolves(true);
            sinon.replace(bcrypt, 'compare', compare);

            const res = await auth.authenticate('vincent', 'secret123');

            assert.deepEqual(res, ECHEC_GENERIQUE);
            assert.equal(compare.callCount, 0);
        });

        it('compare le candidat au hash lu en base', async function () {
            const ligne = { id: 7, name: 'zoe', password_hash: '$2b$12$fauxhash' };
            sinon.replace(database, 'getUserByName', sinon.fake.resolves(ligne));
            const compare = sinon.fake.resolves(true);
            sinon.replace(bcrypt, 'compare', compare);

            const res = await auth.authenticate('zoe', 'candidat');

            assert.deepEqual(res, { success: true, code: 'AUTH_OK', user: { id: 7, name: 'zoe' } });
            assert.deepEqual(compare.firstCall.args, ['candidat', '$2b$12$fauxhash']);
        });

        it('transmet a la base le nom nettoye et un hash, pas le mot de passe', async function () {
            const createUser = sinon.fake.resolves({ id: 3, name: 'zoe' });
            sinon.replace(database, 'createUser', createUser);

            const res = await auth.register(' zoe ', 'secret123');

            assert.deepEqual(res, { success: true, code: 'REGISTER_OK', user: { id: 3, name: 'zoe' } });
            const [nom, hash] = createUser.firstCall.args;
            assert.equal(nom, 'zoe');
            assert.notEqual(hash, 'secret123');
            // Limite : ce test ne prouve pas l'ecriture reelle en base (voir les tests SQLite ci-dessus)
        });

        it('remonte une erreur de base inattendue au lieu de la renvoyer au client', async function () {
            sinon.replace(database, 'createUser', sinon.fake.rejects(new Error('SQLITE_BUSY: database is locked')));

            await assert.rejects(auth.register('zoe', 'secret123'), /SQLITE_BUSY/);
        });
    });
});
