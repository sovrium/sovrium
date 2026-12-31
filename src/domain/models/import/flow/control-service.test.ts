/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { tokeniseMakeValue } from '../vendors/make-expression-service'
import { noOp, toSovriumDuration, translateCondition } from './control-service'

const make = { actionOf: new Map<string, string>(), tool: 'make' as const }

describe('translateCondition', () => {
  test('maps each rule through the source comparison registry', () => {
    expect(
      translateCondition(
        {
          combinator: 'and',
          rules: [
            {
              left: tokeniseMakeValue('{{1.plan}}', '1'),
              operator: 'text:equal',
              right: 'enterprise',
            },
            {
              left: tokeniseMakeValue('{{1.seats}}', '1'),
              operator: 'number:greater',
              right: '50',
            },
            { left: tokeniseMakeValue('{{1.items}}', '1'), operator: 'exist' },
          ],
        },
        make
      )
    ).toEqual({
      group: {
        logic: 'and',
        conditions: [
          { field: '{{trigger.data.plan}}', operator: 'equals', value: 'enterprise' },
          { field: '{{trigger.data.seats}}', operator: 'greaterThan', value: '50' },
          { field: '{{trigger.data.items}}', operator: 'isNotEmpty' },
        ],
      },
      problems: [],
    })
  })

  test('returns a rule with no row, or an operand that is not a scalar, as a problem', () => {
    const translated = translateCondition(
      {
        combinator: 'or',
        rules: [
          { left: 'a', operator: 'text:equal:ci', right: 'x' },
          { left: 'a', operator: 'text:equal', right: { nested: true } },
        ],
      },
      make
    )
    expect(translated.group).toBeUndefined()
    expect(translated.problems).toHaveLength(2)
    expect(translated.problems[0]).toContain('text:equal:ci')
  })
})

describe('toSovriumDuration', () => {
  test('writes the largest unit that divides the duration exactly', () => {
    expect(toSovriumDuration('PT15M')).toBe('15m')
    expect(toSovriumDuration('P1D')).toBe('1d')
    expect(toSovriumDuration('PT1H30M')).toBe('90m')
    expect(toSovriumDuration('PT90S')).toBe('90s')
    expect(toSovriumDuration('PT2H')).toBe('2h')
  })

  test('refuses months, years and an empty duration', () => {
    expect(toSovriumDuration('P1M')).toBeUndefined()
    expect(toSovriumDuration('P1Y')).toBeUndefined()
    expect(toSovriumDuration('PT0S')).toBeUndefined()
  })
})

describe('noOp', () => {
  test('is a data/set of nothing', () => {
    expect(noOp('skip')).toEqual({
      name: 'skip',
      type: 'data',
      operator: 'set',
      props: { value: '' },
    })
  })
})
