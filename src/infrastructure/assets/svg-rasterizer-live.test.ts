/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { loadGeistSans, GEIST_SANS_FAMILY } from './geist-sans-woff2'
import { loadResvg } from './resvg-wasm'
import { makeSvgRasterizer, svgFontBuffers } from './svg-rasterizer-live'

/** A rasterizer on a host with no fonts at all, as in a slim container. */
const fontlessHost = makeSvgRasterizer({ systemSans: () => Promise.resolve(undefined) })

const textSvg = (attributes: string, text = 'Hello') =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="60">` +
  `<rect width="240" height="60" fill="#ffffff"/>` +
  `<text x="8" y="44" font-size="36" fill="#000000" ${attributes}>${text}</text></svg>`

/** Pixels darker than mid-grey, decoded from the PNG through resvg itself. */
const inkedPixels = async (svg: string, fonts: Uint8Array[] = []): Promise<number> => {
  const { png } = await Effect.runPromise(fontlessHost.rasterize(svg, { fonts }))
  const Resvg = await loadResvg()
  // Re-render the PNG inside an SVG wrapper to get at its pixels without a PNG decoder.
  const wrapped =
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="240" height="60">` +
    `<image width="240" height="60" xlink:href="data:image/png;base64,${Buffer.from(png).toString('base64')}"/></svg>`
  const image = new Resvg(wrapped).render()
  try {
    const { pixels } = image
    return Array.from({ length: pixels.length / 4 }, (_, i) => pixels[i * 4] ?? 255).filter(
      (red) => red < 128
    ).length
  } finally {
    image.free()
  }
}

describe('SvgRasterizerLive fonts', () => {
  test('draws SVG text with no system font and no declared font', async () => {
    expect(await inkedPixels(textSvg(''))).toBeGreaterThan(100)
  })

  test('falls back to Geist for a font-family that is not available', async () => {
    const named = await inkedPixels(textSvg('font-family="Not A Real Font"'))
    const geist = await inkedPixels(textSvg(`font-family="${GEIST_SANS_FAMILY}"`))
    expect(named).toBe(geist)
  })

  test('draws bold text with the embedded Bold face, not the Regular one', async () => {
    const regular = await inkedPixels(textSvg('font-weight="400"'))
    const bold = await inkedPixels(textSvg('font-weight="700"'))
    expect(bold).toBeGreaterThan(regular)
  })

  test('covers accented Latin and Cyrillic, not only ASCII', async () => {
    expect(await inkedPixels(textSvg('', 'Éléonore'))).toBeGreaterThan(100)
    expect(await inkedPixels(textSvg('', 'Привет'))).toBeGreaterThan(100)
  })

  test('loads declared fonts first, then Geist, then the host sans', async () => {
    const declared = new Uint8Array([0x00, 0x01, 0x00, 0x00, 1])
    const woff = new Uint8Array([...'wOFF'].map((c) => c.charCodeAt(0)))
    const host = new Uint8Array([...'true'].map((c) => c.charCodeAt(0)))
    const [regular, bold] = await loadGeistSans()
    const buffers = await svgFontBuffers([declared, woff], Promise.resolve(host))
    expect(buffers).toEqual([declared, regular, bold, host] as Uint8Array[])
  })

  test('with no declared and no host font, Geist is the only font', async () => {
    const buffers = await svgFontBuffers([], Promise.resolve(undefined))
    expect(buffers).toEqual([...(await loadGeistSans())])
  })

  test('the embedded files are WOFF2 and both load', async () => {
    const files = await loadGeistSans()
    expect(files).toHaveLength(2)
    for (const file of files) expect(String.fromCharCode(...file.subarray(0, 4))).toBe('wOF2')
  })
})
