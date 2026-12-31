/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect, freshOnFirstBoot, getColumnCount } from '@/specs/fixtures'
import { findAutomationRunsByName } from '@/specs/fixtures/automations'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { ServerFixtures } from '@/specs/fixtures'
import type { DatabaseDialect } from '@/specs/fixtures/dialect-parameterize'
import type { APIRequestContext, Page, Response } from '@playwright/test'

/**
 * E2E Tests for Button Field
 *
 * Source: src/domain/models/app/tables/fields/field-types/advanced/button-field.ts
 *
 * Button Field Behavior:
 * - UI-only field (creates no database column)
 * - `action: 'url'` opens a link client-side; `action: 'automation'` invokes a
 *   named automation against the record it was pressed on
 * - `visibleWhen` gates the button to records satisfying a field predicate
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion
 * 2. @regression test - ONE optimized integration test
 */

/**
 * A task tracker whose tasks read their owner's name through a lookup and
 * carry an "Open ticket" button. The lookup makes `tasks` a view-backed table
 * (`tasks_base` + a view), which is the layout whose write triggers must leave
 * the button out.
 */
const buttonBesideLookupApp = {
  name: 'task-tracker',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'people',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
    },
    {
      id: 2,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'owner',
          type: 'relationship' as const,
          relatedTable: 'people',
          relationType: 'many-to-one' as const,
          displayField: 'name',
        },
        {
          id: 3,
          name: 'owner_name',
          type: 'lookup' as const,
          relationshipField: 'owner',
          relatedField: 'name',
        },
        {
          id: 4,
          name: 'open_ticket',
          type: 'button' as const,
          label: 'Open ticket',
          action: 'url' as const,
          url: 'https://tracker.example.com/tasks',
        },
      ],
    },
  ],
}

/**
 * A team directory where each person counts the tasks they own and carries a
 * "Ping" button. The count makes `people` view-backed.
 */
const buttonBesideCountApp = {
  name: 'team-directory',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'people',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'tasks',
          type: 'relationship' as const,
          relatedTable: 'tasks',
          relationType: 'one-to-many' as const,
          foreignKey: 'owner',
        },
        { id: 3, name: 'task_count', type: 'count' as const, relationshipField: 'tasks' },
        {
          id: 4,
          name: 'ping',
          type: 'button' as const,
          label: 'Ping',
          action: 'url' as const,
          url: 'https://chat.example.com/ping',
        },
      ],
    },
    {
      id: 2,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'owner',
          type: 'relationship' as const,
          relatedTable: 'people',
          relationType: 'many-to-one' as const,
        },
      ],
    },
  ],
}

