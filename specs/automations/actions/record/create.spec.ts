/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request as playwrightRequest } from '@playwright/test'
import { test, expect } from '@/specs/fixtures'
import { getLatestRunByName } from '@/specs/fixtures/automations'
import { startCliWithConfigFile } from '@/specs/fixtures/cli'
import { SqliteTestManager } from '@/specs/fixtures/database'
import type { APIRequestContext, APIResponse } from '@playwright/test'

/**
 * E2E Tests for Record Create Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-RECORD-CREATE
 *
 * The `RUN-AS-*` @spec tests cover the cross-cutting `runAs` action-ownership option (DEC-049; AC
 * in create.md, capability narrative in record/index.md § Cross-Cutting Capabilities).
 * `record.ts` resolves the actor as `props['runAs'] === 'triggering-user' && automation.userId ?
 * automation.userId : SYSTEM_USER_ID`.
 */

// A tickets table with a `created_by` authorship column (generated TEXT NOT NULL
// when auth is configured). Its value proves WHICH actor a record/create attributes
// the write to — the durable system actor ('system') or the triggering user's id.
const runAsCreatedByTable = {
  id: 1,
  name: 'tickets',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const },
    { id: 2, name: 'status', type: 'single-line-text' as const },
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

// ── A help desk filing inbound mail as tickets (CREATE-007) ────────────────
const HELP_DESK_APP = {
  name: 'help-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [
        { id: 1, name: 'subject', type: 'single-line-text' as const },
        { id: 2, name: 'body', type: 'rich-text' as const },
        { id: 3, name: 'reference', type: 'url' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'file-inbound-mail',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'fileTicket',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'tickets',
            data: {
              subject: '{{trigger.data.body.subject}}',
              body: '{{trigger.data.body.html}}',
              reference: '{{trigger.data.body.link}}',
            },
          },
        },
      ],
    },
  ],
}

// ── A chained run in flight when the server stops (CREATE-006) ─────────────
//
// An order opens its invoice through an automation's `create` step, which
// starts the invoice automation in the background; that one waits three
// seconds before marking the invoice Sent. Stopping the server inside those
// three seconds is the moment the background run must not be dropped.
const ORDER_DESK_APP = `name: order-desk
tables:
  - id: 1
    name: orders
    permissions: { read: all, create: all, update: all, delete: all }
    fields:
      - { id: 1, name: reference, type: single-line-text }
  - id: 2
    name: invoices
    permissions: { read: all, create: all, update: all, delete: all }
    fields:
      - { id: 1, name: order_reference, type: single-line-text }
      - { id: 2, name: status, type: single-line-text }
automations:
  - name: invoice-new-order
    trigger: { type: record, table: orders, events: [create] }
    actions:
      - name: openInvoice
        type: record
        operator: create
        props:
          table: invoices
          data: { order_reference: '{{trigger.data.record.reference}}', status: Draft }
  - name: send-new-invoice
    trigger: { type: record, table: invoices, events: [create] }
    actions:
      - { name: settle, type: delay, operator: wait, props: { duration: 3s } }
      - name: markSent
        type: record
        operator: update
        props:
          table: invoices
          filter:
            conditions:
              - { field: id, operator: equals, value: '{{trigger.data.record.id}}' }
          data: { status: Sent }
`

/** The status and error of each run of one automation, read from the SQLite file. */
const runsOf = async (db: SqliteTestManager, automation: string) =>
  (
    await db.executeQuery(
      `SELECT r.status AS status, r.error AS error FROM system_automation_runs r
         JOIN system_automation_definitions d ON d.id = r.automation_id
        WHERE d.name = ?`,
      [automation]
    )
  ).rows as { status: string; error: string | null }[]

