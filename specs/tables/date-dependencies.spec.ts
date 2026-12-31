/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

type Fixtures = Parameters<Parameters<typeof test>[2]>[0]

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for date dependencies
 *
 * User story: docs/user-stories/as-developer/tables/date-dependencies.md
 *   (US-TABLES-DATE-DEPENDENCIES)
 * Decision: docs/user-stories/decisions.md (DEC-1517)
 *
 * `tables[].dateDependencies` moves the records that follow a record whose end
 * moved, in the same write.
 *
 * The launch plan (push mode, no gap; a task may start the day after its
 * predecessor ends):
 *   100 Design        12-01 .. 12-05
 *   101 Build         12-06 .. 12-10   after Design
 *   102 Test          12-11 .. 12-12   after Build
 *   103 Launch        12-20 .. 12-20   after Test (a week of slack)
 *   104 Vendor audit  12-06 .. 12-08   after Design, hidden from members
 *   106 Contract      12-01 .. 12-03
 *   105 Sign-off      12-04 .. 12-04   after Contract, signed off (its dates locked)
 *   107..109 Loop A, B, C in January, each after the one before, A after C
 *
 * The site phases (a many-to-many link, push mode), stored with Permit before
 * Drawings, though Permit waits on both:
 *   300 Survey    12-01 .. 12-05
 *   301 Permit    12-11 .. 12-12   after Survey and Drawings
 *   302 Drawings  12-06 .. 12-10   after Survey
 */

const launchPlan = <D>(dependencies: D) =>
  ({
    name: 'launch-plan',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'tasks',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text', required: true },
          { id: 2, name: 'starts_on', type: 'date' },
          { id: 3, name: 'ends_on', type: 'date' },
          {
            id: 4,
            name: 'blocked_by',
            type: 'relationship',
            relatedTable: 'tasks',
            relationType: 'many-to-one',
            displayField: 'title',
          },
          { id: 5, name: 'region', type: 'single-line-text' },
          { id: 6, name: 'status', type: 'single-select', options: ['planned', 'signed_off'] },
          { id: 7, name: 'due_at', type: 'datetime' },
          {
            id: 8,
            name: 'request_review',
            type: 'button',
            label: 'Request review',
            action: 'automation',
            automation: 'review-task',
          },
        ],
        permissions: { read: ['admin', 'member'], update: ['admin', 'member'] },
        rowLevelPermissions: {
          read: {
            when: { field: 'region', operator: 'neq', value: 'vendor' },
            exemptRoles: ['admin'],
          },
        },
        rules: [
          {
            name: 'signed-off-dates-fixed',
            kind: 'lock',
            when: { field: 'status', operator: 'eq', value: 'signed_off' },
            fields: ['starts_on', 'ends_on'],
          },
        ],
        dateDependencies: dependencies,
      },
      {
        id: 2,
        name: 'milestones',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text', required: true },
          { id: 2, name: 'starts_on', type: 'date' },
          { id: 3, name: 'ends_on', type: 'date' },
          {
            id: 4,
            name: 'after',
            type: 'relationship',
            relatedTable: 'milestones',
            relationType: 'many-to-one',
            displayField: 'title',
          },
        ],
        permissions: { read: ['admin', 'member'], update: ['admin', 'member'] },
        dateDependencies: {
          start: 'starts_on',
          end: 'ends_on',
          predecessors: 'after',
          mode: 'keep-gap',
          gap: 2,
        },
      },
      {
        id: 3,
        name: 'task_log',
        fields: [{ id: 1, name: 'entry', type: 'single-line-text' }],
      },
      {
        id: 4,
        name: 'phases',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text', required: true },
          { id: 2, name: 'starts_on', type: 'date' },
          { id: 3, name: 'ends_on', type: 'date' },
          {
            id: 4,
            name: 'waits_on',
            type: 'relationship',
            relatedTable: 'phases',
            relationType: 'many-to-many',
            displayField: 'title',
          },
        ],
        permissions: { read: ['admin', 'member'], update: ['admin', 'member'] },
        dateDependencies: { start: 'starts_on', end: 'ends_on', predecessors: 'waits_on' },
      },
    ],
    automations: [
      {
        name: 'log-task-updates',
        trigger: { type: 'record', table: 'tasks', events: ['update'] },
        actions: [
          {
            name: 'logUpdate',
            type: 'record',
            operator: 'create',
            props: { table: 'task_log', data: { entry: 'task {{trigger.data.record.id}}' } },
          },
        ],
      },
      {
        name: 'review-task',
        trigger: { type: 'manual', requiredRole: 'admin' },
        actions: [
          {
            name: 'signOff',
            type: 'approval',
            operator: 'request',
            props: {
              approvers: ['odile@launch.example'],
              message: 'Please review task {{trigger.data.input.recordId}}',
              record: { table: 'tasks', id: '{{trigger.data.input.recordId}}', lock: true },
            },
          },
        ],
      },
    ],
  }) as const

