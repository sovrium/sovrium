/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The customer organisation a test run works in: the one `--organization`
 * names, the one the tested run worked in, or none. A test that would work in
 * none while its automation needs one is refused before anything runs, rather
 * than print a run that found no record. A test naming neither an organisation
 * nor an account starts as a run of its trigger would: the operator's own for a
 * schedule, or a webhook asking for a secret.
 */

import { Effect } from 'effect'
import { OrganizationRepository } from '@/application/ports/repositories/auth/organization-repository'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import { organizationNeedOf } from '@/domain/models/app/automations/organization-need-service'
import { startsForOperator } from '@/domain/models/app/automations/trigger/operator-start-service'
import { asOperatorsStart } from './run-organization-reach'
import { inReachRunStartedIn } from './stored-run-reach'
import type { TriggerData } from '../resolve-trigger-data'
import type { PersistedRun } from '@/application/ports/repositories/automations/automation-run-repository'
import type { App } from '@/domain/models/app'
import type { Trigger } from '@/domain/models/app/automations/trigger'

type Automation = NonNullable<App['automations']>[number]

/** Where a test works: what a stored run says of its own start. */
export type TestStart = Pick<
  PersistedRun,
  'organizationId' | 'startedByHand' | 'triggeredByUserId'
> & { readonly triggerData?: unknown }

const LISTED = '`sovrium organizations list` prints them.'

/**
 * Why a test of `automation` may not work in `named`, the organisation it was
 * given (`undefined` for none), or `undefined` when it may. `tested` says it
 * takes the data of an earlier run, which works where that run did.
 */
export const testOrganizationRefusal = Effect.fn('automations.test-organization-refusal')(
  function* (
    app: App,
    automation: Automation,
    { named, tested }: { readonly named: string | undefined; readonly tested: boolean }
  ) {
    if (named === undefined) {
      const need = tested ? undefined : organizationNeedOf(app, automation)
      return need === undefined
        ? undefined
        : `Automation '${automation.name}' ${need}: name the one the test works in with --organization <id>. ${LISTED}`
    }
    if (!servesOrganizations(app)) {
      return '--organization names a customer organisation, and this app declares no auth.organizations.'
    }
    if (tested) {
      return 'A test of an earlier run works in the organisation of that run: remove --organization.'
    }
    const open = yield* (yield* OrganizationRepository).exists(named)
    return open ? undefined : `No open organisation has the id '${named}'. ${LISTED}`
  }
)

/** Whether `userId` belongs to the organisation `named`; anybody does when none is named. */
export const belongsWhereNamed = Effect.fn('automations.belongs-where-named')(function* (
  named: string | undefined,
  userId: string
) {
  if (named === undefined) return true
  const membership = yield* (yield* OrganizationRepository).findMembership(userId, named)
  return membership !== undefined
})

/**
 * `data` less what says who began the run it comes from: the test's own run
 * says it again, by where it runs (`withOrganizationOfStart`). Unchanged in an
 * app declaring no organisation.
 */
export const withoutItsStart = (app: App, data: TriggerData): TriggerData => {
  if (!servesOrganizations(app)) return data
  const { startedByOperator: _, ...rest } = data
  return rest
}

/** What says where a test works, and as whom. */
interface TestPlace {
  /** The tested run, or the organisation the test names; none when it names neither. */
  readonly start: TestStart | undefined
  /** The trigger the test runs as. */
  readonly trigger: Trigger
  /** The account the test runs as (`--as`). */
  readonly starter: string | undefined
}

/**
 * `program` where the test works: in the organisation of `start`, as `starter`
 * once the test names one, as she stands there now. Without a start it stays
 * where it is, begun as a run of its trigger is unless somebody is named. That
 * changes no record it reaches (`organization-start-service.ts`).
 */
export const whereTestWorks =
  (app: App, { start, trigger, starter }: TestPlace) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      if (start === undefined) {
        return starter === undefined && startsForOperator(trigger)
          ? yield* asOperatorsStart(program)
          : yield* program
      }
      // Hers, whoever began the tested run: nothing it kept of its start is read.
      const started =
        starter === undefined
          ? start
          : {
              ...start,
              startedByHand: true,
              triggeredByUserId: starter,
              triggerData: withoutItsStart(app, (start.triggerData ?? {}) as TriggerData),
            }
      return yield* program.pipe(inReachRunStartedIn(app, started))
    }).pipe(Effect.withSpan('automations.where-test-works'))
