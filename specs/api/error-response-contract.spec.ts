/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { errorResponseSchema } from '@/domain/models/api/error'
import { test, expect, eachDialect } from '@/specs/fixtures'
import {
  expect400ValidationError,
  expect401Unauthorized,
  expect404AccessDenied,
  expect404NotFound,
  expect413PayloadTooLarge,
} from '@/specs/fixtures/auth'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for Canonical Error Response Envelope
 *
 * User Story: US-API-ERROR-RESPONSE-CONTRACT
 * Source Doc: docs/user-stories/as-developer/api/error-response-contract.md
 *
 * Cross-route regression spec verifying every 4xx-emitting route returns the
 * canonical project envelope `{ success: false, message, code, [errors[]] }`.
 *
 * Each @spec test below pairs one acceptance criterion (AC) with a
 * representative route + status code, asserting the wire shape via the matching
 * fixture helper from `specs/fixtures/auth.ts`. The fixtures encode the
 * canonical envelope, so any drift in a route's error response shape will fail
 * the corresponding test.
 *
 * Coverage matrix (one AC per status × route pair):
 * - API-ERRORS-001: 401 UNAUTHORIZED        → GET   /api/openapi.json (no auth)
 * - API-ERRORS-002: 404 NOT_FOUND (S1)      → PATCH /api/auth/admin/users/:id (non-admin; anti-enumeration returns 404, never 403)
 * - API-ERRORS-003: 404 NOT_FOUND (table)   → POST  /api/tables/:nonexistent/records
 * - API-ERRORS-004: 404 NOT_FOUND (record)  → DELETE /api/tables/:id/records/:nonexistent
 * - API-ERRORS-005: 400 VALIDATION_ERROR    → GET   /api/analytics/overview (missing from/to)
 * - API-ERRORS-006: 413 PAYLOAD_TOO_LARGE   → POST  /api/tables/:id/records/batch (>1000)
 * - API-ERRORS-007: 504 on request timeout  → POST  /api/database-functions/:name (outlives API_TIMEOUT_MS)
 * - API-ERRORS-008: JSON body on that 504   → same route, `accept: application/json`
 * - API-ERRORS-009: HTML error page on page routes (control — the JSON rule is `/api/*`-scoped)
 * - API-ERRORS-REGRESSION: full sweep covering every status above in one workflow
 *
 * Note: 500 INTERNAL_ERROR needs fault injection, so it is covered by the Database-Failure block
 * below rather than by this matrix.
 *
 * API-ERRORS-007/008 hold the `HTTPException` contract of the error handler:
 * `hono/timeout` raises `HTTPException(504, 'Gateway Timeout')`, and `createHonoApp`'s `.onError`
 * (src/infrastructure/server/server.ts) answers with the status the exception carries, as JSON on
 * `/api/*`.
 */

/**
 * An app whose only interesting API surface is a deliberately slow database
 * function: `POST /api/database-functions/slow_report` holds the request while
 * PostgreSQL sleeps 4 s. Booted with `API_TIMEOUT_MS: '2000'` below, the call is
 * guaranteed to outlive the `/api/*` deadline `applyRequestGuards` mounts — the
 * deterministic trigger for the 504 path. Without that deadline the call would
 * answer `200` at 4 s: the function's own 5 s statement timeout is never reached,
 * so a 504 here can only be the deadline's.
 *
 * Not a synchronous webhook: a webhook (DEC-1794) answers `202` with its run before the deadline,
 * so the deadline never answers it. A database function has no answer budget of its own; the
 * deadline is what ends its wait.
 *
 * 2000 ms is deliberately well above the fixture's own `/api/health` boot probe
 * (which also runs under `/api/*`) and well below the function's 4 s sleep, so
 * the timeout fires on the function call and only there.
 */
const buildSlowApiApp = () =>
  ({
    name: 'errors-timeout-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    postgres: {
      functions: [
        {
          name: 'slow_report',
          returns: 'integer',
          language: 'plpgsql',
          volatility: 'stable',
          body: 'BEGIN PERFORM pg_sleep(4); RETURN 1; END',
          call: ['admin'],
        },
      ],
    },
  }) as const

/** Boot options for `buildSlowApiApp`: a `postgres` block needs PostgreSQL. */
const SLOW_API_BOOT_OPTIONS = {
  env: { API_TIMEOUT_MS: '2000' },
  databaseEngine: 'postgres' as const,
}

/** Call the slow function, as the signed-in admin. */
const callSlowFunction = (request: APIRequestContext) =>
  request.post('/api/database-functions/slow_report', {
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    data: {},
  })

/** The server log lines that name one request id, joined back into one string. */
const linesNaming = (output: string, id: string): string =>
  output
    .split('\n')
    .filter((line) => line.includes(id))
    .join('\n')

