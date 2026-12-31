/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables } from '@/specs/fixtures'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for Record Action — System Authority / Authorship
 *
 * User Story: US-AUTOMATIONS-ACTIONS-RECORD-AUTHORITY
 * Source: docs/user-stories/as-developer/automations/actions/record/authority.md
 *
 * Trusted server-side automations act with SYSTEM AUTHORITY: a real, durable actor id that
 * satisfies authorship columns, so a write to a table whose `created-by` field is NOT NULL
 * succeeds.
 */

// A table with a `created-by` authorship column (generated TEXT NOT NULL). Any
// write that does not supply a non-null author violates the constraint.
const ticketsTable = {
  id: 1,
  name: 'tickets',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const },
    { id: 2, name: 'status', type: 'single-line-text' as const },
    { id: 3, name: 'created_by', type: 'created-by' as const },
  ],
}

// A table that ALSO tracks the last writer via an `updated-by` authorship
// column (nullable). Used to prove an automation UPDATE records a system actor
// rather than silently wiping authorship to NULL.
const auditedTable = {
  id: 1,
  name: 'tickets',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const },
    { id: 2, name: 'status', type: 'single-line-text' as const },
    { id: 3, name: 'updated_by', type: 'updated-by' as const },
  ],
}

/** A project labelled Roadmap, Hiring and a private label another member owns. */
async function seedLabelledProject(executeQuery: ExecuteQueryFn): Promise<void> {
  await executeQuery([
    "INSERT INTO labels (id, name, owner_id, visibility) VALUES (1, 'Roadmap', 'nobody', 'team'), (2, 'Hiring', 'nobody', 'team'), (3, 'Acquisition talks', 'theo', 'private')",
    "INSERT INTO projects (id, title) VALUES (1, 'Studio rebrand')",
    'INSERT INTO projects_labels (project_id, label_id) VALUES (1, 1), (1, 2), (1, 3)',
  ])
}

/** Seed two projects: one filed under a shared and a private label, one under two shared labels. */
async function seedProjectDesk(executeQuery: ExecuteQueryFn): Promise<void> {
  await executeQuery([
    "INSERT INTO labels (id, name, owner_id, visibility) VALUES (1, 'Roadmap', 'nobody', 'team'), (2, 'Hiring', 'nobody', 'team'), (3, 'Acquisition talks', 'theo', 'private')",
    "INSERT INTO clients (id, name) VALUES (1, 'Northwind')",
    "INSERT INTO projects (id, title, client, budget) VALUES (1, 'Studio rebrand', 1, 48000), (2, 'Website refresh', 1, 12000)",
    'INSERT INTO projects_labels (project_id, label_id) VALUES (1, 1), (1, 3), (2, 1), (2, 2)',
  ])
}

