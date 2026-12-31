/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isLinkedRecordsValue,
  LINKED_RECORDS_OPERATOR,
  linkedIdsByRelatedTable,
  pageReadFilterOf,
  withComparedLinkedIds,
  withLinkedRecordsConditions,
  withReadableLinkedIds,
  type LinkConditionReader,
} from './linked-records-filter-service'
import type { App } from '@/domain/models/app'

const catalogue = (formatsRules?: unknown) =>
  ({
    name: 'training-catalogue',
    tables: [
      {
        id: 58,
        name: 'formats',
        fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
        ...(formatsRules === undefined ? {} : { rowLevelPermissions: formatsRules }),
      },
      {
        id: 59,
        name: 'exercises',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          {
            id: 2,
            name: 'formats',
            type: 'relationship',
            relatedTable: 'formats',
            relationType: 'many-to-many',
            displayField: 'name',
          },
          {
            id: 3,
            name: 'owner',
            type: 'relationship',
            relatedTable: 'formats',
            relationType: 'many-to-one',
          },
        ],
      },
    ],
  }) as unknown as App

const admin = { role: 'admin', signedOut: false }
const member = { role: 'member', signedOut: false }

const rewrite = (
  condition: Record<string, unknown>,
  app = catalogue(),
  reader: LinkConditionReader = admin
) =>
  withLinkedRecordsConditions({ and: [condition] }, { app, tableName: 'exercises', reader })
    .and[0] as Readonly<Record<string, unknown>>

describe('withLinkedRecordsConditions', () => {
  test('reads equals on a many-to-many field through its links, as ids', () => {
    const leaf = rewrite({ field: 'formats', operator: 'equals', value: 1 })
    expect(leaf['operator']).toBe(LINKED_RECORDS_OPERATOR)
    expect(leaf['value']).toEqual({
      operator: 'equals',
      sourceTable: 'exercises',
      relatedTable: 'formats',
      linkTable: 'exercises_formats',
      ids: ['1'],
    })
    expect(isLinkedRecordsValue(leaf['value'])).toBe(true)
  })

  test('reads in and notEquals the same way', () => {
    expect(rewrite({ field: 'formats', operator: 'in', value: ['1', 2] })['value']).toMatchObject({
      ids: ['1', '2'],
    })
    expect(rewrite({ field: 'formats', operator: 'notEquals', value: '1' })['value']).toMatchObject(
      { operator: 'notEquals' }
    )
  })

  test('reads notIn as notEquals over several ids, and a list given to either', () => {
    expect(
      rewrite({ field: 'formats', operator: 'notIn', value: ['1', 2] })['value']
    ).toMatchObject({ operator: 'notIn', ids: ['1', '2'] })
    expect(
      rewrite({ field: 'formats', operator: 'notEquals', value: ['1', '2'] })['value']
    ).toMatchObject({ operator: 'notEquals', ids: ['1', '2'] })
  })

  test('reads contains against the display field, readable by an admin', () => {
    expect(
      rewrite({ field: 'formats', operator: 'contains', value: 'Circuit' })['value']
    ).toMatchObject({ text: 'Circuit', displayField: 'name', readable: true })
  })

  test('matches nothing by name through a related table with row rules, short of an admin', () => {
    const app = catalogue({ read: { field: 'name', operator: 'equals', value: 'x' } })
    const leaf = rewrite({ field: 'formats', operator: 'contains', value: 'Circuit' }, app, member)
    expect(leaf['value']).toMatchObject({ readable: false })
  })

  test('reads a link into a table the reader may not read as empty', () => {
    const base = catalogue()
    const formatsFor = (read: unknown) =>
      ({
        ...base,
        tables: base.tables?.map((table) =>
          table.name === 'formats' ? { ...table, permissions: { read } } : table
        ),
      }) as unknown as App
    const closed = formatsFor(['admin'])
    expect(
      rewrite({ field: 'formats', operator: 'equals', value: 1 }, closed, member)['value']
    ).toMatchObject({ operator: 'equals', ids: [] })
    expect(
      rewrite({ field: 'formats', operator: 'notEquals', value: 1 }, closed, member)['value']
    ).toMatchObject({ operator: 'notEquals', ids: [] })
    expect(
      rewrite({ field: 'formats', operator: 'notIn', value: [1] }, closed, member)['value']
    ).toMatchObject({ operator: 'notIn', ids: [] })
    expect(
      rewrite({ field: 'formats', operator: 'equals', value: 1 }, formatsFor('all'), member)[
        'value'
      ]
    ).toMatchObject({ ids: ['1'] })
  })

  test('withholds no link and no name from the system, whatever the related table admits', () => {
    const base = catalogue({ read: { field: 'name', operator: 'equals', value: 'x' } })
    const closed = {
      ...base,
      tables: base.tables?.map((table) =>
        table.name === 'formats' ? { ...table, permissions: { read: ['curator'] } } : table
      ),
    } as unknown as App
    expect(
      rewrite({ field: 'formats', operator: 'notEquals', value: 1 }, closed, 'system')['value']
    ).toMatchObject({ operator: 'notEquals', ids: ['1'] })
    expect(
      rewrite({ field: 'formats', operator: 'contains', value: 'Circuit' }, closed, 'system')[
        'value'
      ]
    ).toMatchObject({ readable: true })
  })

  test('leaves a many-to-one field and an unsupported operator as they came', () => {
    const owner = { field: 'owner', operator: 'equals', value: '1' }
    expect(rewrite(owner)).toEqual(owner)
    const empty = { field: 'formats', operator: 'isEmpty' }
    expect(rewrite(empty)).toEqual(empty)
  })
})

