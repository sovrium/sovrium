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
  answersUnderCeiling,
  type PlannedAnswer,
} from '@/domain/models/app/pages/data-plan/planned-reads-service'
import { isReadModelEndpoint } from '@/domain/models/app/pages/data-plan/read-model-read-service'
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
 * - **Deadline.** One for the whole plan, {@link PAGE_DATA_PLAN_DEADLINE} from
 *   its start. It ends the plan's wait, never a read: a read not answered by
 *   then is left out and its late answer discarded, while the read itself runs
 *   to its end (its statement is not cancelled), and the answers ready before
 *   it are carried. A page plans at most {@link PAGE_DATA_PLAN_MAX_READS} reads,
 *   so it can leave at most that many running.
 *
 * The runner provides nothing and runs nothing (E1): the page's request
 * provides the dispatch and runs the program.
 */

/** How many planned reads of one page run at once. */
export const PAGE_DATA_PLAN_WIDTH = 6

/** The most distinct reads one page plans: a batch's own cap. Later ones are read after load. */
export const PAGE_DATA_PLAN_MAX_READS = BATCH_READS_MAX_ENTRIES

/** The plan's one deadline, from its start: a read not answered by then is left out. */
export const PAGE_DATA_PLAN_DEADLINE = Duration.seconds(5)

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

/** The answers ready at the deadline, in page order. */
const answersByDeadline = (keys: readonly string[]) =>
  Effect.gen(function* () {
    const ready = yield* Ref.make<ReadonlyMap<number, PlannedAnswer>>(new Map())
    yield* Effect.forEach(
      keys,
      (key, index) =>
        settledRead(key).pipe(
          Effect.flatMap((answer) =>
            answer === undefined
              ? Effect.void
              : Ref.update(ready, (map) => new Map([...map, [index, answer]]))
          )
        ),
      { concurrency: PAGE_DATA_PLAN_WIDTH, discard: true }
    ).pipe(Effect.timeoutOption(PAGE_DATA_PLAN_DEADLINE))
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
  keys: readonly string[]
) {
  if (keys.length === 0) return { answers: {} }
  const settled = yield* answersByDeadline(keys)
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

/** Draw once making the admitted reads, then answer them for the block. */
const drawAdmitted = <P>(plan: PlannedPageDraw<P>, reads: PlannedReadTally) =>
  Effect.gen(function* () {
    const page = yield* plan.draw(reads.made)
    const { answers } = yield* answerAdmittedReads(reads.answered(plan.keysIn(page)))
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