/** A record's fields as the records API answers them, asserting the read succeeded. */
const readFields = async (
  request: {
    get: (url: string) => Promise<{ status: () => number; json: () => Promise<unknown> }>
  },
  path: string
): Promise<Readonly<Record<string, unknown>>> => {
  const response = await request.get(path)
  expect(response.status()).toBe(200)
  return ((await response.json()) as { readonly fields: Readonly<Record<string, unknown>> }).fields
}

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-BUTTON: Button Field', () => {
  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-001: should not create database column (UI-only field)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'records',
            fields: [
              {
                id: 1,
                name: 'action_button',
                type: 'button',
                label: 'Action',
                action: 'url',
                url: 'https://example.com/action',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })
      // WHEN: querying the database
      const columns = await executeQuery(
        "SELECT COUNT(*) as count FROM information_schema.columns WHERE table_name='records'"
      )
      // THEN: assertion (id + 3 special fields = 4, button field is UI-only and creates no column)
      expect(columns.count).toBe('4')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-002: should reject an action outside the url/automation vocabulary',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a button naming an action the runtime has no dispatch for.
      // `action` is the field's whole contract — the renderer and the invoke
      // endpoint both switch on it — so a value outside the vocabulary is a
      // config typo that must fail at boot rather than render a dead button.
      // WHEN/THEN: the schema refuses the config and names the offending key.
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 2,
              name: 'tasks',
              fields: [
                {
                  id: 1,
                  name: 'complete_button',
                  type: 'button',
                  label: 'Complete',
                  // Not a dispatchable action — the near-miss typo case.
                  action: 'markComplete',
                } as never,
              ],
            },
          ],
        })
      ).rejects.toThrow(/action/i)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-003: should run the named automation when the button is invoked',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a button field naming a manual-trigger automation that writes a
      // marker row, so "the automation ran" is observable independently of the
      // endpoint's own response body.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'markers', fields: [{ id: 1, name: 'note', type: 'single-line-text' }] },
          {
            id: 2,
            name: 'jobs',
            fields: [
              {
                id: 1,
                name: 'status',
                type: 'status',
                options: [{ value: 'pending' }, { value: 'completed' }],
                default: 'pending',
              },
              {
                id: 2,
                name: 'complete_button',
                type: 'button',
                label: 'Complete',
                action: 'automation',
                automation: 'complete-job',
              },
            ],
          },
        ],
        automations: [
          {
            name: 'complete-job',
            trigger: { type: 'manual', requiredRole: 'admin' },
            actions: [
              {
                name: 'mark',
                type: 'record',
                operator: 'create',
                props: { table: 'markers', data: { note: 'invoked' } },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      await executeQuery('INSERT INTO jobs DEFAULT VALUES')

      // WHEN: the button is invoked on record 1 through the record-scoped route
      const response = await request.post('/api/tables/jobs/records/1/buttons/complete_button')

      // THEN: the endpoint reports a completed run, and the automation really ran
      expect(response.status()).toBe(200)
      const body = (await response.json()) as { status: string; id: string }
      expect(body.status).toBe('completed')
      const markers = await executeQuery('SELECT COUNT(*) as count FROM markers')
      expect(Number(markers.count)).toBe(1)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-004: should render the button only on records satisfying visibleWhen',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a "Ship" button gated to pending orders, listed in a table
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [
              {
                id: 1,
                name: 'status',
                type: 'status',
                options: [{ value: 'pending' }, { value: 'shipped' }],
              },
              {
                id: 2,
                name: 'ship_button',
                type: 'button',
                label: 'Ship',
                action: 'url',
                url: 'https://example.com/ship',
                visibleWhen: { field: 'status', eq: 'pending' },
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'orders',
            path: '/orders',
            // `dataSource.table`, not a top-level `table` — an excess
            // top-level key is silently stripped by the schema, leaving a
            // table bound to nothing and a page that renders empty.
            components: [{ type: 'table', dataSource: { table: 'orders' } }],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (status) VALUES ('pending'), ('shipped')")

      // WHEN: the list renders both records
      await page.goto('/orders')

      // THEN: exactly one Ship button is present — the pending row's. A button
      // rendered on every row would pass a mere "button exists" assertion, so
      // the count is the assertion that carries the gating.
      await expect(page.getByRole('button', { name: 'Ship' })).toHaveCount(1)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-005: should log button action execution in audit trail',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an automation button on a record
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'requests',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              {
                id: 2,
                name: 'approve',
                type: 'button',
                label: 'Approve',
                action: 'automation',
                automation: 'approve-request',
              },
            ],
          },
          {
            id: 2,
            name: 'audit_marker',
            fields: [{ id: 1, name: 'note', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'approve-request',
            trigger: { type: 'manual', requiredRole: 'admin' },
            actions: [
              {
                name: 'log',
                type: 'record',
                operator: 'create',
                props: { table: 'audit_marker', data: { note: 'pressed' } },
              },
            ],
          },
        ],
      })
      const presser = await createAuthenticatedAdmin()
      await executeQuery("INSERT INTO requests (title) VALUES ('needs approval')")

      // WHEN: the button is invoked
      const response = await request.post('/api/tables/requests/records/1/buttons/approve')
      expect(response.status()).toBe(200)

      // THEN: one audit entry records who pressed what, on which record
      const entry = await executeQuery(
        "SELECT action, resource_type, resource_id, result, actor_id FROM system.audit_log WHERE action = 'table.record.button.invoked'"
      )
      expect(entry.action).toBe('table.record.button.invoked')
      expect(entry.resource_type).toBe('table.record')
      expect(entry.resource_id).toBe('1')
      expect(entry.result).toBe('success')
      // AND: it names the caller. `system.automation_runs` carries no actor
      // column in either dialect, so this row is the ONLY durable record of
      // who pressed the button — an entry that omitted the actor would still
      // satisfy every assertion above while losing the one fact that matters.
      expect(entry.actor_id).toBe(presser.user.id)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-006: should reject button with action=url when url is missing',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Button field with action='url' but no URL provided
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'records',
              fields: [
                {
                  id: 1,
                  name: 'open_link',
                  type: 'button',
                  label: 'Open',
                  action: 'url',
                  // url is missing!
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/url.*required.*action.*url|missing.*url/i)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-007: should reject button with action=automation when automation is missing',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Button field with action='automation' but no automation provided
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'records',
              fields: [
                {
                  id: 1,
                  name: 'run_automation',
                  type: 'button',
                  label: 'Run',
                  action: 'automation',
                  // automation is missing!
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/automation.*required.*action.*automation|missing.*automation/i)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-008: should return 404 when the caller may not write the record',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a table members may read but not write, carrying an automation
      // button. Pressing it fires an automation against the record, so it
      // demands the same authorization as writing that record.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'requests',
            // Members may read every row but only admins may write, so a
            // member pressing the button is an authorization failure.
            permissions: { read: 'authenticated', update: ['admin'] },
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              {
                id: 2,
                name: 'approve',
                type: 'button',
                label: 'Approve',
                action: 'automation',
                automation: 'approve-request',
              },
            ],
          },
          {
            id: 2,
            name: 'audit_marker',
            fields: [{ id: 1, name: 'note', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'approve-request',
            // `requiredRole: 'member'` is load-bearing, not incidental. A
            // manual trigger with no `requiredRole` defaults to 'admin', which
            // would refuse this caller on its own — and the test would then
            // pass with the record-write gate deleted, proving nothing. Naming
            // the caller's own role opens the automation gate so the record
            // gate is the ONLY thing left that can answer 404.
            trigger: { type: 'manual', requiredRole: 'member' },
            actions: [
              {
                name: 'log',
                type: 'record',
                operator: 'create',
                props: { table: 'audit_marker', data: { note: 'pressed' } },
              },
            ],
          },
        ],
      })
      await createAuthenticatedMember()
      await executeQuery("INSERT INTO requests (title) VALUES ('needs approval')")

      // WHEN: the member invokes the button on a row they cannot write
      const response = await request.post('/api/tables/requests/records/1/buttons/approve')

      // THEN: 404 — NOT 403. S1 anti-enumeration: the authorization boundary
      // must be indistinguishable from an absent record.
      expect(response.status()).toBe(404)
      // AND: the automation did not run
      const runs = await executeQuery('SELECT COUNT(*) as count FROM system.automation_runs')
      expect(Number(runs.count)).toBe(0)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-009: should return 404 for a field that is not an automation button',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a table carrying a url button and an ordinary text field
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'docs',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              {
                id: 2,
                name: 'open',
                type: 'button',
                label: 'Open',
                action: 'url',
                url: 'https://example.com/doc',
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      await executeQuery("INSERT INTO docs (title) VALUES ('a doc')")

      // WHEN/THEN: a url button has no server-side dispatch, a text field is not
      // a button at all, and a name that does not exist is neither. All three
      // answer identically so the response never reveals the field list.
      for (const field of ['open', 'title', 'no_such_field']) {
        const response = await request.post(`/api/tables/docs/records/1/buttons/${field}`)
        expect(response.status()).toBe(404)
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-010: should refresh the listing after a run that changed the record',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a button whose automation writes to the very row it was pressed
      // on. This is the case where a stale grid is a wrong grid: the record the
      // reader is looking at no longer says what the screen says.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'jobs',
            fields: [
              {
                id: 1,
                name: 'status',
                type: 'status',
                options: [{ value: 'pending' }, { value: 'completed' }],
                default: 'pending',
              },
              {
                id: 2,
                name: 'complete_button',
                type: 'button',
                label: 'Complete',
                action: 'automation',
                automation: 'complete-job',
              },
            ],
          },
        ],
        automations: [
          {
            name: 'complete-job',
            trigger: { type: 'manual', requiredRole: 'admin' },
            actions: [
              {
                name: 'complete',
                type: 'record',
                operator: 'update',
                props: {
                  table: 'jobs',
                  data: { status: 'completed' },
                  // The pressed record rides in as the manual trigger's input,
                  // so the automation writes back to that one row.
                  filter: {
                    conditions: [
                      {
                        field: 'id',
                        operator: 'equals',
                        value: '{{trigger.data.input.recordId}}',
                      },
                    ],
                  },
                },
              },
            ],
          },
        ],
        pages: [
          {
            name: 'jobs',
            path: '/jobs',
            components: [{ type: 'table', dataSource: { table: 'jobs' } }],
          },
        ],
      })
      await createAuthenticatedAdmin()
      await executeQuery("INSERT INTO jobs (status) VALUES ('pending')")

      await page.goto('/jobs')
      await expect(page.locator('tbody')).toContainText('pending')

      // Stamp the live document. Without it, "the row now reads completed"
      // would also be satisfied by a full page load — which is precisely the
      // manual refresh this test exists to make unnecessary.
      await page.evaluate(() => {
        ;(window as unknown as Record<string, unknown>)['__buttonRefreshMarker'] = 'alive'
      })

      // WHEN: the button is pressed from the grid
      await page.getByRole('button', { name: 'Complete' }).click()

      // THEN: the grid shows the automation's write on its own
      await expect(page.locator('tbody')).toContainText('completed')
      await expect(page.locator('tbody')).not.toContainText('pending')
      // AND: it got there without navigating — the marker survived
      expect(
        await page.evaluate(
          () => (window as unknown as Record<string, unknown>)['__buttonRefreshMarker']
        )
      ).toBe('alive')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-011: should report a refused run as unavailable rather than as a failure',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the -008 refusal, reached from the grid instead of over HTTP —
      // a member pressing a button on a row only admins may write.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'requests',
            permissions: { read: 'authenticated', update: ['admin'] },
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              {
                id: 2,
                name: 'approve',
                type: 'button',
                label: 'Approve',
                action: 'automation',
                automation: 'approve-request',
              },
            ],
          },
          { id: 2, name: 'markers', fields: [{ id: 1, name: 'note', type: 'single-line-text' }] },
        ],
        automations: [
          {
            name: 'approve-request',
            // Opens the automation's own gate for this caller, leaving the
            // record-write gate as the only thing that can answer 404 — the
            // same reasoning as the -008 @spec test.
            trigger: { type: 'manual', requiredRole: 'member' },
            actions: [
              {
                name: 'mark',
                type: 'record',
                operator: 'create',
                props: { table: 'markers', data: { note: 'approved' } },
              },
            ],
          },
        ],
        pages: [
          {
            name: 'requests',
            path: '/requests',
            components: [{ type: 'table', dataSource: { table: 'requests' } }],
          },
        ],
      })
      await createAuthenticatedMember()
      await executeQuery("INSERT INTO requests (title) VALUES ('needs approval')")

      await page.goto('/requests')
      // Pin the assertions below to what the endpoint really answered, so the
      // wording is proven against a genuine denial rather than against a
      // network error or a route that was never reached.
      let lastInvokeStatus = 0
      page.on('response', (response) => {
        if (response.url().includes('/buttons/approve')) {
          lastInvokeStatus = response.status()
        }
      })

      // WHEN: the member presses it
      await page.getByRole('button', { name: 'Approve' }).click()

      // THEN: the outcome is announced in the live region, not buried in a
      // `title` attribute no keyboard or screen-reader user ever reaches.
      // Read at the message node, not at the toast element: an error toast
      // never expires, so it carries a dismiss control whose label joins the
      // element's own `textContent`. The matcher stays EXACT.
      const toaster = page.locator('[data-sonner-toaster]')
      await expect(
        toaster.locator('[data-toast][data-variant="error"] [data-toast-message]')
      ).toHaveText('This action is not available on this record.')
      expect(lastInvokeStatus).toBe(404)
      // AND: it does NOT read as breakage. A denial the caller cannot act on by
      // retrying must not invite a retry — an implementation that renders one
      // generic error for every non-2xx would satisfy the assertion above and
      // fail this one.
      await expect(toaster.getByText('The action could not be run. Try again.')).toHaveCount(0)
      // AND: nothing claimed success
      await expect(toaster.locator('[data-toast][data-variant="success"]')).toHaveCount(0)
      // AND: the refusal really happened — the automation never ran
      const markers = await executeQuery('SELECT COUNT(*) as count FROM markers')
      expect(Number(markers.count)).toBe(0)
    }
  )

  // ==========================================================================
  // A button beside a computed relational field
  //
  // A table carrying a `lookup`, `rollup` or `count` is stored as
  // `<table>_base` plus a view, and every write goes through the view's
  // INSTEAD OF triggers. Those triggers copy every declared field into the base table except the
  // computed ones and the button, which has no column there. The specs above each carry one of the
  // two; this one carries both.
  // ==========================================================================
  eachDialect('a button on a table that also carries a lookup or a count', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-BUTTON-012: a table carrying a button and a lookup accepts creates and updates, and the lookup reads the linked value',
      { tag: ['@spec', '@domain:tables'] },
      async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
        // GIVEN: a task tracker whose tasks show their owner's name through a
        // lookup and carry an "Open ticket" button, with two people on file
        await startServerWithSchema(buttonBesideLookupApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin()
        for (const name of ['Ada Lovelace', 'Grace Hopper']) {
          const person = await request.post('/api/tables/people/records', {
            data: { fields: { name } },
          })
          expect(person.status()).toBe(201)
        }

        // WHEN: a task is created with an owner, and another with none
        const owned = await request.post('/api/tables/tasks/records', {
          data: { fields: { title: 'Draft the release notes', owner: 1 } },
        })
        const unowned = await request.post('/api/tables/tasks/records', {
          data: { fields: { title: 'Book the venue' } },
        })

        // THEN: both are created, and the owned one reads its owner's name
        expect(owned.status()).toBe(201)
        expect(unowned.status()).toBe(201)
        const ownedId = ((await owned.json()) as { id: string | number }).id
        const created = await readFields(request, `/api/tables/tasks/records/${ownedId}`)
        expect(created.owner_name).toBe('Ada Lovelace')

        // WHEN: the task is renamed and handed over to another owner
        const handedOver = await request.patch(`/api/tables/tasks/records/${ownedId}`, {
          data: { fields: { title: 'Publish the release notes', owner: 2 } },
        })

        // THEN: the update succeeds and the lookup follows the new owner
        expect(handedOver.status()).toBe(200)
        const updated = await readFields(request, `/api/tables/tasks/records/${ownedId}`)
        expect(updated.title).toBe('Publish the release notes')
        expect(updated.owner_name).toBe('Grace Hopper')
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-BUTTON-013: a table carrying a button and a count accepts creates and updates, and the count reads the linked records',
      { tag: ['@spec', '@domain:tables'] },
      async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
        // GIVEN: a team directory where each person counts the tasks they own
        // and carries a "Ping" button
        await startServerWithSchema(buttonBesideCountApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin()

        // WHEN: a person is created
        const created = await request.post('/api/tables/people/records', {
          data: { fields: { name: 'Ada Lovelace' } },
        })

        // THEN: the create succeeds
        expect(created.status()).toBe(201)
        const personId = Number(((await created.json()) as { id: string | number }).id)

        // WHEN: two tasks are assigned to her and her name is corrected
        await executeQuery(
          `INSERT INTO tasks (title, owner) VALUES ('Draft the release notes', ${personId}), ('Book the venue', ${personId})`
        )
        const renamed = await request.patch(`/api/tables/people/records/${personId}`, {
          data: { fields: { name: 'Augusta Ada Lovelace' } },
        })

        // THEN: the update succeeds and the count reads her two tasks
        expect(renamed.status()).toBe(200)
        const fields = await readFields(request, `/api/tables/people/records/${personId}`)
        expect(fields.name).toBe('Augusta Ada Lovelace')
        expect(Number(fields.task_count)).toBe(2)
      }
    )
  })

  // (Wrapped in eachDialect — the `COUNT(*) FROM information_schema.columns`
  //  read delegates to the `getColumnCount` catalog helper.)
  eachDialect('APP-TABLES-FIELD-TYPES-BUTTON-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-BUTTON-REGRESSION: user can complete full button-field workflow',
      { tag: ['@regression', '@domain:tables'] },
      async ({
        page,
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signOut,
        signIn,
      }) => {
        // The queued-press steps (-028, -029) wait out a concurrency queue of
        // five-second runs on their own boots, about 50 s on each dialect.
        test.setTimeout(300_000)
        // Setup: one app exercising both actions, the per-record visibility
        // gate, the invoke endpoint and its two refusal paths.
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'data',
                fields: [
                  {
                    id: 1,
                    name: 'status',
                    type: 'status',
                    options: [{ value: 'pending' }, { value: 'completed' }, { value: 'shipped' }],
                    default: 'pending',
                  },
                  {
                    id: 2,
                    name: 'open_button',
                    type: 'button',
                    label: 'Open',
                    action: 'url',
                    url: 'https://example.com/open',
                  },
                  {
                    id: 3,
                    name: 'ship_button',
                    type: 'button',
                    label: 'Ship',
                    action: 'url',
                    url: 'https://example.com/ship',
                    visibleWhen: { field: 'status', eq: 'pending' },
                  },
                  {
                    id: 4,
                    name: 'complete_button',
                    type: 'button',
                    label: 'Complete',
                    action: 'automation',
                    automation: 'complete-job',
                  },
                  {
                    // Writes back to the row it is pressed on, which is the
                    // case a stale listing gets wrong.
                    id: 5,
                    name: 'finish_button',
                    type: 'button',
                    label: 'Finish',
                    action: 'automation',
                    automation: 'finish-job',
                  },
                ],
              },
              {
                id: 2,
                name: 'markers',
                fields: [{ id: 1, name: 'note', type: 'single-line-text' }],
              },
              {
                // Members read every row but only admins write, so a member
                // pressing this button is an authorization failure.
                id: 3,
                name: 'gated',
                permissions: { read: 'authenticated', update: ['admin'] },
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  {
                    id: 2,
                    name: 'approve',
                    type: 'button',
                    label: 'Approve',
                    action: 'automation',
                    automation: 'approve-request',
                  },
                ],
              },
            ],
            automations: [
              {
                name: 'complete-job',
                trigger: { type: 'manual', requiredRole: 'admin' },
                actions: [
                  {
                    name: 'mark',
                    type: 'record',
                    operator: 'create',
                    props: { table: 'markers', data: { note: 'invoked' } },
                  },
                ],
              },
              {
                // Updates the pressed record rather than a marker table, so
                // the listing is measurably wrong until it re-reads.
                name: 'finish-job',
                trigger: { type: 'manual', requiredRole: 'admin' },
                actions: [
                  {
                    name: 'finish',
                    type: 'record',
                    operator: 'update',
                    props: {
                      table: 'data',
                      data: { status: 'completed' },
                      filter: {
                        conditions: [
                          {
                            field: 'id',
                            operator: 'equals',
                            value: '{{trigger.data.input.recordId}}',
                          },
                        ],
                      },
                    },
                  },
                ],
              },
              {
                // `requiredRole: 'member'` opens the automation gate for the
                // member below, leaving the record-write gate as the only
                // thing that can refuse — see the -008 @spec test.
                name: 'approve-request',
                trigger: { type: 'manual', requiredRole: 'member' },
                actions: [
                  {
                    name: 'mark',
                    type: 'record',
                    operator: 'create',
                    props: { table: 'markers', data: { note: 'approved' } },
                  },
                ],
              },
            ],
            pages: [
              {
                name: 'data',
                path: '/data',
                components: [{ type: 'table', dataSource: { table: 'data' } }],
              },
              {
                name: 'gated',
                path: '/gated',
                components: [{ type: 'table', dataSource: { table: 'gated' } }],
              },
            ],
          },
          { databaseEngine: dialect }
        )
        await createAuthenticatedAdmin()
        await executeQuery("INSERT INTO data (status) VALUES ('pending'), ('shipped')")
        await executeQuery("INSERT INTO gated (title) VALUES ('needs approval')")

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-001: Does not create database column (UI-only field)', async () => {
          // WHEN: querying column count for table with button fields
          const columns = await getColumnCount(executeQuery, dialect, 'data')
          // THEN: button fields are UI-only and don't create columns. The
          // exact count differs by dialect, so assert >= 5 (status + system
          // columns) — the point is that two button fields added none.
          expect(columns).toBeGreaterThanOrEqual(5)
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-004: Renders the button only on records satisfying visibleWhen', async () => {
          await page.goto('/data')
          // Exactly one Ship button — the pending row's. A button rendered on
          // every row would pass a mere "a button exists" assertion, so the
          // count is what carries the gating.
          await expect(page.getByRole('button', { name: 'Ship' })).toHaveCount(1)
          // The ungated buttons render on both rows.
          await expect(page.getByRole('button', { name: 'Open' })).toHaveCount(2)
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-003: Runs the named automation when the button is invoked', async () => {
          const response = await request.post('/api/tables/data/records/1/buttons/complete_button')
          expect(response.status()).toBe(200)
          const body = (await response.json()) as { status: string; id: string }
          expect(body.status).toBe('completed')
          // The automation really ran — observable independently of the
          // endpoint's own response body.
          const markers = await executeQuery('SELECT COUNT(*) as count FROM markers')
          expect(Number(markers.count)).toBe(1)
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-005: Logs the invocation, and the caller, in the audit trail', async () => {
          const entry = await executeQuery(
            `SELECT resource_type, resource_id, result, actor_id FROM ${dialect === 'sqlite' ? 'system_audit_log' : 'system.audit_log'} WHERE action = 'table.record.button.invoked'`
          )
          expect(entry.resource_type).toBe('table.record')
          expect(entry.resource_id).toBe('1')
          expect(entry.result).toBe('success')
          // The automation-run table carries no actor column in either
          // dialect, so this row is the only record of who pressed it.
          expect(entry.actor_id).toBeTruthy()
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-010: Refreshes the listing after a run that changed the record', async () => {
          // The grid is still open from the -004 step, showing pre-run values.
          // Stamp the live document so "the row now reads completed" cannot be
          // satisfied by a full page load — the manual refresh being removed.
          await page.evaluate(() => {
            ;(window as unknown as Record<string, unknown>)['__buttonRefreshMarker'] = 'alive'
          })
          // The first row is the pending one; its automation writes its status.
          await page.getByRole('button', { name: 'Finish' }).first().click()
          await expect(page.locator('tbody')).toContainText('completed')
          expect(
            await page.evaluate(
              () => (window as unknown as Record<string, unknown>)['__buttonRefreshMarker']
            )
          ).toBe('alive')
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-009: Returns 404 for a field that is not an automation button', async () => {
          // A url button has no server-side dispatch, a text field is not a
          // button at all, and an unconfigured name is neither. All three
          // answer identically so the response never reveals the field list.
          for (const field of ['open_button', 'status', 'no_such_field']) {
            const response = await request.post(`/api/tables/data/records/1/buttons/${field}`)
            expect(response.status()).toBe(404)
          }
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-008: Returns 404 when the caller may not write the record', async () => {
          await createAuthenticatedMember()
          const response = await request.post('/api/tables/gated/records/1/buttons/approve')
          // 404, NOT 403 — S1 anti-enumeration: the authorization boundary
          // must be indistinguishable from an absent record.
          expect(response.status()).toBe(404)
          // AND the automation did not run: still only the -003 marker.
          const markers = await executeQuery('SELECT COUNT(*) as count FROM markers')
          expect(Number(markers.count)).toBe(1)
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-011: Reports a refused run as unavailable rather than as a failure', async () => {
          // The same refusal as the step above, reached from the grid — where
          // the only thing the reader gets back is what the button says.
          await page.goto('/gated')
          await page.getByRole('button', { name: 'Approve' }).click()
          // Read at the message node — an error toast carries a dismiss
          // control, and that control's label is part of the toast's own text.
          const toaster = page.locator('[data-sonner-toaster]')
          await expect(
            toaster.locator('[data-toast][data-variant="error"] [data-toast-message]')
          ).toHaveText('This action is not available on this record.')
          // A denial cannot be retried away, so it must not read as breakage —
          // one generic error for every non-2xx would fail here.
          await expect(toaster.getByText('The action could not be run. Try again.')).toHaveCount(0)
          await expect(toaster.locator('[data-toast][data-variant="success"]')).toHaveCount(0)
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-002: Rejects an action outside the url/automation vocabulary', async () => {
          await expect(
            startServerWithSchema(
              {
                name: 'test-app',
                tables: [
                  {
                    id: 1,
                    name: 'records',
                    fields: [
                      {
                        id: 1,
                        name: 'bad_button',
                        type: 'button',
                        label: 'Bad',
                        action: 'markComplete',
                      } as never,
                    ],
                  },
                ],
              },
              { databaseEngine: dialect }
            )
          ).rejects.toThrow(/action/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-006: Rejects button with action=url when url is missing', async () => {
          // WHEN: attempting to create button with action=url but no url provided
          // THEN: validation error is thrown
          await expect(
            startServerWithSchema(
              {
                name: 'test-app',
                tables: [
                  {
                    id: 1,
                    name: 'records',
                    fields: [
                      {
                        id: 1,
                        name: 'open_link',
                        type: 'button',
                        label: 'Open',
                        action: 'url',
                      },
                    ],
                  },
                ],
              },
              { databaseEngine: dialect }
            )
          ).rejects.toThrow(/url.*required.*action.*url|missing.*url/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-007: Rejects button with action=automation when automation is missing', async () => {
          // WHEN: attempting to create button with action=automation but no automation provided
          // THEN: validation error is thrown
          await expect(
            startServerWithSchema(
              {
                name: 'test-app',
                tables: [
                  {
                    id: 1,
                    name: 'records',
                    fields: [
                      {
                        id: 1,
                        name: 'run_automation',
                        type: 'button',
                        label: 'Run',
                        action: 'automation',
                      },
                    ],
                  },
                ],
              },
              { databaseEngine: dialect }
            )
          ).rejects.toThrow(/automation.*required.*action.*automation|missing.*automation/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-012: A table carrying a button and a lookup accepts creates and updates', async () => {
          // A second app: a fresh database, so the earlier tables do not read
          // as dropped by this schema.
          await startServerWithSchema(buttonBesideLookupApp, {
            freshDatabase: true,
            databaseEngine: dialect,
          })
          await createAuthenticatedAdmin()
          for (const name of ['Ada Lovelace', 'Grace Hopper']) {
            const person = await request.post('/api/tables/people/records', {
              data: { fields: { name } },
            })
            expect(person.status()).toBe(201)
          }
          const owned = await request.post('/api/tables/tasks/records', {
            data: { fields: { title: 'Draft the release notes', owner: 1 } },
          })
          expect(owned.status()).toBe(201)
          const ownedId = ((await owned.json()) as { id: string | number }).id
          expect(
            (await readFields(request, `/api/tables/tasks/records/${ownedId}`)).owner_name
          ).toBe('Ada Lovelace')
          const handedOver = await request.patch(`/api/tables/tasks/records/${ownedId}`, {
            data: { fields: { owner: 2 } },
          })
          expect(handedOver.status()).toBe(200)
          expect(
            (await readFields(request, `/api/tables/tasks/records/${ownedId}`)).owner_name
          ).toBe('Grace Hopper')
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-013: A table carrying a button and a count accepts creates and updates', async () => {
          await startServerWithSchema(buttonBesideCountApp, {
            freshDatabase: true,
            databaseEngine: dialect,
          })
          await createAuthenticatedAdmin()
          const created = await request.post('/api/tables/people/records', {
            data: { fields: { name: 'Ada Lovelace' } },
          })
          expect(created.status()).toBe(201)
          const personId = Number(((await created.json()) as { id: string | number }).id)
          await executeQuery(
            `INSERT INTO tasks (title, owner) VALUES ('Draft the release notes', ${personId}), ('Book the venue', ${personId})`
          )
          const renamed = await request.patch(`/api/tables/people/records/${personId}`, {
            data: { fields: { name: 'Augusta Ada Lovelace' } },
          })
          expect(renamed.status()).toBe(200)
          expect(
            Number((await readFields(request, `/api/tables/people/records/${personId}`)).task_count)
          ).toBe(2)
        })

        // ── Story: APP-TABLES-FIELD-TYPES-BUTTON-RECORD-FIELD-REGRESSION ──
        // Each step boots its own fresh opportunity desk on this dialect.
        const story = () => ({
          page,
          startServerWithSchema: freshOnFirstBoot((schema, options) =>
            startServerWithSchema(schema, { ...options, databaseEngine: dialect })
          ),
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          signOut,
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-RECORD-FIELD-REGRESSION: a sales desk creates a quote from an accepted opportunity’s page', async () => {
          await signOut()
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-014: the button on the page runs its automation', async () => {
          await expectRecordFieldRunsButton(story())
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-015: a draft opportunity draws no button', async () => {
          await signOut()
          await expectRecordFieldHonoursVisibleWhen(story())
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-016: a role left out of the field never sees it', async () => {
          await signOut()
          await expectRecordFieldHonoursFieldPermission(story())
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-017: a button disabled on a record is inert and says why', async () => {
          await signOut()
          await expectDisabledButtonInert(story())
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-018: with no reason it is disabled and silent', async () => {
          await signOut()
          await expectDisabledButtonWithoutReason(story())
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-019: its press through the route is refused with 409', async () => {
          await signOut()
          await expectDisabledPressRefused({ ...story(), request })
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-020: a hidden button answers as an absent one', async () => {
          await signOut()
          await expectHiddenPressAbsent({ ...story(), request })
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-021: the write gate answers before the condition', async () => {
          await signOut()
          await expectWriteGateBeforeDisabled({ ...story(), request })
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-022: a condition on an unreadable field disables it without its value', async () => {
          await signOut()
          await expectDisabledOnUnreadableField({ ...story(), request })
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-023: the edit form draws its button on the record it edits', async () => {
          await signOut()
          await expectDisabledButtonInEditForm(story())
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-024: a press on a record no grant admits answers as a missing one', async () => {
          await signOut()
          await expectUnlistedRecordPressAbsent({ ...story(), request, signIn })
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-025: a url button opens the address of the record it is pressed on', async () => {
          await signOut()
          await expectUrlNamesItsRecord(story())
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-026: a token the reader may not read resolves to nothing, and an unsafe address is not followed', async () => {
          await signOut()
          await expectUnreadableUrlTokenEmpty(story(), caseEditApp)
        })

        // Same boot: the desk with its edit form, the member still signed in
        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-035: in the edit form, a url button follows a page of the app and no other address of the app', async () => {
          await expectFormUrlButtonFollowsRecordRule(story(), { boot: false })
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-027: on a public view, a url button names no field the view leaves out', async () => {
          await signOut()
          await expectPublicViewButtonOmitsField(
            { page, startServerWithSchema, executeQuery },
            { freshDatabase: true }
          )
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-028: a press past the request budget answers 202 and its run completes', async () => {
          await signOut()
          await expectQueuedPressesAccepted(
            { request, startServerWithSchema, executeQuery, createAuthenticatedAdmin },
            dialect,
            { freshDatabase: true }
          )
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-029: a queued press reads as under way, never as a failure', async () => {
          await signOut()
          await expectQueuedPressUnderWay(
            { page, startServerWithSchema, executeQuery, createAuthenticatedAdmin },
            dialect,
            { freshDatabase: true }
          )
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-030: a presence flag in a server-judged control condition is refused at validation', async () => {
          await expectPresenceFlagRefusedOnControls()
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-032: a condition on a write-only field’s own value in a control is refused at validation', async () => {
          const results = await validateEachConfig({
            buttonField: integrationsDeskConfig('button-field-disabledWhen', {
              field: 'api_key',
              isEmpty: true,
            }),
            plain: integrationsDeskConfig('button-field-disabledWhen', {
              field: 'status',
              eq: 'paused',
            }),
          })
          const refused = results['buttonField']?.output ?? ''
          expect(results['buttonField']?.exitCode, refused).not.toBe(0)
          expect(refused).toContain('reads write-only field "api_key"')
          expect(refused).toContain('visibility.record')
          expect(refused).not.toMatch(/Warning:.*write-only|deprecated/i)
          expect(results['plain']?.exitCode, results['plain']?.output).toBe(0)
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-031: an automation guards on the presser’s presence flag', async () => {
          await signOut()
          await expectAutomationGuardsOnPresence(story())
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-036: a button shown or disabled by a checkbox field answers a press as the grid draws it', async () => {
          await signOut()
          await expectTickedBoxJudged({ ...story(), request, dialect })
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-037: a record’s own page reads its button in the language of the page', async () => {
          await signOut()
          await expectRecordButtonReadsPageLanguage(story())
        })

        await test.step('APP-TABLES-FIELD-TYPES-BUTTON-033 + APP-TABLES-FIELD-TYPES-BUTTON-034: a record’s sheet draws its button fields as the grid does, and the create sheet leaves them out', async () => {
          await signOut()
          await story().startServerWithSchema(bakeryDealsApp, { freshDatabase: true })
          await executeQuery("INSERT INTO deals (id, name) VALUES (5, 'Le Verger — shelf range')")
          await createAuthenticatedAdmin({ email: 'camille@fernhill.example' })
          await page.goto('/deals')
          await page.getByRole('row').filter({ hasText: 'Le Verger — shelf range' }).click()
          const sheet = page.getByRole('dialog')
          await expect(sheet.getByRole('button', { name: 'Mark won' })).toBeVisible()
          await expect(sheet.getByRole('button', { name: 'Open brief' })).toBeVisible()
          await expect(sheet.getByText(/mark_won|open_brief/)).toHaveCount(0)
          await sheet.getByRole('button', { name: 'Mark won' }).click()
          await expect
            .poll(async () => Number((await executeQuery('SELECT COUNT(*) AS n FROM won_log')).n))
            .toBe(1)
          await sheet.getByRole('button', { name: 'Open brief' }).click()
          await page.waitForURL(/\/briefs\?deal=/)
          expect(new URL(page.url()).searchParams.get('deal')).toBe('Le Verger — shelf range')

          await page.goto('/deals')
          await page.getByRole('button', { name: 'New deal' }).click()
          const creating = page.getByRole('dialog')
          await expect(creating.getByRole('textbox', { name: /^Deal/ })).toBeVisible()
          await expect(creating.getByRole('button', { name: 'Mark won' })).toHaveCount(0)
          await expect(creating.getByText(/mark_won|open_brief/)).toHaveCount(0)
          await expect(creating.locator('[name="mark_won"], [name="open_brief"]')).toHaveCount(0)
          await creating.getByRole('textbox', { name: /^Deal/ }).fill('Larch Street — winter loaf')
          const [created] = await Promise.all([
            page.waitForResponse(
              (r) =>
                r.request().method() === 'POST' &&
                new URL(r.url()).pathname === '/api/tables/deals/records'
            ),
            creating.getByRole('button', { name: 'Save' }).click(),
          ])
          expect(created.status()).toBe(201)
          expect(created.request().postData() ?? '').not.toMatch(/mark_won|open_brief/)
        })
      }
    )
  })
})

