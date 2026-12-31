/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { dayOfDateValue } from '@/domain/models/app/tables/date-write-values-validation'
import { instantOfDatetimeText } from '@/domain/models/app/tables/datetime-text-service'
import { toClockTime, toUtcInstant } from '@/domain/models/app/tables/empty-date-service'
import { secondsOfClockText } from '@/domain/models/app/tables/record-write-values-validation'
import { clockTimeOfText } from '@/domain/models/app/tables/time-text-service'
import {
  generateSqliteDateNormalisation,
  sqliteLegacyDateValuesQuery,
} from './sqlite-date-normalisation'
import type { Table } from '@/domain/models/app/tables'

const table = {
  id: 1,
  name: 'sessions',
  fields: [
    { id: 1, name: 'topic', type: 'single-line-text' },
    { id: 2, name: 'starts_at', type: 'datetime' },
    { id: 3, name: 'opens_at', type: 'time' },
  ],
} as unknown as Table

const stampTrigger = [
  'DROP TRIGGER IF EXISTS stamp',
  'CREATE TRIGGER stamp AFTER UPDATE ON sessions BEGIN UPDATE sessions SET stamped = 1 WHERE rowid = NEW.rowid; END',
]

/** A SQLite table holding each spelling an earlier version may have stored. */
const legacyTable = (rows: readonly (readonly [string | null, string | null])[]): Database => {
  const db = new Database(':memory:')
  db.run('CREATE TABLE sessions (starts_at TEXT, opens_at TEXT, stamped INTEGER DEFAULT 0)')
  rows.forEach(([startsAt, opensAt]) =>
    db.run('INSERT INTO sessions (starts_at, opens_at) VALUES (?, ?)', [startsAt, opensAt])
  )
  stampTrigger.forEach((statement) => db.run(statement))
  return db
}

const readRows = (db: Database) =>
  db.query('SELECT starts_at, opens_at, stamped FROM sessions ORDER BY rowid').all() as {
    starts_at: string | null
    opens_at: string | null
    stamped: number
  }[]

const hasLegacy = (db: Database): boolean =>
  Boolean(
    (db.query(sqliteLegacyDateValuesQuery('sessions', table)!).get() as { exists: number }).exists
  )

describe('SQLite datetime and time normalisation', () => {
  const written: readonly (readonly [string | null, string | null])[] = [
    ['2026-09-30T16:00:00+02:00', '9:30'],
    ['2026-09-30T23:30:00-02:00', '09:30'],
    ['2026-09-30 14:00:00', '8:05:30'],
    ['2026-09-30T14:00', '17:45:00'],
    ['2026-09-30T14:00:00.000Z', '25:99'],
    ['not a date', 'noon'],
    [null, null],
  ]

  test('every legacy value is rewritten as the write path now stores it, and nothing else moves', () => {
    const db = legacyTable(written)
    expect(hasLegacy(db)).toBe(true)
    generateSqliteDateNormalisation('sessions', table, stampTrigger).forEach((s) => db.run(s))
    expect(readRows(db).map(({ starts_at, opens_at }) => [starts_at, opens_at])).toEqual(
      written.map(([startsAt, opensAt]) => [
        startsAt === null ? null : toUtcInstant(startsAt),
        opensAt === null ? null : toClockTime(opensAt),
      ])
    )
    expect(hasLegacy(db)).toBe(false)
  })

  test('the rewrite does not restamp a row, and a clean table matches nothing', () => {
    const db = legacyTable(written)
    generateSqliteDateNormalisation('sessions', table, stampTrigger).forEach((s) => db.run(s))
    expect(readRows(db).every((row) => row.stamped === 0)).toBe(true)
    // The trigger is back once the rewrite is over.
    db.run("UPDATE sessions SET opens_at = '10:00:00' WHERE rowid = 1")
    expect(readRows(db)[0]?.stamped).toBe(1)
  })

  test('a table with no datetime or time field has nothing to rewrite or probe', () => {
    const plain = { ...table, fields: [table.fields[0]!] } as Table
    expect(generateSqliteDateNormalisation('sessions', plain, stampTrigger)).toEqual([])
    expect(sqliteLegacyDateValuesQuery('sessions', plain)).toBeUndefined()
  })
})

