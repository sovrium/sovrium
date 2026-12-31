/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  admitsReadMark,
  groupedUnreadFilterOf,
  isNotLoggedCreatorValue,
  NOT_LOGGED_CREATOR_OPERATOR,
  readerStateByRecord,
  readerStateKeysOf,
  readerStateServedBy,
  readMarkAnswerOf,
  readStateCountsOf,
  signedInReaderOf,
  tracksRecordReading,
} from './read-state-service'
import type { App } from '@/domain/models/app'

const app = {
  tables: [
    { id: 1, name: 'channels', fields: [{ id: 1, name: 'name', type: 'single-line-text' }] },
    {
      id: 2,
      name: 'messages',
      fields: [
        {
          id: 1,
          name: 'channel',
          type: 'relationship',
          relatedTable: 'channels',
          relationType: 'many-to-one',
          readState: true,
        },
      ],
    },
    {
      id: 3,
      name: 'replies',
      fields: [
        {
          id: 1,
          name: 'channel',
          type: 'relationship',
          relatedTable: 'channels',
          relationType: 'many-to-one',
          readState: { as: 'unreadReplies' },
        },
        {
          id: 2,
          name: 'tags',
          type: 'relationship',
          relatedTable: 'channels',
          relationType: 'many-to-many',
          readState: true,
        },
      ],
    },
  ],
} as unknown as Pick<App, 'tables'>

describe('readStateCountsOf', () => {
  test('names one count per read-state link to the parent, under its count name', () => {
    expect(readStateCountsOf(app, 'channels')).toEqual([
      { name: 'unreadCount', childTable: 'messages', linkField: 'channel' },
      { name: 'unreadReplies', childTable: 'replies', linkField: 'channel' },
    ])
  })

  test('ignores a link to many parents, which stores no parent id on the child', () => {
    expect(readStateCountsOf(app, 'channels').map((count) => count.linkField)).not.toContain('tags')
  })

  test('answers no count for a table no read-state link points at', () => {
    expect(readStateCountsOf(app, 'messages')).toEqual([])
  })
})

describe('groupedUnreadFilterOf', () => {
  const since = new Date('2026-10-01T08:00:00.000Z')
  const parents = [
    { id: '1', since },
    { id: '2', since: undefined },
  ]

  test('counts each parent after its own position, and every child of a parent never read', () => {
    const [byParent] = groupedUnreadFilterOf({
      linkField: 'channel',
      childTable: 'messages',
      authorField: undefined,
      userId: 'u-1',
      parents,
    })
    expect(byParent).toEqual({
      or: [
        {
          and: [
            { field: 'channel', operator: 'equals', value: '1' },
            { field: 'created_at', operator: 'greaterThan', value: '2026-10-01T08:00:00.000Z' },
          ],
        },
        { field: 'channel', operator: 'equals', value: '2' },
      ],
    })
  })

  test('leaves her own children out through the activity log, without listing their ids', () => {
    const [, notHers] = groupedUnreadFilterOf({
      linkField: 'channel',
      childTable: 'messages',
      authorField: undefined,
      userId: 'u-1',
      parents,
    })
    expect(notHers).toEqual({
      field: 'id',
      operator: NOT_LOGGED_CREATOR_OPERATOR,
      value: { userId: 'u-1', tableName: 'messages' },
    })
  })

  test('leaves her own children out through the created-by field when the table declares one', () => {
    const [, notHers] = groupedUnreadFilterOf({
      linkField: 'channel',
      childTable: 'messages',
      authorField: 'author',
      userId: 'u-1',
      parents,
    })
    expect(notHers).toEqual({
      or: [
        { field: 'author', operator: 'isNull', value: undefined },
        { field: 'author', operator: 'notEquals', value: 'u-1' },
      ],
    })
  })

  test('a page of no parents matches no child', () => {
    const [byParent] = groupedUnreadFilterOf({
      linkField: 'channel',
      childTable: 'messages',
      authorField: undefined,
      userId: 'u-1',
      parents: [],
    })
    expect(byParent).toEqual({ or: [] })
  })
})

describe('isNotLoggedCreatorValue', () => {
  test('accepts the person and the table, and nothing else', () => {
    expect(isNotLoggedCreatorValue({ userId: 'u-1', tableName: 'messages' })).toBe(true)
    expect(isNotLoggedCreatorValue({ userId: 'u-1' })).toBe(false)
    expect(isNotLoggedCreatorValue(['u-1'])).toBe(false)
    expect(isNotLoggedCreatorValue(null)).toBe(false)
  })
})

/** The channels and messages above, beside applications that track reading and a plain table. */
const withTracking = {
  tables: [
    ...(app.tables ?? []),
    { id: 4, name: 'applications', readTracking: true, fields: [] },
    { id: 5, name: 'openings', fields: [] },
    { id: 6, name: 'inbox', readTracking: false, fields: [] },
  ],
} as unknown as Pick<App, 'tables'>

