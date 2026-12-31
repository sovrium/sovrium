/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SwitchTypeLiteral, switchFields } from './switch'

describe('switch', () => {
  test('SwitchTypeLiteral decodes "switch"', () => {
    const decode = Schema.decodeUnknownSync(SwitchTypeLiteral)
    expect(decode('switch')).toBe('switch')
  })

  test('SwitchTypeLiteral rejects invalid value', () => {
    const decode = Schema.decodeUnknownSync(SwitchTypeLiteral)
    expect(() => decode('invalid')).toThrow()
  })

  test('decodes checked and refuses an invalid checked', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(switchFields))
    expect(decode({ checked: false })).toEqual({ checked: false })
    expect(() => decode({ checked: 1 })).toThrow('at ["checked"]')
  })

  test('switchFields contains expected keys', () => {
    expect('checked' in switchFields).toBe(true)
    expect('props' in switchFields).toBe(true)
  })
})

describe('switchFields.publishes', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(switchFields))

  test('a switch contributes a condition while on', () => {
    expect(
      decode({ publishes: { bindTo: 'tickets', field: 'status', operator: 'eq', value: 'open' } })
        .publishes
    ).toEqual({ bindTo: 'tickets', field: 'status', operator: 'eq', value: 'open' })
  })

  test('also publishes as a request param', () => {
    expect(decode({ publishes: { bindTo: 'deals', param: 'stage' } }).publishes).toEqual({
      bindTo: 'deals',
      param: 'stage',
    })
  })
})
