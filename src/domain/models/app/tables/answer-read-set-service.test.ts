/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  readComparesWithTheClock,
  readSetClosureOf,
  readsTheClock,
  unkeepableReasonOf,
  type ReadSetApp,
  type ReadSetTable,
} from './answer-read-set-service'

const text = (name: string) => ({ name, type: 'single-line-text' })
const link = (name: string, relatedTable: string, extra: object = {}) => ({
  name,
  type: 'relationship',
  relatedTable,
  ...extra,
})

const companies: ReadSetTable = {
  name: 'companies',
  fields: [text('name'), link('region', 'regions')],
}
const regions: ReadSetTable = { name: 'regions', fields: [text('name')] }
const deals: ReadSetTable = {
  name: 'deals',
  fields: [
    text('name'),
    link('company', 'companies'),
    { name: 'company_name', type: 'lookup', relationshipField: 'company' },
  ],
}
const tasks: ReadSetTable = { name: 'tasks', fields: [text('title')] }
const app: ReadSetApp = { tables: [companies, regions, deals, tasks] }

const appWith = (...tables: readonly ReadSetTable[]): ReadSetApp => ({ tables })

describe('readSetClosureOf', () => {
  test('a table that links nothing is its own read set', () => {
    expect(readSetClosureOf(app, ['tasks'])).toEqual(['tasks'])
  })

  test('a linked table joins the read set, and the tables it links in turn', () => {
    expect(readSetClosureOf(app, ['deals'])).toEqual(['deals', 'companies', 'regions'])
  })

  test('the closure follows a link one way: the linked table does not read the linking one', () => {
    expect(readSetClosureOf(app, ['companies'])).toEqual(['companies', 'regions'])
  })

  test('a lookup read backwards through another table’s relationship names that table', () => {
    const orders: ReadSetTable = {
      name: 'orders',
      fields: [text('ref'), link('customer', 'customers')],
    }
    const customers: ReadSetTable = {
      name: 'customers',
      fields: [text('name'), { name: 'order_refs', type: 'lookup', relationshipField: 'customer' }],
    }
    expect(readSetClosureOf(appWith(orders, customers), ['customers'])).toEqual([
      'customers',
      'orders',
    ])
  })

  test('a rollup and a count read backwards name the table too', () => {
    const lines: ReadSetTable = { name: 'lines', fields: [link('invoice', 'invoices')] }
    for (const type of ['rollup', 'count']) {
      const invoices: ReadSetTable = {
        name: 'invoices',
        fields: [{ name: 'total', type, relationshipField: 'invoice' }],
      }
      expect(readSetClosureOf(appWith(lines, invoices), ['invoices'])).toEqual([
        'invoices',
        'lines',
      ])
    }
  })

  test('a table named by a row rule or a view joins the read set', () => {
    const projects: ReadSetTable = {
      name: 'projects',
      fields: [text('name')],
      rowLevelPermissions: { read: { when: { field: 'id', operator: 'in', value: 'members' } } },
    }
    const members: ReadSetTable = { name: 'members', fields: [text('name')] }
    expect(readSetClosureOf(appWith(projects, members), ['projects'])).toEqual([
      'projects',
      'members',
    ])
  })

  test('a cycle of links ends, each table once', () => {
    const a: ReadSetTable = { name: 'a', fields: [link('to_b', 'b')] }
    const b: ReadSetTable = { name: 'b', fields: [link('to_a', 'a')] }
    expect(readSetClosureOf(appWith(a, b), ['a'])).toEqual(['a', 'b'])
  })

  test('a table holding a foreign key reads the table the key names', () => {
    const tenants: ReadSetTable = { name: 'tenants', fields: [text('code')] }
    const invoices: ReadSetTable = {
      name: 'invoices',
      fields: [text('tenant_code'), text('number')],
      foreignKeys: [
        {
          name: 'fk_invoice_tenant',
          fields: ['tenant_code'],
          referencedTable: 'tenants',
          referencedFields: ['code'],
          onDelete: 'cascade',
        },
      ],
    }
    const billing = appWith(tenants, invoices)
    expect(readSetClosureOf(billing, ['invoices'])).toEqual(['invoices', 'tenants'])
    expect(readSetClosureOf(billing, ['tenants'])).toEqual(['tenants'])
  })

  test('a name the app does not declare is kept and has no neighbour', () => {
    expect(readSetClosureOf(app, ['ghosts', 'tasks', 'tasks'])).toEqual(['ghosts', 'tasks'])
  })
})

/** Why a table read on its own may not be kept. */
const reasonOf = (table: ReadSetTable) => unkeepableReasonOf(appWith(table), [table.name])

