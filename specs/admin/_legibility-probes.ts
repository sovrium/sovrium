/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Shared probes for "can a reader see this control's own label".
 *
 * The rule they hold: a control's text or icon stays readable on its own fill —
 * the split-button chevron, the `button-group` and `link` hover cells, and the
 * buttons on the `table` type page.
 *
 * ─── WHY THE OBVIOUS INSTRUMENT READS NOTHING ───────────────────────────────
 *
 * `getComputedStyle(element).color` on this console returns `oklch(0.14 0 0)`,
 * not `rgb(...)`. Every design token is authored in oklch and Chrome serialises
 * a computed colour in the space it was declared in, so the natural
 * `/rgba?\(([^)]+)\)/` parse — the one the sibling probes in `_theme-probes.ts`
 * use, correctly, because they compare against literal `rgb()` fixtures —
 * returns `null` for EVERY element here. A contrast assertion built on it
 * measures nothing and passes in both directions.
 *
 * A first pass parsing `rgb()` reports ZERO offenders on a page carrying black-on-black
 * labels.
 *
 * The conversion is therefore done by the RASTERISER rather than by a parser.
 * The colour is painted into a 1x1 canvas and the pixel read back: exact for
 * any colour the browser can paint, no CSS Color 4 maths to keep in sync, and
 * incapable of silently returning `null`.
 *
 * ─── WHAT IS DELIBERATELY NOT MEASURED ──────────────────────────────────────
 *
 * Not "every low-contrast thing on the page". The console legitimately paints
 * disabled-tone marks — a `size-3` chevron at `--sv-fg-disabled` reads 2.48:1
 * on the page background, and it is meant to. The rule is narrower: a foreground
 * against a fill painted by the control it sits in. The two {@link LegibilityScope}
 * modes are the two shapes that fill takes, and both were established by measuring the
 * running console rather than reasoned out.
 */

import { expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

/** WCAG AA for body-sized text. The floor these probes hold. */
export const LEGIBLE_CONTRAST = 4.5

/** One legibility reading: a foreground against the fill actually behind it. */
export interface ContrastReading {
  /** What was read, in words a failure message can name. */
  readonly label: string
  /** WCAG 2.x contrast ratio, 1 (invisible) to 21 (black on white). */
  readonly ratio: number
  /** The computed foreground, as CSS — `color`, or `stroke` for an `<svg>`. */
  readonly foreground: string
  /** The nearest non-transparent ancestor background, as CSS. */
  readonly background: string
}

/**
 * Which foregrounds count as sitting on a fill of the control's own.
 *
 * - `filledButton` — a `<button>` whose own `background-color` is opaque, plus
 *   every text or `<svg>` descendant of it. The button paints itself and something
 *   inside it is the wrong colour for that paint. A transparent button sits on the page
 *   and is out of scope.
 * - `ownFill` — any text or `<svg>` whose nearest opaque background is painted
 *   by a STRICT DESCENDANT of the scope root. The shape of the depicted state cells:
 *   the fill is on the group or on the `<a>` itself, not on a `<button>`, so
 *   `filledButton` cannot see it. Only ever pointed at one state cell, where the scope
 *   root is the cell and nothing else is inside it.
 */
export type LegibilityScope = 'filledButton' | 'ownFill'

/**
 * Every reading inside `scope`, under one of the two modes.
 *
 * ONE `page.evaluate`, self-contained by necessity — Playwright serialises the
 * function it is handed, so it may close over nothing from this module. That is
 * also why the two modes share a body instead of living in two probes: two
 * hand-kept copies of a rasteriser is the kind of duplication that drifts into
 * two different answers.
 */
export const contrastReadingsWithin = (
  page: Page,
  scope: string,
  mode: LegibilityScope
): Promise<readonly ContrastReading[]> =>
  page.evaluate(
    (input: { scope: string; mode: string }): ContrastReading[] => {
      // Playwright serialises this function and evaluates it in the PAGE.
      // Hoisting the helpers below to module scope would leave them undefined in
      // the browser and the probe would throw `ReferenceError` on its first
      // call; the rule cannot see that boundary.
      /* eslint-disable unicorn/consistent-function-scoping */
      const canvas = globalThis.document.createElement('canvas')
      canvas.width = 1
      canvas.height = 1
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) throw new Error('the legibility probe could not obtain a 2d context')

      const rasterise = (css: string): readonly number[] => {
        context.clearRect(0, 0, 1, 1)
        context.fillStyle = '#000000'
        try {
          context.fillStyle = css
        } catch {
          return [0, 0, 0, 0]
        }
        context.fillRect(0, 0, 1, 1)
        const data = context.getImageData(0, 0, 1, 1).data
        return [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0, (data[3] ?? 0) / 255]
      }

      const luminance = (rgb: readonly number[]): number => {
        const linear = [rgb[0] ?? 0, rgb[1] ?? 0, rgb[2] ?? 0].map((channel) => {
          const unit = channel / 255
          return unit <= 0.039_28 ? unit / 12.92 : Math.pow((unit + 0.055) / 1.055, 2.4)
        })
        return 0.2126 * (linear[0] ?? 0) + 0.7152 * (linear[1] ?? 0) + 0.0722 * (linear[2] ?? 0)
      }

      const isOpaque = (css: string): boolean =>
        Boolean(css) && css !== 'transparent' && (rasterise(css)[3] ?? 0) > 0.01

      /** The element painting the fill behind `element`, or null for the page. */
      const fillOwner = (element: Element): Element | null => {
        let node: Element | null = element
        while (node) {
          if (isOpaque(globalThis.getComputedStyle(node).backgroundColor)) return node
          node = node.parentElement
        }
        return null
      }

      const read = (element: Element, label: string): ContrastReading => {
        const style = globalThis.getComputedStyle(element)
        const foreground =
          element.tagName.toLowerCase() === 'svg' && style.stroke && style.stroke !== 'none'
            ? style.stroke
            : style.color
        const owner = fillOwner(element)
        const background = owner
          ? globalThis.getComputedStyle(owner).backgroundColor
          : 'rgb(255, 255, 255)'
        const front = luminance(rasterise(foreground)) + 0.05
        const behind = luminance(rasterise(background)) + 0.05
        return {
          label,
          ratio: Math.round((Math.max(front, behind) / Math.min(front, behind)) * 100) / 100,
          foreground,
          background,
        }
      }

      const ownsText = (element: Element): boolean =>
        [...element.childNodes].some(
          (node) => node.nodeType === 3 && (node.textContent ?? '').trim().length > 0
        )

      const paints = (element: Element): boolean => {
        const rect = element.getBoundingClientRect()
        return rect.width >= 1 && rect.height >= 1
      }

      const root = globalThis.document.querySelector(input.scope)
      if (!root) throw new Error(`the legibility probe found nothing at '${input.scope}'`)
      const readings: ContrastReading[] = []

      if (input.mode === 'filledButton') {
        for (const button of [...root.querySelectorAll('button')]) {
          if (!isOpaque(globalThis.getComputedStyle(button).backgroundColor)) continue
          const name = (button.textContent ?? '').trim().slice(0, 40) || '(icon-only)'
          if (ownsText(button) && paints(button)) readings.push(read(button, `button "${name}"`))
          for (const inner of [...button.querySelectorAll('*')]) {
            const isSvg = inner.tagName.toLowerCase() === 'svg'
            if ((!isSvg && !ownsText(inner)) || !paints(inner)) continue
            readings.push(
              read(
                inner,
                isSvg
                  ? `icon in button "${name}"`
                  : `"${(inner.textContent ?? '').trim().slice(0, 40)}" in button "${name}"`
              )
            )
          }
        }
        return readings
      }

      for (const element of [...root.querySelectorAll('*')]) {
        const isSvg = element.tagName.toLowerCase() === 'svg'
        if ((!isSvg && !ownsText(element)) || !paints(element)) continue
        const owner = fillOwner(element)
        if (
          !owner ||
          owner === root ||
          !root.contains(owner) ||
          owner === element.ownerDocument.body
        )
          continue
        readings.push(
          read(element, isSvg ? 'icon' : `"${(element.textContent ?? '').trim().slice(0, 40)}"`)
        )
      }
      return readings
      /* eslint-enable unicorn/consistent-function-scoping */
    },
    { scope, mode }
  )

/**
 * Assert every foreground sitting on a control fill reads against it.
 *
 * Named `expect*` deliberately: a factored criterion helper that does not
 * announce itself as an assertion gets called for its RETURN value by the next
 * author, and the assertion inside it silently stops being reached.
 *
 * Returns the number of readings taken so a caller can floor it — a criterion
 * that measured nothing has not been met, it has been skipped.
 */
export const expectLegibleOnOwnFill = async (
  page: Page,
  scope: string,
  mode: LegibilityScope,
  where: string
): Promise<number> => {
  const readings = await contrastReadingsWithin(page, scope, mode)
  const illegible = readings.filter((reading) => reading.ratio < LEGIBLE_CONTRAST)
  expect(
    illegible,
    `${where}: a control paints its own label into its own fill — ${illegible
      .map(
        (reading) =>
          `${reading.label} at ${String(reading.ratio)}:1 (${reading.foreground} on ${reading.background})`
      )
      .join('; ')}`
  ).toEqual([])
  return readings.length
}
