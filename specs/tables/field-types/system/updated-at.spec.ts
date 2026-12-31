/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Updated At Field
 *
 * Source: src/domain/models/app/table/field-types/updated-at-field.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (5 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 *
 * -007 to -009: a field DECLARED under the name of one of the engine's own row
 * dates (`created_at`, `updated_at`, `deleted_at`) with another type, such as
 * `datetime`. The engine keeps those dates in columns of these names, so the
 * declared field and the engine's date are one column. The name is warned about (APP-TABLES-058),
 * and such a field is the engine's date: read as the record's date, stamped by the engine, never
 * written by a caller, and a rename leaves the engine's column in place.
 */

type Fixtures = Parameters<Parameters<typeof test>[2]>[0]
type Dialect = 'sqlite' | 'postgres'

/** A team's costs, its second field a `datetime` declared under `fieldName`. */
const costsSchema = (fieldName: string) => ({
  name: 'team-costs',
  tables: [
    {
      id: 1,
      name: 'costs',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const, required: true },
        { id: 2, name: fieldName, type: 'datetime' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
})

/** The record as the records API returns it: its fields and its own dates. */
interface ApiRecord {
  readonly fields: Readonly<Record<string, unknown>>
  readonly createdAt?: string
  readonly updatedAt?: string
}

const readCost = async (request: Fixtures['request'], id: number): Promise<ApiRecord> => {
  const response = await request.get(`/api/tables/costs/records/${id}`)
  expect(response.status(), `reading cost ${id}`).toBe(200)
  return (await response.json()) as ApiRecord
}

/** The instant of a record's own `updatedAt`, in milliseconds; fails on a missing one. */
const updatedAtOf = (record: ApiRecord): number => {
  expect(record.updatedAt, 'the record carries its own updatedAt').toEqual(expect.any(String))
  return new Date(String(record.updatedAt)).getTime()
}

/** Leaves the clock enough room that a later stamp reads strictly after an earlier one. */
const letTheClockMove = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 50))

/**
 * APP-TABLES-FIELD-TYPES-UPDATED-AT-007: with a `datetime` field named
 * `updated_at`, the record's own `updatedAt` is set at creation and moves on
 * every change, on both engines.
 */
const expectDeclaredUpdatedAtToKeepTheChangeTime = async ({
  startServerWithSchema,
  request,
}: Pick<Fixtures, 'startServerWithSchema' | 'request'>): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const satisfies readonly Dialect[]) {
    // GIVEN: the costs table, its `updated_at` declared as a datetime
    await startServerWithSchema(costsSchema('updated_at'), {
      databaseEngine: dialect,
      freshDatabase: true,
      mode: 'spawn',
    })

    // WHEN: a cost is recorded without naming `updated_at`
    const created = await request.post('/api/tables/costs/records', {
      data: { fields: { label: 'Printer toner' } },
    })
    expect(created.status(), `creating a cost (${dialect})`).toBe(201)
    const createdAt = updatedAtOf(await readCost(request, 1))

    // AND: it is changed a moment later
    await letTheClockMove()
    const changed = await request.patch('/api/tables/costs/records/1', {
      data: { fields: { label: 'Printer toner, two cartridges' } },
    })
    expect(changed.status(), `changing the cost (${dialect})`).toBe(200)

    // THEN: the record's own updatedAt moved past its creation stamp
    const after = await readCost(request, 1)
    expect(after.fields['label']).toBe('Printer toner, two cartridges')
    expect(updatedAtOf(after), `updatedAt did not move on a change (${dialect})`).toBeGreaterThan(
      createdAt
    )
  }
}

/**
 * APP-TABLES-FIELD-TYPES-UPDATED-AT-008: a write naming a `datetime` field
 * declared as `created_at`, `updated_at` or `deleted_at` is refused on create
 * and on update, as a write naming the engine's own date of that name is, and
 * writing `deleted_at` never moves a record to the trash.
 */
const expectDeclaredEngineDatesToRefuseWrites = async ({
  startServerWithSchema,
  request,
}: Pick<Fixtures, 'startServerWithSchema' | 'request'>): Promise<void> => {
  for (const name of ['created_at', 'updated_at', 'deleted_at'] as const) {
    // GIVEN: the costs table, its `<name>` declared as a datetime, holding one cost
    await startServerWithSchema(costsSchema(name), {
      databaseEngine: 'sqlite',
      freshDatabase: true,
      mode: 'spawn',
    })
    const kept = await request.post('/api/tables/costs/records', {
      data: { fields: { label: 'Office rent, December' } },
    })
    expect(kept.status(), `creating a cost without ${name}`).toBe(201)

    // WHEN: a cost is created naming the field
    const createNaming = await request.post('/api/tables/costs/records', {
      data: { fields: { label: 'Back-dated invoice', [name]: '2026-01-01T09:00:00.000Z' } },
    })
    // THEN: it is refused as a readonly field, and nothing is created
    expect(createNaming.status(), `a create naming ${name}`).toBe(400)
    expect(await createNaming.text()).toContain(`Cannot write to readonly field '${name}'`)
    const listed = await request.get('/api/tables/costs/records')
    expect(listed.status()).toBe(200)
    expect(JSON.stringify(await listed.json())).not.toContain('Back-dated invoice')

    // WHEN: the kept cost is changed naming the field
    const updateNaming = await request.patch('/api/tables/costs/records/1', {
      data: { fields: { [name]: '2026-12-02T10:00:00.000Z' } },
    })
    // THEN: it is refused as a readonly field
    expect(updateNaming.status(), `an update naming ${name}`).toBe(400)
    expect(await updateNaming.text()).toContain(`Cannot write to readonly field '${name}'`)

    // AND: the cost is still a live record, not in the trash
    const stillThere = await readCost(request, 1)
    expect(stillThere.fields['label']).toBe('Office rent, December')
  }
}

