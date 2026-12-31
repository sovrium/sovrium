/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { arrayOf, isPlainObject, isRecord } from './plain-object'

describe('isRecord', () => {
  test('admits a plain object, even an empty one', () => {
    expect(isRecord({ a: 1 })).toBe(true)
    expect(isRecord({})).toBe(true)
  })

  test('refuses null, an array and every primitive', () => {
    expect(isRecord(null)).toBe(false)
    expect(isRecord([])).toBe(false)
    expect(isRecord('x')).toBe(false)
    expect(isRecord(1)).toBe(false)
    expect(isRecord(undefined)).toBe(false)
  })
})

describe('isPlainObject', () => {
  test('admits an object literal and a null-prototype object', () => {
    expect(isPlainObject({ a: 1 })).toBe(true)
    expect(isPlainObject({})).toBe(true)
    expect(isPlainObject(Object.create(null))).toBe(true)
  })

  test('refuses what isRecord admits but carries meaning without own keys', () => {
    class Box {}
    expect(isRecord(new Date(0))).toBe(true)
    expect(isPlainObject(new Date(0))).toBe(false)
    expect(isPlainObject(new Map())).toBe(false)
    expect(isPlainObject(new Uint8Array(1))).toBe(false)
    expect(isPlainObject(new Box())).toBe(false)
  })

  test('refuses null, an array and every primitive', () => {
    expect(isPlainObject(null)).toBe(false)
    expect(isPlainObject([])).toBe(false)
    expect(isPlainObject('x')).toBe(false)
    expect(isPlainObject(undefined)).toBe(false)
  })
})

describe('arrayOf', () => {
  test('reads an array as itself', () => {
    const list = [1, 'a']
    expect(arrayOf(list)).toBe(list)
  })

  test('reads anything else as an empty list', () => {
    expect(arrayOf(undefined)).toEqual([])
    expect(arrayOf({ length: 1 })).toEqual([])
    expect(arrayOf('ab')).toEqual([])
  })
})
