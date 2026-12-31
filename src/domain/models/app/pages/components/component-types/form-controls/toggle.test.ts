/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ToggleTypeLiteral, toggleFields } from './toggle'

describe('toggle', () => {
  test('ToggleTypeLiteral decodes "toggle"', () => {
    const decode = Schema.decodeUnknownSync(ToggleTypeLiteral)
    expect(decode('toggle')).toBe('toggle')
  })

  test('ToggleTypeLiteral rejects invalid value', () => {
    const decode = Schema.decodeUnknownSync(ToggleTypeLiteral)
    expect(() => decode('invalid')).toThrow()
  })

  test('decodes pressed, toggleType, size and refuses an invalid toggleType', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(toggleFields))
    expect(decode({ pressed: true, toggleType: 'single', size: 'lg' })).toEqual({
      pressed: true,
      toggleType: 'single',
      size: 'lg',
    })
    expect(() => decode({ toggleType: 'many' })).toThrow('at ["toggleType"]')
  })

  test('toggleFields contains expected keys', () => {
    expect('pressed' in toggleFields).toBe(true)
    expect('toggleType' in toggleFields).toBe(true)
    expect('size' in toggleFields).toBe(true)
    expect('props' in toggleFields).toBe(true)
  })
})

describe('toggle variant', () => {
  test('decodes the outline variant and refuses an unknown one', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(toggleFields))
    expect(decode({ toggleVariant: 'outline' })).toEqual({ toggleVariant: 'outline' })
    expect(() => decode({ toggleVariant: 'ghost' })).toThrow()
  })
})

describe('toggleFields.publishes', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(toggleFields))

  test('a toggle contributes a condition while pressed', () => {
    expect(
      decode({ publishes: { bindTo: 'tickets', field: 'archived', operator: 'eq' } }).publishes
    ).toEqual({ bindTo: 'tickets', field: 'archived', operator: 'eq' })
  })

  test('also publishes as a request param', () => {
    expect(decode({ publishes: { bindTo: 'deals', param: 'stage' } }).publishes).toEqual({
      bindTo: 'deals',
      param: 'stage',
    })
  })
})
