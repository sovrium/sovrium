/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { collectCauseChain, readSqlState } from './driver-failure'

/**
 * Why the engine stopped a statement of a request: its reader left (`left`),
 * or the request outlived its deadline (`deadline`).
 */
export type StatementStopReason = 'left' | 'deadline'

/**
 * A statement the engine never sent, because its request was already
 * abandoned when its turn came: the reader had left, or the deadline had
 * passed. Nothing reached the database.
 */
export class StatementStoppedError extends Error {
  override readonly name = 'StatementStoppedError'
  constructor(readonly reason: StatementStopReason) {
    super(
      reason === 'left'
        ? 'The statement was not sent: its reader had left.'
        : 'The statement was not sent: its request had outlived its deadline.'
    )
  }
}

/** PostgreSQL's `query_canceled`: a statement timeout, or a cancel request. */
const POSTGRES_QUERY_CANCELED = '57014'

/** The driver's own code for a query it cancelled (`bun:sql`). */
const DRIVER_QUERY_CANCELLED = 'ERR_POSTGRES_QUERY_CANCELLED'

/** The words PostgreSQL stops a statement with when `statement_timeout` fires. */
const STATEMENT_TIMEOUT_WORDS = /statement timeout/i

const messageOf = (node: { readonly message?: unknown }): string =>
  typeof node.message === 'string' ? node.message : ''

/**
 * Whether `error`, or anything in its `cause` chain, is a statement the
 * database or the engine stopped before it finished: PostgreSQL's
 * `query_canceled` (`57014`, a statement timeout or a cancel request), the
 * driver's own cancellation, or a statement the engine never sent
 * ({@link StatementStoppedError}). A request whose statement was stopped is
 * answered like a request past its deadline, never as a server fault.
 */
export const isStatementStopped = (error: unknown): boolean =>
  collectCauseChain(error).some(
    (node) =>
      node.name === 'StatementStoppedError' ||
      node.code === DRIVER_QUERY_CANCELLED ||
      readSqlState(node) === POSTGRES_QUERY_CANCELED
  )

/**
 * Whether `error`, or anything in its `cause` chain, is PostgreSQL's own
 * `query_canceled` (`57014`): its `statement_timeout`, or a cancel request,
 * whatever the server's language. Who asked for the cancel tells the two apart.
 */
export const isQueryCanceledByDatabase = (error: unknown): boolean =>
  collectCauseChain(error).some((node) => readSqlState(node) === POSTGRES_QUERY_CANCELED)

/**
 * Whether `error` is a statement PostgreSQL stopped because it ran longer than
 * `statement_timeout`: `57014` with the timeout's own words (a cancel request
 * carries the same code and other words).
 */
export const isStatementTimeout = (error: unknown): boolean =>
  collectCauseChain(error).some(
    (node) =>
      readSqlState(node) === POSTGRES_QUERY_CANCELED &&
      STATEMENT_TIMEOUT_WORDS.test(messageOf(node))
  )
