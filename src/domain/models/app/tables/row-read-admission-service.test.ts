/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SIGNED_OUT_VISITOR_ROLE } from '@/domain/models/app/auth/permission-evaluation'
import { filterFieldsReadableByAny, isFieldReadableByCaller } from './field-read-filter-service'
import {
  admittedOnlyThroughGrants,
  narrowsReader,
  admitsRow,
  callersOfRow,
  countsNarrowedFor,
  emptyRowMayClose,
  fieldReadOnEveryAdmittedRow,
  rowsGrantOpensField,
  readsEveryRow,
  recordFieldsReadableBy,
  relatedReaderFor,
  rowAsReaderReads,
  rowReadAdmission,
  signedOutRowAdmission,
} from './row-read-admission-service'
import type { App } from '@/domain/models/app'

const app = {
  name: 'atelier',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [{ name: 'accounting-read', level: 15 }],
    scopeTables: ['quotes'],
  },
  tables: [
    {
      id: 1,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' },
        { id: 2, name: 'amount', type: 'decimal' },
      ],
      permissions: { read: ['admin', 'member', 'viewer'] },
    },
    {
      id: 2,
      name: 'suppliers',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
      permissions: { read: 'all', fields: [{ field: 'name', read: ['admin'] }] },
    },
    { id: 3, name: 'empty', fields: [], permissions: { fields: [] } },
    { id: 4, name: 'handbook', fields: [{ id: 1, name: 'chapter', type: 'single-line-text' }] },
  ],
} as unknown as App

const viewer = { role: 'viewer', groups: [], signedOut: false }

describe('recordFieldsReadableBy', () => {
  test('counts the fields the reader may read, never a system column', () => {
    expect(recordFieldsReadableBy(app, 'quotes', { ...viewer, role: 'member' })).toEqual([
      'reference',
      'amount',
    ])
    expect(recordFieldsReadableBy(app, 'quotes', viewer)).toEqual([])
  })
})

describe('rowReadAdmission', () => {
  test('a reader who reads a field reads every row', () => {
    expect(rowReadAdmission(app, 'quotes', { ...viewer, role: 'member' }, new Map())).toEqual({
      kind: 'every-row',
    })
  })

  test('a reader who reads no field reads only the rows a grant admits with a role that does', () => {
    const grants = new Map([
      ['q1', ['accounting-read']],
      ['q2', ['viewer']],
    ])
    expect(rowReadAdmission(app, 'quotes', viewer, grants)).toEqual({
      kind: 'granted-rows',
      ids: ['q1'],
    })
  })

  test('a reader who reads no field and holds no grant reads no row', () => {
    expect(rowReadAdmission(app, 'suppliers', viewer, new Map())).toEqual({ kind: 'no-row' })
  })

  test('a table declaring no field of its own is read row for row', () => {
    expect(rowReadAdmission(app, 'empty', viewer, new Map())).toEqual({ kind: 'every-row' })
  })

  test('the built-in role defaults alone trim a record but never close a table', () => {
    expect(recordFieldsReadableBy(app, 'handbook', viewer)).toEqual([])
    expect(rowReadAdmission(app, 'handbook', viewer, new Map())).toEqual({ kind: 'every-row' })
  })

  test('beside a write-only field, the defaults count: a reader left no field reads no row', () => {
    const incidents = {
      ...app,
      tables: [
        {
          id: 5,
          name: 'incidents',
          fields: [
            { id: 1, name: 'name', type: 'single-line-text', writeOnly: true },
            { id: 2, name: 'received_on', type: 'date' },
          ],
        },
      ],
    } as unknown as App
    expect(rowReadAdmission(incidents, 'incidents', viewer, new Map())).toEqual({
      kind: 'no-row',
    })
    expect(
      rowReadAdmission(incidents, 'incidents', { ...viewer, role: 'member' }, new Map())
    ).toEqual({ kind: 'every-row' })
  })
})

describe('admitsRow', () => {
  test('admits every row, the granted ids, or none', () => {
    expect(admitsRow({ kind: 'every-row' }, 'q9')).toBe(true)
    expect(admitsRow({ kind: 'granted-rows', ids: ['q1'] }, 'q1')).toBe(true)
    expect(admitsRow({ kind: 'granted-rows', ids: ['q1'] }, 'q2')).toBe(false)
    expect(admitsRow({ kind: 'no-row' }, 'q1')).toBe(false)
  })
})

