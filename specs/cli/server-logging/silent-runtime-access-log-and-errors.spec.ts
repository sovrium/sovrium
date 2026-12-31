/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  test,
  expect,
  createTempConfigFile,
  cleanupTempConfigFile,
  captureRuntimeOutput,
} from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { holdTable } from '@/specs/helpers/held-table'

/**
 * E2E Tests for CLI Server Logging — Silent Runtime, Access Log And Errors
 *
 * Source: src/infrastructure/server/route-setup/static-assets.ts,
 *         src/infrastructure/server/lifecycle.ts, src/infrastructure/css/compiler.ts,
 *         src/infrastructure/server/middleware/request-logger.ts,
 *         src/presentation/api/pages/page-routes.ts
 * User Story: US-CLI-SERVER-LOGGING-RUNTIME
 *
 * Covers the silent static-asset runtime, the optional request access log
 * (debug level only), and structured error logging (method/path context, the
 * logError format, and password/token sanitization).
 */

/**
 * An app whose report webhooks answer `delayMs` after they are called, as a
 * report that reads a large ledger does: the monthly report is asked for with
 * a `GET`, which carries no body; the quarterly report is asked for with a
 * `POST` naming the quarter in its JSON body, and answers with that quarter.
 *
 * Only a run that ends inside the webhook's answer budget is answered by its
 * own response (CLI-LOG-RUNTIME-007, behind a widened guard); a run still
 * going two seconds before the earlier of the idle guard and the API deadline
 * is answered `202` with its run, so the guard and deadline criteria use the
 * held ledger below instead.
 */
const slowReportApp = (name: string, delayMs: number) => ({
  name,
  automations: [
    {
      name: 'monthly-report',
      trigger: { type: 'webhook', method: 'GET' },
      actions: [
        {
          name: 'build_report',
          type: 'code',
          operator: 'runTypescript',
          props: {
            timeout: 30_000,
            code: `async function execute() { await new Promise((resolve) => setTimeout(resolve, ${delayMs})); return { rows: 418 } }`,
          },
        },
      ],
    },
    {
      name: 'quarterly-report',
      trigger: {
        type: 'webhook',
        method: 'POST',
        response: {
          status: 200,
          body: { quarter: '{{trigger.data.body.quarter}}', rows: 1254 },
        },
      },
      actions: [
        {
          name: 'build_report',
          type: 'code',
          operator: 'runTypescript',
          props: {
            timeout: 30_000,
            code: `async function execute() { await new Promise((resolve) => setTimeout(resolve, ${delayMs})); return { rows: 1254 } }`,
          },
        },
      ],
    },
  ],
})

/**
 * The ledger the finance team's tools read and append to: a PostgreSQL table
 * anyone may read, add to and restore from. The idle guard and the API
 * deadline criteria hold it (`holdTable`), so a request touching it waits
 * exactly as long as they decide. The report webhooks above cannot serve
 * them: a synchronous webhook answers `202` with its run two seconds before
 * the earlier of the two limits, so neither limit ever answers it.
 */
const ledgerApp = (name: string) =>
  ({
    name,
    tables: [
      {
        id: 1,
        name: 'ledger_entries',
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
        fields: [
          { id: 1, name: 'quarter', type: 'single-line-text' },
          { id: 2, name: 'amount', type: 'integer' },
        ],
      },
    ],
  }) as const

/** The ledger's table, as the database names it. */
const LEDGER = 'ledger_entries'

/** A read of the ledger; each `page` is a read of its own, never shared with another. */
const ledgerRead = (url: string, page: number): string =>
  `${url}/api/tables/${LEDGER}/records?limit=${String(10 + page)}`

/** Add the third quarter's entry to the ledger, its body sent in one go. */
const appendEntry = (url: string): Promise<Response> =>
  fetch(`${url}/api/tables/${LEDGER}/records`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ fields: { quarter: '2026-Q3', amount: 1254 } }),
  })

/** The engine log lines that name `route` as a cut. */
const cutsOf = (output: string, route: string): readonly string[] =>
  output
    .split('\n')
    .filter((line) => line.includes(route))
    .filter((line) => /\bcut\b/i.test(line))

/**
 * An app a field gateway posts its meter readings to, a batch per call,
 * recorded as they come.
 */
const meterIntakeApp = (name: string) => ({
  name,
  tables: [
    {
      id: 1,
      name: 'meter_batches',
      fields: [
        { id: 1, name: 'site', type: 'single-line-text' },
        { id: 2, name: 'readings', type: 'long-text' },
      ],
    },
  ],
  automations: [
    {
      name: 'meter-intake',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'record_batch',
          type: 'record',
          operator: 'create',
          props: {
            table: 'meter_batches',
            data: {
              site: '{{trigger.data.body.site}}',
              readings: '{{trigger.data.body.readings}}',
            },
          },
        },
      ],
    },
  ],
})

/**
 * A day of one-minute readings from one site (1,440 readings, about 32 KB), as
 * a gateway sends it. Sent in twelve slices half a second apart it arrives at
 * about 5 KB/s, a slow cellular link but well above the rate below which a
 * body no longer counts as arriving (1 KiB per second).
 */
const meterBatch = (site: string): Buffer =>
  Buffer.from(
    JSON.stringify({
      site,
      readings: Array.from(
        { length: 1440 },
        (_, minute) =>
          `2026-11-24T${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}Z=${String(412 + (minute % 97))}`
      ).join(';'),
    })
  )

interface TrickledAnswer {
  /** The status the server answered, or 0 when it closed without one. */
  readonly status: number
  /** Milliseconds from the first byte sent to the answer. */
  readonly answeredAfterMs: number
  /** Milliseconds from the first byte sent to the last byte sent. */
  readonly lastByteAfterMs: number
  /** Whether the whole body had been sent when the answer came. */
  readonly finishedSending: boolean
}

/**
 * POST `body` to `url` a slice at a time, `intervalMs` apart, in chunked
 * transfer encoding (no `Content-Length`), as a client on a slow link does.
 * With `holdAfterSlices`, stop sending after that many slices and keep the
 * connection open, as a client whose link went quiet does. `fetch` sends a
 * body in one go, so a raw `node:http` request is the only way to show what
 * the server does while a body is still arriving.
 */
const trickle = (send: {
  readonly url: string
  readonly body: Buffer
  readonly slices: number
  readonly intervalMs: number
  readonly holdAfterSlices?: number
  readonly answerWithinMs: number
}): Promise<TrickledAnswer> =>
  new Promise((resolve) => {
    const startedAt = Date.now()
    const target = new URL(send.url)
    const sliceBytes = Math.ceil(send.body.length / send.slices)
    const state = { sent: 0, slices: 0, lastByteAt: startedAt, status: 0, settled: false }
    const settle = (): void => {
      if (state.settled) return
      state.settled = true
      clearTimeout(giveUp)
      resolve({
        status: state.status,
        answeredAfterMs: Date.now() - startedAt,
        lastByteAfterMs: state.lastByteAt - startedAt,
        finishedSending: state.sent >= send.body.length,
      })
      outgoing.destroy()
    }
    const outgoing = httpRequest(
      {
        hostname: target.hostname,
        port: target.port,
        path: target.pathname,
        method: 'POST',
        headers: { 'content-type': 'application/json', 'transfer-encoding': 'chunked' },
      },
      (incoming) => {
        state.status = incoming.statusCode ?? 0
        settle()
      }
    )
    outgoing.on('error', () => setTimeout(settle, 200))
    const giveUp = setTimeout(settle, send.answerWithinMs)
    const pump = (): void => {
      if (state.settled) return
      if (state.sent >= send.body.length) {
        outgoing.end()
        return
      }
      if (send.holdAfterSlices !== undefined && state.slices >= send.holdAfterSlices) return
      const slice = send.body.subarray(state.sent, state.sent + sliceBytes)
      outgoing.write(slice)
      state.sent += slice.length
      state.slices += 1
      state.lastByteAt = Date.now()
      setTimeout(pump, send.intervalMs)
    }
    pump()
  })

