/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { classifyDriverFailure, collectCauseChain, readSqlState } from './driver-failure'

/**
 * A request the engine could not turn into one statement for its size: the
 * database refused the statement it was given (an expression nested too deep,
 * too many terms or bound values), or the engine's own walk of the request ran
 * out of depth first. Both are about what the CALLER asked, never a fault of
 * the server, so the request is answered `400` naming no part of the statement.
 *
 * The records list bounds every parameter a reader writes, and within those
 * bounds no request reaches either limit: this is the floor under
 * the bounds, for a road that reads a parameter the bounds do not cover.
 */

/**
 * PostgreSQL's program limits a statement built from a request can reach:
 * `statement_too_complex` (`stack depth limit exceeded`) and
 * `too_many_arguments`. The rest of class `54` (an index row too wide, too
 * many columns) is about a write or a table, and stays where it was.
 */
const POSTGRES_STATEMENT_TOO_LARGE: ReadonlySet<string> = new Set(['54001', '54023'])

/**
 * SQLite's words for a statement over its limits. They come with SQLite's
 * generic error code, so only the words tell them apart (measured on
 * `bun:sqlite`: `Expression tree is too large (maximum depth 1000)`).
 */
const SQLITE_STATEMENT_TOO_LARGE =
  /expression tree is too large|too many sql variables|too many terms in compound select|parser stack overflow|string or blob too big/i

/** The engine's own walk of a request ran out of depth (`RangeError`). */
const CALL_STACK_EXCEEDED = /maximum call stack size exceeded/i

const messageOf = (node: { readonly message?: unknown }): string =>
  typeof node.message === 'string' ? node.message : ''

/** Whether a database driver's error node names a statement over its limits, on either engine. */
const namesStatementLimit = (node: Parameters<typeof readSqlState>[0]): boolean => {
  const sqlState = readSqlState(node)
  return sqlState === undefined
    ? SQLITE_STATEMENT_TOO_LARGE.test(messageOf(node))
    : POSTGRES_STATEMENT_TOO_LARGE.has(sqlState)
}

/**
 * Whether `error`, or anything in its `cause` chain, is a request refused for
 * its size: a PostgreSQL program limit or a SQLite statement limit (a failure
 * the driver raised, as {@link classifyDriverFailure} reads it), or a
 * `RangeError` from a walk that ran out of depth.
 */
export const isStatementTooLarge = (error: unknown): boolean => {
  const chain = collectCauseChain(error)
  if (
    chain.some((node) => node.name === 'RangeError' && CALL_STACK_EXCEEDED.test(messageOf(node)))
  ) {
    return true
  }
  return classifyDriverFailure(error).origin === 'operator' && chain.some(namesStatementLimit)
}
