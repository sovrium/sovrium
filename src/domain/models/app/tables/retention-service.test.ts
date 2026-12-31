/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { retentionCutoff, tableRetentionPlans } from './retention-service'

describe('tableRetentionPlans', () => {
  test('plans only the tables declaring retention, defaulting to created_at', () => {
    const plans = tableRetentionPlans([
      {
        name: 'events',
        fields: [{ name: 'received_at', type: 'datetime' }],
        retention: { field: 'received_at', days: 30 },
      },
      { name: 'checks', fields: [], retention: { days: 7 } },
      {
        name: 'totals',
        fields: [{ name: 'day', type: 'date' }],
        retention: { field: 'day', days: 30 },
      },
      { name: 'notes', fields: [] },
    ])
    expect(plans).toEqual([
      { tableName: 'events', column: 'received_at', compare: 'instant', days: 30 },
      { tableName: 'checks', column: 'created_at', compare: 'instant', days: 7 },
      { tableName: 'totals', column: 'day', compare: 'day', days: 30 },
    ])
  })

  test('plans nothing for an app without tables', () => {
    expect(tableRetentionPlans(undefined)).toEqual([])
  })
})

describe('retentionCutoff', () => {
  test('is midnight of the day `days` days before today, in the operator zone', () => {
    const now = new Date('2026-10-09T18:00:00Z')
    expect(retentionCutoff(now, 'UTC', 30)).toEqual({
      instant: new Date('2026-09-09T00:00:00.000Z'),
      day: '2026-09-09',
    })
    // In Paris (UTC+2 in September) that midnight is 22:00 UTC the day before.
    expect(retentionCutoff(now, 'Europe/Paris', 30)).toEqual({
      instant: new Date('2026-09-08T22:00:00.000Z'),
      day: '2026-09-09',
    })
  })
})
