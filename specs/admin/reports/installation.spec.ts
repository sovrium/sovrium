/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the two report reads that take no id — reporting a problem
 * when nothing failed on screen:
 *
 *   GET /api/admin/reports/installation — the blank bug form, prefilled with
 *       this installation's facts and nothing else
 *   GET /api/admin/reports/latest       — the report of the most recent
 *       internal error the server kept that is Sovrium's to fix
 *
 * Source story: docs/user-stories/as-business-admin/admin/reports/installation.md
 * Validates: US-ADMIN-REPORTS-INSTALLATION
 * Wire contract: `src/domain/models/api/admin/reports/report-latest.ts`
 *
 * A refusal and a missing route are the same three digits, so every 404
 * criterion reads a 200 on the same boot first.
 * The kept failures are REAL ones: the non-production `GET /test/error` page
 * route throws, and the server keeps that internal error under the id its
 * `X-Request-Id` header names — the store the id read and `--last-error` read.
 *
 * A file of its own rather than a third block of `addresses.spec.ts` because the
 * story is its own (`installation.md`), and the progress gate pairs a story with
 * the spec file named after it.
 */

import { test, expect } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Reports Admin' }
const MEMBER = { email: 'member@example.com', password: 'MemberPass123!', name: 'Member' }

/** The new-issue address every report opens, before its query. */
const NEW_ISSUE = 'https://github.com/sovrium/sovrium/issues/new'

/**
 * An app whose every name is distinctive, so a report that leaked one of them
 * — the app's, a table's, a field's or an automation's — is caught.
 */
const installationApp = {
  name: 'harbourline-freight-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'consignment_manifests',
      fields: [
        { name: 'container_ref', type: 'single-line-text' },
        { name: 'berth_slot', type: 'single-line-text' },
      ],
    },
  ],
  automations: [
    {
      name: 'tidal-window-sync',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'stampBerth',
          type: 'record',
          operator: 'create',
          props: { table: 'consignment_manifests', data: { container_ref: 'MSKU-7781' } },
        },
      ],
    },
  ],
} as const

/** Make the server answer one internal error, and return the request id it names. */
async function recordInternalError(request: APIRequestContext): Promise<string> {
  const thrown = await request.get('/test/error', { headers: { Accept: 'text/html' } })
  expect(thrown.status()).toBe(500)
  const requestId = thrown.headers()['x-request-id'] ?? ''
  expect(requestId).not.toBe('')
  return requestId
}

/** Read the installation address, asserting the 200 and the flat `{ url }` body. */
async function readInstallationAddress(request: APIRequestContext): Promise<URL> {
  const response = await request.get('/api/admin/reports/installation')
  expect(response.status()).toBe(200)
  expect(response.headers()['content-type'] ?? '').toContain('application/json')
  const body = (await response.json()) as { readonly url?: unknown }
  expect(Object.keys(body)).toEqual(['url'])
  expect(typeof body.url).toBe('string')
  return new URL(body.url as string)
}

