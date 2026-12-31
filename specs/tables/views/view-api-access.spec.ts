/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'
/**
 * E2E Tests for Table Views — API Access
 *
 * Source: src/domain/models/app/tables/views/index.ts
 *
 * This file owns the API half of the views — listing a table's views, reading a single view
 * definition, and reading records through a view, including the view permission ladder. The config
 * half (which fields a view exposes and how records are grouped) lives in
 * view-fields-and-grouping.spec.ts.
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion - Exhaustive coverage
 * 2. @regression tests - The API workflow, then the permission ladder and the other access stories,
 *    each apart.
 */

/**
 * A campaign register read by about sixty owners who hold no account.
 *
 * The TABLE stays private (`read: ['admin', 'member']`): what the owners get is
 * ONE view, `open_campaigns`, declared `{ public: true }`. Its `fields` are the
 * column whitelist a visitor is served; `owner_email` and `disabled` are
 * outside it, and `budget` is inside it but readable by admins only, so the
 * role's own field grant still narrows first. `team_board` (`read: 'all'`) and
 * `staff_view` (no permissions block) are open to every signed-in role and
 * must stay closed to a visitor: only the `public` literal opens a view past
 * the session.
 */
const publicCampaignsApp = {
  name: 'campaign-register',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'campaigns',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'status',
          type: 'single-select' as const,
          options: ['planned', 'running', 'closed'],
        },
        { id: 3, name: 'deadline', type: 'date' as const },
        { id: 4, name: 'owner_email', type: 'email' as const },
        { id: 5, name: 'disabled', type: 'checkbox' as const },
        { id: 6, name: 'budget', type: 'currency' as const, currency: 'EUR' },
      ],
      permissions: {
        read: ['admin', 'member'] as readonly string[],
        create: ['admin'] as readonly string[],
        update: ['admin'] as readonly string[],
        delete: ['admin'] as readonly string[],
        fields: [{ field: 'budget', read: ['admin'] as readonly string[] }],
      },
      views: [
        {
          id: 'open_campaigns',
          name: 'Open campaigns',
          fields: ['name', 'status', 'deadline', 'budget'],
          filters: { and: [{ field: 'disabled', operator: 'isFalse', value: false }] },
          sorts: [{ field: 'deadline', direction: 'asc' as const }],
          permissions: { public: true as const },
        },
        {
          id: 'team_board',
          name: 'Team board',
          fields: ['name', 'owner_email'],
          permissions: { read: 'all' as const },
        },
        { id: 'staff_view', name: 'Staff view' },
      ],
    },
  ],
} as const

/**
 * Five campaigns, two of them disabled. Through `open_campaigns` a visitor
 * sees exactly three, deadline first: Spring Open Day, Autumn Fair, Winter
 * Gala. "Spring Alumni Mixer" is the disabled twin a caller filter on
 * "Spring" would reach if it could replace the view's own filter.
 */
const CAMPAIGN_ROWS = `
  INSERT INTO campaigns (id, name, status, deadline, owner_email, disabled, budget) VALUES
  (1, 'Spring Open Day', 'running', '2026-10-05', 'lea.martin@campus.example', false, 1200),
  (2, 'Spring Alumni Mixer', 'running', '2026-10-12', 'hugo.bernard@campus.example', true, 800),
  (3, 'Autumn Fair', 'planned', '2026-11-20', 'ines.petit@campus.example', false, 4500),
  (4, 'Winter Gala', 'closed', '2026-12-15', 'lea.martin@campus.example', false, 9000),
  (5, 'Legacy Webinar', 'closed', '2026-09-01', 'paul.durand@campus.example', true, 300)
`

type CampaignRow = { readonly fields: Readonly<Record<string, unknown>> }

const campaignNames = (records: readonly CampaignRow[]): readonly unknown[] =>
  records.map((r) => r.fields.name)

