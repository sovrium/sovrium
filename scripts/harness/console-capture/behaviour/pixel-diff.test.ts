/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { PNG } from 'pngjs'
import { pixelDiffRatio } from './pixel-diff'

/** A `width × height` PNG, white, with the first `dark` pixels painted black. */
const png = (width: number, height: number, dark = 0): Buffer => {
  const image = new PNG({ width, height })
  for (let i = 0; i < width * height; i += 1) {
    const v = i < dark ? 0 : 255
    image.data[i * 4] = v
    image.data[i * 4 + 1] = v
    image.data[i * 4 + 2] = v
    image.data[i * 4 + 3] = 255
  }
  return PNG.sync.write(image)
}

describe('pixelDiffRatio', () => {
  test('identical shots differ by nothing', () => {
    expect(pixelDiffRatio(png(10, 10), png(10, 10))).toBe(0)
  })

  test('the changed share of the viewport', () => {
    expect(pixelDiffRatio(png(10, 10), png(10, 10, 25))).toBeCloseTo(0.25, 2)
    // A theme flip: the whole screen.
    expect(pixelDiffRatio(png(10, 10), png(10, 10, 100))).toBe(1)
  })

  test('shots of different sizes count as fully changed', () => {
    expect(pixelDiffRatio(png(10, 10), png(10, 12))).toBe(1)
  })
})
