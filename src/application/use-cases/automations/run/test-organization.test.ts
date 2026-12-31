/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { OrganizationRepository } from '@/application/ports/repositories/auth/organization-repository'
import {
  OrganizationBoundary,
  withinReach,
} from '@/application/ports/services/organization-boundary'
import {
  NEUTRAL_REACH,
  reachOfNobody,
  reachOfStaff,
} from '@/domain/models/app/auth/organization-reach-service'
import { hasBrowserSessions } from '@/domain/models/app/auth/organization-start-service'
import { withOrganizationOfStart } from './run-organization-reach'
import { reachRunStartedIn } from './stored-run-reach'
import { whereTestWorks, withoutItsStart, type TestStart } from './test-organization'
import type { TriggerData } from '../resolve-trigger-data'
import type { App } from '@/domain/models/app'
import type { Trigger } from '@/domain/models/app/automations/trigger'

const app = { name: 'web-host', auth: { organizations: {} } } as unknown as App
const plain = { name: 'web-host' } as unknown as App

const cron = { type: 'cron', expression: '0 6 * * *' } as unknown as Trigger
const record = { type: 'record', table: 'projects', event: 'create' } as unknown as Trigger
const webhook = (auth?: string) =>
  ({
    type: 'webhook',
    method: 'POST',
    ...(auth === undefined ? {} : { auth: { type: auth } }),
  }) as unknown as Trigger

const OPERATORS = [cron, ...['bearer', 'apiKey', 'basic', 'hmac'].map(webhook)]
const OTHERS = [record, webhook(), webhook('public'), webhook('session')]

const NOBODY = { startedByHand: false, triggeredByUserId: null }
const inFeldspar: TestStart = { ...NOBODY, organizationId: 'org-feldspar' }
/** An earlier run of a schedule, as its row keeps it. */
const ofSchedule: TestStart = {
  ...NOBODY,
  organizationId: undefined,
  triggerData: { startedByOperator: true },
}

/** Feldspar is open, with Lea in it; Nadia is staff; Omar belongs to none. */
const stored = <A, E, R>(program: Effect.Effect<A, E, R>) =>
  program.pipe(
    Effect.provideService(OrganizationRepository, {
      exists: () => Effect.succeed(true),
      findMembership: (userId: string, id: string) =>
        Effect.succeed(userId === 'lea' ? { id, name: 'Feldspar', role: 'owner' } : undefined),
    } as unknown as OrganizationRepository['Service']),
    Effect.provideService(AuthRepository, {
      getUserRole: (userId: string) => Effect.succeed(userId === 'nadia' ? 'admin' : 'member'),
    } as unknown as AuthRepository['Service'])
  )

/** What a test reaches, and what its run keeps of its start. */
const testOf = (
  trigger: Trigger,
  { start, starter, of = app }: { start?: TestStart; starter?: string; of?: App } = {}
) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const reach = yield* OrganizationBoundary
      const kept = yield* withOrganizationOfStart(
        { app: of, triggerData: {} as TriggerData },
        (run) => Effect.succeed(run.triggerData)
      )
      return { reach, kept }
    }).pipe(
      whereTestWorks(of, { start, trigger, starter }),
      withinReach(reachOfNobody(of)),
      stored
    ) as Effect.Effect<{ reach: OrganizationBoundary['Service']; kept: TriggerData }>
  )

/** Whether a retry of a test of `trigger` has the operator's session. */
const again = async (trigger: Trigger) => {
  const { kept } = await testOf(trigger)
  const row = { ...NOBODY, organizationId: undefined, triggerData: kept }
  return hasBrowserSessions(await Effect.runPromise(stored(reachRunStartedIn(app, row))))
}

describe('whereTestWorks, naming neither an organisation nor an account', () => {
  test('starts as the operator for a schedule, and for a webhook asking for a secret', async () => {
    for (const trigger of OPERATORS) {
      const { reach, kept } = await testOf(trigger)
      expect(hasBrowserSessions(reach)).toBe(true)
      expect(kept).toEqual({ startedByOperator: true })
    }
  })

  test('reaches no more records for it: those of nobody, as before', async () => {
    for (const trigger of OPERATORS) {
      const { byOperator, ...reach } = (await testOf(trigger)).reach as { byOperator?: boolean }
      expect(byOperator).toBe(true)
      expect(reach as unknown).toEqual(reachOfNobody(app))
    }
  })

  test('starts signed out for any other trigger, and keeps nothing', async () => {
    for (const trigger of OTHERS) {
      expect(await testOf(trigger)).toEqual({ reach: reachOfNobody(app), kept: {} })
    }
  })

  test('is tried again as it started', async () => {
    expect(await again(cron)).toBe(true)
    expect(await again(webhook('hmac'))).toBe(true)
    expect(await again(webhook())).toBe(false)
  })

  test('of an earlier run, starts as that run did', async () => {
    expect(hasBrowserSessions((await testOf(cron, { start: ofSchedule })).reach)).toBe(true)
    const ofNobody = { ...ofSchedule, triggerData: {} }
    expect(hasBrowserSessions((await testOf(cron, { start: ofNobody })).reach)).toBe(false)
  })
})

describe('whereTestWorks, naming an organisation or an account', () => {
  test('works in the organisation, whatever the trigger', async () => {
    for (const trigger of [...OPERATORS, ...OTHERS]) {
      const { reach, kept } = await testOf(trigger, { start: inFeldspar })
      expect(reach).toMatchObject({ kind: 'one', organizationId: 'org-feldspar' })
      expect(kept).toEqual({ inOrganization: 'org-feldspar' })
      const hers = await testOf(trigger, { start: inFeldspar, starter: 'lea' })
      expect(hers.reach).toMatchObject({ kind: 'one', organizationId: 'org-feldspar' })
    }
  })

  test('as somebody of no organisation, starts signed out, whatever the trigger', async () => {
    for (const trigger of [...OPERATORS, ...OTHERS]) {
      expect(await testOf(trigger, { starter: 'omar' })).toEqual({
        reach: reachOfNobody(app),
        kept: {},
      })
    }
  })

  test("as somebody, on an earlier run of a schedule, is hers and not the operator's", async () => {
    expect((await testOf(cron, { start: ofSchedule, starter: 'omar' })).reach).toEqual(
      reachOfNobody(app)
    )
    expect((await testOf(cron, { start: ofSchedule, starter: 'nadia' })).reach).toEqual(
      reachOfStaff(app)
    )
  })
})

describe('a test in an app declaring no organisation', () => {
  test('is left as it was, whatever the trigger and whoever is named', async () => {
    for (const trigger of [...OPERATORS, ...OTHERS]) {
      for (const starter of [undefined, 'lea']) {
        expect(await testOf(trigger, { of: plain, ...(starter && { starter }) })).toEqual({
          reach: NEUTRAL_REACH,
          kept: {},
        })
      }
    }
  })

  test('keeps the very data it was given', () => {
    const data = { body: { a: 1 }, startedByOperator: true } as TriggerData
    expect(withoutItsStart(plain, data)).toBe(data)
  })
})

describe('withoutItsStart', () => {
  test('drops what the data says of who began it, and nothing else', () => {
    const data = { body: { a: 1 }, startedByOperator: true } as TriggerData
    expect(withoutItsStart(app, data)).toEqual({ body: { a: 1 } })
  })
})
