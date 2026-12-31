/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  dateTimeFault,
  dateTimeQuestionsOf,
  dateTimeRefusalsOf,
  durationText,
  foldDateTimeAnswer,
  isCalendarDate,
  joinRangeStartingValues,
  MAX_DURATION_SECONDS,
  timeStartingValue,
  rangeText,
  withRangeColumns,
} from './form-date-time-answer-service'

const fields = [
  { kind: 'table-field', column: 'arrival_time' },
  { kind: 'table-field', column: 'check_in', rangeEnd: 'check_out' },
  { kind: 'table-field', column: 'cleaning_time' },
  { kind: 'table-field', column: 'room' },
  { kind: 'standalone', name: 'quiet_from', inputType: 'time' },
  { kind: 'standalone', name: 'break_length', inputType: 'duration' },
  { kind: 'standalone', name: 'holiday', inputType: 'date-range' },
  { kind: 'standalone', name: 'note', inputType: 'short-text' },
]
const columns = [
  { name: 'arrival_time', type: 'time' },
  { name: 'cleaning_time', type: 'duration' },
  { name: 'room', type: 'single-line-text' },
]
const questions = dateTimeQuestionsOf(fields, columns)

describe('dateTimeQuestionsOf', () => {
  test('reads a time and a duration from the column, a range from rangeEnd, and standalone input types', () => {
    expect(questions).toEqual([
      { kind: 'time', name: 'arrival_time', bound: true },
      { kind: 'range', name: 'check_in', rangeEnd: 'check_out' },
      { kind: 'duration', name: 'cleaning_time' },
      { kind: 'time', name: 'quiet_from' },
      { kind: 'duration', name: 'break_length' },
      { kind: 'range', name: 'holiday' },
    ])
  })
})

describe('foldDateTimeAnswer', () => {
  const duration = { kind: 'duration', name: 'd' } as const
  const range = { kind: 'range', name: 'r' } as const
  const tableRange = { kind: 'range', name: 'check_in', rangeEnd: 'check_out' } as const

  test('folds Hours and Minutes into seconds, an empty box counting as 0', () => {
    expect(foldDateTimeAnswer(duration, { 'd[hours]': '1', 'd[minutes]': '30' })).toEqual({
      d: 5400,
    })
    expect(foldDateTimeAnswer(duration, { 'd[hours]': '', 'd[minutes]': '45' })).toEqual({
      d: 2700,
    })
  })

  test('leaves an unanswered duration unanswered, and keeps boxes it cannot read for the refusal', () => {
    expect(foldDateTimeAnswer(duration, { 'd[hours]': '', 'd[minutes]': '' })).toEqual({})
    expect(foldDateTimeAnswer(duration, { 'd[hours]': '1', 'd[minutes]': '75' })).toEqual({
      d: { hours: '1', minutes: '75' },
    })
  })

  test('folds a page range and a JSON table range into one answer', () => {
    expect(foldDateTimeAnswer(range, { 'r[start]': '2027-03-12', 'r[end]': '2027-03-15' })).toEqual(
      { r: { start: '2027-03-12', end: '2027-03-15' } }
    )
    expect(
      foldDateTimeAnswer(tableRange, { check_in: '2027-03-12', check_out: '2027-03-15' })
    ).toEqual({ check_in: { start: '2027-03-12', end: '2027-03-15' } })
    expect(foldDateTimeAnswer(tableRange, { check_in: '2027-03-12' })).toEqual({
      check_in: { start: '2027-03-12' },
    })
  })
})

describe('a duration posted as its boxes', () => {
  const duration = { kind: 'duration', name: 'd' } as const

  test('a value posted beside the boxes stands for nothing: both blank is no answer', () => {
    expect(foldDateTimeAnswer(duration, { d: '5400', 'd[hours]': '', 'd[minutes]': '' })).toEqual(
      {}
    )
    expect(
      foldDateTimeAnswer(duration, { d: '5400', 'd[hours]': '0', 'd[minutes]': '30' })
    ).toEqual({
      d: 1800,
    })
  })
})

describe('a duration kept untouched', () => {
  const duration = { kind: 'duration', name: 'd' } as const
  const posted = { 'd[hours]': '0', 'd[minutes]': '1', 'd[kept]': '90' }

  test('is the starting value while the boxes still say its hours and minutes', () => {
    expect(foldDateTimeAnswer(duration, posted, { d: 90 })).toEqual({ d: 90 })
    expect(foldDateTimeAnswer(duration, posted, { d: '90' })).toEqual({ d: 90 })
  })

  test('counts the boxes as typed once they are touched', () => {
    expect(foldDateTimeAnswer(duration, { ...posted, 'd[minutes]': '2' }, { d: 90 })).toEqual({
      d: 120,
    })
  })

  test('is ignored without a starting value, or against another one', () => {
    expect(foldDateTimeAnswer(duration, posted)).toEqual({ d: 60 })
    expect(foldDateTimeAnswer(duration, posted, { d: 75 })).toEqual({ d: 60 })
    expect(foldDateTimeAnswer(duration, { ...posted, 'd[kept]': '-30' }, { d: -30 })).toEqual({
      d: 60,
    })
    expect(
      foldDateTimeAnswer(duration, { ...posted, 'd[kept]': '36000000' }, { d: 36_000_000 })
    ).toEqual({ d: 60 })
  })

  test('is accepted only as the starting value the server offers', () => {
    expect(dateTimeFault(duration, 90, 90)).toBeUndefined()
    expect(dateTimeFault(duration, 35_999_999, 35_999_999)).toBeUndefined()
    expect(dateTimeFault(duration, 90)).toBe('form.invalidDurationNamed')
    expect(dateTimeFault(duration, 90, 95)).toBe('form.invalidDurationNamed')
  })
})

