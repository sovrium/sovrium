/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { OrganizationLifecycleRepository } from '@/application/ports/repositories/auth/organization-lifecycle-repository'
import { OrganizationRepository } from '@/application/ports/repositories/auth/organization-repository'
import {
  OrganizationBoundary,
  withinReach,
} from '@/application/ports/services/organization-boundary'
import { reachOfOrganization } from '@/domain/models/app/auth/organization-reach-service'
import {
  belongsToOrganizations,
  ORGANIZATION_RECORD_KEY,
  servesOrganizations,
} from '@/domain/models/app/auth/organizations-service'
import { logError } from '@/infrastructure/logging/logger'
import { recordProp, tableProp } from '../shared'
import type { ActionHandler, ActionOutcome, ActionRunContext, AutomationContext } from '../shared'
import type { App } from '@/domain/models/app'
import type { OrganizationReach } from '@/domain/models/app/auth/organization-reach-service'

/**
 * The organisation a record step works in, in an automation serving every one
 * (`organizations: all`).
 *
 * Such a run belongs to no organisation: its reads cover them all, and each
 * record says whose it is. A step naming one in `props.organization` works
 * inside it from its first read to its last write, so a record of another is
 * not found; a step that writes must name one. A name that resolves to nothing,
 * or to no organisation of the app, fails the step before it reads or writes:
 * a job never falls back to a record nobody owns. So does a write in one whose
 * erasure has begun, whether the step finds it so or its write is refused.
 *
 * Every other run already has its organisation, and a step naming one there is
 * refused. An app serving none is left untouched.
 */

/** Whether a record operator only reads: it may leave the organisation out. */
export type StepAccess = 'reads' | 'writes'

/** The end of the sentence, whichever step says it. */
export const NAMES_ONE_BEING_ERASED =
  'names an organisation that is being erased. Nothing was saved.'

const refused = (error: string): ActionOutcome => ({ status: 'failure', error, retryable: false })

/** The step's own name for the message, as its author wrote it. */
const stepNameOf = (action: Readonly<Record<string, unknown>>): string =>
  typeof action['name'] === 'string' && action['name'] !== ''
    ? `Step '${action['name']}'`
    : 'The step'

const unknownRefusal = (action: Readonly<Record<string, unknown>>): ActionOutcome =>
  refused(`${stepNameOf(action)} names an organisation the app does not have`)

/** What a step that writes in an organisation answers once its erasure has begun. */
const erasingRefusal = (action: Readonly<Record<string, unknown>>): ActionOutcome =>
  refused(`${stepNameOf(action)} ${NAMES_ONE_BEING_ERASED}`)

/** The run context whose writes start their automations in the step's organisation too. */
export const inOrganization = (
  runContext: ActionRunContext | undefined,
  reach: OrganizationReach
): ActionRunContext | undefined => {
  const events = runContext?.recordEvents
  if (runContext === undefined || events === undefined) return runContext
  const { comments, signatures } = events
  return {
    ...runContext,
    recordEvents: {
      ...events,
      ...(events.dispatchWithin === undefined ? {} : { dispatch: events.dispatchWithin(reach) }),
      ...(comments?.dispatchWithin === undefined
        ? {}
        : { comments: { ...comments, dispatch: comments.dispatchWithin(reach) } }),
      ...(signatures?.dispatchWithin === undefined
        ? {}
        : { signatures: { ...signatures, dispatch: signatures.dispatchWithin(reach) } }),
    },
  }
}

/** What the step's `organization` says once rendered: nothing written, or what it resolved to. */
const namedOrganization = (
  props: Readonly<Record<string, unknown>>
): { readonly given: boolean; readonly id: string } => {
  const value = props[ORGANIZATION_RECORD_KEY]
  return { given: value !== undefined, id: typeof value === 'string' ? value.trim() : '' }
}

/**
 * Why a step may not work in the organisation of this id, or `undefined` when
 * it may: in an open one, and in a closed one, where the app's own automations
 * still write (its last invoice). Once its erasure has begun they only read
 * there. A lookup that fails finds none, logged.
 */
const refusalIn = (
  id: string,
  action: Readonly<Record<string, unknown>>,
  access: StepAccess
): Effect.Effect<
  ActionOutcome | undefined,
  never,
  OrganizationRepository | OrganizationLifecycleRepository
> =>
  Effect.gen(function* () {
    if (yield* (yield* OrganizationRepository).exists(id)) return undefined
    const standing = yield* (yield* OrganizationLifecycleRepository).find(id)
    if (standing?.status !== 'closed') return unknownRefusal(action)
    return standing.erasing && access === 'writes' ? erasingRefusal(action) : undefined
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError('[automations] could not look up the organisation of a step', cause)
      )
    ),
    // effect-swallow: the step then fails, naming the organisation it could not find; the cause is logged above.
    Effect.orElseSucceed(() => unknownRefusal(action))
  )

