/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Record Read Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-RECORD-READ
 * Source: docs/user-stories/as-developer/automations/actions/record/read.md
 *
 * ── One row, by its primary key (DEC-110) ────────────────────────────────────
 * Ordering is a property of a set, so a filtered read belongs to the sibling `record/list`
 * operator, which owns `sort`, `limit`, `offset` and `fields` alongside `filter`.
 *
 * `read` is therefore primary-key-only: `id` is REQUIRED and `filter` is REFUSED. Both halves of
 * that are pinned below (-002, -003), because a schema that merely stopped USING `filter` while
 * still accepting it would leave a config silently reading by a primary key that resolves to
 * nothing.
 *
 * ── Why -003 boots a server instead of decoding a struct ─────────────────────
 *
 * A bare `Schema.Struct` decode does NOT reject an excess property — it drops
 * it silently. Only the app-level validation `startServerWithSchema` runs
 * reports `Unknown property 'filter'`, so the refusal has to be observed
 * through a boot attempt.
 */

const contactsTable = {
  id: 1,
  name: 'contacts',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const },
    { id: 2, name: 'city', type: 'single-line-text' as const },
  ],
}

/** Three contacts, so "returned the right ONE" is distinguishable from "returned rows". */
const seedContacts = async (executeQuery: (sql: string) => Promise<unknown>): Promise<void> => {
  await executeQuery(
    "INSERT INTO contacts (name, city) VALUES ('Alice Martin', 'Nantes'), ('Bruno Keller', 'Lyon'), ('Chloe Devos', 'Lille')"
  )
}

