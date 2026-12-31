/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'

/**
 * E2E Tests for Formula Fields That Reference Rollup (View-Only) Fields
 *
 * Source: src/domain/models/app/tables/fields/field-types/advanced/formula-field.ts
 *
 * A `formula` field whose expression references VIEW-ONLY fields (`rollup`/`lookup`/`count`) cannot
 * be a base-table `GENERATED ALWAYS AS (<expr>) STORED` column: those fields exist only in the
 * table's VIEW, as correlated-subquery aliases. Such a formula is computed in the VIEW itself,
 * through layered CTEs.
 * The shape: a parent (factures) with one-to-many children (temps), parent rollups summing the
 * children's numeric fields, a formula over the rollups, and a formula over that formula.
 * NOTE: Both `@spec` and `@regression` tests are dialect-parameterized via `eachDialect` here (not
 * just the regression) because each engine refuses or accepts the misplaced column in its own way,
 * so each is proven on its own.
 */

eachDialect('US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-ROLLUP: Formula Over Rollup', (dialect) => {
  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-ROLLUP-001: should compute a formula that references rollup fields',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: A parent table (factures) with two rollups summing a child
      // table's numeric fields, and a formula computed OVER those rollups.
      await startServerWithSchema(
        {
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'factures',
              fields: [
                { id: 1, name: 'nom', type: 'single-line-text' },
                { id: 2, name: 'prepaid', type: 'decimal' },
                {
                  id: 3,
                  name: 'lignes',
                  type: 'relationship',
                  relatedTable: 'temps',
                  relationType: 'one-to-many',
                  foreignKey: 'facture_id',
                },
                {
                  id: 4,
                  name: 'sum_heures',
                  type: 'rollup',
                  relationshipField: 'lignes',
                  relatedField: 'heures',
                  aggregation: 'sum',
                },
                {
                  id: 5,
                  name: 'sum_minutes',
                  type: 'rollup',
                  relationshipField: 'lignes',
                  relatedField: 'minutes',
                  aggregation: 'sum',
                },
                {
                  id: 6,
                  name: 'total_heures',
                  type: 'formula',
                  formula: 'sum_heures + sum_minutes / 60',
                  resultType: 'decimal',
                },
              ],
              permissions: { read: 'all' },
            },
            {
              id: 2,
              name: 'temps',
              fields: [
                { id: 1, name: 'heures', type: 'integer' },
                { id: 2, name: 'minutes', type: 'integer' },
                {
                  id: 3,
                  name: 'facture_id',
                  type: 'relationship',
                  relatedTable: 'factures',
                  relationType: 'many-to-one',
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        },
        { databaseEngine: dialect }
      )

      // WHEN: Seeding a parent and two child rows (heures: 2, 3 → sum 5;
      // minutes: 0, 0 → sum 0).
      await executeQuery("INSERT INTO factures (nom, prepaid) VALUES ('F-001', 0)")
      await executeQuery(
        'INSERT INTO temps (heures, minutes, facture_id) VALUES (2, 0, 1), (3, 0, 1)'
      )

      // THEN: The formula column is computed in the VIEW and returns the
      // correct numeric value — NOT null/empty.
      // pg returns NUMERIC as a string ('5'), SQLite returns a number (5);
      // Number(x) normalizes both.
      const facture = await executeQuery('SELECT * FROM factures WHERE id = 1')
      expect(facture.total_heures).not.toBeNull()
      expect(Number(facture.total_heures)).toBe(5) // 2 + 3 + (0 + 0) / 60
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-ROLLUP-002: should compute a formula-over-formula referencing a view-computed formula',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: A formula (remaining) that references ANOTHER view-computed
      // formula (total_heures), exercising transitive view-layering.
      await startServerWithSchema(
        {
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'factures',
              fields: [
                { id: 1, name: 'nom', type: 'single-line-text' },
                { id: 2, name: 'prepaid', type: 'decimal' },
                {
                  id: 3,
                  name: 'lignes',
                  type: 'relationship',
                  relatedTable: 'temps',
                  relationType: 'one-to-many',
                  foreignKey: 'facture_id',
                },
                {
                  id: 4,
                  name: 'sum_heures',
                  type: 'rollup',
                  relationshipField: 'lignes',
                  relatedField: 'heures',
                  aggregation: 'sum',
                },
                {
                  id: 5,
                  name: 'sum_minutes',
                  type: 'rollup',
                  relationshipField: 'lignes',
                  relatedField: 'minutes',
                  aggregation: 'sum',
                },
                {
                  id: 6,
                  name: 'total_heures',
                  type: 'formula',
                  formula: 'sum_heures + sum_minutes / 60',
                  resultType: 'decimal',
                },
                {
                  id: 7,
                  name: 'remaining',
                  type: 'formula',
                  formula: 'prepaid - total_heures',
                  resultType: 'decimal',
                },
              ],
              permissions: { read: 'all' },
            },
            {
              id: 2,
              name: 'temps',
              fields: [
                { id: 1, name: 'heures', type: 'integer' },
                { id: 2, name: 'minutes', type: 'integer' },
                {
                  id: 3,
                  name: 'facture_id',
                  type: 'relationship',
                  relatedTable: 'factures',
                  relationType: 'many-to-one',
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        },
        { databaseEngine: dialect }
      )

      // WHEN: prepaid = 10; children heures 2 + 3 = 5, minutes 0 → total = 5.
      await executeQuery("INSERT INTO factures (nom, prepaid) VALUES ('F-002', 10)")
      await executeQuery(
        'INSERT INTO temps (heures, minutes, facture_id) VALUES (2, 0, 1), (3, 0, 1)'
      )

      // THEN: Both the inner and the transitive formula compute correctly.
      const facture = await executeQuery('SELECT * FROM factures WHERE id = 1')
      expect(facture.total_heures).not.toBeNull()
      expect(Number(facture.total_heures)).toBe(5) // 2 + 3
      expect(facture.remaining).not.toBeNull()
      expect(Number(facture.remaining)).toBe(5) // prepaid 10 - total 5
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-ROLLUP-003: should recompute view-computed formulas after a child row is inserted',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: A parent with a formula over a rollup and a starting child set.
      await startServerWithSchema(
        {
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'factures',
              fields: [
                { id: 1, name: 'nom', type: 'single-line-text' },
                { id: 2, name: 'prepaid', type: 'decimal' },
                {
                  id: 3,
                  name: 'lignes',
                  type: 'relationship',
                  relatedTable: 'temps',
                  relationType: 'one-to-many',
                  foreignKey: 'facture_id',
                },
                {
                  id: 4,
                  name: 'sum_heures',
                  type: 'rollup',
                  relationshipField: 'lignes',
                  relatedField: 'heures',
                  aggregation: 'sum',
                },
                {
                  id: 5,
                  name: 'sum_minutes',
                  type: 'rollup',
                  relationshipField: 'lignes',
                  relatedField: 'minutes',
                  aggregation: 'sum',
                },
                {
                  id: 6,
                  name: 'total_heures',
                  type: 'formula',
                  formula: 'sum_heures + sum_minutes / 60',
                  resultType: 'decimal',
                },
              ],
              permissions: { read: 'all' },
            },
            {
              id: 2,
              name: 'temps',
              fields: [
                { id: 1, name: 'heures', type: 'integer' },
                { id: 2, name: 'minutes', type: 'integer' },
                {
                  id: 3,
                  name: 'facture_id',
                  type: 'relationship',
                  relatedTable: 'factures',
                  relationType: 'many-to-one',
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        },
        { databaseEngine: dialect }
      )

      // WHEN: One child (heures 2) exists, the formula reflects it.
      await executeQuery("INSERT INTO factures (nom, prepaid) VALUES ('F-003', 0)")
      await executeQuery('INSERT INTO temps (heures, minutes, facture_id) VALUES (2, 0, 1)')

      const before = await executeQuery('SELECT * FROM factures WHERE id = 1')
      expect(Number(before.total_heures)).toBe(2)

      // WHEN: A second child (heures 3) is inserted, the VIEW recomputes.
      await executeQuery('INSERT INTO temps (heures, minutes, facture_id) VALUES (3, 0, 1)')

      // THEN: The formula reflects the new aggregate (a view recomputes
      // automatically; a stale GENERATED column would not).
      const after = await executeQuery('SELECT * FROM factures WHERE id = 1')
      expect(after.total_heures).not.toBeNull()
      expect(Number(after.total_heures)).toBe(5) // 2 + 3
    }
  )

  // ──────────────────────────────────────────────────────────────────────────
  // `GREATEST` and `LEAST` are formula functions on both engines. SQLite has no function of that
  // name, so the formula is translated for it before the view is created; SQLite resolves function
  // names when a statement runs, not when the view is created, so only a write and a read prove it.
  // The formula here is `GREATEST(0, sum_heures - prepaid)`, whose minuend is a rollup.
  //
  // Both GREATEST branches are asserted (clamped→0 AND pass-through→4) so the
  // test proves the function's SEMANTICS, not merely that the DDL parsed: a
  // translation that always yielded 0 would still fail the second assertion.
  // ──────────────────────────────────────────────────────────────────────────
  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-ROLLUP-004: should compute a GREATEST() formula over a rollup on both dialects',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: A parent table whose overflow formula clamps a rollup-derived
      // difference at zero via GREATEST: the overflow hours of an invoice (billed hours beyond a
      // prepaid block, never negative).
      await startServerWithSchema(
        {
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'factures',
              fields: [
                { id: 1, name: 'nom', type: 'single-line-text' },
                { id: 2, name: 'prepaid', type: 'decimal' },
                {
                  id: 3,
                  name: 'lignes',
                  type: 'relationship',
                  relatedTable: 'temps',
                  relationType: 'one-to-many',
                  foreignKey: 'facture_id',
                },
                {
                  id: 4,
                  name: 'sum_heures',
                  type: 'rollup',
                  relationshipField: 'lignes',
                  relatedField: 'heures',
                  aggregation: 'sum',
                },
                {
                  id: 5,
                  name: 'heures_overflow',
                  type: 'formula',
                  formula: 'GREATEST(0, sum_heures - prepaid)',
                  resultType: 'decimal',
                },
              ],
              permissions: { read: 'all' },
            },
            {
              id: 2,
              name: 'temps',
              fields: [
                { id: 1, name: 'heures', type: 'integer' },
                {
                  id: 2,
                  name: 'facture_id',
                  type: 'relationship',
                  relatedTable: 'factures',
                  relationType: 'many-to-one',
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        },
        { databaseEngine: dialect }
      )

      // WHEN: Two invoices are seeded — one under its prepaid block (5 logged
      // vs 10 prepaid) and one over it (5 logged vs 1 prepaid).
      await executeQuery("INSERT INTO factures (nom, prepaid) VALUES ('F-UNDER', 10)")
      await executeQuery("INSERT INTO factures (nom, prepaid) VALUES ('F-OVER', 1)")
      await executeQuery(
        'INSERT INTO temps (heures, facture_id) VALUES (2, 1), (3, 1), (2, 2), (3, 2)'
      )

      // THEN: GREATEST clamps the under-block invoice to 0 rather than -5.
      const under = await executeQuery('SELECT * FROM factures WHERE id = 1')
      expect(under.heures_overflow).not.toBeNull()
      expect(Number(under.heures_overflow)).toBe(0) // GREATEST(0, 5 - 10)

      // AND: the over-block invoice passes its real overflow through unclamped,
      // proving GREATEST returns the larger operand and not a constant 0.
      const over = await executeQuery('SELECT * FROM factures WHERE id = 2')
      expect(Number(over.heures_overflow)).toBe(4) // GREATEST(0, 5 - 1)
    }
  )
})

eachDialect('APP-TABLES-FIELD-TYPES-FORMULA-ROLLUP-REGRESSION', (dialect) => {
  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-ROLLUP-REGRESSION: user can complete full formula-over-rollup workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // Setup: parent (factures) with rollups, a formula over the rollups, and
      // a formula-over-formula; child (temps) one-to-many.
      await startServerWithSchema(
        {
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'factures',
              fields: [
                { id: 1, name: 'nom', type: 'single-line-text' },
                { id: 2, name: 'prepaid', type: 'decimal' },
                {
                  id: 3,
                  name: 'lignes',
                  type: 'relationship',
                  relatedTable: 'temps',
                  relationType: 'one-to-many',
                  foreignKey: 'facture_id',
                },
                {
                  id: 4,
                  name: 'sum_heures',
                  type: 'rollup',
                  relationshipField: 'lignes',
                  relatedField: 'heures',
                  aggregation: 'sum',
                },
                {
                  id: 5,
                  name: 'sum_minutes',
                  type: 'rollup',
                  relationshipField: 'lignes',
                  relatedField: 'minutes',
                  aggregation: 'sum',
                },
                {
                  id: 6,
                  name: 'total_heures',
                  type: 'formula',
                  formula: 'sum_heures + sum_minutes / 60',
                  resultType: 'decimal',
                },
                {
                  id: 7,
                  name: 'remaining',
                  type: 'formula',
                  formula: 'prepaid - total_heures',
                  resultType: 'decimal',
                },
                {
                  id: 8,
                  name: 'heures_overflow',
                  type: 'formula',
                  formula: 'GREATEST(0, sum_heures - prepaid)',
                  resultType: 'decimal',
                },
              ],
              permissions: { read: 'all' },
            },
            {
              id: 2,
              name: 'temps',
              fields: [
                { id: 1, name: 'heures', type: 'integer' },
                { id: 2, name: 'minutes', type: 'integer' },
                {
                  id: 3,
                  name: 'facture_id',
                  type: 'relationship',
                  relatedTable: 'factures',
                  relationType: 'many-to-one',
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        },
        { databaseEngine: dialect }
      )

      await executeQuery("INSERT INTO factures (nom, prepaid) VALUES ('F-001', 10)")

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-ROLLUP-001: computes a formula that references rollup fields', async () => {
        // WHEN: two children (heures 2, 3) seed the rollups
        await executeQuery(
          'INSERT INTO temps (heures, minutes, facture_id) VALUES (2, 0, 1), (3, 0, 1)'
        )
        // THEN: the formula over the rollups is computed (not null/empty)
        const facture = await executeQuery('SELECT * FROM factures WHERE id = 1')
        expect(facture.total_heures).not.toBeNull()
        expect(Number(facture.total_heures)).toBe(5) // 2 + 3 + 0/60
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-ROLLUP-002: computes a formula-over-formula referencing a view-computed formula', async () => {
        // THEN: the transitive formula (prepaid - total_heures) is computed
        const facture = await executeQuery('SELECT * FROM factures WHERE id = 1')
        expect(facture.remaining).not.toBeNull()
        expect(Number(facture.remaining)).toBe(5) // prepaid 10 - total 5
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-ROLLUP-003: recomputes view-computed formulas after a child row is inserted', async () => {
        // WHEN: a third child (heures 1, minutes 30) is added
        await executeQuery('INSERT INTO temps (heures, minutes, facture_id) VALUES (1, 30, 1)')
        // THEN: both formulas recompute (sum_heures 6, sum_minutes 30 → total 6.5)
        const facture = await executeQuery('SELECT * FROM factures WHERE id = 1')
        expect(facture.total_heures).not.toBeNull()
        expect(Number(facture.total_heures)).toBe(6.5) // 6 + 30/60
        expect(facture.remaining).not.toBeNull()
        expect(Number(facture.remaining)).toBe(3.5) // prepaid 10 - total 6.5
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-ROLLUP-004: computes a GREATEST() formula over a rollup', async () => {
        // THEN: F-001 logged 6h against a 10h prepaid block, so the overflow
        // clamps to 0 rather than going negative.
        const under = await executeQuery('SELECT * FROM factures WHERE id = 1')
        expect(under.heures_overflow).not.toBeNull()
        expect(Number(under.heures_overflow)).toBe(0) // GREATEST(0, 6 - 10)

        // WHEN: a second invoice logs 5h against a 1h prepaid block.
        await executeQuery("INSERT INTO factures (nom, prepaid) VALUES ('F-OVER', 1)")
        await executeQuery('INSERT INTO temps (heures, minutes, facture_id) VALUES (5, 0, 2)')

        // THEN: the real overflow passes through unclamped — proving GREATEST
        // returns the larger operand rather than a constant 0.
        const over = await executeQuery('SELECT * FROM factures WHERE id = 2')
        expect(Number(over.heures_overflow)).toBe(4) // GREATEST(0, 5 - 1)
      })
    }
  )
})
