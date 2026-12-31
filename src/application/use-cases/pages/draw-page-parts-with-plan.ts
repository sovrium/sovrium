/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Clock, Duration, Effect, Fiber, Option, Ref } from 'effect'
import {
  entriesOf,
  partOf,
  piecesReadyBefore,
  sendRemainingParts,
  type Answers,
  type PagePart,
  type Piece,
} from './page-parts-in-order'
import {
  PAGE_DATA_PLAN_MAX_READS,
  admitPageDataPlan,
  answerAdmittedReads,
  blockOnlyOf,
  type BlockOnlyReads,
  type PageDrawError,
  type PlannedReadTally,
} from './run-page-data-plan'
import type { BatchedReadDispatch } from '@/application/ports/services/batched-read-dispatch'
import type { PlannedReadMade } from '@/application/ports/services/page-endpoint-reads'
import type { PlannedAnswer } from '@/domain/models/app/pages/data-plan/planned-reads-service'

/**
 * The page data plan's runner for a page sent in parts: the page's frame and
 * every section that is ready first, then each remaining section as soon as it
 * and every section above it are ready, always in the page's order.
 *
 * - **Head phase.** `open` settles everything that decides the answer's status
 *   and headers and draws the page around its late sections; it answers a page
 *   that is not sent in parts `whole` (a refusal, a redirect, a page with no
 *   late section), which is then answered as `drawPageWithPlan` answers it.
 * - **Parts.** A part is a segment of the drawn page, preceded (after the
 *   first) by the late section that comes before it. Every section and every
 *   planned read starts as soon as `open` returns. The first part waits for
 *   the frame's planned reads, then for the rest at most
 *   {@link FIRST_PART_WAIT}: a page ready by then is handed back `assembled`,
 *   in one piece; otherwise the parts ready are sent together and each later
 *   one when it is ready.
 * - **Data blocks.** Each part carries the answers of the planned reads its
 *   HTML names and no earlier part carried. The page's block ceiling counts
 *   every part's answers together, in page order. A read a part's draw never
 *   asked for only feeds a data block: the part waits for it as a page drawn
 *   whole does (`blockOnlyAllowance`), the horizon counted from the start of
 *   the page's draw, so a part ready late waits the floor alone.
 * - **Budget.** As a page sent whole: the read bound is reserved before
 *   anything is read or drawn, and the units no read used are handed back once
 *   the last part is sent, or the reader has left.
 * - **A section that does not come.** One not drawn
 *   {@link SECTION_DRAW_MARGIN} after its page stopped waiting for its reads
 *   ({@link SECTION_DRAW_DEADLINE} when the page hands no wait) is sent as its
 *   own failure. A section's read gives up by itself before that and draws its
 *   error in place.
 * - **A reader who leaves** (`gone`) ends the run: nothing more is sent, and
 *   the reads still running are interrupted.
 *
 * The runner provides nothing and runs nothing (E1).
 */

/** How long the first part waits for the sections not yet ready, once the frame is. */
export const FIRST_PART_WAIT = Duration.millis(50)

/**
 * What a late section keeps, past the moment its page stops waiting for its
 * reads (`page-read-wait.ts`), to be drawn from what it read, before its
 * failure is sent in its place: still inside the idle guard's deadline, which
 * the page's wait stops short of by two seconds.
 */
export const SECTION_DRAW_MARGIN = Duration.seconds(1)

/**
 * How long a late section may take to be drawn when its page hands no wait of
 * its own: past the 8 s at which a section's own read gives up under the
 * default guard (10 s), by {@link SECTION_DRAW_MARGIN}.
 */
export const SECTION_DRAW_DEADLINE = Duration.seconds(9)

/** Completes when a late section is past its time: its page's wait plus the margin, else the fixed deadline. */
const sectionDeadline = (stopsWaiting: Effect.Effect<void> | undefined): Effect.Effect<void> =>
  stopsWaiting === undefined
    ? Effect.sleep(SECTION_DRAW_DEADLINE)
    : Effect.andThen(stopsWaiting, Effect.sleep(SECTION_DRAW_MARGIN))

/** `section`'s HTML, or `none` once it is past its time ({@link sectionDeadline}); then interrupted. */
const drawnInTime = (
  section: Effect.Effect<string>,
  stopsWaiting: Effect.Effect<void> | undefined
): Effect.Effect<Option.Option<string>> =>
  Effect.raceFirst(
    Effect.asSome(section),
    Effect.as(sectionDeadline(stopsWaiting), Option.none<string>())
  )

/** How many parts' planned reads are answered at once, each part at the plan's own width. */
const PARTS_WIDTH = 4

/** A page drawn around its late sections. */
export interface PageInParts {
  /** The page's main region cut at each late section's place: one more than `sections`. */
  readonly segments: readonly string[]
  /** Each late section's own HTML, in page order. Never fails: a failure is drawn. */
  readonly sections: ReadonlyArray<Effect.Effect<string>>
  /** What closes the document after the last segment. */
  readonly closing: string
}

