/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect, userAccessInsert } from '@/specs/fixtures'

/**
 * E2E Tests for Row-Level Permissions — top custom role bypass
 *
 * Source: docs/user-stories/as-developer/tables/permissions/row-level-top-role-bypass.md
 * User Story: US-TABLES-PERMISSIONS-ROW-LEVEL-TOP-ROLE-BYPASS
 * Decision: DEC-042 in docs/user-stories/decisions.md
 *
 * An app's RESOLVED TOP custom role must bypass row-level scoping exactly like
 * the built-in `admin` — it is admin-EQUIVALENT (`isAdminEquivalent`). The records API, MCP and the
 * session all judge it so.
 *
 * `createAuthenticatedEngineer` is the purpose-built fixture: it authenticates a
 * user whose SESSION role is the custom `engineer` role. Whether `engineer`
 * bypasses depends entirely on whether the app config resolves it to the TOP
 * role — the two tests below differ ONLY in that.
 */

// App where `engineer` (level 80) is the STRICTLY-highest custom role, so
// `resolveAdminRole` -> 'engineer' and `isAdminEquivalent('engineer', app)` is
// true: the engineer must bypass row-level scoping.
const engineerTopAuth = {
  strategies: [{ type: 'emailAndPassword' as const }],
  roles: [
    { name: 'engineer', level: 80 },
    { name: 'customer-admin', level: 40 },
    { name: 'customer-member', level: 20 },
  ],
  scopeTables: ['clients'],
}

// App where `superadmin` (level 90) is the top role, so `engineer` (level 80) is
// NOT the resolved top and `isAdminEquivalent('engineer', app)` is false: the
// engineer must STAY row-level scoped. The bypass belongs to the resolved TOP role only, not to any
// high-level custom role.
const superadminTopAuth = {
  strategies: [{ type: 'emailAndPassword' as const }],
  roles: [
    { name: 'superadmin', level: 90 },
    { name: 'engineer', level: 80 },
    { name: 'customer-member', level: 20 },
  ],
  scopeTables: ['clients'],
}

const ticketsTable = {
  name: 'tickets',
  // Tests insert string IDs; declare a TEXT primary key (matches the sibling
  // row-level-permissions.spec.ts convention).
  primaryKey: { type: 'text' as const, field: 'id' as const },
  fields: [
    { name: 'title', type: 'single-line-text' as const },
    { name: 'client_id', type: 'single-line-text' as const },
  ],
  permissions: {
    // `tickets` is shared between the two apps under test, whose role sets are
    // DISJOINT above the intersection {engineer, customer-member}. The
    // table-level read gate may only reference roles declared by EVERY app that
    // mounts it (AppSchema rejects references to undefined roles), so we list
    // the common roles only — `engineer` (the session role exercised in both
    // tests) plus `customer-member`. Matches the sibling row-level-permissions
    // spec convention where `permissions.read` is a subset of declared roles.
    read: ['engineer', 'customer-member'] as readonly string[],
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

/**
 * APP-TABLES-ROW-LEVEL-TOP-ROLE-003 — the mcp-server template's knowledge
 * base: one custom role, `editor` at level 40, beside the built-in roles. A
 * custom role stands in for the built-in admin only when its level reaches the
 * admin's own (80), so `editor` is held to the row rule and to the field rule,
 * and does not reach the operator console.
 */
const teamKbApp = {
  name: 'team-kb',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }] as const,
    roles: [{ name: 'editor', level: 40 }],
  },
  tables: [
    {
      id: 1,
      name: 'documents',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'status', type: 'single-select' as const, options: ['draft', 'published'] },
        { id: 3, name: 'reviewer_notes', type: 'long-text' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin', 'editor'],
        fields: [{ field: 'reviewer_notes', read: ['admin'], write: ['admin'] }],
      },
      rowLevelPermissions: {
        read: { when: { field: 'status', operator: 'eq' as const, value: 'published' } },
      },
    },
  ],
}

const TEAM_KB_ROWS = [
  `INSERT INTO documents (title, status, reviewer_notes) VALUES
    ('Rotate the database credentials', 'published', 'Checked against the March rotation.'),
    ('Onboarding checklist', 'published', 'Add the VPN step.'),
    ('Choosing an MCP transport', 'draft', 'Not ready: benchmarks missing.')`,
]