const pushDependencies = { start: 'starts_on', end: 'ends_on', predecessors: 'blocked_by' } as const

const seedPlan = [
  "INSERT INTO tasks (id, title, starts_on, ends_on, blocked_by, region, status) VALUES (100, 'Design', '2026-12-01', '2026-12-05', NULL, 'core', 'planned')",
  "INSERT INTO tasks (id, title, starts_on, ends_on, blocked_by, region, status) VALUES (101, 'Build', '2026-12-06', '2026-12-10', 100, 'core', 'planned')",
  "INSERT INTO tasks (id, title, starts_on, ends_on, blocked_by, region, status) VALUES (102, 'Test', '2026-12-11', '2026-12-12', 101, 'core', 'planned')",
  "INSERT INTO tasks (id, title, starts_on, ends_on, blocked_by, region, status) VALUES (103, 'Launch', '2026-12-20', '2026-12-20', 102, 'core', 'planned')",
  "INSERT INTO tasks (id, title, starts_on, ends_on, blocked_by, region, status) VALUES (104, 'Vendor audit', '2026-12-06', '2026-12-08', 100, 'vendor', 'planned')",
  "INSERT INTO tasks (id, title, starts_on, ends_on, blocked_by, region, status) VALUES (106, 'Contract', '2026-12-01', '2026-12-03', NULL, 'core', 'planned')",
  "INSERT INTO tasks (id, title, starts_on, ends_on, blocked_by, region, status) VALUES (105, 'Sign-off', '2026-12-04', '2026-12-04', 106, 'core', 'signed_off')",
  "INSERT INTO tasks (id, title, starts_on, ends_on, blocked_by, region, status) VALUES (107, 'Loop A', '2027-01-01', '2027-01-02', NULL, 'core', 'planned')",
  "INSERT INTO tasks (id, title, starts_on, ends_on, blocked_by, region, status) VALUES (108, 'Loop B', '2027-01-03', '2027-01-04', 107, 'core', 'planned')",
  "INSERT INTO tasks (id, title, starts_on, ends_on, blocked_by, region, status) VALUES (109, 'Loop C', '2027-01-05', '2027-01-06', 108, 'core', 'planned')",
  'UPDATE tasks SET blocked_by = 109 WHERE id = 107',
  "INSERT INTO milestones (id, title, starts_on, ends_on, after) VALUES (200, 'Kick-off', '2026-12-01', '2026-12-02', NULL), (201, 'Review', '2026-12-05', '2026-12-06', 200)",
]

/** Permit is stored before Drawings, so a planner walking stored rows meets it first. */
const seedPhases = [
  "INSERT INTO phases (id, title, starts_on, ends_on) VALUES (300, 'Survey', '2026-12-01', '2026-12-05'), (301, 'Permit', '2026-12-11', '2026-12-12'), (302, 'Drawings', '2026-12-06', '2026-12-10')",
  'INSERT INTO phases_phases (phase_id, related_phase_id) VALUES (301, 300), (301, 302), (302, 300)',
]

