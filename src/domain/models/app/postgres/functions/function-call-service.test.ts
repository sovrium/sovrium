/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  argumentTextOf,
  concurrentCallBoundOf,
  functionCallRefusalOf,
  isDataException,
} from './function-call-service'

describe('functionCallRefusalOf', () => {
  test('a missing relation, column or privilege is outside the reach', () => {
    expect(functionCallRefusalOf('42P01')).toBe('out-of-reach')
    expect(functionCallRefusalOf('42703')).toBe('out-of-reach')
    expect(functionCallRefusalOf('42501')).toBe('out-of-reach')
  })

  test('a privilege refused on a view is a write; on a schema or a table, outside the reach', () => {
    expect(functionCallRefusalOf('42501', 'permission denied for view orders')).toBe('write')
    expect(functionCallRefusalOf('42501', 'permission denied for schema auth')).toBe('out-of-reach')
    expect(functionCallRefusalOf('42501', 'permission denied for table orders')).toBe(
      'out-of-reach'
    )
  })

  test('a write, a raise, a timeout and anything else', () => {
    expect(functionCallRefusalOf('25006')).toBe('write')
    expect(functionCallRefusalOf('0A000')).toBe('write')
    expect(functionCallRefusalOf('P0001')).toBe('raised')
    expect(functionCallRefusalOf('57014')).toBe('timeout')
    expect(functionCallRefusalOf('XX000')).toBe('failed')
    // A data exception the call itself raises (a division by zero in a body)
    // is a failure; only an argument's own cast names the argument
    expect(functionCallRefusalOf('22012')).toBe('failed')
    expect(functionCallRefusalOf('22P02')).toBe('failed')
    expect(functionCallRefusalOf(undefined)).toBe('failed')
  })

  test('a data exception is class 22', () => {
    expect(isDataException('22P02')).toBe(true)
    expect(isDataException('42P01')).toBe(false)
  })
})

describe('argumentTextOf', () => {
  test('null, and a missing value, are SQL NULL whatever the type', () => {
    expect(argumentTextOf(null, 'integer')).toBeNull()
    expect(argumentTextOf(undefined, 'jsonb')).toBeNull()
    expect(argumentTextOf(null, 'text[]')).toBeNull()
  })

  test('a text, a number and a boolean are their own text', () => {
    expect(argumentTextOf("O'Brien; DROP TABLE orders; --", 'text')).toBe(
      "O'Brien; DROP TABLE orders; --"
    )
    expect(argumentTextOf(12.5, 'numeric')).toBe('12.5')
    expect(argumentTextOf(true, 'boolean')).toBe('true')
  })

  test('a JSON value for json or jsonb is its JSON text, a string included', () => {
    expect(argumentTextOf({ channel: 'web', items: [1, 2] }, 'jsonb')).toBe(
      '{"channel":"web","items":[1,2]}'
    )
    expect(argumentTextOf([1, 'two'], 'json')).toBe('[1,"two"]')
    expect(argumentTextOf('north', 'jsonb')).toBe('"north"')
    expect(argumentTextOf(3, 'JSONB')).toBe('3')
  })

  test('a JSON array for an array type is its array literal, every element quoted', () => {
    expect(argumentTextOf(['wholesale', 'north'], 'text[]')).toBe('{"wholesale","north"}')
    expect(argumentTextOf([], 'text[]')).toBe('{}')
    expect(argumentTextOf([1, null, 3], 'integer[]')).toBe('{"1",NULL,"3"}')
    expect(argumentTextOf([[1, 2], [3]], 'integer[][]')).toBe('{{"1","2"},{"3"}}')
    expect(argumentTextOf([{ a: 1 }], 'jsonb[]')).toBe('{"{\\"a\\":1}"}')
  })

  test('quotes, backslashes, commas and braces in an element stay inside it', () => {
    expect(argumentTextOf(['a,b', '{c}', 'say "hi"', 'back\\slash', 'NULL'], 'text[]')).toBe(
      '{"a,b","{c}","say \\"hi\\"","back\\\\slash","NULL"}'
    )
  })

  test('a value of the wrong shape is passed as its text, for the type to refuse', () => {
    expect(argumentTextOf({ a: 1 }, 'text[]')).toBe('{"a":1}')
    expect(argumentTextOf(['x'], 'integer')).toBe('["x"]')
    expect(argumentTextOf('twelve', 'integer')).toBe('twelve')
  })
})

describe('concurrentCallBoundOf', () => {
  test('half the request pool, rounded down, at least one', () => {
    expect([1, 3, 9].map(concurrentCallBoundOf)).toEqual([1, 1, 4])
    expect(concurrentCallBoundOf(2)).toBe(1)
    expect(concurrentCallBoundOf(10)).toBe(5)
    expect(concurrentCallBoundOf(0)).toBe(1)
  })
})
