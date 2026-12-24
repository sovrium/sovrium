/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A render-path read of the app's own API that FAILED: the endpoint answered a
 * server error (5xx), the read outlasted its deadline, or the connection
 * failed or was cut before the answer was read.
 *
 * It is never a refusal. An endpoint answering 404, 401, 403, any other 4xx,
 * a redirect, or a 2xx without the data asked for means there is no data for
 * this caller, which a page answers as its own 404 and a section as empty;
 * telling those apart would disclose which (S1). A failed read means nothing
 * of the kind: the data may well exist, and the page or section says it could
 * not be loaded. Keeping the two in different shapes, a value for "none" and
 * this rejection for "failed", is what stops an outage from reading as an
 * absence, and an absence from reading as an outage.
 *
 * Carries no `cause` and no status: what the endpoint answered is not the
 * reader's to show.
 */
export class SystemReadFailedError extends Error {
  readonly _tag = 'SystemReadFailedError'

  /**
   * `stillReading`: the page stopped waiting for the read before it answered
   * (`page-read-wait.ts`). The read goes on, and an element drawn from it can
   * be drawn in its loading state and read it after load.
   */
  constructor(
    endpoint: string,
    readonly stillReading = false
  ) {
    super(`The read of ${endpoint} failed`)
    // eslint-disable-next-line functional/no-expression-statements -- Required for Error subclass
    this.name = 'SystemReadFailedError'
  }
}

/** Whether a rejection is a failed read, as opposed to anything else a reader may throw. */
export const isSystemReadFailed = (error: unknown): error is SystemReadFailedError =>
  error instanceof SystemReadFailedError
