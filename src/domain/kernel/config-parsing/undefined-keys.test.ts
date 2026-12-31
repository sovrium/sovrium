/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { omitUndefinedKeys } from './undefined-keys'

describe('omitUndefinedKeys', () => {
  test('drops an undefined-valued key at any depth, as JSON would', () => {
    const input = { a: 1, b: undefined, c: [{ d: undefined, e: 'x' }], f: { g: { h: undefined } } }
    expect(omitUndefinedKeys(input)).toEqual(JSON.parse(JSON.stringify(input)))
    expect(Object.keys((omitUndefinedKeys(input) as { f: { g: object } }).f.g)).toEqual([])
  })

  test('returns the same reference when nothing is undefined', () => {
    const input = { a: 1, b: [{ c: null }], d: { e: false } }
    expect(omitUndefinedKeys(input)).toBe(input)
  })

  test('keeps the untouched branches by reference', () => {
    const kept = { x: 1 }
    const result = omitUndefinedKeys({ kept, gone: undefined }) as { kept: object }
    expect(result.kept).toBe(kept)
  })

  test('leaves an undefined array element for the decoder to refuse', () => {
    expect(omitUndefinedKeys([1, undefined])).toEqual([1, undefined])
  })

  test('keeps a __proto__ key as an own property', () => {
    const input = JSON.parse('{"__proto__": {"polluted": true}, "x": 1}') as object
    const result = omitUndefinedKeys({ ...input, y: undefined }) as object
    expect(Object.prototype.hasOwnProperty.call(result, '__proto__')).toBe(true)
  })

  test('does not walk a non-plain object', () => {
    const date = new Date(0)
    expect(omitUndefinedKeys({ date, z: undefined })).toEqual({ date })
    expect(omitUndefinedKeys(date)).toBe(date)
  })

  test('returns primitives unchanged', () => {
    expect(omitUndefinedKeys('x')).toBe('x')
    expect(omitUndefinedKeys(undefined)).toBeUndefined()
    expect(omitUndefinedKeys(null)).toBeNull()
  })
})
