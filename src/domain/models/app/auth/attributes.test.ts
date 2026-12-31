/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AuthAttributesSchema, type AuthAttributes } from './attributes'

const decode = Schema.decodeUnknownSync(AuthAttributesSchema)

describe('AuthAttributesSchema', () => {
  test('accepts text, number, boolean and single-select attributes', () => {
    const attributes: AuthAttributes = decode([
      { name: 'region', type: 'single-select', options: ['north', 'south'], label: 'Region' },
      { name: 'cost_centre', type: 'single-line-text' },
      { name: 'seniority', type: 'number' },
      { name: 'on_call', type: 'boolean' },
    ])
    expect(attributes.map((attribute) => attribute.name)).toEqual([
      'region',
      'cost_centre',
      'seniority',
      'on_call',
    ])
  })

  test('refuses a name that is not a lowercase identifier, naming it', () => {
    expect(() => decode([{ name: 'Cost-Centre', type: 'single-line-text' }])).toThrow(
      '"Cost-Centre" is not an attribute name'
    )
  })

  test('refuses a single-select without options', () => {
    expect(() => decode([{ name: 'region', type: 'single-select', options: [] }])).toThrow(
      'lists no option'
    )
  })

  test('refuses an attribute declared twice, naming it', () => {
    expect(() =>
      decode([
        { name: 'region', type: 'single-line-text' },
        { name: 'region', type: 'number' },
      ])
    ).toThrow('declares "region" twice')
  })

  test('refuses an unknown type', () => {
    expect(() => decode([{ name: 'region', type: 'date' }])).toThrow()
  })
})
