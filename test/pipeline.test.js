import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import ffmpegPath from 'ffmpeg-static';
import { analyserAudio, consigneFusion, assemblageSimple } from '../lib/pipeline.js';
import { creerOrchestrateur } from '../lib/orchestrateur.js';

const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'pipeline-test-'));
const silencieux = { log() {}, warn() {} };

/** Audio de test : `secondes` de son, en WebM/Opus comme un enregistrement du navigateur. */
function fabriquerAudio(nom, secondes) {
    const chemin = path.join(dossier, nom);
    execFileSync(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `sine=duration=${secondes}`,
        '-c:a', 'libopus', '-b:a', '32k', chemin]);
    return chemin;
}

/** Faux Gemini : API Files (envoi, état PROCESSING puis ACTIVE, suppression) et génération. */
function fauxGemini({ echecs = {} } = {}) {
    const fichiers = new Map();
    const journal = { envois: [], suppressions: [], generations: [] };
    let n = 0;
    return {
        journal,
        fichiers,
        files: {
            upload: async ({ file, config }) => {
                assert.ok(fs.existsSync(file), 'le fichier envoyé existe');
                const name = `files/f${++n}`;
                fichiers.set(name, { name, uri: `https://gemini/${name}`, mimeType: config.mimeType, state: 'PROCESSING', lectures: 0 });
                journal.envois.push({ name, taille: fs.statSync(file).size, mimeType: config.mimeType });
                return { ...fichiers.get(name) };
            },
            get: async ({ name }) => {
                const f = fichiers.get(name);
                if (++f.lectures >= 2) f.state = 'ACTIVE';
                return { ...f };
            },
            delete: async ({ name }) => { journal.suppressions.push(name); fichiers.delete(name); }
        },
        models: {
            list: async () => (async function* () {
                for (const id of ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.5-transcribe', 'gemini-3.6-flash']) {
                    yield { name: `models/${id}`, supportedActions: ['generateContent'] };
                }
            })(),
            generateContent: async ({ model, contents }) => {
                journal.generations.push({ model, contents });
                if (echecs[model]) throw Object.assign(new Error('fusion impossible'), { status: 401 });
                const fichier = contents.find(c => c.fileData);
                if (fichier) {
                    assert.equal(fichiers.get(fichier.fileData.fileUri.replace('https://gemini/', ''))?.state, 'ACTIVE', 'fichier ACTIVE avant génération');
                    return { text: `[00:10] Locuteur 1 : transcription par ${model}` };
                }
                return { text: `DOCUMENT FUSIONNÉ par ${model}` };
            }
        }
    };
}

const decoupage = { dureeSegment: 60, chevauchement: 5, seuil: 90 };   // durées réduites pour le test
const attenteFichier = { intervalle: 1 };

test('audio long : compression, segments, API Files, fusion, nettoyage', async () => {
    const ai = fauxGemini();
    const orchestrateur = creerOrchestrateur({ ai, journal: silencieux });
    const etapes = [];
    const chemin = fabriquerAudio('long.webm', 150);
    const avant = new Set(fs.readdirSync(dossier));

    const r = await analyserAudio({
        ai, orchestrateur, chemin, mimeType: 'audio/webm', mode: 'reunion', dossier,
        progression: (e) => etapes.push(e), decoupage, attenteFichier
    });

    assert.equal(r.texte, 'DOCUMENT FUSIONNÉ par gemini-4-hydrogen');
    assert.equal(r.mode, 'reunion');
    assert.equal(r.segments, 3);
    assert.ok(Math.abs(r.duree - 150) < 1);
    assert.deepEqual(r.modeles.sort(), ['gemini-3.8-flash', 'gemini-4-hydrogen']);

    // 3 segments envoyés en MP3 par l'API Files, tous supprimés ensuite
    assert.equal(ai.journal.envois.length, 3);
    assert.ok(ai.journal.envois.every(e => e.mimeType === 'audio/mp3'));
    assert.deepEqual(ai.journal.suppressions.sort(), ai.journal.envois.map(e => e.name).sort());
    assert.equal(ai.fichiers.size, 0);

    // Fusion : horodatages décalés au début de chaque segment
    const fusion = ai.journal.generations.at(-1).contents[0].text;
    assert.match(fusion, /<segment numero="2" debut="00:01:00" fin="00:02:05">/);
    assert.match(fusion, /\[00:01:10\] Locuteur 1/);
    assert.match(fusion, /chevauchent/);

    // Progression : statuts dans l'ordre, pourcentage croissant
    const statuts = [...new Set(etapes.map(e => e.status))];
    assert.deepEqual(statuts, ['compressing', 'uploading', 'transcribing', 'merging']);
    for (let i = 1; i < etapes.length; i++) assert.ok(etapes[i].progress >= etapes[i - 1].progress);

    // Aucun fichier temporaire laissé sur le disque
    await new Promise(r => setTimeout(r, 50));
    assert.deepEqual(new Set(fs.readdirSync(dossier)), avant);
});