test.describe('US-API-ERROR-RESPONSE-CONTRACT: Canonical Error Envelope', () => {
  // ============================================================================
  // @spec tests - one per acceptance criterion (one status code × one route)
  // ============================================================================

  test(
    'API-ERRORS-001: GET /api/openapi.json without auth returns canonical 401 envelope',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: Server with auth enabled (no session established)
      await startServerWithSchema({
        name: 'errors-001-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // WHEN: Unauthenticated client requests the OpenAPI schema
      const response = await request.get('/api/openapi.json')

      // THEN: Canonical 401 envelope `{ success: false, message, code: 'UNAUTHORIZED' }`
      // proves AC-001 (all 4xx carry envelope), AC-002 (code from stable enum),
      // AC-004 (unauthorized() helper enforced), AC-005 (expect401Unauthorized fixture).
      expect(response.status()).toBe(401)
      await expect401Unauthorized(response)
    }
  )

  test(
    'API-ERRORS-002: PATCH /api/auth/admin/users/:id as non-admin returns canonical 404 envelope',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Server with auth enabled, regular (non-admin) user signed in.
      // Note: createAuthenticatedUser() creates a regular member user with no
      // bootstrapped admin, so the caller is guaranteed to be non-admin.
      await startServerWithSchema({
        name: 'errors-002-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      const { user } = await createAuthenticatedUser({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'Member User',
      })

      // WHEN: Non-admin tries to update a user role via the admin endpoint
      const response = await request.patch(`/api/auth/admin/users/${user.id}`, {
        headers: { 'Content-Type': 'application/json' },
        data: { role: 'admin' },
      })

      // THEN: Canonical 404 envelope `{ success: false, message, code: 'NOT_FOUND' }`
      // (S1 anti-enumeration — admin endpoint must be invisible to non-admins).
      // Proves AC-001, AC-002, AC-006 (expect404AccessDenied fixture).
      expect(response.status()).toBe(404)
      await expect404AccessDenied(response)
    }
  )

  test(
    'API-ERRORS-003: request against non-existent table returns canonical 404 envelope',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Server with one defined table ('contacts'); the request targets
      // an unrelated table id (9999) that does not exist in the app schema.
      await startServerWithSchema({
        name: 'errors-003-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
          },
        ],
      })
      await createAuthenticatedUser()

      // WHEN: Authenticated user attempts to create a record in a missing table.
      // The validateTable middleware short-circuits with a canonical 404.
      const response = await request.post('/api/tables/9999/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { name: 'Alice' } },
      })

      // THEN: Canonical 404 envelope `{ success: false, message: 'Resource not found', code: 'NOT_FOUND' }`.
      // Proves AC-001, AC-002, AC-006 (expect404NotFound fixture).
      expect(response.status()).toBe(404)
      await expect404NotFound(response, { errorMessage: 'Resource not found' })
    }
  )

  test(
    'API-ERRORS-004: delete on non-existent record id returns canonical 404 envelope',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A real table 'contacts' with no records, default permissions.
      await startServerWithSchema({
        name: 'errors-004-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
          },
        ],
      })
      await createAuthenticatedUser()

      // WHEN: User attempts to delete a record id that does not exist.
      // record-delete-handlers.ts returns the canonical 404 when the
      // delete program returns Left (record not found).
      const response = await request.delete('/api/tables/1/records/99999')

      // THEN: Canonical 404 envelope with `code: 'NOT_FOUND'`.
      // Proves AC-001, AC-002 — and re-uses the same envelope shape as
      // AC-003's table-level 404, demonstrating enumeration-protection
      // uniformity across resource types.
      expect(response.status()).toBe(404)
      await expect404NotFound(response, { errorMessage: 'Resource not found' })
    }
  )

  test(
    'API-ERRORS-005: GET /api/analytics/overview without from/to returns canonical 400 envelope with errors[]',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Server with auth and analytics enabled, admin signed in.
      // Analytics queries require an authenticated session; admin auth ensures
      // we hit the validation branch (`from`/`to` parsing) rather than 401.
      await startServerWithSchema({
        name: 'errors-005-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        analytics: true,
      })
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'AdminPass123!',
        name: 'Admin User',
      })

      // WHEN: Admin requests overview without supplying `from` or `to`.
      // analytics.ts/handleOverview returns validationError(c, [
      //   { field: 'from', message: '...' },
      //   { field: 'to',   message: '...' },
      // ]).
      const response = await request.get('/api/analytics/overview')

      // THEN: Canonical 400 envelope with `code: 'VALIDATION_ERROR'` and an
      // `errors[]` array naming both `from` and `to` fields. Proves AC-001,
      // AC-002, AC-003 (validation includes `field` property), AC-006
      // (expect400ValidationError fixture).
      expect(response.status()).toBe(400)
      await expect400ValidationError(response, { field: 'from' })
      await expect400ValidationError(response, { field: 'to' })
    }
  )

  test(
    'API-ERRORS-006: batch create with >1000 records returns canonical 413 envelope',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A real table with a single required field, default permissions.
      await startServerWithSchema({
        name: 'errors-006-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [{ id: 1, name: 'email', type: 'email', required: true }],
          },
        ],
      })
      await createAuthenticatedUser()

      // WHEN: Authenticated user submits a batch create with 1001 records.
      // batch-permission-helpers.ts/checkRecordLimitExceeded short-circuits
      // with the canonical 413 envelope before validation runs.
      const records = Array.from({ length: 1001 }, (_, i) => ({
        fields: { email: `user${i}@example.com` },
      }))
      const response = await request.post('/api/tables/1/records/batch', {
        headers: { 'Content-Type': 'application/json' },
        data: { records },
      })

      // THEN: Canonical 413 envelope `{ success: false, message, code: 'PAYLOAD_TOO_LARGE' }`
      // with the literal message asserted to lock in the contract surface.
      // Proves AC-001, AC-002, AC-006 (expect413PayloadTooLarge fixture).
      expect(response.status()).toBe(413)
      await expect413PayloadTooLarge(response, {
        errorMessage: 'Batch size exceeds maximum of 1000 records',
      })
    }
  )

  test(
    'API-ERRORS-007: an /api/* request that outlives API_TIMEOUT_MS returns 504, not 500',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      test.setTimeout(120_000)

      // GIVEN: an app with a database function that takes 4 s, served behind a
      // 2 s deadline on `/api/*`, and an admin who may call it.
      await startServerWithSchema(buildSlowApiApp(), SLOW_API_BOOT_OPTIONS)
      await createAuthenticatedAdmin()

      // WHEN: the admin calls that function and the handler outlives the
      // deadline, so the guard raises `HTTPException(504, 'Gateway Timeout')`.
      const response = await request.post('/api/database-functions/slow_report', {
        headers: { 'Content-Type': 'application/json' },
        data: {},
      })

      // THEN: the wire status is the gateway-timeout status the middleware
      // raised — the error boundary must honour an `HTTPException`'s own
      // response instead of collapsing every failure to a hard-coded 500.
      expect(response.status()).toBe(504)
    }
  )

  test(
    'API-ERRORS-008: the timed-out /api/* response is the canonical JSON envelope, not the HTML error page',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      test.setTimeout(120_000)

      // GIVEN: the same slow-function app behind the 2 s `/api/*` timeout.
      await startServerWithSchema(buildSlowApiApp(), SLOW_API_BOOT_OPTIONS)
      await createAuthenticatedAdmin()

      // WHEN: a JSON client (explicit `accept: application/json`) calls the
      // function and the request is answered by the timeout guard.
      const response = await callSlowFunction(request)
      expect(response.status()).toBe(504)

      // THEN: the body is JSON — an API caller must never be handed the
      // server-rendered HTML error PAGE.
      expect(response.headers()['content-type']).toContain('application/json')

      const body: unknown = await response.json()

      // AND: it parses as the project's canonical error envelope — the same
      // `{ success: false, message, code }` shape every other 4xx/5xx uses, so
      // one client-side decoder covers timeouts too (AC-001, AC-002).
      const parsed = decodeOrThrow(errorResponseSchema)(body)
      expect(parsed.success).toBe(false)
      expect(parsed.message.length).toBeGreaterThan(0)
      // AND: its code says the request took too long, not that the server is busy
      expect(parsed.code).toBe('GATEWAY_TIMEOUT')
    }
  )

  test(
    'API-ERRORS-009: a failing PAGE route still renders the HTML error page (the JSON rule is /api/*-scoped)',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema }) => {
      // Control test for API-ERRORS-008: the JSON envelope requirement applies
      // to `/api/*` ONLY. A browser hitting a broken PAGE must still get the
      // human-facing error page.

      // GIVEN: any running app (the non-production `/test/error` page route is
      // mounted by `setupPageRoutes` and throws on every request).
      await startServerWithSchema({
        name: 'errors-page-html-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // WHEN: a browser-shaped request hits the failing page route.
      const response = await request.get('/test/error', {
        headers: { Accept: 'text/html,application/xhtml+xml' },
      })

      // THEN: it still receives the rendered HTML error page with a 500.
      expect(response.status()).toBe(500)
      expect(response.headers()['content-type']).toContain('text/html')
      expect(await response.text()).toContain('<!DOCTYPE html>')
    }
  )

  test(
    'API-ERRORS-029: a server whose public origin is not loopback does not serve the /test/error route, answering 404 even with NODE_ENV unset',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the same app deployed behind a public https origin, with
      // NODE_ENV unset as the binary and the container image leave it. The throwing route of
      // API-ERRORS-009 is a local test seam, served on a loopback origin only.
      await startServerWithSchema(
        {
          name: 'errors-public-origin-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { BASE_URL: 'https://app.example.com', NODE_ENV: '' } }
      )

      // WHEN: a browser-shaped request hits the route
      const response = await request.get('/test/error', {
        headers: { Accept: 'text/html,application/xhtml+xml' },
      })

      // THEN: it is an unknown page like any other — the not-found page, never
      // the internal-error page
      expect(response.status()).toBe(404)
      expect(response.headers()['content-type']).toContain('text/html')
    }
  )

  // ============================================================================
  // @regression test - ONE comprehensive workflow exercising the canonical
  // envelope across every supported status code in a single test run. Mirrors
  // the @spec coverage above but condensed into one server lifecycle per step
  // for fast post-merge verification.
  // ============================================================================

  eachDialect('API-ERRORS-REGRESSION', (dialect) => {
    test(
      'API-ERRORS-REGRESSION: cross-route canonical envelope sweep (401, 404, 400, 413, 504)',
      { tag: ['@regression', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedUser,
        createAuthenticatedAdmin,
        signIn,
        signOut,
        executeQuery,
        createAuthenticatedMember,
        serverOutput,
      }) => {
        test.setTimeout(180_000)

        if (dialect === 'postgres') {
          // The final phase reboots onto the slow-function app (a held-open 2 s
          // request), so the whole sweep needs headroom.

          // GIVEN: One server with auth, one table, and analytics enabled.
          // All routes under test live on this single app instance.
          await startServerWithSchema({
            name: 'errors-regression-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            analytics: true,
            tables: [
              {
                id: 1,
                name: 'contacts',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'email', type: 'email', required: true },
                ],
              },
            ],
          })

          await test.step('API-ERRORS-001: 401 UNAUTHORIZED on /api/openapi.json without auth', async () => {
            const response = await request.get('/api/openapi.json')
            await expect401Unauthorized(response)
          })

          await test.step('API-ERRORS-002: 404 NOT_FOUND on PATCH /api/auth/admin/users/:id as non-admin (S1)', async () => {
            // S1 anti-enumeration: non-admin PATCH on an admin endpoint must NOT
            // reveal that the endpoint exists. The response must be 404 with the
            // canonical NOT_FOUND envelope, NOT 403 with FORBIDDEN.
            const { user } = await createAuthenticatedUser({
              email: 'member@example.com',
              password: 'MemberPass123!',
              name: 'Member User',
            })
            const response = await request.patch(`/api/auth/admin/users/${user.id}`, {
              headers: { 'Content-Type': 'application/json' },
              data: { role: 'admin' },
            })
            await expect404NotFound(response)
          })

          await test.step('API-ERRORS-003: 404 NOT_FOUND on POST against missing table', async () => {
            const response = await request.post('/api/tables/9999/records', {
              headers: { 'Content-Type': 'application/json' },
              data: { fields: { name: 'Alice' } },
            })
            await expect404NotFound(response, { errorMessage: 'Resource not found' })
          })

          await test.step('API-ERRORS-004: 404 NOT_FOUND on DELETE of missing record id', async () => {
            const response = await request.delete('/api/tables/1/records/99999')
            await expect404NotFound(response, { errorMessage: 'Resource not found' })
          })

          await test.step('API-ERRORS-005: 400 VALIDATION_ERROR on /api/analytics/overview without from/to', async () => {
            // Promote the existing member to admin so analytics queries are
            // reachable without re-creating a fresh server.
            await createAuthenticatedAdmin({
              email: 'admin@example.com',
              password: 'AdminPass123!',
              name: 'Admin User',
            })
            const response = await request.get('/api/analytics/overview')
            await expect400ValidationError(response, { field: 'from' })
            await expect400ValidationError(response, { field: 'to' })
          })

          await test.step('API-ERRORS-006: 413 PAYLOAD_TOO_LARGE on batch create with 1001 records', async () => {
            const records = Array.from({ length: 1001 }, (_, i) => ({
              fields: { email: `user${i}@example.com` },
            }))
            const response = await request.post('/api/tables/1/records/batch', {
              headers: { 'Content-Type': 'application/json' },
              data: { records },
            })
            await expect413PayloadTooLarge(response, {
              errorMessage: 'Batch size exceeds maximum of 1000 records',
            })
          })

          await test.step('API-ERRORS-009: a failing PAGE route still renders the HTML error page', async () => {
            // Asserted on the CURRENT server (before the timeout reboot) so the
            // control and the /api/* JSON rule are observed on the same build.
            const response = await request.get('/test/error', {
              headers: { Accept: 'text/html,application/xhtml+xml' },
            })
            expect(response.status()).toBe(500)
            expect(response.headers()['content-type']).toContain('text/html')
          })

          await test.step('API-ERRORS-018: a non-JSON body on PATCH /api/auth/admin/users/:id returns 400, not 500', async () => {
            // Re-authenticate as the admin created in step 005. That call promoted
            // the user by writing `role = 'admin'` straight into `auth.user` and
            // kept the sign-up session, whose ROLE SNAPSHOT still says otherwise —
            // and `applyAdminRoleCheckMiddleware` gates `/api/auth/admin/*` on the
            // snapshot. Without this the requests below are refused 404 by the gate
            // and the body is never read, so the step would pass for the wrong
            // reason.
            await signOut()
            const admin = await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

            // Positive control on the SAME route and session, asserting 2xx rather
            // than "< 500": a 404 from the role gate is also < 500. The role written
            // is `admin` on the caller's own id, so the update is idempotent and
            // does not revoke the authority the malformed request still needs.
            const wellFormed = await request.patch(`/api/auth/admin/users/${admin.user.id}`, {
              headers: { 'Content-Type': 'application/json' },
              data: { role: 'admin' },
            })
            expect(wellFormed.status()).toBe(200)

            // The malformed body MUST be a `Buffer`: Playwright JSON-serialises a
            // plain string under a JSON content-type, putting VALID JSON on the wire
            // and reaching the 400 from the wrong branch.
            const response = await request.patch(`/api/auth/admin/users/${admin.user.id}`, {
              headers: { 'Content-Type': 'application/json' },
              data: Buffer.from('{"role":'),
            })
            expect(response.status()).toBe(400)
            const body = decodeOrThrow(errorResponseSchema)(await response.json())
            expect(body.success).toBe(false)
            expect(body.code).not.toBe('INTERNAL_ERROR')
          })

          await test.step('API-ERRORS-019: storage error responses decode against the published ErrorResponse component', async () => {
            // Each `decodeOrThrow` IS the assertion: `errorResponseSchema` requires
            // `message`, so a `{ success, error, code }` body fails to decode. The
            // status and `code` assertions alongside it pin that carrying `message`
            // did not move either.
            //
            // The session is the admin re-signed-in by the step above. It has to be:
            // the implicit private `default` bucket declares no `permissions.sign`,
            // so signing defaults to admin-only and a member would be refused 404 by
            // the anti-enumeration gate before reaching the 400 branches below.
            const missingBucket = await request.post('/api/buckets/no-such-bucket/sign/batch', {
              headers: { 'Content-Type': 'application/json' },
              data: { files: [] },
            })
            expect(missingBucket.status()).toBe(404)
            expect(
              decodeOrThrow(errorResponseSchema)(await missingBucket.json()).message
            ).toContain('Bucket not found')

            const noFiles = await request.post('/api/buckets/system/sign/batch', {
              headers: { 'Content-Type': 'application/json' },
              data: {},
            })
            expect(noFiles.status()).toBe(400)
            const noFilesBody = decodeOrThrow(errorResponseSchema)(await noFiles.json())
            expect(noFilesBody.code).toBe('BAD_REQUEST')
            expect(noFilesBody.message).toContain('files')

            const noPath = await request.post('/api/buckets/system/sign', {
              headers: { 'Content-Type': 'application/json' },
              data: {},
            })
            expect(noPath.status()).toBe(400)
            const noPathBody = decodeOrThrow(errorResponseSchema)(await noPath.json())
            expect(noPathBody.code).toBe('BAD_REQUEST')
            expect(noPathBody.message).toContain('path')

            // The avatar route answers about the BYTES, not about the bucket.
            //
            // An app declaring no `buckets[]` still has an engine-owned `avatars` bucket
            // (`API-ACCOUNT-AVATAR-008`), because the console ships inside every binary and cannot
            // require its host to have declared storage on its behalf. The payload here is
            // deliberately not an image, so the route gets as far as decoding it and reports THAT —
            // which is both the real fault and the one the caller can act on. A storage error
            // decodes against the published envelope.
            const avatar = await request.post('/api/account/avatar', {
              multipart: {
                file: { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('not-a-png') },
              },
            })
            expect(avatar.status()).toBe(400)
            const avatarBody = decodeOrThrow(errorResponseSchema)(await avatar.json())
            expect(avatarBody.code).toBe('BAD_REQUEST')
            expect(avatarBody.message).toContain('image')

            // The signed-URL 401 answers before any session exists. Asserted last so the sign-out
            // cannot affect the steps above; the phase below reboots the server and
            // re-authenticates anyway.
            await signOut()
            const anonymous = await request.post('/api/buckets/system/sign/batch', {
              headers: { 'Content-Type': 'application/json' },
              data: { files: [{ path: 'x.txt' }] },
            })
            expect(anonymous.status()).toBe(401)
            expect(decodeOrThrow(errorResponseSchema)(await anonymous.json()).message).toContain(
              'Unauthorized'
            )
          })

          // Final phase — reboot onto the slow-function app so `/api/*` runs
          // behind a 2 s timeout guard. Placed last because it replaces the server
          // (and its database) that the steps above seeded.
          await test.step('API-ERRORS-007 + API-ERRORS-008: a timed-out /api/* request returns 504 with the canonical JSON envelope', async () => {
            await startServerWithSchema(buildSlowApiApp(), SLOW_API_BOOT_OPTIONS)
            await createAuthenticatedAdmin({
              email: 'timeout-admin@example.com',
              password: 'AdminPass123!',
              name: 'Timeout Admin',
            })

            const response = await callSlowFunction(request)

            expect(response.status()).toBe(504)
            expect(response.headers()['content-type']).toContain('application/json')
            const parsed = decodeOrThrow(errorResponseSchema)(await response.json())
            expect(parsed.success).toBe(false)
            expect(parsed.code).toBe('GATEWAY_TIMEOUT')
          })

          // A reboot onto a public https origin with NODE_ENV unset: the
          // throwing route of API-ERRORS-009 is a local seam and must close.
          await test.step('API-ERRORS-029: a public origin answers /test/error with the not-found page, even with NODE_ENV unset', async () => {
            await startServerWithSchema(
              {
                name: 'errors-regression-public-origin-app',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
              },
              { env: { BASE_URL: 'https://app.example.com', NODE_ENV: '' } }
            )
            const response = await request.get('/test/error', {
              headers: { Accept: 'text/html,application/xhtml+xml' },
            })
            expect(response.status()).toBe(404)
            expect(response.headers()['content-type']).toContain('text/html')
          })
        }

        // ── Story: API-ERRORS-REGRESSION-2 ──
        if (dialect === 'postgres') {
          await test.step('API-ERRORS-REGRESSION-2: the two refusals that carry their own code — a comment gate 401 and a webhook 405 — API-ERRORS-020: a 401 from the comment gate carries UNAUTHORIZED, like every other 401 on the API', async () => {
            // BOTH halves of the only configuration that reaches this gate:
            // `guestComments` is what makes the middleware inject a guest instead
            // of 401-ing the request itself, and `moderation: 'auth-required'` is
            // what then refuses that guest INSIDE the handler. Without the first,
            // the global 401 answers — identical from outside, and proving nothing.
            await startServerWithSchema(
              {
                name: 'errors-regression-2-comment-app',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                tables: [
                  {
                    id: 1,
                    name: 'articles',
                    permissions: { read: 'all', comment: 'all' },
                    comments: { guestComments: true, moderation: 'auth-required' },
                    fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
                  },
                ],
              },
              { freshDatabase: true }
            )

            const response = await request.post('/api/tables/articles/records/1/comments', {
              headers: { 'Content-Type': 'application/json' },
              data: { content: 'Posted without signing in.' },
            })

            expect(response.status()).toBe(401)
            const body = decodeOrThrow(errorResponseSchema)(await response.json())
            expect(body.success).toBe(false)
            expect(body.code).toBe('UNAUTHORIZED')
            expect(body.message.length).toBeGreaterThan(0)
          })

          await test.step('API-ERRORS-021: a webhook refusing the request method carries METHOD_NOT_ALLOWED, not BAD_REQUEST', async () => {
            // The distinction is not cosmetic: `BAD_REQUEST` tells a client its
            // PAYLOAD was wrong, so the repair is to fix the body and resend —
            // which fails identically forever. The repair here is the verb.
            await startServerWithSchema({
              name: 'errors-regression-2-webhook-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              automations: [
                {
                  name: 'post-only',
                  trigger: { type: 'webhook', method: 'POST' },
                  actions: [
                    {
                      name: 'noop',
                      type: 'code',
                      operator: 'runTypescript',
                      props: { code: 'async function execute() { return {} }' },
                    },
                  ],
                },
              ],
            })
            await createAuthenticatedAdmin()

            const response = await request.get('/api/automations/post-only/webhook')

            expect(response.status()).toBe(405)
            const raw = (await response.json()) as { readonly allowed?: readonly string[] }
            expect(raw.allowed).toContain('POST')
            const body = decodeOrThrow(errorResponseSchema)(raw)
            expect(body.success).toBe(false)
            expect(body.error).toBe('method_not_allowed')
            expect(body.code).toBe('METHOD_NOT_ALLOWED')
          })
        }

        // ── Story: API-ERRORS-REGRESSION-3 ──
        if (dialect === 'postgres') {
          await test.step('API-ERRORS-REGRESSION-3: a client handles a missing record the same way whichever records route told it', async () => {
            await startServerWithSchema(notFoundRoadsApp, { freshDatabase: true })
            await createAuthenticatedUser()
          })

          await test.step('API-ERRORS-022: a missing key and a malformed id answer the same 404 body', async () => {
            const missingKey = await request.get('/api/tables/contacts/records/99999')
            const notAKey = await request.get('/api/tables/contacts/records/abc')
            const history = await request.get('/api/tables/contacts/records/99999/history')
            expect(missingKey.status()).toBe(404)
            expect(await missingKey.json()).toEqual(CANONICAL_NOT_FOUND)
            expect(await notAKey.json()).toEqual(CANONICAL_NOT_FOUND)
            expect(await history.json()).toEqual(CANONICAL_NOT_FOUND)
          })
        }

        // ── Story: API-ERRORS-DB-FAILURE-REGRESSION ──
        {
          await test.step('API-ERRORS-DB-FAILURE-REGRESSION: every database failure class maps to the same status on both dialects — API-ERRORS-014: a genuine uniqueness conflict returns 409', async () => {
            await startServerWithSchema(buildDbFailureApp('errors-dialect-conflict'), {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await createAuthenticatedUser()
            await seedTask(request, { title: 'Quarterly report', code: 'Q1', status: 'todo' })

            const response = await request.post('/api/tables/1/records', {
              headers: { 'Content-Type': 'application/json' },
              data: { fields: { title: 'Duplicate report', code: 'Q1', status: 'todo' } },
            })

            // Postgres matches on SQLSTATE 23505; SQLite matches on its own message. Same conflict,
            // same status — that is the contract.
            expect(response.status()).toBe(409)
            expect(decodeOrThrow(errorResponseSchema)(await response.json()).code).toBe('CONFLICT')
          })

          await test.step('API-ERRORS-013: a CHECK constraint violation returns 400', async () => {
            // Reuses the server from the previous step — the table is intact and
            // the failed insert above changes nothing but (on Postgres) the id
            // sequence, which no assertion here depends on.
            const response = await request.post('/api/tables/1/records', {
              headers: { 'Content-Type': 'application/json' },
              data: { fields: { title: 'Mislabelled', code: 'VOID', status: 'todo' } },
            })

            // The two drivers describe the violation differently (Postgres carries `.constraint`,
            // SQLite does not); both answer 400.
            expect(response.status()).toBe(400)
            expect(((await response.json()) as { message: string }).message).not.toContain(
              'already exists'
            )
          })

          await test.step('API-ERRORS-012: an authorization denial returns 404 (S1 preserved on both dialects)', async () => {
            await startServerWithSchema(buildLockedApp('errors-dialect-authz'), {
              databaseEngine: dialect,
            })
            await createAuthenticatedAdmin({
              email: 'owner@example.com',
              password: 'AdminPass123!',
              name: 'Owner',
            })
            const taskId = await seedTask(request, { title: 'Board minutes' })

            await createAuthenticatedUser({
              email: 'member@example.com',
              password: 'MemberPass123!',
              name: 'Member User',
            })

            const response = await request.patch(`/api/tables/1/records/${taskId}`, {
              headers: { 'Content-Type': 'application/json' },
              data: { fields: { title: 'Tampered' } },
            })

            await expect404NotFound(response, { errorMessage: 'Resource not found' })
          })

          await test.step('API-ERRORS-016: batch restore of an absent id returns 404', async () => {
            await startServerWithSchema(buildDbFailureApp('errors-dialect-restore'), {
              databaseEngine: dialect,
            })
            await createAuthenticatedUser()

            const response = await request.post('/api/tables/1/records/batch/restore', {
              headers: { 'Content-Type': 'application/json' },
              data: { ids: [99_999] },
            })

            await expect404NotFound(response, { errorMessage: 'Resource not found' })
          })

          await test.step('API-ERRORS-017: an absence raised at the SQL layer returns 404 on both dialects', async () => {
            // The pre-fault half. Its post-fault twin — the same request against
            // a destroyed table — is asserted in the final phase below, which is
            // where the table has actually been dropped.
            await startServerWithSchema(buildDbFailureApp('errors-dialect-origin'), {
              databaseEngine: dialect,
            })
            await createAuthenticatedUser()

            const response = await request.patch('/api/tables/1/records/999999', {
              headers: { 'Content-Type': 'application/json' },
              data: { fields: { title: 'Renamed' } },
            })

            await expect404NotFound(response, { errorMessage: 'Resource not found' })
          })

          // Final phase — the fault injection destroys the table, so every
          // remaining assertion runs against a deliberately broken database and
          // this step must come last.
          await test.step('API-ERRORS-010 + API-ERRORS-011 + API-ERRORS-015 + API-ERRORS-017: infrastructure failures return 500 on both dialects', async () => {
            await startServerWithSchema(buildDbFailureApp('errors-dialect-infra'), {
              databaseEngine: dialect,
            })
            await createAuthenticatedUser()
            const updateId = await seedTask(request, {
              title: 'Live record',
              code: 'LIVE',
              status: 'todo',
            })
            const deleteId = await seedTask(request, {
              title: 'Doomed record',
              code: 'DOOM',
              status: 'todo',
            })
            const restoreId = await seedTask(request, {
              title: 'Archived',
              code: 'ARCH',
              status: 'todo',
            })
            expect((await request.delete(`/api/tables/1/records/${restoreId}`)).status()).toBe(204)

            await induceInfrastructureFailure(executeQuery)

            // API-ERRORS-010 — UPDATE must not disguise the fault as 404.
            const updated = await request.patch(`/api/tables/1/records/${updateId}`, {
              headers: { 'Content-Type': 'application/json' },
              data: { fields: { title: 'Renamed' } },
            })
            expect(updated.status()).toBe(500)

            // API-ERRORS-011 — DELETE must not either.
            const deleted = await request.delete(`/api/tables/1/records/${deleteId}`)
            expect(deleted.status()).toBe(500)

            // API-ERRORS-015 — batch restore reports 500 and redacts the query.
            const restored = await request.post('/api/tables/1/records/batch/restore', {
              headers: { 'Content-Type': 'application/json' },
              data: { ids: [Number(restoreId)] },
            })
            expect(restored.status()).toBe(500)
            const parsed = decodeOrThrow(errorResponseSchema)(await restored.json())
            expect(parsed.message).not.toContain('SELECT')
            expect(parsed.message).not.toContain('tasks')
          })

          await test.step('API-ERRORS-024: a 500 envelope carries the request id the response header names, and no issue address', async () => {
            // Reuses the broken database of the previous step: the table is still gone.
            const response = await request.patch('/api/tables/1/records/1', {
              headers: { 'Content-Type': 'application/json' },
              data: { fields: { title: 'Renamed again' } },
            })
            expect(response.status()).toBe(500)
            const raw = await response.text()
            expect(decodeOrThrow(errorResponseSchema)(JSON.parse(raw)).code).toBe('INTERNAL_ERROR')
            const headerId = response.headers()['x-request-id'] ?? ''
            expect(headerId).not.toBe('')
            expect((JSON.parse(raw) as { requestId?: unknown }).requestId).toBe(headerId)
            expect(raw).not.toContain('github.com')
            expect(raw).not.toContain('sovrium report')
          })

          await test.step('API-ERRORS-028: the log line of an internal error the operator can fix names its fix and no sovrium report command; an engine defect’s still names the command', async () => {
            // The table is still gone: a write meets schema drift, the operator's to fix.
            const drift = await request.patch('/api/tables/1/records/1', {
              headers: { 'Content-Type': 'application/json' },
              data: { fields: { title: 'Renamed once more' } },
            })
            expect(drift.status()).toBe(500)
            const driftId = drift.headers()['x-request-id'] ?? ''
            expect(((await drift.json()) as { requestId?: unknown }).requestId).toBe(driftId)
            const defect = await request.get('/test/error', { headers: { Accept: 'text/html' } })
            expect(defect.status()).toBe(500)
            const defectId = defect.headers()['x-request-id'] ?? ''
            await expect
              .poll(() => linesNaming(serverOutput(), driftId), { timeout: 10_000 })
              .toContain('operator-fixable')
            expect(linesNaming(serverOutput(), driftId)).toContain('database-schema-drift')
            expect(linesNaming(serverOutput(), driftId)).not.toContain(
              `sovrium report --request-id ${driftId}`
            )
            await expect
              .poll(() => linesNaming(serverOutput(), defectId), { timeout: 10_000 })
              .toContain(`sovrium report --request-id ${defectId}`)
          })
        }

        // ── Story: API-ERRORS-REGRESSION-4 ──
        if (dialect === 'postgres') {
          await test.step('API-ERRORS-REGRESSION-4: a client handles a 404 the same way whichever part of the API told it', async () => {
            await startServerWithSchema(oneNotFoundShapeApp, { freshDatabase: true })
            await createAuthenticatedAdmin()
          })

          await test.step('API-ERRORS-023: missing things and member denials answer one 404 shape', async () => {
            const missing = []
            for (const road of MISSING_THING_ROADS) missing.push(await readRoad(request, road))
            expect(missing).toEqual(MISSING_THING_ROADS.map(DECIDED))
            await createAuthenticatedMember({ email: 'member@example.com' })
            const denied = []
            for (const road of DENIED_ROADS) denied.push(await readRoad(request, road))
            expect(denied).toEqual(DENIED_ROADS.map(DECIDED))
          })
        }

        // ── Story: internal errors carry a request id, never an issue address ──
        if (dialect === 'postgres') {
          await test.step('API-ERRORS-025: the HTML error page a visitor sees names the request id and links no issue tracker', async () => {
            await startServerWithSchema(
              { name: 'errors-025-app', auth: { strategies: [{ type: 'emailAndPassword' }] } },
              { freshDatabase: true }
            )
            const response = await request.get('/test/error', {
              headers: { Accept: 'text/html,application/xhtml+xml' },
            })
            expect(response.status()).toBe(500)
            expect(response.headers()['content-type']).toContain('text/html')
            const html = await response.text()
            const requestId = response.headers()['x-request-id'] ?? ''
            expect(requestId).not.toBe('')
            expect(html).toContain(requestId)
            expect(html).not.toContain('github.com/sovrium')
            expect(html).not.toContain('issues/new')
            expect(html).not.toContain('sovrium report')
          })

          await test.step('API-ERRORS-026: the log line of an internal error names the request id, its signature and sovrium report --request-id, and no address', async () => {
            const first = await request.get('/test/error', { headers: { Accept: 'text/html' } })
            const second = await request.get('/test/error', { headers: { Accept: 'text/html' } })
            expect(first.status()).toBe(500)
            expect(second.status()).toBe(500)
            const firstId = first.headers()['x-request-id'] ?? ''
            const secondId = second.headers()['x-request-id'] ?? ''
            expect(firstId).not.toBe(secondId)
            const linesFor = (id: string): readonly string[] =>
              serverOutput()
                .split('\n')
                .filter((line) => line.includes(id))
            await expect
              .poll(() => linesFor(secondId).length, { timeout: 10_000 })
              .toBeGreaterThan(0)
            const firstLine = linesFor(firstId).find((line) => /\[sig:[0-9a-f]{8}\]/.test(line))
            const secondLine = linesFor(secondId).find((line) => /\[sig:[0-9a-f]{8}\]/.test(line))
            expect(firstLine).toBeDefined()
            expect(secondLine).toBeDefined()
            expect(signatureOf(secondLine!)).toBe(signatureOf(firstLine!))
            expect(serverOutput()).toContain(`sovrium report --request-id ${firstId}`)
            expect(serverOutput()).not.toContain('github.com/sovrium')
            expect(serverOutput()).not.toContain('issues/new')
          })

          await test.step('API-ERRORS-027: a console page whose render fails answers an error page naming its request id, and the server keeps that failure under the id', async () => {
            await startServerWithSchema(consoleRenderFailureApp, {
              freshDatabase: true,
              adminBootstrap: CONSOLE_ADMIN,
            })
            await signIn({ email: CONSOLE_ADMIN.email, password: CONSOLE_ADMIN.password })
            // The invoice's own page reads its row while it draws; the list page
            // loads its rows in the browser and does not read them on the server.
            const [invoice] = (
              await executeQuery(
                "INSERT INTO invoices (customer, total) VALUES ('Northwind Traders', 1200) RETURNING id"
              )
            ).rows
            const invoicePage = `/_admin/records/invoices/${invoice.id}`
            expect((await request.get(invoicePage)).status()).toBe(200)
            await executeQuery('DROP TABLE invoices')
            const response = await request.get(invoicePage, {
              headers: { Accept: 'text/html,application/xhtml+xml' },
            })
            expect(response.status()).toBe(500)
            expect(response.headers()['content-type']).toContain('text/html')
            const requestId = response.headers()['x-request-id'] ?? ''
            expect(requestId).not.toBe('')
            expect(await response.text()).toContain(requestId)
            expect((await request.get(`/api/admin/reports/requests/${requestId}`)).status()).toBe(
              200
            )
          })
        }
      }
    )
  })

  // ==========================================================================
  // One 404 body (API-ERRORS-022)
  //
  // Every records road answers a missing record, or a missing table, with one body on both engines
  // (DEC-247): a read of a missing KEY, a read of an id that is not a key, update, delete, history,
  // restore, comments, the form update and delete. It is the `{ success, error, message, code }`
  // form of `sanitizeError`, so a client keyed on `error` or on `code` reads one answer.
  // ==========================================================================

  const CANONICAL_NOT_FOUND = {
    success: false,
    error: 'Not Found',
    message: 'Resource not found',
    code: 'NOT_FOUND',
  } as const

  const notFoundRoadsApp = {
    name: 'errors-022-app',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    tables: [
      {
        id: 1,
        name: 'contacts',
        permissions: {
          read: 'authenticated' as const,
          create: 'authenticated' as const,
          update: 'authenticated' as const,
          delete: 'authenticated' as const,
          comment: 'authenticated' as const,
        },
        fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      },
    ],
  }

  /** Every road to a missing record, and to a missing table, in one list. */
  const NOT_FOUND_ROADS = [
    ['GET', '/api/tables/contacts/records/99999'],
    ['GET', '/api/tables/contacts/records/abc'],
    ['PATCH', '/api/tables/contacts/records/99999'],
    ['DELETE', '/api/tables/contacts/records/99999'],
    ['GET', '/api/tables/contacts/records/99999/history'],
    ['POST', '/api/tables/contacts/records/99999/restore'],
    ['GET', '/api/tables/contacts/records/99999/comments'],
    ['POST', '/api/tables/contacts/records/99999/comments'],
    ['POST', '/api/tables/contacts/records/99999/update'],
    ['POST', '/api/tables/contacts/records/99999/delete'],
    ['GET', '/api/tables/nosuch/records'],
    ['GET', '/api/tables/nosuch'],
  ] as const

  test(
    'API-ERRORS-022: every records route answers a missing record or table with the same 404 body',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a contacts table holding no record, and a signed-in user who may
      // do everything to it
      await startServerWithSchema(notFoundRoadsApp)
      await createAuthenticatedUser()

      // WHEN: each road is asked for a record, or a table, that does not exist
      const answers: { road: string; status: number; body: unknown }[] = []
      for (const [method, path] of NOT_FOUND_ROADS) {
        const body = {
          data: path.endsWith('/comments') ? { content: 'Following up.' } : { name: 'Ada' },
        }
        const response =
          method === 'GET'
            ? await request.get(path)
            : method === 'DELETE'
              ? await request.delete(path)
              : method === 'PATCH'
                ? await request.patch(path, body)
                : await request.post(path, body)
        answers.push({
          road: `${method} ${path}`,
          status: response.status(),
          body: await response.json(),
        })
      }

      // THEN: every one answers 404 with the one body
      expect(answers).toEqual(
        NOT_FOUND_ROADS.map(([method, path]) => ({
          road: `${method} ${path}`,
          status: 404,
          body: CANONICAL_NOT_FOUND,
        }))
      )
    }
  )
})

