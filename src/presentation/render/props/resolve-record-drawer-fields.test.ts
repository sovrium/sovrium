/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  deriveTableEntries,
  resolveRecordDrawerFieldProp,
  resolveRecordDrawerFields,
} from './resolve-record-drawer-fields'
import type { Component } from '@/domain/models/app/pages/components'
import type { Tables } from '@/domain/models/app/tables'

const tables = [
  {
    name: 'tasks',
    fields: [
      { name: 'title', type: 'single-line-text' },
      { name: 'status', type: 'single-line-text' },
    ],
  },
  {
    name: 'invoices',
    fields: [
      {
        name: 'unit_price',
        type: 'decimal',
        label: 'Prix unitaire',
        description: 'Excluding VAT, in euros.',
      },
      { name: 'client_ref', type: 'single-line-text' },
    ],
  },
] as unknown as Tables

describe('resolveRecordDrawerFields', () => {
  // The drawer's contract is that one component serves EVERY table because the
  // form is DERIVED from the field schema. So omitting `recordFields` still
  // draws every control.
  test('derives one typed control per declared field of the bound table', () => {
    const component = { dataSource: { table: 'tasks' } } as unknown as Component
    expect(resolveRecordDrawerFields(component, tables)).toEqual([
      { name: 'title', type: 'single-line-text' },
      { name: 'status', type: 'single-line-text' },
    ])
  })

  test('carries a derived field label and description onto the entry', () => {
    const component = { dataSource: { table: 'invoices' } } as unknown as Component
    expect(resolveRecordDrawerFields(component, tables)).toEqual([
      {
        name: 'unit_price',
        type: 'decimal',
        label: 'Prix unitaire',
        description: 'Excluding VAT, in euros.',
      },
      { name: 'client_ref', type: 'single-line-text' },
    ])
  })

  test('carries the decimal mark a number is read with, where the page language has its own', () => {
    const component = { dataSource: { table: 'invoices' } } as unknown as Component
    const marksIn = (currentLang: string) =>
      resolveRecordDrawerFields(component, tables, { currentLang })?.map(
        (entry) => entry.decimalMark
      )
    expect(marksIn('fr-FR')).toEqual([',', undefined])
    expect(marksIn('en-GB')).toEqual([undefined, undefined])
  })

  test('returns undefined for a table the config does not declare', () => {
    const component = { dataSource: { table: 'absent' } } as unknown as Component
    expect(resolveRecordDrawerFields(component, tables)).toBeUndefined()
  })

  // A system DETAIL binding has no declared table to derive from; the author's
  // own `recordFields` describe the endpoint envelope instead.
  test('returns undefined for a system-source drawer', () => {
    const component = {
      dataSource: { system: { endpoint: '/api/admin/runs/:id' } },
    } as unknown as Component
    expect(resolveRecordDrawerFields(component, tables)).toBeUndefined()
  })

  test('returns undefined without a component or without tables', () => {
    const component = { dataSource: { table: 'tasks' } } as unknown as Component
    expect(resolveRecordDrawerFields(undefined, tables)).toBeUndefined()
    expect(resolveRecordDrawerFields(component, undefined)).toBeUndefined()
  })
})

