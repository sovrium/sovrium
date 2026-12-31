/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { checkFormula, checkTableFormulas, type FormulaTableField } from './formula-load-validation'

/**
 * The budget a separation-sized run must meet, in milliseconds. The input is
 * sized so code of the wrong cost would take over ten seconds while the correct
 * code takes a few milliseconds alone, so a second tells the two apart with
 * load headroom.
 */
const SEPARATION_BUDGET_MS = 1000

/** One run of `work`, timed. */
const timedRun = <A>(work: () => A): { readonly value: A; readonly ms: number } => {
  const started = performance.now()
  const value = work()
  return { value, ms: performance.now() - started }
}

/**
 * The fastest of up to three timed runs, stopping at the first within the
 * budget (code that met it once has the right cost) or past ten times it (no
 * load explains that; only the wrong cost does).
 */
const fastestRun = <A>(
  work: () => A,
  attemptsLeft = 3
): { readonly value: A; readonly ms: number } => {
  const run = timedRun(work)
  if (attemptsLeft <= 1 || run.ms <= SEPARATION_BUDGET_MS || run.ms > SEPARATION_BUDGET_MS * 10) {
    return run
  }
  const next = fastestRun(work, attemptsLeft - 1)
  return next.ms < run.ms ? next : run
}

const sentence = (table: string, fields: readonly FormulaTableField[], field: string): string => {
  const formula = fields.find((each) => each.name === field)?.formula ?? ''
  const checked = checkFormula({ table, field, formula, fields })
  return checked.ok ? `reads ${checked.reads.join(', ')}` : checked.sentence
}

const scores: readonly FormulaTableField[] = Array.from({ length: 101 }, (_, index) => ({
  name: `q${index + 1}`,
  type: 'integer',
}))
const survey = (text: string) => [...scores, { name: 'score', type: 'formula', formula: text }]

describe('checkFormula — the ceilings (S4a, S4b, S4c)', () => {
  test('the length is checked before the text is read', () => {
    const tooLong = `q1 + LEN("${'survey '.repeat(1200)}")`
    expect(sentence('answers', survey(tooLong), 'score')).toBe(
      `Formula field 'score' of table 'answers' is ${tooLong.length} characters long; a formula holds at most 8192.`
    )
  })

  test('the depth counts calls and operators', () => {
    expect(sentence('answers', survey(`${'ABS('.repeat(65)}q1${')'.repeat(65)}`), 'score')).toBe(
      "Formula field 'score' of table 'answers' nests 65 levels deep; a formula nests at most 64."
    )
    expect(sentence('answers', survey(`${'ABS('.repeat(64)}q1${')'.repeat(64)}`), 'score')).toBe(
      'reads q1'
    )
  })

  test('at most 100 distinct fields', () => {
    expect(
      sentence('answers', survey(`SUM(${scores.map((field) => field.name).join(', ')})`), 'score')
    ).toBe(
      "Formula field 'score' of table 'answers' reads 101 fields; a formula reads at most 100."
    )
  })
})

const notes = (text: string) => [
  { name: 'title', type: 'single-line-text' },
  { name: 'assignee', type: 'user' },
  { name: 'leak', type: 'formula', formula: text },
]
const leak = (text: string) => sentence('notes', notes(text), 'leak')

describe('checkFormula — the vocabulary (S1, S2, S2b, S3, S6, S9, S12)', () => {
  test('SQL outside the language', () => {
    expect(leak('(SELECT title FROM notes LIMIT 1)')).toContain(
      'uses SELECT, which a formula cannot use'
    )
    expect(leak('notes.title')).toContain('uses notes.title, which a formula cannot use')
    expect(leak('title; DROP TABLE notes')).toContain('uses ;, which a formula cannot use')
    expect(leak("pg_read_file('/etc/hosts')")).toBe(
      "Formula field 'leak' of table 'notes' calls pg_read_file(), which is not a formula function."
    )
  })

  test('an unknown function names the nearest spelling', () => {
    expect(leak('UPPERCASE(title)')).toBe(
      "Formula field 'leak' of table 'notes' calls UPPERCASE(), which is not a formula function. Did you mean UPPER()?"
    )
  })

  test('arity and a literal of the wrong type', () => {
    expect(leak('LEFT()')).toBe(
      "Formula field 'leak' of table 'notes' calls LEFT() with 0 arguments; LEFT() takes 1 or 2."
    )
    expect(leak("ROUND('ten', 2)")).toBe(
      "Formula field 'leak' of table 'notes' gives ROUND() a text where it takes a number."
    )
    expect(leak("ROUND('12', 2)")).toBe('reads ')
    expect(leak('ROUND(title, 2)')).toBe('reads title')
  })

  test('a cell, current outside a list function, and EMAIL()', () => {
    expect(leak('B2 + 1')).toContain('reads B2, a cell reference')
    expect(leak('UPPER(current)')).toContain('uses current outside a list function')
    expect(leak('EMAIL(assignee)')).toContain('calls EMAIL(), which a formula cannot use')
  })

  test('an unknown field is named with its formula, and a function neither database runs is refused', () => {
    expect(leak('body & title')).toBe(
      "Invalid field reference: field 'body' not found in formula 'body & title'"
    )
    expect(leak('flatten(title)')).toContain(
      'calls flatten(), which runs on neither SQLite nor PostgreSQL'
    )
  })

  test('the unreadable sentence names the character', () => {
    expect(leak('title +')).toBe(
      "Formula field 'leak' of table 'notes' cannot be read at character 8: an operator is missing its operand."
    )
  })
})