// ============================================================================
// A button field placed on a record page (APP-TABLES-FIELD-TYPES-BUTTON-014 … -016)
//
// Placed in a `record-field` on the page of one record, a button field sits beside the record's
// other fields. The record-field draws the same button the grid draws: gated by `visibleWhen` on
// that record, hidden from a role the field's read permission leaves out, and running its
// automation on the page's record.
// ============================================================================

/** An opportunity page carrying its "Create the quote" button. */
const opportunityPageApp = {
  name: 'quote-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'quote_requests',
      fields: [{ id: 1, name: 'opportunity', type: 'single-line-text' as const }],
    },
    {
      id: 2,
      name: 'opportunities',
      permissions: {
        read: 'authenticated' as const,
        update: ['admin', 'member'],
        fields: [{ field: 'create_quote', read: ['admin'] }],
      },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'stage',
          type: 'status' as const,
          options: [{ value: 'draft' }, { value: 'accepted' }],
          default: 'draft',
        },
        {
          id: 3,
          name: 'create_quote',
          type: 'button' as const,
          label: 'Create the quote',
          action: 'automation' as const,
          automation: 'create-quote',
          visibleWhen: { field: 'stage', eq: 'accepted' },
        },
      ],
    },
  ],
  automations: [
    {
      name: 'create-quote',
      trigger: { type: 'manual' as const, requiredRole: 'member' },
      actions: [
        {
          name: 'request',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'quote_requests', data: { opportunity: 'pressed' } },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'opportunity',
      path: '/opportunities/:id',
      meta: { lang: 'en-GB', title: 'Opportunity', description: 'One opportunity' },
      dataSource: { table: 'opportunities', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'record-field' as const, props: { field: 'title', 'data-testid': 'title' } },
        {
          type: 'record-field' as const,
          props: { field: 'create_quote', 'data-testid': 'create-quote' },
        },
      ],
    },
  ],
}

const OPPORTUNITY_ROWS = [
  "INSERT INTO opportunities (id, title, stage) VALUES (1, 'Atelier Durand — new site', 'accepted')",
  "INSERT INTO opportunities (id, title, stage) VALUES (2, 'Maison Lefèvre — audit', 'draft')",
]

type QuoteDeskFixtures = Pick<
  ServerFixtures,
  | 'startServerWithSchema'
  | 'executeQuery'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'signOut'
> & { readonly page: Page }

/** APP-TABLES-FIELD-TYPES-BUTTON-014, shared by the @spec and the regression. */
const expectRecordFieldRunsButton = async ({
  page,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
}: QuoteDeskFixtures) => {
  // GIVEN: an accepted opportunity, opened by an admin
  await startServerWithSchema(opportunityPageApp)
  await executeQuery(OPPORTUNITY_ROWS)
  await createAuthenticatedAdmin({ email: 'admin@example.com' })
  await page.goto('/opportunities/1')
  await expect(page.getByTestId('title')).toHaveText('Atelier Durand — new site')

  // WHEN: she presses the button the record-field draws
  const button = page.getByTestId('create-quote').getByRole('button', { name: 'Create the quote' })
  await expect(button).toBeVisible()
  await button.click()

  // THEN: the automation ran once, against this record
  await expect
    .poll(async () =>
      Number((await executeQuery('SELECT COUNT(*) AS count FROM quote_requests')).count)
    )
    .toBe(1)
}

/** APP-TABLES-FIELD-TYPES-BUTTON-015, shared by the @spec and the regression. */
const expectRecordFieldHonoursVisibleWhen = async ({
  page,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
}: QuoteDeskFixtures) => {
  // GIVEN: an accepted and a draft opportunity, read by an admin
  await startServerWithSchema(opportunityPageApp)
  await executeQuery(OPPORTUNITY_ROWS)
  await createAuthenticatedAdmin({ email: 'admin@example.com' })

  // WHEN: she opens the accepted one
  await page.goto('/opportunities/1')

  // THEN (control): its button is drawn
  await expect(page.getByRole('button', { name: 'Create the quote' })).toBeVisible()

  // WHEN: she opens the draft one
  await page.goto('/opportunities/2')
  await expect(page.getByTestId('title')).toHaveText('Maison Lefèvre — audit')

  // THEN: no button — `visibleWhen` is read on the page's record
  await expect(page.getByRole('button', { name: 'Create the quote' })).toHaveCount(0)
}

