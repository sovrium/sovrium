/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'

/**
 * E2E Tests for Table-Creation Dependency Ordering with View-Backed Parents
 *
 * Source: src/infrastructure/database/schema/schema-dependency-sorting.ts
 *
 * The table-creation dependency sort builds its edges from the relationship fields that create a
 * foreign key only: `many-to-one` / `one-to-one`, plus a relationship with no explicit
 * `relationType` (`relationshipFieldCreatesForeignKey`). A `one-to-many` field creates NO foreign
 * key (the FK is on the child side), so it adds no edge, and a child's real `many-to-one` edge
 * child->parent makes no CYCLE with it.
 * When the parent is VIEW-backed (it carries a rollup/lookup/count, so it is physically split into
 * a base table `<parent>_base` plus a VIEW `<parent>`), the base table must be created before the
 * child, even when the CHILD is declared first: the child's `CREATE TABLE` says `REFERENCES
 * <parent>_base(id)`. PostgreSQL refuses a forward FK reference at CREATE TABLE; SQLite tolerates
 * it, hence the `eachDialect` wrapper below.
 *
 * The decisive assertion is that `startServerWithSchema` resolves (schema
 * initializes). The spec then inserts a parent row + child rows and asserts the
 * rollup aggregates, proving the FK + view actually work end to end.
 */

eachDialect('US-TABLES-RELATIONSHIPS: View-backed parent table ordering', (dialect) => {
  // ==========================================================================
  // @spec test - on both dialects (see the header).
  // ==========================================================================

  test(
    'APP-TABLES-FK-017: should initialize schema when a view-backed parent (rollup) is declared after its FK-referencing child',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a view-backed parent `invoices` (it carries a SUM rollup over
      // child `entries`, so it is split into `invoices_base` + view `invoices`)
      // plus a `one-to-many` relationship field to the child; the CHILD
      // `entries` is declared FIRST and holds the real `many-to-one` FK
      // `invoice` -> `invoices`. Child-first declaration is the hard order: `invoices_base` must
      // still be created before the child's FK to it.
      //
      // WHEN: the server boots and initializes the schema.
      //
      // THEN: schema initialization must succeed (server boots).
      await startServerWithSchema(
        {
          name: 'test-app',
          tables: [
            // CHILD declared BEFORE the parent (deterministic bad-order trigger).
            {
              id: 1,
              name: 'entries',
              fields: [
                { id: 1, name: 'hours', type: 'integer' },
                {
                  id: 2,
                  name: 'invoice',
                  type: 'relationship',
                  relatedTable: 'invoices',
                  relationType: 'many-to-one',
                },
              ],
              permissions: { read: 'all' },
            },
            // PARENT: view-backed because of the rollup; also has a
            // one-to-many relationship field to the child (which must add no dependency edge).
            {
              id: 2,
              name: 'invoices',
              fields: [
                { id: 1, name: 'label', type: 'single-line-text' },
                {
                  id: 2,
                  name: 'entries',
                  type: 'relationship',
                  relatedTable: 'entries',
                  relationType: 'one-to-many',
                  foreignKey: 'invoice',
                },
                {
                  id: 3,
                  name: 'total_hours',
                  type: 'rollup',
                  relationshipField: 'entries',
                  relatedField: 'hours',
                  aggregation: 'sum',
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        },
        { databaseEngine: dialect }
      )

      // AND: the FK + view actually work end to end -- insert a parent row and
      // two child rows that reference it, then read the rollup back.
      await executeQuery("INSERT INTO invoices (label) VALUES ('INV-001')")
      await executeQuery('INSERT INTO entries (hours, invoice) VALUES (3, 1), (5, 1)')

      // THEN: the rollup view aggregates the child hours for the parent row.
      const invoice = await executeQuery('SELECT * FROM invoices WHERE id = 1')
      // Number() normalizes pg decimal-as-string vs sqlite numeric.
      expect(Number(invoice.total_hours)).toBe(8)

      // AND: a parent with no children rolls up to 0.
      await executeQuery("INSERT INTO invoices (label) VALUES ('INV-002')")
      const empty = await executeQuery('SELECT * FROM invoices WHERE id = 2')
      expect(Number(empty.total_hours)).toBe(0)

      // AND: the child FK is enforced (rejects orphan child row).
      await expect(
        executeQuery('INSERT INTO entries (hours, invoice) VALUES (1, 999)')
      ).rejects.toThrow(/foreign key constraint/i)
    }
  )
})

// ============================================================================
// @regression test - OPTIMIZED integration workflow (one test.step per @spec id)
// Wrapped in eachDialect so the order is proven on both.
// ============================================================================

eachDialect('APP-TABLES-FK-VIEW-ORDERING-REGRESSION', (dialect) => {
  test(
    'APP-TABLES-FK-VIEW-ORDERING-REGRESSION: view-backed parent declared after FK-child boots and rolls up on both dialects',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      await test.step('Setup: boot server with child-first, view-backed-parent schema', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'entries',
                fields: [
                  { id: 1, name: 'hours', type: 'integer' },
                  {
                    id: 2,
                    name: 'invoice',
                    type: 'relationship',
                    relatedTable: 'invoices',
                    relationType: 'many-to-one',
                  },
                ],
                permissions: { read: 'all' },
              },
              {
                id: 2,
                name: 'invoices',
                fields: [
                  { id: 1, name: 'label', type: 'single-line-text' },
                  {
                    id: 2,
                    name: 'entries',
                    type: 'relationship',
                    relatedTable: 'entries',
                    relationType: 'one-to-many',
                    foreignKey: 'invoice',
                  },
                  {
                    id: 3,
                    name: 'total_hours',
                    type: 'rollup',
                    relationshipField: 'entries',
                    relatedField: 'hours',
                    aggregation: 'sum',
                  },
                ],
                permissions: { read: 'all' },
              },
            ],
          },
          { databaseEngine: dialect }
        )
      })

      await test.step('APP-TABLES-FK-017: schema initializes, rollup computes, FK is enforced', async () => {
        await executeQuery("INSERT INTO invoices (label) VALUES ('INV-001')")
        await executeQuery('INSERT INTO entries (hours, invoice) VALUES (3, 1), (5, 1)')

        const invoice = await executeQuery('SELECT * FROM invoices WHERE id = 1')
        expect(Number(invoice.total_hours)).toBe(8)

        await executeQuery("INSERT INTO invoices (label) VALUES ('INV-002')")
        const empty = await executeQuery('SELECT * FROM invoices WHERE id = 2')
        expect(Number(empty.total_hours)).toBe(0)

        await expect(
          executeQuery('INSERT INTO entries (hours, invoice) VALUES (1, 999)')
        ).rejects.toThrow(/foreign key constraint/i)
      })
    }
  )
})
