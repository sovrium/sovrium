/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  narrowSharedAnswer,
  sharedFieldNames,
  sharedPresenceNames,
  sharedSearchableNames,
  sourceTableOf,
  strictestMasking,
} from './record-share-grant-service'
import type { App, Table } from '@/domain/models/app'

const app = {
  name: 'budgets',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'budgets',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'cost_centre', type: 'single-line-text' },
        { id: 3, name: 'margin_note', type: 'single-line-text' },
        { id: 4, name: 'supplier_iban', type: 'single-line-text', writeOnly: true },
        { id: 5, name: 'payment_card', type: 'single-line-text' },
        {
          id: 6,
          name: 'supplier',
          type: 'relationship',
          relatedTable: 'suppliers',
          relationType: 'many-to-one',
        },
        {
          id: 7,
          name: 'supplier_city',
          type: 'lookup',
          relationshipField: 'supplier',
          relatedField: 'city',
        },
      ],
      dataProtection: [
        {
          detect: 'card-number',
          fields: ['payment_card'],
          action: 'mask',
          revealTo: ['member'],
        },
      ],
      permissions: {
        read: ['admin', 'member'],
        fields: [
          { field: 'cost_centre', read: ['admin', 'member'] },
          { field: 'margin_note', read: ['admin'] },
        ],
      },
    },
    { id: 2, name: 'suppliers', fields: [], permissions: { read: ['admin'] } },
  ],
} as unknown as App

const budgets = app.tables?.[0] as Table
const viewer = { role: 'viewer', groups: [] }
const member = { role: 'member', groups: [] }
const admin = { role: 'admin', groups: [], adminEquivalent: true }

const formulaApp = {
  ...app,
  tables: [
    {
      ...budgets,
      fields: [
        ...budgets.fields,
        { id: 8, name: 'margin_value', type: 'decimal' },
        { id: 9, name: 'margin_ratio', type: 'formula', formula: 'margin_value / 2' },
        { id: 10, name: 'margin_label', type: 'formula', formula: "margin_ratio || ' %'" },
        { id: 11, name: 'title_upper', type: 'formula', formula: 'UPPER(title)' },
        { id: 12, name: 'city_label', type: 'formula', formula: "supplier_city || '!'" },
      ],
      permissions: {
        ...budgets.permissions,
        fields: [
          ...(budgets.permissions?.fields ?? []),
          { field: 'margin_value', read: ['admin'] },
        ],
      },
    },
    app.tables?.[1],
  ],
} as unknown as App
const formulaBudgets = formulaApp.tables?.[0] as Table

const keptFor = (readsTable: (name: string) => boolean) =>
  sharedFieldNames({
    app: formulaApp,
    table: formulaBudgets,
    people: [member, admin],
    readsTable,
    readsFiles: () => true,
  })

describe('sharedFieldNames, formulas', () => {
  test('a formula over a formula over a hidden field is left out, with both', () => {
    const kept = keptFor(() => true)
    expect(kept.has('margin_value')).toBe(false)
    expect(kept.has('margin_ratio')).toBe(false)
    expect(kept.has('margin_label')).toBe(false)
    expect(kept.has('title_upper')).toBe(true)
  })

  test('a formula over a lookup is left out when the lookup is, and kept when it is', () => {
    expect(keptFor((name) => name !== 'suppliers').has('city_label')).toBe(false)
    expect(keptFor(() => true).has('city_label')).toBe(true)
  })
})

describe('sharedFieldNames', () => {
  test('keeps only what every person along the chain reads, never a write-only field', () => {
    const kept = sharedFieldNames({
      app,
      table: budgets,
      people: [viewer, admin],
      readsTable: () => true,
      readsFiles: () => true,
    })
    expect([...kept]).toEqual(['title', 'payment_card', 'supplier', 'supplier_city'])
  })

  test('leaves out a link, and what is drawn through it, from a table the recipient cannot read', () => {
    const kept = sharedFieldNames({
      app,
      table: budgets,
      people: [viewer, member],
      readsTable: (name) => name !== 'suppliers',
      readsFiles: () => true,
    })
    expect(kept.has('supplier')).toBe(false)
    expect(kept.has('supplier_city')).toBe(false)
    expect(kept.has('title')).toBe(true)
  })

  test('leaves out a field whose files the recipient may not read', () => {
    const kept = sharedFieldNames({
      app,
      table: budgets,
      people: [viewer],
      readsTable: () => true,
      readsFiles: (name) => name !== 'title',
    })
    expect(kept.has('title')).toBe(false)
  })

  test('names the table a lookup draws from through its link', () => {
    const lookup = budgets.fields.find((field) => field.name === 'supplier_city')
    expect(lookup && sourceTableOf(budgets, lookup)).toBe('suppliers')
  })
})

