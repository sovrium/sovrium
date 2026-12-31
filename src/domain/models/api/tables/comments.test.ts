/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  commentCountResponseSchema,
  commentMentionSchema,
  commentPaginationSchema,
  commentSchema,
  commentUserSchema,
  createCommentRequestSchema,
  createCommentResponseSchema,
  discardedCommentResponseSchema,
  getCommentResponseSchema,
  getRecordHistoryResponseSchema,
  listCommentsResponseSchema,
  MAX_COMMENT_ATTACHMENTS,
  MAX_COMMENT_ID_LENGTH,
  MAX_COMMENT_MENTIONS,
  MAX_COMMENT_TEXT_LENGTH,
  MAX_GUEST_EMAIL_LENGTH,
  MAX_GUEST_NAME_LENGTH,
  mentionableUsersResponseSchema,
  recordHistoryEntrySchema,
  updateCommentResponseSchema,
} from './comments'

const validUser = { id: 'u1', name: 'Alice', email: 'alice@example.com', image: null }

const validComment = {
  id: 'cmt_1',
  tableId: 'tbl_1',
  recordId: 'rec_1',
  userId: 'u1',
  content: 'Great work!',
  parentCommentId: null,
  createdAt: '2025-01-15T10:30:00Z',
  updatedAt: '2025-01-15T10:30:00Z',
  user: { id: 'u1', name: 'Alice', image: null },
  guestName: null,
  status: 'approved',
}

/** The route's literal body must leave the decode byte for byte. */
const expectUnchanged = (schema: Parameters<typeof decodeSafe>[0], body: unknown) => {
  const decoded = decodeSafe(schema)(body)
  expect(decoded.success && JSON.stringify(decoded.data)).toBe(JSON.stringify(body))
}

describe('commentUserSchema', () => {
  test('accepts valid user with image', () => {
    expect(
      decodeSafe(commentUserSchema)({ ...validUser, image: 'https://img.co/a.png' }).success
    ).toBe(true)
  })

  test('accepts null image', () => {
    expect(decodeSafe(commentUserSchema)(validUser).success).toBe(true)
  })

  test('accepts missing image (optional)', () => {
    const { image: _, ...noImage } = validUser
    expect(decodeSafe(commentUserSchema)(noImage).success).toBe(true)
  })
})

describe('commentSchema', () => {
  test('accepts valid comment', () => {
    expect(decodeSafe(commentSchema)(validComment).success).toBe(true)
  })

  test('keeps a comment the app wrote: no account, no guest, postedByApp', () => {
    expectUnchanged(commentSchema, {
      ...validComment,
      userId: null,
      user: undefined,
      postedByApp: true,
    })
  })

  test('keeps the server-rendered HTML of the content beside the content', () => {
    expectUnchanged(commentSchema, {
      ...validComment,
      content: 'Paid **late**',
      contentHtml: '<p>Paid <strong>late</strong></p>',
    })
  })

  test('keeps the files attached to a comment, in the order attached', () => {
    expectUnchanged(commentSchema, {
      ...validComment,
      attachments: [
        {
          id: 'att_1',
          name: 'delivery-note.pdf',
          type: 'application/pdf',
          size: 48_213,
          url: '/api/tables/orders/records/1/comments/cmt_1/attachments/att_1',
        },
      ],
    })
  })

  test('keeps a threaded reply and its moderation state', () => {
    expectUnchanged(commentSchema, {
      ...validComment,
      parentCommentId: 'cmt_0',
      status: 'pending',
      mentions: [],
    })
  })

  test('keeps a guest comment: no account, no user, a name', () => {
    const { user: _, ...guest } = validComment
    expectUnchanged(commentSchema, {
      ...guest,
      userId: null,
      guestName: 'Ada',
      guestEmail: 'ada@example.com',
      mentions: [],
    })
  })

  test('rejects a numeric recordId or tableId: both read as strings', () => {
    expect(decodeSafe(commentSchema)({ ...validComment, recordId: 42 }).success).toBe(false)
    expect(decodeSafe(commentSchema)({ ...validComment, tableId: 1 }).success).toBe(false)
  })

  test('rejects missing content', () => {
    const { content: _, ...noContent } = validComment
    expect(decodeSafe(commentSchema)(noContent).success).toBe(false)
  })
})

describe('commentPaginationSchema', () => {
  test('accepts valid pagination', () => {
    const result = decodeSafe(commentPaginationSchema)({
      total: 50,
      limit: 20,
      offset: 0,
      hasMore: true,
    })
    expect(result.success).toBe(true)
  })
})

