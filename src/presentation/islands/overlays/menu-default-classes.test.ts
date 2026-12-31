/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  computeMenuItemClasses,
  computeMenuItemToggleThumbClasses,
  computeMenuItemToggleTrackClasses,
  computeMenuPopupClasses,
  computeMenuSeparatorClasses,
  computeMenuShortcutClasses,
  computeMenuTriggerClasses,
  computeMenubarContainerClasses,
} from './menu-default-classes'

describe('menu-default-classes (shadcn/ui dropdown-menu, context-menu, menubar)', () => {
  test('the panel is outlined by a ring, never a border', () => {
    const panel = computeMenuPopupClasses()
    expect(panel).toContain('bg-popover')
    expect(panel).toContain('ring-1 ring-foreground/10')
    expect(panel.split(' ')).not.toContain('border')
    expect(panel).toContain('data-open:animate-in')
  })

  test('each menu takes base-nova minimum panel width', () => {
    expect(computeMenuPopupClasses({ kind: 'dropdown-menu' })).toContain('min-w-32')
    expect(computeMenuPopupClasses({ kind: 'context-menu' })).toContain('min-w-36')
    expect(computeMenuPopupClasses({ kind: 'menubar' })).toContain('min-w-36')
  })

  test('the inverted panel swaps the surface and keeps the frame', () => {
    const inverted = computeMenuPopupClasses({ variant: 'inverted' })
    expect(inverted).toContain('bg-primary text-primary-foreground')
    expect(inverted).not.toContain('bg-popover')
    expect(inverted).toContain('rounded-lg p-1')
  })

  test('a row highlights in the accent colour, a destructive row in a destructive tint', () => {
    expect(computeMenuItemClasses()).toContain('data-highlighted:bg-accent')
    // The accent fill is the focus indicator: the global link focus ring is cancelled.
    expect(computeMenuItemClasses()).toContain('focus-visible:ring-0')
    const destructive = computeMenuItemClasses({ variant: 'destructive' })
    expect(destructive).toContain('text-destructive')
    expect(destructive).toContain('data-highlighted:bg-destructive/10')
  })

  test('the separator and the shortcut follow base-nova', () => {
    expect(computeMenuSeparatorClasses()).toBe('-mx-1 my-1 h-px bg-border')
    expect(computeMenuShortcutClasses()).toContain('ml-auto text-xs tracking-widest')
  })

  test('the menubar is a bordered strip whose triggers mute while open', () => {
    expect(computeMenubarContainerClasses()).toContain('rounded-lg border')
    expect(computeMenuTriggerClasses()).toContain('aria-expanded:bg-muted')
  })

  /**
   * The toggle's track and thumb are painted onto a Base UI indicator in a live
   * menu and onto a hand-attributed span in a drawing: both express state as
   * `data-checked`, and the thumb reads it through the group they both name.
   */
  test('the toggle switch reads its state from a data attribute, through a named group', () => {
    const track = computeMenuItemToggleTrackClasses()
    expect(track).toContain('group/menu-toggle')
    expect(track).toContain('data-[checked]:bg-primary')
    expect(track).toContain('bg-input')
    expect(computeMenuItemToggleThumbClasses()).toContain(
      'group-data-[checked]/menu-toggle:translate-x-[calc(100%+2px)]'
    )
  })

  test('the thumb travel lands flush against the far edge of the track', () => {
    // w-7 (28px) less a 1px border each side = 26px inner; size-3 = 12px; so
    // the travel is 14px, which is the thumb width plus 2px.
    expect(computeMenuItemToggleTrackClasses()).toContain('h-4 w-7')
    expect(computeMenuItemToggleTrackClasses()).toContain('border border-transparent')
    expect(computeMenuItemToggleThumbClasses()).toContain('size-3')
  })
})
