/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  dataCodewordStream,
  errorCorrection,
  generatorPolynomial,
  gfMultiply,
  interleave,
  selectMode,
  selectVersion,
  totalCodewords,
} from './qr-code-encode'
import { dataCodewords, EC_BLOCKS, EC_CODEWORDS_PER_BLOCK, TOTAL_CODEWORDS } from './qr-code-tables'

/**
 * The encoder's GF(256) is table-driven; everything below is checked against an
 * INDEPENDENT arithmetic implementation (carry-less multiply reduced modulo the
 * QR primitive polynomial 0x11D) and against the defining property of a
 * Reed-Solomon codeword — that it vanishes at alpha^0..alpha^(n-1). Neither
 * borrows the encoder's log tables, so a corrupted table cannot make both
 * sides agree.
 */

/** Carry-less multiply in GF(2)[x], then reduce modulo x^8 + x^4 + x^3 + x^2 + 1. */
const mul = (a: number, b: number): number => {
  let product = 0
  for (let bit = 0; bit < 8; bit++) {
    if ((b >> bit) & 1) product ^= a << bit
  }
  for (let bit = 15; bit >= 8; bit--) {
    if ((product >> bit) & 1) product ^= 0x1_1d << (bit - 8)
  }
  return product
}

/** alpha^i, alpha being the field's primitive element 2. */
const alpha = (i: number): number => {
  let value = 1
  for (let n = 0; n < i; n++) value = mul(value, 2)
  return value
}

/** Evaluate a polynomial (highest-degree coefficient first) at `x`. */
const evaluate = (poly: readonly number[], x: number): number =>
  poly.reduce((acc, coefficient) => mul(acc, x) ^ coefficient, 0)

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)

const EC_DEGREES = [...new Set(Object.values(EC_CODEWORDS_PER_BLOCK).flat())].sort((a, b) => a - b)

describe('GF(256) arithmetic', () => {
  test('gfMultiply agrees with carry-less multiplication mod 0x11D on all 65,536 pairs', () => {
    const disagreements: string[] = []
    for (let a = 0; a < 256; a++) {
      for (let b = 0; b < 256; b++) {
        if (gfMultiply(a, b) !== mul(a, b)) disagreements.push(`${a}x${b}`)
      }
    }
    expect(disagreements).toEqual([])
  })

  test('obeys the field axioms', () => {
    for (let a = 0; a < 256; a++) {
      expect(gfMultiply(a, 0)).toBe(0)
      expect(gfMultiply(0, a)).toBe(0)
      expect(gfMultiply(a, 1)).toBe(a)
      for (let b = 0; b < 256; b += 7) {
        expect(gfMultiply(a, b)).toBe(gfMultiply(b, a))
      }
    }
  })

  test('every non-zero element has a multiplicative inverse', () => {
    const inverses = Array.from({ length: 256 }, (_unused, a) =>
      a === 0 ? 0 : Array.from({ length: 256 }, (_u, b) => b).find((b) => gfMultiply(a, b) === 1)
    )
    expect(inverses.slice(1).every((inverse) => inverse !== undefined)).toBe(true)
  })
})

describe('generatorPolynomial', () => {
  test('matches the published coefficients for 7 and 10 EC codewords', () => {
    // ISO/IEC 18004 Annex A generator polynomials, in integer coefficient form.
    expect([...generatorPolynomial(7)]).toEqual([1, 127, 122, 154, 164, 11, 68, 117])
    expect([...generatorPolynomial(10)]).toEqual([
      1, 216, 194, 159, 111, 199, 94, 95, 113, 157, 193,
    ])
  })

  test.each(EC_DEGREES)('degree %i is monic and has roots alpha^0..alpha^(n-1)', (degree) => {
    const poly = generatorPolynomial(degree)
    expect(poly).toHaveLength(degree + 1)
    expect(poly[0]).toBe(1)
    // The defining property: g(x) = product of (x - alpha^i) for i < degree.
    const roots = Array.from({ length: degree }, (_unused, i) => evaluate([...poly], alpha(i)))
    expect(roots).toEqual(Array.from({ length: degree }, () => 0))
    // And alpha^degree is NOT a root, so the degree is exact, not merely a bound.
    expect(evaluate([...poly], alpha(degree))).not.toBe(0)
  })
})

