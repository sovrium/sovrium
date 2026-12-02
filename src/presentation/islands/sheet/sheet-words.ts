/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The words the sheet island draws, in English, keyed as the interpreter
 * catalogue keys them (`spreadsheet.*`). The server hands the island only the
 * words that differ in the page language (`uiStrings`), so an English page's
 * props carry none. The clean-up dialogs keep their own words in their lazy
 * chunk (`sheet-clean-up-dialog.tsx`), so the island's mount pays only for the
 * Data menu's.
 */

const ENGLISH = {
  'spreadsheet.sheets': 'Sheets',
  'spreadsheet.addSheet': 'Add sheet',
  'spreadsheet.sheetName': 'Sheet name',
  'spreadsheet.nameBox': 'Name box',
  'spreadsheet.formulaBar': 'Formula bar',
  'spreadsheet.cell': 'Cell {address}',
  'spreadsheet.insertRowAbove': 'Insert 1 row above',
  'spreadsheet.insertRowBelow': 'Insert 1 row below',
  'spreadsheet.deleteRow': 'Delete row',
  'spreadsheet.insertColumnLeft': 'Insert 1 column left',
  'spreadsheet.insertColumnRight': 'Insert 1 column right',
  'spreadsheet.deleteColumn': 'Delete column',
  'spreadsheet.rowMenu': 'Row {row}',
  'spreadsheet.columnMenu': 'Column {column}',
  'spreadsheet.saving': 'Saving…',
  'spreadsheet.saved': 'Saved.',
  'spreadsheet.notSaved': 'This change was not saved. {reason}',
  'spreadsheet.saveFailed': 'This change could not be saved. Try it again, or reload the page.',
  'spreadsheet.refused.sheet-max-operations':
    'It holds too many steps for one change. Make it in smaller parts.',
  'spreadsheet.refused.sheet-max-work':
    'It moves or clears too many cells at once. Work on a smaller range.',
  'spreadsheet.refused.sheet-max-cells':
    'The sheet would hold more cells than this field allows. Clear the cells you no longer need first.',
  'spreadsheet.refused.sheet-max-bytes':
    'The sheet would be larger than this field allows. Clear the cells you no longer need first.',
  'spreadsheet.refused.sheet-max-sheets':
    'A document holds at most 200 sheets. Use one of the sheets you already have.',
  'spreadsheet.refused.sheet-off-grid':
    'It would push a filled cell past the last row or column. Clear the last row or column first.',
  'spreadsheet.refused.sheet-outside':
    "It reaches past the sheet's last row or column. Choose a cell inside the sheet.",
  'spreadsheet.refused.sheet-keeps-one-line':
    'A sheet keeps at least one row and one column. Clear this one instead.',
  'spreadsheet.refused.sheet-keeps-one-sheet':
    'A document keeps at least one sheet. Add another sheet before you delete this one.',
  'spreadsheet.refused.sheet-name-taken':
    'Another sheet already has this name. Choose another name.',
  'spreadsheet.refused.sheet-not-found':
    'This sheet no longer exists. Reload the page to see the sheets as they are now.',
  'spreadsheet.refused.sheet-name-characters':
    'A sheet name may not hold control, direction or invisible characters. Type the name again without them.',
  'spreadsheet.refused.sheet-name-spaces':
    'A sheet name may not begin or end with a space. Remove the space.',
  'spreadsheet.refused.sheet-formula-references':
    'While this document holds a formula, rows, columns and cells cannot be inserted, deleted or moved, and sheets cannot be renamed or deleted. Clear every formula to lift this.',
  'spreadsheet.refused.sheet-formula-length':
    'A formula holds at most 8192 characters. Shorten it, or split it across several cells.',
  'spreadsheet.refused.sheet-formula-depth':
    'A formula nests at most 64 levels of functions and operators. Split it across several cells.',
  'spreadsheet.refused.sheet-formula-range':
    'A range in a formula covers at most 100000 cells. Use a smaller range.',
  'spreadsheet.refused.sheet-max-steps':
    'It needs too much computing to update the formulas it affects. Change fewer cells at once, or simplify the formulas that read them.',
  'spreadsheet.refused.sheet-split-one-column':
    'Text is split one column at a time. Choose a range of a single column.',
  'spreadsheet.refused.sheet-split-columns':
    'A cell changed and now splits into more pieces than expected. Try the split again.',
  'spreadsheet.refused.sheet-range-holds-formula':
    'This range holds a formula, so its rows cannot be removed or shuffled. Choose a range without formulas.',
  'spreadsheet.refused.sheet-split-over-formula':
    'This change would replace a formula to the right of the text. Clear that formula first, or split into fewer columns.',
  'spreadsheet.refused.sheet-freeze-cuts-merge':
    'A freeze line cannot cut through merged cells. Unmerge them first, or freeze at another line.',
  'spreadsheet.refused.sheet-hide-all':
    'A sheet keeps at least one row and one column shown. Leave one of them shown.',
  'spreadsheet.refused.sheet-group-overlap':
    'A group holds another whole, or none of it. Choose rows or columns inside the group, or around it.',
  'spreadsheet.refused.sheet-group-depth':
    'Groups nest at most 8 levels. Ungroup an outer level first.',
  'spreadsheet.refused.sheet-range-holds-merge':
    'This range holds merged cells, so its rows cannot be removed or shuffled. Unmerge them first.',
  'spreadsheet.refused.sheet-max-merges':
    'A sheet holds at most 5000 merged ranges. Unmerge some of them first.',
  'spreadsheet.refused.sheet-max-spans':
    'This sheet has too many separate hidden, grouped or resized runs of rows or columns. Show, ungroup or reset some of them first.',
  'spreadsheet.refused.sheet-find-pattern':
    'This pattern cannot be used. Back-references and look-around are not allowed, and a pattern may not match an empty text.',
  'spreadsheet.format': 'Format',
  'spreadsheet.format.mergeAll': 'Merge all',
  'spreadsheet.format.mergeHorizontally': 'Merge horizontally',
  'spreadsheet.format.mergeVertically': 'Merge vertically',
  'spreadsheet.format.unmerge': 'Unmerge',
  'spreadsheet.format.mergeNote': 'Select more than one cell to merge them.',
  'spreadsheet.header.hideRow': 'Hide row {line}',
  'spreadsheet.header.hideRows': 'Hide rows {first}–{last}',
  'spreadsheet.header.hideColumn': 'Hide column {line}',
  'spreadsheet.header.hideColumns': 'Hide columns {first}–{last}',
  'spreadsheet.header.showRow': 'Show row {line}',
  'spreadsheet.header.showRows': 'Show rows {first}–{last}',
  'spreadsheet.header.showColumn': 'Show column {line}',
  'spreadsheet.header.showColumns': 'Show columns {first}–{last}',
  'spreadsheet.header.groupRow': 'Group row {line}',
  'spreadsheet.header.groupRows': 'Group rows {first}–{last}',
  'spreadsheet.header.ungroupRow': 'Ungroup row {line}',
  'spreadsheet.header.ungroupRows': 'Ungroup rows {first}–{last}',
  'spreadsheet.header.groupColumn': 'Group column {line}',
  'spreadsheet.header.groupColumns': 'Group columns {first}–{last}',
  'spreadsheet.header.ungroupColumn': 'Ungroup column {line}',
  'spreadsheet.header.ungroupColumns': 'Ungroup columns {first}–{last}',
  'spreadsheet.header.resizeRow': 'Resize row {line}…',
  'spreadsheet.header.resizeRows': 'Resize rows {first}–{last}…',
  'spreadsheet.header.resizeColumn': 'Resize column {line}…',
  'spreadsheet.header.resizeColumns': 'Resize columns {first}–{last}…',
  'spreadsheet.header.freezeRows': 'Freeze up to row {line}',
  'spreadsheet.header.unfreezeRows': 'Unfreeze rows',
  'spreadsheet.header.freezeColumns': 'Freeze up to column {line}',
  'spreadsheet.header.unfreezeColumns': 'Unfreeze columns',
  'spreadsheet.group.collapseRow': 'Collapse row {line}',
  'spreadsheet.group.collapseRows': 'Collapse rows {first}–{last}',
  'spreadsheet.group.expandRow': 'Expand row {line}',
  'spreadsheet.group.expandRows': 'Expand rows {first}–{last}',
  'spreadsheet.group.collapseColumn': 'Collapse column {line}',
  'spreadsheet.group.collapseColumns': 'Collapse columns {first}–{last}',
  'spreadsheet.group.expandColumn': 'Expand column {line}',
  'spreadsheet.group.expandColumns': 'Expand columns {first}–{last}',
  'spreadsheet.find': 'Find',
  'spreadsheet.replace.saved': 'Saved. Occurrences replaced: {count}. Cells changed: {cells}.',
  'spreadsheet.data': 'Data',
  'spreadsheet.data.split': 'Split text to columns…',
  'spreadsheet.data.dedupe': 'Remove duplicates…',
  'spreadsheet.data.trim': 'Trim whitespace…',
  'spreadsheet.data.randomize': 'Randomize range…',
  'spreadsheet.data.goal': 'Goal seek…',
  'spreadsheet.data.spelling': 'Spelling suggestions',
  'spreadsheet.dedupe.done': 'Saved. Duplicate rows removed: {removed}. Rows left: {remaining}.',
  'spreadsheet.trim.done': 'Saved. Cells trimmed: {count}.',
  'spreadsheet.error.div0': 'This formula divides by zero.',
  'spreadsheet.error.value':
    'This formula reads a value of the wrong type, such as text where a number is needed.',
  'spreadsheet.error.num': 'This formula gives a number too large to compute.',
  'spreadsheet.error.na':
    'This formula has no value: it calls ERROR(), or a function with the wrong number of arguments.',
  'spreadsheet.error.ref':
    'This formula reads a cell outside its sheet, or a sheet that does not exist.',
  'spreadsheet.error.cycle':
    'This formula reads its own result, through itself or through other cells.',
  'spreadsheet.error.name': 'This formula calls a function or a name that a sheet does not know.',
  'spreadsheet.error.parse':
    'This formula cannot be read. Check its parentheses, quotes and operators.',
  'spreadsheet.formulaLock':
    'Rows and columns cannot be inserted or deleted while this document holds a formula.',
  'spreadsheet.readOnly': 'You can view this sheet but not change it.',
} as const