describe('unkeepableReasonOf', () => {
  test('a plain table and its plain links may be kept', () => {
    expect(unkeepableReasonOf(app, readSetClosureOf(app, ['deals']))).toBeUndefined()
  })

  test('a table the app does not declare is never kept', () => {
    expect(unkeepableReasonOf(app, ['ghosts'])).toBe('unknown-table')
  })

  test('rows of an outside database are never kept', () => {
    expect(reasonOf({ name: 't', fields: [text('a')], source: { connection: 'erp' } })).toBe(
      'outside-source'
    )
  })

  test('a table with a view computed by SQL, or refreshed, is never kept', () => {
    for (const view of [
      { id: 'v', query: 'SELECT 1' },
      { id: 'v', materialized: true },
      { id: 'v', refresh: {} },
    ]) {
      expect(reasonOf({ name: 't', fields: [text('a')], views: [view] })).toBe('computed-view')
    }
    expect(
      reasonOf({ name: 't', fields: [text('a')], views: [{ id: 'v', filters: [] }] })
    ).toBeUndefined()
  })

  test('a table showing a person is never kept: the user directory is written elsewhere', () => {
    for (const type of ['user', 'created-by', 'updated-by', 'deleted-by']) {
      expect(reasonOf({ name: 't', fields: [{ name: 'who', type }] })).toBe('people')
    }
  })

  test('an option that adds state of its own to an answer fails closed', () => {
    for (const option of ['readTracking', 'comments', 'cellColors', 'somethingNew']) {
      expect(reasonOf({ name: 't', fields: [text('a')], [option]: {} } as ReadSetTable)).toBe(
        'unfollowed-option'
      )
    }
    expect(
      reasonOf({
        name: 't',
        fields: [text('a')],
        permissions: { read: ['member'], share: ['member'] },
      })
    ).toBe('unfollowed-option')
  })

  test('a table whose rows carry a count of what each reader has not read is never kept', () => {
    const channels: ReadSetTable = { name: 'channels', fields: [text('name')] }
    for (const readState of [true, { as: 'unreadMessages' }]) {
      const messages: ReadSetTable = {
        name: 'messages',
        fields: [text('body'), link('channel', 'channels', { readState })],
      }
      const chat = appWith(channels, messages)
      expect(unkeepableReasonOf(chat, readSetClosureOf(chat, ['channels']))).toBe(
        'unfollowed-option'
      )
      // The table holding the link reads the counted one, so it is not kept either.
      expect(unkeepableReasonOf(chat, readSetClosureOf(chat, ['messages']))).toBe(
        'unfollowed-option'
      )
    }
    const plain = appWith(channels, {
      name: 'messages',
      fields: [text('body'), link('channel', 'channels', { readState: false })],
    })
    expect(unkeepableReasonOf(plain, readSetClosureOf(plain, ['channels']))).toBeUndefined()
  })

  test('a field kind outside the followed ones fails closed', () => {
    for (const type of [
      'single-attachment',
      'multiple-attachments',
      'button',
      'ai-summary',
      'sheet',
      'brand-new',
    ]) {
      expect(reasonOf({ name: 't', fields: [{ name: 'f', type }] })).toBe('unfollowed-field')
    }
  })

  test('a row rule or a view reading the clock is never kept', () => {
    const rule = { read: { when: { field: 'due_on', operator: 'lt', value: '$today' } } }
    expect(reasonOf({ name: 't', fields: [text('a')], rowLevelPermissions: rule })).toBe('clock')
    const view = { id: 'recent', filters: [{ field: 'at', operator: 'gt', value: '$now-1h' }] }
    expect(reasonOf({ name: 't', fields: [text('a')], views: [view] })).toBe('clock')
  })

  test('a business rule reading the clock is never kept: what it locks is judged at each read', () => {
    const rules = [{ lock: { when: { field: 'due_on', operator: 'lt', value: '$today' } } }]
    expect(reasonOf({ name: 't', fields: [text('a')], rules })).toBe('clock')
    const plain = [{ lock: { when: { field: 'status', operator: 'eq', value: 'signed' } } }]
    expect(reasonOf({ name: 't', fields: [text('a')], rules: plain })).toBeUndefined()
  })

  test('a default taken when the row is created is not a clock read of the answer', () => {
    expect(
      reasonOf({ name: 't', fields: [{ name: 'at', type: 'datetime', default: '$now' } as never] })
    ).toBeUndefined()
  })

  test('a formula stored with the row may read the clock; one computed at read time may not', () => {
    const saved = { name: 'age', type: 'formula', formula: 'NOW() - created' }
    expect(reasonOf({ name: 't', fields: [text('created'), saved] })).toBeUndefined()
    const readTime = { name: 'late', type: 'formula', formula: 'NOW() > due' }
    const due = { name: 'due', type: 'lookup', relationshipField: 'parent' }
    const self: ReadSetTable = { name: 't', fields: [link('parent', 't'), due, readTime] }
    expect(reasonOf(self)).toBe('clock')
    // Read-time as the database decides it: a linked field named anywhere in the text.
    const quoted = { name: 'note', type: 'formula', formula: "CONCAT('due: ', NOW())" }
    expect(reasonOf({ name: 't', fields: [link('parent', 't'), due, quoted] })).toBe('clock')
  })

  test('a read-time formula is never kept for any spelling of the clock, nor for a date it builds', () => {
    const due = { name: 'due', type: 'lookup', relationshipField: 'parent' }
    const reads = (formula: string) =>
      reasonOf({
        name: 't',
        fields: [
          link('parent', 't'),
          due,
          { name: 'f', type: 'formula', formula: `due || ${formula}` },
        ],
      })
    for (const formula of [
      'LOCALTIMESTAMP',
      'LOCALTIME',
      'TRANSACTION_TIMESTAMP()',
      'STATEMENT_TIMESTAMP()',
      'CLOCK_TIMESTAMP()',
      'TIMEOFDAY()',
      "CAST('no' || 'w' AS timestamptz)",
      "('to' || 'day')::date",
      "CAST(strftime('%s') AS INTEGER)",
      'julianday()',
    ]) {
      expect(reads(formula)).toBe('clock')
    }
    expect(reads("UPPER('x')")).toBeUndefined()
    expect(reads("CAST('2026-01-01' AS date)")).toBeUndefined()
  })

  test('a read-time formula converting a column that may hold text, or a day word with a time, is never kept', () => {
    const due = { name: 'due', type: 'lookup', relationshipField: 'parent' }
    const reads = (formula: string) =>
      reasonOf({
        name: 't',
        fields: [
          link('parent', 't'),
          due,
          text('title'),
          { name: 'due_on', type: 'date' },
          { name: 'amount', type: 'decimal' },
          { name: 'f', type: 'formula', formula: `due || ${formula}` },
        ],
      })
    for (const formula of [
      // A title that reads "now" is the moment it is read.
      'CAST(title AS timestamptz)',
      'title::date',
      'date(title)',
      'julianday(title)',
      "strftime('%Y', title)",
      // A lookup's value may be text too.
      'CAST(due AS date)',
      "CAST('today 04:05' AS timestamp)",
      "'tomorrow 9am'::timestamptz",
    ]) {
      expect(reads(formula)).toBe('clock')
    }
    // A date, a number and the row's own stamps answer the same on every day.
    expect(reads('CAST(due_on AS timestamp)')).toBeUndefined()
    expect(reads('date(Due_On)')).toBeUndefined()
    expect(reads('julianday(created_at) - julianday(due_on)')).toBeUndefined()
    expect(reads("strftime('%Y', due_on)")).toBeUndefined()
    expect(reads('CAST(amount AS integer)')).toBeUndefined()
  })

  test('the first refusal among the tables of a read set is the answer’s', () => {
    const outside: ReadSetTable = { name: 'erp_rows', fields: [text('a')], source: {} }
    const linked: ReadSetTable = { name: 'orders', fields: [link('row', 'erp_rows')] }
    const both = appWith(linked, outside)
    expect(unkeepableReasonOf(both, readSetClosureOf(both, ['orders']))).toBe('outside-source')
  })
})

