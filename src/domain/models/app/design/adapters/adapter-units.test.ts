/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  alphaHexByte,
  hexByteFraction,
  printNumber,
  pxToRem,
  REM_BASE_PX,
  remToPx,
  roundTo,
} from './adapter-units'

describe('adapter units', () => {
  test('converts rem at a 16px root', () => {
    expect(REM_BASE_PX).toBe(16)
    expect(remToPx(1)).toBe(16)
    expect(remToPx(0.625)).toBe(10)
    expect(pxToRem(24)).toBe(1.5)
  })

  test('rounds away binary noise at four decimals', () => {
    expect(roundTo(0.1 * 3)).toBe(0.3)
    expect(printNumber(0.1 * 3)).toBe('0.3')
    expect(printNumber(1.5)).toBe('1.5')
    expect(printNumber(-0.000_01)).toBe('0')
  })

  test('rem → px → rem is lossless for every four-decimal rem', () => {
    const rems = Array.from({ length: 4001 }, (_, index) => roundTo(index * 0.0013 - 1.2))
    const drifted = rems.filter((rem) => pxToRem(remToPx(rem)) !== rem)
    expect(drifted).toEqual([])
  })

  test('px → rem → px is lossless for every whole px', () => {
    const pxs = Array.from({ length: 401 }, (_, index) => index)
    expect(pxs.filter((px) => remToPx(pxToRem(px)) !== px)).toEqual([])
  })

  test('a half px needs more than the four decimals of rem the units keep', () => {
    // 0.5px is 0.03125rem, five decimals; it comes back 0.0008px off.
    expect(remToPx(pxToRem(0.5))).toBe(0.5008)
  })

  test('byte → alpha → byte is lossless for all 256 bytes', () => {
    const bytes = Array.from({ length: 256 }, (_, index) => index.toString(16).padStart(2, '0'))
    expect(bytes.filter((byte) => alphaHexByte(hexByteFraction(byte)) !== byte)).toEqual([])
  })

  test('alpha → byte → alpha is lossless for every two-decimal opacity', () => {
    const alphas = Array.from({ length: 101 }, (_, index) => index / 100)
    const drifted = alphas.filter(
      (alpha) => roundTo(hexByteFraction(alphaHexByte(alpha)), 2) !== alpha
    )
    expect(drifted).toEqual([])
  })

  test('clamps an out-of-range opacity to a valid byte', () => {
    expect(alphaHexByte(-1)).toBe('00')
    expect(alphaHexByte(2)).toBe('ff')
    expect(alphaHexByte(0.5)).toBe('80')
  })
})
