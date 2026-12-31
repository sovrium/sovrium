/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data } from 'effect'

/**
 * How a read or write of a table whose rows live in an outside database can
 * fail, as one closed union mapped at the source port.
 *
 * Each error names the connection and the kind of failure, and carries the
 * outside failure as its `cause` for the log line alone: no message of the
 * outside database, no statement, no parameter and no row value ever reaches
 * an answer. The caller is told the source is unavailable (`503`), or, for a
 * write the outside database refused on one of its own constraints, that the
 * source refused the change (`409`).
 */

/** The kinds of failure the operator's log names, one line per change of state. */
export type TableSourceFailureKind =
  | 'unreachable'
  | 'address refused'
  | 'tls'
  | 'sign-in refused'
  | 'timed out'
  | 'missing column'
  | 'over limit'
  | 'refused statement'

/** The source cannot be reached, or cannot be used as declared. */
export class SourceUnavailable extends Data.TaggedError('SourceUnavailable')<{
  readonly connection: string
  readonly kind: TableSourceFailureKind
  readonly cause?: unknown
}> {}

/** A statement ran past the operator's statement bound and was cancelled. */
export class SourceTimedOut extends Data.TaggedError('SourceTimedOut')<{
  readonly connection: string
  readonly cause?: unknown
}> {}

/** The outside database refused a statement (a grant it lacks, a row too large). */
export class SourceRefusedStatement extends Data.TaggedError('SourceRefusedStatement')<{
  readonly connection: string
  readonly kind: TableSourceFailureKind
  readonly cause?: unknown
}> {}

/** The outside database refused a write on one of its own constraints. */
export class SourceRefusedWrite extends Data.TaggedError('SourceRefusedWrite')<{
  readonly connection: string
  readonly cause?: unknown
}> {}

/** Every failure a table source answers with. */
export type TableSourceError =
  SourceUnavailable | SourceTimedOut | SourceRefusedStatement | SourceRefusedWrite

/** Whether `value` is one of the failures a table source answers with. */
export const isTableSourceError = (value: unknown): value is TableSourceError =>
  value instanceof SourceUnavailable ||
  value instanceof SourceTimedOut ||
  value instanceof SourceRefusedStatement ||
  value instanceof SourceRefusedWrite

/** The kind a source failure is logged under. */
export const sourceFailureKindOf = (error: Readonly<TableSourceError>): TableSourceFailureKind => {
  switch (error._tag) {
    case 'SourceTimedOut':
      return 'timed out'
    case 'SourceRefusedWrite':
      return 'refused statement'
    case 'SourceUnavailable':
    case 'SourceRefusedStatement':
      return error.kind
  }
}

/** The message a caller reads when the source is unavailable. */
export const SOURCE_UNAVAILABLE_MESSAGE = "This table's source is unavailable."

/** The message a caller reads when the source refused a write on its own constraint. */
export const SOURCE_REFUSED_WRITE_MESSAGE = 'The source refused this change.'

/** Seconds a caller is told to wait before asking an unavailable source again. */
export const SOURCE_RETRY_AFTER_SECONDS = 30
