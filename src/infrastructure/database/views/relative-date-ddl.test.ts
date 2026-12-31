/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { relativeDateDdlCondition, viewConditionDdl } from './relative-date-ddl'

const fieldOf = (type: string | undefined) => (type === undefined ? undefined : { type })
const sqlite = (fieldType: string | undefined) => ({
  dialect: 'sqlite' as const,
  field: fieldOf(fieldType),
})
const postgres = (fieldType: string | undefined, zone?: string) => ({
  dialect: 'postgres' as const,
  field: fieldOf(fieldType),
  zone,
})

describe('relativeDateDdlCondition', () => {
  test('a condition holding no relative date is left to the literal compiler', () => {
    const condition = { operator: 'equals', value: '2026-10-09' }
    expect(relativeDateDdlCondition('"d"', condition, sqlite('date'))).toBeUndefined()
    expect(relativeDateDdlCondition('"d"', { operator: 'isEmpty' }, sqlite('date'))).toBeUndefined()
  })

  test('on SQLite a day token reads the database clock, never the text', () => {
    expect(
      relativeDateDdlCondition(
        '"d"',
        { operator: 'lessThanOrEqual', value: '$today' },
        sqlite('date')
      )
    ).toBe(`"d" <= date('now')`)
    expect(
      relativeDateDdlCondition(
        '"d"',
        { operator: 'greaterThan', value: '$today-2w' },
        sqlite('date')
      )
    ).toBe(`"d" > date('now', '-14 days')`)
    expect(
      relativeDateDdlCondition(
        '"d"',
        { operator: 'equals', value: '$startOfNextMonth' },
        sqlite('date')
      )
    ).toBe(`"d" = date('now', 'start of month', '+1 month')`)
  })

  test('on SQLite an instant token is in the stored datetime form, a day on a date column', () => {
    const lastHour = { operator: 'greaterThanOrEqual', value: '$now-1h' }
    expect(relativeDateDdlCondition('"t"', lastHour, sqlite('datetime'))).toBe(
      `"t" >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-3600 seconds')`
    )
    expect(relativeDateDdlCondition('"d"', lastHour, sqlite('date'))).toBe(
      `"d" >= date('now', '-3600 seconds')`
    )
  })

  test('on PostgreSQL a token is the UTC date or timestamp, typed as the column', () => {
    expect(
      relativeDateDdlCondition(
        '"d"',
        { operator: 'lessThanOrEqual', value: '$today+7d' },
        postgres('date')
      )
    ).toBe(`"d" <= ((CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date + 7)`)
    expect(
      relativeDateDdlCondition(
        '"d"',
        { operator: 'greaterThanOrEqual', value: '$startOfMonth' },
        postgres('date')
      )
    ).toBe(`"d" >= date_trunc('month', (CURRENT_TIMESTAMP AT TIME ZONE 'UTC'))::date`)
    expect(
      relativeDateDdlCondition(
        '"t"',
        { operator: 'greaterThan', value: '$now-1h' },
        postgres('datetime')
      )
    ).toBe(`"t" > (CURRENT_TIMESTAMP + interval '-3600 seconds')`)
  })

  test('on PostgreSQL the day is read in the instance zone, and on a moment it starts at that midnight', () => {
    const today = { operator: 'greaterThanOrEqual', value: '$today' }
    expect(relativeDateDdlCondition('"d"', today, postgres('date', 'Europe/Paris'))).toBe(
      `"d" >= (CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Paris')::date`
    )
    expect(relativeDateDdlCondition('"t"', today, postgres('created-at', 'Europe/Paris'))).toBe(
      `"t" >= (((CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Paris')::date)::timestamp AT TIME ZONE 'Europe/Paris')`
    )
    expect(
      relativeDateDdlCondition(
        '"t"',
        { operator: 'greaterThan', value: '$now-1h' },
        postgres('datetime', 'Europe/Paris')
      )
    ).toBe(`"t" > (CURRENT_TIMESTAMP + interval '-3600 seconds')`)
  })

  test('on PostgreSQL a formula computing a moment compares as an instant, not as text', () => {
    const field = { type: 'formula', resultType: 'datetime' }
    expect(
      relativeDateDdlCondition(
        '"f"',
        { operator: 'lessThan', value: '$now' },
        { dialect: 'postgres', field }
      )
    ).toBe(`"f" < CURRENT_TIMESTAMP`)
  })

  test('on SQLite the copy keeps the UTC day whatever the zone', () => {
    expect(
      relativeDateDdlCondition(
        '"d"',
        { operator: 'equals', value: '$today' },
        { dialect: 'sqlite', field: { type: 'date' }, zone: 'Europe/Paris' }
      )
    ).toBe(`"d" = date('now')`)
  })

  test('on PostgreSQL a column of another type compares as text, so no type refuses it', () => {
    expect(
      relativeDateDdlCondition(
        '"label"',
        { operator: 'equals', value: '$today' },
        postgres('single-line-text')
      )
    ).toBe(
      `CAST("label" AS TEXT) = to_char((CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD')`
    )
  })

  test('between reads each bound, a token or a literal', () => {
    const window = { operator: 'between', value: ['$today', '2026-12-31'] }
    expect(relativeDateDdlCondition('"d"', window, sqlite('date'))).toBe(
      `"d" BETWEEN date('now') AND '2026-12-31'`
    )
  })

  test('a value outside the grammar, or a token under another operator, matches no row', () => {
    expect(
      relativeDateDdlCondition('"d"', { operator: 'lessThan', value: '$today+1m' }, sqlite('date'))
    ).toBe('1 = 0')
    expect(
      relativeDateDdlCondition(
        '"d"',
        { operator: 'between', value: ['$today', '$startOfYear'] },
        postgres('date')
      )
    ).toBe('1 = 0')
    expect(
      relativeDateDdlCondition('"d"', { operator: 'contains', value: '$today' }, sqlite('date'))
    ).toBe('1 = 0')
  })

  test('on a real SQLite database, the stored copy lists the rows of the day it is queried', () => {
    const db = new Database(':memory:')
    db.run('CREATE TABLE articles (title TEXT, public_on TEXT, checked_at TEXT)')
    db.run(
      `INSERT INTO articles VALUES ('past', '2020-01-15', '2020-01-15T10:00:00.000Z'),
        ('future', '2099-12-31', '2099-12-31T10:00:00.000Z')`
    )
    const published = relativeDateDdlCondition(
      'public_on',
      { operator: 'lessThanOrEqual', value: '$today' },
      sqlite('date')
    )
    const recent = relativeDateDdlCondition(
      'checked_at',
      { operator: 'greaterThanOrEqual', value: '$now-1h' },
      sqlite('datetime')
    )
    db.run(`CREATE VIEW published AS SELECT title FROM articles WHERE ${published}`)
    db.run(`CREATE VIEW recent AS SELECT title FROM articles WHERE ${recent}`)
    expect(db.query('SELECT title FROM published').all()).toEqual([{ title: 'past' }])
    expect(db.query('SELECT title FROM recent').all()).toEqual([{ title: 'future' }])
    db.close()
  })
})