describe('strictestMasking', () => {
  test('masks a value when any person along the chain reads it masked', () => {
    const card = '4242 4242 4242 4242'
    expect(strictestMasking(app, 'budgets', [member], { payment_card: card })['payment_card']).toBe(
      card
    )
    expect(
      strictestMasking(app, 'budgets', [member, viewer], { payment_card: card })['payment_card']
    ).not.toBe(card)
  })
})

describe('sharedSearchableNames', () => {
  const kept = new Set(['title', 'payment_card'])

  test('keeps every kept field nobody along the chain reads masked', () => {
    expect([...sharedSearchableNames(app, 'budgets', [member], kept)].sort()).toEqual([
      'payment_card',
      'title',
    ])
  })

  test('drops a kept field any person along the chain reads masked', () => {
    expect([...sharedSearchableNames(app, 'budgets', [member, viewer], kept)]).toEqual(['title'])
  })

  test('never adds a field the share does not keep', () => {
    expect([...sharedSearchableNames(app, 'budgets', [admin], new Set(['title']))]).toEqual([
      'title',
    ])
  })
})

describe('narrowSharedAnswer', () => {
  const grant = {
    kept: new Set(['title']),
    mask: (fields: Readonly<Record<string, unknown>>) => fields,
  }

  test('carries no embedded related records, whatever the share keeps', () => {
    const answer = narrowSharedAnswer(
      {
        id: '1',
        fields: { title: 'Fair', supplier: 7 },
        _expanded: { supplier: { id: 7, fields: { name: 'Lyon Expo' } } },
      },
      { ...grant, kept: new Set(['title', 'supplier']) }
    )
    expect(answer).not.toHaveProperty('_expanded')
  })

  test('builds the answer from the kept fields: fields, flat copies and helper keys alike', () => {
    expect(
      narrowSharedAnswer(
        {
          id: '1',
          fields: { title: 'Fair', cost_centre: 'EV-12' },
          title: 'Fair',
          cost_centre: 'EV-12',
          createdAt: 'then',
          _display: { title: 'Fair', supplier: 'Moulin' },
          _locks: { cost_centre: true },
          _writeOnly: { supplier_iban: true },
          record: { id: '1', fields: { title: 'Fair', cost_centre: 'EV-12' } },
        },
        grant
      )
    ).toEqual({
      id: '1',
      fields: { title: 'Fair' },
      title: 'Fair',
      createdAt: 'then',
      _display: { title: 'Fair' },
      _locks: {},
      record: { id: '1', fields: { title: 'Fair' } },
    })
  })

  test('drops a key it does not know rather than passing it through', () => {
    const narrowed = narrowSharedAnswer({ id: '1', fields: {}, _someLaterHelper: { x: 1 } }, grant)
    expect(narrowed).not.toHaveProperty('_someLaterHelper')
  })

  test('a flat copy reads masked exactly as its field does', () => {
    const masking = { kept: new Set(['title']), mask: () => ({ title: '••••' }) }
    expect(narrowSharedAnswer({ fields: { title: 'x' }, title: 'x' }, masking)).toEqual({
      fields: { title: '••••' },
      title: '••••',
    })
  })
})

describe('narrowSharedAnswer, presence flags', () => {
  test('keeps the write-only flags the grant names, and drops the block when none is left', () => {
    const grant = {
      kept: new Set(['title']),
      presence: new Set(['supplier_iban']),
      mask: (f: Readonly<Record<string, unknown>>) => f,
    }
    const answer = {
      id: '1',
      fields: { title: 'A' },
      _writeOnly: { supplier_iban: true, pin: false },
    }
    expect(narrowSharedAnswer(answer, grant)['_writeOnly']).toEqual({ supplier_iban: true })
    expect(narrowSharedAnswer(answer, { ...grant, presence: new Set() })).not.toHaveProperty(
      '_writeOnly'
    )
  })

  test('names the write-only fields every person along the chain could read under the field rules', () => {
    expect([...sharedPresenceNames(app, budgets, [member, admin])]).toEqual(['supplier_iban'])
  })
})