/**
 * E2E Tests for Database-Failure → HTTP-Status Mapping
 *
 * User Story: US-API-ERROR-RESPONSE-CONTRACT
 * Source Doc: docs/user-stories/as-developer/api/error-response-contract.md
 *
 * The 500 half of the contract, driven through a fault injected by `induceInfrastructureFailure`
 * below.
 *
 * ## The contract
 *
 * ONE rule, stated per failure class — each database failure maps to the status
 * that describes IT, and maps there IDENTICALLY on both dialects:
 *
 * | Failure class                        | Status | Why that status                                  |
 * | ------------------------------------ | ------ | ------------------------------------------------ |
 * | Authorization denial                 | 404    | S1 anti-enumeration (never 403, never data)      |
 * | Resource genuinely absent            | 404    | Indistinguishable from the above, by design      |
 * | Constraint / validation failure      | 400    | Client sent a value violating a declared rule    |
 * | Uniqueness conflict                  | 409    | The one case that IS "resource already exists"   |
 * | Infrastructure failure               | 500    | Operator fault — MUST be alertable, never hidden |
 *
 * ## Why 400 for a constraint violation
 *
 * (a) 409's canonical message is the literal string 'Resource already exists' (`error-sanitizer.ts`
 * `mapTaggedError`), which is false of a CHECK violation; (b) the sibling single-record handler
 * maps the analogous "rule violated" case to `VALIDATION_ERROR`/400 (`error-handlers.ts`
 * `handleRestoreRecordError`); (c) a value outside a declared rule is invalid client input. The
 * specs assert the wire status, not the mechanism.
 *
 * ## Which spec holds which class
 *
 * 1. An infrastructure failure is never read as an authorization denial: 500 on UPDATE
 *    (API-ERRORS-010), on DELETE (API-ERRORS-011) and on batch restore (API-ERRORS-015).
 * 2. A CHECK violation is not a uniqueness conflict, although both drivers' errors may carry a
 *    constraint name (API-ERRORS-013).
 * 3. A uniqueness conflict is 409 on SQLite, whose message reads `UNIQUE constraint failed: …`, as
 *    it is on Postgres (API-ERRORS-014).
 *
 * ## Fault injection
 *
 * `induceInfrastructureFailure` drops the backing table out from under the
 * running app. This is a genuine operator-side fault (a bad migration, a
 * mis-pointed DATABASE_URL, a dropped table) and it is deterministic on both
 * dialects. It survives the `validateTable` middleware because that gate reads
 * the app CONFIG — which still declares the table — so the request reaches the
 * database and fails there, which is exactly the seam under test.
 *
 * Why `DROP TABLE`: dropping a single COLUMN fails on SQLite when the column is indexed (`ALTER
 * TABLE … DROP COLUMN` refuses); adding a CHECK constraint post-hoc is impossible on SQLite (no
 * `ADD CONSTRAINT`); a readonly DB file is not reachable through the fixture API. `DROP TABLE` is
 * the one fault that behaves identically on both engines.
 *
 * ## Dialect parameterization
 *
 * Per `specs/fixtures/dialect-parameterize.ts`, `eachDialect` wraps
 * `@regression` workflows ONLY — individual `@spec` tests are left
 * un-parameterized to stay inside the CI runtime budget. Dialect-INDEPENDENCE
 * is inherently a cross-dialect workflow property, so it is asserted by
 * `API-ERRORS-DB-FAILURE-REGRESSION` below, which runs the whole matrix twice
 * and pins each status identically. The `@spec` tests run on the fixture
 * default (Postgres), except API-ERRORS-014 which pins SQLite because that is
 * the zero-config default engine.
 *
 * ## Record ids are captured, never hardcoded
 *
 * A failed INSERT advances the Postgres identity sequence but not SQLite's
 * rowid counter, so after a rejected insert the SAME workflow yields different
 * ids per dialect. Every test below reads ids out of the create response.
 */