/** Photo shoots whose dependencies start on `created_at`, declared as a datetime. */
const shootSchedule = {
  name: 'shoot-schedule',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'shoots',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'created_at', type: 'datetime' },
        { id: 3, name: 'wraps_at', type: 'datetime' },
        {
          id: 4,
          name: 'after',
          type: 'relationship',
          relatedTable: 'shoots',
          relationType: 'many-to-one',
          displayField: 'title',
        },
      ],
      permissions: { read: ['admin', 'member'], update: ['admin', 'member'] },
      dateDependencies: { start: 'created_at', end: 'wraps_at', predecessors: 'after' },
    },
  ],
} as const

type Query = (sql: string) => Promise<{ rows: ReadonlyArray<Record<string, unknown>> }>

const seed = async (executeQuery: Query): Promise<void> => {
  for (const statement of seedPlan) await executeQuery(statement)
}

/** A stored day as `YYYY-MM-DD`, whichever way the driver hands it back. */
const day = (value: unknown): string =>
  value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10)

/** The days of each record of a table, keyed by title. */
const daysOf = async (executeQuery: Query, table = 'tasks'): Promise<Record<string, string>> =>
  Object.fromEntries(
    (await executeQuery(`SELECT title, starts_on, ends_on FROM ${table}`)).rows.map((row) => [
      String(row['title']),
      `${day(row['starts_on'])}..${day(row['ends_on'])}`,
    ])
  )

/** Move one record's end through the records API. */
const moveEnd = (request: APIRequestContext, table: string, id: number, endsOn: string) =>
  request.patch(`/api/tables/${table}/records/${id}`, { data: { fields: { ends_on: endsOn } } })

/** The photo shoots of {@link shootSchedule} with a start of their own beside `created_at`, their dependencies starting on `start`. */
const shootsStartingOn = (start: 'created_at' | 'begins_at') => {
  const [shoots] = shootSchedule.tables
  return {
    ...shootSchedule,
    tables: [
      {
        ...shoots,
        fields: [...shoots.fields, { id: 5, name: 'begins_at', type: 'datetime' }],
        dateDependencies: { ...shoots.dateDependencies, start },
      },
    ],
  } as const
}

/** APP-TABLES-DATE-DEPENDENCIES-011: dependencies starting on created_at are refused; starting on a date of the table's own, a move reaches the follower. Shared by the `@spec` test and its regression step. */
const expectCreatedAtStartToBeRefused = async ({
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedMember,
}: Pick<
  Fixtures,
  'request' | 'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedMember'
>): Promise<void> => {
  // GIVEN: photo shoots whose dependencies start on `created_at`, declared as
  // a datetime, and end on `wraps_at`
  // WHEN: the app starts
  // THEN: it is refused, naming the table, the field and what to write instead
  await expect(
    startServerWithSchema(shootsStartingOn('created_at'), { freshDatabase: true })
  ).rejects.toThrow(
    `The date dependencies of table 'shoots' write "created_at" of table 'shoots', a date Sovrium keeps for every record: the value is never written. Write a date field of your own instead.`
  )

  // WHEN (control): they start on `begins_at`, and Noor moves the location
  // scout's wrap two days later, past the studio day that follows it
  await startServerWithSchema(shootsStartingOn('begins_at'), { freshDatabase: true })
  await executeQuery([
    "INSERT INTO shoots (id, title, begins_at, wraps_at, after) VALUES (1, 'Location scout', '2026-11-02T09:00:00Z', '2026-11-02T17:00:00Z', NULL)",
    "INSERT INTO shoots (id, title, begins_at, wraps_at, after) VALUES (2, 'Studio day', '2026-11-03T09:00:00Z', '2026-11-03T17:00:00Z', 1)",
  ])
  await createAuthenticatedMember({ email: 'noor@shoots.example' })
  const moved = await request.patch('/api/tables/shoots/records/1', {
    data: { fields: { wraps_at: '2026-11-04T17:00:00Z' } },
  })

  // THEN: the studio day moved, and starts once the scout is wrapped
  expect(moved.status(), await moved.text()).toBe(200)
  const stored = await executeQuery('SELECT begins_at FROM shoots WHERE id = 2')
  expect(new Date(String(stored.rows[0]?.['begins_at'])).getTime()).toBeGreaterThanOrEqual(
    Date.parse('2026-11-04T17:00:00Z')
  )
}

