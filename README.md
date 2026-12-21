# Audio-to-Text Gemini

Application web qui transcrit et analyse des enregistrements audio (micro ou fichier) avec Google Gemini :
résumé, plan de cours + quiz, compte-rendu de réunion, liste de tâches, transcription brute.
Les résultats sont modifiables (sauvegarde automatique), traduisibles, et peuvent être téléchargés en PDF ou envoyés en PDF par e-mail.
Chaque audio est sauvegardé automatiquement dès sa réception, quel que soit le format choisi, et se retrouve dans
l'onglet « Audios » de la bibliothèque (réécoute, téléchargement). Si l'analyse échoue ou est annulée, l'audio reste
là et peut être analysé plus tard.

## Démarrage

Prérequis : Node.js 22 (version LTS, fixée dans package.json), une base MongoDB (MongoDB Atlas convient).

```bash
npm install
cp .env.example .env   # puis remplissez les valeurs
npm start              # ou : npm run dev (redémarre à chaque modification)
```

L'application est servie sur http://localhost:3000.

## Variables d'environnement

| Variable | Obligatoire | Rôle |
|---|---|---|
| `MONGO_URI` | oui | Connexion MongoDB (comptes, transcriptions et fichiers audio). |
| `GEMINI_API_KEY` | oui | Clé de l'API Google Gemini. |
| `JWT_SECRET` | oui en production | Secret de signature des sessions : au moins 32 caractères aléatoires (`node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`). Sans lui, le serveur refuse de démarrer quand `NODE_ENV=production`. |
| `NODE_ENV` | recommandé | Mettre `production` sur l'hébergeur. |
| `BREVO_API_KEY` | oui en production | Clé de l'API Brevo (e-mails de confirmation et envoi des PDF). En développement, sans Brevo, les liens de confirmation s'affichent dans la console. |
| `EMAIL_USER` | oui en production | Adresse d'expédition, validée dans Brevo. |
| `APP_URL` | non sur Render | Adresse publique du site, utilisée dans les liens des e-mails. Sur Render, `RENDER_EXTERNAL_URL` est fourni automatiquement. |
| `GEMINI_MODELES_TRANSCRIPTION` | non | Modèles de transcription des segments, par priorité (défaut : `gemini-3.8-flash,gemini-3.5-transcribe,gemini-3.6-flash,gemini-3.5-flash-lite`). |
| `GEMINI_MODELES_RENFORT` | non | Modèles de la seconde passe en mode haute précision (défaut : `gemini-3.5-transcribe,gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash-lite`). |
| `GEMINI_MODELES_FUSION` | non | Modèles de fusion, de rédaction et de traduction (défaut : `gemini-4-hydrogen,gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash-lite`). |
| `ANALYSES_SIMULTANEES` | non | Analyses menées en même temps (défaut `1`, 5 au plus) ; les autres attendent dans la file. |
| `CORS_ORIGIN` | non | Origines autorisées à appeler l'API depuis un autre site, séparées par des virgules. Par défaut, aucune. |
| `TRUST_PROXY` | non | Nombre de proxys devant l'application (par défaut `1`, adapté à Render). |
| `PORT` | non | Port d'écoute (par défaut `3000`). |
| `QUOTA_JOUR_ANALYSES` | non | Analyses par jour pour tout le site (défaut `200`). |
| `QUOTA_JOUR_TRADUCTIONS` | non | Traductions par jour pour tout le site (défaut `300`). |
| `QUOTA_JOUR_EMAILS_PDF` | non | Destinataires de PDF par jour pour tout le site (défaut `150`). |
| `QUOTA_JOUR_EMAILS_COMPTE` | non | E-mails de confirmation et de réinitialisation du mot de passe par jour (défaut `100`). Avec le précédent : 250, sous la limite de 300/jour de l'offre gratuite de Brevo. |
| `QUOTA_STOCKAGE_UTILISATEUR_MO` | non | Espace audio par utilisateur, en Mo (défaut `5120`, soit 5 Go). |
| `QUOTA_STOCKAGE_TOTAL_MO` | non | Espace occupé au plus par la base (et les autres bases du cluster qu'elle voit), en Mo, au-delà duquel les audios ne sont plus sauvegardés (défaut `400`, pour rester sous les 512 Mo d'Atlas gratuit). Tant qu'il est inférieur au quota par utilisateur, c'est lui qui est atteint en premier : relevez-le si votre base MongoDB est plus grande. |
| `TAILLE_MAX_FICHIER_MO` | non | Taille maximale d'un fichier audio, en Mo (défaut `500`, `2000` au plus : limite de l'API Files de Gemini). |
| `GOOGLE_CLIENT_ID` | non | Identifiant client OAuth Google. Avec `GOOGLE_CLIENT_SECRET`, active le bouton « Continuer avec Google ». |
| `GOOGLE_CLIENT_SECRET` | non | Secret du client OAuth Google. |