/**
 * The `tasks` table both apps declare — a uniqueness index and a CHECK-backed
 * enum, the two constrained shapes under test.
 *
 * Shared verbatim between the two app builders below, and that sharing is
 * load-bearing rather than tidiness. `startServerWithSchema` reuses ONE
 * database for the whole test, so a test that reboots from one app onto the
 * other re-runs schema migration against the first app's tables. Declaring a
 * narrower `tasks` in the second app is therefore a column DROP, which the
 * migration refuses without `allowDestructive` — the server never binds a port
 * and the test dies at boot, before any assertion runs. Identical field sets
 * mean the reboot performs no DDL at all.
 */
const TASKS_TABLE = {
  id: 1,
  name: 'tasks',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' },
    { id: 2, name: 'code', type: 'single-line-text' },
    // The records API refuses an undeclared option with a field-scoped 422
    // before the write, so this column's own CHECK is not reachable through it; the table-level
    // CHECK below is the trigger instead.
    { id: 3, name: 'status', type: 'single-select', options: ['todo', 'doing'] },
  ],
  // Generates a UNIQUE index — the uniqueness-conflict trigger.
  unique: [{ fields: ['code'], name: 'idx_tasks_code_unique' }],
  // A table-level CHECK nothing in the API layer pre-validates, so a `code` of
  // 'VOID' reaches the database and trips it — the constraint-violation trigger.
  constraints: [{ name: 'chk_tasks_code_not_void', check: "code <> 'VOID'" }],
} as const satisfies NonNullable<AppEncoded['tables']>[number]

