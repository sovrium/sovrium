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
 * E2E Tests for Record Batch Update Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-RECORD-BATCH-UPDATE
 *
 * ── Why these tests read rows back ───────────────────────────────────────────
 *
 * A test that asserted only on the HTTP status, or even only on the returned counts, would pass
 * against a step that writes nothing. Every test below therefore reads the target rows back
 * through the records API after the run, so a batch that updated nothing fails loudly.
 */

const contactsTable = {
  id: 1,
  name: 'contacts',
  fields: [
    { id: 1, name: 'email', type: 'email' as const },
    { id: 2, name: 'status', type: 'single-line-text' as const },
  ],
}

/** Filter shape shared by the record operators: `{ conditions: [...] }`. */
const byEmail = (email: string) => ({
  conditions: [{ field: 'email', operator: 'equals', value: email }],
})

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

/** Every contact's `email -> status`, read through the records API. */
const statusByEmail = async (request: {
  get: (url: string) => Promise<{ json: () => Promise<unknown> }>
}): Promise<Record<string, string>> => {
  const res = await request.get('/api/tables/contacts/records')
  const { records } = (await res.json()) as {
    readonly records: readonly { readonly fields: { email: string; status: string } }[]
  }
  return Object.fromEntries(records.map((r) => [r.fields.email, r.fields.status]))
}

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-BATCH-UPDATE: Batch Update Records', () => {
  test(
    'APP-AUTOMATION-ACTION-RECORD-BATCHUPDATE-001: batchUpdate applies every item to its filtered records',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: Three pending contacts and an automation whose batchUpdate takes
      // its `{ filter, data }` items from the trigger body.
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [contactsTable],
        automations: [
          {
            name: 'bulk-update',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'updateAll',
                type: 'record',
                operator: 'batchUpdate',
                props: { table: 'contacts', items: '{{trigger.data.items}}' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      for (const email of ['alice@example.com', 'bob@example.com', 'carol@example.com']) {
        const created = await request.post('/api/tables/contacts/records', {
          data: { email, status: 'pending' },
        })
        expect(created.status()).toBe(201)
      }

      // WHEN: Two items are submitted, each targeting a different contact
      const response = await request.post('/api/automations/bulk-update/webhook', {
        data: {
          items: [
            { filter: byEmail('alice@example.com'), data: { status: 'active' } },
            { filter: byEmail('bob@example.com'), data: { status: 'archived' } },
          ],
        },
      })
      expect(response.status()).toBe(200)

      // THEN: Both targeted rows carry their new status and the untargeted row
      // is untouched. Reading the rows — not the returned counts — is what
      // distinguishes a real batch update from a handler that reports `2` and
      // writes nothing.
      expect(await statusByEmail(request)).toEqual({
        'alice@example.com': 'active',
        'bob@example.com': 'archived',
        'carol@example.com': 'pending',
      })

      // AND: The step reports the batch tally.
      const output = await stepOutput(executeQuery, 'bulk-update', 'updateAll')
      expect(output['updated']).toBe(2)
      expect(output['failed']).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-BATCHUPDATE-002: continueOnItemError keeps the batch going past an item whose filter matches nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: The same batch action, opted into `continueOnItemError`.
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [contactsTable],
        automations: [
          {
            name: 'bulk-update-lenient',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'updateAll',
                type: 'record',
                operator: 'batchUpdate',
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

      for (const email of ['alice@example.com', 'bob@example.com']) {
        const created = await request.post('/api/tables/contacts/records', {
          data: { email, status: 'pending' },
        })
        expect(created.status()).toBe(201)
      }

      // WHEN: The FIRST item's filter matches no record, and a valid item follows
      const response = await request.post('/api/automations/bulk-update-lenient/webhook', {
        data: {
          items: [
            { filter: byEmail('ghost@example.com'), data: { status: 'active' } },
            { filter: byEmail('bob@example.com'), data: { status: 'archived' } },
          ],
        },
      })
      expect(response.status()).toBe(200)

      // THEN: The batch did NOT abandon the remaining items — bob is updated
      // even though the item before him matched nothing. Placing the bad item
      // first is deliberate: with it last, "continued" and "stopped" would be
      // observationally identical.
      expect(await statusByEmail(request)).toEqual({
        'alice@example.com': 'pending',
        'bob@example.com': 'archived',
      })

      // AND: The unmatched item is counted as failed, not silently swallowed —
      // a batch that reports `failed: 0` here would hide a typo'd filter from
      // the operator forever.
      const output = await stepOutput(executeQuery, 'bulk-update-lenient', 'updateAll')
      expect(output['updated']).toBe(1)
      expect(output['failed']).toBe(1)

      const run = await getLatestRunByName(executeQuery, 'bulk-update-lenient')
      expect(run.status).not.toBe('failed')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-BATCHUPDATE-003: without continueOnItemError a failed item halts the run',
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
        tables: [
          contactsTable,
          {
            id: 2,
            name: 'audit',
            fields: [{ id: 1, name: 'note', type: 'single-line-text' as const }],
          },
        ],
        automations: [
          {
            name: 'bulk-update-strict',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'updateAll',
                type: 'record',
                operator: 'batchUpdate',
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

      const created = await request.post('/api/tables/contacts/records', {
        data: { email: 'bob@example.com', status: 'pending' },
      })
      expect(created.status()).toBe(201)

      // WHEN: An item whose filter matches nothing is submitted
      const response = await request.post('/api/automations/bulk-update-strict/webhook', {
        data: {
          items: [{ filter: byEmail('ghost@example.com'), data: { status: 'active' } }],
        },
      })
      // 500, not 200: a run that ends in `failure` escalates the synchronous
      // webhook status (webhook-handler.ts), deliberately, so a caller is never
      // told the work was committed when it was not. Every other automation
      // spec that drives a run to failure over a webhook pins 500 the same way
      // (code.spec.ts, auth/assign-role.spec.ts, automation/call.spec.ts).
      expect(response.status()).toBe(500)

      // THEN: The run is recorded as failed and the follow-up action never ran — no audit row
      // exists. A no-op handler would report success and let the audit row through.
      const run = await getLatestRunByName(executeQuery, 'bulk-update-strict')
      expect(run.status).toBe('failed')

      const auditRes = await request.get('/api/tables/audit/records')
      const audit = (await auditRes.json()) as { readonly records: readonly unknown[] }
      expect(audit.records).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-BATCHUPDATE-004: an item whose filter names an operator no record filter compiles — notEqual, neq, matches — fails naming the operator, and no row changes',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: one pending and one archived contact, and the batch whose items
      // arrive with the request — the shape a webhook caller controls, so the
      // operator inside an item is never checked when the config is read
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [contactsTable],
        automations: [
          {
            name: 'bulk-update',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'updateAll',
                type: 'record',
                operator: 'batchUpdate',
                props: { table: 'contacts', items: '{{trigger.data.items}}' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      for (const [email, status] of [
        ['alice@example.com', 'pending'],
        ['bob@example.com', 'archived'],
      ] as const) {
        const created = await request.post('/api/tables/contacts/records', {
          data: { email, status },
        })
        expect(created.status()).toBe(201)
      }

      for (const operator of ['notEqual', 'neq', 'matches']) {
        // WHEN: a caller asks to mark every contact that is not archived as
        // reviewed, spelling the operator in a way no record filter compiles
        const response = await request.post('/api/automations/bulk-update/webhook', {
          data: {
            items: [
              {
                filter: { conditions: [{ field: 'status', operator, value: 'archived' }] },
                data: { status: 'reviewed' },
              },
            ],
          },
        })

        // THEN: the run fails, and the item's error names the operator it refused
        expect(response.status(), operator).toBe(500)
        const run = await getLatestRunByName(executeQuery, 'bulk-update')
        expect(run.status, operator).toBe('failed')
        const step = (await findRunSteps(executeQuery, run.id)).find(
          (s) => s.actionName === 'updateAll'
        )
        expect(JSON.stringify(step?.error), operator).toContain(operator)

        // AND: no row changed — above all not the archived one, which an
        // operator read as an equality would have updated
        expect(await statusByEmail(request), operator).toEqual({
          'alice@example.com': 'pending',
          'bob@example.com': 'archived',
        })
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-BATCHUPDATE-005: in a run nobody started by hand, an item whose data names a column the engine keeps fails the step with the sentence the records API gives, and no item is written',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: a public webhook, which any caller may post to and which runs as
      // the app, whose batchUpdate takes its items from the posted body
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [contactsTable],
        automations: [
          {
            name: 'bulk-update',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'updateAll',
                type: 'record',
                operator: 'batchUpdate',
                props: { table: 'contacts', items: '{{trigger.data.items}}' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      for (const email of ['alice@example.com', 'bob@example.com']) {
        const created = await request.post('/api/tables/contacts/records', {
          data: { email, status: 'pending' },
        })
        expect(created.status()).toBe(201)
      }

      // AND (control): an item naming an ordinary field is written
      const control = await request.post('/api/automations/bulk-update/webhook', {
        data: { items: [{ filter: byEmail('alice@example.com'), data: { status: 'active' } }] },
      })
      expect(control.status()).toBe(200)
      expect((await statusByEmail(request))['alice@example.com']).toBe('active')

      for (const [column, value] of [
        ['deleted_at', '2020-01-01T00:00:00.000Z'],
        ['created_at', '2020-01-01T00:00:00.000Z'],
      ] as const) {
        // WHEN: a caller posts two items, the second naming the column for Bob
        const response = await request.post('/api/automations/bulk-update/webhook', {
          data: {
            items: [
              { filter: byEmail('alice@example.com'), data: { status: 'archived' } },
              { filter: byEmail('bob@example.com'), data: { [column]: value } },
            ],
          },
        })

        // THEN: the run fails, and the step names the column as the records API does
        expect(response.status(), column).toBe(500)
        const run = await getLatestRunByName(executeQuery, 'bulk-update')
        expect(run.status, column).toBe('failed')
        const step = (await findRunSteps(executeQuery, run.id)).find(
          (s) => s.actionName === 'updateAll'
        )
        expect(JSON.stringify(step?.error), column).toContain(
          `Cannot write to readonly field '${column}'`
        )

        // AND: neither item was written, and both contacts are live
        expect(await statusByEmail(request), column).toEqual({
          'alice@example.com': 'active',
          'bob@example.com': 'pending',
        })
        const stored = await executeQuery(
          "SELECT created_at, deleted_at FROM contacts WHERE email = 'bob@example.com'"
        )
        expect(stored.rows[0]?.['deleted_at'] ?? null, column).toBeNull()
        const createdAt = new Date(stored.rows[0]?.['created_at'] as string | Date)
        expect(createdAt.getUTCFullYear(), column).not.toBe(2020)
      }
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-RECORD-BATCHUPDATE-REGRESSION: user can complete full batch update workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [
          contactsTable,
          {
            id: 2,
            name: 'audit',
            fields: [{ id: 1, name: 'note', type: 'single-line-text' as const }],
          },
        ],
        automations: [
          {
            name: 'batch-strict',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'updateAll',
                type: 'record',
                operator: 'batchUpdate',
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
                name: 'updateAll',
                type: 'record',
                operator: 'batchUpdate',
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

      for (const email of ['alice@example.com', 'bob@example.com', 'carol@example.com']) {
        const created = await request.post('/api/tables/contacts/records', {
          data: { email, status: 'pending' },
        })
        expect(created.status()).toBe(201)
      }

      await test.step('APP-AUTOMATION-ACTION-RECORD-BATCHUPDATE-001: every item is applied to its filtered records', async () => {
        const response = await request.post('/api/automations/batch-strict/webhook', {
          data: {
            items: [
              { filter: byEmail('alice@example.com'), data: { status: 'active' } },
              { filter: byEmail('bob@example.com'), data: { status: 'archived' } },
            ],
          },
        })
        expect(response.status()).toBe(200)

        expect(await statusByEmail(request)).toEqual({
          'alice@example.com': 'active',
          'bob@example.com': 'archived',
          'carol@example.com': 'pending',
        })

        const output = await stepOutput(executeQuery, 'batch-strict', 'updateAll')
        expect(output['updated']).toBe(2)
        expect(output['failed']).toBe(0)
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-BATCHUPDATE-002: continueOnItemError keeps the batch going past an unmatched item', async () => {
        const response = await request.post('/api/automations/batch-lenient/webhook', {
          data: {
            items: [
              { filter: byEmail('ghost@example.com'), data: { status: 'active' } },
              { filter: byEmail('carol@example.com'), data: { status: 'archived' } },
            ],
          },
        })
        expect(response.status()).toBe(200)

        expect((await statusByEmail(request))['carol@example.com']).toBe('archived')

        const output = await stepOutput(executeQuery, 'batch-lenient', 'updateAll')
        expect(output['updated']).toBe(1)
        expect(output['failed']).toBe(1)
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-BATCHUPDATE-003: without continueOnItemError a failed item halts the run', async () => {
        const response = await request.post('/api/automations/batch-strict/webhook', {
          data: {
            items: [{ filter: byEmail('ghost@example.com'), data: { status: 'active' } }],
          },
        })
        // A failed run escalates the webhook status to 500 — see -003 above.
        expect(response.status()).toBe(500)

        const run = await getLatestRunByName(executeQuery, 'batch-strict')
        expect(run.status).toBe('failed')

        // Exactly one audit row — written by the FIRST (successful) run above.
        // The halted run must not have added a second.
        const auditRes = await request.get('/api/tables/audit/records')
        const audit = (await auditRes.json()) as { readonly records: readonly unknown[] }
        expect(audit.records).toHaveLength(1)
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-BATCHUPDATE-004: an item whose filter names an operator no record filter compiles fails naming it, and no row changes', async () => {
        const before = await statusByEmail(request)
        for (const operator of ['notEqual', 'neq', 'matches']) {
          const response = await request.post('/api/automations/batch-strict/webhook', {
            data: {
              items: [
                {
                  filter: { conditions: [{ field: 'status', operator, value: 'archived' }] },
                  data: { status: 'reviewed' },
                },
              ],
            },
          })
          expect(response.status(), operator).toBe(500)
          const run = await getLatestRunByName(executeQuery, 'batch-strict')
          const step = (await findRunSteps(executeQuery, run.id)).find(
            (s) => s.actionName === 'updateAll'
          )
          expect(JSON.stringify(step?.error), operator).toContain(operator)
          expect(await statusByEmail(request), operator).toEqual(before)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-BATCHUPDATE-005: in a run nobody started by hand, an item whose data names a column the engine keeps fails the step with the sentence the records API gives, and no item is written', async () => {
        const before = await statusByEmail(request)
        for (const name of ['batch-strict', 'batch-lenient']) {
          const response = await request.post(`/api/automations/${name}/webhook`, {
            data: {
              items: [
                { filter: byEmail('alice@example.com'), data: { status: 'reviewed' } },
                {
                  filter: byEmail('bob@example.com'),
                  data: { deleted_at: '2020-01-01T00:00:00.000Z' },
                },
              ],
            },
          })
          expect(response.status(), name).toBe(500)
          const run = await getLatestRunByName(executeQuery, name)
          const step = (await findRunSteps(executeQuery, run.id)).find(
            (s) => s.actionName === 'updateAll'
          )
          expect(JSON.stringify(step?.error), name).toContain(
            "Cannot write to readonly field 'deleted_at'"
          )
          expect(await statusByEmail(request), name).toEqual(before)
        }
        const bob = await executeQuery(
          "SELECT deleted_at FROM contacts WHERE email = 'bob@example.com'"
        )
        expect(bob.rows[0]?.['deleted_at'] ?? null).toBeNull()
      })
    }
  )
})