/** APP-TABLES-FIELD-TYPES-BUTTON-016, shared by the @spec and the regression. */
const expectRecordFieldHonoursFieldPermission = async ({
  page,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signOut,
}: QuoteDeskFixtures) => {
  // GIVEN: the accepted opportunity, whose button only admins may read
  await startServerWithSchema(opportunityPageApp)
  await executeQuery(OPPORTUNITY_ROWS)

  // WHEN: an admin opens it
  await createAuthenticatedAdmin({ email: 'admin@example.com' })
  await page.goto('/opportunities/1')

  // THEN (control): she sees the button
  await expect(page.getByRole('button', { name: 'Create the quote' })).toBeVisible()

  // WHEN: a member, who may write the record but not read the button, opens it
  await signOut()
  await createAuthenticatedMember({ email: 'member@example.com' })
  await page.goto('/opportunities/1')
  await expect(page.getByTestId('title')).toHaveText('Atelier Durand — new site')

  // THEN: no button is drawn for her, and its label is nowhere in the page
  await expect(page.getByRole('button', { name: 'Create the quote' })).toHaveCount(0)
  expect(await page.content()).not.toContain('Create the quote')
}

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-BUTTON: a button on a record page', () => {
  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-014: a record-field on a button field draws the button on the record page and pressing it runs the automation on that record',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: an accepted opportunity's page, with its button in a record-field
      // WHEN: an admin presses "Create the quote"
      // THEN: the automation runs once
      await expectRecordFieldRunsButton({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signOut,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-015: a record-field on a button field draws nothing on a record that does not satisfy visibleWhen',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: an accepted and a draft opportunity
      // WHEN: each page is opened
      // THEN: the accepted one draws the button and the draft one does not
      await expectRecordFieldHonoursVisibleWhen({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signOut,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-016: a record-field on a button field draws nothing for a role the field’s read permission leaves out',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: a button only admins may read
      // WHEN: an admin, then a member, open the record
      // THEN: the admin sees it and the member does not
      await expectRecordFieldHonoursFieldPermission({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signOut,
      })
    }
  )
})

// ───────────────────────────────────────────────────────────────────────────
// SUB-STORY: a button disabled on some records (APP-TABLES-FIELD-TYPES-BUTTON-017..022)
//
// A client portal where a sprint costs 8 credits: "Start a sprint" stays drawn
// on every active project, but on a project short of credits it is disabled and
// says why. The condition is judged by the server on the whole row — including
// `credit_balance`, which only admins may read in -022 — and the press route
// refuses a disabled press with 409, after its existing 404 gates.
// ───────────────────────────────────────────────────────────────────────────

const SPRINT_REASON = 'You need at least 8 credits.'

/** The credits portal; `creditsReadableBy` narrows who may read the balance. */
const creditsPortalApp = (
  options: {
    readonly reason?: string | undefined
    readonly creditsReadableBy?: readonly string[]
    readonly updateRoles?: readonly string[]
  } = {}
) => ({
  name: 'client-portal',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'sprint_requests',
      fields: [{ id: 1, name: 'note', type: 'single-line-text' as const }],
    },
    {
      id: 2,
      name: 'projects',
      permissions: {
        read: 'authenticated' as const,
        update: [...(options.updateRoles ?? ['admin', 'member'])],
        ...(options.creditsReadableBy === undefined
          ? {}
          : { fields: [{ field: 'credit_balance', read: [...options.creditsReadableBy] }] }),
      },
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'credit_balance', type: 'integer' as const },
        {
          id: 3,
          name: 'status',
          type: 'status' as const,
          options: [{ value: 'active' }, { value: 'archived' }],
          default: 'active',
        },
        {
          id: 4,
          name: 'start_sprint',
          type: 'button' as const,
          label: 'Start a sprint',
          action: 'automation' as const,
          automation: 'start-sprint',
          visibleWhen: { field: 'status', eq: 'active' },
          disabledWhen: { field: 'credit_balance', lt: 8 },
          ...(options.reason === undefined ? {} : { disabledReason: options.reason }),
        },
      ],
    },
  ],
  automations: [
    {
      name: 'start-sprint',
      trigger: { type: 'manual' as const, requiredRole: 'member' },
      actions: [
        {
          name: 'request',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'sprint_requests', data: { note: 'sprint requested' } },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'projects',
      path: '/projects',
      meta: { lang: 'en-GB', title: 'Projects', description: 'Client projects' },
      components: [{ type: 'table' as const, dataSource: { table: 'projects' } }],
    },
  ],
})

/** Atelier Durand can afford a sprint; Maison Leroy cannot; Studio Brun is archived and short. */
const PROJECT_ROWS = [
  "INSERT INTO projects (id, name, credit_balance, status) VALUES (1, 'Atelier Durand', 12, 'active')",
  "INSERT INTO projects (id, name, credit_balance, status) VALUES (2, 'Maison Leroy', 3, 'active')",
  "INSERT INTO projects (id, name, credit_balance, status) VALUES (3, 'Studio Brun', 2, 'archived')",
]

/** The "Start a sprint" button on one project's row of the grid. */
const sprintButton = (page: Page, project: string) =>
  page.getByRole('row').filter({ hasText: project }).getByRole('button', { name: 'Start a sprint' })

const sprintRequestCount = async (executeQuery: ServerFixtures['executeQuery']) =>
  Number((await executeQuery('SELECT COUNT(*) AS count FROM sprint_requests')).count)

type DisabledButtonFixtures = Pick<
  ServerFixtures,
  | 'startServerWithSchema'
  | 'executeQuery'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'signOut'
> & { readonly page: Page; readonly request: APIRequestContext }

/** APP-TABLES-FIELD-TYPES-BUTTON-017, shared by the @spec and the regression. */
const expectDisabledButtonInert = async ({
  page,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedMember,
}: Pick<
  DisabledButtonFixtures,
  'page' | 'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedMember'
>) => {
  // GIVEN: the projects grid, read by a member, with one project short of credits
  await startServerWithSchema(creditsPortalApp({ reason: SPRINT_REASON }))
  await executeQuery(PROJECT_ROWS)
  await createAuthenticatedMember({ email: 'claire@portal.example' })
  await page.goto('/projects')
  const disabled = sprintButton(page, 'Maison Leroy')
  const enabled = sprintButton(page, 'Atelier Durand')

  // THEN: the short project's button is drawn, marked aria-disabled, never natively disabled
  await expect(disabled).toBeVisible()
  await expect(disabled).toHaveAttribute('aria-disabled', 'true')
  await expect(disabled).not.toHaveAttribute('disabled', /.*/)
  await expect(disabled).toHaveAccessibleDescription(SPRINT_REASON)

  // AND: hovering it shows the reason in a tooltip
  await disabled.hover()
  await expect(page.getByRole('tooltip')).toHaveText(SPRINT_REASON)
  await page.mouse.move(0, 0)
  await expect(page.getByRole('tooltip')).toHaveCount(0)

  // AND: it stays reachable from the keyboard, and focusing it shows the reason too
  await disabled.focus()
  await expect(disabled).toBeFocused()
  await expect(page.getByRole('tooltip')).toHaveText(SPRINT_REASON)

  // WHEN: the member presses it, by pointer and by Enter
  const pressed: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/buttons/start_sprint')) pressed.push(request.url())
  })
  // (a dispatched click: Playwright never clicks an aria-disabled control; the press must still do nothing)
  await disabled.dispatchEvent('click')
  await disabled.press('Enter')

  // AND (control): presses the funded project's button, which is not disabled
  await expect(enabled).not.toHaveAttribute('aria-disabled', 'true')
  await enabled.click()

  // THEN: only the funded project's press reached the server, and one sprint was requested
  await expect.poll(() => sprintRequestCount(executeQuery)).toBe(1)
  expect(pressed).toEqual([expect.stringContaining('/records/1/buttons/start_sprint')])
}

/** APP-TABLES-FIELD-TYPES-BUTTON-018, shared by the @spec and the regression. */
const expectDisabledButtonWithoutReason = async ({
  page,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedMember,
}: Pick<
  DisabledButtonFixtures,
  'page' | 'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedMember'
>) => {
  // GIVEN: the same grid, its button declaring no reason
  await startServerWithSchema(creditsPortalApp())
  await executeQuery(PROJECT_ROWS)
  await createAuthenticatedMember({ email: 'claire@portal.example' })
  // WHEN: she opens the projects grid
  await page.goto('/projects')
  const disabled = sprintButton(page, 'Maison Leroy')

  // THEN: the button is disabled for that project
  await expect(disabled).toHaveAttribute('aria-disabled', 'true')

  // AND: hovering or focusing it shows nothing, and it announces no description
  await disabled.hover()
  await disabled.focus()
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  await expect(disabled).toHaveAccessibleDescription('')
}

/** APP-TABLES-FIELD-TYPES-BUTTON-019, shared by the @spec and the regression. */
const expectDisabledPressRefused = async ({
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedMember,
}: Pick<
  DisabledButtonFixtures,
  'request' | 'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedMember'
>) => {
  // GIVEN: a member, and a project short of credits
  await startServerWithSchema(creditsPortalApp({ reason: SPRINT_REASON }))
  await executeQuery(PROJECT_ROWS)
  await createAuthenticatedMember({ email: 'claire@portal.example' })

  // WHEN: the press is sent straight to the route, as a crafted request would be
  const refused = await request.post('/api/tables/projects/records/2/buttons/start_sprint')

  // THEN: it is refused with 409, the reason as its message, and no sprint is requested
  expect(refused.status()).toBe(409)
  expect(await refused.json()).toEqual({
    success: false,
    code: 'ACTION_DISABLED',
    message: SPRINT_REASON,
  })
  expect(await sprintRequestCount(executeQuery)).toBe(0)

  // AND (control): the same press on the funded project runs
  const accepted = await request.post('/api/tables/projects/records/1/buttons/start_sprint')
  expect(accepted.status()).toBe(200)
  expect(await sprintRequestCount(executeQuery)).toBe(1)
}

/** APP-TABLES-FIELD-TYPES-BUTTON-020, shared by the @spec and the regression. */
const expectHiddenPressAbsent = async ({
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedMember,
}: Pick<
  DisabledButtonFixtures,
  'request' | 'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedMember'
>) => {
  // GIVEN: an archived project, where the button is hidden (and would also be disabled)
  await startServerWithSchema(creditsPortalApp({ reason: SPRINT_REASON }))
  await executeQuery(PROJECT_ROWS)
  await createAuthenticatedMember({ email: 'claire@portal.example' })

  // WHEN: the press on the hidden button is sent, and a press on a field that is no button
  const hidden = await request.post('/api/tables/projects/records/3/buttons/start_sprint')
  const absent = await request.post('/api/tables/projects/records/3/buttons/no_such_button')

  // THEN: the hidden button answers exactly what an absent one answers — not 409, not a run
  expect(hidden.status()).toBe(404)
  expect(await hidden.json()).toEqual(await absent.json())
  expect(await sprintRequestCount(executeQuery)).toBe(0)
}

/** APP-TABLES-FIELD-TYPES-BUTTON-021, shared by the @spec and the regression. */
const expectWriteGateBeforeDisabled = async ({
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedMember,
  createAuthenticatedAdmin,
  signOut,
}: Pick<
  DisabledButtonFixtures,
  | 'request'
  | 'startServerWithSchema'
  | 'executeQuery'
  | 'createAuthenticatedMember'
  | 'createAuthenticatedAdmin'
  | 'signOut'
>) => {
  // GIVEN: projects only admins may update, and a project short of credits
  await startServerWithSchema(creditsPortalApp({ reason: SPRINT_REASON, updateRoles: ['admin'] }))
  await executeQuery(PROJECT_ROWS)

  // WHEN: a member, whom the write gate refuses, presses the disabled button
  await createAuthenticatedMember({ email: 'claire@portal.example' })
  const refused = await request.post('/api/tables/projects/records/2/buttons/start_sprint')
  const absent = await request.post('/api/tables/projects/records/2/buttons/no_such_button')

  // THEN: she gets the 404 of an absent button, and learns nothing about the balance
  expect(refused.status()).toBe(404)
  expect(await refused.json()).toEqual(await absent.json())

  // AND (control): an admin, whom the write gate admits, gets the 409 for the same record
  await signOut()
  await createAuthenticatedAdmin({ email: 'admin@portal.example' })
  const disabled = await request.post('/api/tables/projects/records/2/buttons/start_sprint')
  expect(disabled.status()).toBe(409)
  expect(await sprintRequestCount(executeQuery)).toBe(0)
}

