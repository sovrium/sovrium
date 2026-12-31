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
import { SPECIAL_EMITTERS } from './special-emitters-service'
import { formulaFieldMap, translateFormula } from './translation-service'

const FIELDS = formulaFieldMap([
  { sourceId: 'fldName', label: 'Name', name: 'name', type: 'single-line-text' },
  { sourceId: 'fldN', label: 'N', name: 'n', type: 'number' },
  { sourceId: 'fldD', label: 'D', name: 'd', type: 'date' },
])

const airtable = (source: string) => translateFormula('airtable', source, FIELDS)
const notion = (source: string) => translateFormula('notion', source, FIELDS)
const text = (result: ReturnType<typeof airtable>): string => (result.ok ? result.formula : '')

describe('SPECIAL_EMITTERS', () => {
  test('emit the spreadsheet shapes as SQL both engines run', () => {
    expect(text(airtable('LEFT({Name}, {N})'))).toBe(
      'SUBSTR(name, 1, GREATEST(COALESCE(CAST(FLOOR(n) AS INTEGER), 0), 0))'
    )
    expect(text(airtable('RIGHT({Name}, 2)'))).toBe(
      'SUBSTR(name, GREATEST(LENGTH(name) - 2 + 1, 1))'
    )
    expect(text(airtable('REPLACE({Name}, 2, 3, "x")'))).toBe(
      "COALESCE(SUBSTR(name, 1, 1), '') || 'x' || COALESCE(SUBSTR(name, 5), '')"
    )
    expect(text(airtable('CEILING({N}, 5)'))).toBe('CEIL(n * 1.0 / 5) * 5')
    expect(text(airtable('ROUNDUP({N}, 2)'))).toBe('SIGN(n) * CEIL(ABS(n) * 100.0) / 100.0')
    expect(text(airtable('ROUNDDOWN({N}, -1)'))).toBe('TRUNC(n * 0.1) / 0.1')
    expect(text(airtable('LOG({N})'))).toBe('LOG(CASE WHEN n > 0 THEN n END)')
    expect(text(airtable('SQRT(16)'))).toBe('SQRT(16)')
    expect(text(airtable('SUM({N}, 2)'))).toBe('COALESCE(n, 0) + 2')
  })

  test("shift Notion's 0-based substring bounds", () => {
    expect(text(notion('substring(prop("Name"), 2, 5)'))).toBe('SUBSTR(name, 3, 3)')
    expect(text(notion('substring(prop("Name"), prop("N"))'))).toBe(
      'SUBSTR(name, CAST(FLOOR(n) AS INTEGER) + 1)'
    )
  })

  test('read empty() by the type of its argument', () => {
    expect(text(notion('empty(prop("N"))'))).toBe('COALESCE(n, 0) = 0')
    expect(text(notion('empty(prop("D"))'))).toBe('d IS NULL')
  })

  test('contains() with a computed needle also matches the empty needle', () => {
    expect(text(notion('contains(prop("Name"), prop("Name"))'))).toBe(
      "(REPLACE(COALESCE(name, ''), name, '') <> COALESCE(name, '') OR name = '')"
    )
    expect(text(notion('contains(prop("Name"), "")'))).toBe('TRUE')
  })

  test('refuse rounding to a computed number of places', () => {
    expect(airtable('ROUNDUP({N}, {N})')).toMatchObject({ ok: false, outcome: 'degraded' })
  })

  test('cover every name a table row may use', () => {
    expect(Object.keys(SPECIAL_EMITTERS).length).toBeGreaterThan(40)
  })
})
