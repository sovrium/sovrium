/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { countRunsByName, expect, findRunSteps, getLatestRunByName, test } from '@/specs/fixtures'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Dead Letter & Retry Exhaustion
 *
 * User Story: US-AUTOMATIONS-RETRY-AND-FAILURE-005
 *
 * When all retry attempts are exhausted, the run transitions to "exhausted" status.
 * Each attempt is recorded with timestamp and error details.
 */

test.describe('US-AUTOMATIONS-RETRY-AND-FAILURE-005: Dead Letter & Retry Exhaustion', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-AUTOMATION-RETRY-009: run status becomes exhausted after all retry attempts fail',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: An automation with maxAttempts: 3 and an action that always fails
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'always-fails',
            trigger: { type: 'webhook', method: 'POST' },
            retry: { maxAttempts: 3 },
            actions: [
              {
                name: 'fail',
                type: 'http',
                operator: 'request',
                props: {
                  url: mockServer.getApiStatusUrl(500),
                  method: 'GET',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation triggers and all 3 attempts fail
      await request.post('/api/automations/always-fails/webhook', { data: {} })

      // Wait for all retry attempts to complete
      await new Promise((resolve) => setTimeout(resolve, 15_000))

      // THEN: Run status is "exhausted" (not just "failed")
      const runsRes = await request.get('/api/automations/always-fails/runs')
      const runs = await runsRes.json()
      expect(runs).toHaveLength(1)
      expect(runs[0].status).toBe('exhausted')

      // AND: The exhausted run is persisted to the database
      expect(await countRunsByName(executeQuery, 'always-fails')).toBe(1)
      const persisted = await getLatestRunByName(executeQuery, 'always-fails')
      expect(persisted.status).toBe('exhausted')
      expect(persisted.error).not.toBeNull()
    }
  )

  test(
    'APP-AUTOMATION-RETRY-010: each retry attempt is recorded with timestamp error message and attempt number',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation with maxAttempts: 3 that always fails
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'tracked-retries',
            trigger: { type: 'webhook', method: 'POST' },
            retry: { maxAttempts: 3 },
            actions: [
              {
                name: 'fail',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute() { throw new Error("Simulated failure") }',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation triggers and exhausts all retries
      await request.post('/api/automations/tracked-retries/webhook', { data: {} })
      await new Promise((resolve) => setTimeout(resolve, 15_000))

      // THEN: Runs API shows all 3 attempts with timestamps and errors
      const runsRes = await request.get('/api/automations/tracked-retries/runs')
      const runs = await runsRes.json()
      const run = runs[0]
      expect(run.attempts).toHaveLength(3)
      for (let i = 0; i < 3; i++) {
        expect(run.attempts[i].attemptNumber).toBe(i + 1)
        expect(run.attempts[i].timestamp).toBeTruthy()
        expect(run.attempts[i].error).toContain('Simulated failure')
      }

      // AND: Each retry attempt is persisted as a step row in the database
      const persisted = await getLatestRunByName(executeQuery, 'tracked-retries')
      const persistedSteps = await findRunSteps(executeQuery, persisted.id)
      expect(persistedSteps.length).toBeGreaterThanOrEqual(1)
      expect(persistedSteps[persistedSteps.length - 1]?.error).toContain('Simulated failure')
    }
  )

  test(
    'APP-AUTOMATION-RETRY-011: failure handler receives attempt count and all error details on exhaustion',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation that fails + a failure handler that logs error details
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'error_log',
            fields: [
              { id: 1, name: 'automation_name', type: 'single-line-text' },
              { id: 2, name: 'attempt_count', type: 'number' },
              { id: 3, name: 'last_error', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'failing-job',
            trigger: { type: 'webhook', method: 'POST' },
            retry: { maxAttempts: 2 },
            actions: [
              {
                name: 'fail',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute() { throw new Error("DB connection lost") }',
                },
              },
            ],
          },
          {
            name: 'failure-logger',
            trigger: {
              type: 'automation-failure',
              automations: ['failing-job'],
            },
            actions: [
              {
                name: 'log_error',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'error_log',
                  data: {
                    automation_name: '{{trigger.data.automationName}}',
                    attempt_count: '{{trigger.data.maxAttempts}}',
                    last_error: '{{trigger.data.error}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation triggers and exhausts retries
      await request.post('/api/automations/failing-job/webhook', { data: {} })
      await new Promise((resolve) => setTimeout(resolve, 15_000))

      // THEN: The failure handler logged the error details
      const logRes = await request.get('/api/tables/error_log/records')
      const logs = await logRes.json()
      expect(logs.records).toHaveLength(1)
      expect(logs.records[0].fields.automation_name).toBe('failing-job')
      expect(logs.records[0].fields.attempt_count).toBe(2)
      expect(logs.records[0].fields.last_error).toContain('DB connection lost')

      // AND: Both runs (failing-job + failure-logger) are persisted to the database.
      // The failed run must have an error; the handler run must have completed.
      const failingPersisted = await getLatestRunByName(executeQuery, 'failing-job')
      expect(failingPersisted.error).not.toBeNull()
      expect(await countRunsByName(executeQuery, 'failure-logger')).toBeGreaterThanOrEqual(1)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-DEAD-LETTER-REGRESSION: retry exhaustion workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
      mcpClient,
      mockServer,
      serverOutput,
    }) => {
      test.setTimeout(240_000)

      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'failure_log',
            fields: [{ id: 1, name: 'source', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'will-exhaust',
            trigger: { type: 'webhook', method: 'POST' },
            retry: { maxAttempts: 2 },
            actions: [
              {
                name: 'fail',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute() { throw new Error("Boom") }',
                },
              },
            ],
          },
          {
            name: 'catch-all-failures',
            trigger: { type: 'automation-failure' },
            actions: [
              {
                name: 'log',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'failure_log',
                  data: { source: '{{trigger.data.automationName}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-RETRY-009: exhausted status', async () => {
        await request.post('/api/automations/will-exhaust/webhook', { data: {} })
        await new Promise((resolve) => setTimeout(resolve, 10_000))
        const runsRes = await request.get('/api/automations/will-exhaust/runs')
        const runs = await runsRes.json()
        expect(runs[0].status).toBe('exhausted')
      })

      await test.step('APP-AUTOMATION-RETRY-010: attempt history', async () => {
        const runsRes = await request.get('/api/automations/will-exhaust/runs')
        const runs = await runsRes.json()
        expect(runs[0].attempts).toHaveLength(2)
      })

      await test.step('APP-AUTOMATION-RETRY-011: failure handler receives details', async () => {
        const logRes = await request.get('/api/tables/failure_log/records')
        const logs = await logRes.json()
        expect(logs.records).toHaveLength(1)
        expect(logs.records[0].fields.source).toBe('will-exhaust')
      })

      // ── Story 2: the badge desk, on a database of its own; its MCP server is on
      // so the three roads to a run share one boot
      {
        const nadia = { email: 'nadia@verdier.example', password: 'Pass123!' }
        const ines = { email: 'ines@verdier.example', password: 'Pass123!' }
        const refusedThenDone = ['Resource not found', null]
        const reasonThenDone = [
          expect.stringContaining('Failed to update record 101 in employees'),
          null,
        ]

        const { inesKey, nadiaKey } =
          await test.step('Setup: a badge desk two people may start, each with a key', async () => {
            const deskWithScripts = {
              ...badgeDeskApp,
              auth: MCP_AUTH,
              tables: [...badgeDeskApp.tables, { id: 2, ...WAITLIST_TABLE }],
              actions: [NAMED_REBADGE],
              automations: [
                ...badgeDeskApp.automations,
                ...SCRIPT_REBADGES,
                ...RELAYED_REBADGES,
                ...WORDED_REBADGES,
                NOTED_REBADGE,
                ...unhandledErrors(mockServer.getApiUrl('printers/7')),
                ...PRINTER_SCRIPTS,
                JOIN_WAITLIST,
              ],
              env: [PRINTER_TOKEN],
              pages: [...badgeDeskApp.pages, WAITLIST_PAGE],
            }
            await mockServer.seedResponse('printers/7', { fault: 'tray open' }, 403)
            await startServerWithSchema(deskWithScripts as never, {
              freshDatabase: true,
              env: { MCP_ENABLED: 'true' },
            })
            await seedBadgeDesk(executeQuery)
            // Noé's badge never changes hands: the scripts' attempts all meet it taken.
            await executeQuery(
              "INSERT INTO employees (id, name, badge) VALUES (104, 'Noé', 'B-4040')"
            )
            await executeQuery("INSERT INTO waitlist (email) VALUES ('camille.roux@example.org')")
            await createAuthenticatedAdmin(ines)
            const adminKey = await createApiKey({ name: 'mcp-ines' })
            await createAuthenticatedMember(nadia)
            const memberKey = await createApiKey({ name: 'mcp-nadia' })
            return { inesKey: adminKey.key, nadiaKey: memberKey.key }
          })

        await test.step('APP-AUTOMATION-RETRY-093: the run detail shows its starter a refused attempt the run went past', async () => {
          const handedBack = await giveBadge(request, 'trigger', HANDED_BACK)
          const offline = await giveBadge(request, 'trigger', PRINTER_OFFLINE)
          const completed = await detailOf(request, handedBack.id)
          const failed = await detailOf(request, offline.id)
          expect([completed.status, failed.status]).toEqual(['completed', 'exhausted'])
          expect(failed.error).not.toBe('Resource not found')
          expect(attemptErrors(completed)).toEqual(refusedThenDone)
          expect(attemptErrors(completed.steps?.[0]?.output)).toEqual(refusedThenDone)
          expect(attemptErrors(failed)[0]).toBe('Resource not found')
          expect(attemptErrors(failed.steps?.[0]?.output)[0]).toBe('Resource not found')
          expect(JSON.stringify(completed)).not.toMatch(WRITE_REASON)
          await signIn(ines)
          expect(attemptErrors(await detailOf(request, handedBack.id))).toEqual(reasonThenDone)
        })

        await test.step('APP-AUTOMATION-RETRY-094: the trigger and a page press answer the refused attempt the same way', async () => {
          await signIn(nadia)
          await resetBadges(executeQuery)
          const triggered = await giveBadge(request, 'trigger', HANDED_BACK)
          await resetBadges(executeQuery)
          const pressed = await giveBadge(request, 'form-action', { inputData: HANDED_BACK })
          expect([triggered.status, pressed.status]).toEqual(['completed', 'completed'])
          expect(attemptErrors(triggered.output)).toEqual(refusedThenDone)
          expect(attemptErrors(await detailOf(request, pressed.id))).toEqual(refusedThenDone)
          expect(JSON.stringify({ triggered, pressed })).not.toMatch(WRITE_REASON)
          await resetBadges(executeQuery)
          await signIn(ines)
          const asOperator = await giveBadge(request, 'trigger', HANDED_BACK)
          expect(attemptErrors(asOperator.output)).toEqual(reasonThenDone)
        })

        await test.step('APP-AUTOMATION-RETRY-095: the MCP tool answers the refused attempt the same way', async () => {
          const callGiveBadge = async (key: string): Promise<RetriedRun> => {
            await resetBadges(executeQuery)
            await mcpClient.connect('http', asApiKey(key))
            const result = await mcpClient.callTool('badge-desk_automation_give-badge', HANDED_BACK)
            return JSON.parse(result.content?.[0]?.text ?? '{}') as RetriedRun
          }
          const viaMcp = await callGiveBadge(nadiaKey)
          expect(viaMcp.status).toBe('completed')
          expect(attemptErrors(viaMcp.output)).toEqual(refusedThenDone)
          expect(JSON.stringify(viaMcp)).not.toMatch(WRITE_REASON)
          const asOperator = await callGiveBadge(inesKey)
          expect(attemptErrors(asOperator.output)).toEqual(reasonThenDone)
        })

        const giveNoesBadge = (automation: string) => startWith(request, automation, 'B-4040')
        const reason = expect.stringContaining('Failed to update record 101 in employees')

        await test.step('APP-AUTOMATION-RETRY-096: a refused write a script does not handle reads Resource not found to its starter, and the reason to an admin', async () => {
          await signIn(nadia)
          expect(await startWith(request, 'script-rebadge', 'B-5001')).toMatchObject({
            status: 'completed',
          })
          const once = await giveNoesBadge('script-rebadge')
          const twice = await giveNoesBadge('script-rebadge-twice')
          expect(await errorsReadOf(request, once)).toEqual(everywhere('Resource not found'))
          expect(await errorsReadOf(request, twice)).toEqual(everywhere('Resource not found'))
          const twiceInDetail = await detailOf(request, twice.id)
          expect(attemptErrors(twice.output)).toEqual(BOTH_ATTEMPTS_SHAPED)
          expect(attemptErrors(twiceInDetail)).toEqual(BOTH_ATTEMPTS_SHAPED)
          expect(JSON.stringify([once, twice, twiceInDetail])).not.toMatch(WRITE_REASON)
          await signIn(ines)
          const asOperator = await giveNoesBadge('script-rebadge-twice')
          expect(await errorsReadOf(request, asOperator)).toEqual(everywhere(reason))
          expect(attemptErrors(asOperator.output)).toEqual([reason, reason])
        })

        await test.step('APP-AUTOMATION-RETRY-097: a script’s write through a named action or another automation is refused in the same words', async () => {
          await signIn(nadia)
          for (const automation of ['rebadge-by-named-action', 'rebadge-by-call']) {
            const run = await giveNoesBadge(automation)
            expect(await errorsReadOf(request, run)).toEqual(everywhere('Resource not found'))
            expect(JSON.stringify(run)).not.toMatch(WRITE_REASON)
          }
          await signIn(ines)
          for (const automation of ['rebadge-by-named-action', 'rebadge-by-call']) {
            expect((await giveNoesBadge(automation)).error).toEqual(reason)
          }
        })

        await test.step('APP-AUTOMATION-RETRY-098: a script that catches the refusal is read in its own words by everyone', async () => {
          const ownWords = expect.stringContaining(ADVICE)
          await signIn(nadia)
          const advised = await giveNoesBadge('rebadge-or-advise')
          expect(advised).toMatchObject({ status: 'completed' })
          expect(JSON.stringify(advised.output)).toContain(ADVICE)
          const explained = await giveNoesBadge('rebadge-or-explain')
          expect(await errorsReadOf(request, explained)).toEqual(everywhere(ownWords))
          expect(attemptErrors(explained.output)).toEqual([ownWords, ownWords])
          await signIn(ines)
          expect((await giveNoesBadge('rebadge-or-explain')).error).toBe(explained.error)
        })

        await test.step('APP-AUTOMATION-RETRY-099: a script that throws the refusal it caught again reads as one that never caught it', async () => {
          await signIn(nadia)
          const run = await giveNoesBadge('rebadge-and-note')
          expect(await errorsReadOf(request, run)).toEqual(everywhere('Resource not found'))
          expect(JSON.stringify(run)).not.toMatch(WRITE_REASON)
          await signIn(ines)
          expect((await detailOf(request, run.id)).steps?.[0]?.error).toEqual(reason)
        })

        await test.step('APP-AUTOMATION-RETRY-101: an error a script never handles reads as the same error awaited', async () => {
          await signIn(nadia)
          const awaited = await errorsOfEach(
            request,
            UNHANDLED.map((name) => `${name}-awaited`),
            'B-4040'
          )
          expect(awaited).toMatchObject({
            'refused-write': everywhere('Resource not found'),
            'wrapped-refusal': everywhere('The badge desk could not finish'),
            'printer-refusal': everywhere(expect.stringContaining('403')),
          })
          const unhandled = await errorsOfEach(request, UNHANDLED, 'B-4040')
          expect(unhandled).toEqual(awaited)
          expect(JSON.stringify(unhandled)).not.toMatch(BEYOND_THE_MESSAGE)
          await signIn(ines)
          expect(await errorsOfEach(request, UNHANDLED, 'B-4040')).toEqual({
            ...awaited,
            'refused-write': everywhere(reason),
          })
        })

        await test.step('APP-AUTOMATION-RETRY-102: a configured secret on the throwing line is nowhere in the answer nor in the run detail', async () => {
          await signIn(nadia)
          const printed = await giveNoesBadge('print-badge')
          const paired = await giveNoesBadge('pair-printer')
          const pairedInDetail = await detailOf(request, paired.id)
          const offline = 'Badge printer offline'
          const refused = 'Badge printer refused token ***'
          expect(await errorsReadOf(request, printed)).toEqual(everywhere(offline))
          expect(attemptErrors(printed.output)).toEqual([offline, offline])
          expect(attemptErrors(paired.output)).toEqual([refused, refused])
          expect(attemptErrors(pairedInDetail)).toEqual([refused, refused])
          expect(JSON.stringify([printed, paired, pairedInDetail])).not.toContain(
            PRINTER_TOKEN.default
          )
        })

        await test.step('APP-AUTOMATION-RETRY-100: a visitor pressing a public button reads Resource not found for a refused run', async () => {
          expect((await request.post('/api/auth/sign-out', { data: {} })).ok()).toBe(true)
          expect((await request.get('/api/tables/waitlist/records')).ok()).toBe(false)
          const joined = await pressWaitlist(request, 'lucas.petit@example.org')
          expect(joined).toMatchObject({ status: 'completed' })
          const refused = await pressWaitlist(request, 'camille.roux@example.org')
          expect(refused.error).toBe('Resource not found')
          expect(JSON.stringify(refused)).not.toMatch(
            /unique|constraint|duplicate|failed to create/i
          )
          await signIn(ines)
          const reasons = attemptErrors(await detailOf(request, refused.id))
          expect(reasons).toEqual([
            expect.stringMatching(/unique/i),
            expect.stringMatching(/unique/i),
          ])
        })

        await test.step('APP-AUTOMATION-RETRY-103: the server log holds the detail of an error a script never handled, secrets masked, and nothing of a confidential automation', async () => {
          // The log is read from a server in a process of its own.
          await startServerWithSchema(
            {
              ...badgeDeskApp,
              env: [PRINTER_TOKEN],
              automations: [
                CONFIDENTIAL_REBADGE,
                ...awaitedAndNot('wrapped-refusal', WRAPPED_REBADGE),
                ...PRINTER_SCRIPTS,
              ],
            } as never,
            { mode: 'spawn', freshDatabase: true }
          )
          await executeQuery(BADGE_DESK_ROWS)
          await createAuthenticatedMember(nadia)
          for (const automation of ['rebadge-in-confidence', 'wrapped-refusal', 'pair-printer']) {
            await startTakenRebadge(request, automation)
          }
          await expect.poll(() => serverOutput()).toContain('Badge printer refused token ***')
          expect(serverOutput()).toContain('The badge desk could not finish')
          expect(serverOutput()).toContain('Failed to update record 101 in employees')
          expect(serverOutput()).not.toContain(PRINTER_TOKEN.default)
          expect(serverOutput()).not.toContain('Margaux asked for a new badge')
        })
      }
    }
  )
})

// ── A failed attempt the run went past (APP-AUTOMATION-RETRY-093..095)
//
// A write refused because another record holds the value reads `Resource not
// found` to the person who started the run. An attempt refused that way reads
// the same whatever the next attempt does: it succeeds, or it fails for a
// reason of its own.

/** A badge desk: any member may give a person a badge, and the write is tried twice. */
const badgeDeskApp = {
  name: 'badge-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'employees',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'badge', type: 'single-line-text', unique: true },
      ],
      permissions: { read: ['member', 'admin'], update: ['member', 'admin'] },
    },
  ],
  automations: [
    {
      name: 'give-badge',
      trigger: { type: 'manual', label: 'Give a badge', requiredRole: 'member' },
      retry: { maxAttempts: 2 },
      actions: [
        {
          name: 'rebadge',
          type: 'record',
          operator: 'update',
          props: {
            table: 'employees',
            filter: { conditions: [{ field: 'name', operator: 'equals', value: 'Margaux' }] },
            data: { badge: '{{trigger.data.badge}}' },
          },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'desk',
      path: '/desk',
      access: 'authenticated',
      components: [
        {
          type: 'button',
          content: 'Give a badge',
          action: { type: 'automation', name: 'give-badge', await: true },
        },
      ],
    },
  ],
}

/** Hugo's badge: he hands it back between the first attempt and the second. */
const HANDED_BACK = { badge: 'B-2077' }

/** Inès's badge: the second attempt finds the badge printer offline. */
const PRINTER_OFFLINE = { badge: 'B-3011' }

/** What the database says when the badge printer is offline. */
const PRINTER_REASON = 'badge printer offline'

/**
 * Seed the desk, and what happens between two attempts, held in the database so
 * no wait decides it: a sequence counts the tries, since a sequence keeps its
 * count when the refused write is undone. The first try of a pair meets the
 * badge's holder; at the second, Hugo has handed his back, or the printer is off.
 */
const seedBadgeDesk = async (executeQuery: (sql: string) => Promise<unknown>) => {
  await executeQuery(
    "INSERT INTO employees (id, name, badge) VALUES (101, 'Margaux', 'B-1042'), (102, 'Hugo', 'B-2077'), (103, 'Inès', 'B-3011')"
  )
  await executeQuery('CREATE SEQUENCE public.badge_tries')
  await executeQuery(
    `CREATE FUNCTION public.between_badge_tries() RETURNS trigger LANGUAGE plpgsql AS $$
     BEGIN
       IF nextval('public.badge_tries') % 2 = 0 THEN
         IF NEW.badge = '${PRINTER_OFFLINE.badge}' THEN
           RAISE EXCEPTION '${PRINTER_REASON}';
         END IF;
         UPDATE employees SET badge = 'B-9000' WHERE id = 102;
       END IF;
       RETURN NEW;
     END $$`
  )
  await executeQuery(
    `CREATE TRIGGER between_badge_tries BEFORE UPDATE ON employees FOR EACH ROW
     WHEN (NEW.id = 101 AND NEW.badge IN ('${HANDED_BACK.badge}', '${PRINTER_OFFLINE.badge}'))
     EXECUTE FUNCTION public.between_badge_tries()`
  )
}

/** Give Margaux and Hugo their first badges again, for the next start. */
const resetBadges = async (executeQuery: (sql: string) => Promise<unknown>) => {
  await executeQuery("UPDATE employees SET badge = 'B-1042' WHERE id = 101")
  await executeQuery("UPDATE employees SET badge = 'B-2077' WHERE id = 102")
}

/** The attempts a retried step recorded, as an answer or a run detail lists them. */
type Attempts = { readonly attempts?: ReadonlyArray<{ readonly error?: string }> }

/** What starting a run answers, and what its detail shows. */
type RetriedRun = Attempts & {
  readonly id: string
  readonly status: string
  readonly error?: string | null
  readonly output?: Attempts
  readonly steps?: ReadonlyArray<{ readonly error?: string | null; readonly output?: Attempts }>
}

/** Whether each attempt `listed` holds failed, and with which error, in order. */
const attemptErrors = (listed: Attempts | undefined): ReadonlyArray<string | null> =>
  (listed?.attempts ?? []).map((attempt) => attempt.error ?? null)

/** Start the badge desk's automation as the signed-in caller, and read the answer. */
const giveBadge = async (
  request: APIRequestContext,
  route: 'trigger' | 'form-action',
  data: Record<string, unknown>
): Promise<RetriedRun> => {
  const response = await request.post(`/api/automations/give-badge/${route}`, { data })
  expect(response.status(), await response.text()).toBe(200)
  return (await response.json()) as RetriedRun
}

/** One run's detail as the signed-in caller reads it. */
const detailOf = async (request: APIRequestContext, runId: string): Promise<RetriedRun> => {
  const response = await request.get(`/api/automations/runs/${runId}`)
  expect(response.status()).toBe(200)
  return (await response.json()) as RetriedRun
}

/** What the write itself says of a badge another person holds. */
const WRITE_REASON = /failed to update|unique|constraint|duplicate/i

test.describe('US-AUTOMATIONS-RETRY-AND-FAILURE-005: a failed attempt the run went past reads as its starter would have been told', () => {
  test(
    'APP-AUTOMATION-RETRY-093: the detail of a run whose second attempt succeeds, or fails for another reason, shows its starter the refused first attempt as Resource not found, while an admin reads the reason',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the badge desk, and Nadia, a member who may give badges
      await startServerWithSchema(badgeDeskApp as never)
      await seedBadgeDesk(executeQuery)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: she gives Margaux the badge Hugo hands back between two attempts,
      // then the one Inès holds while the printer is offline
      const handedBack = await giveBadge(request, 'trigger', HANDED_BACK)
      const offline = await giveBadge(request, 'trigger', PRINTER_OFFLINE)

      // THEN (control): the first run completed at its second attempt, and the
      // second one ended on the printer, not on the badge's holder
      const completed = await detailOf(request, handedBack.id)
      expect(completed.status).toBe('completed')
      const failed = await detailOf(request, offline.id)
      expect(failed.status).toBe('exhausted')
      expect(failed.attempts).toHaveLength(2)
      expect(failed.error).toBeTruthy()
      expect(failed.error).not.toBe('Resource not found')

      // AND: each detail shows her the first attempt as she would have been told
      // had the run stopped there, in the run's attempts and in the step's own
      expect({
        completed: attemptErrors(completed),
        completedStep: attemptErrors(completed.steps?.[0]?.output),
        failedFirst: attemptErrors(failed)[0],
        failedStepFirst: attemptErrors(failed.steps?.[0]?.output)[0],
      }).toEqual({
        completed: ['Resource not found', null],
        completedStep: ['Resource not found', null],
        failedFirst: 'Resource not found',
        failedStepFirst: 'Resource not found',
      })

      // AND: the detail of the completed run carries the write's reason nowhere
      expect(JSON.stringify(completed)).not.toMatch(WRITE_REASON)

      // WHEN (control): an admin opens the same run
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      const asOperator = await detailOf(request, handedBack.id)

      // THEN (control): she reads the write's own reason on the first attempt
      expect(attemptErrors(asOperator)).toEqual([
        expect.stringContaining('Failed to update record 101 in employees'),
        null,
      ])
    }
  )

  test(
    'APP-AUTOMATION-RETRY-094: starting a run whose second attempt succeeds, from the trigger or a page press, shows its starter the refused first attempt as Resource not found, in the answer of the trigger and in the run a press answers, while an admin reads the reason',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the badge desk, and Nadia, a member who may give badges
      await startServerWithSchema(badgeDeskApp as never)
      await seedBadgeDesk(executeQuery)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: she gives Margaux the badge Hugo hands back between two attempts,
      // through the trigger, then by pressing the desk page's button
      const triggered = await giveBadge(request, 'trigger', HANDED_BACK)
      await resetBadges(executeQuery)
      const pressed = await giveBadge(request, 'form-action', { inputData: HANDED_BACK })

      // THEN (control): both runs completed
      expect([triggered.status, pressed.status]).toEqual(['completed', 'completed'])

      // AND: the trigger's answer, and the run the press answers, list the first
      // attempt as she would have been told had the run stopped there, and the
      // second as a success
      expect({
        triggered: attemptErrors(triggered.output),
        pressed: attemptErrors(await detailOf(request, pressed.id)),
      }).toEqual({
        triggered: ['Resource not found', null],
        pressed: ['Resource not found', null],
      })

      // AND: neither answer carries the write's reason
      expect(JSON.stringify({ triggered, pressed })).not.toMatch(WRITE_REASON)

      // WHEN (control): an admin starts the same run
      await resetBadges(executeQuery)
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      const asOperator = await giveBadge(request, 'trigger', HANDED_BACK)

      // THEN (control): her answer keeps the write's own reason
      expect(attemptErrors(asOperator.output)).toEqual([
        expect.stringContaining('Failed to update record 101 in employees'),
        null,
      ])
    }
  )

  test(
    "APP-AUTOMATION-RETRY-095: an automation MCP tool whose run succeeds at its second attempt answers a member's AI client the refused first attempt as Resource not found, while an admin's key reads the reason",
    { tag: ['@spec', '@domain:automations'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
    }) => {
      // GIVEN: the badge desk with the MCP server on, an admin's key, and the
      // key of Nadia, a member who may give badges
      await startServerWithSchema({ ...badgeDeskApp, auth: MCP_AUTH } as never, {
        env: { MCP_ENABLED: 'true' },
      })
      await seedBadgeDesk(executeQuery)
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      const inesKey = await createApiKey({ name: 'mcp-ines' })
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })
      const nadiaKey = await createApiKey({ name: 'mcp-nadia' })

      /** Give the badge with `key` over MCP, and read the run the tool answers. */
      const callGiveBadge = async (key: string): Promise<RetriedRun> => {
        await mcpClient.connect('http', asApiKey(key))
        const result = await mcpClient.callTool('badge-desk_automation_give-badge', HANDED_BACK)
        return JSON.parse(result.content?.[0]?.text ?? '{}') as RetriedRun
      }

      // WHEN: her AI client gives Margaux the badge Hugo hands back between two
      // attempts
      const viaMcp = await callGiveBadge(nadiaKey.key)

      // THEN (control): the run completed
      expect(viaMcp.status).toBe('completed')

      // AND: the tool lists the first attempt as she would have been told had
      // the run stopped there, and carries the write's reason nowhere
      expect(attemptErrors(viaMcp.output)).toEqual(['Resource not found', null])
      expect(JSON.stringify(viaMcp)).not.toMatch(WRITE_REASON)

      // WHEN (control): the admin's AI client starts the same run
      await resetBadges(executeQuery)
      const asOperator = await callGiveBadge(inesKey.key)

      // THEN (control): its answer keeps the write's own reason
      expect(attemptErrors(asOperator.output)).toEqual([
        expect.stringContaining('Failed to update record 101 in employees'),
        null,
      ])
    }
  )
})

// ── A refused write a script made (APP-AUTOMATION-RETRY-096..099)
//
// A code step's script may make the write itself, through `context.actions`.
// The refusal it does not handle is still the engine's word, so the run's
// starter reads it as she reads any refused write. What a script says in its
// own words is its author's statement, and stays as written.

/** The body of a code step run over the sent badge, as `badge`. */
const badgeScript = (body: string) => ({
  name: 'rebadge',
  type: 'code',
  operator: 'runTypescript',
  props: {
    inputData: { badge: '{{trigger.data.badge}}' },
    code: `async function execute(context: CodeContext) { const badge = context.inputData.badge as string; ${body} }`,
  },
})

/** The script's own write: Margaux takes the sent badge. */
const REBADGE_CALL =
  "context.actions.record.update({ table: 'employees', id: '101', data: { badge } })"

/** Margaux and Hugo, each with a badge of their own. */
const BADGE_DESK_ROWS =
  "INSERT INTO employees (id, name, badge) VALUES (101, 'Margaux', 'B-1042'), (102, 'Hugo', 'B-2077')"

/** A manual automation any member may start, running one step. */
const deskAutomation = (name: string, label: string, action: Record<string, unknown>) => ({
  name,
  trigger: { type: 'manual', label, requiredRole: 'member' },
  actions: [action],
})

/** The script's own write, left to fail: once as is, and once tried twice. */
const SCRIPT_REBADGES = [
  deskAutomation(
    'script-rebadge',
    'Rebadge by script',
    badgeScript(`return await ${REBADGE_CALL}`)
  ),
  {
    ...deskAutomation(
      'script-rebadge-twice',
      'Rebadge by script, twice',
      badgeScript(`return await ${REBADGE_CALL}`)
    ),
    retry: { maxAttempts: 2 },
  },
]

/** The named action a script may leave the write to. */
const NAMED_REBADGE = {
  name: 'give-margaux-a-badge',
  variables: { badge: '' },
  action: {
    name: 'giveBadge',
    type: 'record',
    operator: 'update',
    props: { table: 'employees', id: '101', data: { badge: '$badge' } },
  },
}

/** Scripts that leave the write to {@link NAMED_REBADGE}, and to an automation they call. */
const RELAYED_REBADGES = [
  deskAutomation(
    'rebadge-by-named-action',
    'Rebadge by named action',
    badgeScript("return await context.actions.ref('give-margaux-a-badge', { badge })")
  ),
  deskAutomation(
    'rebadge-by-call',
    'Rebadge by call',
    badgeScript(
      "return await context.actions.automation.call({ name: 'badge-printer', inputData: { badge } })"
    )
  ),
  {
    name: 'badge-printer',
    trigger: { type: 'automation-call' },
    actions: [
      {
        name: 'giveBadge',
        type: 'record',
        operator: 'update',
        props: {
          table: 'employees',
          id: '101',
          data: { badge: '{{trigger.input.badge}}' },
        },
      },
    ],
  },
]

/** What the author of {@link WORDED_REBADGES} tells whoever meets a taken badge. */
const ADVICE = 'Pick another badge, or ask Inès at the front desk'

/** Scripts that catch the refusal: one answers in its own words, one fails with them. */
const WORDED_REBADGES = [
  deskAutomation(
    'rebadge-or-advise',
    'Rebadge, or advise',
    badgeScript(`try { return await ${REBADGE_CALL} } catch { return { advice: '${ADVICE}' } }`)
  ),
  {
    ...deskAutomation(
      'rebadge-or-explain',
      'Rebadge, or explain',
      badgeScript(`try { return await ${REBADGE_CALL} } catch { throw new Error('${ADVICE}') }`)
    ),
    retry: { maxAttempts: 2 },
  },
]

/** A script that notes the refusal, then throws the error it caught. */
const NOTED_REBADGE = deskAutomation(
  'rebadge-and-note',
  'Rebadge, and note',
  badgeScript(
    `try { return await ${REBADGE_CALL} } catch (error) { context.log.warn('Rebadge refused'); throw error }`
  )
)

/** A waiting list anyone may add to and only admins may read. */
const WAITLIST_TABLE = {
  name: 'waitlist',
  fields: [{ id: 1, name: 'email', type: 'email', unique: true }],
  permissions: { create: 'all', read: ['admin'] },
}

/** Puts an address on the waiting list, each write tried twice. */
const JOIN_WAITLIST = {
  name: 'join-waitlist',
  trigger: { type: 'manual', label: 'Join the waiting list' },
  retry: { maxAttempts: 2 },
  actions: [
    {
      name: 'join',
      type: 'record',
      operator: 'create',
      props: { table: 'waitlist', data: { email: '{{trigger.data.email}}' } },
    },
  ],
}

/** The public page whose button joins the waiting list. */
const WAITLIST_PAGE = {
  name: 'home',
  path: '/',
  components: [
    {
      type: 'button',
      content: 'Join the waiting list',
      action: { type: 'automation', name: 'join-waitlist', await: true },
    },
  ],
}

/** Press the waiting list's button with `email`, and read the run it answers. */
const pressWaitlist = async (request: APIRequestContext, email: string): Promise<RetriedRun> => {
  const response = await request.post('/api/automations/join-waitlist/form-action', {
    data: { inputData: { email } },
  })
  expect(response.status(), await response.text()).toBe(200)
  return (await response.json()) as RetriedRun
}

/** Start `automation` with `badge` as the signed-in caller, and read the answer. */
const startWith = async (
  request: APIRequestContext,
  automation: string,
  badge: string
): Promise<RetriedRun> => {
  const response = await request.post(`/api/automations/${automation}/trigger`, { data: { badge } })
  expect(response.status(), await response.text()).toBe(200)
  return (await response.json()) as RetriedRun
}

/** Start `automation` with the badge Hugo already holds. */
const startTakenRebadge = (request: APIRequestContext, automation: string): Promise<RetriedRun> =>
  startWith(request, automation, 'B-2077')

/** The error of each of two attempts as the run's starter is shown them. */
const BOTH_ATTEMPTS_SHAPED = ['Resource not found', 'Resource not found']

/**
 * What the signed-in caller reads of `run`: the error it was answered with, then
 * the run's and its step's in the run's detail.
 */
const errorsReadOf = async (request: APIRequestContext, run: RetriedRun) => {
  const detail = await detailOf(request, run.id)
  return { answer: run.error, run: detail.error, step: detail.steps?.[0]?.error }
}

/** The three places a run's error is read, each saying `error`. */
const everywhere = (error: unknown) => ({ answer: error, run: error, step: error })

test.describe('US-AUTOMATIONS-RETRY-AND-FAILURE-005: a write a script makes is refused in the words any refused write is', () => {
  test(
    'APP-AUTOMATION-RETRY-096: a write a script makes and does not handle, refused because another record holds the value, reads Resource not found to the member who started the run, in its answer, its detail and each attempt, with or without a retry policy, while an admin reads the reason',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the badge desk whose rebadge is a script's own write, once as is
      // and once tried twice, and Nadia, a member who may start both
      await startServerWithSchema({
        ...badgeDeskApp,
        automations: SCRIPT_REBADGES,
      } as never)
      await executeQuery(BADGE_DESK_ROWS)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN (control): she gives Margaux a badge nobody holds
      const free = await startWith(request, 'script-rebadge', 'B-5001')

      // THEN (control): the script's write is hers to make
      expect(free).toMatchObject({ status: 'completed' })

      // WHEN: she gives Margaux the badge Hugo already holds, through each
      const once = await startTakenRebadge(request, 'script-rebadge')
      const twice = await startTakenRebadge(request, 'script-rebadge-twice')

      // THEN: both runs say Resource not found wherever she reads them, and so
      // does each attempt, in the answer and in the run's detail
      expect({
        once: await errorsReadOf(request, once),
        twice: await errorsReadOf(request, twice),
        attemptsAnswered: attemptErrors(twice.output),
        attemptsInDetail: attemptErrors(await detailOf(request, twice.id)),
      }).toEqual({
        once: everywhere('Resource not found'),
        twice: everywhere('Resource not found'),
        attemptsAnswered: BOTH_ATTEMPTS_SHAPED,
        attemptsInDetail: BOTH_ATTEMPTS_SHAPED,
      })

      // AND: the reason is nowhere in what she reads
      const read = [
        once,
        twice,
        await detailOf(request, once.id),
        await detailOf(request, twice.id),
      ]
      expect(JSON.stringify(read)).not.toMatch(WRITE_REASON)

      // WHEN (control): Inès, an admin, starts the same rebadge
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      const asOperator = await startTakenRebadge(request, 'script-rebadge-twice')

      // THEN (control): she reads the write's own reason everywhere
      const reason = expect.stringContaining('Failed to update record 101 in employees')
      expect(await errorsReadOf(request, asOperator)).toEqual(everywhere(reason))
      expect(attemptErrors(asOperator.output)).toEqual([reason, reason])
    }
  )

  test(
    'APP-AUTOMATION-RETRY-097: a write a script reaches through a named action or through another automation is refused to the member who started the run in the same words, while an admin reads the reason',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the badge desk whose scripts leave the rebadge to a named action
      // and to an automation they call, and Nadia, a member who may start both
      await startServerWithSchema({
        ...badgeDeskApp,
        actions: [NAMED_REBADGE],
        automations: RELAYED_REBADGES,
      } as never)
      await executeQuery(BADGE_DESK_ROWS)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN (control): she gives Margaux a free badge through each
      const freeByName = await startWith(request, 'rebadge-by-named-action', 'B-5001')
      const freeByCall = await startWith(request, 'rebadge-by-call', 'B-5002')

      // THEN (control): both reach Margaux's row
      expect([freeByName.status, freeByCall.status]).toEqual(['completed', 'completed'])
      const margaux = await executeQuery('SELECT badge FROM employees WHERE id = 101')
      expect(margaux.rows).toEqual([{ badge: 'B-5002' }])

      // WHEN: she gives Margaux the badge Hugo already holds, through each
      const byName = await startTakenRebadge(request, 'rebadge-by-named-action')
      const byCall = await startTakenRebadge(request, 'rebadge-by-call')

      // THEN: both runs say Resource not found wherever she reads them
      expect({
        byName: await errorsReadOf(request, byName),
        byCall: await errorsReadOf(request, byCall),
      }).toEqual({
        byName: everywhere('Resource not found'),
        byCall: everywhere('Resource not found'),
      })
      expect(JSON.stringify([byName, byCall])).not.toMatch(WRITE_REASON)

      // WHEN (control): Inès, an admin, starts both
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      const nameAsOperator = await startTakenRebadge(request, 'rebadge-by-named-action')
      const callAsOperator = await startTakenRebadge(request, 'rebadge-by-call')

      // THEN (control): she reads the write's own reason on both
      expect(nameAsOperator.error).toContain('Failed to update record 101 in employees')
      expect(callAsOperator.error).toContain('Failed to update record 101 in employees')
    }
  )

  test(
    'APP-AUTOMATION-RETRY-098: a script that catches a refused write and answers or fails in its own words is read as its author wrote it, by the member who started the run and by an admin',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the badge desk with two scripts that catch the refusal, one going
      // on with an answer of its own and one failing with a sentence of its own
      await startServerWithSchema({
        ...badgeDeskApp,
        automations: WORDED_REBADGES,
      } as never)
      await executeQuery(BADGE_DESK_ROWS)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: Nadia, a member, gives Margaux the badge Hugo already holds
      const advised = await startTakenRebadge(request, 'rebadge-or-advise')
      const explained = await startTakenRebadge(request, 'rebadge-or-explain')

      // THEN: the first run completes with the script's answer
      expect(advised).toMatchObject({ status: 'completed' })
      expect(JSON.stringify(advised.output)).toContain(ADVICE)

      // AND: the second fails with the script's sentence, wherever she reads it
      expect(await errorsReadOf(request, explained)).toEqual(
        everywhere(expect.stringContaining(ADVICE))
      )
      expect(attemptErrors(explained.output)).toEqual([
        expect.stringContaining(ADVICE),
        expect.stringContaining(ADVICE),
      ])

      // WHEN: Inès, an admin, starts the second
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      const asOperator = await startTakenRebadge(request, 'rebadge-or-explain')

      // THEN: she reads the same sentence
      expect(asOperator.error).toBe(explained.error)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-099: a script that catches a refused write and throws that same error again is read as one that never caught it: Resource not found to the member who started the run, the reason to an admin',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the badge desk whose script notes the refusal, then throws the
      // error it caught, and Nadia, a member who may start it
      await startServerWithSchema({
        ...badgeDeskApp,
        automations: [NOTED_REBADGE],
      } as never)
      await executeQuery(BADGE_DESK_ROWS)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: she gives Margaux the badge Hugo already holds
      const run = await startTakenRebadge(request, 'rebadge-and-note')

      // THEN: the run says Resource not found wherever she reads it
      expect(await errorsReadOf(request, run)).toEqual(everywhere('Resource not found'))
      expect(JSON.stringify(run)).not.toMatch(WRITE_REASON)

      // WHEN (control): Inès, an admin, opens the same run
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      const asOperator = await detailOf(request, run.id)

      // THEN (control): she reads the write's own reason
      expect(asOperator.steps?.[0]?.error).toContain('Failed to update record 101 in employees')
    }
  )
})

