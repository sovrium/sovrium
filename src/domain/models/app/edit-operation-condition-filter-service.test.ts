/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts, type EntityPart } from './edit-operation-app-parts-service'
import { pageFilterOf } from './edit-operation-condition-filter-service'
import { resolveConditions } from './edit-operation-condition-service'
import type { ConditionTest } from '@/domain/models/api/config'

const VISITS = readAppParts(
  Bun.YAML.parse(`tables:
  - name: visits
    fields:
      - { name: day, label: Day, type: date }
      - { name: start, label: Start, type: datetime }
      - { name: seats, label: Seats, type: integer }
      - { name: paid, label: Paid, type: checkbox }
      - { name: host, label: Host, type: user }
`)
).entities[0] as EntityPart

/** The filter one condition is written as, each comparison as `operator value`. */
const compared = (detail: string, is: ConditionTest, value?: string): readonly string[] => {
  const resolved = resolveConditions(VISITS, [
    { detail, is, ...(value === undefined ? {} : { value }) },
  ])
  if ('kind' in resolved) return ['refused']
  return pageFilterOf(resolved).map((each) => `${each['operator']} ${each['value']}`)
}

describe('pageFilterOf', () => {
  test('one day of a date is a plain comparison, exact at its edges', () => {
    expect(compared('Day', 'equal-to', 'in 2 days')).toEqual(['eq $today+2d'])
    expect(compared('Day', 'before', '30 days ago')).toEqual(['lt $today-30d'])
    expect(compared('Day', 'after', 'yesterday')).toEqual(['gt $today-1d'])
    expect(compared('Day', 'not-equal-to', '2026-01-31')).toEqual(['neq 2026-01-31'])
  })

  test('one day of a detail with an hour is the whole day', () => {
    expect(compared('Start', 'equal-to', 'today')).toEqual(['gte $today', 'lt $today+1d'])
    expect(compared('Start', 'before', 'today')).toEqual(['lt $today'])
    expect(compared('Start', 'after', 'today')).toEqual(['gte $today+1d'])
    expect(compared('Start', 'not-equal-to', 'today')).toEqual(['refused'])
  })

  test('a run of days holds its first and its last', () => {
    expect(compared('Day', 'equal-to', 'next 7 days')).toEqual(['gte $today', 'lt $today+8d'])
    expect(compared('Day', 'before', 'last 7 days')).toEqual(['lt $today-7d'])
    expect(compared('Day', 'after', 'this month')).toEqual(['gte $startOfNextMonth'])
  })

  test('at least and at most hold the value itself, a day whole', () => {
    expect(compared('Day', 'at-least', 'in 2 days')).toEqual(['gte $today+2d'])
    expect(compared('Day', 'at-most', 'in 2 days')).toEqual(['lt $today+3d'])
    expect(compared('Start', 'at-most', 'today')).toEqual(['lt $today+1d'])
    expect(compared('Seats', 'at-least', '4')).toEqual(['gte 4'])
    expect(compared('Seats', 'at-most', '4')).toEqual(['lte 4'])
  })

  test('not yes is no', () => {
    expect(compared('Paid', 'not-equal-to', 'yes')).toEqual(['eq false'])
    expect(compared('Paid', 'equal-to', 'oui')).toEqual(['eq true'])
  })

  test('"me" is the person who reads, and a presence test has no value', () => {
    expect(compared('Host', 'equal-to', 'me')).toEqual(['eq $currentUser.id'])
    expect(compared('Host', 'empty')).toEqual(['isEmpty undefined'])
  })
})
