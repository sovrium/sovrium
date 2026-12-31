/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  AuthDatabaseError,
  AuthRepository,
} from '@/application/ports/repositories/auth/auth-repository'
import { UsersDirectoryRepository } from '@/application/ports/repositories/tables/users-directory-repository'
import { UsersOverviewRepository } from '@/application/ports/repositories/tables/users-overview-repository'
import { buildUsersDirectory } from '@/application/use-cases/admin/users-directory'

const ROWS = [
  {
    id: 'u1',
    email: 'ada@example.com',
    name: 'Ada',
    role: 'member',
    banned: false,
    createdAt: new Date('2026-10-01T09:00:00.000Z'),
    twoFactorEnabled: true,
  },
  {
    id: 'u2',
    email: 'bob@example.com',
    name: 'Bob',
    role: 'member',
    banned: false,
    createdAt: '2026-10-02T09:00:00.000Z',
    twoFactorEnabled: null,
  },
] as const

/** Build the directory with `getUsersGroups` answering `groupsRead`. */
const buildWith = (
  groupsRead: Effect.Effect<ReadonlyMap<string, readonly string[]>, AuthDatabaseError>,
  pendingIds: readonly string[] = [],
  input: Parameters<typeof buildUsersDirectory>[0] = {},
  reader?: Parameters<typeof buildUsersDirectory>[2]
) =>
  Effect.runPromise(
    buildUsersDirectory(input, undefined, reader).pipe(
      Effect.provideService(UsersDirectoryRepository, {
        listAllUsers: () => Effect.succeed(ROWS),
        readAccountFacts: () =>
          Effect.succeed(
            new Map([
              [
                'u1',
                {
                  lastSignInAt: new Date('2026-10-20T08:00:00.000Z'),
                  activeSessionCount: 2,
                  signInMethods: ['credential', 'google'],
                },
              ],
            ])
          ),
      }),
      Effect.provideService(UsersOverviewRepository, {
        listPendingInviteeIds: Effect.succeed(pendingIds),
      } as unknown as UsersOverviewRepository['Service']),
      // Only the one method the directory reads; any other would be a new read.
      Effect.provideService(AuthRepository, {
        getUsersGroups: () => groupsRead,
      } as unknown as AuthRepository['Service'])
    )
  )

describe('buildUsersDirectory — the groups column', () => {
  test('a membership read that succeeds attaches each account its sorted groups, an empty list for none', async () => {
    const outcome = await buildWith(Effect.succeed(new Map([['u1', ['coaching', 'animation']]])))
    expect(outcome._tag).toBe('Ok')
    if (outcome._tag !== 'Ok') return
    expect(outcome.body.users.map((user) => user.groups)).toEqual([['animation', 'coaching'], []])
  })

  test('a membership read that fails leaves groups ABSENT on every row, never an empty list', async () => {
    const outcome = await buildWith(Effect.fail(new AuthDatabaseError({ cause: 'down' })))
    expect(outcome._tag).toBe('Ok')
    if (outcome._tag !== 'Ok') return
    expect(outcome.body.users).toHaveLength(2)
    expect(outcome.body.users.every((user) => !('groups' in user))).toBe(true)
  })
})

describe('buildUsersDirectory — the account facts', () => {
  test('each row carries its creation, last sign-in, sessions, second factor and sign-in methods', async () => {
    const outcome = await buildWith(Effect.succeed(new Map()))
    expect(outcome._tag).toBe('Ok')
    if (outcome._tag !== 'Ok') return
    const [ada, bob] = outcome.body.users
    expect(ada).toMatchObject({
      createdAt: '2026-10-01T09:00:00.000Z',
      lastSignInAt: '2026-10-20T08:00:00.000Z',
      activeSessionCount: 2,
      twoFactorEnabled: true,
      signInMethods: ['credential', 'google'],
    })
    // An account with no session and no linked account reads none of them.
    expect(bob).toMatchObject({
      createdAt: '2026-10-02T09:00:00.000Z',
      lastSignInAt: null,
      activeSessionCount: 0,
      twoFactorEnabled: false,
      signInMethods: [],
    })
  })
})

describe('buildUsersDirectory — pending invitees', () => {
  test('an account whose invitation is not accepted yet is neither listed nor counted', async () => {
    const outcome = await buildWith(Effect.succeed(new Map()), ['u2'])
    expect(outcome._tag).toBe('Ok')
    if (outcome._tag !== 'Ok') return
    expect(outcome.body.users.map((user) => user.id)).toEqual(['u1'])
    expect(outcome.body.total).toBe(1)
  })
})

