/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import {
  computeScrollAreaScrollbarClasses,
  computeScrollAreaThumbClasses,
} from './scroll-area-default-classes'

describe('scroll-area-default-classes', () => {
  test('vertical scrollbar paints a 2-unit wide track that fades in on hover/scroll', () => {
    const out = computeScrollAreaScrollbarClasses({ orientation: 'vertical' })
    expect(out).toContain('w-2')
    expect(out).not.toContain('h-2')
    expect(out).toContain('flex')
    expect(out).toContain('opacity-0')
    expect(out).toContain('transition-opacity')
    // Base UI data-state attributes flip opacity to 1 on interaction.
    expect(out).toContain('hover:opacity-100')
    expect(out).toContain('data-[hovering]:opacity-100')
    expect(out).toContain('data-[scrolling]:opacity-100')
    // Track is transparent — no bg color class.
    expect(out).not.toContain('bg-[var(--sv-')
  })

  test('horizontal scrollbar flips the dimension axis (h-2 instead of w-2)', () => {
    const out = computeScrollAreaScrollbarClasses({ orientation: 'horizontal' })
    expect(out).toContain('h-2')
    expect(out).not.toContain('w-2')
    // Visibility / motion recipe stays identical between orientations.
    expect(out).toContain('opacity-0')
    expect(out).toContain('transition-opacity')
  })

  test('thumb is a pill on border-strong tone, sized by flex-1', () => {
    const out = computeScrollAreaThumbClasses()
    expect(out).toContain('flex-1')
    expect(out).toContain('bg-[var(--sv-border-strong,')
    expect(out).toContain('rounded-[var(--radius-full,')
  })

  /**
   * The scrollbar is chrome an author may retint; the thumb's colour must
   * follow the author rather than sit beside their class waiting for the
   * stylesheet's own emission order to pick a winner.
   */
  test('an author background replaces the thumb tone outright', () => {
    const merged = resolveClasses(computeScrollAreaThumbClasses(), 'bg-emerald-600')
    expect(merged).toContain('bg-emerald-600')
    expect(merged).not.toContain('bg-[var(--sv-border-strong,')
  })

  test('each orientation produces a distinct, non-empty class list', () => {
    const orientations = (['vertical', 'horizontal'] as const).map((orientation) =>
      computeScrollAreaScrollbarClasses({ orientation })
    )
    expect(new Set(orientations).size).toBe(orientations.length)
    for (const classes of [...orientations, computeScrollAreaThumbClasses()]) {
      expect(classes.trim().length).toBeGreaterThan(0)
    }
  })
})
