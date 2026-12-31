/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateRangeSliders } from './slider-validation'

const page = (slider: Record<string, unknown>) => ({
  pages: [{ name: 'shop', path: '/shop', components: [{ type: 'slider', ...slider }] }],
})

describe('validateRangeSliders', () => {
  test('accepts a pair in order, with the range publisher', () => {
    const config = page({
      props: { label: 'Price' },
      defaultValue: [20, 80],
      publishes: { bindTo: 'products', field: 'price' },
    })
    expect(validateRangeSliders(config)).toEqual([])
  })

  test('accepts a one-thumb slider with a one-value publisher', () => {
    const config = page({
      defaultValue: 30,
      publishes: { bindTo: 'deals', field: 'amount', operator: 'lte' },
    })
    expect(validateRangeSliders(config)).toEqual([])
  })

  test('refuses a pair written backwards, naming defaultValue and the fix', () => {
    const messages = validateRangeSliders(
      page({ props: { label: 'Price' }, defaultValue: [80, 20] })
    )
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain('slider "Price"')
    expect(messages[0]).toContain('`defaultValue`')
    expect(messages[0]).toContain('[20, 80]')
  })

  test('refuses a pair with an operator or a param, naming publishes', () => {
    const withOperator = validateRangeSliders(
      page({ defaultValue: [20, 80], publishes: { bindTo: 'p', field: 'price', operator: 'lte' } })
    )
    expect(withOperator).toHaveLength(1)
    expect(withOperator[0]).toContain('`publishes`')
    expect(withOperator[0]).toContain('drop `operator`')
    const withParam = validateRangeSliders(
      page({ defaultValue: [20, 80], publishes: { bindTo: 'p', param: 'max' } })
    )
    expect(withParam).toHaveLength(1)
    expect(withParam[0]).toContain('params: { from, to }')
  })

  test('reads nothing outside pages and ignores a pair passed through props', () => {
    expect(validateRangeSliders(undefined)).toEqual([])
    expect(validateRangeSliders(page({ props: { defaultValue: [80, 20] } }))).toEqual([])
  })

  test('refuses a one-thumb slider given the range publisher, naming publishes and the fix', () => {
    const messages = validateRangeSliders(
      page({
        props: { label: 'Budget' },
        defaultValue: 40,
        publishes: { bindTo: 'p', field: 'price' },
      })
    )
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain('`publishes`')
    expect(messages[0]).toContain('add `operator`')
    const withParams = validateRangeSliders(
      page({ publishes: { bindTo: 'p', params: { from: 'min', to: 'max' } } })
    )
    expect(withParams).toHaveLength(1)
  })
})
