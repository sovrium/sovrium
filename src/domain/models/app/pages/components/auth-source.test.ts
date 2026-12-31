/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AUTH_SOURCE_LISTS, AuthSourceSchema } from './auth-source'

const decode = Schema.decodeUnknownSync(AuthSourceSchema)

describe('AuthSourceSchema', () => {
  test('decodes each of the five account lists', () => {
    for (const list of AUTH_SOURCE_LISTS) {
      expect(decode({ auth: list })).toEqual({ auth: list })
    }
  })

  test('refuses a list that is not one of the five', () => {
    expect(() => decode({ auth: 'users' })).toThrow('at ["auth"]')
  })
})