/** APP-TABLES-FIELD-TYPES-BUTTON-022, shared by the @spec and the regression. */
const expectDisabledOnUnreadableField = async ({
  page,
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedMember,
}: Pick<
  DisabledButtonFixtures,
  'page' | 'request' | 'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedMember'
>) => {
  // GIVEN: credit balances only admins may read, and a member on the projects grid
  await startServerWithSchema(
    creditsPortalApp({ reason: SPRINT_REASON, creditsReadableBy: ['admin'] })
  )
  await executeQuery(PROJECT_ROWS)
  await createAuthenticatedMember({ email: 'claire@portal.example' })
  const recordReads: Response[] = []
  page.on('response', (response) => {
    if (response.url().includes('/api/tables/projects/records')) recordReads.push(response)
  })

  // WHEN: she opens the projects grid
  await page.goto('/projects')

  // THEN: the short project's button is disabled with its reason, the funded one is not
  await expect(sprintButton(page, 'Maison Leroy')).toHaveAttribute('aria-disabled', 'true')
  await expect(sprintButton(page, 'Maison Leroy')).toHaveAccessibleDescription(SPRINT_REASON)
  await expect(sprintButton(page, 'Atelier Durand')).not.toHaveAttribute('aria-disabled', 'true')

  // AND: the record read hands over only which control is disabled, never the balance
  const listed = await request.get('/api/tables/projects/records')
  expect(listed.status()).toBe(200)
  const records = (
    (await listed.json()) as {
      readonly records: readonly {
        readonly id: string
        readonly fields: Readonly<Record<string, unknown>>
        readonly _disabled?: readonly string[]
      }[]
    }
  ).records
  const leroy = records.find((record) => record.fields['name'] === 'Maison Leroy')
  const durand = records.find((record) => record.fields['name'] === 'Atelier Durand')
  expect(leroy?._disabled).toEqual(['field:start_sprint'])
  expect(durand?._disabled).toBeUndefined()
  expect(leroy?.fields).not.toHaveProperty('credit_balance')

  // AND: nothing the page itself received carries a balance as a value (the
  // condition names the field in the page's config; no answer gives it a value)
  const reads = await Promise.all(recordReads.map((response) => response.text()))
  for (const body of [await page.content(), ...reads]) {
    expect(body).not.toMatch(/(["']|&quot;)credit_balance\1\s*:\s*-?\d/)
  }

  // AND: her press is refused by the server all the same
  const refused = await request.post('/api/tables/projects/records/2/buttons/start_sprint')
  expect(refused.status()).toBe(409)
}

/**
 * APP-TABLES-FIELD-TYPES-BUTTON-023. The edit form of one project draws its button field too. The
 * form edits one record, and its button is drawn on that record like the grid's: `disabledWhen` is
 * judged on it.
 */
const projectEditApp = () => {
  const app = creditsPortalApp({ reason: SPRINT_REASON })
  return {
    ...app,
    pages: [
      ...app.pages,
      {
        name: 'project-edit',
        path: '/projects/:id/edit',
        meta: { lang: 'en-GB', title: 'Edit project', description: 'One client project' },
        components: [
          {
            type: 'form' as const,
            props: { id: 'project-form' },
            action: { type: 'crud' as const, operation: 'update' as const, table: 'projects' },
            dataSource: { table: 'projects', mode: 'single' as const, param: 'id' },
          },
        ],
      },
    ],
  }
}

/** The "Start a sprint" button of the project edit form. */
const formSprintButton = (page: Page) =>
  page.locator('#project-form').getByRole('button', { name: 'Start a sprint' })

/** APP-TABLES-FIELD-TYPES-BUTTON-023, shared by the @spec and the regression. */
const expectDisabledButtonInEditForm = async ({
  page,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedMember,
}: Pick<
  DisabledButtonFixtures,
  'page' | 'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedMember'
>) => {
  // GIVEN: a member editing a project short of credits
  await startServerWithSchema(projectEditApp())
  await executeQuery(PROJECT_ROWS)
  await createAuthenticatedMember({ email: 'claire@portal.example' })
  const pressed: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/buttons/start_sprint')) pressed.push(request.url())
  })

  // WHEN: she opens the edit form of Maison Leroy
  await page.goto('/projects/2/edit')
  const disabled = formSprintButton(page)

  // THEN: the form's button is drawn, aria-disabled, focusable, never natively disabled
  await expect(disabled).toBeVisible()
  await expect(disabled).toHaveAttribute('aria-disabled', 'true')
  await expect(disabled).not.toHaveAttribute('disabled', /.*/)
  await expect(disabled).toHaveAccessibleDescription(SPRINT_REASON)

  // AND: its reason shows on hover, and again when it takes the keyboard focus
  await disabled.hover()
  await expect(page.getByRole('tooltip')).toHaveText(SPRINT_REASON)
  await page.mouse.move(0, 0)
  await disabled.focus()
  await expect(disabled).toBeFocused()
  await expect(page.getByRole('tooltip')).toHaveText(SPRINT_REASON)

  // WHEN: she presses it anyway, by pointer and by Enter
  // (a dispatched click: Playwright never clicks an aria-disabled control; the press must still do nothing)
  await disabled.dispatchEvent('click')
  await disabled.press('Enter')

  // AND (control): she opens the edit form of the funded Atelier Durand and presses its button
  await page.goto('/projects/1/edit')
  const enabled = formSprintButton(page)
  await expect(enabled).toBeVisible()
  await expect(enabled).not.toHaveAttribute('aria-disabled', 'true')
  await enabled.click()

  // THEN: only the funded project's press reached the server, and one sprint was requested
  await expect.poll(() => sprintRequestCount(executeQuery)).toBe(1)
  expect(pressed).toEqual([expect.stringContaining('/records/1/buttons/start_sprint')])
}

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-BUTTON: a button disabled on some records', () => {
  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-017: a button whose disabledWhen holds is drawn aria-disabled and focusable, pressing it runs nothing, and its reason shows on hover and on focus',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a record whose button field disabledWhen holds
      // WHEN: the reader hovers, focuses and presses the button
      // THEN: it is aria-disabled and focusable, shows its reason, and runs nothing
      await expectDisabledButtonInert({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-018: a disabled button with no disabledReason is aria-disabled with no tooltip and no description',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a button field disabled on a record, with no disabledReason
      // WHEN: the reader opens the record
      // THEN: the button is aria-disabled with no tooltip and no description
      await expectDisabledButtonWithoutReason({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-019: pressing a disabled button through its route is refused with 409 and the reason, and runs nothing',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a record where the button field's disabledWhen holds
      // WHEN: a press is posted to the button route
      // THEN: it is refused with 409 and the reason, and nothing runs
      await expectDisabledPressRefused({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-020: a press on a record where visibleWhen does not hold answers 404, as a button that does not exist does',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a record where the button field's visibleWhen does not hold
      // WHEN: a press is posted to the button route
      // THEN: it answers 404, as a button that does not exist
      await expectHiddenPressAbsent({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-021: a caller the write gate refuses gets 404 on a disabled record, never the 409 that would describe it',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: a caller the record write gate refuses, on a disabled record
      // WHEN: she posts a press to the button route
      // THEN: it answers 404, never the 409 that would describe the record
      await expectWriteGateBeforeDisabled({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        signOut,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-022: a disabledWhen on a field the reader may not read still disables the button, and the page never receives that field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a disabledWhen on a field the reader may not read
      // WHEN: she opens the record
      // THEN: the button is disabled and the page never receives the field
      await expectDisabledOnUnreadableField({
        page,
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-023: a button field inside the edit form of a record whose disabledWhen holds is drawn aria-disabled with its reason, and pressing it runs nothing',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the edit form of a project whose button disabledWhen holds
      // WHEN: a member opens it and presses the button
      // THEN: the button is disabled with its reason and nothing runs
      await expectDisabledButtonInEditForm({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
      })
    }
  )
})

// ============================================================================
// A button pressed on a record its presser's list does not admit
// (APP-TABLES-FIELD-TYPES-BUTTON-024)
//
// On a scope table a member writes only the rows a grant admits her. A press
// is a write on the record, so a press on a row no grant admits is answered
// exactly as a press on a record that does not exist, and runs nothing.
// ============================================================================

/**
 * A joinery's work orders, listed in `auth.scopeTables`: a member writes only
 * the orders a grant admits her, under the `site-crew` role it gives. Each
 * order carries a "Close the order" button whose automation files a closure.
 */
const workOrderDeskApp = {
  name: 'atelier-nord-work-orders',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [{ name: 'site-crew', level: 15 }],
    scopeTables: ['work_orders'],
  },
  tables: [
    {
      id: 1,
      name: 'work_orders',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'close_order',
          type: 'button' as const,
          label: 'Close the order',
          action: 'automation' as const,
          automation: 'close-work-order',
        },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin'],
        update: ['admin', 'member'],
        delete: ['admin'],
        fields: [
          { field: 'title', read: ['admin', 'site-crew'] },
          { field: 'close_order', read: ['admin', 'site-crew'] },
        ],
      },
    },
    {
      id: 2,
      name: 'closures',
      fields: [{ id: 1, name: 'note', type: 'single-line-text' as const }],
    },
  ],
  automations: [
    {
      name: 'close-work-order',
      // `requiredRole: 'member'` opens the automation gate for the member, so
      // the record gate is the only thing left that can refuse the press.
      trigger: { type: 'manual' as const, requiredRole: 'member' },
      actions: [
        {
          name: 'fileClosure',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'closures', data: { note: 'closed' } },
        },
      ],
    },
  ],
}

const SITE_LEAD = {
  email: 'hugo@atelier-nord.example',
  password: 'HugoNord1234!',
  name: 'Hugo Martin',
} as const

/** APP-TABLES-FIELD-TYPES-BUTTON-024, shared by the @spec and the regression. */
const expectUnlistedRecordPressAbsent = async ({
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signIn,
}: Pick<
  ServerFixtures,
  | 'startServerWithSchema'
  | 'executeQuery'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'signIn'
> & { readonly request: APIRequestContext }) => {
  // GIVEN: two work orders, and Hugo, a member granted the first alone
  await startServerWithSchema(workOrderDeskApp)
  const hugo = await createAuthenticatedMember(SITE_LEAD)
  await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
  const orderIds: string[] = []
  for (const title of ['Replace the Lefort worktop', 'Refit the Dubois staircase']) {
    const order = await request.post('/api/tables/work_orders/records', {
      data: { fields: { title } },
    })
    expect(order.status(), await order.text()).toBe(201)
    orderIds.push(String(((await order.json()) as { readonly id: string | number }).id))
  }
  const [granted, unlisted] = orderIds as [string, string]
  const grant = await request.post('/api/tables/user_access/records', {
    data: {
      fields: {
        user_id: hugo.user.id,
        table_slug: 'work_orders',
        record_ids: [granted],
        role: 'site-crew',
      },
    },
  })
  expect(grant.status(), await grant.text()).toBe(201)
  // An id no order holds, sharing every other character with the unlisted one.
  const missing = `${unlisted.slice(0, -1)}${unlisted.endsWith('9') ? '8' : '9'}`

  // AND (control): the admin, whose list admits every order, is refused an
  // order that does not exist as well — 404, and nothing runs
  const adminPress = await request.post(
    `/api/tables/work_orders/records/${missing}/buttons/close_order`
  )
  expect(adminPress.status()).toBe(404)

  // WHEN: Hugo presses "Close the order" on the order no grant admits him,
  // then on an order that does not exist
  await signIn(SITE_LEAD)
  const press = async (id: string) => {
    const response = await request.post(`/api/tables/work_orders/records/${id}/buttons/close_order`)
    return { status: response.status(), body: (await response.text()).replaceAll(id, '<id>') }
  }
  const refused = await press(unlisted)
  const absent = await press(missing)

  // THEN: the unlisted order answers exactly as the missing one: 404, body for body
  expect(absent.status).toBe(404)
  expect(refused).toEqual(absent)

  // AND: the automation did not run
  const closures = async () =>
    Number((await executeQuery('SELECT COUNT(*) AS count FROM closures')).count)
  expect(await closures()).toBe(0)

  // CONTROL: the order his grant admits closes, and files its closure
  expect((await press(granted)).status).toBe(200)
  expect(await closures()).toBe(1)
}

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-BUTTON: a button on a record its presser may not list', () => {
  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-024: on a scope table, a button pressed on a record no grant admits its presser answers exactly as a press on a missing record, and runs nothing',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: two work orders, one granted to Hugo
      // WHEN: he presses the button on the other, and on a missing one
      // THEN: both answer 404 alike, and no closure is filed
      await expectUnlistedRecordPressAbsent({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
    }
  )
})

// ============================================================================
// A button whose url names its record (APP-TABLES-FIELD-TYPES-BUTTON-025, -026)
//
// Each `$record.<field>` in the url reads the record the button is drawn on, URL-encoded, on the
// grid and on a record page; a field the reader may not read reads as nothing, and an address that
// comes out neither a same-origin path nor an http(s) URL is not followed.
// ============================================================================

/** A case desk whose "Open case" button links to the case's own page. */
const caseDeskApp = {
  name: 'case-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'cases',
      permissions: {
        read: 'authenticated' as const,
        fields: [{ field: 'owner_email', read: ['admin'] }],
      },
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        { id: 2, name: 'owner_email', type: 'email' as const },
        { id: 3, name: 'portal', type: 'url' as const },
        {
          id: 4,
          name: 'open_case',
          type: 'button' as const,
          label: 'Open case',
          action: 'url' as const,
          url: '/cases/$record.id?ref=$record.reference&owner=$record.owner_email',
        },
        {
          id: 5,
          name: 'open_portal',
          type: 'button' as const,
          label: 'Open portal',
          action: 'url' as const,
          url: '$record.portal',
        },
      ],
    },
  ],
  pages: [
    {
      name: 'cases',
      path: '/cases',
      meta: { lang: 'en-GB', title: 'Cases', description: 'Every case' },
      components: [{ type: 'table' as const, dataSource: { table: 'cases' } }],
    },
    {
      name: 'case',
      path: '/cases/:id',
      meta: { lang: 'en-GB', title: 'Case', description: 'One case' },
      dataSource: { table: 'cases', mode: 'single' as const, param: 'id' },
      components: [
        {
          type: 'record-field' as const,
          props: { field: 'reference', 'data-testid': 'reference' },
        },
        {
          type: 'record-field' as const,
          props: { field: 'open_case', 'data-testid': 'open-case' },
        },
        {
          type: 'record-field' as const,
          props: { field: 'open_portal', 'data-testid': 'open-portal' },
        },
      ],
    },
  ],
}

const CASE_ROWS = [
  "INSERT INTO cases (id, reference, owner_email, portal) VALUES (7, 'Dossier Martin & fils', 'claire.martin@example.com', 'javascript:alert(1)')",
  "INSERT INTO cases (id, reference, owner_email, portal) VALUES (8, 'Atelier Durand', 'hugo.durand@example.com', 'https://portal.example.com/durand')",
]

/** APP-TABLES-FIELD-TYPES-BUTTON-025, shared by the @spec and the regression. */
const expectUrlNamesItsRecord = async ({
  page,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
}: Pick<
  QuoteDeskFixtures,
  'page' | 'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedAdmin'
>) => {
  // GIVEN: two cases, listed for an admin who may read every field
  await startServerWithSchema(caseDeskApp)
  await executeQuery(CASE_ROWS)
  await createAuthenticatedAdmin({ email: 'admin@example.com' })
  await page.goto('/cases')

  // WHEN: she presses "Open case" on the row of case 7 in the grid
  const row = page.getByRole('row').filter({ hasText: 'Dossier Martin & fils' })
  await row.getByRole('button', { name: 'Open case' }).click()

  // THEN: the browser opens case 7's page, the reference and the owner encoded
  await page.waitForURL(/\/cases\/7\?/)
  const opened = new URL(page.url())
  expect(opened.pathname).toBe('/cases/7')
  expect(opened.search).toBe('?ref=Dossier%20Martin%20%26%20fils&owner=claire.martin%40example.com')
  await expect(page.getByTestId('reference')).toHaveText('Dossier Martin & fils')

  // WHEN: on the page of case 8 she presses the button the record-field draws
  await page.goto('/cases/8')
  await expect(page.getByTestId('reference')).toHaveText('Atelier Durand')
  await page.getByTestId('open-case').getByRole('button', { name: 'Open case' }).click()

  // THEN: the address names case 8, not the fixed text of the config
  await page.waitForURL(/\/cases\/8\?/)
  expect(new URL(page.url()).search).toBe('?ref=Atelier%20Durand&owner=hugo.durand%40example.com')
  expect(page.url()).not.toContain('$record')
}

