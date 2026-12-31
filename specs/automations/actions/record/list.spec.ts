/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect, emptyAppTables } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import type { DatabaseDialect } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for Record List Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-RECORD-LIST
 * Source: docs/user-stories/as-developer/automations/actions/record/list.md
 *
 * ── What this operator is for ────────────────────────────────────────────────
 *
 * `list` is the set-shaped read that DEC-110 split out of `record/read`: which
 * rows (`filter`), in what order (`sort`), how many and from where (`limit` /
 * `offset`), carrying which columns (`fields`). It emits the same
 * `{ record, records }` envelope as `read`, so migrating a filtered read costs
 * no template changes.
 *
 * ── Why the seed data looks the way it does ──────────────────────────────────
 *
 * Two properties of the fixture are load-bearing and must survive any edit:
 *
 * 1. **No NULLs in any sorted column.** SQLite puts NULLs FIRST on ASC and
 *    PostgreSQL puts them LAST, so a single NULL would silently pin these
 *    assertions to whichever engine the suite happens to default to.
 *
 * 2. **Every `priority` group is seeded in id-DESCENDING title order.** Both
 *    rows at priority 1 are (id 5 'Contact vendor', id 2 'Email the client'),
 *    at 2 (id 3 'Archive logs', id 1 'Backup database'), at 3 (id 6 'Deploy
 *    hotfix', id 4 'File the invoice'). A single-key `priority` sort that fell
 *    back to insertion or id order would therefore return every group
 *    BACKWARDS from the expected answer — which is what makes -003 prove the
 *    SECOND sort key is applied rather than merely tolerated. A tie-free
 *    fixture would pass with the second key ignored.
 *
 * The `status` options are declared `urgent, normal, low` — the exact REVERSE
 * of their alphabetical order — so -010 can tell "ordered by declared option
 * index" apart from "ordered alphabetically", which is the difference between
 * the app config reaching `buildSortClause` and it not.
 */

const tasksTable = {
  id: 1,
  name: 'tasks',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const },
    { id: 2, name: 'priority', type: 'number' as const },
    {
      id: 3,
      name: 'status',
      type: 'single-select' as const,
      options: ['urgent', 'normal', 'low'],
    },
  ],
}

/**
 * Six tasks. Ids are assigned by insertion order, so the tuples below ARE the
 * id assignment: 1 'Backup database' … 6 'Deploy hotfix'.
 */
const seedTasks = async (executeQuery: (sql: string) => Promise<unknown>): Promise<void> => {
  await executeQuery(
    'INSERT INTO tasks (title, priority, status) VALUES ' +
      "('Backup database', 2, 'low'), " +
      "('Email the client', 1, 'normal'), " +
      "('Archive logs', 2, 'urgent'), " +
      "('File the invoice', 3, 'low'), " +
      "('Contact vendor', 1, 'urgent'), " +
      "('Deploy hotfix', 3, 'normal')"
  )
}

/** Every seeded title, in ascending title order. */
const ALL_TITLES_ASC = [
  'Archive logs',
  'Backup database',
  'Contact vendor',
  'Deploy hotfix',
  'Email the client',
  'File the invoice',
] as const

/**
 * One app carrying every `list` variant the acceptance criteria exercise, so a
 * test — and the regression — can boot once and trigger the automation it
 * needs. Each automation is named after the behaviour it pins.
 */
const tasksApp = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [tasksTable],
  automations: [
    // -001: which rows.
    {
      name: 'list-urgent',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'listRecords',
          type: 'record',
          operator: 'list',
          props: {
            table: 'tasks',
            filter: { conditions: [{ field: 'status', operator: 'equals', value: 'urgent' }] },
          },
        },
        respondWithStepOutput('{{steps.listRecords}}'),
      ],
    },
    // -009 and the -012 positive control: no filter, no trim.
    {
      name: 'list-all',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'listRecords',
          type: 'record',
          operator: 'list',
          props: { table: 'tasks' },
        },
        respondWithStepOutput('{{steps.listRecords}}'),
      ],
    },
    // -002: descending order.
    {
      name: 'list-title-desc',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'listRecords',
          type: 'record',
          operator: 'list',
          props: { table: 'tasks', sort: [{ field: 'title', direction: 'desc' }] },
        },
        respondWithStepOutput('{{steps.listRecords}}'),
      ],
    },
    // -003: the second key breaks ties inside the first key's groups.
    {
      name: 'list-by-priority',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'listRecords',
          type: 'record',
          operator: 'list',
          props: {
            table: 'tasks',
            sort: [
              { field: 'priority', direction: 'asc' },
              { field: 'title', direction: 'asc' },
            ],
          },
        },
        respondWithStepOutput('{{steps.listRecords}}'),
      ],
    },
    // -004 / -005 page 1.
    {
      name: 'list-top-three',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'listRecords',
          type: 'record',
          operator: 'list',
          props: { table: 'tasks', sort: [{ field: 'title', direction: 'asc' }], limit: 3 },
        },
        respondWithStepOutput('{{steps.listRecords}}'),
      ],
    },
    // -005 page 2.
    {
      name: 'list-page-two',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'listRecords',
          type: 'record',
          operator: 'list',
          props: {
            table: 'tasks',
            sort: [{ field: 'title', direction: 'asc' }],
            limit: 3,
            offset: 3,
          },
        },
        respondWithStepOutput('{{steps.listRecords}}'),
      ],
    },
    // -008 page 1: paging with NO sort at all.
    {
      name: 'list-unsorted-one',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'listRecords',
          type: 'record',
          operator: 'list',
          props: { table: 'tasks', limit: 3 },
        },
        respondWithStepOutput('{{steps.listRecords}}'),
      ],
    },
    // -008 page 2.
    {
      name: 'list-unsorted-two',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'listRecords',
          type: 'record',
          operator: 'list',
          props: { table: 'tasks', limit: 3, offset: 3 },
        },
        respondWithStepOutput('{{steps.listRecords}}'),
      ],
    },
    // -011: `offset` with NO `limit` — the SQLite bare-OFFSET trap.
    {
      name: 'list-tail',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'listRecords',
          type: 'record',
          operator: 'list',
          props: { table: 'tasks', sort: [{ field: 'title', direction: 'asc' }], offset: 4 },
        },
        respondWithStepOutput('{{steps.listRecords}}'),
      ],
    },
    // -012: the payload trim.
    {
      name: 'list-trimmed',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'listRecords',
          type: 'record',
          operator: 'list',
          props: { table: 'tasks', fields: ['title', 'status'] },
        },
        respondWithStepOutput('{{steps.listRecords}}'),
      ],
    },
    // -010: ordering a single-select by declared option index.
    {
      name: 'list-by-status',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'listRecords',
          type: 'record',
          operator: 'list',
          props: { table: 'tasks', sort: [{ field: 'status', direction: 'asc' }] },
        },
        respondWithStepOutput('{{steps.listRecords}}'),
      ],
    },
  ],
} as const

/**
 * -014's fixture: a table whose read relation is a VIEW, carrying a `formula`
 * column (a generated/trigger-populated column on the base table) and a
 * `lookup` column (a correlated expression inside the view). Both are
 * addressable by name on the relation `listRecords` targets, which is exactly
 * why the projection must NOT strip them.
 *
 * ⚠️ The table ids are 101/102 rather than 1/2, and that is load-bearing rather
 * than cosmetic. The regression boots `tasksApp` and then this app against the
 * SAME database, and `detectTableRenames` matches the two schema snapshots by
 * `table.id` — a repeated id under a different name is exactly how a config
 * author renames a table without losing its data. Reusing id 1 here therefore
 * makes the second boot read as `tasks` RENAMED to `customers`, and the run
 * dies on the destructive column drop that implies, before a single assertion
 * runs. Table ids must be unique across the whole FILE, not merely within each
 * config; the constraint is invisible from either app alone, which is why it is
 * recorded at the point of use.
 */
const catalogApp = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 101,
      name: 'customers',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
    },
    {
      id: 102,
      name: 'orders',
      fields: [
        {
          id: 1,
          name: 'customer_id',
          type: 'relationship' as const,
          relatedTable: 'customers',
          relationType: 'many-to-one' as const,
        },
        { id: 2, name: 'quantity', type: 'number' as const },
        { id: 3, name: 'unit_price', type: 'number' as const },
        {
          id: 4,
          name: 'line_total',
          type: 'formula' as const,
          formula: 'quantity * unit_price',
          resultType: 'decimal' as const,
        },
        {
          id: 5,
          name: 'customer_name',
          type: 'lookup' as const,
          relationshipField: 'customer_id',
          relatedField: 'name',
        },
      ],
    },
  ],
  automations: [
    {
      name: 'list-orders',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'listRecords',
          type: 'record',
          operator: 'list',
          props: { table: 'orders', fields: ['line_total', 'customer_name'] },
        },
        respondWithStepOutput('{{steps.listRecords}}'),
      ],
    },
  ],
} as const

/** A webhook automation listing the tasks that match one condition, answering the list. */
const listTasksWhere = <
  const C extends { readonly field: string; readonly operator: string; readonly value?: unknown },
>(
  name: string,
  condition: C
) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'listRecords',
      type: 'record' as const,
      operator: 'list' as const,
      props: { table: 'tasks', filter: { conditions: [condition] } },
    },
    respondWithStepOutput('{{steps.listRecords}}'),
  ],
})

/**
 * -021 to -023's app: the same `tasks` table as `tasksApp` (same id, same name, so the regression
 * can boot it on the same database without reading a rename), listed through the operators a
 * records-API reader reaches for. Kept apart from `tasksApp` because every other criterion boots
 * that app, and a config the validator refuses would take them all down with it.
 */
const filterVocabularyApp = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [tasksTable],
  automations: [
    // -021: a literal list, and the same list arriving with the request
    listTasksWhere('list-urgent-or-low', {
      field: 'status',
      operator: 'in',
      value: ['urgent', 'low'],
    }),
    listTasksWhere('list-statuses-asked', {
      field: 'status',
      operator: 'in',
      value: '{{trigger.data.statuses}}',
    }),
    // -022: the complement, and a list of one that is written as a scalar
    listTasksWhere('list-not-urgent', { field: 'status', operator: 'notIn', value: ['urgent'] }),
    listTasksWhere('list-only-normal', { field: 'status', operator: 'in', value: 'normal' }),
    // -023: the negated text match
    listTasksWhere('list-not-about-the', {
      field: 'title',
      operator: 'notContains',
      value: 'the',
    }),
  ],
} as const

/**
 * -030's app: tasks marked with one or several labels, listed by the label they
 * hold and by the ones they do not. The same filter shape drives an update, a
 * delete and the batch operators.
 */
const labelledTasksApp = {
  name: 'labelled-tasks',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'labels',
          type: 'multi-select' as const,
          options: ['urgent', 'billable', 'waiting'],
        },
      ],
    },
  ],
  automations: (
    [
      ['equals', 'urgent'],
      ['in', ['urgent']],
      ['notEquals', 'urgent'],
      ['notIn', ['urgent']],
    ] as const
  ).map(([operator, value]) =>
    listTasksWhere(`labels-${operator.toLowerCase()}`, { field: 'labels', operator, value })
  ),
}

