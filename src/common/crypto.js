// Canal protege de la partie 3 : ECDH, HKDF, AES-256-CBC et HMAC-SHA-256.
// Protocole pedagogique : il ne remplace pas TLS (pas d'authentification du serveur).
const crypto = require('node:crypto');

const CURVE = 'prime256v1';
const PUBLIC_KEY_BYTES = 65;   // point P-256 non compresse (0x04 | x | y)
const NONCE_BYTES = 32;
const IV_BYTES = 16;
const MAC_BYTES = 32;
const VERSION = 1;
const HKDF_INFO = 'messagerie-tcp-v1';
const MAX_SEQUENCE = 4294967295; // plus grand entier sur 4 octets (2^32 - 1)

// Decode une chaine base64 et verifie sa taille (si elle est donnée), sinon null.
function decoderBase64(valeur, taille) {
    if (typeof valeur !== 'string' || valeur.length === 0) return null;
    const octets = Buffer.from(valeur, 'base64');
    if (taille !== undefined && octets.length !== taille) return null;
    return octets;
}

// Paire ECDH ephemere et nonce aleatoire, propres a une connexion.
function creerParticipant() {
    const ecdh = crypto.createECDH(CURVE);
    const publicKey = ecdh.generateKeys();
    return { ecdh, publicKey, nonce: crypto.randomBytes(NONCE_BYTES) };
}

// Message client-key ou server-key (envoye en clair).
// champNonce vaut 'clientNonce' ou 'serverNonce'.
function messageCle(action, champNonce, participant) {
    const msg = {
        action: action,
        curve: CURVE,
        publicKey: participant.publicKey.toString('base64')
    };
    msg[champNonce] = participant.nonce.toString('base64');
    return msg;
}

// Valide un message client-key ou server-key : action, courbe, encodage et tailles.
// Renvoie { publicKey, nonce } ou null.
function lireCle(msg, action, champNonce) {
    if (!msg || msg.action !== action || msg.curve !== CURVE) return null;
    const publicKey = decoderBase64(msg.publicKey, PUBLIC_KEY_BYTES);
    const nonce = decoderBase64(msg[champNonce], NONCE_BYTES);
    if (!publicKey || publicKey[0] !== 0x04 || !nonce) return null;
    return { publicKey, nonce };
}

// Secret ECDH puis HKDF-SHA-256 : 32 octets pour AES, 32 pour le HMAC.
// Leve une erreur si la cle publique n'est pas un point valide de la courbe.
function deriverCles(ecdh, publicKeyAutre, clientNonce, serverNonce) {
    const secret = ecdh.computeSecret(publicKeyAutre);
    const material = Buffer.from(crypto.hkdfSync(
        'sha256',
        secret,
        Buffer.concat([clientNonce, serverNonce]),
        Buffer.from(HKDF_INFO),
        64
    ));
    secret.fill(0);
    return {
        encryptionKey: material.subarray(0, 32),
        macKey: material.subarray(32, 64)
    };
}

// Etat d'un canal : cles et numeros de sequence de chaque sens.
function creerCanal(cles) {
    return {
        encryptionKey: cles.encryptionKey,
        macKey: cles.macKey,
        sequenceEnvoi: 0,
        sequenceRecue: 0
    };
}

// Efface les cles a la fermeture de la connexion.
function effacerCanal(canal) {
    canal.encryptionKey.fill(0);
    canal.macKey.fill(0);
}

// HMAC sur version (1 octet) | sequence (4 octets big-endian) | IV | chiffre.
function calculerMac(macKey, version, sequence, iv, ciphertext) {
    const entete = Buffer.alloc(5);
    entete.writeUInt8(version, 0);
    entete.writeUInt32BE(sequence, 1);
    return crypto.createHmac('sha256', macKey)
        .update(entete)
        .update(iv)
        .update(ciphertext)
        .digest();
}

// Chiffre un objet du protocole et produit l'enveloppe secure.
function proteger(canal, obj) {
    if (canal.sequenceEnvoi >= MAX_SEQUENCE) {
        throw new Error('SEQUENCE_EXHAUSTED');
    }
    const sequence = canal.sequenceEnvoi + 1;
    const iv = crypto.randomBytes(IV_BYTES);
    const cipher = crypto.createCipheriv('aes-256-cbc', canal.encryptionKey, iv);
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(obj), 'utf8'), cipher.final()]);
    const mac = calculerMac(canal.macKey, VERSION, sequence, iv, ciphertext);
    canal.sequenceEnvoi = sequence;
    return {
        action: 'secure',
        version: VERSION,
        sequence,
        iv: iv.toString('base64'),
        ciphertext: ciphertext.toString('base64'),
        mac: mac.toString('base64')
    };
}

// Verifie puis dechiffre une enveloppe secure : format, tailles, sequence
// (exactement n+1), HMAC, et seulement ensuite dechiffrement.
// Renvoie le texte dechiffre, ou null sans preciser l'etape en echec.
function ouvrir(canal, enveloppe) {
    if (!enveloppe || enveloppe.action !== 'secure' || enveloppe.version !== VERSION) return null;
    if (enveloppe.sequence !== canal.sequenceRecue + 1) return null;
    if (enveloppe.sequence > MAX_SEQUENCE) return null;

    const iv = decoderBase64(enveloppe.iv, IV_BYTES);
    const mac = decoderBase64(enveloppe.mac, MAC_BYTES);
    const ciphertext = decoderBase64(enveloppe.ciphertext);
    if (!iv || !mac || !ciphertext || ciphertext.length % 16 !== 0) return null;

    const attendu = calculerMac(canal.macKey, VERSION, enveloppe.sequence, iv, ciphertext);
    if (!crypto.timingSafeEqual(attendu, mac)) return null;

    let texte;
    try {
        const decipher = crypto.createDecipheriv('aes-256-cbc', canal.encryptionKey, iv);
        texte = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    } catch (err) {
        return null;
    }
    canal.sequenceRecue = enveloppe.sequence;
    return texte;
}

module.exports = {
    CURVE,
    PUBLIC_KEY_BYTES,
    NONCE_BYTES,
    IV_BYTES,
    MAC_BYTES,
    VERSION,
    HKDF_INFO,
    MAX_SEQUENCE,
    creerParticipant,
    messageCle,
    lireCle,
    deriverCles,
    creerCanal,
    effacerCanal,
    proteger,
    ouvrir
};
