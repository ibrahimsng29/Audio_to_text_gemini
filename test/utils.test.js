import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    MODES, normaliserEmail, validerMotDePasse, analyserDestinataires, nettoyerTitre, validerTexte,
    extensionPourMime, estMimeAutorise, mimeDeBase, estErreurTemporaire, delaiReessai,
    delaiReessaiPatient, estModeleIntrouvable,
    retirerEmojis, estMajoritairementArabe, LIMITES
} from '../lib/utils.js';

test('tous les modes du menu ont un prompt', () => {
    for (const mode of ['resume', 'cours', 'reunion', 'bullet', 'todo', 'brut']) {
        assert.ok(MODES[mode], `mode ${mode} manquant`);
    }
});

test('normaliserEmail', () => {
    assert.equal(normaliserEmail('  Jean.Dupont@Exemple.FR '), 'jean.dupont@exemple.fr');
    assert.equal(normaliserEmail('pas-un-email'), null);
    assert.equal(normaliserEmail({ $ne: null }), null);   // injection NoSQL
    assert.equal(normaliserEmail('a@b'), null);
});

test('validerMotDePasse', () => {
    assert.equal(validerMotDePasse('12345678'), null);
    assert.match(validerMotDePasse('court'), /au moins/);
    assert.ok(validerMotDePasse({ $gt: '' }));
    assert.ok(validerMotDePasse('x'.repeat(200)));
});

test('analyserDestinataires', () => {
    assert.deepEqual(analyserDestinataires('a@x.fr; B@x.fr, a@x.fr').emails, ['a@x.fr', 'b@x.fr']);
    assert.ok(analyserDestinataires('a@x.fr, nimporte').erreur);
    assert.ok(analyserDestinataires('').erreur);
    const trop = Array.from({ length: LIMITES.destinatairesMax + 1 }, (_, i) => `u${i}@x.fr`).join(',');
    assert.match(analyserDestinataires(trop).erreur, /Maximum/);
});

test('nettoyerTitre', () => {
    assert.equal(nettoyerTitre('  Réunion\r\nBcc: x@y.z  '), 'Réunion Bcc: x@y.z');
    assert.equal(nettoyerTitre(undefined), 'Enregistrement audio');
    assert.equal(nettoyerTitre('x'.repeat(500)).length, LIMITES.titreMax);
});

test('validerTexte', () => {
    assert.equal(validerTexte('bonjour'), null);
    assert.ok(validerTexte('   '));
    assert.ok(validerTexte(42));
    assert.ok(validerTexte('x'.repeat(LIMITES.texteMax + 1)));
});

test('types MIME', () => {
    assert.equal(mimeDeBase('audio/webm;codecs=opus'), 'audio/webm');
    assert.equal(extensionPourMime('audio/mp4'), '.m4a');
    assert.equal(extensionPourMime('audio/mpeg'), '.mp3');
    assert.ok(estMimeAutorise('video/mp4'));
    assert.ok(!estMimeAutorise('application/pdf'));
});

test('estErreurTemporaire', () => {
    assert.ok(estErreurTemporaire({ status: 503 }));
    assert.ok(estErreurTemporaire({ status: 429 }));
    assert.ok(estErreurTemporaire(new Error('got status: 503 UNAVAILABLE')));
    assert.ok(!estErreurTemporaire({ status: 400, message: 'INVALID_ARGUMENT' }));
    const abandon = new Error('503'); abandon.name = 'AbortError';
    assert.ok(!estErreurTemporaire(abandon));
});

test('delaiReessai croît exponentiellement', () => {
    assert.equal(delaiReessai(0, 0), 1000);
    assert.equal(delaiReessai(2, 0), 4000);
});

test('retirerEmojis et détection de l’arabe', () => {
    assert.equal(retirerEmojis('📚 Notes ✅ ok'), ' Notes ok');
    assert.equal(retirerEmojis('Élève à l’école'), 'Élève à l’école');
    assert.ok(estMajoritairementArabe('مرحبا بكم في الاجتماع'));
    assert.ok(!estMajoritairementArabe('Bonjour à tous'));
});

