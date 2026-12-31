/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  BLANK,
  bool,
  compareText,
  textPointsOf,
  textUnitsOf,
  flattened,
  list,
  num,
  toBoolean,
  toNumber,
  toText,
  txt,
} from './formula-value'

describe('coercions', () => {
  test('arithmetic reads a boolean as 1 or 0 and a text that is a number', () => {
    expect(toNumber(bool(true))).toBe(1)
    expect(toNumber(txt(' 4.5 '))).toBe(4.5)
    expect(toNumber(txt('about ten'))).toBeUndefined()
    expect(toNumber(txt(''))).toBeUndefined()
    expect(toNumber(BLANK)).toBeUndefined()
  })

  test('concatenation writes a blank as empty text and a number in its shortest form', () => {
    expect(toText(BLANK)).toBe('')
    expect(toText(num(0.1 + 0.2))).toBe('0.30000000000000004')
    expect(toText(num(-0))).toBe('0')
    expect(toText(num(1e21))).toBe('1e+21')
    expect(toText(bool(false))).toBe('false')
    expect(toText({ kind: 'date', value: '2026-03-02' })).toBe('2026-03-02')
    expect(toText(list([txt('a'), txt('b')]))).toBe('a,b')
  })

  test('a condition reads a number other than 0 as true and a blank as false', () => {
    expect(toBoolean(num(2))).toBe(true)
    expect(toBoolean(BLANK)).toBe(false)
    expect(toBoolean(txt('x'))).toBeUndefined()
  })
})

describe('limits and helpers', () => {
  test('a text over 32 KB and a non-finite number are errors', () => {
    expect(txt('x'.repeat(32 * 1024 + 1)).kind).toBe('error')
    expect(num(Number.POSITIVE_INFINITY).kind).toBe('error')
  })

  test('aggregates spread nested lists', () => {
    expect(flattened([num(1), list([num(2), list([num(3)])])])).toEqual([num(1), num(2), num(3)])
  })

  test('text compares in code-point order, an astral character above the BMP', () => {
    expect(compareText('a', 'B')).toBe(1)
    expect(compareText('\u{FFFF}', '\u{1F600}')).toBe(-1)
    expect(compareText('ab', 'abc')).toBe(-1)
    expect(compareText('x', 'x')).toBe(0)
  })

  test('txt of a text of 1,000,000 characters is the size error, judged without reading it', () => {
    // A stand-in whose characters cannot be read: only its length is.
    const unreadable = {
      length: 1_000_000,
      charCodeAt: () => {
        throw new Error('a character was read')
      },
    } as unknown as string
    expect(txt(unreadable)).toEqual({ kind: 'error', cause: 'a result over its size limit' })
    expect(txt('a'.repeat(1_000_000))).toEqual({
      kind: 'error',
      cause: 'a result over its size limit',
    })
  })

  test('measures the text a value writes without writing it', () => {
    expect(textUnitsOf(list([txt('ab'), num(12), bool(true)]))).toBe(10)
    expect(textPointsOf(txt('\u{1F600}'))).toBe(1)
    expect(textUnitsOf(BLANK)).toBe(0)
  })
})
