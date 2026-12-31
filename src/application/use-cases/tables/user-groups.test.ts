/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import {
  AuthDatabaseError,
  AuthRepository,
} from '@/application/ports/repositories/auth/auth-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { buildEffectiveRoles, getUserGroups, tableEffectiveRoles } from './user-groups'

describe('buildEffectiveRoles', () => {
  test('returns just the role when the user belongs to no groups', () => {
    expect(buildEffectiveRoles('member', [])).toEqual(['member'])
  })

  test('prefixes every group name with "group:"', () => {
    expect(buildEffectiveRoles('member', ['marketing', 'finance'])).toEqual([
      'member',
      'group:marketing',
      'group:finance',
    ])
  })

  test('keeps the global role as the first entry', () => {
    const roles = buildEffectiveRoles('admin', ['editors'])
    expect(roles[0]).toBe('admin')
    expect(roles).toContain('group:editors')
  })

  test('handles hyphenated group names', () => {
    expect(buildEffectiveRoles('member', ['project-alpha'])).toEqual([
      'member',
      'group:project-alpha',
    ])
  })
})

describe('tableEffectiveRoles', () => {
  const caller = { role: 'member', groups: ['ops'], accessRoles: ['customer-admin'] }

  test('counts assignment roles on a table with row-level rules', () => {
    expect(tableEffectiveRoles({ rowLevelPermissions: {} }, caller)).toEqual([
      'member',
      'group:ops',
      'customer-admin',
    ])
  })

  test('counts no assignment role on a table without row-level rules', () => {
    expect(tableEffectiveRoles({}, caller)).toEqual(['member', 'group:ops'])
    expect(tableEffectiveRoles(undefined, caller)).toEqual(['member', 'group:ops'])
  })

  test('keeps the account role first and names each role once', () => {
    const roles = tableEffectiveRoles(
      { rowLevelPermissions: {} },
      { role: 'viewer', groups: [], accessRoles: ['viewer', 'editor'] }
    )
    expect(roles).toEqual(['viewer', 'editor'])
  })
})

/**
 * A test `AuthRepository` carrying only the method under test.
 *
 * Providing a Layer exercises the SAME code path production takes — an
 * injection parameter would skip the `Effect.gen` body entirely, so it could
 * only ever prove that the parameter was forwarded.
 */
const authRepositoryReturning = (
  groupsFor: (userId: string) => readonly string[] | undefined
): Layer.Layer<AuthRepository> =>
  Layer.succeed(
    AuthRepository,
    // Only `getUserGroups` is reachable from this use case, so the other
    // thirteen port methods are deliberately absent rather than stubbed: a
    // stub that is never called is noise, and one that IS called should fail
    // loudly. The widening is on the SERVICE shape, never on an Effect
    // channel.
    {
      getUserGroups: (userId: string) => {
        const groups = groupsFor(userId)
        return groups === undefined
          ? Effect.fail(new AuthDatabaseError({ cause: 'team tables missing' }))
          : Effect.succeed(groups)
      },
    } as unknown as AuthRepository['Service']
  )

describe('getUserGroups', () => {
  test('yields the repository result', async () => {
    const groups = await Effect.runPromise(
      getUserGroups('u-1').pipe(
        Effect.provide(authRepositoryReturning((id) => (id === 'u-1' ? ['marketing'] : []))),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(groups).toEqual(['marketing'])
  })

  test('yields an empty list for a user in no groups', async () => {
    const groups = await Effect.runPromise(
      getUserGroups('u-2').pipe(
        Effect.provide(authRepositoryReturning(() => [])),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(groups).toEqual([])
  })

  test('degrades to an empty list when the lookup fails (auth not configured)', async () => {
    const groups = await Effect.runPromise(
      getUserGroups('u-3').pipe(
        Effect.provide(authRepositoryReturning(() => undefined)),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(groups).toEqual([])
  })
})
