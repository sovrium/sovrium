/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Cron, Result } from 'effect'
import {
  MAX_PHRASE_LENGTH,
  nearestSchedule,
  readSchedule,
  translateSchedulePhrase,
} from './schedule-phrase-service'

const cronOf = (phrase: string): string | undefined => {
  const translated = translateSchedulePhrase(phrase)
  return translated.ok ? translated.cron : undefined
}

const reasonOf = (phrase: string): string => {
  const translated = translateSchedulePhrase(phrase)
  return translated.ok ? '' : translated.reason
}

describe('translateSchedulePhrase: the grammar', () => {
  test.each([
    ['every 30 seconds', '*/30 * * * * *'],
    ['every second', '* * * * * *'],
    ['every 1 second', '* * * * * *'],
    ['every 20 seconds', '*/20 * * * * *'],
    ['every 15 minutes', '*/15 * * * *'],
    ['every minute', '* * * * *'],
    ['every 6 minutes', '*/6 * * * *'],
    ['every 2 hours', '0 */2 * * *'],
    ['every hour', '0 * * * *'],
    ['every 8 hours', '0 */8 * * *'],
    ['every day at 18:00', '0 18 * * *'],
    ['every day at 6pm', '0 18 * * *'],
    ['every day at 12am', '0 0 * * *'],
    ['every day at 12pm', '0 12 * * *'],
    ['every weekday at 9:30am', '30 9 * * 1-5'],
    ['every weekday at 09:30', '30 9 * * 1-5'],
    ['every weekday at 9:30 am', '30 9 * * 1-5'],
    ['every weekend day at 10:00', '0 10 * * 0,6'],
    ['every monday at 8:00', '0 8 * * 1'],
    ['every monday, wednesday and friday at 8:00', '0 8 * * 1,3,5'],
    ['every friday and monday at 8:00', '0 8 * * 1,5'],
    ['every sunday at 23:59', '59 23 * * 0'],
    ['on the 1st of every month at 07:00', '0 7 1 * *'],
    ['on the 2nd of every month at 7am', '0 7 2 * *'],
    ['on the 3rd of every month at 07:00', '0 7 3 * *'],
    ['on the 11th of every month at 07:00', '0 7 11 * *'],
    ['on the 22nd of every month at 07:00', '0 7 22 * *'],
    ['on the 31st of every month at 07:00', '0 7 31 * *'],
  ])('%s means %s', (phrase, cron) => {
    expect(cronOf(phrase)).toBe(cron)
    // Every translation is a cron expression Effect's own parser reads.
    expect(Result.isSuccess(Cron.parse(cron))).toBe(true)
  })

  test('reads case and spacing loosely', () => {
    expect(cronOf('  Every   Weekday AT 9:30AM ')).toBe('30 9 * * 1-5')
  })
})

