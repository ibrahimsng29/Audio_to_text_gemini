// Orchestrateur des modèles Gemini du plan gratuit.
//
// Chaque modèle a son propre quota sur le plan gratuit de Google AI Studio : quand l'un est
// limité (429) ou surchargé (503), on bascule aussitôt sur le suivant de la liste, et le modèle
// limité est mis en pause (exponential backoff, ou le délai indiqué par Google). Quand tous sont
// en pause, on attend que le premier redevienne disponible.
//
// Les identifiants configurés sont vérifiés auprès de l'API (ai.models.list()) : un identifiant
// absent pour cette clé est remplacé par sa variante disponible (ex. « -preview-… », « -latest »)
// ou écarté. Les modèles des générations 1.x et 2.x ne sont jamais utilisés.

/** Rôles : transcription des segments, seconde passe (horodatage, locuteurs), fusion finale. */
export const MODELES_PAR_DEFAUT = {
    transcription: ['gemini-3.8-flash', 'gemini-3.5-transcribe', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'],
    renfort: ['gemini-3.5-transcribe', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'],
    fusion: ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite']
};

const SECONDE = 1000;
const MINUTE = 60 * SECONDE;

/** Modèle d'une génération dépassée (1.x, 2.0, 2.5…) : jamais utilisé. */
export function estModeleObsolete(id) {
    return /^gemini-[12](\.\d+)?(-|$)/.test(String(id));
}

/** Liste séparée par des virgules (variable d'environnement) → identifiants, sans les modèles obsolètes. */
export function lireListeModeles(valeur, defaut) {
    const liste = (valeur ? String(valeur).split(',') : defaut).map(m => m.trim()).filter(Boolean);
    return [...new Set(liste.filter(m => !estModeleObsolete(m)))];
}

/**
 * Classe une erreur de l'API Gemini.
 * - quota-jour : quota quotidien du modèle épuisé (on n'y revient pas avant longtemps)
 * - limite     : 429, trop de requêtes par minute (délai conseillé par Google s'il est donné)
 * - surcharge  : 500 / 502 / 503 / 504, modèle surchargé
 * - modele     : modèle inexistant ou non disponible pour cette clé (404, ou 400 « not found »)
 * - requete    : demande refusée par ce modèle (400) : un autre modèle peut l'accepter
 * - autre      : erreur à remonter telle quelle
 */
export function analyserErreur(erreur) {
    if (!erreur) return { type: 'autre' };
    const statut = Number(erreur.status || erreur.code) || 0;
    const message = String(erreur.message || erreur);
    const delai = message.match(/"?retryDelay"?\s*:\s*"?(\d+(?:\.\d+)?)s/);
    const attenteMs = delai ? Math.ceil(Number(delai[1]) * SECONDE) : 0;

    if (statut === 404 || /NOT_FOUND|is not found|not supported for generateContent|is not supported/i.test(message)) {
        return { type: 'modele' };
    }
    if (statut === 429 || /RESOURCE_EXHAUSTED|rate limit|quota/i.test(message)) {
        if (/PerDay|per day|daily/i.test(message)) return { type: 'quota-jour', attenteMs: Math.max(attenteMs, 60 * MINUTE) };
        return { type: 'limite', attenteMs };
    }
    if ([500, 502, 503, 504].includes(statut) || /\b(500|502|503|504)\b|UNAVAILABLE|INTERNAL|overloaded|high demand/i.test(message)) {
        return { type: 'surcharge', attenteMs };
    }
    if (statut === 400 || /INVALID_ARGUMENT/i.test(message)) return { type: 'requete' };
    return { type: 'autre' };
}

/** Pause d'un modèle après `echecs` échecs consécutifs : 5 s, 10 s, 20 s… jusqu'à 5 min. */
export function pauseApresEchecs(echecs) {
    return Math.min(5 * SECONDE * Math.pow(2, Math.max(0, echecs - 1)), 5 * MINUTE);
}

function attendreParDefaut(ms, signal) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(signal.reason);
        const minuterie = setTimeout(resolve, ms);
        signal?.addEventListener('abort', () => { clearTimeout(minuterie); reject(signal.reason); }, { once: true });
    });
}

/**
 * @param {object} options
 * @param {object} options.ai           client @google/genai (ou un faux client pour les tests)
 * @param {object} [options.roles]      { transcription: [...], renfort: [...], fusion: [...] }
 * @param {Function} [options.maintenant]
 * @param {Function} [options.attendre] (ms, signal) => Promise
 * @param {object} [options.journal]    console
 */
