/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data, Duration, Effect, Ref } from 'effect'
import {
  BatchedReadDispatch,
  type ReadAdmission,
} from '@/application/ports/services/batched-read-dispatch'
import { isBatchableReadPath } from '@/domain/models/api/tables/batch-read-paths'
import { BATCH_READS_MAX_ENTRIES } from '@/domain/models/api/tables/batch-reads'
import { readOfKey } from '@/domain/models/api/tables/read-key'
import {
  PAGE_DATA_PLAN_WIDTH,
  answersUnderCeiling,
  type PlannedAnswer,
} from '@/domain/models/app/pages/data-plan/planned-reads-service'
import { isReadModelEndpoint } from '@/domain/models/app/pages/data-plan/read-model-read-service'
import { DEFAULT_PAGE_READ_WAIT_MS } from '@/domain/models/process-env/page-read-wait'
import { logError } from '@/infrastructure/logging'
import type { PlannedReadMade } from '@/application/ports/services/page-endpoint-reads'

/**
 * The page data plan's runner: the planned reads of one page, answered once,
 * as the reader, for the page's data block.
 *
 * Each read is the GET its island would send, answered through the
 * `BatchedReadDispatch` port exactly as that GET answers this caller: the same
 * table and view grants, row rules, field permissions and validation, so an
 * entry can carry nothing the reader's own GET would not. The reader is the
 * one the page's own request resolved, handed to the dispatch before any read
 * starts, so no read waits on another.
 *
 * - **Budget.** The page's read bound (the distinct reads its config can plan,
 *   compiled with the app, `read-bound-service.ts`) is reserved against the
 *   reader's read budget once, before anything is read or drawn, all of it or
 *   none, as a batch of reads is ({@link admitPageDataPlan}). The page is then
 *   drawn ONCE, making at most that many distinct planned reads, and the units
 *   no read used are handed back after the draw, on every way out of it
 *   ({@link drawPageWithPlan}). A refused admission makes none of them and
 *   yields an empty block: the page still answers, drawn once, its elements in
 *   their loading state, and its islands read after load.
 * - **Refusals.** An answer whose status is a `4xx` other than `429` is carried
 *   as the GET answers it; a `5xx`, a `429`, a redirect, a dispatch failure and
 *   a read still running at the deadline are left out, and their islands read
 *   after load. So is a read model's refusal of a param (`400`).
 * - **Deadline.** The page's own wait for its reads (`page-read-wait.ts`),
 *   counted from the page's arrival and handed by its request
 *   ({@link PlannedReadTally} `stopsWaiting`); {@link PAGE_DATA_PLAN_DEADLINE}
 *   from the plan's start when none is handed. It ends the plan's wait, never a
 *   read: a read not answered by then is left out (one that only feeds the
 *   block is held for its island), while the read runs to its end (its statement is not
 *   cancelled), and the answers ready before it are carried. A read the draw
 *   never asked for only feeds a data block (a chart's, a board's): the page
 *   gives it as long past its draw as the draw took, at least
 *   {@link DATA_BLOCK_ONLY_WAIT}, never past {@link BLOCK_ONLY_HORIZON} from the
 *   start of the draw ({@link blockOnlyAllowance}), and the island joins it
 *   after load, or takes its answer once it settled. A page sent in parts follows the same rule for its frame and
 *   each later part, the horizon counted from the page's draw. A page plans at most {@link PAGE_DATA_PLAN_MAX_READS} reads,
 *   so it can leave at most that many running.
 *
 * The runner provides nothing and runs nothing (E1): the page's request
 * provides the dispatch and runs the program.
 */

/** The most distinct reads one page plans: a batch's own cap. Later ones are read after load. */
export const PAGE_DATA_PLAN_MAX_READS = BATCH_READS_MAX_ENTRIES

/** The plan's deadline when its page hands no wait of its own: the page's default wait. */
export const PAGE_DATA_PLAN_DEADLINE = Duration.millis(DEFAULT_PAGE_READ_WAIT_MS)

/**
 * Answers a data block carries: the reader's own successes, and her refusals
 * (a `4xx` other than `429`, byte-equal to her GET). Never a redirect, a
 * failure (`5xx`) or a refusal for budget (`429`).
 */
export const isCarriedStatus = (status: number): boolean =>
  (status >= 200 && status < 300) || (status >= 400 && status < 500 && status !== 429)

/**
 * Whether the block carries `answer`: a carried status ({@link isCarriedStatus}),
 * and, of a read model, never its refusal of a param (`400`). A read model's
 * failed read is left to its element, which reads after load and says so; its
 * `404` (a reader it does not serve) is an answer like any other.
 */
export const isCarriedAnswer = ({ key, status }: PlannedAnswer): boolean =>
  isCarriedStatus(status) && !(status === 400 && isReadModelEndpoint(readOfKey(key).path))

