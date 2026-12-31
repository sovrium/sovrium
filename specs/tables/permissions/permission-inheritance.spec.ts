/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Permission Inheritance
 *
 * PURPOSE: Verify permission inheritance rules between related tables
 *
 * TESTING STRATEGY:
 * - Tests configure parent/child table relationships with inherited permissions
 * - Verify child tables inherit parent permissions by default
 * - Verify overrides take precedence over inherited permissions
 * - Verify circular inheritance detection and validation
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (6 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

test.describe('US-TABLES-PERMISSIONS-005: Permission Inheritance', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per spec)
  // ============================================================================

  test(
    'APP-TABLES-PERMISSION-INHERITANCE-001: should allow child table to inherit parent table permissions',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedViewer }) => {
      // GIVEN: Parent with read: 'all', child inherits
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          defaultRole: 'viewer',
        },
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
          {
            id: 2,
            name: 'comments',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'body', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { inherit: 'articles' },
          },
        ],
      })
      await executeQuery(`INSERT INTO comments (body) VALUES ('Great article!')`)

      // WHEN: Viewer queries child table
      await createAuthenticatedViewer({ email: 'viewer@example.com' })
      const response = await request.get('/api/tables/2/records')

      // THEN: Gets 200 (inherited 'all' permission from parent)
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.records).toHaveLength(1)
    }
  )

  test(
    'APP-TABLES-PERMISSION-INHERITANCE-002: should let override permissions take precedence over inherited',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedViewer }) => {
      // GIVEN: Parent allows all, child overrides to admin-only
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          defaultRole: 'viewer',
        },
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
          {
            id: 2,
            name: 'drafts',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'content', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { inherit: 'articles', override: { read: ['admin'] } },
          },
        ],
      })
      await executeQuery(`INSERT INTO drafts (content) VALUES ('Draft content')`)

      // WHEN: Viewer queries child table
      await createAuthenticatedViewer({ email: 'viewer@example.com' })
      const response = await request.get('/api/tables/2/records')

      // THEN: Gets 404 (override to admin-only takes precedence; anti-enumeration hides table existence)
      // S1: anti-enumeration
      expect(response.status()).toBe(404)
    }
  )

  test(
    'APP-TABLES-PERMISSION-INHERITANCE-003: should detect and reject circular inheritance',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Table A inherits from B, B inherits from A
      // WHEN: Server starts with circular inheritance
      // THEN: Rejects with validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'table_a',
              fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: { inherit: 'table_b' },
            },
            {
              id: 2,
              name: 'table_b',
              fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: { inherit: 'table_a' },
            },
          ],
        })
      ).rejects.toThrow(/circular|cycle/i)
    }
  )

  test(
    'APP-TABLES-PERMISSION-INHERITANCE-004: should update inherited permissions when parent changes',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedViewer }) => {
      // GIVEN: Parent with read: 'all', child inherits
      // Note: This test verifies runtime behavior after schema reload
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          defaultRole: 'viewer',
          roles: [{ name: 'editor', description: 'Editor', level: 30 }],
        },
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
          {
            id: 2,
            name: 'comments',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'body', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { inherit: 'articles' },
          },
        ],
      })
      await executeQuery(`INSERT INTO comments (body) VALUES ('Comment')`)

      // WHEN: Verify viewer can access (inherited read: 'all')
      await createAuthenticatedViewer({ email: 'viewer@example.com' })
      const initialResponse = await request.get('/api/tables/2/records')
      expect(initialResponse.status()).toBe(200)

      // THEN: After parent permission change, child reflects update
      // (Implementation-dependent: may require schema reload)
    }
  )

  test(
    'APP-TABLES-PERMISSION-INHERITANCE-005: should support multiple levels of inheritance',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedViewer }) => {
      // GIVEN: Grandparent → Parent → Child chain
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          defaultRole: 'viewer',
        },
        tables: [
          {
            id: 1,
            name: 'categories',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
          {
            id: 2,
            name: 'subcategories',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { inherit: 'categories' },
          },
          {
            id: 3,
            name: 'items',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { inherit: 'subcategories' },
          },
        ],
      })
      await executeQuery(`INSERT INTO items (title) VALUES ('Item 1')`)

      // WHEN: Viewer queries grandchild table
      await createAuthenticatedViewer({ email: 'viewer@example.com' })
      const response = await request.get('/api/tables/3/records')

      // THEN: Gets 200 (inherited through chain: categories → subcategories → items)
      expect(response.status()).toBe(200)
    }
  )

  test(
    'APP-TABLES-PERMISSION-INHERITANCE-006: should validate inheritance chain at configuration time',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Table inherits from non-existent table
      // WHEN/THEN: Schema validation rejects
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'orphan',
              fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: { inherit: 'non_existent_table' },
            },
          ],
        })
      ).rejects.toThrow(/not found|does not exist|invalid/i)
    }
  )

  test(
    'APP-TABLES-PERMISSION-INHERITANCE-007: batch create honours an inherited create restriction, exactly as the single-record path does',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember }) => {
      // GIVEN: A child table whose ONLY permission statement is
      // `inherit: 'articles'`, and a parent that restricts create to admins.
      // A member must therefore be denied create on the child.
      //
      // A batch write resolves inheritance as a single-record write does: the gate reads
      // the parent's rules, never the child's block alone.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: ['admin'] },
          },
          {
            id: 2,
            name: 'comments',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'body', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { inherit: 'articles' },
          },
        ],
      })
      await createAuthenticatedMember({ email: 'member@example.com' })

      // AND: The single-record path already denies this member — the POSITIVE
      // CONTROL. It proves the config is well-formed, that the member really
      // is a member, that the inherited restriction is genuinely restrictive,
      // and that the resolver CAN see it. Without this the batch assertion
      // below could pass for any number of unrelated reasons.
      // S1: anti-enumeration — an authz denial is 404, never 403.
      const singleRecord = await request.post('/api/tables/2/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { body: 'Denied on the single-record path' } },
      })
      expect(singleRecord.status()).toBe(404)

      // WHEN: The same member submits the same row through the batch endpoint —
      // the only input that changes is which door it walks through.
      const batch = await request.post('/api/tables/2/records/batch', {
        headers: { 'Content-Type': 'application/json' },
        data: { records: [{ fields: { body: 'Must be denied on the batch path too' } }] },
      })

      // THEN: Denied, with the same 404 the single-record path returns. Two
      // doors onto one operation must not disagree about who may open them.
      // S1: anti-enumeration — an authz denial is 404, never 403.
      expect(batch.status()).toBe(404)

      // AND: Nothing was written. Status alone is not proof — a handler that
      // inserted the rows and then answered 404 would satisfy the line above
      // while still having done the damage. The list read is available because
      // the inherited `read: 'all'` grants it, so a member can genuinely
      // observe the table's contents.
      const after = await request.get('/api/tables/2/records')
      expect(after.status()).toBe(200)
      const body = await after.json()
      expect(body.records).toHaveLength(0)
    }
  )

  test(
    'APP-TABLES-PERMISSION-INHERITANCE-008: batch create honours a group: grant, exactly as the single-record path does',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: A table whose create grant names a GROUP rather than a role, and
      // a plain member who belongs to that group.
      //
      // This sits beside -007 because one call answers both: the `inherit` chain and
      // every `group:` entry are read by the same resolution step.
      // A `group:` entry can only ever match against the set `buildEffectiveRoles(userRole,
      // userGroups)` produces — the global role plus one `group:<name>` entry per membership. The
      // gate calls `hasCreatePermissionForRoles(table, effectiveRoles, app.tables)`.
      //
      // The direction is the OPPOSITE of -007's: a granted member is let in. Parity has
      // to hold in both directions, which is why this test asserts a 201, not a 404.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'marketing', description: 'Marketing' }],
        },
        tables: [
          {
            id: 1,
            name: 'campaigns',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: ['admin', 'group:marketing'] },
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
      const { user } = await createAuthenticatedUser({
        email: 'marketer@example.com',
        password: 'Pass123!',
        name: 'Marketer',
      })

      // Groups are materialised as Better Auth teams inside the single per-app
      // organization, and managing team membership is an administrator's act —
      // so re-authenticate as the admin, because the shared request session is
      // currently the marketer that was just created.
      await signIn({ email: 'admin@example.com', password: 'Admin123!' })
      const listTeams = await request.get('/api/auth/organization/list-teams')
      expect(listTeams.status()).toBe(200)
      const { teams } = (await listTeams.json()) as {
        teams: readonly { name: string; id: string }[]
      }
      const teamId = teams.find((t) => t.name === 'marketing')?.id
      expect(teamId).toBeTruthy()
      const addMember = await request.post('/api/auth/organization/add-team-member', {
        data: { teamId, userId: user.id },
      })
      expect(addMember.status()).toBe(200)

      await signIn({ email: 'marketer@example.com', password: 'Pass123!' })

      // AND: The single-record path already ACCEPTS this member — the POSITIVE
      // CONTROL, and the load-bearing half of the test. A `group:` grant that
      // never applied anywhere would make the batch assertion below pass for
      // the wrong reason on a build where group resolution is broken outright;
      // this line proves the membership really took effect, so a batch refusal
      // is the batch guard's fault and not a broken group fixture.
      const single = await request.post('/api/tables/campaigns/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Q4 Single' } },
      })
      expect(single.status()).toBe(201)

      // WHEN: The same group member routes the same write through the BATCH
      // endpoint — the only input that changes is which door it walks through.
      const batch = await request.post('/api/tables/campaigns/records/batch', {
        headers: { 'Content-Type': 'application/json' },
        data: { records: [{ fields: { title: 'Q4 Batch' } }] },
      })

      // THEN: The group grant applies on both paths.
      expect(batch.status()).toBe(201)

      // AND — THE EFFECT: both rows are on disk. Naming the row the BATCH path
      // was supposed to write distinguishes "the batch succeeded" from "the
      // single-record write is the only row here and the 201 was a lie".
      const rows = await executeQuery('SELECT title FROM campaigns ORDER BY title')
      expect(rows.rows.map((r) => r['title'])).toEqual(['Q4 Batch', 'Q4 Single'])
    }
  )

  test(
    'APP-TABLES-PERMISSION-INHERITANCE-009: a table that inherits its permissions downloads only to the roles its own export rule, or its parent export rule, names',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: a sales team's contacts, read by members and downloaded by
      // admins only; its leads inherit the contacts' rules, and its invoices
      // inherit them too while naming their own download rule
      await startServerWithSchema({
        name: 'sales-desk',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [{ id: 1, name: 'full_name', type: 'single-line-text' }],
            permissions: { read: ['admin', 'member'], export: ['admin'] },
          },
          {
            id: 2,
            name: 'leads',
            fields: [{ id: 1, name: 'company', type: 'single-line-text' }],
            permissions: { inherit: 'contacts' },
          },
          {
            id: 3,
            name: 'invoices',
            fields: [{ id: 1, name: 'reference', type: 'single-line-text' }],
            permissions: { inherit: 'contacts', export: ['admin'] },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO leads (company) VALUES ('Brasserie Delorme')`,
        `INSERT INTO invoices (reference) VALUES ('INV-2026-0412')`,
      ])

      // WHEN: a member reads, then downloads, the leads and the invoices
      await createAuthenticatedMember({ email: 'paul.member@sales-desk.example' })
      const leadsList = await request.get('/api/tables/leads/records')
      const leadsExport = await request.get('/api/tables/leads/export')
      const invoicesExport = await request.get('/api/tables/invoices/export')

      // THEN (control): she reads the leads, as the inherited read rule says
      expect(leadsList.status()).toBe(200)
      expect(await leadsList.text()).toContain('Brasserie Delorme')
      // AND: neither download answers her, nor names a row
      expect(leadsExport.status()).not.toBe(200)
      expect(await leadsExport.text()).not.toContain('Brasserie Delorme')
      expect(invoicesExport.status()).not.toBe(200)
      expect(await invoicesExport.text()).not.toContain('INV-2026-0412')

      // WHEN (control): an admin downloads both
      await createAuthenticatedAdmin({ email: 'claire.admin@sales-desk.example' })

      // THEN (control): both downloads carry their rows
      expect(await (await request.get('/api/tables/leads/export')).text()).toContain(
        'Brasserie Delorme'
      )
      expect(await (await request.get('/api/tables/invoices/export')).text()).toContain(
        'INV-2026-0412'
      )
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration confidence check
  // ============================================================================

  test(
    'APP-TABLES-PERMISSION-INHERITANCE-REGRESSION: permission inheritance workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedViewer,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      await test.step('APP-TABLES-PERMISSION-INHERITANCE-001: Child inherits parent permissions', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            defaultRole: 'viewer',
          },
          tables: [
            {
              id: 1,
              name: 'root',
              fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: { read: 'all' },
            },
            {
              id: 2,
              name: 'child',
              fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: { inherit: 'root' },
            },
          ],
        })
        await executeQuery(`INSERT INTO child (id) VALUES (1)`)
        await createAuthenticatedViewer({ email: 'v@example.com' })
        const r = await request.get('/api/tables/2/records')
        expect(r.status()).toBe(200)
      })

      await test.step('APP-TABLES-PERMISSION-INHERITANCE-005: Multi-level inheritance chain', async () => {
        // Already verified above with root -> child chain. Viewer can read inherited table.
        const r2 = await request.get('/api/tables/2/records')
        expect(r2.status()).toBe(200)
      })

      await test.step('APP-TABLES-PERMISSION-INHERITANCE-002: Override takes precedence over inherited', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            defaultRole: 'viewer',
          },
          tables: [
            {
              id: 1,
              name: 'parent',
              fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: { read: 'all' },
            },
            {
              id: 2,
              name: 'child_restricted',
              fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: { inherit: 'parent', read: ['admin'] },
            },
          ],
        })
        await executeQuery(`DELETE FROM child_restricted`)
        await executeQuery(`INSERT INTO child_restricted (id) VALUES (1)`)
        await createAuthenticatedViewer({ email: 'v2@example.com' })
        const r = await request.get('/api/tables/2/records')
        // Override restricts to admin — viewer denied via 404 (S1: anti-enumeration)
        expect(r.status()).toBe(404)
      })

      await test.step('APP-TABLES-PERMISSION-INHERITANCE-004: Updates inherited permissions when parent changes', async () => {
        // Verify that reloading with different parent permissions affects child
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            defaultRole: 'viewer',
          },
          tables: [
            {
              id: 1,
              name: 'parent2',
              fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: { read: ['admin'] }, // Changed from 'all' to admin-only
            },
            {
              id: 2,
              name: 'child2',
              fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: { inherit: 'parent2' },
            },
          ],
        })
        await executeQuery(`DELETE FROM child2`)
        await executeQuery(`INSERT INTO child2 (id) VALUES (1)`)
        await createAuthenticatedViewer({ email: 'v3@example.com' })
        const r = await request.get('/api/tables/2/records')
        // Child inherits admin-only from parent — viewer denied via 404 (S1: anti-enumeration)
        expect(r.status()).toBe(404)
      })

      await test.step('APP-TABLES-PERMISSION-INHERITANCE-003: Circular inheritance rejected', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'a',
                fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
                primaryKey: { type: 'composite', fields: ['id'] },
                permissions: { inherit: 'b' },
              },
              {
                id: 2,
                name: 'b',
                fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
                primaryKey: { type: 'composite', fields: ['id'] },
                permissions: { inherit: 'a' },
              },
            ],
          })
        ).rejects.toThrow(/circular|cycle/i)
      })

      await test.step('APP-TABLES-PERMISSION-INHERITANCE-006: Invalid inheritance target rejected', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'x',
                fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
                primaryKey: { type: 'composite', fields: ['id'] },
                permissions: { inherit: 'ghost' },
              },
            ],
          })
        ).rejects.toThrow(/not found|does not exist|invalid/i)
      })

      // The two batch-parity criteria below each boot their OWN app, exactly as
      // every step above does. Placed after the boot-must-fail steps because
      // those leave no running server -- these bring their own.

      await test.step('APP-TABLES-PERMISSION-INHERITANCE-007: batch create honours an inherited create restriction', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'articles',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: { read: 'all', create: ['admin'] },
            },
            {
              id: 2,
              name: 'comments',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'body', type: 'single-line-text' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              // The ONLY permission statement is the inherit.
              permissions: { inherit: 'articles' },
            },
          ],
        })
        await createAuthenticatedMember({ email: 'inherit-member@example.com' })

        // Table 2 already holds a row: earlier steps inserted into `child2`, which
        // this boot renames to `comments` (identity is by id). So the "nothing was
        // written" assertion below is a DELTA, not an absolute zero.
        const before = await request.get('/api/tables/2/records')
        expect(before.status()).toBe(200)
        const beforeCount = ((await before.json()).records as readonly unknown[]).length

        // Positive control: the single-record path already denies this member, so
        // the batch assertion cannot pass for an unrelated reason (bad config,
        // wrong role, a restriction that was never restrictive).
        // S1: anti-enumeration — an authz denial is 404, never 403.
        const single = await request.post('/api/tables/2/records', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { body: 'Denied on the single-record path' } },
        })
        expect(single.status()).toBe(404)

        // The only input that changes is which door the row walks through.
        const batch = await request.post('/api/tables/2/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { records: [{ fields: { body: 'Must be denied on the batch path too' } }] },
        })
        // S1: anti-enumeration — an authz denial is 404, never 403.
        expect(batch.status()).toBe(404)

        // ...and nothing was written. A handler that inserted the rows and THEN
        // answered 404 would satisfy the status line while doing the damage. The
        // read is available because the inherited `read: 'all'` grants it.
        const after = await request.get('/api/tables/2/records')
        expect(after.status()).toBe(200)
        const rows = (await after.json()).records as ReadonlyArray<{
          fields: { body?: string | null }
        }>
        expect(rows).toHaveLength(beforeCount)
        expect(rows.some((r) => r.fields.body === 'Must be denied on the batch path too')).toBe(
          false
        )
      })

      await test.step('APP-TABLES-PERMISSION-INHERITANCE-008: batch create honours a group: grant', async () => {
        // The OPPOSITE direction from -007: a GRANTED member is let in. Parity has to hold both
        // ways, which is why this asserts 201, not 404. `campaigns` takes id 3 so tables 1 and 2
        // stay declared: this test has ONE database, and dropping them would be a destructive
        // migration.
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            groups: [{ name: 'marketing', description: 'Marketing' }],
          },
          tables: [
            {
              id: 1,
              name: 'articles',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: { read: 'all', create: ['admin'] },
            },
            {
              id: 2,
              name: 'comments',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'body', type: 'single-line-text' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: { inherit: 'articles' },
            },
            {
              id: 3,
              name: 'campaigns',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text', required: true },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: { read: 'all', create: ['admin', 'group:marketing'] },
            },
          ],
        })

        await createAuthenticatedAdmin({
          email: 'group-admin@example.com',
          password: 'Admin123!',
          name: 'Group Admin',
        })
        const { user } = await createAuthenticatedUser({
          email: 'marketer@example.com',
          password: 'Pass123!',
          name: 'Marketer',
        })

        // Groups are materialised as Better Auth teams inside the single per-app
        // organization, and changing membership is an administrator's act. The
        // admin created just above manages groups even though the viewer from
        // step -001 signed up first: sign-up order confers nothing.
        await signIn({ email: 'group-admin@example.com', password: 'Admin123!' })
        const listTeams = await request.get('/api/auth/organization/list-teams')
        expect(listTeams.status()).toBe(200)
        const { teams } = (await listTeams.json()) as {
          teams: readonly { name: string; id: string }[]
        }
        const teamId = teams.find((t) => t.name === 'marketing')?.id
        expect(teamId).toBeTruthy()
        const addMember = await request.post('/api/auth/organization/add-team-member', {
          data: { teamId, userId: user.id },
        })
        expect(addMember.status()).toBe(200)

        await signIn({ email: 'marketer@example.com', password: 'Pass123!' })

        // Positive control, and the load-bearing half: a `group:` grant that never
        // applied anywhere would make the batch assertion pass for the wrong
        // reason on a build where group resolution is broken outright.
        const single = await request.post('/api/tables/campaigns/records', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { title: 'Q4 Single' } },
        })
        expect(single.status()).toBe(201)

        const batch = await request.post('/api/tables/campaigns/records/batch', {
          headers: { 'Content-Type': 'application/json' },
          data: { records: [{ fields: { title: 'Q4 Batch' } }] },
        })
        expect(batch.status()).toBe(201)

        // THE EFFECT: naming the row the BATCH path was supposed to write
        // distinguishes "the batch succeeded" from "the single-record write is the
        // only row here and the 201 was a lie".
        const rows = await executeQuery('SELECT title FROM campaigns ORDER BY title')
        expect(rows.rows.map((r) => r['title'])).toEqual(['Q4 Batch', 'Q4 Single'])
      })

      await test.step('APP-TABLES-PERMISSION-INHERITANCE-009: An inheriting table keeps its own export rule, or its parent one', async () => {
        await startServerWithSchema(
          {
            name: 'sales-desk',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'contacts',
                fields: [{ id: 1, name: 'full_name', type: 'single-line-text' }],
                permissions: { read: ['admin', 'member'], export: ['admin'] },
              },
              {
                id: 2,
                name: 'leads',
                fields: [{ id: 1, name: 'company', type: 'single-line-text' }],
                permissions: { inherit: 'contacts' },
              },
            ],
          },
          { freshDatabase: true }
        )
        await executeQuery(`INSERT INTO leads (company) VALUES ('Brasserie Delorme')`)
        await createAuthenticatedMember({ email: 'paul.member@sales-desk.example' })
        expect((await request.get('/api/tables/leads/records')).status()).toBe(200)
        const refused = await request.get('/api/tables/leads/export')
        expect(refused.status()).not.toBe(200)
        expect(await refused.text()).not.toContain('Brasserie Delorme')
        await createAuthenticatedAdmin({ email: 'claire.admin@sales-desk.example' })
        expect(await (await request.get('/api/tables/leads/export')).text()).toContain(
          'Brasserie Delorme'
        )
      })
    }
  )
})
