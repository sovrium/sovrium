/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { formatResetClock, readFailureReason } from './release-read-failure'

describe('wording a read that gave no answer', () => {
  test('the reset time is local HH:MM, 24-hour', () => {
    const local = new Date(2030, 0, 1, 0, 5)
    expect(formatResetClock(local.getTime() / 1000)).toBe('00:05')
  })

  test('a refusal and an unreadable reply name their status; no answer at all names none', () => {
    expect(readFailureReason({ kind: 'http', status: 502 })).toBe('the API answered HTTP 502')
    expect(readFailureReason({ kind: 'unreadable', status: 200, contentType: 'text/html' })).toBe(
      'the API answered HTTP 200 with an unreadable reply (content type text/html)'
    )
    expect(readFailureReason({ kind: 'network' })).toBe('the API could not be reached')
  })
})