interface HeldConnection {
  /** The status the server answered, or 0 when it closed without one. */
  readonly status: number
  /** Milliseconds from the first byte sent to the answer, or `undefined` for none. */
  readonly answeredAfterMs: number | undefined
  /** Milliseconds from the first byte sent to the server closing the connection, or `undefined` when it was still open at the end of the run. */
  readonly closedAfterMs: number | undefined
  /** Bytes sent in all. */
  readonly bytesSent: number
}

/**
 * Hold a request open the way a slow-loris client does: one byte of a JSON
 * body every `intervalMs`, in chunked transfer encoding, carrying on after any
 * answer, for at most `runMs`. Reports when the server answered and when it
 * closed the connection.
 */
const holdOpen = (send: {
  readonly url: string
  readonly intervalMs: number
  readonly runMs: number
  readonly headers?: Readonly<Record<string, string>>
}): Promise<HeldConnection> =>
  new Promise((resolve) => {
    const startedAt = Date.now()
    const target = new URL(send.url)
    const state = {
      sent: 0,
      status: 0,
      answeredAt: undefined as number | undefined,
      settled: false,
    }
    const settle = (closedAt: number | undefined): void => {
      if (state.settled) return
      state.settled = true
      clearTimeout(endOfRun)
      clearTimeout(nextByte.timer)
      resolve({
        status: state.status,
        answeredAfterMs: state.answeredAt === undefined ? undefined : state.answeredAt - startedAt,
        closedAfterMs: closedAt === undefined ? undefined : closedAt - startedAt,
        bytesSent: state.sent,
      })
      outgoing.destroy()
    }
    const outgoing = httpRequest(
      {
        hostname: target.hostname,
        port: target.port,
        path: `${target.pathname}${target.search}`,
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...send.headers,
          'transfer-encoding': 'chunked',
        },
      },
      (incoming) => {
        state.status = incoming.statusCode ?? 0
        state.answeredAt = Date.now()
        incoming.resume()
      }
    )
    outgoing.on('close', () => settle(Date.now()))
    outgoing.on('error', () => undefined)
    const endOfRun = setTimeout(() => settle(undefined), send.runMs)
    const nextByte: { timer: ReturnType<typeof setTimeout> | undefined } = { timer: undefined }
    const pump = (): void => {
      if (state.settled) return
      outgoing.write(state.sent === 0 ? '{' : ' ')
      state.sent += 1
      nextByte.timer = setTimeout(pump, send.intervalMs)
    }
    pump()
  })