type ReadOutput = {
  readonly output: {
    readonly record?: Readonly<Record<string, unknown>>
    readonly records: readonly Readonly<Record<string, unknown>>[]
  }
}

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-READ: Record Read Action', () => {
  test(
    'APP-AUTOMATION-ACTION-RECORD-READ-001: read returns the row whose primary key equals props.id',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: three contacts and an automation reading one by primary key,
      // with the id wired from the webhook payload
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [contactsTable],
        automations: [
          {
            name: 'read-contact',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'readRecord',
                type: 'record',
                operator: 'read',
                props: { table: 'contacts', id: '{{trigger.data.contactId}}' },
              },
              respondWithStepOutput('{{steps.readRecord}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      await seedContacts(executeQuery)

      // WHEN: the caller asks for the SECOND contact by id
      const response = await request.post('/api/automations/read-contact/webhook', {
        data: { contactId: '2' },
      })

      // THEN: exactly that row comes back — one record, and it is Bruno's. Asserting the count as
      // well as the identity is what separates "read the right row" from "read the table and
      // happened to surface a match first".
      expect(response.status()).toBe(200)
      const body = (await response.json()) as ReadOutput
      expect(body.output.records).toHaveLength(1)
      // The step output carries the records API's single-record shape, so the
      // id is a string and the columns sit both at the top level and under
      // `fields`.
      expect(body.output.record).toMatchObject({
        id: '2',
        name: 'Bruno Keller',
        city: 'Lyon',
        fields: { name: 'Bruno Keller', city: 'Lyon' },
      })

      // AND: the two rows that do NOT carry that primary key are absent from
      // the payload entirely. Without this, a handler that returned the whole
      // table would still satisfy the `record` assertion above via `records[0]`.
      const text = JSON.stringify(body)
      expect(text).not.toContain('Alice Martin')
      expect(text).not.toContain('Chloe Devos')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-READ-002: read without props.id is rejected at config decode',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a `read` action carrying only a table name
      // THEN: the app refuses to start, and the refusal names `id`. `id` is
      // required by the schema, so a read with nothing to read by never gets a
      // webhook handler mounted — the misconfiguration surfaces at
      // `sovrium validate` rather than as a runtime failure on the first
      // trigger. Matching the message rather than accepting any throw keeps
      // this from passing on an unrelated boot failure.
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [contactsTable],
          automations: [
            {
              name: 'read-no-id',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'readRecord',
                  type: 'record',
                  operator: 'read',
                  props: { table: 'contacts' },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/Missing key[\s\S]*\["props"\]\["id"\]/)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-READ-003: read carrying props.filter is rejected at config decode',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a `read` carrying both the required `id` AND a `filter`
      // THEN: the app refuses to start, naming `filter` as the unknown property. Refusing rather
      // than IGNORING it is the load-bearing half: a schema that silently dropped the `filter`
      // would boot the config and quietly read by primary key instead of by the condition its
      // author wrote, returning the wrong row rather than an error.
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [contactsTable],
          automations: [
            {
              name: 'read-with-filter',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'readRecord',
                  type: 'record',
                  operator: 'read',
                  props: {
                    table: 'contacts',
                    id: '{{trigger.data.contactId}}',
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
      ).rejects.toThrow(/Unknown property 'filter'[\s\S]*Accepted here: table, organization, id/)
    }
  )

  // ── A user field reads as the person (APP-AUTOMATION-ACTION-RECORD-READ-004)
  //
  // `read` hands a `user` field over as a record trigger does: the person, with the field itself
  // still rendering as the id. `record/list` pins the same rule, the batched lookup and the
  // reader scope (-015..-017).

  test(
    'APP-AUTOMATION-ACTION-RECORD-READ-004: a user field on the read record reads as the person, while the field itself still renders as the account id',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery, signUp }) => {
      // GIVEN: a support desk where each ticket has an assignee, and an
      // automation that reads one ticket and answers who to notify
      await startServerWithSchema({
        name: 'support-desk',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [
              { id: 1, name: 'subject', type: 'single-line-text' },
              { id: 2, name: 'assignee', type: 'user', allowMultiple: false },
            ],
          },
        ],
        automations: [
          {
            name: 'notify-assignee',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'readTicket',
                type: 'record',
                operator: 'read',
                props: { table: 'tickets', id: '{{trigger.data.ticket}}' },
              },
              respondWithStepOutput({
                assignee: '{{steps.readTicket.record.assignee}}',
                name: '{{steps.readTicket.record.assignee.name}}',
                address: '{{steps.readTicket.record.assignee.email}}',
              }),
            ],
          },
          {
            name: 'read-ticket',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'readTicket',
                type: 'record',
                operator: 'read',
                props: { table: 'tickets', id: '{{trigger.data.ticket}}' },
              },
              respondWithStepOutput('{{steps.readTicket}}'),
            ],
          },
        ],
      })
      const sami = await signUp({
        email: 'sami.haddad@support.example',
        password: 'SecurePass123!',
        name: 'Sami Haddad',
      })
      await createAuthenticatedAdmin()
      await executeQuery(
        `INSERT INTO tickets (subject, assignee) VALUES ('Invoice PDF is blank', '${sami.user.id}')`
      )

      // WHEN: the ticket is read and its assignee notified
      const notify = await request.post('/api/automations/notify-assignee/webhook', {
        data: { ticket: '1' },
      })

      // THEN: the assignee's name and email render, and the field itself
      // renders as the account id it stores
      const output = ((await notify.json()) as { output: Record<string, string> }).output
      expect(output).toEqual({
        assignee: sami.user.id,
        name: 'Sami Haddad',
        address: 'sami.haddad@support.example',
      })

      // WHEN: the whole read output is answered
      const read = await request.post('/api/automations/read-ticket/webhook', {
        data: { ticket: '1' },
      })

      // THEN: the record carries the assignee as the person, at the top level
      // and under its fields
      const expanded = {
        id: sami.user.id,
        name: 'Sami Haddad',
        email: 'sami.haddad@support.example',
      }
      const body = (await read.json()) as ReadOutput
      expect(body.output.record?.['assignee']).toEqual(expanded)
      expect((body.output.record?.['fields'] as Record<string, unknown>)['assignee']).toEqual(
        expanded
      )
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-RECORD-READ-REGRESSION: user can complete full record read workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery, signUp }) => {
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [contactsTable],
        automations: [
          {
            name: 'read-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'readRecord',
                type: 'record',
                operator: 'read',
                props: { table: 'contacts', id: '{{trigger.data.contactId}}' },
              },
              respondWithStepOutput('{{steps.readRecord}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      await seedContacts(executeQuery)

      await test.step('APP-AUTOMATION-ACTION-RECORD-READ-001: read returns the row whose primary key equals props.id', async () => {
        const response = await request.post('/api/automations/read-test/webhook', {
          data: { contactId: '3' },
        })
        expect(response.status()).toBe(200)
        const body = (await response.json()) as ReadOutput
        expect(body.output.records).toHaveLength(1)
        expect(body.output.record).toMatchObject({
          id: '3',
          name: 'Chloe Devos',
          fields: { name: 'Chloe Devos' },
        })
        expect(JSON.stringify(body)).not.toContain('Alice Martin')
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-READ-002: read without props.id is rejected at config decode', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [contactsTable],
            automations: [
              {
                name: 'no-id',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  { name: 'read', type: 'record', operator: 'read', props: { table: 'contacts' } },
                ],
              },
            ],
          })
        ).rejects.toThrow(/Missing key[\s\S]*\["props"\]\["id"\]/)
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-READ-003: read carrying props.filter is rejected at config decode', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [contactsTable],
            automations: [
              {
                name: 'with-filter',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'read',
                    type: 'record',
                    operator: 'read',
                    props: {
                      table: 'contacts',
                      id: '1',
                      filter: {
                        conditions: [{ field: 'name', operator: 'equals', value: 'Alice Martin' }],
                      },
                    },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/Unknown property 'filter'[\s\S]*Accepted here: table, organization, id/)
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-READ-004: a user field reads as the person and renders as its id', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            contactsTable,
            {
              id: 2,
              name: 'tickets',
              fields: [
                { id: 1, name: 'subject', type: 'single-line-text' },
                { id: 2, name: 'assignee', type: 'user', allowMultiple: false },
              ],
            },
          ],
          automations: [
            {
              name: 'notify-assignee',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'readTicket',
                  type: 'record',
                  operator: 'read',
                  props: { table: 'tickets', id: '{{trigger.data.ticket}}' },
                },
                respondWithStepOutput({
                  assignee: '{{steps.readTicket.record.assignee}}',
                  name: '{{steps.readTicket.record.assignee.name}}',
                  address: '{{steps.readTicket.record.assignee.email}}',
                }),
              ],
            },
          ],
        })
        const sami = await signUp({
          email: 'sami.haddad@support.example',
          password: 'SecurePass123!',
          name: 'Sami Haddad',
        })
        await executeQuery(
          `INSERT INTO tickets (subject, assignee) VALUES ('Invoice PDF is blank', '${sami.user.id}')`
        )
        const notify = await request.post('/api/automations/notify-assignee/webhook', {
          data: { ticket: '1' },
        })
        const output = ((await notify.json()) as { output: Record<string, string> }).output
        expect(output).toEqual({
          assignee: sami.user.id,
          name: 'Sami Haddad',
          address: 'sami.haddad@support.example',
        })
      })
    }
  )
})
