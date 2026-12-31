/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import {
  computeKbdCapClasses,
  computeKbdChordClasses,
  computeKbdSeparatorClasses,
  computeAudioPlayerClasses,
  computeButtonGroupClasses,
  computeButtonGroupItemClasses,
  computeIconClasses,
  computeIframeClasses,
  computeImageClasses,
  computeLinkClasses,
  computeVideoPlayerClasses,
} from './interactive-content-default-classes'

describe('interactive-content-default-classes', () => {
  test('button-group container paints the rounded surface and casts no shadow', () => {
    const out = computeButtonGroupClasses()
    expect(out).toContain('rounded-[var(--radius-md,')
    // The member buttons carry their own borders, so an elevation under the
    // group would outline the same shape a second time. Both halves are
    // asserted so an emptied recipe still fails.
    expect(out).not.toContain('shadow-[')
  })

  test('button-group item at first position flattens only the right radius', () => {
    const out = computeButtonGroupItemClasses({ position: 'first' })
    expect(out).toContain('rounded-r-none')
    expect(out).not.toContain('rounded-l-none')
  })

  test('button-group item at middle flattens both sides (interior segment)', () => {
    const out = computeButtonGroupItemClasses({ position: 'middle' })
    expect(out).toContain('rounded-none')
  })

  test('button-group item at last flattens only the left radius', () => {
    const out = computeButtonGroupItemClasses({ position: 'last' })
    expect(out).toContain('rounded-l-none')
    expect(out).not.toContain('rounded-r-none')
  })

  test('button-group item at "only" position keeps the full radius (empty hint)', () => {
    const out = computeButtonGroupItemClasses({ position: 'only' })
    expect(out).toBe('')
  })

  /**
   * No hover underline, and why the "prose exemption" is not a flag on this
   * function.
   *
   * The design rule is NO hover underline anywhere, permitting inline links
   * INSIDE PROSE to keep one. That is not a second mode on this recipe: a
   * `link` COMPONENT is an authored, standalone affordance — a card link, a nav
   * link, a list link. A link inside a paragraph comes from the markdown path,
   * which applies none of these recipes at all (`render/markdown/` styles no
   * anchor). So the exemption has no subject here: `LINK_SHARED` only ever
   * paints standalone links, so it carries no hover underline at all rather
   * than a mode nothing would ever pass.
   *
   * The console's own breadcrumb links follow the same pattern: they answer a
   * hover with `hover:text-foreground` and no rule under the word.
   */
  test('default link paints primary tone and answers a hover with COLOUR, not an underline', () => {
    // Colour is reserved for consequence (ADR-024 A1/A2), and a hover state is
    // not one: no decorative accent is spent on it.
    const out = computeLinkClasses()
    expect(out).toContain('text-primary')
    expect(out).not.toContain('sv-warmth')
    expect(out).toContain('underline-offset-4')

    // No rule under the word on hover…
    expect(out).not.toContain('hover:underline')

    // …and the hover still says something: a link that answered a pointer with
    // nothing would be the worse affordance.
    expect(out).toMatch(/hover:(?:text|bg)-\[var\(--sv-/)
  })

  test('the link keeps its FOCUS underline, which the component floor re-applies', () => {
    // The two are different affordances that happen to draw the same mark, and
    // only the hover one is ruled out. `component-floor.ts` re-applies the
    // focus half verbatim after an operator's `design.components` classes — its
    // comment reads "a link's focus affordance — an underline, not a ring",
    // because a 2px offset ring around an inline `<a>` would reflow its line —
    // and a unit test there asserts every floor token appears in this recipe's
    // output. Deleting both underlines would break that pairing.
    const out = computeLinkClasses()
    expect(out).toContain('focus-visible:underline')
    expect(out).toContain('focus-visible:decoration-ring')
  })

  test('the link recipe carries the focus-visible underline + transition', () => {
    const out = computeLinkClasses()
    expect(out).toContain('focus-visible:underline')
    expect(out).toContain('focus-visible:decoration-ring')
    expect(out).toContain('transition-colors')
  })

  /**
   * The one place an explicit tone is worse than no tone at all.
   *
   * `text-foreground` is the right colour on a page and the WRONG colour inside
   * a filled control, because it overrides the fill's own foreground instead of
   * inheriting it: a chevron would stroke near-black on a near-black button
   * whose own `color` is white.
   *
   * The rule is that icons always stand out: the icon takes `currentColor`, so
   * it reads against whatever fill it lands on without any surface having to
   * know it is there. `--foreground` stays available, as the colour
   * `currentColor` resolves to on an ordinary page.
   */
  test('default icon paints a 16px box that never shrinks and INHERITS its colour', () => {
    const out = computeIconClasses()
    expect(out.split(' ')).toContain('size-4')
    expect(out.split(' ')).toContain('shrink-0')
    expect(out).toMatch(/text-current|\[color:currentColor\]/)
  })

  test('an explicit pixel size drops the size class so the author size is drawn', () => {
    const out = computeIconClasses({ sized: false })
    expect(out).not.toMatch(/\bsize-/)
    expect(out.split(' ')).toContain('shrink-0')
  })

  test('no media or icon recipe reads a Sovrium --sv-* variable', () => {
    const outs = [
      computeIconClasses(),
      computeImageClasses(),
      computeIframeClasses(),
      computeAudioPlayerClasses(),
      computeVideoPlayerClasses(),
    ]
    for (const out of outs) expect(out).not.toContain('--sv-')
  })

  test('default image is rounded-lg and covers its box, with no border', () => {
    const out = computeImageClasses()
    expect(out).toBe('rounded-lg object-cover')
  })

  test('image radius full paints a circular crop (avatar use case)', () => {
    expect(computeImageClasses({ radius: 'full' })).toContain('rounded-full')
  })

  test('image radius none returns an empty radius slot (full-bleed gallery)', () => {
    const out = computeImageClasses({ radius: 'none' })
    expect(out).not.toContain('rounded-')
    expect(out).toContain('object-cover')
  })

  test('image fit contain paints object-contain (preserves aspect, no crop)', () => {
    const out = computeImageClasses({ fit: 'contain' })
    expect(out).toContain('object-contain')
    expect(out).not.toContain('object-cover')
  })

  test('iframe is framed by a border on the page background', () => {
    expect(computeIframeClasses()).toBe('w-full rounded-lg border bg-background')
  })

  test('audio spans its column and draws no box of its own', () => {
    const out = computeAudioPlayerClasses()
    expect(out).toBe('block w-full')
  })

  test('video spans its column on the muted ground, rounded-lg', () => {
    expect(computeVideoPlayerClasses()).toBe('block w-full rounded-lg bg-muted')
  })

  test('button-group paints the md radius', () => {
    expect(computeButtonGroupClasses()).toContain('rounded-[var(--radius-md,')
  })

  test('an author radius replaces the embed radius outright', () => {
    const merged = resolveClasses(computeIframeClasses(), 'rounded-none')
    expect(merged).toContain('rounded-none')
    expect(merged.split(' ')).not.toContain('rounded-lg')
  })

  test('each button-group position produces a distinct, non-empty class list', () => {
    const positions = (['first', 'middle', 'last'] as const).map((position) =>
      computeButtonGroupItemClasses({ position })
    )
    expect(new Set(positions).size).toBe(positions.length)
    for (const classes of positions) expect(classes.trim().length).toBeGreaterThan(0)
  })
})

describe('interactive-content-default-classes — kbd', () => {
  /** base-nova's `Kbd`: a muted, borderless chip in the sans face. */
  test("a key is base-nova's muted chip", () => {
    const cap = computeKbdCapClasses()
    expect(cap).toContain('inline-flex h-5 w-fit min-w-5 items-center justify-center')
    expect(cap).toContain('rounded-sm bg-muted px-1 font-sans text-xs font-medium')
    expect(cap).toContain('text-muted-foreground')
    expect(cap.split(' ')).not.toContain('border')
  })

  test('inside a tooltip a key inverts onto the tooltip ground', () => {
    expect(computeKbdCapClasses()).toContain('in-data-[slot=tooltip-content]:text-background')
  })

  test('the chord gaps its keys and the separator is not one', () => {
    expect(computeKbdChordClasses()).toContain('gap-1')
    const separator = computeKbdSeparatorClasses()
    expect(separator).not.toContain('bg-muted')
    expect(separator).toContain('text-muted-foreground')
  })
})
