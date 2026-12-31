/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { errorCorrection } from './qr-code-encode'
import { buildMatrix, formatBits } from './qr-code-matrix'
import { ALIGNMENT_CENTRES, moduleCount, type EccLevel } from './qr-code-tables'

/**
 * Placement and masking are verified by DECODING what the encoder emits.
 *
 * Everything below the fixtures is an independent reader: its own mask
 * predicates, its own function-module map derived from the spec's geometry, its
 * own BCH decoders. Nothing is imported from `matrix.ts` except the two
 * functions under test, so a transposed placement table or a mis-stepped data
 * pass cannot make both sides agree.
 */

// ─── fixtures ────────────────────────────────────────────────────────────

const LEVELS: readonly EccLevel[] = ['L', 'M', 'Q', 'H']

/**
 * ISO/IEC 18004 Annex I: the numeric string "01234567" at version 1, level M.
 * The encoder is byte-mode only, so the standard's BIT STREAM cannot travel
 * through the public API — but its 16 data codewords are published, and
 * `buildMatrix` takes codewords, so the placement stage is checked against the
 * standard directly.
 */
const ISO_DATA_CODEWORDS = [16, 32, 12, 86, 97, 128, 236, 17, 236, 17, 236, 17, 236, 17, 236, 17]

/** The Annex I symbol with mask pattern 2 applied, as the standard prints it. */
const ISO_ANNEX_I_MASK_2: readonly string[] = [
  '#######..#.##.#######',
  '#.....#..####.#.....#',
  '#.###.#.#.....#.###.#',
  '#.###.#.##....#.###.#',
  '#.###.#.#.###.#.###.#',
  '#.....#.#...#.#.....#',
  '#######.#.#.#.#######',
  '........#..##........',
  '#.#####..#..#.#####..',
  '...#.#.##.#.#..#.##..',
  '..#...##.#.#.#..#####',
  '....#....#.....####..',
  '...######..#.#..#....',
  '........#.#####..##..',
  '#######..##.#.##.....',
  '#.....#.#.#####...#.#',
  '#.###.#.#...#..#.##..',
  '#.###.#.##..#..#.....',
  '#.###.#.#.##.#..#.#..',
  '#.....#........##.##.',
  '#######.####.#..#.#..',
]

// ─── independent reader ──────────────────────────────────────────────────

/** The eight mask predicates, restated from ISO/IEC 18004 Table 10. */
const MASK: readonly ((r: number, c: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
]

/** Mark the 5x5 body of one alignment pattern. */
const markSquare = (mark: (r: number, c: number) => void, row: number, col: number): void => {
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) mark(row + dr, col + dc)
  }
}

/** Which modules carry function patterns, derived from the symbol's geometry. */
const functionMap = (version: number): boolean[][] => {
  const size = moduleCount(version)
  const map = Array.from({ length: size }, () => Array.from({ length: size }, () => false))
  const mark = (r: number, c: number): void => {
    if (r >= 0 && r < size && c >= 0 && c < size) map[r]![c] = true
  }
  // Finders plus their separators.
  for (const [br, bc] of [
    [0, 0],
    [0, size - 7],
    [size - 7, 0],
  ]) {
    for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) mark(br! + r, bc! + c)
  }
  // Timing lines.
  for (let i = 0; i < size; i++) {
    mark(6, i)
    mark(i, 6)
  }
  // Alignment patterns, minus the three that collide with a finder.
  const centres = ALIGNMENT_CENTRES[version - 1]!
  for (const r of centres) {
    for (const c of centres) {
      const collides = (r <= 8 && c <= 8) || (r <= 8 && c >= size - 9) || (r >= size - 9 && c <= 8)
      if (!collides) markSquare(mark, r, c)
    }
  }
  // Format areas plus the dark module.
  for (let i = 0; i < 9; i++) {
    mark(8, i)
    mark(i, 8)
  }
  for (let i = 0; i < 8; i++) {
    mark(8, size - 1 - i)
    mark(size - 1 - i, 8)
  }
  // Version information.
  if (version >= 7) {
    for (let i = 0; i < 18; i++) {
      mark(Math.floor(i / 3), size - 11 + (i % 3))
      mark(size - 11 + (i % 3), Math.floor(i / 3))
    }
  }
  return map
}