test.describe('US-TABLES-VIEWS-API-ACCESS: View API Access', () => {
  test(
    'API-TABLES-VIEWS-LIST-001: should return all views with complete domain configurations',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A table with 3 views using different domain configurations
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              {
                id: 2,
                name: 'status',
                type: 'single-select',
                options: ['active', 'completed', 'archived'],
              },
              {
                id: 3,
                name: 'priority',
                type: 'single-select',
                options: ['low', 'medium', 'high'],
              },
            ],
            views: [
              {
                id: 'filtered_view',
                name: 'Filtered Tasks',
                filters: {
                  and: [{ field: 'status', operator: 'equals', value: 'active' }],
                },
              },
              {
                id: 'grouped_view',
                name: 'Grouped Tasks',
                groupBy: { field: 'status' },
              },
              {
                id: 'sorted_view',
                name: 'Sorted Tasks',
                fields: ['title', 'priority'],
                sorts: [{ field: 'priority', direction: 'desc' }],
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser()

      // WHEN: User requests list of views
      const response = await request.get('/api/tables/1/views', {})

      // THEN: All 3 views should be returned with complete configurations
      expect(response.status()).toBe(200)

      const data = await response.json()
      // THEN: assertion
      expect(Array.isArray(data)).toBe(true)
      expect(data).toHaveLength(3)

      // Validate each view has id and name
      for (const view of data) {
        // THEN: assertion
        expect(view).toHaveProperty('id')
        expect(view).toHaveProperty('name')
        expect(typeof view.id).toBe('string')
        expect(typeof view.name).toBe('string')
      }

      // Verify specific view configurations are present
      const filteredView = data.find((v: { id: string }) => v.id === 'filtered_view')
      // THEN: assertion
      expect(filteredView).toBeDefined()
      expect(filteredView.name).toBe('Filtered Tasks')
      expect(filteredView).toHaveProperty('filters')

      const groupedView = data.find((v: { id: string }) => v.id === 'grouped_view')
      // THEN: assertion
      expect(groupedView).toBeDefined()
      expect(groupedView.name).toBe('Grouped Tasks')
      expect(groupedView).toHaveProperty('groupBy')

      const sortedView = data.find((v: { id: string }) => v.id === 'sorted_view')
      // THEN: assertion
      expect(sortedView).toBeDefined()
      expect(sortedView.name).toBe('Sorted Tasks')
      expect(sortedView).toHaveProperty('fields')
      expect(sortedView).toHaveProperty('sorts')
    }
  )

  test(
    'API-TABLES-VIEWS-LIST-002: should return empty array when table has no views',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A table with fields but no views configured
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'price', type: 'decimal' },
            ],
          },
        ],
      })

      await createAuthenticatedUser()

      // WHEN: User requests list of views
      const response = await request.get('/api/tables/1/views', {})

      // THEN: An empty array should be returned
      expect(response.status()).toBe(200)

      const data = await response.json()
      // THEN: assertion
      expect(Array.isArray(data)).toBe(true)
      expect(data).toHaveLength(0)
    }
  )

  test(
    'API-TABLES-VIEWS-LIST-003: should return 404 when table does not exist',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Server running but non-existent table ID
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
      })

      await createAuthenticatedUser()

      // WHEN: User requests list of views for non-existent table
      const response = await request.get('/api/tables/9999/views', {})

      // THEN: 404 Not Found error should be returned
      expect(response.status()).toBe(404)

      const data = await response.json()
      // THEN: assertion
      expect(data.success).toBe(false)
      expect(data).toHaveProperty('message')
      expect(data).toHaveProperty('code')
      expect(data.code).toBe('NOT_FOUND')
    }
  )

  test(
    'API-TABLES-VIEWS-LIST-004: should return 401 when not authenticated',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: Server running with auth enabled but NO authenticated user
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
      })

      // WHEN: Unauthenticated user requests list of views
      const response = await request.get('/api/tables/1/views')

      // THEN: Response should be 401 Unauthorized
      expect(response.status()).toBe(401)

      const data = await response.json()
      // THEN: assertion
      expect(data.success).toBe(false)
      expect(data).toHaveProperty('message')
      expect(data).toHaveProperty('code')
    }
  )

  test(
    'API-TABLES-VIEWS-LIST-005: should only return views the user has read permission for',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: A table with 2 views — one admin-only, one unrestricted
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            views: [
              {
                id: 'admin_view',
                name: 'Admin View',
                permissions: { read: ['admin'] },
              },
              {
                id: 'public_view',
                name: 'Public View',
              },
            ],
          },
        ],
      })

      // Authenticate as member (not admin)
      await createAuthenticatedMember()

      // WHEN: Member user requests list of views
      const response = await request.get('/api/tables/1/views', {})

      // THEN: Only the unrestricted view should be returned
      expect(response.status()).toBe(200)

      const data = await response.json()
      // THEN: assertion
      expect(Array.isArray(data)).toBe(true)
      expect(data).toHaveLength(1)
      expect(data[0].id).toBe('public_view')
      expect(data[0].name).toBe('Public View')
    }
  )

  // ==========================================================================
  // The VIEW permission ladder.
  //
  // `RoleBasedViewPermissionsSchema.read` is typed `TablePermissionSchema` —
  // the same three-rung ladder every other surface uses — and the schema's own
  // annotations publish `{ read: 'all' }` and `{ read: 'authenticated' }` as
  // examples. The two literals admit every signed-in role, a role array admits the roles it names
  // and always the admin, and a block declaring no `read` admits nobody (-009).
  // The engine has one canonical evaluator (`evaluatePermission`,
  // `src/domain/models/app/auth/permission-evaluation.ts`) with a named undeclared-permission
  // policy, and views go through it with `DENY_WHEN_UNDECLARED`.
  // ==========================================================================

  test(
    "API-TABLES-VIEWS-LIST-006: a view declaring `read: 'all'` or `'authenticated'` is listed for every signed-in role",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: one table carrying both published literals plus a role array as
      // a control. The three shapes share a table so a single list response
      // shows which rungs the filter can actually climb.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            // Read by every signed-in role, the viewer included: the view list
            // admits exactly whom the table's records admit.
            permissions: { read: 'authenticated' },
            views: [
              { id: 'everyone_view', name: 'Everyone View', permissions: { read: 'all' } },
              {
                id: 'signed_in_view',
                name: 'Signed In View',
                permissions: { read: 'authenticated' },
              },
              { id: 'member_view', name: 'Member View', permissions: { read: ['member'] } },
            ],
          },
        ],
      })

      // WHEN: a member lists the views
      await createAuthenticatedMember({ email: 'member-view-rungs@example.com' })
      const memberRes = await request.get('/api/tables/1/views')

      // THEN: all three are listed — `'all'` and `'authenticated'` name no role,
      // so they admit every role, and the array names this one
      expect(memberRes.status()).toBe(200)
      const memberIds = (await memberRes.json()).map((v: { id: string }) => v.id).sort()
      expect(memberIds).toEqual(['everyone_view', 'member_view', 'signed_in_view'])

      // WHEN: the lowest-privilege built-in role lists the same views
      await signOut()
      await createAuthenticatedViewer({ email: 'viewer-view-rungs@example.com' })
      const viewerRes = await request.get('/api/tables/1/views')

      // THEN: the viewer sees the two literal rungs and only those. Both halves
      // matter: a `viewer` must gain the rungs that name no role, and must NOT
      // gain the array that names `member` — an engine that collapsed the ladder to "always allow"
      // would satisfy the first assertion and fail this one.
      expect(viewerRes.status()).toBe(200)
      const viewerIds = (await viewerRes.json()).map((v: { id: string }) => v.id).sort()
      expect(viewerIds).toEqual(['everyone_view', 'signed_in_view'])
    }
  )

  test(
    'API-TABLES-VIEWS-LIST-007: an admin sees a view whose read grant names only other roles',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a view granted to members only. Every other permission surface
      // in the engine lets `admin` satisfy a declared role array — the table
      // gate does it through `checkPermissionWithAdminOverride`, the bucket and
      // agent gates through `adminOverride: 'admin-outranks-role-list'`.
      // A view follows the same rule, so the operator reads every view of a table they can read.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            views: [
              { id: 'member_view', name: 'Member View', permissions: { read: ['member'] } },
              { id: 'open_view', name: 'Open View' },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'admin-view-override@example.com' })

      // WHEN: the admin lists the views
      const response = await request.get('/api/tables/1/views')

      // THEN: both views are listed — the admin override outranks a declared
      // role array here exactly as it does on every other surface
      expect(response.status()).toBe(200)
      const ids = (await response.json()).map((v: { id: string }) => v.id).sort()
      expect(ids).toEqual(['member_view', 'open_view'])
    }
  )

  test(
    'API-TABLES-VIEWS-LIST-008: an admin may list views on a table whose read grant names only other roles',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a TABLE (not a view) granted to members only. The admin override admits the operator
      // to the table's records, and the view list answers the same.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: { read: ['member'] },
            views: [{ id: 'open_view', name: 'Open View' }],
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'admin-table-gate@example.com' })

      // POSITIVE CONTROL: the records path already admits this admin, so the
      // views response below cannot be blamed on the session or the table.
      const recordsRes = await request.get('/api/tables/1/records')
      expect(recordsRes.status()).toBe(200)

      // WHEN: the same admin lists the table's views
      const response = await request.get('/api/tables/1/views')

      // THEN: the listing succeeds and carries the view
      expect(response.status()).toBe(200)
      const ids = (await response.json()).map((v: { id: string }) => v.id)
      expect(ids).toEqual(['open_view'])
    }
  )

  test(
    'API-TABLES-VIEWS-LIST-009: `{ public: true }` lists for every role while a block declaring no read stays denied',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedViewer }) => {
      // GIVEN: the two shapes the role ladder does not decide.
      //
      // `{ public: true }` is the second member of the `ViewPermissions` union
      // and is handled before the role branch is reached: the canonical evaluator knows nothing
      // about a `public` key.
      //
      // A `permissions` block that declares no `read` is DENY, not open. That
      // is deliberate (secure by default), it matches `DENY_WHEN_UNDECLARED`,
      // and it is the opposite of the field-permission default.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            // Read by every signed-in role, the viewer included: the view list
            // admits exactly whom the table's records admit, and a view with no
            // block inherits the table's read.
            permissions: { read: 'authenticated' },
            views: [
              {
                id: 'public_view',
                name: 'Public View',
                fields: ['title'],
                permissions: { public: true },
              },
              { id: 'undeclared_view', name: 'Undeclared View', permissions: {} },
              { id: 'no_block_view', name: 'No Block View' },
            ],
          },
        ],
      })
      await createAuthenticatedViewer({ email: 'viewer-view-shapes@example.com' })

      // WHEN: the lowest-privilege signed-in role lists the views
      const response = await request.get('/api/tables/1/views')
      expect(response.status()).toBe(200)
      const ids = (await response.json()).map((v: { id: string }) => v.id).sort()

      // THEN: the public view and the view with no `permissions` key at all —
      // which inherits the table's `read: 'authenticated'` — are listed; the
      // view whose block declares no `read` is withheld
      expect(ids).toEqual(['no_block_view', 'public_view'])
    }
  )

  test(
    "API-TABLES-VIEWS-LIST-010: an anonymous caller is refused even when the view and table both declare `read: 'all'`",
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the most open configuration the schema can express — `read: 'all'`
      // on both the table and the view.
      //
      // This pins a BOUNDARY. DEC-059's anonymous carve-out in `requireAuthOrGuestComment` is
      // scoped by PATH SHAPE to the two record read routes (`/records` and `/records/:id`); every
      // `/views*` path keeps the normal 401. `'all'` on a view means every signed-in role: it does
      // not widen that carve-out.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: { read: 'all' },
            views: [{ id: 'everyone_view', name: 'Everyone View', permissions: { read: 'all' } }],
          },
        ],
      })

      // POSITIVE CONTROL: the records route DOES admit this anonymous caller,
      // proving the carve-out is live and the 401s below are about path scope
      // rather than about the server rejecting anonymous traffic wholesale.
      const recordsRes = await request.get('/api/tables/1/records')
      expect(recordsRes.status()).toBe(200)

      // WHEN/THEN: every view route still requires a session
      expect((await request.get('/api/tables/1/views')).status()).toBe(401)
      expect((await request.get('/api/tables/1/views/everyone_view')).status()).toBe(401)
      expect((await request.get('/api/tables/1/views/everyone_view/records')).status()).toBe(401)
    }
  )

  test(
    'API-TABLES-VIEWS-GET-001: should return view with basic properties',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A table with a basic view
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'status', type: 'single-line-text' },
            ],
            views: [
              {
                id: 'basic_view',
                name: 'Basic View',
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser()

      // WHEN: User requests specific view details
      const response = await request.get('/api/tables/1/views/basic_view', {})

      // THEN: View should be returned with id and name
      expect(response.status()).toBe(200)

      const data = await response.json()
      // THEN: assertion
      expect(data).toHaveProperty('id')
      expect(data).toHaveProperty('name')
      expect(data.id).toBe('basic_view')
      expect(data.name).toBe('Basic View')
    }
  )

  test(
    'API-TABLES-VIEWS-GET-002: should return view with filters configuration',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A table with a view that has nested AND filters
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              {
                id: 2,
                name: 'status',
                type: 'single-select',
                options: ['active', 'completed', 'archived'],
              },
              {
                id: 3,
                name: 'priority',
                type: 'single-select',
                options: ['low', 'medium', 'high'],
              },
            ],
            views: [
              {
                id: 'filtered_view',
                name: 'High Priority Active',
                filters: {
                  and: [
                    { field: 'status', operator: 'equals', value: 'active' },
                    { field: 'priority', operator: 'equals', value: 'high' },
                  ],
                },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser()

      // WHEN: User requests view with filters
      const response = await request.get('/api/tables/1/views/filtered_view', {})

      // THEN: View should include filters configuration
      expect(response.status()).toBe(200)

      const data = await response.json()
      // THEN: assertion
      expect(data).toHaveProperty('id')
      expect(data).toHaveProperty('name')
      expect(data).toHaveProperty('filters')
      expect(data.id).toBe('filtered_view')
      expect(data.name).toBe('High Priority Active')
      expect(data.filters).toHaveProperty('and')
      expect(Array.isArray(data.filters.and)).toBe(true)
      expect(data.filters.and).toHaveLength(2)
      expect(data.filters.and[0]).toEqual({
        field: 'status',
        operator: 'equals',
        value: 'active',
      })
      expect(data.filters.and[1]).toEqual({
        field: 'priority',
        operator: 'equals',
        value: 'high',
      })
    }
  )

  test(
    'API-TABLES-VIEWS-GET-003: should return view with sorts configuration',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A table with a view that has multi-field sorts
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'created_at', type: 'single-line-text' },
              { id: 3, name: 'name', type: 'single-line-text' },
            ],
            views: [
              {
                id: 'sorted_view',
                name: 'Sorted View',
                sorts: [
                  { field: 'created_at', direction: 'desc' },
                  { field: 'name', direction: 'asc' },
                ],
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser()

      // WHEN: User requests view with sorts
      const response = await request.get('/api/tables/1/views/sorted_view', {})

      // THEN: View should include sorts configuration
      expect(response.status()).toBe(200)

      const data = await response.json()
      // THEN: assertion
      expect(data).toHaveProperty('id')
      expect(data).toHaveProperty('name')
      expect(data).toHaveProperty('sorts')
      expect(data.id).toBe('sorted_view')
      expect(Array.isArray(data.sorts)).toBe(true)
      expect(data.sorts).toHaveLength(2)
      expect(data.sorts[0]).toEqual({ field: 'created_at', direction: 'desc' })
      expect(data.sorts[1]).toEqual({ field: 'name', direction: 'asc' })
    }
  )

  test(
    'API-TABLES-VIEWS-GET-004: should return view with fields and groupBy',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A table with a view that has fields array and groupBy configuration
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              {
                id: 2,
                name: 'status',
                type: 'single-select',
                options: ['active', 'completed'],
              },
              { id: 3, name: 'assignee', type: 'single-line-text' },
            ],
            views: [
              {
                id: 'grouped_view',
                name: 'Grouped View',
                fields: ['title', 'status', 'assignee'],
                groupBy: { field: 'status' },
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser()

      // WHEN: User requests view with fields and groupBy
      const response = await request.get('/api/tables/1/views/grouped_view', {})

      // THEN: View should include fields array and groupBy configuration
      expect(response.status()).toBe(200)

      const data = await response.json()
      // THEN: assertion
      expect(data).toHaveProperty('id')
      expect(data).toHaveProperty('name')
      expect(data).toHaveProperty('fields')
      expect(data).toHaveProperty('groupBy')
      expect(data.id).toBe('grouped_view')
      expect(Array.isArray(data.fields)).toBe(true)
      expect(data.fields).toHaveLength(3)
      expect(data.fields).toEqual(['title', 'status', 'assignee'])
      expect(data.groupBy).toEqual({ field: 'status' })
    }
  )

  test(
    'API-TABLES-VIEWS-GET-005: should return view with isDefault flag',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A table with a default view and a non-default view
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            views: [
              {
                id: 'default_view',
                name: 'Default View',
                isDefault: true,
              },
              {
                id: 'secondary_view',
                name: 'Secondary View',
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser()

      // WHEN: User requests the default view
      const defaultResponse = await request.get('/api/tables/1/views/default_view', {})

      // THEN: isDefault should be true
      expect(defaultResponse.status()).toBe(200)

      const defaultData = await defaultResponse.json()
      // THEN: assertion
      expect(defaultData).toHaveProperty('id')
      expect(defaultData.id).toBe('default_view')
      expect(defaultData).toHaveProperty('isDefault')
      expect(defaultData.isDefault).toBe(true)

      // WHEN: User requests the non-default view
      const secondaryResponse = await request.get('/api/tables/1/views/secondary_view', {})

      // THEN: isDefault should be false or omitted
      expect(secondaryResponse.status()).toBe(200)

      const secondaryData = await secondaryResponse.json()
      // THEN: assertion
      expect(secondaryData).toHaveProperty('id')
      expect(secondaryData.id).toBe('secondary_view')
      // isDefault should be false or not present
      if (secondaryData.isDefault !== undefined) {
        expect(secondaryData.isDefault).toBe(false)
      }
    }
  )

  test(
    'API-TABLES-VIEWS-GET-006: should return 404 when view does not exist',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A table that exists but does not have the requested view
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            views: [
              {
                id: 'existing_view',
                name: 'Existing View',
              },
            ],
          },
        ],
      })

      await createAuthenticatedUser()

      // WHEN: User requests a non-existent view
      const response = await request.get('/api/tables/1/views/non_existent', {})

      // THEN: 404 Not Found error should be returned
      expect(response.status()).toBe(404)

      const data = await response.json()
      // THEN: assertion
      expect(data.success).toBe(false)
      expect(data).toHaveProperty('message')
      expect(data).toHaveProperty('code')
      expect(data.code).toBe('NOT_FOUND')
    }
  )

  test(
    'API-TABLES-VIEWS-GET-007: should return 404 when table does not exist',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Server running but non-existent table ID
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
      })

      await createAuthenticatedUser()

      // WHEN: User requests view for non-existent table
      const response = await request.get('/api/tables/9999/views/some_view', {})

      // THEN: 404 Not Found error should be returned
      expect(response.status()).toBe(404)

      const data = await response.json()
      // THEN: assertion
      expect(data.success).toBe(false)
      expect(data).toHaveProperty('message')
      expect(data).toHaveProperty('code')
      expect(data.code).toBe('NOT_FOUND')
    }
  )

  test(
    'API-TABLES-VIEWS-GET-008: should return 401 when not authenticated',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: Server running with auth enabled but NO authenticated user
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            views: [
              {
                id: 'basic_view',
                name: 'Basic View',
              },
            ],
          },
        ],
      })

      // WHEN: Unauthenticated user requests view details
      const response = await request.get('/api/tables/1/views/basic_view')

      // THEN: Response should be 401 Unauthorized
      expect(response.status()).toBe(401)

      const data = await response.json()
      // THEN: assertion
      expect(data.success).toBe(false)
      expect(data).toHaveProperty('message')
      expect(data).toHaveProperty('code')
    }
  )

  test(
    'API-TABLES-VIEWS-GET-009: fetching a single view enforces the view read permission',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedViewer }) => {
      // GIVEN: a table every signed-in role may read, with one admin-only view
      // and one view with no grant of its own (it inherits the table's read).
      //
      // `GET /views/:viewId` applies the view's read permission as the list endpoint
      // (`API-TABLES-VIEWS-LIST-005`) and the records endpoint (`API-TABLES-VIEW-RECORDS-005`) do.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'sensitive_data',
            fields: [
              { id: 1, name: 'data', type: 'single-line-text' },
              { id: 2, name: 'owner', type: 'single-line-text' },
            ],
            // Read by every signed-in role, the viewer included, so the view
            // with no block — which inherits the table's read — serves her.
            permissions: { read: 'authenticated' },
            views: [
              {
                id: 'admin_view',
                name: 'Admin View',
                fields: ['data', 'owner'],
                permissions: { read: ['admin'] },
              },
              { id: 'open_view', name: 'Open View', fields: ['data'] },
            ],
          },
        ],
      })
      await createAuthenticatedViewer({ email: 'viewer-view-get@example.com' })

      // POSITIVE CONTROL: the unrestricted view is served to this same session,
      // so the denial below is a permission decision and not a broken route.
      const openRes = await request.get('/api/tables/1/views/open_view')
      expect(openRes.status()).toBe(200)
      expect((await openRes.json()).id).toBe('open_view')

      // WHEN: the viewer asks for the admin-only view's definition
      const restrictedRes = await request.get('/api/tables/1/views/admin_view')

      // THEN: 404 — the same S1 anti-enumeration answer the records endpoint
      // gives
      expect(restrictedRes.status()).toBe(404)
      const body = await restrictedRes.json()
      expect(body.success).toBe(false)
      expect(body.code).toBe('NOT_FOUND')
    }
  )

  test(
    'API-TABLES-VIEW-RECORDS-001: should return records filtered by view filters',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A table with a view that filters by status='active'
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              {
                id: 2,
                name: 'status',
                type: 'single-select',
                options: ['active', 'completed', 'archived'],
              },
              {
                id: 3,
                name: 'priority',
                type: 'single-select',
                options: ['low', 'medium', 'high'],
              },
            ],
            views: [
              {
                id: 'active_tasks',
                name: 'Active Tasks',
                filters: {
                  and: [{ field: 'status', operator: 'equals', value: 'active' }],
                },
              },
            ],
          },
        ],
      })

      await executeQuery(`
        INSERT INTO tasks (title, status, priority) VALUES
        ('Task 1', 'active', 'high'),
        ('Task 2', 'completed', 'medium'),
        ('Task 3', 'active', 'low'),
        ('Task 4', 'archived', 'high')
      `)

      await createAuthenticatedUser()

      // WHEN: User requests records through the filtered view
      const response = await request.get('/api/tables/1/views/active_tasks/records', {})

      // THEN: Only active tasks should be returned
      expect(response.status()).toBe(200)

      const body = await response.json()
      // THEN: assertion
      expect(body.records).toHaveLength(2)
      expect(
        body.records.every((r: { fields: { status: string } }) => r.fields.status === 'active')
      ).toBe(true)

      const titles = body.records.map((r: { fields: { title: string } }) => r.fields.title).sort()
      // THEN: assertion
      expect(titles).toEqual(['Task 1', 'Task 3'])
    }
  )

  test(
    'API-TABLES-VIEW-RECORDS-002: should return records sorted by view sorts',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A table with a view sorted by price descending
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'price', type: 'decimal' },
            ],
            views: [
              {
                id: 'by_price',
                name: 'By Price',
                sorts: [{ field: 'price', direction: 'desc' }],
              },
            ],
          },
        ],
      })

      await executeQuery(`
        INSERT INTO products (name, price) VALUES
        ('Product A', 10.00),
        ('Product B', 50.00),
        ('Product C', 25.00)
      `)

      await createAuthenticatedUser()

      // WHEN: User requests records through the sorted view
      const response = await request.get('/api/tables/1/views/by_price/records', {})

      // THEN: Records should be sorted by price descending
      expect(response.status()).toBe(200)

      const body = await response.json()
      // THEN: assertion
      expect(body.records).toHaveLength(3)

      const prices = body.records.map((r: { fields: { price: string } }) => r.fields.price)
      // THEN: assertion
      expect(prices).toEqual(['50.00', '25.00', '10.00'])
    }
  )

  test(
    'API-TABLES-VIEW-RECORDS-003: should return only visible fields from view',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A table with a view that only shows name and email (hiding phone)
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
              { id: 3, name: 'phone', type: 'phone-number' },
            ],
            views: [
              {
                id: 'contact_info',
                name: 'Contact Info',
                fields: ['name', 'email'],
              },
            ],
          },
        ],
      })

      await executeQuery(`
        INSERT INTO contacts (name, email, phone) VALUES
        ('John Doe', 'john@example.com', '+1234567890')
      `)

      await createAuthenticatedUser()

      // WHEN: User requests records through the field-limited view
      const response = await request.get('/api/tables/1/views/contact_info/records', {})

      // THEN: Only name and email should be returned (phone excluded)
      expect(response.status()).toBe(200)

      const body = await response.json()
      // THEN: assertion
      expect(body.records).toHaveLength(1)

      const record = body.records[0]
      // THEN: assertion
      expect(record.fields).toHaveProperty('name')
      expect(record.fields).toHaveProperty('email')
      expect(record.fields).not.toHaveProperty('phone')
    }
  )

  test(
    'API-TABLES-VIEW-RECORDS-004: should apply combined filters, sorts, and fields',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A table with a view combining filters + sorts + fields
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              {
                id: 2,
                name: 'status',
                type: 'single-select',
                options: ['active', 'completed', 'archived'],
              },
              {
                id: 3,
                name: 'priority',
                type: 'single-select',
                options: ['low', 'medium', 'high'],
              },
            ],
            views: [
              {
                id: 'combined_view',
                name: 'Combined View',
                filters: {
                  and: [{ field: 'status', operator: 'equals', value: 'active' }],
                },
                sorts: [{ field: 'priority', direction: 'desc' }],
                fields: ['title', 'priority'],
              },
            ],
          },
        ],
      })

      await executeQuery(`
        INSERT INTO tasks (title, status, priority) VALUES
        ('Task A', 'active', 'low'),
        ('Task B', 'completed', 'high'),
        ('Task C', 'active', 'high'),
        ('Task D', 'active', 'medium')
      `)

      await createAuthenticatedUser()

      // WHEN: User requests records through the combined view
      const response = await request.get('/api/tables/1/views/combined_view/records', {})

      // THEN: Only active records, sorted by priority desc, with only title+priority fields
      expect(response.status()).toBe(200)

      const body = await response.json()
      // THEN: assertion — only active records (3 of 4)
      expect(body.records).toHaveLength(3)

      // THEN: assertion — sorted by priority descending (high, medium, low)
      const priorities = body.records.map(
        (r: { fields: { priority: string } }) => r.fields.priority
      )
      expect(priorities).toEqual(['high', 'medium', 'low'])

      // THEN: assertion — only title and priority fields visible
      for (const record of body.records) {
        expect(record.fields).toHaveProperty('title')
        expect(record.fields).toHaveProperty('priority')
        expect(record.fields).not.toHaveProperty('status')
      }

      // THEN: assertion — verify correct titles in order
      const titles = body.records.map((r: { fields: { title: string } }) => r.fields.title)
      expect(titles).toEqual(['Task C', 'Task D', 'Task A'])
    }
  )

  test(
    'API-TABLES-VIEW-RECORDS-005: should return 404 when user lacks view read permission (S1)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedViewer }) => {
      // GIVEN: A table with a view restricted to admin role
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'sensitive_data',
            fields: [{ id: 1, name: 'data', type: 'single-line-text' }],
            views: [
              {
                id: 'admin_view',
                name: 'Admin View',
                permissions: {
                  read: ['admin'],
                },
              },
            ],
          },
        ],
      })

      // Create a viewer user (non-admin)
      await createAuthenticatedViewer()

      // WHEN: Viewer user attempts to access admin-restricted view records
      const response = await request.get('/api/tables/1/views/admin_view/records', {})

      // THEN: 404 Not Found (S1: anti-enumeration — hides existence of restricted view)
      // S1: anti-enumeration
      expect(response.status()).toBe(404)

      const body = await response.json()
      // THEN: assertion
      expect(body.success).toBe(false)
      expect(body).toHaveProperty('message')
    }
  )

  test(
    'API-TABLES-VIEW-RECORDS-006: should return 404 when view does not exist',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A table that exists but the view does not
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
      })

      await createAuthenticatedUser()

      // WHEN: User requests records for non-existent view
      const response = await request.get('/api/tables/1/views/non_existent/records', {})

      // THEN: 404 Not Found
      expect(response.status()).toBe(404)

      const body = await response.json()
      // THEN: assertion
      expect(body.success).toBe(false)
      expect(body).toHaveProperty('message')
      expect(body).toHaveProperty('code')
      expect(body.code).toBe('NOT_FOUND')
    }
  )

  test(
    'API-TABLES-VIEW-RECORDS-007: should return 401 when not authenticated',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: Server running with auth enabled but NO authenticated user
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            views: [
              {
                id: 'basic_view',
                name: 'Basic View',
              },
            ],
          },
        ],
      })

      // WHEN: Unauthenticated user requests view records
      const response = await request.get('/api/tables/1/views/basic_view/records')

      // THEN: Response should be 401 Unauthorized
      expect(response.status()).toBe(401)

      const body = await response.json()
      // THEN: assertion
      expect(body.success).toBe(false)
      expect(body).toHaveProperty('message')
      expect(body).toHaveProperty('code')
    }
  )

  test(
    'API-TABLES-VIEW-RECORDS-008: view records honour the literal rungs and the admin override',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      signOut,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: three views over one table, one per rung of the ladder.
      // `getViewRecordsProgram` routes through the same `isViewAccessible` the
      // list endpoint uses, so the rungs admit the same callers here.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            views: [
              { id: 'everyone_view', name: 'Everyone View', permissions: { read: 'all' } },
              {
                id: 'signed_in_view',
                name: 'Signed In View',
                permissions: { read: 'authenticated' },
              },
              { id: 'member_view', name: 'Member View', permissions: { read: ['member'] } },
            ],
          },
        ],
      })
      // High explicit id keeps the identity sequence clear of a later create.
      await executeQuery("INSERT INTO tasks (id, title) VALUES (100, 'Seeded task')")
      await createAuthenticatedViewer({ email: 'viewer-view-records@example.com' })

      // WHEN/THEN: the two rungs that name no role serve their records to the
      // lowest-privilege signed-in role
      const everyoneRes = await request.get('/api/tables/1/views/everyone_view/records')
      expect(everyoneRes.status()).toBe(200)
      expect((await everyoneRes.json()).records).toHaveLength(1)

      const signedInRes = await request.get('/api/tables/1/views/signed_in_view/records')
      expect(signedInRes.status()).toBe(200)
      expect((await signedInRes.json()).records).toHaveLength(1)

      // AND: the role array still excludes this viewer (404, S1) — the rungs
      // must be climbed, not flattened
      expect((await request.get('/api/tables/1/views/member_view/records')).status()).toBe(404)

      // WHEN: an admin asks for the view granted to members only
      await signOut()
      await createAuthenticatedAdmin({ email: 'admin-view-records@example.com' })
      const adminRes = await request.get('/api/tables/1/views/member_view/records')

      // THEN: the admin override admits them, as it does on every other surface
      expect(adminRes.status()).toBe(200)
      expect((await adminRes.json()).records).toHaveLength(1)
    }
  )

  // ============================================================================
  // Public views — `{ public: true }` opens ONE view to visitors with no account
  // (US-TABLES-VIEWS-PUBLIC). Each spec also pins what a visitor is still refused.
  // ============================================================================

  test(
    'API-TABLES-VIEWS-GET-010: an anonymous caller reads the definition of a public view',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a private campaign table exposing one public view, and no session
      await startServerWithSchema(publicCampaignsApp)

      // WHEN: a visitor with no account asks for the public view's definition
      const response = await request.get('/api/tables/1/views/open_campaigns')

      // THEN: 200 with the definition
      expect(response.status()).toBe(200)
      const view = await response.json()
      expect(view.id).toBe('open_campaigns')
      expect(view.name).toBe('Open campaigns')

      // AND: the definition names only the fields this visitor may read. The
      // view lists `budget`, but its field grant names admins only, so the
      // definition drops it exactly as the view's records do (VIEW-RECORDS-009):
      // a public view never names a field kept from its reader.
      expect(view.fields).toEqual(['name', 'status', 'deadline'])
      expect(JSON.stringify(view)).not.toContain('budget')
    }
  )

  test(
    'API-TABLES-VIEWS-GET-011: an anonymous caller gets the same 401 for a non-public view as for an unknown one',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the campaign table, whose `team_board` view declares `read: 'all'`
      // (every signed-in role) and whose `staff_view` declares no permissions
      // block at all (it inherits the table's `read: [admin, member]`) — neither
      // is `public`
      await startServerWithSchema(publicCampaignsApp)

      // POSITIVE CONTROL: the public view IS served to this anonymous caller, so
      // the refusals below are about which view was asked for, not about a
      // server that rejects anonymous traffic wholesale.
      expect((await request.get('/api/tables/1/views/open_campaigns')).status()).toBe(200)

      // WHEN: the same caller asks for the two non-public views and a view that
      // does not exist
      const readAll = await request.get('/api/tables/1/views/team_board')
      const noBlock = await request.get('/api/tables/1/views/staff_view')
      const unknown = await request.get('/api/tables/1/views/no_such_view')

      // THEN: the three answers are identical — 401 with the same body — so a
      // visitor cannot tell a private view from one that was never declared
      // (anti-enumeration, the DEC-059 precedent). `read: 'all'` is not
      // `public`: the ladder's "everyone" means every signed-in role here.
      expect(readAll.status()).toBe(401)
      expect(noBlock.status()).toBe(401)
      expect(unknown.status()).toBe(401)
      const unknownBody = await unknown.json()
      expect(await readAll.json()).toEqual(unknownBody)
      expect(await noBlock.json()).toEqual(unknownBody)
    }
  )

  test(
    'API-TABLES-VIEW-RECORDS-009: an anonymous caller lists a public view and receives only its fields',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: five campaigns, two disabled, on a table no visitor may read
      await startServerWithSchema(publicCampaignsApp)
      await executeQuery(CAMPAIGN_ROWS)

      // WHEN: a visitor with no account lists the public view
      const response = await request.get('/api/tables/1/views/open_campaigns/records')

      // THEN: 200 with the three enabled campaigns in deadline order
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(campaignNames(body.records)).toEqual(['Spring Open Day', 'Autumn Fair', 'Winter Gala'])

      // AND: each row carries the view's columns and nothing else. `owner_email`
      // and `disabled` are outside `fields`; `budget` is inside it but its field
      // grant names admins only, so the role's grant narrows first.
      for (const record of body.records as readonly CampaignRow[]) {
        expect(Object.keys(record.fields).sort()).toEqual(['deadline', 'name', 'status'])
      }
      expect(JSON.stringify(body)).not.toContain('campus.example')

      // AND: the view does not open the table — the table's own list stays 401
      expect((await request.get('/api/tables/1/records')).status()).toBe(401)
    }
  )

  test(
    'API-TABLES-VIEW-RECORDS-010: a public view drops a requested field outside its fields list',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the public campaign view and its rows
      await startServerWithSchema(publicCampaignsApp)
      await executeQuery(CAMPAIGN_ROWS)

      // WHEN: a visitor asks for a column the view does not list, beside one it does
      const widened = await request.get(
        '/api/tables/1/views/open_campaigns/records?fields=name,owner_email'
      )

      // THEN: the request is intersected with the view's list — `owner_email`
      // is dropped, never served
      expect(widened.status()).toBe(200)
      const widenedBody = await widened.json()
      for (const record of widenedBody.records as readonly CampaignRow[]) {
        expect(Object.keys(record.fields)).toEqual(['name'])
      }
      expect(JSON.stringify(widenedBody)).not.toContain('campus.example')

      // AND: `?fields=` still NARROWS inside the list. This is the control: a program ignoring
      // `?fields=` would serve `status` and `deadline` here too.
      const narrowed = await request.get('/api/tables/1/views/open_campaigns/records?fields=status')
      const narrowedBody = await narrowed.json()
      for (const record of narrowedBody.records as readonly CampaignRow[]) {
        expect(Object.keys(record.fields)).toEqual(['status'])
      }
    }
  )

  test(
    'API-TABLES-VIEW-RECORDS-011: a caller filter narrows the rows of a public view but cannot un-apply the filter of the view',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: two "Spring" campaigns — one enabled, one disabled
      await startServerWithSchema(publicCampaignsApp)
      await executeQuery(CAMPAIGN_ROWS)

      // WHEN: a visitor filters the public view on "Spring"
      const filter = JSON.stringify({
        and: [{ field: 'name', operator: 'contains', value: 'Spring' }],
      })
      const response = await request.get(
        `/api/tables/1/views/open_campaigns/records?filter=${encodeURIComponent(filter)}`
      )

      // THEN: the caller's filter is AND-merged with the view's
      // `disabled = false`: only the enabled Spring campaign comes back. A
      // filter that REPLACED the view's would also return "Spring Alumni
      // Mixer", a disabled campaign the view exists to withhold; a program
      // that ignored the caller would return all three enabled campaigns.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(campaignNames(body.records)).toEqual(['Spring Open Day'])
    }
  )

  test(
    'API-TABLES-VIEW-RECORDS-012: a public view ignores a request for deleted records',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the public view's rows, one of them soft-deleted
      await startServerWithSchema(publicCampaignsApp)
      await executeQuery(CAMPAIGN_ROWS)
      await executeQuery("UPDATE campaigns SET deleted_at = NOW() WHERE name = 'Autumn Fair'")

      // WHEN: a visitor asks for deleted records, by either spelling
      const deleted = await request.get('/api/tables/1/views/open_campaigns/records?deleted=true')
      const includeDeleted = await request.get(
        '/api/tables/1/views/open_campaigns/records?includeDeleted=true'
      )

      // THEN: the parameter is ignored — the live rows are served and the
      // deleted one never is. The trash is a privilege on the records route
      // (it would also hand over `deletedBy`), not a query parameter a visitor
      // can add to a public view.
      for (const response of [deleted, includeDeleted]) {
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(campaignNames(body.records)).toEqual(['Spring Open Day', 'Winter Gala'])
        expect(JSON.stringify(body)).not.toContain('deletedBy')
      }
    }
  )

  test(
    'API-TABLES-VIEW-RECORDS-013: a public view pages its rows and reports the total',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: three campaigns visible through the public view
      await startServerWithSchema(publicCampaignsApp)
      await executeQuery(CAMPAIGN_ROWS)

      // WHEN: a visitor reads the view two rows at a time
      const first = await request.get('/api/tables/1/views/open_campaigns/records?limit=2&page=1')
      const second = await request.get('/api/tables/1/views/open_campaigns/records?limit=2&page=2')

      // THEN: each page carries the envelope the grid pages with, and the total
      // counts the view's rows, not the table's.
      expect(first.status()).toBe(200)
      const firstBody = await first.json()
      expect(campaignNames(firstBody.records)).toEqual(['Spring Open Day', 'Autumn Fair'])
      expect(firstBody.pagination.total).toBe(3)
      expect(firstBody.pagination.hasNextPage).toBe(true)

      const secondBody = await second.json()
      expect(campaignNames(secondBody.records)).toEqual(['Winter Gala'])
      expect(secondBody.pagination.hasNextPage).toBe(false)

      // AND: a caller sort reorders the served rows — `sort` is accepted too
      const sorted = await request.get('/api/tables/1/views/open_campaigns/records?sort=name:asc')
      expect(campaignNames((await sorted.json()).records)).toEqual([
        'Autumn Fair',
        'Spring Open Day',
        'Winter Gala',
      ])
    }
  )

  test(
    'API-TABLES-VIEW-RECORDS-014: writes stay 401 for the anonymous caller a public view admits',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the public campaign view and its rows
      await startServerWithSchema(publicCampaignsApp)
      await executeQuery(CAMPAIGN_ROWS)

      // POSITIVE CONTROL: this anonymous caller IS admitted to read the view,
      // so the refusals below are about writing.
      expect((await request.get('/api/tables/1/views/open_campaigns/records')).status()).toBe(200)

      // WHEN: the same caller tries to create, update and delete a campaign
      const created = await request.post('/api/tables/1/records', {
        data: { name: 'Rogue campaign', status: 'planned' },
      })
      const updated = await request.patch('/api/tables/1/records/1', {
        data: { status: 'closed' },
      })
      const removed = await request.delete('/api/tables/1/records/1')

      // THEN: every write is refused before any handler runs — a public view is
      // a read grant on one projection, and writes stay on the table's own
      // permissions
      expect(created.status()).toBe(401)
      expect(updated.status()).toBe(401)
      expect(removed.status()).toBe(401)

      // AND: nothing changed
      const rows = await executeQuery(
        "SELECT status FROM campaigns WHERE id = 1 OR name = 'Rogue campaign'"
      )
      expect(rows.rows).toEqual([{ status: 'running' }])
    }
  )

  test(
    'API-TABLES-VIEWS-LIST-011: an anonymous caller is refused the view catalogue even when a public view exists',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a table whose views include a public one
      await startServerWithSchema(publicCampaignsApp)

      // POSITIVE CONTROL: the public view itself is reachable without a
      // session.
      expect((await request.get('/api/tables/1/views/open_campaigns')).status()).toBe(200)

      // WHEN: the same caller lists the table's views
      const response = await request.get('/api/tables/1/views')

      // THEN: 401 — the catalogue stays private. A visitor reaches a public
      // view by the address they were given; listing would name every view,
      // private ones included, and the filters each was drawn around.
      expect(response.status()).toBe(401)
    }
  )

  // The ruling (US-TABLES-VIEWS-API-ACCESS, "A view with no permissions
  // block"): a missing block inherits the table's `read`.
  test(
    'API-TABLES-VIEWS-GET-012: a view with no permissions block is refused to a signed-in role the table itself refuses',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedViewer }) => {
      // GIVEN: the campaign table, readable by admins and members only, whose
      // `staff_view` declares no permissions block — and a signed-in viewer
      await startServerWithSchema(publicCampaignsApp)
      await executeQuery(CAMPAIGN_ROWS)
      await createAuthenticatedViewer({ email: 'nora.viewer@campus.example' })

      // POSITIVE CONTROL: the table refuses this viewer directly, so a 404
      // through the view below is the table's rule reaching the view, not a
      // server that refuses the viewer everything
      expect((await request.get('/api/tables/1/records')).status()).toBe(404)
      expect((await request.get('/api/tables/1/views/open_campaigns/records')).status()).toBe(200)

      // WHEN: the viewer asks for the unblocked view's definition and its rows
      const definition = await request.get('/api/tables/1/views/staff_view')
      const rows = await request.get('/api/tables/1/views/staff_view/records')

      // THEN: both answer 404, as the table itself does — a missing view block
      // inherits the table's read rule instead of opening the rows past it
      expect(definition.status()).toBe(404)
      expect(rows.status()).toBe(404)

      // AND: the catalogue refuses this viewer on the table's rule too
      expect((await request.get('/api/tables/1/views')).status()).toBe(404)
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly one test)
  // Generated from the 25 @spec tests above that are covered here; the
  // remaining ladder IDs ride the second rollup below.
  // Single-boot strategy: union all 20 happy-path tables/views into ONE Setup
  // step (with auth enabled).
  // ============================================================================
  test(
    'APP-TABLES-VIEWS-ACCESS-REGRESSION: developer reads views, view definitions and view records through the API',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      request,
      signOut,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      signIn,
    }) => {
      test.setTimeout(180_000)

      await test.step('Setup: boot server with unioned tables schema covering all happy-path steps', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              // API-LIST-001: 3 views (filtered/grouped/sorted)
              {
                id: 7,
                name: 'vf_list_001',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  {
                    id: 2,
                    name: 'status',
                    type: 'single-select',
                    options: ['active', 'completed', 'archived'],
                  },
                  {
                    id: 3,
                    name: 'priority',
                    type: 'single-select',
                    options: ['low', 'medium', 'high'],
                  },
                ],
                views: [
                  {
                    id: 'vf_list_001_filtered',
                    name: 'Filtered Tasks',
                    filters: {
                      and: [{ field: 'status', operator: 'equals', value: 'active' }],
                    },
                  },
                  {
                    id: 'vf_list_001_grouped',
                    name: 'Grouped Tasks',
                    groupBy: { field: 'status' },
                  },
                  {
                    id: 'vf_list_001_sorted',
                    name: 'Sorted Tasks',
                    fields: ['title', 'priority'],
                    sorts: [{ field: 'priority', direction: 'desc' }],
                  },
                ],
              },
              // API-LIST-002: no views
              {
                id: 8,
                name: 'vf_list_002',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'price', type: 'decimal' },
                ],
              },
              // API-LIST-003: 404 for missing table; placeholder table for auth/setup
              {
                id: 9,
                name: 'vf_list_003',
                fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
              },
              // API-LIST-004: 401 when not authenticated (table exists but no auth in step)
              {
                id: 10,
                name: 'vf_list_004',
                fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
              },
              // API-LIST-005: admin-only + public views
              {
                id: 11,
                name: 'vf_list_005',
                fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
                views: [
                  {
                    id: 'vf_list_005_admin',
                    name: 'Admin View',
                    permissions: { read: ['admin'] },
                  },
                  {
                    id: 'vf_list_005_public',
                    name: 'Public View',
                  },
                ],
              },
              // API-GET-001: basic view
              {
                id: 12,
                name: 'vf_get_001',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'status', type: 'single-line-text' },
                ],
                views: [
                  {
                    id: 'vf_get_001_basic',
                    name: 'Basic View',
                  },
                ],
              },
              // API-GET-002: nested AND filters
              {
                id: 13,
                name: 'vf_get_002',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  {
                    id: 2,
                    name: 'status',
                    type: 'single-select',
                    options: ['active', 'completed', 'archived'],
                  },
                  {
                    id: 3,
                    name: 'priority',
                    type: 'single-select',
                    options: ['low', 'medium', 'high'],
                  },
                ],
                views: [
                  {
                    id: 'vf_get_002_filtered',
                    name: 'High Priority Active',
                    filters: {
                      and: [
                        { field: 'status', operator: 'equals', value: 'active' },
                        { field: 'priority', operator: 'equals', value: 'high' },
                      ],
                    },
                  },
                ],
              },
              // API-GET-003: multi-field sorts
              {
                id: 14,
                name: 'vf_get_003',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'created_at', type: 'single-line-text' },
                  { id: 3, name: 'name', type: 'single-line-text' },
                ],
                views: [
                  {
                    id: 'vf_get_003_sorted',
                    name: 'Sorted View',
                    sorts: [
                      { field: 'created_at', direction: 'desc' },
                      { field: 'name', direction: 'asc' },
                    ],
                  },
                ],
              },
              // API-GET-004: fields + groupBy
              {
                id: 15,
                name: 'vf_get_004',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  {
                    id: 2,
                    name: 'status',
                    type: 'single-select',
                    options: ['active', 'completed'],
                  },
                  { id: 3, name: 'assignee', type: 'single-line-text' },
                ],
                views: [
                  {
                    id: 'vf_get_004_grouped',
                    name: 'Grouped View',
                    fields: ['title', 'status', 'assignee'],
                    groupBy: { field: 'status' },
                  },
                ],
              },
              // API-GET-005: isDefault flag (default + secondary views)
              {
                id: 16,
                name: 'vf_get_005',
                fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
                views: [
                  {
                    id: 'vf_get_005_default',
                    name: 'Default View',
                    isDefault: true,
                  },
                  {
                    id: 'vf_get_005_secondary',
                    name: 'Secondary View',
                  },
                ],
              },
              // API-GET-006: 404 for non-existent view
              {
                id: 17,
                name: 'vf_get_006',
                fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
                views: [
                  {
                    id: 'vf_get_006_existing',
                    name: 'Existing View',
                  },
                ],
              },
              // API-GET-007: 404 for non-existent table (placeholder for auth setup)
              {
                id: 18,
                name: 'vf_get_007',
                fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
              },
              // API-GET-008: 401 when not authenticated
              {
                id: 19,
                name: 'vf_get_008',
                fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
                views: [
                  {
                    id: 'vf_get_008_basic',
                    name: 'Basic View',
                  },
                ],
              },
              // API-RECORDS-001: filter records by status=active
              {
                id: 20,
                name: 'vf_rec_001',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  {
                    id: 2,
                    name: 'status',
                    type: 'single-select',
                    options: ['active', 'completed', 'archived'],
                  },
                  {
                    id: 3,
                    name: 'priority',
                    type: 'single-select',
                    options: ['low', 'medium', 'high'],
                  },
                ],
                views: [
                  {
                    id: 'vf_rec_001_active',
                    name: 'Active Tasks',
                    filters: {
                      and: [{ field: 'status', operator: 'equals', value: 'active' }],
                    },
                  },
                ],
              },
              // API-RECORDS-002: sort by price desc
              {
                id: 21,
                name: 'vf_rec_002',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'price', type: 'decimal' },
                ],
                views: [
                  {
                    id: 'vf_rec_002_by_price',
                    name: 'By Price',
                    sorts: [{ field: 'price', direction: 'desc' }],
                  },
                ],
              },
              // API-RECORDS-003: visible fields only (no phone)
              {
                id: 22,
                name: 'vf_rec_003',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'email', type: 'email' },
                  { id: 3, name: 'phone', type: 'phone-number' },
                ],
                views: [
                  {
                    id: 'vf_rec_003_contact_info',
                    name: 'Contact Info',
                    fields: ['name', 'email'],
                  },
                ],
              },
              // API-RECORDS-004: combined filters + sorts + fields
              {
                id: 23,
                name: 'vf_rec_004',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  {
                    id: 2,
                    name: 'status',
                    type: 'single-select',
                    options: ['active', 'completed', 'archived'],
                  },
                  {
                    id: 3,
                    name: 'priority',
                    type: 'single-select',
                    options: ['low', 'medium', 'high'],
                  },
                ],
                views: [
                  {
                    id: 'vf_rec_004_combined',
                    name: 'Combined View',
                    filters: {
                      and: [{ field: 'status', operator: 'equals', value: 'active' }],
                    },
                    sorts: [{ field: 'priority', direction: 'desc' }],
                    fields: ['title', 'priority'],
                  },
                ],
              },
              // API-RECORDS-005: admin-only view (viewer denied 403)
              {
                id: 24,
                name: 'vf_rec_005',
                fields: [{ id: 1, name: 'data', type: 'single-line-text' }],
                views: [
                  {
                    id: 'vf_rec_005_admin',
                    name: 'Admin View',
                    permissions: {
                      read: ['admin'],
                    },
                  },
                ],
              },
              // API-RECORDS-006: 404 for non-existent view (table exists, view does not)
              {
                id: 25,
                name: 'vf_rec_006',
                fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
              },
              // API-RECORDS-007: 401 when not authenticated
              {
                id: 26,
                name: 'vf_rec_007',
                fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
                views: [
                  {
                    id: 'vf_rec_007_basic',
                    name: 'Basic View',
                  },
                ],
              },
            ],
          },
          // Short rate-limit window so 24+ sequential sign-ups don't trip
          // the 20/window limit on sign-in/sign-up endpoints.
          { rateLimitWindowSeconds: 1 }
        )
      })

      await test.step('API-TABLES-VIEWS-LIST-001: Return all views with complete domain configurations', async () => {
        // GIVEN: A table with 3 views using different domain configurations
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'vf-list-001@example.com' })

        // WHEN: User requests list of views
        const response = await request.get('/api/tables/7/views', {})

        // THEN: All 3 views should be returned with complete configurations
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(Array.isArray(data)).toBe(true)
        expect(data).toHaveLength(3)

        // Validate each view has id and name
        for (const view of data) {
          expect(view).toHaveProperty('id')
          expect(view).toHaveProperty('name')
          expect(typeof view.id).toBe('string')
          expect(typeof view.name).toBe('string')
        }

        // Verify specific view configurations are present
        const filteredView = data.find((v: { id: string }) => v.id === 'vf_list_001_filtered')
        expect(filteredView).toBeDefined()
        expect(filteredView.name).toBe('Filtered Tasks')
        expect(filteredView).toHaveProperty('filters')

        const groupedView = data.find((v: { id: string }) => v.id === 'vf_list_001_grouped')
        expect(groupedView).toBeDefined()
        expect(groupedView.name).toBe('Grouped Tasks')
        expect(groupedView).toHaveProperty('groupBy')

        const sortedView = data.find((v: { id: string }) => v.id === 'vf_list_001_sorted')
        expect(sortedView).toBeDefined()
        expect(sortedView.name).toBe('Sorted Tasks')
        expect(sortedView).toHaveProperty('fields')
        expect(sortedView).toHaveProperty('sorts')
      })

      await test.step('API-TABLES-VIEWS-LIST-002: Return empty array when table has no views', async () => {
        // GIVEN: A table with fields but no views configured
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'vf-list-002@example.com' })

        // WHEN: User requests list of views
        const response = await request.get('/api/tables/8/views', {})

        // THEN: An empty array should be returned
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(Array.isArray(data)).toBe(true)
        expect(data).toHaveLength(0)
      })

      await test.step('API-TABLES-VIEWS-LIST-003: Return 404 when table does not exist', async () => {
        // GIVEN: Server running but non-existent table ID
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'vf-list-003@example.com' })

        // WHEN: User requests list of views for non-existent table
        const response = await request.get('/api/tables/9999/views', {})

        // THEN: 404 Not Found error should be returned
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-VIEWS-LIST-004: Return 401 when not authenticated', async () => {
        // GIVEN: Server running with auth enabled but NO authenticated user
        await signOut().catch(() => {})

        // WHEN: Unauthenticated user requests list of views
        const response = await request.get('/api/tables/10/views')

        // THEN: Response should be 401 Unauthorized
        expect(response.status()).toBe(401)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
      })

      await test.step('API-TABLES-VIEWS-LIST-005: Only return views the user has read permission for', async () => {
        // GIVEN: A table with 2 views — one admin-only, one unrestricted
        await signOut().catch(() => {})
        // Authenticate as member (not admin)
        await createAuthenticatedMember({ email: 'vf-list-005-member@example.com' })

        // WHEN: Member user requests list of views
        const response = await request.get('/api/tables/11/views', {})

        // THEN: Only the unrestricted view should be returned
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(Array.isArray(data)).toBe(true)
        expect(data).toHaveLength(1)
        expect(data[0].id).toBe('vf_list_005_public')
        expect(data[0].name).toBe('Public View')
      })

      await test.step('API-TABLES-VIEWS-GET-001: Return view with basic properties', async () => {
        // GIVEN: A table with a basic view
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'vf-get-001@example.com' })

        // WHEN: User requests specific view details
        const response = await request.get('/api/tables/12/views/vf_get_001_basic', {})

        // THEN: View should be returned with id and name
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('id')
        expect(data).toHaveProperty('name')
        expect(data.id).toBe('vf_get_001_basic')
        expect(data.name).toBe('Basic View')
      })

      await test.step('API-TABLES-VIEWS-GET-002: Return view with filters configuration', async () => {
        // GIVEN: A table with a view that has nested AND filters
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'vf-get-002@example.com' })

        // WHEN: User requests view with filters
        const response = await request.get('/api/tables/13/views/vf_get_002_filtered', {})

        // THEN: View should include filters configuration
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('id')
        expect(data).toHaveProperty('name')
        expect(data).toHaveProperty('filters')
        expect(data.id).toBe('vf_get_002_filtered')
        expect(data.name).toBe('High Priority Active')
        expect(data.filters).toHaveProperty('and')
        expect(Array.isArray(data.filters.and)).toBe(true)
        expect(data.filters.and).toHaveLength(2)
        expect(data.filters.and[0]).toEqual({
          field: 'status',
          operator: 'equals',
          value: 'active',
        })
        expect(data.filters.and[1]).toEqual({
          field: 'priority',
          operator: 'equals',
          value: 'high',
        })
      })

      await test.step('API-TABLES-VIEWS-GET-003: Return view with sorts configuration', async () => {
        // GIVEN: A table with a view that has multi-field sorts
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'vf-get-003@example.com' })

        // WHEN: User requests view with sorts
        const response = await request.get('/api/tables/14/views/vf_get_003_sorted', {})

        // THEN: View should include sorts configuration
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('id')
        expect(data).toHaveProperty('name')
        expect(data).toHaveProperty('sorts')
        expect(data.id).toBe('vf_get_003_sorted')
        expect(Array.isArray(data.sorts)).toBe(true)
        expect(data.sorts).toHaveLength(2)
        expect(data.sorts[0]).toEqual({ field: 'created_at', direction: 'desc' })
        expect(data.sorts[1]).toEqual({ field: 'name', direction: 'asc' })
      })

      await test.step('API-TABLES-VIEWS-GET-004: Return view with fields and groupBy', async () => {
        // GIVEN: A table with a view that has fields array and groupBy configuration
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'vf-get-004@example.com' })

        // WHEN: User requests view with fields and groupBy
        const response = await request.get('/api/tables/15/views/vf_get_004_grouped', {})

        // THEN: View should include fields array and groupBy configuration
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('id')
        expect(data).toHaveProperty('name')
        expect(data).toHaveProperty('fields')
        expect(data).toHaveProperty('groupBy')
        expect(data.id).toBe('vf_get_004_grouped')
        expect(Array.isArray(data.fields)).toBe(true)
        expect(data.fields).toHaveLength(3)
        expect(data.fields).toEqual(['title', 'status', 'assignee'])
        expect(data.groupBy).toEqual({ field: 'status' })
      })

      await test.step('API-TABLES-VIEWS-GET-005: Return view with isDefault flag', async () => {
        // GIVEN: A table with a default view and a non-default view
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'vf-get-005@example.com' })

        // WHEN: User requests the default view
        const defaultResponse = await request.get('/api/tables/16/views/vf_get_005_default', {})

        // THEN: isDefault should be true
        expect(defaultResponse.status()).toBe(200)

        const defaultData = await defaultResponse.json()
        expect(defaultData).toHaveProperty('id')
        expect(defaultData.id).toBe('vf_get_005_default')
        expect(defaultData).toHaveProperty('isDefault')
        expect(defaultData.isDefault).toBe(true)

        // WHEN: User requests the non-default view
        const secondaryResponse = await request.get('/api/tables/16/views/vf_get_005_secondary', {})

        // THEN: isDefault should be false or omitted
        expect(secondaryResponse.status()).toBe(200)

        const secondaryData = await secondaryResponse.json()
        expect(secondaryData).toHaveProperty('id')
        expect(secondaryData.id).toBe('vf_get_005_secondary')
        // isDefault should be false or not present
        if (secondaryData.isDefault !== undefined) {
          expect(secondaryData.isDefault).toBe(false)
        }
      })

      await test.step('API-TABLES-VIEWS-GET-006: Return 404 when view does not exist', async () => {
        // GIVEN: A table that exists but does not have the requested view
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'vf-get-006@example.com' })

        // WHEN: User requests a non-existent view
        const response = await request.get('/api/tables/17/views/non_existent', {})

        // THEN: 404 Not Found error should be returned
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-VIEWS-GET-007: Return 404 when table does not exist', async () => {
        // GIVEN: Server running but non-existent table ID
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'vf-get-007@example.com' })

        // WHEN: User requests view for non-existent table
        const response = await request.get('/api/tables/9999/views/some_view', {})

        // THEN: 404 Not Found error should be returned
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-VIEWS-GET-008: Return 401 when not authenticated', async () => {
        // GIVEN: Server running with auth enabled but NO authenticated user
        await signOut().catch(() => {})

        // WHEN: Unauthenticated user requests view details
        const response = await request.get('/api/tables/19/views/vf_get_008_basic')

        // THEN: Response should be 401 Unauthorized
        expect(response.status()).toBe(401)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
      })

      await test.step('API-TABLES-VIEW-RECORDS-001: Return records filtered by view filters', async () => {
        // GIVEN: A table with a view that filters by status='active'
        await executeQuery(`
          INSERT INTO vf_rec_001 (title, status, priority) VALUES
          ('Task 1', 'active', 'high'),
          ('Task 2', 'completed', 'medium'),
          ('Task 3', 'active', 'low'),
          ('Task 4', 'archived', 'high')
        `)

        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'vf-rec-001@example.com' })

        // WHEN: User requests records through the filtered view
        const response = await request.get('/api/tables/20/views/vf_rec_001_active/records', {})

        // THEN: Only active tasks should be returned
        expect(response.status()).toBe(200)

        const body = await response.json()
        expect(body.records).toHaveLength(2)
        expect(
          body.records.every((r: { fields: { status: string } }) => r.fields.status === 'active')
        ).toBe(true)

        const titles = body.records.map((r: { fields: { title: string } }) => r.fields.title).sort()
        expect(titles).toEqual(['Task 1', 'Task 3'])
      })

      await test.step('API-TABLES-VIEW-RECORDS-002: Return records sorted by view sorts', async () => {
        // GIVEN: A table with a view sorted by price descending
        await executeQuery(`
          INSERT INTO vf_rec_002 (name, price) VALUES
          ('Product A', 10.00),
          ('Product B', 50.00),
          ('Product C', 25.00)
        `)

        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'vf-rec-002@example.com' })

        // WHEN: User requests records through the sorted view
        const response = await request.get('/api/tables/21/views/vf_rec_002_by_price/records', {})

        // THEN: Records should be sorted by price descending
        expect(response.status()).toBe(200)

        const body = await response.json()
        expect(body.records).toHaveLength(3)

        const prices = body.records.map((r: { fields: { price: string } }) => r.fields.price)
        expect(prices).toEqual(['50.00', '25.00', '10.00'])
      })

      await test.step('API-TABLES-VIEW-RECORDS-003: Return only visible fields from view', async () => {
        // GIVEN: A table with a view that only shows name and email (hiding phone)
        await executeQuery(`
          INSERT INTO vf_rec_003 (name, email, phone) VALUES
          ('John Doe', 'john@example.com', '+1234567890')
        `)

        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'vf-rec-003@example.com' })

        // WHEN: User requests records through the field-limited view
        const response = await request.get(
          '/api/tables/22/views/vf_rec_003_contact_info/records',
          {}
        )

        // THEN: Only name and email should be returned (phone excluded)
        expect(response.status()).toBe(200)

        const body = await response.json()
        expect(body.records).toHaveLength(1)

        const record = body.records[0]
        expect(record.fields).toHaveProperty('name')
        expect(record.fields).toHaveProperty('email')
        expect(record.fields).not.toHaveProperty('phone')
      })

      await test.step('API-TABLES-VIEW-RECORDS-004: Apply combined filters, sorts, and fields', async () => {
        // GIVEN: A table with a view combining filters + sorts + fields
        await executeQuery(`
          INSERT INTO vf_rec_004 (title, status, priority) VALUES
          ('Task A', 'active', 'low'),
          ('Task B', 'completed', 'high'),
          ('Task C', 'active', 'high'),
          ('Task D', 'active', 'medium')
        `)

        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'vf-rec-004@example.com' })

        // WHEN: User requests records through the combined view
        const response = await request.get('/api/tables/23/views/vf_rec_004_combined/records', {})

        // THEN: Only active records, sorted by priority desc, with only title+priority fields
        expect(response.status()).toBe(200)

        const body = await response.json()
        // THEN: assertion — only active records (3 of 4)
        expect(body.records).toHaveLength(3)

        // THEN: assertion — sorted by priority descending (high, medium, low)
        const priorities = body.records.map(
          (r: { fields: { priority: string } }) => r.fields.priority
        )
        expect(priorities).toEqual(['high', 'medium', 'low'])

        // THEN: assertion — only title and priority fields visible
        for (const record of body.records) {
          expect(record.fields).toHaveProperty('title')
          expect(record.fields).toHaveProperty('priority')
          expect(record.fields).not.toHaveProperty('status')
        }

        // THEN: assertion — verify correct titles in order
        const titles = body.records.map((r: { fields: { title: string } }) => r.fields.title)
        expect(titles).toEqual(['Task C', 'Task D', 'Task A'])
      })

      await test.step('API-TABLES-VIEW-RECORDS-005: Return 404 when user lacks view read permission (S1)', async () => {
        // GIVEN: A table with a view restricted to admin role
        await signOut().catch(() => {})
        // Create a viewer user (non-admin)
        await createAuthenticatedViewer({ email: 'vf-rec-005-viewer@example.com' })

        // WHEN: Viewer user attempts to access admin-restricted view records
        const response = await request.get('/api/tables/24/views/vf_rec_005_admin/records', {})

        // THEN: 404 Not Found (S1: anti-enumeration — hides existence of restricted view)
        // S1: anti-enumeration
        expect(response.status()).toBe(404)

        const body = await response.json()
        expect(body.success).toBe(false)
        expect(body).toHaveProperty('message')
      })

      await test.step('API-TABLES-VIEW-RECORDS-006: Return 404 when view does not exist', async () => {
        // GIVEN: A table that exists but the view does not
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'vf-rec-006@example.com' })

        // WHEN: User requests records for non-existent view
        const response = await request.get('/api/tables/25/views/non_existent/records', {})

        // THEN: 404 Not Found
        expect(response.status()).toBe(404)

        const body = await response.json()
        expect(body.success).toBe(false)
        expect(body).toHaveProperty('message')
        expect(body).toHaveProperty('code')
        expect(body.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-VIEW-RECORDS-007: Return 401 when not authenticated', async () => {
        // GIVEN: Server running with auth enabled but NO authenticated user
        await signOut().catch(() => {})

        // WHEN: Unauthenticated user requests view records
        const response = await request.get('/api/tables/26/views/vf_rec_007_basic/records')

        // THEN: Response should be 401 Unauthorized
        expect(response.status()).toBe(401)

        const body = await response.json()
        expect(body.success).toBe(false)
        expect(body).toHaveProperty('message')
        expect(body).toHaveProperty('code')
      })

      // ── Story: APP-TABLES-VIEWS-ACCESS-REGRESSION-2 ──
      {
        await test.step('APP-TABLES-VIEWS-ACCESS-REGRESSION-2: the view read grant climbs every rung, with the admin override and the anonymous boundary intact', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'ladder',
                  fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
                  // Read by every signed-in role, the viewer included (see -VIEWS-LIST-006).
                  permissions: { read: 'authenticated' },
                  views: [
                    { id: 'everyone_view', name: 'Everyone View', permissions: { read: 'all' } },
                    {
                      id: 'signed_in_view',
                      name: 'Signed In View',
                      permissions: { read: 'authenticated' },
                    },
                    { id: 'member_view', name: 'Member View', permissions: { read: ['member'] } },
                    {
                      id: 'public_view',
                      name: 'Public View',
                      fields: ['title'],
                      permissions: { public: true },
                    },
                    { id: 'undeclared_view', name: 'Undeclared View', permissions: {} },
                    { id: 'no_block_view', name: 'No Block View' },
                  ],
                },
                {
                  id: 2,
                  name: 'member_gated',
                  fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
                  permissions: { read: ['member'] },
                  views: [{ id: 'gated_open_view', name: 'Gated Open View' }],
                },
                {
                  id: 3,
                  name: 'anon_open',
                  fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
                  permissions: { read: 'all' },
                  views: [{ id: 'anon_view', name: 'Anon View', permissions: { read: 'all' } }],
                },
                {
                  id: 4,
                  name: 'definition_guard',
                  fields: [{ id: 1, name: 'data', type: 'single-line-text' }],
                  // Read by every signed-in role, the viewer included (see -VIEWS-GET-009).
                  permissions: { read: 'authenticated' },
                  views: [
                    {
                      id: 'guarded_view',
                      name: 'Guarded View',
                      fields: ['data'],
                      permissions: { read: ['admin'] },
                    },
                    { id: 'ungarded_view', name: 'Ungated View', fields: ['data'] },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          // High explicit ids keep the identity sequences clear of later creates.
          await executeQuery("INSERT INTO ladder (id, title) VALUES (100, 'Seeded row')")
          await executeQuery("INSERT INTO anon_open (id, title) VALUES (100, 'Anon row')")
        })

        await test.step('API-TABLES-VIEWS-LIST-010: an anonymous caller is refused on every view route', async () => {
          // Positive control: the DEC-059 record carve-out IS live for this table.
          expect((await request.get('/api/tables/3/records')).status()).toBe(200)

          expect((await request.get('/api/tables/3/views')).status()).toBe(401)
          expect((await request.get('/api/tables/3/views/anon_view')).status()).toBe(401)
          expect((await request.get('/api/tables/3/views/anon_view/records')).status()).toBe(401)
        })

        await test.step("API-TABLES-VIEWS-LIST-006: `read: 'all'` and `'authenticated'` are listed for member and viewer", async () => {
          await createAuthenticatedMember({ email: 'member-rollup-views@example.com' })
          const memberRes = await request.get('/api/tables/1/views')
          expect(memberRes.status()).toBe(200)
          const memberIds = (await memberRes.json()).map((v: { id: string }) => v.id).sort()
          expect(memberIds).toEqual([
            'everyone_view',
            'member_view',
            'no_block_view',
            'public_view',
            'signed_in_view',
          ])

          await signOut()
          await createAuthenticatedViewer({ email: 'viewer-rollup-views@example.com' })
          const viewerRes = await request.get('/api/tables/1/views')
          expect(viewerRes.status()).toBe(200)
          const viewerIds = (await viewerRes.json()).map((v: { id: string }) => v.id).sort()
          expect(viewerIds).toEqual([
            'everyone_view',
            'no_block_view',
            'public_view',
            'signed_in_view',
          ])
        })

        await test.step('API-TABLES-VIEWS-LIST-009: `public: true` lists while a block declaring no read stays denied', async () => {
          // Still signed in as the viewer from the previous step.
          const response = await request.get('/api/tables/1/views')
          const ids = (await response.json()).map((v: { id: string }) => v.id)
          expect(ids).toContain('public_view')
          expect(ids).toContain('no_block_view')
          expect(ids).not.toContain('undeclared_view')
        })

        await test.step('API-TABLES-VIEW-RECORDS-008: the literal rungs serve records to a viewer, the role array does not', async () => {
          const everyoneRes = await request.get('/api/tables/1/views/everyone_view/records')
          expect(everyoneRes.status()).toBe(200)
          expect((await everyoneRes.json()).records).toHaveLength(1)

          const signedInRes = await request.get('/api/tables/1/views/signed_in_view/records')
          expect(signedInRes.status()).toBe(200)
          expect((await signedInRes.json()).records).toHaveLength(1)

          expect((await request.get('/api/tables/1/views/member_view/records')).status()).toBe(404)
        })

        await test.step('API-TABLES-VIEWS-GET-009: fetching a single view enforces the view read permission', async () => {
          // Still the viewer: the ungated definition is served, the admin-only one is not.
          const openRes = await request.get('/api/tables/4/views/ungarded_view')
          expect(openRes.status()).toBe(200)
          expect((await openRes.json()).id).toBe('ungarded_view')

          const guardedRes = await request.get('/api/tables/4/views/guarded_view')
          expect(guardedRes.status()).toBe(404)
          expect((await guardedRes.json()).code).toBe('NOT_FOUND')
        })

        await test.step('API-TABLES-VIEWS-LIST-007: an admin sees a view granted only to other roles', async () => {
          await signOut()
          await createAuthenticatedAdmin({ email: 'admin-rollup-views@example.com' })
          const response = await request.get('/api/tables/1/views')
          expect(response.status()).toBe(200)
          const ids = (await response.json()).map((v: { id: string }) => v.id)
          expect(ids).toContain('member_view')

          // And on the records path too.
          expect((await request.get('/api/tables/1/views/member_view/records')).status()).toBe(200)
        })

        await test.step('API-TABLES-VIEWS-LIST-008: an admin may list views on a table granted only to other roles', async () => {
          // Positive control: the records path already admits this admin.
          expect((await request.get('/api/tables/2/records')).status()).toBe(200)

          const response = await request.get('/api/tables/2/views')
          expect(response.status()).toBe(200)
          const ids = (await response.json()).map((v: { id: string }) => v.id)
          expect(ids).toEqual(['gated_open_view'])
        })
      }

      // ── Story: APP-TABLES-VIEWS-ACCESS-REGRESSION-3 ──
      {
        await test.step('APP-TABLES-VIEWS-ACCESS-REGRESSION-3: a visitor with no account reads one public view, its columns and rows only, and nothing else', async () => {
          await startServerWithSchema(publicCampaignsApp, { freshDatabase: true })
          await executeQuery(CAMPAIGN_ROWS)
        })

        await test.step('API-TABLES-VIEWS-GET-010: an anonymous caller reads the definition of a public view', async () => {
          const response = await request.get('/api/tables/1/views/open_campaigns')
          expect(response.status()).toBe(200)
          const view = await response.json()
          expect(view.fields).toEqual(['name', 'status', 'deadline'])
          expect(JSON.stringify(view)).not.toContain('budget')
        })

        await test.step('API-TABLES-VIEWS-GET-011: an anonymous caller gets the same 401 for a non-public view as for an unknown one', async () => {
          const readAll = await request.get('/api/tables/1/views/team_board')
          const unknown = await request.get('/api/tables/1/views/no_such_view')
          expect(readAll.status()).toBe(401)
          expect(unknown.status()).toBe(401)
          expect(await readAll.json()).toEqual(await unknown.json())
        })

        await test.step('API-TABLES-VIEW-RECORDS-009: an anonymous caller lists a public view and receives only its fields', async () => {
          const response = await request.get('/api/tables/1/views/open_campaigns/records')
          expect(response.status()).toBe(200)
          const body = await response.json()
          expect(campaignNames(body.records)).toEqual([
            'Spring Open Day',
            'Autumn Fair',
            'Winter Gala',
          ])
          for (const record of body.records as readonly CampaignRow[]) {
            expect(Object.keys(record.fields).sort()).toEqual(['deadline', 'name', 'status'])
          }
          expect((await request.get('/api/tables/1/records')).status()).toBe(401)
        })

        await test.step('API-TABLES-VIEW-RECORDS-010: a public view drops a requested field outside its fields list', async () => {
          const response = await request.get(
            '/api/tables/1/views/open_campaigns/records?fields=name,owner_email'
          )
          const body = await response.json()
          for (const record of body.records as readonly CampaignRow[]) {
            expect(Object.keys(record.fields)).toEqual(['name'])
          }
        })

        await test.step('API-TABLES-VIEW-RECORDS-011: a caller filter narrows the rows of a public view but cannot un-apply the filter of the view', async () => {
          const filter = JSON.stringify({
            and: [{ field: 'name', operator: 'contains', value: 'Spring' }],
          })
          const response = await request.get(
            `/api/tables/1/views/open_campaigns/records?filter=${encodeURIComponent(filter)}`
          )
          expect(campaignNames((await response.json()).records)).toEqual(['Spring Open Day'])
        })

        await test.step('API-TABLES-VIEW-RECORDS-013: a public view pages its rows and reports the total', async () => {
          const response = await request.get(
            '/api/tables/1/views/open_campaigns/records?limit=2&page=2'
          )
          const body = await response.json()
          expect(campaignNames(body.records)).toEqual(['Winter Gala'])
          expect(body.pagination.total).toBe(3)
        })

        await test.step('API-TABLES-VIEW-RECORDS-014: writes stay 401 for the anonymous caller a public view admits', async () => {
          const created = await request.post('/api/tables/1/records', {
            data: { name: 'Rogue campaign', status: 'planned' },
          })
          expect(created.status()).toBe(401)
          expect((await request.delete('/api/tables/1/records/1')).status()).toBe(401)
        })

        await test.step('API-TABLES-VIEWS-LIST-011: an anonymous caller is refused the view catalogue even when a public view exists', async () => {
          expect((await request.get('/api/tables/1/views')).status()).toBe(401)
        })

        // Last: it soft-deletes a row the steps above count.
        await test.step('API-TABLES-VIEW-RECORDS-012: a public view ignores a request for deleted records', async () => {
          await executeQuery("UPDATE campaigns SET deleted_at = NOW() WHERE name = 'Autumn Fair'")
          const response = await request.get(
            '/api/tables/1/views/open_campaigns/records?deleted=true'
          )
          expect(response.status()).toBe(200)
          expect(campaignNames((await response.json()).records)).toEqual([
            'Spring Open Day',
            'Winter Gala',
          ])
        })
      }

      // ── Story: APP-TABLES-VIEWS-ACCESS-REGRESSION-4 ──
      {
        const listed = async (view: string) =>
          (
            (await (await request.get(`/api/tables/1/views/${view}/records`)).json()) as {
              records: ReadonlyArray<{ fields: { priority: string } }>
            }
          ).records.map((record) => record.fields.priority)
        for (const databaseEngine of ['sqlite', 'postgres'] as const) {
          await test.step('APP-TABLES-VIEWS-ACCESS-REGRESSION-4: a team lead sorts tasks by a priority list whose labels hold quotes and dashes, on either engine — API-TABLES-VIEW-RECORDS-015: the view follows the declared option order, both ways', async () => {
            await startServerWithSchema(
              {
                ...labelledOptionsApp,
                tables: [...craftedOptionsApp.tables, ...labelledOptionsApp.tables],
              },
              { freshDatabase: true, databaseEngine }
            )
            await createAuthenticatedUser({ email: `lead-${databaseEngine}@example.com` })
            for (const option of [...craftedOptions].toReversed()) {
              await executeQuery(
                databaseEngine === 'sqlite'
                  ? 'INSERT INTO tasks (title, priority) VALUES (?, ?)'
                  : 'INSERT INTO tasks (title, priority) VALUES ($1, $2)',
                [option, option]
              )
            }
            expect(await listed('by_priority'), databaseEngine).toEqual([...craftedOptions])
            expect(await listed('by_priority_desc'), databaseEngine).toEqual(
              [...craftedOptions].toReversed()
            )
          })

          await test.step('API-TABLES-VIEW-RECORDS-026: stages written with a label list in the declared order, a deal with no stage last', async () => {
            await expectLabelledStagesInOrder(databaseEngine, { request, executeQuery })
          })
        }
      }

      // ── Story: APP-TABLES-VIEWS-ACCESS-REGRESSION-5 ──
      {
        await test.step('APP-TABLES-VIEWS-ACCESS-REGRESSION-5: a member opens the claims views and reads no field kept from him, in the list or in a single view', async () => {
          await startServerWithSchema(claimsReviewViewsApp, { freshDatabase: true })
          await fileReviewClaims(request, createAuthenticatedAdmin)
          await createAuthenticatedMember({ email: 'theo@claims.example' })
        })

        await test.step('API-TABLES-VIEWS-LIST-012: both views are listed, neither names the audit note', async () => {
          const response = await request.get('/api/tables/1/views')
          const text = await response.text()
          expect((JSON.parse(text) as readonly ViewDefinition[]).map((view) => view.id)).toEqual([
            'triage',
            'flagged',
          ])
          expect(text).not.toContain('audit_note')
        })

        await test.step('API-TABLES-VIEWS-GET-013: the triage definition keeps what he may read', async () => {
          const triage = (await (
            await request.get('/api/tables/1/views/triage')
          ).json()) as ViewDefinition
          expect(triage.fields).toEqual(['description', 'amount'])
          expect(triage.sorts).toEqual([{ field: 'amount', direction: 'asc' }])
        })
      }

      // ── Story: APP-TABLES-VIEWS-ACCESS-REGRESSION-6 ──
      {
        await test.step('APP-TABLES-VIEWS-ACCESS-REGRESSION-6: a member reads the payroll view granted to her and a visitor reads the public roster, on a table neither may read', async () => {
          await startServerWithSchema(payrollViewsApp, { freshDatabase: true })
          await executeQuery(PAYROLL_ROWS)
        })

        await test.step('API-TABLES-VIEW-RECORDS-017: the public roster serves a visitor, the granted view serves a member', async () => {
          const roster = await request.get('/api/tables/salaries/views/team_roster/records')
          expect(roster.status()).toBe(200)
          expect(((await roster.json()) as { records: CampaignRow[] }).records).toHaveLength(2)
          await createAuthenticatedMember({ email: 'maya@payroll.example' })
          const bands = await request.get('/api/tables/salaries/views/pay_bands/records')
          expect(bands.status()).toBe(200)
          expect(await bands.text()).not.toContain('999999')
        })
      }

      // ── Story: APP-TABLES-VIEWS-ACCESS-REGRESSION-7 ──
      {
        await test.step('APP-TABLES-VIEWS-ACCESS-REGRESSION-7: a view opened by its own grant serves the roles it names, minus hidden fields and hidden rows', async () => {
          await startServerWithSchema(staffDirectoryApp, { freshDatabase: true })
          await executeQuery(STAFF_ROWS)
          await createAuthenticatedMember({ email: 'maya@staff.example' })
        })

        await test.step('API-TABLES-VIEW-RECORDS-018: the signed-in view answers a role its table refuses', async () => {
          expect(
            (await request.get('/api/tables/staff/views/signed_in_directory/records')).status()
          ).toBe(200)
        })

        const rows = await request.get('/api/tables/staff/views/member_directory/records')
        const { records } = (await rows.json()) as { records: CampaignRow[] }

        await test.step('API-TABLES-VIEW-RECORDS-019: no salary reaches her', async () => {
          expect(JSON.stringify(records)).not.toContain('92500')
        })

        await test.step('API-TABLES-VIEW-RECORDS-020: the draft stays hidden', async () => {
          expect(records.map((r) => r.fields.full_name)).toEqual(['Léa Martin', 'Hugo Bernard'])
        })
      }

      // ── Story: APP-TABLES-VIEWS-ACCESS-REGRESSION-8 ──
      {
        await test.step('APP-TABLES-VIEWS-ACCESS-REGRESSION-8: a finance member opens the finance review a group grant opens to her, and a marketer does not', async () => {
          await startServerWithSchema(expenseReviewViewsApp, { freshDatabase: true })
          await executeQuery(EXPENSE_ROWS)
          await createAuthenticatedAdmin({
            email: 'controller@expenses.example',
            password: 'Admin123!',
          })
          const { user: fatou } = await createAuthenticatedMember({
            email: 'fatou@expenses.example',
            password: 'Pass123!',
          })
          const { user: marc } = await createAuthenticatedMember({
            email: 'marc@expenses.example',
            password: 'Pass123!',
          })
          await signIn({ email: 'controller@expenses.example', password: 'Admin123!' })
          const { teams } = (await (
            await request.get('/api/auth/organization/list-teams')
          ).json()) as {
            teams: Array<{ id: string; name: string }>
          }
          for (const [group, userId] of [
            ['finance', fatou.id],
            ['marketing', marc.id],
          ] as const) {
            await request.post('/api/auth/organization/add-team-member', {
              data: { teamId: teams.find((team) => team.name === group)?.id, userId },
            })
          }
        })

        await test.step('API-TABLES-VIEW-RECORDS-021: the group grant admits its members, and only them', async () => {
          await signIn({ email: 'fatou@expenses.example', password: 'Pass123!' })
          const listed = (await (
            await request.get('/api/tables/expenses/views')
          ).json()) as ViewDefinition[]
          expect(listed.map((view) => view.id)).toContain('finance_review')
          const rows = await request.get('/api/tables/expenses/views/finance_review/records')
          expect(rows.status()).toBe(200)
          expect(((await rows.json()) as { records: unknown[] }).records).toHaveLength(2)

          await signIn({ email: 'marc@expenses.example', password: 'Pass123!' })
          expect(
            (await request.get('/api/tables/expenses/views/finance_review/records')).status()
          ).toBe(404)
        })
      }

      // ── Story: APP-TABLES-VIEWS-ACCESS-REGRESSION-9 ──
      {
        await test.step('APP-TABLES-VIEWS-ACCESS-REGRESSION-9: a member gets nothing of the payroll register through a view that declares no grant', async () => {
          await startServerWithSchema(payrollViewsApp, { freshDatabase: true })
          await executeQuery(PAYROLL_ROWS)
          await createAuthenticatedMember({ email: 'maya@payroll.example' })
        })

        await test.step('API-TABLES-VIEW-RECORDS-016: the ungranted view answers her the missing view 404', async () => {
          expect((await request.get('/api/tables/salaries/views/pay_bands/records')).status()).toBe(
            200
          )
          expect((await request.get('/api/tables/salaries/views/all_salaries')).status()).toBe(404)
          const rows = await request.get('/api/tables/salaries/views/all_salaries/records')
          expect(rows.status()).toBe(404)
          expect(await rows.text()).not.toContain('999999')
        })
      }

      // ── Story: APP-TABLES-VIEWS-ACCESS-REGRESSION-10 ──
      {
        await test.step('APP-TABLES-VIEWS-ACCESS-REGRESSION-10: a viewer the campaign table refuses is refused its ungranted view and still reads the public one', async () => {
          await startServerWithSchema(publicCampaignsApp, { freshDatabase: true })
          await executeQuery(CAMPAIGN_ROWS)
          await createAuthenticatedViewer({ email: 'nora.viewer@campus.example' })
        })

        await test.step('API-TABLES-VIEWS-GET-012: the ungranted view inherits the table refusal', async () => {
          expect((await request.get('/api/tables/1/views/open_campaigns/records')).status()).toBe(
            200
          )
          expect((await request.get('/api/tables/1/views/staff_view')).status()).toBe(404)
          expect((await request.get('/api/tables/1/views/staff_view/records')).status()).toBe(404)
        })
      }

      // ── Story: APP-TABLES-VIEWS-ACCESS-REGRESSION-11 ──
      {
        await test.step('APP-TABLES-VIEWS-ACCESS-REGRESSION-11: a member lists the views of exactly the project-office tables whose records she reads', async () => {
          await startServerWithSchema(projectOfficeViewsApp, { freshDatabase: true })
          await createAuthenticatedMember({ email: 'paula@office.example' })
        })

        await test.step('API-TABLES-VIEWS-LIST-013: the view list answers her as the records do', async () => {
          for (const [table, status] of [
            ['projects', 200],
            ['milestones', 200],
            ['budgets', 404],
            ['drafts', 404],
          ] as const) {
            expect((await request.get(`/api/tables/${table}/views`)).status(), table).toBe(status)
          }
        })

        await test.step('API-TABLES-VIEWS-LIST-014: a view definition and its table name a looked-up field to whom its value is served', async () => {
          await expectDefinitionsToNameWhatIsServed(
            { request, startServerWithSchema, createAuthenticatedAdmin, createAuthenticatedMember },
            'sqlite'
          )
        })
      }
    }
  )

  // A view sorted by a single-select orders its rows by the options' declared
  // order, through a `CASE` built from the option values
  // (`buildSingleSelectCaseExpression`). Each value is bound, as every runtime value is (DEC-247
  // point 9): an option holding an apostrophe, a `--` or a backslash is only an option, and every
  // row sorts where its option is declared, on both engines.
  const craftedOptions = [
    'Low',
    "Owner's pick",
    "x' THEN 0 END, (SELECT 1) --",
    "C:\\' OR 1=1 --",
    'High',
  ] as const

  const craftedOptionsApp = {
    name: 'test-app',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    tables: [
      {
        id: 1,
        name: 'tasks',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const },
          { id: 2, name: 'priority', type: 'single-select' as const, options: [...craftedOptions] },
        ],
        views: [
          {
            id: 'by_priority',
            name: 'By priority',
            sorts: [{ field: 'priority', direction: 'asc' as const }],
          },
          {
            id: 'by_priority_desc',
            name: 'By priority, highest first',
            sorts: [{ field: 'priority', direction: 'desc' as const }],
          },
        ],
      },
    ],
  }

  test(
    'API-TABLES-VIEW-RECORDS-015: a view sorted by a single-select orders rows by the declared options, whatever characters an option holds, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      for (const databaseEngine of ['sqlite', 'postgres'] as const) {
        // GIVEN: one task per option, inserted in an order unlike the declared one
        await startServerWithSchema(craftedOptionsApp, { databaseEngine })
        for (const [index, option] of [...craftedOptions].toReversed().entries()) {
          await executeQuery(
            databaseEngine === 'sqlite'
              ? 'INSERT INTO tasks (title, priority) VALUES (?, ?)'
              : 'INSERT INTO tasks (title, priority) VALUES ($1, $2)',
            [`Task ${index + 1}`, option]
          )
        }
        await createAuthenticatedUser({ email: `lead-${databaseEngine}@example.com` })

        /** The priorities a view lists, in its order. */
        const prioritiesIn = async (view: string): Promise<readonly string[]> => {
          const response = await request.get(`/api/tables/1/views/${view}/records`)
          expect(response.status(), `${view} (${databaseEngine})`).toBe(200)
          const body = (await response.json()) as {
            records: ReadonlyArray<{ fields: { priority: string } }>
          }
          return body.records.map((record) => record.fields.priority)
        }

        // WHEN/THEN: the view lists every task, in the declared option order —
        // no option changed the statement, and none was dropped
        expect(await prioritiesIn('by_priority'), databaseEngine).toEqual([...craftedOptions])

        // AND: the descending view is the exact reverse
        expect(await prioritiesIn('by_priority_desc'), databaseEngine).toEqual(
          [...craftedOptions].toReversed()
        )
      }
    }
  )

  // An option may be written with a label (`{ value, label }`), which is how an
  // app in two languages writes every one of its choices. The `CASE` that
  // `buildSingleSelectCaseExpression` binds compares the stored VALUE: bound
  // whole, the option is an object where the database expects a text, and every
  // list sorted by such a field fails, by the view's own sort or the reader's.
  const labelledStages = ['prospect', 'quoted', 'won', 'lost'] as const

  const labelledOptionsApp = {
    name: 'garden-studio',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    languages: {
      default: 'en',
      supported: [
        { code: 'en', locale: 'en-GB', label: 'English' },
        { code: 'fr', locale: 'fr-FR', label: 'Français' },
      ],
      translations: {
        en: { 'stage.won': 'Won' },
        fr: { 'stage.won': 'Gagnée' },
      },
    },
    tables: [
      {
        id: 2,
        name: 'deals',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const },
          {
            id: 2,
            name: 'stage',
            type: 'single-select' as const,
            options: [
              { value: 'prospect', label: 'New prospect', color: '#64748B' },
              { value: 'quoted', label: 'Quote sent' },
              { value: 'won', label: '$t:stage.won' },
              'lost',
            ],
          },
        ],
        views: [
          { id: 'all_deals', name: 'All deals' },
          {
            id: 'by_stage',
            name: 'By stage',
            sorts: [{ field: 'stage', direction: 'asc' as const }],
          },
        ],
      },
    ],
  }

  /**
   * One deal per stage, entered in an order unlike the declared one, and one
   * with no stage yet; then the four ways a reader meets the sort.
   */
  const expectLabelledStagesInOrder = async (
    databaseEngine: 'sqlite' | 'postgres',
    {
      request,
      executeQuery,
    }: {
      readonly request: APIRequestContext
      readonly executeQuery: ServerFixtures['executeQuery']
    }
  ): Promise<void> => {
    await executeQuery(
      "INSERT INTO deals (title, stage) VALUES ('Rooftop garden', 'won'), " +
        "('School yard', 'lost'), ('Hotel patio', NULL), ('Town square', 'quoted'), " +
        "('Vineyard path', 'prospect')"
    )
    const stagesOf = async (path: string): Promise<readonly (string | null)[]> => {
      const response = await request.get(`/api/tables/deals/views/${path}`)
      expect(response.status(), `${path} (${databaseEngine})`).toBe(200)
      const body = (await response.json()) as {
        records: ReadonlyArray<{ fields: { stage?: string | null } }>
      }
      return body.records.map((record) => record.fields.stage ?? null)
    }
    // The control: the view itself answers, unsorted, with all five deals.
    expect(await stagesOf('all_deals/records')).toHaveLength(5)
    // The view's own sort, then the reader's, both ways: the declared order,
    // and the deal with no stage last whichever way it is sorted.
    expect(await stagesOf('by_stage/records')).toEqual([...labelledStages, null])
    expect(await stagesOf('all_deals/records?sort=stage:asc')).toEqual([...labelledStages, null])
    expect(await stagesOf('all_deals/records?sort=stage:desc')).toEqual([
      ...labelledStages.toReversed(),
      null,
    ])
  }

  test(
    'API-TABLES-VIEW-RECORDS-026: a list read through a view sorts by a single-select whose options carry labels, in the declared order, a record with no value last, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      for (const databaseEngine of ['sqlite', 'postgres'] as const) {
        // GIVEN: deals whose stages are options written with a label, one of them translated
        await startServerWithSchema(labelledOptionsApp, { databaseEngine })
        await createAuthenticatedUser({ email: `ines-${databaseEngine}@garden.example` })

        // WHEN: the list is read through a view, sorted by the view or by the reader
        // THEN: every deal is listed, in the options' declared order
        await expectLabelledStagesInOrder(databaseEngine, { request, executeQuery })
      }
    }
  )
})