// ── An error a script never handles (APP-AUTOMATION-RETRY-101..103)
//
// An error may leave a script outside the code it awaits: a call nobody waits
// for, a throw from a timer. It reads as the same error would, awaited.

/** What the script does while the error leaves on its own: it is still at work. */
const STILL_AT_WORK =
  'await new Promise((resolve) => setTimeout(resolve, 10_000)); return { done: true }'

/** The refused write, wrapped by the author in an error of the desk's own. */
const WRAPPED_REBADGE = `(async () => { try { await ${REBADGE_CALL} } catch (cause) { throw Object.assign(new Error('The badge desk could not finish'), { cause }) } })()`

/** Two tries at the same taken badge, the first to succeed winning. */
const EITHER_REBADGE = `(Promise as any).any([${REBADGE_CALL}, ${REBADGE_CALL}])`

/** Something thrown that is no error: an object with details of the desk. */
const THROW_DESK_DETAILS = "throw { desk: 'Front desk 4', drawer: 'D-7731' }"

/** A manual automation whose script awaits `call`, and one that never does. */
const awaitedAndNot = (name: string, call: string) => [
  deskAutomation(`${name}-awaited`, `${name}, awaited`, badgeScript(`return await ${call}`)),
  deskAutomation(name, name, badgeScript(`void ${call}; ${STILL_AT_WORK}`)),
]