/** APP-TABLES-FIELD-TYPES-BUTTON-026, shared by the @spec and the regression. */
const expectUnreadableUrlTokenEmpty = async (
  {
    page,
    startServerWithSchema,
    executeQuery,
    createAuthenticatedMember,
  }: Pick<
    QuoteDeskFixtures,
    'page' | 'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedMember'
  >,
  // The regression boots the desk that also has the edit form, so the step
  // that follows needs no boot of its own.
  app: Parameters<QuoteDeskFixtures['startServerWithSchema']>[0] = caseDeskApp
) => {
  // GIVEN: the same cases, opened by a member who may not read the owner's email
  await startServerWithSchema(app)
  await executeQuery(CASE_ROWS)
  await createAuthenticatedMember({ email: 'member@example.com' })

  // WHEN: she presses "Open case" on case 7's page
  await page.goto('/cases/7')
  await expect(page.getByTestId('reference')).toHaveText('Dossier Martin & fils')
  await page.getByTestId('open-case').getByRole('button', { name: 'Open case' }).click()

  // THEN: the address carries the reference and an empty owner, never the email
  await page.waitForURL(/\/cases\/7\?ref=/)
  expect(new URL(page.url()).search).toBe('?ref=Dossier%20Martin%20%26%20fils&owner=')
  expect(page.url()).not.toContain('claire.martin')
  expect(await page.content()).not.toContain('claire.martin@example.com')
  // AND: the address reaches the page resolved, so the name of the field
  //      she may not read is not carried in a template either
  expect(await page.content()).not.toContain('owner_email')

  // WHEN: she presses "Open portal", whose address comes out as a script URL
  const before = page.url()
  const dialogs: string[] = []
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message())
    void dialog.dismiss()
  })
  await page.getByTestId('open-portal').getByRole('button', { name: 'Open portal' }).click()

  // THEN: nothing is followed and no script runs
  await expect(page.getByTestId('reference')).toHaveText('Dossier Martin & fils')
  expect(page.url()).toBe(before)
  expect(dialogs).toEqual([])

  // WHEN (control): on case 8 the portal is an https address — a token that
  // is the whole url is the address itself, not an encoded piece of one
  await page
    .context()
    .route('https://portal.example.com/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<h1>Durand portal</h1>' })
    )
  await page.goto('/cases/8')
  const [portalTab] = await Promise.all([
    page.context().waitForEvent('page'),
    page.getByTestId('open-portal').getByRole('button', { name: 'Open portal' }).click(),
  ])
  await portalTab.waitForLoadState()

  // THEN: that one is followed, as it is stored. It is on another site, so it
  // opens apart from the app, with no handle on it, and the case stays open
  expect(portalTab.url()).toBe('https://portal.example.com/durand')
  await expect(portalTab.getByRole('heading', { name: 'Durand portal' })).toBeVisible()
  expect(await portalTab.evaluate(() => window.opener === null)).toBe(true)
  expect(new URL(page.url()).pathname).toBe('/cases/8')
  await portalTab.close()
}

/**
 * APP-TABLES-FIELD-TYPES-BUTTON-035. The case desk with an edit form of one
 * case: the form draws the case's "Open portal" button, whose whole address is
 * the record's `portal`.
 */
const caseEditApp = {
  ...caseDeskApp,
  pages: [
    ...caseDeskApp.pages,
    {
      name: 'case-edit',
      path: '/cases/:id/edit',
      meta: { lang: 'en-GB', title: 'Edit case', description: 'One case, edited' },
      components: [
        {
          type: 'form' as const,
          props: { id: 'case-form' },
          action: { type: 'crud' as const, operation: 'update' as const, table: 'cases' },
          dataSource: { table: 'cases', mode: 'single' as const, param: 'id' },
        },
      ],
    },
  ],
}

const CASE_EDIT_ROWS = [
  "INSERT INTO cases (id, reference, owner_email, portal) VALUES (9, 'Cabinet Roux', 'lea.roux@example.com', '/api/tables/cases/records')",
  "INSERT INTO cases (id, reference, owner_email, portal) VALUES (10, 'Maison Leroy', 'paul.leroy@example.com', '/cases?kept=1')",
]

/** The "Open portal" button of the case edit form. */
const formPortalButton = (page: Page) =>
  page.locator('#case-form').getByRole('button', { name: 'Open portal' })

/**
 * APP-TABLES-FIELD-TYPES-BUTTON-035, shared by the @spec and the regression.
 * The regression runs it on the desk the step before it booted, its member
 * still signed in (`boot: false`).
 */
const expectFormUrlButtonFollowsRecordRule = async (
  {
    page,
    startServerWithSchema,
    executeQuery,
    createAuthenticatedMember,
  }: Pick<
    QuoteDeskFixtures,
    'page' | 'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedMember'
  >,
  options: { readonly boot: boolean } = { boot: true }
) => {
  // GIVEN: two cases, one whose portal is an address of the app's API and
  // one whose portal is the list of cases, each opened in its edit form
  if (options.boot) {
    await startServerWithSchema(caseEditApp)
    await createAuthenticatedMember({ email: 'member@example.com' })
  }
  await executeQuery(CASE_EDIT_ROWS)
  const opened: Page[] = []
  const track = (tab: Page) => opened.push(tab)
  page.context().on('page', track)

  // WHEN: she presses "Open portal" in the form of the case holding the API address
  await page.goto('/cases/9/edit')
  await expect(formPortalButton(page)).toBeVisible()
  await formPortalButton(page).click()

  // THEN: nothing is followed: the form stays, and no tab opens
  await expect(page.locator('#case-form')).toBeVisible()
  expect(new URL(page.url()).pathname).toBe('/cases/9/edit')
  expect(opened).toHaveLength(0)

  // WHEN (control): she presses it in the form of the case holding a page
  await page.goto('/cases/10/edit')
  await formPortalButton(page).click()

  // THEN: the same tab is on that page
  await expect(page).toHaveURL(/\/cases\?kept=1$/)
  expect(opened).toHaveLength(0)
  page.context().off('page', track)
}

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-BUTTON: a button whose url names its record', () => {
  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-025: a url button opens its address with each $record.<field> replaced by the URL-encoded value of the record it is pressed on, in the grid and on the record page',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: two cases, listed for an admin who may read every field
      // WHEN: she presses "Open case" in the grid, then on a record page
      // THEN: each opens its own case, the reference and the owner encoded
      await expectUrlNamesItsRecord({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-026: a $record.<field> the reader may not read resolves to nothing, and an address that comes out neither a same-origin path nor an http(s) URL is not followed',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the same cases, opened by a member who may not read the owner's email
      // WHEN: she presses "Open case", then "Open portal" on a script address
      // THEN: the owner reads as nothing, and the script address is not followed
      await expectUnreadableUrlTokenEmpty({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-035: in the edit form of a record, a url button whose whole address is a field of the record goes nowhere when the record holds an address of the app that is neither a page nor a stored file, and follows a page of the app in place',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: two cases, one holding an address of the app's API, one a page
      // WHEN: a member presses "Open portal" in the edit form of each
      // THEN: the API address is not followed, and the page is, in place
      await expectFormUrlButtonFollowsRecordRule({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
      })
    }
  )
})

/**
 * APP-TABLES-FIELD-TYPES-BUTTON-027, shared by the @spec and the regression.
 * Boots SQLite whatever the dialect: a view naming a button field does not
 * boot on PostgreSQL yet.
 */
const expectPublicViewButtonOmitsField = async (
  {
    page,
    startServerWithSchema,
    executeQuery,
  }: Pick<QuoteDeskFixtures, 'page' | 'startServerWithSchema' | 'executeQuery'>,
  options: { readonly freshDatabase?: boolean } = {}
) => {
  // GIVEN: a private case register whose public view serves the reference
  // and the button only, while the button's url also names an internal code
  await startServerWithSchema(
    {
      name: 'case-board',
      auth: { strategies: [{ type: 'emailAndPassword' as const }] },
      tables: [
        {
          id: 1,
          name: 'cases',
          permissions: { read: ['admin', 'member'] },
          fields: [
            { id: 1, name: 'reference', type: 'single-line-text' as const },
            { id: 2, name: 'internal_code', type: 'single-line-text' as const },
            {
              id: 3,
              name: 'open_case',
              type: 'button' as const,
              label: 'Open case',
              action: 'url' as const,
              url: '/follow/$record.id?code=$record.internal_code',
            },
          ],
          views: [
            {
              id: 'public_cases',
              name: 'Public cases',
              fields: ['reference', 'open_case'],
              permissions: { public: true as const },
            },
          ],
        },
      ],
      pages: [
        {
          name: 'board',
          path: '/board',
          meta: { lang: 'en-GB', title: 'Cases', description: 'Open cases' },
          components: [
            {
              type: 'table' as const,
              dataSource: { table: 'cases', view: 'public_cases' },
            },
          ],
        },
      ],
    },
    { ...options, databaseEngine: 'sqlite' }
  )
  await executeQuery(
    "INSERT INTO cases (id, reference, internal_code) VALUES (7, 'Dossier Martin & fils', 'ZX-FRAUD-4471')"
  )

  // WHEN: a visitor with no account opens the board
  await page.goto('/board')
  const row = page.getByRole('row').filter({ hasText: 'Dossier Martin & fils' })
  await expect(row.getByRole('button', { name: 'Open case' })).toBeVisible()

  // THEN: neither the internal code nor the name of its field is in the page
  const html = await page.content()
  expect(html).not.toContain('ZX-FRAUD-4471')
  expect(html).not.toContain('internal_code')

  // WHEN: she presses the button
  await row.getByRole('button', { name: 'Open case' }).click()

  // THEN: the address names the case, and the left-out field reads as nothing
  await page.waitForURL(/\/follow\/7\?/)
  expect(new URL(page.url()).search).toBe('?code=')
}

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-BUTTON: a url button on a public view', () => {
  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-027: on a grid bound to a public view, a url button naming a field the view leaves out resolves it to nothing, and that field name never reaches the page',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a private case register whose public view leaves an internal code out
      // WHEN: a visitor with no account opens the board and presses the button
      // THEN: the code and its field name never reach the page, and read as nothing
      await expectPublicViewButtonOmitsField({ page, startServerWithSchema, executeQuery })
    }
  )
})

/**
 * A shipping desk whose "Ship" button runs an automation that books one
 * carrier label at a time (`concurrency: { limit: 1 }`), each booking taking
 * five seconds. Presses on several orders therefore wait their turn, the
 * third one longer than a request is held open.
 */
const queuedShippingApp = {
  name: 'shipping-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'ship',
          type: 'button' as const,
          label: 'Ship',
          action: 'automation' as const,
          automation: 'book-label',
        },
      ],
    },
  ],
  automations: [
    {
      name: 'book-label',
      trigger: { type: 'manual' as const, requiredRole: 'admin' },
      concurrency: { limit: 1 },
      actions: [
        {
          name: 'book',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            timeout: 30_000,
            code: 'async function execute() { await new Promise((resolve) => setTimeout(resolve, 5000)); return { booked: true } }',
          },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'orders',
      path: '/orders',
      components: [{ type: 'table' as const, dataSource: { table: 'orders' } }],
    },
  ],
}

type QueuedDeskFixtures = Pick<
  ServerFixtures,
  'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedAdmin'
>
type QueuedDeskOptions = { readonly freshDatabase?: boolean }

/** -028: three presses at once, the last answered as accepted, all runs complete. */
const expectQueuedPressesAccepted = async (
  {
    request,
    startServerWithSchema,
    executeQuery,
    createAuthenticatedAdmin,
  }: QueuedDeskFixtures & { readonly request: APIRequestContext },
  dialect: DatabaseDialect = 'postgres',
  options: QueuedDeskOptions = {}
) => {
  // GIVEN: three orders on a desk whose label booking runs one at a time,
  // five seconds each
  await startServerWithSchema(queuedShippingApp, { ...options, databaseEngine: dialect })
  await createAuthenticatedAdmin()
  await executeQuery(
    "INSERT INTO orders (reference) VALUES ('ORD-7101'), ('ORD-7102'), ('ORD-7103')"
  )

  // WHEN: the three Ship buttons are pressed at once
  const presses = await Promise.all(
    [1, 2, 3].map((id) =>
      request.post(`/api/tables/orders/records/${id}/buttons/ship`, { timeout: 30_000 })
    )
  )

  // THEN: every press got an answer: none was cut
  const answers = await Promise.all(
    presses.map(async (press) => ({
      status: press.status(),
      body: (await press.json()) as {
        readonly status: string
        readonly id?: string
        readonly runId?: string
      },
    }))
  )
  // AND: the first booking ended in time and answers as before
  const finished = answers.filter((answer) => answer.status === 200)
  expect(finished.length).toBeGreaterThanOrEqual(1)
  for (const answer of finished) expect(answer.body.status).toBe('completed')
  // AND: the last booking, still waiting or running when the budget ran
  // out, answers that it was accepted, with the run to follow
  const accepted = answers.filter((answer) => answer.status === 202)
  expect(accepted.length).toBeGreaterThanOrEqual(1)
  expect(finished.length + accepted.length).toBe(3)
  for (const answer of accepted) {
    expect(['queued', 'running']).toContain(answer.body.status)
    expect(typeof answer.body.runId).toBe('string')
  }

  // AND: every run completes, the accepted ones included
  await expect
    .poll(
      async () =>
        (await findAutomationRunsByName(executeQuery, 'book-label', dialect)).filter(
          (run) => run.status === 'success' || run.status === 'completed'
        ).length,
      { timeout: 30_000 }
    )
    .toBe(3)
  const runIds = (await findAutomationRunsByName(executeQuery, 'book-label', dialect)).map((run) =>
    String(run.id)
  )
  for (const answer of accepted) expect(runIds).toContain(answer.body.runId)
}

/** -029: a queued press in the grid reads as under way, never as a failure. */
const expectQueuedPressUnderWay = async (
  {
    page,
    startServerWithSchema,
    executeQuery,
    createAuthenticatedAdmin,
  }: QueuedDeskFixtures & { readonly page: Page },
  dialect: DatabaseDialect = 'postgres',
  options: QueuedDeskOptions = {}
) => {
  // GIVEN: the shipping desk listing three orders, opened by its admin
  await startServerWithSchema(queuedShippingApp, { ...options, databaseEngine: dialect })
  await createAuthenticatedAdmin()
  await executeQuery(
    "INSERT INTO orders (reference) VALUES ('ORD-8201'), ('ORD-8202'), ('ORD-8203')"
  )
  await page.goto('/orders')
  const accepted: number[] = []
  page.on('response', (response) => {
    if (response.url().includes('/buttons/ship')) accepted.push(response.status())
  })

  // WHEN: the admin presses Ship on the three orders in quick succession
  const ship = page.getByRole('button', { name: 'Ship' })
  await expect(ship).toHaveCount(3)
  for (let row = 0; row < 3; row++) await ship.nth(row).click()

  // THEN: a press answered as accepted tells her the action is under way
  await expect.poll(() => accepted.includes(202), { timeout: 30_000 }).toBe(true)
  const toaster = page.locator('[data-sonner-toaster]')
  await expect(
    toaster.locator('[data-toast-message]').filter({ hasText: /under way/i })
  ).not.toHaveCount(0)
  // AND: no press reads as a failure to retry, nor as an error at all
  await expect(toaster.getByText('The action could not be run. Try again.')).toHaveCount(0)
  await expect(toaster.locator('[data-toast][data-variant="error"]')).toHaveCount(0)

  // AND: all three bookings complete without a second press
  await expect
    .poll(
      async () =>
        (await findAutomationRunsByName(executeQuery, 'book-label', dialect)).filter(
          (run) => run.status === 'success' || run.status === 'completed'
        ).length,
      { timeout: 30_000 }
    )
    .toBe(3)
}

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-BUTTON: a press whose run waits its turn', () => {
  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-028: a press whose run has not ended within the request budget answers 202 with the run id and its status, a press that ends in time still answers 200, and every run completes',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      test.setTimeout(90_000)
      // GIVEN: three orders on a desk whose label booking runs one at a time
      // WHEN: the three Ship buttons are pressed at once
      // THEN: every press answers, 200 in time or 202 accepted, and every run completes
      await expectQueuedPressesAccepted({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-029: a pressed button whose run waits its turn tells the person the action is under way, never that it could not be run',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      test.setTimeout(90_000)
      // GIVEN: the shipping desk listing three orders, opened by its admin
      // WHEN: she presses Ship on the three orders in quick succession
      // THEN: the accepted press reads as under way, none as a failure, and all complete
      await expectQueuedPressUnderWay({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
      })
    }
  )
})

