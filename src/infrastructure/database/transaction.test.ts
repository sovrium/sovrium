/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database as BunSqlite } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { asc } from 'drizzle-orm'
import { blob, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Cause, Effect, Exit, Fiber, Tracer } from 'effect'
import { makeSerializedSqliteClient } from './drizzle/sqlite-serialized-client'
import { withPromiseTransaction, withTransaction } from './transaction'
import type { PortableDb } from './drizzle/db'
import type { SerializedSqliteClient } from './drizzle/sqlite-serialized-client'

/**
 * A stand-in for the Drizzle client that reproduces the ONE property of
 * `transaction()` this seam depends on: it takes a callback returning a
 * promise, and it rolls back — here, records a rollback — when that promise
 * rejects, re-raising the rejection to its own caller.
 */
const fakeDb = (log: string[]): Readonly<PortableDb> =>
  ({
    transaction: async (callback: (tx: unknown) => Promise<unknown>): Promise<unknown> => {
      log.push('BEGIN')
      try {
        const value = await callback({ fake: true })
        log.push('COMMIT')
        return value
      } catch (error) {
        log.push('ROLLBACK')
        throw error
      }
    },
  }) as unknown as Readonly<PortableDb>

class TypedFailure extends Error {
  readonly _tag = 'TypedFailure'
}

const tag = (error: unknown): unknown => error

describe('withTransaction', () => {
  test('returns the body value and commits', async () => {
    const log: string[] = []
    const result = await Effect.runPromise(
      withTransaction(fakeDb(log), () => Effect.succeed(42), tag)
    )
    expect(result).toBe(42)
    expect(log).toEqual(['BEGIN', 'COMMIT'])
  })

  test('a typed body failure rolls back and reaches the mapper with its identity intact', async () => {
    const log: string[] = []
    const failure = new TypedFailure('boom')
    const exit = await Effect.runPromiseExit(
      withTransaction(fakeDb(log), () => Effect.fail(failure), tag)
    )
    expect(Exit.isFailure(exit)).toBe(true)
    // Identity, not a FiberFailure wrapper — this is what every
    // `instanceof DatabaseError` check in table-queries/statement/error-handling.ts relies on.
    expect(Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined).toBe(failure)
    expect(log).toEqual(['BEGIN', 'ROLLBACK'])
  })

  test('Effect.runPromise rejects with the typed failure itself', async () => {
    // In Effect 4 `runPromise` is `runPromiseWith(Context.empty())`, which
    // throws `causeSquash(cause)`: the typed failure itself, so an `instanceof`
    // check on it holds. If this ever fails, the seam has to squash the cause
    // by hand.
    const failure = new TypedFailure('squashed')
    const thrown = await Effect.runPromise(Effect.fail(failure)).then(
      () => undefined,
      (error: unknown) => error
    )
    expect(thrown).toBe(failure)
  })

  test('the body runs on the CALLER services, so the parent span is visible inside', async () => {
    // The mechanism the whole seam rests on: `Effect.context()` captures the
    // calling fiber's WHOLE context, and `Tracer.ParentSpan` is a Context
    // service — so the transaction body sees the caller's span instead of
    // starting from `Context.empty()` the way a bare `Effect.runPromise` would.
    const log: string[] = []
    const parent = Tracer.externalSpan({ spanId: 'span-1', traceId: 'trace-1', sampled: true })
    const seen = await Effect.runPromise(
      withTransaction(
        fakeDb(log),
        () => Effect.map(Effect.service(Tracer.ParentSpan), (span) => span.spanId),
        tag
      ).pipe(Effect.provideService(Tracer.ParentSpan, parent))
    )
    expect(seen).toBe('span-1')
    expect(log).toEqual(['BEGIN', 'COMMIT'])
  })

  test('interrupting the caller rolls the transaction back', async () => {
    // Without the AbortSignal this hangs forever: the inner root fiber of an
    // `Effect.runPromise` is unreachable from the outer one, so an aborted
    // request would leave the transaction open.
    const log: string[] = []
    const fiber = Effect.runFork(withTransaction(fakeDb(log), () => Effect.never, tag))
    await Effect.runPromise(Effect.sleep('10 millis'))
    await Effect.runPromise(Fiber.interrupt(fiber))
    await Effect.runPromise(Effect.sleep('10 millis'))
    expect(log).toEqual(['BEGIN', 'ROLLBACK'])
  })
})

