/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { formatLongDuration } from './uptime-duration'

describe('formatLongDuration', () => {
  test('under a day it reads as an elapsed time', () => {
    expect(formatLongDuration(8.942, 'en-GB', 'seconds')).toBe('8.9 s')
    expect(formatLongDuration(169.784, 'en-GB', 'seconds')).toBe('2 min 50 s')
    expect(formatLongDuration(1400)).toBe('1.4 s')
  })

  test('a day and more reads as days and hours', () => {
    expect(formatLongDuration(534_000, 'en-GB', 'seconds')).toBe('6 d 4 h')
    expect(formatLongDuration(534_000, 'fr-FR', 'seconds')).toBe('6 j 4 h')
    expect(formatLongDuration(86_400_000)).toBe('1 d')
  })

  test('a value naming no duration answers undefined', () => {
    expect(formatLongDuration('soon')).toBeUndefined()
    expect(formatLongDuration(-5, 'en-US', 'seconds')).toBeUndefined()
  })
})