const versionOf = (matrix: readonly (readonly boolean[])[]): number => (matrix.length - 17) / 4

/** Divide a bit string by a BCH generator and return the remainder. */
const bchRemainder = (value: number, generator: number, dataBits: number): number => {
  const width = 31 - Math.clz32(generator)
  let remainder = value
  for (let bit = dataBits - 1; bit >= 0; bit--) {
    if ((remainder >> (bit + width)) & 1) remainder ^= generator << bit
  }
  return remainder
}

/** Read one copy of the 15-bit format information out of a symbol. */
const readFormatCopy = (
  matrix: readonly (readonly boolean[])[],
  copy: 0 | 1
): { readonly level: EccLevel | undefined; readonly mask: number } => {
  const size = matrix.length
  const at = (r: number, c: number): number => (matrix[r]![c] ? 1 : 0)
  // Copy 1 climbs column 8 and turns left along row 8; copy 2 runs leftwards
  // along row 8 from the right edge, then downwards along column 8.
  const bits =
    copy === 0
      ? [
          ...Array.from({ length: 6 }, (_unused, i) => at(i, 8)),
          at(7, 8),
          at(8, 8),
          at(8, 7),
          ...Array.from({ length: 6 }, (_unused, i) => at(8, 5 - i)),
        ]
      : [
          ...Array.from({ length: 8 }, (_unused, i) => at(8, size - 1 - i)),
          ...Array.from({ length: 7 }, (_unused, i) => at(size - 7 + i, 8)),
        ]
  const raw = bits.reduce((acc, bit, i) => acc | (bit << i), 0)
  // Undo the spec's fixed XOR mask, then check the BCH(15,5) parity.
  const unmasked = raw ^ 0b101_0100_0001_0010
  if (bchRemainder(unmasked, 0b101_0011_0111, 5) !== 0) return { level: undefined, mask: -1 }
  const data = unmasked >> 10
  const level = (['M', 'L', 'H', 'Q'] as const)[(data >> 3) & 0b11]
  return { level, mask: data & 0b111 }
}

/** Read the 18-bit version information, or `undefined` below version 7. */
const readVersionInfo = (
  matrix: readonly (readonly boolean[])[],
  copy: 0 | 1
): number | undefined => {
  const size = matrix.length
  if (size < 45) return undefined
  const bits = Array.from({ length: 18 }, (_unused, i): number => {
    const row = Math.floor(i / 3)
    const col = size - 11 + (i % 3)
    return (copy === 0 ? matrix[row]![col] : matrix[col]![row]) ? 1 : 0
  })
  const raw = bits.reduce((acc, bit, i) => acc | (bit << i), 0)
  if (bchRemainder(raw, 0b1_1111_0010_0101, 6) !== 0) return undefined
  return raw >> 12
}

/** Undo the mask, walk the zig-zag, and return the symbol's raw bit stream. */
const readDataBits = (matrix: readonly (readonly boolean[])[], mask: number): number[] => {
  const size = matrix.length
  const version = versionOf(matrix)
  const map = functionMap(version)
  const columns = Array.from({ length: size }, (_unused, i) => size - 1 - i).filter((c) => c !== 6)
  const bits: number[] = []
  let upward = true
  for (let pair = 0; pair * 2 < columns.length; pair++) {
    for (let step = 0; step < size; step++) {
      const row = upward ? size - 1 - step : step
      for (const offset of [0, 1]) {
        const col = columns[pair * 2 + offset]!
        if (map[row]![col]) continue
        bits.push((matrix[row]![col] ? 1 : 0) ^ (MASK[mask]!(row, col) ? 1 : 0))
      }
    }
    upward = !upward
  }
  return bits
}

const render = (matrix: readonly (readonly boolean[])[]): readonly string[] =>
  matrix.map((row) => row.map((dark) => (dark ? '#' : '.')).join(''))

