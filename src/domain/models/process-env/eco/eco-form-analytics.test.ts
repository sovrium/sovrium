/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import {
  DEFAULT_ECO_FORM_ANALYTICS,
  parseEcoFormAnalytics,
  type EcoFormAnalyticsMode,
} from './eco-form-analytics'

describe('parseEcoFormAnalytics', () => {
  it('defaults to `on` when the var is unset (recording is opt-OUT)', () => {
    expect(parseEcoFormAnalytics({})).toBe('on')
    expect(DEFAULT_ECO_FORM_ANALYTICS).toBe('on')
  })

  it('resolves the exact string `off` to `off`', () => {
    expect(parseEcoFormAnalytics({ ECO_FORM_ANALYTICS: 'off' })).toBe('off')
  })

  it('resolves `on` to `on`', () => {
    expect(parseEcoFormAnalytics({ ECO_FORM_ANALYTICS: 'on' })).toBe('on')
  })

  it('refuses an unrecognised value instead of quietly recording anyway', () => {
    // Read as `on`, `ECO_FORM_ANALYTICS=disabled` would keep recording every submission while the
    // operator believed they had switched it off. An empty value means "unset" and keeps the
    // default.
    expect(parseEcoFormAnalytics({ ECO_FORM_ANALYTICS: '' })).toBe('on')
    for (const value of ['disabled', 'false', '0', 'no']) {
      expect(() => parseEcoFormAnalytics({ ECO_FORM_ANALYTICS: value })).toThrow(
        /ECO_FORM_ANALYTICS/
      )
    }
  })

  it('trims and case-folds, so a plainly-expressed `off` is honoured', () => {
    // A value the operator clearly meant, such as ` off ` or `OFF`, is either
    // honoured or refused, never silently discarded.
    const resolved: readonly EcoFormAnalyticsMode[] = [' off ', 'OFF', 'Off'].map((value) =>
      parseEcoFormAnalytics({ ECO_FORM_ANALYTICS: value })
    )
    expect(resolved).toEqual(['off', 'off', 'off'])
  })
})
