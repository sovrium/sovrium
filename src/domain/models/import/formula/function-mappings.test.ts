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
import {
  FORMULA_FUNCTION_MAPPINGS,
  formulaCoverage,
  lookupFormulaFunction,
} from './function-mappings'
import { SPECIAL_EMITTERS } from './special-emitters-service'
import type { FormulaDialect } from './ast'

const DIALECTS: readonly FormulaDialect[] = ['airtable', 'notion']

describe('FORMULA_FUNCTION_MAPPINGS', () => {
  test.each(DIALECTS)('%s lists each function once, upper-cased', (dialect) => {
    const sources = FORMULA_FUNCTION_MAPPINGS[dialect].map((row) => row.source)
    expect(new Set(sources).size).toBe(sources.length)
    expect(sources.every((source) => source === source.toUpperCase())).toBe(true)
  })

  test.each(DIALECTS)('%s: every special row names an emitter that exists', (dialect) => {
    const specials = FORMULA_FUNCTION_MAPPINGS[dialect].flatMap((row) =>
      row.outcome === 'mapped' && row.emit.kind === 'special' ? [row.emit.name] : []
    )
    expect(specials.every((name) => name in SPECIAL_EMITTERS)).toBe(true)
  })

  test.each(DIALECTS)('%s: every refusal carries a reason, every mapping an arity', (dialect) => {
    const rows = FORMULA_FUNCTION_MAPPINGS[dialect]
    expect(
      rows.every((row) =>
        row.outcome === 'mapped' ? row.arity[0] <= row.arity[1] : row.reason.length > 10
      )
    ).toBe(true)
  })

  test('the coverage of each table, pinned so a change to it is a reviewed change', () => {
    expect(formulaCoverage('airtable')).toEqual({ mapped: 53, degraded: 12, unsupported: 19 })
    expect(formulaCoverage('notion')).toEqual({ mapped: 41, degraded: 21, unsupported: 28 })
  })

  test('a row that maps only some calls says which, and a date part reads only fields', () => {
    expect(lookupFormulaFunction('airtable', 'YEAR')).toMatchObject({
      outcome: 'mapped',
      when: 'Its argument is a date or a date-and-time field, read in UTC',
    })
    expect(lookupFormulaFunction('notion', 'DATE')).toMatchObject({
      outcome: 'mapped',
      emit: { kind: 'special', name: 'day' },
    })
    expect(lookupFormulaFunction('airtable', 'RECORD_ID')).toMatchObject({
      outcome: 'mapped',
      note: expect.stringContaining('source_id'),
    })
  })
})

describe('lookupFormulaFunction', () => {
  test('finds a row by its upper-cased name', () => {
    expect(lookupFormulaFunction('airtable', 'IF')).toMatchObject({ outcome: 'mapped' })
    expect(lookupFormulaFunction('notion', 'DATEADD')).toMatchObject({ outcome: 'degraded' })
  })

  test('an unlisted function is unsupported, naming it and the dialect', () => {
    expect(lookupFormulaFunction('notion', 'VLOOKUP')).toEqual({
      source: 'VLOOKUP',
      outcome: 'unsupported',
      reason: 'VLOOKUP() is not a notion function this importer knows',
    })
  })
})
