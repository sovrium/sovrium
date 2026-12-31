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
 * E2E Tests for Records List — Views, Grouping, Aggregation and Filter Safety
 *
 * This file owns the query parameters that RESHAPE or RESTRICT the result set server-side — `view`,
 * `groupBy`, `aggregate` and `filter` — including the guarantee that a filter VALUE is bound as a
 * query parameter rather than interpolated into SQL.
 *
 * The plain listing contract (rows, order, page window, column selection) lives
 * in the sibling listing-sorting-and-field-selection.spec.ts.
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion
 * 2. @regression test - ONE optimized workflow over a unioned tables[] boot,
 *    plus the checkbox-literal workflow on both engines
 */

/** A pipeline of deals whose `stage` is free text, read and written by anyone signed in. */
const openDealsApp = {
  name: 'deals-api',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 3,
      name: 'deals',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'stage', type: 'single-line-text' },
      ],
    },
  ],
} as const

/** Five deals: two closed, two open, one with no stage yet. */
const seedOpenDeals = async (request: {
  post: (url: string, options: { data: unknown }) => Promise<{ status: () => number }>
}) => {
  const created = await request.post('/api/tables/deals/records/batch', {
    data: {
      records: [
        { fields: { title: 'Northwind renewal', stage: 'Prospect' } },
        { fields: { title: 'Tidewater onboarding', stage: 'Won' } },
        { fields: { title: 'Lumen analytics add-on', stage: 'Negotiation' } },
        { fields: { title: 'Cardinal fleet tracking', stage: 'Lost' } },
        { fields: { title: 'Helios intake' } },
      ],
    },
  })
  expect(created.status()).toBe(201)
}

/** The status and the sorted titles a one-condition `stage` filter answers. */
const dealTitlesFor = async (
  request: {
    get: (url: string) => Promise<{ status: () => number; json: () => Promise<unknown> }>
  },
  operator: 'in' | 'notIn',
  value: readonly string[]
): Promise<{ status: number; titles: string[] }> => {
  const filter = encodeURIComponent(JSON.stringify({ and: [{ field: 'stage', operator, value }] }))
  const response = await request.get(`/api/tables/deals/records?filter=${filter}&limit=50`)
  if (response.status() !== 200) return { status: response.status(), titles: [] }
  const { records } = (await response.json()) as {
    records: { fields: { title: string } }[]
  }
  return { status: 200, titles: records.map((r) => r.fields.title).sort() }
}

/** Notes marked with one or several topics, and naming the people who follow them. */
const followedNotesApp = {
  name: 'followed-notes-api',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 3,
      name: 'notes',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'topics', type: 'multi-select', options: ['internal', 'open', 'press'] },
        { id: 3, name: 'followers', type: 'user', allowMultiple: true },
      ],
    },
  ],
} as const

/**
 * API-TABLES-RECORDS-LIST-117's criterion, shared by the @spec and the
 * regression: five notes, their topics and followers compared under the four
 * operators.
 */
const expectSeveralValuesCompared = async ({
  request,
  signUp,
  createAuthenticatedUser,
}: Pick<ServerFixtures, 'signUp' | 'createAuthenticatedUser'> & {
  readonly request: APIRequestContext
}): Promise<void> => {
  const { user: ada } = await signUp({
    email: 'ada@press.example',
    password: 'AdaPress123!',
    name: 'Ada Lovelace',
  })
  const { user: bo } = await createAuthenticatedUser({
    email: 'bo@press.example',
    password: 'BoPress123!',
    name: 'Bo Lindqvist',
  })
  const created = await request.post('/api/tables/notes/records/batch', {
    data: {
      records: [
        { fields: { title: 'Budget cuts', topics: ['internal'], followers: [ada.id] } },
        {
          fields: {
            title: 'Merger talks',
            topics: ['open', 'internal'],
            followers: [bo.id, ada.id],
          },
        },
        { fields: { title: 'Opening hours', topics: ['open'], followers: [bo.id] } },
        { fields: { title: 'Cleared draft', topics: [], followers: [] } },
        { fields: { title: 'Untouched draft' } },
      ],
    },
  })
  expect(created.status(), await created.text()).toBe(201)

  // WHEN: each field is compared with one value under the four operators
  const answers: Record<string, unknown> = {}
  for (const [field, value] of [
    ['topics', 'internal'],
    ['followers', ada.id],
  ] as const) {
    for (const operator of ['equals', 'in', 'notEquals', 'notIn'] as const) {
      const compared = operator === 'in' || operator === 'notIn' ? [value] : value
      const filter = JSON.stringify({ and: [{ field, operator, value: compared }] })
      const response = await request.get(
        `/api/tables/notes/records?filter=${encodeURIComponent(filter)}`
      )
      const { records = [] } = (await response.json()) as {
        records?: { fields: { title: string } }[]
      }
      answers[`${field} ${operator}`] = [
        response.status(),
        ...records.map((record) => record.fields.title).toSorted(),
      ]
    }
  }

  // THEN: the first two answer the two notes holding the value, alone or
  // among others; the last two the one note holding something else only
  const holding = [200, 'Budget cuts', 'Merger talks']
  const without = [200, 'Opening hours']
  expect(answers).toEqual({
    'topics equals': holding,
    'topics in': holding,
    'topics notEquals': without,
    'topics notIn': without,
    'followers equals': holding,
    'followers in': holding,
    'followers notEquals': without,
    'followers notIn': without,
  })
}

/** A task list whose `done` checkbox anyone signed in reads and writes. */
const checkboxTasksApp = {
  name: 'checkbox-tasks-api',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 4,
      name: 'checklist_tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'done', type: 'checkbox' },
      ],
    },
  ],
} as const

const DONE_TITLES = ['Archive last quarter', 'Ship the invoices export']
const OPEN_TITLES = [
  'Answer the security questionnaire',
  'Renew the domain',
  'Rotate the staging certificate',
]

/** Five tasks: three still open, two done. */
const seedCheckboxTasks = async (request: {
  post: (url: string, options: { data: unknown }) => Promise<{ status: () => number }>
}) => {
  const created = await request.post('/api/tables/checklist_tasks/records/batch', {
    data: {
      records: [
        ...OPEN_TITLES.map((title) => ({ fields: { title, done: false } })),
        ...DONE_TITLES.map((title) => ({ fields: { title, done: true } })),
      ],
    },
  })
  expect(created.status()).toBe(201)
}

/** The status and the sorted titles a JSON `done equals <value>` filter answers. */
const doneTitlesFor = async (
  request: {
    get: (url: string) => Promise<{ status: () => number; json: () => Promise<unknown> }>
  },
  value: boolean | number | string
): Promise<{ status: number; titles: string[] }> => {
  const filter = encodeURIComponent(
    JSON.stringify({ and: [{ field: 'done', operator: 'equals', value }] })
  )
  const response = await request.get(`/api/tables/checklist_tasks/records?filter=${filter}`)
  if (response.status() !== 200) return { status: response.status(), titles: [] }
  const { records } = (await response.json()) as {
    records: { fields: { title: string } }[]
  }
  return { status: 200, titles: records.map((r) => r.fields.title).sort() }
}

/** Two milestones and four tasks planned against them. */
const seedDeliveryPlan = async (request: {
  post: (url: string, options: { data: unknown }) => Promise<{ status: () => number }>
}) => {
  const milestones = await request.post('/api/tables/milestones/records/batch', {
    data: {
      records: [
        { fields: { name: 'Beta', deadline: '2026-10-15' } },
        { fields: { name: 'Launch', deadline: '2026-12-01' } },
      ],
    },
  })
  expect(milestones.status()).toBe(201)
  const tasks = await request.post('/api/tables/tasks/records/batch', {
    data: {
      records: [
        {
          fields: {
            title: 'Draft the pricing page',
            due_date: '2026-10-02',
            estimate_hours: 6,
            milestone: 1,
          },
        },
        {
          fields: {
            title: 'Record the demo video',
            due_date: '2026-11-20',
            estimate_hours: 12,
            milestone: 2,
          },
        },
        {
          fields: {
            title: 'Invite the beta cohort',
            due_date: '2026-10-09',
            estimate_hours: 3,
            milestone: 1,
          },
        },
        {
          fields: {
            title: 'Write the launch post',
            due_date: '2026-11-03',
            estimate_hours: 5,
            milestone: 2,
          },
        },
      ],
    },
  })
  expect(tasks.status()).toBe(201)
}

/** One field's aggregate, whether it comes back bare or keyed by the field. */
const aggregateOf = (value: unknown, field: string): unknown =>
  typeof value === 'object' && value !== null
    ? (value as Readonly<Record<string, unknown>>)[field]
    : value

/**
 * API-TABLES-RECORDS-LIST-071, -072 — what a filter answers about a field the
 * caller may not read, and `isTrue` on a lookup of a checkbox.
 *
 * DEC-254: a filter on a field the caller may not read and a filter on a field
 * the table does not have are the same 404; a lookup of a checkbox (here
 * `claim_paid`, the claim's `paid`) filters as a checkbox does.
 */
const claimsTravelApp = {
  name: 'claims-travel-api',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'claims',
      fields: [
        { id: 1, name: 'description', type: 'single-line-text' as const },
        { id: 2, name: 'audit_note', type: 'long-text' as const },
        { id: 3, name: 'paid', type: 'checkbox' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        fields: [{ field: 'audit_note', read: ['admin'], write: ['admin'] }],
      },
    },
    {
      id: 2,
      name: 'trips',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'claim',
          type: 'relationship' as const,
          relatedTable: 'claims',
          relationType: 'many-to-one' as const,
          displayField: 'description',
        },
        {
          id: 3,
          name: 'claim_paid',
          type: 'lookup' as const,
          relationshipField: 'claim',
          relatedField: 'paid',
        },
      ],
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
    },
  ],
}

/** Two claims, one paid, and a trip on each; filed by an admin, then read as a member. */
const seedClaimsTravel = async (
  request: {
    post: (url: string, options: { data: unknown }) => Promise<{ status: () => number }>
  },
  dialect: string
) => {
  const claims = await request.post('/api/tables/claims/records/batch', {
    data: {
      records: [
        {
          fields: {
            description: 'Client dinner in Lyon',
            audit_note: 'Second dinner this month',
            paid: true,
          },
        },
        { fields: { description: 'Train to Brussels', audit_note: 'Fine', paid: false } },
      ],
    },
  })
  expect(claims.status(), dialect).toBe(201)
  const trips = await request.post('/api/tables/trips/records/batch', {
    data: {
      records: [
        { fields: { name: 'Lyon client visit', claim: 1 } },
        { fields: { name: 'Brussels trade fair', claim: 2 } },
      ],
    },
  })
  expect(trips.status(), dialect).toBe(201)
}

/**
 * A box office: events, and tickets pointing at them through relationships
 * whose `displayField` is a date, a number, a translated title, plain text, or
 * nothing at all. Anyone may read both tables, so the filters run anonymously.
 */
const boxOfficeApp = {
  name: 'box-office',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
  },
  tables: [
    {
      id: 1,
      name: 'events',
      fields: [
        { id: 1, name: 'starts_at', type: 'datetime' as const },
        { id: 2, name: 'seats', type: 'integer' as const },
        { id: 3, name: 'title', type: 'single-line-text' as const },
        { id: 4, name: 'headline', type: 'single-line-text' as const, translatable: true },
        {
          id: 5,
          name: 'tickets_many',
          type: 'relationship' as const,
          relatedTable: 'tickets',
          relationType: 'many-to-many' as const,
          reciprocalField: 'by_many',
        },
      ],
      permissions: { read: 'all' as const, create: 'authenticated' as const },
    },
    {
      id: 2,
      name: 'tickets',
      fields: [
        { id: 1, name: 'holder', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'by_date',
          type: 'relationship' as const,
          relatedTable: 'events',
          relationType: 'many-to-one' as const,
          displayField: 'starts_at',
        },
        {
          id: 3,
          name: 'by_int',
          type: 'relationship' as const,
          relatedTable: 'events',
          relationType: 'many-to-one' as const,
          displayField: 'seats',
        },
        {
          id: 4,
          name: 'by_text',
          type: 'relationship' as const,
          relatedTable: 'events',
          relationType: 'many-to-one' as const,
          displayField: 'title',
        },
        {
          id: 5,
          name: 'by_headline',
          type: 'relationship' as const,
          relatedTable: 'events',
          relationType: 'many-to-one' as const,
          displayField: 'headline',
        },
        {
          id: 6,
          name: 'by_none',
          type: 'relationship' as const,
          relatedTable: 'events',
          relationType: 'many-to-one' as const,
        },
        {
          id: 7,
          name: 'by_many',
          type: 'relationship' as const,
          relatedTable: 'events',
          relationType: 'many-to-many' as const,
          reciprocalField: 'tickets_many',
          displayField: 'seats',
        },
      ],
      permissions: { read: 'all' as const, create: 'authenticated' as const },
    },
  ],
}

/** Creates one event of the box office as the signed-in caller, answering its id. */
const createBoxOfficeEvent = async (
  request: APIRequestContext,
  fields: Readonly<Record<string, unknown>>
): Promise<number> => {
  const created = await request.post('/api/tables/events/records', { data: { fields } })
  expect(created.status(), await created.text()).toBe(201)
  return Number(((await created.json()) as { id: string | number }).id)
}

/** What an anonymous JSON `?filter` of one condition on the tickets answers: status, raw body, holders. */
const ticketsFilteredBy = async (
  request: APIRequestContext,
  condition: Readonly<Record<string, unknown>>
): Promise<{ readonly status: number; readonly text: string; readonly holders: string[] }> => {
  const filter = encodeURIComponent(JSON.stringify({ and: [condition] }))
  const response = await request.get(`/api/tables/tickets/records?filter=${filter}`)
  const text = await response.text()
  const holders =
    response.status() === 200
      ? (JSON.parse(text) as { records: { fields: { holder: string } }[] }).records
          .map((record) => record.fields.holder)
          .sort()
      : []
  return { status: response.status(), text, holders }
}

/** What a JSON `?filter` of one condition on the invoices answers: its status and raw body. */
const invoicesFilteredBy = async (
  request: APIRequestContext,
  condition: Readonly<Record<string, unknown>>
): Promise<{ readonly status: number; readonly text: string }> => {
  const filter = encodeURIComponent(JSON.stringify({ and: [condition] }))
  const response = await request.get(`/api/tables/invoices/records?filter=${filter}`)
  return { status: response.status(), text: await response.text() }
}