describe('SQLite datetime normalisation follows the write rule', () => {
  /** Values an earlier version may have stored, read or refused by the write rule. */
  const corpus = [
    '2026-03-01 10:00+02:00',
    '2026-03-01 24:00',
    '2026-03-01T24:00:00Z',
    '2026-03-01T24:00:00.000Z',
    '2026-03-01 24:00-01:00',
    '2026-03-01 24:30',
    '2026-03-01 24:00:00.5',
    '2026-03-01',
    '2026-03-01T10:00z',
    '2026-03-01T10:00 Z',
    '2026-03-01T10:00\t+02:00',
    ' 2026-03-01 10:00 ',
    '2026-03-01T10:00:59.999999999Z',
    '2026-12-31T23:59:59.9999Z',
    '2026-03-01T10:00:00.1234567891Z',
    '2026-03-01 10:00:00.5',
    '2026-02-30 10:00',
    '2027-02-29T10:00:00Z',
    '2026-04-31',
    '0000-01-01 10:00',
    '0000-01-01T10:00:00.000Z',
    '0001-01-01 00:30+01:00',
    '9999-12-31 24:00',
    '9999-12-31 23:00-02:00',
    '2026-03-01 25:00',
    '2026-03-01 10:61',
    '2026-03-01 10:00:60',
    '2026-03-01 1:00',
    'next tuesday',
    '2026-03-01t10:00',
    '2026-03-01 10:00+0200',
    '2026-03-01 24:30-05:30',
    '2026-03-01 24:15+00:15',
    '2026-03-01 24:00-05:30',
    '2026-03-01 24:00:00.0001',
    '2026-03-01 10:00:30.1235',
    '2026-03-01 10:00:30.0005',
    `2026-03-01T10:00${' '.repeat(60)}Z`,
  ]

  const rewritten = () => {
    const db = new Database(':memory:')
    db.run('CREATE TABLE sessions (starts_at TEXT, opens_at TEXT, stamped INTEGER DEFAULT 0)')
    corpus.forEach((value) => db.run('INSERT INTO sessions (starts_at) VALUES (?)', [value]))
    const before = hasLegacy(db)
    generateSqliteDateNormalisation('sessions', table, stampTrigger).forEach((s) => db.run(s))
    const stored = readRows(db).map((row) => row.starts_at)
    return { db, before, stored }
  }

  test('a value the rule keeps becomes the instant the rule reads, 24:00 the next day', () => {
    const { stored } = rewritten()
    corpus.forEach((value, index) => {
      const instant = instantOfDatetimeText(value)
      const now = stored[index]
      // Kept by the rule: rewritten as its instant, or left as stored when SQLite
      // cannot read that spelling; never written as another moment.
      if (instant !== undefined) expect([instant, value], value).toContain(String(now))
      // Refused by the rule: left exactly as stored, never rolled or moved.
      else expect(now, value).toBe(value)
    })
    expect(stored[corpus.indexOf('2026-03-01 24:00')]).toBe('2026-03-02T00:00:00.000Z')
    expect(stored[corpus.indexOf('2026-03-01T24:00:00.000Z')]).toBe('2026-03-02T00:00:00.000Z')
    expect(stored[corpus.indexOf('2026-03-01 10:00+02:00')]).toBe('2026-03-01T08:00:00.000Z')
    expect(stored[corpus.indexOf('2026-03-01 24:00-05:30')]).toBe('2026-03-02T05:30:00.000Z')
  })

  test('a fraction past the millisecond is left as stored, never rounded where the rule cuts', () => {
    const { stored } = rewritten()
    expect(stored[corpus.indexOf('2026-03-01 10:00:30.1235')]).toBe('2026-03-01 10:00:30.1235')
    expect(stored[corpus.indexOf('2026-12-31T23:59:59.9999Z')]).toBe('2026-12-31T23:59:59.9999Z')
  })

  test('a clock past 24:00 is refused from its text, whatever an offset does to its minutes', () => {
    const { stored } = rewritten()
    expect(stored[corpus.indexOf('2026-03-01 24:30-05:30')]).toBe('2026-03-01 24:30-05:30')
    expect(stored[corpus.indexOf('2026-03-01 24:15+00:15')]).toBe('2026-03-01 24:15+00:15')
    expect(stored[corpus.indexOf('2026-03-01 24:00:00.0001')]).toBe('2026-03-01 24:00:00.0001')
  })

  test('a value the rule refuses never sends a boot down the migration path again', () => {
    const { db, before } = rewritten()
    expect(before).toBe(true)
    expect(hasLegacy(db)).toBe(false)
    const refusedOnly = legacyTable([
      ['2026-02-30 10:00', null],
      ['0000-01-01 10:00', null],
      ['2026-03-01 24:30', null],
    ])
    expect(hasLegacy(refusedOnly)).toBe(false)
  })
})