/** APP-AUTOMATION-ACTION-RECORD-LIST-030's criterion, shared by the @spec and the regression. */
const expectLabelledTasksListed = async (request: APIRequestContext): Promise<void> => {
  const created = await request.post('/api/tables/tasks/records/batch', {
    data: {
      records: [
        { fields: { title: 'Patch the ingress', labels: ['urgent'] } },
        { fields: { title: 'Renew the contract', labels: ['billable', 'urgent'] } },
        { fields: { title: 'Review the runbook', labels: ['billable'] } },
        { fields: { title: 'Archive old logs', labels: [] } },
        { fields: { title: 'Sort the backlog' } },
      ],
    },
  })
  expect(created.status(), await created.text()).toBe(201)

  // WHEN: an automation lists the tasks under each of the four operators
  const listed: Record<string, readonly string[]> = {}
  for (const operator of ['equals', 'in', 'notequals', 'notin'] as const) {
    const response = await request.post(`/api/automations/labels-${operator}/webhook`, {
      data: {},
    })
    expect.soft(response.status(), operator).toBe(200)
    listed[operator] = titlesOf(await listedRecords(response)).toSorted()
  }

  // THEN: the first two keep the two urgent tasks, the last two the one
  // task labelled otherwise
  const holding = ['Patch the ingress', 'Renew the contract']
  const without = ['Review the runbook']
  expect(listed).toEqual({
    equals: holding,
    in: holding,
    notequals: without,
    notin: without,
  })
}

type ListedRecord = Readonly<Record<string, unknown>>

/** Pull `output.records` out of a webhook response. */
const listedRecords = async (response: {
  json: () => Promise<unknown>
}): Promise<readonly ListedRecord[]> => {
  const body = (await response.json()) as {
    readonly output?: { readonly records?: readonly ListedRecord[] }
  }
  return body.output?.records ?? []
}

const titlesOf = (records: readonly ListedRecord[]): readonly string[] =>
  records.map((r) => String(r['title']))

