/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, spyOn, test } from 'bun:test'
import { Effect, Layer, Ref } from 'effect'
import {
  AuthDatabaseError,
  AuthRepository,
} from '@/application/ports/repositories/auth/auth-repository'
import { InviteLinkRepository } from '@/application/ports/repositories/auth/invite-link-repository'
import { AutomationFiberBridge } from '@/application/ports/services/automation-fiber-bridge'
import { HourlySendCounts } from '@/application/ports/services/hourly-send-counts'
import { Invitations } from '@/application/ports/services/invitations'
import { KeyedTurns } from '@/application/ports/services/keyed-turns'
import { ServerOrigin } from '@/application/ports/services/server-origin'
import { askThroughInviteLink } from './invite-link-redeem'
import type { InvitationServices } from '@/application/ports/contracts/invitation-services'
import type { InviteLinkRow } from '@/application/ports/repositories/auth/invite-link-repository'
import type { HeldBackWarnings, SendCounts } from '@/application/ports/services/hourly-send-counts'
import type { App } from '@/domain/models/app'

const app = {
  name: 'choir',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [{ name: 'manager', level: 60 }],
    inviteLinks: { roles: ['member'], creators: ['admin', 'manager'] },
  },
} as unknown as App

const LINK: InviteLinkRow = {
  id: 'link-1',
  creatorId: 'hugo',
  role: 'member',
  maxUses: null,
  uses: 0,
  allowedEmailDomains: [],
  createdAt: new Date(0),
  expiresAt: new Date(Date.now() + 86_400_000),
  revokedAt: null,
}

/** A promise runner the ask never asks for. */
const refuseToRun = (): Promise<never> => Promise.reject(new Error('not used'))

/** The services an ask needs, every call it makes written to `calls`. */
const servicesFor = (
  calls: string[],
  background: (() => Promise<unknown>)[],
  lookup: () => Effect.Effect<ReadonlyMap<string, string>, AuthDatabaseError>
) => {
  const reminded: string[] = []
  const mailer = {
    invitation: () => Promise.resolve(true),
    inviteLinkReminder: ({ email }: { readonly email: string }) => {
      calls.push('reminder')
      reminded.push(email)
      return Promise.resolve()
    },
  }
  const layer = Layer.mergeAll(
    Layer.succeed(InviteLinkRepository, {
      findLiveBySecret: () => Effect.sync(() => (calls.push('judge link'), LINK)),
      invitationLinkOf: () => Effect.void,
    } as unknown as InviteLinkRepository['Service']),
    Layer.succeed(AuthRepository, {
      getUserRole: () => Effect.succeed('manager'),
      findUserIdsByEmails: () =>
        Effect.andThen(
          Effect.sync(() => calls.push('lookup')),
          lookup()
        ),
      findUserBanState: () => Effect.succeed({ banned: false }),
    } as unknown as AuthRepository['Service']),
    Layer.succeed(ServerOrigin, {
      current: Effect.succeed('https://choir.example'),
      listening: Effect.succeed('http://127.0.0.1:4711'),
    }),
    Layer.succeed(Invitations, {} as InvitationServices),
    // The address's turn, written to `calls` as it is taken and given back.
    Layer.succeed(
      KeyedTurns,
      KeyedTurns.of({
        // Never asked for by an invite link: its places run at once.
        placesInLine: (keys) =>
          Effect.succeed(keys.map(() => ({ run: (effect) => effect, leave: Effect.void }))),
        inTurn:
          (key) =>
          <A, E, R>(effect: Effect.Effect<A, E, R>) =>
            Effect.ensuring(
              Effect.andThen(
                Effect.sync(() => calls.push(`turn ${key}`)),
                effect
              ),
              Effect.sync(() => calls.push('turn given back'))
            ),
      })
    ),
    Layer.effect(
      HourlySendCounts,
      Effect.gen(function* () {
        return HourlySendCounts.of({
          approvalEmails: yield* Ref.make<SendCounts>(new Map()),
          textMessages: yield* Ref.make<SendCounts>(new Map()),
          approvalWarnings: yield* Ref.make<HeldBackWarnings>(new Map()),
          answerCopies: yield* Ref.make<SendCounts>(new Map()),
          accessRequests: yield* Ref.make<SendCounts>(new Map()),
          inviteLinkAsks: yield* Ref.make<SendCounts>(new Map()),
        })
      })
    ),
    Layer.succeed(
      AutomationFiberBridge,
      AutomationFiberBridge.of({
        promiseRunner: () => refuseToRun,
        // The background work is kept, not run: the test runs it after the answer.
        trackBackground: <A, E, R>(_kind: string, program: Effect.Effect<A, E, R>) =>
          Effect.flatMap(Effect.context<R>(), (context) =>
            Effect.sync(() => {
              background.push(() => Effect.runPromiseWith(context)(program))
            })
          ) as never,
      })
    )
  )
  return { layer, mailer, reminded }
}

/** Let the forked fiber that hands the work over run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

const ask = (mailer: Parameters<typeof askThroughInviteLink>[0]['mailer'], email: string) =>
  askThroughInviteLink({
    app,
    secret: 'secret',
    body: { email },
    clientKey: '203.0.113.7',
    mailer,
  })

describe('askThroughInviteLink', () => {
  test('answers before the address is looked up, then does the work afterwards', async () => {
    const calls: string[] = []
    const background: (() => Promise<unknown>)[] = []
    const { layer, mailer, reminded } = servicesFor(calls, background, () =>
      Effect.succeed(new Map([['ines@choir.example', 'ines']]))
    )
    const answer = await Effect.runPromise(
      ask(mailer, 'ines@choir.example').pipe(Effect.provide(layer))
    )
    expect(answer).toEqual({ status: 'sent' })
    expect(calls).toEqual(['judge link'])
    await settle()
    expect(calls).toEqual(['judge link'])
    expect(background).toHaveLength(1)

    await background[0]!()
    // The look-up runs in the address's turn; the mail goes out after it is given back.
    expect(calls).toEqual([
      'judge link',
      'turn ines@choir.example',
      'lookup',
      'turn given back',
      'reminder',
    ])
    expect(reminded).toEqual(['ines@choir.example'])
  })

  test('a failing background step is logged by its kind alone and never answered', async () => {
    const calls: string[] = []
    const background: (() => Promise<unknown>)[] = []
    const { layer, mailer } = servicesFor(calls, background, () =>
      Effect.fail(new AuthDatabaseError({ cause: new Error('the store is unreachable') }))
    )
    const answer = await Effect.runPromise(
      ask(mailer, 'lucie@choir.example').pipe(Effect.provide(layer))
    )
    expect(answer).toEqual({ status: 'sent' })
    await settle()

    const printed: string[] = []
    const keep = (chunk: unknown) => (printed.push(String(chunk)), true)
    const spies = [
      spyOn(console, 'error').mockImplementation(keep),
      spyOn(process.stdout, 'write').mockImplementation(keep),
      spyOn(process.stderr, 'write').mockImplementation(keep),
    ]
    try {
      await background[0]!()
    } finally {
      spies.forEach((spy) => spy.mockRestore())
    }
    const log = printed.join('\n')
    expect(log).toContain('an invite-link ask could not be completed')
    expect(log).toContain('AuthDatabaseError')
    // A database error's text can carry the address: only its kind is written.
    expect(log).not.toContain('the store is unreachable')
    expect(log).not.toContain('lucie@choir.example')
  })
})
