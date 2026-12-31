/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  INHERITED_BREAKPOINT_TOKENS,
  INHERITED_COLOR_TOKENS,
  INHERITED_DARK_COLOR_TOKENS,
  INHERITED_DURATION_TOKENS,
  INHERITED_FONT_TOKENS,
  INHERITED_RADIUS_TOKENS,
  INHERITED_SHADOW_TOKENS,
  INHERITED_SPACING_TOKENS,
  SHADCN_COLOR_ROLES,
  canonicalColorName,
  colorGroundOf,
} from './inherited-tokens'
import {
  parseColorValue,
  parseDimensionValue,
  parseDurationValue,
} from './token-value-dtcg-service'

describe('the inherited default design system', () => {
  test('names the two roles that distinguish an inherited system from an empty one', () => {
    // An app declaring no `design` block still inherits the v1 layer, and its
    // author needs to SEE that. `background` and `foreground` are the roles
    // every app gets for free, so their presence is what separates "inherited
    // the default system" from "emitted an empty object".
    expect(Object.keys(INHERITED_COLOR_TOKENS)).toContain('background')
    expect(Object.keys(INHERITED_COLOR_TOKENS)).toContain('foreground')
  })

  test('every colour parses — an inherited token that reached `unmappable` would be a defect', () => {
    // These values are ours, not an operator's, so any of them failing the
    // parser means the export publishes the platform's own design system as a
    // pile of raw strings.
    const unparseable = Object.entries(INHERITED_COLOR_TOKENS).filter(
      ([, value]) => parseColorValue(value) === undefined
    )

    expect(unparseable).toEqual([])
  })

  test('every radius and duration parses into its DTCG value', () => {
    const badRadii = Object.entries(INHERITED_RADIUS_TOKENS).filter(
      ([, value]) => parseDimensionValue(value) === undefined
    )
    const badDurations = Object.entries(INHERITED_DURATION_TOKENS).filter(
      ([, value]) => parseDurationValue(value) === undefined
    )

    expect(badRadii).toEqual([])
    expect(badDurations).toEqual([])
  })

  test('every token name is DTCG-legal — no `$`, `{`, `}` or `.`', () => {
    const names = [
      ...Object.keys(INHERITED_COLOR_TOKENS),
      ...Object.keys(INHERITED_RADIUS_TOKENS),
      ...Object.keys(INHERITED_DURATION_TOKENS),
      ...Object.keys(INHERITED_FONT_TOKENS),
    ]

    expect(names.length).toBeGreaterThan(0)
    expect(names.filter((name) => /[${}.]/.test(name))).toEqual([])
  })

  test('publishes shadcn names only, never a Sovrium alias of the same slot', () => {
    // The engine emits shadcn's variables (ADR-045 D12), so the palette names
    // them. Publishing a Sovrium alias beside its twin would read as two colours.
    const aliases = ['background-subtle', 'background-raised', 'foreground-muted', 'error']

    expect(aliases.filter((alias) => alias in INHERITED_COLOR_TOKENS)).toEqual([])
    expect(Object.keys(INHERITED_COLOR_TOKENS)).toEqual([...SHADCN_COLOR_ROLES])
  })

  test('carries the dark default of every inherited colour', () => {
    expect(Object.keys(INHERITED_DARK_COLOR_TOKENS)).toEqual([...SHADCN_COLOR_ROLES])
    expect(INHERITED_DARK_COLOR_TOKENS['background']).toBe('oklch(0.145 0 0)')
  })

  test('names an author key by its shadcn twin, and an extension key by itself', () => {
    expect(canonicalColorName('background-raised')).toBe('card')
    expect(canonicalColorName('error')).toBe('destructive')
    expect(canonicalColorName('primary')).toBe('primary')
    expect(canonicalColorName('primary-hover')).toBe('primary-hover')
  })

  test('reads each foreground on its own surface, everything else on background', () => {
    expect(colorGroundOf('primary-foreground')).toBe('primary')
    expect(colorGroundOf('muted-foreground')).toBe('muted')
    expect(colorGroundOf('foreground')).toBe('background')
    expect(colorGroundOf('border')).toBe('background')
  })

  test('declares no inherited spacing scale, deliberately', () => {
    // Sovrium's components take spacing from raw Tailwind utilities, so there
    // is no platform spacing token an author could override — and publishing
    // one would advertise an override that changes nothing.
    expect(INHERITED_SPACING_TOKENS).toEqual({})
  })

  test('gives each font category an ordered stack ending in a generic family', () => {
    // The tail is what a reader actually sees while the webfont loads, so a
    // stack that ended at a named font would describe a state no browser is in.
    const generics = new Set(['sans-serif', 'serif', 'monospace'])

    for (const [category, stack] of Object.entries(INHERITED_FONT_TOKENS)) {
      expect(stack.length, category).toBeGreaterThan(1)
      expect(generics.has(stack[stack.length - 1] ?? ''), category).toBe(true)
    }
  })
  test('inherits the breakpoint scale an app responds at whether or not it declared one', () => {
    // `theme.breakpoints` OVERRIDES one entry of Tailwind's default scale; it
    // does not replace it. An app declaring only `md` still fires `lg:`, so a
    // breakpoint group built from the declaration alone describes the config
    // rather than the app — which is the one thing an author cannot learn by
    // re-reading their own config.
    expect(Object.keys(INHERITED_BREAKPOINT_TOKENS)).toEqual(['sm', 'md', 'lg', 'xl', '2xl'])
  })

  test('every inherited breakpoint parses into a DTCG dimension', () => {
    // An inherited threshold that reached `unmappable` would publish the
    // platform's own scale as unrepresentable.
    for (const [name, value] of Object.entries(INHERITED_BREAKPOINT_TOKENS)) {
      expect(parseDimensionValue(value), name).toBeDefined()
    }
  })

  test('the breakpoint scale ascends, so a rendered specimen reads as a scale', () => {
    const widths = Object.values(INHERITED_BREAKPOINT_TOKENS).map(
      (value) => parseDimensionValue(value)?.value ?? 0
    )
    const ascending = [...widths].sort((left, right) => left - right)

    expect(widths).toEqual(ascending)
  })

  test('publishes the three elevation steps the engine casts, none of them `none`', () => {
    // The Foundations panel reads this table to CAST each step on a real card.
    // A missing step is a step an operator cannot see; a `none` step is a card
    // that does not lift, which is indistinguishable from a broken render.
    //
    // Three, not five: a step earns its place by naming a situation a surface
    // is actually in — resting on the page, anchored to a trigger, floating
    // free of it. A step an operator cannot tell from its neighbour is a choice
    // they cannot make.
    expect(Object.keys(INHERITED_SHADOW_TOKENS)).toEqual(['sm', 'md', 'lg'])
    expect(Object.values(INHERITED_SHADOW_TOKENS).filter((value) => value === 'none')).toEqual([])
  })

  test('the elevation ramp is a ramp — every step differs from every other', () => {
    // A table of identical strings satisfies "the steps are disclosed" while
    // drawing one shadow three times, which is the exact failure the console
    // exists to make visible.
    const cast = Object.values(INHERITED_SHADOW_TOKENS)

    expect(new Set(cast).size).toBe(cast.length)
  })
})
