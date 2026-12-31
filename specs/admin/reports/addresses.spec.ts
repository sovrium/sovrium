/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the two report reads of the operator console:
 *
 *   GET /api/admin/reports/requests/:requestId — the prefilled bug report for
 *       an internal error this server answered under that request id
 *   GET /api/admin/reports/runs/:runId         — the prefilled bug report for a
 *       run the engine closed because it stopped with an internal error
 *
 * Source story: docs/user-stories/as-business-admin/admin/reports/addresses.md
 * Validates: US-ADMIN-REPORTS-ADDRESSES
 * Wire contract: `src/domain/models/api/admin/reports/report-address.ts`
 *
 * A refusal and a route that does not exist are the same three digits, so each 404
 * criterion reads a 200 on the same boot before it reads the refusal it is named for.
 *
 * The failures are REAL ones, never a hand-written row:
 *
 *   requests  the non-production `GET /test/error` page route throws, and the
 *             server keeps that internal error under the id its `X-Request-Id`
 *             header names (the store `sovrium report --request-id` reads).
 *   runs      the non-production `SOVRIUM_FAULT_INJECTION=action:<automation>`
 *             seam makes the first action of `stock-sync` die, so its run is
 *             closed by the defect guard exactly as a bug in a handler closes
 *             it. `SOVRIUM_FAULT_INJECTION_DETAIL` puts a secret-shaped value
 *             into that error's MESSAGE, which is how the no-message criterion
 *             can fail. The seam is read from the server's environment, so the
 *             run steps boot with `mode: 'spawn'`; the file stays in-process.
 */

import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Reports Admin' }
const MEMBER = { email: 'member@example.com', password: 'MemberPass123!', name: 'Member' }

/**
 * The value the injected run failure's message ends with — never in an address.
 * A fake, Stripe-shaped so the redactor sees a key; assembled at runtime so the
 * committed source holds no key-shaped literal for the secret scanner to flag.
 */
const MESSAGE_SECRET = ['sk', 'live', '51NzVxD9qRtW0mPa7'].join('_')

/** The new-issue address every report opens, before its query. */
const NEW_ISSUE = 'https://github.com/sovrium/sovrium/issues/new'

/** A webhook app whose `stock-sync` the fault seam kills and whose `price-check` code throws. */
const reportsApp = {
  name: 'admin-reports-addresses-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'stock_levels',
      fields: [
        { name: 'sku', type: 'single-line-text' },
        { name: 'units', type: 'integer' },
      ],
    },
  ],
  automations: [
    {
      name: 'stock-sync',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'recordLevel',
          type: 'record',
          operator: 'create',
          props: { table: 'stock_levels', data: { sku: 'SKU-PENDING', units: 3 } },
        },
      ],
    },
    {
      name: 'price-check',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'comparePrices',
          type: 'code',
          operator: 'runTypescript',
          props: {
            code: 'async function execute() { throw new Error("supplier price feed returned 0 rows") }',
          },
        },
      ],
    },
  ],
} as const

/** The env a run step boots with: the defect seam, and a message detail to hide. */
const DEFECT_ENV = {
  SOVRIUM_FAULT_INJECTION: 'action:stock-sync',
  SOVRIUM_FAULT_INJECTION_DETAIL: MESSAGE_SECRET,
} as const

/** Make the server answer one internal error, and return the request id it names. */
async function recordInternalError(request: APIRequestContext): Promise<string> {
  const thrown = await request.get('/test/error', { headers: { Accept: 'text/html' } })
  expect(thrown.status()).toBe(500)
  const requestId = thrown.headers()['x-request-id'] ?? ''
  expect(requestId).not.toBe('')
  return requestId
}

/** Fire one webhook of each automation and return both finished run ids. */
async function runBothAutomations(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn
): Promise<{ readonly defectRun: string; readonly stepRun: string }> {
  await request.post('/api/automations/stock-sync/webhook', { data: { sku: 'SKU-4471' } })
  await request.post('/api/automations/price-check/webhook', { data: { sku: 'SKU-4471' } })
  return {
    defectRun: await finishedRunOf(executeQuery, 'stock-sync'),
    stepRun: await finishedRunOf(executeQuery, 'price-check'),
  }
}

