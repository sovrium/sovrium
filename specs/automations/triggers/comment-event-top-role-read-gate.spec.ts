/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the comment-event read-permission gate — top custom role parity
 *
 * Source: docs/user-stories/as-developer/automations/triggers/comment-event-top-role-read-gate.md
 * User Story: US-AUTOMATIONS-TRIGGERS-COMMENT-EVENT-TOP-ROLE-READ-GATE
 * Decision: DEC-044 in docs/user-stories/decisions.md
 *
 * The `respectReadPermissions: true` comment-trigger gate (`passesReadPermissionGate` in
 * `src/application/use-cases/automations/trigger-comment-event.ts`) decides with
 * `isAdminEquivalent(userRole, app)`, as the records API's row-level guard does. An app's
 * RESOLVED TOP custom role (e.g. `engineer`, level 80) reads every row there, so a comment its
 * holder posts on a scoped record fires the trigger.
 *
 * `fired_log` (populated by a `respectReadPermissions: true` automation) is the
 * fire/suppress oracle — 1 row = fired, 0 rows = suppressed.
 */

// App where `engineer` (level 80) is the STRICTLY-highest custom role → the
// engineer is admin-equivalent and its comment automation must FIRE.
const engineerTopAuth = {
  strategies: [{ type: 'emailAndPassword' as const }],
  roles: [
    { name: 'engineer', level: 80 },
    { name: 'customer-admin', level: 40 },
    { name: 'customer-member', level: 20 },
  ],
  scopeTables: ['clients'],
}

// App where `superadmin` (level 90) is the top role → `engineer` is NOT the
// resolved top, so its comment automation stays subject to the read gate
// (suppressed with no assignment). Guard-rail: the bypass is granted to the
// RESOLVED TOP role only.
const superadminTopAuth = {
  strategies: [{ type: 'emailAndPassword' as const }],
  roles: [
    { name: 'superadmin', level: 90 },
    { name: 'engineer', level: 80 },
    { name: 'customer-member', level: 20 },
  ],
  scopeTables: ['clients'],
}

const clientsTable = {
  name: 'clients',
  primaryKey: { type: 'text' as const, field: 'id' as const },
  fields: [{ name: 'name', type: 'single-line-text' as const }],
}

// Row-level-scoped tickets: read is filtered by client assignment, and `comment`
// is `authenticated`. Every comment route also applies the record's row-level
// read rule, so a signed-in user who cannot READ a ticket cannot comment on it
// either: the POST answers 404, exactly as for a ticket that does not exist.
// The trigger's respectReadPermissions gate decides whether the automation
// fires for the comments that are written.
const ticketsTable = {
  name: 'tickets',
  primaryKey: { type: 'text' as const, field: 'id' as const },
  fields: [
    { name: 'title', type: 'single-line-text' as const },
    { name: 'client_id', type: 'single-line-text' as const },
  ],
  permissions: {
    read: 'authenticated' as const,
    comment: 'authenticated' as const,
  },
  rowLevelPermissions: {
    read: {
      when: {
        field: 'client_id',
        operator: 'in' as const,
        value: '$currentUser.assignments.clients',
      },
    },
  },
}

const firedLogTable = {
  name: 'fired_log',
  fields: [{ name: 'comment_id', type: 'single-line-text' as const }],
}

const logFiredAutomation = {
  name: 'log-fired',
  trigger: {
    type: 'comment' as const,
    table: 'tickets',
    when: 'created' as const,
    respectReadPermissions: true,
  },
  actions: [
    {
      name: 'log',
      type: 'record' as const,
      operator: 'create' as const,
      props: {
        table: 'fired_log',
        data: { comment_id: '{{trigger.comment.id}}' },
      },
    },
  ],
}

