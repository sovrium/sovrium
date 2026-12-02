/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The PostgreSQL table access method the operator names for every app table
 * the engine creates.
 *
 * Env var: DATABASE_TABLE_ACCESS_METHOD
 *
 * ## Why env and NOT AppSchema
 *
 * Where a table's rows are stored is a property of the server the operator
 * runs (OrioleDB installed or not), not of the business the app describes: the
 * same app moves between servers that do and do not provide a method. So it is
 * an operator setting, read at boot, and no shipped config carries it.
 *
 * ## What it changes
 *
 * Only the tables the engine CREATES (`CREATE TABLE … USING <method>`). A table
 * that already exists keeps the method it has: moving it would rewrite every
 * row under an exclusive lock, which is an act the operator schedules, not a
 * side effect of a boot. Unset (or blank) leaves the server's default. SQLite
 * has no table access methods and ignores it.
 */
export const TABLE_ACCESS_METHOD_ENV_VAR = 'DATABASE_TABLE_ACCESS_METHOD'

/**
 * The method named by an env snapshot, trimmed, or `undefined` when the
 * variable is absent or blank. Blank must mean unset: the E2E harness passes an
 * empty string to neutralise a value leaked from the parent shell.
 */
export const parseTableAccessMethod = (
  processEnv: Readonly<Record<string, string | undefined>>
): string | undefined => {
  const value = processEnv[TABLE_ACCESS_METHOD_ENV_VAR]?.trim()
  return value === undefined || value === '' ? undefined : value
}

/** The boot refusal for a method the server does not provide, naming the variable and the method. */
export const describeMissingTableAccessMethod = (method: string): string =>
  `${TABLE_ACCESS_METHOD_ENV_VAR} names the table access method "${method}", which this PostgreSQL server does not provide.`
