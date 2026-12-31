/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import {
  cleanupTempConfigFile,
  createTempConfigFile,
  startCliWithConfigFile,
} from '@/specs/fixtures/cli'
import type { APIRequestContext, APIResponse } from '@playwright/test'

/**
 * E2E specs for the opt-in Prometheus scrape endpoint
 *
 * User Story: US-INFRASTRUCTURE-OBSERVABILITY-METRICS-SCRAPE
 * Source: docs/user-stories/as-developer/infrastructure/observability.md
 * Schema: src/domain/models/process-env/telemetry/metrics-endpoint.ts
 *
 * Without the variable there is no endpoint: 001 guards against a route that
 * serves while off.
 *
 * "The same answer as an unknown address" is compared on the status, the body,
 * the `Content-Type`, `Cache-Control` and `Vary` headers and the presence of a
 * `Retry-After`, each refusal against an unknown address asked by the same
 * caller.
 *
 * The token is read at start and the metric registry is process-wide, so
 * every boot is spawned: two in-process servers in one worker would share one
 * registry and read each other's counters. The file stays in the default spawn
 * mode for that reason. No OTLP variable is set anywhere in this file: every
 * counter these specs read was recorded with the OTLP push off.
 *
 * The runtime figures (009, 010; GitHub issue #1062): 010 needs the server's
 * pid, to hold its main thread still with SIGSTOP and SIGCONT (what a busy
 * loop does to the event loop, but exact and the same on macOS and Linux); the
 * schema fixture does not expose it, so 010 boots through the CLI fixture and
 * reads the pid from the server's own lock file.
 */

/** The operator's scrape token: 42 characters, no spaces. */
const SCRAPE_TOKEN = 'atelier-books-prometheus-scrape-token-2026'

const booksApp = {
  name: 'atelier-books',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'invoices',
      fields: [
        { name: 'client', type: 'single-line-text' },
        { name: 'amount', type: 'decimal' },
      ],
      permissions: { read: 'authenticated', create: 'authenticated' },
    },
  ],
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Atelier Books', description: 'The books of the atelier' },
      components: [{ type: 'text', element: 'h1', content: 'Atelier Books' }],
    },
  ],
} as const

const NADIA = {
  name: 'Nadia Benali',
  email: 'nadia.benali@atelier-books.example',
  password: 'Ledger-Mistral-58!',
} as const

/** One sample line of the text exposition. */
interface Sample {
  readonly name: string
  readonly labels: Readonly<Record<string, string>>
  readonly value: number
}

const SAMPLE_LINE = /^([a-zA-Z_:][a-zA-Z0-9_:]*)(?:\{(.*)\})?\s+(\S+)$/
const LABEL_PAIR = /([a-zA-Z_][a-zA-Z0-9_]*)="((?:[^"\\]|\\.)*)"/g

/** The sample lines of a text exposition (comments and blank lines left out). */
const samplesOf = (exposition: string): readonly Sample[] =>
  exposition
    .split('\n')
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line) => {
      const match = line.match(SAMPLE_LINE)
      if (match === null) throw new Error(`not a sample line: ${line}`)
      const labels = Object.fromEntries(
        [...(match[2] ?? '').matchAll(LABEL_PAIR)].map((pair) => [pair[1]!, pair[2]!])
      )
      const raw = match[3]!
      return { name: match[1]!, labels, value: raw === '+Inf' ? Infinity : Number(raw) }
    })

/** The value of the one sample with this name and these labels, or 0 when there is none. */
const valueOf = (
  samples: readonly Sample[],
  name: string,
  labels: Readonly<Record<string, string>>
): number =>
  samples.find(
    (s) => s.name === name && Object.entries(labels).every(([k, v]) => s.labels[k] === v)
  )?.value ?? 0

/** A scrape the way Prometheus sends it. */
const scrape = (request: APIRequestContext, token: string): Promise<APIResponse> =>
  request.get('/api/metrics', { headers: { Authorization: `Bearer ${token}` } })

/** An `/api` address no route answers. */
const UNKNOWN_ADDRESS = '/api/no-such-address-here'

/** The body an unknown `/api` address answers, to compare a 404 with. */
const unknownAddressBody = async (request: APIRequestContext): Promise<string> =>
  (await request.get(UNKNOWN_ADDRESS)).text()

/** What a caller can tell from one answer: its status, body and telling headers. */
interface Answer {
  readonly status: number
  readonly body: string
  readonly contentType: string | undefined
  readonly cacheControl: string | undefined
  readonly vary: string | undefined
  readonly retryAfter: boolean
}

const answerOf = async (response: APIResponse): Promise<Answer> => ({
  status: response.status(),
  body: await response.text(),
  contentType: response.headers()['content-type'],
  cacheControl: response.headers()['cache-control'],
  vary: response.headers()['vary'],
  retryAfter: response.headers()['retry-after'] !== undefined,
})

/** The answer an unknown `/api` address gives this caller. */
const unknownAddress = async (caller: APIRequestContext): Promise<Answer> =>
  answerOf(await caller.get(UNKNOWN_ADDRESS))