// ============================================================================
// A view definition names only what its reader may read
// (API-TABLES-VIEWS-LIST-012, API-TABLES-VIEWS-GET-013)
//
// DEC-255: a definition carries only the fields, filter conditions and sorts its reader may read; a
// view resting only on hidden fields is still listed.
// ============================================================================

/**
 * An expense-claims desk: every signed-in role reads the claims, only an admin
 * reads the audit note. `triage` mixes a readable condition and sort with ones
 * on the audit note; `flagged` filters and sorts on the audit note alone.
 */
const claimsReviewViewsApp = {
  name: 'claims-review-views',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'claims',
      fields: [
        { id: 1, name: 'description', type: 'single-line-text' as const },
        { id: 2, name: 'audit_note', type: 'long-text' as const },
        { id: 3, name: 'amount', type: 'decimal' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        fields: [{ field: 'audit_note', read: ['admin'], write: ['admin'] }],
      },
      views: [
        {
          id: 'triage',
          name: 'Triage',
          fields: ['description', 'audit_note', 'amount'],
          filters: {
            and: [
              { field: 'amount', operator: 'greaterThan', value: 50 },
              { field: 'audit_note', operator: 'contains', value: 'dinner' },
            ],
          },
          sorts: [
            { field: 'audit_note', direction: 'desc' as const },
            { field: 'amount', direction: 'asc' as const },
          ],
          permissions: { read: 'authenticated' as const },
        },
        {
          id: 'flagged',
          name: 'Flagged',
          fields: ['description', 'audit_note'],
          filters: { and: [{ field: 'audit_note', operator: 'contains', value: 'dinner' }] },
          sorts: [{ field: 'audit_note', direction: 'asc' as const }],
          permissions: { read: 'authenticated' as const },
        },
      ],
    },
  ],
}

