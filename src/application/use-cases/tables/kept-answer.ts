/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A read answered from memory when nothing it read has changed, and read live
 * otherwise: the one program that consults the kept answers.
 *
 * ## The key
 *
 * An answer is kept under everything it depends on: the app's config digest,
 * who it was computed for (the permission fingerprint, computed on every
 * request), the read itself, and the write generation of every table of its
 * read set. Nothing is flushed. A write moves a generation, a lost grant
 * changes the fingerprint, a reload changes the digest: the next key differs
 * and the old answer is never asked for again.
 *
 * ## The order that makes a kept answer safe
 *
 * 1. The process first catches up with what OTHER processes committed
 *    (`ForeignWrites`). If it cannot tell, the read is live and nothing is kept.
 * 2. The generations of the read set are taken BEFORE the read's first
 *    statement, and the answer is kept under those. A write that commits while
 *    the read runs moves a generation past the one the answer is kept under:
 *    the entry can only miss, never hide the write.
 * 3. The read set is the tables the read names plus their schema closure
 *    (`answer-read-set-service.ts`), so a write that changes any value the
 *    answer carries moves the generation of at least one of its entries. An
 *    answer whose values a generation cannot follow (an outside source, a
 *    computed view, the clock, the user directory) is never kept.
 *
 * ## A floor
 *
 * A read may carry, per table, the generation its answer must be at least as
 * fresh as (what a write's receipt gave its writer). A floor this process has
 * not reached for a table of the read set is read live and not kept, so a
 * later reader without the floor is never served the older answer from it.
 *
 * ## A failure of the store is a live read
 *
 * A lookup or a store that fails is logged with its cause and the read is
 * made live: the reader never gets an error from the memory.
 */

import { Effect, Option, Ref } from 'effect'
import { ForeignWrites } from '@/application/ports/services/foreign-writes'
import {
  ReadSetCache,
  type KeptPageRead,
  type KeptRowsCodec,
} from '@/application/ports/services/read-set-cache'
import {
  readComparesWithTheClock,
  readSetClosureOf,
  unkeepableReasonOf,
  type ReadSetApp,
} from '@/domain/models/app/tables/answer-read-set-service'
import { logError } from '@/infrastructure/logging'

/** One read whose answer may be kept. */
export interface KeptRead {
  /** The app's name: what its write generations are counted under. */
  readonly appName: string
  /** The app as decoded: what the read set's closure is computed from. */
  readonly app: ReadSetApp
  /** The read as asked, whole: its address and every parameter that shapes the answer. */
  readonly readKey: string
  /** Who the answer is computed for (`permission-fingerprint.ts`). */
  readonly fingerprint: string
  /** The tables the read names; their schema closure is added here. */
  readonly tables: readonly string[]
  /** For each table, the generation the answer must be at least as fresh as. */
  readonly floor?: ReadonlyMap<string, number>
}

/** What a live read answered, and whether that answer may be kept. */
export interface LiveAnswer {
  readonly answer: string
  /** `false` for an answer that says nothing lasting (a failure of the server). */
  readonly keep: boolean
}

/** An answer, and where it came from. */
export interface KeptAnswer {
  readonly answer: string
  readonly from: 'memory' | 'live'
}

const live = (answer: LiveAnswer): KeptAnswer => ({ answer: answer.answer, from: 'live' })

/**
 * Whether an answer to `read` may be kept at all, from the config and the read
 * as asked: its read set holds only tables a write generation follows, and the
 * read itself compares nothing with the clock (nor with a day or an instant,
 * which is what a relative date reaches the server as).
 */
export const mayKeep = (read: Pick<KeptRead, 'app' | 'readKey' | 'tables'>): boolean =>
  !readComparesWithTheClock(decoded(read.readKey)) &&
  unkeepableReasonOf(read.app, readSetClosureOf(read.app, read.tables)) === undefined

/** A read key with its percent-escapes read back, or as it is when they do not decode. */
const decoded = (readKey: string): string => {
  try {
    return decodeURIComponent(readKey)
  } catch {
    return readKey
  }
}

/** The key of `read` under the generations taken before it ran. */
export const keptAnswerKeyOf = (
  configChecksum: string,
  read: Pick<KeptRead, 'readKey' | 'fingerprint'>,
  generations: readonly (readonly [table: string, generation: number])[]
): string => JSON.stringify([configChecksum, read.fingerprint, read.readKey, generations])

/** Whether a floor names a table of the read set this process has not reached. */
const floorUnmet = (
  floor: ReadonlyMap<string, number> | undefined,
  generations: readonly (readonly [string, number])[]
): boolean =>
  floor !== undefined &&
  generations.some(([table, generation]) => (floor.get(table) ?? 0) > generation)

/** A store failure, logged with its cause and answered as nothing kept. */
const orLive = <A, E>(what: string, effect: Effect.Effect<A, E>): Effect.Effect<A | undefined> =>
  effect.pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError(`[read-set cache] ${what} failed; reading live`, cause))
    ),
    // effect-swallow: the memory is an optimisation: a lookup or a store that fails is a live read, never an error for the reader.
    Effect.orElseSucceed(() => undefined)
  )

