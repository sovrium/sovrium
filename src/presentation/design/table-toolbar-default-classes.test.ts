/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { computeButtonDefaultClasses } from './button-default-classes'
import { computeTablePagerButtonClasses } from './table-pager-default-classes'
import {
  computeTableSearchHitClasses,
  computeTableToolbarButtonClasses,
  computeTableToolbarPrimaryButtonClasses,
} from './table-toolbar-default-classes'

const tokens = (classes: string): readonly string[] => classes.split(' ')

describe('table-toolbar-default-classes', () => {
  test('a toolbar button is base-nova outline at sm, raised to the example h-8', () => {
    const out = tokens(computeTableToolbarButtonClasses())
    expect(out).toEqual(expect.arrayContaining(['border-border', 'bg-background', 'h-8', 'px-2.5']))
    expect(out).toContain('aria-expanded:bg-muted')
    expect(out).not.toContain('h-7')
  })

  test('an active toolbar button carries ONE background, the well', () => {
    const backgrounds = tokens(computeTableToolbarButtonClasses({ active: true })).filter((c) =>
      /^bg-(?!clip)/.test(c)
    )
    expect(backgrounds).toEqual(['bg-muted'])
  })

  test('a narrowing control is dashed, as the faceted-filter trigger is', () => {
    expect(tokens(computeTableToolbarButtonClasses({ dashed: true }))).toContain('border-dashed')
    expect(tokens(computeTableToolbarButtonClasses())).not.toContain('border-dashed')
  })

  test('a disabled toolbar button draws the disabled look without the attribute', () => {
    expect(tokens(computeTableToolbarButtonClasses({ disabled: true }))).toEqual(
      expect.arrayContaining(['opacity-50', 'pointer-events-none'])
    )
  })

  test('the primary toolbar button is base-nova default at the same height', () => {
    const out = tokens(computeTableToolbarPrimaryButtonClasses())
    expect(out).toEqual(expect.arrayContaining(['bg-primary', 'text-primary-foreground', 'h-8']))
  })

  test('a search hit is marked with a WELL, never a chromatic highlight', () => {
    const out = computeTableSearchHitClasses()
    expect(out).toBe(`bg-muted`)
    expect(out).not.toMatch(/yellow|amber|warning/)
  })

  test('the pager step button shrinks the shared sm height token-exactly', () => {
    const base = computeButtonDefaultClasses({ variant: 'secondary', size: 'sm' })
    const swapped = computeTablePagerButtonClasses()
    expect(tokens(base)).toContain('h-7')
    expect(tokens(swapped)).toHaveLength(tokens(base).length)
    expect(tokens(swapped).filter((c) => c !== 'h-6')).toEqual(
      tokens(base).filter((c) => c !== 'h-7')
    )
  })
})