/** How one page is opened, read and sent in parts. */
export interface PagePartsPlan<W> {
  /** The head phase, then the page drawn around its late sections. Called once per request. */
  readonly open: (
    made: PlannedReadMade
  ) => Effect.Effect<{ readonly whole: W } | PageInParts, PageDrawError>
  /** The plannable keys a page answered whole names, in page order. */
  readonly wholeKeysIn: (page: W) => readonly string[]
  /** The plannable keys a piece of the page's HTML names, in page order. */
  readonly keysIn: (html: string) => readonly string[]
  /** The HTML sent in the place of the section at `index` when it was not drawn in time. */
  readonly sectionFailed: (index: number) => Effect.Effect<string>
  /** Send a part. The first call is the answer's first byte. */
  readonly send: (part: PagePart) => Effect.Effect<void>
  /** Completes when the reader has left. */
  readonly gone: Effect.Effect<void>
}

/** How a page handed to the runner ended. */
export type PagePartsOutcome<W> =
  | { readonly kind: 'whole'; readonly page: W; readonly answers?: Answers }
  | {
      readonly kind: 'assembled'
      readonly html: string
      readonly closing: string
      readonly answers: Answers
    }
  | { readonly kind: 'sent' }

/**
 * `keys` answered, no longer than the page waits for its reads (`stopsWaiting`),
 * and a read only a data block needs no longer than its piece's allowance.
 */
const answersOf = (
  keys: readonly string[],
  stopsWaiting: Effect.Effect<void> | undefined,
  blockOnly: BlockOnlyReads
) =>
  answerAdmittedReads(keys, stopsWaiting, blockOnly).pipe(
    Effect.map(({ answers }) => entriesOf(answers))
  )

/** How long ago the page's draw started (`startedAt`, the clock's milliseconds). */
const sinceDrawStarted = (startedAt: number): Effect.Effect<Duration.Duration> =>
  Effect.map(Clock.currentTimeMillis, (now) => Duration.millis(Math.max(0, now - startedAt)))

/**
 * The admitted reads a piece of HTML is the first to name, answered; the
 * piece's draw ended now, `startedAt` being when its page's draw started.
 */
const pieceAnswers = (
  claim: (html: string) => Effect.Effect<readonly string[]>,
  html: string,
  waits: PieceWaits
): Effect.Effect<readonly PlannedAnswer[], never, BatchedReadDispatch> =>
  Effect.all([claim(html), sinceDrawStarted(waits.startedAt)]).pipe(
    Effect.flatMap(([keys, since]) =>
      answersOf(keys, waits.stopsWaiting, blockOnlyOf(waits.reads, since))
    )
  )

/** What bounds the waits of a page's pieces: its own wait, its tally, the start of its draw. */
interface PieceWaits {
  readonly stopsWaiting: Effect.Effect<void> | undefined
  readonly reads: PlannedReadTally | undefined
  /** When the page's draw started, in the clock's milliseconds. */
  readonly startedAt: number
  /** How long the page's frame took to draw. */
  readonly openedFor: Duration.Duration
}

/**
 * Which keys each piece of the page is the first to name, among those the
 * reader's budget admitted: every key is claimed once, by the first piece
 * naming it, and never more keys than a page plans.
 */
const keyClaims = (
  reads: PlannedReadTally | undefined,
  keysIn: (html: string) => readonly string[]
) =>
  Effect.gen(function* () {
    const state = yield* Ref.make<{
      readonly named: readonly string[]
      readonly claimed: ReadonlySet<string>
    }>({ named: [], claimed: new Set() })
    return (html: string): Effect.Effect<readonly string[]> =>
      reads === undefined
        ? Effect.succeed([])
        : Ref.modify(state, ({ named: before, claimed }) => {
            const named = [...new Set([...before, ...keysIn(html)])].slice(
              0,
              PAGE_DATA_PLAN_MAX_READS
            )
            const fresh = reads.answered(named).filter((key) => !claimed.has(key))
            return [fresh, { named, claimed: new Set([...claimed, ...fresh]) }] as const
          })
  })

/**
 * Every section and every planned read of an opened page, started; each piece
 * by its index. `stopsWaiting` is the page's own wait for its reads, handed
 * whether or not any planned read was admitted: it bounds the sections too.
 * The frame's segments drew in `openedFor`; a section ends its draw later.
 */
