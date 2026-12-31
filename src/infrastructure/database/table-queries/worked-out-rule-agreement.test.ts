/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { SQLiteDialect } from 'drizzle-orm/sqlite-core'
import { readerContextOf } from '@/domain/models/app/tables/reader-row-rule-service'
import {
  evaluateRecordAgainstPredicate,
  projectPredicateToFilter,
} from '@/domain/models/app/tables/row-level-evaluator-service'
import { withHeldFields } from '@/domain/models/app/tables/row-rule-held-fields-service'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { mapFormulaResultTypeToDialect } from '@/infrastructure/database/sql/sql-type-mappings'
import { buildUserFilterConditions } from '@/infrastructure/database/table-queries/query-helpers/aggregation-helpers'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import type { RowLevelPredicate } from '@/domain/models/app/tables/permissions'
import type { SQL } from 'drizzle-orm'

/**
 * A rule on a worked out field is answered twice: by the database for a list,
 * and in memory for one record. Each field below holds the values its database
 * keeps, each rule value is asked of both on a real SQLite, and the two must
 * name the same rows.
 */

const clients = {
  name: 'clients',
  fields: [
    { name: 'title', type: 'single-line-text' },
    { name: 'credit', type: 'decimal' },
    { name: 'active', type: 'checkbox' },
    { name: 'since', type: 'date' },
    { name: 'seen', type: 'datetime' },
    { name: 'opens', type: 'time' },
  ],
}

const formula = (resultType: string | undefined, text = 'title') => ({
  name: 'worked_out',
  type: 'formula',
  formula: text,
  resultType,
})
const reads = (type: 'rollup' | 'lookup', relatedField: string, aggregation?: string) => ({
  name: 'worked_out',
  type,
  relationshipField: 'client',
  relatedField,
  aggregation,
})

type Stored = ReadonlyArray<string | number | bigint | null>

const NUMBERS: Stored = [750, 10.5, 0, -3, null]
const YES_OR_NO: Stored = [1, 0, null]
const DAYS: Stored = ['2026-03-01', '2026-03-02', null]
const INSTANTS: Stored = ['2026-03-01T00:00:00.000Z', '2026-03-01T12:00:00.000Z', null]
/** Whole numbers a database keeps digit for digit, and the driver does not. */
const LONG_NUMBERS: Stored = [
  9_007_199_254_740_991n,
  9_007_199_254_740_992n,
  9_007_199_254_740_993n,
  1.6e15,
  null,
]
/** What a formula may give SQLite that no reader is given, beside a number that is. */
const WITHOUT_END: Stored = [5, Infinity, -Infinity, null]
/** Days a formula moves outside the years 1 to 9999, and texts that write one. */
const FAR_DAYS: Stored = [
  '2026-03-01',
  '+010239-11-20T00:00:00.000Z',
  '-000165-11-03T00:00:00.000Z',
  '0000-03-15',
  '0000-03-15T09:30:00.000Z',
  '-0165-11-03',
  '0000-00-00',
  '0000-10-25',
  '1.0',
  null,
]
const TIMES: Stored = ['17:30:00', '17:30', '08:05:30', null]
const TEXTS: Stored = [
  '750',
  '750.0',
  'true',
  'TRUE',
  'false',
  '1',
  '0',
  '2026-03-01',
  'Paris',
  '',
  null,
]

/** What a text may hold that is a number, or a yes or no, and what looks like one. */
const READ_AS_ONE: Stored = [
  '750',
  '-3',
  '750.00',
  '10.5',
  '007',
  '1e3',
  ' 750 ',
  '0x10',
  'Infinity',
  'NaN',
  '',
  '.5',
  '5.',
  '1.2.3',
  '--3',
  'n/a',
  '0.99999999999999999999',
  '0.30000000000000004',
  'F',
  'no',
  '2026-03-01',
  '2026-03-01T12:00:00.000Z',
  '9'.repeat(255),
  '9'.repeat(256),
  'true',
  'TRUE',
  ' true ',
  'f',
  '1',
  '0',
  'yes',
  null,
]

