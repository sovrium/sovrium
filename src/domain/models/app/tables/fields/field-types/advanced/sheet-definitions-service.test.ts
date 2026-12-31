/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseSheetFormula } from '@/domain/models/app/tables/formula/formula-sheet-parser'
import { columnLettersOf } from './sheet-address-service'
import { applySheetBatch, isStructuralOperation, mayApplyOn } from './sheet-batch-service'
import {
  changedDefinitionsOf,
  changesDefinitions,
  definitionKeyOf,
  mayApplyDefinitionsOn,
  openDefinitions,
  reachesChanged,
  wordsOf,
  type SheetNamedFunction,
} from './sheet-definitions-service'
import { SHEET_ENGINES } from './sheet-engines-service'
import { recalculateSheet, recalculateWorkingCopy } from './sheet-recalculation-service'
import { openWorkingCopy } from './sheet-working-copy-service'
import type { StoredSheetDocument } from './sheet-document-service'
import type { SheetOperation } from './sheet-field-operations'
import type { SheetSettings } from './sheet-working-copy-service'

const LIMITS = { maxCells: 200_000, maxBytes: 10 * 1024 * 1024 }

/** The budget of the unit contract, with its rate in E1. */
const budget = (rowCount = 1000): StoredSheetDocument => ({
  version: 1,
  edits: [],
  sheets: [
    {
      id: 'sheet1',
      name: 'Sheet1',
      rowCount,
      columnCount: 26,
      cells: {
        A1: { v: 'Item' },
        B1: { v: 'Amount' },
        A2: { v: 'Rent' },
        B2: { v: 2400 },
        A3: { v: 'Internet' },
        B3: { v: 89.9 },
        A4: { v: 'Coffee' },
        B4: { v: 120 },
        B6: { v: '12' },
        B7: { v: true },
        E1: { v: 0.2 },
      },
    },
  ],
})

const settingsOp = (settings: SheetSettings): SheetOperation => ({ op: 'setSettings', settings })

/** The code a definitions batch is refused with, or `kept`. */
const outcomeOf = (settings: SheetSettings, stored = budget()): string => {
  const result = applySheetBatch(
    stored,
    [settingsOp(settings)],
    LIMITS,
    recalculateSheet(stored),
    SHEET_ENGINES
  )
  return result.kind === 'refused' ? result.code : 'kept'
}

const named = (name: string, range = 'C1') => ({ names: [{ name, sheet: 'sheet1', range }] })
const fn = (name: string, params: readonly string[] = [], formula = '=1') => ({
  functions: [{ name, params, formula }],
})

describe('the names a definition may take', () => {
  test.each(['B2', 'b2', 'XFD1048576', 'A1'])('name %s reads as an address', (name) => {
    expect(outcomeOf(named(name))).toBe('sheet-definition-name')
  })

  test.each(['AAAA1', 'XFE1', 'A0', 'B1048577', '_B2', 'B2_'])('name %s is kept', (name) => {
    expect(outcomeOf(named(name))).toBe('kept')
  })

  test.each(['R1C1', 'r1c1', 'R', 'C', 'R2', 'C3', 'R10C'])('name %s reads as R1C1', (name) => {
    expect(outcomeOf(named(name))).toBe('sheet-definition-name')
  })

  test.each(['RC1x', 'Rate', 'Cost', 'R1C1_total'])('name %s is kept', (name) => {
    expect(outcomeOf(named(name))).toBe('kept')
  })

  test.each(['TRUE', 'false'])('name %s reads as a boolean', (name) => {
    expect(outcomeOf(named(name))).toBe('sheet-definition-name')
  })

  test.each(['SUM', 'sum', 'Today', 'REGEX_MATCH', 'INDEX', 'AT'])(
    'function %s is a catalogue spelling',
    (name) => {
      expect(outcomeOf(fn(name))).toBe('sheet-definition-name')
    }
  )

  test.each(['WITH_VAT', 'XFE1', 'MY_SUM'])('function %s is kept', (name) => {
    expect(outcomeOf(fn(name))).toBe('kept')
  })

  test.each(['A1', 'true', 'R1C1'])('placeholder %s may not be used', (param) => {
    expect(outcomeOf(fn('F', [param], '=1'))).toBe('sheet-definition-name')
  })

  test.each(['SUM', 'if', 'pi', 'e'])('a named range %s is a catalogue spelling', (name) => {
    expect(outcomeOf(named(name))).toBe('sheet-definition-name')
  })

  test('a named range spelled like a built-in is refused with its sentence; total_c is kept', () => {
    const stored = budget()
    const result = applySheetBatch(
      stored,
      [settingsOp(named('pi'))],
      LIMITS,
      recalculateSheet(stored),
      SHEET_ENGINES
    )
    expect(result.kind === 'refused' ? result.message : '').toBe(
      'Name pi: a named range cannot be named like a built-in function, in any letter case'
    )
    expect(outcomeOf(named('total_c', 'C1:C3'))).toBe('kept')
  })

  test('a placeholder may share a built-in’s name, and SUM(...) in its body stays a call', () => {
    expect(outcomeOf(fn('F', ['sum'], '=SUM(sum)'))).toBe('kept')
  })

  test('the sentence names the definition refused', () => {
    const stored = budget()
    const result = applySheetBatch(
      stored,
      [settingsOp(named('B2'))],
      LIMITS,
      recalculateSheet(stored),
      SHEET_ENGINES
    )
    expect(result.kind === 'refused' ? result.message : '').toContain('B2')
  })
})

