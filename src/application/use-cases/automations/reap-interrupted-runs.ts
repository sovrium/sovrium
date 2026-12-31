/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Close the runs a stopped server left behind.
 *
 * Automation queues live in memory. A server that stops mid-run — a crash, a
 * deploy, `kill -9` — leaves that run `running` (or `queued` for a concurrency
 * slot) in the database forever: nothing in the next process will ever finish
 * it, and the console shows it running for good. So at boot, every such row
 * that was TRIGGERED BEFORE THIS SERVER (its `created_at`) is closed as `failed` with
 * {@link INTERRUPTED_RUN_ERROR}. The operators — the same recipients, under the
 * same preferences, as every failure alert — receive ONE email for the sweep,
 * naming each automation with how many of its runs were interrupted: a restart
 * is one event, however many runs it caught. Each closed run keeps what its
 * trigger's history level keeps (`run/run-history-drop.ts`).
 *
 * "Triggered before this server" is exact rather than a timeout guess: no run of
 * this server can predate it. Several servers sharing one PostgreSQL database
 * (a second container, a deployment that rolls) each own the runs they work on
 * and renew their hold on them, so a booting server closes only a run no live
 * server holds: another server's whose hold lapsed, or one recorded before runs
 * were owned (`infrastructure/database/automation-run-lease.ts`). A booting
 * server never judges a run by a name: a name shared by two live servers proves
 * nothing.
 *
 * So a server that stops gracefully closes its OWN runs on its way out
 * ({@link closeRunsAtStop}): its name is drawn per boot, so the runs it owns are
 * provably its own on any database. Each is interrupted and closes itself with
 * the steps it settled; the operators receive ONE email for the stop; the next
 * boot finds nothing of them to close.
 *
 * A server that did not stop gracefully (a crash, `kill -9`) leaves its runs
 * held until the hold lapses. A server booting on a shared database while such
 * a hold is still live closes them once, just after the latest one lapses
 * ({@link reapLapsedRunsOnceTheirHoldLapses}); the same close also runs
 * periodically ({@link reapLapsedRuns}, beside the stuck-run sweep), as the
 * backstop for a peer that stops later.
 *
 * A run waiting for a human approval survives a restart by design and is left
 * alone: it is resumed from the database, not from memory. So is a run a form's opening queued that no sweep has claimed
 * yet: the next sweep starts it (`sweep-form-openings.ts`). An opening run a
 * stop caught between its claim and its start is closed here like any other.
 * The repository also spares a run with a delayed step still
 * `waiting` in `automation_delayed_steps` — a guard that is INERT today, since
 * nothing writes that table and a delay runs inside the run's own fiber (a
 * restart loses it like any other in-flight run). It is kept for the day
 * delayed steps are resumed from the database.
 *
 * A run of THIS server stuck `running` past its timeout is not this module's:
 * `sweep-stuck-runs.ts` closes it as `timed-out`.
 *
 * A claim of a limit-1 automation's slot closes, the same way, the run whose
 * lapsed hold it takes the slot from; it is settled and told here too
 * ({@link settleReplacedRuns}).
 *
 * Run at boot by `startServer`, and on demand by the token-gated
 * `POST /api/internal/automations/reap-interrupted`.
 */

