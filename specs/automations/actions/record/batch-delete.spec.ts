/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { findRunSteps, getLatestRunByName } from '@/specs/fixtures/automations'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'

/**
 * E2E Tests for Record Batch Delete Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-RECORD-BATCH-DELETE
 *
 * ── Shape note ───────────────────────────────────────────────────────────────
 *
 * Unlike `batchCreate` / `batchUpdate` / `batchUpsert`, `batchDelete` takes NO
 * `items` array: its props are `{ table, filter, limit }` (see
 * `src/domain/models/app/automations/actions/record/batch-delete.ts`). It is a
 * query-then-delete, so the interesting cases are "how many matched" and the
 * `limit` safety valve — not per-item error handling.
 *
 * ── Why these tests read rows back ───────────────────────────────────────────
 *
 * A step that deleted nothing could still report success. Rows are therefore counted through the
 * records API after the run (which also respects soft-delete, so a soft-deleted row correctly
 * reads as gone).
 */

const eventsTable = {
  id: 1,
  name: 'events',
  fields: [{ id: 1, name: 'kind', type: 'single-line-text' as const }],
}

const staleFilter = {
  conditions: [{ field: 'kind', operator: 'equals', value: 'stale' }],
}

const stepOutput = async (
  executeQuery: ExecuteQueryFn,
  automationName: string,
  stepName: string
): Promise<Record<string, unknown>> => {
  const run = await getLatestRunByName(executeQuery, automationName)
  const steps = await findRunSteps(executeQuery, run.id)
  // Persisted step output arrives as a JSON string on both engines — see the
  // note in batch-update.spec.ts.
  const raw: unknown = steps.find((s) => s.actionName === stepName)?.output
  return (typeof raw === 'string' ? JSON.parse(raw) : (raw ?? {})) as Record<string, unknown>
}

/** Every surviving event's `kind`, read through the records API. */
const remainingKinds = async (request: {
  get: (url: string) => Promise<{ json: () => Promise<unknown> }>
}): Promise<readonly string[]> => {
  const res = await request.get('/api/tables/events/records')
  const { records } = (await res.json()) as {
    readonly records: readonly { readonly fields: { kind: string } }[]
  }
  return records.map((r) => r.fields.kind).sort()
}

