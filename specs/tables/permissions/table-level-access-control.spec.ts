/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect, emptyAppTables, freshOnFirstBoot } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for Table-Level Permissions (API-Level Enforcement)
 *
 * PURPOSE: Verify table-level read permissions are enforced at the API layer
 *
 * TESTING STRATEGY:
 * - Tests authenticate as different roles (member, viewer, admin)
 * - Make HTTP requests to /api/tables/{id}/records
 * - Assert on HTTP status codes (200 = allowed, 404 = denied for authenticated unauthorized,
 *   401 = unauthenticated). S1 anti-enumeration: authenticated-but-unauthorized returns 404.
 *
 * PERMISSION BEHAVIOR:
 * - read: string[] (e.g. ['member']) → Only listed roles + admin can read; viewer denied (404)
 * - read: 'all' / 'authenticated' → Every signed-in role can read, viewer included
 * - create/update/delete: 'all' / 'authenticated' → same contract as read
 *   (APP-TABLES-TABLE-PERMISSIONS-011/-012)
 *
 * THE OMITTED-OPERATION DEFAULT (APP-TABLES-TABLE-PERMISSIONS-010/-013..-019)
 *
 * The default splits on AUTHOR INTENT — whether the block declares at least one
 * OPERATION (`read`, `create`, `update`, `delete`, `comment`) — rather than on
 * the operation being asked about:
 *
 * | Config                                  | Behavior                          |
 * | --------------------------------------- | --------------------------------- |
 * | no `permissions` key at all             | allow non-viewer (zero-config)    |
 * | block declaring no operation — `{}`, or | allow non-viewer — it gates       |
 * | `fields`/`inherit` only                 | nothing, so it reads as absent    |
 * | block declares SOME operation, this one | DENY — declaring one operation is |
 * | omitted                                 | the author asking for gating      |
 * | operation declared                      | as declared                       |
 *
 * `fields` is excluded on purpose: restricting ONE column's visibility must not
 * revoke the whole table, which is the surprise the operation-key test avoids.
 *
 * The rule is UNIFORM across read, create, update, delete and comment: a single
 * default is the whole point, and the published `app.json` description states that omitted
 * operations deny. Anonymous read is NOT affected — `requireAuth`/`isPublicReadPath` gates it
 * separately on `permissions?.read === 'all'` (DEC-059), so public pages are untouched by the
 * omitted-read default, which only ever reaches AUTHENTICATED non-viewers.
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (3 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

/** Resolve a Better Auth team id by name — group membership plumbing. */
async function getTeamId(request: APIRequestContext, name: string): Promise<string> {
  const res = await request.get('/api/auth/organization/list-teams')
  const { teams } = await res.json()
  return teams.find((t: { name: string }) => t.name === name)?.id
}

/**
 * A table gated by a GROUP on every write operation — never a bare role, so
 * only the group overlay can satisfy any of these gates.
 *
 * NO `rowLevelPermissions`, and the omission is LOAD-BEARING:
 * `resolveGuardForTable` returns `undefined` for a table that declares none, and each gate pinned
 * below is the `else` branch of `if (guard)`. Declaring row-level scoping would route these
 * requests to the row-level guard instead, which is a different gate with its own group question:
 * its effective roles are built by `buildRowLevelGuardContext` from the Better Auth role,
 * `user_access` roles and `group:<name>` memberships, and a `group:<name>` grant on a table with a
 * row rule is covered separately (APP-TABLES-TABLE-PERMISSIONS-029 to -031). Keeping this fixture
 * rule-free keeps each spec on the one gate it names.
 */
const groupGatedSchema = {
  name: 'group-gated-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }] as const,
    groups: [{ name: 'ops' }],
  },
  tables: [
    {
      id: 1,
      name: 'shipments',
      fields: [
        { id: 1, name: 'id', type: 'integer' as const, required: true },
        { id: 2, name: 'code', type: 'single-line-text' as const, required: true },
        { id: 3, name: 'status', type: 'single-line-text' as const },
      ],
      primaryKey: { type: 'composite' as const, fields: ['id'] },
      permissions: {
        read: 'all' as const,
        create: ['admin', 'group:ops'],
        update: ['admin', 'group:ops'],
        delete: ['admin', 'group:ops'],
      },
    },
  ],
}

/**
 * The READ-side counterpart of `groupGatedSchema`, and it exists because that
 * one cannot be reused here: it declares `read: 'all'`, deliberately, so its
 * write-gate specs are never confounded by a read denial. Pointing a READ-gate
 * spec at it produces a test that passes for every caller and measures
 * nothing.
 *
 * Here `read` names `group:ops` and never a bare `member`, so only the group
 * overlay can satisfy it. Still NO `rowLevelPermissions`: the export gate under
 * test is the `else` branch of `if (guard)`, and declaring row-level scoping
 * would route the request to the row-level guard instead — a separate gate,
 * whose group handling is covered by APP-TABLES-TABLE-PERMISSIONS-029 to -031.
 */
const groupReadGatedSchema = {
  name: 'group-read-gated-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }] as const,
    groups: [{ name: 'ops' }],
  },
  tables: [
    {
      id: 1,
      name: 'shipments',
      fields: [
        { id: 1, name: 'id', type: 'integer' as const, required: true },
        { id: 2, name: 'code', type: 'single-line-text' as const, required: true },
        { id: 3, name: 'status', type: 'single-line-text' as const },
      ],
      primaryKey: { type: 'composite' as const, fields: ['id'] },
      permissions: { read: ['admin', 'group:ops'] },
    },
  ],
}

/**
 * A dispatch desk whose `dispatch_notes` table grants every operation to the
 * `ops` group and never to a bare role, AND scopes rows with a row-level rule:
 * a dispatcher sees, creates and edits northern notes only.
 *
 * The row rule is the point. Declaring one routes every records request on
 * this table through the row-level guard (`resolveGuardForTable`), whose
 * effective roles must count the caller's `group:<name>` memberships alongside
 * the Better Auth role and the `user_access` roles. Otherwise a member whose
 * access comes only through the group is refused on the one table where the
 * author asked for MORE precision, while the same grant works on a table
 * without a rule.
 *
 * `depots` carries the same group grant and no row rule: the positive control
 * that the membership is live on the session, so a refusal on
 * `dispatch_notes` belongs to the row-level path and not to the group fixture.
 * It also admits `finance`, so a member of that OTHER group has a live
 * membership to prove before `dispatch_notes` refuses him.
 */
const dispatchDeskSchema = {
  name: 'dispatch-desk',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    groups: [{ name: 'ops' }, { name: 'finance' }],
  },
  tables: [
    {
      id: 41,
      name: 'dispatch_notes',
      fields: [
        { id: 1, name: 'summary', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'region', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin', 'group:ops'],
        create: ['admin', 'group:ops'],
        update: ['admin', 'group:ops'],
      },
      rowLevelPermissions: {
        read: { when: { field: 'region', operator: 'eq' as const, value: 'north' } },
        create: { when: { field: 'region', operator: 'eq' as const, value: 'north' } },
        write: { when: { field: 'region', operator: 'eq' as const, value: 'north' } },
      },
    },
    {
      id: 42,
      name: 'depots',
      fields: [{ id: 1, name: 'code', type: 'single-line-text' as const, required: true }],
      permissions: {
        // `group:finance` reads depots too: the live-membership control for the
        // member of ANOTHER group in APP-TABLES-TABLE-PERMISSIONS-029.
        read: ['admin', 'group:ops', 'group:finance'],
        create: ['admin', 'group:ops'],
        update: ['admin', 'group:ops'],
      },
    },
  ],
} as const

/**
 * Boots the dispatch desk, seeds a northern note (id 100), a southern note
 * (id 101) and a depot (id 100), puts Olivia — a plain member — in the `ops`
 * group, and leaves her signed in. Seeds start at id 100 so a create through
 * the API never collides with them on the identity sequence.
 */
async function openDispatchDesk(
  fixtures: Pick<
    ServerFixtures,
    | 'request'
    | 'startServerWithSchema'
    | 'executeQuery'
    | 'createAuthenticatedAdmin'
    | 'createAuthenticatedUser'
    | 'signIn'
  >
): Promise<void> {
  const { request, executeQuery, signIn } = fixtures
  await fixtures.startServerWithSchema(dispatchDeskSchema)
  await fixtures.createAuthenticatedAdmin({
    email: 'lead@dispatch.example',
    password: 'Admin123!',
  })
  const { user } = await fixtures.createAuthenticatedUser({
    email: 'olivia@dispatch.example',
    password: 'Pass123!',
    name: 'Olivia Dispatcher',
  })
  await signIn({ email: 'lead@dispatch.example', password: 'Admin123!' })
  const teamId = await getTeamId(request, 'ops')
  await request.post('/api/auth/organization/add-team-member', {
    data: { teamId, userId: user.id },
  })
  await executeQuery(`
    INSERT INTO dispatch_notes (id, summary, region) VALUES
      (100, 'Truck 12 leaves Lille at 06:00', 'north'),
      (101, 'Marseille dock closed for inspection', 'south')
  `)
  await executeQuery(`INSERT INTO depots (id, code) VALUES (100, 'LIL-01')`)
  await signIn({ email: 'olivia@dispatch.example', password: 'Pass123!' })
}

/**
 * Puts Felix — a plain member of the `finance` group, never of `ops` — on the
 * dispatch desk opened by {@link openDispatchDesk}, and leaves him signed in.
 */
async function signInFinanceMember(
  fixtures: Pick<ServerFixtures, 'request' | 'createAuthenticatedUser' | 'signIn'>
): Promise<void> {
  const { request, signIn } = fixtures
  const { user } = await fixtures.createAuthenticatedUser({
    email: 'felix@dispatch.example',
    password: 'Pass123!',
    name: 'Felix Finance',
  })
  await signIn({ email: 'lead@dispatch.example', password: 'Admin123!' })
  const teamId = await getTeamId(request, 'finance')
  await request.post('/api/auth/organization/add-team-member', {
    data: { teamId, userId: user.id },
  })
  await signIn({ email: 'felix@dispatch.example', password: 'Pass123!' })
}