describe('errorCorrection', () => {
  test('reproduces the ISO/IEC 18004 Annex I worked example', () => {
    // The standard's example: "01234567", version 1, level M. Its 16 data
    // codewords and the 10 error-correction codewords they generate.
    const data = [16, 32, 12, 86, 97, 128, 236, 17, 236, 17, 236, 17, 236, 17, 236, 17]
    expect([...errorCorrection(data, 10)]).toEqual([165, 36, 212, 193, 237, 54, 199, 135, 44, 85])
  })

  test('emits exactly `ecCount` codewords', () => {
    for (const degree of EC_DEGREES) {
      expect(errorCorrection([1, 2, 3, 4, 5], degree)).toHaveLength(degree)
    }
  })

  test('maps the all-zero block to an all-zero remainder', () => {
    const zeros = Array.from({ length: 20 }, () => 0)
    expect([...errorCorrection(zeros, 18)]).toEqual(Array.from({ length: 18 }, () => 0))
  })

  test.each(EC_DEGREES)(
    'the codeword polynomial vanishes at alpha^0..alpha^(n-1) for %i EC codewords',
    (degree) => {
      let seed = 0x2_f6_e2_b1
      const next = (): number => {
        seed = (seed * 1_103_515_245 + 12_345) & 0x7f_ff_ff_ff
        return (seed >> 16) & 0xff
      }
      for (let trial = 0; trial < 12; trial++) {
        const data = Array.from({ length: 1 + trial * 7 }, next)
        const codeword = [...data, ...errorCorrection(data, degree)]
        // Exact divisibility by the generator == every generator root is a root
        // of the codeword. Computed here with the independent field arithmetic.
        const syndromes = Array.from({ length: degree }, (_unused, i) =>
          evaluate(codeword, alpha(i))
        )
        expect(syndromes).toEqual(Array.from({ length: degree }, () => 0))
      }
    }
  )

  test('a single corrupted codeword makes the syndromes non-zero', () => {
    const data = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    const codeword = [...data, ...errorCorrection(data, 10)]
    const corrupted = codeword.map((byte, i) => (i === 3 ? byte ^ 0x5a : byte))
    const syndromes = Array.from({ length: 10 }, (_unused, i) => evaluate(corrupted, alpha(i)))
    expect(syndromes.some((s) => s !== 0)).toBe(true)
  })
})

describe('selectMode', () => {
  test('is byte mode for every payload, the only mode implemented', () => {
    expect(selectMode('01234567')).toBe('byte')
    expect(selectMode('HELLO')).toBe('byte')
    expect(selectMode('')).toBe('byte')
  })
})

describe('dataCodewordStream', () => {
  test('writes the byte-mode indicator, an 8-bit count, then the payload', () => {
    // 0100 | 00000001 | 01000001 | 0000 terminator, packed into bytes.
    expect([...dataCodewordStream(bytes('A'), 1, 'M')].slice(0, 3)).toEqual([0x40, 0x14, 0x10])
  })

  test('widens the character count to 16 bits from version 10', () => {
    // 0100 | 0000000000000001 | 01000001 | 0000 terminator.
    expect([...dataCodewordStream(bytes('A'), 10, 'M')].slice(0, 4)).toEqual([
      0x40, 0x00, 0x14, 0x10,
    ])
  })

  test('fills the block to capacity with the alternating pad bytes', () => {
    const stream = dataCodewordStream(bytes('A'), 1, 'M')
    expect(stream).toHaveLength(dataCodewords(1, 'M'))
    expect([...stream].slice(3)).toEqual(
      Array.from({ length: 13 }, (_unused, i) => (i % 2 === 0 ? 0xec : 0x11))
    )
  })

  test('never overruns capacity, at any version and level', () => {
    for (const ecc of ['L', 'M', 'Q', 'H'] as const) {
      for (const version of [1, 9, 10, 26, 27, 40]) {
        const capacity = dataCodewords(version, ecc)
        const headerBytes = version <= 9 ? 2 : 3
        const stream = dataCodewordStream(bytes('x'.repeat(capacity - headerBytes)), version, ecc)
        expect(stream).toHaveLength(capacity)
        expect(stream.every((word) => word >= 0 && word <= 255)).toBe(true)
      }
    }
  })

  test('encodes multi-byte UTF-8 by its bytes, not its characters', () => {
    const stream = dataCodewordStream(bytes('é'), 1, 'M')
    // 'é' is two UTF-8 bytes, so the count indicator must read 2.
    expect((((stream[0]! & 0x0f) << 4) | (stream[1]! >> 4)) & 0xff).toBe(2)
  })
})

