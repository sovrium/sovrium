/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { INTERNAL_SCHEDULER_HEADERS } from '@/specs/fixtures/automation-alerts'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for record templates
 *
 * User story: docs/user-stories/as-developer/tables/record-templates.md
 *   (US-TABLES-RECORD-TEMPLATES)
 * Decision: docs/user-stories/decisions.md (DEC-1516)
 *
 * `tables[].templates` gives a create its starting values and child records;
 * a default template fills a create that names none, and a repeating one
 * creates a record on its cron.
 *
 * Seeded rows start at id 100 so the records API's own inserts, which start
 * the id sequence at 1, never collide with a seeded row.
 */

const ticketTemplates = [
  {
    name: 'bug_report',
    label: 'Bug report',
    default: true,
    values: {
      status: 'triage',
      priority: 'high',
      reporter: '$currentUser',
      reported_on: '$today',
    },
    children: [
      {
        table: 'checks',
        field: 'ticket',
        records: [
          { label: 'Reproduce', position: 1 },
          { label: 'Write a failing test', position: 2 },
        ],
      },
    ],
  },
  { name: 'question', label: 'Question', values: { status: 'open', priority: 'low' } },
  {
    name: 'incident',
    values: { status: 'open', priority: 'high' },
    children: [
      { table: 'audit_steps', field: 'ticket', records: [{ label: 'Open the incident log' }] },
    ],
  },
  {
    name: 'flaky',
    values: { status: 'open' },
    children: [
      {
        table: 'checks',
        field: 'ticket',
        records: [
          { label: 'Run it a hundred times', code: 'RERUN' },
          { label: 'Run it again', code: 'RERUN' },
        ],
      },
    ],
  },
  {
    name: 'weekly_review',
    values: { title: 'Weekly review', status: 'open' },
    repeat: { cron: '0 9 * * 1', timezone: 'Europe/Paris' },
  },
  {
    name: 'outage',
    values: { status: 'open', priority: 'high' },
    children: [
      {
        table: 'escalations',
        field: 'ticket',
        records: [{ label: 'Page the on-call lead', severity: 'sev1' }],
      },
    ],
  },
  {
    name: 'vendor_issue',
    values: { status: 'open' },
    children: [
      {
        table: 'escalations',
        field: 'ticket',
        records: [{ label: 'Call the vendor', severity: 'sev2', ref: 'VENDOR-CALL' }],
      },
    ],
  },
] as const

/** The support desk, its templates replaceable for the refusal checks. */
const supportDesk = <T>(templates: T) =>
  ({
    name: 'support-desk',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'tickets',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text', required: true },
          {
            id: 2,
            name: 'status',
            type: 'single-select',
            options: ['triage', 'open', 'closed'],
          },
          { id: 3, name: 'priority', type: 'single-select', options: ['low', 'high'] },
          { id: 4, name: 'reporter', type: 'user' },
          { id: 5, name: 'reported_on', type: 'date' },
        ],
        permissions: {
          read: ['admin', 'member'],
          create: ['admin', 'member'],
          fields: [{ field: 'priority', write: ['admin'] }],
        },
        templates,
      },
      {
        id: 2,
        name: 'checks',
        fields: [
          { id: 1, name: 'label', type: 'single-line-text', required: true },
          { id: 2, name: 'position', type: 'integer' },
          { id: 3, name: 'code', type: 'single-line-text', unique: true },
          {
            id: 4,
            name: 'ticket',
            type: 'relationship',
            relatedTable: 'tickets',
            relationType: 'many-to-one',
            displayField: 'title',
          },
        ],
        permissions: { read: ['admin', 'member'], create: ['admin', 'member'] },
      },
      {
        id: 3,
        name: 'audit_steps',
        fields: [
          { id: 1, name: 'label', type: 'single-line-text', required: true },
          {
            id: 2,
            name: 'ticket',
            type: 'relationship',
            relatedTable: 'tickets',
            relationType: 'many-to-one',
            displayField: 'title',
          },
        ],
        permissions: { read: ['admin', 'member'], create: ['admin'] },
      },
      {
        id: 4,
        name: 'escalations',
        fields: [
          { id: 1, name: 'label', type: 'single-line-text', required: true },
          { id: 2, name: 'severity', type: 'single-line-text' },
          { id: 3, name: 'ref', type: 'single-line-text', unique: true },
          {
            id: 4,
            name: 'ticket',
            type: 'relationship',
            relatedTable: 'tickets',
            relationType: 'many-to-one',
            displayField: 'title',
          },
        ],
        permissions: { read: ['admin', 'member'], create: ['admin', 'member'] },
        rowLevelPermissions: {
          read: {
            when: { field: 'severity', operator: 'neq', value: 'sev1' },
            exemptRoles: ['admin'],
          },
          create: {
            when: { field: 'severity', operator: 'neq', value: 'sev1' },
            exemptRoles: ['admin'],
          },
        },
      },
    ],
  }) as const

