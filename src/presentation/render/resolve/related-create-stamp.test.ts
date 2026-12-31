/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  creatableTablesOf,
  relatedCreateOverlay,
} from '@/presentation/render/props/related-create-gates'
import { markRelatedCreates } from './related-create-stamp'
import type { App } from '@/domain/models/app'
import type { Component } from '@/domain/models/app/pages/components'

const link = {
  name: 'company',
  type: 'relationship',
  relatedTable: 'companies',
  displayField: 'name',
  allowCreate: true,
}

const appWith = (overrides: {
  readonly create?: unknown
  readonly auth?: unknown
  readonly field?: Readonly<Record<string, unknown>>
}): App =>
  ({
    name: 'contacts',
    ...(overrides.auth === undefined ? {} : { auth: overrides.auth }),
    tables: [
      {
        id: 1,
        name: 'companies',
        permissions: { read: 'all', create: overrides.create ?? ['admin'] },
        fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
      },
      { id: 2, name: 'contacts', fields: [{ ...link, ...overrides.field }] },
    ],
  }) as unknown as App

const auth = { strategies: [{ type: 'emailAndPassword' }] }
const page = [
  { type: 'container', children: [{ type: 'form' }, { type: 'text' }] },
  { type: 'sheet', dataSource: { table: 'contacts' } },
] as unknown as readonly Component[]

/** What the nested form, its text sibling and the sheet were stamped with. */
const stamps = (marked: readonly Component[]) => {
  const [form, text] = (marked[0]?.children ?? []) as readonly Component[]
  return [form, text, marked[1]].map((node) => creatableTablesOf(node?.props))
}

describe('markRelatedCreates', () => {
  test('stamps a nested form and a sheet for a reader who may create, and nothing else', () => {
    const session = { userId: 'u1', role: 'admin' }
    const marked = markRelatedCreates(page, { app: appWith({ auth }), session })
    expect(stamps(marked)).toEqual([['companies'], [], ['companies']])
  })

  test('returns the page by reference for a reader who may not create', () => {
    const app = appWith({ auth })
    expect(markRelatedCreates(page, { app, session: { userId: 'u2', role: 'member' } })).toBe(page)
    expect(markRelatedCreates(page, { app, session: undefined })).toBe(page)
  })

  test('without auth, offers a visitor only a table open to everyone', () => {
    const shut = { app: appWith({ create: ['admin'] }), session: undefined }
    const open = { app: appWith({ create: 'all' }), session: undefined }
    expect(markRelatedCreates(page, shut)).toBe(page)
    expect(stamps(markRelatedCreates(page, open))[2]).toEqual(['companies'])
  })

  test('returns the page by reference when no link says allowCreate', () => {
    const app = appWith({ create: 'all', field: { allowCreate: false } })
    expect(markRelatedCreates(page, { app, session: undefined })).toBe(page)
  })
})

describe('relatedCreateOverlay', () => {
  test('answers only a link that allows it, names its records and points at a creatable table', () => {
    const offered = { createsRelated: true } as const
    expect(relatedCreateOverlay(link, ['companies'])).toEqual(offered)
    expect(relatedCreateOverlay(link, [])).toEqual({})
    expect(relatedCreateOverlay(link, undefined)).toEqual({})
    expect(relatedCreateOverlay({ ...link, allowCreate: undefined }, ['companies'])).toEqual({})
    expect(relatedCreateOverlay({ ...link, displayField: undefined }, ['companies'])).toEqual({})
    expect(relatedCreateOverlay({ ...link, type: 'user' }, ['companies'])).toEqual({})
  })
})
