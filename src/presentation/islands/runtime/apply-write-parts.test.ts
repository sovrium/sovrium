/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { combinedAnswer } from './apply-write-parts'
import { parseReceipt, type WriteAnswer } from './apply-write-words'

const saved = (tables: readonly unknown[], extra: Record<string, unknown> = {}): WriteAnswer => ({
  status: 200,
  receipt: JSON.stringify({ tables, ...extra }),
})
const refused: WriteAnswer = { status: 400, body: { message: 'Locked rows' } }
const unanswered: WriteAnswer = { status: undefined }

describe('a write sent in parts, answered as one', () => {
  test('every part saved: one receipt, each table once, its ids joined', () => {
    const answer = combinedAnswer([
      saved([{ table: 'jobs', ids: ['1', '2'] }]),
      saved([{ table: 'jobs', ids: ['3'] }, { table: 'crews' }]),
    ])
    expect(answer.status).toBe(200)
    expect(parseReceipt(answer.receipt)).toEqual({
      tables: [{ table: 'jobs', ids: ['1', '2', '3'] }, { table: 'crews' }],
    })
  })

  test('a part whose receipt was incomplete leaves the whole receipt incomplete', () => {
    const answer = combinedAnswer([
      saved([{ table: 'jobs', ids: ['1'] }]),
      saved([{ table: 'jobs', ids: ['2'] }], { incomplete: true, pending: true }),
    ])
    expect(parseReceipt(answer.receipt)).toEqual({
      tables: [{ table: 'jobs', ids: ['1', '2'] }],
      pending: true,
      incomplete: true,
    })
  })

  test('a saved part that named nothing: saved, with no receipt, so the table is read again', () => {
    expect(combinedAnswer([saved([{ table: 'jobs' }]), { status: 201 }])).toEqual({ status: 200 })
  })

  test('an import partly refused is saved: the rows written show, the dialog lists the rest', () => {
    const answer = combinedAnswer([saved([{ table: 'jobs', ids: ['1'] }]), refused])
    expect(answer.status).toBe(200)
    expect(parseReceipt(answer.receipt)?.tables).toEqual([{ table: 'jobs', ids: ['1'] }])
  })

  test('an undo partly refused is refused: the server-given refusal, said once', () => {
    const answer = combinedAnswer(
      [saved([{ table: 'jobs', ids: ['1'] }]), unanswered, refused],
      'refused'
    )
    expect(answer).toBe(refused)
  })

  test('every part refused: the first refusal the server gave, else no answer', () => {
    expect(combinedAnswer([unanswered, refused])).toBe(refused)
    expect(combinedAnswer([unanswered])).toBe(unanswered)
    expect(combinedAnswer([])).toEqual({ status: undefined })
  })
})
