/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateOrganizationTables } from './app-organization-table-validation'
import type { App } from './app'

const staffWrite = { read: 'authenticated', create: ['admin'] }
const staffRead = { read: ['admin'] }
const text = (name: string) => ({ name, type: 'single-line-text' })
const link = (name: string, relatedTable: string, required = false) => ({
  name,
  type: 'relationship',
  relatedTable,
  required,
})

interface Parts {
  /** `false` for an app with no accounts at all. */
  readonly accounts?: false
  readonly organizations?: object | undefined
  readonly tables: readonly object[]
  readonly forms?: readonly object[]
}

const judge = ({ accounts, organizations, tables, forms = [] }: Parts): readonly string[] =>
  validateOrganizationTables({
    name: 'cloud',
    ...(accounts === false ? {} : { auth: organizations === undefined ? {} : { organizations } }),
    tables: tables.map((table) => ({ fields: [text('label')], ...table })),
    forms,
  } as unknown as App)

const invoices = { name: 'invoices', permissions: { read: ['organization:owner', 'admin'] } }

const form = (access?: object) => ({ name: 'ask', submitTo: { table: 'notes' }, access })

/** Invoices the law has kept, in an app serving one company, holding `field`. */
const invoicesOf = (field: object, clients: object = {}) =>
  judge({
    tables: [
      { name: 'invoices', legalKeep: { years: 10 }, fields: [field] },
      { name: 'clients', ...clients },
    ],
  })

describe('an app serving no organisation', () => {
  test('is judged on nothing it could declare before', () => {
    const tables = [
      {
        name: 'contacts',
        permissions: { read: 'all', create: 'all' },
        unique: [{ fields: ['label'] }],
      },
    ]
    expect(judge({ tables })).toEqual([])
  })

  test('refuses a rule across organisations, and a legal keep where nobody has an account', () => {
    const across = { fields: ['label'], across: 'all-organizations' }
    expect(judge({ tables: [{ name: 'domains', unique: [across] }] })[0]).toContain('Remove across')
    const tables = [{ name: 'invoices', legalKeep: { years: 10 } }]
    expect(judge({ accounts: false, tables })[0]).toContain('the app has no accounts')
    expect(judge({ tables })).toEqual([])
  })

  test('refuses a kept record needing a person, or a record of a table keeping nothing', () => {
    expect(invoicesOf(link('client', 'clients'))).toEqual([])
    expect(invoicesOf(link('client', 'clients', true))[0]).toContain('is erased with an account')
    expect(invoicesOf(link('client', 'clients', true), { legalKeep: { years: 10 } })).toEqual([])
    expect(invoicesOf(link('client', 'clients', true), { source: {} })).toEqual([])
    expect(invoicesOf({ name: 'owner', type: 'user', required: true })[0]).toContain(
      'requires a person'
    )
  })
})

describe('the tables auth.organizations names', () => {
  test('exist, and the describing one is not shared', () => {
    const tables = [invoices, { name: 'plans', permissions: staffWrite }]
    expect(
      judge({ organizations: { table: 'invoices', sharedTables: ['plans'] }, tables })
    ).toEqual([])
    expect(judge({ organizations: { table: 'customers' }, tables: [invoices] })[0]).toContain(
      'auth.organizations.table names "customers"'
    )
    expect(
      judge({ organizations: { sharedTables: ['price_book'] }, tables: [invoices] })[0]
    ).toContain('auth.organizations.sharedTables names "price_book"')
    expect(
      judge({ organizations: { table: 'plans', sharedTables: ['plans'] }, tables })[0]
    ).toContain('take it out of sharedTables')
  })
})

describe('a customer table', () => {
  const organizations = {}

  test('is accepted for signed-in people and organisation roles', () => {
    expect(judge({ organizations, tables: [invoices, { name: 'notes' }] })).toEqual([])
  })

  test('is opened to no visitor, by a grant, a view or a feed', () => {
    for (const operation of ['read', 'create', 'update', 'delete', 'comment']) {
      const table = { name: 'notes', permissions: { [operation]: 'all' } }
      expect(judge({ organizations, tables: [table] })[0]).toContain(
        `permissions.${operation} cannot be 'all'`
      )
    }
    for (const view of [
      { name: 'v', permissions: { public: true } },
      { name: 'v', permissions: { read: 'all' } },
      { name: 'v', feed: { readAs: 'feeds@acme.example', key: '$env.KEY' } },
    ]) {
      expect(judge({ organizations, tables: [{ name: 'notes', views: [view] }] })[0]).toContain(
        'neither public nor a feed'
      )
    }
  })

  test('takes no record from a form open to everyone, and does from a signed-in one', () => {
    const tables = [{ name: 'notes' }]
    expect(judge({ organizations, tables, forms: [form()] })[0]).toContain(
      'a visitor belongs to none'
    )
    expect(judge({ organizations, tables, forms: [form({ require: 'all' })] })).toHaveLength(1)
    expect(judge({ organizations, tables, forms: [form({ require: 'authenticated' })] })).toEqual(
      []
    )
  })

  test('lives in the app database and leaves both organisation names to the engine', () => {
    const outside = { name: 'orders', source: { connection: 'erp', table: 'orders' } }
    expect(judge({ organizations, tables: [outside] })[0]).toContain('reads an outside database')
    for (const name of ['organization', 'organization_id']) {
      const [refusal] = judge({ organizations, tables: [{ name: 'notes', fields: [text(name)] }] })
      expect(refusal).toContain(`a field named "${name}"`)
      expect(refusal).toContain('Rename the field')
    }
  })

  test('that describes the organisations takes no record from a form', () => {
    const forms = [
      { name: 'join', submitTo: { table: 'customers' }, access: { require: 'authenticated' } },
    ]
    expect(
      judge({ organizations: { table: 'customers' }, tables: [{ name: 'customers' }], forms })[0]
    ).toContain('created with each organisation')
  })
})

