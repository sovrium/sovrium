/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Database as BunSqlite, Statement } from 'bun:sqlite'

/** Whether `remainder` holds a statement, as SQLite's prepare reads it (white space, `;` and comments hold none). */
const holdsAStatement = (client: Readonly<BunSqlite>, remainder: string): boolean => {
  if (remainder.trim() === '') return false
  try {
    client.prepare(remainder).finalize()
    return true
  } catch (error) {
    // `Invalid SQL statement`: nothing but white space, semicolons and comments.
    return !(error instanceof RangeError)
  }
}

const PARAMETER = /^(?:\?\d*|[:@$][A-Za-z0-9_]+)/

/**
 * How much of `sql` the prepared statement covers. Bun's `toString()` is the
 * statement's EXPANDED text, where each parameter not yet bound reads `NULL`,
 * so the two are walked side by side and a parameter of `sql` is matched with
 * that `NULL`. `undefined` when they part anywhere else.
 */
const coveredLength = (sql: string, expanded: string): number | undefined => {
  let at = 0
  let read = 0
  while (read < expanded.length) {
    if (sql[at] === expanded[read]) {
      at += 1
      read += 1
      continue
    }
    const parameter = PARAMETER.exec(sql.slice(at))?.[0]
    if (parameter === undefined || !expanded.startsWith('NULL', read)) return undefined
    at += parameter.length
    read += 4
  }
  return at
}

/**
 * Prepare a text as ONE statement on SQLite: `prepare` compiles the first
 * statement only, so the text is refused (`undefined`, nothing run) when that
 * statement is not the start of the text or the rest of the text holds
 * another. A text holding a NUL is refused before it is prepared: SQLite
 * reads only up to the first one, so the statement would be shorter than the
 * text. A prepare that fails throws, as `prepare` does.
 */
export const prepareOneSqliteStatement = (
  client: Readonly<BunSqlite>,
  sql: string
): Statement | undefined => {
  if (sql.includes('\u0000')) return undefined
  const statement = client.prepare(sql)
  const own = coveredLength(sql, statement.toString())
  if (own !== undefined && !holdsAStatement(client, sql.slice(own))) return statement
  statement.finalize()
  return undefined
}
