/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { RecordActionSchema } from './record-action'

const decode = Schema.decodeUnknownSync(RecordActionSchema)

const ONE = {
  logic: 'and',
  conditions: [{ field: 'id', operator: 'equals', value: '{{loop.item.id}}' }],
}

/** One valid step of each record operator, `props` as a config writes them. */
const STEPS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  create: { table: 'invoices', data: { number: 'F-1' } },
  update: { table: 'invoices', filter: ONE, data: { status: 'paid' } },
  delete: { table: 'invoices', filter: ONE },
  upsert: { table: 'invoices', data: { number: 'F-1' }, conflictFields: ['number'] },
  batchCreate: { table: 'invoices', items: '{{lines.result}}' },
  batchUpdate: { table: 'invoices', items: '{{lines.result}}' },
  batchDelete: { table: 'invoices', filter: ONE },
  batchUpsert: { table: 'invoices', items: '{{lines.result}}', matchField: 'number' },
  read: { table: 'invoices', id: '{{loop.item.id}}' },
  list: { table: 'invoices' },
  aggregate: { table: 'invoices', aggregations: [{ field: 'amount', op: 'sum' }] },
}

describe('props.organization of the record steps', () => {
  for (const [operator, props] of Object.entries(STEPS)) {
    const step = { name: 'step', type: 'record', operator, props }

    test(`record/${operator} names an organisation, and keeps the name once decoded`, () => {
      const organization = '{{loop.item.organization}}'
      const decoded = decode({ ...step, props: { ...props, organization } })
      expect(decoded.props).toHaveProperty('organization', organization)
    })

    test(`record/${operator} decodes as before without one`, () => {
      expect(decode(step).props).not.toHaveProperty('organization')
    })
  }
})
