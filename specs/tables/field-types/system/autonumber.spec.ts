/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for Autonumber Field
 *
 * Source: src/domain/models/app/table/field-types/autonumber-field.ts
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (11 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

/**
 * A project board whose tasks carry an engine-assigned `number`, a link to
 * their project, and a `reference` formula that composes the human-facing id
 * (`TASK-0001`) from that number: the prefix lives in a formula, never in an
 * option of the autonumber.
 */
const taskBoardApp = {
  name: 'project-board',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'projects',
      permissions: { read: 'all', create: 'all' },
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
    },
    {
      id: 2,
      name: 'tasks',
      permissions: { read: 'all', create: 'all', update: 'all' },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'number', type: 'autonumber' as const },
        {
          id: 3,
          name: 'project',
          type: 'relationship' as const,
          relatedTable: 'projects',
          relationType: 'many-to-one' as const,
          displayField: 'name',
        },
        {
          id: 4,
          name: 'reference',
          type: 'formula' as const,
          formula: "'TASK-' || LPAD(CAST(number AS TEXT), 4, '0')",
          resultType: 'string',
        },
      ],
    },
  ],
} as const

/**
 * A bike workshop whose two tables each carry an autonumber beside a computed
 * field: a repair has a `ticket` and copies its bike's model, a bike has a `tag`
 * and counts its repairs. A computed field makes the engine store a table behind
 * a view, so a create reaches the numbered column through that view.
 * `addedFields` are text fields a later version of the config gives a repair.
 */
const bikeWorkshopApp = (addedFields: readonly string[] = []) => ({
  name: 'bike-workshop',
  tables: [
    {
      id: 1,
      name: 'bikes',
      fields: [
        { id: 1, name: 'model', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'tag', type: 'autonumber' as const },
        {
          id: 3,
          name: 'repairs',
          type: 'relationship' as const,
          relatedTable: 'repairs',
          relationType: 'one-to-many' as const,
          foreignKey: 'bike',
        },
        { id: 4, name: 'repair_count', type: 'count' as const, relationshipField: 'repairs' },
      ],
      permissions: { read: 'all', create: 'all' } as const,
    },
    {
      id: 2,
      name: 'repairs',
      fields: [
        { id: 1, name: 'work', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'ticket', type: 'autonumber' as const },
        {
          id: 3,
          name: 'bike',
          type: 'relationship' as const,
          relatedTable: 'bikes',
          relationType: 'many-to-one' as const,
        },
        {
          id: 4,
          name: 'bike_model',
          type: 'lookup' as const,
          relationshipField: 'bike',
          relatedField: 'model',
        },
        ...addedFields.map((name, index) => ({
          id: 5 + index,
          name,
          type: 'single-line-text' as const,
        })),
      ],
      permissions: { read: 'all', create: 'all' } as const,
    },
  ],
})

/**
 * A deployment log whose `revision` autonumber is not marked required, numbered
 * through the records API and an automation. The project board's and the bike
 * workshop's tables ride beside it, so one boot per engine serves the
 * prefixed-reference step and the numbered tables behind a view too.
 * `addedFields` are those a later version of the config gives a repair.
 */
const releaseDesk = (addedFields: readonly string[] = []) => ({
  name: 'release-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'deployments',
      permissions: { read: 'all' as const, create: 'all' as const },
      fields: [
        { id: 1, name: 'app_slug', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'revision', type: 'autonumber' as const },
      ],
    },
    ...taskBoardApp.tables.map((table) => ({ ...table, id: table.id + 1 })),
    ...bikeWorkshopApp(addedFields).tables.map((table) => ({ ...table, id: table.id + 3 })),
  ],
  automations: [
    {
      name: 'record-deployment',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'createDeployment',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'deployments',
            data: { app_slug: '{{trigger.data.body.app}}' },
          },
        },
      ],
    },
  ],
})

