import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    creerOrchestrateur, analyserErreur, estModeleObsolete, lireListeModeles, pauseApresEchecs
} from '../lib/orchestrateur.js';

const silencieux = { log() {}, warn() {} };
const erreur = (status, message = '') => Object.assign(new Error(message || `erreur ${status}`), { status });

/** Faux client : liste de modèles + comportement de generateContent par modèle. */
function fauxClient({ disponibles, reponses = {}, listeEchoue = false }) {
    const appels = [];
    return {
        appels,
        models: {
            list: async () => {
                if (listeEchoue) throw new Error('hors ligne');
                return (async function* () {
                    for (const id of disponibles) yield { name: `models/${id}`, supportedActions: ['generateContent'] };
                    yield { name: 'models/text-embedding-9', supportedActions: ['embedContent'] };
                })();
            },
            generateContent: async ({ model }) => {
                appels.push(model);
                const r = reponses[model];
                const valeur = typeof r === 'function' ? r(appels.filter(m => m === model).length) : r;
                if (valeur instanceof Error) throw valeur;
                return { text: valeur ?? `texte de ${model}` };
            }
        }
    };
}

/** Horloge simulée : attendre() avance le temps au lieu d'attendre vraiment. */
function horloge() {
    let t = 1_000_000;
    const attentes = [];
    return {
        maintenant: () => t,
        attendre: async (ms) => { attentes.push(ms); t += ms; },
        attentes
    };
}

test('modèles obsolètes (1.x et 2.x) écartés', () => {
    assert.ok(estModeleObsolete('gemini-2.5-flash'));
    assert.ok(estModeleObsolete('gemini-2.0-flash-lite'));
    assert.ok(estModeleObsolete('gemini-1.5-pro'));
    assert.ok(!estModeleObsolete('gemini-3.6-flash'));
    assert.ok(!estModeleObsolete('gemini-4-hydrogen'));
    assert.deepEqual(lireListeModeles('gemini-3.8-flash, gemini-2.5-flash,gemini-3.8-flash', []), ['gemini-3.8-flash']);
});

test('classement des erreurs Gemini', () => {
    assert.equal(analyserErreur(erreur(503, 'UNAVAILABLE high demand')).type, 'surcharge');
    const limite = analyserErreur(erreur(429, '{"error":{"code":429,"details":[{"retryDelay":"37s"}]}}'));
    assert.deepEqual(limite, { type: 'limite', attenteMs: 37000 });
    assert.equal(analyserErreur(erreur(429, 'quotaId: GenerateRequestsPerDayPerProjectPerModel-FreeTier')).type, 'quota-jour');
    assert.equal(analyserErreur(erreur(404, 'models/x is not found')).type, 'modele');
    assert.equal(analyserErreur(erreur(400, 'INVALID_ARGUMENT')).type, 'requete');
    assert.equal(analyserErreur(erreur(401, 'API key not valid')).type, 'autre');
    assert.equal(pauseApresEchecs(1), 5000);
    assert.equal(pauseApresEchecs(3), 20000);
    assert.equal(pauseApresEchecs(20), 300000);
});

test('vérification des modèles : ajustement des identifiants et modèles absents ignorés', async () => {
    const ai = fauxClient({ disponibles: ['gemini-3.8-flash-preview-11-2026', 'gemini-3.6-flash', 'gemini-2.5-flash'] });
    const o = creerOrchestrateur({ ai, journal: silencieux, roles: {
        fusion: ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.6-flash']
    } });
    assert.deepEqual(await o.modelesDuRole('fusion'), ['gemini-3.8-flash-preview-11-2026', 'gemini-3.6-flash']);
});

test('liste des modèles indisponible : identifiants configurés utilisés tels quels', async () => {
    const ai = fauxClient({ disponibles: [], listeEchoue: true });
    const o = creerOrchestrateur({ ai, journal: silencieux, roles: { fusion: ['gemini-4-hydrogen', 'gemini-3.6-flash'] } });
    assert.deepEqual(await o.modelesDuRole('fusion'), ['gemini-4-hydrogen', 'gemini-3.6-flash']);
});