test('corrigerNombresArabes ne touche que les nombres en contexte arabe', async () => {
    const { corrigerNombresArabes } = await import('../lib/utils.js');
    assert.equal(corrigerNombresArabes('بنسبة 10٪'), 'بنسبة 01٪');
    assert.equal(corrigerNombresArabes('Budget 2026 : ميزانية'), 'Budget 2026 : ميزانية');
    assert.equal(corrigerNombresArabes('2026 ميزانية'), '6202 ميزانية');
});

test('quotas, jetons et variables d’environnement', async () => {
    const { cleQuotaDuJour, hacherJeton, entierEnv, formaterTaille } = await import('../lib/utils.js');
    assert.equal(cleQuotaDuJour('analyses', new Date('2026-11-06T23:59:00Z')), 'analyses:2026-11-06');
    const h = await hacherJeton('abc');
    assert.equal(h.length, 64);
    assert.notEqual(h, 'abc');
    assert.equal(await hacherJeton('abc'), h);
    assert.equal(entierEnv('250', 10), 250);
    assert.equal(entierEnv(undefined, 10), 10);
    assert.equal(entierEnv('-3', 10), 10);
    assert.equal(entierEnv('abc', 10), 10);
    assert.equal(formaterTaille(100 * 1024 * 1024), '100 Mo');
    assert.equal(formaterTaille(5 * 1024 * 1024 * 1024), '5 Go');
    assert.equal(formaterTaille(1.5 * 1024 * 1024 * 1024), '1,5 Go');
});

test('lireCookie', async () => {
    const { lireCookie } = await import('../lib/utils.js');
    assert.equal(lireCookie('a=1; g_etat=abc; b=2', 'g_etat'), 'abc');
    assert.equal(lireCookie('xg_etat=abc', 'g_etat'), null);
    assert.equal(lireCookie(undefined, 'g_etat'), null);
});

test('jeton d’identité Google', async () => {
    const { decoderJwt, profilGoogleValide } = await import('../lib/utils.js');
    const maintenant = Date.parse('2026-11-12T12:00:00Z');
    const contenu = {
        iss: 'https://accounts.google.com', aud: 'mon-client', sub: '1234',
        email: 'Jean@Exemple.fr', email_verified: true, exp: maintenant / 1000 + 600
    };
    const jeton = `x.${Buffer.from(JSON.stringify(contenu)).toString('base64url')}.y`;
    assert.deepEqual(decoderJwt(jeton), contenu);
    assert.equal(decoderJwt('pas-un-jeton'), null);

    assert.deepEqual(profilGoogleValide(contenu, 'mon-client', maintenant), { googleId: '1234', email: 'jean@exemple.fr' });
    assert.equal(profilGoogleValide(contenu, 'autre-client', maintenant), null);            // destiné à une autre application
    assert.equal(profilGoogleValide({ ...contenu, iss: 'https://evil.example' }, 'mon-client', maintenant), null);
    assert.equal(profilGoogleValide({ ...contenu, email_verified: false }, 'mon-client', maintenant), null);
    assert.equal(profilGoogleValide({ ...contenu, exp: maintenant / 1000 - 1 }, 'mon-client', maintenant), null);
    assert.equal(profilGoogleValide(null, 'mon-client', maintenant), null);
});

test('delaiReessaiPatient : de 15 s à 2 min maximum', () => {
    assert.equal(delaiReessaiPatient(0, 0), 15000);
    assert.equal(delaiReessaiPatient(1, 0), 30000);
    assert.equal(delaiReessaiPatient(3, 0), 120000);
    assert.equal(delaiReessaiPatient(9, 0), 120000);
    assert.ok(delaiReessaiPatient(9, 1) <= 125000);
});

test('estModeleIntrouvable', () => {
    assert.ok(estModeleIntrouvable({ status: 404, message: 'models/x is not found' }));
    assert.ok(!estModeleIntrouvable({ status: 503, message: 'UNAVAILABLE' }));
    assert.ok(!estModeleIntrouvable(null));
});
