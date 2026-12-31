/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import {
  computeAttachmentRemoveButtonClasses,
  computeAttachmentTileClasses,
  computeAttachmentTileFileIconClasses,
  computeAttachmentTileFilenameClasses,
  computeAttachmentTileImageClasses,
  computeColorPickerPopupClasses,
  computeColorSwatchClasses,
  computeCurrencyDisplayClasses,
  computeCurrencyInputContainerClasses,
  computeCurrencySymbolClasses,
  computePercentageInputContainerClasses,
  computePercentageSuffixClasses,
  computeRatingContainerClasses,
  computeRatingHalfStarClasses,
  computeRatingStarClasses,
} from './field-affordances-default-classes'

/** The sizing utilities (`h-*` / `w-*`) a recipe declares, sorted for comparison. */
const boxUtilities = (classes: string): readonly string[] =>
  classes
    .split(' ')
    .filter((c) => /^[hw]-/.test(c))
    .toSorted()

describe('field-affordances-default-classes', () => {
  test('rating container is an inline-flex row whose gap widens with the size', () => {
    expect(computeRatingContainerClasses()).toContain('inline-flex')
    // The CLAIM is that the gap TRACKS the size — asserted as an ordering
    // rather than as three copied numbers, so a size added out of order fails.
    const gap = (size: 'sm' | 'md' | 'lg') =>
      Number(
        computeRatingContainerClasses({ size })
          .split(' ')
          .find((c) => c.startsWith('gap-'))
          ?.slice(4)
      )
    expect(gap('sm')).toBeLessThan(gap('md'))
    expect(gap('md')).toBeLessThan(gap('lg'))
  })

  test('rating star filled uses warning-solid tone; empty uses fg-disabled tone', () => {
    const filled = computeRatingStarClasses({ filled: true })
    const empty = computeRatingStarClasses({ filled: false })
    expect(filled).toContain('text-[var(--sv-warning-solid,')
    expect(empty).toContain('text-[var(--sv-fg-disabled,')
  })

  test('rating star interactive=true unlocks hover + cursor-pointer + focus ring', () => {
    const interactive = computeRatingStarClasses({ filled: false, interactive: true })
    const staticStar = computeRatingStarClasses({ filled: false, interactive: false })
    expect(interactive).toContain('hover:text-[var(--sv-warning-solid,')
    expect(interactive).toContain('cursor-pointer')
    expect(interactive).toContain('focus-visible:ring-ring')
    expect(staticStar).toContain('cursor-default')
    expect(staticStar).not.toContain('cursor-pointer')
  })

  test('rating half star paints warning-solid at half opacity', () => {
    const out = computeRatingHalfStarClasses()
    expect(out).toContain('text-[var(--sv-warning-solid,')
    expect(out).toContain('opacity-50')
  })

  test('currency container border + focus-within ring share the chip surface', () => {
    const out = computeCurrencyInputContainerClasses()
    expect(out).toContain('border-border')
    expect(out).toContain('bg-card')
    expect(out).toContain('focus-within:ring-ring')
    expect(out).toContain('rounded-[var(--radius-md,')
  })

  test('currency symbol is non-interactive muted-fg label', () => {
    const out = computeCurrencySymbolClasses()
    expect(out).toContain('pointer-events-none')
    expect(out).toContain('select-none')
    expect(out).toContain('text-muted-foreground')
  })

  test('currency display uses tabular-nums for digit alignment in readonly readouts', () => {
    const out = computeCurrencyDisplayClasses()
    expect(out).toContain('tabular-nums')
    expect(out).toContain('text-foreground')
  })

  test('percentage container reuses the currency chip surface for visual consistency', () => {
    expect(computePercentageInputContainerClasses()).toBe(computeCurrencyInputContainerClasses())
  })

  test('percentage suffix mirrors the currency-symbol recipe (mute, non-interactive)', () => {
    expect(computePercentageSuffixClasses()).toBe(computeCurrencySymbolClasses())
  })

  test('color swatch is a circular bordered chip whose hover affordance is the BORDER, not a lift', () => {
    const out = computeColorSwatchClasses()
    expect(out).toContain('rounded-[var(--radius-full,')
    expect(out).toContain('border-[var(--sv-border-strong,')
    expect(out).toContain('hover:border-ring')
    expect(out).toContain('focus-visible:ring-ring')
    // No elevation at ANY state, resting or hovered. The strong border already
    // bounds the chip, and a chip that LIFTS on hover claims to float —
    // nothing in this system floats on hover, because elevation is reserved for
    // a surface that is genuinely above the page.
    expect(out).not.toContain('shadow-[')
  })

  test('color swatch stays square at every size, and the sizes grow in order', () => {
    const side = (size: 'sm' | 'md' | 'lg') => {
      const [height, width] = boxUtilities(computeColorSwatchClasses({ size }))
      // Sorted, so `h-` precedes `w-`; a square swatch carries the same step
      // on both — the claim being squareness, not a particular pixel count.
      expect(height?.slice(2)).toBe(width?.slice(2))
      return Number(height?.slice(2))
    }
    expect(side('sm')).toBeLessThan(side('md'))
    expect(side('md')).toBeLessThan(side('lg'))
  })

  test('color picker popup uses bg-overlay + shadow-lg (matches date-picker popup tier)', () => {
    const out = computeColorPickerPopupClasses()
    expect(out).toContain('bg-popover')
    expect(out).toContain('shadow-[var(--shadow-lg,')
    expect(out).toContain('z-50')
    expect(out).toContain('rounded-[var(--radius-lg,')
  })

  test('attachment tile default paints subtle bg + bordered chip', () => {
    const out = computeAttachmentTileClasses()
    expect(out).toContain('border-border')
    expect(out).toContain('bg-muted')
    expect(out).toContain('overflow-hidden')
  })

  test('attachment tile uploading uses dashed strong border + pulse animation', () => {
    const out = computeAttachmentTileClasses({ state: 'uploading' })
    expect(out).toContain('border-dashed')
    expect(out).toContain('border-[var(--sv-border-strong,')
    expect(out).toContain('animate-pulse')
  })

  test('attachment tile error uses semantic error bg + border', () => {
    const out = computeAttachmentTileClasses({ state: 'error' })
    expect(out).toContain('bg-[var(--sv-error-bg,')
    expect(out).toContain('border-[var(--sv-error-border,')
    expect(out).toContain('text-[var(--sv-error-fg,')
  })

  test('attachment tile image preview uses object-cover for awkward aspect ratios', () => {
    expect(computeAttachmentTileImageClasses()).toContain('object-cover')
    expect(computeAttachmentTileImageClasses()).toContain('w-full')
  })

  test('attachment tile file-icon fallback is muted + centred', () => {
    const out = computeAttachmentTileFileIconClasses()
    expect(out).toContain('text-muted-foreground')
    expect(out).toContain('items-center justify-center')
  })

  test('attachment filename label truncates with muted xs typography', () => {
    const out = computeAttachmentTileFilenameClasses()
    expect(out).toContain('truncate')
    expect(out).toContain('text-muted-foreground')
  })

  test('attachment remove button floats with absolute positioning + error hover', () => {
    const out = computeAttachmentRemoveButtonClasses()
    expect(out).toContain('absolute')
    expect(out).toContain('right-1 top-1')
    expect(out).toContain('rounded-[var(--radius-full,')
    expect(out).toContain('hover:bg-[var(--sv-error-bg,')
    expect(out).toContain('focus-visible:ring-ring')
  })

  /**
   * A tile grid only reads as a grid if every tile state occupies the same box.
   * Asserting the boxes AGREE is the behaviour; asserting `h-24 w-24` on one of
   * them would be a copy of a number.
   */
  test('every attachment-tile state occupies the same box', () => {
    const reference = boxUtilities(computeAttachmentTileClasses())
    expect(reference.length).toBeGreaterThan(0)
    for (const state of ['uploading', 'error'] as const) {
      expect(boxUtilities(computeAttachmentTileClasses({ state }))).toEqual(reference)
    }
  })

  /**
   * (b) The swatch and the remove button are keyboard-reachable; their focus
   * ring is a floor an author must not be able to restyle away.
   */
  test('the focus ring survives an author trying to remove it', () => {
    for (const recipe of [
      () => computeColorSwatchClasses(),
      () => computeAttachmentRemoveButtonClasses(),
    ]) {
      const merged = resolveClasses(
        recipe(),
        undefined,
        'focus-visible:ring-0',
        'focus-visible:ring-2'
      )
      expect(merged).toContain('focus-visible:ring-2')
      expect(merged).not.toContain('focus-visible:ring-0')
    }
  })

  test('an author background replaces the attachment-tile surface outright', () => {
    const merged = resolveClasses(computeAttachmentTileClasses(), 'bg-emerald-600')
    expect(merged).toContain('bg-emerald-600')
    expect(merged).not.toContain('bg-muted')
  })

  test('each affordance state and size produces a distinct, non-empty class list', () => {
    const tiles = (['default', 'uploading', 'error'] as const).map((state) =>
      computeAttachmentTileClasses({ state })
    )
    expect(new Set(tiles).size).toBe(tiles.length)

    const swatches = (['sm', 'md', 'lg'] as const).map((size) =>
      computeColorSwatchClasses({ size })
    )
    expect(new Set(swatches).size).toBe(swatches.length)
    for (const classes of [...tiles, ...swatches]) expect(classes.trim().length).toBeGreaterThan(0)
  })
})