/** Seed `events` with three stale rows and two fresh ones. */
const seedEvents = async (request: {
  post: (url: string, opts: { data: unknown }) => Promise<{ status: () => number }>
}): Promise<void> => {
  for (const kind of ['stale', 'stale', 'stale', 'fresh', 'fresh']) {
    const created = await request.post('/api/tables/events/records', { data: { kind } })
    expect(created.status()).toBe(201)
  }
}

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-BATCH-DELETE: Batch Delete Records', () => {
  test(
    'APP-AUTOMATION-ACTION-RECORD-BATCHDELETE-001: batchDelete removes every record matching the filter and leaves the rest',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: Five events — three stale, two fresh — and an automation that
      // batch-deletes the stale ones.
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [eventsTable],
        automations: [
          {
            name: 'purge-stale',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'purge',
                type: 'record',
                operator: 'batchDelete',
                props: { table: 'events', filter: staleFilter },
              },
            ],
          },
          {
            name: 'purge-broken',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'purge',
                type: 'record',
                operator: 'batchDelete',
                props: {
                  table: 'events',
                  filter: {
                    conditions: [
                      { field: '{{trigger.data.column}}', operator: 'equals', value: 'stale' },
                    ],
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      await seedEvents(request)

      // WHEN: The purge automation runs
      const response = await request.post('/api/automations/purge-stale/webhook', { data: {} })
      expect(response.status()).toBe(200)

      // THEN: Only the two fresh events survive. Counting rows — not trusting a
      // returned `deleted` tally — is what a no-op handler cannot satisfy.
      expect(await remainingKinds(request)).toEqual(['fresh', 'fresh'])

      // AND: The step reports what it matched and what it removed.
      const output = await stepOutput(executeQuery, 'purge-stale', 'purge')
      expect(output['matched']).toBe(3)
      expect(output['deleted']).toBe(3)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-BATCHDELETE-002: exceeding the limit fails the run WITHOUT deleting anything',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: The same purge, capped at `limit: 2`, against three stale rows.
      // The schema calls `limit` a "safety limit" (1-10000), so the contract is
      // refuse-the-whole-operation — NOT "delete the first 2 and call it done",
      // which would silently half-purge and leave the operator believing the
      // filter was wrong rather than the cap.
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [eventsTable],
        automations: [
          {
            name: 'purge-capped',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'purge',
                type: 'record',
                operator: 'batchDelete',
                props: { table: 'events', filter: staleFilter, limit: 2 },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      await seedEvents(request)

      // WHEN: The capped purge runs against a match set larger than the cap
      const response = await request.post('/api/automations/purge-capped/webhook', { data: {} })
      // 500, not 200: a run that ends in `failure` escalates the synchronous
      // webhook status (webhook-handler.ts), deliberately, so a caller is never
      // told the work was committed when it was not. Every other automation
      // spec that drives a run to failure over a webhook pins 500 the same way.
      expect(response.status()).toBe(500)

      // THEN: NOTHING was deleted — all five rows survive. A partial delete here
      // is the failure mode the limit exists to prevent, so "3 stale rows still
      // present" is the load-bearing assertion, not the run status.
      expect(await remainingKinds(request)).toEqual(['fresh', 'fresh', 'stale', 'stale', 'stale'])

      // AND: The run failed, and the operator can see BOTH numbers that explain
      // why — how many matched (3) and what the cap was (2). An error saying
      // only "limit exceeded" leaves them guessing how far over they are.
      const run = await getLatestRunByName(executeQuery, 'purge-capped')
      expect(run.status).toBe('failed')

      const steps = await findRunSteps(executeQuery, run.id)
      const message = steps.find((s) => s.actionName === 'purge')?.error ?? ''
      expect(message).toMatch(/limit/i)
      expect(message).toContain('3')
      expect(message).toContain('2')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-BATCHDELETE-003: a filter matching nothing deletes nothing and succeeds',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: A purge whose filter matches no row. Distinct from -002: an empty
      // match set is a normal outcome (nothing to clean up), not a safety
      // violation, so it must NOT fail the run.
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [eventsTable],
        automations: [
          {
            name: 'purge-none',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'purge',
                type: 'record',
                operator: 'batchDelete',
                props: {
                  table: 'events',
                  filter: {
                    conditions: [{ field: 'kind', operator: 'equals', value: 'nonexistent' }],
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      await seedEvents(request)

      // WHEN: The no-match purge runs
      const response = await request.post('/api/automations/purge-none/webhook', { data: {} })
      expect(response.status()).toBe(200)

      // THEN: Every row survives, the run completes, and the step reports a zero tally. The zero
      // tally is what separates "matched nothing" from "the handler never ran" — a no-op emits no
      // output at all.
      expect(await remainingKinds(request)).toEqual(['fresh', 'fresh', 'stale', 'stale', 'stale'])

      const run = await getLatestRunByName(executeQuery, 'purge-none')
      expect(run.status).not.toBe('failed')

      const output = await stepOutput(executeQuery, 'purge-none', 'purge')
      expect(output['matched']).toBe(0)
      expect(output['deleted']).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-BATCHDELETE-004: a lookup that fails fails the run instead of reporting an empty match set',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: A purge whose filter names a column that does not exist. The
      // query the handler runs to find its victims therefore FAILS, exactly as
      // it would on a revoked grant or a dropped connection mid-purge.
      //
      // The field arrives from the webhook payload rather than being written literally, because a
      // LITERAL unknown filter field is refused at boot by the AppSchema cross-validation
      // ("filters on field 'knid' which does not exist"). A payload-supplied field is what still
      // reaches the query: `resolveTriggerInValue` rewrites every string leaf, including a
      // condition's `field`, so the column name only exists once a request arrives. See
      // `specs/automations/actions/record/filter-fields.spec.ts`.
      //
      // Postgres-specific by nature, and this file runs on the default engine.
      // On SQLite `sql.identifier` double-quotes the column and the
      // double-quoted-string misfeature degrades it to a string LITERAL, so
      // `"knid" = 'stale'` matches nothing instead of raising. The
      // dialect-independent assertion on the same seam is the unit test in
      // `src/application/use-cases/automations/action-handlers/record/batch.test.ts`.
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [eventsTable],
        automations: [
          {
            name: 'purge-broken',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'purge',
                type: 'record',
                operator: 'batchDelete',
                props: {
                  table: 'events',
                  filter: {
                    conditions: [
                      { field: '{{trigger.data.column}}', operator: 'equals', value: 'stale' },
                    ],
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      await seedEvents(request)

      // WHEN: The broken purge runs
      // `knid` — a plausible transposition of the real `kind`.
      const response = await request.post('/api/automations/purge-broken/webhook', {
        data: { column: 'knid' },
      })

      // THEN: The run FAILS. A failed lookup is never read as an empty match set: `matched: 0,
      // deleted: 0` would be indistinguishable from "there was nothing to clean up", and a
      // nightly purge could stay broken behind a green run.
      expect(response.status()).toBe(500)

      const run = await getLatestRunByName(executeQuery, 'purge-broken')
      expect(run.status).toBe('failed')

      // AND: The error names the column it could not query, so the operator can
      // act on it without reading the database.
      const steps = await findRunSteps(executeQuery, run.id)
      const message = steps.find((s) => s.actionName === 'purge')?.error ?? ''
      expect(message).toContain('knid')

      // AND: Nothing was touched — a purge that could not resolve its targets
      // must not have deleted anything on its way to failing.
      expect(await remainingKinds(request)).toEqual(['fresh', 'fresh', 'stale', 'stale', 'stale'])
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-RECORD-BATCHDELETE-REGRESSION: user can complete full batch delete workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [eventsTable],
        automations: [
          {
            name: 'purge-none',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'purge',
                type: 'record',
                operator: 'batchDelete',
                props: {
                  table: 'events',
                  filter: {
                    conditions: [{ field: 'kind', operator: 'equals', value: 'nonexistent' }],
                  },
                },
              },
            ],
          },
          {
            name: 'purge-capped',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'purge',
                type: 'record',
                operator: 'batchDelete',
                props: { table: 'events', filter: staleFilter, limit: 2 },
              },
            ],
          },
          {
            name: 'purge-stale',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'purge',
                type: 'record',
                operator: 'batchDelete',
                props: { table: 'events', filter: staleFilter },
              },
            ],
          },
          {
            name: 'purge-broken',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'purge',
                type: 'record',
                operator: 'batchDelete',
                props: {
                  table: 'events',
                  filter: {
                    conditions: [
                      { field: '{{trigger.data.column}}', operator: 'equals', value: 'stale' },
                    ],
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      await seedEvents(request)

      // Ordered so each step leaves the data the next one expects: the two
      // non-deleting cases run first, then the real purge.
      await test.step('APP-AUTOMATION-ACTION-RECORD-BATCHDELETE-003: a filter matching nothing deletes nothing and succeeds', async () => {
        const response = await request.post('/api/automations/purge-none/webhook', { data: {} })
        expect(response.status()).toBe(200)

        expect(await remainingKinds(request)).toEqual(['fresh', 'fresh', 'stale', 'stale', 'stale'])

        const run = await getLatestRunByName(executeQuery, 'purge-none')
        expect(run.status).not.toBe('failed')

        const output = await stepOutput(executeQuery, 'purge-none', 'purge')
        expect(output['matched']).toBe(0)
        expect(output['deleted']).toBe(0)
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-BATCHDELETE-002: exceeding the limit fails the run without deleting anything', async () => {
        const response = await request.post('/api/automations/purge-capped/webhook', { data: {} })
        // A failed run escalates the webhook status to 500 — see -002 above.
        expect(response.status()).toBe(500)

        expect(await remainingKinds(request)).toEqual(['fresh', 'fresh', 'stale', 'stale', 'stale'])

        const run = await getLatestRunByName(executeQuery, 'purge-capped')
        expect(run.status).toBe('failed')

        const steps = await findRunSteps(executeQuery, run.id)
        const message = steps.find((s) => s.actionName === 'purge')?.error ?? ''
        expect(message).toMatch(/limit/i)
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-BATCHDELETE-004: a failed lookup fails the run instead of reporting an empty match set', async () => {
        const response = await request.post('/api/automations/purge-broken/webhook', {
          data: { column: 'knid' },
        })
        expect(response.status()).toBe(500)

        const run = await getLatestRunByName(executeQuery, 'purge-broken')
        expect(run.status).toBe('failed')

        const steps = await findRunSteps(executeQuery, run.id)
        const message = steps.find((s) => s.actionName === 'purge')?.error ?? ''
        expect(message).toContain('knid')

        // Nothing was touched on the way to failing.
        expect(await remainingKinds(request)).toEqual(['fresh', 'fresh', 'stale', 'stale', 'stale'])
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-BATCHDELETE-001: removes every matching record and leaves the rest', async () => {
        const response = await request.post('/api/automations/purge-stale/webhook', { data: {} })
        expect(response.status()).toBe(200)

        expect(await remainingKinds(request)).toEqual(['fresh', 'fresh'])

        const output = await stepOutput(executeQuery, 'purge-stale', 'purge')
        expect(output['matched']).toBe(3)
        expect(output['deleted']).toBe(3)
      })
    }
  )
})
