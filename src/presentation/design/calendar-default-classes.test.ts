/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What is load-bearing about the toolbar recipe, and therefore asserted: the
 * row is a wrapping flex row; the arrows' group squares off its joined edges;
 * the title keeps {@link CALENDAR_TITLE_HOOK} and reads in the theme's
 * foreground role, never a `--sv-*` alias. Pixel geometry is not pinned here.
 */

import { describe, expect, test } from 'bun:test'
import {
  CALENDAR_TITLE_HOOK,
  computeCalendarCreateBackdropClasses,
  computeCalendarNavGroupClasses,
  computeCalendarTitleClasses,
  computeCalendarToolbarClasses,
} from './calendar-default-classes'
import { computeDialogOverlayClasses } from './dialog-default-classes'

/** Every class in `out`, as a set, so membership reads as a set operation. */
const classes = (out: string): ReadonlySet<string> => new Set(out.split(' ').filter(Boolean))

describe('computeCalendarToolbarClasses', () => {
  test('lays the row out horizontally with its items centred, wrapping on a narrow page', () => {
    const out = classes(computeCalendarToolbarClasses())
    expect(out.has('flex')).toBe(true)
    expect(out.has('items-center')).toBe(true)
    expect(out.has('flex-wrap')).toBe(true)
  })
})

describe('computeCalendarNavGroupClasses', () => {
  test('joins the two arrows: the second drops its leading border', () => {
    const out = computeCalendarNavGroupClasses()
    expect(out).toContain('[&>[data-slot]~[data-slot]]:border-l-0')
    expect(out).toContain('*:data-slot:rounded-r-none')
  })
})

describe('computeCalendarTitleClasses', () => {
  test('keeps the spec locator hook that replaces FullCalendar.fc-toolbar-title', () => {
    expect(classes(computeCalendarTitleClasses()).has(CALENDAR_TITLE_HOOK)).toBe(true)
    expect(CALENDAR_TITLE_HOOK).toContain('title')
  })

  test('from sm up, claims the free space and truncates rather than wrapping the toolbar taller', () => {
    const out = classes(computeCalendarTitleClasses())
    expect(out.has('sm:flex-1')).toBe(true)
    expect(out.has('min-w-0')).toBe(true)
    expect(out.has('sm:truncate')).toBe(true)
    expect(out.has('sm:order-none')).toBe(true)
  })

  test('below sm, takes a full line of its own above the controls and never truncates', () => {
    const out = classes(computeCalendarTitleClasses())
    expect(out.has('basis-full')).toBe(true)
    expect(out.has('order-first')).toBe(true)
    expect(out.has('truncate')).toBe(false)
    expect(out.has('flex-1')).toBe(false)
  })

  test('reads in the foreground role, with no legacy token alias', () => {
    const out = computeCalendarTitleClasses()
    expect(classes(out).has('text-foreground')).toBe(true)
    expect(out).not.toContain('--sv-')
  })
})

describe('computeCalendarCreateBackdropClasses', () => {
  test("paints base-nova's dialog backdrop, never the retired scrim role", () => {
    const out = classes(computeCalendarCreateBackdropClasses())
    const dialog = classes(computeDialogOverlayClasses())
    for (const token of [
      'fixed',
      'inset-0',
      'bg-black/10',
      'supports-backdrop-filter:backdrop-blur-xs',
    ]) {
      expect(out.has(token)).toBe(true)
      expect(dialog.has(token)).toBe(true)
    }
    expect([...out].some((c) => c.includes('scrim'))).toBe(false)
  })

  test('sits one layer under the create dialog', () => {
    expect(classes(computeCalendarCreateBackdropClasses()).has('z-40')).toBe(true)
  })
})