const idsOf = (records: readonly ListedRecord[]): readonly number[] =>
  records.map((r) => Number(r['id']))

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-LIST: Record List Action', () => {
  test(
    'APP-AUTOMATION-ACTION-RECORD-LIST-001: list returns every row matching filter (exact count and contents)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: six tasks, two of which are urgent
      await startServerWithSchema(tasksApp)
      await createAuthenticatedAdmin()
      await seedTasks(executeQuery)

      // WHEN: an automation lists the urgent ones
      const response = await request.post('/api/automations/list-urgent/webhook', { data: {} })

      // THEN: exactly the two urgent rows come back — both of them, and only
      // them. Asserting the count as well as the contents is what separates a
      // working filter from a read that returned the whole table and happened
      // to include the two rows being looked for.
      expect(response.status()).toBe(200)
      const records = await listedRecords(response)
      expect(records).toHaveLength(2)
      expect([...titlesOf(records)].sort()).toEqual(['Archive logs', 'Contact vendor'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-LIST-002: sort with direction desc returns rows in descending field order',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: six tasks with six distinct titles
      await startServerWithSchema(tasksApp)
      await createAuthenticatedAdmin()
      await seedTasks(executeQuery)

      // WHEN: the automation sorts by title descending
      const response = await request.post('/api/automations/list-title-desc/webhook', { data: {} })

      // THEN: the rows arrive in exactly reverse alphabetical order. The
      // assertion is the SEQUENCE, not the set: a handler that ignored `sort`
      // would still return all six rows, so only the ordering can fail here.
      const records = await listedRecords(response)
      expect(titlesOf(records)).toEqual([...ALL_TITLES_ASC].reverse())
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-LIST-003: a second sort key breaks ties within the first key groups, in array order',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: six tasks in three priority groups of two, each group seeded in
      // the REVERSE of its expected title order
      await startServerWithSchema(tasksApp)
      await createAuthenticatedAdmin()
      await seedTasks(executeQuery)

      // WHEN: the automation sorts by priority, then by title
      const response = await request.post('/api/automations/list-by-priority/webhook', { data: {} })

      // THEN: within each priority group the rows are alphabetical. Every group
      // was seeded in id-descending title order (priority 1 is id 5 before id
      // 2, priority 2 is id 3 before id 1, priority 3 is id 6 before id 4), so
      // this exact sequence is unreachable unless the SECOND key is applied —
      // a single-key priority sort falling back to id or insertion order would
      // return all three groups the other way round.
      const records = await listedRecords(response)
      expect(titlesOf(records)).toEqual([
        'Contact vendor', // priority 1
        'Email the client', // priority 1
        'Archive logs', // priority 2
        'Backup database', // priority 2
        'Deploy hotfix', // priority 3
        'File the invoice', // priority 3
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-LIST-004: limit N returns exactly the FIRST N rows under the active sort',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: six tasks
      await startServerWithSchema(tasksApp)
      await createAuthenticatedAdmin()
      await seedTasks(executeQuery)

      // WHEN: the automation asks for the first three by title
      const response = await request.post('/api/automations/list-top-three/webhook', { data: {} })

      // THEN: three rows, and they are the FIRST three alphabetically — not
      // three arbitrary rows. `limit` here is a page size: it truncates and the
      // run still succeeds, unlike `batchDelete`'s identically-named safety
      // threshold, which fails the run instead.
      expect(response.status()).toBe(200)
      const records = await listedRecords(response)
      expect(records).toHaveLength(3)
      expect(titlesOf(records)).toEqual(['Archive logs', 'Backup database', 'Contact vendor'])

      // AND: the fourth row under that ordering is absent. Truncation has to
      // happen at the DATABASE, not by picking whichever rows arrived first.
      expect(titlesOf(records)).not.toContain('Deploy hotfix')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-LIST-005: offset N returns the page after the first N, disjoint from and contiguous with page 1',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: six tasks and two automations paging the same ordering
      await startServerWithSchema(tasksApp)
      await createAuthenticatedAdmin()
      await seedTasks(executeQuery)

      // WHEN: both pages are fetched
      const pageOne = await listedRecords(
        await request.post('/api/automations/list-top-three/webhook', { data: {} })
      )
      const pageTwo = await listedRecords(
        await request.post('/api/automations/list-page-two/webhook', { data: {} })
      )

      // THEN: page 2 is the next three rows of the same ordering
      expect(titlesOf(pageTwo)).toEqual(['Deploy hotfix', 'Email the client', 'File the invoice'])

      // AND: the two pages share no row — the defect this guards against is an
      // `offset` applied twice (once in SQL, once again by an in-memory slice),
      // which returns page 1 again or nothing at all.
      const pageOneIds = new Set(idsOf(pageOne))
      expect(idsOf(pageTwo).filter((id) => pageOneIds.has(id))).toEqual([])

      // AND: together they are the whole table, in order, with nothing skipped
      // between the pages.
      expect([...titlesOf(pageOne), ...titlesOf(pageTwo)]).toEqual([...ALL_TITLES_ASC])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-LIST-006: limit outside 1-10000 is rejected at config decode',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a `list` asking for a page of zero rows
      // THEN: the app refuses to start. Zero is not a small page, it is a
      // no-op that reads as intent.
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [tasksTable],
          automations: [
            {
              name: 'list-zero',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'listRecords',
                  type: 'record',
                  operator: 'list',
                  props: { table: 'tasks', limit: 0 },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/limit/)

      // AND: the upper bound is refused too. Both ends are asserted because a
      // guard written as "must be positive" would pass the first case and leave
      // an unbounded page size — the cap exists so one number means the same
      // thing here as on `batchDelete`.
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [tasksTable],
          automations: [
            {
              name: 'list-too-many',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'listRecords',
                  type: 'record',
                  operator: 'list',
                  props: { table: 'tasks', limit: 10_001 },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/limit/)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-LIST-007: an empty sort array is rejected at config decode',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a `list` carrying `sort: []`
      // THEN: the app refuses to start. An empty ordering compiles to no
      // ordering at all while reading as "this result is sorted", which is the
      // precise confusion DEC-110 split the operator to remove.
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [tasksTable],
          automations: [
            {
              name: 'list-empty-sort',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'listRecords',
                  type: 'record',
                  operator: 'list',
                  props: { table: 'tasks', sort: [] },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/sort/)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-LIST-008: offset without sort pages deterministically - page 2 shares no row with page 1',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: six tasks and two automations paging with NO `sort` at all
      await startServerWithSchema(tasksApp)
      await createAuthenticatedAdmin()
      await seedTasks(executeQuery)

      // WHEN: both pages are fetched
      const pageOne = idsOf(
        await listedRecords(
          await request.post('/api/automations/list-unsorted-one/webhook', { data: {} })
        )
      )
      const pageTwo = idsOf(
        await listedRecords(
          await request.post('/api/automations/list-unsorted-two/webhook', { data: {} })
        )
      )

      // THEN: three rows per page, and not one row appears on both. `offset`
      // without `sort` is accepted rather than refused precisely because an
      // implicit `id ASC` is appended as the final ordering key whenever
      // pagination applies — without a total order, an unordered OFFSET may
      // hand the same row back on both pages and skip another entirely.
      expect(pageOne).toHaveLength(3)
      expect(pageTwo).toHaveLength(3)
      const firstPageIds = new Set(pageOne)
      expect(pageTwo.filter((id) => firstPageIds.has(id))).toEqual([])

      // AND: between them the two pages account for every row exactly once.
      expect([...pageOne, ...pageTwo].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-LIST-009: list without filter returns every non-deleted row of the table',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: six live tasks plus one that has been soft-deleted
      await startServerWithSchema(tasksApp)
      await createAuthenticatedAdmin()
      await seedTasks(executeQuery)
      await executeQuery(
        "INSERT INTO tasks (title, priority, status) VALUES ('Gather receipts', 1, 'low')"
      )
      await executeQuery(
        "UPDATE tasks SET deleted_at = CURRENT_TIMESTAMP WHERE title = 'Gather receipts'"
      )

      // WHEN: an automation lists the table with no filter at all
      const response = await request.post('/api/automations/list-all/webhook', { data: {} })

      // THEN: all six live rows come back — omitting `filter` means "the whole
      // table", not "nothing"
      const records = await listedRecords(response)
      expect([...titlesOf(records)].sort()).toEqual([...ALL_TITLES_ASC])

      // AND: the soft-deleted row is not among them. Without this control the
      // assertion above would also pass on a read that ignored `deleted_at`,
      // and "every row" would quietly include the trash.
      expect(titlesOf(records)).not.toContain('Gather receipts')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-LIST-010: sorting a single-select field orders by declared option index, not alphabetically',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: six tasks spread two-per-status over the options declared in the
      // order `urgent, normal, low`
      await startServerWithSchema(tasksApp)
      await createAuthenticatedAdmin()
      await seedTasks(executeQuery)

      // WHEN: the automation sorts ascending by that single-select field
      const response = await request.post('/api/automations/list-by-status/webhook', { data: {} })

      // THEN: the statuses arrive in DECLARED order. The option list is the
      // exact reverse of its own alphabetical order, so the alphabetical answer
      // is `low, low, normal, normal, urgent, urgent` — the mirror image of the
      // expectation below, and impossible to reach by accident.
      //
      // This is what proves the app config is threaded into the handler:
      // without it `buildSortClause` never sees the option list, silently falls
      // through to `"status" ASC`, and returns the alphabetical answer with a
      // successful run. A quiet wrong answer, not an error.
      const records = await listedRecords(response)
      expect(records.map((r) => String(r['status']))).toEqual([
        'urgent',
        'urgent',
        'normal',
        'normal',
        'low',
        'low',
      ])
    }
  )

  /**
   * -011 is wrapped in `eachDialect` because it is the one criterion whose failure mode is
   * engine-specific: SQLite REJECTS a bare `OFFSET` with no `LIMIT` and needs the `LIMIT -1
   * OFFSET n` sentinel, while PostgreSQL accepts it. The E2E suite defaults to PostgreSQL, so an
   * unwrapped test would say nothing of the zero-config default engine.
   */
  eachDialect('APP-AUTOMATION-ACTION-RECORD-LIST-011', (dialect: DatabaseDialect) => {
    test(
      'APP-AUTOMATION-ACTION-RECORD-LIST-011: offset without limit paginates correctly on both SQLite and PostgreSQL',
      { tag: ['@spec', '@domain:automations'] },
      async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
        // GIVEN: six tasks
        await startServerWithSchema(tasksApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin()
        await seedTasks(executeQuery)

        // WHEN: the automation skips the first four with no `limit` at all
        const response = await request.post('/api/automations/list-tail/webhook', { data: {} })

        // THEN: the run succeeds and the last two rows of the ordering come back.
        // On SQLite a bare `OFFSET` is a syntax error, so the run would fail
        // outright; asserting the status as well as the rows keeps that failure
        // from reading as "the offset returned nothing".
        expect(response.status()).toBe(200)
        const records = await listedRecords(response)
        expect(titlesOf(records)).toEqual(['Email the client', 'File the invoice'])
      }
    )
  })

  /**
   * The records API's `?fields=` keeps `createdAt`/`updatedAt` on the envelope whatever is
   * requested, and a trimmed `list` answers the same shape: a `list` step hands over the records
   * API's record — string `id`, camelCase `createdAt`/`updatedAt`, every kept column both at the
   * top level and under `fields` — and a trim keeps the requested keys plus `id` and the two
   * timestamps, and no other user column, in BOTH places.
   */
  test(
    'APP-AUTOMATION-ACTION-RECORD-LIST-012: fields returns the requested keys plus id, createdAt and updatedAt - no other user column',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: six tasks carrying three user columns
      await startServerWithSchema(tasksApp)
      await createAuthenticatedAdmin()
      await seedTasks(executeQuery)

      // WHEN: an automation asks for only two of them
      const trimmed = await listedRecords(
        await request.post('/api/automations/list-trimmed/webhook', { data: {} })
      )

      // THEN: every row carries exactly the requested columns plus `id` and
      // BOTH timestamps at the top level — the shape the records API answers —
      // and no raw snake_case timestamp or any other key.
      expect(trimmed).toHaveLength(6)
      for (const record of trimmed) {
        expect(Object.keys(record).sort()).toEqual([
          'createdAt',
          'fields',
          'id',
          'status',
          'title',
          'updatedAt',
        ])
        expect(typeof record['id']).toBe('string')
        // AND: each timestamp carries a real value rather than an explicit
        // null or undefined.
        expect(record['createdAt']).toEqual(expect.any(String))
        expect(record['updatedAt']).toEqual(expect.any(String))
        // AND: under `fields` the trim holds only the requested columns — the
        // unrequested USER column is GONE there too, not null, absent.
        expect(record['fields']).toEqual({ title: record['title'], status: record['status'] })
      }
      expect([...titlesOf(trimmed)].sort()).toEqual([...ALL_TITLES_ASC])

      // AND (positive control, same boot): the identical read WITHOUT `fields`
      // does carry `priority`. Without this the absence above would also pass
      // if the column had never been selected, never been created, or the
      // automation returned nothing at all.
      const untrimmed = await listedRecords(
        await request.post('/api/automations/list-all/webhook', { data: {} })
      )
      expect(untrimmed).toHaveLength(6)
      for (const record of untrimmed) {
        expect(record).toHaveProperty('priority')
        expect(record).toHaveProperty('fields.priority')
        // AND (second control): the untrimmed read carries the same two
        // timestamps, so their presence on the trim above is the TRIM keeping
        // them rather than an artefact of the trimmed read alone.
        expect(record).toHaveProperty('createdAt')
        expect(record).toHaveProperty('updatedAt')
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-LIST-013: an empty fields array is rejected at config decode',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a `list` carrying `fields: []`
      // THEN: the app refuses to start. An empty selection would compile to
      // "select nothing" or be discarded as "select everything" depending on
      // where it was read; either way it reads as a deliberate trim and is not
      // one.
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [tasksTable],
          automations: [
            {
              name: 'list-empty-fields',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'listRecords',
                  type: 'record',
                  operator: 'list',
                  props: { table: 'tasks', fields: [] },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/fields/)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-LIST-014: fields naming a lookup or formula column returns its computed value',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an order whose `line_total` is computed from two stored columns
      // and whose `customer_name` is looked up through a relationship
      await startServerWithSchema(catalogApp)
      await createAuthenticatedAdmin()
      await executeQuery("INSERT INTO customers (name) VALUES ('Widget Corp')")
      await executeQuery('INSERT INTO orders (customer_id, quantity, unit_price) VALUES (1, 3, 10)')

      // WHEN: the automation selects ONLY those two computed columns
      const response = await request.post('/api/automations/list-orders/webhook', { data: {} })

      // THEN: both come back with their computed values. This is the
      // projection's load-bearing test: `formula` and `lookup` have no base
      // column of their own, so a selection built on "does this field create a
      // database column" would strip both and silently return a row missing
      // exactly the data that was asked for. They ARE addressable on the read
      // relation — the formula as a generated column, the lookup as an
      // expression inside the view — so projecting the name is enough and no
      // source column needs force-including.
      const records = await listedRecords(response)
      expect(records).toHaveLength(1)
      const order = records[0] ?? {}
      expect(order).toHaveProperty('line_total')
      expect(order).toHaveProperty('customer_name')
      expect(Number(order['line_total'])).toBe(30)
      expect(order['customer_name']).toBe('Widget Corp')

      // AND: the trim actually HAPPENED — the two stored columns the formula is computed FROM
      // were not requested and must not come back. Without this the test would pass on a `SELECT
      // *`, which returns every column including the computed ones. Requiring both halves at once
      // is the whole point: the projection must trim, and must not trim these two.
      expect(order).not.toHaveProperty('quantity')
      expect(order).not.toHaveProperty('unit_price')
    }
  )
})

// ── User fields read as the person, not the account id (-015..-017) ────────
//
// A `user` field on a listed record reads as the person (`id`, `name`, `email`), with the field
// itself still rendering as the account id, as a record trigger hands it over. `list` and `read`
// do the same, for the run's reader and for every row in one lookup, not one per row.

/** A planning board: tasks with one owner each, any member may read them. */
const planningTable = {
  id: 1,
  name: 'tasks',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const },
    { id: 2, name: 'owner', type: 'user' as const, allowMultiple: false },
  ],
}

/** A listed record's owner as a record trigger hands it over. */
type ExpandedUser = { readonly id: string; readonly name: string; readonly email: string }

/** A run as `GET /api/automations/runs/:id` answers it: its steps and their outputs. */
type RunDetail = {
  readonly steps: ReadonlyArray<{ readonly name: string; readonly output: unknown }>
}

/** The records the `listTasks` step of a run detail shows its reader (none when absent). */
const listStepRecords = (detail: RunDetail): readonly ListedRecord[] => {
  const step = detail.steps.find((candidate) => candidate.name === 'listTasks')
  return (step?.output as { readonly records?: readonly ListedRecord[] } | null)?.records ?? []
}

/** A webhook whose list step answers every task, sorted by title. */
const listTasksAutomation = (name: string) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'listTasks',
      type: 'record' as const,
      operator: 'list' as const,
      props: { table: 'tasks', sort: [{ field: 'title', direction: 'asc' as const }] },
    },
    respondWithStepOutput('{{steps.listTasks}}'),
  ],
})

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-LIST: user fields', () => {
  test(
    'APP-AUTOMATION-ACTION-RECORD-LIST-015: a user field on each listed record reads as the person, while the field itself still renders as the account id',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery, signUp }) => {
      // GIVEN: a planning board with two tasks owned by two people, an
      // automation that lists them, and one that briefs the first owner
      await startServerWithSchema({
        name: 'planning-board',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [planningTable],
        automations: [
          listTasksAutomation('list-tasks'),
          {
            name: 'brief-first-owner',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'listTasks',
                type: 'record',
                operator: 'list',
                props: { table: 'tasks', sort: [{ field: 'title', direction: 'asc' }] },
              },
              respondWithStepOutput({
                name: '{{steps.listTasks.records.0.owner.name}}',
                address: '{{steps.listTasks.records.0.owner.email}}',
                ownerId: '{{steps.listTasks.records.0.owner}}',
              }),
            ],
          },
        ],
      })
      const lena = await signUp({
        email: 'lena.moreau@planning.example',
        password: 'SecurePass123!',
        name: 'Léna Moreau',
      })
      const marc = await signUp({
        email: 'marc.dupuis@planning.example',
        password: 'SecurePass123!',
        name: 'Marc Dupuis',
      })
      await createAuthenticatedAdmin()
      await executeQuery(
        `INSERT INTO tasks (title, owner) VALUES ('Draft the Q4 budget', '${lena.user.id}'), ('Renew the office lease', '${marc.user.id}')`
      )

      // WHEN: the tasks are listed
      const listed = await listedRecords(
        await request.post('/api/automations/list-tasks/webhook', { data: {} })
      )

      // THEN: each owner is the person, in the record and under its fields
      expect(listed).toHaveLength(2)
      const lenaExpanded: ExpandedUser = {
        id: lena.user.id,
        name: 'Léna Moreau',
        email: 'lena.moreau@planning.example',
      }
      const marcExpanded: ExpandedUser = {
        id: marc.user.id,
        name: 'Marc Dupuis',
        email: 'marc.dupuis@planning.example',
      }
      expect(listed.map((record) => record['owner'])).toEqual([lenaExpanded, marcExpanded])
      expect(listed.map((record) => (record['fields'] as ListedRecord)['owner'])).toEqual([
        lenaExpanded,
        marcExpanded,
      ])

      // WHEN: a step reads through the owner of the first listed task
      const brief = await request.post('/api/automations/brief-first-owner/webhook', { data: {} })

      // THEN: its name and email render, and the field itself renders as the account id it stores
      const output = ((await brief.json()) as { output: Record<string, string> }).output
      expect(output).toEqual({
        name: 'Léna Moreau',
        address: 'lena.moreau@planning.example',
        ownerId: lena.user.id,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-LIST-016: listing many records owned by many people expands every owner in one lookup, not one per record',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery, signUp }) => {
      // GIVEN: a planning board of twelve tasks, each owned by a different
      // person, and two list automations: one returning two tasks, one all
      await startServerWithSchema(
        {
          name: 'planning-board',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [planningTable],
          automations: [
            listTasksAutomation('list-all-tasks'),
            {
              name: 'list-two-tasks',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'listTasks',
                  type: 'record',
                  operator: 'list',
                  props: {
                    table: 'tasks',
                    sort: [{ field: 'title', direction: 'asc' }],
                    limit: 2,
                  },
                },
                respondWithStepOutput('{{steps.listTasks}}'),
              ],
            },
          ],
        },
        { env: { SOVRIUM_DB_QUERY_HEADER: 'on' } }
      )
      const owners: { id: string; email: string }[] = []
      for (let i = 1; i <= 12; i++) {
        const email = `planner-${String(i).padStart(2, '0')}@planning.example`
        const { user } = await signUp({ email, password: 'SecurePass123!', name: `Planner ${i}` })
        owners.push({ id: user.id, email })
      }
      await createAuthenticatedAdmin()
      const rows = owners
        .map((owner, i) => `('Task ${String(i + 1).padStart(2, '0')}', '${owner.id}')`)
        .join(', ')
      await executeQuery(`INSERT INTO tasks (title, owner) VALUES ${rows}`)

      // Guard the oracle before trusting it: a missing header would read as
      // zero on both runs and the comparison below would pass on any build.
      const queriesOf = (headers: Record<string, string>): number => {
        const raw = headers['x-sovrium-db-queries']
        expect(
          raw,
          'X-Sovrium-Db-Queries missing: the comparison would prove nothing'
        ).toBeDefined()
        return Number(raw)
      }

      // WHEN: two tasks are listed, then all twelve
      const two = await request.post('/api/automations/list-two-tasks/webhook', { data: {} })
      const twoQueries = queriesOf(two.headers())
      const all = await request.post('/api/automations/list-all-tasks/webhook', { data: {} })
      const allQueries = queriesOf(all.headers())

      // THEN: every one of the twelve owners is expanded to its own person
      const listed = await listedRecords(all)
      expect(listed).toHaveLength(12)
      expect(listed.map((record) => (record['owner'] as ExpandedUser | undefined)?.email)).toEqual(
        owners.map((owner) => owner.email)
      )
      expect(
        (await listedRecords(two)).map((record) => (record['owner'] as ExpandedUser).id)
      ).toEqual(owners.slice(0, 2).map((owner) => owner.id))

      // AND: the twelve-record run issued no more statements than the
      // two-record run, give or take one: the owners were read in one lookup.
      // One lookup per record would add ten.
      expect(allQueries - twoQueries).toBeLessThanOrEqual(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-LIST-017: a run started by someone who may not read the user field carries neither the account id nor the person, while an admin run of the same automation carries the person',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      executeQuery,
      signUp,
    }) => {
      // GIVEN: a planning board where only admins may read who owns a task,
      // and a "My board" automation any member may start by hand
      await startServerWithSchema({
        name: 'planning-board',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            ...planningTable,
            permissions: {
              read: 'authenticated',
              fields: [{ field: 'owner', read: ['admin'] }],
            },
          },
        ],
        automations: [
          {
            name: 'my-board',
            trigger: { type: 'manual', label: 'My board', requiredRole: 'member' },
            actions: [
              {
                name: 'listTasks',
                type: 'record',
                operator: 'list',
                props: { table: 'tasks' },
              },
            ],
          },
        ],
      } as never)
      const lena = await signUp({
        email: 'lena.moreau@planning.example',
        password: 'SecurePass123!',
        name: 'Léna Moreau',
      })
      await executeQuery(
        `INSERT INTO tasks (title, owner) VALUES ('Draft the Q4 budget', '${lena.user.id}')`
      )

      // WHEN: a member starts the automation
      await createAuthenticatedMember({ email: 'theo.member@planning.example' })
      const memberRun = await request.post('/api/automations/my-board/trigger', { data: {} })

      // THEN: the task comes back without its owner: no id, no name, no email
      const memberRecords = await listedRecords(memberRun)
      expect(memberRecords.map((record) => record['title'])).toEqual(['Draft the Q4 budget'])
      expect(memberRecords[0]).not.toHaveProperty('owner')
      expect(memberRecords[0]).not.toHaveProperty('fields.owner')
      const memberBody = JSON.stringify(memberRecords)
      expect(memberBody).not.toContain(lena.user.id)
      expect(memberBody).not.toContain('Léna Moreau')
      expect(memberBody).not.toContain('lena.moreau@planning.example')

      // WHEN (positive control): an admin starts the same automation
      await createAuthenticatedAdmin()
      const adminRun = await request.post('/api/automations/my-board/trigger', { data: {} })

      // THEN: the admin's run carries the owner as the person
      const adminRecords = await listedRecords(adminRun)
      expect(adminRecords.map((record) => record['owner'])).toEqual([
        { id: lena.user.id, name: 'Léna Moreau', email: 'lena.moreau@planning.example' },
      ])
    }
  )

  // ── The run detail masks the person's address for a non-admin starter
  //
  // The records API shows a member only a name, and the user picker masks addresses. The run
  // sends with the full address; only what the detail SHOWS her is masked, the way the picker
  // masks it — and so is the trigger response she reads the run's last output from.

  test(
    'APP-AUTOMATION-ACTION-RECORD-LIST-018: a member who starts a run reads the listed owner with the address masked, while the run still mails the full address and an admin reads it whole',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      executeQuery,
      signUp,
      mailpit,
    }) => {
      // GIVEN: a planning board any member may read, and a "Brief the owner"
      // automation a member may start by hand: it lists the tasks, then mails
      // the first task's owner at the address the list step handed over
      await startServerWithSchema({
        name: 'planning-board',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [{ ...planningTable, permissions: { read: 'authenticated' } }],
        automations: [
          {
            name: 'brief-the-owner',
            trigger: { type: 'manual', label: 'Brief the owner', requiredRole: 'member' },
            actions: [
              {
                name: 'listTasks',
                type: 'record',
                operator: 'list',
                props: { table: 'tasks', sort: [{ field: 'title', direction: 'asc' }] },
              },
              {
                name: 'briefOwner',
                type: 'email',
                operator: 'send',
                props: {
                  to: '{{steps.listTasks.records.0.owner.email}}',
                  subject: 'Your task: {{steps.listTasks.records.0.title}}',
                  body: '<p>Hi {{steps.listTasks.records.0.owner.name}}, this one is yours.</p>',
                },
              },
            ],
          },
        ],
      })
      const lenaAddress = mailpit.email('lena')
      const lena = await signUp({
        email: lenaAddress,
        password: 'SecurePass123!',
        name: 'Léna Moreau',
      })
      await executeQuery(
        `INSERT INTO tasks (title, owner) VALUES ('Draft the Q4 budget', '${lena.user.id}')`
      )
      // The mask the user picker shows for the same address: its first
      // character and its domain.
      const maskedAddress = `${lenaAddress.slice(0, 1)}•••${lenaAddress.slice(lenaAddress.lastIndexOf('@'))}`

      // WHEN: a member starts the automation by hand
      await createAuthenticatedMember({ email: 'theo.member@planning.example' })
      const started = await request.post('/api/automations/brief-the-owner/trigger', { data: {} })
      expect(started.status()).toBe(200)
      const startedBody = (await started.json()) as {
        readonly id: string
        readonly output?: { readonly records?: readonly ListedRecord[] }
      }
      const runId = startedBody.id

      // THEN: the owner is mailed at her full address: the run itself read it
      const brief = await mailpit.waitForEmail((e) => e.To[0]?.Address === lenaAddress)
      expect(brief.Subject).toBe('Your task: Draft the Q4 budget')

      // WHEN: the member opens the run she started
      const memberDetail = await request.get(`/api/automations/runs/${runId}`)
      expect(memberDetail.status()).toBe(200)
      const memberBody = (await memberDetail.json()) as RunDetail

      // THEN: the listing step shows the owner by id and name, with the
      // address masked, at the top level and under the record's fields
      const maskedOwner: ExpandedUser = {
        id: lena.user.id,
        name: 'Léna Moreau',
        email: maskedAddress,
      }
      const memberRecords = listStepRecords(memberBody)
      expect(memberRecords.map((record) => record['owner'])).toEqual([maskedOwner])
      expect(memberRecords.map((record) => (record['fields'] as ListedRecord)['owner'])).toEqual([
        maskedOwner,
      ])
      // AND: the full address appears nowhere in what she is shown
      expect(JSON.stringify(memberBody)).not.toContain(lenaAddress)

      // AND: the trigger response she started the run with shows the same
      // masked owner in the run's last output
      expect((startedBody.output?.records ?? []).map((record) => record['owner'])).toEqual([
        maskedOwner,
      ])
      expect(JSON.stringify(startedBody)).not.toContain(lenaAddress)

      // AND: the automation's run list shows her the same masked owner
      const memberRuns = (await (
        await request.get('/api/automations/brief-the-owner/runs')
      ).json()) as readonly RunDetail[]
      expect(memberRuns).toHaveLength(1)
      expect(listStepRecords(memberRuns[0]!).map((record) => record['owner'])).toEqual([
        maskedOwner,
      ])
      expect(JSON.stringify(memberRuns)).not.toContain(lenaAddress)

      // WHEN (positive control): an admin opens the same run
      await createAuthenticatedAdmin()
      const adminBody = (await (
        await request.get(`/api/automations/runs/${runId}`)
      ).json()) as RunDetail

      // THEN: the admin reads the owner whole, full address included
      expect(listStepRecords(adminBody).map((record) => record['owner'])).toEqual([
        { id: lena.user.id, name: 'Léna Moreau', email: lenaAddress },
      ])
    }
  )
})

