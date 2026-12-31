/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for GET /api/account/pending-erasure
 *
 * Source: src/presentation/api/auth/account-routes.ts (pending-erasure read handler)
 * src/application/use-cases/auth/account.ts (LoadPendingErasure use case)
 * Schema: src/domain/models/api/auth/account/account.ts
 * → accountPendingErasureResponseSchema (`{ items: [{ id, email, scheduledErasureAt, requestedAt,
 * gracePeriodDays }] }`)
 *
 * Why this endpoint exists: the GDPR pending-erasure table needs a
 * `dataSource.system` rows endpoint to BIND to (read again after the
 * erase/cancel POSTs). `POST /api/account/delete` mutates the schedule; this companion READ
 * surfaces the caller's OWN pending erasure as a `{ items }` rows envelope a table can render.
 *
 * Pending-Erasure Read Behavior:
 * - Session-bound: returns the CALLER'S OWN pending erasure only. There is no
 *   client-supplied user id, so cross-account reads are impossible by
 *   construction (no enumeration surface).
 * - No pending erasure (scheduledErasureAt is NULL) -> 200 + `{ items: [] }`.
 * - A scheduled erasure -> 200 + exactly ONE item:
 *   `{ id, email, scheduledErasureAt, requestedAt, gracePeriodDays: 7 }`.
 *   `id` is the caller's user id (a stable row id for the table system
 *   binding); `email` is the caller's OWN address (session-bound, so the pending
 *   table can name whose account is on its way out); `requestedAt` is DERIVED
 *   (scheduledErasureAt − gracePeriodDays).
 * - Cancelling a pending erasure clears it -> the next read is `{ items: [] }`.
 * - Unauthenticated -> 401 (the same `unauthorized` envelope as the sibling
 *   export/delete handlers; the read is purely session-scoped so there is no id
 *   to 404-anti-enumerate).
 *
 * NOTE on session revocation: scheduling an erasure (`{ confirm: true }`)
 * REVOKES every caller session (API-ACCOUNT-DELETE-003), so each test signs back
 * in before reading the pending state (mirrors API-ACCOUNT-DELETE-005).
 */

/** ISO 8601 millisecond-precision timestamp (matches the account-delete specs). */
const ISO_8601 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

/** 7-day grace window in milliseconds — the contract's fixed gracePeriodDays. */
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000

