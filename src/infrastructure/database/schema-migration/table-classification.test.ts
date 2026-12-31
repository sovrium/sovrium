/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import {
  classifyPhysicalTables,
  expectedPhysicalTableNames,
  formatPopulatedDropRefusal,
  storedTableIdentityFor,
  formatRowCount,
  isCommandSearchIndexTable,
  isFts5ShadowTable,
  sqliteDropOrder,
} from './table-classification'
import type { Table } from '@/domain/models/app/tables'

const programmes = {
  id: 1,
  name: 'programmes',
  fields: [{ id: 1, name: 'nom', type: 'single-line-text' }],
} as unknown as Table

const correspondances = {
  id: 2,
  name: 'correspondances',
  fields: [
    {
      id: 1,
      name: 'programme',
      type: 'relationship',
      relatedTable: 'programmes',
      relationType: 'many-to-one',
    },
    {
      id: 2,
      name: 'name_target',
      type: 'lookup',
      relationshipField: 'programme',
      relatedField: 'nom',
    },
  ],
} as unknown as Table

const intervenants = {
  id: 3,
  name: 'intervenants',
  fields: [
    {
      id: 1,
      name: 'programmes',
      type: 'relationship',
      relatedTable: 'programmes',
      relationType: 'many-to-many',
    },
  ],
} as unknown as Table

describe('expectedPhysicalTableNames', () => {
  test('names every config table, the base of each view-backed one and each junction', () => {
    const names = expectedPhysicalTableNames([programmes, correspondances, intervenants])
    expect([...names].toSorted()).toEqual([
      'correspondances',
      'correspondances_base',
      'intervenants',
      'intervenants_programmes',
      'programmes',
      'programmes_intervenants',
    ])
  })

  test('a plain table has no base relation', () => {
    expect(expectedPhysicalTableNames([programmes]).has('programmes_base')).toBe(false)
  })
})

/** A many-to-many field `name` to the table `related`. */
const manyToMany = (name: string, related: string) => ({
  id: 4,
  name,
  type: 'relationship',
  relatedTable: related,
  relationType: 'many-to-many',
})

describe('classifyPhysicalTables', () => {
  test('keeps the base and junction tables behind config tables', () => {
    const { keep, obsolete } = classifyPhysicalTables(
      ['programmes', 'correspondances_base', 'intervenants', 'intervenants_programmes'],
      [programmes, correspondances, intervenants]
    )
    expect(keep).toEqual([
      'programmes',
      'correspondances_base',
      'intervenants',
      'intervenants_programmes',
    ])
    expect(obsolete).toEqual([])
  })

  test('keeps a link table PostgreSQL lists under the first 63 characters of its name', () => {
    const accounts = {
      id: 4,
      name: 'customer_relationship_accounts',
      fields: [
        manyToMany('primary_marketing_contact', 'programmes'),
        manyToMany('secondary_marketing_contact', 'programmes'),
      ],
    } as unknown as Table
    const stored = 'customer_relationship_accounts_programmes_primary_marketing_contact'.slice(
      0,
      63
    )
    const { obsolete } = classifyPhysicalTables(
      ['programmes', 'customer_relationship_accounts', stored],
      [programmes, accounts]
    )
    expect(obsolete).toEqual([])
  })

  test('reports a table the config no longer declares as obsolete', () => {
    const { obsolete } = classifyPhysicalTables(['programmes', 'archived_campaigns'], [programmes])
    expect(obsolete).toEqual(['archived_campaigns'])
  })

  test('keeps <name>_base while <name> is declared, even once it is plain again', () => {
    const plainAgain = { ...correspondances, fields: [correspondances.fields[0]] } as Table
    const { keep } = classifyPhysicalTables(['correspondances_base'], [programmes, plainAgain])
    expect(keep).toEqual(['correspondances_base'])
  })

  test('the _base suffix alone protects nothing: its owner must be declared', () => {
    const { obsolete } = classifyPhysicalTables(['archive_base', '_base'], [programmes])
    expect(obsolete).toEqual(['archive_base', '_base'])
  })

  test('a config table literally named x_base is kept as a config table', () => {
    const literal = { ...programmes, name: 'ledger_base' } as Table
    const { keep, obsolete } = classifyPhysicalTables(['ledger_base', 'ledger'], [literal])
    expect(keep).toEqual(['ledger_base'])
    expect(obsolete).toEqual(['ledger'])
  })

  test('the base of a REMOVED view-backed table is obsolete with it', () => {
    const { obsolete } = classifyPhysicalTables(['correspondances_base'], [programmes])
    expect(obsolete).toEqual(['correspondances_base'])
  })
})

describe('formatPopulatedDropRefusal', () => {
  test('names the table, its rows and the one-shot consent', () => {
    const message = formatPopulatedDropRefusal('archived_campaigns', 3)
    expect(message).toMatch(/archived_campaigns[\s\S]*3 rows[\s\S]*--allow-destructive/)
  })

  test('tells a renamed table which id keeps it', () => {
    expect(formatPopulatedDropRefusal('orders', 1, 1)).toContain('declare it with `id: 1`')
    expect(formatPopulatedDropRefusal('orders', 1, 'catalog')).toContain("`id: 'catalog'`")
    expect(formatPopulatedDropRefusal('orders', 1)).toContain('the `id` it was stored under')
  })

  test('points a link table at the tables at its ends, never at an id of its own', () => {
    const message = formatPopulatedDropRefusal('orders_clients', 2, {
      linkOf: ['orders', 'clients'],
    })
    expect(message).toContain('links of the many-to-many relationship between orders and clients')
    expect(message).not.toContain('If a table in the config is orders_clients')
    expect(message).toContain('--allow-destructive')
  })

  test('says "1 row", not "1 rows"', () => {
    expect(formatRowCount(1)).toBe('1 row')
    expect(formatRowCount(0)).toBe('0 rows')
  })
})

