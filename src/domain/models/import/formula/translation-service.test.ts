/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  formulaFieldMap,
  formulaValueTypeOf,
  quoteOriginalFormula,
  translateFormula,
} from './translation-service'
import type { FormulaDialect } from './ast'

/** A project table, as an adapter would describe it: id, source name, Sovrium name, type. */
const FIELDS = formulaFieldMap([
  { sourceId: 'fldName', label: 'Name', name: 'name', type: 'single-line-text' },
  { sourceId: 'fldHours', label: 'Hours', name: 'hours', type: 'number' },
  { sourceId: 'fldRate', label: 'Rate', name: 'rate', type: 'currency' },
  { sourceId: 'fldDone', label: 'Done', name: 'done', type: 'checkbox' },
  { sourceId: 'fldDue', label: 'Due', name: 'due', type: 'date' },
  { sourceId: 'fldStart', label: 'Start', name: 'start', type: 'datetime' },
  { sourceId: 'fldStatus', label: 'Status', name: 'status', type: 'single-select' },
  { sourceId: 'fldQty', label: 'Qty', name: 'qty', type: 'integer' },
])

type Expected =
  | { readonly formula: string; readonly resultType: string; readonly noted?: true }
  | { readonly refused: 'degraded' | 'unsupported' }

/**
 * Real-world formulas, in the shapes Airtable's formula field reference and
 * Notion's formula reference teach, each with the exact Sovrium text it
 * becomes or the outcome it is refused with. Every translated row was also
 * run on SQLite and PostgreSQL over the same records, and the two agreed.
 */
