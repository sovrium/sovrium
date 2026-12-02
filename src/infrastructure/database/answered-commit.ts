/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { answeredStopOf, type AnsweredWatch } from '@/application/ports/services/write-context'
import { answeredRollbackWarning } from '@/domain/errors/answered-before-commit-error'
import { logWarning } from '@/infrastructure/logging/logger'

/**
 * The last statement of a record write's transaction body, written as a
 * Promise: once a deadline has answered the request in its handler's place,
 * throw {@link AnsweredBeforeCommitError} out of the driver's callback, which
 * rolls the transaction back. The first stop of a request is logged, as one
 * warning. A write outside any request (`watch` absent) always commits.
 *
 * The Effect form, for a body that is an Effect, is `stopOnceAnswered`.
 */
export const stopCommitOnceAnswered = (watch: AnsweredWatch | undefined): void => {
  const stop = answeredStopOf(watch)
  if (stop === undefined) return
  if (stop.first) logWarning(answeredRollbackWarning(stop.error.answered))
  // Thrown out of the driver's callback, which is what rolls the transaction back.
  throw stop.error
}