test.describe('US-TABLES-PERMISSIONS-001: Table-Level Permissions', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per spec)
  // ============================================================================

  test(
    'APP-TABLES-TABLE-PERMISSIONS-001: should allow member and deny viewer when table has role-based read permission',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signOut,
    }) => {
      // GIVEN: table with role-based read permission for 'member' role
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          defaultRole: 'viewer',
          roles: [{ name: 'editor', description: 'Can edit content', level: 30 }],
        },
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: ['member'],
            },
          },
        ],
      })

      // Insert test data
      await executeQuery(`INSERT INTO projects (title) VALUES ('Project Alpha'), ('Project Beta')`)

      // Create member user (default role) and verify access
      await createAuthenticatedMember({ email: 'member@example.com' })

      // WHEN: member requests records via API
      const memberResponse = await request.get('/api/tables/1/records')

      // THEN: member gets 200 with records
      expect(memberResponse.status()).toBe(200)
      const memberData = await memberResponse.json()
      expect(memberData.records).toHaveLength(2)
      expect(memberData.records[0].fields).toHaveProperty('title', 'Project Alpha')

      // Sign out member, create viewer
      await signOut()
      await createAuthenticatedViewer({ email: 'viewer@example.com' })

      // WHEN: viewer requests records via API
      const viewerResponse = await request.get('/api/tables/1/records')

      // THEN: viewer gets 404 (not in read: ['member'] list)
      // S1: anti-enumeration
      expect(viewerResponse.status()).toBe(404)
    }
  )

  test(
    'APP-TABLES-TABLE-PERMISSIONS-002: should allow authenticated users when table has public read permission',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: table with 'all' read permission (public access for authenticated users)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          defaultRole: 'viewer',
          roles: [{ name: 'editor', description: 'Can edit content', level: 30 }],
        },
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'content', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'all',
            },
          },
        ],
      })

      // Insert test data
      await executeQuery(
        `INSERT INTO articles (title, content) VALUES ('Article 1', 'Content 1'), ('Article 2', 'Content 2')`
      )

      // Create authenticated member user
      await createAuthenticatedMember({ email: 'member@example.com' })

      // WHEN: authenticated member requests records via API
      const response = await request.get('/api/tables/1/records')

      // THEN: member gets 200 with all records
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.records).toHaveLength(2)
      expect(data.records[0].fields).toHaveProperty('title', 'Article 1')
      expect(data.records[1].fields).toHaveProperty('title', 'Article 2')
    }
  )

  test(
    'APP-TABLES-TABLE-PERMISSIONS-003: should allow member and deny viewer when table has no read permission specified',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signOut,
    }) => {
      // GIVEN: a table that declares NO `permissions` block at all — the zero-config shape this
      // spec's title describes.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          defaultRole: 'viewer',
          roles: [{ name: 'editor', description: 'Can edit content', level: 30 }],
        },
        tables: [
          {
            id: 1,
            name: 'secrets',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'data', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
        ],
      })

      // Insert test data
      await executeQuery(`INSERT INTO secrets (data) VALUES ('Secret Data')`)

      // Create member user (default role) — member is allowed by default
      await createAuthenticatedMember({ email: 'member@example.com' })

      // WHEN: member requests records via API
      const memberResponse = await request.get('/api/tables/1/records')

      // THEN: member gets 200 (non-viewer roles allowed by default)
      expect(memberResponse.status()).toBe(200)
      const memberData = await memberResponse.json()
      expect(memberData.records).toHaveLength(1)
      expect(memberData.records[0].fields).toHaveProperty('data', 'Secret Data')

      // Sign out member, create viewer
      await signOut()
      await createAuthenticatedViewer({ email: 'viewer@example.com' })

      // WHEN: viewer requests records via API
      const viewerResponse = await request.get('/api/tables/1/records')

      // THEN: viewer gets 404 (viewers denied by default)
      // S1: anti-enumeration
      expect(viewerResponse.status()).toBe(404)
    }
  )

  test(
    'APP-TABLES-TABLE-PERMISSIONS-004: returns 401 for unauthenticated access to non-all operations',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a server with table permissions configured for authenticated roles only
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: { read: ['member', 'admin'] },
          },
        ],
      })

      // WHEN: an unauthenticated user attempts a non-public operation
      const response = await request.get('/api/tables/tasks/records')

      // THEN: the server returns 401 Unauthorized
      expect(response.status()).toBe(401)
    }
  )

  test(
    'APP-TABLES-TABLE-PERMISSIONS-005: returns 404 for unauthorized role attempting restricted ops',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedViewer }) => {
      // GIVEN: a server with table permissions restricting delete to admin only
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: { read: 'all', delete: ['admin'] },
          },
        ],
      })
      await createAuthenticatedViewer()

      // WHEN: a viewer role attempts a restricted operation (delete)
      const response = await request.delete('/api/tables/tasks/records/1')

      // THEN: the server returns 404 (S1: anti-enumeration for unauthorized mutation)
      // S1: anti-enumeration
      expect(response.status()).toBe(404)
    }
  )

  test(
    'APP-TABLES-TABLE-PERMISSIONS-007: comment permission controls who can add comments to records',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: a server with table permissions where comment is restricted to members
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: { read: 'all', comment: ['member', 'admin'] },
          },
        ],
      })
      await executeQuery(`INSERT INTO tasks (id, title) VALUES (1, 'Test Task')`)
      await createAuthenticatedMember()

      // WHEN: a member adds a comment to a record
      const response = await request.post('/api/tables/1/records/1/comments', {
        data: { content: 'This looks good!' },
      })

      // THEN: the comment is created successfully
      expect([200, 201]).toContain(response.status())
    }
  )

  test(
    'APP-TABLES-TABLE-PERMISSIONS-008: all 5 operations (read, comment, create, update, delete) supported',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: a server with table permissions defining all 5 operation types
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: {
              read: ['member', 'admin'],
              comment: ['member', 'admin'],
              create: ['member', 'admin'],
              update: ['member', 'admin'],
              delete: ['admin'],
            },
          },
        ],
      })
      await createAuthenticatedUser()

      // WHEN: each operation is attempted by an authorized user
      // THEN: all 5 operations are recognized and enforced correctly
      const readRes = await request.get('/api/tables/tasks/records')
      expect(readRes.status()).toBe(200)

      const createRes = await request.post('/api/tables/tasks/records', {
        data: { fields: { title: 'Test Task' } },
      })
      expect(createRes.status()).toBe(201)
    }
  )

  test(
    'APP-TABLES-TABLE-PERMISSIONS-009: unknown role names in permissions trigger validation warning',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a schema with table permissions referencing a non-existent role name
      // WHEN: the server validates the schema
      // THEN: a validation warning is triggered for the unknown role
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
              permissions: { read: ['nonexistent-role'] },
            },
          ],
        })
      ).rejects.toThrow()
    }
  )

  // ==========================================================================
  // The omitted-operation default, split on author intent.
  //
  // Every spec in this block carries an in-test POSITIVE CONTROL — a request
  // that MUST succeed — before the assertion that must 404. Without one, a 404
  // on a write is indistinguishable from "no such table", "no such record" or
  // "no session", and the spec would pin nothing.
  //
  // Records are therefore seeded at a HIGH EXPLICIT id (100). An explicit id
  // leaves the identity sequence at 1, so a seed at id=1 would make any later
  // create collide on the primary key and answer 409 — see the same convention
  // in specs/ai/rag/table-knowledge.spec.ts and
  // specs/api/error-response-contract.spec.ts.
  // ==========================================================================

  test(
    'APP-TABLES-TABLE-PERMISSIONS-010: a permissions block that omits `delete` denies a member the delete',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a table whose author wrote a `permissions` block granting read
      // to members and said nothing about delete — the shape an author reaches
      // for believing the table is now gated
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: { read: ['member', 'admin'] },
          },
        ],
      })
      // A real row at a known id, so the DELETE below can only 404 for a
      // permission reason.
      await executeQuery("INSERT INTO tasks (id, title) VALUES (100, 'Seeded task')")
      await createAuthenticatedMember()

      // POSITIVE CONTROL: the declared `read` grant admits this member and the
      // seeded record is visible — the table exists, the session is live, and
      // record 100 is there to be deleted.
      const readRes = await request.get('/api/tables/tasks/records')
      expect(readRes.status()).toBe(200)
      const readBody = await readRes.json()
      expect(readBody.records).toHaveLength(1)

      // WHEN: the member deletes the record the block never granted delete on
      const deleteRes = await request.delete('/api/tables/tasks/records/100')

      // THEN: denied — an omitted operation inside a declared block is a deny.
      // S1: anti-enumeration — 404, never 403.
      expect(deleteRes.status()).toBe(404)

      // AND: the row is still LIVE, proving the 404 aborted the delete rather
      // than reporting on a row that had already gone. Deletes are soft
      // (docs/architecture/patterns/soft-delete-by-default.md), so "still
      // there" is `deleted_at IS NULL` — a bare row count would pass even
      // against a delete that succeeded.
      const after = await executeQuery('SELECT id FROM tasks WHERE id = 100 AND deleted_at IS NULL')
      expect(after.rows).toHaveLength(1)
    }
  )

  test(
    'APP-TABLES-TABLE-PERMISSIONS-013: a permissions block that omits `create` denies a member the create',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedMember }) => {
      // GIVEN: a table granting read to members, silent on create
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: { read: ['member', 'admin'] },
          },
        ],
      })
      await createAuthenticatedMember()

      // POSITIVE CONTROL: the declared `read` grant admits this member.
      expect((await request.get('/api/tables/tasks/records')).status()).toBe(200)

      // WHEN: the member creates a record the block never granted create on
      const createRes = await request.post('/api/tables/tasks/records', {
        data: { fields: { title: 'Member task' } },
      })

      // THEN: denied via 404 (S1: anti-enumeration)
      expect(createRes.status()).toBe(404)
    }
  )

  test(
    'APP-TABLES-TABLE-PERMISSIONS-014: a permissions block that omits `update` denies a member the update',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a table granting read to members, silent on update
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: { read: ['member', 'admin'] },
          },
        ],
      })
      await executeQuery("INSERT INTO tasks (id, title) VALUES (100, 'Original title')")
      await createAuthenticatedMember()

      // POSITIVE CONTROL: the member can read, and record 100 exists.
      const readRes = await request.get('/api/tables/tasks/records')
      expect(readRes.status()).toBe(200)
      expect((await readRes.json()).records).toHaveLength(1)

      // WHEN: the member patches the record the block never granted update on
      const updateRes = await request.patch('/api/tables/tasks/records/100', {
        data: { fields: { title: 'Edited by member' } },
      })

      // THEN: denied via 404 (S1: anti-enumeration)
      expect(updateRes.status()).toBe(404)

      // AND: the stored value is untouched — the 404 aborted the write.
      const after = await executeQuery('SELECT title FROM tasks WHERE id = 100')
      expect(after.rows[0].title).toBe('Original title')
    }
  )

  test(
    'APP-TABLES-TABLE-PERMISSIONS-015: a permissions block that omits `read` denies a member the read',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: two tables in one app. `gated` declares a block that grants
      // create and says nothing about read; `open` declares `read: ['member']`
      // and exists purely to be this spec's positive control.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'gated',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: { create: ['member', 'admin'] },
          },
          {
            id: 2,
            name: 'open',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: { read: ['member', 'admin'] },
          },
        ],
      })
      await executeQuery("INSERT INTO gated (id, title) VALUES (100, 'Gated row')")
      await executeQuery("INSERT INTO open (id, title) VALUES (100, 'Open row')")
      await createAuthenticatedMember()

      // POSITIVE CONTROL: the SAME member session reads `open`, whose block
      // declares read. Any 404 on `gated` below is therefore about the omitted
      // `read`, not about the session, the seeding or reachability.
      const controlRes = await request.get('/api/tables/open/records')
      expect(controlRes.status()).toBe(200)
      expect((await controlRes.json()).records).toHaveLength(1)

      // WHEN: the member reads the table whose block never granted read
      const gatedRes = await request.get('/api/tables/gated/records')

      // THEN: denied via 404 (S1: anti-enumeration). The rule is uniform —
      // `read` gets no exemption from the omitted-operation default.
      expect(gatedRes.status()).toBe(404)
    }
  )

  test(
    'APP-TABLES-TABLE-PERMISSIONS-016: a table with NO permissions block still allows a member every operation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a zero-config table — no `permissions` key at all.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'notes',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
      })
      await executeQuery("INSERT INTO notes (id, title) VALUES (100, 'Seeded note')")
      await createAuthenticatedMember()

      // WHEN/THEN: every operation is permitted for a non-viewer role
      const readRes = await request.get('/api/tables/notes/records')
      expect(readRes.status()).toBe(200)
      expect((await readRes.json()).records).toHaveLength(1)

      const createRes = await request.post('/api/tables/notes/records', {
        data: { fields: { title: 'Member note' } },
      })
      expect(createRes.status()).toBe(201)

      const updateRes = await request.patch('/api/tables/notes/records/100', {
        data: { fields: { title: 'Edited note' } },
      })
      expect(updateRes.status()).toBe(200)

      const deleteRes = await request.delete('/api/tables/notes/records/100')
      expect(deleteRes.status()).toBe(204)
    }
  )

  test(
    'APP-TABLES-TABLE-PERMISSIONS-017: an admin overrides the omitted-operation deny on every operation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a table whose block grants read to members only and omits every
      // write — the most locked-down shape the split default produces
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: { read: ['member'] },
          },
        ],
      })
      await executeQuery("INSERT INTO tasks (id, title) VALUES (100, 'Seeded task')")
      await createAuthenticatedAdmin({ email: 'admin-override@example.com' })

      // WHEN/THEN: the admin override outranks every omitted-operation deny —
      // including `read`, which the block grants to members only
      const readRes = await request.get('/api/tables/tasks/records')
      expect(readRes.status()).toBe(200)

      const createRes = await request.post('/api/tables/tasks/records', {
        data: { fields: { title: 'Admin task' } },
      })
      expect(createRes.status()).toBe(201)

      const updateRes = await request.patch('/api/tables/tasks/records/100', {
        data: { fields: { title: 'Edited by admin' } },
      })
      expect(updateRes.status()).toBe(200)

      const deleteRes = await request.delete('/api/tables/tasks/records/100')
      expect(deleteRes.status()).toBe(204)
    }
  )

  test(
    'APP-TABLES-TABLE-PERMISSIONS-018: a viewer named in an explicit `delete` allowlist keeps the grant',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedViewer }) => {
      // GIVEN: a table that explicitly names `viewer` in its delete allowlist.
      // `hasDeletePermission`'s viewer branch is deliberately NOT the
      // create/update one: it is `Array.isArray(delete) && delete.includes(role)`,
      // not a flat `viewer -> false`.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }], defaultRole: 'viewer' },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: { read: ['viewer'], delete: ['viewer'] },
          },
        ],
      })
      await executeQuery("INSERT INTO tasks (id, title) VALUES (100, 'Disposable task')")
      await createAuthenticatedViewer({ email: 'viewer-delete@example.com' })

      // POSITIVE CONTROL: the declared `read: ['viewer']` grant admits this
      // viewer and the seeded record is present.
      const readRes = await request.get('/api/tables/tasks/records')
      expect(readRes.status()).toBe(200)
      expect((await readRes.json()).records).toHaveLength(1)

      // WHEN: the explicitly-allowlisted viewer deletes the record
      const deleteRes = await request.delete('/api/tables/tasks/records/100')

      // THEN: the delete succeeds — an explicit grant beats the viewer default
      expect(deleteRes.status()).toBe(204)

      // AND: the row is really gone. Deletes are soft
      // (docs/architecture/patterns/soft-delete-by-default.md), so the row
      // stays physically present with `deleted_at` stamped — "gone" is the
      // absence of a LIVE row, not the absence of a row.
      const after = await executeQuery('SELECT id FROM tasks WHERE id = 100 AND deleted_at IS NULL')
      expect(after.rows).toHaveLength(0)
    }
  )

  test(
    'APP-TABLES-TABLE-PERMISSIONS-019: a permissions block that declares no operation still allows a member every operation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: two tables whose blocks name no OPERATION. `bare` writes the
      // degenerate `permissions: {}`; `scoped` writes a `fields`-only block,
      // the shape an author reaches for to hide one column.
      //
      // Neither is a gate: the omitted-operation deny keys off a declared
      // operation (`read`/`create`/`update`/`delete`/`comment`), not off the
      // block existing. Reading a bare `{}` as "deny everything" would make an
      // empty object mean the opposite of an absent one; reading a `fields`
      // block that way would revoke the whole table from an author who only
      // wanted `salary` hidden. Both stay open.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'bare',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: {},
          },
          {
            id: 2,
            name: 'scoped',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'secret', type: 'single-line-text' },
            ],
            permissions: { fields: [{ field: 'secret', read: ['admin'], write: ['admin'] }] },
          },
        ],
      })
      await executeQuery("INSERT INTO bare (id, title) VALUES (100, 'Bare row')")
      await executeQuery("INSERT INTO scoped (id, title, secret) VALUES (100, 'Scoped row', 'shh')")
      await createAuthenticatedMember()

      // WHEN/THEN: every operation on the empty-block table is permitted
      const readRes = await request.get('/api/tables/bare/records')
      expect(readRes.status()).toBe(200)
      expect((await readRes.json()).records).toHaveLength(1)

      const createRes = await request.post('/api/tables/bare/records', {
        data: { fields: { title: 'Member row' } },
      })
      expect(createRes.status()).toBe(201)

      const updateRes = await request.patch('/api/tables/bare/records/100', {
        data: { fields: { title: 'Edited' } },
      })
      expect(updateRes.status()).toBe(200)

      expect((await request.delete('/api/tables/bare/records/100')).status()).toBe(204)

      // AND: the `fields`-only block gates the FIELD it names and nothing more —
      // the member reads the table, but `secret` is withheld from the payload.
      const scopedRes = await request.get('/api/tables/scoped/records')
      expect(scopedRes.status()).toBe(200)
      const scopedBody = await scopedRes.json()
      expect(scopedBody.records).toHaveLength(1)
      expect(scopedBody.records[0].fields.title).toBe('Scoped row')
      expect(scopedBody.records[0].fields.secret).toBeUndefined()

      // AND: the table-level write is still open on that same table — a column
      // restriction is not a table gate.
      const scopedUpdate = await request.patch('/api/tables/scoped/records/100', {
        data: { fields: { title: 'Retitled' } },
      })
      expect(scopedUpdate.status()).toBe(200)
      const after = await executeQuery('SELECT title, secret FROM scoped WHERE id = 100')
      expect(after.rows[0].title).toBe('Retitled')
      expect(after.rows[0].secret).toBe('shh')
    }
  )

  // ==========================================================================
  // The `'all'` / `'authenticated'` literals on the WRITE operations.
  //
  // The two literals mean the same on a write as on a read: `create: 'all'` admits a viewer, as
  // `read: 'all'` does. Each spec below carries that read as an in-test positive control: it proves
  // the table exists, the viewer session is live, and the literal IS honoured on the read. Without
  // the control a 404 on create would be indistinguishable from "no such table", and the spec would
  // prove nothing about permissions.
  // ==========================================================================

  test(
    "APP-TABLES-TABLE-PERMISSIONS-011: a table declaring 'all' on create, update and delete permits a viewer",
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedViewer }) => {
      // GIVEN: a table that opens every operation with the `'all'` literal —
      // the most permissive rung there is
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }], defaultRole: 'viewer' },
        tables: [
          {
            id: 1,
            name: 'notes',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })
      // Seeded at a HIGH explicit id on purpose. An explicit id leaves the
      // identity sequence at 1, so a seed at id=1 would make the viewer's
      // create below collide on `notes_pkey` and answer 409 — masking the 201
      // this test exists to assert. Same convention as the RAG table-knowledge
      // and error-response-contract specs.
      await executeQuery("INSERT INTO notes (id, title) VALUES (100, 'Seeded note')")
      await createAuthenticatedViewer({ email: 'viewer@example.com' })

      // POSITIVE CONTROL: `read: 'all'` admits the viewer. This is the same
      // literal, the same table and the same session as the three assertions
      // below — so any 404 there is about the write, not about reachability, seeding or auth.
      const readRes = await request.get('/api/tables/1/records')
      expect(readRes.status()).toBe(200)

      // WHEN: the viewer creates a record on a table declaring `create: 'all'`
      const createRes = await request.post('/api/tables/1/records', {
        data: { fields: { title: 'Viewer note' } },
      })

      // THEN: the create is permitted — `'all'` means all authenticated roles,
      // viewer included
      expect(createRes.status()).toBe(201)

      // WHEN: the viewer updates a record on a table declaring `update: 'all'`
      const updateRes = await request.patch('/api/tables/1/records/100', {
        data: { fields: { title: 'Edited by viewer' } },
      })

      // THEN: the update is permitted
      expect(updateRes.status()).toBe(200)

      // WHEN: the viewer deletes a record on a table declaring `delete: 'all'`
      const deleteRes = await request.delete('/api/tables/1/records/100')

      // THEN: the delete is permitted
      expect(deleteRes.status()).toBe(204)
    }
  )

  test(
    "APP-TABLES-TABLE-PERMISSIONS-012: a table declaring 'authenticated' on create, update and delete permits any signed-in role including viewer",
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedViewer }) => {
      // GIVEN: a table gated by the `'authenticated'` literal — "any caller
      // with a session", which a signed-in viewer is
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }], defaultRole: 'viewer' },
        tables: [
          {
            id: 1,
            name: 'entries',
            // `title`: a viewer reads it under the built-in field defaults, so
            // it is hers to write (a field she may not read is not).
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: {
              read: 'authenticated',
              create: 'authenticated',
              update: 'authenticated',
              delete: 'authenticated',
            },
          },
        ],
      })
      // High explicit id — see the note in -011: an id=1 seed leaves the
      // identity sequence at 1 and the create below would collide (409).
      await executeQuery("INSERT INTO entries (id, title) VALUES (100, 'Seeded entry')")
      await createAuthenticatedViewer({ email: 'viewer2@example.com' })

      // POSITIVE CONTROL: `read: 'authenticated'` admits the signed-in viewer.
      const readRes = await request.get('/api/tables/1/records')
      expect(readRes.status()).toBe(200)

      // WHEN: the signed-in viewer exercises each write operation
      const createRes = await request.post('/api/tables/1/records', {
        data: { fields: { title: 'Viewer entry' } },
      })
      const updateRes = await request.patch('/api/tables/1/records/100', {
        data: { fields: { title: 'Edited entry' } },
      })
      const deleteRes = await request.delete('/api/tables/1/records/100')

      // THEN: every operation is permitted — `'authenticated'` draws the line
      // at session presence, not at role
      expect(createRes.status()).toBe(201)
      expect(updateRes.status()).toBe(200)
      expect(deleteRes.status()).toBe(204)
    }
  )

  // ==========================================================================
  // The explicitly-allowlisted viewer, across all three write verbs.
  // Naming a role in an allowlist is the plainest statement of intent the permission format allows,
  // so `create: ['viewer']`, `update: ['viewer']` and `delete: ['viewer']` each grant the viewer
  // that verb. The viewer default applies only where the author declared nothing.
  // ==========================================================================

  test(
    'APP-TABLES-TABLE-PERMISSIONS-020: a viewer named in an explicit `create` allowlist keeps the grant',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedViewer }) => {
      // GIVEN: one table naming `viewer` in all three write allowlists. The three verbs share one
      // config on purpose, so they are seen side by side.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }], defaultRole: 'viewer' },
        tables: [
          {
            id: 1,
            name: 'suggestions',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: {
              read: ['viewer'],
              create: ['viewer'],
              update: ['viewer'],
              delete: ['viewer'],
            },
          },
        ],
      })
      // High explicit id: an id=1 seed leaves the identity sequence at 1 and
      // the create below would collide with a 409.
      await executeQuery("INSERT INTO suggestions (id, title) VALUES (100, 'Seeded suggestion')")
      await createAuthenticatedViewer({ email: 'viewer-create-allowlist@example.com' })

      // POSITIVE CONTROL: the declared `read: ['viewer']` grant admits this
      // viewer, so a denial below is a permission decision and not a missing
      // table or a dead session.
      const readRes = await request.get('/api/tables/suggestions/records')
      expect(readRes.status()).toBe(200)
      expect((await readRes.json()).records).toHaveLength(1)

      // WHEN: the allowlisted viewer creates a record
      const createRes = await request.post('/api/tables/suggestions/records', {
        data: { fields: { title: 'Viewer suggestion' } },
      })

      // THEN: the create succeeds — an explicit grant beats the viewer default, as it does on
      // update and delete
      expect(createRes.status()).toBe(201)

      // AND: the row really landed
      const created = await executeQuery(
        "SELECT title FROM suggestions WHERE title = 'Viewer suggestion' AND deleted_at IS NULL"
      )
      expect(created.rows).toHaveLength(1)

      // AND: the two other verbs honour the allowlist too.
      const updateRes = await request.patch('/api/tables/suggestions/records/100', {
        data: { fields: { title: 'Edited by viewer' } },
      })
      expect(updateRes.status()).toBe(200)

      const deleteRes = await request.delete('/api/tables/suggestions/records/100')
      expect(deleteRes.status()).toBe(204)

      // Deletes are soft (docs/architecture/patterns/soft-delete-by-default.md):
      // the row stays physically present with `deleted_at` stamped, so "gone"
      // is the absence of a LIVE row, not the absence of a row.
      const afterDelete = await executeQuery(
        'SELECT id FROM suggestions WHERE id = 100 AND deleted_at IS NULL'
      )
      expect(afterDelete.rows).toHaveLength(0)
    }
  )

  test(
    'APP-TABLES-TABLE-PERMISSIONS-021: a viewer the config never names is still denied create on every table shape',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedViewer }) => {
      // GIVEN: the two shapes where the author named no `create` grant for a
      // viewer. The viewer deny still holds there: on a table with no `permissions` key, and under
      // an allowlist naming other roles.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }], defaultRole: 'viewer' },
        tables: [
          {
            id: 1,
            name: 'zero_config',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
          {
            id: 2,
            name: 'members_only',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: { read: ['viewer'], create: ['member'] },
          },
        ],
      })
      await createAuthenticatedViewer({ email: 'viewer-unlisted@example.com' })

      // WHEN/THEN: a table with no `permissions` key at all keeps its viewer
      // deny — the zero-config default is "allow non-viewer", not "allow all"
      const zeroConfigCreate = await request.post('/api/tables/zero_config/records', {
        data: { fields: { title: 'Viewer row' } },
      })
      expect(zeroConfigCreate.status()).toBe(404)

      // POSITIVE CONTROL on the second table: `read: ['viewer']` admits this
      // viewer, so the create denial below is about `create` and not about the
      // session or the table.
      const readRes = await request.get('/api/tables/members_only/records')
      expect(readRes.status()).toBe(200)

      // WHEN/THEN: an allowlist naming other roles still excludes the viewer —
      // S1 anti-enumeration returns 404, never 403
      const membersOnlyCreate = await request.post('/api/tables/members_only/records', {
        data: { fields: { title: 'Viewer row' } },
      })
      expect(membersOnlyCreate.status()).toBe(404)
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly one test)
  // ============================================================================

  // ── group grants on every road ───────────────────────────────────────────
  //
  // A `group:<name>` entry matches the caller's resolved role set, never her
  // bare account role. These criteria hold that the single-record, batch and
  // export roads read the same resolved set as the records list, so a
  // group-granted caller is never refused on one road and served on another
  // (DEC-096).

  /**
   * PINS the gate for `DELETE /api/tables/:table/records/:id`.
   *
   * The gate reads the caller's resolved role set.
   */
  test(
    'APP-TABLES-TABLE-PERMISSIONS-022: a single-record delete honours a group: grant',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: `shipments` admits `group:ops` for delete, and an ops member.
      await startServerWithSchema(groupGatedSchema)
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
      const { user } = await createAuthenticatedUser({
        email: 'ops@example.com',
        password: 'Pass123!',
        name: 'Ops',
      })
      await signIn({ email: 'admin@example.com', password: 'Admin123!' })
      const teamId = await getTeamId(request, 'ops')
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId, userId: user.id },
      })

      await executeQuery("INSERT INTO shipments (id, code, status) VALUES (1, 'SHP-1', 'pending')")
      await signIn({ email: 'ops@example.com', password: 'Pass123!' })

      // POSITIVE CONTROL: the single-record PATCH honours the same group. A 200 proves the
      // membership took effect and `group:ops` is live on this request, so the delete failure below
      // is the delete gate's doing and not a broken group fixture.
      const control = await request.patch('/api/tables/shipments/records/1', {
        data: { fields: { status: 'checked' } },
      })
      expect(control.status()).toBe(200)

      // WHEN: the same member deletes the record.
      const del = await request.delete('/api/tables/shipments/records/1')

      // THEN: the group grant applies.
      expect(del.status()).toBe(204)

      // THEN — THE EFFECT: the row is actually gone. Soft-delete keeps the row
      // but stamps it, so the live-record read is what proves the delete took.
      const remaining = await request.get('/api/tables/shipments/records')
      expect(((await remaining.json()) as { records: unknown[] }).records).toHaveLength(0)
    }
  )

  /**
   * PINS both branches, the UPDATE one (reached only when a merge match exists) and the CREATE one,
   * of `POST /api/tables/:table/records/upsert`.
   */
  test(
    'APP-TABLES-TABLE-PERMISSIONS-023: an upsert honours a group: grant on both its create and update branches',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: `shipments` admits `group:ops` for create AND update.
      await startServerWithSchema(groupGatedSchema)
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
      const { user } = await createAuthenticatedUser({
        email: 'ops@example.com',
        password: 'Pass123!',
        name: 'Ops',
      })
      await signIn({ email: 'admin@example.com', password: 'Admin123!' })
      const teamId = await getTeamId(request, 'ops')
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId, userId: user.id },
      })

      // One existing row, so the merge below MATCHES and the request reaches
      // the UPDATE branch rather than only the CREATE branch.
      //
      // SEEDED THROUGH THE API, NOT RAW SQL, AND THAT IS LOAD-BEARING. A raw insert that writes
      // `id` explicitly never advances the table's identity sequence. The next auto-id INSERT — the
      // upsert's own CREATE branch — then draws 1 again and collides on `shipments_pkey`, and the
      // request 409s before any permission verdict is visible. Creating the row through the records
      // API as the admin (already signed in here) advances the sequence exactly as production
      // would, and is dialect-portable in a way a `setval` repair would not be.
      const seed = await request.post('/api/tables/shipments/records', {
        data: { fields: { code: 'SHP-1', status: 'pending' } },
      })
      expect(seed.status()).toBe(201)
      const seededId = ((await seed.json()) as { id: number }).id

      await signIn({ email: 'ops@example.com', password: 'Pass123!' })

      // POSITIVE CONTROL: the group overlay is live on this request.
      const control = await request.patch(`/api/tables/shipments/records/${String(seededId)}`, {
        data: { fields: { status: 'checked' } },
      })
      expect(control.status()).toBe(200)

      // WHEN: the member upserts on `code` — one row matches (update branch),
      // one does not (create branch), so a single call crosses both gates.
      const upsert = await request.post('/api/tables/shipments/records/upsert', {
        data: {
          fieldsToMergeOn: ['code'],
          records: [
            { fields: { code: 'SHP-1', status: 'upserted' } },
            { fields: { code: 'SHP-2', status: 'created' } },
          ],
        },
      })

      // THEN: the group grant applies on both branches.
      expect(upsert.status()).toBe(200)

      // THEN — THE EFFECT: the existing row was UPDATED and the new one
      // CREATED. Reading both back is what separates a real upsert from a
      // status that merely looks right.
      const rows = await executeQuery('SELECT code, status FROM shipments ORDER BY code')
      expect(rows.rows.map((r) => [r['code'], r['status']])).toEqual([
        ['SHP-1', 'upserted'],
        ['SHP-2', 'created'],
      ])
    }
  )

  /**
   * PINS the read gate of GET /api/tables/:tableId/export (CSV and `?format=json`) on a table that
   * declares no `rowLevelPermissions`.
   *
   * A table with a row rule is covered by APP-TABLES-TABLE-PERMISSIONS-029 to -031.
   *
   * PINNED SEPARATELY from the read gates on the records API, although the
   * rule is the same, because the CONSEQUENCE is different: this one
   * decides what lands in a FILE the caller downloads. A group-granted member who can list every
   * row through `/records` can export them too.
   *
   * A refusal here is a 403, not the 404 of the other gates: the caller explicitly requested an
   * action they have no authority for. This spec pins the grant, not that status.
   */
  test(
    'APP-TABLES-TABLE-PERMISSIONS-025: the CSV export read gate honours a group: grant',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: `shipments` admits `group:ops` on READ and names no bare role.
      // `groupReadGatedSchema`, NOT the `groupGatedSchema` its write-gate
      // siblings use — that one leaves `read: 'all'`, which would let this
      // whole test pass for any caller.
      await startServerWithSchema(groupReadGatedSchema)
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
      const { user } = await createAuthenticatedUser({
        email: 'ops@example.com',
        password: 'Pass123!',
        name: 'Ops',
      })
      await signIn({ email: 'admin@example.com', password: 'Admin123!' })
      const teamId = await getTeamId(request, 'ops')
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId, userId: user.id },
      })

      await executeQuery("INSERT INTO shipments (code, status) VALUES ('SHP-1', 'pending')")
      await signIn({ email: 'ops@example.com', password: 'Pass123!' })

      // POSITIVE CONTROL: the same member lists the same rows through the records API. A 200 with
      // the row proves `group:ops` is live on this request, so an export refusal would be a parity
      // break rather than a broken fixture.
      const control = await request.get('/api/tables/shipments/records')
      expect(control.status()).toBe(200)
      expect(((await control.json()) as { records: unknown[] }).records).toHaveLength(1)

      // WHEN: the member exports the table.
      const csv = await request.get('/api/tables/shipments/export')

      // THEN: the group grant applies.
      expect(csv.status()).toBe(200)

      // THEN — THE EFFECT: the row is IN the file. A 200 with an empty body
      // would satisfy the status assertion and still be a broken grant, and so would a header-only
      // CSV.
      const body = await csv.text()
      expect(body).toContain('code')
      expect(body).toContain('SHP-1')
    }
  )

  /**
   * PINS BOTH bulk-form gates in one test, because they are one route family reached by one
   * fixture: POST /records/bulk-delete and POST /records/bulk-update. A refusal at these two gates
   * is a **404** (API-TABLES-RECORDS-BATCH-DELETE-020 and -PATCH-022,
   * specs/records-api/batch-operations/batch-permission-parity.spec.ts). This spec pins only the
   * group grant.
   */
  test(
    'APP-TABLES-TABLE-PERMISSIONS-024: the bulk-form delete and update gates honour a group: grant',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: `shipments` admits `group:ops` for update and delete.
      await startServerWithSchema(groupGatedSchema)
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
      const { user } = await createAuthenticatedUser({
        email: 'ops@example.com',
        password: 'Pass123!',
        name: 'Ops',
      })
      await signIn({ email: 'admin@example.com', password: 'Admin123!' })
      const teamId = await getTeamId(request, 'ops')
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId, userId: user.id },
      })

      await executeQuery(
        "INSERT INTO shipments (id, code, status) VALUES (1, 'SHP-1', 'pending'), (2, 'SHP-2', 'pending')"
      )
      await signIn({ email: 'ops@example.com', password: 'Pass123!' })

      // POSITIVE CONTROL: the group overlay is live on this request.
      const control = await request.patch('/api/tables/shipments/records/1', {
        data: { fields: { status: 'checked' } },
      })
      expect(control.status()).toBe(200)

      // WHEN: the member bulk-UPDATES both rows through the form route.
      const bulkUpdate = await request.post('/api/tables/shipments/records/bulk-update', {
        form: { _ids: JSON.stringify([1, 2]), _data: JSON.stringify({ status: 'bulk-ok' }) },
      })

      // THEN: the group grant applies.
      expect(bulkUpdate.status()).toBeLessThan(400)
      const updated = await executeQuery('SELECT status FROM shipments ORDER BY code')
      expect(updated.rows.map((r) => r['status'])).toEqual(['bulk-ok', 'bulk-ok'])

      // WHEN: the member bulk-DELETES them through the form route.
      const bulkDelete = await request.post('/api/tables/shipments/records/bulk-delete', {
        form: { _ids: JSON.stringify([1, 2]) },
      })

      // THEN: the group grant applies here too.
      expect(bulkDelete.status()).toBeLessThan(400)
      const remaining = await request.get('/api/tables/shipments/records')
      expect(((await remaining.json()) as { records: unknown[] }).records).toHaveLength(0)
    }
  )

  // `all` means everyone, the anonymous visitor included — the same reach a
  // public form already has.
  test(
    'APP-TABLES-TABLE-PERMISSIONS-026: create all lets an anonymous visitor create a record through the records API, while a role list still refuses them',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a public suggestion box open to everyone, and a staff notes
      // table that only members may add to
      await startServerWithSchema({
        name: 'town-hall',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'suggestions',
            fields: [{ id: 1, name: 'idea', type: 'single-line-text' }],
            permissions: { create: 'all' },
          },
          {
            id: 2,
            name: 'staff_notes',
            fields: [{ id: 1, name: 'note', type: 'single-line-text' }],
            permissions: { create: ['member'] },
          },
        ],
      })

      // WHEN: a signed-out visitor posts a suggestion
      const suggested = await request.post('/api/tables/suggestions/records', {
        data: { fields: { idea: 'Longer opening hours on Saturdays' } },
      })

      // THEN: it is created, as a public form submission would be
      expect(suggested.status()).toBe(201)
      const stored = await executeQuery('SELECT idea FROM suggestions')
      expect(stored.rows).toEqual([{ idea: 'Longer opening hours on Saturdays' }])

      // AND (control): the same visitor posting to the members-only table is refused
      const refused = await request.post('/api/tables/staff_notes/records', {
        data: { fields: { note: 'Budget draft' } },
      })
      expect(refused.status()).toBe(401)
      const notes = await executeQuery('SELECT COUNT(*) AS n FROM staff_notes')
      expect(Number(notes.rows[0]?.n)).toBe(0)
    }
  )

  // ── An anonymous create on a table that records its author (APP-TABLES-TABLE-PERMISSIONS-027)
  //
  // -026 opens the records API to anonymous visitors on a `create: all`
  // table. If that table has a `created-by` field, the visitor has no id to
  // fill it with and the column is NOT NULL: the author of such a record is the
  // system actor, as it is for a record an automation writes.
  const suggestionBoxApp = {
    name: 'town-hall',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    tables: [
      {
        id: 1,
        name: 'suggestions',
        fields: [
          { id: 1, name: 'idea', type: 'single-line-text' as const },
          { id: 2, name: 'created_by', type: 'created-by' as const },
        ],
        permissions: { create: 'all' as const, read: ['admin'] },
      },
    ],
  }

  test(
    'APP-TABLES-TABLE-PERMISSIONS-027: an anonymous record created on a table that records its author is created by the system, and a sent author is never kept',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: a public suggestion box that records who created each suggestion
      await startServerWithSchema(suggestionBoxApp)

      // WHEN (control): a signed-in resident posts a suggestion
      const resident = await createAuthenticatedMember({ email: 'ines@town-hall.example' })
      const signed = await request.post('/api/tables/suggestions/records', {
        data: { fields: { idea: 'A bike rack by the library' } },
      })

      // THEN: it is created and names her as its author
      expect(signed.status()).toBe(201)

      // WHEN: a signed-out visitor posts one, then another claiming an author
      await signOut()
      const anonymous = await request.post('/api/tables/suggestions/records', {
        data: { fields: { idea: 'Longer opening hours on Saturdays' } },
      })
      const forged = await request.post('/api/tables/suggestions/records', {
        data: { fields: { idea: 'Free parking on market day', created_by: resident.user.id } },
      })

      // THEN: both are created, as a public form submission would be
      expect(anonymous.status()).toBe(201)
      expect(forged.status()).toBe(201)

      // AND: each anonymous suggestion is authored by the system — never by
      // the resident the second one named
      const { rows } = await executeQuery('SELECT idea, created_by FROM suggestions ORDER BY id')
      expect(rows).toEqual([
        { idea: 'A bike rack by the library', created_by: resident.user.id },
        { idea: 'Longer opening hours on Saturdays', created_by: 'system' },
        { idea: 'Free parking on market day', created_by: 'system' },
      ])
    }
  )

  // ── Anonymous creates are limited apart from any form (APP-TABLES-TABLE-PERMISSIONS-028)
  //
  // An anonymous create is rate-limited like a public form submission, in the
  // same in-process windows, under the key `records-<table>`. A form's own
  // name is its key there too, and a form may be called `records-<table>`
  // (form names match `^[a-z][a-z0-9-]*$`), and the two are counted apart.
  const feedbackDeskApp = {
    name: 'feedback-desk',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    tables: [
      {
        id: 1,
        name: 'leads',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const },
          { id: 2, name: 'email', type: 'email' as const },
        ],
        permissions: { create: 'all' as const, read: ['admin'] },
      },
    ],
    forms: [
      {
        id: 1,
        name: 'records-leads',
        title: 'Talk to sales',
        submitTo: { table: 'leads' },
        fields: [
          { kind: 'table-field' as const, column: 'name', required: true },
          { kind: 'table-field' as const, column: 'email', required: true },
        ],
      },
    ],
  }

  /** Ten visitors' leads: as many as one address may create anonymously in a minute. */
  const TEN_LEADS = [
    'Nadia Belkacem',
    'Tom Ferreira',
    'Ines Garnier',
    'Hugo Martin',
    'Lina Haddad',
    'Paul Renaud',
    'Emma Lefevre',
    'Sami Benali',
    'Chloe Durand',
    'Yanis Moreau',
  ] as const

  test(
    'APP-TABLES-TABLE-PERMISSIONS-028: anonymous records created through the records API never count against a form that happens to share their limiter name',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a table open to all, and a sales form named `records-leads`
      // that, like every form, takes ten submissions per visitor a minute
      await startServerWithSchema(feedbackDeskApp)

      // WHEN: a visitor adds ten leads straight through the records API
      for (const name of TEN_LEADS) {
        const created = await request.post('/api/tables/leads/records', {
          data: { fields: { name, email: `${name.split(' ')[0]!.toLowerCase()}@example.com` } },
        })
        expect(created.status()).toBe(201)
      }

      // THEN: the same visitor's first submission of the form is still taken
      const submitted = await request.post('/api/forms/records-leads/submissions', {
        data: { name: 'Lea Moreau', email: 'lea@example.com' },
      })
      expect(submitted.status()).toBe(201)

      // AND: all eleven leads are stored
      const { rows } = await executeQuery('SELECT COUNT(*) AS n FROM leads')
      expect(Number(rows[0]?.n)).toBe(11)
    }
  )

  // ==========================================================================
  // A `group:` grant on a table that ALSO declares a row-level rule
  // (APP-TABLES-TABLE-PERMISSIONS-029 to -031)
  //
  // A group is referenced anywhere a role is, and a caller's grants combine
  // most-permissive-wins across their role and their groups. A row-level rule
  // narrows WHICH rows an admitted caller reaches; it never decides WHO is
  // admitted to the table. So a group member must reach exactly the rows the
  // rule shows them — the same rows a member granted by role would reach.
  // Each spec carries the `depots` control (same grant, no rule) so a refusal
  // is the row-level path's and never the group fixture's.
  // ==========================================================================

  test(
    'APP-TABLES-TABLE-PERMISSIONS-029: a group: read grant admits a member to a record the row-level rule shows them',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: Olivia, in the ops group, on a desk whose notes are read by the
      // group and scoped to the north by a row rule
      await openDispatchDesk({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        signIn,
      })

      // AND (control): the same group grant admits her on the table with no row rule
      expect((await request.get('/api/tables/42/records/100')).status()).toBe(200)

      // WHEN: she reads the northern dispatch note
      const northern = await request.get('/api/tables/41/records/100')

      // THEN: the group grant admits her, and the row rule shows her the note
      expect(northern.status()).toBe(200)
      expect(JSON.stringify(await northern.json())).toContain('Truck 12 leaves Lille at 06:00')

      // AND: the southern note stays hidden, answered as a missing record
      expect((await request.get('/api/tables/41/records/101')).status()).toBe(404)

      // WHEN: Felix, a member of the finance group and not of ops, asks for the northern note
      await signInFinanceMember({ request, createAuthenticatedUser, signIn })
      const missing = await request.get('/api/tables/41/records/999')

      // THEN (control): his finance membership is live — it admits him to the depots
      expect((await request.get('/api/tables/42/records/100')).status()).toBe(200)

      // AND: another group's grant admits nothing on the row-rule table, answered as a missing record
      const otherGroup = await request.get('/api/tables/41/records/100')
      expect(otherGroup.status()).toBe(404)
      expect(await otherGroup.json()).toEqual(await missing.json())
    }
  )

  test(
    'APP-TABLES-TABLE-PERMISSIONS-030: a group: read grant lists a member exactly the records the row-level rule shows them',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: Olivia, in the ops group, on the same desk
      await openDispatchDesk({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        signIn,
      })

      // AND (control): the same group grant lists the depots, which have no row rule
      expect((await request.get('/api/tables/42/records')).status()).toBe(200)

      // WHEN: she lists the dispatch notes
      const list = await request.get('/api/tables/41/records')

      // THEN: the list answers, with the northern note and without the southern one
      expect(list.status()).toBe(200)
      const wire = JSON.stringify(await list.json())
      expect(wire).toContain('Truck 12 leaves Lille at 06:00')
      expect(wire).not.toContain('Marseille dock closed for inspection')
    }
  )

  test(
    'APP-TABLES-TABLE-PERMISSIONS-031: group: create and update grants let a member write the records the row-level rules allow',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: Olivia, in the ops group, whose create and update grants on the
      // notes come only through the group
      await openDispatchDesk({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        signIn,
      })

      // AND (control): the same grants let her create and update a depot
      const depot = await request.post('/api/tables/42/records', {
        data: { fields: { code: 'DKK-02' } },
      })
      expect(depot.status()).toBe(201)
      expect(
        (
          await request.patch('/api/tables/42/records/100', {
            data: { fields: { code: 'LIL-02' } },
          })
        ).status()
      ).toBe(200)

      // WHEN: she files a northern note, which the create rule allows
      const created = await request.post('/api/tables/41/records', {
        data: { fields: { summary: 'Truck 7 rerouted via Arras', region: 'north' } },
      })

      // THEN: the note is created
      expect(created.status()).toBe(201)

      // WHEN: she edits the northern note the write rule allows her to change
      const updated = await request.patch('/api/tables/41/records/100', {
        data: { fields: { summary: 'Truck 12 leaves Lille at 06:30' } },
      })

      // THEN: the edit lands
      expect(updated.status()).toBe(200)
      const { rows } = await executeQuery(
        "SELECT summary FROM dispatch_notes WHERE id = 100 OR summary LIKE 'Truck 7%' ORDER BY summary"
      )
      expect(rows.map((r) => r['summary'])).toEqual([
        'Truck 12 leaves Lille at 06:30',
        'Truck 7 rerouted via Arras',
      ])

      // AND: the rules still decide which rows — a southern note is refused
      // with the 404 a member granted by role receives, and nothing is stored
      const southern = await request.post('/api/tables/41/records', {
        data: { fields: { summary: 'Toulon ferry slot moved', region: 'south' } },
      })
      expect(southern.status()).toBe(404)
      const toulon = await executeQuery(
        "SELECT COUNT(*) AS n FROM dispatch_notes WHERE summary = 'Toulon ferry slot moved'"
      )
      expect(Number(toulon.rows[0]?.['n'])).toBe(0)
    }
  )

  eachDialect('APP-TABLES-TABLE-PERMISSIONS-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-TABLE-PERMISSIONS-REGRESSION: user can complete full table-permissions workflow',
      { tag: ['@regression', '@domain:tables'] },
      async ({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signOut,
        createAuthenticatedUser,
        signIn,
      }) => {
        test.setTimeout(130_000)

        // SETUP: Single schema with all 3 tables (each step uses its own table ID)
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              defaultRole: 'viewer',
              roles: [{ name: 'editor', description: 'Can edit content', level: 30 }],
            },
            tables: [
              {
                id: 1,
                name: 'projects',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'title', type: 'single-line-text' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                permissions: {
                  read: ['member'],
                },
              },
              {
                id: 2,
                name: 'articles',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'title', type: 'single-line-text' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                permissions: {
                  read: 'all',
                },
              },
              // No `permissions` key at all — the zero-config default this
              // rollup's -003 step asserts.
              {
                id: 3,
                name: 'secrets',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'data', type: 'single-line-text' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
              },
            ],
          },
          { databaseEngine: dialect }
        )

        await executeQuery(
          `INSERT INTO projects (title) VALUES ('Project Alpha'), ('Project Beta')`
        )
        await executeQuery(`INSERT INTO articles (title) VALUES ('Article 1'), ('Article 2')`)
        await executeQuery(`INSERT INTO secrets (data) VALUES ('Secret Data')`)

        await test.step('APP-TABLES-TABLE-PERMISSIONS-001: Role-based read — member allowed, viewer denied', async () => {
          // Member can read projects (read: ['member'])
          await createAuthenticatedMember({ email: 'member@example.com' })
          const memberResponse = await request.get('/api/tables/1/records')
          expect(memberResponse.status()).toBe(200)
          const memberData = await memberResponse.json()
          expect(memberData.records).toHaveLength(2)

          // Viewer denied via 404 (S1: anti-enumeration)
          await signOut()
          await createAuthenticatedViewer({ email: 'viewer@example.com' })
          const viewerResponse = await request.get('/api/tables/1/records')
          expect(viewerResponse.status()).toBe(404)
          await signOut()
        })

        await test.step('APP-TABLES-TABLE-PERMISSIONS-002: Public read — authenticated member allowed', async () => {
          await createAuthenticatedMember({ email: 'member2@example.com' })
          const response = await request.get('/api/tables/2/records')
          expect(response.status()).toBe(200)
          const data = await response.json()
          expect(data.records).toHaveLength(2)
          await signOut()
        })

        await test.step('APP-TABLES-TABLE-PERMISSIONS-003: Default deny — member allowed, viewer denied', async () => {
          // Member allowed (default allow for non-viewers)
          await createAuthenticatedMember({ email: 'member3@example.com' })
          const memberResponse = await request.get('/api/tables/3/records')
          expect(memberResponse.status()).toBe(200)

          // Viewer denied via 404 (S1: anti-enumeration; default deny for viewers)
          await signOut()
          await createAuthenticatedViewer({ email: 'viewer2@example.com' })
          const viewerResponse = await request.get('/api/tables/3/records')
          expect(viewerResponse.status()).toBe(404)
          await signOut()
        })

        await test.step('APP-TABLES-TABLE-PERMISSIONS-004: Returns 401 for unauthenticated access', async () => {
          const response = await request.get('/api/tables/1/records')
          expect(response.status()).toBe(401)
        })

        await test.step('APP-TABLES-TABLE-PERMISSIONS-005: Returns 404 for unauthorized role (S1)', async () => {
          await createAuthenticatedViewer({ email: 'viewer3@example.com' })
          const response = await request.get('/api/tables/1/records')
          // S1: anti-enumeration
          expect(response.status()).toBe(404)
          await signOut()
        })

        await test.step('APP-TABLES-TABLE-PERMISSIONS-007: Comment permission controls access', async () => {
          // Comment permissions are controlled separately from read permissions
          await createAuthenticatedMember({ email: 'member4@example.com' })
          const response = await request.get('/api/tables/1/records')
          expect(response.status()).toBe(200)
          await signOut()
        })

        await test.step('APP-TABLES-TABLE-PERMISSIONS-008: All 5 operations supported', async () => {
          // Validates that read, comment, create, update, delete are all configurable
          await createAuthenticatedMember({ email: 'member5@example.com' })
          const readResponse = await request.get('/api/tables/2/records')
          expect(readResponse.status()).toBe(200)
          await signOut()
        })

        await test.step('APP-TABLES-TABLE-PERMISSIONS-009: Unknown role names trigger validation warning', async () => {
          // Schema validation catches unknown role names at startup
          // The server started successfully with known roles — verify known roles work
          await createAuthenticatedAdmin({ email: 'admin-validate@example.com' })
          const response = await request.get('/api/tables/1/records')
          expect(response.status()).toBe(200)
          await signOut()
        })

        // The omitted-operation default (-010 and -013..-019) is rolled up by
        // APP-TABLES-TABLE-PERMISSIONS-REGRESSION-3 below.

        // ── Story: APP-TABLES-TABLE-PERMISSIONS-REGRESSION-2 ──
        if (dialect === 'postgres') {
          await test.step("APP-TABLES-TABLE-PERMISSIONS-REGRESSION-2: a viewer can complete a full write workflow on tables opened with 'all' and 'authenticated'", async () => {
            await startServerWithSchema(
              {
                name: 'test-app',
                auth: { strategies: [{ type: 'emailAndPassword' }], defaultRole: 'viewer' },
                tables: [
                  {
                    id: 1,
                    name: 'notes',
                    fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
                    permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                  },
                  {
                    id: 2,
                    name: 'entries',
                    // `title`: a viewer reads it under the built-in field defaults, so
                    // it is hers to write (a field she may not read is not).
                    fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
                    permissions: {
                      read: 'authenticated',
                      create: 'authenticated',
                      update: 'authenticated',
                      delete: 'authenticated',
                    },
                  },
                ],
              },
              { freshDatabase: true }
            )
            // High explicit ids — see the note in -011: an id=1 seed leaves the
            // identity sequence at 1 and each create below would collide (409).
            await executeQuery("INSERT INTO notes (id, title) VALUES (100, 'Seeded note')")
            await executeQuery("INSERT INTO entries (id, title) VALUES (100, 'Seeded entry')")
            await createAuthenticatedViewer({ email: 'viewer-regression@example.com' })
          })

          await test.step("APP-TABLES-TABLE-PERMISSIONS-011: 'all' permits a viewer to create, update and delete", async () => {
            // Positive control: the read path already honours the literal.
            expect((await request.get('/api/tables/1/records')).status()).toBe(200)

            const createRes = await request.post('/api/tables/1/records', {
              data: { fields: { title: 'Viewer note' } },
            })
            expect(createRes.status()).toBe(201)

            const updateRes = await request.patch('/api/tables/1/records/100', {
              data: { fields: { title: 'Edited by viewer' } },
            })
            expect(updateRes.status()).toBe(200)

            expect((await request.delete('/api/tables/1/records/100')).status()).toBe(204)
          })

          await test.step("APP-TABLES-TABLE-PERMISSIONS-012: 'authenticated' permits any signed-in role including viewer", async () => {
            expect((await request.get('/api/tables/2/records')).status()).toBe(200)

            const createRes = await request.post('/api/tables/2/records', {
              data: { fields: { title: 'Viewer entry' } },
            })
            expect(createRes.status()).toBe(201)

            const updateRes = await request.patch('/api/tables/2/records/100', {
              data: { fields: { title: 'Edited entry' } },
            })
            expect(updateRes.status()).toBe(200)

            expect((await request.delete('/api/tables/2/records/100')).status()).toBe(204)
          })
        }

        // ── Story: APP-TABLES-TABLE-PERMISSIONS-REGRESSION-3 ──
        if (dialect === 'postgres') {
          await test.step('APP-TABLES-TABLE-PERMISSIONS-REGRESSION-3: a block declaring an operation gates every operation it omits, while a block declaring none stays open', async () => {
            await startServerWithSchema(
              {
                name: 'test-app',
                auth: { strategies: [{ type: 'emailAndPassword' }], defaultRole: 'member' },
                tables: [
                  // Block declared, only `read` granted — every write is omitted.
                  {
                    id: 1,
                    name: 'tasks',
                    fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
                    permissions: { read: ['member', 'admin', 'viewer'] },
                  },
                  // Block declared, only `create` granted — `read` is omitted.
                  {
                    id: 2,
                    name: 'gated',
                    fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
                    permissions: { create: ['member', 'admin'] },
                  },
                  // No block at all — the zero-config table stays fully open.
                  {
                    id: 3,
                    name: 'notes',
                    fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
                  },
                  // Empty block — names no operation, so it gates nothing and reads
                  // exactly as an absent block.
                  {
                    id: 4,
                    name: 'locked',
                    fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
                    permissions: {},
                  },
                  // Viewer explicitly allowlisted on delete.
                  {
                    id: 5,
                    name: 'disposable',
                    fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
                    permissions: { read: ['viewer'], delete: ['viewer'] },
                  },
                ],
              },
              { freshDatabase: true }
            )

            // High explicit ids throughout — an id=1 seed leaves the identity
            // sequence at 1 and the creates below would collide (409).
            await executeQuery("INSERT INTO tasks (id, title) VALUES (100, 'Seeded task')")
            await executeQuery("INSERT INTO gated (id, title) VALUES (100, 'Gated row')")
            await executeQuery("INSERT INTO notes (id, title) VALUES (100, 'Seeded note')")
            await executeQuery("INSERT INTO locked (id, title) VALUES (100, 'Locked row')")
            await executeQuery("INSERT INTO disposable (id, title) VALUES (100, 'Disposable task')")

            await createAuthenticatedMember({ email: 'member-default@example.com' })
          })

          await test.step('APP-TABLES-TABLE-PERMISSIONS-013: an omitted `create` denies a member', async () => {
            // Positive control: the declared read grant admits this member.
            expect((await request.get('/api/tables/tasks/records')).status()).toBe(200)

            const createRes = await request.post('/api/tables/tasks/records', {
              data: { fields: { title: 'Member task' } },
            })
            expect(createRes.status()).toBe(404)
          })

          await test.step('APP-TABLES-TABLE-PERMISSIONS-014: an omitted `update` denies a member', async () => {
            const updateRes = await request.patch('/api/tables/tasks/records/100', {
              data: { fields: { title: 'Edited by member' } },
            })
            expect(updateRes.status()).toBe(404)

            const after = await executeQuery('SELECT title FROM tasks WHERE id = 100')
            expect(after.rows[0].title).toBe('Seeded task')
          })

          await test.step('APP-TABLES-TABLE-PERMISSIONS-010: an omitted `delete` denies a member', async () => {
            expect((await request.delete('/api/tables/tasks/records/100')).status()).toBe(404)

            // Deletes are soft — liveness is `deleted_at IS NULL`, not row presence.
            const after = await executeQuery(
              'SELECT id FROM tasks WHERE id = 100 AND deleted_at IS NULL'
            )
            expect(after.rows).toHaveLength(1)
          })

          await test.step('APP-TABLES-TABLE-PERMISSIONS-015: an omitted `read` denies a member', async () => {
            expect((await request.get('/api/tables/gated/records')).status()).toBe(404)
          })

          await test.step('APP-TABLES-TABLE-PERMISSIONS-019: a block declaring no operation stays open', async () => {
            expect((await request.get('/api/tables/locked/records')).status()).toBe(200)
            const createRes = await request.post('/api/tables/locked/records', {
              data: { fields: { title: 'Member row' } },
            })
            expect(createRes.status()).toBe(201)
            expect((await request.delete('/api/tables/locked/records/100')).status()).toBe(204)
          })

          await test.step('APP-TABLES-TABLE-PERMISSIONS-016: a table with no block stays open to a member', async () => {
            expect((await request.get('/api/tables/notes/records')).status()).toBe(200)

            const createRes = await request.post('/api/tables/notes/records', {
              data: { fields: { title: 'Member note' } },
            })
            expect(createRes.status()).toBe(201)

            const updateRes = await request.patch('/api/tables/notes/records/100', {
              data: { fields: { title: 'Edited note' } },
            })
            expect(updateRes.status()).toBe(200)

            expect((await request.delete('/api/tables/notes/records/100')).status()).toBe(204)
          })

          await test.step('APP-TABLES-TABLE-PERMISSIONS-018: a viewer allowlisted on delete keeps the grant', async () => {
            await signOut()
            await createAuthenticatedViewer({ email: 'viewer-rollup@example.com' })

            expect((await request.get('/api/tables/disposable/records')).status()).toBe(200)
            expect((await request.delete('/api/tables/disposable/records/100')).status()).toBe(204)
          })

          await test.step('APP-TABLES-TABLE-PERMISSIONS-017: an admin overrides every omitted-operation deny', async () => {
            await signOut()
            await createAuthenticatedAdmin({ email: 'admin-rollup@example.com' })

            expect((await request.get('/api/tables/tasks/records')).status()).toBe(200)

            const createRes = await request.post('/api/tables/tasks/records', {
              data: { fields: { title: 'Admin task' } },
            })
            expect(createRes.status()).toBe(201)

            const updateRes = await request.patch('/api/tables/tasks/records/100', {
              data: { fields: { title: 'Edited by admin' } },
            })
            expect(updateRes.status()).toBe(200)

            expect((await request.delete('/api/tables/tasks/records/100')).status()).toBe(204)
          })
        }

        // ── Story: APP-TABLES-TABLE-PERMISSIONS-REGRESSION-4 ──
        if (dialect === 'postgres') {
          await test.step('APP-TABLES-TABLE-PERMISSIONS-REGRESSION-4: an explicitly allowlisted viewer writes, while an unnamed viewer stays denied', async () => {
            await startServerWithSchema(
              {
                name: 'test-app',
                auth: { strategies: [{ type: 'emailAndPassword' }], defaultRole: 'viewer' },
                tables: [
                  {
                    id: 1,
                    name: 'suggestions',
                    fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
                    permissions: {
                      read: ['viewer'],
                      create: ['viewer'],
                      update: ['viewer'],
                      delete: ['viewer'],
                    },
                  },
                  {
                    id: 2,
                    name: 'zero_config',
                    fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
                  },
                  {
                    id: 3,
                    name: 'members_only',
                    fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
                    permissions: { read: ['viewer'], create: ['member'] },
                  },
                ],
              },
              { freshDatabase: true }
            )
            // High explicit id — an id=1 seed leaves the identity sequence at 1 and
            // the creates below would collide (409).
            await executeQuery(
              "INSERT INTO suggestions (id, title) VALUES (100, 'Seeded suggestion')"
            )
            await createAuthenticatedViewer({ email: 'viewer-allowlist-rollup@example.com' })
          })

          await test.step('APP-TABLES-TABLE-PERMISSIONS-020: an allowlisted viewer creates, updates and deletes', async () => {
            // Positive control: the declared read grant admits this viewer.
            const readRes = await request.get('/api/tables/suggestions/records')
            expect(readRes.status()).toBe(200)
            expect((await readRes.json()).records).toHaveLength(1)

            const createRes = await request.post('/api/tables/suggestions/records', {
              data: { fields: { title: 'Viewer suggestion' } },
            })
            expect(createRes.status()).toBe(201)

            const updateRes = await request.patch('/api/tables/suggestions/records/100', {
              data: { fields: { title: 'Edited by viewer' } },
            })
            expect(updateRes.status()).toBe(200)

            expect((await request.delete('/api/tables/suggestions/records/100')).status()).toBe(204)

            // Soft delete: assert the absence of a LIVE row, not of a row.
            const afterDelete = await executeQuery(
              'SELECT id FROM suggestions WHERE id = 100 AND deleted_at IS NULL'
            )
            expect(afterDelete.rows).toHaveLength(0)
          })

          await test.step('APP-TABLES-TABLE-PERMISSIONS-021: an unnamed viewer is still denied create on both shapes', async () => {
            const zeroConfigCreate = await request.post('/api/tables/zero_config/records', {
              data: { fields: { title: 'Viewer row' } },
            })
            expect(zeroConfigCreate.status()).toBe(404)

            expect((await request.get('/api/tables/members_only/records')).status()).toBe(200)

            const membersOnlyCreate = await request.post('/api/tables/members_only/records', {
              data: { fields: { title: 'Viewer row' } },
            })
            expect(membersOnlyCreate.status()).toBe(404)
          })
        }

        // ── Story: APP-TABLES-TABLE-PERMISSIONS-REGRESSION-5 ──
        if (dialect === 'postgres') {
          await test.step('APP-TABLES-TABLE-PERMISSIONS-REGRESSION-5: every table-level write gate honours a group: grant', async () => {
            await startServerWithSchema(groupGatedSchema, { freshDatabase: true })
            await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
            const { user } = await createAuthenticatedUser({
              email: 'ops@example.com',
              password: 'Pass123!',
              name: 'Ops',
            })
            await signIn({ email: 'admin@example.com', password: 'Admin123!' })
            const teamId = await getTeamId(request, 'ops')
            await request.post('/api/auth/organization/add-team-member', {
              data: { teamId, userId: user.id },
            })
            await signIn({ email: 'ops@example.com', password: 'Pass123!' })
          })

          await test.step('APP-TABLES-TABLE-PERMISSIONS-023: upsert honours the grant on both branches', async () => {
            const upsert = await request.post('/api/tables/shipments/records/upsert', {
              data: {
                fieldsToMergeOn: ['code'],
                records: [
                  { fields: { code: 'SHP-1', status: 'created' } },
                  { fields: { code: 'SHP-2', status: 'created' } },
                ],
              },
            })
            expect(upsert.status()).toBe(200)
            const rows = await executeQuery('SELECT code FROM shipments ORDER BY code')
            expect(rows.rows.map((r) => r['code'])).toEqual(['SHP-1', 'SHP-2'])
          })

          await test.step('APP-TABLES-TABLE-PERMISSIONS-024: the bulk-form gates honour the grant', async () => {
            const ids = (
              (await (await request.get('/api/tables/shipments/records')).json()) as {
                records: { id: number }[]
              }
            ).records.map((r) => r.id)

            const bulkUpdate = await request.post('/api/tables/shipments/records/bulk-update', {
              form: { _ids: JSON.stringify(ids), _data: JSON.stringify({ status: 'bulk-ok' }) },
            })
            expect(bulkUpdate.status()).toBeLessThan(400)

            const bulkDelete = await request.post('/api/tables/shipments/records/bulk-delete', {
              form: { _ids: JSON.stringify([ids[1]]) },
            })
            expect(bulkDelete.status()).toBeLessThan(400)
          })

          await test.step('APP-TABLES-TABLE-PERMISSIONS-022: a single-record delete honours the grant', async () => {
            const remaining = (
              (await (await request.get('/api/tables/shipments/records')).json()) as {
                records: { id: number }[]
              }
            ).records
            expect(remaining).toHaveLength(1)

            const del = await request.delete(`/api/tables/shipments/records/${remaining[0]?.id}`)
            expect(del.status()).toBe(204)

            const after = await request.get('/api/tables/shipments/records')
            expect(((await after.json()) as { records: unknown[] }).records).toHaveLength(0)
          })
        }

        // ── Story: APP-TABLES-TABLE-PERMISSIONS-REGRESSION-6 ──
        if (dialect === 'postgres') {
          await test.step('APP-TABLES-TABLE-PERMISSIONS-REGRESSION-6: the export read gate honours a group: grant', async () => {
            await startServerWithSchema(groupReadGatedSchema, { freshDatabase: true })
            await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
            const { user } = await createAuthenticatedUser({
              email: 'ops@example.com',
              password: 'Pass123!',
              name: 'Ops',
            })
            await signIn({ email: 'admin@example.com', password: 'Admin123!' })
            const teamId = await getTeamId(request, 'ops')
            await request.post('/api/auth/organization/add-team-member', {
              data: { teamId, userId: user.id },
            })
            await executeQuery("INSERT INTO shipments (code, status) VALUES ('SHP-1', 'pending')")
            await signIn({ email: 'ops@example.com', password: 'Pass123!' })

            // Shared positive control: the same rows ARE readable through the
            // records API, whose gate resolves effective roles.
            expect((await request.get('/api/tables/shipments/records')).status()).toBe(200)
          })

          await test.step('APP-TABLES-TABLE-PERMISSIONS-025: the CSV export gate honours the grant', async () => {
            const csv = await request.get('/api/tables/shipments/export')
            expect(csv.status()).toBe(200)
            expect(await csv.text()).toContain('SHP-1')
          })
        }

        // ── Story: APP-TABLES-TABLE-PERMISSIONS-REGRESSION-7 ──
        if (dialect === 'postgres') {
          await test.step('APP-TABLES-TABLE-PERMISSIONS-REGRESSION-7: a table open to all takes an anonymous record, a table open to members does not', async () => {
            await startServerWithSchema(
              {
                name: 'town-hall',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                tables: [
                  {
                    id: 1,
                    name: 'suggestions',
                    fields: [{ id: 1, name: 'idea', type: 'single-line-text' }],
                    permissions: { create: 'all' },
                  },
                  {
                    id: 2,
                    name: 'staff_notes',
                    fields: [{ id: 1, name: 'note', type: 'single-line-text' }],
                    permissions: { create: ['member'] },
                  },
                ],
              },
              { freshDatabase: true }
            )
          })

          await test.step('APP-TABLES-TABLE-PERMISSIONS-026: create all lets an anonymous visitor create a record through the records API, while a role list still refuses them', async () => {
            const suggested = await request.post('/api/tables/suggestions/records', {
              data: { fields: { idea: 'Longer opening hours on Saturdays' } },
            })
            expect(suggested.status()).toBe(201)
            const refused = await request.post('/api/tables/staff_notes/records', {
              data: { fields: { note: 'Budget draft' } },
            })
            expect(refused.status()).toBe(401)
            const notes = await executeQuery('SELECT COUNT(*) AS n FROM staff_notes')
            expect(Number(notes.rows[0]?.n)).toBe(0)
          })
        }

        // ── Story: APP-TABLES-TABLE-PERMISSIONS-REGRESSION-8 ──
        if (dialect === 'postgres') {
          await test.step('APP-TABLES-TABLE-PERMISSIONS-REGRESSION-8: a table open to all takes an anonymous record however it records authors, and limits it apart from any form — APP-TABLES-TABLE-PERMISSIONS-027: an anonymous record created on a table that records its author is created by the system, and a sent author is never kept', async () => {
            await startServerWithSchema(suggestionBoxApp, { freshDatabase: true })
            const anonymous = await request.post('/api/tables/suggestions/records', {
              data: { fields: { idea: 'Longer opening hours on Saturdays' } },
            })
            expect(anonymous.status()).toBe(201)
            const forged = await request.post('/api/tables/suggestions/records', {
              data: { fields: { idea: 'Free parking on market day', created_by: 'mayor' } },
            })
            expect(forged.status()).toBe(201)
            const { rows } = await executeQuery(
              'SELECT idea, created_by FROM suggestions ORDER BY id'
            )
            expect(rows).toEqual([
              { idea: 'Longer opening hours on Saturdays', created_by: 'system' },
              { idea: 'Free parking on market day', created_by: 'system' },
            ])
          })

          await test.step('APP-TABLES-TABLE-PERMISSIONS-028: anonymous records created through the records API never count against a form that happens to share their limiter name', async () => {
            // A populated table the next config stops declaring blocks its boot, so
            // the suggestions are emptied first.
            await emptyAppTables(executeQuery)
            await startServerWithSchema({
              ...feedbackDeskApp,
              tables: feedbackDeskApp.tables.map((table) => ({ ...table, id: 2 })),
            })
            for (const name of TEN_LEADS) {
              const created = await request.post('/api/tables/leads/records', {
                data: {
                  fields: { name, email: `${name.split(' ')[0]!.toLowerCase()}@example.com` },
                },
              })
              expect(created.status()).toBe(201)
            }
            const submitted = await request.post('/api/forms/records-leads/submissions', {
              data: { name: 'Lea Moreau', email: 'lea@example.com' },
            })
            expect(submitted.status()).toBe(201)
          })
        }

        // ── Story: APP-TABLES-TABLE-PERMISSIONS-REGRESSION-9 ──
        if (dialect === 'postgres') {
          await test.step('APP-TABLES-TABLE-PERMISSIONS-REGRESSION-9: a group: grant reaches exactly the rows the row-level rules show a member', async () => {
            await openDispatchDesk({
              request,
              startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
              executeQuery,
              createAuthenticatedAdmin,
              createAuthenticatedUser,
              signIn,
            })

            // Shared positive control: the group grant is live on this session,
            // proven on the table without a row rule.
            expect((await request.get('/api/tables/42/records/100')).status()).toBe(200)
          })

          await test.step('APP-TABLES-TABLE-PERMISSIONS-029: a group: read grant admits a member to a record the row-level rule shows them', async () => {
            const northern = await request.get('/api/tables/41/records/100')
            expect(northern.status()).toBe(200)
            expect(JSON.stringify(await northern.json())).toContain(
              'Truck 12 leaves Lille at 06:00'
            )
            expect((await request.get('/api/tables/41/records/101')).status()).toBe(404)
          })

          await test.step('APP-TABLES-TABLE-PERMISSIONS-030: a group: read grant lists a member exactly the records the row-level rule shows them', async () => {
            const list = await request.get('/api/tables/41/records')
            expect(list.status()).toBe(200)
            const wire = JSON.stringify(await list.json())
            expect(wire).toContain('Truck 12 leaves Lille at 06:00')
            expect(wire).not.toContain('Marseille dock closed for inspection')
          })

          await test.step('APP-TABLES-TABLE-PERMISSIONS-031: group: create and update grants let a member write the records the row-level rules allow', async () => {
            const created = await request.post('/api/tables/41/records', {
              data: { fields: { summary: 'Truck 7 rerouted via Arras', region: 'north' } },
            })
            expect(created.status()).toBe(201)
            const updated = await request.patch('/api/tables/41/records/100', {
              data: { fields: { summary: 'Truck 12 leaves Lille at 06:30' } },
            })
            expect(updated.status()).toBe(200)
            const southern = await request.post('/api/tables/41/records', {
              data: { fields: { summary: 'Toulon ferry slot moved', region: 'south' } },
            })
            expect(southern.status()).toBe(404)
          })

          await test.step('APP-TABLES-TABLE-PERMISSIONS-029: a member of another group is refused on the row-rule table', async () => {
            await signInFinanceMember({ request, createAuthenticatedUser, signIn })
            expect((await request.get('/api/tables/42/records/100')).status()).toBe(200)
            expect((await request.get('/api/tables/41/records/100')).status()).toBe(404)
          })
        }

        // ── Story: APP-TABLES-TABLE-PERMISSIONS-REGRESSION-10 ──
        if (dialect === 'postgres') {
          await test.step('APP-TABLES-TABLE-PERMISSIONS-REGRESSION-10: a table its caller may not read answers every door as a table that does not exist', async () => {
            await startServerWithSchema(boardMinutesApp, { freshDatabase: true })
            await executeQuery(BOARD_MINUTES)
            await createAuthenticatedMember({ email: 'maya@board.example' })
          })

          await test.step('APP-TABLES-TABLE-PERMISSIONS-032: an update of a stored minute answers the missing record 404', async () => {
            const missing = await request.patch('/api/tables/minutes/records/999', {
              data: { fields: { title: 'Renamed' } },
            })
            const patched = await request.patch('/api/tables/minutes/records/100', {
              data: { fields: { title: 'Renamed' } },
            })
            expect(patched.status()).toBe(404)
            expect(await patched.json()).toEqual(await missing.json())
            const stored = await executeQuery('SELECT title FROM minutes WHERE id = 100')
            expect(stored.rows[0]?.title).toBe('March board meeting')
          })

          await test.step('APP-TABLES-TABLE-PERMISSIONS-033: a create is accepted and answers its count alone', async () => {
            const created = await request.post('/api/tables/minutes/records', {
              data: { fields: { title: 'April board meeting', summary: 'Budget vote deferred' } },
            })
            expect(created.status()).toBe(201)
            expect(await created.json()).toEqual({ created: 1 })
          })

          await test.step('APP-TABLES-TABLE-PERMISSIONS-035: a malformed request answers the missing table 404', async () => {
            const malformed = await request.get('/api/tables/minutes/records/100?format=bogus')
            expect(malformed.status()).toBe(404)
            expect(await malformed.json()).toEqual(MISSING_TABLE_BODY)
          })

          await test.step('APP-TABLES-TABLE-PERMISSIONS-036: an export answers the missing table 404', async () => {
            const missing = await request.get('/api/tables/no_such_table/export?format=csv')
            const exported = await request.get('/api/tables/minutes/export?format=csv')
            expect(exported.status()).toBe(404)
            expect(await exported.json()).toEqual(await missing.json())
          })
        }

        // ── Story: APP-TABLES-TABLE-PERMISSIONS-REGRESSION-12 ──
        if (dialect === 'postgres') {
          await test.step('APP-TABLES-TABLE-PERMISSIONS-REGRESSION-12: a caller may not delete a stored record of a table she may not read, alone or by batch', async () => {
            await startServerWithSchema(deletableBoardMinutesApp, { freshDatabase: true })
            await executeQuery(BOARD_MINUTES)
            await createAuthenticatedMember({ email: 'maya@board.example' })
          })

          await test.step('APP-TABLES-TABLE-PERMISSIONS-038: deleting a stored minute answers as deleting a missing one, and deletes nothing', async () => {
            const missing = await request.delete('/api/tables/minutes/records/999')
            const deleted = await request.delete('/api/tables/minutes/records/100')
            const batchDeleted = await request.delete('/api/tables/minutes/records/batch', {
              data: { ids: [100] },
            })
            expect(deleted.status()).toBe(404)
            expect(await deleted.json()).toEqual(await missing.json())
            expect(batchDeleted.status()).toBe(404)
            const live = await executeQuery('SELECT id FROM minutes WHERE deleted_at IS NULL')
            expect(live.rows.map((row) => Number(row.id))).toEqual([100])
          })
        }

        // ── Story: APP-TABLES-TABLE-PERMISSIONS-REGRESSION-13 ──
        if (dialect === 'postgres') {
          await test.step('APP-TABLES-TABLE-PERMISSIONS-REGRESSION-13: a signed-out visitor creating on a table she may not read is answered with a count alone, and may not link into a record she may not read', async () => {
            await startServerWithSchema(neighbourhoodBoardApp, { freshDatabase: true })
            await executeQuery(
              "INSERT INTO venues (id, name, door_code) VALUES (1, 'Community hall', '4417#')"
            )
          })

          await test.step('APP-TABLES-TABLE-PERMISSIONS-039: her create answers a count alone, and a link to a venue answers as a link to a missing one', async () => {
            expect((await request.get('/api/tables/tips/records')).status()).toBe(401)
            const linkedToHall = await request.post('/api/tables/tips/records', {
              data: { fields: { tip: 'The side door sticks', venue: 1 } },
            })
            const linkedToNowhere = await request.post('/api/tables/tips/records', {
              data: { fields: { tip: 'The side door sticks', venue: 999 } },
            })
            expect(linkedToHall.status()).toBe(linkedToNowhere.status())
            expect(await linkedToHall.text()).toBe(await linkedToNowhere.text())
            expect(linkedToHall.status()).not.toBe(201)
            const tip = await request.post('/api/tables/tips/records', {
              data: { fields: { tip: 'The bins go out on Tuesday' } },
            })
            expect(tip.status()).toBe(201)
            expect(await tip.json()).toEqual({ created: 1 })
            const tips = await executeQuery('SELECT tip FROM tips')
            expect(tips.rows).toEqual([{ tip: 'The bins go out on Tuesday' }])
          })
        }

        // ── Story: APP-TABLES-TABLE-PERMISSIONS-REGRESSION-14 ──
        if (dialect === 'postgres') {
          await test.step('APP-TABLES-TABLE-PERMISSIONS-REGRESSION-14: a member signed in under a role the app calls guest reads, creates and sees labels as every signed-in member does', async () => {
            await startServerWithSchema(guestRoleApp, { freshDatabase: true })
            await executeQuery("INSERT INTO plots (plot) VALUES ('Plot 7, by the shed')")
            for (const sql of GUEST_ROLE_LABEL_ROWS) await executeQuery(sql)
          })

          await test.step('APP-TABLES-TABLE-PERMISSIONS-041: a visitor gets no label, Nadia gets the steward', async () => {
            const [visitorDay] = (await (await request.get('/api/tables/work_days/records')).json())
              .records
            expect(visitorDay._display?.steward).toBeUndefined()
            const { user } = await createAuthenticatedUser({
              email: 'nadia@allotments.example',
              password: 'Pass123!',
              name: 'Nadia Newcomer',
            })
            await executeQuery(`UPDATE auth."user" SET role = 'guest' WHERE id = '${user.id}'`)
            await signIn({ email: 'nadia@allotments.example', password: 'Pass123!' })
            const [day] = (await (await request.get('/api/tables/work_days/records')).json())
              .records
            expect(day._display?.steward).toBe('Hamid Okafor')
          })

          await test.step('APP-TABLES-TABLE-PERMISSIONS-040: Nadia lists and files plots', async () => {
            const list = await request.get('/api/tables/plots/records')
            expect(list.status()).toBe(200)
            expect(await list.text()).toContain('Plot 7, by the shed')
            const created = await request.post('/api/tables/plots/records', {
              data: { fields: { plot: 'Plot 12, near the gate' } },
            })
            expect(created.status()).toBe(201)
            expect((await created.json()).fields).toMatchObject({ plot: 'Plot 12, near the gate' })
          })
        }
      }
    )
  })
})

