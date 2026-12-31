/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { AuditLogRepository } from '@/application/ports/repositories/admin/audit-log-repository'
import {
  AuthDatabaseError,
  AuthRepository,
} from '@/application/ports/repositories/auth/auth-repository'
import { Invitations } from '@/application/ports/services/invitations'
import { declineInvitation, revokeInvitation } from './admin-invitation-lifecycle'
import type {
  InvitationServices,
  InvitationStore,
} from '@/application/ports/contracts/invitation-services'

/** What a withdrawal did to the account and to the invitation row. */
interface World {
  erased: boolean
  banned: boolean
  rowDeleted: boolean
}

/** One audit entry the withdrawal wrote: its action, its actor id and its metadata. */
interface Entry {
  readonly action: string
  readonly actorId: string | null
  readonly resourceId: string
  readonly metadata: Readonly<Record<string, unknown>>
}

const app = { auth: { strategies: [{ type: 'emailAndPassword' }] } } as never

/** How the account and the instance stand around one invitation. */
interface Setting {
  /** The account can already be signed in to. */
  readonly usable?: boolean
  /** The ban write fails (a database error). */
  readonly banFails?: boolean
  /** The account is the last administrator, so the rail refuses its ban. */
  readonly lastAdmin?: boolean
  /** The audit store refuses every entry. */
  readonly trailFails?: boolean
  /** The rail refuses to erase the account, so a decline bans it instead. */
  readonly eraseRefused?: boolean
}

/** The one connection the account gave a client, which a ban ends. */
const CLAUDE = {
  userId: 'lina',
  clientRowId: 'client-row-1',
  clientId: 'https://claude.ai/oauth/client.json',
  name: 'Claude',
  clientDiscoveryId: 'https://claude.ai/oauth/client.json',
  redirectUris: ['https://claude.ai/api/mcp/auth_callback'],
  connectedAt: new Date('2026-12-01T09:00:00Z'),
}

/**
 * One invitation for `lina`, whose row records `provisioned` (absent when
 * `undefined`); by default an account with no way in, on an instance whose rail
 * lets a ban of a member stand.
 */
const worldFor = (provisioned: boolean | undefined, setting: Setting = {}) => {
  const world: World = { erased: false, banned: false, rowDeleted: false }
  const entries: Entry[] = []
  const row = {
    id: 'row-1',
    token: 'token',
    userId: 'lina',
    expiresAt: new Date(Date.now() + 60_000),
    ...(provisioned !== undefined && { provisioned }),
  }
  const store = {
    findInvitationToken: () => Promise.resolve(row),
    findInvitationById: () => Promise.resolve(row),
    findUserById: (id: string) =>
      Promise.resolve({ id, email: `${id}@notes.example`, name: id, role: 'member' }),
    hasAnyWayToSignIn: () => Promise.resolve(setting.usable === true),
    eraseProvisionedAccount: () =>
      Promise.resolve(setting.eraseRefused === true ? false : (world.erased = true)),
    banAccount: () => {
      world.banned = true
      return Promise.resolve([CLAUDE])
    },
    deleteInvitationToken: () => Promise.resolve((world.rowDeleted = true)),
  } as unknown as InvitationStore
  const layer = Layer.mergeAll(
    Layer.succeed(Invitations, { store } as unknown as InvitationServices),
    Layer.succeed(AuthRepository, {
      getUserRole: () => Effect.succeed(setting.lastAdmin === true ? 'admin' : 'member'),
      findUserBanState: () => Effect.succeed({ banned: false, banReason: null }),
      countActiveAdmins: () => Effect.succeed(1),
      banUser: () =>
        setting.banFails === true
          ? Effect.fail(new AuthDatabaseError({ cause: new Error('the database is unreachable') }))
          : Effect.sync(() => void (world.banned = true)),
      endUserSessions: () => Effect.succeed([CLAUDE]),
      findUserEmailById: (id: string) => Effect.succeed(`${id}@notes.example`),
    } as unknown as AuthRepository['Service']),
    Layer.succeed(AuditLogRepository, {
      append: (entry: {
        readonly action: string
        readonly actor: { readonly id: string | null }
        readonly resource: { readonly id: string }
        readonly metadata?: Readonly<Record<string, unknown>>
      }) =>
        setting.trailFails === true
          ? Effect.die(new Error('the audit store is unreachable'))
          : Effect.sync(() => {
              entries.push({
                action: entry.action,
                actorId: entry.actor.id,
                resourceId: entry.resource.id,
                metadata: entry.metadata ?? {},
              })
            }),
    } as unknown as AuditLogRepository['Service'])
  )
  return { world, layer, entries }
}

const ROADS = {
  revoke: () => revokeInvitation('row-1', app, 'ines'),
  decline: () => declineInvitation('token', app),
} as const

describe.each(Object.entries(ROADS))('%s, for an account with no way in', (_road, run) => {
  const settle = async (provisioned: boolean | undefined) => {
    const { world, layer } = worldFor(provisioned)
    const result = await Effect.runPromise(run().pipe(Effect.provide(layer)))
    return { result, world }
  }

  test('an account the invitation created is erased, then the row goes', async () => {
    const { result, world } = await settle(true)
    expect(result.status).toBe('ok')
    expect(world).toEqual({ erased: true, banned: false, rowDeleted: true })
  })

  test('an account that existed before is left as it was: only the row goes', async () => {
    const { result, world } = await settle(false)
    expect(result.status).toBe('ok')
    expect(world).toEqual({ erased: false, banned: false, rowDeleted: true })
  })

  test('a row that does not say bans the account and never erases it', async () => {
    const { result, world } = await settle(undefined)
    expect(result.status).toBe('ok')
    expect(world).toEqual({ erased: false, banned: true, rowDeleted: true })
  })
})

