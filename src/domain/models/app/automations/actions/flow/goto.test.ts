/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FlowGotoActionSchema } from './goto'

const pollAgain = (props: Record<string, unknown>) => ({
  name: 'pollAgain',
  type: 'flow',
  operator: 'goto',
  props: {
    step: 'checkExport',
    condition: {
      conditions: [{ field: '{{checkExport.status}}', operator: 'notEquals', value: 'ready' }],
    },
    ...props,
  },
})

describe('FlowGotoActionSchema', () => {
  const decode = Schema.decodeUnknownSync(FlowGotoActionSchema)

  test('should accept a jump back to a named step while a condition holds', () => {
    // GIVEN: a poll that checks an export again until it is ready
    // WHEN: it is decoded
    const decoded = decode(pollAgain({ maxJumps: 20 }))

    // THEN: the target, the condition and the bound are kept for the engine
    expect(decoded.props.step).toBe('checkExport')
    expect(decoded.props.condition.conditions).toHaveLength(1)
    expect(decoded.props.maxJumps).toBe(20)
  })

  test('should leave maxJumps absent so the engine applies its default of ten', () => {
    // GIVEN / WHEN: a jump without a bound
    // THEN: nothing is defaulted in at decode time
    expect(decode(pollAgain({})).props.maxJumps).toBeUndefined()
  })

  test('should refuse a jump with no condition, which could only loop until it fails', () => {
    // GIVEN: a goto whose condition is missing
    const { condition: _dropped, ...withoutCondition } = pollAgain({}).props
    // WHEN / THEN: it is refused
    expect(() => decode({ ...pollAgain({}), props: withoutCondition })).toThrow()
  })

  test('should refuse an empty target and a bound outside 1 to 1000', () => {
    // GIVEN: a nameless target and bounds that are no jump count
    // WHEN / THEN: each is refused
    expect(() => decode(pollAgain({ step: '' }))).toThrow()
    for (const maxJumps of [0, 1001, 2.5]) {
      expect(() => decode(pollAgain({ maxJumps }))).toThrow()
    }
  })
})
