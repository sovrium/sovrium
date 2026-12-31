/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for `$currentUser` References in Data Source Filters
 *
 * Source: docs/user-stories/as-developer/pages/data-components/data-binding/current-user-references.md
 * User Story: US-PAGES-DATA-COMPONENTS-DATA-BINDING-CURRENT-USER-REFERENCES
 *
 * `$currentUser.<path>` references inside `dataSource.filter[].value` resolve server-side per
 * request from the authenticated session, enabling multi-tenant portal pages without per-page
 * filter logic.
 */

// ─────────────────────────────────────────────────────────────────────────────
// One resolution for every data component (APP-PAGES-DATA-CURRENTUSER-011..019)
//
// `$currentUser.*` in a data component's filter is resolved on the server for the signed-in reader,
// whatever the component (a list, a table, a kanban, a calendar, a gallery, a chart, a KPI, a
// timeline) and wherever it sits: at the top level of the page or inside a `container`.
//
// A token that reached the records API unresolved would match nothing, and a "my tasks" list would
// show no task at all. A page usually lays its data components out inside containers, so the nested
// component is the common case.
//
// The fixture: Camille Roux owns two open tasks, Jonas Weber owns one finished
// task. Signed in as Camille, a "my tasks" view shows exactly her two. The
// statuses differ per owner on purpose, so a chart or a KPI that read the wrong
// set — Jonas's, or everyone's — is told apart from the right one.
// ─────────────────────────────────────────────────────────────────────────────

const MINE = [{ field: 'owner', operator: 'eq', value: '$currentUser.id' }] as const

/** The tasks table every "my work" page below reads. */
const OWNED_TASKS_TABLE = {
  name: 'tasks',
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
  fields: [
    { name: 'title', type: 'single-line-text' },
    { name: 'status', type: 'single-select', options: ['Todo', 'Doing', 'Done'] },
    { name: 'starts', type: 'date' },
    { name: 'due', type: 'date' },
    { name: 'owner', type: 'user' },
  ],
} as const

/** A signed-in "my work" page holding `components`. */
const myWorkApp = (components: readonly unknown[]) => ({
  name: 'my-work-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [OWNED_TASKS_TABLE],
  pages: [
    {
      name: 'my-work',
      path: '/my-work',
      meta: { lang: 'en-US', title: 'My work', description: 'The tasks I own' },
      components,
    },
  ],
})

/** A component laid out one container down, the way every template places it. */
const inContainer = (component: Record<string, unknown>) => ({
  type: 'container',
  props: { className: 'flex flex-col gap-4' },
  children: [component],
})

type CurrentUserFixtures = { readonly page: Page } & Pick<
  ServerFixtures,
  'startServerWithSchema' | 'executeQuery' | 'signUp' | 'signIn'
>

/**
 * Boot `components`, create Camille and Jonas, seed their tasks, and leave the
 * page signed in as Camille. Every date is TODAY, so a calendar or a timeline
 * opening on the current period shows them.
 */
const openMyWorkAsCamille = async (
  { page, startServerWithSchema, executeQuery, signUp, signIn }: CurrentUserFixtures,
  components: readonly unknown[],
  /** `freshDatabase` when a story of a longer regression boots it again. */
  boot: { readonly freshDatabase?: boolean } = {}
): Promise<{ readonly camilleId: string; readonly jonasId: string }> => {
  await startServerWithSchema(myWorkApp(components) as never, boot)
  const camille = await signUp({
    email: 'camille.roux@fernhill.example',
    password: 'Fernhill-Demo-Password-2026',
    name: 'Camille Roux',
  })
  const jonas = await signUp({
    email: 'jonas.weber@fernhill.example',
    password: 'Fernhill-Demo-Password-2026',
    name: 'Jonas Weber',
  })
  const today = new Date().toISOString().slice(0, 10)
  await executeQuery([
    `INSERT INTO tasks (title, status, starts, due, owner) VALUES ('Draft the renewal proposal', 'Todo', '${today}', '${today}', '${camille.user.id}')`,
    `INSERT INTO tasks (title, status, starts, due, owner) VALUES ('Call Harbor about the SLA', 'Doing', '${today}', '${today}', '${camille.user.id}')`,
    `INSERT INTO tasks (title, status, starts, due, owner) VALUES ('Hand over the runbook to operations', 'Done', '${today}', '${today}', '${jonas.user.id}')`,
  ])
  // signUp(Jonas) left his session on the page; sign Camille back in.
  await page.context().clearCookies()
  await signIn({ email: 'camille.roux@fernhill.example', password: 'Fernhill-Demo-Password-2026' })
  await page.goto('/my-work')
  return { camilleId: camille.user.id, jonasId: jonas.user.id }
}

/** Her two tasks are in `region`, his is not. `expect`-prefixed: it asserts. */
const expectOnlyCamilleTasks = async (region: ReturnType<Page['locator']>) => {
  await expect(region).toContainText('Draft the renewal proposal')
  await expect(region).toContainText('Call Harbor about the SLA')
  await expect(region).not.toContainText('Hand over the runbook to operations')
}

// ─────────────────────────────────────────────────────────────────────────────
// An assignment narrowed to one grant role (APP-PAGES-DATA-CURRENTUSER-020, -021)
//
// A grant carries a role. `$currentUser.assignments.<table>` returns every record granted in the
// table, and the path takes an optional `role`, read by the same resolver a row rule uses, so a
// "projects I manage" page and a "projects I follow" page differ by one key.
// ─────────────────────────────────────────────────────────────────────────────