const authConfig = {
  strategies: [{ type: 'emailAndPassword' as const }] as const,
}

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-AUTHORITY: Record Action System Authority', () => {
  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-001: record/create on a created-by table writes the row with a system actor',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: A tickets table with a NOT-NULL created_by authorship column and
      // an automation that creates a ticket on a webhook trigger.
      await startServerWithSchema({
        name: 'auth-create-app',
        auth: authConfig,
        tables: [ticketsTable],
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

      // WHEN: The automation fires
      const response = await request.post('/api/automations/log-ticket/webhook', {
        data: { title: 'audit entry' },
      })
      expect(response.status()).toBe(200)

      // THEN: The run succeeded and exactly one row was written.
      const body = await response.json()
      expect(body.status).not.toBe('failed')

      const count = await executeQuery(`SELECT COUNT(*)::int AS c FROM tickets WHERE title = $1`, [
        'audit entry',
      ])
      expect(count.c).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-002: record/update records a system actor in updated_by (no silent identity loss)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: A tickets table tracking `updated_by`, an existing row authored by
      // a real user, and an automation that updates it by filter on a webhook.
      await startServerWithSchema({
        name: 'auth-update-app',
        auth: authConfig,
        tables: [auditedTable],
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
                },
              },
            ],
          },
        ],
      } as never)

      // Seed an existing ticket via the records API as an authenticated admin so
      // updated_by starts as a real, non-null user id.
      const { user } = await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin',
      })
      const created = await request.post('/api/tables/tickets/records', {
        data: { fields: { title: 'Outage', status: 'open' } },
      })
      expect(created.status()).toBe(201)

      const before = await executeQuery(`SELECT id, updated_by FROM tickets WHERE title = 'Outage'`)
      expect(before.updated_by).toBe(user.id)
      const ticketIdBefore = before.id

      // WHEN: The automation updates the ticket's status
      const response = await request.post('/api/automations/escalate-ticket/webhook', {
        data: { title: 'Outage', status: 'escalated' },
      })
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.status).not.toBe('failed')

      // THEN: The row is updated IN PLACE (same id, new status) AND `updated_by` is stamped with
      // a durable system actor — NOT silently wiped to NULL.
      const after = await executeQuery(
        `SELECT id, status, updated_by FROM tickets WHERE title = 'Outage'`
      )
      expect(after.rows).toHaveLength(1)
      expect(after.id).toBe(ticketIdBefore)
      expect(after.status).toBe('escalated')
      expect(after.updated_by).not.toBeNull()
    }
  )

  // ── A manual run carries its caller (APP-AUTOMATION-ACTION-RECORD-AUTHORITY-003..004)
  //
  // An automation someone starts by hand — a manual trigger, a table button, an MCP action
  // template or automation tool — runs its record actions as that person, so the table's
  // row-level rules apply inside the run exactly as they apply to the records API. A run nobody
  // started (cron, webhook, record event) keeps writing as the system.

  const ownerIsCaller = { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' }

  const helpDeskTickets = {
    id: 1,
    name: 'tickets',
    fields: [
      { id: 1, name: 'title', type: 'single-line-text' as const },
      { id: 2, name: 'status', type: 'single-line-text' as const },
      { id: 3, name: 'owner_id', type: 'single-line-text' as const },
    ],
    permissions: { read: 'authenticated' as const, update: 'authenticated' as const },
    rowLevelPermissions: { read: { when: ownerIsCaller }, write: { when: ownerIsCaller } },
  }

  const closeTicketAction = {
    name: 'closeTicket',
    type: 'record' as const,
    operator: 'update' as const,
    props: {
      table: 'tickets',
      filter: {
        conditions: [{ field: 'id', operator: 'equals', value: '{{trigger.data.ticket}}' }],
      },
      data: { status: 'closed' },
    },
  }

  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-003: a manual run updates a record as the member who started it — their own ticket closes, another member ticket is refused',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a help desk where each member may only touch their own tickets,
      // and a "Close ticket" automation any member may start by hand
      await startServerWithSchema({
        name: 'help-desk',
        auth: authConfig,
        tables: [helpDeskTickets],
        automations: [
          {
            name: 'close-ticket',
            trigger: { type: 'manual', label: 'Close ticket', requiredRole: 'member' },
            actions: [closeTicketAction],
          },
        ],
      } as never)
      const bob = await createAuthenticatedMember({ email: 'bob@helpdesk.example' })
      const alice = await createAuthenticatedMember({ email: 'alice@helpdesk.example' })
      await executeQuery(
        `INSERT INTO tickets (id, title, status, owner_id) VALUES
          (1, 'VPN drops every hour', 'open', '${alice.user.id}'),
          (2, 'Printer on floor 3 jams', 'open', '${bob.user.id}')`
      )

      // WHEN: Alice closes her own ticket through the automation
      const own = await request.post('/api/automations/close-ticket/trigger', {
        data: { ticket: 1 },
      })

      // THEN (control): the run completes and her ticket is closed
      expect(own.status()).toBe(200)
      expect(((await own.json()) as { status: string }).status).toBe('completed')
      const mine = await executeQuery('SELECT status FROM tickets WHERE id = 1')
      expect(mine.rows[0]?.status).toBe('closed')

      // WHEN: she starts the same automation on Bob's ticket
      const other = await request.post('/api/automations/close-ticket/trigger', {
        data: { ticket: 2 },
      })

      // THEN: the run records the refusal...
      expect(other.status()).toBe(200)
      expect(((await other.json()) as { status: string }).status).toBe('failed')

      // ...and Bob's ticket is left open, exactly as a PATCH of hers would leave it
      const theirs = await executeQuery('SELECT status FROM tickets WHERE id = 2')
      expect(theirs.rows[0]?.status).toBe('open')
      const direct = await request.patch('/api/tables/tickets/records/2', {
        data: { fields: { status: 'closed' } },
      })
      expect(direct.status()).toBe(404)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-004: a scheduled run nobody started still updates any record, whatever the row-level rules',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      test.setTimeout(30_000)

      // GIVEN: the same help desk, with a sweep that closes Bob's stale ticket
      // every two seconds, and members on record
      await startServerWithSchema({
        name: 'help-desk',
        auth: authConfig,
        tables: [helpDeskTickets],
        automations: [
          {
            name: 'close-stale-tickets',
            trigger: { type: 'cron', expression: '*/2 * * * * *', timezone: 'UTC' },
            actions: [
              {
                ...closeTicketAction,
                props: {
                  ...closeTicketAction.props,
                  filter: {
                    conditions: [
                      { field: 'title', operator: 'equals', value: 'Printer on floor 3 jams' },
                    ],
                  },
                },
              },
            ],
          },
        ],
      } as never)
      const bob = await createAuthenticatedMember({ email: 'bob@helpdesk.example' })
      await createAuthenticatedMember({ email: 'alice@helpdesk.example' })
      await executeQuery(
        `INSERT INTO tickets (id, title, status, owner_id) VALUES
          (2, 'Printer on floor 3 jams', 'open', '${bob.user.id}')`
      )

      // WHEN: the scheduler fires the sweep with nobody driving it
      // THEN: Bob's ticket is closed — a run with no caller writes as the system
      await expect
        .poll(async () => (await executeQuery('SELECT status FROM tickets WHERE id = 2')).rows[0], {
          timeout: 15_000,
        })
        .toEqual({ status: 'closed' })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-005: a manual run paused on an approval resumes as the member who started it — the approval never widens what the run may write',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the same help desk, where closing a ticket now waits for a
      // lead's approval before the ticket is written
      await startServerWithSchema({
        name: 'help-desk',
        auth: authConfig,
        tables: [helpDeskTickets],
        automations: [
          {
            name: 'close-ticket',
            trigger: { type: 'manual', label: 'Close ticket', requiredRole: 'member' },
            actions: [
              {
                name: 'leadApproves',
                type: 'approval',
                operator: 'request',
                props: {
                  approvers: 'all-admins',
                  message: 'Close ticket {{trigger.data.ticket}}?',
                },
              },
              closeTicketAction,
            ],
          },
        ],
      } as never)
      const lead = await createAuthenticatedAdmin({ email: 'lead@helpdesk.example' })
      const bob = await createAuthenticatedMember({ email: 'bob@helpdesk.example' })
      const alice = await createAuthenticatedMember({ email: 'alice@helpdesk.example' })
      await executeQuery(
        `INSERT INTO tickets (id, title, status, owner_id) VALUES
          (1, 'VPN drops every hour', 'open', '${alice.user.id}'),
          (2, 'Printer on floor 3 jams', 'open', '${bob.user.id}')`
      )

      // WHEN: Alice asks to close her own ticket and Bob's; both runs pause
      const startClose = async (ticket: number): Promise<string> => {
        const res = await request.post('/api/automations/close-ticket/trigger', {
          data: { ticket },
        })
        expect(res.status()).toBe(200)
        const body = (await res.json()) as { id?: string; runId?: string }
        const runId = body.id ?? body.runId
        expect(runId).toBeTruthy()
        return runId as string
      }
      const ownRun = await startClose(1)
      const otherRun = await startClose(2)
      const pendingFor = async (runId: string): Promise<string> => {
        const pending = await executeQuery(
          `SELECT id FROM system.automation_approval_requests
           WHERE run_id = $1 AND status = 'pending'`,
          [runId]
        )
        expect(pending.rows).toHaveLength(1)
        return pending.rows[0].id as string
      }
      const ownApproval = await pendingFor(ownRun)
      const otherApproval = await pendingFor(otherRun)
      const beforeApproval = await executeQuery('SELECT status FROM tickets ORDER BY id')
      expect(beforeApproval.rows).toEqual([{ status: 'open' }, { status: 'open' }])

      // ...and the lead approves both
      await signIn({ email: lead.user.email, password: 'TestPassword123!' })
      const approve = (runId: string, approvalId: string) =>
        request.post(`/api/automations/runs/${runId}/approvals/${approvalId}/approve`)
      expect((await approve(ownRun, ownApproval)).status()).toBe(200)
      expect((await approve(otherRun, otherApproval)).status()).toBe(200)

      // THEN (control): Alice's own ticket closes once the run resumes
      await expect
        .poll(async () => (await executeQuery('SELECT status FROM tickets WHERE id = 1')).rows[0], {
          timeout: 10_000,
        })
        .toEqual({ status: 'closed' })

      // THEN: Bob's ticket is left open — the resumed run still writes as
      // Alice, and she may not touch it, whoever approved the request
      const theirs = await executeQuery('SELECT status FROM tickets WHERE id = 2')
      expect(theirs.rows[0]?.status).toBe('open')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-006: a manual run stamps the member who started it as the author of the rows it creates and updates',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a notes table that records who created and who last edited each
      // note, and a "Log a note" automation any member may start by hand
      await startServerWithSchema({
        name: 'help-desk',
        auth: authConfig,
        tables: [
          {
            id: 1,
            name: 'notes',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' as const },
              { id: 2, name: 'status', type: 'single-line-text' as const },
              { id: 3, name: 'created_by', type: 'created-by' as const },
              { id: 4, name: 'updated_by', type: 'updated-by' as const },
            ],
            permissions: {
              read: 'authenticated' as const,
              create: 'authenticated' as const,
              update: 'authenticated' as const,
            },
          },
        ],
        automations: [
          {
            name: 'log-note',
            trigger: { type: 'manual', label: 'Log a note', requiredRole: 'member' },
            actions: [
              {
                name: 'logIt',
                type: 'record',
                operator: 'create',
                props: { table: 'notes', data: { title: 'Printer jams again', status: 'new' } },
              },
              {
                name: 'triageIt',
                type: 'record',
                operator: 'update',
                props: {
                  table: 'notes',
                  filter: {
                    conditions: [{ field: 'id', operator: 'equals', value: '{{logIt.result.id}}' }],
                  },
                  data: { status: 'triaged' },
                },
              },
            ],
          },
        ],
      } as never)
      const alice = await createAuthenticatedMember({ email: 'alice@helpdesk.example' })

      // WHEN: Alice starts the automation
      const run = await request.post('/api/automations/log-note/trigger', { data: {} })
      expect(run.status()).toBe(200)
      expect(((await run.json()) as { status: string }).status).toBe('completed')

      // THEN: the note it wrote names Alice as its author and last editor,
      // exactly as a note she created and edited herself would
      const notes = await executeQuery('SELECT status, created_by, updated_by FROM notes')
      expect(notes.rows).toEqual([
        { status: 'triaged', created_by: alice.user.id, updated_by: alice.user.id },
      ])
    }
  )

  // ── A hand-started run reads as its starter too (APP-AUTOMATION-ACTION-RECORD-AUTHORITY-007)
  //
  // A hand-started run writes as the person who started it (DEC-217), and reads as her: a ticket
  // the records API answers her with `404` reaches neither the run nor the trigger response.

  const lookupTickets = {
    ...helpDeskTickets,
    fields: [
      ...helpDeskTickets.fields,
      { id: 4, name: 'internal_note', type: 'single-line-text' as const },
    ],
    permissions: {
      ...helpDeskTickets.permissions,
      fields: [{ field: 'internal_note', read: ['admin'] }],
    },
  }

  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-007: a manual run reads records as the member who started it — a ticket hidden from her is refused, a list holds only hers, and a field she may not read never reaches the output',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the help desk, where a ticket's internal note is for admins
      // only, with a "Look up ticket" and a "My tickets" automation any member
      // may start by hand
      await startServerWithSchema({
        name: 'help-desk',
        auth: authConfig,
        tables: [lookupTickets],
        automations: [
          {
            name: 'look-up-ticket',
            trigger: { type: 'manual', label: 'Look up ticket', requiredRole: 'member' },
            actions: [
              {
                name: 'readTicket',
                type: 'record',
                operator: 'read',
                props: { table: 'tickets', id: '{{trigger.data.ticket}}' },
              },
            ],
          },
          {
            name: 'my-tickets',
            trigger: { type: 'manual', label: 'My tickets', requiredRole: 'member' },
            actions: [
              {
                name: 'listTickets',
                type: 'record',
                operator: 'list',
                props: { table: 'tickets' },
              },
            ],
          },
        ],
      } as never)
      const bob = await createAuthenticatedMember({ email: 'bob@helpdesk.example' })
      const alice = await createAuthenticatedMember({ email: 'alice@helpdesk.example' })
      await executeQuery(
        `INSERT INTO tickets (id, title, status, owner_id, internal_note) VALUES
          (1, 'VPN drops every hour', 'open', '${alice.user.id}', 'Escalated to the ISP'),
          (2, 'Printer on floor 3 jams', 'open', '${bob.user.id}', 'Replace the fuser unit')`
      )

      // WHEN (control): Alice looks up her own ticket
      const own = await request.post('/api/automations/look-up-ticket/trigger', {
        data: { ticket: '1' },
      })

      // THEN: the run completes with her ticket, without its admin-only note
      expect(own.status()).toBe(200)
      const ownBody = (await own.json()) as {
        status: string
        output?: { record?: Record<string, unknown> }
      }
      expect(ownBody.status).toBe('completed')
      expect(ownBody.output?.record?.['title']).toBe('VPN drops every hour')
      expect(JSON.stringify(ownBody)).not.toContain('Escalated to the ISP')

      // WHEN: she looks up Bob's ticket
      const other = await request.post('/api/automations/look-up-ticket/trigger', {
        data: { ticket: '2' },
      })

      // THEN: the step is refused as the records API refuses her, and nothing
      // of Bob's ticket comes back
      expect(other.status()).toBe(200)
      const otherBody = (await other.json()) as { status: string; error?: string }
      expect(otherBody.status).toBe('failed')
      expect(otherBody.error).toBe('Resource not found')
      expect(JSON.stringify(otherBody)).not.toContain('Printer on floor 3 jams')

      // WHEN: she lists the tickets
      const listed = await request.post('/api/automations/my-tickets/trigger', { data: {} })

      // THEN: the list holds her ticket only, without its admin-only note
      const listBody = (await listed.json()) as {
        status: string
        output?: { records?: ReadonlyArray<Record<string, unknown>> }
      }
      expect(listBody.status).toBe('completed')
      expect((listBody.output?.records ?? []).map((record) => record['title'])).toEqual([
        'VPN drops every hour',
      ])
      expect(JSON.stringify(listBody)).not.toContain('Printer on floor 3 jams')
      expect(JSON.stringify(listBody)).not.toContain('Escalated to the ISP')
    }
  )

  // ── A banned starter is not resumed (APP-AUTOMATION-ACTION-RECORD-AUTHORITY-008)
  //
  // -005 resumes an approved run as the member who started it. When that member is banned while
  // the run waits, the approval does not resume it as them.

  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-008: a manual run whose starter is banned while it waits on an approval fails when it resumes, and writes nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the help desk where closing a ticket waits for a lead's approval
      await startServerWithSchema({
        name: 'help-desk',
        auth: authConfig,
        tables: [helpDeskTickets],
        automations: [
          {
            name: 'close-ticket',
            trigger: { type: 'manual', label: 'Close ticket', requiredRole: 'member' },
            actions: [
              {
                name: 'leadApproves',
                type: 'approval',
                operator: 'request',
                props: {
                  approvers: 'all-admins',
                  message: 'Close ticket {{trigger.data.ticket}}?',
                },
              },
              closeTicketAction,
            ],
          },
        ],
      } as never)
      const lead = await createAuthenticatedAdmin({ email: 'lead@helpdesk.example' })
      const carol = await createAuthenticatedMember({ email: 'carol@helpdesk.example' })
      const alice = await createAuthenticatedMember({ email: 'alice@helpdesk.example' })
      await executeQuery(
        `INSERT INTO tickets (id, title, status, owner_id) VALUES
          (1, 'VPN drops every hour', 'open', '${alice.user.id}'),
          (3, 'Badge reader offline', 'open', '${carol.user.id}')`
      )

      // WHEN: Alice and Carol each ask to close their own ticket; both runs pause
      const startClose = async (ticket: number): Promise<string> => {
        const res = await request.post('/api/automations/close-ticket/trigger', {
          data: { ticket },
        })
        expect(res.status()).toBe(200)
        const body = (await res.json()) as { id?: string; runId?: string }
        return (body.id ?? body.runId) as string
      }
      const aliceRun = await startClose(1)
      await signIn({ email: carol.user.email, password: 'TestPassword123!' })
      const carolRun = await startClose(3)
      const pendingFor = async (runId: string): Promise<string> => {
        const pending = await executeQuery(
          `SELECT id FROM system.automation_approval_requests
           WHERE run_id = $1 AND status = 'pending'`,
          [runId]
        )
        expect(pending.rows).toHaveLength(1)
        return pending.rows[0].id as string
      }
      const aliceApproval = await pendingFor(aliceRun)
      const carolApproval = await pendingFor(carolRun)

      // ...the lead bans Alice, then approves both requests
      await signIn({ email: lead.user.email, password: 'TestPassword123!' })
      const banned = await request.post('/api/auth/admin/ban-user', {
        data: { userId: alice.user.id },
      })
      expect(banned.status()).toBe(200)
      const approve = (runId: string, approvalId: string) =>
        request.post(`/api/automations/runs/${runId}/approvals/${approvalId}/approve`)
      expect((await approve(carolRun, carolApproval)).status()).toBe(200)
      expect((await approve(aliceRun, aliceApproval)).status()).toBe(200)

      // THEN (control): Carol's ticket closes once her run resumes
      await expect
        .poll(async () => (await executeQuery('SELECT status FROM tickets WHERE id = 3')).rows[0], {
          timeout: 10_000,
        })
        .toEqual({ status: 'closed' })

      // THEN: the run that resumes Alice's request fails, as the records API
      // would answer an account nobody may use any more...
      const resumedFor = async (userId: string) =>
        (
          await executeQuery(
            `SELECT status FROM system.automation_runs
             WHERE triggered_by_user_id = $1 AND status <> 'waiting-approval'`,
            [userId]
          )
        ).rows
      await expect
        .poll(() => resumedFor(alice.user.id), { timeout: 10_000 })
        .toEqual([{ status: 'failed' }])

      // ...and her ticket is left open
      const hers = await executeQuery('SELECT status FROM tickets WHERE id = 1')
      expect(hers.rows[0]?.status).toBe('open')
    }
  )

  // ── A hand-started run unlinks only what its starter can see (APP-AUTOMATION-ACTION-RECORD-AUTHORITY-009)
  //
  // The records API clears a many-to-many field by unlinking the links its caller may read, and
  // keeps the ones the related table hides from them (DEC-218). A hand-started `record/update`
  // unlinks as its starter.

  const labelledProjectsApp = (clearedBy: 'manual' | 'webhook') => ({
    name: 'studio-desk',
    auth: authConfig,
    tables: [
      {
        id: 2,
        name: 'labels',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'owner_id', type: 'single-line-text' as const },
          { id: 3, name: 'visibility', type: 'single-line-text' as const },
        ],
        permissions: { read: 'authenticated' as const },
        rowLevelPermissions: {
          read: {
            when: {
              logic: 'or' as const,
              conditions: [
                { field: 'visibility', operator: 'eq' as const, value: 'team' },
                { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' },
              ],
            },
          },
        },
      },
      {
        id: 1,
        name: 'projects',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
          {
            id: 2,
            name: 'labels',
            type: 'relationship' as const,
            relatedTable: 'labels',
            relationType: 'many-to-many' as const,
            displayField: 'name',
            reciprocalField: 'projects',
            allowMultiple: true,
          },
        ],
        permissions: { read: 'authenticated' as const, update: 'authenticated' as const },
      },
    ],
    automations: [
      {
        name: 'clear-labels',
        trigger:
          clearedBy === 'manual'
            ? { type: 'manual', label: 'Clear labels', requiredRole: 'member' }
            : { type: 'webhook', method: 'POST' },
        actions: [
          {
            name: 'clearLabels',
            type: 'record',
            operator: 'update',
            props: {
              table: 'projects',
              filter: {
                conditions: [
                  { field: 'id', operator: 'equals', value: '{{trigger.data.project}}' },
                ],
              },
              data: { labels: null },
            },
          },
        ],
      },
    ],
  })

  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-009: a manual run that clears a many-to-many field unlinks only the links its starter may read, and a run nobody started unlinks them all',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a project labelled Roadmap, Hiring and a private label another
      // member owns, and a "Clear labels" automation any member may start
      await startServerWithSchema(labelledProjectsApp('manual') as never)
      await seedLabelledProject(executeQuery)
      await createAuthenticatedMember({ email: 'maya@studio.example' })

      // WHEN: Maya, who may read the shared labels only, clears the project's labels
      const run = await request.post('/api/automations/clear-labels/trigger', {
        data: { project: 1 },
      })

      // THEN: the run completes and the two labels she can see are unlinked...
      expect(run.status()).toBe(200)
      expect(((await run.json()) as { status: string }).status).toBe('completed')

      // ...while the private label she cannot see stays linked, exactly as a
      // PATCH of hers clearing the field would leave it
      const kept = await executeQuery(
        'SELECT label_id FROM projects_labels WHERE project_id = 1 ORDER BY label_id'
      )
      expect(kept.rows).toEqual([{ label_id: 3 }])

      // WHEN: the same clear runs from a webhook nobody signed in to
      await startServerWithSchema(labelledProjectsApp('webhook') as never)
      await executeQuery('INSERT INTO projects_labels (project_id, label_id) VALUES (1, 1), (1, 2)')
      const system = await request.post('/api/automations/clear-labels/webhook', {
        data: { project: 1 },
      })

      // THEN: it runs as the system and unlinks every label
      expect(((await system.json()) as { status: string }).status).toBe('completed')
      const none = await executeQuery('SELECT label_id FROM projects_labels WHERE project_id = 1')
      expect(none.rows).toEqual([])
    }
  )

  // ── The batch operators write a many-to-many field the same way (APP-AUTOMATION-ACTION-RECORD-AUTHORITY-010)
  //
  // `record/update` and `record/upsert` write a many-to-many field through the records API's link
  // writer (-009), and so do `record/batchUpdate` and `record/batchUpsert`.

  const batchLabelsApp = (clearedBy: 'manual' | 'webhook') => {
    const base = labelledProjectsApp(clearedBy)
    return {
      ...base,
      automations: [
        {
          name: 'clear-labels',
          trigger: base.automations[0]!.trigger,
          actions: [
            clearedBy === 'manual'
              ? {
                  name: 'clearLabels',
                  type: 'record',
                  operator: 'batchUpdate',
                  props: { table: 'projects', items: '{{trigger.data.items}}' },
                }
              : {
                  name: 'clearLabels',
                  type: 'record',
                  operator: 'batchUpsert',
                  props: {
                    table: 'projects',
                    matchField: 'title',
                    items: '{{trigger.data.items}}',
                  },
                },
          ],
        },
      ],
    }
  }

  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-010: a batch update or upsert that clears a many-to-many field unlinks as record/update does — only what the starter may read for a manual run, every link for a run nobody started',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the labelled project, cleared by a batch update any member may start
      await startServerWithSchema(batchLabelsApp('manual') as never)
      await seedLabelledProject(executeQuery)
      await createAuthenticatedMember({ email: 'maya@studio.example' })

      // WHEN: Maya, who may read the shared labels only, runs it
      const run = await request.post('/api/automations/clear-labels/trigger', {
        data: {
          items: [
            {
              filter: { conditions: [{ field: 'id', operator: 'equals', value: 1 }] },
              data: { labels: null },
            },
          ],
        },
      })

      // THEN: the run completes and only the private label she cannot see stays
      expect(run.status()).toBe(200)
      expect(((await run.json()) as { status: string }).status).toBe('completed')
      const kept = await executeQuery(
        'SELECT label_id FROM projects_labels WHERE project_id = 1 ORDER BY label_id'
      )
      expect(kept.rows).toEqual([{ label_id: 3 }])

      // WHEN: a batch upsert matching the project by title clears it from a webhook
      await startServerWithSchema(batchLabelsApp('webhook') as never)
      await executeQuery('INSERT INTO projects_labels (project_id, label_id) VALUES (1, 1), (1, 2)')
      const system = await request.post('/api/automations/clear-labels/webhook', {
        data: { items: [{ title: 'Studio rebrand', labels: null }] },
      })

      // THEN: it runs as the system and unlinks every label
      expect(((await system.json()) as { status: string }).status).toBe('completed')
      const none = await executeQuery('SELECT label_id FROM projects_labels WHERE project_id = 1')
      expect(none.rows).toEqual([])
    }
  )

  // ── A lookup through a hidden link stays out of a hand-started read (APP-AUTOMATION-ACTION-RECORD-AUTHORITY-011)
  //
  // A hand-started `record/read` and `record/list` read as the starter (-007). A `lookup` field
  // copies a field of the related row onto the record: when that row is hidden from the starter,
  // the copied value is left out.

  const labelLookupApp = {
    name: 'studio-desk',
    auth: authConfig,
    tables: [
      labelledProjectsApp('manual').tables[0]!,
      {
        id: 1,
        name: 'projects',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
          {
            id: 2,
            name: 'label',
            type: 'relationship' as const,
            relatedTable: 'labels',
            relationType: 'many-to-one' as const,
            displayField: 'name',
          },
          {
            id: 3,
            name: 'label_name',
            type: 'lookup' as const,
            relationshipField: 'label',
            relatedField: 'name',
          },
        ],
        permissions: { read: 'authenticated' as const },
      },
    ],
    automations: [
      {
        name: 'look-up-project',
        trigger: { type: 'manual', label: 'Look up project', requiredRole: 'member' },
        actions: [
          {
            name: 'readProject',
            type: 'record',
            operator: 'read',
            props: { table: 'projects', id: '{{trigger.data.project}}' },
          },
        ],
      },
      {
        name: 'list-projects',
        trigger: { type: 'manual', label: 'List projects', requiredRole: 'member' },
        actions: [
          { name: 'listProjects', type: 'record', operator: 'list', props: { table: 'projects' } },
        ],
      },
      {
        name: 'find-projects',
        trigger: { type: 'manual', label: 'Find projects', requiredRole: 'member' },
        actions: [
          {
            name: 'findProjects',
            type: 'record',
            operator: 'list',
            props: {
              table: 'projects',
              filter: {
                conditions: [
                  { field: 'label_name', operator: 'contains', value: '{{trigger.data.q}}' },
                ],
              },
            },
          },
        ],
      },
    ],
  }

  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-011: a manual run that reads a record, or lists them, leaves out the lookup of a linked record its starter may not read, keeps the key, and finds no record through a filter on it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: projects that copy their label's name through a lookup, one
      // filed under a shared label and one under a private label Theo owns
      await startServerWithSchema(labelLookupApp as never)
      await executeQuery([
        "INSERT INTO labels (id, name, owner_id, visibility) VALUES (1, 'Roadmap', 'nobody', 'team'), (3, 'Acquisition talks', 'theo', 'private')",
        "INSERT INTO projects (id, title, label) VALUES (1, 'Studio rebrand', 3), (2, 'Website refresh', 1)",
      ])
      await createAuthenticatedMember({ email: 'maya@studio.example' })

      // WHEN (control): Maya looks up the project filed under the shared label
      const shared = await request.post('/api/automations/look-up-project/trigger', {
        data: { project: '2' },
      })

      // THEN: the run reads it, the label's name copied onto it
      const sharedBody = (await shared.json()) as {
        status: string
        output?: { record?: Record<string, unknown> }
      }
      expect(sharedBody.status).toBe('completed')
      expect(sharedBody.output?.record?.['label_name']).toBe('Roadmap')

      // WHEN: she looks up the project filed under the private label
      const hidden = await request.post('/api/automations/look-up-project/trigger', {
        data: { project: '1' },
      })

      // THEN: the run reads the project — she may read it — and its label's
      // key, but not the lookup of the label's name
      const hiddenBody = (await hidden.json()) as {
        status: string
        output?: { record?: Record<string, unknown> }
      }
      expect(hiddenBody.status).toBe('completed')
      expect(hiddenBody.output?.record?.['title']).toBe('Studio rebrand')
      expect(hiddenBody.output?.record).not.toHaveProperty('label_name')
      expect(JSON.stringify(hiddenBody)).not.toContain('Acquisition talks')

      // WHEN: she lists the projects
      const listed = await request.post('/api/automations/list-projects/trigger', { data: {} })

      // THEN: both projects are listed, and only the shared label's name is on them
      const listBody = (await listed.json()) as {
        status: string
        output?: { records?: ReadonlyArray<Record<string, unknown>> }
      }
      expect(listBody.status).toBe('completed')
      expect(listBody.output?.records).toHaveLength(2)
      expect(JSON.stringify(listBody)).toContain('Roadmap')
      expect(JSON.stringify(listBody)).not.toContain('Acquisition talks')

      // WHEN: she lists the projects whose label's name she guesses, and
      // (control) whose label's name she may read
      const found = async (q: string) => {
        const run = await request.post('/api/automations/find-projects/trigger', { data: { q } })
        const body = (await run.json()) as {
          status: string
          output?: { records?: ReadonlyArray<Record<string, unknown>> }
        }
        expect(body.status).toBe('completed')
        return body.output?.records ?? []
      }

      // THEN: the shared label finds its project, and the guess finds nothing
      expect((await found('Roadmap')).map((r) => String(r['id']))).toEqual(['2'])
      expect(await found('Acquisition')).toEqual([])
    }
  )

  // ── A lookup through a hidden many-to-many link (APP-AUTOMATION-ACTION-RECORD-AUTHORITY-013)
  //
  // -011 covers a lookup through a many-to-one link. Through a many-to-many link (DEC-222), the
  // lookup carries only the values of the linked rows the starter may read.

  const labelNamesApp = {
    name: 'studio-desk',
    auth: authConfig,
    tables: [
      labelledProjectsApp('manual').tables[0]!,
      {
        ...labelledProjectsApp('manual').tables[1]!,
        fields: [
          ...labelledProjectsApp('manual').tables[1]!.fields,
          {
            id: 3,
            name: 'label_names',
            type: 'lookup' as const,
            relationshipField: 'labels',
            relatedField: 'name',
          },
        ],
      },
    ],
    // `find-projects` filters on `label_name`, which this table does not have.
    automations: labelLookupApp.automations.filter(
      (automation) => automation.name !== 'find-projects'
    ),
  }

  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-013: a manual run that reads a record, or lists them, carries a many-to-many lookup with only the values of the linked records its starter may read',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a project labelled Roadmap and a private label Theo owns, and
      // one labelled Roadmap and Hiring, linked by an admin
      await startServerWithSchema(labelNamesApp as never)
      await createAuthenticatedAdmin({ email: 'admin@studio.example' })
      await executeQuery([
        "INSERT INTO labels (id, name, owner_id, visibility) VALUES (1, 'Roadmap', 'nobody', 'team'), (2, 'Hiring', 'nobody', 'team'), (3, 'Acquisition talks', 'theo', 'private')",
        "INSERT INTO projects (id, title) VALUES (1, 'Studio rebrand'), (2, 'Website refresh')",
      ])
      for (const [id, labels] of [
        ['1', [1, 3]],
        ['2', [1, 2]],
      ] as const) {
        const linked = await request.patch(`/api/tables/projects/records/${id}`, {
          data: { fields: { labels } },
        })
        expect(linked.ok(), await linked.text()).toBe(true)
      }
      await createAuthenticatedMember({ email: 'maya@studio.example' })

      // WHEN (control): Maya looks up the project whose labels she may all read
      const shared = await request.post('/api/automations/look-up-project/trigger', {
        data: { project: '2' },
      })

      // THEN: the run reads both label names
      const sharedBody = (await shared.json()) as {
        status: string
        output?: { record?: Record<string, unknown> }
      }
      expect(sharedBody.status).toBe('completed')
      expect(String(sharedBody.output?.record?.['label_names'])).toContain('Hiring')

      // WHEN: she looks up the project carrying the private label, then lists both
      const hidden = await request.post('/api/automations/look-up-project/trigger', {
        data: { project: '1' },
      })
      const listed = await request.post('/api/automations/list-projects/trigger', { data: {} })

      // THEN: the run reads the shared label's name and never the private one's
      const hiddenBody = (await hidden.json()) as {
        status: string
        output?: { record?: Record<string, unknown> }
      }
      expect(hiddenBody.status).toBe('completed')
      expect(String(hiddenBody.output?.record?.['label_names'])).toContain('Roadmap')
      expect(JSON.stringify(hiddenBody)).not.toContain('Acquisition talks')
      const listBody = (await listed.json()) as {
        status: string
        output?: { records?: ReadonlyArray<Record<string, unknown>> }
      }
      expect(listBody.status).toBe('completed')
      expect(listBody.output?.records).toHaveLength(2)
      expect(JSON.stringify(listBody)).not.toContain('Acquisition talks')
    }
  )

  // ── A banned starter stops the whole resume, not only its record steps (APP-AUTOMATION-ACTION-RECORD-AUTHORITY-012)
  //
  // A resumed run whose starter was banned while it waited (-008) stops at resume, before any
  // step: an `email` step sends nothing, and an `http` step calls nothing.

  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-012: a manual run whose starter is banned while it waits on an approval runs none of the steps after it — an email step sends nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      mailpit,
    }) => {
      // GIVEN: a help desk where a close request, once a lead approves it,
      // emails the requester before anything else — to an address unique to this run
      const stamp = Date.now()
      const noticeTo = (who: string) => `${who}-${stamp}@notices.helpdesk.example`
      await startServerWithSchema({
        name: 'help-desk',
        auth: authConfig,
        tables: [helpDeskTickets],
        automations: [
          {
            name: 'close-ticket',
            trigger: { type: 'manual', label: 'Close ticket', requiredRole: 'member' },
            actions: [
              {
                name: 'leadApproves',
                type: 'approval',
                operator: 'request',
                props: {
                  approvers: 'all-admins',
                  message: 'Close ticket {{trigger.data.ticket}}?',
                },
              },
              {
                name: 'noticeRequester',
                type: 'email',
                operator: 'send',
                props: {
                  to: '{{trigger.data.notify}}',
                  subject: 'Your ticket {{trigger.data.ticket}} is being closed',
                  body: '<p>A lead approved your request.</p>',
                },
              },
            ],
          },
        ],
      } as never)
      const lead = await createAuthenticatedAdmin({ email: 'lead@helpdesk.example' })
      const carol = await createAuthenticatedMember({ email: 'carol@helpdesk.example' })
      const alice = await createAuthenticatedMember({ email: 'alice@helpdesk.example' })

      // WHEN: Alice and Carol each ask to close a ticket; both runs pause
      const startClose = async (ticket: number, notify: string): Promise<string> => {
        const res = await request.post('/api/automations/close-ticket/trigger', {
          data: { ticket, notify },
        })
        expect(res.status()).toBe(200)
        const body = (await res.json()) as { id?: string; runId?: string }
        return (body.id ?? body.runId) as string
      }
      const aliceRun = await startClose(1, noticeTo('alice'))
      await signIn({ email: carol.user.email, password: 'TestPassword123!' })
      const carolRun = await startClose(3, noticeTo('carol'))
      const pendingFor = async (runId: string): Promise<string> => {
        const pending = await executeQuery(
          `SELECT id FROM system.automation_approval_requests
           WHERE run_id = $1 AND status = 'pending'`,
          [runId]
        )
        expect(pending.rows).toHaveLength(1)
        return pending.rows[0].id as string
      }
      const aliceApproval = await pendingFor(aliceRun)
      const carolApproval = await pendingFor(carolRun)

      // ...the lead bans Alice, then approves both requests
      await signIn({ email: lead.user.email, password: 'TestPassword123!' })
      const banned = await request.post('/api/auth/admin/ban-user', {
        data: { userId: alice.user.id },
      })
      expect(banned.status()).toBe(200)
      const approve = (runId: string, approvalId: string) =>
        request.post(`/api/automations/runs/${runId}/approvals/${approvalId}/approve`)
      expect((await approve(carolRun, carolApproval)).status()).toBe(200)
      expect((await approve(aliceRun, aliceApproval)).status()).toBe(200)

      // THEN (control): Carol's resumed run sends her notice
      const carolNotice = await mailpit.waitForAnyEmail(
        (e) => e.To[0]?.Address === noticeTo('carol')
      )
      expect(carolNotice.Subject).toBe('Your ticket 3 is being closed')

      // THEN: the run that resumes Alice's request fails before any step, as
      // the records API would answer an account nobody may use any more...
      const resumedFor = async (userId: string) =>
        (
          await executeQuery(
            `SELECT id, status, error FROM system.automation_runs
             WHERE triggered_by_user_id = $1 AND status <> 'waiting-approval'`,
            [userId]
          )
        ).rows as { id: string; status: string; error: string | null }[]
      await expect
        .poll(async () => (await resumedFor(alice.user.id)).map((run) => run.status), {
          timeout: 10_000,
        })
        .toEqual(['failed'])
      const [resumed] = await resumedFor(alice.user.id)
      expect(resumed?.error).toContain('Resource not found')
      const noticeSteps = await executeQuery(
        `SELECT id FROM system.automation_run_steps
         WHERE run_id = $1 AND action_name = 'noticeRequester'`,
        [resumed?.id]
      )
      expect(noticeSteps.rows).toEqual([])

      // ...and no notice was ever sent to her
      expect(await mailpit.searchMessages(`to:${noticeTo('alice')}`)).toHaveLength(0)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION: record writes from automations carry system authority',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createApiKey,
      mcpClient,
      signIn,
      mailpit,
      ai,
    }) => {
      test.setTimeout(370_000)

      await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-001: record/create writes the row with a system actor', async () => {
        await startServerWithSchema({
          name: 'auth-create-app',
          auth: authConfig,
          tables: [ticketsTable],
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

        const response = await request.post('/api/automations/log-ticket/webhook', {
          data: { title: 'audit entry' },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.status).not.toBe('failed')
        const count = await executeQuery(
          `SELECT COUNT(*)::int AS c FROM tickets WHERE title = $1`,
          ['audit entry']
        )
        expect(count.c).toBe(1)
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-002: record/update stamps updated_by with a system actor', async () => {
        await startServerWithSchema({
          name: 'auth-update-app',
          auth: authConfig,
          tables: [auditedTable],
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
                  },
                },
              ],
            },
          ],
        } as never)

        const { user } = await createAuthenticatedAdmin({
          email: 'admin@example.com',
          password: 'SecurePass123!',
          name: 'Admin',
        })
        const created = await request.post('/api/tables/tickets/records', {
          data: { fields: { title: 'Outage', status: 'open' } },
        })
        expect(created.status()).toBe(201)
        const before = await executeQuery(`SELECT updated_by FROM tickets WHERE title = 'Outage'`)
        expect(before.updated_by).toBe(user.id)

        const response = await request.post('/api/automations/escalate-ticket/webhook', {
          data: { title: 'Outage', status: 'escalated' },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.status).not.toBe('failed')

        const after = await executeQuery(
          `SELECT status, updated_by FROM tickets WHERE title = 'Outage'`
        )
        expect(after.status).toBe('escalated')
        expect(after.updated_by).not.toBeNull()
      })

      // ── Story 2: APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-2
      {
        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-2: a run someone starts writes as them, a run nobody starts writes as the system — APP-AUTOMATION-ACTION-RECORD-AUTHORITY-003: a manual run updates a record as the member who started it — their own ticket closes, another member ticket is refused', async () => {
          await startServerWithSchema(
            {
              name: 'help-desk',
              auth: authConfig,
              tables: [helpDeskTickets],
              automations: [
                {
                  name: 'close-ticket',
                  trigger: { type: 'manual', label: 'Close ticket', requiredRole: 'member' },
                  actions: [closeTicketAction],
                },
              ],
            } as never,
            { freshDatabase: true }
          )
          const bob = await createAuthenticatedMember({ email: 'bob@helpdesk.example' })
          const alice = await createAuthenticatedMember({ email: 'alice@helpdesk.example' })
          await executeQuery(
            `INSERT INTO tickets (id, title, status, owner_id) VALUES
            (1, 'VPN drops every hour', 'open', '${alice.user.id}'),
            (2, 'Printer on floor 3 jams', 'open', '${bob.user.id}')`
          )
          const own = await request.post('/api/automations/close-ticket/trigger', {
            data: { ticket: 1 },
          })
          expect(((await own.json()) as { status: string }).status).toBe('completed')
          const other = await request.post('/api/automations/close-ticket/trigger', {
            data: { ticket: 2 },
          })
          expect(((await other.json()) as { status: string }).status).toBe('failed')
          const theirs = await executeQuery('SELECT status FROM tickets WHERE id = 2')
          expect(theirs.rows[0]?.status).toBe('open')
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-004: a scheduled run nobody started still updates any record, whatever the row-level rules', async () => {
          await startServerWithSchema({
            name: 'help-desk',
            auth: authConfig,
            tables: [helpDeskTickets],
            automations: [
              {
                name: 'close-stale-tickets',
                trigger: { type: 'cron', expression: '*/2 * * * * *', timezone: 'UTC' },
                actions: [
                  {
                    ...closeTicketAction,
                    props: {
                      ...closeTicketAction.props,
                      filter: {
                        conditions: [
                          { field: 'title', operator: 'equals', value: 'Printer on floor 3 jams' },
                        ],
                      },
                    },
                  },
                ],
              },
            ],
          } as never)
          // The database carries over from the step above: Bob's ticket, which the
          // manual run refused to close, is still open.
          await expect
            .poll(
              async () => (await executeQuery('SELECT status FROM tickets WHERE id = 2')).rows[0],
              { timeout: 15_000 }
            )
            .toEqual({ status: 'closed' })
        })
      }

      // ── Story 3: APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-3
      {
        const startClose = async (ticket: number): Promise<string> => {
          const res = await request.post('/api/automations/close-ticket/trigger', {
            data: { ticket },
          })
          const body = (await res.json()) as { id?: string; runId?: string }
          return (body.id ?? body.runId) as string
        }
        const approve = (runId: string, approvalId: string) =>
          request.post(`/api/automations/runs/${runId}/approvals/${approvalId}/approve`)

        const { lead, alice } =
          await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-3: a hand-started run keeps its starter through an approval, and signs what it writes with their name', async () => {
            await startServerWithSchema(approvalsAndNotesApp as never, { freshDatabase: true })
            const lead = await createAuthenticatedAdmin({ email: 'lead@helpdesk.example' })
            const bob = await createAuthenticatedMember({ email: 'bob@helpdesk.example' })
            const alice = await createAuthenticatedMember({ email: 'alice@helpdesk.example' })
            await executeQuery(
              `INSERT INTO tickets (id, title, status, owner_id) VALUES
          (1, 'VPN drops every hour', 'open', '${alice.user.id}'),
          (2, 'Printer on floor 3 jams', 'open', '${bob.user.id}')`
            )
            return { lead, alice }
          })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-006: a manual run stamps the member who started it as the author of the rows it creates and updates', async () => {
          const run = await request.post('/api/automations/log-note/trigger', { data: {} })
          expect(((await run.json()) as { status: string }).status).toBe('completed')
          const notes = await executeQuery('SELECT status, created_by, updated_by FROM notes')
          expect(notes.rows).toEqual([
            { status: 'triaged', created_by: alice.user.id, updated_by: alice.user.id },
          ])
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-005: a manual run paused on an approval resumes as the member who started it — the approval never widens what the run may write', async () => {
          const ownRun = await startClose(1)
          const otherRun = await startClose(2)
          const pendingFor = async (runId: string): Promise<string> =>
            (
              await executeQuery(
                `SELECT id FROM system.automation_approval_requests
               WHERE run_id = $1 AND status = 'pending'`,
                [runId]
              )
            ).rows[0].id as string
          const ownApproval = await pendingFor(ownRun)
          const otherApproval = await pendingFor(otherRun)
          await signIn({ email: lead.user.email, password: 'TestPassword123!' })
          expect((await approve(otherRun, otherApproval)).status()).toBe(200)
          expect((await approve(ownRun, ownApproval)).status()).toBe(200)
          await expect
            .poll(
              async () => (await executeQuery('SELECT status FROM tickets WHERE id = 1')).rows[0],
              { timeout: 10_000 }
            )
            .toEqual({ status: 'closed' })
          const theirs = await executeQuery('SELECT status FROM tickets WHERE id = 2')
          expect(theirs.rows[0]?.status).toBe('open')
        })
      }

      // ── Story 4: APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-4
      {
        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-4: a hand-started run sees only what its starter may see, and stops when its starter is banned — APP-AUTOMATION-ACTION-RECORD-AUTHORITY-007: a manual run reads records as the member who started it — a ticket hidden from her is refused, a list holds only hers, and a field she may not read never reaches the output', async () => {
          await startServerWithSchema(
            {
              name: 'help-desk',
              auth: authConfig,
              tables: [lookupTickets],
              automations: [
                {
                  name: 'look-up-ticket',
                  trigger: { type: 'manual', label: 'Look up ticket', requiredRole: 'member' },
                  actions: [
                    {
                      name: 'readTicket',
                      type: 'record',
                      operator: 'read',
                      props: { table: 'tickets', id: '{{trigger.data.ticket}}' },
                    },
                  ],
                },
              ],
            } as never,
            { freshDatabase: true }
          )
          const bob = await createAuthenticatedMember({ email: 'bob@helpdesk.example' })
          const alice = await createAuthenticatedMember({ email: 'alice@helpdesk.example' })
          await executeQuery(
            `INSERT INTO tickets (id, title, status, owner_id, internal_note) VALUES
            (1, 'VPN drops every hour', 'open', '${alice.user.id}', 'Escalated to the ISP'),
            (2, 'Printer on floor 3 jams', 'open', '${bob.user.id}', 'Replace the fuser unit')`
          )
          const own = await request.post('/api/automations/look-up-ticket/trigger', {
            data: { ticket: '1' },
          })
          const ownBody = await own.text()
          expect(ownBody).toContain('VPN drops every hour')
          expect(ownBody).not.toContain('Escalated to the ISP')
          const other = await request.post('/api/automations/look-up-ticket/trigger', {
            data: { ticket: '2' },
          })
          const otherBody = (await other.json()) as { status: string }
          expect(otherBody.status).toBe('failed')
          expect(JSON.stringify(otherBody)).not.toContain('Printer on floor 3 jams')
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-008: a manual run whose starter is banned while it waits on an approval fails when it resumes, and writes nothing', async () => {
          // The database carries over between boots, so the tickets table keeps
          // the internal note the first step declared.
          await startServerWithSchema({
            ...approvalsAndNotesApp,
            tables: [lookupTickets, ...approvalsAndNotesApp.tables.slice(1)],
          } as never)
          const lead = await createAuthenticatedAdmin({ email: 'lead@helpdesk.example' })
          const carol = await createAuthenticatedMember({ email: 'carol@helpdesk.example' })
          await executeQuery(
            `INSERT INTO tickets (id, title, status, owner_id) VALUES
            (3, 'Badge reader offline', 'open', '${carol.user.id}')`
          )
          const res = await request.post('/api/automations/close-ticket/trigger', {
            data: { ticket: 3 },
          })
          const body = (await res.json()) as { id?: string; runId?: string }
          const runId = (body.id ?? body.runId) as string
          const pending = await executeQuery(
            `SELECT id FROM system.automation_approval_requests
           WHERE run_id = $1 AND status = 'pending'`,
            [runId]
          )
          await signIn({ email: lead.user.email, password: 'TestPassword123!' })
          const banned = await request.post('/api/auth/admin/ban-user', {
            data: { userId: carol.user.id },
          })
          expect(banned.status()).toBe(200)
          const approved = await request.post(
            `/api/automations/runs/${runId}/approvals/${pending.rows[0].id as string}/approve`
          )
          expect(approved.status()).toBe(200)
          await expect
            .poll(
              async () =>
                (
                  await executeQuery(
                    `SELECT status FROM system.automation_runs
                   WHERE triggered_by_user_id = $1 AND status <> 'waiting-approval'`,
                    [carol.user.id]
                  )
                ).rows,
              { timeout: 10_000 }
            )
            .toEqual([{ status: 'failed' }])
          const hers = await executeQuery('SELECT status FROM tickets WHERE id = 3')
          expect(hers.rows[0]?.status).toBe('open')
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-009: a manual run that clears a many-to-many field unlinks only the links its starter may read, and a run nobody started unlinks them all', async () => {
          // Table identity is positional and the database carries over between
          // boots: the studio tables take fresh ids rather than re-keying `tickets`.
          // A populated table the next config stops declaring blocks its boot, so
          // the help-desk rows are emptied first.
          const studio = labelledProjectsApp('manual')
          await emptyAppTables(executeQuery)
          await startServerWithSchema({
            ...studio,
            tables: studio.tables.map((table) => ({ ...table, id: table.id + 2 })),
          } as never)
          await seedLabelledProject(executeQuery)
          await createAuthenticatedMember({ email: 'maya@studio.example' })
          const run = await request.post('/api/automations/clear-labels/trigger', {
            data: { project: 1 },
          })
          expect(((await run.json()) as { status: string }).status).toBe('completed')
          const kept = await executeQuery(
            'SELECT label_id FROM projects_labels WHERE project_id = 1 ORDER BY label_id'
          )
          expect(kept.rows).toEqual([{ label_id: 3 }])
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-010: a batch update or upsert that clears a many-to-many field unlinks as record/update does — only what the starter may read for a manual run, every link for a run nobody started', async () => {
          // Same database, same shifted table ids, and Maya still signed in: the
          // shared labels go back on the project before the batch update clears it.
          const shift = (app: ReturnType<typeof batchLabelsApp>) => ({
            ...app,
            tables: app.tables.map((table) => ({ ...table, id: table.id + 2 })),
          })
          await startServerWithSchema(shift(batchLabelsApp('manual')) as never)
          await executeQuery(
            'INSERT INTO projects_labels (project_id, label_id) VALUES (1, 1), (1, 2)'
          )
          const run = await request.post('/api/automations/clear-labels/trigger', {
            data: {
              items: [
                {
                  filter: { conditions: [{ field: 'id', operator: 'equals', value: 1 }] },
                  data: { labels: null },
                },
              ],
            },
          })
          expect(((await run.json()) as { status: string }).status).toBe('completed')
          const kept = await executeQuery(
            'SELECT label_id FROM projects_labels WHERE project_id = 1 ORDER BY label_id'
          )
          expect(kept.rows).toEqual([{ label_id: 3 }])

          await startServerWithSchema(shift(batchLabelsApp('webhook')) as never)
          await executeQuery(
            'INSERT INTO projects_labels (project_id, label_id) VALUES (1, 1), (1, 2)'
          )
          const system = await request.post('/api/automations/clear-labels/webhook', {
            data: { items: [{ title: 'Studio rebrand', labels: null }] },
          })
          expect(((await system.json()) as { status: string }).status).toBe('completed')
          const none = await executeQuery(
            'SELECT label_id FROM projects_labels WHERE project_id = 1'
          )
          expect(none.rows).toEqual([])
        })
      }

      // ── Story 5: APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-5
      {
        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-5: a hand-started run never reads a hidden record through a lookup, and a banned starter runs no step after an approval — APP-AUTOMATION-ACTION-RECORD-AUTHORITY-011: a manual run that reads a record, or lists them, leaves out the lookup of a linked record its starter may not read, keeps the key, and finds no record through a filter on it', async () => {
          await startServerWithSchema(labelLookupApp as never, { freshDatabase: true })
          await executeQuery([
            "INSERT INTO labels (id, name, owner_id, visibility) VALUES (1, 'Roadmap', 'nobody', 'team'), (3, 'Acquisition talks', 'theo', 'private')",
            "INSERT INTO projects (id, title, label) VALUES (1, 'Studio rebrand', 3), (2, 'Website refresh', 1)",
          ])
          await createAuthenticatedMember({ email: 'maya@studio.example' })
          const hidden = await request.post('/api/automations/look-up-project/trigger', {
            data: { project: '1' },
          })
          const hiddenBody = (await hidden.json()) as {
            status: string
            output?: { record?: Record<string, unknown> }
          }
          expect(hiddenBody.status).toBe('completed')
          expect(hiddenBody.output?.record).not.toHaveProperty('label_name')
          const listed = await request.post('/api/automations/list-projects/trigger', { data: {} })
          const listText = JSON.stringify(await listed.json())
          expect(listText).toContain('Roadmap')
          expect(listText).not.toContain('Acquisition talks')
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-012: a manual run whose starter is banned while it waits on an approval runs none of the steps after it — an email step sends nothing', async () => {
          // Table identity is positional and the database carries over between
          // boots: the studio rows are emptied and the tickets table takes a fresh id.
          const noticeTo = `alice-${Date.now()}@notices.helpdesk.example`
          await emptyAppTables(executeQuery)
          await startServerWithSchema({
            name: 'help-desk',
            auth: authConfig,
            tables: [{ ...helpDeskTickets, id: 3 }],
            automations: [
              {
                name: 'close-ticket',
                trigger: { type: 'manual', label: 'Close ticket', requiredRole: 'member' },
                actions: [
                  {
                    name: 'leadApproves',
                    type: 'approval',
                    operator: 'request',
                    props: { approvers: 'all-admins', message: 'Close ticket?' },
                  },
                  {
                    name: 'noticeRequester',
                    type: 'email',
                    operator: 'send',
                    props: {
                      to: '{{trigger.data.notify}}',
                      subject: 'Your ticket is being closed',
                      body: '<p>A lead approved your request.</p>',
                    },
                  },
                ],
              },
            ],
          } as never)
          const lead = await createAuthenticatedAdmin({ email: 'lead@helpdesk.example' })
          const alice = await createAuthenticatedMember({ email: 'alice@helpdesk.example' })
          const started = await request.post('/api/automations/close-ticket/trigger', {
            data: { ticket: 1, notify: noticeTo },
          })
          const startedBody = (await started.json()) as { id?: string; runId?: string }
          const runId = (startedBody.id ?? startedBody.runId) as string
          const pending = await executeQuery(
            `SELECT id FROM system.automation_approval_requests WHERE run_id = $1 AND status = 'pending'`,
            [runId]
          )
          await signIn({ email: lead.user.email, password: 'TestPassword123!' })
          await request.post('/api/auth/admin/ban-user', { data: { userId: alice.user.id } })
          await request.post(
            `/api/automations/runs/${runId}/approvals/${pending.rows[0].id}/approve`
          )
          await expect
            .poll(
              async () =>
                (
                  await executeQuery(
                    `SELECT status FROM system.automation_runs
                   WHERE triggered_by_user_id = $1 AND status <> 'waiting-approval'`,
                    [alice.user.id]
                  )
                ).rows,
              { timeout: 10_000 }
            )
            .toEqual([{ status: 'failed' }])
          expect(await mailpit.searchMessages(`to:${noticeTo}`)).toHaveLength(0)
        })
      }

      // ── Story 6: APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-6
      {
        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-6: a hand-started run never reads a hidden record through a many-to-many lookup', async () => {
          await startServerWithSchema(labelNamesApp as never, { freshDatabase: true })
          await createAuthenticatedAdmin({ email: 'admin@studio.example' })
          await executeQuery([
            "INSERT INTO labels (id, name, owner_id, visibility) VALUES (1, 'Roadmap', 'nobody', 'team'), (3, 'Acquisition talks', 'theo', 'private')",
            "INSERT INTO projects (id, title) VALUES (1, 'Studio rebrand')",
          ])
          const linked = await request.patch('/api/tables/projects/records/1', {
            data: { fields: { labels: [1, 3] } },
          })
          expect(linked.ok(), await linked.text()).toBe(true)
          await createAuthenticatedMember({ email: 'maya@studio.example' })
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-013: a manual run that reads a record, or lists them, carries a many-to-many lookup with only the values of the linked records its starter may read', async () => {
          const read = await request.post('/api/automations/look-up-project/trigger', {
            data: { project: '1' },
          })
          const readText = await read.text()
          expect(readText).toContain('Roadmap')
          expect(readText).not.toContain('Acquisition talks')
          const listed = await request.post('/api/automations/list-projects/trigger', { data: {} })
          expect(await listed.text()).not.toContain('Acquisition talks')
        })
      }

      // ── Story 7: APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-7
      {
        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-7: a hand-started run reads records in the shape the records API gives its starter', async () => {
          await startServerWithSchema(projectDeskApp as never, { freshDatabase: true })
          await seedProjectDesk(executeQuery)
          await createAuthenticatedMember({ email: 'maya@studio.example' })
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-014: a manual run that reads a record, or lists them, receives each record exactly as the records API answers its starter', async () => {
          const answer = async (id: string) =>
            (await (await request.get(`/api/tables/projects/records/${id}`)).json()) as Record<
              string,
              unknown
            >
          const read = await request.post('/api/automations/look-up-project/trigger', {
            data: { project: '2' },
          })
          expect((await read.json()).output?.record).toEqual(await answer('2'))
          const listed = await request.post('/api/automations/list-projects/trigger', { data: {} })
          const records = ((await listed.json()).output?.records ?? []) as ReadonlyArray<
            Record<string, unknown>
          >
          expect(records.find((r) => String(r['id']) === '1')).toEqual(await answer('1'))
        })
      }

      // ── Story 8: APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-8
      {
        const run = async (automation: string, data: Record<string, unknown>) =>
          (
            (await (
              await request.post(`/api/automations/${automation}/trigger`, { data })
            ).json()) as {
              status: string
            }
          ).status

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-8: a rep logs calls by hand only against rows she may read', async () => {
          await startServerWithSchema(callDeskApp as never, { freshDatabase: true })
          const { user: nadia } = await createAuthenticatedMember({ email: 'nadia@calls.example' })
          await executeQuery([
            `INSERT INTO accounts (id, company, owner_id) VALUES (100, 'Harbor Logistics', '${nadia.id}'), (101, 'Northwind Bakery', 'another-rep')`,
            "INSERT INTO matters (id, title) VALUES (100, 'Northwind contract dispute')",
          ])
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-015: a hidden link fails as a missing one, and files nothing', async () => {
          expect(await run('log-call', { summary: 'Renewal call', account: 100 })).toBe('completed')
          expect(await run('log-call', { summary: 'Pricing', account: 101 })).toBe('failed')
          expect(await run('log-legal-call', { summary: 'Legal', matter: 100 })).toBe('failed')
          const stored = await executeQuery('SELECT summary FROM calls ORDER BY summary')
          expect(stored.rows).toEqual([{ summary: 'Renewal call' }])
        })
      }

      // ── Story 9: APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-9
      {
        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-9: a member retitles by hand only the court files she may read', async () => {
          await startServerWithSchema(courtRegistryAutomationApp as never, { freshDatabase: true })
          await executeQuery(SEED_AUTOMATION_COURT_FILES)
          await createAuthenticatedMember({ email: 'theo@registry.example' })
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-016: a run on a hidden row fails, and changes nothing', async () => {
          const response = await request.post('/api/automations/retitle-file/trigger', {
            data: { file: 101, title: 'Witness protection order (lifted)' },
          })
          expect(((await response.json()) as { status: string }).status).toBe('failed')
          const rows = await executeQuery('SELECT title FROM court_files WHERE id = 101')
          expect(rows.rows[0]?.title).toBe('Witness protection order')
        })
      }

      // ── Story 10: APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-10
      {
        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-10: an approver signs off a pay review without reading the band it read', async () => {
          await startServerWithSchema(payReviewAutomationApp as never, { freshDatabase: true })
          await executeQuery(SEED_PAY_REVIEW)
          await createAuthenticatedMember({
            email: 'omar@hive.example',
            password: 'SecurePass123!',
          })
          await createAuthenticatedAdmin({ email: 'ines@hive.example' })
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-017: the approver reads the run without the related value', async () => {
          const started = (await (
            await request.post('/api/automations/pay-review/webhook', { data: { team: 1 } })
          ).json()) as { readonly id?: string; readonly runId?: string }
          const runId = (started.id ?? started.runId) as string
          await signIn({ email: 'omar@hive.example', password: 'SecurePass123!' })
          const omarRun = await request.get(`/api/automations/runs/${runId}`)
          expect(omarRun.status()).toBe(200)
          const body = JSON.stringify(await omarRun.json())
          expect(body).toContain('readTeam')
          expect(body).not.toContain('Band E')
        })
      }

      // ── Story 10, through a link: APP-AUTOMATION-ACTION-RECORD-AUTHORITY-040
      {
        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-040: the approver reads the run without the link to many records she may not read', async () => {
          await startServerWithSchema(bonusReviewAutomationApp as never, { freshDatabase: true })
          await executeQuery(SEED_BONUS_REVIEW)
          await createAuthenticatedMember({
            email: 'omar@hive.example',
            password: 'SecurePass123!',
          })
          await createAuthenticatedAdmin({ email: 'ines@hive.example' })
          const started = (await (
            await request.post('/api/automations/bonus-review/webhook', { data: { team: 1 } })
          ).json()) as { readonly id?: string; readonly runId?: string }
          const runId = (started.id ?? started.runId) as string
          await signIn({ email: 'omar@hive.example', password: 'SecurePass123!' })
          const omarRun = await runDetail(request, runId)
          const step = stepOf(omarRun, 'readTeam')
          expect(step).toBeDefined()
          expect(JSON.stringify(step?.output ?? {})).not.toContain('bonuses')
          expect(JSON.stringify(omarRun)).not.toContain('Retention award')
        })
      }

      // ── Story 11: APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-11
      {
        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-11: an approver lets a ticket in without reading the hidden attendee it read', async () => {
          await startServerWithSchema(doorDeskAutomationApp as never, { freshDatabase: true })
          await executeQuery(SEED_DOOR_DESK)
          await createAuthenticatedMember({
            email: 'omar@hive.example',
            password: 'SecurePass123!',
          })
          await createAuthenticatedAdmin({ email: 'ines@hive.example' })
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-018: the approver reads the run without the row-hidden value', async () => {
          const started = (await (
            await request.post('/api/automations/door-check/webhook', { data: { ticket: 1 } })
          ).json()) as { readonly id?: string; readonly runId?: string }
          const runId = (started.id ?? started.runId) as string
          await signIn({ email: 'omar@hive.example', password: 'SecurePass123!' })
          const omarRun = await request.get(`/api/automations/runs/${runId}`)
          expect(omarRun.status()).toBe(200)
          const body = JSON.stringify(await omarRun.json())
          expect(body).toContain('readTicket')
          expect(body).not.toContain('Ada')
        })
      }

      // ── Story 12: APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-12
      {
        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-12: an approver reads the ticket a run read when its attendee is hers to read', async () => {
          await startServerWithSchema(doorDeskAutomationApp as never, { freshDatabase: true })
          await executeQuery([
            ...SEED_DOOR_DESK,
            "INSERT INTO registrations (id, attendee, visibility) VALUES (2, 'Lena Hoffmann', 'team')",
            "INSERT INTO tickets (id, code, registration) VALUES (2, 'T-202', 2)",
          ])
          await createAuthenticatedMember({
            email: 'omar@hive.example',
            password: 'SecurePass123!',
          })
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-019: the run on a readable ticket shows its output, the run on a hidden one does not', async () => {
          const own = await (await request.get('/api/tables/tickets/records/2')).json()
          expect(own.fields.attendee_name).toBe('Lena Hoffmann')
          await createAuthenticatedAdmin({ email: 'ines@hive.example' })
          const start = async (ticket: number): Promise<string> => {
            const started = (await (
              await request.post('/api/automations/door-check/webhook', { data: { ticket } })
            ).json()) as { readonly id?: string; readonly runId?: string }
            return (started.id ?? started.runId) as string
          }
          const lenasRun = await start(2)
          const adasRun = await start(1)
          await signIn({ email: 'omar@hive.example', password: 'SecurePass123!' })
          const lenas = JSON.stringify(
            await (await request.get(`/api/automations/runs/${lenasRun}`)).json()
          )
          const adas = JSON.stringify(
            await (await request.get(`/api/automations/runs/${adasRun}`)).json()
          )
          expect(lenas).toContain('Lena Hoffmann')
          expect(adas).toContain('readTicket')
          expect(adas).not.toContain('Ada')
        })
      }

      // ── Story 13: APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-13
      {
        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-13: an approver lets a new ticket in without reading the hidden values it was captured with', async () => {
          await startServerWithSchema(doorIntakeAutomationApp as never, { freshDatabase: true })
          await executeQuery([
            "INSERT INTO registrations (id, attendee, visibility) VALUES (1, 'Ada Lindqvist', 'private')",
            "INSERT INTO perks (id, perk) VALUES (1, 'Backstage pass VIP')",
          ])
          await createAuthenticatedMember({
            email: 'omar@hive.example',
            password: 'SecurePass123!',
          })
          await createAuthenticatedAdmin({ email: 'ines@hive.example' })
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-020: the run list and detail withhold the captured record', async () => {
          const issued = await request.post('/api/tables/tickets/records', {
            data: { fields: { code: 'T-201', registration: 1, perk_ref: 1 } },
          })
          expect(issued.status()).toBe(201)
          const changed = await request.patch('/api/tables/tickets/records/1', {
            data: { fields: { code: 'T-201-B' } },
          })
          expect(changed.status()).toBe(200)
          const listPath = '/api/automations/runs?automationName=door-intake'
          await expect
            .poll(async () =>
              (
                (await (await request.get(listPath)).json()) as {
                  runs: ReadonlyArray<{ status: string }>
                }
              ).runs.map((run) => run.status)
            )
            .toEqual(['waiting-approval', 'waiting-approval'])
          await signIn({ email: 'omar@hive.example', password: 'SecurePass123!' })
          const listed = (await (await request.get(listPath)).json()) as {
            runs: ReadonlyArray<{ id: string }>
          }
          expect(listed.runs).toHaveLength(2)
          const details = await Promise.all(
            listed.runs.map(async (run) =>
              JSON.stringify(await (await request.get(`/api/automations/runs/${run.id}`)).json())
            )
          )
          for (const detail of details) expect(detail).toContain('doorSignsOff')
          for (const body of [JSON.stringify(listed), ...details]) {
            expect(body).not.toContain('Ada')
            expect(body).not.toContain('private')
            expect(body).not.toContain('Backstage')
          }
        })
      }

      // ── Story 14: APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-14
      {
        const { adasCheck, adasFailure } =
          await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-14: an approver reads what a run relayed only when she may read where it came from', async () => {
            await startServerWithSchema(doorRelayAutomationApp as never, { freshDatabase: true })
            await executeQuery(SEED_TWO_REGISTRATIONS)
            await createAuthenticatedMember({
              email: 'omar@hive.example',
              password: 'SecurePass123!',
            })
            await createAuthenticatedAdmin({
              email: 'ines@hive.example',
              password: 'SecurePass123!',
            })
            await issueTicket(request, 'T-201', 1)
            await issueTicket(request, 'T-202', 2)
            await expect.poll(async () => (await runsOf(request, 'door-check')).length).toBe(2)
            await expect.poll(async () => (await runsOf(request, 'door-failure')).length).toBe(2)
            const adasCheck = await runCarrying(request, 'door-check', 'Ada Lindqvist')
            const adasFailure = await runCarrying(request, 'door-failure', 'Ada Lindqvist')
            await signIn({ email: 'omar@hive.example', password: 'SecurePass123!' })
            return { adasCheck, adasFailure }
          })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-021: a relay from a hidden record names no one', async () => {
          const runs = JSON.stringify([
            await runDetail(request, adasCheck),
            await runDetail(request, adasFailure),
          ])
          expect(runs).toContain('doorSignsOff')
          expect(runs).not.toContain('Ada')
          expect(JSON.stringify(await approvalsOf(request))).not.toContain('Ada')
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-022: a relay from a readable record is shown', async () => {
          const messages = (await approvalsOf(request)).map((approval) => approval.message)
          expect(messages).toContain('Let Lena Hoffmann in?')
          expect(messages).toContain('Intake failed: refused Lena Hoffmann')
        })
      }

      // ── Story 15: APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-15
      {
        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-15: an approver two calls away reads only what every run before hers lets her read', async () => {
          await startServerWithSchema(doorChainAutomationApp as never, { freshDatabase: true })
          await executeQuery(SEED_TWO_REGISTRATIONS)
          await createAuthenticatedMember({
            email: 'omar@hive.example',
            password: 'SecurePass123!',
          })
          await createAuthenticatedAdmin({ email: 'ines@hive.example', password: 'SecurePass123!' })
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-023: the chain names Lena and never Ada', async () => {
          await issueTicket(request, 'T-201', 1)
          await issueTicket(request, 'T-202', 2)
          await expect.poll(async () => (await runsOf(request, 'door-final')).length).toBe(2)
          await signIn({ email: 'omar@hive.example', password: 'SecurePass123!' })
          const everything = await everyRoadTo(request, ['door-final'])
          expect(everything).toContain('Lena Hoffmann')
          expect(everything).not.toContain('Ada')
        })
      }

      // ── Story 16: APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-16
      {
        const { adasIntake, adasCheck } =
          await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-16: an approver of an intake run reads neither its request nor its steps when the ticket it captured is hidden from her', async () => {
            await startServerWithSchema(doorIntakeEchoAutomationApp as never, {
              freshDatabase: true,
            })
            await executeQuery(SEED_TWO_REGISTRATIONS)
            await createAuthenticatedMember({
              email: 'omar@hive.example',
              password: 'SecurePass123!',
            })
            await createAuthenticatedAdmin({
              email: 'ines@hive.example',
              password: 'SecurePass123!',
            })
            await issueTicket(request, 'T-201', 1)
            await issueTicket(request, 'T-202', 2)
            await expect.poll(async () => (await runsOf(request, 'door-check')).length).toBe(2)
            const adasIntake = await runCarrying(request, 'door-intake', 'Ada Lindqvist')
            const adasCheck = await runCarrying(request, 'door-check', 'Ada Lindqvist')
            await signIn({ email: 'omar@hive.example', password: 'SecurePass123!' })
            return { adasIntake, adasCheck }
          })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-025: the request is null for Ada and written for Lena', async () => {
          const approvals = await approvalsOf(request)
          expect(approvals.find((item) => item.runId === adasIntake)?.message).toBeNull()
          expect(approvals.map((item) => item.message)).toContain('Let Lena Hoffmann in?')
          expect(JSON.stringify(approvals)).not.toContain('Ada')
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-026: the steps of both runs on Ada withhold their output', async () => {
          expectStepsWithheld(await runDetail(request, adasIntake), [
            'echo',
            'handOn',
            'doorSignsOff',
          ])
          expectStepsWithheld(await runDetail(request, adasCheck), ['echo', 'doorSignsOff'])
        })
      }

      // ── Story 17: APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-17
      {
        const { verifyAda, askLena, askAda, scriptLena, scriptAda, scriptState } =
          await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-17: an approver of the door desk reads what each run read only as far as she may read it', async () => {
            await startServerWithSchema(doorDeskWebhooksAutomationApp as never, {
              freshDatabase: true,
            })
            await executeQuery(SEED_TWO_TICKETS)
            await createAuthenticatedMember({
              email: 'omar@hive.example',
              password: 'SecurePass123!',
            })
            await createAuthenticatedAdmin({
              email: 'ines@hive.example',
              password: 'SecurePass123!',
            })
            const posted = await request.post('/api/automations/door-desk-in/webhook', {
              data: { attendee: 'Ada Lindqvist' },
            })
            expect(posted.ok()).toBe(true)
            await expect.poll(async () => (await runsOf(request, 'door-check')).length).toBe(1)
            const verifyAda = await postTicket(request, 'door-verify', 1)
            const askLena = await postTicket(request, 'door-ask', 2)
            const askAda = await postTicket(request, 'door-ask', 1)
            const scriptLena = await postTicket(request, 'door-script', 2)
            const scriptAda = await postTicket(request, 'door-script', 1)
            const scriptState = await postTicket(request, 'door-script-state', 2)
            await signIn({ email: 'omar@hive.example', password: 'SecurePass123!' })
            return { verifyAda, askLena, askAda, scriptLena, scriptAda, scriptState }
          })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-024: a name the request carried is shown as handed on', async () => {
          const [checkRun] = await runsOf(request, 'door-check')
          const check = await runDetail(request, checkRun!.id)
          expect(stepOf(check, 'echo')?.output).toEqual({ value: 'Ada Lindqvist' })
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-027: a failed step keeps its status, not its error', async () => {
          const run = await runDetail(request, verifyAda)
          expect(stepOf(run, 'refuse')?.status).toBe('failed')
          expect(stepOf(run, 'refuse')?.error ?? null).toBeNull()
          expect(run.error ?? null).toBeNull()
          expect(JSON.stringify(run)).not.toContain('Ada')
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-028: a synchronous call is judged by what the called run read', async () => {
          expect(stepOf(await runDetail(request, askLena), 'askAttendee')?.output).toEqual({
            result: { attendee: 'Lena Hoffmann' },
          })
          expect(JSON.stringify(await runDetail(request, askAda))).not.toContain('Ada')
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-029: a script that read a readable record is shown', async () => {
          expect(stepOf(await runDetail(request, scriptLena), 'lookUp')?.output).toEqual({
            attendee: 'Lena Hoffmann',
          })
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-030: a script that read a hidden record is withheld', async () => {
          expectStepsWithheld(await runDetail(request, scriptAda), ['lookUp', 'doorSignsOff'])
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-031: a script that called an unjudged action is withheld', async () => {
          expectStepsWithheld(await runDetail(request, scriptState), ['lookUp', 'doorSignsOff'])
        })
      }

      // ── Story 18: APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-18
      {
        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-18: a member keeps the pay desk by hand, and her updates and deletes reach only what she may read', async () => {
          await startServerWithSchema(payDeskApp as never, { freshDatabase: true })
          await executeQuery(PAY_DESK_ROWS)
          await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-032: a filter on a field she may not read fails alike, and changes nothing', async () => {
          const runs = [
            await startPayDeskRun(request, 'rebadge-by-salary', {
              salary: 58_317,
              badge: 'B-5001',
            }),
            await startPayDeskRun(request, 'rebadge-by-salary', {
              salary: 64_129,
              badge: 'B-5003',
            }),
            await startPayDeskRun(request, 'remove-by-salary', { salary: 58_317 }),
          ]
          for (const run of runs) expect(run.status).toBe('failed')
          expect(runs[1]!.error).toBe(runs[0]!.error)
          expect(await livePayDesk(executeQuery)).toEqual([
            { id: 101, badge: 'B-1042' },
            { id: 102, badge: 'B-2077' },
          ])
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-033: a filter on fields she may read reaches only the rows she may read', async () => {
          const onHidden = await startPayDeskRun(request, 'rebadge-by-name', {
            name: 'Benali',
            badge: 'B-5001',
          })
          expect(onHidden).toMatchObject({ status: 'completed', output: { updated: 0, ids: [] } })
          const everyone = await startPayDeskRun(request, 'rebadge-by-name', {
            name: 'e',
            badge: 'B-5003',
          })
          expect(everyone).toMatchObject({
            status: 'completed',
            output: { updated: 1, ids: ['101'] },
          })
          const removed = await startPayDeskRun(request, 'remove-by-name', { name: 'e' })
          expect(removed).toMatchObject({ status: 'completed', output: { deletedCount: 1 } })
          expect(await livePayDesk(executeQuery)).toEqual([{ id: 102, badge: 'B-2077' }])
        })
      }

      // ── Story 19: APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-19
      {
        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-19: a member keeps the pay desk by hand, and her upserts and batches match only what she may read', async () => {
          await startServerWithSchema(payDeskWritesApp as never, { freshDatabase: true })
          await executeQuery(PAY_DESK_ROWS)
          await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-035: an upsert whose match is hidden creates, and one matching on a hidden field fails', async () => {
          const onHidden = await startPayDeskRun(request, 'file-by-name', {
            name: 'Hugo Benali',
            badge: 'B-6001',
          })
          expect(onHidden).toMatchObject({ status: 'completed', output: { operation: 'created' } })
          const bySalary = await startPayDeskRun(request, 'file-by-salary', {
            salary: 58_317,
            name: 'Margaux Lefèvre',
            badge: 'B-6003',
          })
          expect(bySalary).toMatchObject({ status: 'failed', error: 'Resource not found' })
          expect(await payDeskStaffRows(executeQuery)).toEqual([
            { name: 'Margaux Lefèvre', badge: 'B-1042' },
            { name: 'Hugo Benali', badge: 'B-2077' },
            { name: 'Hugo Benali', badge: 'B-6001' },
          ])
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-036: a batch update matching only a hidden row matches nothing', async () => {
          const onHidden = await startPayDeskRun(request, 'rebadge-many', {
            items: [
              {
                filter: { conditions: [{ field: 'badge', operator: 'equals', value: 'B-2077' }] },
                data: { badge: 'B-7001' },
              },
            ],
          })
          expect(onHidden.status).toBe('failed')
          expect(String(onHidden.error)).toContain('matched no records')
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-037: a batch upsert matching on a hidden field fails', async () => {
          const run = await startPayDeskRun(request, 'sync-by-salary', {
            items: [{ salary: 64_129, name: 'Léna Garnier', badge: 'B-8003', studio: 'north' }],
          })
          expect({ status: run.status, error: run.error }).toEqual({
            status: 'failed',
            error: 'Resource not found',
          })
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-038: a batch delete filtering on a hidden field deletes nothing', async () => {
          const run = await startPayDeskRun(request, 'purge-by-salary', { above: 50_000 })
          expect(run).toMatchObject({
            status: 'failed',
            error: 'Resource not found',
            output: { matched: 0, deleted: 0 },
          })
          expect(await payDeskStaffRows(executeQuery)).toHaveLength(3)
        })
      }

      // APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-20, on a database of its own
      {
        // GIVEN: the pay desk, and Nadia, a member
        await startServerWithSchema(payDeskWritesApp as never, { freshDatabase: true })
        await executeQuery(PAY_DESK_ROWS)
        await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-20: a member rebadges the pay desk by hand, and a badge someone else holds is refused like any other write — APP-AUTOMATION-ACTION-RECORD-AUTHORITY-034: a badge Hugo holds is refused with Resource not found, on an update and on a create', async () => {
          const onUpdate = await startPayDeskRun(request, 'rebadge-by-name', {
            name: 'Lefèvre',
            badge: 'B-2077',
          })
          const onCreate = await startPayDeskRun(request, 'file-by-name', {
            name: 'Inès Okafor',
            badge: 'B-2077',
          })
          for (const run of [onUpdate, onCreate]) {
            expect({ status: run.status, error: run.error }).toEqual({
              status: 'failed',
              error: 'Resource not found',
            })
          }
          expect(await payDeskStaffRows(executeQuery)).toEqual([
            { name: 'Margaux Lefèvre', badge: 'B-1042' },
            { name: 'Hugo Benali', badge: 'B-2077' },
          ])
        })
      }

      await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-039: a batch item colliding with a value another row holds fails with Resource not found, and the operator keeps the reason', async () => {
        await startServerWithSchema(
          {
            ...payDeskWritesApp,
            automations: [
              ...payDeskWritesApp.automations,
              payDeskAutomation('enrol-many', 'Enrol many', {
                name: 'enrol',
                type: 'record',
                operator: 'batchCreate',
                props: { table: 'employees', items: sentItems },
              }),
              payDeskAutomation('sync-by-name', 'Sync by name', {
                name: 'sync',
                type: 'record',
                operator: 'batchUpsert',
                props: { table: 'employees', matchField: 'name', items: sentItems },
              }),
            ],
          } as never,
          { freshDatabase: true }
        )
        await executeQuery(PAY_DESK_ROWS)
        await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })
        const enrolHidden = await startPayDeskRun(request, 'enrol-many', {
          items: [newcomer('B-2077')],
        })
        const rebadgeHidden = await startPayDeskRun(request, 'rebadge-many', {
          items: [byName('Lefèvre', 'B-2077')],
        })
        const syncHidden = await startPayDeskRun(request, 'sync-by-name', {
          items: [{ name: 'Margaux Lefèvre', badge: 'B-2077', studio: 'north' }],
        })
        for (const [run, step] of [
          [enrolHidden, 'enrol'],
          [rebadgeHidden, 'rebadge'],
          [syncHidden, 'sync'],
        ] as const) {
          expect({ status: run.status, error: run.error }).toEqual({
            status: 'failed',
            error: 'Resource not found',
          })
          const detail = await runDetail(request, runIdOf(run))
          expect(stepOf(detail, step)).toMatchObject({ error: 'Resource not found' })
          expect(JSON.stringify(detail)).not.toMatch(/unique|constraint|failed to update/i)
        }
        await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
        const asOperator = await runDetail(request, runIdOf(rebadgeHidden))
        expect(stepOf(asOperator, 'rebadge')?.error).toContain(
          'Failed to update record 101 in employees'
        )
      })

      await test.step("APP-AUTOMATION-ACTION-RECORD-AUTHORITY-048: a retried manual run shows its starter each attempt with the run's own error, and the operator keeps the reason", async () => {
        await startServerWithSchema(
          {
            ...payDeskWritesApp,
            automations: [
              {
                ...payDeskAutomation('rebadge-twice', 'Rebadge, tried twice', {
                  name: 'rebadge',
                  type: 'record',
                  operator: 'update',
                  props: {
                    table: 'employees',
                    filter: whereSent('name', 'contains', 'name'),
                    data: { badge: '{{trigger.data.badge}}' },
                  },
                }),
                retry: { maxAttempts: 2 },
              },
            ],
          } as never,
          { freshDatabase: true }
        )
        await executeQuery(PAY_DESK_ROWS)
        await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })
        const run = await startPayDeskRun(request, 'rebadge-twice', {
          name: 'Lefèvre',
          badge: 'B-2077',
        })
        expect({ status: run.status, error: run.error }).toMatchObject({
          error: 'Resource not found',
        })
        const detail = (await runDetail(request, runIdOf(run))) as unknown as {
          readonly attempts?: ReadonlyArray<{ readonly error?: string }>
        }
        expect(detail.attempts).toHaveLength(2)
        for (const attempt of detail.attempts ?? []) {
          expect(attempt.error).toBe('Resource not found')
        }
        expect(JSON.stringify(detail)).not.toMatch(/unique|constraint|duplicate|failed to update/i)
        await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
        const asOperator = (await runDetail(request, runIdOf(run))) as unknown as {
          readonly attempts?: ReadonlyArray<{ readonly error?: string }>
        }
        expect(asOperator.attempts?.[0]?.error).toContain(
          'Failed to update record 101 in employees'
        )
      })

      // The pay desk that tries each rebadge twice, its MCP server on: one boot
      // serves every road that answers a start.
      {
        const startRun = async (
          path: string,
          data: Record<string, unknown>
        ): Promise<StartedRun> => {
          const response = await request.post(`/api/automations/${path}`, { data })
          expect(response.status(), await response.text()).toBe(200)
          return (await response.json()) as StartedRun
        }
        const reason = /unique|constraint|duplicate|failed to update/i
        const bothReasons = [
          expect.stringContaining('Failed to update record 101 in employees'),
          expect.stringContaining('Failed to update record 101 in employees'),
        ]

        const { inesKey, nadiaKey } =
          await test.step('Setup: the pay desk whose rebadges are each tried twice', async () => {
            await startServerWithSchema({ ...payDeskRetriesApp, auth: MCP_AUTH } as never, {
              freshDatabase: true,
              env: { MCP_ENABLED: 'true' },
            })
            await executeQuery(PAY_DESK_ROWS)
            await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
            const adminKey = await createApiKey({ name: 'mcp-ines' })
            await createAuthenticatedMember({
              email: 'nadia@verdier.example',
              password: 'Pass123!',
            })
            const memberKey = await createApiKey({ name: 'mcp-nadia' })
            return { inesKey: adminKey.key, nadiaKey: memberKey.key }
          })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-049: the trigger, a replay and a run that goes on answer each attempt as the run detail shows it, a pressed run included', async () => {
          const triggered = await startRun('rebadge-twice/trigger', TAKEN_BADGE)
          const pressed = await startRun('rebadge-twice/form-action', { inputData: TAKEN_BADGE })
          const wentOn = await startRun('rebadge-or-go-on/trigger', TAKEN_BADGE)
          const stopped = await startRun('rebadge-then-check/trigger', TAKEN_BADGE)
          const replayed = await startRun(`rebadge-then-check/runs/${stopped.id}/replay`, {})
          expect(triggered).toMatchObject({ status: 'failed', error: 'Resource not found' })
          const answers = { triggered, pressed, wentOn, replayed }
          for (const [road, run] of Object.entries(answers)) {
            expect(await attemptErrorsInDetail(request, run.id), road).toEqual(BOTH_ATTEMPTS_SHAPED)
          }
          for (const run of [triggered, wentOn, replayed]) {
            expect(attemptErrors(run.output)).toEqual(BOTH_ATTEMPTS_SHAPED)
          }
          expect(JSON.stringify(answers)).not.toMatch(reason)
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-050: the MCP tool answers each attempt as the run detail shows it, and an admin key reads the reason', async () => {
          const callRebadge = async (key: string): Promise<StartedRun> => {
            await mcpClient.connect('http', asApiKey(key))
            const result = await mcpClient.callTool(
              'pay-desk_automation_rebadge-twice',
              TAKEN_BADGE
            )
            return JSON.parse(result.content?.[0]?.text ?? '{}') as StartedRun
          }
          const viaMcp = await callRebadge(nadiaKey)
          expect(viaMcp).toMatchObject({ status: 'failed', error: 'Resource not found' })
          expect(await attemptErrorsInDetail(request, viaMcp.id)).toEqual(BOTH_ATTEMPTS_SHAPED)
          expect(attemptErrors(viaMcp.output)).toEqual(BOTH_ATTEMPTS_SHAPED)
          expect(JSON.stringify(viaMcp)).not.toMatch(reason)
          expect(attemptErrors((await callRebadge(inesKey)).output)).toEqual(bothReasons)
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-049: an admin who starts the same run reads the reason on each attempt', async () => {
          await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
          const asOperator = await startRun('rebadge-twice/trigger', TAKEN_BADGE)
          expect(attemptErrors(asOperator.output)).toEqual(bothReasons)
        })
      }

      await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-041: a manual loop whose item collides tells its starter Resource not found in its error and its results, and the operator keeps the reason', async () => {
        await startServerWithSchema(
          {
            ...payDeskWritesApp,
            automations: [
              enrolEach('enrol-each', 'Enrol each', false),
              enrolEach('enrol-each-past-failures', 'Enrol each, past failures', true),
            ],
          } as never,
          { freshDatabase: true }
        )
        await executeQuery(PAY_DESK_ROWS)
        await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })
        const stopping = await startPayDeskRun(request, 'enrol-each', {
          items: [newcomer('B-2077')],
        })
        expect({ status: stopping.status, error: stopping.error }).toEqual({
          status: 'failed',
          error: 'Resource not found',
        })
        const goingPast = await startPayDeskRun(request, 'enrol-each-past-failures', {
          items: [{ name: 'Léna Garnier', badge: 'B-3310', studio: 'north' }, newcomer('B-2077')],
        })
        expect(goingPast.status).not.toBe('failed')
        const stoppingDetail = await runDetail(request, runIdOf(stopping))
        expect(stepOf(stoppingDetail, 'enrolEach')).toMatchObject({ error: 'Resource not found' })
        const goingPastDetail = await runDetail(request, runIdOf(goingPast))
        expect(stepOf(goingPastDetail, 'enrolEach')?.output).toMatchObject({
          results: [expect.anything(), { error: 'Resource not found' }],
        })
        for (const detail of [stoppingDetail, goingPastDetail]) {
          expect(JSON.stringify(detail)).not.toMatch(
            /unique|constraint|duplicate|failed to create/i
          )
        }
        await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
        const asOperator = await runDetail(request, runIdOf(stopping))
        expect(JSON.stringify(stepOf(asOperator, 'enrolEach'))).toMatch(/unique/i)
      })

      // ── Story 21: APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-21
      {
        const QUOTE_DESK_INES = {
          email: 'ines@atelier-nord.example',
          password: 'InesNord1234!',
          name: 'Ines Garnier',
        } as const
        const quoteDesk = { granted: '', ungranted: '' }

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-21: a viewer granted one quote reads by hand exactly what the records API answers her', async () => {
          await startServerWithSchema(quoteDeskApp as never, { freshDatabase: true })
          const lucas = await createAuthenticatedViewer(QUOTE_DESK_LUCAS)
          await createAuthenticatedViewer(QUOTE_DESK_INES)
          await createAuthenticatedAdmin(QUOTE_DESK_CAMILLE)
          const quotes = await seedQuoteDesk(request, lucas.user.id)
          quoteDesk.granted = quotes['DV-2026-0142']
          quoteDesk.ungranted = quotes['DV-2026-0072']
          await signIn(QUOTE_DESK_LUCAS)
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-042: a list holds only the granted quote, and a read of another fails as a missing one', async () => {
          const listed = await startQuoteDeskRun(request, 'list-quotes')
          expect(listedQuoteIds(listed.output)).toEqual([quoteDesk.granted])
          const detail = await runDetail(request, listed.id)
          expect(listedQuoteIds(stepOf(detail, 'listQuotes')?.output)).toEqual([quoteDesk.granted])
          const lookedUp = await startQuoteDeskRun(request, 'look-up-quote', {
            quote: quoteDesk.ungranted,
          })
          expect({ status: lookedUp.status, error: lookedUp.error }).toEqual({
            status: 'failed',
            error: 'Resource not found',
          })
          expect(lookedUp.output?.record).toBeUndefined()
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-045: the granted quote reaches the run as the records API answers him', async () => {
          const answer = await request.get(`/api/tables/quotes/records/${quoteDesk.granted}`)
          const theApiAnswers = (await answer.json()) as Record<string, unknown>
          expect(JSON.stringify(theApiAnswers)).toContain('DV-2026-0142')
          const read = await startQuoteDeskRun(request, 'look-up-quote', {
            quote: quoteDesk.granted,
          })
          expect(read.output?.record).toEqual(theApiAnswers)
          const listed = await startQuoteDeskRun(request, 'list-quotes')
          expect(listed.output?.records).toEqual([theApiAnswers])
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-044: a loop over his list logs a follow-up for the granted quote alone', async () => {
          const run = await startQuoteDeskRun(request, 'follow-up-each-quote')
          expect({ status: run.status, error: run.error }).toEqual({
            status: 'completed',
            error: undefined,
          })
          const logged = await executeQuery('SELECT quote_id FROM follow_ups')
          expect(logged.rows).toEqual([{ quote_id: quoteDesk.granted }])
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-043: a viewer holding no grant fails her list as the records API answers her', async () => {
          await signIn(QUOTE_DESK_INES)
          expect((await request.get('/api/tables/quotes/records')).status()).toBe(404)
          const listed = await startQuoteDeskRun(request, 'list-quotes')
          expect({ status: listed.status, error: listed.error }).toEqual({
            status: 'failed',
            error: 'Resource not found',
          })
          expect(listed.output?.records).toBeUndefined()
        })
      }

      // ── Story 22: APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-22
      {
        const review = { runId: '' }

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-REGRESSION-22: the approvers of a quote review read no quote their list does not admit', async () => {
          await startServerWithSchema(quoteReviewAutomationApp as never, { freshDatabase: true })
          await createAuthenticatedViewer(QUOTE_REVIEWERS.nina)
          const lucas = await createAuthenticatedViewer(QUOTE_REVIEWERS.lucas)
          await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
          const ids: string[] = []
          for (const reference of ['DV-2026-0142', 'DV-2026-0072', 'DV-2026-0081']) {
            const quote = await request.post('/api/tables/quotes/records', {
              data: { fields: { reference, amount: 1000 } },
            })
            expect(quote.status(), await quote.text()).toBe(201)
            ids.push(String(((await quote.json()) as { readonly id: string | number }).id))
          }
          const grant = await request.post('/api/tables/user_access/records', {
            data: {
              fields: {
                user_id: lucas.user.id,
                table_slug: 'quotes',
                record_ids: [ids[0]],
                role: 'accounting-read',
              },
            },
          })
          expect(grant.status(), await grant.text()).toBe(201)
          const started = (await (
            await request.post('/api/automations/quote-review/webhook', { data: {} })
          ).json()) as { readonly id?: string; readonly runId?: string }
          review.runId = (started.id ?? started.runId) as string
          expect(JSON.stringify(await runDetail(request, review.runId))).toContain('DV-2026-0072')
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-046: neither a viewer granted one quote nor one granted none reads a quote her list does not admit through the run', async () => {
          await signIn(QUOTE_REVIEWERS.lucas)
          const lucasRun = JSON.stringify(await runDetail(request, review.runId))
          expect(lucasRun).not.toContain('DV-2026-0072')
          expect(lucasRun).not.toContain('DV-2026-0081')
          await signIn(QUOTE_REVIEWERS.nina)
          const ninaRun = await (await request.get(`/api/automations/runs/${review.runId}`)).text()
          for (const reference of ['DV-2026-0142', 'DV-2026-0072', 'DV-2026-0081']) {
            expect(ninaRun).not.toContain(reference)
          }
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-AUTHORITY-047: a viewer granted no quote reads no output of an agent step whose agent reads the quotes', async () => {
          await ai.seedResponse(
            'quote tally',
            'Quote tally: 3 quotes on file, DV-2026-0072 the oldest.'
          )
          await signIn({ email: 'camille@atelier-nord.example', password: 'TestPassword123!' })
          const started = (await (
            await request.post('/api/automations/quote-tally/webhook', { data: {} })
          ).json()) as { readonly id?: string; readonly runId?: string }
          const runId = (started.id ?? started.runId) as string
          expect(
            JSON.stringify(stepOf(await runDetail(request, runId), 'tally')?.output)
          ).toContain('3 quotes on file')
          await signIn(QUOTE_REVIEWERS.nina)
          const ninaRun = await (await request.get(`/api/automations/runs/${runId}`)).text()
          expect(ninaRun).not.toContain('3 quotes on file')
          expect(ninaRun).not.toContain('DV-2026-0072')
        })
      }
    }
  )

  // A third rollup, for -005 and -006. One app carries the approval-gated close and the note log,
  // so the rollup boots once.
  const approvalsAndNotesApp = {
    name: 'help-desk',
    auth: authConfig,
    tables: [
      helpDeskTickets,
      {
        id: 2,
        name: 'notes',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const },
          { id: 2, name: 'status', type: 'single-line-text' as const },
          { id: 3, name: 'created_by', type: 'created-by' as const },
          { id: 4, name: 'updated_by', type: 'updated-by' as const },
        ],
        permissions: {
          read: 'authenticated' as const,
          create: 'authenticated' as const,
          update: 'authenticated' as const,
        },
      },
    ],
    automations: [
      {
        name: 'close-ticket',
        trigger: { type: 'manual', label: 'Close ticket', requiredRole: 'member' },
        actions: [
          {
            name: 'leadApproves',
            type: 'approval',
            operator: 'request',
            props: { approvers: 'all-admins', message: 'Close ticket {{trigger.data.ticket}}?' },
          },
          closeTicketAction,
        ],
      },
      {
        name: 'log-note',
        trigger: { type: 'manual', label: 'Log a note', requiredRole: 'member' },
        actions: [
          {
            name: 'logIt',
            type: 'record',
            operator: 'create',
            props: { table: 'notes', data: { title: 'Printer jams again', status: 'new' } },
          },
          {
            name: 'triageIt',
            type: 'record',
            operator: 'update',
            props: {
              table: 'notes',
              filter: {
                conditions: [{ field: 'id', operator: 'equals', value: '{{logIt.result.id}}' }],
              },
              data: { status: 'triaged' },
            },
          },
        ],
      },
    ],
  }

  // ── A read step's output is the record as the records API answers it (APP-AUTOMATION-ACTION-RECORD-AUTHORITY-014)
  //
  // One shape (DEC-247): each record a read step hands the run is the record exactly as `GET
  // /api/tables/:table/records/:id` answers the run's starter — string ids and relationship
  // values, the many-to-many lists, `_display`, the lookups masked and the fields permitted as
  // for them. That answer carries every field at its top level as well as under `fields`, so
  // `{{step.record.title}}` keeps working.

  const projectDeskApp = {
    name: 'studio-desk',
    auth: authConfig,
    tables: [
      labelledProjectsApp('manual').tables[0]!,
      {
        id: 3,
        name: 'clients',
        fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
        permissions: { read: 'authenticated' as const },
      },
      {
        id: 1,
        name: 'projects',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
          {
            id: 2,
            name: 'labels',
            type: 'relationship' as const,
            relatedTable: 'labels',
            relationType: 'many-to-many' as const,
            displayField: 'name',
            allowMultiple: true,
          },
          {
            id: 3,
            name: 'label_names',
            type: 'lookup' as const,
            relationshipField: 'labels',
            relatedField: 'name',
          },
          {
            id: 4,
            name: 'client',
            type: 'relationship' as const,
            relatedTable: 'clients',
            relationType: 'many-to-one' as const,
            displayField: 'name',
          },
          { id: 5, name: 'budget', type: 'integer' as const },
        ],
        permissions: {
          read: 'authenticated' as const,
          fields: [{ field: 'budget', read: ['admin'] }],
        },
      },
    ],
    automations: labelLookupApp.automations.filter(
      (automation) => automation.name !== 'find-projects'
    ),
  }

  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-014: a manual run that reads a record, or lists them, receives each record exactly as the records API answers its starter',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      /** The record as the records API answers Maya. */
      const asTheApiAnswers = async (id: string) => {
        const response = await request.get(`/api/tables/projects/records/${id}`)
        expect(response.status()).toBe(200)
        return (await response.json()) as Record<string, unknown>
      }
      // The shape is decided above the engine, so both engines run in turn.
      for (const databaseEngine of ['postgres', 'sqlite'] as const) {
        // GIVEN: projects with a client, labels (one of them private to Theo), a
        // lookup of the label names, and a budget only an admin may read
        await startServerWithSchema(projectDeskApp as never, { databaseEngine })
        await seedProjectDesk(executeQuery)
        await createAuthenticatedMember({ email: `maya-${databaseEngine}@studio.example` })

        const rebrand = await asTheApiAnswers('1')

        // Control: the records API answer carries what the step output must
        // carry — string ids, the links, the display block — and applies Maya's
        // permissions: no budget, no private label name.
        expect(rebrand['id']).toBe('1')
        expect(rebrand['client']).toBe('1')
        expect(rebrand['_display']).toBeDefined()
        expect(rebrand).not.toHaveProperty('budget')
        expect(JSON.stringify(rebrand)).not.toContain('Acquisition talks')

        // WHEN: Maya runs the look-up automation on the first project
        const read = await request.post('/api/automations/look-up-project/trigger', {
          data: { project: '1' },
        })
        const readBody = (await read.json()) as {
          status: string
          output?: { record?: Record<string, unknown> }
        }

        // THEN: the step hands the run the very same record
        expect(readBody.status).toBe('completed')
        expect(readBody.output?.record).toEqual(rebrand)

        // WHEN: she runs the list automation
        const listed = await request.post('/api/automations/list-projects/trigger', { data: {} })
        const listBody = (await listed.json()) as {
          status: string
          output?: { records?: ReadonlyArray<Record<string, unknown>> }
        }

        // THEN: every listed record is the records API's answer for that record
        expect(listBody.status).toBe('completed')
        const byId = new Map((listBody.output?.records ?? []).map((r) => [String(r['id']), r]))
        expect([...byId.keys()].sort()).toEqual(['1', '2'])
        expect(byId.get('1')).toEqual(rebrand)
        expect(byId.get('2')).toEqual(await asTheApiAnswers('2'))
      }
    }
  )
})

