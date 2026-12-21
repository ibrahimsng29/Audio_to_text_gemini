'use strict';
// =========================================================
// Gemini Audio — logique de l'interface
// Tout le texte venant du serveur ou de l'utilisateur est inséré avec
// textContent (jamais innerHTML) : aucun HTML n'est interprété.
// =========================================================

// --- ÉTAT ---
let mediaRecorder = null, fluxMicro = null, audioChunks = [];
let micCoupe = false;            // le micro s'est arrêté tout seul pendant l'enregistrement
let minuterieEnregistrement = null, debutEnregistrement = 0;
let historiqueTranscriptions = [];
let historiqueEncorePlus = false;
let titreActuel = "Enregistrement";
let idActuel = null;            // transcription affichée (pour enregistrer les modifications)
let texteOriginal = null;       // texte avant traduction
let urlAudioActuelle = null;    // URL blob: à libérer
let requeteEnCours = null;      // envoi ou analyse en cours (objet avec abort())
let modeChoisi = 'resume';
let filtreBibliotheque = 'documents';   // 'documents' ou 'audios'
let filtreFormat = null;                // format choisi dans l'onglet Documents (null : tous)
let minuterieSauvegarde = null; // sauvegarde automatique en attente
let fileSauvegardes = Promise.resolve();
const DELAI_SAUVEGARDE_AUTO = 1200;    // ms après la dernière frappe
let tailleMaxMo = 500;          // remplacée par la valeur du serveur (/api/config)
let emailDisponible = true;     // false si le serveur ne peut pas envoyer d'e-mails (/api/config)

const $ = (id) => document.getElementById(id);
const resDiv = $('resultat');
const statut = $('statut');
const lecteurAudio = $('lecteurAudio');
// Gardé en mémoire : il est retiré de la page quand la liste contient des éléments.
const aucunHistorique = $('aucunHistorique');

const MODE_AUDIO_SEUL = 'audio';
const LIBELLES_MODES = {
    resume: "Résumé", cours: "Cours", reunion: "Réunion",
    bullet: "Puces", todo: "Tâches", brut: "Transcription brute",
    [MODE_AUDIO_SEUL]: "Non analysé"
};
const estAudioSeul = (item) => item.mode === MODE_AUDIO_SEUL;

// --- OUTILS ---
const token = () => localStorage.getItem('gemini_token');

function lireStockageLocal(cle) {
    try { return localStorage.getItem(cle); } catch { return null; }
}
function ecrireStockageLocal(cle, valeur) {
    try { localStorage.setItem(cle, valeur); } catch { /* navigation privée */ }
}

/** fetch avec le jeton ; gère l'expiration de session et les réponses non-JSON. */
async function appelApi(url, options = {}) {
    const headers = { ...(options.headers || {}), 'Authorization': `Bearer ${token()}` };
    if (options.body && typeof options.body === 'string') headers['Content-Type'] = 'application/json';
    const response = await fetch(url, { ...options, headers });
    if (response.status === 401) {
        gererExpirationSession();
        throw new Error("Session expirée.");
    }
    try { return await response.json(); }
    catch { return { success: false, error: `Réponse inattendue du serveur (${response.status}).` }; }
}

function formaterDate(date) {
    const d = new Date(date);
    if (Number.isNaN(d.getTime())) return '';
    const heure = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    const aujourdhui = new Date();
    const hier = new Date(); hier.setDate(aujourdhui.getDate() - 1);
    if (d.toDateString() === aujourdhui.toDateString()) return `aujourd'hui, ${heure}`;
    if (d.toDateString() === hier.toDateString()) return `hier, ${heure}`;
    const options = { day: 'numeric', month: 'short' };
    if (d.getFullYear() !== aujourdhui.getFullYear()) options.year = 'numeric';
    return `${d.toLocaleDateString('fr-FR', options)}, ${heure}`;
}

function versItemHistorique(item) {
    return {
        id: item.id,
        titre: item.titre || 'Enregistrement',
        mode: item.mode || 'resume',
        date: item.date,
        texte: item.texte || '',
        aAudio: Boolean(item.aAudio),
        statut: item.statut || null,       // 'en_cours' pendant l'analyse, 'erreur' si elle a échoué
        erreur: item.erreur || null,
        modeDemande: item.modeDemande || null,
        jobId: item.jobId || null           // tâche d'analyse suivie avec /api/jobs/:jobId
    };
}

const STATUT_EN_COURS = 'en_cours';
const STATUT_ERREUR = 'erreur';
const DELAI_SUIVI = 3000;   // ms entre deux vérifications de l'avancement d'une analyse

function texteResultat() {
    return (resDiv.innerText || resDiv.textContent).trim();
}

function definirStatut(element, texte, type = '') {
    element.textContent = texte;
    element.className = element.className.replace(/\b(succes|erreur|alerte|info)\b/g, '').trim();
    if (type) element.classList.add(type);
}

// =========================================================
// AUTHENTIFICATION
// =========================================================
// 'connexion', 'inscription', 'oubli' (demande du lien) ou 'reinitialisation' (nouveau mot de passe)
let modeAuth = 'connexion';
let jetonReinitialisation = null;

function messageAuth(texte, type = 'erreur') {
    definirStatut($('auth-message'), texte, type === 'succes' ? 'succes' : type === 'alerte' ? 'alerte' : 'erreur');
}

const TEXTES_AUTH = {
    connexion: {
        titre: "Connexion", sousTitre: "Heureux de vous revoir. Connectez-vous pour retrouver vos documents.",
        bouton: "Se connecter", bascule: "Pas encore de compte ?", lienBascule: "Créer un compte"
    },
    inscription: {
        titre: "Créer un compte", sousTitre: "Quelques secondes suffisent. Vous recevrez un e-mail pour confirmer votre adresse.",
        bouton: "Créer mon compte", bascule: "Déjà un compte ?", lienBascule: "Se connecter"
    },
    oubli: {
        titre: "Mot de passe oublié", sousTitre: "Saisissez l'adresse de votre compte : nous vous enverrons un lien pour choisir un nouveau mot de passe.",
        bouton: "Envoyer le lien", bascule: "Vous vous en souvenez ?", lienBascule: "Se connecter"
    },
    reinitialisation: {
        titre: "Nouveau mot de passe", sousTitre: "Choisissez un nouveau mot de passe. Vos autres sessions seront déconnectées.",
        bouton: "Enregistrer le mot de passe", bascule: "Finalement, pas besoin ?", lienBascule: "Se connecter"
    }
};

function definirModeAuth(nouveau) {
    modeAuth = nouveau;
    if (nouveau !== 'reinitialisation') jetonReinitialisation = null;
    const t = TEXTES_AUTH[nouveau];
    const motDePasseNeuf = nouveau === 'inscription' || nouveau === 'reinitialisation';
    $('auth-title').textContent = t.titre;
    $('auth-sous-titre').textContent = t.sousTitre;
    $('auth-onglet-connexion').setAttribute('aria-pressed', String(nouveau !== 'inscription'));
    $('auth-onglet-inscription').setAttribute('aria-pressed', String(nouveau === 'inscription'));
    $('auth-champ-email').hidden = nouveau === 'reinitialisation';
    $('auth-champ-password').hidden = nouveau === 'oubli';
    $('auth-oubli').hidden = nouveau !== 'connexion';
    document.querySelector('.auth-carte').dataset.mode = nouveau;   // masque « Continuer avec Google » (voir app.css)
    $('auth-password-libelle').textContent = nouveau === 'reinitialisation' ? "Nouveau mot de passe" : "Mot de passe";
    $('auth-password').placeholder = motDePasseNeuf ? "8 caractères minimum" : "Votre mot de passe";
    $('auth-password').autocomplete = motDePasseNeuf ? "new-password" : "current-password";
    majForceMotDePasse();
    $('auth-btn').textContent = t.bouton;
    $('auth-switch-text').textContent = t.bascule;
    $('auth-switch-link').textContent = t.lienBascule;
    $('auth-password-hint').hidden = true;
    $('auth-message').textContent = "";
    $('auth-renvoyer').hidden = true;
}

/** Lien « Créer un compte » / « Se connecter » sous le formulaire. */
function basculerModeAuth() {
    definirModeAuth(modeAuth === 'connexion' ? 'inscription' : 'connexion');
}

/** Indicateur de solidité du mot de passe (inscription seulement). */
function majForceMotDePasse() {
    const zone = $('auth-force');
    const mdp = $('auth-password').value;
    zone.hidden = !(modeAuth === 'inscription' || modeAuth === 'reinitialisation') || !mdp;
    if (zone.hidden) return;
    let points = 0;
    if (mdp.length >= 8) points++;
    if (mdp.length >= 12) points++;
    if (/[a-z]/.test(mdp) && /[A-Z]/.test(mdp)) points++;
    if (/\d/.test(mdp)) points++;
    if (/[^A-Za-z0-9]/.test(mdp)) points++;
    const niveau = mdp.length < 8 ? 0 : Math.min(3, Math.ceil(points / 1.7));
    const [libelle, classe] = [["Trop court (8 caractères minimum)", 'faible'], ["Correct", 'moyen'], ["Solide", 'bon'], ["Très solide", 'fort']][niveau];
    zone.className = `force-mdp ${classe}`;
    zone.querySelector('.force-mdp-barre span').style.width = `${[15, 45, 75, 100][niveau]}%`;
    zone.querySelector('.force-mdp-texte').textContent = libelle;
}

function basculerAffichageMotDePasse() {
    const champ = $('auth-password');
    const visible = champ.type === 'password';
    champ.type = visible ? 'text' : 'password';
    const btn = $('auth-voir-mdp');
    btn.setAttribute('aria-pressed', String(visible));
    btn.setAttribute('aria-label', visible ? "Masquer le mot de passe" : "Afficher le mot de passe");
    champ.focus();
}

async function gererConnexion() {
    if (modeAuth === 'oubli') return demanderReinitialisation();
    if (modeAuth === 'reinitialisation') return enregistrerNouveauMotDePasse();
    const modeInscription = modeAuth === 'inscription';
    const email = $('auth-email').value.trim();
    const password = $('auth-password').value;

    if (!email || !password) return messageAuth("Veuillez remplir tous les champs.");
    if (modeInscription && password.length < 8) return messageAuth("Le mot de passe doit contenir au moins 8 caractères.");

    const btn = $('auth-btn');
    btn.disabled = true;
    btn.classList.add('chargement');
    $('auth-message').textContent = '';
    $('auth-renvoyer').hidden = true;
    try {
        const response = await fetch(modeInscription ? '/api/register' : '/api/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password })
        });
        const data = await response.json().catch(() => ({ success: false, error: "Réponse inattendue du serveur." }));

        if (!data.success) {
            messageAuth(data.error || "Erreur.");
            if (data.code === 'EMAIL_NON_VERIFIE') $('auth-renvoyer').hidden = false;
            return;
        }

        if (modeInscription) {
            definirModeAuth('connexion');
            $('auth-password').value = '';
            messageAuth(data.message || "Compte créé. Vérifiez vos e-mails pour l'activer.", 'succes');
        } else {
            localStorage.setItem('gemini_token', data.token);
            localStorage.setItem('gemini_email', data.email);
            $('auth-password').value = '';
            if ($('auth-password').type !== 'password') basculerAffichageMotDePasse();   // re-masqué pour la prochaine fois
            demarrerApplication();
        }
    } catch {
        messageAuth("Erreur de connexion au serveur.");
    } finally {
        btn.disabled = false;
        btn.classList.remove('chargement');
    }
}

/** Envoie une requête du formulaire de connexion en désactivant le bouton principal le temps de la réponse. */
async function requeteAuth(url, corps) {
    const btn = $('auth-btn');
    btn.disabled = true;
    btn.classList.add('chargement');
    $('auth-message').textContent = '';
    try {
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(corps)
        });
        return await response.json().catch(() => ({ success: false, error: "Réponse inattendue du serveur." }));
    } catch {
        return { success: false, error: "Erreur de connexion au serveur." };
    } finally {
        btn.disabled = false;
        btn.classList.remove('chargement');
    }
}

/** « Mot de passe oublié » : demande le lien par e-mail. */
async function demanderReinitialisation() {
    const email = $('auth-email').value.trim();
    if (!email) return messageAuth("Saisissez votre adresse e-mail.");
    const data = await requeteAuth('/api/mot-de-passe-oublie', { email });
    if (data.success) messageAuth(data.message, 'succes');
    else messageAuth(data.error || "Erreur.");
}

/** Lien reçu par e-mail : enregistre le nouveau mot de passe. */
async function enregistrerNouveauMotDePasse() {
    const password = $('auth-password').value;
    if (password.length < 8) return messageAuth("Le mot de passe doit contenir au moins 8 caractères.");
    const data = await requeteAuth('/api/reinitialiser-mot-de-passe', { jeton: jetonReinitialisation, password });
    if (!data.success) {
        if (data.code === 'LIEN_INVALIDE') {
            definirModeAuth('oubli');
            $('auth-password').value = '';
        }
        return messageAuth(data.error || "Erreur.");
    }
    // Les sessions ouvertes avant sont désormais refusées par le serveur : on oublie celle de cet appareil.
    localStorage.removeItem('gemini_token');
    definirModeAuth('connexion');
    $('auth-email').value = data.email || '';
    $('auth-password').value = '';
    if ($('auth-password').type !== 'password') basculerAffichageMotDePasse();
    messageAuth(data.message || "Mot de passe modifié. Vous pouvez maintenant vous connecter.", 'succes');
    $('auth-password').focus();
}

/**
 * Ouverture du lien « mot de passe oublié » : le jeton est dans le fragment (#reinitialisation=…).
 * Renvoie true si l'écran du nouveau mot de passe est affiché.
 */
function traiterLienReinitialisation() {
    const jeton = new URLSearchParams(window.location.hash.slice(1)).get('reinitialisation');
    if (!jeton) return false;
    history.replaceState(null, '', window.location.pathname); // efface le jeton de la barre d'adresse
    if (!/^[0-9a-f]{64}$/.test(jeton)) {
        definirModeAuth('oubli');
        messageAuth("Ce lien est invalide. Demandez-en un nouveau.");
        return true;
    }
    definirModeAuth('reinitialisation');
    jetonReinitialisation = jeton;
    $('auth-password').focus();
    return true;
}

async function renvoyerVerification() {
    const email = $('auth-email').value.trim();
    if (!email) return messageAuth("Saisissez votre adresse e-mail.");
    const btn = $('auth-renvoyer');
    btn.disabled = true;
    try {
        const response = await fetch('/api/renvoyer-verification', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email })
        });
        const data = await response.json().catch(() => ({ success: false, error: "Réponse inattendue du serveur." }));
        if (data.success) messageAuth(data.message, 'succes');
        else messageAuth(data.error || "Erreur.");
    } catch {
        messageAuth("Erreur de connexion au serveur.");
    } finally {
        btn.disabled = false;
    }
}

/** Message affiché au retour du lien de confirmation reçu par e-mail. */
function afficherRetourVerification() {
    const etat = new URLSearchParams(window.location.search).get('verification');
    if (!etat) return;
    history.replaceState(null, '', window.location.pathname);
    if (etat === 'ok') messageAuth("Adresse confirmée ! Vous pouvez maintenant vous connecter.", 'succes');
    else if (etat === 'expiree') {
        messageAuth("Ce lien a expiré. Saisissez votre e-mail et demandez-en un nouveau.");
        $('auth-renvoyer').hidden = false;
    } else messageAuth("Lien de confirmation invalide ou déjà utilisé.");
}

/** « 500 Mo » ou « 1,5 Go ». */
function texteTaille(mo) {
    return mo >= 1000 ? `${(mo / 1024).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Go` : `${mo} Mo`;
}

/** Options du serveur : bouton « Continuer avec Google », taille maximale des fichiers. */
async function chargerConfiguration() {
    try {
        const data = await (await fetch('/api/config')).json();
        $('auth-google').hidden = !data.google;
        if (Number(data.tailleMaxMo) > 0) tailleMaxMo = Number(data.tailleMaxMo);
        if (data.email === false) emailDisponible = false;
    } catch { /* valeurs par défaut */ }
    configurerPanneauPdf();
    $('tailleMaxTexte').textContent = texteTaille(tailleMaxMo);
}

/**
 * Retour de Google. En cas de succès, le fragment de l'adresse contient un code à usage unique
 * (valable 1 minute) que l'on échange aussitôt contre la session. Renvoie true si la session est ouverte.
 */
async function traiterRetourGoogle() {
    const code = new URLSearchParams(window.location.hash.slice(1)).get('connexion');
    if (code) {
        history.replaceState(null, '', window.location.pathname); // efface le code de la barre d'adresse
        try {
            const reponse = await fetch('/api/auth/google/session', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ code })
            });
            const data = await reponse.json();
            if (!reponse.ok || !data.success) throw new Error(data.error);
            localStorage.setItem('gemini_token', data.token);
            localStorage.setItem('gemini_email', data.email || '');
            return true;
        } catch (erreur) {
            messageAuth(erreur?.message || "La connexion avec Google a échoué. Réessayez.");
            return false;
        }
    }
    const etat = new URLSearchParams(window.location.search).get('google');
    if (!etat) return false;
    history.replaceState(null, '', window.location.pathname);
    if (etat === 'annule') messageAuth("Connexion avec Google annulée.", 'alerte');
    else if (etat === 'email') messageAuth("Google n'a pas confirmé l'adresse e-mail de ce compte.");
    else if (etat === 'indisponible') messageAuth("La connexion avec Google n'est pas activée sur ce site.");
    else if (etat === 'conflit') messageAuth("Cette adresse e-mail est déjà liée à un autre compte Google.");
    else if (etat === 'liaison') messageAuth("Un compte existe déjà avec cette adresse. Connectez-vous avec votre e-mail et votre mot de passe.", 'alerte');
    else messageAuth("La connexion avec Google a échoué. Réessayez.");
    return false;
}

function demarrerApplication() {
    $('auth-section').hidden = true;
    $('app-section').hidden = false;

    const email = localStorage.getItem('gemini_email') || 'Utilisateur';
    $('profil-email').textContent = email;
    $('avatar-lettre').textContent = email.charAt(0).toUpperCase();
    $('menu-avatar-lettre').textContent = email.charAt(0).toUpperCase();
    $('nav-avatar-lettre').textContent = email.charAt(0).toUpperCase();
    afficherDestinataires();   // « M'ajouter » propose l'adresse du compte
    $('profil-email').title = email;
    $('badgeGoogle').hidden = true;
    $('badgeEmail').hidden = true;
    $('compteStats').hidden = true;
    $('compteDepuis').hidden = true;
    const salut = $('salutation');
    salut.textContent = texteSalutation(email);
    salut.hidden = false;

    chargerHistoriqueDepuisBDD();
    actualiserStockage();
    afficherEnregistrementsRecuperables();
}

/** « Bonjour, Prénom » selon l'heure, le prénom étant tiré de l'adresse e-mail. */
function texteSalutation(email, heure = new Date().getHours()) {
    const moment = heure >= 18 || heure < 5 ? 'Bonsoir' : 'Bonjour';
    const prenom = String(email).split('@')[0].split(/[._+-]/)[0].replace(/\d+$/, '');
    if (!prenom || prenom.length > 20 || email.indexOf('@') < 0) return moment;
    return `${moment}, ${prenom.charAt(0).toUpperCase()}${prenom.slice(1).toLowerCase()}`;
}

