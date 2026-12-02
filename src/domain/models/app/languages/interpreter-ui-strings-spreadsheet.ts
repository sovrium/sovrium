/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SPREADSHEET_LAYOUT_UI_STRINGS } from './interpreter-ui-strings-spreadsheet-layout'

/**
 * The interpreter strings of the `spreadsheet` grid: its sheet tabs, its Name
 * box and Formula bar, a cell's editor, the row and column header menus, and
 * the sentences that say a change was not saved. Part of
 * {@link INTERPRETER_UI_STRINGS}, which spreads this table in. English is the
 * island's own literal, French is built in, and an author renames any key
 * under `sovrium.<key>`.
 */
export const SPREADSHEET_UI_STRINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  /** The sheet tabs' list, the button adding a sheet, and the textbox renaming one. */
  'spreadsheet.sheets': { en: 'Sheets', fr: 'Feuilles' },
  'spreadsheet.addSheet': { en: 'Add sheet', fr: 'Ajouter une feuille' },
  'spreadsheet.sheetName': { en: 'Sheet name', fr: 'Nom de la feuille' },
  /** Above the grid: the selected place's address, and the selected cell's content. */
  'spreadsheet.nameBox': { en: 'Name box', fr: 'Zone de nom' },
  'spreadsheet.formulaBar': { en: 'Formula bar', fr: 'Barre de formule' },
  /** A cell's editor; `{address}` is the cell's A1 address. */
  'spreadsheet.cell': { en: 'Cell {address}', fr: 'Cellule {address}' },
  /** A row header's menu, named after its row. */
  'spreadsheet.rowMenu': { en: 'Row {row}', fr: 'Ligne {row}' },
  'spreadsheet.insertRowAbove': { en: 'Insert 1 row above', fr: 'Insérer 1 ligne au-dessus' },
  'spreadsheet.insertRowBelow': { en: 'Insert 1 row below', fr: 'Insérer 1 ligne en dessous' },
  'spreadsheet.deleteRow': { en: 'Delete row', fr: 'Supprimer la ligne' },
  /** A column header's menu, named after its column's letters. */
  'spreadsheet.columnMenu': { en: 'Column {column}', fr: 'Colonne {column}' },
  'spreadsheet.insertColumnLeft': {
    en: 'Insert 1 column left',
    fr: 'Insérer 1 colonne à gauche',
  },
  'spreadsheet.insertColumnRight': {
    en: 'Insert 1 column right',
    fr: 'Insérer 1 colonne à droite',
  },
  'spreadsheet.deleteColumn': { en: 'Delete column', fr: 'Supprimer la colonne' },
  /** The status line beside the tabs: a change being saved, then saved. */
  'spreadsheet.saving': { en: 'Saving…', fr: 'Enregistrement…' },
  'spreadsheet.saved': { en: 'Saved.', fr: 'Enregistré.' },
  /** A change refused, before it was sent or by the server; `{reason}` says why, and what to do. */
  'spreadsheet.notSaved': {
    en: 'This change was not saved. {reason}',
    fr: 'Cette modification n’a pas été enregistrée. {reason}',
  },
  'spreadsheet.saveFailed': {
    en: 'This change could not be saved. Try it again, or reload the page.',
    fr: 'Cette modification n’a pas pu être enregistrée. Réessayez, ou rechargez la page.',
  },
  'spreadsheet.refused.sheet-max-operations': {
    en: 'It holds too many steps for one change. Make it in smaller parts.',
    fr: 'Elle compte trop d’étapes pour une seule modification. Faites-la en plusieurs fois.',
  },
  'spreadsheet.refused.sheet-max-work': {
    en: 'It moves or clears too many cells at once. Work on a smaller range.',
    fr: 'Elle déplace ou efface trop de cellules à la fois. Travaillez sur une plage plus petite.',
  },
  'spreadsheet.refused.sheet-max-cells': {
    en: 'The sheet would hold more cells than this field allows. Clear the cells you no longer need first.',
    fr: 'La feuille contiendrait plus de cellules que ce champ n’en permet. Effacez d’abord les cellules dont vous n’avez plus besoin.',
  },
  'spreadsheet.refused.sheet-max-bytes': {
    en: 'The sheet would be larger than this field allows. Clear the cells you no longer need first.',
    fr: 'La feuille serait plus lourde que ce champ ne le permet. Effacez d’abord les cellules dont vous n’avez plus besoin.',
  },
  'spreadsheet.refused.sheet-max-sheets': {
    en: 'A document holds at most 200 sheets. Use one of the sheets you already have.',
    fr: 'Un document contient au plus 200 feuilles. Utilisez l’une des feuilles existantes.',
  },
  'spreadsheet.refused.sheet-off-grid': {
    en: 'It would push a filled cell past the last row or column. Clear the last row or column first.',
    fr: 'Elle pousserait une cellule remplie au-delà de la dernière ligne ou colonne. Videz d’abord la dernière ligne ou colonne.',
  },
  'spreadsheet.refused.sheet-outside': {
    en: "It reaches past the sheet's last row or column. Choose a cell inside the sheet.",
    fr: 'Elle dépasse la dernière ligne ou colonne de la feuille. Choisissez une cellule dans la feuille.',
  },
  'spreadsheet.refused.sheet-keeps-one-line': {
    en: 'A sheet keeps at least one row and one column. Clear this one instead.',
    fr: 'Une feuille garde au moins une ligne et une colonne. Videz plutôt celle-ci.',
  },
  'spreadsheet.refused.sheet-keeps-one-sheet': {
    en: 'A document keeps at least one sheet. Add another sheet before you delete this one.',
    fr: 'Un document garde au moins une feuille. Ajoutez-en une autre avant de supprimer celle-ci.',
  },
  'spreadsheet.refused.sheet-name-taken': {
    en: 'Another sheet already has this name. Choose another name.',
    fr: 'Une autre feuille porte déjà ce nom. Choisissez-en un autre.',
  },
  'spreadsheet.refused.sheet-not-found': {
    en: 'This sheet no longer exists. Reload the page to see the sheets as they are now.',
    fr: 'Cette feuille n’existe plus. Rechargez la page pour voir les feuilles telles qu’elles sont.',
  },
  'spreadsheet.refused.sheet-name-characters': {
    en: 'A sheet name may not hold control, direction or invisible characters. Type the name again without them.',
    fr: 'Un nom de feuille ne peut contenir aucun caractère de contrôle, de direction ou invisible. Saisissez le nom à nouveau sans eux.',
  },
  'spreadsheet.refused.sheet-name-spaces': {
    en: 'A sheet name may not begin or end with a space. Remove the space.',
    fr: 'Un nom de feuille ne peut ni commencer ni finir par une espace. Retirez l’espace.',
  },
  'spreadsheet.refused.sheet-formula-references': {
    en: 'While this document holds a formula, rows, columns and cells cannot be inserted, deleted or moved, and sheets cannot be renamed or deleted. Clear every formula to lift this.',
    fr: 'Tant que ce document contient une formule, vous ne pouvez ni insérer, ni supprimer, ni déplacer de lignes, de colonnes ou de cellules, ni renommer ou supprimer de feuilles. Effacez toutes les formules pour lever cette limite.',
  },
  /** A change refused by a formula ceiling: the constraint, then the way out. */
  'spreadsheet.refused.sheet-formula-length': {
    en: 'A formula holds at most 8192 characters. Shorten it, or split it across several cells.',
    fr: 'Une formule contient au plus 8192 caractères. Raccourcissez-la, ou répartissez-la sur plusieurs cellules.',
  },
  'spreadsheet.refused.sheet-formula-depth': {
    en: 'A formula nests at most 64 levels of functions and operators. Split it across several cells.',
    fr: 'Une formule imbrique au plus 64 niveaux de fonctions et d’opérateurs. Répartissez-la sur plusieurs cellules.',
  },
  'spreadsheet.refused.sheet-formula-range': {
    en: 'A range in a formula covers at most 100000 cells. Use a smaller range.',
    fr: 'Une plage dans une formule couvre au plus 100000 cellules. Utilisez une plage plus petite.',
  },
  'spreadsheet.refused.sheet-max-steps': {
    en: 'It needs too much computing to update the formulas it affects. Change fewer cells at once, or simplify the formulas that read them.',
    fr: 'Elle demande trop de calculs pour mettre à jour les formules concernées. Modifiez moins de cellules à la fois, ou simplifiez les formules qui les lisent.',
  },
  /** Why a formula cell shows an error value, read out with the cell (`e` is the stored code). */
  'spreadsheet.error.div0': {
    en: 'This formula divides by zero.',
    fr: 'Cette formule divise par zéro.',
  },
  'spreadsheet.error.value': {
    en: 'This formula reads a value of the wrong type, such as text where a number is needed.',
    fr: 'Cette formule lit une valeur du mauvais type, par exemple du texte là où il faut un nombre.',
  },
  'spreadsheet.error.num': {
    en: 'This formula gives a number too large to compute.',
    fr: 'Cette formule donne un nombre trop grand pour être calculé.',
  },
  'spreadsheet.error.na': {
    en: 'This formula has no value: it calls ERROR(), or a function with the wrong number of arguments.',
    fr: 'Cette formule n’a pas de valeur : elle appelle ERROR(), ou une fonction avec un mauvais nombre d’arguments.',
  },
  'spreadsheet.error.ref': {
    en: 'This formula reads a cell outside its sheet, or a sheet that does not exist.',
    fr: 'Cette formule lit une cellule hors de sa feuille, ou une feuille qui n’existe pas.',
  },
  'spreadsheet.error.cycle': {
    en: 'This formula reads its own result, through itself or through other cells.',
    fr: 'Cette formule lit son propre résultat, directement ou par d’autres cellules.',
  },
  'spreadsheet.error.name': {
    en: 'This formula calls a function or a name that a sheet does not know.',
    fr: 'Cette formule appelle une fonction ou un nom qu’une feuille ne connaît pas.',
  },
  'spreadsheet.error.parse': {
    en: 'This formula cannot be read. Check its parentheses, quotes and operators.',
    fr: 'Cette formule est illisible. Vérifiez ses parenthèses, ses guillemets et ses opérateurs.',
  },
  'spreadsheet.formulaLock': {
    en: 'Rows and columns cannot be inserted or deleted while this document holds a formula.',
    fr: 'Vous ne pouvez ni insérer ni supprimer de lignes ou de colonnes tant que ce document contient une formule.',
  },
  'spreadsheet.readOnly': {
    en: 'You can view this sheet but not change it.',
    fr: 'Vous pouvez consulter cette feuille, mais pas la modifier.',
  },
  'spreadsheet.refused.sheet-split-one-column': {
    en: 'Text is split one column at a time. Choose a range of a single column.',
    fr: 'Le texte se scinde une colonne à la fois. Choisissez une plage d’une seule colonne.',
  },
  'spreadsheet.refused.sheet-split-columns': {
    en: 'A cell changed and now splits into more pieces than expected. Try the split again.',
    fr: 'Une cellule a changé et se scinde maintenant en plus de morceaux que prévu. Relancez la scission.',
  },
  'spreadsheet.refused.sheet-range-holds-formula': {
    en: 'This range holds a formula, so its rows cannot be removed or shuffled. Choose a range without formulas.',
    fr: 'Cette plage contient une formule\u00A0: ses lignes ne peuvent être ni supprimées ni mélangées. Choisissez une plage sans formule.',
  },
  /** The Data menu at the end of the Formula bar row, and its spelling switch. */
  'spreadsheet.refused.sheet-split-over-formula': {
    en: 'This change would replace a formula to the right of the text. Clear that formula first, or split into fewer columns.',
    fr: 'Cette modification remplacerait une formule à droite du texte. Effacez d’abord cette formule, ou scindez en moins de colonnes.',
  },
  'spreadsheet.data': { en: 'Data', fr: 'Données' },
  'spreadsheet.data.split': { en: 'Split text to columns…', fr: 'Scinder le texte en colonnes…' },
  'spreadsheet.data.dedupe': { en: 'Remove duplicates…', fr: 'Supprimer les doublons…' },
  'spreadsheet.data.trim': { en: 'Trim whitespace…', fr: 'Supprimer les espaces superflus…' },
  'spreadsheet.data.randomize': { en: 'Randomize range…', fr: 'Mélanger la plage…' },
  'spreadsheet.data.goal': { en: 'Goal seek…', fr: 'Valeur cible…' },
  'spreadsheet.data.spelling': { en: 'Spelling suggestions', fr: 'Suggestions orthographiques' },
  /** The clean-up dialogs: the Range box every one holds, and its Cancel button. */
  'spreadsheet.tool.range': { en: 'Range', fr: 'Plage' },
  'spreadsheet.tool.badRange': {
    en: 'Type a range such as A1:C20.',
    fr: 'Saisissez une plage comme A1:C20.',
  },
  'spreadsheet.tool.cancel': { en: 'Cancel', fr: 'Annuler' },
  /** Split text to columns. */
  'spreadsheet.split.title': { en: 'Split text to columns', fr: 'Scinder le texte en colonnes' },
  'spreadsheet.split.separator': { en: 'Separator', fr: 'Séparateur' },
  'spreadsheet.split.detect': { en: 'Detect automatically', fr: 'Détecter automatiquement' },
  'spreadsheet.split.comma': { en: 'Comma', fr: 'Virgule' },
  'spreadsheet.split.semicolon': { en: 'Semicolon', fr: 'Point-virgule' },
  'spreadsheet.split.period': { en: 'Period', fr: 'Point' },
  'spreadsheet.split.space': { en: 'Space', fr: 'Espace' },
  'spreadsheet.split.custom': { en: 'Custom', fr: 'Personnalisé' },
  'spreadsheet.split.customSeparator': { en: 'Custom separator', fr: 'Séparateur personnalisé' },
  'spreadsheet.split.hint': {
    en: 'Cells to the right are replaced by the pieces.',
    fr: 'Les cellules à droite sont remplacées par les morceaux.',
  },
  'spreadsheet.split.asText': {
    en: 'Keep every piece as text',
    fr: 'Conserver chaque morceau comme texte',
  },
  'spreadsheet.split.replaces': {
    en: '{count} cells to the right already hold something and will be replaced.',
    fr: '{count} cellules à droite contiennent déjà quelque chose et seront remplacées.',
  },
  'spreadsheet.split.submit': { en: 'Split', fr: 'Scinder' },
  /** Remove duplicates; `{column}` is a column's letters, and the status line counts the rows after. */
  'spreadsheet.dedupe.title': { en: 'Remove duplicates', fr: 'Supprimer les doublons' },
  'spreadsheet.dedupe.submit': { en: 'Remove duplicates', fr: 'Supprimer les doublons' },
  'spreadsheet.dedupe.header': {
    en: 'The range has a header row',
    fr: 'La plage a une ligne d’en-tête',
  },
  'spreadsheet.dedupe.columns': { en: 'Columns to compare', fr: 'Colonnes à comparer' },
  'spreadsheet.dedupe.column': { en: 'Column {column}', fr: 'Colonne {column}' },
  'spreadsheet.dedupe.everyColumn': {
    en: 'Every column of the range is compared.',
    fr: 'Toutes les colonnes de la plage sont comparées.',
  },
  'spreadsheet.dedupe.done': {
    en: 'Saved. Duplicate rows removed: {removed}. Rows left: {remaining}.',
    fr: 'Enregistré. Lignes en double supprimées\u00A0: {removed}. Lignes restantes\u00A0: {remaining}.',
  },
  /** Trim whitespace, and the status line's count after. */
  'spreadsheet.trim.title': { en: 'Trim whitespace', fr: 'Supprimer les espaces superflus' },
  'spreadsheet.trim.hint': {
    en: 'Spaces at both ends of each text are removed, and repeated spaces inside it become one.',
    fr: 'Les espaces au début et à la fin de chaque texte sont retirées, et les espaces répétées à l’intérieur n’en font plus qu’une.',
  },
  'spreadsheet.trim.submit': { en: 'Trim', fr: 'Nettoyer' },
  'spreadsheet.trim.done': {
    en: 'Saved. Cells trimmed: {count}.',
    fr: 'Enregistré. Cellules nettoyées\u00A0: {count}.',
  },
  /** Randomize range. */
  'spreadsheet.randomize.title': { en: 'Randomize range', fr: 'Mélanger la plage' },
  'spreadsheet.randomize.hint': {
    en: 'The rows of the range are put in a random order; each row keeps its cells together.',
    fr: 'Les lignes de la plage sont mises dans un ordre aléatoire ; chaque ligne garde ses cellules ensemble.',
  },
  'spreadsheet.randomize.submit': { en: 'Randomize', fr: 'Mélanger' },
  /** Goal seek: its three boxes, the line once it is saved, and its three refusals said inside it. */
  'spreadsheet.goal.title': { en: 'Goal seek', fr: 'Valeur cible' },
  'spreadsheet.goal.set': { en: 'Set cell', fr: 'Cellule à définir' },
  'spreadsheet.goal.to': { en: 'To value', fr: 'Valeur à atteindre' },
  'spreadsheet.goal.changing': { en: 'By changing cell', fr: 'Cellule à modifier' },
  'spreadsheet.goal.submit': { en: 'Solve', fr: 'Résoudre' },
  'spreadsheet.goal.badCell': {
    en: 'Type a cell such as B2.',
    fr: 'Saisissez une cellule comme B2.',
  },
  'spreadsheet.goal.badValue': {
    en: 'Type a number such as 1200.',
    fr: 'Saisissez un nombre comme 1200.',
  },
  'spreadsheet.goal.done': {
    en: 'Saved. {cell} is now {value}.',
    fr: 'Enregistré. {cell} vaut maintenant {value}.',
  },
  'spreadsheet.goal.conflict': {
    en: 'Someone else changed {cell} in the meantime. Solve again to start from its new value.',
    fr: 'Quelqu’un d’autre a modifié {cell} entre-temps. Résolvez à nouveau pour partir de sa nouvelle valeur.',
  },
  'spreadsheet.refused.sheet-goal-not-found': {
    en: 'No value of the changing cell gives the formula that result. Try another starting value, or check that the formula reads that cell.',
    fr: 'Aucune valeur de la cellule à modifier ne donne ce résultat à la formule. Essayez une autre valeur de départ, ou vérifiez que la formule lit bien cette cellule.',
  },
  'spreadsheet.refused.sheet-goal-set': {
    en: 'Choose a cell that holds a formula.',
    fr: 'Choisissez une cellule qui contient une formule.',
  },
  'spreadsheet.refused.sheet-goal-changing': {
    en: 'Choose a cell that holds a number, or an empty one.',
    fr: 'Choisissez une cellule qui contient un nombre, ou une cellule vide.',
  },
  /** Drawn by the server only, never handed to the island: the sheet unavailable or unreadable, and the server's table cut short. */
  'spreadsheet.unavailable': {
    en: 'This sheet is not available to you.',
    fr: 'Cette feuille ne vous est pas accessible.',
  },
  'spreadsheet.unavailableHint': {
    en: "If you need it, ask the app's administrator for access.",
    fr: 'Si vous en avez besoin, demandez l’accès à l’administrateur de l’application.',
  },
  'spreadsheet.unreadable': {
    en: 'This sheet could not be opened.',
    fr: 'Cette feuille n’a pas pu être ouverte.',
  },
  'spreadsheet.unreadableHint': {
    en: "Ask the app's administrator to check it.",
    fr: 'Demandez à l’administrateur de l’application de la vérifier.',
  },
  'spreadsheet.partial': {
    en: 'Only the first 30 rows and 26 columns are shown.',
    fr: 'Seules les 30 premières lignes et les 26 premières colonnes sont affichées.',
  },
  ...SPREADSHEET_LAYOUT_UI_STRINGS,
}