/**
 * The same seam on a REAL SQLite file, through the runtime client
 * (`sqlite-serialized-client.ts`). The stock `bun-sqlite` client commits an
 * async body at its first `await`; these pin that a body is all-or-nothing and
 * that, on the one shared connection, nobody else's statement lands inside it.
 */
describe('withTransaction on SQLite', () => {
  const notes = sqliteTable('notes', {
    id: integer('id').primaryKey(),
    body: text('body').notNull().unique(),
  })
  let dir = ''
  let client: BunSqlite | undefined
  let db: SerializedSqliteClient | undefined

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sovrium-tx-'))
    client = new BunSqlite(join(dir, 'app.db'), { create: true })
    client.run('PRAGMA journal_mode = WAL')
    client.run('CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL UNIQUE)')
    db = makeSerializedSqliteClient(client, { logQuery: () => undefined })
  })

  afterEach(() => {
    client?.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const handle = (): Readonly<PortableDb> => db as unknown as Readonly<PortableDb>
  const insert = (tx: unknown, body: string) =>
    Effect.promise(() =>
      (tx as SerializedSqliteClient)
        .insert(notes)
        .values({ body })
        .then(() => undefined)
    )
  const stored = async (): Promise<readonly string[]> =>
    (await db!.select().from(notes).orderBy(asc(notes.body))).map((row) => row.body)

  test('a body that writes, awaits, writes and then fails keeps none of its writes', async () => {
    const exit = await Effect.runPromiseExit(
      withTransaction(
        handle(),
        (tx) =>
          Effect.gen(function* () {
            yield* insert(tx, 'first')
            yield* Effect.sleep('5 millis')
            yield* insert(tx, 'second')
            return yield* Effect.fail(new TypedFailure('late failure'))
          }),
        tag
      )
    )
    expect(Exit.isFailure(exit)).toBe(true)
    expect(await stored()).toEqual([])
  })

  test('a body that succeeds commits every write', async () => {
    await Effect.runPromise(
      withTransaction(
        handle(),
        (tx) =>
          Effect.gen(function* () {
            yield* insert(tx, 'first')
            yield* Effect.sleep('5 millis')
            yield* insert(tx, 'second')
          }),
        tag
      )
    )
    expect(await stored()).toEqual(['first', 'second'])
  })

  test('two transactions started together run one after the other', async () => {
    const failing = withTransaction(
      handle(),
      (tx) =>
        Effect.gen(function* () {
          yield* insert(tx, 'failing-1')
          yield* Effect.sleep('10 millis')
          return yield* Effect.fail(new TypedFailure('rolled back'))
        }),
      tag
    )
    const succeeding = withTransaction(
      handle(),
      (tx) =>
        Effect.gen(function* () {
          yield* insert(tx, 'kept-1')
          yield* Effect.sleep('10 millis')
          yield* insert(tx, 'kept-2')
        }),
      tag
    )
    const [first, second] = await Promise.all([
      Effect.runPromiseExit(failing),
      Effect.runPromiseExit(succeeding),
    ])
    // The failing one fails with ITS failure, never "cannot start a
    // transaction within a transaction"; the other one succeeds.
    expect(Exit.isFailure(first) ? Cause.squash(first.cause) : undefined).toBeInstanceOf(
      TypedFailure
    )
    expect(Exit.isSuccess(second)).toBe(true)
    // The rollback took only its own row.
    expect(await stored()).toEqual(['kept-1', 'kept-2'])
  })

  test('a plain write issued while a transaction is open survives its rollback', async () => {
    const order: string[] = []
    const transaction = Effect.runPromiseExit(
      withTransaction(
        handle(),
        (tx) =>
          Effect.gen(function* () {
            yield* insert(tx, 'inside')
            order.push('body wrote')
            yield* Effect.sleep('20 millis')
            order.push('body failing')
            return yield* Effect.fail(new TypedFailure('rolled back'))
          }),
        tag
      )
    )
    // Let the body open the transaction and write, then write OUTSIDE it.
    await Bun.sleep(5)
    const plain = db!
      .insert(notes)
      .values({ body: 'outside' })
      .then(() => order.push('plain write ran'))
    const [exit] = await Promise.all([transaction, plain])
    expect(Exit.isFailure(exit)).toBe(true)
    // The plain write waited for the transaction instead of joining it ...
    expect(order).toEqual(['body wrote', 'body failing', 'plain write ran'])
    // ... so the rollback removed the transaction's row and nothing else.
    expect(await stored()).toEqual(['outside'])
  })

  test('closing the connection while a transaction holds it strands no waiter', async () => {
    // What `resetDbCache` does to a dropped client: close its handle while a
    // transaction is open and other work is queued behind it.
    const paused = Promise.withResolvers<void>()
    const outcome = (work: PromiseLike<unknown>): Promise<string> =>
      Promise.resolve(work).then(
        () => 'resolved',
        () => 'rejected'
      )
    const held = outcome(
      db!.transaction(async (tx) => {
        await tx.insert(notes).values({ body: 'held' })
        await paused.promise
        await tx.insert(notes).values({ body: 'after close' })
      })
    )
    await Bun.sleep(5)
    const queuedStatement = outcome(db!.select().from(notes))
    const queuedTransaction = outcome(
      db!.transaction(async (tx) => {
        await tx.insert(notes).values({ body: 'queued' })
      })
    )
    client!.close()
    paused.resolve()
    const settled = await Promise.race([
      Promise.all([held, queuedStatement, queuedTransaction]),
      Bun.sleep(2000).then(() => 'hung'),
    ])
    // Each one fails on the closed handle; the held body's failure releases the
    // gate, so the queue drains instead of waiting forever.
    expect(settled).toEqual(['rejected', 'rejected', 'rejected'])
  })

  test('interrupting the caller rolls back and frees the connection', async () => {
    const fiber = Effect.runFork(
      withTransaction(handle(), (tx) => Effect.andThen(insert(tx, 'abandoned'), Effect.never), tag)
    )
    await Bun.sleep(10)
    await Effect.runPromise(Fiber.interrupt(fiber))
    await db!.insert(notes).values({ body: 'after' })
    expect(await stored()).toEqual(['after'])
  })
})

