/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { bookingNow } from './booking-gate'

describe('bookingNow', () => {
  test('answers the instant the pinned ProcessEnv clock names, whatever process.env holds', () => {
    const pinned = Effect.runSync(
      bookingNow.pipe(
        Effect.provideService(ProcessEnv, { SOVRIUM_DEV_CLOCK: '2026-10-21T08:00:00Z' })
      )
    )
    expect(pinned).toBe(Date.parse('2026-10-21T08:00:00Z'))
  })
})
