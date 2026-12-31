/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomBytes } from 'node:crypto'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { auditLogListResponseSchema } from '@/domain/models/api/admin/audit-log/entry'
import { test, expect } from '@/specs/fixtures'
import { TEST_INTERNAL_SCHEDULER_TOKEN } from '@/specs/fixtures/test-constants'

/**
 * Header carrying the internal shared secret that gates `POST
 * /api/account/purge-due`. The route runs the destructive GDPR Art. 17
 * erasure sweep and is 404'd for any caller without this header (production
 * leaves `INTERNAL_SCHEDULER_TOKEN` unset, disabling the route entirely —
 * the production purge path is the recurring cron in
 * `src/infrastructure/scheduling/register-account-purge.ts`). The E2E
 * harness sets the env var; these specs send the matching header so the
 * purge can be triggered deterministically.
 */
const purgeTriggerHeaders = {
  'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN,
}

/**
 * E2E Tests for POST /api/account/delete
 *
 * Source: src/presentation/api/auth/ (account delete route)
 * src/infrastructure/database/ (hard-delete purge path + scheduler)
 * Schema: src/domain/models/api/auth/account/account.ts
 *
 * Account Deletion Behavior (GDPR Art. 17):
 * - Authenticated-only endpoint
 * - Body is a union: { confirm: true } | { cancel: true }
 * - Empty/invalid body -> 400 (confirmation required)
 * - { confirm: true } -> 202 + { status: 'scheduled', scheduledErasureAt,
 *   gracePeriodDays: 7, cancellable: true }; revokes all sessions; writes
 *   an `account.deletion.scheduled` audit event
 * - { cancel: true } within the grace window -> 200 + { status: 'cancelled' }
 * - Post-window purge HARD-deletes (physical row removal, NOT soft-delete
 *   `deleted_at`): auth.user, auth.session, auth.account, authored records
 * - Unauthenticated -> 401; cross-account attempt -> 404 (anti-enumeration)
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (23 tests)
 * 2. @regression tests - four workflows: the auth/record half of the sweep, the
 *    form-submission half (-014), the erasure-coverage half (-015..-018), and the
 *    identifier-shedding half (-019..-022), kept separate so each stays a
 *    readable single workflow. The last two split on the VERDICT they assert:
 *    coverage counts rows that must be gone, shedding counts rows that must
 *    survive with only the identifier removed.
 *
 * NOTE on -032..-034 (last admin at purge time): scheduling applies the
 * last-admin rail, but the grace period lasts seven days and the other admins
 * can be demoted in between. The sweep must re-check when it erases: a due
 * account whose erasure would leave no admin is DEFERRED — left in place, still
 * scheduled, recorded once as `account.deletion.deferred` — and erased by the
 * first sweep after another admin exists.
 *
 * NOTE on -014: `system.form_submissions.submitter_user_id` carries NO foreign
 * key on either dialect, so nothing cascades — `purgeAccount`
 * (`src/infrastructure/database/account-purge.ts`) has to name the table
 * explicitly. -014 guards that: it asserts on the submitted BODY, not just the
 * submitter column, so null-ifying the attribution and leaving the personal
 * data in the ledger does not satisfy it.
 *
 * NOTE on -015..-018: four more places name a person with nothing that cascades,
 * and the erasure answers for each by name — a `type: 'user'` app field, whose
 * generated FK carries no referential action (-015),
 * `system._admin_search_index` rows holding the user's email as their search
 * title (-016), and the two engine-managed junctions whose `user_id` is a "FK in
 * spirit", `system.comment_read_state` (-017) and `system.user_access` (-018).
 *
 * The hard-delete window is collapsed for tests by writing
 * `scheduledErasureAt` into the past with `executeQuery`, then invoking the
 * purge job via `POST /api/account/purge-due` (an internal/test-only trigger
 * the scheduler exposes so the cron path can be exercised deterministically).
 */