describe('a value outside the grammar under every operator', () => {
  const operators = [
    'greaterThan',
    'greaterThanOrEqual',
    'lessThan',
    'lessThanOrEqual',
    'equals',
    'notEquals',
    'contains',
  ]

  test('compiles to no row on both engines, alone or in a list', () => {
    for (const dialect of ['sqlite', 'postgres'] as const) {
      for (const operator of operators) {
        expect(
          relativeDateDdlCondition(
            '"d"',
            { operator, value: '$today+1m' },
            { dialect, field: { type: 'date' } }
          ),
          `${dialect} ${operator}`
        ).toBe('1 = 0')
      }
      for (const operator of ['in', 'notIn', 'between']) {
        expect(
          relativeDateDdlCondition(
            '"d"',
            { operator, value: ['$today', '$today+1m'] },
            { dialect, field: { type: 'date' } }
          ),
          `${dialect} ${operator}`
        ).toBe('1 = 0')
      }
    }
  })
})

describe('a zone that is a fixed offset', () => {
  test('is an INTERVAL, which PostgreSQL reads east of Greenwich, never a POSIX zone', () => {
    const today = { operator: 'greaterThanOrEqual', value: '$today' }
    expect(relativeDateDdlCondition('"d"', today, postgres('date', '+01:00'))).toBe(
      `"d" >= (CURRENT_TIMESTAMP AT TIME ZONE INTERVAL '+01:00')::date`
    )
    expect(relativeDateDdlCondition('"d"', today, postgres('date', '-0530'))).toBe(
      `"d" >= (CURRENT_TIMESTAMP AT TIME ZONE INTERVAL '-05:30')::date`
    )
    expect(relativeDateDdlCondition('"d"', today, postgres('date', '+14'))).toBe(
      `"d" >= (CURRENT_TIMESTAMP AT TIME ZONE INTERVAL '+14:00')::date`
    )
  })

  test('a named zone stays a quoted literal, its quotes doubled', () => {
    const today = { operator: 'equals', value: '$today' }
    expect(relativeDateDdlCondition('"d"', today, postgres('date', "Bad'Zone"))).toBe(
      `"d" = (CURRENT_TIMESTAMP AT TIME ZONE 'Bad''Zone')::date`
    )
  })
})

/** A condition `field >= $today`. */
const fromToday = (field: string) => ({ field, operator: 'greaterThanOrEqual', value: '$today' })

describe('viewConditionDdl on a lookup', () => {
  const orders = {
    name: 'orders',
    fields: [
      { name: 'customer', type: 'relationship', relatedTable: 'customers' },
      {
        name: 'tags',
        type: 'relationship',
        relatedTable: 'customers',
        relationType: 'many-to-many',
      },
      {
        name: 'customer_since',
        type: 'lookup',
        relationshipField: 'customer',
        relatedField: 'joined_at',
      },
      { name: 'tag_dates', type: 'lookup', relationshipField: 'tags', relatedField: 'joined_at' },
    ],
  }
  const customers = { name: 'customers', fields: [{ name: 'joined_at', type: 'datetime' }] }
  const scope = {
    dialect: 'postgres' as const,
    fields: orders.fields,
    allTables: [orders, customers],
    zone: 'Europe/Paris',
  }

  test('through a link to one record, reads as the related moment: the zone midnight', () => {
    expect(viewConditionDdl('"customer_since"', fromToday('customer_since'), scope)).toBe(
      `"customer_since" >= (((CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Paris')::date)::timestamp AT TIME ZONE 'Europe/Paris')`
    )
  })

  test('through a link to many, its values joined as text compare as text', () => {
    expect(viewConditionDdl('"tag_dates"', fromToday('tag_dates'), scope)).toBe(
      `CAST("tag_dates" AS TEXT) >= to_char((CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Paris')::date, 'YYYY-MM-DD')`
    )
  })

  test('without the app tables, a lookup compares as text, as before', () => {
    const { allTables: _omitted, ...bare } = scope
    expect(viewConditionDdl('"customer_since"', fromToday('customer_since'), bare)).toStartWith(
      'CAST("customer_since" AS TEXT)'
    )
  })
})
