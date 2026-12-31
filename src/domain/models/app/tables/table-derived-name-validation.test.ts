/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  deriveFieldLinkTableName,
  deriveLinkTableName,
  derivedRelationsOf,
  validateDistinctDerivedTableNames,
} from './table-derived-name-validation'

describe('validateDistinctDerivedTableNames', () => {
  test('accepts names that derive different tables', () => {
    expect(
      validateDistinctDerivedTableNames([{ name: 'Open Deals' }, { name: 'Closed Deals' }])
    ).toBeUndefined()
  })

  test('leaves identical names to the plain uniqueness check', () => {
    expect(
      validateDistinctDerivedTableNames([{ name: 'orders' }, { name: 'orders' }])
    ).toBeUndefined()
  })

  test('names both tables and the database table they share', () => {
    expect(
      validateDistinctDerivedTableNames([{ name: 'Open Deals' }, { name: 'open_deals' }])
    ).toBe(
      'Tables "Open Deals" and "open_deals" are both stored as the database table "open_deals": rename one of them'
    )
  })

  test('catches a hyphen, capitals and runs of separators', () => {
    expect(
      validateDistinctDerivedTableNames([
        { name: 'clients' },
        { name: 'open-deals' },
        { name: 'Open  Deals' },
      ])
    ).toContain('"open-deals" and "Open  Deals"')
    expect(validateDistinctDerivedTableNames([{ name: 'Cl --' }, { name: 'cl' }])).toContain(
      'database table "cl"'
    )
  })
})

const manyToMany = (relatedTable: string) => ({
  type: 'relationship',
  relationType: 'many-to-many',
  relatedTable,
})
const link = (_id: number, name: string, relatedTable: string) => ({
  name,
  fields: [manyToMany(relatedTable)],
})
const plain = (name: string) => ({ name, fields: [] })

describe('derived names the engine or a link table already takes', () => {
  test('a table stored under a name the engine serves is refused, naming both', () => {
    for (const name of ['User Access', 'user_access', 'Design System Specimens']) {
      const message = validateDistinctDerivedTableNames([plain(name)])
      expect(message).toContain(`"${name}"`)
      expect(message).toContain('a name the engine serves itself')
    }
    expect(validateDistinctDerivedTableNames([plain('User Accounts')])).toBeUndefined()
  })

  test('two links between different pairs deriving one link table are refused', () => {
    const message = validateDistinctDerivedTableNames([
      link(1, 'project', 'task_owners'),
      plain('task_owners'),
      link(3, 'project_task', 'owners'),
      plain('owners'),
    ])
    expect(message).toContain('"project_task_owners"')
    for (const name of ['project', 'task_owners', 'project_task', 'owners']) {
      expect(message).toContain(`"${name}"`)
    }
  })

  test('a link table taking the name of a declared table is refused', () => {
    const message = validateDistinctDerivedTableNames([
      link(1, 'orders', 'clients'),
      plain('clients'),
      plain('orders_clients'),
    ])
    expect(message).toContain('"orders_clients"')
    expect(message).toContain('"orders"')
  })

  test('two links between the same pair are accepted, each keeping its own link table', () => {
    expect(
      validateDistinctDerivedTableNames([
        {
          name: 'orders',
          fields: [
            link(1, 'orders', 'clients').fields[0]!,
            link(1, 'orders', 'clients').fields[0]!,
          ],
        },
        plain('clients'),
        plain('order_notes'),
      ])
    ).toBeUndefined()
    expect(deriveLinkTableName('Report Requests', 'clients')).toBe('report_requests_clients')
  })
})

/** The `orders` table declaring `views`. */
const orders = (
  views: ReadonlyArray<{ readonly id: string | number; readonly query?: string }>
) => ({
  name: 'orders',
  views,
})

describe("the database views a table's views become", () => {
  test('a view id equal to the name a table is stored as is refused, naming both', () => {
    expect(
      validateDistinctDerivedTableNames([{ name: 'Archive' }, orders([{ id: 'archive' }])])
    ).toBe(
      'The view "archive" of the table "orders" is stored under the name the table "Archive" is stored as: rename one of them'
    )
  })

  test('two tables declaring the same view id are refused', () => {
    expect(
      validateDistinctDerivedTableNames([
        orders([{ id: 'open' }]),
        { name: 'invoices', views: [{ id: 'open' }] },
      ])
    ).toBe(
      'The tables "orders" and "invoices" both declare a view stored as the database view "open": rename one of them'
    )
  })

  test('a view id a link table or the engine takes is refused', () => {
    expect(
      validateDistinctDerivedTableNames([
        {
          name: 'orders',
          fields: [{ type: 'relationship', relationType: 'many-to-many', relatedTable: 'clients' }],
        },
        { name: 'clients', views: [{ id: 'orders_clients' }] },
      ])
    ).toContain('stores its links in: rename the view')
    expect(validateDistinctDerivedTableNames([orders([{ id: 'user_access' }])])).toContain(
      'a name the engine serves itself'
    )
  })

  test('a numeric view id stores no database view, so it collides with nothing', () => {
    expect(
      validateDistinctDerivedTableNames([
        orders([{ id: 1 }]),
        { name: 'invoices', views: [{ id: 1 }] },
      ])
    ).toBeUndefined()
  })

  test('a keyword id or a kebab id beside a snake table name is accepted', () => {
    expect(
      validateDistinctDerivedTableNames([
        { name: 'open_orders' },
        orders([{ id: 'all' }, { id: 'open-orders' }]),
      ])
    ).toBeUndefined()
  })
})

