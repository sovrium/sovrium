/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  OrganizationBoundary,
  withinReach,
} from '@/application/ports/services/organization-boundary'
import {
  reachOfInstanceJob,
  reachOfNobody,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import {
  beganByOperator,
  begunByOperator,
} from '@/domain/models/app/auth/organization-start-service'
import { staffProveThemselves } from '@/domain/models/app/auth/organizations-service'
import type { TriggerData } from '../resolve-trigger-data'
import type { App } from '@/domain/models/app'

type Automation = NonNullable<App['automations']>[number]

/**
 * Whose records a run of `automation` reaches, started where `started` does:
 * every organisation's when it declares `organizations: all`, whoever started
 * it; otherwise those of whoever or whatever started it. What such a job
 * starts in turn does not inherit its reach: an automation that does not
 * declare it reaches no customer record from there. The first start still says
 * whether the operator began it, whatever is called from it.
 */
export const reachOfRun = (
  app: App,
  automation: Pick<Automation, 'organizations'>,
  started: OrganizationReach
): OrganizationReach => {
  const byOperator = beganByOperator(started)
  if (automation.organizations === 'all') {
    return begunByOperator(reachOfInstanceJob(app), byOperator)
  }
  return started.kind === 'job' ? begunByOperator(reachOfNobody(app), byOperator) : started
}

/** `run`, in the reach of its automation ({@link reachOfRun}). Every run loop goes through it. */
export const inReachOfRun =
  (app: App, automation: Pick<Automation, 'organizations'>) =>
  <A, E, R>(run: Effect.Effect<A, E, R>): Effect.Effect<A, E, R | OrganizationBoundary> =>
    Effect.flatMap(OrganizationBoundary, (started) =>
      run.pipe(withinReach(reachOfRun(app, automation, started)))
    ).pipe(Effect.withSpan('automations.in-reach-of-run'))

/**
 * `start`, begun by the operator himself: a tick of a schedule, a call proving
 * the secret of its webhook. It reaches no more records, only what his other
 * work keeps under a name (`organization-start-service.ts`).
 */
export const asOperatorsStart = <A, E, R>(
  start: Effect.Effect<A, E, R>
): Effect.Effect<A, E, R | OrganizationBoundary> =>
  Effect.flatMap(OrganizationBoundary, (reach) =>
    start.pipe(withinReach(begunByOperator(reach, true)))
  ).pipe(Effect.withSpan('automations.as-operators-start'))

/**
 * `start`, set off by something that happened (a record written, a form sent,
 * another automation failing): the operator did not begin it, even when his own
 * work or his staff caused it.
 */
export const asEventStart = <A, E, R>(
  start: Effect.Effect<A, E, R>
): Effect.Effect<A, E, R | OrganizationBoundary> =>
  Effect.flatMap(OrganizationBoundary, (reach) =>
    start.pipe(withinReach(begunByOperator(reach, false)))
  ).pipe(Effect.withSpan('automations.as-event-start'))

/**
 * The organisation the row of a run, or of what a run asks for, is filed under:
 * the one it runs in. None for a run of `organizations: all`, whose rows are
 * read by staff alone and may name records of several.
 */
export const organizationOfRun: Effect.Effect<
  { readonly organizationId?: string },
  never,
  OrganizationBoundary
> = Effect.map(OrganizationBoundary, (reach) =>
  reach.kind === 'one' ? { organizationId: reach.organizationId } : {}
).pipe(Effect.withSpan('automations.organization-of-run'))

/** `started`, with `facts` of its start in its trigger data, over whatever it carries. */
const withTriggerData = <I extends { readonly triggerData: TriggerData }>(
  started: I,
  facts: StartFacts
): I => ({ ...started, triggerData: { ...started.triggerData, ...facts } })

type StartFacts = Pick<TriggerData, 'inOrganization' | 'startedAsStaff' | 'startedByOperator'>

/** What the run must keep of its start, for when it is taken up again (`stored-run-reach.ts`). */
const factsOfStart = (app: App, reach: OrganizationReach): StartFacts | undefined => {
  if (reach.kind === 'one') return { inOrganization: reach.organizationId }
  if (reach.kind === 'staff') {
    return staffProveThemselves(app) ? { startedAsStaff: true } : undefined
  }
  return beganByOperator(reach) ? { startedByOperator: true } : undefined
}

/**
 * `run` of `started`, its trigger data naming the organisation the start belongs
 * to (`{{trigger.organization}}`): what tells a run of `organizations: all`,
 * which reaches them all, whose record or request it answers. A start by staff
 * of an app asking them for a passkey says so in it, and so does a start of the
 * operator's own, for a run taken up again (`stored-run-reach.ts`). Unchanged
 * for any other start of no organisation.
 */
export const withOrganizationOfStart = <
  I extends { readonly app: App; readonly triggerData: TriggerData },
  A,
  E,
  R,
>(
  started: I,
  run: (input: I) => Effect.Effect<A, E, R>
): Effect.Effect<A, E, R | OrganizationBoundary> =>
  Effect.flatMap(OrganizationBoundary, (reach) => {
    const facts = factsOfStart(started.app, reach)
    return run(facts === undefined ? started : withTriggerData(started, facts))
  }).pipe(Effect.withSpan('automations.with-organization-of-start'))
