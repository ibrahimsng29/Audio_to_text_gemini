import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    MODES, normaliserEmail, validerMotDePasse, analyserDestinataires, nettoyerTitre, validerTexte,
    extensionPourMime, estMimeAutorise, mimeDeBase, estErreurTemporaire, delaiReessai,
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
    const nonce = 'n-123';
    const contenu = {
        iss: 'https://accounts.google.com', aud: 'mon-client', azp: 'mon-client', sub: '1234', nonce,
        email: 'Jean@Exemple.fr', email_verified: true, iat: maintenant / 1000 - 10, exp: maintenant / 1000 + 600
    };
    const jeton = `x.${Buffer.from(JSON.stringify(contenu)).toString('base64url')}.y`;
    assert.deepEqual(decoderJwt(jeton), contenu);
    assert.equal(decoderJwt('pas-un-jeton'), null);

    const opts = { nonce, maintenant };
    assert.deepEqual(profilGoogleValide(contenu, 'mon-client', opts), { googleId: '1234', email: 'jean@exemple.fr', emailGoogle: false });
    assert.equal(profilGoogleValide(contenu, 'autre-client', opts), null);            // destiné à une autre application
    assert.equal(profilGoogleValide({ ...contenu, azp: 'autre-client' }, 'mon-client', opts), null);
    assert.equal(profilGoogleValide({ ...contenu, iss: 'https://evil.example' }, 'mon-client', opts), null);
    assert.equal(profilGoogleValide({ ...contenu, email_verified: false }, 'mon-client', opts), null);
    assert.equal(profilGoogleValide({ ...contenu, exp: maintenant / 1000 - 3600 }, 'mon-client', opts), null);
    assert.equal(profilGoogleValide({ ...contenu, iat: maintenant / 1000 + 3600 }, 'mon-client', opts), null); // émis dans le futur
    assert.equal(profilGoogleValide(contenu, 'mon-client', { nonce: 'autre', maintenant }), null);              // jeton rejoué
    assert.equal(profilGoogleValide(contenu, 'mon-client', { maintenant }), null);                              // nonce absent
    assert.equal(profilGoogleValide(null, 'mon-client', opts), null);

    // Google fait autorité sur les adresses Gmail et Google Workspace (champ hd).
    assert.equal(profilGoogleValide({ ...contenu, email: 'a@gmail.com' }, 'mon-client', opts).emailGoogle, true);
    assert.equal(profilGoogleValide({ ...contenu, hd: 'exemple.fr' }, 'mon-client', opts).emailGoogle, true);
    assert.equal(profilGoogleValide({ ...contenu, hd: 'autre.fr' }, 'mon-client', opts).emailGoogle, false);
});

test('signature des jetons d’identité (RS256)', async () => {
    const { signatureJwtValide, kidDuJwt } = await import('../lib/utils.js');
    const { generateKeyPairSync, createSign } = await import('crypto');
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const cles = [{ ...publicKey.export({ format: 'jwk' }), kid: 'cle-1', alg: 'RS256', use: 'sig' }];
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const signer = (entete, charge) => {
        const debut = `${b64(entete)}.${b64(charge)}`;
        return `${debut}.${createSign('RSA-SHA256').update(debut).sign(privateKey).toString('base64url')}`;
    };
    const jeton = signer({ alg: 'RS256', kid: 'cle-1' }, { sub: '1' });
    assert.equal(kidDuJwt(jeton), 'cle-1');
    assert.equal(await signatureJwtValide(jeton, cles), true);

    const [h, , sig] = jeton.split('.');
    assert.equal(await signatureJwtValide(`${h}.${b64({ sub: '2' })}.${sig}`, cles), false);          // contenu modifié
    assert.equal(await signatureJwtValide(signer({ alg: 'RS256', kid: 'inconnue' }, { sub: '1' }), cles), false);
    assert.equal(await signatureJwtValide(`${b64({ alg: 'none', kid: 'cle-1' })}.${b64({ sub: '1' })}.`, cles), false);
    assert.equal(await signatureJwtValide('pas-un-jeton', cles), false);
});

test('PKCE (S256)', async () => {
    const { creerPkce } = await import('../lib/utils.js');
    const { createHash } = await import('crypto');
    const { verificateur, defi } = await creerPkce();
    assert.match(verificateur, /^[A-Za-z0-9_-]{43,128}$/);
    assert.equal(defi, createHash('sha256').update(verificateur).digest('base64url'));
});