test.describe('US-RECORDS-API-FILTERING-SORTING-VIEWS-GROUPING: Views, Grouping, Aggregation and Filter Safety', () => {
  test.describe('Views and grouping on the list endpoint', () => {
    test(
      'API-TABLES-RECORDS-LIST-007: should return 200 with records filtered by view',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Table with records and a predefined view
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 6,
              name: 'projects',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'status', type: 'single-line-text' },
              ],
              views: [
                {
                  id: 'active_only',
                  name: 'Active Only',
                  filters: { and: [{ field: 'status', operator: 'equals', value: 'active' }] },
                },
              ],
            },
          ],
        })
        await executeQuery(`
          INSERT INTO projects (name, status)
          VALUES
            ('Active Project 1', 'active'),
            ('Active Project 2', 'active'),
            ('Completed Project', 'completed')
        `)

        // Create authenticated user
        await createAuthenticatedUser()

        // WHEN: User requests records with view parameter
        const response = await request.get('/api/tables/6/records', {
          params: {
            view: 'active_only',
          },
        })

        // THEN: Returns 200 with records filtered by view
        expect(response.status()).toBe(200)

        const data = await response.json()
        // THEN: assertion
        expect(data.records.length).toBeGreaterThan(0)
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-008: should return 200 with records grouped by status',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: Table with records having different status values
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 7,
              name: 'tasks',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'status', type: 'single-line-text' },
              ],
            },
          ],
        })
        await executeQuery(`
          INSERT INTO tasks (name, status)
          VALUES
            ('Task 1', 'active'),
            ('Task 2', 'active'),
            ('Task 3', 'completed')
        `)

        // Create authenticated user
        await createAuthenticatedUser()

        // WHEN: User requests records grouped by status field
        const response = await request.get('/api/tables/7/records', {
          params: {
            groupBy: 'status',
          },
        })

        // THEN: Returns 200 with records grouped by status
        expect(response.status()).toBe(200)

        const data = await response.json()
        // THEN: assertion
        expect(data).toHaveProperty('records')
      }
    )
  })

  // Dialect-parameterized, and not for symmetry. A view's `filters` compile
  // through `generateSqlCondition` — the same operator-to-SQL mapper the
  // rollup / lookup / count `filters` blocks use — and its output is handed to
  // whichever engine is running. SQLite is the zero-config default, i.e. the
  // engine most self-hosters actually run, so a Postgres-only run of view filtering would leave the
  // default engine unverified. The search and escaping arms are parameterized for the same reason.
  eachDialect('View-based filtering', (dialect) => {
    test(
      'API-TABLES-RECORDS-LIST-017: applies view filter to query',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A table with a saved view that filters by status=active
        await startServerWithSchema(
          {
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
                    id: 1,
                    name: 'active-tasks',
                    filters: { field: 'status', operator: 'equals', value: 'active' },
                  },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )
        await createAuthenticatedUser()
        await executeQuery(
          "INSERT INTO tasks (title, status) VALUES ('Active', 'active'), ('Done', 'done')"
        )

        // WHEN: Records are fetched using the view
        const response = await request.get('/api/tables/1/records?view=active-tasks')

        // THEN: Only records matching the view filter are returned
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records).toHaveLength(1)
        expect(data.records[0].fields.status).toBe('active')
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-018: applies view sort configuration',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A table with a saved view that sorts by title descending
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'tasks',
                fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
                views: [
                  { id: 1, name: 'sorted-view', sorts: [{ field: 'title', direction: 'desc' }] },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )
        await createAuthenticatedUser()
        await executeQuery("INSERT INTO tasks (title) VALUES ('Alpha'), ('Gamma'), ('Beta')")

        // WHEN: Records are fetched using the view
        const response = await request.get('/api/tables/1/records?view=sorted-view')

        // THEN: Records are returned in the view's sort order
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records[0].fields.title).toBe('Gamma')
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-019: returns 404 for non-existent view',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: A table without the requested view
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'tasks',
                fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
              },
            ],
          },
          { databaseEngine: dialect }
        )
        await createAuthenticatedUser()

        // WHEN: Records are fetched with a non-existent view name
        const response = await request.get('/api/tables/1/records?view=nonexistent-view')

        // THEN: API returns 404
        expect(response.status()).toBe(404)
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-020: combines view filter with additional query filters',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A view filtering active tasks, and records with different priorities
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'tasks',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'status', type: 'single-line-text' },
                  { id: 3, name: 'priority', type: 'single-line-text' },
                ],
                views: [
                  {
                    id: 1,
                    name: 'active',
                    filters: { field: 'status', operator: 'equals', value: 'active' },
                  },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )
        await createAuthenticatedUser()
        await executeQuery(`
          INSERT INTO tasks (title, status, priority) VALUES
            ('High Active', 'active', 'high'), ('Low Active', 'active', 'low'), ('High Done', 'done', 'high')
        `)

        // WHEN: View is combined with an additional priority filter
        const response = await request.get('/api/tables/1/records?view=active&filter=priority:high')

        // THEN: Only active + high priority records are returned
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records).toHaveLength(1)
        expect(data.records[0].fields.title).toBe('High Active')
      }
    )
  })

  /**
   * API-TABLES-RECORDS-LIST-061 — the api-only template's README call,
   * `?filter=done:false`. The shorthand reads `false` and `true` through the checkbox field, on
   * SQLite too, where the column holds 0 and 1.
   */
  eachDialect('Boolean shorthand filter', (dialect) => {
    test(
      'API-TABLES-RECORDS-LIST-061: a checkbox column filtered as field:false or field:true answers the rows it holds, as 0 and 1 do',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: five tasks, three still open and two done
        await startServerWithSchema(
          {
            name: 'task-api',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 2,
                name: 'tasks',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'done', type: 'checkbox' },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )
        await createAuthenticatedUser()
        const created = await request.post('/api/tables/tasks/records/batch', {
          data: {
            records: [
              { fields: { title: 'Rotate the staging certificate', done: false } },
              { fields: { title: 'Answer the security questionnaire', done: false } },
              { fields: { title: 'Renew the domain', done: false } },
              { fields: { title: 'Ship the invoices export', done: true } },
              { fields: { title: 'Archive last quarter', done: true } },
            ],
          },
        })
        expect(created.status()).toBe(201)

        /** The number of tasks a shorthand filter answers. */
        const countFor = async (filter: string): Promise<number> => {
          const response = await request.get(`/api/tables/tasks/records?filter=${filter}`)
          expect(response.status(), filter).toBe(200)
          return ((await response.json()) as { records: unknown[] }).records.length
        }

        // WHEN: the tasks are listed by 0 and 1, then by false and true
        const byNumber = [await countFor('done:0'), await countFor('done:1')]
        const byWord = [await countFor('done:false'), await countFor('done:true')]

        // THEN: 0 and 1 answer the open and the done tasks (positive control)
        expect(byNumber).toEqual([3, 2])

        // AND: false and true answer the same rows
        expect(byWord).toEqual([3, 2])
      }
    )
  })

  /**
   * API-TABLES-RECORDS-LIST-077 — the JSON `?filter` on a checkbox. As the `field:value` shorthand
   * does (LIST-061), it reads the literal through the field: `value: 1`, `value: 0`, `value:
   * "true"` and `"f"` are booleans on both engines, though PostgreSQL has no `boolean = integer`
   * operator and a SQLite column holds 1/0.
   */
  eachDialect('Checkbox literal in a JSON filter', (dialect) => {
    test(
      'API-TABLES-RECORDS-LIST-077: a JSON filter comparing a checkbox with 1, 0, true, "true" or "f" answers the ticked or unticked records',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: five tasks, three still open and two done
        await startServerWithSchema(checkboxTasksApp, {
          databaseEngine: dialect,
          freshDatabase: true,
        })
        await createAuthenticatedUser()
        await seedCheckboxTasks(request)

        // WHEN: the tasks are filtered on `done = true` (positive control)
        // THEN: the two done tasks
        expect(await doneTitlesFor(request, true)).toEqual({ status: 200, titles: DONE_TITLES })

        // WHEN: the same filter is written with the number 1 and the number 0
        // THEN: 1 answers the done tasks and 0 the open ones
        expect(await doneTitlesFor(request, 1)).toEqual({ status: 200, titles: DONE_TITLES })
        expect(await doneTitlesFor(request, 0)).toEqual({ status: 200, titles: OPEN_TITLES })

        // WHEN: it is written with the word "true" and the letter "f"
        // THEN: they answer the done and the open tasks
        expect(await doneTitlesFor(request, 'true')).toEqual({ status: 200, titles: DONE_TITLES })
        expect(await doneTitlesFor(request, 'f')).toEqual({ status: 200, titles: OPEN_TITLES })
      }
    )
  })

  /**
   * API-TABLES-RECORDS-LIST-087 — a `?filter` value its column cannot hold. `amount greaterThan
   * "abc"` and `amount contains "41"` on a number field are refused with the field named, before
   * any query runs, because the two engines would read them differently. A record page's route
   * segment is checked against its column's type the same way.
   */
  const pricedInvoicesApp = {
    name: 'priced-invoices-api',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    tables: [
      {
        id: 4,
        name: 'invoices',
        fields: [
          { id: 1, name: 'client', type: 'single-line-text' as const },
          { id: 2, name: 'amount', type: 'number' as const },
        ],
      },
    ],
  }

  eachDialect('Filter value its column cannot hold', (dialect) => {
    test(
      'API-TABLES-RECORDS-LIST-087: a filter value its number column cannot hold, or a text operator on a number, is refused with 400 naming the field, never a 500 or rows nobody asked for',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: three invoices with their amounts
        await startServerWithSchema(pricedInvoicesApp, {
          databaseEngine: dialect,
          freshDatabase: true,
        })
        await createAuthenticatedUser()
        const created = await request.post('/api/tables/invoices/records/batch', {
          data: {
            records: [
              { fields: { client: 'Ada Lovelace', amount: 4120 } },
              { fields: { client: 'Grace Hopper', amount: 890 } },
              { fields: { client: 'Alan Turing', amount: 3400 } },
            ],
          },
        })
        expect(created.status()).toBe(201)

        // WHEN: the amount is compared with a word
        const wordForNumber = await invoicesFilteredBy(request, {
          field: 'amount',
          operator: 'greaterThan',
          value: 'abc',
        })

        // THEN: 400 BAD_REQUEST naming the field, and no database text
        expect(wordForNumber.status).toBe(400)
        const refusal = JSON.parse(wordForNumber.text) as { code: string; message: string }
        expect(refusal.code).toBe('BAD_REQUEST')
        expect(refusal.message).toContain('amount')
        expect(wordForNumber.text).not.toMatch(
          /invalid input syntax|operator does not exist|SQLSTATE|PostgresError|SQLiteError|Failed query/i
        )

        // WHEN: the amount is asked to contain a text, an operator numbers do not take
        const textOnNumber = await invoicesFilteredBy(request, {
          field: 'amount',
          operator: 'contains',
          value: '41',
        })

        // THEN: the same refusal, naming the field
        expect(textOnNumber.status).toBe(400)
        const textRefusal = JSON.parse(textOnNumber.text) as { code: string; message: string }
        expect(textRefusal.code).toBe('BAD_REQUEST')
        expect(textRefusal.message).toContain('amount')
        expect(textOnNumber.text).not.toMatch(
          /function lower|operator does not exist|SQLSTATE|PostgresError|SQLiteError|Failed query/i
        )

        // WHEN (control): the amount is compared with a number
        const wellTyped = await invoicesFilteredBy(request, {
          field: 'amount',
          operator: 'greaterThan',
          value: 3000,
        })

        // THEN: the two invoices above 3000
        expect(wellTyped.status).toBe(200)
        const clients = (
          JSON.parse(wellTyped.text) as { records: { fields: { client: string } }[] }
        ).records
          .map((record) => record.fields.client)
          .sort()
        expect(clients).toEqual(['Ada Lovelace', 'Alan Turing'])
      }
    )
  })

  eachDialect('Filter on a relationship read through a non-text display field', (dialect) => {
    test(
      'API-TABLES-RECORDS-LIST-088: an anonymous equals or contains filter on a relationship whose display field is a date, a number, a translated text or absent answers 200 with the same tickets on both engines, never a 500 or SQL text',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, signOut }) => {
        // GIVEN: two events, and one ticket pointing at each through every relationship
        await startServerWithSchema(boxOfficeApp, { databaseEngine: dialect, freshDatabase: true })
        await createAuthenticatedUser()
        const createEvent = async (fields: Readonly<Record<string, unknown>>): Promise<number> => {
          const created = await request.post('/api/tables/events/records', { data: { fields } })
          expect(created.status(), await created.text()).toBe(201)
          return Number(((await created.json()) as { id: string | number }).id)
        }
        const summit = await createEvent({
          starts_at: '2026-03-14T12:00:00.000Z',
          seats: 42,
          title: 'Spring Summit',
          headline: 'Harbour Lights Festival',
        })
        const gala = await createEvent({
          starts_at: '2026-07-01T12:00:00.000Z',
          seats: 7,
          title: 'Autumn Gala',
          headline: 'Winter Market',
        })
        expect(String(gala)).not.toContain(String(summit))
        for (const [holder, event] of [
          ['Ada Lovelace', summit],
          ['Grace Hopper', gala],
        ] as const) {
          const ticket = await request.post('/api/tables/tickets/records', {
            data: {
              fields: {
                holder,
                by_date: event,
                by_int: event,
                by_text: event,
                by_headline: event,
                by_none: event,
                by_many: [event],
              },
            },
          })
          expect(ticket.status(), await ticket.text()).toBe(201)
        }
        await signOut()

        // WHEN: an anonymous caller filters the tickets on each relationship
        const cases = [
          // a date label: by id, and by part of the date
          [{ field: 'by_date', operator: 'equals', value: String(summit) }, ['Ada Lovelace']],
          [{ field: 'by_date', operator: 'contains', value: '2026-03-14' }, ['Ada Lovelace']],
          // a number label: by the whole number, and by one of its digits
          [{ field: 'by_int', operator: 'equals', value: '42' }, ['Ada Lovelace']],
          [{ field: 'by_int', operator: 'contains', value: '4' }, ['Ada Lovelace']],
          // a translated label: by id, and by a word of it
          [{ field: 'by_headline', operator: 'equals', value: String(gala) }, ['Grace Hopper']],
          [{ field: 'by_headline', operator: 'contains', value: 'harbour' }, ['Ada Lovelace']],
          // no label at all: the key itself
          [{ field: 'by_none', operator: 'contains', value: String(summit) }, ['Ada Lovelace']],
          // a many-to-many link labelled by a number
          [{ field: 'by_many', operator: 'contains', value: '4' }, ['Ada Lovelace']],
          // control: a text label, unchanged
          [{ field: 'by_text', operator: 'equals', value: 'spring summit' }, ['Ada Lovelace']],
          [{ field: 'by_text', operator: 'contains', value: 'gala' }, ['Grace Hopper']],
        ] as const

        // THEN: each answers 200 with the matching ticket, and no database text
        for (const [condition, expected] of cases) {
          const answer = await ticketsFilteredBy(request, condition)
          const label = `${dialect} ${condition.field} ${condition.operator} ${condition.value}`
          expect(answer.text, label).not.toMatch(
            /function lower|does not exist|SQLSTATE|PostgresError|SQLiteError|Failed query|SELECT /i
          )
          expect(answer.status, `${label}: ${answer.text}`).toBe(200)
          expect(answer.holders, label).toEqual([...expected])
        }
      }
    )
  })

  /**
   * API-TABLES-RECORDS-LIST-066 — `notIn` in a `?filter`. `in` over `[Won, Lost]` answers the two
   * closed deals; `notIn` over the same list answers the others that have a stage.
   */
  eachDialect('notIn filter', (dialect) => {
    test(
      'API-TABLES-RECORDS-LIST-066: a notIn filter answers the records whose value is none of the listed values, leaves out a record with no value, and an empty list leaves out nothing else',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: a pipeline of five deals — two closed (Won, Lost), two open and
        // one whose stage nobody has set
        await startServerWithSchema(openDealsApp, { databaseEngine: dialect, freshDatabase: true })
        await createAuthenticatedUser()
        await seedOpenDeals(request)

        // WHEN: the closed deals are listed with `in` (positive control)
        const closed = await dealTitlesFor(request, 'in', ['Won', 'Lost'])

        // THEN: the Won and the Lost deal
        expect(closed).toEqual({
          status: 200,
          titles: ['Cardinal fleet tracking', 'Tidewater onboarding'],
        })

        // WHEN: the same list is given to `notIn`
        const open = await dealTitlesFor(request, 'notIn', ['Won', 'Lost'])

        // THEN: the two open deals, and not the deal with no stage — SQL's NOT IN
        expect(open).toEqual({
          status: 200,
          titles: ['Lumen analytics add-on', 'Northwind renewal'],
        })

        // AND: `notIn` over an empty list leaves out no deal that has a stage
        const none = await dealTitlesFor(request, 'notIn', [])
        expect(none).toEqual({
          status: 200,
          titles: [
            'Cardinal fleet tracking',
            'Lumen analytics add-on',
            'Northwind renewal',
            'Tidewater onboarding',
          ],
        })
      }
    )
  })

  /**
   * API-TABLES-RECORDS-LIST-117 — comparing a field that holds several values.
   * `equals` and `in` keep a record holding at least one of the values,
   * `notEquals` and `notIn` one holding something and none of them. A record
   * whose field is empty, emptied or never set, is kept by neither, as `in` and
   * `notIn` keep none on a field holding one value (LIST-066).
   */
  eachDialect('a field holding several values', (dialect) => {
    test(
      'API-TABLES-RECORDS-LIST-117: a filter on a multi-select or on a field holding several people compares the values it holds: equals and in answer the records holding one of them, notEquals and notIn the records holding others only, and a record holding none is in neither',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, signUp, createAuthenticatedUser }) => {
        // GIVEN: five notes: one on the topic alone, one on it among others, one
        // on another topic, one emptied and one never marked; the same five
        // shapes for the people following them
        await startServerWithSchema(followedNotesApp, {
          databaseEngine: dialect,
          freshDatabase: true,
        })

        // WHEN: each field is compared with one value under the four operators
        // THEN: equals and in answer the notes holding it, notEquals and notIn
        // the one note holding something else only
        await expectSeveralValuesCompared({ request, signUp, createAuthenticatedUser })
      }
    )
  })

  /**
   * API-TABLES-RECORDS-LIST-067 — an operator the records API does not have.
   * It is refused, never read as an equality nobody asked for.
   */
  test(
    'API-TABLES-RECORDS-LIST-067: a filter naming an unknown operator is refused with 400, naming it and the supported operators',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: the pipeline of deals
      await startServerWithSchema(openDealsApp)
      await createAuthenticatedUser()
      await seedOpenDeals(request)

      // WHEN: a condition names an operator the API does not have, inside a group
      const filter = encodeURIComponent(
        JSON.stringify({
          and: [{ or: [{ field: 'stage', operator: 'bogus', value: ['Won', 'Lost'] }] }],
        })
      )
      const response = await request.get(`/api/tables/deals/records?filter=${filter}`)

      // THEN: 400, naming the operator, its field and the supported ones
      expect(response.status()).toBe(400)
      const body = (await response.json()) as { message: string }
      expect(body.message).toContain('"bogus"')
      expect(body.message).toContain('field "stage"')
      expect(body.message).toContain('notIn')

      // AND: a known operator on the same request shape still answers (control)
      expect((await dealTitlesFor(request, 'in', ['Won'])).status).toBe(200)
    }
  )

  /**
   * API-TABLES-RECORDS-LIST-068 — a top-level `or`. `?filter={"or": [...]}` is refused: read as no
   * filter at all, it would answer every row, the same answer as a filter that matched everything.
   */
  test(
    'API-TABLES-RECORDS-LIST-068: a filter whose top level is an or is refused with 400, naming the flat and list the API takes',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: the pipeline of deals
      await startServerWithSchema(openDealsApp)
      await createAuthenticatedUser()
      await seedOpenDeals(request)

      // WHEN: the closed deals are asked for with a top-level `or`
      const filter = encodeURIComponent(
        JSON.stringify({
          or: [
            { field: 'stage', operator: 'equals', value: 'Won' },
            { field: 'stage', operator: 'equals', value: 'Lost' },
          ],
        })
      )
      const response = await request.get(`/api/tables/deals/records?filter=${filter}`)

      // THEN: 400, naming the shape the API takes — never every deal
      expect(response.status()).toBe(400)
      const body = (await response.json()) as { code: string; message: string }
      expect(body.code).toBe('BAD_REQUEST')
      expect(body.message).toContain('"and"')
      expect(body.message).toContain('"or"')

      // AND: the same deals asked for as a flat `and` list still answer (control)
      expect(await dealTitlesFor(request, 'in', ['Won', 'Lost'])).toEqual({
        status: 200,
        titles: ['Cardinal fleet tracking', 'Tidewater onboarding'],
      })
    }
  )

  /**
   * API-TABLES-RECORDS-LIST-069 — a flat object. `?filter={"stage":"Won"}`, a lone condition
   * `?filter={"field":"stage","operator":"equals","value":"Won"}` and a bare array of conditions
   * are refused, on the live listing and in the trash alike, with the same 400 and the same message
   * as a top-level `or` (LIST-068), because only the top-level `and` key is read.
   */
  eachDialect('Flat-object filter', (dialect) => {
    test(
      'API-TABLES-RECORDS-LIST-069: a filter that is a flat object or a lone condition, not an and list, is refused with 400 naming the and list the API takes',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: the pipeline of five deals
        await startServerWithSchema(openDealsApp, { databaseEngine: dialect, freshDatabase: true })
        await createAuthenticatedUser()
        await seedOpenDeals(request)

        /** The status, code and message a `?filter` value is answered with on one road. */
        const answerTo = async (filter: unknown, road = '/api/tables/deals/records') => {
          const response = await request.get(
            `${road}?filter=${encodeURIComponent(JSON.stringify(filter))}`
          )
          const body = (await response.json()) as {
            code?: string
            message?: string
            records?: unknown[]
          }
          return {
            status: response.status(),
            code: body.code,
            rows: body.records?.length,
            namesTheAndList: body.message?.includes('"and"') === true,
          }
        }

        // WHEN: the won deals are asked for as a flat object, as one bare
        // condition and as a bare array of conditions
        const condition = { field: 'stage', operator: 'equals', value: 'Won' }
        const shapes = { flat: { stage: 'Won' }, lone: condition, array: [condition] }

        // THEN: each is refused as the top-level `or` is — never every deal
        const refused = { status: 400, code: 'BAD_REQUEST', rows: undefined, namesTheAndList: true }
        for (const [shape, filter] of Object.entries(shapes)) {
          expect(await answerTo(filter), `${dialect}: ${shape}`).toEqual(refused)
        }

        // AND: the trash refuses a flat object too, rather than answering every deleted deal
        expect((await request.delete('/api/tables/deals/records/5')).status(), dialect).toBe(204)
        expect(await answerTo(shapes.flat, '/api/tables/deals/trash'), `${dialect}: trash`).toEqual(
          refused
        )

        // AND: the same deal asked for as an `and` list answers it (control)
        expect(await dealTitlesFor(request, 'in', ['Won']), dialect).toEqual({
          status: 200,
          titles: ['Tidewater onboarding'],
        })
      }
    )
  })

  /**
   * API-TABLES-RECORDS-LIST-070 — `isTrue` / `isFalse` on a column that holds
   * no boolean. It is refused with 400 naming the field and saying the operator takes a checkbox or
   * a boolean formula; a `formula` field whose `resultType` is `boolean` is accepted.
   */
  const scoredDealsApp = {
    name: 'scored-deals-api',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    tables: [
      {
        id: 3,
        name: 'deals',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const },
          { id: 2, name: 'stage', type: 'single-line-text' as const },
          { id: 3, name: 'seats', type: 'integer' as const },
          {
            id: 4,
            name: 'large',
            type: 'formula' as const,
            formula: 'seats >= 50',
            resultType: 'boolean',
          },
        ],
      },
    ],
  }

  eachDialect('Boolean operator on a non-boolean column', (dialect) => {
    test(
      'API-TABLES-RECORDS-LIST-070: isTrue or isFalse on a field that holds no boolean is refused with 400 naming the field, on the live listing and the trash, and a boolean formula is accepted',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: four deals sized in seats, one of them in the trash
        await startServerWithSchema(scoredDealsApp, {
          databaseEngine: dialect,
          freshDatabase: true,
        })
        await createAuthenticatedUser()
        const created = await request.post('/api/tables/deals/records/batch', {
          data: {
            records: [
              { fields: { title: 'Northwind renewal', stage: 'Prospect', seats: 120 } },
              { fields: { title: 'Tidewater onboarding', stage: 'Won', seats: 12 } },
              { fields: { title: 'Lumen analytics add-on', stage: 'Negotiation', seats: 75 } },
              { fields: { title: 'Cardinal fleet tracking', stage: 'Lost', seats: 8 } },
            ],
          },
        })
        expect(created.status(), dialect).toBe(201)
        expect((await request.delete('/api/tables/deals/records/4')).status(), dialect).toBe(204)

        /** What a one-condition filter is answered with on one road. */
        const answerTo = async (road: string, field: string, operator: 'isTrue' | 'isFalse') => {
          const filter = encodeURIComponent(JSON.stringify({ and: [{ field, operator }] }))
          const separator = road.includes('?') ? '&' : '?'
          const response = await request.get(`${road}${separator}filter=${filter}`)
          const body = (await response.json()) as {
            code?: string
            message?: string
            records?: { fields: { title: string } }[]
          }
          return response.status() === 200
            ? { status: 200, titles: (body.records ?? []).map((r) => r.fields.title).sort() }
            : {
                status: response.status(),
                code: body.code,
                namesTheField: body.message?.includes(`"${field}"`) === true,
                namesCheckbox: body.message?.includes('checkbox') === true,
                namesBooleanFormula: /boolean formula/i.test(body.message ?? ''),
              }
        }

        const refused = {
          status: 400,
          code: 'BAD_REQUEST',
          namesTheField: true,
          namesCheckbox: true,
          namesBooleanFormula: true,
        }
        const roads = [
          '/api/tables/deals/records',
          '/api/tables/deals/records?deleted=true',
          '/api/tables/deals/trash',
        ]

        // WHEN: the free-text stage is filtered with isTrue and isFalse, on every road
        // THEN: each is refused, naming the field and what the operator takes
        for (const road of roads) {
          expect(await answerTo(road, 'stage', 'isTrue'), `${dialect} ${road} isTrue`).toEqual(
            refused
          )
          expect(await answerTo(road, 'stage', 'isFalse'), `${dialect} ${road} isFalse`).toEqual(
            refused
          )
        }

        // AND: a number is refused the same way on the live listing
        expect(await answerTo(roads[0]!, 'seats', 'isTrue'), `${dialect} seats`).toEqual(refused)

        // AND: the boolean formula answers the large deals live and the small one in the trash
        expect(await answerTo(roads[0]!, 'large', 'isTrue'), dialect).toEqual({
          status: 200,
          titles: ['Lumen analytics add-on', 'Northwind renewal'],
        })
        expect(await answerTo(roads[2]!, 'large', 'isFalse'), dialect).toEqual({
          status: 200,
          titles: ['Cardinal fleet tracking'],
        })
      }
    )
  })

  /**
   * API-TABLES-RECORDS-LIST-062, -063 — what `min` and `max` take.
   *
   * `min` and `max` are ordering questions: « the earliest due date » is one an
   * app asks as often as « the smallest amount ». By DEC-223 (point 7), `min` and `max` take
   * numbers and dates — a date or date-time answered as the ISO string the records API reads it as,
   * compared in time order — and a field of any other kind is refused with `400`, naming the field.
   */
  const deliveryPlanApp = {
    name: 'delivery-plan',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    tables: [
      {
        id: 3,
        name: 'milestones',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const },
          { id: 2, name: 'deadline', type: 'date' as const },
        ],
      },
      {
        id: 4,
        name: 'tasks',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const },
          { id: 2, name: 'due_date', type: 'date' as const },
          { id: 3, name: 'estimate_hours', type: 'integer' as const },
          {
            id: 4,
            name: 'milestone',
            type: 'relationship' as const,
            relatedTable: 'milestones',
            relationType: 'many-to-one' as const,
            displayField: 'name',
          },
          {
            id: 5,
            name: 'milestone_deadline',
            type: 'lookup' as const,
            relationshipField: 'milestone',
            relatedField: 'deadline',
          },
          {
            id: 6,
            name: 'milestone_name',
            type: 'lookup' as const,
            relationshipField: 'milestone',
            relatedField: 'name',
          },
        ],
      },
    ],
  }

  eachDialect('Min and max over dates', (dialect) => {
    test(
      'API-TABLES-RECORDS-LIST-062: min and max over a date field and a date lookup answer the earliest and the latest date',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: a delivery plan of four tasks, each due on a date and filed
        // under a milestone whose deadline the task reads through a lookup
        await startServerWithSchema(deliveryPlanApp, {
          databaseEngine: dialect,
          freshDatabase: true,
        })
        await createAuthenticatedUser()
        await seedDeliveryPlan(request)

        // WHEN: the plan asks for the earliest and the latest of each date,
        // beside the smallest and largest estimate
        const response = await request.get(
          '/api/tables/tasks/records?aggregate=due_date:min,due_date:max,milestone_deadline:min,milestone_deadline:max,estimate_hours:min,estimate_hours:max'
        )

        // THEN (control): the estimates come back as numbers
        expect(response.status()).toBe(200)
        const { aggregations } = await response.json()
        expect(aggregateOf(aggregations.min, 'estimate_hours')).toBe(3)
        expect(aggregateOf(aggregations.max, 'estimate_hours')).toBe(12)

        // THEN: the dates come back as the dates the records carry, earliest
        // and latest in time order
        expect(aggregateOf(aggregations.min, 'due_date')).toBe('2026-10-02')
        expect(aggregateOf(aggregations.max, 'due_date')).toBe('2026-11-20')
        expect(aggregateOf(aggregations.min, 'milestone_deadline')).toBe('2026-10-15')
        expect(aggregateOf(aggregations.max, 'milestone_deadline')).toBe('2026-12-01')
      }
    )
  })

  test(
    'API-TABLES-RECORDS-LIST-063: min or max naming a text field is refused with 400, and a name the table does not have with the 404 a hidden field gets, never answered with nothing',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: the same delivery plan
      await startServerWithSchema(deliveryPlanApp)
      await createAuthenticatedUser()
      await seedDeliveryPlan(request)

      // AND (control): a max over the estimates is answered
      const control = await request.get('/api/tables/tasks/records?aggregate=estimate_hours:max')
      expect(control.status()).toBe(200)

      // WHEN: the plan asks for the smallest title, and the largest milestone
      // name read through a lookup
      for (const [query, field] of [
        ['title:min', 'title'],
        ['milestone_name:max', 'milestone_name'],
      ] as const) {
        const response = await request.get(`/api/tables/tasks/records?aggregate=${query}`)

        // THEN: the request is refused, naming the field and what min and max take
        expect(response.status(), query).toBe(400)
        const text = await response.text()
        expect(text).toContain(field)
        expect(text).toMatch(/numbers or dates/)
      }

      // AND: a name the table does not have — or no column name at all — is
      // refused with the 404 a field the caller may not read gets (DEC-254)
      for (const name of ['due', 'due_date"; --']) {
        const response = await request.get(
          `/api/tables/tasks/records?aggregate=${encodeURIComponent(name)}:max`
        )
        expect(response.status(), name).toBe(404)
      }
    }
  )

  /**
   * API-TABLES-RECORDS-LIST-074 — what `sum` and `avg` take.
   *
   * `min` and `max` refuse a field of the wrong kind (DEC-223), and so do `sum` and `avg`
   * (DEC-255): a `sum` or `avg` naming a field that does not hold numbers is refused with `400`,
   * naming the field, on both engines.
   */
  test(
    'API-TABLES-RECORDS-LIST-074: sum or avg naming a text field is refused with 400 naming the field and saying they take numbers, on both engines, never a 500',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: the delivery plan, on each engine
        await startServerWithSchema(deliveryPlanApp, {
          databaseEngine: dialect,
          freshDatabase: true,
        })
        await createAuthenticatedUser({ email: `planner-sum-${dialect}@delivery.example` })
        await seedDeliveryPlan(request)

        // AND (control): the total and the average estimate are answered
        const control = await request.get(
          '/api/tables/tasks/records?aggregate=estimate_hours:sum,estimate_hours:avg'
        )
        expect(control.status(), dialect).toBe(200)
        expect(aggregateOf((await control.json()).aggregations.sum, 'estimate_hours')).toBe(26)

        // WHEN: the plan asks for the total of its titles, the average of its
        // titles, and the total of a milestone name read through a lookup
        for (const [query, field] of [
          ['title:sum', 'title'],
          ['title:avg', 'title'],
          ['milestone_name:sum', 'milestone_name'],
        ] as const) {
          const response = await request.get(`/api/tables/tasks/records?aggregate=${query}`)

          // THEN: the request is refused, naming the field and what sum and avg take
          expect(response.status(), `${dialect} ${query}`).toBe(400)
          const text = await response.text()
          expect(text, `${dialect} ${query}`).toContain(field)
          expect(text, `${dialect} ${query}`).toMatch(/`sum` and `avg` take numbers/)
        }
      }
    }
  )

  /**
   * API-TABLES-RECORDS-LIST-064 — `min`, `max`, `sum` and `avg` over no
   * values answer `null`.
   *
   * Zero is a value: « the latest deletion is 0 » and « the largest estimate of no task is 0 »
   * would both be false. A `min`, `max`, `sum` or `avg` over no values answers `null`, beside the
   * fields that have one (DEC-228 point 4).
   */
  eachDialect('Min and max over no values', (dialect) => {
    test(
      'API-TABLES-RECORDS-LIST-064: min, max, sum and avg over no values answer null, never 0',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: the delivery plan, none of whose tasks is in the trash
        await startServerWithSchema(deliveryPlanApp, {
          databaseEngine: dialect,
          freshDatabase: true,
        })
        await createAuthenticatedUser()
        await seedDeliveryPlan(request)

        // WHEN: the plan asks for the latest deletion beside the latest due
        // date, and for the earliest deletion alone
        const both = await request.get(
          '/api/tables/tasks/records?aggregate=deleted_at:max,due_date:max'
        )
        const alone = await request.get('/api/tables/tasks/records?aggregate=deleted_at:min')

        // THEN (control): the latest due date is answered
        expect(both.status()).toBe(200)
        const { aggregations } = await both.json()
        expect(aggregateOf(aggregations.max, 'due_date')).toBe('2026-11-20')

        // THEN: the latest and earliest deletion of a list with none is null
        expect(aggregateOf(aggregations.max, 'deleted_at')).toBeNull()
        expect(alone.status()).toBe(200)
        expect(aggregateOf((await alone.json()).aggregations.min, 'deleted_at')).toBeNull()

        // AND: the largest estimate of the tasks a filter finds none of is null too
        const none = await request.get(
          `/api/tables/tasks/records?filter=${encodeURIComponent(
            JSON.stringify({ and: [{ field: 'title', operator: 'equals', value: 'Hire a CFO' }] })
          )}&aggregate=estimate_hours:max,estimate_hours:sum,estimate_hours:avg`
        )
        expect(none.status()).toBe(200)
        const noneAggregations = (await none.json()).aggregations
        expect(aggregateOf(noneAggregations.max, 'estimate_hours')).toBeNull()

        // AND: so are their total and their average — no hours, not zero hours
        expect(aggregateOf(noneAggregations.sum, 'estimate_hours')).toBeNull()
        expect(aggregateOf(noneAggregations.avg, 'estimate_hours')).toBeNull()
      }
    )
  })

  test.describe('Grouping records', () => {
    test(
      'API-TABLES-RECORDS-LIST-021: returns records grouped by specified field',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A table with records in different departments
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'employees',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'department', type: 'single-line-text' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery(`
          INSERT INTO employees (name, department) VALUES
            ('Alice', 'Engineering'), ('Bob', 'Sales'), ('Charlie', 'Engineering')
        `)

        // WHEN: Records are fetched with groupBy=department
        const response = await request.get('/api/tables/1/records?groupBy=department')

        // THEN: Records are returned grouped by department
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.groups).toBeDefined()
        expect(data.groups.length).toBeGreaterThanOrEqual(2)
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-022: includes group metadata (name, count)',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A table with records in different categories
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
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery(`
          INSERT INTO tasks (title, status) VALUES
            ('Task 1', 'active'), ('Task 2', 'active'), ('Task 3', 'done')
        `)

        // WHEN: Records are grouped by status
        const response = await request.get('/api/tables/1/records?groupBy=status')

        // THEN: Each group includes name and count metadata
        expect(response.status()).toBe(200)
        const data = await response.json()
        const activeGroup = data.groups.find((g: { name: string }) => g.name === 'active')
        expect(activeGroup).toBeDefined()
        expect(activeGroup.count).toBe(2)
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-023: returns the 404 a hidden field gets for a groupBy on a field the table does not have',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: A table with defined fields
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

        // WHEN: groupBy references a non-existent field
        const response = await request.get('/api/tables/1/records?groupBy=nonexistent')

        // THEN: 404, the answer a groupBy on a field the caller may not read
        // gets (DEC-254)
        expect(response.status()).toBe(404)
      }
    )
  })

  test.describe('Aggregations', () => {
    test(
      'API-TABLES-RECORDS-LIST-024: returns aggregation results (sum, count, avg, min, max)',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A table with numeric data
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [
                { id: 1, name: 'product', type: 'single-line-text' },
                { id: 2, name: 'amount', type: 'number' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery(`
          INSERT INTO orders (product, amount) VALUES
            ('Widget', 100), ('Gadget', 200), ('Widget', 150)
        `)

        // WHEN: Aggregation query is sent for the amount field
        const response = await request.get(
          '/api/tables/1/records?aggregate=amount:sum,amount:count,amount:avg,amount:min,amount:max'
        )

        // THEN: Response includes all requested aggregation results
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.aggregations).toBeDefined()
        expect(data.aggregations.sum).toBe(450)
        expect(data.aggregations.count).toBe(3)
        expect(data.aggregations.avg).toBe(150)
        expect(data.aggregations.min).toBe(100)
        expect(data.aggregations.max).toBe(200)
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-025: combines aggregations with groupBy',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
        // GIVEN: A table with records in different categories
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [
                { id: 1, name: 'product', type: 'single-line-text' },
                { id: 2, name: 'amount', type: 'number' },
              ],
            },
          ],
        })
        await createAuthenticatedUser()
        await executeQuery(`
          INSERT INTO orders (product, amount) VALUES
            ('Widget', 100), ('Widget', 150), ('Gadget', 200)
        `)

        // WHEN: Aggregation is combined with groupBy
        const response = await request.get(
          '/api/tables/1/records?groupBy=product&aggregate=amount:sum'
        )

        // THEN: Each group has its own aggregation results
        expect(response.status()).toBe(200)
        const data = await response.json()
        const widgetGroup = data.groups.find((g: { name: string }) => g.name === 'Widget')
        expect(widgetGroup.aggregations.sum).toBe(250)
      }
    )
  })

  // ============================================================================
  // SQL injection safety
  //
  // Runtime record-filter VALUES are bound as Drizzle query parameters
  // (`generateSqlConditionFragment` → `sql\`${value}\``), never inlined as
  // escaped string literals. An edit that interpolated a value into the SQL text of the filter path
  // would fail these specs.
  // ============================================================================
  test.describe('SQL injection safety', () => {
    test(
      'API-TABLES-RECORDS-LIST-026: filter value containing SQL metacharacters is bound as a parameter, not executed',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: A table seeded with rows whose status values are ordinary
        // strings — and ONE row whose status literally contains SQL
        // metacharacters, so a correct equals-filter must still match it by
        // value (proving the input is treated as data, not as SQL).
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 26,
              name: 'fs_026_tasks',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'status', type: 'single-line-text' },
              ],
            },
          ],
        })
        await executeQuery(
          `INSERT INTO fs_026_tasks (name, status) VALUES ($1, $2), ($3, $4), ($5, $6)`,
          [
            'Ordinary A',
            'active',
            'Ordinary B',
            'active',
            // A status value holding SQL metacharacters.
            'Literal Payload Row',
            "'; DROP TABLE fs_026_tasks; --",
          ]
        )
        await createAuthenticatedUser()

        // WHEN: The caller filters with an `equals` value containing `'`, `;`
        // and `--` — the textbook SQL-injection probe.
        const injectionValue = "'; DROP TABLE fs_026_tasks; --"
        const response = await request.get('/api/tables/26/records', {
          params: {
            filter: JSON.stringify({
              and: [{ field: 'status', operator: 'equals', value: injectionValue }],
            }),
          },
        })

        // THEN: The request succeeds — the metacharacters were bound as a
        // parameter, so the query is well-formed (no syntax error, no 500).
        expect(response.status()).toBe(200)
        const data = await response.json()

        // THEN: The filter matched by VALUE — exactly the one row whose status
        // string equals the payload, proving the input was compared as data.
        expect(data.records).toHaveLength(1)
        expect(data.records[0].fields.name).toBe('Literal Payload Row')

        // THEN: The injected `DROP TABLE` did NOT execute — the table and all
        // of its rows still exist (the two ordinary rows + the payload row).
        const survivors = await executeQuery('SELECT COUNT(*)::int AS count FROM fs_026_tasks')
        expect(survivors.rows[0].count).toBe(3)
      }
    )

    test(
      'API-TABLES-RECORDS-LIST-027: contains filter with a wildcard/quote payload is bound, not interpreted as SQL',
      { tag: ['@spec', '@domain:records'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: A table with names that include SQL LIKE wildcards and a quote
        // as literal characters, plus an ordinary control row.
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 27,
              name: 'fs_027_docs',
              fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
            },
          ],
        })
        await executeQuery(`INSERT INTO fs_027_docs (name) VALUES ($1), ($2), ($3)`, [
          "Report ' OR 1=1 --",
          'Plain Report',
          'Another Doc',
        ])
        await createAuthenticatedUser()

        // WHEN: The caller filters with `contains` on a value carrying a quote
        // and a boolean-injection tail — a payload that, if interpolated into a
        // LIKE clause, would either error or match every row.
        const response = await request.get('/api/tables/27/records', {
          params: {
            filter: JSON.stringify({
              and: [{ field: 'name', operator: 'contains', value: "' OR 1=1 --" }],
            }),
          },
        })

        // THEN: The query is well-formed (200, not a 500 syntax error) and the
        // substring match is by VALUE — only the one row literally containing
        // that text, NOT every row (which `OR 1=1` would have produced).
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records).toHaveLength(1)
        expect(data.records[0].fields.name).toBe("Report ' OR 1=1 --")
      }
    )
  })

  // ============================================================================
  // SQLite engine parity (Storage-engine parity)
  // (aggregation arm — see the COUNT parity spec in the sibling listing file)
  //
  // The list endpoint's pagination metadata path emits a dialect-aware
  // `COUNT(*)` (Postgres: `COUNT(*)::int` cast; SQLite: bare `COUNT(*)` —
  // both must produce a JSON-numeric `total`). A regression where the
  // Postgres-only `::int` cast leaks into the SQLite query builder surfaces
  // as a SQLite parse error and a 500 on every paginated list. This @spec
  // locks the SQLite branch so a future edit to
  // `src/infrastructure/database/repositories/tables/dynamic-record-repository-live.ts` that drops
  // dialect-awareness fails CI.
  // ============================================================================
  test(
    'APP-RECORDS-AGGREGATE-SUM-SQLITE-001: aggregate sum/avg return numeric floats under SQLite',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A zero-config SQLite app with an orders table seeded with
      // realistic line items. The aggregate path emits dialect-aware
      // `AVG(...)::float` / `SUM(...)::float` on Postgres and bare
      // `AVG(...)` / `SUM(...)` on SQLite — both must return JSON-numeric
      // (not string) values. A regression where the `::float` cast leaks
      // into the SQLite branch surfaces as a SQLite parse error and a 500
      // on every aggregate query.
      await startServerWithSchema(
        {
          name: 'sqlite-records-aggregate',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [
                { id: 1, name: 'product', type: 'single-line-text', required: true },
                { id: 2, name: 'amount', type: 'number' },
              ],
            },
          ],
        },
        { databaseEngine: 'sqlite' }
      )
      await createAuthenticatedUser()
      // Seed three rows with deliberately non-round amounts so the float
      // serialization is observable (sum=450, avg=150) — same shape as the
      // Postgres LIST-024 fixture so parity is by-construction obvious.
      await executeQuery(`INSERT INTO orders (product, amount) VALUES (?, ?), (?, ?), (?, ?)`, [
        'Widget',
        100,
        'Gadget',
        200,
        'Widget',
        150,
      ])

      // WHEN: The list endpoint is called with both `sum` and `avg`
      // aggregations on the same numeric field.
      const response = await request.get(
        '/api/tables/1/records?aggregate=amount:sum,amount:count,amount:avg,amount:min,amount:max'
      )

      // THEN: All five aggregations come back as JSON-numeric values with
      // the same arithmetic as the Postgres path — locks the SQLite
      // `dynamic-record-repository-live.ts` branch.
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.aggregations).toBeDefined()
      expect(typeof data.aggregations.sum).toBe('number')
      expect(typeof data.aggregations.avg).toBe('number')
      expect(typeof data.aggregations.count).toBe('number')
      expect(typeof data.aggregations.min).toBe('number')
      expect(typeof data.aggregations.max).toBe('number')
      expect(data.aggregations.sum).toBe(450)
      expect(data.aggregations.count).toBe(3)
      expect(data.aggregations.avg).toBe(150)
      expect(data.aggregations.min).toBe(100)
      expect(data.aggregations.max).toBe(200)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // Single-server strategy: one startServerWithSchema() boot serves a unioned
  // tables[] schema (one fs_NNN table per @spec).
  // ============================================================================
  test(
    'API-TABLES-RECORDS-LIST-GROUPING-REGRESSION: developer queries records through views, grouping and aggregation with bound filter values',
    { tag: ['@regression', '@domain:records-api'] },
    async ({
      request,
      signOut,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signUp,
    }) => {
      // Story 12 boots twice more (PostgreSQL, then SQLite).
      test.setTimeout(240_000)

      await test.step('Setup: boot server with unioned tables schema covering all 13 scenarios', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              // FS-007: view filter
              {
                id: 7,
                name: 'fs_007',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'status', type: 'single-line-text' },
                ],
                views: [
                  {
                    id: 'active_only',
                    name: 'Active Only',
                    filters: { and: [{ field: 'status', operator: 'equals', value: 'active' }] },
                  },
                ],
              },
              // FS-008: groupBy status
              {
                id: 8,
                name: 'fs_008',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'status', type: 'single-line-text' },
                ],
              },
              // FS-017: view filter applied
              {
                id: 17,
                name: 'fs_017',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'status', type: 'single-line-text' },
                ],
                views: [
                  {
                    id: 1,
                    name: 'active-tasks',
                    filters: { field: 'status', operator: 'equals', value: 'active' },
                  },
                ],
              },
              // FS-018: view sort applied
              {
                id: 18,
                name: 'fs_018',
                fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
                views: [
                  { id: 1, name: 'sorted-view', sorts: [{ field: 'title', direction: 'desc' }] },
                ],
              },
              // FS-019: 404 for non-existent view
              {
                id: 19,
                name: 'fs_019',
                fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
              },
              // FS-020: view + extra filter
              {
                id: 20,
                name: 'fs_020',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'status', type: 'single-line-text' },
                  { id: 3, name: 'priority', type: 'single-line-text' },
                ],
                views: [
                  {
                    id: 1,
                    name: 'active',
                    filters: { field: 'status', operator: 'equals', value: 'active' },
                  },
                ],
              },
              // FS-021: groupBy departments
              {
                id: 21,
                name: 'fs_021',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'department', type: 'single-line-text' },
                ],
              },
              // FS-022: group metadata (name, count)
              {
                id: 22,
                name: 'fs_022',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'status', type: 'single-line-text' },
                ],
              },
              // FS-023: 400 for invalid groupBy field
              {
                id: 23,
                name: 'fs_023',
                fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
              },
              // FS-024: aggregation results
              {
                id: 24,
                name: 'fs_024',
                fields: [
                  { id: 1, name: 'product', type: 'single-line-text' },
                  { id: 2, name: 'amount', type: 'number' },
                ],
              },
              // FS-025: aggregations with groupBy
              {
                id: 25,
                name: 'fs_025',
                fields: [
                  { id: 1, name: 'product', type: 'single-line-text' },
                  { id: 2, name: 'amount', type: 'number' },
                ],
              },
              // FS-026: SQL-injection safety — equals filter with metacharacters
              {
                id: 26,
                name: 'fs_026_tasks',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'status', type: 'single-line-text' },
                ],
              },
              // FS-027: SQL-injection safety — contains filter with quote/wildcard payload
              {
                id: 27,
                name: 'fs_027_docs',
                fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
              },
            ],
          },
          // Short rate-limit window so sequential sign-ups don't trip
          // the 20/window limit on sign-in/sign-up endpoints.
          { rateLimitWindowSeconds: 1 }
        )
      })

      await test.step('API-TABLES-RECORDS-LIST-007: returns records filtered by view', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'fs-007@example.com' })
        await executeQuery(`
          INSERT INTO fs_007 (name, status)
          VALUES
            ('Active Project 1', 'active'),
            ('Active Project 2', 'active'),
            ('Completed Project', 'completed')
        `)

        const response = await request.get('/api/tables/7/records', {
          params: { view: 'active_only' },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records.length).toBeGreaterThan(0)
      })

      await test.step('API-TABLES-RECORDS-LIST-008: returns records grouped by status', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'fs-008@example.com' })
        await executeQuery(`
          INSERT INTO fs_008 (name, status)
          VALUES
            ('Task 1', 'active'),
            ('Task 2', 'active'),
            ('Task 3', 'completed')
        `)

        const response = await request.get('/api/tables/8/records', {
          params: { groupBy: 'status' },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data).toHaveProperty('records')
      })

      await test.step('API-TABLES-RECORDS-LIST-017: applies view filter to query', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'fs-017@example.com' })
        await executeQuery(
          "INSERT INTO fs_017 (title, status) VALUES ('Active', 'active'), ('Done', 'done')"
        )

        const response = await request.get('/api/tables/17/records?view=active-tasks')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records).toHaveLength(1)
        expect(data.records[0].fields.status).toBe('active')
      })

      await test.step('API-TABLES-RECORDS-LIST-018: applies view sort configuration', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'fs-018@example.com' })
        await executeQuery("INSERT INTO fs_018 (title) VALUES ('Alpha'), ('Gamma'), ('Beta')")

        const response = await request.get('/api/tables/18/records?view=sorted-view')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records[0].fields.title).toBe('Gamma')
      })

      await test.step('API-TABLES-RECORDS-LIST-019: returns 404 for non-existent view', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'fs-019@example.com' })

        const response = await request.get('/api/tables/19/records?view=nonexistent-view')
        expect(response.status()).toBe(404)
      })

      await test.step('API-TABLES-RECORDS-LIST-020: combines view filter with additional query filters', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'fs-020@example.com' })
        await executeQuery(`
          INSERT INTO fs_020 (title, status, priority) VALUES
            ('High Active', 'active', 'high'), ('Low Active', 'active', 'low'), ('High Done', 'done', 'high')
        `)

        const response = await request.get(
          '/api/tables/20/records?view=active&filter=priority:high'
        )
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records).toHaveLength(1)
        expect(data.records[0].fields.title).toBe('High Active')
      })

      await test.step('API-TABLES-RECORDS-LIST-021: returns records grouped by specified field', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'fs-021@example.com' })
        await executeQuery(`
          INSERT INTO fs_021 (name, department) VALUES
            ('Alice', 'Engineering'), ('Bob', 'Sales'), ('Charlie', 'Engineering')
        `)

        const response = await request.get('/api/tables/21/records?groupBy=department')
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.groups).toBeDefined()
        expect(data.groups.length).toBeGreaterThanOrEqual(2)
      })

      await test.step('API-TABLES-RECORDS-LIST-022: includes group metadata (name, count)', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'fs-022@example.com' })
        await executeQuery(`
          INSERT INTO fs_022 (title, status) VALUES
            ('Task 1', 'active'), ('Task 2', 'active'), ('Task 3', 'done')
        `)

        const response = await request.get('/api/tables/22/records?groupBy=status')
        expect(response.status()).toBe(200)
        const data = await response.json()
        const activeGroup = data.groups.find((g: { name: string }) => g.name === 'active')
        expect(activeGroup).toBeDefined()
        expect(activeGroup.count).toBe(2)
      })

      await test.step('API-TABLES-RECORDS-LIST-023: returns the 404 a hidden field gets for a groupBy on a field the table does not have', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'fs-023@example.com' })

        // 404, never 400: a missing field must read as a hidden one (DEC-254)
        const response = await request.get('/api/tables/23/records?groupBy=nonexistent')
        expect(response.status()).toBe(404)
      })

      await test.step('API-TABLES-RECORDS-LIST-024: returns aggregation results (sum, count, avg, min, max)', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'fs-024@example.com' })
        await executeQuery(`
          INSERT INTO fs_024 (product, amount) VALUES
            ('Widget', 100), ('Gadget', 200), ('Widget', 150)
        `)

        const response = await request.get(
          '/api/tables/24/records?aggregate=amount:sum,amount:count,amount:avg,amount:min,amount:max'
        )
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.aggregations).toBeDefined()
        expect(data.aggregations.sum).toBe(450)
        expect(data.aggregations.count).toBe(3)
        expect(data.aggregations.avg).toBe(150)
        expect(data.aggregations.min).toBe(100)
        expect(data.aggregations.max).toBe(200)
      })

      await test.step('API-TABLES-RECORDS-LIST-025: combines aggregations with groupBy', async () => {
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'fs-025@example.com' })
        await executeQuery(`
          INSERT INTO fs_025 (product, amount) VALUES
            ('Widget', 100), ('Widget', 150), ('Gadget', 200)
        `)

        const response = await request.get(
          '/api/tables/25/records?groupBy=product&aggregate=amount:sum'
        )
        expect(response.status()).toBe(200)
        const data = await response.json()
        const widgetGroup = data.groups.find((g: { name: string }) => g.name === 'Widget')
        expect(widgetGroup.aggregations.sum).toBe(250)
      })

      await test.step('API-TABLES-RECORDS-LIST-026: equals filter value with SQL metacharacters is bound as a parameter, not executed', async () => {
        await signOut().catch(() => {})
        // One row carries SQL metacharacters as a LITERAL status value, so a
        // correct equals-filter must still match it by value.
        await executeQuery(
          `INSERT INTO fs_026_tasks (name, status) VALUES ($1, $2), ($3, $4), ($5, $6)`,
          [
            'Ordinary A',
            'active',
            'Ordinary B',
            'active',
            'Literal Payload Row',
            "'; DROP TABLE fs_026_tasks; --",
          ]
        )
        await createAuthenticatedUser({ email: 'fs-026@example.com' })

        const injectionValue = "'; DROP TABLE fs_026_tasks; --"
        const response = await request.get('/api/tables/26/records', {
          params: {
            filter: JSON.stringify({
              and: [{ field: 'status', operator: 'equals', value: injectionValue }],
            }),
          },
        })

        // The metacharacters were bound as a parameter — query is well-formed.
        expect(response.status()).toBe(200)
        const data = await response.json()
        // The filter matched by VALUE — exactly the one literal-payload row.
        expect(data.records).toHaveLength(1)
        expect(data.records[0].fields.name).toBe('Literal Payload Row')
        // The injected DROP TABLE did NOT execute — all three rows survive.
        const survivors = await executeQuery('SELECT COUNT(*)::int AS count FROM fs_026_tasks')
        expect(survivors.rows[0].count).toBe(3)
      })

      await test.step('API-TABLES-RECORDS-LIST-027: contains filter with a wildcard/quote payload is bound, not interpreted as SQL', async () => {
        await signOut().catch(() => {})
        await executeQuery(`INSERT INTO fs_027_docs (name) VALUES ($1), ($2), ($3)`, [
          "Report ' OR 1=1 --",
          'Plain Report',
          'Another Doc',
        ])
        await createAuthenticatedUser({ email: 'fs-027@example.com' })

        const response = await request.get('/api/tables/27/records', {
          params: {
            filter: JSON.stringify({
              and: [{ field: 'name', operator: 'contains', value: "' OR 1=1 --" }],
            }),
          },
        })

        // Query is well-formed (200, not a 500 syntax error) and the substring
        // match is by VALUE — only the one row literally containing that text,
        // NOT every row (which an interpreted `OR 1=1` would have produced).
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.records).toHaveLength(1)
        expect(data.records[0].fields.name).toBe("Report ' OR 1=1 --")
      })

      await test.step('APP-RECORDS-AGGREGATE-SUM-SQLITE-001: aggregations return numeric values under SQLite', async () => {
        // Own boot for the SQLite lane. The aggregate builder emits
        // `SUM(...)::float` on Postgres and a bare `SUM(...)` on SQLite; a
        // `::float` cast leaking into the SQLite branch is a parse error and
        // a 500 on every aggregate query, which this catches.
        await startServerWithSchema(
          {
            name: 'sqlite-aggregate-regression',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'orders',
                fields: [
                  { id: 1, name: 'product', type: 'single-line-text', required: true },
                  { id: 2, name: 'amount', type: 'number' },
                ],
              },
            ],
          },
          { databaseEngine: 'sqlite' }
        )
        await createAuthenticatedUser({ email: 'sqlite-aggregate-reader@example.com' })
        await executeQuery(`INSERT INTO orders (product, amount) VALUES (?, ?), (?, ?), (?, ?)`, [
          'Widget',
          100,
          'Gadget',
          200,
          'Widget',
          150,
        ])

        const response = await request.get(
          '/api/tables/1/records?aggregate=amount:sum,amount:count,amount:avg,amount:min,amount:max'
        )

        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(typeof data.aggregations.sum).toBe('number')
        expect(typeof data.aggregations.avg).toBe('number')
        expect(data.aggregations.sum).toBe(450)
        expect(data.aggregations.count).toBe(3)
        expect(data.aggregations.avg).toBe(150)
        expect(data.aggregations.min).toBe(100)
        expect(data.aggregations.max).toBe(200)
      })

      // ── Story 1: a script lists the open deals as notIn the closed stages, and a misspelt operator is refused

      {
        for (const dialect of ['postgres', 'sqlite'] as const) {
          await test.step('API-TABLES-RECORDS-LIST-NOT-IN-REGRESSION: a script lists the open deals as notIn the closed stages, and a misspelt operator is refused', async () => {
            await startServerWithSchema(openDealsApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await createAuthenticatedUser()
            await seedOpenDeals(request)
          })

          await test.step('API-TABLES-RECORDS-LIST-066: notIn answers the open deals and leaves out the deal with no stage', async () => {
            expect(await dealTitlesFor(request, 'notIn', ['Won', 'Lost'])).toEqual({
              status: 200,
              titles: ['Lumen analytics add-on', 'Northwind renewal'],
            })
          })

          await test.step('API-TABLES-RECORDS-LIST-067: an unknown operator is refused with 400, naming it', async () => {
            const filter = encodeURIComponent(
              JSON.stringify({ and: [{ field: 'stage', operator: 'bogus', value: 'Won' }] })
            )
            const response = await request.get(`/api/tables/deals/records?filter=${filter}`)
            expect(response.status()).toBe(400)
            expect(((await response.json()) as { message: string }).message).toContain('"bogus"')
          })

          await test.step('API-TABLES-RECORDS-LIST-068: a top-level or is refused with 400', async () => {
            const filter = encodeURIComponent(
              JSON.stringify({ or: [{ field: 'stage', operator: 'equals', value: 'Won' }] })
            )
            const response = await request.get(`/api/tables/deals/records?filter=${filter}`)
            expect(response.status()).toBe(400)
            expect(((await response.json()) as { message: string }).message).toContain('"and"')
          })
        }
      }

      // ── Story 1b: a filter compares a field holding several values by the values it holds

      for (const dialect of ['postgres', 'sqlite'] as const) {
        await test.step(`API-TABLES-RECORDS-LIST-117: a multi-select and a field holding several people compare by the values each record holds (${dialect})`, async () => {
          await signOut()
          await startServerWithSchema(followedNotesApp, {
            freshDatabase: true,
            databaseEngine: dialect,
          })
          await expectSeveralValuesCompared({ request, signUp, createAuthenticatedUser })
        })
      }

      // ── Story 2: a script that sends a flat object or isTrue on a text column is told what the API takes, and a boolean formula still filters

      {
        const get = (filter: unknown) =>
          request.get(
            `/api/tables/deals/records?filter=${encodeURIComponent(JSON.stringify(filter))}`
          )

        await test.step('API-TABLES-RECORDS-LIST-FILTER-SHAPE-REGRESSION: a script that sends a flat object or isTrue on a text column is told what the API takes, and a boolean formula still filters', async () => {
          await startServerWithSchema(scoredDealsApp, {
            freshDatabase: true,
            databaseEngine: 'postgres',
          })
          await createAuthenticatedUser()
          await request.post('/api/tables/deals/records/batch', {
            data: {
              records: [
                { fields: { title: 'Northwind renewal', stage: 'Prospect', seats: 120 } },
                { fields: { title: 'Tidewater onboarding', stage: 'Won', seats: 12 } },
              ],
            },
          })
        })

        await test.step('API-TABLES-RECORDS-LIST-069: a flat object is refused with 400 naming the and list', async () => {
          const response = await get({ stage: 'Won' })
          expect(response.status()).toBe(400)
          expect(((await response.json()) as { message: string }).message).toContain('"and"')
        })

        await test.step('API-TABLES-RECORDS-LIST-070: isTrue on a text field is refused with 400 naming it, and a boolean formula answers', async () => {
          const refused = await get({ and: [{ field: 'stage', operator: 'isTrue' }] })
          expect(refused.status()).toBe(400)
          expect(((await refused.json()) as { message: string }).message).toContain('"stage"')
          const large = await get({ and: [{ field: 'large', operator: 'isTrue' }] })
          expect(large.status()).toBe(200)
          const { records } = (await large.json()) as { records: { fields: { title: string } }[] }
          expect(records.map((r) => r.fields.title)).toEqual(['Northwind renewal'])
        })
      }

      // ── Story 3: a script lists the open tasks as done:false

      {
        await test.step('API-TABLES-RECORDS-LIST-BOOLEAN-FILTER-REGRESSION: a script lists the open tasks as done:false', async () => {
          await startServerWithSchema(
            {
              name: 'task-api',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 2,
                  name: 'tasks',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text' },
                    { id: 2, name: 'done', type: 'checkbox' },
                  ],
                },
              ],
            },
            { freshDatabase: true, databaseEngine: 'sqlite' }
          )
          await createAuthenticatedUser()
          await request.post('/api/tables/tasks/records/batch', {
            data: {
              records: [
                { fields: { title: 'Renew the domain', done: false } },
                { fields: { title: 'Archive last quarter', done: true } },
              ],
            },
          })
        })

        await test.step('API-TABLES-RECORDS-LIST-061: done:false lists the open task', async () => {
          const response = await request.get('/api/tables/tasks/records?filter=done:false')
          const { records } = (await response.json()) as { records: unknown[] }
          expect(records).toHaveLength(1)
        })
      }

      // ── Story 4: a delivery plan with nothing in the trash reads its latest deletion as null

      {
        await test.step('API-TABLES-RECORDS-LIST-MIN-MAX-REGRESSION-2: a delivery plan with nothing in the trash reads its latest deletion as null', async () => {
          await startServerWithSchema(deliveryPlanApp, { freshDatabase: true })
          await createAuthenticatedUser()
          await seedDeliveryPlan(request)
        })

        await test.step('API-TABLES-RECORDS-LIST-064: max over a column no row fills is null', async () => {
          const response = await request.get('/api/tables/tasks/records?aggregate=deleted_at:max')
          expect(response.status()).toBe(200)
          expect(aggregateOf((await response.json()).aggregations.max, 'deleted_at')).toBeNull()
        })
      }

      // ── Story 5: a delivery plan asks for its earliest and latest dates, and a text field is refused

      {
        await test.step('API-TABLES-RECORDS-LIST-MIN-MAX-REGRESSION: a delivery plan asks for its earliest and latest dates, and a text field is refused', async () => {
          await startServerWithSchema(deliveryPlanApp, { freshDatabase: true })
          await createAuthenticatedUser()
          await seedDeliveryPlan(request)
        })

        await test.step('API-TABLES-RECORDS-LIST-062: the earliest and latest due date and milestone deadline', async () => {
          const response = await request.get(
            '/api/tables/tasks/records?aggregate=due_date:min,milestone_deadline:max'
          )
          expect(response.status()).toBe(200)
          const { aggregations } = await response.json()
          expect(aggregateOf(aggregations.min, 'due_date')).toBe('2026-10-02')
          expect(aggregateOf(aggregations.max, 'milestone_deadline')).toBe('2026-12-01')
        })

        await test.step('API-TABLES-RECORDS-LIST-063: min over a text field is refused, naming it', async () => {
          const response = await request.get('/api/tables/tasks/records?aggregate=title:min')
          expect(response.status()).toBe(400)
          expect(await response.text()).toContain('title')
        })
      }

      // ── Story 6: a delivery plan asks for the total of its titles and is told sum takes numbers

      {
        await test.step('API-TABLES-RECORDS-LIST-MIN-MAX-REGRESSION-3: a delivery plan asks for the total of its titles and is told sum takes numbers', async () => {
          await startServerWithSchema(deliveryPlanApp, {
            freshDatabase: true,
            databaseEngine: 'postgres',
          })
          await createAuthenticatedUser()
          await seedDeliveryPlan(request)
        })

        await test.step('API-TABLES-RECORDS-LIST-074: sum over a text field is refused, naming it', async () => {
          const response = await request.get('/api/tables/tasks/records?aggregate=title:sum')
          expect(response.status()).toBe(400)
          expect(await response.text()).toContain('title')
        })
      }

      // ── Story 7: a member cannot tell a hidden field from a missing one, and a trip list filters on its claim being paid

      {
        await test.step('API-TABLES-RECORDS-LIST-FILTER-SHAPE-REGRESSION-2: a member cannot tell a hidden field from a missing one, and a trip list filters on its claim being paid', async () => {
          await startServerWithSchema(claimsTravelApp, {
            freshDatabase: true,
            databaseEngine: 'postgres',
          })
          await createAuthenticatedAdmin({ email: 'ines@claims.example' })
          await seedClaimsTravel(request, 'postgres')
        })

        await test.step('API-TABLES-RECORDS-LIST-072: a lookup of a checkbox filters as a checkbox', async () => {
          const filter = encodeURIComponent(
            JSON.stringify({ and: [{ field: 'claim_paid', operator: 'isTrue' }] })
          )
          const response = await request.get(`/api/tables/trips/records?filter=${filter}`)
          expect(response.status()).toBe(200)
          const { records } = (await response.json()) as { records: { fields: { name: string } }[] }
          expect(records.map((record) => record.fields.name)).toEqual(['Lyon client visit'])
        })

        await createAuthenticatedMember({ email: 'theo@claims.example' })

        const get = (field: string) =>
          request.get(
            `/api/tables/claims/records?filter=${encodeURIComponent(
              JSON.stringify({ and: [{ field, operator: 'equals', value: 'x' }] })
            )}`
          )

        await test.step('API-TABLES-RECORDS-LIST-071: hidden and missing fields get the same 404', async () => {
          const hidden = await get('audit_note')
          const missing = await get('reviewer_score')
          expect(missing.status()).toBe(404)
          expect(await hidden.json()).toEqual(await missing.json())
        })

        await test.step('API-TABLES-RECORDS-LIST-073: a sort on the hidden field is refused the same way', async () => {
          const sorted = await request.get('/api/tables/claims/records?sort=audit_note:asc')
          expect(sorted.status()).toBe(404)
        })
      }

      // ── Story 8: a member lists the claims through the views he may open, and a view he may not open answers as a missing one

      {
        await test.step('API-TABLES-RECORDS-LIST-GROUPING-REGRESSION-2: a member lists the claims through the views he may open, and a view he may not open answers as a missing one', async () => {
          await startServerWithSchema(claimsDeskApp, { freshDatabase: true })
          await executeQuery(CLAIMS)
          await createAuthenticatedMember({ email: 'theo@claims.example' })
        })

        await test.step('API-TABLES-RECORDS-LIST-076: ?view= opens a view as its own records route does', async () => {
          expect((await request.get('/api/tables/claims/records?view=large_claims')).status()).toBe(
            200
          )
          const dinners = await request.get('/api/tables/claims/records?view=dinners')
          expect(
            (
              (await dinners.json()) as { records: Array<{ fields: { description: string } }> }
            ).records.map((record) => record.fields.description)
          ).toEqual(['Client dinner in Lyon'])
          const refused = await request.get('/api/tables/claims/records?view=flagged')
          expect(refused.status()).toBe(404)
          expect(await refused.text()).not.toContain('Marseille')
        })
      }

      // ── Story 9: a script filters the tasks on done with 1, 0, true, "true" or "f", on either engine

      {
        await test.step('API-TABLES-RECORDS-LIST-CHECKBOX-REGRESSION: a JSON filter reads a checkbox literal as yes or no, on either engine', async () => {
          await startServerWithSchema(checkboxTasksApp, {
            freshDatabase: true,
            databaseEngine: 'postgres',
          })
          await createAuthenticatedUser()
          await seedCheckboxTasks(request)
        })

        await test.step('API-TABLES-RECORDS-LIST-077: 1, 0, true, "true" and "f" answer the done or the open tasks, on PostgreSQL then SQLite', async () => {
          const expectLiteralsRead = async () => {
            expect(await doneTitlesFor(request, true)).toEqual({ status: 200, titles: DONE_TITLES })
            expect(await doneTitlesFor(request, 1)).toEqual({ status: 200, titles: DONE_TITLES })
            expect(await doneTitlesFor(request, 0)).toEqual({ status: 200, titles: OPEN_TITLES })
            expect(await doneTitlesFor(request, 'true')).toEqual({
              status: 200,
              titles: DONE_TITLES,
            })
            expect(await doneTitlesFor(request, 'f')).toEqual({ status: 200, titles: OPEN_TITLES })
          }
          await expectLiteralsRead()
          await startServerWithSchema(checkboxTasksApp, {
            freshDatabase: true,
            databaseEngine: 'sqlite',
          })
          await createAuthenticatedUser()
          await seedCheckboxTasks(request)
          await expectLiteralsRead()
        })
      }

      // ── Story 10: a member who may not read a project's name cannot find its requests by it

      {
        await test.step('API-TABLES-RECORDS-LIST-080: a display field she may not read matches nothing by name, the id still matches', async () => {
          await expectHiddenDisplayFieldMatchesNothingByName({
            request,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            signIn,
          })
        })
      }

      // ── Story 11: a member finds requests only by the name of a live project her rule admits

      {
        const fixtures = {
          request,
          startServerWithSchema,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          signIn,
        }

        await test.step('API-TABLES-RECORDS-LIST-078: a project in the trash no longer matches by its name', async () => {
          await expectOnlyLiveLinkedRecordsMatchByName(fixtures)
        })

        await test.step('API-TABLES-RECORDS-LIST-079: a member matches by name only the projects her rule admits', async () => {
          await expectRowRuleAppliedInsideNameMatch(fixtures)
        })
      }

      // ── Story 12: a script compares an amount with a word, or asks it to contain a text, and is told which field cannot take it, on either engine

      {
        for (const dialect of ['postgres', 'sqlite'] as const) {
          await test.step(`API-TABLES-RECORDS-LIST-087: a value or a text operator a number field cannot take is refused with 400 naming it (${dialect})`, async () => {
            await startServerWithSchema(pricedInvoicesApp, {
              databaseEngine: dialect,
              freshDatabase: true,
            })
            await createAuthenticatedUser()
            const created = await request.post('/api/tables/invoices/records/batch', {
              data: {
                records: [
                  { fields: { client: 'Ada Lovelace', amount: 4120 } },
                  { fields: { client: 'Grace Hopper', amount: 890 } },
                  { fields: { client: 'Alan Turing', amount: 3400 } },
                ],
              },
            })
            expect(created.status()).toBe(201)
            for (const condition of [
              { field: 'amount', operator: 'greaterThan', value: 'abc' },
              { field: 'amount', operator: 'contains', value: '41' },
            ]) {
              const refused = await invoicesFilteredBy(request, condition)
              expect(refused.status).toBe(400)
              const body = JSON.parse(refused.text) as { code: string; message: string }
              expect(body.code).toBe('BAD_REQUEST')
              expect(body.message).toContain('amount')
              expect(refused.text).not.toMatch(/SQLSTATE|PostgresError|SQLiteError|Failed query/i)
            }
            const wellTyped = await invoicesFilteredBy(request, {
              field: 'amount',
              operator: 'greaterThan',
              value: 3000,
            })
            expect(wellTyped.status).toBe(200)
            const clients = (
              JSON.parse(wellTyped.text) as { records: { fields: { client: string } }[] }
            ).records
              .map((record) => record.fields.client)
              .sort()
            expect(clients).toEqual(['Ada Lovelace', 'Alan Turing'])
          })
        }
      }

      // ── Story 13: anyone filters tickets by the event they point at, whatever the event's label is, on either engine

      {
        for (const dialect of ['postgres', 'sqlite'] as const) {
          await test.step(`API-TABLES-RECORDS-LIST-088: an equals or contains filter on a relationship labelled by a date, a number, a translated text or nothing answers the same tickets (${dialect})`, async () => {
            await startServerWithSchema(boxOfficeApp, {
              databaseEngine: dialect,
              freshDatabase: true,
            })
            await createAuthenticatedUser()
            const summit = await createBoxOfficeEvent(request, {
              starts_at: '2026-03-14T12:00:00.000Z',
              seats: 42,
              title: 'Spring Summit',
              headline: 'Harbour Lights Festival',
            })
            const gala = await createBoxOfficeEvent(request, {
              starts_at: '2026-07-01T12:00:00.000Z',
              seats: 7,
              title: 'Autumn Gala',
              headline: 'Winter Market',
            })
            for (const [holder, event] of [
              ['Ada Lovelace', summit],
              ['Grace Hopper', gala],
            ] as const) {
              const ticket = await request.post('/api/tables/tickets/records', {
                data: {
                  fields: {
                    holder,
                    by_date: event,
                    by_int: event,
                    by_text: event,
                    by_headline: event,
                    by_none: event,
                    by_many: [event],
                  },
                },
              })
              expect(ticket.status(), await ticket.text()).toBe(201)
            }
            await signOut()
            const cases = [
              [{ field: 'by_date', operator: 'equals', value: String(summit) }, ['Ada Lovelace']],
              [{ field: 'by_date', operator: 'contains', value: '2026-03-14' }, ['Ada Lovelace']],
              [{ field: 'by_int', operator: 'equals', value: '42' }, ['Ada Lovelace']],
              [{ field: 'by_int', operator: 'contains', value: '4' }, ['Ada Lovelace']],
              [{ field: 'by_headline', operator: 'equals', value: String(gala) }, ['Grace Hopper']],
              [{ field: 'by_headline', operator: 'contains', value: 'harbour' }, ['Ada Lovelace']],
              [{ field: 'by_none', operator: 'contains', value: String(summit) }, ['Ada Lovelace']],
              [{ field: 'by_many', operator: 'contains', value: '4' }, ['Ada Lovelace']],
              [{ field: 'by_text', operator: 'equals', value: 'spring summit' }, ['Ada Lovelace']],
              [{ field: 'by_text', operator: 'contains', value: 'gala' }, ['Grace Hopper']],
            ] as const
            for (const [condition, expected] of cases) {
              const answer = await ticketsFilteredBy(request, condition)
              const label = `${dialect} ${condition.field} ${condition.operator} ${condition.value}`
              expect(answer.text, label).not.toMatch(
                /function lower|does not exist|SQLSTATE|PostgresError|SQLiteError|Failed query|SELECT /i
              )
              expect(answer.status, `${label}: ${answer.text}`).toBe(200)
              expect(answer.holders, label).toEqual([...expected])
            }
          })
        }
      }

      // ── Story 14: a script reads the first groups of a mixed-case field, the same on either engine

      {
        const firstGroupsBy = new Map<string, readonly string[]>()
        for (const dialect of ['sqlite', 'postgres'] as const) {
          await test.step(`API-TABLES-RECORDS-LIST-089: groupLimit answers the first groups in list order, capitals ignored, with groupTotal (${dialect})`, async () => {
            await startServerWithSchema(buyerOrdersApp, {
              databaseEngine: dialect,
              freshDatabase: true,
            })
            await executeQuery(
              `INSERT INTO orders (reference, buyer, confirmed) VALUES ${BUYERS.map(
                (buyer, i) =>
                  `('PO-${String(i + 1).padStart(3, '0')}', '${buyer}', ${i % 2 === 0 ? 'true' : 'false'})`
              ).join(', ')}`
            )
            const response = await request.get('/api/tables/41/records?groupBy=buyer&groupLimit=20')
            expect(response.status(), dialect).toBe(200)
            const body = await response.json()
            const names = (body.groups as readonly { readonly name: string | null }[]).map(
              (group) => String(group.name)
            )
            expect(names, dialect).toEqual([...BUYERS].sort(listTextOrder).slice(0, 20))
            expect(body.groupTotal, dialect).toBe(60)
            firstGroupsBy.set(dialect, names)
          })
        }

        await test.step('API-TABLES-RECORDS-LIST-089: both engines answer the same first groups', async () => {
          expect(firstGroupsBy.get('sqlite')).toEqual(firstGroupsBy.get('postgres'))
        })
      }
    }
  )

  test(
    'API-TABLES-RECORDS-LIST-071: a filter on a field the caller may not read and a filter on a field the table does not have get the same 404, on both engines',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      /** The status and body one condition is answered with. */
      const answerTo = async (condition: Readonly<Record<string, unknown>>) => {
        const filter = encodeURIComponent(JSON.stringify({ and: [condition] }))
        const response = await request.get(`/api/tables/claims/records?filter=${filter}`)
        return { status: response.status(), body: await response.json() }
      }

      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: claims whose audit note only an admin reads, read by Théo, a member
        await startServerWithSchema(claimsTravelApp, {
          databaseEngine: dialect,
          freshDatabase: true,
        })
        await createAuthenticatedAdmin({ email: `ines-${dialect}@claims.example` })
        await seedClaimsTravel(request, dialect)
        await createAuthenticatedMember({ email: `theo-${dialect}@claims.example` })

        // WHEN (control): he filters on a field he reads
        const readable = await answerTo({
          field: 'description',
          operator: 'contains',
          value: 'Lyon',
        })

        // THEN: it answers
        expect(readable.status, dialect).toBe(200)

        for (const [operator, value] of [
          ['equals', 'Second dinner this month'],
          ['isTrue', undefined],
        ] as const) {
          // WHEN: he filters on the audit note, then on a field no table has
          const hidden = await answerTo({ field: 'audit_note', operator, value })
          const missing = await answerTo({ field: 'reviewer_score', operator, value })

          // THEN: both are the 404 an unknown resource gets, and cannot be told apart
          expect(missing.status, `${dialect} ${operator} missing`).toBe(404)
          expect(hidden, `${dialect} ${operator}`).toEqual(missing)
        }
      }
    }
  )

  test(
    'API-TABLES-RECORDS-LIST-072: isTrue and isFalse filter a lookup of a checkbox as they filter the checkbox, on both engines',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      /** The trip names a one-condition filter answers, or its status. */
      const tripsWhere = async (field: string, operator: 'isTrue' | 'isFalse') => {
        const filter = encodeURIComponent(JSON.stringify({ and: [{ field, operator }] }))
        const response = await request.get(`/api/tables/trips/records?filter=${filter}`)
        if (response.status() !== 200) return { status: response.status(), names: [] }
        const { records } = (await response.json()) as {
          records: { fields: { name: string } }[]
        }
        return { status: 200, names: records.map((record) => record.fields.name).sort() }
      }

      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: a trip on a paid claim and a trip on an unpaid one
        await startServerWithSchema(claimsTravelApp, {
          databaseEngine: dialect,
          freshDatabase: true,
        })
        await createAuthenticatedAdmin({ email: `ines-lookup-${dialect}@claims.example` })
        await seedClaimsTravel(request, dialect)

        // WHEN (control): the claims are filtered on the checkbox itself
        const filter = encodeURIComponent(
          JSON.stringify({ and: [{ field: 'paid', operator: 'isTrue' }] })
        )
        const paidClaims = await request.get(`/api/tables/claims/records?filter=${filter}`)

        // THEN: the paid claim answers
        expect(paidClaims.status(), dialect).toBe(200)

        // WHEN: the trips are filtered on the lookup of that checkbox
        // THEN: isTrue answers the trip on the paid claim, isFalse the other one
        expect(await tripsWhere('claim_paid', 'isTrue'), dialect).toEqual({
          status: 200,
          names: ['Lyon client visit'],
        })
        expect(await tripsWhere('claim_paid', 'isFalse'), dialect).toEqual({
          status: 200,
          names: ['Brussels trade fair'],
        })

        // AND: a lookup of a text field is still refused (LIST-070)
        expect((await tripsWhere('name', 'isTrue')).status, dialect).toBe(400)
      }
    }
  )

  test(
    'API-TABLES-RECORDS-LIST-073: a sort on a field the caller may not read, or on one the table does not have, gets the 404 a hidden filter gets, never an order by the hidden value, on both engines',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: claims whose audit note only an admin reads, read by Théo, a member
        await startServerWithSchema(claimsTravelApp, {
          databaseEngine: dialect,
          freshDatabase: true,
        })
        await createAuthenticatedAdmin({ email: `ines-sort-${dialect}@claims.example` })
        await seedClaimsTravel(request, dialect)

        // WHEN (control): the admin sorts on the audit note
        const adminSort = await request.get('/api/tables/claims/records?sort=audit_note:asc')

        // THEN: it answers, in the audit note's order
        expect(adminSort.status(), dialect).toBe(200)

        await createAuthenticatedMember({ email: `theo-sort-${dialect}@claims.example` })

        // WHEN (control): Théo sorts on a field he reads
        const readable = await request.get('/api/tables/claims/records?sort=description:asc')

        // THEN: it answers
        expect(readable.status(), dialect).toBe(200)

        // WHEN: he sorts on the audit note
        const sorted = await request.get('/api/tables/claims/records?sort=audit_note:desc')
        const filter = encodeURIComponent(
          JSON.stringify({ and: [{ field: 'audit_note', operator: 'equals', value: 'Fine' }] })
        )
        const filtered = await request.get(`/api/tables/claims/records?filter=${filter}`)

        // THEN: it is the 404 a filter on the audit note gets
        expect(sorted.status(), `${dialect} sort`).toBe(404)
        expect(await sorted.json(), dialect).toEqual(await filtered.json())

        // AND: a sort on a field the table does not have gets that same 404,
        // so the two cannot be told apart (DEC-254)
        const missing = await request.get('/api/tables/claims/records?sort=reviewer_score:desc')
        expect(missing.status(), `${dialect} missing sort`).toBe(404)
        expect(await missing.json(), dialect).toEqual(await filtered.json())
      }
    }
  )
})