/** Create a ticket through the records API. */
const createTicket = (request: APIRequestContext, data: object) =>
  request.post('/api/tables/tickets/records', { data })

/** How many tickets and checks the database holds. */
const countRows = async (
  executeQuery: (sql: string) => Promise<{ rows: ReadonlyArray<Record<string, unknown>> }>
) => ({
  tickets: Number((await executeQuery('SELECT COUNT(*) AS n FROM tickets')).rows[0]?.n),
  checks: Number((await executeQuery('SELECT COUNT(*) AS n FROM checks')).rows[0]?.n),
  steps: Number((await executeQuery('SELECT COUNT(*) AS n FROM audit_steps')).rows[0]?.n),
  escalations: Number((await executeQuery('SELECT COUNT(*) AS n FROM escalations')).rows[0]?.n),
})

/** Today in UTC, the app's time zone when it declares none. */
const utcDay = (): string => new Date().toISOString().slice(0, 10)

test.describe('US-TABLES-RECORD-TEMPLATES: Start a Record From a Template', () => {
  test(
    "API-TABLES-RECORD-TEMPLATES-001: a create naming a template starts from the template's values, and the fields the create sends win over them",
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the question template, open and of low priority
      await startServerWithSchema(supportDesk(ticketTemplates))
      await createAuthenticatedAdmin({ email: 'amel@support.example' })

      // WHEN: Amel files a question from it, already in triage
      const response = await createTicket(request, {
        template: 'question',
        fields: { title: 'How do I export my invoices?', status: 'triage' },
      })

      // THEN: the ticket has the template's priority and the status she sent
      expect(response.status(), await response.text()).toBe(201)
      const { id } = (await response.json()) as { id: string }
      const stored = await executeQuery(
        `SELECT title, status, priority FROM tickets WHERE id = ${id}`
      )
      expect(stored.rows).toEqual([
        { title: 'How do I export my invoices?', status: 'triage', priority: 'low' },
      ])
    }
  )

  test(
    'API-TABLES-RECORD-TEMPLATES-002: a template creates its child records with the record, each linked to it, in the order declared',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the bug report template and its two checks
      await startServerWithSchema(supportDesk(ticketTemplates))
      await createAuthenticatedAdmin({ email: 'amel@support.example' })

      // WHEN: Amel files a bug report
      const response = await createTicket(request, {
        template: 'bug_report',
        fields: { title: 'Login fails after a password reset' },
      })

      // THEN: the ticket's two checks exist, linked to it, in the declared order
      expect(response.status(), await response.text()).toBe(201)
      const { id } = (await response.json()) as { id: string }
      const checks = await executeQuery(
        `SELECT label, position FROM checks WHERE ticket = ${id} ORDER BY id`
      )
      expect(checks.rows).toEqual([
        { label: 'Reproduce', position: 1 },
        { label: 'Write a failing test', position: 2 },
      ])
    }
  )

  test(
    'API-TABLES-RECORD-TEMPLATES-003: a template value is written on a field the creator may not write, while a value she sends for that field is refused',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the priority field, which only an admin may write
      await startServerWithSchema(supportDesk(ticketTemplates))
      await createAuthenticatedMember({ email: 'basile@support.example' })

      // WHEN: Basile, a member, files a question from its template
      const fromTemplate = await createTicket(request, {
        template: 'question',
        fields: { title: 'Where is the user guide?' },
      })

      // THEN: the template's low priority is written
      expect(fromTemplate.status(), await fromTemplate.text()).toBe(201)
      const { id } = (await fromTemplate.json()) as { id: string }
      const stored = await executeQuery(`SELECT priority FROM tickets WHERE id = ${id}`)
      expect(stored.rows).toEqual([{ priority: 'low' }])

      // WHEN: he files another question, sending a high priority himself
      const before = await countRows(executeQuery)
      const ownValue = await createTicket(request, {
        template: 'question',
        fields: { title: 'Can I get a refund?', priority: 'high' },
      })

      // THEN: his own value is refused, and nothing is stored
      expect(ownValue.ok()).toBe(false)
      expect(await countRows(executeQuery)).toEqual(before)
    }
  )

  test(
    'API-TABLES-RECORD-TEMPLATES-004: an unknown template, and a template whose child table the creator may not create in, are each answered as a missing record and store nothing',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the incident template, whose audit steps only an admin may create
      await startServerWithSchema(supportDesk(ticketTemplates))
      await createAuthenticatedMember({ email: 'basile@support.example' })
      const before = await countRows(executeQuery)

      // WHEN: Basile files a ticket from a template that does not exist
      const unknown = await createTicket(request, {
        template: 'feature_request',
        fields: { title: 'Dark mode' },
      })

      // THEN: it is answered as missing
      expect(unknown.status()).toBe(404)

      // WHEN: he files an incident
      const incident = await createTicket(request, {
        template: 'incident',
        fields: { title: 'Checkout is down' },
      })

      // THEN: the answer is exactly the unknown template's
      expect(incident.status()).toBe(404)
      expect(await incident.json()).toEqual(await unknown.json())

      // AND (control): a question, whose template creates no child, is filed
      const question = await createTicket(request, {
        template: 'question',
        fields: { title: 'Is checkout down?' },
      })
      expect(question.status(), await question.text()).toBe(201)

      // AND: only that question was stored
      expect(await countRows(executeQuery)).toEqual({ ...before, tickets: before.tickets + 1 })
    }
  )

  test(
    'API-TABLES-RECORD-TEMPLATES-005: a child record that fails leaves neither the record nor any child behind',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the flaky template, whose two checks carry the same unique code
      await startServerWithSchema(supportDesk(ticketTemplates))
      await createAuthenticatedAdmin({ email: 'amel@support.example' })
      const before = await countRows(executeQuery)

      // WHEN: Amel files a flaky test report
      const response = await createTicket(request, {
        template: 'flaky',
        fields: { title: 'Payment test fails one run in ten' },
      })

      // THEN: the second check collides, and the create is refused as that check would be
      expect(response.status()).toBe(409)

      // AND: neither the ticket nor the first check was stored
      expect(await countRows(executeQuery)).toEqual(before)
    }
  )

  test(
    'API-TABLES-RECORD-TEMPLATES-006: the default template fills a create that names none, a create naming no template with null starts empty, and a batch create never takes the default',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the bug report, the desk's default template
      await startServerWithSchema(supportDesk(ticketTemplates))
      await createAuthenticatedAdmin({ email: 'amel@support.example' })

      // WHEN: Amel files a ticket naming no template
      const plain = await createTicket(request, { fields: { title: 'Search ignores accents' } })

      // THEN: it is a bug report, with its two checks
      expect(plain.status(), await plain.text()).toBe(201)
      const { id } = (await plain.json()) as { id: string }
      expect(
        (await executeQuery(`SELECT status, priority FROM tickets WHERE id = ${id}`)).rows
      ).toEqual([{ status: 'triage', priority: 'high' }])
      expect(
        Number(
          (await executeQuery(`SELECT COUNT(*) AS n FROM checks WHERE ticket = ${id}`)).rows[0]?.n
        )
      ).toBe(2)

      // WHEN: she files one with template null
      const none = await createTicket(request, {
        template: null,
        fields: { title: 'Typo on the pricing page' },
      })

      // THEN: it starts empty, with no check
      expect(none.status(), await none.text()).toBe(201)
      const noneId = ((await none.json()) as { id: string }).id
      expect(
        (await executeQuery(`SELECT status, priority FROM tickets WHERE id = ${noneId}`)).rows
      ).toEqual([{ status: null, priority: null }])
      expect(
        Number(
          (await executeQuery(`SELECT COUNT(*) AS n FROM checks WHERE ticket = ${noneId}`)).rows[0]
            ?.n
        )
      ).toBe(0)

      // WHEN: she files two tickets in one batch
      const batch = await request.post('/api/tables/tickets/records/batch', {
        data: {
          records: [{ fields: { title: 'Import one' } }, { fields: { title: 'Import two' } }],
        },
      })

      // THEN: neither takes the default
      expect(batch.status(), await batch.text()).toBe(201)
      expect(
        (
          await executeQuery(
            "SELECT status FROM tickets WHERE title IN ('Import one', 'Import two') ORDER BY title"
          )
        ).rows
      ).toEqual([{ status: null }, { status: null }])
    }
  )

  test(
    'API-TABLES-RECORD-TEMPLATES-007: the creator and the date of the day are written where the template names the current user and today',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the bug report template, which records its reporter and the day
      await startServerWithSchema(supportDesk(ticketTemplates))
      const { user } = await createAuthenticatedMember({ email: 'basile@support.example' })

      // WHEN: Basile files a bug report
      const dayBefore = utcDay()
      const response = await createTicket(request, {
        template: 'bug_report',
        fields: { title: 'Export button does nothing' },
      })
      const dayAfter = utcDay()

      // THEN: he is its reporter, and it is dated today
      expect(response.status(), await response.text()).toBe(201)
      const { id } = (await response.json()) as { id: string }
      const stored = await executeQuery(
        `SELECT reporter, CAST(reported_on AS TEXT) AS reported_on FROM tickets WHERE id = ${id}`
      )
      expect(String(stored.rows[0]?.['reporter'])).toBe(String(user.id))
      expect([dayBefore, dayAfter]).toContain(String(stored.rows[0]?.['reported_on']).slice(0, 10))
    }
  )

  test(
    'API-TABLES-RECORD-TEMPLATES-008: two templates of one name, two defaults, a value for an unknown field and a child link that does not point at the table are each refused, naming the template',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: two templates named question
      // THEN: the config is refused
      await expect(
        startServerWithSchema(
          supportDesk([
            { name: 'question', values: { status: 'open' } },
            { name: 'question', values: { status: 'triage' } },
          ] as const)
        )
      ).rejects.toThrow(/Table "tickets": two templates are named "question"/)

      // WHEN: two templates both marked default
      // THEN: the config is refused
      await expect(
        startServerWithSchema(
          supportDesk([
            { name: 'question', default: true },
            { name: 'idea', default: true },
          ] as const)
        )
      ).rejects.toThrow(/Table "tickets": more than one template is the default/)

      // WHEN: a template sets a severity the table does not declare
      // THEN: the config is refused, naming the template and the field
      await expect(
        startServerWithSchema(
          supportDesk([{ name: 'question', values: { severity: 'p1' } }] as const)
        )
      ).rejects.toThrow(
        /Template "question" of table "tickets": "severity" is not a field of the table, or is computed/
      )

      // WHEN: a template's children use the checks' label as their link
      // THEN: the config is refused, naming the child table and the field
      await expect(
        startServerWithSchema(
          supportDesk([
            {
              name: 'bug_report',
              children: [{ table: 'checks', field: 'label', records: [{ label: 'Reproduce' }] }],
            },
          ] as const)
        )
      ).rejects.toThrow(
        /Template "bug_report" of table "tickets": children.table "checks" has no field "label" linking its records to "tickets"/
      )

      // AND (control): the desk as declared boots
      await startServerWithSchema(supportDesk(ticketTemplates))
    }
  )

  test(
    'API-TABLES-RECORD-TEMPLATES-009: a repeating template creates one record at the minute its cron names, none at another minute, and never two for the same minute',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the weekly review, due on Mondays at 09:00 in Paris
      await startServerWithSchema(supportDesk(ticketTemplates))

      // WHEN: the scheduler runs Monday 16 November 2026 at 09:00 in Paris (08:00 UTC)
      const due = await request.post('/api/internal/tables/templates-due', {
        headers: INTERNAL_SCHEDULER_HEADERS,
        data: { at: '2026-11-16T08:00:00Z' },
      })

      // THEN: one weekly review is created
      expect(due.status(), await due.text()).toBe(200)
      const { created } = (await due.json()) as { created: Record<string, string> }
      expect(Object.keys(created)).toEqual(['tickets.weekly_review'])
      const reviewId = created['tickets.weekly_review']
      expect(
        (await executeQuery(`SELECT title, status FROM tickets WHERE id = ${reviewId}`)).rows
      ).toEqual([{ title: 'Weekly review', status: 'open' }])

      // AND: it was created by the app, by no one
      await createAuthenticatedAdmin({ email: 'amel@support.example' })
      const review = await request.get(`/api/tables/tickets/records/${reviewId}`)
      expect(((await review.json()) as { createdBy?: string }).createdBy).toBeUndefined()

      // WHEN: the same minute is run again, and then the next hour
      const again = await request.post('/api/internal/tables/templates-due', {
        headers: INTERNAL_SCHEDULER_HEADERS,
        data: { at: '2026-11-16T08:00:30Z' },
      })
      const nextHour = await request.post('/api/internal/tables/templates-due', {
        headers: INTERNAL_SCHEDULER_HEADERS,
        data: { at: '2026-11-16T09:00:00Z' },
      })

      // THEN: neither creates a review
      expect(((await again.json()) as { created: object }).created).toEqual({})
      expect(((await nextHour.json()) as { created: object }).created).toEqual({})
      expect(
        Number(
          (await executeQuery("SELECT COUNT(*) AS n FROM tickets WHERE title = 'Weekly review'"))
            .rows[0]?.n
        )
      ).toBe(1)

      // AND: without the scheduler's token the route answers as if it did not exist
      const outsider = await request.post('/api/internal/tables/templates-due', {
        data: { at: '2026-11-23T08:00:00Z' },
      })
      expect(outsider.status()).toBe(404)
    }
  )

  test(
    "API-TABLES-RECORD-TEMPLATES-010: a template's child record the child table's row rule would refuse to the creator is answered as a missing record, and nothing is stored",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the outage template, whose escalation is a sev1 one, which only
      // an admin may create
      await startServerWithSchema(supportDesk(ticketTemplates))
      await createAuthenticatedMember({ email: 'basile@support.example' })
      const before = await countRows(executeQuery)
      const unknown = await createTicket(request, {
        template: 'feature_request',
        fields: { title: 'Dark mode' },
      })

      // WHEN: Basile, a member, files an outage
      const outage = await createTicket(request, {
        template: 'outage',
        fields: { title: 'Checkout answers 500' },
      })

      // THEN: the answer is exactly the unknown template's
      expect(outage.status()).toBe(404)
      expect(await outage.json()).toEqual(await unknown.json())

      // AND: neither the ticket nor its escalation was stored
      expect(await countRows(executeQuery)).toEqual(before)

      // WHEN (control): Amel, an admin, files the same outage
      await createAuthenticatedAdmin({ email: 'amel@support.example' })
      const asAdmin = await createTicket(request, {
        template: 'outage',
        fields: { title: 'Checkout answers 500' },
      })

      // THEN: the ticket and its escalation are stored
      expect(asAdmin.status(), await asAdmin.text()).toBe(201)
      expect(await countRows(executeQuery)).toEqual({
        ...before,
        tickets: before.tickets + 1,
        escalations: before.escalations + 1,
      })
    }
  )

  test(
    "API-TABLES-RECORD-TEMPLATES-011: a template's child record whose unique value a record the creator may not read already holds is answered as a missing record, and as a conflict to a creator who may read it",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: a sev1 escalation, hidden from members, that already holds the
      // reference the vendor template gives its child
      await startServerWithSchema(supportDesk(ticketTemplates))
      await executeQuery(
        "INSERT INTO escalations (id, label, severity, ref) VALUES (100, 'Board briefing', 'sev1', 'VENDOR-CALL')"
      )
      await createAuthenticatedMember({ email: 'basile@support.example' })
      const before = await countRows(executeQuery)
      const unknown = await createTicket(request, {
        template: 'feature_request',
        fields: { title: 'Dark mode' },
      })

      // WHEN: Basile, a member, files a vendor issue
      const asMember = await createTicket(request, {
        template: 'vendor_issue',
        fields: { title: 'The payment provider is slow' },
      })

      // THEN: the answer is exactly the unknown template's, naming no clash
      expect(asMember.status()).toBe(404)
      expect(await asMember.json()).toEqual(await unknown.json())
      expect(await countRows(executeQuery)).toEqual(before)

      // WHEN: Amel, an admin who may read the holder, files the same vendor issue
      await createAuthenticatedAdmin({ email: 'amel@support.example' })
      const asAdmin = await createTicket(request, {
        template: 'vendor_issue',
        fields: { title: 'The payment provider is slow' },
      })

      // THEN: she is told the value is taken, and nothing is stored either
      expect(asAdmin.status()).toBe(409)
      expect(await countRows(executeQuery)).toEqual(before)
    }
  )

  test(
    'API-TABLES-RECORD-TEMPLATES-REGRESSION: a team files bug reports from a template with their checklist, and a weekly review appears on its own',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // Five boots: four refused configs, then the desk that serves every other step
      await test.step('API-TABLES-RECORD-TEMPLATES-008: the shapes a template cannot take are refused', async () => {
        await expect(
          startServerWithSchema(
            supportDesk([
              { name: 'question', values: { status: 'open' } },
              { name: 'question', values: { status: 'triage' } },
            ] as const)
          )
        ).rejects.toThrow(/two templates are named "question"/)
        await expect(
          startServerWithSchema(
            supportDesk([
              { name: 'question', default: true },
              { name: 'idea', default: true },
            ] as const)
          )
        ).rejects.toThrow(/more than one template is the default/)
        await expect(
          startServerWithSchema(
            supportDesk([{ name: 'question', values: { severity: 'p1' } }] as const)
          )
        ).rejects.toThrow(/"severity" is not a field of the table, or is computed/)
        await expect(
          startServerWithSchema(
            supportDesk([
              {
                name: 'bug_report',
                children: [{ table: 'checks', field: 'label', records: [{ label: 'Reproduce' }] }],
              },
            ] as const)
          )
        ).rejects.toThrow(/has no field "label" linking its records to "tickets"/)
      })

      await startServerWithSchema(supportDesk(ticketTemplates))

      await test.step('API-TABLES-RECORD-TEMPLATES-009: the weekly review is created once at its minute', async () => {
        const due = await request.post('/api/internal/tables/templates-due', {
          headers: INTERNAL_SCHEDULER_HEADERS,
          data: { at: '2026-11-16T08:00:00Z' },
        })
        expect(Object.keys(((await due.json()) as { created: object }).created)).toEqual([
          'tickets.weekly_review',
        ])
        const again = await request.post('/api/internal/tables/templates-due', {
          headers: INTERNAL_SCHEDULER_HEADERS,
          data: { at: '2026-11-16T08:00:00Z' },
        })
        expect(((await again.json()) as { created: object }).created).toEqual({})
      })

      await createAuthenticatedAdmin({ email: 'amel@support.example' })

      await test.step('API-TABLES-RECORD-TEMPLATES-001: sent fields win over the template values', async () => {
        const response = await createTicket(request, {
          template: 'question',
          fields: { title: 'How do I export my invoices?', status: 'triage' },
        })
        const { id } = (await response.json()) as { id: string }
        expect(
          (await executeQuery(`SELECT status, priority FROM tickets WHERE id = ${id}`)).rows
        ).toEqual([{ status: 'triage', priority: 'low' }])
      })

      await test.step('API-TABLES-RECORD-TEMPLATES-002: the checklist comes with the bug report', async () => {
        const response = await createTicket(request, {
          template: 'bug_report',
          fields: { title: 'Login fails after a password reset' },
        })
        const { id } = (await response.json()) as { id: string }
        expect(
          (await executeQuery(`SELECT label FROM checks WHERE ticket = ${id} ORDER BY id`)).rows
        ).toEqual([{ label: 'Reproduce' }, { label: 'Write a failing test' }])
      })

      await test.step('API-TABLES-RECORD-TEMPLATES-005: a failing child leaves nothing behind', async () => {
        const before = await countRows(executeQuery)
        const response = await createTicket(request, {
          template: 'flaky',
          fields: { title: 'Payment test fails one run in ten' },
        })
        expect(response.status()).toBe(409)
        expect(await countRows(executeQuery)).toEqual(before)
      })

      await test.step('API-TABLES-RECORD-TEMPLATES-006: the default fills a plain create, not a batch', async () => {
        const plain = await createTicket(request, { fields: { title: 'Search ignores accents' } })
        const { id } = (await plain.json()) as { id: string }
        expect((await executeQuery(`SELECT status FROM tickets WHERE id = ${id}`)).rows).toEqual([
          { status: 'triage' },
        ])
        const batch = await request.post('/api/tables/tickets/records/batch', {
          data: { records: [{ fields: { title: 'Import one' } }] },
        })
        expect(batch.status()).toBe(201)
        expect(
          (await executeQuery("SELECT status FROM tickets WHERE title = 'Import one'")).rows
        ).toEqual([{ status: null }])
      })

      await test.step('API-TABLES-RECORD-TEMPLATES-003: a member gets the template value she may not write', async () => {
        await createAuthenticatedMember({ email: 'basile@support.example' })
        const response = await createTicket(request, {
          template: 'question',
          fields: { title: 'Where is the user guide?' },
        })
        const { id } = (await response.json()) as { id: string }
        expect((await executeQuery(`SELECT priority FROM tickets WHERE id = ${id}`)).rows).toEqual([
          { priority: 'low' },
        ])
      })

      await test.step('API-TABLES-RECORD-TEMPLATES-007: the member is the reporter of his bug report', async () => {
        const response = await createTicket(request, {
          template: 'bug_report',
          fields: { title: 'Export button does nothing' },
        })
        const { id } = (await response.json()) as { id: string }
        const stored = await executeQuery(`SELECT reporter FROM tickets WHERE id = ${id}`)
        expect(stored.rows[0]?.['reporter']).toBeTruthy()
      })

      await test.step('API-TABLES-RECORD-TEMPLATES-004: an incident is answered as an unknown template', async () => {
        const unknown = await createTicket(request, {
          template: 'feature_request',
          fields: { title: 'Dark mode' },
        })
        const incident = await createTicket(request, {
          template: 'incident',
          fields: { title: 'Checkout is down' },
        })
        expect(incident.status()).toBe(404)
        expect(await incident.json()).toEqual(await unknown.json())
      })

      await executeQuery(
        "INSERT INTO escalations (id, label, severity, ref) VALUES (100, 'Board briefing', 'sev1', 'VENDOR-CALL')"
      )

      await test.step("API-TABLES-RECORD-TEMPLATES-010: a child the member's row rule refuses is answered as an unknown template", async () => {
        const before = await countRows(executeQuery)
        const unknown = await createTicket(request, {
          template: 'feature_request',
          fields: { title: 'Dark mode' },
        })
        const outage = await createTicket(request, {
          template: 'outage',
          fields: { title: 'Checkout answers 500' },
        })
        expect(outage.status()).toBe(404)
        expect(await outage.json()).toEqual(await unknown.json())
        expect(await countRows(executeQuery)).toEqual(before)
      })

      await test.step('API-TABLES-RECORD-TEMPLATES-011: a child clash on a hidden record is answered as a missing record', async () => {
        const before = await countRows(executeQuery)
        const unknown = await createTicket(request, {
          template: 'feature_request',
          fields: { title: 'Dark mode' },
        })
        const vendor = await createTicket(request, {
          template: 'vendor_issue',
          fields: { title: 'The payment provider is slow' },
        })
        expect(vendor.status()).toBe(404)
        expect(await vendor.json()).toEqual(await unknown.json())
        expect(await countRows(executeQuery)).toEqual(before)
      })

      await createAuthenticatedAdmin({ email: 'nadia@support.example' })

      await test.step('API-TABLES-RECORD-TEMPLATES-011: an admin who reads the holder is told the value is taken', async () => {
        const before = await countRows(executeQuery)
        const vendor = await createTicket(request, {
          template: 'vendor_issue',
          fields: { title: 'The payment provider is slow' },
        })
        expect(vendor.status()).toBe(409)
        expect(await countRows(executeQuery)).toEqual(before)
      })

      await test.step('API-TABLES-RECORD-TEMPLATES-010: an admin files the outage with its escalation', async () => {
        const before = await countRows(executeQuery)
        const outage = await createTicket(request, {
          template: 'outage',
          fields: { title: 'Checkout answers 500' },
        })
        expect(outage.status(), await outage.text()).toBe(201)
        expect(await countRows(executeQuery)).toEqual({
          ...before,
          tickets: before.tickets + 1,
          escalations: before.escalations + 1,
        })
      })
    }
  )
})
