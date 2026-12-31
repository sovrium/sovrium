/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect, userAccessInsert } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'

/**
 * E2E Tests for Row-Level Permissions
 *
 * Source: docs/user-stories/as-developer/tables/permissions/row-level.md
 * User Story: US-TABLES-PERMISSIONS-ROW-LEVEL-PERMISSIONS
 *
 * `tablePermissions.rowLevelPermissions.{read,write,create,delete}.when`
 * filters records server-side at the API layer. Unauthorized direct access
 * returns 404 (not 403) to prevent enumeration. Matches Glide's Row Owners
 * posture and Noloco's database-level permission rules.
 */

const scopedAuth = {
  strategies: [{ type: 'emailAndPassword' as const }],
  roles: [{ name: 'customer-admin' }, { name: 'customer-member' }, { name: 'engineer' }],
  scopeTables: ['clients'],
}

const ticketsTable = {
  name: 'tickets',
  // Tests insert string IDs ('t1', 't2'); engine defaults to INTEGER unless
  // we declare TEXT primary key (matches the convention scopeTables follow).
  primaryKey: { type: 'text' as const, field: 'id' as const },
  fields: [
    { name: 'title', type: 'single-line-text' as const },
    { name: 'client_id', type: 'single-line-text' as const },
    { name: 'author_id', type: 'single-line-text' as const },
  ],
  permissions: {
    read: ['customer-admin', 'customer-member', 'engineer'] as readonly string[],
    create: ['customer-admin', 'engineer'] as readonly string[],
    update: ['customer-admin', 'engineer'] as readonly string[],
    delete: ['engineer'] as readonly string[],
  },
  rowLevelPermissions: {
    read: {
      when: {
        field: 'client_id',
        operator: 'in',
        value: '$currentUser.assignments.clients',
      },
    },
    write: {
      when: {
        field: 'client_id',
        operator: 'in',
        value: '$currentUser.assignments.clients',
      },
    },
    create: {
      when: {
        field: 'client_id',
        operator: 'in',
        value: '$currentUser.assignments.clients',
      },
    },
    delete: {
      when: {
        field: 'client_id',
        operator: 'in',
        value: '$currentUser.assignments.clients',
      },
    },
  },
}

// A tickets table whose read.when is a COMPOSITE OR group — a row is readable if its `client_id` is
// in the user's `clients` assignments OR its `id` is in the user's `projets` assignments.
const compositeAuth = {
  strategies: [{ type: 'emailAndPassword' as const }],
  roles: [{ name: 'customer-member' }],
  scopeTables: ['clients', 'projets'],
}

const compositeTicketsTable = {
  name: 'tickets',
  primaryKey: { type: 'text' as const, field: 'id' as const },
  fields: [
    { name: 'title', type: 'single-line-text' as const },
    { name: 'client_id', type: 'single-line-text' as const },
  ],
  permissions: {
    read: ['customer-member'] as readonly string[],
  },
  rowLevelPermissions: {
    read: {
      when: {
        logic: 'or' as const,
        conditions: [
          {
            field: 'client_id',
            operator: 'in' as const,
            value: '$currentUser.assignments.clients',
          },
          { field: 'id', operator: 'in' as const, value: '$currentUser.assignments.projets' },
        ],
      },
    },
  },
}

/**
 * A publication (010, 011): anyone may read the table, and the row-level rule
 * narrows it to what is published. The rule names no signed-in person, so it
 * has an answer for a reader with no session.
 */
const fieldNotesApp = {
  name: 'field-notes',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'posts',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'slug', type: 'single-line-text' as const, required: true },
        {
          id: 3,
          name: 'status',
          type: 'single-select' as const,
          options: ['Draft', 'Published'],
        },
      ],
      permissions: { read: 'all' as const, create: ['admin'], update: ['admin'] },
      rowLevelPermissions: {
        read: { when: { field: 'status', operator: 'eq' as const, value: 'Published' } },
      },
    },
  ],
  pages: [
    {
      name: 'essay',
      path: '/blog/:slug',
      collection: { table: 'posts', slugField: 'slug' },
      meta: { lang: 'en-US', title: 'Field Notes', description: 'One essay' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.title' }],
    },
  ],
}

const FIELD_NOTES_POSTS = [
  `INSERT INTO posts (id, title, slug, status) VALUES
    (1, 'Your app is a config file, and that changes the argument', 'your-app-is-a-config-file', 'Published'),
    (2, 'The backup you have never restored is a rumour', 'the-backup-you-have-never-restored', 'Published'),
    (3, 'The first five minutes are the whole product', 'the-first-five-minutes', 'Draft'),
    (4, 'A migration is a promise about the past', 'a-migration-is-a-promise-about-the-past', 'Draft')`,
]

