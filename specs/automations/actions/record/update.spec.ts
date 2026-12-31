/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as playwrightRequest } from '@playwright/test'
import { test, expect } from '@/specs/fixtures'
import {
  getLatestRunByName,
  latestRunIdOf,
  respondWithStepOutput,
} from '@/specs/fixtures/automations'
import type { ServerFixtures } from '@/specs/fixtures'
import type { APIRequestContext, APIResponse } from '@playwright/test'

/**
 * E2E Tests for Record Update Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-RECORD-UPDATE
 *
 * The `RUN-AS-*` @spec test covers the cross-cutting `runAs` action-ownership option (DEC-049; AC
 * in update.md, capability narrative in record/index.md § Cross-Cutting Capabilities).
 * `record.ts` resolves the actor as `props['runAs'] === 'triggering-user' && automation.userId ?
 * automation.userId : SYSTEM_USER_ID`.
 */

// A tickets table tracking the last writer via an `updated-by` authorship column.
// Its value proves WHICH actor a record/update attributes the update to.
const runAsUpdatedByTable = {
  id: 1,
  name: 'tickets',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const },
    { id: 2, name: 'status', type: 'single-line-text' as const },
    { id: 3, name: 'updated_by', type: 'updated-by' as const },
  ],
}

// ── A catalogue refreshed by its supplier's webhook (UPDATE-010) ──────────

/** The supplier's description once stored: handler and script address dropped, the link's `rel` added. */
const CLEANED_KETTLE_DESCRIPTION =
  '<p>Stainless kettle, <a rel="noopener noreferrer nofollow">datasheet</a>.</p>'

const CATALOGUE_REFRESH_APP = {
  name: 'catalogue',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'products',
      fields: [
        { id: 1, name: 'sku', type: 'single-line-text' as const },
        { id: 2, name: 'description', type: 'rich-text' as const },
        { id: 3, name: 'datasheet', type: 'url' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'refresh-product',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'refresh',
          type: 'record' as const,
          operator: 'update' as const,
          props: {
            table: 'products',
            filter: {
              conditions: [
                {
                  field: 'sku',
                  operator: 'equals' as const,
                  value: '{{trigger.data.body.sku}}',
                },
              ],
            },
            data: {
              description: '{{trigger.data.body.description}}',
              datasheet: '{{trigger.data.body.datasheet}}',
            },
          },
        },
      ],
    },
  ],
}

const runAsAuthConfig = {
  strategies: [{ type: 'emailAndPassword' as const }] as const,
  apiKeys: true,
}

/**
 * How a script names itself to a public webhook: with an API key and no session
 * cookie. A public webhook takes its caller from a key alone; a session cookie
 * never names the caller of a webhook that does not ask for one, so a page on
 * another site cannot run an automation as the signed-in visitor. Mints a key
 * as the user whose session `request` holds, then returns a poster that calls
 * from a fresh, cookie-free context with that key.
 */
const keyHolderCaller = async (
  request: APIRequestContext
): Promise<
  (path: string, options: { readonly data: Record<string, unknown> }) => Promise<APIResponse>
> => {
  const minted = await request.post('/api/auth/api-key/create', {
    data: { name: 'runAs webhook caller' },
  })
  expect(minted.status()).toBe(200)
  const { key } = (await minted.json()) as { readonly key: string }
  const caller = await playwrightRequest.newContext({ baseURL: new URL(minted.url()).origin })
  return (path, { data }) => caller.post(path, { headers: { 'x-api-key': key }, data })
}

/**
 * A deals pipeline whose webhook runs one declarative `record/update` step
 * with the props given (APP-AUTOMATION-ACTION-RECORD-UPDATE-008..009).
 */
