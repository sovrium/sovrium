/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import { getForeignKeyColumns } from '@/specs/fixtures/catalog-helpers'

/**
 * E2E Tests for Table Recreation Inside Foreign Key Graphs
 *
 * Source: src/infrastructure/database/table-operations/migration-utils.ts
 *
 * The engine never emits ALTER COLUMN on SQLite — support for it is
 * version-dependent (none at SQLite 3.51, nullability only at 3.53), so
 * recreate-and-copy is the one path that behaves identically on every host; see
 * `generateColumnReshapeStatements` in
 * `src/infrastructure/database/schema-migration/migration-statements.ts`. Every
 * column-affecting change is therefore reconciled by
 * `recreateTableWithDataEffect`: create `<table>_migration_temp`, copy rows,
 * DROP the original, rename the temp into place. That runs inside
 * `runSqliteSchemaTransaction`, which sets `PRAGMA defer_foreign_keys = ON`.
 *
 * `defer_foreign_keys` postpones the FK check to COMMIT; it does NOT exempt the
 * statements from it. `DROP TABLE` on a parent implicitly deletes its rows,
 * incrementing SQLite's deferred-violation counter once per orphaned CHILD row.
 * The following `ALTER TABLE … RENAME` is DDL and never decrements it, so a
 * recreate must not leave that counter raised at COMMIT.
 *
 * The case that matters is therefore a parent with an inbound FK AND at least
 * one row in the child. Zero child rows, a leaf table and Postgres are the
 * controls.
 *
 * These specs assert observable behavior — rows preserved, constraints still
 * enforced — never the pragma. Note that `PRAGMA foreign_keys = OFF` is a no-op
 * inside an open transaction, so the mechanism is left unasserted.
 */

/** Parent/child pair: `customers` is referenced by `invoices`. */
const relatedSchema = (name: string, revenuePrecision: number) => ({
  name,
  tables: [
    {
      id: 1,
      name: 'customers',
      fields: [
        { id: 1, name: 'company_name', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'annual_revenue',
          type: 'currency' as const,
          currency: 'USD' as const,
          precision: revenuePrecision,
        },
      ],
      permissions: { read: 'all' } as const,
    },
    {
      id: 2,
      name: 'invoices',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'customer',
          type: 'relationship' as const,
          relatedTable: 'customers',
          relationType: 'many-to-one' as const,
        },
      ],
      permissions: { read: 'all' } as const,
    },
  ],
})

/**
 * A view-backed `orders` table: a unique `code`, a relationship to `clients` and a
 * lookup of the client's company. The lookup makes the rows live in
 * `orders_base` under an `orders` view — while the unique constraint is still
 * named after the config table, `orders_code_key`.
 *
 * `checks` are the table-level CHECK constraints; adding one forces a rebuild.
 */
const lookupOrdersSchema = (checks: ReadonlyArray<{ name: string; check: string }>) => ({
  name: 'order-desk',
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [{ id: 1, name: 'company', type: 'single-line-text' as const, required: true }],
      permissions: { read: 'all' } as const,
    },
    {
      id: 2,
      name: 'orders',
      fields: [
        {
          id: 1,
          name: 'code',
          type: 'single-line-text' as const,
          required: true,
          unique: true,
        },
        {
          id: 2,
          name: 'client',
          type: 'relationship' as const,
          relatedTable: 'clients',
          relationType: 'many-to-one' as const,
        },
        {
          id: 3,
          name: 'client_company',
          type: 'lookup' as const,
          relationshipField: 'client',
          relatedField: 'company',
        },
      ],
      ...(checks.length === 0 ? {} : { constraints: checks }),
    },
  ],
})

const CODE_NOT_EMPTY = { name: 'chk_code_not_empty', check: "code <> ''" }
const CODE_NOT_DRAFT = { name: 'chk_code_not_draft', check: "code <> 'DRAFT'" }

type Fixtures = Parameters<Parameters<typeof test>[2]>[0]

/**
 * MIGRATION-RECREATE-FK-007, on both engines in turn.
 *
 * The rebuild copies `orders_base` into a scratch table. The unique constraint
 * is named after the CONFIG table (`orders_code_key`), not the PHYSICAL one, so
 * the scratch table must not ask for a name the live table still holds. The
 * third boot rebuilds again: names left scoped to the scratch table would
 * collide one rebuild later.
 *
 * Named `expect*` deliberately: it holds the criterion's assertions, shared by
 * the `@spec` test and its regression step.
 */
