import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import ffmpegPath from 'ffmpeg-static';
import { convertirPourGemini, decouperAvecChevauchement, decalerHorodatages, dureeAudio, MIME_CONVERTI } from '../lib/audio.js';

const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'audio-test-'));
const fabriquer = (nom, args) => {
    const chemin = path.join(dossier, nom);
    execFileSync(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', ...args, chemin]);
    return chemin;
};
/** Infos du flux audio d'un fichier, lues dans la sortie de « ffmpeg -i ». */
const infos = (chemin) => {
    try { execFileSync(ffmpegPath, ['-hide_banner', '-i', chemin], { stdio: ['ignore', 'ignore', 'pipe'] }); }
    catch (e) { return e.stderr.toString(); }
    return '';
};

test('WebM/Opus du navigateur → MP3 mono 16 kHz', async () => {
    // 10 minutes de son, comme un enregistrement fait dans le navigateur
    const webm = fabriquer('enregistrement.webm', ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=600', '-ac', '2', '-c:a', 'libopus', '-b:a', '64k']);
    const mp3 = await convertirPourGemini(webm, dossier);
    assert.ok(mp3 && fs.existsSync(mp3));
    assert.equal(MIME_CONVERTI, 'audio/mp3');
    const i = infos(mp3);
    assert.match(i, /Audio: mp3/);
    assert.match(i, /16000 Hz, mono/);
    assert.match(i, /Duration: 00:10:00/);
    // 32 kbit/s : environ 2,3 Mo pour 10 minutes (une heure ≈ 14 Mo)
    assert.ok(fs.statSync(mp3).size < 2.5 * 1024 * 1024);
    assert.equal(Math.round(await dureeAudio(mp3)), 600);
});

test('vidéo MP4 → seule la piste audio est gardée', async () => {
    const mp4 = fabriquer('video.mp4', ['-f', 'lavfi', '-i', 'color=c=blue:s=320x240:d=3', '-f', 'lavfi', '-i', 'sine=duration=3', '-shortest', '-c:v', 'mpeg4', '-c:a', 'aac']);
    const mp3 = await convertirPourGemini(mp4, dossier);
    const i = infos(mp3);
    assert.match(i, /Audio: mp3/);
    assert.doesNotMatch(i, /Video:/);
});

test('fichier illisible → null (le fichier d\'origine sera envoyé)', async () => {
    const faux = path.join(dossier, 'faux.webm');
    fs.writeFileSync(faux, 'ceci n\'est pas un audio');
    const erreurs = console.error; console.error = () => {};
    try { assert.equal(await convertirPourGemini(faux, dossier), null); }
    finally { console.error = erreurs; }
});

test('annulation → ffmpeg arrêté, promesse rejetée, pas de fichier laissé', async () => {
    const long = fabriquer('long.wav', ['-f', 'lavfi', '-i', 'sine=duration=1800', '-ar', '48000']);
    const avant = fs.readdirSync(dossier).filter(f => f.startsWith('gemini-')).length;
    const controleur = new AbortController();
    const promesse = convertirPourGemini(long, dossier, controleur.signal);
    setTimeout(() => controleur.abort(new Error('annulé')), 50);
    await assert.rejects(promesse);
    await new Promise(r => setTimeout(r, 100));
    assert.equal(fs.readdirSync(dossier).filter(f => f.startsWith('gemini-')).length, avant);
});

test.after(() => fs.rmSync(dossier, { recursive: true, force: true }));

test('découpage avec chevauchement', async () => {
    const mp3 = await convertirPourGemini(
        fabriquer('long.wav', ['-f', 'lavfi', '-i', 'sine=duration=150', '-ac', '1', '-ar', '16000']), dossier);
    // segments de 60 s qui se chevauchent de 5 s, découpage au-delà de 90 s
    const segments = await decouperAvecChevauchement(mp3, dossier, { dureeSegment: 60, chevauchement: 5, seuil: 90 });
    assert.deepEqual(segments.map(s => [s.debut, Math.round(s.fin)]), [[0, 65], [60, 125], [120, 150]]);
    assert.ok(segments.every(s => s.temporaire && fs.existsSync(s.chemin)));
    assert.ok(Math.abs(await dureeAudio(segments[0].chemin) - 65) < 1.5);
    // sous le seuil : pas de découpage, le fichier lui-même
    const un = await decouperAvecChevauchement(mp3, dossier, { seuil: 200 });
    assert.equal(un.length, 1);
    assert.equal(un[0].chemin, mp3);
    assert.equal(un[0].temporaire, false);
});

test('horodatages décalés au début du segment', () => {
    assert.equal(decalerHorodatages('[00:05] Locuteur 1 : bonjour\n[12:30] Locuteur 2 : oui', 1800),
        '[00:30:05] Locuteur 1 : bonjour\n[00:42:30] Locuteur 2 : oui');
    assert.equal(decalerHorodatages('[1:02:03] fin', 0), '[01:02:03] fin');
    assert.equal(decalerHorodatages('pas d\'horodatage', 60), "pas d'horodatage");
});
