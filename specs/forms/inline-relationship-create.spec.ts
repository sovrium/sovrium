/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, userAccessInsert } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext, APIResponse } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Inline Relationship Create
 *
 * Source: docs/user-stories/as-developer/forms/inline-relationship-create.md
 * User Story: US-FORMS-INLINE-RELATIONSHIP-CREATE
 *
 * Forms embedded in a parent record context auto-prefill the relationship
 * field with \$parent.<path>. lockPrefill: true hides the field but still
 * submits the value. Multi-relationship arrays supported. Server
 * revalidates parent existence on submit.
 */

const projectsTable = {
  id: 1,
  name: 'projects',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const },
    {
      id: 2,
      name: 'tags',
      type: 'multi-select' as const,
      options: ['urgent', 'backend', 'frontend'],
    },
  ],
}

const ticketsTable = {
  id: 2,
  name: 'tickets',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'project_id', type: 'single-line-text' as const },
    { id: 3, name: 'reporter_id', type: 'single-line-text' as const },
    {
      id: 4,
      name: 'tags',
      type: 'multi-select' as const,
      options: ['urgent', 'backend', 'frontend'],
    },
  ],
}

const newTicketForm = {
  id: 1,
  name: 'new-ticket',
  title: 'New Ticket',
  submitTo: { table: 'tickets' },
  fields: [
    { kind: 'table-field' as const, column: 'title', required: true },
    { kind: 'table-field' as const, column: 'project_id' },
    { kind: 'table-field' as const, column: 'reporter_id' },
    { kind: 'table-field' as const, column: 'tags' },
  ],
}

const portalApp = {
  name: 'client-portal',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'owner', type: 'user' as const },
      ],
      permissions: { read: ['admin', 'member'] },
      rowLevelPermissions: {
        read: { when: { field: 'owner', operator: 'eq' as const, value: '$currentUser.id' } },
      },
    },
    {
      id: 2,
      name: 'tickets',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'project',
          type: 'relationship' as const,
          relatedTable: 'projects',
          relationType: 'many-to-one' as const,
        },
      ],
      permissions: { read: ['admin'] },
    },
    {
      id: 3,
      name: 'accounts',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
      permissions: { read: ['admin', 'member'] },
    },
    {
      id: 4,
      name: 'account_notes',
      fields: [
        { id: 1, name: 'body', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'account_ref', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin'] },
    },
  ],
  forms: [
    {
      id: 2,
      name: 'log-note',
      title: 'Log a note',
      access: { require: 'authenticated' as const },
      submitTo: { table: 'account_notes' },
      fields: [
        { kind: 'table-field' as const, column: 'body', label: 'Note', required: true },
        { kind: 'table-field' as const, column: 'account_ref', hidden: true },
      ],
    },
    {
      id: 1,
      name: 'report-issue',
      title: 'Report an issue',
      access: { require: 'authenticated' as const },
      submitTo: { table: 'tickets' },
      fields: [
        {
          kind: 'table-field' as const,
          column: 'title',
          label: 'What went wrong?',
          required: true,
        },
        { kind: 'table-field' as const, column: 'project', hidden: true },
      ],
    },
  ],
  pages: [
    {
      name: 'project-detail',
      path: '/projects/:id',
      access: 'authenticated' as const,
      dataSource: { table: 'projects', mode: 'single' as const, param: 'id' },
      components: [
        {
          type: 'form' as const,
          formRef: 'report-issue',
          inlinePrefill: { prefill: { project: '$parent.id' }, lockPrefill: true },
        },
      ],
    },
    {
      name: 'account-detail',
      path: '/accounts/:id',
      access: 'authenticated' as const,
      dataSource: { table: 'accounts', mode: 'single' as const, param: 'id' },
      components: [
        {
          type: 'form' as const,
          formRef: 'log-note',
          inlinePrefill: { prefill: { account_ref: '$parent.id' }, lockPrefill: true },
        },
      ],
    },
  ],
}

const fieldServiceApp = {
  name: 'field-service',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }] as const,
    roles: [{ name: 'engineer', level: 80 }],
  },
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'owner', type: 'user' as const },
      ],
      permissions: { read: ['admin', 'member', 'engineer'] },
      rowLevelPermissions: {
        read: { when: { field: 'owner', operator: 'eq' as const, value: '$currentUser.id' } },
      },
    },
    {
      id: 2,
      name: 'site_briefs',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'owner_email', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin', 'member'] },
      rowLevelPermissions: {
        read: {
          when: { field: 'owner_email', operator: 'eq' as const, value: '$currentUser.email' },
        },
      },
    },
    {
      id: 3,
      name: 'site_notes',
      fields: [
        { id: 1, name: 'body', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'parent_ref', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin'] },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'log-site-note',
      title: 'Log a site note',
      access: { require: 'authenticated' as const },
      submitTo: { table: 'site_notes' },
      fields: [
        { kind: 'table-field' as const, column: 'body', label: 'Note', required: true },
        { kind: 'table-field' as const, column: 'parent_ref', hidden: true },
      ],
    },
  ],
  pages: [
    {
      name: 'project-detail',
      path: '/projects/:id',
      access: 'authenticated' as const,
      dataSource: { table: 'projects', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.name' },
        {
          type: 'form' as const,
          formRef: 'log-site-note',
          inlinePrefill: { prefill: { parent_ref: '$parent.id' }, lockPrefill: true },
        },
      ],
    },
    {
      name: 'brief-detail',
      path: '/briefs/:id',
      access: 'authenticated' as const,
      dataSource: { table: 'site_briefs', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.title' },
        {
          type: 'form' as const,
          formRef: 'log-site-note',
          inlinePrefill: { prefill: { parent_ref: '$parent.id' }, lockPrefill: true },
        },
      ],
    },
  ],
}