test.describe('US-TABLES-DATE-DEPENDENCIES: Move the Records That Follow a Record Whose Dates Moved', () => {
  test(
    'APP-TABLES-DATE-DEPENDENCIES-001: when a task end moves past the start of the task that follows it, that task starts the day after and keeps its length',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Build, five days long, starting the day after Design ends
      await startServerWithSchema(launchPlan(pushDependencies))
      await seed(executeQuery)
      await createAuthenticatedMember({ email: 'yara@launch.example' })

      // WHEN: Yara moves Design's end three days later
      const response = await moveEnd(request, 'tasks', 100, '2026-12-08')

      // THEN: the write is accepted
      expect(response.status(), await response.text()).toBe(200)

      // AND: Build starts the day after the new end, still five days long
      expect((await daysOf(executeQuery))['Build']).toBe('2026-12-09..2026-12-13')
    }
  )

  test(
    "APP-TABLES-DATE-DEPENDENCIES-002: in push mode, a task that still starts after its predecessor's new end does not move, and a task never moves earlier",
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Launch, a week after Test ends
      await startServerWithSchema(launchPlan(pushDependencies))
      await seed(executeQuery)
      await createAuthenticatedMember({ email: 'yara@launch.example' })

      // WHEN: Yara moves Test's end three days later, still before Launch
      expect((await moveEnd(request, 'tasks', 102, '2026-12-15')).status()).toBe(200)

      // THEN: Launch, which still starts after it, does not move
      expect((await daysOf(executeQuery))['Launch']).toBe('2026-12-20..2026-12-20')

      // WHEN: she moves Design's end two days earlier
      expect((await moveEnd(request, 'tasks', 100, '2026-12-03')).status()).toBe(200)

      // THEN: Build is not pulled earlier
      expect((await daysOf(executeQuery))['Build']).toBe('2026-12-06..2026-12-10')
    }
  )

  test(
    'APP-TABLES-DATE-DEPENDENCIES-003: in keep-gap mode, a task moves by exactly as much as its predecessor end moved, earlier or later, and a gap of days is kept',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the Review milestone, two days of gap after the Kick-off
      await startServerWithSchema(launchPlan(pushDependencies))
      await seed(executeQuery)
      await createAuthenticatedMember({ email: 'yara@launch.example' })

      // WHEN: Yara moves the Kick-off's end two days later
      expect((await moveEnd(request, 'milestones', 200, '2026-12-04')).status()).toBe(200)

      // THEN: the Review moves two days later too, keeping its gap and its length
      expect((await daysOf(executeQuery, 'milestones'))['Review']).toBe('2026-12-07..2026-12-08')

      // WHEN: she moves the Kick-off's end three days earlier
      expect((await moveEnd(request, 'milestones', 200, '2026-12-01')).status()).toBe(200)

      // THEN: the Review moves three days earlier
      expect((await daysOf(executeQuery, 'milestones'))['Review']).toBe('2026-12-04..2026-12-05')
    }
  )

  test(
    'APP-TABLES-DATE-DEPENDENCIES-004: the moves cascade down a chain of tasks in the same write, and tasks that wait on each other in a loop are each moved once',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: Design, Build, Test and Launch in a chain, and three tasks in a loop
      await startServerWithSchema(launchPlan(pushDependencies))
      await seed(executeQuery)
      await createAuthenticatedAdmin({ email: 'odile@launch.example' })

      // WHEN: Odile moves Design's end nine days later
      expect((await moveEnd(request, 'tasks', 100, '2026-12-14')).status()).toBe(200)

      // THEN: Build, Test and Launch each move to start the day after the one before
      const chain = await daysOf(executeQuery)
      expect(chain['Build']).toBe('2026-12-15..2026-12-19')
      expect(chain['Test']).toBe('2026-12-20..2026-12-21')
      expect(chain['Launch']).toBe('2026-12-22..2026-12-22')

      // WHEN: she moves Loop A's end two days later
      expect((await moveEnd(request, 'tasks', 107, '2027-01-04')).status()).toBe(200)

      // THEN: Loop B and Loop C move once each, and Loop A keeps the dates she wrote
      const loop = await daysOf(executeQuery)
      expect(loop['Loop B']).toBe('2027-01-05..2027-01-06')
      expect(loop['Loop C']).toBe('2027-01-07..2027-01-08')
      expect(loop['Loop A']).toBe('2027-01-01..2027-01-04')
    }
  )

  test(
    'APP-TABLES-DATE-DEPENDENCIES-005: a move reaches a task the writer may not read, and the answer to her write shows only her own task',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the vendor audit, after Design, which members may not read
      await startServerWithSchema(launchPlan(pushDependencies))
      await seed(executeQuery)
      await createAuthenticatedMember({ email: 'yara@launch.example' })

      // WHEN: Yara moves Design's end three days later
      const response = await moveEnd(request, 'tasks', 100, '2026-12-08')

      // THEN: the answer is her own task, and names nothing of the audit
      expect(response.status(), await response.text()).toBe(200)
      const answer = await response.text()
      expect(answer).toContain('Design')
      expect(answer).not.toContain('Vendor audit')
      expect(answer).not.toContain('104')

      // AND: the audit moved to the day after Design's new end, keeping its length
      expect((await daysOf(executeQuery))['Vendor audit']).toBe('2026-12-09..2026-12-11')
    }
  )

  test(
    "APP-TABLES-DATE-DEPENDENCIES-006: a move a following task's record-state lock refuses refuses the whole write with the dependency sentence, and nothing moves",
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the Sign-off, signed off, whose dates are locked, after the Contract
      await startServerWithSchema(launchPlan(pushDependencies))
      await seed(executeQuery)
      await createAuthenticatedAdmin({ email: 'odile@launch.example' })

      // WHEN: Odile moves the Contract's end past the Sign-off's start
      const response = await moveEnd(request, 'tasks', 106, '2026-12-05')

      // THEN: the write is refused with the dependency sentence, naming neither task nor rule
      expect(response.status()).toBe(400)
      const answer = await response.text()
      expect(answer).toContain(
        'This change would move a dependent record that cannot be changed; nothing was saved'
      )
      expect(answer).not.toContain('Sign-off')
      expect(answer).not.toContain('signed-off-dates-fixed')

      // AND: neither the Contract nor the Sign-off moved
      const plan = await daysOf(executeQuery)
      expect(plan['Contract']).toBe('2026-12-01..2026-12-03')
      expect(plan['Sign-off']).toBe('2026-12-04..2026-12-04')
    }
  )

  test(
    'APP-TABLES-DATE-DEPENDENCIES-007: a record-updated automation runs once for each moved task, after the write is stored',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an automation logging every updated task
      await startServerWithSchema(launchPlan(pushDependencies))
      await seed(executeQuery)
      await createAuthenticatedAdmin({ email: 'odile@launch.example' })

      // WHEN: Odile moves Design's end three days later, which moves Build, Test and the audit
      expect((await moveEnd(request, 'tasks', 100, '2026-12-08')).status()).toBe(200)

      // THEN: one entry is logged for Design and one for each task it moved
      await expect
        .poll(async () =>
          (await executeQuery('SELECT entry FROM task_log ORDER BY entry')).rows.map((row) =>
            String(row['entry'])
          )
        )
        .toEqual(['task 100', 'task 101', 'task 102', 'task 104'])
    }
  )

  test(
    'APP-TABLES-DATE-DEPENDENCIES-008: a start that is not a date, a start and end of different kinds and predecessors that do not link the table to itself are each refused, naming the table',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a start that names the title
      // THEN: the config is refused
      await expect(
        startServerWithSchema(launchPlan({ ...pushDependencies, start: 'title' } as const))
      ).rejects.toThrow(
        /Table "tasks": dateDependencies.start names "title", which is not a date or datetime field of the table/
      )

      // WHEN: a date start and a datetime end
      // THEN: the config is refused
      await expect(
        startServerWithSchema(launchPlan({ ...pushDependencies, end: 'due_at' } as const))
      ).rejects.toThrow(
        /Table "tasks": dateDependencies.start and end must both be date fields or both be datetime fields/
      )

      // WHEN: predecessors that name the region
      // THEN: the config is refused
      await expect(
        startServerWithSchema(launchPlan({ ...pushDependencies, predecessors: 'region' } as const))
      ).rejects.toThrow(
        /Table "tasks": dateDependencies.predecessors names "region", which is not a link from the table to itself/
      )

      // AND (control): the plan as declared boots
      await startServerWithSchema(launchPlan(pushDependencies))
    }
  )

  test(
    'APP-TABLES-DATE-DEPENDENCIES-009: after a move, no record starts before the end of any of its predecessors, whatever order the records are stored in',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the Permit, which waits on both the Survey and the Drawings, and
      // the Drawings, which wait on the Survey; the Permit is stored first
      await startServerWithSchema(launchPlan(pushDependencies))
      for (const statement of seedPhases) await executeQuery(statement)
      await createAuthenticatedMember({ email: 'yara@launch.example' })

      // WHEN: Yara moves the Survey's end a week later
      const response = await moveEnd(request, 'phases', 300, '2026-12-12')
      expect(response.status(), await response.text()).toBe(200)

      // THEN: the Drawings start the day after the Survey's new end, keeping their length
      const phases = await daysOf(executeQuery, 'phases')
      expect(phases['Drawings']).toBe('2026-12-13..2026-12-17')

      // AND: the Permit starts the day after the Drawings end, not merely after the Survey
      expect(phases['Permit']).toBe('2026-12-18..2026-12-19')
    }
  )

  test(
    'APP-TABLES-DATE-DEPENDENCIES-010: a move refused by a following record she may not read, held by a waiting approval, refuses her write with the dependency sentence, and nothing moves',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the vendor audit, after Design, hidden from members, frozen by a
      // review Odile requested on it
      await startServerWithSchema(launchPlan(pushDependencies))
      await seed(executeQuery)
      await createAuthenticatedAdmin({ email: 'odile@launch.example' })
      const pressed = await request.post('/api/tables/tasks/records/104/buttons/request_review')
      expect(pressed.status(), await pressed.text()).toBe(200)
      await expect
        .poll(async () =>
          Number(
            (
              await executeQuery(
                "SELECT COUNT(*) AS n FROM system.automation_approval_requests WHERE status = 'pending' AND record_lock = true"
              )
            ).rows[0]?.['n']
          )
        )
        .toBe(1)

      // WHEN: Yara, a member, moves Design's end, which would move the audit
      await createAuthenticatedMember({ email: 'yara@launch.example' })
      const response = await moveEnd(request, 'tasks', 100, '2026-12-08')

      // THEN: her write is refused with the dependency sentence, as any refused move is
      expect(response.status()).toBe(400)
      const answer = await response.text()
      expect(answer).toContain(
        'This change would move a dependent record that cannot be changed; nothing was saved'
      )

      // AND: the answer says nothing of the approval holding a record she cannot read
      expect(answer.toLowerCase()).not.toContain('approval')
      expect(answer).not.toContain('Vendor audit')

      // AND: nothing moved, Design included
      const plan = await daysOf(executeQuery)
      expect(plan['Design']).toBe('2026-12-01..2026-12-05')
      expect(plan['Build']).toBe('2026-12-06..2026-12-10')
      expect(plan['Vendor audit']).toBe('2026-12-06..2026-12-08')
    }
  )

  test(
    "APP-TABLES-DATE-DEPENDENCIES-011: date dependencies whose start is created_at declared as a datetime are refused at start, naming the table, the field and to write a date field of the author's own; starting on such a field, the records that follow move",
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: photo shoots whose dependencies start on `created_at`, declared
      // as a datetime, and end on `wraps_at`
      // WHEN: the app starts
      // THEN: it is refused, naming the table, the field and what to write instead
      // WHEN (control): they start on `begins_at`, and Noor moves the scout's
      // wrap two days later, past the studio day that follows it
      // THEN: the studio day moved, and starts once the scout is wrapped
      await expectCreatedAtStartToBeRefused({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
      })
    }
  )

  test(
    'APP-TABLES-DATE-DEPENDENCIES-REGRESSION:a team moves a task and its plan follows it, on records its members may not all see',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // Four boots: three refused configs, then the plan that serves every other step
      await test.step('APP-TABLES-DATE-DEPENDENCIES-008: the three shapes a dependency cannot take are refused', async () => {
        await expect(
          startServerWithSchema(launchPlan({ ...pushDependencies, start: 'title' } as const))
        ).rejects.toThrow(/dateDependencies.start names "title"/)
        await expect(
          startServerWithSchema(launchPlan({ ...pushDependencies, end: 'due_at' } as const))
        ).rejects.toThrow(/must both be date fields or both be datetime fields/)
        await expect(
          startServerWithSchema(
            launchPlan({ ...pushDependencies, predecessors: 'region' } as const)
          )
        ).rejects.toThrow(/is not a link from the table to itself/)
      })

      await startServerWithSchema(launchPlan(pushDependencies))
      await seed(executeQuery)
      await createAuthenticatedMember({ email: 'yara@launch.example' })

      await test.step('APP-TABLES-DATE-DEPENDENCIES-009: a phase waiting on two others starts after the later one, whatever the storage order', async () => {
        for (const statement of seedPhases) await executeQuery(statement)
        expect((await moveEnd(request, 'phases', 300, '2026-12-12')).status()).toBe(200)
        const phases = await daysOf(executeQuery, 'phases')
        expect(phases['Drawings']).toBe('2026-12-13..2026-12-17')
        expect(phases['Permit']).toBe('2026-12-18..2026-12-19')
      })

      await test.step('APP-TABLES-DATE-DEPENDENCIES-002: a task with slack and a task never pulled earlier stay put', async () => {
        expect((await moveEnd(request, 'tasks', 102, '2026-12-15')).status()).toBe(200)
        expect((await daysOf(executeQuery))['Launch']).toBe('2026-12-20..2026-12-20')
        expect((await moveEnd(request, 'tasks', 100, '2026-12-03')).status()).toBe(200)
        expect((await daysOf(executeQuery))['Build']).toBe('2026-12-06..2026-12-10')
      })

      await test.step('APP-TABLES-DATE-DEPENDENCIES-001: the following task starts the day after, keeping its length', async () => {
        expect((await moveEnd(request, 'tasks', 100, '2026-12-08')).status()).toBe(200)
        expect((await daysOf(executeQuery))['Build']).toBe('2026-12-09..2026-12-13')
      })

      await test.step('APP-TABLES-DATE-DEPENDENCIES-005: the hidden audit moved, and her answer never named it', async () => {
        expect((await daysOf(executeQuery))['Vendor audit']).toBe('2026-12-09..2026-12-11')
        const answer = await (await moveEnd(request, 'tasks', 100, '2026-12-08')).text()
        expect(answer).not.toContain('Vendor audit')
      })

      await test.step('APP-TABLES-DATE-DEPENDENCIES-003: keep-gap moves a milestone both ways', async () => {
        expect((await moveEnd(request, 'milestones', 200, '2026-12-04')).status()).toBe(200)
        expect((await daysOf(executeQuery, 'milestones'))['Review']).toBe('2026-12-07..2026-12-08')
        expect((await moveEnd(request, 'milestones', 200, '2026-12-01')).status()).toBe(200)
        expect((await daysOf(executeQuery, 'milestones'))['Review']).toBe('2026-12-04..2026-12-05')
      })

      await createAuthenticatedAdmin({ email: 'odile@launch.example' })

      await test.step('APP-TABLES-DATE-DEPENDENCIES-007: each moved task starts its automation', async () => {
        await executeQuery('DELETE FROM task_log')
        expect((await moveEnd(request, 'tasks', 100, '2026-12-14')).status()).toBe(200)
        await expect
          .poll(async () =>
            (await executeQuery('SELECT entry FROM task_log ORDER BY entry')).rows.map((row) =>
              String(row['entry'])
            )
          )
          .toContain('task 103')
      })

      await test.step('APP-TABLES-DATE-DEPENDENCIES-004: the chain cascades and a loop moves each task once', async () => {
        const chain = await daysOf(executeQuery)
        expect(chain['Build']).toBe('2026-12-15..2026-12-19')
        expect(chain['Test']).toBe('2026-12-20..2026-12-24')
        expect(chain['Launch']).toBe('2026-12-25..2026-12-25')
        expect((await moveEnd(request, 'tasks', 107, '2027-01-04')).status()).toBe(200)
        const loop = await daysOf(executeQuery)
        expect(loop['Loop C']).toBe('2027-01-07..2027-01-08')
        expect(loop['Loop A']).toBe('2027-01-01..2027-01-04')
      })

      await test.step('APP-TABLES-DATE-DEPENDENCIES-006: a locked follower refuses the whole write', async () => {
        const response = await moveEnd(request, 'tasks', 106, '2026-12-05')
        expect(response.status()).toBe(400)
        expect((await daysOf(executeQuery))['Contract']).toBe('2026-12-01..2026-12-03')
      })

      await test.step('APP-TABLES-DATE-DEPENDENCIES-010: an approval holding a hidden follower refuses with the same sentence, naming nothing', async () => {
        const pressed = await request.post('/api/tables/tasks/records/104/buttons/request_review')
        expect(pressed.status(), await pressed.text()).toBe(200)
        await expect
          .poll(async () =>
            Number(
              (
                await executeQuery(
                  "SELECT COUNT(*) AS n FROM system.automation_approval_requests WHERE status = 'pending' AND record_lock = true"
                )
              ).rows[0]?.['n']
            )
          )
          .toBe(1)
        await createAuthenticatedMember({ email: 'zoe@launch.example' })
        const response = await moveEnd(request, 'tasks', 100, '2026-12-20')
        expect(response.status()).toBe(400)
        const answer = await response.text()
        expect(answer).toContain(
          'This change would move a dependent record that cannot be changed; nothing was saved'
        )
        expect(answer.toLowerCase()).not.toContain('approval')
        expect(answer).not.toContain('Vendor audit')
        const plan = await daysOf(executeQuery)
        expect(plan['Design']).toBe('2026-12-01..2026-12-14')
        expect(plan['Vendor audit']).toBe('2026-12-15..2026-12-17')
      })

      await test.step('APP-TABLES-DATE-DEPENDENCIES-011: dependencies starting on created_at are refused; starting on a date of the table, the follower moves', async () => {
        await expectCreatedAtStartToBeRefused({
          request,
          startServerWithSchema,
          executeQuery,
          createAuthenticatedMember,
        })
      })
    }
  )
})
