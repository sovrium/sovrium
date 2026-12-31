/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import {
  computeBadgeClasses,
  computeProgressBarClasses,
  computeProgressCircleBarStroke,
  computeProgressCircleTrackStroke,
  computeProgressLabelClasses,
  computeProgressTrackClasses,
  computeSkeletonClasses,
  computeSpinnerClasses,
  computeSpinnerGlyphClasses,
  computeStatusBadgeDotClasses,
  computeStatusBadgeWrapperClasses,
} from './feedback-default-classes'

describe('feedback-default-classes', () => {
  test('badge default is base-nova: the primary pill, its gutter on the density gap', () => {
    const out = computeBadgeClasses()
    expect(out).toContain('rounded-4xl')
    expect(out).toContain('bg-primary text-primary-foreground')
    expect(out).toContain('inline-flex h-5')
    // Horizontal padding comes from the density token, so an authored
    // `design.density` retunes the badge instead of requiring a `src/` edit.
    expect(out).toContain('px-(--sv-density-gap)')
  })

  test("badge destructive is base-nova's tint: a 10 % destructive ground under destructive ink", () => {
    const out = computeBadgeClasses({ variant: 'destructive' })
    expect(out).toContain('bg-destructive/10')
    expect(out).toContain('text-destructive')
    expect(out.split(' ')).not.toContain('bg-destructive')
  })

  test('badge outline draws the border on the foreground ink', () => {
    const out = computeBadgeClasses({ variant: 'outline' })
    expect(out).toContain('border-border text-foreground')
  })

  test('status badge wrapper is the secondary badge with a wider gap for its dot', () => {
    const out = computeStatusBadgeWrapperClasses()
    expect(out).toContain('bg-secondary text-secondary-foreground')
    expect(out).toContain('gap-1.5')
    expect(out.split(' ')).not.toContain('gap-1')
  })

  test('status badge dot maps green→success, red→destructive, blue→info, amber→warning', () => {
    expect(computeStatusBadgeDotClasses({ color: 'green' })).toContain('bg-success-solid')
    expect(computeStatusBadgeDotClasses({ color: 'red' })).toContain('bg-destructive')
    expect(computeStatusBadgeDotClasses({ color: 'blue' })).toContain('bg-info-solid')
    expect(computeStatusBadgeDotClasses({ color: 'amber' })).toContain('bg-warning-solid')
  })

  test('status badge dot pulse=true adds animate-pulse; pulse=false omits it', () => {
    expect(computeStatusBadgeDotClasses({ color: 'green', pulse: true })).toContain('animate-pulse')
    expect(computeStatusBadgeDotClasses({ color: 'green', pulse: false })).not.toContain(
      'animate-pulse'
    )
  })

  test('skeleton default is base-nova: a muted rounded-md block that pulses', () => {
    const out = computeSkeletonClasses()
    expect(out).toContain('bg-muted')
    expect(out).toContain('rounded-md')
    expect(out).toContain('animate-pulse')
  })

  test('skeleton circular rounds fully; rectangular is square-cornered', () => {
    expect(computeSkeletonClasses({ variant: 'circular' })).toContain('rounded-full')
    expect(computeSkeletonClasses({ variant: 'rectangular' })).toContain('rounded-none')
  })

  test('skeleton animate=false omits the animate-pulse class', () => {
    const out = computeSkeletonClasses({ animate: false })
    expect(out).not.toContain('animate-pulse')
    expect(out).toContain('bg-muted')
  })

  test('progress track and indicator are base-nova: muted trough, primary fill', () => {
    expect(computeProgressTrackClasses()).toContain('rounded-full bg-muted')
    expect(computeProgressBarClasses()).toBe('h-full bg-primary transition-all')
  })

  test("progress circle strokes read shadcn's muted and primary variables", () => {
    expect(computeProgressCircleTrackStroke()).toBe('var(--muted)')
    expect(computeProgressCircleBarStroke()).toBe('var(--primary)')
  })

  test("progress value is base-nova's ProgressValue: muted, tabular figures", () => {
    const out = computeProgressLabelClasses()
    expect(out).toContain('text-muted-foreground')
    expect(out).toContain('tabular-nums')
    expect(out).toContain('shrink-0')
  })

  /**
   * (a) Every one of these is a chip or a surface an author re-pads or
   * re-tints per instance. The merge must hand them theirs and DROP the
   * recipe's, rather than emitting both and letting the stylesheet arbitrate.
   */
  test('an author background replaces the badge background outright', () => {
    const merged = resolveClasses(computeBadgeClasses(), 'bg-emerald-600')
    expect(merged).toContain('bg-emerald-600')
    expect(merged.split(' ')).not.toContain('bg-primary')
  })

  test('an author padding does not disturb the badge density token on the other axis', () => {
    // `py-*` and `px-*` are different conflict groups: overriding one must not
    // silently delete the other, which is exactly what a naive whole-string
    // replacement would do.
    const merged = resolveClasses(computeBadgeClasses(), 'py-4')
    expect(merged).toContain('px-(--sv-density-gap)')
    expect(merged).toContain('py-4')
  })

  test('a bare spinner is given a 16px box, so it is visible before an author sizes it', () => {
    // A `<div>` with no box of its own is a BLOCK — page-wide and exactly 0px
    // tall. The size is what a design system component spinner spec reads on
    // the SHORTER side for that reason.
    expect(computeSpinnerClasses()).toContain('size-4')
  })

  test('the spinner box is inline-block, matching the inline display an empty child is given', () => {
    // NOT `inline-flex`: `buildEmptyElementStyles` writes an INLINE
    // `display:inline-block` onto an empty positional child, and an inline
    // style beats any class — so a `flex` here would be silently overruled on
    // exactly the pages the design-system console draws.
    const out = computeSpinnerClasses()
    expect(out).toContain('inline-block')
    expect(out).not.toContain('flex')
  })

  test("an author's size replaces the spinner default outright rather than racing it", () => {
    // The console's ladder is `size-4 / size-5 / size-8` on `props.className`,
    // and an admin design system spec fails if the three drawings paint alike.
    // Both classes surviving would leave the winner to Tailwind's own emission
    // order, which is not something this renderer controls.
    const merged = resolveClasses(computeSpinnerClasses(), undefined, 'size-8')
    expect(merged).toContain('size-8')
    expect(merged).not.toContain('size-4')
  })

  test('the spinner glyph fills its box instead of carrying a pixel size', () => {
    // The one spinner mark the product owns is pinned at `width="16"
    // height="16"`, so a glyph that did not fill would paint every rung of the
    // size ladder identically. A CSS rule beats an SVG presentation attribute,
    // which is what makes `size-full` the whole fix.
    expect(computeSpinnerGlyphClasses()).toBe('size-full')
  })

  test('the spinner carries no tone of its own, so the mark turns in the text colour around it', () => {
    // `currentColor` on the mark is the behaviour the loading button has
    // always had, and what lets the console's `md with label` drawing read as
    // one phrase rather than as an accent beside a caption.
    expect(computeSpinnerClasses()).not.toContain('text-[')
    expect(computeSpinnerClasses()).not.toContain('bg-[')
  })

  test('badge and skeleton variants are all distinct', () => {
    const badges = (['default', 'destructive', 'outline'] as const).map((variant) =>
      computeBadgeClasses({ variant })
    )
    expect(new Set(badges).size).toBe(badges.length)

    const skeletons = (['text', 'circular', 'rectangular'] as const).map((variant) =>
      computeSkeletonClasses({ variant })
    )
    expect(new Set(skeletons).size).toBe(skeletons.length)
    for (const classes of [...badges, ...skeletons]) {
      expect(classes.trim().length).toBeGreaterThan(0)
    }
  })
})