const CORPUS: readonly (readonly [FormulaDialect, string, Expected])[] = [
  ['airtable', '{Hours} * {Rate}', { formula: 'hours * rate', resultType: 'number' }],
  ['airtable', '{fldHours} * 80', { formula: 'hours * 80', resultType: 'number' }],
  [
    'airtable',
    '{Name} & " — " & {Status}',
    { formula: "COALESCE(name, '') || ' — ' || COALESCE(status, '')", resultType: 'text' },
  ],
  [
    'airtable',
    'CONCATENATE({Name}, " (", {Qty}, ")")',
    {
      formula: "COALESCE(name, '') || ' (' || COALESCE(CAST(qty AS TEXT), '') || ')'",
      resultType: 'text',
      noted: true,
    },
  ],
  [
    'airtable',
    'IF({Hours} > 10, "Overtime", "Regular")',
    { formula: "CASE WHEN hours > 10 THEN 'Overtime' ELSE 'Regular' END", resultType: 'text' },
  ],
  [
    'airtable',
    'IF({Done}, "✅", "❌")',
    { formula: "CASE WHEN done THEN '✅' ELSE '❌' END", resultType: 'text' },
  ],
  [
    'airtable',
    'IF(AND({Done}, {Hours} >= 8), "Full day", "")',
    { formula: "CASE WHEN done AND hours >= 8 THEN 'Full day' ELSE '' END", resultType: 'text' },
  ],
  [
    'airtable',
    'IF(OR({Status} = "Done", {Status} = "Archived"), 1, 0)',
    {
      formula: "CASE WHEN status = 'Done' OR status = 'Archived' THEN 1 ELSE 0 END",
      resultType: 'number',
    },
  ],
  [
    'airtable',
    'SWITCH({Status}, "Todo", "🔴", "Doing", "🟡", "Done", "🟢", "⚪")',
    {
      formula:
        "CASE WHEN status = 'Todo' THEN '🔴' WHEN status = 'Doing' THEN '🟡' WHEN status = 'Done' THEN '🟢' ELSE '⚪' END",
      resultType: 'text',
    },
  ],
  [
    'airtable',
    'ROUND({Hours} * {Rate} * 1.2, 2)',
    { formula: 'ROUND(hours * rate * 1.2, 2)', resultType: 'number' },
  ],
  [
    'airtable',
    'ROUNDUP({Hours}, 0)',
    { formula: 'SIGN(hours) * CEIL(ABS(hours) * 1.0) / 1.0', resultType: 'number' },
  ],
  [
    'airtable',
    'ROUNDDOWN({Rate} / 3, 1)',
    { formula: 'TRUNC(rate * 1.0 / 3 * 10.0) / 10.0', resultType: 'number' },
  ],
  [
    'airtable',
    'UPPER(LEFT({Name}, 1)) & LOWER(MID({Name}, 2, 100))',
    {
      formula:
        "COALESCE(UPPER(SUBSTR(name, 1, 1)), '') || COALESCE(LOWER(SUBSTR(name, 2, 100)), '')",
      resultType: 'text',
    },
  ],
  ['airtable', 'LEN(TRIM({Name}))', { formula: 'LENGTH(TRIM(name))', resultType: 'number' }],
  [
    'airtable',
    'SUBSTITUTE({Name}, " ", "-")',
    { formula: "REPLACE(name, ' ', '-')", resultType: 'text' },
  ],
  [
    'airtable',
    'RIGHT({Name}, 4)',
    { formula: 'SUBSTR(name, GREATEST(LENGTH(name) - 4 + 1, 1))', resultType: 'text' },
  ],
  [
    'airtable',
    'REPLACE({Name}, 1, 4, "ACME")',
    {
      formula: "COALESCE(SUBSTR(name, 1, 0), '') || 'ACME' || COALESCE(SUBSTR(name, 5), '')",
      resultType: 'text',
    },
  ],
  [
    'airtable',
    'IF({Name} = "", "Missing name", {Name})',
    {
      formula: "CASE WHEN COALESCE(name, '') = '' THEN 'Missing name' ELSE name END",
      resultType: 'text',
    },
  ],
  [
    'airtable',
    'IF({Due} = BLANK(), "No due date", "Scheduled")',
    {
      formula: "CASE WHEN due IS NULL THEN 'No due date' ELSE 'Scheduled' END",
      resultType: 'text',
    },
  ],
  [
    'airtable',
    'IS_BEFORE({Due}, TODAY())',
    { formula: 'due < CURRENT_DATE', resultType: 'boolean', noted: true },
  ],
  ['airtable', 'IF(IS_AFTER({Start}, NOW()), "Upcoming", "Started")', { refused: 'degraded' }],
  ['airtable', 'CREATED_TIME()', { formula: 'created_at', resultType: 'datetime' }],
  ['airtable', 'MOD({Qty}, 2) = 0', { formula: 'MOD(qty, 2) = 0', resultType: 'boolean' }],
  ['airtable', 'ABS({Hours} - 8)', { formula: 'ABS(hours - 8)', resultType: 'number' }],
  [
    'airtable',
    'SQRT(POWER({Hours}, 2) + POWER({Rate}, 2))',
    {
      formula:
        'SQRT(CASE WHEN POWER(hours, 2) + POWER(rate, 2) >= 0 THEN POWER(hours, 2) + POWER(rate, 2) END)',
      resultType: 'number',
    },
  ],
  [
    'airtable',
    'CEILING({Hours}, 0.5)',
    { formula: 'CEIL(hours * 1.0 / 0.5) * 0.5', resultType: 'number' },
  ],
  ['airtable', 'FLOOR({Rate}, 5)', { formula: 'FLOOR(rate * 1.0 / 5) * 5', resultType: 'number' }],
  ['airtable', 'INT({Hours})', { formula: 'FLOOR(hours)', resultType: 'number' }],
  [
    'airtable',
    'LOG({Rate}, 2)',
    { formula: 'LOG(2, CASE WHEN rate > 0 THEN rate END)', resultType: 'number' },
  ],
  [
    'airtable',
    'SUM({Hours}, {Qty}, 1)',
    { formula: 'COALESCE(hours, 0) + COALESCE(qty, 0) + 1', resultType: 'number' },
  ],
  ['airtable', 'NOT({Done})', { formula: 'NOT done', resultType: 'boolean' }],
  ['airtable', '-{Hours} + 10', { formula: '(-hours) + 10', resultType: 'number' }],
  [
    'airtable',
    '({Hours} + {Qty}) / 2',
    { formula: '(hours + qty) * 1.0 / 2', resultType: 'number' },
  ],
  [
    'airtable',
    '{Qty} / {Hours}',
    { formula: 'qty * 1.0 / NULLIF(hours, 0)', resultType: 'number' },
  ],
  ['airtable', 'DATESTR({Start})', { formula: 'CAST(start AS DATE)', resultType: 'date' }],
  [
    'airtable',
    'IF({Hours} > 0, {Hours} * {Rate}, "")',
    { formula: 'CASE WHEN hours > 0 THEN hours * rate ELSE NULL END', resultType: 'number' },
  ],
  [
    'airtable',
    'LEFT({Name}, {Hours})',
    {
      formula: 'SUBSTR(name, 1, GREATEST(COALESCE(CAST(FLOOR(hours) AS INTEGER), 0), 0))',
      resultType: 'text',
    },
  ],
  ['notion', 'prop("Hours") * prop("Rate")', { formula: 'hours * rate', resultType: 'number' }],
  [
    'notion',
    'prop("Name") + " (" + prop("Status") + ")"',
    { formula: "COALESCE(name, '') || ' (' || COALESCE(status, '') || ')'", resultType: 'text' },
  ],
  [
    'notion',
    'if(prop("Done"), "Complete", "Open")',
    { formula: "CASE WHEN done THEN 'Complete' ELSE 'Open' END", resultType: 'text' },
  ],
  [
    'notion',
    'prop("Hours") > 8 ? "Long" : "Short"',
    { formula: "CASE WHEN hours > 8 THEN 'Long' ELSE 'Short' END", resultType: 'text' },
  ],
  [
    'notion',
    'ifs(prop("Hours") >= 40, "Full time", prop("Hours") >= 20, "Part time", "Occasional")',
    {
      formula:
        "CASE WHEN hours >= 40 THEN 'Full time' WHEN hours >= 20 THEN 'Part time' ELSE 'Occasional' END",
      resultType: 'text',
    },
  ],
  ['notion', 'prop("Name").upper()', { formula: 'UPPER(name)', resultType: 'text' }],
  ['notion', 'prop("Name").length()', { formula: 'LENGTH(name)', resultType: 'number' }],
  [
    'notion',
    'substring(prop("Name"), 0, 4)',
    { formula: 'SUBSTR(name, 1, 4)', resultType: 'text' },
  ],
  ['notion', 'prop("Name").substring(5)', { formula: 'SUBSTR(name, 6)', resultType: 'text' }],
  [
    'notion',
    'contains(prop("Name"), "Corp")',
    {
      formula: "REPLACE(COALESCE(name, ''), 'Corp', '') <> COALESCE(name, '')",
      resultType: 'boolean',
    },
  ],
  [
    'notion',
    'empty(prop("Status"))',
    { formula: "COALESCE(status, '') = ''", resultType: 'boolean' },
  ],
  [
    'notion',
    'not prop("Done") and prop("Hours") > 0',
    { formula: 'NOT done AND hours > 0', resultType: 'boolean' },
  ],
  [
    'notion',
    'round(prop("Hours") * 100) / 100',
    { formula: 'ROUND(hours * 100) * 1.0 / 100', resultType: 'number', noted: true },
  ],
  [
    'notion',
    'lets(rate, prop("Rate"), hours, prop("Hours"), rate * hours * 1.2)',
    { formula: 'rate * hours * 1.2', resultType: 'number' },
  ],
  ['notion', 'let(x, prop("Qty"), x * x)', { formula: 'qty * qty', resultType: 'number' }],
  ['notion', 'prop("Qty") % 3', { formula: 'MOD(qty, 3)', resultType: 'number' }],
  ['notion', 'prop("Hours") ^ 2', { formula: 'POWER(hours, 2)', resultType: 'number' }],
  [
    'notion',
    'format(prop("Qty")) + " items"',
    { formula: "COALESCE(CAST(qty AS TEXT), '') || ' items'", resultType: 'text', noted: true },
  ],
  ['notion', 'today()', { formula: 'CURRENT_DATE', resultType: 'date', noted: true }],
  [
    'notion',
    'log2(prop("Qty"))',
    { formula: 'LOG(2, CASE WHEN qty > 0 THEN qty END)', resultType: 'number' },
  ],
  [
    'notion',
    'ln(prop("Hours"))',
    { formula: 'LN(CASE WHEN hours > 0 THEN hours END)', resultType: 'number' },
  ],
  [
    'notion',
    'pi() * prop("Hours") ^ 2',
    { formula: '3.141592653589793 * POWER(hours, 2)', resultType: 'number' },
  ],
  ['notion', 'prop("Done") == true', { formula: 'done = TRUE', resultType: 'boolean' }],
  [
    'notion',
    'prop("Status") != "Done" || prop("Qty") > 2',
    { formula: "status <> 'Done' OR qty > 2", resultType: 'boolean' },
  ],
  ['airtable', 'REGEX_REPLACE(LOWER({Name}), "[^a-z0-9]+", "-")', { refused: 'degraded' }],
  ['airtable', 'DATETIME_DIFF({Due}, TODAY(), "days")', { refused: 'degraded' }],
  ['airtable', 'DATEADD({Due}, 7, "days")', { formula: 'add_days(due, 7)', resultType: 'date' }],
  ['airtable', 'DATETIME_FORMAT({Due}, "w")', { refused: 'degraded' }],
  ['airtable', 'YEAR(TODAY())', { refused: 'degraded' }],
  ['airtable', 'FIND("@", {Name})', { formula: "strpos(name, '@')", resultType: 'number' }],
  ['airtable', 'MAX({Hours}, {Qty})', { refused: 'degraded' }],
  ['airtable', 'IF({Hours} > 0, {Hours}, "n/a")', { refused: 'degraded' }],
  ['airtable', '{Name} * 2', { refused: 'degraded' }],
  ['airtable', '{Due} + 1', { refused: 'degraded' }],
  ['airtable', 'T({Name})', { refused: 'unsupported' }],
  ['airtable', 'ARRAYJOIN({Tags}, ", ")', { refused: 'unsupported' }],
  ['airtable', 'XOR({Done}, {Done})', { refused: 'unsupported' }],
  ['airtable', 'WORKDAY({Due}, 5)', { refused: 'unsupported' }],
  ['airtable', 'IF({Hours} > 0', { refused: 'unsupported' }],
  ['airtable', '{Missing Field} + 1', { refused: 'unsupported' }],
  ['airtable', 'BLANK()', { refused: 'unsupported' }],
  [
    'airtable',
    'IF({Name} = "(", 1, 0)',
    { formula: "CASE WHEN name = '(' THEN 1 ELSE 0 END", resultType: 'number' },
  ],
  [
    'airtable',
    '"(" & {Name} & " ()"',
    { formula: "'(' || COALESCE(name, '') || ' ()'", resultType: 'text' },
  ],
  ['airtable', 'NOT_A_FUNCTION({Name})', { refused: 'unsupported' }],
  ['airtable', 'LEFT({Name})', { refused: 'unsupported' }],
  ['notion', 'toNumber(prop("Name"))', { refused: 'degraded' }],
  ['notion', 'dateBetween(prop("Due"), now(), "days")', { refused: 'degraded' }],
  ['notion', 'formatDate(prop("Due"), "YYYY-MM-DD")', { refused: 'degraded' }],
  ['notion', 'prop("Name").replaceAll("[aeiou]", "")', { refused: 'degraded' }],
  ['notion', 'prop("Tags").join(", ")', { refused: 'unsupported' }],
  ['notion', '[1, 2, 3].at(0)', { refused: 'unsupported' }],
  [
    'notion',
    'prop("Qty") + prop("Name")',
    {
      formula: "COALESCE(CAST(qty AS TEXT), '') || COALESCE(name, '')",
      resultType: 'text',
      noted: true,
    },
  ],
  ['notion', 'x + 1', { refused: 'unsupported' }],
  ['notion', 'prop("Name").padStart(10, "0")', { refused: 'unsupported' }],
  ['notion', 'prop("Hours").cbrt()', { refused: 'unsupported' }],
]

