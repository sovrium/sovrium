/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { PasskeysConfigSchema } from './passkeys'
import { AuthSchema } from '.'

const decode = Schema.decodeUnknownSync(PasskeysConfigSchema)

describe('PasskeysConfigSchema', () => {
  test('accepts true and false', () => {
    expect(decode(true)).toBe(true)
    expect(decode(false)).toBe(false)
  })

  test('accepts the object form', () => {
    expect(decode({ rpName: 'Acme Back Office', requireForAdmin: true })).toEqual({
      rpName: 'Acme Back Office',
      requireForAdmin: true,
    })
  })

  test('refuses an empty rpName', () => {
    expect(() => decode({ rpName: '' })).toThrow()
  })

  test('refuses a string', () => {
    expect(() => decode('yes')).toThrow()
  })

  test('is accepted under auth', () => {
    const auth = Schema.decodeSync(AuthSchema)({
      strategies: [{ type: 'emailAndPassword' }],
      passkeys: true,
    })
    expect(auth.passkeys).toBe(true)
  })
})
