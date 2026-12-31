/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { conditionOfCriteria, cronOfSchedule } from './zapier-settings-service'

const scope = { trigger: '1' }

describe('conditionOfCriteria', () => {
  test('one group is an and; its keys read the trigger', () => {
    const condition = conditionOfCriteria(
      [
        { key: '1__plan', match: 'exact', value: 'pro', action: 'continue', group: 1 },
        { key: '{{2__score}}', match: 'gt', value: '10', action: 'continue', group: 1 },
      ],
      scope
    )
    expect(condition?.combinator).toBe('and')
    expect(condition?.rules[0]?.left).toMatchObject({
      tokens: [{ kind: 'ref', root: 'trigger', path: ['plan'] }],
    })
    expect(condition?.rules[1]?.left).toMatchObject({
      tokens: [{ kind: 'ref', root: 'step', step: '2', path: ['score'] }],
    })
  })

  test('groups of one rule are an or; a stop rule is keyed as the negation', () => {
    const condition = conditionOfCriteria(
      [
        { key: '1__plan', match: 'exact', value: 'pro', action: 'stop', group: 1 },
        { key: '1__plan', match: 'exact', value: 'team', action: 'continue', group: 2 },
      ],
      scope
    )
    expect(condition?.combinator).toBe('or')
    expect(condition?.rules.map((rule) => rule.operator)).toEqual(['stop:exact', 'exact'])
  })

  test('groups of several rules joined by or are one untranslatable rule', () => {
    const condition = conditionOfCriteria(
      [
        { key: '1__a', match: 'exact', value: 'x', group: 1 },
        { key: '1__b', match: 'exact', value: 'y', group: 1 },
        { key: '1__c', match: 'exact', value: 'z', group: 2 },
      ],
      scope
    )
    expect(condition?.rules).toHaveLength(1)
    expect(condition?.rules[0]?.operator).toBe('and-groups joined by or')
  })

  test('no criteria is no condition', () => {
    expect(conditionOfCriteria(undefined, scope)).toBeUndefined()
    expect(conditionOfCriteria([], scope)).toBeUndefined()
  })
})

describe('cronOfSchedule', () => {
  test('every day at a time, on weekends or not', () => {
    expect(cronOfSchedule('everyDay', { time_of_day: '09:00' })).toBe('0 9 * * *')
    expect(cronOfSchedule('everyDay', { time_of_day: '9:30pm', trigger_on_weekends: 'no' })).toBe(
      '30 21 * * 1-5'
    )
    expect(cronOfSchedule('schedule_daily', { time_of_day: '12am' })).toBe('0 0 * * *')
  })

  test('every week and every month need their day', () => {
    expect(cronOfSchedule('everyWeek', { time_of_day: '8am', day_of_week: 'Monday' })).toBe(
      '0 8 * * 1'
    )
    expect(cronOfSchedule('everyWeek', { time_of_day: '8am' })).toBeUndefined()
    expect(cronOfSchedule('everyMonth', { time_of_day: '17', day_of_month: '15' })).toBe(
      '0 17 15 * *'
    )
    expect(cronOfSchedule('everyMonth', { time_of_day: '17', day_of_month: '40' })).toBeUndefined()
  })

  test('every hour needs no setting; a missing export or an unread time gives nothing', () => {
    expect(cronOfSchedule('everyHour', {})).toBe('0 * * * *')
    expect(cronOfSchedule('everyHour', undefined)).toBeUndefined()
    expect(cronOfSchedule('everyDay', { time_of_day: '25:00' })).toBeUndefined()
    expect(cronOfSchedule('', {})).toBeUndefined()
  })
})
