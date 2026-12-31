/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CODE_TOKEN_ROLES, DesignCodeSchema, DesignCodeTokensSchema } from './code'

const decode = (input: unknown): unknown =>
  Schema.decodeUnknownSync(DesignCodeSchema)(input, { onExcessProperty: 'error' })

describe('DesignCodeSchema', () => {
  test('accepts an empty block and a block with no tokens', () => {
    expect(decode({})).toEqual({})
    expect(decode({ tokens: {} })).toEqual({ tokens: {} })
  })

  test('accepts every role, each naming a colour token', () => {
    const tokens = Object.fromEntries(CODE_TOKEN_ROLES.map((role) => [role, `ink-${role}`]))
    expect(decode({ tokens })).toEqual({ tokens })
  })

  test('refuses a role that is not one of the seven', () => {
    expect(() => decode({ tokens: { key: 'iris' } })).toThrow()
  })

  test('refuses a value that is not a string', () => {
    expect(() => decode({ tokens: { comment: 3 } })).toThrow()
  })
})

describe('CODE_TOKEN_ROLES', () => {
  test('are the seven colour slots of the default light theme, in its order', () => {
    expect(CODE_TOKEN_ROLES).toEqual([
      'comment',
      'keyword',
      'string',
      'constant',
      'function',
      'tag',
      'variable',
    ])
  })

  test('are exactly the keys the tokens schema declares', () => {
    expect(Object.keys(DesignCodeTokensSchema.fields).toSorted()).toEqual(
      [...CODE_TOKEN_ROLES].toSorted()
    )
  })
})