export type SheetWordKey = keyof typeof ENGLISH

/** One word in the page language, its `{name}` placeholders filled. */
export type SheetWords = (key: SheetWordKey, vars?: Readonly<Record<string, string>>) => string

/** The page's words: the server's where it sent one, English otherwise. */
export const sheetWordsOf =
  (strings: Readonly<Record<string, string>> | undefined): SheetWords =>
  (key, vars = {}) =>
    (strings?.[key] ?? ENGLISH[key]).replace(/\{(\w+)\}/g, (whole, name: string) =>
      Object.hasOwn(vars, name) ? (vars[name] ?? whole) : whole
    )

/**
 * The sentence for a change refused with `code`: `spreadsheet.notSaved` with
 * the word the page language gives that code, never the server's English
 * sentence and never the code itself; `spreadsheet.saveFailed` for a code the
 * island does not know, or a refusal without one.
 */
export const refusalNoticeOf = (words: SheetWords, code: string | undefined): string => {
  const key = `spreadsheet.refused.${code ?? ''}`
  return code !== undefined && Object.hasOwn(ENGLISH, key)
    ? words('spreadsheet.notSaved', { reason: words(key as SheetWordKey) })
    : words('spreadsheet.saveFailed')
}

/**
 * The sentence saying why a formula cell holds an error value, from the code
 * the server stored beside it (`e`), in the page language; none for a code
 * the island does not know.
 */
export const errorDescriptionOf = (words: SheetWords, code: string): string | undefined => {
  const key = `spreadsheet.error.${code}`
  return Object.hasOwn(ENGLISH, key) ? words(key as SheetWordKey) : undefined
}

/** Every refusal code the island has a word for. */
export const SHEET_REFUSAL_WORD_CODES: readonly string[] = Object.keys(ENGLISH)
  .filter((key) => key.startsWith('spreadsheet.refused.'))
  .map((key) => key.slice('spreadsheet.refused.'.length))