describe('checkFormula — references and scopes', () => {
  const contacts: readonly FormulaTableField[] = [
    { name: 'first_name', label: 'First Name', type: 'single-line-text' },
    { name: 'tags', type: 'multi-select' },
    { name: 'f', type: 'formula', formula: '' },
  ]
  const reads = (text: string) =>
    sentence(
      'contacts',
      contacts.map((field) => (field.name === 'f' ? { ...field, formula: text } : field)),
      'f'
    )

  test('a label in braces, prop() and field(), and a name in any case', () => {
    expect(reads('{First Name} & prop("first name") & field(\'FIRST_NAME\') & FIRST_NAME')).toBe(
      'reads first_name'
    )
  })

  test('current inside a list function, and a let name after it', () => {
    expect(reads('ARRAYJOIN(map(tags, UPPER(current)), "/")')).toBe('reads tags')
    expect(reads('let(greeting, "Hi ", greeting & first_name)')).toBe('reads first_name')
  })

  test('a pattern, a locale and a zone are checked when written as text', () => {
    expect(reads("REGEX_MATCH(first_name, '(a+)\\1')")).toContain('a pattern a formula cannot run')
    expect(reads("DATETIME_FORMAT(first_name, 'LL', 'ja')")).toContain("asks for the locale 'ja'")
    expect(reads("SET_TIMEZONE(first_name, 'Europe/Paris')")).toBe('reads first_name')
    expect(reads("SET_TIMEZONE(first_name, 'Paris')")).toContain("asks for the time zone 'Paris'")
  })
})

describe('checkTableFormulas', () => {
  test('names the circle from its first field in the table, following the references', () => {
    expect(
      checkTableFormulas('ledger', [
        { name: 'amount', type: 'decimal' },
        { name: 'net', type: 'formula', formula: 'gross - tax' },
        { name: 'tax', type: 'formula', formula: 'gross * 0.2' },
        { name: 'gross', type: 'formula', formula: 'net + amount' },
      ])
    ).toBe(
      "Formula fields of table 'ledger' read each other in a circle: net → gross → net. Remove one of these references."
    )
  })

  test('answers nothing for a table whose formulas all load', () => {
    expect(
      checkTableFormulas('orders', [
        { name: 'qty', type: 'integer' },
        { name: 'total', type: 'formula', formula: 'qty * 2' },
        { name: 'label', type: 'formula', formula: "total || ' items'" },
      ])
    ).toBeUndefined()
  })
})

/** Each formula reads the two before it: many paths, a small table, no circle. */
const denseLedger = (length: number): readonly FormulaTableField[] => [
  { name: 'base', type: 'decimal' },
  { name: 'f1', type: 'formula', formula: 'base + 1' },
  { name: 'f2', type: 'formula', formula: 'f1 + base' },
  ...Array.from({ length: length - 2 }, (_, index) => ({
    name: `f${index + 3}`,
    type: 'formula',
    formula: `f${index + 2} + f${index + 1}`,
  })),
]

const columns: readonly FormulaTableField[] = Array.from({ length: 66 }, (_, index) => ({
  name: `f${index + 1}`,
  type: 'integer',
}))

describe('linear checks and what a level is', () => {
  // The circle check visits each formula once. Walking every path takes over
  // a second at 28 formulas and grows by the golden ratio with each formula,
  // so about a minute at 36; visiting each once, a few milliseconds.
  test('checks a dense chain of 36 formulas for a circle in linear time', () => {
    const ledger = denseLedger(36)
    const { value: sentence, ms } = fastestRun(() => checkTableFormulas('ledger', ledger))
    expect(sentence).toBeUndefined()
    expect(ms).toBeLessThan(SEPARATION_BUDGET_MS)
  })

  // A run of operators of one level is one level.
  test.failing('reads a sum of 66 fields as one level, not 65', () => {
    const total = columns.map((column) => column.name).join(' + ')
    expect(
      sentence('ledger', [...columns, { name: 'total', type: 'formula', formula: total }], 'total')
    ).toBe(`reads ${columns.map((column) => column.name).join(', ')}`)
  })

  // Parentheses add no level.
  test('reads 70 nested parentheses as no level at all', () => {
    const wrapped = `${'('.repeat(70)}q1${')'.repeat(70)}`
    expect(sentence('answers', survey(wrapped), 'score')).toBe('reads q1')
  })
})
