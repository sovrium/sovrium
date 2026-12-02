/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The interpreter strings of a sheet's layout and of find and replace in the
 * `spreadsheet` grid: the Format menu and the merge warning, the header
 * menus' hide, group, resize and freeze items, the group gutter, the resize
 * dialog, the find bar, the find and replace dialog, and the sentences that
 * say a layout change or a replace was not saved. Spread into
 * {@link SPREADSHEET_UI_STRINGS}. A run of lines is written with an en dash
 * in English and with `à` in French; each key naming a run has a twin ending
 * in `Row` or `Column` for a single line.
 */
export const SPREADSHEET_LAYOUT_UI_STRINGS: Readonly<
  Record<string, Readonly<Record<string, string>>>
> = {
  'spreadsheet.format': { en: 'Format', fr: 'Format' },
  'spreadsheet.format.mergeAll': { en: 'Merge all', fr: 'Tout fusionner' },
  'spreadsheet.format.mergeHorizontally': {
    en: 'Merge horizontally',
    fr: 'Fusionner horizontalement',
  },
  'spreadsheet.format.mergeVertically': { en: 'Merge vertically', fr: 'Fusionner verticalement' },
  'spreadsheet.format.unmerge': { en: 'Unmerge', fr: 'Annuler la fusion' },
  'spreadsheet.format.mergeNote': {
    en: 'Select more than one cell to merge them.',
    fr: 'Sélectionnez plusieurs cellules pour les fusionner.',
  },
  'spreadsheet.header.hideRow': { en: 'Hide row {line}', fr: 'Masquer la ligne {line}' },
  'spreadsheet.header.hideRows': {
    en: 'Hide rows {first}–{last}',
    fr: 'Masquer les lignes {first} à {last}',
  },
  'spreadsheet.header.hideColumn': { en: 'Hide column {line}', fr: 'Masquer la colonne {line}' },
  'spreadsheet.header.hideColumns': {
    en: 'Hide columns {first}–{last}',
    fr: 'Masquer les colonnes {first} à {last}',
  },
  'spreadsheet.header.showRow': { en: 'Show row {line}', fr: 'Afficher la ligne {line}' },
  'spreadsheet.header.showRows': {
    en: 'Show rows {first}–{last}',
    fr: 'Afficher les lignes {first} à {last}',
  },
  'spreadsheet.header.showColumn': { en: 'Show column {line}', fr: 'Afficher la colonne {line}' },
  'spreadsheet.header.showColumns': {
    en: 'Show columns {first}–{last}',
    fr: 'Afficher les colonnes {first} à {last}',
  },
  'spreadsheet.header.groupRow': { en: 'Group row {line}', fr: 'Grouper la ligne {line}' },
  'spreadsheet.header.groupRows': {
    en: 'Group rows {first}–{last}',
    fr: 'Grouper les lignes {first} à {last}',
  },
  'spreadsheet.header.ungroupRow': { en: 'Ungroup row {line}', fr: 'Dissocier la ligne {line}' },
  'spreadsheet.header.ungroupRows': {
    en: 'Ungroup rows {first}–{last}',
    fr: 'Dissocier les lignes {first} à {last}',
  },
  'spreadsheet.header.groupColumn': { en: 'Group column {line}', fr: 'Grouper la colonne {line}' },
  'spreadsheet.header.groupColumns': {
    en: 'Group columns {first}–{last}',
    fr: 'Grouper les colonnes {first} à {last}',
  },
  'spreadsheet.header.ungroupColumn': {
    en: 'Ungroup column {line}',
    fr: 'Dissocier la colonne {line}',
  },
  'spreadsheet.header.ungroupColumns': {
    en: 'Ungroup columns {first}–{last}',
    fr: 'Dissocier les colonnes {first} à {last}',
  },
  'spreadsheet.header.resizeRow': {
    en: 'Resize row {line}…',
    fr: 'Redimensionner la ligne {line}…',
  },
  'spreadsheet.header.resizeRows': {
    en: 'Resize rows {first}–{last}…',
    fr: 'Redimensionner les lignes {first} à {last}…',
  },
  'spreadsheet.header.resizeColumn': {
    en: 'Resize column {line}…',
    fr: 'Redimensionner la colonne {line}…',
  },
  'spreadsheet.header.resizeColumns': {
    en: 'Resize columns {first}–{last}…',
    fr: 'Redimensionner les colonnes {first} à {last}…',
  },
  'spreadsheet.header.freezeRows': {
    en: 'Freeze up to row {line}',
    fr: 'Figer jusqu’à la ligne {line}',
  },
  'spreadsheet.header.unfreezeRows': { en: 'Unfreeze rows', fr: 'Libérer les lignes' },
  'spreadsheet.header.freezeColumns': {
    en: 'Freeze up to column {line}',
    fr: 'Figer jusqu’à la colonne {line}',
  },
  'spreadsheet.header.unfreezeColumns': { en: 'Unfreeze columns', fr: 'Libérer les colonnes' },
  'spreadsheet.group.collapseRow': { en: 'Collapse row {line}', fr: 'Réduire la ligne {line}' },
  'spreadsheet.group.collapseRows': {
    en: 'Collapse rows {first}–{last}',
    fr: 'Réduire les lignes {first} à {last}',
  },
  'spreadsheet.group.expandRow': { en: 'Expand row {line}', fr: 'Développer la ligne {line}' },
  'spreadsheet.group.expandRows': {
    en: 'Expand rows {first}–{last}',
    fr: 'Développer les lignes {first} à {last}',
  },
  'spreadsheet.group.collapseColumn': {
    en: 'Collapse column {line}',
    fr: 'Réduire la colonne {line}',
  },
  'spreadsheet.group.collapseColumns': {
    en: 'Collapse columns {first}–{last}',
    fr: 'Réduire les colonnes {first} à {last}',
  },
  'spreadsheet.group.expandColumn': {
    en: 'Expand column {line}',
    fr: 'Développer la colonne {line}',
  },
  'spreadsheet.group.expandColumns': {
    en: 'Expand columns {first}–{last}',
    fr: 'Développer les colonnes {first} à {last}',
  },
  'spreadsheet.find': { en: 'Find', fr: 'Rechercher' },
  'spreadsheet.replace.saved': {
    en: 'Saved. Occurrences replaced: {count}. Cells changed: {cells}.',
    fr: 'Enregistré. Occurrences remplacées : {count}. Cellules modifiées : {cells}.',
  },
  'spreadsheet.merge.title': { en: 'Merge cells', fr: 'Fusionner les cellules' },
  'spreadsheet.merge.warning': {
    en: 'Merging keeps only the top-left value. The other values of the range are cleared.',
    fr: 'La fusion ne garde que la valeur en haut à gauche. Les autres valeurs de la plage sont effacées.',
  },
  'spreadsheet.merge.submit': { en: 'Merge anyway', fr: 'Fusionner quand même' },
  'spreadsheet.resize.title': { en: 'Resize', fr: 'Redimensionner' },
  'spreadsheet.resize.height': { en: 'Row height in pixels', fr: 'Hauteur de ligne en pixels' },
  'spreadsheet.resize.width': { en: 'Column width in pixels', fr: 'Largeur de colonne en pixels' },
  'spreadsheet.resize.hint': {
    en: 'From 20 to {max} pixels. Leave it empty for the default size.',
    fr: 'De 20 à {max} pixels. Laissez vide pour la taille par défaut.',
  },
  'spreadsheet.resize.badSize': {
    en: 'Type a whole number from 20 to {max}.',
    fr: 'Saisissez un nombre entier de 20 à {max}.',
  },
  'spreadsheet.resize.submit': { en: 'Resize', fr: 'Redimensionner' },
  'spreadsheet.find.label': { en: 'Find in sheet', fr: 'Rechercher dans la feuille' },
  'spreadsheet.find.count': { en: '{current} of {total}', fr: '{current} sur {total}' },
  'spreadsheet.find.none': { en: 'No matches', fr: 'Aucun résultat' },
  'spreadsheet.find.hidden': {
    en: '· {count} in hidden rows or columns',
    fr: '· {count} dans des lignes ou colonnes masquées',
  },
  'spreadsheet.find.previous': { en: 'Previous match', fr: 'Résultat précédent' },
  'spreadsheet.find.next': { en: 'Next match', fr: 'Résultat suivant' },
  'spreadsheet.find.close': { en: 'Close find', fr: 'Fermer la recherche' },
  'spreadsheet.find.replace': { en: 'Replace…', fr: 'Remplacer…' },
  'spreadsheet.find.tooLong': {
    en: 'This pattern takes too long to search in this sheet. Try a simpler one.',
    fr: 'Ce motif prend trop de temps à chercher dans cette feuille. Essayez-en un plus simple.',
  },
  'spreadsheet.replace.title': { en: 'Find and replace', fr: 'Rechercher et remplacer' },
  'spreadsheet.replace.find': { en: 'Find', fr: 'Rechercher' },
  'spreadsheet.replace.with': { en: 'Replace with', fr: 'Remplacer par' },
  'spreadsheet.replace.search': { en: 'Search', fr: 'Rechercher dans' },
  'spreadsheet.replace.allSheets': { en: 'All sheets', fr: 'Toutes les feuilles' },
  'spreadsheet.replace.thisSheet': { en: 'This sheet', fr: 'Cette feuille' },
  'spreadsheet.replace.range': { en: 'Specific range', fr: 'Plage spécifique' },
  'spreadsheet.replace.matchCase': { en: 'Match case', fr: 'Respecter la casse' },
  'spreadsheet.replace.entireCell': {
    en: 'Match entire cell contents',
    fr: 'Correspondance avec tout le contenu de la cellule',
  },
  'spreadsheet.replace.regex': {
    en: 'Search using regular expressions',
    fr: 'Rechercher à l’aide d’expressions régulières',
  },
  'spreadsheet.replace.formulas': {
    en: 'Also search within formulas',
    fr: 'Rechercher aussi dans les formules',
  },
  'spreadsheet.replace.next': { en: 'Find', fr: 'Rechercher' },
  'spreadsheet.replace.one': { en: 'Replace', fr: 'Remplacer' },
  'spreadsheet.replace.all': { en: 'Replace all', fr: 'Tout remplacer' },
  'spreadsheet.replace.done': { en: 'Done', fr: 'Terminé' },
  'spreadsheet.replace.badPattern': {
    en: 'This pattern cannot be used. Back-references and look-around are not allowed, and a pattern may not match an empty text.',
    fr: 'Ce motif ne peut pas être utilisé. Les références arrière et les assertions avant ou arrière ne sont pas permises, et un motif ne peut pas correspondre à un texte vide.',
  },
  'spreadsheet.replace.nothing': { en: 'No matches found.', fr: 'Aucun résultat trouvé.' },
  'spreadsheet.refused.sheet-freeze-cuts-merge': {
    en: 'A freeze line cannot cut through merged cells. Unmerge them first, or freeze at another line.',
    fr: 'Une ligne figée ne peut pas traverser des cellules fusionnées. Annulez d’abord la fusion, ou figez à une autre ligne.',
  },
  'spreadsheet.refused.sheet-hide-all': {
    en: 'A sheet keeps at least one row and one column shown. Leave one of them shown.',
    fr: 'Une feuille garde au moins une ligne et une colonne affichées. Laissez-en une affichée.',
  },
  'spreadsheet.refused.sheet-group-overlap': {
    en: 'A group holds another whole, or none of it. Choose rows or columns inside the group, or around it.',
    fr: 'Un groupe contient un autre groupe en entier, ou pas du tout. Choisissez des lignes ou des colonnes dans le groupe, ou autour de lui.',
  },
  'spreadsheet.refused.sheet-group-depth': {
    en: 'Groups nest at most 8 levels. Ungroup an outer level first.',
    fr: 'Les groupes s’imbriquent sur 8 niveaux au plus. Dissociez d’abord un niveau extérieur.',
  },
  'spreadsheet.refused.sheet-range-holds-merge': {
    en: 'This range holds merged cells, so its rows cannot be removed or shuffled. Unmerge them first.',
    fr: 'Cette plage contient des cellules fusionnées : ses lignes ne peuvent être ni supprimées ni mélangées. Annulez d’abord la fusion.',
  },
  'spreadsheet.refused.sheet-max-merges': {
    en: 'A sheet holds at most 5000 merged ranges. Unmerge some of them first.',
    fr: 'Une feuille contient au plus 5000 plages fusionnées. Annulez d’abord quelques fusions.',
  },
  'spreadsheet.refused.sheet-max-spans': {
    en: 'This sheet has too many separate hidden, grouped or resized runs of rows or columns. Show, ungroup or reset some of them first.',
    fr: 'Cette feuille a trop de séries distinctes de lignes ou de colonnes masquées, groupées ou redimensionnées. Affichez, dissociez ou réinitialisez-en d’abord quelques-unes.',
  },
  'spreadsheet.refused.sheet-find-pattern': {
    en: 'This pattern cannot be used. Back-references and look-around are not allowed, and a pattern may not match an empty text.',
    fr: 'Ce motif ne peut pas être utilisé. Les références arrière et les assertions avant ou arrière ne sont pas permises, et un motif ne peut pas correspondre à un texte vide.',
  },
}
