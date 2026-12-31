/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SPREADSHEET_UI_STRINGS } from '@/domain/models/app/languages/interpreter-ui-strings-spreadsheet'
import {
  applySheetBatch,
  keepFormulasAsStored,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-batch-service'
import { SHEET_ENGINES } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-engines-service'
import { SHEET_REFUSAL_CODES } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-working-copy-service'
import { CLEAN_UP_DIALOG_ENGLISH } from './sheet-clean-up-dialog'
import { FIND_REPLACE_ENGLISH } from './sheet-find-replace'
import { FORMAT_DIALOG_ENGLISH } from './sheet-format-dialog'
import {
  errorDescriptionOf,
  refusalNoticeOf,
  SHEET_REFUSAL_WORD_CODES,
  sheetWordsOf,
  type SheetWordKey,
} from './sheet-words'
import type { SheetOperation } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-field-operations'

const english = sheetWordsOf(undefined)

/** The English word for each refusal code the island words: the thirty a reader can act on. */
const WORDS: readonly (readonly [string, string])[] = [
  ['sheet-max-operations', 'It holds too many steps for one change. Make it in smaller parts.'],
  ['sheet-max-work', 'It moves or clears too many cells at once. Work on a smaller range.'],
  [
    'sheet-max-cells',
    'The sheet would hold more cells than this field allows. Clear the cells you no longer need first.',
  ],
  [
    'sheet-max-bytes',
    'The sheet would be larger than this field allows. Clear the cells you no longer need first.',
  ],
  [
    'sheet-max-sheets',
    'A document holds at most 200 sheets. Use one of the sheets you already have.',
  ],
  [
    'sheet-off-grid',
    'It would push a filled cell past the last row or column. Clear the last row or column first.',
  ],
  [
    'sheet-outside',
    "It reaches past the sheet's last row or column. Choose a cell inside the sheet.",
  ],
  [
    'sheet-keeps-one-line',
    'A sheet keeps at least one row and one column. Clear this one instead.',
  ],
  [
    'sheet-keeps-one-sheet',
    'A document keeps at least one sheet. Add another sheet before you delete this one.',
  ],
  ['sheet-name-taken', 'Another sheet already has this name. Choose another name.'],
  [
    'sheet-not-found',
    'This sheet no longer exists. Reload the page to see the sheets as they are now.',
  ],
  [
    'sheet-name-characters',
    'A sheet name may not hold control, direction or invisible characters. Type the name again without them.',
  ],
  ['sheet-name-spaces', 'A sheet name may not begin or end with a space. Remove the space.'],
  [
    'sheet-formula-references',
    'While this document holds a formula, rows, columns and cells cannot be inserted, deleted or moved, and sheets cannot be renamed or deleted. Clear every formula to lift this.',
  ],
  [
    'sheet-formula-length',
    'A formula holds at most 8192 characters. Shorten it, or split it across several cells.',
  ],
  [
    'sheet-formula-depth',
    'A formula nests at most 64 levels of functions and operators. Split it across several cells.',
  ],
  ['sheet-formula-range', 'A range in a formula covers at most 100000 cells. Use a smaller range.'],
  [
    'sheet-max-steps',
    'It needs too much computing to update the formulas it affects. Change fewer cells at once, or simplify the formulas that read them.',
  ],
  [
    'sheet-split-one-column',
    'Text is split one column at a time. Choose a range of a single column.',
  ],
  [
    'sheet-split-columns',
    'A cell changed and now splits into more pieces than expected. Try the split again.',
  ],
  [
    'sheet-range-holds-formula',
    'This range holds a formula, so its rows cannot be removed or shuffled. Choose a range without formulas.',
  ],
  [
    'sheet-split-over-formula',
    'This change would replace a formula to the right of the text. Clear that formula first, or split into fewer columns.',
  ],
  [
    'sheet-freeze-cuts-merge',
    'A freeze line cannot cut through merged cells. Unmerge them first, or freeze at another line.',
  ],
  [
    'sheet-hide-all',
    'A sheet keeps at least one row and one column shown. Leave one of them shown.',
  ],
  [
    'sheet-group-overlap',
    'A group holds another whole, or none of it. Choose rows or columns inside the group, or around it.',
  ],
  ['sheet-group-depth', 'Groups nest at most 8 levels. Ungroup an outer level first.'],
  [
    'sheet-range-holds-merge',
    'This range holds merged cells, so its rows cannot be removed or shuffled. Unmerge them first.',
  ],
  ['sheet-max-merges', 'A sheet holds at most 5000 merged ranges. Unmerge some of them first.'],
  [
    'sheet-max-spans',
    'This sheet has too many separate hidden, grouped or resized runs of rows or columns. Show, ungroup or reset some of them first.',
  ],
  [
    'sheet-find-pattern',
    'This pattern cannot be used. Back-references and look-around are not allowed, and a pattern may not match an empty text.',
  ],
]

/** The eight error codes a formula cell may store beside its error value. */
const ERROR_CODES = ['div0', 'value', 'num', 'na', 'ref', 'cycle', 'name', 'parse'] as const

const SAVE_FAILED = 'This change could not be saved. Try it again, or reload the page.'

const LIMITS = { maxCells: 50_000, maxBytes: 5 * 1024 * 1024 }

/** A1 holding 1 and C1 reading it, on one sheet. */
const stored = () => ({
  version: 1,
  edits: [],
  sheets: [
    {
      id: 'sheet1',
      name: 'Sheet1',
      rowCount: 1000,
      columnCount: 26,
      cells: { A1: { v: 1 }, C1: { f: '=A1' } },
    },
  ],
})

/** A batch the domain refuses with each code it can meet on that document. */
const REFUSED: readonly (readonly SheetOperation[])[] = [
  [{ op: 'setCells', sheet: 'sheet1', cells: { AB1: { value: 1 } } }],
  [{ op: 'clearRange', sheet: 'sheet1', range: 'B2:A' }],
  [{ op: 'deleteSheet', sheet: 'sheet1' }],
  [{ op: 'addSheet', id: 'sheet1', name: 'Other' }],
  [{ op: 'addSheet', id: 'other', name: 'SHEET1' }],
  [{ op: 'clearRange', sheet: 'gone', range: 'A1' }],
  [{ op: 'addSheet', id: 'other', name: ' Notes' }],
  [{ op: 'insertRows', sheet: 'sheet1', at: 1, count: 1 }],
]

describe('a refused change, in the page language', () => {
  test('every code a reader can act on has a word; the editor’s own faults have none', () => {
    const editorFaults = new Set([
      'sheet-not-a-range',
      'sheet-id-taken',
      'sheet-definition-name',
      'sheet-definition-taken',
      'sheet-function-parse',
      'sheet-function-reference',
      // met only through the API: the grid never sends them
      'sheet-merge-single',
      'sheet-merge-overlap',
      'sheet-merged-cell',
      'sheet-group-not-found',
      'sheet-move-cuts-merge',
      'sheet-move-cuts-group',
      // the goal-seek dialog says its own refusals from its chunk, and always sends a goal seek alone
      'sheet-goal-alone',
      'sheet-goal-set',
      'sheet-goal-changing',
      'sheet-goal-not-found',
    ])
    const acted = SHEET_REFUSAL_CODES.filter((code) => !editorFaults.has(code))
    expect([...SHEET_REFUSAL_WORD_CODES].sort()).toEqual([...acted].sort())
    expect(SHEET_REFUSAL_WORD_CODES).toHaveLength(30)
    expect(WORDS.map(([code]) => code).sort()).toEqual([...acted].sort())
  })

  test.each(WORDS)('%s shows its word, never the code', (code, word) => {
    const notice = refusalNoticeOf(english, code)
    expect(notice).toBe(`This change was not saved. ${word}`)
    expect(notice).not.toContain(code)
  })

  test.each(WORDS)('%s names the constraint, then a way out', (_code, word) => {
    expect(word.split(/(?<=\.) /)).toHaveLength(2)
  })

  test('the example of the work ceiling reads whole', () => {
    expect(refusalNoticeOf(english, 'sheet-max-work')).toBe(
      'This change was not saved. It moves or clears too many cells at once. Work on a smaller range.'
    )
  })

  test.each(REFUSED)(
    'a domain refusal shows the island’s word for its code, never the server’s message (%#)',
    (...batch) => {
      const refusal = applySheetBatch(stored(), batch, LIMITS, keepFormulasAsStored, SHEET_ENGINES)
      if (refusal.kind !== 'refused') throw new Error('expected a refusal')
      const notice = refusalNoticeOf(english, refusal.code)
      const word = WORDS.find(([code]) => code === refusal.code)?.[1]
      expect(notice).toBe(word === undefined ? SAVE_FAILED : `This change was not saved. ${word}`)
      expect(notice).not.toBe(refusal.message)
    }
  )

  test('the editor’s own faults, an unknown code or none show that the change could not be saved', () => {
    for (const code of [
      'sheet-id-taken',
      'sheet-not-a-range',
      'sheet-made-up',
      undefined,
      'toString',
    ]) {
      expect(refusalNoticeOf(english, code)).toBe(SAVE_FAILED)
    }
  })

  test("a page language's word replaces the English one", () => {
    const french = sheetWordsOf({
      'spreadsheet.notSaved': 'Cette modification n’a pas été enregistrée. {reason}',
      'spreadsheet.refused.sheet-not-found': 'Cette feuille n’existe plus.',
    })
    expect(refusalNoticeOf(french, 'sheet-not-found')).toBe(
      'Cette modification n’a pas été enregistrée. Cette feuille n’existe plus.'
    )
  })
})

describe('an error value’s reason, in the page language', () => {
  test('the step ceiling’s refusal reads whole', () => {
    expect(refusalNoticeOf(english, 'sheet-max-steps')).toBe(
      'This change was not saved. It needs too much computing to update the formulas it affects. Change fewer cells at once, or simplify the formulas that read them.'
    )
  })

  test.each(ERROR_CODES)(
    '%s has its sentence in English and French, in the catalogue and the island',
    (code) => {
      const key = `spreadsheet.error.${code}`
      expect(SPREADSHEET_UI_STRINGS[key]?.['en']).toBe(errorDescriptionOf(english, code))
      expect(SPREADSHEET_UI_STRINGS[key]?.['fr']).toBeTruthy()
    }
  )

  test('an unknown code gives no description', () => {
    for (const code of ['made-up', 'toString', '__proto__']) {
      expect(errorDescriptionOf(english, code)).toBeUndefined()
    }
  })

  test('the French sentence of a division by zero is the page’s word', () => {
    const french = sheetWordsOf({ 'spreadsheet.error.div0': 'Cette formule divise par zéro.' })
    expect(errorDescriptionOf(french, 'div0')).toBe('Cette formule divise par zéro.')
  })
})

describe('the island’s English', () => {
  test('is the catalogue’s English, word for word, for every key the island draws', () => {
    const serverOnly = new Set([
      'spreadsheet.unavailable',
      'spreadsheet.unavailableHint',
      'spreadsheet.unreadable',
      'spreadsheet.unreadableHint',
      'spreadsheet.partial',
    ])
    const chunks = { ...CLEAN_UP_DIALOG_ENGLISH, ...FIND_REPLACE_ENGLISH, ...FORMAT_DIALOG_ENGLISH }
    const islandEnglish = (key: string) =>
      Object.hasOwn(chunks, key) ? chunks[key] : english(key as SheetWordKey)
    const drifted = Object.entries(SPREADSHEET_UI_STRINGS)
      .filter(([key]) => !serverOnly.has(key))
      .filter(([key, catalog]) => islandEnglish(key) !== catalog['en'])
      .map(([key]) => key)
    expect(drifted).toEqual([])
    const unknown = Object.keys(chunks).filter((key) => !Object.hasOwn(SPREADSHEET_UI_STRINGS, key))
    expect(unknown).toEqual([])
  })
})

describe('the words of the Data menu and its dialogs', () => {
  const KEYS = [
    ...['data', 'data.split', 'data.dedupe', 'data.trim', 'data.randomize', 'data.spelling'],
    ...['tool.range', 'tool.badRange', 'tool.cancel', 'split.title', 'split.separator'],
    ...['split.detect', 'split.comma', 'split.semicolon', 'split.period', 'split.space'],
    ...[
      'split.custom',
      'split.customSeparator',
      'split.hint',
      'split.asText',
      'split.replaces',
      'split.submit',
    ],
    ...['dedupe.title'],
    ...['dedupe.submit', 'dedupe.header', 'dedupe.columns', 'dedupe.column', 'dedupe.everyColumn'],
    ...['dedupe.done', 'trim.title', 'trim.hint', 'trim.submit', 'trim.done', 'randomize.title'],
    ...['randomize.hint', 'randomize.submit', 'refused.sheet-split-one-column'],
    ...['refused.sheet-split-columns', 'refused.sheet-range-holds-formula'],
    ...['refused.sheet-split-over-formula', 'data.goal', 'goal.title', 'goal.set', 'goal.to'],
    ...['goal.changing', 'goal.submit', 'goal.badCell', 'goal.badValue', 'goal.done'],
    ...['goal.conflict', 'refused.sheet-goal-not-found', 'refused.sheet-goal-set'],
    ...['refused.sheet-goal-changing'],
  ].map((key) => `spreadsheet.${key}`)

  test.each(KEYS)('%s ships English and French in the catalogue', (key) => {
    expect(SPREADSHEET_UI_STRINGS[key]?.['en']).toBeTruthy()
    expect(SPREADSHEET_UI_STRINGS[key]?.['fr']).toBeTruthy()
  })

  test('the French puts a no-break space before a colon, and a typographic apostrophe', () => {
    const french = KEYS.map((key) => SPREADSHEET_UI_STRINGS[key]?.['fr'] ?? '')
    expect(french.filter((text) => / :|'/.test(text))).toEqual([])
    expect(SPREADSHEET_UI_STRINGS['spreadsheet.dedupe.done']?.['fr']).toBe(
      'Enregistré. Lignes en double supprimées\u00A0: {removed}. Lignes restantes\u00A0: {remaining}.'
    )
  })

  test('the status line says the counts in the page language', () => {
    expect(english('spreadsheet.dedupe.done', { removed: '2', remaining: '4' })).toBe(
      'Saved. Duplicate rows removed: 2. Rows left: 4.'
    )
    expect(english('spreadsheet.trim.done', { count: '3' })).toBe('Saved. Cells trimmed: 3.')
  })
})

describe('the reason of #N/A', () => {
  test('names ERROR() and a wrong number of arguments, in English and French, in the island and the catalogue', () => {
    const english =
      'This formula has no value: it calls ERROR(), or a function with the wrong number of arguments.'
    const french =
      'Cette formule n\u2019a pas de valeur\u00A0: elle appelle ERROR(), ou une fonction avec un mauvais nombre d\u2019arguments.'
    expect(errorDescriptionOf(sheetWordsOf({}), 'na')).toBe(english)
    expect(SPREADSHEET_UI_STRINGS['spreadsheet.error.na']?.['en']).toBe(english)
    expect(SPREADSHEET_UI_STRINGS['spreadsheet.error.na']?.['fr']).toBe(french)
  })
})
