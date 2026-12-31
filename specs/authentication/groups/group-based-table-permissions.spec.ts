/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import {
  PARITY_CALLERS,
  PARITY_DESK_APP,
  askEveryParityCaller,
  enrolParityCast,
  signInAsParityCaller,
  withdrawRemovedCaller,
} from '@/specs/fixtures/effective-roles-parity'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { asApiKey } from '@/specs/fixtures/mcp'
import { fileRecord, listed } from '../_organizations'
import type { AppEncoded } from '@/domain/models/app'
import type { TenantScene } from '@/specs/fixtures/organizations'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for Group-Based Table Permissions
 *
 * Source: docs/user-stories/as-developer/authentication/groups.md
 *
 * Validates that table permission arrays accept group: prefixed entries,
 * field-level permissions work with groups, and group+role combine correctly.
 *
 * Uses native Better Auth organization team endpoints for membership setup.
 */

/** Helper: resolve team ID by name from the native list-teams endpoint */
async function getTeamId(request: APIRequestContext, name: string): Promise<string> {
  const res = await request.get('/api/auth/organization/list-teams')
  const { teams } = await res.json()
  return teams.find((t: { name: string }) => t.name === name)?.id
}

test.describe('US-AUTH-GROUPS-003: Group-Based Table Permissions', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AUTH-GROUPS-014: Permission arrays accept group: prefixed entries',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: Table permissions referencing groups with group: prefix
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
            permissions: {
              read: 'all',
              create: ['admin', 'group:marketing'],
              update: ['admin', 'group:marketing'],
              delete: ['admin'],
            },
          },
        ],
      })

      // WHEN: Server starts with group: prefixed permissions
      await page.goto('/')

      // THEN: Schema validation accepts group: prefix in permission arrays
      await expect(page).toHaveTitle('test-app - Powered by Sovrium')
    }
  )

  test(
    'APP-AUTH-GROUPS-015: group:marketing grants access to all members of the marketing group',
    { tag: ['@spec', '@domain:authentication'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: campaigns table only writable by admin and group:marketing
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'marketing' }],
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

      // Add user to marketing team via native Better Auth endpoint.
      // Re-auth as the admin — managing teams is an administrator's act,
      // and the shared request session is currently the just-created marketer.
      await signIn({ email: 'admin@example.com', password: 'Admin123!' })
      const teamId = await getTeamId(request, 'marketing')
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId, userId: user.id },
      })

      // WHEN: Marketing group member creates a campaign.
      // The 'id' primary key is engine-generated and is a readonly field —
      // only the user-writable 'title' field is supplied.
      await signIn({ email: 'marketer@example.com', password: 'Pass123!' })
      const res = await request.post('/api/tables/campaigns/records', {
        data: { fields: { title: 'Q4 Campaign' } },
      })

      // THEN: Access granted via group membership (201 Created)
      expect(res.status()).toBe(201)
    }
  )

  test(
    'APP-AUTH-GROUPS-016: Roles and groups can be mixed in the same permission array',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: Permission array mixing roles and groups
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [{ name: 'editor', level: 30 }],
          groups: [{ name: 'marketing' }],
        },
        tables: [
          {
            id: 1,
            name: 'content',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'body', type: 'long-text', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'all',
              create: ['admin', 'editor', 'group:marketing'],
            },
          },
        ],
      })

      // WHEN: Server starts
      await page.goto('/')

      // THEN: Mixed role+group permission array is accepted
      await expect(page).toHaveTitle('test-app - Powered by Sovrium')
    }
  )

  test(
    'APP-AUTH-GROUPS-017: Schema validation error when permission references undefined group',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Permission referencing a group that is not defined in auth.groups
      // WHEN: Attempting to start server
      // THEN: Schema validation rejects with error about undefined group
      await expect(async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            groups: [{ name: 'marketing' }],
          },
          tables: [
            {
              id: 1,
              name: 'secret',
              fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: { read: ['group:nonexistent'] },
            },
          ],
        })
      }).rejects.toThrow()
    }
  )

  test(
    'APP-AUTH-GROUPS-018: Field-level permissions also accept group references',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: Field-level permissions using group: prefix
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'finance' }],
        },
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'amount', type: 'number', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: ['admin', 'group:finance'],
              fields: [{ field: 'amount', read: ['admin', 'group:finance'], write: ['admin'] }],
            },
          },
        ],
      })

      // WHEN: Server starts
      await page.goto('/')

      // THEN: Field-level group permissions accepted
      await expect(page).toHaveTitle('test-app - Powered by Sovrium')
    }
  )

  test(
    'APP-AUTH-GROUPS-019: Group permissions combine with role permissions (most-permissive-wins)',
    { tag: ['@spec', '@domain:authentication'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: User with member role (read) and group:editors (update)
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'editors' }],
        },
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: ['member'], update: ['group:editors'] },
          },
        ],
      })

      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
      const { user } = await createAuthenticatedUser({
        email: 'user@example.com',
        password: 'User123!',
        name: 'User',
      })

      // Re-auth as the admin to manage team membership.
      await signIn({ email: 'admin@example.com', password: 'Admin123!' })
      const teamId = await getTeamId(request, 'editors')
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId, userId: user.id },
      })

      // A row to update. Seeded directly: the member holds no CREATE grant on
      // `articles`, so writing it through the API would be denied.
      await executeQuery("INSERT INTO articles (id, title) VALUES (1, 'Draft')")

      // WHEN: User accesses the table
      await signIn({ email: 'user@example.com', password: 'User123!' })
      const readRes = await request.get('/api/tables/articles/records')

      // THEN: read is granted — and it comes from the ROLE. `read` names
      // `member` and no group at all, so this half exercises the role side of
      // the union on its own.
      expect(readRes.status()).toBe(200)

      // THEN: update is granted too — and it comes from the GROUP. `update`
      // names `group:editors` and no bare role, so nothing but the group
      // overlay can satisfy it.
      const updateRes = await request.patch('/api/tables/articles/records/1', {
        data: { fields: { title: 'Edited by group member' } },
      })
      expect(updateRes.status()).toBe(200)

      // THEN — THE EFFECT: the new value is on disk. A 200 returned without
      // writing would satisfy the status assertion and still be a broken grant.
      const rows = await executeQuery('SELECT title FROM articles WHERE id = 1')
      expect(rows.rows[0]?.['title']).toBe('Edited by group member')
    }
  )

  test(
    'APP-AUTH-GROUPS-020: Returns 404 for users without matching role or group membership',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: Table accessible only to admin and group:finance
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          groups: [{ name: 'finance' }],
        },
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: ['admin', 'group:finance'] },
          },
        ],
      })

      await createAuthenticatedUser({
        email: 'user@example.com',
        password: 'User123!',
        name: 'User',
      })

      // WHEN: User without matching role or group tries to read a record.
      // A user lacking read access on a single-record fetch gets 404 — the
      // record's existence is hidden (enumeration protection), rather than a
      // 403 that would confirm the resource exists.
      const res = await request.get('/api/tables/invoices/records/1')

      // THEN: Returns 404 to prevent resource enumeration
      expect(res.status()).toBe(404)
    }
  )

  // ── @regression test (parameterized cross-dialect per ADR-016) ───────────

  eachDialect('APP-AUTH-GROUPS-TABLE-REGRESSION', (dialect) => {
    test(
      'APP-AUTH-GROUPS-TABLE-REGRESSION: group-based table permissions workflow',
      { tag: ['@regression', '@domain:authentication'] },
      async ({
        startServerWithSchema,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        signIn,
        page,
        executeQuery,
        mcpClient,
        createApiKey,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        startTenantApp,
      }) => {
        test.setTimeout(100_000)

        await startServerWithSchema(
          {
            name: 'test-app',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              groups: [{ name: 'marketing' }, { name: 'finance' }],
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
                // read restricted to admin + marketing group so unauthorized
                // outsiders get 404 (enumeration protection) in step GROUPS-020.
                permissions: {
                  read: ['admin', 'group:marketing'],
                  create: ['admin', 'group:marketing'],
                  delete: ['admin'],
                },
              },
            ],
          },
          { databaseEngine: dialect }
        )

        await test.step('APP-AUTH-GROUPS-014: group: prefix accepted in permissions', async () => {
          await page.goto('/')
          await expect(page).toHaveTitle('test-app - Powered by Sovrium')
        })

        await test.step('APP-AUTH-GROUPS-015: group members get access', async () => {
          await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
          const { user } = await createAuthenticatedUser({
            email: 'mark@example.com',
            password: 'Pass123!',
            name: 'M',
          })
          // Re-auth as the admin to manage team membership.
          await signIn({ email: 'admin@example.com', password: 'Admin123!' })
          const teamId = await getTeamId(request, 'marketing')
          await request.post('/api/auth/organization/add-team-member', {
            data: { teamId, userId: user.id },
          })
          // Marketing group member creates a campaign ('id' is engine-generated).
          await signIn({ email: 'mark@example.com', password: 'Pass123!' })
          const res = await request.post('/api/tables/campaigns/records', {
            data: { fields: { title: 'Test' } },
          })
          expect(res.status()).toBe(201)
        })

        await test.step('APP-AUTH-GROUPS-016: roles and groups mixed in permission array', async () => {
          const res = await request.get('/api/tables/campaigns/records')
          expect(res.status()).toBe(200)
        })

        await test.step('APP-AUTH-GROUPS-017: undefined group rejected in permissions', async () => {
          await expect(async () => {
            await startServerWithSchema(
              {
                name: 'test-app',
                auth: { strategies: [{ type: 'emailAndPassword' }], groups: [] },
                tables: [
                  {
                    id: 1,
                    name: 'x',
                    fields: [{ id: 1, name: 'id', type: 'integer', required: true }],
                    primaryKey: { type: 'composite', fields: ['id'] },
                    permissions: { read: ['group:ghost'] },
                  },
                ],
              },
              { databaseEngine: dialect }
            )
          }).rejects.toThrow()
        })

        await test.step('APP-AUTH-GROUPS-018: field-level permissions accept group references', async () => {
          const res = await request.get('/api/tables/campaigns/records')
          expect(res.status()).toBe(200)
          const body = await res.json()
          expect(body).toHaveProperty('records')
        })

        await test.step('APP-AUTH-GROUPS-019: group + role permissions combine', async () => {
          const readRes = await request.get('/api/tables/campaigns/records')
          expect(readRes.status()).toBe(200)
        })

        await test.step('APP-AUTH-GROUPS-020: returns 404 for unauthorized users', async () => {
          const { user: outsider } = await createAuthenticatedUser({
            email: 'outsider@example.com',
            password: 'Pass123!',
            name: 'Outsider',
          })
          expect(outsider).toHaveProperty('id')
          // Outsider has neither admin role nor marketing-group membership and
          // lacks read access → 404 (enumeration protection).
          const res = await request.post('/api/tables/campaigns/records', {
            data: { fields: { title: 'Unauthorized' } },
          })
          expect(res.status()).toBe(404)
        })

        // ── Story: APP-AUTH-GROUPS-FIELD-GRANT-REGRESSION ──
        {
          const { harbourId } =
            await test.step('APP-AUTH-GROUPS-FIELD-GRANT-REGRESSION: a field read grant given to a group opens the field to its members only', async () => {
              // GIVEN: projects whose budget only finance may read; Fatou in finance, Marc in marketing, Nina in no group
              await startServerWithSchema(projectBudgetsApp, {
                freshDatabase: true,
                databaseEngine: dialect,
              })
              await createAuthenticatedAdmin({
                email: 'controller@budgets.example',
                password: 'Admin123!',
              })
              const { user: fatou } = await createAuthenticatedUser({
                email: 'fatou@budgets.example',
                password: 'Pass123!',
                name: 'Fatou Finance',
              })
              const { user: marc } = await createAuthenticatedUser({
                email: 'marc@budgets.example',
                password: 'Pass123!',
                name: 'Marc Marketing',
              })
              await createAuthenticatedUser({
                email: 'nina@budgets.example',
                password: 'Pass123!',
                name: 'Nina Newcomer',
              })
              await signIn({ email: 'controller@budgets.example', password: 'Admin123!' })
              await addToGroup(request, 'finance', fatou.id)
              await addToGroup(request, 'marketing', marc.id)
              const harbourId = await seedProjects(request)
              return { harbourId }
            })

          await test.step('APP-AUTH-GROUPS-031: a finance member reads the budget on every listed record', async () => {
            await signIn({ email: 'fatou@budgets.example', password: 'Pass123!' })
            expect((await request.get('/api/tables/ledgers/records')).status()).toBe(200)
            const listed = await request.get('/api/tables/projects/records?sort=name:asc')
            expect(listed.status()).toBe(200)
            const { records } = await listed.json()
            expect(records.map((r: { fields: Record<string, unknown> }) => r.fields)).toEqual([
              { name: 'Harbour renovation', budget: 1200 },
              { name: 'Quay lighting', budget: 300 },
            ])
          })

          await test.step('APP-AUTH-GROUPS-032: a finance member reads the budget on a single record', async () => {
            const opened = await request.get(`/api/tables/projects/records/${harbourId}`)
            expect(opened.status()).toBe(200)
            expect((await opened.json()).fields).toEqual({
              name: 'Harbour renovation',
              budget: 1200,
            })
          })

          await test.step('APP-AUTH-GROUPS-034: a finance member filters, sorts, aggregates and groups by the budget', async () => {
            const overFiveHundred = encodeURIComponent(
              JSON.stringify({ and: [{ field: 'budget', operator: 'greaterThan', value: 500 }] })
            )
            const filtered = await request.get(
              `/api/tables/projects/records?filter=${overFiveHundred}`
            )
            expect(filtered.status()).toBe(200)
            expect(
              (await filtered.json()).records.map(
                (r: { fields: { name: string } }) => r.fields.name
              )
            ).toEqual(['Harbour renovation'])
            const sorted = await request.get('/api/tables/projects/records?sort=budget:desc')
            expect(sorted.status()).toBe(200)
            expect(
              (await sorted.json()).records.map((r: { fields: { name: string } }) => r.fields.name)
            ).toEqual(['Harbour renovation', 'Quay lighting'])
            const totalled = await request.get('/api/tables/projects/records?aggregate=budget:sum')
            expect(totalled.status()).toBe(200)
            expect((await totalled.json()).aggregations.sum).toBe(1500)
            const grouped = await request.get('/api/tables/projects/records?groupBy=budget')
            expect(grouped.status()).toBe(200)
            expect((await grouped.json()).groups).toHaveLength(2)
          })

          await test.step('APP-AUTH-GROUPS-033: a marketing member and a caller in no group do not read the budget', async () => {
            for (const outsider of ['marc@budgets.example', 'nina@budgets.example']) {
              await signIn({ email: outsider, password: 'Pass123!' })
              const listed = await request.get('/api/tables/projects/records?sort=name:asc')
              expect(listed.status()).toBe(200)
              const { records } = await listed.json()
              expect(records.map((r: { fields: Record<string, unknown> }) => r.fields)).toEqual([
                { name: 'Harbour renovation' },
                { name: 'Quay lighting' },
              ])
              const opened = await request.get(`/api/tables/projects/records/${harbourId}`)
              expect((await opened.json()).fields).toEqual({ name: 'Harbour renovation' })
            }
          })
        }

        // ── Story: APP-AUTH-GROUPS-DOOR-PARITY-REGRESSION ──
        if (dialect === 'postgres') {
          const { cast } =
            await test.step('APP-AUTH-GROUPS-DOOR-PARITY-REGRESSION: a caller the records refuse is refused by every door onto the table', async () => {
              await startServerWithSchema(PARITY_DESK_APP as never, {
                freshDatabase: true,
                env: { MCP_ENABLED: 'true' },
              })
              const cast = await enrolParityCast({
                request,
                executeQuery,
                signIn,
                createAuthenticatedAdmin,
                createCaller: createAuthenticatedMember,
              })
              await executeQuery([
                "INSERT INTO cases (id, title, status) VALUES ('k1', 'Acme lease dispute', 'open')",
                `INSERT INTO tasks (id, title, status, deleted_at) VALUES ${[
                  ...PARITY_CALLERS,
                  'admin',
                ]
                  .map(
                    (caller) =>
                      `('${caller}-live', '${caller} live task', 'open', NULL), ('${caller}-trash', '${caller} trashed task', 'open', CURRENT_TIMESTAMP)`
                  )
                  .join(', ')}`,
              ])
              return { cast }
            })

          await test.step('APP-AUTH-GROUPS-039: no group, another group or a withdrawn grant is refused by every door, and writes nothing', async () => {
            await signInAsParityCaller(signIn, cast, 'removed')
            expect((await request.get('/api/tables/tasks/records')).status()).toBe(200)
            await withdrawRemovedCaller({ request, executeQuery, signIn }, cast)
            const admin = await knockOnEveryDoor({ request, mcpClient, createApiKey }, 'admin')
            expect(admin.casesRecords).toBe(200)
            expect(admin.tasksButton).toBe(200)
            for (const caller of ['nonMember', 'otherGroup', 'removed'] as const) {
              await signInAsParityCaller(signIn, cast, caller)
              const answers = await knockOnEveryDoor({ request, mcpClient, createApiKey }, caller)
              expect(answers).toEqual({
                casesRecords: 404,
                casesMap: 404,
                casesUpsert: 404,
                casesThread: 404,
                casesComment: 404,
                casesMcp: 'refused',
                tasksRecords: 404,
                tasksMap: 404,
                tasksRestore: 404,
                tasksBatchRestore: 404,
                tasksButton: 404,
                tasksFormDelete: 404,
                tasksMcp: 'refused',
              })
            }
            const touched = await executeQuery(
              "SELECT id FROM tasks WHERE (id LIKE '%-trash' AND deleted_at IS NULL) OR (id LIKE '%-live' AND deleted_at IS NOT NULL) ORDER BY id"
            )
            expect(touched.rows.map((row) => row.id)).toEqual(['admin-live', 'admin-trash'])
            expect((await executeQuery('SELECT note FROM task_log')).rows).toHaveLength(1)
          })

          // Off a row-level rule the records read Olu's group and not Ada's
          // assignment role, so each door below opens for Olu alone. Each caller
          // signs in once, so the rollup stays under the sign-in rate limit.
          await executeQuery(
            "INSERT INTO tasks (id, title, status, deleted_at) VALUES ('assigned-bin', 'Ada binned task', 'open', CURRENT_TIMESTAMP), ('groupMember-bin', 'Olu binned task', 'open', CURRENT_TIMESTAMP), ('assigned-press', 'Ada task', 'open', NULL), ('groupMember-press', 'Olu task', 'open', NULL)"
          )
          const restore = async (who: string) =>
            (await request.post(`/api/tables/tasks/records/${who}-trash/restore`, {})).status()
          const batchRestore = async (who: string) =>
            (
              await request.post('/api/tables/tasks/records/batch/restore', {
                data: { ids: [`${who}-bin`] },
              })
            ).status()
          const formDelete = async (who: string) =>
            (
              await request.post(`/api/tables/tasks/records/${who}-live/delete`, {
                form: { _redirect: '/' },
                maxRedirects: 0,
              })
            ).status()
          const press = async (who: string) =>
            (
              await request.post(`/api/tables/tasks/records/${who}-press/buttons/close_button`)
            ).status()

          await signInAsParityCaller(signIn, cast, 'assigned')

          await test.step('APP-AUTH-GROUPS-035: a restore refuses an assignment role off a row-level rule', async () => {
            expect(await restore('assigned')).toBe(404)
          })

          await test.step('APP-AUTH-GROUPS-036: a batch restore refuses an assignment role off a row-level rule', async () => {
            expect(await batchRestore('assigned')).toBe(404)
          })

          await test.step('APP-AUTH-GROUPS-037: a delete form refuses an assignment role off a row-level rule', async () => {
            expect(await formDelete('assigned')).toBe(404)
          })

          await test.step('APP-AUTH-GROUPS-038: a record button refuses an assignment role off a row-level rule', async () => {
            expect(await press('assigned')).toBe(404)
          })

          await signInAsParityCaller(signIn, cast, 'groupMember')

          await test.step('APP-AUTH-GROUPS-035: a restore admits a member of the granted group', async () => {
            expect(await restore('groupMember')).toBe(200)
          })

          await test.step('APP-AUTH-GROUPS-036: a batch restore admits a member of the granted group', async () => {
            expect(await batchRestore('groupMember')).toBe(200)
          })

          await test.step('APP-AUTH-GROUPS-037: a delete form admits a member of the granted group', async () => {
            expect(await formDelete('groupMember')).toBe(302)
          })

          await test.step('APP-AUTH-GROUPS-038: a record button admits a member of the granted group', async () => {
            expect(await press('groupMember')).toBe(200)
            expect((await executeQuery('SELECT note FROM task_log')).rows).toHaveLength(2)
          })
        }

        // ── Story: APP-AUTH-GROUPS-VIEWER-WRITES-REGRESSION ──
        if (dialect === 'postgres') {
          await test.step('APP-AUTH-GROUPS-VIEWER-WRITES-REGRESSION: a viewer in a granted group is offered no write on a page, and a viewer the table names is offered every one', async () => {
            await startServerWithSchema(fieldCrewApp as never, { freshDatabase: true })
            await enrolVera({
              request,
              executeQuery,
              createAuthenticatedAdmin,
              createAuthenticatedViewer,
              signIn,
            })
          })

          await test.step('APP-AUTH-GROUPS-040: a group grant offers a viewer no create or edit; a named viewer grant offers them all', async () => {
            for (const [name, offered] of [
              ['jobs', false],
              ['site_logs', true],
            ] as const) {
              await page.goto(`/${name}?record=100`)
              const grid = page.locator('[data-island="table"]')
              await waitForIslandReady(page, '[data-island="table"]')
              const drawer = page.getByRole('region', { name: `Fiche ${name}` })
              await expect(drawer.getByRole('region', { name: 'Notes' })).toBeVisible()
              const count = offered ? 1 : 0
              await expect(grid.locator('tr[data-add-row]')).toHaveCount(count)
              await expect(
                drawer
                  .getByRole('region', { name: 'Notes' })
                  .getByRole('button', { name: 'Nouvel enregistrement' })
              ).toHaveCount(count)
              await expect(page.locator(`#new-${name}-form form`)).toHaveCount(count)
              const titleCell = grid.locator('td[data-field="title"]').first()
              await titleCell.dblclick()
              await expect(
                titleCell.locator('input, textarea, [contenteditable="true"]')
              ).toHaveCount(count)
              await page.goto(`/${name}/100`)
              const title = page.locator(`#edit-${name}-form`).getByLabel('Title')
              await expect(title).toBeVisible()
              await expect(title).toBeEnabled({ enabled: offered })
            }
          })
        }

        // ── Story: APP-AUTH-GROUPS-AUTHOR-WRITES-REGRESSION ──
        if (dialect === 'postgres') {
          await test.step('APP-AUTH-GROUPS-AUTHOR-WRITES-REGRESSION: a viewer in a granted group meets no editor and no save button an author declared, and a viewer the table names meets both', async () => {
            await startServerWithSchema(fieldCrewEditableApp as never, { freshDatabase: true })
            await enrolVera({
              request,
              executeQuery,
              createAuthenticatedAdmin,
              createAuthenticatedViewer,
              signIn,
            })
          })

          await test.step('APP-AUTH-GROUPS-041: an editable column and a drawer save follow the fields she may write', async () => {
            for (const [name, offered] of [
              ['site_logs', true],
              ['jobs', false],
            ] as const) {
              await page.goto(`/${name}?record=100`)
              const grid = page.locator('[data-island="table"]')
              await waitForIslandReady(page, '[data-island="table"]')
              const drawer = page.getByRole('region', { name: `Fiche ${name}` })
              await expect(drawer.getByRole('region', { name: 'Notes' })).toBeVisible()
              const count = offered ? 1 : 0
              await expect(drawer.getByRole('button', { name: 'Enregistrer' })).toHaveCount(count)
              const titleCell = grid.locator('td[data-field="title"]').first()
              await expect(titleCell).not.toBeEmpty()
              await titleCell.dblclick()
              await settle(page)
              await expect(
                titleCell.locator('input, textarea, [contenteditable="true"]')
              ).toHaveCount(count)
            }
          })
        }

        // ── A group in an app serving several organisations ──
        await test.step('APP-AUTH-GROUPS-044: a group opens a table inside her organisation only', async () => {
          const scene = await startTenantApp(STUDIO_BUDGETS_APP, {
            databaseEngine: dialect,
            freshDatabase: true,
            people: ['admin', 'ownerA', 'memberA', 'memberB'],
          })
          await expectGroupInsideOrganization(scene)
        })
      }
    )
  })
})

