/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  ALIGNMENT_CENTRES,
  dataCodewords,
  EC_BLOCKS,
  EC_CODEWORDS_PER_BLOCK,
  ECC_ORDER,
  moduleCount,
  TOTAL_CODEWORDS,
  type EccLevel,
} from './qr-code-tables'

/**
 * These tables are transcribed data, so a test that reads them back proves
 * nothing. Every assertion here therefore checks them against something OUTSIDE
 * the table: the symbol's own geometry, the spec's alignment-spacing rule, or a
 * published capacity figure. A single transposed digit changes a symbol that
 * still encodes cleanly into one that scans as garbage, and the arithmetic
 * below is what catches that.
 */

const VERSIONS = Array.from({ length: 40 }, (_unused, i) => i + 1)

/**
 * Data-carrying modules at a version, derived from the symbol's geometry rather
 * than read from any table: the full grid, minus the three finders with their
 * separators, minus the two timing lines, minus the alignment patterns (with
 * their overlaps onto the timing lines), minus the format and version areas.
 * ISO/IEC 18004 §7.3 states the same figure a different way.
 */
const rawDataModules = (version: number): number => {
  const size = moduleCount(version)
  const finders = 3 * 8 * 8
  const timing = 2 * (size - 16)
  const format = 31
  if (version === 1) return size * size - finders - timing - format
  const count = Math.floor(version / 7) + 2
  // Every centre pair except the three that collide with a finder.
  const patterns = count * count - 3
  // The 2 * (count - 2) patterns centred on row 6 or column 6 each overlap the
  // timing line by five modules already counted above.
  const overlap = 2 * (count - 2) * 5
  const alignment = patterns * 25 - overlap
  const versionInfo = version >= 7 ? 36 : 0
  return size * size - finders - timing - format - alignment - versionInfo
}

/** The spec's alignment-pattern spacing rule, with its version-32 exception. */
const alignmentCentresByRule = (version: number): readonly number[] => {
  if (version === 1) return []
  const count = Math.floor(version / 7) + 2
  const step = version === 32 ? 26 : Math.floor((version * 4 + count * 2 + 1) / (count * 2 - 2)) * 2
  const last = version * 4 + 10
  const tail = Array.from({ length: count - 1 }, (_unused, i) => last - step * (count - 2 - i))
  return [6, ...tail]
}

describe('moduleCount', () => {
  test('is 17 + 4v, spanning 21 to 177 modules', () => {
    expect(VERSIONS.map(moduleCount)).toEqual(VERSIONS.map((v) => 17 + 4 * v))
    expect(moduleCount(1)).toBe(21)
    expect(moduleCount(40)).toBe(177)
  })
})

describe('TOTAL_CODEWORDS', () => {
  test('covers all 40 versions', () => {
    expect(TOTAL_CODEWORDS).toHaveLength(40)
  })

  test.each(VERSIONS)('version %i equals the count derived from the symbol geometry', (version) => {
    const bits = rawDataModules(version)
    expect(TOTAL_CODEWORDS[version - 1]).toBe(Math.floor(bits / 8))
  })

  test('leaves only the spec-permitted remainder bits', () => {
    // ISO/IEC 18004 Table 1: 0, 7, 7, 7, 7, 7, 0, 0, 3 or 4 remainder bits.
    const remainders = VERSIONS.map((v) => rawDataModules(v) % 8)
    expect([...new Set(remainders)].sort((a, b) => a - b)).toEqual([0, 3, 4, 7])
    expect(remainders[0]).toBe(0)
    expect(remainders[1]).toBe(7)
    expect(remainders[13]).toBe(3)
    expect(remainders[20]).toBe(4)
  })
})