const vaultApp = {
  name: 'agency-vault',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }] as const,
    roles: [{ name: 'engineer', level: 40 }],
    scopeTables: ['clients'],
  },
  tables: [
    {
      id: 1,
      name: 'clients',
      primaryKey: { type: 'text' as const, field: 'id' as const },
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
      permissions: { read: ['admin', 'engineer'] },
      rowLevelPermissions: {
        read: {
          when: {
            field: 'id',
            operator: 'in' as const,
            value: '$currentUser.assignments.clients',
          },
        },
      },
    },
    {
      id: 2,
      name: 'secrets',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'secret_value', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin', 'engineer'] },
    },
    {
      id: 3,
      name: 'access_requests',
      fields: [
        { id: 1, name: 'body', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'parent_ref', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin'] },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'request-access',
      title: 'Request access',
      access: { require: 'authenticated' as const },
      submitTo: { table: 'access_requests' },
      fields: [
        { kind: 'table-field' as const, column: 'body', label: 'Reason', required: true },
        { kind: 'table-field' as const, column: 'parent_ref', hidden: true },
      ],
    },
  ],
  pages: [
    {
      name: 'client-detail',
      path: '/clients/:id',
      access: 'authenticated' as const,
      dataSource: { table: 'clients', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.name' },
        {
          type: 'form' as const,
          formRef: 'request-access',
          inlinePrefill: { prefill: { parent_ref: '$parent.id' }, lockPrefill: true },
        },
      ],
    },
    {
      name: 'secret-detail',
      path: '/secrets/:id',
      access: 'authenticated' as const,
      dataSource: { table: 'secrets', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.label' },
        {
          type: 'form' as const,
          formRef: 'request-access',
          inlinePrefill: { prefill: { parent_ref: '$parent.id' }, lockPrefill: true },
        },
      ],
    },
  ],
}

test.describe('US-FORMS-INLINE-RELATIONSHIP-CREATE: Inline Relationship Create', () => {
  test(
    'APP-FORMS-INLINE-CREATE-001: $parent.<field> prefill resolves at render time',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A project detail page that embeds a new-ticket form with $parent.id
      await startServerWithSchema({
        name: 'inline-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [projectsTable, ticketsTable],
        forms: [newTicketForm],
        pages: [
          {
            name: 'project-detail',
            path: '/projects/:id',
            access: 'authenticated',
            components: [
              {
                type: 'form',
                formRef: 'new-ticket',
                inlinePrefill: {
                  prefill: { project_id: '$parent.id' },
                },
              },
            ],
            dataSource: { table: 'projects', mode: 'single', param: 'id' },
          },
        ],
      } as never)

      await createAuthenticatedUser({
        email: 'alice@example.com',
        password: 'SecurePass123!',
        name: 'Alice',
      })

      // Sovrium tables use SERIAL `id` columns by default; the inline-create
      // contract only requires that the page's dataSource resolves to *some*
      // record whose id can flow into the prefilled relationship column.
      await executeQuery("INSERT INTO projects (id, name) VALUES (1, 'Alpha')")

      // WHEN: Visiting the project detail page
      await page.goto('/projects/1')

      // THEN: project_id field is rendered with the parent's id as the initial value
      await expect(page.locator('input[name="project_id"]')).toHaveValue('1')
    }
  )

  test(
    'APP-FORMS-INLINE-CREATE-002: lockPrefill: true hides the field but submits the value',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, request }) => {
      // GIVEN: An inline form with lockPrefill: true
      await startServerWithSchema({
        name: 'inline-locked-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [projectsTable, ticketsTable],
        forms: [newTicketForm],
        pages: [
          {
            name: 'project-detail',
            path: '/projects/:id',
            access: 'authenticated',
            components: [
              {
                type: 'form',
                formRef: 'new-ticket',
                inlinePrefill: {
                  prefill: { project_id: '$parent.id' },
                  lockPrefill: true,
                },
              },
            ],
            dataSource: { table: 'projects', mode: 'single', param: 'id' },
          },
        ],
      } as never)

      await createAuthenticatedUser({
        email: 'bob@example.com',
        password: 'SecurePass123!',
        name: 'Bob',
      })

      await executeQuery("INSERT INTO projects (id, name) VALUES (1, 'Alpha')")

      // WHEN: Visiting the page
      await page.goto('/projects/1')

      // THEN: The project_id field is NOT visible
      await expect(page.locator('input[name="project_id"]')).toBeHidden()

      // BUT: a hidden input with the prefilled value exists for submission
      await expect(page.locator('input[name="project_id"][type="hidden"]')).toHaveValue('1')

      // AND: When the form is submitted, project_id is still saved
      await page.locator('input[name="title"]').fill('Hidden submission')
      // Embedded formRefs submit via the async client runtime: await the

      // submissions POST so the write commits before any follow-up read.

      const submitted = page.waitForResponse(
        (r) => r.url().includes('/submissions') && r.request().method() === 'POST'
      )

      await page.locator('button[type="submit"]').click()

      await submitted
      await expect(page).toHaveURL(/\/projects\/1/)

      const list = await request.get('/api/tables/tickets/records')
      const body = await list.json()
      const created = body.records.find(
        (r: { fields: { title: string } }) => r.fields.title === 'Hidden submission'
      )
      expect(created?.fields.project_id).toBe('1')
    }
  )

  test(
    'APP-FORMS-INLINE-CREATE-003: lockPrefill: false (default) shows the field with prefill as initial value',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, request }) => {
      // GIVEN: An inline form WITHOUT lockPrefill (default false)
      await startServerWithSchema({
        name: 'inline-overridable-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [projectsTable, ticketsTable],
        forms: [newTicketForm],
        pages: [
          {
            name: 'project-detail',
            path: '/projects/:id',
            access: 'authenticated',
            components: [
              {
                type: 'form',
                formRef: 'new-ticket',
                inlinePrefill: { prefill: { project_id: '$parent.id' } },
              },
            ],
            dataSource: { table: 'projects', mode: 'single', param: 'id' },
          },
        ],
      } as never)

      await createAuthenticatedUser({
        email: 'carol@example.com',
        password: 'SecurePass123!',
        name: 'Carol',
      })

      await executeQuery("INSERT INTO projects (id, name) VALUES (1, 'Alpha'), (2, 'Beta')")

      // WHEN: Carol views project 1, then changes project_id to 2 and submits
      await page.goto('/projects/1')
      await expect(page.locator('input[name="project_id"]')).toBeVisible()
      await expect(page.locator('input[name="project_id"]')).toHaveValue('1')
      await page.locator('input[name="project_id"]').fill('2')
      await page.locator('input[name="title"]').fill('Reparented')
      // Embedded formRefs submit via the async client runtime: await the

      // submissions POST so the write commits before any follow-up read.

      const submitted = page.waitForResponse(
        (r) => r.url().includes('/submissions') && r.request().method() === 'POST'
      )

      await page.locator('button[type="submit"]').click()

      await submitted

      // THEN: The submitted record has project_id='2' (override applied)
      const list = await request.get('/api/tables/tickets/records')
      const body = await list.json()
      const created = body.records.find(
        (r: { fields: { title: string } }) => r.fields.title === 'Reparented'
      )
      expect(created?.fields.project_id).toBe('2')
    }
  )

  test(
    'APP-FORMS-INLINE-CREATE-004: multi-relationship fields prefill an array',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, request }) => {
      // GIVEN: A project with tags ['urgent', 'backend'] and an inline form
      // that prefills the new ticket's tags from the parent's tags array.
      // `lockPrefill: true` is essential here — it puts the prefilled tags in a stable
      // hidden-input rendering. The behaviour under test is
      // the array → submitted-value plumbing, not the select widget UX.
      await startServerWithSchema({
        name: 'inline-multi-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [projectsTable, ticketsTable],
        forms: [newTicketForm],
        pages: [
          {
            name: 'project-detail',
            path: '/projects/:id',
            access: 'authenticated',
            components: [
              {
                type: 'form',
                formRef: 'new-ticket',
                inlinePrefill: {
                  prefill: {
                    project_id: '$parent.id',
                    tags: '$parent.tags',
                  },
                  lockPrefill: true,
                },
              },
            ],
            dataSource: { table: 'projects', mode: 'single', param: 'id' },
          },
        ],
      } as never)

      await createAuthenticatedUser({
        email: 'multi@example.com',
        password: 'SecurePass123!',
        name: 'Multi',
      })

      await executeQuery(
        "INSERT INTO projects (id, name, tags) VALUES (1, 'Alpha', ARRAY['urgent', 'backend'])"
      )

      // WHEN: Loading the form
      await page.goto('/projects/1')

      // THEN: The tags field has both options pre-selected
      await page.locator('input[name="title"]').fill('Tagged ticket')
      // Embedded formRefs submit via the async client runtime: await the

      // submissions POST so the write commits before any follow-up read.

      const submitted = page.waitForResponse(
        (r) => r.url().includes('/submissions') && r.request().method() === 'POST'
      )

      await page.locator('button[type="submit"]').click()

      await submitted
      const list = await request.get('/api/tables/tickets/records')
      const body = await list.json()
      const created = body.records.find(
        (r: { fields: { title: string } }) => r.fields.title === 'Tagged ticket'
      )
      expect(created?.fields.tags).toEqual(['urgent', 'backend'])
    }
  )

  test(
    'APP-FORMS-INLINE-CREATE-005: submit revalidates parent existence (422 if parent deleted)',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: User opens the form, then the parent record is deleted in the background
      await startServerWithSchema({
        name: 'inline-stale-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [projectsTable, ticketsTable],
        forms: [newTicketForm],
        pages: [
          {
            name: 'project-detail',
            path: '/projects/:id',
            access: 'authenticated',
            components: [
              {
                type: 'form',
                formRef: 'new-ticket',
                inlinePrefill: {
                  prefill: { project_id: '$parent.id' },
                  lockPrefill: true,
                },
              },
            ],
            dataSource: { table: 'projects', mode: 'single', param: 'id' },
          },
        ],
      } as never)

      await createAuthenticatedUser({
        email: 'stale@example.com',
        password: 'SecurePass123!',
        name: 'Stale',
      })

      await executeQuery("INSERT INTO projects (id, name) VALUES (1, 'Alpha')")

      // WHEN: User loads page, parent is deleted, then form submits
      await page.goto('/projects/1')
      await page.locator('input[name="title"]').fill('Orphan ticket')

      // Simulate concurrent deletion
      await executeQuery('DELETE FROM projects WHERE id = 1')

      // Embedded formRefs submit via the async client runtime: await the

      // submissions POST so the write commits before any follow-up read.

      const submitted = page.waitForResponse(
        (r) => r.url().includes('/submissions') && r.request().method() === 'POST'
      )

      await page.locator('button[type="submit"]').click()

      await submitted

      // THEN: Server returns 422 (revalidation failed); form shows an error
      await expect(page.getByText(/parent.*does not exist|422/i)).toBeVisible()
    }
  )

  test(
    'APP-FORMS-INLINE-CREATE-REGRESSION: full inline-create workflow',
    { tag: ['@regression', '@domain:forms'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedViewer,
      createAuthenticatedEngineer,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signIn,
      signOut,
    }) => {
      test.setTimeout(150_000)

      // GIVEN: A project page with an inline form
      await startServerWithSchema({
        name: 'inline-regression',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [projectsTable, ticketsTable],
        forms: [newTicketForm],
        pages: [
          {
            name: 'project-detail',
            path: '/projects/:id',
            access: 'authenticated',
            components: [
              {
                type: 'form',
                formRef: 'new-ticket',
                inlinePrefill: {
                  prefill: { project_id: '$parent.id' },
                  lockPrefill: true,
                },
              },
            ],
            dataSource: { table: 'projects', mode: 'single', param: 'id' },
          },
        ],
      } as never)

      await createAuthenticatedUser({
        email: 'reg@example.com',
        password: 'SecurePass123!',
        name: 'Regression',
      })

      await executeQuery("INSERT INTO projects (id, name) VALUES (1, 'Alpha')")

      await test.step('APP-FORMS-INLINE-CREATE-001: prefill resolves and lockPrefill submits hidden value', async () => {
        await page.goto('/projects/1')
        await page.locator('input[name="title"]').fill('Regression ticket')
        // Embedded formRefs submit via the async client runtime: await the

        // submissions POST so the write commits before any follow-up read.

        const submitted = page.waitForResponse(
          (r) => r.url().includes('/submissions') && r.request().method() === 'POST'
        )

        await page.locator('button[type="submit"]').click()

        await submitted

        const list = await request.get('/api/tables/tickets/records')
        const body = await list.json()
        const created = body.records.find(
          (r: { fields: { title: string } }) => r.fields.title === 'Regression ticket'
        )
        expect(created?.fields.project_id).toBe('1')
      })

      await test.step('APP-FORMS-INLINE-CREATE-002: lockPrefill: true hides field but submits value', async () => {
        // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
      })

      await test.step('APP-FORMS-INLINE-CREATE-003: lockPrefill: false (default) shows field with prefill default', async () => {
        // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
      })

      await test.step('APP-FORMS-INLINE-CREATE-004: multi-relationship fields prefill an array', async () => {
        // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
      })

      await test.step('APP-FORMS-INLINE-CREATE-005: parent revalidation on submit (422 if deleted)', async () => {
        // Detail asserted in the per-spec test; consolidated step reference for regression coverage.
      })

      // ── Story 1: full $record-token inline-prefill workflow

      {
        await test.step('APP-FORMS-INLINE-CREATE-RECORD-TOKEN-REGRESSION: full $record-token inline-prefill workflow', async () => {
          // GIVEN: A project detail page with two locked $record.* prefills
          await startServerWithSchema(
            {
              name: 'inline-record-regression-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [recordTokenProjectsTable, recordTokenTicketsTable],
              forms: [recordTokenForm],
              pages: [
                {
                  name: 'project-detail',
                  path: '/rt-projects/:id',
                  access: 'authenticated',
                  components: [
                    {
                      type: 'form',
                      formRef: 'rt-new-ticket',
                      inlinePrefill: {
                        prefill: { project_id: '$record.id', project_code: '$record.code' },
                        lockPrefill: true,
                      },
                    },
                  ],
                  dataSource: { table: 'rt_projects', mode: 'single', param: 'id' },
                },
              ],
            } as never,
            { freshDatabase: true }
          )
          await createAuthenticatedUser({
            email: 'carol-rt@example.com',
            password: 'SecurePass123!',
            name: 'Carol',
          })
          await executeQuery("INSERT INTO rt_projects (id, name, code) VALUES (1, 'Alpha', 'ALP')")
          await page.goto('/rt-projects/1')
        })

        await test.step('APP-FORMS-INLINE-CREATE-006: $record.id resolves to host-record id', async () => {
          await expect(page.locator('input[name="project_id"][type="hidden"]')).toHaveValue('1')
        })

        await test.step('APP-FORMS-INLINE-CREATE-007: $record.<field> resolves a non-id column', async () => {
          await expect(page.locator('input[name="project_code"][type="hidden"]')).toHaveValue('ALP')
        })

        await test.step('UI submit persists both resolved $record.* values', async () => {
          await page.locator('input[name="title"]').fill('Regression submission')
          // Embedded formRefs submit via the async client runtime: await the

          // submissions POST so the write commits before any follow-up read.

          const submitted = page.waitForResponse(
            (r) => r.url().includes('/submissions') && r.request().method() === 'POST'
          )

          await page.locator('button[type="submit"]').click()

          await submitted

          const list = await request.get('/api/tables/rt_tickets/records')
          const body = await list.json()
          const created = body.records.find(
            (r: { fields: { title: string } }) => r.fields.title === 'Regression submission'
          )
          expect(created?.fields.project_id).toBe('1')
          expect(created?.fields.project_code).toBe('ALP')
        })
      }

      // ── Story 2: a form placed with formRef links its child to the page record wherever it sits

      {
        const expectLoggedFrom = async (
          scope: ReturnType<typeof page.locator>,
          summary: string,
          label: string
        ) => {
          await expect(scope.locator('input[name="person"][type="hidden"]')).toHaveValue('7')
          await scope.getByLabel('Summary').fill(summary)
          const created = page.waitForResponse(
            (r) =>
              r.url().includes('/api/forms/log-interaction/submissions') &&
              r.request().method() === 'POST'
          )
          await scope.getByRole('button', { name: label }).click()
          expect((await created).ok()).toBe(true)
          const rows = await executeQuery(
            `SELECT person FROM crm_interactions WHERE summary = '${summary}'`
          )
          expect(rows.rows.map((row) => String(row.person))).toEqual(['7'])
        }

        await test.step('APP-FORMS-INLINE-CREATE-INLINE-CRUD-REGRESSION: a form placed with formRef links its child to the page record wherever it sits', async () => {
          // GIVEN: one person page placing the form three ways — directly
          // in a container, in the open tab of a tab set, and in a dialog
          await startServerWithSchema(
            personPageApp('inline-crud-regression-app', [
              { type: 'container', children: [logInteractionForm] },
              {
                type: 'tabs',
                defaultTab: 'activity',
                panels: [{ id: 'activity', label: 'Activity' }],
                children: [
                  {
                    ...logInteractionForm,
                    props: { id: 'tab-log-form', label: 'Log from tab' },
                  },
                ],
              },
              {
                type: 'button',
                content: 'New interaction',
                props: { interactions: { click: { modal: 'log-interaction-dialog' } } },
              },
              {
                type: 'dialog',
                props: { id: 'log-interaction-dialog', title: 'Log an interaction' },
                children: [
                  {
                    ...logInteractionForm,
                    props: { id: 'dialog-log-form', label: 'Log from dialog' },
                  },
                ],
              },
            ]),
            { freshDatabase: true }
          )
          await executeQuery("INSERT INTO crm_people (id, full_name) VALUES (7, 'Ada Lovelace')")
          await page.goto('/people/7')
        })

        await test.step('APP-FORMS-INLINE-CREATE-008: a placed form in a container links its child to the page record', async () => {
          await expectLoggedFrom(
            page.locator('#log-interaction-form'),
            'Container note',
            'Log interaction'
          )
        })

        await test.step('APP-FORMS-INLINE-CREATE-009: a placed form in a tab panel links its child to the page record', async () => {
          await expectLoggedFrom(
            page.getByRole('tabpanel', { name: 'Activity' }),
            'Tab note',
            'Log from tab'
          )
        })

        await test.step('APP-FORMS-INLINE-CREATE-010: a placed form in a dialog links its child to the page record', async () => {
          await page.getByRole('button', { name: 'New interaction' }).click()
          await expectLoggedFrom(
            page.getByRole('dialog', { name: 'Log an interaction' }),
            'Dialog note',
            'Log from dialog'
          )
        })
      }

      // ── Story 3: a client files a ticket only under a project she may open

      {
        const { bob, alice } =
          await test.step('APP-FORMS-INLINE-CREATE-HIDDEN-PIN-REGRESSION: a client files a ticket only under a project she may open', async () => {
            await startServerWithSchema(portalApp, { freshDatabase: true })
            const { user: bob } = await createAuthenticatedUser({
              email: 'bob@globex.example',
              password: 'SecurePass123!',
              name: 'Bob Globex',
            })
            const { user: alice } = await createAuthenticatedUser({
              email: 'alice@acme.example',
              password: 'SecurePass123!',
              name: 'Alice Acme',
            })
            await executeQuery(
              `INSERT INTO projects (id, name, owner) VALUES (100, 'Acme checkout', $1), (101, 'Globex payroll', $2)`,
              [alice.id, bob.id]
            )
            return { bob, alice }
          })

        await test.step('APP-FORMS-INLINE-CREATE-011: a hidden link filled from the page record accepts only a record its submitter may open, judged at submission', async () => {
          await page.goto('/projects/100')
          await expect(page.locator('input[name="project"][type="hidden"]')).toHaveValue('100')
          const own = await request.post('/api/forms/report-issue/submissions', {
            data: { title: 'Card payments time out', project: '100' },
          })
          expect(own.status()).toBe(201)
          const missing = await request.post('/api/forms/report-issue/submissions', {
            data: { title: 'Probe', project: '99999' },
          })
          expect(missing.status()).toBe(400)
          const foreign = await request.post('/api/forms/report-issue/submissions', {
            data: { title: 'Payroll export is empty', project: '101' },
          })
          expect(foreign.status()).toBe(missing.status())
          expect(await foreign.json()).toEqual(await missing.json())
          await executeQuery(`UPDATE projects SET owner = $1 WHERE id = 100`, [bob.id])
          const revoked = await request.post('/api/forms/report-issue/submissions', {
            data: { title: 'Refunds show twice', project: '100' },
          })
          expect(revoked.status()).toBe(missing.status())
          const { rows } = await executeQuery('SELECT title FROM tickets ORDER BY id')
          expect(rows).toEqual([{ title: 'Card payments time out' }])
        })

        await test.step('APP-FORMS-INLINE-CREATE-012: a hidden or trashed page record answers as a missing one', async () => {
          await executeQuery(`UPDATE projects SET owner = $1 WHERE id = 100`, [alice.id])
          await executeQuery(
            `INSERT INTO projects (id, name, owner) VALUES (102, 'Acme archive', $1)`,
            [alice.id]
          )
          await executeQuery(`UPDATE projects SET deleted_at = CURRENT_TIMESTAMP WHERE id = 102`)
          expect((await submitFrom(request, '/projects/100', 'Checkout is slow')).status()).toBe(
            201
          )
          const missing = await submitFrom(request, '/projects/99999', 'Probe missing')
          expect(missing.status()).toBe(422)
          const missingBody = await missing.json()
          const hidden = await submitFrom(request, '/projects/101', 'Probe hidden')
          expect(hidden.status()).toBe(missing.status())
          expect(await hidden.json()).toEqual(missingBody)
          const trashed = await submitFrom(request, '/projects/102', 'Probe trashed')
          expect(trashed.status()).toBe(missing.status())
          expect(await trashed.json()).toEqual(missingBody)
          const { rows } = await executeQuery('SELECT title FROM tickets ORDER BY id')
          expect(rows).toEqual([{ title: 'Card payments time out' }, { title: 'Checkout is slow' }])
        })

        await test.step('APP-FORMS-INLINE-CREATE-013: a page record whose table the submitter may not read answers as a missing one', async () => {
          await executeQuery(`INSERT INTO accounts (id, name) VALUES (200, 'Northwind Traders')`)
          expect(
            (await submitNoteFrom(request, '/accounts/200', 'Renewal call booked')).status()
          ).toBe(201)
          await createAuthenticatedViewer({ email: 'victor@desk.example', name: 'Victor Viewer' })
          const missing = await submitNoteFrom(request, '/accounts/99999', 'Probe missing')
          expect(missing.status()).toBe(422)
          const missingBody = await missing.json()
          const hidden = await submitNoteFrom(request, '/accounts/200', 'Probe hidden')
          expect(hidden.status()).toBe(missing.status())
          expect(await hidden.json()).toEqual(missingBody)
          const { rows } = await executeQuery('SELECT body FROM account_notes ORDER BY id')
          expect(rows).toEqual([{ body: 'Renewal call booked' }])
        })
      }

      // ── Story 4: a site note is accepted under every record the page shows its submitter, and under no other

      {
        await test.step('APP-FORMS-INLINE-CREATE-WHOLE-SESSION-REGRESSION: a site note is accepted under every record the page shows its submitter, and under no other', async () => {
          await startServerWithSchema(fieldServiceApp, { freshDatabase: true })
          const { user: bob } = await createAuthenticatedUser({
            email: 'bob@globex.example',
            password: 'SecurePass123!',
            name: 'Bob Globex',
          })
          await executeQuery(
            `INSERT INTO projects (id, name, owner) VALUES (101, 'Globex payroll', $1)`,
            [bob.id]
          )
          await executeQuery(
            `INSERT INTO site_briefs (id, title, owner_email) VALUES
    (300, 'Replace the boiler at Rue Oberkampf', 'alice@acme.example'),
    (301, 'Survey the Globex roof', 'bob@globex.example'),
    (302, 'Unassigned warehouse inspection', '')`
          )
        })

        await test.step('APP-FORMS-INLINE-CREATE-015: her own brief is accepted, an empty-email brief is answered as a missing one', async () => {
          await createAuthenticatedUser({
            email: 'alice@acme.example',
            password: 'SecurePass123!',
            name: 'Alice Acme',
          })
          expect(await (await page.request.get('/briefs/300')).text()).toContain(
            'Replace the boiler at Rue Oberkampf'
          )
          const missing = await submitSiteNoteFrom(request, '/briefs/99999', 'Probe missing')
          expect(missing.status()).toBe(422)
          const missingBody = await missing.json()
          expect(
            (await submitSiteNoteFrom(request, '/briefs/300', 'Boiler model confirmed')).status()
          ).toBe(201)
          const unassigned = await submitSiteNoteFrom(request, '/briefs/302', 'Probe unassigned')
          expect(unassigned.status()).toBe(missing.status())
          expect(await unassigned.json()).toEqual(missingBody)
          const foreign = await submitSiteNoteFrom(request, '/briefs/301', 'Probe foreign')
          expect(await foreign.json()).toEqual(missingBody)
        })

        await test.step('APP-FORMS-INLINE-CREATE-014: the highest role logs a note on a project its bypass shows it', async () => {
          await createAuthenticatedEngineer({
            email: 'erin@field.example',
            password: 'SecurePass123!',
            name: 'Erin Engineer',
          })
          expect(await (await page.request.get('/projects/101')).text()).toContain('Globex payroll')
          expect(
            (await submitSiteNoteFrom(request, '/projects/99999', 'Probe missing')).status()
          ).toBe(422)
          expect(
            (
              await submitSiteNoteFrom(request, '/projects/101', 'Inverter replaced on site')
            ).status()
          ).toBe(201)
          const { rows } = await executeQuery('SELECT body FROM site_notes ORDER BY id')
          expect(rows).toEqual([
            { body: 'Boiler model confirmed' },
            { body: 'Inverter replaced on site' },
          ])
        })
      }

      // ── Story 5: an assigned engineer requests access only under a record her assignment opens

      {
        await test.step('APP-FORMS-INLINE-CREATE-ASSIGNMENT-SCOPE-REGRESSION: an assigned engineer requests access only under a record her assignment opens', async () => {
          await startServerWithSchema(vaultApp, { freshDatabase: true })
          const { user: mia } = await createAuthenticatedUser({
            email: 'mia@agency.example',
            password: 'SecurePass123!',
            name: 'Mia Member',
          })
          await executeQuery([
            `INSERT INTO clients (id, name) VALUES ('c1', 'Acme')`,
            `INSERT INTO secrets (id, label, secret_value) VALUES (7, 'Production database', 'TOPSECRET-7f3a')`,
            userAccessInsert('postgres', {
              userId: mia.id,
              tableSlug: 'clients',
              recordIds: ['c1'],
              role: 'engineer',
            }),
          ])
        })

        await test.step('APP-FORMS-INLINE-CREATE-016: a secret her assignment role cannot open is answered as a missing one', async () => {
          expect(
            (
              await submitAccessRequestFrom(request, '/clients/c1', 'Rotate the Acme API key')
            ).status()
          ).toBe(201)
          const missing = await submitAccessRequestFrom(request, '/secrets/99999', 'Probe missing')
          expect(missing.status()).toBe(422)
          const onSecret = await submitAccessRequestFrom(
            request,
            '/secrets/7',
            'Read the production password'
          )
          expect(onSecret.status()).toBe(missing.status())
          expect(await onSecret.json()).toEqual(await missing.json())
        })

        await test.step('APP-FORMS-INLINE-CREATE-017: a fault reading her assignments refuses, never errors', async () => {
          const missing = await submitAccessRequestFrom(request, '/clients/c404', 'Probe missing')
          await executeQuery(
            'ALTER TABLE system.user_access RENAME COLUMN record_ids TO record_ids_unreadable'
          )
          // Move the identity stamp, so her assignments are read again rather than
          // answered from memory (a schema change moves no row, so no trigger fires)
          await executeQuery('UPDATE system.identity_stamp SET value = value + 1 WHERE id = 1')
          const faulted = await submitAccessRequestFrom(
            request,
            '/clients/c1',
            'Renew the Acme certificate'
          )
          expect(faulted.status()).toBe(missing.status())
          expect(await faulted.json()).toEqual(await missing.json())
          const { rows } = await executeQuery('SELECT body FROM access_requests ORDER BY id')
          expect(rows).toEqual([{ body: 'Rotate the Acme API key' }])
        })
      }

      // ── Story 6: a reader comments on the essay she reads, and on no post its page would not show her
      {
        await test.step('APP-FORMS-INLINE-CREATE-COLLECTION-PIN-REGRESSION: a reader comments on the essay she reads, and on no post its page would not show her', async () => {
          await signOut()
          await startServerWithSchema(newsroomApp, { freshDatabase: true })
          await executeQuery(NEWSROOM_POSTS_SQL)
        })

        await test.step('APP-FORMS-INLINE-CREATE-018: a signed-out reader comments from a published essay', async () => {
          await page.goto('/essays/your-app-is-a-config-file')
          await expect(page.locator('input[name="post"][type="hidden"]')).toHaveValue('100')
          await page.getByLabel('Your name').fill('Jonas Richter')
          await page
            .getByLabel('Comment')
            .fill('The section on reviewable diffs convinced my team.')
          const submitted = page.waitForResponse(
            (response) =>
              response.url().includes('/api/forms/leave-comment/submissions') &&
              response.request().method() === 'POST'
          )
          await page.getByRole('button', { name: 'Send for review' }).click()
          expect((await submitted).status()).toBe(201)
        })

        await test.step('APP-FORMS-INLINE-CREATE-019: a draft, an editors-only post and a deleted post answer as a missing one', async () => {
          const missing = await postComment(request, '99999', 'Probe missing')
          expect(missing.status()).toBe(400)
          const missingBody = await missing.json()
          for (const post of ['101', '102', '103']) {
            const refused = await postComment(request, post, `Probe ${post}`)
            expect(refused.status()).toBe(400)
            expect(await refused.json()).toEqual(missingBody)
          }
        })

        await test.step('APP-FORMS-INLINE-CREATE-020: a signed-in reader is held to the same collection', async () => {
          await createAuthenticatedMember({ email: 'nadia@readers.example', name: 'Nadia Okafor' })
          expect((await postComment(request, '100', 'Bookmarked for the team.')).status()).toBe(201)
          expect((await postComment(request, '101', 'Probe draft')).status()).toBe(400)
          const { rows } = await executeQuery('SELECT body FROM comments ORDER BY id')
          expect(rows).toEqual([
            { body: 'The section on reviewable diffs convinced my team.' },
            { body: 'Bookmarked for the team.' },
          ])
        })
      }

      // ── Story 7: an expense is logged only under a project its page shows
      {
        await test.step("APP-FORMS-INLINE-CREATE-SINGLE-FILTER-PIN-REGRESSION: a site lead logs an expense under an active project's page, and under no project that page's filter leaves out", async () => {
          await signOut()
          await startServerWithSchema(fieldOfficeApp, { freshDatabase: true })
          await executeQuery(FIELD_OFFICE_PROJECTS_SQL)
        })

        await test.step('APP-FORMS-INLINE-CREATE-021: an archived project the page filters out answers as a missing one', async () => {
          expect((await logExpense(request, '100', 'Scaffold hire')).status()).toBe(201)
          const missing = await logExpense(request, '99999', 'Probe missing')
          expect(missing.status()).toBe(400)
          const archived = await logExpense(request, '101', 'Probe archived')
          expect(archived.status()).toBe(missing.status())
          expect(await archived.json()).toEqual(await missing.json())
          const { rows } = await executeQuery('SELECT label FROM expenses ORDER BY id')
          expect(rows).toEqual([{ label: 'Scaffold hire' }])
        })

        await test.step('APP-FORMS-INLINE-CREATE-027: a form placed through a reusable component accepts the project each page gives it, and answers any other as a missing one', async () => {
          await startServerWithSchema(sharedFormOfficeApp, { freshDatabase: true })
          await executeQuery([
            ...FIELD_OFFICE_PROJECTS_SQL,
            "INSERT INTO projects (id, title, status) VALUES (102, 'Lock gates', 'Paused')",
            "INSERT INTO contracts (id, title, project) VALUES (1, 'Lock gates, phase two', 102)",
          ])
          const project = page.locator('input[name="project"][type="hidden"]')
          await page.goto('/projects/100')
          await expect(project).toHaveValue('100')
          expect((await logExpense(request, '100', 'Scaffold hire')).status()).toBe(201)
          await page.goto('/contracts/1')
          await expect(project).toHaveValue('102')
          expect((await logExpense(request, '102', 'Diver, two days')).status()).toBe(201)
          const missing = await logExpense(request, '99999', 'Probe missing')
          expect(missing.status()).toBe(400)
          const archived = await logExpense(request, '101', 'Probe archived')
          expect(archived.status()).toBe(400)
          expect(await archived.json()).toEqual(await missing.json())
          const { rows } = await executeQuery('SELECT label, project FROM expenses ORDER BY id')
          expect(rows.map((row) => [row['label'], String(row['project'])])).toEqual([
            ['Scaffold hire', '100'],
            ['Diver, two days', '102'],
          ])
        })
      }

      // ── Story 8: a note is logged only from the page of a quote its submitter may list
      {
        const quotes =
          await test.step('APP-FORMS-INLINE-CREATE-REGRESSION-8: a member granted one quote of two logs quote notes from their pages', async () => {
            await signOut()
            await startServerWithSchema(quoteNotesApp, { freshDatabase: true })
            const hugo = await createAuthenticatedMember({
              email: 'hugo@atelier-nord.example',
              password: 'HugoNord1234!',
              name: 'Hugo Martin',
            })
            await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
            const ids: string[] = []
            for (const reference of ['DV-2026-0142', 'DV-2026-0072']) {
              const quote = await request.post('/api/tables/quotes/records', {
                data: { fields: { reference, amount: 9800 } },
              })
              expect(quote.status(), await quote.text()).toBe(201)
              ids.push(String(((await quote.json()) as { readonly id: string | number }).id))
            }
            const grant = await request.post('/api/tables/user_access/records', {
              data: {
                fields: {
                  user_id: hugo.user.id,
                  table_slug: 'quotes',
                  record_ids: [ids[0]],
                  role: 'accounting-read',
                },
              },
            })
            expect(grant.status(), await grant.text()).toBe(201)
            await signIn({ email: 'hugo@atelier-nord.example', password: 'HugoNord1234!' })
            return { granted: ids[0]!, kept: ids[1]! }
          })

        await test.step('APP-FORMS-INLINE-CREATE-022: a quote his list does not admit answers as a missing one, and nothing is stored', async () => {
          const onGranted = await submitQuoteNoteFrom(
            request,
            `/quotes/${quotes.granted}`,
            'Client asked for a second visit'
          )
          expect(onGranted.status()).toBe(201)
          const missing = await submitQuoteNoteFrom(
            request,
            `/quotes/${MISSING_QUOTE}`,
            'Probe missing'
          )
          expect(missing.status()).toBe(422)
          const onKept = await submitQuoteNoteFrom(request, `/quotes/${quotes.kept}`, 'Probe kept')
          expect(onKept.status()).toBe(missing.status())
          expect(await onKept.json()).toEqual(await missing.json())
          const { rows } = await executeQuery('SELECT body, quote_ref FROM quote_notes ORDER BY id')
          expect(rows).toEqual([
            { body: 'Client asked for a second visit', quote_ref: quotes.granted },
          ])
        })
      }

      // ── Story 9: a deal is filed under the person its page address names, when she may read them
      {
        await test.step('APP-FORMS-INLINE-CREATE-023: a hidden link filled from a page address parameter stores the record it names, and answers a missing or unreadable one alike', async () => {
          await signOut()
          await startServerWithSchema(agencyDealsApp, { freshDatabase: true })
          await createAuthenticatedAdmin()
          await executeQuery("INSERT INTO people (id, name) VALUES (1, 'Ada Lovelace')")
          await page.goto('/people/1')
          await expect(page.locator('input[name="person"][type="hidden"]')).toHaveValue('1')
          await page.getByLabel('Deal').fill('Analytical engine maintenance')
          const submitted = page.waitForResponse(
            (r) =>
              r.request().method() === 'POST' && r.url().includes('/api/forms/new-deal/submissions')
          )
          await page.getByRole('button', { name: 'Submit' }).click()
          expect((await submitted).status()).toBeLessThan(400)
          const missing = await postDeal(request, '999', 'Difference engine')
          expect(missing.status()).toBe(400)
          expect(await missing.text()).toContain('person')
          await createAuthenticatedMember()
          const unreadable = await postDeal(request, '1', 'Punched cards')
          expect(unreadable.status()).toBe(missing.status())
          expect(await unreadable.text()).toBe(await missing.text())
          const { rows } = await executeQuery('SELECT title FROM deals ORDER BY id')
          expect(rows.map((row) => row['title'])).toEqual(['Analytical engine maintenance'])
        })
      }

      // ── Story 10: a deal is filed under the person its query string names, when she may read them
      {
        await test.step('APP-FORMS-INLINE-CREATE-024: a hidden link filled from the query string, in the form prefill or a page inlinePrefill, stores the record it names, and answers a missing or unreadable one alike', async () => {
          await signOut()
          await startServerWithSchema(agencyDealLinksApp, { freshDatabase: true })
          await createAuthenticatedAdmin()
          await executeQuery("INSERT INTO people (id, name) VALUES (1, 'Ada Lovelace')")
          for (const [path, form, label, title] of [
            ['/deals/new?person=1', 'new-deal', 'Deal', 'Analytical engine maintenance'],
            ['/follow-ups/new?person=1', 'follow-up', 'Follow-up', 'Call about the engine'],
          ] as const) {
            await page.goto(path)
            await expect(page.locator('input[name="person"][type="hidden"]')).toHaveValue('1')
            await page.getByLabel(label).fill(title)
            const submitted = page.waitForResponse(
              (r) =>
                r.request().method() === 'POST' &&
                r.url().includes(`/api/forms/${form}/submissions`)
            )
            await page.getByRole('button', { name: 'Submit' }).click()
            expect((await submitted).status()).toBeLessThan(400)
          }
          await createAuthenticatedMember()
          for (const form of ['new-deal', 'follow-up'] as const) {
            const missing = await postLinkedDeal(request, form, '999', 'Difference engine')
            const unreadable = await postLinkedDeal(request, form, '1', 'Punched cards')
            expect(missing.status()).toBe(400)
            expect(await missing.text()).toContain('person')
            expect(unreadable.status()).toBe(missing.status())
            expect(await unreadable.text()).toBe(await missing.text())
          }
          const { rows } = await executeQuery('SELECT title FROM deals ORDER BY id')
          expect(rows.map((row) => row['title'])).toEqual([
            'Analytical engine maintenance',
            'Call about the engine',
          ])
        })
      }

      // ── Story 11: a refused hidden link costs the same whatever it names
      {
        await test.step('APP-FORMS-INLINE-CREATE-025: a hidden link naming a record its submitter may not read is refused at the same cost as one naming a record that does not exist, counted in database statements', async () => {
          await signOut()
          await startServerWithSchema(agencyDealsApp, {
            env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
            freshDatabase: true,
          })
          await executeQuery("INSERT INTO people (id, name) VALUES (1, 'Ada Lovelace')")
          await createAuthenticatedMember()
          expect((await postDeal(request, '998', 'Warm-up')).status()).toBe(400)
          const missingCost = await refusedDealLiveThenAgain(request, '999')
          const unreadableCost = await refusedDealLiveThenAgain(request, '1')
          expect(missingCost.status).toBe(400)
          expect(unreadableCost.status).toBe(missingCost.status)
          expect(unreadableCost.body).toBe(missingCost.body)
          expect(missingCost.live).toBeGreaterThan(0)
          expect(unreadableCost.live).toBe(missingCost.live)
          expect(unreadableCost.again).toBe(missingCost.again)
          expect((await executeQuery('SELECT id FROM deals')).rows).toEqual([])
        })
      }

      // ── Story 12: a hidden link with its own option source accepts the rows it offers
      {
        await test.step('APP-FORMS-INLINE-CREATE-026: a hidden link filled from the page address whose field lists an option source stores any row that source offers, whoever submits, and answers a row the source leaves out exactly as a missing one, at the same cost', async () => {
          await signOut()
          await startServerWithSchema(agencyOfferedDealsApp, {
            env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
            freshDatabase: true,
          })
          await executeQuery(
            "INSERT INTO people (id, name, active) VALUES (1, 'Ada Lovelace', true), (2, 'Charles Babbage', false)"
          )
          await createAuthenticatedMember()
          await page.goto('/people/1')
          await expect(page.locator('input[name="person"][type="hidden"]')).toHaveValue('1')
          await page.getByLabel('Deal').fill('Analytical engine maintenance')
          const submitted = page.waitForResponse(
            (r) =>
              r.request().method() === 'POST' && r.url().includes('/api/forms/new-deal/submissions')
          )
          await page.getByRole('button', { name: 'Submit' }).click()
          expect((await submitted).status()).toBeLessThan(400)
          expect((await postDeal(request, '998', 'Warm-up')).status()).toBe(400)
          const absentCost = await refusedDealLiveThenAgain(request, '999')
          const withheldCost = await refusedDealLiveThenAgain(request, '2')
          expect(withheldCost.status).toBe(absentCost.status)
          expect(withheldCost.body).toBe(absentCost.body)
          expect(withheldCost.live).toBe(absentCost.live)
          expect(withheldCost.again).toBe(absentCost.again)
          const { rows } = await executeQuery('SELECT title FROM deals ORDER BY id')
          expect(rows.map((row) => row['title'])).toEqual(['Analytical engine maintenance'])
        })
      }
    }
  )

  // -- inlinePrefill accepts the platform-wide `$record.<field>` token
  //
  // `$record.<field>` is the platform's per-record substitution token: table filters, image/url
  // bindings, and `onSuccess.navigate` paths use it (see
  // `src/domain/models/app/pages/substitute-record-vars.ts` and `src/domain/kernel/url/url.ts`).
  // Inside `inlinePrefill` it resolves identically to `$parent.<field>` (above), against the host
  // page's `dataSource: { mode: 'single' }` record. --

  const recordTokenProjectsTable = {
    id: 11,
    name: 'rt_projects',
    fields: [
      { id: 1, name: 'name', type: 'single-line-text' as const },
      { id: 2, name: 'code', type: 'single-line-text' as const },
    ],
  }

  const recordTokenTicketsTable = {
    id: 12,
    name: 'rt_tickets',
    fields: [
      { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
      { id: 2, name: 'project_id', type: 'single-line-text' as const },
      { id: 3, name: 'project_code', type: 'single-line-text' as const },
    ],
  }

  const recordTokenForm = {
    id: 11,
    name: 'rt-new-ticket',
    title: 'New Ticket',
    submitTo: { table: 'rt_tickets' },
    fields: [
      { kind: 'table-field' as const, column: 'title', required: true },
      { kind: 'table-field' as const, column: 'project_id' },
      { kind: 'table-field' as const, column: 'project_code' },
    ],
  }

  test(
    'APP-FORMS-INLINE-CREATE-006: locked $record.id prefill renders a hidden input with the resolved host-record id',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, request }) => {
      // GIVEN: A project detail page embedding a new-ticket form whose locked
      // inlinePrefill uses the platform-wide `$record.id` token.
      await startServerWithSchema({
        name: 'inline-record-token-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [recordTokenProjectsTable, recordTokenTicketsTable],
        forms: [recordTokenForm],
        pages: [
          {
            name: 'project-detail',
            path: '/rt-projects/:id',
            access: 'authenticated',
            components: [
              {
                type: 'form',
                formRef: 'rt-new-ticket',
                inlinePrefill: {
                  prefill: { project_id: '$record.id' },
                  lockPrefill: true,
                },
              },
            ],
            dataSource: { table: 'rt_projects', mode: 'single', param: 'id' },
          },
        ],
      } as never)

      await createAuthenticatedUser({
        email: 'alice-rt@example.com',
        password: 'SecurePass123!',
        name: 'Alice',
      })

      await executeQuery("INSERT INTO rt_projects (id, name, code) VALUES (1, 'Alpha', 'ALP')")

      // WHEN: Visiting the project detail page
      await page.goto('/rt-projects/1')

      // THEN: The hidden input carries the RESOLVED host-record id ("1"), not
      // the literal token "$record.id".
      await expect(page.locator('input[name="project_id"][type="hidden"]')).toHaveValue('1')

      // AND: a UI-driven submit creates the ticket with the FK set
      await page.locator('input[name="title"]').fill('UI submission')
      // Embedded formRefs submit via the async client runtime: await the

      // submissions POST so the write commits before any follow-up read.

      const submitted = page.waitForResponse(
        (r) => r.url().includes('/submissions') && r.request().method() === 'POST'
      )

      await page.locator('button[type="submit"]').click()

      await submitted

      const list = await request.get('/api/tables/rt_tickets/records')
      const body = await list.json()
      const created = body.records.find(
        (r: { fields: { title: string } }) => r.fields.title === 'UI submission'
      )
      expect(created?.fields.project_id).toBe('1')
    }
  )

  test(
    'APP-FORMS-INLINE-CREATE-007: locked $record.<non-id-field> prefill resolves a non-id host-record column',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, request }) => {
      // GIVEN: A project detail page embedding a new-ticket form whose locked
      // inlinePrefill copies a NON-id column of the host record via
      // `$record.code`.
      await startServerWithSchema({
        name: 'inline-record-field-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [recordTokenProjectsTable, recordTokenTicketsTable],
        forms: [recordTokenForm],
        pages: [
          {
            name: 'project-detail',
            path: '/rt-projects/:id',
            access: 'authenticated',
            components: [
              {
                type: 'form',
                formRef: 'rt-new-ticket',
                inlinePrefill: {
                  prefill: { project_code: '$record.code' },
                  lockPrefill: true,
                },
              },
            ],
            dataSource: { table: 'rt_projects', mode: 'single', param: 'id' },
          },
        ],
      } as never)

      await createAuthenticatedUser({
        email: 'bob-rt@example.com',
        password: 'SecurePass123!',
        name: 'Bob',
      })

      await executeQuery("INSERT INTO rt_projects (id, name, code) VALUES (1, 'Alpha', 'ALP')")

      // WHEN: Visiting the project detail page
      await page.goto('/rt-projects/1')

      // THEN: The hidden input carries the RESOLVED non-id column value ("ALP"),
      // not the literal token "$record.code".
      await expect(page.locator('input[name="project_code"][type="hidden"]')).toHaveValue('ALP')

      // AND: a UI submit persists the resolved non-id column value
      await page.locator('input[name="title"]').fill('Code submission')
      // Embedded formRefs submit via the async client runtime: await the

      // submissions POST so the write commits before any follow-up read.

      const submitted = page.waitForResponse(
        (r) => r.url().includes('/submissions') && r.request().method() === 'POST'
      )

      await page.locator('button[type="submit"]').click()

      await submitted

      const list = await request.get('/api/tables/rt_tickets/records')
      const body = await list.json()
      const created = body.records.find(
        (r: { fields: { title: string } }) => r.fields.title === 'Code submission'
      )
      expect(created?.fields.project_code).toBe('ALP')
    }
  )

  // ──────────────────────────────────────────────────────────────────────────
  // Where the embed sits — a container, a tab panel, a dialog
  //
  // A record page places its "log an interaction" form wherever it reads best.
  // The contract holds in every placement: `$parent.*` resolves against the page
  // record, a locked prefill rides in a hidden input, and the child is created linked
  // to the parent.
  // ──────────────────────────────────────────────────────────────────────────

  const crmPeopleTable = {
    id: 21,
    name: 'crm_people',
    fields: [{ id: 1, name: 'full_name', type: 'single-line-text' as const, required: true }],
    // The interactions form offers people by name, so the name is public.
    permissions: {
      read: 'all' as const,
      comment: 'all' as const,
      create: 'all' as const,
      update: 'all' as const,
      delete: 'all' as const,
      fields: [{ field: 'full_name', read: 'all' as const }],
    },
  }

  const crmInteractionsTable = {
    id: 22,
    name: 'crm_interactions',
    fields: [
      { id: 1, name: 'summary', type: 'single-line-text' as const, required: true },
      {
        id: 2,
        name: 'person',
        type: 'relationship' as const,
        relatedTable: 'crm_people',
        displayField: 'full_name',
      },
    ],
    permissions: {
      read: 'all',
      comment: 'all',
      create: 'all',
      update: 'all',
      delete: 'all',
    } as const,
  }

  /** The "log an interaction" form every placement below places with formRef. */
  const logInteractionDefinition = {
    id: 21,
    name: 'log-interaction',
    title: 'Log an interaction',
    submitTo: { table: 'crm_interactions' },
    display: { submitLabel: 'Log interaction' },
    fields: [
      { kind: 'table-field' as const, column: 'summary', label: 'Summary', required: true },
      { kind: 'table-field' as const, column: 'person' },
    ],
  }

  /** The page component placing it, its `person` link locked to `$parent.id`. */
  const logInteractionForm = {
    type: 'form' as const,
    props: { id: 'log-interaction-form' },
    formRef: 'log-interaction',
    inlinePrefill: { prefill: { person: '$parent.id' }, lockPrefill: true },
  }

  /** The person record page, `/people/:id`, holding `components`. */
  type PageComponents = NonNullable<AppEncoded['pages']>[number]['components']

  function personPageApp(name: string, components: PageComponents): AppEncoded {
    return {
      name,
      tables: [crmPeopleTable, crmInteractionsTable],
      forms: [logInteractionDefinition],
      pages: [
        {
          name: 'person-detail',
          path: '/people/:id',
          dataSource: { table: 'crm_people', mode: 'single' as const, param: 'id' },
          components,
        },
      ],
    }
  }

  test(
    'APP-FORMS-INLINE-CREATE-008: a form placed with formRef in a container prefills $parent.id and creates the child linked to the page record',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: Ada's person page holds, inside a container, the interactions
      // form placed with formRef, its `person` link locked to `$parent.id`
      await startServerWithSchema(
        personPageApp('inline-crud-container-app', [
          { type: 'container', children: [logInteractionForm] },
        ])
      )
      await executeQuery(
        "INSERT INTO crm_people (id, full_name) VALUES (7, 'Ada Lovelace'), (8, 'Grace Hopper')"
      )

      // WHEN: Ada's page is opened
      await page.goto('/people/7')

      // THEN: the locked link rides in a hidden input carrying Ada's id
      await expect(page.locator('input[name="person"][type="hidden"]')).toHaveValue('7')

      // WHEN: an interaction is logged from the form
      await page.getByLabel('Summary').fill('Intro call about the analytical engine')
      const created = page.waitForResponse(
        (r) =>
          r.url().includes('/api/forms/log-interaction/submissions') &&
          r.request().method() === 'POST'
      )
      await page.getByRole('button', { name: 'Log interaction' }).click()

      // THEN: the create succeeds, and the new interaction is linked to Ada
      expect((await created).ok()).toBe(true)
      const rows = await executeQuery(
        "SELECT person FROM crm_interactions WHERE summary = 'Intro call about the analytical engine'"
      )
      expect(rows.rows).toHaveLength(1)
      expect(String(rows.rows[0]?.person)).toBe('7')
    }
  )

  test(
    'APP-FORMS-INLINE-CREATE-009: a form placed with formRef in a tab panel prefills $parent.id and creates the child linked to the page record',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: Grace's person page whose "Activity" tab places the same form,
      // locked to `$parent.id`
      await startServerWithSchema(
        personPageApp('inline-crud-tabs-app', [
          {
            type: 'tabs',
            defaultTab: 'activity',
            panels: [
              { id: 'activity', label: 'Activity' },
              { id: 'details', label: 'Details' },
            ],
            children: [
              logInteractionForm,
              { type: 'text', element: 'p', content: 'Contact details live here.' },
            ],
          },
        ])
      )
      await executeQuery(
        "INSERT INTO crm_people (id, full_name) VALUES (7, 'Ada Lovelace'), (8, 'Grace Hopper')"
      )

      // WHEN: Grace's page is opened on its Activity tab
      await page.goto('/people/8')
      const panel = page.getByRole('tabpanel', { name: 'Activity' })

      // THEN: the locked link inside the panel carries Grace's id
      await expect(panel.locator('input[name="person"][type="hidden"]')).toHaveValue('8')

      // WHEN: an interaction is logged from the panel's form
      await panel.getByLabel('Summary').fill('Follow-up on the compiler demo')
      const created = page.waitForResponse(
        (r) =>
          r.url().includes('/api/forms/log-interaction/submissions') &&
          r.request().method() === 'POST'
      )
      await panel.getByRole('button', { name: 'Log interaction' }).click()

      // THEN: the create succeeds, and the new interaction is linked to Grace
      expect((await created).ok()).toBe(true)
      const rows = await executeQuery(
        "SELECT person FROM crm_interactions WHERE summary = 'Follow-up on the compiler demo'"
      )
      expect(rows.rows).toHaveLength(1)
      expect(String(rows.rows[0]?.person)).toBe('8')
    }
  )

  test(
    'APP-FORMS-INLINE-CREATE-010: a form placed with formRef in a dialog prefills $parent.id and creates the child linked to the page record',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: Ada's person page with a "Log interaction" button opening a
      // dialog that places the same form, locked to `$parent.id`
      await startServerWithSchema(
        personPageApp('inline-crud-dialog-app', [
          {
            type: 'button',
            content: 'New interaction',
            props: {
              id: 'new-interaction-btn',
              interactions: { click: { modal: 'log-interaction-dialog' } },
            },
          },
          {
            type: 'dialog',
            props: { id: 'log-interaction-dialog', title: 'Log an interaction' },
            children: [logInteractionForm],
          },
        ])
      )
      await executeQuery(
        "INSERT INTO crm_people (id, full_name) VALUES (7, 'Ada Lovelace'), (8, 'Grace Hopper')"
      )

      // WHEN: Ada's page is opened and the dialog is opened from its button
      await page.goto('/people/7')
      await page.getByRole('button', { name: 'New interaction' }).click()
      const dialog = page.getByRole('dialog', { name: 'Log an interaction' })
      await expect(dialog).toBeVisible()

      // THEN: the locked link inside the dialog carries Ada's id
      await expect(dialog.locator('input[name="person"][type="hidden"]')).toHaveValue('7')

      // WHEN: an interaction is logged from the dialog's form
      await dialog.getByLabel('Summary').fill('Sent the Bernoulli notes')
      const created = page.waitForResponse(
        (r) =>
          r.url().includes('/api/forms/log-interaction/submissions') &&
          r.request().method() === 'POST'
      )
      await dialog.getByRole('button', { name: 'Log interaction' }).click()

      // THEN: the create succeeds, and the new interaction is linked to Ada
      expect((await created).ok()).toBe(true)
      const rows = await executeQuery(
        "SELECT person FROM crm_interactions WHERE summary = 'Sent the Bernoulli notes'"
      )
      expect(rows.rows).toHaveLength(1)
      expect(String(rows.rows[0]?.person)).toBe('7')
    }
  )
})