const isoMatrix = (): readonly (readonly boolean[])[] =>
  buildMatrix([...ISO_DATA_CODEWORDS, ...errorCorrection(ISO_DATA_CODEWORDS, 10)], 1, 'M')

/**
 * A corpus wide enough that the encoder reaches for every mask pattern.
 *
 * It drives `buildMatrix` with pseudo-random codewords rather than payloads, so
 * it exercises placement and masking without depending on the bit-stream stage.
 * Version 4 block geometry: one block at every level.
 */
const CORPUS_GEOMETRY: Readonly<Record<EccLevel, { readonly data: number; readonly ec: number }>> =
  {
    L: { data: 80, ec: 20 },
    M: { data: 64, ec: 18 },
    Q: { data: 48, ec: 26 },
    H: { data: 36, ec: 16 },
  }

const corpus = (): readonly {
  readonly matrix: readonly (readonly boolean[])[]
  readonly ecc: EccLevel
}[] => {
  let seed = 0x13_57_9b_df
  const next = (): number => {
    seed = (seed * 1_103_515_245 + 12_345) & 0x7f_ff_ff_ff
    return (seed >> 16) & 0xff
  }
  return Array.from({ length: 160 }, (_unused, i) => {
    const ecc = LEVELS[i % 4]!
    const { data, ec } = CORPUS_GEOMETRY[ecc]
    const codewords = Array.from({ length: data }, next)
    return { matrix: buildMatrix([...codewords, ...errorCorrection(codewords, ec)], 4, ecc), ecc }
  })
}

/** ISO/IEC 18004 §7.8.3, restated independently. */
const penalty = (matrix: readonly (readonly boolean[])[]): number => {
  const size = matrix.length
  const at = (r: number, c: number): number => (matrix[r]![c] ? 1 : 0)
  const lines = [
    ...Array.from({ length: size }, (_u, r) => Array.from({ length: size }, (_v, c) => at(r, c))),
    ...Array.from({ length: size }, (_u, c) => Array.from({ length: size }, (_v, r) => at(r, c))),
  ]
  // Rule 1: runs of five or more.
  const rule1 = lines.reduce((sum, line) => {
    let total = 0
    let run = 1
    for (let i = 1; i < line.length; i++) {
      if (line[i] === line[i - 1]) run++
      else {
        if (run >= 5) total += 3 + (run - 5)
        run = 1
      }
    }
    return sum + total + (run >= 5 ? 3 + (run - 5) : 0)
  }, 0)
  // Rule 2: same-colour 2x2 blocks.
  let rule2 = 0
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const sum = at(r, c) + at(r, c + 1) + at(r + 1, c) + at(r + 1, c + 1)
      if (sum === 0 || sum === 4) rule2 += 3
    }
  }
  // Rule 3: the finder-like 1:1:3:1:1 sequence with its light margin.
  const rule3 = lines.reduce((sum, line) => {
    let total = 0
    let window = 0
    for (let i = 0; i < line.length; i++) {
      window = ((window << 1) & 0x7_ff) | line[i]!
      if (i >= 10 && (window === 0x5_d0 || window === 0x0_5d)) total += 40
    }
    return sum + total
  }, 0)
  // Rule 4: deviation of the dark proportion from 50%, in 5% steps.
  const dark = matrix.flat().filter(Boolean).length
  const percent = (dark * 100) / (size * size)
  const rule4 = Math.floor(Math.abs(percent - 50) / 5) * 10
  return rule1 + rule2 + rule3 + rule4
}

// ─── the tests ───────────────────────────────────────────────────────────

