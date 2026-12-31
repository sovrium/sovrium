/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'

/**
 * E2E Tests for a VIEW-backed table that is ALSO a rollup SOURCE.
 *
 * Source:
 *   - src/infrastructure/database/schema/schema-dependency-sorting.ts
 *     (sortTablesByViewDependencies)
 *   - src/infrastructure/database/schema/schema-initializer.ts (createAllViews)
 *   - src/infrastructure/database/lookup/lookup-view-write-columns.ts (getBaseFields)
 *
 * A table carrying a lookup/rollup/count field is materialized as a base table
 * `<table>_base` plus a VIEW `<table>`. This spec pins the case where such a VIEW-backed table is
 * ALSO the lookup/rollup/count SOURCE for ANOTHER view:
 *
 *   - `sessions` is VIEW-backed (it carries a `lookup` -> `projects`), AND it is
 *     the rollup source for `invoices` (which SUMs `sessions.hours`/`minutes`).
 *   - `sessions` also has a row-local `formula` column `hours_decimal`
 *     (`hours + minutes / 60`) -> a `GENERATED ALWAYS AS (...) STORED` base
 *     column on Postgres.
 *   - `sessions` holds a FK column TO `invoices` (`invoice`), so the FK
 *     topological sort orders `sessions` AFTER `invoices`, while the VIEW BODY
 *     dependency points the opposite way (`invoices` reads `FROM sessions`).
 *
 * Two rules this pins, both checked by PostgreSQL alone (SQLite defers the validation and boots
 * either way):
 * Rule 1 (view-creation ordering): views are created in the order their bodies read each other, not
 * in FK order, so `sessions` exists before `CREATE VIEW invoices` reads it.
 * Rule 2 (generated columns): the `sessions` view's INSTEAD OF INSERT/UPDATE trigger leaves out the
 * `GENERATED` column `hours_decimal`, which PostgreSQL refuses a value for.
 *
 * The decisive assertion is that `startServerWithSchema` resolves (schema initializes -> Rule 1).
 * The spec then INSERTs/UPDATEs through the VIEW-backed source (-> Rule 2) and reads the consumer
 * rollup back (-> the whole point: a view-backed rollup source aggregates correctly).
 */

// The schema is identical across both blocks; declared once as a factory so the
// @spec and @regression tests stay byte-identical.
const buildSchema = () => ({
  name: 'test-app',
  tables: [
    // Base table the `sessions` lookup reads from (a plain, non-view table so we
    // isolate the view-on-view edge to sessions -> invoices).
    {
      id: 1,
      name: 'projects',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: { read: 'all' } as const,
    },
    // CONSUMER view (declared BEFORE the source to make the bad FK ordering
    // deterministic): view-backed because of the SUM rollups over `sessions`.
    {
      id: 2,
      name: 'invoices',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const },
        { id: 2, name: 'prepaid_hours', type: 'decimal' as const, default: 0 },
        {
          id: 3,
          name: 'sessions',
          type: 'relationship' as const,
          relatedTable: 'sessions',
          relationType: 'one-to-many' as const,
          reciprocalField: 'invoice',
        },
        {
          id: 4,
          name: 'sum_hours',
          type: 'rollup' as const,
          relationshipField: 'sessions',
          relatedField: 'hours',
          aggregation: 'sum' as const,
        },
        {
          id: 5,
          name: 'sum_minutes',
          type: 'rollup' as const,
          relationshipField: 'sessions',
          relatedField: 'minutes',
          aggregation: 'sum' as const,
        },
        {
          // View-computed formula over the rollups (self-consistency check on
          // Postgres; SQLite degrades formula auto-compute so it is only read
          // there via the raw rollups above).
          id: 6,
          name: 'consumed_hours',
          type: 'formula' as const,
          formula: 'sum_hours + sum_minutes / 60',
          resultType: 'decimal' as const,
          format: '0.00',
        },
      ],
      permissions: { read: 'all' } as const,
    },
    // SOURCE: VIEW-backed (via the `project_name` lookup) AND the rollup source
    // for `invoices`. Carries a FK column TO `invoices` (opposite of the view
    // body dependency) plus a row-local GENERATED formula column.
    {
      id: 3,
      name: 'sessions',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'hours', type: 'integer' as const, default: 0 },
        { id: 3, name: 'minutes', type: 'integer' as const, default: 0 },
        {
          // Row-local formula -> GENERATED ALWAYS column on Postgres. It must NOT
          // be written by the view's INSTEAD OF trigger (Rule 2).
          id: 4,
          name: 'hours_decimal',
          type: 'formula' as const,
          formula: 'hours + minutes / 60',
          resultType: 'decimal' as const,
          format: '0.00',
        },
        {
          id: 5,
          name: 'project',
          type: 'relationship' as const,
          relatedTable: 'projects',
          relationType: 'many-to-one' as const,
        },
        {
          // FK to the CONSUMER — this is what pushes `sessions` after `invoices`
          // in FK-topological order while the view body points the other way.
          id: 6,
          name: 'invoice',
          type: 'relationship' as const,
          relatedTable: 'invoices',
          relationType: 'many-to-one' as const,
        },
        {
          // Makes `sessions` VIEW-backed (the crux: a view-backed rollup source).
          id: 7,
          name: 'project_name',
          type: 'lookup' as const,
          relationshipField: 'project',
          relatedField: 'name',
        },
      ],
      permissions: { read: 'all' } as const,
    },
  ],
})

