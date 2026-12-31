/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CommentsTypeLiteral, commentsFields } from './comments'

describe('CommentsTypeLiteral', () => {
  test('decodes the literal value "comments"', () => {
    const result = Schema.decodeSync(CommentsTypeLiteral)('comments')
    expect(result).toBe('comments')
  })

  test('rejects invalid values', () => {
    expect(() => Schema.decodeUnknownSync(CommentsTypeLiteral)('comment')).toThrow()
    expect(() => Schema.decodeUnknownSync(CommentsTypeLiteral)('other')).toThrow()
  })
})

describe('commentsFields', () => {
  test('exports a defined object with expected keys', () => {
    expect(commentsFields).toHaveProperty('table')
    expect(commentsFields).toHaveProperty('recordId')
    expect(commentsFields).toHaveProperty('limit')
    expect(commentsFields).toHaveProperty('sort')
    expect(commentsFields).toHaveProperty('paginationStyle')
    expect(commentsFields).toHaveProperty('emptyText')
  })

  test('decodes a comments struct with limit + sort + paginationStyle', () => {
    const schema = Schema.Struct({ type: CommentsTypeLiteral, ...commentsFields })
    const result = Schema.decodeSync(schema)({
      type: 'comments',
      table: 'posts',
      limit: 10,
      sort: 'newest',
      paginationStyle: 'numbered',
    })
    expect(result.type).toBe('comments')
    expect(result.table).toBe('posts')
    expect(result.limit).toBe(10)
    expect(result.sort).toBe('newest')
    expect(result.paginationStyle).toBe('numbered')
  })

  test('decodes placeholder beside type, as the words in the empty comment box', () => {
    const schema = Schema.Struct({ type: CommentsTypeLiteral, ...commentsFields })
    const result = Schema.decodeSync(schema)({
      type: 'comments',
      placeholder: 'Share your thoughts...',
    })
    expect(result.placeholder).toBe('Share your thoughts...')
    expect(() => Schema.decodeUnknownSync(schema)({ type: 'comments', placeholder: 42 })).toThrow()
  })

  test('refuses refreshMode as an unknown key: an open thread follows its record', () => {
    const schema = Schema.Struct({ type: CommentsTypeLiteral, ...commentsFields })
    expect(() =>
      Schema.decodeUnknownSync(schema, { onExcessProperty: 'error' })({
        type: 'comments',
        refreshMode: 'realtime',
      })
    ).toThrow()
  })

  test('title and hideWhenEmpty are optional, and decode a string and a boolean', () => {
    const schema = Schema.Struct({ type: CommentsTypeLiteral, ...commentsFields })
    const decoded = Schema.decodeSync(schema)({
      type: 'comments',
      title: '$t:apps.comments.title',
      hideWhenEmpty: true,
    })
    expect(decoded.title).toBe('$t:apps.comments.title')
    expect(decoded.hideWhenEmpty).toBe(true)
    const bare = Schema.decodeSync(schema)({ type: 'comments' })
    expect(bare.title).toBeUndefined()
    expect(bare.hideWhenEmpty).toBeUndefined()
    expect(() =>
      Schema.decodeUnknownSync(schema)({ type: 'comments', hideWhenEmpty: 'yes' })
    ).toThrow()
    expect(() => Schema.decodeUnknownSync(schema)({ type: 'comments', title: 42 })).toThrow()
  })

  test("sort literal accepts only 'newest' | 'oldest'", () => {
    const schema = Schema.Struct({ type: CommentsTypeLiteral, ...commentsFields })
    expect(() => Schema.decodeUnknownSync(schema)({ type: 'comments', sort: 'random' })).toThrow()
  })

  test("paginationStyle literal accepts only 'loadMore' | 'numbered'", () => {
    const schema = Schema.Struct({ type: CommentsTypeLiteral, ...commentsFields })
    expect(() =>
      Schema.decodeUnknownSync(schema)({ type: 'comments', paginationStyle: 'infinite' })
    ).toThrow()
  })
})

describe('the count display', () => {
  test('carries the count keys on the ONE comments field record', () => {
    // `format` belongs to the count; `table`, `recordId` and `emptyText` are
    // read by both.
    expect(commentsFields).toHaveProperty('display')
    expect(commentsFields).toHaveProperty('format')
    expect(commentsFields).toHaveProperty('table')
    expect(commentsFields).toHaveProperty('recordId')
    expect(commentsFields).toHaveProperty('emptyText')
  })

  test('decodes a comment count under the one comments type', () => {
    const schema = Schema.Struct({ type: CommentsTypeLiteral, ...commentsFields })
    const result = Schema.decodeSync(schema)({
      type: 'comments',
      display: 'count',
      table: 'posts',
      format: '{count} replies',
      emptyText: 'No replies yet',
    })
    expect(result.type).toBe('comments')
    expect(result.display).toBe('count')
    expect(result.format).toBe('{count} replies')
    expect(result.emptyText).toBe('No replies yet')
  })

  test('format also takes a map of plural forms, other required', () => {
    const schema = Schema.Struct({ type: CommentsTypeLiteral, ...commentsFields })
    const result = Schema.decodeSync(schema)({
      type: 'comments',
      display: 'count',
      format: { one: '{count} reply', other: '{count} replies' },
    })
    expect(result.format).toEqual({ one: '{count} reply', other: '{count} replies' })
    // Every form Intl.PluralRules names is accepted beside `other`.
    expect(
      Schema.decodeSync(schema)({
        type: 'comments',
        format: {
          one: '{count} komentarz',
          few: '{count} komentarze',
          many: '{count} komentarzy',
          other: '{count} komentarza',
        },
      }).format
    ).toMatchObject({ few: '{count} komentarze' })
    // A map with no `other` leaves numbers uncovered: refused.
    expect(() =>
      Schema.decodeUnknownSync(schema)({ type: 'comments', format: { one: '{count} reply' } })
    ).toThrow()
  })

  test('display is optional and refuses a value outside the two surfaces', () => {
    const schema = Schema.Struct({ type: CommentsTypeLiteral, ...commentsFields })
    // Absent is legal: a bare `comments` is a thread.
    expect(Schema.decodeSync(schema)({ type: 'comments' }).display).toBeUndefined()
    // `decodeUnknownSync`, not `decodeSync`: the literal union makes the bad
    // value a TYPE error at this call site, and asserting the RUNTIME refusal
    // is the point — a config arrives as unknown JSON, never as a typed object.
    expect(() =>
      Schema.decodeUnknownSync(schema)({ type: 'comments', display: 'inline' })
    ).toThrow()
  })

  test('a thread may still carry its own keys', () => {
    const schema = Schema.Struct({ type: CommentsTypeLiteral, ...commentsFields })
    const result = Schema.decodeSync(schema)({
      type: 'comments',
      display: 'thread',
      limit: 10,
      sort: 'oldest',
      paginationStyle: 'numbered',
    })
    expect(result.limit).toBe(10)
    expect(result.sort).toBe('oldest')
  })
})
