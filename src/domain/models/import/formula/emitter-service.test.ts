/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */
import { describe, expect, test } from 'bun:test'
import { emitFormula } from './emitter-service'
import { parseFormula } from './parser-service'
import { formulaFieldMap } from './translation-service'
import type { FormulaDialect } from './ast'

const FIELDS = formulaFieldMap([
  { sourceId: 'fldA', label: 'A', name: 'a', type: 'number' },
  { sourceId: 'fldT', label: 'Tags', name: 'tags', type: 'multi-select' },
])

const emit = (dialect: FormulaDialect, source: string) => {
  const parsed = parseFormula(dialect, source)
  if (!parsed.ok) throw new Error(parsed.reason)
  return emitFormula(dialect, parsed.node, FIELDS)
}

describe('emitFormula', () => {
  test('maps field references to Sovrium names and carries their type', () => {
    expect(emit('airtable', '{fldA} + {A}')).toEqual({
      ok: true,
      formula: 'a + a',
      type: 'number',
      notes: [],
    })
  })

  test("carries a row's note beside the text", () => {
    expect(emit('airtable', 'IS_BEFORE(TODAY(), TODAY())')).toMatchObject({
      ok: true,
      notes: ['The date is computed when the record is written, not every time it is read'],
    })
  })

  test("refuses with the row's outcome and reason", () => {
    expect(emit('airtable', 'WEEKDAY(TODAY())')).toMatchObject({ ok: false, outcome: 'degraded' })
    expect(emit('airtable', 'XOR(TRUE(), FALSE())')).toMatchObject({
      ok: false,
      outcome: 'unsupported',
    })
  })

  test('refuses a call with the wrong number of arguments', () => {
    expect(emit('airtable', 'ABS(1, 2)')).toEqual({
      ok: false,
      outcome: 'unsupported',
      reason: 'ABS() is called with 2 arguments',
    })
  })

  test('refuses a formula whose result is blank or of unknown type', () => {
    expect(emit('airtable', 'BLANK()')).toMatchObject({ ok: false, outcome: 'unsupported' })
    expect(emit('airtable', '{Tags}')).toMatchObject({ ok: false, outcome: 'unsupported' })
  })

  test('refuses an unbound Notion name and a list', () => {
    expect(emit('notion', 'x')).toMatchObject({ ok: false, outcome: 'unsupported' })
    expect(emit('notion', '[1]')).toMatchObject({ ok: false, outcome: 'unsupported' })
  })

  test('flattens a chain of & into one join', () => {
    expect(emit('airtable', '"a" & "b" & "c"')).toMatchObject({ formula: "'a' || 'b' || 'c'" })
  })

  test('emits a Notion ternary as CASE', () => {
    expect(emit('notion', 'prop("A") > 1 ? "big" : "small"')).toMatchObject({
      formula: "CASE WHEN a > 1 THEN 'big' ELSE 'small' END",
      type: 'text',
    })
  })
})