/** Every combination of the parts, joined: a corpus with no randomness, the same on every run. */
const combinations = (parts: readonly (readonly string[])[]): readonly string[] =>
  parts.reduce<readonly string[]>(
    (joined, options) => joined.flatMap((head) => options.map((option) => `${head}${option}`)),
    ['']
  )

const timeTable = (values: readonly string[]): Database => {
  const db = new Database(':memory:')
  db.run('CREATE TABLE sessions (starts_at TEXT, opens_at TEXT, stamped INTEGER DEFAULT 0)')
  const insert = db.prepare('INSERT INTO sessions (opens_at) VALUES (?)')
  db.transaction(() => values.forEach((value) => insert.run(value)))()
  return db
}
const openingTimes = (db: Database): readonly unknown[] =>
  (db.query('SELECT opens_at FROM sessions ORDER BY rowid').all() as { opens_at: unknown }[]).map(
    (row) => row.opens_at
  )
const rewrite = (db: Database): number =>
  generateSqliteDateNormalisation('sessions', table, [])
    .map((statement) => db.run(statement).changes)
    .reduce((sum, changes) => sum + changes, 0)

describe('SQLite time normalisation follows the write rule', () => {
  /** Clock texts an earlier version may have stored as typed, kept or refused by the rule. */
  const corpus = [
    ...new Set([
      ...combinations([
        ['', ' ', '\t', '\n', '\u00a0', '\f'],
        ['0', '1', '8', '00', '08', '12', '19', '23', '24', '25', '99', '123', ''],
        [':'],
        ['00', '05', '59', '60', '5', '0', ''],
        [
          '',
          ':00',
          ':30',
          ':59',
          ':60',
          ':5',
          ':00.0',
          ':00.000',
          ':00.000000000',
          ':00.0000000000',
          ':30.5',
          ':30.500',
          ':30.120',
          ':30.123456',
          ':30.123456789',
          ':30.1234567890',
          ':30.',
          ':30.12a',
        ],
        ['', 'Z', '+02:00', ' +02:00', 'am', ' ', '\u00a0'],
      ]),
      'noon',
      '1030',
      '',
      ':30',
      '8',
    ]),
  ]

  test('every row becomes exactly what a write stores, or stays as stored', () => {
    const db = timeTable(corpus)
    expect(corpus.length).toBeGreaterThan(30_000)
    expect(hasLegacy(db)).toBe(true)
    rewrite(db)
    const after = openingTimes(db)
    const disagreements = corpus.filter(
      (value, index) => after[index] !== value && after[index] !== clockTimeOfText(value)
    )
    expect(disagreements).toEqual([])
    // The rewrite reaches every value the rule keeps in another spelling,
    // when only spaces, tabs and line breaks surround it.
    const reachable = corpus.filter((value) => {
      const stored = clockTimeOfText(value)
      return (
        stored !== undefined && stored !== value && /^[ \t\n\r]*[0-9][^\s]*[ \t\n\r]*$/.test(value)
      )
    })
    expect(reachable.length).toBeGreaterThan(2000)
    expect(reachable.filter((value) => after[corpus.indexOf(value)] === value)).toEqual([])
  })

  test('a second start rewrites nothing, and the probe then finds nothing', () => {
    const db = timeTable(corpus)
    rewrite(db)
    expect(hasLegacy(db)).toBe(false)
    const before = openingTimes(db)
    expect(rewrite(db)).toBe(0)
    expect(openingTimes(db)).toEqual(before)
  })

  test('padded, cut to the millisecond, 24:00 the end of the day; a refused value stays', () => {
    const values = [
      '8:05',
      '24:00',
      '24:00:00.000',
      '8:05:30.123456',
      '8:05:30.500',
      ' 9:30 ',
      '24:30',
      '24:05:00',
      '8:05:30Z',
      '8:05:30+02:00',
      '25:00',
      '10:61',
      '\u00a08:05',
    ]
    const db = timeTable(values)
    rewrite(db)
    expect(openingTimes(db)).toEqual([
      '08:05:00',
      '24:00:00',
      '24:00:00',
      '08:05:30.123',
      '08:05:30.5',
      '09:30:00',
      '24:30',
      '24:05:00',
      '8:05:30Z',
      '8:05:30+02:00',
      '25:00',
      '10:61',
      '\u00a08:05',
    ])
  })

  test('a table holding only refused times and stored times never sends a boot down the migration path', () => {
    const db = timeTable([
      '24:30',
      '24:05:00',
      '8:05:30Z',
      '25:00',
      '08:05:00',
      '24:00:00',
      '08:05:30.5',
    ])
    expect(hasLegacy(db)).toBe(false)
  })
})