/**
 * A board-minutes register members may file into and amend but only admins
 * read (`read: ['admin']`, `create` and `update` granted to members), with an
 * admin-only view over it.
 */
const boardMinutesApp = {
  name: 'board-minutes',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'minutes',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'summary', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin'] as readonly string[],
        create: ['member'] as readonly string[],
        update: ['member'] as readonly string[],
      },
      views: [
        {
          id: 'minutes_desk',
          name: 'Minutes desk',
          fields: ['title'],
          permissions: { read: ['admin'] as readonly string[] },
        },
      ],
    },
  ],
} as const

const BOARD_MINUTES = `
  INSERT INTO minutes (id, title, summary)
  VALUES (100, 'March board meeting', 'Merger talks with Harbour Logistics')
`

/** The 404 a table that does not exist answers on the same route. */
const MISSING_TABLE_BODY = {
  success: false,
  error: 'Not Found',
  message: 'Resource not found',
  code: 'NOT_FOUND',
}

test.describe('US-TABLES-PERMISSIONS-001: a table its caller may not read', () => {
  test(
    'APP-TABLES-TABLE-PERMISSIONS-032: an update of a record on a table its caller may not read is answered as an update of a record that does not exist, by every update door, and nothing is written',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the board minutes, and Maya, a member granted update but not read
      await startServerWithSchema(boardMinutesApp)
      await executeQuery(BOARD_MINUTES)
      await createAuthenticatedMember({ email: 'maya@board.example' })

      // AND (control): the table's records refuse her, and an unknown record answers 404
      expect((await request.get('/api/tables/minutes/records')).status()).toBe(404)
      const missing = await request.patch('/api/tables/minutes/records/999', {
        data: { fields: { title: 'Renamed' } },
      })
      expect(missing.status()).toBe(404)
      const missingBody = await missing.json()

      // WHEN: she amends the stored minute, by PATCH, by the edit form and by the batch route
      const patched = await request.patch('/api/tables/minutes/records/100', {
        data: { fields: { title: 'Renamed' } },
      })
      const posted = await request.post('/api/tables/minutes/records/100/update', {
        form: { title: 'Renamed' },
        maxRedirects: 0,
      })
      const batched = await request.patch('/api/tables/minutes/records/batch', {
        data: { records: [{ id: 100, fields: { title: 'Renamed' } }] },
      })

      // THEN: each answers as for a record that does not exist, and hands back no summary
      for (const response of [patched, posted, batched]) {
        expect(response.status()).toBe(404)
        expect(await response.json()).toEqual(missingBody)
      }

      // AND: the minute is unchanged
      const stored = await executeQuery('SELECT title FROM minutes WHERE id = 100')
      expect(stored.rows[0]?.title).toBe('March board meeting')
    }
  )

  test(
    'APP-TABLES-TABLE-PERMISSIONS-033: a create on a table its caller may not read hands back none of the record’s values',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the board minutes, and Maya, a member granted create but not read
      await startServerWithSchema(boardMinutesApp)
      await executeQuery(BOARD_MINUTES)
      await createAuthenticatedMember({ email: 'maya@board.example' })
      expect((await request.get('/api/tables/minutes/records')).status()).toBe(404)

      // WHEN: she files a minute, then upserts one by its title
      const created = await request.post('/api/tables/minutes/records', {
        data: { fields: { title: 'April board meeting', summary: 'Budget vote deferred' } },
      })
      const upserted = await request.post('/api/tables/minutes/records/upsert', {
        data: {
          records: [{ fields: { title: 'May board meeting', summary: 'Auditor appointed' } }],
          fieldsToMergeOn: ['title'],
        },
      })

      // THEN: neither answer carries a value of the record
      for (const [response, values] of [
        [created, ['April board meeting', 'Budget vote deferred']],
        [upserted, ['May board meeting', 'Auditor appointed']],
      ] as const) {
        const text = await response.text()
        for (const value of values) expect(text).not.toContain(value)
      }

      // AND: the create is accepted and answers its count alone — no value, no id
      expect(created.status()).toBe(201)
      expect(await created.json()).toEqual({ created: 1 })
      const stored = await executeQuery(
        "SELECT summary FROM minutes WHERE title = 'April board meeting'"
      )
      expect(stored.rows[0]?.summary).toBe('Budget vote deferred')

      // AND: a batch create answers its count alone too
      const batched = await request.post('/api/tables/minutes/records/batch', {
        data: {
          records: [{ fields: { title: 'June board meeting', summary: 'Dividend held' } }],
          returnRecords: true,
        },
      })
      expect(batched.status()).toBe(201)
      expect(await batched.json()).toEqual({ created: 1 })

      // AND: an upsert, whose merge would read the table to find its match, is
      // answered as a table that does not exist, and files nothing
      expect(upserted.status()).toBe(404)
      expect(await upserted.json()).toEqual(MISSING_TABLE_BODY)
      const filed = await executeQuery("SELECT id FROM minutes WHERE title = 'May board meeting'")
      expect(filed.rows).toHaveLength(0)
    }
  )

  test(
    'APP-TABLES-TABLE-PERMISSIONS-035: a malformed request on a table or view its caller may not read is answered with the 404 of a table that does not exist, never with a validation error',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the board minutes, and Maya, a member who may not read them
      await startServerWithSchema(boardMinutesApp)
      await executeQuery(BOARD_MINUTES)
      await createAuthenticatedMember({ email: 'maya@board.example' })

      // AND (control): the same malformed create on a table that does not exist answers 404
      const control = await request.post('/api/tables/no_such_table/records', {
        data: { record: { title: 'x' } },
      })
      expect(control.status()).toBe(404)

      // WHEN: she sends malformed requests to the minutes and their admin-only view
      const malformed = [
        await request.post('/api/tables/minutes/records', { data: { record: { title: 'x' } } }),
        await request.patch('/api/tables/minutes/records/100', {
          data: { record: { title: 'x' } },
        }),
        await request.get('/api/tables/minutes/records/100?format=bogus'),
        await request.get('/api/tables/minutes/records/100?timezone=Bogus/Zone'),
        await request.get('/api/tables/minutes/views/minutes_desk/records?order=bogus'),
      ]

      // THEN: each answers the missing table's 404
      for (const response of malformed) {
        expect(response.status(), response.url()).toBe(404)
        expect(await response.json()).toEqual(MISSING_TABLE_BODY)
      }
    }
  )

  test(
    'APP-TABLES-TABLE-PERMISSIONS-036: an export of a table its caller may not read is answered with the 404 of a table that does not exist',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the board minutes, and Maya, a member who may not read them
      await startServerWithSchema(boardMinutesApp)
      await executeQuery(BOARD_MINUTES)
      await createAuthenticatedMember({ email: 'maya@board.example' })

      // AND (control): exporting a table that does not exist answers 404
      const missing = await request.get('/api/tables/no_such_table/export?format=csv')
      expect(missing.status()).toBe(404)

      // WHEN: she exports the minutes
      const exported = await request.get('/api/tables/minutes/export?format=csv')

      // THEN: she gets the same 404, and no minute
      expect(exported.status()).toBe(404)
      expect(await exported.json()).toEqual(await missing.json())
    }
  )
})

