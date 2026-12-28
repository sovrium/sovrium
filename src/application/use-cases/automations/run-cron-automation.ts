/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { CronTickClaimRepository } from '@/application/ports/repositories/automations/cron-tick-claim-repository'
import { administratorAdmits } from '@/domain/models/app/auth/passkeys-service'
import { isAutomationOperationallyEnabled } from '@/domain/models/app/automations/automation-operational-state'
import {
  hasTriggerOfType,
  triggersOfType,
} from '@/domain/models/app/automations/trigger-entries-service'
import { triggerEntryName } from '@/domain/models/app/automations/trigger-list-validation'
import { logError } from '@/infrastructure/logging/logger'
import { defaultActionHandlers, type ActionHandler, type ActionKey } from './action-handlers'
import { loadPausedAutomationNames } from './paused-automation-names'
import { startedWithKey } from './run/key-started-run'
import { asOperatorsStart } from './run/run-organization-reach'
import {
  executeAutomationRun,
  resolveAutomationId,
  type ExecuteAutomationRunRequirements,
  type RunAutomationError,
  type RunAutomationResult,
} from './run-automation'
import type { TriggerData } from './resolve-trigger-data'
import type { SelfCallInheritance } from './run/step-context'
import type { AutomationPauseRepository } from '@/application/ports/repositories/automations/automation-pause-repository'
import type { AutomationRepository } from '@/application/ports/repositories/automations/automation-repository'
import type { App } from '@/domain/models/app'
import type { Trigger } from '@/domain/models/app/automations/trigger'

/**
 * Locate a cron-triggered automation by name and reject states that should
 * not produce a run (missing, operationally OFF, or non-cron trigger). Mirrors
 * the webhook/manual variants so cron-bound entries get the same defensive
 * filtering before execution.
 *
 * THIS IS THE CRON PAUSE GATE. Cron REGISTRATION is deliberately not gated (see
 * `infrastructure/scheduling/register-cron-automations.ts`), so a paused cron
 * automation still wakes the scheduler on schedule and is dropped here. That
 * costs a wasted tick and buys a resume that needs no re-arming.
 */
const resolveCronAutomation = (
  app: App,
  name: string,
  pausedNames: ReadonlySet<string>,
  triggerName: string | undefined
): Effect.Effect<
  { readonly automation: NonNullable<App['automations']>[number]; readonly trigger: Trigger },
  RunAutomationError
> => {
  const automation = app.automations?.find((a) => a.name === name)
  if (!automation) return Effect.fail({ _tag: 'AutomationNotFound' as const, name })
  if (!isAutomationOperationallyEnabled(automation, pausedNames)) {
    return Effect.fail({ _tag: 'AutomationNotFound' as const, name })
  }
  // The cron entry that fired — the first one when the caller names none.
  const crons = triggersOfType(automation, 'cron')
  const trigger =
    triggerName === undefined
      ? crons[0]
      : crons.find((entry) => triggerEntryName(entry) === triggerName)
  if (trigger === undefined) {
    // Re-use the webhook-shaped error tag — the cron runner is internal,
    // not exposed to HTTP, and the run-history persistence path doesn't
    // distinguish per-trigger error kinds.
    return Effect.fail({ _tag: 'AutomationNotWebhookTriggered' as const, name })
  }
  return Effect.succeed({ automation, trigger })
}

/**
 * Options bag for {@link runCronAutomation}. Mirrors the webhook entry
 * point's shape (no `userRole` since cron-fired runs are system-triggered).
 */
export interface RunCronAutomationOptions {
  readonly name: string
  readonly app: App
  /**
   * Trigger data exposed to actions through `{{trigger.X}}`. Cron runs have
   * no upstream payload so this defaults to a synthetic envelope describing
   * the schedule (`type`, `firedAt`).
   */
  readonly triggerData?: TriggerData
  readonly handlers?: ReadonlyMap<ActionKey, ActionHandler>
  /** The name of the cron entry that fired; omitted, the automation's first cron entry. */
  readonly triggerName?: string
  /**
   * The automation's definition id, as the scheduler resolved it once for the
   * job it armed; omitted, it is resolved on this fire.
   */
  readonly automationId?: Effect.Effect<string, RunAutomationError, AutomationRepository>
  /** Told the run's id once its `'queued'` row lands (`ExecuteAutomationRunInput.onPersisted`). */
  readonly onPersisted?: (runId: string) => void
  /** Told the run's id once it holds a slot and runs (`ExecuteAutomationRunInput.onAdmitted`). */
  readonly onAdmitted?: (runId: string) => void
  /** Told instead of `onPersisted` when no row was recorded (`ExecuteAutomationRunInput`). */
  readonly onUnrecorded?: () => void
  /**
   * A run on demand a request the app sent to itself asked for: the asking
   * run's depths, the asking run as its relay, and its chain's write-only
   * ledger, as a manual start asked for that way inherits them.
   */
  readonly selfCall?: SelfCallInheritance
}