test.describe('US-TABLES-PERMISSIONS-ROW-LEVEL-PERMISSIONS: Row-Level Permissions', () => {
  test(
    'APP-TABLES-ROW-LEVEL-001: read.when filters list queries to records matching the predicate',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A tickets table with row-level read scoping
      await startServerWithSchema({
        name: 'rl-app',
        auth: scopedAuth,
        tables: [
          { name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] },
          ticketsTable,
        ],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'alice@example.com',
        password: 'SecurePass123!',
        name: 'Alice',
      })

      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
        "INSERT INTO tickets (id, title, client_id, author_id) VALUES ('t1', 'Acme bug', 'c1', 'x'), ('t2', 'Globex bug', 'c2', 'x')",
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1'], 'customer-admin')`,
      ])

      // WHEN: Alice (scoped to c1) lists tickets
      const response = await request.get('/api/tables/tickets/records')

      // THEN: Only the c1 ticket appears
      expect(response.status()).toBe(200)
      const body = await response.json()
      const titles = body.records.map((r: { fields: { title: string } }) => r.fields.title)
      expect(titles).toContain('Acme bug')
      expect(titles).not.toContain('Globex bug')
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-002: direct GET of out-of-scope record returns 404, NOT 403 (no enumeration)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Same row-level config; user scoped to c1; record t2 belongs to c2
      await startServerWithSchema({
        name: 'rl-app',
        auth: scopedAuth,
        tables: [
          { name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] },
          ticketsTable,
        ],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'alice@example.com',
        password: 'SecurePass123!',
        name: 'Alice',
      })

      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
        "INSERT INTO tickets (id, title, client_id, author_id) VALUES ('t1', 'Acme bug', 'c1', 'x'), ('t2', 'Globex bug', 'c2', 'x')",
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1'], 'customer-admin')`,
      ])

      // WHEN: Alice tries to GET t2 directly (out-of-scope)
      const response = await request.get('/api/tables/tickets/records/t2')

      // THEN: 404 (not 403) — preserves enumeration resistance
      expect(response.status()).toBe(404)

      // AND: GETting t1 (in-scope) still returns 200
      const okResponse = await request.get('/api/tables/tickets/records/t1')
      expect(okResponse.status()).toBe(200)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-007: a direct GET of an in-scope record passes an id-keyed read predicate (200, not 404)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a table whose row-level READ predicate keys on the PRIMARY KEY `id`
      // (the per-tenant `id IN [...]` scope sourced from system.user_access). The
      // single-record GET response carries `id` at the top level, NOT inside
      // `fields`, and the rule must read it from there.
      const projetsTable = {
        name: 'projets',
        primaryKey: { type: 'text' as const, field: 'id' as const },
        fields: [{ name: 'title', type: 'single-line-text' as const }],
        permissions: {
          read: ['customer-member', 'engineer'] as readonly string[],
          create: ['engineer'] as readonly string[],
          update: ['engineer'] as readonly string[],
          delete: ['engineer'] as readonly string[],
        },
        rowLevelPermissions: {
          read: {
            when: { field: 'id', operator: 'in', value: '$currentUser.assignments.projets' },
          },
        },
      }
      await startServerWithSchema({
        name: 'rl-id-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' as const }],
          roles: [{ name: 'customer-member' }, { name: 'engineer' }],
          scopeTables: ['projets'],
        },
        tables: [projetsTable],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'bob@example.com',
        password: 'SecurePass123!',
        name: 'Bob',
      })

      await executeQuery([
        "INSERT INTO projets (id, title) VALUES ('p1', 'Assigned'), ('p2', 'Other')",
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'projets', ARRAY['p1'], 'customer-member')`,
      ])

      // WHEN: Bob (assigned to p1) GETs p1 directly
      const assigned = await request.get('/api/tables/projets/records/p1')

      // THEN: 200 — the id-keyed predicate sees the top-level id and matches
      expect(assigned.status()).toBe(200)

      // AND: GETting p2 (unassigned) still returns 404 (no enumeration)
      const other = await request.get('/api/tables/projets/records/p2')
      expect(other.status()).toBe(404)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-003: write.when rejects PATCH against out-of-scope record',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A user scoped to c1 attempting to modify a c2 ticket
      await startServerWithSchema({
        name: 'rl-app',
        auth: scopedAuth,
        tables: [
          { name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] },
          ticketsTable,
        ],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'alice@example.com',
        password: 'SecurePass123!',
        name: 'Alice',
      })

      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
        "INSERT INTO tickets (id, title, client_id, author_id) VALUES ('t2', 'Globex bug', 'c2', 'x')",
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1'], 'customer-admin')`,
      ])

      // WHEN: Alice attempts to PATCH t2 (which belongs to c2, out of her scope)
      const response = await request.patch('/api/tables/tickets/records/t2', {
        data: { fields: { title: 'Hijacked' } },
      })

      // THEN: 404 (write predicate gate fails identically to read for enumeration safety)
      expect(response.status()).toBe(404)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-012: write.when is checked against the row as written too — a PATCH cannot move a record out of the caller scope',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Alice, scoped to client c1, and a c1 ticket she may edit
      await startServerWithSchema({
        name: 'rl-app',
        auth: scopedAuth,
        tables: [
          { name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] },
          ticketsTable,
        ],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'alice@example.com',
        password: 'SecurePass123!',
        name: 'Alice',
      })

      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
        "INSERT INTO tickets (id, title, client_id, author_id) VALUES ('t1', 'Acme bug', 'c1', 'x')",
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1'], 'customer-admin')`,
      ])

      // AND (control): she may edit the ticket where it stands
      const retitle = await request.patch('/api/tables/tickets/records/t1', {
        data: { fields: { title: 'Acme login bug' } },
      })
      expect(retitle.status()).toBe(200)

      // WHEN: she reassigns the ticket to Globex, a client outside her scope
      const response = await request.patch('/api/tables/tickets/records/t1', {
        data: { fields: { client_id: 'c2' } },
      })

      // THEN: refused as the out-of-scope create is — 404, nothing written
      expect(response.status()).toBe(404)
      const stored = await executeQuery("SELECT client_id FROM tickets WHERE id = 't1'")
      expect(stored.rows[0]?.client_id).toBe('c1')
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-004: create.when validates new row at INSERT time',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A user scoped to c1 attempting to create a ticket for c2
      await startServerWithSchema({
        name: 'rl-app',
        auth: scopedAuth,
        tables: [
          { name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] },
          ticketsTable,
        ],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'alice@example.com',
        password: 'SecurePass123!',
        name: 'Alice',
      })

      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1'], 'customer-admin')`,
      ])

      // WHEN: Alice tries to create a ticket with client_id='c2' (out of scope)
      const badResponse = await request.post('/api/tables/tickets/records', {
        data: { fields: { title: 'Inject', client_id: 'c2', author_id: user.id } },
      })

      // THEN: 404 — the create.when predicate refuses the new row at insert time
      // S1: anti-enumeration (hides existence of out-of-scope client_id=c2)
      expect(badResponse.status()).toBe(404)

      // AND: Creating with client_id='c1' (in-scope) succeeds
      const goodResponse = await request.post('/api/tables/tickets/records', {
        data: { fields: { title: 'Legit', client_id: 'c1', author_id: user.id } },
      })
      expect(goodResponse.status()).toBe(201)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-005: delete.when rejects DELETE against out-of-scope record',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A ticket scoped to c2; user scoped to c1
      await startServerWithSchema({
        name: 'rl-app',
        auth: scopedAuth,
        tables: [
          { name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] },
          ticketsTable,
        ],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'alice@example.com',
        password: 'SecurePass123!',
        name: 'Alice',
      })

      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
        "INSERT INTO tickets (id, title, client_id, author_id) VALUES ('t2', 'Globex bug', 'c2', 'x')",
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1'], 'customer-admin')`,
      ])

      // WHEN: Alice attempts to DELETE t2 (out of scope)
      const response = await request.delete('/api/tables/tickets/records/t2')

      // THEN: 404 (delete predicate gate, enumeration-safe)
      expect(response.status()).toBe(404)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-006: Better Auth global admin (isUnrestricted=true) bypasses row-level predicates',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: A row-level scoped table with no user_access rows for the admin
      await startServerWithSchema({
        name: 'rl-app',
        auth: scopedAuth,
        tables: [
          { name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] },
          ticketsTable,
        ],
      } as never)

      // Better Auth global admin -> isUnrestricted=true
      await createAuthenticatedAdmin({
        email: 'engineer@example.com',
        password: 'SecurePass123!',
        name: 'Engineer',
      })

      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
        "INSERT INTO tickets (id, title, client_id, author_id) VALUES ('t1', 'Acme bug', 'c1', 'x'), ('t2', 'Globex bug', 'c2', 'x')",
      ])

      // WHEN: A global admin lists tickets without any user_access rows
      const response = await request.get('/api/tables/tickets/records')

      // THEN: ALL tickets are returned — predicates bypassed
      expect(response.status()).toBe(200)
      const body = await response.json()
      const titles = body.records.map((r: { fields: { title: string } }) => r.fields.title)
      expect(titles).toContain('Acme bug')
      expect(titles).toContain('Globex bug')
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-008: read.when OR-group filters LIST to rows matching EITHER branch',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a tickets table with a composite OR read predicate
      // (client_id IN clients-assignments OR id IN projets-assignments).
      await startServerWithSchema({
        name: 'rl-or-list-app',
        auth: compositeAuth,
        tables: [
          { name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] },
          { name: 'projets', fields: [{ name: 'title', type: 'single-line-text' }] },
          compositeTicketsTable,
        ],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'mallory@example.com',
        password: 'SecurePass123!',
        name: 'Mallory',
      })

      // t1 → client c1 (matches CLIENTS branch); t3 → client c2 but its id is
      // in projets (matches PROJETS branch only); t9 → client c2, id not in
      // projets (matches NEITHER). User is assigned to client c1 + project t3.
      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
        "INSERT INTO projets (id, title) VALUES ('t3', 'Project Three')",
        "INSERT INTO tickets (id, title, client_id) VALUES ('t1', 'Acme bug', 'c1'), ('t3', 'Cross-scope bug', 'c2'), ('t9', 'Hidden bug', 'c2')",
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1'], 'customer-member')`,
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'projets', ARRAY['t3'], 'customer-member')`,
      ])

      // WHEN: the user lists tickets
      const response = await request.get('/api/tables/tickets/records')

      // THEN: BOTH branch-matching rows are visible; the neither-row is hidden
      expect(response.status()).toBe(200)
      const body = await response.json()
      const titles = body.records.map((r: { fields: { title: string } }) => r.fields.title)
      expect(titles).toContain('Acme bug') // via clients branch (c1)
      expect(titles).toContain('Cross-scope bug') // via projets branch (id t3)
      expect(titles).not.toContain('Hidden bug') // matches neither branch
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-009: read.when OR-group GET-by-id is 200 via EITHER branch, 404 for neither',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the same composite OR read predicate
      await startServerWithSchema({
        name: 'rl-or-get-app',
        auth: compositeAuth,
        tables: [
          { name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] },
          { name: 'projets', fields: [{ name: 'title', type: 'single-line-text' }] },
          compositeTicketsTable,
        ],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'mallory@example.com',
        password: 'SecurePass123!',
        name: 'Mallory',
      })

      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
        "INSERT INTO projets (id, title) VALUES ('t3', 'Project Three')",
        "INSERT INTO tickets (id, title, client_id) VALUES ('t1', 'Acme bug', 'c1'), ('t3', 'Cross-scope bug', 'c2'), ('t9', 'Hidden bug', 'c2')",
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1'], 'customer-member')`,
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'projets', ARRAY['t3'], 'customer-member')`,
      ])

      // WHEN/THEN: GET t1 (clients branch) → 200
      const viaClients = await request.get('/api/tables/tickets/records/t1')
      expect(viaClients.status()).toBe(200)

      // WHEN/THEN: GET t3 (projets branch only — client_id c2 is out of scope) → 200
      const viaProjets = await request.get('/api/tables/tickets/records/t3')
      expect(viaProjets.status()).toBe(200)

      // WHEN/THEN: GET t9 (matches NEITHER branch) → 404 (no enumeration)
      const neither = await request.get('/api/tables/tickets/records/t9')
      expect(neither.status()).toBe(404)
    }
  )

  // ---------------------------------------------------------------------------
  // A rule that names no signed-in person (010, 011)
  //
  // The contract: a rule that names no `$currentUser` (`read.when: status eq
  // Published`) is evaluated for an anonymous reader like for anyone else;
  // only a rule that names the signed-in person needs one. The records API
  // (010) and the collection page (011) answer alike.
  // ---------------------------------------------------------------------------

  test(
    'APP-TABLES-ROW-LEVEL-010: a read rule that names no signed-in person filters an anonymous reader instead of refusing them',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a publication anyone may read, whose rule shows published posts only
      await startServerWithSchema(fieldNotesApp)
      await executeQuery(FIELD_NOTES_POSTS)

      // WHEN: an anonymous reader lists the posts
      const list = await request.get('/api/tables/posts/records')

      // THEN: the two published essays come back, and neither draft
      expect(list.status()).toBe(200)
      const titles = ((await list.json()) as { records: { fields: { title: string } }[] }).records
        .map((r) => r.fields.title)
        .sort()
      expect(titles).toEqual([
        'The backup you have never restored is a rumour',
        'Your app is a config file, and that changes the argument',
      ])

      // AND: a published essay opens by id (positive control)
      expect((await request.get('/api/tables/posts/records/1')).status()).toBe(200)

      // AND: a draft answers 404, as if it did not exist
      expect((await request.get('/api/tables/posts/records/3')).status()).toBe(404)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-011: a collection page over a rule that names no signed-in person opens a published row for an anonymous reader and 404s a hidden one',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same publication, one page per essay at /blog/<slug>
      await startServerWithSchema(fieldNotesApp)
      await executeQuery(FIELD_NOTES_POSTS)

      // WHEN: an anonymous reader opens a published essay
      const published = await page.goto('/blog/your-app-is-a-config-file')

      // THEN: it answers with the essay
      expect(published?.status()).toBe(200)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        'Your app is a config file, and that changes the argument'
      )

      // WHEN: they guess a draft's address
      const draft = await page.goto('/blog/the-first-five-minutes')

      // THEN: it answers 404, and the draft's title is nowhere on the page
      expect(draft?.status()).toBe(404)
      await expect(page.locator('body')).not.toContainText('The first five minutes')
    }
  )

  eachDialect('APP-TABLES-ROW-LEVEL-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-ROW-LEVEL-REGRESSION: full row-level enforcement workflow',
      { tag: ['@regression', '@domain:tables'] },
      async ({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedUser,
        page,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        signIn,
        signOut,
      }) => {
        test.setTimeout(180_000)

        // GIVEN: A row-level scoped table and a user with c1 access
        await startServerWithSchema(
          {
            name: 'rl-regression',
            auth: scopedAuth,
            tables: [
              { name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] },
              ticketsTable,
            ],
          } as never,
          { databaseEngine: dialect }
        )

        const { user } = await createAuthenticatedUser({
          email: 'alice@example.com',
          password: 'SecurePass123!',
          name: 'Alice',
        })

        // The scope-grant INSERT is dialect-divergent three ways (schema-qualified
        // vs flat table name, TEXT[] vs JSON-TEXT `record_ids`, and SQLite's `id`
        // having no default). `userAccessInsert` owns all three.
        await executeQuery([
          "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
          "INSERT INTO tickets (id, title, client_id, author_id) VALUES ('t1', 'Acme bug', 'c1', 'x'), ('t2', 'Globex bug', 'c2', 'x')",
          userAccessInsert(dialect, {
            userId: user.id,
            tableSlug: 'clients',
            recordIds: ['c1'],
            role: 'customer-admin',
          }),
        ])

        await test.step('APP-TABLES-ROW-LEVEL-001: list query is filtered', async () => {
          const r = await request.get('/api/tables/tickets/records')
          const body = await r.json()
          const titles = body.records.map((rec: { fields: { title: string } }) => rec.fields.title)
          expect(titles).toContain('Acme bug')
          expect(titles).not.toContain('Globex bug')
        })

        await test.step('APP-TABLES-ROW-LEVEL-002: out-of-scope GET returns 404', async () => {
          const r = await request.get('/api/tables/tickets/records/t2')
          expect(r.status()).toBe(404)
        })

        await test.step('APP-TABLES-ROW-LEVEL-003: out-of-scope PATCH returns 404', async () => {
          const r = await request.patch('/api/tables/tickets/records/t2', {
            data: { fields: { title: 'hijack' } },
          })
          expect(r.status()).toBe(404)
        })

        await test.step('APP-TABLES-ROW-LEVEL-004: out-of-scope CREATE returns 404', async () => {
          const r = await request.post('/api/tables/tickets/records', {
            data: { fields: { title: 'inject', client_id: 'c2', author_id: user.id } },
          })
          // S1: anti-enumeration (hides existence of out-of-scope client_id=c2)
          expect(r.status()).toBe(404)
        })

        await test.step('APP-TABLES-ROW-LEVEL-005: out-of-scope DELETE returns 404 via delete.when', async () => {
          // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
        })

        await test.step('APP-TABLES-ROW-LEVEL-006: global admin (isUnrestricted) bypasses predicates', async () => {
          // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
        })

        await test.step('APP-TABLES-ROW-LEVEL-007: id-keyed read predicate passes in-scope GET (200), 404 out-of-scope', async () => {
          // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
        })

        await test.step('APP-TABLES-ROW-LEVEL-008: composite OR read.when filters LIST to rows matching either branch', async () => {
          // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
        })

        await test.step('APP-TABLES-ROW-LEVEL-009: composite OR read.when GET-by-id is 200 via either branch, 404 for neither', async () => {
          // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
        })

        // ── Story: APP-TABLES-ROW-LEVEL-REGRESSION-2 ──
        if (dialect === 'postgres') {
          await test.step('APP-TABLES-ROW-LEVEL-REGRESSION-2: an anonymous reader of a publication reads what is published and nothing else', async () => {
            await startServerWithSchema(fieldNotesApp, { freshDatabase: true })
            await executeQuery(FIELD_NOTES_POSTS)
          })

          await test.step('APP-TABLES-ROW-LEVEL-010: the API lists the published posts only', async () => {
            const list = await request.get('/api/tables/posts/records')
            expect(list.status()).toBe(200)
            const { records } = (await list.json()) as { records: unknown[] }
            expect(records).toHaveLength(2)
            expect((await request.get('/api/tables/posts/records/3')).status()).toBe(404)
          })

          await test.step('APP-TABLES-ROW-LEVEL-011: a published essay opens, a draft 404s', async () => {
            expect((await page.goto('/blog/your-app-is-a-config-file'))?.status()).toBe(200)
            expect((await page.goto('/blog/the-first-five-minutes'))?.status()).toBe(404)
          })
        }

        // ── Story: APP-TABLES-ROW-LEVEL-REGRESSION-3 ──
        if (dialect === 'postgres') {
          await test.step('APP-TABLES-ROW-LEVEL-REGRESSION-3: a scoped editor cannot move a record out of their own scope', async () => {
            await startServerWithSchema(
              {
                name: 'rl-app',
                auth: scopedAuth,
                tables: [
                  { name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] },
                  ticketsTable,
                ],
              } as never,
              { freshDatabase: true }
            )
            const { user } = await createAuthenticatedUser({
              email: 'alice@example.com',
              password: 'SecurePass123!',
              name: 'Alice',
            })
            await executeQuery([
              "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
              "INSERT INTO tickets (id, title, client_id, author_id) VALUES ('t1', 'Acme bug', 'c1', 'x')",
              `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1'], 'customer-admin')`,
            ])
          })

          await test.step('APP-TABLES-ROW-LEVEL-012: reassigning the ticket to another client is refused', async () => {
            const response = await request.patch('/api/tables/tickets/records/t1', {
              data: { fields: { client_id: 'c2' } },
            })
            expect(response.status()).toBe(404)
            const stored = await executeQuery("SELECT client_id FROM tickets WHERE id = 't1'")
            expect(stored.rows[0]?.client_id).toBe('c1')
          })
        }

        // ── Story: APP-TABLES-ROW-LEVEL-REGRESSION-4 ──
        if (dialect === 'postgres') {
          // A declared grant keeps working under a row-level rule.
          await test.step('APP-TABLES-ROW-LEVEL-REGRESSION-4: a member files, amends and deletes the trips her grant and her rule allow', async () => {
            await startServerWithSchema(financeOfficeApp, { freshDatabase: true })
            await executeQuery(FINANCE_ROWS)
            await createAuthenticatedMember({ email: 'maya@finance.example' })
          })

          await test.step('APP-TABLES-ROW-LEVEL-013: an undeclared delete is refused as an admins-only delete is', async () => {
            const map = (await (
              await request.get('/api/tables/expenses/permissions')
            ).json()) as TableMap
            expect(map.table.delete).toBe(false)
            const declaredRefusal = await request.delete('/api/tables/receipts/records/100')
            expect(declaredRefusal.status()).toBe(404)
            const response = await request.delete('/api/tables/expenses/records/100')
            expect(response.status()).toBe(404)
            expect(await response.json()).toEqual(await declaredRefusal.json())
            const rows = await executeQuery('SELECT label FROM expenses WHERE id = 100')
            expect(rows.rows).toEqual([{ label: 'Train to Lyon' }])
          })

          await test.step('APP-TABLES-ROW-LEVEL-014: an undeclared update is refused as an admins-only update is', async () => {
            const map = (await (
              await request.get('/api/tables/expenses/permissions')
            ).json()) as TableMap
            expect(map.table.update).toBe(false)
            const declaredRefusal = await request.patch('/api/tables/receipts/records/100', {
              data: { fields: { label: 'Train to Lyon, first class' } },
            })
            expect(declaredRefusal.status()).toBe(404)
            const response = await request.patch('/api/tables/expenses/records/100', {
              data: { fields: { label: 'Train to Lyon, first class' } },
            })
            expect(response.status()).toBe(404)
            expect(await response.json()).toEqual(await declaredRefusal.json())
            const rows = await executeQuery('SELECT label FROM expenses WHERE id = 100')
            expect(rows.rows).toEqual([{ label: 'Train to Lyon' }])
          })

          await test.step('APP-TABLES-ROW-LEVEL-015: an undeclared create is refused as an admins-only create is', async () => {
            const map = (await (
              await request.get('/api/tables/expenses/permissions')
            ).json()) as TableMap
            expect(map.table.create).toBe(false)
            const declaredRefusal = await request.post('/api/tables/receipts/records', {
              data: { fields: { label: 'Taxi to the station', status: 'Approved' } },
            })
            expect(declaredRefusal.status()).toBe(404)
            const response = await request.post('/api/tables/expenses/records', {
              data: { fields: { label: 'Taxi to the station', status: 'Approved' } },
            })
            expect(response.status()).toBe(404)
            expect(await response.json()).toEqual(await declaredRefusal.json())
            const rows = await executeQuery('SELECT COUNT(*) AS n FROM expenses')
            expect(Number(rows.rows[0]?.n)).toBe(2)
          })

          await test.step('APP-TABLES-ROW-LEVEL-016: a table naming no read grant answers as a missing table', async () => {
            expect((await request.get('/api/tables/expenses/records')).status()).toBe(200)
            const missing = await request.get('/api/tables/no_such_table/records')
            expect(missing.status()).toBe(404)
            expect((await request.get('/api/tables/memos/permissions')).status()).toBe(404)
            const list = await request.get('/api/tables/memos/records')
            expect(list.status()).toBe(404)
            expect(await list.json()).toEqual(await missing.json())
            const single = await request.get('/api/tables/memos/records/100')
            expect(single.status()).toBe(404)
            expect(await single.text()).not.toContain('Train to Lyon')
          })

          await test.step('APP-TABLES-ROW-LEVEL-017: granted writes pass, a hidden row stays missing', async () => {
            const created = await request.post('/api/tables/trips/records', {
              data: { fields: { label: 'Taxi to the station', status: 'Approved' } },
            })
            expect(created.status()).toBe(201)
            expect((await request.delete('/api/tables/trips/records/100')).status()).toBe(204)
            expect((await request.delete('/api/tables/trips/records/101')).status()).toBe(404)
          })
        }

        // ── Story: APP-TABLES-ROW-LEVEL-REGRESSION-5 ──
        if (dialect === 'postgres') {
          // Inherited and overridden grants hold under a row-level rule.
          const { missingBody } =
            await test.step('APP-TABLES-ROW-LEVEL-REGRESSION-5: a member under a row-level rule is refused what the inherited and overridden grants refuse', async () => {
              await startServerWithSchema(inheritingOfficeApp, { freshDatabase: true })
              await executeQuery(INHERITING_ROWS)
              await createAuthenticatedMember({ email: 'maya@finance.example' })
              const missing = await request.get('/api/tables/no_such_table/records')
              expect(missing.status()).toBe(404)
              const missingBody = await missing.json()
              return { missingBody }
            })

          await test.step('APP-TABLES-ROW-LEVEL-018: an inheriting table answers as its parent does', async () => {
            expect((await request.get('/api/tables/entries/records/100')).status()).toBe(200)
            const map = (await (
              await request.get('/api/tables/entries/permissions')
            ).json()) as TableMap
            expect(map.table.delete).toBe(false)
            const parentRefusal = await request.delete('/api/tables/ledgers/records/100')
            expect(parentRefusal.status()).toBe(404)
            const deleted = await request.delete('/api/tables/entries/records/100')
            expect(deleted.status()).toBe(404)
            expect(await deleted.json()).toEqual(await parentRefusal.json())
            const vaultItems = await request.get('/api/tables/vault_items/records')
            expect(vaultItems.status()).toBe(404)
            expect(await vaultItems.json()).toEqual(missingBody)
            const rows = await executeQuery('SELECT label FROM entries WHERE id = 100')
            expect(rows.rows).toEqual([{ label: 'Train to Lyon' }])
          })

          await test.step('APP-TABLES-ROW-LEVEL-019: an override narrowing the inherited grant holds', async () => {
            expect((await request.get('/api/tables/ledgers/records')).status()).toBe(200)
            expect((await request.get('/api/tables/notes/permissions')).status()).toBe(404)
            const list = await request.get('/api/tables/notes/records')
            expect(list.status()).toBe(404)
            expect(await list.json()).toEqual(missingBody)
            expect((await request.delete('/api/tables/notes/records/100')).status()).toBe(404)
            const rows = await executeQuery('SELECT label FROM notes WHERE id = 100')
            expect(rows.rows).toEqual([{ label: 'Train to Lyon' }])
          })
        }

        // ── Story: APP-TABLES-ROW-LEVEL-REGRESSION-6 ──
        if (dialect === 'postgres') {
          // A restore cannot reach another tenant's trash.
          await test.step('APP-TABLES-ROW-LEVEL-REGRESSION-6: a scoped user restores her own trashed cases and nobody else’s', async () => {
            await startServerWithSchema(caseDeskApp as never, { freshDatabase: true })
            const { user } = await createAuthenticatedUser({ email: 'alice@acme.example' })
            await executeQuery(seedTrashedCases(user.id))
            await executeQuery(
              "INSERT INTO cases (id, title, client_id, deleted_at) VALUES ('k4', 'Acme lease renewal', 'c1', NOW())"
            )
          })

          await test.step('APP-TABLES-ROW-LEVEL-020: a single restore of another tenant’s case answers as a missing one', async () => {
            expect((await request.post('/api/tables/cases/records/k1/restore', {})).status()).toBe(
              200
            )
            const missing = await request.post('/api/tables/cases/records/k404/restore', {})
            expect(missing.status()).toBe(404)
            const response = await request.post('/api/tables/cases/records/k2/restore', {})
            expect(response.status()).toBe(404)
            expect(await response.json()).toEqual(await missing.json())
            const rows = await executeQuery("SELECT deleted_at FROM cases WHERE id = 'k2'")
            expect(rows.rows[0]?.deleted_at).toBeTruthy()
          })

          await test.step('APP-TABLES-ROW-LEVEL-021: a batch restore of another tenant’s cases answers as a missing one', async () => {
            const own = await request.post('/api/tables/cases/records/batch/restore', {
              data: { ids: ['k4'] },
            })
            expect(own.status()).toBe(200)
            const missing = await request.post('/api/tables/cases/records/batch/restore', {
              data: { ids: ['k404'] },
            })
            expect(missing.status()).toBe(404)
            const response = await request.post('/api/tables/cases/records/batch/restore', {
              data: { ids: ['k2', 'k3'] },
            })
            expect(response.status()).toBe(404)
            expect(await response.json()).toEqual(await missing.json())
            const rows = await executeQuery(
              "SELECT id FROM cases WHERE deleted_at IS NOT NULL AND client_id = 'c2' ORDER BY id"
            )
            expect(rows.rows.map((r) => r.id)).toEqual(['k2', 'k3'])
          })
        }

        // ── Story: APP-TABLES-ROW-LEVEL-REGRESSION-7 ──
        if (dialect === 'postgres') {
          // The batch restore reads the role an assignment grants.
          await test.step('APP-TABLES-ROW-LEVEL-REGRESSION-7: a scoped user restores through the role her assignment grants, alone and in a batch', async () => {
            await startServerWithSchema(scopedRoleCaseDeskApp as never, { freshDatabase: true })
            const { user } = await createAuthenticatedUser({ email: 'alice@acme.example' })
            await executeQuery(seedTrashedCases(user.id))
            await executeQuery(
              "INSERT INTO cases (id, title, client_id, deleted_at) VALUES ('k4', 'Acme lease renewal', 'c1', NOW())"
            )
          })

          await test.step('APP-TABLES-ROW-LEVEL-022: the batch restore admits the assignment role the single restore does', async () => {
            expect((await request.post('/api/tables/cases/records/k1/restore', {})).status()).toBe(
              200
            )
            const response = await request.post('/api/tables/cases/records/batch/restore', {
              data: { ids: ['k4'] },
            })
            expect(response.status()).toBe(200)
            const rows = await executeQuery("SELECT deleted_at FROM cases WHERE id = 'k4'")
            expect(rows.rows[0]?.deleted_at).toBeNull()
          })
        }

        // ── Story: APP-TABLES-ROW-LEVEL-REGRESSION-8 ──
        if (dialect === 'sqlite') {
          // A boolean rule judges a SQLite row as the records API reads it.
          const { confidential, published, locked, draft } =
            await test.step('APP-TABLES-ROW-LEVEL-REGRESSION-8: on SQLite, a member deletes and amends exactly the rows a boolean rule allows', async () => {
              await startServerWithSchema(facilitiesDeskApp, {
                freshDatabase: true,
                databaseEngine: 'sqlite',
              })
              await createAuthenticatedAdmin(FACILITIES_ADMIN)
              const [confidential] = await fileFacilitiesRows(request, 'incident_reports', [
                {
                  summary: 'Badge reader logs show a night entry by a contractor',
                  confidential: true,
                },
              ])
              const [published] = await fileFacilitiesRows(request, 'notices', [
                { title: 'Lift B out of service until Thursday', published: true },
              ])
              const [locked] = await fileFacilitiesRows(request, 'invoices', [
                { reference: 'INV-2026-0412', locked: true },
              ])
              const [draft] = await fileFacilitiesRows(request, 'timesheets', [
                { week: '2026-W40', draft: true },
              ])
              await createAuthenticatedMember({ email: 'theo@facilities.example' })
              return { confidential, published, locked, draft }
            })

          await test.step('APP-TABLES-ROW-LEVEL-023: a member cannot delete a row a `neq true` read rule hides', async () => {
            const hidden = await request.get(`/api/tables/incident_reports/records/${confidential}`)
            expect(hidden.status()).toBe(404)
            const response = await request.delete(
              `/api/tables/incident_reports/records/${confidential}`
            )
            expect(response.status()).toBe(404)
            expect(await response.json()).toEqual(await hidden.json())
          })

          await test.step('APP-TABLES-ROW-LEVEL-024: a member deletes a row an `eq true` read rule shows', async () => {
            expect((await request.get(`/api/tables/notices/records/${published}`)).status()).toBe(
              200
            )
            expect(
              (await request.delete(`/api/tables/notices/records/${published}`)).status()
            ).toBe(204)
          })

          await test.step('APP-TABLES-ROW-LEVEL-025: a member cannot amend a row a `neq true` write rule locks', async () => {
            const response = await request.patch(`/api/tables/invoices/records/${locked}`, {
              data: { fields: { reference: 'INV-2026-0412-A' } },
            })
            expect(response.status()).toBe(404)
          })

          await test.step('APP-TABLES-ROW-LEVEL-026: a member amends a row an `eq true` write rule opens', async () => {
            const response = await request.patch(`/api/tables/timesheets/records/${draft}`, {
              data: { fields: { week: '2026-W40 (corrected)' } },
            })
            expect(response.status()).toBe(200)
          })

          await signIn(FACILITIES_ADMIN)
          const kept = await request.get(`/api/tables/incident_reports/records/${confidential}`)
          expect(kept.status()).toBe(200)
          const invoice = await request.get(`/api/tables/invoices/records/${locked}`)
          expect((await invoice.json()).fields.reference).toBe('INV-2026-0412')
        }

        // ── Story: APP-TABLES-ROW-LEVEL-REGRESSION-9 ──
        {
          await test.step('APP-TABLES-ROW-LEVEL-REGRESSION-9: a member updates no file the registry hides from her', async () => {
            await startServerWithSchema(courtRegistryApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await executeQuery(SEED_COURT_FILES)
            await createAuthenticatedMember({ email: 'theo@registry.example' })
          })

          await test.step('APP-TABLES-ROW-LEVEL-027: a single update of a hidden row answers 404', async () => {
            const sealed = await request.patch('/api/tables/court_files/records/101', {
              data: { fields: { title: 'Witness protection order (lifted)' } },
            })
            expect(sealed.status()).toBe(404)
            expect(await courtTitleOf(executeQuery, 'DKT-101')).toBe('Witness protection order')
          })
        }

        // ── Story: APP-TABLES-ROW-LEVEL-REGRESSION-10 ──
        {
          // The batch door refuses a hidden row; the upsert door never matches one.
          await test.step('APP-TABLES-ROW-LEVEL-REGRESSION-10: a member updates no hidden file in a batch or by upsert', async () => {
            await startServerWithSchema(courtRegistryApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await executeQuery(SEED_COURT_FILES)
            await createAuthenticatedMember({ email: 'theo@registry.example' })
          })

          await test.step('APP-TABLES-ROW-LEVEL-028: a batch naming a hidden row changes nothing', async () => {
            const sealed = await request.patch('/api/tables/court_files/records/batch', {
              data: {
                records: [{ id: 101, fields: { title: 'Witness protection order (lifted)' } }],
              },
            })
            expect(sealed.ok()).toBe(false)
            expect(await courtTitleOf(executeQuery, 'DKT-101')).toBe('Witness protection order')
          })

          await test.step('APP-TABLES-ROW-LEVEL-029: an upsert matching only a hidden row answers what a create answers', async () => {
            const created = await request.post('/api/tables/court_files/records', {
              data: { fields: { docket: 'DKT-101', title: 'Witness protection order (lifted)' } },
            })
            expect(created.ok()).toBe(false)
            const sealed = await request.post('/api/tables/court_files/records/upsert', {
              data: {
                records: [
                  { fields: { docket: 'DKT-101', title: 'Witness protection order (lifted)' } },
                ],
                fieldsToMergeOn: ['docket'],
              },
            })
            expect(sealed.status()).toBe(created.status())
            expect(await courtTitleOf(executeQuery, 'DKT-101')).toBe('Witness protection order')
            const dockets = await executeQuery(
              "SELECT id FROM court_files WHERE docket = 'DKT-101'"
            )
            expect(dockets.rows).toHaveLength(1)
          })
        }

        // ── Story: APP-TABLES-ROW-LEVEL-REGRESSION-11 ──
        {
          // A row rule judges a stored value by its field's type.
          const { hiddenPrice, promoted, hiddenVisit, planned, scheduled } =
            await test.step('APP-TABLES-ROW-LEVEL-REGRESSION-11: a member reaches exactly the prices, days and instants the list shows her', async () => {
              await startServerWithSchema(supplierCatalogueApp, {
                freshDatabase: true,
                databaseEngine: dialect,
              })
              await createAuthenticatedAdmin(CATALOGUE_ADMIN)
              const [hiddenPrice] = await fileFacilitiesRows(request, 'price_lines', [
                { item: 'Hex bolts M8, box of 100', unit_price: 12.5 },
              ])
              const [promoted] = await fileFacilitiesRows(request, 'promotions', [
                { item: 'Hex bolts M8, box of 100', unit_price: 12.5 },
              ])
              const [hiddenVisit] = await fileFacilitiesRows(request, 'site_visits', [
                { site: 'Quai de Seine depot', visit_day: '2026-10-01' },
              ])
              const [planned] = await fileFacilitiesRows(request, 'day_plan', [
                { site: 'Quai de Seine depot', visit_day: '2026-10-01' },
              ])
              const [scheduled] = await fileFacilitiesRows(request, 'inspections', [
                { site: 'Quai de Seine depot', starts_at: '2026-10-01T09:30:00.000Z' },
              ])
              await createAuthenticatedMember({ email: 'theo@catalogue.example' })
              return { hiddenPrice, promoted, hiddenVisit, planned, scheduled }
            })

          await test.step('APP-TABLES-ROW-LEVEL-030: a hidden price is missing to every door', async () => {
            expect(await listedIds(request, 'price_lines')).toEqual([])
            expect(
              (await request.get(`/api/tables/price_lines/records/${hiddenPrice}`)).status()
            ).toBe(404)
            const amended = await request.patch(`/api/tables/price_lines/records/${hiddenPrice}`, {
              data: { fields: { item: 'repriced' } },
            })
            expect(amended.status()).toBe(404)
          })

          await test.step('APP-TABLES-ROW-LEVEL-031: a shown price is reachable by every door', async () => {
            expect(await listedIds(request, 'promotions')).toEqual([promoted])
            expect((await request.get(`/api/tables/promotions/records/${promoted}`)).status()).toBe(
              200
            )
            const amended = await request.patch(`/api/tables/promotions/records/${promoted}`, {
              data: { fields: { item: 'autumn offer' } },
            })
            expect(amended.status()).toBe(200)
          })

          await test.step('APP-TABLES-ROW-LEVEL-032: a hidden day is missing to every door', async () => {
            expect(await listedIds(request, 'site_visits')).toEqual([])
            expect(
              (await request.get(`/api/tables/site_visits/records/${hiddenVisit}`)).status()
            ).toBe(404)
            const amended = await request.patch(`/api/tables/site_visits/records/${hiddenVisit}`, {
              data: { fields: { site: 'moved' } },
            })
            expect(amended.status()).toBe(404)
          })

          await test.step('APP-TABLES-ROW-LEVEL-033: a shown day is reachable, history included', async () => {
            expect(await listedIds(request, 'day_plan')).toEqual([planned])
            expect((await request.get(`/api/tables/day_plan/records/${planned}`)).status()).toBe(
              200
            )
            const amended = await request.patch(`/api/tables/day_plan/records/${planned}`, {
              data: { fields: { site: 'gate B' } },
            })
            expect(amended.status()).toBe(200)
            expect(
              (await request.get(`/api/tables/day_plan/records/${planned}/history`)).status()
            ).toBe(200)
          })

          await test.step('APP-TABLES-ROW-LEVEL-034: a shown instant is reachable, history included', async () => {
            expect(await listedIds(request, 'inspections')).toEqual([scheduled])
            expect(
              (await request.get(`/api/tables/inspections/records/${scheduled}`)).status()
            ).toBe(200)
            const amended = await request.patch(`/api/tables/inspections/records/${scheduled}`, {
              data: { fields: { site: 'gate B' } },
            })
            expect(amended.status()).toBe(200)
            expect(
              (await request.get(`/api/tables/inspections/records/${scheduled}/history`)).status()
            ).toBe(200)
          })
        }

        // ── Story: APP-TABLES-ROW-LEVEL-REGRESSION-12 ──
        if (dialect === 'postgres') {
          // A rule that cannot match its field's stored type stops the app.

          await test.step('APP-TABLES-ROW-LEVEL-REGRESSION-12: a row rule that cannot match its field is refused with what to write instead — APP-TABLES-ROW-LEVEL-035: a multi-select field is refused', async () => {
            await expect(
              startServerWithSchema(
                ruledCatalogue(
                  { type: 'multi-select', options: ['fasteners'] },
                  'fasteners'
                ) as any,
                { freshDatabase: true }
              )
            ).rejects.toThrow(/"ruled" is a multi-select field/)
          })

          await test.step('APP-TABLES-ROW-LEVEL-036: text on a number field is refused', async () => {
            await expect(
              startServerWithSchema(ruledCatalogue({ type: 'decimal' }, '12.50') as any)
            ).rejects.toThrow(/write 12\.5 as a number/)
          })

          await test.step('APP-TABLES-ROW-LEVEL-037: a non-date on a date field is refused', async () => {
            const configPath = await createTempConfigFile(
              JSON.stringify(ruledCatalogue({ type: 'date' }, '1 October')),
              'json'
            )
            try {
              const { exitCode, stdout, stderr } = await captureCliCommand('validate', [configPath])
              expect(exitCode).not.toBe(0)
              expect(`${stdout}\n${stderr}`).toMatch(/write the date as YYYY-MM-DD/)
            } finally {
              await cleanupTempConfigFile(configPath)
            }
          })

          await test.step('APP-TABLES-ROW-LEVEL-044: a rule naming the active scope is refused at boot', async () => {
            await expect(
              startServerWithSchema(engagementsDesk('$currentUser.activeAssignment') as never)
            ).rejects.toThrow(ACTIVE_SCOPE_REFUSAL)
          })

          await test.step('APP-TABLES-ROW-LEVEL-045: the structured form is refused by sovrium validate', async () => {
            const configPath = await createTempConfigFile(
              JSON.stringify(
                engagementsDesk({ kind: 'currentUser', path: { kind: 'activeAssignment' } })
              ),
              'json'
            )
            try {
              const { exitCode, stdout, stderr } = await captureCliCommand('validate', [configPath])
              expect(exitCode).not.toBe(0)
              expect(`${stdout}\n${stderr}`).toMatch(ACTIVE_SCOPE_REFUSAL)
            } finally {
              await cleanupTempConfigFile(configPath)
            }
          })
        }

        // ── Story: APP-TABLES-ROW-LEVEL-REGRESSION-13 ──
        {
          // An empty field under a `neq` rule is hidden from every door.
          const { published, unfiled } =
            await test.step('APP-TABLES-ROW-LEVEL-REGRESSION-13: a member reaches no document the list hides for its empty status', async () => {
              // The knowledge base and the filing desk in one app, so one server serves both steps
              await startServerWithSchema(
                {
                  ...knowledgeBaseApp,
                  tables: [
                    ...knowledgeBaseApp.tables,
                    ...filingDeskApp.tables.map((table) => ({ ...table, id: table.id + 1 })),
                  ],
                },
                { freshDatabase: true, databaseEngine: dialect }
              )
              const [published, unfiled] = await fileCatalogueRows(
                { request, createAuthenticatedAdmin, createAuthenticatedMember },
                'documents',
                [
                  { title: 'Restoring the nightly backup', status: 'published' },
                  { title: 'Rotating the API signing key' },
                ]
              )
              return { published, unfiled }
            })

          await test.step('APP-TABLES-ROW-LEVEL-038: an empty status is missing to every door', async () => {
            expect(await listedIds(request, 'documents')).toEqual([published])
            expect((await request.get(`/api/tables/documents/records/${unfiled}`)).status()).toBe(
              404
            )
            const amended = await request.patch(`/api/tables/documents/records/${unfiled}`, {
              data: { fields: { title: 'revised' } },
            })
            expect(amended.status()).toBe(404)
            const activity = await (await request.get('/api/activity')).json()
            const recordIds = activity.activities.map((a: any) => String(a.recordId))
            expect(recordIds).toContain(published)
            expect(recordIds).not.toContain(unfiled)
          })

          await test.step('APP-TABLES-ROW-LEVEL-039: a create is judged on the row it will store', async () => {
            const named = await request.post('/api/tables/notes/records', {
              data: { fields: { title: 'Weekly backup check', status: 'published' } },
            })
            expect(named.status()).toBe(201)
            const draft = await request.post('/api/tables/notes/records', {
              data: { fields: { title: 'Quarterly restore drill', status: 'draft' } },
            })
            expect(draft.status()).toBe(404)
            const runbook = await request.post('/api/tables/runbooks/records', {
              data: { fields: { title: 'Restoring the nightly backup' } },
            })
            expect(runbook.status()).toBe(201)
            const filed = await request.get(
              `/api/tables/runbooks/records/${(await runbook.json()).id}`
            )
            expect((await filed.json()).fields.status).toBe('published')
            const note = await request.post('/api/tables/notes/records', {
              data: { fields: { title: 'Rotating the API signing key' } },
            })
            expect(note.status()).toBe(404)
            expect(await note.json()).toEqual(await draft.json())
            expect(await listedIds(request, 'notes')).toEqual([String((await named.json()).id)])
          })
        }

        // ── Story: APP-TABLES-ROW-LEVEL-REGRESSION-14 ──
        if (dialect === 'postgres') {
          // A rule naming the reader's email resolves to her address on every door.
          await test.step('APP-TABLES-ROW-LEVEL-REGRESSION-14: a customer reaches her own cases by her email address, and no case opened by nobody', async () => {
            await startServerWithSchema(supportDeskApp, { freshDatabase: true })
            await executeQuery(SUPPORT_DESK_CASES)
            await createAuthenticatedMember({ email: 'alice@acme.example' })
          })

          await test.step('APP-TABLES-ROW-LEVEL-040: a single read opens her own case and no empty-email case', async () => {
            const missing = await request.get('/api/tables/cases/records/99999')
            expect((await request.get('/api/tables/cases/records/100')).status()).toBe(200)
            const unassigned = await request.get('/api/tables/cases/records/102')
            expect(unassigned.status()).toBe(404)
            expect(await unassigned.json()).toEqual(await missing.json())
          })

          await test.step('APP-TABLES-ROW-LEVEL-041: the list holds her own case and no empty-email case', async () => {
            expect(await listedIds(request, 'cases')).toEqual(['100'])
          })
        }

        // ── Story: APP-TABLES-ROW-LEVEL-REGRESSION-15 ──
        if (dialect === 'postgres') {
          // The records API judges a row rule as the record gate does —
          // never against the placeholder identity of a signed-out visitor, and on the
          // stored row rather than the response a hidden column was stripped from.
          await test.step('APP-TABLES-ROW-LEVEL-REGRESSION-15: a visitor reads no row a rule on the signed-in person scopes, and a member opens every deal her list shows', async () => {
            const board = noticeBoardApp({
              logic: 'or',
              conditions: [
                { field: 'audience', operator: 'eq', value: '$currentUser.role' },
                { field: 'owner', operator: 'neq', value: '$currentUser.id' },
              ],
            })
            await startServerWithSchema(
              {
                name: 'regional-board',
                auth: board.auth,
                tables: [...board.tables, { ...regionalPipelineApp.tables[0], id: 2 }],
              },
              { freshDatabase: true }
            )
            await executeQuery(NOTICES)
            await executeQuery(`INSERT INTO deals (id, title, region) VALUES
      (1, 'Harbour cranes renewal', 'north'),
      (2, 'Vineyard irrigation', 'south')`)
          })

          await test.step('APP-TABLES-ROW-LEVEL-042: a visitor with no session reads no notice', async () => {
            const missing = await request.get('/api/tables/notices/records/99999')
            expect(missing.status()).toBe(404)
            expect(await listedIds(request, 'notices')).toEqual([])
            const one = await request.get('/api/tables/notices/records/1')
            expect(one.status()).toBe(404)
            expect(await one.json()).toEqual(await missing.json())
          })

          await test.step('APP-TABLES-ROW-LEVEL-043: a member opens the deal her list shows, without the region', async () => {
            await createAuthenticatedMember({ email: 'theo@pipeline.example' })
            expect(await listedIds(request, 'deals')).toEqual(['1'])
            const north = await request.get('/api/tables/deals/records/1')
            expect(north.status()).toBe(200)
            expect((await north.json()).fields).not.toHaveProperty('region')
            expect((await request.get('/api/tables/deals/records/2')).status()).toBe(404)
          })
        }

        // ── Story: APP-TABLES-ROW-LEVEL-REGRESSION-16 ──
        // A deployment is scoped by the member who created its app, read
        // through the `app_ref` relationship.
        await test.step('APP-TABLES-ROW-LEVEL-046: a rule reading app_ref.created_by scopes the list, a read and an update', async () => {
          await startServerWithSchema(ownedDeploymentsApp('app_ref.created_by'), {
            freshDatabase: true,
          })
          const { user: lea } = await createAuthenticatedMember({ email: 'lea.moreau@example.com' })
          await signOut()
          const { user: kofi } = await createAuthenticatedMember({
            email: 'kofi.mensah@example.com',
          })
          await executeQuery([
            `INSERT INTO apps (id, slug, created_by) VALUES (1, 'atelier-crm', '${kofi.id}'), (2, 'maison-vidal', '${lea.id}')`,
            `INSERT INTO deployments (id, revision, app_ref, status) VALUES (10, 'atelier-crm r14', 1, 'running'), (20, 'maison-vidal r3', 2, 'running')`,
          ])
          expect(await listedIds(request, 'deployments')).toEqual(['10'])
          expect((await request.get('/api/tables/deployments/records/20')).status()).toBe(404)
          const refused = await request.patch('/api/tables/deployments/records/20', {
            data: { fields: { status: 'cancelled' } },
          })
          expect(refused.status()).toBe(404)
        })

        await test.step('APP-TABLES-ROW-LEVEL-047: a chain the engine cannot follow is refused by sovrium validate', async () => {
          const configPath = await createTempConfigFile(
            JSON.stringify(ownedDeploymentsApp('app_ref.owner')),
            'json'
          )
          try {
            const { exitCode, stdout, stderr } = await captureCliCommand('validate', [configPath])
            expect(exitCode).not.toBe(0)
            expect(`${stdout}\n${stderr}`).toMatch(/deployments[\s\S]*app_ref\.owner/)
          } finally {
            await cleanupTempConfigFile(configPath)
          }
        })

        // ── Owner-only rows: each person reaches only the entries they filed,
        // stamped by the engine through the `created-by` field. ──
        await test.step('APP-TABLES-ROW-LEVEL-048: an owner-only rule on created-by scopes the list, a read, an update and a delete', async () => {
          await startServerWithSchema(privateJournalApp, { freshDatabase: true })
          await createAuthenticatedMember({ email: 'lea.moreau@example.com' })
          const leaFiled = await request.post('/api/tables/journal_entries/records', {
            data: { fields: { title: 'Supplier call notes' } },
          })
          expect(leaFiled.status()).toBe(201)
          const leaEntry = String((await leaFiled.json()).id)
          await signOut()
          await createAuthenticatedMember({ email: 'kofi.mensah@example.com' })
          const kofiFiled = await request.post('/api/tables/journal_entries/records', {
            data: { fields: { title: 'Quarterly targets' } },
          })
          const kofiEntry = String((await kofiFiled.json()).id)
          expect(await listedIds(request, 'journal_entries')).toEqual([kofiEntry])
          expect(
            (await request.get(`/api/tables/journal_entries/records/${leaEntry}`)).status()
          ).toBe(404)
          const amended = await request.patch(`/api/tables/journal_entries/records/${leaEntry}`, {
            data: { fields: { title: 'Overwritten' } },
          })
          expect(amended.status()).toBe(404)
          expect(
            (await request.delete(`/api/tables/journal_entries/records/${leaEntry}`)).status()
          ).toBe(404)
        })
      }
    )
  })
})

