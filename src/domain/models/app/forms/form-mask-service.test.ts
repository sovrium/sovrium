/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  fillsMask,
  findUnfilledMask,
  maskLength,
  maskPattern,
  maskSlots,
  maskTakesDigitsOnly,
} from './form-mask-service'

/** The pattern as a browser compiles a `pattern` attribute: anchored, with the `v` flag. */
const asBrowserPattern = (mask: string): RegExp => new RegExp(`^(?:${maskPattern(mask)})$`, 'v')

describe('maskSlots', () => {
  test('reads placeholders, literals and escaped characters', () => {
    expect(maskSlots('F\\#@*')).toEqual([
      { literal: 'F' },
      { literal: '#' },
      { fill: 'letter' },
      { fill: 'either' },
    ])
  })
})

describe('fillsMask', () => {
  test('accepts an answer written as the mask shows it', () => {
    expect(fillsMask('06 39 98 56 78', '## ## ## ## ##')).toBe(true)
    expect(fillsMask('FR12 345678901', 'FR## #########')).toBe(true)
    expect(fillsMask('(555) 010-1234', '(###) ###-####')).toBe(true)
  })

  test('refuses an answer too short, too long, unspaced or with a letter for a digit', () => {
    for (const answer of ['06 39 98', '06 39 98 56 78 90', '0639985678', '06 39 98 56 7a', '']) {
      expect(fillsMask(answer, '## ## ## ## ##')).toBe(false)
    }
    expect(fillsMask('FRAB CDEFGHIJK', 'FR## #########')).toBe(false)
  })

  test('refuses a long answer on its length, without reading it slot by slot', () => {
    expect(fillsMask('0'.repeat(100_000), '## ## ## ## ##')).toBe(false)
  })
})

describe('maskPattern', () => {
  test('compiles under the v flag and holds the same answers as the server', () => {
    for (const mask of [
      '## ## ## ## ##',
      'FR## #########',
      '(###) ###-####',
      'a.b*c\\#[]{}|/^$+?',
    ]) {
      const pattern = asBrowserPattern(mask)
      expect(pattern.test('06 39 98 56 78')).toBe(fillsMask('06 39 98 56 78', mask))
    }
    expect(asBrowserPattern('(###) ###-####').test('(555) 010-1234')).toBe(true)
    expect(asBrowserPattern('## ## ## ## ##').test('0639985678')).toBe(false)
    expect(asBrowserPattern('a.b').test('axb')).toBe(false)
  })
})

describe('maskTakesDigitsOnly and maskLength', () => {
  test('a mask of digits and literals takes digits only', () => {
    expect(maskTakesDigitsOnly('## ## ## ## ##')).toBe(true)
    expect(maskTakesDigitsOnly('FR## @')).toBe(false)
    expect(maskLength('FR\\## #')).toBe(6)
  })
})

describe('findUnfilledMask', () => {
  const fields = [
    { kind: 'table-field', column: 'phone', mask: '## ## ## ## ##' },
    { kind: 'standalone', name: 'notes' },
  ]

  test('names the first masked answer that does not fill its mask', () => {
    expect(findUnfilledMask(fields, { phone: '0639985678' })).toEqual({
      name: 'phone',
      mask: '## ## ## ## ##',
    })
    expect(findUnfilledMask(fields, { phone: 639_985_678 })?.name).toBe('phone')
  })

  test('leaves an empty or absent answer, and one that fills the mask', () => {
    expect(findUnfilledMask(fields, { phone: '' })).toBeUndefined()
    expect(findUnfilledMask(fields, {})).toBeUndefined()
    expect(findUnfilledMask(fields, { phone: '06 39 98 56 78' })).toBeUndefined()
  })
})