describe('definitions sharing a key', () => {
  test('two names, a name and a function, two placeholders', () => {
    expect(
      outcomeOf({
        names: [
          { name: 'Rent', sheet: 'sheet1', range: 'B2' },
          { name: 'RENT', sheet: 'sheet1', range: 'B3' },
        ],
      })
    ).toBe('sheet-definition-taken')
    expect(
      outcomeOf({
        names: [{ name: 'total', sheet: 'sheet1', range: 'B2:B4' }],
        functions: [{ name: 'TOTAL', params: [], formula: '=1' }],
      })
    ).toBe('sheet-definition-taken')
    expect(outcomeOf(fn('F', ['x', 'X'], '=x'))).toBe('sheet-definition-taken')
  })
})

describe('the range a name labels', () => {
  test('a sheet the document does not hold, a range past its edge', () => {
    expect(outcomeOf({ names: [{ name: 'rent', sheet: 'gone', range: 'B2' }] })).toBe(
      'sheet-not-found'
    )
    expect(outcomeOf(named('rent', 'B1001'))).toBe('sheet-outside')
    expect(outcomeOf(named('rent', 'AA1'))).toBe('sheet-outside')
  })

  test('100,000 cells are kept, 100,001 refused naming the range and its size', () => {
    expect(outcomeOf(named('history', 'A1:J10000'), budget(10_000))).toBe('kept')
    const stored = budget(10_000)
    const result = applySheetBatch(
      stored,
      [settingsOp(named('rate_table', 'A1:K9091'))],
      LIMITS,
      recalculateSheet(stored),
      SHEET_ENGINES
    )
    expect(result.kind === 'refused' ? result.code : '').toBe('sheet-formula-range')
    expect(result.kind === 'refused' ? result.message : '').toBe(
      'Name rate_table: a range covers at most 100000 cells; A1:K9091 covers 100001'
    )
  })
})

describe('the formula of a function', () => {
  test('8,192 characters after its = are kept; 8,193 refused for the length before any token is read', () => {
    expect(outcomeOf(fn('LONG', [], `=${'1+'.repeat(4095)}12`))).toBe('kept')
    // A text that would not parse: only its length can refuse it, so its tokens are never read.
    expect(outcomeOf(fn('LONG', [], `=${'{'.repeat(8193)}`))).toBe('sheet-formula-length')
  })

  test('64 levels are kept; 65 refused for the depth', () => {
    expect(outcomeOf(fn('DEEP', [], `=${'-'.repeat(63)}1`))).toBe('kept')
    expect(outcomeOf(fn('DEEP', [], `=${'-'.repeat(64)}1`))).toBe('kept')
    expect(outcomeOf(fn('DEEP', [], `=${'-'.repeat(65)}1`))).toBe('sheet-formula-depth')
  })

  test.each(['=x*B2', '=SUM(A1:A9)', '=Costs!A1', "='Q4'!A1:B2"])(
    'a function reading a cell, %s, is refused',
    (formula) => {
      expect(outcomeOf(fn('F', ['x'], formula))).toBe('sheet-function-reference')
    }
  )

  test.each(['=1 +', '={title}', '=a % b', '=CASE WHEN TRUE THEN 1 END'])(
    'a formula a sheet cannot read, %s, is refused',
    (formula) => {
      expect(outcomeOf(fn('F', ['a', 'b'], formula))).toBe('sheet-function-parse')
    }
  )

  test.each(['=title', '=RECORD_ID()', '=TODAY()'])('%s is kept', (formula) => {
    expect(outcomeOf(fn('F', [], formula))).toBe('kept')
  })

  test('a name __proto__ and a function constructor are kept, no prototype touched', () => {
    expect(
      outcomeOf({
        names: [{ name: '__proto__', sheet: 'sheet1', range: 'B2' }],
        functions: [{ name: 'constructor', params: [], formula: '=1' }],
      })
    ).toBe('kept')
    expect(Object.getPrototypeOf({})).toBe(Object.prototype)
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined()
  })
})

