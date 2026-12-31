/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Page } from '@playwright/test'

/** The colour a person sees in one grid cell, and how legible its text is over it. */
export interface CellPaint {
  /** The composited background, as `#rrggbb`. */
  readonly fill: string
  /** WCAG 2 contrast between that background and the cell's text colour. */
  readonly contrast: number
  /** The cell text's own colour, as `#rrggbb`. */
  readonly text: string
}

/**
 * Measure the cell of the grid row containing `rowText` whose text contains
 * `cellText`. Backgrounds are composited from the cell up to the first opaque
 * ancestor, so a fill painted on the row and one painted on the cell read the
 * same way, as a person sees them. Computed styles only: a class name proves
 * nothing about what is painted.
 */
export const paintOfCell = (page: Page, rowText: string, cellText: string): Promise<CellPaint> =>
  page.evaluate(
    ([rowNeedle, cellNeedle]) => {
      // Resolve ANY CSS colour syntax to sRGB through a 1x1 canvas: a regex over
      // the computed string misreads `oklch(...)`, which design fills resolve to.
      const parse = (value: string): [number, number, number, number] => {
        const canvas = document.createElement('canvas')
        canvas.width = 1
        canvas.height = 1
        const ctx = canvas.getContext('2d')
        if (!ctx) return [0, 0, 0, 0]
        ctx.clearRect(0, 0, 1, 1)
        ctx.fillStyle = value
        ctx.fillRect(0, 0, 1, 1)
        const [r = 0, g = 0, b = 0, a = 0] = ctx.getImageData(0, 0, 1, 1).data
        return [r, g, b, a / 255]
      }

      const channel = (c: number): number => {
        const s = c / 255
        return s <= 0.039_28 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
      }

      const luminance = (c: readonly number[]): number =>
        0.2126 * channel(c[0] ?? 0) + 0.7152 * channel(c[1] ?? 0) + 0.0722 * channel(c[2] ?? 0)

      const row = Array.from(document.querySelectorAll('tr')).find((n) =>
        n.textContent?.includes(rowNeedle)
      )
      if (!row) throw new Error(`No row contains "${rowNeedle}"`)
      const cell = Array.from(row.querySelectorAll('td')).find((n) =>
        n.textContent?.includes(cellNeedle)
      )
      if (!cell) throw new Error(`No cell of the "${rowNeedle}" row contains "${cellNeedle}"`)

      const stack: [number, number, number, number][] = []
      let node: Element | null = cell
      while (node) {
        const layer = parse(window.getComputedStyle(node).backgroundColor)
        if (layer[3] > 0) stack.push(layer)
        if (layer[3] >= 1) break
        node = node.parentElement
      }
      const rgb = stack
        .reduceRight<[number, number, number]>(
          (under, over) => [
            over[0] * over[3] + under[0] * (1 - over[3]),
            over[1] * over[3] + under[1] * (1 - over[3]),
            over[2] * over[3] + under[2] * (1 - over[3]),
          ],
          [255, 255, 255]
        )
        .map((c) => Math.round(c))

      const textHost =
        Array.from(cell.querySelectorAll('*')).findLast((n) =>
          n.textContent?.includes(cellNeedle)
        ) ?? cell
      const text = parse(window.getComputedStyle(textHost).color)
      const [l1, l2] = [luminance(rgb), luminance(text)]
      const hex = (channels: readonly number[]): string =>
        `#${channels.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`
      return {
        text: hex(text.slice(0, 3)),
        fill: hex(rgb),
        contrast: (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05),
      }
    },
    [rowText, cellText] as const
  )
