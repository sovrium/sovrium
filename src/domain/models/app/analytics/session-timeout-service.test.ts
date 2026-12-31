/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SESSION_WINDOW_MINUTES } from './session-timeout-service'

describe('SESSION_WINDOW_MINUTES', () => {
  test('the session window is 30 minutes', () => {
    expect(SESSION_WINDOW_MINUTES).toBe(30)
  })

  test('divides a day evenly, so the window that closes at midnight is as long as the others', () => {
    expect((24 * 60) % SESSION_WINDOW_MINUTES).toBe(0)
  })
})
