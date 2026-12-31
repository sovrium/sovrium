/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ToggleGroupTypeLiteral, toggleGroupFields } from './toggle-group'

describe('toggle-group', () => {
  test('ToggleGroupTypeLiteral decodes "toggle-group"', () => {
    const decode = Schema.decodeUnknownSync(ToggleGroupTypeLiteral)
    expect(decode('toggle-group')).toBe('toggle-group')
  })

  test('ToggleGroupTypeLiteral rejects invalid value', () => {
    const decode = Schema.decodeUnknownSync(ToggleGroupTypeLiteral)
    expect(() => decode('invalid')).toThrow()
  })

  test('decodes toggleType, orientation, size and refuses an invalid size', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(toggleGroupFields))
    expect(decode({ toggleType: 'multiple', orientation: 'vertical', size: 'sm' })).toEqual({
      toggleType: 'multiple',
      orientation: 'vertical',
      size: 'sm',
    })
    expect(() => decode({ size: 'xl' })).toThrow('at ["size"]')
  })

  test('toggleGroupFields contains expected keys', () => {
    expect('options' in toggleGroupFields).toBe(true)
    expect('orientation' in toggleGroupFields).toBe(true)
    expect('toggleType' in toggleGroupFields).toBe(true)
    expect('size' in toggleGroupFields).toBe(true)
    expect('props' in toggleGroupFields).toBe(true)
  })
})

describe('toggle-group variant and spacing', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(toggleGroupFields))

  test('decodes an outlined group joined at spacing 0', () => {
    expect(decode({ toggleVariant: 'outline', spacing: 0 })).toEqual({
      toggleVariant: 'outline',
      spacing: 0,
    })
  })

  test('refuses a negative or fractional spacing and an unknown variant', () => {
    expect(() => decode({ spacing: -1 })).toThrow()
    expect(() => decode({ spacing: 1.5 })).toThrow()
    expect(() => decode({ toggleVariant: 'ghost' })).toThrow()
  })
})

describe('toggleGroupFields.publishes', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(toggleGroupFields))

  test('a toggle group contributes its pressed values as an any-of condition', () => {
    expect(
      decode({ publishes: { bindTo: 'deals', field: 'stage', operator: 'in' } }).publishes
    ).toEqual({ bindTo: 'deals', field: 'stage', operator: 'in' })
  })

  test('also publishes as a request param', () => {
    expect(decode({ publishes: { bindTo: 'deals', param: 'stage' } }).publishes).toEqual({
      bindTo: 'deals',
      param: 'stage',
    })
  })
})