/**
 * A manual run reads exactly the rows its starter may read through the records
 * API (`APP-AUTOMATION-ACTION-RECORD-AUTHORITY-042` … `-045`).
 *
 * A workshop's quotes are listed in `auth.scopeTables`, and the viewer role
 * reads no field of a quote. So the records API lists a viewer only the quotes
 * a grant admits her, each with the fields the granted role reads; it answers
 * any other quote as a missing one, and a viewer holding no grant is answered
 * the table as a table that does not exist. Three automations any viewer may
 * start by hand look up a quote, list the quotes, and log a follow-up for each
 * listed quote. A hand-started run reads as its starter (`-007`, `-014`), so
 * each of them reads what the records API answers her, and no more.
 */
const quoteDeskApp = {
  name: 'atelier-nord-quote-desk',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [
      { name: 'viewer', label: 'Viewer' },
      { name: 'accounting-read', level: 15 },
    ],
    scopeTables: ['quotes'],
  },
  tables: [
    {
      id: 1,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'amount', type: 'decimal' as const },
      ],
      permissions: {
        read: ['admin', 'member', 'viewer'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin'],
      },
    },
    {
      id: 2,
      name: 'follow_ups',
      fields: [{ id: 1, name: 'quote_id', type: 'single-line-text' as const }],
      permissions: {
        read: ['admin', 'member', 'viewer'],
        create: ['admin', 'member', 'viewer'],
        fields: [
          {
            field: 'quote_id',
            read: ['admin', 'member', 'viewer'],
            write: ['admin', 'member', 'viewer'],
          },
        ],
      },
    },
  ],
  automations: [
    {
      name: 'look-up-quote',
      trigger: { type: 'manual', label: 'Look up a quote', requiredRole: 'viewer' },
      actions: [
        {
          name: 'readQuote',
          type: 'record',
          operator: 'read',
          props: { table: 'quotes', id: '{{trigger.data.quote}}' },
        },
      ],
    },
    {
      name: 'list-quotes',
      trigger: { type: 'manual', label: 'List the quotes', requiredRole: 'viewer' },
      actions: [
        { name: 'listQuotes', type: 'record', operator: 'list', props: { table: 'quotes' } },
      ],
    },
    {
      name: 'follow-up-each-quote',
      trigger: { type: 'manual', label: 'Follow up each quote', requiredRole: 'viewer' },
      actions: [
        { name: 'listQuotes', type: 'record', operator: 'list', props: { table: 'quotes' } },
        {
          name: 'followUpEach',
          type: 'loop',
          operator: 'each',
          props: {
            items: '{{steps.listQuotes.records}}',
            actions: [
              {
                name: 'logFollowUp',
                type: 'record',
                operator: 'create',
                props: { table: 'follow_ups', data: { quote_id: '{{loop.item.id}}' } },
              },
            ],
          },
        },
      ],
    },
  ],
}

