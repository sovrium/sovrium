/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  asksLinkPresence,
  countedRowsOf,
  isLinkPresenceValue,
  LINK_PRESENCE_OPERATOR,
  linkPresenceLeafOf,
  uncountedTablesIn,
  withCountedRows,
} from './linked-presence-filter-service'
import { pageReadFilterOf, withLinkedRecordsConditions } from './linked-records-filter-service'
import type { App } from '@/domain/models/app'

/** People, the calls and notes pointing at them, and the topics linked to them; `calls` read by `read`. */
const agency = (
  read: readonly string[] | 'all' = 'all',
  callKeys: readonly string[] = ['person']
) =>
  ({
    name: 'agency',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'people',
        permissions: { read: 'all' },
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          {
            ...{ id: 2, name: 'calls', type: 'relationship', relatedTable: 'calls' },
            relationType: 'one-to-many',
          },
          {
            ...{ id: 3, name: 'topics', type: 'relationship', relatedTable: 'topics' },
            relationType: 'many-to-many',
          },
          {
            ...{ id: 5, name: 'notes', type: 'relationship', relatedTable: 'notes' },
            ...{ relationType: 'one-to-many', reciprocalField: 'about' },
          },
          {
            ...{ id: 4, name: 'company', type: 'relationship', relatedTable: 'topics' },
            relationType: 'many-to-one',
          },
        ],
      },
      {
        id: 2,
        name: 'calls',
        permissions: { read },
        fields: callKeys.map((name, index) => ({
          ...{ id: index + 1, name, type: 'relationship', relatedTable: 'people' },
          relationType: 'many-to-one',
        })),
      },
      {
        ...{ id: 4, name: 'notes', permissions: { read: 'all' } },
        fields: [{ id: 1, name: 'about', type: 'relationship', relatedTable: 'people' }],
      },
      {
        ...{ id: 3, name: 'topics', permissions: { read: 'all' } },
        fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      },
    ],
  }) as unknown as App

const member = { role: 'member', signedOut: false }

const rewritten = (field: string, operator: string, app = agency(), reader = member) =>
  linkPresenceLeafOf({ field, operator }, { app, table: app.tables![0]!, reader })

const people = { tableName: 'people', reader: member }

describe('linkPresenceLeafOf', () => {
  test('reads a one-to-many by the key pointing back, waiting for its reader', () => {
    expect(rewritten('calls', 'isEmpty')).toEqual({
      field: 'calls',
      operator: LINK_PRESENCE_OPERATOR,
      value: {
        operator: 'isEmpty',
        relatedTable: 'calls',
        key: 'person',
      },
    })
  })

  test('reads a null test as the same question', () => {
    const value = rewritten('calls', 'isNotNull')?.['value']
    expect(isLinkPresenceValue(value)).toBe(true)
    expect(value).toMatchObject({ operator: 'isNotEmpty', relatedTable: 'calls' })
  })

  test('counts every linked record for a run nobody started', () => {
    const app = agency(['admin'])
    const reader = 'system' as const
    const leaf = linkPresenceLeafOf(
      { field: 'calls', operator: 'isEmpty' },
      { app, table: app.tables![0]!, reader }
    )
    expect(leaf?.['value']).toMatchObject({ counted: 'every-row' })
  })

  test('counts none for a reader the related table refuses', () => {
    expect(rewritten('calls', 'isEmpty', agency(['admin']))?.['value']).toMatchObject({
      counted: 'no-row',
    })
  })

  test('keeps every other condition as written', () => {
    expect(rewritten('calls', 'equals')).toBeUndefined()
    expect(rewritten('company', 'isEmpty')).toBeUndefined()
    // The records API refuses it on a many-to-many, to every caller alike.
    expect(rewritten('topics', 'isEmpty')).toBeUndefined()
    expect(rewritten('name', 'isEmpty')).toBeUndefined()
    expect(rewritten('unknown', 'isEmpty')).toBeUndefined()
  })

  test('keeps a link as written when nothing says which key points back', () => {
    expect(rewritten('calls', 'isEmpty', agency('all', ['caller', 'person']))).toBeUndefined()
  })
})

describe('the filters that ask it', () => {
  test('a records filter and a page filter are read alike, inside groups too', () => {
    const app = agency()
    const asked = { field: 'calls', operator: 'isEmpty' }
    const { and } = withLinkedRecordsConditions({ and: [{ or: [asked] }] }, { app, ...people })
    const [drawn] = pageReadFilterOf([asked], { app, tableName: 'people' })
    expect((and[0] as { readonly or: readonly unknown[] }).or[0]).toEqual(drawn)
    expect(drawn?.operator).toBe(LINK_PRESENCE_OPERATOR)
  })

  test('only a one-to-many link needs its linked records read', () => {
    const { fields } = agency().tables![0]!
    expect(asksLinkPresence(fields, { field: 'calls', operator: 'isEmpty' })).toBe(true)
    expect(asksLinkPresence(fields, { field: 'topics', operator: 'isNotEmpty' })).toBe(false)
    expect(asksLinkPresence(fields, { field: 'company', operator: 'isEmpty' })).toBe(false)
    expect(asksLinkPresence(fields, { field: 'calls', operator: 'eq' })).toBe(false)
  })
})

describe('withCountedRows', () => {
  const filter = { and: [rewritten('calls', 'isEmpty'), { or: [rewritten('notes', 'isEmpty')] }] }
  const countedIn = (told: typeof filter) => [
    (told.and[0] as { readonly value: unknown }).value,
    ((told.and[1] as { readonly or: readonly unknown[] }).or[0] as { readonly value: unknown })
      .value,
  ]

  test('names each table once, and tells each condition which records count', () => {
    expect(uncountedTablesIn({ and: [filter, filter] })).toEqual(['calls', 'notes'])
    const told = withCountedRows(filter, new Map([['notes', 'every-row']]))
    // A table nobody judged counts none.
    expect(countedIn(told)).toMatchObject([{ counted: 'no-row' }, { counted: 'every-row' }])
  })

  test('never tells a condition twice', () => {
    const told = withCountedRows(filter, new Map([['calls', 'no-row']]))
    expect(uncountedTablesIn(told)).toEqual([])
    expect(withCountedRows(told, new Map([['calls', 'every-row']]))).toEqual(told)
  })
})

describe('countedRowsOf', () => {
  const rule = { field: 'scope', operator: 'equals', value: 'open' } as const
  const every = { kind: 'every-row' } as const

  test('counts the records both the rule and the list admit', () => {
    expect(countedRowsOf(every, every)).toBe('every-row')
    expect(countedRowsOf({ kind: 'no-row' }, every)).toBe('no-row')
    expect(countedRowsOf(every, { kind: 'no-row' })).toBe('no-row')
    expect(countedRowsOf({ kind: 'clause', node: rule }, every)).toEqual({ rule: { and: [rule] } })
    expect(
      countedRowsOf({ kind: 'clause', node: rule }, { kind: 'granted-rows', ids: ['4'] })
    ).toEqual({ rule: { and: [rule, { field: 'id', operator: 'in', value: ['4'] }] } })
  })
})