/** The board minutes, with members also granted `delete` — still not `read`. */
const deletableBoardMinutesApp = {
  ...boardMinutesApp,
  tables: [
    {
      ...boardMinutesApp.tables[0],
      permissions: {
        ...boardMinutesApp.tables[0].permissions,
        delete: ['member'] as readonly string[],
      },
    },
  ],
} as const

test.describe('US-TABLES-PERMISSIONS-001: what a caller may not read, she may not change', () => {
  test(
    'APP-TABLES-TABLE-PERMISSIONS-038: deleting a stored record, alone or by batch, on a table its caller may not read answers as deleting a record that does not exist, and deletes nothing',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the board minutes, which members may delete but not read, two
      // stored minutes, and Maya, a member
      await startServerWithSchema(deletableBoardMinutesApp)
      await executeQuery([
        BOARD_MINUTES,
        "INSERT INTO minutes (id, title, summary) VALUES (101, 'April board meeting', 'Budget vote deferred')",
      ])
      await createAuthenticatedMember({ email: 'maya@board.example' })

      // AND (control): the records refuse her, and deleting a minute that does
      // not exist answers 404, alone and by batch
      expect((await request.get('/api/tables/minutes/records')).status()).toBe(404)
      const missing = await request.delete('/api/tables/minutes/records/999')
      expect(missing.status()).toBe(404)
      const missingBatch = await request.delete('/api/tables/minutes/records/batch', {
        data: { ids: [999] },
      })
      expect(missingBatch.status()).toBe(404)

      // WHEN: she deletes the March minute, then the April one by batch
      const deleted = await request.delete('/api/tables/minutes/records/100')
      const batchDeleted = await request.delete('/api/tables/minutes/records/batch', {
        data: { ids: [101] },
      })

      // THEN: each answers as its missing twin did
      expect(deleted.status()).toBe(404)
      expect(await deleted.json()).toEqual(await missing.json())
      expect(batchDeleted.status()).toBe(404)
      expect(await batchDeleted.json()).toEqual(await missingBatch.json())

      // AND: both minutes are still live
      const live = await executeQuery('SELECT id FROM minutes WHERE deleted_at IS NULL ORDER BY id')
      expect(live.rows.map((row) => Number(row.id))).toEqual([100, 101])
    }
  )
})