test.describe('US-ACCOUNT-PENDING-ERASURE: GET /api/account/pending-erasure', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of acceptance criteria
  // ============================================================================

  test(
    'API-ACCOUNT-PENDING-ERASURE-001: a caller with no scheduled erasure reads an empty items envelope',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: An authenticated user who has NOT scheduled an erasure
      await startServerWithSchema({
        name: 'account-pending-empty-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({
        email: 'pending-001@example.com',
        password: 'PendingPassword123!',
        name: 'No Pending Subject',
      })

      // WHEN: The caller reads their pending erasure
      const response = await request.get('/api/account/pending-erasure')

      // THEN: The response is 200 with an empty items array (nothing pending)
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.items).toEqual([])
    }
  )

  test(
    'API-ACCOUNT-PENDING-ERASURE-002: a scheduled erasure surfaces exactly one item with the scheduled date, derived requestedAt, and grace period',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, signIn }) => {
      // GIVEN: An authenticated user who schedules an erasure
      await startServerWithSchema({
        name: 'account-pending-scheduled-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      const auth = await createAuthenticatedUser({
        email: 'pending-002@example.com',
        password: 'PendingPassword123!',
        name: 'Pending Subject',
      })
      const before = Date.now()
      const schedule = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(schedule.status()).toBe(202)

      // GIVEN: Scheduling revoked the session — sign back in to read the state
      await signIn({ email: 'pending-002@example.com', password: 'PendingPassword123!' })

      // WHEN: The caller reads their pending erasure
      const response = await request.get('/api/account/pending-erasure')

      // THEN: Exactly one item is returned for the caller's own account
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.items).toHaveLength(1)
      const item = body.items[0]

      // THEN: the item carries the caller's id (the stable row id for a system binding)
      expect(item.id).toBe(auth.user.id)

      // THEN: the item carries the caller's OWN email (session-bound, no PII leak —
      // it lets the pending table render whose account is scheduled for erasure)
      expect(item.email).toBe(auth.user.email)

      // THEN: scheduledErasureAt is an ISO 8601 timestamp ~ now + 7 days
      expect(item.scheduledErasureAt).toMatch(ISO_8601)
      const scheduledAt = new Date(item.scheduledErasureAt).getTime()
      expect(scheduledAt).toBeGreaterThanOrEqual(before + SEVEN_DAYS_MS - 60_000)
      expect(scheduledAt).toBeLessThanOrEqual(Date.now() + SEVEN_DAYS_MS + 60_000)

      // THEN: the fixed 7-day grace period rides along
      expect(item.gracePeriodDays).toBe(7)

      // THEN: requestedAt is the request moment — ISO 8601, ~ now, and exactly
      // one grace window BEFORE the scheduled erasure (derived, not stored)
      expect(item.requestedAt).toMatch(ISO_8601)
      const requestedAt = new Date(item.requestedAt).getTime()
      expect(requestedAt).toBeGreaterThanOrEqual(before - 60_000)
      expect(requestedAt).toBeLessThanOrEqual(Date.now() + 60_000)
      expect(scheduledAt - requestedAt).toBe(SEVEN_DAYS_MS)
    }
  )

  test(
    'API-ACCOUNT-PENDING-ERASURE-003: cancelling a pending erasure clears it — the next read is empty',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, signIn }) => {
      // GIVEN: An authenticated user who scheduled then cancelled an erasure
      await startServerWithSchema({
        name: 'account-pending-cancel-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser({
        email: 'pending-003@example.com',
        password: 'PendingPassword123!',
        name: 'Cancel Pending Subject',
      })
      const schedule = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(schedule.status()).toBe(202)

      // GIVEN: Sign back in (scheduling revoked the session), then cancel
      await signIn({ email: 'pending-003@example.com', password: 'PendingPassword123!' })
      const cancel = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { cancel: true },
      })
      expect(cancel.status()).toBe(200)

      // WHEN: The caller reads their pending erasure after cancelling
      const response = await request.get('/api/account/pending-erasure')

      // THEN: The pending erasure is gone — an empty items envelope (so a bound
      // table refetch clears the row)
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.items).toEqual([])
    }
  )

  test(
    'API-ACCOUNT-PENDING-ERASURE-004: an unauthenticated request returns 401 (no pending state leaks)',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: An app with auth enabled but NO authenticated session
      await startServerWithSchema({
        name: 'account-pending-unauth-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // WHEN: An anonymous client reads the pending-erasure endpoint
      const response = await request.get('/api/account/pending-erasure')

      // THEN: The request is rejected 401 — the read is session-scoped, so no
      // pending-erasure state is ever surfaced to an unauthenticated caller
      expect(response.status()).toBe(401)
    }
  )

  // ============================================================================
  // @regression test - ONE comprehensive workflow covering all behaviors
  // ============================================================================

  test(
    'API-ACCOUNT-PENDING-ERASURE-REGRESSION: anon is 401, then a caller reads empty, schedules (one pending item), and cancels (empty again)',
    { tag: ['@regression', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, signIn }) => {
      await startServerWithSchema({
        name: 'account-pending-regression-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      await test.step('API-ACCOUNT-PENDING-ERASURE-004: an unauthenticated read is rejected 401', async () => {
        const response = await request.get('/api/account/pending-erasure')
        expect(response.status()).toBe(401)
      })

      const auth = await createAuthenticatedUser({
        email: 'pending-regression@example.com',
        password: 'PendingPassword123!',
        name: 'Pending Regression Subject',
      })

      await test.step('API-ACCOUNT-PENDING-ERASURE-001: a caller with no schedule reads an empty envelope', async () => {
        const response = await request.get('/api/account/pending-erasure')
        expect(response.status()).toBe(200)
        expect((await response.json()).items).toEqual([])
      })

      const before = Date.now()
      const schedule = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(schedule.status()).toBe(202)
      // Scheduling revoked the session — sign back in to read + cancel.
      await signIn({ email: 'pending-regression@example.com', password: 'PendingPassword123!' })

      await test.step('API-ACCOUNT-PENDING-ERASURE-002: the scheduled erasure surfaces as exactly one item', async () => {
        const response = await request.get('/api/account/pending-erasure')
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.items).toHaveLength(1)
        const item = body.items[0]
        expect(item.id).toBe(auth.user.id)
        expect(item.email).toBe(auth.user.email)
        expect(item.gracePeriodDays).toBe(7)
        expect(item.scheduledErasureAt).toMatch(ISO_8601)
        const scheduledAt = new Date(item.scheduledErasureAt).getTime()
        expect(scheduledAt).toBeGreaterThanOrEqual(before + SEVEN_DAYS_MS - 60_000)
        expect(new Date(item.requestedAt).getTime()).toBeLessThanOrEqual(Date.now() + 60_000)
      })

      await test.step('API-ACCOUNT-PENDING-ERASURE-003: cancelling clears the pending erasure', async () => {
        const cancel = await request.post('/api/account/delete', {
          headers: { 'Content-Type': 'application/json' },
          data: { cancel: true },
        })
        expect(cancel.status()).toBe(200)
        const response = await request.get('/api/account/pending-erasure')
        expect(response.status()).toBe(200)
        expect((await response.json()).items).toEqual([])
      })
    }
  )
})
