/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { CARD_SLOT_ATTRIBUTES, computeCardClasses } from './card-default-classes'
import { resolveClasses } from './resolve-classes'

describe('card-default-classes', () => {
  test('the card paints the card ground under a faint ring, not a border', () => {
    const out = computeCardClasses()
    expect(out).toContain('bg-card')
    expect(out).toContain('text-card-foreground')
    expect(out).toContain('ring-1 ring-foreground/10')
    expect(out).toContain('rounded-xl')
    expect(out.split(' ')).not.toContain('border')
    expect(out).not.toContain('shadow-none')
  })

  test('the spacing variable pads all four sides and spaces the children', () => {
    const out = computeCardClasses()
    expect(out).toContain('[--card-spacing:--spacing(4)]')
    expect(out).toContain('gap-(--card-spacing)')
    expect(out).toContain('py-(--card-spacing)')
    expect(out).toContain('px-(--card-spacing)')
  })

  test('an author padding replaces the card padding outright', () => {
    const merged = resolveClasses(computeCardClasses(), undefined, 'p-8')
    expect(merged).toContain('p-8')
    expect(merged).not.toContain('px-(--card-spacing)')
    expect(merged).not.toContain('py-(--card-spacing)')
  })

  test('the root names itself as shadcn does', () => {
    expect(CARD_SLOT_ATTRIBUTES).toEqual({ 'data-slot': 'card', 'data-size': 'default' })
  })

  test('no part reads a --sv-* hook', () => {
    expect(computeCardClasses()).not.toContain('--sv-')
  })
})
