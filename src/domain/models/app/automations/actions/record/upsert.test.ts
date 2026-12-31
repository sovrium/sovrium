/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { RecordUpsertActionSchema } from './upsert'

describe('RecordUpsertActionSchema', () => {
  const decode = Schema.decodeUnknownSync(RecordUpsertActionSchema)

  test('accepts upsert with id', () => {
    const result = decode({
      name: 'upsertUser',
      type: 'record',
      operator: 'upsert',
      props: {
        table: 'users',
        data: { name: 'Alice', email: 'alice@example.com' },
        id: '{{recordId}}',
      },
    })
    expect(result.operator).toBe('upsert')
    expect(result.props.table).toBe('users')
  })

  test('accepts upsert with filter', () => {
    const result = decode({
      name: 'upsertByEmail',
      type: 'record',
      operator: 'upsert',
      props: {
        table: 'contacts',
        data: { name: 'Bob' },
        filter: {
          operator: 'and',
          conditions: [{ field: 'email', operator: 'equals', value: 'bob@example.com' }],
        },
      },
    })
    expect(result.props.filter).toBeDefined()
  })

  test('rejects empty table name', () => {
    expect(() =>
      decode({
        name: 'upsert',
        type: 'record',
        operator: 'upsert',
        props: { table: '', data: {} },
      })
    ).toThrow()
  })

  test('rejects wrong type literal', () => {
    expect(() =>
      decode({
        name: 'upsert',
        type: 'http',
        operator: 'upsert',
        props: { table: 'users', data: {} },
      })
    ).toThrow()
  })
})