describe('resolveRecordDrawerFieldProp', () => {
  const invoices = { dataSource: { table: 'invoices' } } as unknown as Component

  test('derives from the bound table when the author declares no list', () => {
    expect(resolveRecordDrawerFieldProp(undefined, invoices, tables)).toEqual([
      {
        name: 'unit_price',
        type: 'decimal',
        label: 'Prix unitaire',
        description: 'Excluding VAT, in euros.',
      },
      { name: 'client_ref', type: 'single-line-text' },
    ])
  })

  // The field-level `label` reaches a DECLARED list too, not the derived case
  // only.
  test('enriches a declared entry from the bound field', () => {
    const declared = [{ name: 'unit_price', type: 'decimal' }]
    expect(resolveRecordDrawerFieldProp(declared, invoices, tables)).toEqual([
      {
        name: 'unit_price',
        type: 'decimal',
        label: 'Prix unitaire',
        description: 'Excluding VAT, in euros.',
      },
    ])
  })

  test('the entry override wins over the bound field', () => {
    const declared = [{ name: 'unit_price', type: 'decimal', label: 'Montant HT' }]
    expect(resolveRecordDrawerFieldProp(declared, invoices, tables)).toEqual([
      {
        name: 'unit_price',
        type: 'decimal',
        label: 'Montant HT',
        description: 'Excluding VAT, in euros.',
      },
    ])
  })

  test('an entry with nothing to resolve from keeps exactly what it declared', () => {
    const declared = [{ name: 'client_ref', type: 'single-line-text' }]
    expect(resolveRecordDrawerFieldProp(declared, invoices, tables)).toEqual([
      { name: 'client_ref', type: 'single-line-text' },
    ])
  })

  // A system DETAIL endpoint has no table behind it, so the per-entry override
  // is the only naming such an entry can have.
  test('keeps a system-bound entry label with no table to resolve from', () => {
    const system = {
      dataSource: { system: { endpoint: '/api/tables/runs/records/:id', param: 'id' } },
    } as unknown as Component
    const declared = [
      { name: 'status', type: 'single-line-text', label: 'État' },
      { name: 'attempt_count', type: 'integer' },
    ]
    expect(resolveRecordDrawerFieldProp(declared, system, tables)).toEqual(declared)
  })
})

describe('the relationship overlay', () => {
  const linked = [
    {
      name: 'engagements',
      fields: [
        {
          name: 'client',
          type: 'relationship',
          relatedTable: 'clients',
          relationType: 'many-to-one',
          displayField: 'name',
        },
        { name: 'lead', type: 'relationship', relatedTable: 'people', required: true },
        { name: 'tags', type: 'relationship', relatedTable: 'tags', allowMultiple: true },
      ],
    },
  ] as unknown as Tables
  const engagements = { dataSource: { table: 'engagements' } } as unknown as Component

  // The drawer offers a single-valued link as a picker over the related table,
  // named by its displayField — the form's control, not a key in a text box.
  test('carries a single-valued link its related table and display field', () => {
    const declared = [{ name: 'client', type: 'relationship', label: 'Client' }]
    expect(resolveRecordDrawerFieldProp(declared, engagements, linked)).toEqual([
      {
        name: 'client',
        type: 'relationship',
        label: 'Client',
        relatedTable: 'clients',
        displayField: 'name',
      },
    ])
  })

  test('marks a required link, which offers no Clear control', () => {
    expect(resolveRecordDrawerFields(engagements, linked)?.[1]).toEqual({
      name: 'lead',
      type: 'relationship',
      relatedTable: 'people',
      required: true,
    })
  })

  test('carries a multi-valued link with its related table, for the chips and picker', () => {
    expect(resolveRecordDrawerFields(engagements, linked)?.[2]).toMatchObject({
      name: 'tags',
      type: 'relationship',
      allowMultiple: true,
    })
  })

  test('carries a field holding several people as such, and a single person as a plain user', () => {
    const notes = [
      {
        name: 'meeting_notes',
        fields: [
          { name: 'attendees', type: 'user', allowMultiple: true },
          { name: 'owner', type: 'user' },
        ],
      },
    ] as unknown as Tables
    const entries = resolveRecordDrawerFields(
      { dataSource: { table: 'meeting_notes' } } as unknown as Component,
      notes
    )
    expect(entries?.[0]).toMatchObject({ name: 'attendees', type: 'user', allowMultiple: true })
    expect(entries?.[1]).not.toHaveProperty('allowMultiple')
  })
})

const readOnlyNames = (entries: ReturnType<typeof resolveRecordDrawerFields>) =>
  (entries ?? []).filter((entry) => entry.readOnly === true).map((entry) => entry.name)

