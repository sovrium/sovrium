/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  classifyDriverFailure,
  type CallerInputRejectionClass,
} from '@/domain/errors/driver-failure'
import {
  SOURCE_REFUSED_WRITE_MESSAGE,
  SOURCE_UNAVAILABLE_MESSAGE,
} from '@/domain/errors/table-source-error'
import { transactionConflictOf } from '@/domain/errors/transaction-conflict-error'
import { NOT_FOUND_ERROR, NOT_FOUND_MESSAGE } from '@/domain/models/api/error'
import { logDebug } from '@/infrastructure/logging/logger'
import {
  constraintAnswer,
  statementStoppedOr,
  triggerRefusalAnswer,
  VALUE_REFUSAL_ANSWERS,
  type AnsweredFieldError,
} from './error-sanitizer-answers'
import { DEFAULT_SANITIZER_LOG, logAnsweredError, type SanitizerLog } from './error-sanitizer-log'
import { getStatusCode, type ErrorCode } from './error-status-code'
import type { ContentfulStatusCode } from 'hono/utils/http-status'

export { getStatusCode, type ErrorCode } from './error-status-code'

/**
 * Sanitized error response for clients
 *
 * This interface ensures that only safe, user-friendly error information
 * is exposed to clients, preventing information disclosure vulnerabilities.
 */
export interface SanitizedError {
  readonly error: string
  readonly code: ErrorCode
  readonly message?: string
  readonly details?: readonly string[]
  /**
   * The submitted column a constraint rejection was about, when the write path
   * attributed it. Always a key of the caller's own payload — the guard lives
   * where the payload does (`wrapCreateRecordFailure`), because this seam
   * cannot see it (standing rule S4).
   */
  readonly field?: string
  /**
   * The same attribution in the accumulating shape every other field-scoped
   * rejection on this API already uses (`fieldErrorSchema`), so one client
   * decoder handles a rule refused ahead of the write and a rule refused BY
   * the write alike.
   */
  readonly errors?: readonly AnsweredFieldError[]
  /** The table's business rule a refused write broke; every one is listed in `errors`. */
  readonly rule?: string
  /** Overrides its code's status (a malformed field value: 422); read via {@link statusOf}. */
  readonly status?: ContentfulStatusCode
}

/** The status a sanitized answer is sent with. */
export const statusOf = (answer: SanitizedError): ContentfulStatusCode =>
  answer.status ?? getStatusCode(answer.code)

/**
 * Check if error indicates "not found": the single canonical answer to "is
 * this a 404?" for the API error sanitizer and the storage download routes.
 * It reads the message ("not found"; "access denied", so a protected resource
 * is never told apart from a missing one; "key does not exist"; "ENOENT") and
 * the error's name (`NoSuchKey`, `ENOENT`): the S3 SDK names its class, while
 * the local and bytea adapters word the failure in the message.
 */
export function isNotFoundError(error: unknown): boolean {
  const message = (error instanceof Error ? error.message : String(error)).toLowerCase()
  const name = (error instanceof Error ? error.name : '').toLowerCase()

  return (
    /not found|nosuchkey|enoent|key does not exist|access denied/.test(message) ||
    /nosuchkey|notfound|enoent/.test(name)
  )
}

/**
 * Error object with dynamic properties.
 *
 * `details` is deliberately `readonly unknown[]` and NOT `readonly string[]`.
 * The narrower type was a false claim about the runtime: `ValidationError`
 * carries `{ record, field, error }[]`, and an unchecked cast let that object
 * array flow straight into a response whose published OpenAPI contract declares
 * `details: z.array(z.string())` (`domain/models/api/error.ts:67`).
 *
 * Typing it honestly is what forces the projection below to exist. Do not narrow
 * it back — the compiler was the only thing that could have caught this, and the
 * old declaration is precisely what stopped it.
 */
interface ErrorObject {
  readonly toJSON?: () => {
    readonly cause?: {
      readonly failure?: {
        readonly _tag?: string
        readonly message?: string
        readonly details?: readonly unknown[]
      }
    }
  }
  readonly _tag?: string
  readonly message?: string
  readonly details?: readonly unknown[]
}

