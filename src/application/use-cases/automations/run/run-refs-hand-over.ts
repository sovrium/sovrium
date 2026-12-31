/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The records an ending run read, for the erasure index, and their hand-over
 * to the caller that waited for the run when the run keeps no refs of its own.
 */

import { Effect } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import {
  everyOrganizationSince,
  ORGANIZATION_REF,
  SINCE_UNKNOWN,
} from '@/domain/models/app/automations/run-named-people-service'
import {
  runRecordRefs,
  withFedReads,
  type RunReads,
} from '@/domain/models/app/automations/run-record-refs-service'
import { triggerEntryName } from '@/domain/models/app/automations/trigger-list-validation'
import { logError } from '@/infrastructure/logging/logger'
import { toApiStepStatus } from './run-status'
import type { RunLedgers } from './run-ledger-persistence'
import type { FinaliseRunInput } from './run-persistence'
import type { ExecutedStep, StepContext } from './types'
import type { App } from '@/domain/models/app'
import type { StepRead } from '@/domain/models/app/automations/step-read-service'

/** `reads`, with the customer organisations the run read beside the records. */
const withOrganizationsRead = (
  ledgers: Partial<Pick<RunLedgers, 'readOrganizations'>> | undefined,
  reads: RunReads
): RunReads => {
  const organizations = ledgers?.readOrganizations?.refs() ?? []
  return organizations.length === 0 ? reads : { ...reads, refs: [...reads.refs, ...organizations] }
}

/**
 * The records the run read, for the erasure index — with what the run that fed
 * it had read when it handed the value over — or none when the caller did not
 * say which automation it ran.
 */
export const readsOfRun = (
  input: Pick<FinaliseRunInput, 'triggerData' | 'steps'> & {
    readonly source?: Omit<NonNullable<FinaliseRunInput['source']>, 'ledgers'> & {
      readonly ledgers?: Partial<Pick<RunLedgers, 'readOrganizations'>>
    }
  }
): RunReads | undefined =>
  input.source === undefined
    ? undefined
    : withFedReads(
        withOrganizationsRead(
          input.source.ledgers,
          runRecordRefs({
            app: input.source.app,
            automationName: input.source.name,
            ...(input.source.trigger === undefined
              ? {}
              : { triggerName: triggerEntryName(input.source.trigger) }),
            triggerData: input.triggerData,
            steps: input.steps.map((step) => ({
              name: step.name,
              status: toApiStepStatus(step.status),
              output: step.output,
              reads: step.reads,
            })),
          })
        ),
        input.source.fedReads
      )

/**
 * What a running run has read so far — its trigger, the steps it ran, what the
 * step running now recorded reading, and what fed it — handed with a value to
 * the run it starts (a call, a request to the app's own webhook), so that run
 * is indexed against the same records whatever history either keeps.
 */
export const readsSoFar = (
  ctx: Pick<StepContext, 'app' | 'automation' | 'triggerData'>,
  steps: readonly ExecutedStep[],
  current: readonly StepRead[]
): RunReads =>
  readsOfRun({
    source: {
      app: ctx.app,
      name: ctx.automation.name,
      ...(ctx.automation.trigger === undefined ? {} : { trigger: ctx.automation.trigger }),
      ...(ctx.automation.fedReads === undefined ? {} : { fedReads: ctx.automation.fedReads }),
      ledgers: ctx.automation,
    },
    triggerData: ctx.triggerData,
    // The step running now, by what it recorded: never by its declaration.
    steps: [...steps, { name: '', type: '', status: 'success', reads: current }],
  }) ?? { refs: [], calledRuns: [] }

/**
 * What a run hands the run it feeds, resolved to record references while the
 * runs it names still hold them: the reads in memory, with every record the
 * feeding run's own row already indexed (its segments before a pause, the
 * refs a called run that keeps none handed it) and every record its called
 * runs indexed. A called run keeping `minimal` or `none` history drops its own
 * once it succeeds, so its id alone may index nothing by the time the fed run
 * ends. A failed read is logged and the reads in memory are handed on as they are,
 * with word, in an app serving organisations, that the run may hold any one's data.
 */
