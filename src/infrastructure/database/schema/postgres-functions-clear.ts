/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Step 1 of the database functions, before any table changes: in each context
 * the engine recorded, an object it never makes refuses the start; a context
 * whose catalogue no longer matches its fingerprint was changed by hand; then
 * its functions and views are dropped, so no table change meets them. Also the
 * statement runner and the refusals both steps share.
 */

import { Effect } from 'effect'
import { driverErrorCodeOf } from '@/domain/errors/driver-failure'
import { executeBlockDdl, refuseBoot } from '../sql/single-statement-execution'
import { type SQLExecutionError, type TransactionLike } from '../sql/sql-execution'
import {
  contextFingerprint,
  contextFunctions,
  contextViews,
  handMadeObjectIn,
  schemaExists,
} from './postgres-functions-catalog'
import { quoteName } from './postgres-functions-ddl'
import {
  readPostgresObjects,
  recordedOfKind,
  type PostgresObjectRow,
} from './postgres-objects-record'

/** How long the step waits for a lock before it refuses the start. */
export const LOCK_SECONDS = 10

/** The transactions whose start found a context changed by hand, for the line said after the rebuild. */
const handEdited = new WeakMap<TransactionLike, boolean>()

/** Whether this start found a context changed by hand. */
export const wasHandEdited = (tx: TransactionLike): boolean => handEdited.get(tx) === true

export const messageOf = (error: SQLExecutionError): string => {
  const { cause } = error
  return cause instanceof Error ? cause.message : error.message
}

/** Run one engine statement; a failure carrying `sentence(error)` refuses the start. */
export const ddl = (
  tx: TransactionLike,
  sql: string,
  sentence?: (error: SQLExecutionError) => string | undefined
): Effect.Effect<void, SQLExecutionError> =>
  executeBlockDdl(tx, sql).pipe(
    Effect.catchTag('SQLExecutionError', (error) => {
      const refusal = sentence?.(error)
      return Effect.fail(refusal === undefined ? error : refuseBoot(refusal))
    })
  )

/** A name the rule accepts, quoted; a name it refuses (a hand-made object) as a refusal. */
export const named = (name: string): Effect.Effect<string, SQLExecutionError> =>
  Effect.try({
    try: () => quoteName(name),
    catch: () =>
      refuseBoot(
        `The database holds "${name}" where this app rebuilds its functions: move it out first.`
      ),
  })

/** The lock sentence when the database gave up waiting, `undefined` otherwise. */
export const lockRefusal =
  (relation: string, what: 'functions' | 'triggers' = 'functions') =>
  (error: SQLExecutionError): string | undefined =>
    driverErrorCodeOf(error.cause) === '55P03'
      ? `The database ${what} could not be rebuilt within ${String(LOCK_SECONDS)} seconds, because another session holds a lock on "${relation}": retry the start once that session ends.`
      : undefined

export const dependentRefusal =
  (what: 'function' | 'view', name: string) =>
  (error: SQLExecutionError): string | undefined => {
    if (driverErrorCodeOf(error.cause) !== '2BP01') return undefined
    const detail = (error.cause as { readonly detail?: unknown } | undefined)?.detail
    const object =
      typeof detail === 'string' && detail !== '' ? detail.split('\n')[0] : 'another object'
    return `The ${what} "${name}" is rebuilt at each start, but ${String(object)} depends on it: remove that first.`
  }

/** The recorded context schemas, by key. */
export const recordedContexts = (
  rows: readonly PostgresObjectRow[]
): ReadonlyMap<string, string | null> => recordedOfKind(rows, 'function-context')

/**
 * Step 1: refuse a context holding an object the engine never makes, note a
 * context changed by hand, then drop its functions and views.
 */
export const clearFunctionContexts = (
  tx: TransactionLike
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    if (tx.dialect !== 'postgres') return
    const rows = yield* readPostgresObjects(tx)
    const fingerprints = recordedOfKind(rows, 'function-fingerprint')
    for (const [key, schema] of recordedContexts(rows)) {
      if (schema === null || !(yield* schemaExists(tx, schema))) continue
      const handMade = yield* handMadeObjectIn(tx, schema)
      if (handMade !== undefined) {
        return yield* refuseBoot(
          `The schema "${schema}" holds ${handMade}, which this app did not create: move it out first.`
        )
      }
      const current = yield* contextFingerprint(tx, schema)
      if (!(fingerprints.get(key) ?? '').endsWith(`:${current}`)) handEdited.set(tx, true)
      for (const declared of yield* contextFunctions(tx, schema)) {
        yield* ddl(
          tx,
          `DROP FUNCTION ${declared.signature}`,
          dependentRefusal('function', declared.name)
        )
      }
      for (const view of yield* contextViews(tx, schema)) {
        const quoted = yield* named(view)
        yield* ddl(tx, `DROP VIEW ${quoteName(schema)}.${quoted}`, dependentRefusal('view', view))
      }
    }
  }).pipe(Effect.withSpan('schema.postgres-functions-clear'))
