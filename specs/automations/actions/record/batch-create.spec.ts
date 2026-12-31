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
 * E2E Tests for Record Batch Create Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-RECORD-BATCH-CREATE
 *
 * ── What this file pins ──────────────────────────────────────────────────────
 *
 * `continueOnItemError` decides what happens to the items after a failed one: by default the step
 * stops at the first failure, and with the flag it goes on to the remaining items. These tests
 * pin both halves of the flag.
 *
 * ── Why the failing item is a UNIQUE violation ───────────────────────────────
 *
 * A per-item failure has to be deterministic on both engines. A duplicate on a
 * `unique: true` column surfaces as a typed `UniqueConstraintViolationError`
 * through a dialect-aware classifier (Postgres SQLSTATE `23505`, SQLite
 * `SQLITE_CONSTRAINT_UNIQUE`) rather than as driver text, so it fails the item
 * — not the whole Effect — identically either side.
 *
 * ── Why these tests read rows back ───────────────────────────────────────────
 *
 * The returned counts cannot distinguish "stopped after the failure" from
 * "attempted everything and tallied afterwards" — only the presence or absence
 * of the row AFTER the failing item can. Every test below therefore reads the
 * table back through the records API.
 */

const contactsTable = {
  id: 1,
  name: 'contacts',
  fields: [
    { id: 1, name: 'email', type: 'email' as const, required: true, unique: true },
    { id: 2, name: 'status', type: 'single-line-text' as const },
  ],
}

const auditTable = {
  id: 2,
  name: 'audit',
  fields: [{ id: 1, name: 'note', type: 'single-line-text' as const }],
}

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

