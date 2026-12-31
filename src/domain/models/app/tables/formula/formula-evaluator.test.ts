/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  evaluateSheetFormula,
  sheetFormulaResultOf,
  type SheetDefinitions,
  type SheetFormulaReader,
  type SheetFormulaResult,
  type SheetStepCounter,
} from './formula-evaluator'
import { parseSheetFormula } from './formula-sheet-parser'
import type { FormulaValue } from './catalogue/formula-value'

interface TestSheet {
  readonly name: string
  readonly rowCount: number
  readonly columnCount: number
  readonly cells: ReadonlyMap<string, FormulaValue>
}

const cellKey = (row: number, column: number) => `${row}:${column}`
const COLUMN = { A: 1, B: 2, C: 3, E: 5 } as const

const sheetOf = (
  name: string,
  values: Readonly<Record<string, string | number | boolean>>
): TestSheet => ({
  name,
  rowCount: 1000,
  columnCount: 26,
  cells: new Map(
    Object.entries(values).map(([address, value]): [string, FormulaValue] => {
      const column = COLUMN[address[0] as keyof typeof COLUMN]
      const row = Number(address.slice(1))
      const formulaValue: FormulaValue =
        typeof value === 'number'
          ? { kind: 'number', value }
          : typeof value === 'boolean'
            ? { kind: 'boolean', value }
            : { kind: 'text', value }
      return [cellKey(row, column), formulaValue]
    })
  ),
})

/** The document of the unit contract: `Sheet1` and a second sheet `Costs`. */
const SHEET1 = sheetOf('Sheet1', {
  A1: 'Item',
  B1: 'Amount',
  A2: 'Rent',
  B2: 2400,
  A3: 'Internet',
  B3: 89.9,
  A4: 'Coffee',
  B4: 120,
  B6: '12',
  B7: true,
})
const COSTS = sheetOf('Costs', { B2: 50 })

const reader = (
  extra: ReadonlyMap<string, FormulaValue> = new Map()
): SheetFormulaReader<TestSheet> => ({
  sheet: (qualifier) =>
    qualifier === undefined
      ? SHEET1
      : [SHEET1, COSTS].find((sheet) => sheet.name.toLowerCase() === qualifier.toLowerCase()),
  cell: (sheet, row, column) =>
    (sheet === SHEET1 ? extra.get(cellKey(row, column)) : undefined) ??
    sheet.cells.get(cellKey(row, column)) ?? { kind: 'blank' },
})

const UNBOUNDED = { take: () => true }

/** What a cell holding `formula` stores, its `=` included. */
const stored = (formula: string, extra?: ReadonlyMap<string, FormulaValue>): SheetFormulaResult => {
  const parsed = parseSheetFormula(formula.slice(1))
  if (!parsed.ok) return { v: '#ERROR!', e: 'parse' }
  return sheetFormulaResultOf(evaluateSheetFormula(parsed.tree, reader(extra), UNBOUNDED))
}

