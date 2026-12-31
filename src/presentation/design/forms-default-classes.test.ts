/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import { computeFormClasses, computeFormSwitchClasses } from './forms-default-classes'

/** The utilities Tailwind resolves on the padding axis. */
const paddingUtilities = (classes: string): readonly string[] =>
  classes.split(' ').filter((c) => /^p[xytrblse]?-/.test(c))

describe('forms-default-classes', () => {
  test('form card paints surface chrome with bg + border + radius + padding, and no shadow', () => {
    const out = computeFormClasses()
    // The RAISED ground, not the page ground. A form is a place to type,
    // and every framed surface you act on sits a shade above the page.
    expect(out).toContain('bg-card')
    expect(out).toContain('border-border')
    expect(out).toContain('rounded-[var(--radius-md,')
    // A panel on the page does not float, so it is BOUNDED rather than lifted:
    // elevation is reserved for a menu, a popover, a dialog, a drawer.
    expect(out).not.toContain('shadow-[')
    // Padded — by how much is a visual decision the screenshot baselines own.
    expect(paddingUtilities(out).length).toBeGreaterThan(0)
  })

  test('form card layout uses flex-column with the shared field rhythm', () => {
    const out = computeFormClasses()
    // The form-layout contract emits `flex w-full flex-col` (the load-bearing
    // `w-full` lets the form fill a centered card instead of shrink-wrapping —
    // see computeFormLayoutClasses), so assert the structural tokens are present
    // rather than a contiguous `flex flex-col` substring.
    expect(out).toContain('flex')
    expect(out).toContain('flex-col')
    expect(out).toContain('gap-')
  })

  test('form card chrome is not painted with the dashed-border dropzone treatment', () => {
    const out = computeFormClasses()
    expect(out).not.toContain('border-dashed')
    expect(out).not.toContain('border-2 ')
  })

  /**
   * A form card is a surface authors re-pad constantly. The merge must hand
   * them theirs and DROP the recipe's, rather than emitting both and letting
   * the stylesheet's own emission order arbitrate.
   */
  test('an author padding replaces the form-card padding outright', () => {
    const merged = resolveClasses(computeFormClasses(), 'p-8')
    expect(paddingUtilities(merged)).toEqual(['p-8'])
  })

  test('the endpoint switch is drawn as shadcn/ui switch on its own colours', () => {
    const out = computeFormSwitchClasses()
    expect(out).toContain('bg-input')
    expect(out).toContain('checked:bg-primary')
    expect(out).toContain('before:bg-background')
    expect(out).toContain('focus-visible:ring-ring/50')
    expect(out).not.toContain('--sv-')
  })
})
