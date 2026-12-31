/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { planRecordWebhooks } from './record-webhook-outbox'
import type { App } from '@/domain/models/app'

const tables = [
  {
    id: 1,
    name: 'orders',
    fields: [{ id: 1, name: 'reference', type: 'single-line-text' }],
    webhooks: [
      { name: 'crm', url: 'https://receiver.example/hook', events: ['create', 'update', 'delete'] },
    ],
  },
]
const PLAIN = { name: 'desk', tables } as unknown as App
const TENANT = { ...PLAIN, auth: { organizations: {} } } as unknown as App
const SHARED = {
  ...PLAIN,
  auth: { organizations: { sharedTables: ['orders'] } },
} as unknown as App

const row = { id: 7, reference: 'ORD-7' }
const filed = { ...row, organization_id: 'org-a' }
const change = (event: 'insert' | 'update' | 'delete', one: Readonly<Record<string, unknown>>) => ({
  ...{ tableName: 'orders', event, recordId: '7' },
  ...(event === 'delete' ? {} : { row: one }),
  ...(event === 'insert' ? {} : { previous: one }),
})

describe('planRecordWebhooks', () => {
  test('names the organisation of the record once, on every event', () => {
    const planned = planRecordWebhooks(
      TENANT,
      'orders',
      'write'
    )([change('insert', filed), change('update', filed), change('delete', filed)])
    expect(planned.map(({ organizationId }) => organizationId)).toEqual(['org-a', 'org-a', 'org-a'])
    for (const { payload } of planned) {
      expect(payload).toMatchObject({ organization: 'org-a' })
      expect(JSON.stringify(payload)).not.toContain('organization_id')
    }
  })

  test('names none for a shared table, nor in an app serving no organisations', () => {
    for (const app of [PLAIN, SHARED]) {
      const [planned] = planRecordWebhooks(app, 'orders', 'write')([change('insert', row)])
      expect(planned && 'organizationId' in planned).toBe(false)
      expect(JSON.stringify(planned?.payload)).not.toContain('organization')
    }
  })
})
