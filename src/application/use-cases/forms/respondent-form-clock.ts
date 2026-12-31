/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The clock a timed form keeps for one signed-in respondent: started on her
 * first opening, read back on every later request, forgotten once she has
 * sent the form. Whether a caller's clock is kept at all is the form gate's to
 * decide (`form-time-limit-gate.ts`).
 */

import { Effect } from 'effect'
import { FormClockRepository } from '@/application/ports/repositories/forms/form-clock-repository'

/** Her start on the form: the kept one, or `atMs` when none is kept yet. */
export const startOrReadFormClock = Effect.fn('forms.start-or-read-form-clock')(function* (
  userId: string,
  formName: string,
  atMs: number
) {
  return yield* (yield* FormClockRepository).startOrRead(userId, formName, new Date(atMs))
})

/** Her kept start on the form, or `undefined` when none is kept. */
export const readFormClock = Effect.fn('forms.read-form-clock')(function* (
  userId: string,
  formName: string
) {
  return yield* (yield* FormClockRepository).readClock(userId, formName)
})

/** Forget her start on the form. */
export const forgetRespondentFormClock = Effect.fn('forms.forget-respondent-form-clock')(function* (
  userId: string,
  formName: string
) {
  yield* (yield* FormClockRepository).forget(userId, formName)
})
