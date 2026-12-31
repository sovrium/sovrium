/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A write refused because it would start its automations past the
 * record-event depth limit.
 *
 * Raised before anything is written, on a request an automation sent to the
 * app's own address from a run already at the limit. Its message is the
 * sentence a `record` step past the limit fails with, so the run history of
 * the step that sent the request names the limit. The boundary answers
 * `409 RECORD_EVENT_DEPTH_LIMIT`: sending it again would be refused again.
 *
 * Carries no `cause`: nothing failed underneath it.
 */
export class RecordEventDepthLimitError extends Error {
  readonly _tag = 'RecordEventDepthLimitError'

  constructor(message: string) {
    super(message)
    // eslint-disable-next-line functional/no-expression-statements -- Required for Error subclass
    this.name = 'RecordEventDepthLimitError'
  }
}
