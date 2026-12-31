/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { formulaFieldMap, translateFormula } from './translation-service'
import type { FormulaDialect } from './ast'

const FIELDS = formulaFieldMap([
  { sourceId: 'fldName', label: 'Name', name: 'name', type: 'single-line-text' },
  { sourceId: 'fldDue', label: 'Due', name: 'due', type: 'date' },
  { sourceId: 'fldStart', label: 'Start', name: 'start', type: 'datetime' },
  { sourceId: 'fldMade', label: 'Made', name: 'made', type: 'created-at' },
  { sourceId: 'fldNext', label: 'Next', name: 'next', type: 'formula', resultType: 'date' },
])

const translate = (dialect: FormulaDialect, source: string) =>
  translateFormula(dialect, source, FIELDS)

const DUE = 'CAST(due AS TEXT)'
const START = 'CAST(start AS TEXT)'

/**
 * Each translated row here gives the same values on SQLite and on PostgreSQL
 * (its server in another time zone and date style) over the same records.
 */
describe('date parts', () => {
  test.each([
    ['airtable', 'YEAR({Due})', `CAST(SUBSTR(${DUE}, 1, 4) AS INTEGER)`],
    ['airtable', 'MONTH({Due})', `CAST(SUBSTR(${DUE}, 6, 2) AS INTEGER)`],
    ['airtable', 'DAY({Start})', `CAST(SUBSTR(${START}, 9, 2) AS INTEGER)`],
    ['airtable', 'HOUR({Start})', `CAST(SUBSTR(${START}, 12, 2) AS INTEGER)`],
    ['airtable', 'MINUTE({Start})', `CAST(SUBSTR(${START}, 15, 2) AS INTEGER)`],
    ['airtable', 'SECOND({Start})', `CAST(SUBSTR(${START}, 18, 2) AS INTEGER)`],
    ['notion', 'year(prop("Due"))', `CAST(SUBSTR(${DUE}, 1, 4) AS INTEGER)`],
    ['notion', 'date(prop("Due"))', `CAST(SUBSTR(${DUE}, 9, 2) AS INTEGER)`],
  ] as const)('%s %s reads a slice of the ISO text', (dialect, source, formula) => {
    expect(translate(dialect, source)).toEqual({
      ok: true,
      formula,
      resultType: 'number',
      notes: [],
    })
  })

  test.each([
    ['airtable', 'YEAR(TODAY())', 'the clock'],
    ['airtable', 'YEAR({Made})', 'a creation time'],
    ['airtable', 'YEAR({Next})', 'a date out of another formula'],
    ['airtable', 'HOUR({Due})', 'a time a date does not hold'],
    ['notion', 'year(prop("Start"))', "a Notion date and time, read in the viewer's zone"],
  ] as const)('%s %s is refused: %s', (dialect, source) => {
    expect(translate(dialect, source)).toMatchObject({ ok: false, outcome: 'degraded' })
  })
})

describe('DATETIME_FORMAT', () => {
  test('cuts and joins the ISO text for a format written out', () => {
    expect(translate('airtable', 'DATETIME_FORMAT({Due}, "DD/MM/YYYY")')).toMatchObject({
      ok: true,
      formula: `(SUBSTR(${DUE}, 9, 2) || '/' || SUBSTR(${DUE}, 6, 2) || '/' || SUBSTR(${DUE}, 1, 4))`,
      resultType: 'text',
    })
    expect(translate('airtable', "DATETIME_FORMAT({Due}, 'YYMM')")).toMatchObject({
      formula: `(SUBSTR(${DUE}, 3, 2) || SUBSTR(${DUE}, 6, 2))`,
    })
  })

  test('prints a part without its leading zero, a month by its English name, a literal as text', () => {
    expect(translate('airtable', "DATETIME_FORMAT({Start}, 'H [h] M')")).toMatchObject({
      formula: `(CAST(CAST(SUBSTR(${START}, 12, 2) AS INTEGER) AS TEXT) || ' h ' || CAST(CAST(SUBSTR(${START}, 6, 2) AS INTEGER) AS TEXT))`,
    })
    const month = translate('airtable', "DATETIME_FORMAT({Due}, 'MMM')")
    expect(month).toMatchObject({ ok: true })
    expect(month.ok ? month.formula : '').toStartWith(
      `CASE SUBSTR(${DUE}, 6, 2) WHEN '01' THEN 'Jan' WHEN '02' THEN 'Feb'`
    )
  })

  test('joins as one piece, so a blank date leaves the surrounding text', () => {
    expect(translate('airtable', '"Le " & DATETIME_FORMAT({Due}, "YYYY")')).toMatchObject({
      formula: `'Le ' || COALESCE(SUBSTR(${DUE}, 1, 4), '')`,
    })
  })

  test.each([
    ['DATETIME_FORMAT({Due})', 'no format'],
    ['DATETIME_FORMAT({Due}, {Name})', 'a computed format'],
    ['DATETIME_FORMAT({Due}, "Do MMMM")', 'an ordinal'],
    ['DATETIME_FORMAT({Due}, "hh:mm A")', 'a twelve-hour clock'],
    ['DATETIME_FORMAT({Due}, "\\\\[DD\\\\]")', 'an escaped bracket'],
    ['DATETIME_FORMAT({Due}, "HH:mm")', 'a time over a date'],
    ['DATETIME_FORMAT(TODAY(), "YYYY")', 'the clock'],
  ])('%s is refused: %s', (source) => {
    expect(translate('airtable', source)).toMatchObject({ ok: false, outcome: 'degraded' })
  })
})