/** A view definition as the views API returns it. */
interface ViewDefinition {
  readonly id: string
  readonly fields?: readonly string[]
  readonly filters?: { readonly and?: ReadonlyArray<{ readonly field: string }> }
  readonly sorts?: ReadonlyArray<{ readonly field: string; readonly direction: string }>
}

/** Inès, an admin, files two claims; returns once they are stored. */
const fileReviewClaims = async (
  request: {
    post: (url: string, options: { data: unknown }) => Promise<{ status: () => number }>
  },
  createAuthenticatedAdmin: (data?: { email?: string }) => Promise<unknown>
) => {
  await createAuthenticatedAdmin({ email: 'ines@claims.example' })
  const claims = await request.post('/api/tables/claims/records/batch', {
    data: {
      records: [
        {
          fields: {
            description: 'Client dinner in Lyon',
            audit_note: 'Second dinner this month',
            amount: 84.5,
          },
        },
        { fields: { description: 'Train to Brussels', audit_note: 'Fine', amount: 120 } },
      ],
    },
  })
  expect(claims.status()).toBe(201)
}

test.describe('US-TABLES-VIEWS-API-ACCESS: a view definition names only what its reader may read', () => {
  test(
    'API-TABLES-VIEWS-LIST-012: the view list gives each view with the fields, filters and sorts its reader may read, and still lists a view resting only on hidden fields',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a claims desk whose audit note only an admin reads, and two
      // views that name it
      await startServerWithSchema(claimsReviewViewsApp)
      await fileReviewClaims(request, createAuthenticatedAdmin)

      // WHEN (control): Inès, an admin, lists the views
      const adminList = await request.get('/api/tables/1/views')

      // THEN: she reads each definition as written
      expect(adminList.status()).toBe(200)
      const adminViews = (await adminList.json()) as readonly ViewDefinition[]
      expect(adminViews.find((view) => view.id === 'triage')?.fields).toEqual([
        'description',
        'audit_note',
        'amount',
      ])

      // WHEN: Théo, a member, lists the same views
      await createAuthenticatedMember({ email: 'theo@claims.example' })
      const memberList = await request.get('/api/tables/1/views')
      expect(memberList.status()).toBe(200)
      const memberText = await memberList.text()
      const memberViews = JSON.parse(memberText) as readonly ViewDefinition[]

      // THEN: both views are listed
      expect(memberViews.map((view) => view.id)).toEqual(['triage', 'flagged'])

      // AND: triage keeps only the column, the condition and the sort he may read
      const triage = memberViews.find((view) => view.id === 'triage')
      expect(triage?.fields).toEqual(['description', 'amount'])
      expect(triage?.filters?.and).toEqual([
        { field: 'amount', operator: 'greaterThan', value: 50 },
      ])
      expect(triage?.sorts).toEqual([{ field: 'amount', direction: 'asc' }])

      // AND: flagged, which rests on the audit note alone, lists only the description
      const flagged = memberViews.find((view) => view.id === 'flagged')
      expect(flagged?.fields).toEqual(['description'])

      // AND: the answer never names the audit note, nor the value filtered on it
      expect(memberText).not.toContain('audit_note')
      expect(memberText).not.toContain('dinner')

      // AND (control): flagged's records answer as the records API's masks do —
      // the view's own filter still applies, the audit note is not served
      const flaggedRecords = await request.get('/api/tables/1/views/flagged/records')
      expect(flaggedRecords.status()).toBe(200)
      const { records } = (await flaggedRecords.json()) as {
        records: ReadonlyArray<{ fields: Readonly<Record<string, unknown>> }>
      }
      expect(records.map((record) => record.fields)).toEqual([
        { description: 'Client dinner in Lyon' },
      ])
    }
  )

  test(
    'API-TABLES-VIEWS-GET-013: a single view definition gives the fields, filters and sorts its reader may read, never a hidden field name or a value filtered on it',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the same claims desk, read by Théo, a member
      await startServerWithSchema(claimsReviewViewsApp)
      await fileReviewClaims(request, createAuthenticatedAdmin)
      await createAuthenticatedMember({ email: 'theo@claims.example' })

      // WHEN: he reads the triage view's definition
      const triageResponse = await request.get('/api/tables/1/views/triage')

      // THEN: it answers with the column, the condition and the sort he may read
      expect(triageResponse.status()).toBe(200)
      const triageText = await triageResponse.text()
      const triage = JSON.parse(triageText) as ViewDefinition
      expect(triage.fields).toEqual(['description', 'amount'])
      expect(triage.filters?.and).toEqual([{ field: 'amount', operator: 'greaterThan', value: 50 }])
      expect(triage.sorts).toEqual([{ field: 'amount', direction: 'asc' }])
      expect(triageText).not.toContain('audit_note')
      expect(triageText).not.toContain('dinner')

      // WHEN: he reads the flagged view, which rests on the audit note alone
      const flaggedResponse = await request.get('/api/tables/1/views/flagged')

      // THEN: it still answers, naming only the description
      expect(flaggedResponse.status()).toBe(200)
      const flaggedText = await flaggedResponse.text()
      expect((JSON.parse(flaggedText) as ViewDefinition).fields).toEqual(['description'])
      expect(flaggedText).not.toContain('audit_note')
      expect(flaggedText).not.toContain('dinner')
    }
  )
})