/**
 * An expense-claims desk every signed-in user reads, with an `audit_note`
 * only an admin reads. `flagged` is an admin-only view; `large_claims` and
 * `dinners` declare no grant, so they follow the table's own read.
 */
const claimsDeskApp = {
  name: 'claims-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'claims',
      fields: [
        { id: 1, name: 'description', type: 'single-line-text' as const },
        { id: 2, name: 'amount', type: 'integer' as const },
        { id: 3, name: 'audit_note', type: 'single-line-text' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        fields: [{ field: 'audit_note', read: ['admin'] as readonly string[] }],
      },
      views: [
        {
          id: 'flagged',
          name: 'Flagged',
          filters: { and: [{ field: 'amount', operator: 'greaterThan', value: 100 }] },
          permissions: { read: ['admin'] as readonly string[] },
        },
        {
          id: 'large_claims',
          name: 'Large claims',
          filters: { and: [{ field: 'amount', operator: 'greaterThan', value: 50 }] },
        },
        {
          id: 'dinners',
          name: 'Dinners',
          filters: { and: [{ field: 'audit_note', operator: 'contains', value: 'dinner' }] },
        },
      ],
    },
  ],
} as const

const CLAIMS = `
  INSERT INTO claims (id, description, amount, audit_note) VALUES
  (100, 'Client dinner in Lyon', 80, 'dinner with the Harbour board'),
  (101, 'Taxi to the station', 30, 'routine'),
  (102, 'Hotel in Marseille', 200, 'second night not approved')
`

