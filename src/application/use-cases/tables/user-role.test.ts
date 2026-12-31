/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { NO_GRANT_ROLE } from '@/domain/models/app/auth/permission-evaluation'
import { getUserRole, getUserRoleColumn, getUserRoles } from './user-role'

const app = { auth: { roles: [{ name: 'editor', level: 30 }] } }

/** The account repository answering `stored` for every user's role column. */
const storing = (stored: string | undefined) =>
  Effect.provideService(AuthRepository, {
    getUserRole: () => Effect.succeed(stored),
    getUserRoles: (ids: readonly string[]) =>
      Effect.succeed(new Map(ids.map((id) => [id, stored]))),
  } as never)

/** The role `getUserRole` answers for a user whose stored column holds `stored`. */
const roleFor = (stored: string | undefined): Promise<string> =>
  Effect.runPromise(getUserRole('user-1', app).pipe(storing(stored)))

describe('getUserRole', () => {
  test('a stored role the app no longer declares grants nothing', async () => {
    expect(await roleFor('contractor')).toBe(NO_GRANT_ROLE)
  })

  test('declared, built-in and operator-tier roles are kept', async () => {
    expect(await roleFor('editor')).toBe('editor')
    expect(await roleFor('member')).toBe('member')
    expect(await roleFor('admin-viewer')).toBe('admin-viewer')
  })

  test('an absent stored role grants nothing', async () => {
    expect(await roleFor(undefined)).toBe(NO_GRANT_ROLE)
  })
})

describe('getUserRoles', () => {
  test('judges every stored role against the app', async () => {
    const roles = await Effect.runPromise(getUserRoles(['a', 'b'], app).pipe(storing('contractor')))
    expect([...roles.values()]).toEqual([NO_GRANT_ROLE, NO_GRANT_ROLE])
  })
})

/** The column `getUserRoleColumn` answers when `stored` is what the column holds. */
const columnFor = (stored: string | undefined): Promise<string> =>
  Effect.runPromise(getUserRoleColumn('user-1', app).pipe(storing(stored)))

describe('getUserRoleColumn', () => {
  test('keeps every declared role of a column listing several', async () => {
    expect(await columnFor('editor, member')).toBe('editor,member')
  })

  test('a role the app no longer declares reads as no role, the others are kept', async () => {
    expect(await columnFor('contractor,editor')).toBe(`${NO_GRANT_ROLE},editor`)
  })

  test('an absent column names no role', async () => {
    expect(await columnFor(undefined)).toBe('')
  })
})
