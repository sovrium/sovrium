/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createServer } from 'node:net'
import { brotliCompressSync, deflateSync, gzipSync } from 'node:zlib'
import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import { activeDialect } from '@/specs/fixtures/default-database'
import { createTelemetryCollector, startTelemetryServer } from '@/specs/fixtures/telemetry'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for telemetry ingest on the webhook trigger
 *
 * Source: docs/user-stories/as-developer/automations/triggers/webhook-telemetry.md
 * User Story: US-AUTOMATIONS-TRIGGERS-WEBHOOK-TELEMETRY
 * Decision: DEC-447 (ADR-042)
 *
 * Two kinds of client. -001, -002 and -011 boot a SECOND, real Sovrium server
 * whose `SENTRY_DSN` / `OTEL_EXPORTER_OTLP_*` point at the receiver, so the
 * receiver is proven against the bytes an emitter actually writes, never
 * against a sample written to agree with it. The others post hand-built
 * envelopes shaped like OTHER clients' (a Python SDK's `warning` with a
 * date-string timestamp and tag pairs), so a receiver tuned to Sovrium's own
 * emitter fails them.
 *
 * Every accepted request is answered before its runs happen, so every "no
 * run" below is asserted AFTER a positive request sent later has landed: the
 * positive row proves the server processed what came before it, which makes
 * the absence a result rather than a race.
 */

// ─── Senders ─────────────────────────────────────────────────────────────────

/** 32-hex keys, the shape of a DSN public key. */
const ATELIER_KEY = 'b3f1c8e2a94d4e7f9a1c0d2e5f6a7b8c'
const LUMEN_KEY = '7d2e9a4c1b8f4c3a8e6d5b0a9c2f1e47'
const UNKNOWN_KEY = '0000ffff0000ffff0000ffff0000ffff'

// ─── App under test ──────────────────────────────────────────────────────────

type Automation = NonNullable<AppEncoded['automations']>[number]

const APPS_TABLE = {
  id: 1,
  name: 'apps',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const },
    { id: 2, name: 'ingest_key', type: 'single-line-text' as const },
    { id: 3, name: 'slug', type: 'single-line-text' as const },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** One row per run: which automation stored it, and what the run received. */
const TELEMETRY_TABLE = {
  id: 2,
  name: 'telemetry',
  fields: [
    { id: 1, name: 'source', type: 'single-line-text' as const },
    { id: 2, name: 'kind', type: 'single-line-text' as const },
    { id: 3, name: 'title', type: 'single-line-text' as const },
    { id: 4, name: 'project_id', type: 'single-line-text' as const },
    { id: 5, name: 'project', type: 'json' as const },
    { id: 6, name: 'payload', type: 'json' as const },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

const LOGS_TABLE = {
  id: 3,
  name: 'logs',
  fields: [
    { id: 1, name: 'time', type: 'datetime' as const },
    { id: 2, name: 'severity', type: 'single-line-text' as const },
    { id: 3, name: 'body', type: 'long-text' as const },
    { id: 4, name: 'service', type: 'single-line-text' as const },
    { id: 5, name: 'environment', type: 'single-line-text' as const },
    { id: 6, name: 'trace_id', type: 'single-line-text' as const },
    { id: 7, name: 'span_id', type: 'single-line-text' as const },
    { id: 8, name: 'attributes', type: 'json' as const },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** The step every Sentry receiver runs: store what it received, tagged with its name. */
const storeAs = (source: string) =>
  ({
    name: 'store',
    type: 'record',
    operator: 'create',
    props: {
      table: 'telemetry',
      data: {
        source,
        kind: '{{trigger.data.kind}}',
        title: '{{trigger.data.title}}{{trigger.data.name}}',
        project_id: '{{trigger.project.id}}',
        project: '{{json trigger.project}}',
        payload: '{{json trigger.data}}',
      },
    },
  }) as const

type SentryTrigger = Extract<NonNullable<Automation['trigger']>, { type: 'webhook' }>

/** A `protocol: sentry` receiver keyed by the `apps` table. */
const sentryReceiver = (name: string, extra: Partial<SentryTrigger> = {}): Automation => ({
  name,
  trigger: {
    type: 'webhook',
    method: 'POST',
    protocol: 'sentry',
    auth: { type: 'projectKey', table: 'apps', keyField: 'ingest_key' },
    ...extra,
  },
  actions: [storeAs(name)],
})

/** A `protocol: otlp-logs` receiver writing every record of the batch to `logs`. */
const otlpReceiver = (name: string): Automation => ({
  name,
  trigger: {
    type: 'webhook',
    method: 'POST',
    protocol: 'otlp-logs',
    auth: { type: 'projectKey', table: 'apps', keyField: 'ingest_key' },
  },
  actions: [
    {
      name: 'store',
      type: 'record',
      operator: 'batchCreate',
      props: { table: 'logs', items: '{{trigger.data.records}}' },
    },
  ],
})

const ingestApp = (automations: readonly Automation[]): AppEncoded => ({
  name: 'atelier-monitoring',
  tables: [APPS_TABLE, TELEMETRY_TABLE, LOGS_TABLE],
  automations: [...automations],
})

// ─── Fixture helpers ─────────────────────────────────────────────────────────

type ExecuteQuery = (
  query: string,
  params?: unknown[]
) => Promise<{ readonly rows: readonly Record<string, unknown>[] }>

/** Insert one sender row; answers its id as a string (the DSN's project segment). */
const seedProject = async (
  executeQuery: ExecuteQuery,
  name: string,
  key: string,
  slug: string
): Promise<string> => {
  const marks = activeDialect() === 'sqlite' ? '?, ?, ?' : '$1, $2, $3'
  const result = await executeQuery(
    `INSERT INTO apps (name, ingest_key, slug) VALUES (${marks}) RETURNING id`,
    [name, key, slug]
  )
  return String(result.rows[0]?.['id'])
}

interface StoredRow {
  readonly source: string
  readonly kind: string
  readonly title: string
  readonly project_id: string
  readonly project: Record<string, unknown>
  readonly payload: Record<string, unknown>
}

const asObject = (value: unknown): Record<string, unknown> =>
  (typeof value === 'string' ? JSON.parse(value) : value) as Record<string, unknown>

/** Every row the receivers stored, oldest first. */
const storedRows = async (executeQuery: ExecuteQuery): Promise<readonly StoredRow[]> => {
  const { rows } = await executeQuery(
    'SELECT source, kind, title, project_id, project, payload FROM telemetry ORDER BY id'
  )
  return rows.map((row) => ({
    source: String(row['source'] ?? ''),
    kind: String(row['kind'] ?? ''),
    title: String(row['title'] ?? ''),
    project_id: String(row['project_id'] ?? ''),
    project: asObject(row['project']),
    payload: asObject(row['payload']),
  }))
}

/** Every stored row, once at least `count` have landed. */
const rowsOnceAtLeast = async (
  executeQuery: ExecuteQuery,
  count: number,
  timeout = 15_000
): Promise<readonly StoredRow[]> => {
  await expect
    .poll(async () => (await storedRows(executeQuery)).length, { timeout })
    .toBeGreaterThanOrEqual(count)
  return storedRows(executeQuery)
}

/** The `x-sentry-auth` header a Python SDK writes. */
const sentryAuth = (key: string): Record<string, string> => ({
  'X-Sentry-Auth': `Sentry sentry_version=7, sentry_client=sentry.python/2.18.0, sentry_key=${key}`,
})

const ENVELOPE_TYPE = { 'Content-Type': 'application/x-sentry-envelope' }

/** NDJSON: each part on its own line, objects serialised, strings verbatim. */
const ndjson = (parts: readonly unknown[]): string =>
  `${parts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join('\n')}\n`

/** A one-event envelope with no item length, the way most SDKs frame it. */
const eventEnvelope = (event: Record<string, unknown>): string =>
  ndjson([
    { event_id: event['event_id'], sent_at: '2026-10-09T08:15:42.200Z' },
    { type: 'event' },
    event,
  ])

/** POST an envelope body to any path, with the envelope content type. */
const postEnvelopeTo = (
  request: APIRequestContext,
  path: string,
  body: string | Buffer,
  headers: Readonly<Record<string, string>>
) =>
  request.post(path, {
    data: typeof body === 'string' ? Buffer.from(body) : body,
    headers: { ...ENVELOPE_TYPE, ...headers },
  })

/** POST an envelope to a project's standard path, `/api/<project>/envelope/`. */
const postEnvelope = (
  request: APIRequestContext,
  project: string,
  body: string | Buffer,
  headers: Readonly<Record<string, string>>
) => postEnvelopeTo(request, `/api/${project}/envelope/`, body, headers)

/**
 * Wait until `key` is accepted on `project`'s path. An unknown key is remembered
 * for 30 seconds, so a report an app sends itself before its key row is seeded
 * (its own health-check transaction) delays the key by up to that long. The
 * probe carries only a client report, which starts no run.
 */
const untilKeyAccepted = async (request: APIRequestContext, project: string, key: string) => {
  const probe = ndjson([
    { sent_at: '2026-10-09T08:15:42.200Z' },
    { type: 'client_report' },
    { timestamp: 1_791_533_742, discarded_events: [] },
  ])
  await expect
    .poll(async () => (await postEnvelope(request, project, probe, sentryAuth(key))).status(), {
      timeout: 45_000,
      intervals: [500, 1000, 2000],
    })
    .toBe(200)
}

/** One OTLP log line from the billing service. */
const oneLogLine = (body: string) => ({
  resourceLogs: [
    {
      resource: { attributes: [{ key: 'service.name', value: { stringValue: 'billing' } }] },
      scopeLogs: [
        {
          logRecords: [
            {
              timeUnixNano: '1791533742123000000',
              severityText: 'WARN',
              body: { stringValue: body },
            },
          ],
        },
      ],
    },
  ],
})

/** The receiver whose project key reads `apps` with the given overrides. */
const keyedReceiverApp = (auth: Record<string, string>): AppEncoded =>
  ingestApp([
    sentryReceiver('ingest-errors', {
      auth: { type: 'projectKey', table: 'apps', keyField: 'ingest_key', ...auth },
    }),
  ])

/** The receiver `ingest-errors` declared with an arbitrary trigger, valid or not. */
const receiverWithTrigger = (trigger: Record<string, unknown>): AppEncoded =>
  ingestApp([
    {
      name: 'ingest-errors',
      trigger,
      actions: [storeAs('ingest-errors')],
    } as unknown as Automation,
  ])

/** A warning a Python service reports: a date-string timestamp, tag pairs, an absolute path. */
const pythonWarning = (eventId: string): Record<string, unknown> => ({
  event_id: eventId,
  timestamp: '2026-10-09T08:15:42.123Z',
  platform: 'python',
  level: 'warning',
  release: 'billing@2.4.0',
  environment: 'production',
  server_name: 'billing-worker-2',
  exception: {
    values: [
      {
        type: 'ValueError',
        value: "invalid literal for int() with base 10: 'abc'",
        stacktrace: {
          frames: [
            {
              filename: '/srv/billing/src/billing/charge.py',
              function: 'charge',
              lineno: 42,
              in_app: true,
            },
          ],
        },
      },
    ],
  },
  tags: [['region', 'eu-west']],
})

/** A transaction a Node service reports for a checkout. */
const checkoutTransaction = (eventId: string): Record<string, unknown> => ({
  event_id: eventId,
  type: 'transaction',
  transaction: 'POST /checkout',
  start_timestamp: 1_791_533_742.1,
  timestamp: 1_791_533_742.284,
  platform: 'node',
  release: 'shop@5.1.0',
  environment: 'production',
  contexts: {
    trace: {
      trace_id: '4bf92f3577b34da6a3ce929d0e0e4736',
      span_id: '00f067aa0ba902b7',
      op: 'http.server',
      status: 'ok',
    },
  },
  spans: [
    {
      span_id: 'b7ad6b7169203331',
      op: 'db.query',
      description: 'INSERT INTO orders',
      start_timestamp: 1_791_533_742.12,
      timestamp: 1_791_533_742.2,
      status: 'ok',
      data: {},
    },
  ],
  tags: { 'http.status_code': '201' },
  measurements: { 'db.queries': { value: 4, unit: 'none' } },
})

/** The origin of the receiver this test booted, for clients outside Playwright. */
const originOf = async (request: APIRequestContext): Promise<string> =>
  new URL((await request.get('/api/health')).url()).origin

/** A DSN pointing a Sovrium emitter at the receiver, for one sender row. */
const dsnFor = (origin: string, key: string, projectId: string): string =>
  `http://${key}@${new URL(origin).host}/${projectId}`

/** A port nothing listens on, so a server can be told its own address before it boots. */
const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      probe.close(() => resolve(port))
    })
  })

