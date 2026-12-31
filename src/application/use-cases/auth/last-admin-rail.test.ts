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
import { OrganizationMemberRepository } from '@/application/ports/repositories/auth/organization-member-repository'
import {
  accountRemovalRefusal,
  accountRemovalRefusalOrUnread,
  assignRoleUnderLastAdminRail,
  banUnderLastAdminRail,
} from './last-admin-rail'
import type { UserBanState } from '@/application/ports/repositories/auth/auth-repository'

type Account = { role: string; ban: UserBanState; signedOut?: boolean }

/**
 * A barrier the first `parties` writes wait at, so every one of them has run
 * its pre-check before any of them writes — the interleaving that lets two
 * demotions both pass the before-write check.
 */
const makeBarrier = (parties: number) => {
  let arrived = 0
  const { promise: open, resolve: release } = Promise.withResolvers<void>()
  return () => {
    arrived += 1
    if (arrived >= parties) release()
    return arrived <= parties ? open : Promise.resolve()
  }
}

/**
 * An in-memory `auth.user` behind the port methods the rail uses. The count
 * follows the real one: an admin-capable role and not banned. Writes pass the
 * barrier; the restoring writes that follow it do not wait.
 */
const makeRepository = (accounts: Record<string, Account>, parties: number) => {
  const wait = makeBarrier(parties)
  const layer = Layer.succeed(AuthRepository, {
    getUserRole: (userId: string) => Effect.succeed(accounts[userId]?.role),
    findUserBanState: (userId: string) => Effect.succeed(accounts[userId]?.ban),
    countActiveAdmins: (adminRoles: readonly string[]) =>
      Effect.succeed(
        Object.values(accounts).filter(
          (account) => adminRoles.includes(account.role) && !account.ban.banned
        ).length
      ),
    updateUserRole: (userId: string, role: string) =>
      Effect.promise(async () => {
        await wait()
        accounts[userId]!.role = role
      }),
    banUser: (userId: string, reason?: string) =>
      Effect.promise(async () => {
        await wait()
        accounts[userId]!.ban = { banned: true, banReason: reason ?? null }
      }),
    restoreUserBanState: (userId: string, state: UserBanState) =>
      Effect.sync(() => {
        accounts[userId]!.ban = state
      }),
    endUserSessions: (userId: string) =>
      Effect.sync(() => {
        accounts[userId]!.signedOut = true
      }),
  } as unknown as AuthRepository['Service'])
  return layer
}

const notBanned: UserBanState = { banned: false, banReason: null }
const plainApp = {}

describe('assignRoleUnderLastAdminRail', () => {
  test('two demotions of the last two admins held at a barrier never remove both', async () => {
    const accounts = {
      owner: { role: 'admin', ban: notBanned },
      deputy: { role: 'admin', ban: notBanned },
    }
    const layer = makeRepository(accounts, 2)

    const outcomes = await Effect.runPromise(
      Effect.all(
        [
          assignRoleUnderLastAdminRail('owner', 'member', plainApp),
          assignRoleUnderLastAdminRail('deputy', 'member', plainApp),
        ],
        { concurrency: 'unbounded' }
      ).pipe(Effect.provide(layer))
    )

    // Both passed the pre-check (the barrier held both writes until both had
    // counted two admins), so it is the recount that keeps an admin.
    expect([accounts.owner.role, accounts.deputy.role]).toContain('admin')
    // And every outcome tells the truth about what stands.
    outcomes.forEach((outcome, index) => {
      const role = index === 0 ? accounts.owner.role : accounts.deputy.role
      expect(role).toBe(outcome._tag === 'Written' ? 'member' : 'admin')
    })
    expect(outcomes.some((outcome) => outcome._tag === 'Refused')).toBe(true)
  })

  test('the pre-check refuses the last admin outright and writes nothing', async () => {
    const accounts = { owner: { role: 'admin', ban: notBanned } }
    const outcome = await Effect.runPromise(
      assignRoleUnderLastAdminRail('owner', 'member', plainApp).pipe(
        Effect.provide(makeRepository(accounts, 1))
      )
    )

    expect(outcome._tag).toBe('Refused')
    expect(accounts.owner.role).toBe('admin')
  })

  test('a change that stands reports the role it replaced', async () => {
    const accounts = {
      owner: { role: 'admin', ban: notBanned },
      olga: { role: 'member', ban: notBanned },
    }
    const outcome = await Effect.runPromise(
      assignRoleUnderLastAdminRail('olga', 'viewer', plainApp).pipe(
        Effect.provide(makeRepository(accounts, 1))
      )
    )

    expect(outcome).toEqual({ _tag: 'Written', previous: 'member' })
    expect(accounts.olga.role).toBe('viewer')
  })
})