import { Duration, Effect } from 'effect'
import { AutomationRunOutcomeRepository } from '@/application/ports/repositories/automations/automation-run-outcome-repository'
import { AutomationScheduler } from '@/application/ports/services/automation-scheduler'
import {
  INTERRUPTED_RUN_ERROR,
  countInterruptedRuns,
  type InterruptedRunCount,
} from '@/domain/models/app/automations/automation-run-outcome-service'
import { onDevTimeline, readServerBootInstant } from '@/infrastructure/process/server-boot-instant'
import { deliverAutomationNotice, type AutomationNoticeContent } from './automation-notice'
import { forgetErasedReads } from './run/forget-erased-reads'
import { dropClosedRunHistory } from './run/run-history-drop'
import { rollBackClosedRuns } from './run/settle-write-journal'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type {
  AutomationRunOutcomeDatabaseError,
  ClosedRun,
} from '@/application/ports/repositories/automations/automation-run-outcome-repository'
import type { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import type { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import type { EmailSender } from '@/application/ports/services/email-sender'
import type { App } from '@/domain/models/app'

/** One line per automation: its name and how many of its runs were interrupted. */
const countLine = ({ name, runs }: InterruptedRunCount): string =>
  `${name}: ${runs} ${runs === 1 ? 'run' : 'runs'} interrupted`

/**
 * What the restart's one email says. The subject names every automation, so
 * an operator searching for one finds it; the body counts each one's runs.
 */
const interruptedNotice = (
  counts: readonly InterruptedRunCount[],
  closedAt: string
): AutomationNoticeContent => {
  const names = counts.map((count) => count.name).join(', ')
  const total = counts.reduce((sum, count) => sum + count.runs, 0)
  return {
    title:
      counts.length === 1
        ? `Automation interrupted: ${names}`
        : `Automations interrupted: ${names}`,
    intro: `The server stopped while ${total === 1 ? 'a run was' : `${total} runs were`} in progress, so ${total === 1 ? 'it was' : 'they were'} closed as failed when the server started again. Nothing in the automations themselves failed.`,
    sections: [
      { lines: counts.map(countLine) },
      { lines: [`Error: ${INTERRUPTED_RUN_ERROR}`, `Closed at: ${closedAt}`] },
    ],
  }
}

/**
 * The runs just closed as interrupted, their journals settled: each history
 * level kept, and ONE email for all of them, with the runs in `settledBefore`
 * that closed themselves (a stop's). Answers the ids of both.
 */
const tellInterrupted = (
  app: App,
  closed: readonly ClosedRun[],
  settledBefore: readonly ClosedRun[] = []
) =>
  Effect.gen(function* () {
    yield* Effect.forEach(
      closed,
      (run) =>
        dropClosedRunHistory({
          app,
          automationName: run.automationName,
          triggerName: run.triggerName,
          status: 'failed',
          runId: run.id,
        }),
      { discard: true }
    )
    const told = [...settledBefore, ...closed]
    if (told.length > 0) {
      const content = interruptedNotice(countInterruptedRuns(told), new Date().toISOString())
      yield* deliverAutomationNotice({ app, content })
    }
    return told.map((run) => run.id)
  })

const idsOf = (runs: readonly ClosedRun[]): readonly string[] => runs.map((run) => run.id)

/**
 * Settle the runs a sweep just closed as interrupted: each journal settled
 * (undone while its automation still says `onFailure: rollback`, deleted
 * without undoing otherwise), then what each keeps of an erased organisation
 * forgotten, then told as {@link tellInterrupted} tells them.
 */
const settleInterrupted = (app: App, closed: readonly ClosedRun[]) =>
  Effect.gen(function* () {
    yield* rollBackClosedRuns(app, closed)
    yield* forgetErasedReads(app, idsOf(closed))
    return yield* tellInterrupted(app, closed)
  })

/**
 * Settle and tell, as a sweep's close, the runs a claim of a limit-1 slot closed
 * as interrupted when it took their slot (their server stopped answering past
 * their hold); answers their ids. Nothing when the claim replaced none.
 */
export const settleReplacedRuns = (
  app: App,
  replaced: readonly ClosedRun[]
): Effect.Effect<
  readonly string[],
  never,
  AutomationRunRepository | AuthRepository | EmailSender | TableRepository
> =>
  replaced.length === 0
    ? Effect.succeed([])
    : settleInterrupted(app, replaced).pipe(Effect.withSpan('automations.settle-replaced-runs'))

/**
 * Close every orphaned run and tell the operators in ONE email for the whole
 * sweep, answering the ids closed. A sweep that closed nothing sends nothing.
 *
 * `startedBefore` defaults to the instant the running server started.
 */
export const reapInterruptedRuns = (
  app: App,
  startedBefore: Readonly<Date> = readServerBootInstant()
): Effect.Effect<
  readonly string[],
  AutomationRunOutcomeDatabaseError,
  | AutomationRunOutcomeRepository
  | AutomationRunRepository
  | AuthRepository
  | EmailSender
  | TableRepository
> =>
  Effect.gen(function* () {
    const repository = yield* AutomationRunOutcomeRepository
    // Compared on the timeline the rows were stamped on: a pinned development
    // host stamps its runs from the pinned instant, so its boot is that instant.
    const closed = yield* repository.failOrphanedRuns({
      startedBefore: onDevTimeline(startedBefore),
      error: INTERRUPTED_RUN_ERROR,
    })
    return yield* settleInterrupted(app, closed)
  }).pipe(Effect.withSpan('automations.reap-interrupted-runs'))

/**
 * On a database other servers share, close the runs another server left once
 * its hold on them lapsed, settled and told exactly as at a boot; answers the
 * ids closed. On a database one server runs, nothing: that server closes at its
 * boot the runs it did not start, and every run since is its own.
 */
export const reapLapsedRuns = (
  app: App
): Effect.Effect<
  readonly string[],
  AutomationRunOutcomeDatabaseError,
  | AutomationRunOutcomeRepository
  | AutomationRunRepository
  | AuthRepository
  | EmailSender
  | TableRepository
> =>
  Effect.gen(function* () {
    const repository = yield* AutomationRunOutcomeRepository
    const closed = yield* repository.failLapsedRuns({ error: INTERRUPTED_RUN_ERROR })
    return yield* settleInterrupted(app, closed)
  }).pipe(Effect.withSpan('automations.reap-lapsed-runs'))

/** How long past the latest hold's lapse the one-off close waits: the hold is surely lapsed. */
const LAPSE_MARGIN_MS = 1000

/**
 * At a server's boot on a database other servers share: when another server
 * still holds runs, wait until the latest of those holds lapses (plus a small
 * margin), then close as {@link reapLapsedRuns} does the runs whose holds did
 * lapse: those of a server that is gone, a crashed earlier life of this one
 * included. A live server renews its holds meanwhile and loses nothing. Answers
 * the ids closed; nothing is waited for when no other server holds a run, nor
 * on a database one server runs. Run once, on the server's scope, so its stop
 * ends the wait.
 */
export const reapLapsedRunsOnceTheirHoldLapses = (
  app: App
): Effect.Effect<
  readonly string[],
  AutomationRunOutcomeDatabaseError,
  | AutomationRunOutcomeRepository
  | AutomationRunRepository
  | AuthRepository
  | EmailSender
  | TableRepository
> =>
  Effect.gen(function* () {
    const waitMs = yield* (yield* AutomationRunOutcomeRepository).untilHeldElsewhereLapse
    if (waitMs === undefined) return []
    yield* Effect.sleep(Duration.millis(waitMs + LAPSE_MARGIN_MS))
    return yield* reapLapsedRuns(app)
  }).pipe(Effect.withSpan('automations.reap-lapsed-runs-once-their-hold-lapses'))

/**
 * The server named `stop.owner` stopping: close the runs it owns, on any
 * database. Every run it
 * still executes gets `graceMs` to end, then is interrupted and closes itself as
 * interrupted with the steps it settled and its journal settled; every run it
 * owns that is still under way after that (one queued here, one whose fiber did
 * not exit in time) has its journal settled once its journaled writes in flight
 * landed, and only THEN is closed as the boot closes an interrupted run: a stop
 * cut before the close (its deadline, a SIGKILL) leaves such a run under way and
 * held, for the road of a crashed server, whose undo resumes where this one
 * stopped; never closed with its journal unsettled. A run that started here
 * since the stop began is still executing, and is left to its own end or its
 * guard. All of them are released from this server and told in ONE email, so
 * the next boot finds nothing of them to close or to tell. Answers their ids. A
 * run parked on an approval or a long wait is under way on no server and is not
 * touched.
 */
export const closeRunsAtStop = (
  app: App,
  stop: { readonly graceMs: number; readonly owner: string }
): Effect.Effect<
  readonly string[],
  AutomationRunOutcomeDatabaseError,
  | AutomationScheduler
  | AutomationRunOutcomeRepository
  | AutomationRunRepository
  | AuthRepository
  | EmailSender
  | TableRepository
> =>
  Effect.gen(function* () {
    const scheduler = yield* AutomationScheduler
    const repository = yield* AutomationRunOutcomeRepository
    const stopped = yield* scheduler.stopRuns(stop.graceMs)
    const closing = yield* repository.ownRunsUnderWay({
      owner: stop.owner,
      except: yield* scheduler.registeredRunIds,
    })
    // A started write is never cancelled: it lands before its run's journal is undone.
    yield* Effect.forEach(closing, (run) => scheduler.writesSettled(run.id), { discard: true })
    // A run whose journal could not be settled stays under way, for the road of a crashed server.
    const unsettled = new Set(yield* rollBackClosedRuns(app, closing))
    const { settled, closed } = yield* repository.closeOwnRunsAtStop({
      stopped,
      closing: idsOf(closing).filter((id) => !unsettled.has(id)),
      owner: stop.owner,
      error: INTERRUPTED_RUN_ERROR,
    })
    yield* forgetErasedReads(app, idsOf(closed))
    return yield* tellInterrupted(app, closed, settled)
  }).pipe(Effect.withSpan('automations.close-runs-at-stop'))