/** Lucas, an app viewer: he reads no field of a quote under his own role. */
const QUOTE_DESK_LUCAS = {
  email: 'lucas@atelier-nord.example',
  password: 'LucasNord1234!',
  name: 'Lucas Roux',
} as const

/** Camille, the admin who keeps the workshop's records. */
const QUOTE_DESK_CAMILLE = {
  email: 'camille@atelier-nord.example',
  password: 'CamilleNord1234!',
  name: 'Camille Bernard',
} as const

/**
 * The three quotes, created by the signed-in admin, each id by its reference;
 * with `grantee` given, a grant to DV-2026-0142 alone, for invoicing.
 */
const seedQuoteDesk = async (
  request: APIRequestContext,
  grantee?: string
): Promise<Readonly<Record<'DV-2026-0142' | 'DV-2026-0072' | 'DV-2026-0081', string>>> => {
  const ids: Record<string, string> = {}
  for (const [reference, amount] of [
    ['DV-2026-0142', 18_450],
    ['DV-2026-0072', 9800],
    ['DV-2026-0081', 12_300],
  ] as const) {
    const quote = await request.post('/api/tables/quotes/records', {
      data: { fields: { reference, amount } },
    })
    expect(quote.status(), await quote.text()).toBe(201)
    ids[reference] = String(((await quote.json()) as { readonly id: string | number }).id)
  }
  if (grantee !== undefined) {
    const grant = await request.post('/api/tables/user_access/records', {
      data: {
        fields: {
          user_id: grantee,
          table_slug: 'quotes',
          record_ids: [ids['DV-2026-0142']],
          role: 'accounting-read',
        },
      },
    })
    expect(grant.status(), await grant.text()).toBe(201)
  }
  return ids as Readonly<Record<'DV-2026-0142' | 'DV-2026-0072' | 'DV-2026-0081', string>>
}

/** A run of the quote desk started by hand, as its trigger answers. */
type QuoteDeskRun = {
  readonly id: string
  readonly status: string
  readonly error?: string
  readonly output?: {
    readonly record?: Record<string, unknown>
    readonly records?: ReadonlyArray<Record<string, unknown>>
  }
}

/** Start `automation` by hand as the signed-in caller. */
const startQuoteDeskRun = async (
  request: APIRequestContext,
  automation: string,
  data: Record<string, unknown> = {}
): Promise<QuoteDeskRun> => {
  const response = await request.post(`/api/automations/${automation}/trigger`, { data })
  expect(response.status()).toBe(200)
  return (await response.json()) as QuoteDeskRun
}

/** The ids of the records a list step handed on, sorted. */
const listedQuoteIds = (output: unknown): readonly string[] =>
  (
    ((output as { records?: ReadonlyArray<{ id?: unknown }> } | undefined)?.records ?? []).map(
      (record) => String(record.id)
    ) as string[]
  ).sort()

