/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  planTableRenames,
  planTableRenameStatements,
  planViewTopology,
  planViewTopologyStatements,
} from './table-operations'
import type { LiveCatalogue } from './table-classification'
import type { Table } from '@/domain/models/app/tables'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

const plain = {
  id: 2,
  name: 'correspondances',
  fields: [{ id: 1, name: 'label', type: 'single-line-text' }],
} as unknown as Table

const viewBacked = {
  ...plain,
  fields: [
    ...plain.fields,
    {
      id: 3,
      name: 'name_target',
      type: 'lookup',
      relationshipField: 'programme',
      relatedField: 'nom_registre',
    },
  ],
} as unknown as Table

/** The live catalogue the planners read: PostgreSQL unless a case names SQLite. */
const live = (
  tables: readonly string[],
  views: readonly string[] = [],
  dialect: DatabaseDialect = 'postgres'
): LiveCatalogue => ({
  tables: new Set(tables),
  views: new Set(views),
  dialect,
})

describe('planViewTopologyStatements', () => {
  test('plain -> view-backed: the populated table is RENAMED to its base, never dropped', () => {
    expect(planViewTopologyStatements([viewBacked], live(['correspondances']))).toEqual([
      'ALTER TABLE correspondances RENAME TO correspondances_base',
    ])
  })

  test('view-backed, unchanged topology: only the view is dropped, to be rebuilt later', () => {
    expect(
      planViewTopologyStatements([viewBacked], live(['correspondances_base'], ['correspondances']))
    ).toEqual(['DROP VIEW IF EXISTS correspondances CASCADE'])
  })

  test('view-backed with its view already gone: nothing to do', () => {
    expect(planViewTopologyStatements([viewBacked], live(['correspondances_base']))).toEqual([])
  })

  test('view-backed -> plain: the view goes, then the base table takes the name back', () => {
    expect(
      planViewTopologyStatements([plain], live(['correspondances_base'], ['correspondances']))
    ).toEqual([
      'DROP VIEW IF EXISTS correspondances CASCADE',
      'ALTER TABLE correspondances_base RENAME TO correspondances',
    ])
  })

  test('a plain table that already exists is left alone', () => {
    expect(planViewTopologyStatements([plain], live(['correspondances']))).toEqual([])
  })

  test('never renames onto a name that is already a table', () => {
    // Both relations exist: some earlier state nobody can read the intent of.
    // Renaming would collide; the view step refuses loudly instead.
    expect(
      planViewTopologyStatements([viewBacked], live(['correspondances', 'correspondances_base']))
    ).toEqual([])
    expect(
      planViewTopologyStatements([plain], live(['correspondances', 'correspondances_base']))
    ).toEqual([])
  })

  test('SQLite has no CASCADE on DROP VIEW', () => {
    expect(
      planViewTopologyStatements(
        [viewBacked],
        live(['correspondances_base'], ['correspondances'], 'sqlite')
      )
    ).toEqual(['DROP VIEW IF EXISTS correspondances'])
  })
})

describe('planViewTopology', () => {
  test('plain -> view-backed: one step naming the rename from the table to its base', () => {
    expect(planViewTopology([viewBacked], live(['correspondances']))).toEqual([
      {
        table: 'correspondances',
        rename: { from: 'correspondances', to: 'correspondances_base' },
        statements: ['ALTER TABLE correspondances RENAME TO correspondances_base'],
      },
    ])
  })

  test('view-backed -> plain: the view drop comes before the rename back', () => {
    expect(planViewTopology([plain], live(['correspondances_base'], ['correspondances']))).toEqual([
      {
        table: 'correspondances',
        rename: { from: 'correspondances_base', to: 'correspondances' },
        statements: [
          'DROP VIEW IF EXISTS correspondances CASCADE',
          'ALTER TABLE correspondances_base RENAME TO correspondances',
        ],
      },
    ])
  })

  test('an unchanged view-backed table only clears its view, with no rename', () => {
    expect(
      planViewTopology([viewBacked], live(['correspondances_base'], ['correspondances']))
    ).toEqual([
      { table: 'correspondances', statements: ['DROP VIEW IF EXISTS correspondances CASCADE'] },
    ])
  })

  test('its statements are exactly what Step 5.5 runs', () => {
    const existing = live(['correspondances_base'], ['correspondances'])
    expect(planViewTopology([plain], existing).flatMap((step) => step.statements)).toEqual([
      ...planViewTopologyStatements([plain], existing),
    ])
  })
})