test.describe('US-ADMIN-REPORTS-INSTALLATION: a bug report when nothing failed on screen', () => {
  test(
    'ADMIN-REPORTS-INSTALLATION-001: an admin reads the blank bug form address prefilled with the version, the database and the Environment block, with no title, no logs and no triage field set',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: an admin on a server that has failed at nothing
      await startServerWithSchema(installationApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin asks for the installation report
      const address = await readInstallationAddress(request)

      // THEN: the bug form, carrying the installation's facts
      expect(`${address.origin}${address.pathname}`).toBe(NEW_ISSUE)
      expect(address.searchParams.get('template')).toBe('bug.yml')
      expect(address.searchParams.get('version') ?? '').toMatch(/^\d+\.\d+\.\d+/)
      expect(address.searchParams.get('database')).toMatch(/^(SQLite|PostgreSQL)$/)
      const steps = address.searchParams.get('steps') ?? ''
      expect(steps).toMatch(/^Environment:\n/)
      expect(steps).toMatch(/^- database: (SQLite|PostgreSQL)$/m)

      // AND: nothing about a failure — there is none to describe
      expect(address.searchParams.get('title') ?? '').toBe('')
      expect(address.searchParams.get('logs') ?? '').toBe('')

      // AND: no triage field, which only a maintainer sets
      for (const key of ['labels', 'assignees', 'milestone', 'projects']) {
        expect(address.searchParams.has(key)).toBe(false)
      }
    }
  )

  test(
    'ADMIN-REPORTS-INSTALLATION-002: the installation address names nothing the operator chose — not the app, a table, a field or an automation',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: an admin of an app whose every name is distinctive
      await startServerWithSchema(installationApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads the installation report
      const decoded = decodeURIComponent((await readInstallationAddress(request)).toString())

      // THEN: none of those names reaches the address, which opens a PUBLIC issue
      for (const name of [
        'harbourline',
        'consignment_manifests',
        'container_ref',
        'berth_slot',
        'tidal-window-sync',
        'stampBerth',
      ]) {
        expect(decoded, name).not.toContain(name)
      }
    }
  )

  test(
    'ADMIN-REPORTS-INSTALLATION-003: once the server has answered internal errors, an admin reads the latest one’s report — its request id, and exactly the address the request report read answers for it; a later failure the operator can fix is skipped',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request, executeQuery }) => {
      // GIVEN: an admin, and two internal errors the server answered in turn
      await startServerWithSchema(installationApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const earlier = await recordInternalError(request)
      const latest = await recordInternalError(request)
      expect(latest).not.toBe(earlier)

      // AND: after them, a failure the operator can fix — the app's table
      // dropped under the running app, then read — which the server keeps too,
      // answering its fix rather than a report
      await executeQuery('DROP TABLE consignment_manifests')
      const drift = await request.get('/api/tables/consignment_manifests/records')
      expect(drift.status()).toBe(500)
      const driftId = drift.headers()['x-request-id'] ?? ''
      expect(driftId).not.toBe('')
      const driftReport = await request.get(`/api/admin/reports/requests/${driftId}`)
      expect(driftReport.status()).toBe(200)
      expect(((await driftReport.json()) as { readonly fix?: string }).fix).toBe(
        'database-schema-drift'
      )

      // WHEN: the admin asks for the latest report
      const response = await request.get('/api/admin/reports/latest')

      // THEN: it names the more recent engine defect, not the later setup fault
      expect(response.status()).toBe(200)
      const body = (await response.json()) as { readonly url: string; readonly requestId: string }
      expect(body.requestId).toBe(latest)
      expect(body.requestId).not.toBe(driftId)

      // AND: its address is the one the request read answers for that id — the
      // same failure is reported the same way whichever road reached it
      const byId = await request.get(`/api/admin/reports/requests/${latest}`)
      expect(byId.status()).toBe(200)
      expect(body.url).toBe(((await byId.json()) as { readonly url: string }).url)
    }
  )

  test(
    'ADMIN-REPORTS-INSTALLATION-004: before the server has kept any internal error the latest report read answers 404, while the installation read answers its address',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: an admin on a fresh server that has failed at nothing
      await startServerWithSchema(installationApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin reads both reports
      const installation = await request.get('/api/admin/reports/installation')
      const latest = await request.get('/api/admin/reports/latest')

      // THEN: the installation report exists — the reads are mounted …
      expect(installation.status()).toBe(200)

      // … and there is no latest error to report
      expect(latest.status()).toBe(404)
    }
  )

  test(
    'ADMIN-REPORTS-INSTALLATION-005: a member and an anonymous caller get 404 for both reads an admin can read — never 401 or 403',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, createAuthenticatedUser, request }) => {
      // GIVEN: a server with a kept internal error, both reads answering the admin
      await startServerWithSchema(installationApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await recordInternalError(request)
      expect((await request.get('/api/admin/reports/installation')).status()).toBe(200)
      expect((await request.get('/api/admin/reports/latest')).status()).toBe(200)

      // WHEN: a member asks for both
      await createAuthenticatedUser(MEMBER)

      // THEN: 404, as if neither existed
      expect((await request.get('/api/admin/reports/installation')).status()).toBe(404)
      expect((await request.get('/api/admin/reports/latest')).status()).toBe(404)

      // WHEN: nobody is signed in
      await request.post('/api/auth/sign-out')

      // THEN: 404 again
      expect((await request.get('/api/admin/reports/installation')).status()).toBe(404)
      expect((await request.get('/api/admin/reports/latest')).status()).toBe(404)
    }
  )

  // ── @regression ──────────────────────────────────────────────────────────
  //
  // ONE boot. The latest read's 404 is read before any error is kept, then the
  // admin reads, then the refusals last, so no step has to sign back in.

  test(
    'ADMIN-REPORTS-INSTALLATION-REGRESSION: an operator reports a problem with nothing on screen — the installation form, then the last internal error — and nobody else can',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, createAuthenticatedUser, request }) => {
      await startServerWithSchema(installationApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      await test.step('ADMIN-REPORTS-INSTALLATION-004: with nothing kept, latest answers 404 and installation its address', async () => {
        expect((await request.get('/api/admin/reports/installation')).status()).toBe(200)
        expect((await request.get('/api/admin/reports/latest')).status()).toBe(404)
      })

      await test.step('ADMIN-REPORTS-INSTALLATION-001: the installation report is the blank bug form with the installation facts', async () => {
        const address = await readInstallationAddress(request)
        expect(`${address.origin}${address.pathname}`).toBe(NEW_ISSUE)
        expect(address.searchParams.get('template')).toBe('bug.yml')
        expect(address.searchParams.get('version') ?? '').toMatch(/^\d+\.\d+\.\d+/)
        expect(address.searchParams.get('steps') ?? '').toMatch(/^Environment:\n/)
        expect(address.searchParams.get('title') ?? '').toBe('')
        expect(address.searchParams.get('logs') ?? '').toBe('')
      })

      await test.step('ADMIN-REPORTS-INSTALLATION-002: it names nothing the operator chose', async () => {
        const decoded = decodeURIComponent((await readInstallationAddress(request)).toString())
        expect(decoded).not.toContain('harbourline')
        expect(decoded).not.toContain('tidal-window-sync')
      })

      await test.step('ADMIN-REPORTS-INSTALLATION-003: latest names the most recent kept error and its address', async () => {
        await recordInternalError(request)
        const latest = await recordInternalError(request)
        const response = await request.get('/api/admin/reports/latest')
        expect(response.status()).toBe(200)
        const body = (await response.json()) as { readonly url: string; readonly requestId: string }
        expect(body.requestId).toBe(latest)
        const byId = await request.get(`/api/admin/reports/requests/${latest}`)
        expect(body.url).toBe(((await byId.json()) as { readonly url: string }).url)
      })

      await test.step('ADMIN-REPORTS-INSTALLATION-005: a member and an anonymous caller get 404 for both', async () => {
        await createAuthenticatedUser(MEMBER)
        expect((await request.get('/api/admin/reports/installation')).status()).toBe(404)
        expect((await request.get('/api/admin/reports/latest')).status()).toBe(404)
        await request.post('/api/auth/sign-out')
        expect((await request.get('/api/admin/reports/installation')).status()).toBe(404)
        expect((await request.get('/api/admin/reports/latest')).status()).toBe(404)
      })
    }
  )
})