/** The ids the records API lists the signed-in caller, sorted. */
const quoteIdsTheApiLists = async (request: APIRequestContext): Promise<readonly string[]> => {
  const response = await request.get('/api/tables/quotes/records')
  expect(response.status()).toBe(200)
  const body = (await response.json()) as { records: ReadonlyArray<{ id: string | number }> }
  return body.records.map((record) => String(record.id)).sort()
}

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-AUTHORITY: a manual run reads only the rows its starter may read', () => {
  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-042: on a scope table, a manual run lists its starter only the rows a grant admits her, and fails a read of any other row with Resource not found, on the trigger answer and in the run detail',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: three quotes on the quote desk, kept by Camille, an admin, and
      // Lucas, an app viewer granted DV-2026-0142 alone
      await startServerWithSchema(quoteDeskApp as never)
      const lucas = await createAuthenticatedViewer(QUOTE_DESK_LUCAS)
      await createAuthenticatedAdmin(QUOTE_DESK_CAMILLE)
      const quotes = await seedQuoteDesk(request, lucas.user.id)
      const granted = quotes['DV-2026-0142']
      const ungranted = quotes['DV-2026-0072']

      // WHEN (control): Camille, who reads every quote, lists them by hand
      const camilleListed = await startQuoteDeskRun(request, 'list-quotes')

      // THEN (control): her run lists all three, as the records API does for her
      expect(camilleListed.status).toBe('completed')
      expect(listedQuoteIds(camilleListed.output)).toEqual(await quoteIdsTheApiLists(request))
      expect(listedQuoteIds(camilleListed.output)).toHaveLength(3)

      // WHEN: Lucas signs in
      await signIn(QUOTE_DESK_LUCAS)

      // CONTROL: the records API lists him the one quote his grant admits, and
      // answers any other quote as a missing one
      expect(await quoteIdsTheApiLists(request)).toEqual([granted])
      expect((await request.get(`/api/tables/quotes/records/${ungranted}`)).status()).toBe(404)

      // WHEN: he lists the quotes by hand
      const listed = await startQuoteDeskRun(request, 'list-quotes')

      // THEN: the trigger answer lists the granted quote alone ...
      expect(listed.status).toBe('completed')
      expect(listedQuoteIds(listed.output)).toEqual([granted])
      // ... and so does the list step in the run detail he reads
      const listedDetail = await runDetail(request, listed.id)
      expect(listedQuoteIds(stepOf(listedDetail, 'listQuotes')?.output)).toEqual([granted])

      // WHEN: he looks up a quote no grant admits him
      const lookedUp = await startQuoteDeskRun(request, 'look-up-quote', { quote: ungranted })

      // THEN: the run fails as the records API answers him, with nothing of the quote
      expect({ status: lookedUp.status, error: lookedUp.error }).toEqual({
        status: 'failed',
        error: 'Resource not found',
      })
      expect(lookedUp.output?.record).toBeUndefined()
      // AND: the run detail says the same, and carries no output for the step
      const lookedUpDetail = await runDetail(request, lookedUp.id)
      const readStep = stepOf(lookedUpDetail, 'readQuote')
      expect({ status: readStep?.status, error: readStep?.error }).toEqual({
        status: 'failed',
        error: 'Resource not found',
      })
      expect(readStep?.output ?? null).toBeNull()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-043: on a scope table, a manual run whose starter holds no grant fails its list with Resource not found, as the records API answers her the table as one that does not exist',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: three quotes on the quote desk, and Lucas, an app viewer
      // holding no grant on any of them
      await startServerWithSchema(quoteDeskApp as never)
      await createAuthenticatedViewer(QUOTE_DESK_LUCAS)
      await createAuthenticatedAdmin(QUOTE_DESK_CAMILLE)
      await seedQuoteDesk(request)
      await signIn(QUOTE_DESK_LUCAS)

      // CONTROL: the records API answers him the quotes as a table that does not exist
      expect((await request.get('/api/tables/quotes/records')).status()).toBe(404)

      // WHEN: he lists the quotes by hand
      const listed = await startQuoteDeskRun(request, 'list-quotes')

      // THEN: the run fails as the records API answers him, and lists nothing
      expect({ status: listed.status, error: listed.error }).toEqual({
        status: 'failed',
        error: 'Resource not found',
      })
      expect(listed.output?.records).toBeUndefined()
      // AND: the run detail says the same, and carries no output for the step
      const listStep = stepOf(await runDetail(request, listed.id), 'listQuotes')
      expect({ status: listStep?.status, error: listStep?.error }).toEqual({
        status: 'failed',
        error: 'Resource not found',
      })
      expect(listStep?.output ?? null).toBeNull()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-044: on a scope table, a manual loop over its own list goes through only the rows a grant admits its starter',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: three quotes on the quote desk, and Lucas, an app viewer
      // granted DV-2026-0142 alone
      await startServerWithSchema(quoteDeskApp as never)
      const lucas = await createAuthenticatedViewer(QUOTE_DESK_LUCAS)
      await createAuthenticatedAdmin(QUOTE_DESK_CAMILLE)
      const quotes = await seedQuoteDesk(request, lucas.user.id)
      await signIn(QUOTE_DESK_LUCAS)

      // CONTROL: he may log a follow-up himself through the records API
      const byHand = await request.post('/api/tables/follow_ups/records', {
        data: { fields: { quote_id: 'logged by hand' } },
      })
      expect(byHand.status(), await byHand.text()).toBe(201)

      // WHEN: he logs a follow-up for each quote he lists, by hand
      const run = await startQuoteDeskRun(request, 'follow-up-each-quote')

      // THEN: the run completes ...
      expect({ status: run.status, error: run.error }).toEqual({
        status: 'completed',
        error: undefined,
      })
      // ... and the loop logged one follow-up, for the quote his grant admits
      const logged = await executeQuery('SELECT quote_id FROM follow_ups ORDER BY quote_id')
      expect(logged.rows).toEqual(
        [{ quote_id: quotes['DV-2026-0142'] }, { quote_id: 'logged by hand' }].sort((x, y) =>
          x.quote_id.localeCompare(y.quote_id)
        )
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-045: on a scope table, a manual run reads a row a grant admits its starter with the fields the granted role reads, exactly as the records API answers her that row',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: three quotes on the quote desk, kept by Camille, an admin, and
      // Lucas, an app viewer granted DV-2026-0142 alone, for invoicing
      await startServerWithSchema(quoteDeskApp as never)
      const lucas = await createAuthenticatedViewer(QUOTE_DESK_LUCAS)
      await createAuthenticatedAdmin(QUOTE_DESK_CAMILLE)
      const granted = (await seedQuoteDesk(request, lucas.user.id))['DV-2026-0142']
      /** The quote as the records API answers the signed-in caller. */
      const asTheApiAnswers = async () => {
        const response = await request.get(`/api/tables/quotes/records/${granted}`)
        expect(response.status()).toBe(200)
        return (await response.json()) as Record<string, unknown>
      }

      // WHEN (control): Camille, who reads every quote, looks it up by hand
      const camilleRead = await startQuoteDeskRun(request, 'look-up-quote', { quote: granted })

      // THEN (control): her run hands on the records API's answer to her
      expect(camilleRead.status).toBe('completed')
      expect(camilleRead.output?.record).toEqual(await asTheApiAnswers())

      // WHEN: Lucas signs in
      await signIn(QUOTE_DESK_LUCAS)
      const theApiAnswersLucas = await asTheApiAnswers()

      // CONTROL: the records API answers him the quote with the fields his
      // grant reads — its reference among them
      expect(JSON.stringify(theApiAnswersLucas)).toContain('DV-2026-0142')

      // WHEN: he looks the quote up by hand, then lists the quotes
      const read = await startQuoteDeskRun(request, 'look-up-quote', { quote: granted })
      const listed = await startQuoteDeskRun(request, 'list-quotes')

      // THEN: the look-up hands on that very answer, the reference included ...
      expect(read.status).toBe('completed')
      expect(read.output?.record).toEqual(theApiAnswersLucas)
      // ... and so does the list, for the one quote it holds
      expect(listed.status).toBe('completed')
      expect(listed.output?.records).toEqual([theApiAnswersLucas])
    }
  )
})

/**
 * A manual run links only rows its starter may read
 * (`APP-AUTOMATION-ACTION-RECORD-AUTHORITY-015`).
 *
 * A rep logs calls through a "Log a call" automation she starts by hand. The
 * run writes as her, so a link it files must name a row she may read — the
 * check the records API runs on a link: another rep's account (hidden by the
 * row-level rule) and a legal matter (a table only an admin reads) are refused
 * exactly as a link to a row that does not exist.
 */
const callDeskApp = {
  name: 'call-desk',
  auth: authConfig,
  tables: [
    {
      id: 1,
      name: 'accounts',
      fields: [
        { id: 1, name: 'company', type: 'single-line-text' as const },
        { id: 2, name: 'owner_id', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin', 'member'] },
      rowLevelPermissions: {
        read: { when: { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' } },
      },
    },
    {
      id: 2,
      name: 'matters',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { read: ['admin'] },
    },
    {
      id: 3,
      name: 'calls',
      fields: [
        { id: 1, name: 'summary', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'account',
          type: 'relationship' as const,
          relatedTable: 'accounts',
          relationType: 'many-to-one' as const,
          displayField: 'company',
        },
        {
          id: 3,
          name: 'matter',
          type: 'relationship' as const,
          relatedTable: 'matters',
          relationType: 'many-to-one' as const,
          displayField: 'title',
        },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
      },
    },
  ],
  automations: [
    {
      name: 'log-call',
      trigger: { type: 'manual', label: 'Log a call', requiredRole: 'member' },
      actions: [
        {
          name: 'fileCall',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'calls',
            data: { summary: '{{trigger.data.summary}}', account: '{{trigger.data.account}}' },
          },
        },
      ],
    },
    {
      name: 'log-legal-call',
      trigger: { type: 'manual', label: 'Log a legal call', requiredRole: 'member' },
      actions: [
        {
          name: 'fileCall',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'calls',
            data: { summary: '{{trigger.data.summary}}', matter: '{{trigger.data.matter}}' },
          },
        },
      ],
    },
  ],
}

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-AUTHORITY: a manual run links only rows its starter may read', () => {
  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-015: a manual run that links a row its starter may not read fails exactly as one linking a missing row, and files nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Nadia, a rep, signed in; Harbor Logistics is hers, Northwind
      // Bakery another rep's, and a legal matter only an admin reads
      await startServerWithSchema(callDeskApp as never)
      const { user: nadia } = await createAuthenticatedMember({ email: 'nadia@calls.example' })
      await executeQuery([
        `INSERT INTO accounts (id, company, owner_id) VALUES (100, 'Harbor Logistics', '${nadia.id}'), (101, 'Northwind Bakery', 'another-rep')`,
        "INSERT INTO matters (id, title) VALUES (100, 'Northwind contract dispute')",
      ])
      const run = async (automation: string, data: Record<string, unknown>) => {
        const response = await request.post(`/api/automations/${automation}/trigger`, { data })
        expect(response.status()).toBe(200)
        return ((await response.json()) as { status: string }).status
      }

      // AND (control): she logs a call against her own account
      expect(await run('log-call', { summary: 'Renewal call', account: 100 })).toBe('completed')

      // WHEN: she starts the runs on a missing account, the other rep's
      // account, a missing matter and the admin-only matter
      const runs = {
        missingAccount: await run('log-call', { summary: 'Pricing', account: 999_999 }),
        hiddenAccount: await run('log-call', { summary: 'Pricing', account: 101 }),
        missingMatter: await run('log-legal-call', { summary: 'Legal', matter: 999_999 }),
        hiddenMatter: await run('log-legal-call', { summary: 'Legal', matter: 100 }),
      }

      // THEN: every one fails, the hidden links exactly as the missing ones
      expect(runs).toEqual({
        missingAccount: 'failed',
        hiddenAccount: 'failed',
        missingMatter: 'failed',
        hiddenMatter: 'failed',
      })

      // AND: only the call on her own account was filed
      const stored = await executeQuery('SELECT summary FROM calls ORDER BY summary')
      expect(stored.rows).toEqual([{ summary: 'Renewal call' }])
    }
  )
})

/**
 * A manual run updates no row its starter may not read
 * (`APP-AUTOMATION-ACTION-RECORD-AUTHORITY-016`).
 *
 * The read rule governs updates as well as reads: a row `read.when` hides from the member who
 * starts a run is refused to the run's `record/update` exactly as a missing row is, even though
 * `write.when` admits it. A court registry hides sealed files from members and freezes frozen
 * ones; any member may retitle a file by hand through an automation.
 */
const courtRegistryAutomationApp = {
  name: 'court-registry',
  auth: authConfig,
  tables: [
    {
      id: 1,
      name: 'court_files',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'clearance', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const, update: ['admin', 'member'] },
      rowLevelPermissions: {
        read: { when: { field: 'clearance', operator: 'neq' as const, value: 'sealed' } },
        write: { when: { field: 'clearance', operator: 'neq' as const, value: 'frozen' } },
      },
    },
  ],
  automations: [
    {
      name: 'retitle-file',
      trigger: { type: 'manual', label: 'Retitle a file', requiredRole: 'member' },
      actions: [
        {
          name: 'retitle',
          type: 'record' as const,
          operator: 'update' as const,
          props: {
            table: 'court_files',
            filter: {
              conditions: [{ field: 'id', operator: 'equals', value: '{{trigger.data.file}}' }],
            },
            data: { title: '{{trigger.data.title}}' },
          },
        },
      ],
    },
  ],
}

const SEED_AUTOMATION_COURT_FILES =
  "INSERT INTO court_files (id, title, clearance) VALUES (100, 'Harbor lease dispute', 'open'), (101, 'Witness protection order', 'sealed'), (102, 'Estate of A. Marlow', 'frozen')"

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-AUTHORITY: a manual run updates only rows its starter may read', () => {
  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-016: a manual run updating a row the read rule hides from its starter fails, and leaves the row as it was, though the write rule admits it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: an open, a sealed and a frozen court file, and Théo, a member
      await startServerWithSchema(courtRegistryAutomationApp as never)
      await executeQuery(SEED_AUTOMATION_COURT_FILES)
      await createAuthenticatedMember({ email: 'theo@registry.example' })
      const run = async (data: Record<string, unknown>) => {
        const response = await request.post('/api/automations/retitle-file/trigger', { data })
        expect(response.status()).toBe(200)
        return ((await response.json()) as { status: string }).status
      }

      // AND (control): he retitles the open file through the run, and the
      // write rule refuses him the frozen one
      expect(await run({ file: 100, title: 'Harbor lease dispute (appeal)' })).toBe('completed')
      expect(await run({ file: 102, title: 'Estate of A. Marlow (reopened)' })).toBe('failed')

      // AND (control): the records API hides the sealed file from him
      expect((await request.get('/api/tables/court_files/records/101')).status()).toBe(404)

      // WHEN: he starts the run on the sealed file
      const sealed = await run({ file: 101, title: 'Witness protection order (lifted)' })

      // THEN: the run fails
      expect(sealed).toBe('failed')

      // AND: the sealed file keeps its title
      const rows = await executeQuery('SELECT title FROM court_files WHERE id = 101')
      expect(rows.rows[0]?.title).toBe('Witness protection order')
    }
  )
})

/**
 * A pay review (`-017`): every member reads the teams, only admins read the salary bands, and a
 * team copies its band through a lookup. A webhook — a run nobody started — reads the team with
 * the engine's authority, then waits on Omar's sign-off. Omar, a member, reads the teams table
 * whole, and the records API leaves the band out of his read of the same team; so does the run's
 * detail.
 */
const payReviewAutomationApp = {
  name: 'pay-review',
  auth: authConfig,
  tables: [
    {
      id: 20,
      name: 'salary_bands',
      fields: [{ id: 1, name: 'band', type: 'single-line-text' as const }],
      permissions: { read: ['admin'] },
    },
    {
      id: 21,
      name: 'teams',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'band',
          type: 'relationship' as const,
          relatedTable: 'salary_bands',
          relationType: 'many-to-one' as const,
        },
        {
          id: 3,
          name: 'salary_band',
          type: 'lookup' as const,
          relationshipField: 'band',
          relatedField: 'band',
        },
      ],
      permissions: { read: 'authenticated' as const },
    },
  ],
  automations: [
    {
      name: 'pay-review',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'readTeam',
          type: 'record' as const,
          operator: 'read' as const,
          props: { table: 'teams', id: '{{trigger.data.team}}' },
        },
        {
          name: 'leadSignsOff',
          type: 'approval' as const,
          operator: 'request' as const,
          props: {
            approvers: ['omar@hive.example'],
            message: 'Sign off the pay review of team {{trigger.data.team}}?',
            timeout: '72h',
            onTimeout: 'reject',
          },
        },
      ],
    },
  ],
}

const SEED_PAY_REVIEW = [
  "INSERT INTO salary_bands (id, band) VALUES (1, 'Band E 92,000 EUR')",
  "INSERT INTO teams (id, name, band) VALUES (1, 'Platform team', 1)",
]

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-AUTHORITY: a run read by its approver', () => {
  // A record step's output is withheld when its table holds a related value the reader may not
  // read.
  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-017: an approver of a run nobody started reads no output of a record step that carries a related value she may not read',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the pay review, Omar — a member it names as approver — and
      // Inès, an admin
      await startServerWithSchema(payReviewAutomationApp as never)
      await executeQuery(SEED_PAY_REVIEW)
      await createAuthenticatedMember({ email: 'omar@hive.example', password: 'SecurePass123!' })

      // AND (control): the records API leaves the band out of his read
      const own = await (await request.get('/api/tables/teams/records/1')).json()
      expect(own.fields.name).toBe('Platform team')
      expect(own.fields).not.toHaveProperty('salary_band')
      await createAuthenticatedAdmin({ email: 'ines@hive.example' })

      // AND: the webhook reads the team and waits on his sign-off
      const started = (await (
        await request.post('/api/automations/pay-review/webhook', { data: { team: 1 } })
      ).json()) as { readonly id?: string; readonly runId?: string }
      const runId = (started.id ?? started.runId) as string
      expect(runId).toBeTruthy()

      // AND (control): the admin reads the band in the step's output
      const adminRun = await request.get(`/api/automations/runs/${runId}`)
      expect(adminRun.status()).toBe(200)
      expect(JSON.stringify(await adminRun.json())).toContain('Band E 92,000 EUR')

      // WHEN: Omar opens the run he is asked to sign off
      await signIn({ email: 'omar@hive.example', password: 'SecurePass123!' })
      const omarRun = await request.get(`/api/automations/runs/${runId}`)

      // THEN (control): he is shown the run
      expect(omarRun.status()).toBe(200)
      const body = JSON.stringify(await omarRun.json())
      expect(body).toContain('readTeam')

      // AND: not the band the record step read
      expect(body).not.toContain('Band E')
    }
  )
})

/**
 * A bonus review (`-040`): every member reads the teams whole, only admins read
 * the bonus awards, and a team lists its awards through a one-to-many link. No
 * lookup, rollup, count or formula reads through that link, so the team's table
 * carries nothing derived from a table kept from Omar — yet the link itself
 * names the awards. A webhook — a run nobody started — reads the team with the
 * engine's authority, then waits on Omar's sign-off; the records API leaves the
 * link out of his read of the same team.
 */
const bonusReviewAutomationApp = {
  name: 'bonus-review',
  auth: authConfig,
  tables: [
    {
      id: 22,
      name: 'bonus_awards',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'team',
          type: 'relationship' as const,
          relatedTable: 'teams',
          relationType: 'many-to-one' as const,
          displayField: 'name',
        },
      ],
      permissions: { read: ['admin'] },
    },
    {
      id: 23,
      name: 'teams',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'bonuses',
          type: 'relationship' as const,
          relatedTable: 'bonus_awards',
          relationType: 'one-to-many' as const,
          reciprocalField: 'team',
          displayField: 'label',
        },
      ],
      permissions: { read: 'authenticated' as const },
    },
  ],
  automations: [
    {
      name: 'bonus-review',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'readTeam',
          type: 'record' as const,
          operator: 'read' as const,
          props: { table: 'teams', id: '{{trigger.data.team}}' },
        },
        {
          name: 'leadSignsOff',
          type: 'approval' as const,
          operator: 'request' as const,
          props: {
            approvers: ['omar@hive.example'],
            message: 'Sign off the bonus review of team {{trigger.data.team}}?',
            timeout: '72h',
            onTimeout: 'reject',
          },
        },
      ],
    },
  ],
}

const SEED_BONUS_REVIEW = [
  "INSERT INTO teams (id, name) VALUES (1, 'Platform team')",
  "INSERT INTO bonus_awards (id, label, team) VALUES (7, 'Retention award Q4 18,000 EUR', 1)",
]

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-AUTHORITY: a run read by its approver, through a link', () => {
  // A record step's output is withheld when its table holds a link to many records the reader may
  // not read.
  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-040: an approver of a run nobody started reads no output of a record step whose record links to many records in a table she may not read',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the bonus review, Omar — a member it names as approver — and
      // Inès, an admin
      await startServerWithSchema(bonusReviewAutomationApp as never)
      await executeQuery(SEED_BONUS_REVIEW)
      await createAuthenticatedMember({ email: 'omar@hive.example', password: 'SecurePass123!' })

      // AND (control): the records API leaves the link out of his read
      const own = await (await request.get('/api/tables/teams/records/1')).json()
      expect(own.fields.name).toBe('Platform team')
      expect(own.fields).not.toHaveProperty('bonuses')
      expect(JSON.stringify(own)).not.toContain('Retention award')
      await createAuthenticatedAdmin({ email: 'ines@hive.example' })

      // AND: the webhook reads the team and waits on his sign-off
      const started = (await (
        await request.post('/api/automations/bonus-review/webhook', { data: { team: 1 } })
      ).json()) as { readonly id?: string; readonly runId?: string }
      const runId = (started.id ?? started.runId) as string
      expect(runId).toBeTruthy()

      // AND (control): the admin reads the linked award in the step's output
      const adminRun = await runDetail(request, runId)
      expect(JSON.stringify(stepOf(adminRun, 'readTeam')?.output)).toContain('Retention award Q4')

      // WHEN: Omar opens the run he is asked to sign off
      await signIn({ email: 'omar@hive.example', password: 'SecurePass123!' })
      const omarRun = await runDetail(request, runId)

      // THEN (control): he is shown the run and its step
      const step = stepOf(omarRun, 'readTeam')
      expect(step).toBeDefined()

      // AND: the step's output carries no link to the award, by id or by label
      expect(JSON.stringify(step?.output ?? {})).not.toContain('bonuses')
      expect(JSON.stringify(omarRun)).not.toContain('Retention award')
    }
  )
})

/**
 * A door desk (`-018`): every member reads the tickets whole, and the registrations behind a
 * row-level rule that hides the private ones; a ticket copies its attendee through a lookup. A
 * webhook — a run nobody started — reads a ticket on a private registration with the engine's
 * authority, then waits on Omar's sign-off. The ticket's own table holds no rule and no column
 * kept from him: it is the registration, hidden from him, that keeps the attendee out of his read
 * of the same ticket.
 */
const doorDeskAutomationApp = {
  name: 'door-desk',
  auth: authConfig,
  tables: [
    {
      id: 22,
      name: 'registrations',
      fields: [
        { id: 1, name: 'attendee', type: 'single-line-text' as const },
        { id: 2, name: 'visibility', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const },
      rowLevelPermissions: {
        read: { when: { field: 'visibility', operator: 'eq' as const, value: 'team' } },
      },
    },
    {
      id: 23,
      name: 'tickets',
      fields: [
        { id: 1, name: 'code', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'registration',
          type: 'relationship' as const,
          relatedTable: 'registrations',
          relationType: 'many-to-one' as const,
        },
        {
          id: 3,
          name: 'attendee_name',
          type: 'lookup' as const,
          relationshipField: 'registration',
          relatedField: 'attendee',
        },
      ],
      permissions: { read: 'authenticated' as const },
    },
  ],
  automations: [
    {
      name: 'door-check',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'readTicket',
          type: 'record' as const,
          operator: 'read' as const,
          props: { table: 'tickets', id: '{{trigger.data.ticket}}' },
        },
        {
          name: 'doorSignsOff',
          type: 'approval' as const,
          operator: 'request' as const,
          props: {
            approvers: ['omar@hive.example'],
            message: 'Let ticket {{trigger.data.ticket}} in?',
            timeout: '72h',
            onTimeout: 'reject',
          },
        },
      ],
    },
  ],
}

const SEED_DOOR_DESK = [
  "INSERT INTO registrations (id, attendee, visibility) VALUES (1, 'Ada Lindqvist', 'private')",
  "INSERT INTO tickets (id, code, registration) VALUES (1, 'T-201', 1)",
]

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-AUTHORITY: a run read by its approver, behind a related row rule', () => {
  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-018: an approver of a run nobody started reads no output of a record step that carries a lookup whose linked record a row-level rule hides from her',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the door desk, Omar — a member it names as approver — and
      // Inès, an admin
      await startServerWithSchema(doorDeskAutomationApp as never)
      await executeQuery(SEED_DOOR_DESK)
      await createAuthenticatedMember({ email: 'omar@hive.example', password: 'SecurePass123!' })

      // AND (control): the records API leaves the attendee out of his read
      const own = await (await request.get('/api/tables/tickets/records/1')).json()
      expect(own.fields.code).toBe('T-201')
      expect(own.fields).not.toHaveProperty('attendee_name')
      await createAuthenticatedAdmin({ email: 'ines@hive.example' })

      // AND: the webhook reads the ticket and waits on his sign-off
      const started = (await (
        await request.post('/api/automations/door-check/webhook', { data: { ticket: 1 } })
      ).json()) as { readonly id?: string; readonly runId?: string }
      const runId = (started.id ?? started.runId) as string
      expect(runId).toBeTruthy()

      // AND (control): the admin reads the attendee in the step's output
      const adminRun = await request.get(`/api/automations/runs/${runId}`)
      expect(adminRun.status()).toBe(200)
      expect(JSON.stringify(await adminRun.json())).toContain('Ada Lindqvist')

      // WHEN: Omar opens the run he is asked to sign off
      await signIn({ email: 'omar@hive.example', password: 'SecurePass123!' })
      const omarRun = await request.get(`/api/automations/runs/${runId}`)

      // THEN (control): he is shown the run
      expect(omarRun.status()).toBe(200)
      const body = JSON.stringify(await omarRun.json())
      expect(body).toContain('readTicket')

      // AND: not the attendee the record step read
      expect(body).not.toContain('Ada')
    }
  )

  // The check narrows per row, not per table — an approver sees a record step's output when every
  // related record it carries is readable to her at every hop, and it is withheld otherwise. The
  // run on Ada's ticket is -018's case: it stays withheld.
  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-019: an approver of a run nobody started reads the output of a record step whose related records her row-level rule admits, and none of one that carries a record it hides',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the door desk, with a second ticket on Lena's team
      // registration; Omar — a member it names as approver — and Inès, an admin
      await startServerWithSchema(doorDeskAutomationApp as never)
      await executeQuery([
        ...SEED_DOOR_DESK,
        "INSERT INTO registrations (id, attendee, visibility) VALUES (2, 'Lena Hoffmann', 'team')",
        "INSERT INTO tickets (id, code, registration) VALUES (2, 'T-202', 2)",
      ])
      await createAuthenticatedMember({ email: 'omar@hive.example', password: 'SecurePass123!' })

      // AND (control): the records API names Lena on his read of her ticket
      const own = await (await request.get('/api/tables/tickets/records/2')).json()
      expect(own.fields.attendee_name).toBe('Lena Hoffmann')
      await createAuthenticatedAdmin({ email: 'ines@hive.example' })

      // AND: the webhook reads each ticket and waits on his sign-off
      const start = async (ticket: number): Promise<string> => {
        const started = (await (
          await request.post('/api/automations/door-check/webhook', { data: { ticket } })
        ).json()) as { readonly id?: string; readonly runId?: string }
        const runId = (started.id ?? started.runId) as string
        expect(runId).toBeTruthy()
        return runId
      }
      const lenasRun = await start(2)
      const adasRun = await start(1)

      // WHEN: Omar opens both runs he is asked to sign off
      await signIn({ email: 'omar@hive.example', password: 'SecurePass123!' })
      const lenas = await request.get(`/api/automations/runs/${lenasRun}`)
      const adas = await request.get(`/api/automations/runs/${adasRun}`)
      expect(lenas.status()).toBe(200)
      expect(adas.status()).toBe(200)

      // THEN: the run on Lena's ticket shows him what the step read
      const lenasBody = JSON.stringify(await lenas.json())
      expect(lenasBody).toContain('T-202')
      expect(lenasBody).toContain('Lena Hoffmann')

      // AND (control): the run on Ada's ticket withholds it
      const adasBody = JSON.stringify(await adas.json())
      expect(adasBody).toContain('readTicket')
      expect(adasBody).not.toContain('Ada')
    }
  )
})

/**
 * A door intake (`-020`): the door desk again, with a perk only admins may
 * read, and a record trigger instead of a webhook — an admin issuing or
 * changing a ticket starts a run that waits on Omar's sign-off. The run
 * captures the ticket as its trigger data: the attendee copied from a private
 * registration his row rule hides, and the perk copied from a table he may not
 * read at all.
 */
