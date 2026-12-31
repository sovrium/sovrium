/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  MAX_ROWS_PER_IMPORT_CALL,
  MAX_ROWS_PER_IMPORT_CHECK,
} from '@/domain/models/api/tables/record-import'
import {
  CALL_ROWS,
  CHECK_ROWS,
  checkSlices,
  joinLinks,
  sumOutcomes,
  uncheckedCalls,
} from './import-check'

const rowsHolding = (...notes: readonly string[]) =>
  notes.map((note) => ({ cells: [note], record: { fields: { note } } }))

describe('the checks of a file', () => {
  test('ask about no more rows than the server takes', () => {
    expect(CHECK_ROWS).toBe(MAX_ROWS_PER_IMPORT_CHECK)
    expect(CALL_ROWS).toBe(MAX_ROWS_PER_IMPORT_CALL)
    const [a, b, c, d, e] = rowsHolding('a', 'b', 'c', 'd', 'e')
    expect(checkSlices([a!, b!, c!, d!, e!], { most: 2 })).toEqual([[a!, b!], [c!, d!], [e!]])
    expect(checkSlices([])).toEqual([])
  })

  test('carry no more bytes than the server takes, a row too heavy alone in its own', () => {
    const [light, heavy, last] = rowsHolding('oak', 'é'.repeat(200), 'ash')
    const slices = checkSlices([light!, light!, heavy!, last!], { bytes: 200 })
    expect(slices).toEqual([[light!, light!], [heavy!], [last!]])
  })
})

describe('the calls of rows no check judged', () => {
  test('carry every row, as many as a call takes', () => {
    const rows = rowsHolding(...Array.from({ length: CALL_ROWS + 1 }, String))
    const { parts, mergeOn } = uncheckedCalls({ rows, strategy: 'skip', uniqueField: 'note' })
    expect(mergeOn).toBe('note')
    expect(parts.map(({ rows: sent }) => sent.length)).toEqual([CALL_ROWS, 1])
    expect(parts.at(-1)).toEqual({ strategy: 'match', rows: [CALL_ROWS] })
  })
})

describe('the answers of a file', () => {
  test('are counted together, a name added by two of them once', () => {
    const one = { added: 1, alreadyHere: 2, completed: 0, kept: 1, leftOut: 0 }
    expect(sumOutcomes([one, undefined, one])).toEqual({
      ...{ added: 2, alreadyHere: 4, completed: 0, kept: 2, leftOut: 0 },
    })
    expect(
      joinLinks([
        { field: 'company', tied: 2, added: ['Horizon'] },
        { field: 'manager', tied: 1, added: [] },
        { field: 'company', tied: 3, added: ['Horizon', 'Atelier Nord'] },
      ])
    ).toEqual([
      { field: 'company', tied: 5, added: ['Horizon', 'Atelier Nord'] },
      { field: 'manager', tied: 1, added: [] },
    ])
  })
})
