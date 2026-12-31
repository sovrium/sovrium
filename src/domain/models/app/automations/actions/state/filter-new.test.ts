/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { StateFilterNewActionSchema } from './filter-new'
import { StateActionSchema } from './state-action'

const newTransactions = {
  name: 'newTransactions',
  type: 'state',
  operator: 'filterNew',
  props: { input: '{{steps.fetch.body.transactions}}', key: 'transaction_id' },
}

describe('StateFilterNewActionSchema', () => {
  test('accepts the minimal form: a list and the field identifying an item', () => {
    const action = Schema.decodeUnknownSync(StateFilterNewActionSchema)(newTransactions)
    expect(action.props.key).toBe('transaction_id')
    expect(action.props.initial).toBeUndefined()
  })

  test('accepts a cursor, an initial mode, a memory size and a namespace', () => {
    const action = Schema.decodeUnknownSync(StateFilterNewActionSchema)({
      ...newTransactions,
      props: {
        ...newTransactions.props,
        cursor: { field: 'settled_at', stateKey: 'qonto-last-settled' },
        initial: 'emit',
        remember: 5000,
        namespace: 'qonto',
      },
    })
    expect(action.props.cursor?.stateKey).toBe('qonto-last-settled')
  })

  test('is part of the state action union', () => {
    const action = Schema.decodeUnknownSync(StateActionSchema)(newTransactions)
    expect(action.operator).toBe('filterNew')
  })

  test('rejects a missing key, a bracketed field and a memory above 10 000', () => {
    const { key: _key, ...withoutKey } = newTransactions.props
    for (const props of [
      withoutKey,
      { ...newTransactions.props, key: 'items[0].id' },
      { ...newTransactions.props, remember: 20_000 },
    ]) {
      expect(() =>
        Schema.decodeUnknownSync(StateFilterNewActionSchema)({ ...newTransactions, props })
      ).toThrow()
    }
  })
})
