/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withListDrawn } from './list-body-access'
import type { DataSourceDb } from './data-source-contracts'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Component } from '@/domain/models/app/pages/components'

/** A price list whose cost is for admins: every signed-in reader reads the rest. */
const app = {
  name: 'price-list',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'items',
      fields: [
        { id: 1, name: 'item_name', type: 'single-line-text' },
        { id: 2, name: 'unit_cost', type: 'decimal' },
        { id: 3, name: 'shelf', type: 'single-line-text' },
      ],
      permissions: {
        read: ['authenticated'],
        fields: [{ field: 'unit_cost', read: ['admin'] }],
      },
    },
  ],
} as unknown as App

const db = {
  readReaderRows: () => Promise.resolve({ admission: { kind: 'no-row' } }),
  fetchRecords: () => Promise.resolve([]),
  countRecords: () => Promise.resolve(0),
} as unknown as DataSourceDb

const member: SessionInfo = { userId: 'u1', role: 'member' }
const admin: SessionInfo = { userId: 'u2', role: 'admin' }

const listOf = (itemTemplate: object): Component =>
  ({
    type: 'list',
    dataSource: { table: 'items' },
    listDisplay: { itemTemplate },
    props: { _listDisplay: { itemTemplate } },
  }) as unknown as Component

const templatesOf = (component: Component): readonly unknown[] => [
  (component as unknown as { readonly listDisplay: { readonly itemTemplate: unknown } }).listDisplay
    .itemTemplate,
  (component.props as { readonly _listDisplay: { readonly itemTemplate: unknown } })._listDisplay
    .itemTemplate,
]

describe('a list item template, as its reader may see it', () => {
  test('leaves out an entry printing a field the reader may not read, in the template and the island props', async () => {
    const list = listOf({ title: '$record.item_name', badge: '$record.unit_cost' })
    const drawn = await withListDrawn(list, { app, session: member, db })
    templatesOf(drawn).forEach((template) =>
      expect(template).toEqual({ title: '$record.item_name' })
    )
    expect(JSON.stringify(drawn)).not.toContain('unit_cost')
  })

  test('leaves out a metadata entry on such a field, and the metadata list once empty', async () => {
    const list = listOf({
      title: '$record.item_name',
      metadata: [{ field: 'unit_cost', format: 'currency' }, { field: 'shelf' }],
    })
    const drawn = await withListDrawn(list, { app, session: member, db })
    expect(templatesOf(drawn)[0]).toEqual({
      title: '$record.item_name',
      metadata: [{ field: 'shelf' }],
    })
    const costOnly = listOf({ title: '$record.item_name', metadata: [{ field: 'unit_cost' }] })
    expect(templatesOf(await withListDrawn(costOnly, { app, session: member, db }))[0]).toEqual({
      title: '$record.item_name',
    })
  })

  test('leaves out for a visitor an entry printing a field kept to signed-in readers, with sign-in or without', async () => {
    const [items] = app.tables!
    const permissions = { read: 'all', fields: [{ field: 'unit_cost', read: 'authenticated' }] }
    const signIn = { ...app, tables: [{ ...items, permissions }] } as unknown as App
    const { auth: _auth, ...noAuth } = signIn
    const list = listOf({ title: '$record.item_name', body: '$record.unit_cost' })
    const [forNobody, forVisitor, forMember] = await Promise.all([
      withListDrawn(list, { app: noAuth as App, session: undefined, db }),
      withListDrawn(list, { app: signIn, session: undefined, db }),
      withListDrawn(list, { app: signIn, session: member, db }),
    ])
    expect(templatesOf(forNobody)[0]).toEqual({ title: '$record.item_name' })
    expect(templatesOf(forVisitor)[0]).toEqual({ title: '$record.item_name' })
    expect(templatesOf(forMember)[0]).toHaveProperty('body')
  })

  test('keeps every entry for a reader who reads every field it prints', async () => {
    const template = { title: '$record.item_name', subtitle: 'Cost: $record.unit_cost' }
    const drawn = await withListDrawn(listOf(template), { app, session: admin, db })
    templatesOf(drawn).forEach((own) => expect(own).toEqual(template))
  })
})
