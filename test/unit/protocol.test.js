const assert = require('node:assert/strict');
const { MAX_MESSAGE_BYTES, createDecoder, parseMessage } = require('../../src/common/protocol');

// Encode un objet comme sendJson avant l'ecriture sur la socket.
function encoder(obj) {
    return Buffer.from(JSON.stringify(obj) + '\n', 'utf8');
}

describe('protocol', function () {
    describe('createDecoder', function () {
        const message = { sender: 'alice', dest: 'david', msg: 'hello world', action: 'client-send' };

        it('restitue un message recu entier', function () {
            const decoder = createDecoder();

            assert.deepEqual(decoder.push(encoder(message)), [JSON.stringify(message)]);
        });

        it('attend la fin d un message coupe en deux', function () {
            const decoder = createDecoder();
            const octets = encoder(message);

            assert.deepEqual(decoder.push(octets.subarray(0, 2)), []);
            assert.deepEqual(decoder.push(octets.subarray(2)), [JSON.stringify(message)]);
        });

        it('separe deux messages recus ensemble, dans l ordre', function () {
            const decoder = createDecoder();
            const autre = { name: 'alice', action: 'groups' };

            const lignes = decoder.push(Buffer.concat([encoder(message), encoder(autre)]));

            assert.deepEqual(lignes, [JSON.stringify(message), JSON.stringify(autre)]);
        });

        it('reconstitue un caractere UTF-8 coupe entre deux morceaux', function () {
            const decoder = createDecoder();
            const accentue = { sender: 'élodie', msg: 'café ☕', action: 'client-broadcast' };
            const octets = encoder(accentue);
            const coupure = octets.indexOf(0xc3) + 1; // au milieu du « é »

            const lignes = [
                ...decoder.push(octets.subarray(0, coupure)),
                ...decoder.push(octets.subarray(coupure))
            ];

            assert.deepEqual(lignes.map(JSON.parse), [accentue]);
        });

        it('accepte un message de exactement la taille maximale', function () {
            const decoder = createDecoder(10);

            assert.deepEqual(decoder.push(Buffer.from('0123456789\n')), ['0123456789']);
        });

        it('refuse un fragment incomplet qui depasse la taille maximale', function () {
            const decoder = createDecoder(10);

            assert.throws(() => decoder.push(Buffer.from('01234567890')), { message: 'MESSAGE_TOO_LARGE' });
        });

        it('refuse une ligne complete qui depasse la taille maximale', function () {
            const decoder = createDecoder(10);

            assert.throws(() => decoder.push(Buffer.from('01234567890\n')), { message: 'MESSAGE_TOO_LARGE' });
        });

        it('fixe la limite par defaut a 64 Kio', function () {
            assert.equal(MAX_MESSAGE_BYTES, 64 * 1024);
        });
    });

    describe('parseMessage', function () {
        it('renvoie l objet d un JSON valide', function () {
            assert.deepEqual(parseMessage('{"action":"groups","name":"alice"}'), { action: 'groups', name: 'alice' });
        });

        for (const ligne of ['{"action":', 'pas du json', 'null', '42', '"texte"', '[1,2]']) {
            it(`renvoie null pour ${ligne}`, function () {
                assert.equal(parseMessage(ligne), null);
            });
        }
    });
});