/**
 * Execute a cron-triggered automation by name.
 *
 * Distinct from the webhook entry point because cron-fired runs:
 *  1. Bypass HTTP — the live `CronScheduler` adapter calls this directly
 *     when a timer fires.
 *  2. Are system-triggered (no `userId`).
 *  3. Synthesise an empty trigger envelope (the schedule produced no
 *     external payload).
 *
 * Same persistence + run-history contract as the other entry points — both
 * funnel through `executeAutomationRun`.
 */
export const runCronAutomation = ({
  name,
  app,
  triggerData = { type: 'cron', firedAt: new Date().toISOString() },
  handlers = defaultActionHandlers,
  triggerName,
  automationId: knownAutomationId,
  onPersisted,
  onAdmitted,
  onUnrecorded,
  selfCall,
}: RunCronAutomationOptions): Effect.Effect<
  RunAutomationResult,
  RunAutomationError,
  ExecuteAutomationRunRequirements | AutomationPauseRepository
> =>
  Effect.gen(function* () {
    // Entry point: read the pauses on every tick, so a resume takes effect on
    // the very next scheduled fire without re-registering the job.
    const pausedNames = yield* loadPausedAutomationNames
    const { automation, trigger } = yield* resolveCronAutomation(
      app,
      name,
      pausedNames,
      triggerName
    )
    const automationId = yield* knownAutomationId ?? resolveAutomationId(name, automation)
    return yield* executeAutomationRun({
      name,
      automation,
      trigger,
      automationId,
      app,
      handlers,
      userId: undefined,
      // A schedule starts with no key; a run on demand may be asked for with one.
      ...(yield* startedWithKey(triggerData)),
      ...(onPersisted === undefined ? {} : { onPersisted }),
      ...(onAdmitted === undefined ? {} : { onAdmitted }),
      ...(onUnrecorded === undefined ? {} : { onUnrecorded }),
      ...selfCall,
    })
  }).pipe(Effect.withSpan('automations.run-cron-automation'))

/**
 * What became of one scheduled tick on this server: it `ran`, another server
 * had `taken` it, or it was `skipped` because the claim could not be recorded
 * (the scheduler counts that one).
 */
export type ScheduledTickOutcome =
  | { readonly _tag: 'ran'; readonly result: RunAutomationResult }
  | { readonly _tag: 'taken' }
  | { readonly _tag: 'skipped' }

/**
 * Claim a scheduled tick of a cron entry, then run it. Every server on one
 * PostgreSQL database wakes on the same tick: only the one whose claim lands
 * first runs it, and the others let it pass (`CronTickClaimRepository`). A
 * claim that cannot be written is logged and the tick is skipped, never run
 * late: a run here could be a second run of it elsewhere.
 */
export const runScheduledCronTick = (
  options: RunCronAutomationOptions & { readonly tick: Readonly<Date> }
): Effect.Effect<
  ScheduledTickOutcome,
  RunAutomationError,
  ExecuteAutomationRunRequirements | AutomationPauseRepository | CronTickClaimRepository
> =>
  Effect.gen(function* () {
    const claims = yield* CronTickClaimRepository
    const tick = {
      automationName: options.name,
      entry: options.triggerName ?? 'cron',
      tickAt: new Date(options.tick.getTime()),
    }
    // effect-swallow: an unclaimed tick is skipped rather than risk a second run of it; the cause is logged.
    const claimed = yield* claims.claim(tick).pipe(
      Effect.map((granted): 'granted' | 'taken' => (granted ? 'granted' : 'taken')),
      Effect.tapCause((cause) =>
        Effect.sync(() =>
          logError('[cron-scheduler] the tick could not be claimed; it passes', cause, {
            name: options.name,
            tick: tick.tickAt.toISOString(),
          })
        )
      ),
      Effect.orElseSucceed((): 'skipped' => 'skipped')
    )
    if (claimed !== 'granted') return { _tag: claimed } satisfies ScheduledTickOutcome
    const result = yield* asOperatorsStart(runCronAutomation(options))
    return { _tag: 'ran', result } satisfies ScheduledTickOutcome
  }).pipe(Effect.withSpan('automations.run-scheduled-cron-tick'))

/**
 * Options bag for {@link runCronAutomationOnDemand}. Adds `userRole` for the
 * operator gate — the manual "run now" path is authorized-operator-only.
 */