/** A project desk whose single page lists projects through `value`. */
const projectDeskApp = (value: unknown) => ({
  name: 'project-desk',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [{ name: 'project-manager' }, { name: 'client' }],
    scopeTables: ['projects'],
  },
  tables: [
    {
      name: 'projects',
      permissions: { read: 'all' },
      fields: [{ name: 'name', type: 'single-line-text' }],
    },
  ],
  pages: [
    {
      name: 'managed-projects',
      path: '/desk/managed',
      components: [
        {
          type: 'list',
          props: { id: 'managed-projects' },
          dataSource: {
            table: 'projects',
            filter: [{ field: 'id', operator: 'in', value }],
          },
          children: [{ type: 'text', content: '$record.name' }],
        },
      ],
    },
  ],
})

/** Seed two projects; grant Inès the refit as its manager and the lighting job as a client. */
const seedInesGrants = async (
  executeQuery: CurrentUserFixtures['executeQuery'],
  userId: string
): Promise<void> => {
  await executeQuery([
    "INSERT INTO projects (id, name) VALUES ('p-refit', 'Harbour refit'), ('p-lighting', 'Quay lighting')",
    `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${userId}', 'projects', ARRAY['p-refit'], 'project-manager')`,
    `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${userId}', 'projects', ARRAY['p-lighting'], 'client')`,
  ])
}