/** The admin adds `userId` to the named group; the caller signs back in as whoever it needs. */
const addToGroup = async (
  request: APIRequestContext,
  group: string,
  userId: string
): Promise<void> => {
  const added = await request.post('/api/auth/organization/add-team-member', {
    data: { teamId: await getTeamId(request, group), userId },
  })
  expect(added.status()).toBe(200)
}

/** Two projects with a budget each, created by the admin; returns the first one's id. */
const seedProjects = async (request: APIRequestContext): Promise<string> => {
  const harbour = await request.post('/api/tables/projects/records', {
    data: { fields: { name: 'Harbour renovation', budget: 1200 } },
  })
  expect(harbour.status()).toBe(201)
  const quay = await request.post('/api/tables/projects/records', {
    data: { fields: { name: 'Quay lighting', budget: 300 } },
  })
  expect(quay.status()).toBe(201)
  return String((await harbour.json()).id)
}

/** Project budgets: everyone signed in reads the projects, only finance reads the budget. */
const projectBudgetsApp = {
  name: 'project-budgets',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    groups: [
      { name: 'finance', description: 'Approves and tracks spending' },
      { name: 'marketing', description: 'Runs campaigns' },
    ],
  },
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        { id: 2, name: 'budget', type: 'number' },
      ],
      permissions: {
        read: 'authenticated',
        create: ['admin'],
        fields: [{ field: 'budget', read: ['group:finance'] }],
      },
    },
    {
      id: 2,
      name: 'ledgers',
      fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
      permissions: { read: ['admin', 'group:finance'], create: ['admin'] },
    },
  ],
} as const