describe('evaluateSheetFormula', () => {
  test.each([
    ['=B2+B4', 2520],
    ['=SUM(B2:B4)', 2609.9],
    ['=0.1+0.2', 0.3],
    ['=B2*B3', 215_760],
    ['=-2^2', 4],
    ['=2^3^2', 64],
    ['=1+2&3', '33'],
    ['=A2&" "&B4', 'Rent 120'],
    ['=B6+1', 13],
    ['=SUM(B2:B7)', 2610.9],
    ['=B9+1', 1],
    ['=B9=0', true],
    ['=B9=""', true],
    ['=B9&"x"', 'x'],
    ['=IFERROR(B2/B9, 0)', 0],
    ['=ISERROR(B2/B9)', true],
    ['=IF(B9=0, 0, B2/B9)', 0],
    ['=Costs!B2*2', 100],
    ["='Costs'!B2+B2", 2450],
    ['=UPPER(A2)', 'RENT'],
    ['=upper(a2)', 'RENT'],
    ['="a"="A"', false],
  ])('%s stores %p', (formula, value) => {
    expect(stored(formula)).toEqual({ v: value })
  })

  test('an empty cell alone is blank', () => {
    expect(stored('=B9')).toEqual({ v: null })
  })

  test.each([
    ['=B2/B9', 'div0', '#DIV/0!'],
    ['=MOD(B2, 0)', 'div0', '#DIV/0!'],
    ['=A2+1', 'value', '#VALUE!'],
    ['=B2:B4', 'value', '#VALUE!'],
    ['=REPT("a", 40000)', 'value', '#VALUE!'],
    ['=10^400', 'num', '#NUM!'],
    ['=ERROR()', 'na', '#N/A'],
    ['=FOO(1)', 'name', '#NAME?'],
    ['=price', 'name', '#NAME?'],
    ['=TODAY()', 'name', '#NAME?'],
    ['=RECORD_ID()', 'name', '#NAME?'],
    ['=prop("title")', 'name', '#NAME?'],
    ["=to_char(B2, '9999')", 'name', '#NAME?'],
    ['={title}', 'parse', '#ERROR!'],
    ['=1 +', 'parse', '#ERROR!'],
    ['=Missing!A1', 'ref', '#REF!'],
    ['=AA1', 'ref', '#REF!'],
    ['=B1001', 'ref', '#REF!'],
  ])('%s stores the error %s', (formula, code, text) => {
    expect(stored(formula)).toEqual({ v: text, e: code as SheetFormulaResult['e'] })
  })

  test('an error passes through a formula that reads it, with its code', () => {
    const c1 = stored('=B2/B9')
    const extra = new Map<string, FormulaValue>([
      [cellKey(1, 3), { kind: 'error', cause: 'a division by zero' }],
    ])
    expect(c1.e).toBe('div0')
    expect(stored('=C1+1', extra)).toEqual({ v: '#DIV/0!', e: 'div0' })
  })

  test('counts a node per node evaluated and a cell per cell read, and stops past its counter', () => {
    const parsed = parseSheetFormula('SUM(B2:B4)+B2')
    if (!parsed.ok) throw new Error('unreadable')
    const counted: number[] = []
    const counter = { take: (steps: number) => (counted.push(steps), true) }
    evaluateSheetFormula(parsed.tree, reader(), counter)
    expect(counted.reduce((total, each) => total + each, 0)).toBe(4 + 3 + 1)
    const refused = evaluateSheetFormula(parsed.tree, reader(), { take: () => false })
    expect(refused.kind).toBe('error')
  })

  test('a defect inside an implementation reads as a value of the wrong type, never a throw', () => {
    const parsed = parseSheetFormula('B2+1')
    if (!parsed.ok) throw new Error('unreadable')
    const throwing: SheetFormulaReader<TestSheet> = {
      sheet: () => SHEET1,
      cell: () => {
        throw new Error('broken reader')
      },
    }
    expect(sheetFormulaResultOf(evaluateSheetFormula(parsed.tree, throwing, UNBOUNDED))).toEqual({
      v: '#VALUE!',
      e: 'value',
    })
  })

  test('stores -0 as 0 and rounds to 15 significant digits', () => {
    expect(stored('=-0')).toEqual({ v: 0 })
    expect(stored('=1/3')).toEqual({ v: 0.333_333_333_333_333 })
  })
})

/** The steps a formula's evaluation charges, in all. */
const chargedBy = (formula: string): number => {
  const parsed = parseSheetFormula(formula.slice(1))
  if (!parsed.ok) throw new Error('unreadable')
  const counted = { steps: 0 }
  const counter = { take: (steps: number) => ((counted.steps += steps), true) }
  evaluateSheetFormula(parsed.tree, reader(), counter)
  return counted.steps
}

/**
 * The budget a separation-sized run must meet, in milliseconds. The input is
 * sized so code of the wrong cost would take over ten seconds while the correct
 * code takes a few milliseconds alone, so a second tells the two apart with
 * load headroom.
 */
const SEPARATION_BUDGET_MS = 1000

/** One run of `work`, timed. */
const timedRun = (work: () => unknown): number => {
  const started = performance.now()
  work()
  return performance.now() - started
}

/**
 * The fastest of up to three timed runs, stopping at the first within the
 * budget (code that met it once has the right cost) or past ten times it (no
 * load explains that; only the wrong cost does).
 */
const fastestRun = (work: () => unknown, attemptsLeft = 3): number => {
  const ms = timedRun(work)
  if (attemptsLeft <= 1 || ms <= SEPARATION_BUDGET_MS || ms > SEPARATION_BUDGET_MS * 10) {
    return ms
  }
  return Math.min(ms, fastestRun(work, attemptsLeft - 1))
}

