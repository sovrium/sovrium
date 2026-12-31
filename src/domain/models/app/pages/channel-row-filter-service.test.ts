/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { channelDataFilters, fromRecordsApiFilterParam } from './channel-row-filter-service'

/** The moment field of the tests' table. */
const readsMoment = (field: string): boolean => field === 'placed_at'

describe('fromRecordsApiFilterParam', () => {
  test('reads an and set back into page conditions', () => {
    const param = JSON.stringify({
      and: [
        { field: 'status', operator: 'equals', value: 'paid' },
        { field: 'amount', operator: 'greaterThan', value: 3000 },
        { field: 'note', operator: 'isEmpty' },
      ],
    })
    expect(fromRecordsApiFilterParam(param)).toEqual([
      { field: 'status', operator: 'eq', value: 'paid' },
      { field: 'amount', operator: 'gt', value: 3000 },
      { field: 'note', operator: 'isEmpty' },
    ])
  })

  test('an empty parameter narrows nothing', () => {
    expect(fromRecordsApiFilterParam('')).toEqual([])
  })

  test('an or set of equals on one field is that field in the values', () => {
    const param = JSON.stringify({
      and: [
        {
          or: [
            { field: 'status', operator: 'equals', value: 'paid' },
            { field: 'status', operator: 'equals', value: 'due' },
          ],
        },
      ],
    })
    expect(fromRecordsApiFilterParam(param)).toEqual([
      { field: 'status', operator: 'in', value: ['paid', 'due'] },
    ])
  })

  test('a union across fields cannot be said as conditions that all hold', () => {
    const param = JSON.stringify({
      and: [
        {
          or: [
            { field: 'status', operator: 'equals', value: 'paid' },
            { field: 'amount', operator: 'greaterThan', value: 3000 },
          ],
        },
      ],
    })
    expect(fromRecordsApiFilterParam(param)).toBeUndefined()
  })

  test('refuses what is not an expression, an unknown operator and a $ template', () => {
    expect(fromRecordsApiFilterParam('status:paid')).toBeUndefined()
    expect(
      fromRecordsApiFilterParam(
        JSON.stringify({ and: [{ field: 'a', operator: 'endsWith', value: 'x' }] })
      )
    ).toBeUndefined()
    expect(
      fromRecordsApiFilterParam(
        JSON.stringify({ and: [{ field: 'owner', operator: 'equals', value: '$currentUser.id' }] })
      )
    ).toBeUndefined()
  })
})

describe('channelDataFilters', () => {
  test('joins the bar expression and the contributed conditions', () => {
    const bag = {
      filter: JSON.stringify({ and: [{ field: 'status', operator: 'equals', value: 'paid' }] }),
      '@gte:amount': '100',
      q: 'ignored',
    }
    expect(channelDataFilters(bag)).toEqual([
      { field: 'status', operator: 'eq', value: 'paid' },
      { field: 'amount', operator: 'gte', value: '100' },
    ])
  })

  test('a bag with nothing published narrows nothing', () => {
    expect(channelDataFilters({})).toEqual([])
    expect(channelDataFilters({ filter: '' })).toEqual([])
  })

  test('resolves relative dates against the clock, in the expression and in a contribution', () => {
    const clock = { today: '2026-10-31', now: '2026-10-31T12:34:00.000Z' }
    const bag = {
      filter: JSON.stringify({
        and: [{ field: 'due_on', operator: 'greaterThanOrEqual', value: '$today-15d' }],
      }),
      '@gte:created_at': '$now-1h',
    }
    expect(channelDataFilters(bag, clock)).toEqual([
      { field: 'due_on', operator: 'gte', value: '2026-10-16' },
      { field: 'created_at', operator: 'gte', value: '2026-10-31T11:34:00.000Z' },
    ])
  })

  test('refuses every other `$` value, and a relative date when no clock is given', () => {
    const clock = { today: '2026-10-31', now: '2026-10-31T12:34:00.000Z' }
    const templated = JSON.stringify({
      and: [{ field: 'client', operator: 'equals', value: '$currentUser.name' }],
    })
    expect(channelDataFilters({ filter: templated }, clock)).toBeUndefined()
    expect(channelDataFilters({ '@eq:client': '$currentUser.name' }, clock)).toEqual([])
    const dated = JSON.stringify({
      and: [{ field: 'due_on', operator: 'equals', value: '$today' }],
    })
    expect(channelDataFilters({ filter: dated })).toBeUndefined()
  })

  test('a day on a moment field is its midnight in the clock zone, in the expression and in a contribution', () => {
    // 23:30 UTC on 24 November is the 25th in Paris, whose midnight is 23:00 UTC on the 24th.
    const clock = { today: '2026-11-25', now: '2026-11-24T23:30:00.000Z', zone: 'Europe/Paris' }
    const bag = {
      filter: JSON.stringify({
        and: [
          { field: 'placed_at', operator: 'greaterThanOrEqual', value: '$today' },
          { field: 'due_on', operator: 'equals', value: '$today' },
          { or: [{ field: 'placed_at', operator: 'lessThan', value: '$today+1d' }] },
        ],
      }),
      '@gte:placed_at': '$today-1d',
      '@lt:placed_at': '$today+1m',
    }
    expect(channelDataFilters(bag, clock, readsMoment)).toEqual([
      { field: 'placed_at', operator: 'gte', value: '2026-11-24T23:00:00.000Z' },
      { field: 'due_on', operator: 'eq', value: '2026-11-25' },
      { field: 'placed_at', operator: 'lt', value: '2026-11-25T23:00:00.000Z' },
      { field: 'placed_at', operator: 'gte', value: '2026-11-23T23:00:00.000Z' },
    ])
    // Without a zone the day stays a day.
    expect(channelDataFilters({ '@gte:placed_at': '$today' }, clock, undefined)).toEqual([
      { field: 'placed_at', operator: 'gte', value: '2026-11-25' },
    ])
  })
})
