/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { relationalFilterAsOfRead } from './relational-filter-clock'

const RELATED_FIELDS = [
  { id: 1, name: 'due_on', type: 'date' },
  { id: 2, name: 'closed_at', type: 'datetime' },
  { id: 3, name: 'contract', type: 'relationship', relatedTable: 'contracts' },
  {
    id: 4,
    name: 'signed_at',
    type: 'lookup',
    relationshipField: 'contract',
    relatedField: 'signed_at',
  },
] as unknown as Parameters<typeof relationalFilterAsOfRead>[1]['fields']

const TABLES = [
  { id: 1, name: 'contracts', fields: [{ id: 1, name: 'signed_at', type: 'datetime' }] },
] as unknown as Parameters<typeof relationalFilterAsOfRead>[2]

const asOf = (filters: unknown, env: Readonly<Record<string, string>> = {}) =>
  Effect.runSync(
    relationalFilterAsOfRead(filters, { name: 'invoices', fields: RELATED_FIELDS }, TABLES).pipe(
      Effect.provideService(ProcessEnv, { SOVRIUM_DEV_CLOCK: '2026-10-09T15:30:00Z', ...env })
    )
  )

describe('relationalFilterAsOfRead', () => {
  test('reads a relative date as the day of the read', () => {
    expect(asOf({ field: 'due_on', operator: 'greaterThan', value: '$today' })).toEqual({
      field: 'due_on',
      operator: 'greaterThan',
      value: '2026-10-09',
    })
  })

  test('a value outside the grammar matches no related record', () => {
    expect(asOf({ field: 'due_on', operator: 'lessThan', value: '$today+1m' })).toEqual({
      or: [],
    })
  })

  test('a day on a moment field of the related table is its midnight in the instance zone', () => {
    // 23:30 UTC on 9 October is already the 10th in Paris, whose midnight is 22:00 UTC on the 9th.
    const env = { SOVRIUM_DEV_CLOCK: '2026-10-09T23:30:00Z', SOVRIUM_TIMEZONE: 'Europe/Paris' }
    expect(asOf({ field: 'closed_at', operator: 'gte', value: '$today' }, env)).toEqual({
      field: 'closed_at',
      operator: 'gte',
      value: '2026-10-09T22:00:00.000Z',
    })
    // The same instant for a moment the related table itself reads through a link.
    expect(asOf({ field: 'signed_at', operator: 'gte', value: '$today' }, env)).toEqual({
      field: 'signed_at',
      operator: 'gte',
      value: '2026-10-09T22:00:00.000Z',
    })
    expect(asOf({ field: 'due_on', operator: 'gte', value: '$today' }, env)).toEqual({
      field: 'due_on',
      operator: 'gte',
      value: '2026-10-10',
    })
  })
})