/** The insert function an earlier version gave the `repairs` view: the ticket is written as given. */
const olderRepairsInsertFunction = `CREATE OR REPLACE FUNCTION repairs_instead_of_insert() RETURNS TRIGGER AS $f$
BEGIN
  INSERT INTO repairs_base (work, ticket, bike) VALUES (NEW.work, NEW.ticket, NEW.bike)
  RETURNING id INTO NEW.id;
  PERFORM set_config('sovrium.inserted_id', NEW.id::text, true);
  RETURN NEW;
END;
$f$ LANGUAGE plpgsql`

/** Creates a record through the records API, naming no number, and returns the number it got. */
async function createAndReadNumber(
  request: APIRequestContext,
  target: { readonly table: string; readonly number: string; readonly label: string },
  fields: Readonly<Record<string, unknown>>
): Promise<unknown> {
  const created = await request.post(`/api/tables/${target.table}/records`, { data: { fields } })
  expect(created.status(), `${target.label}: ${await created.text()}`).toBe(201)
  return (await created.json()).fields[target.number]
}

/**
 * Against a booted app holding the `projects` and `tasks` tables of
 * `taskBoardApp`, with a signed-in user: two tasks created through the records
 * API read TASK-0001 then TASK-0002, and the reference cannot be written by a
 * create or an update.
 */
async function expectPrefixedTaskReferences(
  request: APIRequestContext,
  dialect: 'sqlite' | 'postgres'
): Promise<void> {
  // GIVEN: one project
  const project = await request.post('/api/tables/projects/records', {
    data: { fields: { name: 'Spring launch' } },
  })
  expect(project.status(), `${dialect}: project create`).toBe(201)
  const projectId = (await project.json()).id

  // WHEN: two tasks are created through the records API, each linked to
  // the project and naming neither the number nor the reference
  const first = await request.post('/api/tables/tasks/records', {
    data: { fields: { title: 'Draft the press release', project: projectId } },
  })
  const second = await request.post('/api/tables/tasks/records', {
    data: { fields: { title: 'Book the venue', project: projectId } },
  })

  // THEN: both creates succeed on a table holding an autonumber, a
  // relationship and the formula
  expect(first.status(), `${dialect}: first create ${await first.text()}`).toBe(201)
  expect(second.status(), `${dialect}: second create ${await second.text()}`).toBe(201)

  // AND: the first reads TASK-0001, the next TASK-0002
  const firstTask = await first.json()
  const secondTask = await second.json()
  expect(firstTask.fields.reference, `${dialect}: first reference`).toBe('TASK-0001')
  expect(secondTask.fields.reference, `${dialect}: second reference`).toBe('TASK-0002')

  // AND: a read of the record answers the same reference
  const read = await request.get(`/api/tables/tasks/records/${firstTask.id}`)
  expect(read.status(), `${dialect}: read`).toBe(200)
  expect((await read.json()).fields.reference, `${dialect}: read reference`).toBe('TASK-0001')

  // WHEN: a create names the reference
  const forgedCreate = await request.post('/api/tables/tasks/records', {
    data: { fields: { title: 'Print the posters', reference: 'TASK-9999' } },
  })

  // THEN: it is refused as a read-only field
  expect(forgedCreate.status(), `${dialect}: forged create`).toBe(400)
  const createError = await forgedCreate.json()
  expect(createError.field, `${dialect}: forged create field`).toBe('reference')
  expect(createError.message).toBe("Cannot write to readonly field 'reference'")

  // WHEN: an update names the reference
  const forgedUpdate = await request.patch(`/api/tables/tasks/records/${firstTask.id}`, {
    data: { fields: { reference: 'TASK-9999' } },
  })

  // THEN: it is refused the same way, and the stored references are
  // unchanged, with no third task written
  expect(forgedUpdate.status(), `${dialect}: forged update`).toBe(400)
  expect((await forgedUpdate.json()).field, `${dialect}: forged update field`).toBe('reference')
  const list = await request.get('/api/tables/tasks/records')
  expect(list.status(), `${dialect}: list`).toBe(200)
  const references = (
    (await list.json()) as { records: { fields: { reference: string } }[] }
  ).records
    .map((task) => task.fields.reference)
    .sort()
  expect(references, `${dialect}: references after the refusals`).toEqual([
    'TASK-0001',
    'TASK-0002',
  ])
}

