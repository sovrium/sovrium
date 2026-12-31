/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SpacerTypeLiteral, spacerFields } from './spacer'

describe('SpacerTypeLiteral', () => {
  test('decodes the literal value "spacer"', () => {
    const result = Schema.decodeSync(SpacerTypeLiteral)('spacer')
    expect(result).toBe('spacer')
  })

  test('rejects invalid values', () => {
    expect(() => Schema.decodeUnknownSync(SpacerTypeLiteral)('other')).toThrow()
  })
})

describe('spacerFields', () => {
  test('decodes props and refuses an invalid props', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(spacerFields))
    expect(decode({ props: { className: 'h-12' } })).toEqual({ props: { className: 'h-12' } })
    expect(() => decode({ props: 'h-12' })).toThrow('at ["props"]')
  })

  test('drops a visibility gate, which it does not carry', () => {
    expect(
      Schema.decodeUnknownSync(Schema.Struct(spacerFields))({
        visibility: { when: 'authenticated' },
      })
    ).toEqual({})
  })
})