describe('banUnderLastAdminRail', () => {
  test('two bans of the last two admins held at a barrier never remove both', async () => {
    const accounts = {
      owner: { role: 'admin', ban: notBanned },
      deputy: { role: 'admin', ban: notBanned },
    }
    const layer = makeRepository(accounts, 2)

    const outcomes = await Effect.runPromise(
      Effect.all(
        [
          banUnderLastAdminRail('owner', 'fraud screening', plainApp),
          banUnderLastAdminRail('deputy', 'fraud screening', plainApp),
        ],
        { concurrency: 'unbounded' }
      ).pipe(Effect.provide(layer))
    )

    expect([accounts.owner.ban.banned, accounts.deputy.ban.banned]).toContain(false)
    outcomes.forEach((outcome, index) => {
      const ban = index === 0 ? accounts.owner.ban : accounts.deputy.ban
      // A refused ban leaves neither column written.
      expect(ban).toEqual(
        outcome._tag === 'Written' ? { banned: true, banReason: 'fraud screening' } : notBanned
      )
    })
  })

  test('the pre-check refuses to ban the last admin', async () => {
    const accounts = { owner: { role: 'admin', ban: notBanned } }
    const outcome = await Effect.runPromise(
      banUnderLastAdminRail('owner', 'fraud screening', plainApp).pipe(
        Effect.provide(makeRepository(accounts, 1))
      )
    )

    expect(outcome._tag).toBe('Refused')
    expect(accounts.owner.ban).toEqual(notBanned)
    // A refused ban ends nothing.
    expect(accounts.owner).not.toHaveProperty('signedOut')
  })

  test('bans one admin of two, and any non-admin', async () => {
    const accounts: Record<string, Account> = {
      owner: { role: 'admin', ban: notBanned },
      deputy: { role: 'admin', ban: notBanned },
      mia: { role: 'member', ban: notBanned },
    }
    const layer = makeRepository(accounts, 1)

    expect(
      (
        await Effect.runPromise(
          banUnderLastAdminRail('deputy', undefined, plainApp).pipe(Effect.provide(layer))
        )
      )._tag
    ).toBe('Written')
    expect(
      (
        await Effect.runPromise(
          banUnderLastAdminRail('mia', undefined, plainApp).pipe(Effect.provide(layer))
        )
      )._tag
    ).toBe('Written')
    expect(accounts['owner']!.ban.banned).toBe(false)
    // A ban that stands signs the account out everywhere; the others keep their sessions.
    expect(accounts['deputy']!.signedOut).toBe(true)
    expect(accounts['mia']!.signedOut).toBe(true)
    expect(accounts['owner']!.signedOut).toBeUndefined()
  })
})

const LAST_ADMIN = {
  reason: 'last-admin',
  message: "Cannot remove the last remaining admin. Promote another user to 'admin' first.",
} as const

/** The organisations she alone owns, for the one question the refusal asks. */
const owning = (organizations: readonly { readonly id: string; readonly name: string }[]) =>
  Layer.succeed(OrganizationMemberRepository, {
    soleOwnerships: () => Effect.succeed(organizations),
  } as unknown as OrganizationMemberRepository['Service'])

