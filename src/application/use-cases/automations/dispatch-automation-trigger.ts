/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, identity } from 'effect'
import { AutomationRepository } from '@/application/ports/repositories/automations/automation-repository'
import { firstTrigger } from '@/domain/models/app/automations/trigger-entries-service'
import { logError } from '@/infrastructure/logging/logger'
import { defaultActionHandlers } from './action-handlers'
import { handedSignals } from './run/follower-signals'
import { asEventStart } from './run/run-organization-reach'
import {
  executeAutomationRun,
  type ExecuteAutomationRunInput,
  type ExecuteAutomationRunRequirements,
  type RunAutomationResult,
} from './run-automation'
import type { TriggerData } from './resolve-trigger-data'
import type { WriteOnlyInheritance } from './run/write-only-values'
import type { App } from '@/domain/models/app'
import type { MailOrigin } from '@/domain/models/app/automations/mail-origin-service'
import type { Trigger } from '@/domain/models/app/automations/trigger'

/**
 * Resolve the `automation_definitions.id` lazily for an automation by name,
 * silencing seed errors. If the row already exists (seeded by a previous
 * trigger), return its id; if not, create it idempotently. Returns
 * `undefined` when seeding fails so trigger callers can absorb the failure
 * — a downstream automation seed error must never roll back the upstream
 * write that fired the trigger.
 *
 * The strict variant `resolveAutomationId` in `run-automation.ts` raises
 * `AutomationRegistrySeedError`; trigger entry points (record-event, form,
 * future event types) need this swallow-errors version.
 */
export const resolveAutomationIdSilent = (
  name: string,
  automation: NonNullable<App['automations']>[number]
): Effect.Effect<string | undefined, never, AutomationRepository> =>
  Effect.gen(function* () {
    const repo = yield* AutomationRepository
    const findResult = yield* Effect.result(repo.findByName(name))
    if (
      findResult._tag === 'Success' &&
      findResult.success !== undefined &&
      typeof findResult.success['id'] === 'string'
    ) {
      return findResult.success['id']
    }
    // effect-swallow: fail-soft — an automation row that cannot be created leaves the id unresolved and the caller skips the dispatch; the cause is logged on the way.
    const createResult = yield* Effect.result(
      repo
        .create({
          name,
          trigger: firstTrigger(automation),
          actions: automation.actions,
          enabled: automation.enabled ?? true,
        })
        .pipe(
          Effect.tapCause((cause) =>
            Effect.sync(() =>
              logError(
                '[automations] the automation row could not be created; the trigger is not dispatched',
                cause,
                { 'sovrium.automation.name': name }
              )
            )
          )
        )
    )
    if (createResult._tag !== 'Success') return undefined
    const created = createResult.success
    if (typeof created['id'] !== 'string') return undefined
    return created['id']
  }).pipe(Effect.withSpan('automations.resolve-automation-id-silent'))

/**
 * Dispatch a single automation through the shared engine loop given a
 * pre-built `TriggerData` envelope. Returns the {@link RunAutomationResult}
 * (engine status, errors, action outputs) when the automation could be
 * dispatched, or `undefined` when the lazy seed of
 * `system.automation_definitions` failed — trigger entry points cannot
 * fail the upstream write that produced the event, so seed/dispatch
 * errors are absorbed by `executeAutomationRun`.
 *
 * Callers that need void semantics can simply `yield*` the program and
 * ignore the result; the form-submission trigger uses the result to
 * advance the submission ledger's lifecycle status (`processing → done`
 * on success, `processing → failed` on terminal failure).
 *
 * Used by every trigger entry point that maps a domain event onto a list
 * of matching automations (record-event, form-submission, future event
 * types) to keep the per-automation seed-then-execute step identical
 * across families.
 */
export const dispatchAutomationOnce = (input: {
  readonly automation: NonNullable<App['automations']>[number]
  /** The entry of the automation's triggers the event matched: the run is recorded under its name. */
  readonly trigger: Trigger
  readonly app: App
  readonly triggerData: TriggerData
  readonly userId: string | undefined
  /** See `ExecuteAutomationRunInput.recordEventDepth`; omitted means 0. */
  readonly recordEventDepth?: number
  /** See `ExecuteAutomationRunInput.callDepth`: a run a request the app sent to itself starts; omitted means 0. */
  readonly callDepth?: number
  /**
   * A person started this run by hand (a page press by a signed-in caller):
   * the run records `userId` as its starter and its record actions write as
   * them. Omitted means an event dispatch, which records no starter.
   */
  readonly startedByHand?: boolean
  /** The press had no session: the run acts as a visitor who is not signed in. */
  readonly startedAsGuest?: boolean
  /** The press was made in an app with no sign-in: the system runs it, its presser reads the answer. */
  readonly shownToPresser?: true
  /** A page press's manual reveal (`run/manual-reveal.ts`), granted once its role was checked. */
  readonly writeOnly?: WriteOnlyInheritance
  /** Told the run's id once its `'queued'` row lands (`ExecuteAutomationRunInput.onPersisted`). */
  readonly onPersisted?: (runId: string) => void
  /** Told the run's id once it holds a slot and runs (`ExecuteAutomationRunInput.onAdmitted`). */
  readonly onAdmitted?: (runId: string) => void
  /** Told instead of `onPersisted` when no row was recorded (`ExecuteAutomationRunInput`). */
  readonly onUnrecorded?: () => void
  /** The mail mark of the run whose write emitted the event (`mail-origin-service.ts`). */
  readonly mailOrigin?: MailOrigin
  /**
   * What a press a request the app sent to itself asked for owes the asking
   * run: the asking run as its relay, what it had read when it asked (so the
   * erasure index holds this run against the same records), and whether it
   * hands that run its refs as it ends.
   */
  readonly handOver?: Pick<
    ExecuteAutomationRunInput,
    'relay' | 'fedReads' | 'handRefsTo' | 'handsRefsBack'
  >
}): Effect.Effect<RunAutomationResult | undefined, never, ExecuteAutomationRunRequirements> =>
  Effect.gen(function* () {
    const { automation, app, triggerData, userId } = input
    const automationId = yield* resolveAutomationIdSilent(automation.name, automation)
    if (automationId === undefined) return undefined

    // Set off by what happened, unless a person pressed for it.
    const start = input.startedByHand === true ? identity : asEventStart
    return yield* executeAutomationRun({
      name: automation.name,
      automation,
      trigger: input.trigger,
      automationId,
      app,
      triggerData,
      handlers: defaultActionHandlers,
      userId,
      ...(input.recordEventDepth === undefined ? {} : { recordEventDepth: input.recordEventDepth }),
      ...(input.callDepth === undefined ? {} : { callDepth: input.callDepth }),
      ...(input.startedByHand === true ? { startedByHand: true } : {}),
      ...(input.startedAsGuest === true ? { startedAsGuest: true } : {}),
      ...(input.shownToPresser === true ? { shownToPresser: true } : {}),
      ...(input.writeOnly === undefined ? {} : { writeOnly: input.writeOnly }),
      ...handedSignals(input),
      ...(input.mailOrigin === undefined ? {} : { mailOrigin: input.mailOrigin }),
      ...input.handOver,
    }).pipe(start)
  }).pipe(Effect.withSpan('automations.dispatch-automation-once'))
