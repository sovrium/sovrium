/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  incomingById,
  incomingByMergeFields,
  incomingByPosition,
  incomingOne,
  planRefinementMarks,
} from './refinement-marks'
import type { CommittedRowChange } from '@/application/ports/services/record-change-feed'
import type { App } from '@/domain/models/app'

const app = {
  name: 'newsroom',
  tables: [
    {
      id: 1,
      name: 'articles',
      fields: [
        { id: 1, name: 'body', type: 'long-text' },
        { id: 2, name: 'views', type: 'number' },
        { id: 3, name: 'summary', type: 'ai-summary', sourceFields: ['body'], computeOn: 'both' },
        { id: 4, name: 'headline', type: 'ai-generate', sourceFields: ['body'], prompt: 'x' },
      ],
    },
  ],
} as unknown as App

const plan = planRefinementMarks(app, 'articles', () => undefined)

const mark = (fieldName: string, status: 'pending' | 'skipped' | 'cleared' = 'pending') => ({
  appId: 'newsroom',
  tableName: 'articles',
  recordId: '7',
  fieldName,
  status,
})

describe('the pending marks a write leaves', () => {
  test('a create marks every field that refines on create and holds a first draft', () => {
    const marks = plan([
      {
        tableName: 'articles',
        event: 'insert',
        recordId: '7',
        row: { id: 7, body: 'Harbour report', summary: 'Harbour report', headline: 'x' },
      },
    ])
    expect(marks).toEqual([mark('summary'), mark('headline')])
  })

  test('an update marks only a field whose source changed and that refines on update', () => {
    const previous = { id: 7, body: 'Harbour report', summary: 'AI refined', headline: 'AI' }
    const changed = plan([
      {
        tableName: 'articles',
        event: 'update',
        recordId: '7',
        previous,
        row: { ...previous, body: 'Ferry timetable', summary: 'Ferry timetable' },
      },
    ])
    // `headline` refines on create only.
    expect(changed).toEqual([mark('summary')])
    const untouched = plan([
      {
        tableName: 'articles',
        event: 'update',
        recordId: '7',
        previous,
        row: { ...previous, views: 3 },
      },
    ])
    expect(untouched).toEqual([])
  })

  test('a field left empty by an empty source is not marked, nor a row of another table, nor a delete', () => {
    expect(
      plan([
        {
          tableName: 'articles',
          event: 'insert',
          recordId: '7',
          row: { id: 7, body: '', summary: null, headline: '' },
        },
        { tableName: 'notes', event: 'insert', recordId: '8', row: { id: 8, body: 'x' } },
        { tableName: 'articles', event: 'delete', recordId: '9', previous: { id: 9 } },
      ])
    ).toEqual([])
  })

  test('a table with no AI field marks nothing', () => {
    expect(
      planRefinementMarks(
        { name: 'x', tables: [{ id: 1, name: 'plain', fields: [] }] } as never,
        'plain',
        () => undefined
      )([{ tableName: 'plain', event: 'insert', recordId: '1', row: { id: 1 } }])
    ).toEqual([])
  })
})

/** A row a batch inserted. */
const rowsChange = (recordId: string, ref: string) => ({
  tableName: 'articles',
  event: 'insert' as const,
  recordId,
  row: { id: Number(recordId), ref, body: 'x', summary: 'x', headline: 'x' },
})

describe('a value the person wrote into an AI field is settled skipped in the write itself', () => {
  const previous = { id: 7, body: 'Harbour report', summary: 'AI refined', headline: 'AI' }

  test('a write whose fields name the AI field plans skipped, never pending, in its transaction', () => {
    const incoming = { body: 'Ferry timetable', summary: 'My own summary.' }
    const marks = planRefinementMarks(
      app,
      'articles',
      incomingOne(incoming)
    )([
      {
        tableName: 'articles',
        event: 'update',
        recordId: '7',
        previous,
        row: { ...previous, body: 'Ferry timetable', summary: 'My own summary.' },
      },
    ])
    expect(marks).toEqual([mark('summary', 'skipped')])
  })

  test('a write that changes only the sources plans pending', () => {
    const marks = planRefinementMarks(
      app,
      'articles',
      incomingOne({ body: 'Ferry timetable' })
    )([
      {
        tableName: 'articles',
        event: 'update',
        recordId: '7',
        previous,
        row: { ...previous, body: 'Ferry timetable', summary: 'Ferry timetable' },
      },
    ])
    expect(marks).toEqual([mark('summary', 'pending')])
  })

  test('a write that empties the sources plans the status cleared', () => {
    const marks = planRefinementMarks(
      app,
      'articles',
      incomingOne({ body: '' })
    )([
      {
        tableName: 'articles',
        event: 'update',
        recordId: '7',
        previous,
        row: { ...previous, body: '', summary: null, headline: null },
      },
    ])
    expect(marks).toEqual([mark('summary', 'cleared')])
  })

  test('each batch road finds the fields its caller wrote for each row', () => {
    const changes = [rowsChange('7', 'a'), rowsChange('8', 'b')]
    const written = { body: 'x', summary: 'Mine.' }
    const plain = { body: 'x' }
    expect(incomingByPosition([plain, written])(changes[1]!, changes)).toBe(written)
    expect(incomingById([{ id: 8, fields: written }])(changes[1]!, changes)).toBe(written)
    expect(
      incomingByMergeFields(
        [
          { ref: 'a', ...plain },
          { ref: 'b', ...written },
        ],
        ['ref']
      )(changes[1]!, changes)
    ).toEqual({ ref: 'b', ...written })
  })

  test('an upsert finds its row by the stored form of each merge value, the last duplicate winning', () => {
    const fields = [
      { name: 'day', type: 'date' },
      { name: 'at', type: 'datetime' },
      { name: 'seats', type: 'integer' },
      { name: 'open', type: 'checkbox' },
    ]
    const stored: CommittedRowChange = {
      tableName: 'articles',
      event: 'update',
      recordId: '7',
      row: {
        day: new Date('2026-12-01T00:00:00.000Z'),
        at: '2026-12-01T09:30:00.000Z',
        seats: '12',
        open: 1,
      },
    }
    const first = { day: '2026-12-01', at: '2026-12-01T09:30:00Z', seats: 12, open: true }
    const last = { ...first, summary: 'Typed.' }
    const mergeOn = ['day', 'at', 'seats', 'open']
    expect(incomingByMergeFields([first, last], mergeOn, fields)(stored, [stored])).toBe(last)
    expect(
      incomingByMergeFields([{ ...first, day: '2026-12-02' }], mergeOn, fields)(stored, [stored])
    ).toBeUndefined()
  })
})
