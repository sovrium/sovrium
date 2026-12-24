/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Option } from 'effect'
import {
  answersUnderCeiling,
  type PlannedAnswer,
} from '@/domain/models/app/pages/data-plan/planned-reads-service'

/**
 * The parts of a page sent in parts, in the page's order: which pieces leave
 * together, what each part's data block carries, and each later part sent as
 * soon as it and every piece above it are ready (`draw-page-parts-with-plan.ts`
 * starts the pieces; this module orders and sends them).
 */

export type Answers = Readonly<Record<string, { readonly status: number; readonly body: unknown }>>

/** One part of a page, as it is sent. */
export interface PagePart {
  readonly html: string
  /** The answers this part's data block carries. */
  readonly answers: Answers
  readonly last: boolean
}

/** A piece of the page: its HTML and the answers of the reads it is the first to name. */
export interface Piece {
  readonly html: string
  readonly answers: readonly PlannedAnswer[]
}

/** Where a page sends its later parts, and the moment its reader left. */
export interface PartsSink {
  readonly send: (part: PagePart) => Effect.Effect<void>
  readonly gone: Effect.Effect<void>
}

export const entriesOf = (answers: Answers): readonly PlannedAnswer[] =>
  Object.entries(answers).map(([key, { status, body }]) => ({ key, status, body }))

/** The part made of `pieces`, its block holding what the ceiling still admits after `carried`. */
export const partOf = (
  pieces: readonly Piece[],
  carried: readonly PlannedAnswer[],
  last: boolean
) => {
  const kept = answersUnderCeiling([...carried, ...pieces.flatMap((piece) => piece.answers)])
  const before = new Set(carried.map((answer) => answer.key))
  const part: PagePart = {
    html: pieces.map((piece) => piece.html).join(''),
    answers: Object.fromEntries(Object.entries(kept).filter(([key]) => !before.has(key))),
    last,
  }
  return { part, carried: entriesOf(kept) }
}

interface ReadyFrom {
  readonly index: number
  readonly last: number
  readonly taken: readonly Piece[]
}

const readyFrom = (
  piece: (index: number) => Effect.Effect<Piece>,
  until: Effect.Effect<void>,
  from: ReadyFrom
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
              readyFrom(piece, until, {
                ...from,
                index: from.index + 1,
                taken: [...from.taken, ready],
              }),
          })
        )
      )

/** The pieces ready, in order from `from.index`, before `until` completes. */
export const piecesReadyBefore = (
  piece: (index: number) => Effect.Effect<Piece>,
  until: Effect.Effect<void>,
  from: ReadyFrom
): Effect.Effect<readonly Piece[]> =>
  readyFrom(piece, until, from).pipe(Effect.withSpan('pages.pieces-ready-before'))

interface SendFrom {
  readonly index: number
  readonly last: number
  readonly carried: readonly PlannedAnswer[]
}

const sendFrom = (
  sink: PartsSink,
  piece: (index: number) => Effect.Effect<Piece>,
  from: SendFrom
): Effect.Effect<void> =>
  from.index > from.last
    ? Effect.void
    : Effect.raceFirst(
        piece(from.index).pipe(Effect.asSome),
        sink.gone.pipe(Effect.as(Option.none<Piece>()))
      ).pipe(
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.void,
            onSome: (ready) => {
              const { part, carried } = partOf([ready], from.carried, from.index === from.last)
              return sink
                .send(part)
                .pipe(
                  Effect.andThen(sendFrom(sink, piece, { ...from, index: from.index + 1, carried }))
                )
            },
          })
        )
      )

/** Each remaining piece sent as its own part when it is ready, until the last or the reader leaves. */
export const sendRemainingParts = (
  sink: PartsSink,
  piece: (index: number) => Effect.Effect<Piece>,
  from: SendFrom
): Effect.Effect<void> =>
  sendFrom(sink, piece, from).pipe(Effect.withSpan('pages.send-remaining-parts'))