/**
 * A payroll register only an admin may read (`read: ['admin']`), with three
 * views over it: `all_salaries` declares no permissions block, `pay_bands`
 * grants members by its own `read`, and `team_roster` is public. Two of the
 * rows name a person and a pay a member must never read through the table.
 */
const payrollViewsApp = {
  name: 'payroll-register',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'salaries',
      fields: [
        { id: 1, name: 'who', type: 'single-line-text' as const },
        { id: 2, name: 'pay', type: 'integer' as const },
      ],
      permissions: {
        read: ['admin'] as readonly string[],
        create: ['admin'] as readonly string[],
        update: ['admin'] as readonly string[],
        delete: ['admin'] as readonly string[],
      },
      views: [
        { id: 'all_salaries', name: 'All salaries' },
        {
          id: 'pay_bands',
          name: 'Pay bands',
          fields: ['who'],
          permissions: { read: ['member'] as readonly string[] },
        },
        {
          id: 'team_roster',
          name: 'Team roster',
          fields: ['who'],
          permissions: { public: true as const },
        },
      ],
    },
  ],
} as const

const PAYROLL_ROWS = `
  INSERT INTO salaries (id, who, pay) VALUES
  (100, 'CEO', 999999),
  (101, 'Office manager', 41000)
`

test.describe('US-TABLES-VIEWS-API-ACCESS: a view inherits the table read gate', () => {
  // The member-on-an-admin-only-table twin of API-TABLES-VIEWS-GET-012 (a
  // viewer). 017 is the guard: a view's own grant is checked instead.
  test(
    'API-TABLES-VIEW-RECORDS-016: a view with no permissions block answers a member the table refuses with the same 404 as a missing view, on its definition and its rows',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the payroll register, readable by admins only, and Maya, a member
      await startServerWithSchema(payrollViewsApp)
      await executeQuery(PAYROLL_ROWS)
      await createAuthenticatedMember({ email: 'maya@payroll.example' })

      // POSITIVE CONTROL: the table itself refuses her, and a view she is
      // granted by name still answers her — so a 404 below is the table's
      // rule reaching the unblocked view, not a server refusing her everything
      expect((await request.get('/api/tables/salaries/records')).status()).toBe(404)
      expect((await request.get('/api/tables/salaries/views/pay_bands/records')).status()).toBe(200)
      const missingDefinition = await request.get('/api/tables/salaries/views/no_such_view')
      const missingRows = await request.get('/api/tables/salaries/views/no_such_view/records')
      expect(missingDefinition.status()).toBe(404)
      expect(missingRows.status()).toBe(404)

      // WHEN: she asks for the definition and the rows of the view that declares no grant
      const definition = await request.get('/api/tables/salaries/views/all_salaries')
      const rows = await request.get('/api/tables/salaries/views/all_salaries/records')

      // THEN: both answer exactly as a view that does not exist does
      expect(definition.status()).toBe(404)
      expect(await definition.json()).toEqual(await missingDefinition.json())
      expect(rows.status()).toBe(404)
      expect(await rows.json()).toEqual(await missingRows.json())

      // AND: no row of the register reached her
      const rowsText = await rows.text()
      expect(rowsText).not.toContain('CEO')
      expect(rowsText).not.toContain('999999')
    }
  )

  test(
    'API-TABLES-VIEW-RECORDS-017: a view whose own read grant names a role the table refuses still serves that role, and a public view still serves a visitor',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the payroll register, readable by admins only
      await startServerWithSchema(payrollViewsApp)
      await executeQuery(PAYROLL_ROWS)

      // WHEN: a visitor with no account reads the public roster
      const publicDefinition = await request.get('/api/tables/salaries/views/team_roster')
      const publicRows = await request.get('/api/tables/salaries/views/team_roster/records')

      // THEN: both answer, the rows carrying only the roster's column
      expect(publicDefinition.status()).toBe(200)
      expect(publicRows.status()).toBe(200)
      const roster = (await publicRows.json()) as { records: CampaignRow[] }
      expect(roster.records.map((r) => r.fields)).toEqual([
        { who: 'CEO' },
        { who: 'Office manager' },
      ])

      // WHEN: Maya, a member the table refuses, reads the view granted to members
      await createAuthenticatedMember({ email: 'maya@payroll.example' })
      expect((await request.get('/api/tables/salaries/records')).status()).toBe(404)
      const grantedDefinition = await request.get('/api/tables/salaries/views/pay_bands')
      const grantedRows = await request.get('/api/tables/salaries/views/pay_bands/records')

      // THEN: the view's own grant is checked instead of the table's, and
      // she reads the names it lists, never a pay
      expect(grantedDefinition.status()).toBe(200)
      expect(((await grantedDefinition.json()) as ViewDefinition).fields).toEqual(['who'])
      expect(grantedRows.status()).toBe(200)
      const bands = (await grantedRows.json()) as { records: CampaignRow[] }
      expect(bands.records.map((r) => r.fields)).toEqual([
        { who: 'CEO' },
        { who: 'Office manager' },
      ])
    }
  )
})