describe('formatBits', () => {
  // ISO/IEC 18004 Table C.1, the full published set of format-information
  // strings, written most-significant bit first.
  const PUBLISHED: Readonly<Record<EccLevel, readonly string[]>> = {
    L: [
      '111011111000100',
      '111001011110011',
      '111110110101010',
      '111100010011101',
      '110011000101111',
      '110001100011000',
      '110110001000001',
      '110100101110110',
    ],
    M: [
      '101010000010010',
      '101000100100101',
      '101111001111100',
      '101101101001011',
      '100010111111001',
      '100000011001110',
      '100111110010111',
      '100101010100000',
    ],
    Q: [
      '011010101011111',
      '011000001101000',
      '011111100110001',
      '011101000000110',
      '010010010110100',
      '010000110000011',
      '010111011011010',
      '010101111101101',
    ],
    H: [
      '001011010001001',
      '001001110111110',
      '001110011100111',
      '001100111010000',
      '000011101100010',
      '000001001010101',
      '000110100001100',
      '000100000111011',
    ],
  }

  const combinations = LEVELS.flatMap((ecc) =>
    Array.from({ length: 8 }, (_unused, mask) => [ecc, mask] as const)
  )

  test.each(combinations)('%s mask %i matches the published string', (ecc, mask) => {
    expect(formatBits(ecc, mask).toString(2).padStart(15, '0')).toBe(PUBLISHED[ecc][mask]!)
  })

  test.each(combinations)('%s mask %i survives an independent BCH decode', (ecc, mask) => {
    const unmasked = formatBits(ecc, mask) ^ 0b101_0100_0001_0010
    expect(bchRemainder(unmasked, 0b101_0011_0111, 5)).toBe(0)
    const data = unmasked >> 10
    expect((['M', 'L', 'H', 'Q'] as const)[(data >> 3) & 0b11]).toBe(ecc)
    expect(data & 0b111).toBe(mask)
  })

  test('every pair of the 32 strings differs in at least 7 bits', () => {
    const all = combinations.map(([ecc, mask]) => formatBits(ecc, mask))
    const distances = all.flatMap((a, i) =>
      all.slice(i + 1).map((b) => {
        let bits = 0
        for (let n = 0; n < 15; n++) bits += ((a ^ b) >> n) & 1
        return bits
      })
    )
    // The BCH(15,5) code used here has minimum distance 7.
    expect(Math.min(...distances)).toBe(7)
  })
})

describe('format information in the emitted symbol', () => {
  // Explicit 30 s: this encodes the whole corpus, version-40 symbols included,
  // which a loaded machine can take past Bun's 5 s default. Every other test in
  // this file keeps 5 s.
  test('both copies decode to the requested level, and agree with each other', () => {
    const seen = new Set<string>()
    for (const { matrix, ecc } of corpus()) {
      const first = readFormatCopy(matrix, 0)
      const second = readFormatCopy(matrix, 1)
      expect(first.level).toBe(ecc)
      expect(second).toEqual(first)
      expect(first.mask).toBeGreaterThanOrEqual(0)
      expect(first.mask).toBeLessThanOrEqual(7)
      seen.add(`${ecc}${String(first.mask)}`)
    }
    // The corpus has to actually exercise the mask range, or the round trip
    // above would be a much weaker claim than it looks.
    const masks = new Set([...seen].map((key) => key.slice(1)))
    expect(masks.size).toBe(8)
  }, 30_000)

  test('round-trips for every level x mask the encoder can emit', () => {
    // Written straight into a symbol rather than waiting for a payload that
    // happens to select each mask.
    for (const ecc of LEVELS) {
      for (let mask = 0; mask < 8; mask++) {
        const value = formatBits(ecc, mask)
        const size = 21
        const grid = Array.from({ length: size }, () => Array.from({ length: size }, () => false))
        const copy1: readonly (readonly [number, number])[] = [
          [0, 8],
          [1, 8],
          [2, 8],
          [3, 8],
          [4, 8],
          [5, 8],
          [7, 8],
          [8, 8],
          [8, 7],
          [8, 5],
          [8, 4],
          [8, 3],
          [8, 2],
          [8, 1],
          [8, 0],
        ]
        for (let i = 0; i < 15; i++) {
          const bit = ((value >> i) & 1) === 1
          const [r, c] = copy1[i]!
          grid[r]![c] = bit
          if (i < 8) grid[8]![size - 1 - i] = bit
          else grid[size - 15 + i]![8] = bit
        }
        expect(readFormatCopy(grid, 0)).toEqual({ level: ecc, mask })
        expect(readFormatCopy(grid, 1)).toEqual({ level: ecc, mask })
      }
    }
  })
})

