/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { parseEcoDesignLayer, DEFAULT_ECO_DESIGN_LAYER } from './eco-design-layer'

describe('parseEcoDesignLayer', () => {
  test('defaults to on (override-channel-aligned)', () => {
    expect(parseEcoDesignLayer({})).toBe('on')
    expect(DEFAULT_ECO_DESIGN_LAYER).toBe('on')
  })

  test('off only when explicitly off (case-insensitive)', () => {
    expect(parseEcoDesignLayer({ ECO_DESIGN_LAYER: 'off' })).toBe('off')
    expect(parseEcoDesignLayer({ ECO_DESIGN_LAYER: 'OFF' })).toBe('off')
    expect(parseEcoDesignLayer({ ECO_DESIGN_LAYER: '  off  ' })).toBe('off')
  })

  test('an unset or empty value keeps the default (opt-out only)', () => {
    expect(parseEcoDesignLayer({ ECO_DESIGN_LAYER: 'on' })).toBe('on')
    expect(parseEcoDesignLayer({ ECO_DESIGN_LAYER: '' })).toBe('on')
    expect(parseEcoDesignLayer({ ECO_DESIGN_LAYER: '   ' })).toBe('on')
    expect(parseEcoDesignLayer({})).toBe('on')
  })

  // `false` / `auto` must not read as `on`, or an operator disabling the
  // layer gets the opposite of what they asked for, with a ~30KB CSS bundle
  // as the only evidence anything has gone wrong.
  test('throws on a set-but-unrecognised value instead of reading it as on', () => {
    expect(() => parseEcoDesignLayer({ ECO_DESIGN_LAYER: 'false' })).toThrow(
      /Invalid ECO_DESIGN_LAYER: expected "on" or "off", got "false"/
    )
    expect(() => parseEcoDesignLayer({ ECO_DESIGN_LAYER: 'auto' })).toThrow(/ECO_DESIGN_LAYER/)
  })
})
