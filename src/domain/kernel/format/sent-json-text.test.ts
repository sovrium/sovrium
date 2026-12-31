/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseSentJson, parseSentJsonOr } from './sent-json-text'

const sparse = (objects: number): string => `[${Array(objects).fill('{"999":0}').join(',')}]`

describe('JSON sent as text inside a value', () => {
  test('an ordinary text reads as its value, whatever its length', () => {
    expect(parseSentJson('["roofing","joinery"]')).toEqual(['roofing', 'joinery'])
    const long = JSON.stringify(Array.from({ length: 5000 }, (_, i) => ({ id: i })))
    expect(parseSentJson(long)).toHaveLength(5000)
    expect(parseSentJson(sparse(2099))).toHaveLength(2099)
  })

  test('a text that is no JSON reads as the fallback', () => {
    expect(parseSentJson('[roofing')).toBeUndefined()
    expect(parseSentJsonOr('[roofing', '[roofing')).toBe('[roofing')
  })

  test('a text past the bound reads as one that is no JSON', () => {
    expect(parseSentJson(sparse(2100))).toBeUndefined()
    expect(parseSentJsonOr(sparse(2100), 'as sent')).toBe('as sent')
  })
})
