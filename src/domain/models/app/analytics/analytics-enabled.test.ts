/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { analyticsIsEnabled } from './analytics-enabled'
import type { App } from '@/domain/models/app'

const app = (analytics: App['analytics']): App => ({ name: 'a', analytics }) as App

describe('analyticsIsEnabled', () => {
  test('an absent block is not enabled', () => {
    expect(analyticsIsEnabled(app(undefined))).toBe(false)
  })

  test('an explicit `false` is not enabled — the case the capability gate missed', () => {
    expect(analyticsIsEnabled(app(false))).toBe(false)
  })

  test('an explicit `true` is enabled', () => {
    expect(analyticsIsEnabled(app(true))).toBe(true)
  })

  test('an options object is enabled', () => {
    expect(analyticsIsEnabled(app({ retentionDays: 30 } as App['analytics']))).toBe(true)
  })
})
