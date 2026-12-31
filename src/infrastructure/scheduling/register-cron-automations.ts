/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { CronScheduler } from '@/application/ports/services/cron-scheduler'
import { resolveAutomationId } from '@/application/use-cases/automations/run-automation'
import { runScheduledCronTick } from '@/application/use-cases/automations/run-cron-automation'
import {
  yieldsTickToEarlierEntry,
  type CronEntrySchedule,
} from '@/domain/models/app/automations/cron-tick-service'
import {
  hasTriggerOfType,
  triggersOfType,
} from '@/domain/models/app/automations/trigger-entries-service'
import { triggerEntryName } from '@/domain/models/app/automations/trigger-list-validation'
import { logError } from '@/infrastructure/logging/logger'
import { resolveOperatorTimezone } from '@/infrastructure/process/operator-timezone'
import { recordBackgroundWork } from '@/infrastructure/telemetry/automation-work-metrics'
import { withFreshDbCostBox } from '@/infrastructure/telemetry/db-query-counter'
import { recordAutomationTickSkipped } from '@/infrastructure/telemetry/metrics'
import type { App } from '@/domain/models/app'
import type { Context } from 'effect'

type Automation = NonNullable<App['automations']>[number]
type CronScheduleService = Effect.Success<typeof CronScheduler>

/** Everything a cron run needs, taken from the server rather than rebuilt. */
type CronRunServices = Effect.Services<ReturnType<typeof runScheduledCronTick>>

/** One armed cron job's inputs, bundled so the builder stays within `max-params`. */
interface CronCallbackInput {
  readonly automation: Automation
  /** The automation's cron entries, timezones resolved, in declaration order. */
  readonly schedules: ReadonlyArray<CronEntrySchedule & { readonly name: string }>
  /** Which of them this job arms. */
  readonly index: number
  readonly app: App
  readonly services: Context.Context<CronRunServices>
  /** The automation's definition id, resolved once for all its entries ({@link definitionIdOnce}). */
  readonly automationId: ReturnType<typeof definitionIdOnce>
}

/**
 * The automation's definition id, resolved on its first fire and kept for the
 * life of the registration, so a later fire does not look it up by name again.
 * A failed resolution is not kept, so the next fire tries again.
 */
const definitionIdOnce = (automation: Automation) => {
  let known: string | undefined
  return Effect.suspend(() =>
    known !== undefined
      ? Effect.succeed(known)
      : resolveAutomationId(automation.name, automation).pipe(
          Effect.tap((id) =>
            Effect.sync(() => {
              known = id
            })
          )
        )
  )
}

/**
 * Build the per-automation cron callback. Each invocation runs the shared
 * `runCronAutomation` Effect program and absorbs all errors after logging — a
 * misbehaving automation must NOT stop the scheduler from re-arming for
 * the next tick.
 *
 * The services come from the SERVER's resolved context, captured once at
 * registration, not from a layer rebuilt per tick. Rebuilding meant every fire
 * constructed a fresh copy of every automation repository, the AI service and
 * the storage service — and, more importantly, a second composition of the
 * automation runtime, which is the one thing `AutomationRuntimeLayer`'s own
 * header says there must never be.
 */
const buildCronCallback =
  (input: CronCallbackInput) =>
  (tick: Readonly<Date>): Effect.Effect<void, unknown> =>
    // `tick` is the instant the schedule named, handed by the scheduler.
    // One run per tick: an entry declared earlier that falls due at the same
    // instant starts it, under its own name, and this job lets the tick pass.
    yieldsTickToEarlierEntry(input.schedules, input.index, tick)
      ? Effect.void
      : Effect.suspend(() => runEntry(input, tick))

/**
 * Run the automation under the cron entry this job arms, once its tick is
 * claimed (one server per tick on a shared database). The run opens a
 * counter box of its own (a scheduled fire has no request around it), so the
 * run seam can charge it the statements, transactions and catalog lookups it
 * issued (`automation-run-trace.ts`); what the tick cost beside its run (its
 * claim) is recorded as background work of kind `cron-tick`. A tick skipped
 * because its claim could not be recorded is counted on `automation.ticks.skipped`.
 */
const runEntry = (input: CronCallbackInput, tick: Readonly<Date>): Effect.Effect<void, unknown> =>
  runScheduledCronTick({
    name: input.automation.name,
    app: input.app,
    triggerName: input.schedules[input.index]?.name ?? 'cron',
    automationId: input.automationId,
    tick,
  }).pipe(
    Effect.tap((outcome) =>
      outcome._tag === 'skipped' ? recordAutomationTickSkipped(input.automation.name) : Effect.void
    ),
    Effect.provide(input.services),
    (tick) => withFreshDbCostBox(tick, (cost) => recordBackgroundWork('cron-tick', cost)),
    Effect.tapError((err) =>
      Effect.sync(() => {
        logError('[cron-scheduler] automation run failed', err, {
          name: input.automation.name,
        })
      })
    ),
    // Tagged-error union is wide; narrow to `void` for the scheduler
    // callback signature so the timer keeps firing on the next tick.
    Effect.catch(() => Effect.void),
    Effect.asVoid
  )