/** One planned read, as its GET answers the reader. */
const answerPlannedRead = Effect.fn('pages.planned-read')(function* (key: string) {
  const dispatch = yield* BatchedReadDispatch
  const { path, query } = readOfKey(key)
  const { status, body } = yield* dispatch.read(path, query)
  return { key, status, body } satisfies PlannedAnswer
})

/** One planned read, or `undefined` when its dispatch failed (logged with its cause). */
const settledRead = (key: string) =>
  answerPlannedRead(key).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError(`[page data plan] planned read failed: ${key}`, cause))
    ),
    // effect-swallow: the block leaves a failed read out; its island reads it after load.
    Effect.orElseSucceed(() => undefined)
  )

/**
 * Whether a key names a read the plan may run: one of the record reads a batch
 * may name, a table's views list, or one of the system endpoints the app's own
 * config declares (`systemEndpoints`), and nothing else. The keys are read off the drawn page,
 * so a key naming any other address (a page, an auth or console route) is
 * never run.
 */
const isPlannableKey =
  (systemEndpoints: ReadonlySet<string>) =>
  (key: string): boolean => {
    const { path } = readOfKey(key)
    return isBatchableReadPath(path) || VIEWS_LIST.test(path) || systemEndpoints.has(path)
  }

/** A table's list of views, which a grid's switcher reads at mount. */
const VIEWS_LIST = /^\/api\/tables\/[A-Za-z0-9_-]+\/views$/

/** The distinct plannable keys of a page, in page order, at most {@link PAGE_DATA_PLAN_MAX_READS}. */
export const plannedKeysToRun = (
  keys: readonly string[],
  systemEndpoints: ReadonlySet<string> = new Set()
): readonly string[] =>
  [...new Set(keys)].filter(isPlannableKey(systemEndpoints)).slice(0, PAGE_DATA_PLAN_MAX_READS)

/**
 * Reserve a page's read bound against the reader's read budget, before
 * anything is read or drawn: all of it or none. The admission, to hand back
 * what the draw does not use; `undefined` when the bound does not fit (a spent
 * budget), and nothing is spent.
 */
export const admitPageDataPlan = Effect.fn('pages.admit-data-plan')(function* (reads: number) {
  if (reads === 0) return NOTHING_ADMITTED
  const dispatch = yield* BatchedReadDispatch
  return yield* dispatch.admit(reads).pipe(
    Effect.map((admission): ReadAdmission | undefined => admission),
    // effect-swallow: a spent budget is an answer, not a failure: the page
    // arrives with an empty block, and its islands read after load, where the
    // batch answers them 429 with its Retry-After.
    Effect.catchTag('ReadBudgetExceededError', () => Effect.undefined)
  )
})

/** An admission of nothing: nothing to hand back. */
const NOTHING_ADMITTED: ReadAdmission = { release: () => Effect.succeed(0) }

/**
 * The least a page still gives, once its draw has ended, the reads that only
 * feed a data block (a chart's, a board's: reads its draw did not ask for): the
 * same brief allowance a page sent in parts gives the sections not ready with
 * its frame. Past it, such a read is given as long again as the draw took,
 * within {@link BLOCK_ONLY_HORIZON}: a read answered by then rides in the
 * document, one still running is left to the island, which joins it after
 * load. The allowance follows the draw, so a loaded server that draws slowly
 * does not lose its fast reads.
 */
export const DATA_BLOCK_ONLY_WAIT = Duration.millis(50)

/**
 * How long after the start of its draw a page may still be waiting for a read
 * that only feeds a data block: the first-content promise, which this wait is
 * never the reason to miss. {@link DATA_BLOCK_ONLY_WAIT} is given past it all the same.
 */
export const BLOCK_ONLY_HORIZON = Duration.seconds(1)

/**
 * How long, past the end of a draw that took `drewFor`, a page waits for the
 * reads that only feed a data block, `sinceDrawStarted` after its own draw
 * started: as long as the draw took, at least {@link DATA_BLOCK_ONLY_WAIT},
 * and never past {@link BLOCK_ONLY_HORIZON} from that start (the floor
 * aside). A page drawn whole ends its draw `drewFor` after it started; a part
 * of a page sent in parts, later. Pure: the clock is read by the caller.
 */
export const blockOnlyAllowance = (
  drewFor: Duration.Duration,
  sinceDrawStarted: Duration.Duration = drewFor
): Duration.Duration => {
  const left = Duration.toMillis(BLOCK_ONLY_HORIZON) - Duration.toMillis(sinceDrawStarted)
  return Duration.millis(
    Math.max(Duration.toMillis(DATA_BLOCK_ONLY_WAIT), Math.min(Duration.toMillis(drewFor), left))
  )
}

