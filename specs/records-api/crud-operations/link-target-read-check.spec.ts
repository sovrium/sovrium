/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the link target read check
 *
 * User story: docs/user-stories/as-developer/records-api/crud-operations.md
 *   (US-RECORDS-API-CRUD-OPERATIONS-LINK-TARGET-READ)
 * Decision: docs/user-stories/decisions.md (DEC-224)
 *
 * A write that sets a relationship is judged by the caller's read rules on the
 * related table: a link to a row the caller may not read answers exactly as a
 * link to a row that does not exist, and writes nothing. Two hiding
 * mechanisms are covered — a related table the caller may not read at all
 * (`budgets`, admin-only) and a row-level `read.when` rule that hides one row
 * (`labels`, "team or mine").
 *
 * The refusal is `400 VALIDATION_ERROR` "A submitted value references a resource that does not
 * exist", and a refused many-to-many create leaves no project behind (CREATE-033).
 *
 * Projects are seeded at id 100 so the records API's own inserts, which
 * start the id sequence at 1, never collide with a seeded row.
 */

const studioDesk = {
  name: 'studio-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 2,
      name: 'labels',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        { id: 2, name: 'owner_id', type: 'single-line-text' },
        { id: 3, name: 'visibility', type: 'single-line-text' },
      ],
      permissions: { read: 'authenticated' },
      rowLevelPermissions: {
        read: {
          when: {
            logic: 'or',
            conditions: [
              { field: 'visibility', operator: 'eq', value: 'team' },
              { field: 'owner_id', operator: 'eq', value: '$currentUser.id' },
            ],
          },
        },
      },
    },
    {
      id: 3,
      name: 'budgets',
      fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
      permissions: { read: ['admin'] },
    },
    {
      id: 1,
      name: 'projects',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'label',
          type: 'relationship',
          relatedTable: 'labels',
          relationType: 'many-to-one',
          displayField: 'name',
        },
        {
          id: 3,
          name: 'budget',
          type: 'relationship',
          relatedTable: 'budgets',
          relationType: 'many-to-one',
          displayField: 'name',
        },
        {
          id: 4,
          name: 'labels',
          type: 'relationship',
          relatedTable: 'labels',
          relationType: 'many-to-many',
          displayField: 'name',
          reciprocalField: 'projects',
          allowMultiple: true,
          maxLinked: 5,
        },
      ],
      permissions: { read: 'authenticated', create: 'authenticated', update: 'authenticated' },
    },
  ],
} as const

/**
 * A dispatch desk where every grant comes through the `ops` GROUP and never a
 * bare role. `dispatch_notes` also carries a row-level read rule (northern
 * notes only); `depots` carries none, so a link to a depot is the control that
 * the membership is live. A link target is judged by the same read rules a read
 * of it applies, and those resolve a group grant like a role grant.
 */
const dispatchLinkDesk = {
  name: 'dispatch-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }], groups: [{ name: 'ops' }] },
  tables: [
    {
      id: 41,
      name: 'dispatch_notes',
      fields: [
        { id: 1, name: 'summary', type: 'single-line-text', required: true },
        { id: 2, name: 'region', type: 'single-line-text' },
      ],
      permissions: { read: ['admin', 'group:ops'] },
      rowLevelPermissions: {
        read: { when: { field: 'region', operator: 'eq', value: 'north' } },
      },
    },
    {
      id: 42,
      name: 'depots',
      fields: [{ id: 1, name: 'code', type: 'single-line-text', required: true }],
      permissions: { read: ['admin', 'group:ops'] },
    },
    {
      id: 43,
      name: 'dispatch_runs',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'note',
          type: 'relationship',
          relatedTable: 'dispatch_notes',
          relationType: 'many-to-one',
          displayField: 'summary',
        },
        {
          id: 3,
          name: 'depot',
          type: 'relationship',
          relatedTable: 'depots',
          relationType: 'many-to-one',
          displayField: 'code',
        },
      ],
      permissions: { read: ['admin', 'group:ops'], create: ['admin', 'group:ops'] },
    },
  ],
} as const