/** One road run on one world, answering its result and what it left behind. */
const runOn = async (
  road: keyof typeof ROADS,
  provisioned: boolean | undefined,
  setting: Setting
) => {
  const { world, layer, entries } = worldFor(provisioned, setting)
  const result = await Effect.runPromise(ROADS[road]().pipe(Effect.provide(layer)))
  return { result, world, entries }
}

/** The `user.banned` entries a road wrote. */
const bansIn = (entries: ReadonlyArray<Entry>) =>
  entries.filter((entry) => entry.action === 'user.banned')

/** The `ai_client.disconnected` entries a road wrote, by actor and metadata. */
const endingsIn = (entries: ReadonlyArray<Entry>) =>
  entries
    .filter((entry) => entry.action === 'ai_client.disconnected')
    .map(({ actorId, metadata }) => ({ actorId, metadata }))

/** One `ai_client.disconnected` entry for Lina's connection to Claude. */
const ending = (actorId: string, cause: string) => [
  {
    actorId,
    metadata: expect.objectContaining({ client: 'Claude', account: 'lina', cause }),
  },
]

describe('the connections a withdrawal ends, on the audit trail', () => {
  test('a revoke that bans records each ended connection as the administrator', async () => {
    const { entries } = await runOn('revoke', true, { usable: true })
    expect(endingsIn(entries)).toEqual(ending('ines', 'invitation_revoked'))
  })

  test('a decline that bans through the rail records each one as the account', async () => {
    const { entries } = await runOn('decline', undefined, {})
    expect(endingsIn(entries)).toEqual(ending('lina', 'invitation_declined'))
  })

  test('a decline that bans an account it could not erase records each one as the account', async () => {
    const { world, entries } = await runOn('decline', true, { eraseRefused: true })
    expect(world.banned).toBe(true)
    expect(bansIn(entries)).toHaveLength(1)
    expect(endingsIn(entries)).toEqual(ending('lina', 'invitation_declined'))
  })

  test('a revoke that erases the account records no ending', async () => {
    expect(endingsIn((await runOn('revoke', true, {})).entries)).toEqual([])
  })
})

describe('the ban a withdrawal makes, on the audit trail', () => {
  test('a revoke that bans records it as the administrator, with no end and its cause', async () => {
    const { entries } = await runOn('revoke', true, { usable: true })
    expect(bansIn(entries)).toEqual([
      {
        action: 'user.banned',
        actorId: 'ines',
        resourceId: 'lina',
        metadata: { expiresAt: null, cause: 'invitation_revoked' },
      },
    ])
  })

  test('a decline that bans through the rail records it as the account itself', async () => {
    const { entries } = await runOn('decline', undefined, {})
    expect(bansIn(entries)).toEqual([
      {
        action: 'user.banned',
        actorId: 'lina',
        resourceId: 'lina',
        metadata: { expiresAt: null, cause: 'invitation_declined' },
      },
    ])
  })

  test('a revoke that erases the account records no ban', async () => {
    const { world, entries } = await runOn('revoke', true, {})
    expect(world.erased).toBe(true)
    expect(bansIn(entries)).toEqual([])
  })

  test('a ban the rail refused, or that was not written, records nothing', async () => {
    expect(bansIn((await runOn('revoke', undefined, { lastAdmin: true })).entries)).toEqual([])
    expect(bansIn((await runOn('revoke', undefined, { banFails: true })).entries)).toEqual([])
  })

  test('a trail that cannot be written never fails the withdrawal', async () => {
    const { result, world } = await runOn('revoke', true, { usable: true, trailFails: true })
    expect(result.status).toBe('ok')
    expect(world).toEqual({ erased: false, banned: true, rowDeleted: true })
  })
})

describe('revoke, when the ban could not be written', () => {
  test('an account with a way in: the revoke answers a failure and the invitation stays', async () => {
    const { result, world } = await runOn('revoke', true, { usable: true, banFails: true })
    expect(result.status).toBe('internal-error')
    expect(world).toEqual({ erased: false, banned: false, rowDeleted: false })
  })

  test('an account the row does not vouch for: the revoke answers a failure and the invitation stays', async () => {
    const { result, world } = await runOn('revoke', undefined, { banFails: true })
    expect(result.status).toBe('internal-error')
    expect(world).toEqual({ erased: false, banned: false, rowDeleted: false })
  })
})

describe('the last-administrator rail, for an account the row does not vouch for', () => {
  test('a revoke it refuses answers conflict and writes nothing', async () => {
    const { result, world } = await runOn('revoke', undefined, { lastAdmin: true })
    expect(result.status).toBe('conflict')
    expect(world).toEqual({ erased: false, banned: false, rowDeleted: false })
  })

  test('a decline it refuses keeps the account and removes the invitation', async () => {
    const { result, world } = await runOn('decline', undefined, { lastAdmin: true })
    expect(result.status).toBe('ok')
    expect(world).toEqual({ erased: false, banned: false, rowDeleted: true })
  })
})