/** Remet l'interface à zéro pour que l'utilisateur suivant ne voie rien du précédent. */
function reinitialiserEspaceTravail() {
    // Une analyse suivie continue sur le serveur : on arrête seulement de la suivre.
    if (requeteEnCours) { requeteEnCours.suivi ? requeteEnCours.arreter() : requeteEnCours.abort(); requeteEnCours = null; }
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
        mediaRecorder.onstop = null;
        mediaRecorder.stop();
    }
    arreterMicro();
    arreterMinuterie();
    libererEcran();
    sauvegardeEnCours = null;      // ce qui est déjà écrit reste sur l'appareil, pour ce compte seulement
    idSauvegardeEnvoyee = null;
    $('enregistrementsRecuperes').replaceChildren();
    $('enregistrementsRecuperes').hidden = true;
    reinitialiserBoutonEnregistrer();
    historiqueTranscriptions = [];
    historiqueEncorePlus = false;
    filtreFormat = null;
    choisirFiltreBibliotheque('documents');
    $('inputRechercheMobile').value = '';
    $('inputEmail').value = '';
    destinatairesPdf = [];
    $('messagePdf').value = '';
    majCompteurMessage();
    afficherDestinataires();
    $('inputFileAudio').value = '';
    viderDocument();
    definirStatut(statut, '');
    masquerProgression();
    fermerMenuCompte();
    definirSidebar(false);
    document.querySelectorAll('.stockage').forEach(el => { el.hidden = true; });
    $('indicateurAnalyse').hidden = true;
    $('navPointAnalyse').hidden = true;
    mettreAJourAffichageHistorique();
}

/** Ce qui serait perdu si la page se fermait maintenant (null : rien). */
function travailNonSauvegarde() {
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
        return sauvegardeEnCours?.ok
            ? "L'enregistrement en cours sera arrêté (ce qui est déjà enregistré reste sur cet appareil)."
            : "L'enregistrement en cours sera perdu.";
    }
    if (requeteEnCours && !requeteEnCours.suivi && !televersementTermine) return "L'envoi du fichier en cours sera interrompu.";
    return null;   // une analyse déjà envoyée continue sur le serveur : rien à perdre
}

/** Avertit avant de recharger ou fermer la page pendant un enregistrement ou un envoi. */
function avertirAvantFermeture(e) {
    if (!travailNonSauvegarde()) return;
    e.preventDefault();
    e.returnValue = '';   // le navigateur affiche son propre message de confirmation
}

/** Déconnexion depuis le menu : confirmation si un enregistrement ou un envoi serait perdu. */
function demanderDeconnexion() {
    const perte = travailNonSauvegarde();
    if (perte && !confirm(`${perte} Se déconnecter quand même ?`)) return;
    seDeconnecter();
}

function seDeconnecter() {
    sauvegarderMaintenant();   // dernières modifications, avec le jeton encore valide
    validerSuppressionEnAttente();
    localStorage.removeItem('gemini_token');
    localStorage.removeItem('gemini_email');
    reinitialiserEspaceTravail();
    $('auth-section').hidden = false;
    $('app-section').hidden = true;
    $('auth-email').value = '';
    $('auth-password').value = '';
}

let expirationEnCours = false;
function gererExpirationSession() {
    if (expirationEnCours) return;
    expirationEnCours = true;
    seDeconnecter();
    messageAuth("Votre session a expiré. Veuillez vous reconnecter.", 'alerte');
    setTimeout(() => { expirationEnCours = false; }, 1000);
}

// =========================================================
// NAVIGATION : bibliothèque (tiroir) et menu du compte
// =========================================================
const estMobile = () => !window.matchMedia('(min-width: 768px)').matches;

function definirSidebar(ouverte) {
    const sidebar = $('sidebar');
    const etaitOuverte = sidebar.classList.contains('ouverte');
    if (!ouverte) fermerMenuHistorique();
    sidebar.classList.toggle('ouverte', ouverte);
    sidebar.inert = !ouverte;   // fermé : ni focus clavier ni lecteur d'écran dans le tiroir
    $('voile').hidden = !ouverte;
    $('btnToggleSidebar').setAttribute('aria-expanded', String(ouverte));
    $('navHistorique').setAttribute('aria-expanded', String(ouverte));
    $('btnToggleSidebar').classList.toggle('actif', ouverte);
    $('btnStudio').classList.toggle('actif', !ouverte);
    ongletActif(ouverte ? 'historique' : 'enregistrer');
    if (ouverte && !etaitOuverte) setTimeout(() => $('inputRechercheMobile').focus({ preventScroll: true }), 50);
}

/** Onglet actif de la navigation mobile : 'enregistrer', 'historique' ou 'compte'. */
function ongletActif(nom) {
    $('navEnregistrer').classList.toggle('actif', nom === 'enregistrer');
    $('navHistorique').classList.toggle('actif', nom === 'historique');
    $('navCompte').classList.toggle('actif', nom === 'compte');
}

function fermerMenuCompte() {
    if ($('menuCompte').hidden) return;
    $('menuCompte').hidden = true;
    $('btnCompte').setAttribute('aria-expanded', 'false');
    ongletActif($('sidebar').classList.contains('ouverte') ? 'historique' : 'enregistrer');
}

function basculerMenuCompte() {
    const ouvrir = $('menuCompte').hidden;
    if (!ouvrir) return fermerMenuCompte();
    definirSidebar(false);
    $('menuCompte').hidden = false;
    $('btnCompte').setAttribute('aria-expanded', 'true');
    ongletActif('compte');
    actualiserStockage();   // chiffres à jour à chaque ouverture
}

/** Mode de connexion, ancienneté et nombre d'enregistrements, en haut du menu du compte. */
function afficherInfosCompte(data) {
    $('badgeGoogle').hidden = !data.google;
    $('badgeEmail').hidden = Boolean(data.google);
    const depuis = data.dateCreation ? new Date(data.dateCreation) : null;
    const zoneDepuis = $('compteDepuis');
    zoneDepuis.hidden = !depuis || Number.isNaN(depuis.getTime());
    if (!zoneDepuis.hidden) zoneDepuis.textContent = `Membre depuis ${depuis.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}`;
    const stats = data.statistiques;
    $('compteStats').hidden = !stats;
    if (!stats) return;
    const nb = (n) => Number(n) || 0;
    $('compteNbDocuments').textContent = nb(stats.documents).toLocaleString('fr-FR');
    $('compteLibDocuments').textContent = nb(stats.documents) > 1 ? 'documents' : 'document';
    $('compteNbAudios').textContent = nb(stats.audios).toLocaleString('fr-FR');
    $('compteLibAudios').textContent = nb(stats.audios) > 1 ? 'audios à analyser' : 'audio à analyser';
    $('compteAudios').classList.toggle('a-traiter', nb(stats.audios) > 0);
}

/** Depuis le menu du compte : ouvre la bibliothèque sur l'onglet voulu. */
function ouvrirBibliothequeDepuisCompte(filtre) {
    fermerMenuCompte();
    if (filtre) choisirFiltreBibliotheque(filtre);
    definirSidebar(true);
}

/** Espace utilisé par les audios de l'utilisateur. */
async function actualiserStockage() {
    try {
        const data = await appelApi('/api/moi');
        if (!data.success || !data.stockage) return;
        afficherInfosCompte(data);
        const { utilise, maximum } = data.stockage;
        // « 320 Mo » en dessous de 1 Go, « 1,2 Go » au-delà
        const taille = (o) => {
            const mo = o / 1024 / 1024;
            const [valeur, unite] = mo >= 1024 ? [mo / 1024, 'Go'] : [mo, 'Mo'];
            return `${valeur.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} ${unite}`;
        };
        const pourcent = maximum > 0 ? Math.min(100, Math.round((utilise / maximum) * 100)) : 100;
        document.querySelectorAll('.stockage').forEach(bloc => {
            bloc.hidden = false;
            const pourcentTexte = bloc.querySelector('.stockage-pourcent');
            if (pourcentTexte) {
                // Menu du compte : pourcentage à part, détail en dessous
                pourcentTexte.textContent = `${pourcent} %`;
                bloc.querySelector('.stockage-texte').textContent = `${taille(utilise)} utilisés sur ${taille(maximum)}`;
            } else {
                bloc.querySelector('.stockage-texte').textContent = `${taille(utilise)} / ${taille(maximum)}`;
            }
            const barre = bloc.querySelector('.jauge-remplie');
            barre.style.width = pourcent + '%';
            barre.classList.toggle('moyen', pourcent >= 70 && pourcent < 90);
            barre.classList.toggle('plein', pourcent >= 90);
        });
        // Conseil sous la jauge du menu : plus pressant quand l'espace se remplit
        const conseil = $('stockageConseil');
        conseil.textContent = pourcent >= 90 ? "Presque plein : libérez de l'espace"
            : pourcent >= 70 ? "Bientôt plein : faire du tri" : "Gérer mes enregistrements";
        $('btnGererStockage').classList.toggle('alerte', pourcent >= 70);
    } catch (err) {
        console.error("Erreur chargement stockage :", err);
    }
}

// =========================================================
// LECTEUR AUDIO
// =========================================================
function viderLecteurAudio() {
    if (urlAudioActuelle) URL.revokeObjectURL(urlAudioActuelle);
    urlAudioActuelle = null;
    lecteurAudio.removeAttribute('src');
    lecteurAudio.load();
    $('lienTelechargerAudio').removeAttribute('href');
    $('lecteurContainer').hidden = true;
    jetonOnde++;
    pics = null;
    majLecteur();
}

function chargerAudioDansLecteur(blob, nomFichier = 'enregistrement') {
    viderLecteurAudio();
    urlAudioActuelle = URL.createObjectURL(blob);
    lecteurAudio.src = urlAudioActuelle;
    const lien = $('lienTelechargerAudio');
    lien.href = urlAudioActuelle;
    lien.download = nomFichierAudio(nomFichier, blob.type);
    lecteurAudio.playbackRate = vitesseLecture;
    $('lecteurContainer').hidden = false;
    calculerOnde(blob);
    majSessionMedia(nomFichier);
    requestAnimationFrame(dessinerOnde);
}

/**
 * Les enregistrements WebM faits dans le navigateur n'indiquent pas leur durée : le lecteur
 * affiche alors une durée infinie et sa barre se cale à la fin. On force le navigateur à
 * parcourir le fichier (lecture placée très loin), ce qui lui donne la vraie durée, puis on revient au début.
 */
function corrigerDureeAudio() {
    if (Number.isFinite(lecteurAudio.duration)) return;
    const src = lecteurAudio.src;
    lecteurAudio.classList.add('calcul-duree');
    const terminer = () => {
        lecteurAudio.removeEventListener('durationchange', verifier);
        lecteurAudio.removeEventListener('timeupdate', verifier);
        lecteurAudio.classList.remove('calcul-duree');
    };
    const verifier = () => {
        if (lecteurAudio.src !== src) return terminer();   // un autre audio a été chargé entre-temps
        if (!Number.isFinite(lecteurAudio.duration)) return;
        terminer();
        lecteurAudio.currentTime = 0;
    };
    lecteurAudio.addEventListener('durationchange', verifier);
    lecteurAudio.addEventListener('timeupdate', verifier);
    lecteurAudio.currentTime = Number.MAX_SAFE_INTEGER;
}

// ---------- Lecteur sur mesure : onde, avance rapide, vitesse ----------
const VITESSES = [0.75, 1, 1.25, 1.5, 2];
const TAILLE_MAX_ONDE = 60 * 1024 * 1024;   // au-delà, pas de décodage (mémoire) : simple piste
const NB_PICS = 600;
let vitesseLecture = VITESSES.includes(Number(lireStockageLocal('gemini_vitesse'))) ? Number(lireStockageLocal('gemini_vitesse')) : 1;
let pics = null;          // amplitudes normalisées (0..1) de l'audio chargé
let jetonOnde = 0;        // invalide un décodage en cours quand un autre audio est chargé
let positionSurvol = null; // fraction survolée par la souris, pour l'aperçu

/** « 1:05 » ou « 1:02:05 ». */
function formaterTemps(secondes) {
    if (!Number.isFinite(secondes) || secondes < 0) return '0:00';
    const s = Math.floor(secondes);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

const dureeConnue = () => Number.isFinite(lecteurAudio.duration) && !lecteurAudio.classList.contains('calcul-duree') ? lecteurAudio.duration : 0;

/** Décode l'audio pour dessiner sa forme d'onde (sans bloquer la lecture). */
async function calculerOnde(blob) {
    const jeton = ++jetonOnde;
    pics = null;
    const Contexte = window.AudioContext || window.webkitAudioContext;
    if (!Contexte || blob.size > TAILLE_MAX_ONDE) return;
    let contexte;
    try {
        contexte = new Contexte();
        const tampon = await contexte.decodeAudioData(await blob.arrayBuffer());
        if (jeton !== jetonOnde) return;
        const donnees = tampon.getChannelData(0);
        const taille = Math.max(1, Math.floor(donnees.length / NB_PICS));
        const pas = Math.max(1, Math.floor(taille / 200));   // échantillonnage : rapide même pour une heure d'audio
        const resultat = new Float32Array(NB_PICS);
        let max = 0;
        for (let i = 0; i < NB_PICS; i++) {
            let pic = 0;
            const debut = i * taille, fin = Math.min(donnees.length, debut + taille);
            for (let j = debut; j < fin; j += pas) { const v = Math.abs(donnees[j]); if (v > pic) pic = v; }
            resultat[i] = pic;
            if (pic > max) max = pic;
        }
        if (max > 0) for (let i = 0; i < NB_PICS; i++) resultat[i] = Math.pow(resultat[i] / max, 0.7);
        pics = resultat;
        $('ondeAudio').classList.add('avec-onde');
        dessinerOnde();
    } catch {
        // Format non décodable par le navigateur : on garde la piste simple.
    } finally {
        contexte?.close?.();
    }
}

/** Dessine l'onde (ou une piste simple) avec la partie déjà écoutée en couleur. */
function dessinerOnde() {
    const canvas = $('ondeCanvas');
    const largeur = canvas.clientWidth, hauteur = canvas.clientHeight;
    if (!largeur || !hauteur) return;
    const ratio = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(largeur * ratio) || canvas.height !== Math.round(hauteur * ratio)) {
        canvas.width = Math.round(largeur * ratio);
        canvas.height = Math.round(hauteur * ratio);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, largeur, hauteur);

    const duree = dureeConnue();
    const avancement = duree ? Math.min(1, lecteurAudio.currentTime / duree) : 0;
    const xLecture = avancement * largeur;
    const degrade = ctx.createLinearGradient(0, 0, largeur, 0);
    degrade.addColorStop(0, '#FFC98A'); degrade.addColorStop(0.55, '#B69CFF'); degrade.addColorStop(1, '#FF7A8A');
    const xSurvol = positionSurvol === null ? null : positionSurvol * largeur;

    if (pics) {
        const largeurBarre = 3, ecart = 2, nb = Math.max(1, Math.floor((largeur + ecart) / (largeurBarre + ecart)));
        for (let i = 0; i < nb; i++) {
            const debut = Math.floor(i * pics.length / nb), fin = Math.max(debut + 1, Math.floor((i + 1) * pics.length / nb));
            let v = 0;
            for (let j = debut; j < fin; j++) v = Math.max(v, pics[j]);
            const h = Math.max(3, v * (hauteur - 4));
            const x = i * (largeurBarre + ecart);
            const centre = x + largeurBarre / 2;
            ctx.fillStyle = centre <= xLecture ? degrade
                : xSurvol !== null && centre <= xSurvol ? 'rgba(255, 255, 255, 0.55)' : 'rgba(255, 255, 255, 0.18)';
            arrondi(ctx, x, (hauteur - h) / 2, largeurBarre, h, 1.5);
        }
    } else {
        const y = hauteur / 2 - 2;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
        arrondi(ctx, 0, y, largeur, 4, 2);
        if (xSurvol !== null) { ctx.fillStyle = 'rgba(255, 255, 255, 0.28)'; arrondi(ctx, 0, y, xSurvol, 4, 2); }
        if (xLecture > 0) { ctx.fillStyle = degrade; arrondi(ctx, 0, y, xLecture, 4, 2); }
    }
    // Tête de lecture
    if (duree) {
        ctx.fillStyle = '#F4F0FF';
        ctx.shadowColor = 'rgba(182, 156, 255, 0.9)'; ctx.shadowBlur = 8;
        arrondi(ctx, Math.min(largeur - 2, Math.max(0, xLecture - 1)), 2, 2, hauteur - 4, 1);
        ctx.shadowBlur = 0;
    }
}

function arrondi(ctx, x, y, l, h, r) {
    if (l <= 0 || h <= 0) return;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, l, h, Math.min(r, l / 2, h / 2));
    else ctx.rect(x, y, l, h);
    ctx.fill();
}

/** Temps, bouton lecture/pause et accessibilité du curseur. */
function majLecteur() {
    const duree = dureeConnue();
    const enLecture = !lecteurAudio.paused && !lecteurAudio.ended;
    $('lecteurContainer').classList.toggle('en-lecture', enLecture);
    $('btnLecture').setAttribute('aria-label', enLecture ? "Mettre l'audio en pause" : "Lire l'audio");
    $('lecteurTemps').textContent = formaterTemps(lecteurAudio.currentTime);
    $('lecteurDuree').textContent = lecteurAudio.classList.contains('calcul-duree') ? '…' : formaterTemps(duree);
    const onde = $('ondeAudio');
    onde.setAttribute('aria-valuemax', String(Math.floor(duree)));
    onde.setAttribute('aria-valuenow', String(Math.floor(lecteurAudio.currentTime)));
    onde.setAttribute('aria-valuetext', `${formaterTemps(lecteurAudio.currentTime)} sur ${formaterTemps(duree)}`);
    $('btnReculer').disabled = $('btnAvancer').disabled = !duree;
    dessinerOnde();
}

/** Pendant la lecture : mise à jour fluide (60 images/s) plutôt qu'au rythme de « timeupdate ». */
function boucleLecture() {
    majLecteur();
    if (!lecteurAudio.paused && !lecteurAudio.ended) requestAnimationFrame(boucleLecture);
}

function basculerLecture() {
    if (!lecteurAudio.src) return;
    if (lecteurAudio.paused || lecteurAudio.ended) lecteurAudio.play().catch(() => {});
    else lecteurAudio.pause();
}

function deplacerLecture(secondes) {
    const duree = dureeConnue();
    if (!duree) return;
    lecteurAudio.currentTime = Math.min(duree, Math.max(0, secondes));
    majLecteur();
}

function changerVitesse() {
    const i = VITESSES.indexOf(vitesseLecture);
    vitesseLecture = VITESSES[(i + 1) % VITESSES.length];
    lecteurAudio.playbackRate = vitesseLecture;
    ecrireStockageLocal('gemini_vitesse', String(vitesseLecture));
    afficherVitesse();
}

function afficherVitesse() {
    const btn = $('btnVitesse');
    const texte = `${String(vitesseLecture).replace('.', ',')}×`;
    btn.textContent = texte;
    btn.setAttribute('aria-label', `Vitesse de lecture : ${texte}`);
    btn.classList.toggle('modifiee', vitesseLecture !== 1);
}

/** Commandes de l'écran verrouillé et du casque (mobile, Chrome, Safari). */
function majSessionMedia(titre) {
    if (!('mediaSession' in navigator)) return;
    try {
        navigator.mediaSession.metadata = new MediaMetadata({ title: String(titre || 'Enregistrement'), artist: 'Gemini Audio' });
        navigator.mediaSession.setActionHandler('play', () => lecteurAudio.play().catch(() => {}));
        navigator.mediaSession.setActionHandler('pause', () => lecteurAudio.pause());
        navigator.mediaSession.setActionHandler('seekbackward', () => deplacerLecture(lecteurAudio.currentTime - 10));
        navigator.mediaSession.setActionHandler('seekforward', () => deplacerLecture(lecteurAudio.currentTime + 10));
    } catch { /* actions non prises en charge */ }
}