describe('version information', () => {
  const versions = [7, 8, 13, 20, 27, 33, 40]

  test('version 7 carries the published 18-bit string', () => {
    const matrix = buildMatrix(
      Array.from({ length: 196 }, (_unused, i) => i % 251),
      7,
      'L'
    )
    const size = matrix.length
    const bits = Array.from({ length: 18 }, (_unused, i) =>
      matrix[Math.floor(i / 3)]![size - 11 + (i % 3)] ? '1' : '0'
    )
    // ISO/IEC 18004 Table D.1, version 7: 000111110010010100.
    expect(bits.reverse().join('')).toBe('000111110010010100')
  })

  test.each(versions)('version %i decodes from both copies', (version) => {
    const total = { 7: 196, 8: 242, 13: 532, 20: 1085, 27: 1828, 33: 2611, 40: 3706 }[version]!
    const matrix = buildMatrix(
      Array.from({ length: total }, (_unused, i) => (i * 37) % 256),
      version,
      'L'
    )
    expect(readVersionInfo(matrix, 0)).toBe(version)
    expect(readVersionInfo(matrix, 1)).toBe(version)
  })

  test('versions below 7 carry no version information area', () => {
    const matrix = buildMatrix(
      Array.from({ length: 134 }, () => 0),
      5,
      'L'
    )
    expect(matrix).toHaveLength(37)
    expect(readVersionInfo(matrix, 0)).toBeUndefined()
  })
})

describe('function patterns', () => {
  const versions = [1, 2, 6, 7, 14, 25, 40]

  test.each(versions)('version %i places three finders with light separators', (version) => {
    const total = { 1: 26, 2: 44, 6: 172, 7: 196, 14: 581, 25: 1588, 40: 3706 }[version]!
    const matrix = buildMatrix(
      Array.from({ length: total }, (_unused, i) => i % 256),
      version,
      'L'
    )
    const size = moduleCount(version)
    expect(matrix).toHaveLength(size)
    for (const [br, bc] of [
      [0, 0],
      [0, size - 7],
      [size - 7, 0],
    ]) {
      for (let r = 0; r < 7; r++) {
        for (let c = 0; c < 7; c++) {
          const distance = Math.max(Math.abs(r - 3), Math.abs(c - 3))
          expect(matrix[br! + r]![bc! + c]).toBe(distance === 3 || distance <= 1)
        }
      }
    }
    // The separator ring around the top-left finder is always light.
    for (let i = 0; i <= 7; i++) {
      expect(matrix[7]![i]).toBe(false)
      expect(matrix[i]![7]).toBe(false)
    }
  })

  test.each(versions)('version %i alternates both timing lines from a dark module', (version) => {
    const total = { 1: 26, 2: 44, 6: 172, 7: 196, 14: 581, 25: 1588, 40: 3706 }[version]!
    const matrix = buildMatrix(
      Array.from({ length: total }, (_unused, i) => i % 256),
      version,
      'M'
    )
    const size = moduleCount(version)
    for (let i = 8; i < size - 8; i++) {
      expect(matrix[6]![i]).toBe(i % 2 === 0)
      expect(matrix[i]![6]).toBe(i % 2 === 0)
    }
  })

  test.each(versions)('version %i sets the dark module at (4v + 9, 8)', (version) => {
    const total = { 1: 26, 2: 44, 6: 172, 7: 196, 14: 581, 25: 1588, 40: 3706 }[version]!
    const matrix = buildMatrix(
      Array.from({ length: total }, () => 0),
      version,
      'H'
    )
    expect(matrix[4 * version + 9]![8]).toBe(true)
  })

  test.each(versions.slice(1))(
    'version %i draws every non-colliding alignment pattern',
    (version) => {
      const total = { 2: 44, 6: 172, 7: 196, 14: 581, 25: 1588, 40: 3706 }[version]!
      const matrix = buildMatrix(
        Array.from({ length: total }, (_unused, i) => i % 256),
        version,
        'Q'
      )
      const size = moduleCount(version)
      const centres = ALIGNMENT_CENTRES[version - 1]!
      let drawn = 0
      for (const row of centres) {
        for (const col of centres) {
          const collides =
            (row <= 8 && col <= 8) || (row <= 8 && col >= size - 9) || (row >= size - 9 && col <= 8)
          if (collides) continue
          drawn++
          for (let dr = -2; dr <= 2; dr++) {
            for (let dc = -2; dc <= 2; dc++) {
              const distance = Math.max(Math.abs(dr), Math.abs(dc))
              expect(matrix[row + dr]![col + dc]).toBe(distance !== 1)
            }
          }
        }
      }
      expect(drawn).toBe(centres.length * centres.length - 3)
    }
  )
})