/**
 * APP-TABLES-FIELD-TYPES-UPDATED-AT-009: renaming a `datetime` field declared
 * as `updated_at` keeps the engine's own column, on both engines: writes still
 * succeed, the record's `updatedAt` still moves, and the renamed field holds
 * what is written into it.
 */
const expectRenamedUpdatedAtToKeepTheEngineColumn = async ({
  startServerWithSchema,
  request,
}: Pick<Fixtures, 'startServerWithSchema' | 'request'>): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const satisfies readonly Dialect[]) {
    // GIVEN: the costs table with its `updated_at` declared as a datetime, holding one cost
    await startServerWithSchema(costsSchema('updated_at'), {
      databaseEngine: dialect,
      freshDatabase: true,
      mode: 'spawn',
    })
    const first = await request.post('/api/tables/costs/records', {
      data: { fields: { label: 'Printer toner' } },
    })
    expect(first.status(), `creating a cost (${dialect})`).toBe(201)

    // WHEN: the author renames the field `spent_on` (same field id) and the app restarts
    await startServerWithSchema(costsSchema('spent_on'), { databaseEngine: dialect, mode: 'spawn' })
    const before = updatedAtOf(await readCost(request, 1))

    // AND: the cost is changed, and a new cost is recorded with its spending date
    await letTheClockMove()
    const changed = await request.patch('/api/tables/costs/records/1', {
      data: { fields: { label: 'Printer toner, two cartridges' } },
    })
    const added = await request.post('/api/tables/costs/records', {
      data: { fields: { label: 'Paper, 5 reams', spent_on: '2026-12-02T10:00:00.000Z' } },
    })

    // THEN: both writes succeed
    expect(changed.status(), `changing a cost after the rename (${dialect})`).toBe(200)
    expect(added.status(), `recording a cost after the rename (${dialect})`).toBe(201)

    // AND: the changed cost's own updatedAt moved
    expect(
      updatedAtOf(await readCost(request, 1)),
      `updatedAt after the rename (${dialect})`
    ).toBeGreaterThan(before)

    // AND: the new cost holds its spending date in the renamed field
    const paper = await readCost(request, 2)
    expect(new Date(String(paper.fields['spent_on'])).toISOString()).toBe(
      '2026-12-02T10:00:00.000Z'
    )
  }
}