/**
 * A `HEAD` request to `path` on the running server. The request fixture adds
 * the server's origin to `get` and `post` only, so a `HEAD` is sent to an
 * absolute address, read off an answer of the same server.
 */
const headAt = async (
  request: APIRequestContext,
  path: string,
  options?: { readonly headers?: Record<string, string> }
): Promise<APIResponse> => {
  const origin = new URL((await request.get('/api/health')).url()).origin
  return request.head(new URL(path, origin).toString(), options)
}

/** The sample with this name and these labels, or `undefined` when the exposition has none. */
const sampleOf = (
  samples: readonly Sample[],
  name: string,
  labels: Readonly<Record<string, string>> = {}
): Sample | undefined =>
  samples.find(
    (s) => s.name === name && Object.entries(labels).every(([k, v]) => s.labels[k] === v)
  )

/** The value of a sample the exposition must carry: fails, naming it, when it is missing. */
const requiredValue = (
  samples: readonly Sample[],
  name: string,
  labels: Readonly<Record<string, string>> = {}
): number => {
  const sample = sampleOf(samples, name, labels)
  expect(sample, `${name}${JSON.stringify(labels)} is missing from the exposition`).toBeDefined()
  return sample?.value ?? Number.NaN
}

/** The text of a family's `# HELP` line, or `''` when there is none. */
const helpOf = (exposition: string, name: string): string =>
  exposition
    .split('\n')
    .find((line) => line.startsWith(`# HELP ${name} `))
    ?.slice(`# HELP ${name} `.length) ?? ''

const MIB = 1024 * 1024
const GIB = 1024 * MIB

/** The quantiles of the event-loop delay, the last one the longest delay of the window. */
const DELAY_QUANTILES = ['0.5', '0.9', '0.99', '1'] as const

/** The books as a config file, for the boot that needs the server's pid (010). */
const BOOKS_CONFIG_YAML = [
  'name: atelier-books',
  'pages:',
  '  - name: home',
  '    path: /',
  '    meta:',
  '      lang: en-US',
  '      title: Atelier Books',
  '    components:',
  '      - type: text',
  '        element: h1',
  '        content: Atelier Books',
].join('\n')