// ── `fields` is the projection (-019, -020) ─────────────────────────────────
//
// `fields` decides what is read, not only what is handed over: a `user` or `relationship` field
// nobody named is not resolved. Each criterion runs the same list twice over the same rows, once
// naming the field and once not, and compares the statements each request issued: a field that is
// read only when it is named costs something only when it is named.

/** An automation listing every task with exactly these fields. */
const listTasksWithFields = (name: string, fields: readonly string[]) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'listTasks',
      type: 'record' as const,
      operator: 'list' as const,
      props: {
        table: 'tasks',
        sort: [{ field: 'title', direction: 'asc' as const }],
        fields: [...fields],
      },
    },
    respondWithStepOutput('{{steps.listTasks}}'),
  ],
})

/** An automation listing every order with exactly these fields. */
const listOrdersWithFields = (name: string, fields: readonly string[]) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'listOrders',
      type: 'record' as const,
      operator: 'list' as const,
      props: { table: 'orders', fields: [...fields] },
    },
    respondWithStepOutput('{{steps.listOrders}}'),
  ],
})

/** The statements a request issued, refusing to read a missing header as zero. */
const statementsOf = (headers: Record<string, string>): number => {
  const raw = headers['x-sovrium-db-queries']
  if (raw === undefined) {
    throw new Error('X-Sovrium-Db-Queries missing: the comparison would prove nothing')
  }
  return Number(raw)
}

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-LIST: fields is the projection', () => {
  test(
    'APP-AUTOMATION-ACTION-RECORD-LIST-019: a user field not named in fields costs no lookup of the people it holds',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery, signUp }) => {
      // GIVEN: a planning board whose tasks each name an owner, and two lists
      // of it: one asking for the title only, one for the title and the owner
      await startServerWithSchema(
        {
          name: 'planning-board',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [planningTable],
          automations: [
            listTasksWithFields('list-titles', ['title']),
            listTasksWithFields('list-titles-and-owners', ['title', 'owner']),
          ],
        },
        { env: { SOVRIUM_DB_QUERY_HEADER: 'on' } }
      )
      const ines = await signUp({
        email: 'ines.garnier@planning.example',
        password: 'SecurePass123!',
        name: 'Inès Garnier',
      })
      const theo = await signUp({
        email: 'theo.lambert@planning.example',
        password: 'SecurePass123!',
        name: 'Théo Lambert',
      })
      await createAuthenticatedAdmin()
      await executeQuery(
        `INSERT INTO tasks (title, owner) VALUES ('Book the venue', '${ines.user.id}'), ('Print the badges', '${theo.user.id}')`
      )
      // One run of each first, so both measured runs start from the same
      // warmed process.
      await request.post('/api/automations/list-titles/webhook', { data: {} })
      await request.post('/api/automations/list-titles-and-owners/webhook', { data: {} })

      // WHEN: each list runs again
      const titles = await request.post('/api/automations/list-titles/webhook', { data: {} })
      const withOwners = await request.post('/api/automations/list-titles-and-owners/webhook', {
        data: {},
      })

      // THEN: the list naming the owner hands over each owner as the person —
      // the lookup it pays for is real
      const owned = await listedRecords(withOwners)
      expect(owned.map((record) => (record['owner'] as ExpandedUser | undefined)?.email)).toEqual([
        'ines.garnier@planning.example',
        'theo.lambert@planning.example',
      ])

      // AND: the list naming the title only carries no owner at all
      const titled = await listedRecords(titles)
      expect(titled.map((record) => (record['fields'] as ListedRecord)['title'])).toEqual([
        'Book the venue',
        'Print the badges',
      ])
      for (const record of titled) {
        expect(record).not.toHaveProperty('owner')
        expect(record['fields'] as ListedRecord).not.toHaveProperty('owner')
      }

      // AND: leaving the owner out is cheaper than naming it — the people were not looked up for
      // a field nobody asked for.
      expect(
        statementsOf(titles.headers()),
        'a list of titles issued as many statements as a list of titles and owners'
      ).toBeLessThan(statementsOf(withOwners.headers()))
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-LIST-020: a relationship field not named in fields costs no read of the records it links',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an event plan whose tasks each link the venue they are for, and
      // two lists of it: one asking for the title only, one for the title and
      // the venue
      await startServerWithSchema(
        {
          name: 'event-plan',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'venues',
              fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
            },
            {
              id: 2,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                {
                  id: 2,
                  name: 'venue',
                  type: 'relationship',
                  relatedTable: 'venues',
                  relationType: 'many-to-one',
                  // The venue's name is its label, so naming the field reads the
                  // venues it links; without a label nothing would be read either way.
                  displayField: 'name',
                },
              ],
            },
          ],
          automations: [
            listTasksWithFields('list-titles', ['title']),
            listTasksWithFields('list-titles-and-venues', ['title', 'venue']),
          ],
        },
        { env: { SOVRIUM_DB_QUERY_HEADER: 'on' } }
      )
      await createAuthenticatedAdmin()
      await executeQuery(
        "INSERT INTO venues (id, name) VALUES (1, 'Halle Tony Garnier'), (2, 'Le Transbordeur')"
      )
      await executeQuery(
        "INSERT INTO tasks (title, venue) VALUES ('Book the stage', 1), ('Check the sound desk', 2)"
      )
      await request.post('/api/automations/list-titles/webhook', { data: {} })
      await request.post('/api/automations/list-titles-and-venues/webhook', { data: {} })

      // WHEN: each list runs again
      const titles = await request.post('/api/automations/list-titles/webhook', { data: {} })
      const withVenues = await request.post('/api/automations/list-titles-and-venues/webhook', {
        data: {},
      })

      // THEN: both lists answer the two tasks, and the one naming the title
      // only carries no venue
      const titled = await listedRecords(titles)
      expect(titled.map((record) => (record['fields'] as ListedRecord)['title'])).toEqual([
        'Book the stage',
        'Check the sound desk',
      ])
      for (const record of titled) {
        expect(record).not.toHaveProperty('venue')
        expect(record['fields'] as ListedRecord).not.toHaveProperty('venue')
      }
      expect(await listedRecords(withVenues)).toHaveLength(2)

      // AND: leaving the venue out is cheaper than naming it — the linked
      // venues were not read for a field nobody asked for
      expect(
        statementsOf(titles.headers()),
        'a list of titles issued as many statements as a list of titles and venues'
      ).toBeLessThan(statementsOf(withVenues.headers()))
    }
  )
})

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-LIST: the filter vocabulary', () => {
  test(
    'APP-AUTOMATION-ACTION-RECORD-LIST-021: a filter with operator in keeps exactly the rows whose value is one of the list, written in the config or arriving with the request as one whole template',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: six tasks — two urgent, two normal, two low
      await startServerWithSchema(filterVocabularyApp)
      await createAuthenticatedAdmin()
      await seedTasks(executeQuery)

      // WHEN: an automation lists the tasks whose status is urgent or low
      const literal = await request.post('/api/automations/list-urgent-or-low/webhook', {
        data: {},
      })

      // THEN: exactly the four urgent and low tasks come back, and no normal
      // one. The count is asserted with the contents: a filter dropped on the
      // floor would return all six, a list read as its first member two
      expect(literal.status()).toBe(200)
      const listed = await listedRecords(literal)
      expect([...titlesOf(listed)].sort()).toEqual([
        'Archive logs',
        'Backup database',
        'Contact vendor',
        'File the invoice',
      ])

      // WHEN: the same list arrives with the request, through one whole template
      const asked = await request.post('/api/automations/list-statuses-asked/webhook', {
        data: { statuses: ['normal', 'low'] },
      })

      // THEN: the template keeps its list — the four normal and low tasks come
      // back, never a match against the text "normal,low"
      expect(asked.status()).toBe(200)
      expect([...titlesOf(await listedRecords(asked))].sort()).toEqual([
        'Backup database',
        'Deploy hotfix',
        'Email the client',
        'File the invoice',
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-LIST-022: a filter with operator notIn leaves out the listed values, a row with no value is kept by neither in nor notIn, and a single value is a list of one',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the six tasks, and a seventh whose status nobody set
      await startServerWithSchema(filterVocabularyApp)
      await createAuthenticatedAdmin()
      await seedTasks(executeQuery)
      await executeQuery("INSERT INTO tasks (title, priority) VALUES ('Renew the domain', 2)")

      // WHEN: an automation lists the tasks that are not urgent
      const notUrgent = await request.post('/api/automations/list-not-urgent/webhook', {
        data: {},
      })

      // THEN: the four normal and low tasks come back — the urgent ones are
      // left out, and so is the task with no status, as the records API reads
      // the same filter
      expect(notUrgent.status()).toBe(200)
      expect([...titlesOf(await listedRecords(notUrgent))].sort()).toEqual([
        'Backup database',
        'Deploy hotfix',
        'Email the client',
        'File the invoice',
      ])

      // WHEN: a list of the urgent or low tasks runs too (control)
      const urgentOrLow = await request.post('/api/automations/list-urgent-or-low/webhook', {
        data: {},
      })

      // THEN: the task with no status is not in it either
      expect(titlesOf(await listedRecords(urgentOrLow))).not.toContain('Renew the domain')

      // WHEN: `in` is given one status written as a plain value
      const normal = await request.post('/api/automations/list-only-normal/webhook', {
        data: {},
      })

      // THEN: it reads as a list of one — the two normal tasks
      expect(normal.status()).toBe(200)
      expect([...titlesOf(await listedRecords(normal))].sort()).toEqual([
        'Deploy hotfix',
        'Email the client',
      ])
    }
  )

  eachDialect('a filter on a field holding several values', (dialect) => {
    test(
      'APP-AUTOMATION-ACTION-RECORD-LIST-030: a filter on a multi-select compares the options each row holds: equals and in keep the rows holding the option, notEquals and notIn the rows holding others only, and a row holding none is kept by neither',
      { tag: ['@spec', '@domain:automations'] },
      async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
        // GIVEN: five tasks: one urgent, one urgent among other labels, one
        // labelled otherwise, one whose labels were cleared and one never labelled
        await startServerWithSchema(labelledTasksApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin()

        // WHEN: an automation lists the tasks under each of the four operators
        // THEN: the first two keep the two urgent tasks, the last two the one
        // task labelled otherwise
        await expectLabelledTasksListed(request)
      }
    )
  })

  test(
    'APP-AUTOMATION-ACTION-RECORD-LIST-023: a filter with operator notContains keeps the rows whose value does not contain the text, never the rows equal to it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: six tasks, two of whose titles contain the word "the"
      await startServerWithSchema(filterVocabularyApp)
      await createAuthenticatedAdmin()
      await seedTasks(executeQuery)

      // WHEN: an automation lists the tasks whose title does not contain "the"
      const response = await request.post('/api/automations/list-not-about-the/webhook', {
        data: {},
      })

      // THEN: the four other tasks come back. The same filter shape drives
      // record/update, record/delete and the batch operators, so a negation
      // read as an equality would act on the wrong rows there too
      expect(response.status()).toBe(200)
      expect([...titlesOf(await listedRecords(response))].sort()).toEqual([
        'Archive logs',
        'Backup database',
        'Contact vendor',
        'Deploy hotfix',
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-LIST-024: matches in a record step filter is refused at config decode, naming the operator, while matches in a branch condition stays accepted',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a `list` whose filter asks for titles matching a pattern
      // THEN: the app refuses to start, naming `matches` — a record filter
      // runs in the database, and neither engine evaluates the pattern the way
      // a branch does, so accepting it would compile to some other test
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [tasksTable],
          automations: [
            listTasksWhere('list-by-pattern', {
              field: 'title',
              operator: 'matches',
              value: '^(Archive|Backup) ',
            }),
          ],
        })
      ).rejects.toThrow(/matches/)

      // AND (control): the same operator in a branch condition, which is
      // evaluated in the run, boots
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            ...tasksTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        automations: [
          {
            name: 'route-by-pattern',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'route',
                type: 'path',
                operator: 'branch',
                props: {
                  paths: [
                    {
                      name: 'housekeeping',
                      condition: {
                        conditions: [
                          {
                            field: '{{trigger.data.title}}',
                            operator: 'matches',
                            value: '^(Archive|Backup) ',
                          },
                        ],
                      },
                      actions: [
                        {
                          name: 'logHousekeeping',
                          type: 'record',
                          operator: 'create',
                          props: { table: 'tasks', data: { title: '{{trigger.data.title}}' } },
                        },
                      ],
                    },
                    {
                      name: 'other',
                      actions: [
                        {
                          name: 'logOther',
                          type: 'record',
                          operator: 'create',
                          props: { table: 'tasks', data: { title: 'other' } },
                        },
                      ],
                    },
                  ],
                },
              },
            ],
          },
        ],
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-LIST-025: a list value on an operator that compares one value is refused at config decode, naming in and notIn as the operators that take a list',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a `list` comparing the status with `equals` against a list
      // THEN: the app refuses to start and points at the operators that take
      // a list. Read as text, the list would match nothing, and the run would
      // report an empty list as a success
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [tasksTable],
          automations: [
            listTasksWhere('list-equals-a-list', {
              field: 'status',
              operator: 'equals',
              value: ['urgent', 'low'],
            }),
          ],
        })
      ).rejects.toThrow(/notIn/)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-LIST-026: a list filled by the request that holds anything but plain values — an object, a nested list — fails the step naming the operator, and returns no rows',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the six tasks, and the list whose statuses arrive with the request
      await startServerWithSchema(filterVocabularyApp)
      await createAuthenticatedAdmin()
      await seedTasks(executeQuery)

      for (const statuses of [[{ status: 'urgent' }, 'low'], [['urgent', 'low']]]) {
        // WHEN: a caller sends a list whose members are not plain values
        const response = await request.post('/api/automations/list-statuses-asked/webhook', {
          data: { statuses },
        })

        // THEN: the run fails rather than answering an empty (or a guessed)
        // list, and the error names `in` and says the list holds something
        // that is not a value
        expect(response.status(), JSON.stringify(statuses)).toBe(500)
        const body = (await response.json()) as { id?: string }
        const run = (await (
          await request.get(`/api/automations/runs/${String(body.id)}`)
        ).json()) as {
          readonly error?: string
        }
        expect(run.error, JSON.stringify(statuses)).toMatch(/\bin\b/)
        expect(run.error, JSON.stringify(statuses)).toMatch(/value|scalar|text, number/i)
      }

      // AND (control): plain values still list the rows
      const plain = await request.post('/api/automations/list-statuses-asked/webhook', {
        data: { statuses: ['urgent'] },
      })
      expect(plain.status()).toBe(200)
      expect([...titlesOf(await listedRecords(plain))].sort()).toEqual([
        'Archive logs',
        'Contact vendor',
      ])
    }
  )
})