/** Whether the draw asked for a key; a key it did not ask for only feeds a data block. */
type DrawNeeds = (key: string) => boolean

/** The reads of a drawn piece of a page that only feed a data block, and how long past its draw they are waited for. */
export interface BlockOnlyReads {
  readonly drawNeeds: DrawNeeds
  /** The wait past the draw ({@link blockOnlyAllowance}). */
  readonly allowance: Duration.Duration
}

/** Every read counted as one its draw needs: the page waits for all of them. */
const ALL_DRAWN: BlockOnlyReads = { drawNeeds: () => true, allowance: DATA_BLOCK_ONLY_WAIT }

/**
 * The answers ready once the page stops waiting, in page order: a read its
 * draw needs until `stopsWaiting`; a read that only feeds the block for its
 * `allowance` ({@link blockOnlyAllowance}), never past `stopsWaiting`.
 */
const answersByDeadline = (
  keys: readonly string[],
  stopsWaiting: Effect.Effect<void>,
  { drawNeeds, allowance }: BlockOnlyReads
) =>
  Effect.gen(function* () {
    const ready = yield* Ref.make<ReadonlyMap<number, PlannedAnswer>>(new Map())
    const blockOnlyEnds = stopsWaiting.pipe(
      Effect.timeoutOrElse({ duration: allowance, orElse: () => Effect.void })
    )
    const readInto = (key: string, index: number) =>
      settledRead(key).pipe(
        Effect.flatMap((answer) =>
          answer === undefined
            ? Effect.void
            : Ref.update(ready, (map) => new Map([...map, [index, answer]]))
        )
      )
    const indexed = keys.map((key, index) => ({ key, index }))
    const group = (entries: Readonly<typeof indexed>, ends: Effect.Effect<void>) =>
      entries.length === 0
        ? Effect.void
        : Effect.forEach(entries, ({ key, index }) => readInto(key, index), {
            concurrency: PAGE_DATA_PLAN_WIDTH,
            discard: true,
          }).pipe(Effect.raceFirst(ends))
    // Noted as it stops waiting: a late read settling while drawn reads run is held.
    const noteLate = (entries: Readonly<typeof indexed>) =>
      Effect.gen(function* () {
        const answered = yield* Ref.get(ready)
        const late = entries.filter(({ index }) => !answered.has(index)).map(({ key }) => key)
        const { unwaited } = yield* BatchedReadDispatch
        if (unwaited !== undefined && late.length > 0) yield* unwaited(late)
      })
    const blockOnly = indexed.filter(({ key }) => !drawNeeds(key))
    yield* Effect.all(
      [
        group(
          indexed.filter(({ key }) => drawNeeds(key)),
          stopsWaiting
        ),
        group(blockOnly, blockOnlyEnds).pipe(Effect.andThen(noteLate(blockOnly))),
      ],
      { concurrency: 2, discard: true }
    )
    const answered = yield* Ref.get(ready)
    return keys.flatMap((_, index) => {
      const answer = answered.get(index)
      return answer === undefined ? [] : [answer]
    })
  })

/**
 * Answer the planned reads a page's reader's budget already admitted
 * ({@link admitPageDataPlan}), given by key in page order, and return the data
 * block's answers: each key once, under the ceiling. Nothing is spent here.
 */
export const answerAdmittedReads = Effect.fn('pages.answer-admitted-reads')(function* (
  keys: readonly string[],
  stopsWaiting: Effect.Effect<void> = Effect.sleep(PAGE_DATA_PLAN_DEADLINE),
  blockOnly: BlockOnlyReads = ALL_DRAWN
) {
  if (keys.length === 0) return { answers: {} }
  const settled = yield* answersByDeadline(keys, stopsWaiting, blockOnly)
  const carried = settled.filter(isCarriedAnswer)
  return { answers: answersUnderCeiling(carried) }
})

/**
 * Admit and answer a page's planned reads, given by key in page order, and
 * return the data block's answers: each key once, under the ceiling.
 * `systemEndpoints` are the system endpoints the app's config declares, the
 * only addresses besides the record reads a key may name.
 */
export const runPageDataPlan = Effect.fn('pages.run-data-plan')(function* (
  keys: readonly string[],
  systemEndpoints: ReadonlySet<string> = new Set()
) {
  const toRun = plannedKeysToRun(keys, systemEndpoints)
  if (toRun.length === 0 || (yield* admitPageDataPlan(toRun.length)) === undefined)
    return { answers: {} }
  return yield* answerAdmittedReads(toRun)
})

