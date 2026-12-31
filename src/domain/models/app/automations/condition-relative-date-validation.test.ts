/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectConditionRelativeDateWarnings } from './condition-relative-date-validation'

const messagesOf = (config: unknown) =>
  collectConditionRelativeDateWarnings(config).map(({ message }) => message)

const list = (name: string, value: string) => ({
  name,
  type: 'record',
  operator: 'list',
  props: { table: 'quotes', filter: { conditions: [{ field: 'day', operator: 'equals', value }] } },
})

const automation = (value: string, inTrigger = 'x') => ({
  name: 'remind',
  trigger: {
    type: 'record',
    table: 'quotes',
    condition: { conditions: [{ field: 'day', operator: 'equals', value: inTrigger }] },
  },
  actions: [{ name: 'each', type: 'loop', props: { actions: [list('quotes', value)] } }],
})

describe('collectConditionRelativeDateWarnings', () => {
  test('names a value outside the grammar in a step at any depth and in a record trigger', () => {
    const [trigger, step, ...rest] = messagesOf({
      automations: [automation('$today+1m', '$startOfYear')],
    })
    expect(trigger).toContain(
      "Automation 'remind', record trigger: 'day' is compared with '$startOfYear'"
    )
    expect(step).toContain("Automation 'remind', step 'quotes': 'day' is compared with '$today+1m'")
    expect(step).toContain('so it is compared as plain text. Write one of $today,')
    expect(step).toContain('$startOfNextMonth or a number of days')
    expect(rest).toEqual([])
  })

  test('names it in an action template too, once, and a word that only starts like a date', () => {
    expect(messagesOf({ actions: [{ name: 'chase', action: list('late', '$todays') }] })).toEqual([
      expect.stringContaining(
        "Action template 'chase', step 'late': 'day' is compared with '$todays'"
      ),
    ])
  })

  test('says nothing of the tokens of the grammar, any other text, and a config holding none', () => {
    expect(
      collectConditionRelativeDateWarnings({ automations: [automation('$today+2d', '$now-1h')] })
    ).toEqual([])
    expect(collectConditionRelativeDateWarnings(undefined)).toEqual([])
    expect(collectConditionRelativeDateWarnings({ automations: 'none' })).toEqual([])
  })
})
