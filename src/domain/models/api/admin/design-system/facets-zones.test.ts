/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { designZoneRowSchema } from './facets-zones'

// ---------------------------------------------------------------------------
// Zone rows — the inherited voice fields
// ---------------------------------------------------------------------------

describe('designZoneRowSchema — inherited voice fields', () => {
  const zone = {
    pattern: '/blog/*',
    zone: 'marketing',
    hasVoiceOverride: true,
    inherited: [{ name: 'pronoun' }, { name: 'avoid' }],
    inheritedCount: 2,
  }

  test('accepts a zone naming the fields it inherits', () => {
    expect(decodeSafe(designZoneRowSchema)(zone).success).toBe(true)
  })

  test('accepts a zone that inherits nothing', () => {
    // A zone overriding every field the app declares. `0` and `[]` are an
    // ANSWER — the caption saying it still writes under the app's rules would
    // be false for this row — so both must decode rather than being modelled as
    // an absence.
    expect(
      decodeSafe(designZoneRowSchema)({ ...zone, inherited: [], inheritedCount: 0 }).success
    ).toBe(true)
  })

  test('refuses inherited names published as bare strings', () => {
    // ROWS, not strings: `rowsKey` hands a template a RECORD and `$record.`
    // names a field of one, so a bare string arrives unprintable.
    expect(
      decodeSafe(designZoneRowSchema)({ ...zone, inherited: ['pronoun', 'avoid'] }).success
    ).toBe(false)
  })

  test('refuses a row omitting the count', () => {
    // The gate is not optional. `visibility.record` over an absent field does
    // not fire, so an omitted count would silently never gate anything and read
    // exactly like a correct render.
    const { inheritedCount: _dropped, ...withoutCount } = zone
    expect(decodeSafe(designZoneRowSchema)(withoutCount).success).toBe(false)
  })

  test('refuses a row omitting the list', () => {
    const { inherited: _dropped, ...withoutList } = zone
    expect(decodeSafe(designZoneRowSchema)(withoutList).success).toBe(false)
  })
})