const page = (filter: readonly { field: string; operator: string; value?: unknown }[]) =>
  pageReadFilterOf(filter, {
    app: catalogue(),
    tableName: 'exercises',
    session: { userId: 'u1', role: 'admin' } as never,
  })

describe('pageReadFilterOf', () => {
  test('reads a page eq on a many-to-many field through its links, as the API reads equals', () => {
    const [leaf] = page([{ field: 'formats', operator: 'eq', value: '7' }])
    expect(leaf?.operator).toBe(LINKED_RECORDS_OPERATOR)
    expect(leaf?.value).toMatchObject({ operator: 'equals', ids: ['7'] })
  })

  test('reads in and neq through the links, and contains by display value', () => {
    const [inLeaf, neqLeaf, containsLeaf] = page([
      { field: 'formats', operator: 'in', value: ['1', '2'] },
      { field: 'formats', operator: 'neq', value: '3' },
      { field: 'formats', operator: 'contains', value: 'Work' },
    ])
    expect(inLeaf?.value).toMatchObject({ operator: 'in', ids: ['1', '2'] })
    expect(neqLeaf?.value).toMatchObject({ operator: 'notEquals', ids: ['3'] })
    expect(containsLeaf?.value).toMatchObject({
      operator: 'contains',
      text: 'Work',
      readable: true,
    })
  })

  test('returns every other condition as it came', () => {
    const asked = [
      { field: 'owner', operator: 'eq', value: '4' },
      { field: 'name', operator: 'contains', value: 'Run' },
      { field: 'formats', operator: 'isEmpty' },
    ]
    expect(page(asked)).toEqual(asked)
  })

  test('matches nothing for a value its column cannot hold, before any link is read', () => {
    const [owner, id, formats] = page([
      { field: 'owner', operator: 'eq', value: 'three' },
      { field: 'id', operator: 'gt', value: 'pens' },
      { field: 'formats', operator: 'eq', value: 'pens' },
    ])
    expect(owner).toEqual({ field: 'owner', operator: 'in', value: [] })
    expect(id).toEqual({ field: 'id', operator: 'in', value: [] })
    expect(formats?.value).toMatchObject({ operator: 'in', ids: [] })
  })

  test('matches nothing by name for a signed-out visitor the related table does not admit', () => {
    const app = {
      ...catalogue(),
      auth: { strategies: [{ type: 'emailAndPassword' }] },
    } as unknown as App
    const [leaf] = pageReadFilterOf([{ field: 'formats', operator: 'contains', value: 'Work' }], {
      app,
      tableName: 'exercises',
    })
    expect(leaf?.value).toMatchObject({ readable: false })
  })
})

describe('linkedIdsByRelatedTable', () => {
  test('collects every id condition by its related table, each id once, through groups', () => {
    const filter = withLinkedRecordsConditions(
      {
        or: [
          { field: 'formats', operator: 'equals', value: 1 },
          { and: [{ field: 'formats', operator: 'in', value: [1, 2] }] },
          { field: 'name', operator: 'equals', value: 'Squat' },
        ],
      },
      { app: catalogue(), tableName: 'exercises', reader: admin }
    )
    expect([...linkedIdsByRelatedTable(filter)]).toEqual([['formats', ['1', '2']]])
  })

  test('names no table when no condition reads through a many-to-many link', () => {
    const filter = { and: [{ field: 'owner', operator: 'equals', value: 1 }] }
    expect(linkedIdsByRelatedTable(filter).size).toBe(0)
  })
})

describe('withComparedLinkedIds', () => {
  test('replaces the ids of each id condition, and nothing else', () => {
    const name = { field: 'name', operator: 'equals', value: '01' }
    const filter = { or: [rewrite({ field: 'formats', operator: 'in', value: ['01'] }), name] }
    const compared = withComparedLinkedIds(filter, ({ ids }) => ids.map((id) => `${id}!`))
    expect(compared.or[0]).toMatchObject({ value: { operator: 'in', ids: ['01!'] } })
    expect(compared.or[1]).toBe(name)
  })
})

const narrowed = (readable: ReadonlyMap<string, ReadonlySet<string> | undefined>) =>
  withReadableLinkedIds(
    { and: [rewrite({ field: 'formats', operator: 'in', value: ['1', '2', '3'] })] },
    readable
  ).and[0] as Readonly<Record<string, unknown>>

describe('withReadableLinkedIds', () => {
  test('keeps only the ids the reader may read', () => {
    expect(narrowed(new Map([['formats', new Set(['2'])]]))['value']).toMatchObject({
      ids: ['2'],
    })
  })

  test('keeps every id of a related table that hides none', () => {
    expect(narrowed(new Map([['formats', undefined]]))['value']).toMatchObject({
      ids: ['1', '2', '3'],
    })
  })

  test('compares no id of a related table it has no verdict on', () => {
    expect(narrowed(new Map())['value']).toMatchObject({ ids: [] })
  })

  test('leaves a text condition and an ordinary condition as they came', () => {
    const text = rewrite({ field: 'formats', operator: 'contains', value: 'Circuit' })
    const plain = { field: 'name', operator: 'equals', value: 'Squat' }
    const filter = { and: [text, plain] }
    expect(withReadableLinkedIds(filter, new Map())).toEqual(filter)
  })
})
