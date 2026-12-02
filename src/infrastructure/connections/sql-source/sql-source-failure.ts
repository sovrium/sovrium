/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every failure of Bun's SQL client, read into the table source's closed union
 * at the port boundary. Only the client's error CODE and the
 * database's SQLSTATE are read: the message, which can hold a statement, a
 * table name or a row value, is never kept for an answer, and the log line
 * built from a failure names the connection, the kind and the SQLSTATE alone.
 */

import {
  classifyDriverFailure,
  driverErrorCodeOf,
  isDatabaseRefusal,
} from '@/domain/errors/driver-failure'
import {
  SourceRefusedStatement,
  SourceRefusedWrite,
  SourceTimedOut,
  SourceUnavailable,
  type TableSourceError,
  type TableSourceFailureKind,
} from '@/domain/errors/table-source-error'
import { OVER_LIMIT_SENTINEL } from './postgres-statements'

/** What is read of a client error: the client's own code and the database's SQLSTATE. */
interface ClientFailure {
  readonly code: string
  readonly sqlState: string
}

/** The client's code and the database's SQLSTATE of anything the client threw, nothing else of it. */
const clientFailureOf = (error: unknown): ClientFailure => {
  const code = error !== null && typeof error === 'object' ? (error as { code?: unknown }).code : ''
  return { code: typeof code === 'string' ? code : '', sqlState: driverErrorCodeOf(error) ?? '' }
}

/** SQLSTATE classes: invalid authorization (28), invalid catalog name (3D), operator intervention (57). */
const SIGN_IN_CLASSES: readonly string[] = ['28', '3D']
const CANCELLED_CLASS = '57'

const CLIENT_CODE_KINDS: readonly (readonly [readonly string[], TableSourceFailureKind])[] = [
  // A certificate the declared authority does not sign is a TLS failure, never a refused statement.
  [['TLS', 'SSL', 'CERT', 'SELF_SIGNED', 'UNABLE_TO_VERIFY', 'UNABLE_TO_GET_ISSUER'], 'tls'],
  [['AUTHENTICATION', 'SASL', 'CHANNEL_BINDING'], 'sign-in refused'],
  [
    ['CONNECTION', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENOTFOUND'],
    'unreachable',
  ],
]

/** The kind of a failure that leaves the connection unusable, or `undefined`. */
const connectionKindOf = (failure: ClientFailure): TableSourceFailureKind | undefined => {
  if (SIGN_IN_CLASSES.some((prefix) => failure.sqlState.startsWith(prefix)))
    return 'sign-in refused'
  const matched = CLIENT_CODE_KINDS.find(([words]) =>
    words.some((word) => failure.code.includes(word))
  )
  return matched?.[1]
}

/** The statement ran past its bound: the database cancelled it, or the client did. */
const isTimeout = (failure: ClientFailure): boolean =>
  failure.sqlState.startsWith(CANCELLED_CLASS) || failure.code.endsWith('QUERY_CANCELLED')

/**
 * The database refused a row or a page over its bound before sending it: the
 * cast of the bounded read's own sentinel failed. Matched on the SQLSTATE class
 * the cast raises (`22`, data exception, read through the driver classifier,
 * the seam `sovrium/no-hand-rolled-driver-classification` accepts) AND the
 * sentinel's text, so a message alone never decides. Only a read is bounded, so
 * only a read's failure is searched for that sentinel: a write's message may
 * echo the caller's own value, which may hold the sentinel's text. The message
 * is never kept.
 */
const isOverLimit = (error: unknown): boolean => {
  const failure = classifyDriverFailure(error)
  return (
    failure.origin === 'caller-input' &&
    failure.rejection === 'data-exception' &&
    error instanceof Error &&
    error.message.includes(OVER_LIMIT_SENTINEL)
  )
}

/** A column or table the declaration names is gone. */
const isMissingColumn = (error: unknown): boolean => {
  const failure = classifyDriverFailure(error)
  return failure.origin === 'caller-input' && failure.rejection === 'undefined-column'
}

/**
 * The table source error for a failure on connection `connection`; `writing`
 * says whether the statement was an insert, update or delete.
 */
export const toSourceError = (
  connection: string,
  error: unknown,
  writing: boolean
): TableSourceError => {
  const failure = clientFailureOf(error)
  const connectionKind = connectionKindOf(failure)
  if (connectionKind !== undefined) {
    return new SourceUnavailable({ connection, kind: connectionKind, cause: failure })
  }
  if (isTimeout(failure)) return new SourceTimedOut({ connection, cause: failure })
  if (!writing && isOverLimit(error)) {
    return new SourceRefusedStatement({ connection, kind: 'over limit', cause: failure })
  }
  if (writing && isDatabaseRefusal(error)) {
    return new SourceRefusedWrite({ connection, cause: failure })
  }
  const kind = isMissingColumn(error) ? 'missing column' : 'refused statement'
  return new SourceRefusedStatement({ connection, kind, cause: failure })
}

/** The constraint classes of SQLSTATE 23, as the log names them. */
const CONSTRAINT_KINDS: Readonly<Record<string, string>> = {
  '23505': 'unique',
  '23503': 'foreign key',
  '23514': 'check',
  '23502': 'not null',
  '23P01': 'exclusion',
}

/** The kind of constraint a refused write broke, read from its SQLSTATE alone. */
export const constraintKindOf = (cause: unknown): string => {
  const sqlState =
    cause !== null && typeof cause === 'object' ? (cause as { sqlState?: unknown }).sqlState : ''
  return typeof sqlState === 'string' ? (CONSTRAINT_KINDS[sqlState] ?? 'constraint') : 'constraint'
}
