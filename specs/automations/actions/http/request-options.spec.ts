/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { generateKeyPairSync } from 'node:crypto'
import { createServer as createHttpsServer, type Server as HttpsServer } from 'node:https'
import { createServer as createNetServer } from 'node:net'
import { test, expect } from '@/specs/fixtures'
import { findRunSteps, getLatestRunByName } from '@/specs/fixtures/automations'
import { selfSignedCertificatePem } from '@/specs/fixtures/sso-saml-idp'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'

/**
 * E2E Tests for HTTP Action — declared request options
 *
 * User Story: US-AUTOMATIONS-ACTIONS-HTTP-REQUEST-OPTIONS
 * Source: docs/user-stories/as-developer/automations/actions/http/request-options.md
 *
 * ── What this file covers ───────────────────────────────────────────────────
 *
 * All six `http/*` operators declare `props.timeout`, and four declare `props.contentType`. A
 * declared `timeout` bounds the request in place of the default (15s), and a declared
 * `contentType` decides both the header and the encoding of the body.
 *
 * The response body is capped at 64 KiB (`readResponseBodySafe`). When a response exceeds the
 * cap, the JSON parse of the truncated text fails and no parsed `body` is exposed, so the step
 * says the body was truncated: without that flag a wide Google Sheets `values.get` would read as
 * an empty success.
 *
 * ── Why each test carries a control ──────────────────────────────────────────
 *
 * A timeout test that only asserts "the step failed" would also pass if the
 * endpoint were simply unreachable, and a truncation test that only asserts a
 * missing parsed body would pass against any non-JSON response. Each test below
 * therefore exercises the SAME endpoint twice — once in the configuration under
 * test and once in a configuration that must keep working — so a failure
 * isolates the declared option rather than the fixture.
 */

/** How long the slow endpoint holds a response open. */
const SLOW_ENDPOINT_DELAY_MS = 3000

/** The per-action timeout under test — the schema's minimum (1000ms). */
const DECLARED_TIMEOUT_MS = 1000

/** The handler's hard cap on a captured response body (`readResponseBodySafe`). */
const RESPONSE_BODY_CAP_BYTES = 65_536

/**
 * The persisted output of a step, normalised.
 *
 * `system.automation_run_steps.output` arrives as a JSON STRING on both engines
 * (Postgres double-encodes params bound to a jsonb placeholder; SQLite stores
 * `text(mode:'json')`), so the parse is load-bearing, not defensive.
 */
const stepOutput = async (
  executeQuery: ExecuteQueryFn,
  automationName: string,
  stepName: string
): Promise<Record<string, unknown>> => {
  const run = await getLatestRunByName(executeQuery, automationName)
  const steps = await findRunSteps(executeQuery, run.id)
  const raw: unknown = steps.find((s) => s.actionName === stepName)?.output
  return (typeof raw === 'string' ? JSON.parse(raw) : (raw ?? {})) as Record<string, unknown>
}

/**
 * What a step after a failed `http/get` read about it, as the probe automation answers it. Every
 * value is exactly one template, so a template naming nothing LEAVES ITS KEY OUT — an absent
 * `code` means the failure produced no output.
 */
interface FailureProbe {
  readonly code?: unknown
  readonly message?: unknown
  readonly status?: unknown
}

/**
 * An automation that calls `url` with `http/get` and answers with what the next step reads about
 * the call. `tolerant` sets `continueOnError` on the call: without it the run stops at the
 * failure, which is the control that the step still fails.
 */
const failureProbe = (input: {
  readonly name: string
  readonly url: string
  readonly tolerant: boolean
  readonly timeout?: number
}) => ({
  name: input.name,
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'check',
      type: 'http' as const,
      operator: 'get' as const,
      ...(input.tolerant ? { continueOnError: true } : {}),
      props: {
        url: input.url,
        ...(input.timeout === undefined ? {} : { timeout: input.timeout }),
      },
    },
    {
      name: 'answer',
      type: 'webhook' as const,
      operator: 'response' as const,
      props: {
        status: 200,
        body: {
          code: '{{steps.check.error.code}}',
          message: '{{steps.check.error.message}}',
          status: '{{steps.check.response.status}}',
        },
      },
    },
  ],
})