/**
 * A rental shop whose two tables read each other without a loop: a customer sums
 * and counts what its rentals still owe (`left_to_pay`, a formula over the
 * payments rollup, which exists only in the rentals view), and a rental copies
 * its customer's name, a stored column. Only the customers view reads a view.
 */
const customersTable = {
  id: 1,
  name: 'customers',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const },
    {
      id: 2,
      name: 'rentals',
      type: 'relationship' as const,
      relatedTable: 'rentals',
      relationType: 'one-to-many' as const,
      foreignKey: 'customer',
    },
    {
      id: 3,
      name: 'owed',
      type: 'rollup' as const,
      relationshipField: 'rentals',
      relatedField: 'left_to_pay',
      aggregation: 'sum' as const,
    },
    {
      id: 4,
      name: 'unpaid_rentals',
      type: 'count' as const,
      relationshipField: 'rentals',
      filters: { field: 'left_to_pay', operator: 'greaterThan' as const, value: 0 },
    },
  ],
  permissions: { read: 'all' } as const,
}

const rentalsTable = {
  id: 2,
  name: 'rentals',
  fields: [
    { id: 1, name: 'reference', type: 'single-line-text' as const },
    { id: 2, name: 'price', type: 'integer' as const },
    {
      id: 3,
      name: 'customer',
      type: 'relationship' as const,
      relatedTable: 'customers',
      relationType: 'many-to-one' as const,
    },
    {
      id: 4,
      name: 'customer_name',
      type: 'lookup' as const,
      relationshipField: 'customer',
      relatedField: 'name',
    },
    {
      id: 5,
      name: 'payments',
      type: 'relationship' as const,
      relatedTable: 'payments',
      relationType: 'one-to-many' as const,
      foreignKey: 'rental',
    },
    {
      id: 6,
      name: 'paid',
      type: 'rollup' as const,
      relationshipField: 'payments',
      relatedField: 'amount',
      aggregation: 'sum' as const,
    },
    {
      id: 7,
      name: 'left_to_pay',
      type: 'formula' as const,
      formula: 'price - paid',
      resultType: 'number' as const,
    },
  ],
  permissions: { read: 'all' } as const,
}

const paymentsTable = {
  id: 3,
  name: 'payments',
  fields: [
    { id: 1, name: 'amount', type: 'integer' as const },
    {
      id: 2,
      name: 'rental',
      type: 'relationship' as const,
      relatedTable: 'rentals',
      relationType: 'many-to-one' as const,
    },
  ],
  permissions: { read: 'all' } as const,
}