test('429 / 503 : bascule immédiate sur le modèle suivant', async () => {
    const h = horloge();
    const ai = fauxClient({
        disponibles: ['a-1', 'b-1', 'c-1'],
        reponses: { 'a-1': erreur(429, 'RESOURCE_EXHAUSTED'), 'b-1': erreur(503, 'UNAVAILABLE') }
    });
    const o = creerOrchestrateur({ ai, journal: silencieux, roles: { r: ['a-1', 'b-1', 'c-1'] }, ...h });
    const r = await o.appeler('r', []);
    assert.deepEqual(r, { texte: 'texte de c-1', modele: 'c-1' });
    assert.deepEqual(ai.appels, ['a-1', 'b-1', 'c-1']);
    assert.deepEqual(h.attentes, []);   // aucune attente : un autre modèle était libre

    // Les modèles limités restent en pause : l'appel suivant va directement au modèle libre.
    await o.appeler('r', []);
    assert.deepEqual(ai.appels.slice(3), ['c-1']);
});

test('tous les modèles saturés : attente (backoff) puis reprise', async () => {
    const h = horloge();
    const ai = fauxClient({
        disponibles: ['a-1', 'b-1'],
        reponses: {
            'a-1': (n) => n < 3 ? erreur(503, 'overloaded') : 'enfin',
            'b-1': erreur(429, '{"retryDelay":"40s"}')
        }
    });
    const vues = [];
    const o = creerOrchestrateur({ ai, journal: silencieux, roles: { r: ['a-1', 'b-1'] }, ...h });
    const r = await o.appeler('r', [], { surAttente: ({ attenteMs }) => vues.push(attenteMs) });
    assert.equal(r.texte, 'enfin');
    assert.equal(r.modele, 'a-1');
    assert.ok(h.attentes.length >= 2);
    assert.deepEqual(vues, h.attentes);
});

test('budget d\'attente dépassé : la dernière erreur est remontée', async () => {
    const h = horloge();
    const ai = fauxClient({ disponibles: ['a-1'], reponses: { 'a-1': erreur(503, 'UNAVAILABLE') } });
    const o = creerOrchestrateur({ ai, journal: silencieux, roles: { r: ['a-1'] }, ...h });
    await assert.rejects(o.appeler('r', [], { maxAttenteMs: 60_000 }), /UNAVAILABLE/);
});

test('modèle refusé par l\'API (404) : écarté pour de bon ; erreur 400 : autre modèle essayé', async () => {
    const ai = fauxClient({
        disponibles: ['a-1', 'b-1', 'c-1'],
        reponses: { 'a-1': erreur(404, 'not found'), 'b-1': erreur(400, 'INVALID_ARGUMENT') }
    });
    const o = creerOrchestrateur({ ai, journal: silencieux, roles: { r: ['a-1', 'b-1', 'c-1'] } });
    assert.equal((await o.appeler('r', [])).modele, 'c-1');
    assert.deepEqual(await o.modelesDuRole('r'), ['b-1', 'c-1']);
});

test('erreur non temporaire (clé invalide) : remontée sans autre essai', async () => {
    const ai = fauxClient({ disponibles: ['a-1', 'b-1'], reponses: { 'a-1': erreur(401, 'API key not valid') } });
    const o = creerOrchestrateur({ ai, journal: silencieux, roles: { r: ['a-1', 'b-1'] } });
    await assert.rejects(o.appeler('r', []), /API key/);
    assert.deepEqual(ai.appels, ['a-1']);
});

test('« eviter » : le modèle de la première passe est essayé en dernier', async () => {
    const ai = fauxClient({ disponibles: ['a-1', 'b-1'] });
    const o = creerOrchestrateur({ ai, journal: silencieux, roles: { r: ['a-1', 'b-1'] } });
    assert.equal((await o.appeler('r', [], { eviter: 'a-1' })).modele, 'b-1');
});

test('annulation : l\'appel s\'arrête', async () => {
    const ai = fauxClient({ disponibles: ['a-1'] });
    const o = creerOrchestrateur({ ai, journal: silencieux, roles: { r: ['a-1'] } });
    const c = new AbortController();
    c.abort(new Error('annulé'));
    await assert.rejects(o.appeler('r', [], { signal: c.signal }), /annulé/);
});