export function creerOrchestrateur({ ai, roles = MODELES_PAR_DEFAUT, maintenant = Date.now, attendre = attendreParDefaut, journal = console } = {}) {
    const configures = Object.fromEntries(Object.entries(roles).map(([role, ids]) => [role, lireListeModeles(null, ids)]));
    let resolus = null;            // rôle → identifiants vérifiés auprès de l'API
    let verifieLe = 0;
    let verificationEnCours = null;
    const DUREE_VERIFICATION = 6 * 60 * MINUTE;

    const pauses = new Map();      // modèle → instant où il redevient utilisable
    const echecs = new Map();      // modèle → échecs consécutifs
    const indisponibles = new Set(); // modèles refusés par l'API pour cette clé

    async function verifierModeles() {
        let disponibles = null;
        try {
            disponibles = new Set();
            const pager = await ai.models.list({ config: { pageSize: 1000 } });
            for await (const modele of pager) {
                const id = String(modele.name || '').replace(/^models\//, '');
                const actions = modele.supportedActions;
                if (id && (!actions || actions.includes('generateContent'))) disponibles.add(id);
            }
        } catch (erreur) {
            journal.warn?.(`Liste des modèles Gemini indisponible (${erreur.message}) : identifiants configurés utilisés tels quels.`);
            disponibles = null;
        }

        const resultat = {};
        for (const [role, ids] of Object.entries(configures)) {
            if (!disponibles) { resultat[role] = ids; continue; }
            const liste = [];
            for (const id of ids) {
                let reel = disponibles.has(id) ? id : null;
                if (!reel) {
                    // Ajustement : variante disponible du même modèle (préférence pour « -latest »)
                    const variantes = [...disponibles].filter(n => n.startsWith(`${id}-`) && !estModeleObsolete(n)).sort().reverse();
                    reel = variantes.find(n => n.endsWith('-latest')) || variantes[0] || null;
                    if (reel) journal.log?.(`Modèle ${id} → ${reel} (identifiant ajusté pour cette clé).`);
                    else journal.warn?.(`Modèle ${id} non disponible pour cette clé API : il est ignoré.`);
                }
                if (reel && !liste.includes(reel)) liste.push(reel);
            }
            if (!liste.length) journal.warn?.(`Aucun modèle du rôle « ${role} » n'est disponible pour cette clé API.`);
            resultat[role] = liste;
        }
        resolus = resultat;
        verifieLe = maintenant();
        return resolus;
    }

    async function modelesDuRole(role) {
        if (!configures[role]) throw new Error(`Rôle inconnu : ${role}`);
        if (!resolus || maintenant() - verifieLe > DUREE_VERIFICATION) {
            verificationEnCours ??= verifierModeles().finally(() => { verificationEnCours = null; });
            await verificationEnCours;
        }
        return resolus[role].filter(m => !indisponibles.has(m));
    }

    /**
     * Génère une réponse avec le premier modèle disponible du rôle.
     * Renvoie { texte, modele }.
     * Options : signal, config (generateContent), eviter (modèle à essayer en dernier),
     * surAttente({ attenteMs, modeles }) avant chaque attente, maxAttenteMs (budget d'attente total).
     */
    async function appeler(role, contents, { signal, config = {}, eviter = null, surAttente, maxAttenteMs = 20 * MINUTE } = {}) {
        const exclus = new Set();    // modèles qui ont refusé cette demande précise
        let attenteCumulee = 0;
        let derniereErreur = null;

        for (;;) {
            if (signal?.aborted) throw signal.reason;
            let modeles = (await modelesDuRole(role)).filter(m => !exclus.has(m));
            if (eviter && modeles.length > 1) modeles = [...modeles.filter(m => m !== eviter), ...modeles.filter(m => m === eviter)];
            if (!modeles.length) throw derniereErreur || new Error(`Aucun modèle Gemini disponible pour « ${role} ».`);

            const instant = maintenant();
            const modele = modeles.find(m => (pauses.get(m) || 0) <= instant);
            if (!modele) {
                // Tous les modèles sont en pause : on attend le premier qui redevient disponible.
                const prochain = Math.min(...modeles.map(m => pauses.get(m)));
                const attenteMs = Math.min(Math.max(prochain - instant, SECONDE), 5 * MINUTE);
                if (attenteCumulee + attenteMs > maxAttenteMs) throw derniereErreur || new Error("Modèles Gemini indisponibles.");
                attenteCumulee += attenteMs;
                await surAttente?.({ attenteMs, modeles });
                await attendre(attenteMs, signal);
                continue;
            }

            try {
                const reponse = await ai.models.generateContent({
                    model: modele,
                    contents,
                    config: { ...config, ...(signal ? { abortSignal: signal } : {}) }
                });
                const texte = reponse?.text;
                if (!texte || !texte.trim()) {
                    derniereErreur = new Error(`Réponse vide du modèle ${modele}.`);
                    exclus.add(modele);
                    continue;
                }
                echecs.delete(modele);
                return { texte, modele };
            } catch (erreur) {
                if (signal?.aborted) throw erreur;
                derniereErreur = erreur;
                const { type, attenteMs } = analyserErreur(erreur);
                if (type === 'modele') {
                    journal.warn?.(`Modèle ${modele} refusé par l'API, il est écarté : ${String(erreur.message).slice(0, 200)}`);
                    indisponibles.add(modele);
                } else if (type === 'requete') {
                    journal.warn?.(`Le modèle ${modele} a refusé la demande, essai avec un autre : ${String(erreur.message).slice(0, 200)}`);
                    exclus.add(modele);
                } else if (type === 'limite' || type === 'surcharge' || type === 'quota-jour') {
                    const n = (echecs.get(modele) || 0) + 1;
                    echecs.set(modele, n);
                    const pause = Math.max(attenteMs || 0, pauseApresEchecs(n));
                    pauses.set(modele, maintenant() + pause);
                    journal.log?.(`Gemini ${modele} : ${type} (${erreur.status || '?'}), en pause ${Math.round(pause / SECONDE)} s.`);
                } else {
                    throw erreur;
                }
            }
        }
    }

    return {
        appeler,
        verifierModeles,
        modelesDuRole,
        /** État pour les journaux et les tests. */
        etat: () => ({ resolus, pauses: Object.fromEntries(pauses), indisponibles: [...indisponibles] })
    };
}
