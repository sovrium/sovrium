/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { storedAttributesOf, validateAttributeWrite } from './attributes-validation'
import type { AuthAttribute } from './attributes'

const declared: readonly AuthAttribute[] = [
  { name: 'region', type: 'single-select', options: ['north', 'south'] },
  { name: 'seniority', type: 'number' },
]

describe('validateAttributeWrite', () => {
  test('keeps declared values of the right type, merges, and clears on null', () => {
    expect(validateAttributeWrite(declared, { seniority: 3 }, { region: 'north' })).toEqual({
      ok: true,
      values: { seniority: 3, region: 'north' },
    })
    expect(validateAttributeWrite(declared, { region: 'north' }, { region: null })).toEqual({
      ok: true,
      values: {},
    })
  })

  test('refuses an option the attribute lacks, a wrong type and an undeclared name', () => {
    expect(validateAttributeWrite(declared, {}, { region: 'east' })).toMatchObject({
      ok: false,
      attribute: 'region',
    })
    expect(validateAttributeWrite(declared, {}, { seniority: 'three' })).toMatchObject({
      ok: false,
      attribute: 'seniority',
    })
    expect(validateAttributeWrite(declared, {}, { clearance: 'top' })).toMatchObject({
      ok: false,
      attribute: 'clearance',
    })
  })
})

describe('storedAttributesOf', () => {
  test('reads a jsonb object, JSON text, and nothing else', () => {
    expect(storedAttributesOf({ region: 'north', nested: { a: 1 } })).toEqual({ region: 'north' })
    expect(storedAttributesOf('{"seniority":3}')).toEqual({ seniority: 3 })
    expect(storedAttributesOf(null)).toEqual({})
    expect(storedAttributesOf('not json')).toEqual({})
  })
})