const doorIntakeAutomationApp = {
  name: 'door-intake',
  auth: authConfig,
  tables: [
    doorDeskAutomationApp.tables[0]!,
    {
      id: 24,
      name: 'perks',
      fields: [{ id: 1, name: 'perk', type: 'single-line-text' as const }],
      permissions: { read: ['admin'] },
    },
    {
      ...doorDeskAutomationApp.tables[1]!,
      fields: [
        ...doorDeskAutomationApp.tables[1]!.fields,
        {
          id: 4,
          name: 'perk_ref',
          type: 'relationship' as const,
          relatedTable: 'perks',
          relationType: 'many-to-one' as const,
        },
        {
          id: 5,
          name: 'perk_name',
          type: 'lookup' as const,
          relationshipField: 'perk_ref',
          relatedField: 'perk',
        },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
      },
    },
  ],
  automations: [
    {
      name: 'door-intake',
      trigger: {
        type: 'record' as const,
        table: 'tickets',
        events: ['create' as const, 'update' as const],
      },
      actions: [
        {
          name: 'doorSignsOff',
          type: 'approval' as const,
          operator: 'request' as const,
          props: {
            approvers: ['omar@hive.example'],
            message: 'Let the new ticket in?',
            timeout: '72h',
            onTimeout: 'reject',
          },
        },
      ],
    },
  ],
}

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-AUTHORITY: a record-triggered run read by its approver', () => {
  // The withholding of `-017` … `-019` covers a run's trigger data as it covers a step's output.
  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-020: an approver of a record-triggered run reads, in its list and its detail, no related value of the captured record she may not read',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the door intake, Ada's private registration, the VIP perk;
      // Omar — a member it names as approver — and Inès, an admin
      await startServerWithSchema(doorIntakeAutomationApp as never)
      await executeQuery([
        "INSERT INTO registrations (id, attendee, visibility) VALUES (1, 'Ada Lindqvist', 'private')",
        "INSERT INTO perks (id, perk) VALUES (1, 'Backstage pass VIP')",
      ])
      await createAuthenticatedMember({ email: 'omar@hive.example', password: 'SecurePass123!' })
      await createAuthenticatedAdmin({ email: 'ines@hive.example' })

      // AND: Inès issues Ada's ticket with the perk, then changes its code —
      // each starting a run that waits on Omar's sign-off
      const issued = await request.post('/api/tables/tickets/records', {
        data: { fields: { code: 'T-201', registration: 1, perk_ref: 1 } },
      })
      expect(issued.status()).toBe(201)
      const changed = await request.patch('/api/tables/tickets/records/1', {
        data: { fields: { code: 'T-201-B' } },
      })
      expect(changed.status()).toBe(200)
      const listPath = '/api/automations/runs?automationName=door-intake'
      await expect
        .poll(async () =>
          (
            (await (await request.get(listPath)).json()) as {
              runs: ReadonlyArray<{ status: string }>
            }
          ).runs.map((run) => run.status)
        )
        .toEqual(['waiting-approval', 'waiting-approval'])

      // AND (control): the admin reads the attendee and the perk in the runs
      const adminList = JSON.stringify(await (await request.get(listPath)).json())
      expect(adminList).toContain('Ada Lindqvist')
      expect(adminList).toContain('Backstage pass VIP')
      // AND (control): the update run also carries the ticket as it was before
      // the change, its relationships expanded the same way — so the checks
      // below hold for the previous values too, not only the current ones
      const adminRuns = (await (await request.get(listPath)).json()) as {
        runs: ReadonlyArray<{ id: string }>
      }
      const adminDetails = await Promise.all(
        adminRuns.runs.map(async (run) =>
          JSON.stringify(await (await request.get(`/api/automations/runs/${run.id}`)).json())
        )
      )
      const updateRun = adminDetails.find((detail) => detail.includes('"previousRecord"'))
      expect(updateRun).toContain('"code":"T-201"')
      expect(updateRun).toContain('Backstage pass VIP')

      // AND (control): the records API leaves both out of Omar's read
      await signIn({ email: 'omar@hive.example', password: 'SecurePass123!' })
      const own = await (await request.get('/api/tables/tickets/records/1')).json()
      expect(own.fields.code).toBe('T-201-B')
      expect(JSON.stringify(own)).not.toContain('Ada')
      expect(JSON.stringify(own)).not.toContain('Backstage')

      // WHEN: Omar lists the runs he is asked to sign off, and opens each
      const list = await request.get(listPath)
      expect(list.status()).toBe(200)
      const listed = (await list.json()) as { runs: ReadonlyArray<{ id: string }> }
      const details = await Promise.all(
        listed.runs.map(async (run) => {
          const detail = await request.get(`/api/automations/runs/${run.id}`)
          expect(detail.status()).toBe(200)
          return JSON.stringify(await detail.json())
        })
      )

      // THEN (control): he is shown both runs and the step that waits on him
      expect(listed.runs).toHaveLength(2)
      for (const detail of details) expect(detail).toContain('doorSignsOff')

      // AND: neither the list nor a run names the hidden attendee or the perk
      for (const body of [JSON.stringify(listed), ...details]) {
        expect(body).not.toContain('Ada')
        expect(body).not.toContain('private')
        expect(body).not.toContain('Backstage')
      }
    }
  )
})

/**
 * Omar's sign-off on a run, its message rendered from what the run carries —
 * so the approvals list is one more road a value takes to him.
 */
const omarSignsOff = (message: string) => ({
  name: 'doorSignsOff',
  type: 'approval' as const,
  operator: 'request' as const,
  props: {
    approvers: ['omar@hive.example'],
    message,
    timeout: '72h',
    onTimeout: 'reject',
  },
})

/** A step copying `value` into its own output, as `{ value }`. */
const echoOf = (value: string) => ({
  name: 'echo',
  type: 'data' as const,
  operator: 'set' as const,
  props: { value },
})

/** A call handing the ticket's attendee on to `automation`, fire-and-forget. */
const handOnTo = (automation: string, attendee: string, name = 'handOn') => ({
  name,
  type: 'automation' as const,
  operator: 'call' as const,
  props: { name: automation, mode: 'async', inputData: { attendee } },
})

/** The door desk's tables, with tickets an admin issues through the records API. */
const relayTables = [
  doorDeskAutomationApp.tables[0]!,
  {
    ...doorDeskAutomationApp.tables[1]!,
    permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
  },
]

/**
 * A door relay (`-021`, `-022`): the door intake's record trigger, except it hands the attendee
 * it captured on to a second automation — a call — and then fails with that attendee in its
 * error, which starts a third — a failure handler. The called run copies the attendee into a step
 * of its own, and Omar signs off both downstream runs, each request naming the attendee. Both
 * downstream runs carry a value read with the engine's authority from a registration his row rule
 * may hide.
 */
const doorRelayAutomationApp = {
  name: 'door-relay',
  auth: authConfig,
  tables: relayTables,
  automations: [
    {
      name: 'door-intake',
      trigger: { type: 'record' as const, table: 'tickets', events: ['create' as const] },
      actions: [
        handOnTo('door-check', '{{trigger.data.record.attendee_name}}'),
        {
          name: 'refuse',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            code: 'async function execute(context: CodeContext) { throw new Error("refused " + context.inputData.who) }',
            inputData: { who: '{{trigger.data.record.attendee_name}}' },
          },
        },
      ],
    },
    {
      name: 'door-check',
      trigger: { type: 'automation-call' as const },
      actions: [
        echoOf('{{trigger.data.input.attendee}}'),
        omarSignsOff('Let {{trigger.data.input.attendee}} in?'),
      ],
    },
    {
      name: 'door-failure',
      trigger: { type: 'automation-failure' as const, automations: ['door-intake'] },
      actions: [omarSignsOff('Intake failed: {{trigger.data.body.error}}')],
    },
  ],
}

/**
 * A door chain (`-023`): the intake hands the attendee to a door check, which
 * hands it on to the final check Omar signs off — two calls away from the
 * record it was read from.
 */
const doorChainAutomationApp = {
  name: 'door-chain',
  auth: authConfig,
  tables: relayTables,
  automations: [
    {
      name: 'door-intake',
      trigger: { type: 'record' as const, table: 'tickets', events: ['create' as const] },
      actions: [handOnTo('door-check', '{{trigger.data.record.attendee_name}}')],
    },
    {
      name: 'door-check',
      trigger: { type: 'automation-call' as const },
      actions: [handOnTo('door-final', '{{trigger.data.input.attendee}}', 'passOn')],
    },
    {
      name: 'door-final',
      trigger: { type: 'automation-call' as const },
      actions: [omarSignsOff('Let {{trigger.data.input.attendee}} in?')],
    },
  ],
}

/**
 * A door intake that copies the attendee (`-025`, `-026`): the record trigger
 * copies the captured attendee into a step, hands it to a door check that
 * copies it again, and waits on Omar's sign-off with a request naming her.
 */
const doorIntakeEchoAutomationApp = {
  name: 'door-intake-echo',
  auth: authConfig,
  tables: relayTables,
  automations: [
    {
      name: 'door-intake',
      trigger: { type: 'record' as const, table: 'tickets', events: ['create' as const] },
      actions: [
        echoOf('{{trigger.data.record.attendee_name}}'),
        handOnTo('door-check', '{{trigger.data.record.attendee_name}}'),
        omarSignsOff('Let {{trigger.data.record.attendee_name}} in?'),
      ],
    },
    {
      name: 'door-check',
      trigger: { type: 'automation-call' as const },
      actions: [
        echoOf('{{trigger.data.input.attendee}}'),
        omarSignsOff('Check {{trigger.data.input.attendee}} at the door?'),
      ],
    },
  ],
}

/** A record step reading the ticket a webhook names. */
const readTicketStep = {
  name: 'readTicket',
  type: 'record' as const,
  operator: 'read' as const,
  props: { table: 'tickets', id: '{{trigger.data.ticket}}' },
}

/**
 * The door desk's webhooks (`-024`, `-027` … `-031`), each a run nobody
 * started and each waiting on Omar's sign-off:
 *
 *  - `door-desk-in` hands on an attendee the request itself names;
 *  - `door-verify` reads a ticket, waits on him, then fails naming its attendee;
 *  - `door-ask` asks another automation — synchronously — for a ticket's
 *    attendee, which reads it and returns it;
 *  - `door-script` reads a ticket from a script;
 *  - `door-script-state` reads a stored note from a script.
 */
const doorDeskWebhooksAutomationApp = {
  name: 'door-desk-webhooks',
  auth: authConfig,
  tables: doorDeskAutomationApp.tables,
  automations: [
    {
      name: 'door-desk-in',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [handOnTo('door-check', '{{trigger.data.attendee}}')],
    },
    {
      name: 'door-check',
      trigger: { type: 'automation-call' as const },
      actions: [
        echoOf('{{trigger.data.input.attendee}}'),
        omarSignsOff('Let {{trigger.data.input.attendee}} in?'),
      ],
    },
    {
      name: 'door-verify',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        readTicketStep,
        {
          name: 'refuse',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          continueOnError: true,
          props: {
            code: 'async function execute(context: CodeContext) { throw new Error("refused " + context.inputData.who) }',
            inputData: { who: '{{readTicket.record.attendee_name}}' },
          },
        },
        omarSignsOff('Ticket {{trigger.data.ticket}} at the door?'),
      ],
    },
    {
      name: 'door-ask',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'askAttendee',
          type: 'automation' as const,
          operator: 'call' as const,
          props: { name: 'lookup-attendee', inputData: { ticket: '{{trigger.data.ticket}}' } },
        },
        omarSignsOff('Ticket {{trigger.data.ticket}} at the door?'),
      ],
    },
    {
      name: 'lookup-attendee',
      trigger: { type: 'automation-call' as const },
      actions: [
        { ...readTicketStep, props: { table: 'tickets', id: '{{trigger.data.input.ticket}}' } },
        {
          name: 'answer',
          type: 'automation' as const,
          operator: 'return' as const,
          props: { data: { attendee: '{{readTicket.record.attendee_name}}' } },
        },
      ],
    },
    {
      name: 'door-script',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'lookUp',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            inputData: { ticket: '{{trigger.data.ticket}}' },
            code: 'async function execute(context: CodeContext) { const read = (await context.actions.record.read({ table: "tickets", id: String(context.inputData.ticket) })) as { record: { attendee_name?: string } }; return { attendee: read.record.attendee_name ?? null } }',
          },
        },
        omarSignsOff('Ticket {{trigger.data.ticket}} at the door?'),
      ],
    },
    {
      name: 'door-script-state',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'lookUp',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            inputData: { ticket: '{{trigger.data.ticket}}' },
            code: 'async function execute(context: CodeContext) { const note = await context.actions.state.get({ key: "door-note-" + String(context.inputData.ticket) }); return { ticket: context.inputData.ticket, note } }',
          },
        },
        omarSignsOff('Ticket {{trigger.data.ticket}} at the door?'),
      ],
    },
  ],
}

type RunList = { readonly runs: ReadonlyArray<{ readonly id: string }> }
type Approval = {
  readonly automationName: string
  readonly runId: string
  readonly approvalId: string
  readonly message: string | null
}
type RunStep = {
  readonly name: string
  readonly status: string
  readonly output?: unknown
  readonly error: string | null
  readonly logs?: unknown
}
type RunDetail = {
  readonly status: string
  readonly error: string | null
  readonly triggerData?: unknown
  readonly steps: ReadonlyArray<RunStep>
}

/** The runs of `name` the signed-in caller may read. */
const runsOf = async (request: APIRequestContext, name: string) =>
  ((await (await request.get(`/api/automations/runs?automationName=${name}`)).json()) as RunList)
    .runs

/** One run's detail as the signed-in caller reads it. */
const runDetail = async (request: APIRequestContext, runId: string): Promise<RunDetail> => {
  const response = await request.get(`/api/automations/runs/${runId}`)
  expect(response.status()).toBe(200)
  return (await response.json()) as RunDetail
}

/** The step named `name` of a run. */
const stepOf = (run: RunDetail, name: string): RunStep | undefined =>
  run.steps.find((step) => step.name === name)

/** The approval requests the signed-in caller may resolve, `status` pending by default. */
const approvalsOf = async (
  request: APIRequestContext,
  status = 'pending'
): Promise<ReadonlyArray<Approval>> =>
  (
    (await (await request.get(`/api/automations/approvals?status=${status}`)).json()) as {
      readonly approvals: ReadonlyArray<Approval>
    }
  ).approvals

/**
 * Every road by which the signed-in caller reads the runs of `names`: the run
 * list, the automation's own run list, each run's detail, and the approval
 * requests she may resolve — as one text to search.
 */
const everyRoadTo = async (request: APIRequestContext, names: readonly string[]) => {
  const lists = await Promise.all(
    names.flatMap((name) => [
      request.get(`/api/automations/runs?automationName=${name}`),
      request.get(`/api/automations/${name}/runs`),
    ])
  )
  const ids = (await Promise.all(names.map((name) => runsOf(request, name)))).flat()
  const details = await Promise.all(ids.map((run) => runDetail(request, run.id)))
  const bodies = await Promise.all(lists.map((response) => response.json()))
  return JSON.stringify([bodies, details, await approvalsOf(request)])
}

/** The signed-in admin issues a ticket on `registration`, starting its record trigger. */
const issueTicket = async (request: APIRequestContext, code: string, registration: number) => {
  const issued = await request.post('/api/tables/tickets/records', {
    data: { fields: { code, registration } },
  })
  expect(issued.status()).toBe(201)
}

/** Ada's private registration and Lena's team one. */
const SEED_TWO_REGISTRATIONS = [
  "INSERT INTO registrations (id, attendee, visibility) VALUES (1, 'Ada Lindqvist', 'private'), (2, 'Lena Hoffmann', 'team')",
]

/** Ada's ticket on her private registration, Lena's on her team one. */
const SEED_TWO_TICKETS = [
  ...SEED_TWO_REGISTRATIONS,
  "INSERT INTO tickets (id, code, registration) VALUES (1, 'T-201', 1), (2, 'T-202', 2)",
]

/**
 * The run of `name` an admin's read shows carrying `marker`, so a spec can
 * tell apart runs of one automation by what each was handed.
 */
const runCarrying = async (request: APIRequestContext, name: string, marker: string) => {
  const runs = await Promise.all(
    (await runsOf(request, name)).map(async (run) => ({
      id: run.id,
      body: JSON.stringify(await runDetail(request, run.id)),
    }))
  )
  const found = runs.find((run) => run.body.includes(marker))
  expect(found).toBeDefined()
  return found!.id
}

/** Start the webhook `name` for `ticket`, returning its run id. */
const postTicket = async (
  request: APIRequestContext,
  name: string,
  ticket: number
): Promise<string> => {
  const started = (await (
    await request.post(`/api/automations/${name}/webhook`, { data: { ticket } })
  ).json()) as { readonly id?: string; readonly runId?: string }
  const runId = (started.id ?? started.runId) as string
  expect(runId).toBeTruthy()
  return runId
}

/** The step outputs and logs of `run` are withheld, its step names and statuses kept. */
const expectStepsWithheld = (run: RunDetail, names: readonly string[]) => {
  expect(run.steps.map((step) => step.name)).toEqual(names)
  for (const step of run.steps) {
    expect(step.status).toBe('completed')
    expect(step.output ?? null).toBeNull()
    expect(step).not.toHaveProperty('logs')
  }
}

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-AUTHORITY: a run started by another run, read by its approver', () => {
  // A run another run started records which run fed it (its relay), and what it was handed is
  // judged by what that run had read before it handed it on — conservatively, all of it.
  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-021: an approver of a run another run started reads no value, in its trigger data, its steps or its request, that the starting run read and she may not read',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the door relay, Ada's private registration; Omar — a member both
      // downstream automations name as approver — and Inès, an admin
      await startServerWithSchema(doorRelayAutomationApp as never)
      await executeQuery([
        "INSERT INTO registrations (id, attendee, visibility) VALUES (1, 'Ada Lindqvist', 'private')",
      ])
      await createAuthenticatedMember({ email: 'omar@hive.example', password: 'SecurePass123!' })
      await createAuthenticatedAdmin({ email: 'ines@hive.example', password: 'SecurePass123!' })

      // AND: Inès issues Ada's ticket, which hands the attendee on and fails
      await issueTicket(request, 'T-201', 1)
      await expect.poll(async () => (await runsOf(request, 'door-check')).length).toBe(1)
      await expect.poll(async () => (await runsOf(request, 'door-failure')).length).toBe(1)

      // AND (control): the admin reads the attendee in both runs and both requests
      expect(await everyRoadTo(request, ['door-check', 'door-failure'])).toContain('Ada Lindqvist')

      // AND (control): the records API leaves the attendee out of Omar's read
      await signIn({ email: 'omar@hive.example', password: 'SecurePass123!' })
      const own = await (await request.get('/api/tables/tickets/records/1')).json()
      expect(own.fields.code).toBe('T-201')
      expect(JSON.stringify(own)).not.toContain('Ada')

      // WHEN: Omar reads each downstream run by every road, and the requests
      // waiting on him
      const everything = await everyRoadTo(request, ['door-check', 'door-failure'])

      // THEN (control): he is shown both runs, the step that waits on him, and
      // both requests
      const listed = [
        ...(await runsOf(request, 'door-check')),
        ...(await runsOf(request, 'door-failure')),
      ]
      expect(listed).toHaveLength(2)
      for (const run of listed) {
        const detail = await runDetail(request, run.id)
        expect(detail.steps.map((step) => step.name)).toContain('doorSignsOff')
      }
      const approvals = await approvalsOf(request)
      expect(approvals.map((approval) => approval.automationName).toSorted()).toEqual([
        'door-check',
        'door-failure',
      ])

      // AND: no list, run, run list or request names the attendee
      expect(everything).not.toContain('Ada')
    }
  )

  // The other half of `-021`: a relay from a run whose reads stay within the reader's is shown as
  // captured, so the judgement withholds nothing the reader may read.
  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-022: an approver of a run another run started reads the value the starting run handed on when she may read everything that run had read',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the door relay, Lena's team registration; Omar — a member both
      // downstream automations name as approver — and Inès, an admin
      await startServerWithSchema(doorRelayAutomationApp as never)
      await executeQuery([
        "INSERT INTO registrations (id, attendee, visibility) VALUES (2, 'Lena Hoffmann', 'team')",
      ])
      await createAuthenticatedMember({ email: 'omar@hive.example', password: 'SecurePass123!' })
      await createAuthenticatedAdmin({ email: 'ines@hive.example', password: 'SecurePass123!' })

      // AND: Inès issues Lena's ticket, which hands the attendee on and fails
      await issueTicket(request, 'T-202', 2)
      await expect.poll(async () => (await runsOf(request, 'door-check')).length).toBe(1)
      await expect.poll(async () => (await runsOf(request, 'door-failure')).length).toBe(1)

      // AND (control): the records API names Lena on Omar's read of the ticket
      await signIn({ email: 'omar@hive.example', password: 'SecurePass123!' })
      const own = await (await request.get('/api/tables/tickets/records/1')).json()
      expect(own.fields.attendee_name).toBe('Lena Hoffmann')

      // WHEN: Omar opens each downstream run and the requests waiting on him
      const [checkRun] = await runsOf(request, 'door-check')
      const [failureRun] = await runsOf(request, 'door-failure')
      const check = await runDetail(request, checkRun!.id)
      const failure = await runDetail(request, failureRun!.id)
      const approvals = await approvalsOf(request)

      // THEN: the called run shows him the attendee it was handed, and the
      // step that copied it
      expect(check.triggerData).toMatchObject({ input: { attendee: 'Lena Hoffmann' } })
      expect(stepOf(check, 'echo')?.output).toEqual({ value: 'Lena Hoffmann' })

      // AND: the failure handler's run shows him the error it was handed
      expect(failure.triggerData).toMatchObject({ body: { error: 'refused Lena Hoffmann' } })

      // AND: both requests name her
      const messageOf = (name: string) =>
        approvals.find((approval) => approval.automationName === name)?.message
      expect(messageOf('door-check')).toBe('Let Lena Hoffmann in?')
      expect(messageOf('door-failure')).toBe('Intake failed: refused Lena Hoffmann')
    }
  )

  // A relay is followed back through every run that fed it — at most 10 hops and 1000 source
  // records, past which it is withheld.
  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-023: an approver of a run two calls away from the run that read a value reads it only when she may read what every run before it read',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the door chain, Ada's private registration and Lena's team one;
      // Omar, a member the final check names as approver, and Inès, an admin
      await startServerWithSchema(doorChainAutomationApp as never)
      await executeQuery(SEED_TWO_REGISTRATIONS)
      await createAuthenticatedMember({ email: 'omar@hive.example', password: 'SecurePass123!' })
      await createAuthenticatedAdmin({ email: 'ines@hive.example', password: 'SecurePass123!' })

      // AND: Inès issues a ticket on each registration
      await issueTicket(request, 'T-201', 1)
      await issueTicket(request, 'T-202', 2)
      await expect.poll(async () => (await runsOf(request, 'door-final')).length).toBe(2)

      // AND (control): the admin tells the two final runs apart by the
      // attendee each was handed
      const adasRun = await runCarrying(request, 'door-final', 'Ada Lindqvist')
      const lenasRun = await runCarrying(request, 'door-final', 'Lena Hoffmann')

      // WHEN: Omar opens both final runs and the requests waiting on him
      await signIn({ email: 'omar@hive.example', password: 'SecurePass123!' })
      const adas = JSON.stringify(await runDetail(request, adasRun))
      const lenas = JSON.stringify(await runDetail(request, lenasRun))
      const approvals = JSON.stringify(await approvalsOf(request))

      // THEN: the run fed from Lena's ticket shows him her name, two calls on
      expect(lenas).toContain('Lena Hoffmann')
      expect(approvals).toContain('Let Lena Hoffmann in?')

      // AND: the run fed from Ada's ticket names no one, and neither does its
      // request
      expect(adas).toContain('doorSignsOff')
      expect(adas).not.toContain('Ada')
      expect(approvals).not.toContain('Ada')
    }
  )

  // A value that came from outside the app — a webhook's request — was read with nobody's
  // authority, so a relay of it is shown as captured, whatever it says: the judgement follows
  // where a value came from.
  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-024: an approver of a run another run started reads, as captured, a value the starting run was handed from outside the app',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the door desk's webhooks, Ada's ticket on her private
      // registration; Omar, a member, and Inès, an admin
      await startServerWithSchema(doorDeskWebhooksAutomationApp as never)
      await executeQuery(SEED_TWO_TICKETS)
      await createAuthenticatedMember({ email: 'omar@hive.example', password: 'SecurePass123!' })
      await createAuthenticatedAdmin({ email: 'ines@hive.example', password: 'SecurePass123!' })

      // AND: the front desk posts the attendee it read off a printed list
      const posted = await request.post('/api/automations/door-desk-in/webhook', {
        data: { attendee: 'Ada Lindqvist' },
      })
      expect(posted.ok()).toBe(true)
      await expect.poll(async () => (await runsOf(request, 'door-check')).length).toBe(1)

      // AND (control): the records API leaves Ada out of Omar's read of her ticket
      await signIn({ email: 'omar@hive.example', password: 'SecurePass123!' })
      const own = await (await request.get('/api/tables/tickets/records/1')).json()
      expect(own.fields.code).toBe('T-201')
      expect(JSON.stringify(own)).not.toContain('Ada')

      // WHEN: Omar opens the called run and the request waiting on him
      const [checkRun] = await runsOf(request, 'door-check')
      const check = await runDetail(request, checkRun!.id)
      const approvals = await approvalsOf(request)

      // THEN: the name the request carried is shown as it was handed on
      expect(check.triggerData).toMatchObject({ input: { attendee: 'Ada Lindqvist' } })
      expect(stepOf(check, 'echo')?.output).toEqual({ value: 'Ada Lindqvist' })
      expect(approvals.map((approval) => approval.message)).toEqual(['Let Ada Lindqvist in?'])
    }
  )

  // A request's message is rendered from what the run carries, so it is judged as a step's output
  // at its place in the run: it reads `null` to an approver who may not read what fed it.
  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-025: an approver reads a request message rendered from a value she may not read as null, and one rendered from a value she may read as written',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the copying door intake, Ada's private registration and Lena's
      // team one; Omar, a member, and Inès, an admin
      await startServerWithSchema(doorIntakeEchoAutomationApp as never)
      await executeQuery(SEED_TWO_REGISTRATIONS)
      await createAuthenticatedMember({ email: 'omar@hive.example', password: 'SecurePass123!' })
      await createAuthenticatedAdmin({ email: 'ines@hive.example', password: 'SecurePass123!' })

      // AND: Inès issues a ticket on each registration, each starting a run
      // that waits on Omar with a request naming the attendee
      await issueTicket(request, 'T-201', 1)
      await issueTicket(request, 'T-202', 2)
      await expect.poll(async () => (await runsOf(request, 'door-intake')).length).toBe(2)

      // AND (control): the admin reads both requests as written
      const runOfMessage = async (message: string) => {
        const approval = (await approvalsOf(request)).find((item) => item.message === message)
        expect(approval).toBeDefined()
        return approval!.runId
      }
      const adasRun = await runOfMessage('Let Ada Lindqvist in?')
      const lenasRun = await runOfMessage('Let Lena Hoffmann in?')

      // WHEN: Omar lists the requests waiting on him
      await signIn({ email: 'omar@hive.example', password: 'SecurePass123!' })
      const approvals = await approvalsOf(request)
      const messageOf = (runId: string) =>
        approvals.find((approval) => approval.runId === runId)?.message

      // THEN (control): both requests are listed for him
      expect(approvals.map((approval) => approval.runId)).toEqual(
        expect.arrayContaining([adasRun, lenasRun])
      )

      // AND: the request rendered from Lena's readable ticket reads as written
      expect(messageOf(lenasRun)).toBe('Let Lena Hoffmann in?')

      // AND: the request rendered from Ada's hidden one reads null
      expect(messageOf(adasRun)).toBeNull()
      expect(JSON.stringify(approvals)).not.toContain('Ada')
    }
  )

  // Data flows forward, so a run whose trigger data is withheld from a reader — a record
  // trigger's captured record, or a relay — has every step's output and logs withheld from her as
  // well; names, statuses and timings stay.
  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-026: an approver reads no step output of a run whose trigger data is withheld from her, whether a record trigger captured it or another run relayed it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the copying door intake, Ada's private registration; Omar, a
      // member, and Inès, an admin
      await startServerWithSchema(doorIntakeEchoAutomationApp as never)
      await executeQuery([
        "INSERT INTO registrations (id, attendee, visibility) VALUES (1, 'Ada Lindqvist', 'private')",
      ])
      await createAuthenticatedMember({ email: 'omar@hive.example', password: 'SecurePass123!' })
      await createAuthenticatedAdmin({ email: 'ines@hive.example', password: 'SecurePass123!' })

      // AND: Inès issues Ada's ticket; the intake copies her name, hands it to
      // the door check, which copies it again
      await issueTicket(request, 'T-201', 1)
      await expect.poll(async () => (await runsOf(request, 'door-check')).length).toBe(1)

      // AND (control): the admin reads her name in both copies
      const [intakeRun] = await runsOf(request, 'door-intake')
      const [checkRun] = await runsOf(request, 'door-check')
      expect(stepOf(await runDetail(request, intakeRun!.id), 'echo')?.output).toEqual({
        value: 'Ada Lindqvist',
      })
      expect(stepOf(await runDetail(request, checkRun!.id), 'echo')?.output).toEqual({
        value: 'Ada Lindqvist',
      })

      // WHEN: Omar opens both runs
      await signIn({ email: 'omar@hive.example', password: 'SecurePass123!' })
      const intake = await runDetail(request, intakeRun!.id)
      const check = await runDetail(request, checkRun!.id)

      // THEN: neither run's trigger data reaches him
      expect(intake.triggerData ?? null).toBeNull()
      expect(check.triggerData ?? null).toBeNull()

      // AND: every step of the record-triggered run keeps its name and status,
      // without its output
      expectStepsWithheld(intake, ['echo', 'handOn', 'doorSignsOff'])

      // AND: so does every step of the run it relayed to
      expectStepsWithheld(check, ['echo', 'doorSignsOff'])
      expect(JSON.stringify([intake, check])).not.toContain('Ada')
    }
  )

  // A step's error is withheld wherever its output would be, and a run's error wherever any
  // step's would be; the failed status stays visible. A run an approver may read is paused on her
  // request, and a paused run carries no run-level error — an approved run resumes as a new run
  // she is not named on.
  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-027: an approver reads that a step failed, without its error when its output is withheld from her, and with it when she may read its output',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the door desk's webhooks, Ada's and Lena's tickets; Omar, a
      // member, and Inès, an admin
      await startServerWithSchema(doorDeskWebhooksAutomationApp as never)
      await executeQuery(SEED_TWO_TICKETS)
      await createAuthenticatedMember({ email: 'omar@hive.example', password: 'SecurePass123!' })
      await createAuthenticatedAdmin({ email: 'ines@hive.example', password: 'SecurePass123!' })

      // AND: the door verifies each ticket — reading it, refusing it in a step
      // allowed to fail, then waiting on Omar
      const adasRun = await postTicket(request, 'door-verify', 1)
      const lenasRun = await postTicket(request, 'door-verify', 2)

      // AND (control): the admin reads the error that names Ada
      expect(stepOf(await runDetail(request, adasRun), 'refuse')?.error).toBe(
        'refused Ada Lindqvist'
      )

      // WHEN: Omar opens both runs
      await signIn({ email: 'omar@hive.example', password: 'SecurePass123!' })
      const adas = await runDetail(request, adasRun)
      const lenas = await runDetail(request, lenasRun)

      // THEN (control): the run on Lena's readable ticket shows him the error
      expect(stepOf(lenas, 'refuse')?.status).toBe('failed')
      expect(stepOf(lenas, 'refuse')?.error).toBe('refused Lena Hoffmann')

      // AND: the run on Ada's hidden ticket shows him that the step failed
      expect(stepOf(adas, 'refuse')?.status).toBe('failed')

      // AND: not the error that names her, on the step or on the run
      expect(stepOf(adas, 'refuse')?.error ?? null).toBeNull()
      expect(adas.error ?? null).toBeNull()
      expect(JSON.stringify(adas)).not.toContain('Ada')
    }
  )

  // A synchronous call step records the run it started, and its output is judged by what that run
  // read, record by record.
  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-028: an approver reads the output of a synchronous call when she may read the records the called run read, and none when it read one hidden from her',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the door desk's webhooks, Ada's and Lena's tickets; Omar, a
      // member, and Inès, an admin
      await startServerWithSchema(doorDeskWebhooksAutomationApp as never)
      await executeQuery(SEED_TWO_TICKETS)
      await createAuthenticatedMember({ email: 'omar@hive.example', password: 'SecurePass123!' })
      await createAuthenticatedAdmin({ email: 'ines@hive.example', password: 'SecurePass123!' })

      // AND: the door asks for each ticket's attendee, then waits on Omar
      const lenasRun = await postTicket(request, 'door-ask', 2)
      const adasRun = await postTicket(request, 'door-ask', 1)

      // AND (control): the admin reads each answer
      expect(stepOf(await runDetail(request, lenasRun), 'askAttendee')?.output).toEqual({
        result: { attendee: 'Lena Hoffmann' },
      })
      expect(stepOf(await runDetail(request, adasRun), 'askAttendee')?.output).toEqual({
        result: { attendee: 'Ada Lindqvist' },
      })

      // WHEN: Omar opens both runs
      await signIn({ email: 'omar@hive.example', password: 'SecurePass123!' })
      const lenas = await runDetail(request, lenasRun)
      const adas = await runDetail(request, adasRun)

      // THEN: the answer about Lena's readable ticket is shown to him, and the
      // step after it
      expect(stepOf(lenas, 'askAttendee')?.output).toEqual({
        result: { attendee: 'Lena Hoffmann' },
      })
      expect(stepOf(lenas, 'doorSignsOff')?.output ?? null).not.toBeNull()

      // AND (control): the answer about Ada's hidden one is not
      expect(stepOf(adas, 'askAttendee')?.output ?? null).toBeNull()
      expect(JSON.stringify(adas)).not.toContain('Ada')
    }
  )

  // Every native action a script calls records its reads at the one place the sandbox dispatches
  // them, through the same classifier as a step's, and the script step reads the union of what it
  // called.
  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-029: an approver reads the output of a script, and of the steps after it, when every record the script read is one she may read',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the door desk's webhooks, Lena's ticket on her team
      // registration; Omar, a member, and Inès, an admin
      await startServerWithSchema(doorDeskWebhooksAutomationApp as never)
      await executeQuery(SEED_TWO_TICKETS)
      await createAuthenticatedMember({ email: 'omar@hive.example', password: 'SecurePass123!' })
      await createAuthenticatedAdmin({ email: 'ines@hive.example', password: 'SecurePass123!' })

      // AND: a script reads Lena's ticket, then the run waits on Omar
      const runId = await postTicket(request, 'door-script', 2)

      // AND (control): the admin reads what the script found
      expect(stepOf(await runDetail(request, runId), 'lookUp')?.output).toEqual({
        attendee: 'Lena Hoffmann',
      })

      // WHEN: Omar opens the run
      await signIn({ email: 'omar@hive.example', password: 'SecurePass123!' })
      const own = await (await request.get('/api/tables/tickets/records/2')).json()
      expect(own.fields.attendee_name).toBe('Lena Hoffmann')
      const run = await runDetail(request, runId)

      // THEN: he reads what the script found, and the step after it
      expect(stepOf(run, 'lookUp')?.output).toEqual({ attendee: 'Lena Hoffmann' })
      expect(stepOf(run, 'doorSignsOff')?.output ?? null).not.toBeNull()
    }
  )

  // The control of -029: a script that read a record hidden from the reader stays withheld, with
  // every step after it.
  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-030: an approver reads no output of a script that read a record hidden from her, nor of the steps after it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the door desk's webhooks, Ada's ticket on her private
      // registration; Omar, a member, and Inès, an admin
      await startServerWithSchema(doorDeskWebhooksAutomationApp as never)
      await executeQuery(SEED_TWO_TICKETS)
      await createAuthenticatedMember({ email: 'omar@hive.example', password: 'SecurePass123!' })
      await createAuthenticatedAdmin({ email: 'ines@hive.example', password: 'SecurePass123!' })

      // AND: a script reads Ada's ticket, then the run waits on Omar
      const runId = await postTicket(request, 'door-script', 1)

      // AND (control): the admin reads what the script found
      expect(stepOf(await runDetail(request, runId), 'lookUp')?.output).toEqual({
        attendee: 'Ada Lindqvist',
      })

      // WHEN: Omar opens the run
      await signIn({ email: 'omar@hive.example', password: 'SecurePass123!' })
      const run = await runDetail(request, runId)

      // THEN: he is shown both steps, without their output
      expectStepsWithheld(run, ['lookUp', 'doorSignsOff'])
      expect(JSON.stringify(run)).not.toContain('Ada')
    }
  )

  // The other control of -029: a script that called an action no reach judges — a stored note, a
  // stored file, another run's digest, a link — stays withheld, with every step after it.
  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-031: an approver reads no output of a script that called an action no reach judges, nor of the steps after it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the door desk's webhooks; Omar, a member, and Inès, an admin
      await startServerWithSchema(doorDeskWebhooksAutomationApp as never)
      await executeQuery(SEED_TWO_TICKETS)
      await createAuthenticatedMember({ email: 'omar@hive.example', password: 'SecurePass123!' })
      await createAuthenticatedAdmin({ email: 'ines@hive.example', password: 'SecurePass123!' })

      // AND: a script reads the stored note on Lena's ticket, then the run
      // waits on Omar
      const runId = await postTicket(request, 'door-script-state', 2)

      // AND (control): the admin reads what the script returned
      expect(stepOf(await runDetail(request, runId), 'lookUp')?.output).toMatchObject({
        ticket: 2,
      })

      // WHEN: Omar opens the run
      await signIn({ email: 'omar@hive.example', password: 'SecurePass123!' })
      const run = await runDetail(request, runId)

      // THEN: he is shown both steps, without their output
      expectStepsWithheld(run, ['lookUp', 'doorSignsOff'])
    }
  )
})

