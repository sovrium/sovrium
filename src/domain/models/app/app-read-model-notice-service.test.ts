/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readModelHiddenFieldNotices } from './app-read-model-notice-service'
import type { App } from '@/domain/models/app'

const APP = {
  name: 'ledger',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        {
          id: 2,
          name: 'invoices',
          type: 'relationship',
          relatedTable: 'invoices',
          relationType: 'one-to-many',
          foreignKey: 'client',
        },
      ],
      permissions: { read: 'authenticated' },
    },
    {
      id: 2,
      name: 'invoices',
      fields: [
        { id: 1, name: 'number', type: 'single-line-text' },
        {
          id: 2,
          name: 'client',
          type: 'relationship',
          relatedTable: 'clients',
          relationType: 'many-to-one',
        },
        { id: 3, name: 'margin', type: 'integer' },
        { id: 4, name: 'status', type: 'single-line-text' },
      ],
      permissions: { read: 'authenticated', fields: [{ field: 'margin', read: ['admin'] }] },
    },
  ],
  readModels: [
    {
      name: 'big',
      kind: 'query',
      table: 'invoices',
      fields: ['number'],
      where: [
        { field: 'margin', operator: 'gte', value: 250 },
        { field: 'margin', operator: 'lte', value: 900 },
        { field: 'status', operator: 'eq', value: 'open' },
      ],
    },
    {
      name: 'by-client',
      kind: 'query',
      table: 'clients',
      fields: ['name'],
      include: [
        {
          field: 'invoices',
          fields: ['number'],
          where: [{ field: 'margin', operator: 'gt', value: 1 }],
        },
      ],
    },
    {
      name: 'steered',
      kind: 'query',
      params: [{ name: 'least', type: 'number' }],
      table: 'invoices',
      fields: ['number'],
      where: [{ field: 'margin', operator: 'gte', value: '$params.least' }],
    },
  ],
} as unknown as App

describe('readModelHiddenFieldNotices', () => {
  const notices = readModelHiddenFieldNotices(APP)

  test('names once each read model, table and field an authored condition reads that a reader may not', () => {
    expect(notices.filter((notice) => notice.startsWith("Read model 'big'"))).toEqual([
      expect.stringContaining("filters on 'margin' of table 'invoices', which "),
    ])
    expect(notices[0]).toContain('"member"')
    expect(notices[0]).toEndWith('may not read: the rows it answers them follow that field.')
  })

  test("names an include's condition on the linked table", () => {
    expect(notices).toContainEqual(
      expect.stringContaining("Read model 'by-client' filters on 'margin' of table 'invoices'")
    )
  })

  test('leaves out a readable field and a condition a param steers', () => {
    expect(notices.join('\n')).not.toContain("'status'")
    expect(notices.join('\n')).not.toContain("'steered'")
  })
})