/**
 * A finance office's ledgers, each hiding its drafts from members behind a
 * row-level read rule. `expenses` grants members `read` and names no other
 * operation, so filing, amending and deleting stay an admin's. `receipts`
 * says the same out loud (`create`, `update` and `delete` all `['admin']`),
 * and `trips` grants members all three. `memos` names only `update`, so even
 * reading it is an admin's.
 */
const financeLedger = (name: string, permissions: Readonly<Record<string, readonly string[]>>) => ({
  name,
  fields: [
    { name: 'label', type: 'single-line-text' as const },
    { name: 'status', type: 'single-select' as const, options: ['Approved', 'Draft'] as const },
  ],
  permissions,
  rowLevelPermissions: {
    read: { when: { field: 'status', operator: 'eq' as const, value: 'Approved' } },
  },
})

const ADMIN_ONLY = ['admin'] as const
const ADMIN_AND_MEMBER = ['admin', 'member'] as const

const financeOfficeApp = {
  name: 'finance-office',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    financeLedger('expenses', { read: ADMIN_AND_MEMBER }),
    financeLedger('receipts', {
      read: ADMIN_AND_MEMBER,
      create: ADMIN_ONLY,
      update: ADMIN_ONLY,
      delete: ADMIN_ONLY,
    }),
    financeLedger('trips', {
      read: ADMIN_AND_MEMBER,
      create: ADMIN_AND_MEMBER,
      update: ADMIN_AND_MEMBER,
      delete: ADMIN_AND_MEMBER,
    }),
    financeLedger('memos', { update: ADMIN_ONLY }),
  ],
} as const