describe('the version rule', () => {
  const names = settingsOp(named('amounts', 'B2:B4'))
  const spellcheck = settingsOp({ spellcheck: false })

  test('a batch writing a list of definitions is one; one writing only spellcheck is not', () => {
    expect(changesDefinitions([names])).toBe(true)
    expect(changesDefinitions([settingsOp(fn('F'))])).toBe(true)
    expect(changesDefinitions([spellcheck])).toBe(false)
    expect(changesDefinitions([{ op: 'setCells', sheet: 'sheet1', cells: {} }])).toBe(false)
  })

  test('made on version 3 against a stored version 4: refused; on version 4: applied; content rebases', () => {
    expect(mayApplyDefinitionsOn(4, 3, [names])).toBe(false)
    expect(mayApplyDefinitionsOn(4, 4, [names])).toBe(true)
    expect(mayApplyDefinitionsOn(4, 3, [spellcheck])).toBe(true)
    const stored: StoredSheetDocument = { ...budget(), version: 4, edits: [] }
    const atFour = {
      ...stored,
      edits: [{ version: 4, structural: false, ranges: { sheet1: ['G9'] } }],
    }
    expect(mayApplyOn(atFour, 3, [spellcheck])).toBe(true)
    expect(mayApplyOn(atFour, 3, [names])).toBe(true)
  })

  test('isStructuralOperation is unchanged: a setSettings changes content', () => {
    expect(isStructuralOperation(names)).toBe(false)
    expect(isStructuralOperation(spellcheck)).toBe(false)
  })
})

describe('the words of a tree', () => {
  test('bare words, calls of names no catalogue entry spells, and table forms', () => {
    const parsed = parseSheetFormula("SUM(amounts)+WITH_VAT(rate)*'x'")
    if (!parsed.ok) throw new Error('unreadable')
    expect(wordsOf(parsed.tree)).toEqual({
      names: ['amounts', 'rate'],
      calls: ['WITH_VAT'],
      unsupported: true,
    })
    expect(definitionKeyOf('with_Vat')).toBe('WITH_VAT')
  })
})

/** The budget with a second sheet, so a sheet may be deleted. */
const twoSheets = (settings?: SheetSettings): StoredSheetDocument => {
  const stored = budget()
  return {
    ...stored,
    sheets: [
      ...stored.sheets,
      { id: 'costs', name: 'Costs', rowCount: 1000, columnCount: 26, cells: {} },
    ],
    ...(settings === undefined ? {} : { settings }),
  }
}