describe('callersOfRow', () => {
  test('reads a granted row under the reader and each role granted on it', () => {
    const caller = { role: 'viewer', groups: ['crew'] }
    expect(callersOfRow(caller, new Map([['1', ['accounting-read']]]), 1)).toEqual([
      caller,
      { role: 'accounting-read', groups: ['crew'] },
    ])
    expect(callersOfRow(caller, undefined, 1)).toEqual([caller])
  })
})

describe('fieldReadOnEveryAdmittedRow', () => {
  const read = { app, tableName: 'quotes', reader: viewer }
  const grants = new Map([
    ['q1', ['accounting-read']],
    ['q2', ['accounting-read']],
  ])

  test('a field the reader reads under her own role is read on every row', () => {
    const member = { ...viewer, role: 'member' }
    const rows = { admission: { kind: 'every-row' as const }, grants: new Map() }
    expect(fieldReadOnEveryAdmittedRow({ ...read, reader: member }, rows, 'amount')).toBe(true)
  })

  test('a field every granted row shows under its grant role is read on every row', () => {
    const rows = { admission: { kind: 'granted-rows' as const, ids: ['q1', 'q2'] }, grants }
    expect(fieldReadOnEveryAdmittedRow(read, rows, 'amount')).toBe(true)
  })

  test('a field one admitted row does not show is not read on every row', () => {
    const rows = {
      admission: { kind: 'granted-rows' as const, ids: ['q1', 'q3'] },
      grants: new Map([...grants, ['q3', ['viewer']]]),
    }
    expect(fieldReadOnEveryAdmittedRow(read, rows, 'amount')).toBe(false)
  })

  test('a grant never widens a reader who reads every row, nor one who reads none', () => {
    const everyRow = { admission: { kind: 'every-row' as const }, grants }
    const noRow = { admission: { kind: 'no-row' as const }, grants }
    expect(fieldReadOnEveryAdmittedRow(read, everyRow, 'amount')).toBe(false)
    expect(fieldReadOnEveryAdmittedRow(read, noRow, 'amount')).toBe(false)
  })

  test('a grant admitting no row shows the reader no field', () => {
    const rows = { admission: { kind: 'granted-rows' as const, ids: [] }, grants }
    expect(fieldReadOnEveryAdmittedRow(read, rows, 'amount')).toBe(false)
  })
})

describe('rowsGrantOpensField', () => {
  const read = { app, tableName: 'quotes', reader: viewer }
  const grants = new Map([
    ['q1', ['accounting-read']],
    ['q3', ['viewer']],
  ])

  test('a field her own role reads is opened by her role, on every row', () => {
    const member = { ...viewer, role: 'member' }
    const rows = { admission: { kind: 'every-row' as const }, grants: new Map() }
    expect(rowsGrantOpensField({ ...read, reader: member }, rows, 'amount')).toBe('own-role')
  })

  test('on a table she lists whole, the field is opened on the rows whose grant role reads it', () => {
    const rows = { admission: { kind: 'every-row' as const }, grants }
    expect(rowsGrantOpensField(read, rows, 'amount')).toEqual(['q1'])
  })

  test('only an admitted row counts', () => {
    const rows = { admission: { kind: 'granted-rows' as const, ids: ['q3'] }, grants }
    expect(rowsGrantOpensField(read, rows, 'amount')).toEqual([])
  })

  test('a reader admitted to no row has the field opened nowhere', () => {
    const rows = { admission: { kind: 'no-row' as const }, grants }
    expect(rowsGrantOpensField(read, rows, 'amount')).toEqual([])
  })
})

