const SQLite3 = require('sqlite3').verbose();
const fs = require('fs');
const path = require('path');

const dbpath = path.resolve(__dirname, '../../data/chat.db');

let db = null;

// Ouvre la base (data/chat.db par defaut, un fichier temporaire dans les tests)
function open(fichier = dbpath) {
    fs.mkdirSync(path.dirname(fichier), { recursive: true });
    return new Promise((resolve, reject) => {
        const connexion = new SQLite3.Database(fichier, (err) => {
            if (err) {
                reject(err);
                return;
            }
            // Les cles etrangeres doivent etre activees a chaque ouverture
            connexion.run('PRAGMA foreign_keys = ON', (err) => {
                if (err) {
                    reject(err);
                } else {
                    db = connexion;
                    resolve();
                }
            });
        });
    });
}

function close() {
    return new Promise((resolve, reject) => {
        if (!db) {
            resolve();
            return;
        }
        db.close((err) => {
            if (err) {
                reject(err);
            } else {
                db = null;
                resolve();
            }
        });
    });
}

function initDatabase() {
    return new Promise((resolve, reject) => {
        db.exec(
            `CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY,
                name TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                );
            CREATE TABLE IF NOT EXISTS messages (
                id INTEGER PRIMARY KEY,
                user_id INTEGER NOT NULL,
                kind TEXT NOT NULL,
                body TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id)
                );
            `
            , (err) => {

            if (err){
                reject(err);
            } else {
                resolve(`Base de données créee avec success`);
            }
        })
    })
}

function createUser(name, password_hash){
    return new Promise((resolve, reject) => {
        db.run(`INSERT INTO users (name, password_hash) VALUES (?,?)`, [name, password_hash], function(err) {
            if (err){
                reject(err);
            } else {
                resolve({ id : this.lastID, name });
            }
        })
    })
}

function getUserByName(name){
    return new Promise((resolve, reject) => {
        db.get(`SELECT * FROM users WHERE name = ?`, [name], (err, row) => {
            if (err){
                reject(err);
            } else {
                resolve(row);
            }
        })
    })
}

function saveMessage(userId, kind, body){
    return new Promise((resolve, reject) => {
        db.run(`INSERT INTO messages (user_id, kind, body) VALUES (?,?,?)`, [userId, kind, body], function(err) {
            if (err){
                reject(err);
            } else {
                resolve({id: this.lastID});
            }
        })
    })
}

function getHistory(userId){
    return new Promise((resolve, reject) => {
        db.all(`SELECT id, kind, body, created_at FROM messages WHERE user_id = ? ORDER BY id`, [userId], (err, rows) => {
            if (err){
                reject(err);
            } else {
                resolve(rows);
            }
        })
    })
}

module.exports = {
    open,
    close,
    initDatabase,
    createUser,
    getUserByName,
    saveMessage,
    getHistory
}