eachDialect('US-TABLES-RELATIONSHIPS: View-backed table that is a rollup source', (dialect) => {
  // ==========================================================================
  // @spec tests
  // ==========================================================================

  test(
    'APP-TABLES-VIEW-ROLLUP-SOURCE-001: a view-backed table that is a rollup source boots, accepts writes, and its consumer rollup aggregates',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN + WHEN: the server boots and initializes the schema. THEN it succeeds: the `sessions`
      // view is created before the `invoices` view that reads it (Rule 1).
      await startServerWithSchema(buildSchema(), { databaseEngine: dialect })

      // A project (base) + a consumer invoice with 10 prepaid hours.
      await executeQuery("INSERT INTO projects (name) VALUES ('Website')")
      await executeQuery("INSERT INTO invoices (label, prepaid_hours) VALUES ('INV-001', 10)")

      // WHEN: two sessions are written THROUGH the view-backed source, attributed
      // to invoice 1. The trigger leaves the generated column out (Rule 2).
      await executeQuery(
        "INSERT INTO sessions (title, hours, minutes, project, invoice) VALUES ('S1', 2, 30, 1, 1)"
      )
      await executeQuery(
        "INSERT INTO sessions (title, hours, minutes, project, invoice) VALUES ('S2', 1, 0, 1, 1)"
      )

      // THEN: the consumer rollup aggregates the source rows. `sum_*` are raw
      // integer rollups computed in the VIEW body on BOTH dialects.
      // Number() normalizes pg decimal-as-string vs sqlite numeric.
      const invoice = await executeQuery('SELECT * FROM invoices WHERE id = 1')
      expect(Number(invoice.sum_hours)).toBe(3) // 2 + 1
      expect(Number(invoice.sum_minutes)).toBe(30) // 30 + 0

      // AND: an invoice with no sessions rolls up to 0.
      await executeQuery("INSERT INTO invoices (label, prepaid_hours) VALUES ('INV-002', 4)")
      const empty = await executeQuery('SELECT * FROM invoices WHERE id = 2')
      expect(Number(empty.sum_hours)).toBe(0)

      if (dialect === 'postgres') {
        // AND (Postgres): the row-local GENERATED formula self-computes on INSERT
        // (2 + 30/60 = 2.5). SQLite degrades formula auto-compute to NULL, so it is asserted on
        // Postgres only; the dialect-robust proof is the rollup above.
        const s1 = await executeQuery("SELECT * FROM sessions WHERE title = 'S1'")
        expect(Number(s1.hours_decimal)).toBe(2.5)

        // AND (Postgres): the consumer's view-computed formula over the rollups
        // (3 + 30/60 = 3.5) resolves too — proving formula-over-rollup works on a
        // view whose SOURCE is itself a view.
        expect(Number(invoice.consumed_hours)).toBe(3.5)
      }
    }
  )

  // The `customer_name` lookup reads the customers' stored rows, not their view,
  // so only the customers view waits for another. A real loop is refused when the
  // config is read: APP-TABLES-FIELD-TYPES-LOOKUP-015.
  test(
    'APP-TABLES-VIEW-ROLLUP-SOURCE-002: a table summing a computed field of a table that copies a stored column back boots, whichever is declared first, and both read the right values',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      const declarations = [
        { first: 'customers', tables: [customersTable, rentalsTable, paymentsTable] },
        { first: 'rentals', tables: [rentalsTable, paymentsTable, customersTable] },
      ]
      for (const { first, tables } of declarations) {
        // GIVEN: the rental shop, with one of the two tables declared first
        await startServerWithSchema(
          { name: 'rental-shop', tables },
          { databaseEngine: dialect, freshDatabase: true }
        )

        // WHEN: a customer has two rentals, one half paid and one settled
        await executeQuery("INSERT INTO customers (name) VALUES ('Atelier Brume')")
        await executeQuery(
          "INSERT INTO rentals (reference, price, customer) VALUES ('R-101', 300, 1)"
        )
        await executeQuery(
          "INSERT INTO rentals (reference, price, customer) VALUES ('R-102', 100, 1)"
        )
        await executeQuery('INSERT INTO payments (amount, rental) VALUES (120, 1), (100, 2)')

        // THEN: the customer reads what is still owed, and on how many rentals
        const customer = await executeQuery('SELECT * FROM customers WHERE id = 1')
        expect(Number(customer.owed), `${first} first: owed`).toBe(180)
        expect(Number(customer.unpaid_rentals), `${first} first: unpaid rentals`).toBe(1)

        // AND: each rental reads its customer's name and what is left to pay
        const rentals = await executeQuery(
          'SELECT reference, customer_name, left_to_pay FROM rentals ORDER BY id'
        )
        expect(
          rentals.rows.map((row) => [row.reference, row.customer_name, Number(row.left_to_pay)]),
          `${first} first: rentals`
        ).toEqual([
          ['R-101', 'Atelier Brume', 180],
          ['R-102', 'Atelier Brume', 0],
        ])

        // WHEN: the rest of the first rental is paid
        await executeQuery('INSERT INTO payments (amount, rental) VALUES (180, 1)')

        // THEN: the customer owes nothing
        const settled = await executeQuery('SELECT * FROM customers WHERE id = 1')
        expect(Number(settled.owed), `${first} first: settled`).toBe(0)
        expect(Number(settled.unpaid_rentals), `${first} first: none unpaid`).toBe(0)
      }
    }
  )
})