/** The ids and the total the directory answers for one filtered read. */
const idsFor = async (input: Parameters<typeof buildUsersDirectory>[0]) => {
  const outcome = await buildWith(Effect.succeed(new Map()), [], input)
  if (outcome._tag !== 'Ok') throw new Error('directory build failed')
  return { ids: outcome.body.users.map((user) => user.id), total: outcome.body.total }
}

describe('buildUsersDirectory — role and status filters', () => {
  test('a role keeps exactly the accounts holding it, and a role nobody holds keeps none', async () => {
    expect(await idsFor({ role: 'member' })).toEqual({ ids: ['u1', 'u2'], total: 2 })
    expect(await idsFor({ role: 'auditor' })).toEqual({ ids: [], total: 0 })
  })

  test('a status keeps the banned accounts or the others', async () => {
    expect(await idsFor({ status: 'banned' })).toEqual({ ids: [], total: 0 })
    expect(await idsFor({ status: 'active' })).toEqual({ ids: ['u1', 'u2'], total: 2 })
  })
})

describe('buildUsersDirectory — the id filter', () => {
  test('an id keeps exactly its one account, and an id nobody holds keeps none', async () => {
    expect(await idsFor({ id: 'u2' })).toEqual({ ids: ['u2'], total: 1 })
    expect(await idsFor({ id: 'no-such-account' })).toEqual({ ids: [], total: 0 })
  })

  test('an email address is never read as an id, so it opens no account', async () => {
    expect(await idsFor({ id: 'ada@example.com' })).toEqual({ ids: [], total: 0 })
  })
})

describe('buildUsersDirectory — unclaimed accounts', () => {
  test('an account with no way to sign in that never signed in reads unclaimed; one that signs in reads active', async () => {
    const outcome = await buildWith(Effect.succeed(new Map()))
    if (outcome._tag !== 'Ok') throw new Error('directory build failed')
    expect(
      outcome.body.users.map(({ id, unclaimed, status }) => ({ id, unclaimed, status }))
    ).toEqual([
      { id: 'u1', unclaimed: false, status: 'active' },
      { id: 'u2', unclaimed: true, status: 'unclaimed' },
    ])
  })
})

describe('buildUsersDirectory — sign-in method labels', () => {
  test('each method reads as a person reads it, the password method in words', async () => {
    const outcome = await buildWith(Effect.succeed(new Map()))
    if (outcome._tag !== 'Ok') throw new Error('directory build failed')
    expect(outcome.body.users[0]?.signInMethodLabels).toEqual(['Email and password', 'Google'])
  })
})

describe('buildUsersDirectory — the reader’s own row', () => {
  const reader = {
    actorUserId: 'u2',
    selfLabel: 'You',
    opensConsole: (role: string) => role === 'owner',
  }

  test('only the caller’s row reads self and carries the caption', async () => {
    const outcome = await buildWith(Effect.succeed(new Map()), [], {}, reader)
    if (outcome._tag !== 'Ok') throw new Error('directory build failed')
    const [ada, bob] = outcome.body.users
    expect(ada?.self).toBe(false)
    expect(ada !== undefined && 'selfLabel' in ada).toBe(false)
    expect(bob).toMatchObject({ self: true, selfLabel: 'You' })
  })

  test('with no reader no row is the caller’s', async () => {
    const outcome = await buildWith(Effect.succeed(new Map()))
    if (outcome._tag !== 'Ok') throw new Error('directory build failed')
    expect(outcome.body.users.map((user) => user.self)).toEqual([false, false])
  })
})

/** The ids and the total one console-access read answers, the reader's predicate deciding each side. */
const readConsoleAccess = async (
  consoleAccess: 'yes' | 'no',
  reader: { readonly opensConsole: (role: string) => boolean }
) => {
  const outcome = await buildWith(Effect.succeed(new Map()), [], { consoleAccess }, reader)
  if (outcome._tag !== 'Ok') throw new Error('directory build failed')
  return { ids: outcome.body.users.map((user) => user.id), total: outcome.body.total }
}

describe('buildUsersDirectory — console access', () => {
  test('the filter keeps the side the reader’s predicate puts each role on', async () => {
    const opensMembers = { opensConsole: (role: string) => role === 'member' }
    const nobody = { opensConsole: () => false }
    expect(await readConsoleAccess('yes', opensMembers)).toEqual({ ids: ['u1', 'u2'], total: 2 })
    expect(await readConsoleAccess('no', opensMembers)).toEqual({ ids: [], total: 0 })
    expect(await readConsoleAccess('yes', nobody)).toEqual({ ids: [], total: 0 })
    expect(await readConsoleAccess('no', nobody)).toEqual({ ids: ['u1', 'u2'], total: 2 })
  })
})
