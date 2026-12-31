/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { LoopRepeatActionSchema } from './repeat'

const printLabels = (times: unknown) => ({
  name: 'printLabels',
  type: 'loop',
  operator: 'repeat',
  props: {
    times,
    actions: [
      {
        name: 'printLabel',
        type: 'record',
        operator: 'create',
        props: { table: 'labels', data: { copy: '{{loop.item}}' } },
      },
    ],
  },
})

describe('LoopRepeatActionSchema', () => {
  const decode = Schema.decodeUnknownSync(LoopRepeatActionSchema)

  test('should accept a written count and a template rendering one', () => {
    // GIVEN: three labels written out, and as many labels as the order asks for
    // WHEN: each is decoded
    // THEN: the count is kept as written, number or template
    expect(decode(printLabels(3)).props).toMatchObject({ times: 3 })
    expect(decode(printLabels('{{trigger.data.body.copies}}')).props).toMatchObject({
      times: '{{trigger.data.body.copies}}',
    })
  })

  test('should accept zero repetitions, which runs nothing', () => {
    // GIVEN / WHEN / THEN: an order with no labels to print is a valid count
    expect(decode(printLabels(0)).props).toMatchObject({ times: 0 })
  })

  test('should refuse a written count that is negative, fractional or above 10000', () => {
    // GIVEN: counts no repetition can honour
    // WHEN / THEN: each is refused when the config is read
    for (const times of [-1, 2.5, 10_001]) {
      expect(() => decode(printLabels(times))).toThrow()
    }
  })

  test('should refuse a repeat with no action to run', () => {
    // GIVEN: an empty body
    const empty = { ...printLabels(3), props: { times: 3, actions: [] } }
    // WHEN / THEN: it is refused
    expect(() => decode(empty)).toThrow()
  })

  test('should accept maxTimes beside a templated count, from 1 to 10000', () => {
    // GIVEN: a count read from the order, raised to at most 500 labels
    const raised = printLabels('{{trigger.data.body.copies}}')
    // WHEN: it is decoded with a bound inside the range
    // THEN: the bound is kept
    expect(decode({ ...raised, props: { ...raised.props, maxTimes: 500 } }).props).toMatchObject({
      maxTimes: 500,
    })
  })

  test('should refuse maxTimes outside 1 to 10000, or not a whole number', () => {
    // GIVEN: a templated count with bounds no repetition can honour
    const templated = printLabels('{{trigger.data.body.copies}}')
    // WHEN / THEN: each is refused when the config is read
    for (const maxTimes of [0, 2.5, 10_001]) {
      expect(() => decode({ ...templated, props: { ...templated.props, maxTimes } })).toThrow()
    }
  })

  test('should refuse maxTimes beside a written count, which is its own bound', () => {
    // GIVEN: three labels written out, with a bound that could never apply
    const written = printLabels(3)
    // WHEN / THEN: it is refused, saying a written count needs no maxTimes
    expect(() => decode({ ...written, props: { ...written.props, maxTimes: 10 } })).toThrow(
      /maxTimes/
    )
  })
})