const translateCorpus = (): string =>
  JSON.stringify(CORPUS.map(([dialect, source]) => translateFormula(dialect, source, FIELDS)))

describe('translateFormula: the corpus', () => {
  test.each(CORPUS.map(([dialect, source, expected]) => [dialect, source, expected] as const))(
    '%s: %s',
    (dialect, source, expected) => {
      const result = translateFormula(dialect, source, FIELDS)
      if ('refused' in expected) {
        expect(result).toMatchObject({ ok: false, outcome: expected.refused })
        return
      }
      expect(result).toMatchObject({
        ok: true,
        formula: expected.formula,
        resultType: expected.resultType,
      })
      expect(result.ok && result.notes.length > 0).toBe(expected.noted === true)
    }
  )

  test('every refusal says why in a sentence', () => {
    const refusals = CORPUS.map(([dialect, source]) => translateFormula(dialect, source, FIELDS))
      .filter((result) => !result.ok)
      .map((result) => (result.ok ? '' : result.reason))
    expect(refusals.length).toBeGreaterThan(20)
    expect(refusals.every((reason) => reason.length > 15)).toBe(true)
  })

  test('the same input gives the same bytes', () => {
    expect(translateCorpus()).toBe(translateCorpus())
  })
})

describe('translateFormula: refusals name the construct', () => {
  test('a Postgres-only function is degraded, naming it', () => {
    const result = translateFormula('airtable', 'REGEX_MATCH({Name}, "^A")', FIELDS)
    expect(result).toMatchObject({ ok: false, outcome: 'degraded' })
    expect(result.ok ? '' : result.reason).toContain('REGEX_MATCH()')
  })

  test("a translation Sovrium's own formula check refuses is unsupported", () => {
    const fields = formulaFieldMap([
      { sourceId: 'fldOdd', label: 'Odd', name: 'odd-name', type: 'number' },
    ])
    const result = translateFormula('airtable', '{Odd} + 1', fields)
    expect(result.ok ? '' : result.reason).toContain("Sovrium's formula check")
  })

  test('an unknown field names the reference', () => {
    const result = translateFormula('notion', 'prop("Budget") * 2', FIELDS)
    expect(result.ok ? '' : result.reason).toContain('"Budget"')
  })
})