## Structure

| Fichier | Rôle |
|---|---|
| `server.js` | Serveur Express : API, authentification, quotas, Gemini, e-mails. |
| `public/index.html` | Page de l'application. |
| `public/app.css` | Styles de l'interface (thème « Orbe »), sans bibliothèque externe. |
| `public/orbe.js` | Animation de l'orbe d'enregistrement (réagit au micro) et du ciel étoilé. |
| `public/app.js` | Logique de l'interface. |
| `lib/pipeline.js` | Pipeline d'analyse : compression, segments, API Files, transcription, fusion. |
| `lib/orchestrateur.js` | Choix des modèles Gemini, bascule et pauses sur les erreurs 429 / 503. |
| `lib/audio.js` | ffmpeg : conversion, durée, découpage avec chevauchement, horodatages. |
| `lib/pdf.js` | Mise en page du PDF : lecture du Markdown (titres, puces, cases à cocher, listes numérotées, gras) et trois modèles. |
| `lib/utils.js` | Fonctions utilitaires testées par `npm test`. |

L'interface ne charge rien depuis un site tiers : les polices (Manrope, Unbounded) sont fournies par
les paquets `@fontsource` et servies par l'application sous `/polices/`.

## Connexion avec Google

Facultative : sans les deux variables `GOOGLE_*`, le bouton n'apparaît pas et rien ne change.