const refusalFor = (accounts: Record<string, Account>, userId: string) =>
  Effect.runPromise(
    accountRemovalRefusal(userId, plainApp).pipe(
      Effect.provide(Layer.merge(makeRepository(accounts, 0), owning([])))
    )
  )

describe('accountRemovalRefusal', () => {
  test('the last owner of an open organisation is refused, in an app serving organisations only', async () => {
    const accounts = { hugo: { role: 'member', ban: notBanned } }
    const hers = [{ id: 'org-nord', name: 'Atelier Nord' }]
    const asked = (app: typeof plainApp) =>
      Effect.runPromise(
        accountRemovalRefusal('hugo', app).pipe(
          Effect.provide(Layer.merge(makeRepository(accounts, 0), owning(hers)))
        )
      )
    const refusal = await asked({ auth: { organizations: {} } })
    expect(refusal?.message).toContain("'Atelier Nord'")
    expect(refusal).toMatchObject({ reason: 'last-owner', organizations: hers })
    expect(await asked(plainApp)).toBeUndefined()
  })

  test('the only admin who can sign in is refused with the rail’s message', async () => {
    const accounts = {
      owner: { role: 'admin', ban: notBanned },
      camille: { role: 'member', ban: notBanned },
    }
    expect(await refusalFor(accounts, 'owner')).toEqual(LAST_ADMIN)
  })

  test('an admin may go while another admin remains', async () => {
    const accounts = {
      owner: { role: 'admin', ban: notBanned },
      deputy: { role: 'admin', ban: notBanned },
    }
    expect(await refusalFor(accounts, 'owner')).toBeUndefined()
  })

  test('a banned admin does not count as the one who remains', async () => {
    const accounts = {
      owner: { role: 'admin', ban: notBanned },
      deputy: { role: 'admin', ban: { banned: true, banReason: null } },
    }
    expect(await refusalFor(accounts, 'owner')).toEqual(LAST_ADMIN)
  })

  test('a member is never refused', async () => {
    const accounts = {
      owner: { role: 'admin', ban: notBanned },
      camille: { role: 'member', ban: notBanned },
    }
    expect(await refusalFor(accounts, 'camille')).toBeUndefined()
  })
})

/** What the app's own database answers when it cannot be read. */
const away = () => Effect.fail(new AuthDatabaseError({ cause: new Error('connection refused') }))

describe('a rail that cannot be read', () => {
  const serving = { auth: { organizations: {} } }
  const reads = {
    getUserRole: () => Effect.succeed('admin'),
    findUserBanState: () => Effect.succeed(notBanned),
    countActiveAdmins: () => Effect.succeed(2),
  }
  const cases = [
    { unread: 'her role', auth: { ...reads, getUserRole: away }, owners: () => Effect.succeed([]) },
    {
      unread: 'the administrators',
      auth: { ...reads, countActiveAdmins: away },
      owners: () => Effect.succeed([]),
    },
    { unread: 'who owns what', auth: reads, owners: away },
  ]
  for (const { unread, auth, owners } of cases) {
    const layer = Layer.merge(
      Layer.succeed(AuthRepository, auth as unknown as AuthRepository['Service']),
      Layer.succeed(OrganizationMemberRepository, {
        soleOwnerships: owners,
      } as unknown as OrganizationMemberRepository['Service'])
    )

    test(`${unread}: a door that only refuses a request goes on`, async () => {
      const asked = accountRemovalRefusal('hugo', serving).pipe(Effect.provide(layer))
      expect(await Effect.runPromise(asked)).toBeUndefined()
    })

    test(`${unread}: what cannot be put back is told it does not know`, async () => {
      const asked = accountRemovalRefusalOrUnread('hugo', serving).pipe(Effect.provide(layer))
      expect(await Effect.runPromise(Effect.flip(asked))).toBeInstanceOf(AuthDatabaseError)
    })
  }
})
