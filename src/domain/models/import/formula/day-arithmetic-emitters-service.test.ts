/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { formulaFieldMap, translateFormula } from './translation-service'

const FIELDS = formulaFieldMap([
  { sourceId: 'fldRef', label: 'Reference', name: 'reference', type: 'single-line-text' },
  { sourceId: 'fldOrdered', label: 'Ordered', name: 'ordered', type: 'date' },
  { sourceId: 'fldDelivered', label: 'Delivered', name: 'delivered', type: 'date' },
  { sourceId: 'fldPicked', label: 'Picked', name: 'picked', type: 'datetime' },
  { sourceId: 'fldDropped', label: 'Dropped', name: 'dropped', type: 'datetime' },
  { sourceId: 'fldCount', label: 'Count', name: 'count_days', type: 'integer' },
])

const translate = (source: string) => translateFormula('airtable', source, FIELDS)

/**
 * Each translated row here gives the same values on SQLite and on PostgreSQL
 * (its sessions in Europe/Paris) over the same records.
 */
describe('day arithmetic, weekday and FIND', () => {
  test.each([
    ["DATETIME_DIFF({Delivered}, {Ordered}, 'days')", 'days_between(delivered, ordered)', 'number'],
    ["DATETIME_DIFF({Delivered}, {Ordered}, 'd')", 'days_between(delivered, ordered)', 'number'],
    [
      "DATETIME_DIFF({Delivered}, {Ordered}, 'weeks')",
      'days_between(delivered, ordered) / 7',
      'number',
    ],
    ["DATEADD({Ordered}, 3, 'days')", 'add_days(ordered, 3)', 'date'],
    ["DATEADD({Ordered}, 2, 'weeks')", 'add_days(ordered, 14)', 'date'],
    ["DATEADD({Ordered}, -1, 'w')", 'add_days(ordered, (-7))', 'date'],
    [
      "DATEADD({Ordered}, {Count}, 'weeks')",
      'add_days(ordered, CAST(FLOOR(count_days) AS INTEGER) * 7)',
      'date',
    ],
    ['WEEKDAY({Ordered})', "date_part_utc('dow', ordered)", 'number'],
    ['WEEKDAY({Picked})', "date_part_utc('dow', picked)", 'number'],
    ["WEEKDAY({Ordered}, 'Monday')", "MOD(date_part_utc('dow', ordered) + 6, 7)", 'number'],
    ["FIND('-', {Reference})", "strpos(reference, '-')", 'number'],
  ] as const)('%s → %s', (source, formula, resultType) => {
    expect(translate(source)).toEqual({ ok: true, formula, resultType, notes: [] })
  })

  test.each([
    ["DATETIME_DIFF({Delivered}, {Ordered}, 'months')", 'a month has no shared answer'],
    ["DATETIME_DIFF({Delivered}, {Ordered}, 'M')", 'a one-letter month'],
    ['DATETIME_DIFF({Delivered}, {Ordered})', 'seconds, the default unit'],
    ["DATETIME_DIFF({Dropped}, {Picked}, 'days')", 'elapsed time between two instants'],
    ["DATEADD({Ordered}, 1, 'years')", 'a year has no shared answer'],
    ["DATEADD({Picked}, 1, 'days')", 'Airtable keeps the time of a date and time'],
    ['WEEKNUM({Ordered})', 'Airtable weeks are not ISO 8601 weeks'],
    ["WEEKDAY({Ordered}, 'Tuesday')", 'a start day other than Sunday or Monday'],
    ["FIND('-', {Reference}, 4)", 'a start position'],
  ] as const)('%s keeps its values: %s', (source) => {
    expect(translate(source)).toMatchObject({ ok: false, outcome: 'degraded' })
  })
})
