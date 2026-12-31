/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { pageImportRefusalCodeSchema } from '@/domain/models/api/admin/design-system/page-import-report'
import { pageRoundTripTablesSchema } from '@/domain/models/api/admin/design-system/page-node-map'
import { PAGE_ROUND_TRIP_TABLES, roundTripGuideOf } from './page-round-trip-guide-service'

describe('PAGE_ROUND_TRIP_TABLES', () => {
  test('holds to its contract, and has a row for every refusal code', () => {
    expect(decodeSafe(pageRoundTripTablesSchema)(PAGE_ROUND_TRIP_TABLES).success).toBe(true)
    const refused = JSON.stringify(PAGE_ROUND_TRIP_TABLES.refused)
    for (const code of pageImportRefusalCodeSchema.literals) expect(refused).toContain(code)
  })
})

describe('roundTripGuideOf', () => {
  test('renders every row under its table, the same bytes every time', () => {
    const guide = roundTripGuideOf(PAGE_ROUND_TRIP_TABLES)
    for (const row of [
      ...PAGE_ROUND_TRIP_TABLES.carried,
      ...PAGE_ROUND_TRIP_TABLES.kept,
      ...PAGE_ROUND_TRIP_TABLES.refused,
    ]) {
      expect(guide).toContain(row.edit)
      expect(guide).toContain(row.outcome)
    }
    expect(roundTripGuideOf(PAGE_ROUND_TRIP_TABLES)).toBe(guide)
  })

  test('keeps a cell on its row when it holds a pipe', () => {
    const guide = roundTripGuideOf({
      carried: [{ edit: 'a | b', outcome: 'c' }],
      kept: [],
      refused: [],
    })
    expect(guide).toContain('| a \\| b | c |')
  })
})