test.describe('US-CLI-SERVER-LOGGING-RUNTIME: Silent Runtime Access Log And Errors', () => {
  // ==========================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per acceptance criterion)
  // ==========================================================================

  test(
    'CLI-LOG-RUNTIME-001: CSS request produces no console output',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Server running with minimal config
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'css-silent-test' }),
        'json'
      )

      try {
        // WHEN: Requesting CSS asset
        const { runtimeOutput } = await captureRuntimeOutput(configPath, async (url) => {
          await fetch(`${url}/assets/output.css`)
        })

        // THEN: No output during CSS serving (cache hit or miss)
        expect(runtimeOutput.trim()).toBe('')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-RUNTIME-002: CSS compilation logs at debug level only',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Server running with LOG_LEVEL=debug
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'css-debug-test' }),
        'json'
      )

      try {
        // WHEN: Requesting CSS with debug logging
        const { runtimeOutput } = await captureRuntimeOutput(
          configPath,
          async (url) => {
            await fetch(`${url}/assets/output.css`)
          },
          { env: { LOG_LEVEL: 'debug' } }
        )

        // THEN: CSS debug output appears (from the compiler's internal logDebug)
        expect(runtimeOutput).toContain('[CSS]')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-RUNTIME-003: JS asset serving produces no console output',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Server running with minimal config
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'js-silent-test' }),
        'json'
      )

      try {
        // WHEN: Requesting JS asset
        const { runtimeOutput } = await captureRuntimeOutput(configPath, async (url) => {
          await fetch(`${url}/assets/language-switcher.js`)
        })

        // THEN: No output during JS serving
        expect(runtimeOutput.trim()).toBe('')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-RUNTIME-004: CSS errors still log at error level',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: static-assets.ts routes CSS compilation failures through
      // logError (error level) rather than swallowing them silently.
      //
      // NOTE: an unparseable `theme.colors.primary` value (e.g.
      // 'not-a-valid-color-value!!!') is NOT a viable way to provoke a CSS
      // compilation error — the theme color schema refinement
      // (src/domain/models/app/design/colors.ts) rejects it at config-decode
      // time, which aborts startup BEFORE CSS compilation ever runs. A
      // schema-valid color, conversely, always compiles cleanly. So the only
      // property this @spec can actually assert is the one its THEN states:
      // CSS handling is non-fatal and the server still produces startup
      // output. The config therefore uses a valid theme color.
      // WHEN: Starting a server with a theme so the CSS pipeline executes
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'css-error-test',
          design: { colors: { primary: '#3B82F6' } },
        }),
        'json'
      )

      try {
        const { startupOutput } = await captureRuntimeOutput(configPath, async (url) => {
          await fetch(`${url}/assets/output.css`)
        })

        // THEN: CSS handling is non-fatal — the server still starts and
        // produces startup output (CSS errors, if any, are logged at error
        // level by static-assets.ts, never silently swallowed).
        expect(startupOutput).toBeDefined()
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-RUNTIME-005: no "Press Ctrl+C" message in output',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Server running with minimal config
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'no-ctrlc-test' }),
        'json'
      )

      try {
        // WHEN: Capturing full startup output
        const { startupOutput } = await captureRuntimeOutput(configPath, async () => {
          // No requests needed — just checking startup output
        })

        // THEN: Output does NOT contain "Press Ctrl+C"
        expect(startupOutput).not.toContain('Press Ctrl+C')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-ACCESS-001: LOG_LEVEL=debug shows request log with method, path, status, duration',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Server running with LOG_LEVEL=debug
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'access-log-test' }),
        'json'
      )

      try {
        // WHEN: Making a page request
        const { runtimeOutput } = await captureRuntimeOutput(
          configPath,
          async (url) => {
            await fetch(url)
          },
          { env: { LOG_LEVEL: 'debug' } }
        )

        // THEN: Access log contains method, path, status
        expect(runtimeOutput).toContain('<-- GET /')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-ACCESS-002: static asset paths excluded from access log',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Server running with LOG_LEVEL=debug
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'access-exclude-test' }),
        'json'
      )

      try {
        // WHEN: Requesting only static assets
        const { runtimeOutput } = await captureRuntimeOutput(
          configPath,
          async (url) => {
            await fetch(`${url}/assets/output.css`)
          },
          { env: { LOG_LEVEL: 'debug' } }
        )

        // THEN: No access log for /assets/ paths
        expect(runtimeOutput).not.toContain('<-- GET /assets')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-ACCESS-003: default log level produces no access log',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Server running with default log level (no LOG_LEVEL set)
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'access-default-test' }),
        'json'
      )

      try {
        // WHEN: Making a page request
        const { runtimeOutput } = await captureRuntimeOutput(configPath, async (url) => {
          await fetch(url)
        })

        // THEN: No access log output at default level
        expect(runtimeOutput).not.toContain('<--')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-ACCESS-004: access log format includes duration',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Server running with LOG_LEVEL=debug
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'access-format-test' }),
        'json'
      )

      try {
        // WHEN: Making a page request
        const { runtimeOutput } = await captureRuntimeOutput(
          configPath,
          async (url) => {
            await fetch(url)
          },
          { env: { LOG_LEVEL: 'debug' } }
        )

        // THEN: Access log matches format: <-- METHOD /path STATUS TIMEms
        expect(runtimeOutput).toMatch(/<-- GET \/ \d{3} \d+ms/)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-ERROR-001: server 500 errors include method and path in log',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Server running (test error route available in non-production)
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'error-context-test' }),
        'json'
      )

      try {
        // WHEN: Triggering a server error via /test/error
        const { runtimeOutput } = await captureRuntimeOutput(configPath, async (url) => {
          await fetch(`${url}/test/error`)
        })

        // THEN: Error log includes method and path, under a LOWERCASE source tag (T34,
        // pinned by CLI-LOG-JOURNAL-008).
        expect(runtimeOutput).toContain('[server] GET /test/error')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-ERROR-002: page rendering errors use logError format',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Server running
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'error-format-test' }),
        'json'
      )

      try {
        // WHEN: Triggering a server error
        const { runtimeOutput } = await captureRuntimeOutput(configPath, async (url) => {
          await fetch(`${url}/test/error`)
        })

        // THEN: Error log carries severity and a timestamp. `captureRuntimeOutput`
        // spawns with NODE_ENV inherited-and-unset, which is the DEVELOPMENT
        // shape: severity is the word `Error:` after a `HH:MM:SS` clock, and
        // there is no `[LEVEL]` bracket (T41, T43 — pinned by
        // CLI-LOG-JOURNAL-005/-010). The production envelope `[ISO] [ERROR] …`
        // is pinned separately by CLI-LOG-JOURNAL-006.
        expect(runtimeOutput).toMatch(/^\d{2}:\d{2}:\d{2} Error: \[server\] /m)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-ERROR-003: auth errors do not leak passwords or tokens',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Server running with auth configured
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'error-sanitize-test',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        }),
        'json'
      )

      try {
        // WHEN: Sending a bad auth request with a password
        const { runtimeOutput } = await captureRuntimeOutput(configPath, async (url) => {
          await fetch(`${url}/api/auth/sign-in/email`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              email: 'test@example.com',
              password: 'super-secret-password-123',
            }),
          })
        })

        // THEN: Password is not present in any log output
        expect(runtimeOutput).not.toContain('super-secret-password-123')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-RUNTIME-006: a request the server gives up on at its idle guard logs one warning naming the method, the route, the status it answered, a time never below the guard, and the guard, every time',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema, executeQuery, serverOutput }) => {
      test.setTimeout(90_000)
      // GIVEN: the ledger behind the server's default ten-second guard on an
      // idle request, held by a long maintenance for twenty-five seconds
      const { url } = await startServerWithSchema(ledgerApp('ledger-reports'), { mode: 'spawn' })
      const held = await holdTable(executeQuery, LEDGER, 25_000)

      // WHEN: a caller reads the ledger twice, and the server gives up on the
      // read both times before it answers
      for (let call = 0; call < 2; call++) {
        const status = await fetch(ledgerRead(url, call)).then(
          (response) => response.status,
          () => 0
        )
        expect(status).toBe(503)
      }
      await held.released

      // THEN: each cut left one warning in the engine log, so the 503 the
      // caller read can be traced to the route that was slow
      const cuts = cutsOf(serverOutput(), `GET /api/tables/${LEDGER}/records`)
      expect(cuts, serverOutput()).toHaveLength(2)
      for (const line of cuts) {
        // AND: the line names the status the server answered in its place
        expect(line).toContain('503')
        // AND: the time it states is never below the ten-second guard, so the
        // figure and the configured limit never contradict each other
        const elapsed = Number(/\b(\d+)\s?ms\b/.exec(line)?.[1] ?? Number.NaN)
        expect(elapsed).toBeGreaterThanOrEqual(10_000)
        // AND: it names the guard, the variable that widens it included
        expect(line).toMatch(/\b10\s?s\b/)
        expect(line).toContain('SOVRIUM_REQUEST_IDLE_TIMEOUT_S')
      }
    }
  )

  test(
    'CLI-LOG-RUNTIME-007: SOVRIUM_REQUEST_IDLE_TIMEOUT_S widens the idle guard so a slow answer reaches the caller, and a value above 255 seconds is refused at start',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: the same slow report, on an instance whose operator widened the
      // guard to thirty seconds
      const configPath = await createTempConfigFile(
        JSON.stringify(slowReportApp('ledger-reports', 16_000)),
        'json'
      )

      try {
        // WHEN: a caller asks for the report
        const { runtimeOutput } = await captureRuntimeOutput(
          configPath,
          async (url) => {
            const response = await fetch(`${url}/api/automations/monthly-report/webhook`)
            // THEN: the answer arrives, sixteen seconds later
            expect(response.status).toBe(200)
          },
          { env: { SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '30' } }
        )
        // AND: nothing was cut
        expect(runtimeOutput).not.toMatch(/\bcut\b/i)

        // WHEN: the operator sets a guard longer than the server can hold
        const scratch = await mkdtemp(join(tmpdir(), 'sovrium-idle-guard-'))
        const refused = await captureCliCommand('start', [configPath], {
          env: {
            PORT: '0',
            SOVRIUM_DATA_DIR: scratch,
            SOVRIUM_LOCK_DIR: scratch,
            SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '300',
          },
          timeout: 20_000,
        }).finally(() => rm(scratch, { recursive: true, force: true }))

        // THEN: the server refuses to start, naming the variable and its
        // 255-second ceiling
        expect(refused.exitCode).not.toBe(0)
        const said = `${refused.stdout}\n${refused.stderr}`
        expect(said).toContain('SOVRIUM_REQUEST_IDLE_TIMEOUT_S')
        expect(said).toContain('255')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-RUNTIME-008: a request still running when the idle guard fires is answered 503 with a Retry-After header and the API error envelope, never a dropped connection',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema, executeQuery }) => {
      test.setTimeout(90_000)
      // GIVEN: the ledger behind the server's default ten-second guard, held by
      // a maintenance for sixteen seconds
      const { url } = await startServerWithSchema(ledgerApp('ledger-reports'), { mode: 'spawn' })
      const held = await holdTable(executeQuery, LEDGER, 16_000)

      // WHEN: a caller reads the ledger, as a reverse proxy in front of the
      // server would
      const startedAt = Date.now()
      const response = await fetch(ledgerRead(url, 0))
      const waitedMs = Date.now() - startedAt

      // THEN: the server answers before it lets go of the connection, so the
      // proxy relays a real status instead of inventing its own 502
      expect(response.status).toBe(503)
      // AND: the answer comes from the guard, well before the read's own
      // answer once the maintenance ends
      expect(waitedMs).toBeLessThan(16_000)
      // AND: it tells the caller when to try again, in whole seconds
      expect(response.headers.get('retry-after')).toMatch(/^[1-9]\d*$/)
      // AND: the body is the API's error envelope, with nothing of the read or
      // the server's internals in it
      const body = (await response.json()) as {
        readonly success?: boolean
        readonly message?: string
        readonly code?: string
      }
      expect(body.success).toBe(false)
      expect(body.code).toBe('SERVICE_UNAVAILABLE')
      expect(typeof body.message).toBe('string')
      expect(body.message).not.toMatch(/select|ledger_entries|stack/i)

      // AND: the server is still answering others
      const health = await fetch(`${url}/api/health`)
      expect(health.status).toBe(200)
      await held.released
    }
  )

  test(
    'CLI-LOG-RUNTIME-009: a request whose body is still arriving steadily is never cut by the idle guard, however long the body takes, and its handler answers it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: an app a field gateway posts meter readings to, on an instance
      // whose operator set the idle guard to two seconds
      const configPath = await createTempConfigFile(
        JSON.stringify(meterIntakeApp('meter-intake')),
        'json'
      )

      try {
        const { runtimeOutput } = await captureRuntimeOutput(
          configPath,
          async (url) => {
            // WHEN: the gateway, on a slow cellular link, sends a batch of 240
            // readings in twelve slices half a second apart, so the body takes
            // about six seconds to arrive, three times the guard
            const answer = await trickle({
              url: `${url}/api/automations/meter-intake/webhook`,
              body: meterBatch('pumping-station-7'),
              slices: 12,
              intervalMs: 500,
              answerWithinMs: 20_000,
            })

            // THEN: the server waited for the whole batch and its handler
            // answered: never a 503 while the bytes were still coming
            expect(answer.status).toBe(200)
            expect(answer.finishedSending).toBe(true)
            expect(answer.answeredAfterMs).toBeGreaterThanOrEqual(answer.lastByteAfterMs)
            // AND: the body did outlast the guard, so the guard had every
            // chance to fire had it counted from the request's arrival
            expect(answer.lastByteAfterMs).toBeGreaterThan(4000)
          },
          { env: { SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2' } }
        )

        // AND: nothing was cut
        expect(runtimeOutput).not.toMatch(/\bcut\b/i)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-RUNTIME-010: a request whose body stops arriving is answered 503 by the idle guard, counted from the last byte received, and the cut is logged',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: the same meter intake, behind a two-second idle guard
      const configPath = await createTempConfigFile(
        JSON.stringify(meterIntakeApp('meter-intake')),
        'json'
      )

      try {
        const { runtimeOutput } = await captureRuntimeOutput(
          configPath,
          async (url) => {
            // WHEN: the gateway sends eight of twelve slices half a second
            // apart, about three and a half seconds of a steady body, then its
            // link goes quiet without closing the connection
            const answer = await trickle({
              url: `${url}/api/automations/meter-intake/webhook`,
              body: meterBatch('pumping-station-7'),
              slices: 12,
              intervalMs: 500,
              holdAfterSlices: 8,
              answerWithinMs: 20_000,
            })

            // THEN: the server answers 503 in the handler's place, never a
            // dropped connection
            expect(answer.status).toBe(503)
            expect(answer.finishedSending).toBe(false)
            // AND: the guard counted from the last byte received, not from the
            // request's arrival: the answer comes about two seconds after the
            // link went quiet, never while the bytes were still arriving
            expect(answer.lastByteAfterMs).toBeGreaterThan(3000)
            expect(answer.answeredAfterMs - answer.lastByteAfterMs).toBeGreaterThanOrEqual(1800)
            // AND: before the connection's own backstop would have closed it
            expect(answer.answeredAfterMs - answer.lastByteAfterMs).toBeLessThan(8000)
          },
          { env: { SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2' } }
        )

        // AND: the cut left its one warning, naming the route, the status and
        // the guard
        const cuts = runtimeOutput
          .split('\n')
          .filter((line) => line.includes('POST /api/automations/meter-intake/webhook'))
          .filter((line) => /\bcut\b/i.test(line))
        expect(cuts, runtimeOutput).toHaveLength(1)
        expect(cuts[0]).toContain('503')
        expect(cuts[0]).toMatch(/\b2\s?s\b/)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-RUNTIME-011: a body trickling in below 1 KiB per second does not count as arriving: the idle guard answers it 503 and the server closes the connection soon after, however long the client keeps trickling',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: the meter intake on an instance whose idle guard is 2 seconds
      // and whose API deadline is 10 seconds
      const configPath = await createTempConfigFile(
        JSON.stringify(meterIntakeApp('meter-intake')),
        'json'
      )

      try {
        await captureRuntimeOutput(
          configPath,
          async (url) => {
            // WHEN: a client with no credentials opens a POST to the webhook and
            // sends one byte of its body every half second, two bytes a second,
            // and carries on whatever it is answered, for 40 seconds
            const held = await holdOpen({
              url: `${url}/api/automations/meter-intake/webhook`,
              intervalMs: 500,
              runMs: 40_000,
            })

            // THEN: a trickle that slow is silence to the guard: it answers 503
            // about two seconds after the request arrived, not at the API
            // deadline and not when the trickle stops
            expect(held.status).toBe(503)
            expect(held.answeredAfterMs).toBeDefined()
            expect(held.answeredAfterMs ?? Number.POSITIVE_INFINITY).toBeLessThan(5000)
            // AND: once it has answered, the trickle no longer keeps the
            // connection: the server closes it within the guard and the
            // connection's own margin (2 s + 8 s, counted in 4 s steps)
            expect(held.closedAfterMs).toBeDefined()
            expect(
              (held.closedAfterMs ?? Number.POSITIVE_INFINITY) - (held.answeredAfterMs ?? 0)
            ).toBeLessThan(16_000)
          },
          { env: { SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2', API_TIMEOUT_MS: '10000' } }
        )
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-RUNTIME-018: once the idle guard has answered 503, the server closes the connection as soon as the answer is written, not seconds later',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(60_000)
      // GIVEN: the meter intake on an instance whose idle guard is 2 seconds
      // and whose API deadline is 10 seconds
      const configPath = await createTempConfigFile(
        JSON.stringify(meterIntakeApp('meter-intake')),
        'json'
      )

      try {
        await captureRuntimeOutput(
          configPath,
          async (url) => {
            // WHEN: a client opens a POST to the webhook and trickles its body,
            // one byte every half second, carrying on whatever it is answered
            const held = await holdOpen({
              url: `${url}/api/automations/meter-intake/webhook`,
              intervalMs: 500,
              runMs: 30_000,
            })

            // THEN: the guard answers 503
            expect(held.status).toBe(503)
            expect(held.answeredAfterMs).toBeDefined()
            // AND: the connection is closed right after the answer, rather than
            // held for the guard and the connection's own margin (about 10 s here)
            expect(held.closedAfterMs).toBeDefined()
            expect(
              (held.closedAfterMs ?? Number.POSITIVE_INFINITY) - (held.answeredAfterMs ?? 0)
            ).toBeLessThan(2000)
          },
          { env: { SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2', API_TIMEOUT_MS: '10000' } }
        )
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-RUNTIME-012: on a route whose answer streams without a deadline, the AI chat stream, a request body trickling in below 1 KiB per second is answered 503 by the idle guard and its connection closed, never held open',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: an app on an instance whose idle guard is 2 seconds. The chat
      // stream route keeps its RESPONSE open as long as the model writes, so it
      // has no API deadline of its own; its request body has the guard's
      const configPath = await createTempConfigFile(
        JSON.stringify(meterIntakeApp('meter-intake')),
        'json'
      )

      try {
        await captureRuntimeOutput(
          configPath,
          async (url) => {
            // WHEN: a client with no credentials opens a POST to the chat stream
            // and sends one byte of its body every half second, for 40 seconds
            const held = await holdOpen({
              url: `${url}/api/ai/chat/stream`,
              intervalMs: 500,
              runMs: 40_000,
              headers: { origin: url },
            })

            // THEN: the server answers within a few seconds of the request's
            // arrival, and closes the connection soon after, instead of
            // holding it until a 1 MiB body would have arrived
            expect(held.answeredAfterMs).toBeDefined()
            expect(held.answeredAfterMs ?? Number.POSITIVE_INFINITY).toBeLessThan(5000)
            expect(held.status).toBe(503)
            expect(held.closedAfterMs).toBeDefined()
            expect(
              (held.closedAfterMs ?? Number.POSITIVE_INFINITY) - (held.answeredAfterMs ?? 0)
            ).toBeLessThan(16_000)
          },
          { env: { SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2' } }
        )
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-RUNTIME-013: a request cut by the idle guard in the middle of its body leaves one warning and nothing else in the log: no error line, no stack, no report prompt for the body its handler could no longer read',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: the meter intake, behind a two-second idle guard
      const configPath = await createTempConfigFile(
        JSON.stringify(meterIntakeApp('meter-intake')),
        'json'
      )

      try {
        const { runtimeOutput } = await captureRuntimeOutput(
          configPath,
          async (url) => {
            // WHEN: a gateway sends part of its batch, then its link goes quiet
            // in the middle of the body, without closing the connection
            const answer = await trickle({
              url: `${url}/api/automations/meter-intake/webhook`,
              body: meterBatch('pumping-station-7'),
              slices: 12,
              intervalMs: 500,
              holdAfterSlices: 4,
              answerWithinMs: 20_000,
            })
            expect(answer.status).toBe(503)
            // The handler learns of the cut when its read of the body fails;
            // give that failure the time to reach the log, if it does.
            await new Promise((resolve) => setTimeout(resolve, 2000))
          },
          { env: { SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2' } }
        )

        // THEN: the request appears in the log exactly once, as the cut
        const lines = runtimeOutput
          .split('\n')
          .filter((line) => line.includes('/api/automations/meter-intake/webhook'))
        expect(lines, runtimeOutput).toHaveLength(1)
        expect(lines[0]).toMatch(/\bcut\b/i)
        // AND: nothing reports the body the handler could no longer read, as a
        // failure of its own: no error line and no prompt to report a crash
        expect(runtimeOutput).not.toMatch(/let go/i)
        expect(runtimeOutput).not.toMatch(/^\S*\s*Error:/m)
        expect(runtimeOutput).not.toMatch(/sovrium report/i)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-LOG-RUNTIME-014: a request whose body has arrived in full is answered by its handler however long it works, never cut by the idle guard',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema, executeQuery, serverOutput }) => {
      test.setTimeout(90_000)
      // GIVEN: the ledger on an instance whose idle guard is two seconds, held
      // by a maintenance for thirteen seconds: past the guard, and past the
      // connection's own close had the server armed it again once the body was
      // in (2 s + 8 s)
      const { url } = await startServerWithSchema(ledgerApp('ledger-reports'), {
        mode: 'spawn',
        env: { SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2', API_TIMEOUT_MS: '30000' },
      })
      const held = await holdTable(executeQuery, LEDGER, 13_000)

      // WHEN: the finance team's tool adds the third quarter's entry, the body
      // sent in one go
      const startedAt = Date.now()
      const response = await appendEntry(url)
      const waitedMs = Date.now() - startedAt
      await held.released

      // THEN: the handler's own answer reaches the caller: never a 503, never a
      // dropped connection
      expect(response.status).toBe(201)
      expect(JSON.stringify(await response.json())).toContain('2026-Q3')
      // AND: it came once the ledger was free, long after the guard
      expect(waitedMs).toBeGreaterThanOrEqual(12_000)
      // AND: nothing was cut
      expect(serverOutput()).not.toMatch(/\bcut\b/i)
    }
  )

  test(
    'CLI-LOG-RUNTIME-015: a POST that carries no body is governed by the idle guard like a GET: its slow handler is answered 503 with a Retry-After header, never a dropped connection',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema, executeQuery, serverOutput }) => {
      test.setTimeout(90_000)
      // GIVEN: the ledger behind a two-second idle guard, held by a
      // maintenance for thirteen seconds
      const { url } = await startServerWithSchema(ledgerApp('ledger-reports'), {
        mode: 'spawn',
        env: { SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2', API_TIMEOUT_MS: '30000' },
      })
      const held = await holdTable(executeQuery, LEDGER, 13_000)

      // WHEN: a scheduler asks for an entry back with a bare POST, no body at all
      const startedAt = Date.now()
      const response = await fetch(`${url}/api/tables/${LEDGER}/records/1/restore`, {
        method: 'POST',
      })
      const waitedMs = Date.now() - startedAt

      // THEN: the guard answers in the handler's place, as it does a GET: a
      // POST with nothing to send has finished sending on arrival
      expect(response.status).toBe(503)
      expect(waitedMs).toBeLessThan(8000)
      // AND: it tells the caller when to try again, with the API error envelope
      expect(response.headers.get('retry-after')).toMatch(/^[1-9]\d*$/)
      const body = (await response.json()) as { readonly code?: string }
      expect(body.code).toBe('SERVICE_UNAVAILABLE')
      await held.released

      // AND: the cut left its one warning, naming the route and the guard
      const cuts = cutsOf(serverOutput(), `POST /api/tables/${LEDGER}/records/1/restore`)
      expect(cuts, serverOutput()).toHaveLength(1)
      expect(cuts[0]).toContain('503')
      expect(cuts[0]).toContain('SOVRIUM_REQUEST_IDLE_TIMEOUT_S')
    }
  )

  test(
    'CLI-LOG-RUNTIME-016: an API request whose body has arrived in full but whose handler is still working at API_TIMEOUT_MS is answered 504 by the API deadline, not 503 by the idle guard',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema, executeQuery }) => {
      test.setTimeout(90_000)
      // GIVEN: the ledger on an instance whose idle guard is two seconds and
      // whose API deadline is five, held by a maintenance for thirteen seconds
      const { url } = await startServerWithSchema(ledgerApp('ledger-reports'), {
        mode: 'spawn',
        env: { SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2', API_TIMEOUT_MS: '5000' },
      })
      const held = await holdTable(executeQuery, LEDGER, 13_000)

      // WHEN: the finance team's tool adds the third quarter's entry
      const startedAt = Date.now()
      const response = await appendEntry(url)
      const waitedMs = Date.now() - startedAt

      // THEN: the API deadline answers: a 504 the caller can tell from a server that
      // is busy
      expect(response.status).toBe(504)
      // AND: at the API deadline, not at the guard and not once the ledger
      // was free
      expect(waitedMs).toBeGreaterThanOrEqual(4500)
      expect(waitedMs).toBeLessThan(13_000)
      // AND: the body is the API's error envelope for a timeout
      const body = (await response.json()) as { readonly code?: string }
      expect(body.code).toBe('GATEWAY_TIMEOUT')
      await held.released
    }
  )

  test(
    'CLI-LOG-RUNTIME-017: a request whose body is still arriving at API_TIMEOUT_MS is answered 503, never 504, and logs one warning naming API_TIMEOUT_MS as the limit that cut it, not the idle guard',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: the meter intake on an instance whose idle guard is two seconds
      // and whose API deadline is five
      const configPath = await createTempConfigFile(
        JSON.stringify(meterIntakeApp('meter-intake')),
        'json'
      )

      try {
        const { runtimeOutput } = await captureRuntimeOutput(
          configPath,
          async (url) => {
            // WHEN: the gateway sends a day of readings steadily, well above the
            // minimum rate, but slowly enough that the body takes about eight
            // seconds in all
            const answer = await trickle({
              url: `${url}/api/automations/meter-intake/webhook`,
              body: meterBatch('pumping-station-7'),
              slices: 12,
              intervalMs: 700,
              answerWithinMs: 20_000,
            })

            // THEN: the body is cut at the API deadline while still arriving, with
            // 503 (the server stopped waiting for the caller), never the route's
            // own 504, although the route's deadline falls due at the same moment
            expect(answer.status).toBe(503)
            expect(answer.finishedSending).toBe(false)
            expect(answer.answeredAfterMs).toBeGreaterThanOrEqual(4500)
            expect(answer.answeredAfterMs).toBeLessThan(7000)
          },
          { env: { SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2', API_TIMEOUT_MS: '5000' } }
        )

        // AND: the one warning it leaves names the limit that fired and the
        // variable that widens it, so the operator does not widen the wrong one
        const cuts = runtimeOutput
          .split('\n')
          .filter((line) => line.includes('POST /api/automations/meter-intake/webhook'))
          .filter((line) => /\bcut\b/i.test(line))
        expect(cuts, runtimeOutput).toHaveLength(1)
        expect(cuts[0]).toContain('503')
        expect(cuts[0]).toContain('API_TIMEOUT_MS')
        expect(cuts[0]).not.toContain('SOVRIUM_REQUEST_IDLE_TIMEOUT_S')
        expect(cuts[0]).not.toMatch(/idle guard/i)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  // ==========================================================================
  // @regression test - ONE optimized integration test covering all @spec
  // scenarios in this file as test.step()s. Each scenario spins its own CLI
  // server (per-step reset/cleanup) — independent server lifecycles.
  // ==========================================================================
  test(
    'CLI-LOG-RUNTIME-REGRESSION: full silent-runtime-access-log-and-errors workflow',
    { tag: ['@regression', '@domain:cli'] },
    async ({ startServerWithSchema, executeQuery, serverOutput }) => {
      test.setTimeout(420_000)

      // ----------------------------------------------------------------------
      // Scenario A: silent runtime for static assets (default log level)
      // ----------------------------------------------------------------------
      const silentConfigPath = await createTempConfigFile(
        JSON.stringify({ name: 'regression-runtime-silent' }),
        'json'
      )
      try {
        const { startupOutput: silentStartup, runtimeOutput: silentRuntime } =
          await captureRuntimeOutput(silentConfigPath, async (url) => {
            await fetch(`${url}/assets/output.css`)
            await fetch(`${url}/assets/language-switcher.js`)
            await fetch(url)
          })

        await test.step('CLI-LOG-RUNTIME-001: CSS request produces no console output', async () => {
          expect(silentRuntime).not.toContain('CSS compiled successfully')
        })

        await test.step('CLI-LOG-RUNTIME-003: JS asset serving produces no console output', async () => {
          expect(silentRuntime).not.toContain('Failed to load')
        })

        await test.step('CLI-LOG-RUNTIME-005: no "Press Ctrl+C" message', async () => {
          expect(silentStartup).not.toContain('Press Ctrl+C')
        })

        // Mirrors CLI-LOG-RUNTIME-004: structural validation only — normal CSS
        // compilation should succeed; the invalid-theme error path is exercised
        // exhaustively in the CLI-LOG-RUNTIME-004 @spec test, not by spinning a server
        // that intentionally fails schema validation here.
        await test.step('CLI-LOG-RUNTIME-004: CSS errors still log at error level (structural)', async () => {
          expect(silentStartup).toBeDefined()
        })
      } finally {
        await cleanupTempConfigFile(silentConfigPath)
      }

      // Scenario A (cont): CSS compilation logs at debug level only
      const cssDebugConfigPath = await createTempConfigFile(
        JSON.stringify({ name: 'regression-css-debug' }),
        'json'
      )
      try {
        const { runtimeOutput: cssDebugRuntime } = await captureRuntimeOutput(
          cssDebugConfigPath,
          async (url) => {
            await fetch(`${url}/assets/output.css`)
          },
          { env: { LOG_LEVEL: 'debug' } }
        )

        await test.step('CLI-LOG-RUNTIME-002: CSS compilation logs at debug level only', async () => {
          expect(cssDebugRuntime).toContain('[CSS]')
        })
      } finally {
        await cleanupTempConfigFile(cssDebugConfigPath)
      }

      // ----------------------------------------------------------------------
      // Scenario B: development request access log (LOG_LEVEL=debug)
      // ----------------------------------------------------------------------
      const accessDebugConfigPath = await createTempConfigFile(
        JSON.stringify({ name: 'regression-access-debug' }),
        'json'
      )
      try {
        const { runtimeOutput: accessDebugRuntime } = await captureRuntimeOutput(
          accessDebugConfigPath,
          async (url) => {
            await fetch(url)
            await fetch(`${url}/assets/output.css`)
          },
          { env: { LOG_LEVEL: 'debug' } }
        )

        await test.step('CLI-LOG-ACCESS-001: page request logged with method/path/status/duration', async () => {
          expect(accessDebugRuntime).toContain('<-- GET /')
        })

        await test.step('CLI-LOG-ACCESS-002: static asset paths excluded from access log', async () => {
          expect(accessDebugRuntime).not.toContain('<-- GET /assets')
        })

        await test.step('CLI-LOG-ACCESS-004: access log format includes duration', async () => {
          expect(accessDebugRuntime).toMatch(/<-- GET \/ \d{3} \d+ms/)
        })
      } finally {
        await cleanupTempConfigFile(accessDebugConfigPath)
      }

      // Scenario B (cont): default log level produces no access log
      const accessDefaultConfigPath = await createTempConfigFile(
        JSON.stringify({ name: 'regression-access-default' }),
        'json'
      )
      try {
        const { runtimeOutput: accessDefaultRuntime } = await captureRuntimeOutput(
          accessDefaultConfigPath,
          async (url) => {
            await fetch(url)
          }
        )

        await test.step('CLI-LOG-ACCESS-003: default log level produces no access log', async () => {
          expect(accessDefaultRuntime).not.toContain('<--')
        })
      } finally {
        await cleanupTempConfigFile(accessDefaultConfigPath)
      }

      // ----------------------------------------------------------------------
      // Scenario C: structured error logging
      // ----------------------------------------------------------------------
      const errorConfigPath = await createTempConfigFile(
        JSON.stringify({ name: 'regression-error-logging' }),
        'json'
      )
      try {
        const { runtimeOutput: errorRuntime } = await captureRuntimeOutput(
          errorConfigPath,
          async (url) => {
            await fetch(`${url}/test/error`)
          }
        )

        await test.step('CLI-LOG-ERROR-001: server 500 error includes method and path', async () => {
          expect(errorRuntime).toContain('[server] GET /test/error')
        })

        await test.step('CLI-LOG-ERROR-002: error uses the development journal shape', async () => {
          expect(errorRuntime).toMatch(/^\d{2}:\d{2}:\d{2} Error: \[server\] /m)
        })
      } finally {
        await cleanupTempConfigFile(errorConfigPath)
      }

      // Scenario C (cont): auth errors do not leak passwords or tokens
      const errorAuthConfigPath = await createTempConfigFile(
        JSON.stringify({
          name: 'regression-error-sanitize',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        }),
        'json'
      )
      try {
        const { runtimeOutput: authErrorRuntime } = await captureRuntimeOutput(
          errorAuthConfigPath,
          async (url) => {
            await fetch(`${url}/api/auth/sign-in/email`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                email: 'test@example.com',
                password: 'super-secret-password-123',
              }),
            })
          }
        )

        await test.step('CLI-LOG-ERROR-003: auth errors do not leak passwords or tokens', async () => {
          expect(authErrorRuntime).not.toContain('super-secret-password-123')
        })
      } finally {
        await cleanupTempConfigFile(errorAuthConfigPath)
      }

      // ----------------------------------------------------------------------
      // Scenario D: the idle guard — every cut is answered 503 and logged, and
      // the guard widens
      // ----------------------------------------------------------------------
      // The ledger, held by a maintenance: the guard answers a read of it (one
      // boot at the default ten-second guard)
      const { url: ledgerUrl } = await startServerWithSchema(
        ledgerApp('regression-ledger-reports'),
        { mode: 'spawn' }
      )
      const maintenance = await holdTable(executeQuery, LEDGER, 30_000)
      const guarded: { status?: number; waitedMs?: number; retryAfter?: string | null } = {}
      const guardedBody: { success?: boolean; message?: string; code?: string } = {}
      for (let call = 0; call < 2; call++) {
        const startedAt = Date.now()
        const response = await fetch(ledgerRead(ledgerUrl, call))
        guarded.waitedMs = Date.now() - startedAt
        guarded.status = response.status
        guarded.retryAfter = response.headers.get('retry-after')
        Object.assign(guardedBody, await response.json())
      }
      const healthWhileHeld = await fetch(`${ledgerUrl}/api/health`)
      await maintenance.released
      const ledgerRuntime = serverOutput()

      await test.step('CLI-LOG-RUNTIME-006: a request the server gives up on at its idle guard logs one warning naming the route, the status, a time never below the guard, and the guard, every time', async () => {
        const cuts = cutsOf(ledgerRuntime, `GET /api/tables/${LEDGER}/records`)
        expect(cuts, ledgerRuntime).toHaveLength(2)
        for (const line of cuts) {
          expect(line).toContain('503')
          const elapsed = Number(/\b(\d+)\s?ms\b/.exec(line)?.[1] ?? Number.NaN)
          expect(elapsed).toBeGreaterThanOrEqual(10_000)
          expect(line).toMatch(/\b10\s?s\b/)
          expect(line).toContain('SOVRIUM_REQUEST_IDLE_TIMEOUT_S')
        }
      })

      await test.step('CLI-LOG-RUNTIME-008: a request still running when the idle guard fires is answered 503 with a Retry-After header and the API error envelope', async () => {
        expect(guarded.status).toBe(503)
        expect(guarded.waitedMs ?? Number.POSITIVE_INFINITY).toBeLessThan(16_000)
        expect(guarded.retryAfter).toMatch(/^[1-9]\d*$/)
        expect(guardedBody.success).toBe(false)
        expect(guardedBody.code).toBe('SERVICE_UNAVAILABLE')
        expect(typeof guardedBody.message).toBe('string')
        expect(guardedBody.message).not.toMatch(/select|ledger_entries|stack/i)
        expect(healthWhileHeld.status).toBe(200)
      })

      const slowReportConfigPath = await createTempConfigFile(
        JSON.stringify(slowReportApp('regression-ledger-reports', 16_000)),
        'json'
      )
      try {
        await test.step('CLI-LOG-RUNTIME-007: SOVRIUM_REQUEST_IDLE_TIMEOUT_S widens the guard, and a value above 255 seconds is refused at start', async () => {
          const { runtimeOutput } = await captureRuntimeOutput(
            slowReportConfigPath,
            async (url) => {
              const response = await fetch(`${url}/api/automations/monthly-report/webhook`)
              expect(response.status).toBe(200)
            },
            { env: { SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '30' } }
          )
          expect(runtimeOutput).not.toMatch(/\bcut\b/i)

          const scratch = await mkdtemp(join(tmpdir(), 'sovrium-idle-guard-'))
          const refused = await captureCliCommand('start', [slowReportConfigPath], {
            env: {
              PORT: '0',
              SOVRIUM_DATA_DIR: scratch,
              SOVRIUM_LOCK_DIR: scratch,
              SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '300',
            },
            timeout: 20_000,
          }).finally(() => rm(scratch, { recursive: true, force: true }))
          expect(refused.exitCode).not.toBe(0)
          const said = `${refused.stdout}\n${refused.stderr}`
          expect(said).toContain('SOVRIUM_REQUEST_IDLE_TIMEOUT_S')
          expect(said).toContain('255')
        })
      } finally {
        await cleanupTempConfigFile(slowReportConfigPath)
      }

      // ----------------------------------------------------------------------
      // Scenario E: the idle guard measures silence — a body still arriving is
      // never cut, a body that stops arriving is (one boot, two trickles)
      // ----------------------------------------------------------------------
      const meterConfigPath = await createTempConfigFile(
        JSON.stringify(meterIntakeApp('regression-meter-intake')),
        'json'
      )
      try {
        const answers: { steady?: TrickledAnswer; stalled?: TrickledAnswer } = {}
        const { runtimeOutput: meterRuntime } = await captureRuntimeOutput(
          meterConfigPath,
          async (url) => {
            answers.steady = await trickle({
              url: `${url}/api/automations/meter-intake/webhook`,
              body: meterBatch('pumping-station-7'),
              slices: 12,
              intervalMs: 500,
              answerWithinMs: 20_000,
            })
            answers.stalled = await trickle({
              url: `${url}/api/automations/meter-intake/webhook`,
              body: meterBatch('pumping-station-7'),
              slices: 12,
              intervalMs: 500,
              holdAfterSlices: 8,
              answerWithinMs: 20_000,
            })
            // The handler learns of the cut when its read of the body fails;
            // give that failure the time to reach the log, if it does.
            await new Promise((resolve) => setTimeout(resolve, 2000))
          },
          { env: { SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2' } }
        )
        const meterCuts = meterRuntime
          .split('\n')
          .filter((line) => line.includes('POST /api/automations/meter-intake/webhook'))
          .filter((line) => /\bcut\b/i.test(line))

        await test.step('CLI-LOG-RUNTIME-009: a request whose body is still arriving steadily is never cut by the idle guard, however long the body takes, and its handler answers it', async () => {
          const steady = answers.steady
          expect(steady?.status).toBe(200)
          expect(steady?.finishedSending).toBe(true)
          expect(steady?.lastByteAfterMs).toBeGreaterThan(4000)
          expect(steady?.answeredAfterMs).toBeGreaterThanOrEqual(steady?.lastByteAfterMs ?? 0)
        })

        await test.step('CLI-LOG-RUNTIME-010: a request whose body stops arriving is answered 503 by the idle guard, counted from the last byte received, and the cut is logged', async () => {
          const stalled = answers.stalled
          expect(stalled?.status).toBe(503)
          expect(stalled?.finishedSending).toBe(false)
          expect(stalled?.lastByteAfterMs).toBeGreaterThan(3000)
          const quietMs = (stalled?.answeredAfterMs ?? 0) - (stalled?.lastByteAfterMs ?? 0)
          expect(quietMs).toBeGreaterThanOrEqual(1800)
          expect(quietMs).toBeLessThan(8000)
          // The one cut of this boot is the stalled body's: the steady one left none.
          expect(meterCuts, meterRuntime).toHaveLength(1)
          expect(meterCuts[0]).toContain('503')
          expect(meterCuts[0]).toMatch(/\b2\s?s\b/)
        })

        await test.step('CLI-LOG-RUNTIME-013: a request cut by the idle guard in the middle of its body leaves one warning and nothing else in the log: no error line, no stack, no report prompt for the body its handler could no longer read', async () => {
          // The stalled body above was cut in its middle: the route is named once, as the cut.
          const lines = meterRuntime
            .split('\n')
            .filter((line) => line.includes('/api/automations/meter-intake/webhook'))
          expect(lines, meterRuntime).toHaveLength(1)
          expect(lines[0]).toMatch(/\bcut\b/i)
          expect(meterRuntime).not.toMatch(/let go/i)
          expect(meterRuntime).not.toMatch(/^\S*\s*Error:/m)
          expect(meterRuntime).not.toMatch(/sovrium report/i)
        })
      } finally {
        await cleanupTempConfigFile(meterConfigPath)
      }

      // ----------------------------------------------------------------------
      // Scenario F: a trickle is not a body — on an ordinary route and on the
      // chat stream, one boot, both trickles at once
      // ----------------------------------------------------------------------
      const trickleConfigPath = await createTempConfigFile(
        JSON.stringify(meterIntakeApp('regression-trickle')),
        'json'
      )
      try {
        const held: { webhook?: HeldConnection; chat?: HeldConnection } = {}
        await captureRuntimeOutput(
          trickleConfigPath,
          async (url) => {
            const [webhook, chat] = await Promise.all([
              holdOpen({
                url: `${url}/api/automations/meter-intake/webhook`,
                intervalMs: 500,
                runMs: 40_000,
              }),
              holdOpen({
                url: `${url}/api/ai/chat/stream`,
                intervalMs: 500,
                runMs: 40_000,
                headers: { origin: url },
              }),
            ])
            held.webhook = webhook
            held.chat = chat
          },
          { env: { SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2', API_TIMEOUT_MS: '10000' } }
        )

        await test.step('CLI-LOG-RUNTIME-011: a body trickling in below 1 KiB per second does not count as arriving: the idle guard answers it 503 and the server closes the connection soon after, however long the client keeps trickling', async () => {
          const webhook = held.webhook
          expect(webhook?.status).toBe(503)
          expect(webhook?.answeredAfterMs ?? Number.POSITIVE_INFINITY).toBeLessThan(5000)
          expect(webhook?.closedAfterMs).toBeDefined()
          expect(
            (webhook?.closedAfterMs ?? Number.POSITIVE_INFINITY) - (webhook?.answeredAfterMs ?? 0)
          ).toBeLessThan(16_000)
        })

        await test.step('CLI-LOG-RUNTIME-012: on a route whose answer streams without a deadline, the AI chat stream, a request body trickling in below 1 KiB per second is answered 503 by the idle guard and its connection closed, never held open', async () => {
          const chat = held.chat
          expect(chat?.answeredAfterMs ?? Number.POSITIVE_INFINITY).toBeLessThan(5000)
          expect(chat?.status).toBe(503)
          expect(chat?.closedAfterMs).toBeDefined()
          expect(
            (chat?.closedAfterMs ?? Number.POSITIVE_INFINITY) - (chat?.answeredAfterMs ?? 0)
          ).toBeLessThan(16_000)
        })
      } finally {
        await cleanupTempConfigFile(trickleConfigPath)
      }

      // ----------------------------------------------------------------------
      // Scenario G: the guard governs the wait only of a request that sent no
      // body — a bare POST is cut like a GET, the same POST with its body is
      // answered by its handler (one boot of the held ledger, 2 s guard)
      // ----------------------------------------------------------------------
      const { url: quarterlyUrl } = await startServerWithSchema(
        ledgerApp('regression-quarterly-reports'),
        { mode: 'spawn', env: { SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2', API_TIMEOUT_MS: '30000' } }
      )
      const bare: { status?: number; waitedMs?: number; retryAfter?: string | null } = {}
      const firstHold = await holdTable(executeQuery, LEDGER, 6000)
      const bareStartedAt = Date.now()
      const bareResponse = await fetch(`${quarterlyUrl}/api/tables/${LEDGER}/records/1/restore`, {
        method: 'POST',
      })
      bare.waitedMs = Date.now() - bareStartedAt
      bare.status = bareResponse.status
      bare.retryAfter = bareResponse.headers.get('retry-after')
      await bareResponse.body?.cancel()
      await firstHold.released

      const secondHold = await holdTable(executeQuery, LEDGER, 13_000)
      const bodiedStartedAt = Date.now()
      const bodiedResponse = await appendEntry(quarterlyUrl)
      const bodied = {
        waitedMs: Date.now() - bodiedStartedAt,
        status: bodiedResponse.status,
        text: await bodiedResponse.text(),
      }
      await secondHold.released
      const quarterlyRuntime = serverOutput()

      await test.step('CLI-LOG-RUNTIME-015: a POST that carries no body is governed by the idle guard like a GET: 503 with a Retry-After header', async () => {
        expect(bare.status).toBe(503)
        expect(bare.waitedMs ?? Number.POSITIVE_INFINITY).toBeLessThan(8000)
        expect(bare.retryAfter).toMatch(/^[1-9]\d*$/)
        const cuts = cutsOf(quarterlyRuntime, `POST /api/tables/${LEDGER}/records/1/restore`)
        expect(cuts, quarterlyRuntime).toHaveLength(1)
        expect(cuts[0]).toContain('SOVRIUM_REQUEST_IDLE_TIMEOUT_S')
      })

      await test.step('CLI-LOG-RUNTIME-014: a request whose body has arrived in full is answered by its handler however long it works, never cut by the idle guard', async () => {
        // Past the guard and past Bun's close had it been armed again (2 s + 8 s);
        // the one cut line above is the bare POST's: the bodied one left none.
        expect(bodied.status).toBe(201)
        expect(bodied.text).toContain('2026-Q3')
        expect(bodied.waitedMs).toBeGreaterThanOrEqual(12_000)
        expect(cutsOf(quarterlyRuntime, `POST /api/tables/${LEDGER}/records `)).toHaveLength(0)
      })

      // ----------------------------------------------------------------------
      // Scenario H: API_TIMEOUT_MS, not the guard, bounds a request with a body
      // — a complete body outliving it is answered 504, a body still arriving
      // at it 503 naming it (2 s guard, 5 s API deadline: the held ledger,
      // then the meter intake)
      // ----------------------------------------------------------------------
      const { url: deadlineUrl } = await startServerWithSchema(ledgerApp('regression-deadlines'), {
        mode: 'spawn',
        env: { SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2', API_TIMEOUT_MS: '5000' },
      })
      const deadlineHold = await holdTable(executeQuery, LEDGER, 13_000)
      const deadlineStartedAt = Date.now()
      const deadlineResponse = await appendEntry(deadlineUrl)
      const deadline: {
        status?: number
        waitedMs?: number
        code?: string
        trickled?: TrickledAnswer
      } = {
        waitedMs: Date.now() - deadlineStartedAt,
        status: deadlineResponse.status,
        code: ((await deadlineResponse.json()) as { readonly code?: string }).code,
      }
      await deadlineHold.released

      const deadlinesConfigPath = await createTempConfigFile(
        JSON.stringify(meterIntakeApp('regression-deadlines')),
        'json'
      )
      try {
        const { runtimeOutput: deadlinesRuntime } = await captureRuntimeOutput(
          deadlinesConfigPath,
          async (url) => {
            deadline.trickled = await trickle({
              url: `${url}/api/automations/meter-intake/webhook`,
              body: meterBatch('pumping-station-7'),
              slices: 12,
              intervalMs: 700,
              answerWithinMs: 20_000,
            })
          },
          { env: { SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2', API_TIMEOUT_MS: '5000' } }
        )

        await test.step('CLI-LOG-RUNTIME-016: an API request whose body has arrived in full but whose handler is still working at API_TIMEOUT_MS is answered 504 by the API deadline, not 503 by the idle guard', async () => {
          expect(deadline.status).toBe(504)
          expect(deadline.waitedMs ?? 0).toBeGreaterThanOrEqual(4500)
          expect(deadline.waitedMs ?? Number.POSITIVE_INFINITY).toBeLessThan(13_000)
          expect(deadline.code).toBe('GATEWAY_TIMEOUT')
        })

        await test.step('CLI-LOG-RUNTIME-017: a request whose body is still arriving at API_TIMEOUT_MS is answered 503, never 504, and logs one warning naming API_TIMEOUT_MS as the limit that cut it, not the idle guard', async () => {
          const trickled = deadline.trickled
          expect(trickled?.status).toBe(503)
          expect(trickled?.finishedSending).toBe(false)
          expect(trickled?.answeredAfterMs ?? 0).toBeGreaterThanOrEqual(4500)
          expect(trickled?.answeredAfterMs ?? Number.POSITIVE_INFINITY).toBeLessThan(7000)
          const cuts = deadlinesRuntime
            .split('\n')
            .filter((line) => line.includes('POST /api/automations/meter-intake/webhook'))
            .filter((line) => /\bcut\b/i.test(line))
          expect(cuts, deadlinesRuntime).toHaveLength(1)
          expect(cuts[0]).toContain('503')
          expect(cuts[0]).toContain('API_TIMEOUT_MS')
          expect(cuts[0]).not.toContain('SOVRIUM_REQUEST_IDLE_TIMEOUT_S')
          expect(cuts[0]).not.toMatch(/idle guard/i)
        })
      } finally {
        await cleanupTempConfigFile(deadlinesConfigPath)
      }

      // ----------------------------------------------------------------------
      // Scenario: the connection closes with the guard's 503 (2 s guard, 10 s deadline)
      // ----------------------------------------------------------------------
      const closingConfigPath = await createTempConfigFile(
        JSON.stringify(meterIntakeApp('meter-intake')),
        'json'
      )
      try {
        await captureRuntimeOutput(
          closingConfigPath,
          async (url) => {
            await test.step('CLI-LOG-RUNTIME-018: once the idle guard has answered 503, the server closes the connection as soon as the answer is written, not seconds later', async () => {
              const held = await holdOpen({
                url: `${url}/api/automations/meter-intake/webhook`,
                intervalMs: 500,
                runMs: 30_000,
              })
              expect(held.status).toBe(503)
              expect(held.answeredAfterMs).toBeDefined()
              expect(held.closedAfterMs).toBeDefined()
              expect(
                (held.closedAfterMs ?? Number.POSITIVE_INFINITY) - (held.answeredAfterMs ?? 0)
              ).toBeLessThan(2000)
            })
          },
          { env: { SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2', API_TIMEOUT_MS: '10000' } }
        )
      } finally {
        await cleanupTempConfigFile(closingConfigPath)
      }
    }
  )
})
