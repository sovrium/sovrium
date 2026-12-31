/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DividerTypeLiteral, dividerFields } from './divider'

describe('DividerTypeLiteral', () => {
  test('decodes the literal value "separator"', () => {
    const result = Schema.decodeSync(DividerTypeLiteral)('separator')
    expect(result).toBe('separator')
  })

  test('rejects invalid values', () => {
    expect(() => Schema.decodeUnknownSync(DividerTypeLiteral)('other')).toThrow()
  })
})

describe('dividerFields', () => {
  test('decodes props and refuses an invalid props', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(dividerFields))
    expect(decode({ props: { className: 'my-8' } })).toEqual({ props: { className: 'my-8' } })
    expect(() => decode({ props: 'my-8' })).toThrow('at ["props"]')
  })

  test('drops a visibility gate, which it does not carry', () => {
    expect(
      Schema.decodeUnknownSync(Schema.Struct(dividerFields))({
        visibility: { when: 'authenticated' },
      })
    ).toEqual({})
  })
})

describe('separator orientation and label', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(dividerFields))

  test('decodes a vertical separator and a labelled one', () => {
    expect(decode({ orientation: 'vertical' })).toEqual({ orientation: 'vertical' })
    expect(decode({ label: 'Or continue with' })).toEqual({ label: 'Or continue with' })
  })

  test('refuses an orientation that is neither horizontal nor vertical', () => {
    expect(() => decode({ orientation: 'diagonal' })).toThrow()
  })
})