// ── @regression test ───────────────────────────────────────────────────────
test(
  'APP-AUTOMATION-ACTION-RECORD-LIST-REGRESSION: developer filters, orders, pages and trims a table from one automation run',
  { tag: ['@regression', '@domain:automations'] },
  async ({
    request,
    startServerWithSchema,
    createAuthenticatedAdmin,
    createAuthenticatedMember,
    executeQuery,
    signUp,
    mailpit,
    signOut,
  }) => {
    // The five decode refusals run FIRST: each needs its own boot attempt, and
    // running them after the working app was booted would tear it down.
    await test.step('APP-AUTOMATION-ACTION-RECORD-LIST-006: limit outside 1-10000 is rejected at config decode', async () => {
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [tasksTable],
          automations: [
            {
              name: 'list-zero',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'listRecords',
                  type: 'record',
                  operator: 'list',
                  props: { table: 'tasks', limit: 0 },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/limit/)
    })

    await test.step('APP-AUTOMATION-ACTION-RECORD-LIST-007: an empty sort array is rejected at config decode', async () => {
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [tasksTable],
          automations: [
            {
              name: 'list-empty-sort',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'listRecords',
                  type: 'record',
                  operator: 'list',
                  props: { table: 'tasks', sort: [] },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/sort/)
    })

    await test.step('APP-AUTOMATION-ACTION-RECORD-LIST-013: an empty fields array is rejected at config decode', async () => {
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [tasksTable],
          automations: [
            {
              name: 'list-empty-fields',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'listRecords',
                  type: 'record',
                  operator: 'list',
                  props: { table: 'tasks', fields: [] },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/fields/)
    })

    await test.step('APP-AUTOMATION-ACTION-RECORD-LIST-024: matches in a record step filter is refused at config decode, naming the operator, while matches in a branch condition stays accepted', async () => {
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [tasksTable],
          automations: [
            listTasksWhere('list-by-pattern', {
              field: 'title',
              operator: 'matches',
              value: '^(Archive|Backup) ',
            }),
          ],
        })
      ).rejects.toThrow(/matches/)
    })

    await test.step('APP-AUTOMATION-ACTION-RECORD-LIST-025: a list value on an operator that compares one value is refused at config decode, naming in and notIn as the operators that take a list', async () => {
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [tasksTable],
          automations: [
            listTasksWhere('list-equals-a-list', {
              field: 'status',
              operator: 'equals',
              value: ['urgent', 'low'],
            }),
          ],
        })
      ).rejects.toThrow(/notIn/)
    })

    // The list app carries the filter-vocabulary automations too (-021 to
    // -023): same table, so one boot serves both. It also carries -024's
    // control: `matches` in a branch condition, which must still boot.
    await test.step('Setup: boot the list app and seed six tasks', async () => {
      await startServerWithSchema({
        ...tasksApp,
        automations: [
          ...tasksApp.automations,
          ...filterVocabularyApp.automations,
          {
            name: 'route-by-pattern',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'route',
                type: 'path',
                operator: 'branch',
                props: {
                  paths: [
                    {
                      name: 'housekeeping',
                      condition: {
                        conditions: [
                          {
                            field: '{{trigger.data.title}}',
                            operator: 'matches',
                            value: '^(Archive|Backup) ',
                          },
                        ],
                      },
                      actions: [],
                    },
                    { name: 'other', actions: [] },
                  ],
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      await seedTasks(executeQuery)
    })

    await test.step('APP-AUTOMATION-ACTION-RECORD-LIST-001: list returns every row matching filter (exact count and contents)', async () => {
      const records = await listedRecords(
        await request.post('/api/automations/list-urgent/webhook', { data: {} })
      )
      expect(records).toHaveLength(2)
      expect([...titlesOf(records)].sort()).toEqual(['Archive logs', 'Contact vendor'])
    })

    await test.step('APP-AUTOMATION-ACTION-RECORD-LIST-002: sort with direction desc returns rows in descending field order', async () => {
      const records = await listedRecords(
        await request.post('/api/automations/list-title-desc/webhook', { data: {} })
      )
      expect(titlesOf(records)).toEqual([...ALL_TITLES_ASC].reverse())
    })

    await test.step('APP-AUTOMATION-ACTION-RECORD-LIST-003: a second sort key breaks ties within the first key groups, in array order', async () => {
      const records = await listedRecords(
        await request.post('/api/automations/list-by-priority/webhook', { data: {} })
      )
      expect(titlesOf(records)).toEqual([
        'Contact vendor',
        'Email the client',
        'Archive logs',
        'Backup database',
        'Deploy hotfix',
        'File the invoice',
      ])
    })

    await test.step('APP-AUTOMATION-ACTION-RECORD-LIST-010: sorting a single-select field orders by declared option index, not alphabetically', async () => {
      const records = await listedRecords(
        await request.post('/api/automations/list-by-status/webhook', { data: {} })
      )
      expect(records.map((r) => String(r['status']))).toEqual([
        'urgent',
        'urgent',
        'normal',
        'normal',
        'low',
        'low',
      ])
    })

    await test.step('APP-AUTOMATION-ACTION-RECORD-LIST-004: limit N returns exactly the FIRST N rows under the active sort', async () => {
      const records = await listedRecords(
        await request.post('/api/automations/list-top-three/webhook', { data: {} })
      )
      expect(records).toHaveLength(3)
      expect(titlesOf(records)).toEqual(['Archive logs', 'Backup database', 'Contact vendor'])
    })

    await test.step('APP-AUTOMATION-ACTION-RECORD-LIST-005: offset N returns the page after the first N, disjoint from and contiguous with page 1', async () => {
      const pageOne = await listedRecords(
        await request.post('/api/automations/list-top-three/webhook', { data: {} })
      )
      const pageTwo = await listedRecords(
        await request.post('/api/automations/list-page-two/webhook', { data: {} })
      )
      expect(titlesOf(pageTwo)).toEqual(['Deploy hotfix', 'Email the client', 'File the invoice'])
      const pageOneIds = new Set(idsOf(pageOne))
      expect(idsOf(pageTwo).filter((id) => pageOneIds.has(id))).toEqual([])
      expect([...titlesOf(pageOne), ...titlesOf(pageTwo)]).toEqual([...ALL_TITLES_ASC])
    })

    await test.step('APP-AUTOMATION-ACTION-RECORD-LIST-008: offset without sort pages deterministically - page 2 shares no row with page 1', async () => {
      const pageOne = idsOf(
        await listedRecords(
          await request.post('/api/automations/list-unsorted-one/webhook', { data: {} })
        )
      )
      const pageTwo = idsOf(
        await listedRecords(
          await request.post('/api/automations/list-unsorted-two/webhook', { data: {} })
        )
      )
      const firstPageIds = new Set(pageOne)
      expect(pageTwo.filter((id) => firstPageIds.has(id))).toEqual([])
      expect([...pageOne, ...pageTwo].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6])
    })

    await test.step('APP-AUTOMATION-ACTION-RECORD-LIST-011: offset without limit paginates correctly on both SQLite and PostgreSQL', async () => {
      const response = await request.post('/api/automations/list-tail/webhook', { data: {} })
      expect(response.status()).toBe(200)
      expect(titlesOf(await listedRecords(response))).toEqual([
        'Email the client',
        'File the invoice',
      ])
    })

    // Both halves of -012 are asserted here: the trim drops the unrequested USER column AND keeps
    // `id` and both timestamps, which is the shape the records API's `?fields=` answers.
    await test.step('APP-AUTOMATION-ACTION-RECORD-LIST-012: fields returns the requested keys plus id, createdAt and updatedAt - no other user column', async () => {
      const trimmed = await listedRecords(
        await request.post('/api/automations/list-trimmed/webhook', { data: {} })
      )
      expect(trimmed).toHaveLength(6)
      for (const record of trimmed) {
        expect(Object.keys(record).sort()).toEqual([
          'createdAt',
          'fields',
          'id',
          'status',
          'title',
          'updatedAt',
        ])
        expect(record['createdAt']).toEqual(expect.any(String))
        expect(record['updatedAt']).toEqual(expect.any(String))
        expect(record['fields']).toEqual({ title: record['title'], status: record['status'] })
      }
      const untrimmed = await listedRecords(
        await request.post('/api/automations/list-all/webhook', { data: {} })
      )
      for (const record of untrimmed) {
        expect(record).toHaveProperty('priority')
        expect(record).toHaveProperty('fields.priority')
      }
    })

    // LAST on this boot: soft-deletes a seventh row, which every count above
    // depends on not existing.
    await test.step('APP-AUTOMATION-ACTION-RECORD-LIST-009: list without filter returns every non-deleted row of the table', async () => {
      await executeQuery(
        "INSERT INTO tasks (title, priority, status) VALUES ('Gather receipts', 1, 'low')"
      )
      await executeQuery(
        "UPDATE tasks SET deleted_at = CURRENT_TIMESTAMP WHERE title = 'Gather receipts'"
      )
      const records = await listedRecords(
        await request.post('/api/automations/list-all/webhook', { data: {} })
      )
      expect([...titlesOf(records)].sort()).toEqual([...ALL_TITLES_ASC])
      expect(titlesOf(records)).not.toContain('Gather receipts')
    })

    await test.step('APP-AUTOMATION-ACTION-RECORD-LIST-021: a filter with operator in keeps exactly the rows whose value is one of the list, written in the config or arriving with the request as one whole template', async () => {
      const literal = await request.post('/api/automations/list-urgent-or-low/webhook', {
        data: {},
      })
      expect(literal.status()).toBe(200)
      expect([...titlesOf(await listedRecords(literal))].sort()).toEqual([
        'Archive logs',
        'Backup database',
        'Contact vendor',
        'File the invoice',
      ])
      const asked = await request.post('/api/automations/list-statuses-asked/webhook', {
        data: { statuses: ['normal', 'low'] },
      })
      expect(asked.status()).toBe(200)
      expect([...titlesOf(await listedRecords(asked))].sort()).toEqual([
        'Backup database',
        'Deploy hotfix',
        'Email the client',
        'File the invoice',
      ])
    })

    await test.step('APP-AUTOMATION-ACTION-RECORD-LIST-023: a filter with operator notContains keeps the rows whose value does not contain the text, never the rows equal to it', async () => {
      const response = await request.post('/api/automations/list-not-about-the/webhook', {
        data: {},
      })
      expect(response.status()).toBe(200)
      expect([...titlesOf(await listedRecords(response))].sort()).toEqual([
        'Archive logs',
        'Backup database',
        'Contact vendor',
        'Deploy hotfix',
      ])
    })

    await test.step('APP-AUTOMATION-ACTION-RECORD-LIST-026: a list filled by the request that holds anything but plain values fails the step naming the operator', async () => {
      for (const statuses of [[{ status: 'urgent' }, 'low'], [['urgent', 'low']]]) {
        const response = await request.post('/api/automations/list-statuses-asked/webhook', {
          data: { statuses },
        })
        expect(response.status(), JSON.stringify(statuses)).toBe(500)
        const body = (await response.json()) as { id?: string }
        const run = (await (
          await request.get(`/api/automations/runs/${String(body.id)}`)
        ).json()) as { readonly error?: string }
        expect(run.error, JSON.stringify(statuses)).toMatch(/\bin\b/)
        expect(run.error, JSON.stringify(statuses)).toMatch(/value|scalar|text, number/i)
      }
    })

    // LAST on this boot: adds a task with no status, which -021 and -023 above
    // do not expect.
    await test.step('APP-AUTOMATION-ACTION-RECORD-LIST-022: a filter with operator notIn leaves out the listed values, a row with no value is kept by neither in nor notIn, and a single value is a list of one', async () => {
      await executeQuery("INSERT INTO tasks (title, priority) VALUES ('Renew the domain', 2)")
      const notUrgent = await request.post('/api/automations/list-not-urgent/webhook', {
        data: {},
      })
      expect(notUrgent.status()).toBe(200)
      expect([...titlesOf(await listedRecords(notUrgent))].sort()).toEqual([
        'Backup database',
        'Deploy hotfix',
        'Email the client',
        'File the invoice',
      ])
      const urgentOrLow = await request.post('/api/automations/list-urgent-or-low/webhook', {
        data: {},
      })
      expect(titlesOf(await listedRecords(urgentOrLow))).not.toContain('Renew the domain')
      const normal = await request.post('/api/automations/list-only-normal/webhook', {
        data: {},
      })
      expect(normal.status()).toBe(200)
      expect([...titlesOf(await listedRecords(normal))].sort()).toEqual([
        'Deploy hotfix',
        'Email the client',
      ])
    })

    // PostgreSQL last: the step below empties the tables of the engine it finds.
    for (const dialect of ['sqlite', 'postgres'] as const) {
      await test.step(`APP-AUTOMATION-ACTION-RECORD-LIST-030: a filter on a multi-select compares the options each row holds (${dialect})`, async () => {
        await signOut()
        await startServerWithSchema(labelledTasksApp, {
          freshDatabase: true,
          databaseEngine: dialect,
        })
        await createAuthenticatedAdmin()
        await expectLabelledTasksListed(request)
      })
    }

    // LAST overall: reboots onto the wide table, tearing down the app above.
    await test.step('APP-AUTOMATION-ACTION-RECORD-LIST-014: fields naming a lookup or formula column returns its computed value', async () => {
      await emptyAppTables(executeQuery)
      // The catalog, with each order's customer labelled by name and two lists
      // that differ only by naming that customer (read again by -020 below).
      const [customers, orders] = catalogApp.tables
      await startServerWithSchema(
        {
          ...catalogApp,
          tables: [
            customers,
            {
              ...orders,
              fields: orders.fields.map((field) =>
                field.name === 'customer_id' ? { ...field, displayField: 'name' } : field
              ),
            },
          ],
          automations: [
            ...catalogApp.automations,
            listOrdersWithFields('list-quantities', ['quantity']),
            listOrdersWithFields('list-quantities-and-customers', ['quantity', 'customer_id']),
          ],
        } as never,
        { env: { SOVRIUM_DB_QUERY_HEADER: 'on' } }
      )
      await createAuthenticatedAdmin()
      await executeQuery("INSERT INTO customers (name) VALUES ('Widget Corp')")
      await executeQuery('INSERT INTO orders (customer_id, quantity, unit_price) VALUES (1, 3, 10)')
      const records = await listedRecords(
        await request.post('/api/automations/list-orders/webhook', { data: {} })
      )
      expect(records).toHaveLength(1)
      const order = records[0] ?? {}
      expect(Number(order['line_total'])).toBe(30)
      expect(order['customer_name']).toBe('Widget Corp')
      expect(order).not.toHaveProperty('quantity')
    })

    await test.step('APP-AUTOMATION-ACTION-RECORD-LIST-020: a relationship field not named in fields costs no read of the records it links', async () => {
      await request.post('/api/automations/list-quantities/webhook', { data: {} })
      await request.post('/api/automations/list-quantities-and-customers/webhook', { data: {} })
      const quantities = await request.post('/api/automations/list-quantities/webhook', {
        data: {},
      })
      const withCustomers = await request.post(
        '/api/automations/list-quantities-and-customers/webhook',
        { data: {} }
      )
      for (const record of await listedRecords(quantities)) {
        expect(record).not.toHaveProperty('customer_id')
        expect(record['fields'] as ListedRecord).not.toHaveProperty('customer_id')
      }
      expect(await listedRecords(withCustomers)).toHaveLength(1)
      expect(statementsOf(quantities.headers())).toBeLessThan(statementsOf(withCustomers.headers()))
    })

    await test.step('Setup: reboot onto the planning board, where only admins read the owner', async () => {
      await emptyAppTables(executeQuery)
      await startServerWithSchema(
        {
          name: 'planning-board',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              ...planningTable,
              permissions: {
                read: 'authenticated',
                fields: [{ field: 'owner', read: ['admin'] }],
              },
            },
          ],
          automations: [
            listTasksAutomation('list-tasks'),
            {
              name: 'list-first-task',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'listTasks',
                  type: 'record',
                  operator: 'list',
                  props: { table: 'tasks', sort: [{ field: 'title', direction: 'asc' }], limit: 1 },
                },
                respondWithStepOutput({
                  ownerId: '{{steps.listTasks.records.0.owner}}',
                  name: '{{steps.listTasks.records.0.owner.name}}',
                }),
              ],
            },
            listTasksWithFields('list-titles', ['title']),
            listTasksWithFields('list-titles-and-owners', ['title', 'owner']),
            {
              name: 'my-board',
              trigger: { type: 'manual', label: 'My board', requiredRole: 'member' },
              actions: [
                { name: 'listTasks', type: 'record', operator: 'list', props: { table: 'tasks' } },
              ],
            },
          ],
        } as never,
        { env: { SOVRIUM_DB_QUERY_HEADER: 'on' } }
      )
    })

    const lena = await signUp({
      email: 'lena.moreau@planning.example',
      password: 'SecurePass123!',
      name: 'Léna Moreau',
    })
    const marc = await signUp({
      email: 'marc.dupuis@planning.example',
      password: 'SecurePass123!',
      name: 'Marc Dupuis',
    })
    await executeQuery(
      `INSERT INTO tasks (title, owner) VALUES ('Draft the Q4 budget', '${lena.user.id}'), ('Renew the office lease', '${marc.user.id}')`
    )

    await test.step('APP-AUTOMATION-ACTION-RECORD-LIST-015: a user field reads as the person and renders as its id', async () => {
      const listed = await listedRecords(
        await request.post('/api/automations/list-tasks/webhook', { data: {} })
      )
      expect(listed.map((record) => record['owner'])).toEqual([
        { id: lena.user.id, name: 'Léna Moreau', email: 'lena.moreau@planning.example' },
        { id: marc.user.id, name: 'Marc Dupuis', email: 'marc.dupuis@planning.example' },
      ])
      const first = await request.post('/api/automations/list-first-task/webhook', { data: {} })
      expect(((await first.json()) as { output: Record<string, string> }).output).toEqual({
        ownerId: lena.user.id,
        name: 'Léna Moreau',
      })
    })

    await test.step('APP-AUTOMATION-ACTION-RECORD-LIST-016: every owner of the set is read in one lookup', async () => {
      const one = await request.post('/api/automations/list-first-task/webhook', { data: {} })
      const all = await request.post('/api/automations/list-tasks/webhook', { data: {} })
      const oneQueries = one.headers()['x-sovrium-db-queries']
      const allQueries = all.headers()['x-sovrium-db-queries']
      expect(oneQueries).toBeDefined()
      expect(allQueries).toBeDefined()
      expect(Number(allQueries) - Number(oneQueries)).toBeLessThanOrEqual(1)
    })

    await test.step('APP-AUTOMATION-ACTION-RECORD-LIST-019: a user field not named in fields costs no lookup of the people it holds', async () => {
      await request.post('/api/automations/list-titles/webhook', { data: {} })
      await request.post('/api/automations/list-titles-and-owners/webhook', { data: {} })
      const titles = await request.post('/api/automations/list-titles/webhook', { data: {} })
      const withOwners = await request.post('/api/automations/list-titles-and-owners/webhook', {
        data: {},
      })
      const owned = await listedRecords(withOwners)
      expect(owned.map((record) => (record['owner'] as ExpandedUser | undefined)?.email)).toEqual([
        'lena.moreau@planning.example',
        'marc.dupuis@planning.example',
      ])
      for (const record of await listedRecords(titles)) {
        expect(record).not.toHaveProperty('owner')
        expect(record['fields'] as ListedRecord).not.toHaveProperty('owner')
      }
      expect(statementsOf(titles.headers())).toBeLessThan(statementsOf(withOwners.headers()))
    })

    await test.step('APP-AUTOMATION-ACTION-RECORD-LIST-017: a run by someone who may not read the field carries no person', async () => {
      await createAuthenticatedMember({ email: 'theo.member@planning.example' })
      const records = await listedRecords(
        await request.post('/api/automations/my-board/trigger', { data: {} })
      )
      expect(records).toHaveLength(2)
      expect(records[0]).not.toHaveProperty('owner')
      const body = JSON.stringify(records)
      expect(body).not.toContain(lena.user.id)
      expect(body).not.toContain('Léna Moreau')
    })

    await test.step('APP-AUTOMATION-ACTION-RECORD-LIST-018: a member who starts a run reads the listed owner with the address masked, while the run still mails the full address and an admin reads it whole', async () => {
      await emptyAppTables(executeQuery)
      await startServerWithSchema({
        name: 'planning-board',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [{ ...planningTable, permissions: { read: 'authenticated' } }],
        automations: [
          {
            name: 'brief-the-owner',
            trigger: { type: 'manual', label: 'Brief the owner', requiredRole: 'member' },
            actions: [
              {
                name: 'listTasks',
                type: 'record',
                operator: 'list',
                props: { table: 'tasks', sort: [{ field: 'title', direction: 'asc' }] },
              },
              {
                name: 'briefOwner',
                type: 'email',
                operator: 'send',
                props: {
                  to: '{{steps.listTasks.records.0.owner.email}}',
                  subject: 'Your task: {{steps.listTasks.records.0.title}}',
                  body: '<p>Hi {{steps.listTasks.records.0.owner.name}}, this one is yours.</p>',
                },
              },
            ],
          },
        ],
      })
      const ownerAddress = mailpit.email('owner')
      const owner = await signUp({
        email: ownerAddress,
        password: 'SecurePass123!',
        name: 'Léna Moreau',
      })
      await executeQuery(
        `INSERT INTO tasks (title, owner) VALUES ('Draft the Q4 budget', '${owner.user.id}')`
      )
      const maskedOwner: ExpandedUser = {
        id: owner.user.id,
        name: 'Léna Moreau',
        email: `${ownerAddress.slice(0, 1)}•••${ownerAddress.slice(ownerAddress.lastIndexOf('@'))}`,
      }

      await createAuthenticatedMember({ email: 'nina.member@planning.example' })
      const started = await request.post('/api/automations/brief-the-owner/trigger', { data: {} })
      expect(started.status()).toBe(200)
      const startedBody = (await started.json()) as {
        readonly id: string
        readonly output?: { readonly records?: readonly ListedRecord[] }
      }
      expect((startedBody.output?.records ?? []).map((record) => record['owner'])).toEqual([
        maskedOwner,
      ])
      expect(JSON.stringify(startedBody)).not.toContain(ownerAddress)

      const brief = await mailpit.waitForEmail((e) => e.To[0]?.Address === ownerAddress)
      expect(brief.Subject).toBe('Your task: Draft the Q4 budget')

      const memberBody = (await (
        await request.get(`/api/automations/runs/${startedBody.id}`)
      ).json()) as RunDetail
      const memberRecords = listStepRecords(memberBody)
      expect(memberRecords.map((record) => record['owner'])).toEqual([maskedOwner])
      expect(memberRecords.map((record) => (record['fields'] as ListedRecord)['owner'])).toEqual([
        maskedOwner,
      ])
      expect(JSON.stringify(memberBody)).not.toContain(ownerAddress)
      const memberRuns = (await (
        await request.get('/api/automations/brief-the-owner/runs')
      ).json()) as readonly RunDetail[]
      expect(JSON.stringify(memberRuns)).not.toContain(ownerAddress)

      await createAuthenticatedAdmin({ email: 'ines.admin@planning.example' })
      const adminBody = (await (
        await request.get(`/api/automations/runs/${startedBody.id}`)
      ).json()) as RunDetail
      expect(listStepRecords(adminBody).map((record) => record['owner'])).toEqual([
        { ...maskedOwner, email: ownerAddress },
      ])
    })

    await test.step("APP-AUTOMATION-ACTION-RECORD-LIST-027: a user field on each listed record carries the owner's saved language as get-session reads it, and none for an owner who saved none", async () => {
      await signOut()
      await startServerWithSchema(BILINGUAL_PLANNING_APP, { freshDatabase: true })
      const { user: lena } = await createAuthenticatedMember({
        email: 'lena.moreau@planning.example',
        name: 'Léna Moreau',
      })
      expect(
        (await request.post('/api/auth/update-user', { data: { language: 'fr' } })).status()
      ).toBe(200)
      await signOut()
      const { user: marc } = await createAuthenticatedMember({
        email: 'marc.dupuis@planning.example',
        name: 'Marc Dupuis',
      })
      await signOut()
      await createAuthenticatedAdmin()
      await executeQuery(
        `INSERT INTO tasks (title, owner) VALUES ('Draft the Q4 budget', '${lena.id}'), ('Renew the office lease', '${marc.id}')`
      )
      const response = await request.post('/api/automations/brief-owners/webhook', { data: {} })
      expect(response.status()).toBe(200)
      const output = ((await response.json()) as { output: Record<string, string> }).output
      expect({ ...output, secondLanguage: output['secondLanguage'] ?? '' }).toEqual({
        firstOwner: 'lena.moreau@planning.example',
        firstLanguage: 'fr-FR',
        secondOwner: 'marc.dupuis@planning.example',
        secondLanguage: '',
      })
    })

    await test.step('APP-AUTOMATION-ACTION-RECORD-LIST-029: a role change between two runs applies to the next run', async () => {
      await signOut()
      await startServerWithSchema(PAYROLL_PEEK_APP, { freshDatabase: true })
      await executeQuery(`INSERT INTO payroll (employee) VALUES ('Nora Haddad'), ('Paul Girard')`)
      const { user } = await createAuthenticatedMember({
        email: 'clara.vidal@payroll-desk.example',
        password: 'Payroll-Desk-2026!',
        name: 'Clara Vidal',
      })
      expect(await peekPayroll(request)).toEqual({ readable: false, rows: 0 })
      await promoteToAdmin(executeQuery, user.id)
      expect(await peekPayroll(request)).toEqual({ readable: true, rows: 2 })
    })

    await test.step('APP-AUTOMATION-ACTION-RECORD-LIST-028: twenty record calls from one code step cost between one and two statements each', async () => {
      await signOut()
      await startServerWithSchema(ORDER_DESK_APP, {
        freshDatabase: true,
        env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
      })
      await executeQuery(`INSERT INTO orders (status) VALUES ('received'), ('packed'), ('shipped')`)
      await createAuthenticatedMember({
        email: 'clara.vidal@order-desk.example',
        password: 'Order-Desk-2026!',
        name: 'Clara Vidal',
      })
      await request.get('/api/automations/orders-no-call/webhook')
      await request.get('/api/automations/orders-twenty-calls/webhook')
      const noCall = await request.get('/api/automations/orders-no-call/webhook')
      const twentyCalls = await request.get('/api/automations/orders-twenty-calls/webhook')
      expect(await twentyCalls.json()).toEqual({ calls: 20 })
      const extra = statementsOf(twentyCalls.headers()) - statementsOf(noCall.headers())
      expect(extra).toBeGreaterThanOrEqual(20)
      expect(extra).toBeLessThanOrEqual(40)
    })
  }
)

