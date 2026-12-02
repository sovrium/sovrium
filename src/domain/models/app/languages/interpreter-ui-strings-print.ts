/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The interpreter strings of the print document an `openPrint` button opens:
 * its page set-up, the date of printing, the page counter, and what it says
 * when the view holds more rows than it prints or none at all; and what a
 * page's own `print` button says when the page is not drawn yet. Part of the
 * interpreter catalogue through the controls table; an author renames any key
 * under `sovrium.<key>`.
 */
export const PRINT_UI_STRINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'print.setup': { en: 'Page set-up', fr: 'Mise en page' },
  'print.setupHint': {
    en: "Choose a page set-up, then print. Your browser's print dialog shows the pages before anything is printed.",
    fr: 'Choisissez une mise en page, puis imprimez. La fenêtre d’impression de votre navigateur montre les pages avant toute impression.',
  },
  'print.paper': { en: 'Paper size', fr: 'Format du papier' },
  'print.paper.a4': { en: 'A4', fr: 'A4' },
  'print.paper.letter': { en: 'Letter', fr: 'Lettre US' },
  'print.paper.legal': { en: 'Legal', fr: 'Légal US' },
  'print.paper.a3': { en: 'A3', fr: 'A3' },
  'print.paper.a5': { en: 'A5', fr: 'A5' },
  'print.orientation': { en: 'Orientation', fr: 'Orientation' },
  'print.orientation.portrait': { en: 'Portrait', fr: 'Portrait' },
  'print.orientation.landscape': { en: 'Landscape', fr: 'Paysage' },
  'print.margins': { en: 'Margins', fr: 'Marges' },
  'print.margins.normal': { en: 'Normal', fr: 'Normales' },
  'print.margins.narrow': { en: 'Narrow', fr: 'Étroites' },
  'print.margins.wide': { en: 'Wide', fr: 'Larges' },
  'print.scale': { en: 'Text size', fr: 'Taille du texte' },
  'print.gridlines': { en: 'Gridlines', fr: 'Quadrillage' },
  'print.pageNumbers': { en: 'Page numbers', fr: 'Numéros de page' },
  'print.onePerPage': { en: 'One record per page', fr: 'Un enregistrement par page' },
  'print.apply': { en: 'Apply', fr: 'Appliquer' },
  'print.print': { en: 'Print', fr: 'Imprimer' },
  'print.printedOn': { en: 'Printed on {date}', fr: 'Imprimé le {date}' },
  'print.pageOf': { en: 'Page {page} of {pages}', fr: 'Page {page} sur {pages}' },
  'print.truncated': {
    en: 'The first {shown} of {matched} rows are printed. Narrow the view to print the rest.',
    fr: 'Les {shown} premières lignes sur {matched} sont imprimées. Restreignez la vue pour imprimer le reste.',
  },
  'print.empty': { en: 'No rows to print.', fr: 'Aucune ligne à imprimer.' },
  'print.cellCut': {
    en: '… (the rest is not printed)',
    fr: '… (la suite n’est pas imprimée)',
  },
  // A page's own print button, when a part of the page is still loading ten seconds after the press.
  'print.notReady': {
    en: 'Some parts of the page are still loading. Try again in a moment.',
    fr: 'Certaines parties de la page sont encore en cours de chargement. Réessayez dans un instant.',
  },
}