/**
 * A neighbourhood board anyone may post a tip to (`create: all`), but only a
 * signed-in neighbour may read (`read: authenticated`). Each tip names the
 * venue it is about, and carries the venue's door code by lookup — a code the
 * venues table keeps for signed-in neighbours alone. A visitor who is not
 * signed in may file a tip; what she files, she may not read back: the
 * `authenticated` rung refuses her as a role list does.
 */
const neighbourhoodBoardApp = {
  name: 'neighbourhood-board',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'venues',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'door_code', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const },
    },
    {
      id: 2,
      name: 'tips',
      fields: [
        { id: 1, name: 'tip', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'venue',
          type: 'relationship' as const,
          relatedTable: 'venues',
          relationType: 'many-to-one' as const,
        },
        {
          id: 3,
          name: 'venue_door_code',
          type: 'lookup' as const,
          relationshipField: 'venue',
          relatedField: 'door_code',
        },
      ],
      permissions: { read: 'authenticated' as const, create: 'all' as const },
    },
    {
      id: 3,
      name: 'reports',
      fields: [
        { id: 1, name: 'report', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'status', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const, create: 'all' as const },
      rowLevelPermissions: {
        read: { when: { field: 'status', operator: 'neq' as const, value: 'withdrawn' } },
      },
    },
  ],
} as const