/** A many-to-many field named `name`, as a config declares it. */
const namedManyToMany = (name: string, relatedTable: string) => ({
  name,
  ...manyToMany(relatedTable),
})

/** `articles` with one many-to-many field to `sources` per name given. */
const articlesLinking = (...fieldNames: readonly string[]) => ({
  name: 'articles',
  fields: fieldNames.map((fieldName) => namedManyToMany(fieldName, 'sources')),
})

describe('two many-to-many fields that point at the same table', () => {
  test('each stores its links in a table named after the field, which no declared table may take', () => {
    const message = validateDistinctDerivedTableNames([
      articlesLinking('source', 'featured'),
      plain('sources'),
      plain('articles_sources_featured'),
    ])
    expect(message).toContain('"articles_sources_featured"')
    expect(message).toContain('"articles"')
  })

  test('a single many-to-many field keeps the link table named after the two tables', () => {
    expect(
      validateDistinctDerivedTableNames([
        articlesLinking('source'),
        plain('sources'),
        plain('articles_sources_featured'),
      ])
    ).toBeUndefined()
    expect(
      validateDistinctDerivedTableNames([
        articlesLinking('source'),
        plain('sources'),
        plain('articles_sources'),
      ])
    ).toContain('"articles_sources"')
  })

  test('a view stored under the link table of one of the two fields is refused', () => {
    expect(
      validateDistinctDerivedTableNames([
        articlesLinking('source', 'featured'),
        { name: 'sources', views: [{ id: 'articles_sources_source' }] },
      ])
    ).toContain('rename the view')
  })

  test('two link tables that PostgreSQL would cut to the same 63 characters are refused', () => {
    const message = validateDistinctDerivedTableNames([
      {
        name: 'quarterly_board_meeting_minutes',
        fields: [
          namedManyToMany('approved_by_vote', 'regional_operating_committees'),
          namedManyToMany('approved_by_consensus', 'regional_operating_committees'),
        ],
      },
      plain('regional_operating_committees'),
    ])
    expect(message).toContain('approved_by_vote')
    expect(message).toContain('approved_by_consensus')
  })
})

describe('deriveFieldLinkTableName', () => {
  test('the only many-to-many to a table keeps the name of the two tables', () => {
    expect(
      deriveFieldLinkTableName(articlesLinking('source'), {
        name: 'source',
        relatedTable: 'sources',
      })
    ).toBe('articles_sources')
  })

  test('two or more to one table each take the field name, a link elsewhere does not count', () => {
    const table = {
      name: 'Articles',
      fields: [
        ...articlesLinking('source', 'Featured Item').fields,
        namedManyToMany('authors', 'people'),
      ],
    }
    expect(
      deriveFieldLinkTableName(table, { name: 'Featured Item', relatedTable: 'sources' })
    ).toBe('articles_sources_featured_item')
    expect(deriveFieldLinkTableName(table, { name: 'authors', relatedTable: 'people' })).toBe(
      'articles_people'
    )
  })
})

describe('derived names the engine keeps its own data under', () => {
  test('the audit log names are the author’s: the engine keeps its trail in its own namespace', () => {
    for (const name of [
      'audit_log',
      'Audit Log',
      'AUDIT_LOG',
      'audit_log_action_idx',
      'audit_log_pkey',
    ]) {
      expect(validateDistinctDerivedTableNames([plain('leads'), plain(name)])).toBeUndefined()
    }
  })

  test('a link table or a view stored as audit_log is the author’s too', () => {
    expect(
      validateDistinctDerivedTableNames([link(1, 'audit', 'log'), plain('log')])
    ).toBeUndefined()
    expect(
      validateDistinctDerivedTableNames([{ name: 'leads', views: [{ id: 'Audit_Log' }] }])
    ).toBeUndefined()
  })

  test('a name only SQLite holds for the engine is left to the warning', () => {
    expect(validateDistinctDerivedTableNames([plain('account_userid_idx')])).toBeUndefined()
    expect(validateDistinctDerivedTableNames([plain('sqlite_stat9')])).toBeUndefined()
  })
})

describe('derivedRelationsOf', () => {
  test('names every table, link table and stored view the tables derive', () => {
    expect(
      derivedRelationsOf([
        link(1, 'Orders', 'clients'),
        { name: 'clients', views: [{ id: 'active' }, { id: 7 }] },
      ])
    ).toEqual([
      {
        stored: 'orders',
        storedAs: 'Table "Orders" is stored as "orders"',
        rename: 'Rename the table.',
      },
      {
        stored: 'clients',
        storedAs: 'Table "clients" is stored as "clients"',
        rename: 'Rename the table.',
      },
      {
        stored: 'orders_clients',
        storedAs: 'The many-to-many link "Orders" → "clients" stores its links in "orders_clients"',
        rename: 'Rename one of the tables.',
      },
      {
        stored: 'active',
        storedAs: 'The view "active" of the table "clients" is stored as "active"',
        rename: 'Rename the view.',
      },
    ])
  })
})