const FINANCE_ROWS = ['expenses', 'receipts', 'trips', 'memos'].map(
  (table) => `INSERT INTO ${table} (id, label, status) VALUES
    (100, 'Train to Lyon', 'Approved'),
    (101, 'Client dinner', 'Draft')`
)

type TableMap = { readonly table: Readonly<Record<string, boolean>> }

test.describe('US-TABLES-PERMISSIONS-ROW-LEVEL-PERMISSIONS: an operation the table does not grant stays refused under a row-level rule', () => {
  // Under a row-level rule the table-level gate is the one the permission map
  // reports: an operation a gating `permissions` block does not name stays
  // refused, and the rule only narrows the rows a granted operation reaches.
  test(
    'APP-TABLES-ROW-LEVEL-013: a delete the table does not grant is refused to a member under a row-level rule, as a delete granted to admins only is',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the finance office, and Maya, a member
      await startServerWithSchema(financeOfficeApp)
      await executeQuery(FINANCE_ROWS)
      await createAuthenticatedMember({ email: 'maya@finance.example' })

      // POSITIVE CONTROL: she reads the approved expense, the map reports her
      // delete as refused, and a delete granted to admins only answers her 404
      expect((await request.get('/api/tables/expenses/records/100')).status()).toBe(200)
      const map = (await (await request.get('/api/tables/expenses/permissions')).json()) as TableMap
      expect(map.table.delete).toBe(false)
      const declaredRefusal = await request.delete('/api/tables/receipts/records/100')
      expect(declaredRefusal.status()).toBe(404)

      // WHEN: she deletes the approved expense
      const response = await request.delete('/api/tables/expenses/records/100')

      // THEN: she is answered exactly as for the admins-only delete
      expect(response.status()).toBe(404)
      expect(await response.json()).toEqual(await declaredRefusal.json())

      // AND: the expense is still there
      const rows = await executeQuery('SELECT label FROM expenses WHERE id = 100')
      expect(rows.rows).toEqual([{ label: 'Train to Lyon' }])
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-014: an update the table does not grant is refused to a member under a row-level rule, as an update granted to admins only is',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the finance office, and Maya, a member
      await startServerWithSchema(financeOfficeApp)
      await executeQuery(FINANCE_ROWS)
      await createAuthenticatedMember({ email: 'maya@finance.example' })

      // POSITIVE CONTROL: the map reports her update as refused, and an
      // update granted to admins only answers her 404
      const map = (await (await request.get('/api/tables/expenses/permissions')).json()) as TableMap
      expect(map.table.update).toBe(false)
      const declaredRefusal = await request.patch('/api/tables/receipts/records/100', {
        data: { fields: { label: 'Train to Lyon, first class' } },
      })
      expect(declaredRefusal.status()).toBe(404)

      // WHEN: she amends the approved expense
      const response = await request.patch('/api/tables/expenses/records/100', {
        data: { fields: { label: 'Train to Lyon, first class' } },
      })

      // THEN: she is answered exactly as for the admins-only update
      expect(response.status()).toBe(404)
      expect(await response.json()).toEqual(await declaredRefusal.json())

      // AND: the expense is unchanged
      const rows = await executeQuery('SELECT label FROM expenses WHERE id = 100')
      expect(rows.rows).toEqual([{ label: 'Train to Lyon' }])
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-015: a create the table does not grant is refused to a member under a row-level rule, as a create granted to admins only is',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the finance office, and Maya, a member
      await startServerWithSchema(financeOfficeApp)
      await executeQuery(FINANCE_ROWS)
      await createAuthenticatedMember({ email: 'maya@finance.example' })

      // POSITIVE CONTROL: the map reports her create as refused, and a create
      // granted to admins only answers her 404
      const map = (await (await request.get('/api/tables/expenses/permissions')).json()) as TableMap
      expect(map.table.create).toBe(false)
      const declaredRefusal = await request.post('/api/tables/receipts/records', {
        data: { fields: { label: 'Taxi to the station', status: 'Approved' } },
      })
      expect(declaredRefusal.status()).toBe(404)

      // WHEN: she files an expense
      const response = await request.post('/api/tables/expenses/records', {
        data: { fields: { label: 'Taxi to the station', status: 'Approved' } },
      })

      // THEN: she is answered exactly as for the admins-only create
      expect(response.status()).toBe(404)
      expect(await response.json()).toEqual(await declaredRefusal.json())

      // AND: no expense was added
      const rows = await executeQuery('SELECT COUNT(*) AS n FROM expenses')
      expect(Number(rows.rows[0]?.n)).toBe(2)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-016: a table whose permissions name no read grant is refused to a member under a row-level rule, as its permission map is',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the finance office, and Maya, a member
      await startServerWithSchema(financeOfficeApp)
      await executeQuery(FINANCE_ROWS)
      await createAuthenticatedMember({ email: 'maya@finance.example' })

      // POSITIVE CONTROL: she lists the expenses she is granted, and the
      // permission map of the memos refuses her as a missing table's does
      expect((await request.get('/api/tables/expenses/records')).status()).toBe(200)
      const missing = await request.get('/api/tables/no_such_table/records')
      expect(missing.status()).toBe(404)
      expect((await request.get('/api/tables/memos/permissions')).status()).toBe(404)

      // WHEN: she lists the memos and opens one
      const list = await request.get('/api/tables/memos/records')
      const single = await request.get('/api/tables/memos/records/100')

      // THEN: both answer as a table that does not exist
      expect(list.status()).toBe(404)
      expect(await list.json()).toEqual(await missing.json())
      expect(single.status()).toBe(404)
      expect(await single.text()).not.toContain('Train to Lyon')
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-017: a table that grants members create, update and delete still lets one write the rows her row-level rule shows her',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the finance office, and Maya, a member
      await startServerWithSchema(financeOfficeApp)
      await executeQuery(FINANCE_ROWS)
      await createAuthenticatedMember({ email: 'maya@finance.example' })

      // WHEN: she files a trip, amends the approved one, then deletes it
      const created = await request.post('/api/tables/trips/records', {
        data: { fields: { label: 'Taxi to the station', status: 'Approved' } },
      })
      const amended = await request.patch('/api/tables/trips/records/100', {
        data: { fields: { label: 'Train to Lyon, first class' } },
      })
      const deleted = await request.delete('/api/tables/trips/records/100')

      // THEN: each is accepted
      expect(created.status()).toBe(201)
      expect(amended.status()).toBe(200)
      expect(deleted.status()).toBe(204)

      // AND: the draft her rule hides is still answered as missing
      expect((await request.delete('/api/tables/trips/records/101')).status()).toBe(404)
      const drafts = await executeQuery("SELECT label FROM trips WHERE status = 'Draft'")
      expect(drafts.rows).toEqual([{ label: 'Client dinner' }])
    }
  )
})

/**
 * Permission inheritance under a row-level rule. `ledgers` lets members read
 * and write but keeps deleting an admin's; `vault` is an admin's alone. Each
 * child names no operation of its own and carries the drafts rule: `entries`
 * inherits `ledgers`, `vault_items` inherits `vault`, and `notes` inherits
 * `ledgers` but overrides `read` and `delete` down to admins.
 */
const draftsHidden = {
  read: { when: { field: 'status', operator: 'eq' as const, value: 'Approved' } },
}

const ledgerFields = [
  { name: 'label', type: 'single-line-text' as const },
  { name: 'status', type: 'single-select' as const, options: ['Approved', 'Draft'] as const },
]

const inheritingOfficeApp = {
  name: 'inheriting-office',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'ledgers',
      fields: ledgerFields,
      permissions: {
        read: ADMIN_AND_MEMBER,
        create: ADMIN_AND_MEMBER,
        update: ADMIN_AND_MEMBER,
        delete: ADMIN_ONLY,
      },
    },
    { name: 'vault', fields: ledgerFields, permissions: { read: ADMIN_ONLY } },
    {
      name: 'entries',
      fields: ledgerFields,
      permissions: { inherit: 'ledgers' },
      rowLevelPermissions: draftsHidden,
    },
    {
      name: 'vault_items',
      fields: ledgerFields,
      permissions: { inherit: 'vault' },
      rowLevelPermissions: draftsHidden,
    },
    {
      name: 'notes',
      fields: ledgerFields,
      permissions: {
        inherit: 'ledgers',
        override: { read: ADMIN_ONLY, delete: ADMIN_ONLY },
      },
      rowLevelPermissions: draftsHidden,
    },
  ],
} as const