/** Clic ou glissement sur l'onde, survol pour l'aperçu, flèches au clavier. */
function brancherOnde() {
    const onde = $('ondeAudio');
    const fraction = (e) => {
        const r = onde.getBoundingClientRect();
        return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    };
    const montrerSurvol = (f) => {
        const duree = dureeConnue();
        const bulle = $('lecteurSurvol');
        positionSurvol = duree ? f : null;
        bulle.hidden = !duree;
        if (duree) { bulle.textContent = formaterTemps(f * duree); bulle.style.left = `${f * 100}%`; }
        dessinerOnde();
    };
    let glisse = false;
    onde.addEventListener('pointerdown', (e) => {
        if (!dureeConnue()) return;
        glisse = true;
        onde.setPointerCapture(e.pointerId);
        onde.classList.add('glisse');
        deplacerLecture(fraction(e) * dureeConnue());
    });
    onde.addEventListener('pointermove', (e) => {
        const f = fraction(e);
        if (e.pointerType === 'mouse' || glisse) montrerSurvol(f);
        if (glisse) deplacerLecture(f * dureeConnue());
    });
    const finGlisse = () => { glisse = false; onde.classList.remove('glisse'); };
    onde.addEventListener('pointerup', finGlisse);
    onde.addEventListener('pointercancel', finGlisse);
    onde.addEventListener('pointerleave', () => { if (!glisse) { positionSurvol = null; $('lecteurSurvol').hidden = true; dessinerOnde(); } });
    onde.addEventListener('keydown', (e) => {
        const duree = dureeConnue();
        if (!duree) return;
        const pas = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5, PageDown: -30, PageUp: 30 }[e.key];
        if (pas !== undefined) deplacerLecture(lecteurAudio.currentTime + pas);
        else if (e.key === 'Home') deplacerLecture(0);
        else if (e.key === 'End') deplacerLecture(duree);
        else if (e.key === ' ' || e.key === 'Enter') basculerLecture();
        else return;
        e.preventDefault();
    });
    if ('ResizeObserver' in window) new ResizeObserver(() => dessinerOnde()).observe(onde);
}

/** Nom de fichier propre pour le téléchargement : « Réunion du 12-03.webm ». */
function nomFichierAudio(titre, mime) {
    const base = String(titre).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/\.[a-z0-9]{2,4}$/i, '').trim() || 'enregistrement';
    const type = String(mime || '').split(';')[0];
    const extensions = { 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav',
        'audio/aac': 'aac', 'audio/flac': 'flac', 'video/mp4': 'mp4', 'video/quicktime': 'mov' };
    return `${base.slice(0, 80)}.${extensions[type] || extensionPour(type)}`;
}

/** L'audio est protégé : on le télécharge avec le jeton puis on le lit localement. */
async function chargerAudioDepuisServeur(id) {
    viderLecteurAudio();
    try {
        const response = await fetch(`/audio/${encodeURIComponent(id)}`, {
            headers: { 'Authorization': `Bearer ${token()}` }
        });
        if (response.status === 401) return gererExpirationSession();
        if (!response.ok || idActuel !== id) return;
        const blob = await response.blob();
        if (idActuel !== id) return;
        chargerAudioDansLecteur(blob, titreActuel);
    } catch (err) {
        console.error("Erreur chargement audio :", err);
    }
}

// =========================================================
// DOCUMENT AFFICHÉ
// =========================================================
function viderDocument() {
    sauvegarderMaintenant();
    idActuel = null;
    texteOriginal = null;
    titreActuel = "Enregistrement";
    $('docTitre').textContent = "Votre prochain document";
    $('docMeta').textContent = "Enregistrez ou importez un audio : le résultat s'affichera ici.";
    afficherIconeDocument(null);
    $('document').classList.add('document-vide', 'document-accueil');
    resDiv.textContent = '';
    resDiv.removeAttribute('contenteditable');
    resDiv.dir = 'ltr';
    $('actionsContainer').hidden = true;
    $('panneauPdf').hidden = true;
    $('btnOuvrirPdf').setAttribute('aria-expanded', 'false');
    fermerPanneauTraduction();
    $('barreEdition').hidden = true;
    fermerRecherche();
    definirConcentration(false);
    reinitialiserTraduction();
    $('statutEmail').textContent = '';
    $('panneauAnalyse').hidden = true;
    $('document').classList.remove('document-sans-texte');
    definirEtatSauvegarde('');
    viderLecteurAudio();
    mettreAJourAffichageHistorique();
}

function afficherDocument(item) {
    if (item.id !== idActuel) sauvegarderMaintenant();   // modifications du document précédent
    idActuel = item.id;
    titreActuel = item.titre;
    texteOriginal = null;
    const audioSeul = estAudioSeul(item);
    const enCours = item.statut === STATUT_EN_COURS;
    $('docTitre').textContent = item.titre;
    $('document').classList.remove('document-vide', 'document-accueil');
    afficherIconeDocument(modeAffiche(item));
    resDiv.textContent = item.texte;
    afficherMetaDocument(item);
    resDiv.dir = 'ltr';
    resDiv.dataset.placeholder = enCours
        ? "Analyse en cours… Vous pouvez quitter la page : le résultat sera enregistré et s'affichera ici."
        : audioSeul ? "Pas encore de texte : lancez l'analyse ci-dessus." : "Le texte structuré apparaîtra ici.";
    if (audioSeul) resDiv.removeAttribute('contenteditable');
    else activerEdition();
    $('actionsContainer').hidden = audioSeul;
    $('panneauPdf').hidden = true;
    $('btnOuvrirPdf').setAttribute('aria-expanded', 'false');
    fermerPanneauTraduction();
    const panneauVisible = audioSeul && item.aAudio && !enCours;
    $('panneauAnalyse').hidden = !panneauVisible;
    // Rien à lire ni à corriger tant que l'audio n'est pas analysé : le panneau suffit.
    $('document').classList.toggle('document-sans-texte', panneauVisible);
    if (panneauVisible) preparerPanneauAnalyse(item);
    $('barreEdition').hidden = audioSeul;
    if (audioSeul) { fermerRecherche(); definirConcentration(false); }
    reinitialiserTraduction();
    $('statutEmail').textContent = '';
    definirEtatSauvegarde('');
    mettreAJourAffichageHistorique();
}

/** Format montré pour un élément : celui demandé pendant l'analyse, « audio » s'il n'est pas analysé. */
function modeAffiche(item) {
    if (estAudioSeul(item)) return MODE_AUDIO_SEUL;
    return (item.statut === STATUT_EN_COURS && item.modeDemande) || item.mode;
}

