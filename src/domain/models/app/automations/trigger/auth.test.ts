/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AuthTriggerSchema } from './auth'

describe('AuthTriggerSchema', () => {
  test('should accept valid auth trigger with single event', () => {
    const input = { type: 'auth', events: ['signUp'] }
    const result = Schema.decodeUnknownSync(AuthTriggerSchema)(input)
    expect(result.type).toBe('auth')
    expect(result.events).toEqual(['signUp'])
  })

  test('should accept multiple events', () => {
    const input = {
      type: 'auth',
      events: ['signUp', 'signIn', 'signOut', 'passwordReset', 'emailVerified'],
    }
    const result = Schema.decodeUnknownSync(AuthTriggerSchema)(input)
    expect(result.events).toHaveLength(5)
  })

  test('should accept invitationAccepted, the acceptance of an invitation', () => {
    const input = { type: 'auth', events: ['invitationAccepted'] }
    const result = Schema.decodeUnknownSync(AuthTriggerSchema)(input)
    expect(result.events).toEqual(['invitationAccepted'])
  })

  test('should reject empty events array', () => {
    const input = { type: 'auth', events: [] }
    expect(() => Schema.decodeUnknownSync(AuthTriggerSchema)(input)).toThrow()
  })

  test('should reject invalid event name', () => {
    const input = { type: 'auth', events: ['invalidEvent'] }
    expect(() => Schema.decodeUnknownSync(AuthTriggerSchema)(input)).toThrow()
  })

  test('should reject wrong type', () => {
    const input = { type: 'cron', events: ['signUp'] }
    expect(() => Schema.decodeUnknownSync(AuthTriggerSchema)(input)).toThrow()
  })
})
