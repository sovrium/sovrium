/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SliderTypeLiteral, sliderFields } from './slider'

describe('slider', () => {
  test('SliderTypeLiteral decodes "slider"', () => {
    const decode = Schema.decodeUnknownSync(SliderTypeLiteral)
    expect(decode('slider')).toBe('slider')
  })

  test('SliderTypeLiteral rejects invalid value', () => {
    const decode = Schema.decodeUnknownSync(SliderTypeLiteral)
    expect(() => decode('invalid')).toThrow()
  })

  test('decodes min, max, step, showValue and refuses an invalid step', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(sliderFields))
    expect(decode({ min: 0, max: 10, step: 1, showValue: true })).toEqual({
      min: 0,
      max: 10,
      step: 1,
      showValue: true,
    })
    expect(() => decode({ step: '1' })).toThrow('at ["step"]')
  })

  test('sliderFields contains expected keys', () => {
    expect('min' in sliderFields).toBe(true)
    expect('max' in sliderFields).toBe(true)
    expect('step' in sliderFields).toBe(true)
    expect('showValue' in sliderFields).toBe(true)
    expect('defaultValue' in sliderFields).toBe(true)
    expect('props' in sliderFields).toBe(true)
  })
})

describe('sliderFields.publishes', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(sliderFields))

  test('a slider contributes an upper bound', () => {
    expect(
      decode({ publishes: { bindTo: 'deals', field: 'amount', operator: 'lte', url: true } })
        .publishes
    ).toEqual({ bindTo: 'deals', field: 'amount', operator: 'lte', url: true })
  })

  test('also publishes as a request param', () => {
    expect(decode({ publishes: { bindTo: 'deals', param: 'stage' } }).publishes).toEqual({
      bindTo: 'deals',
      param: 'stage',
    })
  })

  test('decodes a pair default and both publisher forms, and refuses a pair of three', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(sliderFields))
    expect(decode({ defaultValue: [20, 80] })).toEqual({ defaultValue: [20, 80] })
    expect(decode({ defaultValue: 30 })).toEqual({ defaultValue: 30 })
    expect(
      decode({ defaultValue: [20, 80], publishes: { bindTo: 'deals', field: 'amount' } })
    ).toEqual({ defaultValue: [20, 80], publishes: { bindTo: 'deals', field: 'amount' } })
    expect(decode({ publishes: { bindTo: 'deals', field: 'amount', operator: 'lte' } })).toEqual({
      publishes: { bindTo: 'deals', field: 'amount', operator: 'lte' },
    })
    expect(() => decode({ defaultValue: [20, 50, 80] })).toThrow('at ["defaultValue"]')
  })
})
