const bcrypt = require('bcrypt');
const database = require('./database');
const SALT_ROUNDS = 12;

async function register(name, password) {
    const nom = (name || '').trim();
    if (nom.length < 3 || nom.length >20) {
        return { error: 'Le pseudo doit comporter entre 3 et 20 caractères' };
    }

    if (!password || password.length < 4) {
        return { error: 'Le mot de passe doit comporter au moins 4 caractères' };
    }
    const hash = await bcrypt.hash(password, SALT_ROUNDS);

    try {
        const user = await database.createUser(nom, hash);
        return {success : true, user: {id: user.id, name: user.name}};
    } catch (err){
        if (err.message && err.message.includes('UNIQUE')){
            return {error: `Ce nom d'utilisateur est déjà utilisé`};
        } else {
            return {error: err.message};
        }
    }
}

async function authenticate(name, candidatePassword) {
    const nomClean = (name || '').trim();
    const user = await database.getUserByName(nomClean);
    if (!user || !candidatePassword) {
        return {error: 'Identifiant ou mot de passe incorrect'};
    }
    const match = await bcrypt.compare(candidatePassword, user.password_hash);
    if (!match) {
        return {error: 'Identifiant ou mot de passe incorrect'};
    } else {
        return {success: true, user: {id: user.id, name: user.name}};
    }
    
}

module.exports = {
    register,
    authenticate
};