// ── A manual run's filter reaches only what its starter may read (APP-AUTOMATION-ACTION-RECORD-AUTHORITY-032..033)
//
// A record/update or a record/delete started by hand names its rows with a
// filter. A record/list started by hand already refuses a filter on a field
// its starter may not read, and lists only the rows she may read; the
// update and the delete follow the same rule.

/**
 * A pay desk: members read and keep the staff list of the northern studio,
 * and may set a salary without reading one.
 */
const payDeskEmployees = {
  id: 1,
  name: 'employees',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const },
    { id: 2, name: 'badge', type: 'single-line-text' as const, unique: true },
    { id: 3, name: 'salary', type: 'integer' as const },
    { id: 4, name: 'studio', type: 'single-line-text' as const },
  ],
  permissions: {
    read: ['member', 'admin'],
    update: ['member', 'admin'],
    delete: ['member', 'admin'],
    fields: [{ field: 'salary', read: ['admin'], write: ['member', 'admin'] }],
  },
  rowLevelPermissions: {
    read: { when: { field: 'studio', operator: 'eq' as const, value: 'north' } },
  },
}

/** A manual automation any member may start, running one record step. */
const payDeskAutomation = (name: string, label: string, action: Record<string, unknown>) => ({
  name,
  trigger: { type: 'manual', label, requiredRole: 'member' },
  actions: [action],
})

/** One condition on one field, its value taken from what the starter sends. */
const whereSent = (field: string, operator: string, key: string) => ({
  conditions: [{ field, operator, value: `{{trigger.data.${key}}}` }],
})

const payDeskApp = {
  name: 'pay-desk',
  auth: authConfig,
  tables: [payDeskEmployees],
  automations: [
    payDeskAutomation('rebadge-by-salary', 'Rebadge by salary', {
      name: 'rebadge',
      type: 'record',
      operator: 'update',
      props: {
        table: 'employees',
        filter: whereSent('salary', 'equals', 'salary'),
        data: { badge: '{{trigger.data.badge}}' },
      },
    }),
    payDeskAutomation('remove-by-salary', 'Remove by salary', {
      name: 'remove',
      type: 'record',
      operator: 'delete',
      props: { table: 'employees', filter: whereSent('salary', 'equals', 'salary') },
    }),
    payDeskAutomation('rebadge-by-name', 'Rebadge by name', {
      name: 'rebadge',
      type: 'record',
      operator: 'update',
      props: {
        table: 'employees',
        filter: whereSent('name', 'contains', 'name'),
        data: { badge: '{{trigger.data.badge}}' },
      },
    }),
    payDeskAutomation('remove-by-name', 'Remove by name', {
      name: 'remove',
      type: 'record',
      operator: 'delete',
      props: { table: 'employees', filter: whereSent('name', 'contains', 'name') },
    }),
  ],
}

/** Margaux (north, junior salary), whom members read; Hugo (south, senior salary), whom a rule hides. */
const PAY_DESK_ROWS =
  "INSERT INTO employees (id, name, badge, salary, studio) VALUES (101, 'Margaux Lefèvre', 'B-1042', 58317, 'north'), (102, 'Hugo Benali', 'B-2077', 64129, 'south')"

/** Start a pay-desk automation as the signed-in user, and read its run back. */
const startPayDeskRun = async (
  request: APIRequestContext,
  automation: string,
  data: Record<string, unknown>
): Promise<{ readonly status: string; readonly error?: string; readonly output?: unknown }> => {
  const response = await request.post(`/api/automations/${automation}/trigger`, { data })
  expect(response.status()).toBe(200)
  return (await response.json()) as { status: string; error?: string; output?: unknown }
}

/** The badges of the pay desk's live rows. */
const livePayDesk = async (executeQuery: ExecuteQueryFn) =>
  (
    await executeQuery('SELECT id, badge FROM employees WHERE deleted_at IS NULL ORDER BY id')
  ).rows.map((row) => ({ id: Number(row['id']), badge: row['badge'] }))

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-AUTHORITY: a manual run updates or deletes only what its starter may read', () => {
  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-032: a manual run whose update or delete filters on a field its starter may not read fails the same way whatever rows the value matches, and changes nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the pay desk, where Margaux (north) is on 58317 and Hugo
      // (south, hidden from members by a rule) on 64129, and Nadia, a member
      // who may set a salary but not read one
      await startServerWithSchema(payDeskApp as never)
      await executeQuery(PAY_DESK_ROWS)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: she rebadges by salary: Margaux's, a salary nobody earns, Hugo's
      const rebadged = [
        await startPayDeskRun(request, 'rebadge-by-salary', { salary: 58_317, badge: 'B-5001' }),
        await startPayDeskRun(request, 'rebadge-by-salary', { salary: 61_247, badge: 'B-5002' }),
        await startPayDeskRun(request, 'rebadge-by-salary', { salary: 64_129, badge: 'B-5003' }),
      ]

      // AND: she removes by salary the same three ways
      const removed = [
        await startPayDeskRun(request, 'remove-by-salary', { salary: 58_317 }),
        await startPayDeskRun(request, 'remove-by-salary', { salary: 61_247 }),
        await startPayDeskRun(request, 'remove-by-salary', { salary: 64_129 }),
      ]

      // THEN: every run failed, and the three of each read exactly alike
      for (const runs of [rebadged, removed]) {
        for (const run of runs) expect(run.status).toBe('failed')
        const [onVisible, onNobody, onHidden] = runs.map((run) => ({
          status: run.status,
          error: run.error,
        }))
        expect(onNobody).toEqual(onVisible)
        expect(onHidden).toEqual(onVisible)
      }

      // AND: no run answered with a count or a row id
      for (const run of [...rebadged, ...removed]) {
        expect(JSON.stringify(run)).not.toMatch(/"(updated|ids|deletedCount)"/)
      }

      // AND: nobody was rebadged or removed
      expect(await livePayDesk(executeQuery)).toEqual([
        { id: 101, badge: 'B-1042' },
        { id: 102, badge: 'B-2077' },
      ])

      // WHEN (control): Inès, an admin who reads salaries, rebadges by Hugo's salary
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      const byAdmin = await startPayDeskRun(request, 'rebadge-by-salary', {
        salary: 64_129,
        badge: 'B-5003',
      })

      // THEN (control): her run completes and rebadges Hugo
      expect(byAdmin.status).toBe('completed')
      expect(byAdmin.output).toEqual({ updated: 1, ids: ['102'] })
      expect(await livePayDesk(executeQuery)).toEqual([
        { id: 101, badge: 'B-1042' },
        { id: 102, badge: 'B-5003' },
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-033: a manual run whose update or delete filters on fields its starter may read reaches only the rows she may read, and a matching row a rule hides from her changes nothing in its output',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the pay desk, and Nadia, a member who reads Margaux (north)
      // and from whom a rule hides Hugo (south)
      await startServerWithSchema(payDeskApp as never)
      await executeQuery(PAY_DESK_ROWS)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: she rebadges by name, on Hugo's surname and on a surname nobody has
      const onHidden = await startPayDeskRun(request, 'rebadge-by-name', {
        name: 'Benali',
        badge: 'B-5001',
      })
      const onNobody = await startPayDeskRun(request, 'rebadge-by-name', {
        name: 'Okafor',
        badge: 'B-5002',
      })

      // THEN: both complete, and Hugo's surname answers as the surname nobody has
      expect(onNobody).toMatchObject({ status: 'completed', output: { updated: 0, ids: [] } })
      expect({ status: onHidden.status, output: onHidden.output }).toEqual({
        status: onNobody.status,
        output: onNobody.output,
      })

      // WHEN: she rebadges everyone whose name holds an "e" — Margaux
      // Lefèvre, and Hugo Benali whom the rule hides
      const everyone = await startPayDeskRun(request, 'rebadge-by-name', {
        name: 'e',
        badge: 'B-5003',
      })

      // THEN: the run completes and rebadged Margaux alone
      expect(everyone).toMatchObject({ status: 'completed', output: { updated: 1, ids: ['101'] } })
      expect(await livePayDesk(executeQuery)).toEqual([
        { id: 101, badge: 'B-5003' },
        { id: 102, badge: 'B-2077' },
      ])

      // WHEN: she removes Hugo by surname, a surname nobody has, then
      // everyone whose name holds an "e"
      const delHidden = await startPayDeskRun(request, 'remove-by-name', { name: 'Benali' })
      const delNobody = await startPayDeskRun(request, 'remove-by-name', { name: 'Okafor' })
      const delEveryone = await startPayDeskRun(request, 'remove-by-name', { name: 'e' })

      // THEN: Hugo's surname answers as the surname nobody has, and the last
      // run removed Margaux alone
      expect(delNobody).toMatchObject({ status: 'completed', output: { deletedCount: 0 } })
      expect({ status: delHidden.status, output: delHidden.output }).toEqual({
        status: delNobody.status,
        output: delNobody.output,
      })
      expect(delEveryone).toMatchObject({ status: 'completed', output: { deletedCount: 1 } })
      expect(await livePayDesk(executeQuery)).toEqual([{ id: 102, badge: 'B-2077' }])
    }
  )
})

// ── A manual run's other writes by match reach only what its starter may read (APP-AUTOMATION-ACTION-RECORD-AUTHORITY-034..038)
//
// `-032` and `-033` pin a manual run's update and delete. An upsert, a batch
// update, a batch upsert and a batch delete name their rows the same way, by a
// filter or a match field, and follow the same rule (`-035` … `-038`). A write
// the database refuses because another row already holds the value is a
// refusal like any other for the person who started the run (`-034`).

/** The pay desk's staff list, which members may also add to. */
const payDeskStaff = {
  ...payDeskEmployees,
  permissions: { ...payDeskEmployees.permissions, create: ['member', 'admin'] },
}

/** One item for a batch step, its filter or its fields taken from what the starter sends. */
const sentItems = '{{trigger.data.items}}'

const payDeskWritesApp = {
  name: 'pay-desk',
  auth: authConfig,
  tables: [payDeskStaff],
  automations: [
    payDeskAutomation('rebadge-by-name', 'Rebadge by name', {
      name: 'rebadge',
      type: 'record',
      operator: 'update',
      props: {
        table: 'employees',
        filter: whereSent('name', 'contains', 'name'),
        data: { badge: '{{trigger.data.badge}}' },
      },
    }),
    payDeskAutomation('file-by-name', 'File by name', {
      name: 'file',
      type: 'record',
      operator: 'upsert',
      props: {
        table: 'employees',
        filter: whereSent('name', 'equals', 'name'),
        data: { name: '{{trigger.data.name}}', badge: '{{trigger.data.badge}}', studio: 'north' },
      },
    }),
    payDeskAutomation('file-by-salary', 'File by salary', {
      name: 'file',
      type: 'record',
      operator: 'upsert',
      props: {
        table: 'employees',
        filter: whereSent('salary', 'equals', 'salary'),
        data: { name: '{{trigger.data.name}}', badge: '{{trigger.data.badge}}', studio: 'north' },
      },
    }),
    payDeskAutomation('rebadge-many', 'Rebadge many', {
      name: 'rebadge',
      type: 'record',
      operator: 'batchUpdate',
      props: { table: 'employees', items: sentItems },
    }),
    payDeskAutomation('sync-by-salary', 'Sync by salary', {
      name: 'sync',
      type: 'record',
      operator: 'batchUpsert',
      props: { table: 'employees', matchField: 'salary', items: sentItems },
    }),
    payDeskAutomation('purge-by-salary', 'Purge by salary', {
      name: 'purge',
      type: 'record',
      operator: 'batchDelete',
      props: { table: 'employees', filter: whereSent('salary', 'greaterThan', 'above') },
    }),
  ],
}

/** The id of a run as the manual trigger answers it. */
const runIdOf = (run: unknown) => String((run as { id?: unknown }).id)

/** A batch update item rebadging whoever's name holds `name`. */
const byName = (name: string, badge: string) => ({
  filter: { conditions: [{ field: 'name', operator: 'contains', value: name }] },
  data: { badge },
})

/** A batch create item enrolling Inès Okafor in the north studio under `badge`. */
const newcomer = (badge: string) => ({ name: 'Inès Okafor', badge, studio: 'north' })

/** A batch upsert item filing Léna Garnier on `salary` under `badge`. */
const filed = (salary: number, badge: string) => ({
  salary,
  name: 'Léna Garnier',
  badge,
  studio: 'north',
})

/** The name and badge of every live row of the pay desk. */
const payDeskStaffRows = async (executeQuery: ExecuteQueryFn) =>
  (
    await executeQuery('SELECT name, badge FROM employees WHERE deleted_at IS NULL ORDER BY badge')
  ).rows.map((row) => ({ name: row['name'], badge: row['badge'] }))