describe('a time read from a column', () => {
  test('starts from HH:MM on the minute, else with its seconds', () => {
    expect(timeStartingValue('08:15:00')).toBe('08:15')
    expect(timeStartingValue('08:15:30')).toBe('08:15:30')
    expect(timeStartingValue('08:15:30.250')).toBe('08:15:30')
    expect(timeStartingValue('08:15')).toBe('08:15')
  })

  test('is accepted with its seconds into a time column, and stored as given', () => {
    const bound = { kind: 'time', name: 't', bound: true } as const
    expect(dateTimeFault(bound, '08:15:30')).toBeUndefined()
    expect(dateTimeFault(bound, '08:15')).toBeUndefined()
    expect(dateTimeFault(bound, '08:15:60')).toBe('form.invalidTimeNamed')
    expect(dateTimeFault(bound, '08:15:30.5')).toBe('form.invalidTimeNamed')
    expect(foldDateTimeAnswer(bound, { t: '08:15:00' })).toEqual({ t: '08:15:00' })
  })

  test('is kept to its minute by a standalone time, which refuses other seconds', () => {
    const standalone = { kind: 'time', name: 't' } as const
    expect(foldDateTimeAnswer(standalone, { t: '22:00:00' })).toEqual({ t: '22:00' })
    expect(foldDateTimeAnswer(standalone, { t: '22:00:30' })).toEqual({ t: '22:00:30' })
    expect(dateTimeFault(standalone, '22:00:30')).toBe('form.invalidTimeNamed')
  })
})

test('joinRangeStartingValues joins a table range filled from a record', () => {
  expect(
    joinRangeStartingValues(questions, { check_in: '2027-03-12', check_out: '2027-03-15' })
  ).toEqual({ check_in: { start: '2027-03-12', end: '2027-03-15' }, check_out: '2027-03-15' })
  expect(joinRangeStartingValues(questions, { check_in: '2027-03-12' })).toEqual({
    check_in: '2027-03-12',
  })
})

describe('dateTimeFault', () => {
  test('a time is HH:MM from 00:00 to 23:59', () => {
    const time = { kind: 'time', name: 't' } as const
    expect(dateTimeFault(time, '14:30')).toBeUndefined()
    expect(dateTimeFault(time, '24:00')).toBe('form.invalidTimeNamed')
    expect(dateTimeFault(time, '9h')).toBe('form.invalidTimeNamed')
    expect(dateTimeFault(time, '')).toBeUndefined()
  })

  test('a duration is whole minutes from 0 to 9999 h 59 min', () => {
    const duration = { kind: 'duration', name: 'd' } as const
    expect(dateTimeFault(duration, 0)).toBeUndefined()
    expect(dateTimeFault(duration, MAX_DURATION_SECONDS)).toBeUndefined()
    expect(dateTimeFault(duration, 90)).toBe('form.invalidDurationNamed')
    expect(dateTimeFault(duration, -60)).toBe('form.invalidDurationNamed')
    expect(dateTimeFault(duration, MAX_DURATION_SECONDS + 60)).toBe('form.invalidDurationNamed')
    expect(dateTimeFault(duration, '5400')).toBe('form.invalidDurationNamed')
  })

  test('a range is two calendar dates, the end on or after the start', () => {
    const range = { kind: 'range', name: 'r' } as const
    expect(dateTimeFault(range, { start: '2027-03-12', end: '2027-03-12' })).toBeUndefined()
    expect(dateTimeFault(range, { start: '2027-03-15', end: '2027-03-12' })).toBe(
      'form.rangeEndBeforeStartNamed'
    )
    expect(dateTimeFault(range, { start: '2027-03-12' })).toBe('form.invalidDateRangeNamed')
    expect(dateTimeFault(range, '2027-03-12')).toBe('form.invalidDateRangeNamed')
  })
})

test('isCalendarDate knows the leap day', () => {
  expect(isCalendarDate('2028-02-29')).toBe(true)
  expect(isCalendarDate('2027-02-29')).toBe(false)
  expect(isCalendarDate('2027-04-31')).toBe(false)
})

test('isCalendarDate starts at the year 0001', () => {
  expect(isCalendarDate('0000-01-01')).toBe(false)
  expect(isCalendarDate('0001-01-01')).toBe(true)
})

test('dateTimeRefusalsOf lists every refusal in the form order', () => {
  expect(
    dateTimeRefusalsOf(questions, { cleaning_time: 90, break_length: -60, quiet_from: '22:00' })
  ).toEqual([
    { name: 'cleaning_time', key: 'form.invalidDurationNamed' },
    { name: 'break_length', key: 'form.invalidDurationNamed' },
  ])
})

test('withRangeColumns writes a table range into its two columns, or neither', () => {
  expect(
    withRangeColumns(questions, { check_in: { start: '2027-03-12', end: '2027-03-15' } })
  ).toEqual({ check_in: '2027-03-12', check_out: '2027-03-15' })
  expect(withRangeColumns(questions, { check_in: { start: '2027-03-12' }, room: 'A' })).toEqual({
    room: 'A',
  })
})

test('durationText and rangeText read the answer in words', () => {
  expect(durationText(5400, '{hours} h {minutes} min')).toBe('1 h 30 min')
  expect(durationText('x', '{hours} h {minutes} min')).toBeUndefined()
  expect(rangeText({ start: '2027-03-12', end: '2027-03-15' }, '{start} to {end}')).toBe(
    '2027-03-12 to 2027-03-15'
  )
})
