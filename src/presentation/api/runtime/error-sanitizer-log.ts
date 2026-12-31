/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { declaredTriggerLogLine } from '@/infrastructure/logging/declared-trigger-log'
import { keepInternalError } from '@/infrastructure/logging/internal-error-report'
import { logDebug, logError, logWarning } from '@/infrastructure/logging/logger'

/**
 * The two log levels the error sanitizer writes at, injectable so a unit test
 * can observe which one a classification reached without touching the
 * process-wide logger.
 */
export interface SanitizerLog {
  readonly error: (message: string, cause?: unknown) => void
  readonly warn: (message: string) => void
  /**
   * Keep an internal error for `sovrium report --request-id` and return what
   * its log line adds. Absent in a unit test, which keeps nothing on disk.
   */
  readonly keep?: (error: unknown, requestId: string) => string
  /** The request's method and path, named on a server-side fault's line. */
  readonly where?: string
  /**
   * Report a fault to telemetry with its request. A declared trigger's failure
   * goes through it, since its log line carries no cause to report from.
   */
  readonly report?: (error: unknown) => void
  /** Where the debug detail is written; the process logger when absent. */
  readonly debug?: (message: string) => void
}

export const DEFAULT_SANITIZER_LOG: SanitizerLog = {
  error: (message, cause) => logError(message, cause),
  warn: (message) => logWarning(message),
  keep: keepInternalError,
}

/** The function that raised the sentence a call was refused with, or `undefined`. */
const raisingFunctionOf = (error: unknown): string | undefined => {
  const fields = (error ?? {}) as { readonly _tag?: unknown; readonly functionName?: unknown }
  return fields._tag === 'DatabaseFunctionRaisedError' && typeof fields.functionName === 'string'
    ? fields.functionName
    : undefined
}

/** The answer an internal error gets: the one whose cause is Sovrium's. */
const INTERNAL_ANSWER = '500 INTERNAL_ERROR'

/**
 * Debug-level detail for an error; filtered out in production. A caller-side
 * answer's message and details are what the caller was answered, which can be
 * a trigger's sentence or the caller's own input: only a server-side one's
 * are written.
 */
const logDebugDetails = (
  error: unknown,
  callerSide: boolean,
  debug: (message: string) => void
): void => {
  const isObject = error !== null && typeof error === 'object'
  debug(`[API Error - error type] ${typeof error}`)
  debug(
    `[API Error - error own keys] ${isObject ? Object.keys(error).join(', ') : 'not an object'}`
  )
  debug(
    `[API Error - error all keys] ${isObject ? Object.getOwnPropertyNames(error).join(', ') : 'not an object'}`
  )
  const fields = (error ?? {}) as { _tag?: unknown; message?: unknown; details?: unknown }
  debug(`[API Error - error _tag] ${String(fields._tag)}`)
  if (callerSide) return
  debug(`[API Error - error message] ${String(fields.message)}`)
  debug(`[API Error - error details] ${JSON.stringify(fields.details)}`)
}

/** A statement stopped for time names its route, so an operator sees which read ran long. */
const stoppedStatementRoute = (callerSide: string, log: SanitizerLog): string =>
  callerSide === 'statement-stopped' && log.where !== undefined ? ` ${log.where}` : ''

/**
 * Log an error the API is about to answer.
 *
 * A request refused because of the caller's own input (`callerSide` names the
 * classification) is an ordinary 4xx: one warn line with the request id, the
 * answer and the classification — no stack and no driver text, which can echo
 * submitted values (S4). Anything else is a server-side fault and keeps the
 * error-level log with its cause; an internal error is also kept for
 * `sovrium report --request-id`, and its line names that command and the
 * error's signature — never an issue address, since logs travel.
 */
export const logAnsweredError = (
  input: {
    readonly error: unknown
    readonly requestId: string | undefined
    /** The status and code answered, e.g. `400 VALIDATION_ERROR`. */
    readonly answered: string
    readonly callerSide: string | undefined
  },
  log: SanitizerLog
): void => {
  // A failure inside a trigger the app declared, or its guard's refusal: one
  // line naming the trigger or the table, never what the error carried, which
  // can quote a statement or a record's value.
  const triggerLine = declaredTriggerLogLine(input.error)
  if (triggerLine !== undefined) {
    log.report?.(input.error)
    log.error(`[API Error] requestId=${input.requestId} ${triggerLine}`)
    return
  }
  // A sentence a database function raised can quote a value the call read
  // (a secret): the line names the function, never the sentence.
  const raisedBy = raisingFunctionOf(input.error)
  if (raisedBy !== undefined) {
    log.warn(
      `[API Error] requestId=${input.requestId} answered ${input.answered} (raised by the database function "${raisedBy}")`
    )
    return
  }
  if (input.callerSide !== undefined) {
    const route = stoppedStatementRoute(input.callerSide, log)
    log.warn(
      `[API Error]${route} requestId=${input.requestId} answered ${input.answered} (${input.callerSide})`
    )
  } else {
    const kept =
      input.answered === INTERNAL_ANSWER && input.requestId !== undefined && log.keep !== undefined
        ? ` ${log.keep(input.error, input.requestId)}`
        : ''
    const where = log.where === undefined ? '' : ` ${log.where}`
    log.error(`[API Error]${where} requestId=${input.requestId}${kept}`, input.error)
  }
  logDebugDetails(input.error, input.callerSide !== undefined, log.debug ?? logDebug)
}