1. Dans [Google Cloud Console](https://console.cloud.google.com/apis/credentials), créez un projet, configurez
   l'écran de consentement OAuth, puis créez un **ID client OAuth** de type « Application Web ».
2. Dans « URI de redirection autorisés », ajoutez `https://VOTRE-SITE/api/auth/google/callback`
   (et `http://localhost:3000/api/auth/google/callback` pour le développement). L'adresse doit correspondre
   exactement à `APP_URL` / `RENDER_EXTERNAL_URL`.
3. Renseignez `GOOGLE_CLIENT_ID` et `GOOGLE_CLIENT_SECRET` sur l'hébergeur, puis redéployez.

La connexion se fait par redirection vers Google (aucun script Google n'est chargé dans la page). Seule l'adresse
e-mail est demandée. Un compte Google crée un compte sans e-mail de confirmation, puisque Google a déjà vérifié
l'adresse. Si un compte existait avec cette adresse sans avoir été confirmé, son mot de passe est invalidé au passage.

Protections :

- **state** (anti-CSRF), **nonce** (anti-rejeu du jeton d'identité) et **PKCE S256** (un code d'autorisation
  intercepté est inutilisable), gardés dans un cookie `HttpOnly`, `SameSite=Lax`, à usage unique, valable 10 min
  (préfixe `__Host-` et `Secure` en production) ;
- **signature du jeton d'identité vérifiée** avec les clés publiques de Google (RS256 uniquement, clés en cache),
  puis contrôle de l'émetteur, de l'audience (`aud`, `azp`), des dates (`exp`, `iat`), du nonce et de `email_verified` ;
- **rattachement prudent des comptes** : un compte déjà lié à un autre compte Google n'est jamais repris
  (`/?google=conflit`) ; un compte existant et confirmé n'est rattaché automatiquement que si Google fait autorité
  sur l'adresse (Gmail ou Google Workspace). Sinon, l'utilisateur doit se connecter avec son mot de passe
  (`/?google=liaison`) ;
- **la session n'apparaît jamais dans l'adresse** : la page reçoit dans le fragment (`#`) un code à usage unique,
  valable 1 minute et stocké sous forme d'empreinte, qu'elle échange aussitôt contre la session
  (`POST /api/auth/google/session`).

## Fonctionnement

- **Envoi par morceaux** : la page envoie le fichier en morceaux de 8 Mo (`/api/uploads`). Après une coupure,
  l'envoi reprend là où il s'était arrêté : un audio de 3 h n'est plus perdu sur une erreur réseau.
- **Audio** : le fichier reçu est stocké dans MongoDB (GridFS, collection `audios`) pour la réécoute, puis analysé
  par le pipeline (`lib/pipeline.js`) :
  1. **compression** avec ffmpeg (paquet `ffmpeg-static`, installé par `npm install`, rien à installer sur Render) :
     MP3 mono 16 kHz 32 kbit/s, environ 14 Mo par heure ;
  2. **découpage** au-delà de 45 min : segments de 30 min qui se chevauchent de 15 s ;
  3. **envoi par l'API Files** de Gemini (`ai.files.upload`, état `ACTIVE` attendu), transcription horodatée avec
     les locuteurs, puis suppression du fichier chez Google ;
  4. **fusion** : un seul document, sans les doublons des chevauchements, noms propres harmonisés, rédigé dans le
     format choisi. Si la fusion échoue, la transcription assemblée est gardée.
  Les fichiers temporaires sont toujours supprimés. Taille maximale : 500 Mo par défaut (`TAILLE_MAX_FICHIER_MO`,
  2 Go au plus). Attention à la capacité de votre offre MongoDB (512 Mo sur l'offre gratuite d'Atlas) : un audio
  plus gros que l'espace restant est analysé, mais pas sauvegardé.
- **Modèles Gemini (plan gratuit)** : `lib/orchestrateur.js` essaie les modèles par ordre de priorité, chacun ayant
  son propre quota. Sur une erreur 429 ou 503, il passe aussitôt au suivant et met le modèle saturé en pause
  (délai indiqué par Google, sinon 5 s, 10 s, 20 s… jusqu'à 5 min). Quand tous sont en pause, il attend le premier
  disponible (jusqu'à 20 min par étape). Au démarrage, `ai.models.list()` vérifie les identifiants : un modèle absent
  pour la clé est remplacé par sa variante disponible ou ignoré. Les modèles 1.x et 2.x ne sont jamais utilisés.
- **Fusion haute précision** (case à cocher) : chaque segment est transcrit par deux modèles différents, puis le
  modèle de fusion compare les deux versions et les unifie. Plus fiable, mais deux fois plus de quota.
- **Confirmation de l'adresse e-mail** : à l'inscription, un lien (valable 24 h) est envoyé. Tant qu'il n'est pas
  cliqué, la connexion est refusée et l'écran de connexion propose de renvoyer l'e-mail. Les comptes créés avant
  cette fonctionnalité doivent aussi confirmer leur adresse une fois.
- **Mot de passe oublié** : sur l'écran de connexion, le lien « Mot de passe oublié ? » envoie un e-mail (même
  réponse que l'adresse ait un compte ou non, au plus un e-mail toutes les 2 minutes par compte). Le lien est valable
  1 h et ne sert qu'une fois ; le jeton est placé dans le fragment (`/#reinitialisation=…`), donc jamais envoyé aux
  serveurs ni dans le Referer, et seule son empreinte est stockée. Changer le mot de passe confirme aussi l'adresse,
  déconnecte toutes les sessions ouvertes (y compris sur les autres appareils) et envoie un e-mail d'avertissement.
  Ces e-mails sont comptés dans `QUOTA_JOUR_EMAILS_COMPTE`.
- **Plafonds globaux par jour** (pour tout le site, remis à zéro à minuit UTC) : ils protègent la facture Gemini et
  le compte Brevo même si quelqu'un crée de nombreux comptes. Une analyse ou un envoi qui échoue n'est pas décompté.
- **Base pleine** : le plafond du site (`QUOTA_STOCKAGE_TOTAL_MO`) est comparé à l'espace réellement occupé,
  pas seulement aux audios : la plus grande des tailles des données et sur disque (la place libérée par des
  suppressions n'est pas toujours rendue tout de suite), plus les index. Comme le quota d'Atlas porte sur le cluster
  entier, les autres bases du même cluster (une autre application, par exemple) sont comptées aussi, si l'utilisateur
  MongoDB a le droit de les lister ; sinon, seule la base de l'application est mesurée. Si Atlas bloque quand même les écritures
  (quota dépassé), le serveur continue de démarrer et de servir le site : connexion, lecture et suppression des
  documents fonctionnent, les enregistrements reçoivent une erreur 507 explicite. Au démarrage, les morceaux d'audio
  laissés par des envois interrompus sont supprimés, et la taille de la base est affichée dans les journaux.
- **Quota de stockage** : quand l'espace d'un utilisateur (ou du site) est plein, la transcription est enregistrée
  mais pas l'audio, et un message l'indique. L'espace utilisé s'affiche sous l'adresse e-mail.
- **Limites par utilisateur et par heure** : 20 analyses, 30 traductions, 10 envois de PDF (5 destinataires maximum
  par envoi), 40 téléchargements de PDF. Connexion et inscription : 10 tentatives par 15 minutes et par adresse IP.
- **Sauvegarde automatique** : les corrections du texte sont enregistrées 1,2 s après la dernière frappe, ainsi qu'au
  changement de document, à la déconnexion et à la fermeture de l'onglet.
- **Sauvegarde automatique de l'audio** : l'audio est stocké dès sa réception, avant l'analyse par Gemini (dans la
  limite du quota de stockage). Tant qu'il n'est pas analysé, il apparaît comme « Non analysé ».
- **Analyse en arrière-plan** : une fois l'audio reçu, le serveur crée une tâche (collection `jobs`) et répond tout
  de suite (202, avec le `jobId`). La page suit la tâche (`GET /api/jobs/:jobId` toutes les 3 s) : statut
  (`queued`, `compressing`, `uploading`, `transcribing`, `merging`, `completed`, `failed`), pourcentage et étape.
  L'analyse continue si la connexion est coupée ou la page fermée, et le suivi reprend au rechargement. Les
  analyses passent une par une (file d'attente). En cas d'échec, l'audio reste dans « Audios » avec le message
  d'erreur. Au démarrage, les tâches interrompues par un redémarrage sont marquées comme échouées (elles peuvent être
  relancées) et les fichiers temporaires restants sont supprimés.
- **Annulation** : arrête l'analyse sur le serveur ; l'audio reste sauvegardé.

## Tests

```bash
npm test
```

## API

| Méthode | Route | Description |
|---|---|---|
| POST | `/api/register` | Création de compte (`email`, `password` de 8 caractères minimum). |
| POST | `/api/login` | Connexion, renvoie un jeton valable 24 h (403 `EMAIL_NON_VERIFIE` si l'adresse n'est pas confirmée). |
| GET | `/api/verifier-email?jeton=…` | Lien reçu par e-mail ; redirige vers `/?verification=ok`, `expiree` ou `invalide`. |
| POST | `/api/renvoyer-verification` | `email` ; renvoie le lien (au plus une fois toutes les 2 minutes). |
| POST | `/api/mot-de-passe-oublie` | `email` ; envoie le lien de réinitialisation (valable 1 h). Réponse identique que le compte existe ou non. |
| POST | `/api/reinitialiser-mot-de-passe` | `jeton`, `password` ; change le mot de passe et déconnecte toutes les sessions (400 `LIEN_INVALIDE` si le lien est expiré ou déjà utilisé). |
| GET | `/api/config` | Options proposées : connexion Google (`google`) et envoi d'e-mails (`email`), vrai ou faux. |
| GET | `/api/auth/google` | Redirige vers Google ; au retour (`/api/auth/google/callback`), remet un code à usage unique (`/#connexion=…`) ou redirige vers `/?google=erreur`, `annule`, `email`, `conflit`, `liaison`. |
| POST | `/api/auth/google/session` | Échange le code à usage unique (`{ code }`) contre la session (`token`, `email`). |
| GET | `/api/moi` | E-mail, connexion Google, date d'inscription, nombre de documents et d'audios, espace de stockage utilisé. |
| POST | `/api/uploads` | `{ taille, mime }` : commence un envoi par morceaux, renvoie `uploadId` et `tailleMorceau`. |
| PUT | `/api/uploads/:uploadId` | Un morceau (`application/octet-stream`, en-tête `X-Offset`). 409 avec `recu` si la position est incorrecte. |
| GET | `/api/uploads/:uploadId` | Octets déjà reçus (reprise après une coupure). |
| POST | `/api/uploads/:uploadId/terminer` | `{ titre, mode, hautePrecision }` : sauvegarde l'audio et lance l'analyse (202, `jobId`). |
| GET | `/api/jobs` | Tâches en cours de l'utilisateur. |
| GET | `/api/jobs/:jobId` | Avancement d'une tâche (`status`, `progress`, `etape`, `erreur`) et, à la fin, la transcription. |
| POST | `/api/jobs/:jobId/annuler` | Annule l'analyse en cours. |
| POST | `/transcrire` | Envoi en une fois (multipart : `audio`, `mode`, `titreSource`, `hautePrecision`). Réponse 202 avec `jobId`. |
| GET | `/historique?avant=<date ISO>` | 30 transcriptions par page, plus récentes d'abord. |
| POST | `/historique/:id/analyser` | Lance l'analyse d'un audio déjà sauvegardé (réponse 202 avec `jobId`). JSON : `{ mode, hautePrecision }`. |
| GET | `/historique/:id` | État d'un enregistrement : `statut` (`en_cours`, `erreur` ou `null`), `erreur`, texte. |
| POST | `/historique/:id/annuler` | Annule l'analyse en cours. |
| PATCH | `/historique/:id` | Enregistre le texte modifié (appelé automatiquement par l'interface) et/ou le titre. Un audio pas encore analysé peut être renommé, mais pas recevoir de texte. |
| DELETE | `/historique/:id` | Supprime la transcription et son audio. |
| GET | `/audio/:id` | Fichier audio d'une transcription. |
| POST | `/traduire` | `texteOriginal`, `langueCible` (anglais, espagnol, allemand, italien, portugais, néerlandais, russe, turc, arabe, français). |
| POST | `/api/pdf` | Renvoie le PDF à télécharger : `texteAAfficher`, `titreSource`, `modePdf` (`classique`, `executif`, `academique`). |
| POST | `/envoyer-pdf` | Mêmes champs, plus `emailDestinataire` et `message` (facultatif, 1 000 caractères au plus, ajouté au texte de l'e-mail). |
