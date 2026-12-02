/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A failure inside a trigger an app declares in its `postgres` block, read off
 * the driver's error.
 *
 * Every declared trigger runs a function the engine creates in the trigger
 * context schema (`sovrium_trg_<12 hex>`), so the error's context (`where`,
 * on PostgreSQL) names that schema whenever the failure happened inside one:
 * `PL/pgSQL function sovrium_trg_<12 hex>.normalise_contact() line 4 at RAISE`. A
 * sentence the trigger raised (SQLSTATE `P0001`) is how an operator says why a
 * write is refused, so it reaches the writer; any other failure there is the
 * internal error, never the caller-input answer its SQLSTATE would otherwise
 * get, since the writer sent nothing wrong.
 *
 * The guard the engine runs around a table carrying a declared trigger raises
 * {@link TRIGGER_GUARD_SQLSTATE} with a sentence of its own, naming the table
 * and nothing else.
 */

import type { DriverFailure } from './constraint-violation-error'

/** The SQLSTATE the engine's trigger guard refuses a write with: a code of Sovrium's own. */
export const TRIGGER_GUARD_SQLSTATE = 'SV500'

/**
 * The sentence the guard refuses a write with: `%s` is the table it fired on,
 * and it names nothing else.
 */
export const KEPT_SOMETHING_SENTENCE =
  'A database trigger of "%s" kept something past the write (a session setting, a temporary table, a large object or an advisory lock): the write was refused and nothing was stored.'

/** The most characters of a trigger's raised sentence the writer receives. */
export const TRIGGER_RAISED_MAX = 500

/** A statement stopped by the statement timeout: answered as every timed-out write is. */
const QUERY_CANCELED = '57014'

/** The trigger context schema and the function, as the error's context names them. */
const TRIGGER_CONTEXT = /\b(sovrium_trg_[0-9a-f]{12})\.([a-z_][a-z0-9_]{0,62})\(/

/** One error-like node of a `cause` chain, as this module reads it. */
interface ErrorNode {
  readonly message?: unknown
  readonly where?: unknown
  readonly query?: unknown
  readonly cause?: unknown
}

/**
 * How a node's SQLSTATE is read: the classifier's own reader
 * (`readSqlState` in `driver-failure.ts`), the one place that reads the
 * driver's vocabulary, handed in so this module never reads it itself.
 */
export type SqlStateReader = (node: object) => string | undefined

/**
 * The most links of a `cause` chain read: as deep as the chain a log line is
 * written from is walked, so a failure the log would print is one this reads.
 */
const MAX_DEPTH = 50

const chainOf = (error: unknown, depth = 0): readonly ErrorNode[] =>
  depth >= MAX_DEPTH || error === null || typeof error !== 'object'
    ? []
    : [error as ErrorNode, ...chainOf((error as ErrorNode).cause, depth + 1)]

/** A failure inside a declared trigger. */
export interface DeclaredTriggerFailure {
  /** The trigger context schema the failure happened in. */
  readonly context: string
  /** The trigger function that failed. */
  readonly functionName: string
  readonly sqlState: string
  /** The database's message: the raised sentence for `P0001`, never shown otherwise. */
  readonly message: string
}

/**
 * The failure inside a declared trigger `error` carries, or `undefined` when
 * the failure did not happen inside one. A statement stopped by the statement
 * timeout is not one: it is answered as every timed-out write is.
 */
export const declaredTriggerFailureOf = (
  error: unknown,
  sqlStateOf: SqlStateReader
): DeclaredTriggerFailure | undefined =>
  chainOf(error)
    .map((node): DeclaredTriggerFailure | undefined => {
      const sqlState = sqlStateOf(node)
      const named =
        typeof node.where === 'string' ? (TRIGGER_CONTEXT.exec(node.where) ?? undefined) : undefined
      if (sqlState === undefined || named === undefined || sqlState === QUERY_CANCELED) {
        return undefined
      }
      return {
        context: named[1] ?? '',
        functionName: named[2] ?? '',
        sqlState,
        message: typeof node.message === 'string' ? node.message : '',
      }
    })
    .find((failure) => failure !== undefined)

/** The sentence a declared trigger raised, cut to what the writer receives, or `undefined`. */
export const triggerRaisedSentenceOf = (
  error: unknown,
  sqlStateOf: SqlStateReader
): string | undefined => {
  const failure = declaredTriggerFailureOf(error, sqlStateOf)
  return failure?.sqlState === 'P0001'
    ? [...failure.message].slice(0, TRIGGER_RAISED_MAX).join('')
    : undefined
}

/**
 * The class a failure inside a declared trigger gets, or `undefined` outside
 * one: its raised sentence is the writer's answer, any other failure an
 * operator fault whatever its SQLSTATE, since the writer sent nothing wrong.
 */
export const declaredTriggerOriginOf = (
  error: unknown,
  sqlStateOf: SqlStateReader
): Extract<DriverFailure, { readonly origin: 'operator' | 'trigger-refusal' }> | undefined => {
  if (declaredTriggerFailureOf(error, sqlStateOf) === undefined) return undefined
  const raised = triggerRaisedSentenceOf(error, sqlStateOf)
  return raised === undefined
    ? { origin: 'operator' }
    : { origin: 'trigger-refusal', message: raised }
}

/** The sentence the engine's trigger guard refused a write with, or `undefined`. */
export const triggerGuardRefusalOf = (
  error: unknown,
  sqlStateOf: SqlStateReader
): string | undefined =>
  chainOf(error)
    .filter((node) => sqlStateOf(node) === TRIGGER_GUARD_SQLSTATE)
    .map((node) => (typeof node.message === 'string' ? node.message : undefined))
    .find((message) => message !== undefined)

/** The relation a failed `INSERT INTO` or `UPDATE` statement wrote, as its text names it. */
const WRITTEN_RELATION =
  /^\s*(?:insert\s+into|update)\s+(?:"?public"?\.)?"?([a-z_][a-z0-9_]{0,62})"?/i

/** The relation the failed statement wrote, when the error carries its text, or `undefined`. */
export const writtenRelationOf = (error: unknown): string | undefined =>
  chainOf(error)
    .map((node) =>
      typeof node.query === 'string' ? WRITTEN_RELATION.exec(node.query)?.[1] : undefined
    )
    .find((relation) => relation !== undefined)