// ── An expanded user field carries the person's saved language (-027) ───────
//
// A step addressing the owner of a listed record in her own language reads
// `{{steps.x.records.0.owner.language}}`: the declared locale of the language
// the account saved, as `get-session` reads it, and nothing when it saved none.

/** A bilingual planning board whose automation addresses each listed task's owner. */
const BILINGUAL_PLANNING_APP = {
  name: 'planning-board',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
  },
  tables: [planningTable],
  automations: [
    {
      name: 'brief-owners',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'listTasks',
          type: 'record',
          operator: 'list',
          props: { table: 'tasks', sort: [{ field: 'title', direction: 'asc' }] },
        },
        respondWithStepOutput({
          firstOwner: '{{steps.listTasks.records.0.owner.email}}',
          firstLanguage: '{{steps.listTasks.records.0.owner.language}}',
          secondOwner: '{{steps.listTasks.records.1.owner.email}}',
          secondLanguage: '{{steps.listTasks.records.1.owner.language}}',
        }),
      ],
    },
  ],
} as const

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-LIST: the language of a user field', () => {
  test(
    "APP-AUTOMATION-ACTION-RECORD-LIST-027: a user field on each listed record carries the owner's saved language as get-session reads it, and none for an owner who saved none",
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      executeQuery,
      signOut,
    }) => {
      // GIVEN: a bilingual planning board, Léna having saved French as `fr` and
      // Marc no language, each owning one task
      await startServerWithSchema(BILINGUAL_PLANNING_APP)
      const { user: lena } = await createAuthenticatedMember({
        email: 'lena.moreau@planning.example',
        name: 'Léna Moreau',
      })
      expect(
        (await request.post('/api/auth/update-user', { data: { language: 'fr' } })).status()
      ).toBe(200)
      await signOut()
      const { user: marc } = await createAuthenticatedMember({
        email: 'marc.dupuis@planning.example',
        name: 'Marc Dupuis',
      })
      await signOut()
      await createAuthenticatedAdmin()
      await executeQuery(
        `INSERT INTO tasks (title, owner) VALUES ('Draft the Q4 budget', '${lena.id}'), ('Renew the office lease', '${marc.id}')`
      )

      // WHEN: the automation lists the tasks and addresses each owner
      const response = await request.post('/api/automations/brief-owners/webhook', { data: {} })

      // THEN: Léna's language reads `fr-FR`, the locale of the French she saved,
      // and Marc's renders empty, beside the emails that prove both owners expanded
      expect(response.status()).toBe(200)
      const output = ((await response.json()) as { output: Record<string, string> }).output
      // (a value that renders empty is left out of the step output)
      expect({ ...output, secondLanguage: output['secondLanguage'] ?? '' }).toEqual({
        firstOwner: 'lena.moreau@planning.example',
        firstLanguage: 'fr-FR',
        secondOwner: 'marc.dupuis@planning.example',
        secondLanguage: '',
      })
    }
  )
})

