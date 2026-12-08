// Préparation de l'audio avant l'analyse par Gemini (ffmpeg fourni par ffmpeg-static :
// aucune installation système n'est nécessaire sur Render).
//
// Tout fichier reçu (MP3, WAV, M4A, OGG, WebM, MP4…) est converti en MP3 mono 16 kHz 32 kbit/s :
// la qualité que Gemini utilise de toute façon pour la voix, environ 14 Mo par heure d'audio.
// Les audios longs sont ensuite découpés en segments de 30 minutes qui se chevauchent de
// 15 secondes, pour qu'une phrase coupée à la frontière se retrouve entière dans un des segments.
import { execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import ffmpegPath from 'ffmpeg-static';

export const MIME_CONVERTI = 'audio/mp3';
export const DEBIT_CONVERSION = '32k';
// La conversion d'un audio de 3 h peut prendre plusieurs minutes sur le petit processeur de Render.
const DUREE_MAX_FFMPEG = 60 * 60 * 1000;

const nomTemporaire = (prefixe, extension) =>
    `${prefixe}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}${extension}`;

/** Lance ffmpeg ; résout avec { erreur, messages } (messages = sortie d'erreur, où ffmpeg écrit ses infos). */
function lancerFfmpeg(arguments_, signal) {
    return new Promise((resolve, reject) => {
        if (!ffmpegPath) return reject(new Error("ffmpeg est introuvable (paquet ffmpeg-static)."));
        execFile(ffmpegPath, ['-hide_banner', '-nostdin', ...arguments_],
            { signal, timeout: DUREE_MAX_FFMPEG, maxBuffer: 10 * 1024 * 1024 },
            (erreur, _sortie, messages) => {
                if (signal?.aborted) return reject(signal.reason);
                resolve({ erreur, messages: String(messages || '') });
            });
    });
}

/**
 * Convertit `chemin` en MP3 mono 16 kHz 32 kbit/s dans le dossier `dossier`.
 * Renvoie le chemin du MP3 créé, ou null si la conversion échoue.
 * Si `signal` est interrompu, ffmpeg est arrêté et la promesse est rejetée.
 */
export async function convertirPourGemini(chemin, dossier, signal) {
    const sortie = path.join(dossier, nomTemporaire('gemini', '.mp3'));
    let resultat;
    try {
        resultat = await lancerFfmpeg([
            '-loglevel', 'error', '-y',
            '-i', chemin,
            '-vn',                  // pas d'image (vidéos)
            '-ac', '1', '-ar', '16000',
            '-c:a', 'libmp3lame', '-b:a', DEBIT_CONVERSION,
            sortie
        ], signal);
    } catch (erreur) {
        fs.unlink(sortie, () => {});
        throw erreur;
    }
    if (!resultat.erreur) return sortie;
    fs.unlink(sortie, () => {});
    console.error("Conversion audio impossible :", (resultat.messages || resultat.erreur.message).trim().slice(0, 500));
    return null;
}

/** Durée d'un fichier audio en secondes (lue dans la sortie de « ffmpeg -i »), ou null. */
export async function dureeAudio(chemin, signal) {
    // Sans fichier de sortie, ffmpeg s'arrête en erreur après avoir affiché les informations du fichier.
    const { messages } = await lancerFfmpeg(['-i', chemin], signal);
    const m = messages.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
    return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
}

/**
 * Découpe l'audio en segments qui se chevauchent (copie sans réencodage, donc rapide).
 * Si le découpage n'est pas nécessaire (durée ≤ seuil), renvoie un seul segment : le fichier lui-même.
 * Renvoie [{ chemin, debut, fin, temporaire }] (debut et fin en secondes dans l'audio complet).
 */
export async function decouperAvecChevauchement(chemin, dossier, {
    duree, dureeSegment = 30 * 60, chevauchement = 15, seuil = 45 * 60, signal
} = {}) {
    duree ??= await dureeAudio(chemin, signal);
    if (!duree || duree <= seuil) return [{ chemin, debut: 0, fin: duree || 0, temporaire: false }];

    const segments = [];
    try {
        for (let debut = 0; debut < duree; debut += dureeSegment) {
            // Un dernier morceau plus court que le chevauchement est déjà entièrement dans le précédent.
            if (segments.length && duree - debut <= chevauchement) break;
            const fin = Math.min(debut + dureeSegment + chevauchement, duree);
            const sortie = path.join(dossier, nomTemporaire('segment', path.extname(chemin) || '.mp3'));
            const { erreur, messages } = await lancerFfmpeg([
                '-loglevel', 'error', '-y',
                '-ss', String(debut), '-t', String(fin - debut),
                '-i', chemin,
                '-c', 'copy',
                sortie
            ], signal);
            if (erreur) {
                fs.unlink(sortie, () => {});
                throw new Error(`Découpage de l'audio impossible : ${(messages || erreur.message).trim().slice(0, 300)}`);
            }
            segments.push({ chemin: sortie, debut, fin, temporaire: true });
        }
        return segments;
    } catch (erreur) {
        for (const s of segments) fs.unlink(s.chemin, () => {});
        throw erreur;
    }
}

/** 3725 → « 01:02:05 » */
export function formaterHorodatage(secondes) {
    const s = Math.max(0, Math.round(secondes));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    return [h, m, r].map(n => String(n).padStart(2, '0')).join(':');
}

/**
 * Décale les horodatages [mm:ss] ou [hh:mm:ss] d'une transcription de segment pour qu'ils
 * correspondent à l'audio complet (le segment commence à `debut` secondes).
 */
export function decalerHorodatages(texte, debut) {
    return String(texte).replace(/\[(?:(\d{1,2}):)?(\d{1,2}):(\d{2})\]/g, (_tout, h, m, s) =>
        `[${formaterHorodatage((debut || 0) + Number(h || 0) * 3600 + Number(m) * 60 + Number(s))}]`);
}