// ============================================================================
// @regression test — OPTIMIZED integration workflow (one test.step per @spec id)
// Wrapped in eachDialect: exercises boot + write + rollup + UPDATE on BOTH
// dialects. The UPDATE step proves the INSTEAD OF UPDATE trigger also excludes
// the generated column (Rule 2 holds for UPDATE too).
// ============================================================================

eachDialect('APP-TABLES-VIEW-ROLLUP-SOURCE-REGRESSION', (dialect) => {
  test(
    'APP-TABLES-VIEW-ROLLUP-SOURCE-REGRESSION: view-backed rollup source boots, accepts INSERT/UPDATE through its view, and the consumer rollup re-aggregates on both dialects',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      await test.step('Setup: boot server with a view-backed rollup source (declared after its FK-consumer)', async () => {
        await startServerWithSchema(buildSchema(), { databaseEngine: dialect })
        await executeQuery("INSERT INTO projects (name) VALUES ('Website')")
        await executeQuery("INSERT INTO invoices (label, prepaid_hours) VALUES ('INV-001', 10)")
      })

      await test.step('APP-TABLES-VIEW-ROLLUP-SOURCE-001: writes succeed and the consumer rollup aggregates', async () => {
        await executeQuery(
          "INSERT INTO sessions (title, hours, minutes, project, invoice) VALUES ('S1', 2, 30, 1, 1)"
        )
        await executeQuery(
          "INSERT INTO sessions (title, hours, minutes, project, invoice) VALUES ('S2', 1, 0, 1, 1)"
        )

        const invoice = await executeQuery('SELECT * FROM invoices WHERE id = 1')
        expect(Number(invoice.sum_hours)).toBe(3)
        expect(Number(invoice.sum_minutes)).toBe(30)
      })

      await test.step('UPDATE through the view succeeds (generated column excluded) and the rollup re-aggregates', async () => {
        // Raising S1 to 4 h must NOT trip `column "hours_decimal" can only be
        // updated to DEFAULT` — the INSTEAD OF UPDATE trigger omits the
        // generated column. The invoice rollup then reflects 4 + 1 = 5 hours.
        await executeQuery("UPDATE sessions SET hours = 4 WHERE title = 'S1'")

        const invoice = await executeQuery('SELECT * FROM invoices WHERE id = 1')
        expect(Number(invoice.sum_hours)).toBe(5)
        expect(Number(invoice.sum_minutes)).toBe(30)
      })

      await test.step('APP-TABLES-VIEW-ROLLUP-SOURCE-002: a table summing a computed field of a table that copies a stored column back boots, whichever is declared first', async () => {
        for (const [declared, tables] of [
          ['customers first', [customersTable, rentalsTable, paymentsTable]],
          ['rentals first', [rentalsTable, paymentsTable, customersTable]],
        ] as const) {
          await startServerWithSchema(
            { name: 'rental-shop', tables },
            { databaseEngine: dialect, freshDatabase: true }
          )
          await executeQuery("INSERT INTO customers (name) VALUES ('Atelier Brume')")
          await executeQuery(
            "INSERT INTO rentals (reference, price, customer) VALUES ('R-101', 300, 1)"
          )
          await executeQuery('INSERT INTO payments (amount, rental) VALUES (120, 1)')

          const customer = await executeQuery('SELECT * FROM customers WHERE id = 1')
          expect(Number(customer.owed), `${declared}: owed`).toBe(180)
          expect(Number(customer.unpaid_rentals), `${declared}: unpaid`).toBe(1)
          const rental = await executeQuery('SELECT * FROM rentals WHERE id = 1')
          expect(rental.customer_name).toBe('Atelier Brume')
          expect(Number(rental.left_to_pay)).toBe(180)
        }
      })
    }
  )
})