const INHERITING_ROWS = ['ledgers', 'vault', 'entries', 'vault_items', 'notes'].map(
  (table) => `INSERT INTO ${table} (id, label, status) VALUES
    (100, 'Train to Lyon', 'Approved'),
    (101, 'Client dinner', 'Draft')`
)

test.describe('US-TABLES-PERMISSIONS-ROW-LEVEL-PERMISSIONS: inherited and overridden grants hold under a row-level rule', () => {
  // The table-level gate reads the EFFECTIVE grants: `inherit` and
  // `override` resolved, as the permission map reports them.
  test(
    'APP-TABLES-ROW-LEVEL-018: a table inheriting its grants keeps its parent’s refusals under a row-level rule',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the inheriting office, and Maya, a member
      await startServerWithSchema(inheritingOfficeApp)
      await executeQuery(INHERITING_ROWS)
      await createAuthenticatedMember({ email: 'maya@finance.example' })

      // POSITIVE CONTROL: she reads the entries, their map reports her delete
      // refused, and the parents answer her as their grants say
      expect((await request.get('/api/tables/entries/records/100')).status()).toBe(200)
      const map = (await (await request.get('/api/tables/entries/permissions')).json()) as TableMap
      expect(map.table.delete).toBe(false)
      const parentRefusal = await request.delete('/api/tables/ledgers/records/100')
      expect(parentRefusal.status()).toBe(404)
      const missing = await request.get('/api/tables/no_such_table/records')
      expect((await request.get('/api/tables/vault/records')).status()).toBe(404)

      // WHEN: she deletes an entry, and lists the items of the admins' vault
      const deleted = await request.delete('/api/tables/entries/records/100')
      const vaultItems = await request.get('/api/tables/vault_items/records')

      // THEN: each answers as its parent does
      expect(deleted.status()).toBe(404)
      expect(await deleted.json()).toEqual(await parentRefusal.json())
      expect(vaultItems.status()).toBe(404)
      expect(await vaultItems.json()).toEqual(await missing.json())

      // AND: the entry is still there
      const rows = await executeQuery('SELECT label FROM entries WHERE id = 100')
      expect(rows.rows).toEqual([{ label: 'Train to Lyon' }])
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-019: an override that narrows an inherited grant holds under a row-level rule',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the inheriting office, and Maya, a member
      await startServerWithSchema(inheritingOfficeApp)
      await executeQuery(INHERITING_ROWS)
      await createAuthenticatedMember({ email: 'maya@finance.example' })

      // POSITIVE CONTROL: the parent she inherits from admits her, and the
      // map of the notes refuses her as a missing table's does
      expect((await request.get('/api/tables/ledgers/records')).status()).toBe(200)
      expect((await request.get('/api/tables/notes/permissions')).status()).toBe(404)
      const missing = await request.get('/api/tables/no_such_table/records')

      // WHEN: she lists the notes and deletes one
      const list = await request.get('/api/tables/notes/records')
      const deleted = await request.delete('/api/tables/notes/records/100')

      // THEN: both answer as a table that does not exist
      expect(list.status()).toBe(404)
      expect(await list.json()).toEqual(await missing.json())
      expect(deleted.status()).toBe(404)

      // AND: the note is still there
      const rows = await executeQuery('SELECT label FROM notes WHERE id = 100')
      expect(rows.rows).toEqual([{ label: 'Train to Lyon' }])
    }
  )
})

/**
 * A case desk shared by two client firms. Each scoped user reads, writes and
 * deletes the cases of the clients she is assigned, and nobody else's; a
 * deleted case goes to the trash and can be restored.
 */
const casesTableGranting = (roles: readonly string[]) => ({
  name: 'cases',
  primaryKey: { type: 'text' as const, field: 'id' as const },
  fields: [
    { name: 'title', type: 'single-line-text' as const },
    { name: 'client_id', type: 'single-line-text' as const },
  ],
  permissions: {
    read: roles,
    create: roles,
    update: roles,
    delete: roles,
  },
  rowLevelPermissions: {
    read: {
      when: { field: 'client_id', operator: 'in', value: '$currentUser.assignments.clients' },
    },
    delete: {
      when: { field: 'client_id', operator: 'in', value: '$currentUser.assignments.clients' },
    },
  },
})

const caseDeskApp = {
  name: 'case-desk',
  auth: scopedAuth,
  tables: [
    { name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] },
    casesTableGranting(['customer-admin', 'member']),
  ],
}

/** The same desk, granting only the role Alice holds through her assignment. */
const scopedRoleCaseDeskApp = {
  ...caseDeskApp,
  tables: [
    { name: 'clients', fields: [{ name: 'name', type: 'single-line-text' }] },
    casesTableGranting(['customer-admin']),
  ],
}

/** Both firms' cases sit in the trash; Alice is assigned Acme (c1) only. */
const seedTrashedCases = (userId: string) => [
  "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
  `INSERT INTO cases (id, title, client_id, deleted_at) VALUES
    ('k1', 'Acme lease dispute', 'c1', NOW()),
    ('k2', 'Globex merger file', 'c2', NOW()),
    ('k3', 'Globex payroll audit', 'c2', NOW())`,
  `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${userId}', 'clients', ARRAY['c1'], 'customer-admin')`,
]

test.describe('US-TABLES-PERMISSIONS-ROW-LEVEL-PERMISSIONS: a restore is checked against the trashed row', () => {
  // A restore, single or batch, judges the TRASHED row against the caller's
  // row-level rules, over the same effective roles every records path uses.
  test(
    'APP-TABLES-ROW-LEVEL-020: restoring another tenant’s trashed record answers as a missing record and leaves it in the trash',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the case desk, and Alice, assigned Acme only
      await startServerWithSchema(caseDeskApp as never)
      const { user } = await createAuthenticatedUser({ email: 'alice@acme.example' })
      await executeQuery(seedTrashedCases(user.id))

      // POSITIVE CONTROL: she restores Acme's case, and a case that does not
      // exist answers 404
      expect((await request.post('/api/tables/cases/records/k1/restore', {})).status()).toBe(200)
      const missing = await request.post('/api/tables/cases/records/k404/restore', {})
      expect(missing.status()).toBe(404)

      // WHEN: she restores Globex's case
      const response = await request.post('/api/tables/cases/records/k2/restore', {})

      // THEN: it answers as the missing case did
      expect(response.status()).toBe(404)
      expect(await response.json()).toEqual(await missing.json())

      // AND: Globex's case is still in the trash
      const rows = await executeQuery("SELECT deleted_at FROM cases WHERE id = 'k2'")
      expect(rows.rows[0]?.deleted_at).toBeTruthy()
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-021: a batch restore naming another tenant’s trashed record answers as a missing record and restores nothing',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the case desk, and Alice, assigned Acme only
      await startServerWithSchema(caseDeskApp as never)
      const { user } = await createAuthenticatedUser({ email: 'alice@acme.example' })
      await executeQuery(seedTrashedCases(user.id))

      // POSITIVE CONTROL: she batch-restores Acme's case, and a batch
      // restore naming a case that does not exist is refused
      const own = await request.post('/api/tables/cases/records/batch/restore', {
        data: { ids: ['k1'] },
      })
      expect(own.status()).toBe(200)
      const missing = await request.post('/api/tables/cases/records/batch/restore', {
        data: { ids: ['k404'] },
      })
      expect(missing.status()).toBe(404)

      // WHEN: she batch-restores Globex's two cases
      const response = await request.post('/api/tables/cases/records/batch/restore', {
        data: { ids: ['k2', 'k3'] },
      })

      // THEN: it answers as the missing case did
      expect(response.status()).toBe(404)
      expect(await response.json()).toEqual(await missing.json())

      // AND: both stay in the trash
      const rows = await executeQuery(
        "SELECT id FROM cases WHERE deleted_at IS NOT NULL AND client_id = 'c2' ORDER BY id"
      )
      expect(rows.rows.map((r) => r.id)).toEqual(['k2', 'k3'])
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-022: a batch restore admits the role a scoped user holds through her assignment, as the single restore does',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a case desk granting only `customer-admin`, the role Alice
      // holds through her Acme assignment
      await startServerWithSchema(scopedRoleCaseDeskApp as never)
      const { user } = await createAuthenticatedUser({ email: 'alice@acme.example' })
      await executeQuery(seedTrashedCases(user.id))
      await executeQuery(
        "INSERT INTO cases (id, title, client_id, deleted_at) VALUES ('k4', 'Acme lease renewal', 'c1', NOW())"
      )

      // POSITIVE CONTROL: the single restore admits her
      expect((await request.post('/api/tables/cases/records/k1/restore', {})).status()).toBe(200)

      // WHEN: she batch-restores Acme's other case
      const response = await request.post('/api/tables/cases/records/batch/restore', {
        data: { ids: ['k4'] },
      })

      // THEN: it is restored
      expect(response.status()).toBe(200)
      const rows = await executeQuery("SELECT deleted_at FROM cases WHERE id = 'k4'")
      expect(rows.rows[0]?.deleted_at).toBeNull()
    }
  )
})

/**
 * A boolean row-level rule judged on one SQLite row (`-023` to `-026`).
 * SQLite stores a checkbox as `1` or `0`. Every door reads it as `true` / `false` before a rule
 * judges it, so `confidential neq true` hides a confidential report and `published eq true` shows a
 * published notice on both engines, on a read, an update and a delete alike.
 */
const facilitiesDeskApp = {
  name: 'facilities-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'incident_reports',
      fields: [
        { id: 1, name: 'summary', type: 'single-line-text' as const },
        { id: 2, name: 'confidential', type: 'checkbox' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin'],
        delete: ['admin', 'member'],
      },
      rowLevelPermissions: {
        read: { when: { field: 'confidential', operator: 'neq' as const, value: true } },
      },
    },
    {
      id: 2,
      name: 'notices',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'published', type: 'checkbox' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin'],
        delete: ['admin', 'member'],
      },
      rowLevelPermissions: {
        read: { when: { field: 'published', operator: 'eq' as const, value: true } },
      },
    },
    {
      id: 3,
      name: 'invoices',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        { id: 2, name: 'locked', type: 'checkbox' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin'],
        update: ['admin', 'member'],
      },
      rowLevelPermissions: {
        write: { when: { field: 'locked', operator: 'neq' as const, value: true } },
      },
    },
    {
      id: 4,
      name: 'timesheets',
      fields: [
        { id: 1, name: 'week', type: 'single-line-text' as const },
        { id: 2, name: 'draft', type: 'checkbox' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin'],
        update: ['admin', 'member'],
      },
      rowLevelPermissions: {
        write: { when: { field: 'draft', operator: 'eq' as const, value: true } },
      },
    },
  ],
} as const

const FACILITIES_ADMIN = { email: 'ines@facilities.example', password: 'Admin123!' }

/** Admin Inès files one row per entry through the records API; returns their ids. */
const fileFacilitiesRows = async (
  request: any,
  table: string,
  rows: ReadonlyArray<Record<string, unknown>>
): Promise<string[]> => {
  const ids: string[] = []
  for (const fields of rows) {
    const created = await request.post(`/api/tables/${table}/records`, { data: { fields } })
    expect(created.status()).toBe(201)
    ids.push(String((await created.json()).id))
  }
  return ids
}

test.describe('US-TABLES-PERMISSIONS-ROW-LEVEL-PERMISSIONS: a boolean rule judges a SQLite row as the records API reads it', () => {
  test(
    'APP-TABLES-ROW-LEVEL-023: on SQLite, a member cannot delete a row a `neq true` read rule hides from her, as on PostgreSQL',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: a SQLite facilities desk where members never read confidential
      // incident reports, and Inès, an admin, files one confidential and one routine
      await startServerWithSchema(facilitiesDeskApp, { databaseEngine: 'sqlite' })
      await createAuthenticatedAdmin(FACILITIES_ADMIN)
      const [confidential, routine] = await fileFacilitiesRows(request, 'incident_reports', [
        { summary: 'Badge reader logs show a night entry by a contractor', confidential: true },
        { summary: 'Leaking tap in the second-floor kitchen', confidential: false },
      ])

      // AND (control): Théo, a member, reads the routine report and the records
      // API hides the confidential one from him
      await createAuthenticatedMember({ email: 'theo@facilities.example' })
      expect((await request.get(`/api/tables/incident_reports/records/${routine}`)).status()).toBe(
        200
      )
      const hidden = await request.get(`/api/tables/incident_reports/records/${confidential}`)
      expect(hidden.status()).toBe(404)

      // WHEN: he deletes the confidential report
      const response = await request.delete(`/api/tables/incident_reports/records/${confidential}`)

      // THEN: the delete answers as the read did — 404, the same body
      expect(response.status()).toBe(404)
      expect(await response.json()).toEqual(await hidden.json())

      // AND: the report is still there for Inès
      await signIn(FACILITIES_ADMIN)
      const kept = await request.get(`/api/tables/incident_reports/records/${confidential}`)
      expect(kept.status()).toBe(200)
      expect((await kept.json()).fields.summary).toBe(
        'Badge reader logs show a night entry by a contractor'
      )
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-024: on SQLite, a member deletes a row an `eq true` read rule shows her, as on PostgreSQL',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: a SQLite facilities desk where members read published notices
      // only, and Inès, an admin, posts a published and a draft notice
      await startServerWithSchema(facilitiesDeskApp, { databaseEngine: 'sqlite' })
      await createAuthenticatedAdmin(FACILITIES_ADMIN)
      const [published, draft] = await fileFacilitiesRows(request, 'notices', [
        { title: 'Lift B out of service until Thursday', published: true },
        { title: 'Draft: new parking allocation', published: false },
      ])

      // AND (control): Théo, a member, reads the published notice through the
      // records API, and the draft one answers 404 for both reading and deleting
      await createAuthenticatedMember({ email: 'theo@facilities.example' })
      expect((await request.get(`/api/tables/notices/records/${published}`)).status()).toBe(200)
      expect((await request.get(`/api/tables/notices/records/${draft}`)).status()).toBe(404)
      expect((await request.delete(`/api/tables/notices/records/${draft}`)).status()).toBe(404)

      // WHEN: he deletes the published notice he reads
      const response = await request.delete(`/api/tables/notices/records/${published}`)

      // THEN: it is deleted
      expect(response.status()).toBe(204)

      // AND: Inès no longer finds it among the live notices
      await signIn(FACILITIES_ADMIN)
      expect((await request.get(`/api/tables/notices/records/${published}`)).status()).toBe(404)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-025: on SQLite, a member cannot amend a row a `neq true` write rule locks, as on PostgreSQL',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: a SQLite facilities desk where a locked invoice may not be
      // amended, and Inès, an admin, files a locked and an open invoice
      await startServerWithSchema(facilitiesDeskApp, { databaseEngine: 'sqlite' })
      await createAuthenticatedAdmin(FACILITIES_ADMIN)
      const [locked, open] = await fileFacilitiesRows(request, 'invoices', [
        { reference: 'INV-2026-0412', locked: true },
        { reference: 'INV-2026-0413', locked: false },
      ])

      // AND (control): Théo, a member, reads the locked invoice as locked, and
      // amends the open one
      await createAuthenticatedMember({ email: 'theo@facilities.example' })
      const read = await request.get(`/api/tables/invoices/records/${locked}`)
      expect(read.status()).toBe(200)
      expect((await read.json()).fields.locked).toBe(true)
      const amendedOpen = await request.patch(`/api/tables/invoices/records/${open}`, {
        data: { fields: { reference: 'INV-2026-0413-A' } },
      })
      expect(amendedOpen.status()).toBe(200)

      // WHEN: he amends the locked invoice
      const response = await request.patch(`/api/tables/invoices/records/${locked}`, {
        data: { fields: { reference: 'INV-2026-0412-A' } },
      })

      // THEN: the update is refused as for a row outside his rule
      expect(response.status()).toBe(404)

      // AND: Inès still reads the invoice as it was filed
      await signIn(FACILITIES_ADMIN)
      const kept = await request.get(`/api/tables/invoices/records/${locked}`)
      expect((await kept.json()).fields.reference).toBe('INV-2026-0412')
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-026: on SQLite, a member amends a row an `eq true` write rule opens to her, as on PostgreSQL',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a SQLite facilities desk where only a draft timesheet may be
      // amended, and Inès, an admin, files a draft and a submitted timesheet
      await startServerWithSchema(facilitiesDeskApp, { databaseEngine: 'sqlite' })
      await createAuthenticatedAdmin(FACILITIES_ADMIN)
      const [draft, submitted] = await fileFacilitiesRows(request, 'timesheets', [
        { week: '2026-W40', draft: true },
        { week: '2026-W39', draft: false },
      ])

      // AND (control): Théo, a member, reads the draft as a draft, and the
      // submitted timesheet refuses his amendment
      await createAuthenticatedMember({ email: 'theo@facilities.example' })
      const read = await request.get(`/api/tables/timesheets/records/${draft}`)
      expect((await read.json()).fields.draft).toBe(true)
      const refused = await request.patch(`/api/tables/timesheets/records/${submitted}`, {
        data: { fields: { week: '2026-W39 (corrected)' } },
      })
      expect(refused.status()).toBe(404)

      // WHEN: he amends the draft timesheet
      const response = await request.patch(`/api/tables/timesheets/records/${draft}`, {
        data: { fields: { week: '2026-W40 (corrected)' } },
      })

      // THEN: the amendment is saved
      expect(response.status()).toBe(200)
      const after = await request.get(`/api/tables/timesheets/records/${draft}`)
      expect((await after.json()).fields.week).toBe('2026-W40 (corrected)')
    }
  )
})