test.describe('US-RECORDS-API-FILTERING-SORTING-VIEWS-GROUPING: ?view= follows the view’s grant', () => {
  test(
    'API-TABLES-RECORDS-LIST-076: a list read through a view its caller may not open is answered as a list read through a view that does not exist, and a view without a grant still serves the table’s readers',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the claims desk, and Théo, a member
      await startServerWithSchema(claimsDeskApp)
      await executeQuery(CLAIMS)
      await createAuthenticatedMember({ email: 'theo@claims.example' })

      // AND (control): the admin-only view's own records refuse him
      expect((await request.get('/api/tables/claims/views/flagged/records')).status()).toBe(404)

      // AND (control): a view with no grant serves him its rows through ?view=
      const large = await request.get('/api/tables/claims/records?view=large_claims')
      expect(large.status()).toBe(200)
      expect(
        ((await large.json()) as { records: Array<{ fields: { description: string } }> }).records
          .map((record) => record.fields.description)
          .sort()
      ).toEqual(['Client dinner in Lyon', 'Hotel in Marseille'])

      // AND: a view whose condition rests on the audit note he may not read
      // still narrows his rows, on both roads — the condition is the author's
      // constant, not his query — and neither answer hands him the note
      for (const url of [
        '/api/tables/claims/records?view=dinners',
        '/api/tables/claims/views/dinners/records',
      ]) {
        const dinners = await request.get(url)
        expect(dinners.status(), url).toBe(200)
        const dinnersText = await dinners.text()
        expect(
          (
            JSON.parse(dinnersText) as { records: Array<{ fields: { description: string } }> }
          ).records.map((record) => record.fields.description),
          url
        ).toEqual(['Client dinner in Lyon'])
        expect(dinnersText, url).not.toContain('audit_note')
        expect(dinnersText, url).not.toContain('Harbour board')
      }

      // WHEN: he lists the claims through the admin-only view, and through one that does not exist
      const refused = await request.get('/api/tables/claims/records?view=flagged')
      const missing = await request.get('/api/tables/claims/records?view=no_such_view')

      // THEN: both answer 404 alike — the requested name aside — and no claim is served
      expect(missing.status()).toBe(404)
      expect(refused.status()).toBe(404)
      const refusedBody = (await refused.text()).replaceAll('flagged', '<view>')
      const missingBody = (await missing.text()).replaceAll('no_such_view', '<view>')
      expect(refusedBody).toBe(missingBody)
      expect(refusedBody).not.toContain('Marseille')
    }
  )
})