const startPieces = <W>(opened: PageInParts, plan: PagePartsPlan<W>, waits: PieceWaits) =>
  Effect.gen(function* () {
    const { reads, stopsWaiting } = waits
    const claim = yield* keyClaims(reads, plan.keysIn)
    const last = opened.segments.length - 1
    // The segments' keys are claimed first, in page order; their reads then start together.
    const segmentKeys = yield* Effect.forEach(opened.segments, (segment, index) =>
      claim(index === last ? `${segment}${opened.closing}` : segment)
    )
    const framed = blockOnlyOf(reads, waits.openedFor)
    const segmentFibers = yield* Effect.forEach(segmentKeys, (keys) =>
      Effect.forkChild(answersOf(keys, stopsWaiting, framed))
    )
    const sectionFibers = yield* Effect.forEach(opened.sections, (section, index) =>
      Effect.forkChild(
        drawnInTime(section, stopsWaiting).pipe(
          Effect.flatMap(
            Option.match({ onNone: () => plan.sectionFailed(index), onSome: Effect.succeed })
          ),
          Effect.flatMap((html) =>
            pieceAnswers(claim, html, waits).pipe(
              Effect.map((answers): Piece => ({ html, answers }))
            )
          )
        )
      )
    )
    const segmentAt = (index: number): Effect.Effect<Piece> => {
      const fiber = segmentFibers[index]
      const html = opened.segments[index] ?? ''
      return fiber === undefined
        ? Effect.succeed({ html, answers: [] })
        : Fiber.join(fiber).pipe(Effect.map((answers): Piece => ({ html, answers })))
    }
    const piece = (index: number): Effect.Effect<Piece> => {
      const section = sectionFibers[index - 1]
      if (index === 0 || section === undefined) return segmentAt(index)
      return Effect.all([Fiber.join(section), segmentAt(index)], {
        concurrency: PARTS_WIDTH,
      }).pipe(
        Effect.map(([drawn, segment]): Piece => ({
          html: `${drawn.html}${segment.html}`,
          answers: [...drawn.answers, ...segment.answers],
        }))
      )
    }
    return { piece, last }
  })

/** An opened page sent in parts, or handed back in one piece when it is ready in time. */
const sendInParts = <W>(
  opened: PageInParts,
  plan: PagePartsPlan<W>,
  waits: PieceWaits
): Effect.Effect<PagePartsOutcome<W>, never, BatchedReadDispatch> =>
  Effect.gen(function* () {
    const { piece, last } = yield* startPieces(opened, plan, waits)
    // The frame's own reads are waited for: they are part of the first byte.
    const frame = yield* piece(0)
    const waited = yield* Effect.forkChild(Effect.sleep(FIRST_PART_WAIT))
    const ready = yield* piecesReadyBefore(piece, Fiber.join(waited), {
      index: 1,
      last,
      taken: [frame],
    })
    const first = partOf(ready, [], ready.length > last)
    if (first.part.last) {
      const { html, answers } = first.part
      return { kind: 'assembled', html, closing: opened.closing, answers } as const
    }
    yield* plan.send(first.part)
    yield* sendRemainingParts(plan, piece, { index: ready.length, last, carried: first.carried })
    return { kind: 'sent' } as const
  })

type Admitted = 'nothing-planned' | 'refused' | 'admitted'

const drawParts = <W>(plan: PagePartsPlan<W>, reads: PlannedReadTally, admitted: Admitted) =>
  Effect.gen(function* () {
    const tally = admitted === 'admitted' ? reads : undefined
    const startedAt = yield* Clock.currentTimeMillis
    const [openedFor, opened] = yield* Effect.timed(plan.open(tally?.made ?? (() => false)))
    if (!('whole' in opened)) {
      const { stopsWaiting } = reads
      return yield* sendInParts(opened, plan, { stopsWaiting, reads: tally, startedAt, openedFor })
    }
    const page = opened.whole
    if (tally === undefined) {
      return admitted === 'refused'
        ? ({ kind: 'whole', page, answers: {} } as const)
        : ({ kind: 'whole', page } as const)
    }
    // A page with no late section arrives once drawn, as a page sent whole does.
    const { answers } = yield* answerAdmittedReads(
      tally.answered(plan.wholeKeysIn(page)),
      tally.stopsWaiting,
      blockOnlyOf(tally, openedFor)
    )
    return { kind: 'whole', page, answers } as const
  })

/**
 * A page drawn once and sent in parts with its planned reads, its read `bound`
 * reserved first. `bound` 0 plans nothing: no read is admitted and every block
 * is empty. A refused admission makes no planned read either: the page still
 * answers, its elements in their loading state.
 */
export const drawPagePartsWithPlan = <W>(
  bound: number,
  plan: PagePartsPlan<W>,
  reads: PlannedReadTally
): Effect.Effect<PagePartsOutcome<W>, PageDrawError, BatchedReadDispatch> => {
  if (bound === 0)
    return drawParts(plan, reads, 'nothing-planned').pipe(
      Effect.withSpan('pages.draw-parts-with-plan')
    )
  return Effect.acquireUseRelease(
    admitPageDataPlan(bound),
    (admission) => drawParts(plan, reads, admission === undefined ? 'refused' : 'admitted'),
    (admission) =>
      admission === undefined
        ? Effect.void
        : Effect.asVoid(admission.release(Math.max(0, bound - reads.dispatched())))
  ).pipe(Effect.withSpan('pages.draw-parts-with-plan'))
}