describe('rowReadAdmission over a table computed only from another', () => {
  const costs = {
    name: 'atelier-costs',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'payslips',
        fields: [
          { id: 1, name: 'gross', type: 'integer' },
          {
            id: 2,
            name: 'team',
            type: 'relationship',
            relatedTable: 'team_costs',
            relationType: 'many-to-one',
          },
        ],
        permissions: { read: ['admin'] },
      },
      {
        id: 2,
        name: 'team_costs',
        fields: [
          {
            id: 1,
            name: 'payslips',
            type: 'relationship',
            relatedTable: 'payslips',
            relationType: 'one-to-many',
            reciprocalField: 'team',
          },
          { id: 2, name: 'payslip_count', type: 'count', relationshipField: 'payslips' },
          {
            id: 3,
            name: 'gross_total',
            type: 'rollup',
            relationshipField: 'payslips',
            relatedField: 'gross',
            aggregation: 'SUM',
          },
          {
            id: 4,
            name: 'annual_gross',
            type: 'formula',
            formula: 'gross_total * 12',
            resultType: 'decimal',
          },
        ],
        permissions: { read: 'all' },
      },
      {
        id: 3,
        name: 'teams',
        fields: [
          { id: 1, name: 'label', type: 'single-line-text' },
          {
            id: 2,
            name: 'payslips',
            type: 'relationship',
            relatedTable: 'payslips',
            relationType: 'one-to-many',
            reciprocalField: 'team',
          },
        ],
        permissions: { read: 'all' },
      },
    ],
  } as unknown as App
  const member = { role: 'member', groups: [], signedOut: false }

  test('closes every row to a reader who may read none of the table it is computed from', () => {
    expect(rowReadAdmission(costs, 'team_costs', member, new Map())).toEqual({ kind: 'no-row' })
    expect(
      rowReadAdmission(costs, 'team_costs', { ...member, signedOut: true }, new Map())
    ).toEqual({ kind: 'no-row' })
  })

  test('reads every row to a reader who may read the table it is computed from', () => {
    expect(rowReadAdmission(costs, 'team_costs', { ...member, role: 'admin' }, new Map())).toEqual({
      kind: 'every-row',
    })
  })

  test('reads every row where a field of its own is left to read', () => {
    expect(rowReadAdmission(costs, 'teams', member, new Map())).toEqual({ kind: 'every-row' })
  })

  test('may close a row for some reader only where every field is read from another table', () => {
    expect(emptyRowMayClose(costs, 'team_costs')).toBe(true)
    expect(emptyRowMayClose(costs, 'teams')).toBe(false)
    expect(emptyRowMayClose(costs, 'payslips')).toBe(false)
  })
})

describe('countsNarrowedFor', () => {
  const desk = {
    name: 'atelier-desk',
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      roles: [{ name: 'accounting-read', level: 15 }],
      scopeTables: ['quotes'],
    },
    tables: [
      {
        id: 1,
        name: 'clients',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          {
            id: 2,
            name: 'quotes',
            type: 'relationship',
            relatedTable: 'quotes',
            relationType: 'one-to-many',
            reciprocalField: 'client',
          },
          { id: 3, name: 'quote_count', type: 'count', relationshipField: 'quotes' },
          {
            id: 4,
            name: 'quote_load',
            type: 'formula',
            formula: 'quote_count * 2',
            resultType: 'decimal',
          },
          {
            id: 5,
            name: 'notes',
            type: 'relationship',
            relatedTable: 'notes',
            relationType: 'one-to-many',
            reciprocalField: 'client',
          },
          { id: 6, name: 'note_count', type: 'count', relationshipField: 'notes' },
        ],
        permissions: { read: 'all' },
      },
      {
        id: 2,
        name: 'quotes',
        fields: [
          { id: 1, name: 'reference', type: 'single-line-text' },
          {
            id: 2,
            name: 'client',
            type: 'relationship',
            relatedTable: 'clients',
            relationType: 'many-to-one',
          },
        ],
        permissions: {
          read: ['admin', 'member'],
          fields: [
            { field: 'reference', read: ['admin', 'accounting-read'] },
            { field: 'client', read: ['admin', 'accounting-read'] },
          ],
        },
      },
      {
        id: 3,
        name: 'notes',
        fields: [
          { id: 1, name: 'body', type: 'single-line-text' },
          {
            id: 2,
            name: 'client',
            type: 'relationship',
            relatedTable: 'clients',
            relationType: 'many-to-one',
          },
        ],
        permissions: { read: 'all' },
      },
    ],
  } as unknown as App
  const member = { role: 'member', groups: [], signedOut: false }

  test('names a count over a table her list narrows, and every formula over it', () => {
    expect([...countsNarrowedFor(desk, 'clients', member)].sort()).toEqual([
      'quote_count',
      'quote_load',
    ])
  })

  test('names none for a reader whose list admits every row of the related tables', () => {
    expect(countsNarrowedFor(desk, 'clients', { ...member, role: 'accounting-read' }).size).toBe(0)
    expect(countsNarrowedFor(desk, 'clients', { ...member, role: 'admin' }).size).toBe(0)
  })

  test('names none in an app without auth', () => {
    const open = { ...desk, auth: undefined } as unknown as App
    expect(countsNarrowedFor(open, 'clients', member).size).toBe(0)
  })
})

describe('emptyRowMayClose', () => {
  test('is true on a table that declares field rules or lists itself in auth.scopeTables', () => {
    expect(emptyRowMayClose(app, 'suppliers')).toBe(true)
    expect(emptyRowMayClose(app, 'quotes')).toBe(true)
  })

  test('is false on a table with no field or with plain fields left to the role defaults', () => {
    expect(emptyRowMayClose(app, 'empty')).toBe(false)
    expect(emptyRowMayClose(app, 'handbook')).toBe(false)
  })
})

