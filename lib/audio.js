// Préparation de l'audio avant l'analyse par Gemini.
// Gemini n'accepte que certains formats (WAV, MP3, AAC, OGG, FLAC, AIFF) : les enregistrements
// WebM du navigateur et les vidéos sont donc convertis en MP3 mono 16 kHz, la qualité que Gemini
// utilise de toute façon pour analyser la voix. Une heure d'audio tient alors dans environ 10 Mo :
// jusqu'à 1 h 25 environ, l'audio est envoyé directement, sans passer par l'API Files de Gemini.
import { execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import ffmpegPath from 'ffmpeg-static';

export const MIME_CONVERTI = 'audio/mp3';
const DUREE_MAX_CONVERSION = 20 * 60 * 1000;   // 20 minutes

/**
 * Convertit `chemin` en MP3 mono 16 kHz 24 kbit/s dans le dossier `dossier`.
 * Renvoie le chemin du MP3 créé, ou null si la conversion échoue (le fichier d'origine sera alors envoyé tel quel).
 * Si `signal` est interrompu, ffmpeg est arrêté et la promesse est rejetée.
 */
export function convertirPourGemini(chemin, dossier, signal) {
    const sortie = path.join(dossier, `gemini-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.mp3`);
    const arguments_ = [
        '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
        '-i', chemin,
        '-vn',                  // pas d'image (vidéos)
        '-ac', '1', '-ar', '16000',
        '-c:a', 'libmp3lame', '-b:a', '24k',
        sortie
    ];
    return new Promise((resolve, reject) => {
        if (!ffmpegPath) return resolve(null);
        execFile(ffmpegPath, arguments_, { signal, timeout: DUREE_MAX_CONVERSION }, (erreur, _sortie, messages) => {
            if (!erreur) return resolve(sortie);
            fs.unlink(sortie, () => {});
            if (signal?.aborted) return reject(signal.reason);
            console.error("Conversion audio impossible, envoi du fichier d'origine :", String(messages || erreur.message).trim().slice(0, 500));
            resolve(null);
        });
    });
}

/**
 * Découpe un MP3 en morceaux d'environ `dureeMorceau` secondes (sans réencodage, donc rapide).
 * Renvoie la liste ordonnée des fichiers créés, ou null si le découpage échoue.
 * Sert aux audios longs : chaque morceau est transcrit séparément, ce qui fait des requêtes
 * plus petites, moins souvent refusées par Gemini quand il est surchargé.
 */
export function decouperAudio(chemin, dossier, dureeMorceau, signal) {
    const prefixe = `morceau-${Date.now()}-${crypto.randomBytes(6).toString('hex')}-`;
    const arguments_ = [
        '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
        '-i', chemin,
        '-f', 'segment', '-segment_time', String(dureeMorceau),
        '-c', 'copy', '-reset_timestamps', '1',
        path.join(dossier, `${prefixe}%03d.mp3`)
    ];
    const morceauxCrees = () => fs.readdirSync(dossier)
        .filter(nom => nom.startsWith(prefixe))
        .sort()
        .map(nom => path.join(dossier, nom));
    return new Promise((resolve, reject) => {
        if (!ffmpegPath) return resolve(null);
        execFile(ffmpegPath, arguments_, { signal, timeout: DUREE_MAX_CONVERSION }, (erreur, _sortie, messages) => {
            if (!erreur) return resolve(morceauxCrees());
            for (const fichier of morceauxCrees()) fs.unlink(fichier, () => {});
            if (signal?.aborted) return reject(signal.reason);
            console.error("Découpage audio impossible :", String(messages || erreur.message).trim().slice(0, 500));
            resolve(null);
        });
    });
}
