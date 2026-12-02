/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { BookingRepository } from '@/application/ports/repositories/forms/booking-repository'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { serverNow } from '@/domain/models/process-env/dev-clock'

/**
 * Delete the private links of bookings that have started, by the app's clock:
 * such a link no longer works, so its row is kept no longer. Answers the count
 * deleted.
 */
export const sweepStartedBookingLinks = Effect.fn('forms.sweep-started-booking-links')(
  function* () {
    const bookings = yield* BookingRepository
    return yield* bookings.sweepStartedLinks(serverNow(yield* ProcessEnv))
  }
)
