/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whose records a run taken up again reaches: a run resumed after a wait, an
 * approval or a restart, replayed, or released from a hold goes on in the
 * organisation its row names, whoever or whatever takes it up. Its reach is
 * decided afresh, as a session's is on each request: a person who started it by
 * hand holds the role she has there NOW, and reaches nothing once she has left.
 * Where the app asks its administrators for a passkey, a run they started reads
 * every organisation only if it was started as staff, whoever takes it up. A run
 * the operator began (a schedule, a webhook's secret) is still his, whoever
 * takes it up, and reaches no more records for it.
 * Nothing runs inside an organisation that has closed: a run taken up again
 * still names it, and is ended there (`closed-organization.ts`).
 */

import { Effect } from 'effect'
import { OrganizationRepository } from '@/application/ports/repositories/auth/organization-repository'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { reachOfColleague } from '@/application/use-cases/tables/caller-reach'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import {
  NEUTRAL_REACH,
  reachOfNobody,
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { begunByOperator } from '@/domain/models/app/auth/organization-start-service'
import {
  servesOrganizations,
  staffProveThemselves,
} from '@/domain/models/app/auth/organizations-service'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import { logError } from '@/infrastructure/logging/logger'
import { handedKey } from './key-started-run'
import { reachOfRun } from './run-organization-reach'
import type { TriggerData } from '../resolve-trigger-data'
import type { PersistedRun } from '@/application/ports/repositories/automations/automation-run-repository'
import type { App } from '@/domain/models/app'

/** What a stored run says of where it started. */
type StoredStart = Pick<PersistedRun, 'organizationId' | 'startedByHand' | 'triggeredByUserId'> & {
  readonly triggerData?: unknown
}

/**
 * Who started, by hand, what the stored run is for: the person its row names,
 * or for a retry, whose row names who retried it, the starter it was handed on
 * from the first run, however many tries came between. `null` when nobody did.
 */
export const firstStarterOf = (run: Omit<StoredStart, 'organizationId'>): string | null => {
  if (run.startedByHand) return run.triggeredByUserId
  const handedOn = (run.triggerData as TriggerData | null | undefined)?.firstStartedBy
  return typeof handedOn === 'string' ? handedOn : null
}

/**
 * Whether whoever started the stored run stood as staff when she did. Her role
 * says it, unless the app asks for more: the run then keeps it, and one that
 * does not was started without (or before the app asked).
 */
const startedAsStaff = (app: App, run: StoredStart): boolean =>
  !staffProveThemselves(app) ||
  (run.triggerData as TriggerData | null | undefined)?.startedAsStaff === true

/**
 * The key and the organisation that started the run are its replay's too,
 * whatever new data it is given. So is the person who started one of no
 * organisation, in an app serving several: the replay's own row may name
 * whoever retried it, and what it reaches is judged on her, and on whether she
 * started it as staff, where the run had to keep it. Nothing given says any of
 * these: they are read from the stored run alone.
 */
export const underItsStart = (app: App, run: StoredStart, given: TriggerData): TriggerData => {
  const {
    key: _k,
    inOrganization: _i,
    firstStartedBy: _f,
    startedAsStaff: _s,
    startedByOperator: _o, // said again by where it runs (`withOrganizationOfStart`)
    ...supplied
  } = given
  const stored = (run.triggerData ?? {}) as TriggerData
  const { inOrganization, startedAsStaff } = stored
  const first =
    servesOrganizations(app) && run.organizationId === undefined ? firstStarterOf(run) : null
  return {
    ...supplied,
    ...handedKey(stored),
    ...(inOrganization === undefined ? {} : { inOrganization }),
    ...(first === null ? {} : { firstStartedBy: first }),
    ...(startedAsStaff === true ? { startedAsStaff } : {}),
  }
}

/** Whether the operator began the stored run, or the run it is a retry of or was called from. */
const startedByOperator = (run: StoredStart): boolean =>
  (run.triggerData as TriggerData | null | undefined)?.startedByOperator === true

/** `read`, or `absent` once it failed: the run then reaches nothing rather than everything. */
const orNothing =
  <B>(absent: B) =>
  <A, E, R>(read: Effect.Effect<A, E, R>): Effect.Effect<A | B, never, R> =>
    read.pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() =>
          logError('[automation] the organisation of a run could not be read', cause)
        )
      ),
      // effect-swallow: failing closed, a run whose organisation cannot be read reaches nothing.
      Effect.orElseSucceed(() => absent)
    )

/** What `userId` reaches as staff, by her role in the app now: everything, or nothing. */
const reachAsStaff = (app: App, userId: string) =>
  Effect.map(getUserRole(userId, app).pipe(orNothing(undefined)), (role) =>
    role !== undefined && isAdminEquivalent(role, app) ? reachOfStaff(app) : reachOfNobody(app)
  )

/**
 * The reach the stored run started in, as it stands now (see the module
 * header), or `onceClosed` when its organisation has closed since.
 */
