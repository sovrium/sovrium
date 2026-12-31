/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** The run loop's first `system.automation_runs` writes: the queued row, then its admission. */

import { Effect } from 'effect'
import { AutomationRepository } from '@/application/ports/repositories/automations/automation-repository'
import {
  AutomationRunRepository,
  type AutomationRunDatabaseError,
} from '@/application/ports/repositories/automations/automation-run-repository'
import { MessageRun } from '@/application/ports/services/message-run'
import { currentWriteMark } from '@/application/ports/services/write-context'
import { findConstraintViolation, findViolatedIndexName } from '@/domain/errors/driver-failure'
import { resolveActorUserId } from '@/domain/models/app/auth/guest-session'
import { isConfidentialRun } from '@/domain/models/app/automations/confidential-run-service'
import {
  mailOriginColumns,
  mailOriginOf,
  type MailOrigin,
} from '@/domain/models/app/automations/mail-origin-service'
import { withoutUnkeptMarks } from '@/domain/models/app/automations/replaced-values-service'
import { boundStoredTriggerBody } from '@/domain/models/app/automations/stored-trigger-body-service'
import { triggerDataUnderWay } from '@/domain/models/app/automations/trigger/trigger-history-service'
import { firstTrigger } from '@/domain/models/app/automations/trigger-entries-service'
import { triggerEntryName } from '@/domain/models/app/automations/trigger-list-validation'
import { logError } from '@/infrastructure/logging/logger'
import { devTimelineCreatedAt, onDevTimeline } from '@/infrastructure/process/server-boot-instant'
import { withheldOf } from './handed-values'
import { organizationOfRun } from './run-organization-reach'
import { wordAtStart } from './run-word'
import type { TriggerData } from '../resolve-trigger-data'
import type { WriteOnlyInheritance } from './write-only-values'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'
import type { RunRelay } from '@/domain/models/app/automations/run-relay-service'
import type { Trigger } from '@/domain/models/app/automations/trigger'

type Automation = NonNullable<App['automations']>[number]

/**
 * Build the actor overlay for a run insert: `{ triggeredByUserId }` when a real
 * person drove the trigger, `{}` otherwise so the column defaults to SQL NULL.
 *
 * The spread-or-nothing shape (rather than an explicit `null`) is what keeps
 * "the system caused this" and "a user caused this but we lost the id"
 * indistinguishable-by-construction: there is no third value to write.
 */
export const runActorOverlay = (
  userId: string | undefined,
  startedByHand?: boolean,
  startedAsGuest?: boolean
): {
  readonly triggeredByUserId?: string
  readonly startedByHand?: true
  readonly startedAsGuest?: true
} => {
  const actorId = resolveActorUserId(userId)
  // The marker survives a missing actor: a hand-started run that lost its
  // caller keeps refusing its writes, through every later approval. A
  // visitor's run records nobody, and says it was a visitor's.
  const guest = startedAsGuest === true ? { startedAsGuest: true as const } : {}
  const hand = startedByHand === true ? { startedByHand: true as const, ...guest } : {}
  return actorId === undefined ? hand : { triggeredByUserId: actorId, ...hand }
}

/** What a run's first row records. */
export interface QueuedRunInput {
  readonly automationId: string
  /** The trigger entry that started the run, recorded by name. */
  readonly trigger: Trigger
  readonly triggerData: TriggerData
  readonly userId: string | undefined
  readonly startedByHand?: boolean
  readonly startedAsGuest?: boolean
  /** The run that handed this one its trigger data, recorded by id. */
  readonly relay?: RunRelay | undefined
  /**
   * Its automation, by name: its inherited mark (a confidential run is marked so on
   * its row), and its definition, found or created again if its row went missing.
   */
  readonly name?: string
  readonly automation?: Automation
  /** The configuration it starts under: its row says whether it follows its passwords (`run-word.ts`). */
  readonly app?: App
  readonly confidential?: boolean
  /** The mail mark it was handed; an email trigger's own run marks itself (`mail-origin-service.ts`). */
  readonly mailOrigin?: MailOrigin
  /** What an in-process start handed the run: listed on its row while it may go on (`handed-values.ts`). */
  readonly writeOnly?: Pick<WriteOnlyInheritance, 'handed' | 'called' | 'before'> | undefined
  /** It already holds a slot, taken at this instant: its row lands `'running'`. */
  readonly admittedAt?: Date
}

/** Insert the run's first row under `automationId`. */
const insertFirstRow = (input: QueuedRunInput, automationId: string) =>
  Effect.gen(function* () {
    const repo = yield* AutomationRunRepository
    // The mutation id of the request that started it: kept while the run may go on.
    const writeMark = yield* currentWriteMark
    return yield* repo.create({
      automationId,
      ...(yield* organizationOfRun),
      ...(input.admittedAt === undefined
        ? { status: 'queued' }
        : { status: 'running', startedAt: onDevTimeline(input.admittedAt) }),
      ...(writeMark === undefined ? {} : { writeMark }),
      triggerName: triggerEntryName(input.trigger),
      // A minimal or none run keeps no body while under way: it runs on the one in memory.
      triggerData: boundStoredTriggerBody(
        withoutUnkeptMarks(triggerDataUnderWay(input.trigger, input.triggerData))
      ) as unknown,
      // Kept whole while the run may go on: what a reader is not shown is listed, masked at read.
      ...withheldOf(
        input.triggerData,
        input.writeOnly,
        [],
        input.app === undefined || input.name === undefined
          ? {}
          : wordAtStart(input.app, input.name, input.writeOnly)
      ),
      ...runActorOverlay(input.userId, input.startedByHand, input.startedAsGuest),
      ...(input.relay === undefined ? {} : { relay: input.relay }),
      ...(isConfidentialRun(input) ? { confidential: true } : {}),
      ...mailOriginColumns(mailOriginOf(input), () => crypto.randomUUID()),
      messageRunId: yield* MessageRun,
      // A pinned development host stamps the run on its timeline.
      ...devTimelineCreatedAt(),
    })
  })