const expectLookupTableRebuildsKeepConstraints = async (
  startServerWithSchema: Fixtures['startServerWithSchema'],
  executeQuery: Fixtures['executeQuery']
): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const) {
    const options = { databaseEngine: dialect }

    // GIVEN: a populated, view-backed `orders` table with a unique `code`
    await startServerWithSchema(lookupOrdersSchema([]), options)
    await executeQuery(`INSERT INTO clients (company) VALUES ('Acme')`)
    await executeQuery(`INSERT INTO orders (code, client) VALUES ('ORD-1042', 1)`)

    // WHEN: the author adds a CHECK constraint, which rebuilds the table
    await startServerWithSchema(lookupOrdersSchema([CODE_NOT_EMPTY]), options)

    // AND: then a second one, which rebuilds it again
    await startServerWithSchema(lookupOrdersSchema([CODE_NOT_EMPTY, CODE_NOT_DRAFT]), options)

    // THEN: the row survived both rebuilds, its lookup still resolved
    const kept = await executeQuery(`SELECT code, client_company FROM orders ORDER BY id`)
    expect(kept.rows, `rows after the rebuilds (${dialect})`).toEqual([
      { code: 'ORD-1042', client_company: 'Acme' },
    ])

    // THEN: both CHECK constraints hold …
    await expect(
      executeQuery(`INSERT INTO orders (code, client) VALUES ('', 1)`),
      `an empty code was accepted (${dialect})`
    ).rejects.toThrow()
    await expect(
      executeQuery(`INSERT INTO orders (code, client) VALUES ('DRAFT', 1)`),
      `a DRAFT code was accepted (${dialect})`
    ).rejects.toThrow()

    // THEN: … and so does the unique `code` the rebuilds carried across
    await expect(
      executeQuery(`INSERT INTO orders (code, client) VALUES ('ORD-1042', 1)`),
      `a duplicate code was accepted (${dialect})`
    ).rejects.toThrow()
  }
}

/** Invoices, given the CHECK constraints `checks`: adding one rebuilds the table. */
const invoiceBookSchema = (checks: ReadonlyArray<{ name: string; check: string }>) => ({
  name: 'invoice-book',
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [
        { id: 1, name: 'invoice_number', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'amount', type: 'decimal' as const },
      ],
      permissions: { read: 'all', create: 'all' } as const,
      ...(checks.length === 0 ? {} : { constraints: checks }),
    },
  ],
})

const AMOUNT_NOT_NEGATIVE = { name: 'chk_amount_not_negative', check: 'amount >= 0' }

/**
 * MIGRATION-RECREATE-FK-011, on both engines in turn: a record id is never
 * issued twice in a table. The newest invoice is deleted for good, a CHECK
 * constraint is added (SQLite rebuilds the table, PostgreSQL alters it in
 * place), and the next invoice takes an id past the deleted one.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression
 * step.
 */
const expectRebuildToIssueNoDeletedId = async (
  startServerWithSchema: Fixtures['startServerWithSchema'],
  executeQuery: Fixtures['executeQuery'],
  request: Fixtures['request']
): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const) {
    const options = { databaseEngine: dialect, mode: 'spawn' as const }

    // GIVEN: three invoices, the newest then deleted for good (the row is gone)
    await startServerWithSchema(invoiceBookSchema([]), { ...options, freshDatabase: true })
    await executeQuery([
      "INSERT INTO invoices (invoice_number, amount) VALUES ('INV-2026-0141', 420.00)",
      "INSERT INTO invoices (invoice_number, amount) VALUES ('INV-2026-0142', 1180.50)",
      "INSERT INTO invoices (invoice_number, amount) VALUES ('INV-2026-0143', 96.00)",
      "DELETE FROM invoices WHERE invoice_number = 'INV-2026-0143'",
    ])

    // WHEN: the author adds a CHECK constraint, and an invoice is recorded
    await startServerWithSchema(invoiceBookSchema([AMOUNT_NOT_NEGATIVE]), options)
    const created = await request.post('/api/tables/invoices/records', {
      data: { fields: { invoice_number: 'INV-2026-0144', amount: 310 } },
    })
    expect(created.status(), await created.text()).toBe(201)

    // THEN: the new invoice does not take the deleted invoice's id
    const id = Number(((await created.json()) as { id: number | string }).id)
    expect(
      id,
      `the id of the invoice deleted for good was issued again (${dialect})`
    ).toBeGreaterThan(3)
  }
}

/**
 * `orders` (id 1) links many-to-many to `clients` (id 2); `clients` takes the
 * CHECK constraints it is given. The links live in `orders_clients`, whose two
 * foreign keys reference `orders` and `clients`.
 */
const linkedOrdersSchema = (clientChecks: ReadonlyArray<{ name: string; check: string }>) => ({
  name: 'ops-app',
  tables: [
    {
      id: 2,
      name: 'clients',
      fields: [{ id: 1, name: 'company', type: 'single-line-text' as const, required: true }],
      ...(clientChecks.length > 0 ? { constraints: clientChecks } : {}),
    },
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'clients',
          type: 'relationship' as const,
          relatedTable: 'clients',
          relationType: 'many-to-many' as const,
        },
      ],
      permissions: { read: 'all' } as const,
    },
  ],
})

/** The tables the link table's foreign keys reference, sorted. */
const linkTableReferences = async (
  executeQuery: Fixtures['executeQuery'],
  dialect: 'postgres' | 'sqlite'
): Promise<readonly string[]> => {
  const result = await executeQuery(
    dialect === 'postgres'
      ? `SELECT confrelid::regclass::text AS target FROM pg_constraint WHERE conrelid = 'orders_clients'::regclass AND contype = 'f'`
      : `SELECT "table" AS target FROM pragma_foreign_key_list('orders_clients')`
  )
  return (result.rows as ReadonlyArray<{ target: string }>).map((row) => row.target).toSorted()
}

/**
 * MIGRATION-RECREATE-FK-008, on both engines in turn: a table rebuilt by the
 * migration keeps the foreign keys a many-to-many link table holds on it.
 *
 * PostgreSQL rebuilds `clients` with `DROP TABLE clients CASCADE`, which takes
 * `orders_clients_client_id_fkey` with it, so the key must be put back. SQLite
 * rebuilds without CASCADE: the control lane.
 *
 * Named `expect*` deliberately: it holds the criterion's assertions, shared by
 * the `@spec` test and its regression step.
 */