const reachStartedIn = Effect.fn('automations.reach-started-in')(function* (
  app: App,
  run: StoredStart,
  onceClosed: OrganizationReach
) {
  if (!servesOrganizations(app)) return NEUTRAL_REACH
  const starter = run.startedByHand ? run.triggeredByUserId : null
  const { organizationId: id } = run
  if (id === undefined) {
    if (startedByOperator(run)) return begunByOperator(reachOfNobody(app), true)
    const first = startedAsStaff(app, run) ? firstStarterOf(run) : null
    // Started by staff, who read every organisation and write in none.
    return first === null ? reachOfNobody(app) : yield* reachAsStaff(app, first)
  }
  const open = yield* (yield* OrganizationRepository).exists(id).pipe(orNothing(undefined))
  if (open === undefined) return reachOfNobody(app)
  if (!open) return onceClosed
  const inside = reachOfOrganization(app, { id })
  return starter === null ? inside : yield* reachOfColleague(app, starter).pipe(withinReach(inside))
})

/** The reach the stored run started in, for what is no run: nothing once its organisation closed. */
export const reachRunStartedIn = (app: App, run: StoredStart) =>
  reachStartedIn(app, run, reachOfNobody(app))

/** {@link reachRunStartedIn} for a run taken up again: a closed organisation is still named. */
const reachRunGoesOnIn = (app: App, run: StoredStart) =>
  reachStartedIn(app, run, reachOfOrganization(app, { id: run.organizationId ?? '' }))

/** `program`, a run, started where the stored `run` was. */
export const inReachRunStartedIn =
  (app: App, run: StoredStart) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    Effect.flatMap(reachRunGoesOnIn(app, run), (reach) => withinReach(reach)(program)).pipe(
      Effect.withSpan('automations.in-reach-run-started-in')
    )

/**
 * What `person` reaches of the stored `run`, as one of the people of its
 * organisation or, belonging to it or not, as staff: those a request of the
 * run asks (`approval-electorate.ts`). Nobody opens a run whose organisation
 * has closed.
 */
const reachOfRunBy = Effect.fn('automations.reach-of-run-by')(function* (
  app: App,
  run: StoredStart,
  person: string
) {
  const { organizationId: id } = run
  if (id === undefined) return yield* reachAsStaff(app, person)
  const asked = { ...run, startedByHand: true, triggeredByUserId: person }
  const inside = yield* reachRunStartedIn(app, asked)
  if (inside.kind !== 'none') return inside
  const open = yield* (yield* OrganizationRepository).exists(id).pipe(orNothing(false))
  return open ? yield* reachAsStaff(app, person) : inside
})

/** The stored run `runId`, read only in an app serving organisations; none reaches nothing. */
const reachOfRunId = Effect.fn('automations.reach-of-run-id')(function* (
  app: App,
  runId: string,
  person?: string
) {
  if (!servesOrganizations(app)) return NEUTRAL_REACH
  const run = yield* (yield* AutomationRunRepository).findById(runId).pipe(orNothing(undefined))
  if (run === undefined) return reachOfNobody(app)
  return person === undefined
    ? yield* reachRunGoesOnIn(app, run)
    : yield* reachOfRunBy(app, run, person)
})

/** The automation a stored run is of; one the app no longer has declares nothing. */
const automationNamed = (app: App, name: string) =>
  (app.automations ?? []).find((one) => one.name === name) ?? {}

/**
 * Where the stored run `runId` of the automation `name` writes, for whoever ends
 * it in its place (a cancel, a refusal): the records of its automation's reach,
 * never those of the person ending it.
 */
export const reachStoredRunWrote = Effect.fn('automations.reach-stored-run-wrote')(function* (
  app: App,
  runId: string,
  name: string
) {
  return reachOfRun(app, automationNamed(app, name), yield* reachOfRunId(app, runId))
})

/**
 * Where the undo of the stored run `runId` of the automation `name` works when a
 * sweep makes it: its organisation itself, whether or not the person who started
 * it is still there, since no right of hers is asked to take its writes back.
 */
export const reachStoredRunIsUndoneIn = Effect.fn('automations.reach-stored-run-is-undone-in')(
  function* (app: App, runId: string, name: string) {
    if (!servesOrganizations(app)) return reachOfNobody(app)
    const run = yield* (yield* AutomationRunRepository).findById(runId).pipe(orNothing(undefined))
    const id = run?.organizationId
    const inside = id === undefined ? reachOfNobody(app) : reachOfOrganization(app, { id })
    return reachOfRun(app, automationNamed(app, name), inside)
  }
)

/** {@link inReachRunStartedIn} for a run known by its id (a held one, released). */
export const inReachRunIdStartedIn =
  (app: App, runId: string) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    Effect.flatMap(reachOfRunId(app, runId), (reach) => withinReach(reach)(program)).pipe(
      Effect.withSpan('automations.in-reach-run-id-started-in')
    )

/**
 * `program` as `userId` reaches the run `runId` from outside a session (an
 * answer given from an email): as one of the people of its organisation, or as
 * staff, whatever run it is; anybody else reaches nothing.
 */
export const inReachOfRunFor =
  (app: App, runId: string, userId: string) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    Effect.flatMap(reachOfRunId(app, runId, userId), (reach) => withinReach(reach)(program)).pipe(
      Effect.withSpan('automations.in-reach-of-run-for')
    )
