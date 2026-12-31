/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for duplicating a record
 *
 * User story: docs/user-stories/as-developer/records-api/crud-operations.md
 *   (US-RECORDS-API-CRUD-OPERATIONS-DUPLICATE)
 * Decision: docs/user-stories/decisions.md (DEC-1513)
 *
 * `POST /api/tables/{table}/records/{id}/duplicate` copies the stored values
 * the caller may read and write, optionally with the child rows of named
 * links, as one write. Seeded rows start at id 100 so the records API's own inserts, which start
 * the id sequence at 1, never collide with a seeded row.
 */

const projectDesk = {
  name: 'project-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'code', type: 'single-line-text', unique: true },
        { id: 3, name: 'ref', type: 'autonumber' },
        { id: 4, name: 'budget', type: 'integer' },
        {
          id: 5,
          name: 'budget_with_vat',
          type: 'formula',
          formula: 'budget * 1.2',
          resultType: 'decimal',
        },
        { id: 6, name: 'margin_note', type: 'single-line-text', default: 'to review' },
        { id: 7, name: 'region', type: 'single-line-text' },
      ],
      permissions: {
        read: 'authenticated',
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        fields: [{ field: 'margin_note', read: ['admin'], write: ['admin'] }],
      },
      rowLevelPermissions: {
        read: { when: { field: 'region', operator: 'neq', value: 'board' } },
      },
    },
    {
      id: 2,
      name: 'tasks',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text', required: true },
        { id: 2, name: 'slug', type: 'single-line-text', unique: true },
        { id: 3, name: 'visibility', type: 'single-line-text' },
        {
          id: 4,
          name: 'project',
          type: 'relationship',
          relatedTable: 'projects',
          relationType: 'many-to-one',
          displayField: 'title',
        },
      ],
      permissions: {
        read: 'authenticated',
        create: ['admin', 'member'],
        update: ['admin', 'member'],
      },
      rowLevelPermissions: {
        read: { when: { field: 'visibility', operator: 'neq', value: 'private' } },
      },
      rules: [
        {
          name: 'no-new-archived-tasks',
          kind: 'validate',
          on: ['create'],
          require: { field: 'visibility', operator: 'neq', value: 'archived' },
          message: 'A task cannot be created archived',
        },
      ],
    },
    {
      id: 3,
      name: 'duplicate_log',
      fields: [{ id: 1, name: 'entry', type: 'single-line-text' }],
    },
  ],
  automations: [
    {
      name: 'log-created-projects',
      trigger: { type: 'record' as const, table: 'projects', events: ['create' as const] },
      actions: [
        {
          name: 'logProject',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'duplicate_log',
            data: { entry: 'project {{trigger.data.record.id}}' },
          },
        },
      ],
    },
    {
      name: 'log-created-tasks',
      trigger: { type: 'record' as const, table: 'tasks', events: ['create' as const] },
      actions: [
        {
          name: 'logTask',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'duplicate_log', data: { entry: 'task {{trigger.data.record.id}}' } },
        },
      ],
    },
  ],
} as const