describe('Response Schemas', () => {
  test('listCommentsResponseSchema accepts valid response', () => {
    const result = decodeSafe(listCommentsResponseSchema)({
      comments: [validComment],
      pagination: { total: 1, limit: 20, offset: 0, hasMore: false },
    })
    expect(result.success).toBe(true)
  })

  test('getCommentResponseSchema wraps the comment in object, as the handler answers', () => {
    expect(decodeSafe(getCommentResponseSchema)({ comment: validComment }).success).toBe(true)
  })

  test('getCommentResponseSchema rejects a bare, unwrapped comment', () => {
    expect(decodeSafe(getCommentResponseSchema)(validComment).success).toBe(false)
  })

  test('getCommentResponseSchema carries the resolved mentions', () => {
    const result = decodeSafe(getCommentResponseSchema)({
      comment: { ...validComment, content: 'Ping @[u2]', mentions: [{ id: 'u2', name: 'Carol' }] },
    })
    expect(result.success && result.data.comment.mentions).toEqual([{ id: 'u2', name: 'Carol' }])
  })

  test('listCommentsResponseSchema has no pagination without a limit, and counts unread', () => {
    expectUnchanged(listCommentsResponseSchema, { comments: [], unreadCount: 2 })
  })

  test('createCommentResponseSchema answers the comment and its moderation state', () => {
    expectUnchanged(createCommentResponseSchema, { comment: validComment, status: 'approved' })
  })

  test('a comment carries at most ten files', () => {
    expect(MAX_COMMENT_ATTACHMENTS).toBe(10)
  })

  test('commentCountResponseSchema answers one published total', () => {
    expectUnchanged(commentCountResponseSchema, { count: 3 })
    expectUnchanged(commentCountResponseSchema, { count: 0 })
  })

  test('commentCountResponseSchema refuses a negative, fractional or missing count', () => {
    for (const answer of [{ count: -1 }, { count: 2.5 }, {}]) {
      expect(decodeSafe(commentCountResponseSchema)(answer).success).toBe(false)
    }
  })

  test('discardedCommentResponseSchema reads as a success', () => {
    expectUnchanged(discardedCommentResponseSchema, { success: true, discarded: true })
  })

  test('updateCommentResponseSchema wraps the comment in object, as the handler answers', () => {
    expect(decodeSafe(updateCommentResponseSchema)({ comment: validComment }).success).toBe(true)
  })

  test('updateCommentResponseSchema keeps the flat row a moderation change answers', () => {
    expectUnchanged(updateCommentResponseSchema, {
      id: 'cmt_1',
      tableId: 'tbl_1',
      recordId: 'rec_1',
      userId: 'u1',
      content: 'Great work!',
      status: 'rejected',
      createdAt: '2025-01-15T10:30:00.000Z',
      updatedAt: '2025-01-15T10:31:00.000Z',
    })
  })

  test('updateCommentResponseSchema rejects a comment with no moderation status', () => {
    const { status: _, ...noStatus } = validComment
    expect(decodeSafe(updateCommentResponseSchema)(noStatus).success).toBe(false)
  })
})

describe('comment mentions', () => {
  const carol = { id: 'u2', name: 'Carol Dupont' }

  test('commentMentionSchema accepts an id and a display name', () => {
    expect(decodeSafe(commentMentionSchema)(carol).success).toBe(true)
  })

  test('commentMentionSchema rejects a mention without a name', () => {
    expect(decodeSafe(commentMentionSchema)({ id: 'u2' }).success).toBe(false)
  })

  test('commentMentionSchema never carries an email', () => {
    const result = decodeSafe(commentMentionSchema)({ ...carol, email: 'carol@example.com' })
    expect(result.success && 'email' in result.data).toBe(false)
  })

  test('a comment decodes without mentions (optional)', () => {
    const result = decodeSafe(commentSchema)(validComment)
    expect(result.success && result.data.mentions).toBeUndefined()
  })

  test('a comment carries its resolved mentions', () => {
    const result = decodeSafe(commentSchema)({
      ...validComment,
      content: 'Looping in @[u2].',
      mentions: [carol],
    })
    expect(result.success && result.data.mentions).toEqual([carol])
  })

  test('a comment rejects a malformed mention entry', () => {
    const result = decodeSafe(commentSchema)({ ...validComment, mentions: [{ name: 'Carol' }] })
    expect(result.success).toBe(false)
  })

  test('list and create responses carry mentions on each comment', () => {
    const withMention = { ...validComment, content: '@[u2] please sign.', mentions: [carol] }
    const listed = decodeSafe(listCommentsResponseSchema)({
      comments: [withMention],
      pagination: { total: 1, limit: 20, offset: 0, hasMore: false },
    })
    expect(listed.success && listed.data.comments[0]?.mentions).toEqual([carol])
    const created = decodeSafe(createCommentResponseSchema)({
      comment: withMention,
      status: 'approved',
    })
    expect(created.success && created.data.comment.mentions).toEqual([carol])
  })
})