describe('the ISO/IEC 18004 Annex I worked example', () => {
  test('re-masked to pattern 2, it is the symbol the standard prints', () => {
    const matrix = isoMatrix()
    const chosen = readFormatCopy(matrix, 0).mask
    const map = functionMap(1)
    const value = formatBits('M', 2)
    const copy1: readonly (readonly [number, number])[] = [
      [0, 8],
      [1, 8],
      [2, 8],
      [3, 8],
      [4, 8],
      [5, 8],
      [7, 8],
      [8, 8],
      [8, 7],
      [8, 5],
      [8, 4],
      [8, 3],
      [8, 2],
      [8, 1],
      [8, 0],
    ]
    // Strip the encoder's own mask and apply pattern 2 in its place, so the
    // comparison is against the standard's figure module for module.
    const remasked = matrix.map((row, r) =>
      row.map((dark, c) => (map[r]![c] ? dark : (dark !== MASK[chosen]!(r, c)) !== MASK[2]!(r, c)))
    ) as boolean[][]
    for (let i = 0; i < 15; i++) {
      const bit = ((value >> i) & 1) === 1
      const [r, c] = copy1[i]!
      remasked[r]![c] = bit
      if (i < 8) remasked[8]![20 - i] = bit
      else remasked[6 + i]![8] = bit
    }
    remasked[13]![8] = true
    expect(render(remasked)).toEqual([...ISO_ANNEX_I_MASK_2])
  })

  test("its module stream decodes back to the standard's codewords", () => {
    const matrix = isoMatrix()
    const { level, mask } = readFormatCopy(matrix, 0)
    expect(level).toBe('M')
    const bits = readDataBits(matrix, mask)
    expect(bits).toHaveLength(208)
    const words = Array.from({ length: 26 }, (_unused, i) =>
      bits.slice(i * 8, i * 8 + 8).reduce((acc, bit) => (acc << 1) | bit, 0)
    )
    expect(words.slice(0, 16)).toEqual(ISO_DATA_CODEWORDS)
    expect(words.slice(16)).toEqual([...errorCorrection(ISO_DATA_CODEWORDS, 10)])
  })

  test('the encoder picks mask 0, the penalty-minimal choice for this symbol', () => {
    expect(readFormatCopy(isoMatrix(), 0).mask).toBe(0)
  })
})