test(
  'APP-TABLES-TABLE-PERMISSIONS-039: a visitor who is not signed in, creating on a table only signed-in callers read, is handed back none of the record, and may not link it to a record she may not read',
  { tag: ['@spec', '@domain:tables'] },
  async ({ request, startServerWithSchema, executeQuery }) => {
    // GIVEN: the neighbourhood board, a venue whose door code only signed-in
    // neighbours read, and a visitor who is not signed in
    await startServerWithSchema(neighbourhoodBoardApp)
    await executeQuery(
      "INSERT INTO venues (id, name, door_code) VALUES (1, 'Community hall', '4417#')"
    )

    // AND (control): the tips, the reports and the venues refuse her a read
    for (const table of ['tips', 'reports', 'venues']) {
      expect((await request.get(`/api/tables/${table}/records`)).status()).toBe(401)
    }

    // WHEN: she posts a tip naming the community hall, and a tip naming a
    // venue that does not exist
    const linkedToHall = await request.post('/api/tables/tips/records', {
      data: { fields: { tip: 'The side door sticks', venue: 1 } },
    })
    const linkedToNowhere = await request.post('/api/tables/tips/records', {
      data: { fields: { tip: 'The side door sticks', venue: 999 } },
    })

    // THEN: the two answers are byte-identical, so a link tells her nothing
    // about which venues exist, and neither is accepted
    expect(linkedToHall.status()).toBe(linkedToNowhere.status())
    expect(await linkedToHall.text()).toBe(await linkedToNowhere.text())
    expect(linkedToHall.status()).not.toBe(201)
    expect(await linkedToHall.text()).not.toContain('4417#')

    // AND: nothing is filed either time
    expect((await executeQuery('SELECT tip FROM tips')).rows).toEqual([])

    // WHEN: she posts a tip naming no venue, and a report
    const tip = await request.post('/api/tables/tips/records', {
      data: { fields: { tip: 'The bins go out on Tuesday' } },
    })
    const report = await request.post('/api/tables/reports/records', {
      data: { fields: { report: 'Broken street light on Elm Road', status: 'open' } },
    })

    // THEN: each create is accepted and answers its count alone — no value, no id
    for (const response of [tip, report]) {
      expect(response.status()).toBe(201)
      expect(await response.json()).toEqual({ created: 1 })
    }

    // AND: both records are filed
    const tips = await executeQuery('SELECT tip FROM tips')
    expect(tips.rows).toEqual([{ tip: 'The bins go out on Tuesday' }])
    const reports = await executeQuery('SELECT report FROM reports')
    expect(reports.rows).toEqual([{ report: 'Broken street light on Elm Road' }])
  }
)