/**
 * Submit the report-issue form as posted from the page at `path` (its Referer),
 * naming Alice's own live project, so only the page record differs.
 */
const submitFrom = (request: APIRequestContext, path: string, title: string) =>
  request.post('/api/forms/report-issue/submissions', {
    headers: { referer: path },
    data: { title, project: '100' },
  })

/**
 * Submit the log-note form as posted from the account page at `path` (its
 * Referer). The note's account reference is a plain text column, so no link
 * check stands between the submission and the page-record revalidation.
 */
const submitNoteFrom = (request: APIRequestContext, path: string, body: string) =>
  request.post('/api/forms/log-note/submissions', {
    headers: { referer: path },
    data: { body, account_ref: path.split('/').at(-1) },
  })

/**
 * A hidden link is pinned to the page record its submitter may open
 * (`APP-FORMS-INLINE-CREATE-011`, DEC-240).
 *
 * A client portal: each client reads only their own projects (a row-level
 * rule on `owner`), and a project page carries a "Report an issue" form whose
 * `project` link is hidden in the form's own declaration and filled from the
 * page's record. The form writes with its own authority, so the hidden input is pinned.
 *
 * A config-hidden link accepts only a value the server itself would have
 * rendered into it for this submitter: here, the id of a project whose page
 * she may open — judged at submission, by her own read rules. Anything else is
 * answered exactly as a project that does not exist, and nothing is stored.
 *
 * The page record a locked prefill names is revalidated the same way
 * (`APP-FORMS-INLINE-CREATE-012`): a parent she may not read, or one in the
 * trash, is answered exactly as a parent that does not exist. The same holds
 * when the table's read grant, not a row rule, keeps her out
 * (`APP-FORMS-INLINE-CREATE-013`).
 */