/** Pictogramme du format dans l'en-tête du document (null : aucun document ouvert). */
function afficherIconeDocument(mode) {
    const zone = $('docIcone');
    const connu = mode && ICONES_MODES[mode];
    zone.className = `document-icone mode-${connu ? mode : 'vide'}`;
    zone.replaceChildren(icone(connu ? ICONES_MODES[mode] : ['M12 3v2M12 19v2M5 12H3M21 12h-2', 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z'], 22));
}

/** Nombre de mots et durée de lecture du texte affiché (environ 230 mots par minute). */
function texteStatistiques() {
    const mots = (resDiv.innerText || resDiv.textContent || '').trim().split(/\s+/).filter(Boolean).length;
    if (mots === 0) return '';
    const minutes = Math.max(1, Math.round(mots / 230));
    return `${mots.toLocaleString('fr-FR')} mot${mots > 1 ? 's' : ''} · ${minutes} min de lecture`;
}

/** Ligne d'informations sous le titre : format, date, audio, longueur du texte. */
function afficherMetaDocument(item) {
    const meta = $('docMeta');
    meta.replaceChildren();
    const puce = (classe, texte, traces) => {
        const el = element('span', `puce-meta ${classe}`);
        if (traces) el.appendChild(icone(traces, 13));
        el.appendChild(document.createTextNode(texte));
        meta.appendChild(el);
        return el;
    };
    const mode = modeAffiche(item);
    if (item.statut === STATUT_EN_COURS) puce('etiquette etiquette-cours', 'Analyse en cours');
    else if (item.statut === STATUT_ERREUR) puce('etiquette etiquette-erreur', "Échec de l'analyse");
    else puce(`puce-format mode-${ICONES_MODES[mode] ? mode : 'resume'}`, libelleEtat(item));
    puce('', formaterDate(item.date), ['M12 7v5l3 2', 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z']);
    if (!estAudioSeul(item)) {
        puce('', item.aAudio ? 'Audio joint' : 'Sans audio', ['M9 18V5l12-2v13', 'M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M18 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6z']);
        const stats = puce('puce-stats', texteStatistiques());
        stats.id = 'docStats';
        stats.hidden = !stats.textContent;
    }
}

/** Met à jour le nombre de mots pendant l'édition. */
function majStatistiques() {
    const stats = document.getElementById('docStats');
    if (!stats) return;
    stats.textContent = texteStatistiques();
    stats.hidden = !stats.textContent;
}

/** Affiche un message dans la zone du document (pendant le traitement ou en cas d'erreur). */
function messageDocument(titre, meta) {
    sauvegarderMaintenant();
    idActuel = null;
    $('docTitre').textContent = titre;
    $('docMeta').textContent = meta;
    afficherIconeDocument(null);
    $('document').classList.add('document-vide');
    $('document').classList.remove('document-accueil');
    resDiv.textContent = '';
    resDiv.removeAttribute('contenteditable');
    $('actionsContainer').hidden = true;
    $('panneauPdf').hidden = true;
    $('barreEdition').hidden = true;
    fermerRecherche();
    definirConcentration(false);
    reinitialiserTraduction();
    $('panneauAnalyse').hidden = true;
    $('document').classList.remove('document-sans-texte');
    definirEtatSauvegarde('');
}

// =========================================================
// SAUVEGARDE AUTOMATIQUE DES MODIFICATIONS
// Chaque modification du texte est enregistrée peu après la dernière frappe,
// ainsi qu'au changement de document, à la déconnexion et à la fermeture de l'onglet.
// =========================================================
function definirEtatSauvegarde(texte, type = '') {
    definirStatut($('etatSauvegarde'), texte, type);
}

function planifierSauvegarde() {
    if (!idActuel) return;
    clearTimeout(minuterieSauvegarde);
    definirEtatSauvegarde("Modifications en attente…");
    minuterieSauvegarde = setTimeout(() => sauvegarderMaintenant(), DELAI_SAUVEGARDE_AUTO);
}

/** Envoie tout de suite la sauvegarde en attente (s'il y en a une). */
function sauvegarderMaintenant({ fermeture = false } = {}) {
    if (minuterieSauvegarde === null) return;
    clearTimeout(minuterieSauvegarde);
    minuterieSauvegarde = null;

    const id = idActuel;
    const texte = texteResultat();   // lu tout de suite, avant que l'affichage ne change
    const item = historiqueTranscriptions.find(i => i.id === id);
    if (!id || !token()) return;
    if (!texte) return definirEtatSauvegarde("Le texte est vide : il n'a pas été enregistré.", 'erreur');
    if (item && item.texte === texte) return definirEtatSauvegarde("Enregistré", 'succes');

    definirEtatSauvegarde("Enregistrement…");
    const envoyer = () => appelApi(`/historique/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ texte }),
        keepalive: fermeture   // la requête part même si l'onglet se ferme
    }).then(data => {
        if (data.success && item) item.texte = texte;
        if (id !== idActuel || minuterieSauvegarde !== null) return;   // une autre sauvegarde a pris le relais
        if (data.success) {
            definirEtatSauvegarde("Enregistré", 'succes');
            mettreAJourAffichageHistorique();
        } else {
            definirEtatSauvegarde(data.error || "Impossible d'enregistrer les modifications.", 'erreur');
        }
    }).catch(() => {
        if (id === idActuel && token()) definirEtatSauvegarde("Hors ligne : modifications non enregistrées.", 'erreur');
    });
    // Les sauvegardes partent l'une après l'autre : la dernière version gagne toujours.
    if (fermeture) envoyer();
    else fileSauvegardes = fileSauvegardes.then(envoyer, envoyer);
}

// =========================================================
// PROGRESSION DE L'ANALYSE
// =========================================================
// Étapes affichées : 1 Envoi, 2 Compression, 3 Transcription, 4 Fusion, 5 Prêt
const STATUTS_TACHE_ACTIFS = ['queued', 'compressing', 'uploading', 'transcribing', 'merging'];
const ETAPE_DU_STATUT = { queued: 2, compressing: 2, uploading: 3, transcribing: 3, merging: 4, completed: 5 };
const LIBELLES_STATUTS = {
    queued: "En file d'attente…",
    compressing: "Compression de l'audio…",
    uploading: "Envoi de l'audio à Gemini…",
    transcribing: "Transcription par Gemini…",
    merging: "Fusion et rédaction du document…"
};
// L'envoi du fichier occupe le premier quart de la barre, l'analyse sur le serveur le reste.
const PART_ENVOI = 25;

const etapes = () => document.querySelectorAll('.etapes li');

function etatEtape(numero, etat) {
    const li = document.querySelector(`.etapes li[data-etape="${numero}"]`);
    if (li) li.dataset.etat = etat;
}

function masquerProgression() {
    $('progression').hidden = true;
    $('btnAnnuler').hidden = true;
}

function largeurBarre(pourcent) {
    $('progressionBarre').style.width = `${Math.max(0, Math.min(100, Math.round(pourcent)))}%`;
}

function demarrerPipeline() {
    const p = $('progression');
    p.hidden = false;
    p.dataset.etat = 'encours';
    largeurBarre(0);
    $('etapeEnvoi').textContent = '0 %';
    etapes().forEach(li => { li.dataset.etat = ''; });
    etatEtape(1, 'encours');
    $('btnAnnuler').hidden = false;
}

let televersementTermine = false;
function actualiserUploadProgress(pourcent) {
    largeurBarre(pourcent * PART_ENVOI / 100);
    $('etapeEnvoi').textContent = pourcent < 100 ? `${pourcent} %` : '';
    if (pourcent < 100 || televersementTermine) return;
    televersementTermine = true;
    etatEtape(1, 'ok');
    etatEtape(2, 'encours');
}

/** Affiche l'avancement d'une tâche du serveur (statut et pourcentage). */
function afficherAvancementTache(job) {
    const etape = ETAPE_DU_STATUT[job.status] || 2;
    for (let n = 1; n <= 5; n++) etatEtape(n, n < etape ? 'ok' : n === etape ? 'encours' : '');
    $('etapeEnvoi').textContent = '';
    largeurBarre(PART_ENVOI + (job.progress || 0) * (100 - PART_ENVOI) / 100);
}

function finaliserPipelineSucces() {
    $('progression').dataset.etat = 'ok';
    [1, 2, 3, 4, 5].forEach(n => etatEtape(n, 'ok'));
    largeurBarre(100);
    $('btnAnnuler').hidden = true;
    setTimeout(() => { if (!requeteEnCours) masquerProgression(); }, 2500);
}

function erreurPipeline() {
    $('progression').dataset.etat = 'erreur';
    const enCours = document.querySelector('.etapes li[data-etat="encours"]');
    if (enCours) enCours.dataset.etat = 'erreur';
    $('btnAnnuler').hidden = true;
}

function annulerPipeline() {
    masquerProgression();
}

function verrouillerEnvoi(verrouiller) {
    window.Orbe?.analyse(verrouiller);
    $('indicateurAnalyse').hidden = !verrouiller;   // rappel dans la barre du haut
    $('navPointAnalyse').hidden = !verrouiller;      // et sur le bouton Studio (mobile)
    $('zoneDepot').classList.toggle('desactive', verrouiller);
    $('inputFileAudio').disabled = verrouiller;
    if (!mediaRecorder || mediaRecorder.state === 'inactive') $('btnEnregistrer').disabled = verrouiller;
    $('btnAnalyserAudio').disabled = verrouiller;
}

function annulerAnalyse() {
    const suivi = Boolean(requeteEnCours?.suivi);
    if (requeteEnCours) {
        requeteEnCours.abort();   // envoi : coupé ; analyse suivie : annulée sur le serveur
        requeteEnCours = null;
    }
    verrouillerEnvoi(false);
    annulerPipeline();
    // L'audio était déjà sauvegardé : il reste dans la bibliothèque.
    if (suivi) return definirStatut(statut, "Analyse annulée. L'audio reste dans « Audios ».", 'alerte');
    if (televersementTermine) {
        // L'audio a été reçu, donc sans doute déjà sauvegardé par le serveur : on recharge la bibliothèque.
        definirStatut(statut, "Analyse annulée. L'audio est conservé dans « Audios ».", 'alerte');
        messageDocument("Aucun document ouvert", "Analyse annulée. L'audio est conservé dans la bibliothèque, onglet « Audios ».");
        setTimeout(() => { if (token()) chargerHistoriqueDepuisBDD(); }, 1500);
    } else {
        definirStatut(statut, "Envoi annulé.", 'alerte');
        messageDocument("Aucun document ouvert", "Envoi annulé avant la fin : rien n'a été enregistré.");
    }
}

// =========================================================
// SAUVEGARDE LOCALE DES ENREGISTREMENTS (IndexedDB)
// Chaque seconde d'audio est écrite sur l'appareil pendant l'enregistrement : un rechargement,
// un onglet fermé ou une coupure ne font rien perdre. L'enregistrement est effacé de l'appareil
// une fois reçu par le serveur.
// =========================================================
const BaseLocale = (() => {
    let ouverture = null;
    const requete = (r) => new Promise((ok, ko) => { r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); });
    const fin = (t) => new Promise((ok, ko) => { t.oncomplete = () => ok(); t.onerror = t.onabort = () => ko(t.error); });
    const plageMorceaux = (id) => IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);

    function ouvrir() {
        if (!window.indexedDB) return Promise.reject(new Error("IndexedDB indisponible"));
        ouverture ??= new Promise((ok, ko) => {
            const r = indexedDB.open('gemini-audio', 1);
            r.onupgradeneeded = () => {
                r.result.createObjectStore('enregistrements', { keyPath: 'id' });
                r.result.createObjectStore('morceaux', { keyPath: ['id', 'n'] });
            };
            r.onsuccess = () => ok(r.result);
            r.onerror = () => { ouverture = null; ko(r.error); };
        });
        return ouverture;
    }

    return {
        /** Écrit un morceau (en ArrayBuffer : plus sûr que Blob sur Safari) et met à jour la fiche. */
        async ajouter(meta, n, donnees) {
            const db = await ouvrir();
            const t = db.transaction(['enregistrements', 'morceaux'], 'readwrite');
            t.objectStore('morceaux').put({ id: meta.id, n, donnees });
            t.objectStore('enregistrements').put(meta);
            return fin(t);
        },
        async majFiche(meta) {
            const db = await ouvrir();
            const t = db.transaction('enregistrements', 'readwrite');
            t.objectStore('enregistrements').put(meta);
            return fin(t);
        },
        async lister(email) {
            const db = await ouvrir();
            const fiches = await requete(db.transaction('enregistrements').objectStore('enregistrements').getAll());
            return fiches.filter(f => f.email === email && f.taille > 0).sort((a, b) => b.debut - a.debut);
        },
        async lireAudio(fiche) {
            const db = await ouvrir();
            const morceaux = await requete(db.transaction('morceaux').objectStore('morceaux').getAll(plageMorceaux(fiche.id)));
            morceaux.sort((a, b) => a.n - b.n);
            return new Blob(morceaux.map(m => m.donnees), { type: fiche.mime });
        },
        async supprimer(id) {
            const db = await ouvrir();
            const t = db.transaction(['enregistrements', 'morceaux'], 'readwrite');
            t.objectStore('enregistrements').delete(id);
            t.objectStore('morceaux').delete(plageMorceaux(id));
            return fin(t);
        }
    };
})();

let sauvegardeEnCours = null;   // { fiche, chaine, n, ok } de l'enregistrement en cours
let idSauvegardeEnvoyee = null; // enregistrement local en cours d'envoi (masqué de la liste à récupérer)

/** Ouvre une sauvegarde locale pour un nouvel enregistrement. */
function commencerSauvegardeLocale(mime) {
    const fiche = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        email: localStorage.getItem('gemini_email') || '', mime, debut: Date.now(), duree: 0, taille: 0
    };
    sauvegardeEnCours = { fiche, chaine: Promise.resolve(), n: 0, ok: true };
    // Demande au navigateur de ne pas effacer ces données en cas de manque de place.
    navigator.storage?.persist?.().catch(() => {});
    return sauvegardeEnCours;
}

/** Ajoute un morceau à la sauvegarde ; les écritures sont faites dans l'ordre, l'une après l'autre. */
function sauvegarderMorceau(sauvegarde, morceau) {
    if (!sauvegarde?.ok) return;
    const n = sauvegarde.n++;
    sauvegarde.chaine = sauvegarde.chaine.then(async () => {
        if (!sauvegarde.ok) return;
        const donnees = await morceau.arrayBuffer();
        sauvegarde.fiche.duree = Date.now() - sauvegarde.fiche.debut;
        sauvegarde.fiche.taille += donnees.byteLength;
        await BaseLocale.ajouter(sauvegarde.fiche, n, donnees);
        if (n === 0 && mediaRecorder?.state === 'recording') {
            definirStatut(statut, "Enregistrement en cours… sauvegardé au fur et à mesure sur cet appareil.");
        }
    }).catch((erreur) => {
        // Navigation privée, espace plein… : l'enregistrement continue, gardé en mémoire seulement.
        console.warn("Sauvegarde locale impossible :", erreur);
        sauvegarde.ok = false;
    });
}

/** Efface une sauvegarde locale (après réception par le serveur, ou à la demande). */
async function oublierSauvegardeLocale(id, chaine = Promise.resolve()) {
    try {
        await chaine;   // attend les dernières écritures pour ne pas laisser de morceau orphelin
        await BaseLocale.supprimer(id);
    } catch (erreur) {
        console.warn("Suppression de la sauvegarde locale impossible :", erreur);
    }
}

/** Liste des enregistrements gardés sur l'appareil mais jamais reçus par le serveur. */
async function afficherEnregistrementsRecuperables() {
    const zone = $('enregistrementsRecuperes');
    let fiches = [];
    try {
        fiches = await BaseLocale.lister(localStorage.getItem('gemini_email') || '');
    } catch { /* IndexedDB indisponible : rien à proposer */ }
    const actif = sauvegardeEnCours?.fiche.id;
    fiches = fiches.filter(f => f.id !== actif && f.id !== idSauvegardeEnvoyee);
    zone.replaceChildren();
    zone.hidden = fiches.length === 0;
    if (zone.hidden) return;

    const entete = element('div', 'recuperation-entete');
    const pictogramme = element('span', 'recuperation-icone');
    pictogramme.appendChild(icone(['M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z', 'M19 11a7 7 0 0 1-14 0', 'M12 18v3'], 18));
    const textes = element('div', 'recuperation-textes');
    textes.append(
        element('strong', '', fiches.length > 1 ? `${fiches.length} enregistrements non envoyés` : "Enregistrement non envoyé"),
        element('span', '', "Il a été gardé sur cet appareil après une interruption. Envoyez-le pour l'analyser.")
    );
    entete.append(pictogramme, textes);
    zone.appendChild(entete);

    fiches.forEach(fiche => {
        const ligne = element('div', 'recuperation-ligne');
        const date = new Date(fiche.debut).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
        const mo = fiche.taille / (1024 * 1024);
        const infos = element('span', 'recuperation-infos');
        infos.append(
            element('span', 'recuperation-date', date),
            element('span', 'recuperation-meta', `${formaterTemps(fiche.duree / 1000)} · ${mo < 0.1 ? '< 0,1' : mo.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Mo`)
        );
        const envoyer = element('button', 'btn btn-primaire btn-petit', 'Envoyer et analyser');
        envoyer.type = 'button';
        envoyer.disabled = Boolean(requeteEnCours) || mediaRecorder?.state === 'recording';
        envoyer.addEventListener('click', () => envoyerEnregistrementRecupere(fiche, envoyer));
        const telecharger = element('button', 'btn-icone recuperation-action');
        telecharger.type = 'button';
        telecharger.title = "Télécharger sur l'appareil";
        telecharger.setAttribute('aria-label', `Télécharger l'enregistrement du ${date}`);
        telecharger.appendChild(icone(['M12 4v12M7 11l5 5 5-5M4 20h16']));
        telecharger.addEventListener('click', () => telechargerEnregistrementRecupere(fiche));
        const supprimer = element('button', 'btn-icone recuperation-action recuperation-supprimer');
        supprimer.type = 'button';
        supprimer.title = 'Supprimer';
        supprimer.setAttribute('aria-label', `Supprimer l'enregistrement du ${date}`);
        supprimer.appendChild(iconeCorbeille());
        supprimer.addEventListener('click', async () => {
            if (!confirm("Supprimer définitivement cet enregistrement de l'appareil ? Il n'a jamais été envoyé.")) return;
            await oublierSauvegardeLocale(fiche.id);
            afficherEnregistrementsRecuperables();
        });
        const actions = element('span', 'recuperation-actions');
        actions.append(envoyer, telecharger, supprimer);
        ligne.append(infos, actions);
        zone.appendChild(ligne);
    });
}

async function envoyerEnregistrementRecupere(fiche, bouton) {
    if (requeteEnCours || mediaRecorder?.state === 'recording') return;
    bouton.disabled = true;
    try {
        const blob = await BaseLocale.lireAudio(fiche);
        if (!blob.size) throw new Error("vide");
        const date = new Date(fiche.debut).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
        envoyerAuServeur(blob, `enregistrement.${extensionPour(fiche.mime)}`, `Enregistrement du ${date}`, { idSauvegarde: fiche.id });
    } catch {
        bouton.disabled = false;
        definirStatut(statut, "Impossible de relire cet enregistrement sur l'appareil.", 'erreur');
    }
}

async function telechargerEnregistrementRecupere(fiche) {
    try {
        const blob = await BaseLocale.lireAudio(fiche);
        const url = URL.createObjectURL(blob);
        const lien = element('a');
        lien.href = url;
        lien.download = nomFichierAudio(`Enregistrement ${new Date(fiche.debut).toLocaleString('fr-FR').replace(/[/:]/g, '-')}`, fiche.mime);
        document.body.appendChild(lien);
        lien.click();
        lien.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch {
        definirStatut(statut, "Impossible de relire cet enregistrement sur l'appareil.", 'erreur');
    }
}

// Écran allumé pendant l'enregistrement : sur mobile, la mise en veille peut couper le micro.
let verrouEcran = null;
async function garderEcranAllume() {
    if (!navigator.wakeLock || verrouEcran) return;
    try {
        verrouEcran = await navigator.wakeLock.request('screen');
        verrouEcran.addEventListener('release', () => { verrouEcran = null; });
    } catch { /* refusé (batterie faible…) : sans conséquence */ }
}
function libererEcran() {
    verrouEcran?.release().catch(() => {});
    verrouEcran = null;
}

// =========================================================
// ENREGISTREMENT MICRO
// =========================================================
function choisirFormatEnregistrement() {
    const candidats = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
    return candidats.find(t => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
}

function extensionPour(mime) {
    if (mime.includes('mp4')) return 'm4a';
    if (mime.includes('ogg')) return 'ogg';
    return 'webm';
}

function arreterMicro() {
    if (fluxMicro) fluxMicro.getTracks().forEach(piste => piste.stop());
    fluxMicro = null;
    window.Orbe?.silence();
}

function arreterMinuterie() {
    clearInterval(minuterieEnregistrement);
    minuterieEnregistrement = null;
}

function reinitialiserBoutonEnregistrer() {
    const btn = $('btnEnregistrer');
    btn.classList.remove('en-cours');
    btn.querySelector('.libelle').textContent = "Enregistrer";
    btn.setAttribute('aria-pressed', 'false');
}

const libelleArret = () => "Arrêter et analyser";

function dureeEcoulee() {
    const s = Math.floor((Date.now() - debutEnregistrement) / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

async function demarrerEnregistrement() {
    if (!window.MediaRecorder || !navigator.mediaDevices?.getUserMedia) {
        definirStatut(statut, "L'enregistrement audio n'est pas pris en charge par ce navigateur.", 'erreur');
        return;
    }
    try {
        fluxMicro = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }
        });
        const format = choisirFormatEnregistrement();
        mediaRecorder = format ? new MediaRecorder(fluxMicro, { mimeType: format }) : new MediaRecorder(fluxMicro);
        audioChunks = [];

        const sauvegarde = commencerSauvegardeLocale((mediaRecorder.mimeType || format || 'audio/webm').split(';')[0]);
        mediaRecorder.ondataavailable = e => {
            if (!e.data || e.data.size === 0) return;
            audioChunks.push(e.data);
            sauvegarderMorceau(sauvegarde, e.data);
        };
        mediaRecorder.onstop = () => {
            arreterMicro();   // éteint le micro (et le voyant du navigateur)
            libererEcran();
            if (sauvegardeEnCours === sauvegarde) sauvegardeEnCours = null;
            // Type réel produit par le navigateur (audio/mp4 sur Safari/iOS, audio/webm ailleurs)
            const mime = (mediaRecorder.mimeType || audioChunks[0]?.type || 'audio/webm').split(';')[0];
            const blob = new Blob(audioChunks, { type: mime });
            if (blob.size === 0) {
                definirStatut(statut, "Aucun son n'a été enregistré.", 'erreur');
                oublierSauvegardeLocale(sauvegarde.fiche.id, sauvegarde.chaine);
                return;
            }
            sauvegarde.fiche.mime = mime;
            sauvegarde.chaine = sauvegarde.chaine.then(() => sauvegarde.ok && BaseLocale.majFiche(sauvegarde.fiche)).catch(() => {});
            const date = new Date().toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
            envoyerAuServeur(blob, `enregistrement.${extensionPour(mime)}`, `Enregistrement du ${date}`,
                { idSauvegarde: sauvegarde.ok ? sauvegarde.fiche.id : null, chaineSauvegarde: sauvegarde.chaine });
        };
        // Micro débranché ou pris par une autre application : on arrête proprement et on garde ce qui a été enregistré.
        fluxMicro.getAudioTracks()[0]?.addEventListener('ended', () => {
            if (mediaRecorder?.state !== 'recording') return;
            micCoupe = true;
            arreterEnregistrement();
        });
        mediaRecorder.onerror = () => { if (mediaRecorder?.state !== 'inactive') arreterEnregistrement(); };

        mediaRecorder.start(1000);
        garderEcranAllume();
        afficherEnregistrementsRecuperables();   // désactive « Envoyer » le temps de l'enregistrement
        window.Orbe?.ecouter(fluxMicro);   // l'orbe réagit au volume de la voix
        debutEnregistrement = Date.now();
        const btn = $('btnEnregistrer');
        btn.classList.add('en-cours');
        btn.setAttribute('aria-pressed', 'true');
        const majLibelle = () => { btn.querySelector('.libelle').textContent = `${libelleArret()} · ${dureeEcoulee()}`; };
        majLibelle();
        minuterieEnregistrement = setInterval(majLibelle, 500);
        $('zoneDepot').classList.add('desactive');
        definirStatut(statut, "Enregistrement en cours… parlez normalement.");
    } catch (e) {
        arreterMicro();
        definirStatut(statut, e.name === 'NotAllowedError'
            ? "Accès au micro refusé. Autorisez-le dans les réglages du navigateur."
            : "Impossible d'utiliser le micro : " + e.message, 'erreur');
    }
}

function arreterEnregistrement() {
    arreterMinuterie();
    reinitialiserBoutonEnregistrer();
    $('zoneDepot').classList.remove('desactive');
    if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
}

// =========================================================
// FICHIER (sélection ou glisser-déposer)
// =========================================================
function traiterFichier(fichier) {
    if (!fichier) return;
    if (!/^(audio|video)\//.test(fichier.type)) {
        definirStatut(statut, "Ce fichier n'est pas un fichier audio ou vidéo.", 'erreur');
        return;
    }
    if (fichier.size > tailleMaxMo * 1024 * 1024) {
        definirStatut(statut, `Fichier trop volumineux (${texteTaille(tailleMaxMo)} maximum).`, 'erreur');
        return;
    }
    envoyerAuServeur(fichier, fichier.name, fichier.name.replace(/\.[^.]+$/, ''));
}

// =========================================================
// ENVOI AU SERVEUR (par morceaux, avec reprise après coupure)
// =========================================================
const ESSAIS_MORCEAU = 8;   // essais successifs d'un même morceau avant d'abandonner

function pause(ms, signal) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(signal.reason);
        const minuterie = setTimeout(resolve, ms);
        signal?.addEventListener('abort', () => { clearTimeout(minuterie); reject(signal.reason); }, { once: true });
    });
}

/** Erreur à ne pas réessayer (fichier refusé, envoi expiré…). */
class ErreurDefinitive extends Error {}

/**
 * Envoie le fichier en morceaux de 8 Mo. Après une coupure, l'envoi reprend là où il s'était
 * arrêté : un gros fichier (3 h d'audio) n'est plus perdu sur une erreur réseau.
 * Renvoie l'identifiant de l'envoi.
 */
async function televerserParMorceaux(blob, nomFichier, { signal, surProgression, surCoupure }) {
    const creation = await appelApi('/api/uploads', {
        method: 'POST',
        body: JSON.stringify({ taille: blob.size, mime: blob.type || 'application/octet-stream', nom: nomFichier }),
        signal
    });
    if (!creation.success) throw new ErreurDefinitive(creation.error || "L'envoi n'a pas pu commencer.");
    const url = `/api/uploads/${encodeURIComponent(creation.uploadId)}`;
    const tailleMorceau = creation.tailleMorceau || 8 * 1024 * 1024;

    try {
        let recu = 0, echecs = 0;
        surProgression(0);
        while (recu < blob.size) {
            try {
                const reponse = await fetch(url, {
                    method: 'PUT',
                    headers: {
                        'Authorization': `Bearer ${token()}`,
                        'Content-Type': 'application/octet-stream',
                        'X-Offset': String(recu)
                    },
                    body: blob.slice(recu, Math.min(recu + tailleMorceau, blob.size)),
                    signal
                });
                if (reponse.status === 401) {
                    gererExpirationSession();
                    throw new ErreurDefinitive("Session expirée.");
                }
                const data = await reponse.json().catch(() => ({}));
                if (reponse.ok && data.success) {
                    recu = data.recu;
                    echecs = 0;
                    surProgression(Math.floor(recu / blob.size * 100));
                    continue;
                }
                if (reponse.status === 409 && Number.isFinite(data.recu)) { recu = data.recu; continue; }   // recalage
                if (reponse.status >= 400 && reponse.status < 500) throw new ErreurDefinitive(data.error || "Envoi refusé par le serveur.");
                throw new Error(data.error || `Erreur du serveur (${reponse.status}).`);
            } catch (erreur) {
                if (signal.aborted || erreur instanceof ErreurDefinitive) throw erreur;
                if (++echecs > ESSAIS_MORCEAU) throw new Error("Connexion trop instable : l'envoi n'a pas pu se terminer. Réessayez.");
                surCoupure?.(echecs);
                await pause(Math.min(2000 * 2 ** (echecs - 1), 30000), signal);
                // Où en est le serveur ? (le morceau a peut-être été reçu avant la coupure)
                const etat = await appelApi(url, { signal }).catch(() => null);
                if (etat?.success) recu = etat.recu;
                else if (etat && !etat.success) throw new ErreurDefinitive(etat.error || "Envoi expiré.");
            }
        }
        return creation.uploadId;
    } catch (erreur) {
        fetch(url, { method: 'DELETE', headers: { 'Authorization': `Bearer ${token()}` }, keepalive: true }).catch(() => {});
        throw erreur;
    }
}

async function envoyerAuServeur(audioBlob, nomFichier, titre, { idSauvegarde = null, chaineSauvegarde } = {}) {
    if (requeteEnCours) return;   // une analyse à la fois
    idSauvegardeEnvoyee = idSauvegarde;
    afficherEnregistrementsRecuperables();
    definirStatut(statut, micCoupe ? "Le micro a été coupé : l'enregistrement a été arrêté. Envoi de l'audio…" : "Envoi de l'audio…", micCoupe ? 'alerte' : '');
    micCoupe = false;
    messageDocument(titre, "Analyse en cours… le résultat s'affichera ici.");
    chargerAudioDansLecteur(audioBlob, titre);
    verrouillerEnvoi(true);
    definirSidebar(false);
    televersementTermine = false;
    demarrerPipeline();

    const controleur = new AbortController();
    const requete = { abort: () => controleur.abort(new DOMException('Envoi annulé', 'AbortError')) };
    requeteEnCours = requete;
    const terminer = () => {
        if (requeteEnCours === requete) requeteEnCours = null;
        verrouillerEnvoi(false);
        $('inputFileAudio').value = '';
    };

    try {
        const uploadId = await televerserParMorceaux(audioBlob, nomFichier, {
            signal: controleur.signal,
            surProgression: (pourcent) => {
                actualiserUploadProgress(pourcent);
                definirStatut(statut, pourcent < 100 ? `Envoi de l'audio (${pourcent} %)…` : "Audio reçu. Lancement de l'analyse…");
            },
            surCoupure: (essai) => definirStatut(statut, `Connexion perdue : reprise de l'envoi (essai ${essai})…`, 'alerte')
        });
        actualiserUploadProgress(100);
        const data = await appelApi(`/api/uploads/${encodeURIComponent(uploadId)}/terminer`, {
            method: 'POST',
            body: JSON.stringify({ titre, mode: modeChoisi, hautePrecision: $('caseHautePrecision').checked }),
            signal: controleur.signal
        });
        terminer();
        if (!data.success) throw new Error(data.error || "L'analyse n'a pas pu être lancée.");
        // Le serveur a l'audio : la copie gardée sur l'appareil n'est plus utile.
        idSauvegardeEnvoyee = null;
        if (idSauvegarde) oublierSauvegardeLocale(idSauvegarde, chaineSauvegarde).then(afficherEnregistrementsRecuperables);
        else afficherEnregistrementsRecuperables();

        // Audio reçu et sauvegardé : l'analyse continue sur le serveur, on suit la tâche.
        const nouvelItem = versItemHistorique(data);
        historiqueTranscriptions.unshift(nouvelItem);
        afficherDocument(nouvelItem);
        actualiserStockage();
        suivreAnalyse(nouvelItem, data.avertissement);
    } catch (erreur) {
        terminer();
        if (idSauvegarde) {
            // Pas reçu par le serveur : l'enregistrement reste sur l'appareil, prêt à être renvoyé.
            idSauvegardeEnvoyee = null;
            Promise.resolve(chaineSauvegarde).finally(afficherEnregistrementsRecuperables);
        }
        if (controleur.signal.aborted || !token()) return;   // annulation : annulerAnalyse() a déjà tout affiché
        erreurPipeline();
        const message = erreur?.message && !/fetch|network/i.test(erreur.message)
            ? erreur.message
            : "Erreur réseau : impossible de joindre le serveur.";
        definirStatut(statut, message, 'erreur');
        messageDocument("L'envoi a échoué", idSauvegarde ? `${message} L'enregistrement est gardé sur cet appareil : vous pouvez le renvoyer.` : message);
        viderLecteurAudio();
        if (televersementTermine) setTimeout(() => { if (token()) chargerHistoriqueDepuisBDD(); }, 1500);
    }
}

/** Libellé de l'état d'un enregistrement : format, « Analyse en cours (Réunion) », « Échec de l'analyse »… */
function libelleEtat(item) {
    if (item.statut === STATUT_EN_COURS) {
        const format = LIBELLES_MODES[item.modeDemande];
        return format ? `Analyse en cours (${format})` : "Analyse en cours";
    }
    if (item.statut === STATUT_ERREUR) return "Échec de l'analyse";
    return LIBELLES_MODES[item.mode] || "Résumé";
}

// Formats proposés dans le panneau d'analyse : libellé et ce que contient le document.
const FORMATS_ANALYSE = [
    { mode: 'resume', nom: 'Résumé', desc: "L'essentiel en quelques paragraphes" },
    { mode: 'cours', nom: 'Cours + quiz', desc: 'Notes de cours et questions de révision' },
    { mode: 'reunion', nom: 'Réunion', desc: 'Décisions, actions et responsables' },
    { mode: 'bullet', nom: 'Puces', desc: 'Les points clés en liste' },
    { mode: 'todo', nom: 'Tâches', desc: 'Une liste de choses à faire' },
    { mode: 'brut', nom: 'Transcription', desc: 'Le texte mot pour mot' }
];

function modeAnalyseChoisi() {
    return document.querySelector('input[name="modeAnalyse"]:checked')?.value || 'resume';
}

/** Cartes des formats, construites une fois (sans innerHTML). */
function construireFormatsAnalyse() {
    const zone = $('choixModeAnalyse');
    FORMATS_ANALYSE.forEach(f => {
        const carte = element('label', `format-analyse mode-${f.mode}`);
        carte.dataset.mode = f.mode;
        const radio = element('input', 'sr-only');
        radio.type = 'radio'; radio.name = 'modeAnalyse'; radio.value = f.mode;
        radio.addEventListener('change', majBoutonAnalyse);
        const pictogramme = element('span', 'format-analyse-icone');
        pictogramme.appendChild(icone(ICONES_MODES[f.mode], 17));
        const textes = element('span', 'format-analyse-textes');
        textes.append(element('span', 'format-analyse-nom', f.nom), element('span', 'format-analyse-desc', f.desc));
        carte.append(radio, pictogramme, textes);
        zone.appendChild(carte);
    });
}

function majBoutonAnalyse() {
    const format = FORMATS_ANALYSE.find(f => f.mode === modeAnalyseChoisi());
    const echec = $('panneauAnalyse').classList.contains('echec');
    $('btnAnalyserLibelle').textContent = `${echec ? 'Relancer' : 'Analyser'} · ${format ? format.nom : 'Résumé'}`;
}

/** Remplit le panneau pour un audio non analysé ou dont l'analyse a échoué. */
function preparerPanneauAnalyse(item) {
    const echec = item.statut === STATUT_ERREUR;
    const panneau = $('panneauAnalyse');
    panneau.classList.toggle('echec', echec);
    $('analyseTitre').textContent = echec ? "L'analyse n'a pas abouti" : 'Transformer cet audio en document';
    $('panneauAnalyseTexte').textContent = echec
        ? "Rien n'est perdu : l'audio est sauvegardé. Vous pouvez relancer l'analyse, dans le même format ou un autre."
        : "L'audio est sauvegardé. Choisissez un format : Gemini transcrit puis structure le texte.";
    $('analyseErreur').hidden = !echec;
    $('analyseErreurTexte').textContent = echec ? (item.erreur || "Erreur inconnue.") : '';
    const mode = FORMATS_ANALYSE.some(f => f.mode === (item.modeDemande || modeChoisi)) ? (item.modeDemande || modeChoisi) : 'resume';
    const radio = document.querySelector(`input[name="modeAnalyse"][value="${mode}"]`);
    if (radio) radio.checked = true;
    const btn = $('btnAnalyserAudio');
    btn.classList.remove('chargement');
    btn.disabled = Boolean(requeteEnCours);
    majBoutonAnalyse();
}

/** Analyse un audio sauvegardé mais pas encore analysé (onglet « Audios »). */
async function analyserAudioSauvegarde() {
    const item = historiqueTranscriptions.find(i => i.id === idActuel);
    if (!item || !estAudioSeul(item) || requeteEnCours) return;
    const btn = $('btnAnalyserAudio');
    btn.disabled = true;
    btn.classList.add('chargement');
    try {
        const mode = modeAnalyseChoisi();
        const data = await appelApi(`/historique/${encodeURIComponent(item.id)}/analyser`, {
            method: 'POST',
            body: JSON.stringify({ mode, hautePrecision: $('caseHautePrecisionAnalyse').checked })
        });
        if (!data.success) {
            afficherErreurAnalyse(data.error || "L'analyse n'a pas pu être lancée.");
            return;
        }
        Object.assign(item, versItemHistorique(data));
        if (idActuel === item.id) afficherDocument(item);
        suivreAnalyse(item);
    } catch {
        if (token()) afficherErreurAnalyse("Erreur réseau : impossible de joindre le serveur. Vérifiez votre connexion.");
    } finally {
        btn.classList.remove('chargement');
        btn.disabled = Boolean(requeteEnCours);
    }
}

/** Erreur au lancement : affichée dans le panneau, là où l'utilisateur regarde. */
function afficherErreurAnalyse(message) {
    $('analyseErreurTexte').textContent = message;
    $('analyseErreur').hidden = false;
    definirStatut(statut, message, 'erreur');
}

/**
 * Suit une tâche d'analyse du serveur : GET /api/jobs/:jobId toutes les 3 secondes jusqu'au résultat.
 * Une coupure réseau ou un rafraîchissement de la page n'arrêtent rien : l'analyse continue sur le
 * serveur et le suivi reprend.
 */
function suivreAnalyse(item, avertissement = null) {
    if (!item.jobId) return;
    const url = `/api/jobs/${encodeURIComponent(item.jobId)}`;
    let arrete = false;
    let minuterie = null;
    const arreter = () => { arrete = true; clearTimeout(minuterie); };
    const retirerItem = () => {
        historiqueTranscriptions = historiqueTranscriptions.filter(i => i.id !== item.id);
        if (idActuel === item.id) viderDocument(); else mettreAJourAffichageHistorique();
    };
    const requete = {
        suivi: true,
        id: item.id,
        arreter,
        abort: () => {   // « Annuler » : l'analyse est arrêtée sur le serveur, l'audio reste
            arreter();
            appelApi(`${url}/annuler`, { method: 'POST' }).then(data => {
                if (data.success && data.id) Object.assign(item, versItemHistorique(data));
                item.statut = null;
                if (!item.aAudio) return retirerItem();
                if (idActuel === item.id) afficherDocument(item); else mettreAJourAffichageHistorique();
            }).catch(() => {});
        }
    };
    const terminer = () => {
        arreter();
        if (requeteEnCours === requete) {
            requeteEnCours = null;
            verrouillerEnvoi(false);
        }
    };

    requeteEnCours = requete;
    verrouillerEnvoi(true);
    if ($('progression').hidden || $('progression').dataset.etat !== 'encours') demarrerPipeline();
    afficherAvancementTache({ status: 'queued', progress: 0 });
    $('btnAnnuler').hidden = false;
    if (avertissement) definirStatut(statut, avertissement, 'alerte');
    else definirStatut(statut, "Analyse en préparation… Vous pouvez quitter la page : le résultat sera enregistré.");

    const verifier = async () => {
        if (arrete) return;
        let data;
        try {
            data = await appelApi(url);
        } catch {
            if (arrete || !token()) return;
            definirStatut(statut, "Connexion perdue… L'analyse continue sur le serveur, nouvel essai dans quelques secondes.", 'alerte');
            minuterie = setTimeout(verifier, DELAI_SUIVI * 2);
            return;
        }
        if (arrete) return;
        if (!data.success) {   // tâche introuvable
            terminer();
            masquerProgression();
            return;
        }

        const job = data.job;
        if (STATUTS_TACHE_ACTIFS.includes(job.status)) {
            afficherAvancementTache(job);
            const texte = job.etape || LIBELLES_STATUTS[job.status];
            definirStatut(statut, `${texte} (${job.progress || 0} %)`, /quota|saturé|surchargé|attente/i.test(texte) ? 'alerte' : '');
            minuterie = setTimeout(verifier, DELAI_SUIVI);
            return;
        }

        terminer();
        if (!data.transcription) {   // enregistrement supprimé entre-temps
            masquerProgression();
            return retirerItem();
        }
        Object.assign(item, versItemHistorique(data.transcription));

        if (job.status === 'failed') {
            if (job.erreur === "Analyse annulée.") {   // annulée depuis un autre onglet
                masquerProgression();
            } else {
                erreurPipeline();
                const erreur = item.erreur || job.erreur || "L'analyse a échoué.";
                definirStatut(statut, item.aAudio ? `${erreur} L'audio est sauvegardé : vous pouvez relancer l'analyse.` : erreur, 'erreur');
                if (!item.aAudio) {   // ni audio ni texte : rien à garder
                    historiqueTranscriptions = historiqueTranscriptions.filter(i => i.id !== item.id);
                    appelApi(`/historique/${encodeURIComponent(item.id)}`, { method: 'DELETE' }).catch(() => {});
                    if (idActuel === item.id) messageDocument("L'analyse a échoué", erreur);
                    else mettreAJourAffichageHistorique();
                    return;
                }
            }
        } else {
            finaliserPipelineSucces();
            const repli = /gardée/.test(job.etape || '');
            definirStatut(statut, job.etape || "Analyse terminée.", repli ? 'alerte' : 'succes');
        }
        if (idActuel === item.id) afficherDocument(item);
        else mettreAJourAffichageHistorique();
    };
    minuterie = setTimeout(verifier, 1000);
}

// =========================================================
// ACTIONS SUR LE DOCUMENT
// =========================================================
// Langues proposées : nom envoyé au serveur, code affiché, nom dans la langue elle-même.
const LANGUES_TRADUCTION = [
    { nom: 'Anglais', code: 'EN', natif: 'English', lang: 'en' },
    { nom: 'Espagnol', code: 'ES', natif: 'Español', lang: 'es' },
    { nom: 'Allemand', code: 'DE', natif: 'Deutsch', lang: 'de' },
    { nom: 'Italien', code: 'IT', natif: 'Italiano', lang: 'it' },
    { nom: 'Portugais', code: 'PT', natif: 'Português', lang: 'pt' },
    { nom: 'Néerlandais', code: 'NL', natif: 'Nederlands', lang: 'nl' },
    { nom: 'Russe', code: 'RU', natif: 'Русский', lang: 'ru' },
    { nom: 'Turc', code: 'TR', natif: 'Türkçe', lang: 'tr' },
    { nom: 'Arabe', code: 'AR', natif: 'العربية', lang: 'ar', rtl: true },
    { nom: 'Français', code: 'FR', natif: 'Français', lang: 'fr' }
];
const langueParNom = (nom) => LANGUES_TRADUCTION.find(l => l.nom === nom) || LANGUES_TRADUCTION[0];
let traductionsDocument = new Map();   // langue → texte traduit, pour le document ouvert
let langueAffichee = null;             // langue de la traduction affichée (null : original)
let langueEchouee = null;              // langue de la dernière traduction en échec (bouton « Réessayer »)

/** Affiche ou masque « Réessayer » après un échec de traduction. */
function definirEchecTraduction(langue) {
    langueEchouee = langue;
    $('btnReessayerTraduction').hidden = !langue;
    $('btnTraduire').hidden = Boolean(langue);   // « Réessayer » fait la même chose : un seul bouton
}

/** Relance la traduction qui a échoué, dans la même langue. */
function reessayerTraduction() {
    if (!langueEchouee) return;
    const radio = document.querySelector(`input[name="langueCible"][value="${CSS.escape(langueEchouee)}"]`);
    if (radio) radio.checked = true;
    traduire();
}

function langueChoisie() {
    return document.querySelector('input[name="langueCible"]:checked')?.value || 'Anglais';
}

/** Cartes des langues, construites une fois (sans innerHTML). */
function construireChoixLangues() {
    const zone = $('choixLangue');
    const memorisee = lireStockageLocal('gemini_langue');
    const initiale = LANGUES_TRADUCTION.some(l => l.nom === memorisee) ? memorisee : 'Anglais';
    LANGUES_TRADUCTION.forEach(l => {
        const carte = element('label', 'langue');
        carte.dataset.langue = l.nom;
        const radio = element('input', 'sr-only');
        radio.type = 'radio'; radio.name = 'langueCible'; radio.value = l.nom; radio.checked = l.nom === initiale;
        radio.addEventListener('change', () => {
            ecrireStockageLocal('gemini_langue', l.nom);
            if (langueEchouee && langueEchouee !== l.nom) { definirEchecTraduction(null); definirStatut($('statutTraduction'), ''); }
            majChoixLangues();
        });
        const natif = element('span', 'langue-natif', l.natif);
        natif.lang = l.lang;
        if (l.rtl) natif.dir = 'rtl';
        const noms = element('span', 'langue-noms');
        noms.append(natif, element('span', 'langue-fr', l.nom));
        carte.append(radio, element('span', 'langue-code', l.code), noms, element('span', 'langue-etat'));
        zone.appendChild(carte);
    });
    majChoixLangues();
}

/** États des cartes (affichée, déjà traduite) et libellé du bouton. */
function majChoixLangues() {
    const choisie = langueChoisie();
    document.querySelectorAll('#choixLangue .langue').forEach(carte => {
        const nom = carte.dataset.langue;
        const affichee = nom === langueAffichee;
        const prete = !affichee && traductionsDocument.has(nom);
        carte.classList.toggle('affichee', affichee);
        carte.classList.toggle('prete', prete);
        carte.querySelector('.langue-etat').textContent = affichee ? 'Affichée' : prete ? 'Prête' : '';
    });
    const btn = $('btnTraduire');
    const libelle = $('btnTraduireLibelle');
    if (choisie === langueAffichee) {
        libelle.textContent = 'Déjà affichée';
        btn.disabled = true;
    } else {
        libelle.textContent = `${traductionsDocument.has(choisie) ? 'Afficher' : 'Traduire'} en ${choisie.toLowerCase()}`;
        btn.disabled = Boolean(btn.dataset.enCours);
    }
}

function basculerPanneauTraduction() {
    const panneau = $('panneauTraduction');
    if (!panneau.hidden) return fermerPanneauTraduction();
    $('panneauPdf').hidden = true;
    $('btnOuvrirPdf').setAttribute('aria-expanded', 'false');
    panneau.hidden = false;
    $('btnOuvrirTraduction').setAttribute('aria-expanded', 'true');
    majChoixLangues();
    (document.querySelector('input[name="langueCible"]:checked') || document.querySelector('input[name="langueCible"]'))?.focus();
}

function fermerPanneauTraduction() {
    $('panneauTraduction').hidden = true;
    $('btnOuvrirTraduction').setAttribute('aria-expanded', 'false');
}

/** Oublie les traductions du document précédent et revient à l'affichage simple. */
function reinitialiserTraduction() {
    traductionsDocument = new Map();
    langueAffichee = null;
    resDiv.removeAttribute('lang');
    definirStatut($('statutTraduction'), '');
    definirEchecTraduction(null);
    definirComparaison(false);
    majBandeauTraduction();
    majChoixLangues();
}

function majBandeauTraduction() {
    const traduit = langueAffichee !== null;
    $('bandeauTraduction').hidden = !traduit;
    $('zoneTextes').classList.toggle('traduit', traduit);
    if (!traduit) return;
    const l = langueParNom(langueAffichee);
    $('bandeauTradCode').textContent = l.code;
    $('bandeauTradTitre').textContent = `Traduit en ${l.nom.toLowerCase()}`;
    $('colonneCodeTrad').textContent = l.code;
    $('colonneLibelleTrad').textContent = l.nom;
}

/** Vue côte à côte : original (lecture seule) à gauche, traduction modifiable à droite. */
function definirComparaison(active) {
    const zone = $('zoneTextes');
    const possible = active && texteOriginal !== null;
    zone.classList.toggle('comparaison', possible);
    $('btnComparer').setAttribute('aria-pressed', String(possible));
    $('texteSource').textContent = possible ? texteOriginal : '';
}

/** Affiche une traduction (nouvelle ou déjà en mémoire). */
function afficherTraduction(langue, texte) {
    if (texteOriginal === null) texteOriginal = texteResultat();   // on garde la version d'origine
    const l = langueParNom(langue);
    resDiv.textContent = texte;
    resDiv.dir = l.rtl ? 'rtl' : 'ltr';
    resDiv.lang = l.lang;
    langueAffichee = langue;
    majStatistiques();
    majBandeauTraduction();
    if ($('zoneTextes').classList.contains('comparaison')) $('texteSource').textContent = texteOriginal;
    majChoixLangues();
}

async function traduire() {
    const langueCible = langueChoisie();
    const statutTrad = $('statutTraduction');
    if (langueCible === langueAffichee) return;

    // Déjà traduit pour ce document : affichage immédiat, sans nouvel appel.
    if (traductionsDocument.has(langueCible)) {
        afficherTraduction(langueCible, traductionsDocument.get(langueCible));
        definirStatut(statutTrad, `Traduction en ${langueCible.toLowerCase()} affichée.`, 'succes');
        return;
    }

    sauvegarderMaintenant();   // le texte saisi est enregistré avant d'être remplacé par la traduction
    // On traduit toujours depuis l'original, jamais une traduction de traduction.
    const source = texteOriginal ?? texteResultat();
    if (!source) return;
    const idDocument = idActuel;
    definirEchecTraduction(null);

    const btn = $('btnTraduire');
    btn.dataset.enCours = '1';
    btn.disabled = true;
    btn.classList.add('chargement');
    $('zoneTextes').classList.add('en-traduction');
    definirStatut(statutTrad, `Traduction en ${langueCible.toLowerCase()} par Gemini…`, 'info');
    try {
        const data = await appelApi('/traduire', {
            method: 'POST',
            body: JSON.stringify({ texteOriginal: source, langueCible })
        });
        if (idActuel !== idDocument) return;   // l'utilisateur a ouvert un autre document entre-temps
        if (data.success && data.texteTraduit) {
            traductionsDocument.set(langueCible, data.texteTraduit);
            afficherTraduction(langueCible, data.texteTraduit);
            definirStatut(statutTrad, `Traduit en ${langueCible.toLowerCase()}.`, 'succes');
            // Sur mobile, le panneau cache le résultat : on le ferme et on montre la traduction.
            if (window.matchMedia('(max-width: 767px)').matches) {
                fermerPanneauTraduction();
                $('bandeauTraduction').scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
        } else {
            definirStatut(statutTrad, data.error || "La traduction a échoué.", 'erreur');
            definirEchecTraduction(langueCible);
        }
    } catch {
        if (idActuel !== idDocument || !token()) return;
        definirStatut(statutTrad, "Erreur réseau : vérifiez votre connexion.", 'erreur');
        definirEchecTraduction(langueCible);
    } finally {
        delete btn.dataset.enCours;
        btn.classList.remove('chargement');
        $('zoneTextes').classList.remove('en-traduction');
        majChoixLangues();
    }
}

function revenirTexteOriginal() {
    if (texteOriginal === null) return;
    resDiv.textContent = texteOriginal;
    resDiv.dir = 'ltr';
    resDiv.removeAttribute('lang');
    texteOriginal = null;
    langueAffichee = null;
    majStatistiques();
    definirComparaison(false);
    majBandeauTraduction();
    definirStatut($('statutTraduction'), '');
    majChoixLangues();
    planifierSauvegarde();   // si la traduction modifiée a été enregistrée, on remet l'original
}

/** Garde les corrections faites dans une traduction ; une modification de l'original invalide les traductions. */
function suivreEditionTraduction() {
    if (langueAffichee) traductionsDocument.set(langueAffichee, texteResultat());
    else if (traductionsDocument.size) { traductionsDocument = new Map(); majChoixLangues(); }
}

function retourBouton(btn, texte, libelle) {
    const cible = btn.querySelector('.btn-libelle') || btn;   // garde l'icône du bouton
    cible.textContent = texte;
    btn.classList.add('btn-confirme');
    setTimeout(() => { cible.textContent = libelle; btn.classList.remove('btn-confirme'); }, 2000);
}

function copier() {
    const btn = $('btnCopier');
    navigator.clipboard.writeText(texteResultat())
        .then(() => retourBouton(btn, "Copié", "Copier"))
        .catch(() => retourBouton(btn, "Échec", "Copier"));
}

function basculerPanneauPdf() {
    const panneau = $('panneauPdf');
    if (panneau.hidden) fermerPanneauTraduction();
    panneau.hidden = !panneau.hidden;
    $('btnOuvrirPdf').setAttribute('aria-expanded', String(!panneau.hidden));
    if (!panneau.hidden) (emailDisponible ? $('inputEmail') : $('btnTelechargerPdf')).focus();
}

// Destinataires du PDF, affichés en pastilles
const MAX_DESTINATAIRES = 5;
const REGEX_EMAIL_SIMPLE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/;
let destinatairesPdf = [];

function afficherDestinataires() {
    const zone = $('zoneDestinataires');
    zone.querySelectorAll('.destinataire').forEach(el => el.remove());
    const saisie = $('inputEmail');
    destinatairesPdf.forEach((email, i) => {
        const puce = element('span', 'destinataire' + (REGEX_EMAIL_SIMPLE.test(email) ? '' : ' invalide'));
        puce.appendChild(element('span', 'destinataire-texte', email));
        const retirer = element('button', 'destinataire-retirer');
        retirer.type = 'button';
        retirer.setAttribute('aria-label', `Retirer ${email}`);
        retirer.appendChild(icone(['M6 6l12 12M18 6 6 18'], 12));
        retirer.addEventListener('click', () => { destinatairesPdf.splice(i, 1); afficherDestinataires(); saisie.focus(); });
        puce.appendChild(retirer);
        zone.insertBefore(puce, saisie);
    });
    const plein = destinatairesPdf.length >= MAX_DESTINATAIRES;
    saisie.placeholder = destinatairesPdf.length ? (plein ? '' : 'Ajouter une adresse') : 'nom@exemple.fr';
    $('pdfCompteur').textContent = `${destinatairesPdf.length} / ${MAX_DESTINATAIRES}`;
    $('pdfCompteur').classList.toggle('plein', plein);
    const moi = (localStorage.getItem('gemini_email') || '').toLowerCase();
    $('btnAjouterMoi').hidden = !moi || plein || destinatairesPdf.includes(moi);
}

/** Transforme le texte saisi en pastilles ; renvoie false si la limite est dépassée. */
function validerSaisieDestinataires() {
    const saisie = $('inputEmail');
    const nouveaux = saisie.value.split(/[,;\s]+/).map(e => e.trim().toLowerCase()).filter(Boolean);
    let depasse = false;
    for (const email of nouveaux) {
        if (destinatairesPdf.includes(email)) continue;
        if (destinatairesPdf.length >= MAX_DESTINATAIRES) { depasse = true; break; }
        destinatairesPdf.push(email);
    }
    saisie.value = '';
    afficherDestinataires();
    if (depasse) definirStatut($('statutEmail'), `${MAX_DESTINATAIRES} destinataires au maximum.`, 'erreur');
    return !depasse;
}

function ajouterMoi() {
    $('inputEmail').value = localStorage.getItem('gemini_email') || '';
    validerSaisieDestinataires();
    $('inputEmail').focus();
}

/** Sans e-mail côté serveur, le panneau ne propose que le téléchargement. */
function configurerPanneauPdf() {
    $('pdfChampsEmail').hidden = !emailDisponible;
    $('btnEnvoyerEmail').hidden = !emailDisponible;
    $('btnOuvrirPdfLibelle').textContent = emailDisponible ? 'Envoyer en PDF' : 'PDF';
    $('pdfTitre').textContent = emailDisponible ? 'Envoyer en PDF' : 'Télécharger en PDF';
    $('pdfSousTitre').textContent = emailDisponible
        ? "Titres, listes et cases à cocher sont mis en page. Téléchargez-le ou envoyez-le par e-mail."
        : "Titres, listes et cases à cocher sont mis en page. L'envoi par e-mail n'est pas activé sur ce serveur.";
    $('btnTelechargerPdf').classList.toggle('btn-primaire', !emailDisponible);
    $('btnTelechargerPdf').classList.toggle('btn-secondaire', emailDisponible);
}

function majCompteurMessage() {
    const n = $('messagePdf').value.length;
    $('messagePdfCompteur').hidden = n < 800;
    $('messagePdfCompteur').textContent = `${n} / 1000`;
}

/** Télécharge le PDF mis en page, sans passer par l'e-mail. */
async function telechargerPdf() {
    const texte = texteResultat();
    const statutEmail = $('statutEmail');
    if (!texte) return definirStatut(statutEmail, "Aucun texte à mettre en page.", 'erreur');
    const btn = $('btnTelechargerPdf');
    btn.disabled = true;
    btn.classList.add('chargement');
    definirStatut(statutEmail, "Mise en page du PDF…", 'info');
    try {
        const response = await fetch('/api/pdf', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token()}` },
            body: JSON.stringify({ texteAAfficher: texte, titreSource: titreActuel, modePdf: modelePdfChoisi() })
        });
        if (response.status === 401) return gererExpirationSession();
        if (!response.ok) {
            const data = await response.json().catch(() => ({}));
            return definirStatut(statutEmail, data.error || "Impossible de créer le PDF.", 'erreur');
        }
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const lien = element('a');
        lien.href = url;
        // Même nom que côté serveur : le titre, sans les caractères interdits dans un nom de fichier
        lien.download = `${String(titreActuel).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80) || 'document'}.pdf`;
        document.body.appendChild(lien);
        lien.click();
        lien.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
        definirStatut(statutEmail, "PDF téléchargé.", 'succes');
    } catch {
        if (token()) definirStatut(statutEmail, "Erreur réseau : le PDF n'a pas pu être créé.", 'erreur');
    } finally {
        btn.disabled = false;
        btn.classList.remove('chargement');
    }
}

function modelePdfChoisi() {
    return document.querySelector('input[name="modelePdf"]:checked')?.value || 'classique';
}

async function envoyerPdf() {
    validerSaisieDestinataires();
    const texte = texteResultat();
    const statutEmail = $('statutEmail');

    if (destinatairesPdf.length === 0) return definirStatut(statutEmail, "Ajoutez au moins une adresse e-mail.", 'erreur');
    const invalide = destinatairesPdf.find(e => !REGEX_EMAIL_SIMPLE.test(e));
    if (invalide) return definirStatut(statutEmail, `Adresse invalide : ${invalide}`, 'erreur');
    if (!texte) return definirStatut(statutEmail, "Aucun texte à envoyer.", 'erreur');

    definirStatut(statutEmail, "Mise en page et envoi du PDF…", 'info');
    const btn = $('btnEnvoyerEmail');
    btn.disabled = true;
    btn.classList.add('chargement');
    try {
        const data = await appelApi('/envoyer-pdf', {
            method: 'POST',
            body: JSON.stringify({
                emailDestinataire: destinatairesPdf.join(', '),
                texteAAfficher: texte,
                titreSource: titreActuel,
                modePdf: modelePdfChoisi(),
                message: $('messagePdf').value.trim()
            })
        });
        if (data.success) definirStatut(statutEmail, data.message || "PDF envoyé.", 'succes');
        else definirStatut(statutEmail, data.error || "Échec de l'envoi.", 'erreur');
    } catch {
        if (token()) definirStatut(statutEmail, "Erreur réseau.", 'erreur');
    } finally {
        btn.disabled = false;
        btn.classList.remove('chargement');
    }
}

// =========================================================
// ÉDITEUR : barre d'outils, recherche et remplacement, taille du texte, concentration
// =========================================================
// Le texte est du Markdown brut : les outils ajoutent ou retirent les marques (« ## », « - », « **… ** »).
// Chaque modification passe par execCommand('insertText') pour rester annulable avec Ctrl+Z.

/** Rend le texte modifiable, en texte brut quand le navigateur le permet (pas de mise en forme collée). */
function activerEdition() {
    try { resDiv.contentEditable = 'plaintext-only'; } catch { resDiv.contentEditable = 'true'; }
    if (resDiv.contentEditable !== 'plaintext-only') resDiv.contentEditable = 'true';
}

/** Position dans le texte (en caractères) d'un point du DOM de l'éditeur. */
function positionTexte(noeud, decalage) {
    const r = document.createRange();
    r.setStart(resDiv, 0);
    r.setEnd(noeud, decalage);
    return r.toString().length;
}

/** Point du DOM correspondant à une position dans le texte. */
function pointDom(position) {
    const parcours = document.createTreeWalker(resDiv, NodeFilter.SHOW_TEXT);
    let reste = position, dernier = null;
    for (let n = parcours.nextNode(); n; n = parcours.nextNode()) {
        if (reste <= n.length) return [n, reste];
        reste -= n.length;
        dernier = n;
    }
    return dernier ? [dernier, dernier.length] : [resDiv, 0];
}

function plageDom(debut, fin) {
    const r = document.createRange();
    r.setStart(...pointDom(debut));
    r.setEnd(...pointDom(fin));
    return r;
}

/** Sélection actuelle dans l'éditeur, en positions [début, fin] ; null si elle est ailleurs. */
function selectionEditeur() {
    const sel = window.getSelection();
    if (!sel.rangeCount || !resDiv.contains(sel.anchorNode)) return null;
    const r = sel.getRangeAt(0);
    return [positionTexte(r.startContainer, r.startOffset), positionTexte(r.endContainer, r.endOffset)];
}

function selectionner(debut, fin = debut) {
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(plageDom(debut, fin));
}

/** Remplace une portion du texte, de façon annulable, puis place la sélection. */
function remplacerTexte(debut, fin, texte, apres) {
    resDiv.focus({ preventScroll: true });
    selectionner(debut, fin);
    if (texte) document.execCommand('insertText', false, texte);
    else if (fin > debut) document.execCommand('delete');
    if (apres) selectionner(...apres);
}

const MARQUES_LIGNE = {
    titre: { motif: /^#{1,6}\s+/, prefixe: '## ' },
    liste: { motif: /^\s*[-*+]\s+(?!\[[ xX]\])/, prefixe: '- ' },
    case: { motif: /^\s*[-*+]\s+\[[ xX]\]\s*/, prefixe: '- [ ] ' }
};
const TOUTE_MARQUE_LIGNE = /^(#{1,6}\s+|\s*[-*+]\s+(\[[ xX]\]\s*)?)/;

/** Ajoute ou retire une marque en début de chaque ligne sélectionnée (titre, puce, case). */
function basculerMarqueLigne(type) {
    if (!estEditable()) return;
    const { motif, prefixe } = MARQUES_LIGNE[type];
    const texte = resDiv.textContent;
    const [a, b] = selectionEditeur() || [texte.length, texte.length];
    const debut = texte.lastIndexOf('\n', a - 1) + 1;
    let fin = texte.indexOf('\n', b > a && texte[b - 1] === '\n' ? b - 1 : b);
    if (fin === -1) fin = texte.length;
    const lignes = texte.slice(debut, fin).split('\n');
    const pleines = lignes.filter(l => l.trim());
    const retirer = pleines.length > 0 && pleines.every(l => motif.test(l));
    const nouvelles = lignes.map(l => {
        if (!l.trim() && lignes.length > 1) return l;
        return retirer ? l.replace(motif, '') : prefixe + l.replace(TOUTE_MARQUE_LIGNE, '');
    });
    const bloc = nouvelles.join('\n');
    const apres = a === b ? [Math.max(debut, a + bloc.length - (fin - debut))] : [debut, debut + bloc.length];
    remplacerTexte(debut, fin, bloc, apres);
}

/** Met la sélection en gras (**…**) ou retire le gras. */
function basculerGras() {
    if (!estEditable()) return;
    const texte = resDiv.textContent;
    const [a, b] = selectionEditeur() || [texte.length, texte.length];
    const choisi = texte.slice(a, b);
    if (a === b) return remplacerTexte(a, b, '****', [a + 2]);
    if (choisi.length >= 4 && choisi.startsWith('**') && choisi.endsWith('**')) {
        return remplacerTexte(a, b, choisi.slice(2, -2), [a, b - 4]);
    }
    if (texte.slice(a - 2, a) === '**' && texte.slice(b, b + 2) === '**') {
        return remplacerTexte(a - 2, b + 2, choisi, [a - 2, b - 2]);
    }
    remplacerTexte(a, b, `**${choisi}**`, [a + 2, b + 2]);
}

const estEditable = () => resDiv.isContentEditable && !$('barreEdition').hidden;

function annulerOuRetablir(commande) {
    if (!estEditable()) return;
    resDiv.focus({ preventScroll: true });
    document.execCommand(commande);
}

// ---------- Rechercher et remplacer ----------
let correspondances = [];   // plages [début, fin[ trouvées dans le texte
let rangCourant = -1;
let minuterieRecherche = null;
let nombreRemplaces = 0;   // affiché après « Tout remplacer », jusqu'à la prochaine recherche
const surlignageDisponible = typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight === 'function';

function ouvrirRecherche() {
    if (!estEditable()) return;
    const barre = $('barreRecherche');
    barre.hidden = false;
    $('btnRechercherTexte').setAttribute('aria-expanded', 'true');
    // La sélection devient le terme cherché (si elle tient sur une ligne)
    const sel = selectionEditeur();
    if (sel && sel[1] > sel[0]) {
        const choisi = resDiv.textContent.slice(...sel);
        if (!choisi.includes('\n') && choisi.length <= 80) $('champChercher').value = choisi;
    }
    $('champChercher').focus();
    $('champChercher').select();
    majRecherche({ depuis: sel ? sel[0] : 0 });
}

function fermerRecherche({ rendreFocus = false } = {}) {
    if ($('barreRecherche').hidden) return;
    $('barreRecherche').hidden = true;
    $('btnRechercherTexte').setAttribute('aria-expanded', 'false');
    nombreRemplaces = 0;
    correspondances = [];
    rangCourant = -1;
    if (surlignageDisponible) { CSS.highlights.delete('recherche'); CSS.highlights.delete('recherche-courante'); }
    if (rendreFocus) resDiv.focus({ preventScroll: true });
}

/** Recalcule les résultats (terme modifié ou texte modifié). `depuis` : position à partir de laquelle viser. */
function majRecherche({ depuis = null, defiler = true } = {}) {
    if ($('barreRecherche').hidden) return;
    const terme = normaliserRecherche($('champChercher').value);
    const ancien = correspondances[rangCourant]?.[0] ?? 0;
    correspondances = terme ? plagesTrouvees(resDiv.textContent, terme, 2000) : [];
    if (correspondances.length === 0) rangCourant = -1;
    else {
        const reference = depuis ?? ancien;
        rangCourant = Math.max(0, correspondances.findIndex(([d]) => d >= reference));
    }
    afficherCorrespondances(defiler);
}

function afficherCorrespondances(defiler = true) {
    const terme = $('champChercher').value.trim();
    const compte = $('rechercheCompte');
    compte.textContent = !terme ? '' : correspondances.length > 0 ? `${rangCourant + 1} / ${correspondances.length}`
        : nombreRemplaces ? `${nombreRemplaces} remplacé${nombreRemplaces > 1 ? 's' : ''}` : 'Aucun';
    compte.classList.toggle('aucun', Boolean(terme) && correspondances.length === 0 && !nombreRemplaces);
    $('btnRemplacer').disabled = $('btnToutRemplacer').disabled = correspondances.length === 0;
    $('btnPrecedent').disabled = $('btnSuivant').disabled = correspondances.length < 2;
    if (!surlignageDisponible) return;
    CSS.highlights.set('recherche', new Highlight(...correspondances.map(([d, f]) => plageDom(d, f))));
    const courante = correspondances[rangCourant];
    if (!courante) return CSS.highlights.delete('recherche-courante');
    const plage = plageDom(...courante);
    CSS.highlights.set('recherche-courante', new Highlight(plage));
    if (defiler) amenerEnVue(plage);
}

/** Fait défiler la page pour que le résultat soit visible, sous la barre du haut et la barre d'outils. */
function amenerEnVue(plage) {
    const rect = plage.getBoundingClientRect();
    if (!rect.height) return;
    const haut = $('barreRecherche').getBoundingClientRect().bottom + 12;
    const bas = window.innerHeight - (estMobile() ? 110 : 24);
    if (rect.top < haut || rect.bottom > bas) window.scrollBy({ top: rect.top - (haut + bas) / 2, behavior: 'smooth' });
}

function allerAuResultat(sens) {
    if (correspondances.length === 0) return;
    rangCourant = (rangCourant + sens + correspondances.length) % correspondances.length;
    afficherCorrespondances();
}

function remplacerCourant() {
    const courante = correspondances[rangCourant];
    if (!courante) return;
    const remplacement = $('champRemplacer').value;
    remplacerTexte(courante[0], courante[1], remplacement);
    majRecherche({ depuis: courante[0] + remplacement.length });
    $('btnRemplacer').focus();
}

function toutRemplacer() {
    if (correspondances.length === 0) return;
    const remplacement = $('champRemplacer').value;
    const texte = resDiv.textContent;
    let nouveau = '', pos = 0;
    for (const [d, f] of correspondances) { nouveau += texte.slice(pos, d) + remplacement; pos = f; }
    nouveau += texte.slice(pos);
    const nombre = correspondances.length;
    remplacerTexte(0, texte.length, nouveau, [0]);   // un seul pas d'annulation
    nombreRemplaces = nombre;
    majRecherche({ depuis: 0, defiler: false });
    $('btnToutRemplacer').focus();
}

// ---------- Taille du texte et mode concentration ----------
const TAILLES_TEXTE = [14, 15.5, 17, 19, 21];
let rangTaille = (() => {
    const i = Number(lireStockageLocal('gemini_taille_texte'));
    return Number.isInteger(i) && i >= 0 && i < TAILLES_TEXTE.length ? i : 1;
})();

function appliquerTailleTexte() {
    $('zoneTextes').style.setProperty('--taille-texte', `${TAILLES_TEXTE[rangTaille]}px`);
    $('btnTailleMoins').disabled = rangTaille === 0;
    $('btnTaillePlus').disabled = rangTaille === TAILLES_TEXTE.length - 1;
}

function changerTailleTexte(sens) {
    rangTaille = Math.min(TAILLES_TEXTE.length - 1, Math.max(0, rangTaille + sens));
    ecrireStockageLocal('gemini_taille_texte', String(rangTaille));
    appliquerTailleTexte();
}

function definirConcentration(actif) {
    document.body.classList.toggle('concentration', actif);
    $('btnConcentration').setAttribute('aria-pressed', String(actif));
    $('btnConcentration').title = actif ? 'Quitter le mode concentration (Échap)' : 'Mode concentration (Échap pour sortir)';
    if (actif) {
        definirSidebar(false);
        $('document').scrollIntoView({ block: 'start' });
    }
}

/** Raccourcis clavier dans l'éditeur. */
function raccourcisEditeur(e) {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod || e.altKey) return;
    const touche = e.key.toLowerCase();
    if (touche === 's') {   // pas de fenêtre « Enregistrer la page » : on enregistre le document
        e.preventDefault();
        if (minuterieSauvegarde !== null) sauvegarderMaintenant();
        else if (idActuel) definirEtatSauvegarde('Enregistré', 'succes');
    } else if (touche === 'b') {
        e.preventDefault();
        basculerGras();
    } else if (touche === 'f' || touche === 'h') {
        e.preventDefault();
        ouvrirRecherche();
    }
}

function brancherEditeur() {
    $('btnAnnulerEdition').addEventListener('click', () => annulerOuRetablir('undo'));
    $('btnRetablirEdition').addEventListener('click', () => annulerOuRetablir('redo'));
    $('btnTitre').addEventListener('click', () => basculerMarqueLigne('titre'));
    $('btnGras').addEventListener('click', basculerGras);
    $('btnListe').addEventListener('click', () => basculerMarqueLigne('liste'));
    $('btnCase').addEventListener('click', () => basculerMarqueLigne('case'));
    // Les boutons ne prennent pas le focus à la souris : la sélection du texte reste en place.
    $('barreEdition').addEventListener('mousedown', (e) => { if (e.target.closest('.outil')) e.preventDefault(); });
    $('btnRechercherTexte').addEventListener('click', () => ($('barreRecherche').hidden ? ouvrirRecherche() : fermerRecherche({ rendreFocus: true })));
    $('btnTailleMoins').addEventListener('click', () => changerTailleTexte(-1));
    $('btnTaillePlus').addEventListener('click', () => changerTailleTexte(1));
    $('btnConcentration').addEventListener('click', () => definirConcentration(!document.body.classList.contains('concentration')));

    $('champChercher').addEventListener('input', () => { nombreRemplaces = 0; majRecherche({ depuis: 0 }); });
    const clavierRecherche = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fermerRecherche({ rendreFocus: true }); }
        else if (e.key === 'Enter' && e.target.id === 'champChercher') { e.preventDefault(); allerAuResultat(e.shiftKey ? -1 : 1); }
        else if (e.key === 'Enter' && e.target.id === 'champRemplacer') { e.preventDefault(); remplacerCourant(); $('champRemplacer').focus(); }
    };
    $('barreRecherche').addEventListener('keydown', clavierRecherche);
    $('btnPrecedent').addEventListener('click', () => allerAuResultat(-1));
    $('btnSuivant').addEventListener('click', () => allerAuResultat(1));
    $('btnFermerRecherche').addEventListener('click', () => fermerRecherche({ rendreFocus: true }));
    $('btnRemplacer').addEventListener('click', remplacerCourant);
    $('btnToutRemplacer').addEventListener('click', toutRemplacer);

    resDiv.addEventListener('keydown', raccourcisEditeur);
    // Navigateurs sans « plaintext-only » : on colle toujours du texte brut.
    resDiv.addEventListener('paste', (e) => {
        if (resDiv.contentEditable === 'plaintext-only') return;
        e.preventDefault();
        document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
    });
    // Texte changé (saisie, traduction, autre document) : les résultats suivent.
    new MutationObserver(() => {
        if ($('barreRecherche').hidden) return;
        clearTimeout(minuterieRecherche);
        minuterieRecherche = setTimeout(() => majRecherche({ defiler: false }), 120);
    }).observe(resDiv, { childList: true, characterData: true, subtree: true });
    appliquerTailleTexte();
}

// =========================================================
// HISTORIQUE
// =========================================================
async function chargerHistoriqueDepuisBDD(suite = false) {
    try {
        let url = '/historique';
        if (suite && historiqueTranscriptions.length > 0) {
            const dernier = historiqueTranscriptions[historiqueTranscriptions.length - 1];
            url += `?avant=${encodeURIComponent(new Date(dernier.date).toISOString())}`;
        }
        const data = await appelApi(url);
        if (!data.success) return;

        const elements = data.historique.map(versItemHistorique);
        historiqueTranscriptions = suite ? historiqueTranscriptions.concat(elements) : elements;
        historiqueEncorePlus = Boolean(data.encorePlus);
        mettreAJourAffichageHistorique();
        // Une analyse lancée avant (page fermée ou rechargée) continue : on reprend son suivi.
        const enCours = historiqueTranscriptions.find(i => i.statut === STATUT_EN_COURS && i.jobId);
        if (enCours && !requeteEnCours) {
            if (!idActuel) {   // aucun document ouvert : on montre celui en cours d'analyse
                afficherDocument(enCours);
                if (enCours.aAudio) chargerAudioDepuisServeur(enCours.id);
            }
            suivreAnalyse(enCours);
        }
    } catch (err) {
        console.error("Erreur chargement historique :", err);
    }
}

function element(tag, classe, texte) {
    const el = document.createElement(tag);
    if (classe) el.className = classe;
    if (texte !== undefined) el.textContent = texte;   // textContent : aucun HTML interprété (anti-XSS)
    return el;
}

/** Icône SVG (trait) construite sans innerHTML ; `traces` : liste d'attributs « d ». */
function icone(traces, taille = 16) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', String(taille)); svg.setAttribute('height', String(taille)); svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor'); svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round'); svg.setAttribute('aria-hidden', 'true');
    for (const d of traces) {
        const chemin = document.createElementNS(ns, 'path');
        chemin.setAttribute('d', d);
        svg.appendChild(chemin);
    }
    return svg;
}

const iconeCorbeille = () => icone(['M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3']);

// Pictogramme et teinte de chaque format dans la bibliothèque
const ICONES_MODES = {
    resume: ['M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z', 'M14 3v5h5', 'M9 13h6M9 17h4'],
    cours: ['M2 9l10-5 10 5-10 5z', 'M6 11v5c0 1.7 2.7 3 6 3s6-1.3 6-3v-5'],
    reunion: ['M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1', 'M9 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M22 19v-1a4 4 0 0 0-3-3.9M16 4.1a3 3 0 0 1 0 5.8'],
    bullet: ['M9 6h11M9 12h11M9 18h11', 'M4 6h.01M4 12h.01M4 18h.01'],
    todo: ['M9 11l3 3 8-8', 'M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9'],
    brut: ['M4 7V5h16v2', 'M9 19h6', 'M12 5v14'],
    [MODE_AUDIO_SEUL]: ['M3 12h2M7 8v8M11 5v14M15 9v6M19 11v2M21 12h0']
};

/** Groupe de date affiché dans la bibliothèque. */
function groupeDate(date) {
    const d = new Date(date);
    if (Number.isNaN(d.getTime())) return "Plus ancien";
    const debutJour = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const jours = Math.round((debutJour(new Date()) - debutJour(d)) / 86400000);
    if (jours <= 0) return "Aujourd'hui";
    if (jours === 1) return "Hier";
    if (jours < 7) return "Cette semaine";
    if (jours < 31) return "Ce mois-ci";
    return "Plus ancien";
}

// ---------- Suppression avec « Annuler » ----------
// L'élément disparaît tout de suite, mais la suppression n'est envoyée au serveur qu'après
// quelques secondes : d'ici là, « Annuler » (ou Ctrl+Z) le remet en place.
const DELAI_ANNULATION = 6000;
let suppressionEnAttente = null;   // { item, minuterie }

function supprimerTranscription(item) {
    // Une analyse en cours est arrêtée par la suppression : on demande confirmation et on supprime tout de suite.
    if (item.statut === STATUT_EN_COURS) {
        if (!confirm(`Supprimer « ${item.titre} » ? Son analyse en cours sera arrêtée. Cette action est définitive.`)) return;
        return envoyerSuppression(item);
    }
    validerSuppressionEnAttente();   // une seule suppression en attente à la fois
    historiqueTranscriptions = historiqueTranscriptions.filter(i => i.id !== item.id);
    if (idActuel === item.id) viderDocument(); else mettreAJourAffichageHistorique();
    suppressionEnAttente = { item, minuterie: setTimeout(validerSuppressionEnAttente, DELAI_ANNULATION) };
    afficherAnnonceSuppression(item);
}

/** Envoie la suppression en attente (délai écoulé, autre suppression, déconnexion ou fermeture de l'onglet). */
function validerSuppressionEnAttente({ fermeture = false } = {}) {
    if (!suppressionEnAttente) return;
    const { item, minuterie } = suppressionEnAttente;
    suppressionEnAttente = null;
    clearTimeout(minuterie);
    masquerAnnonce();
    envoyerSuppression(item, { fermeture });
}

function annulerSuppression() {
    if (!suppressionEnAttente) return;
    const { item, minuterie } = suppressionEnAttente;
    suppressionEnAttente = null;
    clearTimeout(minuterie);
    masquerAnnonce();
    restaurerElement(item);
    // Le focus revient sur l'élément restauré, s'il est visible avec le filtre actuel.
    document.querySelector(`.historique-element[data-id="${CSS.escape(item.id)}"] .historique-ouvrir`)?.focus({ preventScroll: true });
}

function restaurerElement(item) {
    if (!historiqueTranscriptions.some(i => i.id === item.id)) {
        historiqueTranscriptions.push(item);
        historiqueTranscriptions.sort((x, y) => new Date(y.date) - new Date(x.date));
    }
    mettreAJourAffichageHistorique();
}

async function envoyerSuppression(item, { fermeture = false } = {}) {
    try {
        const data = await appelApi(`/historique/${encodeURIComponent(item.id)}`, { method: 'DELETE', keepalive: fermeture });
        if (!data.success) throw new Error(data.error || "Suppression impossible.");
        if (requeteEnCours?.suivi && requeteEnCours.id === item.id) {   // son analyse est arrêtée par le serveur
            requeteEnCours.arreter();
            requeteEnCours = null;
            verrouillerEnvoi(false);
            masquerProgression();
            definirStatut(statut, '');
        }
        historiqueTranscriptions = historiqueTranscriptions.filter(i => i.id !== item.id);
        actualiserStockage();
        if (idActuel === item.id) viderDocument();
        else mettreAJourAffichageHistorique();
    } catch (err) {
        console.error("Erreur suppression :", err);
        if (fermeture || !token()) return;   // page fermée ou session terminée : rien à remettre à l'écran
        restaurerElement(item);
        alert(`« ${item.titre} » n'a pas pu être supprimé : ${err.message || 'vérifiez votre connexion.'}`);
    }
}

let minuterieAnnonce = null;
function afficherAnnonceSuppression(item) {
    const annonce = $('annonce');
    const titre = item.titre.length > 40 ? `${item.titre.slice(0, 39)}…` : item.titre;
    $('annonceTexte').textContent = `« ${titre} » supprimé`;
    annonce.hidden = false;
    // Relance la barre de temps restant
    annonce.classList.remove('visible');
    void annonce.offsetWidth;
    annonce.style.setProperty('--duree', `${DELAI_ANNULATION}ms`);
    annonce.classList.add('visible');
    clearTimeout(minuterieAnnonce);
}

function masquerAnnonce() {
    const annonce = $('annonce');
    annonce.classList.remove('visible');
    clearTimeout(minuterieAnnonce);
    minuterieAnnonce = setTimeout(() => { annonce.hidden = true; }, 200);
}

function ouvrirDepuisHistorique(item) {
    afficherDocument(item);
    if (item.aAudio) chargerAudioDepuisServeur(item.id);
    else viderLecteurAudio();
    definirSidebar(false);
    $('document').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ---------- Recherche : sans tenir compte des accents ni des majuscules ----------
/** Forme « plate » d'un texte et, pour chaque caractère plat, sa position dans le texte d'origine. */
function aplatir(texte) {
    let plat = '';
    const positions = [];
    for (let i = 0; i < texte.length; i++) {
        const c = texte[i].normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
        for (const x of c) { plat += x; positions.push(i); }
    }
    positions.push(texte.length);
    return { plat, positions };
}

const normaliserRecherche = (texte) => aplatir(texte).plat;

/** Plages [début, fin[ du texte d'origine où apparaît le terme (déjà normalisé). */
function plagesTrouvees(texte, terme, maximum = 20) {
    if (!terme) return [];
    const { plat, positions } = aplatir(texte);
    const plages = [];
    let i = plat.indexOf(terme);
    while (i !== -1 && plages.length < maximum) {
        plages.push([positions[i], positions[i + terme.length - 1] + 1]);
        i = plat.indexOf(terme, i + terme.length);
    }
    return plages;
}

/** Remplit `el` avec le texte, les passages trouvés étant entourés de <mark> (aucun HTML interprété). */
function remplirSurligne(el, texte, plages) {
    let pos = 0;
    for (const [debut, fin] of plages) {
        if (debut > pos) el.appendChild(document.createTextNode(texte.slice(pos, debut)));
        el.appendChild(element('mark', null, texte.slice(debut, fin)));
        pos = fin;
    }
    if (pos < texte.length) el.appendChild(document.createTextNode(texte.slice(pos)));
    return el;
}

/** Texte lisible d'un document : sans les marques Markdown, sur une seule ligne. */
function texteSansMarques(texte) {
    return texte.split('\n')
        .map(ligne => ligne.replace(/^\s*(#{1,6}|[-*+]|\d+[.)])\s+/, '').replace(/\[[ xX]\]\s*/g, '').replace(/[*_`>]+/g, '').replace(/\s+/g, ' ').trim())
        .filter(Boolean).join(' · ');
}

/** Extrait de ~120 caractères autour du premier passage trouvé dans le texte du document. */
function extraitRecherche(item, terme) {
    const texte = texteSansMarques(item.texte);
    const plages = plagesTrouvees(texte, terme);
    if (plages.length === 0) return null;
    const AVANT = 36, LONGUEUR = 120;
    let debut = Math.max(0, plages[0][0] - AVANT);
    if (debut > 0) { const espace = texte.indexOf(' ', debut); if (espace !== -1 && espace < plages[0][0]) debut = espace + 1; }
    const fin = Math.min(texte.length, debut + LONGUEUR);
    const morceau = texte.slice(debut, fin);
    const dedans = plages.filter(([d, f]) => d >= debut && f <= fin).map(([d, f]) => [d - debut, f - debut]);
    const el = element('span', 'historique-extrait');
    if (debut > 0) el.appendChild(document.createTextNode('…'));
    remplirSurligne(el, morceau, dedans);
    if (fin < texte.length) el.appendChild(document.createTextNode('…'));
    return el;
}

/** Charge les pages plus anciennes pour que la recherche porte sur toute la bibliothèque. */
let recherchePlusLoinEnCours = false;
async function chercherPlusLoin() {
    if (recherchePlusLoinEnCours) return;
    recherchePlusLoinEnCours = true;
    const bouton = $('btnChercherPlusLoin');
    bouton.disabled = true;
    bouton.textContent = 'Recherche…';
    try {
        for (let page = 0; page < 20 && historiqueEncorePlus; page++) {
            const avant = historiqueTranscriptions.length;
            await chargerHistoriqueDepuisBDD(true);
            if (historiqueTranscriptions.length === avant) break;   // erreur réseau : on s'arrête
        }
    } finally {
        recherchePlusLoinEnCours = false;
        bouton.disabled = false;
        bouton.textContent = 'Chercher aussi dans les plus anciens';
        mettreAJourAffichageHistorique();
    }
}

// ---------- Menu « ⋯ » d'un élément : renommer, télécharger l'audio, supprimer ----------
let menuHistorique = null;      // { id, menu, bouton } du menu ouvert
let renommageEnCours = null;    // id de l'élément en cours de renommage
let listeEnRetard = false;      // un rafraîchissement a attendu la fin du menu ou du renommage

function fermerMenuHistorique({ rendreFocus = false } = {}) {
    if (!menuHistorique) return;
    const { menu, bouton } = menuHistorique;
    menuHistorique = null;
    menu.remove();
    bouton.setAttribute('aria-expanded', 'false');
    bouton.closest('.historique-element')?.classList.remove('menu-ouvert');
    if (rendreFocus) bouton.focus();
    if (listeEnRetard && !renommageEnCours) mettreAJourAffichageHistorique();
}

function ouvrirMenuHistorique(item, bouton, ligne) {
    const dejaOuvert = menuHistorique?.id === item.id;
    fermerMenuHistorique();
    if (dejaOuvert) return;

    const menu = element('div', 'historique-menu');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', `Actions pour « ${item.titre} »`);
    const action = (libelle, traces, faire, classe = '') => {
        const b = element('button', 'historique-menu-item' + classe);
        b.type = 'button';
        b.setAttribute('role', 'menuitem');
        b.append(icone(traces, 16), document.createTextNode(libelle));
        b.addEventListener('click', (e) => { e.stopPropagation(); fermerMenuHistorique(); faire(); });
        menu.appendChild(b);
    };
    action('Renommer', ['M12 20h9', 'M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4z'], () => commencerRenommage(item));
    if (item.aAudio) action("Télécharger l'audio", ['M12 4v12', 'm7 11 5 5 5-5', 'M4 20h16'], () => telechargerAudioHistorique(item));
    action('Supprimer', ['M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3'], () => supprimerTranscription(item), ' danger');

    menu.addEventListener('keydown', (e) => {
        const items = [...menu.querySelectorAll('[role="menuitem"]')];
        const i = items.indexOf(document.activeElement);
        if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
        else if (e.key === 'Home') { e.preventDefault(); items[0].focus(); }
        else if (e.key === 'End') { e.preventDefault(); items[items.length - 1].focus(); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fermerMenuHistorique({ rendreFocus: true }); }
        else if (e.key === 'Tab') fermerMenuHistorique();
    });

    ligne.appendChild(menu);
    ligne.classList.add('menu-ouvert');
    // Près du bas de la liste, le menu s'ouvre vers le haut pour rester visible.
    const cadre = $('sidebar').getBoundingClientRect();
    if (ligne.getBoundingClientRect().bottom + menu.offsetHeight + 8 > Math.min(cadre.bottom, window.innerHeight)) menu.classList.add('vers-haut');
    bouton.setAttribute('aria-expanded', 'true');
    menuHistorique = { id: item.id, menu, bouton };
    menu.querySelector('[role="menuitem"]').focus();
}

function commencerRenommage(item) {
    const ligne = document.querySelector(`.historique-element[data-id="${CSS.escape(item.id)}"]`);
    const ouvrir = ligne?.querySelector('.historique-ouvrir');
    if (!ouvrir) return;
    renommageEnCours = item.id;

    const zone = element('div', 'historique-renommer');
    zone.appendChild(ouvrir.querySelector('.historique-icone').cloneNode(true));
    const champ = element('input', 'historique-champ');
    champ.type = 'text';
    champ.value = item.titre;
    champ.maxLength = 120;
    champ.setAttribute('aria-label', 'Nouveau titre');
    zone.appendChild(champ);
    ouvrir.replaceWith(zone);
    ligne.classList.add('renommage');
    champ.focus();
    champ.select();

    let fini = false;
    const terminer = async (garder) => {
        if (fini) return;
        fini = true;
        const titre = champ.value.replace(/\s+/g, ' ').trim();
        renommageEnCours = null;
        if (garder && titre && titre !== item.titre) await renommerTranscription(item, titre);
        mettreAJourAffichageHistorique();
        document.querySelector(`.historique-element[data-id="${CSS.escape(item.id)}"] .historique-plus`)?.focus({ preventScroll: true });
    };
    champ.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); terminer(true); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); terminer(false); }
    });
    champ.addEventListener('blur', () => terminer(true));
}

async function renommerTranscription(item, titre) {
    const ancien = item.titre;
    item.titre = titre;   // affiché tout de suite ; rétabli si le serveur refuse
    try {
        const data = await appelApi(`/historique/${encodeURIComponent(item.id)}`, { method: 'PATCH', body: JSON.stringify({ titre }) });
        if (!data.success) throw new Error(data.error || 'Renommage impossible.');
        item.titre = data.transcription?.titre || titre;
        if (idActuel === item.id) {
            titreActuel = item.titre;
            $('docTitre').textContent = item.titre;
        }
    } catch (err) {
        item.titre = ancien;
        alert(err.message || 'Renommage impossible.');
    }
}

async function telechargerAudioHistorique(item) {
    try {
        const response = await fetch(`/audio/${encodeURIComponent(item.id)}`, { headers: { 'Authorization': `Bearer ${token()}` } });
        if (response.status === 401) return gererExpirationSession();
        if (!response.ok) throw new Error();
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const lien = element('a');
        lien.href = url;
        lien.download = nomFichierAudio(item.titre, blob.type);
        document.body.appendChild(lien);
        lien.click();
        lien.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch {
        alert("Impossible de télécharger l'audio. Vérifiez votre connexion et réessayez.");
    }
}

function mettreAJourAffichageHistorique() {
    const brut = $('inputRechercheMobile').value.trim();
    const terme = normaliserRecherche(brut);
    const liste = $('listeHistorique');
    const vide = aucunHistorique;
    const voirAudios = filtreBibliotheque === 'audios';
    const correspond = (item) => !terme || normaliserRecherche(item.titre).includes(terme) || normaliserRecherche(item.texte).includes(terme);
    // Documents : tout ce qui a un texte. Audios : tous les audios sauvegardés, analysés ou non.
    const estDocument = (item) => !estAudioSeul(item);
    const garder = voirAudios ? (item) => item.aAudio : estDocument;
    const trouves = historiqueTranscriptions.filter(item => garder(item) && correspond(item));
    afficherFiltresFormat(voirAudios ? [] : historiqueTranscriptions.filter(estDocument), trouves);
    const filtres = voirAudios || !filtreFormat ? trouves : trouves.filter(item => modeAffiche(item) === filtreFormat);

    const compte = (liste) => {
        const n = terme ? liste.filter(correspond).length : liste.length;
        return n > 0 ? String(n) + (historiqueEncorePlus ? '+' : '') : '';
    };
    document.querySelector('.onglet[data-filtre="documents"] .onglet-compte').textContent = compte(historiqueTranscriptions.filter(estDocument));
    document.querySelector('.onglet[data-filtre="audios"] .onglet-compte').textContent = compte(historiqueTranscriptions.filter(i => i.aAudio));

    const total = historiqueTranscriptions.length;
    const totalTexte = total > 0 ? `${total}${historiqueEncorePlus ? '+' : ''}` : '';
    $('compteBibliotheque').textContent = totalTexte;
    $('navCompteBibliotheque').textContent = total > 99 ? '99+' : totalTexte;
    $('sidebarSousTitre').textContent = total === 0 ? "Vos enregistrements apparaîtront ici"
        : `${total}${historiqueEncorePlus ? '+' : ''} enregistrement${total > 1 ? 's' : ''}`;

    // Résultats de la recherche, et proposition de chercher dans ce qui n'est pas encore chargé
    $('resultatsRecherche').hidden = !terme;
    $('resultatsRechercheTexte').textContent = !terme ? ''
        : filtres.length === 0 ? 'Aucun résultat'
        : `${filtres.length}${historiqueEncorePlus ? '+' : ''} résultat${filtres.length > 1 ? 's' : ''}`;
    $('btnChercherPlusLoin').hidden = !(terme && historiqueEncorePlus);

    afficherRecents();
    $('btnChargerPlus').hidden = !(historiqueEncorePlus && !terme);
    // Pendant un renommage ou avec un menu ouvert, la liste attend pour ne pas les faire disparaître.
    if (renommageEnCours || menuHistorique) { listeEnRetard = true; return; }
    listeEnRetard = false;
    liste.replaceChildren();

    if (filtres.length === 0) {
        vide.replaceChildren(
            element('span', 'historique-vide-icone'),
            element('span', 'historique-vide-texte', terme && filtreFormat && !voirAudios ? `Aucun document « ${LIBELLES_COURTS[filtreFormat]} » pour « ${brut} »`
                : terme ? `Aucun résultat pour « ${brut} »`
                : voirAudios ? "Aucun audio pour l'instant. Chaque enregistrement est sauvegardé ici automatiquement."
                : "Aucun document pour l'instant. Enregistrez ou importez un audio pour commencer.")
        );
        if (terme && historiqueEncorePlus) vide.appendChild(element('span', 'historique-vide-astuce', 'Les enregistrements plus anciens ne sont pas encore chargés : utilisez « Chercher aussi dans les plus anciens ».'));
        vide.firstChild.appendChild(icone(terme ? ['M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z', 'M20 20l-3.5-3.5'] : ICONES_MODES[voirAudios ? MODE_AUDIO_SEUL : 'resume'], 22));
        liste.appendChild(vide);
        return;
    }

    let groupeCourant = null;
    filtres.forEach((item, rang) => {
        const groupe = groupeDate(item.date);
        if (groupe !== groupeCourant && !terme) {   // pendant une recherche : résultats sans intercalaires
            groupeCourant = groupe;
            liste.appendChild(element('div', 'historique-groupe', groupe));
        }
        const ligne = element('div', 'historique-element' + (item.id === idActuel ? ' actif' : ''));
        ligne.dataset.id = item.id;
        ligne.style.setProperty('--rang', String(Math.min(rang, 12)));   // apparition en cascade
        const ouvrir = element('button', 'historique-ouvrir');
        ouvrir.type = 'button';
        if (item.id === idActuel) ouvrir.setAttribute('aria-current', 'true');

        const mode = modeAffiche(item);
        const pastille = element('span', `historique-icone mode-${ICONES_MODES[mode] ? mode : 'resume'}`);
        pastille.appendChild(icone(ICONES_MODES[mode] || ICONES_MODES.resume, 18));

        const meta = element('span', 'historique-meta');
        if (item.statut === STATUT_EN_COURS) meta.appendChild(element('span', 'etiquette etiquette-cours', 'En cours'));
        else if (item.statut === STATUT_ERREUR) meta.appendChild(element('span', 'etiquette etiquette-erreur', 'Échec'));
        else meta.appendChild(element('span', 'historique-format', libelleEtat(item)));
        meta.appendChild(element('span', 'historique-date', formaterDate(item.date)));
        if (item.aAudio && !estAudioSeul(item)) {
            const audio = element('span', 'historique-audio');
            audio.title = 'Audio disponible';
            audio.appendChild(icone(['M9 18V5l12-2v13', 'M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M18 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'], 12));
            meta.appendChild(audio);
        }

        const corps = element('span', 'historique-corps');
        const titre = remplirSurligne(element('span', 'historique-titre'), item.titre, plagesTrouvees(item.titre, terme));
        corps.append(titre, meta);
        // Le terme n'est que dans le texte : on montre le passage qui correspond.
        if (terme && !normaliserRecherche(item.titre).includes(terme)) {
            const extrait = extraitRecherche(item, terme);
            if (extrait) corps.insertBefore(extrait, meta);
        }
        ouvrir.append(pastille, corps);
        ouvrir.addEventListener('click', () => ouvrirDepuisHistorique(item));

        const plus = element('button', 'historique-plus');
        plus.type = 'button';
        plus.setAttribute('aria-label', `Actions pour « ${item.titre} »`);
        plus.setAttribute('aria-haspopup', 'menu');
        plus.setAttribute('aria-expanded', 'false');
        plus.appendChild(icone(['M5 12h.01M12 12h.01M19 12h.01'], 18));
        plus.addEventListener('click', (e) => { e.stopPropagation(); ouvrirMenuHistorique(item, plus, ligne); });

        ligne.append(ouvrir, plus);
        liste.appendChild(ligne);
    });
}

// ---------- Filtre par format (onglet Documents) ----------
const ORDRE_FORMATS = ['resume', 'cours', 'reunion', 'bullet', 'todo', 'brut'];
const LIBELLES_COURTS = { resume: 'Résumé', cours: 'Cours', reunion: 'Réunion', bullet: 'Puces', todo: 'Tâches', brut: 'Brute' };

/** Pastilles « Tous · Résumé 3 · Réunion 2… », affichées dès que deux formats existent. */
function afficherFiltresFormat(documents, trouves) {
    const zone = $('filtresFormat');
    const presents = ORDRE_FORMATS.filter(m => documents.some(i => modeAffiche(i) === m));
    if (filtreFormat && !presents.includes(filtreFormat)) filtreFormat = null;   // plus aucun document de ce format
    zone.hidden = presents.length < 2;
    if (zone.hidden) { zone.replaceChildren(); return; }

    const pastille = (mode, libelle, nombre) => {
        const b = element('button', 'filtre-format' + (mode ? ` mode-${mode}` : ''));
        b.type = 'button';
        b.setAttribute('aria-pressed', String(filtreFormat === mode));
        if (mode) b.appendChild(element('span', 'filtre-format-point'));
        b.appendChild(document.createTextNode(libelle));
        b.appendChild(element('span', 'filtre-format-compte', String(nombre)));
        b.addEventListener('click', () => {
            filtreFormat = filtreFormat === mode ? null : mode;
            mettreAJourAffichageHistorique();
            $('filtresFormat').querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
        });
        return b;
    };
    const docsTrouves = trouves.filter(i => !estAudioSeul(i));
    const defilement = zone.scrollLeft;
    zone.replaceChildren(
        pastille(null, 'Tous', docsTrouves.length),
        ...presents.map(m => pastille(m, LIBELLES_COURTS[m], docsTrouves.filter(i => modeAffiche(i) === m).length))
    );
    zone.scrollLeft = defilement;
}

/** Raccourcis sous l'orbe vers les trois derniers enregistrements. */
function afficherRecents() {
    const zone = $('recents');
    const derniers = historiqueTranscriptions.slice(0, 3);
    zone.replaceChildren();
    zone.hidden = derniers.length === 0;
    if (zone.hidden) return;

    const entete = element('div', 'recents-entete');
    entete.appendChild(element('h3', 'recents-titre', 'Récents'));
    if (historiqueTranscriptions.length > 3) {
        const tout = element('button', 'recents-tout', 'Tout voir');
        tout.type = 'button';
        tout.appendChild(icone(['M5 12h14', 'm13 6 6 6-6 6'], 14));
        tout.addEventListener('click', () => definirSidebar(true));
        entete.appendChild(tout);
    }
    const liste = element('div', 'recents-liste');
    derniers.forEach(item => {
        const mode = modeAffiche(item);
        const b = element('button', `recent mode-${ICONES_MODES[mode] ? mode : 'resume'}` + (item.id === idActuel ? ' actif' : ''));
        b.type = 'button';
        const pictogramme = element('span', 'recent-icone');
        pictogramme.appendChild(icone(ICONES_MODES[mode] || ICONES_MODES.resume, 16));
        const meta = (estAudioSeul(item) || item.statut ? `${libelleEtat(item)} · ` : '') + formaterDate(item.date);
        const textes = element('span', 'recent-textes');
        textes.append(element('span', 'recent-titre', item.titre), element('span', 'recent-meta', meta));
        b.append(pictogramme, textes);
        b.title = item.titre;
        b.addEventListener('click', () => ouvrirDepuisHistorique(item));
        liste.appendChild(b);
    });
    zone.append(entete, liste);
}

function choisirFiltreBibliotheque(filtre) {
    filtreBibliotheque = filtre === 'audios' ? 'audios' : 'documents';
    document.querySelectorAll('#filtresBibliotheque .onglet').forEach(o => {
        o.setAttribute('aria-pressed', String(o.dataset.filtre === filtreBibliotheque));
    });
    mettreAJourAffichageHistorique();
}

// =========================================================
// CHOIX DU FORMAT
// =========================================================
function choisirMode(mode) {
    if (!LIBELLES_MODES[mode] || mode === MODE_AUDIO_SEUL) mode = 'resume';
    modeChoisi = mode;
    document.querySelectorAll('#choixMode .pastille').forEach(p => {
        p.setAttribute('aria-pressed', String(p.dataset.mode === mode));
    });
    ecrireStockageLocal('gemini_mode', mode);
}

// =========================================================
// BRANCHEMENT DES ÉVÉNEMENTS
// =========================================================
function brancherEvenements() {
    // Connexion
    $('auth-form').addEventListener('submit', (e) => { e.preventDefault(); gererConnexion(); });
    $('auth-switch-link').addEventListener('click', basculerModeAuth);
    $('auth-renvoyer').addEventListener('click', renvoyerVerification);
    $('auth-onglet-connexion').addEventListener('click', () => { if (modeAuth !== 'connexion') definirModeAuth('connexion'); });
    $('auth-onglet-inscription').addEventListener('click', () => { if (modeAuth !== 'inscription') definirModeAuth('inscription'); });
    $('auth-oubli').addEventListener('click', () => { definirModeAuth('oubli'); $('auth-email').focus(); });
    // Lien « mot de passe oublié » ouvert alors que la page est déjà affichée : seul le fragment change.
    window.addEventListener('hashchange', () => {
        if (!new URLSearchParams(window.location.hash.slice(1)).has('reinitialisation')) return;
        if (!$('app-section').hidden) seDeconnecter();
        traiterLienReinitialisation();
    });
    $('auth-voir-mdp').addEventListener('click', basculerAffichageMotDePasse);
    $('auth-password').addEventListener('input', majForceMotDePasse);

    // Navigation
    $('btnToggleSidebar').addEventListener('click', () => definirSidebar(!$('sidebar').classList.contains('ouverte')));
    $('btnStudio').addEventListener('click', () => definirSidebar(false));
    $('indicateurAnalyse').addEventListener('click', () => {
        definirSidebar(false);
        $('document').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    // Barre du haut : fond givré dès que la page défile
    const majBarre = () => document.querySelector('.topbar').classList.toggle('defilee', window.scrollY > 8);
    window.addEventListener('scroll', majBarre, { passive: true });
    majBarre();
    $('btnFermerSidebar').addEventListener('click', () => {
        definirSidebar(false);
        (estMobile() ? $('navHistorique') : $('btnToggleSidebar')).focus();
    });
    $('voile').addEventListener('click', () => definirSidebar(false));
    $('btnCompte').addEventListener('click', (e) => { e.stopPropagation(); basculerMenuCompte(); });
    $('compteDocuments').addEventListener('click', () => ouvrirBibliothequeDepuisCompte('documents'));
    $('compteAudios').addEventListener('click', () => ouvrirBibliothequeDepuisCompte('audios'));
    $('btnGererStockage').addEventListener('click', () => ouvrirBibliothequeDepuisCompte(null));
    $('navCompte').addEventListener('click', (e) => { e.stopPropagation(); basculerMenuCompte(); });
    $('navHistorique').addEventListener('click', () => { fermerMenuCompte(); definirSidebar(true); });
    $('navEnregistrer').addEventListener('click', () => {
        fermerMenuCompte();
        definirSidebar(false);
        window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    $('btnDeconnexion').addEventListener('click', demanderDeconnexion);
    window.addEventListener('beforeunload', avertirAvantFermeture);
    document.addEventListener('click', (e) => {
        if (!$('menuCompte').hidden && !$('menuCompte').contains(e.target)) fermerMenuCompte();
        if (menuHistorique && !menuHistorique.menu.contains(e.target)) fermerMenuHistorique();
    });
    document.addEventListener('keydown', (e) => {
        // « / » ouvre la bibliothèque et place le curseur dans la recherche (sauf pendant une saisie).
        const cible = e.target;
        const saisie = cible.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(cible.tagName);
        if (e.key === '/' && !saisie && !e.ctrlKey && !e.metaKey && !e.altKey && token()) {
            e.preventDefault();
            definirSidebar(true);
            $('inputRechercheMobile').focus({ preventScroll: true });
            $('inputRechercheMobile').select();
            return;
        }
        // Ctrl+Z (ou ⌘Z) juste après une suppression : on la reprend.
        if (suppressionEnAttente && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey && !saisie) {
            e.preventDefault();
            return annulerSuppression();
        }
        if (e.key !== 'Escape') return;
        if (menuHistorique) return fermerMenuHistorique({ rendreFocus: true });
        if (document.body.classList.contains('concentration')) return definirConcentration(false);
        fermerMenuCompte();
        if ($('sidebar').classList.contains('ouverte')) definirSidebar(false);
    });

    // Capture
    $('btnEnregistrer').addEventListener('click', () => {
        if (mediaRecorder && mediaRecorder.state === 'recording') arreterEnregistrement();
        else demarrerEnregistrement();
    });
    $('inputFileAudio').addEventListener('change', (e) => traiterFichier(e.target.files[0]));
    const zone = $('zoneDepot');
    ['dragenter', 'dragover'].forEach(type => zone.addEventListener(type, (e) => {
        e.preventDefault();
        zone.classList.add('survol');
    }));
    ['dragleave', 'drop'].forEach(type => zone.addEventListener(type, () => zone.classList.remove('survol')));
    zone.addEventListener('drop', (e) => {
        e.preventDefault();
        if (requeteEnCours) return;
        traiterFichier(e.dataTransfer.files[0]);
    });
    // Un fichier lâché à côté de la zone ne doit pas ouvrir le fichier dans l'onglet
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => e.preventDefault());

    document.querySelectorAll('#choixMode .pastille').forEach(p => {
        p.addEventListener('click', () => choisirMode(p.dataset.mode));
    });
    $('btnAnnuler').addEventListener('click', annulerAnalyse);

    // Document
    $('btnCopier').addEventListener('click', copier);
    brancherEditeur();
    resDiv.addEventListener('input', planifierSauvegarde);
    resDiv.addEventListener('input', majStatistiques);
    resDiv.addEventListener('input', suivreEditionTraduction);
    lecteurAudio.addEventListener('loadedmetadata', corrigerDureeAudio);
    ['loadedmetadata', 'durationchange', 'timeupdate', 'pause', 'ended', 'seeked'].forEach(ev => lecteurAudio.addEventListener(ev, majLecteur));
    lecteurAudio.addEventListener('play', () => requestAnimationFrame(boucleLecture));
    $('btnLecture').addEventListener('click', basculerLecture);
    $('btnReculer').addEventListener('click', () => deplacerLecture(lecteurAudio.currentTime - 10));
    $('btnAvancer').addEventListener('click', () => deplacerLecture(lecteurAudio.currentTime + 10));
    $('btnVitesse').addEventListener('click', changerVitesse);
    afficherVitesse();
    brancherOnde();
    construireFormatsAnalyse();
    $('btnAnalyserAudio').addEventListener('click', analyserAudioSauvegarde);
    // Fusion haute précision : choix mémorisé
    const precision = lireStockageLocal('gemini_haute_precision') === '1';
    for (const id of ['caseHautePrecision', 'caseHautePrecisionAnalyse']) {
        $(id).checked = precision;
        $(id).addEventListener('change', (e) => {
            ['caseHautePrecision', 'caseHautePrecisionAnalyse'].forEach(autre => { $(autre).checked = e.target.checked; });
            ecrireStockageLocal('gemini_haute_precision', e.target.checked ? '1' : '0');
        });
    }
    // Onglet fermé ou mis en arrière-plan : on envoie la sauvegarde en attente
    window.addEventListener('pagehide', () => {
        sauvegarderMaintenant({ fermeture: true });
        validerSuppressionEnAttente({ fermeture: true });
    });
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') sauvegarderMaintenant({ fermeture: true });
        else if (mediaRecorder?.state === 'recording') garderEcranAllume();   // le verrou saute quand l'onglet est masqué
    });
    construireChoixLangues();
    $('btnOuvrirTraduction').addEventListener('click', basculerPanneauTraduction);
    $('btnFermerTraduction').addEventListener('click', () => { fermerPanneauTraduction(); $('btnOuvrirTraduction').focus(); });
    $('btnTraduire').addEventListener('click', traduire);
    $('btnReessayerTraduction').addEventListener('click', reessayerTraduction);
    $('btnAutreLangue').addEventListener('click', () => {
        if ($('panneauTraduction').hidden) basculerPanneauTraduction();
        $('panneauTraduction').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
    $('btnComparer').addEventListener('click', () => definirComparaison(!$('zoneTextes').classList.contains('comparaison')));
    $('btnTexteOriginal').addEventListener('click', revenirTexteOriginal);
    $('btnOuvrirPdf').addEventListener('click', basculerPanneauPdf);
    $('btnEnvoyerEmail').addEventListener('click', envoyerPdf);
    $('btnTelechargerPdf').addEventListener('click', telechargerPdf);
    $('messagePdf').addEventListener('input', majCompteurMessage);
    $('inputEmail').addEventListener('keydown', (e) => {
        const saisie = e.target;
        if (e.key === 'Enter') {
            e.preventDefault();
            // Entrée : ajoute l'adresse ; sur un champ vide, envoie le PDF
            if (saisie.value.trim()) validerSaisieDestinataires(); else envoyerPdf();
        } else if ((e.key === ',' || e.key === ';' || e.key === ' ') && saisie.value.trim()) {
            e.preventDefault();
            validerSaisieDestinataires();
        } else if (e.key === 'Backspace' && !saisie.value && destinatairesPdf.length) {
            destinatairesPdf.pop();
            afficherDestinataires();
        }
    });
    $('inputEmail').addEventListener('blur', () => { if ($('inputEmail').value.trim()) validerSaisieDestinataires(); });
    $('inputEmail').addEventListener('paste', () => setTimeout(validerSaisieDestinataires, 0));
    $('zoneDestinataires').addEventListener('click', (e) => { if (e.target === e.currentTarget) $('inputEmail').focus(); });
    $('btnAjouterMoi').addEventListener('click', ajouterMoi);
    $('btnFermerPdf').addEventListener('click', () => { basculerPanneauPdf(); $('btnOuvrirPdf').focus(); });
    // Mise en page : choix mémorisé
    const modeleMemorise = lireStockageLocal('gemini_modele_pdf');
    const radio = document.querySelector(`input[name="modelePdf"][value="${modeleMemorise}"]`);
    if (radio) radio.checked = true;
    document.querySelectorAll('input[name="modelePdf"]').forEach(r => {
        r.addEventListener('change', () => ecrireStockageLocal('gemini_modele_pdf', r.value));
    });
    afficherDestinataires();

    // Historique
    $('inputRechercheMobile').addEventListener('input', mettreAJourAffichageHistorique);
    $('btnChargerPlus').addEventListener('click', () => chargerHistoriqueDepuisBDD(true));
    $('btnChercherPlusLoin').addEventListener('click', chercherPlusLoin);
    $('btnAnnulerSuppression').addEventListener('click', annulerSuppression);
    document.querySelectorAll('#filtresBibliotheque .onglet').forEach(o => {
        o.addEventListener('click', () => choisirFiltreBibliotheque(o.dataset.filtre));
    });

    // Passage mobile ↔ ordinateur : on referme le tiroir
    window.matchMedia('(min-width: 768px)').addEventListener('change', () => definirSidebar(false));
}

// =========================================================
// DÉMARRAGE
// =========================================================
document.addEventListener('DOMContentLoaded', () => {
    brancherEvenements();
    definirSidebar(false);
    choisirMode(lireStockageLocal('gemini_mode') || 'resume');
    viderDocument();
    afficherRetourVerification();
    chargerConfiguration();
    // Lien « mot de passe oublié » : on reste sur l'écran du nouveau mot de passe, même si une session est ouverte.
    if (traiterLienReinitialisation()) return;
    traiterRetourGoogle().finally(() => {
        if (token()) demarrerApplication();
    });
});
