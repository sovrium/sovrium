/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DEFAULT_ECO_PAGE_CACHE, parseEcoPageCache } from './eco-page-cache'

describe('parseEcoPageCache', () => {
  test('unset → eco default (on)', () => {
    expect(parseEcoPageCache({})).toBe('on')
    expect(DEFAULT_ECO_PAGE_CACHE).toBe('on')
  })

  test('explicit "on" → on', () => {
    expect(parseEcoPageCache({ ECO_PAGE_CACHE: 'on' })).toBe('on')
  })

  test('explicit "off" → off (operator opt-out)', () => {
    expect(parseEcoPageCache({ ECO_PAGE_CACHE: 'off' })).toBe('off')
  })

  test('"off" is case-insensitive and whitespace-tolerant', () => {
    expect(parseEcoPageCache({ ECO_PAGE_CACHE: 'OFF' })).toBe('off')
    expect(parseEcoPageCache({ ECO_PAGE_CACHE: '  off  ' })).toBe('off')
    expect(parseEcoPageCache({ ECO_PAGE_CACHE: 'Off' })).toBe('off')
  })

  test('an unset or empty value keeps the eco default (on)', () => {
    expect(parseEcoPageCache({ ECO_PAGE_CACHE: '' })).toBe('on')
    expect(parseEcoPageCache({ ECO_PAGE_CACHE: '   ' })).toBe('on')
    expect(parseEcoPageCache({})).toBe('on')
  })

  // `0` / `false` / `disabled` must not read as `on`, or an operator
  // debugging a stale-page problem keeps serving cached HTML while believing
  // they turned the cache off — and the cache is invisible when it works.
  test('throws on a set-but-unrecognised value instead of reading it as on', () => {
    expect(() => parseEcoPageCache({ ECO_PAGE_CACHE: 'disabled' })).toThrow(
      /Invalid ECO_PAGE_CACHE: expected "on" or "off", got "disabled"/
    )
    for (const falsey of ['0', 'false', 'true']) {
      expect(() => parseEcoPageCache({ ECO_PAGE_CACHE: falsey })).toThrow(/ECO_PAGE_CACHE/)
    }
  })
})