/**
 * The planned reads one request's render makes, as its runner keeps count of
 * them (`presentation/api/pages/page-data-plan-run.ts`): which the draw may
 * make (`made`, the first `bound` distinct keys it asks for), which of the keys
 * the drawn page names the block answers (`answered`), and how many distinct
 * planned reads were dispatched, by the draw or for the block (`dispatched`).
 */
export interface PlannedReadTally {
  readonly made: PlannedReadMade
  readonly answered: (named: readonly string[]) => readonly string[]
  readonly dispatched: () => number
  /** Completes once the page stops waiting for its reads; the plan's own deadline when absent. */
  readonly stopsWaiting?: Effect.Effect<void>
  /**
   * Whether the draw asked for `key` (a read it draws from); a key the drawn
   * page names that the draw never asked for only feeds a data block, and the
   * page does not wait for it past its draw. Every key counts as drawn when absent.
   */
  readonly drawNeeds?: DrawNeeds
}

/** A page draw that threw or failed: the render's own failure, carried as it is. */
export class PageDrawError extends Data.TaggedError('PageDrawError')<{
  readonly cause: unknown
}> {}

/** How one page is drawn, and which planned reads the drawn page names. */
export interface PlannedPageDraw<P> {
  /** Draw the page, making only the planned reads `made` allows. Called once per request. */
  readonly draw: (made: PlannedReadMade) => Effect.Effect<P, PageDrawError>
  /** The plannable keys the drawn page names, in page order. */
  readonly keysIn: (page: P) => readonly string[]
}

/** A drawn page and its data block's answers (`undefined`: the page carries no block). */
export interface PageWithPlan<P> {
  readonly page: P
  readonly answers?: Readonly<Record<string, { readonly status: number; readonly body: unknown }>>
}

/**
 * The reads of `reads` a draw that took `drewFor`, ending `sinceDrawStarted`
 * after its page's draw started, did not ask for, as the block waits for them.
 */
export const blockOnlyOf = (
  reads: PlannedReadTally | undefined,
  drewFor: Duration.Duration,
  sinceDrawStarted: Duration.Duration = drewFor
): BlockOnlyReads =>
  reads?.drawNeeds === undefined
    ? ALL_DRAWN
    : { drawNeeds: reads.drawNeeds, allowance: blockOnlyAllowance(drewFor, sinceDrawStarted) }

/** Draw once making the admitted reads, then answer them for the block. */
const drawAdmitted = <P>(plan: PlannedPageDraw<P>, reads: PlannedReadTally) =>
  Effect.gen(function* () {
    const [drewFor, page] = yield* Effect.timed(plan.draw(reads.made))
    const { answers } = yield* answerAdmittedReads(
      reads.answered(plan.keysIn(page)),
      reads.stopsWaiting,
      blockOnlyOf(reads, drewFor)
    )
    return { page, answers } satisfies PageWithPlan<P>
  })

/**
 * A page drawn ONCE with its planned reads, its read `bound` reserved first.
 *
 * - `bound` 0: the page plans nothing; drawn once, no block, nothing spent.
 * - `exempt` (a page the app's own static build writes): drawn once making up
 *   to `bound` reads, nothing spent.
 * - Otherwise the bound is admitted against the reader's budget before
 *   anything is read or drawn. Refused: drawn once with no planned read (each
 *   such element in its loading state) and an empty block. Admitted: drawn
 *   once making at most `bound` distinct planned reads, the block carrying
 *   their answers, and the units no read used are handed back once the draw
 *   ends, however it ends (an answer, a failure, an interruption): `bound` less
 *   the distinct planned reads dispatched. The number handed back is the
 *   server's own count of its render's reads; nothing a request carries names it.
 */
export const drawPageWithPlan = <P>(
  bound: number,
  plan: PlannedPageDraw<P>,
  reads: PlannedReadTally,
  { exempt = false }: { readonly exempt?: boolean } = {}
): Effect.Effect<PageWithPlan<P>, PageDrawError, BatchedReadDispatch> => {
  if (bound === 0)
    return plan
      .draw(() => false)
      .pipe(
        Effect.map((page): PageWithPlan<P> => ({ page })),
        Effect.withSpan('pages.draw-with-plan')
      )
  if (exempt) return drawAdmitted(plan, reads).pipe(Effect.withSpan('pages.draw-with-plan'))
  return Effect.acquireUseRelease(
    admitPageDataPlan(bound),
    (admission): Effect.Effect<PageWithPlan<P>, PageDrawError, BatchedReadDispatch> =>
      admission === undefined
        ? plan.draw(() => false).pipe(Effect.map((page) => ({ page, answers: {} })))
        : drawAdmitted(plan, reads),
    (admission) =>
      admission === undefined
        ? Effect.void
        : Effect.asVoid(admission.release(Math.max(0, bound - reads.dispatched())))
  ).pipe(Effect.withSpan('pages.draw-with-plan'))
}
