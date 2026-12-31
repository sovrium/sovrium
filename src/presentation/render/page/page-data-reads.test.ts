/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withDataReads, withRecordReads } from './page-data-reads'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'
import type { ComponentEntry } from '@/presentation/render/resolve/component-rewrite'

/**
 * A list of companies links to deals (any member may read them), to the salary
 * table (admins only) and to notes through a field only admins may read. The
 * stamp is markup the reader receives: it names only the links she may follow.
 */
const app = {
  name: 'crm',
  tables: [
    {
      id: 1,
      name: 'companies',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'deal', type: 'relationship', relatedTable: 'deals' },
        { id: 3, name: 'payroll', type: 'relationship', relatedTable: 'salaries' },
        { id: 4, name: 'note', type: 'relationship', relatedTable: 'notes' },
      ],
      permissions: {
        read: ['admin', 'member'],
        fields: [{ field: 'note', read: ['admin'] }],
      },
    },
    { id: 2, name: 'deals', fields: [], permissions: { read: ['admin', 'member'] } },
    { id: 3, name: 'salaries', fields: [], permissions: { read: ['admin'] } },
    { id: 4, name: 'notes', fields: [], permissions: { read: ['admin', 'member'] } },
  ],
} as unknown as App

const list = { type: 'list', dataSource: { table: 'companies' } } as unknown as ComponentEntry

const readsFor = (reader: Parameters<typeof withDataReads>[2]): unknown =>
  (withDataReads([list], app, reader)[0] as { dataSource?: { reads?: unknown } }).dataSource?.reads

const session = (role: string): SessionInfo => ({ userId: 'u1', role }) as SessionInfo

describe('withDataReads', () => {
  test('names every linked table to a reader who may follow every link', () => {
    expect(readsFor({ session: session('admin') })).toEqual(['deals', 'salaries', 'notes'])
  })

  test('never names a table the reader may not read, nor one behind a field she may not read', () => {
    expect(readsFor({ session: session('member') })).toEqual(['deals'])
  })

  test('names nothing to an anonymous reader, who may read none of them', () => {
    expect(readsFor({ session: undefined })).toBeUndefined()
  })

  test('on a session-less mounted surface, the caller role and groups decide', () => {
    expect(readsFor({ session: undefined, fieldReader: { role: 'member', groups: [] } })).toEqual([
      'deals',
    ])
  })
})

const link = (id: number, name: string, relatedTable: string) => ({
  id,
  name,
  type: 'relationship',
  relatedTable,
})

test('withDataReads names a visitor no table behind a link kept to signed-in readers', () => {
  const visited = {
    name: 'crm',
    tables: [
      {
        id: 1,
        name: 'companies',
        fields: [link(1, 'deal', 'deals'), link(2, 'note', 'notes')],
        permissions: { read: 'all', fields: [{ field: 'note', read: 'authenticated' }] },
      },
      { id: 2, name: 'deals', fields: [], permissions: { read: 'all' } },
      { id: 3, name: 'notes', fields: [], permissions: { read: 'all' } },
    ],
  } as unknown as App
  const [stamped] = withDataReads([list], visited, { session: undefined })
  expect(stamped).toHaveProperty('dataSource.reads', ['deals'])
  const signIn = {
    ...visited,
    auth: { strategies: [{ type: 'emailAndPassword' }] },
  } as unknown as App
  const [signedOut] = withDataReads([list], signIn, { session: undefined })
  expect(signedOut).toHaveProperty('dataSource.reads', ['deals'])
  const [signedIn] = withDataReads([list], signIn, { session: session('member') })
  expect(signedIn).toHaveProperty('dataSource.reads', ['deals', 'notes'])
})

/** Companies whose crew is linked by a field kept to `read`, the crew's name copied on each. */
const closedLink = (read: unknown, crews: unknown, more: object = {}) =>
  ({
    name: 'roofing',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'companies',
        fields: [
          { ...link(1, 'crew', 'crews'), relationType: 'many-to-one' },
          {
            id: 2,
            name: 'crew_name',
            type: 'lookup',
            relationshipField: 'crew',
            relatedField: 'name',
          },
        ],
        permissions: { read: 'all', fields: [{ field: 'crew', read }] },
      },
      {
        id: 2,
        name: 'crews',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { ...link(2, 'depot', 'depots'), relationType: 'many-to-one' },
        ],
        permissions: { read: crews },
      },
      { id: 3, name: 'depots', fields: [], permissions: { read: 'all' } },
    ],
    ...more,
  }) as unknown as App
