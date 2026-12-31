/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { StepperTypeLiteral, stepperFields } from './stepper'

const decode = Schema.decodeUnknownSync(Schema.Struct(stepperFields))

const steps = [
  { id: 'details', label: 'Project details' },
  { id: 'team', label: 'Team', description: 'Who works on it', optional: true },
  { id: 'review', label: 'Review' },
]

describe('stepper', () => {
  test('StepperTypeLiteral decodes "stepper"', () => {
    expect(Schema.decodeSync(StepperTypeLiteral)('stepper')).toBe('stepper')
  })

  test('decodes three steps, a vertical rail, a finish label and a finish action', () => {
    const decoded = decode({
      steps,
      orientation: 'vertical',
      linear: true,
      finishLabel: 'Create project',
      onFinish: { type: 'navigate', path: '/projects' },
    })
    expect(decoded.steps.map((step) => step.id)).toEqual(['details', 'team', 'review'])
    expect(decoded.steps[1]?.optional).toBe(true)
    expect(decoded.orientation).toBe('vertical')
  })

  test('refuses a stepper with a single step', () => {
    expect(() => decode({ steps: [steps[0]] })).toThrow('at ["steps"]')
  })

  test('refuses a step id that cannot sit in the address', () => {
    expect(() =>
      decode({
        steps: [
          { id: 'Step One', label: 'One' },
          { id: 'two', label: 'Two' },
        ],
      })
    ).toThrow('at ["steps"][0]["id"]')
  })

  test('refuses an unknown orientation', () => {
    expect(() => decode({ steps, orientation: 'diagonal' })).toThrow('at ["orientation"]')
  })
})

describe('stepper onFinish refuses fill', () => {
  test('refuses a fill onFinish, naming the slot', () => {
    expect(() =>
      decode({
        steps,
        onFinish: { type: 'fill', target: 'composer', field: 'body', value: '$record.content' },
      })
    ).toThrow(/stepper onFinish accepts/)
  })
})
