/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What this file asserts, and what it deliberately does not.
 *
 * It does NOT pin geometry as literals (`toContain('px-3 py-2.5')`,
 * `toBe(24)`). That restates the source rather than testing it: it passes for
 * any string containing those characters, fails the moment somebody retunes a
 * step by a pixel, and catches nothing a reader of the recipe could not already
 * see. Exact pixel geometry is a VISUAL contract, which no unit test holds.
 *
 * What IS load-bearing about the chart recipe, and therefore asserted here:
 *
 *   1. WHICH ROLE TOKEN each part paints with — the design vocabulary. Getting
 *      `border` vs `muted-foreground` wrong on an axis is invisible to
 *      typecheck and invisible to lint.
 *   2. That the SVG constants are `var()` EXPRESSIONS, not class names. They
 *      are handed to SVG presentation attributes; a Tailwind class there paints
 *      nothing. This is the assertion that would catch somebody "helpfully"
 *      converting them.
 *   3. That every var-backed value carries a LITERAL FALLBACK, since the whole
 *      point of the `v()` pattern is that an island paints correctly with the
 *      theme layer absent (`ECO_DESIGN_LAYER=off`).
 *   4. That the shell carries no height, because two callers use that element
 *      as their `ParentSize` measuring parent and a height baked in here would
 *      collide with the height they must append.
 */

import { describe, expect, test } from 'bun:test'
import {
  CHART_AREA_FILL_OPACITY,
  CHART_AXIS_LABEL_FILL,
  CHART_AXIS_TICK_FILL,
  CHART_POINT_FILL,
  computeChartBodyClasses,
  computeChartShellClasses,
} from './chart-default-classes'

/** Every SVG paint constant the recipe exports, by the role it is meant to spend. */
const SVG_PAINTS = {
  'axis title': [CHART_AXIS_LABEL_FILL, 'muted-foreground'],
  'axis tick': [CHART_AXIS_TICK_FILL, 'muted-foreground'],
  'line point': [CHART_POINT_FILL, 'card'],
} as const

describe('chart SVG paint constants', () => {
  test.each(Object.entries(SVG_PAINTS))(
    '%s spends its intended role token',
    (_part, [value, role]) => {
      expect(value).toContain(`var(--${role},`)
    }
  )

  test.each(Object.entries(SVG_PAINTS))(
    '%s is a bare var() expression, never a Tailwind class',
    (_part, [value]) => {
      // An SVG presentation attribute resolves `var(...)` directly. A class
      // there (`stroke-[var(--border,…)]`) paints nothing at all, and would
      // additionally have to survive a candidate-corpus regeneration to exist.
      expect(value.startsWith('var(--')).toBe(true)
      expect(value).not.toContain('-[')
    }
  )

  test.each(Object.entries(SVG_PAINTS))(
    '%s carries a literal fallback so it paints without the theme layer',
    (_part, [value, role]) => {
      const fallback = value.slice(`var(--${role},`.length, -1)
      expect(fallback.length).toBeGreaterThan(0)
      expect(fallback).not.toContain('var(')
    }
  )
})

/**
 * Whether a class gives its box a definite height — by declaring one outright,
 * by flooring one, or by deriving one from an aspect RATIO over the width.
 *
 * All three spellings count because `ParentSize` does not care which produced
 * the height, only that the parent has one before it measures.
 */
const resolvesHeight = (c: string): boolean =>
  c.startsWith('h-') || c.startsWith('min-h-') || c.startsWith('aspect-')

describe('computeChartShellClasses', () => {
  test('paints the card chrome through the var-fallback pattern', () => {
    const out = computeChartShellClasses()
    expect(out).toContain('border-border')
    expect(out).toContain('rounded-[var(--radius-md,')
    expect(out).toContain('bg-card')
  })

  test('carries NO fixed height, because every caller measures the body inside it', () => {
    // The card must stay auto-height or its padding plus legend overflow it.
    // A canvas appending its own `h-80` here and measuring the CARD would,
    // after the border and `py-2.5`, leave a 298px plot against the body's 288
    // — the 10px disagreement a pages chart spec pins. The height lives on the
    // body alone (asserted below).
    expect(
      computeChartShellClasses()
        .split(' ')
        .some((c) => c.startsWith('h-') && c !== 'h-full')
    ).toBe(false)
  })

  test('takes a height its host declares, and lets the body shrink to it', () => {
    const shell = computeChartShellClasses().split(' ')
    expect(shell).toEqual(expect.arrayContaining(['h-full', 'flex', 'flex-col']))
    expect(computeChartBodyClasses().split(' ')).toContain('max-h-full')
    expect(computeChartBodyClasses({ beside: true }).split(' ')).toContain('max-h-full')
  })

  test('the measured body DOES resolve a height, or ParentSize reports zero', () => {
    // `ParentSize` reports zero for a parent whose height is auto, and the SVG
    // then never draws — so the body has to resolve one. Do NOT read this as
    // "the body has an `h-` class": the height comes from an aspect RATIO over
    // the definite width, held above a `min-h-` floor. What is pinned is that a
    // height is resolved at all, which is the half `ParentSize` depends on;
    // WHICH mechanism resolves it is a design call.
    //
    // Both forms, because they are two spellings of the ONE height rule and
    // either could lose it independently — the stacked body and the flex item
    // that sits beside a left/right legend.
    expect(computeChartBodyClasses().split(' ').some(resolvesHeight)).toBe(true)
    expect(computeChartBodyClasses({ beside: true }).split(' ').some(resolvesHeight)).toBe(true)
  })
})

describe('series marks', () => {
  test('an area fills at the canvas opacity, and stays translucent', () => {
    expect(CHART_AREA_FILL_OPACITY).toBeGreaterThan(0)
    expect(CHART_AREA_FILL_OPACITY).toBeLessThan(1)
  })
})