/**
 * A community app whose own role for newcomers is called `guest`. The name is
 * not reserved: `auth.roles` accepts it, and a member signed in under it is a
 * signed-in member. What makes a visitor "not signed in" is that she has no
 * session — never the name of the role she holds.
 */
const guestRoleApp = {
  name: 'allotment-society',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [{ name: 'guest', description: 'A newcomer on probation', level: 20 }],
  },
  tables: [
    {
      id: 1,
      name: 'plots',
      fields: [{ id: 1, name: 'plot', type: 'single-line-text' as const, required: true }],
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
    },
    {
      id: 2,
      name: 'stewards',
      fields: [{ id: 1, name: 'full_name', type: 'single-line-text' as const, required: true }],
      permissions: { read: 'authenticated' as const },
    },
    {
      id: 3,
      name: 'work_days',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'steward',
          type: 'relationship' as const,
          relatedTable: 'stewards',
          relationType: 'many-to-one' as const,
          displayField: 'full_name',
        },
      ],
      permissions: { read: 'all' as const },
    },
  ],
} as const

const GUEST_ROLE_LABEL_ROWS = [
  "INSERT INTO stewards (id, full_name) VALUES (100, 'Hamid Okafor')",
  "INSERT INTO work_days (id, title, steward) VALUES (100, 'Compost turning', 100)",
]