test.describe('US-ACCOUNT-ACCOUNT-DELETION: POST /api/account/delete', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of acceptance criteria
  // ============================================================================

  test(
    'API-ACCOUNT-DELETE-001: empty body returns 400 (confirmation required)',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: An authenticated user
      await startServerWithSchema({
        name: 'account-delete-confirm-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({
        email: 'delete-001@example.com',
        password: 'DeletePassword123!',
        name: 'Confirm Subject',
      })

      // WHEN: The caller POSTs with an empty body (no confirm/cancel flag)
      const response = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: {},
      })

      // THEN: The request is rejected 400 — nothing is scheduled
      expect(response.status()).toBe(400)
      const body = await response.json()
      expect(body).not.toHaveProperty('scheduledErasureAt')
    }
  )

  test(
    'API-ACCOUNT-DELETE-002: { confirm: true } schedules erasure with 202 and scheduledErasureAt ~ now + 7 days',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: An authenticated user
      await startServerWithSchema({
        name: 'account-delete-schedule-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({
        email: 'delete-002@example.com',
        password: 'DeletePassword123!',
        name: 'Schedule Subject',
      })

      // WHEN: The caller confirms deletion
      const before = Date.now()
      const response = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })

      // THEN: The response is 202 Accepted with the scheduled payload
      expect(response.status()).toBe(202)
      const body = await response.json()
      expect(body.status).toBe('scheduled')
      expect(body.gracePeriodDays).toBe(7)
      expect(body.cancellable).toBe(true)

      // THEN: scheduledErasureAt is an ISO 8601 timestamp ~ now + 7 days
      expect(body.scheduledErasureAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
      const scheduledAt = new Date(body.scheduledErasureAt).getTime()
      const sevenDaysMs = 7 * 24 * 60 * 60 * 1000
      expect(scheduledAt).toBeGreaterThanOrEqual(before + sevenDaysMs - 60_000)
      expect(scheduledAt).toBeLessThanOrEqual(Date.now() + sevenDaysMs + 60_000)
    }
  )

  test(
    'API-ACCOUNT-DELETE-003: scheduling revokes all of the caller sessions',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: An authenticated user
      await startServerWithSchema({
        name: 'account-delete-revoke-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      const auth = await createAuthenticatedUser({
        email: 'delete-003@example.com',
        password: 'DeletePassword123!',
        name: 'Revoke Subject',
      })

      // GIVEN: The user has a live session before deletion
      const sessionsBefore = await executeQuery('SELECT id FROM auth.session WHERE user_id = $1', [
        auth.user.id,
      ])
      expect(sessionsBefore.rows.length).toBeGreaterThanOrEqual(1)

      // WHEN: The caller confirms deletion
      const scheduleResponse = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduleResponse.status()).toBe(202)

      // THEN: All of the caller's sessions are revoked in the database
      const sessionsAfter = await executeQuery('SELECT id FROM auth.session WHERE user_id = $1', [
        auth.user.id,
      ])
      expect(sessionsAfter.rows).toHaveLength(0)

      // THEN: The now-revoked session cookie can no longer reach a protected route
      const afterRevoke = await request.get('/api/account/export')
      expect(afterRevoke.status()).toBe(401)
    }
  )

  test(
    'API-ACCOUNT-DELETE-004: scheduling writes an account.deletion.scheduled audit event',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: An authenticated user
      await startServerWithSchema({
        name: 'account-delete-audit-scheduled-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      const auth = await createAuthenticatedUser({
        email: 'delete-004@example.com',
        password: 'DeletePassword123!',
        name: 'Audit Scheduled Subject',
      })

      // WHEN: The caller confirms deletion
      const response = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(response.status()).toBe(202)

      // THEN: An `account.deletion.scheduled` event is appended to the DB-
      // backed `system.audit_log` table with the caller as actor and the 7-day grace period in
      // metadata.
      const events = await executeQuery(
        `SELECT action, actor_id, metadata FROM system.audit_log
         WHERE action = $1 AND actor_id = $2
         ORDER BY created_at DESC`,
        ['account.deletion.scheduled', auth.user.id]
      )
      expect(events.rows).toHaveLength(1)
      const event = events.rows[0]
      expect(event.action).toBe('account.deletion.scheduled')
      expect(event.actor_id).toBe(auth.user.id)
      expect(event.metadata).toMatchObject({
        gracePeriodDays: 7,
      })
      expect(event.metadata.scheduledErasureAt).toMatch(
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
      )
    }
  )

  test(
    'API-ACCOUNT-DELETE-005: { cancel: true } within the grace window clears scheduledErasureAt',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, signIn, executeQuery }) => {
      // GIVEN: An authenticated user who has scheduled deletion
      await startServerWithSchema({
        name: 'account-delete-cancel-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      const auth = await createAuthenticatedUser({
        email: 'delete-005@example.com',
        password: 'DeletePassword123!',
        name: 'Cancel Subject',
      })
      const scheduleResponse = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduleResponse.status()).toBe(202)

      // GIVEN: The session was revoked by scheduling — sign back in to cancel
      await signIn({
        email: 'delete-005@example.com',
        password: 'DeletePassword123!',
      })

      // WHEN: The caller cancels the pending erasure
      const cancelResponse = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { cancel: true },
      })

      // THEN: The response is 200 OK with the cancelled status
      expect(cancelResponse.status()).toBe(200)
      const body = await cancelResponse.json()
      expect(body.status).toBe('cancelled')

      // THEN: scheduledErasureAt is cleared on the auth.user row
      const userRow = await executeQuery(
        'SELECT "scheduledErasureAt" FROM auth.user WHERE id = $1',
        [auth.user.id]
      )
      expect(userRow.rows).toHaveLength(1)
      expect(userRow.rows[0].scheduledErasureAt).toBeNull()
    }
  )

  test(
    'API-ACCOUNT-DELETE-006: post-window purge hard-deletes the auth.user row',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: An authenticated user who scheduled deletion
      await startServerWithSchema({
        name: 'account-delete-purge-user-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      const auth = await createAuthenticatedUser({
        email: 'delete-006@example.com',
        password: 'DeletePassword123!',
        name: 'Purge User Subject',
      })
      const scheduleResponse = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduleResponse.status()).toBe(202)

      // GIVEN: The grace window is collapsed — scheduledErasureAt is moved to the past
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
        [auth.user.id]
      )

      // WHEN: The purge job processes due accounts
      const purgeResponse = await request.post('/api/account/purge-due', {
        headers: purgeTriggerHeaders,
      })
      expect(purgeResponse.status()).toBe(200)

      // THEN: The auth.user row is PHYSICALLY gone (hard delete, not soft delete)
      const userRows = await executeQuery('SELECT id FROM auth.user WHERE id = $1', [auth.user.id])
      expect(userRows.rows).toHaveLength(0)

      // THEN: No soft-delete tombstone remains — the row count is zero even
      // when a deleted_at column would be ignored (the row simply does not exist)
      const anyTrace = await executeQuery(
        'SELECT COUNT(*)::int AS count FROM auth.user WHERE id = $1',
        [auth.user.id]
      )
      expect(anyTrace.rows[0].count).toBe(0)
    }
  )

  test(
    'API-ACCOUNT-DELETE-007: post-window purge hard-deletes sessions, accounts, and authored records',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: An app with an authorship-tracking table and an authenticated user
      await startServerWithSchema({
        name: 'account-delete-purge-children-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              { id: 2, name: 'created_by', type: 'created-by' },
            ],
          },
        ],
      })
      const auth = await createAuthenticatedUser({
        email: 'delete-007@example.com',
        password: 'DeletePassword123!',
        name: 'Purge Children Subject',
      })

      // GIVEN: The user authored a record
      const recordResponse = await request.post('/api/tables/1/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'To Be Erased' } },
      })
      expect(recordResponse.status()).toBe(201)

      // GIVEN: The user scheduled deletion
      const scheduleResponse = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduleResponse.status()).toBe(202)

      // GIVEN: The grace window is collapsed
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
        [auth.user.id]
      )

      // WHEN: The purge job runs
      const purgeResponse = await request.post('/api/account/purge-due', {
        headers: purgeTriggerHeaders,
      })
      expect(purgeResponse.status()).toBe(200)

      // THEN: All auth.session rows for the user are physically gone
      const sessions = await executeQuery('SELECT id FROM auth.session WHERE user_id = $1', [
        auth.user.id,
      ])
      expect(sessions.rows).toHaveLength(0)

      // THEN: All auth.account rows for the user are physically gone
      const accounts = await executeQuery('SELECT id FROM auth.account WHERE user_id = $1', [
        auth.user.id,
      ])
      expect(accounts.rows).toHaveLength(0)

      // THEN: The authored table records are physically gone (not soft-deleted)
      const records = await executeQuery('SELECT id FROM projects WHERE created_by = $1', [
        auth.user.id,
      ])
      expect(records.rows).toHaveLength(0)
    }
  )

  test(
    'API-ACCOUNT-DELETE-013: post-window purge hard-deletes the user comments (GDPR Art. 17)',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: an app with a table the user can comment on, and an authed user
      await startServerWithSchema({
        name: 'account-delete-purge-comments-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      const auth = await createAuthenticatedUser({
        email: 'delete-comments@example.com',
        password: 'DeletePassword123!',
        name: 'Comment Author Subject',
      })

      // GIVEN: a record and TWO comments authored by the user — one live, one
      // already soft-deleted (GDPR erasure must physically remove BOTH, not
      // leave a soft-deleted tombstone carrying the user's content).
      await executeQuery(`INSERT INTO projects (id, title) VALUES (1, 'Project One')`)
      await executeQuery(
        `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content, created_at, updated_at)
         VALUES ('cmt_live', '1', '1', $1, 'Live comment by erased user', NOW(), NOW()),
                ('cmt_soft', '1', '1', $1, 'Soft-deleted comment by erased user', NOW(), NOW())`,
        [auth.user.id]
      )
      await executeQuery(
        `UPDATE system.record_comments SET deleted_at = NOW() WHERE id = 'cmt_soft'`
      )

      // GIVEN: the user scheduled deletion and the grace window is collapsed
      const scheduleResponse = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduleResponse.status()).toBe(202)
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
        [auth.user.id]
      )

      // WHEN: the purge job runs
      const purgeResponse = await request.post('/api/account/purge-due', {
        headers: purgeTriggerHeaders,
      })
      expect(purgeResponse.status()).toBe(200)

      // THEN: BOTH comments (live + soft-deleted) are physically gone — no
      // tombstone, no dangling user_id (FK ON DELETE CASCADE hard-removes them
      // when the auth.user row is deleted).
      const comments = await executeQuery(
        'SELECT id FROM system.record_comments WHERE user_id = $1',
        [auth.user.id]
      )
      expect(comments.rows).toHaveLength(0)
      const remaining = await executeQuery(
        "SELECT id FROM system.record_comments WHERE id IN ('cmt_live', 'cmt_soft')"
      )
      expect(remaining.rows).toHaveLength(0)
    }
  )

  test(
    'API-ACCOUNT-DELETE-074: post-window purge hard-deletes the guest comments left under the erased account’s address, whatever its case, and keeps another guest’s comments, a reply to hers included',
    { tag: ['@spec', '@domain:api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      signOut,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: a blog whose posts take comments from guests, and Margaux's account
      await startServerWithSchema({
        name: 'account-delete-guest-comments-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'posts',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              { id: 2, name: 'body', type: 'long-text' },
            ],
            permissions: { read: 'all', create: 'authenticated', comment: 'all' },
            comments: { guestComments: true, guestEmailRequired: true },
          },
        ],
      })
      const margaux = {
        email: 'margaux.bernard@example.org',
        password: 'Glycine-Rive-41!',
        name: 'Margaux Bernard',
      }
      const auth = await createAuthenticatedUser(margaux)
      const created = await request.post('/api/tables/posts/records', {
        data: { title: 'Rebuilding the old mill', body: 'Notes from the first work weekend' },
      })
      expect(created.status()).toBe(201)
      const createdBody = (await created.json()) as { id?: unknown; data?: { id?: unknown } }
      const postId = String(createdBody.id ?? createdBody.data?.id)
      await signOut()

      // GIVEN: as a guest, Margaux commented twice under her address, typed once in another case
      const comment = (data: Readonly<Record<string, string>>) =>
        request.post(`/api/tables/posts/records/${postId}/comments`, { data })
      const first = await comment({
        content: 'Count me in for the roof on Saturday.',
        guestName: 'Margaux',
        guestEmail: 'margaux.bernard@example.org',
      })
      expect(first.status()).toBe(201)
      const firstId = String(((await first.json()) as { comment: { id: unknown } }).comment.id)
      const second = await comment({
        content: 'I can bring the long ladder.',
        guestName: 'Margaux B.',
        guestEmail: 'Margaux.Bernard@Example.org',
      })
      expect(second.status()).toBe(201)

      // GIVEN: another guest, Théo, commented on the post and replied to her
      const theos = await comment({
        content: 'The timber arrives on Friday morning.',
        guestName: 'Théo Marchand',
        guestEmail: 'theo.marchand@example.org',
      })
      expect(theos.status()).toBe(201)
      const reply = await comment({
        content: 'Great, the ladder will help with the beams.',
        guestName: 'Théo Marchand',
        guestEmail: 'theo.marchand@example.org',
        parentCommentId: firstId,
      })
      expect(reply.status()).toBe(201)
      const guestRows = await executeQuery(
        'SELECT id FROM system.record_comments WHERE user_id IS NULL'
      )
      expect(guestRows.rows).toHaveLength(4)

      // GIVEN: Margaux signs in, schedules her erasure, and the grace window is collapsed
      await signIn({ email: margaux.email, password: margaux.password })
      const scheduled = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduled.status()).toBe(202)
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
        [auth.user.id]
      )

      // WHEN: the purge job runs
      const purged = await request.post('/api/account/purge-due', {
        headers: purgeTriggerHeaders,
      })
      expect(purged.status()).toBe(200)

      // THEN: no comment is left under her address, in any case: no name, no address, no words
      const hers = await executeQuery(
        `SELECT id FROM system.record_comments
         WHERE lower(guest_email) = 'margaux.bernard@example.org'
            OR content IN ('Count me in for the roof on Saturday.', 'I can bring the long ladder.')`
      )
      expect(hers.rows).toHaveLength(0)

      // THEN: Théo's comment and his reply to her stay, his name and words intact
      const his = await executeQuery(
        `SELECT guest_name, content FROM system.record_comments
         WHERE guest_email = 'theo.marchand@example.org' ORDER BY content`
      )
      expect(his.rows).toEqual([
        { guest_name: 'Théo Marchand', content: 'Great, the ladder will help with the beams.' },
        { guest_name: 'Théo Marchand', content: 'The timber arrives on Friday morning.' },
      ])
    }
  )

  test(
    'API-ACCOUNT-DELETE-014: post-window purge hard-deletes the user form submissions (GDPR Art. 17)',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, signOut, executeQuery }) => {
      // GIVEN: an app with a public ledger-backed form
      await startServerWithSchema({
        name: 'account-delete-purge-submissions-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        forms: [
          {
            id: 1,
            name: 'support-request',
            title: 'Support Request',
            submitTo: { storeSubmission: true },
            fields: [
              {
                kind: 'standalone',
                name: 'message',
                inputType: 'long-text',
                required: true,
              },
            ],
          },
        ],
      })

      // GIVEN: an anonymous submission that belongs to nobody
      const anonymousMessage = 'Anonymous visitor cannot reset their password.'
      const anonymousSubmission = await request.post('/api/forms/support-request/submissions', {
        data: { message: anonymousMessage },
      })
      expect(anonymousSubmission.status()).toBe(201)

      // GIVEN: a bystander user with their own submission
      const bystander = await createAuthenticatedUser({
        email: 'delete-submissions-bystander@example.com',
        password: 'DeletePassword123!',
        name: 'Bystander Submitter',
      })
      const bystanderMessage = 'Bystander needs a copy of last month invoice.'
      const bystanderSubmission = await request.post('/api/forms/support-request/submissions', {
        data: { message: bystanderMessage },
      })
      expect(bystanderSubmission.status()).toBe(201)
      await signOut()

      // GIVEN: the erasure subject submits twice, disclosing personal details
      const auth = await createAuthenticatedUser({
        email: 'delete-submissions-subject@example.com',
        password: 'DeletePassword123!',
        name: 'Erasure Subject',
      })
      const firstMessage =
        'My home address on the invoice is 12 Rue des Parapluies Bavards, Nantes.'
      const secondMessage = 'Please call me back on 06 39 98 56 78 about my refund.'
      const firstSubmission = await request.post('/api/forms/support-request/submissions', {
        data: { message: firstMessage },
      })
      expect(firstSubmission.status()).toBe(201)
      const secondSubmission = await request.post('/api/forms/support-request/submissions', {
        data: { message: secondMessage },
      })
      expect(secondSubmission.status()).toBe(201)

      // GIVEN: both rows really landed attributed to the subject. Positive
      // control — without it the post-purge "0 rows" assertion would pass
      // against a ledger that never received the submissions.
      const before = await executeQuery(
        'SELECT id FROM system.form_submissions WHERE submitter_user_id = $1',
        [auth.user.id]
      )
      expect(before.rows).toHaveLength(2)

      // GIVEN: the subject scheduled deletion and the grace window is collapsed
      const scheduleResponse = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduleResponse.status()).toBe(202)
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
        [auth.user.id]
      )

      // WHEN: the purge job runs
      const purgeResponse = await request.post('/api/account/purge-due', {
        headers: purgeTriggerHeaders,
      })
      expect(purgeResponse.status()).toBe(200)

      // THEN: no ledger row is still attributed to the erased user. The SELECT
      // deliberately applies NO `deleted_at IS NULL` filter, so a soft-delete
      // tombstone would still be counted here and fail the assertion.
      const attributed = await executeQuery(
        'SELECT id, deleted_at FROM system.form_submissions WHERE submitter_user_id = $1',
        [auth.user.id]
      )
      expect(attributed.rows).toHaveLength(0)

      // THEN: the submitted BODIES are physically gone too. Matching on the
      // message text (not on submitter_user_id) is what distinguishes a real
      // hard delete from an implementation that merely null-ifies the
      // submitter column and leaves the personal data sitting in the ledger.
      const orphanedBodies = await executeQuery(
        `SELECT id FROM system.form_submissions WHERE data->>'message' IN ($1, $2)`,
        [firstMessage, secondMessage]
      )
      expect(orphanedBodies.rows).toHaveLength(0)

      // THEN: erasure does not over-delete — the bystander keeps their row
      const bystanderRows = await executeQuery(
        `SELECT id FROM system.form_submissions WHERE submitter_user_id = $1`,
        [bystander.user.id]
      )
      expect(bystanderRows.rows).toHaveLength(1)

      // THEN: the ownerless anonymous submission survives (it is not the
      // erased user's personal data, so Art. 17 does not reach it)
      const anonymousRows = await executeQuery(
        `SELECT id FROM system.form_submissions
         WHERE submitter_user_id IS NULL AND data->>'message' = $1`,
        [anonymousMessage]
      )
      expect(anonymousRows.rows).toHaveLength(1)
    }
  )

  test(
    'API-ACCOUNT-DELETE-008: unauthenticated request returns 401',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: An app with auth enabled but NO authenticated session
      await startServerWithSchema({
        name: 'account-delete-unauth-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // WHEN: An anonymous client attempts to schedule a deletion
      const response = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })

      // THEN: The request is rejected 401 — no deletion is scheduled
      expect(response.status()).toBe(401)
    }
  )

  test(
    'API-ACCOUNT-DELETE-009: cross-account attempt is impossible — unknown account path returns 404',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: An authenticated user
      await startServerWithSchema({
        name: 'account-delete-enumeration-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({
        email: 'delete-009@example.com',
        password: 'DeletePassword123!',
        name: 'Enumeration Subject',
      })

      // GIVEN: A guessed, attacker-controlled user identifier (real 32-byte hex
      // token — the kind an enumeration attacker would try as a path segment)
      const guessedUserId = randomBytes(32).toString('hex')
      expect(guessedUserId).toHaveLength(64)

      // WHEN: The caller attempts to target another account by appending an id
      // to the path — the route exposes no :userId param, so this path is unknown
      const response = await request.post(`/api/account/${guessedUserId}/delete`, {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })

      // THEN: The unknown path returns 404 (anti-enumeration — no 403 leak that
      // would confirm the route shape, and no other account is affected)
      expect(response.status()).toBe(404)
    }
  )

  test(
    'API-ACCOUNT-DELETE-010: post-window purge writes an account.deletion.purged audit event that outlives the erased row',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: An authenticated user who scheduled deletion
      await startServerWithSchema({
        name: 'account-delete-audit-purged-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      const auth = await createAuthenticatedUser({
        email: 'delete-010@example.com',
        password: 'DeletePassword123!',
        name: 'Audit Purged Subject',
      })
      const erasedUserId = auth.user.id
      const erasedEmail = 'delete-010@example.com'

      const scheduleResponse = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduleResponse.status()).toBe(202)

      // GIVEN: The grace window is collapsed — scheduledErasureAt moved to the past
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
        [erasedUserId]
      )

      // WHEN: The purge job processes due accounts
      const purgeResponse = await request.post('/api/account/purge-due', {
        headers: purgeTriggerHeaders,
      })
      expect(purgeResponse.status()).toBe(200)

      // THEN: The auth.user row is physically gone (precondition for the
      // "outlives the erased row" assertion — the audit event must remain
      // queryable after the parent row is hard-deleted).
      const userRows = await executeQuery('SELECT id FROM auth.user WHERE id = $1', [erasedUserId])
      expect(userRows.rows).toHaveLength(0)

      // THEN: An `account.deletion.purged` audit event exists. We query by
      // `metadata->>'erasedEmail'` (NOT by actor_id) because the FK ON DELETE
      // SET NULL on `system.audit_log.actor_id` null-ifies it when the parent user
      // row is hard-deleted — the event must outlive the erased user row
      // (GDPR Art. 17 forbids retaining the user, but the audit trail of the
      // erasure itself is a separate compliance record).
      const events = await executeQuery(
        `SELECT action, actor_id, metadata FROM system.audit_log
         WHERE action = $1 AND metadata->>'erasedEmail' = $2`,
        ['account.deletion.purged', erasedEmail]
      )
      expect(events.rows).toHaveLength(1)
      const event = events.rows[0]
      expect(event.action).toBe('account.deletion.purged')
      expect(event.actor_id).toBeNull()
      expect(event.metadata.erasedEmail).toBe(erasedEmail)
      expect(event.metadata.erasedUserId).toBe(erasedUserId)
    }
  )

  test(
    'API-ACCOUNT-DELETE-011: post-window purge hard-deletes auth.verification rows for the erased user',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: An authenticated user with a pending auth.verification row
      // (verification rows are keyed by the user's email identifier — a
      // password-reset or email-verification token leaves one behind).
      await startServerWithSchema({
        name: 'account-delete-verification-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      const auth = await createAuthenticatedUser({
        email: 'delete-011@example.com',
        password: 'DeletePassword123!',
        name: 'Verification Purge Subject',
      })

      // GIVEN: A verification row exists for the user's email identifier
      await executeQuery(
        `INSERT INTO auth.verification (id, identifier, value, expires_at, created_at, updated_at)
         VALUES ($1, $2, $3, NOW() + INTERVAL '1 hour', NOW(), NOW())`,
        [randomBytes(16).toString('hex'), 'delete-011@example.com', randomBytes(32).toString('hex')]
      )
      const before = await executeQuery('SELECT id FROM auth.verification WHERE identifier = $1', [
        'delete-011@example.com',
      ])
      expect(before.rows.length).toBeGreaterThanOrEqual(1)

      // GIVEN: The user scheduled deletion and the grace window is collapsed
      const scheduleResponse = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduleResponse.status()).toBe(202)
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
        [auth.user.id]
      )

      // WHEN: The purge job runs
      const purgeResponse = await request.post('/api/account/purge-due', {
        headers: purgeTriggerHeaders,
      })
      expect(purgeResponse.status()).toBe(200)

      // THEN: The auth.verification rows for that identifier are physically gone
      // — no recoverable token material survives erasure (GDPR Art. 17).
      const after = await executeQuery('SELECT id FROM auth.verification WHERE identifier = $1', [
        'delete-011@example.com',
      ])
      expect(after.rows).toHaveLength(0)
    }
  )

  test(
    'API-ACCOUNT-DELETE-012: purge-due trigger is rejected 404 without the internal scheduler token',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: An authenticated user whose erasure grace window has elapsed
      await startServerWithSchema({
        name: 'account-delete-purge-gate-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      const auth = await createAuthenticatedUser({
        email: 'delete-012@example.com',
        password: 'DeletePassword123!',
        name: 'Purge Gate Subject',
      })
      const scheduleResponse = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduleResponse.status()).toBe(202)
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
        [auth.user.id]
      )

      // WHEN: An anonymous client POSTs the destructive purge trigger with NO
      // internal scheduler token header
      const noTokenResponse = await request.post('/api/account/purge-due')

      // THEN: The request is rejected 404 — the route does not confirm it
      // exists (anti-enumeration), and no purge runs
      expect(noTokenResponse.status()).toBe(404)

      // WHEN: A client POSTs with a WRONG token
      const wrongTokenResponse = await request.post('/api/account/purge-due', {
        headers: { 'X-Internal-Scheduler-Token': 'definitely-not-the-real-token' },
      })

      // THEN: The wrong token is also rejected 404
      expect(wrongTokenResponse.status()).toBe(404)

      // THEN: Neither rejected request hard-deleted the due account
      const stillThere = await executeQuery('SELECT id FROM auth.user WHERE id = $1', [
        auth.user.id,
      ])
      expect(stillThere.rows).toHaveLength(1)

      // WHEN: The trigger is POSTed WITH the correct internal token
      const authorizedResponse = await request.post('/api/account/purge-due', {
        headers: purgeTriggerHeaders,
      })

      // THEN: The authorized request succeeds and the due account is purged
      expect(authorizedResponse.status()).toBe(200)
      const purgedUser = await executeQuery('SELECT id FROM auth.user WHERE id = $1', [
        auth.user.id,
      ])
      expect(purgedUser.rows).toHaveLength(0)
    }
  )

  // ============================================================================
  // SQLite-engine parity probe (@spec)
  //
  // Every account-deletion @spec above boots the Postgres engine, while SQLite is the
  // zero-config default DB (no DATABASE_URL). The dialect-sensitive path here is the canonical
  // DB-backed `audit_log` event store: scheduling a deletion appends an
  // `account.deletion.scheduled` row whose `metadata` is a JSON column written by the server. This
  // probe proves the server's SQLite WRITE path persists a well-formed JSON payload that
  // round-trips to the expected object — the real product guarantee.
  //
  // NOTE on the metadata assertion: the `executeQuery` fixture for SQLite is a
  // thin node:sqlite connection that reads the on-disk file's RAW column value
  // (TEXT) — it does not run Sovrium's domain deserialization. The Postgres
  // fixture, by contrast, reads through `pg`, whose driver auto-parses
  // json/jsonb columns to objects. So a raw `typeof === 'object'` check would
  // assert FIXTURE-DRIVER behavior, not product behavior. We therefore assert
  // the stored TEXT is valid JSON that PARSES to the expected object — locking
  // the server's SQLite JSON write while staying honest about the fixture's
  // raw-read semantics. Assertions read the trail under its SQLite name,
  // `system_audit_log` (on PostgreSQL it is `system.audit_log`). Coexists with the Postgres @spec/@regression
  // coverage above; additive SQLite-only parity, not a replacement.
  // ============================================================================
  test(
    'API-ACCOUNT-DELETE-SQLITE-001: scheduling deletion appends an audit_log event with object-typed metadata under SQLite',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A zero-config SQLite app with email/password auth.
      await startServerWithSchema(
        {
          name: 'sqlite-account-delete-audit',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { databaseEngine: 'sqlite' }
      )
      const auth = await createAuthenticatedUser({
        email: 'delete-sqlite-001@example.com',
        password: 'DeletePassword123!',
        name: 'SQLite Deletion Subject',
      })

      let scheduledErasureAt: string | undefined

      await test.step('schedule returns 202 with the scheduled status shape', async () => {
        // WHEN: The caller confirms deletion on the SQLite-backed app.
        const response = await request.post('/api/account/delete', {
          headers: { 'Content-Type': 'application/json' },
          data: { confirm: true },
        })

        // THEN: The HTTP response is the same 202 scheduled shape as Postgres —
        // the route logic is dialect-agnostic and must not regress on SQLite.
        expect(response.status()).toBe(202)
        const body = await response.json()
        expect(body.status).toBe('scheduled')
        expect(body.gracePeriodDays).toBe(7)
        expect(body.cancellable).toBe(true)
        expect(typeof body.scheduledErasureAt).toBe('string')
        scheduledErasureAt = body.scheduledErasureAt
      })

      await test.step('audit_log row carries metadata deserialized as a JS object on SQLite', async () => {
        // WHEN: The canonical event store is read back via its SQLite table,
        // `system_audit_log` (no schema prefix on SQLite). Values
        // are inlined (not `$1` placeholders) because this SQLite-only probe
        // runs through the node:sqlite fixture path, which does not rewrite
        // Postgres positional params; actor_id/action are test-controlled.
        const actorId = auth.user.id.replace(/'/g, "''")
        const events = await executeQuery(
          `SELECT action, actor_id, metadata FROM system_audit_log
           WHERE action = 'account.deletion.scheduled' AND actor_id = '${actorId}'
           ORDER BY created_at DESC`
        )

        // THEN: Exactly one scheduled event exists, attributed to the caller.
        expect(events.rows).toHaveLength(1)
        const event = events.rows[0]
        expect(event.action).toBe('account.deletion.scheduled')
        expect(event.actor_id).toBe(auth.user.id)

        // THEN: the stored `metadata` is well-formed JSON. The SQLite fixture
        // surfaces the raw TEXT column; normalize to a parsed object whether the
        // driver handed back a string or an already-parsed object.
        const metadata =
          typeof event.metadata === 'string' ? JSON.parse(event.metadata) : event.metadata

        // THEN: the parsed payload carries the grace-period fields the server
        // wrote — proving the SQLite JSON write round-trips to the expected
        // object (a malformed/truncated write would fail JSON.parse or the
        // property reads below).
        expect(metadata).toMatchObject({ gracePeriodDays: 7 })
        // AND: the metadata's scheduledErasureAt matches the HTTP response value,
        // proving the round-trip through SQLite preserved the JSON payload.
        expect(metadata.scheduledErasureAt).toBe(scheduledErasureAt)
      })
    }
  )

  // ==========================================================================
  // Tables and columns that reference a user without a cascading foreign key:
  // the erasure names each of them.
  // ==========================================================================

  test(
    'API-ACCOUNT-DELETE-015: purge erases the account even when another user record points at them through a user field',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, signOut, executeQuery }) => {
      // GIVEN: a table carrying a `type: 'user'` field. `generateForeignKeyConstraints`
      // (src/infrastructure/database/sql/sql-key-constraints.ts) emits that FK with
      // NO referential action, so it defaults to ON DELETE NO ACTION — unlike every
      // hand-written FK to auth.user, which is CASCADE or SET NULL.
      await startServerWithSchema({
        name: 'account-delete-purge-user-field-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              { id: 2, name: 'assigned_to', type: 'user' },
              { id: 3, name: 'created_by', type: 'created-by' },
            ],
          },
        ],
      })

      // GIVEN: a bystander who authors the ticket, so the ticket is NOT swept by
      // the `created_by = userId` step and outlives the erasure subject
      const bystander = await createAuthenticatedUser({
        email: 'user-field-bystander@example.com',
        password: 'DeletePassword123!',
        name: 'Ticket Author',
      })
      await signOut()

      // GIVEN: the erasure subject, assigned to the bystander's ticket
      const auth = await createAuthenticatedUser({
        email: 'user-field-subject@example.com',
        password: 'DeletePassword123!',
        name: 'Assigned Subject',
      })
      await executeQuery(
        `INSERT INTO tickets (title, created_by, assigned_to) VALUES ('Reset the billing portal', $1, $2)`,
        [bystander.user.id, auth.user.id]
      )

      // GIVEN: the assignment really landed. Positive control — without it the
      // purge below would succeed trivially and the test would prove nothing.
      const before = await executeQuery('SELECT id FROM tickets WHERE assigned_to = $1', [
        auth.user.id,
      ])
      expect(before.rows).toHaveLength(1)

      // GIVEN: the subject scheduled deletion and the grace window is collapsed
      const scheduleResponse = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduleResponse.status()).toBe(202)
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
        [auth.user.id]
      )

      // WHEN: the purge job runs. NO ACTION would make `DELETE FROM auth.user` raise a foreign-key
      // violation and roll back the WHOLE purge transaction, so the erasure empties the field
      // first.
      const purgeResponse = await request.post('/api/account/purge-due', {
        headers: purgeTriggerHeaders,
      })
      expect(purgeResponse.status()).toBe(200)

      // THEN: the account is actually erased. An assignment
      // naming her does not stop the sweep: the user row, her sessions and her
      // authored records go with it.
      const userRows = await executeQuery('SELECT id FROM auth.user WHERE id = $1', [auth.user.id])
      expect(userRows.rows).toHaveLength(0)

      // AND: matching on the EMAIL, not the id — an implementation that merely
      // orphaned the row would still leave the address behind.
      const emailRows = await executeQuery('SELECT id FROM auth.user WHERE email = $1', [
        'user-field-subject@example.com',
      ])
      expect(emailRows.rows).toHaveLength(0)

      // AND: erasure does not over-delete — the bystander's ticket survives,
      // with the erased assignment shed rather than the whole row removed.
      const tickets = await executeQuery(
        `SELECT assigned_to FROM tickets WHERE title = 'Reset the billing portal'`
      )
      expect(tickets.rows).toHaveLength(1)
      expect(tickets.rows[0]?.['assigned_to']).toBeNull()
    }
  )

  test(
    'API-ACCOUNT-DELETE-060: purge erases an account named in a person field that is part of a composite primary key, deleting the records it names and keeping a colleague',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, signOut, executeQuery }) => {
      // GIVEN: a project-membership table keyed by the project and the member
      // together. `member` is NOT declared `required`, but a primary-key column
      // cannot be empty, so the database holds it NOT NULL like a required one.
      await startServerWithSchema({
        name: 'account-delete-purge-composite-key-member-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'project_members',
            primaryKey: { type: 'composite', fields: ['project', 'member'] },
            fields: [
              { id: 1, name: 'project', type: 'single-line-text', required: true },
              { id: 2, name: 'member', type: 'user' },
              { id: 3, name: 'role_label', type: 'single-line-text' },
            ],
          },
        ],
      })

      // GIVEN: a colleague on the same project, who stays
      const colleague = await createAuthenticatedUser({
        email: 'composite-key-colleague@example.com',
        password: 'DeletePassword123!',
        name: 'Noor Colleague',
      })
      await signOut()

      // GIVEN: the erasure subject, a member of two projects
      const auth = await createAuthenticatedUser({
        email: 'composite-key-subject@example.com',
        password: 'DeletePassword123!',
        name: 'Iris Subject',
      })
      await executeQuery(
        `INSERT INTO project_members (project, member, role_label) VALUES
           ('Atlas roof survey', $1, 'Lead'),
           ('Harbour bridge audit', $1, 'Reviewer'),
           ('Atlas roof survey', $2, 'Surveyor')`,
        [auth.user.id, colleague.user.id]
      )

      // GIVEN: both of her memberships really landed (positive control)
      const before = await executeQuery('SELECT project FROM project_members WHERE member = $1', [
        auth.user.id,
      ])
      expect(before.rows).toHaveLength(2)

      // GIVEN: she scheduled her deletion and the grace window is collapsed
      const scheduleResponse = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduleResponse.status()).toBe(202)
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
        [auth.user.id]
      )

      // WHEN: the purge job runs
      const purgeResponse = await request.post('/api/account/purge-due', {
        headers: purgeTriggerHeaders,
      })

      // THEN: the sweep succeeds instead of being refused on the empty key column
      expect(purgeResponse.status(), await purgeResponse.text()).toBe(200)

      // AND: her account is gone
      const userRows = await executeQuery('SELECT id FROM auth.user WHERE email = $1', [
        'composite-key-subject@example.com',
      ])
      expect(userRows.rows).toHaveLength(0)

      // AND: both of her membership records are deleted, not kept with the member emptied
      const remaining = await executeQuery(
        'SELECT project, member, role_label FROM project_members ORDER BY project'
      )
      expect(remaining.rows).toEqual([
        { project: 'Atlas roof survey', member: colleague.user.id, role_label: 'Surveyor' },
      ])
    }
  )

  test(
    'API-ACCOUNT-DELETE-061: a page open on a table the erasure changed is told to read it again by one content-free notice, and is never sent a change naming the erased person or her rows',
    { tag: ['@spec', '@domain:api'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: a team task list every member reads, with a person field
      await startServerWithSchema({
        name: 'account-delete-open-views-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              { id: 2, name: 'owner', type: 'user' },
              { id: 3, name: 'created_by', type: 'created-by' },
            ],
            permissions: { read: 'authenticated', create: 'authenticated' },
          },
        ],
      })

      // GIVEN: Mila, a colleague, with the task list open on her page
      const mila = await createAuthenticatedUser({
        email: 'mila.open-view@example.com',
        password: 'DeletePassword123!',
        name: 'Mila Colleague',
      })
      await page.goto('/')
      await page.evaluate(async () => {
        const sink = window as unknown as { streamText: string }
        sink.streamText = ''
        const response = await fetch('/api/tables/tasks/subscribe/sse', {
          headers: { Accept: 'text/event-stream' },
        })
        const reader = response.body!.getReader()
        const decoder = new TextDecoder()
        void (async () => {
          for (;;) {
            const { value, done } = await reader.read()
            if (done) return
            sink.streamText += decoder.decode(value)
          }
        })()
      })
      const streamText = () =>
        page.evaluate(() => (window as unknown as { streamText: string }).streamText)
      await expect.poll(streamText).toContain('"type":"subscribed"')

      // GIVEN: Paul, who wrote one task and owns one Mila wrote, asks to be erased
      const paul = await createAuthenticatedUser({
        email: 'paul.erased@example.com',
        password: 'DeletePassword123!',
        name: 'Paul Leaving',
      })
      await executeQuery(
        `INSERT INTO tasks (title, created_by, owner) VALUES
           ('Book the dentist for Thursday', $1, $1),
           ('Review the Q3 budget', $2, $1)`,
        [paul.user.id, mila.user.id]
      )
      const scheduled = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduled.status()).toBe(202)
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
        [paul.user.id]
      )

      // WHEN: the purge erases Paul
      const purged = await request.post('/api/account/purge-due', { headers: purgeTriggerHeaders })
      expect(purged.status()).toBe(200)

      // THEN: Mila's open page is told, once, to read the tasks again
      const frames = async () =>
        (await streamText())
          .split('\n')
          .filter((line) => line.startsWith('data:'))
          .map((line) => JSON.parse(line.slice('data:'.length).trim()) as Record<string, unknown>)
      await expect
        .poll(async () =>
          (await frames()).filter(
            (frame) => frame['type'] === 'resync' && frame['table'] === 'tasks'
          )
        )
        .toHaveLength(1)

      // AND: it is sent no change at all, and nothing naming Paul or his task
      expect((await frames()).filter((frame) => frame['type'] === 'change')).toEqual([])
      const received = await streamText()
      for (const trace of [paul.user.id, 'paul.erased@example.com', 'Paul Leaving', 'dentist']) {
        expect(received).not.toContain(trace)
      }

      // AND: her next read shows the list without Paul: his task gone, hers unowned
      await signIn({ email: 'mila.open-view@example.com', password: 'DeletePassword123!' })
      const list = await request.get('/api/tables/tasks/records')
      expect(list.status()).toBe(200)
      const records = (await list.json()) as {
        records: ReadonlyArray<{ fields: Record<string, unknown> }>
      }
      expect(records.records.map((record) => record.fields['title'])).toEqual([
        'Review the Q3 budget',
      ])
      expect(records.records[0]?.fields['owner'] ?? null).toBeNull()
    }
  )

  test(
    'API-ACCOUNT-DELETE-016: post-window purge removes the erased user from the admin search index (GDPR Art. 17)',
    { tag: ['@spec', '@domain:api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: an app whose operator console can search users. The admin search
      // index (`system._admin_search_index`) stores one row per user with the
      // user's EMAIL as `title` and their display name as `body` (`readUsers` in
      // admin-search-repository-live.ts). The table carries no foreign key to
      // auth.user and its rebuild is an upsert that prunes nothing, so the erasure names it itself.
      await startServerWithSchema({
        name: 'account-delete-purge-admin-search-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })

      // GIVEN: an operator who will run the search (admin-gated endpoint)
      const adminEmail = 'admin-search-operator@example.com'
      const adminPassword = 'DeletePassword123!'
      await createAuthenticatedAdmin({
        email: adminEmail,
        password: adminPassword,
        name: 'Search Operator',
      })
      await signOut()

      // GIVEN: the erasure subject, who scheduled deletion
      const subjectEmail = 'admin-search-subject@example.com'
      const auth = await createAuthenticatedUser({
        email: subjectEmail,
        password: 'DeletePassword123!',
        name: 'Indexed Subject',
      })
      const scheduleResponse = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduleResponse.status()).toBe(202)
      await signOut()

      // GIVEN: the operator searches, which lazily rebuilds the index and writes
      // the subject's email into it
      await signIn({ email: adminEmail, password: adminPassword })
      const searchResponse = await request.get(
        `/api/admin/search?q=${encodeURIComponent('admin-search-subject')}`
      )
      expect(searchResponse.status()).toBe(200)

      // GIVEN: the subject's email really landed in the index. Positive control —
      // without it the post-purge "0 rows" assertion would pass against an index
      // that was never populated.
      const before = await executeQuery(
        `SELECT entity_id FROM system._admin_search_index WHERE type = 'user' AND title = $1`,
        [subjectEmail]
      )
      expect(before.rows).toHaveLength(1)

      // GIVEN: the grace window is collapsed
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
        [auth.user.id]
      )

      // WHEN: the purge job runs
      const purgeResponse = await request.post('/api/account/purge-due', {
        headers: purgeTriggerHeaders,
      })
      expect(purgeResponse.status()).toBe(200)

      // THEN: no index row carries the erased address. Matching on `title` (the
      // EMAIL), not on `entity_id` — clearing the id while leaving the address
      // searchable by every operator is exactly the outcome this rules out.
      const indexedEmail = await executeQuery(
        `SELECT entity_id FROM system._admin_search_index WHERE title = $1`,
        [subjectEmail]
      )
      expect(indexedEmail.rows).toHaveLength(0)

      // AND: the id-keyed row is gone too
      const indexedId = await executeQuery(
        `SELECT entity_id FROM system._admin_search_index WHERE type = 'user' AND entity_id = $1`,
        [auth.user.id]
      )
      expect(indexedId.rows).toHaveLength(0)

      // AND: erasure does not over-delete — the operator stays searchable
      const operatorRows = await executeQuery(
        `SELECT entity_id FROM system._admin_search_index WHERE type = 'user' AND title = $1`,
        [adminEmail]
      )
      expect(operatorRows.rows).toHaveLength(1)
    }
  )

  test(
    'API-ACCOUNT-DELETE-017: post-window purge hard-deletes the user comment read-state rows (GDPR Art. 17)',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a table with opt-in comment read-tracking (DEC-045). Each
      // mark-read writes a `system.comment_read_state` row keyed by the user.
      // The table is engine-managed (created by `schema-initializer`, absent
      // from the migration barrel) and its `user_id` is documented as "FK in
      // spirit" — a bare TEXT column with no foreign key on EITHER dialect. Nothing cascades, so
      // the erasure names it itself.
      await startServerWithSchema({
        name: 'account-delete-purge-read-state-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
            comments: { readTracking: true },
          },
        ],
      })
      const auth = await createAuthenticatedUser({
        email: 'read-state-subject@example.com',
        password: 'DeletePassword123!',
        name: 'Read State Subject',
      })

      // GIVEN: a record the user reads the comments of, through the real route
      await executeQuery(`INSERT INTO projects (id, title) VALUES (1, 'Project One')`)
      const markReadResponse = await request.post('/api/tables/projects/records/1/comments/read')
      expect(markReadResponse.status()).toBe(200)

      // GIVEN: the read-state row really landed. Positive control — the endpoint
      // 404s when read-tracking is off, and a silent 404 would make the
      // post-purge assertion vacuous.
      const before = await executeQuery(
        'SELECT id FROM system.comment_read_state WHERE user_id = $1',
        [auth.user.id]
      )
      expect(before.rows).toHaveLength(1)

      // GIVEN: the user scheduled deletion and the grace window is collapsed
      const scheduleResponse = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduleResponse.status()).toBe(202)
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
        [auth.user.id]
      )

      // WHEN: the purge job runs
      const purgeResponse = await request.post('/api/account/purge-due', {
        headers: purgeTriggerHeaders,
      })
      expect(purgeResponse.status()).toBe(200)

      // THEN: no read-state row survives. Unlike -014 there is no separate body
      // column to match on — the row is (user_id, table_id, record_id,
      // last_read_at) and the USER ID *is* the personal datum, so it is also the
      // only thing worth asserting. Null-ifying it is not an available
      // alternative implementation: the column is NOT NULL and it is part of the
      // unique index the mark-read upsert conflicts on.
      const after = await executeQuery(
        'SELECT id FROM system.comment_read_state WHERE user_id = $1',
        [auth.user.id]
      )
      expect(after.rows).toHaveLength(0)

      // AND: the row is gone outright, not merely detached from the user
      const orphaned = await executeQuery(
        `SELECT id FROM system.comment_read_state WHERE table_id = '1' AND record_id = '1'`
      )
      expect(orphaned.rows).toHaveLength(0)
    }
  )

  test(
    'API-ACCOUNT-DELETE-018: post-window purge hard-deletes the user row-level access grants (GDPR Art. 17)',
    { tag: ['@spec', '@domain:api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: an app with row-level scoping enabled, so `system.user_access`
      // exists and the grant route is live. Like `comment_read_state`, its
      // `user_id` is documented as "FK in spirit" — a bare TEXT column with no
      // foreign key on either dialect — so the erasure names it itself.
      await startServerWithSchema({
        name: 'account-delete-purge-user-access-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          scopeTables: ['projects'],
          roles: [{ name: 'collaborator', description: 'Scoped collaborator', level: 20 }],
        },
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })

      // GIVEN: an operator who issues the grant
      const operator = await createAuthenticatedAdmin({
        email: 'user-access-operator@example.com',
        password: 'DeletePassword123!',
        name: 'Access Operator',
      })

      // GIVEN: the erasure subject holds a grant, issued through the real route
      const auth = await createAuthenticatedUser({
        email: 'user-access-subject@example.com',
        password: 'DeletePassword123!',
        name: 'Granted Subject',
      })
      // Creating the subject signed the session IN as the subject (Better Auth
      // `autoSignIn`), so the operator declared above must be re-established
      // before the grant is issued — minting a `user_access` grant is
      // admin-only (APP-TABLES-USERACCESS-009). Same shape as
      // API-ACCOUNT-DELETE-COVERAGE-REGRESSION further down this file, which
      // already re-signs-in as the admin before its own grant POST.
      await signIn({
        email: 'user-access-operator@example.com',
        password: 'DeletePassword123!',
      })
      // The grant names real projects: a record id no project carries is refused
      // (APP-TABLES-USERACCESS-027)
      await executeQuery(
        "INSERT INTO projects (id, title) VALUES ('1', 'Harbour refit'), ('2', 'Quayside lighting')"
      )
      const grantResponse = await request.post('/api/tables/user_access/records', {
        headers: { 'Content-Type': 'application/json' },
        data: {
          user_id: auth.user.id,
          table_slug: 'projects',
          record_ids: ['1', '2'],
          role: 'collaborator',
        },
      })
      expect(grantResponse.status()).toBe(201)

      // GIVEN: the grant really landed. Positive control — the route 404s when
      // `scopeTables` is unset, which would make the assertion below vacuous.
      const before = await executeQuery('SELECT id FROM system.user_access WHERE user_id = $1', [
        auth.user.id,
      ])
      expect(before.rows).toHaveLength(1)

      // GIVEN: the subject scheduled deletion and the grace window is collapsed.
      // The session is the operator's since the grant was issued, so the subject
      // signs back in: the scheduled door erases the CALLER, and the operator is
      // the app's only admin, whom the last-admin rail keeps.
      await signIn({ email: 'user-access-subject@example.com', password: 'DeletePassword123!' })
      const scheduleResponse = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduleResponse.status()).toBe(202)
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
        [auth.user.id]
      )

      // WHEN: the purge job runs
      const purgeResponse = await request.post('/api/account/purge-due', {
        headers: purgeTriggerHeaders,
      })
      expect(purgeResponse.status()).toBe(200)

      // THEN: no grant carries the erased identifier
      const granted = await executeQuery('SELECT id FROM system.user_access WHERE user_id = $1', [
        auth.user.id,
      ])
      expect(granted.rows).toHaveLength(0)

      // AND: matching on the scope, not on the user column — a null-ifying
      // implementation would leave this row findable.
      const orphaned = await executeQuery(
        `SELECT id FROM system.user_access WHERE table_slug = 'projects' AND user_id IS NULL`
      )
      expect(orphaned.rows).toHaveLength(0)

      // AND: erasure does not over-delete — the operator's own account, which
      // issued the grant, is untouched
      const operatorRows = await executeQuery('SELECT id FROM auth.user WHERE id = $1', [
        operator.user.id,
      ])
      expect(operatorRows.rows).toHaveLength(1)
    }
  )

  // ==========================================================================
  // Columns that name the user on a row belonging to SOMEBODY ELSE, plus the
  // purge's own audit entry (API-ACCOUNT-DELETE-019 .. -022).
  //
  // The rows of -015..-018 are wholly the erased user's own, so the answer is
  // always "delete the row". Here deleting is the wrong answer for two of them
  // and the only available answer for the third, so each carries its reasoning.
  // ==========================================================================

  test(
    'API-ACCOUNT-DELETE-019: post-window purge sheds the erased issuer from grants it leaves standing (GDPR Art. 17)',
    { tag: ['@spec', '@domain:api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: an app with row-level scoping, so `system.user_access` exists.
      // -018 covers `user_access.user_id` — the GRANTEE, whose row is entirely
      // theirs and is deleted. This spec covers `created_by` — the ISSUER, a
      // second bare TEXT column with no foreign key on either dialect, recording
      // WHO handed the grant out. The two are not the same shape: the issuer's
      // row is a third party's live authorization, so erasing it would revoke a
      // bystander's access in the name of the issuer's privacy. The identifier
      // is shed and the grant stands — the same call `record_comments.moderated_by`
      // already makes for moderating somebody else's comment.
      await startServerWithSchema({
        name: 'account-delete-purge-grant-issuer-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          scopeTables: ['projects'],
          roles: [{ name: 'collaborator', description: 'Scoped collaborator', level: 20 }],
        },
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })

      // GIVEN: the bystander who will HOLD the grant and must keep it
      const bystander = await createAuthenticatedUser({
        email: 'grant-issuer-bystander@example.com',
        password: 'DeletePassword123!',
        name: 'Grant Holder',
      })

      // GIVEN: the erasure subject, who ISSUES that grant. The route stamps
      // `created_by` from the caller's session, so issuing it as the subject is
      // what puts their identifier on somebody else's row.
      //
      // The issuer is an ADMIN because minting a `user_access` grant is an
      // admin-only action (APP-TABLES-USERACCESS-009) — a grant issued by a
      // non-admin is not a state the product can reach, so seeding one that way
      // would be testing the shedding of an identifier that could never have
      // been stamped. Nothing else about the scenario changes: the issuer is
      // still the erasure subject, and `created_by` is still theirs.
      //
      // A second admin stays, so the subject is not the last admin who can sign
      // in — the scheduled door refuses that one (API-ACCOUNT-IMMEDIATE-DELETE-013).
      await createAuthenticatedAdmin({
        email: 'grant-issuer-keeper@example.com',
        password: 'DeletePassword123!',
        name: 'Remaining Admin',
      })
      const auth = await createAuthenticatedAdmin({
        email: 'grant-issuer-subject@example.com',
        password: 'DeletePassword123!',
        name: 'Grant Issuer',
      })
      // The grant names real projects: a record id no project carries is refused
      // (APP-TABLES-USERACCESS-027)
      await executeQuery(
        "INSERT INTO projects (id, title) VALUES ('1', 'Harbour refit'), ('2', 'Quayside lighting')"
      )
      const grantResponse = await request.post('/api/tables/user_access/records', {
        headers: { 'Content-Type': 'application/json' },
        data: {
          user_id: bystander.user.id,
          table_slug: 'projects',
          record_ids: ['1', '2'],
          role: 'collaborator',
        },
      })
      expect(grantResponse.status()).toBe(201)

      // GIVEN: the issuer stamp really landed. Positive control — if the route
      // ever stopped recording `created_by`, every assertion below would pass
      // against a column that was already NULL.
      const before = await executeQuery('SELECT id FROM system.user_access WHERE created_by = $1', [
        auth.user.id,
      ])
      expect(before.rows).toHaveLength(1)

      // GIVEN: the subject scheduled deletion and the grace window is collapsed
      const scheduleResponse = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduleResponse.status()).toBe(202)
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
        [auth.user.id]
      )

      // WHEN: the purge job runs
      const purgeResponse = await request.post('/api/account/purge-due', {
        headers: purgeTriggerHeaders,
      })
      expect(purgeResponse.status()).toBe(200)

      // THEN: no grant carries the erased issuer's identifier any more
      const issued = await executeQuery('SELECT id FROM system.user_access WHERE created_by = $1', [
        auth.user.id,
      ])
      expect(issued.rows).toHaveLength(0)

      // AND: the grant itself SURVIVES, matched on the grantee and the scope —
      // never on the issuer column. This is the assertion that discriminates the
      // two candidate implementations: a `DELETE … WHERE created_by = userId`
      // would also satisfy the "0 rows" check above while silently revoking the
      // bystander's access, and it fails right here.
      const retained = await executeQuery(
        `SELECT created_by FROM system.user_access
         WHERE user_id = $1 AND table_slug = 'projects' AND role = 'collaborator'`,
        [bystander.user.id]
      )
      expect(retained.rows).toHaveLength(1)
      expect(retained.rows[0]?.['created_by']).toBeNull()
    }
  )

  test(
    'API-ACCOUNT-DELETE-020: post-window purge hard-deletes the erased user AI activity rows (GDPR Art. 17)',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, ai, executeQuery }) => {
      // GIVEN: an app whose records can be mutated through chat. Every chat turn
      // appends a `system.ai_activity_logs` row, and that table names the acting
      // person TWICE over, in two bare TEXT columns with no foreign key:
      //   - `user_email` — the address, written on mutation turns
      //   - `actor_name` — the raw USER ID on a plain turn (`ai/chat-routes.ts` uses
      //     `session?.userId`), the address on a mutation turn
      // Nothing cascades, so the erasure names both.
      await startServerWithSchema({
        name: 'account-delete-purge-ai-activity-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
          },
        ],
      })

      // GIVEN: a bystander whose own chat history must survive the erasure
      const bystander = await createAuthenticatedUser({
        email: 'ai-activity-bystander@example.com',
        password: 'DeletePassword123!',
        name: 'AI Bystander',
      })
      await ai.seedResponse('bystander', 'Nothing to change.')
      const bystanderTurn = await request.post('/api/ai/chat', {
        data: { message: 'bystander asks a question', sessionId: 'ai-activity-bystander' },
      })
      expect(bystanderTurn.status()).toBe(200)

      // GIVEN: the erasure subject, who leaves both row shapes behind — one
      // plain turn (identifier in `actor_name`) and one mutation turn
      // (identifier in `user_email`)
      const subjectEmail = 'ai-activity-subject@example.com'
      const auth = await createAuthenticatedUser({
        email: subjectEmail,
        password: 'DeletePassword123!',
        name: 'AI Subject',
      })
      await ai.seedResponse('subject asks', 'Here is an answer.')
      const plainTurn = await request.post('/api/ai/chat', {
        data: { message: 'subject asks a question', sessionId: 'ai-activity-subject' },
      })
      expect(plainTurn.status()).toBe(200)
      await ai.seedResponse(
        'create',
        JSON.stringify({
          actions: [{ type: 'create', table: 'contacts', data: { name: 'Chat Contact' } }],
        })
      )
      const mutationTurn = await request.post('/api/ai/chat', {
        data: {
          message: 'Create a new contact named "Chat Contact"',
          sessionId: 'ai-activity-subject',
        },
      })
      expect(mutationTurn.status()).toBe(200)

      // GIVEN: both row shapes really landed. Positive control — the chat route
      // logs best-effort (a persistence failure is swallowed), so without this
      // the post-purge counts could be zero because nothing was ever written.
      // TWO rows carry the raw user id: every turn appends an `ai.chat.message`
      // row keyed on `session?.userId`, mutation turns included, so the mutation
      // turn leaves both an id-keyed row and the email-keyed mutation row.
      const before = await executeQuery(
        `SELECT
           (SELECT count(*) FROM system.ai_activity_logs WHERE user_email = $1) AS by_email,
           (SELECT count(*) FROM system.ai_activity_logs WHERE actor_name = $2) AS by_actor_id`,
        [subjectEmail, auth.user.id]
      )
      expect(before.rows[0]).toMatchObject({ by_email: '1', by_actor_id: '2' })

      // GIVEN: the subject scheduled deletion and the grace window is collapsed
      const scheduleResponse = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduleResponse.status()).toBe(202)
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
        [auth.user.id]
      )

      // WHEN: the purge job runs
      const purgeResponse = await request.post('/api/account/purge-due', {
        headers: purgeTriggerHeaders,
      })
      expect(purgeResponse.status()).toBe(200)

      // THEN: the rows are GONE, matched on the ACTION and the target table —
      // never on an identifier column. Deletion is the only available shape
      // here, and this assertion is what proves it was taken: shedding would
      // leave this row findable. `actor_name` is NOT NULL, so there is nothing
      // to shed it to short of inventing a placeholder actor; and once the
      // person is removed, `('user', ?, 'ai.chat.mutation', 'contacts', T)` is
      // an assertion that somebody, at some point, did something — the same
      // "strip the user and nothing meaningful is left" shape as the read-state
      // watermark in -017.
      const purged = await executeQuery(
        `SELECT id FROM system.ai_activity_logs
         WHERE action = 'ai.chat.mutation' AND target_table = 'contacts'`
      )
      expect(purged.rows).toHaveLength(0)

      // AND: neither identifier column survives anywhere in the table
      const identifiers = await executeQuery(
        `SELECT id FROM system.ai_activity_logs WHERE user_email = $1 OR actor_name = $2`,
        [subjectEmail, auth.user.id]
      )
      expect(identifiers.rows).toHaveLength(0)

      // AND: erasure does not over-delete — the bystander's chat history stays
      const bystanderRows = await executeQuery(
        'SELECT id FROM system.ai_activity_logs WHERE actor_name = $1',
        [bystander.user.id]
      )
      expect(bystanderRows.rows).toHaveLength(1)
    }
  )

  test(
    'API-ACCOUNT-DELETE-021: post-window purge sheds the erased editor from records authored by others (GDPR Art. 17)',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a table carrying all three authorship stamps. `purgeAccount`
      // sweeps `created_by` by DELETING the record — correct, because a record
      // the user authored is their content. `updated_by` and `deleted_by` are
      // the opposite case: they stamp an act performed ON somebody else's
      // record, which by definition outlives the `created_by` sweep. Deleting it
      // would destroy another author's work in the name of the editor's privacy.
      // Neither column carries a foreign key, so nothing cascades and the erasure names them
      // itself.
      await startServerWithSchema({
        name: 'account-delete-purge-authorship-stamps-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'notes',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              { id: 2, name: 'created_by', type: 'created-by' },
              { id: 3, name: 'updated_by', type: 'updated-by' },
              { id: 4, name: 'deleted_by', type: 'deleted-by' },
              { id: 5, name: 'deleted_at', type: 'deleted-at' },
            ],
            permissions: {
              read: 'authenticated',
              create: 'authenticated',
              update: 'authenticated',
              delete: 'authenticated',
            },
          },
        ],
      })

      // GIVEN: a bystander who AUTHORS the note, so the record is not swept by
      // the `created_by` step and outlives the erasure subject
      const bystander = await createAuthenticatedUser({
        email: 'authorship-bystander@example.com',
        password: 'DeletePassword123!',
        name: 'Note Author',
      })
      const createResponse = await request.post('/api/tables/notes/records', {
        data: { fields: { title: 'Quarterly roadmap' } },
      })
      expect(createResponse.status()).toBe(201)
      const note = await createResponse.json()

      // GIVEN: the erasure subject edits and then soft-deletes that note, which
      // stamps both `updated_by` and `deleted_by` with their id
      const auth = await createAuthenticatedUser({
        email: 'authorship-subject@example.com',
        password: 'DeletePassword123!',
        name: 'Note Editor',
      })
      const updateResponse = await request.patch(`/api/tables/notes/records/${note.id}`, {
        data: { fields: { title: 'Quarterly roadmap (revised)' } },
      })
      expect(updateResponse.status()).toBe(200)
      const deleteResponse = await request.delete(`/api/tables/notes/records/${note.id}`)
      expect(deleteResponse.status()).toBe(204)

      // GIVEN: both stamps really landed, and the record is the bystander's.
      // Positive control — if the routes stopped stamping, the columns would
      // already be NULL and every assertion below would pass vacuously.
      const before = await executeQuery(
        'SELECT created_by, updated_by, deleted_by FROM notes WHERE id = $1',
        [note.id]
      )
      expect(before.rows[0]).toMatchObject({
        created_by: bystander.user.id,
        updated_by: auth.user.id,
        deleted_by: auth.user.id,
      })

      // GIVEN: the subject scheduled deletion and the grace window is collapsed
      const scheduleResponse = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduleResponse.status()).toBe(202)
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
        [auth.user.id]
      )

      // WHEN: the purge job runs
      const purgeResponse = await request.post('/api/account/purge-due', {
        headers: purgeTriggerHeaders,
      })
      expect(purgeResponse.status()).toBe(200)

      // THEN: no record anywhere still names the erased editor
      const stamped = await executeQuery(
        'SELECT id FROM notes WHERE updated_by = $1 OR deleted_by = $1',
        [auth.user.id]
      )
      expect(stamped.rows).toHaveLength(0)

      // AND: the bystander's note SURVIVES, matched on its TITLE — never on a
      // user column. This is the assertion that discriminates the two candidate
      // implementations: extending the `created_by` DELETE to cover these two
      // columns would satisfy the "0 rows" check above by destroying somebody
      // else's record, and it fails right here. The soft-delete state is kept
      // as it was: the note stays deleted, it is merely no longer attributed.
      const retained = await executeQuery(
        `SELECT created_by, updated_by, deleted_by, deleted_at
         FROM notes WHERE title = 'Quarterly roadmap (revised)'`
      )
      expect(retained.rows).toHaveLength(1)
      expect(retained.rows[0]?.['created_by']).toBe(bystander.user.id)
      expect(retained.rows[0]?.['updated_by']).toBeNull()
      expect(retained.rows[0]?.['deleted_by']).toBeNull()
      expect(retained.rows[0]?.['deleted_at']).not.toBeNull()
    }
  )

  test(
    'API-ACCOUNT-DELETE-022: the purge audit entry attributes the sweep to a non-human system actor',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: an authenticated user who scheduled deletion. The purge that
      // follows is executed by the scheduler — `POST /api/account/purge-due` is
      // gated by an internal token, not by any session — so nobody is logged in
      // when the `account.deletion.purged` entry is written.
      await startServerWithSchema({
        name: 'account-delete-purge-actor-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      const erasedEmail = 'purge-actor-subject@example.com'
      const auth = await createAuthenticatedUser({
        email: erasedEmail,
        password: 'DeletePassword123!',
        name: 'Purge Actor Subject',
      })

      const scheduleResponse = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduleResponse.status()).toBe(202)

      // GIVEN: the request itself was audited with the USER as actor — that is
      // where the human attribution belongs, and it is why the purge entry does
      // not need to repeat it. Positive control for the contrast below.
      const scheduled = await executeQuery(
        `SELECT actor_id, actor_type, actor_role FROM system.audit_log
         WHERE action = 'account.deletion.scheduled' AND actor_id = $1`,
        [auth.user.id]
      )
      expect(scheduled.rows).toHaveLength(1)
      expect(scheduled.rows[0]?.['actor_type']).toBe('user')

      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
        [auth.user.id]
      )

      // WHEN: the purge job runs
      const purgeResponse = await request.post('/api/account/purge-due', {
        headers: purgeTriggerHeaders,
      })
      expect(purgeResponse.status()).toBe(200)

      // THEN: the purge entry names a SYSTEM actor. `actorRoleSchema` documents
      // `system` as the non-human sentinel and says it is "never valid for a
      // `type: 'user'` actor"; `coerceHumanActorRole` calls the same pair
      // "asserting that a person is a background job". `type: 'user'` with `role: 'system'` is the
      // one combination the enum forbids.
      const purged = await executeQuery(
        `SELECT actor_id, actor_type, actor_role, actor_email, resource_type, resource_id, metadata
         FROM system.audit_log
         WHERE action = 'account.deletion.purged' AND metadata->>'erasedEmail' = $1`,
        [erasedEmail]
      )
      expect(purged.rows).toHaveLength(1)
      const entry = purged.rows[0]
      expect(entry?.['actor_type']).toBe('system')
      expect(entry?.['actor_role']).toBe('system')
      expect(entry?.['actor_id']).toBeNull()

      // AND: the erased address is not carried in the ACTOR block. A system
      // actor has no email, and `actor_email` is never cleared by erasure — so the metadata holds
      // the only copy the trail keeps, on purpose.
      expect(entry?.['actor_email']).toBeNull()

      // AND: the erased user is still fully identified — as the RESOURCE the
      // sweep acted upon, and in the metadata that answers "who was erased?"
      // after the FK null-ification (API-ACCOUNT-DELETE-010)
      expect(entry?.['resource_type']).toBe('user')
      expect(entry?.['resource_id']).toBe(auth.user.id)
      expect(entry?.['metadata'].erasedUserId).toBe(auth.user.id)
      expect(entry?.['metadata'].erasedEmail).toBe(erasedEmail)
    }
  )

  test(
    'API-ACCOUNT-DELETE-031: erasure removes the actor email address from every audit entry they made, and the entries stay on the trail',
    { tag: ['@spec', '@domain:api'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signUp,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: Two admins and a member. The departing admin changes the
      // member's role — an act the audit trail keeps — and then asks for their
      // own account to be erased, which is audited with them as actor too.
      await startServerWithSchema({
        name: 'account-delete-erased-actor-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin({
        email: 'remaining.admin@example.com',
        password: 'RemainingPass123!',
        name: 'Remaining Admin',
      })
      const member = await signUp({
        email: 'field.member@example.com',
        password: 'MemberPass123!',
        name: 'Field Member',
      })
      const erasedEmail = 'departing.admin@example.com'
      const departing = await createAuthenticatedAdmin({
        email: erasedEmail,
        password: 'DepartingPass123!',
        name: 'Departing Admin',
      })
      const roleChanged = await page.request.post('/api/auth/admin/set-role', {
        data: { userId: member.user.id, role: 'viewer' },
      })
      expect(roleChanged.status()).toBe(200)
      const scheduled = await page.request.post('/api/account/delete', {
        data: { confirm: true },
      })
      expect(scheduled.status()).toBe(202)

      // Positive control: before the erasure, both entries name the departing
      // admin by id AND by address — there is something for the erasure to shed
      const before = await executeQuery(
        `SELECT action FROM system.audit_log WHERE actor_id = $1 AND actor_email = $2 ORDER BY action`,
        [departing.user.id, erasedEmail]
      )
      expect(before.rows.map((row) => row.action)).toEqual([
        'account.deletion.scheduled',
        'user.role.changed',
      ])

      // WHEN: The grace window has passed and the erasure runs
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
        [departing.user.id]
      )
      const purged = await page.request.post('/api/account/purge-due', {
        headers: purgeTriggerHeaders,
      })
      expect(purged.status()).toBe(200)

      // THEN: The admin's acts are still on the trail, as acts: the role change
      // is read back with its actor's tier, and neither the id nor the address
      // of the person who made it
      await signIn({ email: 'remaining.admin@example.com', password: 'RemainingPass123!' })
      const read = await page.request.get('/api/admin/audit-log?action=user.role.changed')
      expect(read.status()).toBe(200)
      const entries = decodeOrThrow(auditLogListResponseSchema)(await read.json()).items
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({
        actor: { id: null, type: 'user', role: 'admin' },
        resource: { type: 'user', id: member.user.id },
        metadata: { previousRole: 'member', role: 'viewer' },
      })
      expect(entries[0]!.actor.email).toBeUndefined()

      // AND: The only entry that still holds the address is the proof that the
      // erasure happened — which keeps it on purpose, so "was this person
      // erased?" stays answerable (API-ACCOUNT-DELETE-010)
      const holdingAddress = await executeQuery(
        `SELECT action FROM system.audit_log
         WHERE actor_email = $1 OR COALESCE(metadata::text, '') LIKE '%' || $1 || '%'`,
        [erasedEmail]
      )
      expect(holdingAddress.rows.map((row) => row.action)).toEqual(['account.deletion.purged'])
    }
  )

  test(
    'API-ACCOUNT-DELETE-032: the sweep leaves a due admin in place when erasing them would leave no admin, and still erases the other due accounts',
    { tag: ['@spec', '@domain:api'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signUp,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: Two admins, Chloé and Élodie, and a member, Hugo, who asks to be erased
      await startServerWithSchema({
        name: 'account-delete-purge-last-admin-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      const chloe = await createAuthenticatedAdmin({
        email: 'chloe.durand@example.com',
        password: 'ChloePass123!',
        name: 'Chloé Durand',
      })
      const hugo = await signUp({
        email: 'hugo.lefebvre@example.com',
        password: 'HugoPass123!',
        name: 'Hugo Lefebvre',
      })
      expect(
        (await page.request.post('/api/account/delete', { data: { confirm: true } })).status()
      ).toBe(202)
      const elodie = await createAuthenticatedAdmin({
        email: 'elodie.bernard@example.com',
        password: 'ElodiePass123!',
        name: 'Élodie Bernard',
      })

      // GIVEN: Élodie schedules her erasure while Chloé is still an admin, so
      // scheduling is allowed
      expect(
        (await page.request.post('/api/account/delete', { data: { confirm: true } })).status()
      ).toBe(202)

      // GIVEN: During the grace period Chloé gives up her admin role
      await signIn({ email: 'chloe.durand@example.com', password: 'ChloePass123!' })
      const stepDown = await page.request.post('/api/auth/admin/set-role', {
        data: { userId: chloe.user.id, role: 'member' },
      })
      expect(stepDown.status()).toBe(200)

      // GIVEN: Both erasures fall due
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id IN ($1, $2)`,
        [elodie.user.id, hugo.user.id]
      )

      // WHEN: The purge job processes due accounts
      const purge = await page.request.post('/api/account/purge-due', {
        headers: purgeTriggerHeaders,
      })

      // THEN: Élodie is still there, still an admin, and still scheduled for erasure
      const elodieRows = await executeQuery(
        `SELECT role, "scheduledErasureAt" FROM auth.user WHERE id = $1`,
        [elodie.user.id]
      )
      expect(elodieRows.rows).toHaveLength(1)
      expect(elodieRows.rows[0].role).toBe('admin')
      expect(elodieRows.rows[0].scheduledErasureAt).not.toBeNull()

      // THEN: The sweep went on: Hugo, due in the same sweep, is erased, and
      // only he is counted
      expect(purge.status()).toBe(200)
      expect((await purge.json()).purgedCount).toBe(1)
      const hugoRows = await executeQuery('SELECT id FROM auth.user WHERE id = $1', [hugo.user.id])
      expect(hugoRows.rows).toHaveLength(0)
    }
  )

  test(
    'API-ACCOUNT-DELETE-033: a deferred erasure is recorded once on the audit trail, by the sweep, naming the account by its id alone',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, signIn, executeQuery }) => {
      // GIVEN: Two admins; Élodie schedules her erasure, then Chloé gives up
      // her admin role during the grace period
      await startServerWithSchema({
        name: 'account-delete-deferred-audit-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      const chloe = await createAuthenticatedAdmin({
        email: 'chloe.durand@example.com',
        password: 'ChloePass123!',
        name: 'Chloé Durand',
      })
      const elodieEmail = 'elodie.bernard@example.com'
      const elodie = await createAuthenticatedAdmin({
        email: elodieEmail,
        password: 'ElodiePass123!',
        name: 'Élodie Bernard',
      })
      expect(
        (await page.request.post('/api/account/delete', { data: { confirm: true } })).status()
      ).toBe(202)
      await signIn({ email: 'chloe.durand@example.com', password: 'ChloePass123!' })
      expect(
        (
          await page.request.post('/api/auth/admin/set-role', {
            data: { userId: chloe.user.id, role: 'member' },
          })
        ).status()
      ).toBe(200)
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
        [elodie.user.id]
      )

      // WHEN: Two sweeps run, an hour apart in production
      for (let sweep = 1; sweep <= 2; sweep++) {
        const purge = await page.request.post('/api/account/purge-due', {
          headers: purgeTriggerHeaders,
        })
        expect(purge.status()).toBe(200)
      }

      // THEN: Élodie is still there (both sweeps deferred her erasure)
      const elodieRows = await executeQuery('SELECT id FROM auth.user WHERE id = $1', [
        elodie.user.id,
      ])
      expect(elodieRows.rows).toHaveLength(1)

      // THEN: Exactly one deferral entry, written by the sweep, about her account
      const deferred = await executeQuery(
        `SELECT actor_id, actor_type, actor_role, actor_email, resource_type, resource_id,
                resource_name, severity, result, metadata
         FROM system.audit_log WHERE action = 'account.deletion.deferred'`
      )
      expect(deferred.rows).toHaveLength(1)
      const entry = deferred.rows[0]
      expect(entry.actor_id).toBeNull()
      expect(entry.actor_type).toBe('system')
      expect(entry.actor_role).toBe('system')
      expect(entry.resource_type).toBe('user')
      expect(entry.resource_id).toBe(elodie.user.id)
      expect(entry.severity).toBe('warning')
      expect(entry.result).toBe('failure')
      expect(entry.metadata).toEqual({ reason: 'last-admin' })

      // THEN: The entry names her by id alone — no address, no name
      expect(entry.actor_email).toBeNull()
      expect(entry.resource_name).toBeNull()
      expect(JSON.stringify(entry.metadata)).not.toContain(elodieEmail)
    }
  )

  test(
    'API-ACCOUNT-DELETE-034: a deferred erasure stays pending, and the first sweep after another admin exists erases the account',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, signIn, executeQuery }) => {
      // GIVEN: Élodie's erasure fell due after Chloé gave up her admin role,
      // and a first sweep left her in place
      await startServerWithSchema({
        name: 'account-delete-deferred-then-erased-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      const chloe = await createAuthenticatedAdmin({
        email: 'chloe.durand@example.com',
        password: 'ChloePass123!',
        name: 'Chloé Durand',
      })
      const elodieEmail = 'elodie.bernard@example.com'
      const elodie = await createAuthenticatedAdmin({
        email: elodieEmail,
        password: 'ElodiePass123!',
        name: 'Élodie Bernard',
      })
      expect(
        (await page.request.post('/api/account/delete', { data: { confirm: true } })).status()
      ).toBe(202)
      await signIn({ email: 'chloe.durand@example.com', password: 'ChloePass123!' })
      expect(
        (
          await page.request.post('/api/auth/admin/set-role', {
            data: { userId: chloe.user.id, role: 'member' },
          })
        ).status()
      ).toBe(200)
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
        [elodie.user.id]
      )
      const firstSweep = await page.request.post('/api/account/purge-due', {
        headers: purgeTriggerHeaders,
      })
      expect(firstSweep.status()).toBe(200)
      expect(
        (await executeQuery('SELECT id FROM auth.user WHERE id = $1', [elodie.user.id])).rows
      ).toHaveLength(1)

      // THEN: Élodie can still sign in and still sees her erasure pending
      await signIn({ email: elodieEmail, password: 'ElodiePass123!' })
      const pending = await page.request.get('/api/account/pending-erasure')
      expect(pending.status()).toBe(200)
      expect((await pending.json()).items).toHaveLength(1)

      // WHEN: She gives the admin role back to Chloé, and the next sweep runs
      expect(
        (
          await page.request.post('/api/auth/admin/set-role', {
            data: { userId: chloe.user.id, role: 'admin' },
          })
        ).status()
      ).toBe(200)
      const nextSweep = await page.request.post('/api/account/purge-due', {
        headers: purgeTriggerHeaders,
      })

      // THEN: Her erasure goes through, and Chloé remains an admin
      expect(nextSweep.status()).toBe(200)
      expect((await nextSweep.json()).purgedCount).toBe(1)
      expect(
        (await executeQuery('SELECT id FROM auth.user WHERE id = $1', [elodie.user.id])).rows
      ).toHaveLength(0)
      const chloeRole = await executeQuery('SELECT role FROM auth.user WHERE id = $1', [
        chloe.user.id,
      ])
      expect(chloeRole.rows[0].role).toBe('admin')

      // THEN: The erasure is recorded as usual
      const purged = await executeQuery(
        `SELECT action FROM system.audit_log
         WHERE action = 'account.deletion.purged' AND metadata->>'erasedEmail' = $1`,
        [elodieEmail]
      )
      expect(purged.rows).toHaveLength(1)
    }
  )

  test(
    'API-ACCOUNT-DELETE-075: an administrator removing an account erases it at once as fully as the person’s own erasure: her authored records go, a colleague’s stay, and the trail records the erasure',
    { tag: ['@spec', '@domain:api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: a studio where Mia and her administrator Hugo each wrote a project
      await startServerWithSchema({
        name: 'studio-projects',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              { id: 2, name: 'created_by', type: 'created-by' },
            ],
          },
        ],
      })
      const { user: hugo } = await createAuthenticatedAdmin({
        email: 'hugo.bernard@studio.example',
        password: 'DeletePassword123!',
        name: 'Hugo Bernard',
      })
      const hugos = await request.post('/api/tables/1/records', {
        data: { fields: { title: 'Rebrand of the bakery' } },
      })
      expect(hugos.status()).toBe(201)
      const miaEmail = 'mia.laurent@studio.example'
      const { user: mia } = await createAuthenticatedUser({
        email: miaEmail,
        password: 'DeletePassword123!',
        name: 'Mia Laurent',
      })
      const mias = await request.post('/api/tables/1/records', {
        data: { fields: { title: 'Mia’s private moodboard' } },
      })
      expect(mias.status()).toBe(201)

      // WHEN: Hugo removes Mia's account
      await signIn({ email: 'hugo.bernard@studio.example', password: 'DeletePassword123!' })
      const removed = await request.post('/api/auth/admin/remove-user', {
        data: { userId: mia.id },
      })
      expect(removed.status()).toBe(200)

      // THEN: her account and her authored project are gone at once
      const account = await executeQuery('SELECT id FROM auth.user WHERE id = $1', [mia.id])
      expect(account.rows).toHaveLength(0)
      const herProjects = await executeQuery('SELECT id FROM projects WHERE created_by = $1', [
        mia.id,
      ])
      expect(herProjects.rows).toHaveLength(0)

      // AND: Hugo's project stays
      const hisProjects = await executeQuery('SELECT title FROM projects WHERE created_by = $1', [
        hugo.id,
      ])
      expect(hisProjects.rows).toEqual([{ title: 'Rebrand of the bakery' }])

      // AND: the trail records the erasure of her address
      const events = await executeQuery(
        `SELECT action FROM system.audit_log WHERE action = $1 AND metadata->>'erasedEmail' = $2`,
        ['account.deletion.purged', miaEmail]
      )
      expect(events.rows).toHaveLength(1)
    }
  )

  test(
    'API-ACCOUNT-DELETE-079: an API key cannot schedule its owner’s erasure, and once she schedules it herself none of her keys opens the API',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, playwright, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Mia, with an API key her reporting script uses
      const server = await startServerWithSchema({
        name: 'studio-projects',
        auth: { strategies: [{ type: 'emailAndPassword' }], apiKeys: true },
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
            permissions: { read: 'authenticated', create: 'authenticated' },
          },
        ],
      })
      const { user: mia } = await createAuthenticatedUser({
        email: 'mia.laurent@studio.example',
        password: 'DeletePassword123!',
        name: 'Mia Laurent',
      })
      const minted = await page.request.post('/api/auth/api-key/create', {
        data: { name: 'Weekly report' },
      })
      expect(minted.status()).toBe(200)
      const { key } = (await minted.json()) as { key: string }
      const script = await playwright.request.newContext({ baseURL: server.url })
      try {
        const keyed = { 'x-api-key': key }
        expect((await script.get('/api/tables/1/records', { headers: keyed })).status()).toBe(200)

        // WHEN: the script asks to erase her account with the key
        const byKey = await script.post('/api/account/delete', {
          headers: keyed,
          data: { confirm: true },
        })

        // THEN: it is answered 404 and nothing is scheduled
        expect(byKey.status()).toBe(404)
        const unscheduled = await executeQuery(
          'SELECT "scheduledErasureAt" AS at FROM auth.user WHERE id = $1',
          [mia.id]
        )
        expect(unscheduled.rows[0]?.at ?? null).toBeNull()

        // WHEN: Mia schedules her erasure herself, signed in
        const bySession = await page.request.post('/api/account/delete', {
          data: { confirm: true },
        })
        expect(bySession.status()).toBe(202)

        // THEN: her key no longer opens the API, as her sessions no longer do
        expect((await script.get('/api/tables/1/records', { headers: keyed })).status()).toBe(401)
      } finally {
        await script.dispose()
      }
    }
  )

  // ============================================================================
  // @regression test - ONE comprehensive workflow covering all behaviors
  // ============================================================================

  test(
    'API-ACCOUNT-ACCOUNT-DELETION-REGRESSION: end user can schedule, cancel, re-schedule, and be hard-purged',
    { tag: ['@regression', '@domain:api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      signIn,
      executeQuery,
      signOut,
      createAuthenticatedAdmin,
      ai,
      page,
      signUp,
      playwright,
    }) => {
      // Many boots: one per story whose config differs.
      test.setTimeout(300_000)

      // GIVEN: An app with an authorship-tracking table and an authenticated user
      await startServerWithSchema({
        name: 'account-delete-regression-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              { id: 2, name: 'created_by', type: 'created-by' },
            ],
          },
        ],
      })

      await test.step('API-ACCOUNT-DELETE-008: unauthenticated request is rejected 401', async () => {
        const response = await request.post('/api/account/delete', {
          headers: { 'Content-Type': 'application/json' },
          data: { confirm: true },
        })
        expect(response.status()).toBe(401)
      })

      const auth = await createAuthenticatedUser({
        email: 'regression-delete@example.com',
        password: 'DeletePassword123!',
        name: 'Regression Delete Subject',
      })

      // GIVEN: The user authored a record
      await request.post('/api/tables/1/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Erasure Target' } },
      })

      // GIVEN: The user also authored comments on record 2, which is not hers and so
      // is not deleted with her account (a live one and an already soft-deleted one):
      // both must be physically purged on erasure.
      await executeQuery(
        `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content, created_at, updated_at)
         VALUES ('cmt_reg_live', '2', '1', $1, 'Live comment by erased user', NOW(), NOW()),
                ('cmt_reg_soft', '2', '1', $1, 'Soft-deleted comment by erased user', NOW(), NOW())`,
        [auth.user.id]
      )
      await executeQuery(
        `UPDATE system.record_comments SET deleted_at = NOW() WHERE id = 'cmt_reg_soft'`
      )

      // GIVEN: As a guest she left comments under her address, one typed in another
      // case and one since soft-deleted; another guest left one and replied to hers.
      // They are on record 2 too: a record erased with her account takes every comment on it.
      await executeQuery(
        `INSERT INTO system.record_comments (id, record_id, table_id, guest_name, guest_email, content, parent_id, created_at, updated_at)
         VALUES ('cmt_guest_hers', '2', '1', 'Regression', 'regression-delete@example.com', 'Guest comment by erased user', NULL, NOW(), NOW()),
                ('cmt_guest_case', '2', '1', 'R. Delete', 'Regression-Delete@Example.com', 'Guest comment typed in capitals', NULL, NOW(), NOW()),
                ('cmt_guest_soft', '2', '1', 'Regression', 'regression-delete@example.com', 'Soft-deleted guest comment', NULL, NOW(), NOW()),
                ('cmt_guest_other', '2', '1', 'Théo Marchand', 'theo.marchand@example.org', 'Another guest comment', NULL, NOW(), NOW()),
                ('cmt_guest_reply', '2', '1', 'Théo Marchand', 'theo.marchand@example.org', 'A reply to her', 'cmt_guest_hers', NOW(), NOW())`
      )
      await executeQuery(
        `UPDATE system.record_comments SET deleted_at = NOW() WHERE id = 'cmt_guest_soft'`
      )

      await test.step('API-ACCOUNT-DELETE-001: empty body is rejected 400', async () => {
        const response = await request.post('/api/account/delete', {
          headers: { 'Content-Type': 'application/json' },
          data: {},
        })
        expect(response.status()).toBe(400)
      })

      await test.step('API-ACCOUNT-DELETE-009: cross-account path is rejected 404', async () => {
        const guessedUserId = randomBytes(32).toString('hex')
        const response = await request.post(`/api/account/${guessedUserId}/delete`, {
          headers: { 'Content-Type': 'application/json' },
          data: { confirm: true },
        })
        expect(response.status()).toBe(404)
      })

      await test.step('API-ACCOUNT-DELETE-002: confirm schedules erasure (202 + 7-day grace period)', async () => {
        const response = await request.post('/api/account/delete', {
          headers: { 'Content-Type': 'application/json' },
          data: { confirm: true },
        })
        expect(response.status()).toBe(202)
        const body = await response.json()
        expect(body.status).toBe('scheduled')
        expect(body.gracePeriodDays).toBe(7)
      })

      await test.step('API-ACCOUNT-DELETE-003: scheduling revokes all of the caller sessions', async () => {
        const sessions = await executeQuery('SELECT id FROM auth.session WHERE user_id = $1', [
          auth.user.id,
        ])
        expect(sessions.rows).toHaveLength(0)
      })

      await test.step('API-ACCOUNT-DELETE-004: scheduling appended an account.deletion.scheduled audit event', async () => {
        // The schedule step above wrote the event; verify it landed with the
        // caller as actor and the 7-day grace metadata.
        const events = await executeQuery(
          `SELECT action, actor_id, metadata FROM system.audit_log
           WHERE action = $1 AND actor_id = $2`,
          ['account.deletion.scheduled', auth.user.id]
        )
        expect(events.rows.length).toBeGreaterThanOrEqual(1)
        const event = events.rows[events.rows.length - 1]
        expect(event.metadata.gracePeriodDays).toBe(7)
      })

      await test.step('API-ACCOUNT-DELETE-005: cancel within the grace window clears the schedule', async () => {
        // Session was revoked by scheduling — sign back in to cancel
        await signIn({
          email: 'regression-delete@example.com',
          password: 'DeletePassword123!',
        })
        const response = await request.post('/api/account/delete', {
          headers: { 'Content-Type': 'application/json' },
          data: { cancel: true },
        })
        expect(response.status()).toBe(200)
        expect((await response.json()).status).toBe('cancelled')

        const userRow = await executeQuery(
          'SELECT "scheduledErasureAt" FROM auth.user WHERE id = $1',
          [auth.user.id]
        )
        expect(userRow.rows[0].scheduledErasureAt).toBeNull()
      })

      await test.step('Re-schedule then purge hard-deletes all personal data (covers API-ACCOUNT-DELETE-006, API-ACCOUNT-DELETE-007, API-ACCOUNT-DELETE-011, API-ACCOUNT-DELETE-012)', async () => {
        // Re-schedule the erasure
        const reschedule = await request.post('/api/account/delete', {
          headers: { 'Content-Type': 'application/json' },
          data: { confirm: true },
        })
        expect(reschedule.status()).toBe(202)

        // Collapse the grace window
        await executeQuery(
          `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
          [auth.user.id]
        )

        // API-ACCOUNT-DELETE-012: the destructive purge trigger rejects a
        // request that lacks the internal scheduler token (404, anti-enum).
        const ungatedPurge = await request.post('/api/account/purge-due')
        expect(ungatedPurge.status()).toBe(404)
        const survives = await executeQuery('SELECT id FROM auth.user WHERE id = $1', [
          auth.user.id,
        ])
        expect(survives.rows).toHaveLength(1)

        // Run the purge job with the internal scheduler token
        const purge = await request.post('/api/account/purge-due', {
          headers: purgeTriggerHeaders,
        })
        expect(purge.status()).toBe(200)

        // API-ACCOUNT-DELETE-006: the purge hard-deletes the auth.user row
        // (physical row removal, not a soft-delete tombstone).
        const userRows = await executeQuery('SELECT id FROM auth.user WHERE id = $1', [
          auth.user.id,
        ])
        expect(userRows.rows).toHaveLength(0)

        // API-ACCOUNT-DELETE-007: the purge hard-deletes auth.session +
        // auth.account rows and every record the user authored.
        const sessionRows = await executeQuery('SELECT id FROM auth.session WHERE user_id = $1', [
          auth.user.id,
        ])
        expect(sessionRows.rows).toHaveLength(0)

        const accountRows = await executeQuery('SELECT id FROM auth.account WHERE user_id = $1', [
          auth.user.id,
        ])
        expect(accountRows.rows).toHaveLength(0)

        const recordRows = await executeQuery('SELECT id FROM projects WHERE created_by = $1', [
          auth.user.id,
        ])
        expect(recordRows.rows).toHaveLength(0)

        // API-ACCOUNT-DELETE-011: verification rows for the user are purged too
        const verificationRows = await executeQuery(
          'SELECT id FROM auth.verification WHERE identifier = $1',
          ['regression-delete@example.com']
        )
        expect(verificationRows.rows).toHaveLength(0)
      })

      await test.step('API-ACCOUNT-DELETE-013: post-window purge hard-deleted the user comments (GDPR Art. 17)', async () => {
        // Both the live and the soft-deleted comment authored by the erased
        // user must be physically gone — FK ON DELETE CASCADE removes them when
        // the auth.user row is hard-deleted, leaving no tombstone or content.
        const comments = await executeQuery(
          'SELECT id FROM system.record_comments WHERE user_id = $1',
          [auth.user.id]
        )
        expect(comments.rows).toHaveLength(0)
        const remaining = await executeQuery(
          "SELECT id FROM system.record_comments WHERE id IN ('cmt_reg_live', 'cmt_reg_soft')"
        )
        expect(remaining.rows).toHaveLength(0)
      })

      await test.step('API-ACCOUNT-DELETE-074: post-window purge hard-deleted her guest comments in any case, and kept another guest’s, a reply to hers included', async () => {
        const hers = await executeQuery(
          `SELECT id FROM system.record_comments
           WHERE lower(guest_email) = 'regression-delete@example.com'
              OR id IN ('cmt_guest_hers', 'cmt_guest_case', 'cmt_guest_soft')`
        )
        expect(hers.rows).toHaveLength(0)
        const others = await executeQuery(
          `SELECT id, guest_name, content FROM system.record_comments
           WHERE guest_email = 'theo.marchand@example.org' ORDER BY id`
        )
        expect(others.rows).toEqual([
          { id: 'cmt_guest_other', guest_name: 'Théo Marchand', content: 'Another guest comment' },
          { id: 'cmt_guest_reply', guest_name: 'Théo Marchand', content: 'A reply to her' },
        ])
      })

      await test.step('API-ACCOUNT-DELETE-010: post-window purge wrote an account.deletion.purged audit event that outlived the erased user row', async () => {
        // The auth.user row is gone (asserted in the prior step) — but the
        // canonical audit event for the erasure itself must survive (Art. 17
        // forbids retaining personal data on the user row; the audit trail of
        // the erasure event is a separate compliance record). The audit_log
        // FK ON DELETE SET NULL null-ifies actor_id when the parent user is
        // hard-deleted, so we query by metadata->>'erasedEmail' rather than
        // by actor_id.
        const events = await executeQuery(
          `SELECT action, actor_id, metadata FROM system.audit_log
           WHERE action = $1 AND metadata->>'erasedEmail' = $2`,
          ['account.deletion.purged', 'regression-delete@example.com']
        )
        expect(events.rows).toHaveLength(1)
        const event = events.rows[0]
        expect(event.actor_id).toBeNull()
        expect(event.metadata.erasedEmail).toBe('regression-delete@example.com')
      })

      await test.step('API-ACCOUNT-DELETE-SQLITE-001: scheduling writes an audit_log row with object metadata under SQLite', async () => {
        // Own boot for the SQLite lane, and deliberately last — the HTTP
        // contract is dialect-agnostic, but the audit write goes through the
        // SQLite JSON column, which is the part that can regress.
        await startServerWithSchema(
          {
            name: 'sqlite-account-delete-regression',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
          },
          { databaseEngine: 'sqlite' }
        )
        const sqliteActor = await createAuthenticatedUser({
          email: 'sqlite-deletion@example.com',
          password: 'DeletePassword123!',
          name: 'SQLite Deletion Subject',
        })

        const response = await request.post('/api/account/delete', {
          headers: { 'Content-Type': 'application/json' },
          data: { confirm: true },
        })
        expect(response.status()).toBe(202)
        const body = await response.json()
        expect(body.status).toBe('scheduled')
        expect(body.gracePeriodDays).toBe(7)

        // The fixture's SQLite path does not rewrite Postgres positional
        // params, and both values below are test-controlled.
        const actorId = sqliteActor.user.id.replace(/'/g, "''")
        const events = await executeQuery(
          `SELECT action, actor_id, metadata FROM system_audit_log
             WHERE action = 'account.deletion.scheduled' AND actor_id = '${actorId}'
             ORDER BY created_at DESC`
        )
        expect(events.rows).toHaveLength(1)
        expect(events.rows[0].actor_id).toBe(sqliteActor.user.id)

        const raw = events.rows[0].metadata
        const metadata = typeof raw === 'string' ? JSON.parse(raw) : raw
        expect(metadata).toMatchObject({ gracePeriodDays: 7 })
        // Tying the stored value back to the HTTP response is what proves the
        // JSON payload survived the SQLite write rather than being truncated.
        expect(metadata.scheduledErasureAt).toBe(body.scheduledErasureAt)
      })

      // ── Story: API-ACCOUNT-DELETE-SUBMISSIONS-REGRESSION ──
      {
        const { anonymousMessage, bystander, auth, subjectMessage } =
          await test.step('API-ACCOUNT-DELETE-SUBMISSIONS-REGRESSION: erasure leaves no form submission belonging to the erased user', async () => {
            // GIVEN: an app with a public ledger-backed form
            await startServerWithSchema(
              {
                name: 'account-delete-submissions-regression-app',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                forms: [
                  {
                    id: 1,
                    name: 'support-request',
                    title: 'Support Request',
                    submitTo: { storeSubmission: true },
                    fields: [
                      {
                        kind: 'standalone',
                        name: 'message',
                        inputType: 'long-text',
                        required: true,
                      },
                    ],
                  },
                ],
              },
              { freshDatabase: true }
            )

            // GIVEN: an anonymous submission and a bystander submission that must both survive
            const anonymousMessage = 'Anonymous visitor cannot reset their password.'
            const anonymous = await request.post('/api/forms/support-request/submissions', {
              data: { message: anonymousMessage },
            })
            expect(anonymous.status()).toBe(201)

            const bystander = await createAuthenticatedUser({
              email: 'regression-submissions-bystander@example.com',
              password: 'DeletePassword123!',
              name: 'Bystander Submitter',
            })
            const bystanderSubmission = await request.post(
              '/api/forms/support-request/submissions',
              {
                data: { message: 'Bystander needs a copy of last month invoice.' },
              }
            )
            expect(bystanderSubmission.status()).toBe(201)
            await signOut()

            // GIVEN: the erasure subject discloses personal details through the form
            const auth = await createAuthenticatedUser({
              email: 'regression-submissions-subject@example.com',
              password: 'DeletePassword123!',
              name: 'Erasure Subject',
            })
            const subjectMessage =
              'My home address on the invoice is 12 Rue des Parapluies Bavards, Nantes.'
            const subjectSubmission = await request.post('/api/forms/support-request/submissions', {
              data: { message: subjectMessage },
            })
            expect(subjectSubmission.status()).toBe(201)

            // GIVEN: the row really landed attributed to the subject (positive control)
            const seeded = await executeQuery(
              'SELECT id FROM system.form_submissions WHERE submitter_user_id = $1',
              [auth.user.id]
            )
            expect(seeded.rows).toHaveLength(1)

            // GIVEN: erasure is scheduled and the grace window is collapsed
            const scheduleResponse = await request.post('/api/account/delete', {
              headers: { 'Content-Type': 'application/json' },
              data: { confirm: true },
            })
            expect(scheduleResponse.status()).toBe(202)
            await executeQuery(
              `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
              [auth.user.id]
            )

            const purgeResponse = await request.post('/api/account/purge-due', {
              headers: purgeTriggerHeaders,
            })
            expect(purgeResponse.status()).toBe(200)
            return { anonymousMessage, bystander, auth, subjectMessage }
          })

        await test.step('API-ACCOUNT-DELETE-014: purge hard-deletes the erased user submissions', async () => {
          // No `deleted_at IS NULL` filter — a soft-delete tombstone still counts here
          const attributed = await executeQuery(
            'SELECT id, deleted_at FROM system.form_submissions WHERE submitter_user_id = $1',
            [auth.user.id]
          )
          expect(attributed.rows).toHaveLength(0)

          // Matching on the body, not the identifier column: this is what
          // separates a real hard delete from merely null-ifying the submitter
          const orphanedBodies = await executeQuery(
            `SELECT id FROM system.form_submissions WHERE data->>'message' = $1`,
            [subjectMessage]
          )
          expect(orphanedBodies.rows).toHaveLength(0)

          // Erasure does not over-delete: the bystander and the ownerless row stay
          const bystanderRows = await executeQuery(
            'SELECT id FROM system.form_submissions WHERE submitter_user_id = $1',
            [bystander.user.id]
          )
          expect(bystanderRows.rows).toHaveLength(1)
          const anonymousRows = await executeQuery(
            `SELECT id FROM system.form_submissions
           WHERE submitter_user_id IS NULL AND data->>'message' = $1`,
            [anonymousMessage]
          )
          expect(anonymousRows.rows).toHaveLength(1)
        })
      }

      // ── Story: API-ACCOUNT-DELETE-COVERAGE-REGRESSION ──
      {
        // The operator's open events stream on the tickets, read by -061 after the purge.
        const streamText = () =>
          page.evaluate(() => (window as unknown as { streamText: string }).streamText)

        const { adminEmail, operator, subjectEmail, auth } =
          await test.step('API-ACCOUNT-DELETE-COVERAGE-REGRESSION: erasure leaves no trace of the user on any surface that references them', async () => {
            // GIVEN: one app exercising the four surfaces at once
            await startServerWithSchema(
              {
                name: 'account-delete-coverage-regression-app',
                auth: {
                  strategies: [{ type: 'emailAndPassword' }],
                  scopeTables: ['tickets'],
                  roles: [{ name: 'collaborator', description: 'Scoped collaborator', level: 20 }],
                },
                tables: [
                  {
                    id: 1,
                    name: 'tickets',
                    fields: [
                      { id: 1, name: 'title', type: 'single-line-text', required: true },
                      { id: 2, name: 'assigned_to', type: 'user' },
                      { id: 3, name: 'created_by', type: 'created-by' },
                    ],
                    comments: { readTracking: true },
                  },
                ],
              },
              { freshDatabase: true }
            )

            // GIVEN: an operator who authors the ticket and issues the grant
            const adminEmail = 'coverage-operator@example.com'
            const adminPassword = 'DeletePassword123!'
            const operator = await createAuthenticatedAdmin({
              email: adminEmail,
              password: adminPassword,
              name: 'Coverage Operator',
            })

            // GIVEN: the erasure subject, who then accumulates a footprint
            const subjectEmail = 'coverage-subject@example.com'
            const auth = await createAuthenticatedUser({
              email: subjectEmail,
              password: 'DeletePassword123!',
              name: 'Coverage Subject',
            })

            await executeQuery(
              `INSERT INTO tickets (id, title, created_by, assigned_to)
         VALUES (1, 'Migrate the billing portal', $1, $2)`,
              [operator.user.id, auth.user.id]
            )
            const markReadResponse = await request.post(
              '/api/tables/tickets/records/1/comments/read'
            )
            expect(markReadResponse.status()).toBe(200)

            const scheduleResponse = await request.post('/api/account/delete', {
              headers: { 'Content-Type': 'application/json' },
              data: { confirm: true },
            })
            expect(scheduleResponse.status()).toBe(202)
            await signOut()

            // GIVEN: the operator grants the subject row-level access and runs a
            // search, which lazily indexes the subject's email
            await signIn({ email: adminEmail, password: adminPassword })
            const grantResponse = await request.post('/api/tables/user_access/records', {
              headers: { 'Content-Type': 'application/json' },
              data: {
                user_id: auth.user.id,
                table_slug: 'tickets',
                record_ids: ['1'],
                role: 'collaborator',
              },
            })
            expect(grantResponse.status()).toBe(201)
            const searchResponse = await request.get(
              `/api/admin/search?q=${encodeURIComponent('coverage-subject')}`
            )
            expect(searchResponse.status()).toBe(200)

            // GIVEN: every footprint really landed. Positive controls — without them
            // each "0 rows" step below would pass against a surface never written to.
            const seeded = await executeQuery(
              `SELECT
           (SELECT count(*) FROM tickets WHERE assigned_to = $1) AS assignments,
           (SELECT count(*) FROM system.comment_read_state WHERE user_id = $1) AS read_state,
           (SELECT count(*) FROM system.user_access WHERE user_id = $1) AS grants,
           (SELECT count(*) FROM system._admin_search_index WHERE type = 'user' AND title = $2) AS indexed`,
              [auth.user.id, subjectEmail]
            )
            expect(seeded.rows[0]).toMatchObject({
              assignments: '1',
              read_state: '1',
              grants: '1',
              indexed: '1',
            })

            // GIVEN: the operator has the tickets open, listening to the table (-061)
            await page.goto('/')
            await page.evaluate(async () => {
              const sink = window as unknown as { streamText: string }
              sink.streamText = ''
              const response = await fetch('/api/tables/tickets/subscribe/sse', {
                headers: { Accept: 'text/event-stream' },
              })
              const reader = response.body!.getReader()
              const decoder = new TextDecoder()
              void (async () => {
                for (;;) {
                  const { value, done } = await reader.read()
                  if (done) return
                  sink.streamText += decoder.decode(value)
                }
              })()
            })
            await expect.poll(streamText).toContain('"type":"subscribed"')

            // WHEN: the grace window is collapsed and the purge job runs
            await executeQuery(
              `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
              [auth.user.id]
            )
            const purgeResponse = await request.post('/api/account/purge-due', {
              headers: purgeTriggerHeaders,
            })
            expect(purgeResponse.status()).toBe(200)
            return { adminEmail, operator, subjectEmail, auth }
          })

        await test.step('API-ACCOUNT-DELETE-061: the open tickets are told once to read again, and sent nothing naming the erased person', async () => {
          const frames = async () =>
            (await streamText())
              .split('\n')
              .filter((line) => line.startsWith('data:'))
              .map(
                (line) => JSON.parse(line.slice('data:'.length).trim()) as Record<string, unknown>
              )
          await expect
            .poll(async () =>
              (await frames()).filter(
                (frame) => frame['type'] === 'resync' && frame['table'] === 'tickets'
              )
            )
            .toHaveLength(1)
          expect((await frames()).filter((frame) => frame['type'] === 'change')).toEqual([])
          const received = await streamText()
          for (const trace of [auth.user.id, subjectEmail, 'Coverage Subject']) {
            expect(received).not.toContain(trace)
          }
          // Her next read shows the ticket without the erased assignee
          const list = await request.get('/api/tables/tickets/records')
          expect(list.status()).toBe(200)
          const records = (await list.json()) as {
            records: ReadonlyArray<{ fields: Record<string, unknown> }>
          }
          expect(records.records.map((record) => record.fields['title'])).toEqual([
            'Migrate the billing portal',
          ])
          expect(records.records[0]?.fields['assigned_to'] ?? null).toBeNull()
        })

        await test.step('API-ACCOUNT-DELETE-015: the sweep completed despite the user-field assignment', async () => {
          // The generated `type: 'user'` FK carries no referential action, so the erasure empties
          // the field first — every assertion below depends on it.
          const userRows = await executeQuery('SELECT id FROM auth.user WHERE email = $1', [
            subjectEmail,
          ])
          expect(userRows.rows).toHaveLength(0)

          // The operator's ticket survives with the assignment shed. The id is
          // matched as TEXT: `tickets` is named in `auth.scopeTables`, and a scope
          // table gets an implicit `{ type: 'text' }` primary key (Z-1/Z-2), so a
          // bare `id = 1` is `text = integer` and Postgres rejects the query
          // outright — before it can say anything about erasure.
          const tickets = await executeQuery(`SELECT assigned_to FROM tickets WHERE id = '1'`)
          expect(tickets.rows).toHaveLength(1)
          expect(tickets.rows[0]?.['assigned_to']).toBeNull()
        })

        await test.step('API-ACCOUNT-DELETE-016: the erased address is no longer operator-searchable', async () => {
          // Matching on the EMAIL, not the entity id — orphaning the row would
          // leave the address in the index
          const indexed = await executeQuery(
            `SELECT entity_id FROM system._admin_search_index WHERE title = $1`,
            [subjectEmail]
          )
          expect(indexed.rows).toHaveLength(0)

          // Erasure does not over-delete: the operator stays searchable
          const operatorIndexed = await executeQuery(
            `SELECT entity_id FROM system._admin_search_index WHERE type = 'user' AND title = $1`,
            [adminEmail]
          )
          expect(operatorIndexed.rows).toHaveLength(1)
        })

        await test.step('API-ACCOUNT-DELETE-017: the comment read-state watermark is gone', async () => {
          const readState = await executeQuery(
            `SELECT id FROM system.comment_read_state WHERE user_id = $1 OR record_id = '1'`,
            [auth.user.id]
          )
          expect(readState.rows).toHaveLength(0)
        })

        await test.step('API-ACCOUNT-DELETE-018: the row-level grant is gone', async () => {
          const grants = await executeQuery(
            `SELECT id FROM system.user_access WHERE user_id = $1 OR user_id IS NULL`,
            [auth.user.id]
          )
          expect(grants.rows).toHaveLength(0)

          // Erasure does not over-delete: the operator's account is untouched
          const operatorRows = await executeQuery('SELECT id FROM auth.user WHERE id = $1', [
            operator.user.id,
          ])
          expect(operatorRows.rows).toHaveLength(1)
        })
      }

      // ── Story: a person field that is part of a composite primary key

      await test.step('API-ACCOUNT-DELETE-060: purge erases an account named in a person field that is part of a composite primary key, deleting the records it names and keeping a colleague', async () => {
        // GIVEN: a project-membership table keyed by the project and the member
        // together. `member` is NOT declared `required`, but a primary-key column
        // cannot be empty, so the database holds it NOT NULL like a required one.
        await startServerWithSchema(
          {
            name: 'account-delete-purge-composite-key-member-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'project_members',
                primaryKey: { type: 'composite', fields: ['project', 'member'] },
                fields: [
                  { id: 1, name: 'project', type: 'single-line-text', required: true },
                  { id: 2, name: 'member', type: 'user' },
                  { id: 3, name: 'role_label', type: 'single-line-text' },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )

        // GIVEN: a colleague on the same project, who stays
        const colleague = await createAuthenticatedUser({
          email: 'composite-key-colleague@example.com',
          password: 'DeletePassword123!',
          name: 'Noor Colleague',
        })
        await signOut()

        // GIVEN: the erasure subject, a member of two projects
        const auth = await createAuthenticatedUser({
          email: 'composite-key-subject@example.com',
          password: 'DeletePassword123!',
          name: 'Iris Subject',
        })
        await executeQuery(
          `INSERT INTO project_members (project, member, role_label) VALUES
             ('Atlas roof survey', $1, 'Lead'),
             ('Harbour bridge audit', $1, 'Reviewer'),
             ('Atlas roof survey', $2, 'Surveyor')`,
          [auth.user.id, colleague.user.id]
        )

        // GIVEN: both of her memberships really landed (positive control)
        const before = await executeQuery('SELECT project FROM project_members WHERE member = $1', [
          auth.user.id,
        ])
        expect(before.rows).toHaveLength(2)

        // GIVEN: she scheduled her deletion and the grace window is collapsed
        const scheduleResponse = await request.post('/api/account/delete', {
          headers: { 'Content-Type': 'application/json' },
          data: { confirm: true },
        })
        expect(scheduleResponse.status()).toBe(202)
        await executeQuery(
          `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
          [auth.user.id]
        )

        // WHEN: the purge job runs
        const purgeResponse = await request.post('/api/account/purge-due', {
          headers: purgeTriggerHeaders,
        })

        // THEN: the sweep succeeds instead of being refused on the empty key column
        expect(purgeResponse.status(), await purgeResponse.text()).toBe(200)

        // AND: her account is gone
        const userRows = await executeQuery('SELECT id FROM auth.user WHERE email = $1', [
          'composite-key-subject@example.com',
        ])
        expect(userRows.rows).toHaveLength(0)

        // AND: both of her membership records are deleted, not kept with the member emptied
        const remaining = await executeQuery(
          'SELECT project, member, role_label FROM project_members ORDER BY project'
        )
        expect(remaining.rows).toEqual([
          { project: 'Atlas roof survey', member: colleague.user.id, role_label: 'Surveyor' },
        ])
      })

      // ── Story: API-ACCOUNT-DELETE-SHEDDING-REGRESSION ──
      {
        const { bystander, subjectEmail, auth } =
          await test.step('API-ACCOUNT-DELETE-SHEDDING-REGRESSION: erasure sheds the user from rows it retains and deletes the rows that are nothing but them', async () => {
            // GIVEN: one app exercising all three retained surfaces at once
            await startServerWithSchema(
              {
                name: 'account-delete-shedding-regression-app',
                auth: {
                  strategies: [{ type: 'emailAndPassword' }],
                  scopeTables: ['projects'],
                  roles: [{ name: 'collaborator', description: 'Scoped collaborator', level: 20 }],
                },
                tables: [
                  {
                    id: 1,
                    name: 'projects',
                    fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
                  },
                  {
                    id: 2,
                    name: 'notes',
                    fields: [
                      { id: 1, name: 'title', type: 'single-line-text', required: true },
                      { id: 2, name: 'created_by', type: 'created-by' },
                      { id: 3, name: 'updated_by', type: 'updated-by' },
                      { id: 4, name: 'deleted_by', type: 'deleted-by' },
                      { id: 5, name: 'deleted_at', type: 'deleted-at' },
                    ],
                    permissions: {
                      read: 'authenticated',
                      create: 'authenticated',
                      update: 'authenticated',
                      delete: 'authenticated',
                    },
                  },
                  {
                    id: 3,
                    name: 'contacts',
                    fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
                  },
                ],
              },
              { freshDatabase: true }
            )

            // GIVEN: a colleague who authors the note, holds the grant, and has a chat
            // history of their own — everything of theirs must outlive the erasure
            const bystanderEmail = 'shedding-colleague@example.com'
            const bystander = await createAuthenticatedUser({
              email: bystanderEmail,
              password: 'DeletePassword123!',
              name: 'Shedding Colleague',
            })
            const createResponse = await request.post('/api/tables/notes/records', {
              data: { fields: { title: 'Quarterly roadmap' } },
            })
            expect(createResponse.status()).toBe(201)
            const note = await createResponse.json()
            await ai.seedResponse('colleague', 'Nothing to change.')
            const colleagueTurn = await request.post('/api/ai/chat', {
              data: { message: 'colleague asks a question', sessionId: 'shedding-colleague' },
            })
            expect(colleagueTurn.status()).toBe(200)

            // GIVEN: the erasure subject, who leaves a trace on each surface.
            // An ADMIN, because one of those traces is a `user_access` grant and
            // minting a grant is admin-only (APP-TABLES-USERACCESS-009) — a grant
            // issued by a non-admin is not a state the product can reach. Every other
            // trace this test follows (`updated_by`, `deleted_by`, the chat turn) is
            // unaffected by the role. A second admin stays, so the subject is not the
            // last admin who can sign in — the scheduled door refuses that one
            // (API-ACCOUNT-IMMEDIATE-DELETE-013).
            await createAuthenticatedAdmin({
              email: 'shedding-keeper@example.com',
              password: 'DeletePassword123!',
              name: 'Remaining Admin',
            })
            const subjectEmail = 'shedding-subject@example.com'
            const auth = await createAuthenticatedAdmin({
              email: subjectEmail,
              password: 'DeletePassword123!',
              name: 'Shedding Subject',
            })

            // … edits and soft-deletes the colleague's note (`updated_by`/`deleted_by`)
            const updateResponse = await request.patch(`/api/tables/notes/records/${note.id}`, {
              data: { fields: { title: 'Quarterly roadmap (revised)' } },
            })
            expect(updateResponse.status()).toBe(200)
            const deleteResponse = await request.delete(`/api/tables/notes/records/${note.id}`)
            expect(deleteResponse.status()).toBe(204)

            // … hands the colleague a row-level grant (`user_access.created_by`) over
            // a real project — a record id no project carries is refused
            await executeQuery("INSERT INTO projects (id, title) VALUES ('1', 'Harbour refit')")
            const grantResponse = await request.post('/api/tables/user_access/records', {
              headers: { 'Content-Type': 'application/json' },
              data: {
                user_id: bystander.user.id,
                table_slug: 'projects',
                record_ids: ['1'],
                role: 'collaborator',
              },
            })
            expect(grantResponse.status()).toBe(201)

            // … and chats twice, leaving both `ai_activity_logs` row shapes: the plain
            // turn stamps `actor_name` with the raw user id, the mutation turn stamps
            // `user_email` with the address
            await ai.seedResponse('subject asks', 'Here is an answer.')
            const plainTurn = await request.post('/api/ai/chat', {
              data: { message: 'subject asks a question', sessionId: 'shedding-subject' },
            })
            expect(plainTurn.status()).toBe(200)
            await ai.seedResponse(
              'create',
              JSON.stringify({
                actions: [{ type: 'create', table: 'contacts', data: { name: 'Chat Contact' } }],
              })
            )
            const mutationTurn = await request.post('/api/ai/chat', {
              data: {
                message: 'Create a new contact named "Chat Contact"',
                sessionId: 'shedding-subject',
              },
            })
            expect(mutationTurn.status()).toBe(200)

            const scheduleResponse = await request.post('/api/account/delete', {
              headers: { 'Content-Type': 'application/json' },
              data: { confirm: true },
            })
            expect(scheduleResponse.status()).toBe(202)

            // GIVEN: every trace really landed. Positive controls — without them each
            // "0 rows" step below would pass against a surface never written to.
            const seeded = await executeQuery(
              `SELECT
           (SELECT count(*) FROM notes WHERE updated_by = $1 AND deleted_by = $1) AS stamps,
           (SELECT count(*) FROM system.user_access WHERE created_by = $1) AS issued,
           (SELECT count(*) FROM system.ai_activity_logs WHERE actor_name = $1) AS ai_by_id,
           (SELECT count(*) FROM system.ai_activity_logs WHERE user_email = $2) AS ai_by_email`,
              [auth.user.id, subjectEmail]
            )
            expect(seeded.rows[0]).toMatchObject({
              stamps: '1',
              issued: '1',
              // Two id-keyed rows: every turn appends an `ai.chat.message` row keyed
              // on `session?.userId`, the mutation turn included
              ai_by_id: '2',
              ai_by_email: '1',
            })

            // WHEN: the grace window is collapsed and the purge job runs
            await executeQuery(
              `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
              [auth.user.id]
            )
            const purgeResponse = await request.post('/api/account/purge-due', {
              headers: purgeTriggerHeaders,
            })
            expect(purgeResponse.status()).toBe(200)
            return { bystander, subjectEmail, auth }
          })

        await test.step('API-ACCOUNT-DELETE-019: the grant stands, without its erased issuer', async () => {
          const issued = await executeQuery(
            'SELECT id FROM system.user_access WHERE created_by = $1',
            [auth.user.id]
          )
          expect(issued.rows).toHaveLength(0)

          // Matched on the grantee and the scope, never the issuer column — a
          // DELETE would revoke the colleague's access and fail here
          const retained = await executeQuery(
            `SELECT created_by FROM system.user_access
           WHERE user_id = $1 AND table_slug = 'projects' AND role = 'collaborator'`,
            [bystander.user.id]
          )
          expect(retained.rows).toHaveLength(1)
          expect(retained.rows[0]?.['created_by']).toBeNull()
        })

        await test.step('API-ACCOUNT-DELETE-020: the AI activity rows are gone outright', async () => {
          // Matched on the action and target table, never an identifier column —
          // a shedding implementation would leave this row findable
          const purged = await executeQuery(
            `SELECT id FROM system.ai_activity_logs
           WHERE action = 'ai.chat.mutation' AND target_table = 'contacts'`
          )
          expect(purged.rows).toHaveLength(0)

          const identifiers = await executeQuery(
            'SELECT id FROM system.ai_activity_logs WHERE user_email = $1 OR actor_name = $2',
            [subjectEmail, auth.user.id]
          )
          expect(identifiers.rows).toHaveLength(0)

          // Erasure does not over-delete: the colleague's chat history stays
          const colleagueRows = await executeQuery(
            'SELECT id FROM system.ai_activity_logs WHERE actor_name = $1',
            [bystander.user.id]
          )
          expect(colleagueRows.rows).toHaveLength(1)
        })

        await test.step('API-ACCOUNT-DELETE-021: the colleague note survives, without its erased editor', async () => {
          const stamped = await executeQuery(
            'SELECT id FROM notes WHERE updated_by = $1 OR deleted_by = $1',
            [auth.user.id]
          )
          expect(stamped.rows).toHaveLength(0)

          // Matched on the title, never a user column — extending the created_by
          // DELETE to these stamps would destroy the colleague's note and fail here
          const retained = await executeQuery(
            `SELECT created_by, updated_by, deleted_by, deleted_at
           FROM notes WHERE title = 'Quarterly roadmap (revised)'`
          )
          expect(retained.rows).toHaveLength(1)
          expect(retained.rows[0]?.['created_by']).toBe(bystander.user.id)
          expect(retained.rows[0]?.['updated_by']).toBeNull()
          expect(retained.rows[0]?.['deleted_by']).toBeNull()
          expect(retained.rows[0]?.['deleted_at']).not.toBeNull()
        })

        await test.step('API-ACCOUNT-DELETE-022: the sweep audits as a non-human system actor', async () => {
          const purged = await executeQuery(
            `SELECT actor_id, actor_type, actor_role, actor_email, resource_id
           FROM system.audit_log
           WHERE action = 'account.deletion.purged' AND metadata->>'erasedEmail' = $1`,
            [subjectEmail]
          )
          expect(purged.rows).toHaveLength(1)
          const entry = purged.rows[0]
          expect(entry?.['actor_type']).toBe('system')
          expect(entry?.['actor_role']).toBe('system')
          expect(entry?.['actor_id']).toBeNull()
          expect(entry?.['actor_email']).toBeNull()
          // The erased user is still fully identified — as the resource acted upon
          expect(entry?.['resource_id']).toBe(auth.user.id)
        })
      }

      // ── Story: API-ACCOUNT-DELETE-AUDIT-ACTOR-REGRESSION ──
      {
        const opened =
          await test.step('API-ACCOUNT-DELETE-AUDIT-ACTOR-REGRESSION: erasure sheds the actor from the audit trail, address included, and keeps the acts', async () => {
            const erasedEmail = 'departing.admin@example.com'
            const memberId = ''
            const departingId = ''
            return { erasedEmail, memberId, departingId }
          })

        const { erasedEmail } = opened
        let { memberId, departingId } = opened

        await test.step('Setup: two admins and a member; the departing admin changes a role and asks to be erased', async () => {
          await startServerWithSchema(
            {
              name: 'account-delete-erased-actor-regression-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
            },
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin({
            email: 'remaining.admin@example.com',
            password: 'RemainingPass123!',
            name: 'Remaining Admin',
          })
          memberId = (
            await signUp({
              email: 'field.member@example.com',
              password: 'MemberPass123!',
              name: 'Field Member',
            })
          ).user.id
          departingId = (
            await createAuthenticatedAdmin({
              email: erasedEmail,
              password: 'DepartingPass123!',
              name: 'Departing Admin',
            })
          ).user.id
          const roleChanged = await page.request.post('/api/auth/admin/set-role', {
            data: { userId: memberId, role: 'viewer' },
          })
          expect(roleChanged.status()).toBe(200)
          const scheduled = await page.request.post('/api/account/delete', {
            data: { confirm: true },
          })
          expect(scheduled.status()).toBe(202)
        })

        await test.step('API-ACCOUNT-DELETE-031: the erased actor address leaves every entry they made; the acts stay', async () => {
          const before = await executeQuery(
            `SELECT action FROM system.audit_log WHERE actor_id = $1 AND actor_email = $2 ORDER BY action`,
            [departingId, erasedEmail]
          )
          expect(before.rows.map((row) => row.action)).toEqual([
            'account.deletion.scheduled',
            'user.role.changed',
          ])

          await executeQuery(
            `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id = $1`,
            [departingId]
          )
          const purged = await page.request.post('/api/account/purge-due', {
            headers: purgeTriggerHeaders,
          })
          expect(purged.status()).toBe(200)

          await signIn({ email: 'remaining.admin@example.com', password: 'RemainingPass123!' })
          const read = await page.request.get('/api/admin/audit-log?action=user.role.changed')
          expect(read.status()).toBe(200)
          const entries = decodeOrThrow(auditLogListResponseSchema)(await read.json()).items
          expect(entries).toHaveLength(1)
          expect(entries[0]).toMatchObject({
            actor: { id: null, type: 'user', role: 'admin' },
            resource: { type: 'user', id: memberId },
          })
          expect(entries[0]!.actor.email).toBeUndefined()

          const holdingAddress = await executeQuery(
            `SELECT action FROM system.audit_log
           WHERE actor_email = $1 OR COALESCE(metadata::text, '') LIKE '%' || $1 || '%'`,
            [erasedEmail]
          )
          expect(holdingAddress.rows.map((row) => row.action)).toEqual(['account.deletion.purged'])
        })
      }

      // ── Story: API-ACCOUNT-DELETE-LAST-ADMIN-REGRESSION ──
      {
        const opened =
          await test.step('API-ACCOUNT-DELETE-LAST-ADMIN-REGRESSION: the sweep defers the last admin, records it once, and erases her once another admin exists', async () => {
            const elodieEmail = 'elodie.bernard@example.com'
            const chloeId = ''
            const elodieId = ''
            const hugoId = ''
            return { elodieEmail, chloeId, elodieId, hugoId }
          })

        const { elodieEmail } = opened
        let { chloeId, elodieId, hugoId } = opened

        await test.step('Setup: Hugo and Élodie schedule their erasure, then Chloé gives up her admin role and both fall due', async () => {
          await startServerWithSchema(
            {
              name: 'account-delete-last-admin-regression-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
            },
            { freshDatabase: true }
          )
          chloeId = (
            await createAuthenticatedAdmin({
              email: 'chloe.durand@example.com',
              password: 'ChloePass123!',
              name: 'Chloé Durand',
            })
          ).user.id
          hugoId = (
            await signUp({
              email: 'hugo.lefebvre@example.com',
              password: 'HugoPass123!',
              name: 'Hugo Lefebvre',
            })
          ).user.id
          expect(
            (await page.request.post('/api/account/delete', { data: { confirm: true } })).status()
          ).toBe(202)
          elodieId = (
            await createAuthenticatedAdmin({
              email: elodieEmail,
              password: 'ElodiePass123!',
              name: 'Élodie Bernard',
            })
          ).user.id
          expect(
            (await page.request.post('/api/account/delete', { data: { confirm: true } })).status()
          ).toBe(202)
          await signIn({ email: 'chloe.durand@example.com', password: 'ChloePass123!' })
          expect(
            (
              await page.request.post('/api/auth/admin/set-role', {
                data: { userId: chloeId, role: 'member' },
              })
            ).status()
          ).toBe(200)
          await executeQuery(
            `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE id IN ($1, $2)`,
            [elodieId, hugoId]
          )
        })

        await test.step('API-ACCOUNT-DELETE-032: the sweep leaves the last admin in place and still erases the other due account', async () => {
          const purge = await page.request.post('/api/account/purge-due', {
            headers: purgeTriggerHeaders,
          })
          const elodieRows = await executeQuery(
            `SELECT role, "scheduledErasureAt" FROM auth.user WHERE id = $1`,
            [elodieId]
          )
          expect(elodieRows.rows).toHaveLength(1)
          expect(elodieRows.rows[0].role).toBe('admin')
          expect(elodieRows.rows[0].scheduledErasureAt).not.toBeNull()
          expect(purge.status()).toBe(200)
          expect((await purge.json()).purgedCount).toBe(1)
          expect(
            (await executeQuery('SELECT id FROM auth.user WHERE id = $1', [hugoId])).rows
          ).toHaveLength(0)
        })

        await test.step('API-ACCOUNT-DELETE-033: a second deferring sweep adds no second entry, and the one entry names the account by id alone', async () => {
          const again = await page.request.post('/api/account/purge-due', {
            headers: purgeTriggerHeaders,
          })
          expect(again.status()).toBe(200)
          const deferred = await executeQuery(
            `SELECT actor_type, actor_email, resource_id, severity, result, metadata
           FROM system.audit_log WHERE action = 'account.deletion.deferred'`
          )
          expect(deferred.rows).toHaveLength(1)
          expect(deferred.rows[0]).toMatchObject({
            actor_type: 'system',
            actor_email: null,
            resource_id: elodieId,
            severity: 'warning',
            result: 'failure',
            metadata: { reason: 'last-admin' },
          })
        })

        await test.step('API-ACCOUNT-DELETE-034: the pending erasure goes through at the first sweep after another admin exists', async () => {
          await signIn({ email: elodieEmail, password: 'ElodiePass123!' })
          const pending = await page.request.get('/api/account/pending-erasure')
          expect((await pending.json()).items).toHaveLength(1)
          expect(
            (
              await page.request.post('/api/auth/admin/set-role', {
                data: { userId: chloeId, role: 'admin' },
              })
            ).status()
          ).toBe(200)
          const nextSweep = await page.request.post('/api/account/purge-due', {
            headers: purgeTriggerHeaders,
          })
          expect((await nextSweep.json()).purgedCount).toBe(1)
          expect(
            (await executeQuery('SELECT id FROM auth.user WHERE id = $1', [elodieId])).rows
          ).toHaveLength(0)
          expect(
            (await executeQuery('SELECT role FROM auth.user WHERE id = $1', [chloeId])).rows[0].role
          ).toBe('admin')
        })
      }

      await test.step('API-ACCOUNT-DELETE-075: an administrator removing an account erases it at once as fully as the person’s own erasure: her authored records go, a colleague’s stay, and the trail records the erasure', async () => {
        // GIVEN: a studio where Mia and her administrator Hugo each wrote a project
        await startServerWithSchema(
          {
            name: 'studio-projects',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'projects',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text', required: true },
                  { id: 2, name: 'created_by', type: 'created-by' },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        const { user: hugo } = await createAuthenticatedAdmin({
          email: 'hugo.bernard@studio.example',
          password: 'DeletePassword123!',
          name: 'Hugo Bernard',
        })
        const hugos = await request.post('/api/tables/1/records', {
          data: { fields: { title: 'Rebrand of the bakery' } },
        })
        expect(hugos.status()).toBe(201)
        const miaEmail = 'mia.laurent@studio.example'
        const { user: mia } = await createAuthenticatedUser({
          email: miaEmail,
          password: 'DeletePassword123!',
          name: 'Mia Laurent',
        })
        const mias = await request.post('/api/tables/1/records', {
          data: { fields: { title: 'Mia’s private moodboard' } },
        })
        expect(mias.status()).toBe(201)

        // WHEN: Hugo removes Mia's account
        await signIn({ email: 'hugo.bernard@studio.example', password: 'DeletePassword123!' })
        const removed = await request.post('/api/auth/admin/remove-user', {
          data: { userId: mia.id },
        })
        expect(removed.status()).toBe(200)

        // THEN: her account and her authored project are gone at once
        const account = await executeQuery('SELECT id FROM auth.user WHERE id = $1', [mia.id])
        expect(account.rows).toHaveLength(0)
        const herProjects = await executeQuery('SELECT id FROM projects WHERE created_by = $1', [
          mia.id,
        ])
        expect(herProjects.rows).toHaveLength(0)

        // AND: Hugo's project stays
        const hisProjects = await executeQuery('SELECT title FROM projects WHERE created_by = $1', [
          hugo.id,
        ])
        expect(hisProjects.rows).toEqual([{ title: 'Rebrand of the bakery' }])

        // AND: the trail records the erasure of her address
        const events = await executeQuery(
          `SELECT action FROM system.audit_log WHERE action = $1 AND metadata->>'erasedEmail' = $2`,
          ['account.deletion.purged', miaEmail]
        )
        expect(events.rows).toHaveLength(1)
      })

      await test.step('API-ACCOUNT-DELETE-079: an API key cannot schedule its owner’s erasure, and once she schedules it herself none of her keys opens the API', async () => {
        // GIVEN: Mia, with an API key her reporting script uses
        const server = await startServerWithSchema(
          {
            name: 'studio-projects',
            auth: { strategies: [{ type: 'emailAndPassword' }], apiKeys: true },
            tables: [
              {
                id: 1,
                name: 'projects',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
                permissions: { read: 'authenticated', create: 'authenticated' },
              },
            ],
          },
          { freshDatabase: true }
        )
        const { user: mia } = await createAuthenticatedUser({
          email: 'mia.laurent@studio.example',
          password: 'DeletePassword123!',
          name: 'Mia Laurent',
        })
        const minted = await page.request.post('/api/auth/api-key/create', {
          data: { name: 'Weekly report' },
        })
        expect(minted.status()).toBe(200)
        const { key } = (await minted.json()) as { key: string }
        const script = await playwright.request.newContext({ baseURL: server.url })
        try {
          const keyed = { 'x-api-key': key }
          expect((await script.get('/api/tables/1/records', { headers: keyed })).status()).toBe(200)

          // WHEN: the script asks to erase her account with the key
          const byKey = await script.post('/api/account/delete', {
            headers: keyed,
            data: { confirm: true },
          })

          // THEN: it is answered 404 and nothing is scheduled
          expect(byKey.status()).toBe(404)
          const unscheduled = await executeQuery(
            'SELECT "scheduledErasureAt" AS at FROM auth.user WHERE id = $1',
            [mia.id]
          )
          expect(unscheduled.rows[0]?.at ?? null).toBeNull()

          // WHEN: Mia schedules her erasure herself, signed in
          const bySession = await page.request.post('/api/account/delete', {
            data: { confirm: true },
          })
          expect(bySession.status()).toBe(202)

          // THEN: her key no longer opens the API, as her sessions no longer do
          expect((await script.get('/api/tables/1/records', { headers: keyed })).status()).toBe(401)
        } finally {
          await script.dispose()
        }
      })
    }
  )
})