/** Sign in a user whose role is set to `editor` in the auth table. */
async function signInAsEditor(
  createAuthenticatedUser: (data?: {
    email?: string
    password?: string
    name?: string
  }) => Promise<{ user: { id: string } }>,
  executeQuery: (sql: string, params?: unknown[]) => Promise<unknown>,
  signIn: (data: { email: string; password: string }) => Promise<unknown>
): Promise<void> {
  const email = 'marco.bianchi@teamkb.example'
  const password = 'TeamKb-Demo-Password-2026'
  const { user } = await createAuthenticatedUser({ email, password, name: 'Marco Bianchi' })
  await executeQuery(`UPDATE auth.user SET role = 'editor' WHERE id = $1`, [user.id])
  await signIn({ email, password })
}

test.describe('US-TABLES-PERMISSIONS-ROW-LEVEL-TOP-ROLE-BYPASS: Top custom role bypasses row-level scoping', () => {
  test(
    'APP-TABLES-ROW-LEVEL-TOP-ROLE-001: the resolved TOP custom role bypasses row-level predicates (reads all rows) with no user_access',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedEngineer }) => {
      // GIVEN: an app where `engineer` is the strictly-highest custom role, and a
      // row-level-scoped tickets table.
      await startServerWithSchema({
        name: 'rl-top-role-app',
        auth: engineerTopAuth,
        tables: [
          { name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] },
          ticketsTable,
        ],
      } as never)

      // An engineer-session-role user (the resolved TOP role) with NO user_access.
      await createAuthenticatedEngineer({
        email: 'engineer@example.com',
        password: 'SecurePass123!',
        name: 'Engineer',
      })

      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
        "INSERT INTO tickets (id, title, client_id) VALUES ('t1', 'Acme bug', 'c1'), ('t2', 'Globex bug', 'c2')",
      ])

      // WHEN: the engineer lists tickets without any assignment
      const response = await request.get('/api/tables/tickets/records')

      // THEN: ALL tickets are returned — the top custom role is admin-equivalent
      // and bypasses the predicate (parity with the built-in admin).
      expect(response.status()).toBe(200)
      const titles = (await response.json()).records.map(
        (r: { fields: { title: string } }) => r.fields.title
      )
      expect(titles).toContain('Acme bug')
      expect(titles).toContain('Globex bug')
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-TOP-ROLE-002: a custom role that is NOT the resolved top role stays row-level scoped',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedEngineer }) => {
      // GIVEN: an app where `superadmin` is the top role, so `engineer` is NOT
      // admin-equivalent and must remain scoped.
      await startServerWithSchema({
        name: 'rl-non-top-app',
        auth: superadminTopAuth,
        tables: [
          { name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] },
          ticketsTable,
        ],
      } as never)

      const { user } = await createAuthenticatedEngineer({
        email: 'engineer@example.com',
        password: 'SecurePass123!',
        name: 'Engineer',
      })

      // The engineer is assigned to client c1 only.
      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
        "INSERT INTO tickets (id, title, client_id) VALUES ('t1', 'Acme bug', 'c1'), ('t2', 'Globex bug', 'c2')",
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1'], 'engineer')`,
      ])

      // WHEN: the engineer (NOT the resolved top role here) lists tickets
      const response = await request.get('/api/tables/tickets/records')

      // THEN: only the assigned client's ticket is visible — the bypass is granted
      // to the RESOLVED TOP role only, never to any high-level custom role.
      expect(response.status()).toBe(200)
      const titles = (await response.json()).records.map(
        (r: { fields: { title: string } }) => r.fields.title
      )
      expect(titles).toContain('Acme bug')
      expect(titles).not.toContain('Globex bug')
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ==========================================================================
  eachDialect('APP-TABLES-ROW-LEVEL-TOP-ROLE-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-ROW-LEVEL-TOP-ROLE-REGRESSION: the resolved top custom role bypasses row-level scoping while non-top custom roles stay scoped',
      { tag: ['@regression', '@domain:tables'] },
      async ({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedEngineer,
        page,
        createAuthenticatedUser,
        signIn,
      }) => {
        test.setTimeout(60_000)

        await test.step('APP-TABLES-ROW-LEVEL-TOP-ROLE-001: engineer as the top role bypasses predicates', async () => {
          await startServerWithSchema(
            {
              name: 'rl-top-role-app',
              auth: engineerTopAuth,
              tables: [
                { name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] },
                ticketsTable,
              ],
            } as never,
            { databaseEngine: dialect }
          )
          await createAuthenticatedEngineer({
            email: 'engineer@example.com',
            password: 'SecurePass123!',
            name: 'Engineer',
          })
          await executeQuery([
            "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
            "INSERT INTO tickets (id, title, client_id) VALUES ('t1', 'Acme bug', 'c1'), ('t2', 'Globex bug', 'c2')",
          ])
          const titles = (
            await (await request.get('/api/tables/tickets/records')).json()
          ).records.map((r: { fields: { title: string } }) => r.fields.title)
          expect(titles).toEqual(expect.arrayContaining(['Acme bug', 'Globex bug']))
        })

        await test.step('APP-TABLES-ROW-LEVEL-TOP-ROLE-002: engineer below a superadmin top role stays scoped', async () => {
          await startServerWithSchema(
            {
              name: 'rl-non-top-app',
              auth: superadminTopAuth,
              tables: [
                { name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] },
                ticketsTable,
              ],
            } as never,
            { databaseEngine: dialect }
          )
          // The @regression test reboots the server against the SAME per-test
          // database (isolation is per-test, NOT per-startServerWithSchema call),
          // so step 1's `engineer@example.com` user and its c1/c2/t1/t2 rows still
          // exist. Use a fresh email + fresh client/ticket ids so this step
          // collides with nothing carried over from step 1.
          const { user } = await createAuthenticatedEngineer({
            email: 'engineer2@example.com',
            password: 'SecurePass123!',
            name: 'Engineer Two',
          })
          await executeQuery([
            "INSERT INTO clients (id, name) VALUES ('c3', 'Acme2'), ('c4', 'Globex2')",
            "INSERT INTO tickets (id, title, client_id) VALUES ('t3', 'Acme scoped', 'c3'), ('t4', 'Globex scoped', 'c4')",
            userAccessInsert(dialect, {
              userId: user.id,
              tableSlug: 'clients',
              recordIds: ['c3'],
              role: 'engineer',
            }),
          ])
          const titles = (
            await (await request.get('/api/tables/tickets/records')).json()
          ).records.map((r: { fields: { title: string } }) => r.fields.title)
          // engineer (NOT the resolved top role here) stays scoped to its single
          // assigned client c3 → sees only that client's ticket.
          expect(titles).toContain('Acme scoped')
          expect(titles).not.toContain('Globex scoped')
        })

        // ── Story: APP-TABLES-ROW-LEVEL-TOP-ROLE-REGRESSION-2 ──
        if (dialect === 'postgres') {
          await test.step('APP-TABLES-ROW-LEVEL-TOP-ROLE-REGRESSION-2: an editor in a knowledge base reads the published documents and nothing an admin keeps', async () => {
            await startServerWithSchema(teamKbApp, { freshDatabase: true })
            await executeQuery(TEAM_KB_ROWS)
            await signInAsEditor(createAuthenticatedUser, executeQuery, signIn)
          })

          await test.step('APP-TABLES-ROW-LEVEL-TOP-ROLE-003: the draft stays hidden from the editor', async () => {
            const { records } = (await (
              await page.request.get('/api/tables/documents/records')
            ).json()) as { records: unknown[] }
            expect(records).toHaveLength(2)
          })
        }
      }
    )
  })

  test(
    'APP-TABLES-ROW-LEVEL-TOP-ROLE-003: a lone custom role below the admin level is not admin-equivalent — row and field rules apply and the console 404s',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: a knowledge base whose only custom role is `editor`, at level 40
      await startServerWithSchema(teamKbApp)
      await executeQuery(TEAM_KB_ROWS)

      // WHEN: an editor signs in
      await signInAsEditor(createAuthenticatedUser, executeQuery, signIn)

      // THEN: they list the two published documents (positive control: they may read)
      const list = await page.request.get('/api/tables/documents/records')
      expect(list.status()).toBe(200)
      const { records } = (await list.json()) as {
        records: { fields: Record<string, unknown> }[]
      }
      expect(records.map((r) => r.fields['title']).sort()).toEqual([
        'Onboarding checklist',
        'Rotate the database credentials',
      ])

      // AND: the reviewer's notes, which only an admin reads, are not in them
      for (const record of records) {
        expect(record.fields, String(record.fields['title'])).not.toHaveProperty('reviewer_notes')
      }

      // AND: the operator console does not exist for them
      expect((await page.request.get('/_admin', { maxRedirects: 0 })).status()).toBe(404)
    }
  )
})