/** A manual automation whose script throws, and one that throws from a timer. */
const thrownAndLater = (name: string, thrown: string) => [
  deskAutomation(`${name}-awaited`, `${name}, at once`, badgeScript(thrown)),
  deskAutomation(name, name, badgeScript(`setTimeout(() => { ${thrown} }, 0); ${STILL_AT_WORK}`)),
]

/** Every way an error leaves a script unhandled, each beside its awaited twin. */
const unhandledErrors = (printerUrl: string) => [
  ...awaitedAndNot('refused-write', REBADGE_CALL),
  ...awaitedAndNot('wrapped-refusal', WRAPPED_REBADGE),
  ...awaitedAndNot('either-refused', EITHER_REBADGE),
  ...thrownAndLater('desk-details', THROW_DESK_DETAILS),
  ...awaitedAndNot('printer-refusal', `context.actions.http.get({ url: '${printerUrl}' })`),
]

/** The names of {@link unhandledErrors}, without their awaited twins. */
const UNHANDLED = [
  'refused-write',
  'wrapped-refusal',
  'either-refused',
  'desk-details',
  'printer-refusal',
] as const

/** The script's own text, the engine's files, and what the thrown object held. */
const BEYOND_THE_MESSAGE =
  /async function|context\.actions|code-action|code-step|call-rejection|D-7731/i