/** Nadia's own subscriptions beside the full list, one of them naming no recipient (-022). */
const unaddressedSubscriptionsApp = {
  name: 'subs-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'subscriptions',
      fields: [
        { name: 'recipient', type: 'single-line-text' },
        { name: 'topic', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      name: 'subs',
      path: '/subs',
      components: [
        {
          type: 'list',
          props: { id: 'my-subscriptions' },
          dataSource: {
            table: 'subscriptions',
            filter: [{ field: 'recipient', operator: 'eq', value: '$currentUser.email' }],
          },
          children: [{ type: 'text', content: '$record.topic' }],
        },
        {
          type: 'list',
          props: { id: 'all-subscriptions' },
          dataSource: { table: 'subscriptions' },
          children: [{ type: 'text', content: '$record.topic' }],
        },
      ],
    },
  ],
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-CURRENT-USER-REFERENCES: $currentUser References', () => {
  test(
    'APP-PAGES-DATA-CURRENTUSER-001: op:in + $currentUser.assignments.<table> returns only assigned records',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A multi-tenant app with a clients scope table and tickets bound by client_id
      await startServerWithSchema({
        name: 'portal-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [{ name: 'customer-admin' }, { name: 'customer-member' }],
          scopeTables: ['clients'],
        },
        tables: [
          {
            name: 'clients',
            fields: [{ name: 'name', type: 'single-line-text' }],
          },
          {
            name: 'tickets',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'client_id', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'my-tickets',
            path: '/portal/tickets',
            components: [
              {
                type: 'list',
                props: { id: 'ticket-list' },
                dataSource: {
                  table: 'tickets',
                  filter: [
                    {
                      field: 'client_id',
                      operator: 'in',
                      value: '$currentUser.assignments.clients',
                    },
                  ],
                },
                children: [{ type: 'text', content: '$record.title' }],
              },
            ],
          },
        ],
      } as never)

      // Two clients exist; the user is granted access to client 'c1' only
      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
        "INSERT INTO tickets (title, client_id) VALUES ('Acme bug', 'c1'), ('Globex bug', 'c2')",
      ])

      const { user } = await createAuthenticatedUser({
        email: 'alice@acme.example',
        password: 'SecurePass123!',
        name: 'Alice',
      })

      // Grant scope access via the user_access junction
      await executeQuery(
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1'], 'customer-admin')`
      )

      // WHEN: Alice loads the portal tickets page
      await page.goto('/portal/tickets')

      // THEN: only the Acme ticket is rendered; Globex is filtered out
      await expect(page.locator('#ticket-list')).toContainText('Acme bug')
      await expect(page.locator('#ticket-list')).not.toContainText('Globex bug')
    }
  )

  test(
    'APP-PAGES-DATA-CURRENTUSER-002: $currentUser.id resolves to Better Auth user UUID',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A page filtering tasks by author_id == $currentUser.id
      await startServerWithSchema({
        name: 'tasks-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'tasks',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'author_id', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'my-tasks',
            path: '/my-tasks',
            components: [
              {
                type: 'list',
                props: { id: 'tasks-list' },
                dataSource: {
                  table: 'tasks',
                  filter: [{ field: 'author_id', operator: 'eq', value: '$currentUser.id' }],
                },
                children: [{ type: 'text', content: '$record.title' }],
              },
            ],
          },
        ],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'bob@example.com',
        password: 'SecurePass123!',
        name: 'Bob',
      })

      await executeQuery([
        `INSERT INTO tasks (title, author_id) VALUES ('Bob task', '${user.id}')`,
        "INSERT INTO tasks (title, author_id) VALUES ('Other task', 'someone-else')",
      ])

      // WHEN: Bob loads /my-tasks
      await page.goto('/my-tasks')

      // THEN: only Bob's task is rendered
      await expect(page.locator('#tasks-list')).toContainText('Bob task')
      await expect(page.locator('#tasks-list')).not.toContainText('Other task')
    }
  )

  test(
    'APP-PAGES-DATA-CURRENTUSER-003: $currentUser.role resolves to the app-configured role',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A page that filters announcements by audience role and config role 'customer-admin'
      await startServerWithSchema({
        name: 'announcements-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [{ name: 'customer-admin' }, { name: 'customer-member' }],
          defaultRole: 'customer-admin',
        },
        tables: [
          {
            name: 'announcements',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'audience', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'feed',
            path: '/feed',
            components: [
              {
                type: 'list',
                props: { id: 'feed' },
                dataSource: {
                  table: 'announcements',
                  filter: [{ field: 'audience', operator: 'eq', value: '$currentUser.role' }],
                },
                children: [{ type: 'text', content: '$record.title' }],
              },
            ],
          },
        ],
      } as never)

      await executeQuery([
        "INSERT INTO announcements (title, audience) VALUES ('Admin notice', 'customer-admin')",
        "INSERT INTO announcements (title, audience) VALUES ('Member notice', 'customer-member')",
      ])

      await createAuthenticatedUser({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin',
      })

      // WHEN: A customer-admin loads /feed
      await page.goto('/feed')

      // THEN: only customer-admin announcements appear
      await expect(page.locator('#feed')).toContainText('Admin notice')
      await expect(page.locator('#feed')).not.toContainText('Member notice')
    }
  )

  test(
    'APP-PAGES-DATA-CURRENTUSER-004: $currentUser.email resolves to the user email',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A subscriptions page filtered by recipient_email == $currentUser.email
      await startServerWithSchema({
        name: 'subs-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'subscriptions',
            fields: [
              { name: 'recipient_email', type: 'email' },
              { name: 'topic', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'subs',
            path: '/subs',
            components: [
              {
                type: 'list',
                props: { id: 'subs-list' },
                dataSource: {
                  table: 'subscriptions',
                  filter: [
                    { field: 'recipient_email', operator: 'eq', value: '$currentUser.email' },
                  ],
                },
                children: [{ type: 'text', content: '$record.topic' }],
              },
            ],
          },
        ],
      } as never)

      await executeQuery([
        "INSERT INTO subscriptions (recipient_email, topic) VALUES ('carol@example.com', 'Updates')",
        "INSERT INTO subscriptions (recipient_email, topic) VALUES ('other@example.com', 'Spam')",
      ])

      await createAuthenticatedUser({
        email: 'carol@example.com',
        password: 'SecurePass123!',
        name: 'Carol',
      })

      // WHEN: Carol loads /subs
      await page.goto('/subs')

      // THEN: only Carol's subscription topic appears
      await expect(page.locator('#subs-list')).toContainText('Updates')
      await expect(page.locator('#subs-list')).not.toContainText('Spam')
    }
  )

  test(
    'APP-PAGES-DATA-CURRENTUSER-005: $currentUser.isUnrestricted bypasses scope filters for global admin',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: A scoped tickets page that uses isUnrestricted to widen the filter
      await startServerWithSchema({
        name: 'admin-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [{ name: 'engineer' }, { name: 'customer-admin' }],
          scopeTables: ['clients'],
        },
        tables: [
          {
            name: 'clients',
            fields: [{ name: 'name', type: 'single-line-text' }],
          },
          {
            name: 'tickets',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'client_id', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'all-tickets',
            path: '/admin/tickets',
            components: [
              {
                type: 'list',
                props: { id: 'tickets' },
                dataSource: {
                  table: 'tickets',
                  // The framework SHOULD treat isUnrestricted=true as bypass.
                  // We rely on the resolver detecting global admin role.
                  filter: [
                    {
                      field: 'client_id',
                      operator: 'in',
                      value: '$currentUser.assignments.clients',
                    },
                  ],
                },
                children: [{ type: 'text', content: '$record.title' }],
              },
            ],
          },
        ],
      } as never)

      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
        "INSERT INTO tickets (title, client_id) VALUES ('Acme bug', 'c1'), ('Globex bug', 'c2')",
      ])

      // Better Auth admin role -> isUnrestricted = true
      await createAuthenticatedAdmin({
        email: 'engineer@example.com',
        password: 'SecurePass123!',
        name: 'Engineer',
      })

      // WHEN: An engineer with Better Auth admin role loads /admin/tickets
      await page.goto('/admin/tickets')

      // THEN: ALL tickets render despite no user_access rows (unrestricted bypass)
      await expect(page.locator('#tickets')).toContainText('Acme bug')
      await expect(page.locator('#tickets')).toContainText('Globex bug')
    }
  )

  test(
    'APP-PAGES-DATA-CURRENTUSER-006: $currentUser.assignments.<table> returns [] for users without rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A page using assignments.clients but the user has zero user_access rows
      await startServerWithSchema({
        name: 'noscope-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [{ name: 'customer-member' }],
          scopeTables: ['clients'],
        },
        tables: [
          {
            name: 'clients',
            fields: [{ name: 'name', type: 'single-line-text' }],
          },
          {
            name: 'tickets',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'client_id', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'my-tickets',
            path: '/portal/tickets',
            components: [
              {
                type: 'list',
                props: { id: 'tickets' },
                dataSource: {
                  table: 'tickets',
                  filter: [
                    {
                      field: 'client_id',
                      operator: 'in',
                      value: '$currentUser.assignments.clients',
                    },
                  ],
                },
                children: [{ type: 'text', content: '$record.title' }],
              },
            ],
          },
        ],
      } as never)

      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme')",
        "INSERT INTO tickets (title, client_id) VALUES ('Acme bug', 'c1')",
      ])

      await createAuthenticatedUser({
        email: 'noscope@example.com',
        password: 'SecurePass123!',
        name: 'NoScope',
      })

      // WHEN: A user with no user_access rows loads the page
      await page.goto('/portal/tickets')

      // THEN: the list is empty (filter resolves to `id IN ()` -> no records)
      await expect(page.locator('#tickets li')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATA-CURRENTUSER-007: $currentUser.assignments flattens record_ids across multiple rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A user with TWO user_access rows for the same table_slug = clients
      await startServerWithSchema({
        name: 'multirow-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [{ name: 'customer-admin' }],
          scopeTables: ['clients'],
        },
        tables: [
          {
            name: 'clients',
            fields: [{ name: 'name', type: 'single-line-text' }],
          },
          {
            name: 'tickets',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'client_id', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'my-tickets',
            path: '/portal/tickets',
            components: [
              {
                type: 'list',
                props: { id: 'tickets' },
                dataSource: {
                  table: 'tickets',
                  filter: [
                    {
                      field: 'client_id',
                      operator: 'in',
                      value: '$currentUser.assignments.clients',
                    },
                  ],
                },
                children: [{ type: 'text', content: '$record.title' }],
              },
            ],
          },
        ],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'fractional@example.com',
        password: 'SecurePass123!',
        name: 'Fractional CFO',
      })

      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex'), ('c3', 'Stark')",
        "INSERT INTO tickets (title, client_id) VALUES ('Acme bug', 'c1'), ('Globex bug', 'c2'), ('Stark bug', 'c3')",
        // Two rows with overlapping/disjoint scopes — engine flattens
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1'], 'customer-admin')`,
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c2'], 'customer-admin')`,
      ])

      // WHEN: User loads the portal page
      await page.goto('/portal/tickets')

      // THEN: tickets for c1 AND c2 appear; c3 is excluded (no row references it)
      await expect(page.locator('#tickets')).toContainText('Acme bug')
      await expect(page.locator('#tickets')).toContainText('Globex bug')
      await expect(page.locator('#tickets')).not.toContainText('Stark bug')
    }
  )

  test(
    'APP-PAGES-DATA-CURRENTUSER-008: unauthenticated request to a $currentUser page returns 401',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: A page using $currentUser.id, but no session cookie
      await startServerWithSchema({
        name: 'auth-required-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'tasks',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'author_id', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'my-tasks',
            path: '/my-tasks',
            components: [
              {
                type: 'list',
                dataSource: {
                  table: 'tasks',
                  filter: [{ field: 'author_id', operator: 'eq', value: '$currentUser.id' }],
                },
                children: [{ type: 'text', content: '$record.title' }],
              },
            ],
          },
        ],
      } as never)

      await executeQuery("INSERT INTO tasks (title, author_id) VALUES ('test', 'x')")

      // WHEN: An unauthenticated request hits the page
      const response = await request.get('/my-tasks')

      // THEN: 401 — engine refuses to resolve $currentUser without a session
      expect(response.status()).toBe(401)
    }
  )

  test(
    'APP-PAGES-DATA-CURRENTUSER-009: SSR resolves $currentUser per-request (no caching across users)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, signUp, signIn }) => {
      // GIVEN: A page filtered by $currentUser.id with two distinct authenticated users
      await startServerWithSchema({
        name: 'no-cache-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'notes',
            fields: [
              { name: 'body', type: 'single-line-text' },
              { name: 'author_id', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'my-notes',
            path: '/notes',
            components: [
              {
                type: 'list',
                props: { id: 'notes' },
                dataSource: {
                  table: 'notes',
                  filter: [{ field: 'author_id', operator: 'eq', value: '$currentUser.id' }],
                },
                children: [{ type: 'text', content: '$record.body' }],
              },
            ],
          },
        ],
      } as never)

      const userA = await signUp({
        email: 'a@example.com',
        password: 'SecurePass123!',
        name: 'A',
      })
      const userB = await signUp({
        email: 'b@example.com',
        password: 'SecurePass123!',
        name: 'B',
      })

      await executeQuery([
        `INSERT INTO notes (body, author_id) VALUES ('A note', '${userA.user.id}')`,
        `INSERT INTO notes (body, author_id) VALUES ('B note', '${userB.user.id}')`,
      ])

      // WHEN: A signs in (signUp(B) just overwrote A's session via autoSignIn), loads /notes
      // THEN: only A's notes appear
      await page.context().clearCookies()
      await signIn({ email: 'a@example.com', password: 'SecurePass123!' })
      await page.goto('/notes')
      await expect(page.locator('#notes')).toContainText('A note')
      await expect(page.locator('#notes')).not.toContainText('B note')

      // WHEN: A signs out and B signs in via the same page (different session)
      await page.context().clearCookies()
      await signIn({ email: 'b@example.com', password: 'SecurePass123!' })
      await page.goto('/notes')

      // THEN: only B's notes appear (no cross-user cache leakage)
      await expect(page.locator('#notes')).toContainText('B note')
      await expect(page.locator('#notes')).not.toContainText('A note')
    }
  )

  test(
    'APP-PAGES-DATA-CURRENTUSER-010: $currentUser.activeAssignment reflects tenant-switcher cookie',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A user with multiple client assignments and an activeAssignment-bound view
      await startServerWithSchema({
        name: 'switcher-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [{ name: 'customer-admin' }],
          scopeTables: ['clients'],
        },
        tables: [
          {
            name: 'clients',
            fields: [{ name: 'name', type: 'single-line-text' }],
          },
          {
            name: 'tickets',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'client_id', type: 'single-line-text' },
            ],
          },
        ],
        pages: [
          {
            name: 'active-tickets',
            path: '/portal/active',
            components: [
              {
                type: 'list',
                props: { id: 'active-tickets' },
                dataSource: {
                  table: 'tickets',
                  // Filter records to the active assignment record
                  filter: [
                    { field: 'client_id', operator: 'eq', value: '$currentUser.activeAssignment' },
                  ],
                },
                children: [{ type: 'text', content: '$record.title' }],
              },
            ],
          },
        ],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'multi@example.com',
        password: 'SecurePass123!',
        name: 'MultiTenant',
      })

      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
        "INSERT INTO tickets (title, client_id) VALUES ('Acme bug', 'c1'), ('Globex bug', 'c2')",
        `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1', 'c2'], 'customer-admin')`,
      ])

      // WHEN: Active assignment cookie selects c2 (the one the tenant switcher sets).
      // Playwright requires page.url() to be a real origin (not about:blank) before
      // addCookies(); navigate first, then set cookie, then re-render.
      await page.goto('/portal/active')
      await page.context().addCookies([
        {
          name: 'sovrium_active_assignment_clients',
          value: 'c2',
          url: page.url(),
        },
      ])
      await page.reload()

      // THEN: only Globex (c2) tickets appear
      await expect(page.locator('#active-tickets')).toContainText('Globex bug')
      await expect(page.locator('#active-tickets')).not.toContainText('Acme bug')
    }
  )

  test(
    'APP-PAGES-DATA-CURRENTUSER-REGRESSION: full $currentUser workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      signUp,
      signIn,
    }) => {
      // GIVEN: Consolidated app config covering scalar, assignment, and email refs
      await startServerWithSchema({
        name: 'regression-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [{ name: 'customer-admin' }],
          scopeTables: ['clients'],
        },
        tables: [
          {
            name: 'clients',
            fields: [{ name: 'name', type: 'single-line-text' }],
          },
          {
            name: 'tickets',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'client_id', type: 'single-line-text' },
              { name: 'reporter_email', type: 'email' },
            ],
          },
        ],
        pages: [
          {
            name: 'home',
            path: '/portal',
            components: [
              {
                type: 'list',
                props: { id: 'mine' },
                dataSource: {
                  table: 'tickets',
                  filter: [
                    {
                      field: 'client_id',
                      operator: 'in',
                      value: '$currentUser.assignments.clients',
                    },
                  ],
                },
                children: [{ type: 'text', content: '$record.title' }],
              },
              {
                type: 'list',
                props: { id: 'mailbox' },
                dataSource: {
                  table: 'tickets',
                  filter: [
                    { field: 'reporter_email', operator: 'eq', value: '$currentUser.email' },
                  ],
                },
                children: [{ type: 'text', content: '$record.title' }],
              },
            ],
          },
        ],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'reg@example.com',
        password: 'SecurePass123!',
        name: 'Regression',
      })

      await test.step('APP-PAGES-DATA-CURRENTUSER-001/007: assignment-scoped filtering', async () => {
        await executeQuery([
          "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
          "INSERT INTO tickets (title, client_id, reporter_email) VALUES ('Acme bug', 'c1', 'reg@example.com')",
          "INSERT INTO tickets (title, client_id, reporter_email) VALUES ('Globex bug', 'c2', 'someoneelse@example.com')",
          `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES ('${user.id}', 'clients', ARRAY['c1'], 'customer-admin')`,
        ])
        await page.goto('/portal')
        await expect(page.locator('#mine')).toContainText('Acme bug')
        await expect(page.locator('#mine')).not.toContainText('Globex bug')
      })

      await test.step('APP-PAGES-DATA-CURRENTUSER-004: email-scoped filtering', async () => {
        await expect(page.locator('#mailbox')).toContainText('Acme bug')
        await expect(page.locator('#mailbox')).not.toContainText('Globex bug')
      })

      await test.step('APP-PAGES-DATA-CURRENTUSER-002: $currentUser.id resolves to user UUID', async () => {
        // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
      })

      await test.step('APP-PAGES-DATA-CURRENTUSER-003: $currentUser.role resolves to app-configured role', async () => {
        // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
      })

      await test.step('APP-PAGES-DATA-CURRENTUSER-005: $currentUser.isUnrestricted bypasses scope for global admin', async () => {
        // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
      })

      await test.step('APP-PAGES-DATA-CURRENTUSER-006: $currentUser.assignments returns [] for users with no rows', async () => {
        // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
      })

      await test.step('APP-PAGES-DATA-CURRENTUSER-007: $currentUser.assignments flattens record_ids across rows', async () => {
        // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
      })

      await test.step('APP-PAGES-DATA-CURRENTUSER-008: unauthenticated request returns 401', async () => {
        // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
      })

      await test.step('APP-PAGES-DATA-CURRENTUSER-009: SSR resolves $currentUser per-request (no cache leakage)', async () => {
        // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
      })

      await test.step('APP-PAGES-DATA-CURRENTUSER-010: $currentUser.activeAssignment reflects tenant-switcher cookie', async () => {
        // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
      })

      {
        await test.step('APP-PAGES-DATA-CURRENTUSER-REGRESSION-2: every data component on a my-work page shows only the work of the signed-in user', async () => {
          await openMyWorkAsCamille(
            { page, startServerWithSchema, executeQuery, signUp, signIn },
            [
              {
                type: 'list',
                props: { id: 'my-tasks' },
                dataSource: { table: 'tasks', filter: MINE },
                listDisplay: { itemTemplate: { title: '$record.title' } },
              },
              inContainer({
                type: 'table',
                props: { 'data-testid': 'nested-grid' },
                dataSource: { table: 'tasks', filter: MINE },
              }),
              inContainer({
                type: 'kanban',
                props: { 'data-testid': 'my-board' },
                dataSource: { table: 'tasks', filter: MINE },
                kanbanGroupBy: { field: 'status' },
                card: { children: [{ type: 'text', element: 'h3', content: '$record.title' }] },
              }),
              inContainer({
                type: 'event-calendar',
                props: { 'data-testid': 'my-deadlines' },
                dataSource: { table: 'tasks', filter: MINE },
                dateField: 'due',
                labelField: 'title',
                defaultView: 'month',
              }),
              inContainer({
                type: 'gallery',
                props: { 'data-testid': 'my-gallery' },
                dataSource: { table: 'tasks', filter: MINE },
                galleryCard: {
                  children: [{ type: 'text', element: 'h3', content: '$record.title' }],
                },
              }),
              inContainer({
                type: 'chart',
                props: { 'data-testid': 'my-chart' },
                chartType: 'bar',
                dataSource: { table: 'tasks', filter: MINE },
                xAxis: { field: 'status' },
                chartAggregate: { function: 'count', groupBy: 'status' },
              }),
              inContainer({
                type: 'kpi',
                label: 'My open tasks',
                props: { 'data-testid': 'my-count' },
                dataSource: { table: 'tasks', filter: MINE },
                kpiAggregate: { function: 'count' },
              }),
              inContainer({
                type: 'timeline',
                dataSource: { table: 'tasks', filter: MINE },
                props: {
                  'data-testid': 'my-schedule',
                  startField: 'starts',
                  endField: 'due',
                  labelField: 'title',
                  defaultZoom: 'week',
                },
              }),
              inContainer({
                type: 'list',
                props: { id: 'my-nested-tasks' },
                dataSource: { table: 'tasks', filter: MINE },
                listDisplay: { itemTemplate: { title: '$record.title' } },
              }),
            ],
            { freshDatabase: true }
          )
        })

        await test.step('APP-PAGES-DATA-CURRENTUSER-011: the island list', () =>
          expectOnlyCamilleTasks(page.locator('#my-tasks')))

        await test.step('APP-PAGES-DATA-CURRENTUSER-012: the nested table', () =>
          expectOnlyCamilleTasks(page.getByTestId('nested-grid')))

        await test.step('APP-PAGES-DATA-CURRENTUSER-013: the nested kanban', () =>
          expectOnlyCamilleTasks(page.getByTestId('my-board')))

        await test.step('APP-PAGES-DATA-CURRENTUSER-014: the nested calendar', () =>
          expectOnlyCamilleTasks(page.getByTestId('my-deadlines')))

        await test.step('APP-PAGES-DATA-CURRENTUSER-015: the nested gallery', () =>
          expectOnlyCamilleTasks(page.getByTestId('my-gallery')))

        await test.step('APP-PAGES-DATA-CURRENTUSER-016: the nested chart', async () => {
          // Each nested island from here on lies below the fold and reads once scrolled to.
          await page.getByTestId('my-chart').scrollIntoViewIfNeeded()
          const svg = page.getByTestId('my-chart').locator('svg').first()
          await expect(svg).toContainText('Todo')
          await expect(svg).not.toContainText('Done')
        })

        await test.step('APP-PAGES-DATA-CURRENTUSER-017: the nested kpi', async () => {
          await page.getByTestId('my-count').scrollIntoViewIfNeeded()
          await expect(page.getByTestId('my-count')).toContainText('2')
          await expect(page.getByTestId('my-count')).not.toContainText('3')
        })

        await test.step('APP-PAGES-DATA-CURRENTUSER-018: the nested timeline', async () => {
          await page.getByTestId('my-schedule').scrollIntoViewIfNeeded()
          await expectOnlyCamilleTasks(page.getByTestId('my-schedule'))
        })

        await test.step('APP-PAGES-DATA-CURRENTUSER-019: the nested island list', async () => {
          await page.locator('#my-nested-tasks').scrollIntoViewIfNeeded()
          await expectOnlyCamilleTasks(page.locator('#my-nested-tasks'))
        })
      }

      // ── Story: a filter narrowed to one grant role, and a reader with no email on record ──
      {
        await test.step('APP-PAGES-DATA-CURRENTUSER-020: the structured role filter lists the managed project only', async () => {
          await startServerWithSchema(
            projectDeskApp({
              kind: 'currentUser',
              path: { kind: 'assignment', tableSlug: 'projects', role: 'project-manager' },
            }) as never,
            { freshDatabase: true }
          )
          const { user } = await createAuthenticatedUser({
            email: 'ines.moreau@harbourworks.example',
            password: 'InesManager123!',
            name: 'Inès Moreau',
          })
          await seedInesGrants(executeQuery, user.id)
          await page.goto('/desk/managed')
          await expect(page.locator('#managed-projects')).toContainText('Harbour refit')
          await expect(page.locator('#managed-projects')).not.toContainText('Quay lighting')
        })

        await test.step('APP-PAGES-DATA-CURRENTUSER-021: the string form lists the same project', async () => {
          await startServerWithSchema(
            projectDeskApp('$currentUser.assignments.projects.project-manager') as never,
            { freshDatabase: true }
          )
          const { user } = await createAuthenticatedUser({
            email: 'ines.moreau@harbourworks.example',
            password: 'InesManager123!',
            name: 'Inès Moreau',
          })
          await seedInesGrants(executeQuery, user.id)
          await page.goto('/desk/managed')
          await expect(page.locator('#managed-projects')).toContainText('Harbour refit')
          await expect(page.locator('#managed-projects')).not.toContainText('Quay lighting')
        })
      }

      await test.step('APP-PAGES-DATA-CURRENTUSER-022: a reader with no email on record is served none of the rows whose value is empty', async () => {
        await startServerWithSchema(unaddressedSubscriptionsApp as never, { freshDatabase: true })
        await executeQuery([
          "INSERT INTO subscriptions (recipient, topic) VALUES ('nadia@example.com', 'Release notes')",
          "INSERT INTO subscriptions (recipient, topic) VALUES ('', 'Unaddressed draft')",
        ])
        const { user } = await createAuthenticatedUser({
          email: 'nadia@example.com',
          password: 'SecurePass123!',
          name: 'Nadia',
        })
        await executeQuery('UPDATE auth.user SET email = $1 WHERE id = $2', ['', user.id])
        await page.goto('/subs')
        await expect(page.locator('#all-subscriptions')).toContainText('Unaddressed draft')
        await expect(page.locator('#my-subscriptions')).not.toContainText('Unaddressed draft')
        await expect(page.locator('#my-subscriptions')).not.toContainText('Release notes')
      })
    }
  )

  test(
    'APP-PAGES-DATA-CURRENTUSER-011: a table-bound list with an item template shows only the rows of the signed-in user',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, signUp, signIn }) => {
      // GIVEN: a "My tasks" list rendered through its island (an itemTemplate),
      // filtered by `owner eq $currentUser.id`, at the top level of the page
      await openMyWorkAsCamille({ page, startServerWithSchema, executeQuery, signUp, signIn }, [
        {
          type: 'list',
          props: { id: 'my-tasks' },
          dataSource: { table: 'tasks', filter: MINE },
          listDisplay: { itemTemplate: { title: '$record.title', badge: '$record.status' } },
        },
      ])

      // WHEN: Camille opens her page
      // THEN: the list shows her two tasks and not Jonas's
      await expect(page.locator('#my-tasks [data-list-item]')).toHaveCount(2)
      await expectOnlyCamilleTasks(page.locator('#my-tasks'))
    }
  )

  test(
    'APP-PAGES-DATA-CURRENTUSER-012: a table nested in a container resolves the signed-in user as the same table does at the top level',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, signUp, signIn }) => {
      // GIVEN: the same "my tasks" grid twice — at the top level (the control)
      // and inside a container
      await openMyWorkAsCamille({ page, startServerWithSchema, executeQuery, signUp, signIn }, [
        {
          type: 'table',
          props: { 'data-testid': 'top-grid' },
          dataSource: { table: 'tasks', filter: MINE },
        },
        inContainer({
          type: 'table',
          props: { 'data-testid': 'nested-grid' },
          dataSource: { table: 'tasks', filter: MINE },
        }),
      ])

      // WHEN: Camille opens her page (the helper signed her back in and loaded it)
      // THEN (control): the top-level grid already shows exactly her tasks
      await expectOnlyCamilleTasks(page.getByTestId('top-grid'))

      // THEN: the nested grid shows the same two tasks, not an empty grid
      await expectOnlyCamilleTasks(page.getByTestId('nested-grid'))
    }
  )

  test(
    'APP-PAGES-DATA-CURRENTUSER-013: a kanban nested in a container shows only the cards of the signed-in user',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, signUp, signIn }) => {
      // GIVEN: a "my board" grouped by status, inside a container
      await openMyWorkAsCamille({ page, startServerWithSchema, executeQuery, signUp, signIn }, [
        inContainer({
          type: 'kanban',
          props: { 'data-testid': 'my-board' },
          dataSource: { table: 'tasks', filter: MINE },
          kanbanGroupBy: { field: 'status' },
          card: { children: [{ type: 'text', element: 'h3', content: '$record.title' }] },
        }),
      ])

      // WHEN: Camille opens her page (the helper signed her back in and loaded it)
      // THEN: two cards, hers
      await expect(page.getByTestId('my-board').locator('[data-card]')).toHaveCount(2)
      await expectOnlyCamilleTasks(page.getByTestId('my-board'))
    }
  )

  test(
    'APP-PAGES-DATA-CURRENTUSER-014: a calendar nested in a container shows only the events of the signed-in user',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, signUp, signIn }) => {
      // GIVEN: a "my deadlines" month calendar inside a container; all three
      // tasks fall due today
      await openMyWorkAsCamille({ page, startServerWithSchema, executeQuery, signUp, signIn }, [
        inContainer({
          type: 'event-calendar',
          props: { 'data-testid': 'my-deadlines' },
          dataSource: { table: 'tasks', filter: MINE },
          dateField: 'due',
          labelField: 'title',
          defaultView: 'month',
        }),
      ])

      // WHEN: Camille opens her page (the helper signed her back in and loaded it)
      // THEN: today carries her two tasks and not his
      await expectOnlyCamilleTasks(page.getByTestId('my-deadlines'))
    }
  )

  test(
    'APP-PAGES-DATA-CURRENTUSER-015: a gallery nested in a container shows only the cards of the signed-in user',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, signUp, signIn }) => {
      // GIVEN: a "my tasks" gallery inside a container
      await openMyWorkAsCamille({ page, startServerWithSchema, executeQuery, signUp, signIn }, [
        inContainer({
          type: 'gallery',
          props: { 'data-testid': 'my-gallery' },
          dataSource: { table: 'tasks', filter: MINE },
          galleryCard: { children: [{ type: 'text', element: 'h3', content: '$record.title' }] },
        }),
      ])

      // WHEN: Camille opens her page (the helper signed her back in and loaded it)
      // THEN: her two cards, not his
      await expectOnlyCamilleTasks(page.getByTestId('my-gallery'))
    }
  )

  test(
    'APP-PAGES-DATA-CURRENTUSER-016: a chart nested in a container aggregates only the rows of the signed-in user',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, signUp, signIn }) => {
      // GIVEN: a "my tasks by status" bar chart inside a container. Her tasks
      // are Todo and Doing; the only Done task is Jonas's
      await openMyWorkAsCamille({ page, startServerWithSchema, executeQuery, signUp, signIn }, [
        {
          type: 'chart',
          props: { 'data-testid': 'top-chart' },
          chartType: 'bar',
          dataSource: { table: 'tasks', filter: MINE },
          xAxis: { field: 'status' },
          chartAggregate: { function: 'count', groupBy: 'status' },
        },
        inContainer({
          type: 'chart',
          props: { 'data-testid': 'my-chart' },
          chartType: 'bar',
          dataSource: { table: 'tasks', filter: MINE },
          xAxis: { field: 'status' },
          chartAggregate: { function: 'count', groupBy: 'status' },
        }),
      ])

      // WHEN: Camille opens her page (the helper signed her back in and loaded it)
      // THEN (control): the same chart at the top level already names her two
      // statuses and not his — the chart, the aggregate and the seeding work
      const control = page.getByTestId('top-chart').locator('svg').first()
      await expect(control).toContainText('Todo')
      await expect(control).toContainText('Doing')
      await expect(control).not.toContainText('Done')

      // THEN: the nested chart names the same two statuses
      const svg = page.getByTestId('my-chart').locator('svg').first()
      await expect(svg).toContainText('Todo')
      await expect(svg).toContainText('Doing')
      await expect(svg).not.toContainText('Done')
    }
  )

  test(
    'APP-PAGES-DATA-CURRENTUSER-017: a kpi nested in a container counts only the rows of the signed-in user',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, signUp, signIn }) => {
      // GIVEN: a "My open tasks" count inside a container
      await openMyWorkAsCamille({ page, startServerWithSchema, executeQuery, signUp, signIn }, [
        inContainer({
          type: 'kpi',
          label: 'My open tasks',
          props: { 'data-testid': 'my-count' },
          dataSource: { table: 'tasks', filter: MINE },
          kpiAggregate: { function: 'count' },
        }),
      ])

      // WHEN: Camille opens her page (the helper signed her back in and loaded it)
      // THEN: it counts her two tasks — not 0 (the token matched nothing) and
      // not 3 (the filter was dropped)
      const tile = page.getByTestId('my-count')
      await expect(tile).toContainText('My open tasks')
      await expect(tile).toContainText('2')
      await expect(tile).not.toContainText('3')
    }
  )

  test(
    'APP-PAGES-DATA-CURRENTUSER-018: a timeline nested in a container draws only the bars of the signed-in user',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, signUp, signIn }) => {
      // GIVEN: a "my schedule" Gantt inside a container
      await openMyWorkAsCamille({ page, startServerWithSchema, executeQuery, signUp, signIn }, [
        inContainer({
          type: 'timeline',
          dataSource: { table: 'tasks', filter: MINE },
          props: {
            'data-testid': 'my-schedule',
            startField: 'starts',
            endField: 'due',
            labelField: 'title',
            defaultZoom: 'week',
          },
        }),
      ])

      // WHEN: Camille opens her page (the helper signed her back in and loaded it)
      // THEN: her two bars, not his
      await expectOnlyCamilleTasks(page.getByTestId('my-schedule'))
    }
  )

  test(
    'APP-PAGES-DATA-CURRENTUSER-019: a table-bound list nested in a container shows only the rows of the signed-in user',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, signUp, signIn }) => {
      // GIVEN: the "My tasks" island list of 011, one container down
      await openMyWorkAsCamille({ page, startServerWithSchema, executeQuery, signUp, signIn }, [
        inContainer({
          type: 'list',
          props: { id: 'my-tasks' },
          dataSource: { table: 'tasks', filter: MINE },
          listDisplay: { itemTemplate: { title: '$record.title', badge: '$record.status' } },
        }),
      ])

      // WHEN: Camille opens her page (the helper signed her back in and loaded it)
      // THEN: her two tasks, not his
      await expect(page.locator('#my-tasks [data-list-item]')).toHaveCount(2)
      await expectOnlyCamilleTasks(page.locator('#my-tasks'))
    }
  )

  test(
    'APP-PAGES-DATA-CURRENTUSER-020: a filter on the assignments of one grant role lists only the records granted under that role',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a "projects I manage" page whose filter names the project-manager grants
      await startServerWithSchema(
        projectDeskApp({
          kind: 'currentUser',
          path: { kind: 'assignment', tableSlug: 'projects', role: 'project-manager' },
        }) as never
      )
      const { user } = await createAuthenticatedUser({
        email: 'ines.moreau@harbourworks.example',
        password: 'InesManager123!',
        name: 'Inès Moreau',
      })

      // AND: Inès manages the refit and follows the lighting job as a client
      await seedInesGrants(executeQuery, user.id)

      // WHEN: she opens the page
      await page.goto('/desk/managed')

      // THEN: the refit is listed, and the project she only follows is not
      await expect(page.locator('#managed-projects')).toContainText('Harbour refit')
      await expect(page.locator('#managed-projects')).not.toContainText('Quay lighting')
    }
  )

  test(
    'APP-PAGES-DATA-CURRENTUSER-021: the string form $currentUser.assignments.<table>.<role> filters a page as the structured form does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the same page, its filter written as a string template
      await startServerWithSchema(
        projectDeskApp('$currentUser.assignments.projects.project-manager') as never
      )
      const { user } = await createAuthenticatedUser({
        email: 'ines.moreau@harbourworks.example',
        password: 'InesManager123!',
        name: 'Inès Moreau',
      })
      await seedInesGrants(executeQuery, user.id)

      // WHEN: Inès opens the page
      await page.goto('/desk/managed')

      // THEN: the refit is listed, and the project she only follows is not
      await expect(page.locator('#managed-projects')).toContainText('Harbour refit')
      await expect(page.locator('#managed-projects')).not.toContainText('Quay lighting')
    }
  )

  test(
    'APP-PAGES-DATA-CURRENTUSER-022: a filter on $currentUser.email lists nothing for a reader whose account holds no email, never the rows whose value is empty',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a mailing page listing the reader's own subscriptions beside the
      // full list, with one subscription that names no recipient yet
      await startServerWithSchema(unaddressedSubscriptionsApp as never)
      await executeQuery([
        "INSERT INTO subscriptions (recipient, topic) VALUES ('nadia@example.com', 'Release notes')",
        "INSERT INTO subscriptions (recipient, topic) VALUES ('', 'Unaddressed draft')",
      ])
      const { user } = await createAuthenticatedUser({
        email: 'nadia@example.com',
        password: 'SecurePass123!',
        name: 'Nadia',
      })
      // AND: her account no longer holds an email
      await executeQuery('UPDATE auth.user SET email = $1 WHERE id = $2', ['', user.id])

      // WHEN: she opens the page
      await page.goto('/subs')

      // THEN (control): the full list draws both subscriptions
      await expect(page.locator('#all-subscriptions')).toContainText('Unaddressed draft')
      await expect(page.locator('#all-subscriptions')).toContainText('Release notes')

      // AND: her own list draws neither — an email she does not have is not the
      // empty text, so the draft with no recipient is not "hers"
      await expect(page.locator('#my-subscriptions')).not.toContainText('Unaddressed draft')
      await expect(page.locator('#my-subscriptions')).not.toContainText('Release notes')
    }
  )
})
