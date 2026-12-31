/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SIGNED_OUT_VISITOR_ROLE } from '@/domain/models/app/auth/permission-evaluation'
import { effectiveRolesOnTable } from './caller-record-gate-service'
import {
  admitsCommentPost,
  admitsCommentRead,
  commentRightsFor,
  drawsGuestForm,
  guestThreadOpens,
  type CommentedTable,
} from './comment-rights-service'

/** A table under row-level rules, whose comments an `editor` assignment reads and writes. */
const briefs: CommentedTable = {
  name: 'briefs',
  comments: {},
  rowLevelPermissions: { read: { when: 'true' } },
  permissions: { read: 'authenticated', comment: ['editor'], readComments: ['editor'] },
}

/** A public blog, its thread open to guests unless a setting closes it. */
const blog = (overrides: Readonly<Record<string, unknown>> = {}): CommentedTable => ({
  name: 'posts',
  comments: { guestComments: true },
  permissions: { read: 'all' },
  ...overrides,
})

const scopeOf = (...tables: CommentedTable[]) => ({ gate: tables, tables })

describe('a right that comes from an assignment role', () => {
  const member = { role: 'member', groups: [] as string[] }
  const assigned = effectiveRolesOnTable(briefs, { ...member, accessRoles: ['editor'] })
  const plain = effectiveRolesOnTable(briefs, member)

  test('a member assigned `editor` may post and read the comments', () => {
    expect(
      commentRightsFor(briefs, scopeOf(briefs), { kind: 'signed-in', roles: assigned })
    ).toEqual({ canReadComments: true, canComment: true })
  })

  test('the same member without the assignment may do neither', () => {
    expect(commentRightsFor(briefs, scopeOf(briefs), { kind: 'signed-in', roles: plain })).toEqual({
      canReadComments: false,
      canComment: false,
    })
    expect(admitsCommentRead(briefs, plain, [briefs])).toBe(false)
    expect(admitsCommentPost(briefs, assigned, [briefs])).toBe(true)
  })
})

describe('a signed-out visitor, under each guest setting', () => {
  const visitor = { kind: 'visitor' as const, roles: [SIGNED_OUT_VISITOR_ROLE] }
  const cases: readonly (readonly [string, CommentedTable, boolean])[] = [
    ['guest comments on, comment grant left out', blog(), false],
    [
      'guest comments on, comment open to all',
      blog({ permissions: { read: 'all', comment: 'all' } }),
      true,
    ],
    [
      'guest comments on, comment for signed-in accounts only',
      blog({ permissions: { read: 'all', comment: 'authenticated' } }),
      false,
    ],
    ['guest comments off', blog({ comments: {} }), false],
    [
      'guest comments on, moderation requires an account',
      blog({ comments: { guestComments: true, moderation: 'auth-required' } }),
      false,
    ],
    [
      'guest comments on, the table read by accounts only',
      blog({ permissions: { read: 'authenticated' } }),
      false,
    ],
  ]

  test.each(cases)('%s', (_label, table, posts) => {
    expect(commentRightsFor(table, scopeOf(table), visitor).canComment).toBe(posts)
  })

  test('the thread lets a visitor read on a guest-comment table whose read is open', () => {
    expect(guestThreadOpens(blog(), [blog()], 'read')).toBe(true)
    expect(guestThreadOpens(blog({ comments: {} }), [blog()], 'read')).toBe(false)
  })
})

describe('a table that takes its rules from another', () => {
  const visitor = { kind: 'visitor' as const, roles: [SIGNED_OUT_VISITOR_ROLE] }
  const open = blog({ name: 'open', permissions: { read: 'all', comment: 'all' } })
  const silent = blog({ name: 'silent' })
  const heir = (permissions: Readonly<Record<string, unknown>>) =>
    blog({ name: 'heir', permissions })

  test.each([
    ['inherits `comment: all`', heir({ inherit: 'open' }), true],
    ['inherits rules that leave `comment` out', heir({ inherit: 'silent' }), false],
    [
      'narrows the inherited `comment`',
      heir({ inherit: 'open', comment: 'all', override: { comment: 'authenticated' } }),
      false,
    ],
  ] as const)('%s', (_label, table, posts) => {
    const scope = scopeOf(open, silent, table)
    expect(commentRightsFor(table, scope, visitor).canComment).toBe(posts)
  })
})

/** Whether a reader is drawn the guest form of `table`. */
const forReader = (table: CommentedTable, signedIn: boolean, canComment = true) =>
  drawsGuestForm(table, [table], { signedIn, canComment })

describe('drawsGuestForm', () => {
  const open = blog({ permissions: { read: 'all', comment: 'all' } })

  test('a signed-out reader is drawn it exactly where she may post on a guest table', () => {
    expect(forReader(open, false)).toBe(true)
    expect(forReader(open, false, false)).toBe(false)
    expect(forReader({ ...open, comments: {} }, false)).toBe(false)
  })

  test('a signed-in reader is drawn it only where comment is open to everyone', () => {
    expect(forReader(open, true)).toBe(true)
    expect(forReader(blog(), true)).toBe(false)
  })
})

describe('an app with no auth', () => {
  test('its visitor is judged as the guest role and is not authenticated', () => {
    const open = blog({ comments: { moderation: 'auth-required' } })
    const caller = { kind: 'open-app' as const, roles: ['guest'] }
    expect(commentRightsFor(open, scopeOf(open), caller).canComment).toBe(false)
  })
})