describe('the hold a named range puts on moves', () => {
  const MOVES: readonly SheetOperation[] = [
    { op: 'insertRows', sheet: 'sheet1', at: 2, count: 1 },
    { op: 'deleteRows', sheet: 'sheet1', at: 9, count: 1 },
    { op: 'moveRows', sheet: 'sheet1', from: 2, count: 1, to: 5 },
    { op: 'insertColumns', sheet: 'sheet1', at: 'C', count: 1 },
    { op: 'deleteColumns', sheet: 'sheet1', at: 'H', count: 1 },
    { op: 'moveColumns', sheet: 'sheet1', from: 'A', count: 1, to: 'D' },
    { op: 'insertCells', sheet: 'sheet1', range: 'H1:H2', shift: 'down' },
    { op: 'deleteCells', sheet: 'sheet1', range: 'H1:H2', shift: 'up' },
    { op: 'moveRange', sheet: 'sheet1', range: 'A2:B2', to: 'H2' },
    { op: 'renameSheet', sheet: 'sheet1', name: 'Budget' },
    { op: 'deleteSheet', sheet: 'costs' },
  ]

  const codeOf = (stored: StoredSheetDocument, operations: readonly SheetOperation[]) => {
    const result = applySheetBatch(
      stored,
      operations,
      LIMITS,
      recalculateSheet(stored),
      SHEET_ENGINES
    )
    return result.kind === 'refused' ? result.code : 'applied'
  }

  test('the eleven operations that move are refused while the document holds a name and no formula', () => {
    expect(MOVES).toHaveLength(11)
    const named = twoSheets({ names: [{ name: 'amounts', sheet: 'sheet1', range: 'B2:B4' }] })
    expect(MOVES.map((op) => codeOf(named, [op]))).toEqual(
      MOVES.map(() => 'sheet-formula-references' as const)
    )
  })

  test('a named function alone holds nothing', () => {
    const functions = twoSheets({ functions: [{ name: 'TWICE', params: ['x'], formula: '=x*2' }] })
    expect(MOVES.map((op) => codeOf(functions, [op]))).toEqual(MOVES.map(() => 'applied' as const))
  })

  test('a batch naming a range and moving is refused; once the names are removed, moves apply', () => {
    const plain = twoSheets()
    expect(codeOf(plain, [settingsOp(named('amounts', 'B2:B4')), MOVES[0]!])).toBe(
      'sheet-formula-references'
    )
    const named2 = twoSheets({ names: [{ name: 'amounts', sheet: 'sheet1', range: 'B2:B4' }] })
    expect(codeOf(named2, [settingsOp({ names: [] }), MOVES[0]!])).toBe('sheet-formula-references')
    const cleared = applySheetBatch(
      named2,
      [settingsOp({ names: [] })],
      LIMITS,
      recalculateSheet(named2),
      SHEET_ENGINES
    )
    if (cleared.kind !== 'applied') throw new Error(cleared.message)
    expect(MOVES.map((op) => codeOf(cleared.document, [op]))).toEqual(
      MOVES.map(() => 'applied' as const)
    )
  })
})

describe('one parse per function formula', () => {
  test('a definitions batch of 100 functions parses each formula exactly once', () => {
    const functions = Array.from({ length: 100 }, (_, index) => ({
      name: `FN_${index}`,
      params: ['x'],
      formula: `=x*${index}`,
    }))
    const stored = budget()
    const copy = openWorkingCopy(stored.sheets, { functions })
    const parsed: string[] = []
    const result = recalculateWorkingCopy(copy, [settingsOp({ functions })], stored.settings, {
      parseFunction: (text) => {
        parsed.push(text)
        return parseSheetFormula(text)
      },
    })
    expect(result.kind).toBe('computed')
    expect(parsed).toHaveLength(100)
    expect(new Set(parsed).size).toBe(100)
  })
})

/** Four letters after a Q: a bare word that is no address and names nothing. */
const wordOf = (index: number): string =>
  `Q${Array.from({ length: 4 }, (_, at) => String.fromCodePoint(65 + (Math.floor(index / 26 ** at) % 26))).join('')}`

/**
 * The heaviest functions: 99 bodies of 1,300 words that name nothing, and TOP
 * calling all 99.
 */
const AUDIT_FUNCTIONS: readonly SheetNamedFunction[] = [
  {
    name: 'TOP',
    params: [],
    formula: `=${Array.from({ length: 99 }, (_, k) => `G${columnLettersOf(k + 1)}()`).join('+')}`,
  },
  ...Array.from({ length: 99 }, (_, k) => ({
    name: `G${columnLettersOf(k + 1)}`,
    params: [],
    formula: `=${Array.from({ length: 1300 }, (_, i) => wordOf(k * 1300 + i)).join('+')}`,
  })),
]

/** A batch applied on the server, with what its recalculation measured. */
const measured = (stored: StoredSheetDocument, operations: readonly SheetOperation[]) => {
  const seen: { result?: ReturnType<typeof recalculateWorkingCopy> } = {}
  const applied = applySheetBatch(
    stored,
    operations,
    LIMITS,
    (copy, ops) => {
      const result = recalculateWorkingCopy(copy, ops, stored.settings)
      seen.result = result
      return result.kind === 'refused' ? result : undefined
    },
    SHEET_ENGINES
  )
  const { result } = seen
  if (result?.kind !== 'computed') throw new Error(`refused: ${JSON.stringify(result ?? applied)}`)
  return { applied, result }
}

