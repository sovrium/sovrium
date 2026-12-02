/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Duration, Effect, Fiber, Option, Ref } from 'effect'
import {
  answersUnderCeiling,
  type PlannedAnswer,
} from '@/domain/models/app/pages/data-plan/planned-reads-service'
import {
  PAGE_DATA_PLAN_MAX_READS,
  admitPageDataPlan,
  answerAdmittedReads,
  type PageDrawError,
  type PlannedReadTally,
} from './run-page-data-plan'
import type { BatchedReadDispatch } from '@/application/ports/services/batched-read-dispatch'
import type { PlannedReadMade } from '@/application/ports/services/page-endpoint-reads'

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
 *   every part's answers together, in page order.
 * - **Budget.** As a page sent whole: the read bound is reserved before
 *   anything is read or drawn, and the units no read used are handed back once
 *   the last part is sent, or the reader has left.
 * - **A section that does not come.** One not drawn by
 *   {@link SECTION_DRAW_DEADLINE} is sent as its own failure. A section's read
 *   gives up by itself before that and draws its error in place.
 * - **A reader who leaves** (`gone`) ends the run: nothing more is sent, and
 *   the reads still running are interrupted.
 *
 * The runner provides nothing and runs nothing (E1).
 */

/** How long the first part waits for the sections not yet ready, once the frame is. */
export const FIRST_PART_WAIT = Duration.millis(50)

/**
 * How long a late section may take to be drawn before its failure is sent in
 * its place: past the 8 s at which a section's own read gives up, and before
 * the listener's idle guard (10 s by default) would cut a connection on which
 * nothing has been written since the previous part.
 */
export const SECTION_DRAW_DEADLINE = Duration.seconds(9)

/** How many parts' planned reads are answered at once, each part at the plan's own width. */
const PARTS_WIDTH = 4

type Answers = Readonly<Record<string, { readonly status: number; readonly body: unknown }>>

/** A page drawn around its late sections. */
export interface PageInParts {
  /** The page's main region cut at each late section's place: one more than `sections`. */
  readonly segments: readonly string[]
  /** Each late section's own HTML, in page order. Never fails: a failure is drawn. */
  readonly sections: ReadonlyArray<Effect.Effect<string>>
  /** What closes the document after the last segment. */
  readonly closing: string
}