// ── One reading of the caller per run (-028, -029) ─────────────────────────

/** A webhook read model whose code step lists one order `calls` times. */
const listOrdersFromCode = (name: string, calls: number) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'GET' as const, auth: { type: 'session' as const } },
  actions: [
    {
      name: 'read',
      type: 'code' as const,
      operator: 'runTypescript' as const,
      props: {
        code: `async function execute(context) {
  const R = context.actions.record
  let calls = 0
  for (let i = 0; i < ${String(calls)}; i++) {
    await R.list({ table: 'orders', fields: ['status'], limit: 1 })
    calls++
  }
  return { calls }
}`,
      },
    },
    {
      name: 'answer',
      type: 'webhook' as const,
      operator: 'response' as const,
      props: { status: 200, body: { calls: '{{steps.read.calls}}' } },
    },
  ],
})

/** An order desk read by a page through two webhook read models: no call, and 20 calls. */
const ORDER_DESK_APP = {
  name: 'order-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [{ id: 1, name: 'status', type: 'single-line-text' as const }],
      permissions: { read: 'authenticated' as const },
    },
  ],
  automations: [
    listOrdersFromCode('orders-no-call', 0),
    listOrdersFromCode('orders-twenty-calls', 20),
  ],
}

/** A payroll table only an admin reads, peeked at by a member's webhook read model. */
const PAYROLL_PEEK_APP = {
  name: 'payroll-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'payroll',
      fields: [{ id: 1, name: 'employee', type: 'single-line-text' as const }],
      permissions: { read: ['admin'] },
    },
  ],
  automations: [
    {
      name: 'payroll-peek',
      trigger: {
        type: 'webhook' as const,
        method: 'GET' as const,
        auth: { type: 'session' as const },
      },
      actions: [
        {
          name: 'peek',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            code: `async function execute(context) {
  try {
    const answer = await context.actions.record.list({ table: 'payroll', fields: ['employee'] })
    return { readable: true, rows: answer.records.length }
  } catch (error) {
    return { readable: false, rows: 0 }
  }
}`,
          },
        },
        {
          name: 'answer',
          type: 'webhook' as const,
          operator: 'response' as const,
          props: {
            status: 200,
            body: { readable: '{{steps.peek.readable}}', rows: '{{steps.peek.rows}}' },
          },
        },
      ],
    },
  ],
}