export interface RunCronAutomationOnDemandOptions {
  readonly name: string
  readonly app: App
  /**
   * Caller's role resolved from auth.users. `undefined` for anonymous callers,
   * which are rejected — the on-demand cron run touches a system-triggered
   * workflow, so it is gated to authorized operators (default `'admin'`,
   * matching the manual trigger gate).
   */
  readonly userRole: string | undefined
  /** How the caller's session was opened, for an app that requires a passkey of its administrators. */
  readonly signInMethod?: string | null | undefined
  readonly triggerData?: TriggerData
  readonly handlers?: ReadonlyMap<ActionKey, ActionHandler>
  readonly userId?: string
  /** Told the run's id once its row lands, so a request can answer with it. */
  readonly onPersisted?: (runId: string) => void
  /** Told once the run holds a slot and runs. */
  readonly onAdmitted?: (runId: string) => void
  /** Told instead of `onPersisted` when no row was recorded (`ExecuteAutomationRunInput`). */
  readonly onUnrecorded?: () => void
  /** A run on demand a request the app sent to itself asked for (`selfCallOf`). */
  readonly selfCall?: SelfCallInheritance
}

/** The run's progress callbacks and, from inside the app, its relay: handed on as given. */
const handedOn = ({
  onPersisted,
  onAdmitted,
  onUnrecorded,
  selfCall,
}: Pick<
  RunCronAutomationOnDemandOptions,
  'onPersisted' | 'onAdmitted' | 'onUnrecorded' | 'selfCall'
>) => ({
  ...(onPersisted === undefined ? {} : { onPersisted }),
  ...(onAdmitted === undefined ? {} : { onAdmitted }),
  ...(onUnrecorded === undefined ? {} : { onUnrecorded }),
  ...(selfCall === undefined ? {} : { selfCall }),
})

/**
 * Invoke a CRON-triggered automation ON DEMAND ("run now") for an authorized
 * operator, executing its action chain once immediately WITHOUT touching the
 * background schedule (no reschedule). Mirrors the manual-trigger auth gate so
 * the HTTP surface for "run now" shares one authorization convention:
 *
 *  1. Trigger type must be `'cron'` — non-cron automations are rejected with
 *     `AutomationNotManualTriggered` (the manual route already serves manual
 *     triggers; this entry point only handles the cron case).
 *  2. The caller must satisfy the operator gate. Cron triggers have no
 *     `requiredRole` field, so only an administrator starts one, on a session
 *     a passkey opened where the app requires it. Anonymous / under-privileged callers are
 *     rejected with `AutomationManualRoleRequired`, which the route maps to a
 *     404 (anti-enumeration), keeping the gate identical to the manual path.
 *
 * Execution reuses {@link runCronAutomation} verbatim — the on-demand run is
 * indistinguishable from a scheduled fire at the engine level (same
 * persistence + run-history contract). The synthetic trigger envelope marks
 * the run as on-demand (`invokedOnDemand: true`) so callers can tell it apart
 * from background scheduled runs.
 *
 * Spec: an automation trigger schedule spec (authorized run) / -015 (anonymous
 * caller rejected).
 */
export const runCronAutomationOnDemand = ({
  name,
  app,
  userRole,
  signInMethod,
  triggerData,
  handlers = defaultActionHandlers,
  onPersisted,
  onAdmitted,
  onUnrecorded,
  selfCall,
}: RunCronAutomationOnDemandOptions): Effect.Effect<
  RunAutomationResult,
  RunAutomationError,
  ExecuteAutomationRunRequirements | AutomationPauseRepository
> =>
  Effect.gen(function* () {
    // Re-resolve to reject non-cron triggers up front with the manual error
    // tag (→ 404 at the route) before any side effect runs.
    //
    // The off-state check here is NOT redundant with the one in
    // `runCronAutomation` below: this path must refuse BEFORE the role gate, so
    // that a paused automation and a non-existent one are indistinguishable to
    // a caller who would fail the role check anyway (S1).
    const pausedNames = yield* loadPausedAutomationNames
    const automation = app.automations?.find((a) => a.name === name)
    if (!automation || !isAutomationOperationallyEnabled(automation, pausedNames)) {
      return yield* Effect.fail({ _tag: 'AutomationNotFound' as const, name })
    }
    if (!hasTriggerOfType(automation, 'cron')) {
      return yield* Effect.fail({ _tag: 'AutomationNotManualTriggered' as const, name })
    }

    // Operator gate — cron triggers carry no `requiredRole`, so the implicit
    // requirement is 'admin': whoever administers the app, the built-in `admin`
    // and the app's top role, with a passkey where the app requires one.
    const requiredRole = 'admin'
    if (!administratorAdmits({ role: userRole, signInMethod }, app)) {
      return yield* Effect.fail({
        _tag: 'AutomationManualRoleRequired' as const,
        name,
        required: requiredRole,
      } satisfies RunAutomationError)
    }

    return yield* runCronAutomation({
      name,
      app,
      triggerData: triggerData ?? {
        type: 'cron',
        firedAt: new Date().toISOString(),
        invokedOnDemand: true,
      },
      handlers,
      ...handedOn({ onPersisted, onAdmitted, onUnrecorded, selfCall }),
    })
  }).pipe(Effect.withSpan('automations.run-cron-automation-on-demand'))