test.describe('US-INFRASTRUCTURE-OBSERVABILITY-METRICS-SCRAPE: Prometheus scrapes the server metrics with a token', () => {
  // ==========================================================================
  // @spec tests - one per acceptance criterion
  // ==========================================================================

  test(
    'OBS-METRIC-SCRAPE-001: with no token set, /api/metrics is an unknown address, even to a bearer token',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the books, started with no SOVRIUM_METRICS_TOKEN
      await startServerWithSchema(booksApp, { mode: 'spawn' })

      // WHEN: a scraper asks for the metrics, with and without a bearer token
      const bare = await request.get('/api/metrics')
      const withBearer = await scrape(request, SCRAPE_TOKEN)

      // THEN: both answer 404 with the body and headers any unknown address answers
      const unknown = await unknownAddress(request)
      expect(unknown.status).toBe(404)
      expect(await answerOf(bare)).toEqual(unknown)
      expect(await answerOf(withBearer)).toEqual(unknown)
      expect(await withBearer.text()).not.toContain('http_server_request')

      // AND: the app answers its other routes as usual
      expect((await request.get('/api/health')).status()).toBe(200)
      expect((await request.get('/')).status()).toBe(200)

      // GIVEN: the books restarted with a token that is only spaces, as a
      // half-filled secret manager leaves it
      await startServerWithSchema(booksApp, {
        mode: 'spawn',
        freshDatabase: true,
        env: { SOVRIUM_METRICS_TOKEN: '      ' },
      })

      // WHEN: a scraper asks for the metrics with a bearer token
      const afterBlank = await scrape(request, SCRAPE_TOKEN)

      // THEN: the blank value is "not set": the app starts, and there is no endpoint
      expect(await answerOf(afterBlank)).toEqual(await unknownAddress(request))
      expect((await request.get('/api/health')).status()).toBe(200)
    }
  )

  test(
    'OBS-METRIC-SCRAPE-002: with a token set, only the right bearer token opens /api/metrics; every other request is 404',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the books, started with the operator's scrape token
      await startServerWithSchema(booksApp, {
        mode: 'spawn',
        env: { SOVRIUM_METRICS_TOKEN: SCRAPE_TOKEN },
      })
      const unknown = await unknownAddress(request)

      // AND: Nadia, an administrator, signed in on the browser
      await createAuthenticatedAdmin(NADIA)
      const unknownToNadia = await unknownAddress(page.request)

      // WHEN: the metrics are asked for without the right token, in every shape
      const refused = [
        await request.get('/api/metrics'),
        await request.get('/api/metrics', {
          headers: {
            Authorization: `Basic ${Buffer.from(`prometheus:${SCRAPE_TOKEN}`).toString('base64')}`,
          },
        }),
        await request.get(`/api/metrics?token=${SCRAPE_TOKEN}`),
        await request.get('/api/metrics', { headers: { Authorization: SCRAPE_TOKEN } }),
        await scrape(request, `${SCRAPE_TOKEN}x`),
        await scrape(request, SCRAPE_TOKEN.slice(0, -1)),
        await scrape(request, SCRAPE_TOKEN.toUpperCase()),
      ]
      const refusedToNadia = await page.request.get('/api/metrics')

      // THEN: each answers 404 with the body and headers of an unknown address, never 401 or 403
      expect(unknown.status).toBe(404)
      for (const response of refused) {
        expect(await answerOf(response)).toEqual(unknown)
      }
      expect(await answerOf(refusedToNadia)).toEqual(unknownToNadia)

      // WHEN: the scraper sends the right bearer token
      const served = await scrape(request, SCRAPE_TOKEN)

      // THEN: it is served the metrics
      expect(served.status()).toBe(200)
      expect(await served.text()).toContain('# TYPE http_server_request_count_total counter')
    }
  )

  test(
    'OBS-METRIC-SCRAPE-003: after real requests, the exposition is Prometheus text 0.0.4 with counters and histograms',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: the books, scraped with the operator's token and pushing nothing over OTLP
      await startServerWithSchema(booksApp, {
        mode: 'spawn',
        env: { SOVRIUM_METRICS_TOKEN: SCRAPE_TOKEN },
      })

      // AND: a day's real traffic: the home page, a sign-up, an invoice written and read
      expect((await page.request.get('/')).status()).toBe(200)
      await createAuthenticatedUser(NADIA)
      const created = await page.request.post('/api/tables/invoices/records', {
        data: { fields: { client: 'Boulangerie Marceau', amount: 1280.5 } },
      })
      expect(created.status()).toBe(201)
      const invoiceId = ((await created.json()) as { readonly id: string | number }).id
      expect((await page.request.get(`/api/tables/invoices/records/${invoiceId}`)).status()).toBe(
        200
      )

      // WHEN: Prometheus scrapes the instance
      const response = await scrape(request, SCRAPE_TOKEN)

      // THEN: it is the text exposition format, never cached
      expect(response.status()).toBe(200)
      expect(response.headers()['content-type']).toBe('text/plain; version=0.0.4; charset=utf-8')
      expect(response.headers()['cache-control']).toBe('no-store')
      const body = await response.text()

      // AND: each family is introduced by its HELP and TYPE lines
      expect(body).toContain('# HELP http_server_request_count_total ')
      expect(body).toContain('# TYPE http_server_request_count_total counter')
      expect(body).toContain('# HELP http_server_request_duration ')
      expect(body).toContain('# TYPE http_server_request_duration histogram')
      expect(body).toContain('# TYPE db_query_duration histogram')

      // AND: the request counter reads the home page by method, template and status
      const samples = samplesOf(body)
      const home = { method: 'GET', route: '/', status: '200' }
      expect(valueOf(samples, 'http_server_request_count_total', home)).toBeGreaterThanOrEqual(1)

      // AND: the record read is counted under its route template
      const recordRead = {
        method: 'GET',
        route: '/api/tables/:tableId/records/:recordId',
        status: '200',
      }
      expect(valueOf(samples, 'http_server_request_count_total', recordRead)).toBe(1)

      // AND: the request histogram is cumulative buckets up to +Inf, a sum and a count
      const homeBuckets = samples.filter(
        (s) => s.name === 'http_server_request_duration_bucket' && s.labels['route'] === '/'
      )
      expect(homeBuckets.map((s) => s.labels['le'])).toContain('+Inf')
      const ordered = homeBuckets.map((s) => s.value)
      expect(ordered).toEqual([...ordered].sort((a, b) => a - b))
      const homeCount = valueOf(samples, 'http_server_request_duration_count', home)
      expect(homeCount).toBeGreaterThanOrEqual(1)
      expect(valueOf(samples, 'http_server_request_duration_bucket', { ...home, le: '+Inf' })).toBe(
        homeCount
      )
      expect(
        samples.some(
          (s) => s.name === 'http_server_request_duration_sum' && s.labels['route'] === '/'
        )
      ).toBe(true)

      // AND: the invoice reads and writes reached the database histogram by verb and table
      expect(
        valueOf(samples, 'db_query_duration_count', { operation: 'select', table: 'invoices' })
      ).toBeGreaterThanOrEqual(1)
      expect(
        valueOf(samples, 'db_query_duration_count', { operation: 'insert', table: 'invoices' })
      ).toBeGreaterThanOrEqual(1)
    }
  )

  test(
    'OBS-METRIC-SCRAPE-004: with the OTLP push off, three requests move the counter by three, and scrapes count nothing',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the books, scraped with the operator's token, with no OTLP variable set
      await startServerWithSchema(booksApp, {
        mode: 'spawn',
        env: { SOVRIUM_METRICS_TOKEN: SCRAPE_TOKEN },
      })
      const health = { method: 'GET', route: '/api/health', status: '200' }
      const before = samplesOf(await (await scrape(request, SCRAPE_TOKEN)).text())

      // WHEN: the health route is called three times, and a probe without the token is refused
      for (let call = 0; call < 3; call += 1) {
        expect((await request.get('/api/health')).status()).toBe(200)
      }
      expect((await request.get('/api/metrics')).status()).toBe(404)

      // AND: Prometheus scrapes twice more
      await scrape(request, SCRAPE_TOKEN)
      const after = samplesOf(await (await scrape(request, SCRAPE_TOKEN)).text())

      // THEN: the counter moved by exactly the three health calls
      expect(valueOf(after, 'http_server_request_count_total', health)).toBe(
        valueOf(before, 'http_server_request_count_total', health) + 3
      )

      // AND: no series names the metrics route, served or refused
      expect(after.filter((s) => s.labels['route'] === '/api/metrics')).toEqual([])
    }
  )

  test(
    'OBS-METRIC-SCRAPE-005: every label is a bounded name, every route a template, and no account, record or token shows',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: the books, scraped with the operator's token
      await startServerWithSchema(booksApp, {
        mode: 'spawn',
        env: { SOVRIUM_METRICS_TOKEN: SCRAPE_TOKEN },
      })

      // AND: Nadia signed up and wrote an invoice, read back by its address with a query string
      const { user } = await createAuthenticatedUser(NADIA)
      const created = await page.request.post('/api/tables/invoices/records', {
        data: { fields: { client: 'Boulangerie Marceau', amount: 1280.5 } },
      })
      const invoiceId = ((await created.json()) as { readonly id: string | number }).id
      const invoiceAddress = `/api/tables/invoices/records/${invoiceId}`
      await page.request.get(`${invoiceAddress}?fields=client&marker=nadia-ledger-check`)
      await page.request.get(`/api/tables/invoices/records/987654321`)

      // WHEN: Prometheus scrapes the instance
      const body = await (await scrape(request, SCRAPE_TOKEN)).text()
      const samples = samplesOf(body)
      expect(samples.length).toBeGreaterThan(0)

      // THEN: every label is one of the bounded names, and the OTLP unit is not one
      const bounded = new Set([
        'method',
        'route',
        'status',
        'operation',
        'table',
        'automation',
        'provider',
        'model',
        'type',
        'le',
        // the runtime figures (009): CPU time by state, event-loop delay by quantile
        'state',
        'quantile',
        // the admission figures: the closed set own-action, page-load, background-refresh, export
        'class',
      ])
      const labelNames = new Set(samples.flatMap((s) => Object.keys(s.labels)))
      for (const name of labelNames) expect(bounded.has(name), name).toBe(true)
      expect(labelNames.has('unit')).toBe(false)

      // AND: every route is a template: no number standing for a record in any of them
      const routes = new Set(samples.flatMap((s) => (s.labels['route'] ? [s.labels['route']] : [])))
      expect(routes.has('/api/tables/:tableId/records/:recordId')).toBe(true)
      for (const route of routes) {
        expect(route, route).not.toMatch(/\/\d+(\/|$)/)
        expect(route, route).not.toContain('?')
      }

      // AND: neither the token, the account, the invoice's address nor the query string shows
      for (const secret of [
        SCRAPE_TOKEN,
        user.id,
        NADIA.email,
        NADIA.name,
        invoiceAddress,
        '987654321',
        'nadia-ledger-check',
        'Boulangerie Marceau',
      ]) {
        expect(body, secret).not.toContain(secret)
      }
    }
  )

  test(
    'OBS-METRIC-SCRAPE-006: a short or spaced token refuses the start, naming the variable and never the value',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an operator who pasted a token too short, then one cut by a space
      const shortToken = 'books-scrape-2026'
      const spacedToken = 'atelier-books-prometheus scrape-token-2026'

      // WHEN: the books are started with each
      const refusalOf = (token: string): Promise<string | undefined> =>
        startServerWithSchema(booksApp, {
          mode: 'spawn',
          freshDatabase: true,
          env: { SOVRIUM_METRICS_TOKEN: token },
        }).then(
          () => undefined,
          (error: unknown) => (error instanceof Error ? error.message : String(error))
        )
      const shortRefusal = await refusalOf(shortToken)
      const spacedRefusal = await refusalOf(spacedToken)

      // THEN: neither starts; each names the variable and never the value
      expect(shortRefusal).toContain('SOVRIUM_METRICS_TOKEN')
      expect(shortRefusal).not.toContain(shortToken)
      expect(spacedRefusal).toContain('SOVRIUM_METRICS_TOKEN')
      expect(spacedRefusal).not.toContain(spacedToken)
      expect(spacedRefusal).not.toContain('scrape-token-2026')
    }
  )

  test(
    'OBS-METRIC-SCRAPE-007: over its per-address limit, a client gets from /api/metrics the 429 an unknown address gives, token or not',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the books, scraped with the operator's token, with a per-address
      // limit of 5 API requests per minute
      await startServerWithSchema(booksApp, {
        mode: 'spawn',
        rateLimitWindowSeconds: 60,
        env: { SOVRIUM_METRICS_TOKEN: SCRAPE_TOKEN, API_IP_RATE_LIMIT: '5' },
      })

      // WHEN: Prometheus scrapes twice, then the same address asks three unknown addresses
      expect((await scrape(request, SCRAPE_TOKEN)).status()).toBe(200)
      expect((await scrape(request, SCRAPE_TOKEN)).status()).toBe(200)
      for (let call = 0; call < 3; call += 1) {
        expect((await request.get(UNKNOWN_ADDRESS)).status()).toBe(404)
      }

      // THEN: the two scrapes counted against the limit: the next request is over it
      const overLimit = await unknownAddress(request)
      expect(overLimit.status).toBe(429)
      expect(overLimit.retryAfter).toBe(true)

      // WHEN: the address, over its limit, scrapes with the right token and without one
      const scrapedOver = await answerOf(await scrape(request, SCRAPE_TOKEN))
      const probedOver = await answerOf(await request.get('/api/metrics'))

      // THEN: each is the very answer an unknown address gives over the limit
      expect(scrapedOver).toEqual(await unknownAddress(request))
      expect(probedOver).toEqual(await unknownAddress(request))
      expect(scrapedOver.body).not.toContain('http_server_request')
    }
  )

  test(
    'OBS-METRIC-SCRAPE-008: HEAD answers as on an unknown address even with the token, and an API key opens nothing',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, createApiKeyAuth }) => {
      // GIVEN: the books, with API keys enabled and the operator's scrape token set
      await startServerWithSchema(
        { ...booksApp, auth: { ...booksApp.auth, apiKeys: true } },
        { mode: 'spawn', env: { SOVRIUM_METRICS_TOKEN: SCRAPE_TOKEN } }
      )

      // AND: Nadia, an administrator, minted an API key for her Grafana agent
      await createAuthenticatedAdmin(NADIA)
      const { headers: keyHeaders } = await createApiKeyAuth({ name: 'grafana-agent' })
      const apiKey = keyHeaders['x-api-key']

      // AND: the key is a working credential: it reads the invoices
      expect(
        (await request.get('/api/tables/invoices/records', { headers: keyHeaders })).status()
      ).toBe(200)

      // WHEN: a HEAD request carries the right scrape token, and another carries none
      const headWithToken = await headAt(request, '/api/metrics', {
        headers: { Authorization: `Bearer ${SCRAPE_TOKEN}` },
      })
      const headBare = await headAt(request, '/api/metrics')
      const headUnknown = await headAt(request, UNKNOWN_ADDRESS)

      // THEN: both answer exactly what HEAD on an unknown address answers
      expect(headUnknown.status()).toBe(404)
      expect(await answerOf(headWithToken)).toEqual(await answerOf(headUnknown))
      expect(await answerOf(headBare)).toEqual(await answerOf(headUnknown))

      // WHEN: the metrics are asked for with the API key, as its header and as a bearer credential
      const withKeyHeader = await request.get('/api/metrics', { headers: keyHeaders })
      const withKeyBearer = await scrape(request, apiKey)

      // THEN: each answers as an unknown address: the key opens nothing here
      const unknown = await unknownAddress(request)
      expect(await answerOf(withKeyHeader)).toEqual(unknown)
      expect(await answerOf(withKeyBearer)).toEqual(unknown)

      // AND: GET with the scrape token still serves
      expect((await scrape(request, SCRAPE_TOKEN)).status()).toBe(200)
    }
  )

  test(
    'OBS-METRIC-SCRAPE-009: the exposition carries the memory, heap, CPU and event-loop figures, each in its unit',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the books, scraped with the operator's token, with no variable
      // other than the token set
      const bootStartedAt = Date.now()
      await startServerWithSchema(booksApp, {
        mode: 'spawn',
        env: { SOVRIUM_METRICS_TOKEN: SCRAPE_TOKEN },
      })

      // AND: a little traffic, then a first scrape, more traffic, a second scrape
      for (let call = 0; call < 5; call += 1) expect((await request.get('/')).status()).toBe(200)
      const first = samplesOf(await (await scrape(request, SCRAPE_TOKEN)).text())
      for (let call = 0; call < 5; call += 1) expect((await request.get('/')).status()).toBe(200)

      // WHEN: Prometheus scrapes the instance
      const body = await (await scrape(request, SCRAPE_TOKEN)).text()
      const samples = samplesOf(body)
      const secondsSinceBoot = (Date.now() - bootStartedAt) / 1000

      // THEN: each family has its kind, and its HELP line names its unit,
      // since the names carry no unit suffix
      const families = [
        ['process_memory_rss', 'gauge', /bytes/i],
        ['runtime_heap_size', 'gauge', /bytes/i],
        ['runtime_heap_capacity', 'gauge', /bytes/i],
        ['process_cpu_time_total', 'counter', /seconds/i],
        ['runtime_eventloop_delay', 'gauge', /seconds/i],
      ] as const
      for (const [name, kind, unit] of families) {
        expect(body, name).toContain(`# TYPE ${name} ${kind}`)
        expect(helpOf(body, name), `HELP of ${name}`).toMatch(unit)
      }

      // AND: the memory figures are in bytes: a running server holds more
      // than 16 MiB and less than 16 GiB, and its heap fits in what it reserved
      const rss = requiredValue(samples, 'process_memory_rss')
      expect(rss).toBeGreaterThan(16 * MIB)
      expect(rss).toBeLessThan(16 * GIB)
      const heapSize = requiredValue(samples, 'runtime_heap_size')
      const heapCapacity = requiredValue(samples, 'runtime_heap_capacity')
      expect(heapSize).toBeGreaterThan(1 * MIB)
      expect(heapSize).toBeLessThanOrEqual(heapCapacity)
      expect(heapCapacity).toBeLessThan(16 * GIB)

      // AND: the CPU time is in seconds, by state: some user time was spent,
      // and no more than every core of this machine for as long as it ran
      const user = requiredValue(samples, 'process_cpu_time_total', { state: 'user' })
      const system = requiredValue(samples, 'process_cpu_time_total', { state: 'system' })
      expect(user).toBeGreaterThan(0)
      expect(system).toBeGreaterThanOrEqual(0)
      expect(user + system).toBeLessThan(secondsSinceBoot * availableParallelism() + 1)

      // AND: it only grows between two scrapes
      expect(user).toBeGreaterThanOrEqual(
        requiredValue(first, 'process_cpu_time_total', { state: 'user' })
      )
      expect(system).toBeGreaterThanOrEqual(
        requiredValue(first, 'process_cpu_time_total', { state: 'system' })
      )

      // AND: the event-loop delay is a distribution in seconds over the last
      // minute: every quantile is there, none negative, each at least the one
      // before, and the longest under half a minute
      const delays = DELAY_QUANTILES.map((quantile) =>
        requiredValue(samples, 'runtime_eventloop_delay', { quantile })
      )
      for (const delay of delays) expect(delay).toBeGreaterThanOrEqual(0)
      expect(delays).toEqual([...delays].sort((a, b) => a - b))
      expect(delays.at(-1)).toBeLessThan(30)

      // AND: on Linux, the garbage collector's CPU time is a counter in
      // seconds, within the process's own; elsewhere it may be absent
      const gc = sampleOf(samples, 'runtime_gc_cpu_time_total')
      if (process.platform === 'linux') {
        expect(gc, 'runtime_gc_cpu_time_total is missing on Linux').toBeDefined()
      }
      if (gc !== undefined) {
        expect(body).toContain('# TYPE runtime_gc_cpu_time_total counter')
        expect(helpOf(body, 'runtime_gc_cpu_time_total')).toMatch(/seconds/i)
        expect(gc.value).toBeGreaterThanOrEqual(0)
        expect(gc.value).toBeLessThanOrEqual(user + system + 0.01)
      }
    }
  )

  test(
    'OBS-METRIC-SCRAPE-010: after the main thread is held still, the longest event-loop delay reads the hold, and the median stays low',
    { tag: ['@spec', '@domain:infrastructure'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: the books, started from their config file with the scrape token
      const configPath = await createTempConfigFile(BOOKS_CONFIG_YAML, 'yaml')
      const server = await startCliWithConfigFile(configPath, {
        env: { SOVRIUM_METRICS_TOKEN: SCRAPE_TOKEN },
      }).catch(async (error: unknown) => {
        await cleanupTempConfigFile(configPath)
        throw error
      })
      const lock = JSON.parse(await readFile(join(server.lockDir, 'lock'), 'utf-8')) as {
        readonly pid: number
      }
      const delayOf = async (quantile: (typeof DELAY_QUANTILES)[number]): Promise<number> => {
        const response = await fetch(`${server.url}/api/metrics`, {
          headers: { Authorization: `Bearer ${SCRAPE_TOKEN}` },
        })
        expect(response.status).toBe(200)
        return requiredValue(samplesOf(await response.text()), 'runtime_eventloop_delay', {
          quantile,
        })
      }

      try {
        // AND: the longest delay it has seen so far, boot included
        const longestBefore = await delayOf('1')

        // WHEN: its main thread is held still for a second longer than that
        // (at least one second, at most five), then let go
        const holdSeconds = Math.min(5, Math.max(1, longestBefore + 1))
        process.kill(lock.pid, 'SIGSTOP')
        await new Promise((resolve) => setTimeout(resolve, holdSeconds * 1000))
        process.kill(lock.pid, 'SIGCONT')

        // AND: it answers a request again
        expect((await fetch(`${server.url}/api/health`)).status).toBe(200)

        // THEN: the longest delay of the last minute reads the hold, in
        // seconds: at least the hold less a timer's tick, never thousands
        const longestAfter = await delayOf('1')
        expect(longestAfter).toBeGreaterThanOrEqual(holdSeconds - 0.25)
        expect(longestAfter).toBeLessThan(holdSeconds + 5)

        // AND: one stall does not move the median: the loop was free otherwise
        expect(await delayOf('0.5')).toBeLessThan(0.25)
      } finally {
        try {
          process.kill(lock.pid, 'SIGCONT')
        } catch {
          // the server is already gone
        }
        await server.cleanup()
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  // ==========================================================================
  // @regression test - ONE per file
  // ==========================================================================

  test(
    'OBS-METRIC-SCRAPE-REGRESSION: an operator scrapes the books with her token, nobody else can, and a bad token stops the start',
    { tag: '@regression' },
    async ({
      request,
      page,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      createApiKeyAuth,
    }) => {
      // Boot 1: no token: there is no endpoint
      await startServerWithSchema(booksApp, { mode: 'spawn' })
      const unknown = await unknownAddressBody(request)

      await test.step('OBS-METRIC-SCRAPE-001: no token, no endpoint', async () => {
        const withBearer = await scrape(request, SCRAPE_TOKEN)
        expect(withBearer.status()).toBe(404)
        expect(await withBearer.text()).toBe(unknown)
        expect((await request.get('/api/health')).status()).toBe(200)
      })

      // Boot 2: the token set, no OTLP variable; steps 002 to 005 share this boot
      await startServerWithSchema(booksApp, {
        mode: 'spawn',
        freshDatabase: true,
        env: { SOVRIUM_METRICS_TOKEN: SCRAPE_TOKEN },
      })

      await test.step('OBS-METRIC-SCRAPE-002: only the right bearer token opens it', async () => {
        for (const response of [
          await request.get('/api/metrics'),
          await scrape(request, `${SCRAPE_TOKEN}x`),
          await request.get(`/api/metrics?token=${SCRAPE_TOKEN}`),
        ]) {
          expect(response.status()).toBe(404)
          expect(await response.text()).toBe(unknown)
        }
        expect((await scrape(request, SCRAPE_TOKEN)).status()).toBe(200)
      })

      const { user } = await createAuthenticatedUser(NADIA)
      const created = await page.request.post('/api/tables/invoices/records', {
        data: { fields: { client: 'Boulangerie Marceau', amount: 1280.5 } },
      })
      const invoiceId = ((await created.json()) as { readonly id: string | number }).id
      await page.request.get(`/api/tables/invoices/records/${invoiceId}`)

      await test.step('OBS-METRIC-SCRAPE-003: Prometheus text with counters and histograms', async () => {
        const response = await scrape(request, SCRAPE_TOKEN)
        expect(response.headers()['content-type']).toBe('text/plain; version=0.0.4; charset=utf-8')
        expect(response.headers()['cache-control']).toBe('no-store')
        const samples = samplesOf(await response.text())
        const recordRead = {
          method: 'GET',
          route: '/api/tables/:tableId/records/:recordId',
          status: '200',
        }
        expect(valueOf(samples, 'http_server_request_count_total', recordRead)).toBe(1)
        expect(
          valueOf(samples, 'db_query_duration_count', { operation: 'select', table: 'invoices' })
        ).toBeGreaterThanOrEqual(1)
      })

      await test.step('OBS-METRIC-SCRAPE-004: counted with the push off, scrapes left out', async () => {
        const health = { method: 'GET', route: '/api/health', status: '200' }
        const before = samplesOf(await (await scrape(request, SCRAPE_TOKEN)).text())
        for (let call = 0; call < 3; call += 1) await request.get('/api/health')
        const after = samplesOf(await (await scrape(request, SCRAPE_TOKEN)).text())
        expect(valueOf(after, 'http_server_request_count_total', health)).toBe(
          valueOf(before, 'http_server_request_count_total', health) + 3
        )
        expect(after.filter((s) => s.labels['route'] === '/api/metrics')).toEqual([])
      })

      await test.step('OBS-METRIC-SCRAPE-005: bounded labels, nothing personal', async () => {
        const body = await (await scrape(request, SCRAPE_TOKEN)).text()
        const labelNames = new Set(samplesOf(body).flatMap((s) => Object.keys(s.labels)))
        expect(labelNames.has('unit')).toBe(false)
        for (const secret of [SCRAPE_TOKEN, user.id, NADIA.email, 'Boulangerie Marceau']) {
          expect(body, secret).not.toContain(secret)
        }
      })

      await test.step('OBS-METRIC-SCRAPE-009: memory, heap, CPU and event-loop figures, each in its unit', async () => {
        const body = await (await scrape(request, SCRAPE_TOKEN)).text()
        const samples = samplesOf(body)
        for (const [name, kind, unit] of [
          ['process_memory_rss', 'gauge', /bytes/i],
          ['runtime_heap_size', 'gauge', /bytes/i],
          ['runtime_heap_capacity', 'gauge', /bytes/i],
          ['process_cpu_time_total', 'counter', /seconds/i],
          ['runtime_eventloop_delay', 'gauge', /seconds/i],
        ] as const) {
          expect(body, name).toContain(`# TYPE ${name} ${kind}`)
          expect(helpOf(body, name), `HELP of ${name}`).toMatch(unit)
        }
        expect(requiredValue(samples, 'process_memory_rss')).toBeGreaterThan(16 * MIB)
        expect(requiredValue(samples, 'runtime_heap_size')).toBeLessThanOrEqual(
          requiredValue(samples, 'runtime_heap_capacity')
        )
        expect(requiredValue(samples, 'process_cpu_time_total', { state: 'user' })).toBeGreaterThan(
          0
        )
        const delays = DELAY_QUANTILES.map((quantile) =>
          requiredValue(samples, 'runtime_eventloop_delay', { quantile })
        )
        expect(delays).toEqual([...delays].sort((a, b) => a - b))
        if (process.platform === 'linux') {
          expect(sampleOf(samples, 'runtime_gc_cpu_time_total')).toBeDefined()
        }
      })

      // Boot 3: API keys on; HEAD and an API key open nothing
      await startServerWithSchema(
        { ...booksApp, auth: { ...booksApp.auth, apiKeys: true } },
        { mode: 'spawn', freshDatabase: true, env: { SOVRIUM_METRICS_TOKEN: SCRAPE_TOKEN } }
      )

      await test.step('OBS-METRIC-SCRAPE-008: HEAD and an API key answer as an unknown address', async () => {
        await createAuthenticatedAdmin(NADIA)
        const { headers: keyHeaders } = await createApiKeyAuth({ name: 'grafana-agent' })
        const headUnknown = await answerOf(await headAt(request, UNKNOWN_ADDRESS))
        expect(
          await answerOf(
            await headAt(request, '/api/metrics', {
              headers: { Authorization: `Bearer ${SCRAPE_TOKEN}` },
            })
          )
        ).toEqual(headUnknown)
        const unknownGet = await unknownAddress(request)
        expect(await answerOf(await request.get('/api/metrics', { headers: keyHeaders }))).toEqual(
          unknownGet
        )
        expect(await answerOf(await scrape(request, keyHeaders['x-api-key']!))).toEqual(unknownGet)
        expect((await scrape(request, SCRAPE_TOKEN)).status()).toBe(200)
      })

      // Boot 4: a per-address limit of 5 API requests a minute
      await startServerWithSchema(booksApp, {
        mode: 'spawn',
        freshDatabase: true,
        rateLimitWindowSeconds: 60,
        env: { SOVRIUM_METRICS_TOKEN: SCRAPE_TOKEN, API_IP_RATE_LIMIT: '5' },
      })

      await test.step('OBS-METRIC-SCRAPE-007: scrapes count against the limit, and over it answer 429', async () => {
        expect((await scrape(request, SCRAPE_TOKEN)).status()).toBe(200)
        expect((await scrape(request, SCRAPE_TOKEN)).status()).toBe(200)
        for (let call = 0; call < 3; call += 1) await request.get(UNKNOWN_ADDRESS)
        const overLimit = await unknownAddress(request)
        expect(overLimit.status).toBe(429)
        expect(await answerOf(await scrape(request, SCRAPE_TOKEN))).toEqual(
          await unknownAddress(request)
        )
      })

      await test.step('OBS-METRIC-SCRAPE-006: a short token stops the start', async () => {
        const refusal = await startServerWithSchema(booksApp, {
          mode: 'spawn',
          freshDatabase: true,
          env: { SOVRIUM_METRICS_TOKEN: 'books-scrape-2026' },
        }).then(
          () => undefined,
          (error: unknown) => (error instanceof Error ? error.message : String(error))
        )
        expect(refusal).toContain('SOVRIUM_METRICS_TOKEN')
        expect(refusal).not.toContain('books-scrape-2026')
      })

      // Boot 5: from the config file, so the step can hold the server's main thread
      const configPath = await createTempConfigFile(BOOKS_CONFIG_YAML, 'yaml')
      try {
        const server = await startCliWithConfigFile(configPath, {
          env: { SOVRIUM_METRICS_TOKEN: SCRAPE_TOKEN },
        })
        const { pid } = JSON.parse(await readFile(join(server.lockDir, 'lock'), 'utf-8')) as {
          readonly pid: number
        }
        const delayOf = async (quantile: (typeof DELAY_QUANTILES)[number]): Promise<number> => {
          const response = await fetch(`${server.url}/api/metrics`, {
            headers: { Authorization: `Bearer ${SCRAPE_TOKEN}` },
          })
          return requiredValue(samplesOf(await response.text()), 'runtime_eventloop_delay', {
            quantile,
          })
        }
        try {
          await test.step('OBS-METRIC-SCRAPE-010: a held main thread reads as the longest delay, not the median', async () => {
            const holdSeconds = Math.min(5, Math.max(1, (await delayOf('1')) + 1))
            process.kill(pid, 'SIGSTOP')
            await new Promise((resolve) => setTimeout(resolve, holdSeconds * 1000))
            process.kill(pid, 'SIGCONT')
            expect((await fetch(`${server.url}/api/health`)).status).toBe(200)
            const longest = await delayOf('1')
            expect(longest).toBeGreaterThanOrEqual(holdSeconds - 0.25)
            expect(longest).toBeLessThan(holdSeconds + 5)
            expect(await delayOf('0.5')).toBeLessThan(0.25)
          })
        } finally {
          try {
            process.kill(pid, 'SIGCONT')
          } catch {
            // the server is already gone
          }
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )
})
