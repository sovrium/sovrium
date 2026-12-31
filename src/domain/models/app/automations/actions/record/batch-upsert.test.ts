/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { RecordBatchUpsertActionSchema } from './batch-upsert'

describe('RecordBatchUpsertActionSchema', () => {
  const decode = Schema.decodeUnknownSync(RecordBatchUpsertActionSchema)

  test('accepts valid batch upsert', () => {
    const result = decode({
      name: 'batchUpsertContacts',
      type: 'record',
      operator: 'batchUpsert',
      props: {
        table: 'contacts',
        items: '{{fetchContacts.result}}',
        matchField: 'externalId',
      },
    })
    expect(result.operator).toBe('batchUpsert')
    expect(result.props.matchField).toBe('externalId')
  })

  test('accepts batch upsert with optional fields', () => {
    const result = decode({
      name: 'batchSync',
      type: 'record',
      operator: 'batchUpsert',
      props: {
        table: 'products',
        items: '{{apiData}}',
        matchField: 'sku',
        continueOnItemError: true,
      },
    })
    expect(result.props.matchField).toBe('sku')
    expect(result.props.continueOnItemError).toBe(true)
  })

  test('rejects empty matchField', () => {
    expect(() =>
      decode({
        name: 'batch',
        type: 'record',
        operator: 'batchUpsert',
        props: { table: 'users', items: '{{data}}', matchField: '' },
      })
    ).toThrow()
  })
})
