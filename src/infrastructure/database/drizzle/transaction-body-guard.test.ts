/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Cause, Effect, Exit } from 'effect'
import { withTransaction } from '../transaction'
import {
  InTransactionBody,
  refuseSharedDbInTransactionBody,
  SHARED_DB_IN_TRANSACTION_BODY,
} from './transaction-body-guard'
import type { PortableDb } from './db'

/** A Drizzle stand-in whose `transaction()` just runs the callback. */
const passThroughDb = {
  transaction: (callback: (tx: unknown) => Promise<unknown>): Promise<unknown> =>
    callback({ fake: true }),
} as unknown as Readonly<PortableDb>

const onSqlite = (): boolean => true
const onPostgres = (): boolean => false

/**
 * What a statement on the shared `db` does first: ask the guard. A throw inside
 * `Effect.sync` is a defect, which is how the refusal surfaces from a statement.
 */
const touchSharedDb = (isSqlite: () => boolean) =>
  Effect.sync(() => refuseSharedDbInTransactionBody(isSqlite))

const failureMessage = (exit: Exit.Exit<unknown, unknown>): string | undefined => {
  if (!Exit.isFailure(exit)) return undefined
  const error = Cause.squash(exit.cause)
  return error instanceof Error ? error.message : String(error)
}

describe('refuseSharedDbInTransactionBody', () => {
  test('lets the shared db serve code that runs outside any fiber', () => {
    expect(() => refuseSharedDbInTransactionBody(onSqlite)).not.toThrow()
  })

  test('lets the shared db serve a fiber that is not a transaction body', async () => {
    const exit = await Effect.runPromiseExit(touchSharedDb(onSqlite))
    expect(Exit.isSuccess(exit)).toBe(true)
  })

  test('refuses a transaction body on SQLite, naming the rule', async () => {
    const exit = await Effect.runPromiseExit(
      Effect.provideService(touchSharedDb(onSqlite), InTransactionBody, true)
    )
    expect(failureMessage(exit)).toBe(SHARED_DB_IN_TRANSACTION_BODY)
  })

  test('leaves a transaction body alone on PostgreSQL, where the statement completes', async () => {
    const exit = await Effect.runPromiseExit(
      Effect.provideService(touchSharedDb(onPostgres), InTransactionBody, true)
    )
    expect(Exit.isSuccess(exit)).toBe(true)
  })
})

describe('withTransaction marks its body', () => {
  test('a body reaching the shared db on SQLite fails at once instead of waiting forever', async () => {
    const exit = await Effect.runPromiseExit(
      withTransaction(
        passThroughDb,
        () => touchSharedDb(onSqlite),
        (error) => error
      )
    )
    expect(failureMessage(exit)).toBe(SHARED_DB_IN_TRANSACTION_BODY)
  })

  test('the mark covers fibers the body forks, and ends with the body', async () => {
    const exit = await Effect.runPromiseExit(
      withTransaction(
        passThroughDb,
        () => Effect.forEach([1, 2], () => touchSharedDb(onSqlite), { concurrency: 2 }),
        (error) => error
      )
    )
    expect(failureMessage(exit)).toBe(SHARED_DB_IN_TRANSACTION_BODY)

    const after = await Effect.runPromiseExit(
      Effect.andThen(
        withTransaction(
          passThroughDb,
          () => Effect.void,
          (error) => error
        ),
        touchSharedDb(onSqlite)
      )
    )
    expect(Exit.isSuccess(after)).toBe(true)
  })
})
