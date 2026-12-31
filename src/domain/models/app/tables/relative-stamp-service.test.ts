/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { relativeStampOf } from './relative-stamp-service'

describe('relativeStampOf', () => {
  test('a relative reading carries its instant and its absolute moment to the second', () => {
    expect(relativeStampOf('2026-10-17T06:00:07Z', 'day-relative-time', 'en-US', 'UTC')).toEqual({
      dateTime: '2026-10-17T06:00:07.000Z',
      title: 'Oct 17, 2026, 06:00:07',
    })
  })

  test('any other format, or a value naming no instant, carries none', () => {
    expect(relativeStampOf('2026-10-17T06:00:07Z', 'short-date', 'en-US', 'UTC')).toBeUndefined()
    expect(relativeStampOf('soon', 'relative-time', 'en-US', 'UTC')).toBeUndefined()
    expect(relativeStampOf(null, 'relative-time', 'en-US', 'UTC')).toBeUndefined()
  })
})