interface Held {
  readonly field: Readonly<{ name: string; type: string }>
  /** The result type of its own column; absent when the list computes the value. */
  readonly column?: string
  readonly stored: Stored
}

/** What a formula computed as it is read may give, whatever type is written for it. */
const ANY_VALUE: Stored = [
  1,
  0,
  2,
  0.5,
  750,
  0.1 + 0.2,
  'true',
  '2',
  '750.00',
  1e21,
  '2026-03-01',
  null,
]

const formulaOf = (resultType: string | undefined, stored: Stored): Held => ({
  field: formula(resultType),
  column: resultType ?? 'text',
  stored,
})
/** A formula over a copied value: computed as it is read, so it has no column. */
const readFormulaOf = (resultType: string | undefined, stored: Stored): Held => ({
  field: formula(resultType, 'copied'),
  stored,
})
const rollupOf = (relatedField: string, aggregation: string, stored: Stored): Held => ({
  field: reads('rollup', relatedField, aggregation),
  stored,
})
const lookupOf = (relatedField: string, stored: Stored): Held => ({
  field: reads('lookup', relatedField),
  stored,
})

const FIELDS: ReadonlyArray<readonly [string, Held]> = [
  ['a formula of number', formulaOf('number', NUMBERS)],
  ['a formula of integer', formulaOf('integer', [750, 0, null])],
  ['a formula of boolean', formulaOf('boolean', YES_OR_NO)],
  ['a formula of date', formulaOf('date', DAYS)],
  ['a formula of date kept as an instant', formulaOf('date', INSTANTS)],
  ['a formula of datetime', formulaOf('datetime', INSTANTS)],
  ['a formula of text', formulaOf('text', TEXTS)],
  ['a formula of currency', formulaOf('currency', TEXTS)],
  ['a formula declaring no type', formulaOf(undefined, TEXTS)],
  ['a sum', rollupOf('credit', 'SUM', NUMBERS)],
  ['a count', rollupOf('title', 'COUNT', [0, 1, 750])],
  ['the latest day', rollupOf('since', 'MAX', DAYS)],
  ['the latest instant', rollupOf('seen', 'MAX', INSTANTS)],
  ['the last title', rollupOf('title', 'MAX', TEXTS)],
  ['a copied text', lookupOf('title', TEXTS)],
  ['a copied number', lookupOf('credit', NUMBERS)],
  ['a copied yes or no', lookupOf('active', YES_OR_NO)],
  ['a copied day', lookupOf('since', DAYS)],
  ['a copied instant', lookupOf('seen', INSTANTS)],
  ['a copied time', lookupOf('opens', TIMES)],
  ['the earliest time', rollupOf('opens', 'MIN', TIMES)],
  ['a number read through a link', readFormulaOf(undefined, NUMBERS)],
  ['a currency read through a link', readFormulaOf('currency', NUMBERS)],
  ['a yes or no read through a link', readFormulaOf(undefined, YES_OR_NO)],
  ['a text read through a link', readFormulaOf(undefined, ['Big', 'Paris', '2026-03-01', null])],
  ['texts read through a link', readFormulaOf(undefined, READ_AS_ONE)],
  ['any value read through a link', readFormulaOf(undefined, ANY_VALUE)],
  ['a day read through a link', readFormulaOf(undefined, DAYS)],
  ['a time read through a link', readFormulaOf(undefined, TIMES)],
  ['long whole numbers read through a link', readFormulaOf(undefined, LONG_NUMBERS)],
  ['long whole numbers kept as a text', formulaOf('text', LONG_NUMBERS)],
  ...[undefined, 'text', 'date', 'datetime'].map(
    (type) => [`far days read through a link as ${type}`, readFormulaOf(type, FAR_DAYS)] as const
  ),
  ['numbers without end read through a link', readFormulaOf(undefined, WITHOUT_END)],
  ['numbers without end read through a link as text', readFormulaOf('text', WITHOUT_END)],
  ['numbers without end read through a link as number', readFormulaOf('number', WITHOUT_END)],
  ['a time read through a link as text', readFormulaOf('text', TIMES)],
  ['prices kept as a declared text', formulaOf('text', ['750.00', '7.50', '750', null])],
  ['an instant read through a link', readFormulaOf(undefined, INSTANTS)],
  ...['number', 'currency', 'boolean', 'text', 'date', 'datetime'].flatMap((type) => [
    [`texts read through a link as ${type}`, readFormulaOf(type, READ_AS_ONE)] as const,
    [`any value read through a link as ${type}`, readFormulaOf(type, ANY_VALUE)] as const,
  ]),
  ['days read through a link as an instant', readFormulaOf('datetime', DAYS)],
  ['instants read through a link as a day', readFormulaOf('date', INSTANTS)],
  ['prices kept as a text', formulaOf('percentage', ['750.00', '7.50', '750', null])],
  ['prices kept with no type', formulaOf(undefined, ['750.00', '7.50', '750', null])],
  ['a declared text read through a link', readFormulaOf('text', TEXTS)],
]