describe('formulaFieldMap', () => {
  test('keys every field by id and by name', () => {
    expect(FIELDS.get('fldHours')?.name).toBe('hours')
    expect(FIELDS.get('Hours')?.name).toBe('hours')
  })

  test('an id wins over a name that spells it', () => {
    const map = formulaFieldMap([
      { sourceId: 'a', label: 'b', name: 'first', type: 'number' },
      { sourceId: 'b', label: 'c', name: 'second', type: 'number' },
    ])
    expect(map.get('b')?.name).toBe('second')
  })
})

describe('formulaValueTypeOf', () => {
  test('reads a formula or rollup by its result type', () => {
    expect(formulaValueTypeOf('formula', 'number')).toBe('number')
    expect(formulaValueTypeOf('rollup', 'datetime')).toBe('datetime')
    expect(formulaValueTypeOf('formula')).toBe('unknown')
  })

  test('a field a formula cannot read as one scalar is unknown', () => {
    expect(formulaValueTypeOf('relationship')).toBe('unknown')
    expect(formulaValueTypeOf('multi-select')).toBe('unknown')
    expect(formulaValueTypeOf('checkbox')).toBe('boolean')
  })

  test('a lookup reads as the type of its value when it is known, unknown otherwise', () => {
    expect(formulaValueTypeOf('lookup', undefined, 'currency')).toBe('number')
    expect(formulaValueTypeOf('lookup', undefined, 'single-line-text')).toBe('text')
    expect(formulaValueTypeOf('lookup')).toBe('unknown')
    expect(formulaValueTypeOf('count')).toBe('number')
  })
})

describe('quoteOriginalFormula', () => {
  test('writes Airtable field ids back as the names the editor shows', () => {
    expect(
      quoteOriginalFormula('airtable', 'IF({fldDone}, "{fldName}", {fldHours} * 2)', FIELDS)
    ).toBe('IF({Done}, "{fldName}", {Hours} * 2)')
  })

  test('writes a Notion block-property reference back as prop("Name")', () => {
    expect(
      quoteOriginalFormula('notion', '{{notion:block_property:fldQty:0000:abc}} * 2', FIELDS)
    ).toBe('prop("Qty") * 2')
  })

  test('leaves an unknown reference as the source wrote it', () => {
    expect(quoteOriginalFormula('airtable', '{fldGone} + 1', FIELDS)).toBe('{fldGone} + 1')
  })
})
