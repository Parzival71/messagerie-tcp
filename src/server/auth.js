const bcrypt = require('bcrypt');
const database = require('./database');

// Cout 12 : environ 200 ms par hachage ou verification sur la machine de
// developpement (mesure dans PROTOCOLE.md).
const SALT_ROUNDS = 12;

// Codes publics renvoyes dans auth-result
const CODES = {
    REGISTER_OK: 'REGISTER_OK',
    NAME_TAKEN: 'NAME_TAKEN',
    INVALID_INPUT: 'INVALID_INPUT',
    AUTH_OK: 'AUTH_OK',
    AUTH_FAILED: 'AUTH_FAILED',
    // Compte deja utilise par une autre connexion (regle de la partie 1)
    ALREADY_CONNECTED: 'ALREADY_CONNECTED'
};

const ECHEC_AUTH = { error: 'Identifiant ou mot de passe incorrect', code: CODES.AUTH_FAILED };

async function register(name, password) {
    if (typeof name !== 'string') {
        return { error: 'Le pseudo doit comporter entre 3 et 20 caractères', code: CODES.INVALID_INPUT };
    }
    const nom = name.trim();
    if (nom.length < 3 || nom.length > 20) {
        return { error: 'Le pseudo doit comporter entre 3 et 20 caractères', code: CODES.INVALID_INPUT };
    }

    if (typeof password !== 'string' || password.length < 4) {
        return { error: 'Le mot de passe doit comporter au moins 4 caractères', code: CODES.INVALID_INPUT };
    }
    const hash = await bcrypt.hash(password, SALT_ROUNDS);

    try {
        const user = await database.createUser(nom, hash);
        return { success: true, code: CODES.REGISTER_OK, user: { id: user.id, name: user.name } };
    } catch (err) {
        if (err.message && err.message.includes('UNIQUE')) {
            return { error: `Ce nom d'utilisateur est déjà utilisé`, code: CODES.NAME_TAKEN };
        }
        // Erreur inattendue : remontee a l'appelant, jamais envoyee au client
        throw err;
    }
}

async function authenticate(name, candidatePassword) {
    if (typeof name !== 'string' || typeof candidatePassword !== 'string' || candidatePassword === '') {
        return ECHEC_AUTH;
    }
    const user = await database.getUserByName(name.trim());
    if (!user) {
        return ECHEC_AUTH;
    }
    const match = await bcrypt.compare(candidatePassword, user.password_hash);
    if (!match) {
        return ECHEC_AUTH;
    }
    return { success: true, code: CODES.AUTH_OK, user: { id: user.id, name: user.name } };
}

module.exports = {
    CODES,
    register,
    authenticate
};
