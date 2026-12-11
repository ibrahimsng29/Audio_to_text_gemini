// ==========================================
// 📄 MISE EN PAGE DU PDF
// ==========================================
// Le texte des documents est du Markdown simple (titres « ## », puces, cases à cocher,
// listes numérotées, **gras**). Il est d'abord découpé en blocs (fonction pure, testée),
// puis chaque bloc est dessiné avec pdfkit selon le modèle choisi.
import PDFDocument from 'pdfkit';
import { createRequire } from 'module';
import { retirerEmojis, estMajoritairementArabe, corrigerNombresArabes } from './utils.js';

const require = createRequire(import.meta.url);
const POLICES = {
    normale: require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf'),
    grasse: require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf'),
    italique: require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans-Oblique.ttf')
};

/**
 * Découpe le texte en blocs :
 * { type: 'titre', niveau, texte } | { type: 'puce', texte, retrait } | { type: 'case', coche, texte, retrait }
 * | { type: 'numero', numero, texte, retrait } | { type: 'citation', texte } | { type: 'separateur' }
 * | { type: 'paragraphe', texte } | { type: 'vide' }  (plusieurs lignes vides n'en font qu'une)
 */
export function analyserMarkdown(texte) {
    const blocs = [];
    const retraitDe = (espaces) => Math.min(3, Math.floor(espaces.replace(/\t/g, '  ').length / 2));
    for (const brute of String(texte || '').replace(/\r\n?/g, '\n').split('\n')) {
        const ligne = brute.replace(/\s+$/, '');
        let m;
        if (!ligne.trim()) {
            if (blocs.length && blocs[blocs.length - 1].type !== 'vide') blocs.push({ type: 'vide' });
        } else if ((m = ligne.match(/^\s*(#{1,6})\s+(.+)$/))) {
            blocs.push({ type: 'titre', niveau: m[1].length, texte: m[2].replace(/\s+#+$/, '') });
        } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(ligne)) {
            blocs.push({ type: 'separateur' });
        } else if ((m = ligne.match(/^(\s*)[-*+•]\s+\[([ xX])\]\s*(.*)$/))) {
            blocs.push({ type: 'case', coche: m[2] !== ' ', texte: m[3], retrait: retraitDe(m[1]) });
        } else if ((m = ligne.match(/^(\s*)[-*+•]\s+(.+)$/))) {
            blocs.push({ type: 'puce', texte: m[2], retrait: retraitDe(m[1]) });
        } else if ((m = ligne.match(/^(\s*)(\d{1,3})[.)]\s+(.+)$/))) {
            blocs.push({ type: 'numero', numero: Number(m[2]), texte: m[3], retrait: retraitDe(m[1]) });
        } else if ((m = ligne.match(/^\s*>\s?(.*)$/))) {
            blocs.push({ type: 'citation', texte: m[1] });
        } else {
            blocs.push({ type: 'paragraphe', texte: ligne.trim() });
        }
    }
    while (blocs.length && blocs[blocs.length - 1].type === 'vide') blocs.pop();
    return blocs;
}

/** Découpe une ligne en morceaux normaux et en **gras** ; retire les autres marques (`code`, *italique*). */
export function segmentsTexte(texte) {
    const propre = String(texte || '')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/(^|[^*\w])\*(?!\s)([^*\n]+?)(?<!\s)\*(?![*\w])/g, '$1$2')
        .replace(/(^|[^_\w])_(?!\s)([^_\n]+?)(?<!\s)_(?![_\w])/g, '$1$2');
    const segments = [];
    const motif = /\*\*(.+?)\*\*|__(.+?)__/g;
    let pos = 0, m;
    while ((m = motif.exec(propre))) {
        if (m.index > pos) segments.push({ texte: propre.slice(pos, m.index), gras: false });
        segments.push({ texte: m[1] ?? m[2], gras: true });
        pos = m.index + m[0].length;
    }
    if (pos < propre.length) segments.push({ texte: propre.slice(pos), gras: false });
    return segments.length ? segments : [{ texte: '', gras: false }];
}

/** Nom de fichier du PDF tiré du titre : « Réunion produit.pdf ». */
export function nomFichierPdf(titre) {
    const base = String(titre || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80);
    return `${base || 'document'}.pdf`;
}

// Couleurs et en-tête de chaque modèle
const MODELES = {
    classique: { accent: '#4f46e5', titres: '#312e81', texte: '#1e293b', discret: '#64748b', filet: '#e2e8f0', etiquette: 'Compte rendu' },
    executif: { accent: '#0284c7', titres: '#0f172a', texte: '#334155', discret: '#64748b', filet: '#e2e8f0', etiquette: 'Note de synthèse' },
    academique: { accent: '#4f46e5', titres: '#1e1b4b', texte: '#1f2937', discret: '#6b7280', filet: '#c7d2fe', etiquette: 'Notes de cours' }
};

export function genererPdf({ texte, titre, modele = 'classique', date = new Date() }) {
    return new Promise((resolve, reject) => {
        const style = MODELES[modele] || MODELES.classique;
        const doc = new PDFDocument({
            size: 'A4', bufferPages: true,
            margins: { top: 56, bottom: 64, left: 56, right: 56 },
            info: { Title: titre, Creator: 'Gemini Audio' }
        });
        const morceaux = [];
        doc.on('data', m => morceaux.push(m));
        doc.on('end', () => resolve(Buffer.concat(morceaux)));
        doc.on('error', reject);
        doc.registerFont('normale', POLICES.normale);
        doc.registerFont('grasse', POLICES.grasse);
        doc.registerFont('italique', POLICES.italique);

        const contenu = corrigerNombresArabes(retirerEmojis(texte).trim());
        const arabe = estMajoritairementArabe(contenu);
        const G = doc.page.margins.left;
        const largeur = doc.page.width - G - doc.page.margins.right;
        const basUtile = () => doc.page.height - doc.page.margins.bottom;
        const dateTexte = date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' });
        const titreAffiche = corrigerNombresArabes(retirerEmojis(titre).trim()) || 'Document';
        // Titre en arabe : même traitement que le corps (sens de lecture, aligné à droite)
        const rtlTitre = estMajoritairementArabe(titreAffiche) ? { features: ['rtla'], align: 'right' } : {};

        // ---- En-tête ----
        if (modele === 'executif') {
            doc.rect(0, 0, doc.page.width, 118).fill('#0f172a');
            doc.rect(0, 118, doc.page.width, 3).fill(style.accent);
            doc.font('grasse').fontSize(9).fillColor('#38bdf8').text(style.etiquette.toUpperCase(), G, 34, { characterSpacing: 1.5 });
            doc.font('grasse').fontSize(20).fillColor('#ffffff').text(titreAffiche, G, 50, { width: largeur, height: 52, ellipsis: true, ...rtlTitre });
            doc.font('normale').fontSize(9.5).fillColor('#94a3b8').text(dateTexte, G, 92);
            doc.y = 150;
        } else if (modele === 'academique') {
            doc.font('grasse').fontSize(9).fillColor(style.accent).text(style.etiquette.toUpperCase(), G, 56, { width: largeur, align: 'center', characterSpacing: 1.5 });
            doc.moveDown(0.5);
            doc.font('grasse').fontSize(21).fillColor(style.titres).text(titreAffiche, { width: largeur, ...rtlTitre, align: 'center' });
            doc.moveDown(0.3);
            doc.font('normale').fontSize(9.5).fillColor(style.discret).text(dateTexte, { width: largeur, align: 'center' });
            doc.moveDown(0.8);
            doc.lineWidth(2).strokeColor(style.accent).moveTo(G + largeur / 2 - 40, doc.y).lineTo(G + largeur / 2 + 40, doc.y).stroke();
            doc.moveDown(1.4);
        } else {
            doc.rect(G, 56, 4, 46).fill(style.accent);
            doc.font('grasse').fontSize(9).fillColor(style.accent).text(style.etiquette.toUpperCase(), G + 16, 58, { characterSpacing: 1.5 });
            doc.font('grasse').fontSize(20).fillColor(style.titres).text(titreAffiche, G + 16, 72, { width: largeur - 16, ...rtlTitre });
            doc.font('normale').fontSize(9.5).fillColor(style.discret).text(dateTexte, G + 16, doc.y + 2);
            doc.moveDown(1);
            doc.lineWidth(0.8).strokeColor(style.filet).moveTo(G, doc.y).lineTo(G + largeur, doc.y).stroke();
            doc.moveDown(1.2);
        }

        // ---- Corps ----
        const TAILLE = modele === 'executif' ? 10.5 : 11;
        const INTERLIGNE = modele === 'academique' ? 5 : 4;
        const alignement = arabe ? 'right' : 'left';
        const extra = arabe ? { features: ['rtla'] } : {};

        /** Écrit une ligne avec ses passages en gras, à partir de (x, y) sur `l` points de large. */
        const ecrire = (texteLigne, x, y, l, { couleur = style.texte, taille = TAILLE, police = 'normale', align = alignement, barre = false } = {}) => {
            const segments = segmentsTexte(texteLigne);
            // pdfkit gère mal la justification d'une ligne en plusieurs morceaux : on aligne alors à gauche.
            if (align === 'justify' && segments.length > 1) align = 'left';
            segments.forEach((s, i) => {
                const opts = { width: l, align, lineGap: INTERLIGNE, continued: i < segments.length - 1, strike: barre, ...extra };
                doc.font(s.gras ? 'grasse' : police).fontSize(taille).fillColor(couleur);
                if (i === 0) doc.text(s.texte, x, y, opts); else doc.text(s.texte, opts);
            });
            doc.x = G;
        };
        /** Passe à la page suivante s'il ne reste pas `hauteur` points. */
        const place = (hauteur) => { if (doc.y + hauteur > basUtile()) doc.addPage(); };

        let precedent = null;
        for (const bloc of analyserMarkdown(contenu)) {
            const enListe = ['puce', 'case', 'numero'].includes(bloc.type);
            if (bloc.type === 'vide') { doc.moveDown(0.45); precedent = bloc; continue; }
            if (enListe && precedent && !['puce', 'case', 'numero', 'vide', 'titre'].includes(precedent.type)) doc.moveDown(0.2);

            if (bloc.type === 'titre') {
                const taille = bloc.niveau === 1 ? 16 : bloc.niveau === 2 ? 13.5 : 11.5;
                if (precedent && precedent.type !== 'vide') doc.moveDown(0.5);
                place(taille + 50);   // jamais un titre seul en bas de page
                doc.moveDown(0.2);
                const y = doc.y;
                if (bloc.niveau <= 2) doc.rect(arabe ? G + largeur - 3 : G, y + 2, 3, taille).fill(style.accent);
                ecrire(bloc.texte, arabe ? G : G + (bloc.niveau <= 2 ? 11 : 0), y, largeur - (bloc.niveau <= 2 ? 11 : 0),
                    { couleur: bloc.niveau <= 2 ? style.titres : style.texte, taille, police: 'grasse' });
                doc.moveDown(0.35);
            } else if (enListe) {
                const decalage = 16 + bloc.retrait * 16;
                const xTexte = arabe ? G : G + decalage + 4;
                const lTexte = largeur - decalage - 4;
                place(TAILLE + 8);
                const y = doc.y;
                const xMarque = arabe ? G + largeur - decalage + 4 : G + decalage - 14;
                if (bloc.type === 'puce') {
                    doc.circle(xMarque + 4, y + TAILLE * 0.62, bloc.retrait ? 1.6 : 2.2).fill(style.accent);
                } else if (bloc.type === 'numero') {
                    doc.font('grasse').fontSize(TAILLE - 0.5).fillColor(style.accent)
                        .text(`${bloc.numero}.`, xMarque - 8, y + 0.5, { width: 20, align: 'right', lineBreak: false });
                } else {
                    const c = TAILLE - 1.5;
                    doc.lineWidth(1).roundedRect(xMarque, y + 2, c, c, 2);
                    if (bloc.coche) {
                        doc.fillAndStroke(style.accent, style.accent);
                        doc.lineWidth(1.4).strokeColor('#ffffff')
                            .moveTo(xMarque + 2.2, y + 2 + c * 0.55).lineTo(xMarque + c * 0.42, y + 2 + c - 2.6).lineTo(xMarque + c - 2, y + 4.4).stroke();
                    } else {
                        doc.strokeColor(style.discret).stroke();
                    }
                }
                const coche = bloc.type === 'case' && bloc.coche;
                ecrire(bloc.texte, xTexte, y, lTexte, { couleur: coche ? style.discret : style.texte, barre: coche });
                doc.moveDown(0.15);
            } else if (bloc.type === 'citation') {
                place(TAILLE + 10);
                const y = doc.y;
                ecrire(bloc.texte, G + 14, y, largeur - 14, { couleur: style.discret, police: 'italique' });
                doc.rect(arabe ? G + largeur - 2.5 : G, y, 2.5, doc.y - y - INTERLIGNE).fill(style.filet);
                doc.moveDown(0.2);
            } else if (bloc.type === 'separateur') {
                doc.moveDown(0.4);
                doc.lineWidth(0.8).strokeColor(style.filet).moveTo(G, doc.y).lineTo(G + largeur, doc.y).stroke();
                doc.moveDown(0.6);
            } else {
                if (precedent && ['puce', 'case', 'numero'].includes(precedent.type)) doc.moveDown(0.25);
                place(TAILLE + 6);
                ecrire(bloc.texte, G, doc.y, largeur, { align: arabe ? 'right' : 'justify' });
                doc.moveDown(0.2);
            }
            precedent = bloc;
        }

        // ---- Pied de page ----
        const pages = doc.bufferedPageRange();
        for (let i = 0; i < pages.count; i++) {
            doc.switchToPage(pages.start + i);
            const marge = doc.page.margins.bottom;
            doc.page.margins.bottom = 0;
            const y = doc.page.height - 40;
            doc.lineWidth(0.5).strokeColor(style.filet).moveTo(G, y - 8).lineTo(G + largeur, y - 8).stroke();
            doc.font('normale').fontSize(8).fillColor('#94a3b8');
            doc.text(titreAffiche, G, y, { width: largeur - 80, height: 10, ellipsis: true, lineBreak: false, ...rtlTitre, align: 'left' });
            doc.text(`${i + 1} / ${pages.count}`, G + largeur - 80, y, { width: 80, align: 'right', lineBreak: false });
            doc.page.margins.bottom = marge;
        }
        doc.end();
    });
}
