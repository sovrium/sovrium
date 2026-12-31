/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ConnectionCallActionSchema } from './call'

const decode = Schema.decodeUnknownSync(ConnectionCallActionSchema)

describe('ConnectionCallActionSchema', () => {
  test('accepts a call naming a connection and an operation', () => {
    const result = decode({
      name: 'fetchTransactions',
      type: 'connection',
      operator: 'call',
      props: { connection: 'qonto', operation: 'list-transactions' },
    })
    expect(result.props.operation).toBe('list-transactions')
  })

  test('accepts params, a page count and a timeout', () => {
    const result = decode({
      name: 'fetchTransactions',
      type: 'connection',
      operator: 'call',
      props: {
        connection: 'qonto',
        operation: 'list-transactions',
        params: { iban: '$env.QONTO_IBAN', status: ['completed'] },
        paginate: 3,
        timeout: 30_000,
      },
    })
    expect(result.props.paginate).toBe(3)
    expect(result.props.params?.['status']).toEqual(['completed'])
  })

  test("accepts paginate: 'all'", () => {
    const result = decode({
      name: 'everything',
      type: 'connection',
      operator: 'call',
      props: { connection: 'qonto', operation: 'list-transactions', paginate: 'all' },
    })
    expect(result.props.paginate).toBe('all')
  })

  test('rejects a page count of zero', () => {
    expect(() =>
      decode({
        name: 'none',
        type: 'connection',
        operator: 'call',
        props: { connection: 'qonto', operation: 'list-transactions', paginate: 0 },
      })
    ).toThrow()
  })

  test('rejects a call with no operation', () => {
    expect(() =>
      decode({ name: 'bad', type: 'connection', operator: 'call', props: { connection: 'qonto' } })
    ).toThrow()
  })

  test('rejects an operation name that is not kebab-case', () => {
    expect(() =>
      decode({
        name: 'bad',
        type: 'connection',
        operator: 'call',
        props: { connection: 'qonto', operation: 'ListTransactions' },
      })
    ).toThrow()
  })
})