/** Every contact's email, sorted, read through the records API. */
const emails = async (request: {
  get: (url: string) => Promise<{ json: () => Promise<unknown> }>
}): Promise<readonly string[]> => {
  const res = await request.get('/api/tables/contacts/records')
  const { records } = (await res.json()) as {
    readonly records: readonly { readonly fields: { email: string } }[]
  }
  return records.map((r) => r.fields.email).sort()
}

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-BATCH-CREATE: Batch Create Records', () => {
  test(
    'APP-AUTOMATION-ACTION-RECORD-BATCHCREATE-001: batchCreate inserts every item of the array',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: An automation whose batchCreate takes its items from the trigger
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [contactsTable],
        automations: [
          {
            name: 'bulk-create',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'createAll',
                type: 'record',
                operator: 'batchCreate',
                props: { table: 'contacts', items: '{{trigger.data.items}}' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Two items are submitted
      const response = await request.post('/api/automations/bulk-create/webhook', {
        data: {
          items: [
            { email: 'alice@example.com', status: 'active' },
            { email: 'bob@example.com', status: 'pending' },
          ],
        },
      })
      expect(response.status()).toBe(200)

      // THEN: Both rows exist. Reading them back — not the returned counts — is
      // what distinguishes a real batch from a handler that reports `2` and
      // writes nothing.
      expect(await emails(request)).toEqual(['alice@example.com', 'bob@example.com'])

      // AND: The step reports the batch tally.
      const output = await stepOutput(executeQuery, 'bulk-create', 'createAll')
      expect(output['created']).toBe(2)
      expect(output['failed']).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-BATCHCREATE-002: continueOnItemError keeps the batch going past an item that fails to insert',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: The same batch action, opted into `continueOnItemError`
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [contactsTable],
        automations: [
          {
            name: 'bulk-create-lenient',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'createAll',
                type: 'record',
                operator: 'batchCreate',
                props: {
                  table: 'contacts',
                  items: '{{trigger.data.items}}',
                  continueOnItemError: true,
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      const seeded = await request.post('/api/tables/contacts/records', {
        data: { email: 'taken@example.com', status: 'existing' },
      })
      expect(seeded.status()).toBe(201)

      // WHEN: The FIRST item duplicates an existing email, and a valid item follows
      const response = await request.post('/api/automations/bulk-create-lenient/webhook', {
        data: {
          items: [
            { email: 'taken@example.com', status: 'dupe' },
            { email: 'fresh@example.com', status: 'new' },
          ],
        },
      })
      expect(response.status()).toBe(200)

      // THEN: The batch did NOT abandon the remaining items — `fresh` lands even
      // though the item before it failed. Placing the bad item first is
      // deliberate: with it last, "continued" and "stopped" would be
      // observationally identical.
      expect(await emails(request)).toEqual(['fresh@example.com', 'taken@example.com'])

      // AND: The rejected item is counted as failed, not silently swallowed.
      const output = await stepOutput(executeQuery, 'bulk-create-lenient', 'createAll')
      expect(output['created']).toBe(1)
      expect(output['failed']).toBe(1)

      const run = await getLatestRunByName(executeQuery, 'bulk-create-lenient')
      expect(run.status).not.toBe('failed')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-BATCHCREATE-003: without continueOnItemError a failed item stops the batch and halts the run',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: The batch action with `continueOnItemError` omitted (default
      // false), followed by a second action that writes an audit row. That
      // follow-up action is the observable proof of "the run halted".
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [contactsTable, auditTable],
        automations: [
          {
            name: 'bulk-create-strict',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'createAll',
                type: 'record',
                operator: 'batchCreate',
                props: { table: 'contacts', items: '{{trigger.data.items}}' },
              },
              {
                name: 'writeAudit',
                type: 'record',
                operator: 'create',
                props: { table: 'audit', data: { note: 'batch completed' } },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      const seeded = await request.post('/api/tables/contacts/records', {
        data: { email: 'taken@example.com', status: 'existing' },
      })
      expect(seeded.status()).toBe(201)

      // WHEN: A duplicate item is submitted AHEAD of a valid one
      const response = await request.post('/api/automations/bulk-create-strict/webhook', {
        data: {
          items: [
            { email: 'taken@example.com', status: 'dupe' },
            { email: 'fresh@example.com', status: 'new' },
          ],
        },
      })
      // 500, not 200: a run that ends in `failure` escalates the synchronous
      // webhook status (webhook-handler.ts), deliberately, so a caller is never
      // told the work was committed when it was not.
      expect(response.status()).toBe(500)

      // THEN: The batch STOPPED at the failure — `fresh@example.com` was never
      // attempted. This is the whole point of the default: a run that is going
      // to abort anyway must not keep committing rows past the failure. The
      // counts alone cannot show this; only the missing row can.
      expect(await emails(request)).toEqual(['taken@example.com'])

      const output = await stepOutput(executeQuery, 'bulk-create-strict', 'createAll')
      expect(output['created']).toBe(0)
      expect(output['failed']).toBe(1)

      // AND: The run is recorded as failed and the follow-up action never ran.
      const run = await getLatestRunByName(executeQuery, 'bulk-create-strict')
      expect(run.status).toBe('failed')

      const auditRes = await request.get('/api/tables/audit/records')
      const audit = (await auditRes.json()) as { readonly records: readonly unknown[] }
      expect(audit.records).toHaveLength(0)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-RECORD-BATCHCREATE-REGRESSION: user can complete full batch create workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [contactsTable, auditTable],
        automations: [
          {
            name: 'batch-strict',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'createAll',
                type: 'record',
                operator: 'batchCreate',
                props: { table: 'contacts', items: '{{trigger.data.items}}' },
              },
              {
                name: 'writeAudit',
                type: 'record',
                operator: 'create',
                props: { table: 'audit', data: { note: 'batch completed' } },
              },
            ],
          },
          {
            name: 'batch-lenient',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'createAll',
                type: 'record',
                operator: 'batchCreate',
                props: {
                  table: 'contacts',
                  items: '{{trigger.data.items}}',
                  continueOnItemError: true,
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-RECORD-BATCHCREATE-001: every item of the array is inserted', async () => {
        const response = await request.post('/api/automations/batch-strict/webhook', {
          data: {
            items: [
              { email: 'alice@example.com', status: 'active' },
              { email: 'bob@example.com', status: 'pending' },
            ],
          },
        })
        expect(response.status()).toBe(200)

        expect(await emails(request)).toEqual(['alice@example.com', 'bob@example.com'])

        const output = await stepOutput(executeQuery, 'batch-strict', 'createAll')
        expect(output['created']).toBe(2)
        expect(output['failed']).toBe(0)
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-BATCHCREATE-002: continueOnItemError keeps the batch going past a rejected item', async () => {
        const response = await request.post('/api/automations/batch-lenient/webhook', {
          data: {
            items: [
              { email: 'alice@example.com', status: 'dupe' },
              { email: 'carol@example.com', status: 'new' },
            ],
          },
        })
        expect(response.status()).toBe(200)

        expect(await emails(request)).toContain('carol@example.com')

        const output = await stepOutput(executeQuery, 'batch-lenient', 'createAll')
        expect(output['created']).toBe(1)
        expect(output['failed']).toBe(1)
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-BATCHCREATE-003: without continueOnItemError a failed item stops the batch and halts the run', async () => {
        const response = await request.post('/api/automations/batch-strict/webhook', {
          data: {
            items: [
              { email: 'bob@example.com', status: 'dupe' },
              { email: 'dave@example.com', status: 'new' },
            ],
          },
        })
        // A failed run escalates the webhook status to 500 — see -003 above.
        expect(response.status()).toBe(500)

        // The item AFTER the failure never ran.
        expect(await emails(request)).not.toContain('dave@example.com')

        const run = await getLatestRunByName(executeQuery, 'batch-strict')
        expect(run.status).toBe('failed')

        // Exactly one audit row — written by the FIRST (successful) run above.
        // The halted run must not have added a second.
        const auditRes = await request.get('/api/tables/audit/records')
        const audit = (await auditRes.json()) as { readonly records: readonly unknown[] }
        expect(audit.records).toHaveLength(1)
      })
    }
  )
})