test.describe('US-FORMS-INLINE-RELATIONSHIP-CREATE: a hidden link names a record its submitter may open', () => {
  test(
    'APP-FORMS-INLINE-CREATE-011: a hidden link filled from the page record accepts only a record its submitter may open, judged at submission',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: two clients, each owning one project, and Alice signed in
      await startServerWithSchema(portalApp)
      const { user: bob } = await createAuthenticatedUser({
        email: 'bob@globex.example',
        password: 'SecurePass123!',
        name: 'Bob Globex',
      })
      const { user: alice } = await createAuthenticatedUser({
        email: 'alice@acme.example',
        password: 'SecurePass123!',
        name: 'Alice Acme',
      })
      await executeQuery(
        `INSERT INTO projects (id, name, owner) VALUES (100, 'Acme checkout', $1), (101, 'Globex payroll', $2)`,
        [alice.id, bob.id]
      )

      // AND (control): her project page carries its own id in the hidden input
      await page.goto('/projects/100')
      await expect(page.locator('input[name="project"][type="hidden"]')).toHaveValue('100')

      // WHEN (control): she reports an issue on her own project
      const own = await request.post('/api/forms/report-issue/submissions', {
        data: { title: 'Card payments time out', project: '100' },
      })

      // THEN: the ticket is stored under her project
      expect(own.status()).toBe(201)

      // WHEN: she posts a project id that does not exist
      const missing = await request.post('/api/forms/report-issue/submissions', {
        data: { title: 'Probe', project: '99999' },
      })
      expect(missing.status()).toBe(400)

      // WHEN: she replaces the hidden value with Bob's project
      const foreign = await request.post('/api/forms/report-issue/submissions', {
        data: { title: 'Payroll export is empty', project: '101' },
      })

      // THEN: the answer is exactly the missing project's, status and body
      expect(foreign.status()).toBe(missing.status())
      expect(await foreign.json()).toEqual(await missing.json())

      // WHEN: her project is handed over to Bob, and she submits the page she still has open
      await executeQuery(`UPDATE projects SET owner = $1 WHERE id = 100`, [bob.id])
      const revoked = await request.post('/api/forms/report-issue/submissions', {
        data: { title: 'Refunds show twice', project: '100' },
      })

      // THEN: the pin is judged at submission, not at render — refused as a missing project
      expect(revoked.status()).toBe(missing.status())
      expect(await revoked.json()).toEqual(await missing.json())

      // AND: only the ticket filed on her own project exists
      const { rows } = await executeQuery('SELECT title, project FROM tickets ORDER BY id')
      expect(rows.map((row) => [row['title'], String(row['project'])])).toEqual([
        ['Card payments time out', '100'],
      ])
    }
  )

  test(
    'APP-FORMS-INLINE-CREATE-012: the page record a submission names is revalidated as its submitter reads it, so a hidden or trashed one answers as a missing one',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Bob owns one project; Alice owns two, one of them in the trash
      await startServerWithSchema(portalApp)
      const { user: bob } = await createAuthenticatedUser({
        email: 'bob@globex.example',
        password: 'SecurePass123!',
        name: 'Bob Globex',
      })
      const { user: alice } = await createAuthenticatedUser({
        email: 'alice@acme.example',
        password: 'SecurePass123!',
        name: 'Alice Acme',
      })
      await executeQuery(
        `INSERT INTO projects (id, name, owner) VALUES (100, 'Acme checkout', $1), (101, 'Globex payroll', $2), (102, 'Acme archive', $1)`,
        [alice.id, bob.id]
      )
      await executeQuery(`UPDATE projects SET deleted_at = CURRENT_TIMESTAMP WHERE id = 102`)

      // WHEN (control): she submits from her own live project's page
      const own = await submitFrom(request, '/projects/100', 'Card payments time out')

      // THEN: the ticket is stored
      expect(own.status()).toBe(201)

      // WHEN: she submits from the page of a project that does not exist
      const missing = await submitFrom(request, '/projects/99999', 'Probe missing')
      expect(missing.status()).toBe(422)
      const missingBody = await missing.json()

      // WHEN: she submits from the page of Bob's project, which she may not read
      const hidden = await submitFrom(request, '/projects/101', 'Probe hidden')

      // THEN: the answer is exactly the missing project's, status and body
      expect(hidden.status()).toBe(missing.status())
      expect(await hidden.json()).toEqual(missingBody)

      // WHEN: she submits from the page of her own project now in the trash
      const trashed = await submitFrom(request, '/projects/102', 'Probe trashed')

      // THEN: a trashed parent is refused exactly as a missing one
      expect(trashed.status()).toBe(missing.status())
      expect(await trashed.json()).toEqual(missingBody)

      // AND: only the control ticket was stored
      const { rows } = await executeQuery('SELECT title FROM tickets ORDER BY id')
      expect(rows).toEqual([{ title: 'Card payments time out' }])
    }
  )

  test(
    'APP-FORMS-INLINE-CREATE-013: a page record whose table the submitter may not read answers exactly as a missing one',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: an account whose table members may read and viewers may not
      await startServerWithSchema(portalApp)
      await executeQuery(`INSERT INTO accounts (id, name) VALUES (200, 'Northwind Traders')`)

      // AND (control): Maya, a member the read grant admits, logs a note from its page
      await createAuthenticatedUser({
        email: 'maya@desk.example',
        password: 'SecurePass123!',
        name: 'Maya Member',
      })
      const admitted = await submitNoteFrom(request, '/accounts/200', 'Renewal call booked')

      // THEN: the note is stored
      expect(admitted.status()).toBe(201)

      // WHEN: Victor, a viewer the read grant leaves out, submits from a missing account's page
      await createAuthenticatedViewer({ email: 'victor@desk.example', name: 'Victor Viewer' })
      const missing = await submitNoteFrom(request, '/accounts/99999', 'Probe missing')
      expect(missing.status()).toBe(422)
      const missingBody = await missing.json()

      // WHEN: he submits from the page of the account that exists
      const hidden = await submitNoteFrom(request, '/accounts/200', 'Probe hidden')

      // THEN: the answer is exactly the missing account's, status and body
      expect(hidden.status()).toBe(missing.status())
      expect(await hidden.json()).toEqual(missingBody)

      // AND: only the member's note was stored
      const { rows } = await executeQuery('SELECT body FROM account_notes ORDER BY id')
      expect(rows).toEqual([{ body: 'Renewal call booked' }])
    }
  )
})

