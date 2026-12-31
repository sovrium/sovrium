/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { encodeQrMatrix, encodeQrSvg } from './qr-code-service'
import { dataCodewords } from './qr-code-tables'

/**
 * End-to-end pins.
 *
 * The two expected matrices below are EXTERNAL truth: they were produced by an
 * independent, widely-deployed QR implementation and transcribed here, so they
 * fail if any stage of this encoder drifts — bit stream, Reed-Solomon,
 * interleave, placement, mask choice or format information. Nothing here
 * snapshots the encoder against itself.
 */

/** `https://sovrium.com/l/launch` at level M: version 3, mask 3. */
const SOVRIUM_LINK_M: readonly string[] = [
  '#######.#..#.###.####.#######',
  '#.....#.##..##..###...#.....#',
  '#.###.#...##....#...#.#.###.#',
  '#.###.#.###.#.##.#.#..#.###.#',
  '#.###.#..#....#.##.##.#.###.#',
  '#.....#.....##.##..#..#.....#',
  '#######.#.#.#.#.#.#.#.#######',
  '........#####..####..........',
  '#.##.###.#####.#.##...#..#.##',
  '###.##...###.###...######...#',
  '###...##.#.###..###...###.##.',
  '...#...#.#.##...#.#.###.....#',
  '..#..##.###.#.##.#.#...#.##..',
  '..##.#.#.#.##.#.#..####...###',
  '##...##..#...#.########.#.###',
  '..#.##.##.#.#.#.#.#.#..##..#.',
  '#...#####.#.#.###.####..##.#.',
  '.#.#....##..#.#.#...#..#.###.',
  '#.#..###.....######.#.##..#..',
  '...#....#....##..###.#..#.#..',
  '.#..#####....##.###.#######..',
  '........#.#....####.#...#####',
  '#######.#.....##.#.##.#.##.#.',
  '#.....#.#.#..###....#...##..#',
  '#.###.#...##....#.#.#####.#.#',
  '#.###.#.#....#.....#...###.#.',
  '#.###.#.#.####...###...#..#.#',
  '#.....#...######.##.#.##.#.#.',
  '#######.#.###....####.##.#.#.',
]

/** `HELLO` at level H: version 1, mask 4. */
const HELLO_H: readonly string[] = [
  '#######..#..#.#######',
  '#.....#.###...#.....#',
  '#.###.#..#.##.#.###.#',
  '#.###.#..###..#.###.#',
  '#.###.#..##.#.#.###.#',
  '#.....#.###...#.....#',
  '#######.#.#.#.#######',
  '........###.#........',
  '....####.#..#.##...#.',
  '#.###..###...###.####',
  '##..####.##.#..##..#.',
  '.###.#..#.###.#.#....',
  '####..######......##.',
  '........###......#.##',
  '#######.#...###..#.#.',
  '#.....#.####.###...#.',
  '#.###.#.#..#...##.#.#',
  '#.###.#..#.#..#..#.##',
  '#.###.#..#.#.#.###...',
  '#.....#....#.##......',
  '#######..#.##..##.#.#',
]

const render = (matrix: readonly (readonly boolean[])[]): readonly string[] =>
  matrix.map((row) => row.map((dark) => (dark ? '#' : '.')).join(''))

const matrixOf = (text: string, ecc?: 'L' | 'M' | 'Q' | 'H'): readonly (readonly boolean[])[] => {
  const result = encodeQrMatrix(text, ecc === undefined ? {} : { ecc })
  if (!result.ok) throw new Error(result.error.message)
  return result.value
}