/**
 * Whether the organisation the program works in is being erased, or was
 * meanwhile. Asked once a write of a step has failed there: each road words a
 * refused write in its own way, and the step says it in one.
 */
export const worksInOneBeingErased: Effect.Effect<
  boolean,
  never,
  OrganizationBoundary | OrganizationLifecycleRepository
> = Effect.gen(function* () {
  const reach = yield* OrganizationBoundary
  if (reach.kind !== 'one') return false
  const standing = yield* (yield* OrganizationLifecycleRepository).find(reach.organizationId)
  return standing?.erasing === true || standing?.status === 'erased'
}).pipe(
  Effect.tapCause((cause) =>
    Effect.sync(() => logError('[automations] could not look up the organisation of a step', cause))
  ),
  // effect-swallow: the step then keeps the failure its write came back with; the cause is logged above.
  Effect.orElseSucceed(() => false),
  Effect.withSpan('automations.works-in-one-being-erased')
)

/**
 * `outcome`, a write of the step in the organisation it runs in: when it failed
 * there because the erasure had begun meanwhile, it answers what a step naming
 * that organisation is refused with, and is not tried again.
 */
export const refusedOnceErasing = Effect.fn('automations.refused-once-erasing')(function* <E, R>(
  action: Readonly<Record<string, unknown>>,
  outcome: Effect.Effect<ActionOutcome, E, R>
) {
  const written = yield* outcome
  if (written.status !== 'failure' || !(yield* worksInOneBeingErased)) return written
  const { reads } = written
  return { ...erasingRefusal(action), ...(reads === undefined ? {} : { reads }) }
})

const isOfOrganizations = (app: App, tableName: string | undefined): boolean =>
  tableName !== undefined && belongsToOrganizations(app, tableName)

/** Whether a step naming no organisation reads the records of them all. */
const readsAcross = (access: StepAccess, reach: OrganizationReach, ofCustomers: boolean) =>
  access === 'reads' && ofCustomers && reach.kind !== 'one'

/** `read`, which names no organisation, the run noting whose records it answered with. */
const notingWhose = <E, R>(
  { readOrganizations }: AutomationContext,
  read: Effect.Effect<ActionOutcome, E, R>
): Effect.Effect<ActionOutcome, E, R> =>
  Effect.tap(read, ({ status, output }) =>
    Effect.sync(() => (status === 'success' ? readOrganizations?.noteThoseOf(output) : undefined))
  )

/** What a record operator is wrapped with, and the organisation its step names. */
interface NamedStep {
  readonly access: StepAccess
  readonly handler: ActionHandler
  readonly id: string
}

/** The step, run in the organisation it names, or why it may not work there. */
const workingInNamed = (
  { access, handler, id }: NamedStep,
  ...[action, app, automation, runContext]: Readonly<Parameters<ActionHandler>>
) =>
  Effect.gen(function* () {
    if (id === '') {
      return refused(
        `${stepNameOf(action)} names no organisation: it writes for every one, so \`organization\` must say whose record it is`
      )
    }
    const refusal = yield* refusalIn(id, action, access)
    if (refusal !== undefined) return refusal
    const inside = reachOfOrganization(app, { id })
    yield* Effect.sync(() => automation.readOrganizations?.note(id))
    const worked = handler(action, app, automation, inOrganization(runContext, inside))
    return yield* (access === 'writes' ? refusedOnceErasing(action, worked) : worked).pipe(
      withinReach(inside)
    )
  })

/**
 * `handler`, run inside the organisation its step names. The one wrapper of
 * every record operator, a code step's calls included.
 */
export const inStepOrganization =
  (access: StepAccess, handler: ActionHandler): ActionHandler =>
  (...step) => {
    const [action, app, automation] = step
    if (!servesOrganizations(app)) return handler(...step)
    return Effect.gen(function* () {
      const props = recordProp(action, 'props') ?? {}
      const { given, id } = namedOrganization(props)
      const reach = yield* OrganizationBoundary
      const ofCustomers = isOfOrganizations(app, tableProp(props))
      const across = readsAcross(access, reach, ofCustomers)
      if (!given && (across || reach.kind !== 'job' || !ofCustomers)) {
        const work = handler(...step)
        return yield* across ? notingWhose(automation, work) : work
      }
      if (reach.kind !== 'job' || !ofCustomers) {
        return refused(
          `${stepNameOf(action)} names an organisation, which only a step on a customer table of an automation declaring \`organizations: all\` may do`
        )
      }
      return yield* workingInNamed({ access, handler, id }, ...step)
    }).pipe(Effect.withSpan('automations.in-step-organization', { attributes: { access } }))
  }
