/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { padChainsOf, type PadChain } from './pad-places'
import { pageAskedFor } from './pad-record-bindings'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'

const pad = { type: 'signature-pad', field: 'client_signature', statement: 'I approve.' }

const rows = (dataSource: object, ...children: readonly object[]) => ({
  ...{ type: 'container', dataSource, children },
})

const eq = (field: string, value: unknown) => ({ field, operator: 'eq', value })

/** One record of `table`, named by the page's `id`. */
const single = (table: string, rest: object = {}) => ({
  ...{ table, mode: 'single', param: 'id' },
  ...rest,
})

const app = {
  name: 'desk',
  tables: [
    { name: 'quotes', fields: [{ name: 'client_id' }, { name: 'slug' }] },
    { name: 'clients', fields: [{ name: 'code' }] },
  ],
} as unknown as App

const QUOTE = { id: 100, client_id: 7, slug: 'atelier' }

/** What asking `page` for quote 100 (`stored`) gives, and the tables it read. */
const askedOf = async (
  page: object,
  stored: Readonly<Record<string, unknown>> | 'gone' = QUOTE,
  lang = 'en'
) => {
  const reads: string[] = []
  const db = {
    fetchSingleRecord: async (table: string) => {
      reads.push(table)
      return stored === 'gone' ? undefined : stored
    },
    fetchRecords: async (table: string) => {
      reads.push(table)
      return []
    },
  }
  const declared = { name: 'p', path: '/p', ...page } as unknown as Page
  const chain = padChainsOf(declared.components, 'client_signature', () => true)[0] as PadChain
  const signed = { table: 'quotes', recordId: '100' }
  const asked = await pageAskedFor(declared, chain, signed, { app, db: db as never, lang })
  return {
    ...{ reads, params: asked?.params, page: asked?.bindings.page },
    pageRows: asked?.bindings.pageRows,
    bound: asked && [...asked.bindings.of.values()],
  }
}

describe('pageAskedFor', () => {
  test('names the record of a page by the segment of its address, with nothing read', async () => {
    const dataSource = { table: 'quotes', mode: 'single', param: 'id' }
    expect(await askedOf({ path: '/quotes/:id', dataSource, components: [pad] })).toMatchObject({
      ...{ params: { id: '100' }, page: { dataSource }, reads: [] },
    })
  })

  test('asks a list for the record under its own conditions, less how many rows it shows', async () => {
    const filter = [eq('status', 'sent')]
    const list = { table: 'quotes', filter, limit: 5, sort: [], pagination: { pageSize: 1 } }
    const { bound } = await askedOf({ components: [rows(list, pad)] })
    expect(bound).toEqual([{ table: 'quotes', filter: [...filter, eq('id', '100')] }])
  })

  test('follows the link to the record around it, up to the page', async () => {
    const page = {
      path: '/clients/:id',
      dataSource: { table: 'clients', mode: 'single', param: 'id' },
      components: [rows({ table: 'quotes', filter: [eq('client_id', '$record.id')] }, pad)],
    }
    expect(await askedOf(page)).toMatchObject({ params: { id: '7' }, reads: ['quotes'] })
    // A quote of no client is in no client's rows; nor is one that is gone.
    expect((await askedOf(page, { ...QUOTE, client_id: null })).params).toBeUndefined()
    expect((await askedOf(page, 'gone')).params).toBeUndefined()
  })

  test('leaves out a condition on the address, and a link by another operator', async () => {
    const filter = [
      eq('client_id', '$param.client'),
      eq('status', '$query.status'),
      { field: 'client_id', operator: 'neq', value: '$record.id' },
      eq('owner', '$currentUser.email'),
    ]
    const { bound } = await askedOf({
      path: '/clients/:client',
      components: [rows({ table: 'clients' }, rows({ table: 'quotes', filter }, pad))],
    })
    expect(bound).toEqual([
      { table: 'clients' },
      { table: 'quotes', filter: [eq('owner', '$currentUser.email'), eq('id', '100')] },
    ])
  })

  test('looks for the record around among its rows when nothing names it', async () => {
    const dataSource = { table: 'clients', mode: 'single', param: 'id' }
    const page = { path: '/c/:id', dataSource, components: [rows({ table: 'quotes' }, pad)] }
    const { page: own, pageRows } = await askedOf(page)
    expect(own).toEqual({})
    expect(pageRows).toEqual({ table: 'clients' })
  })

  test('refuses two records one segment would have to name', async () => {
    const linked = single('quotes', { filter: [eq('client_id', '$record.id')] })
    const page = {
      path: '/p/:id',
      dataSource: single('clients'),
      components: [rows(linked, pad)],
    }
    expect((await askedOf(page)).params).toBeUndefined()
    expect((await askedOf(page, { ...QUOTE, client_id: 100 })).params).toEqual({ id: '100' })
  })

  test('reads the segment of a collection from the field its language names', async () => {
    const collection = { table: 'quotes', slugField: { en: 'slug', fr: 'slug_fr' } }
    const page = { path: { en: '/q/:slug', fr: '/d/:slug_fr' }, collection, components: [pad] }
    expect((await askedOf(page)).params).toEqual({ slug: 'atelier' })
    expect((await askedOf(page, { ...QUOTE, slug_fr: 'l-atelier' }, 'fr')).params).toEqual({
      slug_fr: 'l-atelier',
    })
    // No address in that language: no page of it holds the record.
    expect((await askedOf(page, QUOTE, 'fr')).params).toBeUndefined()
  })

  test('answers no page for a pad of another table, of none, or in a form of the page record', async () => {
    const dataSource = { table: 'quotes', mode: 'single', param: 'id' }
    const form = { type: 'form', dataSource: { table: 'quotes' }, children: [pad] }
    for (const page of [
      { components: [pad] },
      { components: [rows({ table: 'clients' }, pad)] },
      { path: '/q/:id', dataSource, components: [form] },
    ]) {
      expect((await askedOf(page)).bound).toBeUndefined()
    }
  })
})
