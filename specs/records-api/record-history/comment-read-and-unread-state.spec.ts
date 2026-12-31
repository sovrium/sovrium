/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for per-user comment read/unread state (opt-in `comments.readTracking`)
 *
 * User Story: US-RECORDS-API-RECORD-HISTORY-COMMENT-READ-AND-UNREAD-STATE
 *
 * When a table opts in with `comments.readTracking: true`, the comment read response carries a
 * per-user `unreadCount`, and a per-record `POST .../comments/read` endpoint marks the record's
 * comments read for the current user (DEC-045). The `readTracking` flag is declared in
 * src/domain/models/app/tables/comments.ts.
 */

const CREDS_A = { email: 'reader-a@example.com', password: 'ReaderAPass2026!', name: 'Reader A' }
const CREDS_B = { email: 'reader-b@example.com', password: 'ReaderBPass2026!', name: 'Reader B' }

const trackedTable = {
  id: 1,
  name: 'discussions',
  fields: [
    { id: 1, name: 'id', type: 'integer' as const, required: true },
    { id: 2, name: 'title', type: 'single-line-text' as const, required: true },
  ],
  primaryKey: { type: 'composite' as const, fields: ['id'] },
  comments: { threading: true, readTracking: true },
  permissions: {
    read: ['admin', 'member'] as const,
    create: ['admin', 'member'] as const,
    comment: ['admin', 'member'] as const,
  },
}