/** The same desk, with a grid whose row action duplicates its row. */
const projectDeskWithGrid = {
  ...projectDesk,
  pages: [
    {
      id: 'projects',
      name: 'projects',
      path: '/projects',
      meta: { lang: 'en-US', title: 'Projects', description: 'Every project' },
      components: [
        {
          type: 'table',
          props: { id: 'projects-grid' },
          dataSource: { table: 'projects' },
          columns: [
            { field: 'title', label: 'Project' },
            { field: 'budget', label: 'Budget' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                {
                  label: 'Duplicate',
                  action: {
                    type: 'fetch',
                    url: '/api/tables/projects/records/$record.id/duplicate',
                    method: 'POST',
                    onSuccess: { type: 'toast', message: 'Duplicated' },
                  },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

const seedProjects =
  "INSERT INTO projects (id, title, code, budget, margin_note, region) VALUES (100, 'Harbour bridge survey', 'HBS-1', 50000, 'thin margin, renegotiate', 'north'), (101, 'Board office refit', 'BOR-1', 12000, 'confidential', 'board')"
const seedTasks =
  "INSERT INTO tasks (id, label, slug, visibility, project) VALUES (200, 'Site visit', 'site-visit', 'team', 100), (201, 'Soil samples', 'soil-samples', 'team', 100), (202, 'Fee negotiation', 'fee-negotiation', 'private', 100)"

/**
 * A guest book on an app without sign-in: visitors read and add entries, so
 * they may duplicate one too.
 */
const guestBook = {
  name: 'guest-book',
  tables: [
    {
      id: 1,
      name: 'guestbook_entries',
      fields: [{ id: 1, name: 'message', type: 'single-line-text', required: true }],
      permissions: { read: 'all', create: 'all' },
    },
  ],
} as const

/** The task, archived, whose copy the tasks' validation refuses. */
const seedArchivedTask =
  "INSERT INTO tasks (id, label, visibility, project) VALUES (203, 'Old drawings', 'archived', 100)"

/** The duplicate route, for one project. */
const duplicate = (request: APIRequestContext, id: number | string, data: object = {}) =>
  request.post(`/api/tables/projects/records/${id}/duplicate`, { data })

/** How many projects and tasks the database holds. */
const countRows = async (
  executeQuery: (sql: string) => Promise<{ rows: ReadonlyArray<Record<string, unknown>> }>
) => ({
  projects: Number(
    (await executeQuery('SELECT COUNT(*) AS n FROM projects WHERE deleted_at IS NULL')).rows[0]?.n
  ),
  tasks: Number(
    (await executeQuery('SELECT COUNT(*) AS n FROM tasks WHERE deleted_at IS NULL')).rows[0]?.n
  ),
})

test.describe('US-RECORDS-API-CRUD-OPERATIONS-DUPLICATE: Duplicate a record', () => {
  test(
    "API-TABLES-RECORDS-DUPLICATE-001: duplicating a record creates a new record with the source's stored values, a new id and a new autonumber, its formula recomputed and the source unchanged",
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the harbour bridge survey, numbered by the table's autonumber
      await startServerWithSchema(projectDesk)
      await createAuthenticatedAdmin({ email: 'ines@harbour.example' })
      const created = await request.post('/api/tables/projects/records', {
        data: { fields: { title: 'Quay lighting', code: 'QL-1', budget: 8000, region: 'south' } },
      })
      expect(created.status(), await created.text()).toBe(201)
      const source = (await created.json()) as { id: string; fields: Record<string, unknown> }

      // WHEN: Inès duplicates it, giving the copy its own code
      const response = await duplicate(request, source.id, { fields: { code: 'QL-2' } })

      // THEN: a new record answers, with the source's values and its own id and number
      expect(response.status(), await response.text()).toBe(201)
      const copy = (await response.json()) as {
        id: string
        fields: Record<string, unknown>
        duplicatedFrom: string
        children: ReadonlyArray<unknown>
      }
      expect(copy.id).not.toBe(source.id)
      expect(copy.duplicatedFrom).toBe(source.id)
      expect(copy.children).toEqual([])
      expect(copy.fields).toMatchObject({
        title: 'Quay lighting',
        code: 'QL-2',
        budget: 8000,
        region: 'south',
      })
      expect(copy.fields['ref']).not.toBe(source.fields['ref'])
      expect(Number(copy.fields['budget_with_vat'])).toBe(9600)

      // AND: the source is unchanged
      const stored = await executeQuery(
        `SELECT title, code, budget FROM projects WHERE id = ${source.id}`
      )
      expect(stored.rows).toEqual([{ title: 'Quay lighting', code: 'QL-1', budget: 8000 }])
    }
  )

  test(
    'API-TABLES-RECORDS-DUPLICATE-002: values sent with the duplicate replace the copied ones, and a copy whose unique value collides answers 409 and stores nothing',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the harbour bridge survey, whose code is unique
      await startServerWithSchema(projectDesk)
      await executeQuery(seedProjects)
      await createAuthenticatedAdmin({ email: 'ines@harbour.example' })
      const before = await countRows(executeQuery)

      // WHEN: Inès duplicates it without changing the code
      const collision = await duplicate(request, 100)

      // THEN: the copy collides on the code, as a create would, and nothing is stored
      expect(collision.status()).toBe(409)
      expect(await countRows(executeQuery)).toEqual(before)

      // WHEN: she duplicates it with a new title, code and budget
      const renamed = await duplicate(request, 100, {
        fields: { title: 'Harbour bridge survey, phase 2', code: 'HBS-2', budget: 64_000 },
      })

      // THEN: the copy holds the values she sent and the region it copied
      expect(renamed.status(), await renamed.text()).toBe(201)
      const copy = (await renamed.json()) as { id: string }
      const stored = await executeQuery(
        `SELECT title, code, budget, region FROM projects WHERE id = ${copy.id}`
      )
      expect(stored.rows).toEqual([
        { title: 'Harbour bridge survey, phase 2', code: 'HBS-2', budget: 64_000, region: 'north' },
      ])
    }
  )

  test(
    "API-TABLES-RECORDS-DUPLICATE-003: a field the caller may not read is not copied: the copy holds that field's default, and the answer does not carry it",
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the survey's margin note, which only an admin may read
      await startServerWithSchema(projectDesk)
      await executeQuery(seedProjects)
      await createAuthenticatedMember({ email: 'malo@harbour.example' })

      // WHEN: Malo, a member, duplicates the survey
      const response = await duplicate(request, 100, { fields: { code: 'HBS-3' } })

      // THEN: the answer does not carry the margin note
      expect(response.status(), await response.text()).toBe(201)
      const copy = (await response.json()) as { id: string; fields: Record<string, unknown> }
      expect(copy.fields).not.toHaveProperty('margin_note')
      expect(copy).not.toHaveProperty('margin_note')

      // AND: the copy holds the field's default, never the note Malo cannot read
      const stored = await executeQuery(
        `SELECT title, margin_note FROM projects WHERE id = ${copy.id}`
      )
      expect(stored.rows).toEqual([{ title: 'Harbour bridge survey', margin_note: 'to review' }])
    }
  )

  test(
    'API-TABLES-RECORDS-DUPLICATE-004: a source a row rule hides, a deleted source and a caller who may not create in the table are each answered as a missing record, and nothing is stored',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the board office refit, hidden from members by a row rule, and a
      // survey that was deleted
      await startServerWithSchema(projectDesk)
      await executeQuery(seedProjects)
      await executeQuery(
        "INSERT INTO projects (id, title, code, budget, region, deleted_at) VALUES (102, 'Old ferry study', 'OFS-1', 3000, 'north', CURRENT_TIMESTAMP)"
      )
      await createAuthenticatedMember({ email: 'malo@harbour.example' })
      const before = await countRows(executeQuery)

      // WHEN: Malo duplicates a project that does not exist
      const missing = await duplicate(request, 999)

      // THEN: it is answered as a missing record
      expect(missing.status()).toBe(404)

      // WHEN: he duplicates the board refit he may not read, and the deleted study
      const hidden = await duplicate(request, 101, { fields: { code: 'BOR-2' } })
      const deleted = await duplicate(request, 102, { fields: { code: 'OFS-2' } })

      // THEN: each answer is exactly the missing record's
      expect(hidden.status()).toBe(404)
      expect(await hidden.json()).toEqual(await missing.json())
      expect(deleted.status()).toBe(404)
      expect(await deleted.json()).toEqual(await missing.json())

      // WHEN (control): Malo duplicates the survey he may read
      const readable = await duplicate(request, 100, { fields: { code: 'HBS-4' } })

      // THEN: that copy is made, so the refusals above are about the source alone
      expect(readable.status(), await readable.text()).toBe(201)

      // WHEN: Vera, a viewer who may read projects but not create one, duplicates the survey
      await createAuthenticatedViewer({ email: 'vera@harbour.example' })
      const refused = await duplicate(request, 100, { fields: { code: 'HBS-9' } })

      // THEN: she is answered as for a missing record too
      expect(refused.status()).toBe(404)
      expect(await refused.json()).toEqual(await missing.json())

      // AND: the one copy Malo made is the only row stored
      expect(await countRows(executeQuery)).toEqual({ ...before, projects: before.projects + 1 })
    }
  )

  test(
    'API-TABLES-RECORDS-DUPLICATE-005: duplicating with children copies each child row the caller may read, linked to the copy, and leaves out the child rows a row rule hides from her',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the survey's three tasks, the fee negotiation private to its owner
      await startServerWithSchema(projectDesk)
      await executeQuery(seedProjects)
      await executeQuery(seedTasks)
      await createAuthenticatedMember({ email: 'malo@harbour.example' })

      // AND: the two team tasks carry no slug, so their copies collide with nothing
      await executeQuery('UPDATE tasks SET slug = NULL WHERE id IN (200, 201)')

      // WHEN: Malo duplicates the survey with its tasks
      const response = await duplicate(request, 100, {
        fields: { code: 'HBS-5' },
        children: [{ table: 'tasks', field: 'project' }],
      })

      // THEN: the answer counts the two tasks he may read
      expect(response.status(), await response.text()).toBe(201)
      const copy = (await response.json()) as {
        id: string
        children: ReadonlyArray<{ table: string; field: string; count: number }>
      }
      expect(copy.children).toEqual([{ table: 'tasks', field: 'project', count: 2 }])

      // AND: the copy holds those two tasks, and not the private one
      const copiedTasks = await executeQuery(
        `SELECT label, visibility FROM tasks WHERE project = ${copy.id} ORDER BY label`
      )
      expect(copiedTasks.rows).toEqual([
        { label: 'Site visit', visibility: 'team' },
        { label: 'Soil samples', visibility: 'team' },
      ])

      // AND: the survey keeps its own three tasks
      const sourceTasks = await executeQuery('SELECT COUNT(*) AS n FROM tasks WHERE project = 100')
      expect(Number(sourceTasks.rows[0]?.n)).toBe(3)
    }
  )

  test(
    'API-TABLES-RECORDS-DUPLICATE-006: a child copy that fails leaves neither the copy nor any child behind',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the survey's tasks, one of them archived, which the tasks'
      // validation refuses to create, and none carrying a slug
      await startServerWithSchema(projectDesk)
      await executeQuery(seedProjects)
      await executeQuery(seedTasks)
      await executeQuery(seedArchivedTask)
      await executeQuery('UPDATE tasks SET slug = NULL')
      await createAuthenticatedAdmin({ email: 'ines@harbour.example' })
      const refusedCreate = await request.post('/api/tables/tasks/records', {
        data: { fields: { label: 'Old drawings', visibility: 'archived', project: 100 } },
      })
      expect(refusedCreate.ok()).toBe(false)
      const before = await countRows(executeQuery)

      // WHEN: Inès duplicates the survey with its tasks; the archived task's copy is refused
      const response = await duplicate(request, 100, {
        fields: { code: 'HBS-6' },
        children: [{ table: 'tasks', field: 'project' }],
      })

      // THEN: the duplicate is refused as the archived task's create is
      expect(response.status()).toBe(refusedCreate.status())

      // AND: neither the copy nor any task was stored
      expect(await countRows(executeQuery)).toEqual(before)
      const copies = await executeQuery("SELECT id FROM projects WHERE code = 'HBS-6'")
      expect(copies.rows).toEqual([])
    }
  )

  test(
    'API-TABLES-RECORDS-DUPLICATE-007: a record-created automation runs once for the copy and once for each copied child, after they are stored',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: automations logging every created project and task, and the survey's
      // two team tasks, whose slugs are cleared so their copies cannot collide
      await startServerWithSchema(projectDesk)
      await executeQuery(seedProjects)
      await executeQuery(seedTasks)
      await executeQuery('DELETE FROM tasks WHERE id = 202')
      await executeQuery('UPDATE tasks SET slug = NULL')
      await createAuthenticatedAdmin({ email: 'ines@harbour.example' })

      // WHEN: Inès duplicates the survey with its tasks
      const response = await duplicate(request, 100, {
        fields: { code: 'HBS-7' },
        children: [{ table: 'tasks', field: 'project' }],
      })
      expect(response.status(), await response.text()).toBe(201)
      const copy = (await response.json()) as { id: string }
      const copiedTasks = await executeQuery(
        `SELECT id FROM tasks WHERE project = ${copy.id} ORDER BY id`
      )
      expect(copiedTasks.rows).toHaveLength(2)

      // THEN: one entry is logged for the copy and one for each copied task
      const expected = [
        `project ${copy.id}`,
        ...copiedTasks.rows.map((row) => `task ${String(row['id'])}`),
      ].sort()
      await expect
        .poll(async () =>
          (await executeQuery('SELECT entry FROM duplicate_log ORDER BY entry')).rows.map((row) =>
            String(row['entry'])
          )
        )
        .toEqual(expected)
    }
  )

  test(
    'API-TABLES-RECORDS-DUPLICATE-008: a children entry that is not a link to the table answers 400 naming it, and more than 500 child rows answer 422, each storing nothing',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the survey with 501 team tasks, none carrying a slug
      await startServerWithSchema(projectDesk)
      await executeQuery(seedProjects)
      await executeQuery(
        "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 501) INSERT INTO tasks (label, visibility, project) SELECT 'Inspection ' || i, 'team', 100 FROM n"
      )
      await createAuthenticatedAdmin({ email: 'ines@harbour.example' })
      const before = await countRows(executeQuery)

      // WHEN: Inès names a field of tasks that is not a link to projects
      const notALink = await duplicate(request, 100, {
        fields: { code: 'HBS-8' },
        children: [{ table: 'tasks', field: 'label' }],
      })

      // THEN: the request is refused, naming the entry
      expect(notALink.status()).toBe(400)
      const refusal = JSON.stringify(await notALink.json())
      expect(refusal).toContain('tasks.label')
      expect(refusal).toContain('is not a link to this table')

      // WHEN: she duplicates the survey with its 501 tasks
      const tooMany = await duplicate(request, 100, {
        fields: { code: 'HBS-8' },
        children: [{ table: 'tasks', field: 'project' }],
      })

      // THEN: it is refused past the bound
      expect(tooMany.status()).toBe(422)
      expect(await tooMany.text()).toContain(
        'A record can be duplicated with at most 500 child records'
      )

      // AND: neither request stored anything
      expect(await countRows(executeQuery)).toEqual(before)
    }
  )

  test(
    'API-TABLES-RECORDS-DUPLICATE-009: a data table row action duplicates its row, and the copy appears in the grid',
    { tag: ['@spec', '@domain:records'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the projects grid, whose code column is left out, and a survey
      // with no code, so its copy collides with nothing
      await startServerWithSchema(projectDeskWithGrid)
      await executeQuery(
        "INSERT INTO projects (id, title, budget, region) VALUES (110, 'Lighthouse repaint', 7000, 'south')"
      )
      await createAuthenticatedAdmin({ email: 'ines@harbour.example' })
      await page.goto('/projects')
      const rows = page.getByRole('row').filter({ hasText: 'Lighthouse repaint' })
      await expect(rows).toHaveCount(1)

      // WHEN: Inès presses Duplicate on the row
      await rows.getByRole('button', { name: 'Duplicate' }).click()

      // THEN: the grid shows the repaint twice
      await expect(rows).toHaveCount(2)

      // AND: the database holds two repaints of the same budget
      const stored = await executeQuery(
        "SELECT budget FROM projects WHERE title = 'Lighthouse repaint' ORDER BY id"
      )
      expect(stored.rows).toEqual([{ budget: 7000 }, { budget: 7000 }])
    }
  )

  test(
    'API-TABLES-RECORDS-DUPLICATE-010: on an app without sign-in, a visitor duplicating records is limited as a visitor creating them is, and a duplicate past the limit stores nothing',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a guest book anyone may read and add to, on a server of its own,
      // so its visitor count starts empty
      await startServerWithSchema(guestBook, { mode: 'spawn' })
      await executeQuery(
        "INSERT INTO guestbook_entries (id, message) VALUES (100, 'Lovely evening, thank you!')"
      )

      // WHEN: a visitor duplicates the entry ten times in a minute
      for (let attempt = 1; attempt <= 10; attempt++) {
        const copy = await request.post('/api/tables/guestbook_entries/records/100/duplicate')
        expect(copy.status(), `copy ${attempt}: ${await copy.text()}`).toBe(201)
      }

      // AND: an eleventh time
      const eleventh = await request.post('/api/tables/guestbook_entries/records/100/duplicate')

      // THEN: it is refused as an eleventh visitor create is, with a time to retry
      expect(eleventh.status()).toBe(429)
      expect(Number(eleventh.headers()['retry-after'])).toBeGreaterThan(0)

      // AND: the guest book holds the entry and its ten copies, nothing more
      const stored = await executeQuery('SELECT COUNT(*) AS n FROM guestbook_entries')
      expect(Number(stored.rows[0]?.['n'])).toBe(11)
    }
  )

  test(
    "API-TABLES-RECORDS-DUPLICATE-011: duplicating with children leaves each copied child's unique value empty, so the children copy without colliding, and the source children keep theirs",
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the survey's team tasks, each with its own unique slug
      await startServerWithSchema(projectDesk)
      await executeQuery(seedProjects)
      await executeQuery(seedTasks)
      await createAuthenticatedMember({ email: 'malo@harbour.example' })

      // WHEN: Malo duplicates the survey with its tasks
      const response = await duplicate(request, 100, {
        fields: { code: 'HBS-11' },
        children: [{ table: 'tasks', field: 'project' }],
      })

      // THEN: the copy is made with the two tasks he may read
      expect(response.status(), await response.text()).toBe(201)
      const copy = (await response.json()) as { id: string }

      // AND: the copied tasks carry no slug
      const copied = await executeQuery(
        `SELECT label, slug FROM tasks WHERE project = ${copy.id} ORDER BY label`
      )
      expect(copied.rows).toEqual([
        { label: 'Site visit', slug: null },
        { label: 'Soil samples', slug: null },
      ])

      // AND: the survey's own tasks keep their slugs
      const source = await executeQuery('SELECT slug FROM tasks WHERE id IN (200, 201) ORDER BY id')
      expect(source.rows).toEqual([{ slug: 'site-visit' }, { slug: 'soil-samples' }])
    }
  )

  test(
    'API-TABLES-RECORDS-DUPLICATE-REGRESSION: a member duplicates a project with its tasks, and a copy never carries what she cannot read',
    { tag: ['@regression', '@domain:records'] },
    async ({
      request,
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // Two boots: the desk with its grid serves every step but the last, a
      // guest book on a spawned server of its own, so its visitor count starts empty
      await startServerWithSchema(projectDeskWithGrid)
      await executeQuery(seedProjects)
      await executeQuery(seedTasks)

      await test.step('API-TABLES-RECORDS-DUPLICATE-002: a colliding copy stores nothing, and sent values replace the copied ones', async () => {
        await createAuthenticatedAdmin({ email: 'ines@harbour.example' })
        const before = await countRows(executeQuery)
        expect((await duplicate(request, 100)).status()).toBe(409)
        expect(await countRows(executeQuery)).toEqual(before)
        const renamed = await duplicate(request, 100, {
          fields: { title: 'Harbour bridge survey, phase 2', code: 'HBS-2' },
        })
        expect(renamed.status()).toBe(201)
      })

      await test.step('API-TABLES-RECORDS-DUPLICATE-001: the copy has a new id and number and a recomputed formula', async () => {
        const response = await duplicate(request, 100, { fields: { code: 'HBS-R1' } })
        expect(response.status()).toBe(201)
        const copy = (await response.json()) as {
          id: string
          fields: Record<string, unknown>
          duplicatedFrom: string
        }
        expect(copy.duplicatedFrom).toBe('100')
        expect(copy.id).not.toBe('100')
        expect(Number(copy.fields['budget_with_vat'])).toBe(60_000)
      })

      await test.step('API-TABLES-RECORDS-DUPLICATE-008: a non-link children entry is refused, naming it', async () => {
        const response = await duplicate(request, 100, {
          fields: { code: 'HBS-R2' },
          children: [{ table: 'tasks', field: 'label' }],
        })
        expect(response.status()).toBe(400)
      })

      await test.step('API-TABLES-RECORDS-DUPLICATE-006: a failing child copy leaves nothing behind', async () => {
        await executeQuery(seedArchivedTask)
        const before = await countRows(executeQuery)
        const response = await duplicate(request, 100, {
          fields: { code: 'HBS-R3' },
          children: [{ table: 'tasks', field: 'project' }],
        })
        expect(response.ok()).toBe(false)
        expect(await countRows(executeQuery)).toEqual(before)
        await executeQuery('DELETE FROM tasks WHERE id = 203')
      })

      await test.step('API-TABLES-RECORDS-DUPLICATE-007: the copy and each child start their automation', async () => {
        await executeQuery('UPDATE tasks SET slug = NULL WHERE id IN (200, 201, 202)')
        await executeQuery('DELETE FROM duplicate_log')
        const response = await duplicate(request, 100, {
          fields: { code: 'HBS-R4' },
          children: [{ table: 'tasks', field: 'project' }],
        })
        expect(response.status()).toBe(201)
        await expect
          .poll(async () =>
            Number((await executeQuery('SELECT COUNT(*) AS n FROM duplicate_log')).rows[0]?.n)
          )
          .toBe(4)
      })

      await test.step('API-TABLES-RECORDS-DUPLICATE-003: a member copy holds the default of the note she cannot read', async () => {
        await createAuthenticatedMember({ email: 'malo@harbour.example' })
        const response = await duplicate(request, 100, { fields: { code: 'HBS-R5' } })
        expect(response.status()).toBe(201)
        const copy = (await response.json()) as { id: string; fields: Record<string, unknown> }
        expect(copy.fields).not.toHaveProperty('margin_note')
        const stored = await executeQuery(`SELECT margin_note FROM projects WHERE id = ${copy.id}`)
        expect(stored.rows).toEqual([{ margin_note: 'to review' }])
      })

      await test.step('API-TABLES-RECORDS-DUPLICATE-005: the member copies the tasks she may read only', async () => {
        const response = await duplicate(request, 100, {
          fields: { code: 'HBS-R6' },
          children: [{ table: 'tasks', field: 'project' }],
        })
        expect(response.status()).toBe(201)
        const copy = (await response.json()) as { id: string }
        const copied = await executeQuery(
          `SELECT label FROM tasks WHERE project = ${copy.id} ORDER BY label`
        )
        expect(copied.rows).toEqual([{ label: 'Site visit' }, { label: 'Soil samples' }])
      })

      await test.step('API-TABLES-RECORDS-DUPLICATE-011: copied children leave their unique slugs empty', async () => {
        await executeQuery(
          "UPDATE tasks SET slug = CASE id WHEN 200 THEN 'site-visit' ELSE 'soil-samples' END WHERE id IN (200, 201)"
        )
        const response = await duplicate(request, 100, {
          fields: { code: 'HBS-R11' },
          children: [{ table: 'tasks', field: 'project' }],
        })
        expect(response.status(), await response.text()).toBe(201)
        const copy = (await response.json()) as { id: string }
        const copied = await executeQuery(
          `SELECT slug FROM tasks WHERE project = ${copy.id} ORDER BY label`
        )
        expect(copied.rows).toEqual([{ slug: null }, { slug: null }])
        const source = await executeQuery(
          'SELECT slug FROM tasks WHERE id IN (200, 201) ORDER BY id'
        )
        expect(source.rows).toEqual([{ slug: 'site-visit' }, { slug: 'soil-samples' }])
      })

      await test.step('API-TABLES-RECORDS-DUPLICATE-004: a hidden source and a viewer are answered as a missing record', async () => {
        const missing = await duplicate(request, 999)
        const hidden = await duplicate(request, 101, { fields: { code: 'BOR-R' } })
        expect(hidden.status()).toBe(404)
        expect(await hidden.json()).toEqual(await missing.json())
        await createAuthenticatedViewer({ email: 'vera@harbour.example' })
        expect((await duplicate(request, 100, { fields: { code: 'HBS-R7' } })).status()).toBe(404)
      })

      await test.step('API-TABLES-RECORDS-DUPLICATE-009: the grid row action duplicates its row', async () => {
        await executeQuery(
          "INSERT INTO projects (id, title, budget, region) VALUES (110, 'Lighthouse repaint', 7000, 'south')"
        )
        await createAuthenticatedAdmin({ email: 'ines.grid@harbour.example' })
        await page.goto('/projects')
        const rows = page.getByRole('row').filter({ hasText: 'Lighthouse repaint' })
        await expect(rows).toHaveCount(1)
        await rows.getByRole('button', { name: 'Duplicate' }).click()
        await expect(rows).toHaveCount(2)
      })

      await test.step('API-TABLES-RECORDS-DUPLICATE-010: a visitor duplicating past the visitor limit is refused', async () => {
        await startServerWithSchema(guestBook, { mode: 'spawn', freshDatabase: true })
        await executeQuery(
          "INSERT INTO guestbook_entries (id, message) VALUES (100, 'Lovely evening, thank you!')"
        )
        for (let attempt = 1; attempt <= 10; attempt++) {
          const copy = await request.post('/api/tables/guestbook_entries/records/100/duplicate')
          expect(copy.status(), `copy ${attempt}: ${await copy.text()}`).toBe(201)
        }
        const eleventh = await request.post('/api/tables/guestbook_entries/records/100/duplicate')
        expect(eleventh.status()).toBe(429)
        expect(Number(eleventh.headers()['retry-after'])).toBeGreaterThan(0)
        const stored = await executeQuery('SELECT COUNT(*) AS n FROM guestbook_entries')
        expect(Number(stored.rows[0]?.['n'])).toBe(11)
      })
    }
  )
})