/** A table with the two constrained shapes under test: a uniqueness index and a CHECK-backed enum. */
const buildDbFailureApp = (name: string): AppEncoded => ({
  name,
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [TASKS_TABLE],
})

/**
 * The same table, but writes are admin-only — used to produce a genuine
 * authorization denial. Only `permissions` differs; the columns are identical
 * to {@link TASKS_TABLE} so booting this app over the other one is a no-op
 * migration (see that constant's note).
 */
const buildLockedApp = (name: string): AppEncoded => ({
  name,
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ ...TASKS_TABLE, permissions: { read: 'authenticated', update: ['admin'] } }],
})

/** Seed one valid row and return its id (never assume 1 — see the id note above). */
const seedTask = async (
  request: APIRequestContext,
  fields: Record<string, unknown>
): Promise<string> => {
  const created = await request.post('/api/tables/1/records', {
    headers: { 'Content-Type': 'application/json' },
    data: { fields },
  })
  expect(created.status()).toBe(201)
  return String(((await created.json()) as { id: string }).id)
}

/**
 * Make every subsequent database operation on `tasks` fail as an infrastructure
 * fault. The app config still declares the table, so requests pass validation
 * and fail at the database — the seam under test.
 */
const induceInfrastructureFailure = async (
  executeQuery: (sql: string) => Promise<unknown>
): Promise<void> => {
  await executeQuery('DROP TABLE tasks')
}