/**
 * A field read grant given to a group.
 *
 * `permissions.fields: [{ field: 'budget', read: ['group:finance'] }]` opens one
 * column to the members of one group. The caller's groups do reach the records
 * API — a table gated on `group:finance` admits the same member — so these
 * specs pin the column itself: a member reads it, on the list, on a single
 * record and through every query parameter that names it; a non-member and a
 * member of another group do not.
 */
test.describe('US-AUTH-GROUPS-003: a field read grant given to a group', () => {
  eachDialect('Group field read grant', (dialect) => {
    test(
      'APP-AUTH-GROUPS-031: a member of the granted group reads the field on every listed record',
      { tag: ['@spec', '@domain:authentication'] },
      async ({
        startServerWithSchema,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        signIn,
      }) => {
        // GIVEN: projects whose budget only the finance group may read, and Fatou, a finance member
        await startServerWithSchema(projectBudgetsApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin({
          email: 'controller@budgets.example',
          password: 'Admin123!',
        })
        const { user: fatou } = await createAuthenticatedUser({
          email: 'fatou@budgets.example',
          password: 'Pass123!',
          name: 'Fatou Finance',
        })
        await signIn({ email: 'controller@budgets.example', password: 'Admin123!' })
        await addToGroup(request, 'finance', fatou.id)
        await seedProjects(request)

        // AND (control): her membership reaches the records API — the finance-only ledger admits her
        await signIn({ email: 'fatou@budgets.example', password: 'Pass123!' })
        expect((await request.get('/api/tables/ledgers/records')).status()).toBe(200)

        // WHEN: she lists the projects
        const listed = await request.get('/api/tables/projects/records?sort=name:asc')

        // THEN: every project carries its budget
        expect(listed.status()).toBe(200)
        const { records } = await listed.json()
        expect(records.map((r: { fields: Record<string, unknown> }) => r.fields)).toEqual([
          { name: 'Harbour renovation', budget: 1200 },
          { name: 'Quay lighting', budget: 300 },
        ])
      }
    )

    test(
      'APP-AUTH-GROUPS-032: a member of the granted group reads the field on a single record',
      { tag: ['@spec', '@domain:authentication'] },
      async ({
        startServerWithSchema,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        signIn,
      }) => {
        // GIVEN: projects whose budget only the finance group may read, and Fatou, a finance member
        await startServerWithSchema(projectBudgetsApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin({
          email: 'controller@budgets.example',
          password: 'Admin123!',
        })
        const { user: fatou } = await createAuthenticatedUser({
          email: 'fatou@budgets.example',
          password: 'Pass123!',
          name: 'Fatou Finance',
        })
        await signIn({ email: 'controller@budgets.example', password: 'Admin123!' })
        await addToGroup(request, 'finance', fatou.id)
        const harbourId = await seedProjects(request)

        // WHEN: she opens the harbour project
        await signIn({ email: 'fatou@budgets.example', password: 'Pass123!' })
        const opened = await request.get(`/api/tables/projects/records/${harbourId}`)

        // THEN: the record carries its budget
        expect(opened.status()).toBe(200)
        expect((await opened.json()).fields).toEqual({ name: 'Harbour renovation', budget: 1200 })
      }
    )

    test(
      'APP-AUTH-GROUPS-033: a caller outside the granted group does not read the field, whether in no group or in another one',
      { tag: ['@spec', '@domain:authentication'] },
      async ({
        startServerWithSchema,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        signIn,
      }) => {
        // GIVEN: projects whose budget only the finance group may read, Marc in marketing and Nina in no group
        await startServerWithSchema(projectBudgetsApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin({
          email: 'controller@budgets.example',
          password: 'Admin123!',
        })
        const { user: marc } = await createAuthenticatedUser({
          email: 'marc@budgets.example',
          password: 'Pass123!',
          name: 'Marc Marketing',
        })
        await createAuthenticatedUser({
          email: 'nina@budgets.example',
          password: 'Pass123!',
          name: 'Nina Newcomer',
        })
        await signIn({ email: 'controller@budgets.example', password: 'Admin123!' })
        await addToGroup(request, 'marketing', marc.id)
        const harbourId = await seedProjects(request)

        // AND (control): the column exists and is served — the admin reads the budget
        const asAdmin = await request.get(`/api/tables/projects/records/${harbourId}`)
        expect((await asAdmin.json()).fields).toEqual({ name: 'Harbour renovation', budget: 1200 })

        for (const outsider of ['marc@budgets.example', 'nina@budgets.example']) {
          // WHEN: each of them lists the projects and opens the harbour one
          await signIn({ email: outsider, password: 'Pass123!' })
          const listed = await request.get('/api/tables/projects/records?sort=name:asc')
          const opened = await request.get(`/api/tables/projects/records/${harbourId}`)

          // THEN: both are served the projects, and neither carries a budget
          expect(listed.status()).toBe(200)
          const { records } = await listed.json()
          expect(records.map((r: { fields: Record<string, unknown> }) => r.fields)).toEqual([
            { name: 'Harbour renovation' },
            { name: 'Quay lighting' },
          ])
          expect(opened.status()).toBe(200)
          expect((await opened.json()).fields).toEqual({ name: 'Harbour renovation' })
        }
      }
    )

    test(
      'APP-AUTH-GROUPS-034: a member of the granted group may filter, sort, aggregate and group by the field',
      { tag: ['@spec', '@domain:authentication'] },
      async ({
        startServerWithSchema,
        request,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        signIn,
      }) => {
        // GIVEN: projects whose budget only the finance group may read, and Fatou, a finance member
        await startServerWithSchema(projectBudgetsApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin({
          email: 'controller@budgets.example',
          password: 'Admin123!',
        })
        const { user: fatou } = await createAuthenticatedUser({
          email: 'fatou@budgets.example',
          password: 'Pass123!',
          name: 'Fatou Finance',
        })
        await signIn({ email: 'controller@budgets.example', password: 'Admin123!' })
        await addToGroup(request, 'finance', fatou.id)
        await seedProjects(request)
        await signIn({ email: 'fatou@budgets.example', password: 'Pass123!' })

        // WHEN: she keeps the projects over 500
        const overFiveHundred = encodeURIComponent(
          JSON.stringify({ and: [{ field: 'budget', operator: 'greaterThan', value: 500 }] })
        )
        const filtered = await request.get(`/api/tables/projects/records?filter=${overFiveHundred}`)

        // THEN: only the harbour project is kept
        expect(filtered.status()).toBe(200)
        expect(
          (await filtered.json()).records.map((r: { fields: { name: string } }) => r.fields.name)
        ).toEqual(['Harbour renovation'])

        // WHEN: she sorts them by budget, largest first
        const sorted = await request.get('/api/tables/projects/records?sort=budget:desc')

        // THEN: the harbour project comes first
        expect(sorted.status()).toBe(200)
        expect(
          (await sorted.json()).records.map((r: { fields: { name: string } }) => r.fields.name)
        ).toEqual(['Harbour renovation', 'Quay lighting'])

        // WHEN: she totals the budgets
        const totalled = await request.get('/api/tables/projects/records?aggregate=budget:sum')

        // THEN: the total is 1500
        expect(totalled.status()).toBe(200)
        expect((await totalled.json()).aggregations.sum).toBe(1500)

        // WHEN: she groups the projects by budget
        const grouped = await request.get('/api/tables/projects/records?groupBy=budget')

        // THEN: each budget is its own group
        expect(grouped.status()).toBe(200)
        expect((await grouped.json()).groups).toHaveLength(2)
      }
    )
  })
})

/**
 * The desk's plain `tasks` table (no row-level rule) grants every operation to
 * `customer-admin` and `group:ops`. Off a row-level rule the records route
 * reads the caller's account role and groups — not her assignment roles — so
 * of the five callers only Olu, in `ops`, is admitted, and every other door
 * onto a task must answer as the records route does.
 */
test.describe('US-AUTH-GROUPS-003: every door onto a table admits the groups its records admit', () => {
  test(
    'APP-AUTH-GROUPS-035: restoring a trashed record admits each caller exactly as deleting one does — a group grant counts, an assignment role off a row-level rule does not',
    { tag: ['@spec', '@domain:authentication'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the support desk, its five callers, and per caller a live task and a trashed one
      await startServerWithSchema(PARITY_DESK_APP as never)
      const cast = await enrolParityCast({
        request,
        executeQuery,
        signIn,
        createAuthenticatedAdmin,
        createCaller: createAuthenticatedMember,
      })
      await executeQuery(
        `INSERT INTO tasks (id, title, status, deleted_at) VALUES ${PARITY_CALLERS.map(
          (caller) =>
            `('${caller}-live', '${caller} live task', 'open', NULL), ('${caller}-trash', '${caller} trashed task', 'open', CURRENT_TIMESTAMP)`
        ).join(', ')}, ('admin-trash', 'Inès trashed task', 'open', CURRENT_TIMESTAMP)`
      )

      // AND (control): Rémi reads the tasks through his ops membership before it goes
      await signInAsParityCaller(signIn, cast, 'removed')
      expect((await request.get('/api/tables/tasks/records')).status()).toBe(200)
      await withdrawRemovedCaller({ request, executeQuery, signIn }, cast)

      // AND (control): the admin restores a trashed task through the same route
      expect(
        (await request.post('/api/tables/tasks/records/admin-trash/restore', {})).status()
      ).toBe(200)

      // WHEN: each caller deletes her live task, then restores her trashed one
      const answers = await askEveryParityCaller(signIn, cast, async (caller) => ({
        delete: (await request.delete(`/api/tables/tasks/records/${caller}-live`)).status(),
        restore: (
          await request.post(`/api/tables/tasks/records/${caller}-trash/restore`, {})
        ).status(),
      }))

      // THEN: the restore admits exactly whom the delete admits — Olu, and nobody else
      const refused = { delete: 404, restore: 404 }
      expect(answers).toEqual({
        assigned: refused,
        groupMember: { delete: 204, restore: 200 },
        nonMember: refused,
        otherGroup: refused,
        removed: refused,
      })

      // AND: of the callers' trashed tasks, only Olu's left the trash
      const restored = await executeQuery(
        "SELECT id FROM tasks WHERE id LIKE '%-trash' AND deleted_at IS NULL ORDER BY id"
      )
      expect(restored.rows.map((row) => row.id)).toEqual(['admin-trash', 'groupMember-trash'])
    }
  )

  test(
    'APP-AUTH-GROUPS-036: a batch restore admits each caller exactly as a batch delete does — a group grant counts, an assignment role off a row-level rule does not',
    { tag: ['@spec', '@domain:authentication'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the support desk, its five callers, and per caller a live task and a trashed one
      await startServerWithSchema(PARITY_DESK_APP as never)
      const cast = await enrolParityCast({
        request,
        executeQuery,
        signIn,
        createAuthenticatedAdmin,
        createCaller: createAuthenticatedMember,
      })
      await executeQuery(
        `INSERT INTO tasks (id, title, status, deleted_at) VALUES ${PARITY_CALLERS.map(
          (caller) =>
            `('${caller}-live', '${caller} live task', 'open', NULL), ('${caller}-trash', '${caller} trashed task', 'open', CURRENT_TIMESTAMP)`
        ).join(', ')}, ('admin-trash', 'Inès trashed task', 'open', CURRENT_TIMESTAMP)`
      )

      // AND (control): Rémi reads the tasks through his ops membership before it goes
      await signInAsParityCaller(signIn, cast, 'removed')
      expect((await request.get('/api/tables/tasks/records')).status()).toBe(200)
      await withdrawRemovedCaller({ request, executeQuery, signIn }, cast)

      // AND (control): the admin batch-restores a trashed task through the same route
      const adminRestore = await request.post('/api/tables/tasks/records/batch/restore', {
        data: { ids: ['admin-trash'] },
      })
      expect(adminRestore.status()).toBe(200)

      // WHEN: each caller batch-deletes her live task, then batch-restores her trashed one
      const answers = await askEveryParityCaller(signIn, cast, async (caller) => ({
        batchDelete: (
          await request.delete('/api/tables/tasks/records/batch', {
            data: { ids: [`${caller}-live`] },
          })
        ).status(),
        batchRestore: (
          await request.post('/api/tables/tasks/records/batch/restore', {
            data: { ids: [`${caller}-trash`] },
          })
        ).status(),
      }))

      // THEN: the batch restore admits exactly whom the batch delete admits — Olu, and nobody else
      const refused = { batchDelete: 404, batchRestore: 404 }
      expect(answers).toEqual({
        assigned: refused,
        groupMember: { batchDelete: 200, batchRestore: 200 },
        nonMember: refused,
        otherGroup: refused,
        removed: refused,
      })

      // AND: of the callers' trashed tasks, only Olu's left the trash
      const restored = await executeQuery(
        "SELECT id FROM tasks WHERE id LIKE '%-trash' AND deleted_at IS NULL ORDER BY id"
      )
      expect(restored.rows.map((row) => row.id)).toEqual(['admin-trash', 'groupMember-trash'])
    }
  )

  test(
    'APP-AUTH-GROUPS-037: deleting a record from a form admits each caller exactly as the records API’s delete does — a group grant counts, an assignment role off a row-level rule does not',
    { tag: ['@spec', '@domain:authentication'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the support desk, its five callers, and two live tasks per caller
      await startServerWithSchema(PARITY_DESK_APP as never)
      const cast = await enrolParityCast({
        request,
        executeQuery,
        signIn,
        createAuthenticatedAdmin,
        createCaller: createAuthenticatedMember,
      })
      await executeQuery(
        `INSERT INTO tasks (id, title, status) VALUES ${PARITY_CALLERS.map(
          (caller) =>
            `('${caller}-api', '${caller} task deleted by the API', 'open'), ('${caller}-form', '${caller} task deleted by a form', 'open')`
        ).join(', ')}, ('admin-form', 'Inès task deleted by a form', 'open')`
      )

      // AND (control): Rémi reads the tasks through his ops membership before it goes
      await signInAsParityCaller(signIn, cast, 'removed')
      expect((await request.get('/api/tables/tasks/records')).status()).toBe(200)
      await withdrawRemovedCaller({ request, executeQuery, signIn }, cast)

      // AND (control): the admin deletes a task through the same form
      const adminForm = await request.post('/api/tables/tasks/records/admin-form/delete', {
        form: { _redirect: '/' },
        maxRedirects: 0,
      })
      expect(adminForm.status()).toBe(302)

      // WHEN: each caller deletes one task through the API and the other through a delete form
      const answers = await askEveryParityCaller(signIn, cast, async (caller) => ({
        delete: (await request.delete(`/api/tables/tasks/records/${caller}-api`)).status(),
        formDelete: (
          await request.post(`/api/tables/tasks/records/${caller}-form/delete`, {
            form: { _redirect: '/' },
            maxRedirects: 0,
          })
        ).status(),
      }))

      // THEN: the form admits exactly whom the API admits — Olu, and nobody else
      const refused = { delete: 404, formDelete: 404 }
      expect(answers).toEqual({
        assigned: refused,
        groupMember: { delete: 204, formDelete: 302 },
        nonMember: refused,
        otherGroup: refused,
        removed: refused,
      })

      // AND: of the callers' forms, only Olu's deleted a task
      const deleted = await executeQuery(
        "SELECT id FROM tasks WHERE id LIKE '%-form' AND deleted_at IS NOT NULL ORDER BY id"
      )
      expect(deleted.rows.map((row) => row.id)).toEqual(['admin-form', 'groupMember-form'])
    }
  )

  test(
    'APP-AUTH-GROUPS-038: pressing a record’s automation button admits each caller exactly as updating the record does — a group grant counts, an assignment role off a row-level rule does not',
    { tag: ['@spec', '@domain:authentication'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      signIn,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the support desk, its five callers, and one live task per caller
      await startServerWithSchema(PARITY_DESK_APP as never)
      const cast = await enrolParityCast({
        request,
        executeQuery,
        signIn,
        createAuthenticatedAdmin,
        createCaller: createAuthenticatedMember,
      })
      await executeQuery(
        `INSERT INTO tasks (id, title, status) VALUES ${PARITY_CALLERS.map(
          (caller) => `('${caller}-task', '${caller} task', 'open')`
        ).join(', ')}, ('admin-task', 'Inès task', 'open')`
      )

      // AND (control): Rémi reads the tasks through his ops membership before it goes
      await signInAsParityCaller(signIn, cast, 'removed')
      expect((await request.get('/api/tables/tasks/records')).status()).toBe(200)
      await withdrawRemovedCaller({ request, executeQuery, signIn }, cast)

      // AND (control): the admin presses the Close button, and the automation logs it
      expect(
        (await request.post('/api/tables/tasks/records/admin-task/buttons/close_button')).status()
      ).toBe(200)
      expect((await executeQuery('SELECT note FROM task_log')).rows).toHaveLength(1)

      // WHEN: each caller amends her task, then presses its Close button
      const answers = await askEveryParityCaller(signIn, cast, async (caller) => ({
        update: (
          await request.patch(`/api/tables/tasks/records/${caller}-task`, {
            data: { fields: { note: 'Landlord called back' } },
          })
        ).status(),
        button: (
          await request.post(`/api/tables/tasks/records/${caller}-task/buttons/close_button`)
        ).status(),
      }))

      // THEN: the button admits exactly whom the update admits — Olu, and nobody else
      const refused = { update: 404, button: 404 }
      expect(answers).toEqual({
        assigned: refused,
        groupMember: { update: 200, button: 200 },
        nonMember: refused,
        otherGroup: refused,
        removed: refused,
      })

      // AND: the Close automation ran once more, for Olu's press alone
      const logged = await executeQuery('SELECT note FROM task_log')
      expect(logged.rows).toEqual([{ note: 'closed' }, { note: 'closed' }])
    }
  )
})

/** What knocking on the desk's doors needs from the test's fixtures. */
type DoorKnockFixtures = Pick<ServerFixtures, 'request' | 'mcpClient' | 'createApiKey'>

/**
 * Knock on every door onto both desk tables as the signed-in caller — the
 * records, the permission map, an upsert, the comment thread, a comment, the
 * MCP list tool, a restore, a batch restore, the Close button and a delete
 * form — and collect each answer. `who` names her rows and her API key.
 */
const knockOnEveryDoor = async (fixtures: DoorKnockFixtures, who: string) => {
  const { request, mcpClient, createApiKey } = fixtures
  const key = await createApiKey({ name: `mcp-${who}` })
  await mcpClient.connect('http', asApiKey(key.key))
  const casesTool = await mcpClient.callToolRaw('desk_cases_list', {})
  const tasksTool = await mcpClient.callToolRaw('desk_tasks_list', {})
  return {
    casesRecords: (await request.get('/api/tables/cases/records')).status(),
    casesMap: (await request.get('/api/tables/cases/permissions')).status(),
    casesUpsert: (
      await request.post('/api/tables/cases/records/upsert', {
        data: {
          records: [{ fields: { title: `${who} upserted case`, status: 'open' } }],
          fieldsToMergeOn: ['title'],
        },
      })
    ).status(),
    casesThread: (await request.get('/api/tables/cases/records/k1/comments')).status(),
    casesComment: (
      await request.post('/api/tables/cases/records/k1/comments', {
        data: { content: `Note from ${who}` },
      })
    ).status(),
    casesMcp: 'error' in casesTool ? 'refused' : 'served',
    tasksRecords: (await request.get('/api/tables/tasks/records')).status(),
    tasksMap: (await request.get('/api/tables/tasks/permissions')).status(),
    tasksRestore: (
      await request.post(`/api/tables/tasks/records/${who}-trash/restore`, {})
    ).status(),
    tasksBatchRestore: (
      await request.post('/api/tables/tasks/records/batch/restore', {
        data: { ids: [`${who}-trash`] },
      })
    ).status(),
    tasksButton: (
      await request.post(`/api/tables/tasks/records/${who}-live/buttons/close_button`)
    ).status(),
    tasksFormDelete: (
      await request.post(`/api/tables/tasks/records/${who}-live/delete`, {
        form: { _redirect: '/' },
        maxRedirects: 0,
      })
    ).status(),
    tasksMcp: 'error' in tasksTool ? 'refused' : 'served',
  }
}

test.describe('US-AUTH-GROUPS-003: a caller the records refuse is refused by every door', () => {
  test(
    'APP-AUTH-GROUPS-039: a caller in no group, in another group, or whose assignment and membership were just withdrawn is refused by every door onto both tables, and nothing is written',
    { tag: ['@spec', '@domain:authentication'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      signIn,
      mcpClient,
      createApiKey,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the support desk with MCP on, its five callers, an open case,
      // and per caller a live task and a trashed one
      await startServerWithSchema(PARITY_DESK_APP as never, { env: { MCP_ENABLED: 'true' } })
      const cast = await enrolParityCast({
        request,
        executeQuery,
        signIn,
        createAuthenticatedAdmin,
        createCaller: createAuthenticatedMember,
      })
      await executeQuery([
        "INSERT INTO cases (id, title, status) VALUES ('k1', 'Acme lease dispute', 'open')",
        `INSERT INTO tasks (id, title, status, deleted_at) VALUES ${[...PARITY_CALLERS, 'admin']
          .map(
            (caller) =>
              `('${caller}-live', '${caller} live task', 'open', NULL), ('${caller}-trash', '${caller} trashed task', 'open', CURRENT_TIMESTAMP)`
          )
          .join(', ')}`,
      ])

      // AND (control): Rémi's records are open to him before his grants go
      await signInAsParityCaller(signIn, cast, 'removed')
      expect((await request.get('/api/tables/cases/records')).status()).toBe(200)
      expect((await request.get('/api/tables/tasks/records')).status()).toBe(200)
      await withdrawRemovedCaller({ request, executeQuery, signIn }, cast)

      // AND (control): every door opens for the admin
      expect(await knockOnEveryDoor({ request, mcpClient, createApiKey }, 'admin')).toEqual({
        casesRecords: 200,
        casesMap: 200,
        casesUpsert: 200,
        casesThread: 200,
        casesComment: 201,
        casesMcp: 'served',
        tasksRecords: 200,
        tasksMap: 200,
        tasksRestore: 200,
        tasksBatchRestore: 200,
        tasksButton: 200,
        tasksFormDelete: 302,
        tasksMcp: 'served',
      })

      // WHEN: Nina (no group), Sam (sales) and Rémi (withdrawn) each knock on every door
      const answers: Record<string, unknown> = {}
      for (const caller of ['nonMember', 'otherGroup', 'removed'] as const) {
        await signInAsParityCaller(signIn, cast, caller)
        answers[caller] = await knockOnEveryDoor({ request, mcpClient, createApiKey }, caller)
      }

      // THEN: every door answers each of them as a table that does not exist
      const refusedEverywhere = {
        casesRecords: 404,
        casesMap: 404,
        casesUpsert: 404,
        casesThread: 404,
        casesComment: 404,
        casesMcp: 'refused',
        tasksRecords: 404,
        tasksMap: 404,
        tasksRestore: 404,
        tasksBatchRestore: 404,
        tasksButton: 404,
        tasksFormDelete: 404,
        tasksMcp: 'refused',
      }
      expect(answers).toEqual({
        nonMember: refusedEverywhere,
        otherGroup: refusedEverywhere,
        removed: refusedEverywhere,
      })

      // AND: none of them wrote anything — no case, no comment, no restore,
      // no delete, no logged button press beyond the admin's
      const upserted = await executeQuery(
        "SELECT title FROM cases WHERE title LIKE '% upserted case'"
      )
      expect(upserted.rows).toEqual([{ title: 'admin upserted case' }])
      await signIn({ email: 'ines@desk.example', password: 'Desk-Admin-2026!' })
      const thread = JSON.stringify(
        await (await request.get('/api/tables/cases/records/k1/comments')).json()
      )
      for (const outsider of ['nonMember', 'otherGroup', 'removed']) {
        expect(thread).not.toContain(`Note from ${outsider}`)
      }
      const touched = await executeQuery(
        "SELECT id FROM tasks WHERE (id LIKE '%-trash' AND deleted_at IS NULL) OR (id LIKE '%-live' AND deleted_at IS NOT NULL) ORDER BY id"
      )
      expect(touched.rows.map((row) => row.id)).toEqual(['admin-live', 'admin-trash'])
      expect((await executeQuery('SELECT note FROM task_log')).rows).toHaveLength(1)
    }
  )
})

/**
 * A viewer is offered on a page only the writes the records API accepts from
 * her (`APP-AUTH-GROUPS-040`).
 *
 * The records API judges a `viewer` account's writes on her own role alone: a
 * group opens a table to her read, never to her writes. So a page offers her none of the writes a
 * group grant alone would give: not the grid's trailing add-row nor its inline edit, not a drawer's
 * related-section create, not the table's create form nor its update form. A table that names
 * `viewer` itself in its write grant does admit her writes, and the page offers them. Two twin
 * tables, one granted to the `crew` group and one to the `viewer` role, hold the two answers side
 * by side.
 */
const crewOnly = ['admin', 'group:crew'] as const
const viewersToo = ['admin', 'viewer'] as const
const crewWrites = { read: crewOnly, create: crewOnly, update: crewOnly } as const
const viewerWrites = { read: viewersToo, create: viewersToo, update: viewersToo } as const

/** A table of jobs or site logs, and its notes linked to it. */
const workTables = (
  name: string,
  notes: string,
  permissions: typeof crewWrites | typeof viewerWrites
) => [
  {
    name,
    fields: [{ name: 'title', type: 'single-line-text' as const }],
    permissions,
  },
  {
    name: notes,
    fields: [
      { name: 'body', type: 'single-line-text' as const },
      {
        name: 'parent',
        type: 'relationship' as const,
        relatedTable: name,
        relationType: 'many-to-one' as const,
        displayField: 'title',
      },
    ],
    // A viewer reads no note field by the built-in defaults; the grant opens
    // them to whoever reads the table, so the related section can list them.
    permissions: {
      ...permissions,
      fields: [
        { field: 'body', read: permissions.read },
        { field: 'parent', read: permissions.read },
      ],
    },
  },
]

/** The list page of one table: its grid, its create form (formRef) and its drawer with the notes. */
const listPage = (name: string, notes: string) => ({
  name,
  path: `/${name}`,
  meta: { lang: 'fr-FR', title: name, description: name },
  components: [
    {
      type: 'table' as const,
      dataSource: { table: name },
      columns: [{ field: 'title' }],
    },
    // Adding a record from the page is a `forms[]` entry placed with formRef.
    {
      type: 'form' as const,
      props: { id: `new-${name}-form` },
      formRef: `new-${name.replace('_', '-')}`,
    },
    {
      type: 'sheet' as const,
      id: `${name}-detail`,
      role: 'region',
      props: { title: `Fiche ${name}` },
      dataSource: { table: name },
      recordFields: [{ name: 'title', type: 'single-line-text' as const }],
      related: [
        {
          label: 'Notes',
          table: notes,
          field: 'parent',
          columns: [{ field: 'body', label: 'Note' }],
        },
      ],
    },
  ],
})

/** The record page of one table: its update form. */
const recordPage = (name: string) => ({
  name: `${name}-record`,
  path: `/${name}/:id`,
  collection: { table: name, slugField: 'id' },
  meta: { lang: 'fr-FR', title: name, description: name },
  components: [
    {
      type: 'form' as const,
      props: { id: `edit-${name}-form` },
      dataSource: { table: name, mode: 'single' as const, param: 'id' },
    },
  ],
})

/** The `forms[]` entry a list page places to add one record to `table`. */
const newRecordForm = (id: number, table: string) => ({
  id,
  name: `new-${table.replace('_', '-')}`,
  title: `Nouveau ${table}`,
  submitTo: { table },
  fields: [{ kind: 'table-field' as const, column: 'title' }],
})

const fieldCrewApp = {
  name: 'field-crew',
  auth: { strategies: [{ type: 'emailAndPassword' as const }], groups: [{ name: 'crew' }] },
  tables: [
    ...workTables('jobs', 'job_notes', crewWrites),
    ...workTables('site_logs', 'site_log_notes', viewerWrites),
  ],
  forms: [newRecordForm(1, 'jobs'), newRecordForm(2, 'site_logs')],
  pages: [
    listPage('jobs', 'job_notes'),
    recordPage('jobs'),
    listPage('site_logs', 'site_log_notes'),
    recordPage('site_logs'),
  ],
}

/** What a field-crew test needs from its fixtures. */
interface CrewFixtures {
  readonly request: APIRequestContext
  readonly executeQuery: ServerFixtures['executeQuery']
  readonly createAuthenticatedAdmin: ServerFixtures['createAuthenticatedAdmin']
  readonly createAuthenticatedViewer: ServerFixtures['createAuthenticatedViewer']
  readonly signIn: ServerFixtures['signIn']
}

/**
 * Seed a job and a site log, each with a note, enrol Vera — a viewer — in the
 * crew group, and leave her signed in. The server must already run
 * `fieldCrewApp`.
 */
async function enrolVera(fixtures: CrewFixtures): Promise<void> {
  const { request, executeQuery, createAuthenticatedAdmin, createAuthenticatedViewer, signIn } =
    fixtures
  await executeQuery([
    "INSERT INTO jobs (id, title) VALUES (100, 'Replace boiler valve')",
    "INSERT INTO job_notes (body, parent) VALUES ('Parts ordered', 100)",
    "INSERT INTO site_logs (id, title) VALUES (100, 'Morning walkthrough')",
    "INSERT INTO site_log_notes (body, parent) VALUES ('Gate left open', 100)",
  ])
  await createAuthenticatedAdmin({ email: 'ines@crew.example', password: 'Crew-Admin-2026!' })
  const { user: vera } = await createAuthenticatedViewer({
    email: 'vera@crew.example',
    password: 'Crew-Viewer-2026!',
    name: 'Vera Lind',
  })
  await signIn({ email: 'ines@crew.example', password: 'Crew-Admin-2026!' })
  const teams = await (await request.get('/api/auth/organization/list-teams')).json()
  const crewId = teams.teams.find((t: { name: string }) => t.name === 'crew')?.id
  expect(crewId).toBeDefined()
  const joined = await request.post('/api/auth/organization/add-team-member', {
    data: { teamId: crewId, userId: vera.id },
  })
  expect(joined.ok()).toBe(true)
  await signIn({ email: 'vera@crew.example', password: 'Crew-Viewer-2026!' })
}

test.describe('US-AUTH-GROUPS-003: a viewer is offered on a page only the writes the records API accepts from her', () => {
  test(
    'APP-AUTH-GROUPS-040: a viewer admitted to a table only through a group is offered no create or edit on its pages, and a viewer the table names in its write grant is offered them all',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: a job and a site log, each with a note, and Vera, a viewer in
      // the crew group, signed in
      await startServerWithSchema(fieldCrewApp as never)
      await enrolVera({
        request,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        signIn,
      })

      // AND (control): the records API lets her read both tables, refuses her
      // writes on the jobs and accepts them on the site logs
      expect((await request.get('/api/tables/jobs/records')).status()).toBe(200)
      expect((await request.get('/api/tables/site_logs/records')).status()).toBe(200)
      expect(
        (
          await request.post('/api/tables/jobs/records', { data: { fields: { title: 'x' } } })
        ).status()
      ).toBe(404)
      expect(
        (
          await request.patch('/api/tables/jobs/records/100', { data: { fields: { title: 'x' } } })
        ).status()
      ).toBe(404)
      const logCreate = await request.post('/api/tables/site_logs/records', {
        data: { fields: { title: 'Evening walkthrough' } },
      })
      expect(logCreate.status()).toBe(201)
      expect(
        (
          await request.patch('/api/tables/site_logs/records/100', {
            data: { fields: { title: 'Morning walkthrough' } },
          })
        ).status()
      ).toBe(200)

      /** What the page offers her on one table. */
      const offers = async (name: string) => {
        await page.goto(`/${name}?record=100`)
        const grid = page.locator('[data-island="table"]')
        await waitForIslandReady(page, '[data-island="table"]')
        await expect(grid.locator('td[data-field="title"]').first()).not.toBeEmpty()
        const drawer = page.getByRole('region', { name: `Fiche ${name}` })
        await expect(drawer.getByRole('region', { name: 'Notes' })).toBeVisible()
        const titleCell = grid.locator('td[data-field="title"]').first()
        await titleCell.dblclick()
        const inlineEditor = await titleCell
          .locator('input, textarea, [contenteditable="true"]')
          .count()
        const offered = {
          gridCreate: await grid.locator('tr[data-add-row]').count(),
          inlineEdit: inlineEditor,
          relatedCreate: await drawer
            .getByRole('region', { name: 'Notes' })
            .getByRole('button', { name: 'Nouvel enregistrement' })
            .count(),
          createForm: await page.locator(`#new-${name}-form form`).isVisible(),
        }
        await page.goto(`/${name}/100`)
        const editForm = page.locator(`#edit-${name}-form`)
        await expect(editForm.getByLabel('Title')).toBeVisible()
        return {
          ...offered,
          updateForm: await editForm.getByLabel('Title').isEnabled(),
        }
      }

      // WHEN: she opens the pages of the jobs and of the site logs
      const jobs = await offers('jobs')
      const siteLogs = await offers('site_logs')

      // THEN: the jobs, open to her only through the crew group, offer her no
      // write; the site logs, whose grant names the viewer role, offer them all
      expect({ jobs, siteLogs }).toEqual({
        jobs: {
          gridCreate: 0,
          inlineEdit: 0,
          relatedCreate: 0,
          createForm: false,
          updateForm: false,
        },
        siteLogs: {
          gridCreate: 1,
          inlineEdit: 1,
          relatedCreate: 1,
          createForm: true,
          updateForm: true,
        },
      })
    }
  )
})

/**
 * A write the author offers is still offered only to whom the records API
 * accepts it from (`APP-AUTH-GROUPS-041`).
 *
 * A grid column may declare `editable: true`, and a record drawer draws a save
 * button under its fields. Both follow the fields she may write: a viewer admitted to the table
 * only through a group, whose every write the records API refuses, meets neither.
 */
const editableListPage = (name: string, notes: string) => {
  const page = listPage(name, notes)
  return {
    ...page,
    components: page.components.map((component) =>
      component.type === 'table'
        ? { ...component, columns: [{ field: 'title', editable: true }] }
        : component
    ),
  }
}

/** Two animation frames: a render scheduled by the last input has landed. */
const settle = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      )
  )

const fieldCrewEditableApp = {
  ...fieldCrewApp,
  pages: [
    editableListPage('jobs', 'job_notes'),
    recordPage('jobs'),
    editableListPage('site_logs', 'site_log_notes'),
    recordPage('site_logs'),
  ],
}

test.describe('US-AUTH-GROUPS-003: an author-declared write is offered only to whom the records API accepts it from', () => {
  test(
    'APP-AUTH-GROUPS-041: a column declared editable and a record drawer offer a viewer admitted only through a group no editor and no save button, and offer a viewer the table names both',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: the field-crew pages, whose grids declare their title column
      // editable, and Vera, a viewer in the crew group, signed in
      await startServerWithSchema(fieldCrewEditableApp as never)
      await enrolVera({
        request,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedViewer,
        signIn,
      })

      /** The editor and the save button the page offers her on one table. */
      const offers = async (name: string) => {
        await page.goto(`/${name}?record=100`)
        const grid = page.locator('[data-island="table"]')
        await waitForIslandReady(page, '[data-island="table"]')
        const drawer = page.getByRole('region', { name: `Fiche ${name}` })
        await expect(drawer.getByRole('region', { name: 'Notes' })).toBeVisible()
        const titleCell = grid.locator('td[data-field="title"]').first()
        await expect(titleCell).not.toBeEmpty()
        await titleCell.dblclick()
        // Let the double click's render land before counting, so an absent
        // editor is absent and not merely late
        await settle(page)
        return {
          inlineEdit: await titleCell.locator('input, textarea, [contenteditable="true"]').count(),
          drawerSave: await drawer.getByRole('button', { name: 'Enregistrer' }).count(),
        }
      }

      // WHEN: she opens the site logs, whose grant names the viewer role (the
      // control, read first), and the jobs, open to her only through the crew
      // group
      const siteLogs = await offers('site_logs')
      const jobs = await offers('jobs')

      // THEN: the jobs offer her neither; the site logs offer her both
      expect({ jobs, siteLogs }).toEqual({
        jobs: { inlineEdit: 0, drawerSave: 0 },
        siteLogs: { inlineEdit: 1, drawerSave: 1 },
      })
    }
  )
})

/** Studios sharing one app, whose budgets only the people of its finance group read. */
const STUDIO_BUDGETS_APP = {
  name: 'studio-budgets',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    allowSignUp: true,
    groups: [{ name: 'finance', description: 'Whoever keeps the figures' }],
    organizations: {},
  },
  tables: [
    {
      id: 1,
      name: 'budgets',
      fields: [{ id: 1, name: 'label', type: 'single-line-text' }],
      permissions: { read: ['group:finance'], create: ['group:finance'] },
    },
  ],
} as const satisfies AppEncoded

/** 044: two people of one group, each in her own organisation, and an owner in no group. */
const expectGroupInsideOrganization = async (scene: TenantScene): Promise<void> => {
  const { admin, ownerA, memberA, memberB } = scene.people
  for (const { userId, name } of [memberA, memberB]) {
    const joined = await admin.request.put(`/api/admin/users/${userId}/groups`, {
      data: { groups: ['finance'] },
    })
    expect(joined.status(), `${name}: ${await joined.text()}`).toBe(200)
  }

  const first = await fileRecord(memberA.request, 'budgets', { label: 'Mural, first studio' })
  const second = await fileRecord(memberB.request, 'budgets', { label: 'Mosaic, second' })

  // Each reads her own organisation's, the list and the record
  expect(await listed(memberA.request, 'budgets', 'label')).toEqual(['Mural, first studio'])
  expect(await listed(memberB.request, 'budgets', 'label')).toEqual(['Mosaic, second'])
  expect((await memberA.request.get(first)).status()).toBe(200)
  expect((await memberA.request.get(second)).status()).toBe(404)
  expect((await memberB.request.get(second)).status()).toBe(200)
  expect((await memberB.request.get(first)).status()).toBe(404)

  // Belonging to the organisation is not belonging to the group
  expect((await ownerA.request.get(first)).status()).toBe(404)
}

test.describe('US-AUTH-GROUPS-003: a group grants inside one organisation, never across', () => {
  test(
    'APP-AUTH-GROUPS-044: in an app serving several organisations, a table opened to a group shows a person of that group the records of her organisation only, and one of another organisation hers only',
    { tag: ['@spec', '@domain:authentication'] },
    async ({ startTenantApp }) => {
      // GIVEN: two studios, a person of each in the finance group, and one who is in no group
      const scene = await startTenantApp(STUDIO_BUDGETS_APP, {
        databaseEngine: 'sqlite',
        people: ['admin', 'ownerA', 'memberA', 'memberB'],
      })
      // WHEN: each files a budget, and lists the budgets
      // THEN: each reads her own organisation's, and the group opens no other
      await expectGroupInsideOrganization(scene)
    }
  )
})