const sheetOf = (cells: StoredSheetDocument['sheets'][number]['cells'], columnCount = 26) => ({
  id: 'sheet1',
  name: 'Sheet1',
  rowCount: 1000,
  columnCount,
  cells,
})

/** A batch writing `count` formulas whose call to TOP sits in a branch never taken. */
const untakenCalls = (count: number): SheetOperation => ({
  op: 'setCells',
  sheet: 'sheet1',
  cells: Object.fromEntries(
    Array.from({ length: count }, (_, i) => [`B${i + 1}`, { formula: `=IF(FALSE,TOP(),${i})` }])
  ),
})

describe('the reach of the audit’s document, with no named range', () => {
  test('no function’s read keeps a name, and every reach is built once', () => {
    const copy = openWorkingCopy([sheetOf({})], { functions: AUDIT_FUNCTIONS })
    const definitions = openDefinitions(copy, { take: () => true })
    const reach = definitions.functionReach('TOP')
    expect(reach.names.size).toBe(0)
    // A few G… names are catalogue spellings (GCD): TOP's call to them runs the catalogue.
    expect(reach.functions.size).toBeLessThanOrEqual(100)
    expect(
      AUDIT_FUNCTIONS.every(
        (fn) => definitions.functionReach(definitionKeyOf(fn.name)).names.size === 0
      )
    ).toBe(true)
    expect(definitions.allocatedReachEntries()).toBe(reach.functions.size + 99)
    expect(definitions.allocatedReachEntries()).toBeLessThanOrEqual(200)
  })

  test('300 formulas in one batch add at most 200 reach entries, none per formula, within the audit’s steps', () => {
    const stored: StoredSheetDocument = {
      version: 1,
      edits: [],
      settings: { functions: AUDIT_FUNCTIONS },
      sheets: [sheetOf({})],
    }
    const one = measured(stored, [untakenCalls(1)]).result
    const { result } = measured(stored, [untakenCalls(300)])
    expect(result.allocatedReachEntries).toBeLessThanOrEqual(200)
    expect(result.allocatedReachEntries).toBe(one.allocatedReachEntries)
    expect(Math.abs(result.steps - 257_696)).toBeLessThanOrEqual(1000)
  })

  test('1,000 stored formulas and one unrelated write add at most 200, within the audit’s steps', () => {
    const cells = Object.fromEntries(
      Array.from({ length: 1000 }, (_, i) => [
        `${columnLettersOf(2 + Math.floor(i / 1000))}${(i % 1000) + 1}`,
        { f: `=TOP()+${i}`, v: 0 },
      ])
    )
    const stored: StoredSheetDocument = {
      version: 1,
      edits: [],
      settings: { functions: AUDIT_FUNCTIONS },
      sheets: [sheetOf(cells, 4)],
    }
    const { result } = measured(stored, [
      { op: 'setCells', sheet: 'sheet1', cells: { A1: { value: 1 } } },
    ])
    expect(result.allocatedReachEntries).toBeLessThanOrEqual(200)
    expect(Math.abs(result.steps - 259_597)).toBeLessThanOrEqual(1000)
  })
})

/** 1,000 one-cell names on column Z, the first called rate. */
const MANY_NAMES = Array.from({ length: 1000 }, (_, i) => ({
  name: i === 0 ? 'rate' : `n_${i}`,
  sheet: 'sheet1',
  range: `Z${i + 1}`,
}))

/** 100 functions, each mentioning all 1,000 names and calling the next, so each closure holds all 100. */
const MANY_FUNCTIONS = Array.from({ length: 100 }, (_, k) => ({
  name: `F_${k}`,
  params: [],
  formula: `=${MANY_NAMES.map((name) => name.name).join('+')}+F_${(k + 1) % 100}()`,
}))

/** What the 1,000 formulas of the contract call: a different mix of functions each. */
const mixOf = (i: number): string => `=F_${i % 100}()+F_${(i * 7 + 3) % 100}()`

