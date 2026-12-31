/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as playwrightRequest } from '@playwright/test'
import { test, expect } from '@/specs/fixtures'
import { getLatestRunByName, respondWithStepOutput } from '@/specs/fixtures/automations'
import type { APIRequestContext, APIResponse } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Record Upsert Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-RECORD-UPSERT
 *
 * The `RUN-AS-*` @spec test covers the cross-cutting `runAs` action-ownership option (DEC-049; AC
 * in upsert.md, capability narrative in record/index.md § Cross-Cutting Capabilities) on the
 * upsert create-branch. `record.ts` resolves the actor as `props['runAs'] === 'triggering-user'
 * && automation.userId ? automation.userId : SYSTEM_USER_ID`.
 */

// A contacts table with a `created_by` authorship column — proves WHICH actor the
// upsert create-branch attributes a freshly-inserted row to.
const runAsCreatedByContacts = {
  id: 1,
  name: 'contacts',
  fields: [
    { id: 1, name: 'email', type: 'email' as const },
    { id: 2, name: 'name', type: 'single-line-text' as const },
    { id: 3, name: 'created_by', type: 'created-by' as const },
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

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-UPSERT: Record Upsert Action', () => {
  test(
    'APP-AUTOMATION-ACTION-RECORD-UPSERT-001: upsert operator creates record if not found or updates existing record by id or filter + data',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: A table and an automation that upserts a contact by email
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [
              { id: 1, name: 'email', type: 'email' },
              { id: 2, name: 'name', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'upsert-contact',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upsertRecord',
                type: 'record',
                operator: 'upsert',
                props: {
                  table: 'contacts',
                  filter: {
                    conditions: [
                      { field: 'email', operator: 'equals', value: '{{trigger.data.email}}' },
                    ],
                  },
                  data: {
                    email: '{{trigger.data.email}}',
                    name: '{{trigger.data.name}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // Create an existing contact and capture its id
      await request.post('/api/tables/contacts/records', {
        data: { fields: { email: 'alice@example.com', name: 'Alice' } },
      })
      const before = await executeQuery(`SELECT id FROM contacts WHERE email = $1`, [
        'alice@example.com',
      ])
      const aliceIdBefore = before.rows[0].id

      // WHEN: The automation upserts a contact with the same email (update scenario)
      const response = await request.post('/api/automations/upsert-contact/webhook', {
        data: { email: 'alice@example.com', name: 'Alice Johnson' },
      })

      // THEN: Existing row is UPDATED in place (same id, new name), no duplicate created.
      // Why: a broken "always insert" implementation would leave 2 rows with same email —
      // the count-by-email assertion guards against that.
      expect(response.status()).toBe(200)

      const after = await executeQuery(`SELECT id, name FROM contacts WHERE email = $1`, [
        'alice@example.com',
      ])
      expect(after.rows).toHaveLength(1)
      expect(after.rows[0].id).toBe(aliceIdBefore)
      expect(after.rows[0].name).toBe('Alice Johnson')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-UPSERT-002: upsert operator requires data and at least one of id or filter',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: An upsert action declared with neither `data` nor a
      // filter/id. THEN: The schema rejects it at decode time — `data` is a
      // required prop on the upsert operator — so a malformed "create empty
      // row" config can never reach the runtime (matching the @regression
      // UPSERT-002 step's contract).
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'contacts',
              fields: [{ id: 1, name: 'email', type: 'email' }],
            },
          ],
          automations: [
            {
              name: 'upsert-no-data',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'upsertRecord',
                  type: 'record',
                  operator: 'upsert',
                  props: { table: 'contacts' },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-UPSERT-003: upsert operator creates a new record when no existing record matches the id or filter',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An upsert action targeting a non-existent record
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [
              { id: 1, name: 'email', type: 'email' },
              { id: 2, name: 'name', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'upsert-create-new',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upsertRecord',
                type: 'record',
                operator: 'upsert',
                props: {
                  table: 'contacts',
                  filter: {
                    conditions: [
                      { field: 'email', operator: 'equals', value: '{{trigger.data.email}}' },
                    ],
                  },
                  data: {
                    email: '{{trigger.data.email}}',
                    name: '{{trigger.data.name}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The upsert targets a non-existent record
      const response = await request.post('/api/automations/upsert-create-new/webhook', {
        data: { email: 'new@example.com', name: 'New User' },
      })

      // THEN: A new row is inserted with the rendered template values.
      expect(response.status()).toBe(200)

      const rows = await executeQuery(`SELECT email, name FROM contacts WHERE email = $1`, [
        'new@example.com',
      ])
      expect(rows.rows).toHaveLength(1)
      expect(rows.rows[0].name).toBe('New User')

      const count = await executeQuery(`SELECT COUNT(*)::int AS c FROM contacts`)
      expect(count.rows[0].c).toBe(1)
    }
  )

  // ── runAs: action-ownership attribution (DEC-049) ──
  test(
    'APP-AUTOMATION-ACTION-RECORD-RUN-AS-006: record/upsert create-branch with runAs=triggering-user stamps created-by with the triggering user',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a contacts table with a created_by authorship column and an
      // automation whose record/upsert opts into runAs: 'triggering-user'. The
      // filter matches NOTHING on first call, so the upsert takes its CREATE branch.
      await startServerWithSchema({
        name: 'runas-upsert-app',
        auth: runAsAuthConfig,
        tables: [runAsCreatedByContacts],
        automations: [
          {
            name: 'upsert-contact',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upsertContact',
                type: 'record',
                operator: 'upsert',
                props: {
                  table: 'contacts',
                  filter: {
                    conditions: [
                      { field: 'email', operator: 'equals', value: '{{trigger.data.email}}' },
                    ],
                  },
                  data: { email: '{{trigger.data.email}}', name: '{{trigger.data.name}}' },
                  runAs: 'triggering-user',
                },
              },
            ],
          },
        ],
      } as never)

      const { user } = await createAuthenticatedAdmin({
        email: 'upsert-author@example.com',
        password: 'SecurePass123!',
        name: 'UpsertAuthor',
      })
      // She names herself with her API key: a public webhook takes no caller
      // from a session cookie.
      const callAsAuthor = await keyHolderCaller(request)

      // WHEN: the admin triggers the upsert for a non-existent contact with her key
      const response = await callAsAuthor('/api/automations/upsert-contact/webhook', {
        data: { email: 'new@example.com', name: 'New Contact' },
      })
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.status).not.toBe('failed')

      // THEN: the newly-inserted row is attributed to the TRIGGERING USER, not the system actor.
      const row = await executeQuery(`SELECT created_by FROM contacts WHERE email = $1`, [
        'new@example.com',
      ])
      expect(row.created_by).toBe(user.id)
      expect(row.created_by).not.toBe('system')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-UPSERT-004: an upsert that updates an existing row returns its id beside the operation, also when called from code',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a membership pipeline whose code step upserts a membership found
      // by an `id equals` filter through the native action
      await startServerWithSchema({
        name: 'growth-pipeline',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'memberships',
            fields: [
              { id: 1, name: 'label', type: 'single-line-text' },
              { id: 2, name: 'status', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'requalify',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'qualify',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: "async function execute(context: CodeContext) { const result = await context.actions.record.upsert({ table: 'memberships', filter: { logic: 'and', conditions: [{ field: 'id', operator: 'equals', value: context.inputData.membershipId }] }, data: { status: 'Qualified' } }); return { result: result === undefined ? 'undefined' : result } }",
                  inputData: { membershipId: '{{trigger.data.membershipId}}' },
                },
              },
              respondWithStepOutput('{{steps.qualify}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const seeded = await executeQuery(
        `INSERT INTO memberships (label, status) VALUES ('Acme x Growth', 'New') RETURNING id`
      )
      const membershipId = String(seeded.rows[0].id)

      // WHEN: the automation runs for that membership
      const response = await request.post('/api/automations/requalify/webhook', {
        data: { membershipId },
      })

      // THEN: the existing row was updated in place — no second row
      expect(response.status()).toBe(200)
      const rows = await executeQuery(`SELECT id, status FROM memberships`)
      expect(rows.rows).toHaveLength(1)
      expect(rows.rows[0].status).toBe('Qualified')

      // AND: the code received the operation AND the id of the row it updated,
      // the same pair a create returns
      const body = (await response.json()) as { readonly output?: { readonly result?: unknown } }
      expect(body.output?.result).toEqual({ operation: 'updated', id: membershipId })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-UPSERT-005: an upsert whose data template reads a key absent from the item updates the existing row instead of failing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an issue tracker whose webhook upserts each incoming issue by its
      // reference, copying its name into the label
      await startServerWithSchema({
        name: 'issue-sync',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'issues',
            fields: [
              { id: 1, name: 'ref', type: 'single-line-text', unique: true },
              { id: 2, name: 'label', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'sync-issues',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'eachIssue',
                type: 'loop',
                operator: 'each',
                props: {
                  items: '{{trigger.data.items}}',
                  actions: [
                    {
                      name: 'upsertIssue',
                      type: 'record',
                      operator: 'upsert',
                      props: {
                        table: 'issues',
                        filter: {
                          conditions: [
                            { field: 'ref', operator: 'equals', value: '{{loop.item.ref}}' },
                          ],
                        },
                        data: { ref: '{{loop.item.ref}}', label: '{{loop.item.name}}' },
                      },
                    },
                  ],
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      // AND: the three issues already exist, each with a label from an earlier sync
      await executeQuery(
        `INSERT INTO issues (ref, label) VALUES ('ISS-1', 'Checkout broken'), ('ISS-2', 'Login slow'), ('ISS-3', 'Typo on pricing')`
      )

      // WHEN: a sync arrives where ISS-1 carries no `name` key at all, ISS-2 a
      // null name and ISS-3 a new name
      const response = await request.post('/api/automations/sync-issues/webhook', {
        data: {
          items: [
            { ref: 'ISS-1' },
            { ref: 'ISS-2', name: null },
            { ref: 'ISS-3', name: 'Typo on the pricing page' },
          ],
        },
      })

      // THEN: the run completes: no update was sent with a column and no value
      await expect
        .poll(async () => {
          const run = await getLatestRunByName(executeQuery, 'sync-issues')
          return `${run.status} ${run.error ?? ''}`.trim()
        })
        .toBe('completed')
      expect(response.status(), await response.text()).toBe(200)

      // AND: every issue is still there once, the new name is written, and the
      // issue that carried no name keeps its label or has it cleared, never a
      // half-built write
      const rows = (await executeQuery(`SELECT ref, label FROM issues ORDER BY ref`)).rows as {
        ref: string
        label: string | null
      }[]
      expect(rows.map((r) => r.ref)).toEqual(['ISS-1', 'ISS-2', 'ISS-3'])
      expect(rows[2]?.label).toBe('Typo on the pricing page')
      expect(['Checkout broken', null, '']).toContain(rows[0]?.label ?? null)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-RECORD-UPSERT-REGRESSION: user can complete full record upsert workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [
              { id: 1, name: 'email', type: 'email' },
              { id: 2, name: 'name', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'upsert-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upsertRecord',
                type: 'record',
                operator: 'upsert',
                props: {
                  table: 'contacts',
                  filter: {
                    conditions: [
                      { field: 'email', operator: 'equals', value: '{{trigger.data.email}}' },
                    ],
                  },
                  data: { email: '{{trigger.data.email}}', name: '{{trigger.data.name}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-RECORD-UPSERT-001: upsert creates or updates', async () => {
        // First call → insert
        let response = await request.post('/api/automations/upsert-test/webhook', {
          data: { email: 'test@example.com', name: 'Test' },
        })
        expect(response.status()).toBe(200)
        let rows = await executeQuery(`SELECT id, name FROM contacts WHERE email = $1`, [
          'test@example.com',
        ])
        expect(rows.rows).toHaveLength(1)
        const idAfterInsert = rows.rows[0].id

        // Second call same email → update same row, no duplicate
        response = await request.post('/api/automations/upsert-test/webhook', {
          data: { email: 'test@example.com', name: 'Test Updated' },
        })
        expect(response.status()).toBe(200)
        rows = await executeQuery(`SELECT id, name FROM contacts WHERE email = $1`, [
          'test@example.com',
        ])
        expect(rows.rows).toHaveLength(1)
        expect(rows.rows[0].id).toBe(idAfterInsert)
        expect(rows.rows[0].name).toBe('Test Updated')
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-UPSERT-002: requires data and filter/id', async () => {
        // Missing data and filter/id should be rejected at schema validation
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'contacts',
                fields: [{ id: 1, name: 'email', type: 'single-line-text' }],
              },
            ],
            automations: [
              {
                name: 'no-data',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'upsert',
                    type: 'record',
                    operator: 'upsert',
                    props: { table: 'contacts' },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow()
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-UPSERT-003: creates new when no match', async () => {
        const response = await request.post('/api/automations/upsert-test/webhook', {
          data: { email: 'brand-new@example.com', name: 'Brand New' },
        })
        expect(response.status()).toBe(200)
        const rows = await executeQuery(`SELECT name FROM contacts WHERE email = $1`, [
          'brand-new@example.com',
        ])
        expect(rows.rows).toHaveLength(1)
        expect(rows.rows[0].name).toBe('Brand New')
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-RUN-AS-006: the upsert create-branch attributes to the triggering user', async () => {
        // The authorship column goes on a NEW table rather than on `contacts`:
        // `contacts` is already populated by the steps above, and a NOT NULL
        // `created-by` column cannot be added to rows that predate it.
        // `contacts` is re-declared unchanged so id 1 is not read as a rename.
        await startServerWithSchema({
          name: 'runas-upsert-regression',
          auth: { strategies: [{ type: 'emailAndPassword' }], apiKeys: true },
          tables: [
            {
              id: 1,
              name: 'contacts',
              fields: [
                { id: 1, name: 'email', type: 'email' },
                { id: 2, name: 'name', type: 'single-line-text' },
              ],
            },
            {
              id: 7,
              name: 'runas_contacts',
              fields: [
                { id: 1, name: 'email', type: 'email' },
                { id: 2, name: 'name', type: 'single-line-text' },
                { id: 3, name: 'created_by', type: 'created-by' },
              ],
            },
          ],
          automations: [
            {
              name: 'upsert-contact-runas',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'upsertContact',
                  type: 'record',
                  operator: 'upsert',
                  props: {
                    table: 'runas_contacts',
                    filter: {
                      conditions: [
                        { field: 'email', operator: 'equals', value: '{{trigger.data.email}}' },
                      ],
                    },
                    data: { email: '{{trigger.data.email}}', name: '{{trigger.data.name}}' },
                    runAs: 'triggering-user',
                  },
                },
              ],
            },
          ],
        } as never)

        const { user } = await createAuthenticatedAdmin({
          email: 'runas-upsert-author@example.com',
          password: 'SecurePass123!',
          name: 'RunAs Upsert Author',
        })
        // She names herself with her API key: a public webhook takes no caller
        // from a session cookie.
        const callAsAuthor = await keyHolderCaller(request)

        // The filter matches nothing, so the upsert takes its CREATE branch —
        // which is the branch that chooses an authorship actor.
        const response = await callAsAuthor('/api/automations/upsert-contact-runas/webhook', {
          data: { email: 'runas-new@example.com', name: 'RunAs New Contact' },
        })
        expect(response.status()).toBe(200)

        const row = await executeQuery(`SELECT created_by FROM runas_contacts WHERE email = $1`, [
          'runas-new@example.com',
        ])
        expect(row.created_by).toBe(user.id)
        expect(row.created_by).not.toBe('system')
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-UPSERT-004: an upsert that updates an existing row returns its id beside the operation, also when called from code', async () => {
        // `contacts` (id 1) and `runas_contacts` (id 7) are re-declared
        // unchanged: the restart keeps the database, so `memberships` is additive.
        await startServerWithSchema({
          name: 'growth-pipeline',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'contacts',
              fields: [
                { id: 1, name: 'email', type: 'email' },
                { id: 2, name: 'name', type: 'single-line-text' },
              ],
            },
            {
              id: 7,
              name: 'runas_contacts',
              fields: [
                { id: 1, name: 'email', type: 'email' },
                { id: 2, name: 'name', type: 'single-line-text' },
                { id: 3, name: 'created_by', type: 'created-by' },
              ],
            },
            {
              id: 8,
              name: 'memberships',
              fields: [
                { id: 1, name: 'label', type: 'single-line-text' },
                { id: 2, name: 'status', type: 'single-line-text' },
              ],
            },
          ],
          automations: [
            {
              name: 'requalify',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'qualify',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: "async function execute(context: CodeContext) { const result = await context.actions.record.upsert({ table: 'memberships', filter: { logic: 'and', conditions: [{ field: 'id', operator: 'equals', value: context.inputData.membershipId }] }, data: { status: 'Qualified' } }); return { result: result === undefined ? 'undefined' : result } }",
                    inputData: { membershipId: '{{trigger.data.membershipId}}' },
                  },
                },
                respondWithStepOutput('{{steps.qualify}}'),
              ],
            },
          ],
        } as never)
        await createAuthenticatedAdmin({
          email: 'requalify-admin@example.com',
          password: 'SecurePass123!',
          name: 'Requalify Admin',
        })
        const seeded = await executeQuery(
          `INSERT INTO memberships (label, status) VALUES ('Acme x Growth', 'New') RETURNING id`
        )
        const membershipId = String(seeded.rows[0].id)

        const response = await request.post('/api/automations/requalify/webhook', {
          data: { membershipId },
        })
        expect(response.status()).toBe(200)
        const rows = await executeQuery(`SELECT id, status FROM memberships`)
        expect(rows.rows).toHaveLength(1)
        expect(rows.rows[0].status).toBe('Qualified')
        const body = (await response.json()) as { readonly output?: { readonly result?: unknown } }
        expect(body.output?.result).toEqual({ operation: 'updated', id: membershipId })
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-UPSERT-005: an upsert whose data template reads a key absent from the item updates the existing row instead of failing', async () => {
        await startServerWithSchema(
          {
            name: 'issue-sync',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'issues',
                fields: [
                  { id: 1, name: 'ref', type: 'single-line-text', unique: true },
                  { id: 2, name: 'label', type: 'single-line-text' },
                ],
              },
            ],
            automations: [
              {
                name: 'sync-issues',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'eachIssue',
                    type: 'loop',
                    operator: 'each',
                    props: {
                      items: '{{trigger.data.items}}',
                      actions: [
                        {
                          name: 'upsertIssue',
                          type: 'record',
                          operator: 'upsert',
                          props: {
                            table: 'issues',
                            filter: {
                              conditions: [
                                { field: 'ref', operator: 'equals', value: '{{loop.item.ref}}' },
                              ],
                            },
                            data: { ref: '{{loop.item.ref}}', label: '{{loop.item.name}}' },
                          },
                        },
                      ],
                    },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'sync-admin@issues.example' })
        await executeQuery(
          `INSERT INTO issues (ref, label) VALUES ('ISS-1', 'Checkout broken'), ('ISS-2', 'Login slow'), ('ISS-3', 'Typo on pricing')`
        )

        const response = await request.post('/api/automations/sync-issues/webhook', {
          data: {
            items: [
              { ref: 'ISS-1' },
              { ref: 'ISS-2', name: null },
              { ref: 'ISS-3', name: 'Typo on the pricing page' },
            ],
          },
        })
        await expect
          .poll(async () => {
            const run = await getLatestRunByName(executeQuery, 'sync-issues')
            return `${run.status} ${run.error ?? ''}`.trim()
          })
          .toBe('completed')
        expect(response.status(), await response.text()).toBe(200)
        const rows = (await executeQuery(`SELECT ref, label FROM issues ORDER BY ref`)).rows as {
          ref: string
          label: string | null
        }[]
        expect(rows.map((r) => r.ref)).toEqual(['ISS-1', 'ISS-2', 'ISS-3'])
        expect(rows[2]?.label).toBe('Typo on the pricing page')
        expect(['Checkout broken', null, '']).toContain(rows[0]?.label ?? null)
      })
    }
  )
})