/**
 * Post the site-note form as submitted from the record page at `path` (its
 * Referer). The note's reference to the page record is a plain text column, so
 * no link check stands between the submission and the page-record revalidation.
 */
const submitSiteNoteFrom = (request: APIRequestContext, path: string, body: string) =>
  request.post('/api/forms/log-site-note/submissions', {
    headers: { referer: path },
    data: { body, parent_ref: path.split('/').at(-1) },
  })

/**
 * The page record is revalidated as the WHOLE of its submitter reads it
 * (`APP-FORMS-INLINE-CREATE-014`, `-015`).
 *
 * A field-service company: a project belongs to its owner, and a site brief to
 * the person whose email address it carries. `engineer` is the app's highest
 * role (level 80), so it reads every project as the built-in `admin` would.
 * Each record page embeds the same locked "Log a site note" form.
 *
 * The page that drew the record judged it against her full session — her role
 * as the app ranks it and her email address. The submission must judge it
 * against the same person: a parent the page showed her is accepted, and a
 * parent the page hid from her is answered exactly as a missing one.
 */
test.describe('US-FORMS-INLINE-RELATIONSHIP-CREATE: the page record is revalidated as the whole of its submitter reads it', () => {
  test(
    'APP-FORMS-INLINE-CREATE-014: a page record the highest role of the app reads through its bypass of row-level rules is accepted, as the page showed it',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedEngineer,
    }) => {
      // GIVEN: Bob owns a project, and Erin — an engineer, the app's highest
      // role — is signed in
      await startServerWithSchema(fieldServiceApp)
      const { user: bob } = await createAuthenticatedUser({
        email: 'bob@globex.example',
        password: 'SecurePass123!',
        name: 'Bob Globex',
      })
      await executeQuery(
        `INSERT INTO projects (id, name, owner) VALUES (101, 'Globex payroll', $1)`,
        [bob.id]
      )
      await createAuthenticatedEngineer({
        email: 'erin@field.example',
        password: 'SecurePass123!',
        name: 'Erin Engineer',
      })

      // AND (control): the records API and the project page both show her Bob's project
      expect((await request.get('/api/tables/projects/records/101')).status()).toBe(200)
      const projectPage = await page.request.get('/projects/101')
      expect(projectPage.status()).toBe(200)
      expect(await projectPage.text()).toContain('Globex payroll')

      // AND (control): a note logged from a missing project's page is refused
      const missing = await submitSiteNoteFrom(request, '/projects/99999', 'Probe missing')
      expect(missing.status()).toBe(422)

      // WHEN: she logs a note from Bob's project page, which she has open
      const logged = await submitSiteNoteFrom(request, '/projects/101', 'Inverter replaced on site')

      // THEN: the note is accepted and stored against Bob's project
      expect(logged.status()).toBe(201)
      const { rows } = await executeQuery('SELECT body, parent_ref FROM site_notes ORDER BY id')
      expect(rows).toEqual([{ body: 'Inverter replaced on site', parent_ref: '101' }])
    }
  )

  test(
    'APP-FORMS-INLINE-CREATE-015: under a rule naming the email of the submitter, her own page record is accepted and one with an empty email is answered as a missing one',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: three site briefs — Alice's, Bob's, and one nobody's email is on
      await startServerWithSchema(fieldServiceApp)
      await executeQuery(
        `INSERT INTO site_briefs (id, title, owner_email) VALUES
          (300, 'Replace the boiler at Rue Oberkampf', 'alice@acme.example'),
          (301, 'Survey the Globex roof', 'bob@globex.example'),
          (302, 'Unassigned warehouse inspection', '')`
      )
      await createAuthenticatedUser({
        email: 'alice@acme.example',
        password: 'SecurePass123!',
        name: 'Alice Acme',
      })

      // AND (control): the brief page shows Alice her own brief and hides the unassigned one
      const ownPage = await page.request.get('/briefs/300')
      expect(ownPage.status()).toBe(200)
      expect(await ownPage.text()).toContain('Replace the boiler at Rue Oberkampf')
      expect((await page.request.get('/briefs/302')).status()).toBe(404)

      // AND (control): a note logged from a missing brief's page is refused
      const missing = await submitSiteNoteFrom(request, '/briefs/99999', 'Probe missing')
      expect(missing.status()).toBe(422)
      const missingBody = await missing.json()

      // WHEN: she logs a note from her own brief's page
      const own = await submitSiteNoteFrom(request, '/briefs/300', 'Boiler model confirmed')

      // THEN: the note is accepted
      expect(own.status()).toBe(201)

      // WHEN: she logs notes from the unassigned brief's page and from Bob's
      const unassigned = await submitSiteNoteFrom(request, '/briefs/302', 'Probe unassigned')
      const foreign = await submitSiteNoteFrom(request, '/briefs/301', 'Probe foreign')

      // THEN: both are answered exactly as the missing brief, status and body
      expect(unassigned.status()).toBe(missing.status())
      expect(await unassigned.json()).toEqual(missingBody)
      expect(foreign.status()).toBe(missing.status())
      expect(await foreign.json()).toEqual(missingBody)

      // AND: only the note on her own brief was stored
      const { rows } = await executeQuery('SELECT body, parent_ref FROM site_notes ORDER BY id')
      expect(rows).toEqual([{ body: 'Boiler model confirmed', parent_ref: '300' }])
    }
  )
})

