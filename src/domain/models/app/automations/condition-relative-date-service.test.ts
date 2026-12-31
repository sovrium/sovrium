/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { relativeDateClockAt } from '@/domain/models/app/pages/components/relative-date-filter'
import { conditionValueAt, stepAtClock } from './condition-relative-date-service'

const reading = {
  readsMoment: (table: unknown, field: string) => table === 'quotes' && field === 'sent_at',
  clock: relativeDateClockAt(new Date('2026-12-27T09:00:00Z'), 'Europe/Paris'),
}

const listing = (value: string, field = 'valid_until') => ({
  name: 'quotes',
  type: 'record',
  operator: 'list',
  props: { table: 'quotes', filter: { conditions: [{ field, operator: 'equals', value }] } },
})

const batch = (value: string) => ({
  type: 'record',
  props: { table: 'quotes', items: [{ filter: listing(value).props.filter, data: {} }] },
})

const loop = (value: string) => ({ type: 'loop', props: { actions: [listing(value)] } })

const path = (value: string) => ({
  type: 'path',
  props: { paths: [{ actions: [loop(value)] }] },
})

describe('stepAtClock', () => {
  test('reads a record filter: a day on a date, the instant it begins on a date and time', () => {
    expect(stepAtClock(listing('$today+2d'), reading)).toEqual(listing('2026-12-29'))
    expect(stepAtClock(listing('$today', 'sent_at'), reading)).toEqual(
      listing('2026-12-26T23:00:00.000Z', 'sent_at')
    )
  })

  test('reads the steps of a loop and of a path, and the items of a batch', () => {
    expect(stepAtClock(path('$startOfMonth'), reading)).toEqual(path('2026-12-01'))
    expect(stepAtClock(batch('$today'), reading)).toEqual(batch('2026-12-27'))
  })

  test('leaves as text a value that only starts like a date, and one a run fills in', () => {
    for (const value of ['$today+1m', '$now-1y', '$todays', '{{trigger.data.day}}'])
      expect(stepAtClock(listing(value), reading)).toEqual(listing(value))
  })

  test('leaves a step holding none, and what is not a record filter, as written', () => {
    const plain = listing('2026-12-29')
    expect(stepAtClock(plain, reading)).toBe(plain)
    const creating = { type: 'record', props: { table: 'quotes', data: { title: '$today' } } }
    expect(stepAtClock(creating, reading)).toEqual(creating)
    const email = { type: 'email', props: { subject: '$today' } }
    expect(stepAtClock(email, reading)).toEqual(email)
  })
})

describe('conditionValueAt', () => {
  test('reads the value of one condition on the field it names', () => {
    const at = (field: string) =>
      conditionValueAt({ value: '$today', field, table: 'quotes' }, reading)
    expect(at('valid_until')).toBe('2026-12-27')
    expect(at('sent_at')).toBe('2026-12-26T23:00:00.000Z')
    expect(conditionValueAt({ value: 'Won', field: 'title', table: 'quotes' }, reading)).toBe('Won')
  })
})
