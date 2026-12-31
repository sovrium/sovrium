/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import {
  computeComboboxEmptyClasses,
  computeComboboxInputClasses,
  computeComboboxInputGroupClasses,
  computeComboboxItemClasses,
  computeComboboxListClasses,
  computeComboboxPopupClasses,
  computeNativeSelectClasses,
  computeNativeSelectWrapperClasses,
  computeSelectIconClasses,
  computeSelectItemClasses,
  computeSelectItemIndicatorClasses,
  computeSelectLabelClasses,
  computeSelectListClasses,
  computeSelectPopupClasses,
  computeSelectTriggerClasses,
} from './select-default-classes'

const ALL = [
  computeSelectTriggerClasses(),
  computeSelectPopupClasses(),
  computeSelectListClasses(),
  computeSelectItemClasses(),
  computeSelectItemIndicatorClasses(),
  computeSelectIconClasses(),
  computeSelectLabelClasses(),
  computeComboboxInputGroupClasses(),
  computeComboboxInputClasses(),
  computeComboboxPopupClasses(),
  computeComboboxListClasses(),
  computeComboboxItemClasses(),
  computeComboboxEmptyClasses(),
  computeNativeSelectWrapperClasses(),
  computeNativeSelectClasses(),
]

describe('select-default-classes', () => {
  test('the trigger is shadcn/ui SelectTrigger: sized by data-size, the ring on focus', () => {
    const out = computeSelectTriggerClasses()
    expect(out).toContain('rounded-lg border border-input bg-transparent')
    expect(out).toContain('data-[size=default]:h-8')
    expect(out).toContain('data-placeholder:text-muted-foreground')
    expect(out).toContain(
      'focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'
    )
  })

  test('the popup is shadcn/ui SelectContent: popover surface, ring edge, open/close motion', () => {
    const out = computeSelectPopupClasses()
    expect(out).toContain('bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10')
    expect(out).toContain('max-h-(--available-height)')
    expect(out).toContain('data-open:animate-in')
    expect(out).toContain('data-closed:animate-out')
  })

  test('an option is highlighted on the accent colour, its check pinned to the end', () => {
    expect(computeSelectItemClasses()).toContain('focus:bg-accent')
    expect(computeComboboxItemClasses()).toContain('data-highlighted:bg-accent')
    expect(computeSelectItemIndicatorClasses()).toContain('absolute right-2')
  })

  test('the chevron does not turn: shadcn/ui draws it still', () => {
    expect(computeSelectIconClasses()).not.toContain('rotate')
  })

  test('the combobox field and its trigger share one input-group box', () => {
    expect(computeComboboxInputGroupClasses()).toContain('rounded-lg border border-input')
    expect(computeComboboxInputClasses()).toContain('border-0')
    expect(computeComboboxEmptyClasses()).toContain('group-data-empty/combobox-content:flex')
  })

  test('the native select leaves room for its chevron', () => {
    expect(computeNativeSelectClasses()).toContain('appearance-none')
    expect(computeNativeSelectClasses()).toContain('pr-8')
    expect(computeNativeSelectWrapperClasses()).toContain('relative w-fit')
  })

  /** The focus ring is a floor: restyling the trigger must not remove it. */
  test('the trigger focus ring survives an author trying to remove it', () => {
    const merged = resolveClasses(
      computeSelectTriggerClasses(),
      undefined,
      'focus-visible:ring-0',
      'focus-visible:ring-3'
    )
    expect(merged).toContain('focus-visible:ring-3')
    expect(merged).not.toContain('focus-visible:ring-0')
  })

  test('no part reads a retired --sv-* variable', () => {
    for (const classes of ALL) expect(classes).not.toContain('--sv-')
  })
})