/**
 * The read rule governs updates too (`APP-TABLES-ROW-LEVEL-027` … `-029`).
 *
 * A row `read.when` hides from its caller is answered as a missing row when she
 * updates it — alone or in a batch — even where `write.when` would admit it: an
 * update must pass BOTH rules. An upsert never matches a hidden row: a record
 * matching only one takes the create branch and answers what creating it
 * answers, leaving the hidden row untouched. A court
 * registry hides sealed files from members (`read.when`) and freezes frozen
 * ones (`write.when`). Théo, a member, may update the registry.
 */
const courtRegistryApp = {
  name: 'court-registry',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'court_files',
      fields: [
        { id: 1, name: 'docket', type: 'single-line-text' as const, unique: true },
        { id: 2, name: 'title', type: 'single-line-text' as const },
        { id: 3, name: 'clearance', type: 'single-line-text' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin', 'member'],
        update: ['admin', 'member'],
      },
      rowLevelPermissions: {
        read: { when: { field: 'clearance', operator: 'neq' as const, value: 'sealed' } },
        write: { when: { field: 'clearance', operator: 'neq' as const, value: 'frozen' } },
      },
    },
  ],
} as const

const SEED_COURT_FILES =
  "INSERT INTO court_files (id, docket, title, clearance) VALUES (100, 'DKT-100', 'Harbor lease dispute', 'open'), (101, 'DKT-101', 'Witness protection order', 'sealed'), (102, 'DKT-102', 'Estate of A. Marlow', 'frozen')"

/** The title the registry holds for a docket, read past every rule. */
const courtTitleOf = async (
  executeQuery: (sql: string) => Promise<{ rows: Record<string, unknown>[] }>,
  docket: string
): Promise<unknown> =>
  (await executeQuery(`SELECT title FROM court_files WHERE docket = '${docket}'`)).rows[0]?.[
    'title'
  ]

eachDialect('APP-TABLES-ROW-LEVEL-027', (dialect) => {
  test(
    'APP-TABLES-ROW-LEVEL-027: updating a row the read rule hides from its caller answers as a missing row and changes nothing, though the write rule admits it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a court registry with an open, a sealed and a frozen file, and
      // Théo, a member who may update the registry
      await startServerWithSchema(courtRegistryApp, { databaseEngine: dialect })
      await executeQuery(SEED_COURT_FILES)
      await createAuthenticatedMember({ email: 'theo@registry.example' })

      // AND (control): he retitles the open file, and the write rule refuses the frozen one
      const open = await request.patch('/api/tables/court_files/records/100', {
        data: { fields: { title: 'Harbor lease dispute (appeal)' } },
      })
      expect(open.status()).toBe(200)
      const frozen = await request.patch('/api/tables/court_files/records/102', {
        data: { fields: { title: 'Estate of A. Marlow (reopened)' } },
      })
      expect(frozen.status()).toBe(404)

      // AND (control): the sealed file reads as a missing one
      expect((await request.get('/api/tables/court_files/records/101')).status()).toBe(404)
      const missing = await request.patch('/api/tables/court_files/records/999', {
        data: { fields: { title: 'Witness protection order (lifted)' } },
      })
      expect(missing.status()).toBe(404)

      // WHEN: he retitles the sealed file
      const sealed = await request.patch('/api/tables/court_files/records/101', {
        data: { fields: { title: 'Witness protection order (lifted)' } },
      })

      // THEN: the answer is the missing file's, status and body
      expect(sealed.status()).toBe(404)
      expect(await sealed.json()).toEqual(await missing.json())

      // AND: the sealed file keeps its title
      expect(await courtTitleOf(executeQuery, 'DKT-101')).toBe('Witness protection order')
    }
  )
})

eachDialect('APP-TABLES-ROW-LEVEL-028', (dialect) => {
  test(
    'APP-TABLES-ROW-LEVEL-028: a batch update naming a row the read rule hides from its caller answers as one naming a missing row, and changes nothing',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the court registry, and Théo, a member
      await startServerWithSchema(courtRegistryApp, { databaseEngine: dialect })
      await executeQuery(SEED_COURT_FILES)
      await createAuthenticatedMember({ email: 'theo@registry.example' })

      // AND (control): a batch retitling the open file alone is applied
      const readable = await request.patch('/api/tables/court_files/records/batch', {
        data: { records: [{ id: 100, fields: { title: 'Harbor lease dispute (appeal)' } }] },
      })
      expect(readable.status()).toBe(200)
      expect(await courtTitleOf(executeQuery, 'DKT-100')).toBe('Harbor lease dispute (appeal)')

      // AND (control): a batch retitling the open file and a missing one is refused
      const missing = await request.patch('/api/tables/court_files/records/batch', {
        data: {
          records: [
            { id: 100, fields: { title: 'Harbor lease dispute (second appeal)' } },
            { id: 999, fields: { title: 'Witness protection order (lifted)' } },
          ],
        },
      })
      expect(missing.ok()).toBe(false)

      // WHEN: he sends the same batch naming the sealed file
      const sealed = await request.patch('/api/tables/court_files/records/batch', {
        data: {
          records: [
            { id: 100, fields: { title: 'Harbor lease dispute (second appeal)' } },
            { id: 101, fields: { title: 'Witness protection order (lifted)' } },
          ],
        },
      })

      // THEN: the answer is the missing file's, status and body
      expect(sealed.status()).toBe(missing.status())
      expect(await sealed.json()).toEqual(await missing.json())

      // AND: neither file was retitled
      expect(await courtTitleOf(executeQuery, 'DKT-101')).toBe('Witness protection order')
      expect(await courtTitleOf(executeQuery, 'DKT-100')).toBe('Harbor lease dispute (appeal)')
    }
  )
})

eachDialect('APP-TABLES-ROW-LEVEL-029', (dialect) => {
  test(
    'APP-TABLES-ROW-LEVEL-029: an upsert whose only match is a row the read rule hides from its caller answers exactly what creating that record answers, and neither updates the hidden row nor files a second one',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the court registry, and Théo, a member
      await startServerWithSchema(courtRegistryApp, { databaseEngine: dialect })
      await executeQuery(SEED_COURT_FILES)
      await createAuthenticatedMember({ email: 'theo@registry.example' })

      // AND (control): an upsert matching the open file updates it
      const open = await request.post('/api/tables/court_files/records/upsert', {
        data: {
          records: [{ fields: { docket: 'DKT-100', title: 'Harbor lease dispute (appeal)' } }],
          fieldsToMergeOn: ['docket'],
        },
      })
      expect(open.status()).toBe(200)
      expect(await courtTitleOf(executeQuery, 'DKT-100')).toBe('Harbor lease dispute (appeal)')

      // AND: what creating a file on the sealed docket answers him — the
      // docket is unique, so the generic duplicate-value answer
      const created = await request.post('/api/tables/court_files/records', {
        data: { fields: { docket: 'DKT-101', title: 'Witness protection order (lifted)' } },
      })
      expect(created.ok()).toBe(false)

      // WHEN: he upserts on the sealed file's docket
      const sealed = await request.post('/api/tables/court_files/records/upsert', {
        data: {
          records: [{ fields: { docket: 'DKT-101', title: 'Witness protection order (lifted)' } }],
          fieldsToMergeOn: ['docket'],
        },
      })

      // THEN: the hidden row is no match — the upsert takes the create branch
      // and answers exactly what the create answered, never a refusal of its own
      expect(sealed.status()).toBe(created.status())
      expect(await sealed.json()).toEqual(await created.json())

      // AND: the sealed file keeps its title, and no second file holds its docket
      expect(await courtTitleOf(executeQuery, 'DKT-101')).toBe('Witness protection order')
      const dockets = await executeQuery("SELECT id FROM court_files WHERE docket = 'DKT-101'")
      expect(dockets.rows).toHaveLength(1)
    }
  )
})

/**
 * A row rule judges a stored value by its field's type, on every door
 * (`APP-TABLES-ROW-LEVEL-030` … `-034`).
 *
 * The records list answers a read rule in SQL, where the database compares a
 * number as a number and a date as a date. A single read, an update, a delete
 * and the history answer the same rule against the row they fetched. The two
 * must agree for every stored shape: a row the list hides is a missing row to
 * every other door, and a row the list shows is the caller's to read and write.
 *
 * A supplier catalogue hides one price from members, and a works planner shows
 * them the visits of one day and of one instant. Inès, an admin, files the rows
 * through the records API; Théo, a member, may update and delete them.
 */
const supplierCatalogueApp = {
  name: 'supplier-catalogue',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'price_lines',
      fields: [
        { id: 1, name: 'item', type: 'single-line-text' as const },
        { id: 2, name: 'unit_price', type: 'decimal' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin'],
        update: ['admin', 'member'],
        delete: ['admin', 'member'],
      },
      rowLevelPermissions: {
        read: { when: { field: 'unit_price', operator: 'neq' as const, value: 12.5 } },
      },
    },
    {
      id: 2,
      name: 'promotions',
      fields: [
        { id: 1, name: 'item', type: 'single-line-text' as const },
        { id: 2, name: 'unit_price', type: 'decimal' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin'],
        update: ['admin', 'member'],
      },
      rowLevelPermissions: {
        read: { when: { field: 'unit_price', operator: 'eq' as const, value: 12.5 } },
      },
    },
    {
      id: 3,
      name: 'site_visits',
      fields: [
        { id: 1, name: 'site', type: 'single-line-text' as const },
        { id: 2, name: 'visit_day', type: 'date' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin'],
        update: ['admin', 'member'],
        delete: ['admin', 'member'],
      },
      rowLevelPermissions: {
        read: { when: { field: 'visit_day', operator: 'neq' as const, value: '2026-10-01' } },
      },
    },
    {
      id: 4,
      name: 'day_plan',
      fields: [
        { id: 1, name: 'site', type: 'single-line-text' as const },
        { id: 2, name: 'visit_day', type: 'date' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin'],
        update: ['admin', 'member'],
      },
      rowLevelPermissions: {
        read: { when: { field: 'visit_day', operator: 'eq' as const, value: '2026-10-01' } },
      },
    },
    {
      id: 5,
      name: 'inspections',
      fields: [
        { id: 1, name: 'site', type: 'single-line-text' as const },
        { id: 2, name: 'starts_at', type: 'datetime' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin'],
        update: ['admin', 'member'],
      },
      rowLevelPermissions: {
        read: {
          when: {
            field: 'starts_at',
            operator: 'eq' as const,
            value: '2026-10-01T09:30:00.000Z',
          },
        },
      },
    },
  ],
} as const

const CATALOGUE_ADMIN = { email: 'ines@catalogue.example', password: 'Admin123!' }

/** The ids of a list as the caller reads it. */
const listedIds = async (request: any, table: string): Promise<string[]> => {
  const response = await request.get(`/api/tables/${table}/records`)
  expect(response.status()).toBe(200)
  const body = await response.json()
  return body.records.map((record: { id: unknown }) => String(record.id))
}

/** Inès files the rows, then Théo, a member, signs in; returns their ids in order. */
const fileCatalogueRows = async (
  {
    request,
    createAuthenticatedAdmin,
    createAuthenticatedMember,
  }: {
    readonly request: any
    readonly createAuthenticatedAdmin: (user: typeof CATALOGUE_ADMIN) => Promise<unknown>
    readonly createAuthenticatedMember: (user: { email: string }) => Promise<unknown>
  },
  table: string,
  rows: ReadonlyArray<Record<string, unknown>>
): Promise<string[]> => {
  await createAuthenticatedAdmin(CATALOGUE_ADMIN)
  const ids = await fileFacilitiesRows(request, table, rows)
  await createAuthenticatedMember({ email: 'theo@catalogue.example' })
  return ids
}

eachDialect('APP-TABLES-ROW-LEVEL-030', (dialect) => {
  test(
    'APP-TABLES-ROW-LEVEL-030: a number rule hides the same price from the list, a single read, an update and a delete',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a catalogue whose read rule hides the 12.50 price from members
      await startServerWithSchema(supplierCatalogueApp, { databaseEngine: dialect })
      const [hidden, shown] = await fileCatalogueRows(
        { request, createAuthenticatedAdmin, createAuthenticatedMember },
        'price_lines',
        [
          { item: 'Hex bolts M8, box of 100', unit_price: 12.5 },
          { item: 'Flat washers M8, box of 200', unit_price: 20 },
        ]
      )

      // AND (control): the list Théo reads holds the 20.00 line only
      expect(await listedIds(request, 'price_lines')).toEqual([shown])
      const missing = await request.get('/api/tables/price_lines/records/99999')
      expect(missing.status()).toBe(404)

      // WHEN: he reads, amends and deletes the hidden line by its id
      const read = await request.get(`/api/tables/price_lines/records/${hidden}`)
      const amended = await request.patch(`/api/tables/price_lines/records/${hidden}`, {
        data: { fields: { item: 'Hex bolts M8, box of 100 (repriced)' } },
      })
      const deleted = await request.delete(`/api/tables/price_lines/records/${hidden}`)

      // THEN: every door answers as for a missing line
      expect(read.status()).toBe(404)
      expect(amended.status()).toBe(404)
      expect(deleted.status()).toBe(404)
      expect(await read.json()).toEqual(await missing.json())
    }
  )
})

eachDialect('APP-TABLES-ROW-LEVEL-031', (dialect) => {
  test(
    'APP-TABLES-ROW-LEVEL-031: a number rule opens the same price to the list, a single read and an update',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a promotions table whose read rule shows members the 12.50 price only
      await startServerWithSchema(supplierCatalogueApp, { databaseEngine: dialect })
      const [promoted] = await fileCatalogueRows(
        { request, createAuthenticatedAdmin, createAuthenticatedMember },
        'promotions',
        [
          { item: 'Hex bolts M8, box of 100', unit_price: 12.5 },
          { item: 'Flat washers M8, box of 200', unit_price: 20 },
        ]
      )

      // AND (control): the list Théo reads holds the promoted line only
      expect(await listedIds(request, 'promotions')).toEqual([promoted])

      // WHEN: he reads and amends that line
      const read = await request.get(`/api/tables/promotions/records/${promoted}`)
      const amended = await request.patch(`/api/tables/promotions/records/${promoted}`, {
        data: { fields: { item: 'Hex bolts M8, box of 100 (autumn offer)' } },
      })

      // THEN: both reach it
      expect(read.status()).toBe(200)
      expect(amended.status()).toBe(200)
    }
  )
})

eachDialect('APP-TABLES-ROW-LEVEL-032', (dialect) => {
  test(
    'APP-TABLES-ROW-LEVEL-032: a date rule hides the same visit from the list, a single read, an update and a delete',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a planner whose read rule hides the visits of 1 October from members
      await startServerWithSchema(supplierCatalogueApp, { databaseEngine: dialect })
      const [hidden, shown] = await fileCatalogueRows(
        { request, createAuthenticatedAdmin, createAuthenticatedMember },
        'site_visits',
        [
          { site: 'Quai de Seine depot', visit_day: '2026-10-01' },
          { site: 'Ivry workshop', visit_day: '2026-10-02' },
        ]
      )

      // AND (control): the list Théo reads holds the 2 October visit only
      expect(await listedIds(request, 'site_visits')).toEqual([shown])

      // WHEN: he reads, amends and deletes the hidden visit by its id
      const read = await request.get(`/api/tables/site_visits/records/${hidden}`)
      const amended = await request.patch(`/api/tables/site_visits/records/${hidden}`, {
        data: { fields: { site: 'Quai de Seine depot (moved)' } },
      })
      const deleted = await request.delete(`/api/tables/site_visits/records/${hidden}`)

      // THEN: every door answers as for a missing visit
      expect(read.status()).toBe(404)
      expect(amended.status()).toBe(404)
      expect(deleted.status()).toBe(404)
    }
  )
})