test.describe('US-RECORDS-API-RECORD-HISTORY-COMMENT-READ-AND-UNREAD-STATE: Comment read and unread state', () => {
  test(
    'API-TABLES-RECORDS-COMMENTS-READ-STATE-001: the read response carries a per-user unreadCount for comments the user has not read',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember, signIn }) => {
      // GIVEN: a read-tracking discussion with a comment authored by member A.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [trackedTable],
      })
      await createAuthenticatedMember(CREDS_A)
      await createAuthenticatedMember(CREDS_B)
      await executeQuery(`INSERT INTO discussions (id, title) VALUES (1, 'Sujet')`)
      await signIn({ email: CREDS_A.email, password: CREDS_A.password })
      await request.post('/api/tables/discussions/records/1/comments', {
        data: { content: 'Premier message.' },
      })

      // WHEN: member B (who has not read it) lists the comments.
      await signIn({ email: CREDS_B.email, password: CREDS_B.password })
      const list = await request.get('/api/tables/discussions/records/1/comments')

      // THEN: the response reports one unread comment for B.
      expect(list.status()).toBe(200)
      expect((await list.json()).unreadCount).toBe(1)
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-READ-STATE-002: a user’s own comments never count as unread to themselves',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a read-tracking discussion; member A authors a comment.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [trackedTable],
      })
      await createAuthenticatedMember(CREDS_A)
      await executeQuery(`INSERT INTO discussions (id, title) VALUES (1, 'Sujet')`)
      await request.post('/api/tables/discussions/records/1/comments', {
        data: { content: 'Mon propre message.' },
      })

      // WHEN: the author lists the comments.
      const list = await request.get('/api/tables/discussions/records/1/comments')

      // THEN: their own comment is not unread — unreadCount is 0.
      expect((await list.json()).unreadCount).toBe(0)
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-READ-STATE-003: POST .../comments/read marks a record’s comments read for the current user',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember, signIn }) => {
      // GIVEN: member A left a comment; member B has one unread.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [trackedTable],
      })
      await createAuthenticatedMember(CREDS_A)
      await createAuthenticatedMember(CREDS_B)
      await executeQuery(`INSERT INTO discussions (id, title) VALUES (1, 'Sujet')`)
      await signIn({ email: CREDS_A.email, password: CREDS_A.password })
      await request.post('/api/tables/discussions/records/1/comments', {
        data: { content: 'À lire.' },
      })
      await signIn({ email: CREDS_B.email, password: CREDS_B.password })

      // WHEN: B marks the record's comments read.
      const markRead = await request.post('/api/tables/discussions/records/1/comments/read')
      expect(markRead.status()).toBe(200)

      // THEN: B's unread count drops to zero.
      const list = await request.get('/api/tables/discussions/records/1/comments')
      expect((await list.json()).unreadCount).toBe(0)
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-READ-STATE-004: read-state is per-user — marking read for one user does not affect another',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember, signIn }) => {
      // GIVEN: member A left a comment; members B and C each have one unread.
      const CREDS_C = {
        email: 'reader-c@example.com',
        password: 'ReaderCPass2026!',
        name: 'Reader C',
      }
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [trackedTable],
      })
      await createAuthenticatedMember(CREDS_A)
      await createAuthenticatedMember(CREDS_B)
      await createAuthenticatedMember(CREDS_C)
      await executeQuery(`INSERT INTO discussions (id, title) VALUES (1, 'Sujet')`)
      await signIn({ email: CREDS_A.email, password: CREDS_A.password })
      await request.post('/api/tables/discussions/records/1/comments', {
        data: { content: 'À lire.' },
      })

      // WHEN: only B marks the comments read.
      await signIn({ email: CREDS_B.email, password: CREDS_B.password })
      await request.post('/api/tables/discussions/records/1/comments/read')

      // THEN: B is caught up (0) but C is still unread (1) — read-state is per-user.
      expect(
        (await (await request.get('/api/tables/discussions/records/1/comments')).json()).unreadCount
      ).toBe(0)
      await signIn({ email: CREDS_C.email, password: CREDS_C.password })
      expect(
        (await (await request.get('/api/tables/discussions/records/1/comments')).json()).unreadCount
      ).toBe(1)
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-READ-STATE-005: read/unread tracking is opt-in — a table without readTracking returns no unreadCount',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a discussion table with comments but WITHOUT readTracking.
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
      await createAuthenticatedMember(CREDS_A)
      await executeQuery(`INSERT INTO discussions (id, title) VALUES (1, 'Sujet')`)
      await request.post('/api/tables/discussions/records/1/comments', {
        data: { content: 'Sans suivi de lecture.' },
      })

      // WHEN: the comments are listed on a non-tracking table.
      const list = await request.get('/api/tables/discussions/records/1/comments')

      // THEN: no unreadCount is projected (the feature is inert without opt-in).
      expect(list.status()).toBe(200)
      expect((await list.json()).unreadCount).toBeUndefined()
    }
  )

  /**
   * LOCKS: the read gate in `handleMarkCommentsRead`, serving POST
   * /api/tables/:t/records/:r/comments/read.
   *
   * It builds the caller's effective-role set from the `userGroups` `getTableContext(c)` carries,
   * so a `group:<name>` grant matches. Locked SEPARATELY from API-TABLES-RECORDS-COMMENTS-LIST-012
   * because it is the only comment gate needing the `comments.readTracking` opt-in in its fixture —
   * a table without it 404s before the permission gate is ever consulted, so this site is
   * unreachable from that spec's fixture.
   *
   * THE EFFECT IS ASSERTED THROUGH RAW SQL, NOT THROUGH `unreadCount`.
   * `system.comment_read_state` is the direct effect of a successful mark-read,
   * so the assertion does not depend on the comment LIST endpoint's own
   * separately-locked gate. One spec should not fail because a different endpoint regressed.
   */
  test(
    'API-TABLES-RECORDS-COMMENTS-READ-STATE-006: the mark-read gate honours a group: grant',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: a read-tracking discussion whose read grant names `group:ops`
      // and never a bare `member`, so only the group overlay can satisfy it.
      await startServerWithSchema({
        name: 'comment-read-state-group-app',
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
            comments: { threading: true, readTracking: true },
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
      // The ADMIN authors the comment: admin overrides every gate, so seeding
      // does not depend on any of the behaviour under test.
      await request.post('/api/tables/discussions/records/1/comments', {
        data: { content: 'À lire.' },
      })

      await signIn({ email: 'ops@example.com', password: 'Pass123!' })

      // POSITIVE CONTROL: the same member reads the RECORD. The records read
      // gate resolves effective roles (`checkRoleOnlyReadGate` ->
      // `hasReadPermissionForRoles`), so a 200 proves `group:ops` is live on
      // this request. Deliberately not a comment endpoint: the control has to
      // stand on a gate this test is not about.
      const control = await request.get('/api/tables/discussions/records')
      expect(control.status()).toBe(200)

      // WHEN: the group member marks the record's comments read.
      const markRead = await request.post('/api/tables/discussions/records/1/comments/read')

      // THEN: the group grant applies — the gate resolves effective roles, so
      // 'group:ops' matches. A caller outside the group gets 404.
      expect(markRead.status()).toBe(200)

      // THEN — THE EFFECT: a read-state row exists for THIS user on THIS
      // record. A 200 that wrote nothing would satisfy the status assertion
      // and still leave every comment unread forever.
      const state = await executeQuery(
        `SELECT user_id FROM system.comment_read_state WHERE record_id = '1'`
      )
      expect(state.rowCount).toBe(1)
      expect(state.rows[0]?.['user_id']).toBe(user.id)
    }
  )

  // A thread is read by every name of its table (`tables/1` and `tables/discussions` list the same
  // comments), and the unread count and the mark-read watermark are one across the spellings.
  test(
    'API-TABLES-RECORDS-COMMENTS-READ-STATE-007: the unread count and mark-read give the same answer whether the table is addressed by its id or by its name',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember, signIn }) => {
      // GIVEN: a read-tracking discussion (table id 1); member A posts a
      // comment through the table's id
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [trackedTable],
      })
      await createAuthenticatedMember(CREDS_A)
      await createAuthenticatedMember(CREDS_B)
      await executeQuery(`INSERT INTO discussions (id, title) VALUES (1, 'Sujet')`)
      await signIn({ email: CREDS_A.email, password: CREDS_A.password })
      const posted = await request.post('/api/tables/1/records/1/comments', {
        data: { content: 'Le devis est validé.' },
      })
      expect(posted.status()).toBe(201)
      await signIn({ email: CREDS_B.email, password: CREDS_B.password })
      const byId = async () => request.get('/api/tables/1/records/1/comments')
      const byName = async () => request.get('/api/tables/discussions/records/1/comments')

      // WHEN: member B lists the thread through each spelling of the table
      const listedById = await (await byId()).json()
      const listedByName = await (await byName()).json()

      // THEN: both list A's comment, and both count it unread
      expect(listedById.comments).toHaveLength(1)
      expect(listedByName.comments).toHaveLength(1)
      expect(listedById.unreadCount).toBe(1)
      expect(listedByName.unreadCount).toBe(1)

      // WHEN: B marks the thread read through the table's name
      const markedByName = await request.post('/api/tables/discussions/records/1/comments/read')
      expect(markedByName.status()).toBe(200)

      // THEN: she is caught up through both spellings
      expect((await (await byId()).json()).unreadCount).toBe(0)
      expect((await (await byName()).json()).unreadCount).toBe(0)

      // WHEN: A replies through the table's name
      await signIn({ email: CREDS_A.email, password: CREDS_A.password })
      const reply = await request.post('/api/tables/discussions/records/1/comments', {
        data: { content: 'Je lance la commande.' },
      })
      expect(reply.status()).toBe(201)

      // THEN: B has one unread comment through both spellings
      await signIn({ email: CREDS_B.email, password: CREDS_B.password })
      expect((await (await byId()).json()).unreadCount).toBe(1)
      expect((await (await byName()).json()).unreadCount).toBe(1)

      // WHEN: B marks the thread read through the table's id
      const markedById = await request.post('/api/tables/1/records/1/comments/read')
      expect(markedById.status()).toBe(200)

      // THEN: she is caught up through both spellings again
      expect((await (await byId()).json()).unreadCount).toBe(0)
      expect((await (await byName()).json()).unreadCount).toBe(0)
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-READ-STATE-008: opening a read-tracked thread in the built-in comments component marks its comments read for the reader',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: a read-tracking discussion drawn by the comments component on its page,
      // with two comments member A wrote and member B has not read
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [trackedTable],
        pages: [
          {
            name: 'discussion',
            path: '/discussion',
            meta: { lang: 'fr-FR', title: 'Sujet', description: 'Le fil du sujet' },
            components: [{ type: 'comments', table: 'discussions', recordId: '1', limit: 20 }],
          },
        ],
      })
      await createAuthenticatedMember(CREDS_A)
      await createAuthenticatedMember(CREDS_B)
      await executeQuery(`INSERT INTO discussions (id, title) VALUES (1, 'Sujet')`)
      await signIn({ email: CREDS_A.email, password: CREDS_A.password })
      for (const content of ['La pose est prévue lundi.', 'Prévoir deux plinthes de plus.']) {
        const posted = await request.post('/api/tables/discussions/records/1/comments', {
          data: { content },
        })
        expect(posted.status()).toBe(201)
      }
      await signIn({ email: CREDS_B.email, password: CREDS_B.password })
      const unread = async () =>
        (await (await request.get('/api/tables/discussions/records/1/comments')).json()).unreadCount
      expect(await unread()).toBe(2)

      // WHEN: B opens the page and the thread draws both comments
      await page.goto('/discussion')
      await expect(page.getByText('Prévoir deux plinthes de plus.')).toBeVisible()

      // THEN: the thread marked them read — B has nothing unread left
      await expect.poll(unread, { timeout: 10_000 }).toBe(0)

      // AND: A's own count is untouched by B reading
      await signIn({ email: CREDS_A.email, password: CREDS_A.password })
      expect(await unread()).toBe(0)
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ==========================================================================
  test(
    'API-RECORDS-RECORD-HISTORY-COMMENT-READ-AND-UNREAD-STATE-REGRESSION: opt-in per-user unread counts rise, mark-read clears them, and tracking is isolated per user',
    { tag: ['@regression', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      signIn,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
    }) => {
      test.setTimeout(60_000)

      await test.step('Setup: a read-tracking discussion with a comment from member A, plus members B and C', async () => {
        const CREDS_C = {
          email: 'reader-c@example.com',
          password: 'ReaderCPass2026!',
          name: 'Reader C',
        }
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [trackedTable],
        })
        await createAuthenticatedMember(CREDS_A)
        await createAuthenticatedMember(CREDS_B)
        await createAuthenticatedMember(CREDS_C)
        await executeQuery(`INSERT INTO discussions (id, title) VALUES (1, 'Sujet')`)
        await signIn({ email: CREDS_A.email, password: CREDS_A.password })
        await request.post('/api/tables/discussions/records/1/comments', {
          data: { content: 'À lire.' },
        })
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-READ-STATE-002: the author’s own comment is not unread to them', async () => {
        expect(
          (await (await request.get('/api/tables/discussions/records/1/comments')).json())
            .unreadCount
        ).toBe(0)
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-READ-STATE-001: member B sees one unread comment', async () => {
        await signIn({ email: CREDS_B.email, password: CREDS_B.password })
        expect(
          (await (await request.get('/api/tables/discussions/records/1/comments')).json())
            .unreadCount
        ).toBe(1)
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-READ-STATE-003: B marks read and is caught up', async () => {
        expect(
          (await request.post('/api/tables/discussions/records/1/comments/read')).status()
        ).toBe(200)
        expect(
          (await (await request.get('/api/tables/discussions/records/1/comments')).json())
            .unreadCount
        ).toBe(0)
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-READ-STATE-004: member C is still unread (per-user isolation)', async () => {
        await signIn({ email: 'reader-c@example.com', password: 'ReaderCPass2026!' })
        expect(
          (await (await request.get('/api/tables/discussions/records/1/comments')).json())
            .unreadCount
        ).toBe(1)
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-READ-STATE-007: the unread count and mark-read answer alike through the table id and its name', async () => {
        const unreadThrough = async (table: '1' | 'discussions') =>
          (await (await request.get(`/api/tables/${table}/records/1/comments`)).json()).unreadCount
        // C, still unread, marks the thread read through the table's id
        expect(await unreadThrough('1')).toBe(1)
        expect((await request.post('/api/tables/1/records/1/comments/read')).status()).toBe(200)
        expect(await unreadThrough('1')).toBe(0)
        expect(await unreadThrough('discussions')).toBe(0)
        // A replies through the table's id: unread to C through both spellings
        await signIn({ email: CREDS_A.email, password: CREDS_A.password })
        await request.post('/api/tables/1/records/1/comments', { data: { content: 'Suite.' } })
        await signIn({ email: 'reader-c@example.com', password: 'ReaderCPass2026!' })
        expect(await unreadThrough('1')).toBe(1)
        expect(await unreadThrough('discussions')).toBe(1)
        expect(
          (await request.post('/api/tables/discussions/records/1/comments/read')).status()
        ).toBe(200)
        expect(await unreadThrough('1')).toBe(0)
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-READ-STATE-005: a non-tracking table projects no unreadCount', async () => {
        // Covered by the dedicated @spec test (a separate app without readTracking);
        // asserted there to keep this workflow on a single booted app.
        expect(trackedTable.comments.readTracking).toBe(true)
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-READ-STATE-008: opening a read-tracked thread in the built-in comments component marks its comments read for the reader', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [trackedTable],
            pages: [
              {
                name: 'discussion',
                path: '/discussion',
                meta: { lang: 'fr-FR', title: 'Sujet', description: 'Le fil du sujet' },
                components: [{ type: 'comments', table: 'discussions', recordId: '1', limit: 20 }],
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedMember(CREDS_A)
        await createAuthenticatedMember(CREDS_B)
        await executeQuery(`INSERT INTO discussions (id, title) VALUES (1, 'Sujet')`)
        await signIn({ email: CREDS_A.email, password: CREDS_A.password })
        await request.post('/api/tables/discussions/records/1/comments', {
          data: { content: 'Prévoir deux plinthes de plus.' },
        })
        await signIn({ email: CREDS_B.email, password: CREDS_B.password })
        const unread = async () =>
          (await (await request.get('/api/tables/discussions/records/1/comments')).json())
            .unreadCount
        expect(await unread()).toBe(1)
        await page.goto('/discussion')
        await expect(page.getByText('Prévoir deux plinthes de plus.')).toBeVisible()
        await expect.poll(unread, { timeout: 10_000 }).toBe(0)
      })

      // ── Story 1: the mark-read gate honours group grants

      {
        const { user } =
          await test.step('API-RECORDS-RECORD-HISTORY-COMMENT-READ-AND-UNREAD-STATE-REGRESSION-2: the mark-read gate honours group grants', async () => {
            await startServerWithSchema(
              {
                name: 'comment-read-state-group-app',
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
                    comments: { threading: true, readTracking: true },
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
            await request.post('/api/tables/discussions/records/1/comments', {
              data: { content: 'À lire.' },
            })
            await signIn({ email: 'ops@example.com', password: 'Pass123!' })
            // Shared positive control: the group overlay is live on this session.
            expect((await request.get('/api/tables/discussions/records')).status()).toBe(200)
            return { user }
          })

        await test.step('API-TABLES-RECORDS-COMMENTS-READ-STATE-006: the mark-read gate honours the grant', async () => {
          const markRead = await request.post('/api/tables/discussions/records/1/comments/read')
          expect(markRead.status()).toBe(200)
          const state = await executeQuery(
            `SELECT user_id FROM system.comment_read_state WHERE record_id = '1'`
          )
          expect(state.rowCount).toBe(1)
          expect(state.rows[0]?.['user_id']).toBe(user.id)
        })
      }
    }
  )
})