/** A TCP port on 127.0.0.1 that nothing listens on: bound, read, then released. */
const closedLocalPort = async (): Promise<number> => {
  const server = createNetServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return port
}

/**
 * An `https` endpoint on 127.0.0.1 whose certificate is self-signed, so no
 * client that verifies certificates trusts it. It would answer 200 to a
 * client that skipped the check — the failure is the certificate, not the
 * endpoint.
 */
const untrustedHttpsEndpoint = async (): Promise<{
  readonly url: string
  readonly server: HttpsServer
}> => {
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const cert = selfSignedCertificatePem(keys.privateKey, keys.publicKey, 'status.partner.test')
  const key = keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  const server = createHttpsServer({ key, cert }, (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end('{"ok":true}')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  return { url: `https://127.0.0.1:${port}/status`, server }
}

/** A url the outbound guard refuses whatever the private-address opt-out says. */
const UNSUPPORTED_SCHEME_URL = 'ftp://files.partner.example/exports/report.csv'

/** A host name that can never resolve: `.invalid` is reserved for exactly that (RFC 6761). */
const UNRESOLVABLE_URL = 'http://status.sovrium-monitor-probe.invalid/health'

test.describe('US-AUTOMATIONS-ACTIONS-HTTP-REQUEST-OPTIONS: HTTP declared request options', () => {
  test(
    'APP-AUTOMATION-ACTION-HTTP-OPTIONS-001: props.timeout bounds the request instead of the fixed 15s default',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: An endpoint that takes 3s to answer, and two automations hitting
      // it — one declaring a 1s timeout, one declaring none.
      await mockServer.seedResponse('slow', { ok: true }, 200, {
        delayMs: SLOW_ENDPOINT_DELAY_MS,
      })

      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'impatient',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'fetchSlow',
                type: 'http',
                operator: 'get',
                props: { url: mockServer.getApiUrl('slow'), timeout: DECLARED_TIMEOUT_MS },
              },
            ],
          },
          {
            name: 'patient',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'fetchSlow',
                type: 'http',
                operator: 'get',
                props: { url: mockServer.getApiUrl('slow') },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation that declared a 1s timeout runs
      const startedAt = Date.now()
      const impatient = await request.post('/api/automations/impatient/webhook', { data: {} })
      const elapsedMs = Date.now() - startedAt

      // THEN: It gave up on its OWN budget, not the 15s default — so it both
      // failed and returned well before the endpoint would have answered.
      expect(impatient.status()).toBe(500)
      expect(elapsedMs).toBeLessThan(SLOW_ENDPOINT_DELAY_MS)
      const impatientRun = await getLatestRunByName(executeQuery, 'impatient')
      expect(impatientRun.status).toBe('failed')

      // AND (control): the identical request WITHOUT a declared timeout still
      // succeeds against the same endpoint. Without this, the assertions above
      // would pass just as well if the endpoint were unreachable.
      const patient = await request.post('/api/automations/patient/webhook', { data: {} })
      expect(patient.status()).toBe(200)
      const patientOutput = await stepOutput(executeQuery, 'patient', 'fetchSlow')
      expect((patientOutput['response'] as { status?: number } | undefined)?.status).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-OPTIONS-002: props.contentType selects how the body is sent',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: Two POSTs carrying the SAME object body to the same endpoint —
      // one declaring `contentType: form`, one declaring nothing.
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'send-form',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'postForm',
                type: 'http',
                operator: 'post',
                props: {
                  url: mockServer.getApiUrl('form-target'),
                  body: { name: 'Ada', role: 'engineer' },
                  contentType: 'form',
                },
              },
            ],
          },
          {
            name: 'send-default',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'postDefault',
                type: 'http',
                operator: 'post',
                props: {
                  url: mockServer.getApiUrl('json-target'),
                  body: { name: 'Ada', role: 'engineer' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Both automations run
      expect(
        (await request.post('/api/automations/send-form/webhook', { data: {} })).status()
      ).toBe(200)
      expect(
        (await request.post('/api/automations/send-default/webhook', { data: {} })).status()
      ).toBe(200)

      const requests = await mockServer.getApiRequests()
      const formRequest = requests.find((r) => r.path.endsWith('/form-target'))
      const jsonRequest = requests.find((r) => r.path.endsWith('/json-target'))
      expect(formRequest).toBeDefined()
      expect(jsonRequest).toBeDefined()

      // THEN: The declared `form` shorthand reached the wire — both in the
      // header and in the encoding. Asserting the header alone would let the
      // action announce a form payload while still sending JSON, which is a
      // worse lie than ignoring the field.
      expect(formRequest?.headers['content-type']).toContain('application/x-www-form-urlencoded')
      expect(formRequest?.rawBody).toBe('name=Ada&role=engineer')

      // AND (control): the request that declared NOTHING keeps the documented
      // JSON default, so the assertions above are about `contentType` and not
      // about POST bodies in general.
      expect(jsonRequest?.headers['content-type']).toContain('application/json')
      expect(jsonRequest?.body).toEqual({ name: 'Ada', role: 'engineer' })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-OPTIONS-003: a response body past the 64 KiB cap is reported as truncated',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: One endpoint returning a payload comfortably past the 64 KiB cap
      // and one returning a small payload, plus an automation reading each.
      await mockServer.seedResponse('huge', { blob: 'x'.repeat(80_000) })
      await mockServer.seedResponse('small', { blob: 'x'.repeat(16) })

      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          {
            name: 'read-sizes',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'fetchHuge',
                type: 'http',
                operator: 'get',
                props: { url: mockServer.getApiUrl('huge') },
              },
              {
                name: 'fetchSmall',
                type: 'http',
                operator: 'get',
                props: { url: mockServer.getApiUrl('small') },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const response = await request.post('/api/automations/read-sizes/webhook', { data: {} })
      expect(response.status()).toBe(200)

      // THEN: The oversized response is FLAGGED. Without the flag the step is a
      // 200 carrying a body cut mid-token and no parsed object — indistinguishable
      // from an endpoint that legitimately returned nothing useful.
      const huge = await stepOutput(executeQuery, 'read-sizes', 'fetchHuge')
      const hugeResponse = huge['response'] as
        { status?: number; body?: string; truncated?: boolean } | undefined
      expect(hugeResponse?.status).toBe(200)
      expect(hugeResponse?.truncated).toBe(true)
      expect(hugeResponse?.body?.length).toBe(RESPONSE_BODY_CAP_BYTES)

      // AND (control): a response UNDER the cap is not flagged, so the field
      // reports truncation rather than merely existing.
      const small = await stepOutput(executeQuery, 'read-sizes', 'fetchSmall')
      const smallResponse = small['response'] as { body?: string; truncated?: boolean } | undefined
      expect(smallResponse?.truncated).toBeFalsy()
      expect(smallResponse?.body?.length).toBeLessThan(RESPONSE_BODY_CAP_BYTES)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-OPTIONS-004: a request that times out reports error.code timeout, and with continueOnError the run goes on',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      // GIVEN: A partner endpoint that takes 3s to answer, checked with a 1s
      // budget by two automations — one that goes past a failed check, one that
      // does not.
      await mockServer.seedResponse('partner/availability', { slots: 4 }, 200, {
        delayMs: SLOW_ENDPOINT_DELAY_MS,
      })
      const url = mockServer.getApiUrl('partner/availability')

      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          failureProbe({
            name: 'probe-tolerant',
            url,
            tolerant: true,
            timeout: DECLARED_TIMEOUT_MS,
          }),
          failureProbe({
            name: 'probe-strict',
            url,
            tolerant: false,
            timeout: DECLARED_TIMEOUT_MS,
          }),
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The tolerant automation runs
      const tolerant = await request.post('/api/automations/probe-tolerant/webhook', { data: {} })

      // THEN: The run went on past the timeout, and the next step read why the
      // call failed — with no HTTP status, since no answer ever arrived.
      expect(tolerant.status()).toBe(200)
      const body = (await tolerant.json()) as FailureProbe
      expect(body.code).toBe('timeout')
      expect(typeof body.message).toBe('string')
      expect(body.message).not.toBe('')
      expect(body).not.toHaveProperty('status')

      // AND (control): without `continueOnError` the same timeout still stops the run.
      const strict = await request.post('/api/automations/probe-strict/webhook', { data: {} })
      expect(strict.status()).toBe(500)
      const strictRun = await getLatestRunByName(executeQuery, 'probe-strict')
      expect(strictRun.status).toBe('failed')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-OPTIONS-005: a host that does not resolve reports error.code dns',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A monitor pointed at a host name that cannot resolve — the shape
      // of a mistyped domain or one whose DNS record was removed.
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          failureProbe({ name: 'probe-unknown-host', url: UNRESOLVABLE_URL, tolerant: true }),
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const response = await request.post('/api/automations/probe-unknown-host/webhook', {
        data: {},
      })

      // THEN: The next step read a name-resolution failure, not a timeout or a
      // refused connection, and no HTTP status.
      expect(response.status()).toBe(200)
      const body = (await response.json()) as FailureProbe
      expect(body.code).toBe('dns')
      expect(typeof body.message).toBe('string')
      expect(body).not.toHaveProperty('status')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-OPTIONS-006: a refused connection reports error.code connection',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A monitor pointed at a port nothing listens on — the shape of a
      // stopped service on a host that is otherwise up.
      const port = await closedLocalPort()
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          failureProbe({
            name: 'probe-stopped-service',
            url: `http://127.0.0.1:${port}/health`,
            tolerant: true,
          }),
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const response = await request.post('/api/automations/probe-stopped-service/webhook', {
        data: {},
      })

      // THEN: The next step read a connection failure — the host answered, the
      // service did not — and no HTTP status.
      expect(response.status()).toBe(200)
      const body = (await response.json()) as FailureProbe
      expect(body.code).toBe('connection')
      expect(typeof body.message).toBe('string')
      expect(body).not.toHaveProperty('status')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-OPTIONS-007: a certificate the request does not trust reports error.code tls',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A partner status page served over https with a self-signed
      // certificate, and a monitor pointed at it.
      const endpoint = await untrustedHttpsEndpoint()
      try {
        await startAuthenticatedServerWithSchema({
          name: 'test-app',
          automations: [
            failureProbe({ name: 'probe-untrusted-cert', url: endpoint.url, tolerant: true }),
          ],
        })
        await createAuthenticatedAdmin()

        // WHEN: The automation runs
        const response = await request.post('/api/automations/probe-untrusted-cert/webhook', {
          data: {},
        })

        // THEN: The next step read a certificate failure: the connection was
        // made, it could not be secured, so nothing was asked and nothing answered.
        expect(response.status()).toBe(200)
        const body = (await response.json()) as FailureProbe
        expect(body.code).toBe('tls')
        expect(typeof body.message).toBe('string')
        expect(body).not.toHaveProperty('status')
      } finally {
        await new Promise<void>((resolve) => endpoint.server.close(() => resolve()))
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-OPTIONS-008: a non-2xx answer reports error.code http beside its response.status',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: A billing API in maintenance (503) and a healthy one (200), each
      // checked by the same kind of monitor.
      await mockServer.seedResponse('billing/health', { error: 'maintenance' }, 503)
      await mockServer.seedResponse('shop/health', { ok: true })

      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        automations: [
          failureProbe({
            name: 'probe-billing',
            url: mockServer.getApiUrl('billing/health'),
            tolerant: true,
          }),
          failureProbe({
            name: 'probe-shop',
            url: mockServer.getApiUrl('shop/health'),
            tolerant: true,
          }),
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The monitor of the failing API runs
      const billing = await request.post('/api/automations/probe-billing/webhook', { data: {} })

      // THEN: The next step read an HTTP failure AND the status that caused it.
      expect(billing.status()).toBe(200)
      const billingBody = (await billing.json()) as FailureProbe
      expect(billingBody.code).toBe('http')
      expect(billingBody.status).toBe(503)
      expect(billingBody.message).toContain('503')

      // AND (control): the healthy API reports its status and no error, so the
      // code is about the failure and not attached to every call.
      const shop = await request.post('/api/automations/probe-shop/webhook', { data: {} })
      expect(shop.status()).toBe(200)
      const shopBody = (await shop.json()) as FailureProbe
      expect(shopBody.status).toBe(200)
      expect(shopBody).not.toHaveProperty('code')
      expect(shopBody).not.toHaveProperty('message')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-HTTP-OPTIONS-009: an address the outbound guard refuses reports error.code blocked, and nothing is sent',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      // GIVEN: The outbound guard ON — the E2E harness relaxes it globally, so
      // this server blanks the opt-out — and a monitor pointed at a loopback
      // admin endpoint the guard must refuse.
      await mockServer.seedResponse('internal/admin', { secret: 'must not be read' })
      const url = mockServer.getApiUrl('internal/admin')

      await startAuthenticatedServerWithSchema(
        {
          name: 'test-app',
          automations: [failureProbe({ name: 'probe-loopback', url, tolerant: true })],
        },
        { env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '' } }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const response = await request.post('/api/automations/probe-loopback/webhook', {
        data: {},
      })

      // THEN: The next step read a refusal, with the guard's own reason, and
      // no HTTP status.
      expect(response.status()).toBe(200)
      const body = (await response.json()) as FailureProbe
      expect(body.code).toBe('blocked')
      expect(String(body.message)).toMatch(/^invalid_outbound_url_/)
      expect(body).not.toHaveProperty('status')

      // AND: The request never left the process — the endpoint saw nothing.
      const reached = (await mockServer.getApiRequests()).filter((r) =>
        r.path.endsWith('/internal/admin')
      )
      expect(reached).toHaveLength(0)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-HTTP-OPTIONS-REGRESSION: declared request options reach the wire and the response is reported honestly',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
    }) => {
      await mockServer.seedResponse('slow', { ok: true }, 200, {
        delayMs: SLOW_ENDPOINT_DELAY_MS,
      })
      await mockServer.seedResponse('huge', { blob: 'x'.repeat(80_000) })
      await mockServer.seedResponse('partner/availability', { slots: 4 }, 200, {
        delayMs: SLOW_ENDPOINT_DELAY_MS,
      })
      await mockServer.seedResponse('billing/health', { error: 'maintenance' }, 503)
      const port = await closedLocalPort()
      const endpoint = await untrustedHttpsEndpoint()

      try {
        await startAuthenticatedServerWithSchema({
          name: 'test-app',
          automations: [
            failureProbe({
              name: 'probe-timeout',
              url: mockServer.getApiUrl('partner/availability'),
              tolerant: true,
              timeout: DECLARED_TIMEOUT_MS,
            }),
            failureProbe({
              name: 'probe-strict',
              url: mockServer.getApiUrl('partner/availability'),
              tolerant: false,
              timeout: DECLARED_TIMEOUT_MS,
            }),
            failureProbe({ name: 'probe-dns', url: UNRESOLVABLE_URL, tolerant: true }),
            failureProbe({
              name: 'probe-connection',
              url: `http://127.0.0.1:${port}/health`,
              tolerant: true,
            }),
            failureProbe({ name: 'probe-tls', url: endpoint.url, tolerant: true }),
            failureProbe({
              name: 'probe-http',
              url: mockServer.getApiUrl('billing/health'),
              tolerant: true,
            }),
            // The guard refuses a scheme other than http(s) even with the
            // harness opt-out set, so the refusal is reachable on this server.
            failureProbe({ name: 'probe-blocked', url: UNSUPPORTED_SCHEME_URL, tolerant: true }),
            {
              name: 'impatient',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'fetchSlow',
                  type: 'http',
                  operator: 'get',
                  props: { url: mockServer.getApiUrl('slow'), timeout: DECLARED_TIMEOUT_MS },
                },
              ],
            },
            {
              name: 'send-form',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'postForm',
                  type: 'http',
                  operator: 'post',
                  props: {
                    url: mockServer.getApiUrl('form-target'),
                    body: { name: 'Ada', role: 'engineer' },
                    contentType: 'form',
                  },
                },
              ],
            },
            {
              name: 'read-huge',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'fetchHuge',
                  type: 'http',
                  operator: 'get',
                  props: { url: mockServer.getApiUrl('huge') },
                },
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()

        await test.step('APP-AUTOMATION-ACTION-HTTP-OPTIONS-001: props.timeout bounds the request', async () => {
          const startedAt = Date.now()
          const response = await request.post('/api/automations/impatient/webhook', { data: {} })
          expect(Date.now() - startedAt).toBeLessThan(SLOW_ENDPOINT_DELAY_MS)
          expect(response.status()).toBe(500)
          const run = await getLatestRunByName(executeQuery, 'impatient')
          expect(run.status).toBe('failed')
        })

        await test.step('APP-AUTOMATION-ACTION-HTTP-OPTIONS-002: props.contentType selects how the body is sent', async () => {
          const response = await request.post('/api/automations/send-form/webhook', { data: {} })
          expect(response.status()).toBe(200)

          const sent = (await mockServer.getApiRequests()).find((r) =>
            r.path.endsWith('/form-target')
          )
          expect(sent?.headers['content-type']).toContain('application/x-www-form-urlencoded')
          expect(sent?.rawBody).toBe('name=Ada&role=engineer')
        })

        await test.step('APP-AUTOMATION-ACTION-HTTP-OPTIONS-003: an oversized response body is reported as truncated', async () => {
          const response = await request.post('/api/automations/read-huge/webhook', { data: {} })
          expect(response.status()).toBe(200)

          const output = await stepOutput(executeQuery, 'read-huge', 'fetchHuge')
          const envelope = output['response'] as { body?: string; truncated?: boolean } | undefined
          expect(envelope?.truncated).toBe(true)
          expect(envelope?.body?.length).toBe(RESPONSE_BODY_CAP_BYTES)
        })

        const probe = async (name: string): Promise<FailureProbe> => {
          const response = await request.post(`/api/automations/${name}/webhook`, { data: {} })
          expect(response.status()).toBe(200)
          return (await response.json()) as FailureProbe
        }

        await test.step('APP-AUTOMATION-ACTION-HTTP-OPTIONS-004: a timeout reports timeout and the run goes on', async () => {
          const body = await probe('probe-timeout')
          expect(body.code).toBe('timeout')
          expect(body).not.toHaveProperty('status')
          const strict = await request.post('/api/automations/probe-strict/webhook', { data: {} })
          expect(strict.status()).toBe(500)
          expect((await getLatestRunByName(executeQuery, 'probe-strict')).status).toBe('failed')
        })

        await test.step('APP-AUTOMATION-ACTION-HTTP-OPTIONS-005: a host that does not resolve reports dns', async () => {
          expect((await probe('probe-dns')).code).toBe('dns')
        })

        await test.step('APP-AUTOMATION-ACTION-HTTP-OPTIONS-006: a refused connection reports connection', async () => {
          expect((await probe('probe-connection')).code).toBe('connection')
        })

        await test.step('APP-AUTOMATION-ACTION-HTTP-OPTIONS-007: an untrusted certificate reports tls', async () => {
          expect((await probe('probe-tls')).code).toBe('tls')
        })

        await test.step('APP-AUTOMATION-ACTION-HTTP-OPTIONS-008: a non-2xx answer reports http beside its status', async () => {
          const body = await probe('probe-http')
          expect(body.code).toBe('http')
          expect(body.status).toBe(503)
        })

        await test.step('APP-AUTOMATION-ACTION-HTTP-OPTIONS-009: a url the outbound guard refuses reports blocked', async () => {
          const body = await probe('probe-blocked')
          expect(body.code).toBe('blocked')
          expect(String(body.message)).toMatch(/^invalid_outbound_url_/)
          expect(body).not.toHaveProperty('status')
        })
      } finally {
        await new Promise<void>((resolve) => endpoint.server.close(() => resolve()))
      }
    }
  )
})