const shared = (
  permissions: object | undefined,
  extra: object = {},
  forms: readonly object[] = []
) =>
  judge({
    organizations: { sharedTables: ['shared'] },
    tables: [{ name: 'shared', permissions, ...extra }, { name: 'notes' }],
    forms,
  })

describe('a shared table', () => {
  const openForm = { name: 'withdraw', submitTo: { table: 'shared' } }

  test('goes one way: customers read it, or they add to it', () => {
    expect(shared(staffWrite)).toEqual([])
    expect(shared(staffRead, {}, [openForm])).toEqual([])
    expect(shared({ read: ['admin'], create: 'authenticated' })).toEqual([])
  })

  test('is refused going both ways, by a grant or by a form', () => {
    expect(shared({ read: 'authenticated', create: ['member'] })[0]).toContain('permissions.create')
    expect(shared(staffWrite, {}, [openForm])[0]).toContain('form "withdraw"')
    const signedIn = { ...openForm, access: { require: ['organization:member'] } }
    expect(shared(staffWrite, {}, [signedIn])[0]).toContain('one customer would read')
  })

  test('says who reads it, and is changed by staff alone', () => {
    expect(shared(undefined)[0]).toContain('declare permissions.read')
    for (const operation of ['update', 'delete', 'comment']) {
      expect(shared({ ...staffWrite, [operation]: ['member'] })[0]).toContain(
        `permissions.${operation}`
      )
      expect(shared({ ...staffWrite, [operation]: ['admin'] })).toEqual([])
    }
  })

  test('links to no customer table, and to another shared one', () => {
    expect(shared(staffWrite, { fields: [link('note', 'notes')] })[0]).toContain(
      'field "note" links it to "notes"'
    )
    expect(shared(staffWrite, { fields: [link('parent', 'shared')] })).toEqual([])
    const foreignKeys = [
      { name: 'fk', fields: ['a'], referencedTable: 'notes', referencedFields: ['id'] },
    ]
    expect(shared(staffWrite, { foreignKeys })[0]).toContain('foreign key "fk"')
  })

  test('needs neither across nor a legal keep', () => {
    const unique = [{ fields: ['label'], across: 'all-organizations' }]
    expect(shared(staffWrite, { unique })[0]).toContain('Remove across')
    expect(shared(staffWrite, { legalKeep: { years: 5 } })[0]).toContain('Remove legalKeep')
  })
})

const kept = (required: boolean, customers: object = {}) =>
  judge({
    organizations: {},
    tables: [
      {
        name: 'invoices',
        legalKeep: { years: 10 },
        fields: [link('customer', 'customers', required)],
      },
      { name: 'customers', ...customers },
    ],
  })

/** Contracts the law has kept, the person handling one declared with `field`. */
const handledBy = (field: object, table: object = {}) =>
  judge({
    organizations: {},
    tables: [
      {
        name: 'contracts',
        legalKeep: { years: 10 },
        fields: [{ name: 'handled_by', type: 'user', ...field }],
        ...table,
      },
    ],
  })

describe('a legal keep', () => {
  test('needs no record that is erased', () => {
    expect(kept(false)).toEqual([])
    expect(kept(true)[0]).toContain('requires a record of "customers"')
    expect(kept(true, { legalKeep: { years: 10 } })).toEqual([])
  })

  test('needs no person, required or in its key; one who may be missing is accepted', () => {
    const refusal = 'Table "contracts" declares legalKeep, but field "handled_by" requires a person'
    expect(handledBy({ required: true })).toHaveLength(1)
    expect(handledBy({ required: true })[0]).toContain(refusal)
    const keyed = { primaryKey: { type: 'composite', fields: ['handled_by'] } }
    expect(handledBy({}, keyed)[0]).toContain(refusal)
    expect(handledBy({})).toEqual([])
    // A list of people loses her and stays.
    expect(handledBy({ required: true, allowMultiple: true })).toEqual([])
    expect(handledBy({ required: true }, { legalKeep: undefined })).toEqual([])
  })
})