const VALUES: readonly unknown[] = [
  750,
  1000,
  16,
  0.5,
  -3,
  '750',
  '750.00',
  10.5,
  0,
  '0',
  1,
  '1',
  true,
  false,
  'true',
  'TRUE',
  'False',
  'yes',
  'F',
  '007',
  '0750',
  ' .5',
  '7.5e2',
  '9007199254740991',
  '9007199254740992',
  '9007199254740993',
  '1600000000000000',
  '{red}',
  '["red"]',
  '0.3',
  0.3,
  'Paris',
  'n/a',
  '',
  'today',
  '17:30',
  '17:30:00',
  '8:05:30',
  '25:00',
  'now',
  '2026-03-01',
  '2026-3-1',
  '2026-02-30',
  '2026-03-01T00:00:00.000Z',
  '2026-03-01T12:00',
  '2026-03-01T13:00:00+01:00',
  '2026-03-01T23:30:00-05:00',
  '+010239-11-20T00:00:00.000Z',
  '-000165-11-03T00:00:00.000Z',
  '0000-03-15',
  '0000-3-15',
  '0000-00-00',
  '0000-10-25',
  '0000-03-15T09:30:00.000Z',
  '1.0',
  '$currentUser.attributes.limit',
  '$currentUser.attributes.paid',
  '$currentUser.attributes.since',
  '$currentUser.attributes.word',
]

/** The reader, with values set on her account: no check at start reads those. */
const facts = {
  ...readerContextOf({ userId: 'ines', role: 'member' }, new Map<string, readonly string[]>()),
  attributes: { limit: '750', paid: 'true', since: '2026-3-1', word: 'n/a' },
}

type Row = Readonly<Record<string, unknown>>

