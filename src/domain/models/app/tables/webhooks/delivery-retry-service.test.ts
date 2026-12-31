/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { rebuildRetryPayload } from './delivery-retry-service'
import type { App } from '@/domain/models/app'

const orderDesk = {
  name: 'order-desk',
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' },
        { id: 2, name: 'vault_code', type: 'single-line-text' },
      ],
      permissions: { fields: [{ field: 'vault_code', read: ['nobody-defined'] }] },
    },
  ],
} as unknown as App

const sent = {
  event: 'record.create',
  table: 'orders',
  timestamp: '2026-10-01T09:00:00.000Z',
  data: { record: { id: '7', reference: 'ORD-7', vault_code: '0000' } },
}

const rebuild = (stored: unknown) =>
  rebuildRetryPayload({
    app: orderDesk,
    tableName: 'orders',
    event: 'record.update',
    stored,
    timestamp: '2026-10-08T12:00:00.000Z',
  })

describe('rebuildRetryPayload', () => {
  test('re-sends the record of a payload the log holds as JSON text', () => {
    expect(rebuild(JSON.stringify(sent))).toEqual({
      event: 'record.create',
      table: 'orders',
      timestamp: '2026-10-08T12:00:00.000Z',
      data: { record: { id: '7', reference: 'ORD-7' } },
    })
  })

  test('names the organisation the message named, and none otherwise', () => {
    expect(rebuild({ ...sent, organization: 'org-a' }).organization).toBe('org-a')
    expect('organization' in rebuild(sent)).toBe(false)
  })

  test('reads a payload already decoded to an object the same way', () => {
    expect(rebuild(sent)).toEqual(rebuild(JSON.stringify(sent)))
  })

  test('drops a field no role may read from a row logged before that rule', () => {
    expect(rebuild(JSON.stringify(sent)).data.record).not.toHaveProperty('vault_code')
  })

  test('a payload that does not parse falls back to the row event and table with no record', () => {
    expect(rebuild('not json')).toEqual({
      event: 'record.update',
      table: 'orders',
      timestamp: '2026-10-08T12:00:00.000Z',
      data: { record: {} },
    })
  })
})
