/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { NO_GRANT_ROLE } from '@/domain/models/app/auth/permission-evaluation'
import { isFieldReadableByCaller } from './field-read-filter-service'
import {
  mayReadRelatedField,
  mayReadRelatedTable,
  toManyLinksClosedToDerivedValues,
  toManyLinksRefusedTo,
} from './related-field-read-service'
import type { App } from '@/domain/models/app'

const app = {
  name: 'hive',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'access_codes',
      fields: [{ id: 1, name: 'code', type: 'single-line-text' }],
      permissions: { read: 'authenticated' },
    },
    {
      id: 2,
      name: 'notices',
      fields: [{ id: 1, name: 'body', type: 'single-line-text' }],
      permissions: { read: 'all' },
    },
    {
      id: 3,
      name: 'salary_bands',
      fields: [{ id: 1, name: 'band', type: 'single-line-text' }],
      permissions: { read: ['admin', 'group:finance'] },
    },
    {
      id: 4,
      name: 'staff',
      fields: [
        { id: 1, name: 'full_name', type: 'single-line-text' },
        { id: 2, name: 'home_address', type: 'single-line-text' },
      ],
      permissions: {
        read: 'authenticated',
        fields: [{ field: 'home_address', read: ['admin'] }],
      },
    },
  ],
} as unknown as App

describe('mayReadRelatedTable', () => {
  test('a signed-out visitor reads only a table open to everyone', () => {
    expect(mayReadRelatedTable(app, { role: 'guest', signedOut: true }, 'notices')).toBe(true)
    expect(mayReadRelatedTable(app, { role: 'guest', signedOut: true }, 'access_codes')).toBe(false)
  })

  test('a member reads a table any session may read, not one granted to admins', () => {
    expect(mayReadRelatedTable(app, { role: 'member', signedOut: false }, 'access_codes')).toBe(
      true
    )
    expect(mayReadRelatedTable(app, { role: 'member', signedOut: false }, 'salary_bands')).toBe(
      false
    )
  })

  test('a group grant admits a member of that group', () => {
    expect(
      mayReadRelatedTable(
        app,
        { role: 'member', groups: ['finance'], signedOut: false },
        'salary_bands'
      )
    ).toBe(true)
  })

  test('an admin reads every declared table', () => {
    expect(mayReadRelatedTable(app, { role: 'admin', signedOut: false }, 'salary_bands')).toBe(true)
  })

  test('an undeclared table admits nobody', () => {
    expect(mayReadRelatedTable(app, { role: 'admin', signedOut: false }, 'ghosts')).toBe(false)
  })

  test('a member signed in under a role named guest is judged by her session, not the name', () => {
    expect(mayReadRelatedTable(app, { role: 'guest', signedOut: false }, 'access_codes')).toBe(true)
  })

  test('without auth the visitor reads only a table whose read is all', () => {
    const { auth: _dropped, ...noAuth } = app as unknown as Record<string, unknown>
    expect(
      mayReadRelatedTable(
        noAuth as unknown as App,
        { role: 'guest', signedOut: true },
        'access_codes'
      )
    ).toBe(false)
  })
})

describe('mayReadRelatedField', () => {
  test('a field of a readable table is readable unless its own grant refuses', () => {
    expect(
      mayReadRelatedField(app, { role: 'member', signedOut: false }, 'staff', 'full_name')
    ).toBe(true)
    expect(
      mayReadRelatedField(app, { role: 'member', signedOut: false }, 'staff', 'home_address')
    ).toBe(false)
    expect(
      mayReadRelatedField(app, { role: 'admin', signedOut: false }, 'staff', 'home_address')
    ).toBe(true)
  })

  test('a field of a table the reader may not read is never readable', () => {
    expect(
      mayReadRelatedField(app, { role: 'member', signedOut: false }, 'salary_bands', 'band')
    ).toBe(false)
    expect(
      mayReadRelatedField(app, { role: 'guest', signedOut: true }, 'access_codes', 'code')
    ).toBe(false)
  })
})