test.describe('US-API-ERROR-RESPONSE-CONTRACT: Database Failure Status Mapping', () => {
  test(
    'API-ERRORS-010: an infrastructure failure during UPDATE returns 500, not a disguised 404',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: an authenticated user who owns a real, readable record.
      await startServerWithSchema(buildDbFailureApp('errors-010-app'))
      await createAuthenticatedUser()
      const taskId = await seedTask(request, {
        title: 'Quarterly report',
        code: 'Q1',
        status: 'todo',
      })

      // AND: the backing table is destroyed underneath the running app, so the
      // next write is a genuine infrastructure fault — NOT a missing record and
      // NOT an authorization denial.
      await induceInfrastructureFailure(executeQuery)

      // WHEN: the same authenticated, authorized user updates the record they
      // were just looking at.
      const response = await request.patch(`/api/tables/1/records/${taskId}`, {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Quarterly report (final)' } },
      })

      // THEN: 500. A driver failure is the operator's to see: a 404 would tell the user that a
      // record they are looking at does not exist, and would not raise an alert.
      expect(response.status()).toBe(500)

      const parsed = decodeOrThrow(errorResponseSchema)(await response.json())
      expect(parsed.code).toBe('INTERNAL_ERROR')
    }
  )

  test(
    'API-ERRORS-011: an infrastructure failure during DELETE returns 500, not a disguised 404',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: an authenticated user with delete rights over a real record.
      await startServerWithSchema(buildDbFailureApp('errors-011-app'))
      await createAuthenticatedUser()
      const taskId = await seedTask(request, {
        title: 'Obsolete draft',
        code: 'OBS',
        status: 'todo',
      })

      // AND: the backing table is destroyed underneath the running app.
      await induceInfrastructureFailure(executeQuery)

      // WHEN: the user deletes the record.
      const response = await request.delete(`/api/tables/1/records/${taskId}`)

      // THEN: 500. DELETE is a second call site of the same rule: only a missing record is a 404,
      // never an infrastructure failure.
      expect(response.status()).toBe(500)

      const parsed = decodeOrThrow(errorResponseSchema)(await response.json())
      expect(parsed.code).toBe('INTERNAL_ERROR')
    }
  )

  test(
    'API-ERRORS-012: an authorization denial on the SAME route still returns 404 (S1 anti-enumeration)',
    { tag: ['@spec', '@domain:api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
    }) => {
      // The CONTROL for API-ERRORS-010: infrastructure failures answer 500, and authorization
      // denials go on answering 404, so a caller cannot distinguish "exists but forbidden" from
      // "doesn't exist".

      // GIVEN: a table whose updates are admin-only, and a record that a
      // non-admin member can READ but must not write.
      await startServerWithSchema(buildLockedApp('errors-012-app'))
      await createAuthenticatedAdmin({
        email: 'owner@example.com',
        password: 'AdminPass123!',
        name: 'Owner',
      })
      const taskId = await seedTask(request, { title: 'Board minutes' })

      // AND: a non-admin member is the active session.
      await createAuthenticatedUser({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'Member User',
      })

      // WHEN: the member attempts a write they are not permitted to make.
      const response = await request.patch(`/api/tables/1/records/${taskId}`, {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Tampered' } },
      })

      // THEN: 404 with the canonical NOT_FOUND envelope — never 403, never the
      // record's data. The response must be byte-identical to the one a
      // genuinely absent record produces (API-ERRORS-004), which is what makes
      // the resource non-enumerable.
      expect(response.status()).toBe(404)
      await expect404NotFound(response, { errorMessage: 'Resource not found' })
    }
  )

  test(
    'API-ERRORS-013: a CHECK constraint violation returns 400, not a 409 "already exists"',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a table declaring the CHECK `code <> 'VOID'`.
      await startServerWithSchema(buildDbFailureApp('errors-013-app'))
      await createAuthenticatedUser()

      // WHEN: a client submits a code that violates it. Nothing in the API
      // layer pre-validates a table-level CHECK, so the value reaches the
      // database and trips it.
      const response = await request.post('/api/tables/1/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Mislabelled', code: 'VOID', status: 'todo' } },
      })

      // THEN: 400 — the client sent a value violating a declared rule.
      //
      // Not 409 'Resource already exists': nothing already exists, and nothing conflicts. A CHECK
      // violation carries a constraint name too (`chk_tasks_code_not_void` here), so the name alone
      // does not make a conflict.
      //
      // The CHECK is table-level on purpose: an undeclared select option is refused before the
      // write with a field-scoped 422, so it does not reach the database. Asserting the STATUS (not
      // the mechanism) admits any implementation that classifies a CHECK failure as a caller error.
      expect(response.status()).toBe(400)

      const body: unknown = await response.json()
      expect(body).toMatchObject({ success: false })

      // AND: the message must not claim a conflict that did not happen.
      const { message } = body as { message: string }
      expect(message).not.toContain('already exists')
    }
  )

  test(
    'API-ERRORS-014: a genuine uniqueness conflict returns 409 on SQLite, the zero-config default engine',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // The other half of API-ERRORS-013: a real conflict is a 409. SQLite words it `UNIQUE
      // constraint failed: tasks.code`, and a `bun:sqlite` error carries neither `code === '23505'`
      // nor `.constraint`.
      //
      // Pinned on SQLite specifically because that is the zero-config DEFAULT engine, the one every
      // self-hoster who never sets `DATABASE_URL` runs on.

      // GIVEN: a table with a unique index on `code`, and one row holding 'Q1'.
      await startServerWithSchema(buildDbFailureApp('errors-014-app'), {
        databaseEngine: 'sqlite',
      })
      await createAuthenticatedUser()
      await seedTask(request, { title: 'Quarterly report', code: 'Q1', status: 'todo' })

      // WHEN: a second row reuses that code.
      const response = await request.post('/api/tables/1/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Duplicate report', code: 'Q1', status: 'todo' } },
      })

      // THEN: 409 CONFLICT — this is the one failure class for which
      // 'Resource already exists' is literally true. A caller can retry with a new key, and no
      // operator is alerted for ordinary user contention.
      expect(response.status()).toBe(409)

      const parsed = decodeOrThrow(errorResponseSchema)(await response.json())
      expect(parsed.code).toBe('CONFLICT')
    }
  )

  test(
    'API-ERRORS-015: a failed batch restore reports 500 WITHOUT leaking SQL or schema',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // The status of a failed batch restore comes from the class of the failure, never from the
      // words of its message, and the message goes through `sanitizeError` like every other
      // route's.

      // GIVEN: a soft-deleted record that is legitimately restorable.
      await startServerWithSchema(buildDbFailureApp('errors-015-app'))
      await createAuthenticatedUser()
      const taskId = await seedTask(request, {
        title: 'Archived plan',
        code: 'ARCH',
        status: 'todo',
      })
      const deleted = await request.delete(`/api/tables/1/records/${taskId}`)
      expect(deleted.status()).toBe(204)

      // AND: the backing table is destroyed underneath the running app.
      await induceInfrastructureFailure(executeQuery)

      // WHEN: the restore is attempted.
      const response = await request.post('/api/tables/1/records/batch/restore', {
        headers: { 'Content-Type': 'application/json' },
        data: { ids: [Number(taskId)] },
      })

      // THEN: 500 — an infrastructure failure, never a 404.
      expect(response.status()).toBe(500)

      const parsed = decodeOrThrow(errorResponseSchema)(await response.json())
      expect(parsed.code).toBe('INTERNAL_ERROR')

      // AND: the message is redacted, as the user story requires ("500 Internal
      // Server Error (unexpected; details intentionally redacted)"). Responses are shaped, never
      // raw internals (rule S4).
      expect(parsed.message).not.toContain('SELECT')
      expect(parsed.message).not.toContain('Failed query')
      expect(parsed.message).not.toContain('tasks')
    }
  )

  test(
    'API-ERRORS-016: batch restore of an absent id still returns 404 (legitimate branch preserved)',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // The control for API-ERRORS-015, in the same spirit as API-ERRORS-012: a genuinely absent
      // record is still a 404.

      // GIVEN: a table with no record under the requested id.
      await startServerWithSchema(buildDbFailureApp('errors-016-app'))
      await createAuthenticatedUser()

      // WHEN: a restore names an id that has never existed.
      const response = await request.post('/api/tables/1/records/batch/restore', {
        headers: { 'Content-Type': 'application/json' },
        data: { ids: [99_999] },
      })

      // THEN: 404 with the canonical envelope — a genuinely absent resource,
      // classified on its own merits rather than on a substring of prose.
      expect(response.status()).toBe(404)
      await expect404NotFound(response, { errorMessage: 'Resource not found' })
    }
  )

  test(
    'API-ERRORS-017: on one route, one request, the failure ORIGIN alone decides 404 vs 500',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // The third cell of the UPDATE-route matrix. API-ERRORS-010 pins driver-origin → 500;
      // API-ERRORS-012 pins a GUARD-level denial →
      // 404. Neither reaches the database: 012's denial is refused by
      // `checkTableUpdatePermissionWithRole` before a statement is built. This one is in between —
      // a failure Sovrium's OWN code raises at the SQL layer, after the guards have all passed.
      //
      // That cell is `executeRecordUpdateCRUD`'s `result.length === 0` branch
      // (`update-helpers.ts`). It is reached by a PATCH against an id that does not exist.
      //
      // The STATUS is asserted and not the mechanism, as in API-ERRORS-013: this absence never
      // answers 500, and the injected fault never answers 404.

      // GIVEN: a table with no permissions block and no row-level predicate, so
      // no guard can be the reason for any 404 that follows, and an
      // authenticated user who demonstrably CAN write to it.
      await startServerWithSchema(buildDbFailureApp('errors-017-app'))
      await createAuthenticatedUser()
      const liveId = await seedTask(request, {
        title: 'Live record',
        code: 'LIVE',
        status: 'todo',
      })
      const proof = await request.patch(`/api/tables/1/records/${liveId}`, {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Live record (edited)' } },
      })
      expect(proof.status()).toBe(200)

      // The one request this test is about. Byte-identical on both sends; only
      // the state of the world changes between them.
      const patchAbsent = () =>
        request.patch('/api/tables/1/records/999999', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { title: 'Renamed' } },
        })

      // WHEN: that request runs against a healthy database.
      const applicationOrigin = await patchAbsent()

      // THEN: 404. The failure originated in Sovrium's own code — the UPDATE
      // matched no row — so it is one of the two classes S1 collapses, and the
      // caller cannot tell "absent" from "forbidden".
      expect(applicationOrigin.status()).toBe(404)
      await expect404NotFound(applicationOrigin, { errorMessage: 'Resource not found' })

      // AND WHEN: the backing table is destroyed and the SAME request is
      // repeated — same route, same session, same id, same body.
      await induceInfrastructureFailure(executeQuery)
      const driverOrigin = await patchAbsent()

      // THEN: 500. Nothing about the request changed, so the status can only
      // have been decided by where the failure CAME FROM. That is the whole
      // invariant: origin decides, and it is consulted before anything else.
      //
      // This half also fixes the ordering. Both failures arrive wrapped in the
      // same `DatabaseError` class, so a classifier that consulted the class
      // name — or the message text — before asking the driver-origin question
      // would answer 404 here and hide a database that is on fire.
      expect(driverOrigin.status()).toBe(500)
      const parsed = decodeOrThrow(errorResponseSchema)(await driverOrigin.json())
      expect(parsed.code).toBe('INTERNAL_ERROR')

      // AND: the 500 stays redacted — no statement, no schema names (rule S4).
      expect(parsed.message).not.toContain('SELECT')
      expect(parsed.message).not.toContain('UPDATE')
      expect(parsed.message).not.toContain('tasks')
    }
  )
})

/**
 * Two envelope rules that the coverage matrix at the top of this file does not reach.
 *
 * API-ERRORS-018: a body that is not JSON is the client's failure, so it answers 400, never a 500
 * that would page the operator for someone else's typo.
 *
 * API-ERRORS-019: the storage routes answer in the published envelope. `ErrorResponse`
 * (`src/domain/models/api/error.ts`, the named OpenAPI component) makes `message` REQUIRED and
 * `error` optional.
 */
test.describe('US-API-ERROR-RESPONSE-CONTRACT: Malformed Bodies and Envelope Drift', () => {
  test(
    'API-ERRORS-018: a non-JSON body on PATCH /api/auth/admin/users/:id returns 400, not 500',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signOut, signIn }) => {
      // GIVEN: An admin session — the role gate must pass, or the 404
      // anti-enumeration branch (API-ERRORS-002) answers before the body is read
      // and this spec would prove nothing about body handling.
      await startServerWithSchema({
        name: 'errors-018-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      const ADMIN = {
        email: 'admin@example.com',
        password: 'AdminPass123!',
        name: 'Admin User',
      }
      const admin = await createAuthenticatedAdmin(ADMIN)

      // Re-authenticate. For the FIRST user there is no existing admin to call
      // `/admin/set-role`, so the fixture falls back to writing `role = 'admin'`
      // straight into `auth.user` and keeps the original session. But
      // `applyAdminRoleCheckMiddleware` (api/auth/better-auth-routes.ts:161) gates
      // `/api/auth/admin/*` on `getSession().user.role` — the session's snapshot,
      // taken at sign-in, when the role was still the default. Without this
      // re-sign-in every request below is refused 404 by that middleware and the
      // handler is never reached.
      await signOut()
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // Positive control: a well-formed body on the SAME route and the SAME
      // session succeeds, so the failure below is attributable to the body alone
      // rather than to auth, the id, or a dead route. This must assert 2xx and
      // not merely "< 500" — a 404 from the role gate is also < 500.
      //
      // The role written is `admin`, not `member`: the target is the caller's
      // own id, so demoting would revoke the very privilege the malformed
      // request below still needs, and that request would be refused 404 by the
      // role gate instead of reaching the parser. An idempotent self-update
      // exercises the whole handler without changing the caller's authority.
      const wellFormed = await request.patch(`/api/auth/admin/users/${admin.user.id}`, {
        headers: { 'Content-Type': 'application/json' },
        data: { role: 'admin' },
      })
      expect(wellFormed.status()).toBe(200)

      // WHEN: The same admin sends a body that is not JSON.
      const response = await request.patch(`/api/auth/admin/users/${admin.user.id}`, {
        headers: { 'Content-Type': 'application/json' },
        data: Buffer.from('{"role":'),
      })

      // THEN: A 4xx client error, not a 5xx.
      expect(response.status()).toBe(400)
      const body = decodeOrThrow(errorResponseSchema)(await response.json())
      expect(body.success).toBe(false)
      expect(body.code).not.toBe('INTERNAL_ERROR')
    }
  )

  test(
    'API-ERRORS-019: storage error responses decode against the published ErrorResponse component',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An app with auth and no declared buckets. The avatar route falls
      // back to its engine-owned `avatars` bucket, so it reaches the bytes and
      // refuses them for not being an image.
      await startServerWithSchema({
        name: 'errors-019-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // WHEN: Each storage error path below is driven to its refusal — the
      // signed-URL 401 (no session), 404 (undeclared bucket) and two 400s
      // (missing `files`, missing `path`), plus the avatar 400 (bytes that are
      // not a decodable image).
      //
      // THEN: Every one of those bodies decodes against `errorResponseSchema`.
      // Each step's `decodeOrThrow` IS the assertion: the schema requires
      // `message`, so a `{ success, error, code }` body fails to decode with
      // `SchemaError: Missing key`. The status and `code` assertions alongside it
      // pin the rest of the answer.

      // Anonymous first: the signed-URL routes answer 401 before any session
      // exists.
      await test.step('401 on POST /api/buckets/:bucket/sign/batch without a session', async () => {
        const response = await request.post('/api/buckets/system/sign/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { files: [{ path: 'x.txt' }] },
        })
        expect(response.status()).toBe(401)
        const body = decodeOrThrow(errorResponseSchema)(await response.json())
        expect(body.message).toContain('Unauthorized')
      })

      // The session must be an ADMIN: the implicit private `default` bucket
      // declares no `permissions.sign`, so signing defaults to admin-only. A
      // plain member is refused 404 by the anti-enumeration gate on
      // `POST /api/buckets/:bucket/sign` and would never reach the 400 branch
      // this sweep is about — the step would then pass for the wrong reason.
      await createAuthenticatedAdmin()

      // Positive control: the signing route genuinely works for this session,
      // so each refusal below is about the specific input and not about a route
      // that rejects everything.
      await test.step('control: the batch signing route succeeds for this session', async () => {
        const upload = await request.post('/api/buckets/system/files', {
          multipart: {
            file: { name: 'exists.txt', mimeType: 'text/plain', buffer: Buffer.from('here') },
          },
        })
        expect(upload.status()).toBeLessThan(300)
        const { key } = (await upload.json()) as { key: string }
        const signed = await request.post('/api/buckets/system/sign/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { files: [{ path: key }] },
        })
        expect(signed.status()).toBe(200)
      })

      await test.step('404 on an undeclared bucket', async () => {
        const response = await request.post('/api/buckets/no-such-bucket/sign/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { files: [] },
        })
        expect(response.status()).toBe(404)
        const body = decodeOrThrow(errorResponseSchema)(await response.json())
        expect(body.message).toContain('Bucket not found')
      })

      await test.step('400 when the batch body carries no files array', async () => {
        const response = await request.post('/api/buckets/system/sign/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: {},
        })
        expect(response.status()).toBe(400)
        const body = decodeOrThrow(errorResponseSchema)(await response.json())
        expect(body.code).toBe('BAD_REQUEST')
        expect(body.message).toContain('files')
      })

      await test.step('400 when the single-sign body carries no path', async () => {
        const response = await request.post('/api/buckets/system/sign', {
          headers: { 'Content-Type': 'application/json' },
          data: {},
        })
        expect(response.status()).toBe(400)
        const body = decodeOrThrow(errorResponseSchema)(await response.json())
        expect(body.code).toBe('BAD_REQUEST')
        expect(body.message).toContain('path')
      })

      await test.step('400 when the avatar upload is not a decodable image', async () => {
        // No `avatars` bucket is declared, which is no fault: the route falls back to an
        // engine-owned bucket (`API-ACCOUNT-AVATAR-008`), so it gets as far as decoding the bytes
        // and reports THAT.
        const response = await request.post('/api/account/avatar', {
          multipart: {
            file: { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('not-a-png') },
          },
        })
        expect(response.status()).toBe(400)
        const body = decodeOrThrow(errorResponseSchema)(await response.json())
        expect(body.code).toBe('BAD_REQUEST')
        expect(body.message).toContain('image')
      })
    }
  )
})