const ISO_8601 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/

/**
 * The server file that holds the `/test/error` route, named relative to the
 * source root: the server's developer route module. The pattern names that one
 * file, so a later move of the route fails here loudly rather than passing on a
 * stale directory.
 */
const TEST_ERROR_ROUTE_FILE = /^src\/presentation\/api\/server\/developer-routes\.ts$/
const TEST_ERROR_ROUTE_CULPRIT = /^src\/presentation\/api\/server\/developer-routes\.ts\b/

/** `sovrium validate` on a config, answering its exit code and combined output. */
const validateConfig = async (
  app: AppEncoded
): Promise<{ readonly exitCode: number | null; readonly output: string }> => {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    const result = await captureCliCommand('validate', [configPath])
    return { exitCode: result.exitCode, output: `${result.stdout}\n${result.stderr}` }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** An error reported with the list of orders the sender was reading. */
const warningWithOrders = (eventId: string, orders: readonly unknown[]) =>
  eventEnvelope({ ...pythonWarning(eventId), extra: { orders } })

test.describe('US-AUTOMATIONS-TRIGGERS-WEBHOOK-TELEMETRY: Receive errors, transactions and logs from any Sentry or OpenTelemetry client', () => {
  // ==========================================================================
  // @spec tests - one per acceptance criterion
  // ==========================================================================

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-001: an error reported by a Sentry-compatible client starts the automation with the normalised event, no raw body beside it, and the project that sent it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      test.setTimeout(90_000)

      // GIVEN: A receiver for errors, and one sender row for the app "Atelier Marceau"
      await startServerWithSchema(ingestApp([sentryReceiver('ingest-errors')]))
      const projectId = await seedProject(executeQuery, 'Atelier Marceau', ATELIER_KEY, 'atelier')

      // AND: A second, real Sovrium server whose SENTRY_DSN points at the receiver
      const origin = await originOf(request)
      const configPath = await createTempConfigFile(JSON.stringify({ name: 'hello-world' }), 'json')
      const emitter = await startTelemetryServer(configPath, {
        env: { SENTRY_DSN: dsnFor(origin, ATELIER_KEY, projectId), SENTRY_ENVIRONMENT: 'staging' },
      })
      try {
        // WHEN: That server throws an unhandled error
        await fetch(`${emitter.url}/test/error`)

        // THEN: The receiver ran once, for an event, attributed to the sender's row
        const rows = await rowsOnceAtLeast(executeQuery, 1, 30_000)
        expect(rows).toHaveLength(1)
        const [row] = rows
        expect(row?.source).toBe('ingest-errors')
        expect(row?.kind).toBe('event')
        expect(row?.title).toBe('Error: Test error')
        expect(row?.project_id).toBe(projectId)

        // AND: trigger.data is the normalised event: level, ISO time, release,
        // environment, host, the scrubbed request, and the chain with its frames
        const event = row?.payload ?? {}
        expect(event['level']).toBe('error')
        expect(String(event['timestamp'])).toMatch(ISO_8601)
        expect(String(event['release'])).toMatch(/^sovrium@\d+\.\d+\.\d+/)
        expect(event['environment']).toBe('staging')
        expect(String(event['server_name'])).not.toBe('')
        expect(String((event['request'] as Record<string, unknown>)['url'])).toMatch(
          /\/test\/error$/
        )
        const chain = event['exception'] as ReadonlyArray<{
          readonly type: string
          readonly value: string
          readonly frames: ReadonlyArray<{ readonly filename?: string; readonly in_app?: boolean }>
        }>
        const outermost = chain.at(-1)
        expect(outermost?.type).toBe('Error')
        expect(outermost?.value).toBe('Test error')

        // AND: Application frames name the file relative to the source root, so
        // two hosts reporting the same line agree; no host path survives
        const throwingFrame = outermost?.frames.find(
          (frame) => String(frame.filename).match(TEST_ERROR_ROUTE_FILE) !== null
        )
        expect(throwingFrame?.in_app).toBe(true)
        expect(JSON.stringify(chain)).not.toContain(process.cwd())
        expect(String(event['culprit'])).toMatch(TEST_ERROR_ROUTE_CULPRIT)

        // AND: The normalised event is the whole of trigger.data: a protocol run has no
        // raw `body` key, so the item is not held twice
        expect(event).not.toHaveProperty('body')
      } finally {
        await emitter.stop()
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-002: a sampled transaction starts the automation with its name, status, duration, query count and trace ids',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      test.setTimeout(90_000)

      // GIVEN: A receiver for transactions only
      await startServerWithSchema(
        ingestApp([sentryReceiver('ingest-performance', { items: ['transaction'] })])
      )
      const projectId = await seedProject(executeQuery, 'Atelier Marceau', ATELIER_KEY, 'atelier')

      // AND: A real Sovrium server sampling every request, with a public table
      const origin = await originOf(request)
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'hello-world',
          tables: [
            {
              id: 1,
              name: 'products',
              permissions: { read: 'all' },
              fields: [{ id: 1, name: 'label', type: 'single-line-text' }],
            },
          ],
        }),
        'json'
      )
      const emitter = await startTelemetryServer(configPath, {
        env: {
          SENTRY_DSN: dsnFor(origin, ATELIER_KEY, projectId),
          SENTRY_TRACES_SAMPLE_RATE: '1',
        },
      })
      try {
        // WHEN: A client lists that table's records
        const listing = await fetch(`${emitter.url}/api/tables/1/records`)
        expect(listing.status).toBe(200)

        // THEN: A transaction for the templated records route reached the receiver
        await expect
          .poll(
            async () =>
              (await storedRows(executeQuery)).filter((row) =>
                /^GET \/api\/tables\/:[A-Za-z]+\/records$/.test(row.title)
              ).length,
            { timeout: 30_000 }
          )
          .toBe(1)
        const row = (await storedRows(executeQuery)).find((candidate) =>
          /^GET \/api\/tables\/:[A-Za-z]+\/records$/.test(candidate.title)
        )
        expect(row?.kind).toBe('transaction')
        expect(row?.project_id).toBe(projectId)

        // AND: trigger.data carries what a performance view groups and sorts on
        const tx = row?.payload ?? {}
        expect(tx['op']).toBe('http.server')
        expect(tx['status']).toBe('ok')
        expect(tx['http_status']).toBe(200)
        expect(typeof tx['duration_ms']).toBe('number')
        expect(Number(tx['duration_ms'])).toBeGreaterThanOrEqual(0)
        expect(Number(tx['db_queries'])).toBeGreaterThanOrEqual(1)
        expect(String(tx['trace_id'])).toMatch(/^[0-9a-f]{32}$/)
        expect(String(tx['span_id'])).toMatch(/^[0-9a-f]{16}$/)
        expect(String(tx['start'])).toMatch(ISO_8601)
        expect(String(tx['end'])).toMatch(ISO_8601)
        expect(Date.parse(String(tx['end']))).toBeGreaterThanOrEqual(
          Date.parse(String(tx['start']))
        )
        expect(Array.isArray(tx['spans'])).toBe(true)

        // AND: No event row — this automation's items leave events out
        expect(
          (await storedRows(executeQuery)).every((stored) => stored.kind === 'transaction')
        ).toBe(true)
      } finally {
        await emitter.stop()
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-003: an envelope is accepted with and without the trailing slash, with and without item lengths, and items that are not events or transactions are skipped',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: A receiver for every Sentry item, and one sender
      await startServerWithSchema(ingestApp([sentryReceiver('ingest-all')]))
      const projectId = await seedProject(executeQuery, 'Atelier Marceau', ATELIER_KEY, 'atelier')

      // WHEN: An event arrives at the slash form, framed without item lengths
      const plain = await postEnvelope(
        request,
        projectId,
        eventEnvelope(pythonWarning('a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1')),
        sentryAuth(ATELIER_KEY)
      )

      // AND: Another arrives at the slashless form, framed WITH byte lengths, after
      // an attachment whose payload holds newlines and multi-byte characters, and
      // beside a client report — a line-splitting reader would misframe it
      const attachment = 'Checkout log\ncafé ☕ paid 18,90 €\nend\n'
      const event = JSON.stringify(pythonWarning('b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2'))
      const report = JSON.stringify({ timestamp: 1_791_533_742, discarded_events: [] })
      const framed = [
        JSON.stringify({ event_id: 'b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2' }),
        JSON.stringify({
          type: 'attachment',
          length: Buffer.byteLength(attachment),
          filename: 'checkout.log',
          content_type: 'text/plain',
        }),
        attachment,
        JSON.stringify({ type: 'event', length: Buffer.byteLength(event) }),
        event,
        JSON.stringify({ type: 'client_report', length: Buffer.byteLength(report) }),
        report,
      ].join('\n')
      const lengthed = await postEnvelopeTo(
        request,
        `/api/${projectId}/envelope`,
        framed,
        sentryAuth(ATELIER_KEY)
      )

      // THEN: Both are answered 200 with an empty JSON object
      expect(plain.status()).toBe(200)
      expect(await plain.json()).toEqual({})
      expect(lengthed.status()).toBe(200)
      expect(await lengthed.json()).toEqual({})

      // AND: Exactly the two events started a run; the attachment and the
      // client report started none
      const rows = await rowsOnceAtLeast(executeQuery, 2)
      expect(rows.map((row) => row.payload['event_id']).toSorted()).toEqual([
        'a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1',
        'b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2',
      ])
      expect(rows.every((row) => row.kind === 'event')).toBe(true)

      // AND: The Python client's own shapes were normalised
      const warning = rows[0]?.payload ?? {}
      expect(warning['level']).toBe('warning')
      expect(warning['timestamp']).toBe('2026-10-09T08:15:42.123Z')
      expect(warning['title']).toBe("ValueError: invalid literal for int() with base 10: 'abc'")
      expect(warning['tags']).toEqual({ region: 'eu-west' })
      expect(
        (
          warning['exception'] as ReadonlyArray<{
            readonly frames: ReadonlyArray<{ filename: string }>
          }>
        )[0]?.frames[0]?.filename
      ).toBe('src/billing/charge.py')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-004: a gzip or deflate envelope is decoded, and an unsupported content encoding is answered 415 with no run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: A receiver and one sender
      await startServerWithSchema(ingestApp([sentryReceiver('ingest-errors')]))
      const projectId = await seedProject(executeQuery, 'Atelier Marceau', ATELIER_KEY, 'atelier')

      // WHEN: An envelope arrives Brotli-compressed, which the receiver does not decode
      const brotli = await postEnvelope(
        request,
        projectId,
        brotliCompressSync(eventEnvelope(pythonWarning('c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3'))),
        { ...sentryAuth(ATELIER_KEY), 'Content-Encoding': 'br' }
      )

      // AND: Two more arrive gzip- and deflate-compressed
      const gzipped = await postEnvelope(
        request,
        projectId,
        gzipSync(eventEnvelope(pythonWarning('d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4'))),
        { ...sentryAuth(ATELIER_KEY), 'Content-Encoding': 'gzip' }
      )
      const deflated = await postEnvelope(
        request,
        projectId,
        deflateSync(eventEnvelope(pythonWarning('e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5'))),
        { ...sentryAuth(ATELIER_KEY), 'Content-Encoding': 'deflate' }
      )

      // THEN: Brotli is refused 415; gzip and deflate are accepted
      expect(brotli.status()).toBe(415)
      expect(gzipped.status()).toBe(200)
      expect(deflated.status()).toBe(200)

      // AND: The two decoded envelopes each ran once, and the refused one never did
      const rows = await rowsOnceAtLeast(executeQuery, 2)
      expect(rows.map((row) => row.payload['event_id']).toSorted()).toEqual([
        'd4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4',
        'e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5',
      ])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-005: a key in the sentry_key query parameter is accepted, and the run names the project by id without ever holding the key',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: A receiver and one sender
      await startServerWithSchema(ingestApp([sentryReceiver('ingest-errors')]))
      const projectId = await seedProject(executeQuery, 'Atelier Marceau', ATELIER_KEY, 'atelier')

      // WHEN: A browser SDK sends its key in the query string, with no auth header
      const response = await request.post(`/api/${projectId}/envelope/?sentry_key=${ATELIER_KEY}`, {
        data: Buffer.from(eventEnvelope(pythonWarning('f6f6f6f6f6f6f6f6f6f6f6f6f6f6f6f6'))),
        headers: ENVELOPE_TYPE,
      })

      // THEN: It is accepted and runs once
      expect(response.status()).toBe(200)
      const [row] = await rowsOnceAtLeast(executeQuery, 1)

      // AND: trigger.project is the row's id and nothing else — no name, no key
      expect(Object.keys(row?.project ?? {})).toEqual(['id'])
      expect(String(row?.project['id'])).toBe(projectId)

      // AND: The key is nowhere in what the run kept: not in trigger.data, not in
      // trigger.project, and not in the run row as a header or query parameter
      expect(JSON.stringify(row)).not.toContain(ATELIER_KEY)
      const { rows: runs } = await executeQuery(
        `SELECT r.trigger_data FROM system.automation_runs r
         JOIN system.automation_definitions d ON d.id = r.automation_id
         WHERE d.name = $1`,
        ['ingest-errors']
      )
      expect(runs).toHaveLength(1)
      expect(JSON.stringify(runs[0]?.['trigger_data'])).not.toContain(ATELIER_KEY)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-006: a missing key, an unknown key and the key of another project are answered the same 401 before the body is read, with no run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: A receiver and two senders
      await startServerWithSchema(ingestApp([sentryReceiver('ingest-errors')]))
      const atelierId = await seedProject(executeQuery, 'Atelier Marceau', ATELIER_KEY, 'atelier')
      await seedProject(executeQuery, 'Lumen Studio', LUMEN_KEY, 'lumen')
      const envelope = eventEnvelope(pythonWarning('0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a'))

      // WHEN: Atelier's path is posted with no key, an unknown key, and Lumen's key
      const noKey = await postEnvelope(request, atelierId, envelope, {})
      const unknownKey = await postEnvelope(request, atelierId, envelope, sentryAuth(UNKNOWN_KEY))
      const otherProject = await postEnvelope(request, atelierId, envelope, sentryAuth(LUMEN_KEY))

      // AND: An unknown key arrives with a body that is not an envelope at all
      const unknownKeyGarbage = await postEnvelope(
        request,
        atelierId,
        'this is not an envelope',
        sentryAuth(UNKNOWN_KEY)
      )

      // THEN: All four are 401 — the garbage body included, so the key was
      // judged before the body was parsed
      const refusals = [noKey, unknownKey, otherProject, unknownKeyGarbage]
      expect(refusals.map((response) => response.status())).toEqual([401, 401, 401, 401])

      // AND: They are indistinguishable, so no answer tells which keys or projects exist
      const bodies = await Promise.all(refusals.map((response) => response.text()))
      expect(new Set(bodies).size).toBe(1)

      // AND: Atelier's own key, sent last, runs — and is the only run
      const accepted = await postEnvelope(
        request,
        atelierId,
        eventEnvelope(pythonWarning('0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b')),
        sentryAuth(ATELIER_KEY)
      )
      expect(accepted.status()).toBe(200)
      const rows = await rowsOnceAtLeast(executeQuery, 1)
      expect(rows.map((row) => row.payload['event_id'])).toEqual([
        '0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b',
      ])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-007: with a valid key, a malformed envelope or one repeating an event or a transaction is answered 400 and a body over the API limit 413, with no run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: A receiver on an instance whose API body limit is 64 KiB
      await startServerWithSchema(ingestApp([sentryReceiver('ingest-errors')]), {
        env: { API_BODY_LIMIT_BYTES: String(64 * 1024) },
      })
      const projectId = await seedProject(executeQuery, 'Atelier Marceau', ATELIER_KEY, 'atelier')

      // WHEN: A valid key sends a body that is not an envelope
      const malformed = await postEnvelope(
        request,
        projectId,
        'this is not an envelope\n{"type":"event"}\n{not json',
        sentryAuth(ATELIER_KEY)
      )

      // AND: A valid key sends a well-formed envelope of about 100 KiB
      const oversized = await postEnvelope(
        request,
        projectId,
        eventEnvelope({
          ...pythonWarning('1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c'),
          extra: { dump: 'x'.repeat(100 * 1024) },
        }),
        sentryAuth(ATELIER_KEY)
      )

      // AND: A valid key sends envelopes repeating an event, then a transaction —
      // the Sentry protocol allows one of each, and each item would start a run
      const twoEvents = await postEnvelope(
        request,
        projectId,
        ndjson([
          { event_id: '1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e' },
          { type: 'event' },
          pythonWarning('1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e'),
          { type: 'event' },
          pythonWarning('1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f'),
        ]),
        sentryAuth(ATELIER_KEY)
      )
      const twoTransactions = await postEnvelope(
        request,
        projectId,
        ndjson([
          { event_id: '2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e' },
          { type: 'transaction' },
          checkoutTransaction('2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e'),
          { type: 'transaction' },
          checkoutTransaction('2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f'),
        ]),
        sentryAuth(ATELIER_KEY)
      )

      // THEN: 400 for the malformed body and both repeating envelopes, 413 for the oversized one
      expect(malformed.status()).toBe(400)
      expect(oversized.status()).toBe(413)
      expect(twoEvents.status()).toBe(400)
      expect(twoTransactions.status()).toBe(400)

      // AND: Neither ran: a small valid envelope sent afterwards is the only row
      const accepted = await postEnvelope(
        request,
        projectId,
        eventEnvelope(pythonWarning('1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d')),
        sentryAuth(ATELIER_KEY)
      )
      expect(accepted.status()).toBe(200)
      const rows = await rowsOnceAtLeast(executeQuery, 1)
      expect(rows.map((row) => row.payload['event_id'])).toEqual([
        '1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d',
      ])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-008: with projectField, the project segment of the path is matched against that field rather than the row id',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: A receiver whose project segment is the sender's slug
      await startServerWithSchema(
        ingestApp([
          sentryReceiver('ingest-errors', {
            auth: {
              type: 'projectKey',
              table: 'apps',
              keyField: 'ingest_key',
              projectField: 'slug',
            },
          }),
        ])
      )
      const projectId = await seedProject(
        executeQuery,
        'Atelier Marceau',
        ATELIER_KEY,
        'atelier-marceau'
      )

      // WHEN: The right key is posted at the row id, then at the slug
      const byId = await postEnvelope(
        request,
        projectId,
        eventEnvelope(pythonWarning('2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e')),
        sentryAuth(ATELIER_KEY)
      )
      const bySlug = await postEnvelope(
        request,
        'atelier-marceau',
        eventEnvelope(pythonWarning('2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f')),
        sentryAuth(ATELIER_KEY)
      )

      // THEN: The id no longer names the project; the slug does
      expect(byId.status()).toBe(401)
      expect(bySlug.status()).toBe(200)

      // AND: The run names the row by id and by the matched slug
      const rows = await rowsOnceAtLeast(executeQuery, 1)
      expect(rows.map((row) => row.payload['event_id'])).toEqual([
        '2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f',
      ])
      expect(String(rows[0]?.project['id'])).toBe(projectId)
      expect(rows[0]?.project['slug']).toBe('atelier-marceau')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-009: every automation declaring the protocol runs for an item, except one whose items leaves that kind out',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: Three receivers: errors only, everything, transactions only
      await startServerWithSchema(
        ingestApp([
          sentryReceiver('ingest-errors', { items: ['event'] }),
          sentryReceiver('ingest-everything'),
          sentryReceiver('ingest-performance', { items: ['transaction'] }),
        ])
      )
      const projectId = await seedProject(executeQuery, 'Atelier Marceau', ATELIER_KEY, 'atelier')

      // WHEN: One envelope carries an event and a transaction
      const response = await postEnvelope(
        request,
        projectId,
        ndjson([
          { event_id: '3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a' },
          { type: 'event' },
          pythonWarning('3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a'),
          { type: 'transaction' },
          checkoutTransaction('3b3b3b3b3b3b3b3b3b3b3b3b3b3b3b3b'),
        ]),
        sentryAuth(ATELIER_KEY)
      )
      expect(response.status()).toBe(200)

      // THEN: Four runs: the event for two receivers, the transaction for two
      const rows = await rowsOnceAtLeast(executeQuery, 4)
      expect(rows).toHaveLength(4)
      const runsOf = (source: string) =>
        rows
          .filter((row) => row.source === source)
          .map((row) => row.kind)
          .toSorted()
      expect(runsOf('ingest-errors')).toEqual(['event'])
      expect(runsOf('ingest-everything')).toEqual(['event', 'transaction'])
      expect(runsOf('ingest-performance')).toEqual(['transaction'])

      // AND: The transaction is normalised the same way an emitter's is
      const tx = rows.find((row) => row.source === 'ingest-performance')?.payload ?? {}
      expect(tx['name']).toBe('POST /checkout')
      expect(tx['http_status']).toBe(201)
      expect(tx['db_queries']).toBe(4)
      expect(tx['duration_ms']).toBeCloseTo(184, 0)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-010: the client is answered before the automation finishes',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: A receiver whose run waits three seconds before storing anything
      await startServerWithSchema(
        ingestApp([
          {
            ...sentryReceiver('ingest-slowly'),
            actions: [
              { name: 'settle', type: 'delay', operator: 'wait', props: { duration: '3s' } },
              storeAs('ingest-slowly'),
            ],
          },
        ])
      )
      const projectId = await seedProject(executeQuery, 'Atelier Marceau', ATELIER_KEY, 'atelier')

      // WHEN: A client reports an event
      const startedAt = Date.now()
      const response = await postEnvelope(
        request,
        projectId,
        eventEnvelope(pythonWarning('4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c')),
        sentryAuth(ATELIER_KEY)
      )
      const answeredIn = Date.now() - startedAt

      // THEN: It is answered well before the run's three-second wait is over
      expect(response.status()).toBe(200)
      expect(answeredIn).toBeLessThan(1500)
      expect(await storedRows(executeQuery)).toHaveLength(0)

      // AND: The run still completes afterwards
      const rows = await rowsOnceAtLeast(executeQuery, 1)
      expect(rows[0]?.payload['event_id']).toBe('4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-011: logs exported by an OpenTelemetry client with a bearer key start one run holding every record of the batch, normalised',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      test.setTimeout(90_000)

      // GIVEN: A logs receiver writing each record to `logs`, and one sender
      await startServerWithSchema(ingestApp([otlpReceiver('ingest-logs')]))
      await seedProject(executeQuery, 'Atelier Marceau', ATELIER_KEY, 'atelier')

      // WHEN: An exporter posts one batch of three records across two scopes,
      // one with a severity number only, its times as nanosecond strings
      const batch = {
        resourceLogs: [
          {
            resource: {
              attributes: [
                { key: 'service.name', value: { stringValue: 'billing' } },
                { key: 'deployment.environment', value: { stringValue: 'production' } },
              ],
            },
            scopeLogs: [
              {
                scope: { name: 'billing.charge' },
                logRecords: [
                  {
                    timeUnixNano: '1791533742123000000',
                    severityText: 'ERROR',
                    body: { stringValue: 'Card declined for invoice INV-2026-0412' },
                    attributes: [{ key: 'invoice', value: { stringValue: 'INV-2026-0412' } }],
                    traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
                    spanId: '00f067aa0ba902b7',
                  },
                  {
                    timeUnixNano: '1791533742456000000',
                    severityNumber: 13,
                    body: { stringValue: 'Retrying charge in 30 s' },
                  },
                ],
              },
              {
                scope: { name: 'billing.mailer' },
                logRecords: [
                  {
                    timeUnixNano: '1791533743000000000',
                    severityText: 'info',
                    body: { stringValue: 'Dunning email queued' },
                  },
                ],
              },
            ],
          },
        ],
      }
      const response = await request.post('/v1/logs', {
        data: batch,
        headers: { Authorization: `Bearer ${ATELIER_KEY}` },
      })

      // THEN: Answered 200 with an empty object, the OTLP success answer
      expect(response.status()).toBe(200)
      expect(await response.json()).toEqual({})

      // AND: One run wrote all three records, normalised
      const logsOf = async () =>
        (
          await executeQuery(
            'SELECT time, severity, body, service, environment, trace_id, attributes FROM logs ORDER BY time'
          )
        ).rows
      await expect.poll(async () => (await logsOf()).length, { timeout: 15_000 }).toBe(3)
      const logs = await logsOf()
      expect(logs.map((log) => log['severity'])).toEqual(['ERROR', 'WARN', 'INFO'])
      expect(logs.map((log) => log['body'])).toEqual([
        'Card declined for invoice INV-2026-0412',
        'Retrying charge in 30 s',
        'Dunning email queued',
      ])
      expect(new Date(logs[0]?.['time'] as Date | string).toISOString()).toBe(
        '2026-10-09T08:15:42.123Z'
      )
      expect(logs.every((log) => log['service'] === 'billing')).toBe(true)
      expect(logs.every((log) => log['environment'] === 'production')).toBe(true)
      expect(logs[0]?.['trace_id']).toBe('4bf92f3577b34da6a3ce929d0e0e4736')
      expect(asObject(logs[0]?.['attributes'])).toEqual({ invoice: 'INV-2026-0412' })
      const { rows: runs } = await executeQuery(
        `SELECT r.id FROM system.automation_runs r
         JOIN system.automation_definitions d ON d.id = r.automation_id
         WHERE d.name = $1`,
        ['ingest-logs']
      )
      expect(runs).toHaveLength(1)

      // AND: A real Sovrium server exporting its logs with that key lands its
      // error line, under its own service name and environment
      const origin = await originOf(request)
      const configPath = await createTempConfigFile(JSON.stringify({ name: 'hello-world' }), 'json')
      const emitter = await startTelemetryServer(configPath, {
        env: {
          OTEL_EXPORTER_OTLP_ENDPOINT: origin,
          OTEL_EXPORTER_OTLP_HEADERS: `Authorization=Bearer ${ATELIER_KEY}`,
          SENTRY_ENVIRONMENT: 'staging',
        },
      })
      try {
        await fetch(`${emitter.url}/test/error`)
        await expect
          .poll(
            async () =>
              (await logsOf()).filter(
                (log) => log['service'] === 'hello-world' && log['severity'] === 'ERROR'
              ).length,
            { timeout: 30_000 }
          )
          .toBeGreaterThanOrEqual(1)
        const emitted = (await logsOf()).find((log) => log['service'] === 'hello-world')
        expect(emitted?.['environment']).toBe('staging')
        expect(String(emitted?.['body'])).not.toBe('')
      } finally {
        await emitter.stop()
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-012: an OTLP request without a valid bearer key is answered 401, and traces, metrics and the path of an undeclared protocol answer 404',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: An app that receives OTLP logs and declares no Sentry receiver
      await startServerWithSchema(ingestApp([otlpReceiver('ingest-logs')]))
      const projectId = await seedProject(executeQuery, 'Atelier Marceau', ATELIER_KEY, 'atelier')

      // WHEN: Logs arrive with no key, then with an unknown bearer key
      const noKey = await request.post('/v1/logs', { data: oneLogLine('no key') })
      const wrongKey = await request.post('/v1/logs', {
        data: oneLogLine('wrong key'),
        headers: { Authorization: `Bearer ${UNKNOWN_KEY}` },
      })

      // AND: A valid key posts traces and metrics, and a Sentry envelope
      const auth = { Authorization: `Bearer ${ATELIER_KEY}` }
      const traces = await request.post('/v1/traces', {
        data: { resourceSpans: [] },
        headers: auth,
      })
      const metrics = await request.post('/v1/metrics', {
        data: { resourceMetrics: [] },
        headers: auth,
      })
      const envelope = await postEnvelope(
        request,
        projectId,
        eventEnvelope(pythonWarning('5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d')),
        sentryAuth(ATELIER_KEY)
      )

      // THEN: 401 for the two keyless batches; 404 for what nothing receives
      expect(noKey.status()).toBe(401)
      expect(wrongKey.status()).toBe(401)
      expect(traces.status()).toBe(404)
      expect(metrics.status()).toBe(404)
      expect(envelope.status()).toBe(404)

      // AND: The valid key's own batch, sent last, is the only one stored
      const accepted = await request.post('/v1/logs', {
        data: oneLogLine('valid key'),
        headers: auth,
      })
      expect(accepted.status()).toBe(200)
      await expect
        .poll(async () => (await executeQuery('SELECT body FROM logs')).rows.length, {
          timeout: 15_000,
        })
        .toBe(1)
      const { rows } = await executeQuery('SELECT body FROM logs')
      expect(rows.map((row) => row['body'])).toEqual(['valid key'])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-013: past its budget a project is answered 429 with Retry-After while another project is still accepted, and the per-address API ceiling does not count ingest',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: A receiver allowing 3 requests per minute per project, on an
      // instance whose per-address API ceiling is 3 requests per window
      await startServerWithSchema(
        ingestApp([
          sentryReceiver('ingest-errors', { rateLimit: { maxRequests: 3, windowSeconds: 60 } }),
        ]),
        { env: { API_IP_RATE_LIMIT: '3' } }
      )
      const atelierId = await seedProject(executeQuery, 'Atelier Marceau', ATELIER_KEY, 'atelier')
      const lumenId = await seedProject(executeQuery, 'Lumen Studio', LUMEN_KEY, 'lumen')

      // WHEN: Atelier reports four times from the same address
      const atelierAnswers = []
      for (const eventId of [
        '6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a',
        '6b6b6b6b6b6b6b6b6b6b6b6b6b6b6b6b',
        '6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c',
        '6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d',
      ]) {
        atelierAnswers.push(
          await postEnvelope(
            request,
            atelierId,
            eventEnvelope(pythonWarning(eventId)),
            sentryAuth(ATELIER_KEY)
          )
        )
      }

      // THEN: Its first three are accepted — beyond the address ceiling of 3 —
      // and the fourth is refused with a Retry-After the client can honour
      expect(atelierAnswers.map((answer) => answer.status())).toEqual([200, 200, 200, 429])
      const retryAfter = Number(atelierAnswers[3]?.headers()['retry-after'])
      expect(Number.isInteger(retryAfter)).toBe(true)
      expect(retryAfter).toBeGreaterThanOrEqual(1)
      expect(retryAfter).toBeLessThanOrEqual(60)

      // AND: Lumen, sharing the address, still has its own budget
      const lumen = await postEnvelope(
        request,
        lumenId,
        eventEnvelope(pythonWarning('6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e')),
        sentryAuth(LUMEN_KEY)
      )
      expect(lumen.status()).toBe(200)

      // AND: Five reports later, the address's API budget is untouched by them —
      // the next API call passes — and the ceiling is real: calls past it are refused
      const apiCalls = []
      for (let call = 0; call < 5; call += 1) {
        apiCalls.push((await request.get('/api/automations/runs')).status())
      }
      expect(apiCalls[0]).not.toBe(429)
      expect(apiCalls).toContain(429)

      // AND: Exactly the accepted reports ran
      const rows = await rowsOnceAtLeast(executeQuery, 4)
      expect(rows.map((row) => row.payload['event_id']).toSorted()).toEqual([
        '6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a',
        '6b6b6b6b6b6b6b6b6b6b6b6b6b6b6b6b',
        '6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c',
        '6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e',
      ])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-014: an app reporting to its own receiver stores its error once and no transaction of the ingest route, and the count stays still',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      test.setTimeout(90_000)

      // GIVEN: An app that receives Sentry envelopes AND reports its own errors
      // and every transaction to itself — the receiver is its own DSN
      const port = await freePort()
      await startServerWithSchema(ingestApp([sentryReceiver('ingest-all')]), {
        env: {
          PORT: String(port),
          SENTRY_DSN: `http://${ATELIER_KEY}@127.0.0.1:${port}/1`,
          SENTRY_TRACES_SAMPLE_RATE: '1',
        },
      })
      const projectId = await seedProject(executeQuery, 'Self', ATELIER_KEY, 'self')
      expect(projectId).toBe('1')
      await untilKeyAccepted(request, projectId, ATELIER_KEY)

      // WHEN: It throws once
      await request.get('/test/error')

      // THEN: Its error reaches its own receiver
      await expect
        .poll(
          async () =>
            (await storedRows(executeQuery)).filter(
              (row) => row.kind === 'event' && row.title === 'Error: Test error'
            ).length,
          { timeout: 20_000 }
        )
        .toBe(1)

      // AND: Over the next seconds nothing feeds back: no transaction of the
      // ingest route is ever stored, and the number of rows stops moving
      await new Promise((resolve) => setTimeout(resolve, 3000))
      const settled = await storedRows(executeQuery)
      await new Promise((resolve) => setTimeout(resolve, 2000))
      const later = await storedRows(executeQuery)
      expect(later).toHaveLength(settled.length)
      expect(later.filter((row) => row.title.includes('envelope'))).toEqual([])
      expect(later.filter((row) => row.kind === 'event')).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-015: a failure while serving an ingest request is never reported to the DSN of the app itself, while a failure on another route is',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      test.setTimeout(60_000)

      // GIVEN: A receiver that reports its own errors and transactions to an
      // external collector
      const collector = await createTelemetryCollector()
      try {
        await startServerWithSchema(ingestApp([sentryReceiver('ingest-errors')]), {
          env: { SENTRY_DSN: collector.dsn(1, 'ownkey'), SENTRY_TRACES_SAMPLE_RATE: '1' },
        })
        const projectId = await seedProject(executeQuery, 'Atelier Marceau', ATELIER_KEY, 'atelier')

        // AND: The table holding the senders' keys is gone, so looking a key up fails
        await executeQuery('DROP TABLE apps CASCADE')

        // WHEN: A client reports while the lookup cannot succeed
        const failing = await postEnvelope(
          request,
          projectId,
          eventEnvelope(pythonWarning('7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f')),
          sentryAuth(ATELIER_KEY)
        )
        expect(failing.status()).toBeGreaterThanOrEqual(500)

        // AND: Another route fails afterwards
        await request.get('/test/error')

        // THEN: The other route's failure is reported, with its transaction
        await collector.waitForRequest(
          (req) =>
            req.path === '/api/1/envelope/' &&
            collector
              .parseEnvelope(req.body)
              .items.some(
                (item) =>
                  item.itemHeader['type'] === 'event' &&
                  String(
                    (item.payload['request'] as Record<string, unknown> | undefined)?.['url']
                  ).endsWith('/test/error')
              ),
          15_000
        )
        await new Promise((resolve) => setTimeout(resolve, 2000))

        // AND: Nothing about the ingest request ever was: one event in all, and
        // no transaction of the envelope route
        const items = collector.requests
          .filter((req) => req.path === '/api/1/envelope/')
          .flatMap((req) => collector.parseEnvelope(req.body).items)
        const events = items.filter((item) => item.itemHeader['type'] === 'event')
        expect(events).toHaveLength(1)
        const transactionNames = items
          .filter((item) => item.itemHeader['type'] === 'transaction')
          .map((item) => String(item.payload['transaction']))
        expect(transactionNames).toContain('GET /test/error')
        expect(transactionNames.filter((name) => name.includes('envelope'))).toEqual([])
      } finally {
        await collector.close()
      }
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-016: validate refuses a project key naming a table, a key field or a project field that does not exist',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: A receiver whose project key names the `apps` table correctly

      // WHEN: It is validated as written
      const valid = await validateConfig(keyedReceiverApp({ projectField: 'slug' }))

      // THEN: It passes
      expect(valid.exitCode, valid.output).toBe(0)

      // WHEN: The table, the key field or the project field is misspelt
      const wrongTable = await validateConfig(keyedReceiverApp({ table: 'projects' }))
      const wrongKeyField = await validateConfig(keyedReceiverApp({ keyField: 'dsn_key' }))
      const wrongProjectField = await validateConfig(keyedReceiverApp({ projectField: 'handle' }))

      // THEN: Each is refused, naming the automation and what does not exist
      expect(wrongTable.exitCode).toBe(1)
      expect(wrongTable.output).toMatch(/ingest-errors[\s\S]*table 'projects'/)
      expect(wrongKeyField.exitCode).toBe(1)
      expect(wrongKeyField.output).toMatch(/ingest-errors[\s\S]*'dsn_key'/)
      expect(wrongProjectField.exitCode).toBe(1)
      expect(wrongProjectField.output).toMatch(/ingest-errors[\s\S]*'handle'/)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-017: validate refuses a protocol without a project key, a project key without a protocol, and a protocol beside a property it fixes itself',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: Six receivers, each wrong in one way an operator could write
      const projectKey = { type: 'projectKey', table: 'apps', keyField: 'ingest_key' }
      const cases = [
        {
          trigger: {
            type: 'webhook',
            method: 'POST',
            protocol: 'sentry',
            auth: { type: 'bearer', token: 'secret-token' },
          },
          says: /protocol 'sentry' needs auth type 'projectKey'/,
        },
        {
          trigger: { type: 'webhook', method: 'POST', auth: projectKey },
          says: /'projectKey' needs a 'protocol'/,
        },
        {
          trigger: {
            type: 'webhook',
            method: 'POST',
            auth: { type: 'bearer', token: 'secret-token' },
            rateLimit: { per: 'project', maxRequests: 10, windowSeconds: 60 },
          },
          says: /'per: project' needs auth type 'projectKey'/,
        },
        {
          trigger: {
            type: 'webhook',
            method: 'POST',
            protocol: 'otlp-logs',
            items: ['event'],
            auth: projectKey,
          },
          says: /'items' applies only to protocol 'sentry'/,
        },
        {
          trigger: {
            type: 'webhook',
            method: 'POST',
            protocol: 'sentry',
            auth: projectKey,
            respondImmediately: true,
          },
          says: /'respondImmediately' cannot be set beside protocol 'sentry'/,
        },
        {
          trigger: {
            type: 'webhook',
            method: ['GET', 'POST'],
            protocol: 'sentry',
            auth: projectKey,
          },
          says: /'method' must be POST/,
        },
      ]

      for (const { trigger, says } of cases) {
        // WHEN: The receiver is validated
        const result = await validateConfig(receiverWithTrigger(trigger))

        // THEN: It is refused, naming the automation and the rule
        expect(result.exitCode, result.output).toBe(1)
        expect(result.output).toContain('ingest-errors')
        expect(result.output).toMatch(says)
      }
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-018: past 60 requests a minute with no key or an unknown key, an address is answered 429 for them, while a key the table holds is never counted nor refused by that budget',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: A receiver, Atelier reporting from this address, and Lumen
      // seeded but never heard from
      await startServerWithSchema(ingestApp([sentryReceiver('ingest-errors')]))
      const atelierId = await seedProject(executeQuery, 'Atelier Marceau', ATELIER_KEY, 'atelier')
      const lumenId = await seedProject(executeQuery, 'Lumen Studio', LUMEN_KEY, 'lumen')
      const report = (eventId: string) =>
        postEnvelope(
          request,
          atelierId,
          eventEnvelope(pythonWarning(eventId)),
          sentryAuth(ATELIER_KEY)
        )
      const junk = eventEnvelope(pythonWarning('5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f'))
      expect((await report('5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a')).status()).toBe(200)

      // WHEN: The same address sends 60 requests no key admits — 30 keys
      // nobody holds, each different, as a flood cycling random keys would …
      const refused: number[] = []
      for (let attempt = 0; attempt < 30; attempt += 1) {
        const cycled = `${attempt.toString(16).padStart(2, '0')}${'e'.repeat(30)}`
        refused.push((await postEnvelope(request, atelierId, junk, sentryAuth(cycled))).status())
      }

      // … with one of Atelier's accepted reports in the middle of them …
      const midFlood = await report('5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b')

      // … then 15 with no key and 15 repeating one unknown key, each pair
      // beside Atelier's own key sent to Lumen's path by mistake
      const wrongPath: number[] = []
      for (let attempt = 0; attempt < 15; attempt += 1) {
        refused.push((await postEnvelope(request, atelierId, junk, {})).status())
        refused.push(
          (await postEnvelope(request, atelierId, junk, sentryAuth(UNKNOWN_KEY))).status()
        )
        wrongPath.push(
          (await postEnvelope(request, lumenId, junk, sentryAuth(ATELIER_KEY))).status()
        )
      }

      // THEN: All 60 are the ordinary 401, and so are the 15 wrong-path reports
      // — a key the table holds is refused on another project's path, but not
      // counted; the accepted report in the middle was neither refused nor counted
      expect(refused).toHaveLength(60)
      expect(refused.every((status) => status === 401)).toBe(true)
      expect(wrongPath.every((status) => status === 401)).toBe(true)
      expect(midFlood.status()).toBe(200)

      // WHEN: The address refuses once more, with a fresh unknown key, with no
      // key, and with the key of a sender this server has never accepted
      const freshJunk = await postEnvelope(request, atelierId, junk, sentryAuth('f'.repeat(32)))
      const noKey = await postEnvelope(request, atelierId, junk, {})
      const neverAccepted = await postEnvelope(
        request,
        lumenId,
        eventEnvelope(pythonWarning('5c5c5c5c5c5c5c5c5c5c5c5c5c5c5c5c')),
        sentryAuth(LUMEN_KEY)
      )

      // THEN: Each is answered 429 with a Retry-After a client can honour — the
      // never-accepted key without being looked up, or it would have been 200
      for (const limited of [freshJunk, noKey, neverAccepted]) {
        expect(limited.status()).toBe(429)
        const retryAfter = Number(limited.headers()['retry-after'])
        expect(Number.isInteger(retryAfter)).toBe(true)
        expect(retryAfter).toBeGreaterThanOrEqual(1)
        expect(retryAfter).toBeLessThanOrEqual(60)
      }

      // AND: Atelier, sharing that address, is still accepted — and its key on
      // the wrong path is still the plain 401, never the budget's 429
      expect((await report('5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d')).status()).toBe(200)
      expect((await postEnvelope(request, lumenId, junk, sentryAuth(ATELIER_KEY))).status()).toBe(
        401
      )

      // AND: Exactly Atelier's three reports ran
      const rows = await rowsOnceAtLeast(executeQuery, 3)
      expect(rows.map((row) => row.payload['event_id']).toSorted()).toEqual([
        '5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a',
        '5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b',
        '5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d',
      ])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-019: a request with no key is refused before any database read, and no refusal reads the paused automations, which only an accepted key does',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, executeQuery, request, serverOutput }) => {
      // GIVEN: A receiver and two senders, on a server whose table of paused
      // automations has been moved away — every read of it now fails, is
      // logged, and is treated as « nothing paused »
      await startServerWithSchema(ingestApp([sentryReceiver('ingest-errors')]))
      const atelierId = await seedProject(executeQuery, 'Atelier Marceau', ATELIER_KEY, 'atelier')
      await seedProject(executeQuery, 'Lumen Studio', LUMEN_KEY, 'lumen')
      await executeQuery('ALTER TABLE system.automation_pauses RENAME TO automation_pauses_moved')
      const pauseReads = () => serverOutput().split('failed to read operational pauses').length - 1
      const envelope = eventEnvelope(pythonWarning('7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a'))

      try {
        // WHEN: Atelier's path is posted with no key, an unknown key, and Lumen's key
        const refusals = [
          await postEnvelope(request, atelierId, envelope, {}),
          await postEnvelope(request, atelierId, envelope, sentryAuth(UNKNOWN_KEY)),
          await postEnvelope(request, atelierId, envelope, sentryAuth(LUMEN_KEY)),
        ]
        expect(refusals.map((response) => response.status())).toEqual([401, 401, 401])

        // AND: Atelier's own key then sends a malformed body — accepted at the
        // key, so it reads the paused automations, and refused at the body, so
        // no run reads them again
        const accepted = await postEnvelope(
          request,
          atelierId,
          'this is not an envelope',
          sentryAuth(ATELIER_KEY)
        )
        expect(accepted.status()).toBe(400)

        // THEN: The accepted key's read is the only one logged — the log is in
        // request order, so the refusals sent before it would already show
        await expect.poll(pauseReads, { timeout: 10_000 }).toBeGreaterThanOrEqual(1)
        expect(pauseReads()).toBe(1)
      } finally {
        await executeQuery('ALTER TABLE system.automation_pauses_moved RENAME TO automation_pauses')
      }
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-020: an unknown key is remembered for 30 seconds, so repeating it is refused without reading the key table again',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: A receiver and one sender
      await startServerWithSchema(ingestApp([sentryReceiver('ingest-errors')]))
      const atelierId = await seedProject(executeQuery, 'Atelier Marceau', ATELIER_KEY, 'atelier')
      const envelope = eventEnvelope(pythonWarning('8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a'))

      // WHEN: An unknown key is presented once, and Atelier reports once
      const firstMiss = await postEnvelope(request, atelierId, envelope, sentryAuth(UNKNOWN_KEY))
      const firstReport = await postEnvelope(
        request,
        atelierId,
        eventEnvelope(pythonWarning('8b8b8b8b8b8b8b8b8b8b8b8b8b8b8b8b')),
        sentryAuth(ATELIER_KEY)
      )
      expect(firstMiss.status()).toBe(401)
      expect(firstReport.status()).toBe(200)
      await rowsOnceAtLeast(executeQuery, 1)

      // AND: The key table is moved away, so any further lookup of a key fails
      await executeQuery('ALTER TABLE apps RENAME TO apps_moved')
      try {
        // AND: The same unknown key is presented again, and Atelier reports again
        const repeatedMiss = await postEnvelope(
          request,
          atelierId,
          envelope,
          sentryAuth(UNKNOWN_KEY)
        )
        const secondReport = await postEnvelope(
          request,
          atelierId,
          eventEnvelope(pythonWarning('8c8c8c8c8c8c8c8c8c8c8c8c8c8c8c8c')),
          sentryAuth(ATELIER_KEY)
        )

        // THEN: The repeated unknown key is the same 401, answered from memory
        // — a lookup would have failed on the missing table
        expect(repeatedMiss.status()).toBe(401)
        expect(await repeatedMiss.text()).toBe(await firstMiss.text())

        // AND: Atelier, remembered as found, is still accepted
        expect(secondReport.status()).toBe(200)
      } finally {
        await executeQuery('ALTER TABLE apps_moved RENAME TO apps')
      }

      // AND: Exactly Atelier's two reports ran
      const rows = await rowsOnceAtLeast(executeQuery, 2)
      expect(rows.map((row) => row.payload['event_id']).toSorted()).toEqual([
        '8b8b8b8b8b8b8b8b8b8b8b8b8b8b8b8b',
        '8c8c8c8c8c8c8c8c8c8c8c8c8c8c8c8c',
      ])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-021: an envelope, compressed or not, and a batch of logs made of long lists of objects keyed by high whole numbers alone are answered 413 with no run, while the same list keyed by order numbers is stored',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: A receiver of errors and one of logs, and one sender
      await startServerWithSchema(
        ingestApp([sentryReceiver('ingest-errors'), otlpReceiver('ingest-logs')])
      )
      const projectId = await seedProject(executeQuery, 'Atelier Marceau', ATELIER_KEY, 'atelier')
      const sparse = Array.from({ length: 25_000 }, () => ({ 999: 0 }))
      const byOrder = Array.from({ length: 5000 }, (_, i) => ({ [40_000 + i]: { qty: 2 } }))

      // WHEN: The sender's client reports an error carrying the sparse list,
      // as it is and then compressed
      const plain = await postEnvelope(
        request,
        projectId,
        warningWithOrders('2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a', sparse),
        sentryAuth(ATELIER_KEY)
      )
      const compressed = await postEnvelope(
        request,
        projectId,
        gzipSync(warningWithOrders('2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b', sparse)),
        { ...sentryAuth(ATELIER_KEY), 'Content-Encoding': 'gzip' }
      )

      // AND: Its logs exporter sends a batch carrying the same list
      const logs = await request.post('/v1/logs', {
        data: { resourceLogs: [], orders: sparse },
        headers: { Authorization: `Bearer ${ATELIER_KEY}` },
      })

      // THEN: All three are answered as a body that is too large
      expect([plain.status(), compressed.status(), logs.status()]).toEqual([413, 413, 413])

      // AND: None ran: an error whose list is keyed by order numbers, sent
      // compressed afterwards, is the only row
      const accepted = await postEnvelope(
        request,
        projectId,
        gzipSync(warningWithOrders('2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c', byOrder)),
        { ...sentryAuth(ATELIER_KEY), 'Content-Encoding': 'gzip' }
      )
      expect(accepted.status()).toBe(200)
      const rows = await rowsOnceAtLeast(executeQuery, 1)
      expect(rows.map((row) => row.payload['event_id'])).toEqual([
        '2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c',
      ])
    }
  )

  // ==========================================================================
  // @regression test - one workflow covering every criterion
  // ==========================================================================

  test(
    'APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-REGRESSION: the errors, transactions and logs of a project reach its automations from unmodified clients, keyed, bounded and without feeding back on themselves',
    { tag: ['@regression', '@domain:automations'] },
    async ({ startServerWithSchema, executeQuery, request, serverOutput }) => {
      test.setTimeout(300_000)

      /** The one stored row carrying this event id, once it has landed. */
      const rowsOf = async (eventId: string): Promise<readonly StoredRow[]> => {
        await expect
          .poll(
            async () =>
              (await storedRows(executeQuery)).filter((row) => row.payload['event_id'] === eventId)
                .length,
            { timeout: 15_000 }
          )
          .toBeGreaterThanOrEqual(1)
        return (await storedRows(executeQuery)).filter((row) => row.payload['event_id'] === eventId)
      }

      // ── Story 1: one receiver app for errors, transactions and logs
      {
        const { projectId, lumenId } =
          await test.step('Setup: errors, transactions and logs receivers with a 64 KiB API body limit', async () => {
            await startServerWithSchema(
              ingestApp([
                sentryReceiver('ingest-errors', { items: ['event'] }),
                sentryReceiver('ingest-performance', { items: ['transaction'] }),
                otlpReceiver('ingest-logs'),
              ]),
              { env: { API_BODY_LIMIT_BYTES: String(64 * 1024) } }
            )
            return {
              projectId: await seedProject(executeQuery, 'Atelier Marceau', ATELIER_KEY, 'atelier'),
              lumenId: await seedProject(executeQuery, 'Lumen Studio', LUMEN_KEY, 'lumen'),
            }
          })

        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-001: an emitted error reaches the errors receiver, normalised', async () => {
          const origin = await originOf(request)
          const configPath = await createTempConfigFile(
            JSON.stringify({ name: 'hello-world' }),
            'json'
          )
          const emitter = await startTelemetryServer(configPath, {
            env: {
              SENTRY_DSN: dsnFor(origin, ATELIER_KEY, projectId),
              SENTRY_ENVIRONMENT: 'staging',
            },
          })
          try {
            await fetch(`${emitter.url}/test/error`)
            await expect
              .poll(
                async () =>
                  (await storedRows(executeQuery)).filter(
                    (row) => row.title === 'Error: Test error'
                  ).length,
                { timeout: 30_000 }
              )
              .toBe(1)
            const row = (await storedRows(executeQuery)).find(
              (candidate) => candidate.title === 'Error: Test error'
            )
            expect(row?.source).toBe('ingest-errors')
            expect(row?.project_id).toBe(projectId)
            expect(row?.payload['environment']).toBe('staging')
            expect(String(row?.payload['culprit'])).toMatch(TEST_ERROR_ROUTE_CULPRIT)
            expect(JSON.stringify(row?.payload['exception'])).not.toContain(process.cwd())
            expect(row?.payload).not.toHaveProperty('body')
          } finally {
            await emitter.stop()
            await cleanupTempConfigFile(configPath)
          }
        })

        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-002: an emitted transaction reaches the performance receiver', async () => {
          const origin = await originOf(request)
          const configPath = await createTempConfigFile(
            JSON.stringify({
              name: 'hello-world',
              tables: [
                {
                  id: 1,
                  name: 'products',
                  permissions: { read: 'all' },
                  fields: [{ id: 1, name: 'label', type: 'single-line-text' }],
                },
              ],
            }),
            'json'
          )
          const emitter = await startTelemetryServer(configPath, {
            env: {
              SENTRY_DSN: dsnFor(origin, ATELIER_KEY, projectId),
              SENTRY_TRACES_SAMPLE_RATE: '1',
            },
          })
          try {
            expect((await fetch(`${emitter.url}/api/tables/1/records`)).status).toBe(200)
            const isRecordsRoute = (row: StoredRow) =>
              /^GET \/api\/tables\/:[A-Za-z]+\/records$/.test(row.title)
            await expect
              .poll(async () => (await storedRows(executeQuery)).filter(isRecordsRoute).length, {
                timeout: 30_000,
              })
              .toBeGreaterThanOrEqual(1)
            const tx = (await storedRows(executeQuery)).find(isRecordsRoute)
            expect(tx?.source).toBe('ingest-performance')
            expect(tx?.payload['http_status']).toBe(200)
            expect(Number(tx?.payload['db_queries'])).toBeGreaterThanOrEqual(1)
            expect(String(tx?.payload['trace_id'])).toMatch(/^[0-9a-f]{32}$/)
          } finally {
            await emitter.stop()
            await cleanupTempConfigFile(configPath)
          }
        })

        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-003: both slash forms, with and without item lengths', async () => {
          const plain = await postEnvelope(
            request,
            projectId,
            eventEnvelope(pythonWarning('a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1')),
            sentryAuth(ATELIER_KEY)
          )
          const attachment = 'Checkout log\ncafé ☕ paid 18,90 €\nend\n'
          const event = JSON.stringify(pythonWarning('b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2'))
          const lengthed = await postEnvelopeTo(
            request,
            `/api/${projectId}/envelope`,
            [
              JSON.stringify({ event_id: 'b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2' }),
              JSON.stringify({ type: 'attachment', length: Buffer.byteLength(attachment) }),
              attachment,
              JSON.stringify({ type: 'event', length: Buffer.byteLength(event) }),
              event,
            ].join('\n'),
            sentryAuth(ATELIER_KEY)
          )
          expect(plain.status()).toBe(200)
          expect(await plain.json()).toEqual({})
          expect(lengthed.status()).toBe(200)
          const [warning] = await rowsOf('a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1')
          expect(warning?.payload['level']).toBe('warning')
          expect(warning?.payload['tags']).toEqual({ region: 'eu-west' })
          expect(await rowsOf('b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2')).toHaveLength(1)
        })

        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-004: gzip and deflate decoded, Brotli refused 415', async () => {
          const brotli = await postEnvelope(
            request,
            projectId,
            brotliCompressSync(eventEnvelope(pythonWarning('c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3'))),
            { ...sentryAuth(ATELIER_KEY), 'Content-Encoding': 'br' }
          )
          const gzipped = await postEnvelope(
            request,
            projectId,
            gzipSync(eventEnvelope(pythonWarning('d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4'))),
            { ...sentryAuth(ATELIER_KEY), 'Content-Encoding': 'gzip' }
          )
          const deflated = await postEnvelope(
            request,
            projectId,
            deflateSync(eventEnvelope(pythonWarning('e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5'))),
            { ...sentryAuth(ATELIER_KEY), 'Content-Encoding': 'deflate' }
          )
          expect([brotli.status(), gzipped.status(), deflated.status()]).toEqual([415, 200, 200])
          await rowsOf('d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4')
          await rowsOf('e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5')
          expect(
            (await storedRows(executeQuery)).filter(
              (row) => row.payload['event_id'] === 'c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3'
            )
          ).toEqual([])
        })

        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-005: a query-string key, and a run that never holds it', async () => {
          const response = await request.post(
            `/api/${projectId}/envelope/?sentry_key=${ATELIER_KEY}`,
            {
              data: Buffer.from(eventEnvelope(pythonWarning('f6f6f6f6f6f6f6f6f6f6f6f6f6f6f6f6'))),
              headers: ENVELOPE_TYPE,
            }
          )
          expect(response.status()).toBe(200)
          const [row] = await rowsOf('f6f6f6f6f6f6f6f6f6f6f6f6f6f6f6f6')
          expect(Object.keys(row?.project ?? {})).toEqual(['id'])
          expect(JSON.stringify(row)).not.toContain(ATELIER_KEY)
          const { rows: runs } = await executeQuery(
            'SELECT trigger_data FROM system.automation_runs'
          )
          expect(JSON.stringify(runs)).not.toContain(ATELIER_KEY)
        })

        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-006: missing, unknown and foreign keys get the same 401', async () => {
          const envelope = eventEnvelope(pythonWarning('0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a'))
          const refusals = [
            await postEnvelope(request, projectId, envelope, {}),
            await postEnvelope(request, projectId, envelope, sentryAuth(UNKNOWN_KEY)),
            await postEnvelope(request, projectId, envelope, sentryAuth(LUMEN_KEY)),
            await postEnvelope(
              request,
              projectId,
              'this is not an envelope',
              sentryAuth(UNKNOWN_KEY)
            ),
          ]
          expect(refusals.map((response) => response.status())).toEqual([401, 401, 401, 401])
          const bodies = await Promise.all(refusals.map((response) => response.text()))
          expect(new Set(bodies).size).toBe(1)
          expect(lumenId).not.toBe(projectId)
        })

        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-007: malformed or repeating 400, oversized 413, none runs', async () => {
          const malformed = await postEnvelope(
            request,
            projectId,
            'this is not an envelope\n{"type":"event"}\n{not json',
            sentryAuth(ATELIER_KEY)
          )
          const oversized = await postEnvelope(
            request,
            projectId,
            eventEnvelope({
              ...pythonWarning('1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c'),
              extra: { dump: 'x'.repeat(100 * 1024) },
            }),
            sentryAuth(ATELIER_KEY)
          )
          const twoEvents = await postEnvelope(
            request,
            projectId,
            ndjson([
              { event_id: '1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e' },
              { type: 'event' },
              pythonWarning('1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e'),
              { type: 'event' },
              pythonWarning('1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f'),
            ]),
            sentryAuth(ATELIER_KEY)
          )
          expect(malformed.status()).toBe(400)
          expect(oversized.status()).toBe(413)
          expect(twoEvents.status()).toBe(400)
        })

        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-009: one envelope fans out by item kind', async () => {
          const response = await postEnvelope(
            request,
            projectId,
            ndjson([
              { event_id: '3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a' },
              { type: 'event' },
              pythonWarning('3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a'),
              { type: 'transaction' },
              checkoutTransaction('3b3b3b3b3b3b3b3b3b3b3b3b3b3b3b3b'),
            ]),
            sentryAuth(ATELIER_KEY)
          )
          expect(response.status()).toBe(200)
          const [event] = await rowsOf('3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a')
          const [tx] = await rowsOf('3b3b3b3b3b3b3b3b3b3b3b3b3b3b3b3b')
          expect(event?.source).toBe('ingest-errors')
          expect(tx?.source).toBe('ingest-performance')
          expect(tx?.payload['http_status']).toBe(201)
          expect(tx?.payload['db_queries']).toBe(4)
          expect(
            (await storedRows(executeQuery)).filter(
              (row) => row.payload['event_id'] === '1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c'
            )
          ).toEqual([])
        })

        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-011: an OTLP batch with a bearer key becomes normalised log rows', async () => {
          const response = await request.post('/v1/logs', {
            data: {
              resourceLogs: [
                {
                  resource: {
                    attributes: [
                      { key: 'service.name', value: { stringValue: 'billing' } },
                      { key: 'deployment.environment', value: { stringValue: 'production' } },
                    ],
                  },
                  scopeLogs: [
                    {
                      logRecords: [
                        {
                          timeUnixNano: '1791533742123000000',
                          severityText: 'ERROR',
                          body: { stringValue: 'Card declined for invoice INV-2026-0412' },
                        },
                        {
                          timeUnixNano: '1791533742456000000',
                          severityNumber: 13,
                          body: { stringValue: 'Retrying charge in 30 s' },
                        },
                      ],
                    },
                  ],
                },
              ],
            },
            headers: { Authorization: `Bearer ${ATELIER_KEY}` },
          })
          expect(response.status()).toBe(200)
          expect(await response.json()).toEqual({})
          await expect
            .poll(async () => (await executeQuery('SELECT severity FROM logs')).rows.length, {
              timeout: 15_000,
            })
            .toBe(2)
          const { rows } = await executeQuery(
            'SELECT severity, service, environment FROM logs ORDER BY time'
          )
          expect(rows.map((row) => row['severity'])).toEqual(['ERROR', 'WARN'])
          expect(rows.every((row) => row['service'] === 'billing')).toBe(true)
        })

        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-012: keyless OTLP 401, traces and metrics 404', async () => {
          expect((await request.post('/v1/logs', { data: oneLogLine('no key') })).status()).toBe(
            401
          )
          const auth = { Authorization: `Bearer ${ATELIER_KEY}` }
          expect(
            (
              await request.post('/v1/traces', { data: { resourceSpans: [] }, headers: auth })
            ).status()
          ).toBe(404)
          expect(
            (
              await request.post('/v1/metrics', { data: { resourceMetrics: [] }, headers: auth })
            ).status()
          ).toBe(404)
        })
      }

      // ── Story 2: the project segment matched against a slug
      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-008: a receiver keyed by slug', async () => {
        await startServerWithSchema(
          ingestApp([
            sentryReceiver('ingest-errors', {
              auth: {
                type: 'projectKey',
                table: 'apps',
                keyField: 'ingest_key',
                projectField: 'slug',
              },
            }),
          ]),
          { freshDatabase: true }
        )
        const id = await seedProject(
          executeQuery,
          'Atelier Marceau',
          ATELIER_KEY,
          'atelier-marceau'
        )
        const byId = await postEnvelope(
          request,
          id,
          eventEnvelope(pythonWarning('2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e')),
          sentryAuth(ATELIER_KEY)
        )
        const bySlug = await postEnvelope(
          request,
          'atelier-marceau',
          eventEnvelope(pythonWarning('2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f')),
          sentryAuth(ATELIER_KEY)
        )
        expect([byId.status(), bySlug.status()]).toEqual([401, 200])
        const [row] = await rowsOf('2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f')
        expect(row?.project['slug']).toBe('atelier-marceau')
      })

      // ── Story 3: the answer does not wait for the run
      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-010: answered before a three-second run ends', async () => {
        await startServerWithSchema(
          ingestApp([
            {
              ...sentryReceiver('ingest-slowly'),
              actions: [
                { name: 'settle', type: 'delay', operator: 'wait', props: { duration: '3s' } },
                storeAs('ingest-slowly'),
              ],
            },
          ]),
          { freshDatabase: true }
        )
        const id = await seedProject(executeQuery, 'Atelier Marceau', ATELIER_KEY, 'atelier')
        const startedAt = Date.now()
        const response = await postEnvelope(
          request,
          id,
          eventEnvelope(pythonWarning('4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c')),
          sentryAuth(ATELIER_KEY)
        )
        expect(response.status()).toBe(200)
        expect(Date.now() - startedAt).toBeLessThan(1500)
        await rowsOf('4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c')
      })

      // ── Story 4: per-project budgets outside the address ceiling
      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-013: 429 per project, ceiling untouched', async () => {
        await startServerWithSchema(
          ingestApp([
            sentryReceiver('ingest-errors', { rateLimit: { maxRequests: 3, windowSeconds: 60 } }),
          ]),
          { freshDatabase: true, env: { API_IP_RATE_LIMIT: '3' } }
        )
        const atelierId = await seedProject(executeQuery, 'Atelier Marceau', ATELIER_KEY, 'atelier')
        const lumenId = await seedProject(executeQuery, 'Lumen Studio', LUMEN_KEY, 'lumen')
        const statuses = []
        for (const eventId of [
          '6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a',
          '6b6b6b6b6b6b6b6b6b6b6b6b6b6b6b6b',
          '6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c',
          '6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d',
        ]) {
          const answer = await postEnvelope(
            request,
            atelierId,
            eventEnvelope(pythonWarning(eventId)),
            sentryAuth(ATELIER_KEY)
          )
          statuses.push({ status: answer.status(), retryAfter: answer.headers()['retry-after'] })
        }
        expect(statuses.map((answer) => answer.status)).toEqual([200, 200, 200, 429])
        expect(Number(statuses[3]?.retryAfter)).toBeGreaterThanOrEqual(1)
        const lumen = await postEnvelope(
          request,
          lumenId,
          eventEnvelope(pythonWarning('6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e6e')),
          sentryAuth(LUMEN_KEY)
        )
        expect(lumen.status()).toBe(200)
        const apiCalls = []
        for (let call = 0; call < 5; call += 1) {
          apiCalls.push((await request.get('/api/automations/runs')).status())
        }
        expect(apiCalls[0]).not.toBe(429)
        expect(apiCalls).toContain(429)
      })

      // ── Story 5: an app reporting to itself does not loop
      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-014: self-reporting stores the error once and settles', async () => {
        const port = await freePort()
        await startServerWithSchema(ingestApp([sentryReceiver('ingest-all')]), {
          freshDatabase: true,
          env: {
            PORT: String(port),
            SENTRY_DSN: `http://${ATELIER_KEY}@127.0.0.1:${port}/1`,
            SENTRY_TRACES_SAMPLE_RATE: '1',
          },
        })
        expect(await seedProject(executeQuery, 'Self', ATELIER_KEY, 'self')).toBe('1')
        await untilKeyAccepted(request, '1', ATELIER_KEY)
        await request.get('/test/error')
        await expect
          .poll(
            async () =>
              (await storedRows(executeQuery)).filter((row) => row.title === 'Error: Test error')
                .length,
            { timeout: 20_000 }
          )
          .toBe(1)
        await new Promise((resolve) => setTimeout(resolve, 3000))
        const settled = await storedRows(executeQuery)
        await new Promise((resolve) => setTimeout(resolve, 2000))
        const later = await storedRows(executeQuery)
        expect(later).toHaveLength(settled.length)
        expect(later.filter((row) => row.title.includes('envelope'))).toEqual([])
      })

      // ── Story 6: a failing ingest request is never reported
      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-015: an ingest failure is not reported, another route failure is', async () => {
        const collector = await createTelemetryCollector()
        try {
          await startServerWithSchema(ingestApp([sentryReceiver('ingest-errors')]), {
            freshDatabase: true,
            env: { SENTRY_DSN: collector.dsn(1, 'ownkey'), SENTRY_TRACES_SAMPLE_RATE: '1' },
          })
          const id = await seedProject(executeQuery, 'Atelier Marceau', ATELIER_KEY, 'atelier')
          await executeQuery('DROP TABLE apps CASCADE')
          const failing = await postEnvelope(
            request,
            id,
            eventEnvelope(pythonWarning('7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f')),
            sentryAuth(ATELIER_KEY)
          )
          expect(failing.status()).toBeGreaterThanOrEqual(500)
          await request.get('/test/error')
          await collector.waitForRequest(
            (req) =>
              req.path === '/api/1/envelope/' &&
              collector
                .parseEnvelope(req.body)
                .items.some((item) => item.itemHeader['type'] === 'event'),
            15_000
          )
          await new Promise((resolve) => setTimeout(resolve, 2000))
          const items = collector.requests
            .filter((req) => req.path === '/api/1/envelope/')
            .flatMap((req) => collector.parseEnvelope(req.body).items)
          expect(items.filter((item) => item.itemHeader['type'] === 'event')).toHaveLength(1)
          expect(
            items
              .filter((item) => item.itemHeader['type'] === 'transaction')
              .map((item) => String(item.payload['transaction']))
              .filter((name) => name.includes('envelope'))
          ).toEqual([])
        } finally {
          await collector.close()
        }
      })

      // ── Story 7: load-time refusals (no server)
      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-016: validate refuses a missing table or field', async () => {
        expect((await validateConfig(keyedReceiverApp({ projectField: 'slug' }))).exitCode).toBe(0)
        const wrongTable = await validateConfig(keyedReceiverApp({ table: 'projects' }))
        expect(wrongTable.exitCode).toBe(1)
        expect(wrongTable.output).toMatch(/ingest-errors[\s\S]*table 'projects'/)
        const wrongKeyField = await validateConfig(keyedReceiverApp({ keyField: 'dsn_key' }))
        expect(wrongKeyField.exitCode).toBe(1)
        expect(wrongKeyField.output).toMatch(/'dsn_key'/)
      })

      await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-017: validate refuses a protocol without a project key and a fixed property beside it', async () => {
        const projectKey = { type: 'projectKey', table: 'apps', keyField: 'ingest_key' }
        const bearerProtocol = await validateConfig(
          receiverWithTrigger({
            type: 'webhook',
            method: 'POST',
            protocol: 'sentry',
            auth: { type: 'bearer', token: 'secret-token' },
          })
        )
        expect(bearerProtocol.exitCode).toBe(1)
        expect(bearerProtocol.output).toMatch(/protocol 'sentry' needs auth type 'projectKey'/)
        const fixedResponse = await validateConfig(
          receiverWithTrigger({
            type: 'webhook',
            method: 'POST',
            protocol: 'sentry',
            auth: projectKey,
            respondImmediately: true,
          })
        )
        expect(fixedResponse.exitCode).toBe(1)
        expect(fixedResponse.output).toMatch(/'respondImmediately' cannot be set/)
      })

      // ── Story 8: a flood of refused requests is cheap and bounded
      {
        const { atelierId, ormeId, ormeKey } =
          await test.step('Setup: a receiver, Atelier reporting from this address, Lumen and Orme seeded', async () => {
            await startServerWithSchema(
              ingestApp([sentryReceiver('ingest-errors'), otlpReceiver('ingest-logs')]),
              { freshDatabase: true }
            )
            const atelier = await seedProject(
              executeQuery,
              'Atelier Marceau',
              ATELIER_KEY,
              'atelier'
            )
            await seedProject(executeQuery, 'Lumen Studio', LUMEN_KEY, 'lumen')
            const orme = '4c8a2e6f0b1d4f3a9c7e5b2d8f0a6c1e'
            return {
              atelierId: atelier,
              ormeId: await seedProject(executeQuery, 'Orme Conseil', orme, 'orme'),
              ormeKey: orme,
            }
          })

        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-021: long lists of objects keyed by high numbers alone 413 with no run, the same list keyed by order numbers stored', async () => {
          const sparse = Array.from({ length: 25_000 }, () => ({ 999: 0 }))
          const byOrder = Array.from({ length: 5000 }, (_, i) => ({ [40_000 + i]: { qty: 2 } }))
          const compressed = { ...sentryAuth(ATELIER_KEY), 'Content-Encoding': 'gzip' }
          const refused = [
            await postEnvelope(
              request,
              atelierId,
              warningWithOrders('2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a', sparse),
              sentryAuth(ATELIER_KEY)
            ),
            await postEnvelope(
              request,
              atelierId,
              gzipSync(warningWithOrders('2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b', sparse)),
              compressed
            ),
            await request.post('/v1/logs', {
              data: { resourceLogs: [], orders: sparse },
              headers: { Authorization: `Bearer ${ATELIER_KEY}` },
            }),
          ]
          expect(refused.map((response) => response.status())).toEqual([413, 413, 413])
          const accepted = await postEnvelope(
            request,
            atelierId,
            gzipSync(warningWithOrders('2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c', byOrder)),
            compressed
          )
          expect(accepted.status()).toBe(200)
          await rowsOf('2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c')
          expect(await storedRows(executeQuery)).toHaveLength(1)
          // The steps below count the rows this app stored from an empty table.
          await executeQuery('DELETE FROM telemetry')
        })

        const junk = eventEnvelope(pythonWarning('9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f9f'))
        const report = (eventId: string) =>
          postEnvelope(
            request,
            atelierId,
            eventEnvelope(pythonWarning(eventId)),
            sentryAuth(ATELIER_KEY)
          )
        const pauseReads = () =>
          serverOutput().split('failed to read operational pauses').length - 1
        let refusalsSoFar = 0

        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-REGRESSION-2 + APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-019: refusals never read the paused automations', async () => {
          await executeQuery(
            'ALTER TABLE system.automation_pauses RENAME TO automation_pauses_moved'
          )
          try {
            const refusals = [
              await postEnvelope(request, atelierId, junk, {}),
              await postEnvelope(request, atelierId, junk, sentryAuth(UNKNOWN_KEY)),
              await postEnvelope(request, atelierId, junk, sentryAuth(LUMEN_KEY)),
            ]
            // the wrong-path key is held by the table, so only two count
            refusalsSoFar += 2
            expect(refusals.map((response) => response.status())).toEqual([401, 401, 401])
            const accepted = await postEnvelope(
              request,
              atelierId,
              'this is not an envelope',
              sentryAuth(ATELIER_KEY)
            )
            expect(accepted.status()).toBe(400)
            await expect.poll(pauseReads, { timeout: 10_000 }).toBeGreaterThanOrEqual(1)
            expect(pauseReads()).toBe(1)
          } finally {
            await executeQuery(
              'ALTER TABLE system.automation_pauses_moved RENAME TO automation_pauses'
            )
          }
        })

        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-020: a repeated unknown key is refused from memory', async () => {
          expect((await report('9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a')).status()).toBe(200)
          await rowsOnceAtLeast(executeQuery, 1)
          await executeQuery('ALTER TABLE apps RENAME TO apps_moved')
          try {
            const repeatedMiss = await postEnvelope(
              request,
              atelierId,
              junk,
              sentryAuth(UNKNOWN_KEY)
            )
            refusalsSoFar += 1
            expect(repeatedMiss.status()).toBe(401)
            expect((await report('9b9b9b9b9b9b9b9b9b9b9b9b9b9b9b9b')).status()).toBe(200)
          } finally {
            await executeQuery('ALTER TABLE apps_moved RENAME TO apps')
          }
        })

        await test.step('APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-018: past 60 keyless or unknown-key requests, 429 for them and never for a held key', async () => {
          const refused: number[] = []
          for (let attempt = refusalsSoFar; attempt < 60; attempt += 1) {
            const cycled = `${attempt.toString(16).padStart(2, '0')}${'e'.repeat(30)}`
            refused.push(
              (await postEnvelope(request, atelierId, junk, sentryAuth(cycled))).status()
            )
          }
          expect(refused.every((status) => status === 401)).toBe(true)
          const limited = [
            await postEnvelope(request, atelierId, junk, sentryAuth('f'.repeat(32))),
            await postEnvelope(request, atelierId, junk, {}),
            await postEnvelope(request, ormeId, junk, sentryAuth(ormeKey)),
          ]
          expect(limited.map((response) => response.status())).toEqual([429, 429, 429])
          expect(Number(limited[0]?.headers()['retry-after'])).toBeGreaterThanOrEqual(1)
          expect((await report('9c9c9c9c9c9c9c9c9c9c9c9c9c9c9c9c')).status()).toBe(200)
          const rows = await rowsOnceAtLeast(executeQuery, 3)
          expect(rows.map((row) => row.payload['event_id']).toSorted()).toEqual([
            '9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a',
            '9b9b9b9b9b9b9b9b9b9b9b9b9b9b9b9b',
            '9c9c9c9c9c9c9c9c9c9c9c9c9c9c9c9c',
          ])
        })
      }
    }
  )
})
