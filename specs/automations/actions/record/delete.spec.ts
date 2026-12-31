/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Record Delete Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-RECORD-DELETE
 */

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-DELETE: Record Delete Action', () => {
  test(
    'APP-AUTOMATION-ACTION-RECORD-DELETE-001: Record action supports the delete operator',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: A table with a contact and an automation that deletes by filter
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'delete-contact',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'deleteRecord',
                type: 'record',
                operator: 'delete',
                props: {
                  table: 'contacts',
                  filter: {
                    conditions: [
                      { field: 'name', operator: 'equals', value: '{{trigger.data.name}}' },
                    ],
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // Seed target + an unrelated contact that must NOT be deleted
      await request.post('/api/tables/contacts/records', {
        data: { fields: { name: 'ToDelete' } },
      })
      await request.post('/api/tables/contacts/records', {
        data: { fields: { name: 'KeepMe' } },
      })

      // WHEN: The automation deletes only the targeted contact
      const response = await request.post('/api/automations/delete-contact/webhook', {
        data: { name: 'ToDelete' },
      })

      // THEN: Target is gone (soft OR hard delete), untargeted row remains.
      // Why: filtering on deleted_at IS NULL works for both strategies; the count-of-live
      // assertion catches a bug where delete accidentally wipes the whole table.
      expect(response.status()).toBe(200)

      const target = await executeQuery(
        `SELECT name FROM contacts WHERE name = $1 AND deleted_at IS NULL`,
        ['ToDelete']
      )
      expect(target.rows).toHaveLength(0)

      const survivor = await executeQuery(
        `SELECT name FROM contacts WHERE name = $1 AND deleted_at IS NULL`,
        ['KeepMe']
      )
      expect(survivor.rows).toHaveLength(1)

      // Exactly 1 live row remains
      const live = await executeQuery(
        `SELECT COUNT(*)::int AS c FROM contacts WHERE deleted_at IS NULL`
      )
      expect(live.rows[0].c).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-DELETE-002: delete operator requires filter or id to be provided',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: A delete action declared with neither filter nor id.
      // THEN: The schema rejects the automation at decode time — `filter` is
      // a required prop on the delete operator, so a "delete all" config can
      // never reach the runtime. This guards against an accidental mass-delete
      // (the same contract the @regression DELETE-002 step asserts).
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'contacts',
              fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
            },
          ],
          automations: [
            {
              name: 'delete-no-filter',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'deleteRecord',
                  type: 'record',
                  operator: 'delete',
                  props: { table: 'contacts' },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-RECORD-DELETE-REGRESSION: user can complete full record delete workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'delete-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'deleteRecord',
                type: 'record',
                operator: 'delete',
                props: {
                  table: 'contacts',
                  filter: {
                    conditions: [
                      { field: 'name', operator: 'equals', value: '{{trigger.data.name}}' },
                    ],
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-RECORD-DELETE-001: delete operator works', async () => {
        await request.post('/api/tables/contacts/records', { data: { fields: { name: 'Test' } } })
        const response = await request.post('/api/automations/delete-test/webhook', {
          data: { name: 'Test' },
        })
        expect(response.status()).toBe(200)

        const live = await executeQuery(
          `SELECT name FROM contacts WHERE name = $1 AND deleted_at IS NULL`,
          ['Test']
        )
        expect(live.rows).toHaveLength(0)
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-DELETE-002: requires filter or id', async () => {
        // Missing filter and id should be rejected at schema validation
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'contacts',
                fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
              },
            ],
            automations: [
              {
                name: 'no-filter',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'delete',
                    type: 'record',
                    operator: 'delete',
                    props: { table: 'contacts' },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow()
      })
    }
  )
})
