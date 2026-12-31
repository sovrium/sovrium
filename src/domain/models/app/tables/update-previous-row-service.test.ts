/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { previousRowAsWritten } from './update-previous-row-service'

const DRAFT = 'Updated body, revised once.'
const REFINED = 'AI refined: a short summary.'

/** The row an automation's `views` write read before its transaction: the first draft. */
const before = { id: 4, body: DRAFT, views: null, summary: DRAFT, tags: ['a'] }

/** The record the write answered with: the refinement committed meanwhile. */
const record = { id: '4', body: DRAFT, views: 1, summary: REFINED }

/** The write's own transaction read the refined summary, and left it as it was. */
const committed = {
  tableName: 'articles',
  event: 'update',
  recordId: '4',
  previous: { id: 4, body: DRAFT, views: null, summary: REFINED },
  row: { id: 4, body: DRAFT, views: 1, summary: REFINED },
}

describe('previousRowAsWritten', () => {
  test('a column another write changed before this one reads unchanged', () => {
    const seen = previousRowAsWritten({
      tableName: 'articles',
      before,
      record,
      changes: [committed],
    })
    expect(seen?.['summary']).toBe(REFINED)
  })

  test('a column this write changed keeps the value read before it', () => {
    const seen = previousRowAsWritten({
      tableName: 'articles',
      before,
      record,
      changes: [committed],
    })
    expect(seen?.['views']).toBeNull()
    expect(seen?.['body']).toBe(DRAFT)
  })

  test('a column the transaction does not report (a link list) is kept', () => {
    const seen = previousRowAsWritten({
      tableName: 'articles',
      before,
      record,
      changes: [committed],
    })
    expect(seen?.['tags']).toEqual(['a'])
  })

  test('a decimal read as text on one side and a number on the other is not stale', () => {
    const seen = previousRowAsWritten({
      tableName: 'articles',
      before: { id: 4, price: '12' },
      record: { id: '4', price: 99 },
      changes: [{ ...committed, previous: { id: 4, price: 12 }, row: { id: 4, price: 12 } }],
    })
    expect(seen?.['price']).toBe('12')
  })

  test('a write naming the record by another spelling of its id still finds its rows', () => {
    const uuid = '0f8fad5b-d9cb-469f-a165-70867728950e'
    const spelled = { ...committed, recordId: uuid.toUpperCase() }
    const seen = previousRowAsWritten({
      tableName: 'articles',
      before: { ...before, id: uuid },
      record: { ...record, id: uuid },
      changes: [
        {
          ...spelled,
          previous: { ...committed.previous, id: uuid },
          row: { ...committed.row, id: uuid },
        },
      ],
    })
    expect(seen?.['summary']).toBe(REFINED)
  })

  test('without the transaction rows for this record, the early read stands', () => {
    const other = {
      ...committed,
      recordId: '5',
      previous: { ...committed.previous, id: 5 },
      row: { ...committed.row, id: 5 },
    }
    expect(previousRowAsWritten({ tableName: 'articles', before, record, changes: [other] })).toBe(
      before
    )
    expect(previousRowAsWritten({ tableName: 'articles', before, record, changes: [] })).toBe(
      before
    )
    const elsewhere = { ...committed, tableName: 'notes' }
    expect(
      previousRowAsWritten({ tableName: 'articles', before, record, changes: [elsewhere] })
    ).toBe(before)
  })

  test('no early read, no previous row', () => {
    expect(
      previousRowAsWritten({
        tableName: 'articles',
        before: undefined,
        record,
        changes: [committed],
      })
    ).toBeUndefined()
  })
})