describe('mentionableUsersResponseSchema', () => {
  test('accepts readers of the record with or without an avatar', () => {
    const result = decodeSafe(mentionableUsersResponseSchema)({
      users: [
        { id: 'u2', name: 'Carol Dupont', image: null },
        { id: 'u3', name: 'Camille Roux', image: 'https://img.co/c.png' },
        { id: 'u4', name: 'Paul Martin' },
      ],
    })
    expect(result.success).toBe(true)
  })

  test('accepts an empty list (nobody matches)', () => {
    expect(decodeSafe(mentionableUsersResponseSchema)({ users: [] }).success).toBe(true)
  })

  test('never exposes an email address', () => {
    const result = decodeSafe(mentionableUsersResponseSchema)({
      users: [{ id: 'u2', name: 'Carol Dupont', image: null, email: 'carol@example.com' }],
    })
    expect(result.success && result.data.users.some((user) => 'email' in user)).toBe(false)
  })

  test('rejects a body without the users array', () => {
    expect(decodeSafe(mentionableUsersResponseSchema)({}).success).toBe(false)
  })
})

describe('recordHistoryEntrySchema', () => {
  const validEntry = {
    action: 'update' as const,
    createdAt: '2026-10-05T10:30:00.000Z',
    changes: {
      before: { id: 42, status: 'pending' },
      after: { id: 42, status: 'approved' },
    },
    user: { id: 'u1', name: 'Alice' },
    userName: 'Alice',
  }

  test('accepts an entry as the history route answers it', () => {
    expect(decodeSafe(recordHistoryEntrySchema)(validEntry).success).toBe(true)
  })

  test('accepts a create, which carries the record after only', () => {
    const result = decodeSafe(recordHistoryEntrySchema)({
      ...validEntry,
      action: 'create',
      changes: { after: { id: 42, status: 'pending' } },
    })
    expect(result.success).toBe(true)
  })

  test('accepts an entry no user made, with no user key and a null userName', () => {
    const { user: _, ...systemEntry } = validEntry
    expect(decodeSafe(recordHistoryEntrySchema)({ ...systemEntry, userName: null }).success).toBe(
      true
    )
  })

  test('refuses an entry missing userName: no one is said with null, never by omission', () => {
    const { userName: _, ...withoutName } = validEntry
    expect(decodeSafe(recordHistoryEntrySchema)(withoutName).success).toBe(false)
  })

  test('refuses an action the history never records', () => {
    expect(decodeSafe(recordHistoryEntrySchema)({ ...validEntry, action: 'archive' }).success).toBe(
      false
    )
  })
})

describe('getRecordHistoryResponseSchema', () => {
  test('accepts response with pagination', () => {
    const result = decodeSafe(getRecordHistoryResponseSchema)({
      history: [],
      total: 0,
      pagination: { total: 0, limit: 20, offset: 0 },
    })
    expect(result.success).toBe(true)
  })

  test('keeps the key order of the pagination the program writes', () => {
    expectUnchanged(getRecordHistoryResponseSchema, {
      history: [],
      total: 0,
      pagination: { limit: 0, offset: 0, total: 0 },
    })
  })

  test('accepts a permanent deletion', () => {
    expect(
      decodeSafe(recordHistoryEntrySchema)({
        action: 'permanent_delete',
        createdAt: '2025-01-15T10:30:00.000Z',
        changes: null,
        userName: null,
      }).success
    ).toBe(true)
  })

  test('accepts a share and an unshare entry', () => {
    for (const action of ['share', 'unshare']) {
      expect(
        decodeSafe(recordHistoryEntrySchema)({
          action,
          createdAt: '2025-01-15T10:30:00.000Z',
          changes: null,
          userName: null,
        }).success
      ).toBe(true)
    }
  })

  test('refuses a response without its top-level total', () => {
    expect(decodeSafe(getRecordHistoryResponseSchema)({ history: [] }).success).toBe(false)
  })
})

/** `count` distinct ids from `u-<from>`. */
const ids = (from: number, count: number): string[] =>
  Array.from({ length: count }, (_, i) => `u-${from + i}`)