describe('the data pass', () => {
  test('writes every non-function module exactly once, column 0 included', () => {
    // The zig-zag walks two-column strips right to left, stepping OVER the
    // vertical timing column. Pairing the columns after removing column 6 is
    // what keeps the last strip at columns 1 and 0; an implementation that
    // shifts a strip off column 6 and still steps by two re-walks one strip and
    // never reaches column 0 at all. A distinct byte per codeword makes that
    // visible: the recovered stream would repeat and truncate.
    for (const version of [1, 2, 7, 14]) {
      const total = { 1: 26, 2: 44, 7: 196, 14: 581 }[version]!
      const codewords = Array.from({ length: total }, (_unused, i) => (i * 97 + 13) % 256)
      const matrix = buildMatrix(codewords, version, 'L')
      const { mask } = readFormatCopy(matrix, 0)
      const bits = readDataBits(matrix, mask)
      const words = Array.from({ length: total }, (_unused, i) =>
        bits.slice(i * 8, i * 8 + 8).reduce((acc, bit) => (acc << 1) | bit, 0)
      )
      expect(words).toEqual(codewords)
      // The remainder bits the spec leaves over must be light after unmasking.
      expect(bits.slice(total * 8).every((bit) => bit === 0)).toBe(true)
    }
  })

  test('visits every non-function module, and reaches column 0', () => {
    for (const version of [1, 2, 7, 14]) {
      const total = { 1: 26, 2: 44, 7: 196, 14: 581 }[version]!
      const size = moduleCount(version)
      const map = functionMap(version)
      const free = map.flat().filter((isFunction) => !isFunction).length
      const matrix = buildMatrix(
        Array.from({ length: total }, () => 0),
        version,
        'L'
      )
      const { mask } = readFormatCopy(matrix, 0)
      // Exactly as many bits as there are free modules: no module read twice,
      // none skipped, and the whole grid covered.
      expect(readDataBits(matrix, mask)).toHaveLength(free)
      expect(free).toBeGreaterThanOrEqual(total * 8)
      expect(free - total * 8).toBeLessThan(8)
      // Column 0 is free below the finders and must be part of that walk.
      const columnZeroFree = Array.from({ length: size }, (_unused, r) => r).filter(
        (r) => !map[r]![0]
      )
      expect(columnZeroFree.length).toBeGreaterThan(0)
    }
  })
})

describe('mask selection', () => {
  test('the emitted symbol is the lowest-penalty candidate, ties going to the lower mask', () => {
    for (const version of [1, 2, 4]) {
      const total = { 1: 26, 2: 44, 4: 100 }[version]!
      for (const ecc of LEVELS) {
        for (const salt of [7, 61, 199]) {
          const codewords = Array.from({ length: total }, (_unused, i) => (i * salt + 5) % 256)
          const matrix = buildMatrix(codewords, version, ecc)
          const chosen = readFormatCopy(matrix, 0).mask
          const map = functionMap(version)
          const size = matrix.length
          // Rebuild each candidate from the emitted symbol by swapping masks.
          const scores = Array.from({ length: 8 }, (_unused, mask) => {
            const candidate = matrix.map((row, r) =>
              row.map((dark, c) =>
                map[r]![c] ? dark : (dark !== MASK[chosen]!(r, c)) !== MASK[mask]!(r, c)
              )
            ) as boolean[][]
            const value = formatBits(ecc, mask)
            const copy1: readonly (readonly [number, number])[] = [
              [0, 8],
              [1, 8],
              [2, 8],
              [3, 8],
              [4, 8],
              [5, 8],
              [7, 8],
              [8, 8],
              [8, 7],
              [8, 5],
              [8, 4],
              [8, 3],
              [8, 2],
              [8, 1],
              [8, 0],
            ]
            for (let i = 0; i < 15; i++) {
              const bit = ((value >> i) & 1) === 1
              const [r, c] = copy1[i]!
              candidate[r]![c] = bit
              if (i < 8) candidate[8]![size - 1 - i] = bit
              else candidate[size - 15 + i]![8] = bit
            }
            return penalty(candidate)
          })
          const best = Math.min(...scores)
          expect(scores[chosen]).toBe(best)
          expect(scores.indexOf(best)).toBe(chosen)
        }
      }
    }
  })
})

describe('buildMatrix', () => {
  test('returns a frozen matrix of the right size', () => {
    const matrix = buildMatrix(
      Array.from({ length: 26 }, () => 0),
      1,
      'M'
    )
    expect(Object.isFrozen(matrix)).toBe(true)
    expect(Object.isFrozen(matrix[0])).toBe(true)
    expect(matrix).toHaveLength(21)
    expect(matrix[0]).toHaveLength(21)
  })

  test('is deterministic', () => {
    const codewords = Array.from({ length: 44 }, (_unused, i) => (i * 31) % 256)
    expect(render(buildMatrix(codewords, 2, 'Q'))).toEqual(render(buildMatrix(codewords, 2, 'Q')))
  })
})
