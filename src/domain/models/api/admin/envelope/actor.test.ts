/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { actorTypeSchema, actorRoleSchema, actorSchema, coerceHumanActorRole } from './actor'

describe('actorTypeSchema', () => {
  test('accepts every documented actor type', () => {
    expect(decodeOrThrow(actorTypeSchema)('user')).toBe('user')
    expect(decodeOrThrow(actorTypeSchema)('system')).toBe('system')
    expect(decodeOrThrow(actorTypeSchema)('api-token')).toBe('api-token')
    expect(decodeOrThrow(actorTypeSchema)('automation')).toBe('automation')
  })

  test('rejects unknown actor types', () => {
    expect(() => decodeOrThrow(actorTypeSchema)('service-account')).toThrow()
  })
})

describe('actorRoleSchema', () => {
  test('accepts every documented role', () => {
    expect(decodeOrThrow(actorRoleSchema)('admin')).toBe('admin')
    expect(decodeOrThrow(actorRoleSchema)('operator')).toBe('operator')
    expect(decodeOrThrow(actorRoleSchema)('system')).toBe('system')
  })

  // This rejection is what FORCES the coercion in `coerceHumanActorRole`: the
  // audit-log read route `safeParse`s the whole response, so a role stored
  // outside this enum 500s the entire page rather than one row. Widening the
  // enum is a deliberate API-contract change and must land BEFORE any wider
  // value is stored — this test is the guard against doing it by accident.
  test('rejects unknown roles', () => {
    expect(() => decodeOrThrow(actorRoleSchema)('member')).toThrow()
  })
})

describe('coerceHumanActorRole', () => {
  test('maps the built-in admin role to the admin tier', () => {
    expect(coerceHumanActorRole('admin')).toBe('admin')
  })

  test('maps the legacy operator role to itself', () => {
    expect(coerceHumanActorRole('operator')).toBe('operator')
  })

  // Every spelling outside the enum coerces to the same `operator`, on every
  // emit site.
  test.each([
    ['member', 'the default app role, which emits account + record-button events'],
    ['viewer', 'a read-only app role'],
    ['admin-editor', 'an admin-tier operator role provisioned per user'],
    ['admin-viewer', 'an admin-tier operator role provisioned per user'],
    ['engineer', "a custom top role admitted implicitly (a client portal's shape)"],
  ])('maps the non-admin human role %p to the operator tier (%s)', (roleName) => {
    expect(coerceHumanActorRole(roleName)).toBe('operator')
  })

  // `system` is the NON-HUMAN sentinel. Emitting it for a session-backed
  // caller writes `type: 'user'` + `role: 'system'` — a pair the schema permits
  // but which can never be true. No input may produce it, including the
  // literal string, since app roles are an open set.
  test.each(['system', 'admin', 'operator', 'member', 'SYSTEM', '', 'sys-tem'])(
    'never returns the non-human system sentinel for input %p',
    (roleName) => {
      expect(coerceHumanActorRole(roleName)).not.toBe('system')
    }
  )

  test.each(['admin', 'operator', 'member', 'admin-editor', 'engineer', 'übersetzer', ''])(
    'returns a value the closed role enum accepts for input %p',
    (roleName) => {
      const coerced = coerceHumanActorRole(roleName)
      expect(decodeOrThrow(actorRoleSchema)(coerced)).toBe(coerced)
    }
  )
})

describe('actorSchema', () => {
  test('accepts a fully-populated user actor with email', () => {
    const input = {
      id: 'usr_01HK3XTZQYV0123456789ABCD',
      type: 'user',
      role: 'admin',
      email: 'alice@example.com',
    }
    const result = decodeOrThrow(actorSchema)(input)
    expect(result.id).toBe('usr_01HK3XTZQYV0123456789ABCD')
    expect(result.type).toBe('user')
    expect(result.role).toBe('admin')
    expect(result.email).toBe('alice@example.com')
  })

  test('accepts a system actor with null id and no email', () => {
    const input = { id: null, type: 'system', role: 'system' }
    const result = decodeOrThrow(actorSchema)(input)
    expect(result.id).toBeNull()
    expect(result.type).toBe('system')
    expect(result.email).toBeUndefined()
  })

  test('accepts an api-token actor without email', () => {
    const input = { id: 'tok_01HKABCDEF0123456789ABCDEF', type: 'api-token', role: 'operator' }
    const result = decodeOrThrow(actorSchema)(input)
    expect(result.type).toBe('api-token')
    expect(result.role).toBe('operator')
    expect(result.email).toBeUndefined()
  })

  test('rejects an invalid email format', () => {
    expect(() =>
      decodeOrThrow(actorSchema)({
        id: 'usr_01HK3XTZQYV',
        type: 'user',
        role: 'admin',
        email: 'not-an-email',
      })
    ).toThrow()
  })

  test('rejects a missing required field', () => {
    expect(() => decodeOrThrow(actorSchema)({ type: 'user', role: 'admin' })).toThrow()
  })
})