/** The id of the one finished run of `automation`, once it has finished. */
async function finishedRunOf(executeQuery: ExecuteQueryFn, automation: string): Promise<string> {
  const read = async (): Promise<string | undefined> => {
    const rows = await executeQuery(
      `SELECT r.id FROM system.automation_runs r
       JOIN system.automation_definitions d ON d.id = r.automation_id
       WHERE d.name = $1 AND r.status NOT IN ('queued', 'running', 'pending')`,
      [automation]
    )
    return (rows.rows[0] as { id?: string } | undefined)?.id
  }
  await expect.poll(read, { timeout: 15_000 }).toBeDefined()
  return (await read())!
}

/** Read one report address, asserting the 200 and the flat `{ url }` body. */
async function readAddress(request: APIRequestContext, path: string): Promise<URL> {
  const response = await request.get(path)
  expect(response.status()).toBe(200)
  expect(response.headers()['content-type'] ?? '').toContain('application/json')
  const body = (await response.json()) as { readonly url?: unknown }
  expect(Object.keys(body)).toEqual(['url'])
  expect(typeof body.url).toBe('string')
  return new URL(body.url as string)
}

/** The lines of a prefilled text field, trimmed. */
const linesOf = (value: string | null): readonly string[] =>
  (value ?? '').split('\n').map((line) => line.trim())

/** The prefilled bug form, with the installation facts and no triage field set. */
function expectPrefilledBugForm(address: URL, titlePattern: RegExp): void {
  expect(`${address.origin}${address.pathname}`).toBe(NEW_ISSUE)
  expect(address.searchParams.get('template')).toBe('bug.yml')
  expect(address.searchParams.get('title') ?? '').toMatch(titlePattern)
  expect(address.searchParams.get('version') ?? '').toMatch(/^\d+\.\d+\.\d+/)
  expect(address.searchParams.get('database')).toMatch(/^(SQLite|PostgreSQL)$/)
  expect(address.searchParams.get('steps') ?? '').toMatch(/^Environment:\n/)
  for (const key of ['labels', 'assignees', 'milestone', 'projects']) {
    expect(address.searchParams.has(key)).toBe(false)
  }
}

