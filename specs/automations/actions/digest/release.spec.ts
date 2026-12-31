/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput, webhookAnswerWithRunOutput } from '@/specs/fixtures/automations'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'

/**
 * E2E Tests for Digest Release Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-DIGEST-RELEASE
 */

/** The two engines a test runs on in turn, one fresh database each. */
const BOTH_ENGINES = ['sqlite', 'postgres'] as const

/**
 * A support desk that batches its tickets into a digest and releases them
 * sorted — by a key written in the config, by a key whose name carries an
 * apostrophe, and by a key the caller names in the release request itself.
 */
const ticketDigestApp = {
  name: 'support-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  automations: [
    {
      name: 'collect-ticket',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'collect',
          type: 'digest' as const,
          operator: 'collect' as const,
          props: { digestKey: '{{trigger.data.digest}}', item: '{{trigger.data.ticket}}' },
        },
      ],
    },
    ...(
      [
        ['release-by-priority', 'by-priority', 'priority'],
        ['release-by-team', 'by-team', "owner's team"],
        ['release-by-request', 'by-request', '{{trigger.data.sortBy}}'],
      ] as const
    ).map(([name, digestKey, field]) => ({
      name,
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'release',
          type: 'digest' as const,
          operator: 'release' as const,
          props: { digestKey, sort: { field, direction: 'asc' as const } },
        },
      ],
    })),
  ],
}

/** Three tickets, collected in this order. */
const TICKETS = [
  { priority: 2, subject: 'Invoice missing', "owner's team": 'billing' },
  { priority: 3, subject: 'Password reset', "owner's team": 'accounts' },
  { priority: 1, subject: 'Outage in EU', "owner's team": 'platform' },
] as const

type DigestRequest = Parameters<Parameters<typeof test>[2]>[0]['request']

/** Collect the three tickets into `digest`, then release it and read the subjects. */
const releaseSubjects = async (
  request: DigestRequest,
  digest: string,
  release: string,
  body: Record<string, unknown> = {}
): Promise<{ readonly status: number; readonly subjects: readonly string[] }> => {
  for (const ticket of TICKETS) {
    const collected = await request.post('/api/automations/collect-ticket/webhook', {
      data: { digest, ticket },
    })
    // Collected once its run ended, in the answer or followed past it
    expect([200, 202]).toContain(collected.status())
    expect((await webhookAnswerWithRunOutput(request, collected)).status).toBe('completed')
  }
  const response = await request.post(`/api/automations/${release}/webhook`, { data: body })
  const payload = (await webhookAnswerWithRunOutput(request, response)) as {
    readonly status?: string
    readonly output?: { readonly items?: readonly { readonly subject: string }[] }
  }
  expect(payload.status, `${release} did not complete`).toBe('completed')
  return {
    status: response.status(),
    subjects: (payload.output?.items ?? []).map((item) => item.subject),
  }
}

/**
 * `sovrium validate` on a support desk whose one release sorts by `field`,
 * returning the exit code and everything the command printed.
 */