// ============================================================================
// A text filter on a link (API-TABLES-RECORDS-LIST-078 … -080)
// ============================================================================

/**
 * A text condition on a many-to-one relationship is read against the linked
 * record's display field: typing part of a project's name keeps the requests
 * linked to it. Which linked records a reader may match by name is what these three criteria pin:
 *
 *  - only records still live — a project moved to the trash stops matching by
 *    its name (-078);
 *  - on a project table with row-level rules, the projects that rule shows the
 *    reader, and never one it hides (-079);
 *  - none at all when the reader may not read the display field, while the
 *    stored id still matches (-080).
 *
 * Each criterion runs on both engines: the condition is compiled to SQL, and
 * the two engines disagree about text in more ways than one.
 */

const LINK_DIALECTS = ['sqlite', 'postgres'] as const

/** How the `projects` table of the link desk is opened to its readers. */
type ProjectsAccess = 'open' | 'ruled' | 'name-hidden'

/**
 * A desk whose requests each name one project by a many-to-one relationship,
 * labelled by the project's `name`. `projectsAccess` decides who reads which
 * project: everyone signed in (`open`), each member the projects naming her
 * address (`ruled`), or everyone but with the name readable by an admin only
 * (`name-hidden`).
 */
const linkDeskApp = (projectsAccess: ProjectsAccess) =>
  ({
    name: 'link-desk',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'projects',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 2, name: 'member_email', type: 'single-line-text' },
        ],
        permissions: {
          read: 'authenticated',
          create: 'authenticated',
          delete: 'authenticated',
          ...(projectsAccess === 'name-hidden'
            ? { fields: [{ field: 'name', read: ['admin'] as readonly string[] }] }
            : {}),
        },
        ...(projectsAccess === 'ruled'
          ? {
              rowLevelPermissions: {
                read: {
                  when: {
                    field: 'member_email',
                    operator: 'eq' as const,
                    value: '$currentUser.email',
                  },
                },
              },
            }
          : {}),
      },
      {
        id: 2,
        name: 'requests',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          {
            id: 2,
            name: 'project',
            type: 'relationship',
            relatedTable: 'projects',
            relationType: 'many-to-one',
            displayField: 'name',
          },
        ],
        permissions: { read: 'authenticated', create: 'authenticated' },
      },
    ],
  }) as const

