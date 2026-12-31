/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { openedBoardFields, withDrawnFields } from './page-drawn-fields'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { ComponentEntry } from '@/presentation/render/resolve/component-rewrite'
import type { DataSourceDb } from '@/presentation/render/resolve/data-source-contracts'

const app = {
  name: 'course-desk',
  tables: [
    {
      id: 2,
      name: 'lessons',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'section', type: 'single-line-text' },
        { id: 3, name: 'position', type: 'integer' },
      ],
      views: [
        {
          id: 'by_section',
          name: 'By section',
          sorts: [{ field: 'position', direction: 'asc' }],
          groupBy: { field: 'section', direction: 'asc' },
        },
      ],
      permissions: { read: 'all' },
    },
  ],
} as unknown as App

const listOver = (dataSource: Record<string, unknown>) =>
  ({
    type: 'list',
    props: { id: 'lessons' },
    dataSource,
    listDisplay: { itemTemplate: { title: '$record.title' } },
  }) as unknown as ComponentEntry

const readFieldsOf = (entry: ComponentEntry | undefined): unknown =>
  (entry as { readonly dataSource?: { readonly readFields?: unknown } }).dataSource?.readFields

describe('withDrawnFields: a list', () => {
  test('bound to a grouped view reads the field its groups are drawn by', () => {
    const [list] = withDrawnFields([listOver({ table: 'lessons', view: 'by_section' })], { app })
    expect(readFieldsOf(list)).toBe('section,title')
  })

  test('bound to its table reads only the fields its items print', () => {
    const [list] = withDrawnFields([listOver({ table: 'lessons' })], { app })
    expect(readFieldsOf(list)).toBe('title')
  })
})

describe('withDrawnFields: a grid over a lookup', () => {
  const columns = [{ field: 'client' }, { field: 'way_in' }]
  const grid = {
    type: 'table',
    dataSource: { table: 'jobs' },
    columns,
  } as unknown as ComponentEntry
  const removals = {
    name: 'removals',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'depots',
        fields: [{ id: 1, name: 'gate_code', type: 'single-line-text' }],
        permissions: {
          read: ['admin', 'member'],
          fields: [{ field: 'gate_code', read: ['admin'] }],
        },
      },
      {
        id: 2,
        name: 'jobs',
        fields: [
          { id: 1, name: 'client', type: 'single-line-text' },
          { id: 2, name: 'depot', type: 'relationship', relatedTable: 'depots' },
          {
            id: 3,
            name: 'way_in',
            type: 'lookup',
            relationshipField: 'depot',
            relatedField: 'gate_code',
          },
        ],
        permissions: { read: ['admin', 'member'] },
      },
    ],
  } as unknown as App

  test('reads it for the reader of the field it copies, and leaves it out for any other', () => {
    const asked = ['admin', 'member'].map((role) => {
      const session = { userId: 'u1', role }
      return readFieldsOf(withDrawnFields([grid], { app: removals, session })[0])
    })
    expect(asked).toEqual(['client,way_in', 'client'])
  })
})

/** Jobs whose profit and fee an account of the office does not read. */
const jobsApp = {
  name: 'job-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }], roles: [{ name: 'lead', level: 20 }] },
  tables: [
    {
      id: 1,
      name: 'jobs',
      fields: ['client', 'stage', 'profit', 'fee'].map((name, at) => ({
        ...{ id: at + 1, name, type: 'single-line-text' },
      })),
      views: [
        { id: 'whole', name: 'Whole' },
        { id: 'priced', name: 'Priced', fields: ['client', 'stage', 'fee'] },
      ],
      permissions: {
        read: ['member', 'lead'],
        fields: ['profit', 'fee'].map((field) => ({ field, read: ['lead'] })),
      },
    },
  ],
} as unknown as App

const boardOver = (view: string | undefined, content: string, type = 'kanban') =>
  ({
    type,
    dataSource: { table: 'jobs', ...(view !== undefined && { view }) },
    kanbanGroupBy: { field: 'stage' },
    card: { children: [{ type: 'text', content }] },
  }) as unknown as ComponentEntry

/** What each board asks, and the answers read to know it, for a member holding `held` on a job. */
const askedByBoards = async (boards: readonly ComponentEntry[], held: readonly string[]) => {
  const session = { userId: 'u1', role: 'member', effectiveRoles: ['member', ...held] }
  const reader = { app: jobsApp, session: session as unknown as SessionInfo }
  const asked: string[] = []
  const readTableAsCaller = async (_app: App, _table: string, _session: unknown, view?: string) => {
    asked.push(view ?? 'the table')
    return { views: [], permissionMap: undefined, recordRoleFields: ['profit', 'fee'] }
  }
  const db = { readTableAsCaller } as unknown as DataSourceDb
  const openedFields = await openedBoardFields(boards, { ...reader, db })
  return { fields: withDrawnFields(boards, { ...reader, openedFields }).map(readFieldsOf), asked }
}

describe('withDrawnFields: boards of a reader holding a role on a record', () => {
  const PLAIN = '$record.client'
  const PROFIT = '$record.client $record.profit'

  test('ask in one union the fields that role opens', async () => {
    const boards = [boardOver(undefined, PLAIN), boardOver(undefined, PROFIT)]
    const { fields, asked } = await askedByBoards(boards, ['lead'])
    expect(fields).toEqual(['client,profit,stage', 'client,profit,stage'])
    expect(asked).toEqual(['the table'])
  })

  test('ask through a view the ones the view shows, each source by its own answer', async () => {
    const both = `${PROFIT} $record.fee`
    const boards = [
      boardOver('whole', PLAIN),
      boardOver('whole', both),
      boardOver('priced', both),
      boardOver(undefined, PLAIN),
    ]
    const { fields, asked } = await askedByBoards(boards, ['lead'])
    const whole = 'client,fee,profit,stage'
    expect(fields).toEqual([whole, whole, 'client,fee,stage', 'client,stage'])
    expect(asked).toEqual(['whole', 'priced'])
  })

  test('read no answer for anyone else, nor for cards naming no such field', async () => {
    const own = await askedByBoards([boardOver(undefined, PROFIT)], [])
    expect(own).toEqual({ fields: ['client,stage'], asked: [] })
    const plain = await askedByBoards([boardOver(undefined, PLAIN)], ['lead'])
    expect(plain).toEqual({ fields: ['client,stage'], asked: [] })
    const grid = { type: 'table', dataSource: { table: 'jobs' }, columns: [{ field: 'profit' }] }
    const beside = [grid as unknown as ComponentEntry, boardOver(undefined, PROFIT)]
    const { fields } = await askedByBoards(beside, ['lead'])
    const [alone] = withDrawnFields([grid as unknown as ComponentEntry], {
      app: jobsApp,
      session: { userId: 'u1', role: 'member' } as SessionInfo,
    })
    expect(fields).toEqual([readFieldsOf(alone), 'client,profit,stage'])
    expect(fields[0]).not.toContain('profit')
    const gallery = await askedByBoards([boardOver(undefined, PROFIT, 'gallery')], ['lead'])
    expect(gallery).toEqual({ fields: [undefined], asked: [] })
  })
})