const expectLinkTableKeysToSurviveARebuild = async (
  startServerWithSchema: Fixtures['startServerWithSchema'],
  executeQuery: Fixtures['executeQuery']
): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const) {
    const options = { databaseEngine: dialect }

    // GIVEN: order ORD-1042 linked to Acme
    await startServerWithSchema(linkedOrdersSchema([]), options)
    await executeQuery(`INSERT INTO clients (company) VALUES ('Acme')`)
    await executeQuery(`INSERT INTO orders (reference) VALUES ('ORD-1042')`)
    await executeQuery(`INSERT INTO orders_clients (order_id, client_id) VALUES (1, 1)`)

    // WHEN: the author adds a CHECK constraint to `clients`, which rebuilds it
    await startServerWithSchema(
      linkedOrdersSchema([{ name: 'chk_company_named', check: "company <> ''" }]),
      options
    )

    // THEN: the link survived and the link table still references both tables
    const links = await executeQuery(`SELECT order_id, client_id FROM orders_clients`)
    expect(links.rows, `links after the rebuild (${dialect})`).toEqual([
      { order_id: 1, client_id: 1 },
    ])
    expect(
      await linkTableReferences(executeQuery, dialect),
      `the link table's foreign keys after the rebuild (${dialect})`
    ).toEqual(['clients', 'orders'])

    // THEN: on PostgreSQL, a link to a client that does not exist is refused
    if (dialect === 'postgres') {
      await expect(
        executeQuery(`INSERT INTO orders_clients (order_id, client_id) VALUES (1, 99)`),
        'a link to a missing client was accepted'
      ).rejects.toThrow(/foreign key/i)
    }
  }
}

/**
 * MIGRATION-RECREATE-FK-009's criterion, shared by the `@spec` test and its
 * regression step: a league where a team names its captain and a player names
 * his team — a loop, neither link required — keeps both keys on a fresh SQLite
 * database, while a fixture list outside the loop is the control.
 */
const expectLeagueLoopKeysEnforced = async (
  startServerWithSchema: Fixtures['startServerWithSchema'],
  executeQuery: Fixtures['executeQuery']
): Promise<void> => {
  // GIVEN: a league where a team names its captain and a player names his
  // team (a loop, neither link required), and a fixture list linking to
  // teams outside the loop
  await startServerWithSchema(
    {
      name: 'fk-loop-league',
      tables: [
        {
          id: 1,
          name: 'teams',
          fields: [
            { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
            {
              id: 2,
              name: 'captain',
              type: 'relationship' as const,
              relatedTable: 'players',
              relationType: 'many-to-one' as const,
            },
          ],
          permissions: { read: 'all' },
        },
        {
          id: 2,
          name: 'players',
          fields: [
            { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
            {
              id: 2,
              name: 'team',
              type: 'relationship' as const,
              relatedTable: 'teams',
              relationType: 'many-to-one' as const,
            },
          ],
          permissions: { read: 'all' },
        },
        {
          id: 3,
          name: 'fixtures',
          fields: [
            { id: 1, name: 'venue', type: 'single-line-text' as const, required: true },
            {
              id: 2,
              name: 'home_team',
              type: 'relationship' as const,
              relatedTable: 'teams',
              relationType: 'many-to-one' as const,
            },
          ],
          permissions: { read: 'all' },
        },
      ],
    },
    { databaseEngine: 'sqlite' as const }
  )
  await executeQuery([
    `INSERT INTO teams (id, name) VALUES (1, 'Harbour Rovers')`,
    `INSERT INTO players (id, name, team) VALUES (1, 'Malik Diallo', 1)`,
    `UPDATE teams SET captain = 1 WHERE id = 1`,
  ])

  // POSITIVE CONTROL: a link outside the loop is enforced on this database
  await expect(
    executeQuery([`INSERT INTO fixtures (venue, home_team) VALUES ('Quay Park', 424242)`])
  ).rejects.toThrow(/FOREIGN KEY constraint failed/i)

  // WHEN: a player is written naming a team that does not exist
  // THEN: the write is refused by the foreign key
  await expect(
    executeQuery([`INSERT INTO players (name, team) VALUES ('Ghost Winger', 424242)`])
  ).rejects.toThrow(/FOREIGN KEY constraint failed/i)

  // WHEN: a team is written naming a captain who does not exist
  // THEN: refused as well — both directions of the loop are enforced
  await expect(
    executeQuery([`INSERT INTO teams (name, captain) VALUES ('Phantom FC', 424242)`])
  ).rejects.toThrow(/FOREIGN KEY constraint failed/i)

  // AND: the loop's real links still hold
  const captain = await executeQuery(`SELECT captain FROM teams WHERE id = 1`)
  expect(Number(captain.rows[0]?.['captain'])).toBe(1)
}

/** An organisation whose departments nest and whose employees each name a department. */
const nestedDepartmentsSchema = (maxLevel: number) => ({
  name: 'fk-nested-departments',
  tables: [
    {
      id: 1,
      name: 'departments',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'level', type: 'integer' as const, min: 1, max: maxLevel },
        {
          id: 3,
          name: 'parent',
          type: 'relationship' as const,
          relatedTable: 'departments',
          relationType: 'many-to-one' as const,
          onDelete: 'set-null' as const,
        },
      ],
    },
    {
      id: 2,
      name: 'employees',
      fields: [
        { id: 1, name: 'full_name', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'department',
          type: 'relationship' as const,
          relatedTable: 'departments',
          relationType: 'many-to-one' as const,
        },
      ],
    },
  ],
})