describe('readsEveryRow', () => {
  test('a reader whose own role reads no field of a scope table does not, whatever her grants', () => {
    const member = { role: 'member', groups: [], signedOut: false }
    expect(readsEveryRow(app, 'quotes', { ...member, role: 'accounting-read' })).toBe(true)
    expect(readsEveryRow(app, 'suppliers', member)).toBe(false)
  })

  test('an admin, an app without auth and a table with no field rule read every row', () => {
    expect(readsEveryRow(app, 'suppliers', { role: 'admin', groups: [], signedOut: false })).toBe(
      true
    )
    expect(readsEveryRow({ ...app, auth: undefined } as unknown as App, 'suppliers', viewer)).toBe(
      true
    )
    expect(readsEveryRow(app, 'handbook', viewer)).toBe(true)
  })
})

/** An app whose one table shows its field only to the readers `read` names. */
const closed = (read: unknown) =>
  ({
    ...app,
    tables: [
      {
        id: 9,
        name: 'notes',
        fields: [{ id: 1, name: 'body', type: 'single-line-text' }],
        permissions: { read: 'all', fields: [{ field: 'body', read }] },
      },
    ],
  }) as unknown as App

describe('signedOutRowAdmission', () => {
  test('a table showing a signed-out visitor no field admits her no row', () => {
    expect(signedOutRowAdmission(app, 'suppliers')).toEqual({ kind: 'no-row' })
  })

  test('a table she reads a field of, and any table of an app without auth, admit every row', () => {
    expect(signedOutRowAdmission(app, 'handbook')).toEqual({ kind: 'every-row' })
    const open = { ...app, auth: undefined } as unknown as App
    expect(signedOutRowAdmission(open, 'suppliers')).toEqual({ kind: 'every-row' })
  })

  test('answers as the admission of the signed-out visitor holding no grant', () => {
    const visitor = { role: SIGNED_OUT_VISITOR_ROLE, groups: [], signedOut: true }
    for (const table of ['quotes', 'suppliers', 'handbook']) {
      expect(signedOutRowAdmission(app, table)).toEqual(
        rowReadAdmission(app, table, visitor, new Map())
      )
    }
  })

  test('a field read by any signed-in caller, or by a declared `guest` role, is not hers', () => {
    expect(signedOutRowAdmission(closed('authenticated'), 'notes')).toEqual({ kind: 'no-row' })
    expect(signedOutRowAdmission(closed(['guest']), 'notes')).toEqual({ kind: 'no-row' })
    expect(signedOutRowAdmission(closed('all'), 'notes')).toEqual({ kind: 'every-row' })
  })
})

describe('relatedReaderFor', () => {
  test('a caller is judged by her role and groups, signed in', () => {
    expect(relatedReaderFor({ role: 'member', groups: ['ops'] })).toEqual({
      role: 'member',
      groups: ['ops'],
      signedOut: false,
    })
    expect(relatedReaderFor({ role: 'member' })).toEqual({
      role: 'member',
      groups: [],
      signedOut: false,
    })
  })

  test('no caller is the signed-out visitor principal, never the `guest` role name', () => {
    expect(relatedReaderFor(undefined)).toEqual({
      role: SIGNED_OUT_VISITOR_ROLE,
      groups: [],
      signedOut: true,
    })
  })
})

describe('admittedOnlyThroughGrants', () => {
  const portal = {
    name: 'client-portal',
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      roles: [{ name: 'client' }],
      scopeTables: ['projects'],
    },
    tables: [
      {
        id: 1,
        name: 'projects',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 2, name: 'stage', type: 'single-line-text' },
        ],
        permissions: { read: ['admin', 'client'] },
        rowLevelPermissions: {
          read: { when: { field: 'stage', operator: 'neq', value: 'Archived' } },
        },
      },
      {
        id: 2,
        name: 'tickets',
        fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
        permissions: { read: ['admin', 'client'] },
        rowLevelPermissions: {
          read: { when: { field: 'title', operator: 'neq', value: 'Closed' } },
        },
      },
    ],
  } as unknown as App
  const member = { role: 'member', groups: [], signedOut: false }
  const grants = new Map([
    ['p1', ['client']],
    ['p2', ['client']],
  ])

  test('a reader whose own role may not open a ruled scope table reads only what a grant names', () => {
    expect(admittedOnlyThroughGrants(portal, 'projects', member)).toBe(true)
    expect(rowReadAdmission(portal, 'projects', member, grants)).toEqual({
      kind: 'granted-rows',
      ids: ['p1', 'p2'],
    })
  })

  test('with no grant, such a reader reads no row', () => {
    expect(rowReadAdmission(portal, 'projects', member, new Map())).toEqual({ kind: 'no-row' })
  })

  test('a grant under a role that does not open the table admits nothing', () => {
    const elsewhere = new Map([['p1', ['reviewer']]])
    expect(rowReadAdmission(portal, 'projects', member, elsewhere)).toEqual({ kind: 'no-row' })
  })

  test('her own role opening the table keeps her admission unchanged', () => {
    const client = { ...member, role: 'client' }
    expect(admittedOnlyThroughGrants(portal, 'projects', client)).toBe(false)
    expect(rowReadAdmission(portal, 'projects', client, grants).kind).toBe('every-row')
  })

  test('off a scope table, and for an admin, the row rule alone decides', () => {
    expect(admittedOnlyThroughGrants(portal, 'tickets', member)).toBe(false)
    expect(admittedOnlyThroughGrants(portal, 'projects', { ...member, role: 'admin' })).toBe(false)
    expect(admittedOnlyThroughGrants(portal, 'projects', { ...member, signedOut: true })).toBe(
      false
    )
  })
})

