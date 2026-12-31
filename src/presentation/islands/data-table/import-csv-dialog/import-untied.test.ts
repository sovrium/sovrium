/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { untiedNamesOf } from './import-untied'

describe('untiedNamesOf', () => {
  test('gives each name once, by link and by reason, and leaves out the notes about a row', () => {
    expect(
      untiedNamesOf([
        { row: 0, reason: 'several', field: 'company', value: 'Horizon', count: 2 },
        { row: 1, reason: 'several', field: 'company', value: 'Horizon', count: 2 },
        { row: 1, reason: 'differs', field: 'email', value: 'ana@example.com' },
        { row: 2, reason: 'missing-field', field: 'company', value: 'Nordic', missing: ['city'] },
        { row: 3, reason: 'several', field: 'company', value: 'Atlas', count: 3 },
      ])
    ).toEqual([
      { field: 'company', reason: 'several', names: ['Horizon', 'Atlas'], missing: [] },
      { field: 'company', reason: 'missing-field', names: ['Nordic'], missing: ['city'] },
    ])
  })
})