describe('isCommandSearchIndexTable', () => {
  test('the palette search index and its shadow tables are engine-owned', () => {
    expect(isCommandSearchIndexTable('fts__contacts')).toBe(true)
    expect(isCommandSearchIndexTable('fts__contacts_data')).toBe(true)
    expect(isCommandSearchIndexTable('contacts')).toBe(false)
    expect(isCommandSearchIndexTable('fts_contacts')).toBe(false)
  })

  test('no config table can claim the reserved prefix', () => {
    // A config table literally named `fts__notes` is stored as `fts_notes`.
    expect(isCommandSearchIndexTable(sanitizeTableName('fts__notes'))).toBe(false)
  })
})

describe('storedTableIdentityFor', () => {
  const previous = {
    tables: [
      { id: 1, name: 'Open Orders' },
      { id: 'catalog', name: 'products' },
    ],
  }

  test('finds the stored id by the derived database name', () => {
    expect(storedTableIdentityFor('open_orders', previous)).toBe(1)
    expect(storedTableIdentityFor('products', previous)).toBe('catalog')
  })

  test('finds a view-backed table through its base relation', () => {
    expect(storedTableIdentityFor('products_base', previous)).toBe('catalog')
  })

  test('recognises a many-to-many link table in either direction', () => {
    const withLink = {
      tables: [
        { id: 2, name: 'clients', fields: [] },
        {
          id: 1,
          name: 'orders',
          fields: [{ name: 'clients', relationType: 'many-to-many', relatedTable: 'clients' }],
        },
      ],
    }
    expect(storedTableIdentityFor('orders_clients', withLink)).toEqual({
      linkOf: ['orders', 'clients'],
    })
    expect(storedTableIdentityFor('clients_orders', withLink)).toEqual({
      linkOf: ['orders', 'clients'],
    })
  })

  test('answers undefined without a snapshot or a match', () => {
    expect(storedTableIdentityFor('orders', undefined)).toBeUndefined()
    expect(storedTableIdentityFor('orders', previous)).toBeUndefined()
  })
})

describe('sqliteDropOrder', () => {
  const virtual = ['fts__notes']
  const shadows = ['data', 'idx', 'content', 'docsize', 'config'].map((s) => `fts__notes_${s}`)

  test('recognises the five FTS5 shadow tables of a virtual table, and nothing else', () => {
    const set = new Set(virtual)
    shadows.forEach((name) => expect(isFts5ShadowTable(name, set)).toBe(true))
    expect(isFts5ShadowTable('fts__notes', set)).toBe(false)
    expect(isFts5ShadowTable('fts__notes:keys', set)).toBe(false)
    expect(isFts5ShadowTable('archive_data', set)).toBe(false)
    expect(isFts5ShadowTable('fts__notes_data', new Set())).toBe(false)
  })

  test('puts virtual tables first, drops their shadows, keeps the rest in order', () => {
    expect(
      sqliteDropOrder(['legacy', ...shadows, 'fts__notes:keys', 'fts__notes', 'old'], virtual)
    ).toEqual(['fts__notes', 'legacy', 'fts__notes:keys', 'old'])
  })

  test('never lists the shadow of a virtual table that is kept', () => {
    expect(sqliteDropOrder(['legacy', 'fts__notes_data'], virtual)).toEqual(['legacy'])
  })

  test('is the identity without virtual tables (PostgreSQL)', () => {
    expect(sqliteDropOrder(['b', 'a_data', 'c'], [])).toEqual(['b', 'a_data', 'c'])
  })

  test('drops, in that order, every table of a VACUUM INTO copy whose shadows come first', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'sovrium-drop-order-'))
    try {
      const live = new Database(':memory:')
      live.run(`CREATE TABLE legacy (id INTEGER PRIMARY KEY, label TEXT)`)
      live.run(`CREATE VIRTUAL TABLE fts__notes USING fts5(title)`)
      live.run(`INSERT INTO fts__notes (title) VALUES ('Quarterly review')`)
      const path = join(scratch, 'restored.db')
      live.run(`VACUUM INTO '${path}'`)
      live.close()

      const restored = new Database(path)
      const names = (where: string): readonly string[] =>
        (
          restored.query(`SELECT name FROM sqlite_master WHERE ${where} ORDER BY rowid`).all() as {
            name: string
          }[]
        ).map((row) => row.name)
      const catalog = names(`type = 'table'`)
      // The copy's own order: the shadow tables come BEFORE their virtual table.
      expect(catalog.indexOf('fts__notes_data')).toBeLessThan(catalog.indexOf('fts__notes'))

      const virtualTables = names(`sql LIKE 'CREATE VIRTUAL TABLE%'`)
      sqliteDropOrder(catalog, virtualTables).forEach((name) =>
        restored.run(`DROP TABLE "${name}"`)
      )
      expect(names(`type = 'table'`)).toEqual([])
      restored.close()
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  })
})