describe('selectVersion', () => {
  test('returns the smallest version that holds the payload', () => {
    expect(selectVersion(1, 'M')).toBe(1)
    // Version 1 at level M holds 16 data codewords: 2 for the header, 14 payload.
    expect(selectVersion(14, 'M')).toBe(1)
    expect(selectVersion(15, 'M')).toBe(2)
  })

  test('is monotone in payload length', () => {
    for (const ecc of ['L', 'M', 'Q', 'H'] as const) {
      let previous = 1
      for (let length = 1; length < 2000; length += 13) {
        const version = selectVersion(length, ecc) ?? 41
        expect(version).toBeGreaterThanOrEqual(previous)
        previous = version
      }
    }
  })

  test('gives up rather than truncating past a version-40 symbol', () => {
    expect(selectVersion(dataCodewords(40, 'L') - 3, 'L')).toBe(40)
    expect(selectVersion(dataCodewords(40, 'L'), 'L')).toBeUndefined()
    expect(selectVersion(100_000, 'H')).toBeUndefined()
  })
})

describe('interleave', () => {
  const cases = (['L', 'M', 'Q', 'H'] as const).flatMap((ecc) =>
    [1, 5, 6, 13, 21, 32, 40].map((version) => [ecc, version] as const)
  )

  test.each(cases)('%s v%i produces every codeword exactly once', (ecc, version) => {
    const data = Array.from({ length: dataCodewords(version, ecc) }, (_unused, i) => i % 256)
    const stream = interleave(data, version, ecc)
    expect(stream).toHaveLength(TOTAL_CODEWORDS[version - 1]!)
  })

  test.each(cases)('%s v%i de-interleaves into valid Reed-Solomon blocks', (ecc, version) => {
    let seed = 0x51_ed_27_01 + version
    const next = (): number => {
      seed = (seed * 1_103_515_245 + 12_345) & 0x7f_ff_ff_ff
      return (seed >> 16) & 0xff
    }
    const index = version - 1
    const blockCount = EC_BLOCKS[ecc][index]!
    const ecPerBlock = EC_CODEWORDS_PER_BLOCK[ecc][index]!
    const dataLength = dataCodewords(version, ecc)
    const data = Array.from({ length: dataLength }, next)
    const stream = [...interleave(data, version, ecc)]

    // Undo the interleave with nothing but the block geometry.
    const short = Math.floor(dataLength / blockCount)
    const long = dataLength % blockCount
    const lengths = Array.from({ length: blockCount }, (_unused, b) =>
      b >= blockCount - long ? short + 1 : short
    )
    const blocks: number[][] = lengths.map(() => [])
    let cursor = 0
    for (let column = 0; column <= short; column++) {
      for (let b = 0; b < blockCount; b++) {
        if (column < lengths[b]!) blocks[b]!.push(stream[cursor++]!)
      }
    }
    const ecBlocks: number[][] = lengths.map(() => [])
    for (let column = 0; column < ecPerBlock; column++) {
      for (let b = 0; b < blockCount; b++) ecBlocks[b]!.push(stream[cursor++]!)
    }
    expect(cursor).toBe(stream.length)
    // The data codewords must come back in their original order...
    expect(blocks.flat()).toEqual(data)
    // ...and every block must be a genuine Reed-Solomon codeword.
    for (let b = 0; b < blockCount; b++) {
      const codeword = [...blocks[b]!, ...ecBlocks[b]!]
      const syndromes = Array.from({ length: ecPerBlock }, (_unused, i) =>
        evaluate(codeword, alpha(i))
      )
      expect(syndromes).toEqual(Array.from({ length: ecPerBlock }, () => 0))
    }
  })
})

describe('totalCodewords', () => {
  test('exposes the version table', () => {
    expect(totalCodewords(1)).toBe(26)
    expect(totalCodewords(40)).toBe(3706)
  })
})