const recipes = {
  id: 2,
  name: 'recipes',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' },
    { id: 2, name: 'prep_time', type: 'duration' },
  ],
} as unknown as Table

const recipeStamp = [
  'DROP TRIGGER IF EXISTS stamp',
  'CREATE TRIGGER stamp AFTER UPDATE ON recipes BEGIN UPDATE recipes SET stamped = 1 WHERE rowid = NEW.rowid; END',
]

const recipeRows = (db: Database) =>
  db.query('SELECT prep_time, stamped FROM recipes ORDER BY rowid').all() as {
    prep_time: string | number | null
    stamped: number
  }[]
const recipeLegacyLeft = (db: Database): boolean =>
  Boolean(
    (db.query(sqliteLegacyDateValuesQuery('recipes', recipes)!).get() as { exists: number }).exists
  )
const rewriteRecipes = (db: Database) =>
  generateSqliteDateNormalisation('recipes', recipes, recipeStamp).forEach((s) => db.run(s))

describe('SQLite duration normalisation', () => {
  const stored: readonly (string | number | null)[] = [
    '1:30',
    '0:45:30',
    '120:05',
    '01:30:00',
    5400,
    'soon',
    '1:75',
    '1:30:60',
    ':30',
    '1h30',
    '5400',
    null,
  ]
  const recipeTable = (): Database => {
    const db = new Database(':memory:')
    db.run('CREATE TABLE recipes (prep_time INTEGER, stamped INTEGER DEFAULT 0)')
    stored.forEach((value) => db.run('INSERT INTO recipes (prep_time) VALUES (?)', [value]))
    recipeStamp.forEach((statement) => db.run(statement))
    return db
  }
  test('clock text becomes the seconds the write path reads it as, and other text stays', () => {
    const db = recipeTable()
    expect(recipeLegacyLeft(db)).toBe(true)
    rewriteRecipes(db)
    expect(recipeRows(db).map((row) => row.prep_time)).toEqual(
      stored.map((value) =>
        typeof value === 'string' && value.includes(':')
          ? (secondsOfClockText(value) ?? value)
          : value === '5400'
            ? 5400
            : value
      )
    )
    expect(recipeRows(db).every((row) => row.stamped === 0)).toBe(true)
  })

  test('a second run rewrites nothing, and the probe finds nothing left', () => {
    const db = recipeTable()
    rewriteRecipes(db)
    expect(recipeLegacyLeft(db)).toBe(false)
    const before = recipeRows(db)
    rewriteRecipes(db)
    expect(recipeRows(db)).toEqual(before)
  })
})

