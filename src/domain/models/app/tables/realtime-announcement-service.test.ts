/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  planAnnouncements,
  rowAsItStood,
  type AnnouncedRowChange,
} from './realtime-announcement-service'
import type { App } from '@/domain/models/app'

const insert = (tableName: string, id: number): AnnouncedRowChange => ({
  tableName,
  event: 'insert',
  recordId: String(id),
  record: { id, title: `row ${id}` },
})

describe('planAnnouncements', () => {
  test('announces a write within the limit row by row, grouped by table in first-touched order', () => {
    const update: AnnouncedRowChange = {
      tableName: 'tours',
      event: 'update',
      recordId: '1',
      record: { id: 1, name: 'b' },
      oldRecord: { id: 1, name: 'a' },
    }
    const plan = planAnnouncements([update, insert('stops', 1), insert('stops', 2)], 2)
    expect(plan).toEqual([
      { kind: 'rows', tableName: 'tours', changes: [update] },
      { kind: 'rows', tableName: 'stops', changes: [insert('stops', 1), insert('stops', 2)] },
    ])
  })

  test('announces a table past the limit as one resync carrying every row before and after', () => {
    const deletion: AnnouncedRowChange = {
      tableName: 'stops',
      event: 'delete',
      recordId: '9',
      oldRecord: { id: 9, title: 'gone' },
    }
    const plan = planAnnouncements([insert('stops', 1), insert('stops', 2), deletion], 2)
    expect(plan).toEqual([
      {
        kind: 'resync',
        tableName: 'stops',
        rows: [
          { id: 1, title: 'row 1' },
          { id: 2, title: 'row 2' },
          { id: 9, title: 'gone' },
        ],
      },
    ])
  })

  test('judges the limit per table, so a small parent write keeps its row events', () => {
    const plan = planAnnouncements(
      [insert('tours', 1), insert('stops', 1), insert('stops', 2), insert('stops', 3)],
      2
    )
    expect(plan.map((entry) => [entry.tableName, entry.kind])).toEqual([
      ['tours', 'rows'],
      ['stops', 'resync'],
    ])
  })

  test('plans nothing for a write that changed nothing', () => {
    expect(planAnnouncements([], 100)).toEqual([])
  })
})

describe('rowAsItStood', () => {
  const tables = [
    {
      id: 1,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'done', type: 'checkbox' },
      ],
    },
  ] as unknown as App['tables']

  test('reads a stored row as the records API does, without its hand colours', () => {
    expect(
      rowAsItStood(tables, 'tasks', { id: 4, title: 'Ship', done: 1, _cell_colors: '{}' })
    ).toEqual({ id: 4, title: 'Ship', done: true })
  })

  test('keeps the columns of a table the app does not declare', () => {
    expect(rowAsItStood(tables, 'elsewhere', { id: 1, owner: 'ada' })).toEqual({
      id: 1,
      owner: 'ada',
    })
  })
})