/**
 * Post the access-request form as submitted from the record page at `path` (its
 * Referer); the reference to the page record is a plain text column.
 */
const submitAccessRequestFrom = (request: APIRequestContext, path: string, body: string) =>
  request.post('/api/forms/request-access/submissions', {
    headers: { referer: path },
    data: { body, parent_ref: path.split('/').at(-1) },
  })

/**
 * An assignment's role counts on a table with row-level rules, and nowhere else
 * (`APP-FORMS-INLINE-CREATE-016`, `-017`).
 *
 * An agency's vault: `engineer` is an ordinary custom role (level 40). Clients
 * are scoped by assignment, so a member assigned a client as an `engineer`
 * reads that client — the `clients` table declares a row-level rule, and the
 * records API counts her assignment role there. The `secrets` table grants
 * `read` to `engineer` and declares no rule, so the records API does NOT count
 * her assignment role there: to the API, the secret is missing. The hosted form
 * revalidating a secret's page must answer as the API does.
 *
 * Her assignments are read to judge the client rule; a fault reading them
 * refuses the submission as a missing record would, and never errors it.
 */
test.describe('US-FORMS-INLINE-RELATIONSHIP-CREATE: an assignment role opens only tables with row-level rules', () => {
  test(
    'APP-FORMS-INLINE-CREATE-016: a page record of a table with no row-level rule, readable only through a role her assignment gives on another table, is answered as a missing one',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Mia, a member assigned the client Acme as an engineer, and a
      // secret the vault grants to engineers
      await startServerWithSchema(vaultApp)
      const { user: mia } = await createAuthenticatedUser({
        email: 'mia@agency.example',
        password: 'SecurePass123!',
        name: 'Mia Member',
      })
      await executeQuery([
        `INSERT INTO clients (id, name) VALUES ('c1', 'Acme')`,
        `INSERT INTO secrets (id, label, secret_value) VALUES (7, 'Production database', 'TOPSECRET-7f3a')`,
        userAccessInsert('postgres', {
          userId: mia.id,
          tableSlug: 'clients',
          recordIds: ['c1'],
          role: 'engineer',
        }),
      ])

      // AND (control): the records API opens her the client and answers the secret as missing
      expect((await request.get('/api/tables/clients/records/c1')).status()).toBe(200)
      expect((await request.get('/api/tables/secrets/records/7')).status()).toBe(404)

      // AND (control): her assignment applies on the client's page, a table with a row-level rule
      const onClient = await submitAccessRequestFrom(
        request,
        '/clients/c1',
        'Rotate the Acme API key'
      )
      expect(onClient.status()).toBe(201)

      // AND (control): a request from a missing secret's page is refused
      const missing = await submitAccessRequestFrom(request, '/secrets/99999', 'Probe missing')
      expect(missing.status()).toBe(422)

      // WHEN: she submits from the secret's page
      const onSecret = await submitAccessRequestFrom(
        request,
        '/secrets/7',
        'Read the production password'
      )

      // THEN: the answer is exactly the missing secret's, status and body
      expect(onSecret.status()).toBe(missing.status())
      expect(await onSecret.json()).toEqual(await missing.json())

      // AND: only the request on her client was stored
      const { rows } = await executeQuery(
        'SELECT body, parent_ref FROM access_requests ORDER BY id'
      )
      expect(rows).toEqual([{ body: 'Rotate the Acme API key', parent_ref: 'c1' }])
    }
  )

  test(
    'APP-FORMS-INLINE-CREATE-017: a fault reading the assignments of the submitter refuses the page record as a missing one, never as a server error',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Mia, assigned the client Acme as an engineer
      await startServerWithSchema(vaultApp)
      const { user: mia } = await createAuthenticatedUser({
        email: 'mia@agency.example',
        password: 'SecurePass123!',
        name: 'Mia Member',
      })
      await executeQuery([
        `INSERT INTO clients (id, name) VALUES ('c1', 'Acme')`,
        userAccessInsert('postgres', {
          userId: mia.id,
          tableSlug: 'clients',
          recordIds: ['c1'],
          role: 'engineer',
        }),
      ])

      // AND (control): her request from Acme's page is accepted while her assignments read
      expect(
        (await submitAccessRequestFrom(request, '/clients/c1', 'Rotate the Acme API key')).status()
      ).toBe(201)
      const missing = await submitAccessRequestFrom(request, '/clients/c404', 'Probe missing')
      expect(missing.status()).toBe(422)

      // WHEN: reading her assigned record ids starts to fail, and she submits again
      // (the server logs `column "record_ids" does not exist` here: that line is expected)
      await executeQuery(
        'ALTER TABLE system.user_access RENAME COLUMN record_ids TO record_ids_unreadable'
      )
      // Move the identity stamp, so her assignments are read again rather than
      // answered from memory (a schema change moves no row, so no trigger fires)
      await executeQuery('UPDATE system.identity_stamp SET value = value + 1 WHERE id = 1')
      const faulted = await submitAccessRequestFrom(
        request,
        '/clients/c1',
        'Renew the Acme certificate'
      )

      // THEN: the submission is refused exactly as a missing client is — never a server error
      expect(faulted.status()).toBe(missing.status())
      expect(await faulted.json()).toEqual(await missing.json())

      // AND: nothing was stored for the faulted submission
      const { rows } = await executeQuery('SELECT body FROM access_requests ORDER BY id')
      expect(rows).toEqual([{ body: 'Rotate the Acme API key' }])
    }
  )
})

/**
 * A hidden link filled from a COLLECTION page (`APP-FORMS-INLINE-CREATE-018`
 * … `-020`).
 *
 * A collection page draws its `$parent` from the record its address names, so the
 * comment form under an essay renders that essay's id into its hidden `post` link, and
 * the submission accepts it there.
 *
 * A collection page shows a record only when the collection's own `filter`
 * admits it AND its submitter may read it. The submission accepts exactly the
 * records the page would show her, judged at submission: a draft the
 * collection leaves out (even though its table is open to her), a post the
 * table's row rule keeps from her, and a deleted post are each answered
 * exactly as a post that does not exist, and nothing is stored.
 *
 * A small newsroom: posts are public to read, except the ones written for the
 * editors (a row rule on `audience`); its essay pages show the Published ones.
 */
const newsroomApp = {
  name: 'newsroom',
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
        {
          id: 4,
          name: 'audience',
          type: 'single-select' as const,
          options: ['Everyone', 'Editors'],
        },
      ],
      permissions: { read: 'all' as const, create: ['admin'] },
      rowLevelPermissions: {
        read: { when: { field: 'audience', operator: 'eq' as const, value: 'Everyone' } },
      },
    },
    {
      id: 2,
      name: 'comments',
      fields: [
        {
          id: 1,
          name: 'post',
          type: 'relationship' as const,
          relatedTable: 'posts',
          relationType: 'many-to-one' as const,
          required: true,
        },
        { id: 2, name: 'author_name', type: 'single-line-text' as const, required: true },
        { id: 3, name: 'body', type: 'long-text' as const, required: true },
      ],
      permissions: { read: ['admin'] },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'leave-comment',
      title: 'Leave a comment',
      access: { require: 'all' as const },
      submitTo: { table: 'comments' },
      display: { submitLabel: 'Send for review' },
      fields: [
        { kind: 'table-field' as const, column: 'author_name', label: 'Your name', required: true },
        { kind: 'table-field' as const, column: 'body', label: 'Comment', required: true },
        { kind: 'table-field' as const, column: 'post', hidden: true },
      ],
    },
  ],
  pages: [
    {
      name: 'essay',
      path: '/essays/:slug',
      collection: {
        table: 'posts',
        slugField: 'slug',
        filter: [{ field: 'status', operator: 'eq' as const, value: 'Published' }],
      },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.title' },
        {
          type: 'form' as const,
          formRef: 'leave-comment',
          inlinePrefill: { prefill: { post: '$parent.id' }, lockPrefill: true },
        },
      ],
    },
  ],
}

/**
 * The newsroom's posts: one published essay for everyone, one draft for
 * everyone (its table opens it, the collection leaves it out), one published
 * note for the editors only, and one published essay since deleted.
 */
const NEWSROOM_POSTS_SQL = [
  `INSERT INTO posts (id, title, slug, status, audience) VALUES
     (100, 'Your app is a config file', 'your-app-is-a-config-file', 'Published', 'Everyone'),
     (101, 'A migration is a promise', 'a-migration-is-a-promise', 'Draft', 'Everyone'),
     (102, 'Embargoed: the 1.0 launch plan', 'launch-plan', 'Published', 'Editors'),
     (103, 'The backup you never restored', 'the-backup-you-never-restored', 'Published', 'Everyone')`,
  `UPDATE posts SET deleted_at = CURRENT_TIMESTAMP WHERE id = 103`,
]

/** Post a comment naming `post` in its hidden link. */
const postComment = (request: APIRequestContext, post: string, body: string) =>
  request.post('/api/forms/leave-comment/submissions', {
    data: { author_name: 'Jonas Richter', body, post },
  })

test.describe('US-FORMS-INLINE-RELATIONSHIP-CREATE: a hidden link filled from a collection page names a record that page shows its submitter', () => {
  test(
    'APP-FORMS-INLINE-CREATE-018: a signed-out reader leaves a comment from the page of a published essay, and it is stored under that essay',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the newsroom's posts, and a reader who never signs in
      await startServerWithSchema(newsroomApp)
      await executeQuery(NEWSROOM_POSTS_SQL)

      // AND: the essay's page carries the essay's own id in the hidden link
      await page.goto('/essays/your-app-is-a-config-file')
      await expect(
        page.getByRole('heading', { level: 1, name: 'Your app is a config file' })
      ).toBeVisible()
      await expect(page.locator('input[name="post"][type="hidden"]')).toHaveValue('100')

      // WHEN: she writes her name and a comment, and sends it
      await page.getByLabel('Your name').fill('Jonas Richter')
      await page.getByLabel('Comment').fill('The section on reviewable diffs convinced my team.')
      const submitted = page.waitForResponse(
        (response) =>
          response.url().includes('/api/forms/leave-comment/submissions') &&
          response.request().method() === 'POST'
      )
      await page.getByRole('button', { name: 'Send for review' }).click()

      // THEN: the submission is accepted
      expect((await submitted).status()).toBe(201)

      // AND: the comment is stored under the essay she read
      const { rows } = await executeQuery('SELECT post, author_name FROM comments ORDER BY id')
      expect(rows.map((row) => [String(row['post']), row['author_name']])).toEqual([
        ['100', 'Jonas Richter'],
      ])
    }
  )

  test(
    'APP-FORMS-INLINE-CREATE-019: a comment naming a draft the collection leaves out, a post the row rule keeps from its submitter, or a deleted post is answered exactly as one naming a post that does not exist, and nothing is stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the newsroom's posts, and NO session
      await startServerWithSchema(newsroomApp)
      await executeQuery(NEWSROOM_POSTS_SQL)

      // AND (control): a comment on the published essay is accepted
      const published = await postComment(request, '100', 'Clear and short.')
      expect(published.status()).toBe(201)

      // AND (control): the draft is readable to her through its table, so its
      // refusal below is the collection's filter and not the table's grant
      const draftRecord = await request.get('/api/tables/posts/records/101')
      expect(draftRecord.status()).toBe(200)

      // WHEN: she names a post that does not exist
      const missing = await postComment(request, '99999', 'Probe missing')
      expect(missing.status()).toBe(400)
      const missingBody = await missing.json()

      // WHEN: she names the draft, the editors' note, and the deleted essay
      const draft = await postComment(request, '101', 'Probe draft')
      const editorsOnly = await postComment(request, '102', 'Probe editors')
      const deleted = await postComment(request, '103', 'Probe deleted')

      // THEN: each is answered exactly as the missing post, status and body
      for (const refused of [draft, editorsOnly, deleted]) {
        expect(refused.status()).toBe(missing.status())
        expect(await refused.json()).toEqual(missingBody)
      }

      // AND: only the comment on the published essay is stored
      const { rows } = await executeQuery('SELECT body FROM comments ORDER BY id')
      expect(rows).toEqual([{ body: 'Clear and short.' }])
    }
  )

  test(
    'APP-FORMS-INLINE-CREATE-020: a signed-in reader is held to the same collection — her comment on a published essay is stored, and one naming a draft she can read through the API is answered as a missing post',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the newsroom's posts, and a member signed in
      await startServerWithSchema(newsroomApp)
      await executeQuery(NEWSROOM_POSTS_SQL)
      await createAuthenticatedMember({ email: 'nadia@readers.example', name: 'Nadia Okafor' })

      // AND (control): she can read the draft through the posts API
      expect((await request.get('/api/tables/posts/records/101')).status()).toBe(200)

      // WHEN: she comments on the published essay, then on the draft, then on a missing post
      const published = await postComment(request, '100', 'Bookmarked for the team.')
      const draft = await postComment(request, '101', 'Probe draft')
      const missing = await postComment(request, '99999', 'Probe missing')

      // THEN: the published essay is accepted; the draft is answered as the missing post
      expect(published.status()).toBe(201)
      expect(missing.status()).toBe(400)
      expect(draft.status()).toBe(missing.status())
      expect(await draft.json()).toEqual(await missing.json())

      // AND: only her comment on the published essay is stored
      const { rows } = await executeQuery('SELECT body FROM comments ORDER BY id')
      expect(rows).toEqual([{ body: 'Bookmarked for the team.' }])
    }
  )
})