/**
 * E2E Tests for the canonical code VOCABULARY
 *
 * User Story: US-API-ERROR-RESPONSE-CONTRACT
 * Source Doc: docs/user-stories/as-developer/api/error-response-contract.md
 *
 * The blocks above pin the envelope's SHAPE — `{ success, message, code }` on
 * every 4xx/5xx. These two pin its `code` VOCABULARY: a route sends only codes the published union
 * lists, so a generated client can handle them exhaustively, and it sends the code of its own
 * status, never the closest neighbour's.
 */
test.describe('US-API-ERROR-RESPONSE-CONTRACT: Canonical Code Vocabulary', () => {
  test(
    'API-ERRORS-020: a 401 from the comment gate carries UNAUTHORIZED, like every other 401 on the API',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a table carrying BOTH halves of the only configuration that
      // reaches this gate. `guestComments: true` is what makes the auth
      // middleware inject a guest principal instead of 401-ing the request
      // itself (`isGuestCommentCreateRequest` + `hasGuestCommentsEnabled`,
      // `presentation/api/middleware/auth.ts`); `moderation: 'auth-required'`
      // is then what refuses that guest inside the handler. Without the first,
      // the caller never reaches the handler and the global 401 answers —
      // which looks identical from outside and makes the test prove nothing.
      // `permissions` must admit the guest role at both rungs, or
      // `resolveCommentableTable` answers 404 first (S1).
      await startServerWithSchema({
        name: 'comment-auth-envelope-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'articles',
            permissions: { read: 'all', comment: 'all' },
            comments: { guestComments: true, moderation: 'auth-required' },
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
      })

      // WHEN: an anonymous caller posts a comment.
      const response = await request.post('/api/tables/articles/records/1/comments', {
        headers: { 'Content-Type': 'application/json' },
        data: { content: 'Posted without signing in.' },
      })

      // THEN: the refusal is the canonical 401 envelope, using the canonical
      // code. A second spelling for "you are not signed in" forces every
      // client to know both, and the union that generates those clients lists
      // only one.
      expect(response.status()).toBe(401)
      const body = decodeOrThrow(errorResponseSchema)(await response.json())
      expect(body.success).toBe(false)
      expect(body.code).toBe('UNAUTHORIZED')
      expect(body.message.length).toBeGreaterThan(0)
    }
  )

  test(
    'API-ERRORS-021: a webhook refusing the request method carries METHOD_NOT_ALLOWED, not BAD_REQUEST',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // The distinction is not cosmetic. `BAD_REQUEST` tells a client its
      // PAYLOAD was wrong, so the repair is to fix the body and resend — which
      // will fail identically forever. The repair here is to change the verb.

      // GIVEN: a webhook trigger that accepts POST only.
      await startServerWithSchema({
        name: 'webhook-method-envelope-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'post-only',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'noop',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: it is called with GET.
      const response = await request.get('/api/automations/post-only/webhook')

      // THEN: 405 with the code that names the refusal, and the `allowed` list
      // and `error` slug APP-AUTOMATION-TRIGGER-WEBHOOK-011 already pins stand beside it.
      expect(response.status()).toBe(405)
      const raw = (await response.json()) as { readonly allowed?: readonly string[] }
      expect(raw.allowed).toContain('POST')
      const body = decodeOrThrow(errorResponseSchema)(raw)
      expect(body.success).toBe(false)
      expect(body.error).toBe('method_not_allowed')
      expect(body.code).toBe('METHOD_NOT_ALLOWED')
    }
  )
})

const oneNotFoundShapeApp = {
  name: 'errors-023-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }] as const,
    groups: [{ name: 'sales' }],
  },
  tables: [
    {
      id: 1,
      name: 'contacts',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
    },
  ],
  buckets: [{ name: 'uploads' }],
  agents: [{ name: 'helper', role: 'member' as const, systemPrompt: 'Answer contact questions.' }],
}

/** Roads an ADMIN asks for a thing that does not exist. */
type Road = readonly [method: 'GET' | 'POST' | 'DELETE', path: string]

const MISSING_THING_ROADS: readonly Road[] = [
  // control: the records road answers the same shape
  ['GET', '/api/tables/nosuch/records'],
  ['GET', '/api/admin/automations/runs/99999'],
  ['POST', '/api/admin/automations/nosuch/pause'],
  ['GET', '/api/admin/forms/nosuch'],
  ['GET', '/api/admin/forms/nosuch/submissions/1'],
  ['GET', '/api/admin/forms/nosuch/analytics'],
  ['GET', '/api/admin/forms/nosuch/submissions/export'],
  ['GET', '/api/admin/agents/nosuch/conversations'],
  ['GET', '/api/admin/connections/nosuch'],
  ['GET', '/api/admin/schema/component-types/nosuch'],
  ['GET', '/api/session/active-scope/nosuch'],
  ['GET', '/api/automations/runs/99999'],
  ['POST', '/api/automations/nosuch/trigger'],
  ['POST', '/api/automations/runs/99999/cancel'],
  ['POST', '/api/automations/runs/99999/approvals/1/approve'],
  ['GET', '/api/automations/nosuch/webhook'],
  ['GET', '/api/auth/organization/get-team?teamId=nosuch'],
  ['GET', '/api/ai/agents/nosuch/config'],
  ['POST', '/api/agents/nosuch/chat'],
  ['GET', '/api/ai/mcp/server/status'],
  ['GET', '/api/ai/conversations/nosuch'],
  ['GET', '/api/buckets/nosuch/files/brochure.pdf'],
  ['GET', '/api/buckets/uploads/files/brochure.pdf'],
  ['POST', '/api/buckets/nosuch/sign'],
  ['DELETE', '/api/admin/invitations/nosuch'],
  ['GET', '/api/nosuch-route'],
]

/** Roads a MEMBER is denied with a 404 (S1: the route stays invisible). */
const DENIED_ROADS: readonly Road[] = [
  // control: the admin console guard answers the same shape
  ['GET', '/api/admin/forms'],
  ['GET', '/api/openapi.json'],
  ['POST', '/api/ai/rag/rebuild'],
  ['GET', '/api/auth/admin/list-users'],
  ['POST', '/api/auth/admin/invite-user'],
  ['POST', '/api/auth/organization/create-team'],
  ['POST', '/api/account/purge-due'],
]

const DATA_FOR: Record<string, unknown> = {
  '/api/agents/nosuch/chat': { message: 'Who owns the Northwind account?' },
  '/api/buckets/nosuch/sign': { path: 'brochure.pdf' },
  '/api/auth/admin/invite-user': { email: 'new.hire@example.com' },
  '/api/auth/organization/create-team': { name: 'partners' },
}

/** What a client keyed on the envelope reads from one road's answer. */
const readRoad = async (request: APIRequestContext, [method, path]: Road) => {
  const response =
    method === 'GET'
      ? await request.get(path)
      : method === 'DELETE'
        ? await request.delete(path)
        : await request.post(path, { data: DATA_FOR[path] ?? {} })
  const text = await response.text()
  const body = ((): Record<string, unknown> | 'not JSON' => {
    try {
      return JSON.parse(text) as Record<string, unknown>
    } catch {
      return 'not JSON'
    }
  })()
  return {
    road: `${method} ${path}`,
    status: response.status(),
    success: body === 'not JSON' ? body : body['success'],
    error: body === 'not JSON' ? body : body['error'],
    code: body === 'not JSON' ? body : body['code'],
    message: body === 'not JSON' ? body : typeof body['message'],
  }
}

const DECIDED = (road: Road) => ({
  road: `${road[0]} ${road[1]}`,
  status: 404,
  success: false,
  error: 'Not Found',
  code: 'NOT_FOUND',
  message: 'string',
})

/**
 * One 404 shape on every road (API-ERRORS-023)
 *
 * API-ERRORS-022 holds the records roads; this holds the rest of the API: every 404, an `/api/*`
 * path no route matches included, is `{ success: false, error: 'Not Found', message, code:
 * 'NOT_FOUND' }`. `message` stays free — it may still say which thing was not found — and a road
 * may keep keys of its own beside the four (the MCP routes' `enabled`). A client keyed on `error`
 * or `code` then reads one answer for one condition, whichever road told it.
 */
