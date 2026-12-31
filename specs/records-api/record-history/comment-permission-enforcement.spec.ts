/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, userAccessInsert, freshOnFirstBoot } from '@/specs/fixtures'
import {
  PARITY_DESK_APP,
  askEveryParityCaller,
  enrolParityCast,
  signInAsParityCaller,
  withdrawRemovedCaller,
} from '@/specs/fixtures/effective-roles-parity'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Comment permission enforcement
 *
 * User Story: US-RECORDS-API-RECORD-HISTORY-COMMENT-PERMISSION-ENFORCEMENT
 *
 * Two contracts, both answering a refusal with the uniform 404 (anti-enumeration):
 *
 * - `permissions.comment` decides who may post (DEC-046). A table that grants
 *   read but has no `comments` block and no `comment` grant — a "post-it"
 *   table — is not commentable.
 * - Every comment route answers to the record's row-level read rule, judged on
 *   the record the comment belongs to: a record the rule hides from the caller
 *   answers exactly as a missing record (PERMISSION-005 to -012).
 */

const clientTicketsApp = {
  name: 'client-tickets',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }] as const,
    roles: [{ name: 'customer-admin' }],
    scopeTables: ['clients'],
  },
  tables: [
    {
      id: 1,
      name: 'clients',
      primaryKey: { type: 'text' as const, field: 'id' as const },
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
    },
    {
      id: 2,
      name: 'tickets',
      primaryKey: { type: 'text' as const, field: 'id' as const },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'client_id', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin', 'customer-admin'],
        comment: ['admin', 'customer-admin'],
      },
      rowLevelPermissions: {
        read: {
          when: {
            field: 'client_id',
            operator: 'in' as const,
            value: '$currentUser.assignments.clients',
          },
        },
      },
      comments: { threading: true },
    },
  ],
}

/**
 * A stockist portal: the team (admins and members) discusses each deal in its
 * comments; an outside stockist, a viewer, reads her own deal but not the
 * team's thread on it.
 */
const stockistDealsApp = {
  name: 'paper-barn-deals',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 61,
      name: 'deals',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
      permissions: {
        read: ['admin', 'member', 'viewer'],
        comment: ['admin', 'member'],
        readComments: ['admin', 'member'],
      },
      comments: { threading: true, readTracking: true },
    },
    {
      id: 62,
      name: 'mention_log',
      fields: [{ id: 1, name: 'mentions_csv', type: 'single-line-text' as const }],
    },
  ],
  automations: [
    {
      name: 'log-deal-mentions',
      trigger: { type: 'comment' as const, table: 'deals', filter: { mentionsOnly: true } },
      actions: [
        {
          name: 'log',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'mention_log', data: { mentions_csv: '{{join trigger.mentions ","}}' } },
        },
      ],
    },
  ],
} as const

/** Rose Martin, the stockist, a viewer of her own deal. */
const ROSE = { email: 'rose@paperbarn.example', password: 'RosePaper1234!', name: 'Rose Martin' }