/**
 * A page bound to ONE record by a `param` and a `filter` shows only a record
 * the filter admits (`APP-PAGES-DATA-056`), so the hidden link it renders can
 * name only such a record (`APP-FORMS-INLINE-CREATE-021`), and the submission
 * accepts only such a record: an expense posted under an archived project, which
 * the page never shows, is refused and stored nowhere.
 *
 * A field office: projects are public to read, the project pages show the
 * active ones, and each embeds the expense form with its project locked.
 */
const fieldOfficeApp = {
  name: 'field-office',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'status',
          type: 'single-select' as const,
          options: ['Active', 'Paused', 'Archived'],
        },
      ],
      permissions: { read: 'all' as const, create: ['admin'] },
    },
    {
      id: 2,
      name: 'expenses',
      fields: [
        {
          id: 1,
          name: 'project',
          type: 'relationship' as const,
          relatedTable: 'projects',
          relationType: 'many-to-one' as const,
          required: true,
        },
        { id: 2, name: 'label', type: 'single-line-text' as const, required: true },
        { id: 3, name: 'amount', type: 'decimal' as const },
      ],
      permissions: { read: ['admin'] },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'log-expense',
      title: 'Log an expense',
      access: { require: 'all' as const },
      submitTo: { table: 'expenses' },
      display: { submitLabel: 'Log expense' },
      fields: [
        { kind: 'table-field' as const, column: 'label', label: 'What', required: true },
        { kind: 'table-field' as const, column: 'amount', label: 'Amount' },
        { kind: 'table-field' as const, column: 'project', hidden: true },
      ],
    },
  ],
  pages: [
    {
      name: 'project',
      path: '/projects/:id',
      dataSource: {
        table: 'projects',
        mode: 'single' as const,
        param: 'id',
        filter: [{ field: 'status', operator: 'eq' as const, value: 'Active' }],
      },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.title' },
        {
          type: 'form' as const,
          formRef: 'log-expense',
          inlinePrefill: { prefill: { project: '$parent.id' }, lockPrefill: true },
        },
      ],
    },
  ],
}

/** One active project, and one archived project its page leaves out. */
const FIELD_OFFICE_PROJECTS_SQL = [
  `INSERT INTO projects (id, title, status) VALUES
     (100, 'Quay wall repair', 'Active'),
     (101, 'Old pier survey', 'Archived')`,
]

/** Log an expense naming `project` in its hidden link. */
const logExpense = (request: APIRequestContext, project: string, label: string) =>
  request.post('/api/forms/log-expense/submissions', {
    data: { label, amount: '480', project },
  })

test.describe('US-FORMS-INLINE-RELATIONSHIP-CREATE: a hidden link filled from a page bound to one record names a record that page shows', () => {
  test(
    'APP-FORMS-INLINE-CREATE-021: an expense naming a project the page filter leaves out is answered exactly as one naming a project that does not exist, and nothing is stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: an active project and an archived one, and NO session
      await startServerWithSchema(fieldOfficeApp)
      await executeQuery(FIELD_OFFICE_PROJECTS_SQL)

      // AND (control): the active project's page renders its id in the
      // hidden link, and an expense logged under it is accepted
      await page.goto('/projects/100')
      await expect(page.locator('input[name="project"][type="hidden"]')).toHaveValue('100')
      expect((await logExpense(request, '100', 'Scaffold hire')).status()).toBe(201)

      // AND (control): the archived project is readable through its table, so
      // its refusal below is the page's filter and not the table's grant
      expect((await request.get('/api/tables/projects/records/101')).status()).toBe(200)

      // WHEN: an expense names a project that does not exist
      const missing = await logExpense(request, '99999', 'Probe missing')
      expect(missing.status()).toBe(400)

      // WHEN: an expense names the archived project, crafted by hand
      const archived = await logExpense(request, '101', 'Probe archived')

      // THEN: it is answered exactly as the missing project, status and body
      expect(archived.status()).toBe(missing.status())
      expect(await archived.json()).toEqual(await missing.json())

      // AND: only the expense under the active project is stored
      const { rows } = await executeQuery('SELECT label, project FROM expenses ORDER BY id')
      expect(rows.map((row) => [row['label'], String(row['project'])])).toEqual([
        ['Scaffold hire', '100'],
      ])
    }
  )
})

/**
 * The same office, its expense form written once as a reusable component and
 * placed on two pages, each telling it the project: a project's own page gives
 * its own, a contract's page the project the contract is for
 * (`APP-FORMS-INLINE-CREATE-027`).
 *
 * What the page puts in the hidden link does not depend on how the page is
 * written, so neither does what the submission accepts: the project each page
 * shows its reader, and no other.
 */
const sharedFormOfficeApp = {
  ...fieldOfficeApp,
  name: 'field-office-shared-form',
  tables: [
    ...fieldOfficeApp.tables,
    {
      id: 3,
      name: 'contracts',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'project',
          type: 'relationship' as const,
          relatedTable: 'projects',
          relationType: 'many-to-one' as const,
        },
      ],
      permissions: { read: 'all' as const, create: ['admin'] },
    },
  ],
  components: [
    {
      name: 'expense-card',
      type: 'container' as const,
      children: [
        {
          type: 'form' as const,
          formRef: 'log-expense',
          inlinePrefill: { prefill: { project: '$project' }, lockPrefill: true },
        },
      ],
    },
  ],
  pages: [
    {
      ...fieldOfficeApp.pages[0]!,
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.title' },
        { component: 'expense-card', vars: { project: '$parent.id' } },
      ],
    },
    {
      name: 'contract',
      path: '/contracts/:id',
      dataSource: { table: 'contracts', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.title' },
        { component: 'expense-card', vars: { project: '$parent.project' } },
      ],
    },
  ],
}

test.describe('US-FORMS-INLINE-RELATIONSHIP-CREATE: a hidden link filled through a reusable component accepts what the page puts there, and nothing else', () => {
  test(
    'APP-FORMS-INLINE-CREATE-027: an expense logged from a form placed through a reusable component is stored under the project each page gives it, and one naming a project no page would have put there is answered exactly as one that does not exist',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: an active project, an archived one, and a paused one that a
      // contract is for: no project page shows the last two
      await startServerWithSchema(sharedFormOfficeApp)
      await executeQuery([
        ...FIELD_OFFICE_PROJECTS_SQL,
        "INSERT INTO projects (id, title, status) VALUES (102, 'Lock gates', 'Paused')",
        "INSERT INTO contracts (id, title, project) VALUES (1, 'Lock gates, phase two', 102)",
      ])
      const project = page.locator('input[name="project"][type="hidden"]')

      // WHEN: a visitor logs an expense from the active project's page
      await page.goto('/projects/100')
      await expect(project).toHaveValue('100')
      const fromProject = await logExpense(request, '100', 'Scaffold hire')

      // THEN: it is accepted
      expect(fromProject.status(), await fromProject.text()).toBe(201)

      // WHEN: she logs one from the contract's page, where the same component is given another project
      await page.goto('/contracts/1')
      await expect(project).toHaveValue('102')
      const fromContract = await logExpense(request, '102', 'Diver, two days')

      // THEN: it is accepted too
      expect(fromContract.status(), await fromContract.text()).toBe(201)

      // WHEN: an expense names a project that does not exist, and another the archived one,
      // which she may read and neither page would have put there
      const missing = await logExpense(request, '99999', 'Probe missing')
      expect((await request.get('/api/tables/projects/records/101')).status()).toBe(200)
      const archived = await logExpense(request, '101', 'Probe archived')

      // THEN: both are refused with one answer
      expect(missing.status()).toBe(400)
      expect(archived.status()).toBe(400)
      expect(await archived.json()).toEqual(await missing.json())

      // AND: only the two expenses the pages offered are stored
      const { rows } = await executeQuery('SELECT label, project FROM expenses ORDER BY id')
      expect(rows.map((row) => [row['label'], String(row['project'])])).toEqual([
        ['Scaffold hire', '100'],
        ['Diver, two days', '102'],
      ])
    }
  )
})

/**
 * A workshop's quote desk: the quotes are a scope table whose fields only the
 * admin and the invoicing role read, so a member lists only the quotes a grant
 * gives him the invoicing role on. Each quote's page carries a locked "Log a
 * quote note" form, whose quote reference is filled from the page record.
 *
 * A quote the member's list does not admit is, to his submission, a quote
 * that does not exist: the page record is revalidated as the records API reads
 * it to him, so a note logged from that quote's page is answered exactly as
 * one logged from a missing quote's page, and nothing is stored.
 */
const quoteNotesApp = {
  name: 'atelier-nord-quote-notes',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }] as const,
    roles: [{ name: 'accounting-read', level: 15 }],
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
        read: ['admin', 'member'],
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
        fields: [
          { field: 'reference', read: ['admin', 'accounting-read'] },
          { field: 'amount', read: ['admin', 'accounting-read'] },
        ],
      },
    },
    {
      id: 2,
      name: 'quote_notes',
      fields: [
        { id: 1, name: 'body', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'quote_ref', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin'] },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'log-quote-note',
      title: 'Log a quote note',
      access: { require: 'authenticated' as const },
      submitTo: { table: 'quote_notes' },
      fields: [
        { kind: 'table-field' as const, column: 'body', label: 'Note', required: true },
        { kind: 'table-field' as const, column: 'quote_ref', hidden: true },
      ],
    },
  ],
  pages: [
    {
      name: 'quote-detail',
      path: '/quotes/:id',
      access: 'authenticated' as const,
      dataSource: { table: 'quotes', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Quote $record.reference' },
        {
          type: 'form' as const,
          formRef: 'log-quote-note',
          inlinePrefill: { prefill: { quote_ref: '$parent.id' }, lockPrefill: true },
        },
      ],
    },
  ],
}

/** Log a quote note as posted from the quote page at `path` (its Referer). */
const submitQuoteNoteFrom = (request: APIRequestContext, path: string, body: string) =>
  request.post('/api/forms/log-quote-note/submissions', {
    headers: { referer: path },
    data: { body, quote_ref: path.split('/').at(-1) },
  })

/** A quote id shaped as the desk's keys are, that no quote holds. */
const MISSING_QUOTE = 'b7c1e0a4-5d2f-4c3e-9a1b-2f6d8e4c7a90'

test.describe('US-FORMS-INLINE-RELATIONSHIP-CREATE: a page record its submitter may not list answers as a missing one', () => {
  test(
    'APP-FORMS-INLINE-CREATE-022: a page record the list of its submitter does not admit — on a scope table, where a grant admits the rows she reads — is answered exactly as a missing one, and nothing is stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: two quotes, and Hugo, an app member granted the invoicing role
      // on DV-2026-0142 alone
      await startServerWithSchema(quoteNotesApp)
      const hugo = await createAuthenticatedMember({
        email: 'hugo@atelier-nord.example',
        password: 'HugoNord1234!',
        name: 'Hugo Martin',
      })
      await createAuthenticatedAdmin({ email: 'camille@atelier-nord.example' })
      const ids: Record<string, string> = {}
      for (const reference of ['DV-2026-0142', 'DV-2026-0072']) {
        const quote = await request.post('/api/tables/quotes/records', {
          data: { fields: { reference, amount: 9800 } },
        })
        expect(quote.status(), await quote.text()).toBe(201)
        ids[reference] = String(((await quote.json()) as { readonly id: string | number }).id)
      }
      const grant = await request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: hugo.user.id,
            table_slug: 'quotes',
            record_ids: [ids['DV-2026-0142']],
            role: 'accounting-read',
          },
        },
      })
      expect(grant.status(), await grant.text()).toBe(201)
      const granted = ids['DV-2026-0142']!
      const kept = ids['DV-2026-0072']!

      // AND (control): the records API reads Hugo the granted quote, and
      // answers the other as a quote that does not exist
      await signIn({ email: 'hugo@atelier-nord.example', password: 'HugoNord1234!' })
      expect((await request.get(`/api/tables/quotes/records/${granted}`)).status()).toBe(200)
      expect((await request.get(`/api/tables/quotes/records/${kept}`)).status()).toBe(404)

      // AND (control): a note from the granted quote's page is stored
      const onGranted = await submitQuoteNoteFrom(
        request,
        `/quotes/${granted}`,
        'Client asked for a second visit'
      )
      expect(onGranted.status()).toBe(201)

      // AND (control): a note from a missing quote's page is refused
      const missing = await submitQuoteNoteFrom(
        request,
        `/quotes/${MISSING_QUOTE}`,
        'Probe missing'
      )
      expect(missing.status()).toBe(422)

      // WHEN: he logs a note from the page of the quote his list does not admit
      const onKept = await submitQuoteNoteFrom(request, `/quotes/${kept}`, 'Probe kept')

      // THEN: the answer is exactly the missing quote's, status and body
      expect(onKept.status()).toBe(missing.status())
      expect(await onKept.json()).toEqual(await missing.json())

      // AND: only the note on the granted quote was stored
      const { rows } = await executeQuery('SELECT body, quote_ref FROM quote_notes ORDER BY id')
      expect(rows).toEqual([{ body: 'Client asked for a second visit', quote_ref: granted }])
    }
  )
})

