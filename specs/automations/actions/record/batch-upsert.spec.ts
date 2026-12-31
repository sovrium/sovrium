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
 * E2E Tests for Record Batch Upsert Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-RECORD-BATCH-UPSERT
 *
 * Every assertion reads rows back through the records API: a no-op handler that
 * reports `{ created: 1, updated: 1 }` and writes nothing must not pass.
 */

const contactsTable = {
  id: 1,
  name: 'contacts',
  fields: [
    { id: 1, name: 'external_id', type: 'single-line-text' as const },
    { id: 2, name: 'name', type: 'single-line-text' as const },
  ],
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

/** Every contact's `external_id -> name`, read through the records API. */
const namesByExternalId = async (request: {
  get: (url: string) => Promise<{ json: () => Promise<unknown> }>
}): Promise<Record<string, string>> => {
  const res = await request.get('/api/tables/contacts/records')
  const { records } = (await res.json()) as {
    readonly records: readonly { readonly fields: { external_id: string; name: string } }[]
  }
  return Object.fromEntries(records.map((r) => [r.fields.external_id, r.fields.name]))
}

const syncAction = (continueOnItemError?: boolean) => ({
  name: 'syncAll',
  type: 'record' as const,
  operator: 'batchUpsert' as const,
  props: {
    table: 'contacts',
    items: '{{trigger.data.items}}',
    matchField: 'external_id',
    ...(continueOnItemError === undefined ? {} : { continueOnItemError }),
  },
})

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-BATCH-UPSERT: Batch Upsert Records', () => {
  test(
    'APP-AUTOMATION-ACTION-RECORD-BATCHUPSERT-001: batchUpsert creates unmatched items and updates matched ones in a single run',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: One existing contact (external_id `a`) and an automation whose
      // batchUpsert matches on `external_id`.
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [contactsTable],
        automations: [
          {
            name: 'sync-contacts',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [syncAction()],
          },
        ],
      })
      await createAuthenticatedAdmin()

      const created = await request.post('/api/tables/contacts/records', {
        data: { external_id: 'a', name: 'Alice (stale)' },
      })
      expect(created.status()).toBe(201)

      // WHEN: A batch carrying one item that matches (`a`) and one that does
      // not (`b`) is submitted — the whole point of upsert is that a caller
      // need not know which is which.
      const response = await request.post('/api/automations/sync-contacts/webhook', {
        data: {
          items: [
            { external_id: 'a', name: 'Alice' },
            { external_id: 'b', name: 'Bob' },
          ],
        },
      })
      expect(response.status()).toBe(200)

      // THEN: `a` was UPDATED in place (not duplicated) and `b` was CREATED.
      // Exactly two rows total is the assertion that catches an implementation
      // that "upserts" by always inserting.
      expect(await namesByExternalId(request)).toEqual({ a: 'Alice', b: 'Bob' })

      // AND: The step distinguishes the two branches in its tally.
      const output = await stepOutput(executeQuery, 'sync-contacts', 'syncAll')
      expect(output['created']).toBe(1)
      expect(output['updated']).toBe(1)
      expect(output['failed']).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-BATCHUPSERT-002: re-running the same batch updates in place instead of duplicating',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: A fresh table and the same sync automation. Idempotency under
      // replay is the property an integration actually depends on — a webhook
      // that fires twice must not double the customer's contact list.
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [contactsTable],
        automations: [
          {
            name: 'sync-contacts',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [syncAction()],
          },
        ],
      })
      await createAuthenticatedAdmin()

      const payload = {
        data: {
          items: [
            { external_id: 'a', name: 'Alice' },
            { external_id: 'b', name: 'Bob' },
          ],
        },
      }

      // WHEN: The identical batch is delivered twice, the second time with a
      // changed name so the update is observable rather than a no-change write.
      const first = await request.post('/api/automations/sync-contacts/webhook', payload)
      expect(first.status()).toBe(200)
      expect(await namesByExternalId(request)).toEqual({ a: 'Alice', b: 'Bob' })

      const second = await request.post('/api/automations/sync-contacts/webhook', {
        data: {
          items: [
            { external_id: 'a', name: 'Alice Renamed' },
            { external_id: 'b', name: 'Bob' },
          ],
        },
      })
      expect(second.status()).toBe(200)

      // THEN: Still exactly two contacts, with `a` carrying the new name.
      expect(await namesByExternalId(request)).toEqual({ a: 'Alice Renamed', b: 'Bob' })

      // AND: The second run created nothing — every item took the update branch.
      const output = await stepOutput(executeQuery, 'sync-contacts', 'syncAll')
      expect(output['created']).toBe(0)
      expect(output['updated']).toBe(2)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-BATCHUPSERT-003: continueOnItemError keeps the batch going past an item missing its match field',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: The sync automation opted into `continueOnItemError`.
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [contactsTable],
        automations: [
          {
            name: 'sync-lenient',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [syncAction(true)],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The FIRST item carries no `external_id` — the declared match
      // field — so it cannot be matched OR meaningfully created. Placing it
      // first is deliberate: last, "continued" and "aborted" would look alike.
      const response = await request.post('/api/automations/sync-lenient/webhook', {
        data: {
          items: [{ name: 'No Key' }, { external_id: 'b', name: 'Bob' }],
        },
      })
      expect(response.status()).toBe(200)

      // THEN: Bob was still written, and the keyless item did not become a row.
      expect(await namesByExternalId(request)).toEqual({ b: 'Bob' })

      // AND: The keyless item is counted as failed — swallowing it silently
      // would let a malformed feed drop records with no operator signal.
      const output = await stepOutput(executeQuery, 'sync-lenient', 'syncAll')
      expect(output['failed']).toBe(1)
      expect(output['created']).toBe(1)

      const run = await getLatestRunByName(executeQuery, 'sync-lenient')
      expect(run.status).not.toBe('failed')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-RECORD-BATCHUPSERT-REGRESSION: user can complete full batch upsert workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [contactsTable],
        automations: [
          {
            name: 'sync-contacts',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [syncAction()],
          },
          {
            name: 'sync-lenient',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [syncAction(true)],
          },
        ],
      })
      await createAuthenticatedAdmin()

      const created = await request.post('/api/tables/contacts/records', {
        data: { external_id: 'a', name: 'Alice (stale)' },
      })
      expect(created.status()).toBe(201)

      await test.step('APP-AUTOMATION-ACTION-RECORD-BATCHUPSERT-001: creates unmatched items and updates matched ones', async () => {
        const response = await request.post('/api/automations/sync-contacts/webhook', {
          data: {
            items: [
              { external_id: 'a', name: 'Alice' },
              { external_id: 'b', name: 'Bob' },
            ],
          },
        })
        expect(response.status()).toBe(200)

        expect(await namesByExternalId(request)).toEqual({ a: 'Alice', b: 'Bob' })

        const output = await stepOutput(executeQuery, 'sync-contacts', 'syncAll')
        expect(output['created']).toBe(1)
        expect(output['updated']).toBe(1)
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-BATCHUPSERT-002: re-running updates in place instead of duplicating', async () => {
        const response = await request.post('/api/automations/sync-contacts/webhook', {
          data: {
            items: [
              { external_id: 'a', name: 'Alice Renamed' },
              { external_id: 'b', name: 'Bob' },
            ],
          },
        })
        expect(response.status()).toBe(200)

        expect(await namesByExternalId(request)).toEqual({ a: 'Alice Renamed', b: 'Bob' })

        const output = await stepOutput(executeQuery, 'sync-contacts', 'syncAll')
        expect(output['created']).toBe(0)
        expect(output['updated']).toBe(2)
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-BATCHUPSERT-003: continueOnItemError keeps the batch going past a keyless item', async () => {
        const response = await request.post('/api/automations/sync-lenient/webhook', {
          data: {
            items: [{ name: 'No Key' }, { external_id: 'c', name: 'Carol' }],
          },
        })
        expect(response.status()).toBe(200)

        expect(await namesByExternalId(request)).toEqual({
          a: 'Alice Renamed',
          b: 'Bob',
          c: 'Carol',
        })

        const output = await stepOutput(executeQuery, 'sync-lenient', 'syncAll')
        expect(output['failed']).toBe(1)
        expect(output['created']).toBe(1)
      })
    }
  )
})