/**
 * A staff directory only an admin may read, whose `salary` column only an
 * admin may read either, and whose drafts — people not yet hired — a
 * row-level rule hides from everyone else. Its views open it by their own
 * grant: `signed_in_directory` to every signed-in role, `member_directory`
 * to members; neither lists its columns, so each would serve every column
 * the reader's grants leave.
 */
const staffDirectoryApp = {
  name: 'staff-directory',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'staff',
      fields: [
        { id: 1, name: 'full_name', type: 'single-line-text' as const },
        { id: 2, name: 'salary', type: 'integer' as const },
        {
          id: 3,
          name: 'stage',
          type: 'single-select' as const,
          options: ['Hired', 'Draft'] as const,
        },
      ],
      permissions: {
        read: ['admin'] as readonly string[],
        fields: [{ field: 'salary', read: ['admin'] as readonly string[] }],
      },
      rowLevelPermissions: {
        read: { when: { field: 'stage', operator: 'eq' as const, value: 'Hired' } },
      },
      views: [
        {
          id: 'signed_in_directory',
          name: 'Directory',
          permissions: { read: 'authenticated' as const },
        },
        {
          id: 'member_directory',
          name: 'Member directory',
          permissions: { read: ['member'] as readonly string[] },
        },
      ],
    },
  ],
} as const

