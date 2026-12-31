/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AuditLogRepository } from '@/application/ports/repositories/admin/audit-log-repository'
import {
  AuthDatabaseError,
  AuthRepository,
} from '@/application/ports/repositories/auth/auth-repository'
import { handleAuthUnbanUser } from './auth'
import type { ActionOutcome, AutomationContext } from './shared'
import type { App } from '@/domain/models/app'

const app = { name: 'desk' } as unknown as App

/** An account store that holds nobody. */
const nobody = {
  userExists: () => Effect.succeed(false),
} as unknown as AuthRepository['Service']

const unban = (automation: AutomationContext): Promise<ActionOutcome> =>
  Effect.runPromise(
    // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off -- probe test: only the account store is provided on purpose; an unknown account returns before any other service is reached, so the cast declares a requirement set the runtime genuinely satisfies here
    handleAuthUnbanUser(
      { type: 'auth', operator: 'unbanUser', props: { userId: 'u-missing' } },
      app,
      automation,
      undefined
    ).pipe(Effect.provideService(AuthRepository, nobody)) as Effect.Effect<ActionOutcome>
  )

describe('auth/unbanUser on an account that does not exist', () => {
  test('a run someone started by hand answers the records API refusal', async () => {
    const outcome = await unban({ name: 'lift', id: 'a-1', userId: 'u-1', startedByHand: true })

    expect(outcome).toEqual({ status: 'failure', error: 'Resource not found' })
  })

  test('a run nobody started keeps naming the account', async () => {
    const outcome = await unban({ name: 'lift', id: 'a-1' })

    expect(outcome).toEqual({
      status: 'failure',
      error: "auth.unbanUser: no user found with id 'u-missing'",
    })
  })
})

/**
 * An account store holding `u-1`, banned or not, recording in one list the
 * order in which its OAuth client connections were ended and its ban lifted,
 * beside an audit store recording the entries written.
 */
const holding = (
  banned: boolean,
  ending: 'works' | 'fails',
  reading: 'works' | 'fails' = 'works'
) => {
  const steps: string[] = []
  const entries: unknown[] = []
  const store = {
    userExists: () => Effect.succeed(true),
    findUserBanState: () =>
      reading === 'fails'
        ? Effect.fail(new AuthDatabaseError({ cause: new Error('the database is unreachable') }))
        : Effect.succeed({ banned }),
    unbanUser: (userId: string) => Effect.sync(() => void steps.push(`unban ${userId}`)),
    endUserConnections: (userId: string) =>
      ending === 'fails'
        ? Effect.fail(new AuthDatabaseError({ cause: new Error('the database is unreachable') }))
        : Effect.sync(() => {
            steps.push(`end ${userId}`)
            return []
          }),
  } as unknown as AuthRepository['Service']
  const audit = {
    append: (entry: unknown) => Effect.sync(() => void entries.push(entry)),
  } as unknown as AuditLogRepository['Service']
  return { steps, entries, store, audit }
}

const lift = (held: ReturnType<typeof holding>): Promise<ActionOutcome> =>
  Effect.runPromise(
    // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off -- probe test: the account and audit stores are the only services the unban reaches, so the cast declares a requirement set the runtime genuinely satisfies here
    handleAuthUnbanUser(
      { type: 'auth', operator: 'unbanUser', props: { userId: 'u-1' } },
      app,
      { name: 'lift', id: 'a-1' },
      undefined
    ).pipe(
      Effect.provideService(AuthRepository, held.store),
      Effect.provideService(AuditLogRepository, held.audit)
    ) as Effect.Effect<ActionOutcome>
  )

describe('auth/unbanUser ends the account connections to OAuth clients', () => {
  test('for a banned account, the connections end before the ban is lifted, and the lift is recorded', async () => {
    const held = holding(true, 'works')

    expect(await lift(held)).toEqual({ status: 'success', output: { userId: 'u-1' } })
    expect(held.steps).toEqual(['end u-1', 'unban u-1'])
    expect(held.entries).toHaveLength(1)
  })

  test('when they cannot be ended, the ban is kept, nothing is recorded, and the step fails', async () => {
    const held = holding(true, 'fails')

    expect(await lift(held)).toEqual({
      status: 'failure',
      error:
        "auth.unbanUser: the ban on 'u-1' was kept, because the account's connections to OAuth clients could not be ended",
    })
    expect(held.steps).toEqual([])
    expect(held.entries).toEqual([])
  })

  test('for an account that is not banned, no connection is ended and nothing is recorded', async () => {
    const held = holding(false, 'fails')

    expect(await lift(held)).toEqual({ status: 'success', output: { userId: 'u-1' } })
    expect(held.steps).toEqual(['unban u-1'])
    expect(held.entries).toEqual([])
  })
})

describe('auth/unbanUser when the ban state cannot be read', () => {
  test('keeps the ban: no ending is asked for, no unban is written or recorded, and the step fails', async () => {
    const held = holding(true, 'works', 'fails')

    expect(await lift(held)).toEqual({
      status: 'failure',
      error:
        "auth.unbanUser: the ban on 'u-1' was kept, because whether the account is banned could not be read",
    })
    expect(held.steps).toEqual([])
    expect(held.entries).toEqual([])
  })
})
