/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { visibilityFields } from './visibility'

describe('visibilityFields', () => {
  test('decodes visibility and refuses an invalid visibility', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(visibilityFields))
    expect(decode({ visibility: { when: 'authenticated', roles: ['admin'] } })).toEqual({
      visibility: { when: 'authenticated', roles: ['admin'] },
    })
    expect(() => decode({ visibility: { roles: [] } })).toThrow('at ["visibility"]["roles"]')
  })

  test('contains visibility field key', () => {
    expect(visibilityFields).toHaveProperty('visibility')
  })
})
