/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateOutsideTableSources } from './source-validation'
import type { App } from '../app'

const connections = [
  { name: 'ops-db', type: 'postgres', props: {} },
  { name: 'carrier-sftp', type: 'sftp', props: {} },
  { name: 'shop-db', type: 'mysql', props: {} },
]

const customers = {
  id: 40,
  name: 'customers',
  source: {
    connection: 'ops-db',
    table: 'crm.customers',
    primaryKey: 'customer_id',
    write: ['update', 'delete'],
    personalData: { userField: 'email', erasure: 'delete' },
  },
  fields: [
    { id: 1, name: 'customer_id', type: 'integer' },
    { id: 2, name: 'email', type: 'email' },
  ],
  permissions: { read: ['admin'], update: ['admin'] },
}

const appWith = (tables: readonly unknown[], extra: Record<string, unknown> = {}) =>
  ({ name: 'atelier', connections, tables, ...extra }) as unknown as App

describe('validateOutsideTableSources', () => {
  test('accepts an outside table that declares only what it can hold', () => {
    expect(validateOutsideTableSources(appWith([customers]), [])).toEqual([])
  })

  test('refuses a source on a missing connection, and on one that is not a database', () => {
    const missing = { ...customers, source: { ...customers.source, connection: 'nope' } }
    expect(validateOutsideTableSources(appWith([missing]), [])).toEqual([
      "Table 'customers' reads its rows from connection 'nope', which does not exist.",
    ])
    const sftp = { ...customers, source: { ...customers.source, connection: 'carrier-sftp' } }
    expect(validateOutsideTableSources(appWith([sftp]), [])[0]).toContain(
      'which is a sftp connection: a table source needs a postgres or mysql connection.'
    )
  })

  test('refuses a mysql connection until MySQL and MariaDB are tested', () => {
    const shop = { ...customers, source: { ...customers.source, connection: 'shop-db' } }
    expect(validateOutsideTableSources(appWith([shop]), [])).toEqual([
      "Table 'customers' reads its rows from connection 'shop-db', a mysql connection: this version reads outside tables from PostgreSQL only.",
    ])
  })

  test('refuses a field type an outside table does not hold, a formula among them', () => {
    const withFormula = {
      ...customers,
      fields: [...customers.fields, { id: 3, name: 'label', type: 'formula' }],
    }
    expect(validateOutsideTableSources(appWith([withFormula]), [])[0]).toMatch(
      /^Field 'label' of table 'customers' is a formula field/
    )
  })

  test('refuses an engine key the table does not have', () => {
    const withComments = { ...customers, comments: { enabled: true } }
    expect(validateOutsideTableSources(appWith([withComments]), [])).toEqual([
      "Table 'customers' declares comments, which a table whose rows live in an outside database does not have.",
    ])
  })

  test('refuses a data-protection rule, a mask as a block, naming the table', () => {
    for (const action of ['mask', 'block'] as const) {
      const ruled = {
        ...customers,
        dataProtection: [{ detect: 'card-number', fields: ['email'], action }],
      }
      expect(validateOutsideTableSources(appWith([ruled]), [])).toEqual([
        "Table 'customers' declares dataProtection, which a table whose rows live in an outside database does not have: no rule masks or blocks a value read from or written to that database. Remove the key, or keep the values that need it in a table the app stores.",
      ])
    }
  })

  test('refuses a permission granting a write the source does not declare', () => {
    const grants = { ...customers, permissions: { ...customers.permissions, create: ['admin'] } }
    expect(validateOutsideTableSources(appWith([grants]), [])).toEqual([
      "Table 'customers' grants create to admin, but its source does not declare the create write: add it to source.write, or remove the permission.",
    ])
  })

  test('refuses an erasure the source cannot write, and a user field that is no email', () => {
    const anonymise = {
      ...customers,
      source: {
        ...customers.source,
        write: ['delete'],
        personalData: { userField: 'email', erasure: 'anonymise' },
      },
      permissions: { read: ['admin'] },
    }
    expect(validateOutsideTableSources(appWith([anonymise]), [])).toEqual([
      "Table 'customers' erases a person's rows by anonymise, which needs the update write in its source.",
    ])
    const notEmail = {
      ...customers,
      source: {
        ...customers.source,
        personalData: { userField: 'customer_id', erasure: 'delete' },
      },
    }
    expect(validateOutsideTableSources(appWith([notEmail]), [])).toEqual([
      "source.personalData.userField 'customer_id' of table 'customers' is not an email field of the table.",
    ])
  })

  test('refuses a link to an outside table and a record trigger on one', () => {
    const visits = {
      id: 1,
      name: 'visits',
      fields: [
        {
          id: 1,
          name: 'customer',
          type: 'relationship',
          relatedTable: 'customers',
          relationType: 'many-to-one',
        },
      ],
    }
    expect(
      validateOutsideTableSources(appWith([visits, customers]), [
        { automation: 'welcome', table: 'customers' },
      ])
    ).toEqual([
      "Field 'customer' of table 'visits' links to table 'customers', whose rows live in an outside database: a relationship, lookup or rollup cannot join two databases.",
      "Automation 'welcome' starts on the records of table 'customers', whose rows live in an outside database: the app does not see changes made there.",
    ])
  })

  test('refuses a comment trigger on an outside table, not on a table the app stores', () => {
    const visits = { id: 1, name: 'visits', fields: [] }
    expect(
      validateOutsideTableSources(appWith([visits, customers]), [
        { automation: 'answer', table: 'customers', on: 'comments' },
        { automation: 'note', table: 'visits', on: 'comments' },
      ])
    ).toEqual([
      "Automation 'answer' starts on the comments of table 'customers', whose rows live in an outside database: an outside table has no comments.",
    ])
  })
})