const UNFINISHED = ['pending', 'queued', 'running', 'retrying']

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-CREATE: Record Create Action', () => {
  test(
    'APP-AUTOMATION-ACTION-RECORD-CREATE-001: Record action supports the create operator',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation with a record create action that inserts a contact
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'email', type: 'email' },
            ],
          },
        ],
        automations: [
          {
            name: 'create-contact',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'createRecord',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'contacts',
                  data: {
                    name: '{{trigger.data.body.name}}',
                    email: '{{trigger.data.body.email}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered to create a contact
      const response = await request.post('/api/automations/create-contact/webhook', {
        data: { name: 'Alice Johnson', email: 'alice@example.com' },
      })

      // THEN: The webhook succeeds AND the row was persisted with rendered template values.
      // Why: status 200 alone would pass against a no-op handler — the readback block
      // is what proves the record.create action actually wrote to the DB with the
      // {{trigger.data.*}} templates correctly resolved.
      expect(response.status()).toBe(200)

      const rows = await executeQuery(`SELECT name, email FROM contacts WHERE name = $1`, [
        'Alice Johnson',
      ])
      expect(rows.rows).toHaveLength(1)
      expect(rows.rows[0].name).toBe('Alice Johnson')
      expect(rows.rows[0].email).toBe('alice@example.com')

      // Count — exactly one insert, no duplicates
      const count = await executeQuery(`SELECT COUNT(*)::int AS c FROM contacts`)
      expect(count.rows[0].c).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-CREATE-002: create operator requires data to be provided',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: A record create action without the `data` prop is configured
      // THEN: Schema validation rejects at startup. We assert this at decode time
      // (rather than at runtime) for two reasons: (1) it's the same contract the
      // REGRESSION step asserts, so the two tests stay consistent; (2) failing
      // earlier means a misconfigured automation never gets a webhook handler
      // mounted, so callers can't observe an inconsistent partial-success.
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
              name: 'create-no-data',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'createRecord',
                  type: 'record',
                  operator: 'create',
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
    'APP-AUTOMATION-ACTION-RECORD-CREATE-003: a record created by the create operator leaves an audit-trail entry attributed to no user',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a webhook automation whose record/create OMITS runAs, so the row
      // is written by the system actor — which is not a row in the user table,
      // while the audit table's user column references that table
      await startServerWithSchema({
        name: 'audit-trail-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'email', type: 'email' },
            ],
          },
        ],
        automations: [
          {
            name: 'capture-lead',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'createRecord',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'contacts',
                  data: {
                    name: '{{trigger.data.body.name}}',
                    email: '{{trigger.data.body.email}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: the automation creates a contact
      const response = await request.post('/api/automations/capture-lead/webhook', {
        data: { name: 'Priya Raman', email: 'priya@example.com' },
      })
      expect(response.status()).toBe(200)

      // THEN: the record exists (positive control — without it, a missing audit
      // entry could mean the action never ran at all)
      const contact = await executeQuery(`SELECT id FROM contacts WHERE email = $1`, [
        'priya@example.com',
      ])
      expect(contact.rows).toHaveLength(1)

      // AND: exactly one `create` audit entry names that record, and it names no user. The audit
      // write is non-fatal by design, so the record lands either way: only the entry itself shows
      // it was written.
      const audit = await executeQuery(
        `SELECT user_id FROM system.activity_logs
          WHERE table_name = 'contacts' AND action = 'create' AND record_id = $1`,
        [String(contact.rows[0].id)]
      )
      expect(audit.rows).toEqual([{ user_id: null }])
    }
  )

  // ============================================================================
  // SQLite-engine parity probe
  //
  // The PG @spec tests above exercise the `record.create` action against the Postgres-backed
  // dynamic-record write path. The DynamicRecordRepository INSERT path is dialect-resolved, but
  // Postgres alone does not reach the SQLite branch. This @spec locks the SQLite write path so a
  // future edit that introduces dialect-specific SQL on the record-create INSERT fails CI.
  // ============================================================================
  test(
    'APP-AUTOMATION-ACTION-RECORD-CREATE-SQLITE-001: create operator persists a record under the SQLite engine',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A zero-config SQLite app with a webhook automation whose
      // record.create action inserts a contact, templating the trigger body
      // into the row — exercises the SQLite branch of the dynamic-record
      // INSERT path used by every record write action (create/update/upsert).
      await startServerWithSchema(
        {
          name: 'sqlite-record-create',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'contacts',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'email', type: 'email' },
              ],
            },
          ],
          automations: [
            {
              name: 'create-contact-sqlite',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'createRecord',
                  type: 'record',
                  operator: 'create',
                  props: {
                    table: 'contacts',
                    data: {
                      name: '{{trigger.data.body.name}}',
                      email: '{{trigger.data.body.email}}',
                    },
                  },
                },
              ],
            },
          ],
        },
        { databaseEngine: 'sqlite' }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered to create a contact under SQLite
      const response = await request.post('/api/automations/create-contact-sqlite/webhook', {
        data: { name: 'Alice Johnson', email: 'alice@example.com' },
      })

      // THEN: The webhook succeeds AND the row materializes with the rendered
      // template values. Reading back through the records API (rather than a
      // PG-schema-qualified raw query) keeps the assertion dialect-agnostic
      // while still proving the SQLite INSERT actually persisted.
      expect(response.status()).toBe(200)

      const recordsResponse = await request.get('/api/tables/contacts/records')
      const records = await recordsResponse.json()
      expect(records.records).toHaveLength(1)
      expect(records.records[0].fields.name).toBe('Alice Johnson')
      expect(records.records[0].fields.email).toBe('alice@example.com')
    }
  )

  // ── runAs: action-ownership attribution (DEC-049) ──
  //
  // `handleRecordCreate` resolves the actor that `created_by` records from `runAs` and
  // `automation.userId`.

  test(
    'APP-AUTOMATION-ACTION-RECORD-RUN-AS-001: record/create with runAs=triggering-user stamps created-by with the authenticated webhook caller',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a tickets table with a NOT-NULL created_by authorship column and an
      // automation whose record/create action opts into runAs: 'triggering-user'.
      await startServerWithSchema({
        name: 'runas-create-app',
        auth: runAsAuthConfig,
        tables: [runAsCreatedByTable],
        automations: [
          {
            name: 'log-ticket',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'createTicket',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'tickets',
                  data: { title: '{{trigger.data.title}}', status: 'open' },
                  runAs: 'triggering-user',
                },
              },
            ],
          },
        ],
      } as never)

      // The webhook is called by an admin presenting her API key, so the automation
      // carries that admin's userId as the triggering user. Her session cookie
      // alone would name nobody on this public webhook.
      const { user } = await createAuthenticatedAdmin({
        email: 'author@example.com',
        password: 'SecurePass123!',
        name: 'Author',
      })
      const callAsAuthor = await keyHolderCaller(request)

      // WHEN: the admin triggers the automation with her key
      const response = await callAsAuthor('/api/automations/log-ticket/webhook', {
        data: { title: 'attributed ticket' },
      })
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.status).not.toBe('failed')

      // THEN: the created row's created_by is the TRIGGERING USER's id — NOT the system actor
      // ('system').
      const row = await executeQuery(`SELECT created_by FROM tickets WHERE title = $1`, [
        'attributed ticket',
      ])
      expect(row.created_by).toBe(user.id)
      expect(row.created_by).not.toBe('system')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-RUN-AS-002: record/create with runAs=triggering-user falls back to the system actor for a user-less trigger',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the SAME runAs: 'triggering-user' create automation, but no
      // authenticated caller — a user-less trigger (anonymous webhook, like cron).
      await startServerWithSchema({
        name: 'runas-fallback-app',
        auth: runAsAuthConfig,
        tables: [runAsCreatedByTable],
        automations: [
          {
            name: 'log-ticket',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'createTicket',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'tickets',
                  data: { title: '{{trigger.data.title}}', status: 'open' },
                  runAs: 'triggering-user',
                },
              },
            ],
          },
        ],
      } as never)

      // WHEN: the webhook is triggered ANONYMOUSLY (no key → no triggering user)
      const response = await request.post('/api/automations/log-ticket/webhook', {
        data: { title: 'systemic ticket' },
      })
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.status).not.toBe('failed')

      // THEN: with no triggering user, authorship falls back to the durable system
      // actor — the row is still written (NOT NULL satisfied) and created_by is the
      // system id. This locks the fallback half of the contract (runAs never fails
      // a user-less trigger; it degrades to system authority).
      const row = await executeQuery(`SELECT created_by FROM tickets WHERE title = $1`, [
        'systemic ticket',
      ])
      expect(row.created_by).not.toBeNull()
      expect(row.created_by).toBe('system')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-RUN-AS-003: record/create WITHOUT runAs attributes to the system actor even when a triggering user exists (backward-compatible default)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a legacy automation whose record/create OMITS runAs entirely.
      await startServerWithSchema({
        name: 'runas-default-app',
        auth: runAsAuthConfig,
        tables: [runAsCreatedByTable],
        automations: [
          {
            name: 'log-ticket',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'createTicket',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'tickets',
                  data: { title: '{{trigger.data.title}}', status: 'open' },
                },
              },
            ],
          },
        ],
      } as never)

      // A triggering user IS present (an admin calling with her API key).
      const { user } = await createAuthenticatedAdmin({
        email: 'legacy@example.com',
        password: 'SecurePass123!',
        name: 'Legacy',
      })
      const callAsLegacy = await keyHolderCaller(request)

      // WHEN: the admin triggers the legacy (no-runAs) automation with her key
      const response = await callAsLegacy('/api/automations/log-ticket/webhook', {
        data: { title: 'legacy ticket' },
      })
      expect(response.status()).toBe(200)

      // THEN: authorship is STILL the system actor. Omitting runAs must NEVER silently attribute
      // writes to the triggering user — the default is the system-authority write.
      const row = await executeQuery(`SELECT created_by FROM tickets WHERE title = $1`, [
        'legacy ticket',
      ])
      expect(row.created_by).toBe('system')
      expect(row.created_by).not.toBe(user.id)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-RUN-AS-004: record/create with runAs=triggering-user attributes the triggering user under the SQLite engine',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the runAs: 'triggering-user' create automation under the SQLite
      // engine — proving the actor-selection is dialect-agnostic (it is a pure
      // application-layer choice, not dialect-specific SQL).
      await startServerWithSchema(
        {
          name: 'runas-sqlite-app',
          auth: runAsAuthConfig,
          tables: [runAsCreatedByTable],
          automations: [
            {
              name: 'log-ticket',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'createTicket',
                  type: 'record',
                  operator: 'create',
                  props: {
                    table: 'tickets',
                    data: { title: '{{trigger.data.title}}', status: 'open' },
                    runAs: 'triggering-user',
                  },
                },
              ],
            },
          ],
        } as never,
        { databaseEngine: 'sqlite' }
      )
      const { user } = await createAuthenticatedAdmin({
        email: 'sqlite-author@example.com',
        password: 'SecurePass123!',
        name: 'SqliteAuthor',
      })
      const callAsAuthor = await keyHolderCaller(request)

      // WHEN: the admin triggers the automation with her key
      const response = await callAsAuthor('/api/automations/log-ticket/webhook', {
        data: { title: 'sqlite ticket' },
      })
      expect(response.status()).toBe(200)

      // THEN: reading back through the records API (dialect-agnostic — the record
      // transformer surfaces createdBy at root level), the created record is
      // attributed to the triggering user, not the system actor.
      const recordsResponse = await request.get('/api/tables/tickets/records')
      const records = await recordsResponse.json()
      expect(records.records).toHaveLength(1)
      expect(records.records[0].createdBy).toBe(user.id)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-RECORD-CREATE-REGRESSION: user can complete full record create workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      signOut,
      startServerWithSchema,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      test.setTimeout(120_000)

      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'email', type: 'email' },
            ],
          },
        ],
        automations: [
          {
            name: 'create-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'createRecord',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'contacts',
                  data: { name: '{{trigger.data.name}}', email: '{{trigger.data.email}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-RECORD-CREATE-001: create operator works', async () => {
        const response = await request.post('/api/automations/create-test/webhook', {
          data: { name: 'Bob', email: 'bob@example.com' },
        })
        expect(response.status()).toBe(200)

        const rows = await executeQuery(`SELECT name, email FROM contacts WHERE name = $1`, ['Bob'])
        expect(rows.rows).toHaveLength(1)
        expect(rows.rows[0].email).toBe('bob@example.com')
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-CREATE-003: the created record leaves a user-less audit entry', async () => {
        const contact = await executeQuery(`SELECT id FROM contacts WHERE name = $1`, ['Bob'])
        const audit = await executeQuery(
          `SELECT user_id FROM system.activity_logs
            WHERE table_name = 'contacts' AND action = 'create' AND record_id = $1`,
          [String(contact.rows[0].id)]
        )
        expect(audit.rows).toEqual([{ user_id: null }])
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-CREATE-002: requires data prop', async () => {
        // Missing data prop should be rejected at schema validation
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
                    name: 'create',
                    type: 'record',
                    operator: 'create',
                    props: { table: 'contacts' },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow()
      })

      // The `contacts` table above is table id 1; every re-boot below re-declares
      // it unchanged so adding `tickets` stays an additive migration rather than
      // reading as a rename of id 1.
      const contactsTable = {
        id: 1,
        name: 'contacts',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const },
          { id: 2, name: 'email', type: 'email' as const },
        ],
      }
      const ticketsTable = {
        id: 7,
        name: 'tickets',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const },
          { id: 2, name: 'status', type: 'single-line-text' as const },
          { id: 3, name: 'created_by', type: 'created-by' as const },
        ],
      }
      const ticketAction = (runAs?: 'triggering-user') => ({
        name: 'createTicket',
        type: 'record' as const,
        operator: 'create' as const,
        props: {
          table: 'tickets',
          data: { title: '{{trigger.data.title}}', status: 'open' },
          ...(runAs ? { runAs } : {}),
        },
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-RUN-AS-001 + APP-AUTOMATION-ACTION-RECORD-RUN-AS-003: runAs attributes the caller, omitting it stays system', async () => {
        // Both automations run in the SAME boot off the SAME caller, so the
        // two rows differ in exactly one input — whether `runAs` is declared.
        // That mutual control is what makes each half falsifiable.
        await startServerWithSchema({
          name: 'runas-create-regression',
          auth: { strategies: [{ type: 'emailAndPassword' }], apiKeys: true },
          tables: [contactsTable, ticketsTable],
          automations: [
            {
              name: 'log-ticket-runas',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [ticketAction('triggering-user')],
            },
            {
              name: 'log-ticket-legacy',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [ticketAction()],
            },
          ],
        } as never)
        const { user } = await createAuthenticatedAdmin({
          email: 'runas-author@example.com',
          password: 'SecurePass123!',
          name: 'RunAs Author',
        })
        // The caller names herself with her key: a public webhook takes no
        // caller from a session cookie.
        const callAsAuthor = await keyHolderCaller(request)

        const attributed = await callAsAuthor('/api/automations/log-ticket-runas/webhook', {
          data: { title: 'attributed ticket' },
        })
        expect(attributed.status()).toBe(200)
        const legacy = await callAsAuthor('/api/automations/log-ticket-legacy/webhook', {
          data: { title: 'legacy ticket' },
        })
        expect(legacy.status()).toBe(200)

        const attributedRow = await executeQuery(
          `SELECT created_by FROM tickets WHERE title = $1`,
          ['attributed ticket']
        )
        expect(attributedRow.created_by).toBe(user.id)

        // Omitting runAs must NEVER silently attribute to the caller — this is
        // the backward-compatibility half of DEC-049.
        const legacyRow = await executeQuery(`SELECT created_by FROM tickets WHERE title = $1`, [
          'legacy ticket',
        ])
        expect(legacyRow.created_by).toBe('system')
        expect(legacyRow.created_by).not.toBe(user.id)
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-RUN-AS-002: a user-less trigger falls back to the system actor', async () => {
        // Same server, same runAs automation as the step above — only the
        // caller changes. Signing out is what makes the trigger user-less, so
        // this runs after the authenticated assertions.
        await signOut()

        const response = await request.post('/api/automations/log-ticket-runas/webhook', {
          data: { title: 'systemic ticket' },
        })
        expect(response.status()).toBe(200)

        const row = await executeQuery(`SELECT created_by FROM tickets WHERE title = $1`, [
          'systemic ticket',
        ])
        // The row is still written (the NOT NULL authorship column is
        // satisfied) — runAs degrades to system authority, it does not fail.
        expect(row.created_by).toBe('system')
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-CREATE-SQLITE-001: the create operator persists under SQLite', async () => {
        // The two SQLite steps run LAST: the `executeQuery` fixture follows the
        // engine of the most recent boot, so a Postgres step after a SQLite
        // boot would read the SQLite file and miss its own tables.
        await startServerWithSchema(
          {
            name: 'sqlite-record-create-regression',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [contactsTable],
            automations: [
              {
                name: 'create-contact-sqlite',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'createRecord',
                    type: 'record',
                    operator: 'create',
                    props: {
                      table: 'contacts',
                      data: {
                        name: '{{trigger.data.body.name}}',
                        email: '{{trigger.data.body.email}}',
                      },
                    },
                  },
                ],
              },
            ],
          },
          { databaseEngine: 'sqlite' }
        )
        await createAuthenticatedAdmin({ email: 'sqlite-create-admin@example.com' })

        const response = await request.post('/api/automations/create-contact-sqlite/webhook', {
          data: { name: 'Alice Johnson', email: 'alice@example.com' },
        })
        expect(response.status()).toBe(200)

        const records = await (await request.get('/api/tables/contacts/records')).json()
        expect(records.records).toHaveLength(1)
        expect(records.records[0].fields.name).toBe('Alice Johnson')
        expect(records.records[0].fields.email).toBe('alice@example.com')
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-RUN-AS-004: runAs attribution is dialect-agnostic under SQLite', async () => {
        await startServerWithSchema(
          {
            name: 'runas-sqlite-regression',
            auth: { strategies: [{ type: 'emailAndPassword' }], apiKeys: true },
            tables: [contactsTable, ticketsTable],
            automations: [
              {
                name: 'log-ticket-runas',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [ticketAction('triggering-user')],
              },
            ],
          } as never,
          { databaseEngine: 'sqlite' }
        )
        const { user } = await createAuthenticatedAdmin({
          email: 'sqlite-runas-author@example.com',
          password: 'SecurePass123!',
          name: 'SQLite RunAs Author',
        })
        const callAsAuthor = await keyHolderCaller(request)

        const response = await callAsAuthor('/api/automations/log-ticket-runas/webhook', {
          data: { title: 'sqlite ticket' },
        })
        expect(response.status()).toBe(200)

        // Read through the records API — the transformer surfaces createdBy at
        // root level on both dialects.
        const records = await (await request.get('/api/tables/tickets/records')).json()
        expect(records.records).toHaveLength(1)
        expect(records.records[0].createdBy).toBe(user.id)
      })

      // ── Story 2: APP-AUTOMATION-ACTION-RECORD-CREATE-REGRESSION-2
      {
        await test.step('APP-AUTOMATION-ACTION-RECORD-CREATE-REGRESSION-2: a lead captured by webhook is logged by the lead automation and referenced by id', async () => {
          await startServerWithSchema(leadRecipesApp, { freshDatabase: true })
          await createAuthenticatedAdmin()
          await request.post('/api/automations/capture-lead-from-webhook/webhook', {
            data: { name: 'Inès Carvalho', email: 'ines.carvalho@example.com' },
          })
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-CREATE-004: the lead automation runs', async () => {
          await expect
            .poll(async () => {
              const rows = await executeQuery(
                "SELECT COUNT(*)::int AS c FROM activity_log WHERE automation = 'log-new-lead'"
              )
              return rows.rows[0].c
            })
            .toBe(1)
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-CREATE-005: the capture log names the lead id', async () => {
          const lead = await executeQuery("SELECT id FROM leads WHERE name = 'Inès Carvalho'")
          const log = await executeQuery(
            "SELECT detail FROM activity_log WHERE automation = 'capture-lead-from-webhook'"
          )
          expect(log.rows[0].detail).toBe(`lead ${lead.rows[0].id}`)
        })
      }

      await test.step('APP-AUTOMATION-ACTION-RECORD-CREATE-007: a create step cleans a rich-text field and checks a url field as the records API does', async () => {
        await startServerWithSchema(HELP_DESK_APP, { freshDatabase: true })
        await createAuthenticatedAdmin({ email: 'support-lead@help-desk.example' })

        const filed = await request.post('/api/automations/file-inbound-mail/webhook', {
          data: {
            subject: 'Invoice question',
            html: '<p>Hello,</p><script>window.__mail = 1</script><p onclick="window.__mail = 2">See attached.</p>',
            link: 'https://mail.help-desk.example/m/4471',
          },
        })
        expect(filed.status()).toBe(200)
        const ticket = await executeQuery(
          "SELECT body FROM tickets WHERE subject = 'Invoice question'"
        )
        expect(ticket.rows[0]?.body).toBe('<p>Hello,</p><p>See attached.</p>')

        await request.post('/api/automations/file-inbound-mail/webhook', {
          data: { subject: 'Urgent', html: '<p>Click.</p>', link: 'javascript:alert(1)' },
        })
        await expect
          .poll(async () => (await getLatestRunByName(executeQuery, 'file-inbound-mail')).status)
          .toBe('failed')
        expect((await getLatestRunByName(executeQuery, 'file-inbound-mail')).error).toContain(
          "Invalid URL format for field 'reference'"
        )
        const urgent = await executeQuery(
          "SELECT COUNT(*)::int AS c FROM tickets WHERE subject = 'Urgent'"
        )
        expect(urgent.rows[0]?.c).toBe(0)
      })

      // ── Story 3: APP-AUTOMATION-ACTION-RECORD-CREATE-REGRESSION-3
      {
        const { dir, server, db } =
          await test.step('APP-AUTOMATION-ACTION-RECORD-CREATE-REGRESSION-3: an operator stops the server while a chained invoice run waits, and run history says how it ended', async () => {
            const dir = await mkdtemp(join(tmpdir(), 'sovrium-order-desk-'))
            const configPath = join(dir, 'app.yaml')
            const dataDir = join(dir, '.sovrium')
            await writeFile(configPath, ORDER_DESK_APP, 'utf-8')
            const server = await startCliWithConfigFile(configPath, { port: 0, dataDir })
            const db = new SqliteTestManager(join(dataDir, 'database.db'))
            return { dir, server, db }
          })

        try {
          await test.step('APP-AUTOMATION-ACTION-RECORD-CREATE-006: the waiting run is finished or recorded as stopped', async () => {
            await fetch(`${server.url}/api/tables/orders/records`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ fields: { reference: 'ORD-4471' } }),
            })
            await expect.poll(async () => (await runsOf(db, 'send-new-invoice')).length).toBe(1)
            await server.cleanup()
            const [run] = await runsOf(db, 'send-new-invoice')
            expect(UNFINISHED).not.toContain(run!.status)
          })
        } finally {
          await server.cleanup()
          await rm(dir, { recursive: true, force: true })
        }
      }
    }
  )

  // ── A record an automation creates is a record like any other ─────────────
  //
  // A write by an automation step dispatches the record triggers of its table exactly as the same
  // write through the records API does. What stops a chain from running away is the record-event
  // loop rule (a visible self-loop is refused at validation, a hidden cycle stops at the depth
  // limit), not a silent exemption for automation writes.

  const leadRecipesApp = {
    name: 'lead-recipes',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    tables: [
      {
        id: 1,
        name: 'leads',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const },
          { id: 2, name: 'email', type: 'email' as const },
        ],
      },
      {
        id: 2,
        name: 'activity_log',
        fields: [
          { id: 1, name: 'automation', type: 'single-line-text' as const },
          { id: 2, name: 'detail', type: 'single-line-text' as const },
        ],
      },
    ],
    automations: [
      {
        name: 'capture-lead-from-webhook',
        trigger: { type: 'webhook' as const, method: 'POST' as const },
        actions: [
          {
            name: 'createLead',
            type: 'record' as const,
            operator: 'create' as const,
            props: {
              table: 'leads',
              data: { name: '{{trigger.data.body.name}}', email: '{{trigger.data.body.email}}' },
            },
          },
          {
            name: 'logCapture',
            type: 'record' as const,
            operator: 'create' as const,
            props: {
              table: 'activity_log',
              data: {
                automation: 'capture-lead-from-webhook',
                detail: 'lead {{createLead.result.id}}',
              },
            },
          },
        ],
      },
      {
        name: 'log-new-lead',
        trigger: { type: 'record' as const, table: 'leads', events: ['create' as const] },
        actions: [
          {
            name: 'logLead',
            type: 'record' as const,
            operator: 'create' as const,
            props: {
              table: 'activity_log',
              data: { automation: 'log-new-lead', detail: '{{trigger.data.record.name}}' },
            },
          },
        ],
      },
    ],
  }

  test(
    'APP-AUTOMATION-ACTION-RECORD-CREATE-004: a record created by an automation step starts the record automations of its table',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a webhook recipe that creates a lead, and a second automation
      // that logs every new lead
      await startServerWithSchema(leadRecipesApp)
      await createAuthenticatedAdmin()

      // THEN (control): a lead posted to the records API is logged
      await request.post('/api/tables/leads/records', {
        data: { fields: { name: 'Sofia Ricci', email: 'sofia.ricci@example.com' } },
      })
      await expect
        .poll(async () => {
          const rows = await executeQuery(
            "SELECT COUNT(*)::int AS c FROM activity_log WHERE automation = 'log-new-lead' AND detail = 'Sofia Ricci'"
          )
          return rows.rows[0].c
        })
        .toBe(1)

      // WHEN: a lead arrives through the webhook recipe instead
      const response = await request.post('/api/automations/capture-lead-from-webhook/webhook', {
        data: { name: 'Inès Carvalho', email: 'ines.carvalho@example.com' },
      })
      expect(response.status()).toBe(200)

      // THEN: the new lead is logged by `log-new-lead` too
      await expect
        .poll(async () => {
          const rows = await executeQuery(
            "SELECT COUNT(*)::int AS c FROM activity_log WHERE automation = 'log-new-lead' AND detail = 'Inès Carvalho'"
          )
          return rows.rows[0].c
        })
        .toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-CREATE-005: the create step output carries the new record id for a later step',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the webhook recipe, whose second step logs `lead {{createLead.result.id}}`
      await startServerWithSchema(leadRecipesApp)
      await createAuthenticatedAdmin()

      // WHEN: a lead arrives through the webhook
      const response = await request.post('/api/automations/capture-lead-from-webhook/webhook', {
        data: { name: 'Inès Carvalho', email: 'ines.carvalho@example.com' },
      })
      expect(response.status()).toBe(200)

      // THEN: the log line names the id the lead was stored under
      const lead = await executeQuery("SELECT id FROM leads WHERE name = 'Inès Carvalho'")
      const log = await executeQuery(
        "SELECT detail FROM activity_log WHERE automation = 'capture-lead-from-webhook'"
      )
      expect(log.rows).toHaveLength(1)
      expect(log.rows[0].detail).toBe(`lead ${lead.rows[0].id}`)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-CREATE-006: a run an automation write started is finished or recorded as stopped when the server shuts down, never left running',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      test.setTimeout(60_000)
      // GIVEN: an order desk whose invoice automation, started by another
      // automation's `create` step, is waiting before it marks the invoice Sent
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-order-desk-'))
      const configPath = join(dir, 'app.yaml')
      const dataDir = join(dir, '.sovrium')
      await writeFile(configPath, ORDER_DESK_APP, 'utf-8')
      const server = await startCliWithConfigFile(configPath, { port: 0, dataDir })
      const db = new SqliteTestManager(join(dataDir, 'database.db'))
      try {
        const created = await fetch(`${server.url}/api/tables/orders/records`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fields: { reference: 'ORD-4471' } }),
        })
        expect(created.status).toBe(201)
        await expect
          .poll(async () => (await runsOf(db, 'send-new-invoice')).map((run) => run.status))
          .toEqual(['running'])

        // WHEN: the operator stops the server while that run waits
        await server.cleanup()

        // THEN: the run was either finished before the process exited…
        const [run] = await runsOf(db, 'send-new-invoice')
        expect(run).toBeDefined()
        expect(UNFINISHED).not.toContain(run!.status)
        // …or recorded as stopped by the shutdown, saying so
        if (run!.status !== 'completed') {
          expect(run!.error ?? '').toMatch(/shut ?down|stopp/i)
        }
      } finally {
        await server.cleanup()
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-CREATE-007: a create step cleans a rich-text field and checks a url field as the records API does, failing the run with the url field’s message when an address is not a web address',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a help desk whose inbound-mail webhook files each message as a ticket,
      // the message's HTML as the ticket body and its link as the ticket's reference
      await startServerWithSchema(HELP_DESK_APP)
      await createAuthenticatedAdmin({ email: 'support-lead@help-desk.example' })

      // WHEN: a message arrives whose HTML carries a script and a handler
      const filed = await request.post('/api/automations/file-inbound-mail/webhook', {
        data: {
          subject: 'Invoice question',
          html: '<p>Hello,</p><script>window.__mail = 1</script><p onclick="window.__mail = 2">See attached.</p>',
          link: 'https://mail.help-desk.example/m/4471',
        },
      })

      // THEN: the ticket is filed with its body cleaned as the records API cleans it
      expect(filed.status()).toBe(200)
      const ticket = await executeQuery(
        "SELECT body FROM tickets WHERE subject = 'Invoice question'"
      )
      expect(ticket.rows[0]?.body).toBe('<p>Hello,</p><p>See attached.</p>')

      // WHEN: a message arrives whose link is a script address
      await request.post('/api/automations/file-inbound-mail/webhook', {
        data: { subject: 'Urgent', html: '<p>Click.</p>', link: 'javascript:alert(1)' },
      })

      // THEN: the run fails with the url field's message, and no ticket is filed
      await expect
        .poll(async () => (await getLatestRunByName(executeQuery, 'file-inbound-mail')).status)
        .toBe('failed')
      expect((await getLatestRunByName(executeQuery, 'file-inbound-mail')).error).toContain(
        "Invalid URL format for field 'reference'"
      )
      const urgent = await executeQuery(
        "SELECT COUNT(*)::int AS c FROM tickets WHERE subject = 'Urgent'"
      )
      expect(urgent.rows[0]?.c).toBe(0)
    }
  )
})
