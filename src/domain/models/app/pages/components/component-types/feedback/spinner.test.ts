/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SpinnerTypeLiteral, spinnerFields } from './spinner'

describe('spinner', () => {
  test('SpinnerTypeLiteral decodes "spinner"', () => {
    const decode = Schema.decodeUnknownSync(SpinnerTypeLiteral)
    expect(decode('spinner')).toBe('spinner')
  })

  test('SpinnerTypeLiteral rejects invalid value', () => {
    const decode = Schema.decodeUnknownSync(SpinnerTypeLiteral)
    expect(() => decode('invalid')).toThrow()
  })

  test('decodes props, visibility and refuses an invalid visibility', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(spinnerFields))
    expect(decode({ props: { size: 'sm' }, visibility: { when: 'authenticated' } })).toEqual({
      props: { size: 'sm' },
      visibility: { when: 'authenticated' },
    })
    expect(() => decode({ visibility: { when: 'sometimes' } })).toThrow('at ["visibility"]["when"]')
  })

  test('drops text content, which it does not carry', () => {
    expect(Schema.decodeUnknownSync(Schema.Struct(spinnerFields))({ content: 'Loading' })).toEqual(
      {}
    )
  })

  test('spinnerFields contains props from core and visibility', () => {
    expect('props' in spinnerFields).toBe(true)
  })
})