const validateReleaseSortedBy = async (
  field: string
): Promise<{ readonly exitCode: number | null; readonly output: string }> => {
  const configPath = await createTempConfigFile(
    JSON.stringify({
      name: 'support-desk',
      automations: [
        {
          name: 'release-tickets',
          trigger: { type: 'webhook', method: 'POST' },
          actions: [
            {
              name: 'release',
              type: 'digest',
              operator: 'release',
              props: { digestKey: 'tickets', sort: { field, direction: 'asc' } },
            },
          ],
        },
      ],
    }),
    'json'
  )
  try {
    const result = await captureCliCommand('validate', [configPath])
    return { exitCode: result.exitCode, output: `${result.stdout}\n${result.stderr}` }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

test.describe('US-AUTOMATIONS-ACTIONS-DIGEST-RELEASE: Digest Release Action', () => {
  test(
    'APP-AUTOMATION-ACTION-DIGEST-RELEASE-001: digest:release action flushes all collected items from a digest bucket and returns them',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation that collects items into a digest, then a separate automation releases them
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'collect-events',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'collectEvent',
                type: 'digest',
                operator: 'collect',
                props: {
                  digestKey: 'event-batch',
                  item: '{{trigger.data.event}}',
                },
              },
            ],
          },
          {
            name: 'release-events',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'releaseAll',
                type: 'digest',
                operator: 'release',
                props: {
                  digestKey: 'event-batch',
                },
              },
              respondWithStepOutput('{{steps.releaseAll}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Items are collected then the digest is released
      await request.post('/api/automations/collect-events/webhook', {
        data: { event: { type: 'click', page: '/home' } },
      })
      await request.post('/api/automations/collect-events/webhook', {
        data: { event: { type: 'click', page: '/about' } },
      })
      const response = await request.post('/api/automations/release-events/webhook', {
        data: {},
      })

      // THEN: Items returned AND bucket transitioned to 'released' status with released_at set.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.items).toHaveLength(2)
      expect(body.output?.items?.[0]?.type).toBe('click')

      const buckets = await executeQuery(
        `SELECT status, released_at FROM system.automation_digest_buckets WHERE digest_key = $1`,
        ['event-batch']
      )
      expect(buckets.rows[0].status).toBe('released')
      expect(buckets.rows[0].released_at).not.toBeNull()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DIGEST-RELEASE-002: digest:release action supports sort and limit to return a subset of collected items',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation that releases a digest with sort by timestamp desc and limit of 2
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'collect-logs',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'collectLog',
                type: 'digest',
                operator: 'collect',
                props: {
                  digestKey: 'log-batch',
                  item: '{{trigger.data.log}}',
                },
              },
            ],
          },
          {
            name: 'release-recent-logs',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'releaseRecent',
                type: 'digest',
                operator: 'release',
                props: {
                  digestKey: 'log-batch',
                  sort: { field: 'timestamp', direction: 'desc' },
                  limit: 2,
                },
              },
              respondWithStepOutput('{{steps.releaseRecent}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Multiple log entries are collected then released with sort and limit
      await request.post('/api/automations/collect-logs/webhook', {
        data: { log: { timestamp: '2025-01-01T00:00:00Z', message: 'First' } },
      })
      await request.post('/api/automations/collect-logs/webhook', {
        data: { log: { timestamp: '2025-01-03T00:00:00Z', message: 'Third' } },
      })
      await request.post('/api/automations/collect-logs/webhook', {
        data: { log: { timestamp: '2025-01-02T00:00:00Z', message: 'Second' } },
      })
      const response = await request.post('/api/automations/release-recent-logs/webhook', {
        data: {},
      })

      // THEN: Only 2 most recent in body AND bucket status flipped to 'released'.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.items).toHaveLength(2)
      expect(body.output?.items?.[0]?.message).toBe('Third')
      expect(body.output?.items?.[1]?.message).toBe('Second')

      const buckets = await executeQuery(
        `SELECT status FROM system.automation_digest_buckets WHERE digest_key = $1`,
        ['log-batch']
      )
      expect(buckets.rows[0].status).toBe('released')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-DIGEST-RELEASE-REGRESSION: user can complete full digest:release action workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      test.setTimeout(120_000)

      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'collect-for-release',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'collect',
                type: 'digest',
                operator: 'collect',
                props: { digestKey: 'test-release', item: '{{trigger.data.item}}' },
              },
            ],
          },
          {
            name: 'release-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'release',
                type: 'digest',
                operator: 'release',
                props: { digestKey: 'test-release' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-DIGEST-RELEASE-001: flushes collected items', async () => {
        const collected = await request.post('/api/automations/collect-for-release/webhook', {
          data: { item: { id: 1 } },
        })
        expect((await webhookAnswerWithRunOutput(request, collected)).status).toBe('completed')
        const response = await request.post('/api/automations/release-test/webhook', {
          data: {},
        })
        // Released once its run ended, in the answer or followed past it
        expect([200, 202]).toContain(response.status())
        expect((await webhookAnswerWithRunOutput(request, response)).status).toBe('completed')

        const buckets = await executeQuery(
          `SELECT status FROM system.automation_digest_buckets WHERE digest_key = $1`,
          ['test-release']
        )
        expect(buckets.rows[0].status).toBe('released')
      })

      await test.step('APP-AUTOMATION-ACTION-DIGEST-RELEASE-002: supports sort and limit', async () => {
        const response = await request.post('/api/automations/release-test/webhook', {
          data: {},
        })
        expect(response.status()).toBe(200)
      })

      // ── Story 2: APP-AUTOMATION-ACTION-DIGEST-RELEASE-REGRESSION-3
      // A third regression: validation boots no server.
      {
        await test.step('APP-AUTOMATION-ACTION-DIGEST-RELEASE-REGRESSION-3: a support desk learns at validation that its release sorts by a key, not a JSON path — APP-AUTOMATION-ACTION-DIGEST-RELEASE-004: a JSON-path sort key is refused and a plain key validates', async () => {
          const refused = await validateReleaseSortedBy('$.priority')
          expect(refused.exitCode, refused.output).toBe(1)
          expect(refused.output).toContain('"$.priority"')
          const accepted = await validateReleaseSortedBy('priority')
          expect(accepted.exitCode, accepted.output).toBe(0)
        })
      }

      // ── Story 3: APP-AUTOMATION-ACTION-DIGEST-RELEASE-REGRESSION-2, once per engine
      for (const dialect of BOTH_ENGINES) {
        await test.step('APP-AUTOMATION-ACTION-DIGEST-RELEASE-REGRESSION-2: a support desk releases its ticket digest in the order each release asks for, on either engine', async () => {
          await startServerWithSchema(ticketDigestApp, {
            freshDatabase: true,
            databaseEngine: dialect,
          })
          await createAuthenticatedAdmin()
        })

        await test.step('APP-AUTOMATION-ACTION-DIGEST-RELEASE-003: a configured, a quoted and a requested key each sort, and a crafted key is only a key', async () => {
          expect((await releaseSubjects(request, 'by-team', 'release-by-team')).subjects).toEqual([
            'Password reset',
            'Invoice missing',
            'Outage in EU',
          ])
          const crafted = await releaseSubjects(request, 'by-request', 'release-by-request', {
            sortBy: "priority' DESC, (SELECT 1) --",
          })
          expect(crafted.subjects.toSorted()).toEqual([
            'Invoice missing',
            'Outage in EU',
            'Password reset',
          ])
        })
      }

      // ── Story 4: APP-AUTOMATION-ACTION-DIGEST-RELEASE-REGRESSION-4
      // A fourth regression: validation only, like the third.
      {
        await test.step('APP-AUTOMATION-ACTION-DIGEST-RELEASE-REGRESSION-4: a support desk whose sort key is refused reads which property to fix and what to write — APP-AUTOMATION-ACTION-DIGEST-RELEASE-005: the refusal names sort.field alone and the key to write', async () => {
          const jsonPath = await validateReleaseSortedBy('$.priority')
          expect(jsonPath.exitCode, jsonPath.output).toBe(1)
          expect(jsonPath.output).toContain('sort.field')
          expect(jsonPath.output).toContain('"priority"')
          expect(jsonPath.output).not.toContain('Unexpected key')
          const empty = await validateReleaseSortedBy('')
          expect(empty.exitCode, empty.output).toBe(1)
          expect(empty.output).toContain('sort.field')
          expect(empty.output).not.toContain('Unexpected key')
        })
      }
    }
  )

  // The sort key reaches the release query as a JSON key, bound as a value: a crafted key neither
  // fails the run nor changes what it returns, on both engines.
  test(
    'APP-AUTOMATION-ACTION-DIGEST-RELEASE-003: a digest sorts by the key it names — one with an apostrophe too — and a key sent in the release request is only ever a key name',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      for (const dialect of BOTH_ENGINES) {
        // GIVEN: a support desk that batches tickets and releases them sorted
        await startServerWithSchema(ticketDigestApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin()

        // WHEN/THEN: sorted by priority, the outage comes first
        expect(
          (await releaseSubjects(request, 'by-priority', 'release-by-priority')).subjects
        ).toEqual(['Outage in EU', 'Invoice missing', 'Password reset'])

        // WHEN/THEN: a key whose name carries an apostrophe sorts by that key
        expect((await releaseSubjects(request, 'by-team', 'release-by-team')).subjects).toEqual([
          'Password reset',
          'Invoice missing',
          'Outage in EU',
        ])

        // WHEN/THEN: a key named in the request sorts by that key
        expect(
          (
            await releaseSubjects(request, 'by-request', 'release-by-request', {
              sortBy: 'subject',
            })
          ).subjects
        ).toEqual(['Invoice missing', 'Outage in EU', 'Password reset'])

        // WHEN: the request names a "key" written to rewrite the statement
        const crafted = await releaseSubjects(request, 'by-request', 'release-by-request', {
          sortBy: "priority' DESC, (SELECT 1) --",
        })

        // THEN: it is only a key no ticket has — the run completes and every
        // collected ticket is released, none lost and none added
        expect(crafted.status).toBe(200)
        expect(crafted.subjects.toSorted()).toEqual([
          'Invoice missing',
          'Outage in EU',
          'Password reset',
        ])
      }
    }
  )

  // A key starting with "$" reads as a JSON path on SQLite and as a plain key on PostgreSQL, so
  // the same release would sort two ways. A sort key names a key of the collected items, so a "$"
  // key is refused before anything runs.
  test(
    'APP-AUTOMATION-ACTION-DIGEST-RELEASE-004: a release whose sort key is written as a JSON path is refused when the config is validated, naming the key',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: a support desk whose release sorts its tickets by "$.priority"
      // WHEN: the config is validated
      const refused = await validateReleaseSortedBy('$.priority')

      // THEN: validation fails and names the key it refused
      expect(refused.exitCode, `a JSON-path sort key was accepted:\n${refused.output}`).toBe(1)
      expect(refused.output).toContain('"$.priority"')

      // GIVEN/WHEN: the same release sorts by the key "priority"
      const accepted = await validateReleaseSortedBy('priority')

      // THEN: the config validates
      expect(accepted.exitCode, `the key "priority" was refused:\n${accepted.output}`).toBe(0)
    }
  )

  // A "$" or an empty sort key is refused by one report, which never blames a correct `operator:
  // release`: it blames the release alone, names `sort.field`, and says what to write instead.
  test(
    'APP-AUTOMATION-ACTION-DIGEST-RELEASE-005: a refused sort key is reported against sort.field alone, saying what to write, never as an unexpected operator',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: a support desk whose release sorts its tickets by "$.priority"
      // WHEN: the config is validated
      const jsonPath = await validateReleaseSortedBy('$.priority')

      // THEN: validation fails, naming `sort.field` and the key to write instead
      expect(jsonPath.exitCode, jsonPath.output).toBe(1)
      expect(jsonPath.output).toContain('sort.field')
      expect(jsonPath.output).toContain('name a key of the collected items')
      expect(jsonPath.output).toContain('"priority"')

      // AND: the correct `operator: release` is not blamed
      expect(jsonPath.output).not.toContain('Unexpected key')
      expect(jsonPath.output).not.toMatch(/\boperator\b/)

      // GIVEN/WHEN: the same release with an empty sort key
      const empty = await validateReleaseSortedBy('')

      // THEN: the report names `sort.field` and what it must hold, and nothing else
      expect(empty.exitCode, empty.output).toBe(1)
      expect(empty.output).toContain('sort.field')
      expect(empty.output).toContain('name a key of the collected items')
      expect(empty.output).not.toContain('Unexpected key')
    }
  )
})