/** A manual loop enrolling each sent newcomer, one record/create per item. */
const enrolEach = (name: string, label: string, continueOnItemError: boolean) =>
  payDeskAutomation(name, label, {
    name: 'enrolEach',
    type: 'loop',
    operator: 'each',
    props: {
      items: sentItems,
      continueOnItemError,
      actions: [
        {
          name: 'enrol',
          type: 'record',
          operator: 'create',
          props: {
            table: 'employees',
            data: {
              name: '{{loop.item.name}}',
              badge: '{{loop.item.badge}}',
              studio: '{{loop.item.studio}}',
            },
          },
        },
      ],
    },
  })

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-AUTHORITY: a manual run writes by match only what its starter may read', () => {
  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-034: a manual run, started by hand or by an AI client over MCP, whose write collides with a value another row holds fails with Resource not found, alike whether its starter may read that row, and the operator keeps the reason',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
    }) => {
      // GIVEN: the pay desk with Léna (north) beside Margaux (north) and Hugo
      // (south, hidden from members), the MCP server on, and Nadia, a member
      // with an API key: her AI client may start the rebadge she may start by hand
      await startServerWithSchema({ ...payDeskWritesApp, auth: MCP_AUTH } as never, {
        env: { MCP_ENABLED: 'true' },
      })
      await executeQuery([
        PAY_DESK_ROWS,
        "INSERT INTO employees (id, name, badge, salary, studio) VALUES (103, 'Léna Garnier', 'B-3310', 52480, 'north')",
      ])
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })
      const nadiaKey = await createApiKey({ name: 'mcp-nadia' })

      // WHEN: she gives Margaux Léna's badge, then Hugo's, through the manual trigger
      const onVisible = await startPayDeskRun(request, 'rebadge-by-name', {
        name: 'Lefèvre',
        badge: 'B-3310',
      })
      const onHidden = await startPayDeskRun(request, 'rebadge-by-name', {
        name: 'Lefèvre',
        badge: 'B-2077',
      })

      // AND: she files Inès Okafor with Hugo's badge, through the upsert's create branch
      const onCreate = await startPayDeskRun(request, 'file-by-name', {
        name: 'Inès Okafor',
        badge: 'B-2077',
      })

      // THEN: the three runs fail with Resource not found, word for word alike
      expect({ status: onCreate.status, error: onCreate.error }).toEqual({
        status: 'failed',
        error: 'Resource not found',
      })
      expect({ status: onVisible.status, error: onVisible.error }).toEqual({
        status: 'failed',
        error: 'Resource not found',
      })
      expect({ status: onHidden.status, error: onHidden.error }).toEqual({
        status: onVisible.status,
        error: onVisible.error,
      })

      // AND: the run's detail, read as the member who started it, says the same and nothing more
      for (const [run, step] of [
        [onVisible, 'rebadge'],
        [onHidden, 'rebadge'],
        [onCreate, 'file'],
      ] as const) {
        const detail = await runDetail(request, runIdOf(run))
        expect(stepOf(detail, step)).toMatchObject({
          status: 'failed',
          error: 'Resource not found',
        })
        expect(JSON.stringify(detail)).not.toMatch(/unique|constraint|duplicate/i)
      }

      // WHEN: her AI client gives Margaux Hugo's badge through the rebadge's MCP tool
      await mcpClient.connect('http', asApiKey(nadiaKey.key))
      const viaMcp = await mcpClient.callTool('pay-desk_automation_rebadge-by-name', {
        name: 'Lefèvre',
        badge: 'B-2077',
      })

      // THEN: the tool reports the same refusal and nothing of the reason
      const mcpText = viaMcp.content?.[0]?.text ?? ''
      expect(JSON.parse(mcpText)).toMatchObject({ status: 'failed', error: 'Resource not found' })
      expect(mcpText).not.toMatch(/unique|constraint|duplicate/i)

      // AND: nobody was rebadged
      expect(await payDeskStaffRows(executeQuery)).toEqual([
        { name: 'Margaux Lefèvre', badge: 'B-1042' },
        { name: 'Hugo Benali', badge: 'B-2077' },
        { name: 'Léna Garnier', badge: 'B-3310' },
      ])

      // WHEN (control): Inès, an admin, opens the runs that collided with Hugo's badge
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      const updateAsOperator = await runDetail(request, runIdOf(onHidden))
      const createAsOperator = await runDetail(request, runIdOf(onCreate))

      // THEN (control): the operator's history keeps the write's own failure and
      // the reason the database gave, not the refusal the starter was shown
      expect(stepOf(updateAsOperator, 'rebadge')?.error).toContain(
        'Failed to update record 101 in employees'
      )
      expect(stepOf(createAsOperator, 'file')?.error ?? '').toMatch(/unique/i)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-035: a manual upsert whose match a rule hides from its starter creates a row exactly as a match nobody holds does, and one matching on a field she may not read fails and writes nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the pay desk, where Margaux (north) is read by members and Hugo
      // (south) is hidden from them, and Nadia, a member who may add staff
      await startServerWithSchema(payDeskWritesApp as never)
      await executeQuery(PAY_DESK_ROWS)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: she files Hugo Benali by name, then Inès Okafor, whom nobody has filed
      const onHidden = await startPayDeskRun(request, 'file-by-name', {
        name: 'Hugo Benali',
        badge: 'B-6001',
      })
      const onNobody = await startPayDeskRun(request, 'file-by-name', {
        name: 'Inès Okafor',
        badge: 'B-6002',
      })

      // THEN: both runs complete, and both created a row
      expect(onNobody).toMatchObject({ status: 'completed', output: { operation: 'created' } })
      expect(onHidden).toMatchObject({ status: 'completed', output: { operation: 'created' } })

      // AND: Hugo's own row is untouched, and a second Hugo Benali was filed beside him
      expect(await payDeskStaffRows(executeQuery)).toEqual([
        { name: 'Margaux Lefèvre', badge: 'B-1042' },
        { name: 'Hugo Benali', badge: 'B-2077' },
        { name: 'Hugo Benali', badge: 'B-6001' },
        { name: 'Inès Okafor', badge: 'B-6002' },
      ])

      // WHEN: she files by salary, a field she may not read, on Margaux's salary
      const bySalary = await startPayDeskRun(request, 'file-by-salary', {
        salary: 58_317,
        name: 'Margaux Lefèvre',
        badge: 'B-6003',
      })

      // THEN: the run fails with the refusal a read she may not make gets, and
      // writes nothing
      expect(bySalary).toMatchObject({ status: 'failed', error: 'Resource not found' })
      expect(bySalary.output).toBeUndefined()
      expect(await payDeskStaffRows(executeQuery)).toHaveLength(4)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-036: a manual batch update whose item matches only a row a rule hides from its starter fails as an item matching nobody does, and changes nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the pay desk, and Nadia, a member who reads Margaux (north) and
      // from whom a rule hides Hugo (south)
      await startServerWithSchema(payDeskWritesApp as never)
      await executeQuery(PAY_DESK_ROWS)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: she rebadges in one batch whoever is named Benali, then whoever
      // is named Okafor, a name nobody has
      const onHidden = await startPayDeskRun(request, 'rebadge-many', {
        items: [byName('Benali', 'B-7001')],
      })
      const onNobody = await startPayDeskRun(request, 'rebadge-many', {
        items: [byName('Okafor', 'B-7002')],
      })

      // THEN: both runs fail with the batch's own "matched no records", word for word alike
      expect(onNobody).toMatchObject({ status: 'failed' })
      expect(String(onNobody.error)).toContain('matched no records')
      expect({ status: onHidden.status, error: onHidden.error }).toEqual({
        status: onNobody.status,
        error: onNobody.error,
      })

      // AND: nobody was rebadged
      expect(await payDeskStaffRows(executeQuery)).toEqual([
        { name: 'Margaux Lefèvre', badge: 'B-1042' },
        { name: 'Hugo Benali', badge: 'B-2077' },
      ])

      // WHEN (control): she rebadges whoever is named Lefèvre
      const onVisible = await startPayDeskRun(request, 'rebadge-many', {
        items: [byName('Lefèvre', 'B-7003')],
      })

      // THEN (control): the run completes and Margaux is rebadged
      expect(onVisible.status).toBe('completed')
      expect(await payDeskStaffRows(executeQuery)).toEqual([
        { name: 'Hugo Benali', badge: 'B-2077' },
        { name: 'Margaux Lefèvre', badge: 'B-7003' },
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-037: a manual batch upsert whose match field its starter may not read fails the same way whatever rows the values match, and writes nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the pay desk, whose batch upsert matches on salary, and Nadia, a
      // member who may set a salary but not read one
      await startServerWithSchema(payDeskWritesApp as never)
      await executeQuery(PAY_DESK_ROWS)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: she syncs on Margaux's salary, a salary nobody earns, and Hugo's
      const runs = [
        await startPayDeskRun(request, 'sync-by-salary', { items: [filed(58_317, 'B-8001')] }),
        await startPayDeskRun(request, 'sync-by-salary', { items: [filed(61_247, 'B-8002')] }),
        await startPayDeskRun(request, 'sync-by-salary', { items: [filed(64_129, 'B-8003')] }),
      ]

      // THEN: every run fails with the refusal a read she may not make gets,
      // and the three read exactly alike
      const [onVisible, onNobody, onHidden] = runs.map((run) => ({
        status: run.status,
        error: run.error,
      }))
      expect(onVisible).toEqual({ status: 'failed', error: 'Resource not found' })
      expect(onNobody).toEqual(onVisible)
      expect(onHidden).toEqual(onVisible)

      // AND: nothing was created or updated
      expect(await payDeskStaffRows(executeQuery)).toEqual([
        { name: 'Margaux Lefèvre', badge: 'B-1042' },
        { name: 'Hugo Benali', badge: 'B-2077' },
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-038: a manual batch delete whose filter names a field its starter may not read matches and deletes nothing, and fails with Resource not found',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the pay desk, whose batch delete purges by salary, and Nadia, a
      // member who may delete staff but not read a salary
      await startServerWithSchema(payDeskWritesApp as never)
      await executeQuery(PAY_DESK_ROWS)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: she purges everyone above 60000, which only Hugo earns, and
      // everyone above 50000, which both earn
      const aboveHugo = await startPayDeskRun(request, 'purge-by-salary', { above: 60_000 })
      const aboveBoth = await startPayDeskRun(request, 'purge-by-salary', { above: 50_000 })

      // THEN: both runs fail with Resource not found and report nothing matched
      for (const run of [aboveHugo, aboveBoth]) {
        expect(run).toMatchObject({
          status: 'failed',
          error: 'Resource not found',
          output: { matched: 0, deleted: 0 },
        })
      }

      // AND: nobody was deleted
      expect(await payDeskStaffRows(executeQuery)).toEqual([
        { name: 'Margaux Lefèvre', badge: 'B-1042' },
        { name: 'Hugo Benali', badge: 'B-2077' },
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-039: a manual batch create, update or upsert whose item collides with a value another row holds fails with Resource not found, alike whether its starter may read that row, and the operator keeps the reason',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the pay desk with Léna (north) beside Margaux (north) and Hugo
      // (south, hidden from members), a batch enrolment and a batch sync by name
      // beside the batch rebadge, and Nadia, a member
      await startServerWithSchema({
        ...payDeskWritesApp,
        automations: [
          ...payDeskWritesApp.automations,
          payDeskAutomation('enrol-many', 'Enrol many', {
            name: 'enrol',
            type: 'record',
            operator: 'batchCreate',
            props: { table: 'employees', items: sentItems },
          }),
          payDeskAutomation('sync-by-name', 'Sync by name', {
            name: 'sync',
            type: 'record',
            operator: 'batchUpsert',
            props: { table: 'employees', matchField: 'name', items: sentItems },
          }),
        ],
      } as never)
      await executeQuery([
        PAY_DESK_ROWS,
        "INSERT INTO employees (id, name, badge, salary, studio) VALUES (103, 'Léna Garnier', 'B-3310', 52480, 'north')",
      ])
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: she enrols Inès Okafor with Léna's badge, then with Hugo's
      const enrolVisible = await startPayDeskRun(request, 'enrol-many', {
        items: [newcomer('B-3310')],
      })
      const enrolHidden = await startPayDeskRun(request, 'enrol-many', {
        items: [newcomer('B-2077')],
      })

      // AND: she gives Margaux Hugo's badge, by the batch rebadge and by the sync by name
      const rebadgeHidden = await startPayDeskRun(request, 'rebadge-many', {
        items: [byName('Lefèvre', 'B-2077')],
      })
      const syncHidden = await startPayDeskRun(request, 'sync-by-name', {
        items: [{ name: 'Margaux Lefèvre', badge: 'B-2077', studio: 'north' }],
      })

      // THEN: the four runs fail with Resource not found, word for word alike
      expect({ status: enrolVisible.status, error: enrolVisible.error }).toEqual({
        status: 'failed',
        error: 'Resource not found',
      })
      for (const run of [enrolHidden, rebadgeHidden, syncHidden]) {
        expect({ status: run.status, error: run.error }).toEqual({
          status: enrolVisible.status,
          error: enrolVisible.error,
        })
      }

      // AND: the run's detail, read as the member who started it, says the same and nothing more
      for (const [run, step] of [
        [enrolVisible, 'enrol'],
        [enrolHidden, 'enrol'],
        [rebadgeHidden, 'rebadge'],
        [syncHidden, 'sync'],
      ] as const) {
        const detail = await runDetail(request, runIdOf(run))
        expect(stepOf(detail, step)).toMatchObject({
          status: 'failed',
          error: 'Resource not found',
        })
        expect(JSON.stringify(detail)).not.toMatch(/unique|constraint|duplicate|failed to update/i)
      }

      // AND: nobody was enrolled or rebadged
      expect(await payDeskStaffRows(executeQuery)).toEqual([
        { name: 'Margaux Lefèvre', badge: 'B-1042' },
        { name: 'Hugo Benali', badge: 'B-2077' },
        { name: 'Léna Garnier', badge: 'B-3310' },
      ])

      // WHEN (control): Inès, an admin, opens the batch rebadge and the hidden enrolment
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      const rebadgeAsOperator = await runDetail(request, runIdOf(rebadgeHidden))
      const enrolAsOperator = await runDetail(request, runIdOf(enrolHidden))

      // THEN (control): the operator's history keeps each item's own failure
      expect(stepOf(rebadgeAsOperator, 'rebadge')?.error).toContain(
        'Failed to update record 101 in employees'
      )
      expect(stepOf(enrolAsOperator, 'enrol')?.error ?? '').toMatch(/unique/i)
    }
  )

  // A hand-started `loop/each` whose item writes a value another row holds answers its starter
  // the refusal any refused write gets (`-034`, `-039`): in the item's own step, in the loop's
  // error and in its `results`.
  test(
    "APP-AUTOMATION-ACTION-RECORD-AUTHORITY-041: a manual loop whose item collides with a value another row holds tells its starter Resource not found in the loop's error and its results, as the item's own step does, whether the loop stops or goes past the item, and the operator keeps the reason",
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the pay desk with Margaux (north) and Hugo (south, hidden from
      // members), two enrolment loops — one stopping at a failed item, one
      // going past it — and Nadia, a member who may add staff
      await startServerWithSchema({
        ...payDeskWritesApp,
        automations: [
          enrolEach('enrol-each', 'Enrol each', false),
          enrolEach('enrol-each-past-failures', 'Enrol each, past failures', true),
        ],
      } as never)
      await executeQuery(PAY_DESK_ROWS)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: she enrols Inès Okafor with Hugo's badge, through the loop that stops
      const stopping = await startPayDeskRun(request, 'enrol-each', {
        items: [newcomer('B-2077')],
      })

      // THEN: the run fails with Resource not found
      expect({ status: stopping.status, error: stopping.error }).toEqual({
        status: 'failed',
        error: 'Resource not found',
      })

      // WHEN: she enrols Léna Garnier with a free badge, then Inès with Hugo's,
      // through the loop that goes past a failed item
      const goingPast = await startPayDeskRun(request, 'enrol-each-past-failures', {
        items: [{ name: 'Léna Garnier', badge: 'B-3310', studio: 'north' }, newcomer('B-2077')],
      })

      // THEN (control): the loop went on — Léna is enrolled, Inès is not
      expect(goingPast.status).not.toBe('failed')
      expect(await payDeskStaffRows(executeQuery)).toEqual([
        { name: 'Margaux Lefèvre', badge: 'B-1042' },
        { name: 'Hugo Benali', badge: 'B-2077' },
        { name: 'Léna Garnier', badge: 'B-3310' },
      ])

      // AND: each run's detail, read as the member who started it, says
      // Resource not found and nothing of the reason — the loop's error and
      // its results included
      const stoppingDetail = await runDetail(request, runIdOf(stopping))
      expect(stepOf(stoppingDetail, 'enrolEach')).toMatchObject({
        status: 'failed',
        error: 'Resource not found',
      })
      const goingPastDetail = await runDetail(request, runIdOf(goingPast))
      expect(stepOf(goingPastDetail, 'enrolEach')?.output).toMatchObject({
        results: [expect.anything(), { error: 'Resource not found' }],
      })
      for (const detail of [stoppingDetail, goingPastDetail]) {
        expect(JSON.stringify(detail)).not.toMatch(/unique|constraint|duplicate|failed to create/i)
      }

      // WHEN (control): Inès, an admin, opens the run that stopped
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      const asOperator = await runDetail(request, runIdOf(stopping))

      // THEN (control): the operator's history keeps the reason the database gave
      expect(JSON.stringify(stepOf(asOperator, 'enrolEach'))).toMatch(/unique/i)
    }
  )
})

/**
 * A workshop's quote review (`-046`): the quotes are listed in
 * `auth.scopeTables` and the viewer role reads no field of a quote by the
 * built-in defaults, so a viewer reads only the quotes a grant admits him. A
 * webhook — a run nobody started — lists every quote with the engine's
 * authority, then waits on the sign-off of Lucas, granted one quote, or Nina,
 * granted none (`-046`). Another has the quote clerk, an agent declared with
 * the viewer role, tally the quotes before the same sign-off (`-047`): the
 * clerk reads no field of a quote, yet counts and names them.
 */
const quoteReviewAutomationApp = {
  name: 'quote-review',
  auth: {
    ...authConfig,
    roles: [
      { name: 'viewer', label: 'Viewer' },
      { name: 'accounting-read', level: 15 },
    ],
    scopeTables: ['quotes'],
  },
  tables: [
    {
      id: 30,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'amount', type: 'decimal' as const },
      ],
      permissions: {
        read: ['admin', 'member', 'viewer'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin'],
      },
    },
  ],
  automations: [
    {
      name: 'quote-review',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'listQuotes',
          type: 'record' as const,
          operator: 'list' as const,
          props: { table: 'quotes' },
        },
        {
          name: 'reviewSignsOff',
          type: 'approval' as const,
          operator: 'request' as const,
          props: {
            approvers: ['lucas@atelier-nord.example', 'nina@atelier-nord.example'],
            message: 'Sign off the quote review?',
            timeout: '72h',
            onTimeout: 'reject',
          },
        },
      ],
    },
    {
      name: 'quote-tally',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'tally',
          type: 'ai' as const,
          operator: 'agent' as const,
          props: { agent: 'quote-clerk', task: 'Prepare the quote tally' },
        },
        {
          name: 'tallySignsOff',
          type: 'approval' as const,
          operator: 'request' as const,
          props: {
            approvers: ['lucas@atelier-nord.example', 'nina@atelier-nord.example'],
            message: 'Sign off the quote tally?',
            timeout: '72h',
            onTimeout: 'reject',
          },
        },
      ],
    },
  ],
  agents: [
    {
      name: 'quote-clerk',
      role: 'viewer',
      systemPrompt: 'You keep the tally of the workshop quotes.',
    },
  ],
}

/** Lucas Roux, a viewer the quote grant names, and Nina Petit, a viewer holding none. */
const QUOTE_REVIEWERS = {
  lucas: { email: 'lucas@atelier-nord.example', password: 'LucasNord1234!', name: 'Lucas Roux' },
  nina: { email: 'nina@atelier-nord.example', password: 'NinaNord1234!', name: 'Nina Petit' },
} as const

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-AUTHORITY: a run read by its approver, on a scope table', () => {
  // The reach behind a run's steps asks a reader's row-level rules and the rows her records list
  // admits.
  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-046: an approver of a run nobody started reads no output of a record step that read rows her records list does not admit, whether a grant admits her some rows or none',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: three quotes, Lucas granted DV-2026-0142 alone, Nina granted none
      await startServerWithSchema(quoteReviewAutomationApp as never)
      await createAuthenticatedViewer(QUOTE_REVIEWERS.nina)
      const lucas = await createAuthenticatedViewer(QUOTE_REVIEWERS.lucas)
      await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
      const ids: string[] = []
      for (const [reference, amount] of [
        ['DV-2026-0142', 18_450],
        ['DV-2026-0072', 9800],
        ['DV-2026-0081', 12_300],
      ] as const) {
        const quote = await request.post('/api/tables/quotes/records', {
          data: { fields: { reference, amount } },
        })
        expect(quote.status(), await quote.text()).toBe(201)
        ids.push(String(((await quote.json()) as { readonly id: string | number }).id))
      }
      const grant = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: lucas.user.id,
            table_slug: 'quotes',
            record_ids: [ids[0]],
            role: 'accounting-read',
          },
        },
      })
      expect(grant.status(), await grant.text()).toBe(201)

      // AND: the webhook lists every quote and waits on their sign-off
      const started = (await (
        await request.post('/api/automations/quote-review/webhook', { data: {} })
      ).json()) as { readonly id?: string; readonly runId?: string }
      const runId = (started.id ?? started.runId) as string
      expect(runId).toBeTruthy()

      // AND (control): the admin reads all three quotes in the step's output
      const adminRun = await runDetail(request, runId)
      const adminOutput = JSON.stringify(stepOf(adminRun, 'listQuotes')?.output)
      for (const reference of ['DV-2026-0142', 'DV-2026-0072', 'DV-2026-0081']) {
        expect(adminOutput).toContain(reference)
      }

      // WHEN: Lucas opens the run he is asked to sign off
      await signIn(QUOTE_REVIEWERS.lucas)
      const lucasQuotes = await request.get('/api/tables/quotes/records')
      const lucasRun = await runDetail(request, runId)

      // THEN (control): his records list holds DV-2026-0142 alone, and he is
      // shown the run and its step
      const listed = JSON.stringify(await lucasQuotes.json())
      expect(listed).toContain('DV-2026-0142')
      expect(listed).not.toContain('DV-2026-0072')
      expect(stepOf(lucasRun, 'listQuotes')).toBeDefined()

      // AND: no quote his list does not admit reaches him through the run
      expect(JSON.stringify(lucasRun)).not.toContain('DV-2026-0072')
      expect(JSON.stringify(lucasRun)).not.toContain('DV-2026-0081')

      // WHEN: Nina, whose records API answers the quotes as a table that does
      // not exist, opens the same run
      await signIn(QUOTE_REVIEWERS.nina)
      expect((await request.get('/api/tables/quotes/records')).status()).toBe(404)
      const ninaRun = await request.get(`/api/automations/runs/${runId}`)

      // THEN: no quote reaches her through the run
      const ninaBody = await ninaRun.text()
      for (const reference of ['DV-2026-0142', 'DV-2026-0072', 'DV-2026-0081']) {
        expect(ninaBody).not.toContain(reference)
      }
    }
  )
})

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-AUTHORITY: an agent step read by its approver, on a scope table', () => {
  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-047: an approver reads no output of an agent step whose agent reads a table her records list admits her no row of, even when the agent reads none of its fields',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
      ai,
    }) => {
      // GIVEN: two quotes, Nina — a viewer holding no grant — and the clerk's
      // tally, which names the quotes it counted
      await ai.seedResponse(
        'quote tally',
        'Quote tally: 2 quotes on file, DV-2026-0072 the oldest.'
      )
      await startServerWithSchema(quoteReviewAutomationApp as never)
      await createAuthenticatedViewer(QUOTE_REVIEWERS.nina)
      await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
      for (const reference of ['DV-2026-0142', 'DV-2026-0072']) {
        const quote = await request.post('/api/tables/quotes/records', {
          data: { fields: { reference, amount: 1000 } },
        })
        expect(quote.status(), await quote.text()).toBe(201)
      }

      // AND: the webhook has the clerk tally the quotes, then waits on her sign-off
      const started = (await (
        await request.post('/api/automations/quote-tally/webhook', { data: {} })
      ).json()) as { readonly id?: string; readonly runId?: string }
      const runId = (started.id ?? started.runId) as string
      expect(runId).toBeTruthy()

      // AND (control): the admin reads the tally in the step's output
      const adminRun = await runDetail(request, runId)
      expect(JSON.stringify(stepOf(adminRun, 'tally')?.output)).toContain('2 quotes on file')

      // WHEN: Nina, whose records API answers the quotes as a table that does
      // not exist, opens the run she is asked to sign off
      await signIn(QUOTE_REVIEWERS.nina)
      expect((await request.get('/api/tables/quotes/records')).status()).toBe(404)
      const ninaRun = await request.get(`/api/automations/runs/${runId}`)

      // THEN: the tally does not reach her — neither the count nor the quote it names
      const ninaBody = await ninaRun.text()
      expect(ninaBody).not.toContain('2 quotes on file')
      expect(ninaBody).not.toContain('DV-2026-0072')
    }
  )
})

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-AUTHORITY: a retried manual run shows its starter each attempt as it shows the run', () => {
  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-048: a manual run retried after its write collides with a value another row holds shows its starter each attempt with the same error the run shows, never the database reason, while an admin keeps the reason',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the pay desk, whose rebadge by name is tried twice before it fails,
      // and Nadia, a member who may start it
      await startServerWithSchema({
        ...payDeskWritesApp,
        automations: [
          {
            ...payDeskAutomation('rebadge-twice', 'Rebadge, tried twice', {
              name: 'rebadge',
              type: 'record',
              operator: 'update',
              props: {
                table: 'employees',
                filter: whereSent('name', 'contains', 'name'),
                data: { badge: '{{trigger.data.badge}}' },
              },
            }),
            retry: { maxAttempts: 2 },
          },
        ],
      } as never)
      await executeQuery(PAY_DESK_ROWS)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: she gives Margaux the badge Hugo already holds
      const run = await startPayDeskRun(request, 'rebadge-twice', {
        name: 'Lefèvre',
        badge: 'B-2077',
      })

      // THEN (control): the run fails with the error a starter is shown
      expect({ status: run.status, error: run.error }).toMatchObject({
        error: 'Resource not found',
      })

      // AND: reading the run, she sees both attempts, each with that same error and
      // nothing of the database's reason
      const detail = (await runDetail(request, runIdOf(run))) as unknown as {
        readonly attempts?: ReadonlyArray<{ readonly error?: string }>
      }
      expect(detail.attempts).toHaveLength(2)
      for (const attempt of detail.attempts ?? []) {
        expect(attempt.error).toBe('Resource not found')
      }
      expect(JSON.stringify(detail)).not.toMatch(/unique|constraint|duplicate|failed to update/i)

      // WHEN (control): an admin reads the same run
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      const asOperator = (await runDetail(request, runIdOf(run))) as unknown as {
        readonly attempts?: ReadonlyArray<{ readonly error?: string }>
      }

      // THEN (control): she keeps the write's own reason on each attempt
      expect(asOperator.attempts?.[0]?.error).toContain('Failed to update record 101 in employees')
    }
  )
})

// ── What starting a retried run answers (APP-AUTOMATION-ACTION-RECORD-AUTHORITY-049..050)
//
// The answer to a run started by hand carries the run's output, and a step that
// ran under a retry policy records its attempts there. The run detail already
// shows the starter each attempt as it shows the step; the answer she gets when
// she starts the run says the same.

/** Give Margaux, or whoever's name holds the sent name, the sent badge. */
const rebadgeStep = (name: string) => ({
  name,
  type: 'record',
  operator: 'update',
  props: {
    table: 'employees',
    filter: whereSent('name', 'contains', 'name'),
    data: { badge: '{{trigger.data.badge}}' },
  },
})

/**
 * The pay desk with three ways to rebadge, each write tried twice: one that
 * stops at the refusal, one that goes past it, and one a refusal leaves a
 * second step to replay. The staff page draws a button for the first.
 */
const payDeskRetriesApp = {
  ...payDeskWritesApp,
  automations: [
    {
      ...payDeskAutomation('rebadge-twice', 'Rebadge, tried twice', rebadgeStep('rebadge')),
      retry: { maxAttempts: 2 },
    },
    {
      ...payDeskAutomation('rebadge-or-go-on', 'Rebadge, or go on', {
        ...rebadgeStep('rebadge'),
        continueOnError: true,
      }),
      retry: { maxAttempts: 2 },
    },
    {
      ...payDeskAutomation('rebadge-then-check', 'Rebadge, then check', rebadgeStep('rebadge')),
      actions: [rebadgeStep('rebadge'), rebadgeStep('check')],
      retry: { maxAttempts: 2 },
    },
  ],
  pages: [
    {
      name: 'staff',
      path: '/staff',
      access: 'authenticated',
      components: [
        {
          type: 'button',
          content: 'Rebadge',
          action: { type: 'automation', name: 'rebadge-twice', await: true },
        },
      ],
    },
  ],
}

/** The attempts a retried step recorded, as an answer or a run detail lists them. */
type Attempts = { readonly attempts?: ReadonlyArray<{ readonly error?: string }> }

/** What starting a run answers: its id, its error and what its steps recorded. */
type StartedRun = {
  readonly id: string
  readonly status: string
  readonly error?: string
  readonly output?: Attempts
}

/** The error of each attempt `listed` holds, in order. */
const attemptErrors = (listed: Attempts | undefined): ReadonlyArray<string | undefined> =>
  (listed?.attempts ?? []).map((attempt) => attempt.error)

/** The error of each attempt a run's detail shows the signed-in caller, in order. */
const attemptErrorsInDetail = async (request: APIRequestContext, runId: string) =>
  attemptErrors((await runDetail(request, runId)) as unknown as Attempts)

/** Margaux asked to take the badge Hugo already holds. */
const TAKEN_BADGE = { name: 'Lefèvre', badge: 'B-2077' }

/** The error of each of two attempts as the run's starter is shown them. */
const BOTH_ATTEMPTS_SHAPED = ['Resource not found', 'Resource not found']

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-AUTHORITY: starting a retried run answers its starter as the run detail does', () => {
  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-049: a retried run started by hand, from the trigger, a page press or a replay, shows its starter the same error for each attempt, in the run detail and in the answer of the trigger and the replay, whether the run stops or goes on, while an admin reads the reason',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the pay desk whose rebadges are each tried twice, and Nadia, a
      // member who may start them
      await startServerWithSchema(payDeskRetriesApp as never)
      await executeQuery(PAY_DESK_ROWS)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      /** Post to an automation route, and read the run it answers. */
      const start = async (path: string, data: Record<string, unknown>): Promise<StartedRun> => {
        const response = await request.post(`/api/automations/${path}`, { data })
        expect(response.status(), await response.text()).toBe(200)
        return (await response.json()) as StartedRun
      }

      // WHEN: she gives Margaux the badge Hugo already holds, through the
      // trigger, by pressing the staff page's button, through the rebadge that
      // goes on past a refusal, and by replaying the run whose check never ran
      const triggered = await start('rebadge-twice/trigger', TAKEN_BADGE)
      const pressed = await start('rebadge-twice/form-action', { inputData: TAKEN_BADGE })
      const wentOn = await start('rebadge-or-go-on/trigger', TAKEN_BADGE)
      const stopped = await start('rebadge-then-check/trigger', TAKEN_BADGE)
      const replayed = await start(`rebadge-then-check/runs/${stopped.id}/replay`, {})
      const answers = { triggered, pressed, wentOn, replayed }

      // THEN (control): the run stopped with the error a starter is shown
      expect(triggered).toMatchObject({ status: 'failed', error: 'Resource not found' })

      // AND (control): each run's detail shows her both attempts with that error
      for (const [road, run] of Object.entries(answers)) {
        expect(await attemptErrorsInDetail(request, run.id), road).toEqual(BOTH_ATTEMPTS_SHAPED)
      }

      // AND: the trigger and the replay list both attempts the same way
      expect({
        triggered: attemptErrors(triggered.output),
        wentOn: attemptErrors(wentOn.output),
        replayed: attemptErrors(replayed.output),
      }).toEqual({
        triggered: BOTH_ATTEMPTS_SHAPED,
        wentOn: BOTH_ATTEMPTS_SHAPED,
        replayed: BOTH_ATTEMPTS_SHAPED,
      })

      // AND: no answer carries the reason anywhere
      expect(JSON.stringify(answers)).not.toMatch(/unique|constraint|duplicate|failed to update/i)

      // WHEN (control): Inès, an admin, starts the same rebadge
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      const asOperator = await start('rebadge-twice/trigger', TAKEN_BADGE)

      // THEN (control): her answer keeps the write's own reason on each attempt
      expect(asOperator.output?.attempts).toHaveLength(2)
      for (const error of attemptErrors(asOperator.output)) {
        expect(error).toContain('Failed to update record 101 in employees')
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-AUTHORITY-050: a retried run a member starts through an automation MCP tool answers her AI client each attempt with the error the run detail shows her, while an admin key reads the reason',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
    }) => {
      // GIVEN: the pay desk with the MCP server on, an admin's key, and the key
      // of Nadia, a member who may start the rebadge
      await startServerWithSchema({ ...payDeskRetriesApp, auth: MCP_AUTH } as never, {
        env: { MCP_ENABLED: 'true' },
      })
      await executeQuery(PAY_DESK_ROWS)
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      const inesKey = await createApiKey({ name: 'mcp-ines' })
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })
      const nadiaKey = await createApiKey({ name: 'mcp-nadia' })

      /** Start the rebadge with `key` over MCP, and read the run the tool answers. */
      const callRebadge = async (key: string): Promise<StartedRun> => {
        await mcpClient.connect('http', asApiKey(key))
        const result = await mcpClient.callTool('pay-desk_automation_rebadge-twice', TAKEN_BADGE)
        return JSON.parse(result.content?.[0]?.text ?? '{}') as StartedRun
      }

      // WHEN: her AI client gives Margaux the badge Hugo already holds
      const viaMcp = await callRebadge(nadiaKey.key)

      // THEN (control): the tool answers the error a starter is shown, and the
      // run's detail shows her both attempts with it
      expect(viaMcp).toMatchObject({ status: 'failed', error: 'Resource not found' })
      expect(await attemptErrorsInDetail(request, viaMcp.id)).toEqual(BOTH_ATTEMPTS_SHAPED)

      // AND: the tool's answer lists both attempts the same way, and carries the
      // reason nowhere
      expect(attemptErrors(viaMcp.output)).toEqual(BOTH_ATTEMPTS_SHAPED)
      expect(JSON.stringify(viaMcp)).not.toMatch(/unique|constraint|duplicate|failed to update/i)

      // WHEN (control): the admin's AI client starts the same rebadge
      const asOperator = await callRebadge(inesKey.key)

      // THEN (control): its answer keeps the write's own reason on each attempt
      expect(asOperator.output?.attempts).toHaveLength(2)
      for (const error of attemptErrors(asOperator.output)) {
        expect(error).toContain('Failed to update record 101 in employees')
      }
    }
  )
})
