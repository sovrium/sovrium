/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { jsonStringBytes, jsonValueBytes, utf8Bytes } from './json-size-service'

const encoded = (text: string): number => new TextEncoder().encode(text).length

describe('jsonStringBytes', () => {
  test.each([
    ['', '""'],
    ['plain', 'ASCII'],
    ['quote " and backslash \\', 'escaped pairs'],
    ['tab\tline\nreturn\rbell\u0007', 'controls'],
    ['é ü 中 €', 'two and three bytes'],
    ['emoji 😀 pair', 'a surrogate pair'],
    ['lone \ud800 surrogate', 'a lone surrogate'],
  ])('counts %p as JSON.stringify writes it (%s)', (text) => {
    expect(jsonStringBytes(text)).toBe(encoded(JSON.stringify(text)))
  })
})

describe('jsonValueBytes', () => {
  test('counts any value as its JSON text, undefined as nothing', () => {
    const value = { sku: 'BOLT-6', qty: 40, tags: ['é', null, true], nested: { a: '"x"' } }
    expect(jsonValueBytes(value)).toBe(encoded(JSON.stringify(value)))
    expect(jsonValueBytes('ü')).toBe(encoded('"ü"'))
    expect(jsonValueBytes(undefined)).toBe(0)
  })
})

describe('utf8Bytes', () => {
  test('counts the UTF-8 length of text, a pair as four bytes', () => {
    expect(utf8Bytes('a é 中 😀')).toBe(encoded('a é 中 😀'))
  })
})