// Asserted as steps and, where only time tells linear from quadratic, as a separation budget:
// the time bounds are held by the opt-in bench, sheet-formula-bench.test.ts
// (RUN_SHEET_FORMULA_BENCH=1).
describe('the work a text function may do', () => {
  // Each charges its nodes and its inputs, and nothing for a result past 32,768 characters,
  // which would cost at least 1,025 steps more: every text is charged before it is built.
  test.each([
    ['=PADSTART("a", 1E300, "x")', 6],
    ['=PADEND("a", 40000, "x")', 6],
    ['=LPAD("42", 32769, "*")', 6],
    ['=LPAD("42", 1E300, "*")', 6],
    ['=BASE(1, 2, 1E300)', 4],
    ['=BASE(255, 16, 32769)', 4],
    ['=SUBSTITUTE(REPT("a",32768),"a",REPT("b",32768))', 4107],
    ['=REPLACE(REPT("a",32768),"a",REPT("b",32768))', 4107],
    ['=REPT("a", 32769)', 4],
    ['=CHR(1114112)', 2],
    ['=CHR(55296)', 2],
    ['=CHR(57343)', 2],
    ['=CHR(0)', 2],
  ] as const)('%s is #VALUE!, charging %d steps and building no result', (formula, steps) => {
    expect(stored(formula)).toEqual({ v: '#VALUE!', e: 'value' })
    expect(chargedBy(formula)).toBe(steps)
  })

  test.each([
    ['=BASE(255, 16, 8)', '000000FF'],
    ['=CHR(55295)', '\uD7FF'],
    ['=CHR(65536)', '\u{10000}'],
    ['=LEN(REPT("a", 32768))', 32_768],
    ['=FIND("na", "banana", 4)', 5],
    ['=FIND("ä", "aäb")', 2],
    ['=FIND("b", "😀b")', 2],
    ['=SEARCH("NA", "banana")', 3],
    ['=STRPOS("😀b", "b")', 2],
    ['=MID("😀ab", 2, 1)', 'a'],
    ['=RIGHT("a😀", 1)', '😀'],
    ['=REVERSE("a😀b")', 'b😀a'],
    ['=SUBSTITUTE("a-b-c", "-", "+", 2)', 'a-b+c'],
    ['=SPLIT_PART("a,b,c", ",", 3)', 'c'],
    ['=ISEMAIL("ana@example.com")', true],
    ['=ISEMAIL("ana@example")', false],
  ])('%s stores %p', (formula, value) => {
    expect(stored(formula)).toEqual({ v: value })
  })

  test('REPT stores a text of exactly 32768 characters whole', () => {
    expect(String(stored('=REPT("a", 32768)').v)).toHaveLength(32_768)
  })

  test('ENCODE_URI and ENCODE_URL_COMPONENT of a lone surrogate are #VALUE!', () => {
    const extra = new Map<string, FormulaValue>([
      [cellKey(1, 3), { kind: 'text', value: '\uD800' }],
    ])
    expect(stored('=ENCODE_URI(C1)', extra)).toEqual({ v: '#VALUE!', e: 'value' })
    expect(stored('=ENCODE_URL_COMPONENT(C1)', extra)).toEqual({ v: '#VALUE!', e: 'value' })
  })

  test.each([
    ['FIND', (n: number) => `=FIND(REPT("a",${n / 2})&"b",REPT("a",${n}))`, { v: 0 }],
    ['SEARCH', (n: number) => `=SEARCH(REPT("a",${n / 2})&"b",REPT("a",${n}))`, { v: null }],
    ['STRPOS', (n: number) => `=STRPOS(REPT("a",${n}),REPT("a",${n / 2})&"b")`, { v: 0 }],
  ] as const)(
    '%s of a long needle in a long text misses, in linear time: 100 searches within the separation budget',
    (_, formulaOf, missed) => {
      // A text is capped at 32,768 characters, so the separation comes from repeating the
      // search. Comparing the 16,001-character needle at each of the 16,000 places it could
      // start is 256 million comparisons, about 170 ms per search as a tight loop, so about
      // 17 s for 100; the engine's own search takes milliseconds.
      expect(stored(formulaOf(32_000))).toEqual(missed)
      const ms = fastestRun(() => {
        for (let turn = 0; turn < 100; turn += 1) stored(formulaOf(32_000))
      })
      expect(ms).toBeLessThan(SEPARATION_BUDGET_MS)
    },
    60_000
  )
})

