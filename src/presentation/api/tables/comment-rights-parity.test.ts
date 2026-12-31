/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The page offers a comment box exactly when the comments API would take the
 * post: the SAME callers run through the API's gates (the guest carve-out
 * middleware, the create verdict over the request's effective roles, the
 * moderation refusal, the comment readers) and through the page's judgement
 * (`commentRightsOf`, from the page's session), and the answers must agree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { authorizeComment } from '@/application/use-cases/tables/permissions/authorize-record-verbs'
import { tableEffectiveRoles } from '@/application/use-cases/tables/user-groups'
import { SIGNED_OUT_VISITOR_ROLE } from '@/domain/models/app/auth/permission-evaluation'
import { requiresAuthenticationForComment } from '@/domain/models/app/tables/comment-moderation-policy'
import { admitsCommentRead } from '@/domain/models/app/tables/comment-rights-service'
import { requireAuthOrGuestComment } from '@/presentation/api/middleware/auth'
import { commentRightsOf } from '@/presentation/render/resolve/comment-reader-render-gate'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

type Table = NonNullable<App['tables']>[number]

const tables = [
  {
    id: 1,
    name: 'projects',
    fields: [],
    comments: { threading: true },
    permissions: { read: 'authenticated', comment: ['admin', 'member'] },
  },
  {
    id: 2,
    name: 'briefs',
    fields: [],
    comments: {},
    rowLevelPermissions: { read: { when: 'true' } },
    permissions: { read: 'authenticated', comment: ['editor'], readComments: ['editor'] },
  },
  {
    id: 3,
    name: 'posts',
    fields: [],
    comments: { guestComments: true },
    permissions: { read: 'all' },
  },
  {
    id: 4,
    name: 'reviews',
    fields: [],
    comments: { guestComments: true, moderation: 'auth-required' },
    permissions: { read: 'all', comment: 'all' },
  },
  {
    id: 5,
    name: 'notes',
    fields: [],
    comments: { guestComments: true },
    permissions: { read: 'all', comment: 'authenticated' },
  },
  {
    id: 6,
    name: 'stories',
    fields: [],
    comments: { guestComments: true },
    permissions: { read: 'all', comment: 'all' },
  },
  {
    id: 7,
    name: 'letters',
    fields: [],
    comments: { guestComments: true },
    permissions: { inherit: 'stories' },
  },
  {
    id: 8,
    name: 'events',
    fields: [],
    comments: { guestComments: true },
    permissions: { inherit: 'posts' },
  },
  {
    id: 9,
    name: 'minutes',
    fields: [],
    comments: { guestComments: true },
    permissions: {
      inherit: 'stories',
      comment: 'all',
      override: { comment: 'authenticated' },
    },
  },
] as unknown as readonly Table[]

const app = {
  name: 'parity',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables,
} as unknown as App

/** A signed-in caller: her account role, her groups and her assignment roles. */
interface Account {
  readonly role: string
  readonly groups: readonly string[]
  readonly accessRoles: readonly string[]
}

/** Whether the guest carve-out middleware lets a signed-out POST through to the handler. */
async function guestPostReachesHandler(table: Table): Promise<boolean> {
  const hono = new Hono()
    .use('/api/tables/*', requireAuthOrGuestComment(app))
    .post('/api/tables/:t/records/:r/comments', (c) => c.text('reached'))
  const response = await hono.request(`/api/tables/${table.name}/records/1/comments`, {
    method: 'POST',
  })
  return response.status === 200
}

/** The comments API's answer to a post from a signed-in account (record readable, no share). */
const apiTakesAccountPost = (table: Table, account: Account): boolean => {
  const roles = tableEffectiveRoles(table, account)
  const verdict = authorizeComment(table, { effectiveRoles: roles, allTables: app })
  return verdict._tag === 'Allowed' && admitsCommentRead(table, roles, app)
}

/** The comments API's answer to a post from a signed-out visitor (record readable, no share). */
const apiTakesVisitorPost = async (table: Table): Promise<boolean> => {
  if (!(await guestPostReachesHandler(table))) return false
  const roles = [SIGNED_OUT_VISITOR_ROLE]
  const verdict = authorizeComment(table, { effectiveRoles: roles, allTables: app })
  const moderation = (table.comments ?? {}) as Parameters<
    typeof requiresAuthenticationForComment
  >[0]
  return (
    verdict._tag === 'Allowed' &&
    !requiresAuthenticationForComment(moderation) &&
    admitsCommentRead(table, roles, app)
  )
}

/** The page's session for an account: what the request hydrated. */
const sessionOf = (account: Account): SessionInfo =>
  ({
    userId: 'u-1',
    role: account.role,
    groups: account.groups,
    effectiveRoles: [account.role, ...account.accessRoles],
  }) as unknown as SessionInfo

const table = (name: string): Table => tables.find((candidate) => candidate.name === name)!

const accounts: readonly (readonly [string, Account])[] = [
  ['a member', { role: 'member', groups: [], accessRoles: [] }],
  ['a viewer', { role: 'viewer', groups: [], accessRoles: [] }],
  ['a member assigned editor', { role: 'member', groups: [], accessRoles: ['editor'] }],
  ['an admin', { role: 'admin', groups: [], accessRoles: [] }],
]

describe('the page offers a post exactly when the comments API takes it', () => {
  for (const candidate of tables) {
    for (const [who, account] of accounts) {
      test(`${who} on ${candidate.name}`, () => {
        expect(commentRightsOf(candidate, app, sessionOf(account)).canComment).toBe(
          apiTakesAccountPost(candidate, account)
        )
      })
    }
    test(`a signed-out visitor on ${candidate.name}`, async () => {
      expect(commentRightsOf(candidate, app, undefined).canComment).toBe(
        await apiTakesVisitorPost(candidate)
      )
    })
  }

  test('the assignment role is what lets the member post on briefs', () => {
    const assigned = { role: 'member', groups: [], accessRoles: ['editor'] }
    expect(commentRightsOf(table('briefs'), app, sessionOf(assigned))).toEqual({
      canReadComments: true,
      canComment: true,
    })
    expect(apiTakesAccountPost(table('briefs'), assigned)).toBe(true)
  })
})
