/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A read answered by the computation of an identical read already on its way,
 * when there is one: the one program that consults the reads in flight
 * (`ReadsInFlight`).
 *
 * ## Who may share
 *
 * Two reads share only when they are the same read (its address and every
 * parameter that shapes the answer), asked under the same config, by readers
 * of the same permission fingerprint (`permission-fingerprint.ts`): a reader
 * of another role, of other groups, or one a rule names, never joins, and gets
 * her own computation and her own answer. Only a read whose answer the
 * read-set cache could keep ({@link mayKeep}) is shared: its read set is
 * followed by write generations, which is what tells a write in between.
 *
 * ## A write in between is never hidden
 *
 * A computation is stamped with the write generations of its read set, taken
 * before its first statement. A read that finds it joins only after catching
 * up with what other processes committed (`ForeignWrites`), and only if every
 * generation is still the one it was stamped with: a write to anything it
 * reads (a lookup's table included) since then moves one, and the read starts
 * a computation of its own, which those arriving after it join instead.
 *
 * ## Sharing is not keeping
 *
 * Nothing outlives the computation: it is forgotten the moment it settles, and
 * a read arriving after that computes again (or is answered by the read-set
 * cache, which decides that alone).
 *
 * ## Failures and readers who leave
 *
 * One whose starter left before it answered (her statements stopped with
 * her), or that was interrupted, is not handed on: each reader who joined it
 * reads again. One stopped at its request's deadline answers each reader who
 * joined it busy ({@link SharedReadBusy}): nothing starts it again for them.
 * Any other failure (a server error, a statement the database cancelled, a
 * refusal for budget, which is its reader's alone) sends the readers who
 * joined it to gather ONCE behind a new computation, which the first of them
 * starts and the others join; in that second round each takes its answer as it
 * is, a failure included (a refusal for budget aside: she computes her own).
 * So a crowd behind a failing read costs at most two computations.
 *
 * A reader who joined and leaves (`gone`) stops waiting at once: her read
 * fails with a statement stopped because she left, as if she had computed it.
 * While she waits on another's computation, `joining` says so, so whatever
 * answers her in its place (her own deadline) answers her busy as well.
 *
 * The answer's text is written only when a reader joined, once for all of them.
 *
 * ## A page's late answer, handed to its island
 *
 * A page's read its page stopped waiting for settles after the page was sent;
 * its store then holds its answer, once, for the same reader ({@link SharedRead}
 * `owner`) under the same key, until her island's identical read takes it or
 * the page's wait ends. That read takes it on the terms a joiner of a
 * computation has: what other processes committed is caught up first, and
 * when it cannot be told (`unknown`) she computes her own, except that when
 * it cannot be told only because the listener's last proof is old, she waits
 * for the next proof first, briefly ({@link HELD_PROOF_WAIT}, never past the
 * held answer's life: a joiner and the read-set cache never wait); and only under the
 * generations it was computed under: a write since then (a move of every table
 * included) voids it, and she computes her own. A held answer is dropped once
 * found by its reader, whether she takes it or it was voided, and once she was
 * answered by joining the computation it came from. It sits apart from the
 * computations in flight, so another reader of the same fingerprint never
 * finds it, and shares a computation as she would without it.
 */

import { Duration, Effect, Exit } from 'effect'
import {
  ForeignWrites,
  type ForeignWritesVerdict,
} from '@/application/ports/services/foreign-writes'
import { ReadSetCache } from '@/application/ports/services/read-set-cache'
import {
  ReadsInFlight,
  SharedReadBusy,
  SharedReadFailed,
  type ReadInFlight,
  type ReadsInFlightShape,
  type SharedAnswer,
  type SharedEnd,
  type SharedOutcome,
} from '@/application/ports/services/reads-in-flight'
import { StatementStoppedError } from '@/domain/errors/statement-stopped-error'
import { readSetClosureOf } from '@/domain/models/app/tables/answer-read-set-service'
import { mayKeep, type KeptRead } from './kept-answer'

/** One read that may be shared, and whose it is (her account, or the guest's for a visitor). */
export type SharedRead = Pick<
  KeptRead,
  'appName' | 'app' | 'readKey' | 'fingerprint' | 'tables'
> & {
  readonly owner?: string
}

/** A read's answer: its own computation's, or the text of the one it joined. */
export type SharedReadAnswer =
  | { readonly from: 'own'; readonly computed: SharedAnswer }
  | { readonly from: 'joined'; readonly answer: string }

/** Under what a read is shared: the config, who reads, and the read as asked. */
export const sharedReadKeyOf = (configChecksum: string, read: SharedRead): string =>
  JSON.stringify(['shared', configChecksum, read.fingerprint, read.readKey])

/** The write generations of the read's read set now, as text. */
const generationsStamp = (
  read: SharedRead,
  generationOf: (app: string, table: string) => number
): string =>
  JSON.stringify(
    readSetClosureOf(read.app, read.tables)
      .toSorted()
      .map((table) => [table, generationOf(read.appName, table)])
  )

const own = <R>(compute: Effect.Effect<SharedAnswer, SharedReadFailed, R>) =>
  Effect.map(compute, (computed): SharedReadAnswer => ({ from: 'own', computed }))

/**
 * `settled`, unless the reader who waits for it leaves first (`gone`): her
 * wait then ends at once, failed as a statement stopped because she left.
 */
const unlessGone = <A>(
  settled: Effect.Effect<A>,
  gone: Readonly<AbortSignal> | undefined
): Effect.Effect<A, SharedReadFailed> =>
  gone === undefined
    ? settled
    : Effect.raceFirst(
        settled,
        Effect.andThen(
          abortOf(gone),
          Effect.fail(new SharedReadFailed({ cause: new StatementStoppedError('left') }))
        )
      )

/** Resumes once `signal` aborts (at once if it has); interrupted, it stops listening. */
const abortOf = (signal: Readonly<AbortSignal>): Effect.Effect<void> =>
  Effect.callback<void>((resume) => {
    const aborted = (): void => resume(Effect.void)
    if (signal.aborted) aborted()
    else signal.addEventListener('abort', aborted, { once: true })
    return Effect.sync(() => signal.removeEventListener('abort', aborted))
  })

/**
 * The longest a held answer waits for the listener's next proof: the page's
 * horizon, and never past the held answer's own life.
 */
export const HELD_PROOF_WAIT = Duration.seconds(1)

/**
 * Whether what other processes committed can be told, for a held answer: when
 * it cannot only because the listener's last proof is old, it waits for the
 * next one, at most {@link HELD_PROOF_WAIT} and never past `held`'s life (then
 * `unknown`); every other verdict is answered at once. A reader who leaves
 * stops waiting at once. The wait holds no connection: nothing is read yet.
 */
const heldVerdict = (
  held: ReadInFlight,
  gone: Readonly<AbortSignal> | undefined
): Effect.Effect<ForeignWritesVerdict, SharedReadFailed> =>
  Effect.gen(function* () {
    const proven = (yield* ForeignWrites).catchUpWithin(HELD_PROOF_WAIT)
    const { until } = held
    const withinLife =
      until === undefined
        ? proven
        : Effect.raceFirst(proven, Effect.as(abortOf(until), 'unknown' as const))
    return yield* unlessGone(withinLife, gone)
  })

/** Which gathering a read is in: the first, or the one its readers regrouped in. */
export type SharedRound = 'first' | 'regrouped'

/** What a read sharing a computation is told, beside the read and its computation. */
export interface SharedReadOptions {
  /** Aborted when the reader leaves: her wait ends at once. */
  readonly gone?: Readonly<AbortSignal> | undefined
  /** Told `true` while she waits on another's computation, `false` once she stops. */
  readonly joining?: ((waiting: boolean) => void) | undefined
  readonly round?: SharedRound | undefined
}

/**
 * `read`'s answer: the text of the identical computation in flight when it may
 * join one, else `compute`d as its own, which identical reads arriving
 * meanwhile join.
 */
export const answerShared = <R>(
  read: SharedRead,
  compute: Effect.Effect<SharedAnswer, SharedReadFailed, R>,
  options: SharedReadOptions = {}
): Effect.Effect<SharedReadAnswer, SharedReadFailed | SharedReadBusy, R> =>
  Effect.gen(function* () {
    const inFlight = yield* ReadsInFlight
    const cache = yield* ReadSetCache
    if (!inFlight.shares || !cache.keeps || !mayKeep(read)) return yield* own(compute)
    const key = sharedReadKeyOf(cache.configChecksumOf(read.app), read)
    const held = heldFor(inFlight, key, read)
    if (held !== undefined) return yield* fromHeld(key, held, { read, compute, options })
    const found = inFlight.find(key)
    if (found === undefined) {
      // Stamped before its first statement: a write after this moves a generation.
      return yield* own(inFlight.lead(key, generationsStamp(read, cache.generationOf), compute))
    }
    // What other processes committed moves the generations first.
    if ((yield* (yield* ForeignWrites).catchUp) !== 'current') return yield* own(compute)
    const stamp = generationsStamp(read, cache.generationOf)
    if (stamp !== found.stamp) return yield* own(inFlight.lead(key, stamp, compute))
    const waited = yield* waitingOn(unlessGone(found.settled, options.gone), options.joining)
    yield* letGoOnceJoined(inFlight, key, { read, joined: found })
    return yield* joined(waited, { read, compute, options })
  }).pipe(Effect.withSpan('tables.answer-shared'))

/** The late page answer held under `key` for `read`'s own reader, if any. */
const heldFor = (
  inFlight: ReadsInFlightShape,
  key: string,
  read: SharedRead
): ReadInFlight | undefined =>
  read.owner === undefined ? undefined : inFlight.held(key, read.owner)

/**
 * Let go of her late page answer held under `key` when it came from the
 * computation she has just been answered by (`joined`): it is hers already.
 */
const letGoOnceJoined = (
  inFlight: ReadsInFlightShape,
  key: string,
  { read, joined: computation }: { readonly read: SharedRead; readonly joined: ReadInFlight }
): Effect.Effect<void> =>
  Effect.sync(() => {
    const owed = heldFor(inFlight, key, read)
    if (owed !== undefined && owed.stamp === computation.stamp) inFlight.drop(owed)
  })

/**
 * Her own late answer held under `key`: let go at once, then taken when what
 * other processes committed can be told and no write moved what it read since
 * it was computed, as a reader joining a computation is; else she computes again.
 */
const fromHeld = <R>(
  key: string,
  held: ReadInFlight,
  again: {
    readonly read: SharedRead
    readonly compute: Effect.Effect<SharedAnswer, SharedReadFailed, R>
    readonly options: SharedReadOptions
  }
): Effect.Effect<SharedReadAnswer, SharedReadFailed | SharedReadBusy, R> =>
  Effect.gen(function* () {
    const { read, compute } = again
    const inFlight = yield* ReadsInFlight
    const cache = yield* ReadSetCache
    yield* Effect.sync(() => inFlight.drop(held))
    // What other processes committed moves the generations first, waited for briefly.
    if ((yield* heldVerdict(held, again.options.gone)) !== 'current') return yield* own(compute)
    const stamp = generationsStamp(read, cache.generationOf)
    if (stamp !== held.stamp) return yield* own(inFlight.lead(key, stamp, compute))
    return yield* joined(yield* held.settled, again)
  })

/** `wait`, `joining` told while it runs. */
const waitingOn = <A, E>(
  wait: Effect.Effect<A, E>,
  joining: ((waiting: boolean) => void) | undefined
): Effect.Effect<A, E> =>
  joining === undefined
    ? wait
    : Effect.sync(() => joining(true)).pipe(
        Effect.andThen(wait),
        Effect.ensuring(Effect.sync(() => joining(false)))
      )

/** What a read that waited on a computation is handed, from how that computation ended. */
const afterEnd = <R>(
  ended: SharedEnd | undefined,
  compute: Effect.Effect<SharedAnswer, SharedReadFailed, R>,
  regroup: Effect.Effect<SharedReadAnswer, SharedReadFailed | SharedReadBusy, R> | undefined
): Effect.Effect<SharedReadAnswer, SharedReadFailed | SharedReadBusy, R> => {
  if (ended?.kind === 'deadline') return Effect.fail(new SharedReadBusy({ reason: 'deadline' }))
  if (regroup !== undefined) return regroup
  // Regrouped already: its answer as it is, never a third round. A refusal for
  // budget is its own reader's: she computes her own.
  if (ended?.kind === 'failed' && ended.answer !== undefined) return handedOn(ended.answer, compute)
  if (ended?.kind === 'failed' && ended.cause !== undefined)
    return Effect.fail(new SharedReadFailed({ cause: ended.cause }))
  return own(compute)
}

/**
 * What a read that waited on a computation is answered: its answer; or, when
 * its starter left or it was interrupted, a read of its own (which may join
 * another); or, as {@link afterEnd} says, busy, a regroup, or its end as it is.
 */
const joined = <R>(
  outcome: Readonly<SharedOutcome>,
  again: {
    readonly read: SharedRead
    readonly compute: Effect.Effect<SharedAnswer, SharedReadFailed, R>
    readonly options: SharedReadOptions
  }
): Effect.Effect<SharedReadAnswer, SharedReadFailed | SharedReadBusy, R> => {
  const { read, compute, options } = again
  const regroup =
    (options.round ?? 'first') === 'first'
      ? answerShared(read, compute, { ...options, round: 'regrouped' })
      : undefined
  if (outcome === undefined) return answerShared(read, compute, options)
  return Exit.match(outcome, {
    onFailure: (cause) => regroup ?? Effect.failCause(cause),
    onSuccess: ({ answer, left, ended }) => {
      if (left) return answerShared(read, compute, options)
      if (answer !== undefined) return handedOn(answer, compute)
      return afterEnd(ended, compute, regroup)
    },
  })
}

/** The text of the answer joined, written now; a text that cannot be written is computed again. */
const handedOn = <R>(
  answer: () => Promise<string>,
  compute: Effect.Effect<SharedAnswer, SharedReadFailed, R>
): Effect.Effect<SharedReadAnswer, SharedReadFailed, R> =>
  Effect.tryPromise({ try: answer, catch: (cause) => new SharedReadFailed({ cause }) }).pipe(
    Effect.map((text): SharedReadAnswer => ({ from: 'joined', answer: text })),
    Effect.tapCause((cause) =>
      Effect.logWarning(
        '[shared reads] the answer joined could not be written; reading alone',
        cause
      )
    ),
    // effect-swallow: logged above; the reader is answered by her own computation instead.
    Effect.catch(() => own(compute))
  )