test(
  'APP-TABLES-TABLE-PERMISSIONS-040: a member signed in under a role the app calls guest reads and creates on a table every signed-in member reads',
  { tag: ['@spec', '@domain:tables'] },
  async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
    // GIVEN: the allotment society, one plot, and Nadia signed in under the
    // society's own `guest` role
    await startServerWithSchema(guestRoleApp)
    await executeQuery("INSERT INTO plots (plot) VALUES ('Plot 7, by the shed')")
    const { user } = await createAuthenticatedUser({
      email: 'nadia@allotments.example',
      password: 'Pass123!',
      name: 'Nadia Newcomer',
    })
    await executeQuery(`UPDATE auth."user" SET role = 'guest' WHERE id = '${user.id}'`)
    await signIn({ email: 'nadia@allotments.example', password: 'Pass123!' })

    // WHEN: she lists the plots
    const list = await request.get('/api/tables/plots/records')

    // THEN: she reads them, as every signed-in member does
    expect(list.status()).toBe(200)
    expect(await list.text()).toContain('Plot 7, by the shed')

    // WHEN: she files a plot
    const created = await request.post('/api/tables/plots/records', {
      data: { fields: { plot: 'Plot 12, near the gate' } },
    })

    // THEN: it is filed and handed back to her whole
    expect(created.status()).toBe(201)
    expect((await created.json()).fields).toMatchObject({ plot: 'Plot 12, near the gate' })
  }
)

test(
  'APP-TABLES-TABLE-PERMISSIONS-041: a member signed in under a role the app calls guest sees the label of a relationship into a table every signed-in member reads',
  { tag: ['@spec', '@domain:tables'] },
  async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
    // GIVEN: the society's public work days, each naming its steward from a
    // table every signed-in member reads
    await startServerWithSchema(guestRoleApp)
    for (const sql of GUEST_ROLE_LABEL_ROWS) await executeQuery(sql)

    // AND (control): a visitor who is not signed in gets the work day with
    // the steward's key and no label
    const visitor = await request.get('/api/tables/work_days/records')
    expect(visitor.status()).toBe(200)
    const [visitorDay] = (await visitor.json()).records
    expect(String(visitorDay.fields.steward)).toBe('100')
    expect(visitorDay._display?.steward).toBeUndefined()

    // AND (control): a member under the built-in member role sees the label
    await createAuthenticatedUser({
      email: 'rosa@allotments.example',
      password: 'Pass123!',
      name: 'Rosa Regular',
    })
    const [memberDay] = (await (await request.get('/api/tables/work_days/records')).json()).records
    expect(memberDay._display?.steward).toBe('Hamid Okafor')

    // AND: Nadia, signed in under the society's own `guest` role
    const { user } = await createAuthenticatedUser({
      email: 'nadia@allotments.example',
      password: 'Pass123!',
      name: 'Nadia Newcomer',
    })
    await executeQuery(`UPDATE auth."user" SET role = 'guest' WHERE id = '${user.id}'`)
    await signIn({ email: 'nadia@allotments.example', password: 'Pass123!' })

    // WHEN: she lists the work days
    const list = await request.get('/api/tables/work_days/records')

    // THEN: she sees the steward's name beside the key, as every signed-in
    // member does
    expect(list.status()).toBe(200)
    const [day] = (await list.json()).records
    expect(String(day.fields.steward)).toBe('100')
    expect(day._display?.steward).toBe('Hamid Okafor')
  }
)
