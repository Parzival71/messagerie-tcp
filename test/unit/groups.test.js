const assert = require('node:assert/strict');
const gestionnaireGroupe = require('../../src/server/gestionnaireGroupe');

const { groupes } = gestionnaireGroupe;

// Les dates sont generees a l'execution : on les retire pour comparer le reste.
function sansDate(entrees) {
    return entrees.map(({ date, ...reste }) => reste);
}

// Un refus doit renvoyer l'erreur attendue sans rien modifier dans les groupes.
function verifierRefus(appel, erreur) {
    const avant = structuredClone(groupes);
    assert.deepEqual(appel(), { error: erreur });
    assert.deepEqual(groupes, avant);
}

describe('gestionnaireGroupe', function () {
    beforeEach(function () {
        groupes.clear();
    });

    describe('create', function () {
        it('cree le groupe et la creatrice en devient membre', function () {
            const res = gestionnaireGroupe.create('wob', 'alice');

            assert.deepEqual(res, {
                success: true,
                sender: 'alice',
                msg: 'Le groupe wob a été crée avec succès'
            });
            const grp = groupes.get('wob');
            assert.equal(grp.name, 'wob');
            assert.equal(grp.creator, 'alice');
            assert.deepEqual(grp.members, new Set(['alice']));
            assert.deepEqual(grp.messages, []);
            assert.deepEqual(grp.banned, new Set());
            assert.deepEqual(grp.invitations, new Set());
            assert.deepEqual(sansDate(grp.states), [{ type: 'created', user: 'alice' }]);
        });

        it('fonctionne avec d autres noms', function () {
            gestionnaireGroupe.create('devs', 'bob');

            assert.equal(groupes.get('devs').creator, 'bob');
            assert.deepEqual(groupes.get('devs').members, new Set(['bob']));
        });

        it('refuse un nom vide sans modifier l etat', function () {
            verifierRefus(() => gestionnaireGroupe.create('', 'alice'), 'Veillez renseigner un nom de groupe');
        });

        it('refuse un nom deja pris sans modifier l etat', function () {
            gestionnaireGroupe.create('wob', 'alice');

            verifierRefus(
                () => gestionnaireGroupe.create('wob', 'bob'),
                'Ce nom de groupe existe deja. Veillez le changer'
            );
        });
    });

    describe('list', function () {
        it('renvoie un tableau vide sans groupe', function () {
            assert.deepEqual(gestionnaireGroupe.list(), []);
        });

        it('renvoie le nom de chaque groupe cree', function () {
            gestionnaireGroupe.create('wob', 'alice');
            gestionnaireGroupe.create('devs', 'bob');

            assert.deepEqual(gestionnaireGroupe.list(), ['wob', 'devs']);
        });
    });

    describe('join', function () {
        beforeEach(function () {
            gestionnaireGroupe.create('wob', 'alice');
        });

        it('ajoute le membre et journalise l adhesion', function () {
            const res = gestionnaireGroupe.join('wob', 'david');

            assert.deepEqual(res, { success: true, msg: 'Vous avez rejoint wob' });
            assert.deepEqual(groupes.get('wob').members, new Set(['alice', 'david']));
            assert.deepEqual(sansDate(groupes.get('wob').states), [
                { type: 'created', user: 'alice' },
                { type: 'join', user: 'david' }
            ]);
        });

        it('accepte un utilisateur sans invitation (groupe ouvert)', function () {
            assert.equal(gestionnaireGroupe.join('wob', 'david').success, true);
            assert.deepEqual(groupes.get('wob').invitations, new Set());
        });

        it('consomme l invitation de l utilisateur qui rejoint', function () {
            gestionnaireGroupe.inviteUser('wob', 'alice', 'david');
            gestionnaireGroupe.inviteUser('wob', 'alice', 'carol');

            gestionnaireGroupe.join('wob', 'david');

            assert.deepEqual(groupes.get('wob').members, new Set(['alice', 'david']));
            assert.deepEqual(groupes.get('wob').invitations, new Set(['carol']));
        });

        it('refuse un groupe inexistant sans modifier l etat', function () {
            verifierRefus(() => gestionnaireGroupe.join('inconnu', 'david'), "Le groupe inconnu n'existe pas.");
        });

        it('refuse un membre deja present sans modifier l etat', function () {
            verifierRefus(() => gestionnaireGroupe.join('wob', 'alice'), 'Vous êtes déjà membre');
        });

        it('refuse un utilisateur banni sans modifier l etat', function () {
            gestionnaireGroupe.join('wob', 'david');
            gestionnaireGroupe.banUser('wob', 'alice', 'david', 'spam');

            verifierRefus(() => gestionnaireGroupe.join('wob', 'david'), 'Vous êtes banni de ce groupe');
        });
    });

    describe('getMembers', function () {
        it('renvoie la liste des membres', function () {
            gestionnaireGroupe.create('wob', 'alice');
            gestionnaireGroupe.join('wob', 'david');

            assert.deepEqual(gestionnaireGroupe.getMembers('wob'), {
                success: true,
                group: 'wob',
                members: ['alice', 'david']
            });
        });

        it('refuse un groupe inexistant', function () {
            verifierRefus(() => gestionnaireGroupe.getMembers('inconnu'), "Le groupe inconnu n'existe pas.");
        });
    });

    describe('leave', function () {
        beforeEach(function () {
            gestionnaireGroupe.create('wob', 'alice');
            gestionnaireGroupe.join('wob', 'david');
        });

        it('retire le membre et journalise le depart', function () {
            const res = gestionnaireGroupe.leave('wob', 'david');

            assert.deepEqual(res, { success: true, msg: 'Vous avez quitté wob' });
            assert.deepEqual(groupes.get('wob').members, new Set(['alice']));
            assert.deepEqual(sansDate(groupes.get('wob').states).at(-1), { type: 'leave', user: 'david' });
        });

        it('refuse un groupe inexistant sans modifier l etat', function () {
            verifierRefus(() => gestionnaireGroupe.leave('inconnu', 'david'), "Le groupe inconnu n'existe pas.");
        });

        it('refuse un non-membre sans modifier l etat', function () {
            verifierRefus(() => gestionnaireGroupe.leave('wob', 'carol'), "Vous n'êtes pas membre de ce groupe");
        });
    });

    describe('removeUser', function () {
        it('retire l utilisateur de tous ses groupes', function () {
            gestionnaireGroupe.create('wob', 'alice');
            gestionnaireGroupe.create('devs', 'bob');
            gestionnaireGroupe.join('wob', 'david');
            gestionnaireGroupe.join('devs', 'david');

            gestionnaireGroupe.removeUser('david');

            assert.deepEqual(groupes.get('wob').members, new Set(['alice']));
            assert.deepEqual(groupes.get('devs').members, new Set(['bob']));
        });
    });

    describe('addMessage', function () {
        beforeEach(function () {
            gestionnaireGroupe.create('wob', 'alice');
            gestionnaireGroupe.join('wob', 'david');
        });

        it('enregistre le message et renvoie les destinataires', function () {
            const res = gestionnaireGroupe.addMessage('wob', 'david', 'hello world');

            assert.deepEqual(res, { success: true, members: ['alice', 'david'] });
            assert.deepEqual(sansDate(groupes.get('wob').messages), [
                { sender: 'david', msg: 'hello world' }
            ]);
        });

        it('conserve les messages dans l ordre', function () {
            gestionnaireGroupe.addMessage('wob', 'alice', 'premier');
            gestionnaireGroupe.addMessage('wob', 'david', 'second');

            assert.deepEqual(sansDate(groupes.get('wob').messages), [
                { sender: 'alice', msg: 'premier' },
                { sender: 'david', msg: 'second' }
            ]);
        });

        it('refuse un groupe inexistant sans modifier l etat', function () {
            verifierRefus(() => gestionnaireGroupe.addMessage('inconnu', 'alice', 'hello'), 'Groupe introuvable');
        });

        it('refuse un non-membre sans modifier l etat', function () {
            verifierRefus(
                () => gestionnaireGroupe.addMessage('wob', 'carol', 'hello'),
                'Vous devez être membre pour écrire dans ce groupe'
            );
        });
    });

    describe('getMessages', function () {
        beforeEach(function () {
            gestionnaireGroupe.create('wob', 'alice');
            gestionnaireGroupe.addMessage('wob', 'alice', 'bienvenue');
        });

        it('renvoie l historique a un membre', function () {
            const res = gestionnaireGroupe.getMessages('wob', 'alice');

            assert.equal(res.success, true);
            assert.equal(res.group, 'wob');
            assert.deepEqual(sansDate(res.messages), [{ sender: 'alice', msg: 'bienvenue' }]);
        });

        it('refuse un groupe inexistant', function () {
            verifierRefus(() => gestionnaireGroupe.getMessages('inconnu', 'alice'), 'Groupe introuvable');
        });

        it('refuse un non-membre', function () {
            verifierRefus(
                () => gestionnaireGroupe.getMessages('wob', 'carol'),
                "Vous devez être membre pour consulter l'historique"
            );
        });
    });

    describe('inviteUser', function () {
        beforeEach(function () {
            gestionnaireGroupe.create('wob', 'alice');
        });

        it('enregistre l invitation et la journalise', function () {
            const res = gestionnaireGroupe.inviteUser('wob', 'alice', 'david');

            assert.deepEqual(res, { success: true, group: 'wob', dest: 'david' });
            assert.deepEqual(groupes.get('wob').invitations, new Set(['david']));
            assert.deepEqual(sansDate(groupes.get('wob').states).at(-1), {
                type: 'invite', user: 'alice', dest: 'david'
            });
        });

        it('refuse un groupe inexistant sans modifier l etat', function () {
            verifierRefus(() => gestionnaireGroupe.inviteUser('inconnu', 'alice', 'david'), 'Groupe inconnu introuvable');
        });

        it('refuse une invitation par un non-membre sans modifier l etat', function () {
            verifierRefus(
                () => gestionnaireGroupe.inviteUser('wob', 'carol', 'david'),
                'Vous devez être membre pour inviter une personne'
            );
        });

        it('refuse d inviter un membre sans modifier l etat', function () {
            gestionnaireGroupe.join('wob', 'david');

            verifierRefus(() => gestionnaireGroupe.inviteUser('wob', 'alice', 'david'), 'david est déja membre');
        });

        it('refuse d inviter un banni sans modifier l etat', function () {
            gestionnaireGroupe.join('wob', 'david');
            gestionnaireGroupe.banUser('wob', 'alice', 'david', 'spam');

            verifierRefus(() => gestionnaireGroupe.inviteUser('wob', 'alice', 'david'), 'david est banni de ce groupe');
        });
    });

    describe('kickUser', function () {
        beforeEach(function () {
            gestionnaireGroupe.create('wob', 'alice');
            gestionnaireGroupe.join('wob', 'david');
            gestionnaireGroupe.join('wob', 'carol');
        });

        it('exclut le membre sans le bannir', function () {
            const res = gestionnaireGroupe.kickUser('wob', 'alice', 'david', 'hors sujet');

            assert.deepEqual(res, { success: true, group: 'wob', dest: 'david', reason: 'hors sujet' });
            assert.deepEqual(groupes.get('wob').members, new Set(['alice', 'carol']));
            assert.deepEqual(groupes.get('wob').banned, new Set());
            assert.deepEqual(sansDate(groupes.get('wob').states).at(-1), {
                type: 'kick', user: 'alice', dest: 'david', reason: 'hors sujet'
            });
        });

        it('permet au membre exclu de revenir', function () {
            gestionnaireGroupe.kickUser('wob', 'alice', 'david', 'hors sujet');

            assert.deepEqual(gestionnaireGroupe.join('wob', 'david'), { success: true, msg: 'Vous avez rejoint wob' });
        });

        it('refuse un groupe inexistant sans modifier l etat', function () {
            verifierRefus(
                () => gestionnaireGroupe.kickUser('inconnu', 'alice', 'david', 'raison'),
                'Groupe inconnu introuvable'
            );
        });

        it('refuse une exclusion par un autre que la creatrice sans modifier l etat', function () {
            verifierRefus(
                () => gestionnaireGroupe.kickUser('wob', 'carol', 'david', 'raison'),
                'Seul le créateur peut exclure un membre'
            );
        });

        it('refuse d exclure la creatrice sans modifier l etat', function () {
            verifierRefus(
                () => gestionnaireGroupe.kickUser('wob', 'alice', 'alice', 'raison'),
                'On ne peut pas exclure le créateur du groupe'
            );
        });

        it('refuse d exclure un non-membre sans modifier l etat', function () {
            verifierRefus(
                () => gestionnaireGroupe.kickUser('wob', 'alice', 'zoe', 'raison'),
                "zoe n'est pas un membre actuel du groupe"
            );
        });
    });

    describe('banUser', function () {
        beforeEach(function () {
            gestionnaireGroupe.create('wob', 'alice');
            gestionnaireGroupe.join('wob', 'david');
            gestionnaireGroupe.join('wob', 'carol');
        });

        it('retire le membre et l ajoute aux bannis', function () {
            const res = gestionnaireGroupe.banUser('wob', 'alice', 'david', 'insultes');

            assert.deepEqual(res, { success: true, group: 'wob', dest: 'david', reason: 'insultes' });
            assert.deepEqual(groupes.get('wob').members, new Set(['alice', 'carol']));
            assert.deepEqual(groupes.get('wob').banned, new Set(['david']));
            assert.deepEqual(sansDate(groupes.get('wob').states).at(-1), {
                type: 'ban', user: 'alice', dest: 'david', reason: 'insultes'
            });
        });

        it('refuse un groupe inexistant sans modifier l etat', function () {
            verifierRefus(
                () => gestionnaireGroupe.banUser('inconnu', 'alice', 'david', 'raison'),
                'Groupe inconnu introuvable'
            );
        });

        it('refuse un bannissement par un autre que la creatrice sans modifier l etat', function () {
            verifierRefus(
                () => gestionnaireGroupe.banUser('wob', 'carol', 'david', 'raison'),
                'Seul le créateur peut bannir un membre'
            );
        });

        it('refuse de bannir la creatrice sans modifier l etat', function () {
            verifierRefus(
                () => gestionnaireGroupe.banUser('wob', 'alice', 'alice', 'raison'),
                'On ne peut pas bannir le créateur du groupe'
            );
        });

        it('refuse de bannir un non-membre sans modifier l etat', function () {
            verifierRefus(
                () => gestionnaireGroupe.banUser('wob', 'alice', 'zoe', 'raison'),
                "zoe n'est pas un membre actuel du groupe"
            );
        });
    });

    describe('unbanUser', function () {
        beforeEach(function () {
            gestionnaireGroupe.create('wob', 'alice');
            gestionnaireGroupe.join('wob', 'david');
            gestionnaireGroupe.join('wob', 'carol');
            gestionnaireGroupe.banUser('wob', 'alice', 'david', 'insultes');
        });

        it('retire le bannissement et permet de revenir', function () {
            const res = gestionnaireGroupe.unbanUser('wob', 'alice', 'david');

            assert.deepEqual(res, { success: true, group: 'wob', dest: 'david' });
            assert.deepEqual(groupes.get('wob').banned, new Set());
            assert.deepEqual(sansDate(groupes.get('wob').states).at(-1), {
                type: 'unban', user: 'alice', dest: 'david'
            });
            assert.deepEqual(gestionnaireGroupe.join('wob', 'david'), { success: true, msg: 'Vous avez rejoint wob' });
        });

        it('refuse un groupe inexistant sans modifier l etat', function () {
            verifierRefus(() => gestionnaireGroupe.unbanUser('inconnu', 'alice', 'david'), 'Groupe inconnu introuvable');
        });

        it('refuse un debannissement par un autre que la creatrice sans modifier l etat', function () {
            verifierRefus(
                () => gestionnaireGroupe.unbanUser('wob', 'carol', 'david'),
                'Seul le créateur peut débannir un membre'
            );
        });

        it('refuse de debannir quelqu un qui n est pas banni sans modifier l etat', function () {
            verifierRefus(() => gestionnaireGroupe.unbanUser('wob', 'alice', 'carol'), "carol n'est pas banni");
        });
    });

    describe('getStates', function () {
        beforeEach(function () {
            gestionnaireGroupe.create('wob', 'alice');
            gestionnaireGroupe.join('wob', 'david');
        });

        it('renvoie le journal des evenements a un membre', function () {
            const res = gestionnaireGroupe.getStates('wob', 'david');

            assert.equal(res.success, true);
            assert.equal(res.group, 'wob');
            assert.deepEqual(sansDate(res.states), [
                { type: 'created', user: 'alice' },
                { type: 'join', user: 'david' }
            ]);
        });

        it('refuse un groupe inexistant', function () {
            verifierRefus(() => gestionnaireGroupe.getStates('inconnu', 'alice'), 'Groupe inconnu introuvable');
        });

        it('refuse un non-membre', function () {
            verifierRefus(
                () => gestionnaireGroupe.getStates('wob', 'carol'),
                'Vous devez être membre pour consulter les états'
            );
        });
    });
});