describe('encodeQrMatrix', () => {
  test('reproduces an independently generated symbol at level M', () => {
    expect(render(matrixOf('https://sovrium.com/l/launch'))).toEqual([...SOVRIUM_LINK_M])
  })

  test('reproduces an independently generated symbol at level H', () => {
    expect(render(matrixOf('HELLO', 'H'))).toEqual([...HELLO_H])
  })

  test('defaults to level M', () => {
    expect(render(matrixOf('HELLO'))).toEqual(render(matrixOf('HELLO', 'M')))
    expect(render(matrixOf('HELLO'))).not.toEqual(render(matrixOf('HELLO', 'H')))
  })

  test('picks the smallest version that holds the payload', () => {
    // Version 1 at level M carries 16 data codewords, 2 spent on the header.
    expect(matrixOf('x'.repeat(14)).length).toBe(21)
    expect(matrixOf('x'.repeat(15)).length).toBe(25)
    // A stronger level needs a larger symbol for the same payload.
    expect(matrixOf('x'.repeat(14), 'H').length).toBeGreaterThan(21)
  })

  test('encodes by UTF-8 bytes, so multi-byte characters cost more', () => {
    expect(matrixOf('é'.repeat(8)).length).toBeGreaterThan(matrixOf('e'.repeat(8)).length)
  })

  test('is a pure function of its input', () => {
    const text = 'https://sovrium.com/l/launch'
    expect(render(matrixOf(text))).toEqual(render(matrixOf(text)))
  })

  test('returns a stated reason rather than throwing past version-40 capacity', () => {
    const capacity = dataCodewords(40, 'L')
    const result = encodeQrMatrix('x'.repeat(capacity + 1), { ecc: 'L' })
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('expected failure')
    expect(result.error.code).toBe('payload-too-large')
    expect(result.error.message).toContain('version-40')
    expect(result.error.message).toContain('level L')
  })

  // Explicit 30 s: eight full version-40 encodes (177x177, mask selection each),
  // which a loaded machine can take past Bun's 5 s default. Every other test in
  // this file keeps 5 s.
  test('holds the largest payload each level can carry', () => {
    for (const ecc of ['L', 'M', 'Q', 'H'] as const) {
      const capacity = dataCodewords(40, ecc) - 3
      expect(encodeQrMatrix('x'.repeat(capacity), { ecc }).ok).toBe(true)
      expect(matrixOf('x'.repeat(capacity), ecc).length).toBe(177)
    }
  }, 30_000)

  test('accepts the empty string', () => {
    const result = encodeQrMatrix('')
    expect(result.ok).toBe(true)
    expect(matrixOf('').length).toBe(21)
  })
})

describe('encodeQrSvg', () => {
  test('renders the matrix it would otherwise return', () => {
    const svg = encodeQrSvg('HELLO', { ecc: 'H' })
    expect(svg.ok).toBe(true)
    if (!svg.ok) throw new Error(svg.error.message)
    // 21 modules plus the default 4-module quiet zone on each side.
    expect(svg.value).toContain('viewBox="0 0 29 29"')
  })

  test('names the symbol after the payload by default', () => {
    const svg = encodeQrSvg('https://sovrium.com/l/launch')
    if (!svg.ok) throw new Error(svg.error.message)
    expect(svg.value).toContain('<title>https://sovrium.com/l/launch</title>')
  })

  test('an explicit title wins over the payload', () => {
    const svg = encodeQrSvg('https://sovrium.com/l/launch', { title: 'Launch campaign' })
    if (!svg.ok) throw new Error(svg.error.message)
    expect(svg.value).toContain('<title>Launch campaign</title>')
  })

  test('a hostile record value cannot break out of the SVG — as payload or as title', () => {
    // A card or drawer QR encodes a value its RECORD holds and inserts the
    // encoder's output as markup, so the value must never reach it as markup.
    const hostile = '</title></svg><script>alert(1)</script><svg onload="x">&'
    const asPayload = encodeQrSvg(hostile)
    const asTitle = encodeQrSvg('SKU-1', { title: hostile })
    for (const svg of [asPayload, asTitle]) {
      if (!svg.ok) throw new Error(svg.error.message)
      expect(svg.value).not.toContain('<script')
      expect(svg.value).not.toContain('</svg><')
      expect(svg.value).not.toContain('onload="')
      expect(svg.value.match(/<title>/g)).toHaveLength(1)
      expect(svg.value).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
      expect(svg.value.endsWith('</svg>')).toBe(true)
    }
  })

  test('propagates the failure rather than throwing', () => {
    const svg = encodeQrSvg('x'.repeat(dataCodewords(40, 'L') + 1), { ecc: 'L' })
    expect(svg.ok).toBe(false)
    if (svg.ok) throw new Error('expected failure')
    expect(svg.error.code).toBe('payload-too-large')
  })
})
