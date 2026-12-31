/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, getLatestSubmissionByFormName } from '@/specs/fixtures'
import { TEST_INTERNAL_SCHEDULER_TOKEN } from '@/specs/fixtures/test-constants'
import type { AppEncoded } from '@/domain/models/app'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { BrowserContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for GET /api/account/export
 *
 * Source: src/presentation/api/auth/ (account export route)
 * Schema: src/domain/models/api/auth/account/account.ts
 *
 * Account Data Export Behavior (GDPR Art. 15 + 20):
 * - Authenticated-only endpoint; returns the caller's full personal-data footprint
 * - Payload shape: { exportedAt, format: 'json', schemaVersion: '1.0', profile,
 *   sessions[], accounts[], authoredRecords[], formSubmissions[] }
 * - `accounts` entries OMIT all secret material (password/accessToken/refreshToken/idToken)
 * - `authoredRecords` contains only records where created_by = caller
 * - `formSubmissions` contains only `system.form_submissions` rows where
 *   `submitter_user_id` = caller (never another user's, never an anonymous row)
 * - Unauthenticated request -> 401
 * - No :userId path param -> cross-account export impossible by construction
 * - AI sections (-012 … -017): `aiConversations` (with messages),
 *   `aiFacts`, `aiActivity`, `aiToolCalls`, each scoped exactly as erasure
 *   scopes the same table — erasure must also delete an agent's activity
 *   entry that names the person's address. Tool arguments and payloads are withheld: they
 *   describe the records a tool touched, which belong to other people.
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (9 tests)
 * 2. @regression tests - two workflows: the auth/authored-record half of the
 *    export, and the form-submission half (-007/-008/-009), kept separate so
 *    each stays a readable single workflow
 *
 * `submitter_ip_hash` is deliberately NOT part of the exported entry:
 *   - Sovrium does not hold the submitter's IP at all. It is hashed at the
 *     route boundary and the raw address never reaches the application layer
 *     (`src/infrastructure/forms/ip-hash.ts`), so there is no address to
 *     disclose — only a digest of one. Where an IP IS retained in clear, the
 *     export already surfaces it (`sessions[].ipAddress`).
 *   - The digest is stable but opaque. Its salt is derived from the install's
 *     root secret, so the same address hashes identically across restarts —
 *     and that salt never leaves the install, which makes the 64-hex string
 *     meaningless anywhere else and irreversible to an address. It is
 *     therefore not intelligible under Art. 15 nor portable under Art. 20.
 *   - It is a correlation token: exporting it lets any holder of the file link
 *     a person's submissions to each other. Same reasoning that omits secret
 *     material from `accounts` (API-ACCOUNT-EXPORT-005).
 */

/**
 * A ledger-backed public form (`submitTo.storeSubmission` defaults to true), so
 * every submission lands in `system.form_submissions`. Public (no `access`
 * block) so the same form serves both the authenticated-submitter cases and the
 * anonymous-submitter case (API-ACCOUNT-EXPORT-009).
 */
/** A 1×1 JPEG: the photo of the new shop front. */
const SHOP_FRONT_JPEG_BASE64 =
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA='

const feedbackForm = {
  id: 1,
  name: 'feedback',
  title: 'Product Feedback',
  submitTo: { storeSubmission: true },
  fields: [
    {
      kind: 'standalone' as const,
      name: 'message',
      inputType: 'long-text' as const,
      required: true,
    },
  ],
}

// Rows written in the same instant have no order of their own, so the export
// settles them by id, newest first — two exports of one account list the
// same entries in the same order. The export stays one complete document:
// no cap, no page, no truncation.
const AUDIT_ORDER_IDS = {
  // inserted in this order, which agrees with neither id order
  first: 'b7e3a3c0-0000-4000-8000-000000000002',
  second: 'c9f1d2e4-0000-4000-8000-000000000003',
  third: 'a1c4e5f6-0000-4000-8000-000000000001',
} as const

const seedSameInstantEntries = async (
  executeQuery: ExecuteQueryFn,
  actorId: string
): Promise<void> => {
  const row = (id: string, resourceId: string, at: string) =>
    `INSERT INTO system.audit_log (id, created_at, action, actor_id, actor_type, actor_role, resource_type, resource_id, severity, result)
     VALUES ('${id}', '${at}', 'user.role.changed', '${actorId}', 'user', 'admin', 'user', '${resourceId}', 'warning', 'success')`
  await executeQuery([
    row(AUDIT_ORDER_IDS.first, 'member-b', '2026-09-30T09:00:00.000Z'),
    row(AUDIT_ORDER_IDS.second, 'member-c', '2026-09-30T09:00:00.000Z'),
    row(AUDIT_ORDER_IDS.third, 'member-a', '2026-09-30T09:00:00.000Z'),
    row('d2b8f0a1-0000-4000-8000-000000000004', 'member-later', '2026-09-30T10:00:00.000Z'),
  ])
}

const exportedResourceOrder = async (
  get: () => Promise<{ json: () => Promise<unknown>; status: () => number }>
): Promise<readonly unknown[]> => {
  const response = await get()
  expect(response.status()).toBe(200)
  const body = (await response.json()) as { auditTrail: ReadonlyArray<{ resourceId: unknown }> }
  return body.auditTrail.map((entry) => entry.resourceId)
}

/**
 * The AI footprint of one person, written straight into the system tables the
 * way the chat, the memory store, the activity feed and the MCP server write
 * them. Seeding by hand keeps these specs off a model provider: what they test
 * is what the export READS, not how a turn is produced.
 *
 * Every row carries the owner's id or address, so seeding it for two people
 * gives each export something the other one must never list.
 */
interface AiFootprintOwner {
  readonly id: string
  readonly email: string
  /** Prefix for every seeded id and every distinctive text, e.g. `camille`. */
  readonly tag: string
}

const seedAiFootprint = async (
  executeQuery: ExecuteQueryFn,
  owner: AiFootprintOwner
): Promise<void> => {
  const { id, email, tag } = owner
  await executeQuery(
    `INSERT INTO system.ai_conversations (id, user_id, session_id, agent_name, title, metadata, created_at, updated_at)
     VALUES ($1, $2, $3, 'quote-assistant', $4, '{"provider":"ollama"}', '2026-10-01T09:00:00.000Z', '2026-10-01T09:02:00.000Z')`,
    [`${tag}-conv`, id, `${tag}-session`, `Renewal quote (${tag})`]
  )
  await executeQuery(
    `INSERT INTO system.ai_messages (id, conversation_id, role, content, status, tool_calls, model, created_at)
     VALUES
       ($1, $2, 'user', $3, 'complete', NULL, NULL, '2026-10-01T09:00:00.000Z'),
       ($4, $2, 'assistant', '', 'complete', $5, 'llama3', '2026-10-01T09:01:00.000Z'),
       ($6, $2, 'assistant', $7, 'complete', NULL, 'llama3', '2026-10-01T09:02:00.000Z')`,
    [
      `${tag}-msg-1`,
      `${tag}-conv`,
      `Draft the renewal quote for Dupont SARL (${tag}).`,
      `${tag}-msg-2`,
      JSON.stringify([
        {
          id: `${tag}-call-1`,
          name: 'list_records',
          arguments: { table: 'contacts', filter: { name: 'Bob Martin' } },
        },
      ]),
      `${tag}-msg-3`,
      `Here is the renewal quote for Dupont SARL, 4 200 EUR excl. VAT (${tag}).`,
    ]
  )
  await executeQuery(
    `INSERT INTO system.ai_chat_attachments (id, user_id, chat_id, session_id, bucket, storage_key, name, size, mime_type, created_at)
     VALUES ($1, $2, 'sales-chat', $3, 'chat-uploads', $4, 'dupont-2025-quote.csv', 128, 'text/csv', '2026-10-01T08:59:00.000Z')`,
    [`${tag}-att`, id, `${tag}-session`, `chat/${tag}/dupont-2025-quote.csv`]
  )
  await executeQuery(
    `INSERT INTO system.ai_facts (id, namespace, agent_name, user_id, fact, metadata, created_at)
     VALUES ($1, 'sales', 'quote-assistant', $2, $3, '{"source":"turn"}', '2026-10-01T09:03:00.000Z')`,
    [`${tag}-fact`, id, `Prefers quotes in euros with VAT shown separately (${tag})`]
  )
  await executeQuery(
    `INSERT INTO system.ai_activity_logs (id, actor_type, actor_name, action, target_table, user_email, surface, created_at)
     VALUES
       ($1, 'user', $2, 'ai.chat.message', NULL, NULL, NULL, '2026-10-01T09:02:00.000Z'),
       ($3, 'user', $4, 'ai.chat.mutation', 'quotes', $4, NULL, '2026-10-01T09:04:00.000Z'),
       ($5, 'agent', 'quote-assistant', 'ai.agent.action', 'quotes', $4, 'chat', '2026-10-01T09:05:00.000Z')`,
    [`${tag}-act-by-id`, id, `${tag}-act-by-address`, email, `${tag}-act-agent`]
  )
  await executeQuery(
    `INSERT INTO system.ai_tool_calls (id, tool_name, caller_type, caller_id, caller_role, input, output, error_message, error_code, latency_ms, transport, session_id, created_at)
     VALUES
       ($1, 'records.update', 'oauth', $2, 'member', $3, $4, NULL, NULL, 18, 'streamable-http', $5, '2026-10-01T09:06:00.000Z'),
       ($6, 'records.list', 'oauth', $2, 'member', '{}', NULL, $7, -32602, 4, 'streamable-http', $5, '2026-10-01T09:07:00.000Z'),
       ($8, 'records.list', 'token', $2, 'member', '{}', '{"rows":[]}', NULL, NULL, 3, 'streamable-http', NULL, '2026-10-01T09:08:00.000Z')`,
    [
      `${tag}-tool-ok`,
      id,
      JSON.stringify({ table: 'contacts', id: 4, body: 'Bob Martin, 07700 900461' }),
      JSON.stringify({ id: 4, name: 'Bob Martin', phone: '07700 900461' }),
      `${tag}-mcp`,
      `${tag}-tool-error`,
      'Record 4 (Bob Martin) is locked by another editor',
      `${tag}-tool-token`,
    ]
  )
}

/** The AI half of the export payload, as these specs read it. */
interface AiExportSections {
  readonly aiConversations?: ReadonlyArray<Record<string, unknown>>
  readonly aiFacts?: ReadonlyArray<Record<string, unknown>>
  readonly aiActivity?: ReadonlyArray<Record<string, unknown>>
  readonly aiToolCalls?: ReadonlyArray<Record<string, unknown>>
}

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/

/**
 * Opens the app in `context` and leaves it once the app connection is established. A page
 * closed during the WebSocket handshake never connected, so it was never online and no close
 * dates its last seen: the connected frame is what makes the visit one.
 */
const visitUntilConnected = async (context: BrowserContext): Promise<void> => {
  const visitPage = await context.newPage()
  const connected = visitPage.waitForEvent('websocket').then((socket) =>
    socket.waitForEvent('framereceived', {
      predicate: ({ payload }) => String(payload).includes('"connection-status"'),
    })
  )
  await visitPage.goto('/')
  await connected
}

/** A studio keeping read state on channels, last seen and mention notifications (EXPORT-020). */
const socialExportApp = {
  name: 'account-export-social-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    presence: { visibleTo: ['admin', 'member'], lastSeen: true },
  },
  notifications: {
    kinds: [{ name: 'mention', label: 'Mentions', channels: { inApp: true, email: true } }],
  },
  tables: [
    {
      id: 1,
      name: 'channels',
      fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        comment: ['admin', 'member'],
      },
    },
    {
      id: 2,
      name: 'messages',
      fields: [
        { id: 1, name: 'body', type: 'long-text', required: true },
        {
          id: 2,
          name: 'channel',
          type: 'relationship',
          relatedTable: 'channels',
          relationType: 'many-to-one',
          readState: true,
        },
      ],
      permissions: { read: ['admin', 'member'], create: ['admin', 'member'] },
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Studio', description: 'The studio home' },
      components: [{ type: 'text', content: 'Studio' }],
    },
  ],
  automations: [
    {
      name: 'notify-mentions',
      trigger: { type: 'comment', table: 'channels', filter: { mentionsOnly: true } },
      actions: [
        {
          name: 'notify',
          type: 'notification',
          operator: 'create',
          props: {
            kind: 'mention',
            recipients: '{{trigger.mentions}}',
            source: { table: 'channels', recordId: '{{trigger.record.id}}' },
            title: '{{trigger.comment.author.name}} mentioned you',
          },
        },
      ],
    },
  ],
} satisfies AppEncoded