type LinkFilterFixtures = { readonly request: APIRequestContext } & Pick<
  ServerFixtures,
  'startServerWithSchema' | 'createAuthenticatedAdmin' | 'createAuthenticatedMember' | 'signIn'
>

/** Create one record as the signed-in account and return its id. */
const createLinked = async (
  request: APIRequestContext,
  table: string,
  fields: Readonly<Record<string, unknown>>
): Promise<string> => {
  const created = await request.post(`/api/tables/${table}/records`, { data: { fields } })
  expect(created.status(), `create ${table} ${JSON.stringify(fields)}`).toBe(201)
  return String(((await created.json()) as { id: string | number }).id)
}

/** The titles of the requests one condition on `project` keeps, sorted. */
const requestTitlesMatching = async (
  request: APIRequestContext,
  operator: 'contains' | 'equals',
  value: string
): Promise<readonly string[]> => {
  const filter = encodeURIComponent(
    JSON.stringify({ and: [{ field: 'project', operator, value }] })
  )
  const response = await request.get(`/api/tables/requests/records?filter=${filter}`)
  expect(response.status(), `project ${operator} ${value}`).toBe(200)
  const { records } = (await response.json()) as {
    readonly records: ReadonlyArray<{ readonly fields: { readonly title: string } }>
  }
  return records.map((record) => record.fields.title).toSorted()
}

