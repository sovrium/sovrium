/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Exit, Layer } from 'effect'
import { AuditLogRepository } from '@/application/ports/repositories/admin/audit-log-repository'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import {
  InviteLinkDatabaseError,
  InviteLinkRepository,
} from '@/application/ports/repositories/auth/invite-link-repository'
import { Invitations } from '@/application/ports/services/invitations'
import { acceptInvitation } from './accept-invitation'
import type {
  InvitationServices,
  InvitationStore,
} from '@/application/ports/contracts/invitation-services'
import type { InviteLinkRow } from '@/application/ports/repositories/auth/invite-link-repository'
import type { Auth } from '@/domain/models/app/auth'

const authConfig = {
  strategies: [{ type: 'emailAndPassword' }],
  roles: [{ name: 'manager', level: 60 }],
  scopeTables: ['clients'],
  inviteLinks: { roles: ['member'], creators: ['admin', 'manager'] },
} as unknown as Auth

const LINK: InviteLinkRow = {
  id: 'link-1',
  creatorId: 'hugo',
  role: 'member',
  maxUses: 1,
  uses: 0,
  allowedEmailDomains: [],
  createdAt: new Date(0),
  expiresAt: new Date(Date.now() + 86_400_000),
  revokedAt: null,
}

/** The step a case makes fail. */
type FailingStep =
  | 'none'
  | 'count the use'
  | 'copy the grants'
  | 'consume the token'
  | 'hash the password'
  | 'set the password'
  | 'forget the link'
  | 'mark the address verified'

/** What the acceptance left behind. */
interface World {
  uses: number
  grantsCopied: boolean
  passwordSet: boolean
  linkForgotten: boolean
  recorded: boolean
}

const rejectWhen = (failing: boolean) =>
  failing ? Promise.reject(new Error('the store is unreachable')) : Promise.resolve()

const worldFor = (failing: FailingStep) => {
  const world: World = {
    uses: 0,
    grantsCopied: false,
    passwordSet: false,
    linkForgotten: false,
    recorded: false,
  }
  const store = {
    findInvitationToken: () =>
      Promise.resolve({
        id: 'row-1',
        token: 'token',
        userId: 'lucie',
        expiresAt: new Date(Date.now() + 60_000),
      }),
    findUserById: (id: string) =>
      Promise.resolve({ id, email: `${id}@choir.example`, name: id, role: 'member' }),
    userHasCredentialPassword: () => Promise.resolve(false),
    deleteInvitationToken: () => Promise.resolve(failing !== 'consume the token'),
    insertInvitationToken: () => Promise.resolve(),
    insertCredentialAccount: async () => {
      await rejectWhen(failing === 'set the password')
      world.passwordSet = true
    },
    markUserEmailVerified: async () => {
      await rejectWhen(failing === 'mark the address verified')
      return true
    },
    inheritScopeAssignments: async () => {
      await rejectWhen(failing === 'copy the grants')
      world.grantsCopied = true
      return 1
    },
  } as unknown as InvitationStore
  const services = {
    store,
    engine: {
      hashPassword: async () => {
        await rejectWhen(failing === 'hash the password')
        return 'hashed'
      },
      checkPassword: () => Promise.resolve('clear'),
      reportBreachedPassword: () => undefined,
      createUser: () => Promise.resolve(undefined),
    },
    run: () => Promise.reject(new Error('not used')),
  } as unknown as InvitationServices
  const layer = Layer.mergeAll(
    Layer.succeed(Invitations, services),
    Layer.succeed(InviteLinkRepository, {
      invitationLinkOf: () => Effect.succeed(LINK.id),
      findById: () => Effect.succeed(LINK),
      claimUse: () =>
        Effect.sync(() => {
          if (failing === 'count the use') return false
          world.uses += 1
          return true
        }),
      releaseUse: () => Effect.sync(() => void (world.uses -= 1)),
      forgetInvitation: () =>
        failing === 'forget the link'
          ? Effect.fail(new InviteLinkDatabaseError({ cause: new Error('unreachable') }))
          : Effect.sync(() => void (world.linkForgotten = true)),
    } as unknown as InviteLinkRepository['Service']),
    Layer.succeed(AuthRepository, {
      getUserRole: () => Effect.succeed('manager'),
      findUserEmailById: () => Effect.succeed('hugo@choir.example'),
    } as unknown as AuthRepository['Service']),
    Layer.succeed(AuditLogRepository, {
      append: () => Effect.sync(() => void (world.recorded = true)),
    } as unknown as AuditLogRepository['Service'])
  )
  return { world, layer }
}

const accept = async (failing: FailingStep) => {
  const { world, layer } = worldFor(failing)
  const exit = await Effect.runPromiseExit(
    acceptInvitation({
      authConfig,
      body: { token: 'token', password: 'a long passphrase 42' },
    }).pipe(Effect.provide(layer))
  )
  const status = Exit.isSuccess(exit) ? exit.value.status : 'failed'
  return { world, status }
}

describe("an invite link's invitation, accepted", () => {
  test('in full: the grants, the password, the forgotten link, one use, recorded', async () => {
    const { world, status } = await accept('none')
    expect(status).toBe('accepted')
    expect(world).toEqual({
      uses: 1,
      grantsCopied: true,
      passwordSet: true,
      linkForgotten: true,
      recorded: true,
    })
  })

  const steps: readonly FailingStep[] = [
    'count the use',
    'copy the grants',
    'consume the token',
    'hash the password',
    'set the password',
    'forget the link',
    'mark the address verified',
  ]

  for (const step of steps) {
    test(`failing to ${step} leaves no password without grants, and loses no use`, async () => {
      const { world, status } = await accept(step)
      // A password is never set without the creator's grants.
      expect(!world.passwordSet || world.grantsCopied).toBe(true)
      // A use is counted exactly when the account was made.
      expect(world.uses).toBe(world.passwordSet ? 1 : 0)
      expect(status === 'accepted').toBe(world.passwordSet)
    })
  }

  test('a failure after the password leaves the acceptance standing', async () => {
    for (const step of ['forget the link', 'mark the address verified'] as const) {
      const { world, status } = await accept(step)
      expect(status).toBe('accepted')
      expect(world.uses).toBe(1)
    }
  })
})
