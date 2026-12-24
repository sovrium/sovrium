/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { collectCauseChain } from '@/domain/errors/driver-failure'
import { StatementStoppedError } from '@/domain/errors/statement-stopped-error'
import { logDebug, logError } from '@/infrastructure/logging/logger'
import { PageReadEndedError } from '@/presentation/api/runtime/page-read-width'

/**
 * The log line of a late section that failed on a page sent in parts.
 *
 * The reader was already answered `200`, so the line is all an operator has to
 * match her report to: it names the request by its id and the section by its
 * position among the page's components.
 */

/** The one member of a request the id is read through. */
interface RequestIdCarrier {
  readonly get: (key: 'requestId') => unknown
}

/** The id of the request `c` received, as its log lines name it. */
export const requestNameOf = (c: RequestIdCarrier): string => {
  const id = c.get('requestId')
  return `requestId=${typeof id === 'string' ? id : 'unknown'}`
}

/** The line: the request's id, the section's position, and what happened to it. */
export const sectionFailureLine = (request: string, slot: number, what: string): string =>
  `[page parts] ${request} section ${String(slot)} ${what}`

/**
 * Whether `cause` is the reader's own leaving, not a fault: a read that was
 * not started because the page's answer was over (`PageReadEndedError`), or a
 * statement the engine never sent because the reader had left.
 */
export const failedForNobody = (cause: unknown): boolean =>
  collectCauseChain(cause).some(
    (node) =>
      node instanceof PageReadEndedError ||
      (node instanceof StatementStoppedError && node.reason === 'left')
  )

/** The quiet line of a section that failed only because its reader was gone. */
const quietLine = (line: string, cause: unknown): string =>
  `${line}: its reader was gone, so nothing was lost (${cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause)})`

/**
 * Logs a failed section of the request `c` received, as an error naming the
 * request's id. A section that failed only because nobody waits for it any
 * more (its cause says so, or the answer is `over`) is logged at debug level
 * with its reason and cause: after the reader left it is noise, not a fault.
 */
export const sectionFailureLogger = (
  c: RequestIdCarrier,
  log: typeof logError = logError,
  quiet: (message: string) => void = logDebug,
  over: () => boolean = () => false
) => {
  const request = requestNameOf(c)
  return (slot: number, what: string, cause?: unknown): void => {
    const line = sectionFailureLine(request, slot, what)
    if (over() || failedForNobody(cause)) quiet(quietLine(line, cause))
    else log(line, cause)
  }
}