/**
 * A small agency's people pages: each person's page, addressed by its id, carries a
 * "New deal" form whose `person` link is hidden in the form's own declaration and
 * filled from the page address (`$param.id`). The page reads no record of its own. Only
 * an admin reads people.
 *
 * `$param.<name>` is written in the address, by the visitor, like
 * `$query.<name>`: it pins nothing, and the hidden link accepts a person the
 * form would offer its submitter — one she may read — never more.
 */
const agencyDealsApp = {
  name: 'agency-deals',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'people',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
      permissions: { read: ['admin'], create: ['admin'], update: ['admin'] },
    },
    {
      id: 2,
      name: 'deals',
      fields: [
        {
          id: 1,
          name: 'person',
          type: 'relationship' as const,
          relatedTable: 'people',
          relationType: 'many-to-one' as const,
          displayField: 'name',
        },
        { id: 2, name: 'title', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin'] },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'new-deal',
      title: 'New deal',
      access: { require: 'authenticated' as const },
      submitTo: { table: 'deals' },
      fields: [
        { kind: 'table-field' as const, column: 'person', hidden: true },
        { kind: 'table-field' as const, column: 'title', label: 'Deal' },
      ],
    },
  ],
  pages: [
    {
      name: 'person',
      path: '/people/:id',
      access: 'authenticated' as const,
      components: [
        {
          type: 'form' as const,
          formRef: 'new-deal',
          inlinePrefill: { prefill: { person: '$param.id' }, lockPrefill: true },
        },
      ],
    },
  ],
}

/** The statements a request ran, from `X-Sovrium-Db-Queries`. */
const statementsOf = (response: APIResponse): number =>
  Number(response.headers()['x-sovrium-db-queries'])

/** Post a deal naming `person` in its hidden link. */
const postDeal = (request: APIRequestContext, person: string, title: string) =>
  request.post('/api/forms/new-deal/submissions', { data: { title, person } })

/**
 * A deal naming `person` posted twice, nothing written between: the
 * statements of the first post (`live`) and of the second (`again`), with the
 * first answer's status and body.
 */
const refusedDealLiveThenAgain = async (request: APIRequestContext, person: string) => {
  const first = await postDeal(request, person, 'Difference engine')
  const second = await postDeal(request, person, 'Difference engine')
  return {
    status: first.status(),
    body: await first.text(),
    live: statementsOf(first),
    again: statementsOf(second),
  }
}

test.describe('US-FORMS-INLINE-RELATIONSHIP-CREATE: a hidden link filled from the page address names a record its submitter may read', () => {
  test(
    'APP-FORMS-INLINE-CREATE-023: a hidden link filled from a page address parameter stores the existing record it names, answers a missing one 400 naming the field, and answers one its submitter may not read exactly as a missing one',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: Ada Lovelace's page, and an admin signed in
      await startServerWithSchema(agencyDealsApp)
      await createAuthenticatedAdmin()
      await executeQuery("INSERT INTO people (id, name) VALUES (1, 'Ada Lovelace')")

      // AND (control): her page carries her id in the hidden input
      await page.goto('/people/1')
      await expect(page.locator('input[name="person"][type="hidden"]')).toHaveValue('1')

      // WHEN: the admin types a deal on her page and submits it
      await page.getByLabel('Deal').fill('Analytical engine maintenance')
      const submitted = page.waitForResponse(
        (r) =>
          r.request().method() === 'POST' && r.url().includes('/api/forms/new-deal/submissions')
      )
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: the submission is accepted, and the deal is stored under Ada
      expect((await submitted).status()).toBeLessThan(400)
      await expect
        .poll(async () =>
          (await executeQuery('SELECT title, person FROM deals ORDER BY id')).rows.map((row) => [
            row['title'],
            String(row['person']),
          ])
        )
        .toEqual([['Analytical engine maintenance', '1']])

      // WHEN: a deal names a person who does not exist
      const missing = await postDeal(request, '999', 'Difference engine')

      // THEN: it answers 400 naming the field, and nothing is stored
      expect(missing.status()).toBe(400)
      expect(await missing.text()).toContain('person')

      // WHEN: a member, who may not read people, posts a deal naming Ada
      await createAuthenticatedMember()
      const unreadable = await postDeal(request, '1', 'Punched cards')

      // THEN: it is answered exactly as the missing person, status and body
      expect(unreadable.status()).toBe(missing.status())
      expect(await unreadable.text()).toBe(await missing.text())

      // AND: only the admin's deal exists
      const { rows } = await executeQuery('SELECT title FROM deals ORDER BY id')
      expect(rows.map((row) => row['title'])).toEqual(['Analytical engine maintenance'])
    }
  )
})

/**
 * The same agency, with its deal forms opened from a link that carries the
 * person in its query string (`?person=1`) instead of the page address. Two
 * forms read it two ways: `new-deal` in its own `prefill`, and `follow-up`
 * through the `inlinePrefill` of the page that places it. Both hide the link.
 *
 * A query string is written by the visitor too, so the hidden link accepts a
 * person the form would offer its submitter, one she may read, and answers
 * any other exactly as a person who does not exist.
 */
const agencyDealLinksApp = {
  ...agencyDealsApp,
  name: 'agency-deal-links',
  forms: [
    {
      id: 1,
      name: 'new-deal',
      title: 'New deal',
      access: { require: 'authenticated' as const },
      submitTo: { table: 'deals' },
      prefill: { person: '$query.person' },
      fields: [
        { kind: 'table-field' as const, column: 'person', hidden: true },
        { kind: 'table-field' as const, column: 'title', label: 'Deal' },
      ],
    },
    {
      id: 2,
      name: 'follow-up',
      title: 'Follow-up',
      access: { require: 'authenticated' as const },
      submitTo: { table: 'deals' },
      fields: [
        { kind: 'table-field' as const, column: 'person', hidden: true },
        { kind: 'table-field' as const, column: 'title', label: 'Follow-up' },
      ],
    },
  ],
  pages: [
    {
      name: 'new-deal',
      path: '/deals/new',
      access: 'authenticated' as const,
      components: [{ type: 'form' as const, formRef: 'new-deal' }],
    },
    {
      name: 'follow-up',
      path: '/follow-ups/new',
      access: 'authenticated' as const,
      components: [
        {
          type: 'form' as const,
          formRef: 'follow-up',
          inlinePrefill: { prefill: { person: '$query.person' }, lockPrefill: true },
        },
      ],
    },
  ],
}

/** Post to `form` a deal naming `person` in its hidden link. */
const postLinkedDeal = (
  request: APIRequestContext,
  form: 'new-deal' | 'follow-up',
  person: string,
  title: string
) => request.post(`/api/forms/${form}/submissions`, { data: { title, person } })

test.describe('US-FORMS-INLINE-RELATIONSHIP-CREATE: a hidden link filled from the query string names a record its submitter may read', () => {
  test(
    'APP-FORMS-INLINE-CREATE-024: a hidden link filled from the query string, in the form prefill or in a page inlinePrefill, stores the record it names and answers one its submitter may not read exactly as a missing one',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: Ada Lovelace on file, and an admin signed in
      await startServerWithSchema(agencyDealLinksApp)
      await createAuthenticatedAdmin()
      await executeQuery("INSERT INTO people (id, name) VALUES (1, 'Ada Lovelace')")

      // WHEN: the admin opens each form from a link naming Ada, and submits it
      for (const [path, form, label, title] of [
        ['/deals/new?person=1', 'new-deal', 'Deal', 'Analytical engine maintenance'],
        ['/follow-ups/new?person=1', 'follow-up', 'Follow-up', 'Call about the engine'],
      ] as const) {
        await page.goto(path)
        // AND (control): the link carries her id into the hidden input
        await expect(page.locator('input[name="person"][type="hidden"]')).toHaveValue('1')
        await page.getByLabel(label).fill(title)
        const submitted = page.waitForResponse(
          (r) =>
            r.request().method() === 'POST' && r.url().includes(`/api/forms/${form}/submissions`)
        )
        await page.getByRole('button', { name: 'Submit' }).click()
        // THEN: it is accepted
        expect((await submitted).status()).toBeLessThan(400)
      }

      // AND: both deals are filed under Ada
      await expect
        .poll(async () =>
          (await executeQuery('SELECT title, person FROM deals ORDER BY id')).rows.map((row) => [
            row['title'],
            String(row['person']),
          ])
        )
        .toEqual([
          ['Analytical engine maintenance', '1'],
          ['Call about the engine', '1'],
        ])

      // WHEN: a member, who may not read people, posts to each form a deal
      // naming a person who does not exist, then one naming Ada
      await createAuthenticatedMember()
      for (const form of ['new-deal', 'follow-up'] as const) {
        const missing = await postLinkedDeal(request, form, '999', 'Difference engine')
        const unreadable = await postLinkedDeal(request, form, '1', 'Punched cards')

        // THEN: the missing person is refused naming the field
        expect(missing.status()).toBe(400)
        expect(await missing.text()).toContain('person')
        // AND: Ada is answered exactly as the missing person, status and body
        expect(unreadable.status()).toBe(missing.status())
        expect(await unreadable.text()).toBe(await missing.text())
      }

      // AND: only the admin's two deals exist
      const { rows } = await executeQuery('SELECT title FROM deals ORDER BY id')
      expect(rows.map((row) => row['title'])).toEqual([
        'Analytical engine maintenance',
        'Call about the engine',
      ])
    }
  )
})

test.describe('US-FORMS-INLINE-RELATIONSHIP-CREATE: a refused hidden link costs the same whatever it names', () => {
  test(
    'APP-FORMS-INLINE-CREATE-025: a hidden link naming a record its submitter may not read is refused at the same cost as one naming a record that does not exist, counted in database statements',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the agency's people pages, counting the statements each request
      // runs, Ada Lovelace on file, and a member, who may not read people,
      // signed in
      await startServerWithSchema(agencyDealsApp, { env: { SOVRIUM_DB_QUERY_HEADER: 'on' } })
      await executeQuery("INSERT INTO people (id, name) VALUES (1, 'Ada Lovelace')")
      await createAuthenticatedMember()

      // AND: a first refused post, so every measured post is a warm one
      expect((await postDeal(request, '998', 'Warm-up')).status()).toBe(400)

      // WHEN: she posts a deal naming a person who does not exist, twice, then
      // one naming Ada, twice
      const missingCost = await refusedDealLiveThenAgain(request, '999')
      const unreadableCost = await refusedDealLiveThenAgain(request, '1')

      // THEN: both are refused alike, status and body
      expect(missingCost.status).toBe(400)
      expect(unreadableCost.status).toBe(missingCost.status)
      expect(unreadableCost.body).toBe(missingCost.body)

      // AND: Ada costs exactly the statements the missing person costs, the
      // first time and when asked again
      expect(missingCost.live).toBeGreaterThan(0)
      expect(unreadableCost.live).toBe(missingCost.live)
      expect(unreadableCost.again).toBe(missingCost.again)

      // AND: nothing is stored
      expect((await executeQuery('SELECT id FROM deals')).rows).toEqual([])
    }
  )
})

/**
 * The agency again, its deal form now offering only active people through the
 * field's own option source. The author offers those people to every
 * submitter, so a hidden link filled from the page address accepts any person
 * the source offers, even to a member who cannot read people elsewhere, and
 * nothing beyond it: a person the source's filter leaves out is answered as a
 * person who does not exist, at the same cost.
 */
const agencyOfferedDealsApp = {
  ...agencyDealsApp,
  name: 'agency-offered-deals',
  tables: [
    {
      id: 1,
      name: 'people',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'active', type: 'checkbox' as const, default: true },
      ],
      permissions: { read: ['admin'], create: ['admin'], update: ['admin'] },
    },
    agencyDealsApp.tables[1]!,
  ],
  forms: [
    {
      ...agencyDealsApp.forms[0]!,
      fields: [
        {
          kind: 'table-field' as const,
          column: 'person',
          hidden: true,
          optionsSource: {
            table: 'people',
            displayField: 'name',
            filter: [{ field: 'active', operator: 'eq' as const, value: true }],
          },
        },
        { kind: 'table-field' as const, column: 'title', label: 'Deal' },
      ],
    },
  ],
}

test.describe('US-FORMS-INLINE-RELATIONSHIP-CREATE: a hidden link with its own option source accepts the rows it offers', () => {
  test(
    'APP-FORMS-INLINE-CREATE-026: a hidden link filled from the page address whose field lists an option source stores any row that source offers, whoever submits, and answers a row the source leaves out exactly as a missing one, at the same cost',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Ada Lovelace, active, and Charles Babbage, no longer active,
      // counting the statements each request runs, and a member signed in who
      // may not read people
      await startServerWithSchema(agencyOfferedDealsApp, {
        env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
      })
      await executeQuery(
        "INSERT INTO people (id, name, active) VALUES (1, 'Ada Lovelace', true), (2, 'Charles Babbage', false)"
      )
      await createAuthenticatedMember()

      // WHEN: the member types a deal on Ada's page and submits it
      await page.goto('/people/1')
      await expect(page.locator('input[name="person"][type="hidden"]')).toHaveValue('1')
      await page.getByLabel('Deal').fill('Analytical engine maintenance')
      const submitted = page.waitForResponse(
        (r) =>
          r.request().method() === 'POST' && r.url().includes('/api/forms/new-deal/submissions')
      )
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: the source offers Ada to every submitter, so the deal is stored under her
      expect((await submitted).status()).toBeLessThan(400)
      await expect
        .poll(async () =>
          (await executeQuery('SELECT title, person FROM deals ORDER BY id')).rows.map((row) => [
            row['title'],
            String(row['person']),
          ])
        )
        .toEqual([['Analytical engine maintenance', '1']])

      // WHEN: she posts a deal naming a person who does not exist, twice, then
      // one naming Charles, whom the source leaves out, twice
      expect((await postDeal(request, '998', 'Warm-up')).status()).toBe(400)
      const absentCost = await refusedDealLiveThenAgain(request, '999')
      const withheldCost = await refusedDealLiveThenAgain(request, '2')

      // THEN: Charles is answered exactly as the missing person, status and body
      expect(absentCost.status).toBe(400)
      expect(withheldCost.status).toBe(absentCost.status)
      expect(withheldCost.body).toBe(absentCost.body)

      // AND: at the same cost, the first time and when asked again
      expect(withheldCost.live).toBe(absentCost.live)
      expect(withheldCost.again).toBe(absentCost.again)

      // AND: only Ada's deal exists
      const { rows } = await executeQuery('SELECT title FROM deals ORDER BY id')
      expect(rows.map((row) => row['title'])).toEqual(['Analytical engine maintenance'])
    }
  )
})