describe('planTableRenameStatements', () => {
  test('renames by the derived database names, never the config names', () => {
    expect(
      planTableRenameStatements(
        new Map([['Open Orders', 'report-requests']]),
        live(['open_orders'])
      )
    ).toEqual(['ALTER TABLE open_orders RENAME TO report_requests'])
  })

  test('a legal name made of SQL words cannot rewrite the statement', () => {
    const [statement] = planTableRenameStatements(
      new Map([['orders DROP COLUMN amount --', 'notes']]),
      live(['orders_drop_column_amount'])
    )
    expect(statement).toBe('ALTER TABLE orders_drop_column_amount RENAME TO notes')
    expect(statement).not.toContain('--')
  })

  test('emits nothing when both names derive the same table', () => {
    expect(planTableRenameStatements(new Map([['Orders', 'orders']]), live(['orders']))).toEqual([])
  })

  test('moves the base of a view-backed table, after dropping its view', () => {
    expect(
      planTableRenameStatements(
        new Map([['correspondances', 'mappings']]),
        live(['correspondances_base'], ['correspondances'])
      )
    ).toEqual([
      'DROP VIEW IF EXISTS correspondances CASCADE',
      'ALTER TABLE correspondances_base RENAME TO mappings_base',
    ])
  })

  test('emits nothing for a table that does not exist', () => {
    expect(planTableRenameStatements(new Map([['orders', 'notes']]), live([]))).toEqual([])
  })
})

describe('planTableRenames', () => {
  test('names the relation that holds the rows before and after, for the dry run', () => {
    expect(planTableRenames(new Map([['Open Orders', 'notes']]), live(['open_orders']))).toEqual([
      {
        oldName: 'Open Orders',
        newName: 'notes',
        from: 'open_orders',
        to: 'notes',
        statements: ['ALTER TABLE open_orders RENAME TO notes'],
      },
    ])
  })

  test('a view-backed table moves its base and names the view it drops', () => {
    const [step] = planTableRenames(
      new Map([['correspondances', 'mappings']]),
      live(['correspondances_base'], ['correspondances'])
    )
    expect(step).toMatchObject({
      from: 'correspondances_base',
      to: 'mappings_base',
      droppedView: 'correspondances',
    })
  })
})

/** `orders` declaring a many-to-many to `clients`, under the names given. */
const linked = (ordersName: string, clientsName: string): readonly Table[] =>
  [
    { id: 2, name: clientsName, fields: [{ id: 1, name: 'company', type: 'single-line-text' }] },
    {
      id: 1,
      name: ordersName,
      fields: [
        {
          id: 2,
          name: 'clients',
          type: 'relationship',
          relatedTable: clientsName,
          relationType: 'many-to-many',
        },
      ],
    },
  ] as unknown as readonly Table[]

describe('planTableRenames — many-to-many link tables', () => {
  test('renaming the source carries the link table, its key column and constraint names (postgres)', () => {
    const steps = planTableRenames(
      new Map([['orders', 'report_requests']]),
      live(['orders', 'clients', 'orders_clients']),
      linked('report_requests', 'clients')
    )
    expect(steps.map((step) => step.statements)).toEqual([
      ['ALTER TABLE orders RENAME TO report_requests'],
      [
        'ALTER TABLE orders_clients RENAME TO report_requests_clients',
        'ALTER TABLE report_requests_clients RENAME COLUMN order_id TO report_request_id',
        'ALTER TABLE report_requests_clients RENAME CONSTRAINT orders_clients_pkey TO report_requests_clients_pkey',
        'ALTER TABLE report_requests_clients RENAME CONSTRAINT orders_clients_order_id_fkey TO report_requests_clients_report_request_id_fkey',
        'ALTER TABLE report_requests_clients RENAME CONSTRAINT orders_clients_client_id_fkey TO report_requests_clients_client_id_fkey',
      ],
    ])
    expect(steps[1]).toMatchObject({ from: 'orders_clients', to: 'report_requests_clients' })
  })

  test('renaming the related table carries the link table too', () => {
    const [, link] = planTableRenames(
      new Map([['clients', 'accounts']]),
      live(['orders', 'clients', 'orders_clients']),
      linked('orders', 'accounts')
    )
    expect(link?.statements.slice(0, 2)).toEqual([
      'ALTER TABLE orders_clients RENAME TO orders_accounts',
      'ALTER TABLE orders_accounts RENAME COLUMN client_id TO account_id',
    ])
  })

  test('a link table that is not there, or whose target already is, is left alone', () => {
    const renames = new Map([['orders', 'report_requests']])
    expect(
      planTableRenames(renames, live(['orders']), linked('report_requests', 'clients'))
    ).toHaveLength(1)
    expect(
      planTableRenames(
        renames,
        live(['orders', 'orders_clients', 'report_requests_clients']),
        linked('report_requests', 'clients')
      )
    ).toHaveLength(1)
  })

  test('on SQLite, rebuilds the link table under its new names and copies the links', () => {
    const [, link] = planTableRenames(
      new Map([['orders', 'report_requests']]),
      live(['orders', 'clients', 'orders_clients'], [], 'sqlite'),
      linked('report_requests', 'clients')
    )
    expect(link?.statements[0]).toContain('CREATE TABLE IF NOT EXISTS report_requests_clients')
    expect(link?.statements[0]).toContain('REFERENCES report_requests(id)')
    expect(link?.statements.slice(1)).toEqual([
      'INSERT INTO report_requests_clients (report_request_id, client_id) SELECT order_id, client_id FROM orders_clients',
      'DROP TABLE orders_clients',
    ])
  })
})
