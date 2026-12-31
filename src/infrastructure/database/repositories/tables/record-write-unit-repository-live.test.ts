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
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Cause, Context, Data, Effect, Exit, Layer } from 'effect'
import { AfterCommit, afterCommit } from '@/application/ports/contracts/after-commit'
import {
  NO_WRITE_CONTEXT,
  WriteContext,
  type WriteContextShape,
} from '@/application/ports/services/write-context'
import { isAnsweredRollback } from '@/domain/errors/answered-before-commit-error'
import { dialectOf, type DatabaseService } from '@/infrastructure/database/drizzle/layer'
import { makeSerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import { InTransactionBody } from '@/infrastructure/database/drizzle/transaction-body-guard'
import { withTransaction } from '@/infrastructure/database/transaction'
import { runInOneTransaction } from './record-write-unit-repository-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { SerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'

/**
 * The unit a form submission is written in, pinned on a real SQLite file: the
 * writes of its body — each opening its own savepoint, as a record create does
 * — are kept together or not at all, and the work they defer runs only once
 * the whole committed, in the order it was deferred.
 */

const rows = sqliteTable('rows', {
  id: integer('id').primaryKey(),
  body: text('body').notNull().unique(),
})

/** A write port standing in for the record repositories: bound to whatever handle it is given. */
class Rows extends Context.Service<
  Rows,
  { readonly add: (body: string) => Effect.Effect<void, WriteRefused> }
>()('test/Rows') {}

class WriteRefused extends Data.TaggedError('WriteRefused')<{ readonly cause: unknown }> {}
class InjectedFailure extends Data.TaggedError('InjectedFailure')<{ readonly step: number }> {}

/** {@link Rows} over `database`: each write in a transaction of its own, a savepoint inside a unit. */
const rowsOver = (database: DatabaseService) =>
  Layer.succeed(Rows, {
    add: (body) =>
      withTransaction(
        database.client,
        (tx) =>
          Effect.tryPromise({
            try: () =>
              (tx as unknown as SerializedSqliteClient)
                .insert(rows)
                .values({ body })
                .then(() => undefined),
            catch: (cause) => new WriteRefused({ cause }),
          }),
        (cause) => (cause instanceof WriteRefused ? cause : new WriteRefused({ cause }))
      ),
  })

/** A submission's three writes, each deferring its side effect, failing after `failAfter` of them. */
const submission = (log: string[], failAfter?: number) =>
  Effect.gen(function* () {
    const store = yield* Rows
    const steps = ['ledger', 'record', 'child'] as const
    yield* Effect.forEach(
      steps,
      (step, index) =>
        Effect.gen(function* () {
          yield* store.add(step)
          yield* afterCommit(Effect.sync(() => void log.push(`after ${step}`)))
          if (failAfter === index + 1) return yield* new InjectedFailure({ step: index + 1 })
        }),
      { discard: true }
    )
    return 'written'
  })

/** A write context whose request a test answers when it chooses. */
const answerable = () => {
  const facts: { answered: boolean; stops: number } = { answered: false, stops: 0 }
  const context: WriteContextShape = {
    ...NO_WRITE_CONTEXT,
    answered: {
      instead: () =>
        facts.answered
          ? { method: 'POST', route: '/api/forms/f/submissions', status: 504 }
          : undefined,
      noteStopped: () => {
        facts.stops += 1
        return facts.stops === 1
      },
      stopped: () => facts.stops > 0,
    },
  }
  return { context, answer: () => void (facts.answered = true), facts }
}

describe('runInOneTransaction', () => {
  let dir = ''
  let client: BunSqlite | undefined
  let db: SerializedSqliteClient | undefined

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sovrium-unit-'))
    client = new BunSqlite(join(dir, 'app.db'), { create: true })
    client.run('PRAGMA journal_mode = WAL')
    client.run('CREATE TABLE rows (id INTEGER PRIMARY KEY, body TEXT NOT NULL UNIQUE)')
    db = makeSerializedSqliteClient(client, { logQuery: () => undefined })
  })

  afterEach(() => {
    client?.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const database = (): DatabaseService => ({
    client: db as unknown as PortableDb,
    dialect: dialectOf('sqlite'),
  })
  const stored = async (): Promise<readonly string[]> =>
    (await db!.select().from(rows).orderBy(asc(rows.body))).map((row) => row.body)

  const unit =
    (author?: string) =>
    <A, E, R>(body: Effect.Effect<A, E, R>) =>
      runInOneTransaction(database(), rowsOver)(author, body)

  test('every write is kept and the deferred work runs after the commit, in order', async () => {
    const log: string[] = []
    const value = await Effect.runPromise(
      unit()(submission(log)).pipe(Effect.provide(rowsOver(database())))
    )
    expect(value).toBe('written')
    expect(await stored()).toEqual(['child', 'ledger', 'record'])
    expect(log).toEqual(['after ledger', 'after record', 'after child'])
  })

  for (const failAfter of [1, 2, 3]) {
    test(`a failure after write ${String(failAfter)} keeps nothing and starts nothing`, async () => {
      const log: string[] = []
      const exit = await Effect.runPromiseExit(
        unit()(submission(log, failAfter)).pipe(Effect.provide(rowsOver(database())))
      )
      expect(Exit.isFailure(exit)).toBe(true)
      expect(JSON.stringify(exit)).toContain('InjectedFailure')
      expect(await stored()).toEqual([])
      expect(log).toEqual([])
    })
  }

  test('a write the database refuses rolls back the writes before it', async () => {
    client!.run(`INSERT INTO rows (body) VALUES ('child')`)
    const log: string[] = []
    const exit = await Effect.runPromiseExit(
      unit()(submission(log)).pipe(Effect.provide(rowsOver(database())))
    )
    expect(JSON.stringify(exit)).toContain('WriteRefused')
    expect(await stored()).toEqual(['child'])
    expect(log).toEqual([])
  })

  test('deferred work runs outside the transaction body, with deferring switched off', async () => {
    const seen: string[] = []
    const work = Effect.gen(function* () {
      seen.push(`in body: ${String(yield* InTransactionBody)}`)
      // Work deferred by deferred work runs at once: the unit is over.
      yield* afterCommit(Effect.sync(() => void seen.push('nested ran')))
      seen.push('after nested')
    })
    await Effect.runPromise(unit()(afterCommit(work)).pipe(Effect.provide(rowsOver(database()))))
    expect(seen).toEqual(['in body: false', 'nested ran', 'after nested'])
  })

  test('outside a unit, deferred work runs at once', async () => {
    const seen: string[] = []
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* afterCommit(Effect.sync(() => void seen.push('ran')))
        seen.push(`then ${String((yield* AfterCommit) !== undefined)}`)
      })
    )
    expect(seen).toEqual(['ran', 'then true'])
  })

  describe("a request answered in its handler's place", () => {
    test('answered before the commit, the unit rolls back and nothing it deferred runs', async () => {
      const log: string[] = []
      const request = answerable()
      const body = Effect.andThen(
        submission(log),
        Effect.sync(() => request.answer())
      )
      const exit = await Effect.runPromiseExit(
        unit()(body).pipe(
          Effect.provide(rowsOver(database())),
          Effect.provideService(WriteContext, request.context)
        )
      )
      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit)) expect(isAnsweredRollback(Cause.squash(exit.cause))).toBe(true)
      expect(await stored()).toEqual([])
      expect(log).toEqual([])
      expect(request.facts.stops).toBe(1)
    })

    test('answered once the unit committed, every write is kept and its work runs', async () => {
      const log: string[] = []
      const request = answerable()
      const body = Effect.tap(submission(log), afterCommit(Effect.sync(() => request.answer())))
      const value = await Effect.runPromise(
        unit()(body).pipe(
          Effect.provide(rowsOver(database())),
          Effect.provideService(WriteContext, request.context)
        )
      )
      expect(value).toBe('written')
      expect(await stored()).toEqual(['child', 'ledger', 'record'])
      expect(log).toEqual(['after ledger', 'after record', 'after child'])
      expect(request.facts.stops).toBe(0)
    })
  })
})