describe('read-only entries', () => {
  const quotes = [
    {
      name: 'quotes',
      fields: [
        { name: 'client', type: 'single-line-text' },
        { name: 'reference', type: 'autonumber' },
        { name: 'vat', type: 'formula', formula: 'amount * 0.2' },
        { name: 'summary', type: 'ai-summary', sourceFields: ['client'] },
        { name: 'created_at', type: 'created-at' },
        { name: 'updated_by', type: 'updated-by' },
        {
          name: 'visits',
          type: 'relationship',
          relatedTable: 'visits',
          relationType: 'one-to-many',
        },
        { name: 'stars', type: 'rating', max: 5, default: 3 },
      ],
    },
  ] as unknown as Tables
  const sheet = { dataSource: { table: 'quotes' } } as unknown as Component

  test('marks computed, AI and stamped fields, and the one-to-many side of a link, read-only', () => {
    expect(readOnlyNames(resolveRecordDrawerFields(sheet, quotes))).toEqual([
      'reference',
      'vat',
      'summary',
      'created_at',
      'updated_by',
      'visits',
    ])
  })

  test('carries what a typed control reads: a rating its scale, a new record its default', () => {
    expect(resolveRecordDrawerFields(sheet, quotes)?.[7]).toMatchObject({
      name: 'stars',
      max: 5,
      defaultValue: '3',
    })
  })

  test('leaves a DECLARED entry writable, whatever its type', () => {
    const declared = [{ name: 'summary', type: 'ai-summary' }]
    expect(resolveRecordDrawerFieldProp(declared, sheet, quotes)).toEqual([
      { name: 'summary', type: 'ai-summary' },
    ])
  })
})

describe('the value labels overlay', () => {
  const orders = [
    {
      name: 'orders',
      fields: [
        { name: 'fulfilment', type: 'single-line-text' },
        {
          name: 'stage',
          type: 'single-select',
          options: [
            { value: 'packing', label: 'Packing' },
            { value: 'shipped', label: 'Left the warehouse' },
            { value: 'held', label: 'held' },
          ],
        },
      ],
    },
  ] as unknown as Tables
  const sheet = { dataSource: { table: 'orders' } } as unknown as Component
  const labelsOf = (declared: unknown, component: Component = sheet): unknown =>
    (resolveRecordDrawerFieldProp(declared, component, orders) as ReadonlyArray<object>).map(
      (entry) => (entry as { readonly valueLabels?: unknown }).valueLabels
    )

  test('carries an entry map as written', () => {
    const declared = [
      { name: 'fulfilment', type: 'single-line-text', valueLabels: { done: 'Shipped' } },
    ]
    expect(labelsOf(declared)).toEqual([{ done: 'Shipped' }])
  })

  // The grid's rule: a renamed option keeps its chip, an unmapped one its own label.
  test('renames an option over its option labels, which a value it leaves out keeps', () => {
    const declared = [
      { name: 'stage', type: 'single-select', valueLabels: { packing: 'Being packed' } },
    ]
    expect(labelsOf(declared)).toEqual([{ packing: 'Being packed', shipped: 'Left the warehouse' }])
  })

  test('reads a derived option field by its option labels', () => {
    expect(labelsOf(undefined)).toEqual([
      undefined,
      { packing: 'Packing', shipped: 'Left the warehouse' },
    ])
  })

  test('keeps a system-bound entry map, with no table to fold options from', () => {
    const system = {
      dataSource: { system: { endpoint: '/api/admin/forms/contact/submissions/:id' } },
    } as unknown as Component
    const declared = [
      { name: 'status', type: 'single-line-text', valueLabels: { done: 'processed' } },
    ]
    expect(labelsOf(declared, system)).toEqual([{ done: 'processed' }])
  })
})

describe('a button field in the derived entries', () => {
  const deals = {
    name: 'deals',
    fields: [
      { name: 'name', type: 'single-line-text' },
      {
        name: 'mark_won',
        type: 'button',
        label: 'Mark won',
        action: 'automation',
        automation: 'mark-deal-won',
      },
      {
        name: 'open_brief',
        type: 'button',
        label: 'Open brief',
        action: 'url',
        url: '/briefs?deal=$record.name',
      },
    ],
  } as unknown as Tables[number]

  // The sheet reads this entry to draw the button.
  test('carries the button the grid draws, named by its label', () => {
    const entries = deriveTableEntries(deals, [deals])
    expect(entries.find((entry) => entry.name === 'mark_won')).toMatchObject({
      button: { label: 'Mark won', action: 'automation', automation: 'mark-deal-won' },
    })
    expect(entries.find((entry) => entry.name === 'open_brief')).toMatchObject({
      button: { label: 'Open brief', action: 'url', url: '/briefs?deal=$record.name' },
    })
  })
})