/** The rows of a table holding the field, and the names of those each reading keeps. */
const askedOf = ({ field, column, stored }: Held) => {
  const client = {
    name: 'client',
    type: 'relationship',
    relatedTable: 'clients',
    relationType: 'many-to-one',
  }
  const copied = {
    name: 'copied',
    type: 'lookup',
    relationshipField: 'client',
    relatedField: 'credit',
  }
  const orders = { name: 'orders', fields: [client, copied, field] }
  const context = withHeldFields(facts, orders, { tables: [orders, clients] })
  const db = new Database(':memory:')
  const type = column === undefined ? '' : mapFormulaResultTypeToDialect(column, 'sqlite')
  db.run(`CREATE TABLE held (id INTEGER PRIMARY KEY, kept ${type})`)
  stored.forEach((value) => db.run('INSERT INTO held (kept) VALUES (?)', [value]))
  // A rollup is computed by a view, whose column has no type of its own.
  const read = column === undefined ? 'COALESCE(kept, NULL)' : 'kept'
  db.run(`CREATE VIEW orders AS SELECT id, ${read} AS worked_out FROM held`)
  const rows = db.query('SELECT * FROM orders ORDER BY id').all() as readonly Row[]
  const listed = (rule: RowLevelPredicate): readonly unknown[] => {
    const leaf = projectPredicateToFilter(rule, context)
    if (leaf === undefined) return []
    const dialect = beyondOrganizations(dialectOf('sqlite'))
    const [clause] = buildUserFilterConditions(dialect, { and: [leaf] })
    const query = new SQLiteDialect().sqlToQuery(clause as SQL)
    const kept = db.query(`SELECT id FROM orders WHERE ${query.sql} ORDER BY id`)
    return (kept.all(...(query.params as string[])) as readonly Row[]).map((row) => row['id'])
  }
  const opened = (rule: RowLevelPredicate): readonly unknown[] =>
    rows.filter((row) => evaluateRecordAgainstPredicate(row, rule, context)).map((row) => row['id'])
  return (operator: string, value: unknown) => {
    const rule = { field: 'worked_out', operator, value } as RowLevelPredicate
    return { listed: listed(rule), opened: opened(rule) }
  }
}