const wordsOfFormula = (formula: string) => {
  const parsed = parseSheetFormula(formula.slice(1))
  if (!parsed.ok) throw new Error(`unreadable: ${formula}`)
  return wordsOf(parsed.tree)
}

describe('the reach of a document of many names and functions', () => {
  test('each function’s reach is built once, each entry charged one step before it is added, and formulas add none', () => {
    const copy = openWorkingCopy([sheetOf({})], { names: MANY_NAMES, functions: MANY_FUNCTIONS })
    const taken = { steps: 0 }
    const definitions = openDefinitions(copy, {
      take: (steps) => {
        taken.steps += steps
        return true
      },
    })
    const reaches = Array.from({ length: 1000 }, (_, i) =>
      definitions.reachOf(wordsOfFormula(mixOf(i)))
    )
    const entries = definitions.allocatedReachEntries()
    expect(entries).toBeLessThanOrEqual(110_000)
    expect(entries).toBe(100 * (1000 + 100))
    const reads = MANY_FUNCTIONS.reduce(
      (total, fn) => total + 1 + fn.params.length + parseSheetFormula(fn.formula.slice(1)).tokens,
      0
    )
    expect(taken.steps).toBe(reads + entries)
    expect(reaches.every((reach) => reach.names.length === 0 && reach.reaches.length > 0)).toBe(
      true
    )
    expect(reaches[0]!.reaches[0]).toBe(definitions.functionReach('F_0'))
  })

  test('a batch whose reach entries take it past 1,000,000 steps is refused, naming the function', () => {
    const body = MANY_NAMES.map((name) => name.name).join('+')
    const functions = [
      { name: 'EVERY_NAME', params: [], formula: `=${body}` },
      ...Array.from({ length: 99 }, (_, k) => ({
        name: `G_${k}`,
        params: [],
        formula: '=EVERY_NAME()',
      })),
    ]
    const filler = Object.fromEntries(
      Array.from({ length: 116 }, (_, i) => [`A${i + 1}`, { f: `=${'1+'.repeat(4094)}${i}`, v: 0 }])
    )
    const caller = `=${Array.from({ length: 99 }, (_, k) => `G_${k}()`).join('+')}`
    const stored: StoredSheetDocument = {
      version: 1,
      edits: [],
      settings: { names: MANY_NAMES, functions },
      sheets: [sheetOf({ ...filler, B200: { f: caller, v: 0 } })],
    }
    const result = applySheetBatch(
      stored,
      [{ op: 'setCells', sheet: 'sheet1', cells: { C1: { value: 1 } } }],
      LIMITS,
      recalculateSheet(stored),
      SHEET_ENGINES
    )
    expect(result.kind === 'refused' ? result.code : 'applied').toBe('sheet-max-steps')
    expect(result.kind === 'refused' ? result.message : '').toMatch(/stopped at function G_\d+\)/)
  })

  test('moving rate finds the functions it affects once, and each formula by look-ups alone', () => {
    const before = { names: MANY_NAMES, functions: MANY_FUNCTIONS }
    const after = { ...before, names: [{ ...MANY_NAMES[0]!, range: 'Y1' }, ...MANY_NAMES.slice(1)] }
    const copy = openWorkingCopy([sheetOf({})], after)
    const definitions = openDefinitions(copy, { take: () => true }, before)
    const reaches = Array.from({ length: 1000 }, (_, i) =>
      definitions.reachOf(wordsOfFormula(mixOf(i)))
    )
    const change = definitions.changeOf(changedDefinitionsOf(before, after))
    expect(change.calls.size).toBeLessThanOrEqual(100)
    const entries = definitions.allocatedReachEntries()
    const looked = { count: 0 }
    const counting = (keys: ReadonlySet<string>): ReadonlySet<string> => {
      const known = new Set(keys)
      return {
        ...known,
        size: known.size,
        has: (key: string) => {
          looked.count += 1
          return known.has(key)
        },
      } as unknown as ReadonlySet<string>
    }
    const counted = { names: counting(change.names), calls: counting(change.calls) }
    const limits = reaches.map((reach) => {
      looked.count = 0
      const affected = reachesChanged(reach, counted)
      return { affected, looks: looked.count, bound: reach.names.length + reach.calls.length }
    })
    expect(limits.every(({ affected, looks, bound }) => affected && looks <= bound)).toBe(true)
    expect(definitions.allocatedReachEntries()).toBe(entries)
  })
})