test('haute précision : deux passes par des modèles différents puis arbitrage', async () => {
    const ai = fauxGemini();
    const orchestrateur = creerOrchestrateur({ ai, journal: silencieux });
    const r = await analyserAudio({
        ai, orchestrateur, chemin: fabriquerAudio('hp.webm', 100), mimeType: 'audio/webm', mode: 'brut',
        hautePrecision: true, dossier, decoupage, attenteFichier
    });
    assert.equal(r.segments, 2);
    const passes = ai.journal.generations.filter(g => g.contents.some(c => c.fileData)).map(g => g.model);
    assert.deepEqual(passes, ['gemini-3.8-flash', 'gemini-3.5-transcribe', 'gemini-3.8-flash', 'gemini-3.5-transcribe']);
    const fusion = ai.journal.generations.at(-1);
    assert.equal(fusion.model, 'gemini-4-hydrogen');
    assert.match(fusion.contents[0].text, /version="B"/);
    assert.deepEqual(r.modeles.sort(), ['gemini-3.5-transcribe', 'gemini-3.8-flash', 'gemini-4-hydrogen']);
});

test('audio court : une seule requête, sans fusion', async () => {
    const ai = fauxGemini();
    const orchestrateur = creerOrchestrateur({ ai, journal: silencieux });
    const r = await analyserAudio({
        ai, orchestrateur, chemin: fabriquerAudio('court.webm', 20), mimeType: 'audio/webm', mode: 'resume',
        dossier, decoupage, attenteFichier
    });
    assert.equal(r.segments, 1);
    assert.equal(ai.journal.generations.length, 1);
    assert.match(ai.journal.generations[0].contents[1].text, /résumé/);
    assert.equal(ai.journal.suppressions.length, 1);
});

test('fusion impossible : la transcription assemblée est gardée (mode brut)', async () => {
    const ai = fauxGemini({ echecs: { 'gemini-4-hydrogen': true } });
    const orchestrateur = creerOrchestrateur({ ai, journal: silencieux, roles: {
        transcription: ['gemini-3.8-flash'], renfort: ['gemini-3.5-transcribe'], fusion: ['gemini-4-hydrogen']
    } });
    const r = await analyserAudio({
        ai, orchestrateur, chemin: fabriquerAudio('repli.webm', 100), mimeType: 'audio/webm', mode: 'cours',
        dossier, decoupage, attenteFichier
    });
    assert.equal(r.mode, 'brut');
    assert.match(r.texte, /— Segment 2 \(00:01:00 – /);
    assert.equal(ai.fichiers.size, 0);
});

test('annulation : arrêt et nettoyage des fichiers', async () => {
    const ai = fauxGemini();
    const orchestrateur = creerOrchestrateur({ ai, journal: silencieux });
    const controleur = new AbortController();
    const avant = new Set(fs.readdirSync(dossier));
    const chemin = fabriquerAudio('annule.webm', 100);
    avant.add('annule.webm');
    await assert.rejects(analyserAudio({
        ai, orchestrateur, chemin, mimeType: 'audio/webm', mode: 'brut', dossier, decoupage, attenteFichier,
        signal: controleur.signal,
        progression: (e) => { if (e.status === 'transcribing') controleur.abort(new Error('annulé')); }
    }), /annulé/);
    await new Promise(r => setTimeout(r, 50));
    assert.equal(ai.fichiers.size, 0);
    assert.deepEqual(new Set(fs.readdirSync(dossier)), avant);
});

test('consignes : fusion et assemblage', () => {
    const resultats = [{ debut: 0, fin: 1815, a: 'A1' }, { debut: 1800, fin: 3600, a: 'A2', b: 'B2' }];
    const consigne = consigneFusion(resultats, 'resume', { hautePrecision: true, duree: 3600 });
    assert.match(consigne, /de 1 h/);
    assert.match(consigne, /2 segments/);
    assert.match(consigne, /deux transcriptions indépendantes/);
    assert.match(consigne, /résumé/);
    assert.equal(assemblageSimple([{ debut: 0, fin: 10, a: 'seul' }]), 'seul');
});
