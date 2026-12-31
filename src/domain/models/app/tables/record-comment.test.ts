/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import { Schema } from 'effect'
import { RecordCommentSchema, CommentWithUserSchema } from './record-comment'

/**
 * What `Schema.DateFromString` means on a comment's stamps: a *transformation*
 * from an ISO **string** to a `Date`, which REJECTS an actual `Date` instance.
 * `Schema.Date` is the exact inverse, and the two are one word apart: nothing
 * in the typecheck, the lint or the drift gates can see one written for the
 * other, so these tests pin the meaning.
 */
describe('RecordComment — what a date stamp decodes and encodes', () => {
  const decodeComment = Schema.decodeUnknownSync(RecordCommentSchema)

  const baseComment = {
    id: '550e8400-e29b-41d4-a716-446655440000',
    recordId: 'rec_1',
    tableId: 'tbl_1',
    userId: 'usr_1',
    content: 'a comment',
  }

  test('an ISO string DECODES into a Date', () => {
    const result = decodeComment({ ...baseComment, createdAt: '2026-01-15T10:30:00.000Z' })

    expect(result.createdAt).toBeInstanceOf(Date)
    expect(result.createdAt.toISOString()).toBe('2026-01-15T10:30:00.000Z')
  })

  test('an actual Date instance is REJECTED', () => {
    expect(() =>
      decodeComment({ ...baseComment, createdAt: new Date('2026-01-15T10:30:00.000Z') })
    ).toThrow()
  })

  test('an epoch-millisecond number is REJECTED', () => {
    expect(() => decodeComment({ ...baseComment, createdAt: 1_768_473_000_000 })).toThrow()
  })

  test('encoding a Date produces an ISO string', () => {
    const decoded = decodeComment({ ...baseComment, createdAt: '2026-01-15T10:30:00.000Z' })
    const encoded = Schema.encodeSync(RecordCommentSchema)(decoded)

    expect(typeof encoded.createdAt).toBe('string')
    expect(encoded.createdAt).toBe('2026-01-15T10:30:00.000Z')
  })

  /**
   * `optional(NullOr(S))` KEEPS an explicit `null`, so the decoded type is `A |
   * null | undefined`. The assertion is `toBeNull()` and not a loose check,
   * which a value erased to `undefined` would pass too. A consumer that needs
   * the erasure adds an explicit decoding transformation rather than reaching
   * for this shape.
   */
  test('an explicit null is PRESERVED, never erased to undefined', () => {
    const result = decodeComment({
      ...baseComment,
      createdAt: '2026-01-15T10:30:00.000Z',
      updatedAt: null,
      deletedAt: '2026-02-01T00:00:00.000Z',
    })

    expect(result.updatedAt).toBeNull()
    expect(result.deletedAt).toBeInstanceOf(Date)
  })

  test('CommentWithUserSchema carries the same Date and null semantics', () => {
    const result = Schema.decodeSync(CommentWithUserSchema)({
      ...baseComment,
      createdAt: '2026-01-15T10:30:00.000Z',
      user: null,
    })

    expect(result.createdAt).toBeInstanceOf(Date)
    expect(result.user).toBeNull()
  })
})
