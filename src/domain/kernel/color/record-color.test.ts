/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import { contrastRatio } from './color-contrast'
import { hashStringToIndex, resolveRecordColor } from './record-color'

/** The timeline's shipped fallback palette. */
const PALETTE = ['#3b82f6', '#22c55e', '#f59e0b', '#ef4444', '#8b5cf6', '#14b8a6', '#ec4899']

const STAGE_COLORS = { discovery: '#FDE68A', build: '#1E3A8A', launch: '#16A34A' }

describe('resolveRecordColor', () => {
  it('paints the declared hex verbatim, never a palette entry', () => {
    expect(resolveRecordColor('discovery', STAGE_COLORS, PALETTE)?.fill).toBe('#FDE68A')
    expect(resolveRecordColor('build', STAGE_COLORS, PALETTE)?.fill).toBe('#1E3A8A')
  })

  it('derives an AA foreground per fill, in both directions', () => {
    const pale = resolveRecordColor('discovery', STAGE_COLORS, PALETTE)
    const dark = resolveRecordColor('build', STAGE_COLORS, PALETTE)
    expect(pale?.foreground).not.toBe(dark?.foreground)
    expect(contrastRatio(pale!.fill, pale!.foreground)!).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(dark!.fill, dark!.foreground)!).toBeGreaterThanOrEqual(4.5)
  })

  it('falls back to the palette for a value that declares no colour', () => {
    const alpha = resolveRecordColor('alpha', undefined, PALETTE)
    const beta = resolveRecordColor('beta', undefined, PALETTE)
    expect(PALETTE).toContain(alpha!.fill)
    expect(alpha!.fill).not.toBe(beta!.fill)
  })

  it('never leaks a declared hue onto a field that declared none', () => {
    for (const value of ['alpha', 'beta']) {
      const resolved = resolveRecordColor(value, undefined, PALETTE)
      expect(Object.values(STAGE_COLORS)).not.toContain(resolved!.fill)
    }
  })

  it('keys the fallback on the VALUE, so the surrounding record set cannot move it', () => {
    // Colour follows the record, not its place in the list: deleting an
    // unrelated record recolours nothing after it.
    const first = resolveRecordColor('beta', undefined, PALETTE)
    const again = resolveRecordColor('beta', undefined, PALETTE)
    expect(again!.fill).toBe(first!.fill)
    expect(resolveRecordColor('beta', undefined, PALETTE.slice(0, 5))!.fill).toBe(
      PALETTE[hashStringToIndex('beta', 5)]!
    )
  })

  it('paints nothing for an undeclared value when the surface has no fallback palette', () => {
    // A surface that never invented a hue must not start.
    expect(resolveRecordColor('alpha', undefined, [])).toBeUndefined()
    expect(resolveRecordColor('discovery', STAGE_COLORS, [])?.fill).toBe('#FDE68A')
  })
})

describe('hashStringToIndex', () => {
  it('stays inside the palette bounds for every input', () => {
    for (const value of ['', 'a', 'alpha', 'beta', 'a much longer option value', '✓ unicode']) {
      const index = hashStringToIndex(value, PALETTE.length)
      expect(index).toBeGreaterThanOrEqual(0)
      expect(index).toBeLessThan(PALETTE.length)
    }
  })
})