describe('INDEX counts from 1', () => {
  test.each([
    ['=INDEX(B2:B4, 1)', 2400],
    ['=INDEX(B2:B4, 3)', 120],
    ['=INDEX(A1:B4, 3, 2)', 89.9],
    ['=INDEX(A2:B2, 2)', 2400],
    ['=INDEX(B2, 1)', 2400],
    ['=INDEX(B2:B4, 1.9)', 2400],
    ['=INDEX(SPLIT("a,b,c"), 2)', 'b'],
    ['=AT(SPLIT("a,b,c"), 1)', 'b'],
  ])('%s stores %p', (formula, value) => {
    expect(stored(formula)).toEqual({ v: value })
  })

  test.each([
    ['=INDEX(B2:B4, 4)', 'ref'],
    ['=INDEX(A1:B4, 2, 3)', 'ref'],
    ['=INDEX(SPLIT("a,b"), 3)', 'ref'],
    ['=INDEX(A1:B4, 2)', 'value'],
    ['=INDEX(B2:B4, 0)', 'value'],
    ['=INDEX(B2:B4, -1)', 'value'],
    ['=INDEX(B2:B4, B9)', 'value'],
  ])('%s stores the error %s', (formula, code) => {
    expect(stored(formula).e).toBe(code as SheetFormulaResult['e'])
  })

  test('INDEX over a range reads the one cell it answers, not the range', () => {
    const parsed = parseSheetFormula('INDEX(A1:Z1000, 2, 2)')
    if (!parsed.ok) throw new Error('unreadable')
    const counted: number[] = []
    const counter = { take: (steps: number) => (counted.push(steps), true) }
    const value = evaluateSheetFormula(parsed.tree, reader(), counter)
    expect(value).toEqual({ kind: 'number', value: 2400 })
    expect(counted.reduce((total, each) => total + each, 0)).toBe(5)
  })
})

describe('comparisons across kinds, and the count of arguments', () => {
  test.each([
    ['=A2=B2', false],
    ['=A2<>B2', true],
    ['=B2<A2', true],
    ['=A2>B2', true],
    ['=B6=12', false],
    ['=B6+0=12', true],
    ['=B7=1', false],
    ['=B7>A2', true],
    ['=B7>B2', true],
    ['="a"<"b"', true],
    ['=B9<A2', true],
    ['=B9=0', true],
    ['=TRUE=1', false],
  ])('%s stores %p', (formula, value) => {
    expect(stored(formula)).toEqual({ v: value })
  })

  test.each([
    ['=LEN("a", "b")', 'na'],
    ['=ROUND()', 'na'],
    ['=ERROR()', 'na'],
    ['=FOO(1)', 'name'],
  ])('%s stores the error %s', (formula, code) => {
    expect(stored(formula).e).toBe(code as SheetFormulaResult['e'])
  })
})

/** The definitions of the unit contract: three names and the functions over them. */
const NAMES: Readonly<Record<string, string>> = {
  amounts: 'B2:B4',
  vat_rate: 'E1',
  Rent: 'B2',
  x: 'B3',
}

const FUNCTIONS: readonly (readonly [string, readonly string[], string])[] = [
  ['WITH_VAT', ['amount'], '=amount*(1+vat_rate)'],
  ['DOUBLE_VAT', ['amount'], '=WITH_VAT(WITH_VAT(amount))'],
  ['MY_TOTAL', ['values'], '=SUM(values)'],
  ['COMPOUND', ['amount', 'years'], '=IF(years<=0, amount, COMPOUND(amount*1.1, years-1))'],
  ['TWICE', ['x'], '=x*2'],
  ['SAFE_RATIO', ['a', 'b'], '=IFERROR(a/b, 0)'],
  ['DEPTH', ['n'], '=IF(n<=0, 0, 1+DEPTH(n-1))'],
  ['FIB', ['n'], '=IF(n<2, n, FIB(n-1)+FIB(n-2))'],
  ['TITLE_OF', ['y'], '=title'],
  ['THIS_RECORD', [], '=RECORD_ID()'],
  ['CLOCK', [], '=TODAY()'],
  ['SHOUT', ['t'], '=REPT(t, 40000)'],
  ['READ_X', ['x'], '=x'],
]

const treeOf = (text: string) => {
  const parsed = parseSheetFormula(text)
  if (!parsed.ok) throw new Error(`unreadable: ${text}`)
  return parsed.tree
}

const DEFINITIONS: SheetDefinitions = {
  range: (key) => {
    const entry = Object.entries(NAMES).find(([name]) => name.toUpperCase() === key)
    return entry === undefined ? undefined : treeOf(`Sheet1!${entry[1]}`)
  },
  fn: (key) => {
    const entry = FUNCTIONS.find(([name]) => name === key)
    return entry === undefined
      ? undefined
      : { params: entry[1].map((param) => param.toUpperCase()), body: treeOf(entry[2].slice(1)) }
  },
}

