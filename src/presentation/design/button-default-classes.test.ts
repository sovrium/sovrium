/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What this file asserts, and what it deliberately does not.
 *
 * It does not pin the recipe's geometry as literals — `toContain('h-8 px-3
 * py-1.5')`, `toContain('text-[0.8125rem]')`. That would restate the source
 * rather than test it: the assertion passes for any string containing those
 * characters and fails the moment somebody retunes a step by a pixel, so it
 * costs a test edit on every design change and catches nothing a reader of the
 * recipe could not already see.
 *
 * What is actually load-bearing about a recipe is BEHAVIOUR: which role token
 * it paints with (the design vocabulary), that an author's `className` beats
 * it on a shared property, that the accessibility floor survives that
 * override, and that the variant/size axes are real rather than decorative.
 * Exact pixel geometry is a VISUAL contract and belongs to the design-system
 * screenshot baselines, which compare the rendered result rather than the
 * string that produced it.
 */

import { describe, expect, test } from 'bun:test'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import { computeButtonDefaultClasses, computeSubmitButtonClasses } from './button-default-classes'

/** The utilities Tailwind resolves on the padding axis. */
const paddingUtilities = (classes: string): readonly string[] =>
  classes.split(' ').filter((c) => /^p[xytrblse]?-/.test(c))

describe('computeButtonDefaultClasses', () => {
  test("defaults to base-nova's primary: flat, hovering at 80 % of itself", () => {
    const out = computeButtonDefaultClasses({})
    expect(out).toContain('bg-primary')
    expect(out).toContain('hover:bg-primary/80')
    expect(out).toContain('rounded-lg')
    expect(out).not.toContain('shadow-')
  })

  test('destructive is a tint of the role, not a solid block', () => {
    const out = computeButtonDefaultClasses({ variant: 'destructive' }).split(' ')
    expect(out).toContain('bg-destructive/10')
    expect(out).toContain('text-destructive')
    expect(out).not.toContain('bg-destructive')
  })

  test('one focus ring and no ring offset, on every variant', () => {
    for (const variant of [
      'default',
      'destructive',
      'outline',
      'secondary',
      'ghost',
      'link',
    ] as const) {
      const out = computeButtonDefaultClasses({ variant })
      expect(out).toContain('focus-visible:ring-3')
      expect(out).not.toContain('ring-offset')
    }
  })

  test('a size that names its own radius or type step carries no competing base token', () => {
    // Tailwind orders same-property utilities by name, so a leftover
    // `rounded-lg` would beat `rounded-[min(…)]` whatever the string order.
    const sm = computeButtonDefaultClasses({ size: 'sm' }).split(' ')
    expect(sm).not.toContain('rounded-lg')
    expect(sm).not.toContain('text-sm')
    const outline = computeButtonDefaultClasses({ variant: 'outline' }).split(' ')
    expect(outline).not.toContain('border-transparent')
  })

  test('fab keeps elevation — it is the one button that genuinely floats', () => {
    const out = computeButtonDefaultClasses({ variant: 'fab' })
    expect(out).toContain('shadow-[var(--shadow-md,')
    expect(out).toContain('rounded-[var(--radius-full,')
  })

  test('ghost variant has no fill and no shadow, and fills muted on hover', () => {
    const out = computeButtonDefaultClasses({ variant: 'ghost' })
    expect(out).not.toContain('bg-primary')
    expect(out).toContain('hover:bg-muted')
    expect(out).not.toContain('shadow-')
  })

  test('state=loading dims, blocks pointer, and skips hover-lift / motion', () => {
    const out = computeButtonDefaultClasses({ state: 'loading' })
    expect(out).toContain('opacity-75 cursor-progress')
    expect(out).not.toContain('hover:translate-y')
    expect(out).not.toContain('transition-[transform')
  })

  /**
   * (a) The author wins on a shared property. The recipe carries its own
   * padding on both axes; after the merge the author's is the ONLY one left,
   * which is the difference between tailwind-merge and string concatenation —
   * concatenation leaves both and lets the stylesheet's own emission order
   * pick the winner.
   */
  test('an author padding replaces the recipe padding outright', () => {
    const merged = resolveClasses(computeButtonDefaultClasses({}), 'p-8')
    expect(paddingUtilities(merged)).toEqual(['p-8'])
  })

  /**
   * (b) The focus ring is a floor, not a default. An author may restyle the
   * button freely and must not be able to remove the ring by doing so.
   */
  test('the focus ring survives an author trying to remove it', () => {
    const merged = resolveClasses(
      computeButtonDefaultClasses({}),
      undefined,
      'focus-visible:ring-0',
      'focus-visible:ring-3'
    )
    expect(merged).toContain('focus-visible:ring-3')
    expect(merged).not.toContain('focus-visible:ring-0')
  })

  test('every variant declares the focus-visible floor, not just the default one', () => {
    for (const variant of [
      'default',
      'destructive',
      'outline',
      'secondary',
      'ghost',
      'fab',
    ] as const) {
      expect(computeButtonDefaultClasses({ variant })).toContain('focus-visible:ring-')
    }
  })

  /**
   * (d) Both axes are real. A size that produced the same string as its
   * neighbour would be a vocabulary entry with no effect — the inert-option
   * failure, expressed in a recipe instead of a schema.
   */
  test('each size and each variant produces a distinct, non-empty class list', () => {
    const sizes = (['sm', 'default', 'lg'] as const).map((size) =>
      computeButtonDefaultClasses({ size })
    )
    expect(new Set(sizes).size).toBe(sizes.length)

    const variants = (
      ['default', 'destructive', 'outline', 'secondary', 'ghost', 'link', 'fab'] as const
    ).map((variant) => computeButtonDefaultClasses({ variant }))
    expect(new Set(variants).size).toBe(variants.length)
    for (const classes of [...sizes, ...variants]) expect(classes.trim().length).toBeGreaterThan(0)
  })
})

describe('computeSubmitButtonClasses — a form submit naming its weight', () => {
  test('naming no variant keeps the bare recipe, to the byte', () => {
    expect(computeSubmitButtonClasses(undefined)).toBe(computeButtonDefaultClasses())
  })

  test('default is the recipe with no modifier token', () => {
    expect(computeSubmitButtonClasses('default')).toBe(
      computeButtonDefaultClasses({ variant: 'default' })
    )
  })

  test('another variant wears its recipe and the btn-{variant} token a button carries', () => {
    expect(computeSubmitButtonClasses('secondary')).toBe(
      `${computeButtonDefaultClasses({ variant: 'secondary' })} btn-secondary`
    )
  })
})