describe('a rule on a worked out field reads the same in the list and on one record', () => {
  test.each(FIELDS)('%s', (_name, held) => {
    const ask = askedOf(held)
    const rules = [
      ...VALUES.flatMap((value) => ['eq', 'neq', 'in'].map((operator) => ({ operator, value }))),
      ...VALUES.map((value) => ({ operator: 'in', value: [value, held.stored[0]] })),
      { operator: 'in', value: [] },
    ]
    const answers = rules.map((rule) => ({ ...rule, ...ask(rule.operator, rule.value) }))
    expect(
      answers.filter(({ listed, opened }) => JSON.stringify(listed) !== JSON.stringify(opened))
    ).toEqual([])
    // Some rule keeps a row, so an answer read wrongly cannot pass by keeping none.
    expect(answers.some(({ listed }) => listed.length > 0)).toBe(true)
  })

  test.each([
    ['a sum', rollupOf('credit', 'SUM', NUMBERS), '750.00', { eq: [1], neq: [2, 3, 4] }],
    ['a number without end', readFormulaOf(undefined, WITHOUT_END), 750, { eq: [], neq: [1] }],
    [
      'a text that is no day',
      readFormulaOf(undefined, ['0000-00-00', '0000-10-25', 'red', null]),
      '0000-00-00',
      { eq: [1], neq: [2, 3] },
    ],
    ['one by a word', readFormulaOf(undefined, WITHOUT_END), 'Paris', { eq: [], neq: [1] }],
    ['a yes or no', formulaOf('boolean', YES_OR_NO), 'TRUE', { eq: [1], neq: [2] }],
    ['a yes or no by a number', formulaOf('boolean', YES_OR_NO), 1, { eq: [1], neq: [2] }],
    ['a yes or no by its text', formulaOf('boolean', YES_OR_NO), '0', { eq: [2], neq: [1] }],
    [
      'a number set on the account',
      lookupOf('credit', NUMBERS),
      '$currentUser.attributes.limit',
      { eq: [1], neq: [2, 3, 4] },
    ],
    [
      'a word set on the account',
      lookupOf('credit', NUMBERS),
      '$currentUser.attributes.word',
      { eq: [], neq: [] },
    ],
    ['a day', rollupOf('since', 'MAX', DAYS), '2026-3-1', { eq: [1], neq: [2] }],
    ['an instant', formulaOf('datetime', INSTANTS), '2026-03-01T12:00', { eq: [2], neq: [1] }],
    ['a text', formulaOf('currency', ['750', '10', null]), 750, { eq: [1], neq: [2] }],
    ['a copied time', lookupOf('opens', TIMES), '17:30', { eq: [1, 2], neq: [3] }],
    ['a time named by a word', lookupOf('opens', TIMES), 'noon', { eq: [], neq: [] }],
    [
      'a number read through a link',
      readFormulaOf(undefined, NUMBERS),
      750,
      { eq: [1], neq: [2, 3, 4] },
    ],
    [
      'a number in a text read through a link',
      readFormulaOf(undefined, [
        '750',
        '12',
        '750.00',
        '1e3',
        ' 750 ',
        '0x10',
        'Infinity',
        'NaN',
        '',
      ]),
      750,
      { eq: [1, 3], neq: [2] },
    ],
    [
      'a yes or no in a text read through a link',
      readFormulaOf(undefined, ['true', 'FALSE', '1', 'n/a', '750', '', null]),
      true,
      { eq: [1, 3], neq: [2] },
    ],
    [
      'the same named by a text',
      readFormulaOf(undefined, NUMBERS),
      '750',
      { eq: [1], neq: [2, 3, 4] },
    ],
    [
      'a code read through a link, named by a letter that is also a no',
      readFormulaOf(undefined, ['F', 'M', 0, null]),
      'F',
      { eq: [1], neq: [2, 3] },
    ],
    [
      'a price kept as a text',
      formulaOf('currency', ['750.00', '7.50', null]),
      750,
      { eq: [1], neq: [2] },
    ],
    [
      'a price kept with no type, named by a text',
      formulaOf(undefined, ['750.00', '7.50', null]),
      '750',
      { eq: [1], neq: [2] },
    ],
    [
      'a yes or no written over 1 and 0',
      readFormulaOf('boolean', [1, 0, 'true', 'n/a', null]),
      true,
      { eq: [1, 3], neq: [2] },
    ],
    [
      'a number written over a text',
      readFormulaOf('number', ['750.00', 'none', '12', null]),
      750,
      { eq: [1], neq: [3] },
    ],
    [
      'a time read through a link, named without its seconds',
      readFormulaOf(undefined, ['17:30:00', '08:00:00', null]),
      '17:30',
      { eq: [1], neq: [2] },
    ],
    [
      'a number read through a link, named with a zero before it',
      readFormulaOf(undefined, [750, 7.5, null]),
      '0750',
      { eq: [1], neq: [2] },
    ],
    [
      'a code, named with a zero before it',
      readFormulaOf(undefined, ['7', '007', null]),
      '007',
      { eq: [2], neq: [1] },
    ],
    [
      'a day read through a link, named without its zeros',
      readFormulaOf(undefined, DAYS),
      '2026-3-1',
      { eq: [1], neq: [2] },
    ],
    [
      'a price kept as a declared text',
      formulaOf('text', ['750.00', '7.50', null]),
      '750',
      { eq: [1], neq: [2] },
    ],
    [
      'a day named with a time, of no known kind',
      readFormulaOf(undefined, INSTANTS),
      '2026-03-01T12:00',
      { eq: [], neq: [] },
    ],
    [
      'a currency read through a link',
      readFormulaOf('currency', NUMBERS),
      '750',
      { eq: [1], neq: [2, 3, 4] },
    ],
    [
      'a text read through a link',
      readFormulaOf(undefined, ['Big', 'Small', null]),
      'Big',
      { eq: [1], neq: [2] },
    ],
    [
      'a yes or no read through a link',
      readFormulaOf(undefined, YES_OR_NO),
      true,
      { eq: [1], neq: [2] },
    ],
    ['a day named by a word', lookupOf('since', DAYS), 'today', { eq: [], neq: [] }],
    ['a number named by a word', formulaOf('number', NUMBERS), 'n/a', { eq: [], neq: [] }],
  ] as const)('%s keeps the rows expected', (_name, held, value, kept) => {
    const ask = askedOf(held)
    expect(ask('eq', value)).toEqual({ listed: [...kept.eq], opened: [...kept.eq] })
    expect(ask('neq', value)).toEqual({ listed: [...kept.neq], opened: [...kept.neq] })
  })
})