/**
 * The definition id of `automation`, found or created again once the one kept
 * for its name was refused: what is kept of `name` is forgotten first.
 */
const definitionIdAfresh = (name: string, automation: Automation) =>
  Effect.gen(function* () {
    const definitions = yield* AutomationRepository
    yield* definitions.forgetName(name)
    const found = yield* definitions.findByName(name)
    if (typeof found?.['id'] === 'string') return found['id']
    const created = yield* definitions.create({
      name,
      trigger: firstTrigger(automation),
      actions: automation.actions,
      enabled: automation.enabled ?? true,
    })
    return String(created['id'])
  })

/**
 * Whether a run insert was refused on a foreign key that may be its
 * definition's: PostgreSQL names the key (its `constraint`), SQLite never does.
 */
const refusedOnTheDefinitionKey = (failure: Readonly<AutomationRunDatabaseError>): boolean => {
  if (findConstraintViolation(failure.cause) !== 'foreign-key') return false
  const named = findViolatedIndexName(failure.cause)
  return named === undefined || named.includes('automation_definitions')
}

/**
 * Insert the run's first row. One refused on a foreign key may name a
 * definition that is no longer there (a restore, a row deleted by hand under a
 * running server): the definition is found or created again, once, and the row
 * inserted under it. When the definition found is the one already named, the
 * key refused was another (a SQLite refusal does not say which: the account of
 * whoever started the run, erased meanwhile): the refusal stands, and nothing is
 * inserted twice.
 */
const insertWithDefinition = (input: QueuedRunInput) =>
  insertFirstRow(input, input.automationId).pipe(
    Effect.catchIf(refusedOnTheDefinitionKey, (refused) =>
      input.name === undefined || input.automation === undefined
        ? Effect.fail(refused)
        : definitionIdAfresh(input.name, input.automation).pipe(
            Effect.flatMap((automationId) =>
              automationId === input.automationId
                ? Effect.fail(refused)
                : insertFirstRow(input, automationId)
            )
          )
    )
  )

/**
 * Persist an early `'queued'` row for a run before the scheduler admits
 * it to the in-flight pool. Returns the DB-generated UUID so the trigger
 * dispatcher can surface it in the immediate response (the cancel endpoint
 * finds it via {@link AutomationRunRepository.findById}).
 *
 * The row is inserted with no `startedAt`: `createdAt` records when it was
 * queued, and {@link markRunRunning} writes `startedAt` when the scheduler
 * admits it, so `durationMs` measures active execution and never the wait for
 * a concurrency slot. A run that took a free slot at once (`admittedAt`) is
 * inserted `'running'` with that instant instead: one write, not two. Step rows
 * are persisted only at finalisation, so the loop output is captured atomically.
 *
 * Returns `undefined` if the insert failed; callers fall back to a synthetic id.
 *
 * `userId` is the raw session id of whoever drove the trigger, narrowed through
 * {@link runActorOverlay} so the guest and system sentinels land as SQL NULL.
 * `startedByHand` is recorded beside it, so a paused run resumes as its starter,
 * and the confidential mark, so the run keeps no value once it ends.
 */
export const persistQueuedRun = (
  input: QueuedRunInput
): Effect.Effect<
  string | undefined,
  never,
  AutomationRunRepository | AutomationRepository | OrganizationBoundary
> =>
  insertQueuedRun(input).pipe(
    Effect.map((row) => ('id' in row ? row.id : undefined)),
    Effect.withSpan('automations.persist-queued-run')
  )

/** A run's first row: its id once inserted, or what the database refused it with. */
export type QueuedRunRow = { readonly id: string } | { readonly refused: unknown }

/**
 * {@link persistQueuedRun}, keeping the refusal: a run whose row could not be
 * written and whose caller follows it never starts, and its operators are told
 * why (`unrecorded-start-alert.ts`).
 */
export const insertQueuedRun = (
  input: QueuedRunInput
): Effect.Effect<
  QueuedRunRow,
  never,
  AutomationRunRepository | AutomationRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const result = yield* Effect.result(insertWithDefinition(input))
    if (result._tag === 'Failure') {
      logError('[automation] failed to persist queued run row', result.failure)
      return { refused: result.failure }
    }
    return { id: result.success.id }
  }).pipe(Effect.withSpan('automations.insert-queued-run'))

/**
 * Promote a persisted `'queued'` row to `'running'` and stamp `startedAt` with the admission
 * instant. Best-effort: a missing row (e.g. cancellation while in queue) is a no-op; errors are
 * logged and swallowed — a run must not fail because its status write did. Answers whether
 * the row moved.
 */
export const markRunRunning = (
  runId: string,
  admittedAt: Readonly<Date>
): Effect.Effect<boolean, never, AutomationRunRepository> =>
  Effect.gen(function* () {
    const repo = yield* AutomationRunRepository
    const result = yield* Effect.result(
      repo.updateStatus({ id: runId, status: 'running', startedAt: onDevTimeline(admittedAt) })
    )
    if (result._tag === 'Failure') {
      logError('[automation] failed to mark run as running', result.failure)
      return false
    }
    return result.success !== undefined
  }).pipe(Effect.withSpan('automations.mark-run-running'))