test.describe('US-ADMIN-REPORTS-ADDRESSES: a prefilled bug report for a failure that is the engine’s fault', () => {
  // ── Requests ────────────────────────────────────────────────────────────

  test(
    'ADMIN-REPORTS-ADDRESSES-001: an admin reads the prefilled bug report address for an internal error the server answered, titled with its error class and signature and naming the request id',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: an admin, and an internal error the server answered
      await startServerWithSchema(reportsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const requestId = await recordInternalError(request)

      // WHEN: the admin asks for that request's report
      const address = await readAddress(request, `/api/admin/reports/requests/${requestId}`)

      // THEN: the bug form, titled as `sovrium report --request-id` titles it
      expectPrefilledBugForm(address, /^[a-z]+: Error \[sig:[0-9a-f]{8}\]$/)

      // AND: its logs name the request the operator is reporting
      expect(address.searchParams.get('logs') ?? '').toContain(`Request id: ${requestId}`)
    }
  )

  test(
    'ADMIN-REPORTS-ADDRESSES-002: the request report address carries neither the error message nor a driver text',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: an internal error whose message is "Test error"
      await startServerWithSchema(reportsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const requestId = await recordInternalError(request)

      // WHEN: the admin reads its report address
      const address = await readAddress(request, `/api/admin/reports/requests/${requestId}`)

      // THEN: the address names the class, never the message — the address
      // leaves the machine the moment it is opened
      const decoded = decodeURIComponent(address.toString())
      expect(decoded).toContain(requestId)
      expect(decoded).not.toContain('Test error')
      expect(decoded).not.toMatch(/SQLSTATE|relation .* does not exist/i)
    }
  )

  test(
    'ADMIN-REPORTS-ADDRESSES-003: a request id the server kept no internal error under, or one no request could carry, answers 404',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: an admin and one kept internal error — the POSITIVE CONTROL that
      // the route exists, read before any refusal
      await startServerWithSchema(reportsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const requestId = await recordInternalError(request)
      await readAddress(request, `/api/admin/reports/requests/${requestId}`)

      // WHEN: the admin asks for an id the server never answered an error under
      // (a request that succeeded, here — it has an id, and no failure)
      const healthy = await request.get('/api/health')
      const healthyId = healthy.headers()['x-request-id'] ?? ''
      expect(healthyId).not.toBe('')
      const unknown = await request.get(`/api/admin/reports/requests/${healthyId}`)

      // THEN: 404, the same answer as a route that does not exist
      expect(unknown.status()).toBe(404)

      // WHEN: the id is one `X-Request-Id` would never have admitted
      const malformed = await request.get('/api/admin/reports/requests/not%20a%20request')

      // THEN: 404 too — never a 400 that would describe the id's shape
      expect(malformed.status()).toBe(404)
    }
  )

  test(
    'ADMIN-REPORTS-ADDRESSES-004: a member and an anonymous caller both get 404 for a request report the admin can read — never 401 or 403',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, createAuthenticatedUser, request }) => {
      // GIVEN: a kept internal error the admin reads (the positive control)
      await startServerWithSchema(reportsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const requestId = await recordInternalError(request)
      await readAddress(request, `/api/admin/reports/requests/${requestId}`)

      // WHEN: a member asks for the same report
      await createAuthenticatedUser(MEMBER)
      const asMember = await request.get(`/api/admin/reports/requests/${requestId}`)

      // THEN: 404 — a 403 would tell a member which request failed (S1)
      expect(asMember.status()).toBe(404)

      // WHEN: nobody is signed in
      await request.post('/api/auth/sign-out')
      const anonymous = await request.get(`/api/admin/reports/requests/${requestId}`)

      // THEN: 404 again
      expect(anonymous.status()).toBe(404)
    }
  )

  // ── Runs ────────────────────────────────────────────────────────────────

  test(
    'ADMIN-REPORTS-ADDRESSES-005: an admin reads the prefilled bug report address for a run the engine closed because it stopped with an internal error, naming the run',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request, executeQuery }) => {
      // GIVEN: an admin, and a run whose action handler died
      await startServerWithSchema(reportsApp, {
        mode: 'spawn',
        adminBootstrap: ADMIN,
        env: DEFECT_ENV,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const { defectRun } = await runBothAutomations(request, executeQuery)

      // WHEN: the admin asks for that run's report
      const address = await readAddress(request, `/api/admin/reports/runs/${defectRun}`)

      // THEN: the bug form, titled with the defect's class and signature
      expectPrefilledBugForm(address, /^[a-z]+: InjectedFaultError \[sig:[0-9a-f]{8}\]$/)

      // AND: its logs name the run the operator is reporting
      expect(address.searchParams.get('logs') ?? '').toContain(defectRun)
    }
  )

  test(
    'ADMIN-REPORTS-ADDRESSES-006: the run report address carries neither the error message nor anything the trigger sent',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request, executeQuery }) => {
      // GIVEN: a defect whose MESSAGE ends with a secret-shaped value, on a run
      // whose trigger sent a SKU
      await startServerWithSchema(reportsApp, {
        mode: 'spawn',
        adminBootstrap: ADMIN,
        env: DEFECT_ENV,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const { defectRun } = await runBothAutomations(request, executeQuery)

      // WHEN: the admin reads its report address
      const address = await readAddress(request, `/api/admin/reports/runs/${defectRun}`)

      // THEN: the run is named, and neither the message nor the payload is
      const decoded = decodeURIComponent(address.toString())
      expect(decoded).toContain(defectRun)
      expect(decoded).not.toContain(MESSAGE_SECRET)
      expect(decoded).not.toContain('SKU-4471')
    }
  )

  test(
    'ADMIN-REPORTS-ADDRESSES-007: a run that failed on its own step, and a run id no run carries, answer 404',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request, executeQuery }) => {
      // GIVEN: one defect run (the positive control) and one step failure
      await startServerWithSchema(reportsApp, {
        mode: 'spawn',
        adminBootstrap: ADMIN,
        env: DEFECT_ENV,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const { defectRun, stepRun } = await runBothAutomations(request, executeQuery)
      await readAddress(request, `/api/admin/reports/runs/${defectRun}`)

      // WHEN: the admin asks for the run whose own code threw
      const ownStep = await request.get(`/api/admin/reports/runs/${stepRun}`)

      // THEN: 404 — a step failure is the author's, not the engine's
      expect(ownStep.status()).toBe(404)

      // WHEN: the admin asks for a run id no run carries, and one that is no UUID
      const unknown = await request.get(
        '/api/admin/reports/runs/00000000-0000-4000-8000-000000000000'
      )
      const malformed = await request.get('/api/admin/reports/runs/run-42')

      // THEN: both 404
      expect(unknown.status()).toBe(404)
      expect(malformed.status()).toBe(404)
    }
  )

  test(
    'ADMIN-REPORTS-ADDRESSES-008: a member and an anonymous caller both get 404 for a run report the admin can read — never 401 or 403',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, createAuthenticatedUser, request, executeQuery }) => {
      // GIVEN: a defect run the admin reads (the positive control)
      await startServerWithSchema(reportsApp, {
        mode: 'spawn',
        adminBootstrap: ADMIN,
        env: DEFECT_ENV,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const { defectRun } = await runBothAutomations(request, executeQuery)
      await readAddress(request, `/api/admin/reports/runs/${defectRun}`)

      // WHEN: a member asks for the same report
      await createAuthenticatedUser(MEMBER)
      const asMember = await request.get(`/api/admin/reports/runs/${defectRun}`)

      // THEN: 404
      expect(asMember.status()).toBe(404)

      // WHEN: nobody is signed in
      await request.post('/api/auth/sign-out')
      const anonymous = await request.get(`/api/admin/reports/runs/${defectRun}`)

      // THEN: 404 again
      expect(anonymous.status()).toBe(404)
    }
  )

  // ── Which failures offer a report, and what it says (DEC-787) ──────────────

  test(
    'ADMIN-REPORTS-ADDRESSES-009: the request report is titled request: <error class> [sig:…], naming where it failed rather than a start',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: an admin, and an internal error the server answered to a request
      await startServerWithSchema(reportsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const requestId = await recordInternalError(request)

      // WHEN: the admin reads that request's report
      const address = await readAddress(request, `/api/admin/reports/requests/${requestId}`)

      // THEN: the title names a request, not a start — a maintainer reading
      // `start:` looks for a boot failure that never happened
      expectPrefilledBugForm(address, /^request: Error \[sig:[0-9a-f]{8}\]$/)
    }
  )

  test(
    'ADMIN-REPORTS-ADDRESSES-010: the run report is titled automation: <error class> [sig:…] and its logs carry the in-repository frames the defect was kept with',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request, executeQuery }) => {
      // GIVEN: a run whose first action the fault seam killed
      await startServerWithSchema(reportsApp, {
        mode: 'spawn',
        adminBootstrap: ADMIN,
        env: DEFECT_ENV,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const { defectRun } = await runBothAutomations(request, executeQuery)

      // WHEN: the admin reads that run's report
      const address = await readAddress(request, `/api/admin/reports/runs/${defectRun}`)

      // THEN: the title names an automation run
      expectPrefilledBugForm(address, /^automation: InjectedFaultError \[sig:[0-9a-f]{8}\]$/)

      // AND: logs name the run, the class, then at least one frame of
      // Sovrium's own code, repository-relative — as the request report does
      const logs = linesOf(address.searchParams.get('logs'))
      expect(logs[0]).toBe(`Run id: ${defectRun}`)
      expect(logs).toContain('InjectedFaultError')
      expect(logs.some((line) => /\(?src\/[\w/.-]+\.tsx?:\d+:\d+\)?$/.test(line))).toBe(true)

      // AND: no frame names the directory Sovrium was installed into
      expect(logs.some((line) => /\/(Users|home|private|var)\//.test(line))).toBe(false)
    }
  )

  test(
    'ADMIN-REPORTS-ADDRESSES-011: the run report names no automation, action, table or app — no identifier the operator chose reaches the public issue',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request, executeQuery }) => {
      // GIVEN: a defect run of `stock-sync`, whose action `recordLevel` writes
      // to `stock_levels` in the app `admin-reports-addresses-app`
      await startServerWithSchema(reportsApp, {
        mode: 'spawn',
        adminBootstrap: ADMIN,
        env: DEFECT_ENV,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const { defectRun } = await runBothAutomations(request, executeQuery)

      // WHEN: the admin reads its report address
      const decoded = decodeURIComponent(
        (await readAddress(request, `/api/admin/reports/runs/${defectRun}`)).toString()
      )

      // THEN: the run is named by its id (the positive control: the address is
      // the run's, not an empty one)…
      expect(decoded).toContain(defectRun)

      // AND: none of the names the operator wrote in their configuration is
      for (const chosen of ['stock-sync', 'recordLevel', 'stock_levels', reportsApp.name]) {
        expect(decoded, `the public report must not carry "${chosen}"`).not.toContain(chosen)
      }
    }
  )

  test(
    'ADMIN-REPORTS-ADDRESSES-012: a request that failed because a table the app declares is missing from its database answers { fix: database-schema-drift } and no address; an engine defect still answers its address',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request, executeQuery }) => {
      // GIVEN: an admin, and an engine defect the server answered (the control)
      await startServerWithSchema(reportsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const defectId = await recordInternalError(request)

      // AND: the table `stock_levels` dropped outside Sovrium, under the running app
      await executeQuery('DROP TABLE stock_levels')

      // WHEN: the admin reads the table's records
      const failed = await request.get('/api/tables/stock_levels/records')

      // THEN: the caller still gets the canonical 500, naming its request
      expect(failed.status()).toBe(500)
      const driftId = failed.headers()['x-request-id'] ?? ''
      expect(driftId).not.toBe('')
      expect(((await failed.json()) as { requestId?: unknown }).requestId).toBe(driftId)

      // WHEN: the admin asks for that request's report
      const drift = await request.get(`/api/admin/reports/requests/${driftId}`)

      // THEN: the server kept it, as a failure the operator can fix — the fix
      // and no bug report address
      expect(drift.status()).toBe(200)
      const body = (await drift.json()) as Record<string, unknown>
      expect(body).toEqual({ fix: 'database-schema-drift' })
      expect(JSON.stringify(body)).not.toContain('github.com')

      // AND: the engine defect on the same boot still answers its address
      const defect = await readAddress(request, `/api/admin/reports/requests/${defectId}`)
      expect(`${defect.origin}${defect.pathname}`).toBe(NEW_ISSUE)
    }
  )

  test(
    'ADMIN-REPORTS-ADDRESSES-013: on SQLite too, a request that failed because a table the app declares is missing answers { fix: database-schema-drift } and no address; an engine defect still answers its address',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request, executeQuery }) => {
      // SQLite has no SQLSTATE: the driver says `no such table: …` and nothing
      // else, so this is the half of the classification 012 cannot reach. A
      // second engine in an in-process worker is refused, hence the spawn.

      // GIVEN: an admin on the zero-config engine, and an engine defect the
      // server answered (the control)
      await startServerWithSchema(reportsApp, {
        mode: 'spawn',
        databaseEngine: 'sqlite',
        adminBootstrap: ADMIN,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const defectId = await recordInternalError(request)

      // AND: the table `stock_levels` dropped outside Sovrium, under the running app
      await executeQuery('DROP TABLE stock_levels')

      // WHEN: the admin reads the table's records
      const failed = await request.get('/api/tables/stock_levels/records')

      // THEN: the caller still gets the canonical 500, naming its request
      expect(failed.status()).toBe(500)
      const driftId = failed.headers()['x-request-id'] ?? ''
      expect(driftId).not.toBe('')
      expect(((await failed.json()) as { requestId?: unknown }).requestId).toBe(driftId)

      // WHEN: the admin asks for that request's report
      const drift = await request.get(`/api/admin/reports/requests/${driftId}`)

      // THEN: the fix, and no bug report address
      expect(drift.status()).toBe(200)
      expect(await drift.json()).toEqual({ fix: 'database-schema-drift' })

      // AND: the engine defect on the same boot still answers its address
      const defect = await readAddress(request, `/api/admin/reports/requests/${defectId}`)
      expect(`${defect.origin}${defect.pathname}`).toBe(NEW_ISSUE)
      expect(defect.searchParams.get('database')).toBe('SQLite')
    }
  )

  // ── @regression ──────────────────────────────────────────────────────────
  //
  // Three boots: the in-process one serves the six request steps, then one
  // spawned boot (the fault seam is read from the server's environment) serves
  // the six run steps, then a spawned SQLite boot serves 013. Within each, the admin reads come first and the
  // member / anonymous refusals last, so no step has to sign back in.

  test(
    'ADMIN-REPORTS-ADDRESSES-REGRESSION: an operator reads the prefilled bug report of a failed request and of a run that stopped on an internal error, and nobody else can',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, createAuthenticatedUser, request, executeQuery }) => {
      test.setTimeout(120_000)

      await startServerWithSchema(reportsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const requestId = await recordInternalError(request)
      const requestPath = `/api/admin/reports/requests/${requestId}`

      await test.step('ADMIN-REPORTS-ADDRESSES-001: the request report is the prefilled bug form naming the request', async () => {
        const address = await readAddress(request, requestPath)
        expectPrefilledBugForm(address, /^[a-z]+: Error \[sig:[0-9a-f]{8}\]$/)
        expect(address.searchParams.get('logs') ?? '').toContain(`Request id: ${requestId}`)
      })

      await test.step('ADMIN-REPORTS-ADDRESSES-002: the request report carries no error message', async () => {
        const decoded = decodeURIComponent((await readAddress(request, requestPath)).toString())
        expect(decoded).not.toContain('Test error')
        expect(decoded).not.toMatch(/SQLSTATE|relation .* does not exist/i)
      })

      await test.step('ADMIN-REPORTS-ADDRESSES-009: the request report is titled request: <error class> [sig:…]', async () => {
        expectPrefilledBugForm(
          await readAddress(request, requestPath),
          /^request: Error \[sig:[0-9a-f]{8}\]$/
        )
      })

      await test.step('ADMIN-REPORTS-ADDRESSES-012: a request that failed on a table missing from the database answers its fix, and the defect still its address', async () => {
        await executeQuery('DROP TABLE stock_levels')
        const failed = await request.get('/api/tables/stock_levels/records')
        expect(failed.status()).toBe(500)
        const driftId = failed.headers()['x-request-id'] ?? ''
        expect(((await failed.json()) as { requestId?: unknown }).requestId).toBe(driftId)
        const drift = await request.get(`/api/admin/reports/requests/${driftId}`)
        expect(drift.status()).toBe(200)
        expect(await drift.json()).toEqual({ fix: 'database-schema-drift' })
        const defect = await readAddress(request, requestPath)
        expect(`${defect.origin}${defect.pathname}`).toBe(NEW_ISSUE)
      })

      await test.step('ADMIN-REPORTS-ADDRESSES-003: an unkept or malformed request id answers 404', async () => {
        const healthyId = (await request.get('/api/health')).headers()['x-request-id'] ?? ''
        expect(healthyId).not.toBe('')
        expect((await request.get(`/api/admin/reports/requests/${healthyId}`)).status()).toBe(404)
        expect((await request.get('/api/admin/reports/requests/not%20a%20request')).status()).toBe(
          404
        )
      })

      await test.step('ADMIN-REPORTS-ADDRESSES-004: a member and an anonymous caller get 404 for a request report', async () => {
        await createAuthenticatedUser(MEMBER)
        expect((await request.get(requestPath)).status()).toBe(404)
        await request.post('/api/auth/sign-out')
        expect((await request.get(requestPath)).status()).toBe(404)
      })

      // A different boot, not a restart: the run steps need the fault seam,
      // which only a spawned server reads from its environment.
      await startServerWithSchema(reportsApp, {
        mode: 'spawn',
        freshDatabase: true,
        adminBootstrap: ADMIN,
        env: DEFECT_ENV,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const { defectRun, stepRun } = await runBothAutomations(request, executeQuery)
      const runPath = `/api/admin/reports/runs/${defectRun}`

      await test.step('ADMIN-REPORTS-ADDRESSES-005: the run report is the prefilled bug form naming the run', async () => {
        const address = await readAddress(request, runPath)
        expectPrefilledBugForm(address, /^[a-z]+: InjectedFaultError \[sig:[0-9a-f]{8}\]$/)
        expect(address.searchParams.get('logs') ?? '').toContain(defectRun)
      })

      await test.step('ADMIN-REPORTS-ADDRESSES-006: the run report carries no message and no trigger payload', async () => {
        const decoded = decodeURIComponent((await readAddress(request, runPath)).toString())
        expect(decoded).not.toContain(MESSAGE_SECRET)
        expect(decoded).not.toContain('SKU-4471')
      })

      await test.step('ADMIN-REPORTS-ADDRESSES-010: the run report is titled automation: <error class> [sig:…] and carries the kept frames', async () => {
        const address = await readAddress(request, runPath)
        expectPrefilledBugForm(address, /^automation: InjectedFaultError \[sig:[0-9a-f]{8}\]$/)
        const logs = linesOf(address.searchParams.get('logs'))
        expect(logs[0]).toBe(`Run id: ${defectRun}`)
        expect(logs).toContain('InjectedFaultError')
        expect(logs.some((line) => /\(?src\/[\w/.-]+\.tsx?:\d+:\d+\)?$/.test(line))).toBe(true)
        expect(logs.some((line) => /\/(Users|home|private|var)\//.test(line))).toBe(false)
      })

      await test.step('ADMIN-REPORTS-ADDRESSES-011: the run report names no automation, action, table or app', async () => {
        const decoded = decodeURIComponent((await readAddress(request, runPath)).toString())
        expect(decoded).toContain(defectRun)
        for (const chosen of ['stock-sync', 'recordLevel', 'stock_levels', reportsApp.name]) {
          expect(decoded, `the public report must not carry "${chosen}"`).not.toContain(chosen)
        }
      })

      await test.step('ADMIN-REPORTS-ADDRESSES-007: a step failure and an unknown run id answer 404', async () => {
        expect((await request.get(`/api/admin/reports/runs/${stepRun}`)).status()).toBe(404)
        expect(
          (
            await request.get('/api/admin/reports/runs/00000000-0000-4000-8000-000000000000')
          ).status()
        ).toBe(404)
        expect((await request.get('/api/admin/reports/runs/run-42')).status()).toBe(404)
      })

      await test.step('ADMIN-REPORTS-ADDRESSES-008: a member and an anonymous caller get 404 for a run report', async () => {
        await createAuthenticatedUser(MEMBER)
        expect((await request.get(runPath)).status()).toBe(404)
        await request.post('/api/auth/sign-out')
        expect((await request.get(runPath)).status()).toBe(404)
      })

      // A third boot: the zero-config engine, whose driver names a missing
      // table only in its message. Spawned, since an in-process worker binds
      // one engine for its life.
      await startServerWithSchema(reportsApp, {
        mode: 'spawn',
        databaseEngine: 'sqlite',
        adminBootstrap: ADMIN,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      await test.step('ADMIN-REPORTS-ADDRESSES-013: on SQLite too, a missing table answers its fix and the defect still its address', async () => {
        const sqliteDefectId = await recordInternalError(request)
        await executeQuery('DROP TABLE stock_levels')
        const failed = await request.get('/api/tables/stock_levels/records')
        expect(failed.status()).toBe(500)
        const driftId = failed.headers()['x-request-id'] ?? ''
        expect(((await failed.json()) as { requestId?: unknown }).requestId).toBe(driftId)
        const drift = await request.get(`/api/admin/reports/requests/${driftId}`)
        expect(drift.status()).toBe(200)
        expect(await drift.json()).toEqual({ fix: 'database-schema-drift' })
        const defect = await readAddress(request, `/api/admin/reports/requests/${sqliteDefectId}`)
        expect(defect.searchParams.get('database')).toBe('SQLite')
      })
    }
  )
})