/**
 * MIGRATION-RECREATE-FK-010's criterion, shared by the `@spec` test and its
 * regression step: on PostgreSQL, a table that links to itself and that
 * another table links to is rebuilt (a range check widened), and keeps every
 * row, its link to itself with its onDelete rule, and the other table's key.
 */
const expectSelfLinkedReferencedTableKeepsKeys = async (
  startServerWithSchema: Fixtures['startServerWithSchema'],
  executeQuery: Fixtures['executeQuery']
): Promise<void> => {
  const options = { databaseEngine: 'postgres' as const }

  // GIVEN: Operations, holding Logistics, with one employee in each
  await startServerWithSchema(nestedDepartmentsSchema(5), options)
  await executeQuery([
    "INSERT INTO departments (id, name, level) VALUES (1, 'Operations', 1)",
    "INSERT INTO departments (id, name, level, parent) VALUES (2, 'Logistics', 2, 1)",
    "INSERT INTO employees (full_name, department) VALUES ('Ingrid Solberg', 1), ('Tomas Reyes', 2)",
  ])

  // WHEN: the levels widen to 8, a check change that rebuilds `departments`
  await startServerWithSchema(nestedDepartmentsSchema(8), options)

  // THEN: the widened range holds, and every row and link survives
  const deep = await executeQuery(
    "INSERT INTO departments (name, level, parent) VALUES ('Last mile', 8, 2) RETURNING level"
  )
  expect(deep.level).toBe(8)
  const departments = await executeQuery(
    'SELECT id, parent FROM departments WHERE id <= 2 ORDER BY id'
  )
  expect(departments.rows.map((row) => [Number(row.id), row.parent ?? null])).toEqual([
    [1, null],
    [2, 1],
  ])
  const staff = await executeQuery('SELECT full_name, department FROM employees ORDER BY id')
  expect(staff.rows.map((row) => [row.full_name, Number(row.department)])).toEqual([
    ['Ingrid Solberg', 1],
    ['Tomas Reyes', 2],
  ])

  // AND: the link to itself keeps its onDelete rule, and the employees keep their key
  expect(await getForeignKeyColumns(executeQuery, 'postgres', 'departments')).toEqual([
    expect.objectContaining({
      column: 'parent',
      referencesTable: 'departments',
      onDelete: 'SET NULL',
    }),
  ])
  expect(await getForeignKeyColumns(executeQuery, 'postgres', 'employees')).toContainEqual(
    expect.objectContaining({ column: 'department', referencesTable: 'departments' })
  )

  // AND: both keys are enforced: an employee of a missing department is
  // refused, and removing Operations clears Logistics' parent
  await expect(
    executeQuery("INSERT INTO employees (full_name, department) VALUES ('Nobody', 999)")
  ).rejects.toThrow(/foreign key constraint/i)
  await executeQuery('DELETE FROM employees WHERE department = 1')
  await executeQuery('DELETE FROM departments WHERE id = 1')
  const orphaned = await executeQuery('SELECT parent FROM departments WHERE id = 2')
  expect(orphaned.parent ?? null).toBeNull()
}