eachDialect('APP-TABLES-ROW-LEVEL-033', (dialect) => {
  test(
    'APP-TABLES-ROW-LEVEL-033: a date rule opens the same visit to the list, a single read, an update and its history',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a day plan whose read rule shows members the visits of 1 October only
      await startServerWithSchema(supplierCatalogueApp, { databaseEngine: dialect })
      const [planned] = await fileCatalogueRows(
        { request, createAuthenticatedAdmin, createAuthenticatedMember },
        'day_plan',
        [
          { site: 'Quai de Seine depot', visit_day: '2026-10-01' },
          { site: 'Ivry workshop', visit_day: '2026-10-02' },
        ]
      )

      // AND (control): the list Théo reads holds the 1 October visit only
      expect(await listedIds(request, 'day_plan')).toEqual([planned])

      // WHEN: he reads the visit, amends it and opens its history
      const read = await request.get(`/api/tables/day_plan/records/${planned}`)
      const amended = await request.patch(`/api/tables/day_plan/records/${planned}`, {
        data: { fields: { site: 'Quai de Seine depot, gate B' } },
      })
      const history = await request.get(`/api/tables/day_plan/records/${planned}/history`)

      // THEN: every door reaches it
      expect(read.status()).toBe(200)
      expect(amended.status()).toBe(200)
      expect(history.status()).toBe(200)
    }
  )
})

eachDialect('APP-TABLES-ROW-LEVEL-034', (dialect) => {
  test(
    'APP-TABLES-ROW-LEVEL-034: a date-and-time rule opens the same inspection to the list, a single read, an update and its history',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: inspections whose read rule shows members the one starting at 09:30 UTC on 1 October
      await startServerWithSchema(supplierCatalogueApp, { databaseEngine: dialect })
      const [scheduled] = await fileCatalogueRows(
        { request, createAuthenticatedAdmin, createAuthenticatedMember },
        'inspections',
        [
          { site: 'Quai de Seine depot', starts_at: '2026-10-01T09:30:00.000Z' },
          { site: 'Ivry workshop', starts_at: '2026-10-01T14:00:00.000Z' },
        ]
      )

      // AND (control): the list Théo reads holds the 09:30 inspection only
      expect(await listedIds(request, 'inspections')).toEqual([scheduled])

      // WHEN: he reads the inspection, amends it and opens its history
      const read = await request.get(`/api/tables/inspections/records/${scheduled}`)
      const amended = await request.patch(`/api/tables/inspections/records/${scheduled}`, {
        data: { fields: { site: 'Quai de Seine depot, gate B' } },
      })
      const history = await request.get(`/api/tables/inspections/records/${scheduled}/history`)

      // THEN: every door reaches it
      expect(read.status()).toBe(200)
      expect(amended.status()).toBe(200)
      expect(history.status()).toBe(200)
    }
  )
})

/**
 * A row rule that cannot match the field's stored type is refused before the
 * app starts (`APP-TABLES-ROW-LEVEL-035` … `-037`), by `sovrium validate` and
 * by the boot that runs the same validation, with what to write instead.
 */
const ruledCatalogue = (field: Record<string, unknown>, value: unknown) => ({
  name: 'ruled-catalogue',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'price_lines',
      fields: [
        { id: 1, name: 'item', type: 'single-line-text' as const },
        { id: 2, name: 'ruled', ...field },
        { id: 3, name: 'owner', type: 'created-by' as const },
      ],
      permissions: { read: 'authenticated' as const },
      rowLevelPermissions: {
        read: {
          when: {
            logic: 'and' as const,
            conditions: [
              { field: 'owner', operator: 'eq' as const, value: '$currentUser.id' },
              { field: 'ruled', operator: 'neq' as const, value },
            ],
          },
        },
      },
    },
  ],
})

test(
  'APP-TABLES-ROW-LEVEL-035: a row rule on a multi-select field is refused before the app starts',
  { tag: ['@spec', '@domain:tables'] },
  async ({ startServerWithSchema }) => {
    // GIVEN: a catalogue whose read rule compares a multi-select field with one option
    const config = ruledCatalogue(
      { type: 'multi-select', options: ['fasteners', 'tools'] },
      'fasteners'
    )

    // WHEN: the app starts
    const boot = startServerWithSchema(config as any)

    // THEN: it is refused, naming the multi-select field and what to rule on instead
    await expect(boot).rejects.toThrow(/"ruled" is a multi-select field/)
  }
)

test(
  'APP-TABLES-ROW-LEVEL-036: a row rule comparing a number field with text is refused before the app starts, saying to write the number',
  { tag: ['@spec', '@domain:tables'] },
  async ({ startServerWithSchema }) => {
    // GIVEN: a catalogue whose read rule compares a decimal price with the text "12.50"
    const config = ruledCatalogue({ type: 'decimal' }, '12.50')

    // WHEN: the app starts
    const boot = startServerWithSchema(config as any)

    // THEN: it is refused, saying to write the value as a number
    await expect(boot).rejects.toThrow(/write 12\.5 as a number/)
  }
)

test(
  'APP-TABLES-ROW-LEVEL-037: a row rule comparing a date field with something that is not a date is refused by sovrium validate, saying how to write the date',
  { tag: ['@spec', '@domain:tables'] },
  async () => {
    // GIVEN: a config whose read rule compares a date with "1 October"
    const configPath = await createTempConfigFile(
      JSON.stringify(ruledCatalogue({ type: 'date' }, '1 October')),
      'json'
    )
    const accepted = await createTempConfigFile(
      JSON.stringify(ruledCatalogue({ type: 'date' }, '2026-10-01')),
      'json'
    )

    try {
      // AND (control): the same rule written as a date is valid
      const control = await captureCliCommand('validate', [accepted])
      expect(control.exitCode).toBe(0)

      // WHEN: the config is validated
      const { exitCode, stdout, stderr } = await captureCliCommand('validate', [configPath])

      // THEN: it is refused, saying to write the date as YYYY-MM-DD
      expect(exitCode).not.toBe(0)
      expect(`${stdout}\n${stderr}`).toMatch(/write the date as YYYY-MM-DD/)
    } finally {
      await cleanupTempConfigFile(configPath)
      await cleanupTempConfigFile(accepted)
    }
  }
)

/**
 * A row rule naming the active scope is refused before the app starts
 * (`APP-TABLES-ROW-LEVEL-044`, `-045`).
 *
 * `$currentUser.activeAssignment` is the one record a person picked among her
 * assignments. Page data-source filters resolve it; no row rule does, so a rule naming it would
 * match no record at all. `sovrium validate` and the boot refuse it, saying to scope the rule with
 * `$currentUser.assignments.<table>`, which every door resolves.
 */
const engagementsDesk = (value: unknown) => ({
  name: 'engagements-desk',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [{ name: 'fractional-cfo' }],
    scopeTables: ['clients'],
  },
  tables: [
    {
      id: 1,
      name: 'clients',
      primaryKey: { type: 'text' as const, field: 'id' as const },
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
    },
    {
      id: 2,
      name: 'invoices',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        { id: 2, name: 'client_id', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin', 'fractional-cfo'] },
      rowLevelPermissions: {
        read: { when: { field: 'client_id', operator: 'in' as const, value } },
      },
    },
  ],
})

/** The refusal names the reference and says what to write instead. */
const ACTIVE_SCOPE_REFUSAL =
  /\$currentUser\.activeAssignment[\s\S]*use \$currentUser\.assignments\.<table>/

test(
  'APP-TABLES-ROW-LEVEL-044: a row rule naming the active scope is refused before the app starts, saying to use the assignments of a table',
  { tag: ['@spec', '@domain:tables'] },
  async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
    // GIVEN: an engagements desk whose invoices rule names the active scope
    const refused = engagementsDesk('$currentUser.activeAssignment')

    // WHEN: the app starts
    const boot = startServerWithSchema(refused as never)

    // THEN: it is refused, naming the reference and what to write instead
    await expect(boot).rejects.toThrow(ACTIVE_SCOPE_REFUSAL)

    // WHEN (control): the same rule scoped with the assignments of the clients table
    await startServerWithSchema(engagementsDesk('$currentUser.assignments.clients') as never)
    const { user } = await createAuthenticatedUser({ email: 'claire@cfo.example' })
    await executeQuery([
      "INSERT INTO clients (id, name) VALUES ('c1', 'Atelier Brun'), ('c2', 'Maison Vidal')",
      "INSERT INTO invoices (reference, client_id) VALUES ('F-2026-014', 'c1'), ('F-2026-015', 'c2')",
      userAccessInsert('postgres', {
        userId: user.id,
        tableSlug: 'clients',
        recordIds: ['c1'],
        role: 'fractional-cfo',
      }),
    ])

    // THEN: the app starts and the rule shows her the invoices of her assigned client only
    const listed = await request.get('/api/tables/invoices/records')
    expect(listed.status()).toBe(200)
    const references = (
      (await listed.json()).records as ReadonlyArray<{ fields: { reference: string } }>
    ).map((record) => record.fields.reference)
    expect(references).toEqual(['F-2026-014'])
  }
)

test(
  'APP-TABLES-ROW-LEVEL-045: a row rule naming the active scope in its structured form is refused by sovrium validate, and the assignments of a table are valid',
  { tag: ['@spec', '@domain:tables'] },
  async () => {
    // GIVEN: a config whose read rule names the active scope in the structured form
    const configPath = await createTempConfigFile(
      JSON.stringify(engagementsDesk({ kind: 'currentUser', path: { kind: 'activeAssignment' } })),
      'json'
    )
    const accepted = await createTempConfigFile(
      JSON.stringify(
        engagementsDesk({ kind: 'currentUser', path: { kind: 'assignment', tableSlug: 'clients' } })
      ),
      'json'
    )

    try {
      // AND (control): the same rule on the assignments of the clients table is valid
      const control = await captureCliCommand('validate', [accepted])
      expect(control.exitCode).toBe(0)

      // WHEN: the config is validated
      const { exitCode, stdout, stderr } = await captureCliCommand('validate', [configPath])

      // THEN: it is refused, naming the reference and what to write instead
      expect(exitCode).not.toBe(0)
      expect(`${stdout}\n${stderr}`).toMatch(ACTIVE_SCOPE_REFUSAL)
    } finally {
      await cleanupTempConfigFile(configPath)
      await cleanupTempConfigFile(accepted)
    }
  }
)

/**
 * An empty field under a `neq` rule (`APP-TABLES-ROW-LEVEL-038`, `-039`).
 *
 * The records list answers `status neq draft` in SQL, where an empty (NULL)
 * status is not "different from draft" and the row is dropped. A single read,
 * an update and the activity feed answer the same rule against the row. They
 * must agree: an empty value satisfies no rule, so a row the list hides is a
 * missing row to every other door.
 *
 * A knowledge base hides drafts from members. Inès, an admin, files one
 * published runbook and one whose status she leaves empty; Théo, a member,
 * may update documents.
 */
const knowledgeBaseApp = {
  name: 'knowledge-base',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'documents',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'status',
          type: 'single-select' as const,
          options: ['draft', 'published', 'archived'],
        },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin'],
        update: ['admin', 'member'],
      },
      rowLevelPermissions: {
        read: { when: { field: 'status', operator: 'neq' as const, value: 'draft' } },
      },
    },
  ],
} as const

eachDialect('APP-TABLES-ROW-LEVEL-038', (dialect) => {
  test(
    'APP-TABLES-ROW-LEVEL-038: a row whose ruled field is empty, hidden from the list by a `neq` rule, is missing to a single read, an update and the activity feed',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a knowledge base whose read rule hides drafts from members,
      // holding a published runbook and a runbook with no status at all
      await startServerWithSchema(knowledgeBaseApp, { databaseEngine: dialect })
      const [published, unfiled] = await fileCatalogueRows(
        { request, createAuthenticatedAdmin, createAuthenticatedMember },
        'documents',
        [
          { title: 'Restoring the nightly backup', status: 'published' },
          { title: 'Rotating the API signing key' },
        ]
      )

      // AND (control): the list Théo reads holds the published runbook only
      expect(await listedIds(request, 'documents')).toEqual([published])
      const missing = await request.get('/api/tables/documents/records/99999')
      expect(missing.status()).toBe(404)

      // WHEN: he reads and amends the runbook with no status by its id, and
      // lists the activity
      const read = await request.get(`/api/tables/documents/records/${unfiled}`)
      const amended = await request.patch(`/api/tables/documents/records/${unfiled}`, {
        data: { fields: { title: 'Rotating the API signing key (revised)' } },
      })
      const activity = await request.get('/api/activity')

      // THEN: the read and the update answer as for a missing document, as
      // the list does
      expect(read.status()).toBe(404)
      expect(amended.status()).toBe(404)
      expect(await read.json()).toEqual(await missing.json())

      // AND: the activity feed holds the published runbook's entry and none
      // of the runbook with no status
      expect(activity.status()).toBe(200)
      const recordIds = (await activity.json()).activities.map((a: any) => String(a.recordId))
      expect(recordIds).toContain(published)
      expect(recordIds).not.toContain(unfiled)
    }
  )
})

/**
 * A `create.when` rule judges the row as it will be stored (`-039`).
 *
 * A filing desk refuses drafts at creation: `status neq draft`. A runbook's
 * status defaults to `published`, a note's has no default. A body that leaves
 * the status out is judged with the default the database will store, and a
 * field with no default is stored empty, which satisfies no rule.
 */
const filingDeskApp = {
  name: 'filing-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'runbooks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'status',
          type: 'single-select' as const,
          options: ['draft', 'published', 'archived'],
          default: 'published',
        },
      ],
      permissions: { read: 'authenticated' as const, create: ['admin', 'member'] },
      rowLevelPermissions: {
        create: { when: { field: 'status', operator: 'neq' as const, value: 'draft' } },
      },
    },
    {
      id: 2,
      name: 'notes',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'status',
          type: 'single-select' as const,
          options: ['draft', 'published', 'archived'],
        },
      ],
      permissions: { read: 'authenticated' as const, create: ['admin', 'member'] },
      rowLevelPermissions: {
        create: { when: { field: 'status', operator: 'neq' as const, value: 'draft' } },
      },
    },
  ],
} as const

eachDialect('APP-TABLES-ROW-LEVEL-039', (dialect) => {
  test(
    'APP-TABLES-ROW-LEVEL-039: a create that leaves a `neq`-ruled field out is judged with its default, and refused when the field has none',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: a filing desk refusing drafts at creation, and Théo, a member
      await startServerWithSchema(filingDeskApp, { databaseEngine: dialect })
      await createAuthenticatedMember({ email: 'theo@catalogue.example' })

      // AND (control): a note naming a status other than draft is filed
      const named = await request.post('/api/tables/notes/records', {
        data: { fields: { title: 'Weekly backup check', status: 'published' } },
      })
      expect(named.status()).toBe(201)

      // AND (control): a note naming draft is refused, the out-of-scope answer
      const draft = await request.post('/api/tables/notes/records', {
        data: { fields: { title: 'Quarterly restore drill', status: 'draft' } },
      })
      expect(draft.status()).toBe(404)

      // WHEN: he files a runbook and a note, each leaving the status out
      const runbook = await request.post('/api/tables/runbooks/records', {
        data: { fields: { title: 'Restoring the nightly backup' } },
      })
      const note = await request.post('/api/tables/notes/records', {
        data: { fields: { title: 'Rotating the API signing key' } },
      })

      // THEN: the runbook is filed with its default status
      expect(runbook.status()).toBe(201)
      const filed = await request.get(`/api/tables/runbooks/records/${(await runbook.json()).id}`)
      expect((await filed.json()).fields.status).toBe('published')

      // AND: the note, whose status would be stored empty, is refused exactly as
      // the draft is, and nothing is filed
      expect(note.status()).toBe(404)
      expect(await note.json()).toEqual(await draft.json())
      expect(await listedIds(request, 'notes')).toEqual([String((await named.json()).id)])
    }
  )
})

/**
 * A rule naming the reader's email address (`-040`, `-041`).
 *
 * A support desk: a customer reads the cases opened under her email address.
 * The page that draws a case resolves `$currentUser.email` to the signed-in
 * person's address; the records API must resolve it to the same address, so
 * her own case is hers on both, and a case whose address is empty — opened by
 * nobody — is hers on neither.
 */
const supportDeskApp = {
  name: 'support-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'cases',
      fields: [
        { id: 1, name: 'subject', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'requester_email', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin', 'member'] },
      rowLevelPermissions: {
        read: {
          when: {
            field: 'requester_email',
            operator: 'eq' as const,
            value: '$currentUser.email',
          },
        },
      },
    },
  ],
} as const

const SUPPORT_DESK_CASES = `INSERT INTO cases (id, subject, requester_email) VALUES
  (100, 'Invoice shows the wrong VAT rate', 'alice@acme.example'),
  (101, 'Cannot reset my password', 'bob@globex.example'),
  (102, 'Refund never arrived', '')`

