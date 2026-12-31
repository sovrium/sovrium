/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveGenericSheet, type GenericSheetInput } from './resolve-record-drawer-generic'
import type { DrawerFieldAccess } from './resolve-record-drawer-access'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Component } from '@/domain/models/app/pages/components'
import type { Tables } from '@/domain/models/app/tables'

/** Quotes, pointed at by invoices (a number and a link) and by tags (only a link). */
const tables = [
  {
    id: 1,
    name: 'quotes',
    fields: [{ id: 1, name: 'reference', type: 'single-line-text' }],
    permissions: { read: 'all' },
  },
  {
    id: 2,
    name: 'invoices',
    fields: [
      { id: 1, name: 'invoice_number', type: 'single-line-text' },
      { id: 2, name: 'quote', type: 'relationship', relatedTable: 'quotes' },
    ],
    permissions: { read: 'all' },
  },
  {
    id: 3,
    name: 'tags',
    fields: [{ id: 1, name: 'quote', type: 'relationship', relatedTable: 'quotes' }],
    permissions: { read: 'all' },
  },
] as unknown as Tables

const sheet = { type: 'sheet', dataSource: { table: 'quotes' } } as unknown as Component
const viewer = { userId: 'u-1', role: 'viewer' } as SessionInfo

const sectionsFor = (linkedAccess: Readonly<Record<string, DrawerFieldAccess>> | undefined) => {
  const input: GenericSheetInput = {
    component: sheet,
    tables,
    session: viewer,
    host: linkedAccess === undefined ? undefined : { linkedAccess },
    locale: {},
  }
  return (resolveGenericSheet(input)?.linkedFrom ?? []).map((section) => section.table)
}

describe('resolveGenericSheet: "Linked from" under field rules', () => {
  test('lists every linking table to a reader who reads every field', () => {
    expect(sectionsFor(undefined)).toEqual(['invoices', 'tags'])
  })

  test('leaves a section out when she may not read the field linking it to the record', () => {
    const access = { invoices: { unreadable: ['quote'], unwritable: [] } }
    expect(sectionsFor(access)).toEqual(['tags'])
  })

  test('leaves a section out when she may read none of its other fields', () => {
    const access = { invoices: { unreadable: ['invoice_number'], unwritable: [] } }
    expect(sectionsFor(access)).toEqual(['tags'])
  })

  test('keeps every section for a reader whose only restriction is unwritable fields', () => {
    const access = {
      invoices: { unreadable: [], unwritable: ['invoice_number', 'quote'] },
      tags: { unreadable: [], unwritable: ['quote'] },
    }
    expect(sectionsFor(access)).toEqual(['invoices', 'tags'])
  })
})

describe('resolveGenericSheet: the Comments tab follows the reader’s comment rights', () => {
  const projects = [
    {
      id: 1,
      name: 'projects',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
      comments: { threading: true },
      permissions: { read: 'authenticated', comment: ['admin', 'member'] },
    },
  ] as unknown as Tables
  const sheetOf = (comments: { canReadComments: boolean; canComment: boolean }) =>
    resolveGenericSheet({
      component: { type: 'sheet', id: 's', dataSource: { table: 'projects' } } as never,
      tables: projects,
      session: { userId: 'u', role: 'viewer' } as never,
      host: { comments },
      locale: {} as never,
    })?.tabs.comments

  test('a reader the comment readers leave out is marked so, and may not write', () => {
    expect(sheetOf({ canReadComments: false, canComment: false })).toMatchObject({
      readsComments: false,
      canComment: false,
    })
  })

  test('a reader who reads but may not write gets the tab with no box', () => {
    const tab = sheetOf({ canReadComments: true, canComment: false })
    expect(tab).toMatchObject({ canComment: false })
    expect(tab).not.toHaveProperty('readsComments')
  })
})
