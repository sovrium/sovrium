/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import { computeDatePopupClasses, computeDateTriggerClasses } from './date-default-classes'

describe('date-default-classes', () => {
  test('trigger ships bordered raised surface + focus-visible ring + aria-expanded open state', () => {
    const out = computeDateTriggerClasses()
    expect(out).toContain('border-border')
    expect(out).toContain('bg-card')
    expect(out).toContain('focus-visible:ring-ring')
    expect(out).toContain('aria-expanded:border-ring')
  })

  test('trigger is bounded by its border alone and casts no resting shadow', () => {
    const out = computeDateTriggerClasses()
    // The border is what separates the trigger from the page; adding an
    // elevation on top would state the same edge twice. Both halves are
    // asserted so an emptied recipe still fails the test.
    expect(out).toContain('border-border')
    expect(out).not.toContain('shadow-[')
  })

  test('trigger disabled state adds cursor-not-allowed + opacity', () => {
    const out = computeDateTriggerClasses({ state: 'disabled' })
    expect(out).toContain('cursor-not-allowed')
    expect(out).toContain('opacity-50')
  })

  test('popup uses bg-overlay surface + shadow-lg elevation + radius-lg', () => {
    const out = computeDatePopupClasses()
    expect(out).toContain('bg-popover')
    expect(out).toContain('shadow-[var(--shadow-lg,')
    expect(out).toContain('rounded-[var(--radius-lg,')
    expect(out).toContain('z-50')
  })

  /**
   * (b) The trigger is the date picker's only keyboard entry point; its focus
   * ring is a floor an author must not be able to restyle away.
   */
  test('the trigger focus ring survives an author trying to remove it', () => {
    const merged = resolveClasses(
      computeDateTriggerClasses(),
      undefined,
      'focus-visible:ring-0',
      'focus-visible:ring-2'
    )
    expect(merged).toContain('focus-visible:ring-2')
    expect(merged).not.toContain('focus-visible:ring-0')
  })

  test('an author background replaces the trigger surface outright', () => {
    const merged = resolveClasses(computeDateTriggerClasses(), 'bg-emerald-600')
    expect(merged).toContain('bg-emerald-600')
    expect(merged).not.toContain('bg-card')
  })
})