describe('tracksRecordReading', () => {
  test('is true only on a table declaring readTracking: true', () => {
    expect(tracksRecordReading(withTracking, 'applications')).toBe(true)
    expect(tracksRecordReading(withTracking, 'openings')).toBe(false)
    expect(tracksRecordReading(withTracking, 'inbox')).toBe(false)
    expect(tracksRecordReading(withTracking, 'missing')).toBe(false)
  })
})

describe('signedInReaderOf', () => {
  test('answers a signed-in account', () => {
    expect(signedInReaderOf('u-1')).toBe('u-1')
  })

  test('answers nobody for a visitor without a session, the guest principal, or the system', () => {
    expect(signedInReaderOf(undefined)).toBeUndefined()
    expect(signedInReaderOf('')).toBeUndefined()
    expect(signedInReaderOf('guest')).toBeUndefined()
    expect(signedInReaderOf('system')).toBeUndefined()
  })
})

describe('admitsReadMark', () => {
  test('a table tracking reading admits both marks', () => {
    expect(admitsReadMark(withTracking, 'applications', 'read')).toBe(true)
    expect(admitsReadMark(withTracking, 'applications', 'unread')).toBe(true)
  })

  test('a parent of a readState relationship admits marking read and refuses marking unread', () => {
    expect(admitsReadMark(withTracking, 'channels', 'read')).toBe(true)
    expect(admitsReadMark(withTracking, 'channels', 'unread')).toBe(false)
  })

  test('a table with neither key, and an unknown table, admit no mark', () => {
    expect(admitsReadMark(withTracking, 'openings', 'read')).toBe(false)
    expect(admitsReadMark(withTracking, 'openings', 'unread')).toBe(false)
    expect(admitsReadMark(withTracking, 'missing', 'read')).toBe(false)
  })
})

describe('readerStateByRecord', () => {
  const positions = new Map([['1', new Date('2026-11-16T09:00:00.000Z')]])

  test('a record is read while she holds a position on it, unread otherwise', () => {
    const state = readerStateByRecord({
      recordIds: ['1', '2'],
      positions,
      counts: new Map(),
      tracksReading: true,
    })
    expect(state.get('1')).toEqual({ unread: false })
    expect(state.get('2')).toEqual({ unread: true })
  })

  test('a table declaring both keys carries every count and unread from the same positions', () => {
    const state = readerStateByRecord({
      recordIds: ['1', '2'],
      positions,
      counts: new Map([['unreadCount', new Map([['2', 3]])]]),
      tracksReading: true,
    })
    expect(state.get('1')).toEqual({ unreadCount: 0, unread: false })
    expect(state.get('2')).toEqual({ unreadCount: 3, unread: true })
  })

  test('a table that does not track reading carries its counts and no unread value', () => {
    const state = readerStateByRecord({
      recordIds: ['1'],
      positions: new Map(),
      counts: new Map([['unreadCount', new Map([['1', 2]])]]),
      tracksReading: false,
    })
    expect(state.get('1')).toEqual({ unreadCount: 2 })
  })
})

describe('readMarkAnswerOf', () => {
  test('answers the record, its counts and unread on a table tracking reading', () => {
    expect(readMarkAnswerOf('7', { unreadCount: 0, unread: false })).toEqual({
      recordId: '7',
      counts: { unreadCount: 0 },
      unread: false,
    })
  })

  test('answers no unread key on a table that does not track reading', () => {
    expect(readMarkAnswerOf('1', { unreadCount: 2 })).toEqual({
      recordId: '1',
      counts: { unreadCount: 2 },
    })
  })

  test('answers empty counts for a record carrying no state', () => {
    expect(readMarkAnswerOf('1', undefined)).toEqual({ recordId: '1', counts: {} })
  })
})

describe('readerStateServedBy', () => {
  const both = {
    tables: [
      ...(app.tables ?? []).filter((table) => table.name !== 'channels'),
      { id: 1, name: 'channels', readTracking: true, fields: [] },
    ],
  } as unknown as Pick<App, 'tables'>

  test('the records list and the single read carry the counts and the record state', () => {
    const served = readerStateServedBy(both, 'channels', 'records')
    expect(served.counts.map((count) => count.name)).toEqual(['unreadCount', 'unreadReplies'])
    expect(served.tracksReading).toBe(true)
  })

  test('a view carries the record state only, never a relationship count', () => {
    expect(readerStateServedBy(both, 'channels', 'view')).toEqual({
      counts: [],
      tracksReading: true,
    })
    expect(readerStateServedBy(app, 'channels', 'view')).toEqual({
      counts: [],
      tracksReading: false,
    })
  })
})

describe('readerStateKeysOf', () => {
  test("a table tracking reading carries its reader's unread beside its fields", () => {
    expect(readerStateKeysOf({ readTracking: true })).toEqual(['unread'])
  })

  test('any other table carries no reader state, a field named unread included', () => {
    expect(readerStateKeysOf({})).toEqual([])
    expect(readerStateKeysOf({ readTracking: false })).toEqual([])
  })
})