/**
 * The serialized client must decode column values exactly as the stock
 * `drizzle-orm/bun-sqlite` driver does. Drizzle decodes SQLite values in
 * dialect codecs, not in the columns, so a dialect built without them hands
 * back raw storage values — `0` for a date, `1` for a boolean, the JSON text, a
 * `Uint8Array` — with no type error anywhere.
 */
describe('the serialized SQLite client decodes column values', () => {
  const samples = sqliteTable('samples', {
    id: integer('id').primaryKey(),
    at: integer('at', { mode: 'timestamp_ms' }).notNull(),
    flag: integer('flag', { mode: 'boolean' }).notNull(),
    doc: text('doc', { mode: 'json' }).$type<{ readonly a: number }>().notNull(),
    bytes: blob('bytes', { mode: 'buffer' }).notNull(),
  })

  test('a timestamp, a boolean, a JSON text and a buffer blob round-trip to their JS types', async () => {
    const client = new BunSqlite(':memory:')
    try {
      client.run(
        'CREATE TABLE samples (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, flag INTEGER NOT NULL, doc TEXT NOT NULL, bytes BLOB NOT NULL)'
      )
      const db = makeSerializedSqliteClient(client, { logQuery: () => undefined })
      const at = new Date('2026-10-23T12:34:56.789Z')
      await db
        .insert(samples)
        .values({ at, flag: true, doc: { a: 1 }, bytes: Buffer.from([1, 2, 3]) })
      const [row] = await db.select().from(samples)

      expect(row?.at).toBeInstanceOf(Date)
      expect(row?.at.getTime()).toBe(at.getTime())
      expect(row?.flag).toBe(true)
      expect(row?.doc).toEqual({ a: 1 })
      expect(Buffer.isBuffer(row?.bytes)).toBe(true)
      expect([...(row?.bytes ?? [])]).toEqual([1, 2, 3])
    } finally {
      client.close()
    }
  })
})

describe('withPromiseTransaction', () => {
  test('returns what the Promise body resolves and commits', async () => {
    const log: string[] = []
    const result = await Effect.runPromise(
      withPromiseTransaction(fakeDb(log), async () => 'kept', tag)
    )
    expect(result).toBe('kept')
    expect(log).toEqual(['BEGIN', 'COMMIT'])
  })

  test('a rejection rolls back and reaches the mapper as itself', async () => {
    const log: string[] = []
    const rejection = Object.assign(new Error('duplicate key'), { code: '23505' })
    const mapped = await Effect.runPromise(
      Effect.flip(
        withPromiseTransaction(
          fakeDb(log),
          () => Promise.reject(rejection),
          (error) => ({ error })
        )
      )
    )
    expect(mapped.error).toBe(rejection)
    expect(log).toEqual(['BEGIN', 'ROLLBACK'])
  })
})