describe('toManyLinksRefusedTo', () => {
  const linked = {
    name: 'crew',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'quotes',
        fields: [
          { id: 1, name: 'reference', type: 'single-line-text' },
          {
            id: 2,
            name: 'visits',
            type: 'relationship',
            relatedTable: 'visits',
            relationType: 'one-to-many',
          },
          {
            id: 3,
            name: 'suppliers',
            type: 'relationship',
            relatedTable: 'suppliers',
            relationType: 'many-to-many',
          },
          {
            id: 4,
            name: 'client',
            type: 'relationship',
            relatedTable: 'visits',
            relationType: 'many-to-one',
          },
        ],
        permissions: { read: 'all', fields: [{ field: 'suppliers', read: ['admin'] }] },
      },
      {
        id: 2,
        name: 'visits',
        fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
        permissions: { read: ['admin'] },
      },
      {
        id: 3,
        name: 'suppliers',
        fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
        permissions: { read: 'all' },
      },
    ],
  } as unknown as App

  test('a member loses the link into a table refused to her and the link a field rule withholds', () => {
    expect(
      [...toManyLinksRefusedTo(linked, 'quotes', { role: 'member', signedOut: false })].sort()
    ).toEqual(['suppliers', 'visits'])
  })

  test('an admin keeps every link, and a many-to-one key is never refused', () => {
    expect(toManyLinksRefusedTo(linked, 'quotes', { role: 'admin', signedOut: false }).size).toBe(0)
    expect(
      toManyLinksRefusedTo(linked, 'quotes', { role: 'member', signedOut: false }).has('client')
    ).toBe(false)
  })
})

/** A relationship field into `suppliers` opted in with `narrowToReadable`. */
const narrowedLink = (name: string, relationType: string) => ({
  name,
  type: 'relationship',
  relatedTable: 'suppliers',
  relationType,
  narrowToReadable: true,
})

/** An orders table with every kind of link, and its optional field rules. */
const desk = (fieldRules?: readonly unknown[]) =>
  ({
    name: 'desk',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'orders',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, ...narrowedLink('suppliers', 'many-to-many') },
          { id: 3, ...narrowedLink('returns', 'one-to-many') },
          // Refused by `sovrium validate`; the read rule must not lift it either.
          { id: 4, ...narrowedLink('main_supplier', 'many-to-one') },
          { id: 5, ...narrowedLink('untyped', '') },
          {
            id: 6,
            name: 'backup',
            type: 'relationship',
            relatedTable: 'suppliers',
            relationType: 'many-to-many',
          },
        ],
        permissions: {
          read: 'all',
          ...(fieldRules === undefined ? {} : { fields: fieldRules }),
        },
      },
      {
        id: 2,
        name: 'suppliers',
        fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
        permissions: { read: 'all' },
      },
    ],
  }) as unknown as App

describe('narrowToReadable', () => {
  const viewer = { role: 'viewer', signedOut: false }

  test('lifts the viewer default on a link to many records only', () => {
    const refused = toManyLinksRefusedTo(desk(), 'orders', viewer)
    expect(refused.has('suppliers')).toBe(false)
    expect(refused.has('returns')).toBe(false)
    expect(refused.has('backup')).toBe(true)
    // A link to one record, or one whose type is missing, stays hidden.
    const asViewer = { role: 'viewer', groups: [] }
    expect(isFieldReadableByCaller(desk(), 'orders', asViewer, 'main_supplier')).toBe(false)
    expect(isFieldReadableByCaller(desk(), 'orders', asViewer, 'untyped')).toBe(false)
  })

  test('lifts nothing for a stored role that grants nothing', () => {
    const refused = toManyLinksRefusedTo(desk(), 'orders', {
      role: NO_GRANT_ROLE,
      signedOut: false,
    })
    expect([...refused].sort()).toEqual(['backup', 'returns', 'suppliers'])
  })

  test('is inert once the table declares field rules', () => {
    const refused = toManyLinksRefusedTo(
      desk([{ field: 'suppliers', read: ['admin'] }]),
      'orders',
      viewer
    )
    expect(refused.has('suppliers')).toBe(true)
  })

  test('never opts in a lookup, rollup or count read through the link', () => {
    const closed = toManyLinksClosedToDerivedValues(desk(), 'orders', viewer)
    expect([...closed].sort()).toEqual(['backup', 'returns', 'suppliers'])
    // A member reads the links by default: nothing is closed to her values.
    expect(
      toManyLinksClosedToDerivedValues(desk(), 'orders', { role: 'member', signedOut: false }).size
    ).toBe(0)
  })
})
