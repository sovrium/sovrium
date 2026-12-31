/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  commentRightsOf,
  COMMENT_RIGHTS_KEY,
  sessionReadsComments,
  stampedCanComment,
  withCommentReadersApplied,
} from './comment-reader-render-gate'
import type { DataSourceDb } from './data-source-contracts'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

const deals = {
  id: 61,
  name: 'deals',
  fields: [],
  permissions: { read: ['admin', 'member', 'viewer'], readComments: ['admin', 'member'] },
}
const notes = { id: 62, name: 'notes', fields: [], permissions: { read: ['member', 'viewer'] } }
const projects = {
  id: 63,
  name: 'projects',
  fields: [],
  comments: { threading: true },
  permissions: {
    read: 'authenticated',
    comment: ['admin', 'member'],
    readComments: 'authenticated',
  },
}
const briefs = {
  id: 64,
  name: 'briefs',
  fields: [],
  comments: {},
  rowLevelPermissions: { read: { when: 'true' } },
  permissions: { read: 'authenticated', comment: ['editor'], readComments: ['editor'] },
}
const app = { name: 'desk', auth: {}, tables: [deals, notes, projects, briefs] } as unknown as App
const table = (name: string) => app.tables!.find((candidate) => candidate.name === name)!
const as = (role: string, extra: Partial<SessionInfo> = {}) =>
  ({ userId: `u-${role}`, role, ...extra }) as SessionInfo

/** A summary as the filter hands it on: its facts, and whether the reader may write. */
const judged = (facts: unknown) =>
  facts as (Readonly<Record<string, unknown>> & { readonly canComment?: boolean }) | undefined

describe('sessionReadsComments', () => {
  test('a reader the comment readers leave out reads no comment; one they name does', () => {
    expect(sessionReadsComments(table('deals'), app, as('viewer'))).toBe(false)
    expect(sessionReadsComments(table('deals'), app, as('member'))).toBe(true)
  })

  test('an admin and a table naming no comment readers admit her', () => {
    expect(sessionReadsComments(table('deals'), app, as('admin', { isUnrestricted: true }))).toBe(
      true
    )
    expect(sessionReadsComments(table('notes'), app, as('viewer'))).toBe(true)
  })

  test('a signed-out reader is outside a role list of comment readers', () => {
    expect(sessionReadsComments(table('deals'), app, undefined)).toBe(false)
  })
})

describe('withCommentReadersApplied', () => {
  const summary = { count: 2, lastRepliers: ['Camille'], lastAt: '2026-11-17T10:00:00Z' }
  const db = {
    readCommentSummaries: async (_table: unknown, ids: readonly string[]) =>
      new Map(ids.map((id) => [id, summary] as const)),
  } as unknown as DataSourceDb

  test('a reply summary is read for a comment reader and withheld from anyone else', async () => {
    const member = withCommentReadersApplied(db, app, as('member'))
    const viewer = withCommentReadersApplied(db, app, as('viewer'))
    // `deals` grants no `comment`: its readers read the thread and may not post in it.
    expect(judged((await member.readCommentSummaries!(deals, ['1'])).get('1'))).toEqual({
      ...summary,
      appName: 'Desk',
      canComment: false,
    })
    expect((await viewer.readCommentSummaries!(deals, ['1'])).size).toBe(0)
    expect(judged((await viewer.readCommentSummaries!(notes, ['1'])).get('1'))).toEqual({
      ...summary,
      appName: 'Desk',
      canComment: false,
    })
  })

  test('a reply the app wrote is named after the app, among the people who replied', async () => {
    const byTheApp = {
      readCommentSummaries: async () =>
        new Map([['1', { ...summary, lastRepliers: [null, 'Camille'] }]]),
    } as unknown as DataSourceDb
    const member = withCommentReadersApplied(byTheApp, app, as('member'))
    expect(judged((await member.readCommentSummaries!(deals, ['1'])).get('1'))).toMatchObject({
      lastRepliers: ['Desk', 'Camille'],
      appName: 'Desk',
    })
  })

  test('a summary says whether its reader may write in the thread it opens', async () => {
    const member = withCommentReadersApplied(db, app, as('member'))
    const viewer = withCommentReadersApplied(db, app, as('viewer'))
    expect(judged((await member.readCommentSummaries!(projects, ['1'])).get('1'))?.canComment).toBe(
      true
    )
    expect(judged((await viewer.readCommentSummaries!(projects, ['1'])).get('1'))?.canComment).toBe(
      false
    )
  })
})

describe('withCommentReadersApplied, with the reader the page overlays', () => {
  const summary = { count: 1, lastRepliers: ['Inès'], lastAt: '2026-11-18T09:00:00Z' }
  const db = {
    readCommentSummaries: async (_table: unknown, ids: readonly string[]) =>
      new Map(ids.map((id) => [id, summary] as const)),
  } as unknown as DataSourceDb

  test('a member whose comment rights come from an assignment role is drawn the summary', async () => {
    const overlaid = as('member', { effectiveRoles: ['member', 'editor'] })
    const asked = { times: 0 }
    const reader = async () => {
      asked.times += 1
      return overlaid
    }
    const guarded = withCommentReadersApplied(db, app, reader)
    expect(judged((await guarded.readCommentSummaries!(briefs, ['1'])).get('1'))).toEqual({
      ...summary,
      appName: 'Desk',
      canComment: true,
    })
    expect(asked.times).toBe(1)
  })

  test('the same member without the assignment is drawn none', async () => {
    const guarded = withCommentReadersApplied(db, app, async () => as('member'))
    expect((await guarded.readCommentSummaries!(briefs, ['1'])).size).toBe(0)
  })
})

describe('commentRightsOf', () => {
  test('a member who may comment reads and writes; a viewer reads and may not write', () => {
    expect(commentRightsOf(table('projects'), app, as('member'))).toEqual({
      canReadComments: true,
      canComment: true,
    })
    expect(commentRightsOf(table('projects'), app, as('viewer'))).toEqual({
      canReadComments: true,
      canComment: false,
    })
  })

  test('a reader the comment readers leave out may neither read nor write', () => {
    expect(commentRightsOf(table('deals'), app, as('viewer'))).toEqual({
      canReadComments: false,
      canComment: false,
    })
  })

  test('an admin reads every thread, and posts where the table takes comments, as the API decides', () => {
    expect(commentRightsOf(table('deals'), app, as('admin'))).toEqual({
      canReadComments: true,
      canComment: false,
    })
    expect(commentRightsOf(table('projects'), app, as('admin')).canComment).toBe(true)
  })

  test('a signed-out visitor on a table without guest comments may not write', () => {
    expect(commentRightsOf(table('projects'), app, undefined).canComment).toBe(false)
  })
})

describe('stampedCanComment', () => {
  test('reads the write right a page pass stamped, and nothing from an unstamped component', () => {
    expect(stampedCanComment({ [COMMENT_RIGHTS_KEY]: { canComment: false } })).toBe(false)
    expect(stampedCanComment({ [COMMENT_RIGHTS_KEY]: { canComment: true } })).toBe(true)
    expect(stampedCanComment({ table: 'projects' })).toBeUndefined()
    expect(stampedCanComment(undefined)).toBeUndefined()
  })
})