describe('translateSchedulePhrase: refusals', () => {
  test.each([
    'every blue moon',
    'every other day at 9:00',
    'every last day of the month at 9:00',
    'tous les jours à 9:00',
    'every day at 25:00',
    'every day at 9:60',
    'every day at 13pm',
    'every day at 0am',
    'every day at 9',
    'every day at 9:5',
    'every funday at 9:00',
    'on the 32nd of every month at 07:00',
    'on the 1th of every month at 07:00',
    'on the 11st of every month at 07:00',
    'on the 1st of the month at 07:00',
    '',
  ])('refuses %j, naming it, two phrases and the cron alternative', (phrase) => {
    const reason = reasonOf(phrase)
    expect(reason).toContain(`"${phrase.slice(0, 40)}"`)
    expect(reason).toContain('every 15 minutes')
    expect(reason).toContain('every weekday at 9:30am')
    expect(reason).toContain('cron')
  })

  test.each([
    ['every Monday', 'every monday at 9:00'],
    ['every day', 'every day at 9:00'],
    ['every monday and friday', 'every monday and friday at 9:00'],
    ['on the 1st of every month', 'on the 1st of every month at 9:00'],
  ])('answers %j, which says no time, with the same days and a time', (phrase, timed) => {
    expect(reasonOf(phrase)).toBe(`"${phrase}" says no time. Write the time too, as in "${timed}".`)
    expect(translateSchedulePhrase(timed).ok).toBe(true)
  })

  test('refuses a count that does not divide its unit, naming the nearest counts that work', () => {
    const seven = reasonOf('every 7 minutes')
    expect(seven).toContain('"every 7 minutes"')
    expect(seven).toContain('"every 6 minutes" or "every 10 minutes"')
    expect(reasonOf('every 23 hours')).toContain('nearest that work are "every 12 hours"')
    expect(reasonOf('every 45 seconds')).toContain('"every 30 seconds"')
    expect(reasonOf('every 61 minutes')).toContain('"every 30 minutes"')
    expect(reasonOf('every 0 seconds')).toContain('"every second"')
    expect(reasonOf('every 24 hours')).toContain('"every 12 hours"')
    expect(reasonOf('every 5 hours')).toContain('"every 4 hours" or "every 6 hours"')
  })

  test.each([
    ['seconds', [1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30]],
    ['minutes', [1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30]],
    ['hours', [1, 2, 3, 4, 6, 8, 12]],
  ] as const)('every count that divides its unit is taken, in %s, and no other', (unit, counts) => {
    const taken = Array.from({ length: 61 }, (_unused, count) => count).filter(
      (count) => translateSchedulePhrase(`every ${String(count)} ${unit}`).ok
    )
    expect(taken).toEqual([...counts])
  })

  test('refuses a phrase over the length bound before reading it, whatever its length', () => {
    const long = `every ${'monday, '.repeat(100)}at 8:00`
    expect(long.length).toBeGreaterThan(MAX_PHRASE_LENGTH)
    expect(reasonOf(long)).toContain(`longer than ${String(MAX_PHRASE_LENGTH)}`)
    // The length refusal quotes only the phrase's first 40 characters, where
    // every refusal after a reading quotes the whole phrase: a short reason on
    // a 6 MB phrase is the refusal that precedes the reading.
    const huge = 'every '.repeat(1_000_000)
    const reason = reasonOf(huge)
    expect(reason).toContain(`longer than ${String(MAX_PHRASE_LENGTH)}`)
    expect(reason.length).toBeLessThan(400)
  })
})

describe('readSchedule', () => {
  test.each([
    ['0 9 * * 1-5', '0 9 * * 1-5'],
    [' 0 9 * * 1 ', '0 9 * * 1'],
    ['*/30 * * * * *', '*/30 * * * * *'],
    ['every weekday at 9:00', '0 9 * * 1-5'],
  ])('reads %j, a cron expression or words', (said, cron) => {
    expect(readSchedule(said)).toEqual({ ok: true, cron })
  })

  test.each(['0 25 * * *', '@daily', 'whenever it rains'])('refuses %j', (said) => {
    expect(readSchedule(said).ok).toBe(false)
  })

  test('every schedule a refusal names, other than the one refused, is one it takes', () => {
    const phrases = ['whenever it rains', 'every monday', 'every 7 minutes', '0 25 * * *']
    const named = phrases.flatMap((phrase) => {
      const read = readSchedule(phrase)
      const reason = read.ok ? '' : read.reason
      return [...reason.matchAll(/"([^"]+)"/g)].map((match) => match[1]).slice(1)
    })
    expect(named.length).toBeGreaterThan(phrases.length)
    expect(named.filter((each) => !readSchedule(each ?? '').ok)).toEqual([])
  })
})

describe('nearestSchedule', () => {
  test.each([
    ['0 9 * * 1', '0 9 * * 1'],
    ['every Monday', 'every monday at 9:00'],
    ['whenever it rains', 'every weekday at 9:00'],
  ])('%j becomes %j', (said, near) => {
    expect(nearestSchedule(said)).toBe(near)
    expect(readSchedule(near).ok).toBe(true)
  })
})