// ───────────────────────────────────────────────────────────────────────────
// SUB-STORY: a gate on a write-only presence flag (APP-TABLES-FIELD-TYPES-BUTTON-030..031)
//
// An integrations desk whose "Sync now" must not run until the integration's
// API key, a write-only field, is set. The flag `_writeOnly.api_key` exists
// only beside a reader's projection of a record; a button field's, a row
// action's and a record-bound button's conditions are judged by the server on
// the STORED row, which carries no flag, so a condition on it can never hold
// there: the press route would run a "disabled" Sync, and a "visible" button
// would be drawn and then refused. The rule (DEC-1314): such a control
// cannot name a presence flag, and validation says so (-030). What a page
// draws reads the flag through `visibility.record`, and what may run is
// guarded inside the automation, whose record step answers the presser's
// flags beside the mask (-031).
// ───────────────────────────────────────────────────────────────────────────

/** The presence flag every control below names. */
const KEY_FLAG = '_writeOnly.api_key'

/**
 * The integrations desk, with one control carrying `condition` — a button
 * field's, a row action's or a record-bound button's, as `where` says — as
 * JSON for `sovrium validate`.
 */
const integrationsDeskConfig = (
  where:
    | 'button-field-disabledWhen'
    | 'button-field-visibleWhen'
    | 'row-action-disabledWhen'
    | 'row-action-visibleWhen'
    | 'record-button-disabledWhen'
    | 'visibility-record',
  condition: Readonly<Record<string, unknown>>
): string => {
  const [kind, option] = where.split(/-(?=disabledWhen|visibleWhen)/) as [string, string?]
  const buttonField = {
    id: 4,
    name: 'sync_now',
    type: 'button',
    label: 'Sync now',
    action: 'automation',
    automation: 'sync-integration',
    ...(kind === 'button-field' && option !== undefined ? { [option]: condition } : {}),
  }
  const rowAction = {
    label: 'Sync',
    action: { type: 'automation', name: 'sync-integration' },
    ...(kind === 'row-action' && option !== undefined ? { [option]: condition } : {}),
  }
  const recordButton = {
    type: 'button',
    content: 'Sync now',
    action: { type: 'automation', name: 'sync-integration' },
    ...(kind === 'record-button' ? { disabledWhen: condition } : {}),
    ...(kind === 'visibility' ? { visibility: { record: condition } } : {}),
  }
  return JSON.stringify({
    name: 'integrations-desk',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'integrations',
        permissions: { read: 'authenticated', update: ['admin', 'member'] },
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 2, name: 'api_key', type: 'single-line-text', writeOnly: true },
          { id: 3, name: 'status', type: 'single-line-text' },
          buttonField,
        ],
      },
    ],
    automations: [
      {
        name: 'sync-integration',
        trigger: { type: 'manual', requiredRole: 'member' },
        actions: [
          {
            name: 'read',
            type: 'record',
            operator: 'read',
            props: { table: 'integrations', id: '{{trigger.data.input.recordId}}' },
          },
        ],
      },
    ],
    pages: [
      {
        name: 'integrations',
        path: '/integrations',
        meta: { lang: 'en-GB', title: 'Integrations', description: 'Connected services' },
        components: [
          {
            type: 'table',
            dataSource: { table: 'integrations' },
            columns: [
              { field: 'name', label: 'Integration' },
              { type: 'actions', label: 'Actions', actions: [rowAction] },
            ],
          },
        ],
      },
      {
        name: 'integration',
        path: '/integrations/:id',
        meta: { lang: 'en-GB', title: 'Integration', description: 'One connected service' },
        components: [
          {
            type: 'container',
            dataSource: { table: 'integrations', mode: 'single', param: 'id' },
            children: [recordButton],
          },
        ],
      },
    ],
  })
}

/** Validate each config; answer each one's exit code and its whole output, by name. */
async function validateEachConfig(
  configs: Readonly<Record<string, string>>
): Promise<Readonly<Record<string, { readonly exitCode: number; readonly output: string }>>> {
  const entries = Object.entries(configs)
  const paths = await Promise.all(entries.map(([, json]) => createTempConfigFile(json, 'json')))
  try {
    const runs = await Promise.all(paths.map((path) => captureCliCommand('validate', [path])))
    return Object.fromEntries(
      entries.map(([name], index) => [
        name,
        {
          exitCode: runs[index]?.exitCode ?? -1,
          output: `${runs[index]?.stdout ?? ''}\n${runs[index]?.stderr ?? ''}`,
        },
      ])
    )
  } finally {
    await Promise.all(paths.map((path) => cleanupTempConfigFile(path)))
  }
}

/** APP-TABLES-FIELD-TYPES-BUTTON-030, shared by the @spec and the regression. */
const expectPresenceFlagRefusedOnControls = async () => {
  // GIVEN: the desk's "Sync until the key is set" gate, written on each
  // control the server judges on the stored row, and two controls: the same
  // controls on a plain field, and the same gate drawn by visibility.record
  const notSet = { field: KEY_FLAG, eq: false }
  const set = { field: KEY_FLAG, eq: true }
  const plain = { field: 'status', eq: 'paused' }
  const results = await validateEachConfig({
    buttonFieldDisabled: integrationsDeskConfig('button-field-disabledWhen', notSet),
    buttonFieldVisible: integrationsDeskConfig('button-field-visibleWhen', set),
    rowActionDisabled: integrationsDeskConfig('row-action-disabledWhen', notSet),
    rowActionVisible: integrationsDeskConfig('row-action-visibleWhen', set),
    recordButtonDisabled: integrationsDeskConfig('record-button-disabledWhen', notSet),
    plainButtonField: integrationsDeskConfig('button-field-disabledWhen', plain),
    plainRowAction: integrationsDeskConfig('row-action-disabledWhen', plain),
    plainRecordButton: integrationsDeskConfig('record-button-disabledWhen', plain),
    drawnHint: integrationsDeskConfig('visibility-record', set),
  })

  // WHEN: each config is validated
  // THEN: every presence-flag condition on a server-judged control is refused,
  // naming the flag, the option it was written in and visibility.record, the
  // one place a page judges it
  const refused = {
    buttonFieldDisabled: 'disabledWhen',
    buttonFieldVisible: 'visibleWhen',
    rowActionDisabled: 'disabledWhen',
    rowActionVisible: 'visibleWhen',
    recordButtonDisabled: 'disabledWhen',
  } as const
  for (const [name, option] of Object.entries(refused)) {
    const result = results[name]
    expect(result?.exitCode, `${name}: ${result?.output ?? ''}`).not.toBe(0)
    expect(result?.output, name).toContain(KEY_FLAG)
    expect(result?.output, name).toContain(option)
    expect(result?.output, name).toContain('visibility.record')
  }
  // AND: the button field's refusal names the field
  expect(results['buttonFieldDisabled']?.output).toContain('sync_now')

  // AND (CONTROL): the same controls on a plain field validate, and so does
  // the flag in visibility.record — the refusals are about the flag alone
  for (const name of ['plainButtonField', 'plainRowAction', 'plainRecordButton', 'drawnHint']) {
    expect(results[name]?.exitCode, `${name}: ${results[name]?.output ?? ''}`).toBe(0)
  }
}

/** Stripe's key is stored, Mailjet's is not. */
const INTEGRATION_ROWS = [
  "INSERT INTO integrations (id, name, api_key) VALUES (1, 'Stripe', 'stripe-demo-key')",
  "INSERT INTO integrations (id, name) VALUES (2, 'Mailjet')",
]

/**
 * The desk running: a "Sync now" button field whose automation reads the
 * pressed record and stops unless its presence flag says the key is set. The
 * key is readable by admins alone, so a member presses with no flag for it.
 */
const guardedSyncApp = {
  name: 'integrations-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'sync_requests',
      fields: [{ id: 1, name: 'integration', type: 'single-line-text' as const }],
    },
    {
      id: 2,
      name: 'integrations',
      permissions: {
        read: 'authenticated' as const,
        update: ['admin', 'member'],
        fields: [{ field: 'api_key', read: ['admin'] }],
      },
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'api_key', type: 'single-line-text' as const, writeOnly: true },
        {
          id: 3,
          name: 'sync_now',
          type: 'button' as const,
          label: 'Sync now',
          action: 'automation' as const,
          automation: 'sync-integration',
        },
      ],
    },
  ],
  automations: [
    {
      name: 'sync-integration',
      trigger: { type: 'manual' as const, requiredRole: 'member' },
      actions: [
        {
          name: 'read',
          type: 'record' as const,
          operator: 'read' as const,
          props: { table: 'integrations', id: '{{trigger.data.input.recordId}}' },
        },
        {
          name: 'keySet',
          type: 'filter' as const,
          operator: 'continue' as const,
          props: {
            condition: {
              conditions: [
                {
                  field: '{{read.record._writeOnly.api_key}}',
                  operator: 'equals' as const,
                  value: 'true',
                },
              ],
            },
            onFalse: 'stop' as const,
          },
        },
        {
          name: 'request',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'sync_requests', data: { integration: '{{read.record.name}}' } },
        },
      ],
    },
  ],
}

const syncedIntegrations = async (
  executeQuery: ServerFixtures['executeQuery']
): Promise<readonly string[]> => {
  const result = await executeQuery('SELECT integration FROM sync_requests ORDER BY id')
  return (result.rows ?? []).map((row: { integration: string }) => row.integration)
}

/** APP-TABLES-FIELD-TYPES-BUTTON-031, shared by the @spec and the regression. */
const expectAutomationGuardsOnPresence = async ({
  page,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signOut,
}: Pick<
  DisabledButtonFixtures,
  | 'page'
  | 'startServerWithSchema'
  | 'executeQuery'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'signOut'
>) => {
  // GIVEN: the desk, Stripe's key stored and Mailjet's not, an admin signed in
  await startServerWithSchema(guardedSyncApp)
  await executeQuery(INTEGRATION_ROWS)
  await createAuthenticatedAdmin({ email: 'ines@desk.example' })

  // WHEN: the admin presses Sync now on Mailjet, which has no key
  const mailjet = await page.request.post('/api/tables/integrations/records/2/buttons/sync_now')
  expect(mailjet.status(), await mailjet.text()).toBe(200)

  // THEN: the run stopped at its guard: nothing was synced
  expect(await syncedIntegrations(executeQuery)).toEqual([])

  // WHEN (CONTROL): she presses it on Stripe, whose key is stored
  const stripe = await page.request.post('/api/tables/integrations/records/1/buttons/sync_now')
  expect(stripe.status(), await stripe.text()).toBe(200)

  // THEN: the guard read her flag and let the sync through
  expect(await syncedIntegrations(executeQuery)).toEqual(['Stripe'])

  // WHEN: a member, whom the key's read rule leaves out, presses it on Stripe
  await signOut()
  await createAuthenticatedMember({ email: 'tomas@desk.example' })
  const asMember = await page.request.post('/api/tables/integrations/records/1/buttons/sync_now')
  expect(asMember.status(), await asMember.text()).toBe(200)

  // THEN: she holds no flag for the key, so the guard stops her run though the
  // key is stored: a gate on a flag she was not given fails closed
  expect(await syncedIntegrations(executeQuery)).toEqual(['Stripe'])
}

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-BUTTON: a gate on a write-only presence flag', () => {
  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-030: a presence flag in a button field’s, a row action’s or a record-bound button’s visibleWhen or disabledWhen is refused at validation, naming the flag and visibility.record, while the flag in visibility.record validates',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: the desk's "Sync until the key is set" gate on each server-judged control
      // WHEN: each config is validated
      // THEN: each is refused, and the controls on a plain field and the drawn hint validate
      await expectPresenceFlagRefusedOnControls()
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-031: an automation started by a button guards on the presser’s presence flag: a record with no key, or a presser the key’s read rule leaves out, stops before the action',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: Stripe with its key stored, Mailjet without, and the guarded sync
      // WHEN: an admin presses Sync on each, then a member on Stripe
      // THEN: only the admin's press on Stripe syncs
      await expectAutomationGuardsOnPresence({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signOut,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-032: a condition on a write-only field’s own value in a button field’s, a row action’s or a record-bound button’s visibleWhen or disabledWhen is refused at validate and at start, naming the control, the option and the field and pointing at visibility.record and an automation guard',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the desk's "Sync until the key is set" gate written on the API
      //        key's own value, on each control the server judges on the stored
      //        row, and the same controls on a plain field (the control)
      const keyMissing = { field: 'api_key', isEmpty: true }
      const keyStored = { field: 'api_key', isNotEmpty: true }
      const plain = { field: 'status', eq: 'paused' }
      const results = await validateEachConfig({
        buttonFieldDisabled: integrationsDeskConfig('button-field-disabledWhen', keyMissing),
        buttonFieldVisible: integrationsDeskConfig('button-field-visibleWhen', keyStored),
        rowActionDisabled: integrationsDeskConfig('row-action-disabledWhen', keyMissing),
        rowActionVisible: integrationsDeskConfig('row-action-visibleWhen', keyStored),
        recordButtonDisabled: integrationsDeskConfig('record-button-disabledWhen', keyMissing),
        plainButtonField: integrationsDeskConfig('button-field-disabledWhen', plain),
        plainRowAction: integrationsDeskConfig('row-action-disabledWhen', plain),
        plainRecordButton: integrationsDeskConfig('record-button-disabledWhen', plain),
      })

      // WHEN: each config is validated
      // THEN: each is refused
      const refused = {
        buttonFieldDisabled: { option: 'disabledWhen', control: 'sync_now' },
        buttonFieldVisible: { option: 'visibleWhen', control: 'sync_now' },
        rowActionDisabled: { option: 'disabledWhen', control: 'pages[0]' },
        rowActionVisible: { option: 'visibleWhen', control: 'pages[0]' },
        recordButtonDisabled: { option: 'disabledWhen', control: 'pages[1]' },
      } as const
      for (const [name, { option, control }] of Object.entries(refused)) {
        const output = results[name]?.output ?? ''
        expect(results[name]?.exitCode, `${name}: ${output}`).not.toBe(0)

        // AND: one refusal line names the control, the option and the field,
        //      and points at the two roads, with no warning left over
        const lines = output
          .split('\n')
          .filter((line) => line.includes('reads write-only field "api_key"'))
        expect(lines, `${name}: ${output}`).toHaveLength(1)
        expect(lines[0], name).toContain(option)
        expect(lines[0], name).toContain(control)
        expect(lines[0], name).toContain('visibility.record')
        expect(lines[0], name).toMatch(/automation/i)
        expect(lines[0], name).not.toMatch(/^Warning:|deprecated/i)
      }

      // AND (CONTROL): the same controls on a plain field validate with nothing
      // to say about a write-only field
      for (const name of ['plainButtonField', 'plainRowAction', 'plainRecordButton']) {
        expect(results[name]?.exitCode, `${name}: ${results[name]?.output ?? ''}`).toBe(0)
        expect(results[name]?.output, name).not.toContain('write-only')
      }

      // WHEN: the desk gating its button field on the key's own value is started
      // THEN: the start is refused with the same sentence
      await expect(
        startServerWithSchema(
          JSON.parse(integrationsDeskConfig('button-field-disabledWhen', keyMissing))
        )
      ).rejects.toThrow(/reads write-only field "api_key"[\s\S]*visibility\.record/)

      // AND (CONTROL): the same gate drawn with visibility.record on the
      //      presence flag starts
      await startServerWithSchema(
        JSON.parse(integrationsDeskConfig('visibility-record', { field: KEY_FLAG, eq: true }))
      )
    }
  )
})