/** An automation's cron entries, an omitted zone resolved to the operator timezone. */
const cronSchedulesOf = (automation: Automation): CronCallbackInput['schedules'] =>
  triggersOfType(automation, 'cron').map((entry) => ({
    name: triggerEntryName(entry),
    expression: entry.expression,
    timezone: entry.timezone ?? resolveOperatorTimezone(process.env),
  }))

/**
 * Schedule one cron entry of an automation. Logged-and-recovered on
 * failure so one bad expression cannot block subsequent registrations.
 */
const scheduleOne = (
  scheduler: CronScheduleService,
  input: CronCallbackInput
): Effect.Effect<string, never> => {
  const { automation } = input
  const schedule = input.schedules[input.index]
  if (schedule === undefined) return Effect.succeed(automation.name)
  const callback = buildCronCallback(input)
  return scheduler
    .schedule(schedule.expression, callback, {
      // The first entry keeps the automation's own job id; each other entry its own.
      jobId: input.index === 0 ? automation.name : `${automation.name}:${schedule.name}`,
      timezone: schedule.timezone,
    })
    .pipe(
      Effect.catch((err) =>
        Effect.sync(() => {
          logError('[cron-scheduler] failed to schedule automation', err, {
            name: automation.name,
          })
          return automation.name // best-effort: return the intended id
        })
      )
    )
}

/**
 * Walk `app.automations`, filter cron-triggered entries, and arm them on
 * the live scheduler. Each scheduled callback runs the corresponding
 * automation through the shared `runCronAutomation` Effect program — same
 * persistence + run-history contract as the webhook/manual entry points.
 *
 * Called from `createServer` AFTER the database has been initialised but
 * BEFORE `Bun.serve` accepts requests, so by the time the test fixture's
 * `startServerWithSchema` resolves, cron jobs are already armed and the
 * first fire will appear in `system.automation_runs` within one schedule
 * period.
 *
 * Config-disabled automations are skipped silently. Schema validation already
 * guaranteed every cron expression parses, but `Cron.parse` is invoked
 * again inside `CronScheduler.schedule`; if it ever fails (Effect API
 * drift), the scheduler error is logged and the registration moves on so
 * one bad job cannot block the rest.
 *
 * ## Why this site is DELIBERATELY EXCLUDED from the operational-pause gate
 *
 * This is the ONE `automation.enabled` check in the codebase that is NOT routed
 * through `isAutomationOperationallyEnabled`, and the omission is a decision,
 * not an oversight — recorded here so the next person to count the seams does
 * not "fix" it.
 *
 * Registration happens ONCE, at boot. Gating it on the pause table would mean a
 * paused cron automation is never armed — and would therefore create a standing
 * obligation to RE-ARM it the moment an operator resumes. That re-arm hook has a
 * silent failure mode: miss it, and a resumed cron automation stays dead until
 * the next process restart, with the console cheerfully reporting `active`. That
 * is the worst class of bug this whole feature exists to prevent.
 *
 * So the pause is enforced at FIRE time instead, in
 * `application/use-cases/automations/run-cron-automation.ts` — at
 * `resolveCronAutomation` (the scheduled path, reached from `buildCronCallback`
 * above) and again in `runCronAutomationOnDemand` (the manual-invoke path).
 * Those two gates are what make this exclusion safe: every route from a cron
 * schedule to a run row passes through one of them.
 *
 * The cost is a paused cron job still waking the scheduler on its schedule and
 * being dropped — wasted ticks, never a wrong outcome, and self-correcting the
 * instant the pause is lifted with no restart (an automation pause spec pins
 * exactly that). Prefer the failure mode that is cheap and loud over the one
 * that is silent and wrong.
 */
export const registerCronAutomations = (
  app: App
): Effect.Effect<readonly string[], never, CronScheduler | CronRunServices> =>
  Effect.gen(function* () {
    // NOTE: `enabled !== false` only — no pause check. See the block comment
    // above; the pause is enforced at fire time in `run-cron-automation.ts`.
    const cronAutomations = (app.automations ?? []).filter(
      (automation) => hasTriggerOfType(automation, 'cron') && automation.enabled !== false
    )
    if (cronAutomations.length === 0) return [] as readonly string[]

    const scheduler = yield* CronScheduler
    // Captured ONCE, here, while the registrar is still running on the server's
    // context. A cron callback fires long after this returns, on a timer with
    // no request in sight, so the services have to be a value it closes over
    // rather than a requirement it could declare.
    const services = yield* Effect.context<CronRunServices>()
    // One job per cron entry of each automation.
    const jobs = cronAutomations.flatMap((automation) => {
      const schedules = cronSchedulesOf(automation)
      const automationId = definitionIdOnce(automation)
      return schedules.map((_, index) => ({ automation, schedules, index, automationId }))
    })
    return yield* Effect.forEach(jobs, (job) => scheduleOne(scheduler, { ...job, app, services }), {
      concurrency: 1,
    })
  })