const diaryDays = (values: readonly string[]): Database => {
  const db = new Database(':memory:')
  db.run('CREATE TABLE entries (note TEXT, visited_on, logged_at TEXT)')
  const insert = db.prepare('INSERT INTO entries (visited_on) VALUES (?)')
  db.transaction(() => values.forEach((value) => insert.run(value)))()
  return db
}

/** The day the date rule reads, in UTC: the day every reader showed before the upgrade. */
const ruleDay = (value: string): string | undefined => {
  const day = dayOfDateValue({ name: 'visited_on', type: 'date' }, value, 'UTC')
  return day === 'refused' ? undefined : day
}

const storedDays = (db: Database) =>
  (
    db.query('SELECT visited_on FROM entries ORDER BY rowid').all() as { visited_on: unknown }[]
  ).map((row) => row.visited_on)

describe('SQLite date normalisation', () => {
  const diary = {
    id: 1,
    name: 'entries',
    fields: [
      { id: 1, name: 'note', type: 'single-line-text' },
      { id: 2, name: 'visited_on', type: 'date' },
      { id: 3, name: 'logged_at', type: 'datetime' },
    ],
  } as unknown as Table

  const stored: readonly (string | number | null)[] = [
    '2026-09-24T22:30:00.000Z',
    '2026-09-25T08:00:00+12:00',
    '2026-09-24 21:00:00',
    '2026-09-24',
    'next Tuesday',
    '2026-09-24 notes',
    2_461_308,
    null,
  ]
  const diaryTable = (): Database => {
    const db = new Database(':memory:')
    db.run('CREATE TABLE entries (note TEXT, visited_on, logged_at TEXT)')
    stored.forEach((value) =>
      db.run('INSERT INTO entries (note, visited_on, logged_at) VALUES (?, ?, ?)', [
        typeof value === 'string' ? value : 'kept',
        value,
        '2026-09-24T22:30:00.000Z',
      ])
    )
    return db
  }
  const rewrite = (db: Database) =>
    generateSqliteDateNormalisation('entries', diary, []).forEach((statement) => db.run(statement))
  const legacyLeft = (db: Database): boolean =>
    Boolean(
      (db.query(sqliteLegacyDateValuesQuery('entries', diary)!).get() as { exists: number }).exists
    )

  test('an instant in a date column becomes its UTC day; a day and text naming no moment stay', () => {
    const db = diaryTable()
    expect(legacyLeft(db)).toBe(true)
    rewrite(db)
    expect(storedDays(db)).toEqual([
      '2026-09-24',
      '2026-09-24',
      '2026-09-24',
      '2026-09-24',
      'next Tuesday',
      '2026-09-24 notes',
      2_461_308,
      null,
    ])
  })

  /** Dates an earlier version may have stored with a time, kept or refused by the date rule. */
  const corpus = [
    ...new Set([
      ...combinations([
        [
          '2026-03-01',
          '2026-02-30',
          '2027-02-29',
          '2028-02-29',
          '2026-04-31',
          '2026-13-01',
          '0000-01-01',
          '0001-01-01',
          '2026-12-31',
          '9999-12-31',
        ],
        ['T', ' ', 't'],
        ['00', '10', '23', '24', '25', '1'],
        [':'],
        ['00', '30', '60'],
        ['', ':00', ':59', ':60', ':5', ':59.9', ':59.999', ':59.9999', ':00.000', ':59.', '.5'],
        [
          '',
          'Z',
          'z',
          '+02:00',
          '-02:00',
          '+00:00',
          '+14:00',
          '+15:00',
          '+23:59',
          '-12:30',
          '+0200',
          '+02',
          ' Z',
          '\tZ',
          '  +02:00',
          'Z ',
          'Zx',
          '+02:60',
        ],
      ]),
      ' 2026-03-01T10:00Z',
      `2026-03-01T10:00${' '.repeat(60)}Z`,
      '2026-03-01',
      'next tuesday',
      '2026-09-24 notes',
    ]),
  ]
  test('every row becomes the UTC day the date rule reads, or stays as stored', () => {
    const db = diaryDays(corpus)
    expect(corpus.length).toBeGreaterThan(100_000)
    rewrite(db)
    const after = storedDays(db)
    const disagreements = corpus.filter(
      (value, index) => after[index] !== value && after[index] !== ruleDay(value)
    )
    expect(disagreements).toEqual([])
    expect(corpus.filter((value, index) => after[index] !== value).length).toBeGreaterThan(4000)
  })

  test('a second start rewrites nothing, and the probe then finds nothing', () => {
    const db = diaryDays(corpus)
    rewrite(db)
    expect(legacyLeft(db)).toBe(false)
    const before = storedDays(db)
    rewrite(db)
    expect(storedDays(db)).toEqual(before)
  })

  test('a day its month does not have, 24:00 and the year zero stay as stored; an instant is its UTC day', () => {
    const values = [
      '2026-03-01T23:30:00Z',
      '2026-02-30 10:00',
      '2026-02-31T10:00Z',
      '2027-02-29 10:00',
      '2026-03-01 24:00',
      '2026-03-01 24:30',
      '0000-01-01 10:00',
      '0001-01-01T00:30+01:00',
      '9999-12-31T23:00-02:00',
      '2026-12-31T23:59:59.9999',
    ]
    const db = diaryDays(values)
    rewrite(db)
    expect(storedDays(db)).toEqual(['2026-03-01', ...values.slice(1)])
    expect(legacyLeft(diaryDays(values.slice(1)))).toBe(false)
  })

  test('spaces, tabs and line breaks around a legacy date are trimmed as the rule trims them', () => {
    const values = [
      ' 2026-03-01T23:30:00Z',
      '\t2026-03-01 10:00\n',
      '\r\n2026-03-01T22:00-03:00 ',
      `2026-03-01T10:00Z${' '.repeat(60)}`,
      '\f2026-03-01 10:00',
      ' 2026-03-01 10:00',
      ' 2026-03-01 ',
    ]
    const db = diaryDays(values)
    rewrite(db)
    expect(storedDays(db)).toEqual([
      '2026-03-01',
      '2026-03-01',
      '2026-03-02',
      '2026-03-01',
      '\f2026-03-01 10:00',
      ' 2026-03-01 10:00',
      ' 2026-03-01 ',
    ])
    expect(legacyLeft(db)).toBe(false)
  })

  test('a datetime and any other column are never touched, and a second run finds nothing', () => {
    const db = diaryTable()
    rewrite(db)
    const others = db.query('SELECT note, logged_at FROM entries').all() as {
      note: string
      logged_at: string
    }[]
    expect(others.every((row) => row.logged_at === '2026-09-24T22:30:00.000Z')).toBe(true)
    expect(others[0]?.note).toBe('2026-09-24T22:30:00.000Z')
    expect(legacyLeft(db)).toBe(false)
  })
})