describe('the clock', () => {
  test('a relative-date token or a clock read of the formula language reads the clock', () => {
    for (const read of [
      '$today',
      '$today-7d',
      '$now+1h',
      '$startOfMonth',
      'NOW()',
      'now ()',
      'CURRENT_DATE',
      'AGE(since)',
      "date('now')",
      "'today'::date",
    ]) {
      expect(readsTheClock(read)).toBe(true)
    }
    for (const read of ['nowhere', 'KNOW(x)', 'status = now_open', 'PAGE(x)', 'due today']) {
      expect(readsTheClock(read)).toBe(false)
    }
  })

  test('a value that is a day word is a read of the clock, as a database reads it', () => {
    for (const value of ['now', 'today', ' Tomorrow ', 'yesterday']) {
      expect(readsTheClock(value)).toBe(true)
    }
    expect(
      readComparesWithTheClock('filter={"field":"created_at","operator":"lessThan","value":"now"}')
    ).toBe(true)
    expect(readComparesWithTheClock('filter={"field":"stage","value":"nowhere"}')).toBe(false)
  })

  test('a read carrying a day or an instant is treated as a read of the clock', () => {
    expect(
      readComparesWithTheClock('{"field":"due_on","operator":"lessThan","value":"2026-11-27"}')
    ).toBe(true)
    expect(readComparesWithTheClock('value=2026-11-27T10:04:00.000Z')).toBe(true)
    expect(readComparesWithTheClock('/api/tables/deals/aggregate?aggregate=value:sum')).toBe(false)
    expect(readComparesWithTheClock('filter={"field":"ref","value":"2026-1127"}')).toBe(false)
  })
})