/**
 * Project an internal `details` array onto the `string[]` the wire contract
 * promises.
 *
 * Shapes seen in practice:
 * - `{ record, field, error }` — the batch validation entry. Rendered as
 *   `"<field>: <error>"`. Both halves are safe to expose: `field` is a column
 *   from the caller's own config, and `error` is one of our own constants.
 * - a plain string — passed through.
 * - anything else — dropped rather than stringified. `String({})` yields
 *   `"[object Object]"`, which is noise in a client-facing payload, and
 *   `JSON.stringify` would risk re-introducing whatever the object holds.
 *
 * Dropping individual entries is the safe default: `details` is advisory, so a
 * missing entry only degrades the message, while a leaked one is an S4
 * information disclosure.
 *
 * **Presence is preserved exactly.** An input array maps to an output array even
 * when every entry was dropped, and only a missing input yields a missing output.
 * This is not cosmetic: three batch specs assert `toHaveProperty('details')`, and
 * the pre-fix code satisfied them with an empty array from its fallthrough.
 * Collapsing an emptied array to `undefined` removes the key and breaks that
 * contract — measured, after doing exactly that.
 */
const toClientDetails = (
  details: readonly unknown[] | undefined
): readonly string[] | undefined => {
  if (!details) return undefined
  return details.flatMap((entry) => {
    if (typeof entry === 'string') return [entry]
    if (entry !== null && typeof entry === 'object') {
      const { field, error } = entry as { readonly field?: unknown; readonly error?: unknown }
      if (typeof field === 'string' && typeof error === 'string') return [`${field}: ${error}`]
      if (typeof error === 'string') return [error]
    }
    return []
  })
}

/** Extract actual error from Effect FiberFailure wrapper */
function extractActualError(error: unknown): ErrorObject {
  const errorObj = error as ErrorObject

  // Try to extract the error from FiberFailure via toJSON()
  if (errorObj && typeof errorObj === 'object' && errorObj.toJSON) {
    try {
      const jsonRep = errorObj.toJSON()
      if (jsonRep?.cause?.failure) {
        const actualError = jsonRep.cause.failure
        // The tag alone: a message can be a trigger's sentence or the caller's input.
        logDebug(`[API Error - extracted from toJSON cause.failure] _tag=${actualError._tag}`)
        return actualError
      }
    } catch (e) {
      logDebug(`[API Error - toJSON extraction failed] ${e}`)
    }
  }

  return errorObj
}

/** The one 404 answer: a denial, a missing row and a missing table read alike (S1). */
const NOT_FOUND_ANSWER = {
  error: NOT_FOUND_ERROR,
  code: 'NOT_FOUND',
  message: NOT_FOUND_MESSAGE,
} as const satisfies SanitizedError

/** An outside table's source, down or refusing: answered without its own words. */
const SOURCE_UNAVAILABLE_ANSWER = {
  error: 'Service Unavailable',
  code: 'SOURCE_UNAVAILABLE',
  message: SOURCE_UNAVAILABLE_MESSAGE,
} as const satisfies SanitizedError

const SOURCE_ANSWERS: Readonly<Record<string, SanitizedError>> = {
  SourceUnavailable: SOURCE_UNAVAILABLE_ANSWER,
  SourceTimedOut: SOURCE_UNAVAILABLE_ANSWER,
  SourceRefusedStatement: SOURCE_UNAVAILABLE_ANSWER,
  SourceRefusedWrite: {
    error: 'Conflict',
    code: 'SOURCE_REFUSED_WRITE',
    message: SOURCE_REFUSED_WRITE_MESSAGE,
  },
}

/** Answers whose status is not their code's: a database function timed out (504) or busy (503). */
const unavailable =
  (error: string, status: 503 | 504) =>
  (actual: ErrorObject): SanitizedError => ({
    error,
    code: 'SERVICE_UNAVAILABLE',
    message: actual.message ?? error,
    status,
  })
const UNAVAILABLE_ANSWERS: Readonly<Record<string, (error: ErrorObject) => SanitizedError>> = {
  DatabaseFunctionTimeoutError: unavailable('Gateway Timeout', 504),
  DatabaseFunctionBusyError: unavailable('Service Unavailable', 503),
  CodeReadModelBusyError: unavailable('Service Unavailable', 503),
}