/** The `@[<id>]` markup naming each of `list`. */
const markup = (list: readonly string[]): string => list.map((id) => `@[${id}]`).join(' ')

describe('createCommentRequestSchema mention cap', () => {
  test('caps a comment at 50 distinct mentions', () => {
    expect(MAX_COMMENT_MENTIONS).toBe(50)
  })

  test('accepts 50 distinct ids in the mentions array', () => {
    const result = decodeSafe(createCommentRequestSchema)({
      content: 'Agenda is out.',
      mentions: ids(1, 50),
    })
    expect(result.success).toBe(true)
  })

  test('rejects 51 distinct ids in the mentions array', () => {
    const result = decodeSafe(createCommentRequestSchema)({
      content: 'Agenda is out.',
      mentions: ids(1, 51),
    })
    expect(result.success).toBe(false)
  })

  test('rejects 51 distinct ids carried by the markup alone', () => {
    const result = decodeSafe(createCommentRequestSchema)({ content: markup(ids(1, 51)) })
    expect(result.success).toBe(false)
  })

  test('counts an id in both the markup and the array once', () => {
    const result = decodeSafe(createCommentRequestSchema)({
      content: markup(ids(1, 40)),
      mentions: ids(31, 20),
    })
    expect(result.success).toBe(true)
  })

  test('rejects 51 distinct ids across the markup and the array', () => {
    const result = decodeSafe(createCommentRequestSchema)({
      content: markup(ids(1, 40)),
      mentions: ids(31, 21),
    })
    expect(result.success).toBe(false)
  })

  test('counts repeated ids once', () => {
    const result = decodeSafe(createCommentRequestSchema)({
      content: markup([...ids(1, 50), ...ids(1, 50)]),
      mentions: ids(1, 50),
    })
    expect(result.success).toBe(true)
  })

  test('reads the markup of `body` when a comment is sent under that alias', () => {
    const result = decodeSafe(createCommentRequestSchema)({ body: markup(ids(1, 51)) })
    expect(result.success).toBe(false)
  })

  test('names the limit in the refusal', () => {
    const result = decodeSafe(createCommentRequestSchema)({
      content: 'Agenda is out.',
      mentions: ids(1, 51),
    })
    expect(result.success ? '' : String(result.error)).toContain('at most 50 people')
  })
})

describe('createCommentRequestSchema field bounds', () => {
  test('accepts every field exactly at its limit', () => {
    const result = decodeSafe(createCommentRequestSchema)({
      content: 'c'.repeat(MAX_COMMENT_TEXT_LENGTH),
      parentCommentId: 'p'.repeat(MAX_COMMENT_ID_LENGTH),
      authorId: 'a'.repeat(MAX_COMMENT_ID_LENGTH),
      mentions: ['m'.repeat(MAX_COMMENT_ID_LENGTH)],
      guestName: 'n'.repeat(MAX_GUEST_NAME_LENGTH),
      guestEmail: 'e'.repeat(MAX_GUEST_EMAIL_LENGTH),
    })
    expect(result.success).toBe(true)
  })

  test('accepts the empty guest email the guest form sends when none is required', () => {
    const result = decodeSafe(createCommentRequestSchema)({
      content: 'Lovely bread.',
      guestName: 'Marguerite',
      guestEmail: '',
    })
    expect(result.success).toBe(true)
  })

  test.each([
    ['content', { content: 'c'.repeat(MAX_COMMENT_TEXT_LENGTH + 1) }],
    ['body', { body: 'b'.repeat(MAX_COMMENT_TEXT_LENGTH + 1) }],
    ['parentCommentId', { content: 'x', parentCommentId: 'p'.repeat(MAX_COMMENT_ID_LENGTH + 1) }],
    ['authorId', { content: 'x', authorId: 'a'.repeat(MAX_COMMENT_ID_LENGTH + 1) }],
    ['a mention', { content: 'x', mentions: ['m'.repeat(MAX_COMMENT_ID_LENGTH + 1)] }],
    ['guestName', { content: 'x', guestName: 'n'.repeat(MAX_GUEST_NAME_LENGTH + 1) }],
    ['guestEmail', { content: 'x', guestEmail: 'e'.repeat(MAX_GUEST_EMAIL_LENGTH + 1) }],
    ['honeypot', { content: 'x', honeypot: 'h'.repeat(1001) }],
  ])('rejects %s one character over its limit', (_field, payload) => {
    expect(decodeSafe(createCommentRequestSchema)(payload).success).toBe(false)
  })
})