test.describe('US-ACCOUNT-DATA-EXPORT: GET /api/account/export', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of acceptance criteria
  // ============================================================================

  test(
    'API-ACCOUNT-EXPORT-001: authenticated request returns 200 with the export payload',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: An app with email/password auth and an authenticated user
      await startServerWithSchema({
        name: 'account-export-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({
        email: 'export-001@example.com',
        password: 'ExportPassword123!',
        name: 'Export Subject',
      })

      // WHEN: The authenticated caller requests their data export
      const response = await request.get('/api/account/export')

      // THEN: The response is 200 OK with a JSON body
      expect(response.status()).toBe(200)
      expect(response.headers()['content-type']).toContain('application/json')

      // THEN: The body has the top-level export payload shape
      const body = await response.json()
      expect(body).toHaveProperty('exportedAt')
      expect(body).toHaveProperty('format', 'json')
      expect(body).toHaveProperty('schemaVersion', '1.0')
      expect(body).toHaveProperty('profile')
      expect(Array.isArray(body.sessions)).toBe(true)
      expect(Array.isArray(body.accounts)).toBe(true)
      expect(Array.isArray(body.authoredRecords)).toBe(true)
    }
  )

  test(
    'API-ACCOUNT-EXPORT-002: payload includes exportedAt ISO 8601, format, and schemaVersion',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: An authenticated user
      await startServerWithSchema({
        name: 'account-export-metadata-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({
        email: 'export-002@example.com',
        password: 'ExportPassword123!',
        name: 'Metadata Subject',
      })

      // WHEN: The caller requests their export
      const before = new Date()
      const response = await request.get('/api/account/export')
      const after = new Date()
      const body = await response.json()

      // THEN: exportedAt is a millisecond-precision ISO 8601 timestamp near "now"
      expect(body.exportedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
      const exportedAt = new Date(body.exportedAt)
      expect(exportedAt.getTime()).toBeGreaterThanOrEqual(before.getTime() - 1000)
      expect(exportedAt.getTime()).toBeLessThanOrEqual(after.getTime() + 1000)

      // THEN: format and schemaVersion are the contract literals
      expect(body.format).toBe('json')
      expect(body.schemaVersion).toBe('1.0')
    }
  )

  test(
    'API-ACCOUNT-EXPORT-003: payload profile matches the caller auth.user row',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: An authenticated user
      await startServerWithSchema({
        name: 'account-export-profile-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      const auth = await createAuthenticatedUser({
        email: 'export-003@example.com',
        password: 'ExportPassword123!',
        name: 'Profile Subject',
      })

      // WHEN: The caller requests their export
      const response = await request.get('/api/account/export')
      const body = await response.json()

      // THEN: The profile section matches the caller's auth.user row
      expect(body.profile.id).toBe(auth.user.id)
      expect(body.profile.email).toBe('export-003@example.com')
      expect(body.profile.name).toBe('Profile Subject')
      expect(body.profile.emailVerified).toBe(false)
      expect(body.profile.role).toBe('member')
      expect(body.profile).toHaveProperty('createdAt')
      expect(body.profile).toHaveProperty('updatedAt')

      // THEN: The profile id is exactly the row in auth.user (no other user leaks in)
      const dbRows = await executeQuery('SELECT id, email FROM auth.user WHERE id = $1', [
        auth.user.id,
      ])
      expect(dbRows.rows).toHaveLength(1)
      expect(dbRows.rows[0].email).toBe('export-003@example.com')
    }
  )

  test(
    'API-ACCOUNT-EXPORT-004: authoredRecords contains only records created by the caller',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, signIn, signOut }) => {
      // GIVEN: An app with a table that tracks record authorship
      await startServerWithSchema({
        name: 'account-export-records-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              { id: 2, name: 'status', type: 'single-line-text' },
              { id: 3, name: 'created_by', type: 'created-by' },
            ],
          },
        ],
      })

      // GIVEN: A first user authors one record
      await createAuthenticatedUser({
        email: 'export-004-mine@example.com',
        password: 'ExportPassword123!',
        name: 'Authoring Subject',
      })
      const mineResponse = await request.post('/api/tables/1/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'My Roadmap', status: 'active' } },
      })
      expect(mineResponse.status()).toBe(201)
      await signOut()

      // GIVEN: A different user authors another record
      await createAuthenticatedUser({
        email: 'export-004-other@example.com',
        password: 'ExportPassword123!',
        name: 'Other Author',
      })
      const otherResponse = await request.post('/api/tables/1/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Their Roadmap', status: 'active' } },
      })
      expect(otherResponse.status()).toBe(201)
      await signOut()

      // WHEN: The first user signs back in and exports their data
      await signIn({
        email: 'export-004-mine@example.com',
        password: 'ExportPassword123!',
      })
      const exportResponse = await request.get('/api/account/export')
      const body = await exportResponse.json()

      // THEN: authoredRecords contains exactly the caller's one record
      expect(body.authoredRecords).toHaveLength(1)
      expect(body.authoredRecords[0].tableSlug).toBe('projects')
      expect(body.authoredRecords[0].fields.title).toBe('My Roadmap')

      // THEN: The other user's record is NOT present
      const titles = body.authoredRecords.map(
        (record: { fields: { title: string } }) => record.fields.title
      )
      expect(titles).not.toContain('Their Roadmap')
    }
  )

  test(
    'API-ACCOUNT-EXPORT-005: accounts entries omit all secret material',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: An authenticated user (the email/password sign-up creates an
      // auth.account credential row whose `password` column holds a secret hash)
      await startServerWithSchema({
        name: 'account-export-secrets-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({
        email: 'export-005@example.com',
        password: 'ExportPassword123!',
        name: 'Secrets Subject',
      })

      // WHEN: The caller requests their export
      const response = await request.get('/api/account/export')
      const body = await response.json()

      // THEN: At least one linked account is present (the credential record)
      expect(body.accounts.length).toBeGreaterThanOrEqual(1)

      // THEN: No linked-account entry exposes secret material
      for (const account of body.accounts) {
        expect(account).not.toHaveProperty('password')
        expect(account).not.toHaveProperty('accessToken')
        expect(account).not.toHaveProperty('refreshToken')
        expect(account).not.toHaveProperty('idToken')

        // THEN: Only the non-secret fields are present
        expect(account).toHaveProperty('id')
        expect(account).toHaveProperty('providerId')
        expect(account).toHaveProperty('accountId')
      }
    }
  )

  test(
    'API-ACCOUNT-EXPORT-006: unauthenticated request returns 401',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: An app with auth enabled but NO authenticated session
      await startServerWithSchema({
        name: 'account-export-unauth-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // WHEN: An anonymous client requests the export endpoint
      const response = await request.get('/api/account/export')

      // THEN: The request is rejected with 401 (no personal data is returned)
      expect(response.status()).toBe(401)
      const body = await response.json()
      expect(body).not.toHaveProperty('profile')
    }
  )

  test(
    'API-ACCOUNT-EXPORT-007: payload includes the caller form submissions with their submitted values',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: An app exposing a ledger-backed form, and an authenticated user
      await startServerWithSchema({
        name: 'account-export-submissions-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        forms: [feedbackForm],
      })
      const auth = await createAuthenticatedUser({
        email: 'export-007@example.com',
        password: 'ExportPassword123!',
        name: 'Submitting Subject',
      })

      // GIVEN: The caller submits the form while authenticated
      const message = 'The onboarding wizard lost my answers on step 3.'
      const submitResponse = await request.post('/api/forms/feedback/submissions', {
        data: { message },
      })
      expect(submitResponse.status()).toBe(201)

      // GIVEN: The ledger row really exists AND is attributed to the caller.
      // This is the positive control: without it every assertion below could
      // pass vacuously against a ledger that never received the submission.
      const ledgerRow = await getLatestSubmissionByFormName(executeQuery, 'feedback')
      expect(ledgerRow.submitter_user_id).toBe(auth.user.id)
      expect(ledgerRow.data?.['message']).toBe(message)

      // WHEN: The caller requests their export
      const response = await request.get('/api/account/export')
      expect(response.status()).toBe(200)
      const body = await response.json()

      // THEN: The export carries a formSubmissions section holding that row
      expect(Array.isArray(body.formSubmissions)).toBe(true)
      expect(body.formSubmissions).toHaveLength(1)

      // THEN: The entry carries the REAL submitted values, not just a stub
      const exported = body.formSubmissions[0]
      expect(exported.submissionId).toBe(ledgerRow.id)
      expect(exported.formName).toBe('feedback')
      expect(exported.data.message).toBe(message)
      expect(exported.status).toBe(ledgerRow.status)
      expect(exported.userAgent).toBe(ledgerRow.user_agent)
      expect(exported.submittedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)

      // THEN: The salted IP digest is NOT exported (see the module docstring —
      // the raw IP is already on sessions[].ipAddress, and the digest is an
      // unstable correlation token, not portable personal data)
      expect(exported).not.toHaveProperty('submitterIpHash')
      expect(exported).not.toHaveProperty('submitter_ip_hash')
    }
  )

  test(
    'API-ACCOUNT-EXPORT-008: formSubmissions contains only submissions made by the caller',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, signIn, signOut }) => {
      // GIVEN: An app with ONE shared form both users submit to — a naive
      // "all rows for this form" read would leak the other user's submission
      await startServerWithSchema({
        name: 'account-export-submission-scope-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        forms: [feedbackForm],
      })

      // GIVEN: A first user submits their own feedback
      await createAuthenticatedUser({
        email: 'export-008-mine@example.com',
        password: 'ExportPassword123!',
        name: 'Scope Subject',
      })
      const mineMessage = 'My billing page shows the wrong currency.'
      const mineSubmission = await request.post('/api/forms/feedback/submissions', {
        data: { message: mineMessage },
      })
      expect(mineSubmission.status()).toBe(201)
      await signOut()

      // GIVEN: A different user submits to the SAME form
      await createAuthenticatedUser({
        email: 'export-008-other@example.com',
        password: 'ExportPassword123!',
        name: 'Other Submitter',
      })
      const otherMessage = 'Their private complaint about a colleague.'
      const otherSubmission = await request.post('/api/forms/feedback/submissions', {
        data: { message: otherMessage },
      })
      expect(otherSubmission.status()).toBe(201)
      await signOut()

      // WHEN: The first user signs back in and exports their data
      await signIn({
        email: 'export-008-mine@example.com',
        password: 'ExportPassword123!',
      })
      const exportResponse = await request.get('/api/account/export')
      expect(exportResponse.status()).toBe(200)
      const body = await exportResponse.json()

      // THEN: Exactly the caller's own submission is present (positive control —
      // an empty array would satisfy the exclusion below while exporting nothing)
      expect(body.formSubmissions).toHaveLength(1)
      expect(body.formSubmissions[0].data.message).toBe(mineMessage)

      // THEN: The other user's submission does NOT leak into the export
      const messages = body.formSubmissions.map(
        (submission: { data: { message: string } }) => submission.data.message
      )
      expect(messages).not.toContain(otherMessage)
    }
  )

  test(
    'API-ACCOUNT-EXPORT-009: anonymous submissions are not attributed to any exporting user',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: An app with a public form that anonymous visitors can submit
      await startServerWithSchema({
        name: 'account-export-anonymous-submission-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        forms: [feedbackForm],
      })

      // GIVEN: An anonymous visitor submits BEFORE any account exists
      const anonymousMessage = 'A passer-by reports a broken pricing link.'
      const anonymousSubmission = await request.post('/api/forms/feedback/submissions', {
        data: { message: anonymousMessage },
      })
      expect(anonymousSubmission.status()).toBe(201)

      // GIVEN: That row really landed and belongs to NOBODY (positive control —
      // proves the exclusion asserted below is about an existing row, not about
      // a submission that silently never happened)
      const anonymousRow = await getLatestSubmissionByFormName(executeQuery, 'feedback')
      expect(anonymousRow.submitter_user_id ?? null).toBeNull()
      expect(anonymousRow.data?.['message']).toBe(anonymousMessage)

      // GIVEN: A user signs up and makes their own submission
      const auth = await createAuthenticatedUser({
        email: 'export-009@example.com',
        password: 'ExportPassword123!',
        name: 'Identified Submitter',
      })
      const ownMessage = 'My exported invoice is missing VAT.'
      const ownSubmission = await request.post('/api/forms/feedback/submissions', {
        data: { message: ownMessage },
      })
      expect(ownSubmission.status()).toBe(201)

      // WHEN: The identified user exports their data
      const response = await request.get('/api/account/export')
      expect(response.status()).toBe(200)
      const body = await response.json()

      // THEN: Only their own submission is exported
      expect(body.formSubmissions).toHaveLength(1)
      expect(body.formSubmissions[0].data.message).toBe(ownMessage)

      // THEN: The unattributed submission is NOT claimed by this user
      const messages = body.formSubmissions.map(
        (submission: { data: { message: string } }) => submission.data.message
      )
      expect(messages).not.toContain(anonymousMessage)

      // THEN: The anonymous row is untouched in the ledger — the export scopes
      // by submitter, it does not adopt or rewrite ownerless rows
      const stillAnonymous = await executeQuery(
        `SELECT id FROM system.form_submissions
         WHERE submitter_user_id IS NULL AND data->>'message' = $1`,
        [anonymousMessage]
      )
      expect(stillAnonymous.rows).toHaveLength(1)
      const claimed = await executeQuery(
        `SELECT id FROM system.form_submissions
         WHERE submitter_user_id = $1 AND data->>'message' = $2`,
        [auth.user.id, anonymousMessage]
      )
      expect(claimed.rows).toHaveLength(0)
    }
  )

  test(
    'API-ACCOUNT-EXPORT-010: payload lists the audit entries the caller made, without their metadata; an account that was only acted upon has none',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: An admin who moved a member to `viewer` — an act the admin
      // audit trail records with the admin as its actor
      await startServerWithSchema({
        name: 'account-export-audit-trail-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      const member = await signUp({
        email: 'export-member@example.com',
        password: 'MemberPass123!',
        name: 'Export Member',
      })
      const admin = await createAuthenticatedAdmin({
        email: 'export-admin@example.com',
        password: 'AdminPass123!',
        name: 'Export Admin',
      })
      const changed = await page.request.post('/api/auth/admin/set-role', {
        data: { userId: member.user.id, role: 'viewer' },
      })
      expect(changed.status()).toBe(200)

      // WHEN: The admin exports their own data
      const adminExport = await page.request.get('/api/account/export')
      expect(adminExport.status()).toBe(200)
      const adminBody = await adminExport.json()

      // THEN: Their audit trail lists the act — what, when, on what, with what
      // outcome — and nothing an emitter put in the metadata, which can describe
      // someone else
      expect(adminBody.profile.id).toBe(admin.user.id)
      expect(Array.isArray(adminBody.auditTrail)).toBe(true)
      const roleChanges = (adminBody.auditTrail as readonly Record<string, unknown>[]).filter(
        (entry) => entry['action'] === 'user.role.changed'
      )
      expect(roleChanges).toHaveLength(1)
      expect(roleChanges[0]).toEqual({
        action: 'user.role.changed',
        occurredAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/),
        resourceType: 'user',
        resourceId: member.user.id,
        result: 'success',
      })

      // AND: The member, who was the account acted upon and not the actor, has
      // an empty audit trail in their own export
      await signIn({ email: 'export-member@example.com', password: 'MemberPass123!' })
      const memberExport = await page.request.get('/api/account/export')
      expect(memberExport.status()).toBe(200)
      const memberBody = await memberExport.json()
      expect(memberBody.profile.id).toBe(member.user.id)
      expect(memberBody.auditTrail).toEqual([])
    }
  )

  test(
    'API-ACCOUNT-EXPORT-026: the export lists the person’s organisation role, the groups she belongs to and the invitations addressed to her, never who invited her nor another member',
    { tag: ['@spec', '@domain:api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: a workshop where the administrator Inès put Mia in the
      // facilitation group, Noah in coaching, and had invited Mia's address
      await startServerWithSchema({
        name: 'workshop-export',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'facilitation' }, { name: 'coaching' }],
        },
      })
      const { user: ines } = await createAuthenticatedAdmin({
        email: 'ines@workshop.example',
        password: 'ExportPassword123!',
        name: 'Inès Garnier',
      })
      const { user: noah } = await createAuthenticatedUser({
        email: 'noah@workshop.example',
        password: 'ExportPassword123!',
        name: 'Noah Perrin',
      })
      const { user: mia } = await createAuthenticatedUser({
        email: 'mia@workshop.example',
        password: 'ExportPassword123!',
        name: 'Mia Laurent',
      })
      await executeQuery(
        `INSERT INTO auth.invitation (id, organization_id, email, role, status, inviter_id, created_at)
         SELECT 'invitation-to-mia', id, 'mia@workshop.example', 'member', 'accepted', $1, now()
         FROM auth.organization LIMIT 1`,
        [ines.id]
      )
      await signIn({ email: 'ines@workshop.example', password: 'ExportPassword123!' })
      const teams = (await (await request.get('/api/auth/organization/list-teams')).json()) as {
        teams: readonly { id: string; name: string }[]
      }
      const teamOf = (name: string) => teams.teams.find((team) => team.name === name)?.id
      for (const [team, userId] of [
        ['facilitation', mia.id],
        ['coaching', noah.id],
      ] as const) {
        const added = await request.post('/api/auth/organization/add-team-member', {
          data: { teamId: teamOf(team), userId },
        })
        expect(added.status()).toBe(200)
      }

      // WHEN: Mia downloads her data
      await signIn({ email: 'mia@workshop.example', password: 'ExportPassword123!' })
      const response = await request.get('/api/account/export')
      expect(response.status()).toBe(200)
      const body = await response.json()

      // THEN: it states her role in the organisation
      expect(body.organisation).toMatchObject({ role: 'member' })
      expect(typeof body.organisation.joinedAt).toBe('string')

      // AND: the group she belongs to, by name, and no other
      expect(body.groups.map((group: { name: string }) => group.name)).toEqual(['facilitation'])

      // AND: the invitation addressed to her, with its role and status
      expect(body.invitations).toEqual(
        expect.arrayContaining([expect.objectContaining({ role: 'member', status: 'accepted' })])
      )

      // AND: nothing names who invited her or another member
      const text = JSON.stringify(body)
      expect(text).not.toContain('ines@workshop.example')
      expect(text).not.toContain(ines.id)
      expect(text).not.toContain('noah@workshop.example')
    }
  )

  test(
    'API-ACCOUNT-EXPORT-027: the export lists the comments the person wrote and the changes she made to records, by table, record and field, without the values written, and nothing a colleague wrote',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, signIn, executeQuery }) => {
      // GIVEN: a client book where Mia filed a client and commented on it,
      // and Noah commented on it too
      await startServerWithSchema({
        name: 'client-book-export',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'clients',
            fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
            permissions: {
              read: 'authenticated',
              create: 'authenticated',
              comment: 'authenticated',
            },
          },
        ],
      })
      const { user: noah } = await createAuthenticatedUser({
        email: 'noah@clients.example',
        password: 'ExportPassword123!',
        name: 'Noah Perrin',
      })
      const { user: mia } = await createAuthenticatedUser({
        email: 'mia@clients.example',
        password: 'ExportPassword123!',
        name: 'Mia Laurent',
      })
      const created = await request.post('/api/tables/1/records', {
        data: { fields: { name: 'Boulangerie Ravel' } },
      })
      expect(created.status()).toBe(201)
      await executeQuery(
        `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content, created_at, updated_at)
         VALUES ('cmt_mia', '1', '1', $1, 'Prefers calls after ten', NOW(), NOW()),
                ('cmt_noah', '1', '1', $2, 'Owes the March invoice', NOW(), NOW())`,
        [mia.id, noah.id]
      )

      // WHEN: Mia downloads her data
      await signIn({ email: 'mia@clients.example', password: 'ExportPassword123!' })
      const response = await request.get('/api/account/export')
      expect(response.status()).toBe(200)
      const body = await response.json()

      // THEN: her comment is there, with its record, and Noah's is not
      expect(body.comments).toEqual([
        expect.objectContaining({
          table: 'clients',
          recordId: '1',
          text: 'Prefers calls after ten',
        }),
      ])
      expect(JSON.stringify(body)).not.toContain('Owes the March invoice')

      // AND: the client she filed is in her activity, by table, record and field, without the value
      expect(body.activity).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ table: 'clients', recordId: '1', fields: ['name'] }),
        ])
      )
      const activityText = JSON.stringify(body.activity)
      expect(activityText).not.toContain('Boulangerie Ravel')
    }
  )

  test(
    'API-ACCOUNT-EXPORT-028: the export lists the files the person attached to her comments, each under its comment by name, the type it was judged to be when stored, and size, also among her uploads, never their bytes, and no file a colleague attached',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, signIn }) => {
      // GIVEN: a client book where Noah and Mia each commented on a client with a file
      await startServerWithSchema({
        name: 'client-book-attachments',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'clients',
            fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
            permissions: {
              read: 'authenticated',
              create: 'authenticated',
              comment: 'authenticated',
            },
          },
        ],
      })
      await createAuthenticatedUser({
        email: 'noah@clients.example',
        password: 'ExportPassword123!',
        name: 'Noah Perrin',
      })
      expect(
        (
          await request.post('/api/tables/1/records', {
            data: { fields: { name: 'Boulangerie Ravel' } },
          })
        ).status()
      ).toBe(201)
      const noahs = await request.post('/api/tables/1/records/1/comments', {
        multipart: {
          content: 'Overdue invoice attached',
          files: {
            name: 'invoice-march.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('%PDF-1.4\n% March invoice\n%%EOF\n'),
          },
        },
      })
      expect(noahs.status(), await noahs.text()).toBe(201)
      await createAuthenticatedUser({
        email: 'mia@clients.example',
        password: 'ExportPassword123!',
        name: 'Mia Laurent',
      })
      // A real JPEG: a file is stored, served and exported as what it is, never
      // as its name or its sender says
      const shopFront = Buffer.from(SHOP_FRONT_JPEG_BASE64, 'base64')
      const mias = await request.post('/api/tables/1/records/1/comments', {
        multipart: {
          content: 'Photo of the new shop front',
          files: { name: 'shop-front.jpg', mimeType: 'image/jpeg', buffer: shopFront },
        },
      })
      expect(mias.status(), await mias.text()).toBe(201)
      // Positive control: the file was judged a JPEG when it was stored
      const posted = (await mias.json()) as { comment: { attachments?: { type: string }[] } }
      expect(posted.comment.attachments?.[0]?.type).toBe('image/jpeg')

      // WHEN: Mia downloads her data
      await signIn({ email: 'mia@clients.example', password: 'ExportPassword123!' })
      const response = await request.get('/api/account/export')
      expect(response.status()).toBe(200)
      const body = await response.json()

      // THEN: her comment is listed with its file, by name, type and size
      expect(body.comments).toEqual([
        expect.objectContaining({
          table: 'clients',
          recordId: '1',
          text: 'Photo of the new shop front',
          attachments: [
            expect.objectContaining({
              name: 'shop-front.jpg',
              type: 'image/jpeg',
              size: shopFront.length,
            }),
          ],
        }),
      ])

      // AND: the same file is one of her uploads, described once more, never its bytes
      expect(body.files).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'shop-front.jpg',
            type: 'image/jpeg',
            size: shopFront.length,
          }),
        ])
      )
      expect(JSON.stringify(body)).not.toContain(SHOP_FRONT_JPEG_BASE64.slice(0, 24))

      // AND: nothing of Noah's file is in her export
      expect(JSON.stringify(body)).not.toContain('invoice-march.pdf')
    }
  )

  // ============================================================================
  // @regression test - ONE comprehensive workflow covering all behaviors
  // ============================================================================

  test(
    'API-ACCOUNT-DATA-EXPORT-REGRESSION: end user can export their full personal-data footprint',
    { tag: ['@regression', '@domain:api'] },
    async ({
      browser,
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      signOut,
      executeQuery,
      page,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signUp,
      signIn,
    }) => {
      // Several reboots: one per story whose config differs.
      test.setTimeout(150_000)

      // GIVEN: An app with auth and an authorship-tracking table
      await startServerWithSchema({
        name: 'account-export-regression-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              { id: 2, name: 'status', type: 'single-line-text' },
              { id: 3, name: 'created_by', type: 'created-by' },
            ],
          },
        ],
      })

      await test.step('API-ACCOUNT-EXPORT-006: unauthenticated request is rejected 401', async () => {
        const response = await request.get('/api/account/export')
        expect(response.status()).toBe(401)
      })

      // GIVEN: A second user authors a record (used to prove scope isolation)
      await createAuthenticatedUser({
        email: 'regression-other@example.com',
        password: 'ExportPassword123!',
        name: 'Other Author',
      })
      await request.post('/api/tables/1/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Other User Roadmap', status: 'active' } },
      })
      await signOut()

      // GIVEN: The export subject signs up and authors their own record
      const auth = await createAuthenticatedUser({
        email: 'regression-subject@example.com',
        password: 'ExportPassword123!',
        name: 'Regression Subject',
      })
      await request.post('/api/tables/1/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'My Roadmap', status: 'active' } },
      })

      let exportBody!: {
        exportedAt: string
        format: string
        schemaVersion: string
        profile: { id: string; email: string; role: string }
        sessions: unknown[]
        accounts: Record<string, unknown>[]
        authoredRecords: { tableSlug: string; fields: { title: string } }[]
      }

      await test.step('API-ACCOUNT-EXPORT-001: authenticated export returns 200 OK with the export payload', async () => {
        const response = await request.get('/api/account/export')
        expect(response.status()).toBe(200)
        expect(response.headers()['content-type']).toContain('application/json')
        exportBody = await response.json()
      })

      await test.step('API-ACCOUNT-EXPORT-002: payload carries exportedAt (ISO 8601), format json, schemaVersion 1.0', async () => {
        expect(exportBody.format).toBe('json')
        expect(exportBody.schemaVersion).toBe('1.0')
        expect(exportBody.exportedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
      })

      await test.step('API-ACCOUNT-EXPORT-003: profile matches the caller', async () => {
        expect(exportBody.profile.id).toBe(auth.user.id)
        expect(exportBody.profile.email).toBe('regression-subject@example.com')
        expect(exportBody.profile.role).toBe('member')
      })

      await test.step('API-ACCOUNT-EXPORT-005: accounts omit secret material', async () => {
        expect(exportBody.accounts.length).toBeGreaterThanOrEqual(1)
        for (const account of exportBody.accounts) {
          expect(account).not.toHaveProperty('password')
          expect(account).not.toHaveProperty('accessToken')
          expect(account).not.toHaveProperty('refreshToken')
          expect(account).not.toHaveProperty('idToken')
        }
      })

      await test.step('API-ACCOUNT-EXPORT-004: authoredRecords contains only the caller records', async () => {
        expect(exportBody.authoredRecords).toHaveLength(1)
        expect(exportBody.authoredRecords[0]?.fields.title).toBe('My Roadmap')
        const titles = exportBody.authoredRecords.map((record) => record.fields.title)
        expect(titles).not.toContain('Other User Roadmap')
      })

      // ── Story: API-ACCOUNT-DATA-EXPORT-SUBMISSIONS-REGRESSION ──
      {
        const { anonymousMessage, otherMessage, myMessage, ledgerRow, exportBody } =
          await test.step('API-ACCOUNT-DATA-EXPORT-SUBMISSIONS-REGRESSION: end user can export the form submissions they made', async () => {
            // GIVEN: An app with auth and a public ledger-backed form
            await startServerWithSchema(
              {
                name: 'account-export-submissions-regression-app',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                forms: [feedbackForm],
              },
              { freshDatabase: true }
            )

            // GIVEN: An anonymous visitor submits the form (belongs to nobody)
            const anonymousMessage = 'Anonymous visitor reports a broken pricing link.'
            const anonymousSubmission = await request.post('/api/forms/feedback/submissions', {
              data: { message: anonymousMessage },
            })
            expect(anonymousSubmission.status()).toBe(201)

            // GIVEN: A second user submits to the SAME form (scope isolation)
            await createAuthenticatedUser({
              email: 'regression-submissions-other@example.com',
              password: 'ExportPassword123!',
              name: 'Other Submitter',
            })
            const otherMessage = 'Their private complaint about a colleague.'
            const otherSubmission = await request.post('/api/forms/feedback/submissions', {
              data: { message: otherMessage },
            })
            expect(otherSubmission.status()).toBe(201)
            await signOut()

            // GIVEN: The export subject signs up and submits their own feedback
            const auth = await createAuthenticatedUser({
              email: 'regression-submissions-subject@example.com',
              password: 'ExportPassword123!',
              name: 'Regression Submitter',
            })
            const myMessage = 'My billing page shows the wrong currency.'
            const mySubmission = await request.post('/api/forms/feedback/submissions', {
              data: { message: myMessage },
            })
            expect(mySubmission.status()).toBe(201)

            // GIVEN: All three rows really landed with the attribution under test
            const ledgerRow = await getLatestSubmissionByFormName(executeQuery, 'feedback')
            expect(ledgerRow.submitter_user_id).toBe(auth.user.id)
            const allRows = await executeQuery(
              `SELECT COUNT(*)::int AS count FROM system.form_submissions WHERE form_name = $1`,
              ['feedback']
            )
            expect(allRows.rows[0].count).toBe(3)

            const response = await request.get('/api/account/export')
            expect(response.status()).toBe(200)
            const exportBody = (await response.json()) as {
              formSubmissions: {
                submissionId: string
                formName: string
                data: { message: string }
              }[]
            }
            return { anonymousMessage, otherMessage, myMessage, ledgerRow, exportBody }
          })

        await test.step('API-ACCOUNT-EXPORT-007: formSubmissions carries the caller submitted values', async () => {
          expect(Array.isArray(exportBody.formSubmissions)).toBe(true)
          expect(exportBody.formSubmissions).toHaveLength(1)
          expect(exportBody.formSubmissions[0]?.submissionId).toBe(ledgerRow.id)
          expect(exportBody.formSubmissions[0]?.formName).toBe('feedback')
          expect(exportBody.formSubmissions[0]?.data.message).toBe(myMessage)
          expect(exportBody.formSubmissions[0]).not.toHaveProperty('submitterIpHash')
        })

        await test.step('API-ACCOUNT-EXPORT-008: formSubmissions excludes the other user submission', async () => {
          const messages = exportBody.formSubmissions.map((submission) => submission.data.message)
          expect(messages).toContain(myMessage)
          expect(messages).not.toContain(otherMessage)
        })

        await test.step('API-ACCOUNT-EXPORT-009: anonymous submissions are attributed to nobody', async () => {
          const messages = exportBody.formSubmissions.map((submission) => submission.data.message)
          expect(messages).toContain(myMessage)
          expect(messages).not.toContain(anonymousMessage)

          // AND: the ownerless row is still ownerless — the export scopes by
          // submitter, it does not adopt or rewrite rows that belong to nobody
          const stillAnonymous = await executeQuery(
            `SELECT id FROM system.form_submissions
           WHERE submitter_user_id IS NULL AND data->>'message' = $1`,
            [anonymousMessage]
          )
          expect(stillAnonymous.rows).toHaveLength(1)
        })
      }

      // ── Story: API-ACCOUNT-DATA-EXPORT-AUDIT-TRAIL-REGRESSION ──
      {
        let { memberId } =
          await test.step('API-ACCOUNT-DATA-EXPORT-AUDIT-TRAIL-REGRESSION: an admin can export the audit entries they made', async () => {
            const memberId = ''
            return { memberId }
          })

        await test.step('Setup: an admin moves a member to viewer', async () => {
          await startServerWithSchema(
            {
              name: 'account-export-audit-trail-regression-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
            },
            { freshDatabase: true }
          )
          memberId = (
            await signUp({
              email: 'export-member@example.com',
              password: 'MemberPass123!',
              name: 'Export Member',
            })
          ).user.id
          await createAuthenticatedAdmin({
            email: 'export-admin@example.com',
            password: 'AdminPass123!',
            name: 'Export Admin',
          })
          const changed = await page.request.post('/api/auth/admin/set-role', {
            data: { userId: memberId, role: 'viewer' },
          })
          expect(changed.status()).toBe(200)
        })

        await test.step('API-ACCOUNT-EXPORT-010: the actor exports the act without its metadata; the account acted upon exports none', async () => {
          const adminBody = await (await page.request.get('/api/account/export')).json()
          expect(Array.isArray(adminBody.auditTrail)).toBe(true)
          const roleChanges = (adminBody.auditTrail as readonly Record<string, unknown>[]).filter(
            (entry) => entry['action'] === 'user.role.changed'
          )
          expect(roleChanges).toEqual([
            {
              action: 'user.role.changed',
              occurredAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/),
              resourceType: 'user',
              resourceId: memberId,
              result: 'success',
            },
          ])

          await signIn({ email: 'export-member@example.com', password: 'MemberPass123!' })
          const memberBody = await (await page.request.get('/api/account/export')).json()
          expect(memberBody.auditTrail).toEqual([])
        })
      }

      // ── Story: API-ACCOUNT-DATA-EXPORT-ORDER-REGRESSION ──
      {
        await test.step('API-ACCOUNT-DATA-EXPORT-ORDER-REGRESSION: an admin exports the same trail in the same order twice — API-ACCOUNT-EXPORT-011: same-instant entries by id, newest first, stable', async () => {
          await startServerWithSchema(
            {
              name: 'account-export-order-regression-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
            },
            { freshDatabase: true }
          )
          const admin = await createAuthenticatedAdmin({
            email: 'export-order-admin@example.com',
            password: 'AdminPass123!',
            name: 'Order Admin',
          })
          await seedSameInstantEntries(executeQuery, admin.user.id)
          const first = await exportedResourceOrder(() => page.request.get('/api/account/export'))
          expect(first.filter((id) => typeof id === 'string' && id.startsWith('member-'))).toEqual([
            'member-later',
            'member-c',
            'member-b',
            'member-a',
          ])
          expect(
            await exportedResourceOrder(() => page.request.get('/api/account/export'))
          ).toEqual(first)
        })
      }

      // ── Story: API-ACCOUNT-DATA-EXPORT-AI-REGRESSION ──
      {
        const { camille, body } =
          await test.step('API-ACCOUNT-DATA-EXPORT-AI-REGRESSION: a sales rep exports her AI footprint, sees only her own, and erasure removes it', async () => {
            // GIVEN: Two colleagues who both used the quote assistant
            await startServerWithSchema(
              {
                name: 'account-export-ai-regression-app',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
              },
              { freshDatabase: true }
            )
            const bastien = await createAuthenticatedUser({
              email: 'regression-ai-bastien@example.com',
              password: 'ExportPassword123!',
              name: 'Bastien Sales',
            })
            await signOut()
            const camille = await createAuthenticatedUser({
              email: 'regression-ai-camille@example.com',
              password: 'ExportPassword123!',
              name: 'Camille Sales',
            })
            await seedAiFootprint(executeQuery, {
              id: bastien.user.id,
              email: 'regression-ai-bastien@example.com',
              tag: 'bastien',
            })
            await seedAiFootprint(executeQuery, {
              id: camille.user.id,
              email: 'regression-ai-camille@example.com',
              tag: 'camille',
            })

            const response = await request.get('/api/account/export')
            expect(response.status()).toBe(200)
            const body = (await response.json()) as AiExportSections
            return { camille, body }
          })

        await test.step('API-ACCOUNT-EXPORT-012: the conversation comes with its messages in order and its file ids', async () => {
          expect(body.aiConversations?.map((c) => c['id'])).toEqual(['camille-conv'])
          const conversation = body.aiConversations?.[0] ?? {}
          expect(conversation['attachmentIds']).toEqual(['camille-att'])
          expect(conversation).not.toHaveProperty('metadata')
          const messages = conversation['messages'] as ReadonlyArray<Record<string, unknown>>
          expect(messages.map((m) => m['id'])).toEqual([
            'camille-msg-1',
            'camille-msg-2',
            'camille-msg-3',
          ])
          expect(messages[1]?.['toolCalls']).toEqual([
            { id: 'camille-call-1', name: 'list_records' },
          ])
        })

        await test.step('API-ACCOUNT-EXPORT-013: the remembered fact is exported without metadata', async () => {
          expect(body.aiFacts).toEqual([
            {
              id: 'camille-fact',
              namespace: 'sales',
              agentName: 'quote-assistant',
              fact: 'Prefers quotes in euros with VAT shown separately (camille)',
              learnedAt: expect.stringMatching(ISO_INSTANT),
            },
          ])
        })

        await test.step('API-ACCOUNT-EXPORT-014: her activity entries, newest first, the agent action naming her included', async () => {
          expect(
            (body.aiActivity ?? []).map((entry) => [
              entry['action'],
              entry['agentName'],
              entry['surface'] ?? null,
            ])
          ).toEqual([
            ['ai.agent.action', 'quote-assistant', 'chat'],
            ['ai.chat.mutation', null, null],
            ['ai.chat.message', null, null],
          ])
        })

        await test.step('API-ACCOUNT-EXPORT-015: her tool calls, without what the tools carried', async () => {
          expect(body.aiToolCalls?.map((t) => [t['id'], t['outcome']])).toEqual([
            ['camille-tool-error', 'error'],
            ['camille-tool-ok', 'success'],
          ])
          expect(JSON.stringify([body.aiConversations, body.aiToolCalls])).not.toContain(
            'Bob Martin'
          )
        })

        await test.step('API-ACCOUNT-EXPORT-016: nothing of her colleague appears', async () => {
          expect(
            JSON.stringify([body.aiConversations, body.aiFacts, body.aiActivity, body.aiToolCalls])
          ).not.toContain('bastien')
        })

        await test.step('API-ACCOUNT-EXPORT-017: erasure hard-deletes what the export listed, and only that', async () => {
          const schedule = await request.post('/api/account/delete', {
            headers: { 'Content-Type': 'application/json' },
            data: { confirm: true },
          })
          expect(schedule.status()).toBe(202)
          await executeQuery(
            `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = $1`,
            [camille.user.id]
          )
          const purge = await request.post('/api/account/purge-due', {
            headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
          })
          expect(purge.status()).toBe(200)
          const counts = await executeQuery(
            `SELECT
               (SELECT count(*) FROM system.ai_messages WHERE id LIKE 'camille-msg-%') AS camille_messages,
               (SELECT count(*) FROM system.ai_facts WHERE id = 'camille-fact') AS camille_facts,
               (SELECT count(*) FROM system.ai_activity_logs WHERE id IN ('camille-act-by-id', 'camille-act-by-address', 'camille-act-agent')) AS camille_activity,
               (SELECT count(*) FROM system.ai_tool_calls WHERE id IN ('camille-tool-ok', 'camille-tool-error')) AS camille_tool_calls,
               (SELECT count(*) FROM system.ai_messages WHERE id LIKE 'bastien-msg-%') AS bastien_messages,
               (SELECT count(*) FROM system.ai_activity_logs WHERE id = 'bastien-act-agent') AS bastien_agent_activity`
          )
          expect(
            Object.fromEntries(Object.entries(counts.rows[0] ?? {}).map(([k, v]) => [k, Number(v)]))
          ).toEqual({
            camille_messages: 0,
            camille_facts: 0,
            camille_activity: 0,
            camille_tool_calls: 0,
            bastien_messages: 3,
            bastien_agent_activity: 1,
          })
        })
      }

      // ── Story: the authored records follow the caller's read rules

      {
        await test.step('API-ACCOUNT-EXPORT-018: his export leaves out a field, a link, a count or a lookup he may not read', async () => {
          await startServerWithSchema(
            {
              name: 'account-export-read-rules-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'quotes',
                  fields: [
                    { id: 1, name: 'reference', type: 'single-line-text', required: true },
                    { id: 2, name: 'client', type: 'single-line-text' },
                    { id: 3, name: 'margin', type: 'decimal' },
                    {
                      id: 4,
                      name: 'site_visits',
                      type: 'relationship',
                      relatedTable: 'site_visits',
                      relationType: 'one-to-many',
                      reciprocalField: 'quote',
                      displayField: 'title',
                    },
                    { id: 5, name: 'visit_count', type: 'count', relationshipField: 'site_visits' },
                    {
                      id: 6,
                      name: 'suppliers',
                      type: 'relationship',
                      relatedTable: 'suppliers',
                      relationType: 'many-to-many',
                      reciprocalField: 'quotes',
                      displayField: 'name',
                    },
                    {
                      id: 7,
                      name: 'supplier_names',
                      type: 'lookup',
                      relationshipField: 'suppliers',
                      relatedField: 'name',
                    },
                    { id: 8, name: 'created_by', type: 'created-by' },
                  ],
                  permissions: {
                    read: 'authenticated',
                    create: 'authenticated',
                    update: ['admin'],
                    delete: ['admin'],
                    fields: [
                      { field: 'margin', read: ['admin'] },
                      { field: 'suppliers', read: ['admin'] },
                    ],
                  },
                },
                {
                  id: 2,
                  name: 'site_visits',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text', required: true },
                    {
                      id: 2,
                      name: 'quote',
                      type: 'relationship',
                      relatedTable: 'quotes',
                      relationType: 'many-to-one',
                      displayField: 'reference',
                    },
                  ],
                  permissions: {
                    read: ['admin'],
                    create: ['admin'],
                    update: ['admin'],
                    delete: ['admin'],
                  },
                },
                {
                  id: 3,
                  name: 'suppliers',
                  fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
                  permissions: {
                    read: 'authenticated',
                    create: ['admin'],
                    update: ['admin'],
                    delete: ['admin'],
                  },
                },
              ],
            },
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin({
            email: 'export-018-admin@example.com',
            password: 'ExportPassword123!',
          })
          await signOut()
          await createAuthenticatedMember({
            email: 'export-018-hugo@example.com',
            password: 'ExportPassword123!',
          })
          const created = await request.post('/api/tables/quotes/records', {
            data: { fields: { reference: 'DV-2026-0142', client: 'Maison Lefort' } },
          })
          expect(created.status(), await created.text()).toBe(201)
          await signOut()
          await signIn({ email: 'export-018-admin@example.com', password: 'ExportPassword123!' })
          for (const [table, data] of [
            ['suppliers', { name: 'Scierie du Hainaut' }],
            ['site_visits', { title: 'Kitchen survey, 14 Oct', quote: 1 }],
          ] as const) {
            const posted = await request.post(`/api/tables/${table}/records`, {
              data: { fields: data },
            })
            expect(posted.status(), await posted.text()).toBe(201)
          }
          const priced = await request.patch('/api/tables/quotes/records/1', {
            data: { fields: { margin: 1840.5, suppliers: [1] } },
          })
          expect(priced.ok(), await priced.text()).toBe(true)
          await signOut()
          await signIn({ email: 'export-018-hugo@example.com', password: 'ExportPassword123!' })
          const body = (await (await request.get('/api/account/export')).json()) as {
            readonly authoredRecords: readonly {
              readonly fields: Readonly<Record<string, unknown>>
            }[]
          }
          expect(body.authoredRecords).toHaveLength(1)
          const fields = body.authoredRecords[0]?.fields
          expect(fields).toMatchObject({ reference: 'DV-2026-0142', client: 'Maison Lefort' })
          expect(fields).toHaveProperty('created_by')
          for (const withheld of [
            'margin',
            'site_visits',
            'visit_count',
            'suppliers',
            'supplier_names',
          ]) {
            expect(fields).not.toHaveProperty(withheld)
          }
          expect(JSON.stringify(body)).not.toContain('Scierie du Hainaut')
        })
      }

      // ── Story: the favorites and recent items she keeps are hers to export

      {
        await test.step('API-ACCOUNT-EXPORT-019: her favorites and recent items are listed with their table and time, and none of a colleague', async () => {
          await startServerWithSchema(
            {
              name: 'account-export-favorites-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'tasks',
                  fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
                  permissions: {
                    read: 'authenticated',
                    create: 'authenticated',
                    update: 'authenticated',
                    delete: ['admin'],
                  },
                },
              ],
            },
            { freshDatabase: true }
          )
          await createAuthenticatedMember({
            email: 'export-019-bruno@example.com',
            password: 'ExportPassword123!',
            name: 'Bruno Carpenter',
          })
          const ids: string[] = []
          for (const title of ['Measure the Lefort kitchen', 'Order oak worktop']) {
            const created = await request.post('/api/tables/tasks/records', {
              data: { fields: { title } },
            })
            expect(created.status()).toBe(201)
            ids.push(String(((await created.json()) as { readonly id: string | number }).id))
          }
          const [measure, order] = ids as [string, string]
          const orderRef = { entityType: 'record', entityId: order, tableName: 'tasks' }
          expect((await request.post('/api/favorites', { data: orderRef })).status()).toBe(201)
          await signOut()
          await createAuthenticatedMember({
            email: 'export-019-ines@example.com',
            password: 'ExportPassword123!',
            name: 'Inès Planner',
          })
          for (const data of [
            { entityType: 'record', entityId: measure, tableName: 'tasks' },
            { entityType: 'page', entityId: '/pipeline' },
          ]) {
            expect((await request.post('/api/favorites', { data })).status()).toBe(201)
          }
          expect((await request.post('/api/recent', { data: orderRef })).status()).toBe(201)
          const body = (await (await request.get('/api/account/export')).json()) as {
            readonly favorites: readonly Record<string, unknown>[]
            readonly recentItems: readonly Record<string, unknown>[]
          }
          expect(
            body.favorites
              .map(({ entityType, tableName, entityId }) => ({ entityType, tableName, entityId }))
              .sort((a, b) => String(a.entityId).localeCompare(String(b.entityId)))
          ).toEqual(
            [
              { entityType: 'page', tableName: null, entityId: '/pipeline' },
              { entityType: 'record', tableName: 'tasks', entityId: measure },
            ].sort((a, b) => a.entityId.localeCompare(b.entityId))
          )
          expect(body.recentItems.map(({ viewedAt: _at, ...entry }) => entry)).toEqual([orderRef])
          expect(body.favorites.map((entry) => entry['entityId'])).not.toContain(order)
        })
      }

      // ── Story: what the app keeps about how she reads and is reached

      await test.step('API-ACCOUNT-EXPORT-020: the export lists how far the caller has read each channel, when she was last seen, her notifications and the notification channels she chose, and none of a colleague', async () => {
        await startServerWithSchema(socialExportApp, { freshDatabase: true })
        const bruno = {
          email: 'export-020-bruno@example.com',
          password: 'ExportPassword123!',
          name: 'Bruno Carpenter',
        }
        const ines = {
          email: 'export-020-ines@example.com',
          password: 'ExportPassword123!',
          name: 'Inès Planner',
        }
        const { user: brunoUser } = await createAuthenticatedMember(bruno)
        const { user: inesUser } = await createAuthenticatedMember(ines)
        expect(
          (
            await request.post('/api/tables/channels/records', {
              data: { fields: { name: 'atelier' } },
            })
          ).status()
        ).toBe(201)
        expect(
          (
            await request.post('/api/tables/messages/records', {
              data: { fields: { body: 'Oak boards arrive Monday.', channel: 1 } },
            })
          ).status()
        ).toBe(201)
        for (const [author, mentioned] of [
          [ines, brunoUser.id],
          [bruno, inesUser.id],
        ] as const) {
          await signIn(author)
          const comment = await request.post('/api/tables/channels/records/1/comments', {
            data: { content: `@[${mentioned}] see the delivery note.`, mentions: [mentioned] },
          })
          expect(comment.status()).toBe(201)
        }
        await signIn(bruno)
        expect((await request.post('/api/tables/channels/records/1/read')).status()).toBe(200)
        const off = await request.put('/api/notifications/preferences', {
          data: { preferences: [{ kind: 'mention', channels: { email: false } }] },
        })
        expect(off.status()).toBe(200)
        await page.goto('/')
        const visit = await browser.newContext({ baseURL: new URL(page.url()).origin })
        await visit.request.post('/api/auth/sign-in/email', {
          data: { email: bruno.email, password: bruno.password, rememberMe: false },
        })
        await visitUntilConnected(visit)
        await visit.close()
        await expect
          .poll(
            async () =>
              typeof (
                (await (await request.get('/api/account/export')).json()) as {
                  readonly presence?: { readonly lastSeen: string | null }
                }
              ).presence?.lastSeen,
            { timeout: 15_000 }
          )
          .toBe('string')
        const body = (await (await request.get('/api/account/export')).json()) as {
          readonly readState: readonly Record<string, unknown>[]
          readonly notifications: readonly Record<string, unknown>[]
          readonly notificationPreferences: readonly Record<string, unknown>[]
        }
        expect(body.readState.map(({ table, recordId }) => ({ table, recordId }))).toEqual([
          { table: 'channels', recordId: '1' },
        ])
        expect(body.notifications.map(({ kind, title, read }) => ({ kind, title, read }))).toEqual([
          { kind: 'mention', title: 'Inès Planner mentioned you', read: false },
        ])
        expect(body.notificationPreferences).toEqual([
          { kind: 'mention', channels: { inApp: true, email: false, digest: false } },
        ])
      })

      // ── Story: the answers she gave to approval requests

      await test.step('API-ACCOUNT-EXPORT-021: the export lists her answer to an approval request, a quorum vote included, and none of another approver', async () => {
        await startServerWithSchema(
          {
            name: 'purchase-committee',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              groups: [{ name: 'finance', description: 'Finance' }],
            },
            tables: [
              {
                id: 1,
                name: 'budgets',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
                permissions: {
                  read: ['admin', 'member'],
                  comment: ['admin', 'member'],
                  create: ['admin', 'member'],
                  update: ['admin', 'member'],
                  share: ['admin', 'member'],
                },
              },
            ],
            automations: [
              {
                name: 'committee-sign-off',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'askCommittee',
                    type: 'approval',
                    operator: 'request',
                    props: {
                      approvers: ['lea.fontaine@studio.test', 'hugo.marchand@studio.test'],
                      require: 'all',
                      message: 'Approve the purchase {{trigger.data.title}}?',
                    },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedMember({ email: 'lea.fontaine@studio.test', name: 'Léa Fontaine' })
        await createAuthenticatedMember({
          email: 'hugo.marchand@studio.test',
          name: 'Hugo Marchand',
        })
        const raised = await request.post('/api/automations/committee-sign-off/webhook', {
          data: { title: 'Meeting room screen' },
        })
        const run = (await raised.json()) as { id?: string; runId?: string }
        const runId = (run.id ?? run.runId) as string
        const pending = await executeQuery(
          `SELECT id FROM system.automation_approval_requests WHERE run_id = $1`,
          [runId]
        )
        const approvalId = pending.rows[0]?.id as string
        for (const email of ['lea.fontaine@studio.test', 'hugo.marchand@studio.test']) {
          await signIn({ email, password: 'TestPassword123!' })
          const answered = await request.post(
            `/api/automations/runs/${runId}/approvals/${approvalId}/approve`
          )
          expect(answered.status()).toBe(200)
        }
        await signIn({ email: 'lea.fontaine@studio.test', password: 'TestPassword123!' })
        const body = (await (await request.get('/api/account/export')).json()) as {
          readonly approvalAnswers?: readonly Record<string, unknown>[]
        }
        expect(body.approvalAnswers).toHaveLength(1)
        expect(body.approvalAnswers?.[0]).toMatchObject({
          requestId: approvalId,
          automation: 'committee-sign-off',
          answer: 'approve',
        })
        expect(JSON.stringify(body)).not.toContain('hugo.marchand@studio.test')
      })

      await test.step('API-ACCOUNT-EXPORT-022: the export lists the record shares she made, with whom, and those naming her, without who made them', async () => {
        // The same boot: the committee shares its budget lines
        await createAuthenticatedMember({ email: 'ines.moreau@studio.test', name: 'Inès Moreau' })
        await signIn({ email: 'hugo.marchand@studio.test', password: 'TestPassword123!' })
        const lineOf = async (title: string) => {
          const created = await request.post('/api/tables/budgets/records', {
            data: { fields: { title } },
          })
          expect(created.status()).toBe(201)
          return String(((await created.json()) as { id: string | number }).id)
        }
        const fair = await lineOf('Spring fair 2027')
        const catalogue = await lineOf('Winter catalogue 2027')
        const shareOf = async (recordId: string, data: Readonly<Record<string, unknown>>) => {
          const made = await request.post(`/api/tables/budgets/records/${recordId}/shares`, {
            data: { notify: false, ...data },
          })
          expect(made.status(), await made.text()).toBe(201)
        }
        await shareOf(fair, { email: 'ines.moreau@studio.test', level: 'view' })
        await shareOf(catalogue, { group: 'finance', level: 'comment' })
        await signIn({ email: 'lea.fontaine@studio.test', password: 'TestPassword123!' })
        const rent = await lineOf('Studio rent Q1')
        await shareOf(rent, { email: 'hugo.marchand@studio.test', level: 'edit' })
        await signIn({ email: 'hugo.marchand@studio.test', password: 'TestPassword123!' })
        const his = (await (await request.get('/api/account/export')).json()) as {
          readonly recordShares?: {
            readonly made: readonly Record<string, unknown>[]
            readonly received: readonly Record<string, unknown>[]
          }
        }
        expect(
          his.recordShares?.made.map(({ recordId, recipient }) => [recordId, recipient])
        ).toEqual([
          [catalogue, { kind: 'group', name: 'finance' }],
          [fair, { kind: 'user', email: 'ines.moreau@studio.test' }],
        ])
        expect(his.recordShares?.received.map(({ recordId, level }) => [recordId, level])).toEqual([
          [rent, 'edit'],
        ])
        expect(JSON.stringify(his.recordShares?.received)).not.toContain('lea.fontaine@studio.test')
        expect(JSON.stringify(his.recordShares?.received)).not.toContain('Léa Fontaine')
      })

      // ── Story: the records that are hers, whichever person field names her

      await test.step("API-ACCOUNT-EXPORT-023: `authoredRecords` lists every record erasing the caller would delete: those she created and those a required person field names her in, each once, with the fields she may read; an administrator's export of her lists them whole", async () => {
        // GIVEN: an organiser's assignments, each about one required person, with
        // notes only admins may read, and reviews that name a reviewer optionally
        await startServerWithSchema(
          {
            name: 'account-export-required-person-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'assignments',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text', required: true },
                  { id: 2, name: 'person', type: 'user', required: true },
                  { id: 3, name: 'organiser_notes', type: 'long-text' },
                  { id: 4, name: 'created_by', type: 'created-by' },
                ],
                permissions: {
                  read: 'authenticated',
                  create: ['admin'],
                  update: ['admin'],
                  delete: ['admin'],
                  fields: [{ field: 'organiser_notes', read: ['admin'] }],
                },
              },
              {
                id: 2,
                name: 'reviews',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text', required: true },
                  { id: 2, name: 'reviewer', type: 'user' },
                  { id: 3, name: 'created_by', type: 'created-by' },
                ],
                permissions: {
                  read: 'authenticated',
                  create: ['admin'],
                  update: ['admin'],
                  delete: ['admin'],
                },
              },
            ],
          },
          { freshDatabase: true }
        )
        const admin = await createAuthenticatedAdmin({
          email: 'export-023-organiser@example.com',
          password: 'ExportPassword123!',
          name: 'Olivia Organiser',
        })
        await signOut()
        const bruno = await createAuthenticatedMember({
          email: 'export-023-bruno@example.com',
          password: 'ExportPassword123!',
          name: 'Bruno Assignee',
        })
        await signOut()
        const amara = await createAuthenticatedMember({
          email: 'export-023-amara@example.com',
          password: 'ExportPassword123!',
          name: 'Amara Assignee',
        })

        // GIVEN: the organiser assigned one task to Amara and one to Bruno, Amara
        // filed a self-review about herself, and the organiser named Amara as the
        // optional reviewer of a budget
        await executeQuery(
          `INSERT INTO assignments (title, person, organiser_notes, created_by) VALUES
             ('Read the safety handbook', $1, 'Chase her on Friday', $3),
             ('Sign the travel policy', $2, 'Already reminded twice', $3),
             ('Self-review for October', $1, NULL, $1)`,
          [amara.user.id, bruno.user.id, admin.user.id]
        )
        await executeQuery(
          `INSERT INTO reviews (title, reviewer, created_by) VALUES ('Q3 workshop budget', $1, $2)`,
          [amara.user.id, admin.user.id]
        )

        // WHEN: Amara exports her own data
        const exported = await request.get('/api/account/export')
        expect(exported.status()).toBe(200)
        const body = (await exported.json()) as {
          readonly authoredRecords: readonly {
            readonly tableSlug: string
            readonly fields: Readonly<Record<string, unknown>>
          }[]
        }

        // THEN: both assignments about her are listed, the one she filed only once,
        // and nothing else: not Bruno's, and not the review that names her optionally
        const titles = body.authoredRecords.map(
          (record) => `${record.tableSlug}:${String(record.fields['title'])}`
        )
        expect(titles.sort()).toEqual([
          'assignments:Read the safety handbook',
          'assignments:Self-review for October',
        ])
        const handbook = body.authoredRecords.find(
          (record) => record.fields['title'] === 'Read the safety handbook'
        )
        expect(handbook?.fields).toMatchObject({ person: amara.user.id })

        // AND: the notes her read rules withhold are left out of her export
        expect(handbook?.fields).not.toHaveProperty('organiser_notes')
        const file = JSON.stringify(body)
        expect(file).not.toContain('Chase her on Friday')
        expect(file).not.toContain('Sign the travel policy')
        expect(file).not.toContain('Q3 workshop budget')
        await signOut()

        // WHEN: the organiser exports Amara's data from the operator side
        await signIn({ email: 'export-023-organiser@example.com', password: 'ExportPassword123!' })
        const byAdmin = await request.get(`/api/admin/users/${amara.user.id}/export`)
        expect(byAdmin.status()).toBe(200)
        const adminBody = (await byAdmin.json()) as typeof body

        // THEN: the same two records are listed, this time with the notes
        const adminTitles = adminBody.authoredRecords.map((record) =>
          String(record.fields['title'])
        )
        expect(adminTitles.sort()).toEqual(['Read the safety handbook', 'Self-review for October'])
        const adminHandbook = adminBody.authoredRecords.find(
          (record) => record.fields['title'] === 'Read the safety handbook'
        )
        expect(adminHandbook?.fields).toMatchObject({ organiser_notes: 'Chase her on Friday' })
      })

      // ── Story: a record of a table keyed by several fields

      await test.step('API-ACCOUNT-EXPORT-025: a record of a table keyed by several fields is listed in `authoredRecords` under an id made of its key values, in the order the key declares them', async () => {
        // GIVEN: a project-membership table keyed by the project and the member
        // together, with no `id` column; a primary-key member cannot be empty, so
        // erasing a member deletes her rows and her export must list them
        await startServerWithSchema(
          {
            name: 'account-export-composite-key-app',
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
              {
                id: 2,
                name: 'desk_bookings',
                primaryKey: { type: 'composite', fields: ['desk_code', 'booker'] },
                fields: [
                  { id: 1, name: 'desk_code', type: 'single-line-text', required: true },
                  { id: 2, name: 'booker', type: 'user' },
                  { id: 3, name: 'booked_for', type: 'single-line-text' },
                ],
                permissions: {
                  read: 'authenticated',
                  create: ['admin'],
                  update: ['admin'],
                  delete: ['admin'],
                  fields: [{ field: 'desk_code', read: ['admin'] }],
                },
              },
            ],
          },
          { freshDatabase: true }
        )
        const colleague = await createAuthenticatedAdmin({
          email: 'export-025-colleague@example.com',
          password: 'ExportPassword123!',
          name: 'Colm Colleague',
        })
        await signOut()
        const nadia = await createAuthenticatedUser({
          email: 'export-025-nadia@example.com',
          password: 'ExportPassword123!',
          name: 'Nadia Member',
        })

        // GIVEN: Nadia is a member of two projects, her colleague of one
        await executeQuery(
          `INSERT INTO project_members (project, member, role_label) VALUES
             ('harbour-bridge', $1, 'Site lead'),
             ('river-walk', $1, 'Reviewer'),
             ('harbour-bridge', $2, 'Surveyor')`,
          [nadia.user.id, colleague.user.id]
        )
        // GIVEN: Nadia booked a desk whose code her read rules withhold
        await executeQuery(
          `INSERT INTO desk_bookings (desk_code, booker, booked_for) VALUES ('VAULT-7', $1, 'Monday')`,
          [nadia.user.id]
        )

        // WHEN: Nadia exports her own data
        const exported = await request.get('/api/account/export')
        expect(exported.status()).toBe(200)
        const body = (await exported.json()) as {
          readonly authoredRecords: readonly {
            readonly tableSlug: string
            readonly recordId: string
          }[]
        }

        // THEN: both memberships are listed, each under the JSON text of its key
        // values in the key's declared order, never under a placeholder
        const memberships = body.authoredRecords
          .filter((record) => record.tableSlug === 'project_members')
          .map((record) => record.recordId)
          .sort()
        expect(memberships).toEqual([
          JSON.stringify(['harbour-bridge', nadia.user.id]),
          JSON.stringify(['river-walk', nadia.user.id]),
        ])
        expect(JSON.stringify(body)).not.toContain('"recordId":"undefined"')

        // AND: nothing of the colleague's membership
        expect(JSON.stringify(body)).not.toContain('Surveyor')

        // AND: the booking is listed, its withheld key value written as null,
        // and the withheld value appears nowhere in her export
        const booking = body.authoredRecords.find((record) => record.tableSlug === 'desk_bookings')
        expect(booking?.recordId).toBe(JSON.stringify([null, nadia.user.id]))
        expect(JSON.stringify(body)).not.toContain('VAULT-7')
        await signOut()

        // WHEN: an administrator exports Nadia's data from the operator side
        await signIn({ email: 'export-025-colleague@example.com', password: 'ExportPassword123!' })
        const byAdmin = await request.get(`/api/admin/users/${nadia.user.id}/export`)
        expect(byAdmin.status()).toBe(200)
        const adminBody = (await byAdmin.json()) as typeof body

        // THEN: the booking's id carries the real key value
        const adminBooking = adminBody.authoredRecords.find(
          (record) => record.tableSlug === 'desk_bookings'
        )
        expect(adminBooking?.recordId).toBe(JSON.stringify(['VAULT-7', nadia.user.id]))
      })

      await test.step('API-ACCOUNT-EXPORT-026: the export lists the person’s organisation role, the groups she belongs to and the invitations addressed to her, never who invited her nor another member', async () => {
        // GIVEN: a workshop where the administrator Inès put Mia in the
        // facilitation group, Noah in coaching, and had invited Mia's address
        await startServerWithSchema(
          {
            name: 'workshop-export',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              groups: [{ name: 'facilitation' }, { name: 'coaching' }],
            },
          },
          { freshDatabase: true }
        )
        const { user: ines } = await createAuthenticatedAdmin({
          email: 'ines@workshop.example',
          password: 'ExportPassword123!',
          name: 'Inès Garnier',
        })
        const { user: noah } = await createAuthenticatedUser({
          email: 'noah@workshop.example',
          password: 'ExportPassword123!',
          name: 'Noah Perrin',
        })
        const { user: mia } = await createAuthenticatedUser({
          email: 'mia@workshop.example',
          password: 'ExportPassword123!',
          name: 'Mia Laurent',
        })
        await executeQuery(
          `INSERT INTO auth.invitation (id, organization_id, email, role, status, inviter_id, created_at)
           SELECT 'invitation-to-mia', id, 'mia@workshop.example', 'member', 'accepted', $1, now()
           FROM auth.organization LIMIT 1`,
          [ines.id]
        )
        await signIn({ email: 'ines@workshop.example', password: 'ExportPassword123!' })
        const teams = (await (await request.get('/api/auth/organization/list-teams')).json()) as {
          teams: readonly { id: string; name: string }[]
        }
        const teamOf = (name: string) => teams.teams.find((team) => team.name === name)?.id
        for (const [team, userId] of [
          ['facilitation', mia.id],
          ['coaching', noah.id],
        ] as const) {
          const added = await request.post('/api/auth/organization/add-team-member', {
            data: { teamId: teamOf(team), userId },
          })
          expect(added.status()).toBe(200)
        }

        // WHEN: Mia downloads her data
        await signIn({ email: 'mia@workshop.example', password: 'ExportPassword123!' })
        const response = await request.get('/api/account/export')
        expect(response.status()).toBe(200)
        const body = await response.json()

        // THEN: it states her role in the organisation
        expect(body.organisation).toMatchObject({ role: 'member' })
        expect(typeof body.organisation.joinedAt).toBe('string')

        // AND: the group she belongs to, by name, and no other
        expect(body.groups.map((group: { name: string }) => group.name)).toEqual(['facilitation'])

        // AND: the invitation addressed to her, with its role and status
        expect(body.invitations).toEqual(
          expect.arrayContaining([expect.objectContaining({ role: 'member', status: 'accepted' })])
        )

        // AND: nothing names who invited her or another member
        const text = JSON.stringify(body)
        expect(text).not.toContain('ines@workshop.example')
        expect(text).not.toContain(ines.id)
        expect(text).not.toContain('noah@workshop.example')
      })

      await test.step('API-ACCOUNT-EXPORT-027: the export lists the comments the person wrote and the changes she made to records, by table, record and field, without the values written, and nothing a colleague wrote', async () => {
        // GIVEN: a client book where Mia filed a client and commented on it,
        // and Noah commented on it too
        await startServerWithSchema(
          {
            name: 'client-book-export',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'clients',
                fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
                permissions: {
                  read: 'authenticated',
                  create: 'authenticated',
                  comment: 'authenticated',
                },
              },
            ],
          },
          { freshDatabase: true }
        )
        const { user: noah } = await createAuthenticatedUser({
          email: 'noah@clients.example',
          password: 'ExportPassword123!',
          name: 'Noah Perrin',
        })
        const { user: mia } = await createAuthenticatedUser({
          email: 'mia@clients.example',
          password: 'ExportPassword123!',
          name: 'Mia Laurent',
        })
        const created = await request.post('/api/tables/1/records', {
          data: { fields: { name: 'Boulangerie Ravel' } },
        })
        expect(created.status()).toBe(201)
        await executeQuery(
          `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content, created_at, updated_at)
           VALUES ('cmt_mia', '1', '1', $1, 'Prefers calls after ten', NOW(), NOW()),
                  ('cmt_noah', '1', '1', $2, 'Owes the March invoice', NOW(), NOW())`,
          [mia.id, noah.id]
        )

        // WHEN: Mia downloads her data
        await signIn({ email: 'mia@clients.example', password: 'ExportPassword123!' })
        const response = await request.get('/api/account/export')
        expect(response.status()).toBe(200)
        const body = await response.json()

        // THEN: her comment is there, with its record, and Noah's is not
        expect(body.comments).toEqual([
          expect.objectContaining({
            table: 'clients',
            recordId: '1',
            text: 'Prefers calls after ten',
          }),
        ])
        expect(JSON.stringify(body)).not.toContain('Owes the March invoice')

        // AND: the client she filed is in her activity, by table, record and field, without the value
        expect(body.activity).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ table: 'clients', recordId: '1', fields: ['name'] }),
          ])
        )
        const activityText = JSON.stringify(body.activity)
        expect(activityText).not.toContain('Boulangerie Ravel')
      })

      await test.step('API-ACCOUNT-EXPORT-028: the export lists the files the person attached to her comments, each under its comment by name, the type it was judged to be when stored, and size, also among her uploads, never their bytes, and no file a colleague attached', async () => {
        // GIVEN: a client book where Noah and Mia each commented on a client with a file
        await startServerWithSchema(
          {
            name: 'client-book-attachments',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'clients',
                fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
                permissions: {
                  read: 'authenticated',
                  create: 'authenticated',
                  comment: 'authenticated',
                },
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedUser({
          email: 'noah@clients.example',
          password: 'ExportPassword123!',
          name: 'Noah Perrin',
        })
        expect(
          (
            await request.post('/api/tables/1/records', {
              data: { fields: { name: 'Boulangerie Ravel' } },
            })
          ).status()
        ).toBe(201)
        const noahs = await request.post('/api/tables/1/records/1/comments', {
          multipart: {
            content: 'Overdue invoice attached',
            files: {
              name: 'invoice-march.pdf',
              mimeType: 'application/pdf',
              buffer: Buffer.from('%PDF-1.4\n% March invoice\n%%EOF\n'),
            },
          },
        })
        expect(noahs.status(), await noahs.text()).toBe(201)
        await createAuthenticatedUser({
          email: 'mia@clients.example',
          password: 'ExportPassword123!',
          name: 'Mia Laurent',
        })
        const shopFront = Buffer.from(SHOP_FRONT_JPEG_BASE64, 'base64')
        const mias = await request.post('/api/tables/1/records/1/comments', {
          multipart: {
            content: 'Photo of the new shop front',
            files: { name: 'shop-front.jpg', mimeType: 'image/jpeg', buffer: shopFront },
          },
        })
        expect(mias.status(), await mias.text()).toBe(201)
        const posted = (await mias.json()) as { comment: { attachments?: { type: string }[] } }
        expect(posted.comment.attachments?.[0]?.type).toBe('image/jpeg')

        // WHEN: Mia downloads her data
        await signIn({ email: 'mia@clients.example', password: 'ExportPassword123!' })
        const response = await request.get('/api/account/export')
        expect(response.status()).toBe(200)
        const body = await response.json()

        // THEN: her comment is listed with its file, by name, type and size
        expect(body.comments).toEqual([
          expect.objectContaining({
            table: 'clients',
            recordId: '1',
            text: 'Photo of the new shop front',
            attachments: [
              expect.objectContaining({
                name: 'shop-front.jpg',
                type: 'image/jpeg',
                size: shopFront.length,
              }),
            ],
          }),
        ])

        // AND: the same file is one of her uploads, described once more, never its bytes
        expect(body.files).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              name: 'shop-front.jpg',
              type: 'image/jpeg',
              size: shopFront.length,
            }),
          ])
        )
        expect(JSON.stringify(body)).not.toContain(SHOP_FRONT_JPEG_BASE64.slice(0, 24))

        // AND: nothing of Noah's file is in her export
        expect(JSON.stringify(body)).not.toContain('invoice-march.pdf')
      })
    }
  )

  test(
    'API-ACCOUNT-EXPORT-011: audit entries written in the same instant are listed by id, newest first, identically on every export',
    { tag: ['@spec', '@domain:api'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An admin whose trail holds one later entry and three entries
      // stamped with the same instant, written in an order that matches
      // neither id order
      await startServerWithSchema({
        name: 'account-export-order-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      const admin = await createAuthenticatedAdmin({
        email: 'export-order-admin@example.com',
        password: 'AdminPass123!',
        name: 'Order Admin',
      })
      await seedSameInstantEntries(executeQuery, admin.user.id)

      // WHEN: The admin exports their data twice
      const first = await exportedResourceOrder(() => page.request.get('/api/account/export'))
      const second = await exportedResourceOrder(() => page.request.get('/api/account/export'))

      // THEN: the later entry comes first, then the three same-instant entries
      // by id, highest first — and the second export lists them identically
      const seeded = first.filter((id) => typeof id === 'string' && id.startsWith('member-'))
      expect(seeded).toEqual(['member-later', 'member-c', 'member-b', 'member-a'])
      expect(second).toEqual(first)
    }
  )

  // ============================================================================
  // AI footprint (-012 … -017): read with the predicates erasure uses
  // ============================================================================

  test(
    'API-ACCOUNT-EXPORT-012: aiConversations lists each conversation of the caller with its messages in order and the ids of the files sent in it',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A sales rep who asked the quote assistant for a renewal quote,
      // attached last year's quote, and got an answer after one tool call
      await startServerWithSchema({
        name: 'account-export-ai-conversations-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      const camille = await createAuthenticatedUser({
        email: 'export-012-camille@example.com',
        password: 'ExportPassword123!',
        name: 'Camille Sales',
      })
      await seedAiFootprint(executeQuery, {
        id: camille.user.id,
        email: 'export-012-camille@example.com',
        tag: 'camille',
      })

      // WHEN: She exports her data
      const response = await request.get('/api/account/export')
      expect(response.status()).toBe(200)
      const body = (await response.json()) as AiExportSections

      // THEN: The conversation is exported with its header and the id of the
      // file she sent in it, without the store's own metadata
      expect(body.aiConversations).toHaveLength(1)
      const conversation = body.aiConversations?.[0] ?? {}
      expect(conversation).toMatchObject({
        id: 'camille-conv',
        sessionId: 'camille-session',
        agentName: 'quote-assistant',
        title: 'Renewal quote (camille)',
        startedAt: expect.stringMatching(ISO_INSTANT),
        lastActivityAt: expect.stringMatching(ISO_INSTANT),
        attachmentIds: ['camille-att'],
      })
      expect(conversation).not.toHaveProperty('metadata')

      // THEN: Every message is there, oldest first, verbatim — what she typed
      // and what the assistant answered her
      const messages = conversation['messages'] as ReadonlyArray<Record<string, unknown>>
      expect(messages.map((message) => message['id'])).toEqual([
        'camille-msg-1',
        'camille-msg-2',
        'camille-msg-3',
      ])
      expect(messages[0]).toEqual({
        id: 'camille-msg-1',
        role: 'user',
        content: 'Draft the renewal quote for Dupont SARL (camille).',
        status: 'complete',
        model: null,
        toolCalls: null,
        sentAt: expect.stringMatching(ISO_INSTANT),
      })
      expect(messages[2]).toMatchObject({
        role: 'assistant',
        content: 'Here is the renewal quote for Dupont SARL, 4 200 EUR excl. VAT (camille).',
        model: 'llama3',
      })

      // THEN: The tool call the assistant made is listed by name and id only:
      // its arguments named a contact who is not the caller
      expect(messages[1]?.['toolCalls']).toEqual([{ id: 'camille-call-1', name: 'list_records' }])
      expect(JSON.stringify(body.aiConversations)).not.toContain('Bob Martin')
    }
  )

  test(
    'API-ACCOUNT-EXPORT-013: aiFacts lists what agents remember about the caller without the store metadata',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: The quote assistant remembered one preference of the caller
      await startServerWithSchema({
        name: 'account-export-ai-facts-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      const camille = await createAuthenticatedUser({
        email: 'export-013-camille@example.com',
        password: 'ExportPassword123!',
        name: 'Camille Sales',
      })
      await seedAiFootprint(executeQuery, {
        id: camille.user.id,
        email: 'export-013-camille@example.com',
        tag: 'camille',
      })

      // WHEN: She exports her data
      const response = await request.get('/api/account/export')
      expect(response.status()).toBe(200)
      const body = (await response.json()) as AiExportSections

      // THEN: The fact is exported as the agent stored it, with where it is
      // kept and when it was learned — and nothing else
      expect(body.aiFacts).toEqual([
        {
          id: 'camille-fact',
          namespace: 'sales',
          agentName: 'quote-assistant',
          fact: 'Prefers quotes in euros with VAT shown separately (camille)',
          learnedAt: expect.stringMatching(ISO_INSTANT),
        },
      ])
    }
  )

  test(
    'API-ACCOUNT-EXPORT-014: aiActivity lists every activity entry naming the caller, newest first, including an agent action that names her address',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: The AI activity feed holds a chat turn naming the caller by id,
      // a chat mutation naming her by address, and an agent action whose
      // actor is the agent but which names her address as the person it
      // acted for
      await startServerWithSchema({
        name: 'account-export-ai-activity-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      const camille = await createAuthenticatedUser({
        email: 'export-014-camille@example.com',
        password: 'ExportPassword123!',
        name: 'Camille Sales',
      })
      await seedAiFootprint(executeQuery, {
        id: camille.user.id,
        email: 'export-014-camille@example.com',
        tag: 'camille',
      })

      // WHEN: She exports her data
      const response = await request.get('/api/account/export')
      expect(response.status()).toBe(200)
      const body = (await response.json()) as AiExportSections

      // THEN: All three entries are exported, newest first: what happened, to
      // which table, when, and which agent acted when it was not her — the
      // export reads exactly the rows erasure deletes. Her own id and address
      // are left out: every entry listed names her.
      const entries = body.aiActivity ?? []
      expect(entries.map(({ surface: _surface, ...entry }) => entry)).toEqual([
        {
          action: 'ai.agent.action',
          targetTable: 'quotes',
          agentName: 'quote-assistant',
          occurredAt: expect.stringMatching(ISO_INSTANT),
        },
        {
          action: 'ai.chat.mutation',
          targetTable: 'quotes',
          agentName: null,
          occurredAt: expect.stringMatching(ISO_INSTANT),
        },
        {
          action: 'ai.chat.message',
          targetTable: null,
          agentName: null,
          occurredAt: expect.stringMatching(ISO_INSTANT),
        },
      ])
      expect(JSON.stringify(entries)).not.toContain('export-014-camille@example.com')

      // THEN: The agent action says which surface started the agent's turn —
      // here a chat — while her own chat entries, which no agent ran, carry none
      expect(entries[0]?.['surface']).toBe('chat')
      expect(entries.slice(1).map((entry) => entry['surface'] ?? null)).toEqual([null, null])
    }
  )

  test(
    'API-ACCOUNT-EXPORT-015: aiToolCalls lists the tool calls the caller made, without the payloads the tools read or wrote',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: The caller's MCP client updated a contact, then hit an error on
      // a second call; and an API token whose tag equals her id made a third
      await startServerWithSchema({
        name: 'account-export-ai-tool-calls-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      const camille = await createAuthenticatedUser({
        email: 'export-015-camille@example.com',
        password: 'ExportPassword123!',
        name: 'Camille Sales',
      })
      await seedAiFootprint(executeQuery, {
        id: camille.user.id,
        email: 'export-015-camille@example.com',
        tag: 'camille',
      })

      // WHEN: She exports her data
      const response = await request.get('/api/account/export')
      expect(response.status()).toBe(200)
      const body = (await response.json()) as AiExportSections

      // THEN: Her two calls are listed, newest first: what ran, as which role,
      // through which door, how it ended and how long it took
      expect(body.aiToolCalls).toEqual([
        {
          id: 'camille-tool-error',
          toolName: 'records.list',
          callerRole: 'member',
          transport: 'streamable-http',
          sessionId: 'camille-mcp',
          outcome: 'error',
          errorCode: -32_602,
          latencyMs: 4,
          calledAt: expect.stringMatching(ISO_INSTANT),
        },
        {
          id: 'camille-tool-ok',
          toolName: 'records.update',
          callerRole: 'member',
          transport: 'streamable-http',
          sessionId: 'camille-mcp',
          outcome: 'success',
          errorCode: null,
          latencyMs: 18,
          calledAt: expect.stringMatching(ISO_INSTANT),
        },
      ])

      // THEN: Nothing the tools carried reaches the file — not the contact
      // they wrote, not the error text that quoted it — and the token's call
      // is not hers
      expect(JSON.stringify(body.aiToolCalls)).not.toContain('Bob Martin')
      expect(JSON.stringify(body.aiToolCalls)).not.toContain('camille-tool-token')
    }
  )

  test(
    'API-ACCOUNT-EXPORT-016: the AI sections of an export never list another user conversations, facts, activity or tool calls',
    { tag: ['@spec', '@domain:api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      executeQuery,
      signOut,
      signIn,
    }) => {
      // GIVEN: Two colleagues who both used the quote assistant
      await startServerWithSchema({
        name: 'account-export-ai-isolation-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      const bastien = await createAuthenticatedUser({
        email: 'export-016-bastien@example.com',
        password: 'ExportPassword123!',
        name: 'Bastien Sales',
      })
      await signOut()
      const camille = await createAuthenticatedUser({
        email: 'export-016-camille@example.com',
        password: 'ExportPassword123!',
        name: 'Camille Sales',
      })
      await seedAiFootprint(executeQuery, {
        id: bastien.user.id,
        email: 'export-016-bastien@example.com',
        tag: 'bastien',
      })
      await seedAiFootprint(executeQuery, {
        id: camille.user.id,
        email: 'export-016-camille@example.com',
        tag: 'camille',
      })

      // WHEN: Camille exports her data
      const camilleResponse = await request.get('/api/account/export')
      expect(camilleResponse.status()).toBe(200)
      const camilleBody = (await camilleResponse.json()) as AiExportSections

      // THEN: Her own rows are there (positive control — empty sections would
      // pass the exclusion below while exporting nothing)
      expect(camilleBody.aiConversations?.map((c) => c['id'])).toEqual(['camille-conv'])
      expect(camilleBody.aiFacts?.map((f) => f['id'])).toEqual(['camille-fact'])
      expect(camilleBody.aiActivity).toHaveLength(3)
      expect(camilleBody.aiToolCalls?.map((t) => t['id'])).toEqual([
        'camille-tool-error',
        'camille-tool-ok',
      ])

      // THEN: Not one of Bastien's rows appears in any AI section
      const camilleAi = JSON.stringify([
        camilleBody.aiConversations,
        camilleBody.aiFacts,
        camilleBody.aiActivity,
        camilleBody.aiToolCalls,
      ])
      expect(camilleAi).not.toContain('bastien')

      // AND: Bastien's own export holds his rows and none of Camille's
      await signOut()
      await signIn({ email: 'export-016-bastien@example.com', password: 'ExportPassword123!' })
      const bastienResponse = await request.get('/api/account/export')
      expect(bastienResponse.status()).toBe(200)
      const bastienBody = (await bastienResponse.json()) as AiExportSections
      expect(bastienBody.aiConversations?.map((c) => c['id'])).toEqual(['bastien-conv'])
      expect(
        JSON.stringify([
          bastienBody.aiConversations,
          bastienBody.aiFacts,
          bastienBody.aiActivity,
          bastienBody.aiToolCalls,
        ])
      ).not.toContain('camille')
    }
  )

  test(
    'API-ACCOUNT-EXPORT-017: every AI row the export listed is hard-deleted when the account is erased, agent entries naming him included, and a colleague rows stay',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery, signOut }) => {
      // GIVEN: A colleague with her own AI footprint, and the caller with his
      await startServerWithSchema({
        name: 'account-export-ai-erasure-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      const camille = await createAuthenticatedUser({
        email: 'export-017-camille@example.com',
        password: 'ExportPassword123!',
        name: 'Camille Sales',
      })
      await signOut()
      const bastien = await createAuthenticatedUser({
        email: 'export-017-bastien@example.com',
        password: 'ExportPassword123!',
        name: 'Bastien Sales',
      })
      await seedAiFootprint(executeQuery, {
        id: camille.user.id,
        email: 'export-017-camille@example.com',
        tag: 'camille',
      })
      await seedAiFootprint(executeQuery, {
        id: bastien.user.id,
        email: 'export-017-bastien@example.com',
        tag: 'bastien',
      })

      // GIVEN: His export lists his AI footprint — the rows erasure must reach
      const exported = (await (await request.get('/api/account/export')).json()) as AiExportSections
      expect(exported.aiConversations?.map((c) => c['id'])).toEqual(['bastien-conv'])
      expect(exported.aiFacts?.map((f) => f['id'])).toEqual(['bastien-fact'])
      expect(exported.aiActivity).toHaveLength(3)
      expect(exported.aiToolCalls).toHaveLength(2)

      // WHEN: He erases his account and the grace window has passed
      const schedule = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(schedule.status()).toBe(202)
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = $1`,
        [bastien.user.id]
      )
      const purge = await request.post('/api/account/purge-due', {
        headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
      })
      expect(purge.status()).toBe(200)

      // THEN: Every AI row that named him is gone — messages with their
      // conversation, the fact, his activity entries (the agent's action
      // that named his address too) and his tool calls
      const left = await executeQuery(
        `SELECT
           (SELECT count(*) FROM system.ai_conversations WHERE id = 'bastien-conv') AS conversations,
           (SELECT count(*) FROM system.ai_messages WHERE id LIKE 'bastien-msg-%') AS messages,
           (SELECT count(*) FROM system.ai_facts WHERE id = 'bastien-fact') AS facts,
           (SELECT count(*) FROM system.ai_activity_logs WHERE id IN ('bastien-act-by-id', 'bastien-act-by-address', 'bastien-act-agent')) AS activity,
           (SELECT count(*) FROM system.ai_tool_calls WHERE id IN ('bastien-tool-ok', 'bastien-tool-error')) AS tool_calls`
      )
      expect(
        Object.fromEntries(Object.entries(left.rows[0] ?? {}).map(([k, v]) => [k, Number(v)]))
      ).toEqual({ conversations: 0, messages: 0, facts: 0, activity: 0, tool_calls: 0 })

      // THEN: His colleague's footprint is untouched — erasure removed his
      // rows, not every AI row
      const kept = await executeQuery(
        `SELECT
           (SELECT count(*) FROM system.ai_messages WHERE id LIKE 'camille-msg-%') AS messages,
           (SELECT count(*) FROM system.ai_facts WHERE id = 'camille-fact') AS facts,
           (SELECT count(*) FROM system.ai_activity_logs WHERE id LIKE 'camille-act-%') AS activity,
           (SELECT count(*) FROM system.ai_tool_calls WHERE id LIKE 'camille-tool-%') AS tool_calls`
      )
      expect(
        Object.fromEntries(Object.entries(kept.rows[0] ?? {}).map(([k, v]) => [k, Number(v)]))
      ).toEqual({ messages: 3, facts: 1, activity: 3, tool_calls: 3 })
    }
  )

  test(
    'API-ACCOUNT-EXPORT-018: authoredRecords applies the caller read rules: a field, a link to many records, a count or a lookup she may not read is left out, and every field she may read stays in',
    { tag: ['@spec', '@domain:api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
    }) => {
      // GIVEN: a joinery's quotes, open to every signed-in member, whose margin
      // only admins may read. A quote is visited (visits: an admin-only table),
      // counts its visits, links its suppliers through an admin-only field and
      // copies their names through a lookup
      await startServerWithSchema({
        name: 'account-export-read-rules-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'quotes',
            fields: [
              { id: 1, name: 'reference', type: 'single-line-text', required: true },
              { id: 2, name: 'client', type: 'single-line-text' },
              { id: 3, name: 'margin', type: 'decimal' },
              {
                id: 4,
                name: 'site_visits',
                type: 'relationship',
                relatedTable: 'site_visits',
                relationType: 'one-to-many',
                reciprocalField: 'quote',
                displayField: 'title',
              },
              { id: 5, name: 'visit_count', type: 'count', relationshipField: 'site_visits' },
              {
                id: 6,
                name: 'suppliers',
                type: 'relationship',
                relatedTable: 'suppliers',
                relationType: 'many-to-many',
                reciprocalField: 'quotes',
                displayField: 'name',
              },
              {
                id: 7,
                name: 'supplier_names',
                type: 'lookup',
                relationshipField: 'suppliers',
                relatedField: 'name',
              },
              { id: 8, name: 'created_by', type: 'created-by' },
            ],
            permissions: {
              read: 'authenticated',
              create: 'authenticated',
              update: ['admin'],
              delete: ['admin'],
              fields: [
                { field: 'margin', read: ['admin'] },
                { field: 'suppliers', read: ['admin'] },
              ],
            },
          },
          {
            id: 2,
            name: 'site_visits',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'quote',
                type: 'relationship',
                relatedTable: 'quotes',
                relationType: 'many-to-one',
                displayField: 'reference',
              },
            ],
            permissions: {
              read: ['admin'],
              create: ['admin'],
              update: ['admin'],
              delete: ['admin'],
            },
          },
          {
            id: 3,
            name: 'suppliers',
            fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
            permissions: {
              read: 'authenticated',
              create: ['admin'],
              update: ['admin'],
              delete: ['admin'],
            },
          },
        ],
      })

      // GIVEN: an admin
      await createAuthenticatedAdmin({
        email: 'export-018-admin@example.com',
        password: 'ExportPassword123!',
        name: 'Workshop Admin',
      })
      await signOut()

      // GIVEN: Hugo, a member, writes quote DV-2026-0142 for a client
      await createAuthenticatedMember({
        email: 'export-018-hugo@example.com',
        password: 'ExportPassword123!',
        name: 'Hugo Estimator',
      })
      const created = await request.post('/api/tables/quotes/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { reference: 'DV-2026-0142', client: 'Maison Lefort' } },
      })
      expect(created.status(), await created.text()).toBe(201)
      await signOut()

      // GIVEN: the admin prices it, books two visits and links the sawmill
      await signIn({ email: 'export-018-admin@example.com', password: 'ExportPassword123!' })
      for (const [table, data] of [
        ['suppliers', { name: 'Scierie du Hainaut' }],
        ['site_visits', { title: 'Kitchen survey, 14 Oct', quote: 1 }],
        ['site_visits', { title: 'Worktop template, 22 Oct', quote: 1 }],
      ] as const) {
        const posted = await request.post(`/api/tables/${table}/records`, {
          data: { fields: data },
        })
        expect(posted.status(), await posted.text()).toBe(201)
      }
      const priced = await request.patch('/api/tables/quotes/records/1', {
        data: { fields: { margin: 1840.5, suppliers: [1] } },
      })
      expect(priced.ok(), await priced.text()).toBe(true)

      // CONTROL: the admin reads the margin, the count and the supplier's name
      const asAdmin = (await (await request.get('/api/tables/quotes/records/1')).json()) as {
        readonly fields: Readonly<Record<string, unknown>>
      }
      expect(Number(asAdmin.fields['margin'])).toBe(1840.5)
      expect(Number(asAdmin.fields['visit_count'])).toBe(2)
      expect(JSON.stringify(asAdmin.fields['supplier_names'])).toContain('Scierie du Hainaut')
      await signOut()

      // WHEN: Hugo signs back in and exports his data
      await signIn({ email: 'export-018-hugo@example.com', password: 'ExportPassword123!' })

      // CONTROL: the records API hands him his quote without what he may not read
      const asHugo = (await (await request.get('/api/tables/quotes/records/1')).json()) as {
        readonly fields: Readonly<Record<string, unknown>>
      }
      expect(Object.keys(asHugo.fields).sort()).toEqual(['client', 'reference'])

      const exported = await request.get('/api/account/export')
      expect(exported.status()).toBe(200)
      const body = (await exported.json()) as {
        readonly authoredRecords: readonly {
          readonly tableSlug: string
          readonly fields: Readonly<Record<string, unknown>>
        }[]
      }

      // THEN: his quote is exported with every field he may read
      expect(body.authoredRecords).toHaveLength(1)
      const [quote] = body.authoredRecords
      expect(quote?.tableSlug).toBe('quotes')
      expect(quote?.fields).toMatchObject({ reference: 'DV-2026-0142', client: 'Maison Lefort' })
      expect(quote?.fields).toHaveProperty('created_by')

      // AND: without the margin, either link, the count or the lookup
      for (const withheld of [
        'margin',
        'site_visits',
        'visit_count',
        'suppliers',
        'supplier_names',
      ]) {
        expect(quote?.fields).not.toHaveProperty(withheld)
      }
      const file = JSON.stringify(body)
      expect(file).not.toContain('1840.5')
      expect(file).not.toContain('Scierie du Hainaut')
      expect(file).not.toContain('Kitchen survey')
    }
  )

  test(
    'API-ACCOUNT-EXPORT-019: the export lists the records and pages the caller keeps among her favorites and those she opened recently, each with its table and its time, and none of a colleague',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, signIn, signOut }) => {
      // GIVEN: a joinery's tasks, open to every signed-in member, and a
      // pipeline page
      await startServerWithSchema({
        name: 'account-export-favorites-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
            permissions: {
              read: 'authenticated',
              create: 'authenticated',
              update: 'authenticated',
              delete: ['admin'],
            },
          },
        ],
      })

      // GIVEN: Bruno, a colleague, writes two tasks, stars the second and opens it
      await createAuthenticatedMember({
        email: 'export-019-bruno@example.com',
        password: 'ExportPassword123!',
        name: 'Bruno Carpenter',
      })
      const taskIds: string[] = []
      for (const title of ['Measure the Lefort kitchen', 'Order oak worktop']) {
        const created = await request.post('/api/tables/tasks/records', {
          data: { fields: { title } },
        })
        expect(created.status(), await created.text()).toBe(201)
        taskIds.push(String(((await created.json()) as { readonly id: string | number }).id))
      }
      const [measure, order] = taskIds as [string, string]
      const keep = (list: string, data: Record<string, unknown>) => request.post(list, { data })
      expect(
        (
          await keep('/api/favorites', {
            entityType: 'record',
            entityId: order,
            tableName: 'tasks',
          })
        ).status()
      ).toBe(201)
      expect(
        (
          await keep('/api/recent', { entityType: 'record', entityId: order, tableName: 'tasks' })
        ).status()
      ).toBe(201)
      await signOut()

      // GIVEN: Inès stars the first task and the pipeline page, and opens the
      // second task
      await createAuthenticatedMember({
        email: 'export-019-ines@example.com',
        password: 'ExportPassword123!',
        name: 'Inès Planner',
      })
      expect(
        (
          await keep('/api/favorites', {
            entityType: 'record',
            entityId: measure,
            tableName: 'tasks',
          })
        ).status()
      ).toBe(201)
      expect(
        (await keep('/api/favorites', { entityType: 'page', entityId: '/pipeline' })).status()
      ).toBe(201)
      expect(
        (
          await keep('/api/recent', { entityType: 'record', entityId: order, tableName: 'tasks' })
        ).status()
      ).toBe(201)

      // CONTROL: her favorites list names her task and her page
      const listed = (await (await request.get('/api/favorites')).json()) as {
        readonly entityId: string
      }[]
      expect(listed.map((entry) => entry.entityId).sort()).toEqual([measure, '/pipeline'].sort())

      // WHEN: she exports her data
      const exported = await request.get('/api/account/export')
      expect(exported.status()).toBe(200)
      const body = (await exported.json()) as {
        readonly favorites?: readonly Record<string, unknown>[]
        readonly recentItems?: readonly Record<string, unknown>[]
      }

      // THEN: her two favorites are listed, each with its table and the time she kept it
      const isoTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/
      const favorites = [...(body.favorites ?? [])].sort((a, b) =>
        String(a['entityId']).localeCompare(String(b['entityId']))
      )
      expect(favorites.map(({ createdAt: _at, ...entry }) => entry)).toEqual(
        [
          { entityType: 'page', tableName: null, entityId: '/pipeline' },
          { entityType: 'record', tableName: 'tasks', entityId: measure },
        ].sort((a, b) => a.entityId.localeCompare(b.entityId))
      )
      for (const favorite of favorites) expect(String(favorite['createdAt'])).toMatch(isoTime)

      // AND: the task she opened is listed among her recent items, with the time she opened it
      expect(body.recentItems?.map(({ viewedAt: _at, ...entry }) => entry)).toEqual([
        { entityType: 'record', tableName: 'tasks', entityId: order },
      ])
      expect(String(body.recentItems?.[0]?.['viewedAt'])).toMatch(isoTime)

      // AND: Bruno's favorite is not hers
      expect(favorites.map((favorite) => favorite['entityId'])).not.toContain(order)

      // CONTROL: Bruno's export lists his own favorite
      await signIn({ email: 'export-019-bruno@example.com', password: 'ExportPassword123!' })
      const his = (await (await request.get('/api/account/export')).json()) as {
        readonly favorites?: readonly Record<string, unknown>[]
      }
      expect(his.favorites?.map((favorite) => favorite['entityId'])).toEqual([order])
    }
  )

  test(
    'API-ACCOUNT-EXPORT-020: the export lists how far the caller has read each channel, when she was last seen, her notifications and the notification channels she chose, and none of a colleague',
    { tag: ['@spec', '@domain:api'] },
    async ({
      page,
      browser,
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: a studio that keeps read state on channels, last seen and mention notifications
      await startServerWithSchema(socialExportApp)
      const bruno = {
        email: 'export-020-bruno@example.com',
        password: 'ExportPassword123!',
        name: 'Bruno Carpenter',
      }
      const ines = {
        email: 'export-020-ines@example.com',
        password: 'ExportPassword123!',
        name: 'Inès Planner',
      }
      const { user: brunoUser } = await createAuthenticatedMember(bruno)
      const { user: inesUser } = await createAuthenticatedMember(ines)
      const channel = await request.post('/api/tables/channels/records', {
        data: { fields: { name: 'atelier' } },
      })
      expect(channel.status()).toBe(201)
      const message = await request.post('/api/tables/messages/records', {
        data: { fields: { body: 'Oak boards arrive Monday.', channel: 1 } },
      })
      expect(message.status()).toBe(201)
      // Inès mentions Bruno, and Bruno mentions Inès: each has one notification
      for (const [author, mentioned] of [
        [ines, brunoUser.id],
        [bruno, inesUser.id],
      ] as const) {
        await signIn(author)
        const comment = await request.post('/api/tables/channels/records/1/comments', {
          data: { content: `@[${mentioned}] see the delivery note.`, mentions: [mentioned] },
        })
        expect(comment.status()).toBe(201)
      }

      // AND: Bruno reads #atelier, turns email off for mentions, and leaves after a visit
      await signIn(bruno)
      expect((await request.post('/api/tables/channels/records/1/read')).status()).toBe(200)
      expect(
        (
          await request.put('/api/notifications/preferences', {
            data: { preferences: [{ kind: 'mention', channels: { email: false } }] },
          })
        ).status()
      ).toBe(200)
      await page.goto('/')
      const visit = await browser.newContext({ baseURL: new URL(page.url()).origin })
      expect(
        (
          await visit.request.post('/api/auth/sign-in/email', {
            data: { email: bruno.email, password: bruno.password, rememberMe: false },
          })
        ).status()
      ).toBe(200)
      await visitUntilConnected(visit)
      await visit.close()
      await expect
        .poll(
          async () => {
            const body = (await (await request.get('/api/account/export')).json()) as {
              readonly presence?: { readonly lastSeen: string | null }
            }
            return typeof body.presence?.lastSeen
          },
          { timeout: 15_000 }
        )
        .toBe('string')

      // WHEN: Bruno exports his data
      const exported = await request.get('/api/account/export')
      expect(exported.status()).toBe(200)
      const body = (await exported.json()) as {
        readonly readState: readonly Record<string, unknown>[]
        readonly notifications: readonly Record<string, unknown>[]
        readonly notificationPreferences: readonly Record<string, unknown>[]
      }

      // THEN: his read position on #atelier, his notification and his preference are listed
      expect(body.readState.map(({ table, recordId }) => ({ table, recordId }))).toEqual([
        { table: 'channels', recordId: '1' },
      ])
      expect(typeof body.readState[0]?.['lastReadAt']).toBe('string')
      expect(body.notifications.map(({ kind, title, read }) => ({ kind, title, read }))).toEqual([
        { kind: 'mention', title: 'Inès Planner mentioned you', read: false },
      ])
      expect(body.notificationPreferences).toEqual([
        { kind: 'mention', channels: { inApp: true, email: false, digest: false } },
      ])

      // AND: nothing of Inès's — her notification names Bruno, and is not his
      expect(JSON.stringify(body.notifications)).not.toContain('Bruno Carpenter mentioned you')
    }
  )

  test(
    "API-ACCOUNT-EXPORT-021: Payload `approvalAnswers` lists each answer the caller gave to an approval request, a vote of a quorum included, with its request, its automation, her answer and when, and lists no other approver's answer",
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, signIn, executeQuery }) => {
      // GIVEN: a purchase committee where Léa and Hugo must both approve, and
      // both approved the meeting room screen
      await startServerWithSchema({
        name: 'purchase-committee',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'committee-sign-off',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'askCommittee',
                type: 'approval',
                operator: 'request',
                props: {
                  approvers: ['lea.fontaine@studio.test', 'hugo.marchand@studio.test'],
                  require: 'all',
                  message: 'Approve the purchase {{trigger.data.title}}?',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedMember({ email: 'lea.fontaine@studio.test', name: 'Léa Fontaine' })
      await createAuthenticatedMember({ email: 'hugo.marchand@studio.test', name: 'Hugo Marchand' })
      const raised = await request.post('/api/automations/committee-sign-off/webhook', {
        data: { title: 'Meeting room screen' },
      })
      const run = (await raised.json()) as { id?: string; runId?: string }
      const runId = (run.id ?? run.runId) as string
      const pending = await executeQuery(
        `SELECT id FROM system.automation_approval_requests WHERE run_id = $1`,
        [runId]
      )
      const approvalId = pending.rows[0]?.id as string
      for (const email of ['lea.fontaine@studio.test', 'hugo.marchand@studio.test']) {
        await signIn({ email, password: 'TestPassword123!' })
        const answered = await request.post(
          `/api/automations/runs/${runId}/approvals/${approvalId}/approve`
        )
        expect(answered.status()).toBe(200)
      }

      // WHEN: Léa exports her data
      await signIn({ email: 'lea.fontaine@studio.test', password: 'TestPassword123!' })
      const exported = await request.get('/api/account/export')
      expect(exported.status()).toBe(200)
      const body = (await exported.json()) as {
        readonly approvalAnswers?: readonly Record<string, unknown>[]
      }

      // THEN: her one answer is listed, with its request, automation and time
      expect(body.approvalAnswers).toHaveLength(1)
      expect(body.approvalAnswers?.[0]).toMatchObject({
        requestId: approvalId,
        automation: 'committee-sign-off',
        answer: 'approve',
      })
      expect(Number.isNaN(Date.parse(String(body.approvalAnswers?.[0]?.['answeredAt'])))).toBe(
        false
      )

      // AND: nothing of Hugo's answer to the same request
      expect(JSON.stringify(body)).not.toContain('hugo.marchand@studio.test')
    }
  )

  test(
    'API-ACCOUNT-EXPORT-022: Payload `recordShares` lists the shares the caller made, each with the address or group she shared with, and the shares naming her, without the name or address of the person who made them',
    { tag: ['@spec', '@domain:api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: a budgets table members may share, and three people
      await startServerWithSchema({
        name: 'atelier-budgets',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'finance', description: 'Finance' }],
        },
        tables: [
          {
            id: 1,
            name: 'budgets',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
            permissions: {
              read: ['admin', 'member'],
              comment: ['admin', 'member'],
              create: ['admin', 'member'],
              update: ['admin', 'member'],
              share: ['admin', 'member'],
            },
          },
        ],
      })
      const hugo = {
        email: 'export-022-hugo@atelier-nord.example',
        password: 'ExportPassword123!',
        name: 'Hugo Lambert',
      }
      const ines = {
        email: 'export-022-ines@atelier-nord.example',
        password: 'ExportPassword123!',
        name: 'Inès Moreau',
      }
      const clara = {
        email: 'export-022-clara@atelier-nord.example',
        password: 'ExportPassword123!',
        name: 'Clara Weber',
      }
      await createAuthenticatedAdmin({ email: 'export-022-odile@atelier-nord.example' })
      await createAuthenticatedViewer(ines)
      await createAuthenticatedMember(clara)
      await createAuthenticatedMember(hugo)

      // AND: Hugo shares the spring fair with Inès until year end, and the
      // winter catalogue with the finance group
      const lines: string[] = []
      for (const title of ['Spring fair 2027', 'Winter catalogue 2027']) {
        const created = await request.post('/api/tables/budgets/records', {
          data: { fields: { title } },
        })
        expect(created.status()).toBe(201)
        lines.push(String(((await created.json()) as { id: string | number }).id))
      }
      const [fair, catalogue] = lines as [string, string]
      const until = '2026-12-31T23:00:00.000Z'
      const toInes = await request.post(`/api/tables/budgets/records/${fair}/shares`, {
        data: { email: ines.email, level: 'view', expiresAt: until, notify: false },
      })
      expect(toInes.status(), await toInes.text()).toBe(201)
      const toFinance = await request.post(`/api/tables/budgets/records/${catalogue}/shares`, {
        data: { group: 'finance', level: 'comment' },
      })
      expect(toFinance.status(), await toFinance.text()).toBe(201)

      // AND: Clara shares the winter catalogue with Hugo
      await signIn(clara)
      const clarasLine = await request.post('/api/tables/budgets/records', {
        data: { fields: { title: 'Studio rent Q1' } },
      })
      const rent = String(((await clarasLine.json()) as { id: string | number }).id)
      const toHugo = await request.post(`/api/tables/budgets/records/${rent}/shares`, {
        data: { email: hugo.email, level: 'edit', notify: false },
      })
      expect(toHugo.status(), await toHugo.text()).toBe(201)

      // WHEN: Hugo exports his data
      await signIn(hugo)
      const his = (await (await request.get('/api/account/export')).json()) as {
        readonly recordShares?: {
          readonly made: readonly Record<string, unknown>[]
          readonly received: readonly Record<string, unknown>[]
        }
      }

      // THEN: the two shares he made, newest first, each naming who he shared with
      expect(
        his.recordShares?.made.map(({ table, recordId, level, recipient, expiresAt }) => ({
          table,
          recordId,
          level,
          recipient,
          expiresAt: expiresAt === null ? null : new Date(String(expiresAt)).toISOString(),
        }))
      ).toEqual([
        {
          table: 'budgets',
          recordId: catalogue,
          level: 'comment',
          recipient: { kind: 'group', name: 'finance' },
          expiresAt: null,
        },
        {
          table: 'budgets',
          recordId: fair,
          level: 'view',
          recipient: { kind: 'user', email: ines.email },
          expiresAt: until,
        },
      ])

      // AND: the one share naming him, with neither Clara's name nor her address
      expect(
        his.recordShares?.received.map(({ table, recordId, level }) => ({ table, recordId, level }))
      ).toEqual([{ table: 'budgets', recordId: rent, level: 'edit' }])
      const received = JSON.stringify(his.recordShares?.received)
      expect(received).not.toContain(clara.email)
      expect(received).not.toContain(clara.name)

      // WHEN: Inès exports hers
      await signIn(ines)
      const hers = (await (await request.get('/api/account/export')).json()) as {
        readonly recordShares?: {
          readonly made: readonly unknown[]
          readonly received: readonly Record<string, unknown>[]
        }
      }

      // THEN: she made none, and the share naming her names neither Hugo nor the group
      expect(hers.recordShares?.made).toEqual([])
      expect(hers.recordShares?.received.map(({ recordId }) => recordId)).toEqual([fair])
      expect(JSON.stringify(hers.recordShares)).not.toContain(hugo.email)
      expect(JSON.stringify(hers.recordShares)).not.toContain(hugo.name)
    }
  )

  test(
    "API-ACCOUNT-EXPORT-023: `authoredRecords` lists every record erasing the caller would delete: those she created and those a required person field names her in, each once, with the fields she may read; an administrator's export of her lists them whole",
    { tag: ['@spec', '@domain:api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: an organiser's assignments, each about one required person, with
      // notes only admins may read, and reviews that name a reviewer optionally
      await startServerWithSchema({
        name: 'account-export-required-person-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'assignments',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              { id: 2, name: 'person', type: 'user', required: true },
              { id: 3, name: 'organiser_notes', type: 'long-text' },
              { id: 4, name: 'created_by', type: 'created-by' },
            ],
            permissions: {
              read: 'authenticated',
              create: ['admin'],
              update: ['admin'],
              delete: ['admin'],
              fields: [{ field: 'organiser_notes', read: ['admin'] }],
            },
          },
          {
            id: 2,
            name: 'reviews',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              { id: 2, name: 'reviewer', type: 'user' },
              { id: 3, name: 'created_by', type: 'created-by' },
            ],
            permissions: {
              read: 'authenticated',
              create: ['admin'],
              update: ['admin'],
              delete: ['admin'],
            },
          },
        ],
      })
      const admin = await createAuthenticatedAdmin({
        email: 'export-023-organiser@example.com',
        password: 'ExportPassword123!',
        name: 'Olivia Organiser',
      })
      await signOut()
      const bruno = await createAuthenticatedMember({
        email: 'export-023-bruno@example.com',
        password: 'ExportPassword123!',
        name: 'Bruno Assignee',
      })
      await signOut()
      const amara = await createAuthenticatedMember({
        email: 'export-023-amara@example.com',
        password: 'ExportPassword123!',
        name: 'Amara Assignee',
      })

      // GIVEN: the organiser assigned one task to Amara and one to Bruno, Amara
      // filed a self-review about herself, and the organiser named Amara as the
      // optional reviewer of a budget
      await executeQuery(
        `INSERT INTO assignments (title, person, organiser_notes, created_by) VALUES
           ('Read the safety handbook', $1, 'Chase her on Friday', $3),
           ('Sign the travel policy', $2, 'Already reminded twice', $3),
           ('Self-review for October', $1, NULL, $1)`,
        [amara.user.id, bruno.user.id, admin.user.id]
      )
      await executeQuery(
        `INSERT INTO reviews (title, reviewer, created_by) VALUES ('Q3 workshop budget', $1, $2)`,
        [amara.user.id, admin.user.id]
      )

      // WHEN: Amara exports her own data
      const exported = await request.get('/api/account/export')
      expect(exported.status()).toBe(200)
      const body = (await exported.json()) as {
        readonly authoredRecords: readonly {
          readonly tableSlug: string
          readonly fields: Readonly<Record<string, unknown>>
        }[]
      }

      // THEN: both assignments about her are listed, the one she filed only once,
      // and nothing else: not Bruno's, and not the review that names her optionally
      const titles = body.authoredRecords.map(
        (record) => `${record.tableSlug}:${String(record.fields['title'])}`
      )
      expect(titles.sort()).toEqual([
        'assignments:Read the safety handbook',
        'assignments:Self-review for October',
      ])
      const handbook = body.authoredRecords.find(
        (record) => record.fields['title'] === 'Read the safety handbook'
      )
      expect(handbook?.fields).toMatchObject({ person: amara.user.id })

      // AND: the notes her read rules withhold are left out of her export
      expect(handbook?.fields).not.toHaveProperty('organiser_notes')
      const file = JSON.stringify(body)
      expect(file).not.toContain('Chase her on Friday')
      expect(file).not.toContain('Sign the travel policy')
      expect(file).not.toContain('Q3 workshop budget')
      await signOut()

      // WHEN: the organiser exports Amara's data from the operator side
      await signIn({ email: 'export-023-organiser@example.com', password: 'ExportPassword123!' })
      const byAdmin = await request.get(`/api/admin/users/${amara.user.id}/export`)
      expect(byAdmin.status()).toBe(200)
      const adminBody = (await byAdmin.json()) as typeof body

      // THEN: the same two records are listed, this time with the notes
      const adminTitles = adminBody.authoredRecords.map((record) => String(record.fields['title']))
      expect(adminTitles.sort()).toEqual(['Read the safety handbook', 'Self-review for October'])
      const adminHandbook = adminBody.authoredRecords.find(
        (record) => record.fields['title'] === 'Read the safety handbook'
      )
      expect(adminHandbook?.fields).toMatchObject({ organiser_notes: 'Chase her on Friday' })
    }
  )

  test(
    'API-ACCOUNT-EXPORT-025: a record of a table keyed by several fields is listed in `authoredRecords` under an id made of its key values, in the order the key declares them',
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
      // GIVEN: a project-membership table keyed by the project and the member
      // together, with no `id` column; a primary-key member cannot be empty, so
      // erasing a member deletes her rows and her export must list them
      await startServerWithSchema({
        name: 'account-export-composite-key-app',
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
          {
            id: 2,
            name: 'desk_bookings',
            primaryKey: { type: 'composite', fields: ['desk_code', 'booker'] },
            fields: [
              { id: 1, name: 'desk_code', type: 'single-line-text', required: true },
              { id: 2, name: 'booker', type: 'user' },
              { id: 3, name: 'booked_for', type: 'single-line-text' },
            ],
            permissions: {
              read: 'authenticated',
              create: ['admin'],
              update: ['admin'],
              delete: ['admin'],
              fields: [{ field: 'desk_code', read: ['admin'] }],
            },
          },
        ],
      })
      const colleague = await createAuthenticatedAdmin({
        email: 'export-025-colleague@example.com',
        password: 'ExportPassword123!',
        name: 'Colm Colleague',
      })
      await signOut()
      const nadia = await createAuthenticatedUser({
        email: 'export-025-nadia@example.com',
        password: 'ExportPassword123!',
        name: 'Nadia Member',
      })

      // GIVEN: Nadia is a member of two projects, her colleague of one
      await executeQuery(
        `INSERT INTO project_members (project, member, role_label) VALUES
           ('harbour-bridge', $1, 'Site lead'),
           ('river-walk', $1, 'Reviewer'),
           ('harbour-bridge', $2, 'Surveyor')`,
        [nadia.user.id, colleague.user.id]
      )
      // GIVEN: Nadia booked a desk whose code her read rules withhold
      await executeQuery(
        `INSERT INTO desk_bookings (desk_code, booker, booked_for) VALUES ('VAULT-7', $1, 'Monday')`,
        [nadia.user.id]
      )

      // WHEN: Nadia exports her own data
      const exported = await request.get('/api/account/export')
      expect(exported.status()).toBe(200)
      const body = (await exported.json()) as {
        readonly authoredRecords: readonly {
          readonly tableSlug: string
          readonly recordId: string
        }[]
      }

      // THEN: both memberships are listed, each under the JSON text of its key
      // values in the key's declared order, never under a placeholder
      const memberships = body.authoredRecords
        .filter((record) => record.tableSlug === 'project_members')
        .map((record) => record.recordId)
        .sort()
      expect(memberships).toEqual([
        JSON.stringify(['harbour-bridge', nadia.user.id]),
        JSON.stringify(['river-walk', nadia.user.id]),
      ])
      expect(JSON.stringify(body)).not.toContain('"recordId":"undefined"')

      // AND: nothing of the colleague's membership
      expect(JSON.stringify(body)).not.toContain('Surveyor')

      // AND: the booking is listed, its withheld key value written as null,
      // and the withheld value appears nowhere in her export
      const booking = body.authoredRecords.find((record) => record.tableSlug === 'desk_bookings')
      expect(booking?.recordId).toBe(JSON.stringify([null, nadia.user.id]))
      expect(JSON.stringify(body)).not.toContain('VAULT-7')
      await signOut()

      // WHEN: an administrator exports Nadia's data from the operator side
      await signIn({ email: 'export-025-colleague@example.com', password: 'ExportPassword123!' })
      const byAdmin = await request.get(`/api/admin/users/${nadia.user.id}/export`)
      expect(byAdmin.status()).toBe(200)
      const adminBody = (await byAdmin.json()) as typeof body

      // THEN: the booking's id carries the real key value
      const adminBooking = adminBody.authoredRecords.find(
        (record) => record.tableSlug === 'desk_bookings'
      )
      expect(adminBooking?.recordId).toBe(JSON.stringify(['VAULT-7', nadia.user.id]))
    }
  )
})
