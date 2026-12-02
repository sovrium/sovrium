/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { FormClockRepository } from '@/application/ports/repositories/forms/form-clock-repository'
import { timedFormNames } from '@/domain/models/app/forms/form-availability-flow'
import type { Form } from '@/domain/models/app/forms'

/**
 * The boot sweep of timed forms' clocks: every clock kept for a form the config
 * no longer declares, or no longer times, is deleted, so removing `timeLimit`
 * (or renaming the form) and restarting gives every respondent a fresh start.
 * A clock of a form still timed is kept, a spent one included, as the record
 * that the attempt was used, until its account goes. The count deleted.
 */
export const sweepFormClocks = Effect.fn('forms.sweep-form-clocks')(function* (
  forms: readonly Form[]
) {
  const clocks = yield* FormClockRepository
  return yield* clocks.forgetAllBut(timedFormNames(forms))
})