const STAFF_ROWS = `
  INSERT INTO staff (id, full_name, salary, stage) VALUES
  (100, 'Léa Martin', 92500, 'Hired'),
  (101, 'Hugo Bernard', 61000, 'Hired'),
  (102, 'Inès Petit', 75000, 'Draft')
`

test.describe('US-TABLES-VIEWS-API-ACCESS: what a view opened by its own grant serves', () => {
  test(
    'API-TABLES-VIEW-RECORDS-018: a view granted to every signed-in role serves a role its table refuses',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedViewer }) => {
      // GIVEN: the staff directory, and Nora, a viewer the table refuses
      await startServerWithSchema(staffDirectoryApp)
      await executeQuery(STAFF_ROWS)
      await createAuthenticatedViewer({ email: 'nora@staff.example' })
      expect((await request.get('/api/tables/staff/records')).status()).toBe(404)

      // WHEN: she reads the view granted to every signed-in role
      const definition = await request.get('/api/tables/staff/views/signed_in_directory')
      const rows = await request.get('/api/tables/staff/views/signed_in_directory/records')

      // THEN: the view's own grant is checked instead of the table's
      expect(definition.status()).toBe(200)
      expect(rows.status()).toBe(200)
    }
  )

  test(
    'API-TABLES-VIEW-RECORDS-019: a view opened by its own grant still withholds a field the reader may not read',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the staff directory, and Maya, a member
      await startServerWithSchema(staffDirectoryApp)
      await executeQuery(STAFF_ROWS)
      // POSITIVE CONTROL: through the same view an admin reads the salaries
      await createAuthenticatedAdmin({ email: 'ines@staff.example' })
      const adminRows = await request.get('/api/tables/staff/views/member_directory/records')
      expect(await adminRows.text()).toContain('92500')
      await createAuthenticatedMember({ email: 'maya@staff.example' })

      // WHEN: she reads the rows of the view granted to members
      const rows = await request.get('/api/tables/staff/views/member_directory/records')

      // THEN: she reads the names, never a salary
      expect(rows.status()).toBe(200)
      const { records } = (await rows.json()) as { records: CampaignRow[] }
      expect(records.map((r) => r.fields.full_name)).toContain('Léa Martin')
      expect(records.every((r) => !('salary' in r.fields))).toBe(true)
      expect(JSON.stringify(records)).not.toContain('92500')
    }
  )

  test(
    'API-TABLES-VIEW-RECORDS-020: a view opened by its own grant still hides the rows the row-level rule excludes',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the staff directory, and Maya, a member
      await startServerWithSchema(staffDirectoryApp)
      await executeQuery(STAFF_ROWS)
      // POSITIVE CONTROL: through the same view an admin reads all three
      await createAuthenticatedAdmin({ email: 'ines@staff.example' })
      const adminRows = await request.get('/api/tables/staff/views/member_directory/records')
      expect(((await adminRows.json()) as { records: unknown[] }).records).toHaveLength(3)
      await createAuthenticatedMember({ email: 'maya@staff.example' })

      // WHEN: she reads the rows of the view granted to members
      const rows = await request.get('/api/tables/staff/views/member_directory/records')

      // THEN: she reads the two hired people, and not the draft
      expect(rows.status()).toBe(200)
      const { records } = (await rows.json()) as { records: CampaignRow[] }
      expect(records.map((r) => r.fields.full_name)).toEqual(['Léa Martin', 'Hugo Bernard'])
    }
  )
})

