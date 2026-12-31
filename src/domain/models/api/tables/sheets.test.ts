/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { sheetSummarySchema } from './sheets'

const summary = {
  version: 5,
  cells: 12,
  bytes: 812,
  sheets: [
    { id: 'costs', name: 'Costs', cells: 12 },
    { id: 'notes', name: 'Notes', cells: 0 },
  ],
} as const

describe('sheet summary wire schema', () => {
  test('a summary names the sheets and counts cells, and holds no cell', () => {
    expect(Schema.decodeSync(sheetSummarySchema)(summary)).toEqual(summary)
  })

  test('encodes back to the same wire shape', () => {
    const decoded = Schema.decodeSync(sheetSummarySchema)(summary)
    expect(Schema.encodeSync(sheetSummarySchema)(decoded)).toEqual(summary)
  })

  test('refuses a fractional cell count', () => {
    expect(() => Schema.decodeSync(sheetSummarySchema)({ ...summary, cells: 12.5 })).toThrow()
  })

  test('refuses a sheet id outside letters, digits, underscore and hyphen', () => {
    expect(() =>
      Schema.decodeSync(sheetSummarySchema)({
        ...summary,
        sheets: [{ id: 'my costs', name: 'Costs', cells: 12 }],
      })
    ).toThrow()
  })
})
