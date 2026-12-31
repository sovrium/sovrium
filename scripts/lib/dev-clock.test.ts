/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DEV_CLOCK_ENV, parseClock } from './dev-clock'

describe('parseClock', () => {
  test('takes an ISO instant with an offset or Z', () => {
    expect(parseClock('2026-09-24T10:00:00+02:00').toISOString()).toBe('2026-09-24T08:00:00.000Z')
    expect(parseClock('2026-09-24T08:00:00Z').getTime()).toBe(Date.UTC(2026, 8, 24, 8))
  })

  test('refuses a local time, which would read in the machine zone', () => {
    expect(() => parseClock('2026-09-24T10:00:00')).toThrow(/offset or Z/)
    expect(() => parseClock('tomorrow')).toThrow(/offset or Z/)
  })
})

describe('DEV_CLOCK_ENV', () => {
  test("is the engine's variable name", () => {
    expect(DEV_CLOCK_ENV).toBe('SOVRIUM_DEV_CLOCK')
  })
})