/**
 * An expense register every signed-in user reads, with two views: `finance_review`
 * granted to admins and the finance group, `team_board` granted to members by
 * role. Four expenses, two of them above the 500 review threshold.
 */
const expenseReviewViewsApp = {
  name: 'expense-review',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    groups: [
      { name: 'finance', description: 'Approves and tracks spending' },
      { name: 'marketing', description: 'Runs campaigns' },
    ],
  },
  tables: [
    {
      id: 1,
      name: 'expenses',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const },
        { id: 2, name: 'amount', type: 'integer' as const },
      ],
      permissions: { read: 'authenticated' as const },
      views: [
        {
          id: 'finance_review',
          name: 'Finance review',
          fields: ['label', 'amount'],
          filters: { and: [{ field: 'amount', operator: 'greaterThan', value: 500 }] },
          sorts: [{ field: 'amount', direction: 'desc' as const }],
          permissions: { read: ['admin', 'group:finance'] as readonly string[] },
        },
        {
          id: 'team_board',
          name: 'Team board',
          fields: ['label'],
          permissions: { read: ['member'] as readonly string[] },
        },
      ],
    },
  ],
} as const

const EXPENSE_ROWS = `
  INSERT INTO expenses (id, label, amount) VALUES
  (100, 'Trade fair stand', 2400),
  (101, 'Team lunch', 180),
  (102, 'Laptop replacement', 1350),
  (103, 'Train tickets', 95)
`

test.describe('US-TABLES-VIEWS-API-ACCESS: a view read grant naming a group', () => {
  test(
    'API-TABLES-VIEW-RECORDS-021: a member of a group a view grant names lists the view, reads its definition and reads its records, while a member of another group does not',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the expense register; Fatou in finance, Marc in marketing
      await startServerWithSchema(expenseReviewViewsApp)
      await executeQuery(EXPENSE_ROWS)
      await createAuthenticatedAdmin({
        email: 'controller@expenses.example',
        password: 'Admin123!',
      })
      const { user: fatou } = await createAuthenticatedMember({
        email: 'fatou@expenses.example',
        password: 'Pass123!',
      })
      const { user: marc } = await createAuthenticatedMember({
        email: 'marc@expenses.example',
        password: 'Pass123!',
      })
      await signIn({ email: 'controller@expenses.example', password: 'Admin123!' })
      const teams = (await (await request.get('/api/auth/organization/list-teams')).json()) as {
        teams: Array<{ id: string; name: string }>
      }
      for (const [group, userId] of [
        ['finance', fatou.id],
        ['marketing', marc.id],
      ] as const) {
        const added = await request.post('/api/auth/organization/add-team-member', {
          data: { teamId: teams.teams.find((team) => team.name === group)?.id, userId },
        })
        expect(added.status()).toBe(200)
      }

      // AND (control): Fatou's membership reaches the API, and a view granted to her role answers her
      await signIn({ email: 'fatou@expenses.example', password: 'Pass123!' })
      expect((await request.get('/api/tables/expenses/views/team_board/records')).status()).toBe(
        200
      )

      // WHEN: she lists the views
      const listed = await request.get('/api/tables/expenses/views')

      // THEN: the finance review is among them
      expect(listed.status()).toBe(200)
      expect(((await listed.json()) as ViewDefinition[]).map((view) => view.id)).toEqual([
        'finance_review',
        'team_board',
      ])

      // WHEN: she opens its definition and its records
      const definition = await request.get('/api/tables/expenses/views/finance_review')
      const rows = await request.get('/api/tables/expenses/views/finance_review/records')

      // THEN: both answer, the records being the two expenses over 500, largest first
      expect(definition.status()).toBe(200)
      expect(((await definition.json()) as ViewDefinition).fields).toEqual(['label', 'amount'])
      expect(rows.status()).toBe(200)
      expect(
        ((await rows.json()) as { records: CampaignRow[] }).records.map((r) => r.fields)
      ).toEqual([
        { label: 'Trade fair stand', amount: 2400 },
        { label: 'Laptop replacement', amount: 1350 },
      ])

      // WHEN: Marc, in marketing, asks for the same view
      await signIn({ email: 'marc@expenses.example', password: 'Pass123!' })
      const marcList = await request.get('/api/tables/expenses/views')
      const marcRows = await request.get('/api/tables/expenses/views/finance_review/records')

      // THEN: it is not listed to him, and its records answer 404
      expect(((await marcList.json()) as ViewDefinition[]).map((view) => view.id)).toEqual([
        'team_board',
      ])
      expect(marcRows.status()).toBe(404)
    }
  )
})

/** One view per table, on the project office's tables (see `API-TABLES-GET-008`). */
interface OfficeTablePermissions {
  readonly read?: readonly string[]
  readonly create?: readonly string[]
  readonly inherit?: string
  readonly override?: { readonly read: readonly string[] }
}

const officeTable = (id: number, name: string, permissions?: OfficeTablePermissions) => ({
  id,
  name,
  fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
  ...(permissions === undefined ? {} : { permissions }),
  views: [{ id: `${name}_board`, name: 'Board', fields: ['title'] as readonly string[] }],
})

const projectOfficeViewsApp = {
  name: 'project-office',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    officeTable(1, 'projects', { read: ['admin', 'member'] }),
    officeTable(2, 'milestones', { inherit: 'projects' }),
    officeTable(3, 'budgets', {
      read: ['admin', 'member'],
      inherit: 'projects',
      override: { read: ['admin'] },
    }),
    officeTable(4, 'notes'),
    officeTable(6, 'drafts', { create: ['admin'] }),
  ],
} as const

test.describe('US-TABLES-VIEWS-API-ACCESS: the view list follows the table read', () => {
  test(
    'API-TABLES-VIEWS-LIST-013: the view list of a table admits exactly the callers its records admit and refuses the others with the 404 of a table that does not exist',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the project office, one board view per table
      await startServerWithSchema(projectOfficeViewsApp)

      // The records route's answer for each table (the control)
      const recordsAdmit = {
        member: { projects: 200, milestones: 200, budgets: 404, notes: 200, drafts: 404 },
        viewer: { projects: 404, milestones: 404, budgets: 404, notes: 404, drafts: 404 },
      } as const

      for (const [caller, expected] of Object.entries(recordsAdmit)) {
        if (caller === 'member') await createAuthenticatedMember({ email: 'paula@office.example' })
        else await createAuthenticatedViewer({ email: 'victor@office.example' })
        const missing = await request.get('/api/tables/no_such_table/views')
        expect(missing.status()).toBe(404)
        const missingBody = await missing.json()

        for (const [table, status] of Object.entries(expected)) {
          // AND (control): the records route answers this caller as stated
          expect(
            (await request.get(`/api/tables/${table}/records`)).status(),
            `${caller} ${table} records`
          ).toBe(status)

          // WHEN: the caller lists the table's views
          const views = await request.get(`/api/tables/${table}/views`)

          // THEN: it answers as the records do; a refusal is the missing table's 404
          expect(views.status(), `${caller} ${table} views`).toBe(status)
          if (status === 404) expect(await views.json()).toEqual(missingBody)
          else
            expect(((await views.json()) as ViewDefinition[]).map((view) => view.id)).toEqual([
              `${table}_board`,
            ])
        }
      }
    }
  )
})

/**
 * A claims desk: anyone signed in reads the claims and the garages; the expert
 * reports are read by admins only, and so is what a garage pays back. Each claim
 * copies a grade from its report, and a name and a rate from its garage.
 */
const claimsOverClosedLinksApp = {
  name: 'claims-over-links',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'expert_reports',
      fields: [
        { id: 1, name: 'report_title', type: 'single-line-text' as const },
        { id: 2, name: 'fraud_grade', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin'], create: ['admin'] },
    },
    {
      id: 2,
      name: 'garages',
      fields: [
        { id: 1, name: 'garage_name', type: 'single-line-text' as const },
        { id: 2, name: 'kickback_rate', type: 'single-line-text' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin'],
        fields: [{ field: 'kickback_rate', read: ['admin'] }],
      },
    },
    {
      id: 3,
      name: 'claims',
      fields: [
        { id: 1, name: 'claim_title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'report',
          type: 'relationship' as const,
          relatedTable: 'expert_reports',
          relationType: 'many-to-one' as const,
        },
        {
          id: 3,
          name: 'suspicion',
          type: 'lookup' as const,
          relationshipField: 'report',
          relatedField: 'fraud_grade',
        },
        {
          id: 4,
          name: 'garage',
          type: 'relationship' as const,
          relatedTable: 'garages',
          relationType: 'many-to-one' as const,
        },
        {
          id: 5,
          name: 'garage_label',
          type: 'lookup' as const,
          relationshipField: 'garage',
          relatedField: 'garage_name',
        },
        {
          id: 6,
          name: 'garage_rate',
          type: 'lookup' as const,
          relationshipField: 'garage',
          relatedField: 'kickback_rate',
        },
      ],
      permissions: { read: 'authenticated' as const, create: ['admin'] },
      views: [
        {
          id: 'doubtful',
          name: 'Doubtful claims',
          fields: ['claim_title', 'suspicion', 'garage_label', 'garage_rate'],
          filters: {
            and: [
              { field: 'suspicion', operator: 'equals', value: 'severe-doubt' },
              { field: 'garage_label', operator: 'equals', value: 'Garage Lefort' },
            ],
          },
          sorts: [
            { field: 'garage_rate', direction: 'desc' as const },
            { field: 'garage_label', direction: 'asc' as const },
          ],
        },
        {
          id: 'by-garage',
          name: 'Claims of one garage',
          fields: ['claim_title', 'suspicion', 'garage_label', 'garage_rate'],
          filters: { and: [{ field: 'garage_label', operator: 'equals', value: 'Garage Lefort' }] },
        },
      ],
    },
  ],
}

/** Inès, an admin, files one claim with its report and its garage; answers its id. */
const fileLinkedClaim = async (
  request: APIRequestContext,
  createAuthenticatedAdmin: (data?: { email?: string }) => Promise<unknown>
): Promise<string> => {
  await createAuthenticatedAdmin({ email: 'ines@claims.example' })
  const add = async (table: string, fields: Readonly<Record<string, unknown>>) => {
    const answer = await request.post(`/api/tables/${table}/records`, { data: { fields } })
    expect(answer.status(), await answer.text()).toBe(201)
    return String(((await answer.json()) as { id: string | number }).id)
  }
  const report = await add('expert_reports', {
    report_title: 'Hail on the bonnet',
    fraud_grade: 'severe-doubt',
  })
  const garage = await add('garages', { garage_name: 'Garage Lefort', kickback_rate: 'twelve' })
  return add('claims', { claim_title: 'Hail damage', report, garage })
}

/** Every road that gives a view's definition, or describes its table. */
const CLAIM_DEFINITION_ROADS = [
  '/api/tables/claims/views',
  '/api/tables/claims/views/doubtful',
  '/api/tables/claims',
  '/api/tables/claims/permissions',
] as const

type LinkedClaimFixtures = Pick<
  ServerFixtures,
  'startServerWithSchema' | 'createAuthenticatedAdmin' | 'createAuthenticatedMember'
> & { readonly request: APIRequestContext }

/** -014: each definition names a looked-up field to whom its value is served. */
const expectDefinitionsToNameWhatIsServed = async (
  {
    request,
    startServerWithSchema,
    createAuthenticatedAdmin,
    createAuthenticatedMember,
  }: LinkedClaimFixtures,
  dialect: 'sqlite' | 'postgres'
): Promise<void> => {
  // GIVEN: a claims desk whose view shows, filters and sorts on fields copied
  // from an expert report and from a garage
  await startServerWithSchema(claimsOverClosedLinksApp, {
    databaseEngine: dialect,
    freshDatabase: true,
  })
  await fileLinkedClaim(request, createAuthenticatedAdmin)

  // WHEN (control): Inès, an admin, reads each road
  // THEN: each names the two fields copied from what only admins read
  for (const road of CLAIM_DEFINITION_ROADS) {
    const text = await (await request.get(road)).text()
    expect(text, road).toContain('suspicion')
    expect(text, road).toContain('garage_rate')
  }

  // WHEN: Théo, a member, reads the view's definition
  await createAuthenticatedMember({ email: 'theo@claims.example' })
  const answer = await request.get('/api/tables/claims/views/doubtful')

  // THEN: it keeps the columns, the condition and the sort he is served
  expect(answer.status()).toBe(200)
  const view = (await answer.json()) as ViewDefinition
  expect(view.fields).toEqual(['claim_title', 'garage_label'])
  expect(view.filters?.and).toEqual([
    { field: 'garage_label', operator: 'equals', value: 'Garage Lefort' },
  ])
  expect(view.sorts).toEqual([{ field: 'garage_label', direction: 'asc' }])

  // AND: no road names the two others, nor the word the view filters on
  for (const road of CLAIM_DEFINITION_ROADS) {
    const read = await request.get(road)
    expect(read.status(), road).toBe(200)
    const text = await read.text()
    expect(text, road).toContain('garage_label')
    for (const name of ['suspicion', 'garage_rate', 'severe-doubt']) {
      expect(text, road).not.toContain(name)
    }
  }

  // AND (control): the records of a view answer him the fields its definition names
  const records = await request.get('/api/tables/claims/views/by-garage/records')
  expect(records.status()).toBe(200)
  const listed = (await records.json()) as {
    records: ReadonlyArray<{ fields: Readonly<Record<string, unknown>> }>
  }
  expect(listed.records.map((record) => record.fields)).toEqual([
    { claim_title: 'Hail damage', garage_label: 'Garage Lefort' },
  ])
}

test.describe('US-TABLES-VIEWS-API-ACCESS: a view definition names a looked-up field to whom its value is served', () => {
  eachDialect('a view over closed links', (dialect) => {
    test(
      'API-TABLES-VIEWS-LIST-014: a view definition and its table name a looked-up field, its condition and its sort only to a reader who may read the linked field, as the records of the view do',
      { tag: ['@spec', '@domain:tables'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      }) => {
        // GIVEN: a claims desk whose view shows, filters and sorts on fields copied from closed records
        // WHEN: an admin, then a member, reads each definition
        // THEN: hers names the copied fields, his only the one he is served (in the helper)
        await expectDefinitionsToNameWhatIsServed(
          { request, startServerWithSchema, createAuthenticatedAdmin, createAuthenticatedMember },
          dialect
        )
      }
    )
  })
})