test.describe('US-RECORDS-API-RECORD-HISTORY-COMMENT-PERMISSION-ENFORCEMENT: Comment permission enforcement', () => {
  test(
    'API-TABLES-RECORDS-COMMENTS-PERMISSION-001: a readable table with no comment grant rejects a comment with 404 (non-commentable)',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a "post-it" table — readable by members, but declaring neither a
      // `comments` block nor a `permissions.comment` grant.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'postits',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'note', type: 'single-line-text', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: ['admin', 'member'], create: ['admin', 'member'] },
          },
        ],
      })
      await createAuthenticatedMember()
      await executeQuery(`INSERT INTO postits (id, note) VALUES (1, 'Un post-it')`)

      // WHEN: a member who CAN read the record tries to comment on it.
      const response = await request.post('/api/tables/postits/records/1/comments', {
        data: { content: 'On en discute ?' },
      })

      // THEN: rejected — the table is not a commentable surface. 404 (S1
      // anti-enumeration: a non-commentable table must not be discoverable via
      // the comment endpoint).
      expect(response.status()).toBe(404)
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-PERMISSION-002: a table that grants comment to a role accepts a comment from that role',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a discussion table that grants `comment` to members.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'discussions',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            comments: { threading: true },
            permissions: {
              read: ['admin', 'member'],
              create: ['admin', 'member'],
              comment: ['admin', 'member'],
            },
          },
        ],
      })
      await createAuthenticatedMember()
      await executeQuery(`INSERT INTO discussions (id, title) VALUES (1, 'Sujet')`)

      // WHEN: a granted member comments on the record.
      const response = await request.post('/api/tables/discussions/records/1/comments', {
        data: { content: 'Bonne idée.' },
      })

      // THEN: accepted (201) — the comment grant applies.
      expect(response.status()).toBe(201)
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-PERMISSION-003: a role that can read but is not in the comment grant is rejected with 404',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: an admin-notes table readable by members but whose comment grant is
      // admin-only.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'admin_notes',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'note', type: 'single-line-text', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            comments: { threading: false },
            permissions: {
              read: ['admin', 'member'],
              create: ['admin', 'member'],
              comment: ['admin'],
            },
          },
        ],
      })
      await createAuthenticatedMember()
      await executeQuery(`INSERT INTO admin_notes (id, note) VALUES (1, 'Note interne')`)

      // WHEN: a member (who can READ the record but is NOT in the comment grant)
      // tries to comment.
      const response = await request.post('/api/tables/admin_notes/records/1/comments', {
        data: { content: 'Je peux commenter ?' },
      })

      // THEN: rejected — read access does not confer comment access. 404 (S1).
      expect(response.status()).toBe(404)
    }
  )

  /**
   * PINS: `resolveCommentableTable` in `comment-create-handler.ts`, serving POST
   * /api/tables/:t/records/:r/comments.
   *
   * TWO GATES ON ONE LINE, and the second is the reason this is pinned apart
   * from API-TABLES-RECORDS-COMMENTS-LIST-012:
   *
   *   !hasReadPermissionForRoles(table, effectiveRoles, app.tables) ||
   *   !hasCommentPermissionForRoles(table, effectiveRoles, app.tables)
   *
   * Both gates judge the caller's effective roles, groups included, as every
   * other verb of the records API does. A grant written `group:ops` is matched
   * against the groups of the caller, never against her role.
   *
   * DIRECTION: a mismatch fails CLOSED (404, S1 anti-enumeration). Pinned as
   * PARITY: the records API and the comment routes answer alike (DEC-096).
   */
  test(
    'API-TABLES-RECORDS-COMMENTS-PERMISSION-004: a group: grant on read AND comment admits a member the bare role never names',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: a discussions table whose read AND comment grants both name
      // `group:ops` and never a bare `member`. Both gates in
      // `resolveCommentableTable` must therefore be satisfied by the group
      // overlay alone.
      await startServerWithSchema({
        name: 'comment-create-group-app',
        auth: { strategies: [{ type: 'emailAndPassword' }], groups: [{ name: 'ops' }] },
        tables: [
          {
            id: 1,
            name: 'discussions',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            comments: { threading: true },
            permissions: { read: ['admin', 'group:ops'], comment: ['admin', 'group:ops'] },
          },
        ],
      })

      // An administrator — `add-team-member` below is an administrator's act.
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
      const { user } = await createAuthenticatedUser({
        email: 'ops@example.com',
        password: 'Pass123!',
        name: 'Ops',
      })
      await signIn({ email: 'admin@example.com', password: 'Admin123!' })
      const teams = await (await request.get('/api/auth/organization/list-teams')).json()
      const teamId = teams.teams.find((t: { name: string }) => t.name === 'ops')?.id
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId, userId: user.id },
      })

      await executeQuery(`INSERT INTO discussions (id, title) VALUES (1, 'Sujet')`)
      await signIn({ email: 'ops@example.com', password: 'Pass123!' })

      // POSITIVE CONTROL: the same member reads the RECORD, through the
      // group-AWARE records gate (`checkRoleOnlyReadGate` ->
      // `hasReadPermissionForRoles`). A 200 proves the membership took effect,
      // so the refusal below belongs to the comment gates. Deliberately not another comment
      // endpoint: the control stands on a gate this test is not about.
      const control = await request.get('/api/tables/discussions/records')
      expect(control.status()).toBe(200)

      // WHEN: the group member posts a comment.
      const response = await request.post('/api/tables/discussions/records/1/comments', {
        data: { content: 'On expédie demain.' },
      })

      // THEN: accepted.
      expect(response.status()).toBe(201)

      // THEN — THE EFFECT: the comment is on disk, attributed to this user. A
      // 201 that stored nothing would satisfy the status assertion and still
      // be a broken grant. Read through raw SQL rather than the comment LIST
      // endpoint, so the assertion does not depend on that endpoint's own gate.
      const stored = await executeQuery(
        `SELECT user_id, content FROM system.record_comments WHERE record_id = '1'`
      )
      expect(stored.rowCount).toBe(1)
      expect(stored.rows[0]?.['user_id']).toBe(user.id)
      expect(stored.rows[0]?.['content']).toBe('On expédie demain.')
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ==========================================================================
  test(
    'API-RECORDS-RECORD-HISTORY-COMMENT-PERMISSION-ENFORCEMENT-REGRESSION: comment-ability follows permissions.comment, not read',
    { tag: ['@regression', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      createAuthenticatedViewer,
      signIn,
    }) => {
      test.setTimeout(60_000)

      await test.step('Setup: a commentable table and a non-commentable post-it table, both readable by members', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'discussions',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text', required: true },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              comments: { threading: true },
              permissions: {
                read: ['admin', 'member'],
                create: ['admin', 'member'],
                comment: ['admin', 'member'],
              },
            },
            {
              id: 2,
              name: 'postits',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'note', type: 'single-line-text', required: true },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: { read: ['admin', 'member'], create: ['admin', 'member'] },
            },
            {
              id: 3,
              name: 'admin_notes',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'note', type: 'single-line-text', required: true },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              comments: { threading: false },
              permissions: {
                read: ['admin', 'member'],
                create: ['admin', 'member'],
                comment: ['admin'],
              },
            },
          ],
        })
        await createAuthenticatedMember()
        await executeQuery(`INSERT INTO discussions (id, title) VALUES (1, 'Sujet')`)
        await executeQuery(`INSERT INTO postits (id, note) VALUES (1, 'Un post-it')`)
        await executeQuery(`INSERT INTO admin_notes (id, note) VALUES (1, 'Note interne')`)
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-PERMISSION-002: a granted member comments on a discussion (201)', async () => {
        expect(
          (
            await request.post('/api/tables/discussions/records/1/comments', {
              data: { content: 'Bonne idée.' },
            })
          ).status()
        ).toBe(201)
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-PERMISSION-001: the same member cannot comment on a non-commentable post-it (404)', async () => {
        expect(
          (
            await request.post('/api/tables/postits/records/1/comments', {
              data: { content: 'On en discute ?' },
            })
          ).status()
        ).toBe(404)
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-PERMISSION-003: the member can read admin_notes but is not in its comment grant, so is denied (404)', async () => {
        expect(
          (
            await request.post('/api/tables/admin_notes/records/1/comments', {
              data: { content: 'Je peux commenter ?' },
            })
          ).status()
        ).toBe(404)
      })

      // ── Story 1: the comment-create gates honour group grants

      {
        const { user } =
          await test.step('API-RECORDS-RECORD-HISTORY-COMMENT-PERMISSION-ENFORCEMENT-REGRESSION-2: the comment-create gates honour group grants', async () => {
            await startServerWithSchema(
              {
                name: 'comment-create-group-app',
                auth: { strategies: [{ type: 'emailAndPassword' }], groups: [{ name: 'ops' }] },
                tables: [
                  {
                    id: 1,
                    name: 'discussions',
                    fields: [
                      { id: 1, name: 'id', type: 'integer', required: true },
                      { id: 2, name: 'title', type: 'single-line-text', required: true },
                    ],
                    primaryKey: { type: 'composite', fields: ['id'] },
                    comments: { threading: true },
                    permissions: { read: ['admin', 'group:ops'], comment: ['admin', 'group:ops'] },
                  },
                ],
              },
              { freshDatabase: true }
            )
            await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
            const { user } = await createAuthenticatedUser({
              email: 'ops@example.com',
              password: 'Pass123!',
              name: 'Ops',
            })
            await signIn({ email: 'admin@example.com', password: 'Admin123!' })
            const teams = await (await request.get('/api/auth/organization/list-teams')).json()
            const teamId = teams.teams.find((t: { name: string }) => t.name === 'ops')?.id
            await request.post('/api/auth/organization/add-team-member', {
              data: { teamId, userId: user.id },
            })
            await executeQuery(`INSERT INTO discussions (id, title) VALUES (1, 'Sujet')`)
            await signIn({ email: 'ops@example.com', password: 'Pass123!' })
            // Shared positive control: the group overlay is live on this session.
            expect((await request.get('/api/tables/discussions/records')).status()).toBe(200)
            return { user }
          })

        await test.step('API-TABLES-RECORDS-COMMENTS-PERMISSION-004: the read AND comment gates both honour the grant', async () => {
          const response = await request.post('/api/tables/discussions/records/1/comments', {
            data: { content: 'On expédie demain.' },
          })
          expect(response.status()).toBe(201)
          const stored = await executeQuery(
            `SELECT user_id FROM system.record_comments WHERE record_id = '1'`
          )
          expect(stored.rowCount).toBe(1)
          expect(stored.rows[0]?.['user_id']).toBe(user.id)
        })
      }

      // ── Story 2: every comment route answers a record the row-level read rule hides exactly as a missing record

      {
        const { daveId, missing } =
          await test.step('API-RECORDS-RECORD-HISTORY-COMMENT-PERMISSION-ENFORCEMENT-REGRESSION-3: every comment route answers a record the row-level read rule hides exactly as a missing record', async () => {
            const { daveId } = await openIncidentDesk({
              startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
              executeQuery,
              createAuthenticatedAdmin,
              createAuthenticatedMember,
            })
            const missing = await (await request.get('/api/tables/7/records/999/comments')).json()
            return { daveId, missing }
          })

        await test.step('API-TABLES-RECORDS-COMMENTS-PERMISSION-005: the hidden record lists no thread', async () => {
          const hidden = await request.get('/api/tables/7/records/2/comments')
          expect(hidden.status()).toBe(404)
          expect(await hidden.json()).toEqual(missing)
          expect((await request.get('/api/tables/7/records/1/comments')).status()).toBe(200)
        })

        await test.step('API-TABLES-RECORDS-COMMENTS-PERMISSION-006: a comment on the hidden record does not read by id', async () => {
          const hidden = await request.get('/api/tables/7/records/2/comments/c_leadership_lead')
          expect(hidden.status()).toBe(404)
          expect(await hidden.json()).toEqual(missing)
          expect((await request.get('/api/tables/7/records/1/comments/c_team_lead')).status()).toBe(
            200
          )
        })

        await test.step('API-TABLES-RECORDS-COMMENTS-PERMISSION-007: a post on the hidden record is refused and stores nothing', async () => {
          const hidden = await request.post('/api/tables/7/records/2/comments', {
            data: { content: 'Can I help with the payroll export?' },
          })
          expect(hidden.status()).toBe(404)
          expect(await hidden.json()).toEqual(missing)
          const stored = await executeQuery(
            `SELECT id FROM system.record_comments WHERE record_id = '2' ORDER BY id`
          )
          expect(stored.rows.map((row) => row['id'])).toEqual([
            'c_leadership_dave',
            'c_leadership_lead',
          ])
        })

        await test.step('API-TABLES-RECORDS-COMMENTS-PERMISSION-008: the author cannot edit his comment on the hidden record', async () => {
          const hidden = await request.patch('/api/tables/7/records/2/comments/c_leadership_dave', {
            data: { content: 'Never mind, the link is gone now.' },
          })
          expect(hidden.status()).toBe(404)
          expect(await hidden.json()).toEqual(missing)
          const stored = await executeQuery(
            `SELECT content FROM system.record_comments WHERE id = 'c_leadership_dave'`
          )
          expect(stored.rows[0]?.['content']).toBe('I found the export link in the support wiki.')
        })

        await test.step('API-TABLES-RECORDS-COMMENTS-PERMISSION-009: the author cannot delete his comment on the hidden record', async () => {
          const hidden = await request.delete('/api/tables/7/records/2/comments/c_leadership_dave')
          expect(hidden.status()).toBe(404)
          expect(await hidden.json()).toEqual(missing)
          const stored = await executeQuery(
            `SELECT deleted_at FROM system.record_comments WHERE id = 'c_leadership_dave'`
          )
          expect(stored.rows[0]?.['deleted_at']).toBeNull()
        })

        await test.step('API-TABLES-RECORDS-COMMENTS-PERMISSION-010: the hidden thread cannot be marked read', async () => {
          const hidden = await request.post('/api/tables/7/records/2/comments/read')
          expect(hidden.status()).toBe(404)
          expect(await hidden.json()).toEqual(missing)
          expect((await request.post('/api/tables/7/records/1/comments/read')).status()).toBe(200)
          const marks = await executeQuery(
            `SELECT record_id FROM system.comment_read_state WHERE user_id = $1`,
            [daveId]
          )
          expect(marks.rows.map((row) => String(row['record_id']))).toEqual(['1'])
        })

        await test.step('API-TABLES-RECORDS-COMMENTS-PERMISSION-012: a comment on a hidden record stays hidden when its URL names a record the caller can read', async () => {
          const read = await request.get('/api/tables/7/records/1/comments/c_leadership_lead')
          expect(read.status()).toBe(404)
          expect(await read.json()).toEqual(missing)
          const edit = await request.patch('/api/tables/7/records/1/comments/c_leadership_dave', {
            data: { content: 'Never mind, the link is gone now.' },
          })
          expect(edit.status()).toBe(404)
          expect(
            (await request.delete('/api/tables/7/records/1/comments/c_leadership_dave')).status()
          ).toBe(404)
        })

        await test.step('API-TABLES-RECORDS-COMMENTS-PERMISSION-011: the hidden record has no mention picker', async () => {
          const hidden = await request.get('/api/tables/7/records/2/comments/mentionable')
          expect(hidden.status()).toBe(404)
          const wire = await hidden.text()
          expect(JSON.parse(wire)).toEqual(missing)
          expect(wire).not.toContain('Nadia Incident Lead')
          const visible = await request.get('/api/tables/7/records/1/comments/mentionable')
          expect(JSON.stringify(await visible.json())).toContain('Carol Oncall')
        })
      }

      // ── Story 3: a group: grant reaches the comment thread of a row-rule table

      {
        await test.step('API-RECORDS-RECORD-HISTORY-COMMENT-PERMISSION-ENFORCEMENT-REGRESSION-4: a group: grant reaches the comment thread of a row-rule table', async () => {
          await startServerWithSchema(dispatchThreadsApp, { freshDatabase: true })
          const { user: lead } = await createAuthenticatedAdmin({
            email: 'lead@dispatch.example',
            password: 'Admin123!',
          })
          const { user: olivia } = await createAuthenticatedUser({
            email: 'olivia@dispatch.example',
            password: 'Pass123!',
            name: 'Olivia Dispatcher',
          })
          await signIn({ email: 'lead@dispatch.example', password: 'Admin123!' })
          const teams = await (await request.get('/api/auth/organization/list-teams')).json()
          const teamId = teams.teams.find((t: { name: string }) => t.name === 'ops')?.id
          await request.post('/api/auth/organization/add-team-member', {
            data: { teamId, userId: olivia.id },
          })
          await executeQuery(
            `INSERT INTO dispatch_notes (id, summary, region) VALUES (100, 'Truck 12 leaves Lille at 06:00', 'north')`
          )
          await executeQuery(`INSERT INTO depots (id, code) VALUES (100, 'LIL-01')`)
          await executeQuery(
            `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
   VALUES ('c_dispatch', '100', '41', $1, 'Driver confirmed the 06:00 slot.')`,
            [lead.id]
          )
          await signIn({ email: 'olivia@dispatch.example', password: 'Pass123!' })
          expect((await request.get('/api/tables/42/records/100')).status()).toBe(200)
        })

        await test.step('API-TABLES-RECORDS-COMMENTS-PERMISSION-013: the comment thread of a row-rule table honours a group: read grant', async () => {
          const thread = await request.get('/api/tables/41/records/100/comments')
          expect(thread.status()).toBe(200)
          expect(JSON.stringify(await thread.json())).toContain('Driver confirmed the 06:00 slot.')
        })
      }

      // ── Story 4: the mention audience is the records API audience

      {
        await test.step('API-RECORDS-RECORD-HISTORY-COMMENT-PERMISSION-ENFORCEMENT-REGRESSION-5: the mention audience is the records API audience', async () => {
          await startServerWithSchema(clientTicketsApp, { freshDatabase: true })
          const { user: bob } = await createAuthenticatedUser({
            email: 'bob@globex.example',
            password: 'SecurePass123!',
            name: 'Bob Globex',
          })
          const { user: alice } = await createAuthenticatedUser({
            email: 'alice@acme.example',
            password: 'SecurePass123!',
            name: 'Alice Acme',
          })
          await executeQuery([
            "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
            "INSERT INTO tickets (id, title, client_id) VALUES ('t1', 'Acme invoice export fails', 'c1')",
            userAccessInsert('postgres', {
              userId: alice.id,
              tableSlug: 'clients',
              recordIds: ['c1'],
              role: 'customer-admin',
            }),
            userAccessInsert('postgres', {
              userId: bob.id,
              tableSlug: 'clients',
              recordIds: ['c2'],
              role: 'customer-admin',
            }),
          ])
          await createAuthenticatedAdmin({
            email: 'nadia@support.example',
            name: 'Nadia Support Lead',
          })
        })

        await test.step('API-TABLES-RECORDS-COMMENTS-PERMISSION-014: the mention picker offers a person who reads the record through a user_access role, and never one the row rule hides it from', async () => {
          const picker = await request.get('/api/tables/tickets/records/t1/comments/mentionable')
          expect(picker.status()).toBe(200)
          const offered = ((await picker.json()) as { users: { name: string }[] }).users.map(
            (user) => user.name
          )
          expect(offered).toContain('Alice Acme')
          expect(offered).not.toContain('Bob Globex')
        })
      }

      // ── Story 5: the comment thread of a row-level record admits exactly the callers the record admits

      {
        const { cast } =
          await test.step('API-RECORDS-RECORD-HISTORY-COMMENT-PERMISSION-ENFORCEMENT-REGRESSION-6: the comment thread of a row-level record admits exactly the callers the record admits', async () => {
            await startServerWithSchema(PARITY_DESK_APP as never, { freshDatabase: true })
            const cast = await enrolParityCast({
              request,
              executeQuery,
              signIn,
              createAuthenticatedAdmin,
              createCaller: createAuthenticatedMember,
            })
            await executeQuery(
              "INSERT INTO cases (id, title, status) VALUES ('k1', 'Acme lease dispute', 'open')"
            )
            return { cast }
          })

        await test.step('API-TABLES-RECORDS-COMMENTS-PERMISSION-015: an assignment role and a group open the thread, a withdrawn grant does not', async () => {
          await signInAsParityCaller(signIn, cast, 'removed')
          expect((await request.get('/api/tables/cases/records/k1/comments')).status()).toBe(200)
          await withdrawRemovedCaller({ request, executeQuery, signIn }, cast)
          const answers = await askEveryParityCaller(signIn, cast, async (caller) => [
            (await request.get('/api/tables/cases/records/k1/comments')).status(),
            (
              await request.post('/api/tables/cases/records/k1/comments', {
                data: { content: `Note from ${caller}` },
              })
            ).status(),
          ])
          expect(answers).toEqual({
            assigned: [200, 201],
            groupMember: [200, 201],
            nonMember: [404, 404],
            otherGroup: [404, 404],
            removed: [404, 404],
          })
        })
      }

      // ── Story: API-RECORDS-RECORD-HISTORY-COMMENT-PERMISSION-ENFORCEMENT-REGRESSION-7 ──
      {
        const members =
          await test.step('API-RECORDS-RECORD-HISTORY-COMMENT-PERMISSION-ENFORCEMENT-REGRESSION-7: a thread admits exactly the rows the records list admits its reader', async () => {
            return openQuoteThreads({
              startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
              executeQuery,
              createAuthenticatedAdmin,
              createAuthenticatedMember,
              signIn,
            })
          })

        await test.step('API-TABLES-RECORDS-COMMENTS-PERMISSION-016: a reader the records list admits to no row of a table gets, on every comment route of a row of it, the same 404 as for a missing record, and no write lands', async () => {
          await expectNoRowReaderThreadsRefused({ request, executeQuery, signIn })
        })

        await test.step('API-TABLES-RECORDS-COMMENTS-PERMISSION-017: a reader the records list admits only to the rows a grant opens reads and writes the thread of a granted row, and gets the missing-record 404 on every comment route of any other row', async () => {
          await expectGrantedRowReaderThreadsOnly({ request, executeQuery, signIn })
        })

        await test.step('API-TABLES-RECORDS-COMMENTS-PERMISSION-018: the mention picker of a row offers only the people the records list admits to that row', async () => {
          await signIn(CAMILLE)
          await expectPickerOffersListedReadersOnly({ request })
        })

        await test.step('API-TABLES-RECORDS-COMMENTS-PERMISSION-019: a comment naming someone the records list does not admit to its row keeps only the people it admits as mentions, in its answer and in what a comment automation receives', async () => {
          await expectPostedMentionsKeepListedReadersOnly({ request, executeQuery }, members)
        })
      }

      // ── Story: a visitor edits and deletes no comment ──
      await test.step('API-TABLES-RECORDS-COMMENTS-PERMISSION-020: on an app without auth, a visitor who edits or deletes a comment on a record she may read is answered exactly as for a comment that does not exist, and the comment is unchanged', async () => {
        await startServerWithSchema(
          {
            name: 'village-notices',
            tables: [
              {
                id: 1,
                name: 'notices',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
                permissions: { read: 'all' },
              },
            ],
          },
          { freshDatabase: true }
        )
        await executeQuery(
          "INSERT INTO notices (id, title) VALUES (1, 'Market moves to the square on Saturday')"
        )
        await executeQuery(
          `INSERT INTO system.record_comments (id, record_id, table_id, user_id, guest_name, content)
          VALUES ('notice_comment_1', '1', '1', NULL, 'Marthe', 'Will the bakery stall still open at 8?')`
        )
        expect((await request.get('/api/tables/1/records/1')).status()).toBe(200)
        const edit = { data: { content: 'The market is cancelled.' } }
        const editExisting = await request.patch(
          '/api/tables/1/records/1/comments/notice_comment_1',
          edit
        )
        const editMissing = await request.patch(
          '/api/tables/1/records/1/comments/notice_comment_404',
          edit
        )
        expect(editExisting.status()).toBe(404)
        expect(await editExisting.json()).toEqual(await editMissing.json())
        const deleteExisting = await request.delete(
          '/api/tables/1/records/1/comments/notice_comment_1'
        )
        const deleteMissing = await request.delete(
          '/api/tables/1/records/1/comments/notice_comment_404'
        )
        expect(deleteExisting.status()).toBe(404)
        expect(await deleteExisting.json()).toEqual(await deleteMissing.json())
        const stored = await executeQuery(
          "SELECT content, deleted_at FROM system.record_comments WHERE id = 'notice_comment_1'"
        )
        expect(stored.rows).toEqual([
          { content: 'Will the bakery stall still open at 8?', deleted_at: null },
        ])
      })

      // ── Story: who reads the comments on a record ──
      await test.step("API-TABLES-RECORDS-COMMENTS-PERMISSION-021: a reader of a record outside the table's comment readers is answered every comment route as a record that does not exist, is never offered or reached as a mention, while the team reads and writes the thread", async () => {
        await startServerWithSchema(stockistDealsApp, { freshDatabase: true })
        const { user: rose } = await createAuthenticatedViewer(ROSE)
        const { user: camille } = await createAuthenticatedAdmin(CAMILLE)
        await executeQuery(`INSERT INTO deals (id, name) VALUES (1, 'Paper Barn autumn restock')`)
        await executeQuery(
          `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content) VALUES
            ('c_deal1_team', '1', '61', $1, 'Paper Barn pays late; keep them on prepayment.')`,
          [camille.id]
        )
        const teamThread = await request.get('/api/tables/61/records/1/comments')
        expect(teamThread.status()).toBe(200)
        expect(await teamThread.text()).toContain('keep them on prepayment')
        const picker = await request.get('/api/tables/61/records/1/comments/mentionable')
        expect(picker.status()).toBe(200)
        const offered = ((await picker.json()) as { users: { name: string }[] }).users.map(
          (user) => user.name
        )
        expect(offered).not.toContain(ROSE.name)
        const posted = await request.post('/api/tables/61/records/1/comments', {
          data: { content: `@[${rose.id}] the restock ships on Monday.` },
        })
        expect(posted.status()).toBe(201)
        expect(
          ((await posted.json()) as { comment: { mentions: unknown } }).comment.mentions
        ).toEqual([])
        await new Promise((resolve) => setTimeout(resolve, 1500))
        expect((await executeQuery('SELECT mentions_csv FROM mention_log')).rows).toEqual([])

        await signIn(ROSE)
        const deal = await request.get('/api/tables/61/records/1')
        expect(deal.status()).toBe(200)
        const routes = [
          await request.get('/api/tables/61/records/1/comments'),
          await request.get('/api/tables/61/records/1/comments/c_deal1_team'),
          await request.post('/api/tables/61/records/1/comments/read'),
          await request.get('/api/tables/61/records/1/comments/mentionable'),
        ]
        const missing = await request.get('/api/tables/61/records/999/comments')
        for (const route of routes) {
          expect(route.status()).toBe(404)
          expect(await route.text()).toBe(await missing.text())
        }
        expect(JSON.stringify(await deal.json())).not.toContain('prepayment')
        const notifications = await request.get('/api/notifications')
        expect(await notifications.text()).not.toContain('restock ships on Monday')
      })
    }
  )

  // ── A comment thread answers to the record's row-level read rule ─────────
  //
  // A thread is part of the record: its comments, its mention picker (which
  // names the people who can read the record) and its read-state. So every
  // comment route is gated like `GET /records/:id` — table read grant, then the
  // table's `rowLevelPermissions.read` rule against the record — and a record
  // the rule hides from the caller answers EXACTLY as a record that does not
  // exist: 404 with the same body, whether the caller reads, posts, edits,
  // deletes, marks read or opens the picker.
  //
  // One fixture for the whole block. `incidents` is readable and commentable by
  // every signed-in account, and its row rule shows a member only the incidents
  // filed for the team. Record 1 is a team incident (the positive control on
  // every route); record 2 is a leadership incident, hidden from members.
  // Record 999 does not exist: its answer is the reference body every refusal
  // must match byte for byte.
  const incidentThreadsApp = {
    name: 'incident-desk',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 7,
        name: 'incidents',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'audience', type: 'single-line-text' as const },
        ],
        permissions: {
          read: 'authenticated' as const,
          create: ['admin'],
          update: ['admin'],
          comment: 'authenticated' as const,
        },
        rowLevelPermissions: {
          read: { when: { field: 'audience', operator: 'eq' as const, value: 'team' } },
        },
        comments: { threading: true, readTracking: true },
      },
    ],
  } as const

  /**
   * Boots the incident desk and seeds its two threads, then leaves Dave — a
   * member the row rule scopes to team incidents — signed in.
   *
   * Comments are seeded as rows because two of them must be Dave's OWN comments
   * on the leadership incident, which a row-gated create would (correctly)
   * refuse him: they stand for comments he wrote before the incident was
   * reclassified.
   */
  async function openIncidentDesk(
    fixtures: Pick<
      ServerFixtures,
      | 'startServerWithSchema'
      | 'executeQuery'
      | 'createAuthenticatedAdmin'
      | 'createAuthenticatedMember'
    >
  ): Promise<{ readonly adminId: string; readonly daveId: string }> {
    await fixtures.startServerWithSchema(incidentThreadsApp)
    const { user: admin } = await fixtures.createAuthenticatedAdmin({
      email: 'incident-lead@incidentdesk.example',
      name: 'Nadia Incident Lead',
    })
    await fixtures.createAuthenticatedMember({
      email: 'carol.oncall@incidentdesk.example',
      name: 'Carol Oncall',
    })
    const { user: dave } = await fixtures.createAuthenticatedMember({
      email: 'dave.support@incidentdesk.example',
      name: 'Dave Support',
    })
    await fixtures.executeQuery(`
      INSERT INTO incidents (id, title, audience) VALUES
        (1, 'Checkout latency spike', 'team'),
        (2, 'Payroll export copied to a shared drive', 'leadership')
    `)
    await fixtures.executeQuery(
      `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content) VALUES
        ('c_team_lead', '1', '7', $1, 'Rolled back the cache config.'),
        ('c_leadership_lead', '2', '7', $1, 'Legal is notifying the 42 affected employees.'),
        ('c_team_dave', '1', '7', $2, 'Customers confirm checkout is fast again.'),
        ('c_leadership_dave', '2', '7', $2, 'I found the export link in the support wiki.')`,
      [admin.id, dave.id]
    )
    return { adminId: admin.id, daveId: dave.id }
  }

  test(
    'API-TABLES-RECORDS-COMMENTS-PERMISSION-005: a record the row-level read rule hides answers its comment list with the same 404 as a missing record',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: Dave, whom the row rule shows team incidents only
      await openIncidentDesk({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      const missing = await request.get('/api/tables/7/records/999/comments')
      expect(missing.status()).toBe(404)
      expect((await request.get('/api/tables/7/records/2')).status()).toBe(404)

      // WHEN: Dave lists the comments of the leadership incident
      const hidden = await request.get('/api/tables/7/records/2/comments')

      // THEN: 404 with exactly the body of a record that does not exist
      expect(hidden.status()).toBe(404)
      const wire = await hidden.text()
      expect(JSON.parse(wire)).toEqual(await missing.json())
      expect(wire).not.toContain('42 affected employees')

      // AND (positive control): the team incident's thread lists for him
      const visible = await request.get('/api/tables/7/records/1/comments')
      expect(visible.status()).toBe(200)
      expect(JSON.stringify(await visible.json())).toContain('Rolled back the cache config.')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-PERMISSION-006: a comment on a record the row-level read rule hides answers 404 by id, as on a missing record',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: Dave, whom the row rule shows team incidents only
      await openIncidentDesk({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      const missing = await (await request.get('/api/tables/7/records/999/comments')).json()

      // WHEN: Dave fetches the incident lead's comment on the leadership incident by its id
      const hidden = await request.get('/api/tables/7/records/2/comments/c_leadership_lead')

      // THEN: 404 with exactly the body of a record that does not exist
      expect(hidden.status()).toBe(404)
      const wire = await hidden.text()
      expect(JSON.parse(wire)).toEqual(missing)
      expect(wire).not.toContain('42 affected employees')

      // AND (positive control): a comment on the team incident reads by id
      const visible = await request.get('/api/tables/7/records/1/comments/c_team_lead')
      expect(visible.status()).toBe(200)
      expect((await visible.json()).comment.content).toBe('Rolled back the cache config.')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-PERMISSION-007: posting on a record the row-level read rule hides answers 404, as on a missing record, and stores nothing',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: Dave, whom the row rule shows team incidents only
      await openIncidentDesk({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      const missing = await request.post('/api/tables/7/records/999/comments', {
        data: { content: 'Is anyone on this one?' },
      })
      expect(missing.status()).toBe(404)

      // WHEN: Dave posts a comment on the leadership incident
      const hidden = await request.post('/api/tables/7/records/2/comments', {
        data: { content: 'Can I help with the payroll export?' },
      })

      // THEN: 404 with exactly the body of a record that does not exist
      expect(hidden.status()).toBe(404)
      expect(await hidden.json()).toEqual(await missing.json())

      // AND: nothing was added to the leadership thread
      const stored = await executeQuery(
        `SELECT id FROM system.record_comments WHERE record_id = '2' ORDER BY id`
      )
      expect(stored.rows.map((row) => row['id'])).toEqual([
        'c_leadership_dave',
        'c_leadership_lead',
      ])

      // AND (positive control): Dave's comment on the team incident is accepted
      const visible = await request.post('/api/tables/7/records/1/comments', {
        data: { content: 'Monitoring p95 for another hour.' },
      })
      expect(visible.status()).toBe(201)
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-PERMISSION-008: an author editing their comment on a record the row-level read rule now hides answers 404 and changes nothing',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: Dave's own comment on an incident since reclassified for leadership only
      await openIncidentDesk({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      const missing = await (await request.get('/api/tables/7/records/999/comments')).json()

      // WHEN: Dave edits that comment
      const hidden = await request.patch('/api/tables/7/records/2/comments/c_leadership_dave', {
        data: { content: 'Never mind, the link is gone now.' },
      })

      // THEN: 404 with exactly the body of a record that does not exist
      expect(hidden.status()).toBe(404)
      expect(await hidden.json()).toEqual(missing)

      // AND: the comment still holds what he first wrote
      const stored = await executeQuery(
        `SELECT content FROM system.record_comments WHERE id = 'c_leadership_dave'`
      )
      expect(stored.rows[0]?.['content']).toBe('I found the export link in the support wiki.')

      // AND (positive control): his own comment on the team incident edits normally
      const visible = await request.patch('/api/tables/7/records/1/comments/c_team_dave', {
        data: { content: 'Customers confirm checkout is fast again (p95 under 300 ms).' },
      })
      expect(visible.status()).toBe(200)
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-PERMISSION-009: an author deleting their comment on a record the row-level read rule now hides answers 404 and deletes nothing',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: Dave's own comment on an incident since reclassified for leadership only
      await openIncidentDesk({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      const missing = await (await request.get('/api/tables/7/records/999/comments')).json()

      // WHEN: Dave deletes that comment
      const hidden = await request.delete('/api/tables/7/records/2/comments/c_leadership_dave')

      // THEN: 404 with exactly the body of a record that does not exist
      expect(hidden.status()).toBe(404)
      expect(await hidden.json()).toEqual(missing)

      // AND: the comment is still in place, not soft-deleted
      const stored = await executeQuery(
        `SELECT deleted_at FROM system.record_comments WHERE id = 'c_leadership_dave'`
      )
      expect(stored.rowCount).toBe(1)
      expect(stored.rows[0]?.['deleted_at']).toBeNull()

      // AND (positive control): his own comment on the team incident deletes normally
      const visible = await request.delete('/api/tables/7/records/1/comments/c_team_dave')
      expect(visible.status()).toBe(204)
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-PERMISSION-010: marking read the thread of a record the row-level read rule hides answers 404, as on a missing record',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: Dave, whom the row rule shows team incidents only, on a table that tracks read state
      const { daveId } = await openIncidentDesk({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      const missing = await request.post('/api/tables/7/records/999/comments/read')
      expect(missing.status()).toBe(404)

      // WHEN: Dave marks the leadership incident's thread read
      const hidden = await request.post('/api/tables/7/records/2/comments/read')

      // THEN: 404 with exactly the body of a record that does not exist
      expect(hidden.status()).toBe(404)
      expect(await hidden.json()).toEqual(await missing.json())

      // AND (positive control): the team incident's thread marks read for him
      const visible = await request.post('/api/tables/7/records/1/comments/read')
      expect(visible.status()).toBe(200)

      // AND: his read marks hold the team incident, and never the leadership one
      const marks = await executeQuery(
        `SELECT record_id FROM system.comment_read_state WHERE user_id = $1`,
        [daveId]
      )
      expect(marks.rows.map((row) => String(row['record_id']))).toEqual(['1'])
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-PERMISSION-011: the mention picker of a record the row-level read rule hides answers 404 and names nobody',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: Dave, whom the row rule shows team incidents only
      await openIncidentDesk({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      const missing = await request.get('/api/tables/7/records/999/comments/mentionable')
      expect(missing.status()).toBe(404)

      // WHEN: Dave opens the mention picker on the leadership incident
      const hidden = await request.get('/api/tables/7/records/2/comments/mentionable')

      // THEN: 404 with exactly the body of a record that does not exist
      expect(hidden.status()).toBe(404)
      const wire = await hidden.text()
      expect(JSON.parse(wire)).toEqual(await missing.json())

      // AND: the answer names none of the people who can read that incident
      expect(wire).not.toContain('Nadia Incident Lead')

      // AND (positive control): the team incident's picker offers his teammate
      const visible = await request.get('/api/tables/7/records/1/comments/mentionable')
      expect(visible.status()).toBe(200)
      const offered = ((await visible.json()) as { users: { name: string }[] }).users
      expect(offered.map((user) => user.name)).toContain('Carol Oncall')
    }
  )

  /**
   * The routes that address one comment carry a record id in their path, but
   * the comment belongs to the record it was written on. The gate must judge
   * THAT record: a caller must not reach a comment on a hidden record by
   * naming a record they can read in the URL.
   */
  test(
    'API-TABLES-RECORDS-COMMENTS-PERMISSION-012: a comment on a hidden record stays hidden when its URL names a record the caller can read',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: Dave, whom the row rule shows the team incident (1) but not the leadership one (2)
      await openIncidentDesk({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      const missing = await (await request.get('/api/tables/7/records/999/comments')).json()

      // WHEN: Dave reads the leadership comment through the team incident's URL
      const read = await request.get('/api/tables/7/records/1/comments/c_leadership_lead')

      // THEN: 404 with exactly the body of a record that does not exist
      expect(read.status()).toBe(404)
      const wire = await read.text()
      expect(JSON.parse(wire)).toEqual(missing)
      expect(wire).not.toContain('42 affected employees')

      // WHEN: Dave edits, then deletes, his own leadership comment through the same URL
      const edit = await request.patch('/api/tables/7/records/1/comments/c_leadership_dave', {
        data: { content: 'Never mind, the link is gone now.' },
      })
      const removal = await request.delete('/api/tables/7/records/1/comments/c_leadership_dave')

      // THEN: both answer 404, and the comment is untouched
      expect(edit.status()).toBe(404)
      expect(removal.status()).toBe(404)
      const stored = await executeQuery(
        `SELECT content, deleted_at FROM system.record_comments WHERE id = 'c_leadership_dave'`
      )
      expect(stored.rows[0]?.['content']).toBe('I found the export link in the support wiki.')
      expect(stored.rows[0]?.['deleted_at']).toBeNull()

      // AND (positive control): the team incident's own comment reads through that URL
      expect((await request.get('/api/tables/7/records/1/comments/c_team_lead')).status()).toBe(200)
    }
  )

  // ── A group grant reaches the thread of a row-rule table ─────────────────
  //
  // The comment routes share the records read gate, so on a table with a
  // row-level read rule they inherit its effective roles, which must count a
  // `group:<name>` membership alongside the Better Auth role and `user_access`
  // roles. Otherwise a dispatcher whose read and comment grants come only
  // through the `ops` group is told the thread of a note the rule SHOWS her
  // does not exist. `depots`
  // carries the same group grant and no row rule: the control that the
  // membership is live on her session.
  const dispatchThreadsApp = {
    name: 'dispatch-desk',
    auth: {
      strategies: [{ type: 'emailAndPassword' as const }],
      groups: [{ name: 'ops' }],
    },
    tables: [
      {
        id: 41,
        name: 'dispatch_notes',
        fields: [
          { id: 1, name: 'summary', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'region', type: 'single-line-text' as const },
        ],
        permissions: { read: ['admin', 'group:ops'], comment: ['admin', 'group:ops'] },
        rowLevelPermissions: {
          read: { when: { field: 'region', operator: 'eq' as const, value: 'north' } },
        },
        comments: { threading: true },
      },
      {
        id: 42,
        name: 'depots',
        fields: [{ id: 1, name: 'code', type: 'single-line-text' as const, required: true }],
        permissions: { read: ['admin', 'group:ops'] },
      },
    ],
  } as const

  test(
    'API-TABLES-RECORDS-COMMENTS-PERMISSION-013: the comment thread of a row-rule table honours a group: read grant',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: Olivia in the ops group, and a northern dispatch note — which the
      // row rule shows her — carrying one comment from the dispatch lead
      await startServerWithSchema(dispatchThreadsApp)
      const { user: lead } = await createAuthenticatedAdmin({
        email: 'lead@dispatch.example',
        password: 'Admin123!',
      })
      const { user: olivia } = await createAuthenticatedUser({
        email: 'olivia@dispatch.example',
        password: 'Pass123!',
        name: 'Olivia Dispatcher',
      })
      await signIn({ email: 'lead@dispatch.example', password: 'Admin123!' })
      const teams = await (await request.get('/api/auth/organization/list-teams')).json()
      const teamId = teams.teams.find((t: { name: string }) => t.name === 'ops')?.id
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId, userId: olivia.id },
      })
      await executeQuery(
        `INSERT INTO dispatch_notes (id, summary, region) VALUES (100, 'Truck 12 leaves Lille at 06:00', 'north')`
      )
      await executeQuery(`INSERT INTO depots (id, code) VALUES (100, 'LIL-01')`)
      await executeQuery(
        `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
         VALUES ('c_dispatch', '100', '41', $1, 'Driver confirmed the 06:00 slot.')`,
        [lead.id]
      )
      await signIn({ email: 'olivia@dispatch.example', password: 'Pass123!' })

      // AND (control): the same group grant admits her on the table with no row rule
      expect((await request.get('/api/tables/42/records/100')).status()).toBe(200)

      // WHEN: she lists the northern note's comments
      const thread = await request.get('/api/tables/41/records/100/comments')

      // THEN: the thread answers, with the lead's comment in it
      expect(thread.status()).toBe(200)
      expect(JSON.stringify(await thread.json())).toContain('Driver confirmed the 06:00 slot.')
    }
  )
})

/**
 * A record's mention audience counts the readers the records API counts
 * (`API-TABLES-RECORDS-COMMENTS-PERMISSION-014`, DEC-240).
 *
 * The mention picker, the create path and every thread read ask one question: "who can read this
 * record?" The audience is judged with the same roles the records API uses, `user_access` roles and
 * the row rule included: a client admin granted only through that overlay is offered on her
 * client's ticket, and an overlay holder of ANOTHER client stays out.
 */
test.describe('US-RECORDS-API-RECORD-HISTORY-COMMENT-PERMISSION-ENFORCEMENT: the mention audience counts user_access readers', () => {
  test(
    'API-TABLES-RECORDS-COMMENTS-PERMISSION-014: the mention picker offers a person who reads the record through a user_access role, and never one the row rule hides it from',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
    }) => {
      // GIVEN: Alice administers Acme and Bob administers Globex, each only
      // through a user_access grant, on a desk of client tickets
      await startServerWithSchema(clientTicketsApp)
      const { user: bob } = await createAuthenticatedUser({
        email: 'bob@globex.example',
        password: 'SecurePass123!',
        name: 'Bob Globex',
      })
      const { user: alice } = await createAuthenticatedUser({
        email: 'alice@acme.example',
        password: 'SecurePass123!',
        name: 'Alice Acme',
      })
      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
        "INSERT INTO tickets (id, title, client_id) VALUES ('t1', 'Acme invoice export fails', 'c1')",
        userAccessInsert('postgres', {
          userId: alice.id,
          tableSlug: 'clients',
          recordIds: ['c1'],
          role: 'customer-admin',
        }),
        userAccessInsert('postgres', {
          userId: bob.id,
          tableSlug: 'clients',
          recordIds: ['c2'],
          role: 'customer-admin',
        }),
      ])

      // AND (control): the records API admits Alice to Acme's ticket through her grant
      expect((await request.get('/api/tables/tickets/records/t1')).status()).toBe(200)

      // AND: the support lead and a second admin, who read every ticket
      await createAuthenticatedAdmin({ email: 'omar@support.example', name: 'Omar Support' })
      await createAuthenticatedAdmin({ email: 'nadia@support.example', name: 'Nadia Support Lead' })

      // WHEN: the support lead opens the mention picker on Acme's ticket
      const picker = await request.get('/api/tables/tickets/records/t1/comments/mentionable')
      expect(picker.status()).toBe(200)
      const offered = ((await picker.json()) as { users: { name: string }[] }).users.map(
        (user) => user.name
      )

      // THEN (control): the picker names the other admin, who reads every ticket
      expect(offered).toContain('Omar Support')

      // AND: it offers Alice, who reads the ticket through her user_access role
      expect(offered).toContain('Alice Acme')

      // AND: never Bob, whose grant the row rule confines to Globex
      expect(offered).not.toContain('Bob Globex')
    }
  )
})

test.describe('US-RECORDS-API-RECORD-HISTORY-COMMENT-PERMISSION-ENFORCEMENT: a thread admits whom its record admits', () => {
  test(
    'API-TABLES-RECORDS-COMMENTS-PERMISSION-015: the comment thread of a record on a row-level table admits each caller exactly as the record does, and keeps only the comments of those it admits',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the support desk, its five callers, and one open case
      await startServerWithSchema(PARITY_DESK_APP as never)
      const cast = await enrolParityCast({
        request,
        executeQuery,
        signIn,
        createAuthenticatedAdmin,
        createCaller: createAuthenticatedMember,
      })
      await executeQuery(
        "INSERT INTO cases (id, title, status) VALUES ('k1', 'Acme lease dispute', 'open')"
      )

      // AND (control): Rémi reads the case before his grants go
      await signInAsParityCaller(signIn, cast, 'removed')
      expect((await request.get('/api/tables/cases/records/k1')).status()).toBe(200)
      await withdrawRemovedCaller({ request, executeQuery, signIn }, cast)

      // WHEN: each caller opens the case, lists its thread and comments on it
      const answers = await askEveryParityCaller(signIn, cast, async (caller) => ({
        record: (await request.get('/api/tables/cases/records/k1')).status(),
        thread: (await request.get('/api/tables/cases/records/k1/comments')).status(),
        comment: (
          await request.post('/api/tables/cases/records/k1/comments', {
            data: { content: `Note from ${caller}: the landlord replied.` },
          })
        ).status(),
      }))

      // THEN: the thread admits exactly whom the record admits — Ada through
      // her assignment role, Olu through his group, nobody else
      const admitted = { record: 200, thread: 200, comment: 201 }
      const refused = { record: 404, thread: 404, comment: 404 }
      expect(answers).toEqual({
        assigned: admitted,
        groupMember: admitted,
        nonMember: refused,
        otherGroup: refused,
        removed: refused,
      })

      // AND: the thread holds Ada's and Olu's comments, and nobody else's
      await signIn({ email: 'ines@desk.example', password: 'Desk-Admin-2026!' })
      const thread = JSON.stringify(
        await (await request.get('/api/tables/cases/records/k1/comments')).json()
      )
      expect(thread).toContain('Note from assigned')
      expect(thread).toContain('Note from groupMember')
      for (const outsider of ['nonMember', 'otherGroup', 'removed']) {
        expect(thread).not.toContain(`Note from ${outsider}`)
      }
    }
  )
})

/**
 * A thread admits exactly the rows the records list admits its reader
 * (`API-TABLES-RECORDS-COMMENTS-PERMISSION-016`, `-017`).
 *
 * On a table whose field rules leave a reader's own role no field to read,
 * the records API admits her only to the rows a grant opens to her under a
 * role that reads one — and, with no such grant, answers the whole table as
 * one that does not exist. A comment thread is part of its row, so each
 * comment route asks the same question: a row the list does not admit answers
 * exactly as a row that does not exist, and no write lands on it. This table
 * has no row-level read rule: the field rules and the grants alone decide.
 */
const quoteThreadsApp = {
  name: 'atelier-nord-quote-threads',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [{ name: 'accounting-read', level: 15 }],
    scopeTables: ['quotes'],
  },
  tables: [
    {
      id: 51,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'amount', type: 'decimal' as const },
      ],
      permissions: {
        read: ['admin', 'member'],
        comment: ['admin', 'member'],
        fields: [
          { field: 'reference', read: ['admin', 'accounting-read'] },
          { field: 'amount', read: ['admin', 'accounting-read'] },
        ],
      },
      comments: { threading: true, readTracking: true },
    },
    {
      id: 52,
      name: 'mention_log',
      fields: [
        { id: 1, name: 'mentions_csv', type: 'single-line-text' as const },
        { id: 2, name: 'emails_csv', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'log-quote-mentions',
      trigger: { type: 'comment' as const, table: 'quotes', filter: { mentionsOnly: true } },
      actions: [
        {
          name: 'log',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'mention_log',
            data: {
              mentions_csv: '{{join trigger.mentions ","}}',
              emails_csv: '{{join trigger.mentionedEmails ","}}',
            },
          },
        },
      ],
    },
  ],
} as const

/** Camille Durand, the workshop's admin. */
const CAMILLE = {
  email: 'camille@atelier-nord.example',
  password: 'CamilleNord1234!',
  name: 'Camille Durand',
}

/** Hugo Martin, a member holding no grant on the quotes. */
const HUGO = { email: 'hugo@atelier-nord.example', password: 'HugoNord1234!', name: 'Hugo Martin' }

/** Lucas Roux, a member granted quote DV-2026-0142 alone, for invoicing. */
const LUCAS = {
  email: 'lucas@atelier-nord.example',
  password: 'LucasNord1234!',
  name: 'Lucas Roux',
}

/**
 * Boots the workshop with two quotes — DV-2026-0142 (id 100) and DV-2026-0072
 * (id 101) — each carrying a comment from Camille, the admin, and one from
 * each member written before the field rules closed the quotes to members.
 * Lucas holds a grant on quote 100 under the invoicing role; Hugo holds none.
 * Leaves the admin signed in, and answers the two members' ids.
 *
 * A comment that mentions someone on a quote is logged — the ids and the
 * addresses a comment automation receives — into `mention_log`.
 */
async function openQuoteThreads(
  fixtures: Pick<
    ServerFixtures,
    | 'startServerWithSchema'
    | 'executeQuery'
    | 'createAuthenticatedAdmin'
    | 'createAuthenticatedMember'
    | 'signIn'
  >
): Promise<{ readonly hugoId: string; readonly lucasId: string }> {
  await fixtures.startServerWithSchema(quoteThreadsApp)
  const { user: hugo } = await fixtures.createAuthenticatedMember(HUGO)
  const { user: lucas } = await fixtures.createAuthenticatedMember(LUCAS)
  const { user: camille } = await fixtures.createAuthenticatedAdmin(CAMILLE)
  await fixtures.executeQuery([
    `INSERT INTO quotes (id, reference, amount) VALUES
       (100, 'DV-2026-0142', 18450), (101, 'DV-2026-0072', 9800)`,
    userAccessInsert('postgres', {
      userId: lucas.id,
      tableSlug: 'quotes',
      recordIds: ['100'],
      role: 'accounting-read',
    }),
  ])
  await fixtures.executeQuery(
    `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content) VALUES
      ('c_q100_camille', '100', '51', $1, 'Client accepted the 18 450 EUR total.'),
      ('c_q101_camille', '101', '51', $1, 'Supplier quote from Scierie du Hainaut attached.'),
      ('c_q100_hugo', '100', '51', $2, 'Oak beams confirmed for the 18 450 EUR quote.'),
      ('c_q101_lucas', '101', '51', $3, 'Deposit invoice for 9 800 EUR sent.')`,
    [camille.id, hugo.id, lucas.id]
  )
  await fixtures.signIn(CAMILLE)
  return { hugoId: hugo.id, lucasId: lucas.id }
}

test.describe('US-RECORDS-API-RECORD-HISTORY-COMMENT-PERMISSION-ENFORCEMENT: a thread admits the rows the records list admits', () => {
  test(
    'API-TABLES-RECORDS-COMMENTS-PERMISSION-016: a reader the records list admits to no row of a table gets, on every comment route of a row of it, the same 404 as for a missing record, and no write lands',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the workshop's two quote threads, and Hugo, a member whose role
      // reads no field of the quotes and who holds no grant on them
      await openQuoteThreads({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      // WHEN: Hugo calls every comment route of each quote
      // THEN: each answers the missing-record 404, and no write lands
      await expectNoRowReaderThreadsRefused({ request, executeQuery, signIn })
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-PERMISSION-017: a reader the records list admits only to the rows a grant opens reads and writes the thread of a granted row, and gets the missing-record 404 on every comment route of any other row',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the workshop's two quote threads, and Lucas, a member whose role
      // reads no field of the quotes, granted quote 100 alone for invoicing
      await openQuoteThreads({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      // WHEN: Lucas calls every comment route of each quote
      // THEN: the thread of quote 100 answers him, and every route of quote 101 answers the missing-record 404
      await expectGrantedRowReaderThreadsOnly({ request, executeQuery, signIn })
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-PERMISSION-018: the mention picker of a row offers only the people the records list admits to that row',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the workshop's two quote threads, Camille the admin signed in,
      // Lucas granted quote 100 alone and Hugo granted no quote
      await openQuoteThreads({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      // WHEN: Camille opens the mention picker of quote 100, then of quote 101
      // THEN: quote 100 offers Lucas and not Hugo, and quote 101 offers neither
      await expectPickerOffersListedReadersOnly({ request })
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-PERMISSION-019: a comment naming someone the records list does not admit to its row keeps only the people it admits as mentions, in its answer and in what a comment automation receives',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the workshop's two quote threads, Camille the admin signed in,
      // and a comment automation that logs the mentions it receives
      const members = await openQuoteThreads({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      // WHEN: Camille posts on quote 100 a comment naming both Hugo and Lucas
      // THEN: the comment, its thread and the automation keep Lucas alone as a mention
      await expectPostedMentionsKeepListedReadersOnly({ request, executeQuery }, members)
    }
  )
})

/** The picker of quote 100 offers Lucas alone of the two members; quote 101's offers neither. */
async function expectPickerOffersListedReadersOnly(fixtures: {
  readonly request: APIRequestContext
}): Promise<void> {
  const { request } = fixtures
  const offeredOn = async (recordId: string): Promise<readonly string[]> => {
    const picker = await request.get(`/api/tables/51/records/${recordId}/comments/mentionable`)
    expect(picker.status()).toBe(200)
    return ((await picker.json()) as { users: { name: string }[] }).users.map((user) => user.name)
  }

  // WHEN: Camille opens the mention picker of quote 100
  const onGranted = await offeredOn('100')

  // THEN: it offers Lucas, whom his grant admits to quote 100
  expect(onGranted).toContain(LUCAS.name)

  // AND: never Hugo, whom the records list admits to no quote
  expect(onGranted).not.toContain(HUGO.name)

  // WHEN: she opens the mention picker of quote 101, which no grant names
  const onOther = await offeredOn('101')

  // THEN: it offers neither member
  expect(onOther).not.toContain(LUCAS.name)
  expect(onOther).not.toContain(HUGO.name)
}

/** A comment naming Hugo and Lucas on quote 100 keeps Lucas alone as a mention. */
async function expectPostedMentionsKeepListedReadersOnly(
  fixtures: { readonly request: APIRequestContext } & Pick<ServerFixtures, 'executeQuery'>,
  members: { readonly hugoId: string; readonly lucasId: string }
): Promise<void> {
  const { request, executeQuery } = fixtures
  const { hugoId, lucasId } = members

  // WHEN: Camille posts on quote 100 a comment naming Hugo and Lucas
  const posted = await request.post('/api/tables/51/records/100/comments', {
    data: { content: `@[${hugoId}] @[${lucasId}] the client signed DV-2026-0142, please invoice.` },
  })

  // THEN: the comment is stored, and its answer names Lucas alone
  expect(posted.status()).toBe(201)
  const created = (await posted.json()) as { comment: { id: string; mentions: unknown } }
  expect(created.comment.mentions).toEqual([{ id: lucasId, name: LUCAS.name }])

  // AND: the thread reads it with Lucas alone as a mention
  const thread = await request.get('/api/tables/51/records/100/comments')
  expect(thread.status()).toBe(200)
  const listed = ((await thread.json()) as { comments: { id: string; mentions: unknown }[] })
    .comments
  expect(listed.find((comment) => comment.id === created.comment.id)?.mentions).toEqual([
    { id: lucasId, name: LUCAS.name },
  ])

  // AND: the comment automation receives Lucas alone, by id and by address
  await expect
    .poll(
      async () =>
        (await executeQuery('SELECT mentions_csv, emails_csv FROM mention_log')).rows as unknown[],
      { timeout: 15_000 }
    )
    .toEqual([{ mentions_csv: lucasId, emails_csv: LUCAS.email }])
}

/** Hugo, admitted to no quote, meets the missing-record 404 on every comment route. */
async function expectNoRowReaderThreadsRefused(
  fixtures: { readonly request: APIRequestContext } & Pick<
    ServerFixtures,
    'executeQuery' | 'signIn'
  >
): Promise<void> {
  const { request, executeQuery, signIn } = fixtures
  // AND (control): the admin reads quote 100's thread
  const adminThread = await request.get('/api/tables/51/records/100/comments')
  expect(adminThread.status()).toBe(200)
  expect(JSON.stringify(await adminThread.json())).toContain('18 450 EUR total')

  // AND (control): the records API answers Hugo the quotes as a table that does not exist
  await signIn(HUGO)
  expect((await request.get('/api/tables/51/records')).status()).toBe(404)
  expect((await request.get('/api/tables/51/records/100')).status()).toBe(404)
  const missing = await request.get('/api/tables/51/records/999999/comments')
  expect(missing.status()).toBe(404)
  const missingBody = await missing.json()

  // WHEN: Hugo lists quote 100's thread, reads a comment of it, opens its
  // mention picker and marks it read
  const answers = {
    list: await request.get('/api/tables/51/records/100/comments'),
    one: await request.get('/api/tables/51/records/100/comments/c_q100_camille'),
    mentionable: await request.get('/api/tables/51/records/100/comments/mentionable'),
    markRead: await request.post('/api/tables/51/records/100/comments/read'),
  }

  // THEN: each answers 404 with exactly the body of a record that does not exist
  for (const [route, answer] of Object.entries(answers)) {
    expect(answer.status(), route).toBe(404)
    const wire = await answer.text()
    expect(JSON.parse(wire), route).toEqual(missingBody)
    expect(wire, route).not.toContain('18 450')
    expect(wire, route).not.toContain('Camille Durand')
  }

  // WHEN: he posts on quote 100, then edits and deletes his own earlier comment on it
  const posted = await request.post('/api/tables/51/records/100/comments', {
    data: { content: 'Can we switch to chestnut?' },
  })
  const edited = await request.patch('/api/tables/51/records/100/comments/c_q100_hugo', {
    data: { content: 'Never mind the beams.' },
  })
  const removed = await request.delete('/api/tables/51/records/100/comments/c_q100_hugo')

  // THEN: each answers the missing-record 404
  for (const [route, answer] of Object.entries({ posted, edited, removed })) {
    expect(answer.status(), route).toBe(404)
    expect(await answer.json(), route).toEqual(missingBody)
  }

  // AND: the thread is exactly as it was
  const stored = await executeQuery(
    `SELECT id, content, deleted_at FROM system.record_comments WHERE record_id = '100' ORDER BY id`
  )
  expect(stored.rows).toEqual([
    {
      id: 'c_q100_camille',
      content: 'Client accepted the 18 450 EUR total.',
      deleted_at: null,
    },
    {
      id: 'c_q100_hugo',
      content: 'Oak beams confirmed for the 18 450 EUR quote.',
      deleted_at: null,
    },
  ])
}

/** Lucas, admitted to quote 100 alone, reaches its thread and no other. */
async function expectGrantedRowReaderThreadsOnly(
  fixtures: { readonly request: APIRequestContext } & Pick<
    ServerFixtures,
    'executeQuery' | 'signIn'
  >
): Promise<void> {
  const { request, executeQuery, signIn } = fixtures
  await signIn(LUCAS)

  // AND (control): the records API lists him quote 100 alone, and refuses quote 101
  const listed = await request.get('/api/tables/51/records')
  expect(listed.status()).toBe(200)
  const rows = ((await listed.json()) as { records: { id: unknown }[] }).records
  expect(rows.map((row) => String(row.id))).toEqual(['100'])
  expect((await request.get('/api/tables/51/records/101')).status()).toBe(404)
  const missingBody = await (await request.get('/api/tables/51/records/999999/comments')).json()

  // WHEN: he lists the thread of quote 100, the row his grant opens
  const granted = await request.get('/api/tables/51/records/100/comments')

  // THEN: it answers with Camille's comment
  expect(granted.status()).toBe(200)
  expect(JSON.stringify(await granted.json())).toContain('Client accepted the 18 450 EUR total.')

  // AND: he may post on it
  const post = await request.post('/api/tables/51/records/100/comments', {
    data: { content: 'Invoice DV-2026-0142 issued today.' },
  })
  expect(post.status()).toBe(201)

  // WHEN: he reads, lists, marks read and opens the mention picker of quote 101,
  // which no grant of his names
  const answers = {
    list: await request.get('/api/tables/51/records/101/comments'),
    one: await request.get('/api/tables/51/records/101/comments/c_q101_camille'),
    oneThroughGrantedUrl: await request.get('/api/tables/51/records/100/comments/c_q101_camille'),
    mentionable: await request.get('/api/tables/51/records/101/comments/mentionable'),
    markRead: await request.post('/api/tables/51/records/101/comments/read'),
  }

  // THEN: each answers 404 with exactly the body of a record that does not exist
  for (const [route, answer] of Object.entries(answers)) {
    expect(answer.status(), route).toBe(404)
    const wire = await answer.text()
    expect(JSON.parse(wire), route).toEqual(missingBody)
    expect(wire, route).not.toContain('Scierie du Hainaut')
  }

  // WHEN: he posts on quote 101, then edits and deletes his own earlier comment on it
  const posted = await request.post('/api/tables/51/records/101/comments', {
    data: { content: 'Is the deposit in?' },
  })
  const edited = await request.patch('/api/tables/51/records/101/comments/c_q101_lucas', {
    data: { content: 'Deposit invoice withdrawn.' },
  })
  const removed = await request.delete('/api/tables/51/records/101/comments/c_q101_lucas')

  // THEN: each answers the missing-record 404, and quote 101's thread is unchanged
  for (const [route, answer] of Object.entries({ posted, edited, removed })) {
    expect(answer.status(), route).toBe(404)
    expect(await answer.json(), route).toEqual(missingBody)
  }
  const stored = await executeQuery(
    `SELECT id, content, deleted_at FROM system.record_comments WHERE record_id = '101' ORDER BY id`
  )
  expect(stored.rows).toEqual([
    {
      id: 'c_q101_camille',
      content: 'Supplier quote from Scierie du Hainaut attached.',
      deleted_at: null,
    },
    { id: 'c_q101_lucas', content: 'Deposit invoice for 9 800 EUR sent.', deleted_at: null },
  ])
}

test.describe('US-RECORDS-API-RECORD-HISTORY-COMMENT-PERMISSION-ENFORCEMENT: a visitor edits and deletes no comment', () => {
  test(
    'API-TABLES-RECORDS-COMMENTS-PERMISSION-020: on an app without auth, a visitor who edits or deletes a comment on a record she may read is answered exactly as for a comment that does not exist, and the comment is unchanged',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a public notice board without auth, whose notices anyone may
      // read, and a guest comment left under one of them
      await startServerWithSchema({
        name: 'village-notices',
        tables: [
          {
            id: 1,
            name: 'notices',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
            permissions: { read: 'all' },
          },
        ],
      })
      await executeQuery(
        "INSERT INTO notices (id, title) VALUES (1, 'Market moves to the square on Saturday')"
      )
      await executeQuery(
        `INSERT INTO system.record_comments (id, record_id, table_id, user_id, guest_name, content)
        VALUES ('notice_comment_1', '1', '1', NULL, 'Marthe', 'Will the bakery stall still open at 8?')`
      )

      // AND (control): the notice is readable by the visitor
      expect((await request.get('/api/tables/1/records/1')).status()).toBe(200)

      // WHEN: the visitor edits the comment, and edits a comment id that does not exist
      const editExisting = await request.patch(
        '/api/tables/1/records/1/comments/notice_comment_1',
        {
          data: { content: 'The market is cancelled.' },
        }
      )
      const editMissing = await request.patch(
        '/api/tables/1/records/1/comments/notice_comment_404',
        {
          data: { content: 'The market is cancelled.' },
        }
      )

      // THEN: both answer the same, status and body
      expect(editExisting.status()).toBe(editMissing.status())
      expect(editExisting.status()).toBe(404)
      expect(await editExisting.json()).toEqual(await editMissing.json())

      // WHEN: the visitor deletes the comment, and a comment id that does not exist
      const deleteExisting = await request.delete(
        '/api/tables/1/records/1/comments/notice_comment_1'
      )
      const deleteMissing = await request.delete(
        '/api/tables/1/records/1/comments/notice_comment_404'
      )

      // THEN: both answer the same, status and body
      expect(deleteExisting.status()).toBe(404)
      expect(deleteExisting.status()).toBe(deleteMissing.status())
      expect(await deleteExisting.json()).toEqual(await deleteMissing.json())

      // AND: the comment still reads as Marthe wrote it, and is not deleted
      const stored = await executeQuery(
        "SELECT content, deleted_at FROM system.record_comments WHERE id = 'notice_comment_1'"
      )
      expect(stored.rows).toEqual([
        { content: 'Will the bakery stall still open at 8?', deleted_at: null },
      ])
    }
  )

  test(
    "API-TABLES-RECORDS-COMMENTS-PERMISSION-021: a reader of a record outside the table's comment readers is answered every comment route as a record that does not exist, is never offered or reached as a mention, while the team reads and writes the thread",
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: deal 1, which Rose may read, carrying a note the team wrote about her company
      await startServerWithSchema(stockistDealsApp)
      const { user: rose } = await createAuthenticatedViewer(ROSE)
      const { user: camille } = await createAuthenticatedAdmin(CAMILLE)
      await executeQuery(`INSERT INTO deals (id, name) VALUES (1, 'Paper Barn autumn restock')`)
      await executeQuery(
        `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content) VALUES
          ('c_deal1_team', '1', '61', $1, 'Paper Barn pays late; keep them on prepayment.')`,
        [camille.id]
      )

      // AND (control): the team reads the thread
      const teamThread = await request.get('/api/tables/61/records/1/comments')
      expect(teamThread.status()).toBe(200)
      expect(await teamThread.text()).toContain('keep them on prepayment')

      // WHEN: the team opens the mention picker of the deal
      const picker = await request.get('/api/tables/61/records/1/comments/mentionable')

      // THEN: Rose, who may not read the thread, is not offered
      expect(picker.status()).toBe(200)
      const offered = ((await picker.json()) as { users: { name: string }[] }).users.map(
        (user) => user.name
      )
      expect(offered).not.toContain(ROSE.name)

      // WHEN: Camille names Rose in a comment anyway
      const posted = await request.post('/api/tables/61/records/1/comments', {
        data: { content: `@[${rose.id}] the restock ships on Monday.` },
      })

      // THEN: the comment is kept with no mention of Rose, and nothing reaches her
      expect(posted.status()).toBe(201)
      expect(
        ((await posted.json()) as { comment: { mentions: unknown } }).comment.mentions
      ).toEqual([])
      await new Promise((resolve) => setTimeout(resolve, 1500))
      expect((await executeQuery('SELECT mentions_csv FROM mention_log')).rows).toEqual([])

      // WHEN: Rose, signed in, reads the deal and then its comments
      await signIn(ROSE)
      const deal = await request.get('/api/tables/61/records/1')
      expect(deal.status()).toBe(200)
      const routes = [
        await request.get('/api/tables/61/records/1/comments'),
        await request.get('/api/tables/61/records/1/comments/c_deal1_team'),
        await request.post('/api/tables/61/records/1/comments/read'),
        await request.get('/api/tables/61/records/1/comments/mentionable'),
      ]
      const missing = await request.get('/api/tables/61/records/999/comments')

      // THEN: every comment route answers her as a record that does not exist,
      // and the team's note is nowhere in what she is answered
      for (const route of routes) {
        expect(route.status()).toBe(404)
        expect(await route.text()).toBe(await missing.text())
      }
      expect(JSON.stringify(await deal.json())).not.toContain('prepayment')

      // AND: her notifications carry nothing from the thread
      const notifications = await request.get('/api/notifications')
      expect(await notifications.text()).not.toContain('restock ships on Monday')
    }
  )
})