describe('narrowsReader', () => {
  const ruled = {
    ...app,
    tables: [
      ...(app.tables ?? []),
      {
        id: 5,
        name: 'notes',
        fields: [{ id: 1, name: 'body', type: 'single-line-text' }],
        permissions: { read: ['admin', 'member'] },
        rowLevelPermissions: { read: { when: { field: 'body', operator: 'neq', value: 'x' } } },
      },
    ],
  } as unknown as App
  const tableOf = (name: string) => ruled.tables!.find((table) => table.name === name)!
  const member = { role: 'member', groups: [], signedOut: false }

  test('a table with a row rule narrows every reader but an admin', () => {
    expect(narrowsReader(ruled, member)(tableOf('notes'))).toBe(true)
    expect(narrowsReader(ruled, { ...member, role: 'admin' })(tableOf('notes'))).toBe(false)
  })

  test('a table whose list admits the reader fewer than every row narrows her', () => {
    expect(narrowsReader(ruled, viewer)(tableOf('suppliers'))).toBe(true)
    expect(narrowsReader(ruled, member)(tableOf('quotes'))).toBe(false)
  })
})

describe('rowAsReaderReads — the one row a record is read and pressed on', () => {
  // A client portal whose projects are a scope table: a member reads no field
  // as such, only through the `client` role a grant gives her on one project.
  const portal = {
    name: 'client-portal',
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      roles: [{ name: 'client', level: 15 }],
      scopeTables: ['projects'],
    },
    tables: [
      {
        id: 1,
        name: 'projects',
        fields: ['name', 'credit_balance', 'status'].map((name, index) => ({
          id: index + 1,
          name,
          type: 'single-line-text',
        })),
        permissions: {
          read: ['admin', 'member', 'viewer'],
          fields: ['name', 'credit_balance', 'status'].map((field) => ({
            field,
            read: ['admin', 'client'],
          })),
        },
      },
    ],
  } as unknown as App
  const record = { id: 7, name: 'Atlas', credit_balance: '4', status: 'active' }
  const grants = new Map([['7', ['client']]])

  test('a scoped member reads her granted project whole, where her own role alone reads none of it', () => {
    const member = { role: 'member', groups: [] }
    const ownRoleOnly = Object.keys(record).filter((column) =>
      isFieldReadableByCaller(portal, 'projects', member, column)
    )
    expect(ownRoleOnly).not.toContain('status')
    expect(
      rowAsReaderReads({ app: portal, tableName: 'projects', record, caller: member, grants })
    ).toMatchObject({ name: 'Atlas', credit_balance: '4', status: 'active' })
  })

  test('equals the records API projection for an admin, a member, a scoped member and a viewer', () => {
    for (const [role, rowGrants] of [
      ['admin', undefined],
      ['member', undefined],
      ['member', grants],
      ['viewer', undefined],
    ] as const) {
      const caller = { role, groups: [] }
      expect(
        rowAsReaderReads({ app: portal, tableName: 'projects', record, caller, grants: rowGrants })
      ).toEqual(
        filterFieldsReadableByAny({
          app: portal,
          tableName: 'projects',
          record,
          callers: callersOfRow(caller, rowGrants, record.id),
        })
      )
    }
  })

  test('a grant on another row widens nothing', () => {
    const member = { role: 'member', groups: [] }
    const elsewhere = new Map([['8', ['client']]])
    const read = rowAsReaderReads({
      ...{ app: portal, tableName: 'projects', record, caller: member, grants: elsewhere },
    })
    expect(read).not.toHaveProperty('status')
  })
})
