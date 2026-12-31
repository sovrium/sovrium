/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import {
  computeInputDefaultClasses,
  computeInputRecipeClasses,
  computeTextareaDefaultClasses,
} from './input-default-classes'

/** The utilities Tailwind resolves on the padding axis. */
const paddingUtilities = (classes: string): readonly string[] =>
  classes.split(' ').filter((c) => /^p[xytrblse]?-/.test(c))

describe('computeInputDefaultClasses', () => {
  test('is shadcn/ui Input: the input border, a transparent fill, the ring on focus', () => {
    const out = computeInputDefaultClasses()
    expect(out).toContain('h-8 w-full min-w-0 rounded-lg border border-input bg-transparent')
    expect(out).toContain(
      'focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'
    )
    expect(out).toContain('aria-invalid:border-destructive')
    expect(out).not.toContain('--sv-')
  })

  test('an error drawn without its attribute takes the invalid look', () => {
    const out = computeInputDefaultClasses({ state: 'error' })
    expect(out).toContain('border-destructive ring-3 ring-destructive/20')
  })

  test('a disabled field drawn without its attribute takes the disabled look', () => {
    const out = computeInputDefaultClasses({ state: 'disabled' })
    expect(out).toContain('cursor-not-allowed bg-input/50 opacity-50')
  })

  test('readonly has no look of its own in shadcn/ui', () => {
    expect(computeInputDefaultClasses({ state: 'readonly' })).toBe(computeInputDefaultClasses())
  })

  /**
   * The author wins on a shared property, and wins by DELETION: the recipe's
   * own padding is gone from the merged list rather than sitting beside the
   * author's waiting for the stylesheet to arbitrate.
   */
  test('an author padding replaces the recipe padding outright', () => {
    const merged = resolveClasses(computeInputDefaultClasses(), 'p-8')
    expect(paddingUtilities(merged)).toEqual(['p-8'])
  })

  /** The focus ring is a floor: restyling the field must not remove it. */
  test('the focus ring survives an author trying to remove it', () => {
    const merged = resolveClasses(
      computeInputDefaultClasses(),
      undefined,
      'focus-visible:ring-0',
      'focus-visible:ring-3'
    )
    expect(merged).toContain('focus-visible:ring-3')
    expect(merged).not.toContain('focus-visible:ring-0')
  })
})

describe('computeTextareaDefaultClasses', () => {
  test('is shadcn/ui Textarea: content-sized, the input border, the same focus ring', () => {
    const out = computeTextareaDefaultClasses()
    expect(out).toContain('field-sizing-content min-h-16')
    expect(out).toContain('border border-input')
    expect(out).toContain('focus-visible:ring-ring/50')
  })
})

describe('computeInputRecipeClasses', () => {
  test('is the input at its default state', () => {
    expect(computeInputRecipeClasses()).toBe(computeInputDefaultClasses())
  })
})