const RATE = new Map<string, FormulaValue>([['1:5', { kind: 'number', value: 0.2 }]])

/** What a cell holding `formula` stores, read with the definitions, and the steps it took. */
const defined = (formula: string, steps: SheetStepCounter = UNBOUNDED): SheetFormulaResult => {
  const parsed = parseSheetFormula(formula.slice(1))
  if (!parsed.ok) return { v: '#ERROR!', e: 'parse' }
  return sheetFormulaResultOf(evaluateSheetFormula(parsed.tree, reader(RATE), steps, DEFINITIONS))
}

const codeOf = (result: SheetFormulaResult) => result.e ?? result.v

/** The steps a formula read with the definitions takes in all. */
const counted = (formula: string): number => {
  const taken = { steps: 0 }
  defined(formula, {
    take: (steps: number) => {
      taken.steps += steps
      return true
    },
  })
  return taken.steps
}

describe('evaluateSheetFormula with the document’s definitions', () => {
  test.each([
    ['=SUM(amounts)', 2609.9],
    ['=SUM(AMOUNTS)', 2609.9],
    ['=vat_rate*100', 20],
    ['=rent*12', 28_800],
    ['=amounts', 'value'],
    ['=amounts()', 'name'],
    ['=Sheet1!amounts', 'parse'],
    ['=budget_total', 'name'],
    ['=WITH_VAT(B2)', 2880],
    ['=with_vat(B4)', 144],
    ['=DOUBLE_VAT(100)', 144],
    ['=MY_TOTAL(B2:B4)', 2609.9],
    ['=MY_TOTAL(amounts)', 2609.9],
    ['=COMPOUND(100, 2)', 121],
    ['=COMPOUND(100, 0)', 100],
    ['=WITH_VAT(B2, 1)', 'na'],
    ['=WITH_VAT()', 'na'],
    ['=WITH_VAT(1,5)', 'na'],
    ['=TAX(B2)', 'name'],
    ['=TWICE(B2/B9)', 'div0'],
    ['=SAFE_RATIO(B2, B9)', 0],
    ['=SAFE_RATIO(B2, B4)', 20],
    ['=TWICE(A2)', 'value'],
    ['=TWICE(B9)', 0],
    ['=DEPTH(31)', 31],
    ['=DEPTH(32)', 'num'],
    ['=FIB(10)', 55],
    ['=TITLE_OF(1)', 'name'],
    ['=THIS_RECORD()', 'name'],
    ['=CLOCK()', 'name'],
    ['=SHOUT("a")', 'value'],
  ] as const)('%s gives %p', (formula, expected) => {
    expect(codeOf(defined(formula))).toBe(expected)
  })

  test('a placeholder is read before a named range of its name', () => {
    expect(defined('=READ_X(7)')).toEqual({ v: 7 })
    expect(defined('=x')).toEqual({ v: 89.9 })
  })

  test('the 33rd open call is #NUM! without evaluating its body: no node of it counted', () => {
    // From DEPTH(31) to DEPTH(32), the 32nd call takes the else branch (one node more than
    // its base case) and the 33rd costs its own node alone: no argument, no body.
    expect(counted('=DEPTH(32)') - counted('=DEPTH(31)')).toBe(2)
    expect(counted('=DEPTH(2)') - counted('=DEPTH(1)')).toBe(12)
  })

  test('a call charges one step and one per argument bound before its body runs', () => {
    const takes: number[] = []
    defined('=TWICE(5)', {
      take: (steps: number) => {
        takes.push(steps)
        return true
      },
    })
    // The call node, the call, the argument 5, its binding, then the body x*2: its run, x, 2.
    expect(takes.slice(0, 4)).toEqual([1, 1, 1, 1])
    expect(takes.reduce((total, steps) => total + steps, 0)).toBe(7)
  })

  test('FIB(25) stops at exactly 1,000,000 steps, taking none past them', () => {
    const counter = { used: 0, refused: false }
    const result = defined('=FIB(25)', {
      take: (steps: number) => {
        counter.refused = counter.refused || counter.used + steps > 1_000_000
        if (!counter.refused) counter.used += steps
        return !counter.refused
      },
    })
    expect(counter.refused).toBe(true)
    expect(counter.used).toBe(1_000_000)
    expect(result.e).toBe('parse')
  })
})
