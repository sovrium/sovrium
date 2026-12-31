/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  firstNameOfPerson,
  isOnlyOwner,
  minutesToWait,
  nameOfPerson,
  timeLeftUntil,
} from './organization-people-service'

describe('what a person is called', () => {
  test('by her name, and by its first word on a button', () => {
    const theo = { name: 'Theo Marsh', email: 'theo@larkfield.example' }
    expect(nameOfPerson(theo)).toBe('Theo Marsh')
    expect(firstNameOfPerson(theo)).toBe('Theo')
  })

  test('by her address when her account has no name', () => {
    for (const name of [null, '', '  ']) {
      const unnamed = { name, email: 'sam@larkfield.example' }
      expect(nameOfPerson(unnamed)).toBe('sam@larkfield.example')
      expect(firstNameOfPerson(unnamed)).toBe('sam@larkfield.example')
    }
  })
})

const owner = (userId: string) => ({ userId, role: 'owner' as const })
const member = (userId: string) => ({ userId, role: 'member' as const })

describe('isOnlyOwner', () => {
  test('holds for the one owner, whoever else belongs', () => {
    expect(isOnlyOwner([owner('priya')], 'priya')).toBe(true)
    expect(isOnlyOwner([owner('priya'), member('theo')], 'priya')).toBe(true)
  })

  test('holds for nobody once there are two, nor for a member', () => {
    expect(isOnlyOwner([owner('priya'), owner('theo')], 'priya')).toBe(false)
    expect(isOnlyOwner([owner('priya'), member('theo')], 'theo')).toBe(false)
  })
})

describe('timeLeftUntil', () => {
  const now = Date.parse('2026-04-02T09:00:00Z')
  const left = (minutes: number) =>
    timeLeftUntil(new Date(now + minutes * 60_000).toISOString(), now)
  const HOUR = 60
  const DAY = 24 * HOUR

  test('is said in days, rounded to the nearest', () => {
    expect(left(5 * DAY - 10)).toEqual({ unit: 'days', count: 5 })
    expect(left(2 * DAY + 11 * HOUR)).toEqual({ unit: 'days', count: 2 })
  })

  test('a day away is tomorrow', () => {
    expect(left(DAY).unit).toBe('tomorrow')
    expect(left(DAY + 11 * HOUR).unit).toBe('tomorrow')
  })

  test('is said in hours on its last day, rounded up', () => {
    expect(left(DAY - 1)).toEqual({ unit: 'hours', count: 24 })
    expect(left(5 * HOUR - 2)).toEqual({ unit: 'hours', count: 5 })
    expect(left(20)).toEqual({ unit: 'hour', count: 1 })
    expect(left(-5)).toEqual({ unit: 'hour', count: 1 })
  })
})

describe('minutesToWait', () => {
  test('rounds the seconds up, one minute at the least', () => {
    expect(minutesToWait('600')).toBe(10)
    expect(minutesToWait('541')).toBe(10)
    expect(minutesToWait('12')).toBe(1)
    expect(minutesToWait('0')).toBe(1)
    expect(minutesToWait(null)).toBe(1)
    expect(minutesToWait('soon')).toBe(1)
  })
})
