/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { generateDensityLayer } from './density-layer'

describe('generateDensityLayer', () => {
  const ladder = {
    steps: {
      compact: { rowY: '2px', controlH: '24px', buttonH: '20px', gap: '4px', text: '10px' },
      cozy: { rowY: '8px', controlH: '32px', buttonH: '26px', gap: '10px', text: '0.8125rem' },
      roomy: { rowY: '16px', controlH: '44px', buttonH: '36px', gap: '20px', text: '1rem' },
    },
  } as const

  test('emits nothing when the author declares no ladder', () => {
    expect(generateDensityLayer(undefined)).toBe('')
  })

  /**
   * The default step lands at the ROOT selector, not behind an attribute: an
   * attribute-gated default would decode, emit, and change nothing on a page
   * that writes no `[data-density]`.
   */
  test('puts `compact` on the root selector so a declared ladder takes effect', () => {
    const css = generateDensityLayer(ladder)
    const root = css.slice(0, css.indexOf('[data-density'))
    expect(root).toContain(':root {')
    expect(root).toContain('--sv-density-row-y: 2px;')
    expect(root).toContain('--sv-density-control-h: 24px;')
    expect(root).toContain('--sv-density-button-h: 20px;')
    expect(root).toContain('--sv-density-gap: 4px;')
    expect(root).toContain('--sv-density-text: 10px;')
  })

  test('emits every declared step behind its own `[data-density]` selector', () => {
    const css = generateDensityLayer(ladder)
    expect(css).toContain("[data-density='compact']")
    expect(css).toContain("[data-density='cozy']")
    expect(css).toContain("[data-density='roomy']")
    // The alternatives carry their OWN numbers, not the default's.
    expect(css).toContain('--sv-density-row-y: 8px;')
    expect(css).toContain('--sv-density-row-y: 16px;')
  })

  /**
   * Every step declares all four dimensions. A step emitting a subset would
   * INHERIT the other four from whichever step happened to be active, which
   * is the half-declared-step failure `DensityStepSchema` refuses at decode
   * time — this pins that the emitter does not reintroduce it.
   */
  test('emits all five dimensions for every step', () => {
    const css = generateDensityLayer(ladder)
    for (const dimension of ['row-y', 'control-h', 'button-h', 'gap', 'text']) {
      // once at `:root` + once per step block
      expect(css.split(`--sv-density-${dimension}:`).length - 1).toBe(4)
    }
  })
})
