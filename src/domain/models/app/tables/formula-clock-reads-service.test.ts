/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  buildsADateOrTime,
  CLOCK_FUNCTIONS,
  CLOCK_KEYWORDS,
  CLOCK_READ,
  mayReadTheClock,
  PINNED_CLOCK_READ_SOURCE,
  readsClock,
} from './formula-clock-reads-service'

describe('readsClock', () => {
  test('every keyword, and every function called', () => {
    CLOCK_KEYWORDS.forEach((keyword) => {
      expect(readsClock(`due_on - ${keyword}`)).toBe(true)
      expect(readsClock(`due_on - ${keyword.toLowerCase()}`)).toBe(true)
    })
    CLOCK_FUNCTIONS.forEach((name) => {
      expect(readsClock(`${name}() - created`)).toBe(true)
      expect(readsClock(`${name.toLowerCase()} ( )`)).toBe(true)
    })
  })

  test('a function named but not called, or a longer name, is none', () => {
    expect(readsClock('now_playing + 1')).toBe(false)
    expect(readsClock('KNOW(x)')).toBe(false)
    expect(readsClock('my_current_date')).toBe(false)
    expect(readsClock('price * quantity')).toBe(false)
  })

  test('the pattern is the one the column generators have always read', () => {
    expect(CLOCK_READ.source).toBe(
      String.raw`\b(?:CURRENT_DATE|CURRENT_TIMESTAMP|CURRENT_TIME|LOCALTIMESTAMP|LOCALTIME)\b|\b(?:NOW|TRANSACTION_TIMESTAMP|STATEMENT_TIMESTAMP|CLOCK_TIMESTAMP|TIMEOFDAY)\s*\(`
    )
    expect(CLOCK_READ.flags).toBe('i')
    expect(PINNED_CLOCK_READ_SOURCE).toBe(
      String.raw`\b(CURRENT_DATE|CURRENT_TIMESTAMP|CURRENT_TIME|LOCALTIMESTAMP|LOCALTIME)\b(?:\s*\(\s*\d*\s*\))?|\b(NOW|TRANSACTION_TIMESTAMP|STATEMENT_TIMESTAMP|CLOCK_TIMESTAMP)\s*\(\s*\)`
    )
  })
})

/** The columns of the test's table that hold a date: `due_on`, `created`. */
const dated = (column: string): boolean => ['due_on', 'created'].includes(column.toLowerCase())

describe('buildsADateOrTime', () => {
  test('a conversion of a literal, or of a column known to hold no text, builds nothing', () => {
    expect(buildsADateOrTime("CAST('2026-01-01' AS date)", dated)).toBe(false)
    expect(buildsADateOrTime('CAST(due_on AS TIMESTAMP)', dated)).toBe(false)
    expect(buildsADateOrTime("'2026-01-01'::date + 1", dated)).toBe(false)
    expect(buildsADateOrTime('due_on::timestamptz', dated)).toBe(false)
    expect(buildsADateOrTime('"Due_On"::timestamptz', dated)).toBe(false)
    expect(buildsADateOrTime('date(created)', dated)).toBe(false)
    expect(buildsADateOrTime('CAST(NULL AS date)', dated)).toBe(false)
    expect(buildsADateOrTime("strftime('%Y', created)", dated)).toBe(false)
    expect(buildsADateOrTime('julianday(due_on) - julianday(created)', dated)).toBe(false)
    expect(buildsADateOrTime('price * quantity')).toBe(false)
    expect(buildsADateOrTime('update_count + 1')).toBe(false)
  })

  test('a conversion of text the formula builds does', () => {
    expect(buildsADateOrTime("CAST('no' || 'w' AS timestamptz)")).toBe(true)
    expect(buildsADateOrTime("CAST(CONCAT('to', 'day') AS date)")).toBe(true)
    expect(buildsADateOrTime("('no' || 'w')::timestamp")).toBe(true)
    expect(buildsADateOrTime("LOWER('NOW')::timestamptz")).toBe(true)
    expect(buildsADateOrTime("timestamptz('no' || 'w')")).toBe(true)
    expect(buildsADateOrTime("date(label, '+1 day')")).toBe(true)
    expect(buildsADateOrTime("datetime(REPLACE(note, 'x', ''))")).toBe(true)
  })

  test('so does a conversion of a column that may hold text, in every spelling', () => {
    // A title that reads as a day word is that day, on the day it is read.
    expect(buildsADateOrTime('CAST(title AS timestamptz)', dated)).toBe(true)
    expect(buildsADateOrTime('title::date', dated)).toBe(true)
    expect(buildsADateOrTime('"title"::timestamp', dated)).toBe(true)
    expect(buildsADateOrTime('date(title)', dated)).toBe(true)
    expect(buildsADateOrTime('datetime(title)', dated)).toBe(true)
    expect(buildsADateOrTime('julianday(title)', dated)).toBe(true)
    expect(buildsADateOrTime('unixepoch(title)', dated)).toBe(true)
    expect(buildsADateOrTime("strftime('%Y', title)", dated)).toBe(true)
    expect(buildsADateOrTime('CAST(due_on AS date) - CAST(title AS date)', dated)).toBe(true)
  })

  test('a column nothing is known of may hold text', () => {
    expect(buildsADateOrTime('CAST(due_on AS TIMESTAMP)')).toBe(true)
    expect(buildsADateOrTime('date(created)')).toBe(true)
  })
})

describe('mayReadTheClock', () => {
  test('whatever reads the clock may read it', () => {
    ;[...CLOCK_KEYWORDS, ...CLOCK_FUNCTIONS.map((name) => `${name}()`)].forEach((read) => {
      expect(mayReadTheClock(`x = ${read}`)).toBe(true)
    })
  })

  test('so may an age, a day word in quotes, and a date function given no moment', () => {
    expect(mayReadTheClock('AGE(born)')).toBe(true)
    expect(mayReadTheClock("date('now')")).toBe(true)
    expect(mayReadTheClock("' today '::date")).toBe(true)
    expect(mayReadTheClock('julianday() - julianday(created)')).toBe(true)
    expect(mayReadTheClock("tag_count + CAST(strftime('%s') AS INTEGER)")).toBe(true)
    expect(mayReadTheClock('unixepoch ( )')).toBe(true)
    expect(mayReadTheClock("CAST('no' || 'w' AS timestamptz)")).toBe(true)
  })

  test('so may a day word with anything beside it inside the quotes', () => {
    expect(mayReadTheClock("CAST('today 04:05' AS timestamp)", dated)).toBe(true)
    expect(mayReadTheClock("'tomorrow 9am'::timestamptz", dated)).toBe(true)
    expect(mayReadTheClock("due_on > 'yesterday noon'", dated)).toBe(true)
    expect(mayReadTheClock("timestamp 'now'", dated)).toBe(true)
  })

  test('a word that only holds a day word is not one', () => {
    expect(mayReadTheClock("status = 'known'", dated)).toBe(false)
    expect(mayReadTheClock("label = 'todays'", dated)).toBe(false)
  })

  test('a formula over its own row’s values may not', () => {
    expect(mayReadTheClock('price * quantity')).toBe(false)
    expect(mayReadTheClock("strftime('%Y', created)", dated)).toBe(false)
    expect(mayReadTheClock('julianday(due_on) - julianday(created)', dated)).toBe(false)
    expect(mayReadTheClock("CASE WHEN status = 'done' THEN 1 ELSE 0 END")).toBe(false)
    expect(mayReadTheClock("UPPER(name) || ' (' || tag_count || ')'")).toBe(false)
  })
})
