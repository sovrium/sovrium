/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import { serverClockStamp } from './analytics-event-clock'

const original = process.env['SOVRIUM_DEV_CLOCK']

afterEach(() => {
  if (original === undefined) delete process.env['SOVRIUM_DEV_CLOCK']
  else process.env['SOVRIUM_DEV_CLOCK'] = original
})

describe('serverClockStamp', () => {
  test("stamps this server's own time, so the database's clock is never the one read", () => {
    delete process.env['SOVRIUM_DEV_CLOCK']
    const before = Date.now()
    const { timestamp } = serverClockStamp()
    expect(timestamp.getTime()).toBeGreaterThanOrEqual(before)
    expect(timestamp.getTime()).toBeLessThanOrEqual(Date.now())
  })

  test('stamps the pinned instant on a development server whose clock is pinned', () => {
    process.env['SOVRIUM_DEV_CLOCK'] = '2026-09-15T12:00:00Z'
    expect(serverClockStamp().timestamp.toISOString()).toBe('2026-09-15T12:00:00.000Z')
  })
})