/** The internal error, whatever the cause: a function body's failure, an unreadable secret. */
const INTERNAL_FAULT_TAGS: ReadonlySet<string> = new Set([
  'DatabaseFunctionFailedError',
  'DatabaseSecretUnreadableError',
])

function mapTaggedError(errorTag: string, actualError: ErrorObject): SanitizedError | undefined {
  const valueRefusal = VALUE_REFUSAL_ANSWERS[errorTag]
  if (valueRefusal !== undefined) return valueRefusal(actualError)
  switch (errorTag) {
    case 'ForbiddenError':
      // S1 anti-enumeration: authorization denials are returned as 404 so the
      // caller cannot distinguish "exists but forbidden" from "doesn't exist".
      // All ForbiddenError throw sites in src/ are authz-related (verified by
      // domain/errors/index.ts docstring and audit of throw sites in
      // application/use-cases/tables/table-operations.ts).
      return NOT_FOUND_ANSWER
    // A filter operator no compiler knows: the caller's mistake, named in its message.
    case 'UncompilableFilterOperatorError':
    case 'ValidationError':
      return {
        error: 'Validation Error',
        code: 'VALIDATION_ERROR',
        message: actualError.message ?? 'Invalid input data',
        // Projected, not passed through: the internal shape is an object array
        // and the wire contract is `string[]` — see `toClientDetails`.
        details: toClientDetails(actualError.details),
      }
    // A reference to a row that does not exist — raised by the driver's foreign
    // key, or before the write by the link target check, which answers a row
    // the caller may not read exactly as a missing one. Mapped by tag so both
    // producers get one answer whether or not a driver error sits beneath.
    case 'ForeignKeyViolationError':
      return constraintAnswer('foreign-key', actualError)
    // A taken value names the column it was refused for when the write path
    // attributed it, so a form can say so on that field.
    case 'UniqueConstraintViolationError':
      return constraintAnswer('unique', actualError)
    case 'NotFoundError':
    case 'TableNotFoundError':
      return NOT_FOUND_ANSWER
    default:
      return undefined
  }
}

/**
 * TOTAL caller-input-rejection → wire-message table.
 *
 * Every member is a 400: the database rejected the CALLER'S field name or
 * value. Splitting these out of the operator bucket stops ordinary bad input —
 * notably scanner and bot traffic putting garbage into record-id path segments,
 * which yields `22P02` forever — from raising an alertable 500 on every hit.
 *
 * They are deliberately NOT 404. Reporting "not found" for an unparseable id
 * would re-create the anti-enumeration disguise this whole change removes.
 *
 * Wording names the SHAPE of the problem without echoing the column, the value
 * or the driver text, all of which disclose schema (standing rule S4).
 */
const CALLER_INPUT_MESSAGES = {
  'undefined-column': 'A submitted field is not recognised for this resource',
  'data-exception': 'A submitted value has an invalid format for its field',
} satisfies Record<CallerInputRejectionClass, string>

const INTERNAL_ERROR: SanitizedError = {
  error: 'Internal Server Error',
  code: 'INTERNAL_ERROR',
  message: 'An unexpected error occurred. Please try again later.',
}

/** A write that met a concurrent one: no statement, no value, only that it may be retried. */
const CONFLICT_RETRY_MESSAGE = 'The resource changed while it was being written. Please try again.'

const SANITIZED_ERROR_TITLES = {
  CONFLICT: 'Conflict',
  VALIDATION_ERROR: 'Validation Error',
  INTERNAL_ERROR: 'Internal Server Error',
} satisfies Partial<Record<ErrorCode, string>>

/**
 * A sanitized answer and, when the request was refused because of the
 * CALLER'S input, the classification that says so. `callerSide` is what decides
 * the log level: a caller's bad value is an ordinary 4xx, not a server fault.
 */
interface ClassifiedAnswer {
  readonly answer: SanitizedError
  readonly callerSide: string | undefined
}

const serverSide = (answer: SanitizedError): ClassifiedAnswer => ({ answer, callerSide: undefined })

