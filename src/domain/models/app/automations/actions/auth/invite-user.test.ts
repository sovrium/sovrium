/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AuthInviteUserActionSchema } from './invite-user'

const decode = Schema.decodeUnknownSync(AuthInviteUserActionSchema)

const invite = (props: Readonly<Record<string, unknown>>) => ({
  name: 'invite',
  type: 'auth',
  operator: 'inviteUser',
  props,
})

describe('AuthInviteUserActionSchema', () => {
  test('should accept templated email, name and a literal role', () => {
    const result = decode(
      invite({
        email: '{{trigger.data.record.email}}',
        name: '{{trigger.data.record.first_name}} {{trigger.data.record.last_name}}',
        role: 'coworker',
      })
    )
    expect(result.operator).toBe('inviteUser')
    expect(result.props.email).toBe('{{trigger.data.record.email}}')
    expect(result.props.role).toBe('coworker')
  })

  test('should leave name, expiresIn and ifExists absent when omitted', () => {
    const result = decode(invite({ email: 'lea@example.com', role: 'member' }))
    expect(result.props.name).toBeUndefined()
    expect(result.props.expiresIn).toBeUndefined()
    expect(result.props.ifExists).toBeUndefined()
  })

  test('should accept expiresIn as a duration string or a number of milliseconds', () => {
    expect(
      decode(invite({ email: 'a@example.com', role: 'member', expiresIn: '7d' })).props.expiresIn
    ).toBe('7d')
    expect(
      decode(invite({ email: 'a@example.com', role: 'member', expiresIn: 86_400_000 })).props
        .expiresIn
    ).toBe(86_400_000)
  })

  test('should reject a malformed or non-positive expiresIn', () => {
    expect(() =>
      decode(invite({ email: 'a@example.com', role: 'member', expiresIn: '3 days' }))
    ).toThrow()
    expect(() =>
      decode(invite({ email: 'a@example.com', role: 'member', expiresIn: '0h' }))
    ).toThrow()
    expect(() =>
      decode(invite({ email: 'a@example.com', role: 'member', expiresIn: -5 }))
    ).toThrow()
    expect(() =>
      decode(invite({ email: 'a@example.com', role: 'member', expiresIn: 1.5 }))
    ).toThrow()
  })

  test('should accept ifExists skip and fail, and reject any other value', () => {
    expect(
      decode(invite({ email: 'a@example.com', role: 'member', ifExists: 'skip' })).props.ifExists
    ).toBe('skip')
    expect(
      decode(invite({ email: 'a@example.com', role: 'member', ifExists: 'fail' })).props.ifExists
    ).toBe('fail')
    expect(() =>
      decode(invite({ email: 'a@example.com', role: 'member', ifExists: 'update' }))
    ).toThrow()
  })

  test('should reject a missing email or a missing role', () => {
    expect(() => decode(invite({ role: 'member' }))).toThrow()
    expect(() => decode(invite({ email: 'a@example.com' }))).toThrow()
  })
})
