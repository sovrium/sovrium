/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The statements the write gate asks about (`own-write-admission.ts`).
 *
 * Only rows of the app's own tables are kept, and a write that changes one
 * always names a table outside the engine's own (`mayChangeKeptRows`). A
 * statement is let through unasked when it plainly reads, when it only steers
 * the session or a transaction, or when every table it writes is one of the
 * engine's that no kept answer reads: the sign-in library's schema and the
 * engine's own bookkeeping ({@link ENGINE_ONLY_TABLES}). Anything else is
 * asked: an unknown statement waits rather than slips by.
 */

const LEADING_COMMENTS = /^(?:\s+|--[^\n]*\n|\/\*[\s\S]*?\*\/)*/

/** Statements that steer a session or a transaction and change no row. */
const STEERS =
  /^(begin|start|commit|end|rollback|abort|savepoint|release|set|reset|show|listen|unlisten|notify|discard|deallocate|close|fetch|move|explain|checkpoint)\b/i

/** Statements that read, unless a data-changing word says otherwise. */
const READS = /^(select|with|values|table)\b/i

/** Statements that change rows, or read: the ones whose tables can be told from their text. */
const WRITES_ROWS = /^(insert|update|delete|merge|select|with|values|table)\b/i

/** Words that change rows inside a statement that otherwise reads. */
const CHANGES_ROWS = /\b(insert|update|delete|merge|into)\b/i

/** `FOR UPDATE` locks and `DO UPDATE` branches: an `update` that names no table of its own. */
const NAMELESS_UPDATE = /\b(for(\s+no\s+key)?|do)\s+update\b/gi

const NAME = '(?:"[^"]+"|[a-z_][\\w$]*)'

/**
 * Each table a statement writes: the name after `INSERT INTO`, `UPDATE`,
 * `DELETE FROM`, `MERGE INTO`, as its schema (when it names one) and its table.
 */
const WRITE_TARGET = new RegExp(
  `\\b(?:insert\\s+into|delete\\s+from(?:\\s+only)?|merge\\s+into(?:\\s+only)?|update(?:\\s+only)?)` +
    `\\s+(${NAME})(?:\\s*\\.\\s*(${NAME}))?`,
  'gi'
)

/**
 * The engine's own tables that no kept answer reads, by schema: the whole of
 * the sign-in library's schema and of the migration ledger's, and, in the
 * engine's schema, the marks it keeps of what a person merely looked at. A
 * table of the engine's schema that is not named here is asked like an app
 * table. An app's own table is never written with a schema, so it is never
 * one of these, whatever its name.
 */
export const ENGINE_ONLY_TABLES: Readonly<Record<string, ReadonlySet<string> | 'all'>> = {
  auth: 'all',
  drizzle: 'all',
  system: new Set([
    'analytics_events',
    'user_presence',
    'user_recent_items',
    'read_state',
    'comment_read_state',
  ]),
}

const unquoted = (name: string): string =>
  name.startsWith('"') ? name.slice(1, -1) : name.toLowerCase()

/** Whether a table written as `schema`.`table` is one of {@link ENGINE_ONLY_TABLES}. */
const isEngineOnly = (schema: string | undefined, table: string | undefined): boolean => {
  if (schema === undefined || table === undefined) return false
  const tables = Object.hasOwn(ENGINE_ONLY_TABLES, unquoted(schema))
    ? ENGINE_ONLY_TABLES[unquoted(schema)]
    : undefined
  return tables === 'all' || (tables !== undefined && tables.has(unquoted(table)))
}

/**
 * Whether `statement` may change a row a server keeps an answer about, judged
 * from its text and conservatively: `false` only for a statement that plainly
 * reads, steers its session, or writes none but {@link ENGINE_ONLY_TABLES}.
 */
export const mayChangeKeptRows = (statement: string): boolean => {
  const text = statement.replace(LEADING_COMMENTS, '')
  if (STEERS.test(text)) return false
  const named = text.replace(NAMELESS_UPDATE, ' ')
  if (READS.test(text) && !CHANGES_ROWS.test(named)) return false
  const targets = [...named.matchAll(WRITE_TARGET)]
  return !(
    WRITES_ROWS.test(text) &&
    targets.length > 0 &&
    targets.every((target) =>
      isEngineOnly(target[2] === undefined ? undefined : target[1], target[2])
    )
  )
}