test(
  'APP-TABLES-ROW-LEVEL-040: under a rule naming the email of the reader, a single read opens her own case and answers a case with an empty email as a missing one',
  { tag: ['@spec', '@domain:tables'] },
  async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
    // GIVEN: three cases — Alice's, Bob's, and one with no requester email —
    // and Alice signed in as a member
    await startServerWithSchema(supportDeskApp)
    await executeQuery(SUPPORT_DESK_CASES)
    await createAuthenticatedMember({ email: 'alice@acme.example' })

    // AND (control): a case that does not exist answers 404
    const missing = await request.get('/api/tables/cases/records/99999')
    expect(missing.status()).toBe(404)
    const missingBody = await missing.json()

    // WHEN: she reads her own case by its id
    const own = await request.get('/api/tables/cases/records/100')

    // THEN: the case is hers
    expect(own.status()).toBe(200)
    expect((await own.json()).fields.subject).toBe('Invoice shows the wrong VAT rate')

    // WHEN: she reads the case with no requester email, and Bob's
    const unassigned = await request.get('/api/tables/cases/records/102')
    const foreign = await request.get('/api/tables/cases/records/101')

    // THEN: both answer exactly as the missing case
    expect(unassigned.status()).toBe(404)
    expect(await unassigned.json()).toEqual(missingBody)
    expect(foreign.status()).toBe(404)
    expect(await foreign.json()).toEqual(missingBody)
  }
)

test(
  'APP-TABLES-ROW-LEVEL-041: under a rule naming the email of the reader, the list holds her own case and no case with an empty email',
  { tag: ['@spec', '@domain:tables'] },
  async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
    // GIVEN: three cases — Alice's, Bob's, and one with no requester email —
    // and Alice signed in as a member
    await startServerWithSchema(supportDeskApp)
    await executeQuery(SUPPORT_DESK_CASES)
    await createAuthenticatedMember({ email: 'alice@acme.example' })

    // WHEN: she lists the cases
    const ids = await listedIds(request, 'cases')

    // THEN: the list holds her own case, and neither Bob's nor the one with no email
    expect(ids).toEqual(['100'])
  }
)

/**
 * A notice board anyone may read (`read: all`), whose rows are scoped by a rule
 * that names the signed-in person. A visitor with no session has no identity
 * to judge such a rule against, so she reads nothing — not the rows that
 * happen to match the placeholder the records API gives an anonymous request.
 */
const noticeBoardApp = (when: {
  readonly logic: 'and' | 'or'
  readonly conditions: readonly {
    readonly field: string
    readonly operator: 'eq' | 'neq'
    readonly value: string
  }[]
}) =>
  ({
    name: 'notice-board',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 1,
        name: 'notices',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'audience', type: 'single-line-text' as const },
          { id: 3, name: 'owner', type: 'single-line-text' as const },
        ],
        permissions: { read: 'all' as const },
        rowLevelPermissions: { read: { when } },
      },
    ],
  }) as const

const NOTICES = `INSERT INTO notices (id, title, audience, owner) VALUES
  (1, 'Visitors: the lobby closes at six', 'guest', 'guest'),
  (2, 'Payroll moves to the 25th', 'member', 'u-ops'),
  (3, 'Board minutes, March', 'admin', 'u-board')`

test(
  'APP-TABLES-ROW-LEVEL-042: under a rule naming the signed-in person, a visitor with no session reads no record of a table open to everyone',
  { tag: ['@spec', '@domain:tables'] },
  async ({ request, startServerWithSchema, executeQuery }) => {
    // GIVEN: a notice board anyone may read, scoped by a rule naming the
    // signed-in person (her role, or rows somebody else owns), and a visitor
    // who is not signed in
    await startServerWithSchema(
      noticeBoardApp({
        logic: 'or',
        conditions: [
          { field: 'audience', operator: 'eq', value: '$currentUser.role' },
          { field: 'owner', operator: 'neq', value: '$currentUser.id' },
        ],
      })
    )
    await executeQuery(NOTICES)

    // AND (control): a notice that does not exist answers 404
    const missing = await request.get('/api/tables/notices/records/99999')
    expect(missing.status()).toBe(404)
    const missingBody = await missing.json()

    // WHEN: she lists the notices
    const list = await request.get('/api/tables/notices/records')

    // THEN: the list is empty
    expect(list.status()).toBe(200)
    expect((await list.json()).records).toEqual([])

    // AND: every notice answers exactly as the missing one
    for (const id of [1, 2, 3]) {
      const one = await request.get(`/api/tables/notices/records/${id}`)
      expect(one.status()).toBe(404)
      expect(await one.json()).toEqual(missingBody)
    }
  }
)

/**
 * A sales pipeline whose rows are scoped by a column members may not read:
 * the rule still reads the stored column, so a member reaches the same deal on
 * its own address as in the list — the deal, less the column.
 */
const regionalPipelineApp = {
  name: 'regional-pipeline',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'deals',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'region', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin', 'member'],
        fields: [{ field: 'region', read: ['admin'] }],
      },
      rowLevelPermissions: {
        read: { when: { field: 'region', operator: 'eq' as const, value: 'north' } },
      },
    },
  ],
} as const

test(
  'APP-TABLES-ROW-LEVEL-043: under a rule on a column the reader may not read, a single read opens the record the list shows her, without the column',
  { tag: ['@spec', '@domain:tables'] },
  async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
    // GIVEN: a northern and a southern deal, the region readable by admins only,
    // and Théo signed in as a member
    await startServerWithSchema(regionalPipelineApp)
    await executeQuery(`INSERT INTO deals (id, title, region) VALUES
      (1, 'Harbour cranes renewal', 'north'),
      (2, 'Vineyard irrigation', 'south')`)
    await createAuthenticatedMember({ email: 'theo@pipeline.example' })

    // AND (control): the list holds the northern deal only
    expect(await listedIds(request, 'deals')).toEqual(['1'])

    // WHEN: he reads the northern deal by its id
    const north = await request.get('/api/tables/deals/records/1')

    // THEN: the deal is his, without the region
    expect(north.status()).toBe(200)
    const body = await north.json()
    expect(body.fields.title).toBe('Harbour cranes renewal')
    expect(body.fields).not.toHaveProperty('region')

    // AND: the southern deal still answers 404
    expect((await request.get('/api/tables/deals/records/2')).status()).toBe(404)
  }
)

/**
 * A row rule read through one relationship (`APP-TABLES-ROW-LEVEL-046`, `-047`).
 *
 * A deployment belongs to an app, and an app to the member who created it. The
 * rule on `deployments` names the owner through the relationship —
 * `app_ref.created_by` — which the predicate's own description offers ("Table field (or relation
 * chain like "project.client_id")"). One hop through a many-to-one relationship is the shape a
 * scoped child table needs; a chain the engine cannot follow is refused when the config is
 * validated, never discovered as a 500.
 */
const ownedDeploymentsApp = (field: string) =>
  ({
    name: 'cloud-control-plane',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 1,
        name: 'apps',
        fields: [
          { id: 1, name: 'slug', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'created_by', type: 'created-by' as const },
          { id: 3, name: 'region', type: 'single-line-text' as const },
        ],
        permissions: { read: ['admin', 'member'] },
        rowLevelPermissions: {
          read: {
            when: { field: 'created_by', operator: 'eq' as const, value: '$currentUser.id' },
          },
        },
      },
      {
        id: 2,
        name: 'deployments',
        fields: [
          { id: 1, name: 'revision', type: 'single-line-text' as const, required: true },
          {
            id: 2,
            name: 'app_ref',
            type: 'relationship' as const,
            relatedTable: 'apps',
            relationType: 'many-to-one' as const,
            displayField: 'slug',
          },
          { id: 3, name: 'status', type: 'single-line-text' as const },
        ],
        permissions: { read: ['admin', 'member'], update: ['admin', 'member'] },
        rowLevelPermissions: {
          read: { when: { field, operator: 'eq' as const, value: '$currentUser.id' } },
          write: { when: { field, operator: 'eq' as const, value: '$currentUser.id' } },
        },
      },
    ],
  }) as const

test(
  'APP-TABLES-ROW-LEVEL-046: a row rule naming a column of a related row through a many-to-one relationship scopes every read and update to the rows it names',
  { tag: ['@spec', '@domain:tables'] },
  async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember, signOut }) => {
    // GIVEN: two members, each the creator of one app, and one deployment per
    // app, under a rule reading the owner through `app_ref.created_by`
    await startServerWithSchema(ownedDeploymentsApp('app_ref.created_by'))
    const { user: lea } = await createAuthenticatedMember({ email: 'lea.moreau@example.com' })
    await signOut()
    const { user: kofi } = await createAuthenticatedMember({ email: 'kofi.mensah@example.com' })
    await executeQuery([
      `INSERT INTO apps (id, slug, created_by) VALUES (1, 'atelier-crm', '${kofi.id}'), (2, 'maison-vidal', '${lea.id}')`,
      `INSERT INTO deployments (id, revision, app_ref, status) VALUES
        (10, 'atelier-crm r14', 1, 'running'),
        (11, 'atelier-crm r15', 1, 'queued'),
        (20, 'maison-vidal r3', 2, 'running')`,
    ])

    // AND (control): a deployment that does not exist answers 404
    const missing = await request.get('/api/tables/deployments/records/99999')
    expect(missing.status()).toBe(404)
    const missingBody = await missing.json()

    // WHEN: Kofi lists the deployments
    // THEN: he gets the two of his own app, and nothing answers 500
    expect(await listedIds(request, 'deployments')).toEqual(['10', '11'])

    // WHEN: he reads one of his deployments, then Léa's, by id
    const own = await request.get('/api/tables/deployments/records/10')
    const hers = await request.get('/api/tables/deployments/records/20')

    // THEN: his own is his, and hers answers exactly as the missing one
    expect(own.status(), await own.text()).toBe(200)
    expect((await own.json()).fields.revision).toBe('atelier-crm r14')
    expect(hers.status()).toBe(404)
    expect(await hers.json()).toEqual(missingBody)

    // WHEN: he marks his queued deployment cancelled, and tries Léa's
    const amended = await request.patch('/api/tables/deployments/records/11', {
      data: { fields: { status: 'cancelled' } },
    })
    const refused = await request.patch('/api/tables/deployments/records/20', {
      data: { fields: { status: 'cancelled' } },
    })

    // THEN: his is updated, hers is a missing row and is left as it was
    expect(amended.status(), await amended.text()).toBe(200)
    expect(refused.status()).toBe(404)
    const statuses = await executeQuery('SELECT id, status FROM deployments ORDER BY id')
    expect(
      statuses.rows.map((row: { id: unknown; status: unknown }) => [String(row.id), row.status])
    ).toEqual([
      ['10', 'running'],
      ['11', 'cancelled'],
      ['20', 'running'],
    ])
  }
)

test(
  'APP-TABLES-ROW-LEVEL-047: a row rule chain the engine cannot follow is refused by sovrium validate, naming the table, the chain and why',
  { tag: ['@spec', '@domain:tables'] },
  async () => {
    // GIVEN: one config per chain the engine cannot follow — its first part is
    // not a relationship, its second part is no column of the related table,
    // and it crosses two relationships — and the one-hop chain as a control
    const refused = [
      { field: 'status.created_by', reason: /status[\s\S]*not a relationship/i },
      { field: 'app_ref.owner', reason: /owner[\s\S]*apps/i },
      { field: 'app_ref.created_by.email', reason: /one relationship/i },
    ]
    const accepted = await createTempConfigFile(
      JSON.stringify(ownedDeploymentsApp('app_ref.created_by')),
      'json'
    )
    try {
      // AND (control): the one-hop chain is valid
      const control = await captureCliCommand('validate', [accepted])
      expect(control.exitCode, `${control.stdout}\n${control.stderr}`).toBe(0)

      for (const { field, reason } of refused) {
        const configPath = await createTempConfigFile(
          JSON.stringify(ownedDeploymentsApp(field)),
          'json'
        )
        try {
          // WHEN: the config is validated
          const { exitCode, stdout, stderr } = await captureCliCommand('validate', [configPath])

          // THEN: it is refused, naming the table, the chain and why
          expect(exitCode, field).not.toBe(0)
          const output = `${stdout}\n${stderr}`
          expect(output, field).toContain('deployments')
          expect(output, field).toContain(field)
          expect(output, field).toMatch(reason)
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }
    } finally {
      await cleanupTempConfigFile(accepted)
    }
  }
)

/**
 * Only the owner reaches a row (`APP-TABLES-ROW-LEVEL-048`).
 *
 * The most common row rule there is: a journal where every signed-in person
 * files entries and reaches only their own. The owner is the `created-by`
 * field the engine stamps on every create, compared with `$currentUser.id`
 * on read, write and delete. Nothing is seeded by hand: both entries are
 * filed through the records API, so the stamp under test is the real one.
 */
const privateJournalApp = {
  name: 'private-journal',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'journal_entries',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'body', type: 'long-text' as const },
        { id: 3, name: 'created_by', type: 'created-by' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
        delete: 'authenticated' as const,
      },
      rowLevelPermissions: {
        read: { when: { field: 'created_by', operator: 'eq' as const, value: '$currentUser.id' } },
        write: { when: { field: 'created_by', operator: 'eq' as const, value: '$currentUser.id' } },
        delete: {
          when: { field: 'created_by', operator: 'eq' as const, value: '$currentUser.id' },
        },
      },
    },
  ],
} as const

test(
  'APP-TABLES-ROW-LEVEL-048: under an owner-only rule on the created-by field, each person lists, reads, amends and deletes only the rows they filed',
  { tag: ['@spec', '@domain:tables'] },
  async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember, signOut }) => {
    // GIVEN: a journal whose rows are scoped to the person who filed them,
    // and Léa, who files one entry through the records API
    await startServerWithSchema(privateJournalApp)
    const { user: lea } = await createAuthenticatedMember({ email: 'lea.moreau@example.com' })
    const leaFiled = await request.post('/api/tables/journal_entries/records', {
      data: { fields: { title: 'Supplier call notes', body: 'Renegotiate the March delivery.' } },
    })
    expect(leaFiled.status(), await leaFiled.text()).toBe(201)
    const leaEntry = String((await leaFiled.json()).id)
    await signOut()

    // AND: Kofi files his own entry, claiming Léa as its author
    const { user: kofi } = await createAuthenticatedMember({ email: 'kofi.mensah@example.com' })
    const kofiFiled = await request.post('/api/tables/journal_entries/records', {
      data: { fields: { title: 'Quarterly targets', created_by: lea.id } },
    })
    expect(kofiFiled.status(), await kofiFiled.text()).toBe(201)
    const kofiEntry = String((await kofiFiled.json()).id)

    // THEN: the engine stamped each entry with the person who filed it
    const owners = await executeQuery('SELECT id, created_by FROM journal_entries ORDER BY id')
    expect(
      owners.rows.map((row: { id: unknown; created_by: unknown }) => [
        String(row.id),
        String(row.created_by),
      ])
    ).toEqual([
      [leaEntry, lea.id],
      [kofiEntry, kofi.id],
    ])

    // AND (control): an entry that does not exist answers 404
    const missing = await request.get('/api/tables/journal_entries/records/99999')
    expect(missing.status()).toBe(404)
    const missingBody = await missing.json()

    // WHEN: Kofi lists the journal
    // THEN: he gets his own entry only
    expect(await listedIds(request, 'journal_entries')).toEqual([kofiEntry])

    // WHEN: he reads, amends and deletes Léa's entry by its id
    const read = await request.get(`/api/tables/journal_entries/records/${leaEntry}`)
    const amended = await request.patch(`/api/tables/journal_entries/records/${leaEntry}`, {
      data: { fields: { title: 'Overwritten' } },
    })
    const deleted = await request.delete(`/api/tables/journal_entries/records/${leaEntry}`)

    // THEN: each answers exactly as the missing entry, and her entry is untouched
    expect(read.status()).toBe(404)
    expect(await read.json()).toEqual(missingBody)
    expect(amended.status()).toBe(404)
    expect(deleted.status()).toBe(404)
    const hers = await executeQuery(
      `SELECT title, deleted_at FROM journal_entries WHERE id = ${Number(leaEntry)}`
    )
    expect(hers.rows[0]?.title).toBe('Supplier call notes')
    expect(hers.rows[0]?.deleted_at ?? null).toBeNull()

    // WHEN: he amends and then deletes his own entry
    const ownAmended = await request.patch(`/api/tables/journal_entries/records/${kofiEntry}`, {
      data: { fields: { title: 'Quarterly targets, revised' } },
    })
    const ownDeleted = await request.delete(`/api/tables/journal_entries/records/${kofiEntry}`)

    // THEN: both succeed
    expect(ownAmended.status(), await ownAmended.text()).toBe(200)
    expect(ownDeleted.status(), await ownDeleted.text()).toBeLessThan(300)
  }
)
