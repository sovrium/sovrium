/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { CATALOG_COMPONENT_CATEGORIES } from '@/domain/models/app/pages/components/component-types/catalog'
import { statesOfCategory } from './state-vocabulary'
import { variantStateCells } from './variant-state-cells'

const VARIANTS = [{ value: 'default' }, { value: 'destructive' }] as const
const STATES = [
  { state: 'default', source: 'rendered', scope: 'component' },
  { state: 'hover', source: 'depicted', scope: 'component' },
] as const

describe('variantStateCells', () => {
  test('draws every variant in every state, variants OUTER and states INNER', () => {
    // The order is contract, not accident: it is the reading order of the drawn
    // matrix — one row per variant, states as its columns — so a page rendering
    // these in receipt order reproduces that layout without declaring a sort it
    // has no operator for.
    expect(variantStateCells(VARIANTS, STATES)).toEqual([
      {
        variant: 'default',
        state: 'default',
        source: 'rendered',
        scope: 'component',
        exhibit: true,
      },
      { variant: 'default', state: 'hover', source: 'depicted', scope: 'component', exhibit: true },
      {
        variant: 'destructive',
        state: 'default',
        source: 'rendered',
        scope: 'component',
        exhibit: false,
      },
      {
        variant: 'destructive',
        state: 'hover',
        source: 'depicted',
        scope: 'component',
        exhibit: false,
      },
    ])
  })

  test('carries the state SOURCE onto each cell, not only onto the first', () => {
    // A cell is what a page renders, and a page cannot join two arrays. Without
    // the source on every cell a matrix would present a depicted `hover`
    // exactly as it presents a rendered `disabled`.
    const cells = variantStateCells(VARIANTS, STATES)
    expect(cells.filter((cell) => cell.source === 'depicted')).toHaveLength(2)
    expect(cells.filter((cell) => cell.source === 'rendered')).toHaveLength(2)
  })

  test('marks the FIRST variant’s run as the exhibit — exactly one cell per state', () => {
    // The invariant an admin design system spec reads back: `data-design-state`
    // answers "which states does this type have", so a page stamping every cell
    // gives that question one answer per variant. Asserted per STATE rather than
    // as a total, because a total is satisfied by an implementation marking two
    // cells of one state and none of another.
    const cells = variantStateCells(VARIANTS, STATES)
    for (const { state } of STATES) {
      expect(cells.filter((cell) => cell.exhibit && cell.state === state)).toHaveLength(1)
    }
    expect(cells.filter((cell) => cell.exhibit)).toHaveLength(STATES.length)
  })

  test('reads the exhibit from POSITION, never from the variant’s name', () => {
    // The discriminating half: gating on `variant eq 'default'` would pass
    // against every catalogued type that carries both axes, because all three
    // of them happen to spell their first variant `default`. Here the first
    // variant is NOT `default` and `default` is not first, so a name-derived
    // implementation marks the wrong run — and a `default`-less axis marks
    // nothing at all.
    const renamed = [{ value: 'primary' }, { value: 'default' }] as const
    const cells = variantStateCells(renamed, STATES)
    expect(cells.filter((cell) => cell.exhibit).map((cell) => cell.variant)).toEqual([
      'primary',
      'primary',
    ])

    const noDefault = [{ value: 'solid' }, { value: 'ghost' }] as const
    expect(variantStateCells(noDefault, STATES).filter((cell) => cell.exhibit)).toHaveLength(
      STATES.length
    )
  })

  test('is EMPTY when either axis is empty — including when the other is not', () => {
    // Both halves matter. Asserting only the both-empty case would pass against
    // an implementation that fell back to a synthetic column for a missing
    // axis, which is exactly what the DRAWING side does and what the published
    // product must not do.
    expect(variantStateCells([], STATES)).toEqual([])
    expect(variantStateCells(VARIANTS, [])).toEqual([])
    expect(variantStateCells([], [])).toEqual([])
  })

  test('has exactly variantCount × stateCount cells', () => {
    // The identity the endpoint's two published counts must satisfy. It is
    // asserted over a rectangle rather than a square so a transposed
    // implementation cannot satisfy it by symmetry.
    const threeVariants = [{ value: 'a' }, { value: 'b' }, { value: 'c' }]
    expect(variantStateCells(threeVariants, STATES)).toHaveLength(3 * 2)
  })

  test('every cell names a value from each input axis, and no cell repeats', () => {
    // The discriminating half: the assertions above hold for a function that
    // fabricated cells of the right shape and count. Every cell must come from
    // the axes it was handed, and the product must be a set.
    const cells = variantStateCells(VARIANTS, STATES)
    for (const cell of cells) {
      expect(VARIANTS.map((entry): string => entry.value)).toContain(cell.variant)
      expect(STATES.map((entry): string => entry.state)).toContain(cell.state)
    }
    expect(new Set(cells.map((cell) => `${cell.variant}/${cell.state}`)).size).toBe(cells.length)
  })

  test('answers EMPTY for the categories that draw no states, whatever the variants', () => {
    // The population this actually serves. Ten of the twelve published
    // categories draw no states at all, so a variants-only type publishes no
    // cells — the honest output, and the floor that keeps the emptiness
    // assertion above from being about a hand-made fixture only.
    const stateless = CATALOG_COMPONENT_CATEGORIES.filter(
      (category) => statesOfCategory(category).length === 0
    )
    expect(stateless.length).toBeGreaterThan(0)
    for (const category of stateless) {
      expect(variantStateCells(VARIANTS, statesOfCategory(category))).toEqual([])
    }
  })

  test('draws a real category vocabulary against a real axis', () => {
    // Against the shipped table rather than a fixture, so the module cannot
    // pass while disagreeing with the vocabulary it is a product of.
    const interactive = statesOfCategory('interactive')
    expect(interactive.length).toBeGreaterThan(0)
    const cells = variantStateCells(VARIANTS, interactive)
    expect(cells).toHaveLength(VARIANTS.length * interactive.length)
    expect(cells.map((cell) => cell.state).slice(0, interactive.length)).toEqual(
      interactive.map((entry) => entry.state)
    )
  })

  test('carries the state SCOPE onto each cell, for the same reason as the source', () => {
    // A row-scoped state drawn at component scope paints the whole specimen, so
    // a cell that could not tell the two apart would present `row selected`
    // exactly as it presents `disabled`.
    const rowStates = [{ state: 'row selected', source: 'rendered', scope: 'row' }] as const
    expect(variantStateCells(VARIANTS, rowStates).map((cell) => cell.scope)).toEqual(['row', 'row'])
    expect(variantStateCells(VARIANTS, STATES).every((cell) => cell.scope === 'component')).toBe(
      true
    )
  })
})
