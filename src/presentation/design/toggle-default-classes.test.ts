/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  computeSwitchThumbClasses,
  computeSwitchTrackClasses,
  computeToggleClasses,
  computeToggleGroupClasses,
  computeToggleGroupItemClasses,
} from './toggle-default-classes'

describe('toggle-default-classes', () => {
  test('a toggle is shadcn/ui Toggle: muted when pressed, the ring on focus', () => {
    const out = computeToggleClasses()
    expect(out).toContain('aria-pressed:bg-muted')
    expect(out).toContain('focus-visible:ring-ring/50')
    expect(out).toContain('bg-transparent')
    expect(out).toContain('h-8 min-w-8')
  })

  test('the outline variant adds the input border, and each size is its own', () => {
    expect(computeToggleClasses({ variant: 'outline' })).toContain('border border-input')
    const sizes = (['sm', 'default', 'lg'] as const).map((size) => computeToggleClasses({ size }))
    expect(new Set(sizes).size).toBe(sizes.length)
  })

  test('a toggle-group item composes the toggle recipe under the group spacing rules', () => {
    expect(computeToggleGroupClasses()).toContain('gap-[--spacing(var(--gap))]')
    const item = computeToggleGroupItemClasses()
    expect(item).toContain('group-data-[spacing=0]/toggle-group:rounded-none')
    expect(item).toContain('aria-pressed:bg-muted')
  })

  test('the switch reads its size from data-size, input off and primary on', () => {
    const track = computeSwitchTrackClasses()
    expect(track).toContain('data-[size=default]:h-[18.4px]')
    expect(track).toContain('data-unchecked:bg-input')
    expect(track).toContain('data-checked:bg-primary')
    const thumb = computeSwitchThumbClasses()
    expect(thumb).toContain('group-data-[size=default]/switch:size-4')
    expect(thumb).toContain('bg-background')
  })

  test('no part reads a retired --sv-* variable', () => {
    for (const classes of [
      computeToggleClasses(),
      computeToggleGroupClasses(),
      computeToggleGroupItemClasses(),
      computeSwitchTrackClasses(),
      computeSwitchThumbClasses(),
    ]) {
      expect(classes).not.toContain('--sv-')
    }
  })
})