/** API-TABLES-RECORDS-LIST-078, shared by the @spec and the regression. */
const expectOnlyLiveLinkedRecordsMatchByName = async ({
  request,
  startServerWithSchema,
  createAuthenticatedMember,
}: LinkFilterFixtures) => {
  for (const dialect of LINK_DIALECTS) {
    // GIVEN: a desk whose requests each name one project, kept by Camille, a member
    await startServerWithSchema(linkDeskApp('open'), {
      databaseEngine: dialect,
      freshDatabase: true,
    })
    await createAuthenticatedMember({ email: `camille-${dialect}@harbourdesk.example` })
    const harbour = await createLinked(request, 'projects', { name: 'Harbour refit' })
    const quay = await createLinked(request, 'projects', { name: 'Quay lighting' })
    await createLinked(request, 'requests', {
      title: 'Order replacement fenders',
      project: harbour,
    })
    await createLinked(request, 'requests', { title: 'Move the lamp posts', project: quay })

    // AND (control): part of the Quay project's name finds its request
    expect(await requestTitlesMatching(request, 'contains', 'quay'), dialect).toEqual([
      'Move the lamp posts',
    ])

    // WHEN: the Quay project is moved to the trash
    const trashed = await request.delete(`/api/tables/projects/records/${quay}`)
    expect(trashed.status(), dialect).toBe(204)

    // THEN: its name no longer matches, by a part of it or in full
    expect(await requestTitlesMatching(request, 'contains', 'quay'), dialect).toEqual([])
    expect(await requestTitlesMatching(request, 'equals', 'Quay lighting'), dialect).toEqual([])

    // AND: a live project still matches by its name
    expect(await requestTitlesMatching(request, 'contains', 'harb'), dialect).toEqual([
      'Order replacement fenders',
    ])
  }
}