/**
 * `read`'s answer: from memory when it is kept under the generations its read
 * set has now, else `compute`d live and kept under the generations taken
 * before it ran. Reads live, and keeps nothing, whenever the answer may not be
 * kept ({@link mayKeep}), the process cannot vouch for what other processes
 * wrote, or the read's floor is not reached.
 */
export const answerKept = <E, R>(
  read: KeptRead,
  compute: Effect.Effect<LiveAnswer, E, R>
): Effect.Effect<KeptAnswer, E, R> =>
  Effect.gen(function* () {
    const cache = yield* ReadSetCache
    if (!cache.keeps || !mayKeep(read)) return live(yield* compute)
    // 1. What other processes committed moves the generations first.
    if ((yield* (yield* ForeignWrites).catchUp) !== 'current') return live(yield* compute)
    // 2. The generations are taken before the read's first statement.
    const generations = readSetClosureOf(read.app, read.tables)
      .toSorted()
      .map((table) => [table, cache.generationOf(read.appName, table)] as const)
    if (floorUnmet(read.floor, generations)) return live(yield* compute)
    const key = keptAnswerKeyOf(cache.configChecksumOf(read.app), read, generations)
    const kept = yield* orLive('a lookup', cache.lookup(key, read.tables[0] ?? ''))
    if (kept !== undefined) return { answer: kept, from: 'memory' } satisfies KeptAnswer
    const computed = yield* compute
    if (computed.keep) yield* orLive('a store', cache.store(key, computed.answer))
    return live(computed)
  }).pipe(Effect.withSpan('tables.answer-kept'))

/** The arguments of a read as text, or `undefined` when one of them is not plain data. */
const argsText = (args: readonly unknown[]): string | undefined => {
  const plain = (value: unknown): boolean =>
    value === null ||
    ['string', 'number', 'boolean', 'undefined'].includes(typeof value) ||
    (Array.isArray(value) && value.every(plain)) ||
    (typeof value === 'object' &&
      Object.getPrototypeOf(value) === Object.prototype &&
      Object.values(value as object).every(plain))
  return args.every(plain) ? JSON.stringify(args) : undefined
}

/**
 * The rows a page's drawing reads of one table, from memory when nothing they
 * read has changed. The rows depend on the read's arguments alone (the row
 * rule projected for the reader and her lookup masks are among them), so the
 * key is those arguments whole, beside who the page is drawn for; what she may
 * see of them is decided by the page after the read, on a hit as on a miss.
 * A read whose arguments are not plain data is made live.
 */
export const keptPageRows = <A, E, R>(
  read: KeptPageRead,
  rows: Effect.Effect<A, E, R>,
  codec: KeptRowsCodec
): Effect.Effect<A, E, R> =>
  Effect.gen(function* () {
    const args = argsText(read.args)
    const kept: KeptRead | undefined =
      args === undefined
        ? undefined
        : {
            appName: read.app.name,
            app: read.app as ReadSetApp,
            readKey: `page:${read.method}:${read.tableName}:${args}`,
            fingerprint: JSON.stringify(read.reader),
            tables: [read.tableName],
          }
    // Nothing is encoded for rows that cannot be kept.
    if (kept === undefined || !(yield* ReadSetCache).keeps || !mayKeep(kept)) return yield* rows
    const ran = yield* Ref.make<Option.Option<A>>(Option.none())
    const { answer } = yield* answerKept(
      kept,
      Effect.flatMap(rows, (value) =>
        Effect.as(Ref.set(ran, Option.some(value)), { answer: codec.encode(value), keep: true })
      )
    )
    // The rows just read are handed back as they are; kept ones are read back.
    return Option.getOrElse(yield* Ref.get(ran), () => codec.decode(answer) as A)
  }).pipe(Effect.withSpan('tables.kept-page-rows'))