/** Start each of `automations` with a badge someone holds, and read its errors. */
const errorsOfEach = async (
  request: APIRequestContext,
  automations: ReadonlyArray<string>,
  takenBadge = 'B-2077'
) => {
  const read: Record<string, Awaited<ReturnType<typeof errorsReadOf>>> = {}
  for (const automation of automations) {
    const run = await startWith(request, automation, takenBadge)
    expect(run.status, automation).toBe('failed')
    read[automation.replace('-awaited', '')] = await errorsReadOf(request, run)
  }
  return read
}

/** The badge printer's token: a configured secret the scripts below are filled with. */
const PRINTER_TOKEN = { key: 'PRINTER_TOKEN', default: 'prn-live-4c81e7' }

/** Scripts whose throwing line holds the token: beside the message, and in it. */
const PRINTER_SCRIPTS = [
  {
    ...deskAutomation(
      'print-badge',
      'Print a badge',
      badgeScript(
        `setTimeout(() => { const token = '$env.PRINTER_TOKEN'; throw new Error(token ? 'Badge printer offline' : 'No token') }, 0); ${STILL_AT_WORK}`
      )
    ),
    retry: { maxAttempts: 2 },
  },
  {
    ...deskAutomation(
      'pair-printer',
      'Pair the printer',
      badgeScript(
        `setTimeout(() => { throw new Error('Badge printer refused token $env.PRINTER_TOKEN') }, 0); ${STILL_AT_WORK}`
      )
    ),
    retry: { maxAttempts: 2 },
  },
]