/** The rate functions, and the name rate on `range` when given. */
const rateNamed = (range?: string): SheetSettings => ({
  ...(range === undefined ? {} : { names: [{ name: 'rate', sheet: 'sheet1', range }] }),
  functions: [
    { name: 'WITH_RATE', params: ['amount'], formula: '=amount*(1+rate)' },
    { name: 'THROUGH', params: ['amount'], formula: '=WITH_RATE(amount)' },
  ],
})

describe('a name defined after the function reading it', () => {
  test('#NAME?, then 150 once the name is added, 125 when its cell changes, #NAME? once removed', () => {
    const start = budget()
    const first = applySheetBatch(
      start,
      [
        settingsOp(rateNamed()),
        {
          op: 'setCells',
          sheet: 'sheet1',
          cells: {
            E1: { value: 0.5 },
            C1: { formula: '=WITH_RATE(100)' },
            C2: { formula: '=THROUGH(100)' },
          },
        },
      ],
      LIMITS,
      recalculateSheet(start),
      SHEET_ENGINES
    )
    if (first.kind !== 'applied') throw new Error(first.message)
    const step = (stored: StoredSheetDocument, operations: readonly SheetOperation[]) => {
      const result = applySheetBatch(
        stored,
        operations,
        LIMITS,
        recalculateSheet(stored),
        SHEET_ENGINES
      )
      if (result.kind !== 'applied') throw new Error(result.message)
      return result
    }
    const values = (result: ReturnType<typeof step>) => [
      result.document.sheets[0]!.cells['C1']?.e ?? result.document.sheets[0]!.cells['C1']?.v,
      result.document.sheets[0]!.cells['C2']?.e ?? result.document.sheets[0]!.cells['C2']?.v,
    ]
    expect(values(first)).toEqual(['name', 'name'])
    const added = step(first.document, [settingsOp({ names: rateNamed('E1').names ?? [] })])
    expect(values(added)).toEqual([150, 150])
    const changed = step(added.document, [
      { op: 'setCells', sheet: 'sheet1', cells: { E1: { value: 0.25 } } },
    ])
    expect(values(changed)).toEqual([125, 125])
    const removed = step(changed.document, [settingsOp({ names: [] })])
    expect(values(removed)).toEqual(['name', 'name'])
  })

  test('moving a name recomputes exactly the formulas reaching it', () => {
    const settings: SheetSettings = {
      names: [
        { name: 'rate', sheet: 'sheet1', range: 'E1' },
        { name: 'other', sheet: 'sheet1', range: 'E2' },
      ],
      functions: [
        { name: 'USES_RATE', params: ['x'], formula: '=rate*x' },
        { name: 'USES_OTHER', params: ['x'], formula: '=other*x' },
        { name: 'CALLS_RATE', params: ['x'], formula: '=USES_RATE(x)+1' },
      ],
    }
    const start = budget()
    const first = applySheetBatch(
      start,
      [
        settingsOp(settings),
        {
          op: 'setCells',
          sheet: 'sheet1',
          cells: {
            E2: { value: 3 },
            E3: { value: 0.5 },
            C1: { formula: '=USES_RATE(10)' },
            C2: { formula: '=USES_OTHER(10)' },
            C3: { formula: '=CALLS_RATE(10)' },
            C4: { formula: '=rate' },
            C5: { formula: '=E3' },
          },
        },
      ],
      LIMITS,
      recalculateSheet(start),
      SHEET_ENGINES
    )
    if (first.kind !== 'applied') throw new Error(first.message)
    const moved = applySheetBatch(
      first.document,
      [
        settingsOp({
          names: [{ name: 'rate', sheet: 'sheet1', range: 'E3' }, settings.names![1]!],
        }),
      ],
      LIMITS,
      recalculateSheet(first.document),
      SHEET_ENGINES
    )
    if (moved.kind !== 'applied') throw new Error(moved.message)
    expect(Object.keys(moved.reached['sheet1'] ?? {}).toSorted()).toEqual(['C1', 'C3', 'C4'])
    expect(moved.document.sheets[0]!.cells['C1']?.v).toBe(5)
    expect(moved.document.sheets[0]!.cells['C3']?.v).toBe(6)
  })
})
