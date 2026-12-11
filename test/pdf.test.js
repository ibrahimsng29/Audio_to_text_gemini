import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyserMarkdown, segmentsTexte, nomFichierPdf, genererPdf } from '../lib/pdf.js';

test('analyserMarkdown reconnaît titres, puces, cases, numéros et paragraphes', () => {
    const blocs = analyserMarkdown('## Décisions\n- Lancer\n  - Sous-point\n- [ ] À faire\n- [x] Fait\n1. Premier\n\n\nTexte libre\n> Citation\n---');
    assert.deepEqual(blocs, [
        { type: 'titre', niveau: 2, texte: 'Décisions' },
        { type: 'puce', texte: 'Lancer', retrait: 0 },
        { type: 'puce', texte: 'Sous-point', retrait: 1 },
        { type: 'case', coche: false, texte: 'À faire', retrait: 0 },
        { type: 'case', coche: true, texte: 'Fait', retrait: 0 },
        { type: 'numero', numero: 1, texte: 'Premier', retrait: 0 },
        { type: 'vide' },
        { type: 'paragraphe', texte: 'Texte libre' },
        { type: 'citation', texte: 'Citation' },
        { type: 'separateur' }
    ]);
});

test('analyserMarkdown ignore les lignes vides au début et à la fin', () => {
    assert.deepEqual(analyserMarkdown('\n\nBonjour\n\n'), [{ type: 'paragraphe', texte: 'Bonjour' }]);
});

test("analyserMarkdown ne prend pas un « 5 * 3 » ou « 2026 » pour une liste", () => {
    assert.deepEqual(analyserMarkdown('5 * 3 = 15\n2026 sera une bonne année'), [
        { type: 'paragraphe', texte: '5 * 3 = 15' },
        { type: 'paragraphe', texte: '2026 sera une bonne année' }
    ]);
});

test('segmentsTexte sépare le gras et retire les autres marques', () => {
    assert.deepEqual(segmentsTexte('Le **budget** est `validé` et *urgent*'), [
        { texte: 'Le ', gras: false },
        { texte: 'budget', gras: true },
        { texte: ' est validé et urgent', gras: false }
    ]);
    assert.deepEqual(segmentsTexte('5 * 3 * 2'), [{ texte: '5 * 3 * 2', gras: false }]);
});

test('nomFichierPdf garde les accents et retire les caractères interdits', () => {
    assert.equal(nomFichierPdf('Réunion : bilan / T1'), 'Réunion - bilan - T1.pdf');
    assert.equal(nomFichierPdf('   '), 'document.pdf');
});

test('genererPdf produit un PDF pour chaque modèle, y compris en arabe et sur plusieurs pages', async () => {
    const long = Array.from({ length: 120 }, (_, i) => `- Point **${i + 1}** de la liste`).join('\n');
    for (const modele of ['classique', 'executif', 'academique', 'inconnu']) {
        const pdf = await genererPdf({ texte: `## Titre\n${long}`, titre: 'Essai', modele });
        assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    }
    const arabe = await genererPdf({ texte: '## العنوان\n- النقطة الأولى 10\nنص عربي', titre: 'عربي', modele: 'classique' });
    assert.equal(arabe.subarray(0, 5).toString(), '%PDF-');
});
