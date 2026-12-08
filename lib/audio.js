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
