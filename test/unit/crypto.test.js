const assert = require('node:assert/strict');
const nodeCrypto = require('node:crypto');
const sinon = require('sinon');
const c = require('../../src/common/crypto');

// Deux participants qui negocient comme le client et le serveur.
function negocier() {
    const client = c.creerParticipant();
    const serveur = c.creerParticipant();
    const clesClient = c.deriverCles(client.ecdh, serveur.publicKey, client.nonce, serveur.nonce);
    const clesServeur = c.deriverCles(serveur.ecdh, client.publicKey, client.nonce, serveur.nonce);
    return { client, serveur, clesClient, clesServeur };
}

// Canaux appaires : envoi cote client, reception cote serveur.
function canaux() {
    const { clesClient, clesServeur } = negocier();
    return { envoi: c.creerCanal(clesClient), reception: c.creerCanal(clesServeur) };
}

const requete = { sender: 'alice', dest: 'david', msg: 'hello world', action: 'client-send' };

// Modifie un octet d'un champ base64 et renvoie la nouvelle valeur.
function alterer(base64) {
    const octets = Buffer.from(base64, 'base64');
    octets[0] ^= 0x01;
    return octets.toString('base64');
}

describe('crypto (canal protege)', function () {
    afterEach(function () {
        sinon.restore();
    });

    describe('TP 07 : negociation ECDH et HKDF', function () {
        it('les deux participants calculent les memes cles sans les transmettre', function () {
            const { clesClient, clesServeur } = negocier();

            assert.equal(clesClient.encryptionKey.length, 32);
            assert.equal(clesClient.macKey.length, 32);
            assert.ok(clesClient.encryptionKey.equals(clesServeur.encryptionKey));
            assert.ok(clesClient.macKey.equals(clesServeur.macKey));
            assert.ok(!clesClient.encryptionKey.equals(clesClient.macKey));
        });

        it('cree une paire et un nonce differents pour chaque connexion', function () {
            const a = c.creerParticipant();
            const b = c.creerParticipant();

            assert.equal(a.publicKey.length, c.PUBLIC_KEY_BYTES);
            assert.equal(a.nonce.length, c.NONCE_BYTES);
            assert.ok(!a.publicKey.equals(b.publicKey));
            assert.ok(!a.nonce.equals(b.nonce));
        });

        it('l ordre des nonces fait partie du contrat', function () {
            const client = c.creerParticipant();
            const serveur = c.creerParticipant();

            const bon = c.deriverCles(client.ecdh, serveur.publicKey, client.nonce, serveur.nonce);
            const inverse = c.deriverCles(serveur.ecdh, client.publicKey, serveur.nonce, client.nonce);

            assert.ok(!bon.encryptionKey.equals(inverse.encryptionKey));
        });

        it('suit HKDF-SHA-256 avec le contexte messagerie-tcp-v1', function () {
            const client = c.creerParticipant();
            const serveur = c.creerParticipant();
            const secret = client.ecdh.computeSecret(serveur.publicKey);
            const attendu = Buffer.from(nodeCrypto.hkdfSync(
                'sha256', secret, Buffer.concat([client.nonce, serveur.nonce]), Buffer.from('messagerie-tcp-v1'), 64
            ));

            const cles = c.deriverCles(client.ecdh, serveur.publicKey, client.nonce, serveur.nonce);

            assert.ok(cles.encryptionKey.equals(attendu.subarray(0, 32)));
            assert.ok(cles.macKey.equals(attendu.subarray(32, 64)));
        });

        it('messageCle puis lireCle restituent la cle et le nonce', function () {
            const p = c.creerParticipant();
            const msg = c.messageCle('client-key', 'clientNonce', p);

            assert.deepEqual(Object.keys(msg).sort(), ['action', 'clientNonce', 'curve', 'publicKey']);
            assert.equal(msg.curve, 'prime256v1');
            const lu = c.lireCle(msg, 'client-key', 'clientNonce');
            assert.ok(lu.publicKey.equals(p.publicKey));
            assert.ok(lu.nonce.equals(p.nonce));
        });

        const p = c.creerParticipant();
        const valide = c.messageCle('client-key', 'clientNonce', p);
        const invalides = {
            'une autre action': { ...valide, action: 'server-key' },
            'une autre courbe': { ...valide, curve: 'secp384r1' },
            'une cle absente': { ...valide, publicKey: undefined },
            'une cle qui n est pas du base64': { ...valide, publicKey: '***' },
            'une cle trop courte': { ...valide, publicKey: p.publicKey.subarray(0, 33).toString('base64') },
            'une cle compressee (pas 0x04)': { ...valide, publicKey: Buffer.concat([Buffer.from([0x02]), p.publicKey.subarray(1)]).toString('base64') },
            'un nonce trop court': { ...valide, clientNonce: Buffer.alloc(16).toString('base64') },
            'un nonce absent': { ...valide, clientNonce: undefined },
            'un message null': null
        };
        for (const [cas, msg] of Object.entries(invalides)) {
            it(`lireCle refuse ${cas}`, function () {
                assert.equal(c.lireCle(msg, 'client-key', 'clientNonce'), null);
            });
        }

        it('deriverCles leve une erreur pour un point hors de la courbe', function () {
            const client = c.creerParticipant();
            const horsCourbe = Buffer.concat([Buffer.from([0x04]), Buffer.alloc(64, 1)]);

            assert.throws(() => c.deriverCles(client.ecdh, horsCourbe, client.nonce, client.nonce));
        });

        it('effacerCanal remet les cles a zero', function () {
            const canal = c.creerCanal(negocier().clesClient);

            c.effacerCanal(canal);

            assert.ok(canal.encryptionKey.every((o) => o === 0));
            assert.ok(canal.macKey.every((o) => o === 0));
        });
    });

    describe('TP 08 : enveloppe chiffree et authentifiee', function () {
        it('aller-retour : l objet retrouve est exactement celui de depart', function () {
            const { envoi, reception } = canaux();

            const enveloppe = c.proteger(envoi, requete);

            assert.deepEqual(Object.keys(enveloppe), ['action', 'version', 'sequence', 'iv', 'ciphertext', 'mac']);
            assert.equal(enveloppe.action, 'secure');
            assert.equal(enveloppe.version, 1);
            assert.equal(enveloppe.sequence, 1);
            assert.deepEqual(JSON.parse(c.ouvrir(reception, enveloppe)), requete);
        });

        it('le texte de la requete n apparait pas dans l enveloppe', function () {
            const { envoi } = canaux();

            const texte = JSON.stringify(c.proteger(envoi, { action: 'auth', name: 'alice', password: 'mot-de-passe-fictif' }));

            assert.ok(!texte.includes('mot-de-passe-fictif'));
            assert.ok(!texte.includes('alice'));
        });

        it('deux messages identiques donnent des IV et des chiffres differents', function () {
            const { envoi } = canaux();

            const a = c.proteger(envoi, requete);
            const b = c.proteger(envoi, requete);

            assert.notEqual(a.iv, b.iv);
            assert.notEqual(a.ciphertext, b.ciphertext);
        });

        it('demande un nouvel IV aleatoire de 16 octets a chaque envoi', function () {
            const { envoi } = canaux();
            const randomBytes = sinon.spy(nodeCrypto, 'randomBytes');

            c.proteger(envoi, requete);
            c.proteger(envoi, requete);

            assert.deepEqual(randomBytes.getCalls().map((appel) => appel.args[0]), [16, 16]);
        });

        for (const champ of ['iv', 'ciphertext', 'mac']) {
            it(`refuse une enveloppe dont le champ ${champ} est altere`, function () {
                const { envoi, reception } = canaux();
                const enveloppe = c.proteger(envoi, requete);

                assert.equal(c.ouvrir(reception, { ...enveloppe, [champ]: alterer(enveloppe[champ]) }), null);
                assert.equal(reception.sequenceRecue, 0);
            });
        }

        const formats = {
            'version modifiee': { version: 2 },
            'action modifiee': { action: 'client-send' },
            'sequence non entiere': { sequence: 1.5 },
            'sequence en texte': { sequence: '1' },
            'IV trop court': { iv: Buffer.alloc(8).toString('base64') },
            'HMAC trop court': { mac: Buffer.alloc(16).toString('base64') },
            'chiffre vide': { ciphertext: '' },
            'chiffre de taille non multiple de 16': { ciphertext: Buffer.alloc(15).toString('base64') },
            'IV qui n est pas du base64': { iv: 'pas du base64 !' }
        };
        for (const [cas, modif] of Object.entries(formats)) {
            it(`refuse une enveloppe avec ${cas}`, function () {
                const { envoi, reception } = canaux();
                const enveloppe = c.proteger(envoi, requete);

                assert.equal(c.ouvrir(reception, { ...enveloppe, ...modif }), null);
            });
        }

        it('refuse une enveloppe protegee avec d autres cles', function () {
            const { envoi } = canaux();
            const { reception } = canaux();

            assert.equal(c.ouvrir(reception, c.proteger(envoi, requete)), null);
        });

        it('verifie le HMAC avec timingSafeEqual avant de dechiffrer', function () {
            const { envoi, reception } = canaux();
            const enveloppe = c.proteger(envoi, requete);
            const timingSafeEqual = sinon.spy(nodeCrypto, 'timingSafeEqual');
            const createDecipheriv = sinon.spy(nodeCrypto, 'createDecipheriv');

            c.ouvrir(reception, { ...enveloppe, mac: alterer(enveloppe.mac) });

            assert.equal(timingSafeEqual.callCount, 1);
            assert.equal(createDecipheriv.callCount, 0);
        });
    });

    describe('TP 09 : sequences et rejeu', function () {
        it('chaque sens numerote ses enveloppes a partir de 1', function () {
            const { envoi } = canaux();

            assert.deepEqual([1, 2, 3].map(() => c.proteger(envoi, requete).sequence), [1, 2, 3]);
        });

        it('refuse le rejeu d une enveloppe deja acceptee', function () {
            const { envoi, reception } = canaux();
            const enveloppe = c.proteger(envoi, requete);

            assert.notEqual(c.ouvrir(reception, enveloppe), null);
            assert.equal(c.ouvrir(reception, enveloppe), null);
            assert.equal(reception.sequenceRecue, 1);
        });

        it('refuse une enveloppe plus ancienne que la derniere acceptee', function () {
            const { envoi, reception } = canaux();
            const premiere = c.proteger(envoi, requete);
            const seconde = c.proteger(envoi, requete);

            c.ouvrir(reception, premiere);
            c.ouvrir(reception, seconde);

            assert.equal(c.ouvrir(reception, premiere), null);
        });

        it('refuse un saut de sequence (message supprime)', function () {
            const { envoi, reception } = canaux();
            c.proteger(envoi, requete); // supprimee en route
            const seconde = c.proteger(envoi, requete);

            assert.equal(c.ouvrir(reception, seconde), null);
            assert.equal(reception.sequenceRecue, 0);
        });

        it('refuse de changer le numero de sequence, meme vers le bon', function () {
            const { envoi, reception } = canaux();
            c.proteger(envoi, requete);
            const seconde = c.proteger(envoi, requete);

            assert.equal(c.ouvrir(reception, { ...seconde, sequence: 1 }), null);
        });

        it('refuse d envoyer au-dela de la sequence maximale', function () {
            const { envoi } = canaux();
            envoi.sequenceEnvoi = c.MAX_SEQUENCE;

            assert.throws(() => c.proteger(envoi, requete), { message: 'SEQUENCE_EXHAUSTED' });
        });

        it('refuse une sequence au-dela de 4 octets', function () {
            const { envoi, reception } = canaux();
            const enveloppe = c.proteger(envoi, requete);
            reception.sequenceRecue = c.MAX_SEQUENCE;

            assert.equal(c.ouvrir(reception, { ...enveloppe, sequence: c.MAX_SEQUENCE + 1 }), null);
        });
    });
});
