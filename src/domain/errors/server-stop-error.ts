/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createTaggedError } from './create-tagged-error'

/**
 * Error class for a graceful stop that did not complete.
 *
 * The shutdown handler treats a failed stop as exit code 1 (see `lifecycle.ts` and the exit-code
 * table in `docs/infrastructure/runtime/bun.md`), and the stop effect DECLARES that failure:
 * `server.stop()` can fail, so it is not wrapped in `Effect.promise`.
 *
 * Deliberately NOT swallowed: an operator whose server refuses to release its
 * port needs the non-zero exit, or a supervisor will restart into a bind
 * conflict it cannot explain.
 */
export const ServerStopError = createTaggedError('ServerStopError')
export type ServerStopError = InstanceType<typeof ServerStopError>
