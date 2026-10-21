const SQLite3 = require('sqlite3').verbose();
const path = require('path');

const dbpath = path.resolve(__dirname, '../../data/chat.db');

const db = new SQLite3.Database(dbpath, (err) => {
    if (err) {
        console.error(`Erreur lors de la lecture de la base : ${err.message}`);
    } else {
        console.log(`Connexion à la base réussi`);
    }
});

function initDatabase() {
    return new Promise((resolve, reject) => {
        db.exec(
            `PRAGMA foreign_keys = ON;
            CREATE TABLE IF NOT EXISTS users (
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
        db.all(`SELECT id, kind, body, created_at FROM messages WHERE user_id = ?`, [userId], (err, rows) => {
            if (err){
                reject(err);
            } else {
                resolve(rows);
            }
        })
    })
}

module.exports = {
    db,
    initDatabase,
    createUser,
    getUserByName,
    saveMessage,
    getHistory
}