/** A team's costs with both its `created_at` and `updated_at` declared as datetimes. */
const costsWithBothDatesSchema = {
  name: 'team-costs',
  tables: [
    {
      id: 1,
      name: 'costs',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'created_at', type: 'datetime' as const },
        { id: 3, name: 'updated_at', type: 'datetime' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

/** A sent date no engine stamp of today can equal. */
const FORGED_DATE = '2020-01-01T00:00:00.000Z'

/**
 * APP-TABLES-FIELD-TYPES-UPDATED-AT-010: an automation step that creates a
 * record naming a `datetime` field declared as `created_at` or `updated_at`
 * still runs: the record is created and the value the step sent for the engine's date is not
 * written, exactly as for the step that sets who made a record (the warning `sovrium validate`
 * prints for such a step already says so). Refusing it would fail every run of such an automation.
 */
const expectAutomationStepToLeaveEngineDatesToTheEngine = async ({
  startServerWithSchema,
  request,
}: Pick<Fixtures, 'startServerWithSchema' | 'request'>): Promise<void> => {
  // GIVEN: the costs table, its two dates declared as datetimes, and a webhook
  // automation that records a cost and sends both dates
  await startServerWithSchema(
    {
      ...costsWithBothDatesSchema,
      automations: [
        {
          name: 'log-courier-fee',
          trigger: { type: 'webhook' as const, method: 'POST' as const },
          actions: [
            {
              name: 'record',
              type: 'record' as const,
              operator: 'create' as const,
              props: {
                table: 'costs',
                data: { label: 'Courier fee', created_at: FORGED_DATE, updated_at: FORGED_DATE },
              },
            },
          ],
        },
      ],
    },
    { databaseEngine: 'sqlite', freshDatabase: true, mode: 'spawn' }
  )

  // WHEN: the automation runs
  const ran = await request.post('/api/automations/log-courier-fee/webhook', { data: {} })

  // THEN: the run succeeds and the cost is recorded
  expect(ran.status(), await ran.text()).toBeLessThan(300)
  const cost = await readCost(request, 1)
  expect(cost.fields['label']).toBe('Courier fee')

  // AND: the record's own dates are the engine's stamps, not the sent date
  expect(cost.createdAt, 'the record carries its own createdAt').toEqual(expect.any(String))
  expect(new Date(String(cost.createdAt)).toISOString()).not.toBe(FORGED_DATE)
  expect(new Date(String(cost.updatedAt)).toISOString()).not.toBe(FORGED_DATE)
}

/**
 * Leaves `costs` as a version before 0.50.1 built it from datetime fields
 * named `created_at` and `updated_at`: plain nullable columns with no default,
 * and no trigger stamping either of them.
 */
const forgeUndefaultedEngineDates = async (
  executeQuery: Fixtures['executeQuery'],
  dialect: Dialect
): Promise<void> => {
  if (dialect === 'postgres') {
    await executeQuery([
      'DROP TRIGGER IF EXISTS a_trigger_costs_set_created_at ON costs',
      'DROP TRIGGER IF EXISTS a_trigger_costs_created_at_immutable ON costs',
      'DROP TRIGGER IF EXISTS a_trigger_costs_updated_at ON costs',
      'ALTER TABLE costs ALTER COLUMN created_at DROP DEFAULT, ALTER COLUMN created_at DROP NOT NULL',
      'ALTER TABLE costs ALTER COLUMN updated_at DROP DEFAULT, ALTER COLUMN updated_at DROP NOT NULL',
    ])
    return
  }
  const table = await executeQuery(
    `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'costs'`
  )
  const liveDdl = String(table.rows[0]?.['sql'])
  // One column per line: the two dates lose their NOT NULL and their DEFAULT
  const plainDdl = liveDdl.replace(
    /^(\s*"?(?:created_at|updated_at)"?)\s.*?(,?)$/gm,
    (_line, column: string, comma: string) => `${column} TEXT${comma}`
  )
  expect(plainDdl, 'the forged DDL still names both dates').toMatch(/created_at TEXT,/)
  const dependents = await executeQuery(
    `SELECT sql FROM sqlite_master WHERE tbl_name = 'costs' AND type IN ('index', 'trigger') AND sql IS NOT NULL ORDER BY type, name`
  )
  await executeQuery([
    'PRAGMA foreign_keys = OFF',
    'ALTER TABLE costs RENAME TO costs__legacy',
    plainDdl,
    'INSERT INTO costs SELECT * FROM costs__legacy',
    'DROP TABLE costs__legacy',
    ...dependents.rows
      .map((row) => String(row['sql']))
      .filter((ddl) => !/CREATE TRIGGER[^\n]*(created_at|updated_at)/i.test(ddl)),
    'PRAGMA foreign_keys = ON',
  ])
}

/** The default of `costs.<column>` as the engine's catalog prints it, or null. */
const columnDefault = async (
  executeQuery: Fixtures['executeQuery'],
  dialect: Dialect,
  column: string
): Promise<unknown> => {
  const result = await executeQuery(
    dialect === 'postgres'
      ? `SELECT column_default AS dflt FROM information_schema.columns WHERE table_name = 'costs' AND column_name = '${column}'`
      : `SELECT dflt_value AS dflt FROM pragma_table_info('costs') WHERE name = '${column}'`
  )
  return result.rows[0]?.['dflt'] ?? null
}

/**
 * APP-TABLES-FIELD-TYPES-UPDATED-AT-011: a database an earlier version built
 * from datetime fields named `created_at` and `updated_at` (columns with no
 * default) is repaired at the next start, on both engines: a record created
 * after it carries its own `createdAt` and `updatedAt`. A record whose date was
 * never kept keeps no date: the start invents none.
 */
const expectUndefaultedEngineDatesToBeRepairedAtStart = async ({
  startServerWithSchema,
  executeQuery,
  request,
}: Pick<Fixtures, 'startServerWithSchema' | 'executeQuery' | 'request'>): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const satisfies readonly Dialect[]) {
    // GIVEN: the costs table as an earlier version left it, holding a cost
    // whose dates were never kept
    await startServerWithSchema(costsWithBothDatesSchema, {
      databaseEngine: dialect,
      freshDatabase: true,
      mode: 'spawn',
    })
    await forgeUndefaultedEngineDates(executeQuery, dialect)
    await executeQuery(`INSERT INTO costs (label) VALUES ('Office rent, November')`)
    // AND: positive control that the forged shape landed
    expect(
      await columnDefault(executeQuery, dialect, 'created_at'),
      `forged (${dialect})`
    ).toBeNull()
    expect(
      (await executeQuery(`SELECT created_at FROM costs WHERE label = 'Office rent, November'`))
        .rows[0]?.['created_at'] ?? null,
      `the forged row's created_at (${dialect})`
    ).toBeNull()

    // WHEN: this version starts over it, the config unchanged, and a cost is recorded
    await startServerWithSchema(costsWithBothDatesSchema, {
      databaseEngine: dialect,
      mode: 'spawn',
    })
    const created = await request.post('/api/tables/costs/records', {
      data: { fields: { label: 'Printer toner' } },
    })
    expect(created.status(), `recording a cost after the start (${dialect})`).toBe(201)

    // THEN: the new cost carries its own createdAt and updatedAt
    const toner = await readCost(request, 2)
    expect(toner.createdAt, `createdAt of a cost recorded after the start (${dialect})`).toEqual(
      expect.any(String)
    )
    expect(toner.updatedAt, `updatedAt of a cost recorded after the start (${dialect})`).toEqual(
      expect.any(String)
    )

    // AND: the cost whose date was never kept is still readable, with no invented creation date
    const rent = await readCost(request, 1)
    expect(rent.fields['label']).toBe('Office rent, November')
    expect(rent.createdAt ?? null, `an invented createdAt (${dialect})`).toBeNull()
  }
}

/**
 * A team's costs behind a view: the lookup of the team's name stores the rows
 * in `costs_base`, read through a `costs` view. Its `created_at` and
 * `updated_at` are declared as datetimes.
 */
const costsBehindViewSchema = {
  name: 'team-costs',
  tables: [
    {
      id: 1,
      name: 'teams',
      fields: [{ id: 1, name: 'team_name', type: 'single-line-text' as const, required: true }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
    {
      id: 2,
      name: 'costs',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'created_at', type: 'datetime' as const },
        { id: 3, name: 'updated_at', type: 'datetime' as const },
        {
          id: 4,
          name: 'team',
          type: 'relationship' as const,
          relatedTable: 'teams',
          relationType: 'many-to-one' as const,
        },
        {
          id: 5,
          name: 'team_label',
          type: 'lookup' as const,
          relationshipField: 'team',
          relatedField: 'team_name',
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

/**
 * Leaves the view-backed `costs` as a version before 0.50.1 built it: the two
 * dates of `costs_base` plain nullable columns with no default and no stamp,
 * and the view's insert writing both dates from the row it is given.
 */
const forgeViewBackedUndefaultedEngineDates = async (
  executeQuery: Fixtures['executeQuery'],
  dialect: Dialect
): Promise<void> => {
  if (dialect === 'postgres') {
    await executeQuery([
      `DO $$ DECLARE t record; BEGIN FOR t IN SELECT tgname FROM pg_trigger WHERE tgrelid = 'costs_base'::regclass AND NOT tgisinternal AND tgname ~ '(created_at|updated_at)' LOOP EXECUTE format('DROP TRIGGER %I ON costs_base', t.tgname); END LOOP; END $$`,
      'ALTER TABLE costs_base ALTER COLUMN created_at DROP DEFAULT, ALTER COLUMN created_at DROP NOT NULL',
      'ALTER TABLE costs_base ALTER COLUMN updated_at DROP DEFAULT, ALTER COLUMN updated_at DROP NOT NULL',
      `CREATE OR REPLACE FUNCTION costs_instead_of_insert() RETURNS TRIGGER AS $f$
BEGIN
  INSERT INTO costs_base (label, created_at, updated_at, team)
  VALUES (NEW.label, NEW.created_at, NEW.updated_at, NEW.team)
  RETURNING id INTO NEW.id;
  PERFORM set_config('sovrium.inserted_id', NEW.id::text, true);
  RETURN NEW;
END;
$f$ LANGUAGE plpgsql`,
    ])
    return
  }
  const objects = async (where: string) =>
    (
      await executeQuery(
        `SELECT type, name, sql FROM sqlite_master WHERE ${where} AND sql IS NOT NULL ORDER BY type, name`
      )
    ).rows.map((row) => ({ name: String(row['name']), sql: String(row['sql']) }))
  const [view] = await objects(`type = 'view' AND name = 'costs'`)
  const viewTriggers = (await objects(`type = 'trigger' AND tbl_name = 'costs'`)).filter(
    (trigger) => trigger.name !== 'costs_insert_trigger'
  )
  const [base] = await objects(`type = 'table' AND name = 'costs_base'`)
  const baseDependents = (
    await objects(`type IN ('index', 'trigger') AND tbl_name = 'costs_base'`)
  ).filter((object) => !/^CREATE TRIGGER[^\n]*(created_at|updated_at)/i.test(object.sql))
  // One column per line: the two dates lose their NOT NULL and their DEFAULT
  const plainBase = String(base?.sql).replace(
    /^(\s*"?(?:created_at|updated_at)"?)\s.*?(,?)$/gm,
    (_line, column: string, comma: string) => `${column} TEXT${comma}`
  )
  expect(plainBase, 'the forged DDL still names both dates').toMatch(/created_at TEXT,/)
  await executeQuery([
    'PRAGMA foreign_keys = OFF',
    'DROP VIEW costs',
    'ALTER TABLE costs_base RENAME TO costs_base__legacy',
    plainBase,
    'INSERT INTO costs_base SELECT * FROM costs_base__legacy',
    'DROP TABLE costs_base__legacy',
    ...baseDependents.map((object) => object.sql),
    String(view?.sql),
    ...viewTriggers.map((trigger) => trigger.sql),
    `CREATE TRIGGER costs_insert_trigger
INSTEAD OF INSERT ON costs
BEGIN
  INSERT INTO costs_base (id, label, created_at, updated_at, team)
  VALUES (NEW.id, NEW.label, NEW.created_at, NEW.updated_at, NEW.team);
END`,
    'PRAGMA foreign_keys = ON',
  ])
}

/**
 * APP-TABLES-FIELD-TYPES-UPDATED-AT-012: APP-TABLES-FIELD-TYPES-UPDATED-AT-011
 * for a table stored behind a view (it has a lookup): a database an earlier
 * version built, whose view writes the two dates from the row it is given, is
 * repaired at the next start with the config unchanged, so a record created
 * after it through the API carries its own `createdAt` and `updatedAt`, on
 * both engines.
 */
const expectViewBackedUndefaultedEngineDatesToBeRepairedAtStart = async ({
  startServerWithSchema,
  executeQuery,
  request,
}: Pick<Fixtures, 'startServerWithSchema' | 'executeQuery' | 'request'>): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const satisfies readonly Dialect[]) {
    // GIVEN: the view-backed costs table as an earlier version left it
    await startServerWithSchema(costsBehindViewSchema, {
      databaseEngine: dialect,
      freshDatabase: true,
      mode: 'spawn',
    })
    await forgeViewBackedUndefaultedEngineDates(executeQuery, dialect)
    // AND: positive control that the forged shape landed: a row written
    // through the view keeps no date
    await executeQuery(`INSERT INTO costs (label) VALUES ('Office rent, November')`)
    expect(
      (await executeQuery(`SELECT created_at FROM costs WHERE label = 'Office rent, November'`))
        .rows[0]?.['created_at'] ?? null,
      `the forged row's created_at (${dialect})`
    ).toBeNull()

    // WHEN: this version starts over it, the config unchanged, and a cost is recorded
    await startServerWithSchema(costsBehindViewSchema, { databaseEngine: dialect, mode: 'spawn' })
    const created = await request.post('/api/tables/costs/records', {
      data: { fields: { label: 'Printer toner' } },
    })
    expect(created.status(), `recording a cost after the start (${dialect})`).toBe(201)
    const tonerId = Number(((await created.json()) as { id: number | string }).id)

    // THEN: the new cost carries its own createdAt and updatedAt
    const toner = await readCost(request, tonerId)
    expect(toner.createdAt, `createdAt of a cost recorded after the start (${dialect})`).toEqual(
      expect.any(String)
    )
    expect(toner.updatedAt, `updatedAt of a cost recorded after the start (${dialect})`).toEqual(
      expect.any(String)
    )
  }
}

/**
 * APP-TABLES-FIELD-TYPES-UPDATED-AT-013: the start-time repair rebuilds a
 * SQLite table, and a record id is never issued twice: a cost permanently
 * deleted before the start, the newest of the table, does not lend its id to
 * the next cost recorded.
 */
const expectRepairToIssueNoDeletedId = async ({
  startServerWithSchema,
  executeQuery,
  request,
}: Pick<Fixtures, 'startServerWithSchema' | 'executeQuery' | 'request'>): Promise<void> => {
  // GIVEN: three costs, the newest then deleted for good
  await startServerWithSchema(costsWithBothDatesSchema, {
    databaseEngine: 'sqlite',
    freshDatabase: true,
    mode: 'spawn',
  })
  for (const label of ['Office rent, November', 'Printer toner', 'Courier fee']) {
    const created = await request.post('/api/tables/costs/records', { data: { fields: { label } } })
    expect(created.status(), await created.text()).toBe(201)
  }
  // (deleted for good: the row is gone, as a permanent delete or an erasure leaves it)
  await executeQuery('DELETE FROM costs WHERE id = 3')
  expect(
    (await executeQuery(`SELECT seq FROM sqlite_sequence WHERE name = 'costs'`)).rows[0]?.['seq'],
    'the id counter keeps the deleted cost'
  ).toBe(3)

  // AND: the table as an earlier version left it, its id counter where the
  // deleted cost left it
  await forgeUndefaultedEngineDates(executeQuery, 'sqlite')
  await executeQuery(`UPDATE sqlite_sequence SET seq = 3 WHERE name = 'costs'`)

  // WHEN: this version starts over it (repairing the table) and a cost is recorded
  await startServerWithSchema(costsWithBothDatesSchema, { databaseEngine: 'sqlite', mode: 'spawn' })
  const next = await request.post('/api/tables/costs/records', {
    data: { fields: { label: 'Team lunch' } },
  })
  expect(next.status(), await next.text()).toBe(201)

  // THEN: the new cost does not take the deleted cost's id
  const nextId = Number(((await next.json()) as { id: number | string }).id)
  expect(nextId, 'the id of the cost deleted for good was issued again').toBeGreaterThan(3)
}

test.describe('US-TABLES-FIELD-TYPES-SYSTEM-UPDATED-AT: Updated At Field', () => {
  test(
    'APP-TABLES-FIELD-TYPES-UPDATED-AT-001: should create PostgreSQL TIMESTAMP column with DEFAULT CURRENT_TIMESTAMP',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'records',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'updated_at', type: 'updated-at' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type, column_default FROM information_schema.columns WHERE table_name='records' AND column_name='updated_at'"
      )
      // THEN: assertion
      expect(columnInfo.data_type).toMatch(/timestamp/)
      // THEN: assertion (CURRENT_TIMESTAMP is equivalent to now() in PostgreSQL)
      expect(columnInfo.column_default).toMatch(/now|CURRENT_TIMESTAMP/i)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-UPDATED-AT-002: should automatically update timestamp when row is modified',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'posts',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'updated_at', type: 'updated-at' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      const insert = await executeQuery(
        "INSERT INTO posts (title) VALUES ('Initial') RETURNING id, updated_at"
      )
      const initialTimestamp = insert.updated_at

      // Wait a moment and update
      await new Promise((resolve) => setTimeout(resolve, 100))
      await executeQuery(`UPDATE posts SET title = 'Updated' WHERE id = ${insert.id}`)

      const updated = await executeQuery(`SELECT updated_at FROM posts WHERE id = ${insert.id}`)
      // THEN: assertion
      expect(new Date(updated.updated_at).getTime()).toBeGreaterThan(
        new Date(initialTimestamp).getTime()
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-UPDATED-AT-003: should set initial timestamp on creation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'items',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'updated_at', type: 'updated-at' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      const insert = await executeQuery(
        'INSERT INTO items (id) VALUES (DEFAULT) RETURNING updated_at'
      )
      // THEN: assertion
      expect(insert.updated_at).toBeTruthy()

      const created = new Date(insert.updated_at)
      // THEN: assertion
      expect(created.getFullYear()).toBeGreaterThan(2020)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-UPDATED-AT-004: should reject NULL values (always required)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'events',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'updated_at', type: 'updated-at' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      const notNullCheck = await executeQuery(
        "SELECT is_nullable FROM information_schema.columns WHERE table_name='events' AND column_name='updated_at'"
      )
      // THEN: assertion
      expect(notNullCheck.is_nullable).toBe('NO')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-UPDATED-AT-005: should index the updated time a view sorts on, for fast queries',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: audit entries read by a "Recently updated" view listing them by updated_at, newest first
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'audit',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'updated_at', type: 'updated-at' },
            ],
            views: [
              {
                id: 'recent',
                name: 'Recently updated',
                sorts: [{ field: 'updated_at', direction: 'desc' }],
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: querying the database
      const indexExists = await executeQuery(
        "SELECT indexname FROM pg_indexes WHERE indexname = 'sovrium_audit_updated_at'"
      )
      // THEN: assertion
      expect(indexExists.indexname).toBe('sovrium_audit_updated_at')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-UPDATED-AT-006: an updated-at field with format "d MMMM yyyy, HH:mm" reads in that pattern, in French, on a French page and in its grid',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a French recipe book whose recipes show when they were last
      // revised, written as a sentence of words rather than numbers
      await startServerWithSchema({
        name: 'carnet-de-recettes',
        tables: [
          {
            id: 1,
            name: 'recipes',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'revised_at', type: 'updated-at', format: 'd MMMM yyyy, HH:mm' },
            ],
            permissions: { read: 'all' },
          },
        ],
        pages: [
          {
            name: 'recettes',
            path: '/recettes',
            meta: { lang: 'fr-FR', title: 'Recettes', description: 'Le carnet de recettes' },
            components: [
              {
                type: 'list',
                props: { 'data-testid': 'revised-list' },
                dataSource: { table: 'recipes' },
                children: [{ type: 'text', element: 'p', content: 'Revue le $record.revised_at' }],
              },
              {
                type: 'table',
                props: { 'data-testid': 'recipes-grid' },
                dataSource: { table: 'recipes' },
                columns: [
                  { field: 'title', label: 'Recette' },
                  { field: 'revised_at', label: 'Revue' },
                ],
              },
            ],
          },
        ],
      })
      // The stamp is written by a trigger on every write; it is held off for
      // the seed, so the record carries a revision time the test can name.
      await executeQuery([
        'ALTER TABLE recipes DISABLE TRIGGER USER',
        "INSERT INTO recipes (title, revised_at) VALUES ('Tarte Tatin', '2026-11-17T14:20:00Z')",
        'ALTER TABLE recipes ENABLE TRIGGER USER',
      ])

      // WHEN: a reader opens the recipes page
      await page.goto('/recettes')

      // THEN: the revision reads in the field's pattern, with the month in
      // French, in the list and in the grid
      await expect(page.getByTestId('revised-list')).toContainText(
        'Revue le 17 novembre 2026, 14:20'
      )
      await expect(
        page.getByTestId('recipes-grid').locator('td[data-field="revised_at"]')
      ).toContainText('17 novembre 2026, 14:20')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-UPDATED-AT-007: a datetime field named updated_at leaves the record its own updatedAt, set at creation and moved by every change, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a costs table whose `updated_at` field is declared as a datetime
      // WHEN: a cost is recorded, then changed a moment later
      // THEN: the record's own updatedAt moves past its creation stamp
      await expectDeclaredUpdatedAtToKeepTheChangeTime({ startServerWithSchema, request })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-UPDATED-AT-008: a write naming a datetime field named created_at, updated_at or deleted_at is refused on create and on update, and never moves a record to the trash',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a costs table whose `created_at`, then `updated_at`, then
      // `deleted_at` is declared as a datetime, holding one cost
      // WHEN: a cost is created naming the field, then the kept one is changed naming it
      // THEN: both writes are refused as writes to a readonly field
      // AND: the kept cost is still live, and the refused create left no record
      await expectDeclaredEngineDatesToRefuseWrites({ startServerWithSchema, request })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-UPDATED-AT-009: renaming a datetime field named updated_at keeps the engine column, so writes still succeed and updatedAt still moves, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a costs table holding one cost, its `updated_at` declared as a datetime
      // WHEN: the field is renamed `spent_on` and the app restarts
      // AND: the cost is changed and a new cost is recorded with a spending date
      // THEN: both writes succeed, updatedAt moves, and `spent_on` holds the date
      await expectRenamedUpdatedAtToKeepTheEngineColumn({ startServerWithSchema, request })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-UPDATED-AT-010: an automation step creating a record that names a datetime field called created_at or updated_at still runs, and the sent dates are not written',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a costs table with datetime fields named created_at and updated_at,
      // and a webhook automation whose record step sends both
      // WHEN: the automation runs
      // THEN: the run succeeds, the cost is recorded, and its dates are the engine's stamps
      await expectAutomationStepToLeaveEngineDatesToTheEngine({ startServerWithSchema, request })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-UPDATED-AT-011: a database an earlier version built from datetime fields named created_at and updated_at is repaired at the next start, so a new record carries its own dates, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the costs table with created_at and updated_at as plain columns
      // with no default, as an earlier version built them, holding a cost
      // WHEN: this version starts over it and a cost is recorded
      // THEN: the new cost carries its own createdAt and updatedAt
      // AND: the older cost keeps no invented creation date
      await expectUndefaultedEngineDatesToBeRepairedAtStart({
        startServerWithSchema,
        executeQuery,
        request,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-UPDATED-AT-012: a database an earlier version built from datetime fields named created_at and updated_at, on a table stored behind a view, is repaired at the next start, so a new record carries its own dates, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: a costs table with a lookup, so stored behind a view, whose
      // dates are plain columns with no default and whose view writes the
      // dates from the row it is given, as an earlier version built them
      // WHEN: this version starts over it, the config unchanged, and a cost is recorded
      // THEN: the new cost carries its own createdAt and updatedAt
      await expectViewBackedUndefaultedEngineDatesToBeRepairedAtStart({
        startServerWithSchema,
        executeQuery,
        request,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-UPDATED-AT-013: when the start repairs a SQLite table, a record id is never issued twice: the id of a record deleted for good before the start is not given to the next record',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: three costs on SQLite, the newest deleted for good, and the
      // table as an earlier version left it
      // WHEN: this version starts over it and a cost is recorded
      // THEN: the new cost's id is past the deleted cost's id
      await expectRepairToIssueNoDeletedId({ startServerWithSchema, executeQuery, request })
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly one test)
  // ============================================================================

  test(
    'APP-TABLES-FIELD-TYPES-UPDATED-AT-REGRESSION: user can complete full updated-at-field workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, request }) => {
      // Setup: Start server with updated-at fields demonstrating all configurations
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'data',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'updated_at', type: 'updated-at' },
              { id: 3, name: 'updated_at_indexed', type: 'updated-at' },
            ],
            views: [
              {
                id: 'recent',
                name: 'Recently updated',
                sorts: [{ field: 'updated_at_indexed', direction: 'desc' }],
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      await test.step('APP-TABLES-FIELD-TYPES-UPDATED-AT-001: Creates PostgreSQL TIMESTAMP column with DEFAULT CURRENT_TIMESTAMP', async () => {
        // WHEN: querying column info for updated-at field
        const columnInfo = await executeQuery(
          "SELECT column_name, data_type, column_default FROM information_schema.columns WHERE table_name='data' AND column_name='updated_at'"
        )
        // THEN: TIMESTAMP column with DEFAULT CURRENT_TIMESTAMP is created
        expect(columnInfo.data_type).toMatch(/timestamp/)
        expect(columnInfo.column_default).toMatch(/now|CURRENT_TIMESTAMP/i)
      })

      await test.step('APP-TABLES-FIELD-TYPES-UPDATED-AT-002: Automatically updates timestamp when row is modified', async () => {
        // WHEN: inserting a row and then updating it
        const insert = await executeQuery(
          "INSERT INTO data (title) VALUES ('Initial') RETURNING id, updated_at"
        )
        const initialTimestamp = insert.updated_at
        await new Promise((resolve) => setTimeout(resolve, 100))
        await executeQuery(`UPDATE data SET title = 'Updated' WHERE id = ${insert.id}`)
        const updated = await executeQuery(`SELECT updated_at FROM data WHERE id = ${insert.id}`)
        // THEN: updated_at is automatically updated to a later timestamp
        expect(new Date(updated.updated_at).getTime()).toBeGreaterThan(
          new Date(initialTimestamp).getTime()
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-UPDATED-AT-003: Sets initial timestamp on creation', async () => {
        // WHEN: inserting a new row
        const insert = await executeQuery('INSERT INTO data DEFAULT VALUES RETURNING updated_at')
        // THEN: updated_at is automatically populated with current timestamp
        expect(insert.updated_at).toBeTruthy()
        const created = new Date(insert.updated_at)
        expect(created.getFullYear()).toBeGreaterThan(2020)
      })

      await test.step('APP-TABLES-FIELD-TYPES-UPDATED-AT-004: Rejects NULL values (always required)', async () => {
        // WHEN: checking NOT NULL constraint
        const notNullCheck = await executeQuery(
          "SELECT is_nullable FROM information_schema.columns WHERE table_name='data' AND column_name='updated_at'"
        )
        // THEN: column has NOT NULL constraint
        expect(notNullCheck.is_nullable).toBe('NO')
      })

      await test.step('APP-TABLES-FIELD-TYPES-UPDATED-AT-005: The updated time a view sorts on is indexed', async () => {
        // WHEN: checking for btree index on indexed updated-at field
        const indexExists = await executeQuery(
          "SELECT indexname FROM pg_indexes WHERE indexname = 'sovrium_data_updated_at_indexed'"
        )
        // THEN: btree index exists
        expect(indexExists.indexname).toBe('sovrium_data_updated_at_indexed')
      })

      await test.step('APP-TABLES-FIELD-TYPES-UPDATED-AT-006: a stamp with format "d MMMM yyyy, HH:mm" reads in that pattern, in French, on a French page and in its grid', async () => {
        await startServerWithSchema(
          {
            name: 'carnet-de-recettes',
            tables: [
              {
                id: 1,
                name: 'recipes',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'revised_at', type: 'updated-at', format: 'd MMMM yyyy, HH:mm' },
                ],
                permissions: { read: 'all' },
              },
            ],
            pages: [
              {
                name: 'recettes',
                path: '/recettes',
                meta: { lang: 'fr-FR', title: 'Recettes', description: 'Le carnet de recettes' },
                components: [
                  {
                    type: 'list',
                    props: { 'data-testid': 'revised-list' },
                    dataSource: { table: 'recipes' },
                    children: [
                      { type: 'text', element: 'p', content: 'Revue le $record.revised_at' },
                    ],
                  },
                  {
                    type: 'table',
                    props: { 'data-testid': 'recipes-grid' },
                    dataSource: { table: 'recipes' },
                    columns: [
                      { field: 'title', label: 'Recette' },
                      { field: 'revised_at', label: 'Revue' },
                    ],
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await executeQuery([
          'ALTER TABLE recipes DISABLE TRIGGER USER',
          "INSERT INTO recipes (title, revised_at) VALUES ('Tarte Tatin', '2026-11-17T14:20:00Z')",
          'ALTER TABLE recipes ENABLE TRIGGER USER',
        ])
        await page.goto('/recettes')
        await expect(page.getByTestId('revised-list')).toContainText(
          'Revue le 17 novembre 2026, 14:20'
        )
        await expect(
          page.getByTestId('recipes-grid').locator('td[data-field="revised_at"]')
        ).toContainText('17 novembre 2026, 14:20')
      })

      await test.step('APP-TABLES-FIELD-TYPES-UPDATED-AT-007: a datetime field named updated_at leaves the record its own updatedAt, moved by every change, on both engines', async () => {
        await expectDeclaredUpdatedAtToKeepTheChangeTime({ startServerWithSchema, request })
      })

      await test.step('APP-TABLES-FIELD-TYPES-UPDATED-AT-008: a write naming a datetime field named created_at, updated_at or deleted_at is refused on create and on update', async () => {
        await expectDeclaredEngineDatesToRefuseWrites({ startServerWithSchema, request })
      })

      await test.step('APP-TABLES-FIELD-TYPES-UPDATED-AT-009: renaming a datetime field named updated_at keeps the engine column, on both engines', async () => {
        await expectRenamedUpdatedAtToKeepTheEngineColumn({ startServerWithSchema, request })
      })

      await test.step('APP-TABLES-FIELD-TYPES-UPDATED-AT-010: an automation step naming a datetime field called created_at or updated_at still runs, and the sent dates are not written', async () => {
        await expectAutomationStepToLeaveEngineDatesToTheEngine({ startServerWithSchema, request })
      })

      await test.step('APP-TABLES-FIELD-TYPES-UPDATED-AT-011: a database an earlier version built from such fields is repaired at the next start, on both engines', async () => {
        await expectUndefaultedEngineDatesToBeRepairedAtStart({
          startServerWithSchema,
          executeQuery,
          request,
        })
      })

      await test.step('APP-TABLES-FIELD-TYPES-UPDATED-AT-012: the same database, on a table stored behind a view, is repaired at the next start, on both engines', async () => {
        await expectViewBackedUndefaultedEngineDatesToBeRepairedAtStart({
          startServerWithSchema,
          executeQuery,
          request,
        })
      })

      await test.step('APP-TABLES-FIELD-TYPES-UPDATED-AT-013: the repair rebuild never issues the id of a record deleted for good again', async () => {
        await expectRepairToIssueNoDeletedId({ startServerWithSchema, executeQuery, request })
      })
    }
  )
})