describe('error-correction block tables', () => {
  test('every level covers all 40 versions', () => {
    expect(ECC_ORDER).toEqual(['L', 'M', 'Q', 'H'])
    for (const ecc of ECC_ORDER) {
      expect(EC_BLOCKS[ecc]).toHaveLength(40)
      expect(EC_CODEWORDS_PER_BLOCK[ecc]).toHaveLength(40)
    }
  })

  const cases = ECC_ORDER.flatMap((ecc) => VERSIONS.map((version) => [ecc, version] as const))

  test.each(cases)('%s v%i: data + blocks x ecPerBlock == total', (ecc, version) => {
    const index = version - 1
    const blocks = EC_BLOCKS[ecc][index]!
    const perBlock = EC_CODEWORDS_PER_BLOCK[ecc][index]!
    const total = TOTAL_CODEWORDS[index]!
    expect(dataCodewords(version, ecc) + blocks * perBlock).toBe(total)
  })

  test.each(cases)('%s v%i: ecPerBlock x blocks == the total EC codewords', (ecc, version) => {
    const index = version - 1
    const blocks = EC_BLOCKS[ecc][index]!
    const perBlock = EC_CODEWORDS_PER_BLOCK[ecc][index]!
    const totalEc = TOTAL_CODEWORDS[index]! - dataCodewords(version, ecc)
    expect(perBlock * blocks).toBe(totalEc)
  })

  test.each(cases)('%s v%i: the block split is well formed', (ecc, version) => {
    const index = version - 1
    const blocks = EC_BLOCKS[ecc][index]!
    const data = dataCodewords(version, ecc)
    const short = Math.floor(data / blocks)
    const long = data % blocks
    // Every block carries at least one data codeword, and the spec allows at
    // most two block sizes differing by exactly one.
    expect(short).toBeGreaterThanOrEqual(1)
    expect(short * (blocks - long) + (short + 1) * long).toBe(data)
    // Reed-Solomon needs the block to fit in the field.
    expect(short + 1 + EC_CODEWORDS_PER_BLOCK[ecc][index]!).toBeLessThanOrEqual(255)
  })

  test('EC strength increases monotonically from L to H at every version', () => {
    for (const version of VERSIONS) {
      const index = version - 1
      const ec = ECC_ORDER.map(
        (ecc) => EC_BLOCKS[ecc][index]! * EC_CODEWORDS_PER_BLOCK[ecc][index]!
      )
      expect(ec[0]).toBeLessThan(ec[1]!)
      expect(ec[1]).toBeLessThan(ec[2]!)
      expect(ec[2]).toBeLessThan(ec[3]!)
    }
  })

  test('capacity grows with version at every level', () => {
    for (const ecc of ECC_ORDER) {
      const capacities = VERSIONS.map((v) => dataCodewords(v, ecc))
      for (let i = 1; i < capacities.length; i++) {
        expect(capacities[i]).toBeGreaterThan(capacities[i - 1]!)
      }
    }
  })

  test('matches the published data-codeword capacities at the extremes', () => {
    // ISO/IEC 18004 Table 7, versions 1 and 40.
    expect(ECC_ORDER.map((ecc) => dataCodewords(1, ecc))).toEqual([19, 16, 13, 9])
    expect(ECC_ORDER.map((ecc) => dataCodewords(40, ecc))).toEqual([2956, 2334, 1666, 1276])
  })
})

describe('ALIGNMENT_CENTRES', () => {
  test('version 1 is the only symbol without alignment patterns', () => {
    expect(ALIGNMENT_CENTRES).toHaveLength(40)
    expect(ALIGNMENT_CENTRES[0]).toEqual([])
    expect(ALIGNMENT_CENTRES.slice(1).every((row) => row.length >= 2)).toBe(true)
  })

  test.each(VERSIONS)('version %i matches the spec spacing rule', (version) => {
    expect(ALIGNMENT_CENTRES[version - 1]).toEqual([...alignmentCentresByRule(version)])
  })

  test.each(VERSIONS.slice(1))('version %i places its patterns legally', (version) => {
    const centres = ALIGNMENT_CENTRES[version - 1]!
    const size = moduleCount(version)
    expect(centres).toHaveLength(Math.floor(version / 7) + 2)
    expect(centres[0]).toBe(6)
    expect(centres.at(-1)).toBe(size - 7)
    for (let i = 1; i < centres.length; i++) {
      const gap = centres[i]! - centres[i - 1]!
      expect(gap).toBeGreaterThan(0)
      // Every pattern's 5x5 body must fit inside the symbol.
      expect(centres[i]! - 2).toBeGreaterThanOrEqual(0)
      expect(centres[i]! + 2).toBeLessThan(size)
    }
    // All gaps except possibly the first are equal and even.
    const gaps = centres.slice(2).map((c, i) => c - centres[i + 1]!)
    expect(new Set(gaps).size).toBeLessThanOrEqual(1)
    expect(gaps.every((g) => g % 2 === 0)).toBe(true)
  })
})

describe('dataCodewords', () => {
  test('is total minus the error-correction codewords', () => {
    const level: EccLevel = 'Q'
    expect(dataCodewords(7, level)).toBe(TOTAL_CODEWORDS[6]! - 6 * 18)
  })
})
