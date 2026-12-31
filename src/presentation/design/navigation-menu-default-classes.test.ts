/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  computeNavMenuChildLinkClasses,
  computeNavMenuContentClasses,
  computeNavMenuPopupClasses,
  computeNavMenuTriggerClasses,
  navPanelId,
} from './navigation-menu-default-classes'

describe('navigation-menu-default-classes', () => {
  test('a navigation-menu trigger is base-nova trigger style: muted ground on hover and while open', () => {
    const out = computeNavMenuTriggerClasses()
    expect(out).toContain('hover:bg-muted')
    expect(out).toContain('data-popup-open:bg-muted/50')
    expect(out).toContain('rounded-lg')
    expect(out).not.toContain('--sv-')
  })

  test('the trigger never dims while disabled, so the server placeholder does not flash', () => {
    expect(computeNavMenuTriggerClasses()).not.toContain('disabled:')
  })

  test('an authored trigger class replaces the recipe but keeps the group marker', () => {
    expect(computeNavMenuTriggerClasses('px-4 text-white')).toBe('group px-4 text-white')
  })

  test('the open panel paints on its content, and the popup around it only sizes', () => {
    expect(computeNavMenuContentClasses()).toContain('bg-popover')
    const popup = computeNavMenuPopupClasses()
    expect(popup).toContain('w-(--popup-width)')
    expect(popup).not.toContain('bg-')
    expect(popup).not.toContain('ring-')
  })

  test('a panel row takes the muted ground on hover and on keyboard focus', () => {
    const out = computeNavMenuChildLinkClasses()
    expect(out).toContain('hover:bg-muted')
    expect(out).toContain('focus:bg-muted')
  })
})

describe('navPanelId', () => {
  const offers = { label: 'Offers', children: [{ label: 'Audit', href: '/offers/audit' }] }

  test('is the same for the same entry, so the server and the island agree', () => {
    expect(navPanelId(offers, 0)).toBe(navPanelId(structuredClone(offers), 0))
    expect(navPanelId(offers, 0)).toMatch(/^nav-panel-[0-9a-z]+-0$/)
  })

  test('differs by position and by content', () => {
    expect(navPanelId(offers, 1)).not.toBe(navPanelId(offers, 0))
    expect(navPanelId({ ...offers, label: 'Work' }, 0)).not.toBe(navPanelId(offers, 0))
  })
})
