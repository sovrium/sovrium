/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  test,
  expect,
  createTempConfigFile,
  cleanupTempConfigFile,
  countRunsByName,
} from '@/specs/fixtures'
import { findAutomationRunsByName, findRunSteps } from '@/specs/fixtures/automations'
import { captureCliCommand } from '@/specs/fixtures/cli'
import {
  createTelemetryCollector,
  readRunDbCost,
  startTelemetryServer,
  type CollectedRequest,
} from '@/specs/fixtures/telemetry'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * The probe's runs that have finished. A run is recorded when it starts, so the
 * first row of a fresh schedule may still be running.
 */
/**
 * The runs an automation recorded and the ticks claimed for it, read in one
 * statement. Every server claims a tick before running it, and a tick holds
 * one claim (the claim row's key is the automation, its entry and the tick),
 * so on a correct schedule the runs never outnumber the claims: a tick run
 * twice, or run without its claim, shows as more runs than claims. No clock is
 * compared. `since` counts only the claims of ticks after that instant.
 */
const runsAndClaims = async (
  executeQuery: ExecuteQueryFn,
  automationName: string,
  since?: string
): Promise<{ readonly runs: number; readonly claims: number; readonly claimsSince: number }> => {
  const { rows } = await executeQuery(
    `SELECT (SELECT CAST(COUNT(*) AS INTEGER)
               FROM system.automation_runs r
               JOIN system.automation_definitions d ON d.id = r.automation_id
              WHERE d.name = $1) AS runs,
            (SELECT CAST(COUNT(*) AS INTEGER)
               FROM system.automation_cron_ticks c
              WHERE c.automation_name = $1) AS claims,
            (SELECT CAST(COUNT(*) AS INTEGER)
               FROM system.automation_cron_ticks c
              WHERE c.automation_name = $1
                AND c.tick_at > COALESCE(CAST($2 AS timestamptz), '-infinity')) AS claims_since`,
    [automationName, since ?? null]
  )
  return {
    runs: Number(rows[0]?.runs),
    claims: Number(rows[0]?.claims),
    claimsSince: Number(rows[0]?.claims_since),
  }
}

/**
 * The ticks of an automation claimed more than one two-second tick after the
 * instant they fell due: a tick run late leaves its claim there, whichever way
 * it was caught up. A prompt claim lands within milliseconds of its tick.
 */
const ticksClaimedLate = async (executeQuery: ExecuteQueryFn, automationName: string) =>
  (
    await executeQuery(
      `SELECT tick_at, claimed_at
         FROM system.automation_cron_ticks
        WHERE automation_name = $1
          AND claimed_at > tick_at + INTERVAL '2 seconds'`,
      [automationName]
    )
  ).rows

/** The database's clock, as an instant a later statement can compare with. */
const databaseNow = async (executeQuery: ExecuteQueryFn): Promise<string> =>
  String((await executeQuery(`SELECT CAST(now() AS text) AS at`)).rows[0]?.at)

const finishedProbeRuns = async (executeQuery: ExecuteQueryFn) =>
  (await findAutomationRunsByName(executeQuery, 'billing-api-probe')).filter(
    (run) => run.status !== 'running' && run.status !== 'pending' && run.status !== 'queued'
  )

/**
 * The recorded runs of one automation, read through the runs API
 * (`GET /api/automations/runs?automationName=<name>` → `{ runs }`). An answer
 * other than 200 reads as no runs yet, so a poll keeps going rather than
 * throwing on a transient refusal.
 */
async function runsOf(
  request: APIRequestContext,
  automationName: string
): Promise<ReadonlyArray<{ readonly status: string }>> {
  const res = await request.get(`/api/automations/runs?automationName=${automationName}`)
  if (res.status() !== 200) return []
  return ((await res.json()) as { runs: Array<{ status: string }> }).runs
}

/** How many of an automation's runs have finished successfully. */
async function completedRunsOf(request: APIRequestContext, automationName: string) {
  return (await runsOf(request, automationName)).filter(
    (r) => r.status === 'success' || r.status === 'completed'
  ).length
}

/**
 * What one scheduled run costs (SCHEDULE-016). After its first fire, the one-record read below
 * costs at most 6 statements per run: the automation's own definition is read once per boot, not
 * once per run.
 */
const COSTED_AUTOMATION = 'tick-read-one-reminder'
const MAX_STATEMENTS_PER_LATER_RUN = 6
const LATER_RUNS = 3
const COST_WAIT_MS = 30_000

