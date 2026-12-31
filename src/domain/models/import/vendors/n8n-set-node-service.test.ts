/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { n8nSetInputs, typedLiteral } from './n8n-set-node-service'

describe('typedLiteral', () => {
  test('writes a number, a boolean, a list or an object as that literal', () => {
    expect(typedLiteral('42', 'number')).toBe(42)
    expect(typedLiteral('true', 'boolean')).toBe(true)
    expect(typedLiteral('["a"]', 'array')).toEqual(['a'])
    expect(typedLiteral('{"a":1}', 'object')).toEqual({ a: 1 })
  })

  test('leaves an expression, an unreadable value and a string as given', () => {
    expect(typedLiteral('={{ $json.n }}', 'number')).toBe('={{ $json.n }}')
    expect(typedLiteral('abc', 'number')).toBe('abc')
    expect(typedLiteral('{"a":1}', 'array')).toBe('{"a":1}')
    expect(typedLiteral('not json', 'object')).toBe('not json')
    expect(typedLiteral('', 'number')).toBe('')
    expect(typedLiteral('7', 'string')).toBe('7')
    expect(typedLiteral(7, 'number')).toBe(7)
  })
})

describe('n8nSetInputs', () => {
  test('reads 3.3+ assignments, not keeping the other input fields by default', () => {
    expect(
      n8nSetInputs({
        typeVersion: 3.4,
        parameters: {
          assignments: { assignments: [{ name: 'score', value: '42', type: 'number' }] },
        },
      })
    ).toEqual({
      fields: [{ name: 'score', value: 42 }],
      dotNotation: true,
      includeOtherFields: false,
    })
  })

  test('reads the older typed values groups, which keep the other fields unless told not to', () => {
    expect(
      n8nSetInputs({
        typeVersion: 2,
        parameters: { values: { boolean: [{ name: 'vip', value: 'false' }] } },
      })
    ).toEqual({
      fields: [{ name: 'vip', value: false }],
      dotNotation: true,
      includeOtherFields: true,
    })
    expect(
      n8nSetInputs({
        typeVersion: 1,
        parameters: { keepOnlySet: true, values: { string: [{ name: 'a', value: 'b' }] } },
      })?.['includeOtherFields']
    ).toBe(false)
  })

  test('3.0 to 3.2 include every input field unless include is none; dot notation can be off', () => {
    const fields = { assignments: { assignments: [{ name: 'a', value: 'b' }] } }
    expect(n8nSetInputs({ typeVersion: 3.2, parameters: fields })?.['includeOtherFields']).toBe(
      true
    )
    expect(
      n8nSetInputs({
        typeVersion: 3.2,
        parameters: { ...fields, include: 'none', options: { dotNotation: false } },
      })
    ).toMatchObject({ includeOtherFields: false, dotNotation: false })
  })

  test('a node in raw JSON mode, or naming no field, is undefined', () => {
    expect(n8nSetInputs({ typeVersion: 3.4, parameters: { mode: 'raw' } })).toBeUndefined()
    expect(n8nSetInputs({ typeVersion: 3.4, parameters: {} })).toBeUndefined()
  })
})