test.describe('US-AUTOMATIONS-TRIGGERS-COMMENT-EVENT-TOP-ROLE-READ-GATE: Top custom role parity in the comment-event read gate', () => {
  test(
    'APP-AUTOMATION-TRIGGER-COMMENT-TOP-ROLE-001: a respectReadPermissions comment automation FIRES for the resolved TOP custom role with no assignment',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedEngineer }) => {
      // GIVEN: an app where `engineer` is the strictly-highest custom role, a
      // row-level-scoped tickets table, and a respectReadPermissions automation.
      await startServerWithSchema({
        name: 'comment-top-role-app',
        auth: engineerTopAuth,
        tables: [clientsTable, ticketsTable, firedLogTable],
        automations: [logFiredAutomation],
      } as never)

      // An engineer-session-role user (the resolved TOP role), NO user_access.
      const { user } = await createAuthenticatedEngineer({
        email: 'engineer@example.com',
        password: 'SecurePass123!',
        name: 'Engineer',
      })

      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme')",
        "INSERT INTO tickets (id, title, client_id) VALUES ('t1', 'X', 'c1')",
      ])

      // WHEN: the engineer comments on ticket t1 (comment gate = authenticated → allowed)
      await request.post('/api/tables/tickets/records/t1/comments', {
        data: { body: 'from the engineer', authorId: user.id },
      })

      // THEN: the automation FIRES — the top custom role is admin-equivalent and
      // bypasses the read gate (parity with the built-in admin + the records API).
      const log = await request.get('/api/tables/fired_log/records')
      expect((await log.json()).records).toHaveLength(1)
    }
  )

  // It runs an A/B inside ONE app, on the SAME role, differing only in whether the author can
  // read the record: an assigned engineer must FIRE (proving the automation is live and reachable
  // in this app) and an unassigned one must not. An empty `fired_log` alone would equally be the
  // result of a rejected comment POST, an automation that never registered or a trigger that does
  // not match the table; the pairing is what turns the absence into evidence. It also holds the
  // other direction: the bypass belongs to the resolved top role, never to every custom role.
  test(
    'APP-AUTOMATION-TRIGGER-COMMENT-TOP-ROLE-002: a custom role that is NOT the resolved top role gets no bypass — unassigned, its comment answers 404 and the automation does not fire',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedEngineer }) => {
      // GIVEN: an app where `superadmin` is the top role, so `engineer` is NOT
      // admin-equivalent and stays subject to the read gate.
      await startServerWithSchema({
        name: 'comment-non-top-app',
        auth: superadminTopAuth,
        tables: [clientsTable, ticketsTable, firedLogTable],
        automations: [logFiredAutomation],
      } as never)

      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme')",
        "INSERT INTO tickets (id, title, client_id) VALUES ('t1', 'X', 'c1')",
      ])

      const firedCount = async () =>
        ((await (await request.get('/api/tables/fired_log/records')).json()).records as unknown[])
          .length

      // CONTROL: an engineer WITH the client assignment can read ticket t1, so
      // the gate lets the automation through. This proves the automation is
      // registered, the trigger matches, and `fired_log` is writable in this
      // app — everything the assertion below needs in order to mean anything.
      const { user: assigned } = await createAuthenticatedEngineer({
        email: 'assigned-engineer@example.com',
        password: 'SecurePass123!',
        name: 'Assigned Engineer',
      })
      await executeQuery(
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${assigned.id}', 'clients', ARRAY['c1'], 'engineer')`
      )
      const assignedComment = await request.post('/api/tables/tickets/records/t1/comments', {
        data: { body: 'from an assigned engineer', authorId: assigned.id },
      })
      expect(assignedComment.status()).toBe(201)
      await expect.poll(firedCount, { timeout: 5000 }).toBe(1)

      // WHEN: an engineer with NO client assignment — same role, same ticket,
      // same automation — comments on t1.
      const { user: unassigned } = await createAuthenticatedEngineer({
        email: 'unassigned-engineer@example.com',
        password: 'SecurePass123!',
        name: 'Unassigned Engineer',
      })
      const unassignedComment = await request.post('/api/tables/tickets/records/t1/comments', {
        data: { body: 'from a non-top engineer', authorId: unassigned.id },
      })

      // THEN: the comment route applies the ticket's row-level read rule, and
      // the non-top engineer gets no bypass of it: the ticket is hidden from
      // them, so the POST answers 404 as for a ticket that does not exist. A
      // bypass granted to every custom role, rather than to the resolved top
      // one, would answer 201 here and fire the automation a second time.
      expect(unassignedComment.status()).toBe(404)

      // AND: nothing was written, so the count stays at the control's 1.
      await expect.poll(firedCount, { timeout: 5000 }).toBe(1)
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ==========================================================================
  test(
    'APP-AUTOMATION-TRIGGER-COMMENT-TOP-ROLE-REGRESSION: the comment-event read gate bypasses for the resolved top custom role while non-top roles stay gated',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedEngineer }) => {
      await test.step('APP-AUTOMATION-TRIGGER-COMMENT-TOP-ROLE-001: automation fires for the top role', async () => {
        await startServerWithSchema({
          name: 'comment-top-role-app',
          auth: engineerTopAuth,
          tables: [clientsTable, ticketsTable, firedLogTable],
          automations: [logFiredAutomation],
        } as never)
        const { user } = await createAuthenticatedEngineer({
          email: 'engineer@example.com',
          password: 'SecurePass123!',
          name: 'Engineer',
        })
        await executeQuery([
          "INSERT INTO clients (id, name) VALUES ('c1', 'Acme')",
          "INSERT INTO tickets (id, title, client_id) VALUES ('t1', 'X', 'c1')",
        ])
        await request.post('/api/tables/tickets/records/t1/comments', {
          data: { body: 'from the engineer', authorId: user.id },
        })
        expect(
          (await (await request.get('/api/tables/fired_log/records')).json()).records
        ).toHaveLength(1)
      })

      await test.step('APP-AUTOMATION-TRIGGER-COMMENT-TOP-ROLE-002: a non-top engineer gets no bypass — unassigned, the comment answers 404 and nothing fires', async () => {
        await startServerWithSchema({
          name: 'comment-non-top-app',
          auth: superadminTopAuth,
          tables: [clientsTable, ticketsTable, firedLogTable],
          automations: [logFiredAutomation],
        } as never)
        // The two steps boot two DIFFERENT apps but share ONE per-test database
        // (`startServerWithSchema` clones the template once per TEST, not per boot). Step 1's
        // rows would otherwise collide on `clients_pkey` and carry its `fired_log` row into this
        // step's counts. Step 2 needs a clean slate, so it makes one.
        await executeQuery([
          'DELETE FROM fired_log',
          'DELETE FROM tickets',
          'DELETE FROM clients',
          "INSERT INTO clients (id, name) VALUES ('c1', 'Acme')",
          "INSERT INTO tickets (id, title, client_id) VALUES ('t1', 'X', 'c1')",
        ])
        const firedCount = async () =>
          ((await (await request.get('/api/tables/fired_log/records')).json()).records as unknown[])
            .length

        // Same A/B as the @spec: an assigned engineer proves the automation is
        // reachable in this app, so the unassigned engineer's absence is the
        // gate's doing rather than a dead trigger.
        const { user: assigned } = await createAuthenticatedEngineer({
          email: 'assigned-engineer@example.com',
          password: 'SecurePass123!',
          name: 'Assigned Engineer',
        })
        await executeQuery(
          `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${assigned.id}', 'clients', ARRAY['c1'], 'engineer')`
        )
        expect(
          (
            await request.post('/api/tables/tickets/records/t1/comments', {
              data: { body: 'from an assigned engineer', authorId: assigned.id },
            })
          ).status()
        ).toBe(201)
        await expect.poll(firedCount, { timeout: 5000 }).toBe(1)

        const { user: unassigned } = await createAuthenticatedEngineer({
          email: 'unassigned-engineer@example.com',
          password: 'SecurePass123!',
          name: 'Unassigned Engineer',
        })
        expect(
          (
            await request.post('/api/tables/tickets/records/t1/comments', {
              data: { body: 'from a non-top engineer', authorId: unassigned.id },
            })
          ).status()
        ).toBe(404)
        await expect.poll(firedCount, { timeout: 5000 }).toBe(1)
      })
    }
  )
})
