/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { sqliteTransactionLike } from '../sql/dialect-ddl'
import { constraintsRebuildCause, earlyRebuildCause } from './rebuild-causes'
import type { Table } from '@/domain/models/app/tables'

const table = (id: number, name: string, ...fields: readonly object[]): Table =>
  ({ id, name, fields }) as unknown as Table

const column = (dataType: string) => ({ dataType, isNullable: 'YES', columnDefault: null })

describe('earlyRebuildCause', () => {
  const HOURS = { id: 1, name: 'hours', type: 'integer' }
  const TOTAL = {
    ...{ id: 2, name: 'total', type: 'formula' },
    ...{ formula: 'hours * 2', resultType: 'number' },
  }
  const before = table(1, 'invoices', HOURS, TOTAL)
  const causeOf = (edited: Table) =>
    earlyRebuildCause({
      ...{ tx: { dialect: 'postgres' }, table: edited, tablePrimaryKeyTypes: new Map() },
      existingColumns: new Map([
        ['id', column('integer')],
        ['hours', column('integer')],
        ['total', column('numeric')],
      ]),
      previousSchema: { tables: [before] },
    })

  test('nothing edited is no cause', () => {
    expect(causeOf(before)).toBeUndefined()
  })

  test('a new type for a field a formula reads is asked by the edit', () => {
    expect(causeOf(table(1, 'invoices', { ...HOURS, type: 'number' }, TOTAL))).toBe('edit')
  })
})

describe('constraintsRebuildCause', () => {
  const NAME = { id: 1, name: 'name', type: 'single-line-text' }
  const CITY = { id: 2, name: 'city', type: 'relationship', relatedTable: 'cities' }
  const CITY_NAME = {
    ...{ id: 3, name: 'city_name', type: 'lookup' },
    ...{ relationshipField: 'city', relatedField: 'name' },
  }
  const CLIENT = { id: 1, name: 'client', type: 'relationship', relatedTable: 'clients' }
  const invoices = table(2, 'invoices', CLIENT)
  const plain = table(1, 'clients', NAME, CITY)
  const viewBacked = table(1, 'clients', NAME, CITY, CITY_NAME)

  const causeOf = (previousClients: Table) => {
    const db = new Database(':memory:')
    db.run('CREATE TABLE clients_base (id INTEGER PRIMARY KEY, name TEXT)')
    db.run('CREATE VIEW clients AS SELECT * FROM clients_base')
    db.run('CREATE TABLE invoices (id INTEGER PRIMARY KEY, client INTEGER REFERENCES clients(id))')
    return Effect.runPromise(
      constraintsRebuildCause(
        {
          ...{ tx: sqliteTransactionLike(db), table: invoices, existingColumns: new Map() },
          previousSchema: { tables: [previousClients, invoices] },
          tablePrimaryKeyTypes: new Map(),
          tableUsesView: new Map([
            ['clients', true],
            ['invoices', false],
          ]),
        },
        { relation: 'invoices', pendingRenames: new Map() }
      )
    ).finally(() => db.close())
  }

  test('a linked table that this edit puts behind a view is a cause the edit asks for', async () => {
    expect(await causeOf(plain)).toBe('edit')
  })

  test('a key an earlier start left on the view is a repair', async () => {
    expect(await causeOf(viewBacked)).toBe('repair')
  })
})