/**
 * Map a database-driver failure to a sanitized response, or `undefined` when
 * the error never came from the driver (so the caller falls through to its own
 * semantic handling).
 *
 * Runs BEFORE {@link isNotFoundError} on purpose. An infrastructure fault must
 * never be answered as a 404: the caller is told a record they can plainly see
 * does not exist, and the operator's monitoring sees a non-alerting 404 while
 * the database is down.
 *
 * The switch has no `default`, so adding an origin to `DriverFailure` fails to
 * compile until it has been given a status here.
 */
function mapDriverFailure(error: unknown): ClassifiedAnswer | undefined {
  // Lost a conflict with a concurrent transaction: the caller may send it again.
  if (transactionConflictOf(error) !== undefined) {
    return serverSide({ error: 'Conflict', code: 'CONFLICT', message: CONFLICT_RETRY_MESSAGE })
  }
  const failure = classifyDriverFailure(error)
  switch (failure.origin) {
    case 'constraint': {
      const answer = constraintAnswer(failure.violation, error)
      return { answer, callerSide: `constraint:${failure.violation}` }
    }
    case 'caller-input': {
      const { VALIDATION_ERROR: title } = SANITIZED_ERROR_TITLES
      const message = CALLER_INPUT_MESSAGES[failure.rejection]
      const answer: SanitizedError = { error: title, code: 'VALIDATION_ERROR', message }
      return { answer, callerSide: `caller-input:${failure.rejection}` }
    }
    case 'operator':
      return serverSide(INTERNAL_ERROR)
    // A trigger the app declared refused the write: its sentence, as the operator wrote it.
    case 'trigger-refusal':
      return { answer: triggerRefusalAnswer(failure.message), callerSide: 'trigger-refusal' }
    case 'application':
      return undefined
  }
}

/** Classify an error into its sanitized answer, without logging. */
function classifyError(error: unknown): ClassifiedAnswer {
  const actualError = extractActualError(error)
  const errorTag = actualError._tag
  // Known safe error types — every one of them a 4xx about the request.
  const tagged = errorTag
    ? (SOURCE_ANSWERS[errorTag] ??
      UNAVAILABLE_ANSWERS[errorTag]?.(actualError) ??
      mapTaggedError(errorTag, actualError))
    : undefined
  if (tagged) return { answer: tagged, callerSide: `tagged:${errorTag}` }
  if (errorTag !== undefined && INTERNAL_FAULT_TAGS.has(errorTag)) return serverSide(INTERNAL_ERROR)
  // Classify against the database driver BEFORE any message-shaped matching:
  // a constraint rejection gets the status that describes it (identically on
  // both dialects), and any other driver failure stays an alertable 500.
  const driverFailure = statementStoppedOr(error, mapDriverFailure)
  if (driverFailure) return driverFailure
  // Not-found patterns (access denied included, so existence never leaks).
  // Matched on message text, which may hide a server fault: error-level log.
  if (isNotFoundError(error)) {
    return serverSide(NOT_FOUND_ANSWER)
  }
  // Generic internal error (no details leaked to prevent information disclosure)
  return serverSide(INTERNAL_ERROR)
}

/**
 * Sanitize errors for client responses
 *
 * ✅ Removes internal details (file paths, SQL, stack traces, database schemas)
 * ✅ Maps to generic error codes and user-safe messages
 * ✅ Logs a caller-side 4xx as one warn line, any other failure with its cause
 * ✅ Returns only information safe to expose to clients
 *
 * **Security Benefits:**
 * - Prevents database schema discovery through constraint errors
 * - Hides internal architecture (file paths, service URLs)
 * - Conceals SQL query structure
 * - Protects authorization logic details
 *
 * @param error - The error to sanitize
 * @param requestId - Optional request ID for correlation in logs
 * @returns Sanitized error safe for client consumption
 */
export function sanitizeError(
  error: unknown,
  requestId?: string,
  log: SanitizerLog = DEFAULT_SANITIZER_LOG
): SanitizedError {
  const { answer, callerSide } = classifyError(error)
  const answered = `${statusOf(answer)} ${answer.code}`
  logAnsweredError({ error, requestId, answered, callerSide }, log)
  return answer
}
