/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { daysSaid } from './edit-operation-day-words-service'
import { parseRelativeDateToken } from './pages/components/relative-date-filter'

const boundsOf = (said: string): readonly unknown[] => {
  const days = daysSaid(said)
  return [days?.words, days?.first, days?.next, days?.isOne]
}

describe('daysSaid', () => {
  test('reads one day, in English and in French', () => {
    expect(boundsOf('Today')).toEqual(['today', '$today', '$today+1d', true])
    expect(boundsOf('Aujourd\u2019hui')).toEqual(boundsOf('today'))
    expect(boundsOf('yesterday')).toEqual(['yesterday', '$today-1d', '$today', true])
    expect(boundsOf('hier')).toEqual(boundsOf('yesterday'))
    expect(boundsOf('tomorrow')).toEqual(['tomorrow', '$today+1d', '$today+2d', true])
    expect(boundsOf('demain')).toEqual(boundsOf('tomorrow'))
    expect(boundsOf('30 days ago')).toEqual(['30 days ago', '$today-30d', '$today-29d', true])
    expect(boundsOf('il y a 30 jours')).toEqual(boundsOf('30 days ago'))
    expect(boundsOf('in 2 days')).toEqual(['in 2 days', '$today+2d', '$today+3d', true])
    expect(boundsOf('dans 2 jours')).toEqual(boundsOf('in 2 days'))
    expect(boundsOf('2 days from now')).toEqual(boundsOf('in 2 days'))
    expect(boundsOf('1 day ago')).toEqual(boundsOf('yesterday'))
  })

  test('counts a week as 7 days and a month as 30, and says the days', () => {
    expect(boundsOf('1 month ago')).toEqual(boundsOf('30 days ago'))
    expect(boundsOf('a month ago')).toEqual(boundsOf('30 days ago'))
    expect(boundsOf('il y a un mois')).toEqual(boundsOf('30 days ago'))
    expect(boundsOf('il y a 2 semaines')).toEqual(boundsOf('14 days ago'))
    expect(boundsOf('in 2 weeks')).toEqual(boundsOf('in 14 days'))
    expect(boundsOf('last 2 weeks')).toEqual(boundsOf('last 14 days'))
  })

  test('tells a day said by how long ago it was from any other day, and from a run', () => {
    for (const said of ['30 days ago', 'a week ago', 'il y a 30 jours', '1 day ago'])
      expect(daysSaid(said)?.isAgo).toBe(true)
    for (const said of ['yesterday', 'hier', 'today', 'in 7 days', '2026-01-31', 'last 7 days'])
      expect(daysSaid(said)?.isAgo).toBe(false)
  })

  test('reads a run of days up to today or from it, today among them', () => {
    expect(boundsOf('last 7 days')).toEqual(['the last 7 days', '$today-7d', '$today+1d', false])
    expect(boundsOf('the past 7 days')).toEqual(boundsOf('last 7 days'))
    expect(boundsOf('les 7 derniers jours')).toEqual(boundsOf('last 7 days'))
    expect(boundsOf('les 2 derni\u00e8res semaines')).toEqual(boundsOf('last 14 days'))
    expect(boundsOf('next 7 days')).toEqual(['the next 7 days', '$today', '$today+8d', false])
    expect(boundsOf('les 7 prochains jours')).toEqual(boundsOf('next 7 days'))
    expect(boundsOf('This month')).toEqual([
      'this month',
      '$startOfMonth',
      '$startOfNextMonth',
      false,
    ])
    expect(boundsOf('ce mois-ci')).toEqual(boundsOf('this month'))
  })

  test('reads a real calendar day, and the day after it', () => {
    expect(boundsOf('2026-01-31')).toEqual(['2026-01-31', '2026-01-31', '2026-02-01', true])
    expect(daysSaid('2026-02-30')).toBeUndefined()
  })

  test('every relative bound is a token of the one grammar', () => {
    for (const said of ['today', '9998 days ago', 'in 3 months', 'next 7 days', 'this month']) {
      const days = daysSaid(said)
      expect(parseRelativeDateToken(days?.first ?? '')).toBeDefined()
      expect(parseRelativeDateToken(days?.next ?? '')).toBeDefined()
    }
  })

  test('reads nothing else, so it is refused rather than written', () => {
    for (const said of [
      'the day after the fair',
      'this week',
      'this year',
      '2 years ago',
      '9999 days ago',
      'last 0 days',
      'before today',
      'soon',
      '',
    ])
      expect(daysSaid(said)).toBeUndefined()
  })
})