const seedLabels =
  "INSERT INTO labels (id, name, owner_id, visibility) VALUES (1, 'Roadmap', 'nobody', 'team'), (2, 'Hiring', 'nobody', 'team'), (3, 'Acquisition talks', 'theo', 'private')"
const seedBudgets = "INSERT INTO budgets (id, name) VALUES (7, 'Board reserve'), (8, 'M&A fund')"

test.describe('US-RECORDS-API-CRUD-OPERATIONS-LINK-TARGET-READ: Link target read check', () => {
  // ============================================================================
  // @spec tests - one per acceptance criterion
  // ============================================================================

  test(
    'API-TABLES-RECORDS-CREATE-031: creating a record linked to a row a row-level read rule hides answers as a link to a missing row and stores nothing',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: two team labels, a private label Theo owns, and Maya, a member
      // who may read the team labels only
      await startServerWithSchema(studioDesk)
      await executeQuery(seedLabels)
      await createAuthenticatedMember({ email: 'maya@studio.example' })

      // WHEN (control): Maya files a new project under a team label
      const readable = await request.post('/api/tables/projects/records', {
        data: { fields: { title: 'Website refresh', label: 1 } },
      })

      // THEN: the project is created under that label
      expect(readable.status()).toBe(201)

      // WHEN: she files one under a label that does not exist
      const missing = await request.post('/api/tables/projects/records', {
        data: { fields: { title: 'Hiring plan', label: 99 } },
      })

      // THEN: the create is refused as a reference to nothing
      expect(missing.status()).toBe(400)

      // WHEN: she files one under Theo's private label
      const hidden = await request.post('/api/tables/projects/records', {
        data: { fields: { title: 'Acquisition memo', label: 3 } },
      })

      // THEN: the answer is exactly the missing label's, status and body
      expect(hidden.status()).toBe(missing.status())
      expect(await hidden.json()).toEqual(await missing.json())

      // AND: no project was filed under the private label
      const filed = await executeQuery(
        "SELECT COUNT(*) AS n FROM projects WHERE title = 'Acquisition memo' OR label = 3"
      )
      expect(Number(filed.rows[0]?.n)).toBe(0)
    }
  )

  test(
    'API-TABLES-RECORDS-CREATE-032: creating a record linked to a row of a table the caller may not read answers as a link to a missing row, and an admin still links it',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: budgets only an admin may read
      await startServerWithSchema(studioDesk)
      await executeQuery(seedBudgets)

      // WHEN (control): an admin files a project against the board reserve
      await createAuthenticatedAdmin({ email: 'admin@studio.example' })
      const byAdmin = await request.post('/api/tables/projects/records', {
        data: { fields: { title: 'Office move', budget: 7 } },
      })

      // THEN: the admin's link is written
      expect(byAdmin.status()).toBe(201)

      // WHEN: Maya, a member, files a project against a budget that does not exist
      await createAuthenticatedMember({ email: 'maya@studio.example' })
      const missing = await request.post('/api/tables/projects/records', {
        data: { fields: { title: 'Hiring plan', budget: 99 } },
      })

      // THEN: the create is refused as a reference to nothing
      expect(missing.status()).toBe(400)

      // WHEN: she files one against the board reserve she may not read
      const hidden = await request.post('/api/tables/projects/records', {
        data: { fields: { title: 'Acquisition memo', budget: 7 } },
      })

      // THEN: the answer is exactly the missing budget's, status and body
      expect(hidden.status()).toBe(missing.status())
      expect(await hidden.json()).toEqual(await missing.json())

      // AND: only the admin's project is filed against the board reserve
      const filed = await executeQuery('SELECT title FROM projects WHERE budget = 7')
      expect(filed.rows).toEqual([{ title: 'Office move' }])
    }
  )

  test(
    'API-TABLES-RECORDS-UPDATE-025: updating a link to a row a row-level read rule hides answers as a link to a missing row and keeps the stored link',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a project with no label, one already filed under Theo's private
      // label, the three labels, and Maya, a member
      await startServerWithSchema(studioDesk)
      await executeQuery([
        seedLabels,
        "INSERT INTO projects (id, title, label) VALUES (100, 'Studio rebrand', NULL), (102, 'Due diligence', 3)",
      ])
      await createAuthenticatedMember({ email: 'maya@studio.example' })

      // WHEN (control): Maya files the project under a team label
      const readable = await request.patch('/api/tables/projects/records/100', {
        data: { fields: { label: 1 } },
      })

      // THEN: the link is written
      expect(readable.status()).toBe(200)

      // WHEN: she moves it to a label that does not exist
      const missing = await request.patch('/api/tables/projects/records/100', {
        data: { fields: { label: 99 } },
      })

      // THEN: the update is refused as a reference to nothing
      expect(missing.status()).toBe(400)

      // WHEN: she moves it to Theo's private label
      const hidden = await request.patch('/api/tables/projects/records/100', {
        data: { fields: { label: 3 } },
      })

      // THEN: the answer is exactly the missing label's, status and body
      expect(hidden.status()).toBe(missing.status())
      expect(await hidden.json()).toEqual(await missing.json())

      // AND: the project is still filed under the team label
      const stored = await executeQuery('SELECT label FROM projects WHERE id = 100')
      expect(stored.rows[0]).toEqual({ label: 1 })

      // WHEN (control): she retitles the project already filed under the private
      // label, sending back the key it already holds
      const unchanged = await request.patch('/api/tables/projects/records/102', {
        data: { fields: { title: 'Due diligence, phase two', label: 3 } },
      })

      // THEN: a link the record already holds is not a new link, and the save goes through
      expect(unchanged.status()).toBe(200)
      const kept = await executeQuery('SELECT title, label FROM projects WHERE id = 102')
      expect(kept.rows[0]).toEqual({ title: 'Due diligence, phase two', label: 3 })
    }
  )

  test(
    'API-TABLES-RECORDS-UPDATE-026: updating a link to a row of a table the caller may not read answers as a link to a missing row, and an admin still links it',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a project, and two budgets only an admin may read
      await startServerWithSchema(studioDesk)
      await executeQuery([
        seedBudgets,
        "INSERT INTO projects (id, title) VALUES (100, 'Studio rebrand')",
      ])

      // WHEN (control): an admin charges the project to the board reserve
      await createAuthenticatedAdmin({ email: 'admin@studio.example' })
      const byAdmin = await request.patch('/api/tables/projects/records/100', {
        data: { fields: { budget: 7 } },
      })

      // THEN: the admin's link is written
      expect(byAdmin.status()).toBe(200)

      // WHEN: Maya, a member, moves it to a budget that does not exist
      await createAuthenticatedMember({ email: 'maya@studio.example' })
      const missing = await request.patch('/api/tables/projects/records/100', {
        data: { fields: { budget: 99 } },
      })

      // THEN: the update is refused as a reference to nothing
      expect(missing.status()).toBe(400)

      // WHEN: she moves it to the M&A fund she may not read
      const hidden = await request.patch('/api/tables/projects/records/100', {
        data: { fields: { budget: 8 } },
      })

      // THEN: the answer is exactly the missing budget's, status and body
      expect(hidden.status()).toBe(missing.status())
      expect(await hidden.json()).toEqual(await missing.json())

      // AND: the project is still charged to the board reserve
      const stored = await executeQuery('SELECT budget FROM projects WHERE id = 100')
      expect(stored.rows[0]).toEqual({ budget: 7 })
    }
  )

  test(
    'API-TABLES-RECORDS-CREATE-033: creating a record whose many-to-many links name a row the caller may not read answers as a link to a missing row and stores nothing',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: two team labels, a private label Theo owns, and Maya, a member
      await startServerWithSchema(studioDesk)
      await executeQuery(seedLabels)
      await createAuthenticatedMember({ email: 'maya@studio.example' })

      // WHEN (control): Maya creates a project tagged with both team labels
      const readable = await request.post('/api/tables/projects/records', {
        data: { fields: { title: 'Website refresh', labels: [1, 2] } },
      })

      // THEN: the project is created with both links
      expect(readable.status()).toBe(201)

      // WHEN: she creates one tagged with a team label and a label that does not exist
      const missing = await request.post('/api/tables/projects/records', {
        data: { fields: { title: 'Hiring plan', labels: [1, 99] } },
      })

      // THEN: the create is refused as a reference to nothing
      expect(missing.status()).toBe(400)

      // WHEN: she creates one tagged with a team label and Theo's private label
      const hidden = await request.post('/api/tables/projects/records', {
        data: { fields: { title: 'Acquisition memo', labels: [1, 3] } },
      })

      // THEN: the answer is exactly the missing label's, status and body
      expect(hidden.status()).toBe(missing.status())
      expect(await hidden.json()).toEqual(await missing.json())

      // AND: neither refused create left a project or a link behind
      const projects = await executeQuery('SELECT title FROM projects ORDER BY id')
      expect(projects.rows).toEqual([{ title: 'Website refresh' }])
      const privateLinks = await executeQuery(
        'SELECT COUNT(*) AS n FROM projects_labels WHERE label_id = 3'
      )
      expect(Number(privateLinks.rows[0]?.n)).toBe(0)
    }
  )

  test(
    'API-TABLES-RECORDS-UPDATE-027: setting many-to-many links that name a row the caller may not read answers as a link to a missing row and keeps the stored links',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a project, the three labels, and Maya, a member
      await startServerWithSchema(studioDesk)
      await executeQuery([
        seedLabels,
        "INSERT INTO projects (id, title) VALUES (100, 'Studio rebrand')",
      ])
      await createAuthenticatedMember({ email: 'maya@studio.example' })

      // WHEN (control): Maya tags the project with both team labels
      const readable = await request.patch('/api/tables/projects/records/100', {
        data: { fields: { labels: [1, 2] } },
      })

      // THEN: both links are written
      expect(readable.status()).toBe(200)

      // WHEN: she sets its labels to a team label and a label that does not exist
      const missing = await request.patch('/api/tables/projects/records/100', {
        data: { fields: { labels: [1, 99] } },
      })

      // THEN: the update is refused as a reference to nothing
      expect(missing.status()).toBe(400)

      // WHEN: she sets its labels to a team label and Theo's private label
      const hidden = await request.patch('/api/tables/projects/records/100', {
        data: { fields: { labels: [1, 3] } },
      })

      // THEN: the answer is exactly the missing label's, status and body
      expect(hidden.status()).toBe(missing.status())
      expect(await hidden.json()).toEqual(await missing.json())

      // AND: the project keeps exactly the two team labels
      const links = await executeQuery(
        'SELECT label_id FROM projects_labels WHERE project_id = 100 ORDER BY label_id'
      )
      expect(links.rows.map((row) => Number(row.label_id))).toEqual([1, 2])
    }
  )

  test(
    "API-TABLES-RECORDS-CREATE-034: a group: read grant lets a member link a row the related table's row-level rule shows them",
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: a dispatch desk whose runs link a dispatch note and a depot. Both
      // related tables are read through the `ops` group only; the notes also
      // carry a row rule showing a dispatcher the northern notes, the depots
      // none. Olivia is a plain member in the ops group.
      await startServerWithSchema(dispatchLinkDesk)
      await createAuthenticatedAdmin({ email: 'lead@dispatch.example', password: 'Admin123!' })
      const { user } = await createAuthenticatedUser({
        email: 'olivia@dispatch.example',
        password: 'Pass123!',
        name: 'Olivia Dispatcher',
      })
      await signIn({ email: 'lead@dispatch.example', password: 'Admin123!' })
      const teams = await (await request.get('/api/auth/organization/list-teams')).json()
      const teamId = teams.teams.find((t: { name: string }) => t.name === 'ops')?.id
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId, userId: user.id },
      })
      await executeQuery(
        "INSERT INTO dispatch_notes (id, summary, region) VALUES (100, 'Truck 12 leaves Lille at 06:00', 'north'), (101, 'Marseille dock closed for inspection', 'south')"
      )
      await executeQuery("INSERT INTO depots (id, code) VALUES (100, 'LIL-01')")
      await signIn({ email: 'olivia@dispatch.example', password: 'Pass123!' })

      // AND (control): the same group grant lets her link a depot, a table with no row rule
      const depotRun = await request.post('/api/tables/dispatch_runs/records', {
        data: { fields: { title: 'Lille morning run', depot: 100 } },
      })
      expect(depotRun.status()).toBe(201)

      // WHEN: she files a run under the northern note, which the row rule shows her
      const northernRun = await request.post('/api/tables/dispatch_runs/records', {
        data: { fields: { title: 'Lille 06:00 departure', note: 100 } },
      })

      // THEN: the run is created and linked to that note
      expect(northernRun.status()).toBe(201)
      const linked = await executeQuery(
        "SELECT note FROM dispatch_runs WHERE title = 'Lille 06:00 departure'"
      )
      expect(Number(linked.rows[0]?.['note'])).toBe(100)

      // AND: the southern note the rule hides still answers as a missing one
      const missing = await request.post('/api/tables/dispatch_runs/records', {
        data: { fields: { title: 'Ghost run', note: 999 } },
      })
      const southern = await request.post('/api/tables/dispatch_runs/records', {
        data: { fields: { title: 'Marseille inspection run', note: 101 } },
      })
      expect(missing.status()).toBe(400)
      expect(southern.status()).toBe(missing.status())
      expect(await southern.json()).toEqual(await missing.json())
    }
  )

  // ============================================================================
  // @regression test - one workflow covering every @spec above
  // ============================================================================

  test(
    'API-TABLES-RECORDS-LINK-TARGET-READ-REGRESSION: a member cannot tell a hidden link target from a missing one on any single-record write, and an admin still links it',
    { tag: ['@regression', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedUser,
      signIn,
    }) => {
      test.setTimeout(60_000)

      await startServerWithSchema(studioDesk)
      await executeQuery([
        seedLabels,
        seedBudgets,
        "INSERT INTO projects (id, title) VALUES (100, 'Studio rebrand'), (101, 'Brand book')",
      ])
      await createAuthenticatedAdmin({ email: 'admin@studio.example' })
      const byAdminCreate = await request.post('/api/tables/projects/records', {
        data: { fields: { title: 'Office move', budget: 7 } },
      })
      expect(byAdminCreate.status()).toBe(201)
      const byAdminPatch = await request.patch('/api/tables/projects/records/101', {
        data: { fields: { budget: 7 } },
      })
      expect(byAdminPatch.status()).toBe(200)
      await createAuthenticatedMember({ email: 'maya@studio.example' })

      await test.step('API-TABLES-RECORDS-CREATE-031: creating a record linked to a row a row-level read rule hides answers as a link to a missing row and stores nothing', async () => {
        const readable = await request.post('/api/tables/projects/records', {
          data: { fields: { title: 'Website refresh', label: 1 } },
        })
        expect(readable.status()).toBe(201)
        const missing = await request.post('/api/tables/projects/records', {
          data: { fields: { title: 'Hiring plan', label: 99 } },
        })
        expect(missing.status()).toBe(400)
        const hidden = await request.post('/api/tables/projects/records', {
          data: { fields: { title: 'Acquisition memo', label: 3 } },
        })
        expect(hidden.status()).toBe(missing.status())
        expect(await hidden.json()).toEqual(await missing.json())
        const filed = await executeQuery(
          "SELECT COUNT(*) AS n FROM projects WHERE title = 'Acquisition memo' OR label = 3"
        )
        expect(Number(filed.rows[0]?.n)).toBe(0)
      })

      await test.step('API-TABLES-RECORDS-CREATE-032: creating a record linked to a row of a table the caller may not read answers as a link to a missing row, and an admin still links it', async () => {
        const missing = await request.post('/api/tables/projects/records', {
          data: { fields: { title: 'Hiring plan', budget: 99 } },
        })
        expect(missing.status()).toBe(400)
        const hidden = await request.post('/api/tables/projects/records', {
          data: { fields: { title: 'Takeover memo', budget: 7 } },
        })
        expect(hidden.status()).toBe(missing.status())
        expect(await hidden.json()).toEqual(await missing.json())
        const filed = await executeQuery(
          'SELECT title FROM projects WHERE budget = 7 ORDER BY title'
        )
        expect(filed.rows).toEqual([{ title: 'Brand book' }, { title: 'Office move' }])
      })

      await test.step('API-TABLES-RECORDS-UPDATE-025: updating a link to a row a row-level read rule hides answers as a link to a missing row and keeps the stored link', async () => {
        await executeQuery(
          "INSERT INTO projects (id, title, label) VALUES (102, 'Due diligence', 3)"
        )
        const readable = await request.patch('/api/tables/projects/records/100', {
          data: { fields: { label: 1 } },
        })
        expect(readable.status()).toBe(200)
        const missing = await request.patch('/api/tables/projects/records/100', {
          data: { fields: { label: 99 } },
        })
        expect(missing.status()).toBe(400)
        const hidden = await request.patch('/api/tables/projects/records/100', {
          data: { fields: { label: 3 } },
        })
        expect(hidden.status()).toBe(missing.status())
        expect(await hidden.json()).toEqual(await missing.json())
        const stored = await executeQuery('SELECT label FROM projects WHERE id = 100')
        expect(stored.rows[0]).toEqual({ label: 1 })
        const unchanged = await request.patch('/api/tables/projects/records/102', {
          data: { fields: { title: 'Due diligence, phase two', label: 3 } },
        })
        expect(unchanged.status()).toBe(200)
        const kept = await executeQuery('SELECT title, label FROM projects WHERE id = 102')
        expect(kept.rows[0]).toEqual({ title: 'Due diligence, phase two', label: 3 })
      })

      await test.step('API-TABLES-RECORDS-UPDATE-026: updating a link to a row of a table the caller may not read answers as a link to a missing row, and an admin still links it', async () => {
        const missing = await request.patch('/api/tables/projects/records/101', {
          data: { fields: { budget: 99 } },
        })
        expect(missing.status()).toBe(400)
        const hidden = await request.patch('/api/tables/projects/records/101', {
          data: { fields: { budget: 8 } },
        })
        expect(hidden.status()).toBe(missing.status())
        expect(await hidden.json()).toEqual(await missing.json())
        const stored = await executeQuery('SELECT budget FROM projects WHERE id = 101')
        expect(stored.rows[0]).toEqual({ budget: 7 })
      })

      await test.step('API-TABLES-RECORDS-CREATE-033: creating a record whose many-to-many links name a row the caller may not read answers as a link to a missing row and stores nothing', async () => {
        const readable = await request.post('/api/tables/projects/records', {
          data: { fields: { title: 'Careers page', labels: [1, 2] } },
        })
        expect(readable.status()).toBe(201)
        const missing = await request.post('/api/tables/projects/records', {
          data: { fields: { title: 'Hiring plan', labels: [1, 99] } },
        })
        expect(missing.status()).toBe(400)
        const hidden = await request.post('/api/tables/projects/records', {
          data: { fields: { title: 'Acquisition memo', labels: [1, 3] } },
        })
        expect(hidden.status()).toBe(missing.status())
        expect(await hidden.json()).toEqual(await missing.json())
        const refused = await executeQuery(
          "SELECT COUNT(*) AS n FROM projects WHERE title IN ('Hiring plan', 'Acquisition memo')"
        )
        expect(Number(refused.rows[0]?.n)).toBe(0)
        const privateLinks = await executeQuery(
          'SELECT COUNT(*) AS n FROM projects_labels WHERE label_id = 3'
        )
        expect(Number(privateLinks.rows[0]?.n)).toBe(0)
      })

      await test.step('API-TABLES-RECORDS-UPDATE-027: setting many-to-many links that name a row the caller may not read answers as a link to a missing row and keeps the stored links', async () => {
        const readable = await request.patch('/api/tables/projects/records/100', {
          data: { fields: { labels: [1, 2] } },
        })
        expect(readable.status()).toBe(200)
        const missing = await request.patch('/api/tables/projects/records/100', {
          data: { fields: { labels: [1, 99] } },
        })
        expect(missing.status()).toBe(400)
        const hidden = await request.patch('/api/tables/projects/records/100', {
          data: { fields: { labels: [1, 3] } },
        })
        expect(hidden.status()).toBe(missing.status())
        expect(await hidden.json()).toEqual(await missing.json())
        const links = await executeQuery(
          'SELECT label_id FROM projects_labels WHERE project_id = 100 ORDER BY label_id'
        )
        expect(links.rows.map((row) => Number(row.label_id))).toEqual([1, 2])
      })

      // ── Story 1: a member granted through a group links the rows a row-level rule shows them

      {
        await test.step('API-TABLES-RECORDS-LINK-TARGET-READ-REGRESSION-2: a member granted through a group links the rows a row-level rule shows them', async () => {
          await startServerWithSchema(dispatchLinkDesk, { freshDatabase: true })
          await createAuthenticatedAdmin({ email: 'lead@dispatch.example', password: 'Admin123!' })
          const { user } = await createAuthenticatedUser({
            email: 'olivia@dispatch.example',
            password: 'Pass123!',
            name: 'Olivia Dispatcher',
          })
          await signIn({ email: 'lead@dispatch.example', password: 'Admin123!' })
          const teams = await (await request.get('/api/auth/organization/list-teams')).json()
          const teamId = teams.teams.find((t: { name: string }) => t.name === 'ops')?.id
          await request.post('/api/auth/organization/add-team-member', {
            data: { teamId, userId: user.id },
          })
          await executeQuery(
            "INSERT INTO dispatch_notes (id, summary, region) VALUES (100, 'Truck 12 leaves Lille at 06:00', 'north'), (101, 'Marseille dock closed for inspection', 'south')"
          )
          await executeQuery("INSERT INTO depots (id, code) VALUES (100, 'LIL-01')")
          await signIn({ email: 'olivia@dispatch.example', password: 'Pass123!' })
        })

        await test.step("API-TABLES-RECORDS-CREATE-034: a group: read grant lets a member link a row the related table's row-level rule shows them", async () => {
          const depotRun = await request.post('/api/tables/dispatch_runs/records', {
            data: { fields: { title: 'Lille morning run', depot: 100 } },
          })
          expect(depotRun.status()).toBe(201)
          const northernRun = await request.post('/api/tables/dispatch_runs/records', {
            data: { fields: { title: 'Lille 06:00 departure', note: 100 } },
          })
          expect(northernRun.status()).toBe(201)
          const missing = await request.post('/api/tables/dispatch_runs/records', {
            data: { fields: { title: 'Ghost run', note: 999 } },
          })
          const southern = await request.post('/api/tables/dispatch_runs/records', {
            data: { fields: { title: 'Marseille inspection run', note: 101 } },
          })
          expect(missing.status()).toBe(400)
          expect(southern.status()).toBe(missing.status())
          expect(await southern.json()).toEqual(await missing.json())
        })
      }
    }
  )
})
