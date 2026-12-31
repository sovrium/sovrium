/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { adaptZiteSnapshot, ZITE_DATABASE_PATH } from './zite-adapter-service'

const ASSET = `assets/${'d'.repeat(64)}.pdf`

const database = {
  id: 'db1',
  name: 'Northwind Ops',
  tables: [
    {
      id: 'tCus',
      name: 'Customers',
      primaryFieldId: 'fName',
      fields: [{ id: 'fStale', name: 'Stale', type: 'single_line_text' }],
      views: [
        {
          id: 'v1',
          name: 'Grid view',
          type: 'grid',
          config: {
            sorts: [{ fieldId: 'fName', direction: 'desc' }],
            hiddenFieldIds: ['fTier'],
            orderedFieldIds: ['fName', 'fTier', 'fOrders'],
          },
        },
      ],
    },
    { id: 'tOrd', name: 'Orders', fields: [] },
  ],
}

const customerFields = {
  fields: [
    { id: 'fName', name: 'Company', type: 'single_line_text', template: {} },
    {
      id: 'fTier',
      name: 'Tier',
      type: 'single_select',
      template: { options: [{ label: 'Gold', color: 'yellow', value: 'opt_gold' }] },
    },
    {
      id: 'fOrders',
      name: 'Orders',
      type: 'linked_record',
      template: { tableId: 'tOrd', allowMultiple: true, inverseFieldId: 'fCust' },
    },
    { id: 'fFiles', name: 'Files', type: 'attachments', template: {} },
    { id: 'fSrc', name: 'Source', type: 'source', template: {} },
    { id: 'fRate', name: 'Rate', type: 'rating', template: { maxRating: 5 } },
    {
      id: 'fLook',
      name: 'Look',
      type: 'lookup',
      template: { linkedRecordFieldId: 'fOrders', lookupFieldId: 'fNum' },
    },
    {
      id: 'fTax',
      name: 'Tax',
      type: 'formula',
      template: { expression: '{Amount} * 1.2', resultType: 'number' },
    },
  ],
}

const files = new Map<string, unknown>([
  [ZITE_DATABASE_PATH, database],
  ['raw/tables/tCus/fields.json', customerFields],
  [
    'raw/tables/tCus/records-0001.json',
    {
      records: [
        {
          id: 'r1',
          createdAt: '2026-09-01T10:00:00.000Z',
          data: {
            fName: 'Acme',
            fTier: 'Gold',
            fOrders: ['o1', 'o2'],
            fFiles: [
              { url: 'https://files.example/a/invoice.pdf', filename: 'invoice.pdf' },
              { url: 'https://files.example/a/skipped.pdf', filename: 'skipped.pdf' },
            ],
            fSrc: { type: 'manual' },
            fRate: 0,
          },
        },
        { id: 'r2', data: { fName: '', fTier: null, fOrders: [], fFiles: [] } },
      ],
    },
  ],
  [
    'raw/sovrium-attachments.json',
    [{ source: 'https://files.example/a/invoice.pdf', filename: 'invoice.pdf', asset: ASSET }],
  ],
])

const read = adaptZiteSnapshot({ databaseId: 'db1', files })
const customers = read.base.tables.find((table) => table.sourceId === 'tCus')
const options = (id: string) => customers?.fields.find((field) => field.sourceId === id)?.options

describe('adaptZiteSnapshot', () => {
  test('reads one table per Zite table, its fields from the fields listing', () => {
    expect(read.base).toMatchObject({ tool: 'zite', name: 'Northwind Ops' })
    expect(read.base.tables.map((table) => table.name)).toEqual(['Customers', 'Orders'])
    expect(customers?.fields.map((field) => field.sourceId)).not.toContain('fStale')
    expect(customers?.fields.find((field) => field.sourceId === 'fName')?.primary).toBe(true)
    expect(read.identities).toEqual({ tCus: 'source-id', tOrd: 'source-id' })
  })

  test('translates Zite template keys into the keys the mapper reads', () => {
    expect(options('fOrders')).toEqual({
      linkedTableId: 'tOrd',
      inverseLinkFieldId: 'fCust',
      allowMultiple: true,
    })
    expect(options('fTier')).toEqual({ choices: [{ name: 'Gold', color: 'yellow' }] })
    expect(options('fRate')).toEqual({ max: 5 })
    expect(options('fLook')).toEqual({ recordLinkFieldId: 'fOrders', fieldIdInLinkedTable: 'fNum' })
    expect(options('fTax')).toEqual({ expression: '{Amount} * 1.2', result: { type: 'number' } })
  })

  test('reads links, attachments, structured and empty values', () => {
    const [first, second] = customers?.records ?? []
    expect(first?.values['fOrders']).toEqual([
      { kind: 'link', table: 'tOrd', record: 'o1' },
      { kind: 'link', table: 'tOrd', record: 'o2' },
    ])
    expect(first?.values['fFiles']).toEqual([
      { kind: 'attachment', filename: 'invoice.pdf', asset: ASSET },
      { kind: 'attachment', filename: 'skipped.pdf' },
    ])
    expect(first?.values['fSrc']).toBe('{"type":"manual"}')
    expect(first?.values['fRate']).toBe(0)
    expect(first?.createdAt).toBe('2026-09-01T10:00:00.000Z')
    expect(second?.values).toEqual({})
  })

  test('reads a grid view without its hidden fields, with its sorts', () => {
    expect(customers?.views[0]).toEqual({
      sourceId: 'v1',
      name: 'Grid view',
      kind: 'grid',
      filters: [],
      sorts: [{ field: 'fName', direction: 'desc' }],
      visibleFields: ['fName', 'fOrders'],
    })
  })

  test('names Zite workflows and apps as never importable', () => {
    expect(read.base.neverImportable.map((item) => item.what)).toEqual([
      'Zite workflows',
      'Zite apps',
    ])
  })
})
