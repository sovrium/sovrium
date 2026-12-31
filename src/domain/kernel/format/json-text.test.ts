/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  parseJsonOr,
  parseJsonRecord,
  parseJsonText,
  parseJsonWithoutPrototypeKeys,
} from './json-text'

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)

describe('parseJsonText', () => {
  test('reads every JSON value', () => {
    expect(parseJsonText('{"a":[1,"x",true]}')).toEqual({ a: [1, 'x', true] })
    expect(parseJsonText('[1,2]')).toEqual([1, 2])
    expect(parseJsonText('"text"')).toBe('text')
    expect(parseJsonText('42')).toBe(42)
    expect(parseJsonText('false')).toBe(false)
  })

  test('reads null as null, never as "not JSON"', () => {
    expect(parseJsonText('null')).toBeNull()
  })

  test('reads text that is not JSON as undefined, never throwing', () => {
    expect(parseJsonText('{oops')).toBeUndefined()
    expect(parseJsonText('')).toBeUndefined()
    expect(parseJsonText('undefined')).toBeUndefined()
    expect(parseJsonText("{'a':1}")).toBeUndefined()
  })

  test('reads UTF-8 bytes as JSON.parse(new TextDecoder().decode(bytes)) does', () => {
    expect(parseJsonText(bytes('{"name":"Élodie"}'))).toEqual({ name: 'Élodie' })
    expect(parseJsonText(bytes('﻿{"bom":true}'))).toEqual({ bom: true })
    expect(parseJsonText(new Uint8Array([0xff, 0xfe]))).toBeUndefined()
  })

  test('keeps a __proto__ key as an own property, without touching the prototype', () => {
    const parsed = parseJsonText('{"__proto__":{"polluted":true}}') as Record<string, unknown>
    expect(Object.hasOwn(parsed, '__proto__')).toBe(true)
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined()
  })
})

describe('parseJsonOr', () => {
  test('returns the parsed value when the text is JSON', () => {
    expect(parseJsonOr('{"a":1}', 'fallback')).toEqual({ a: 1 })
  })

  test('returns the fallback when the text is not JSON', () => {
    expect(parseJsonOr('plain text', 'plain text')).toBe('plain text')
    expect(parseJsonOr(bytes('{'), [])).toEqual([])
  })

  test('returns null for the text null, not the fallback', () => {
    expect(parseJsonOr('null', 'fallback')).toBeNull()
  })
})

describe('parseJsonRecord', () => {
  test('returns a JSON object', () => {
    expect(parseJsonRecord('{"a":{"b":2}}')).toEqual({ a: { b: 2 } })
    expect(parseJsonRecord(bytes('{}'))).toEqual({})
  })

  test('returns undefined for any other JSON value', () => {
    expect(parseJsonRecord('[1]')).toBeUndefined()
    expect(parseJsonRecord('null')).toBeUndefined()
    expect(parseJsonRecord('"{}"')).toBeUndefined()
    expect(parseJsonRecord('3')).toBeUndefined()
  })

  test('returns undefined for text that is not JSON', () => {
    expect(parseJsonRecord('{a:1}')).toBeUndefined()
  })
})

describe('parseJsonWithoutPrototypeKeys', () => {
  test('reads JSON without a prototype key', () => {
    expect(parseJsonWithoutPrototypeKeys('{"a":[{"b":1}],"constructor":"Widget"}')).toEqual({
      a: [{ b: 1 }],
      constructor: 'Widget',
    })
    expect(parseJsonWithoutPrototypeKeys('null')).toBeNull()
  })

  test('refuses an own __proto__ key at any depth', () => {
    expect(parseJsonWithoutPrototypeKeys('{"__proto__":{"x":1}}')).toBeUndefined()
    expect(parseJsonWithoutPrototypeKeys('{"a":[{"b":{"__proto__":{}}}]}')).toBeUndefined()
  })

  test('refuses a __proto__ key spelled with a unicode escape', () => {
    expect(parseJsonWithoutPrototypeKeys('{"\\u005f_proto__":{"x":1}}')).toBeUndefined()
  })

  test('refuses a constructor object carrying a prototype', () => {
    expect(parseJsonWithoutPrototypeKeys('{"constructor":{"prototype":{"x":1}}}')).toBeUndefined()
  })

  test('keeps a constructor object without a prototype', () => {
    expect(parseJsonWithoutPrototypeKeys('{"constructor":{"name":"x"}}')).toEqual({
      constructor: { name: 'x' },
    })
  })

  test('reads text that is not JSON as undefined', () => {
    expect(parseJsonWithoutPrototypeKeys('{"__proto__":')).toBeUndefined()
    expect(parseJsonWithoutPrototypeKeys(bytes('nope'))).toBeUndefined()
  })
})
