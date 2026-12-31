/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  computeFloatingPositionerClasses,
  computeHoverCardContentClasses,
  computePopoverContentClasses,
  computePopoverDescriptionClasses,
  computePopoverHeaderClasses,
  computePopoverTitleClasses,
} from './popover-default-classes'
import { computeTooltipArrowClasses, computeTooltipContentClasses } from './tooltip-default-classes'

describe('popover, hover-card and tooltip recipes (shadcn/ui)', () => {
  test('popover and hover card are ringed popover panels growing out of their trigger', () => {
    for (const panel of [computePopoverContentClasses(), computeHoverCardContentClasses()]) {
      expect(panel).toContain('bg-popover')
      expect(panel).toContain('ring-1 ring-foreground/10')
      expect(panel).toContain('origin-(--transform-origin)')
      expect(panel).toContain('data-[side=bottom]:slide-in-from-top-2')
    }
    expect(computePopoverContentClasses()).toContain('w-72')
    expect(computeHoverCardContentClasses()).toContain('w-64')
    expect(computeFloatingPositionerClasses()).toBe('isolate z-50')
  })

  test('the popover header follows base-nova', () => {
    expect(computePopoverHeaderClasses()).toContain('flex flex-col gap-0.5')
    expect(computePopoverTitleClasses()).toBe('font-medium')
    expect(computePopoverDescriptionClasses()).toBe('text-muted-foreground')
  })

  test('the tooltip is an inverse chip with an arrow of its own colour', () => {
    expect(computeTooltipContentClasses()).toContain('bg-foreground')
    expect(computeTooltipContentClasses()).toContain('text-background')
    expect(computeTooltipArrowClasses()).toContain('rotate-45')
    expect(computeTooltipArrowClasses()).toContain('bg-foreground')
  })
})
