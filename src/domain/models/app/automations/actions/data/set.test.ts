/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DataSetActionSchema } from './set'

const decode = Schema.decodeUnknownSync(DataSetActionSchema)
const step = (props: unknown) => ({ name: 'setLead', type: 'data', operator: 'set', props })

describe('DataSetActionSchema', () => {
  test('should accept value prop', () => {
    const input = {
      name: 'setGreeting',
      type: 'data',
      operator: 'set',
      props: { value: 'Hello, {{trigger.data.name}}!' },
    }
    const result = Schema.decodeUnknownSync(DataSetActionSchema)(input)
    expect(result.props.value).toBe('Hello, {{trigger.data.name}}!')
  })

  test('should reject missing value', () => {
    const input = { name: 'bad', type: 'data', operator: 'set', props: {} }
    expect(() => Schema.decodeUnknownSync(DataSetActionSchema)(input)).toThrow(
      /exactly one of `value` and `fields`/
    )
  })

  describe('fields', () => {
    test('accepts named template strings and typed literals, keeping them as written', () => {
      const fields = {
        tier: '{{trigger.data.plan}}',
        score: 42,
        vip: true,
        notes: null,
        tags: ['{{trigger.data.source}}', 'imported'],
        address: { city: '{{trigger.data.city}}', zip: '75011' },
        _private: 'kept',
      }
      const result = decode(step({ fields }))
      expect(result.props.fields).toEqual(fields)
      expect(result.props.value).toBeUndefined()
    })

    test('refuses value and fields together, naming the rule', () => {
      expect(() => decode(step({ value: 'x', fields: { tier: 'gold' } }))).toThrow(
        /exactly one of `value` and `fields`/
      )
    })

    test('refuses an empty fields map', () => {
      expect(() => decode(step({ fields: {} }))).toThrow(/needs at least one field/)
    })

    test.each([
      ['a name with a space', 'first name'],
      ['a name starting with a digit', '2fa'],
      ['a dotted name', 'address.city'],
      ['a hyphenated name', 'crm-id'],
      ['the reserved name result', 'result'],
      ['a name longer than 64 characters', 'a'.repeat(65)],
    ])('refuses %s, naming it rather than dropping it', (_label, name) => {
      expect(() => decode(step({ fields: { tier: 'gold', [name]: 'x' } }))).toThrow(`\`${name}\``)
    })

    test('accepts a 64-character name and names differing only in case', () => {
      const long = 'a'.repeat(64)
      const result = decode(step({ fields: { [long]: 1, Total: 2, total: 3 } }))
      expect(Object.keys(result.props.fields ?? {})).toEqual([long, 'Total', 'total'])
    })
  })
})