export const heldReadsOf = (
  app: App,
  runId: string | undefined,
  reads: RunReads
): Effect.Effect<RunReads, never, AutomationRunRepository> => {
  const runIds = [...(runId === undefined ? [] : [runId]), ...reads.calledRuns]
  if (runIds.length === 0) return Effect.succeed(reads)
  return Effect.flatMap(Effect.service(AutomationRunRepository), (repo) =>
    repo.readRunRefs(runIds)
  ).pipe(
    Effect.map((indexed) => withFedReads(reads, { refs: indexed, calledRuns: [] })),
    Effect.tapCause((cause) =>
      Effect.sync(() => {
        logError('[automation] the refs a run hands on could not be read', cause)
      })
    ),
    // effect-swallow: the hand-over still carries the reads in memory and the run ids, which index what those runs keep.
    Effect.orElseSucceed(() =>
      servesOrganizations(app)
        ? {
            ...reads,
            refs: [
              ...reads.refs,
              { table: ORGANIZATION_REF, record: everyOrganizationSince(SINCE_UNKNOWN) },
            ],
          }
        : reads
    ),
    Effect.withSpan('automations.held-reads-of')
  )
}

/**
 * What a run that goes on from the stored run `runId` starts from, in an app
 * serving organisations: the values it goes on with are those that run read, so
 * it is indexed against the same. `fed` is what the run asking for it had read.
 */
export const readsGoneOnWith = (
  app: App,
  runId: string,
  fed?: RunReads
): Effect.Effect<{ readonly fedReads?: RunReads }, never, AutomationRunRepository> =>
  (servesOrganizations(app)
    ? Effect.map(heldReadsOf(app, runId, fed ?? { refs: [], calledRuns: [] }), (fedReads) => ({
        fedReads,
      }))
    : Effect.succeed({})
  ).pipe(Effect.withSpan('automations.reads-gone-on-with'))

/** The run row's refs overlay: the records it read, and the runs its calls started. */
export const refsOverlay = (reads: RunReads | undefined) =>
  reads === undefined ? {} : { refs: reads.refs, refsFromRuns: reads.calledRuns }

/**
 * An app serving organisations asks, as a run's end is written, whether one it
 * read is being erased or is gone: the run then keeps nothing it read. Nothing
 * is asked, and no statement changes, in any other app.
 */
export const forgetsErasedOverlay = (input: {
  readonly source?: Pick<NonNullable<FinaliseRunInput['source']>, 'app'>
}) =>
  input.source !== undefined && servesOrganizations(input.source.app)
    ? { forgetsErased: true as const }
    : {}

/** What a run read, as its row would index it: handed on when the row is dropped unfinalised. */
export const refsToIndexOf = (input: FinaliseRunInput) => refsOverlay(readsOfRun(input))

/**
 * Index what an ended run read against the caller that waited for it, when it
 * keeps no refs of its own. Logged and swallowed: the run is finalised either way.
 * Answers `false` when a caller was owed the refs and the hand-over failed: the
 * run then keeps them itself, so an erasure still finds what its caller holds.
 */
export const handRefsToCaller = (
  input: FinaliseRunInput,
  reads: RunReads | undefined
): Effect.Effect<boolean, never, AutomationRunRepository> =>
  Effect.gen(function* () {
    const caller = input.source?.handRefsTo
    if (caller === undefined || reads === undefined) return true
    const handed = yield* Effect.result(
      (yield* AutomationRunRepository).handRunRefs(caller, refsOverlay(reads))
    )
    if (handed._tag === 'Failure') {
      logError('[automation] failed to hand a called run its refs to its caller', handed.failure)
      return false
    }
    return true
  }).pipe(Effect.withSpan('automations.hand-refs-to-caller'))
