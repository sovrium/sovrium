/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AuthPresenceSchema } from './presence'

const decode = Schema.decodeUnknownSync(AuthPresenceSchema)

describe('AuthPresenceSchema', () => {
  test('should accept the roles that see presence, with last seen and typing', () => {
    const presence = decode({ visibleTo: ['admin', 'member'], lastSeen: true, typing: true })
    expect(presence.visibleTo).toEqual(['admin', 'member'])
    expect(presence.lastSeen).toBe(true)
    expect(presence.typing).toBe(true)
  })

  test('should leave last seen and typing off unless declared', () => {
    const presence = decode({ visibleTo: ['member'] })
    expect(presence.lastSeen).toBeUndefined()
    expect(presence.typing).toBeUndefined()
  })

  test('should refuse a visibleTo that names no role', () => {
    expect(() => decode({ visibleTo: [] })).toThrow(/at least one role/)
    expect(() => decode({ lastSeen: true })).toThrow()
    expect(() => decode({ visibleTo: [''] })).toThrow()
  })
})