const dealClosingApp = (props: Readonly<Record<string, unknown>>) => ({
  name: 'sales-pipeline',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'deals',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'stage', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'close-deal',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [{ name: 'closeDeal', type: 'record' as const, operator: 'update' as const, props }],
    },
  ],
})

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-UPDATE: Record Update Action', () => {
  test(
    'APP-AUTOMATION-ACTION-RECORD-UPDATE-001: Record action supports the update operator',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: A table with an existing contact and an automation that updates by filter
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'status', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'update-contact',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'updateRecord',
                type: 'record',
                operator: 'update',
                props: {
                  table: 'contacts',
                  filter: {
                    conditions: [
                      { field: 'name', operator: 'equals', value: '{{trigger.data.name}}' },
                    ],
                  },
                  data: { status: '{{trigger.data.newStatus}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // Create target contact + a second contact that must remain untouched
      await request.post('/api/tables/contacts/records', {
        data: { fields: { name: 'Alice', status: 'pending' } },
      })
      await request.post('/api/tables/contacts/records', {
        data: { fields: { name: 'Bob', status: 'pending' } },
      })

      // Capture immutable identity of Alice BEFORE the trigger
      const before = await executeQuery(`SELECT id, created_at FROM contacts WHERE name = $1`, [
        'Alice',
      ])
      expect(before.rows).toHaveLength(1)
      const aliceIdBefore = before.rows[0].id

      // WHEN: The automation updates Alice's status
      const response = await request.post('/api/automations/update-contact/webhook', {
        data: { name: 'Alice', newStatus: 'active' },
      })

      // THEN: Alice's row is mutated IN PLACE (same id), untargeted rows untouched.
      // Why: a broken "delete + re-insert" impostor would satisfy "row exists with new
      // status" but change the id — asserting id stability catches that class of bug.
      expect(response.status()).toBe(200)

      const after = await executeQuery(`SELECT id, status FROM contacts WHERE name = $1`, ['Alice'])
      expect(after.rows).toHaveLength(1)
      expect(after.rows[0].id).toBe(aliceIdBefore)
      expect(after.rows[0].status).toBe('active')

      // Bob must be untouched
      const bob = await executeQuery(`SELECT status FROM contacts WHERE name = $1`, ['Bob'])
      expect(bob.rows[0].status).toBe('pending')

      // Exactly 2 rows total — no accidental insert
      const count = await executeQuery(`SELECT COUNT(*)::int AS c FROM contacts`)
      expect(count.rows[0].c).toBe(2)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-UPDATE-002: update operator requires data and (filter or id)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: An update action without `data` is configured
      // THEN: Schema validation rejects at startup. Same contract as the
      // REGRESSION step — failing at decode time means a misconfigured
      // automation never gets a webhook handler mounted, so a partial
      // write is impossible by construction.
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
              name: 'update-no-data',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'updateRecord',
                  type: 'record',
                  operator: 'update',
                  props: {
                    table: 'contacts',
                    filter: {
                      conditions: [{ field: 'name', operator: 'equals', value: 'test' }],
                    },
                  },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow()
    }
  )

  // ── runAs: action-ownership attribution (DEC-049) ──
  test(
    'APP-AUTOMATION-ACTION-RECORD-RUN-AS-005: record/update with runAs=triggering-user stamps updated-by with the user who triggered the automation',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a tickets table tracking `updated_by` and an automation whose
      // record/update action opts into runAs: 'triggering-user'.
      await startServerWithSchema({
        name: 'runas-update-app',
        auth: runAsAuthConfig,
        tables: [runAsUpdatedByTable],
        automations: [
          {
            name: 'escalate-ticket',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'updateTicket',
                type: 'record',
                operator: 'update',
                props: {
                  table: 'tickets',
                  filter: {
                    conditions: [
                      { field: 'title', operator: 'equals', value: '{{trigger.data.title}}' },
                    ],
                  },
                  data: { status: '{{trigger.data.status}}' },
                  runAs: 'triggering-user',
                },
              },
            ],
          },
        ],
      } as never)

      // Seed the row as user A (the ORIGINAL author). The records-API create stamps
      // updated_by = A.id, so the pre-trigger updated-by is A — a DIFFERENT actor
      // from the user who will trigger the automation.
      const seeder = await createAuthenticatedAdmin({
        email: 'seeder@example.com',
        password: 'SecurePass123!',
        name: 'Seeder',
      })
      const created = await request.post('/api/tables/tickets/records', {
        data: { fields: { title: 'Outage', status: 'open' } },
      })
      expect(created.status()).toBe(201)
      const before = await executeQuery(`SELECT updated_by FROM tickets WHERE title = 'Outage'`)
      expect(before.updated_by).toBe(seeder.user.id)

      // A SECOND admin (B) becomes the caller: she signs in and calls with her own
      // API key, so the webhook carries B as the triggering user. A session cookie
      // alone would name nobody on this public webhook.
      const trigger = await createAuthenticatedAdmin({
        email: 'escalator@example.com',
        password: 'SecurePass123!',
        name: 'Escalator',
      })
      const callAsEscalator = await keyHolderCaller(request)

      // WHEN: admin B triggers the update with her key
      const response = await callAsEscalator('/api/automations/escalate-ticket/webhook', {
        data: { title: 'Outage', status: 'escalated' },
      })
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.status).not.toBe('failed')

      // THEN: the row is updated in place AND updated_by is re-stamped with the TRIGGERING USER
      // (B) — neither the original author A nor the system actor.
      const after = await executeQuery(
        `SELECT status, updated_by FROM tickets WHERE title = 'Outage'`
      )
      expect(after.status).toBe('escalated')
      expect(after.updated_by).toBe(trigger.user.id)
      expect(after.updated_by).not.toBe(seeder.user.id)
      expect(after.updated_by).not.toBe('system')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-UPDATE-003: an update called from code with neither an id nor a filter fails the step and changes no row',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a deals pipeline whose code step calls the native update action
      // but forgets to say which deal — no `id`, no `filter`. The declarative
      // step cannot be written that way (its schema requires an id or a
      // filter), so the code call is the only road to the case
      await startServerWithSchema({
        name: 'sales-pipeline',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'deals',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'stage', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'close-deal',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'closeDeal',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: "async function execute(context: CodeContext) { await context.actions.record.update({ table: 'deals', data: { stage: 'Won' } }); return { done: true } }",
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      await executeQuery(
        `INSERT INTO deals (title, stage) VALUES ('Acme renewal', 'Proposal'), ('Globex pilot', 'Discovery')`
      )

      // WHEN: the automation runs
      const response = await request.post('/api/automations/close-deal/webhook', { data: {} })
      // A failed run answers 500, as every webhook run that fails without a
      // configured response status does
      expect(response.status()).toBe(500)
      const body = (await response.json()) as { readonly status?: string; readonly id?: string }

      // THEN: the run failed instead of reporting a success that wrote nothing
      expect(body.status).toBe('failed')
      const detail = await request.get(`/api/automations/runs/${String(body.id)}`)
      expect(detail.status()).toBe(200)
      const run = (await detail.json()) as { readonly error?: string | null }
      // AND: the error names what was missing
      expect(run.error ?? '').toMatch(/id.*filter|filter.*id/i)

      // AND: no deal changed stage
      const stages = await executeQuery(`SELECT title, stage FROM deals ORDER BY title`)
      expect(stages.rows).toEqual([
        { title: 'Acme renewal', stage: 'Proposal' },
        { title: 'Globex pilot', stage: 'Discovery' },
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-UPDATE-004: a later step reads how many rows the update changed and their ids',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an automation that marks every open deal of an account as lost,
      // then answers with what the update step reports
      await startServerWithSchema({
        name: 'sales-pipeline',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'deals',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'account', type: 'single-line-text' },
              { id: 3, name: 'stage', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'lose-account-deals',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'loseDeals',
                type: 'record',
                operator: 'update',
                props: {
                  table: 'deals',
                  filter: {
                    conditions: [
                      { field: 'account', operator: 'equals', value: '{{trigger.data.account}}' },
                    ],
                  },
                  data: { stage: 'Lost' },
                },
              },
              respondWithStepOutput({ updated: '{{steps.loseDeals.updated}}' }),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const seeded = await executeQuery(
        `INSERT INTO deals (title, account, stage) VALUES ('Acme renewal', 'Acme', 'Proposal'), ('Acme expansion', 'Acme', 'Discovery'), ('Globex pilot', 'Globex', 'Discovery') RETURNING id, account`
      )
      const acmeIds = seeded.rows
        .filter((row: { account: string }) => row.account === 'Acme')
        .map((row: { id: number | string }) => String(row.id))

      // WHEN: the automation runs for Acme
      const response = await request.post('/api/automations/lose-account-deals/webhook', {
        data: { account: 'Acme' },
      })

      // THEN: a later step read the number of deals the update changed
      expect(response.status()).toBe(200)
      const body = (await response.json()) as { readonly output?: { readonly updated?: unknown } }
      expect(Number(body.output?.updated)).toBe(2)

      // AND: the update step's recorded output lists the two Acme deals
      const runId = await latestRunIdOf(request, 'lose-account-deals')
      const detail = await request.get(`/api/automations/runs/${runId}`)
      expect(detail.status()).toBe(200)
      const run = (await detail.json()) as {
        readonly steps: readonly { readonly actionName?: string; readonly output?: unknown }[]
      }
      const updateOutput = run.steps[0]?.output as { readonly ids?: readonly unknown[] } | undefined
      expect([...(updateOutput?.ids ?? [])].map(String).sort()).toEqual([...acmeIds].sort())

      // AND: the Globex deal was not touched
      const globex = await executeQuery(`SELECT stage FROM deals WHERE account = 'Globex'`)
      expect(globex.rows[0]?.stage).toBe('Discovery')
    }
  )

  // ==========================================================================
  // An empty template value clears a typed column (-006, -007)
  //
  // A record step's `data` is written from templates, and a template naming a value the trigger
  // did not carry resolves to the empty string. Written as is, "" would be 0 in an integer column
  // — a reading nobody took — and would fail the foreign key of a relationship column, and with
  // it the whole step. For a typed column the empty string is not a value: it is written as NULL,
  // so a template whose value is missing clears the field, on both engines.
  // ==========================================================================

  const DIALECTS = ['sqlite', 'postgres'] as const

  /** Tasks filed under projects; a webhook rewrites one task from the payload. */
  const triageApp = {
    name: 'test-app',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    tables: [
      {
        id: 1,
        name: 'projects',
        fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      },
      {
        id: 2,
        name: 'tasks',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const },
          { id: 2, name: 'priority', type: 'integer' as const },
          {
            id: 3,
            name: 'project',
            type: 'relationship' as const,
            relatedTable: 'projects',
            relationType: 'many-to-one' as const,
          },
        ],
      },
    ],
    automations: [
      {
        name: 'triage-task',
        trigger: { type: 'webhook' as const, method: 'POST' as const },
        actions: [
          {
            name: 'retriage',
            type: 'record' as const,
            operator: 'update' as const,
            props: {
              table: 'tasks',
              filter: {
                conditions: [
                  { field: 'title', operator: 'equals', value: '{{trigger.data.title}}' },
                ],
              },
              data: {
                priority: '{{trigger.data.priority}}',
                project: '{{trigger.data.project}}',
              },
            },
          },
        ],
      },
    ],
  }

  const SEED_TASK = [
    "INSERT INTO projects (name) VALUES ('Website relaunch')",
    "INSERT INTO tasks (title, priority, project) VALUES ('Fix checkout', 3, 1)",
  ]

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-RECORD-UPDATE-008: a configured update step that names its row by id changes that row and only that row',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a deals pipeline whose webhook marks one deal won, naming it by
      // `id` instead of a filter
      await startServerWithSchema(
        dealClosingApp({ table: 'deals', id: '{{trigger.data.dealId}}', data: { stage: 'Won' } })
      )
      await createAuthenticatedAdmin()
      const seeded = await executeQuery(
        `INSERT INTO deals (title, stage) VALUES ('Acme renewal', 'Proposal'), ('Globex pilot', 'Proposal') RETURNING id, title`
      )
      const acme = seeded.rows.find((r: { title: string }) => r.title === 'Acme renewal')

      // WHEN: the webhook names the Acme deal
      const response = await request.post('/api/automations/close-deal/webhook', {
        data: { dealId: String(acme.id) },
      })
      expect(response.status(), await response.text()).toBe(200)

      // THEN: the Acme deal is won, and the Globex deal is untouched
      const stages = await executeQuery(`SELECT title, stage FROM deals ORDER BY title`)
      expect(stages.rows).toEqual([
        { title: 'Acme renewal', stage: 'Won' },
        { title: 'Globex pilot', stage: 'Proposal' },
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-UPDATE-009: a configured update step that gives both an id and a filter, or neither, is refused when the config loads',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an update step naming its deal by `id` AND by a filter
      // WHEN: the app starts
      // THEN: the config is refused, saying the step takes one or the other
      await expect(
        startServerWithSchema(
          dealClosingApp({
            table: 'deals',
            id: '{{trigger.data.dealId}}',
            filter: { conditions: [{ field: 'stage', operator: 'equals', value: 'Proposal' }] },
            data: { stage: 'Won' },
          })
        )
      ).rejects.toThrow(/not both/)

      // GIVEN: an update step naming no deal at all
      // WHEN: the app starts
      // THEN: the config is refused, saying an id or a filter is needed
      await expect(
        startServerWithSchema(dealClosingApp({ table: 'deals', data: { stage: 'Won' } }))
      ).rejects.toThrow(/needs an `id` or a `filter`/)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-UPDATE-REGRESSION: user can complete full record update workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      executeQuery,
      ai,
    }) => {
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'status', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'update-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'updateRecord',
                type: 'record',
                operator: 'update',
                props: {
                  table: 'contacts',
                  filter: {
                    conditions: [
                      { field: 'name', operator: 'equals', value: '{{trigger.data.name}}' },
                    ],
                  },
                  data: { status: '{{trigger.data.status}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-RECORD-UPDATE-001: update operator works', async () => {
        await request.post('/api/tables/contacts/records', {
          data: { fields: { name: 'Test', status: 'pending' } },
        })
        const before = await executeQuery(`SELECT id FROM contacts WHERE name = $1`, ['Test'])
        const testIdBefore = before.rows[0].id

        const response = await request.post('/api/automations/update-test/webhook', {
          data: { name: 'Test', status: 'active' },
        })
        expect(response.status()).toBe(200)

        const after = await executeQuery(`SELECT id, status FROM contacts WHERE name = $1`, [
          'Test',
        ])
        expect(after.rows).toHaveLength(1)
        expect(after.rows[0].id).toBe(testIdBefore)
        expect(after.rows[0].status).toBe('active')
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-UPDATE-002: requires data and filter/id', async () => {
        // Missing data and filter/id should be rejected at schema validation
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
                name: 'no-data',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'update',
                    type: 'record',
                    operator: 'update',
                    props: { table: 'contacts' },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow()
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-RUN-AS-005: runAs re-stamps updated-by with the triggering user', async () => {
        // `contacts` is table id 1 in this flow; it is re-declared unchanged so
        // adding `tickets` is an additive migration rather than a rename of id 1.
        await startServerWithSchema({
          name: 'runas-update-regression',
          auth: { strategies: [{ type: 'emailAndPassword' }], apiKeys: true },
          tables: [
            {
              id: 1,
              name: 'contacts',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'status', type: 'single-line-text' },
              ],
            },
            {
              id: 7,
              name: 'tickets',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'status', type: 'single-line-text' },
                { id: 3, name: 'updated_by', type: 'updated-by' },
              ],
            },
          ],
          automations: [
            {
              name: 'escalate-ticket',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'updateTicket',
                  type: 'record',
                  operator: 'update',
                  props: {
                    table: 'tickets',
                    filter: {
                      conditions: [
                        { field: 'title', operator: 'equals', value: '{{trigger.data.title}}' },
                      ],
                    },
                    data: { status: '{{trigger.data.status}}' },
                    runAs: 'triggering-user',
                  },
                },
              ],
            },
          ],
        } as never)

        // Seed as admin A so the pre-trigger `updated_by` is a DIFFERENT actor
        // from the one who will trigger — otherwise "stamped with the caller"
        // and "left untouched" would be indistinguishable.
        const seeder = await createAuthenticatedAdmin({
          email: 'runas-seeder@example.com',
          password: 'SecurePass123!',
          name: 'RunAs Seeder',
        })
        const created = await request.post('/api/tables/tickets/records', {
          data: { fields: { title: 'Outage', status: 'open' } },
        })
        expect(created.status()).toBe(201)
        const before = await executeQuery(`SELECT updated_by FROM tickets WHERE title = 'Outage'`)
        expect(before.updated_by).toBe(seeder.user.id)

        // Admin B signs in and calls with her own API key, so the webhook
        // carries B as the triggering user (a public webhook takes no caller
        // from a session cookie).
        const trigger = await createAuthenticatedAdmin({
          email: 'runas-escalator@example.com',
          password: 'SecurePass123!',
          name: 'RunAs Escalator',
        })
        const callAsEscalator = await keyHolderCaller(request)
        const response = await callAsEscalator('/api/automations/escalate-ticket/webhook', {
          data: { title: 'Outage', status: 'escalated' },
        })
        expect(response.status()).toBe(200)

        const after = await executeQuery(
          `SELECT status, updated_by FROM tickets WHERE title = 'Outage'`
        )
        expect(after.status).toBe('escalated')
        expect(after.updated_by).toBe(trigger.user.id)
        expect(after.updated_by).not.toBe(seeder.user.id)
        expect(after.updated_by).not.toBe('system')
      })

      // `contacts` (id 1) and `tickets` (id 7) are re-declared unchanged: the
      // restart keeps the database, so `deals` is an additive table.
      await startServerWithSchema({
        name: 'sales-pipeline',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'status', type: 'single-line-text' },
            ],
          },
          {
            id: 7,
            name: 'tickets',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'status', type: 'single-line-text' },
              { id: 3, name: 'updated_by', type: 'updated-by' },
            ],
          },
          {
            id: 8,
            name: 'deals',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'account', type: 'single-line-text' },
              { id: 3, name: 'stage', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'close-deal',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'closeDeal',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: "async function execute(context: CodeContext) { await context.actions.record.update({ table: 'deals', data: { stage: 'Won' } }); return { done: true } }",
                },
              },
            ],
          },
          {
            name: 'lose-account-deals',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'loseDeals',
                type: 'record',
                operator: 'update',
                props: {
                  table: 'deals',
                  filter: {
                    conditions: [
                      { field: 'account', operator: 'equals', value: '{{trigger.data.account}}' },
                    ],
                  },
                  data: { stage: 'Lost' },
                },
              },
              respondWithStepOutput({ updated: '{{steps.loseDeals.updated}}' }),
            ],
          },
        ],
      } as never)
      await createAuthenticatedAdmin({
        email: 'deals-admin@example.com',
        password: 'SecurePass123!',
        name: 'Deals Admin',
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-UPDATE-003: an update called from code with neither an id nor a filter fails the step and changes no row', async () => {
        await executeQuery(
          `INSERT INTO deals (title, stage) VALUES ('Acme renewal', 'Proposal'), ('Globex pilot', 'Discovery')`
        )
        const response = await request.post('/api/automations/close-deal/webhook', { data: {} })
        expect(response.status()).toBe(500)
        const body = (await response.json()) as { readonly status?: string; readonly id?: string }
        expect(body.status).toBe('failed')
        const detail = await request.get(`/api/automations/runs/${String(body.id)}`)
        expect(detail.status()).toBe(200)
        const run = (await detail.json()) as { readonly error?: string | null }
        expect(run.error ?? '').toMatch(/id.*filter|filter.*id/i)
        const stages = await executeQuery(`SELECT title, stage FROM deals ORDER BY title`)
        expect(stages.rows).toEqual([
          { title: 'Acme renewal', stage: 'Proposal' },
          { title: 'Globex pilot', stage: 'Discovery' },
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-UPDATE-004: a later step reads how many rows the update changed and their ids', async () => {
        const seeded = await executeQuery(
          `INSERT INTO deals (title, account, stage) VALUES ('Acme expansion', 'Acme', 'Discovery'), ('Acme upsell', 'Acme', 'Proposal'), ('Globex extension', 'Globex', 'Discovery') RETURNING id, account`
        )
        const acmeIds = seeded.rows
          .filter((row: { account: string }) => row.account === 'Acme')
          .map((row: { id: number | string }) => String(row.id))
        const response = await request.post('/api/automations/lose-account-deals/webhook', {
          data: { account: 'Acme' },
        })
        expect(response.status()).toBe(200)
        const body = (await response.json()) as { readonly output?: { readonly updated?: unknown } }
        expect(Number(body.output?.updated)).toBe(2)
        const runId = await latestRunIdOf(request, 'lose-account-deals')
        const detail = await request.get(`/api/automations/runs/${runId}`)
        expect(detail.status()).toBe(200)
        const run = (await detail.json()) as {
          readonly steps: readonly { readonly output?: unknown }[]
        }
        const updateOutput = run.steps[0]?.output as
          { readonly ids?: readonly unknown[] } | undefined
        expect([...(updateOutput?.ids ?? [])].map(String).sort()).toEqual([...acmeIds].sort())
        const globex = await executeQuery(`SELECT stage FROM deals WHERE account = 'Globex'`)
        expect(globex.rows[0]?.stage).toBe('Discovery')
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-UPDATE-009: an update step with both an id and a filter, or neither, is refused at load', async () => {
        await expect(
          startServerWithSchema(
            dealClosingApp({
              table: 'deals',
              id: '{{trigger.data.dealId}}',
              filter: { conditions: [{ field: 'stage', operator: 'equals', value: 'Proposal' }] },
              data: { stage: 'Won' },
            })
          )
        ).rejects.toThrow(/not both/)
        await expect(
          startServerWithSchema(dealClosingApp({ table: 'deals', data: { stage: 'Won' } }))
        ).rejects.toThrow(/needs an `id` or a `filter`/)
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-UPDATE-008: an update step naming its row by id changes only that row', async () => {
        await startServerWithSchema(
          dealClosingApp({ table: 'deals', id: '{{trigger.data.dealId}}', data: { stage: 'Won' } }),
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        const seeded = await executeQuery(
          `INSERT INTO deals (title, stage) VALUES ('Acme renewal', 'Proposal'), ('Globex pilot', 'Proposal') RETURNING id, title`
        )
        const acme = seeded.rows.find((r: { title: string }) => r.title === 'Acme renewal')
        const response = await request.post('/api/automations/close-deal/webhook', {
          data: { dealId: String(acme.id) },
        })
        expect(response.status(), await response.text()).toBe(200)
        const stages = await executeQuery(`SELECT title, stage FROM deals ORDER BY title`)
        expect(stages.rows).toEqual([
          { title: 'Acme renewal', stage: 'Won' },
          { title: 'Globex pilot', stage: 'Proposal' },
        ])
      })

      // A webhook that leaves out optional values clears them, on both engines
      for (const dialect of DIALECTS) {
        await startServerWithSchema(triageApp, { databaseEngine: dialect, freshDatabase: true })
        await createAuthenticatedAdmin()
        await executeQuery(SEED_TASK)
        const response = await request.post('/api/automations/triage-task/webhook', {
          data: { title: 'Fix checkout' },
        })
        expect(response.status(), `${dialect}: ${await response.text()}`).toBe(200)
        const after = await executeQuery(
          "SELECT priority, project FROM tasks WHERE title = 'Fix checkout'"
        )

        await test.step(`APP-AUTOMATION-ACTION-RECORD-UPDATE-REGRESSION-2 + APP-AUTOMATION-ACTION-RECORD-UPDATE-006: the integer is cleared to NULL (${dialect})`, async () => {
          expect(after.rows[0].priority, dialect).toBeNull()
        })

        await test.step(`APP-AUTOMATION-ACTION-RECORD-UPDATE-007: the relationship is cleared to NULL (${dialect})`, async () => {
          expect(after.rows[0].project, dialect).toBeNull()
        })
      }

      await test.step('APP-AUTOMATION-ACTION-RECORD-UPDATE-010: an update step cleans a rich-text field and checks a url field as the records API does', async () => {
        await startServerWithSchema(CATALOGUE_REFRESH_APP, { freshDatabase: true })
        await createAuthenticatedAdmin({ email: 'marc@catalogue.example' })
        const created = await request.post('/api/tables/products/records', {
          data: {
            fields: {
              sku: 'KET-12',
              description: '<p>Kettle.</p>',
              datasheet: 'https://supplier.example/ket-12.pdf',
            },
          },
        })
        expect(created.status()).toBe(201)
        const stored = async () =>
          (await executeQuery("SELECT description, datasheet FROM products WHERE sku = 'KET-12'"))
            .rows[0] as { description: string; datasheet: string }

        const refreshed = await request.post('/api/automations/refresh-product/webhook', {
          data: {
            sku: 'KET-12',
            description:
              '<p onmouseover="window.__feed = 1">Stainless kettle, <a href="javascript:alert(1)">datasheet</a>.</p>',
            datasheet: 'https://supplier.example/ket-12-v2.pdf',
          },
        })
        expect(refreshed.status()).toBe(200)
        expect(await stored()).toEqual({
          description: CLEANED_KETTLE_DESCRIPTION,
          datasheet: 'https://supplier.example/ket-12-v2.pdf',
        })

        await request.post('/api/automations/refresh-product/webhook', {
          data: {
            sku: 'KET-12',
            description: '<p>Kettle, 1.7 litres.</p>',
            datasheet: 'data:application/pdf;base64,JVBERi0=',
          },
        })
        await expect
          .poll(async () => (await getLatestRunByName(executeQuery, 'refresh-product')).status)
          .toBe('failed')
        expect((await getLatestRunByName(executeQuery, 'refresh-product')).error).toContain(
          "Invalid URL format for field 'datasheet'"
        )
        expect(await stored()).toEqual({
          description: CLEANED_KETTLE_DESCRIPTION,
          datasheet: 'https://supplier.example/ket-12-v2.pdf',
        })
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-UPDATE-011: an update step whose filter is id equals alone updates that row, and completes with updated 0 when no row has that id', async () => {
        await startServerWithSchema(
          {
            name: 'sales-pipeline',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'deals',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'stage', type: 'single-line-text' },
                ],
              },
            ],
            automations: [
              {
                name: 'win-deal',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'winDeal',
                    type: 'record',
                    operator: 'update',
                    props: {
                      table: 'deals',
                      filter: {
                        conditions: [
                          { field: 'id', operator: 'equals', value: '{{trigger.data.dealId}}' },
                        ],
                      },
                      data: { stage: 'Won' },
                    },
                  },
                  respondWithStepOutput({ updated: '{{steps.winDeal.updated}}' }),
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'dana@pipeline.example' })
        const seeded = await executeQuery(
          `INSERT INTO deals (title, stage) VALUES ('Acme renewal', 'Proposal'), ('Globex pilot', 'Proposal') RETURNING id, title`
        )
        const acme = seeded.rows.find((r: { title: string }) => r.title === 'Acme renewal')

        const won = await request.post('/api/automations/win-deal/webhook', {
          data: { dealId: String(acme.id) },
        })
        expect(won.status(), await won.text()).toBe(200)
        const wonBody = (await won.json()) as { readonly output?: { readonly updated?: unknown } }
        expect(Number(wonBody.output?.updated)).toBe(1)
        expect((await executeQuery(`SELECT title, stage FROM deals ORDER BY title`)).rows).toEqual([
          { title: 'Acme renewal', stage: 'Won' },
          { title: 'Globex pilot', stage: 'Proposal' },
        ])

        await executeQuery(`UPDATE deals SET stage = 'Proposal'`)
        const missed = await request.post('/api/automations/win-deal/webhook', {
          data: { dealId: '999999' },
        })
        expect(missed.status(), await missed.text()).toBe(200)
        const missedBody = (await missed.json()) as {
          readonly output?: { readonly updated?: unknown }
        }
        expect(missedBody.output?.updated, JSON.stringify(missedBody)).toBeDefined()
        expect(Number(missedBody.output?.updated)).toBe(0)
        await expect
          .poll(async () => {
            const run = await getLatestRunByName(executeQuery, 'win-deal')
            return `${run.status} ${run.error ?? ''}`.trim()
          })
          .toBe('completed')
        expect((await executeQuery(`SELECT title, stage FROM deals ORDER BY title`)).rows).toEqual([
          { title: 'Acme renewal', stage: 'Proposal' },
          { title: 'Globex pilot', stage: 'Proposal' },
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-UPDATE-012: an update step that would change a stored signature fails the run and keeps it', async () => {
        // GIVEN: a quote desk whose "re-sign" webhook writes a signature onto a quote found by reference
        await startServerWithSchema(
          {
            name: 'quote-desk',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'quotes',
                fields: [
                  { id: 1, name: 'reference', type: 'single-line-text' },
                  { id: 2, name: 'client_signature', type: 'signature' },
                ],
              },
            ],
            automations: [
              {
                name: 'resign-quote',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'overwrite',
                    type: 'record',
                    operator: 'update',
                    props: {
                      table: 'quotes',
                      filter: {
                        conditions: [
                          {
                            field: 'reference',
                            operator: 'equals',
                            value: '{{trigger.data.reference}}',
                          },
                        ],
                      },
                      data: { client_signature: '{{trigger.data.signature}}' },
                    },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        const lefort = {
          image: 'signatures/q-018-lefort.png',
          signerName: 'Hélène Lefort',
          signedAt: '2026-09-30T14:05:00.000Z',
          statement: 'I approve the quote of 980 €.',
          method: 'typed',
        }
        await executeQuery(
          `INSERT INTO quotes (id, reference, client_signature) VALUES (1, 'Q-018', '${JSON.stringify(lefort)}')`
        )

        // WHEN: the webhook asks the step to write another signature over it
        await request.post('/api/automations/resign-quote/webhook', {
          data: {
            reference: 'Q-018',
            signature: { ...lefort, signerName: 'Someone Else', image: 'signatures/forged.png' },
          },
        })

        // THEN: the run fails with the field's already-signed refusal
        await expect
          .poll(async () => (await getLatestRunByName(executeQuery, 'resign-quote')).status)
          .toBe('failed')
        expect((await getLatestRunByName(executeQuery, 'resign-quote')).error).toContain(
          'client_signature is already signed and cannot be changed'
        )

        // THEN: Hélène Lefort's signature is what the quote still holds
        const stored = (
          await executeQuery("SELECT client_signature FROM quotes WHERE reference = 'Q-018'")
        ).rows[0]?.client_signature
        expect(JSON.stringify(stored)).toContain('Hélène Lefort')
        expect(JSON.stringify(stored)).not.toContain('Someone Else')
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-UPDATE-013: an update step that writes into an AI field stores its value as written, and it reads skipped', async () => {
        test.setTimeout(test.info().timeout + 30_000)
        await expectAutomationValueSkipped(
          { request, startServerWithSchema, createAuthenticatedUser, ai },
          'postgres'
        )
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-UPDATE-006: a template resolving to an empty value clears an integer column to NULL rather than writing 0, on both engines',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      for (const dialect of DIALECTS) {
        // GIVEN: a task of priority 3, on this engine
        await startServerWithSchema(triageApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin()
        await executeQuery(SEED_TASK)

        // WHEN: the webhook re-triages it with a payload naming no priority, so
        // `{{trigger.data.priority}}` resolves to the empty string — and keeps
        // its project, so only the integer is under test
        const response = await request.post('/api/automations/triage-task/webhook', {
          data: { title: 'Fix checkout', project: 1 },
        })

        // THEN: the run succeeds
        expect(response.status(), `${dialect}: ${await response.text()}`).toBe(200)

        // AND: the priority is cleared — NULL, not the 0 nobody chose
        const after = await executeQuery(
          "SELECT priority, project FROM tasks WHERE title = 'Fix checkout'"
        )
        expect(after.rows[0].priority, dialect).toBeNull()

        // AND (control): the value the payload did carry was written as given
        expect(Number(after.rows[0].project), dialect).toBe(1)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-UPDATE-007: a template resolving to an empty value clears a relationship column to NULL instead of failing its foreign key, on both engines',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      for (const dialect of DIALECTS) {
        // GIVEN: a task filed under a project, on this engine
        await startServerWithSchema(triageApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin()
        await executeQuery(SEED_TASK)

        // WHEN: the webhook re-triages it with a payload naming no project, so
        // `{{trigger.data.project}}` resolves to the empty string
        const response = await request.post('/api/automations/triage-task/webhook', {
          data: { title: 'Fix checkout', priority: 1 },
        })

        // THEN: the run succeeds — the empty value is not a key to look up
        expect(response.status(), `${dialect}: ${await response.text()}`).toBe(200)

        // AND: the task is no longer filed under any project
        const after = await executeQuery(
          "SELECT priority, project FROM tasks WHERE title = 'Fix checkout'"
        )
        expect(after.rows[0].project, dialect).toBeNull()

        // AND (control): the priority the payload carried was written
        expect(Number(after.rows[0].priority), dialect).toBe(1)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-UPDATE-010: an update step cleans a rich-text field and checks a url field as the records API does, failing the run with the url field’s message and changing nothing when an address is not a web address',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a product catalogue whose supplier webhook refreshes a product's
      // description and its datasheet link, found by the product's SKU
      await startServerWithSchema(CATALOGUE_REFRESH_APP)
      await createAuthenticatedAdmin({ email: 'marc@catalogue.example' })
      const created = await request.post('/api/tables/products/records', {
        data: {
          fields: {
            sku: 'KET-12',
            description: '<p>Kettle.</p>',
            datasheet: 'https://supplier.example/ket-12.pdf',
          },
        },
      })
      expect(created.status()).toBe(201)
      const stored = async () =>
        (await executeQuery("SELECT description, datasheet FROM products WHERE sku = 'KET-12'"))
          .rows[0] as { description: string; datasheet: string }

      // WHEN: the supplier sends a description carrying a script link and a handler
      const refreshed = await request.post('/api/automations/refresh-product/webhook', {
        data: {
          sku: 'KET-12',
          description:
            '<p onmouseover="window.__feed = 1">Stainless kettle, <a href="javascript:alert(1)">datasheet</a>.</p>',
          datasheet: 'https://supplier.example/ket-12-v2.pdf',
        },
      })

      // THEN: the product is updated with its description cleaned
      expect(refreshed.status()).toBe(200)
      expect(await stored()).toEqual({
        description: CLEANED_KETTLE_DESCRIPTION,
        datasheet: 'https://supplier.example/ket-12-v2.pdf',
      })

      // WHEN: the supplier sends a datasheet link that is an inline-data address
      await request.post('/api/automations/refresh-product/webhook', {
        data: {
          sku: 'KET-12',
          description: '<p>Kettle, 1.7 litres.</p>',
          datasheet: 'data:application/pdf;base64,JVBERi0=',
        },
      })

      // THEN: the run fails with the url field's message, and the product is unchanged
      await expect
        .poll(async () => (await getLatestRunByName(executeQuery, 'refresh-product')).status)
        .toBe('failed')
      expect((await getLatestRunByName(executeQuery, 'refresh-product')).error).toContain(
        "Invalid URL format for field 'datasheet'"
      )
      expect(await stored()).toEqual({
        description: CLEANED_KETTLE_DESCRIPTION,
        datasheet: 'https://supplier.example/ket-12-v2.pdf',
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-UPDATE-011: an update step whose filter is id equals alone updates that row, and completes with updated 0 when no row has that id',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a deals pipeline whose webhook marks one deal won, naming it with
      // a filter whose only condition is `id equals`, then answers with what the
      // update step reports
      await startServerWithSchema({
        name: 'sales-pipeline',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'deals',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'stage', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'win-deal',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'winDeal',
                type: 'record',
                operator: 'update',
                props: {
                  table: 'deals',
                  filter: {
                    conditions: [
                      { field: 'id', operator: 'equals', value: '{{trigger.data.dealId}}' },
                    ],
                  },
                  data: { stage: 'Won' },
                },
              },
              respondWithStepOutput({ updated: '{{steps.winDeal.updated}}' }),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const seeded = await executeQuery(
        `INSERT INTO deals (title, stage) VALUES ('Acme renewal', 'Proposal'), ('Globex pilot', 'Proposal') RETURNING id, title`
      )
      const acme = seeded.rows.find((r: { title: string }) => r.title === 'Acme renewal')

      // WHEN: the webhook names the Acme deal by id
      const won = await request.post('/api/automations/win-deal/webhook', {
        data: { dealId: String(acme.id) },
      })

      // THEN: the step reports one row changed, and only the Acme deal is won
      expect(won.status(), await won.text()).toBe(200)
      const wonBody = (await won.json()) as { readonly output?: { readonly updated?: unknown } }
      expect(Number(wonBody.output?.updated)).toBe(1)
      expect((await executeQuery(`SELECT title, stage FROM deals ORDER BY title`)).rows).toEqual([
        { title: 'Acme renewal', stage: 'Won' },
        { title: 'Globex pilot', stage: 'Proposal' },
      ])

      // WHEN: the webhook names an id no deal has
      await executeQuery(`UPDATE deals SET stage = 'Proposal'`)
      const missed = await request.post('/api/automations/win-deal/webhook', {
        data: { dealId: '999999' },
      })

      // THEN: the run completes and the step reports zero rows changed, as a
      // filter matching nothing does, instead of failing with "not found"
      expect(missed.status(), await missed.text()).toBe(200)
      const missedBody = (await missed.json()) as {
        readonly output?: { readonly updated?: unknown }
      }
      expect(missedBody.output?.updated, JSON.stringify(missedBody)).toBeDefined()
      expect(Number(missedBody.output?.updated)).toBe(0)
      await expect
        .poll(async () => {
          const run = await getLatestRunByName(executeQuery, 'win-deal')
          return `${run.status} ${run.error ?? ''}`.trim()
        })
        .toBe('completed')

      // AND: no deal was changed
      expect((await executeQuery(`SELECT title, stage FROM deals ORDER BY title`)).rows).toEqual([
        { title: 'Acme renewal', stage: 'Proposal' },
        { title: 'Globex pilot', stage: 'Proposal' },
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-UPDATE-012: an update step that would change a stored signature fails the run and keeps the signature',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a quote desk whose "re-sign" webhook writes a signature onto a quote found by reference
      await startServerWithSchema({
        name: 'quote-desk',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'quotes',
            fields: [
              { id: 1, name: 'reference', type: 'single-line-text' },
              { id: 2, name: 'client_signature', type: 'signature' },
            ],
          },
        ],
        automations: [
          {
            name: 'resign-quote',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'overwrite',
                type: 'record',
                operator: 'update',
                props: {
                  table: 'quotes',
                  filter: {
                    conditions: [
                      {
                        field: 'reference',
                        operator: 'equals',
                        value: '{{trigger.data.reference}}',
                      },
                    ],
                  },
                  data: { client_signature: '{{trigger.data.signature}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const lefort = {
        image: 'signatures/q-018-lefort.png',
        signerName: 'Hélène Lefort',
        signedAt: '2026-09-30T14:05:00.000Z',
        statement: 'I approve the quote of 980 €.',
        method: 'typed',
      }
      await executeQuery(
        `INSERT INTO quotes (id, reference, client_signature) VALUES (1, 'Q-018', '${JSON.stringify(lefort)}')`
      )

      // WHEN: the webhook asks the step to write another signature over it
      await request.post('/api/automations/resign-quote/webhook', {
        data: {
          reference: 'Q-018',
          signature: { ...lefort, signerName: 'Someone Else', image: 'signatures/forged.png' },
        },
      })

      // THEN: the run fails with the field's already-signed refusal
      await expect
        .poll(async () => (await getLatestRunByName(executeQuery, 'resign-quote')).status)
        .toBe('failed')
      expect((await getLatestRunByName(executeQuery, 'resign-quote')).error).toContain(
        'client_signature is already signed and cannot be changed'
      )

      // THEN: Hélène Lefort's signature is what the quote still holds
      const stored = (
        await executeQuery("SELECT client_signature FROM quotes WHERE reference = 'Q-018'")
      ).rows[0]?.client_signature
      expect(JSON.stringify(stored)).toContain('Hélène Lefort')
      expect(JSON.stringify(stored)).not.toContain('Someone Else')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-UPDATE-013: an update step that writes into an AI field stores its value as written: the field reads skipped, not an earlier refined, and is never refined, on both engines',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, ai }) => {
      test.setTimeout(120_000)
      // GIVEN: a harbour notice board whose summaries are refined, and a webhook that posts a summary
      // WHEN: the webhook posts the officer's summary onto a refined notice
      // THEN: the notice holds the step's summary, which reads skipped and is never refined
      for (const dialect of ['postgres', 'sqlite'] as const) {
        await expectAutomationValueSkipped(
          { request, startServerWithSchema, createAuthenticatedUser, ai },
          dialect
        )
      }
    }
  )
})

// ── A harbour notice board with a refined summary (UPDATE-013) ──────────────
const HARBOUR_NOTICES_APP = {
  name: 'harbour-notices',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'notices',
      fields: [
        { id: 1, name: 'ref', type: 'single-line-text' as const, required: true, unique: true },
        { id: 2, name: 'body', type: 'long-text' as const, required: true },
        {
          id: 3,
          name: 'summary',
          type: 'ai-summary' as const,
          sourceFields: ['body'],
          computeOn: 'both' as const,
        },
      ],
    },
  ],
  automations: [
    {
      name: 'post-summary',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'write',
          type: 'record' as const,
          operator: 'update' as const,
          props: {
            table: 'notices',
            data: { summary: '{{trigger.data.body.summary}}' },
            filter: {
              conditions: [
                { field: 'ref', operator: 'equals' as const, value: '{{trigger.data.body.ref}}' },
              ],
            },
          },
        },
      ],
    },
  ],
}

/** A notice's summary and its refinement status, as the records API reads them. */
async function readNoticeSummary(
  request: APIRequestContext,
  id: number
): Promise<{ summary: unknown; status: unknown }> {
  const record = (await (
    await request.get(`/api/tables/notices/records/${String(id)}`)
  ).json()) as {
    fields: Record<string, unknown>
    _aiCompute?: Record<string, { status: string }>
  }
  return { summary: record.fields.summary, status: record._aiCompute?.summary?.status }
}

/** APP-AUTOMATION-ACTION-RECORD-UPDATE-013, shared by its @spec and the regression step. */
async function expectAutomationValueSkipped(
  {
    request,
    startServerWithSchema,
    createAuthenticatedUser,
    ai,
  }: {
    readonly request: APIRequestContext
    readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
    readonly createAuthenticatedUser: ServerFixtures['createAuthenticatedUser']
    readonly ai: ServerFixtures['ai']
  },
  dialect: 'postgres' | 'sqlite'
): Promise<void> {
  await test.step(`on ${dialect}`, async () => {
    // GIVEN: a harbour notice board whose summaries are refined, and a webhook the duty
    // officer calls to post a summary of her own onto a notice
    await ai.reset()
    await ai.seedResponse('Harbour notice', 'AI refined: harbour notice, summarised.')
    await ai.seedResponse('regatta', 'AI refined: must not replace the officer summary.')
    await startServerWithSchema(HARBOUR_NOTICES_APP, {
      freshDatabase: true,
      databaseEngine: dialect,
    })
    await createAuthenticatedUser()
    const created = await request.post('/api/tables/notices/records', {
      data: {
        fields: { ref: 'N-14', body: 'Harbour notice N-14: the east quay is closed.' },
      },
    })
    expect(created.status()).toBe(201)
    const id = ((await created.json()) as { id: number }).id
    await expect
      .poll(async () => (await readNoticeSummary(request, id)).status, { timeout: 15_000 })
      .toBe('refined')

    // WHEN: the webhook posts the officer's summary onto the notice
    const posted = await request.post('/api/automations/post-summary/webhook', {
      data: {
        ref: 'N-14',
        summary: 'Quay closed for the regatta, written by the duty officer.',
      },
    })
    expect(posted.ok()).toBe(true)

    // THEN: the notice holds the step's summary, which reads skipped
    await expect
      .poll(async () => readNoticeSummary(request, id), { timeout: 15_000 })
      .toEqual({
        summary: 'Quay closed for the regatta, written by the duty officer.',
        status: 'skipped',
      })
    // AND: it stays so once anything the step queued has had its turn, and the step's
    // value never reached the provider
    await new Promise((resolve) => setTimeout(resolve, 2000))
    expect(await readNoticeSummary(request, id)).toEqual({
      summary: 'Quay closed for the regatta, written by the duty officer.',
      status: 'skipped',
    })
    const sent = (await ai.getChatRequests()).map((r) => r.userMessage ?? '')
    expect(sent.filter((message) => message.includes('regatta'))).toEqual([])
  })
}