/** The same wrapped refusal, in an automation whose runs keep no error text. */
const CONFIDENTIAL_REBADGE = {
  ...deskAutomation(
    'rebadge-in-confidence',
    'Rebadge, in confidence',
    badgeScript(
      `setTimeout(() => { throw new Error('Margaux asked for a new badge') }, 0); ${STILL_AT_WORK}`
    )
  ),
  confidential: true,
}

test.describe('US-AUTOMATIONS-RETRY-AND-FAILURE-005: an error a script never handles reads as the same error awaited', () => {
  test(
    'APP-AUTOMATION-RETRY-101: an error that leaves a script unhandled reads as the same error awaited, to the member who started the run and to an admin: its own message, without the script, the engine or what a thrown object holds',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      mockServer,
    }) => {
      test.setTimeout(120_000)

      // GIVEN: the badge desk, a badge printer that refuses the outside request,
      // five scripts whose error nobody waits for, each beside its awaited twin,
      // and Nadia, a member who may start them all
      await mockServer.seedResponse('printers/7', { fault: 'tray open' }, 403)
      await startServerWithSchema({
        ...badgeDeskApp,
        automations: unhandledErrors(mockServer.getApiUrl('printers/7')),
      } as never)
      await executeQuery(BADGE_DESK_ROWS)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN (control): she starts each script that awaits its error
      const awaited = await errorsOfEach(
        request,
        UNHANDLED.map((name) => `${name}-awaited`)
      )

      // THEN (control): the refused write is the engine's word, the wrapped one
      // its author's, and the printer's refusal says what the printer answered
      expect(awaited).toMatchObject({
        'refused-write': everywhere('Resource not found'),
        'wrapped-refusal': everywhere('The badge desk could not finish'),
        'printer-refusal': everywhere(expect.stringContaining('403')),
      })

      // WHEN: she starts each script that does not
      const unhandled = await errorsOfEach(request, UNHANDLED)

      // THEN: each error reads as its awaited twin, wherever she reads it, and
      // carries nothing beyond its message
      expect(unhandled).toEqual(awaited)
      expect(JSON.stringify(unhandled)).not.toMatch(BEYOND_THE_MESSAGE)
      expect(JSON.stringify(unhandled)).not.toMatch(WRITE_REASON)

      // WHEN: Inès, an admin, starts them
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      const asOperator = await errorsOfEach(request, UNHANDLED)

      // THEN: she reads the refused write's own reason, and every other error in
      // the words the member read, the outer message of the wrapped one included
      expect(asOperator).toEqual({
        ...awaited,
        'refused-write': everywhere(
          expect.stringContaining('Failed to update record 101 in employees')
        ),
      })
    }
  )

  test(
    'APP-AUTOMATION-RETRY-102: a configured secret on the line of a script that throws is nowhere in the answer to the start, its attempts included, nor in the run detail, for the member who started it and for an admin',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the badge desk with two scripts tried twice, whose throwing line is
      // filled with the printer's token, and Nadia, a member who may start both
      await startServerWithSchema({
        ...badgeDeskApp,
        env: [PRINTER_TOKEN],
        automations: PRINTER_SCRIPTS,
      } as never)
      await executeQuery(BADGE_DESK_ROWS)

      for (const [create, email] of [
        [createAuthenticatedMember, 'nadia@verdier.example'],
        [createAuthenticatedAdmin, 'ines@verdier.example'],
      ] as const) {
        await create({ email, password: 'Pass123!' })

        // WHEN: she starts both
        const printed = await startTakenRebadge(request, 'print-badge')
        const paired = await startTakenRebadge(request, 'pair-printer')
        const details = [await detailOf(request, printed.id), await detailOf(request, paired.id)]

        // THEN: the first run and each of its attempts say the error's message
        const offline = 'Badge printer offline'
        expect(await errorsReadOf(request, printed)).toEqual(everywhere(offline))
        expect(attemptErrors(printed.output)).toEqual([offline, offline])
        expect(attemptErrors(details[0])).toEqual([offline, offline])

        // AND: the second says its message with the token masked
        const refused = 'Badge printer refused token ***'
        expect(await errorsReadOf(request, paired)).toEqual(everywhere(refused))
        expect(attemptErrors(paired.output)).toEqual([refused, refused])
        expect(attemptErrors(details[1])).toEqual([refused, refused])

        // AND: the token is nowhere in what she reads
        expect(JSON.stringify([printed, paired, details])).not.toContain(PRINTER_TOKEN.default)
      }
    }
  )

  test(
    'APP-AUTOMATION-RETRY-103: the server log holds the detail of an error a script never handled, the refusal inside it included, with configured secrets masked, and nothing of a confidential automation',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      serverOutput,
    }) => {
      // GIVEN: the badge desk in a process of its own, with a script that wraps
      // the refused write, one whose message holds the printer's token and a
      // confidential one, and Nadia, a member who may start them
      await startServerWithSchema(
        {
          ...badgeDeskApp,
          env: [PRINTER_TOKEN],
          automations: [
            CONFIDENTIAL_REBADGE,
            ...awaitedAndNot('wrapped-refusal', WRAPPED_REBADGE),
            ...PRINTER_SCRIPTS,
          ],
        } as never,
        { mode: 'spawn' }
      )
      await executeQuery(BADGE_DESK_ROWS)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: she starts the three, the confidential one first
      for (const automation of ['rebadge-in-confidence', 'wrapped-refusal', 'pair-printer']) {
        expect(await startTakenRebadge(request, automation)).toMatchObject({
          status: expect.stringMatching(/failed|exhausted/),
        })
      }

      // THEN: whoever operates the instance reads the outer message in the log,
      // the refusal inside it, and the printer's error with the token masked
      await expect.poll(() => serverOutput()).toContain('Badge printer refused token ***')
      expect(serverOutput()).toContain('The badge desk could not finish')
      expect(serverOutput()).toContain('Failed to update record 101 in employees')
      expect(serverOutput()).not.toContain(PRINTER_TOKEN.default)

      // AND: the confidential automation's error is not there
      expect(serverOutput()).not.toContain('Margaux asked for a new badge')
    }
  )
})