/** What the payroll read model answered: whether the run could read the table. */
const peekPayroll = async (
  request: APIRequestContext
): Promise<{ readonly readable: boolean; readonly rows: number }> => {
  const response = await request.get('/api/automations/payroll-peek/webhook')
  expect(response.status(), await response.text()).toBe(200)
  return (await response.json()) as { readonly readable: boolean; readonly rows: number }
}

/** Promote an account to admin in the database, on either engine. */
const promoteToAdmin = async (
  executeQuery: (sql: string, params?: unknown[]) => Promise<unknown>,
  userId: string
): Promise<void> => {
  try {
    await executeQuery(`UPDATE auth.user SET role = 'admin' WHERE id = $1`, [userId])
  } catch {
    await executeQuery(`UPDATE auth_user SET role = 'admin' WHERE id = ?`, [userId])
  }
}

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-LIST: one reading of the caller per run', () => {
  test(
    'APP-AUTOMATION-ACTION-RECORD-LIST-028: a code step listing records 20 times in one webhook run costs between 1 and 2 statements per call beyond the run with no call',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: an order desk with three orders, read by a page through two
      // webhook read models: one that lists nothing, one that lists 20 times
      await startServerWithSchema(ORDER_DESK_APP, { env: { SOVRIUM_DB_QUERY_HEADER: 'on' } })
      await executeQuery(`INSERT INTO orders (status) VALUES ('received'), ('packed'), ('shipped')`)

      // AND: Clara, a member, signed in; each read model runs once to warm the process
      await createAuthenticatedMember({
        email: 'clara.vidal@order-desk.example',
        password: 'Order-Desk-2026!',
        name: 'Clara Vidal',
      })
      await request.get('/api/automations/orders-no-call/webhook')
      await request.get('/api/automations/orders-twenty-calls/webhook')

      // WHEN: each read model runs again
      const noCall = await request.get('/api/automations/orders-no-call/webhook')
      const twentyCalls = await request.get('/api/automations/orders-twenty-calls/webhook')

      // THEN: both answered, the second after 20 calls
      expect(noCall.status()).toBe(200)
      expect(await twentyCalls.json()).toEqual({ calls: 20 })

      // AND: the 20 calls cost at least one statement each (the count sees a
      // code step's calls) and at most two each (who Clara is was read once)
      const extra = statementsOf(twentyCalls.headers()) - statementsOf(noCall.headers())
      const measured = `no call: ${String(statementsOf(noCall.headers()))} statements, 20 calls: ${String(statementsOf(twentyCalls.headers()))}`
      expect(extra, measured).toBeGreaterThanOrEqual(20)
      expect(extra, measured).toBeLessThanOrEqual(40)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-LIST-029: a person whose role changes between two runs of a code step reads under her new role in the next run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: a payroll only admins read, and Clara, a member, signed in
      await startServerWithSchema(PAYROLL_PEEK_APP)
      await executeQuery(`INSERT INTO payroll (employee) VALUES ('Nora Haddad'), ('Paul Girard')`)
      const { user } = await createAuthenticatedMember({
        email: 'clara.vidal@payroll-desk.example',
        password: 'Payroll-Desk-2026!',
        name: 'Clara Vidal',
      })

      // WHEN: her read model peeks at the payroll
      // THEN: as a member, the run cannot read it
      expect(await peekPayroll(request)).toEqual({ readable: false, rows: 0 })

      // WHEN: she is made an admin, and the read model runs again
      await promoteToAdmin(executeQuery, user.id)

      // THEN: the next run reads under her new role
      expect(await peekPayroll(request)).toEqual({ readable: true, rows: 2 })
    }
  )
})