/** One part of a page, as it is sent. */
export interface PagePart {
  readonly html: string
  /** The answers this part's data block carries. */
  readonly answers: Answers
  readonly last: boolean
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

interface Piece {
  readonly html: string
  readonly answers: readonly PlannedAnswer[]
}

const entriesOf = (answers: Answers): readonly PlannedAnswer[] =>
  Object.entries(answers).map(([key, { status, body }]) => ({ key, status, body }))

/** The admitted reads a piece of HTML is the first to name, answered. */
const pieceAnswers = (
  claim: (html: string) => Effect.Effect<readonly string[]>,
  html: string
): Effect.Effect<readonly PlannedAnswer[], never, BatchedReadDispatch> =>
  claim(html).pipe(
    Effect.flatMap(answerAdmittedReads),
    Effect.map(({ answers }) => entriesOf(answers))
  )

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

/** The part made of `pieces`, its block holding what the ceiling still admits after `carried`. */
const partOf = (pieces: readonly Piece[], carried: readonly PlannedAnswer[], last: boolean) => {
  const kept = answersUnderCeiling([...carried, ...pieces.flatMap((piece) => piece.answers)])
  const before = new Set(carried.map((answer) => answer.key))
  const part: PagePart = {
    html: pieces.map((piece) => piece.html).join(''),
    answers: Object.fromEntries(Object.entries(kept).filter(([key]) => !before.has(key))),
    last,
  }
  return { part, carried: entriesOf(kept) }
}

/** Every section and every planned read of an opened page, started; each piece by its index. */
const startPieces = <W>(
  opened: PageInParts,
  plan: PagePartsPlan<W>,
  reads: PlannedReadTally | undefined
) =>
  Effect.gen(function* () {
    const claim = yield* keyClaims(reads, plan.keysIn)
    const last = opened.segments.length - 1
    // The segments' keys are claimed first, in page order; their reads then start together.
    const segmentKeys = yield* Effect.forEach(opened.segments, (segment, index) =>
      claim(index === last ? `${segment}${opened.closing}` : segment)
    )
    const segmentFibers = yield* Effect.forEach(segmentKeys, (keys) =>
      Effect.forkChild(
        answerAdmittedReads(keys).pipe(Effect.map(({ answers }) => entriesOf(answers)))
      )
    )
    const sectionFibers = yield* Effect.forEach(opened.sections, (section, index) =>
      Effect.forkChild(
        section.pipe(
          Effect.timeoutOption(SECTION_DRAW_DEADLINE),
          Effect.flatMap(
            Option.match({ onNone: () => plan.sectionFailed(index), onSome: Effect.succeed })
          ),
          Effect.flatMap((html) =>
            pieceAnswers(claim, html).pipe(Effect.map((answers): Piece => ({ html, answers })))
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

/** The pieces ready, in order from `index`, before `until` completes. */
const readyBefore = (
  piece: (index: number) => Effect.Effect<Piece>,
  until: Effect.Effect<void>,
  from: { readonly index: number; readonly last: number; readonly taken: readonly Piece[] }
): Effect.Effect<readonly Piece[]> =>
  from.index > from.last
    ? Effect.succeed(from.taken)
    : Effect.raceFirst(
        piece(from.index).pipe(Effect.asSome),
        until.pipe(Effect.as(Option.none<Piece>()))
      ).pipe(
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.succeed(from.taken),
            onSome: (ready) =>
              readyBefore(piece, until, {
                ...from,
                index: from.index + 1,
                taken: [...from.taken, ready],
              }),
          })
        )
      )

/** Each remaining piece sent as its own part when it is ready, until the last or the reader leaves. */
const sendFrom = <W>(
  plan: PagePartsPlan<W>,
  piece: (index: number) => Effect.Effect<Piece>,
  from: {
    readonly index: number
    readonly last: number
    readonly carried: readonly PlannedAnswer[]
  }
): Effect.Effect<void> =>
  from.index > from.last
    ? Effect.void
    : Effect.raceFirst(
        piece(from.index).pipe(Effect.asSome),
        plan.gone.pipe(Effect.as(Option.none<Piece>()))
      ).pipe(
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.void,
            onSome: (ready) => {
              const { part, carried } = partOf([ready], from.carried, from.index === from.last)
              return plan
                .send(part)
                .pipe(
                  Effect.andThen(sendFrom(plan, piece, { ...from, index: from.index + 1, carried }))
                )
            },
          })
        )
      )

/** An opened page sent in parts, or handed back in one piece when it is ready in time. */
const sendInParts = <W>(
  opened: PageInParts,
  plan: PagePartsPlan<W>,
  reads: PlannedReadTally | undefined
): Effect.Effect<PagePartsOutcome<W>, never, BatchedReadDispatch> =>
  Effect.gen(function* () {
    const { piece, last } = yield* startPieces(opened, plan, reads)
    // The frame's own reads are waited for: they are part of the first byte.
    const frame = yield* piece(0)
    const waited = yield* Effect.forkChild(Effect.sleep(FIRST_PART_WAIT))
    const ready = yield* readyBefore(piece, Fiber.join(waited), { index: 1, last, taken: [frame] })
    const first = partOf(ready, [], ready.length > last)
    if (first.part.last) {
      const { html, answers } = first.part
      return { kind: 'assembled', html, closing: opened.closing, answers } as const
    }
    yield* plan.send(first.part)
    yield* sendFrom(plan, piece, { index: ready.length, last, carried: first.carried })
    return { kind: 'sent' } as const
  })

type Admitted = 'nothing-planned' | 'refused' | 'admitted'

const drawParts = <W>(plan: PagePartsPlan<W>, reads: PlannedReadTally, admitted: Admitted) =>
  Effect.gen(function* () {
    const tally = admitted === 'admitted' ? reads : undefined
    const opened = yield* plan.open(tally?.made ?? (() => false))
    if (!('whole' in opened)) return yield* sendInParts(opened, plan, tally)
    const page = opened.whole
    if (tally === undefined) {
      return admitted === 'refused'
        ? ({ kind: 'whole', page, answers: {} } as const)
        : ({ kind: 'whole', page } as const)
    }
    const { answers } = yield* answerAdmittedReads(tally.answered(plan.wholeKeysIn(page)))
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