test.describe('US-TABLES-FIELD-TYPES-SYSTEM-AUTONUMBER: Autonumber Field', () => {
  test(
    'APP-TABLES-FIELD-TYPES-AUTONUMBER-001: should create PostgreSQL SERIAL column for auto-incrementing numbers',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'invoice_number', type: 'autonumber' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type, column_default FROM information_schema.columns WHERE table_name='invoices' AND column_name='invoice_number'"
      )
      // THEN: assertion
      expect(columnInfo.data_type).toBe('integer')
      // THEN: assertion
      expect(columnInfo.column_default).toMatch(/nextval/)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-AUTONUMBER-002: should automatically increment value for each new record',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'orders',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'order_number', type: 'autonumber' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // GIVEN: table configuration
      await executeQuery(['INSERT INTO orders (id) VALUES (DEFAULT), (DEFAULT), (DEFAULT)'])

      // WHEN: querying the database
      const results = await executeQuery('SELECT order_number FROM orders ORDER BY id')
      // THEN: assertion
      expect(results.rows[0].order_number).toBeLessThan(results.rows[1].order_number)
      // THEN: assertion
      expect(results.rows[1].order_number).toBeLessThan(results.rows[2].order_number)
      // THEN: assertion
      expect(results.rows[2].order_number - results.rows[0].order_number).toBe(2)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-AUTONUMBER-003: should be immutable after creation (no manual updates)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'tickets',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'ticket_number', type: 'autonumber' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // GIVEN: a row whose autonumber value was assigned on insert
      const insert = await executeQuery(
        'INSERT INTO tickets (id) VALUES (DEFAULT) RETURNING id, ticket_number'
      )
      const original = insert.ticket_number
      expect(original).not.toBe(999)

      // WHEN: attempting to overwrite the autonumber value
      // (the immutability guard is a BEFORE UPDATE trigger that silently
      // reverts NEW.<field> to OLD.<field> — it does NOT raise, so this
      // statement succeeds and must be checked by re-reading the row)
      await executeQuery(`UPDATE tickets SET ticket_number = 999 WHERE id = ${insert.id}`)

      // THEN: the stored value is unchanged — the write was reverted
      const check = await executeQuery(`SELECT ticket_number FROM tickets WHERE id = ${insert.id}`)
      expect(check.ticket_number).toBe(original)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-AUTONUMBER-004: should always be NOT NULL (automatically generated)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'records',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'record_number', type: 'autonumber' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      const notNullCheck = await executeQuery(
        "SELECT is_nullable FROM information_schema.columns WHERE table_name='records' AND column_name='record_number'"
      )
      // THEN: assertion
      expect(notNullCheck.is_nullable).toBe('NO')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-AUTONUMBER-005: should create unique index automatically for autonumber field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'items',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'item_number', type: 'autonumber' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: querying the database for the generated index
      // (a bare `CREATE UNIQUE INDEX` produces NO table constraint, so
      // information_schema.table_constraints is the wrong catalog here —
      // pg_index.indisunique is what actually records uniqueness)
      const uniqueIndex = await executeQuery(
        `SELECT i.relname AS indexname, ix.indisunique
         FROM pg_class t
         JOIN pg_index ix ON ix.indrelid = t.oid
         JOIN pg_class i ON i.oid = ix.indexrelid
         WHERE t.relname = 'items' AND i.relname = 'idx_items_item_number_unique'`
      )

      // THEN: a unique index exists on the autonumber column
      expect(uniqueIndex.rows).toHaveLength(1)
      expect(uniqueIndex.indisunique).toBe(true)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-AUTONUMBER-006: the records API assigns the next number to an autonumber field that is not marked required, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a deployments table whose `revision` is an autonumber WITHOUT
      // `required` — the shape a config author writes, since the engine
      // assigns the value and nothing asks the author to supply it
      const app = {
        name: 'release-desk',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
        tables: [
          {
            id: 1,
            name: 'deployments',
            permissions: { read: 'all', create: 'all' },
            fields: [
              { id: 1, name: 'app_slug', type: 'single-line-text' as const, required: true },
              { id: 2, name: 'revision', type: 'autonumber' as const },
            ],
          },
        ],
      } as const

      for (const dialect of ['sqlite', 'postgres'] as const) {
        await startServerWithSchema(app, { databaseEngine: dialect, freshDatabase: true })
        await createAuthenticatedUser({ email: `release-${dialect}@acme.example` })

        // WHEN: two deployments are recorded without naming a revision
        const first = await request.post('/api/tables/1/records', {
          data: { fields: { app_slug: 'billing-portal' } },
        })
        const second = await request.post('/api/tables/1/records', {
          data: { fields: { app_slug: 'billing-portal' } },
        })

        // THEN: both inserts succeed and the engine numbers them 1 then 2
        expect(first.status(), `${dialect}: first insert`).toBe(201)
        expect(second.status(), `${dialect}: second insert`).toBe(201)
        expect((await first.json()).fields.revision, `${dialect}: first revision`).toBe(1)
        expect((await second.json()).fields.revision, `${dialect}: second revision`).toBe(2)

        // THEN: the stored rows carry the same numbers
        const rows = await executeQuery('SELECT revision FROM deployments ORDER BY id')
        expect(
          rows.rows.map((r: { revision: number }) => Number(r.revision)),
          `${dialect}: stored revisions`
        ).toEqual([1, 2])
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-AUTONUMBER-007: a record create action assigns the next number to an autonumber field that is not marked required, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: an automation that records a deployment when its webhook is
      // called, into a table whose `revision` autonumber is not `required`
      const app = {
        name: 'release-desk',
        tables: [
          {
            id: 1,
            name: 'deployments',
            fields: [
              { id: 1, name: 'app_slug', type: 'single-line-text' as const, required: true },
              { id: 2, name: 'revision', type: 'autonumber' as const },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        automations: [
          {
            name: 'record-deployment',
            trigger: { type: 'webhook' as const, method: 'POST' as const },
            actions: [
              {
                name: 'createDeployment',
                type: 'record' as const,
                operator: 'create' as const,
                props: {
                  table: 'deployments',
                  data: { app_slug: '{{trigger.data.body.app}}' },
                },
              },
            ],
          },
        ],
      } as const

      for (const dialect of ['sqlite', 'postgres'] as const) {
        await startServerWithSchema(app, { databaseEngine: dialect, freshDatabase: true })

        // WHEN: the automation runs twice
        const first = await request.post('/api/automations/record-deployment/webhook', {
          data: { app: 'billing-portal' },
        })
        const second = await request.post('/api/automations/record-deployment/webhook', {
          data: { app: 'billing-portal' },
        })

        // THEN: both runs succeed and each row received the next revision
        expect(first.status(), `${dialect}: first run`).toBe(200)
        expect(second.status(), `${dialect}: second run`).toBe(200)
        const rows = await executeQuery('SELECT app_slug, revision FROM deployments ORDER BY id')
        expect(
          rows.rows.map((r: { app_slug: string; revision: number }) => [
            r.app_slug,
            Number(r.revision),
          ]),
          `${dialect}: stored deployments`
        ).toEqual([
          ['billing-portal', 1],
          ['billing-portal', 2],
        ])
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-AUTONUMBER-008: a formula over an autonumber reads as a prefixed, zero-padded reference, cannot be written, and a table holding it beside a relationship accepts a create, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: the project board on this engine, with a signed-in planner
        await startServerWithSchema(taskBoardApp, { databaseEngine: dialect, freshDatabase: true })
        await createAuthenticatedUser({ email: `planner-${dialect}@studio.example` })

        // WHEN: two tasks are created, then the reference is written
        // THEN: the references read TASK-0001 and TASK-0002, and the writes are refused
        await expectPrefixedTaskReferences(request, dialect)
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-AUTONUMBER-009: the records API numbers the records of a table that also has a computed field 1, 2, 3, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: the bike workshop, its two numbered tables behind a view
        await startServerWithSchema(bikeWorkshopApp(), {
          databaseEngine: dialect,
          freshDatabase: true,
        })
        const bikes = { table: 'bikes', number: 'tag', label: `${dialect}: a bike` }
        const repairs = { table: 'repairs', number: 'ticket', label: `${dialect}: a repair` }

        // WHEN: two bikes and three repairs are recorded without naming a number
        const tags = [
          await createAndReadNumber(request, bikes, { model: 'Gazelle Medeo' }),
          await createAndReadNumber(request, bikes, { model: 'Kona Dew' }),
        ]
        const tickets = [
          await createAndReadNumber(request, repairs, { work: 'Brake pads', bike: 1 }),
          await createAndReadNumber(request, repairs, { work: 'New chain', bike: 1 }),
          await createAndReadNumber(request, repairs, { work: 'True the wheel', bike: 2 }),
        ]

        // THEN: each table counts its own records, in the order they came
        expect(tags, `${dialect}: tags`).toEqual([1, 2])
        expect(tickets, `${dialect}: tickets`).toEqual([1, 2, 3])

        // AND: the stored rows carry the numbers, beside the computed values
        const stored = await executeQuery('SELECT ticket, bike_model FROM repairs ORDER BY id')
        expect(
          stored.rows.map((row) => [Number(row.ticket), row.bike_model]),
          `${dialect}: stored repairs`
        ).toEqual([
          [1, 'Gazelle Medeo'],
          [2, 'Gazelle Medeo'],
          [3, 'Kona Dew'],
        ])
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-AUTONUMBER-010: records created after the config of such a table changed are still numbered, and the numbers go on from one version to the next, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        const repairs = { table: 'repairs', number: 'ticket', label: `${dialect}: a repair` }

        // GIVEN: a running workshop whose repairs then gain a text field
        await startServerWithSchema(bikeWorkshopApp(), {
          databaseEngine: dialect,
          freshDatabase: true,
        })
        await startServerWithSchema(bikeWorkshopApp(['mechanic']), { databaseEngine: dialect })

        // WHEN: two repairs are recorded without naming a ticket
        const tickets = [
          await createAndReadNumber(request, repairs, { work: 'Brake pads', mechanic: 'Noor' }),
          await createAndReadNumber(request, repairs, { work: 'New chain', mechanic: 'Elias' }),
        ]

        // THEN: they are numbered 1 then 2
        expect(tickets, `${dialect}: tickets after the first change`).toEqual([1, 2])

        // WHEN: the config changes once more, and a repair is recorded
        await startServerWithSchema(bikeWorkshopApp(['mechanic', 'shelf']), {
          databaseEngine: dialect,
        })
        const next = await createAndReadNumber(request, repairs, { work: 'Bleed the brakes' })

        // THEN: its number follows the last one
        expect(next, `${dialect}: ticket after the second change`).toBe(3)
      }
    }
  )

  // The start finds an insert function that is not the one it generates and runs
  // the full migration, which writes the current one. PostgreSQL only: on SQLite there is no such
  // function to replace.
  test(
    'APP-TABLES-FIELD-TYPES-AUTONUMBER-011: a PostgreSQL database an earlier version built numbers the records of such a table from its next start, with the config unchanged',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the workshop as an earlier version left it, its view writing the
      // ticket from the row it is given
      await startServerWithSchema(bikeWorkshopApp(), {
        databaseEngine: 'postgres',
        freshDatabase: true,
      })
      await executeQuery([olderRepairsInsertFunction])
      // AND: positive control that the older function is in place
      await expect(
        executeQuery("INSERT INTO repairs (work) VALUES ('Brake pads')")
      ).rejects.toThrow(/null value in column "ticket"/)

      // WHEN: this version starts over it, the config unchanged, and two repairs
      // are recorded without naming a ticket
      await startServerWithSchema(bikeWorkshopApp(), { databaseEngine: 'postgres' })
      const repairs = { table: 'repairs', number: 'ticket', label: 'a repair after the start' }
      const tickets = [
        await createAndReadNumber(request, repairs, { work: 'Brake pads' }),
        await createAndReadNumber(request, repairs, { work: 'New chain' }),
      ]

      // THEN: they are accepted and numbered
      expect(tickets).toEqual([1, 2])
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-AUTONUMBER-REGRESSION: user can complete full autonumber-field workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // Setup: Start server with autonumber field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 6,
            name: 'data',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'auto_field', type: 'autonumber' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      await test.step('APP-TABLES-FIELD-TYPES-AUTONUMBER-001: Creates PostgreSQL SERIAL column for auto-incrementing numbers', async () => {
        // WHEN: querying column info
        const columnInfo = await executeQuery(
          "SELECT column_name, data_type, column_default FROM information_schema.columns WHERE table_name='data' AND column_name='auto_field'"
        )

        // THEN: column is integer with nextval sequence
        expect(columnInfo.data_type).toBe('integer')
        expect(columnInfo.column_default).toMatch(/nextval/)
      })

      await test.step('APP-TABLES-FIELD-TYPES-AUTONUMBER-002: Automatically increments value for each new record', async () => {
        // WHEN: inserting multiple records
        await executeQuery([
          'INSERT INTO data (id) VALUES (DEFAULT), (DEFAULT), (DEFAULT), (DEFAULT), (DEFAULT)',
        ])

        // THEN: each record has incrementing auto_field value
        const results = await executeQuery('SELECT auto_field FROM data ORDER BY id')
        expect(results.rows).toHaveLength(5)

        for (let i = 1; i < results.rows.length; i++) {
          expect(results.rows[i].auto_field).toBeGreaterThan(results.rows[i - 1].auto_field)
        }
      })

      await test.step('APP-TABLES-FIELD-TYPES-AUTONUMBER-003: Is immutable after creation (no manual updates)', async () => {
        const insert = await executeQuery(
          'INSERT INTO data (id) VALUES (DEFAULT) RETURNING id, auto_field'
        )
        const original = insert.auto_field
        expect(original).not.toBe(999)

        // The immutability guard silently reverts rather than raising
        await executeQuery(`UPDATE data SET auto_field = 999 WHERE id = ${insert.id}`)
        const check = await executeQuery(`SELECT auto_field FROM data WHERE id = ${insert.id}`)
        expect(check.auto_field).toBe(original)
      })

      await test.step('APP-TABLES-FIELD-TYPES-AUTONUMBER-005: Creates unique index automatically', async () => {
        const uniqueIndex = await executeQuery(
          `SELECT i.relname AS indexname, ix.indisunique
           FROM pg_class t
           JOIN pg_index ix ON ix.indrelid = t.oid
           JOIN pg_class i ON i.oid = ix.indexrelid
           WHERE t.relname = 'data' AND i.relname = 'idx_data_auto_field_unique'`
        )
        expect(uniqueIndex.rows).toHaveLength(1)
        expect(uniqueIndex.indisunique).toBe(true)
      })

      await test.step('APP-TABLES-FIELD-TYPES-AUTONUMBER-004: Is always NOT NULL (automatically generated)', async () => {
        // WHEN: querying column nullable status
        const notNullCheck = await executeQuery(
          "SELECT is_nullable FROM information_schema.columns WHERE table_name='data' AND column_name='auto_field'"
        )

        // THEN: column is NOT NULL
        expect(notNullCheck.is_nullable).toBe('NO')
      })

      for (const dialect of ['sqlite', 'postgres'] as const) {
        await startServerWithSchema(releaseDesk(), {
          databaseEngine: dialect,
          freshDatabase: true,
        })
        await createAuthenticatedUser({ email: `release-${dialect}@acme.example` })

        await test.step('APP-TABLES-FIELD-TYPES-AUTONUMBER-006: the records API assigns the next number without a required flag', async () => {
          const created = await request.post('/api/tables/1/records', {
            data: { fields: { app_slug: 'billing-portal' } },
          })
          expect(created.status(), `${dialect}: API insert`).toBe(201)
          expect((await created.json()).fields.revision, `${dialect}: API revision`).toBe(1)
        })

        await test.step('APP-TABLES-FIELD-TYPES-AUTONUMBER-007: a record create action assigns the next number without a required flag', async () => {
          const run = await request.post('/api/automations/record-deployment/webhook', {
            data: { app: 'billing-portal' },
          })
          expect(run.status(), `${dialect}: automation run`).toBe(200)
          const rows = await executeQuery('SELECT revision FROM deployments ORDER BY id')
          expect(
            rows.rows.map((r: { revision: number }) => Number(r.revision)),
            `${dialect}: stored revisions`
          ).toEqual([1, 2])
        })

        await test.step('APP-TABLES-FIELD-TYPES-AUTONUMBER-008: a formula over the autonumber reads TASK-0001 then TASK-0002 and cannot be written', async () => {
          await expectPrefixedTaskReferences(request, dialect)
        })

        const bikes = { table: 'bikes', number: 'tag', label: `${dialect}: a bike` }
        const repairs = { table: 'repairs', number: 'ticket', label: `${dialect}: a repair` }
        const repair = (work: string, bike?: number) =>
          createAndReadNumber(request, repairs, bike === undefined ? { work } : { work, bike })

        await test.step('APP-TABLES-FIELD-TYPES-AUTONUMBER-009: the records API numbers the records of a table that also has a computed field', async () => {
          expect(
            [
              await createAndReadNumber(request, bikes, { model: 'Gazelle Medeo' }),
              await createAndReadNumber(request, bikes, { model: 'Kona Dew' }),
            ],
            `${dialect}: tags`
          ).toEqual([1, 2])
          expect(
            [await repair('Brake pads', 1), await repair('New chain', 1), await repair('Wheel', 2)],
            `${dialect}: tickets`
          ).toEqual([1, 2, 3])
          const stored = await executeQuery('SELECT ticket, bike_model FROM repairs ORDER BY id')
          expect(
            stored.rows.map((row) => [Number(row.ticket), row.bike_model]),
            `${dialect}: stored repairs`
          ).toEqual([
            [1, 'Gazelle Medeo'],
            [2, 'Gazelle Medeo'],
            [3, 'Kona Dew'],
          ])
        })

        if (dialect === 'postgres') {
          await test.step('APP-TABLES-FIELD-TYPES-AUTONUMBER-011: a database an earlier version built numbers its records from the next start, with the config unchanged', async () => {
            await executeQuery([olderRepairsInsertFunction])
            // Positive control that the older function is in place
            await expect(
              executeQuery("INSERT INTO repairs (work) VALUES ('Brake pads')")
            ).rejects.toThrow(/null value in column "ticket"/)
            await startServerWithSchema(releaseDesk(), { databaseEngine: dialect })
            expect([await repair('Spokes'), await repair('Saddle')]).toEqual([4, 5])
          })
        }

        await test.step('APP-TABLES-FIELD-TYPES-AUTONUMBER-010: the numbers go on from one version of the config to the next', async () => {
          const last = dialect === 'postgres' ? 5 : 3
          await startServerWithSchema(releaseDesk(['mechanic']), { databaseEngine: dialect })
          expect(
            [await repair('Brake pads'), await repair('New chain')],
            `${dialect}: tickets after the first change`
          ).toEqual([last + 1, last + 2])
          await startServerWithSchema(releaseDesk(['mechanic', 'shelf']), {
            databaseEngine: dialect,
          })
          expect(
            await repair('Bleed the brakes'),
            `${dialect}: ticket after the second change`
          ).toBe(last + 3)
        })
      }
    }
  )
})
