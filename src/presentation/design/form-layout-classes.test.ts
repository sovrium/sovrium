/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  computeFormControlClasses,
  computeFormFieldClasses,
  computeFormFieldLabelClasses,
  computeFormRequiredLegendClasses,
  computeFormFieldErrorClasses,
  computeFormGroupClasses,
  computeFormRequiredMarkClasses,
  computeFormGroupLabelClasses,
  computeFormHelpTextClasses,
  computeFormLayoutClasses,
} from './form-layout-classes'

describe('form-layout-classes (shared form design contract)', () => {
  test('the form stack carries no surface chrome of its own', () => {
    // Exact match pins it as layout ONLY — no bg/border/shadow/padding tokens —
    // so it is safe on embedded forms nested in author chrome AND standalone
    // full-page forms. `w-full` defeats the flex-item shrink-wrap inside a
    // centered card so the form spans its container.
    expect(computeFormLayoutClasses()).toBe('flex w-full flex-col gap-3.5')
  })

  test('the control surface carries no width of its own', () => {
    // Pinned as an exact match because four call sites read this one string —
    // `fields.tsx`, both record-picker chromes, and the endpoint form renderer —
    // rather than each holding its own "canonical" copy.
    //
    // `w-full` is deliberately ABSENT: a picker's combobox appends it to fill
    // its column, while the crud-form's own controls do not. Baking it in would
    // make the surface decide the field's layout.
    expect(computeFormControlClasses()).toBe(
      'border-border bg-background text-foreground focus:border-primary focus:ring-primary rounded-md border px-3 py-2 text-sm focus:ring-1 focus:outline-none'
    )
    expect(computeFormControlClasses()).not.toContain('w-full')
  })

  test('a field is one unit: its label sits 4px above its control', () => {
    // A quarter of the inter-field gap, which is what makes a label read as
    // belonging to the control under it rather than floating between two.
    expect(computeFormFieldClasses()).toBe('flex w-full flex-col gap-1')
  })

  test('a field label sits one rung BELOW the control it introduces', () => {
    // Not `text-md`: a step above the control would invert the hierarchy the
    // field exists to express. The caption should not out-weigh the value.
    expect(computeFormFieldLabelClasses()).toBe(
      'text-foreground text-sm leading-[19px] font-medium'
    )
  })

  test('help text is the smallest rung that is still meant to be read', () => {
    // Not `text-sm`, the size of the label above it.
    expect(computeFormHelpTextClasses()).toBe('text-muted-foreground text-xs')
  })

  test('a validation message is set at the label size, on the error tone', () => {
    // A reason the visitor must read to go on is as readable as the label it
    // corrects, never the accessory size of help text.
    const error = computeFormFieldErrorClasses()
    expect(error).toContain('text-sm')
    expect(computeFormFieldLabelClasses()).toContain('text-sm')
    expect(error).toContain('text-error-fg')
    expect(computeFormRequiredLegendClasses()).toBe('text-muted-foreground text-sm')
  })

  test('the required marker takes the solid error tone, not the softer message one', () => {
    // A single glyph at 12px needs the stronger value to register; a whole
    // line of text at that value would shout.
    expect(computeFormRequiredMarkClasses()).toBe('text-destructive')
    expect(computeFormFieldErrorClasses()).not.toContain('text-destructive')
  })

  test('grouped-section content reuses the form rhythm for cross-form consistency', () => {
    expect(computeFormGroupClasses()).toBe('flex flex-col gap-3.5')
  })

  test('a group label is an eyebrow, and does NOT out-rank the fields it introduces', () => {
    // Not `text-lg font-semibold`: larger and heavier than everything under it,
    // it would make a two-group form read as two documents. A group label is a
    // divider with a name on it: it separates without shouting, and it is the
    // same eyebrow the sidebar and the console section labels already use.
    const groupLabel = computeFormGroupLabelClasses()
    const fieldLabel = computeFormFieldLabelClasses()
    expect(groupLabel).toContain('text-xs')
    expect(groupLabel).toContain('uppercase')
    expect(groupLabel).toContain('tracking-[0.04em]')
    expect(groupLabel).toContain('text-muted-foreground')
    expect(groupLabel).not.toContain('text-lg')
    expect(groupLabel).not.toContain('font-semibold')
    // Smaller than the field label it precedes, not larger.
    expect(fieldLabel).toContain('text-sm')
  })

  test('the intra-field gap stays tighter than the inter-field gap', () => {
    // The label→control gap must read as part of one field unit, while adjacent
    // fields stay clearly separated. Guards the rhythm against drift.
    expect(computeFormFieldClasses()).toContain('gap-1')
    expect(computeFormLayoutClasses()).toContain('gap-3.5')
    expect(computeFormFieldClasses()).not.toContain('gap-3.5')
  })
})
