/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How a refusal of a database function's call reads, from the SQLSTATE the
 * database answered: what the route tells the caller, never the database's
 * own words (a raised exception's message aside, which is the operator's).
 */

/** Why a call was refused, as the route answers it. */
export type FunctionCallRefusal =
  'out-of-reach' | 'write' | 'raised' | 'invalid-argument' | 'timeout' | 'busy' | 'failed'

/** A privilege the role does not hold. */
const PRIVILEGE = '42501'

/** No relation, no column, no privilege, no function by that name: outside the role's reach. */
const OUT_OF_REACH: ReadonlySet<string> = new Set(['42P01', '42703', PRIVILEGE, '42883'])

/** A write refused by the read-only transaction, or by PL/pgSQL in a function that is not volatile. */
const WRITE: ReadonlySet<string> = new Set(['25006', '0A000'])

/** The statement timeout's cancellation. */
const STATEMENT_TIMEOUT = '57014'

/** An exception the body raised. */
const RAISED = 'P0001'

/**
 * A privilege refusal naming a VIEW: every view a function role reaches is a
 * view of its context, on which it holds SELECT, so a refusal there is a
 * write (PostgreSQL checks a write to a view as it rewrites it into its
 * table, before the read-only transaction is consulted).
 */
const WRITE_TO_A_VIEW = /^permission denied for view /

/** The refusal a call's SQLSTATE (and, for a privilege, its message) stands for. */
export const functionCallRefusalOf = (
  sqlState: string | undefined,
  message = ''
): FunctionCallRefusal => {
  if (sqlState === undefined) return 'failed'
  if (sqlState === STATEMENT_TIMEOUT) return 'timeout'
  if (sqlState === RAISED) return 'raised'
  if (sqlState === PRIVILEGE && WRITE_TO_A_VIEW.test(message)) return 'write'
  if (OUT_OF_REACH.has(sqlState)) return 'out-of-reach'
  if (WRITE.has(sqlState)) return 'write'
  return 'failed'
}

/** Whether a SQLSTATE is a data exception: a value its type does not take. */
export const isDataException = (sqlState: string | undefined): boolean =>
  sqlState?.startsWith('22') === true

/** The longest raised message a caller is told. */
export const RAISED_MESSAGE_MAX = 500

/** A JSON type, whose argument is passed as its JSON text. */
const JSON_TYPE = /^jsonb?$/i

/** An array type: a type name followed by one or more `[]`. */
const ARRAY_SUFFIX = /(\[\])+$/

/** One element of an array literal: `NULL`, a nested array, or a double-quoted value. */
const arrayElementOf = (element: unknown, elementType: string): string => {
  if (element === null || element === undefined) return 'NULL'
  if (Array.isArray(element)) return arrayLiteralOf(element, elementType)
  const text = scalarTextOf(element, elementType)
  return `"${text.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
}

/** A JSON array as a PostgreSQL array literal, every element quoted so none is read as syntax. */
const arrayLiteralOf = (elements: readonly unknown[], elementType: string): string =>
  `{${elements.map((element) => arrayElementOf(element, elementType)).join(',')}}`

/** A value that is not an array, as the text its type reads. */
const scalarTextOf = (value: unknown, type: string): string => {
  if (JSON_TYPE.test(type)) return JSON.stringify(value)
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return JSON.stringify(value)
}

/**
 * An argument's JSON value as the text the database casts to the argument's
 * type: `null` is SQL `NULL`; a JSON value for `json` or `jsonb` is its JSON
 * text; a JSON array for an array type is that array's literal; anything
 * else is its text, for the database's own cast to accept or refuse. The text
 * is always BOUND as a parameter, never written into the statement.
 */
export const argumentTextOf = (value: unknown, type: string): string | null => {
  // eslint-disable-next-line unicorn/no-null -- `null` is the value the driver binds as SQL NULL
  if (value === null || value === undefined) return null
  const declared = type.trim()
  if (ARRAY_SUFFIX.test(declared) && Array.isArray(value)) {
    return arrayLiteralOf(value, declared.replace(ARRAY_SUFFIX, ''))
  }
  return scalarTextOf(value, declared)
}

/**
 * How many calls may run at once on an instance whose requests are served by
 * `requestPool` connections: half of them, rounded down, at least one, so a
 * burst of slow calls never holds every connection the app answers with.
 */
export const concurrentCallBoundOf = (requestPool: number): number =>
  Math.max(1, Math.floor(requestPool / 2))
