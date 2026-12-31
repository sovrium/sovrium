/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { loadResvg } from './resvg-wasm'

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20">
  <rect width="40" height="20" fill="#ff0000"/>
</svg>`

describe('loadResvg', () => {
  test('instantiates the embedded WASM and rasterises an SVG to PNG', async () => {
    const Resvg = await loadResvg()
    const image = new Resvg(SVG).render()
    const png = image.asPng()

    expect(image.width).toBe(40)
    expect(image.height).toBe(20)
    expect([...png.subarray(0, 8)]).toEqual(PNG_SIGNATURE)
    // First pixel is the rect's red, fully opaque: the bytes were really drawn.
    expect([...image.pixels.subarray(0, 4)]).toEqual([255, 0, 0, 255])
  })

  test('is idempotent: a second call reuses the instantiation instead of throwing', async () => {
    const [first, second] = await Promise.all([loadResvg(), loadResvg()])
    expect(second).toBe(first)
    expect(await loadResvg()).toBe(first)
  })
})
