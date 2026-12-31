/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TableRulesSchema } from './rules'

const decode = Schema.decodeUnknownSync(TableRulesSchema)

describe('TableRulesSchema', () => {
  test('accepts the three kinds of rule side by side', () => {
    const rules = [
      {
        name: 'invoice-frozen-once-validated',
        kind: 'lock',
        when: { field: 'status', operator: 'eq', value: 'validated' },
      },
      {
        name: 'invoice-status-flow',
        kind: 'transition',
        field: 'status',
        allow: [{ from: 'draft', to: ['validated'] }],
      },
      {
        name: 'amount-positive',
        kind: 'validate',
        require: { field: 'amount', operator: 'neq', value: 0 },
        message: 'An invoice needs an amount.',
      },
    ]
    expect(decode(rules) as unknown).toEqual(rules)
  })

  test('refuses a rule of an unknown kind', () => {
    expect(() =>
      decode([{ name: 'x', kind: 'guard', when: { field: 'a', operator: 'eq', value: 1 } }])
    ).toThrow()
  })

  test('refuses a lock carrying the keys of a validation', () => {
    expect(() =>
      decode([
        {
          name: 'mixed',
          kind: 'lock',
          require: { field: 'amount', operator: 'neq', value: 0 },
          message: 'x',
        },
      ])
    ).toThrow()
  })
})