// ============================================================================
// A button judged on a ticked box (APP-TABLES-FIELD-TYPES-BUTTON-036)
//
// One engine stores a ticked box as true and the other as 1. The grid compares
// a condition with the box as it reads it; the press must do the same, or the
// button is drawn on the record and answers that it does not exist.
// ============================================================================

const readerLettersApp = {
  name: 'reader-letters',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'print_requests',
      fields: [{ id: 1, name: 'letter', type: 'single-line-text' }],
    },
    {
      id: 2,
      name: 'letters',
      permissions: { read: 'authenticated', update: 'authenticated' },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'approved', type: 'checkbox', default: false },
        { id: 3, name: 'printed', type: 'checkbox', default: false },
        {
          id: 4,
          name: 'print',
          type: 'button',
          label: 'Print it',
          action: 'automation',
          automation: 'print-letter',
          visibleWhen: { field: 'approved', eq: true },
          disabledWhen: { field: 'printed', eq: true },
          disabledReason: 'This letter is already printed.',
        },
      ],
    },
  ],
  automations: [
    {
      name: 'print-letter',
      trigger: { type: 'manual', requiredRole: 'member' },
      actions: [
        {
          name: 'request',
          type: 'record',
          operator: 'create',
          props: { table: 'print_requests', data: { letter: 'requested' } },
        },
      ],
    },
  ],
} as const

/** APP-TABLES-FIELD-TYPES-BUTTON-036 on one engine, shared by the @spec and the regression. */
async function expectTickedBoxJudged({
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedMember,
  dialect,
}: Pick<
  QuoteDeskFixtures,
  'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedMember'
> & { readonly request: APIRequestContext; readonly dialect: 'sqlite' | 'postgres' }) {
  // GIVEN: a letter approved, one approved and printed, and one not approved
  await startServerWithSchema(readerLettersApp, {
    databaseEngine: dialect,
    freshDatabase: true,
  })
  await executeQuery(
    `INSERT INTO letters (id, title, approved, printed) VALUES
      (1, 'Thank you for the bench', true, false),
      (2, 'About the evening bus', true, true),
      (3, 'A letter without a name', false, false)`
  )
  await createAuthenticatedMember({ email: 'editor@gazette.example' })

  // WHEN: the editor presses the button of the approved letter
  const approved = await request.post('/api/tables/letters/records/1/buttons/print')
  // THEN: it runs
  expect(approved.status(), `${dialect}: ${await approved.text()}`).toBe(200)

  // WHEN: she presses it on the letter already printed
  const printed = await request.post('/api/tables/letters/records/2/buttons/print')
  // THEN: it is refused with its reason, not as a button that does not exist
  expect(printed.status(), dialect).toBe(409)
  expect((await printed.json()).message, dialect).toBe('This letter is already printed.')

  // WHEN: she presses it on the letter nobody approved
  const waiting = await request.post('/api/tables/letters/records/3/buttons/print')
  // THEN: it answers as an absent button, and one letter was printed in all
  expect(waiting.status(), dialect).toBe(404)
  const { rows } = await executeQuery('SELECT letter FROM print_requests')
  expect(rows, dialect).toHaveLength(1)
}

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-BUTTON: a button judged on a ticked box', () => {
  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-036: a button shown or disabled by a checkbox field answers a press as the grid draws it, on SQLite and on PostgreSQL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: a letter approved, one approved and printed, and one not approved
        // WHEN: the editor presses the button of each
        // THEN: it runs, is refused with its reason, and answers as an absent button
        await expectTickedBoxJudged({
          ...{ request, startServerWithSchema, executeQuery, createAuthenticatedMember },
          dialect,
        })
      }
    }
  )
})

// ============================================================================
// A button read in the page's language (APP-TABLES-FIELD-TYPES-BUTTON-037)
//
// A button field's label can be a `$t:` key. The grid draws its words in the
// language of the page; the button a `record-field` draws on a record's own
// page must read the same.
// ============================================================================

/** A gardener's letters, sent or paused from the list and from the letter's own page. */
const gardenLettersApp = {
  name: 'garden-letters',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
    translations: {
      en: { 'action.pause': 'Pause the letters', 'pause.done': 'They are already paused.' },
      fr: { 'action.pause': 'Suspendre les courriers', 'pause.done': 'Ils sont déjà suspendus.' },
    },
  },
  tables: [
    {
      id: 1,
      name: 'letters',
      permissions: { read: 'authenticated', update: 'authenticated' },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'stage', type: 'single-select', options: ['Running', 'Paused'] },
        {
          id: 3,
          name: 'pause',
          type: 'button',
          label: '$t:action.pause',
          action: 'url',
          url: '/letters',
          disabledWhen: { field: 'stage', eq: 'Paused' },
          disabledReason: '$t:pause.done',
        },
      ],
    },
  ],
  pages: [
    {
      name: 'letters',
      path: '/letters',
      meta: { title: 'Letters', description: 'Letters to the garden owners' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'letters', mode: 'list' },
          columns: [{ field: 'title' }, { field: 'pause' }],
        },
      ],
    },
    {
      name: 'letter',
      path: '/letters/:id',
      meta: { title: 'Letter', description: 'One letter' },
      dataSource: { table: 'letters', mode: 'single', param: 'id' },
      components: [
        { type: 'record-field', props: { field: 'title', 'data-testid': 'title' } },
        { type: 'record-field', props: { field: 'pause', 'data-testid': 'pause' } },
      ],
    },
  ],
} as const

/** APP-TABLES-FIELD-TYPES-BUTTON-037, shared by the @spec and the regression. */
const expectRecordButtonReadsPageLanguage = async ({
  page,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedMember,
}: Pick<
  DisabledButtonFixtures,
  'page' | 'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedMember'
>) => {
  // GIVEN: two letters, one running and one paused, in an app read in English and in French
  await startServerWithSchema(gardenLettersApp)
  await executeQuery(
    `INSERT INTO letters (id, title, stage) VALUES
      (1, 'Spring pruning', 'Running'),
      (2, 'Autumn planting', 'Paused')`
  )
  await createAuthenticatedMember({ email: 'lise@garden.example' })

  for (const { lang, label, reason } of [
    { lang: 'en', label: 'Pause the letters', reason: 'They are already paused.' },
    { lang: 'fr', label: 'Suspendre les courriers', reason: 'Ils sont déjà suspendus.' },
  ]) {
    // WHEN: Lise opens the list in that language
    await page.goto(`/${lang}/letters`)
    // THEN (CONTROL): each row's button reads its words
    await expect(page.getByRole('button', { name: label, exact: true })).toHaveCount(2)

    // WHEN: she opens the running letter
    await page.goto(`/${lang}/letters/1`)
    await expect(page.getByTestId('title')).toHaveText('Spring pruning')
    // THEN: its button reads the same words, and no key
    await expect(page.getByTestId('pause').getByRole('button')).toHaveAccessibleName(label)
    await expect(page.getByTestId('pause')).not.toContainText('$t:')

    // WHEN: she opens the paused one
    await page.goto(`/${lang}/letters/2`)
    await expect(page.getByTestId('title')).toHaveText('Autumn planting')
    // THEN: its button reads the same words and gives its reason in that language
    const paused = page.getByTestId('pause').getByRole('button')
    await expect(paused).toHaveAccessibleName(label)
    await expect(paused).toHaveAccessibleDescription(reason)
  }
}

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-BUTTON: a button read in the language of the page', () => {
  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-037: the button a record page draws for a button field reads its label in the language of the page, as the grid does',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a running and a paused letter, in an app read in English and in French
      // WHEN: a member opens the list, then each letter's own page, in each language
      // THEN: every button reads its label, and the paused one its reason, in that language
      await expectRecordButtonReadsPageLanguage({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
      })
    }
  )
})

// ============================================================================
// A button field in a record's sheet (APP-TABLES-FIELD-TYPES-BUTTON-033, -034)
//
// The grid draws a button field as a button named by its `label`. The sheet a row opens draws it as
// the grid does, and the create sheet leaves it out: there is no record yet for it to act on.
// ============================================================================

/** A bakery's deals, each with a "Mark won" button and an "Open brief" link. */
const bakeryDealsApp = {
  name: 'bakery-deals',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'won_log',
      fields: [{ id: 1, name: 'note', type: 'single-line-text' as const }],
    },
    {
      id: 2,
      name: 'deals',
      label: 'Deal',
      labelPlural: 'Deals',
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
      },
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, label: 'Deal', required: true },
        {
          id: 2,
          name: 'mark_won',
          type: 'button' as const,
          label: 'Mark won',
          action: 'automation' as const,
          automation: 'mark-deal-won',
        },
        {
          id: 3,
          name: 'open_brief',
          type: 'button' as const,
          label: 'Open brief',
          action: 'url' as const,
          url: '/briefs?deal=$record.name',
        },
      ],
    },
  ],
  automations: [
    {
      name: 'mark-deal-won',
      trigger: { type: 'manual' as const, requiredRole: 'admin' },
      actions: [
        {
          name: 'log',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'won_log', data: { note: 'Le Verger — shelf range won' } },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'deals',
      path: '/deals',
      meta: { lang: 'en-GB', title: 'Deals', description: 'Every deal' },
      components: [
        {
          type: 'button' as const,
          content: 'New deal',
          action: { action: 'openSheet' as const, component: 'deal-sheet' },
        },
        {
          type: 'table' as const,
          props: { 'aria-label': 'Deals' },
          dataSource: { table: 'deals' },
          columns: [{ field: 'name', label: 'Deal' }],
          onRowClick: { action: 'openSheet' as const, component: 'deal-sheet' },
        },
        { type: 'sheet' as const, id: 'deal-sheet', dataSource: { table: 'deals' } },
      ],
    },
  ],
}

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-BUTTON: a button field in a record sheet', () => {
  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-033: the sheet a row opens draws each button field as a button named by its label, never by its field name, and pressing it acts on that record as in the grid',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the bakery's deals, one of them on file, listed for an admin
      await startServerWithSchema(bakeryDealsApp)
      await executeQuery("INSERT INTO deals (id, name) VALUES (5, 'Le Verger — shelf range')")
      await createAuthenticatedAdmin({ email: 'camille@fernhill.example' })
      await page.goto('/deals')

      // WHEN: she opens the deal from its row
      await page.getByRole('row').filter({ hasText: 'Le Verger — shelf range' }).click()
      const sheet = page.getByRole('dialog')
      await expect(sheet).toBeVisible()

      // THEN: the sheet draws "Mark won" and "Open brief" as buttons, and no
      //       label reads a field's machine name
      await expect(sheet.getByRole('button', { name: 'Mark won' })).toBeVisible()
      await expect(sheet.getByRole('button', { name: 'Open brief' })).toBeVisible()
      await expect(sheet.getByText('mark_won', { exact: true })).toHaveCount(0)
      await expect(sheet.getByText('open_brief', { exact: true })).toHaveCount(0)

      // WHEN: she presses "Mark won"
      await sheet.getByRole('button', { name: 'Mark won' }).click()

      // THEN: the automation runs once, on this deal
      await expect
        .poll(async () => Number((await executeQuery('SELECT COUNT(*) AS n FROM won_log')).n))
        .toBe(1)

      // WHEN: she presses "Open brief"
      await sheet.getByRole('button', { name: 'Open brief' }).click()

      // THEN: the browser opens the brief of this deal, its name encoded
      await page.waitForURL(/\/briefs\?deal=/)
      expect(new URL(page.url()).searchParams.get('deal')).toBe('Le Verger — shelf range')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-BUTTON-034: the sheet that creates a record draws no button field, neither a control nor a label, and the record is created without it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the bakery's deals page, for an admin
      await startServerWithSchema(bakeryDealsApp)
      await createAuthenticatedAdmin({ email: 'camille@fernhill.example' })
      await page.goto('/deals')

      // WHEN: she presses "New deal"
      await page.getByRole('button', { name: 'New deal' }).click()
      const sheet = page.getByRole('dialog')
      await expect(sheet.getByRole('textbox', { name: /^Deal/ })).toBeVisible()

      // THEN: neither button field is drawn, by its label or by its name
      await expect(sheet.getByRole('button', { name: 'Mark won' })).toHaveCount(0)
      await expect(sheet.getByRole('button', { name: 'Open brief' })).toHaveCount(0)
      await expect(sheet.getByText(/mark_won|open_brief/)).toHaveCount(0)
      await expect(sheet.locator('[name="mark_won"], [name="open_brief"]')).toHaveCount(0)

      // WHEN: she names the deal and saves it
      await sheet.getByRole('textbox', { name: /^Deal/ }).fill('Larch Street — winter loaf')
      const [created] = await Promise.all([
        page.waitForResponse(
          (r) =>
            r.request().method() === 'POST' &&
            new URL(r.url()).pathname === '/api/tables/deals/records'
        ),
        sheet.getByRole('button', { name: 'Save' }).click(),
      ])

      // THEN: the deal is created, and no button field rode in the request
      expect(created.status()).toBe(201)
      expect(created.request().postData() ?? '').not.toMatch(/mark_won|open_brief/)
      const stored = await executeQuery(
        "SELECT COUNT(*) AS n FROM deals WHERE name = 'Larch Street — winter loaf'"
      )
      expect(Number(stored.n)).toBe(1)
    }
  )
})
