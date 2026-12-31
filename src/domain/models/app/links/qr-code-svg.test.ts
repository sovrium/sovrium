/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { encodeQrMatrix } from './qr-code-service'
import { matrixToSvg } from './qr-code-svg'

/**
 * The renderer merges each row's dark modules into horizontal runs, so the one
 * thing worth proving is that the merge is LOSSLESS. Every test below parses the
 * emitted path back into a module grid and compares it with the input; a
 * snapshot of the path string would pass just as happily on a renderer that
 * dropped a run.
 */

/** Re-derive a module grid from the emitted `<path>`, the quiet zone removed. */
const parsePath = (svg: string, modules: number, quiet: number): boolean[][] => {
  const path = /<path fill="[^"]*" d="([^"]*)"\/>/.exec(svg)?.[1] ?? ''
  const grid = Array.from({ length: modules }, () => Array.from({ length: modules }, () => false))
  const runs = path.matchAll(/M(-?\d+) (-?\d+)h(\d+)v1h-(\d+)z/g)
  for (const run of runs) {
    const x = Number(run[1]) - quiet
    const y = Number(run[2]) - quiet
    const length = Number(run[3])
    // The closing `h-n` must undo the opening `h n`, or the run is not a
    // rectangle and the shape is not what the viewBox implies.
    expect(run[4]).toBe(run[3])
    for (let i = 0; i < length; i++) grid[y]![x + i] = true
  }
  return grid
}

const matrixOf = (text: string): readonly (readonly boolean[])[] => {
  const result = encodeQrMatrix(text)
  if (!result.ok) throw new Error(result.error.message)
  return result.value
}

/** The opening `<svg>` tag alone; the background `<rect>` has its own width. */
const openTag = (svg: string): string => svg.slice(0, svg.indexOf('>'))

const PAYLOADS = ['a', 'HELLO', 'https://sovrium.com/l/launch', 'x'.repeat(300)]

describe('matrixToSvg', () => {
  test.each(PAYLOADS)('the path round-trips to the original matrix (%p)', (text) => {
    const matrix = matrixOf(text)
    const svg = matrixToSvg(matrix)
    expect(parsePath(svg, matrix.length, 4)).toEqual(matrix.map((row) => [...row]))
  })

  test.each([0, 1, 4, 12])('honours a quiet zone of %i modules', (quietZone) => {
    const matrix = matrixOf('HELLO')
    const svg = matrixToSvg(matrix, { quietZone })
    const extent = matrix.length + quietZone * 2
    expect(svg).toContain(`viewBox="0 0 ${String(extent)} ${String(extent)}"`)
    expect(svg).toContain(`<rect width="${String(extent)}" height="${String(extent)}"`)
    expect(parsePath(svg, matrix.length, quietZone)).toEqual(matrix.map((row) => [...row]))
  })

  test('merges adjacent dark modules into one run rather than one per module', () => {
    const matrix = [
      [true, true, true, false, true],
      [false, false, false, false, false],
      [true, false, true, true, false],
    ]
    const path = /d="([^"]*)"\/>/.exec(matrixToSvg(matrix, { quietZone: 0 }))?.[1] ?? ''
    expect(path).toBe('M0 0h3v1h-3zM4 0h1v1h-1zM0 2h1v1h-1zM2 2h2v1h-2z')
  })

  test('paints the quiet zone rather than leaving it transparent', () => {
    // A transparent symbol is unscannable on a dark background, and that only
    // shows up on whichever page happens to be dark.
    const svg = matrixToSvg(matrixOf('a'), { light: '#f0f0f0', dark: '#102030' })
    expect(svg).toContain('fill="#f0f0f0"')
    expect(svg).toContain('<path fill="#102030"')
  })

  test('defaults to black on white', () => {
    const svg = matrixToSvg(matrixOf('a'))
    expect(svg).toContain('fill="#ffffff"')
    expect(svg).toContain('<path fill="#000000"')
  })

  test('omits intrinsic width and height unless a size is given', () => {
    expect(openTag(matrixToSvg(matrixOf('a')))).not.toContain('width=')
    expect(openTag(matrixToSvg(matrixOf('a'), { size: 256 }))).toContain('width="256" height="256"')
  })

  test('carries an accessible name, XML-escaped', () => {
    expect(matrixToSvg(matrixOf('a'), { title: 'Scan me' })).toContain('<title>Scan me</title>')
    const escaped = matrixToSvg(matrixOf('a'), { title: 'a & b <c> "d"' })
    expect(escaped).toContain('<title>a &amp; b &lt;c&gt; &quot;d&quot;</title>')
    expect(matrixToSvg(matrixOf('a'))).not.toContain('<title>')
  })

  test('renders crisp edges and an image role', () => {
    const svg = matrixToSvg(matrixOf('a'))
    expect(svg).toStartWith('<svg xmlns="http://www.w3.org/2000/svg"')
    expect(svg).toContain('role="img"')
    expect(svg).toContain('shape-rendering="crispEdges"')
    expect(svg).toEndWith('</svg>')
  })

  test('is deterministic: no generated ids, no timestamps', () => {
    const matrix = matrixOf('https://sovrium.com/l/launch')
    expect(matrixToSvg(matrix, { size: 200 })).toBe(matrixToSvg(matrix, { size: 200 }))
  })

  test('an all-light matrix emits an empty path, not a malformed one', () => {
    const blank = Array.from({ length: 3 }, () => Array.from({ length: 3 }, () => false))
    expect(matrixToSvg(blank, { quietZone: 0 })).toContain('<path fill="#000000" d=""/>')
  })
})
