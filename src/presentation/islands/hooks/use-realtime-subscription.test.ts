/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { liveRefreshOf, resolveRefetchInterval } from './use-realtime-subscription'

describe('resolveRefetchInterval', () => {
  test('a declared interval polls on it; none never polls', () => {
    expect(resolveRefetchInterval(5000)).toBe(5000)
    expect(resolveRefetchInterval(undefined)).toBe(false)
  })
})

describe('liveRefreshOf', () => {
  test('a system read polls on its own interval', () => {
    expect(liveRefreshOf({ system: { pollIntervalMs: 15_000 } })).toBe(15_000)
    expect(liveRefreshOf({ system: {} })).toBeUndefined()
  })

  test('a table source has no timer: it follows its table over the page connection', () => {
    expect(liveRefreshOf({ table: 'tasks' })).toBeUndefined()
    expect(liveRefreshOf({ table: 'tasks', view: 'open' })).toBeUndefined()
    expect(liveRefreshOf(undefined)).toBeUndefined()
  })
})
