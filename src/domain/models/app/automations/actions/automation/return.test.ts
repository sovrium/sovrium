/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AutomationReturnActionSchema } from './return'

describe('AutomationReturnActionSchema', () => {
  const decode = Schema.decodeUnknownSync(AutomationReturnActionSchema)

  test('accepts valid return action', () => {
    const result = decode({
      name: 'returnData',
      type: 'automation',
      operator: 'return',
      props: {
        data: { status: 'completed', count: 42 },
      },
    })
    expect(result.type).toBe('automation')
    expect(result.operator).toBe('return')
    expect(result.props.data).toEqual({ status: 'completed', count: 42 })
  })

  test('rejects missing name', () => {
    expect(() =>
      decode({
        type: 'automation',
        operator: 'return',
        props: { data: {} },
      })
    ).toThrow()
  })

  test('rejects invalid name format', () => {
    expect(() =>
      decode({
        name: '123invalid',
        type: 'automation',
        operator: 'return',
        props: { data: {} },
      })
    ).toThrow()
  })

  test('rejects wrong type literal', () => {
    expect(() =>
      decode({
        name: 'returnData',
        type: 'http',
        operator: 'return',
        props: { data: {} },
      })
    ).toThrow()
  })
})