// ── A visitor's press reads as a member's start (APP-AUTOMATION-RETRY-100)

test.describe('US-AUTOMATIONS-RETRY-AND-FAILURE-005: a visitor who presses a public button is answered as any starter who is not an admin', () => {
  test(
    'APP-AUTOMATION-RETRY-100: a visitor who is not signed in and presses a button on a public page reads Resource not found for a run refused, at each attempt, because another record holds the value, and nothing of the reason',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a public page whose button puts an address on a waiting list
      // anyone may add to and only admins may read, each write tried twice,
      // and Camille's address already on it
      await startServerWithSchema({
        name: 'atelier-waitlist',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [{ id: 1, ...WAITLIST_TABLE }],
        automations: [JOIN_WAITLIST],
        pages: [WAITLIST_PAGE],
      } as never)
      await executeQuery("INSERT INTO waitlist (email) VALUES ('camille.roux@example.org')")

      // THEN (control): the visitor may not read the list
      expect((await request.get('/api/tables/waitlist/records')).ok()).toBe(false)

      // WHEN (control): she puts an address nobody gave on it
      const joined = await pressWaitlist(request, 'lucas.petit@example.org')

      // THEN (control): it is taken
      expect(joined).toMatchObject({ status: 'completed' })

      // WHEN: she gives Camille's address
      const refused = await pressWaitlist(request, 'camille.roux@example.org')

      // THEN: the run answers Resource not found, and the database's reason nowhere
      expect(refused.error).toBe('Resource not found')
      expect(JSON.stringify(refused)).not.toMatch(/unique|constraint|duplicate|failed to create/i)

      // WHEN (control): Inès, an admin, opens the run
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })

      // THEN (control): she reads the database's reason on both attempts
      const reasons = attemptErrors(await detailOf(request, refused.id))
      expect(reasons).toHaveLength(2)
      for (const reason of reasons) expect(reason).toMatch(/unique/i)
    }
  )
})