test.describe('US-API-ERROR-RESPONSE-CONTRACT: One 404 shape on every road', () => {
  test(
    'API-ERRORS-023: every 404 on the admin, AI, analytics, auth, buckets, OpenAPI and automations roads answers one shape — { success: false, error: "Not Found", message, code: "NOT_FOUND" }',
    { tag: ['@spec', '@domain:api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: an app with a table, a bucket, an agent and a group, and an admin
      await startServerWithSchema(oneNotFoundShapeApp)
      await createAuthenticatedAdmin()

      // WHEN: the admin asks each road for a thing that does not exist
      const missing = []
      for (const road of MISSING_THING_ROADS) missing.push(await readRoad(request, road))

      // THEN: every road answers 404 with the one shape (soft, so the denials below are measured in
      // the same run)
      expect.soft(missing).toEqual(MISSING_THING_ROADS.map(DECIDED))

      // WHEN: a member calls the roads a member may not see
      await createAuthenticatedMember({ email: 'member@example.com' })
      const denied = []
      for (const road of DENIED_ROADS) denied.push(await readRoad(request, road))

      // THEN: each denial is the same 404 as a missing thing — never another shape
      expect(denied).toEqual(DENIED_ROADS.map(DECIDED))
    }
  )
})

/**
 * Internal errors and the report they lead to (API-ERRORS-024..028)
 *
 * Source story: docs/user-stories/as-developer/cli/commands/report.md
 * (`US-CLI-COMMANDS-REPORT`) and DEC-770.
 *
 * An internal error is the one answer whose cause is Sovrium's, so it is the
 * one an operator may want to report. The OPERATOR gets the way to do it — the
 * server log line names the request id, the error's signature and the
 * `sovrium report --request-id` command — while whoever made the request, an
 * app's visitor as often as not, gets the request id ONLY: no issue address in
 * the JSON envelope, none on the HTML error page, and none in the log either,
 * because logs are often shipped to a third-party service.
 *
 * Two genuine internal errors, no fault faked: a write whose backing table was
 * dropped under the running app (the `induceInfrastructureFailure` trigger the criteria above use),
 * and the non-production `GET /test/error` page route, which throws on every request.
 *
 * DEC-787 splits them: the dropped table is a failure the OPERATOR can fix
 * (`database-schema-drift`), so its log line names that fix and offers no bug
 * report (API-ERRORS-028), while `/test/error` stays an engine defect. And a
 * console page whose render throws inside its route's own catch is kept and
 * named like any other 500 (API-ERRORS-027).
 */
/** The operator the console-render criterion signs in as. */
const CONSOLE_ADMIN = {
  email: 'errors-admin@example.com',
  password: 'AdminPass123!',
  name: 'Errors Admin',
} as const

/** An app whose console lists one table, `invoices`, for API-ERRORS-027. */
const consoleRenderFailureApp = {
  name: 'errors-027-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [
        { id: 1, name: 'customer', type: 'single-line-text' as const },
        { id: 2, name: 'total', type: 'integer' as const },
      ],
    },
  ],
}

/** The `[sig:<8 hex>]` an internal-error log line carries. */
const signatureOf = (line: string): string => line.match(/\[sig:([0-9a-f]{8})\]/)![1]!

test.describe('US-API-ERROR-RESPONSE-CONTRACT: Internal errors carry a request id, never an issue address', () => {
  test(
    'API-ERRORS-024: a 500 envelope carries the request id the response header names, and no issue address',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: an authenticated user who owns a record, and the table dropped
      // underneath the running app
      await startServerWithSchema(buildDbFailureApp('errors-024-app'))
      await createAuthenticatedUser()
      const taskId = await seedTask(request, {
        title: 'Invoice run for March',
        code: 'INV-03',
        status: 'todo',
      })
      await induceInfrastructureFailure(executeQuery)

      // WHEN: the user updates the record
      const response = await request.patch(`/api/tables/1/records/${taskId}`, {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Invoice run for March (sent)' } },
      })

      // THEN: the canonical 500 envelope
      expect(response.status()).toBe(500)
      const raw = await response.text()
      const parsed = decodeOrThrow(errorResponseSchema)(JSON.parse(raw))
      expect(parsed.code).toBe('INTERNAL_ERROR')

      // AND: it names the request, by the same id the X-Request-Id header carries
      const headerId = response.headers()['x-request-id'] ?? ''
      expect(headerId).not.toBe('')
      expect((JSON.parse(raw) as { requestId?: unknown }).requestId).toBe(headerId)

      // AND: nothing in it points the caller at the engine's issue tracker
      expect(raw).not.toContain('github.com')
      expect(raw).not.toContain('sovrium report')
    }
  )

  test(
    'API-ERRORS-025: the HTML error page a visitor sees names the request id and links no issue tracker',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a running app whose non-production error route throws
      await startServerWithSchema({
        name: 'errors-025-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // WHEN: a browser meets that internal error
      const response = await request.get('/test/error', {
        headers: { Accept: 'text/html,application/xhtml+xml' },
      })

      // THEN: the HTML error page, which names the request so it can be quoted
      expect(response.status()).toBe(500)
      expect(response.headers()['content-type']).toContain('text/html')
      const html = await response.text()
      const requestId = response.headers()['x-request-id'] ?? ''
      expect(requestId).not.toBe('')
      expect(html).toContain(requestId)

      // AND: no address of the engine's tracker, and no reporting command —
      // the visitor is not the operator
      expect(html).not.toContain('github.com/sovrium')
      expect(html).not.toContain('issues/new')
      expect(html).not.toContain('sovrium report')
    }
  )

  test(
    'API-ERRORS-026: the log line of an internal error names the request id, its signature and sovrium report --request-id, and no address',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, serverOutput }) => {
      // GIVEN: a running app whose non-production error route throws
      await startServerWithSchema({
        name: 'errors-026-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // WHEN: a request meets that internal error, twice
      const first = await request.get('/test/error', { headers: { Accept: 'text/html' } })
      const second = await request.get('/test/error', { headers: { Accept: 'text/html' } })
      expect(first.status()).toBe(500)
      expect(second.status()).toBe(500)
      const firstId = first.headers()['x-request-id'] ?? ''
      const secondId = second.headers()['x-request-id'] ?? ''
      expect(firstId).not.toBe(secondId)

      // THEN: each request has its log line, naming its id and a signature
      const linesFor = (id: string): readonly string[] =>
        serverOutput()
          .split('\n')
          .filter((line) => line.includes(id))
      await expect.poll(() => linesFor(secondId).length, { timeout: 10_000 }).toBeGreaterThan(0)
      const firstLine = linesFor(firstId).find((line) => /\[sig:[0-9a-f]{8}\]/.test(line))
      const secondLine = linesFor(secondId).find((line) => /\[sig:[0-9a-f]{8}\]/.test(line))
      expect(firstLine, `a log line naming ${firstId} and a signature`).toBeDefined()
      expect(secondLine, `a log line naming ${secondId} and a signature`).toBeDefined()

      // AND: the same failure gives the same signature on both requests
      expect(signatureOf(secondLine!)).toBe(signatureOf(firstLine!))

      // AND: the operator is told how to report it
      expect(serverOutput()).toContain(`sovrium report --request-id ${firstId}`)

      // AND: the log carries no issue address — logs travel to other services
      expect(serverOutput()).not.toContain('github.com/sovrium')
      expect(serverOutput()).not.toContain('issues/new')
    }
  )

  // ── Every 500 path keeps its failure; only a defect is the engine's (DEC-787) ──

  test(
    'API-ERRORS-027: a console page whose render fails answers an error page naming its request id, and the server keeps that failure under the id',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: an admin whose console lists the `invoices` table, one invoice,
      // and that table dropped under the running app — the console's page for
      // that invoice reads its row while it draws, so its render throws. (The table's list page
      // reads no row on the server: its grid and its toolbar load in the browser, so it cannot
      // carry this failure.)
      await startServerWithSchema(consoleRenderFailureApp, { adminBootstrap: CONSOLE_ADMIN })
      await signIn({ email: CONSOLE_ADMIN.email, password: CONSOLE_ADMIN.password })
      const [invoice] = (
        await executeQuery(
          "INSERT INTO invoices (customer, total) VALUES ('Northwind Traders', 1200) RETURNING id"
        )
      ).rows
      const invoicePage = `/_admin/records/invoices/${invoice.id}`
      expect((await request.get(invoicePage)).status()).toBe(200)
      await executeQuery('DROP TABLE invoices')

      // WHEN: the admin opens that invoice's console page
      const response = await request.get(invoicePage, {
        headers: { Accept: 'text/html,application/xhtml+xml' },
      })

      // THEN: the HTML error page, naming the request the header names
      expect(response.status()).toBe(500)
      expect(response.headers()['content-type']).toContain('text/html')
      const requestId = response.headers()['x-request-id'] ?? ''
      expect(requestId).not.toBe('')
      expect(await response.text()).toContain(requestId)

      // AND: the failure is kept under that id — the admin's report read finds it
      // (it answers 404 for an id nothing is kept under)
      const kept = await request.get(`/api/admin/reports/requests/${requestId}`)
      expect(kept.status()).toBe(200)
    }
  )

  test(
    'API-ERRORS-028: the log line of an internal error the operator can fix names its fix and no sovrium report command; an engine defect’s still names the command',
    { tag: ['@spec', '@domain:api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      executeQuery,
      serverOutput,
    }) => {
      // GIVEN: a user who owns a record, and an engine defect the server
      // answered (the control: its line names the reporting command)
      await startServerWithSchema(buildDbFailureApp('errors-028-app'))
      await createAuthenticatedUser()
      const taskId = await seedTask(request, {
        title: 'Quarterly VAT return',
        code: 'VAT-Q3',
        status: 'todo',
      })
      const defect = await request.get('/test/error', { headers: { Accept: 'text/html' } })
      expect(defect.status()).toBe(500)
      const defectId = defect.headers()['x-request-id'] ?? ''

      // AND: the table dropped outside Sovrium, under the running app
      await induceInfrastructureFailure(executeQuery)

      // WHEN: the user updates the record
      const drift = await request.patch(`/api/tables/1/records/${taskId}`, {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Quarterly VAT return (filed)' } },
      })

      // THEN: the caller's answer is unchanged — the canonical 500 with its id
      expect(drift.status()).toBe(500)
      const driftId = drift.headers()['x-request-id'] ?? ''
      expect(((await drift.json()) as { requestId?: unknown }).requestId).toBe(driftId)

      // AND: the operator's log line names the fix, and offers no bug report
      const linesFor = (id: string): string =>
        serverOutput()
          .split('\n')
          .filter((line) => line.includes(id))
          .join('\n')
      await expect.poll(() => linesFor(driftId), { timeout: 10_000 }).toContain('operator-fixable')
      expect(linesFor(driftId)).toContain('database-schema-drift')
      expect(linesFor(driftId)).not.toContain(`sovrium report --request-id ${driftId}`)

      // AND: the engine defect on the same boot still names the command
      expect(linesFor(defectId)).toContain(`sovrium report --request-id ${defectId}`)
    }
  )
})