/** An app whose one automation fires every second and reads one reminder. */
const costedScheduleConfig = JSON.stringify({
  name: 'schedule-run-cost',
  tables: [
    {
      id: 1,
      name: 'reminders',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'due_on', type: 'date' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  automations: [
    {
      name: COSTED_AUTOMATION,
      trigger: { type: 'cron', expression: '* * * * * *' },
      actions: [
        {
          name: 'readOne',
          type: 'record',
          operator: 'list',
          props: { table: 'reminders', limit: 1 },
        },
      ],
    },
  ],
})

/**
 * Boot the costed schedule and return what its runs after the first cost: the
 * totals of a later export minus those of the first export that saw a run.
 */
const costOfLaterScheduledRuns = async (): Promise<{ runs: number; statements: number }> => {
  const configPath = await createTempConfigFile(costedScheduleConfig, 'json')
  const collector = await createTelemetryCollector()
  try {
    const server = await startTelemetryServer(configPath, {
      env: {
        OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: `${collector.url}/v1/metrics`,
        OTEL_METRIC_EXPORT_INTERVAL: '500',
      },
    })
    try {
      const totals = () => {
        const reading = readRunDbCost(collector, COSTED_AUTOMATION).statements
        return { runs: reading?.count ?? 0, statements: reading?.sum ?? 0 }
      }
      // Judged once per poll, on the newest export: the widest window.
      const once = (enough: (now: { runs: number }) => boolean) => (r: CollectedRequest) =>
        r === collector.requests.at(-1) && enough(totals())
      await collector.waitForRequest(
        once((now) => now.runs >= 1),
        COST_WAIT_MS
      )
      const before = totals()
      await collector.waitForRequest(
        once((now) => now.runs >= before.runs + LATER_RUNS),
        COST_WAIT_MS
      )
      const after = totals()
      return { runs: after.runs - before.runs, statements: after.statements - before.statements }
    } finally {
      await server.stop()
    }
  } finally {
    await collector.close()
    await cleanupTempConfigFile(configPath)
  }
}

/**
 * E2E Tests for Schedule Trigger
 *
 * User Story: US-AUTOMATIONS-TRIGGERS-SCHEDULE
 *
 * The cron trigger enables scheduled execution of automations using standard
 * cron expressions with optional IANA timezone configuration. Cron parsing is
 * delegated to Effect's `Cron.parse` (https://effect.website/docs/scheduling/cron/),
 * which enforces field ranges (minute 0-59, hour 0-23, day 1-31, month 1-12,
 * weekday 0-7 — POSIX accepts both 0 and 7 for Sunday), rejects step
 * expressions like `*\/0`, and does NOT support
 * cron aliases (`@daily`, `@hourly`, `@weekly`, etc.). Timezone is validated
 * as an IANA identifier; invalid zones cause schema validation errors at
 * server boot. `GET /api/automations` exposes a derived `nextRunAt` ISO-8601
 * field for cron triggers.
 */

test.describe('US-AUTOMATIONS-TRIGGERS-SCHEDULE: Schedule (Cron) Trigger', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-AUTOMATION-TRIGGER-SCHEDULE-001: cron trigger accepts valid cron expression + timezone',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An automation with a valid 5-field cron expression and IANA timezone
      // WHEN: Server starts with the cron-triggered automation
      // THEN: Configuration is accepted without errors
      await expect(
        startServerWithSchema({
          name: 'test-app',
          automations: [
            {
              name: 'daily-report',
              trigger: {
                type: 'cron',
                expression: '0 9 * * 1-5',
                timezone: 'America/New_York',
              },
              actions: [
                {
                  name: 'generateReport',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return { report: "daily" } }' },
                },
              ],
            },
            {
              name: 'every-15-min',
              trigger: {
                type: 'cron',
                expression: '*/15 * * * *',
              },
              actions: [
                {
                  name: 'syncData',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return { synced: true } }' },
                },
              ],
            },
            {
              name: 'tokyo-hourly',
              trigger: {
                type: 'cron',
                expression: '0 9-17 * * 1-5',
                timezone: 'Asia/Tokyo',
              },
              actions: [
                {
                  name: 'check',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return {} }' },
                },
              ],
            },
          ],
        })
      ).resolves.not.toThrow()
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-SCHEDULE-002: cron trigger defaults timezone to the operator timezone (UTC when SOVRIUM_TIMEZONE is unset) when omitted',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A cron-triggered automation without explicit timezone
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'monthly-cleanup',
            trigger: {
              type: 'cron',
              expression: '0 0 1 * *',
              // timezone deliberately omitted — defaults to the operator timezone,
              // which is UTC because this boot sets no SOVRIUM_TIMEZONE
            },
            actions: [
              {
                name: 'cleanup',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { cleaned: true } }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation definition is queried via API
      const response = await request.get('/api/automations')
      const automations = await response.json()

      // THEN: The listing reports the effective timezone: UTC, the operator
      // timezone when SOVRIUM_TIMEZONE is unset
      const cleanup = automations.find((a: { name: string }) => a.name === 'monthly-cleanup')
      expect(cleanup).toBeDefined()
      expect(cleanup.trigger.timezone).toBe('UTC')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-SCHEDULE-003: rejects out-of-range cron fields',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Cron expressions with one field out of its valid range
      // WHEN: Server starts with an automation using each invalid expression
      // THEN: Schema validation rejects every one of them
      const outOfRangeExpressions = [
        '60 * * * *', // minute 60 (max 59)
        '* 24 * * *', // hour 24 (max 23)
        '* * 32 * *', // day-of-month 32 (max 31)
        '* * * 13 *', // month 13 (max 12)
        '* * * * 8', // weekday 8 (max 7 — POSIX allows 7 as an alias for Sunday)
      ]

      for (const expression of outOfRangeExpressions) {
        await test.step(`expression "${expression}" is rejected`, async () => {
          await expect(
            startServerWithSchema({
              name: 'test-app',
              automations: [
                {
                  name: 'bad',
                  trigger: { type: 'cron', expression },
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
          ).rejects.toThrow()
        })
      }
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-SCHEDULE-004: rejects zero-step expression',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A cron expression with a `/0` step (division by zero)
      // WHEN: Server starts with this automation
      // THEN: Schema validation rejects the configuration
      await expect(
        startServerWithSchema({
          name: 'test-app',
          automations: [
            {
              name: 'bad-step',
              trigger: { type: 'cron', expression: '*/0 * * * *' },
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
      ).rejects.toThrow()
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-SCHEDULE-005: rejects non-cron garbage',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Strings that are not valid cron expressions in any sense
      // WHEN: Server starts with each garbage expression
      // THEN: Schema validation rejects every one of them
      // ('every 5 minutes' is a schedule in plain English since DEC-1448; a phrase
      // outside that grammar is still garbage)
      const garbage = ['every blue moon', 'not-a-cron']

      for (const expression of garbage) {
        await test.step(`expression "${expression}" is rejected`, async () => {
          await expect(
            startServerWithSchema({
              name: 'test-app',
              automations: [
                {
                  name: 'garbage',
                  trigger: { type: 'cron', expression },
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
          ).rejects.toThrow()
        })
      }
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-SCHEDULE-006: rejects cron aliases (Effect Cron fingerprint)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Cron alias shorthands (`@daily`, `@hourly`, `@weekly`)
      // WHEN: Server starts with each alias
      // THEN: Schema validation rejects them — Effect's Cron module does not
      //       accept aliases (this fingerprints the validator: `node-cron`,
      //       `croner`, etc. would accept these).
      const aliases = ['@daily', '@hourly', '@weekly']

      for (const expression of aliases) {
        await test.step(`alias "${expression}" is rejected`, async () => {
          await expect(
            startServerWithSchema({
              name: 'test-app',
              automations: [
                {
                  name: 'alias',
                  trigger: { type: 'cron', expression },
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
          ).rejects.toThrow()
        })
      }
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-SCHEDULE-007: rejects invalid IANA timezone',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A valid cron expression paired with a bogus timezone identifier
      // WHEN: Server starts with this configuration
      // THEN: Schema validation rejects the configuration at boot
      await expect(
        startServerWithSchema({
          name: 'test-app',
          automations: [
            {
              name: 'bad-tz',
              trigger: { type: 'cron', expression: '0 9 * * *', timezone: 'Not/A_Real_Zone' },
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
      ).rejects.toThrow()
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-SCHEDULE-008: accepts valid IANA timezones',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: One automation per common IANA timezone, all using the same expression
      // WHEN: Server starts with the multi-automation schema
      // THEN: All configurations are accepted
      const zones = ['UTC', 'America/New_York', 'Asia/Tokyo', 'Europe/Paris', 'Australia/Sydney']

      await expect(
        startServerWithSchema({
          name: 'test-app',
          automations: zones.map((timezone) => ({
            name: `noon-${timezone.replace(/[/_]/g, '-').toLowerCase()}`,
            trigger: { type: 'cron' as const, expression: '0 12 * * *', timezone },
            actions: [
              {
                name: 'noop',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          })),
        })
      ).resolves.not.toThrow()
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-SCHEDULE-009: nextRunAt exposed and well-formed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A cron-triggered automation firing daily at 12:00 UTC
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'noon-utc',
            trigger: { type: 'cron', expression: '0 12 * * *', timezone: 'UTC' },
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

      // WHEN: The automation list is retrieved via API
      const response = await request.get('/api/automations')
      const automations = await response.json()
      const noonUtc = automations.find((a: { name: string }) => a.name === 'noon-utc')

      // THEN: trigger.nextRunAt is a strict ISO-8601 UTC timestamp at 12:00
      expect(noonUtc).toBeDefined()
      expect(typeof noonUtc.trigger.nextRunAt).toBe('string')
      expect(noonUtc.trigger.nextRunAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)

      const next = new Date(noonUtc.trigger.nextRunAt)
      expect(Number.isNaN(next.getTime())).toBe(false)
      expect(next.getUTCHours()).toBe(12)
      expect(next.getTime()).toBeGreaterThan(Date.now())
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-SCHEDULE-010: nextRunAt is DST-aware across timezones',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Two automations firing at "noon local" — one in UTC, one in New York
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'utc-noon',
            trigger: { type: 'cron', expression: '0 12 * * *', timezone: 'UTC' },
            actions: [
              {
                name: 'noop',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
          {
            name: 'ny-noon',
            trigger: { type: 'cron', expression: '0 12 * * *', timezone: 'America/New_York' },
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

      // WHEN: The automation list is retrieved
      const response = await request.get('/api/automations')
      const automations = await response.json()
      const utc = automations.find((a: { name: string }) => a.name === 'utc-noon')
      const ny = automations.find((a: { name: string }) => a.name === 'ny-noon')

      // THEN: The two next-fires are 4 or 5 hours apart (EST=5h, EDT=4h), modulo
      //       a 24h wrap. We compute the delta within a single 24h window.
      expect(typeof utc?.trigger.nextRunAt).toBe('string')
      expect(typeof ny?.trigger.nextRunAt).toBe('string')

      const utcMs = new Date(utc.trigger.nextRunAt).getTime()
      const nyMs = new Date(ny.trigger.nextRunAt).getTime()
      const dayMs = 24 * 3600 * 1000
      const rawDelta = Math.abs(nyMs - utcMs) % dayMs
      const intraDayDelta = Math.min(rawDelta, dayMs - rawDelta)

      expect(intraDayDelta).toBeGreaterThanOrEqual(4 * 3600 * 1000)
      expect(intraDayDelta).toBeLessThanOrEqual(5 * 3600 * 1000)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-SCHEDULE-011: omitted timezone equals explicit UTC',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Two automations with identical schedules, one explicit UTC, one omitted
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'explicit-utc',
            trigger: { type: 'cron', expression: '0 12 * * *', timezone: 'UTC' },
            actions: [
              {
                name: 'noop',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
          {
            name: 'implicit-utc',
            trigger: { type: 'cron', expression: '0 12 * * *' },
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

      // WHEN: The automation list is retrieved
      const response = await request.get('/api/automations')
      const automations = await response.json()
      const explicit = automations.find((a: { name: string }) => a.name === 'explicit-utc')
      const implicit = automations.find((a: { name: string }) => a.name === 'implicit-utc')

      // THEN: Their next-fires are within 1000ms of each other (omitted == 'UTC')
      expect(typeof explicit?.trigger.nextRunAt).toBe('string')
      expect(typeof implicit?.trigger.nextRunAt).toBe('string')

      const delta = Math.abs(
        new Date(explicit.trigger.nextRunAt).getTime() -
          new Date(implicit.trigger.nextRunAt).getTime()
      )
      expect(delta).toBeLessThan(1000)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-SCHEDULE-012: cron-triggered automation actually fires (live scheduler)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      test.setTimeout(30_000)

      // GIVEN: An automation using a 6-field cron expression that fires every 2 seconds
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'tick-counter',
            trigger: { type: 'cron', expression: '*/2 * * * * *', timezone: 'UTC' },
            actions: [
              {
                name: 'tick',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { ok: true } }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: the scheduler ticks, observed through the run-history endpoint
      //   GET /api/automations/runs?automationName=<name>  →  { runs: Run[] }
      // THEN: a run recorded by the live scheduler reaches a successful terminal
      // status. The poll waits for the COMPLETED run itself: waiting only for a
      // run to exist and then asserting its status raced a run still in flight.
      await expect
        .poll(() => completedRunsOf(request, 'tick-counter'), { timeout: 15_000 })
        .toBeGreaterThan(0)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-SCHEDULE-013: scheduler lifecycle — no zombie timers after teardown',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, page }) => {
      test.setTimeout(40_000)

      // GIVEN: A server with a fast-firing cron automation
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'lifecycle-tick',
            trigger: { type: 'cron', expression: '*/2 * * * * *', timezone: 'UTC' },
            actions: [
              {
                name: 'tick',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { ok: true } }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // Capture any console errors emitted during the test (e.g. zombie timer
      // firing after server close would surface as an uncaught error log).
      const consoleErrors: string[] = []
      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text())
      })

      // WHEN: We wait until the scheduler has ticked at least once — observed as
      // a recorded run, not assumed after a fixed sleep — then restart the server
      // (which should tear down the previous scheduler before standing up a new one).
      await expect
        .poll(async () => (await runsOf(request, 'lifecycle-tick')).length, { timeout: 15_000 })
        .toBeGreaterThan(0)

      // Restart with a schema that has NO cron automations — if the previous
      // scheduler leaked, it would keep firing against the rebuilt server and
      // surface as console errors or unbounded run growth.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [],
      })
      await createAuthenticatedAdmin()

      // Snapshot run count immediately after restart, then wait a few seconds
      // and re-read. A zombie scheduler would keep appending runs.
      const settleStartRes = await request.get(
        '/api/automations/runs?automationName=lifecycle-tick'
      )
      const settleStartBody = (await settleStartRes.json()) as { runs: Array<unknown> }
      const runsAtRestart = settleStartBody.runs.length

      await new Promise((resolve) => setTimeout(resolve, 4000))

      const settleEndRes = await request.get('/api/automations/runs?automationName=lifecycle-tick')
      const settleEndBody = (await settleEndRes.json()) as { runs: Array<unknown> }
      const runsAfterWait = settleEndBody.runs.length

      // THEN: The run count stayed flat (allow a one-off race), and no
      // scheduler-related errors were logged after teardown.
      expect(runsAfterWait - runsAtRestart).toBeLessThanOrEqual(1)
      const schedulerErrors = consoleErrors.filter((line) =>
        /scheduler|cron|fiber|timer/i.test(line)
      )
      expect(schedulerErrors).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-SCHEDULE-014: cron automation can be manually invoked on demand ("run now")',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A cron-triggered automation. The schedule itself is irrelevant to
      // this test — an authorized operator (admin) must be able to invoke the
      // automation ON DEMAND ("run now") without waiting for the next scheduled
      // fire, running its action chain once immediately. The action returns a
      // marker payload so the manual run is observable via the trigger response
      // (independent of any background scheduled runs the cron may also produce).
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'nightly-sync',
            trigger: { type: 'cron', expression: '0 3 * * *', timezone: 'UTC' },
            actions: [
              {
                name: 'sync',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute() { return { invokedOnDemand: true } }',
                },
              },
            ],
          },
        ],
      })
      // The "run now" capability is operator-gated — invoke it as an admin.
      await createAuthenticatedAdmin()

      // WHEN: The admin invokes the cron automation on demand via the trigger
      // endpoint (the same endpoint that already serves manual triggers).
      const response = await request.post('/api/automations/nightly-sync/trigger', { data: {} })

      // THEN: The run executes immediately and its action output surfaces on the
      // trigger response — proving the action chain ran once on demand.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.status).toBe('completed')
      expect(body.output?.invokedOnDemand).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-SCHEDULE-015: on-demand cron invocation is operator-gated (anonymous cannot run it)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: The same cron automation, but no authenticated session. The
      // "run now" capability touches a system-triggered workflow, so it must be
      // gated to authorized operators — an anonymous caller must NOT be able to
      // fire it. The gate returns 404 (anti-enumeration), matching the manual
      // trigger's anonymous-rejection convention.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'nightly-sync',
            trigger: { type: 'cron', expression: '0 3 * * *', timezone: 'UTC' },
            actions: [
              {
                name: 'sync',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute() { return { invokedOnDemand: true } }',
                },
              },
            ],
          },
        ],
      })

      // WHEN: An anonymous (unauthenticated) caller tries to invoke it on demand
      const response = await request.post('/api/automations/nightly-sync/trigger', { data: {} })

      // THEN: The request is rejected — the on-demand cron path is operator-only.
      // 404 OK: anti-enumeration convention shared with the manual trigger gate.
      // 403 OK: an explicit "forbidden" is also acceptable for an unauthorized run.
      expect([403, 404]).toContain(response.status())
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-SCHEDULE-016: after its first fire, a scheduled one-record read issues at most 6 statements per run, the definition being read once per boot',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      test.setTimeout(60_000)

      // GIVEN: an app whose one automation fires every second and reads one
      // reminder, with the per-run cost histograms pushed to a collector
      // WHEN: the first fire has been exported, then three more after it.
      // The histogram is cumulative, so the difference between the two
      // readings is what the later runs cost, the first one left out.
      const { runs, statements } = await costOfLaterScheduledRuns()

      // THEN: the later runs did real work — booking the run and reading
      // the table — so a zero below could not pass for a missing count
      expect(runs).toBeGreaterThanOrEqual(LATER_RUNS)
      expect(statements).toBeGreaterThanOrEqual(runs * 2)

      // AND: each later run stays within six statements. The automation's own definition is not
      // read back by any of them.
      expect(
        statements / runs,
        `${runs} scheduled runs after the first issued ${statements} statements`
      ).toBeLessThanOrEqual(MAX_STATEMENTS_PER_LATER_RUN)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-SCHEDULE-017: a schedule declaring history none keeps no run row for a run that succeeds, while its work is done and a sibling schedule keeping minimal history still records its runs',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an uptime monitor whose every-second tick writes a heartbeat and
      // keeps no history, beside a twin tick that keeps minimal history
      await startServerWithSchema({
        name: 'uptime-monitor',
        tables: [
          {
            id: 1,
            name: 'heartbeats',
            fields: [{ id: 1, name: 'source', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        automations: [
          {
            name: 'uptime-tick',
            trigger: { type: 'cron', expression: '* * * * * *', history: 'none' },
            actions: [
              {
                name: 'beat',
                type: 'record',
                operator: 'create',
                props: { table: 'heartbeats', data: { source: 'unlogged' } },
              },
            ],
          },
          {
            name: 'uptime-tick-logged',
            trigger: { type: 'cron', expression: '* * * * * *', history: 'minimal' },
            actions: [
              {
                name: 'beat',
                type: 'record',
                operator: 'create',
                props: { table: 'heartbeats', data: { source: 'logged' } },
              },
            ],
          },
        ],
      })
      const heartbeatsFrom = async (source: string): Promise<number> =>
        Number(
          (
            await executeQuery(
              'SELECT CAST(COUNT(*) AS INTEGER) AS count FROM heartbeats WHERE source = $1',
              [source]
            )
          ).rows[0]?.count ?? 0
        )

      // WHEN: the scheduler has fired the unlogged tick at least three times
      await expect
        .poll(() => heartbeatsFrom('unlogged'), { timeout: 15_000 })
        .toBeGreaterThanOrEqual(3)

      // THEN: none of those successful runs left a row in the run history
      await expect.poll(() => countRunsByName(executeQuery, 'uptime-tick')).toBe(0)

      // AND (control): the twin tick keeping minimal history did leave its rows,
      // so an empty history above is the option at work, not a history never written
      expect(await heartbeatsFrom('logged')).toBeGreaterThan(0)
      expect(await countRunsByName(executeQuery, 'uptime-tick-logged')).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-SCHEDULE-018: a schedule declaring history none still records a run that fails, with its error and without trigger data or steps',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a probe that runs every second, keeps no history, and fails
      // because the service it checks cannot be reached
      await startServerWithSchema({
        name: 'uptime-monitor',
        automations: [
          {
            name: 'billing-api-probe',
            trigger: { type: 'cron', expression: '* * * * * *', history: 'none' },
            actions: [
              {
                name: 'probe',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute() { throw new Error("billing-api.internal unreachable after 3 attempts") }',
                },
              },
            ],
          },
        ],
      })

      // WHEN: the scheduler has fired the failing probe and at least one run has finished
      await expect
        .poll(async () => (await finishedProbeRuns(executeQuery)).length, { timeout: 15_000 })
        .toBeGreaterThanOrEqual(1)

      // THEN: each failure is recorded with its error, as a minimal row — no
      // trigger data and no steps
      const runs = await finishedProbeRuns(executeQuery)
      expect(runs.length).toBeGreaterThanOrEqual(1)
      for (const run of runs) {
        expect(run.status, `run ${run.id}`).toBe('failed')
        expect(run.error, `run ${run.id}`).toContain('billing-api.internal unreachable')
        expect(run.triggerData, `run ${run.id}`).toBeNull()
        expect(await findRunSteps(executeQuery, run.id), `steps of ${run.id}`).toEqual([])
      }
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-SCHEDULE-028: should run a scheduled automation once per tick when two servers share one PostgreSQL database',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, startPeerServer, executeQuery }) => {
      // GIVEN: a reminder digest scheduled every two seconds, each run writing
      // one digest row, served by two servers on the same PostgreSQL database
      await startServerWithSchema({
        name: 'clinic-reminders',
        tables: [
          {
            id: 1,
            name: 'reminder_digests',
            fields: [{ id: 1, name: 'channel', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'appointment-reminder-digest',
            trigger: { type: 'cron', expression: '*/2 * * * * *' },
            actions: [
              {
                name: 'writeDigest',
                type: 'record',
                operator: 'create',
                props: { table: 'reminder_digests', data: { channel: 'sms' } },
              },
            ],
          },
        ],
      })
      const peer = await startPeerServer()
      const automation = 'appointment-reminder-digest'

      // WHEN: both servers have been up together for five ticks
      const peerUpSince = await databaseNow(executeQuery)
      const runsWhenPeerUp = (await runsAndClaims(executeQuery, automation)).runs
      await expect
        .poll(
          async () => (await runsAndClaims(executeQuery, automation, peerUpSince)).claimsSince,
          {
            timeout: 30_000,
          }
        )
        .toBeGreaterThanOrEqual(5)

      // THEN (control): the peer is still serving and the schedule kept
      // running, so the count below is not one server having stopped
      expect((await peer.request.get('/api/health')).status()).toBe(200)
      const { runs, claims } = await runsAndClaims(executeQuery, automation)
      expect(runs).toBeGreaterThan(runsWhenPeerUp)

      // AND: no tick ran the automation more than once: each tick has one
      // claim, and the runs never outnumber the claimed ticks
      expect(runs, `${runs} runs for ${claims} claimed ticks`).toBeLessThanOrEqual(claims)
    }
  )

  // A schedule runs at most once per tick (DEC-1770): a server that cannot
  // record its claim on a tick lets the tick pass, never runs it late, and
  // counts the skip where an operator can alert on it. The database refuses
  // the claim through a trigger the spec installs from its own connection, a
  // refusal the server cannot tell from a real one; lifting it shows the next
  // tick runs, so the runs missing meanwhile are the skips, not a stopped
  // scheduler.
  test(
    'APP-AUTOMATION-TRIGGER-SCHEDULE-029: should skip a tick whose claim the database refuses, run nothing for it, and count it as automation_ticks_skipped_total for the automation',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: a reminder digest scheduled every two seconds, each run writing
      // one digest row, on a server whose metrics are scraped with a token
      const scrapeToken = 'clinic-ops-metrics-scrape-7f3c9a2e41b8d605'
      await startServerWithSchema(
        {
          name: 'clinic-reminders',
          tables: [
            {
              id: 1,
              name: 'reminder_digests',
              fields: [{ id: 1, name: 'channel', type: 'single-line-text' }],
            },
          ],
          automations: [
            {
              name: 'appointment-reminder-digest',
              trigger: { type: 'cron', expression: '*/2 * * * * *' },
              actions: [
                {
                  name: 'writeDigest',
                  type: 'record',
                  operator: 'create',
                  props: { table: 'reminder_digests', data: { channel: 'sms' } },
                },
              ],
            },
          ],
        },
        { env: { SOVRIUM_METRICS_TOKEN: scrapeToken } }
      )
      const runs = async (): Promise<number> =>
        Number(
          (
            await executeQuery(
              `SELECT CAST(COUNT(*) AS INTEGER) AS n
                 FROM system.automation_runs r
                 JOIN system.automation_definitions d ON d.id = r.automation_id
                WHERE d.name = $1`,
              ['appointment-reminder-digest']
            )
          ).rows[0]?.n
        )
      const skipped = async (): Promise<number> => {
        const exposition = await (
          await request.get('/api/metrics', {
            headers: { Authorization: `Bearer ${scrapeToken}` },
          })
        ).text()
        const sample = exposition
          .split('\n')
          .find(
            (line) =>
              line.startsWith('automation_ticks_skipped_total{') &&
              line.includes('automation="appointment-reminder-digest"')
          )
        return sample === undefined ? 0 : Number(sample.trim().split(/\s+/).at(-1))
      }

      // THEN (control): the schedule runs while its claims are recorded
      await expect.poll(runs, { timeout: 20_000 }).toBeGreaterThanOrEqual(1)
      expect(await skipped()).toBe(0)

      // WHEN: the database refuses every claim on a tick
      await executeQuery(
        `CREATE OR REPLACE FUNCTION refuse_cron_tick_claim() RETURNS trigger AS $$
         BEGIN RAISE EXCEPTION 'claims are refused'; END $$ LANGUAGE plpgsql`
      )
      await executeQuery(
        `CREATE TRIGGER refuse_cron_tick_claim BEFORE INSERT ON system.automation_cron_ticks
           FOR EACH ROW EXECUTE FUNCTION refuse_cron_tick_claim()`
      )
      await expect.poll(skipped, { timeout: 20_000 }).toBeGreaterThanOrEqual(1)
      const runsWhenRefused = await runs()
      const skippedWhenRefused = await skipped()

      // THEN: three more ticks are counted as skipped, and none of them ran
      await expect.poll(skipped, { timeout: 30_000 }).toBeGreaterThanOrEqual(skippedWhenRefused + 3)
      expect(await runs()).toBe(runsWhenRefused)

      // WHEN: the database records claims again
      await executeQuery('DROP TRIGGER refuse_cron_tick_claim ON system.automation_cron_ticks')

      // THEN: the next ticks run (two, so a catch-up has had its chance)
      await expect.poll(runs, { timeout: 20_000 }).toBeGreaterThanOrEqual(runsWhenRefused + 2)

      // AND: no skipped tick was run late. A catch-up either claims the old
      // tick, leaving a claim recorded long after the tick fell due, or runs
      // it without a claim, leaving more runs than claimed ticks
      const late = await ticksClaimedLate(executeQuery, 'appointment-reminder-digest')
      expect(late, `ticks claimed after they fell due: ${JSON.stringify(late)}`).toEqual([])
      const ledger = await runsAndClaims(executeQuery, 'appointment-reminder-digest')
      expect(
        ledger.runs,
        `${ledger.runs} runs for ${ledger.claims} claimed ticks`
      ).toBeLessThanOrEqual(ledger.claims)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-TRIGGER-SCHEDULE-REGRESSION: user can complete full schedule trigger workflow',
    { tag: ['@regression', '@domain:automations'] },
    async (
      {
        startServerWithSchema,
        startPeerServer,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        signOut,
        executeQuery,
      },
      testInfo
    ) => {
      // 13 substeps, ~13 server restarts, a 4s silence window after the scheduler teardown, and
      // polls that wait for the scheduler's runs to be recorded (never a fixed sleep standing in
      // for a tick). Each restart is a cold `bun` spawn; under CI's 6-worker contention a run
      // that completes in ~25s in isolation can exceed a 120s budget. 180s matches the sibling
      // multi-boot
      // @regression tests in specs/tables/** which do comparable boot counts.
      testInfo.setTimeout(180_000)

      await test.step('APP-AUTOMATION-TRIGGER-SCHEDULE-016: after its first fire, a scheduled one-record read issues at most 6 statements per run, the definition being read once per boot', async () => {
        // Its own spawned process, not a boot of this test — and run BEFORE the
        // first boot, whose in-process environment the spawned server would inherit.
        test.setTimeout(testInfo.timeout + 60_000)
        const { runs, statements } = await costOfLaterScheduledRuns()
        expect(runs).toBeGreaterThanOrEqual(LATER_RUNS)
        expect(statements).toBeGreaterThanOrEqual(runs * 2)
        expect(statements / runs).toBeLessThanOrEqual(MAX_STATEMENTS_PER_LATER_RUN)
      })

      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'daily-sync',
            trigger: { type: 'cron', expression: '0 8 * * *', timezone: 'Europe/Paris' },
            actions: [
              {
                name: 'sync',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
          {
            name: 'utc-default',
            trigger: { type: 'cron', expression: '*/30 * * * *' },
            actions: [
              {
                name: 'ping',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-TRIGGER-SCHEDULE-001: cron expression + timezone accepted', async () => {
        // Server started successfully — configuration is valid
        const res = await request.get('/api/automations')
        const automations = await res.json()
        const daily = automations.find((a: { name: string }) => a.name === 'daily-sync')
        expect(daily).toBeDefined()
        expect(daily.trigger.expression).toBe('0 8 * * *')
        expect(daily.trigger.timezone).toBe('Europe/Paris')
      })

      await test.step('APP-AUTOMATION-TRIGGER-SCHEDULE-002: timezone defaults to the operator timezone (UTC when unset) when omitted', async () => {
        const res = await request.get('/api/automations')
        const automations = await res.json()
        const utc = automations.find((a: { name: string }) => a.name === 'utc-default')
        expect(utc).toBeDefined()
        expect(utc.trigger.timezone).toBe('UTC')
      })

      await test.step('APP-AUTOMATION-TRIGGER-SCHEDULE-003: rejects out-of-range field', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            automations: [
              {
                name: 'bad',
                trigger: { type: 'cron', expression: '60 * * * *' },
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
        ).rejects.toThrow()
      })

      await test.step('APP-AUTOMATION-TRIGGER-SCHEDULE-004: rejects zero-step expression', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            automations: [
              {
                name: 'bad-step',
                trigger: { type: 'cron', expression: '*/0 * * * *' },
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
        ).rejects.toThrow()
      })

      await test.step('APP-AUTOMATION-TRIGGER-SCHEDULE-005: rejects non-cron garbage', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            automations: [
              {
                name: 'garbage',
                trigger: { type: 'cron', expression: 'every blue moon' },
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
        ).rejects.toThrow()
      })

      await test.step('APP-AUTOMATION-TRIGGER-SCHEDULE-006: rejects cron aliases', async () => {
        // Effect's Cron module rejects shorthand aliases like @daily — this
        // fingerprints the parser (node-cron / croner would accept them).
        await expect(
          startServerWithSchema({
            name: 'test-app',
            automations: [
              {
                name: 'alias',
                trigger: { type: 'cron', expression: '@daily' },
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
        ).rejects.toThrow()
      })

      await test.step('APP-AUTOMATION-TRIGGER-SCHEDULE-007: rejects invalid timezone', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            automations: [
              {
                name: 'bad-tz',
                trigger: { type: 'cron', expression: '0 9 * * *', timezone: 'Not/A_Real_Zone' },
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
        ).rejects.toThrow()
      })

      await test.step('APP-AUTOMATION-TRIGGER-SCHEDULE-008: accepts valid IANA timezones', async () => {
        const zones = ['UTC', 'America/New_York', 'Asia/Tokyo', 'Europe/Paris', 'Australia/Sydney']
        await expect(
          startServerWithSchema({
            name: 'test-app',
            automations: zones.map((timezone) => ({
              name: `noon-${timezone.replace(/[/_]/g, '-').toLowerCase()}`,
              trigger: { type: 'cron' as const, expression: '0 12 * * *', timezone },
              actions: [
                {
                  name: 'noop',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return {} }' },
                },
              ],
            })),
          })
        ).resolves.not.toThrow()
      })

      await test.step('APP-AUTOMATION-TRIGGER-SCHEDULE-009: exposes nextRunAt', async () => {
        // Re-establish the original schema since SCHEDULE-003 and SCHEDULE-007
        // would have failed startServerWithSchema (without mutating server
        // state) — but we explicitly restart to guarantee `daily-sync` is back.
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'daily-sync',
              trigger: { type: 'cron', expression: '0 8 * * *', timezone: 'Europe/Paris' },
              actions: [
                {
                  name: 'sync',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return {} }' },
                },
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()
        const res = await request.get('/api/automations')
        const automations = await res.json()
        const daily = automations.find((a: { name: string }) => a.name === 'daily-sync')
        expect(daily).toBeDefined()
        expect(typeof daily.trigger.nextRunAt).toBe('string')
        expect(daily.trigger.nextRunAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
      })

      await test.step('APP-AUTOMATION-TRIGGER-SCHEDULE-010: nextRunAt is DST-aware across timezones', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'utc-noon',
              trigger: { type: 'cron', expression: '0 12 * * *', timezone: 'UTC' },
              actions: [
                {
                  name: 'noop',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return {} }' },
                },
              ],
            },
            {
              name: 'ny-noon',
              trigger: { type: 'cron', expression: '0 12 * * *', timezone: 'America/New_York' },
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
        const res = await request.get('/api/automations')
        const automations = await res.json()
        const utc = automations.find((a: { name: string }) => a.name === 'utc-noon')
        const ny = automations.find((a: { name: string }) => a.name === 'ny-noon')

        expect(typeof utc?.trigger.nextRunAt).toBe('string')
        expect(typeof ny?.trigger.nextRunAt).toBe('string')

        const utcMs = new Date(utc.trigger.nextRunAt).getTime()
        const nyMs = new Date(ny.trigger.nextRunAt).getTime()
        const dayMs = 24 * 3600 * 1000
        const rawDelta = Math.abs(nyMs - utcMs) % dayMs
        const intraDayDelta = Math.min(rawDelta, dayMs - rawDelta)

        expect(intraDayDelta).toBeGreaterThanOrEqual(4 * 3600 * 1000)
        expect(intraDayDelta).toBeLessThanOrEqual(5 * 3600 * 1000)
      })

      await test.step('APP-AUTOMATION-TRIGGER-SCHEDULE-011: omitted timezone equals explicit UTC', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'explicit-utc',
              trigger: { type: 'cron', expression: '0 12 * * *', timezone: 'UTC' },
              actions: [
                {
                  name: 'noop',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return {} }' },
                },
              ],
            },
            {
              name: 'implicit-utc',
              trigger: { type: 'cron', expression: '0 12 * * *' },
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
        const res = await request.get('/api/automations')
        const automations = await res.json()
        const explicit = automations.find((a: { name: string }) => a.name === 'explicit-utc')
        const implicit = automations.find((a: { name: string }) => a.name === 'implicit-utc')

        expect(typeof explicit?.trigger.nextRunAt).toBe('string')
        expect(typeof implicit?.trigger.nextRunAt).toBe('string')

        const delta = Math.abs(
          new Date(explicit.trigger.nextRunAt).getTime() -
            new Date(implicit.trigger.nextRunAt).getTime()
        )
        expect(delta).toBeLessThan(1000)
      })

      await test.step('APP-AUTOMATION-TRIGGER-SCHEDULE-012: cron-triggered automation actually fires', async () => {
        // One boot serves 012, 017 and 018: the history-none ticks run beside
        // the tick counter.
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'heartbeats',
              fields: [{ id: 1, name: 'source', type: 'single-line-text' }],
            },
          ],
          automations: [
            {
              name: 'tick-counter',
              trigger: { type: 'cron', expression: '*/2 * * * * *', timezone: 'UTC' },
              actions: [
                {
                  name: 'tick',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return { ok: true } }' },
                },
              ],
            },
            {
              name: 'uptime-tick',
              trigger: { type: 'cron', expression: '* * * * * *', history: 'none' },
              actions: [
                {
                  name: 'beat',
                  type: 'record',
                  operator: 'create',
                  props: { table: 'heartbeats', data: { source: 'unlogged' } },
                },
              ],
            },
            {
              name: 'uptime-tick-logged',
              trigger: { type: 'cron', expression: '* * * * * *', history: 'minimal' },
              actions: [
                {
                  name: 'beat',
                  type: 'record',
                  operator: 'create',
                  props: { table: 'heartbeats', data: { source: 'logged' } },
                },
              ],
            },
            {
              name: 'billing-api-probe',
              trigger: { type: 'cron', expression: '* * * * * *', history: 'none' },
              actions: [
                {
                  name: 'probe',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: 'async function execute() { throw new Error("billing-api.internal unreachable after 3 attempts") }',
                  },
                },
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()

        // Poll for a COMPLETED run, not merely a run: one still in flight is not
        // yet the observable event this step waits for.
        await expect
          .poll(() => completedRunsOf(request, 'tick-counter'), { timeout: 15_000 })
          .toBeGreaterThan(0)
      })

      await test.step('APP-AUTOMATION-TRIGGER-SCHEDULE-017: a history none tick keeps no row for a run that succeeds', async () => {
        const heartbeatsFrom = async (source: string): Promise<number> =>
          Number(
            (
              await executeQuery(
                'SELECT CAST(COUNT(*) AS INTEGER) AS count FROM heartbeats WHERE source = $1',
                [source]
              )
            ).rows[0]?.count ?? 0
          )
        await expect
          .poll(() => heartbeatsFrom('unlogged'), { timeout: 15_000 })
          .toBeGreaterThanOrEqual(3)
        await expect.poll(() => countRunsByName(executeQuery, 'uptime-tick')).toBe(0)
        expect(await heartbeatsFrom('logged')).toBeGreaterThan(0)
        expect(await countRunsByName(executeQuery, 'uptime-tick-logged')).toBeGreaterThan(0)
      })

      await test.step('APP-AUTOMATION-TRIGGER-SCHEDULE-018: a history none tick still records a failed run, minimal', async () => {
        // A run is recorded when it starts: wait for one that has finished.
        await expect
          .poll(async () => (await finishedProbeRuns(executeQuery)).length, { timeout: 15_000 })
          .toBeGreaterThanOrEqual(1)
        const runs = await finishedProbeRuns(executeQuery)
        expect(runs.length).toBeGreaterThanOrEqual(1)
        for (const run of runs) {
          expect(run.status, `run ${run.id}`).toBe('failed')
          expect(run.error, `run ${run.id}`).toContain('billing-api.internal unreachable')
          expect(run.triggerData, `run ${run.id}`).toBeNull()
          expect(await findRunSteps(executeQuery, run.id), `steps of ${run.id}`).toEqual([])
        }
      })

      await test.step('APP-AUTOMATION-TRIGGER-SCHEDULE-013: scheduler lifecycle — no zombie timers after teardown', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'lifecycle-tick',
                trigger: { type: 'cron', expression: '*/2 * * * * *', timezone: 'UTC' },
                actions: [
                  {
                    name: 'tick',
                    type: 'code',
                    operator: 'runTypescript',
                    props: { code: 'async function execute() { return { ok: true } }' },
                  },
                ],
              },
            ],
          },
          // The 012 boot declared a table this config drops: start on a fresh database.
          // Its every-second ticks stop before this boot, so none of their runs
          // lands in the new database against definitions it does not hold.
          { freshDatabase: true, stopPreviousFirst: true }
        )
        await createAuthenticatedAdmin()

        // Wait for the first tick as a recorded run, not after a fixed sleep.
        await expect
          .poll(async () => (await runsOf(request, 'lifecycle-tick')).length, {
            timeout: 15_000,
          })
          .toBeGreaterThan(0)

        // Restart with empty automations — leaked scheduler would keep firing.
        // The old server stops first: a tick it had in flight cannot write its
        // run against the definitions this boot recreates.
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [],
          },
          { stopPreviousFirst: true }
        )
        await createAuthenticatedAdmin()

        const settleStartRes = await request.get(
          '/api/automations/runs?automationName=lifecycle-tick'
        )
        const settleStartBody = (await settleStartRes.json()) as { runs: Array<unknown> }
        const runsAtRestart = settleStartBody.runs.length

        await new Promise((resolve) => setTimeout(resolve, 4000))

        const settleEndRes = await request.get(
          '/api/automations/runs?automationName=lifecycle-tick'
        )
        const settleEndBody = (await settleEndRes.json()) as { runs: Array<unknown> }
        const runsAfterWait = settleEndBody.runs.length

        expect(runsAfterWait - runsAtRestart).toBeLessThanOrEqual(1)
      })

      await test.step('APP-AUTOMATION-TRIGGER-SCHEDULE-014: cron automation can be manually invoked on demand', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'run-now-sync',
              trigger: { type: 'cron', expression: '0 3 * * *', timezone: 'UTC' },
              actions: [
                {
                  name: 'sync',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return { invokedOnDemand: true } }' },
                },
              ],
            },
            // The nightly stock count of APP-AUTOMATION-TRIGGER-SCHEDULE-023: twelve seconds.
            {
              name: 'nightly-stock-count',
              trigger: { type: 'cron', expression: '0 2 * * *', timezone: 'Europe/Paris' },
              actions: [
                {
                  name: 'count',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    timeout: 30_000,
                    code: "async function execute() { await new Promise((resolve) => setTimeout(resolve, 12000)); return { counted: 'AISLE-1-TO-14' } }",
                  },
                },
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()
        const response = await request.post('/api/automations/run-now-sync/trigger', { data: {} })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.status).toBe('completed')
        expect(body.output?.invokedOnDemand).toBe(true)
      })

      await test.step('APP-AUTOMATION-TRIGGER-SCHEDULE-023: a schedule run on demand still running answers 202 inside the idle guard, and completes', async () => {
        const sentAt = Date.now()
        const answer = await request.post('/api/automations/nightly-stock-count/trigger', {
          data: {},
          timeout: 30_000,
        })
        expect(answer.status(), await answer.text()).toBe(202)
        expect(Date.now() - sentAt).toBeLessThan(10_000)
        const body = (await answer.json()) as Readonly<Record<string, unknown>>
        expect(Object.keys(body).sort()).toEqual(['runId', 'status'])
        expect(body['status']).toBe('running')
        const runId = String(body['runId'])
        await expect
          .poll(
            async () =>
              (
                (await (await request.get(`/api/automations/runs/${runId}`)).json()) as {
                  readonly status?: string
                }
              ).status,
            { timeout: 40_000 }
          )
          .toBe('completed')
        const run = (await (await request.get(`/api/automations/runs/${runId}`)).json()) as {
          readonly steps: readonly { readonly name: string; readonly output?: unknown }[]
        }
        expect(run.steps.find((step) => step.name === 'count')?.output).toEqual({
          counted: 'AISLE-1-TO-14',
        })
      })

      await test.step('APP-AUTOMATION-TRIGGER-SCHEDULE-015: on-demand cron invocation is operator-gated', async () => {
        // Re-boot WITHOUT authenticating so the caller is anonymous.
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'gated-sync',
              trigger: { type: 'cron', expression: '0 3 * * *', timezone: 'UTC' },
              actions: [
                {
                  name: 'sync',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return { invokedOnDemand: true } }' },
                },
              ],
            },
          ],
        })
        // Defensive against session bleed: the server reboot reuses the same DB,
        // so the admin user + session from the prior SCHEDULE-014 step persist
        // in the shared cookie jar. Sign out so the on-demand call is genuinely
        // anonymous.
        await signOut()
        const response = await request.post('/api/automations/gated-sync/trigger', { data: {} })
        // An unauthorized on-demand run is rejected with 404, never 403: every rejection branch
        // of `manualTriggerErrorResponse` (AutomationNotFound, AutomationNotManualTriggered — the
        // cron case here — and AutomationManualRoleRequired) answers 404 for S1 anti-enumeration,
        // and `/api/automations/*` carries `authMiddleware` without `requireAuth()`, so no
        // 401/403 can originate upstream either.
        expect(response.status()).toBe(404)
      })

      await test.step('APP-AUTOMATION-TRIGGER-SCHEDULE-020: validate refuses a phrase outside the grammar, naming it and the cron alternative, and accepts a loose one', async () => {
        const [blueMoon, tooMany, loose] = await Promise.all([
          validatePhrase('every blue moon'),
          validatePhrase('every 61 minutes'),
          validatePhrase('Every Weekday at 9:30am'),
        ])
        expect(blueMoon.exitCode).not.toBe(0)
        expect(blueMoon.out).toContain('every blue moon')
        expect(blueMoon.out).toContain('cron')
        expect(tooMany.exitCode).not.toBe(0)
        expect(tooMany.out).toContain('every 61 minutes')
        expect(loose.exitCode, loose.out).toBe(0)
      })

      await test.step('APP-AUTOMATION-TRIGGER-SCHEDULE-022: validate refuses a count that does not divide its unit, naming the nearest counts that work', async () => {
        const [sevenMinutes, fortyFiveSeconds, twentyThreeHours, sixMinutes, eightHours] =
          await Promise.all([
            validatePhrase('every 7 minutes'),
            validatePhrase('every 45 seconds'),
            validatePhrase('every 23 hours'),
            validatePhrase('every 6 minutes'),
            validatePhrase('every 8 hours'),
          ])
        expect(sevenMinutes.exitCode).not.toBe(0)
        expect(sevenMinutes.out).toContain('every 7 minutes')
        expect(sevenMinutes.out).toContain('every 6 minutes')
        expect(sevenMinutes.out).toContain('every 10 minutes')
        expect(fortyFiveSeconds.exitCode).not.toBe(0)
        expect(fortyFiveSeconds.out).toContain('every 45 seconds')
        expect(fortyFiveSeconds.out).toContain('every 30 seconds')
        expect(twentyThreeHours.exitCode).not.toBe(0)
        expect(twentyThreeHours.out).toContain('every 23 hours')
        expect(twentyThreeHours.out).toContain('every 12 hours')
        expect(sixMinutes.exitCode, sixMinutes.out).toBe(0)
        expect(eightHours.exitCode, eightHours.out).toBe(0)
      })

      await test.step('APP-AUTOMATION-TRIGGER-SCHEDULE-019: a schedule in words runs when the phrase says', async () => {
        await startServerWithSchema(
          {
            name: 'office-routines',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              phraseAutomation('weekly-plan', 'every monday at 8:00'),
              phraseAutomation('monthly-invoices', 'on the 1st of every month at 07:00'),
              phraseAutomation('queue-watch', 'every 2 seconds'),
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        const next = await nextRuns(request)
        expect(wallClock(next['weekly-plan']!, 'UTC')).toEqual({ weekday: 'Mon', time: '08:00' })
        expect(next['monthly-invoices']!.getUTCDate()).toBe(1)
      })

      await test.step('APP-AUTOMATION-TRIGGER-SCHEDULE-021: an automation scheduled every few seconds in words runs on the live scheduler', async () => {
        await expect
          .poll(() => completedRunsOf(request, 'queue-watch'), { timeout: 15_000 })
          .toBeGreaterThan(0)
      })

      await test.step('APP-AUTOMATION-TRIGGER-SCHEDULE-028: two servers on one PostgreSQL database run a schedule once per tick', async () => {
        test.setTimeout(testInfo.timeout + 45_000)
        await startServerWithSchema(
          {
            name: 'clinic-reminders',
            tables: [
              {
                id: 1,
                name: 'reminder_digests',
                fields: [{ id: 1, name: 'channel', type: 'single-line-text' }],
              },
            ],
            automations: [
              {
                name: 'appointment-reminder-digest',
                trigger: { type: 'cron', expression: '*/2 * * * * *' },
                actions: [
                  {
                    name: 'writeDigest',
                    type: 'record',
                    operator: 'create',
                    props: { table: 'reminder_digests', data: { channel: 'sms' } },
                  },
                ],
              },
            ],
          },
          // The every-two-seconds queue watch of 019 stops before this boot.
          { freshDatabase: true, stopPreviousFirst: true }
        )
        const peer = await startPeerServer()
        const automation = 'appointment-reminder-digest'
        const peerUpSince = await databaseNow(executeQuery)
        const runsWhenPeerUp = (await runsAndClaims(executeQuery, automation)).runs
        await expect
          .poll(
            async () => (await runsAndClaims(executeQuery, automation, peerUpSince)).claimsSince,
            { timeout: 30_000 }
          )
          .toBeGreaterThanOrEqual(5)
        expect((await peer.request.get('/api/health')).status()).toBe(200)
        const { runs, claims } = await runsAndClaims(executeQuery, automation)
        expect(runs).toBeGreaterThan(runsWhenPeerUp)
        expect(runs, `${runs} runs for ${claims} claimed ticks`).toBeLessThanOrEqual(claims)
        await peer.stop()
      })

      await test.step('APP-AUTOMATION-TRIGGER-SCHEDULE-029: a tick whose claim the database refuses is skipped, never run late, and counted as automation_ticks_skipped_total', async () => {
        test.setTimeout(testInfo.timeout + 60_000)
        const scrapeToken = 'clinic-ops-metrics-scrape-7f3c9a2e41b8d605'
        await startServerWithSchema(
          {
            name: 'clinic-reminders',
            tables: [
              {
                id: 1,
                name: 'reminder_digests',
                fields: [{ id: 1, name: 'channel', type: 'single-line-text' }],
              },
            ],
            automations: [
              {
                name: 'appointment-reminder-digest',
                trigger: { type: 'cron', expression: '*/2 * * * * *' },
                actions: [
                  {
                    name: 'writeDigest',
                    type: 'record',
                    operator: 'create',
                    props: { table: 'reminder_digests', data: { channel: 'sms' } },
                  },
                ],
              },
            ],
          },
          // The digest of 028 ticks every two seconds: it stops before this boot.
          {
            freshDatabase: true,
            stopPreviousFirst: true,
            env: { SOVRIUM_METRICS_TOKEN: scrapeToken },
          }
        )
        const runs = async (): Promise<number> =>
          Number(
            (
              await executeQuery(
                `SELECT CAST(COUNT(*) AS INTEGER) AS n
                   FROM system.automation_runs r
                   JOIN system.automation_definitions d ON d.id = r.automation_id
                  WHERE d.name = $1`,
                ['appointment-reminder-digest']
              )
            ).rows[0]?.n
          )
        const skipped = async (): Promise<number> => {
          const exposition = await (
            await request.get('/api/metrics', {
              headers: { Authorization: `Bearer ${scrapeToken}` },
            })
          ).text()
          const sample = exposition
            .split('\n')
            .find(
              (line) =>
                line.startsWith('automation_ticks_skipped_total{') &&
                line.includes('automation="appointment-reminder-digest"')
            )
          return sample === undefined ? 0 : Number(sample.trim().split(/\s+/).at(-1))
        }
        await expect.poll(runs, { timeout: 20_000 }).toBeGreaterThanOrEqual(1)
        expect(await skipped()).toBe(0)
        await executeQuery(
          `CREATE OR REPLACE FUNCTION refuse_cron_tick_claim() RETURNS trigger AS $$
           BEGIN RAISE EXCEPTION 'claims are refused'; END $$ LANGUAGE plpgsql`
        )
        await executeQuery(
          `CREATE TRIGGER refuse_cron_tick_claim BEFORE INSERT ON system.automation_cron_ticks
             FOR EACH ROW EXECUTE FUNCTION refuse_cron_tick_claim()`
        )
        await expect.poll(skipped, { timeout: 20_000 }).toBeGreaterThanOrEqual(1)
        const runsWhenRefused = await runs()
        const skippedWhenRefused = await skipped()
        await expect
          .poll(skipped, { timeout: 30_000 })
          .toBeGreaterThanOrEqual(skippedWhenRefused + 3)
        expect(await runs()).toBe(runsWhenRefused)
        await executeQuery('DROP TRIGGER refuse_cron_tick_claim ON system.automation_cron_ticks')
        await expect.poll(runs, { timeout: 20_000 }).toBeGreaterThanOrEqual(runsWhenRefused + 2)
        const late = await ticksClaimedLate(executeQuery, 'appointment-reminder-digest')
        expect(late, `ticks claimed after they fell due: ${JSON.stringify(late)}`).toEqual([])
        const ledger = await runsAndClaims(executeQuery, 'appointment-reminder-digest')
        expect(
          ledger.runs,
          `${ledger.runs} runs for ${ledger.claims} claimed ticks`
        ).toBeLessThanOrEqual(ledger.claims)
      })

      // The sprint criteria share one boot of their own app, on a fresh
      // database, and run in the order a team lives them.
      // The digest of 029 ticks every two seconds: it stops before this boot.
      await startServerWithSchema(SPRINTS_APP, { freshDatabase: true, stopPreviousFirst: true })
      const sprints = await setUpSprintWorld(request, createAuthenticatedAdmin)

      await test.step('APP-AUTOMATION-TRIGGER-SCHEDULE-024: when a sprint has ended, the rollover moves its unfinished tasks to the next sprint and leaves its finished tasks', async () => {
        await expectUnfinishedTasksMovedToNextSprint(request, sprints)
      })

      await test.step('APP-AUTOMATION-TRIGGER-SCHEDULE-025: a moved task is not moved again, and a later sprint ending moves its own unfinished tasks', async () => {
        await expectRolloverRepeatsSafelyAndFollowsLaterSprints(request, sprints)
      })

      await test.step('APP-AUTOMATION-TRIGGER-SCHEDULE-026: with no next sprint the tasks stay and no sprint is created, until the next sprint is planned', async () => {
        await expectNoNextSprintLeavesTasks(request, sprints)
      })

      await test.step("APP-AUTOMATION-TRIGGER-SCHEDULE-027: the rollover runs as the app, while a member can neither set a task's sprint nor run it on demand", async () => {
        await expectRolloverRunsAsTheAppAndMembersCannotMoveTasks(
          request,
          createAuthenticatedMember,
          signIn
        )
      })
    }
  )
})

// ── A schedule in plain English (APP-AUTOMATION-TRIGGER-SCHEDULE-019..021) ──
//
// Supabase Cron takes a schedule in cron syntax or in natural language. A cron
// trigger's `expression` takes a short English phrase from a fixed grammar,
// translated to the cron expression it means when the config loads.

/** One cron automation per phrase, doing nothing but being scheduled. */
const phraseAutomation = (name: string, expression: string, timezone = 'UTC') => ({
  name,
  trigger: { type: 'cron' as const, expression, timezone },
  actions: [
    {
      name: 'noop',
      type: 'code' as const,
      operator: 'runTypescript' as const,
      props: { code: 'async function execute() { return { ok: true } }' },
    },
  ],
})

/** The next run the automation list announces for each automation, by name. */
async function nextRuns(request: APIRequestContext): Promise<Readonly<Record<string, Date>>> {
  const response = await request.get('/api/automations')
  expect(response.status()).toBe(200)
  const list = (await response.json()) as readonly {
    readonly name: string
    readonly trigger: { readonly nextRunAt?: string }
  }[]
  return Object.fromEntries(
    list.map((automation) => [automation.name, new Date(String(automation.trigger.nextRunAt))])
  )
}

/** The weekday, hour and minute of an instant as a clock in `timeZone` reads it. */
const wallClock = (at: Date, timeZone: string) => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at)
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return { weekday: part('weekday'), time: `${part('hour')}:${part('minute')}` }
}

const HOUR = 3_600_000

/** The office's config with one automation scheduled by `expression` (SCHEDULE-020). */
const officeConfig = (expression: string) =>
  JSON.stringify({
    name: 'office-routines',
    automations: [phraseAutomation('routine', expression)],
  })

/** `sovrium validate` on the office scheduled by `expression` (SCHEDULE-020). */
async function validatePhrase(
  expression: string
): Promise<{ exitCode: number | null; out: string }> {
  const path = await createTempConfigFile(officeConfig(expression), 'json')
  try {
    const { exitCode, stdout, stderr } = await captureCliCommand('validate', [path])
    return { exitCode, out: `${stdout}\n${stderr}` }
  } finally {
    await cleanupTempConfigFile(path)
  }
}

test.describe('US-AUTOMATIONS-TRIGGERS-SCHEDULE: a schedule in plain English', () => {
  test(
    'APP-AUTOMATION-TRIGGER-SCHEDULE-019: A cron trigger whose expression is a phrase of the schedule grammar runs when the phrase says, in its timezone: every weekday, a named day, every day, a day of the month and every few minutes',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an office whose automations are scheduled in words
      await startServerWithSchema({
        name: 'office-routines',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          phraseAutomation('morning-brief', 'every weekday at 09:30', 'Europe/Paris'),
          phraseAutomation('weekly-plan', 'every monday at 8:00'),
          phraseAutomation('evening-backup', 'every day at 6pm'),
          phraseAutomation('monthly-invoices', 'on the 1st of every month at 07:00'),
          phraseAutomation('queue-check', 'every 15 minutes'),
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: the automation list announces their next runs
      const next = await nextRuns(request)
      const now = Date.now()

      // THEN: the brief runs at 09:30 Paris time on a weekday, within three days
      const brief = wallClock(next['morning-brief']!, 'Europe/Paris')
      expect(brief.time).toBe('09:30')
      expect(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']).toContain(brief.weekday)
      expect(next['morning-brief']!.getTime() - now).toBeLessThanOrEqual(73 * HOUR)

      // AND: the plan on a Monday at 08:00, the backup at 18:00 within a day,
      // the invoices on the first of a month at 07:00
      expect(wallClock(next['weekly-plan']!, 'UTC')).toEqual({ weekday: 'Mon', time: '08:00' })
      expect(wallClock(next['evening-backup']!, 'UTC').time).toBe('18:00')
      expect(next['evening-backup']!.getTime() - now).toBeLessThanOrEqual(24 * HOUR)
      expect(next['monthly-invoices']!.getUTCDate()).toBe(1)
      expect(wallClock(next['monthly-invoices']!, 'UTC').time).toBe('07:00')

      // AND: the queue check on the next quarter hour
      const check = next['queue-check']!
      expect(check.getUTCMinutes() % 15).toBe(0)
      expect(check.getUTCSeconds()).toBe(0)
      expect(check.getTime() - now).toBeLessThanOrEqual(15 * 60_000)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-SCHEDULE-020: Validate refuses a phrase outside the schedule grammar or out of range, naming it and pointing to a cron expression, and accepts the grammar in any case with a 12-hour time',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: an office scheduling in words, once outside the grammar, once
      // past an hour's minutes, and once in the grammar written loosely

      // WHEN: each is validated
      const [blueMoon, tooMany, loose] = await Promise.all([
        validatePhrase('every blue moon'),
        validatePhrase('every 61 minutes'),
        validatePhrase('Every Weekday at 9:30am'),
      ])

      // THEN: the first two are refused, naming the phrase and the cron alternative
      expect(blueMoon.exitCode).not.toBe(0)
      expect(blueMoon.out).toContain('every blue moon')
      expect(blueMoon.out).toContain('cron')
      expect(tooMany.exitCode).not.toBe(0)
      expect(tooMany.out).toContain('every 61 minutes')

      // AND: the grammar is read without regard to case, with a 12-hour time
      expect(loose.exitCode, loose.out).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-SCHEDULE-021: An automation scheduled every few seconds in words runs on the live scheduler',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      test.setTimeout(30_000)

      // GIVEN: a queue watcher scheduled every 2 seconds, in words
      await startServerWithSchema({
        name: 'office-routines',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [phraseAutomation('queue-watch', 'every 2 seconds')],
      })
      await createAuthenticatedAdmin()

      // WHEN: the scheduler ticks
      // THEN: a run it started completes
      await expect
        .poll(() => completedRunsOf(request, 'queue-watch'), { timeout: 15_000 })
        .toBeGreaterThan(0)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-SCHEDULE-022: Validate refuses a phrase whose count does not divide its unit, every 7 minutes, every 45 seconds or every 23 hours, naming the phrase and the nearest counts that work, and accepts every 6 minutes and every 8 hours',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: an office scheduling in counts its clock does not divide evenly,
      // and in counts it does

      // WHEN: each is validated
      const [sevenMinutes, fortyFiveSeconds, twentyThreeHours, sixMinutes, eightHours] =
        await Promise.all([
          validatePhrase('every 7 minutes'),
          validatePhrase('every 45 seconds'),
          validatePhrase('every 23 hours'),
          validatePhrase('every 6 minutes'),
          validatePhrase('every 8 hours'),
        ])

      // THEN: the first three are refused, each naming its phrase and the
      // nearest counts that divide its unit
      expect(sevenMinutes.exitCode).not.toBe(0)
      expect(sevenMinutes.out).toContain('every 7 minutes')
      expect(sevenMinutes.out).toContain('every 6 minutes')
      expect(sevenMinutes.out).toContain('every 10 minutes')
      expect(fortyFiveSeconds.exitCode).not.toBe(0)
      expect(fortyFiveSeconds.out).toContain('every 45 seconds')
      expect(fortyFiveSeconds.out).toContain('every 30 seconds')
      expect(twentyThreeHours.exitCode).not.toBe(0)
      expect(twentyThreeHours.out).toContain('every 23 hours')
      expect(twentyThreeHours.out).toContain('every 12 hours')

      // AND: counts that divide their unit are accepted
      expect(sixMinutes.exitCode, sixMinutes.out).toBe(0)
      expect(eightHours.exitCode, eightHours.out).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-SCHEDULE-023: a schedule run on demand whose run is still running when the request budget runs out answers 202 with the run id before the idle guard would cut it, and the run completes with its output',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      test.setTimeout(90_000)
      // GIVEN: a warehouse whose nightly stock count takes twelve seconds, run
      // on a schedule only, and its admin
      await startServerWithSchema({
        name: 'entrepot-lefevre',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        automations: [
          {
            name: 'nightly-stock-count',
            trigger: { type: 'cron' as const, expression: '0 2 * * *', timezone: 'Europe/Paris' },
            actions: [
              {
                name: 'count',
                type: 'code' as const,
                operator: 'runTypescript' as const,
                props: {
                  timeout: 30_000,
                  code: "async function execute() { await new Promise((resolve) => setTimeout(resolve, 12000)); return { counted: 'AISLE-1-TO-14' } }",
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'paul@entrepot-lefevre.test' })

      // WHEN: the admin runs the count now, without waiting for the night
      const sentAt = Date.now()
      const answer = await request.post('/api/automations/nightly-stock-count/trigger', {
        data: {},
        timeout: 30_000,
      })
      const answeredAfterMs = Date.now() - sentAt

      // THEN: it is answered 202, inside the 10-second idle guard, while the run runs
      expect(answer.status(), await answer.text()).toBe(202)
      expect(answeredAfterMs).toBeLessThan(10_000)
      const body = (await answer.json()) as Readonly<Record<string, unknown>>
      expect(Object.keys(body).sort()).toEqual(['runId', 'status'])
      expect(body['status']).toBe('running')
      expect(typeof body['runId']).toBe('string')

      // AND: the run goes on in the background and completes, its output kept
      const runId = String(body['runId'])
      await expect
        .poll(
          async () =>
            (
              (await (await request.get(`/api/automations/runs/${runId}`)).json()) as {
                readonly status?: string
              }
            ).status,
          { timeout: 40_000 }
        )
        .toBe('completed')
      const run = (await (await request.get(`/api/automations/runs/${runId}`)).json()) as {
        readonly steps: readonly { readonly name: string; readonly output?: unknown }[]
      }
      expect(run.steps.find((step) => step.name === 'count')?.output).toEqual({
        counted: 'AISLE-1-TO-14',
      })
    }
  )
})

// ── Sprints that roll their unfinished tasks over (APP-AUTOMATION-TRIGGER-SCHEDULE-024..027) ──
//
// A recipe built only from what ships: a `sprints` table with a start and an
// end date, a `tasks` table whose tasks belong to a sprint and carry a status,
// and a cron automation that walks every sprint whose end date has passed,
// finds the next sprint (the earliest one starting after that end and not yet
// ended) and moves the ended sprint's unfinished tasks into it. "Unfinished"
// is any status other than Done. With no next sprint the tasks stay and no
// sprint is created. The manual's recipe runs every night; here the schedule is
// one that never comes round during a run (03:00 on 1 January), and an admin's
// "run now" stands for each fire: it runs the same chain, as the app.

const SPRINT_LEAD = {
  email: 'nadia.okafor@example.com',
  password: 'SprintLead2026!',
  name: 'Nadia Okafor',
}
const SPRINT_MEMBER = {
  email: 'lina.moreau@example.com',
  password: 'SprintTeam2026!',
  name: 'Lina Moreau',
}

/** The recipe's automation: move each ended sprint's unfinished tasks to the next sprint. */
const rollOverSprints = {
  name: 'roll-over-sprints',
  trigger: { type: 'cron', expression: '0 3 1 1 *', timezone: 'UTC' },
  actions: [
    {
      name: 'endedSprints',
      type: 'record',
      operator: 'list',
      props: {
        table: 'sprints',
        filter: {
          conditions: [{ field: 'ends_on', operator: 'lessThan', value: '{{today "UTC"}}' }],
        },
        sort: [{ field: 'ends_on', direction: 'asc' }],
        limit: 500,
      },
    },
    {
      name: 'eachEndedSprint',
      type: 'loop',
      operator: 'each',
      props: {
        items: '{{endedSprints.records}}',
        actions: [
          {
            name: 'nextSprint',
            type: 'record',
            operator: 'list',
            props: {
              table: 'sprints',
              filter: {
                logic: 'and',
                conditions: [
                  { field: 'starts_on', operator: 'greaterThan', value: '{{loop.item.ends_on}}' },
                  { field: 'ends_on', operator: 'greaterThanOrEqual', value: '{{today "UTC"}}' },
                ],
              },
              sort: [{ field: 'starts_on', direction: 'asc' }],
              limit: 1,
            },
          },
          {
            name: 'intoNextSprint',
            type: 'loop',
            operator: 'each',
            props: {
              items: '{{nextSprint.records}}',
              actions: [
                {
                  name: 'moveUnfinished',
                  type: 'record',
                  operator: 'update',
                  props: {
                    table: 'tasks',
                    filter: {
                      logic: 'and',
                      conditions: [
                        {
                          field: 'sprint',
                          operator: 'equals',
                          value: '{{loops.eachEndedSprint.item.id}}',
                        },
                        { field: 'status', operator: 'notEquals', value: 'Done' },
                      ],
                    },
                    data: { sprint: '{{loop.item.id}}' },
                  },
                },
              ],
            },
          },
        ],
      },
    },
  ],
} as const

/** A team that plans in sprints: admins plan sprints and assign tasks, members work them. */
const SPRINTS_APP = {
  name: 'atelier-sprints',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'sprints',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        { id: 2, name: 'starts_on', type: 'date', required: true },
        { id: 3, name: 'ends_on', type: 'date', required: true },
      ],
      permissions: {
        read: 'authenticated',
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
      },
    },
    {
      id: 2,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'status',
          type: 'single-select',
          options: ['To do', 'In progress', 'Done'],
          default: 'To do',
          required: true,
        },
        {
          id: 3,
          name: 'sprint',
          type: 'relationship',
          relatedTable: 'sprints',
          relationType: 'many-to-one',
          displayField: 'name',
        },
      ],
      permissions: {
        read: 'authenticated',
        create: 'authenticated',
        update: 'authenticated',
        fields: [{ field: 'sprint', write: ['admin'] }],
      },
    },
  ],
  automations: [rollOverSprints],
} as const

/** The date `days` from today, in UTC, as a date field stores it. */
const dayFromToday = (days: number): string =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

/** Plan a sprint as the signed-in admin; answers its id. */
async function planSprint(
  request: APIRequestContext,
  name: string,
  startsIn: number,
  endsIn: number
): Promise<string> {
  const created = await request.post('/api/tables/sprints/records', {
    data: { fields: { name, starts_on: dayFromToday(startsIn), ends_on: dayFromToday(endsIn) } },
  })
  expect(created.status(), await created.text()).toBe(201)
  return String(((await created.json()) as { readonly id: string | number }).id)
}

/** Change a sprint's dates as the signed-in admin, as a lead closing it early does. */
async function replanSprint(
  request: APIRequestContext,
  id: string,
  dates: { readonly startsIn?: number; readonly endsIn?: number }
): Promise<void> {
  const fields = {
    ...(dates.startsIn === undefined ? {} : { starts_on: dayFromToday(dates.startsIn) }),
    ...(dates.endsIn === undefined ? {} : { ends_on: dayFromToday(dates.endsIn) }),
  }
  const changed = await request.patch(`/api/tables/sprints/records/${id}`, { data: { fields } })
  expect(changed.status(), await changed.text()).toBe(200)
}

/** File a task in a sprint as the signed-in admin; answers its id. */
async function fileTask(
  request: APIRequestContext,
  title: string,
  status: 'To do' | 'In progress' | 'Done',
  sprintId: string
): Promise<string> {
  const created = await request.post('/api/tables/tasks/records', {
    data: { fields: { title, status, sprint: Number(sprintId) } },
  })
  expect(created.status(), await created.text()).toBe(201)
  return String(((await created.json()) as { readonly id: string | number }).id)
}

interface TaskRow {
  readonly id: string
  readonly sprint: string
  readonly status: string
  readonly updatedAt: string
}

/** Every task, by title: the sprint it belongs to, its status and when it last changed. */
async function tasksByTitle(
  request: APIRequestContext
): Promise<Readonly<Record<string, TaskRow>>> {
  const response = await request.get('/api/tables/tasks/records?limit=100')
  expect(response.status(), await response.text()).toBe(200)
  const { records } = (await response.json()) as {
    readonly records: readonly {
      readonly id: string | number
      readonly updatedAt: string
      readonly fields: { readonly title: string; readonly status: string; readonly sprint: unknown }
    }[]
  }
  return Object.fromEntries(
    records.map((r) => [
      r.fields.title,
      {
        id: String(r.id),
        sprint: String(r.fields.sprint ?? ''),
        status: r.fields.status,
        updatedAt: r.updatedAt,
      },
    ])
  )
}

/** The sprint each task belongs to, by title. */
async function sprintOfEachTask(
  request: APIRequestContext
): Promise<Readonly<Record<string, string>>> {
  const tasks = await tasksByTitle(request)
  return Object.fromEntries(Object.entries(tasks).map(([title, task]) => [title, task.sprint]))
}

/** How many sprints are planned. */
async function sprintCount(request: APIRequestContext): Promise<number> {
  const response = await request.get('/api/tables/sprints/records?limit=100')
  expect(response.status(), await response.text()).toBe(200)
  return ((await response.json()) as { readonly records: readonly unknown[] }).records.length
}

/** The signed-in admin runs the rollover now, as each nightly fire would run it. */
async function rollOverNow(request: APIRequestContext): Promise<void> {
  const fired = await request.post('/api/automations/roll-over-sprints/trigger', { data: {} })
  expect(fired.status(), await fired.text()).toBe(200)
  expect(((await fired.json()) as { readonly status: string }).status).toBe('completed')
}

/** The sprints of the team, and the tasks filed in them. */
interface SprintWorld {
  readonly sprint41: string
  readonly sprint42: string
  readonly sprint43: string
}

/**
 * Nadia, the lead (admin), plans three sprints: sprint 41 ended three weeks
 * ago, sprint 42 is running, sprint 43 comes next. She files three tasks in
 * sprint 41 (one Done, one In progress, one To do) and one in sprint 42.
 * Leaves Nadia signed in. Expects a booted `SPRINTS_APP`.
 */
async function setUpSprintWorld(
  request: APIRequestContext,
  createAuthenticatedAdmin: (data: typeof SPRINT_LEAD) => Promise<unknown>
): Promise<SprintWorld> {
  await createAuthenticatedAdmin(SPRINT_LEAD)
  const sprint41 = await planSprint(request, 'Sprint 41', -30, -21)
  const sprint42 = await planSprint(request, 'Sprint 42', -20, 5)
  const sprint43 = await planSprint(request, 'Sprint 43', 6, 20)
  await fileTask(request, 'Write the release notes', 'Done', sprint41)
  await fileTask(request, 'Fix the invoice rounding', 'In progress', sprint41)
  await fileTask(request, 'Review the onboarding copy', 'To do', sprint41)
  await fileTask(request, 'Plan the sprint demo', 'To do', sprint42)
  return { sprint41, sprint42, sprint43 }
}

/**
 * -024: once sprint 41 has ended, one run moves its unfinished tasks into
 * sprint 42 and leaves the finished one where it was.
 */
async function expectUnfinishedTasksMovedToNextSprint(
  request: APIRequestContext,
  world: SprintWorld
): Promise<void> {
  // GIVEN: sprint 41 ended three weeks ago with one task done and two unfinished
  expect(await sprintOfEachTask(request)).toEqual({
    'Write the release notes': world.sprint41,
    'Fix the invoice rounding': world.sprint41,
    'Review the onboarding copy': world.sprint41,
    'Plan the sprint demo': world.sprint42,
  })

  // WHEN: the nightly rollover runs
  await rollOverNow(request)

  // THEN: the two unfinished tasks belong to sprint 42, the running sprint
  // AND: the finished task stays in sprint 41, and sprint 42's own task stays put
  expect(await sprintOfEachTask(request)).toEqual({
    'Write the release notes': world.sprint41,
    'Fix the invoice rounding': world.sprint42,
    'Review the onboarding copy': world.sprint42,
    'Plan the sprint demo': world.sprint42,
  })
  // AND: a move changes the sprint only, never the status
  const tasks = await tasksByTitle(request)
  expect(tasks['Fix the invoice rounding']?.status).toBe('In progress')
  expect(tasks['Review the onboarding copy']?.status).toBe('To do')
}

/**
 * -025: a later run moves nothing that already moved; once sprint 42 ends in
 * turn, its unfinished tasks, the ones moved in among them, go to sprint 43.
 */
async function expectRolloverRepeatsSafelyAndFollowsLaterSprints(
  request: APIRequestContext,
  world: SprintWorld
): Promise<void> {
  // GIVEN: the tasks sprint 41 left unfinished are in sprint 42
  const before = await tasksByTitle(request)
  expect(before['Fix the invoice rounding']?.sprint).toBe(world.sprint42)

  // WHEN: the rollover runs again the next night, sprint 42 still running
  await rollOverNow(request)

  // THEN: no task moved and none was written again
  expect(await tasksByTitle(request)).toEqual(before)

  // GIVEN: the onboarding copy is finished, and Nadia closes sprint 42 early,
  // bringing sprint 43 forward to start the day after
  const done = await request.patch(
    `/api/tables/tasks/records/${String(before['Review the onboarding copy']?.id)}`,
    { data: { fields: { status: 'Done' } } }
  )
  expect(done.status(), await done.text()).toBe(200)
  await replanSprint(request, world.sprint42, { endsIn: -10 })
  await replanSprint(request, world.sprint43, { startsIn: -9 })

  // WHEN: the rollover runs
  await rollOverNow(request)

  // THEN: sprint 42's unfinished tasks belong to sprint 43, the one moved in
  // from sprint 41 included
  // AND: the task finished in sprint 42 stays there, and sprint 41 keeps its own
  expect(await sprintOfEachTask(request)).toEqual({
    'Write the release notes': world.sprint41,
    'Fix the invoice rounding': world.sprint43,
    'Review the onboarding copy': world.sprint42,
    'Plan the sprint demo': world.sprint43,
  })
}

/**
 * -026: with no sprint after the one that ended, its unfinished tasks stay and
 * no sprint is created; once the next sprint is planned, the next run moves them.
 */
async function expectNoNextSprintLeavesTasks(
  request: APIRequestContext,
  world: SprintWorld
): Promise<void> {
  // GIVEN: Nadia closes sprint 43, the last one planned, two days ago
  await replanSprint(request, world.sprint43, { endsIn: -2 })
  const before = await tasksByTitle(request)
  expect(await sprintCount(request)).toBe(3)

  // WHEN: the rollover runs
  await rollOverNow(request)

  // THEN: the unfinished tasks stay in sprint 43, untouched
  // AND: no sprint was created to receive them
  expect(await tasksByTitle(request)).toEqual(before)
  expect(await sprintCount(request)).toBe(3)

  // WHEN: Nadia plans sprint 44, starting today, and the rollover runs
  const sprint44 = await planSprint(request, 'Sprint 44', 0, 13)
  await rollOverNow(request)

  // THEN: sprint 43's unfinished tasks belong to sprint 44
  expect(await sprintOfEachTask(request)).toEqual({
    'Write the release notes': world.sprint41,
    'Fix the invoice rounding': sprint44,
    'Review the onboarding copy': world.sprint42,
    'Plan the sprint demo': sprint44,
  })
}

/**
 * -027: the rollover runs as the app, so it moves tasks between sprints though
 * only an admin may set a task's sprint by hand; a member can neither set it
 * through the records API nor run the rollover on demand.
 */
async function expectRolloverRunsAsTheAppAndMembersCannotMoveTasks(
  request: APIRequestContext,
  createAuthenticatedMember: (data: typeof SPRINT_MEMBER) => Promise<unknown>,
  signIn: (data: { readonly email: string; readonly password: string }) => Promise<unknown>
): Promise<void> {
  // GIVEN: Lina, a member, works on the team's tasks
  const before = await tasksByTitle(request)
  const invoice = before['Fix the invoice rounding']
  const demo = before['Plan the sprint demo']
  const sprint41 = String(before['Write the release notes']?.sprint)
  await createAuthenticatedMember(SPRINT_MEMBER)

  // WHEN: she marks a task done, the work a member does
  const finished = await request.patch(`/api/tables/tasks/records/${String(demo?.id)}`, {
    data: { fields: { status: 'Done' } },
  })

  // THEN: the status is changed
  expect(finished.status(), await finished.text()).toBe(200)

  // WHEN: she moves a task to another sprint through the records API
  const moved = await request.patch(`/api/tables/tasks/records/${String(invoice?.id)}`, {
    data: { fields: { sprint: Number(sprint41) } },
  })

  // THEN: the change is refused, answered 404 as every write she may not make is
  expect(moved.status(), await moved.text()).toBe(404)

  // WHEN: she asks to run the rollover now
  const fired = await request.post('/api/automations/roll-over-sprints/trigger', { data: {} })

  // THEN: the automation is not found for her, and no run started
  expect(fired.status(), await fired.text()).toBe(404)

  // AND: the task is still in its sprint, read back by the lead
  await signIn(SPRINT_LEAD)
  const after = await tasksByTitle(request)
  expect(after['Fix the invoice rounding']?.sprint).toBe(invoice?.sprint)
  expect(after['Plan the sprint demo']?.status).toBe('Done')
}

test.describe('US-AUTOMATIONS-TRIGGERS-SCHEDULE: sprints that roll their unfinished tasks over', () => {
  test(
    'APP-AUTOMATION-TRIGGER-SCHEDULE-024: when a sprint has ended, the nightly rollover moves its unfinished tasks to the next sprint and leaves its finished tasks where they are',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a team whose sprint 41 ended with one task done and two unfinished
      await startServerWithSchema(SPRINTS_APP)
      const world = await setUpSprintWorld(request, createAuthenticatedAdmin)
      // WHEN: the nightly rollover runs
      // THEN: the unfinished tasks belong to sprint 42 and the finished one stays
      await expectUnfinishedTasksMovedToNextSprint(request, world)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-SCHEDULE-025: a task the rollover moved is not moved again by a later run, and a later sprint ending moves its own unfinished tasks in turn',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: sprint 41's unfinished tasks already moved into sprint 42
      await startServerWithSchema(SPRINTS_APP)
      const world = await setUpSprintWorld(request, createAuthenticatedAdmin)
      await rollOverNow(request)
      // WHEN: the rollover runs again, then again once sprint 42 has ended
      // THEN: nothing moves twice, and sprint 42's unfinished tasks go to sprint 43
      await expectRolloverRepeatsSafelyAndFollowsLaterSprints(request, world)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-SCHEDULE-026: with no sprint after the one that ended, the rollover leaves its unfinished tasks where they are and creates no sprint, and moves them once the next sprint is planned',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the team's tasks rolled over into sprint 43, the last sprint planned
      await startServerWithSchema(SPRINTS_APP)
      const world = await setUpSprintWorld(request, createAuthenticatedAdmin)
      await rollOverNow(request)
      await expectRolloverRepeatsSafelyAndFollowsLaterSprints(request, world)
      // WHEN: sprint 43 ends with no sprint after it, and later sprint 44 is planned
      // THEN: the tasks stay and no sprint is created, then they move to sprint 44
      await expectNoNextSprintLeavesTasks(request, world)
    }
  )

  test(
    "APP-AUTOMATION-TRIGGER-SCHEDULE-027: the rollover runs as the app and moves tasks that only an admin may move by hand, while a member can neither set a task's sprint nor run the rollover on demand",
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the rollover moved tasks whose sprint only an admin may set by hand
      await startServerWithSchema(SPRINTS_APP)
      const world = await setUpSprintWorld(request, createAuthenticatedAdmin)
      await expectUnfinishedTasksMovedToNextSprint(request, world)
      // WHEN: a member tries to set a task's sprint and to run the rollover
      // THEN: both are answered 404 and the task stays in its sprint
      await expectRolloverRunsAsTheAppAndMembersCannotMoveTasks(
        request,
        createAuthenticatedMember,
        signIn
      )
    }
  )
})