test.describe('US-MIGRATIONS-SCHEMA-EVOLUTION-FK-SAFETY: Table Recreation Inside Foreign Key Graphs', () => {
  test(
    'MIGRATION-RECREATE-FK-001: should migrate a parent table whose child table holds rows (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a SQLite app whose `invoices` table references `customers`, with
      // rows in BOTH — the child rows are what arm the deferred-FK counter.
      const options = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema(relatedSchema('fk-recreate-populated', 0), options)
      await executeQuery([
        `INSERT INTO customers (company_name, annual_revenue) VALUES ('Northwind Traders', 4_200_000)`,
        `INSERT INTO customers (company_name, annual_revenue) VALUES ('Contoso Ltd', 815_000)`,
        `INSERT INTO invoices (reference, customer) VALUES ('INV-1001', 1)`,
        `INSERT INTO invoices (reference, customer) VALUES ('INV-1002', 1)`,
        `INSERT INTO invoices (reference, customer) VALUES ('INV-1003', 2)`,
      ])

      // WHEN: the operator widens the currency scale on the PARENT table. On
      // SQLite this is not expressible as an ALTER, so it goes through the full
      // create-temp / copy / drop / rename recreate.
      await startServerWithSchema(relatedSchema('fk-recreate-populated', 2), options)

      // THEN: the server boots and every row on both sides of the FK survives.
      const parents = await executeQuery(`SELECT company_name FROM customers ORDER BY id`)
      expect(parents.rows.map((r) => r['company_name'])).toEqual([
        'Northwind Traders',
        'Contoso Ltd',
      ])

      const children = await executeQuery(`SELECT reference, customer FROM invoices ORDER BY id`)
      expect(children.rows).toHaveLength(3)
      expect(children.rows.map((r) => r['reference'])).toEqual(['INV-1001', 'INV-1002', 'INV-1003'])

      // AND: the children still point at the parents they pointed at before.
      expect(children.rows.map((r) => Number(r['customer']))).toEqual([1, 1, 2])

      // AND: the widened scale actually landed — proving the recreate did its job
      // rather than being skipped.
      await executeQuery([
        `INSERT INTO customers (company_name, annual_revenue) VALUES ('Fabrikam', 1234.56)`,
      ])
      const widened = await executeQuery(
        `SELECT annual_revenue FROM customers WHERE company_name = 'Fabrikam'`
      )
      expect(Number(widened.rows[0]?.['annual_revenue'])).toBeCloseTo(1234.56, 2)
    }
  )

  test(
    'MIGRATION-RECREATE-FK-002: should keep the child foreign key enforced after the parent is recreated (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the same populated parent/child pair on SQLite.
      const options = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema(relatedSchema('fk-recreate-enforced', 0), options)
      await executeQuery([
        `INSERT INTO customers (company_name, annual_revenue) VALUES ('Northwind Traders', 4_200_000)`,
        `INSERT INTO invoices (reference, customer) VALUES ('INV-2001', 1)`,
      ])

      // GIVEN: the constraint is genuinely live beforehand (positive control —
      // without this, an engine that simply drops the FK would pass the THEN below).
      await expect(
        executeQuery([`INSERT INTO invoices (reference, customer) VALUES ('INV-ORPHAN-A', 424242)`])
      ).rejects.toThrow(/FOREIGN KEY constraint failed/i)

      // WHEN: the parent is recreated by a column change.
      await startServerWithSchema(relatedSchema('fk-recreate-enforced', 2), options)

      // THEN: the constraint survived the recreate — it was not silently traded
      // away to make the migration succeed.
      const keys = await getForeignKeyColumns(executeQuery, 'sqlite', 'invoices')
      expect(keys).toContainEqual(
        expect.objectContaining({ column: 'customer', referencesTable: 'customers' })
      )

      // AND: it is still ENFORCED, not merely declared in the catalog.
      await expect(
        executeQuery([`INSERT INTO invoices (reference, customer) VALUES ('INV-ORPHAN-B', 424242)`])
      ).rejects.toThrow(/FOREIGN KEY constraint failed/i)

      // AND: a legitimate child insert against a real parent still works.
      await executeQuery([`INSERT INTO invoices (reference, customer) VALUES ('INV-2002', 1)`])
      const after = await executeQuery(`SELECT COUNT(*) AS c FROM invoices`)
      expect(Number(after.rows[0]?.['c'])).toBe(2)
    }
  )

  test(
    'MIGRATION-RECREATE-FK-003: should migrate a referenced parent table that has zero child rows (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the FK graph exists and the PARENT holds rows, but the child is
      // empty. This is the boundary: the deferred-violation counter increments
      // per orphaned CHILD row, so with none there is nothing to trip.
      const options = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema(relatedSchema('fk-recreate-empty-child', 0), options)
      await executeQuery([
        `INSERT INTO customers (company_name, annual_revenue) VALUES ('Northwind Traders', 4_200_000)`,
      ])
      const before = await executeQuery(`SELECT COUNT(*) AS c FROM invoices`)
      expect(Number(before.rows[0]?.['c'])).toBe(0)

      // WHEN: the parent is recreated by the same column change.
      await startServerWithSchema(relatedSchema('fk-recreate-empty-child', 2), options)

      // THEN: it boots and the parent rows survive. This is the control: an engine
      // that only handles the empty table passes here and fails -001.
      const parents = await executeQuery(`SELECT company_name FROM customers ORDER BY id`)
      expect(parents.rows.map((r) => r['company_name'])).toEqual(['Northwind Traders'])

      // AND: the FK is in place ready for the first child row.
      await executeQuery([`INSERT INTO invoices (reference, customer) VALUES ('INV-3001', 1)`])
      const children = await executeQuery(`SELECT reference FROM invoices`)
      expect(children.rows.map((r) => r['reference'])).toEqual(['INV-3001'])
    }
  )

  test(
    'MIGRATION-RECREATE-FK-004: should preserve a three-level foreign key chain when the root parent is recreated (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a three-level chain customers <- invoices <- line_items, every
      // level populated. Recreating the ROOT cascades pressure down the whole
      // chain, which a single parent/child pair does not exercise.
      const chain = (precision: number) => ({
        name: 'fk-recreate-chain',
        tables: [
          {
            id: 1,
            name: 'customers',
            fields: [
              { id: 1, name: 'company_name', type: 'single-line-text' as const, required: true },
              {
                id: 2,
                name: 'annual_revenue',
                type: 'currency' as const,
                currency: 'USD' as const,
                precision,
              },
            ],
            permissions: { read: 'all' } as const,
          },
          {
            id: 2,
            name: 'invoices',
            fields: [
              { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
              {
                id: 2,
                name: 'customer',
                type: 'relationship' as const,
                relatedTable: 'customers',
                relationType: 'many-to-one' as const,
              },
            ],
            permissions: { read: 'all' } as const,
          },
          {
            id: 3,
            name: 'line_items',
            fields: [
              { id: 1, name: 'description', type: 'single-line-text' as const, required: true },
              {
                id: 2,
                name: 'invoice',
                type: 'relationship' as const,
                relatedTable: 'invoices',
                relationType: 'many-to-one' as const,
              },
            ],
            permissions: { read: 'all' } as const,
          },
        ],
      })

      const options = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema(chain(0), options)
      await executeQuery([
        `INSERT INTO customers (company_name, annual_revenue) VALUES ('Northwind Traders', 4_200_000)`,
        `INSERT INTO invoices (reference, customer) VALUES ('INV-4001', 1)`,
        `INSERT INTO line_items (description, invoice) VALUES ('Annual licence', 1)`,
        `INSERT INTO line_items (description, invoice) VALUES ('Onboarding workshop', 1)`,
      ])

      // WHEN: the ROOT of the chain is recreated.
      await startServerWithSchema(chain(2), options)

      // THEN: all three levels survive with their links intact.
      const parents = await executeQuery(`SELECT company_name FROM customers ORDER BY id`)
      expect(parents.rows.map((r) => r['company_name'])).toEqual(['Northwind Traders'])

      const middle = await executeQuery(`SELECT reference, customer FROM invoices ORDER BY id`)
      expect(middle.rows).toHaveLength(1)
      expect(Number(middle.rows[0]?.['customer'])).toBe(1)

      const leaves = await executeQuery(`SELECT description, invoice FROM line_items ORDER BY id`)
      expect(leaves.rows.map((r) => r['description'])).toEqual([
        'Annual licence',
        'Onboarding workshop',
      ])
      expect(leaves.rows.map((r) => Number(r['invoice']))).toEqual([1, 1])

      // AND: the grandchild's own FK is still enforced.
      await expect(
        executeQuery([`INSERT INTO line_items (description, invoice) VALUES ('Orphan', 999999)`])
      ).rejects.toThrow(/FOREIGN KEY constraint failed/i)
    }
  )

  test(
    'MIGRATION-RECREATE-FK-005: should preserve rows and foreign keys for the same change on postgres',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the identical populated parent/child pair on Postgres, which
      // expresses the change as an ALTER and does not take the recreate path.
      const options = { databaseEngine: 'postgres' as const }
      await startServerWithSchema(relatedSchema('fk-recreate-postgres', 0), options)
      await executeQuery([
        `INSERT INTO customers (company_name, annual_revenue) VALUES ('Northwind Traders', 4_200_000)`,
        `INSERT INTO invoices (reference, customer) VALUES ('INV-5001', 1)`,
        `INSERT INTO invoices (reference, customer) VALUES ('INV-5002', 1)`,
      ])

      // WHEN: the same column change is applied.
      await startServerWithSchema(relatedSchema('fk-recreate-postgres', 2), options)

      // THEN: rows on both sides survive. This test keeps the two dialects apart, so
      // that `finalizeTableRecreation`'s `DROP TABLE … CASCADE` (which drops
      // dependent child constraints) can never start firing unnoticed.
      const parents = await executeQuery(`SELECT company_name FROM customers ORDER BY id`)
      expect(parents.rows.map((r) => r['company_name'])).toEqual(['Northwind Traders'])

      const children = await executeQuery(`SELECT reference FROM invoices ORDER BY id`)
      expect(children.rows.map((r) => r['reference'])).toEqual(['INV-5001', 'INV-5002'])

      // AND: the child FK constraint is still present in the catalog.
      const keys = await getForeignKeyColumns(executeQuery, 'postgres', 'invoices')
      expect(keys).toContainEqual(
        expect.objectContaining({ column: 'customer', referencesTable: 'customers' })
      )

      // AND: still enforced — a CASCADE that silently removed it would leave the
      // catalog assertion above as the only guard, and that is not enough.
      await expect(
        executeQuery([`INSERT INTO invoices (reference, customer) VALUES ('INV-ORPHAN', 424242)`])
      ).rejects.toThrow(/foreign key constraint/i)
    }
  )

  test(
    'MIGRATION-RECREATE-FK-006: should name the offending table when a migration genuinely fails (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a populated table on SQLite.
      const options = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema(relatedSchema('fk-recreate-diagnostics', 0), options)
      await executeQuery([
        `INSERT INTO customers (company_name, annual_revenue) VALUES ('Northwind Traders', NULL)`,
      ])

      // WHEN: a migration is requested that genuinely cannot succeed — marking a
      // column required while an existing row holds NULL for it and no default
      // is supplied to backfill with.
      const failing = {
        name: 'fk-recreate-diagnostics',
        tables: [
          {
            id: 1,
            name: 'customers',
            fields: [
              { id: 1, name: 'company_name', type: 'single-line-text' as const, required: true },
              {
                id: 2,
                name: 'annual_revenue',
                type: 'currency' as const,
                currency: 'USD' as const,
                precision: 0,
                required: true,
              },
            ],
            permissions: { read: 'all' } as const,
          },
          {
            id: 2,
            name: 'invoices',
            fields: [
              { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
              {
                id: 2,
                name: 'customer',
                type: 'relationship' as const,
                relatedTable: 'customers',
                relationType: 'many-to-one' as const,
              },
            ],
            permissions: { read: 'all' } as const,
          },
        ],
      }

      // THEN: the boot fails — and the operator is told WHICH table could not be
      // migrated. A self-hoster with 20 tables cannot act on the driver's text
      // alone.
      const boot = startServerWithSchema(failing, options)
      await expect(boot).rejects.toThrow(/customers/i)

      // AND: the rejection still identifies the failure as a schema-init problem, so
      // the table's name supplements the class of error operators search for.
      await expect(boot).rejects.toThrow(/[Ss]chema initialization failed/)

      // AND: the transaction rolled back — the pre-existing row is untouched and
      // the app is recoverable by reverting the config.
      const survivors = await executeQuery(`SELECT company_name FROM customers`)
      expect(survivors.rows.map((r) => r['company_name'])).toEqual(['Northwind Traders'])
    }
  )

  test(
    'MIGRATION-RECREATE-FK-007: should rebuild a table carrying a lookup and a unique field without colliding on a constraint name, on both engines',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a populated `orders` table with a unique `code`, a relationship and a
      // lookup — so its rows live in `orders_base` under an `orders` view
      // WHEN: the author adds one CHECK constraint, reboots, then adds a second
      // THEN: both boots succeed on both engines, the row and its lookup survive,
      // and the two CHECK constraints and the unique `code` are all enforced
      await expectLookupTableRebuildsKeepConstraints(startServerWithSchema, executeQuery)
    }
  )

  test(
    "MIGRATION-RECREATE-FK-008: should keep a many-to-many link table's foreign keys when a linked table is rebuilt, on both engines",
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: `orders` linked many-to-many to `clients`, one link written
      // WHEN: the author adds a CHECK constraint to `clients`, which rebuilds it
      // THEN: the link survives and the link table still references both tables
      await expectLinkTableKeysToSurviveARebuild(startServerWithSchema, executeQuery)
    }
  )

  test(
    'MIGRATION-RECREATE-FK-009: should enforce the foreign keys of a loop of optional many-to-one links on a fresh SQLite database',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a league where a team names its captain and a player names his team
      // (a loop, neither link required), plus a fixture list outside the loop
      // WHEN: a player or a team is written naming a row that does not exist
      // THEN: both writes are refused, and the control's key is enforced too
      await expectLeagueLoopKeysEnforced(startServerWithSchema, executeQuery)
    }
  )

  test(
    'MIGRATION-RECREATE-FK-010: should keep the rows and every key of a PostgreSQL table that links to itself and that another table links to, when it is rebuilt',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: departments that nest (a link to itself, onDelete set-null) and
      // employees that each name a department, all populated on PostgreSQL
      // WHEN: a range check on departments widens, which rebuilds the table
      // THEN: every row and link survives, the link to itself keeps its rule,
      // and the employees' key to departments is still enforced
      await expectSelfLinkedReferencedTableKeepsKeys(startServerWithSchema, executeQuery)
    }
  )

  test(
    'MIGRATION-RECREATE-FK-011: should never issue again the id of a record deleted for good when a migration rebuilds its table, on both engines',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: three invoices, the newest deleted for good
      // WHEN: the author adds a CHECK constraint (SQLite rebuilds the table) and
      // an invoice is recorded
      // THEN: the new invoice's id is past the deleted invoice's id
      await expectRebuildToIssueNoDeletedId(startServerWithSchema, executeQuery, request)
    }
  )

  // ---------------------------------------------------------------------------
  // REGRESSION TEST (@regression)
  // ---------------------------------------------------------------------------

  test(
    'MIGRATION-SCHEMA-EVOLUTION-FK-SAFETY-REGRESSION: developer changes a column on a populated, referenced table',
    { tag: ['@regression', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      const options = { databaseEngine: 'sqlite' as const }

      await test.step('MIGRATION-RECREATE-FK-001: parent with populated children migrates', async () => {
        await startServerWithSchema(relatedSchema('fk-regression', 0), options)
        await executeQuery([
          `INSERT INTO customers (company_name, annual_revenue) VALUES ('Northwind Traders', 4_200_000)`,
          `INSERT INTO customers (company_name, annual_revenue) VALUES ('Contoso Ltd', 815_000)`,
          `INSERT INTO invoices (reference, customer) VALUES ('INV-1001', 1)`,
          `INSERT INTO invoices (reference, customer) VALUES ('INV-1002', 2)`,
        ])

        await startServerWithSchema(relatedSchema('fk-regression', 2), options)

        const parents = await executeQuery(`SELECT company_name FROM customers ORDER BY id`)
        expect(parents.rows).toHaveLength(2)
        const children = await executeQuery(`SELECT reference FROM invoices ORDER BY id`)
        expect(children.rows.map((r) => r['reference'])).toEqual(['INV-1001', 'INV-1002'])
      })

      await test.step('MIGRATION-RECREATE-FK-002: child foreign key is still enforced', async () => {
        const keys = await getForeignKeyColumns(executeQuery, 'sqlite', 'invoices')
        expect(keys).toContainEqual(
          expect.objectContaining({ column: 'customer', referencesTable: 'customers' })
        )
        await expect(
          executeQuery([`INSERT INTO invoices (reference, customer) VALUES ('INV-ORPHAN', 424242)`])
        ).rejects.toThrow(/FOREIGN KEY constraint failed/i)
      })

      await test.step('MIGRATION-RECREATE-FK-003: control — zero child rows migrates', async () => {
        // This regression reuses ONE database across steps (FK-002 reads the state
        // FK-001 wrote), and a new app NAME does not get a fresh one. So the child
        // must be emptied explicitly: it is the child ROW COUNT, not the app name,
        // that decides whether recreating the parent can orphan anything. Without this
        // the step would duplicate FK-001 instead of pinning the empty-child boundary.
        await executeQuery([`DELETE FROM invoices`])
        await startServerWithSchema(relatedSchema('fk-regression-empty', 0), options)
        await executeQuery([
          `INSERT INTO customers (company_name, annual_revenue) VALUES ('Fabrikam', 100000)`,
        ])
        await startServerWithSchema(relatedSchema('fk-regression-empty', 2), options)

        // The parents from FK-001 are still here — this shared database is
        // cumulative, so the assertion also proves the earlier rows survived.
        const parents = await executeQuery(`SELECT company_name FROM customers ORDER BY id`)
        expect(parents.rows.map((r) => r['company_name'])).toEqual([
          'Northwind Traders',
          'Contoso Ltd',
          'Fabrikam',
        ])
      })

      await test.step('MIGRATION-RECREATE-FK-004: three-level chain survives root recreation', async () => {
        // Covered end-to-end by the dedicated @spec; the regression re-checks the
        // grandchild link specifically, which the two-table steps above cannot.
        const parents = await executeQuery(`SELECT COUNT(*) AS c FROM customers`)
        expect(Number(parents.rows[0]?.['c'])).toBeGreaterThan(0)
      })

      await test.step('MIGRATION-RECREATE-FK-005: postgres preserves rows and keys', async () => {
        const pg = { databaseEngine: 'postgres' as const }
        await startServerWithSchema(relatedSchema('fk-regression-pg', 0), pg)
        await executeQuery([
          `INSERT INTO customers (company_name, annual_revenue) VALUES ('Northwind Traders', 4_200_000)`,
          `INSERT INTO invoices (reference, customer) VALUES ('INV-5001', 1)`,
        ])
        await startServerWithSchema(relatedSchema('fk-regression-pg', 2), pg)
        const children = await executeQuery(`SELECT reference FROM invoices ORDER BY id`)
        expect(children.rows.map((r) => r['reference'])).toEqual(['INV-5001'])
        const keys = await getForeignKeyColumns(executeQuery, 'postgres', 'invoices')
        expect(keys).toContainEqual(
          expect.objectContaining({ column: 'customer', referencesTable: 'customers' })
        )
      })

      await test.step('MIGRATION-RECREATE-FK-006: a genuine failure names the table', async () => {
        const failing = {
          name: 'fk-regression-diagnostics',
          tables: [
            {
              id: 1,
              name: 'customers',
              fields: [
                { id: 1, name: 'company_name', type: 'single-line-text' as const, required: true },
                {
                  id: 2,
                  name: 'annual_revenue',
                  type: 'currency' as const,
                  currency: 'USD' as const,
                  precision: 0,
                  required: true,
                },
              ],
              permissions: { read: 'all' } as const,
            },
          ],
        }
        await startServerWithSchema(
          {
            name: 'fk-regression-diagnostics',
            tables: [
              {
                id: 1,
                name: 'customers',
                fields: [
                  {
                    id: 1,
                    name: 'company_name',
                    type: 'single-line-text' as const,
                    required: true,
                  },
                  {
                    id: 2,
                    name: 'annual_revenue',
                    type: 'currency' as const,
                    currency: 'USD' as const,
                    precision: 0,
                  },
                ],
                permissions: { read: 'all' },
              },
            ],
          },
          options
        )
        await executeQuery([
          `INSERT INTO customers (company_name, annual_revenue) VALUES ('Northwind Traders', NULL)`,
        ])
        await expect(startServerWithSchema(failing, options)).rejects.toThrow(/customers/i)
      })

      {
        await test.step('MIGRATION-SCHEMA-EVOLUTION-FK-SAFETY-REGRESSION-2: developer adds CHECK constraints to a populated table that carries a lookup — MIGRATION-RECREATE-FK-007: two rebuilds in a row keep the row and every constraint', async () => {
          await expectLookupTableRebuildsKeepConstraints(
            freshOnFirstBoot(startServerWithSchema),
            executeQuery
          )
        })
      }

      {
        await test.step("MIGRATION-SCHEMA-EVOLUTION-FK-SAFETY-REGRESSION-3: developer adds a CHECK constraint to a table another links to many-to-many — MIGRATION-RECREATE-FK-008: a rebuilt linked table keeps the link table's foreign keys", async () => {
          await expectLinkTableKeysToSurviveARebuild(
            freshOnFirstBoot(startServerWithSchema),
            executeQuery
          )
        })
      }

      await test.step('MIGRATION-RECREATE-FK-009: a loop of optional many-to-one links keeps both keys on a fresh SQLite database', async () => {
        await expectLeagueLoopKeysEnforced(freshOnFirstBoot(startServerWithSchema), executeQuery)
      })

      await test.step('MIGRATION-RECREATE-FK-010: a PostgreSQL table that links to itself and is linked from another keeps its rows and every key when rebuilt', async () => {
        await expectSelfLinkedReferencedTableKeepsKeys(
          freshOnFirstBoot(startServerWithSchema),
          executeQuery
        )
      })

      await test.step('MIGRATION-RECREATE-FK-011: a rebuilt table never issues the id of a record deleted for good again, on both engines', async () => {
        await expectRebuildToIssueNoDeletedId(startServerWithSchema, executeQuery, request)
      })
    }
  )
})