const readsOf = (over: App, reader: Parameters<typeof withDataReads>[2]) =>
  (withDataReads([list], over, reader)[0] as { dataSource?: { reads?: unknown } }).dataSource?.reads

describe('withDataReads — a lookup read through a link closed to its reader', () => {
  test('names the table of a value she is shown, whichever link it is read through', () => {
    const visitor = { session: undefined }
    expect(readsOf(closedLink('authenticated', 'all'), visitor)).toEqual(['crews'])
    expect(readsOf(closedLink('authenticated', 'all', { auth: undefined }), visitor)).toEqual([
      'crews',
    ])
    expect(readsOf(closedLink(['admin'], 'all'), { session: session('member') })).toEqual(['crews'])
  })

  test('names no table she may not read', () => {
    expect(readsOf(closedLink('authenticated', ['admin']), { session: undefined })).toBeUndefined()
  })
})

/**
 * An invoice adds up its payments (any member may read them), its margins
 * (admins only), its lines through a total only admins may read, and links to a
 * client it computes nothing from.
 */
const billing = {
  name: 'billing',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [
        { id: 1, name: 'client', type: 'relationship', relatedTable: 'clients' },
        {
          id: 2,
          name: 'payments',
          type: 'relationship',
          relatedTable: 'payments',
          relationType: 'one-to-many',
        },
        {
          id: 3,
          name: 'margins',
          type: 'relationship',
          relatedTable: 'margins',
          relationType: 'one-to-many',
        },
        {
          id: 4,
          name: 'lines',
          type: 'relationship',
          relatedTable: 'lines',
          relationType: 'one-to-many',
        },
        {
          id: 5,
          name: 'paid',
          type: 'rollup',
          relationshipField: 'payments',
          relatedField: 'amount',
          aggregation: 'SUM',
        },
        {
          id: 6,
          name: 'margin',
          type: 'rollup',
          relationshipField: 'margins',
          relatedField: 'amount',
          aggregation: 'SUM',
        },
        { id: 7, name: 'line_count', type: 'count', relationshipField: 'lines' },
      ],
      permissions: {
        read: ['admin', 'member'],
        fields: [{ field: 'line_count', read: ['admin'] }],
      },
    },
    ...[
      { name: 'clients', read: ['admin', 'member'] },
      { name: 'payments', read: ['admin', 'member'] },
      { name: 'margins', read: ['admin'] },
      { name: 'lines', read: ['admin', 'member'] },
    ].map(({ name, read }, index) => ({
      id: index + 2,
      name,
      fields: [{ id: 1, name: 'amount', type: 'integer' }],
      permissions: { read },
    })),
  ],
} as unknown as App

const invoicePage = {
  name: 'invoice',
  path: '/invoices/:id',
  dataSource: { table: 'invoices', mode: 'single', param: 'id' },
} as unknown as Page

const recordReadsFor = (reader: Parameters<typeof withRecordReads>[2]): unknown =>
  (withRecordReads(invoicePage, billing, reader).dataSource as { reads?: unknown }).reads

describe('withRecordReads', () => {
  test('names every table the record computes a value from, and no table it merely links to', () => {
    expect(recordReadsFor({ session: session('admin') })).toEqual(['payments', 'margins', 'lines'])
  })

  test('never names a table the reader may not read, nor one behind a value she may not read', () => {
    expect(recordReadsFor({ session: session('member') })).toEqual(['payments'])
  })

  test('names nothing to an anonymous reader, who may read none of them', () => {
    expect(recordReadsFor({ session: undefined })).toBeUndefined()
  })

  test('on a session-less mounted surface, the caller role and groups decide', () => {
    const caller = { session: undefined, fieldReader: { role: 'member', groups: [] } }
    expect(recordReadsFor(caller)).toEqual(['payments'])
  })

  test('leaves a page bound to no record, or whose record computes nothing, as it was', () => {
    const reader = { session: session('admin') }
    const plain = { name: 'home', path: '/' } as unknown as Page
    const client = { ...invoicePage, dataSource: { table: 'clients', mode: 'single', param: 'id' } }
    expect(withRecordReads(plain, billing, reader)).toBe(plain)
    expect(withRecordReads(client as Page, billing, reader)).toBe(client as Page)
  })
})
