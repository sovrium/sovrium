/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  OrganizationBoundary,
  withinReach,
} from '@/application/ports/services/organization-boundary'
import {
  NEUTRAL_REACH,
  reachOfInstanceJob,
  reachOfNobody,
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import {
  beganByOperator,
  begunByOperator,
} from '@/domain/models/app/auth/organization-start-service'
import { buildAutomationContext } from '../resolve-trigger-data'
import {
  asEventStart,
  asOperatorsStart,
  organizationOfRun,
  reachOfRun,
  withOrganizationOfStart,
} from './run-organization-reach'
import type { App } from '@/domain/models/app'

const app = {
  name: 'web-host',
  auth: { organizations: {} },
  tables: [{ name: 'projects' }],
} as unknown as App

const OF_ONE = {}
const OF_ALL = { organizations: 'all' } as const

describe('reachOfRun', () => {
  test('a run belongs to the organisation of whoever started it', () => {
    const hers = reachOfOrganization(app, { id: 'org-feldspar' })
    expect(reachOfRun(app, OF_ONE, hers)).toBe(hers)
    expect(reachOfRun(app, OF_ONE, reachOfNobody(app)).kind).toBe('none')
  })

  test('an automation serving every organisation reaches them all, whoever started it', () => {
    for (const started of [
      reachOfOrganization(app, { id: 'org-feldspar' }),
      reachOfStaff(app),
      reachOfNobody(app),
    ]) {
      expect(reachOfRun(app, OF_ALL, started)).toMatchObject(reachOfInstanceJob(app))
    }
  })

  test('what such a job starts does not inherit its reach', () => {
    expect(reachOfRun(app, OF_ONE, reachOfInstanceJob(app)).kind).toBe('none')
  })

  test('an app serving no organisation has one reach for everything', () => {
    const plain = { name: 'web-host', tables: [{ name: 'projects' }] } as unknown as App
    expect(reachOfRun(plain, OF_ONE, NEUTRAL_REACH)).toEqual(NEUTRAL_REACH)
    expect(reachOfRun(plain, OF_ALL, NEUTRAL_REACH)).toEqual(NEUTRAL_REACH)
  })
})

const filed = (reach: Parameters<typeof withinReach>[0]) =>
  Effect.runSync(organizationOfRun.pipe(withinReach(reach)))

describe('the organisation a run is filed under and told of', () => {
  const hers = reachOfOrganization(app, { id: 'org-feldspar' })
  const triggerOf = (reach: typeof hers | typeof NEUTRAL_REACH) =>
    Effect.runSync(
      withOrganizationOfStart(
        { app, triggerData: { body: { organization: 'org-basalt' } } },
        ({ triggerData }) => Effect.succeed(buildAutomationContext(triggerData)['trigger'])
      ).pipe(withinReach(reach))
    ) as Readonly<Record<string, unknown>>

  test('is hers for a run in one organisation, none for a job or staff', () => {
    expect(filed(hers)).toEqual({ organizationId: 'org-feldspar' })
    for (const reach of [reachOfInstanceJob(app), reachOfStaff(app), NEUTRAL_REACH]) {
      expect(filed(reach)).toEqual({})
    }
  })

  test('reads at trigger.organization, whatever the payload names', () => {
    const trigger = triggerOf(hers)
    expect(trigger['organization']).toBe('org-feldspar')
    expect(trigger['data']).not.toHaveProperty('inOrganization')
    expect(trigger['data']).toMatchObject({ organization: 'org-basalt' })
  })

  test('is absent for a start of no organisation', () => {
    expect(triggerOf(NEUTRAL_REACH)).not.toHaveProperty('organization')
  })

  test('a start by staff says so only where the app asks them for a passkey', () => {
    const asking = {
      ...app,
      auth: { organizations: {}, passkeys: { requireForAdmin: true } },
    } as unknown as App
    const dataOf = (served: App, reach: ReturnType<typeof reachOfStaff>) =>
      Effect.runSync(
        withOrganizationOfStart({ app: served, triggerData: {} }, ({ triggerData }) =>
          Effect.succeed(triggerData)
        ).pipe(withinReach(reach))
      )
    expect(dataOf(asking, reachOfStaff(asking))).toEqual({ startedAsStaff: true })
    expect(dataOf(asking, reachOfNobody(asking))).toEqual({})
    expect(dataOf(app, reachOfStaff(app))).toEqual({})
    const trigger = buildAutomationContext({ startedAsStaff: true })['trigger']
    expect(trigger).toEqual({ data: {} })
  })
})

/** Whether a run called by one of `caller`, started in `start`, began with the operator. */
const calledFrom = (start: OrganizationReach, caller: typeof OF_ONE | typeof OF_ALL) =>
  beganByOperator(reachOfRun(app, OF_ONE, reachOfRun(app, caller, start)))

describe('whether the operator began a run', () => {
  const scheduled = begunByOperator(reachOfNobody(app), true)
  const reached = Effect.map(OrganizationBoundary, (reach) => reach)
  const factsOf = (served: App, reach: OrganizationReach) =>
    Effect.runSync(
      withOrganizationOfStart({ app: served, triggerData: {} }, ({ triggerData }) =>
        Effect.succeed(triggerData)
      ).pipe(withinReach(reach))
    )

  test('is said by a schedule and by a secret, and widens nothing', () => {
    expect(Effect.runSync(asOperatorsStart(reached).pipe(withinReach(reachOfNobody(app))))).toEqual(
      scheduled
    )
    const hers = reachOfOrganization(app, { id: 'org-feldspar' })
    expect(Effect.runSync(asOperatorsStart(reached).pipe(withinReach(hers)))).toBe(hers)
    expect(Effect.runSync(asOperatorsStart(reached).pipe(withinReach(NEUTRAL_REACH)))).toBe(
      NEUTRAL_REACH
    )
  })

  test('is not so of what his own work, or his staff, only caused', () => {
    for (const reach of [scheduled, reachOfStaff(app), reachOfNobody(app)]) {
      const caused = Effect.runSync(asEventStart(reached).pipe(withinReach(reach)))
      expect(caused.kind).toBe(reach.kind)
      expect(beganByOperator(caused)).toBe(false)
    }
  })

  test('is decided by the first start for what a run calls, through a job too', () => {
    for (const caller of [OF_ONE, OF_ALL]) {
      expect(calledFrom(scheduled, caller)).toBe(true)
      expect(calledFrom(reachOfNobody(app), caller)).toBe(false)
    }
  })

  test('is kept with the run, read by no step, and never in an app serving no organisation', () => {
    expect(factsOf(app, scheduled)).toEqual({ startedByOperator: true })
    expect(factsOf(app, reachOfNobody(app))).toEqual({})
    expect(factsOf({ name: 'web-host' } as unknown as App, NEUTRAL_REACH)).toEqual({})
    expect(buildAutomationContext({ startedByOperator: true })['trigger']).toEqual({ data: {} })
  })
})
