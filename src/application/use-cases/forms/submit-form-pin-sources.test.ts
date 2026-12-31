/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { asPageCompares, recordSourceOf } from './submit-form-pin-sources'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'

/** A page bound to one ticket whose opener is one of `value`. */
const ticketPage = (value: unknown) =>
  ({
    name: 'ticket',
    path: '/ticket/:id',
    dataSource: {
      table: 'tickets',
      mode: 'single',
      filter: [{ field: 'opened_by', operator: 'in', value }],
    },
  }) as unknown as Page

const ada = { userId: 'u-1', email: 'ada@example.com', role: 'member' }

describe('recordSourceOf — a list naming the submitter', () => {
  test('resolves a known reference inside a list entry by entry', () => {
    const source = recordSourceOf(ticketPage(['$currentUser.email', 'desk@example.com']), ada)
    expect(source?.pageClause).toEqual({
      and: [{ field: 'opened_by', operator: 'in', value: ['ada@example.com', 'desk@example.com'] }],
    })
  })

  test('admits nothing to a visitor who is not signed in', () => {
    expect(recordSourceOf(ticketPage(['$currentUser.email', 'desk@example.com']), undefined)).toBe(
      undefined
    )
  })

  test('admits nothing when one entry is a spelling the engine does not resolve', () => {
    expect(recordSourceOf(ticketPage(['$CurrentUser.email', 'desk@example.com']), ada)).toBe(
      undefined
    )
  })

  test('keeps a list naming no one as written', () => {
    expect(recordSourceOf(ticketPage(['desk@example.com']), ada)?.pageClause).toEqual({
      and: [{ field: 'opened_by', operator: 'in', value: ['desk@example.com'] }],
    })
  })
})

describe('asPageCompares — a page filtering by a field holding several values', () => {
  const app = {
    name: 'help-desk',
    tables: [
      {
        name: 'tickets',
        fields: [
          { name: 'topics', type: 'multi-select', options: ['law', 'tax'] },
          {
            name: 'labels',
            type: 'relationship',
            relatedTable: 'labels',
            relationType: 'many-to-many',
          },
        ],
      },
      { name: 'labels', fields: [{ name: 'name', type: 'single-line-text' }] },
    ],
  } as unknown as App
  const page = {
    path: '/tickets/:slug',
    collection: {
      table: 'tickets',
      slugField: 'slug',
      filter: [
        { field: 'topics', operator: 'neq', value: 'law' },
        { field: 'labels', operator: 'neq', value: 5 },
        { field: 'status', operator: 'eq', value: 'open' },
      ],
    },
  } as unknown as Page

  test('compares the values held, and the links of a many-to-many', () => {
    const source = recordSourceOf(page, undefined)
    expect(asPageCompares(app, source!, undefined).pageClause).toEqual({
      and: [
        { field: 'topics', operator: 'holdsNoListMember', value: ['law'] },
        {
          field: 'labels',
          operator: 'matchesLinkedRecords',
          value: expect.objectContaining({ operator: 'notEquals', relatedTable: 'labels' }),
        },
        { field: 'status', operator: 'equals', value: 'open' },
      ],
    })
  })
})