/** API-TABLES-RECORDS-LIST-079, shared by the @spec and the regression. */
const expectRowRuleAppliedInsideNameMatch = async ({
  request,
  startServerWithSchema,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signIn,
}: LinkFilterFixtures) => {
  for (const dialect of LINK_DIALECTS) {
    // GIVEN: projects each member reads only when they name her address —
    // Atlas and Borealis name Camille, Cassiopée names Yanis — and requests
    // every signed-in reader lists
    const camille = `camille-${dialect}@harbourdesk.example`
    await startServerWithSchema(linkDeskApp('ruled'), {
      databaseEngine: dialect,
      freshDatabase: true,
    })
    const admin = {
      email: `margot-${dialect}@harbourdesk.example`,
      password: 'MargotOps123!',
    }
    await createAuthenticatedAdmin(admin)
    const atlas = await createLinked(request, 'projects', { name: 'Atlas', member_email: camille })
    const borealis = await createLinked(request, 'projects', {
      name: 'Borealis',
      member_email: camille,
    })
    const cassiopee = await createLinked(request, 'projects', {
      name: 'Cassiopée',
      member_email: `yanis-${dialect}@harbourdesk.example`,
    })
    await createLinked(request, 'requests', { title: 'Fix the login loop', project: atlas })
    await createLinked(request, 'requests', { title: 'New invoice layout', project: borealis })
    await createLinked(request, 'requests', { title: 'Rename the export', project: cassiopee })

    // AND (control): the admin, whom row rules do not narrow, matches Cassiopée by name
    expect(await requestTitlesMatching(request, 'contains', 'cassio'), dialect).toEqual([
      'Rename the export',
    ])

    // WHEN: Camille, a member, types part of a project's name
    await createAuthenticatedMember({ email: camille })

    // THEN: she matches her own project by name
    expect(await requestTitlesMatching(request, 'contains', 'atla'), dialect).toEqual([
      'Fix the login loop',
    ])

    // AND: a letter all three names share keeps only the requests of her two projects
    expect(await requestTitlesMatching(request, 'contains', 'a'), dialect).toEqual([
      'Fix the login loop',
      'New invoice layout',
    ])

    // AND: the project her rule hides matches nothing by name, by a part or in full
    expect(await requestTitlesMatching(request, 'contains', 'cassio'), dialect).toEqual([])
    expect(await requestTitlesMatching(request, 'equals', 'Cassiopée'), dialect).toEqual([])

    // AND: the stored id still matches
    expect(await requestTitlesMatching(request, 'equals', cassiopee), dialect).toEqual([
      'Rename the export',
    ])

    await signIn(admin)
  }
}

/** API-TABLES-RECORDS-LIST-080, shared by the @spec and the regression. */
const expectHiddenDisplayFieldMatchesNothingByName = async ({
  request,
  startServerWithSchema,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
}: LinkFilterFixtures) => {
  for (const dialect of LINK_DIALECTS) {
    // GIVEN: projects every signed-in reader lists, whose name only an admin reads
    await startServerWithSchema(linkDeskApp('name-hidden'), {
      databaseEngine: dialect,
      freshDatabase: true,
    })
    await createAuthenticatedAdmin({ email: `margot-${dialect}@harbourdesk.example` })
    const atlas = await createLinked(request, 'projects', { name: 'Atlas' })
    await createLinked(request, 'requests', { title: 'Fix the login loop', project: atlas })

    // AND (control): the admin, who reads the name, matches the project by it
    expect(await requestTitlesMatching(request, 'contains', 'atla'), dialect).toEqual([
      'Fix the login loop',
    ])

    // WHEN: Camille, a member who may not read the name, types part of it
    await createAuthenticatedMember({ email: `camille-${dialect}@harbourdesk.example` })

    // THEN: nothing matches by name, by a part of it or in full
    expect(await requestTitlesMatching(request, 'contains', 'atla'), dialect).toEqual([])
    expect(await requestTitlesMatching(request, 'equals', 'Atlas'), dialect).toEqual([])

    // AND: the stored id still matches
    expect(await requestTitlesMatching(request, 'equals', atlas), dialect).toEqual([
      'Fix the login loop',
    ])
  }
}

test.describe('US-RECORDS-API-FILTERING-SORTING-VIEWS-GROUPING: a text filter on a link', () => {
  test(
    'API-TABLES-RECORDS-LIST-078: a text filter on a link matches only live linked records: a linked record moved to the trash no longer matches by its name',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: requests naming the Harbour and the Quay projects, read by a member
      // WHEN: the Quay project is moved to the trash
      // THEN: its name no longer matches its request, while the live project's still does
      await expectOnlyLiveLinkedRecordsMatchByName({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
    }
  )

  test(
    'API-TABLES-RECORDS-LIST-079: a member text filter on a link matches by name the linked records her row rule on the linked table admits, and never one it hides',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: projects ruled per member, two of them Camille's and one Yanis's
      // WHEN: Camille filters the requests on part of a project's name
      // THEN: her projects match, Yanis's never does, and the stored id still matches
      await expectRowRuleAppliedInsideNameMatch({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
    }
  )

  test(
    'API-TABLES-RECORDS-LIST-080: a member text filter on a link through a display field she may not read matches nothing by name, and the stored id still matches',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: projects whose name only an admin reads
      // WHEN: a member filters the requests on part of a project's name, then on its id
      // THEN: the name matches nothing, the id still matches
      await expectHiddenDisplayFieldMatchesNothingByName({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
    }
  )
})

/**
 * A wholesaler's orders by buyer, a free-text field typed in mixed case, read
 * by its whole first level or by its first groups (`groupLimit`). The view
 * lists the confirmed orders.
 */
const buyerOrdersApp = {
  name: 'buyer-orders',
  tables: [
    {
      id: 41,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' },
        { id: 2, name: 'buyer', type: 'single-line-text' },
        { id: 3, name: 'confirmed', type: 'checkbox' },
      ],
      permissions: { read: 'all' },
      views: [
        {
          id: 'confirmed_orders',
          name: 'Confirmed orders',
          filters: { and: [{ field: 'confirmed', operator: 'isTrue' }] },
          permissions: { read: 'all' },
        },
      ],
    },
  ],
} as const

/**
 * 60 buyers, one order each: half typed with a capital, half in lower case,
 * and two that differ only by their capitals.
 */
const BUYERS = [
  ...Array.from({ length: 58 }, (_, i) =>
    i % 2 === 0
      ? `Bistro ${String(i + 1).padStart(2, '0')}`
      : `bistro ${String(i + 1).padStart(2, '0')}`
  ),
  'Atelier Nord',
  'atelier nord',
]

/** The order a list sorts text in: capitals ignored, then the stored characters. */
const listTextOrder = (a: string, b: string): number => {
  const [left, right] = [a.toLowerCase(), b.toLowerCase()]
  if (left !== right) return left < right ? -1 : 1
  return a < b ? -1 : a > b ? 1 : 0
}

/** The references of the orders a records answer lists, in its order. */
const referencesOf = (body: {
  readonly records: readonly { readonly fields: { readonly reference: string } }[]
}) => body.records.map((record) => record.fields.reference)

test.describe('US-RECORDS-API-FILTERING-SORTING-VIEWS-GROUPING: the first groups of a grouping', () => {
  test(
    'API-TABLES-RECORDS-LIST-089: a grouping limited with groupLimit answers its first groups in the order a list sorts the field, capitals ignored, the same groups on SQLite and PostgreSQL, with groupTotal the number of distinct values',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      const firstGroupsBy = new Map<string, readonly string[]>()
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: 60 orders, one per buyer, the buyers typed in mixed case
        await startServerWithSchema(buyerOrdersApp, {
          databaseEngine: dialect,
          freshDatabase: true,
        })
        await executeQuery(
          `INSERT INTO orders (reference, buyer, confirmed) VALUES ${BUYERS.map(
            (buyer, i) =>
              `('PO-${String(i + 1).padStart(3, '0')}', '${buyer}', ${i % 2 === 0 ? 'true' : 'false'})`
          ).join(', ')}`
        )

        // WHEN: a script asks for the first 20 buyers
        const response = await request.get('/api/tables/41/records?groupBy=buyer&groupLimit=20')

        // THEN: it answers the first 20 in list order, capitals ignored, and how many there are
        expect(response.status(), dialect).toBe(200)
        const body = await response.json()
        const names = (body.groups as readonly { readonly name: string | null }[]).map((group) =>
          String(group.name)
        )
        expect(names, dialect).toEqual([...BUYERS].sort(listTextOrder).slice(0, 20))
        expect(body.groupTotal, dialect).toBe(60)
        firstGroupsBy.set(dialect, names)
      }

      // THEN: both engines answer the same groups
      expect(firstGroupsBy.get('sqlite')).toEqual(firstGroupsBy.get('postgres'))
    }
  )

  test.fixme(
    'API-TABLES-RECORDS-LIST-090: a records read through a view does not take groupLimit: any value of it, well formed or not, is ignored as a parameter the read does not declare, and the view answers its rows',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: 60 orders, every other one confirmed
      await startServerWithSchema(buyerOrdersApp)
      await executeQuery(
        `INSERT INTO orders (reference, buyer, confirmed) VALUES ${BUYERS.map(
          (buyer, i) =>
            `('PO-${String(i + 1).padStart(3, '0')}', '${buyer}', ${i % 2 === 0 ? 'true' : 'false'})`
        ).join(', ')}`
      )

      // AND (control): the table's own read refuses a groupLimit that is no whole number
      const table = await request.get('/api/tables/41/records?groupBy=buyer&groupLimit=abc')
      expect(table.status()).toBe(400)

      // WHEN: a script reads the confirmed orders through the view, with and without a groupLimit
      const plain = await request.get('/api/tables/41/views/confirmed_orders/records')
      const malformed = await request.get(
        '/api/tables/41/views/confirmed_orders/records?groupLimit=abc'
      )
      const wellFormed = await request.get(
        '/api/tables/41/views/confirmed_orders/records?groupLimit=5'
      )

      // THEN: each answers the view's confirmed orders, as the read without it does
      expect(plain.status()).toBe(200)
      const expected = referencesOf(await plain.json())
      expect(expected).toContain('PO-001')
      expect(expected).not.toContain('PO-002')
      for (const response of [malformed, wellFormed]) {
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(referencesOf(body)).toEqual(expected)
        expect(body.groupTotal).toBeUndefined()
      }
    }
  )
})
