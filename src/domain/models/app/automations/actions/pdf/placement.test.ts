/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  PAGE_ANCHORS,
  PagePointSchema,
  hexColorSchema,
  markAngleSchema,
  opacitySchema,
  pageAnchorSchema,
} from './placement'

describe('placement vocabulary', () => {
  test('accepts the nine anchors and nothing else', () => {
    const decode = Schema.decodeUnknownSync(pageAnchorSchema('center'))
    for (const anchor of PAGE_ANCHORS) expect(decode(anchor)).toBe(anchor)
    expect(() => decode('middle')).toThrow()
  })

  test('opacity runs from 0 to 1', () => {
    const decode = Schema.decodeUnknownSync(opacitySchema())
    expect(decode(0)).toBe(0)
    expect(decode(0.3)).toBe(0.3)
    expect(() => decode(1.5)).toThrow()
    expect(() => decode(-0.1)).toThrow()
  })

  test('an angle stays within one full turn either way', () => {
    const decode = Schema.decodeUnknownSync(markAngleSchema())
    expect(decode(-45)).toBe(-45)
    expect(() => decode(400)).toThrow()
  })

  test('a colour is six hexadecimal digits', () => {
    const decode = Schema.decodeUnknownSync(hexColorSchema())
    expect(decode('#c0ffee')).toBe('#c0ffee')
    expect(() => decode('grey')).toThrow(/six hexadecimal digits/)
    expect(() => decode('#fff')).toThrow(/six hexadecimal digits/)
  })

  test('an exact position is never negative', () => {
    const decode = Schema.decodeUnknownSync(PagePointSchema)
    expect(decode({ x: 400, y: 60 })).toEqual({ x: 400, y: 60 })
    expect(() => decode({ x: -1, y: 60 })).toThrow()
  })
})
