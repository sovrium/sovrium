/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Adding a Relationship Field Against a Typed Parent Primary Key
 *
 * Source: src/infrastructure/database/schema-migration/column-detection.ts
 *         (buildColumnStatements -> generateColumnDefinition)
 *         src/infrastructure/database/schema-migration/migration-statements.ts
 *         (generateAlterTableStatements — the sole caller)
 *
 * A `relationship` field added to an ALREADY-EXISTING table reaches the database through the
 * incremental `ALTER TABLE … ADD COLUMN` path, not the CREATE path. The foreign-key column must
 * take the type of the referenced table's primary key: a relationship pointing at a TEXT-keyed
 * parent is a TEXT column, or `syncForeignKeyConstraints` cannot build the constraint.
 *
 * The full-recreate path is pinned by `specs/migrations/scope-table-upgrade-idempotency.spec.ts`:
 * the two paths are reached by different config shapes, so they are pinned separately.
 *
 * The parent here is TEXT-keyed implicitly, via `auth.scopeTables`, the usual shape. The child
 * `projets` is deliberately NOT a scope table, so its own `id` stays INTEGER and
 * `needsIdColumnRecreation` is false: the boot takes the incremental ADD COLUMN path rather than
 * the recreate path.
 *
 * Postgres-only by construction: SQLite's dynamic typing accepts an INTEGER column referencing a
 * TEXT id, so the type of the column does not show there. The harness defaults to Postgres.
 */

const clients = {
  id: 1,
  name: 'clients',
  // No explicit primaryKey — `auth.scopeTables` grants the implicit TEXT id.
  fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
}

/** Boot 1 shape: `projets` exists but does not yet reference `clients`. */
const projetsWithoutRelation = {
  id: 2,
  name: 'projets',
  fields: [{ id: 1, name: 'title', type: 'single-line-text' as const, required: true }],
}

/** Boot 2 shape: the same table, grown a many-to-one relationship field. */
const projetsWithRelation = {
  ...projetsWithoutRelation,
  fields: [
    ...projetsWithoutRelation.fields,
    {
      id: 2,
      name: 'client',
      type: 'relationship' as const,
      relatedTable: 'clients',
      relationType: 'many-to-one' as const,
    },
  ],
}

// Only `clients` is scoped — `projets` keeps an INTEGER id so the migration
// takes the ADD COLUMN path, not the recreate path.
//
// `as const` is load-bearing: AppSchema types `strategies` as a NON-EMPTY tuple
// (`readonly [S, ...S[]]`). Hoisting the object out of the call site loses the
// contextual typing that would infer that, widening it to a plain array.
const auth = {
  strategies: [{ type: 'emailAndPassword' }],
  scopeTables: ['clients'],
} as const

const beforeRelation = { name: 'partner', auth, tables: [clients, projetsWithoutRelation] }
const afterRelation = { name: 'partner', auth, tables: [clients, projetsWithRelation] }

test.describe('US-MIGRATIONS-SCHEMA-EVOLUTION-ADD-RELATIONSHIP: Add Relationship Field FK Type', () => {
  test(
    'MIGRATION-EVOLUTION-ADD-RELATIONSHIP-001: should add a relationship column typed to match a TEXT-keyed parent primary key',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a live database where `clients` is a scope table (implicit TEXT
      // id) and `projets` exists without any reference to it.
      await startServerWithSchema(beforeRelation)

      // WHEN: the config grows a many-to-one relationship from `projets` to
      // `clients`, and the app re-boots over that same database.
      await startServerWithSchema(afterRelation)

      // THEN: the boot completed and the new column was sized to the parent's TEXT
      // id — not to INTEGER.
      const fkColumn = await executeQuery(
        `SELECT data_type FROM information_schema.columns
         WHERE table_name = 'projets' AND column_name = 'client'`
      )
      expect(fkColumn.data_type).toBe('text')
    }
  )

  test(
    'MIGRATION-EVOLUTION-ADD-RELATIONSHIP-002: should make the newly added relationship foreign key usable and enforced',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a live database with a scope-table `clients` holding a real row,
      // and a `projets` table that does not yet reference it.
      await startServerWithSchema(beforeRelation)
      await executeQuery(`INSERT INTO clients (id, name) VALUES ('client-100', 'Globex')`)
      await executeQuery(`INSERT INTO projets (title) VALUES ('Legacy project')`)

      // WHEN: the relationship field is added and the app re-boots.
      await startServerWithSchema(afterRelation)

      // THEN: the pre-existing row survived the column addition.
      const legacy = await executeQuery(`SELECT title FROM projets WHERE title = 'Legacy project'`)
      expect(legacy.title).toBe('Legacy project')

      // AND: the new foreign key accepts a real parent id.
      const linked = await executeQuery(
        `INSERT INTO projets (title, client) VALUES ('Roadmap', 'client-100') RETURNING client`
      )
      expect(linked.client).toBe('client-100')

      // AND: referential integrity is enforced against the TEXT parent id.
      await expect(
        executeQuery(`INSERT INTO projets (title, client) VALUES ('Orphan', 'client-404')`)
      ).rejects.toThrow(/violates foreign key constraint/i)
    }
  )

  // ============================================================================
  // @regression — one boot sequence covering both acceptance criteria.
  // ============================================================================
  test(
    'MIGRATION-SCHEMA-EVOLUTION-ADD-RELATIONSHIP-REGRESSION: developer links two existing tables and the new foreign key works against a TEXT-keyed parent',
    { tag: ['@regression', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a live database with an unrelated `clients` scope table and a
      // populated `projets` table.
      await startServerWithSchema(beforeRelation)
      await executeQuery(`INSERT INTO clients (id, name) VALUES ('client-100', 'Globex')`)
      await executeQuery(`INSERT INTO projets (title) VALUES ('Legacy project')`)

      await test.step('MIGRATION-EVOLUTION-ADD-RELATIONSHIP-001: the added relationship column matches the TEXT-keyed parent primary key', async () => {
        await startServerWithSchema(afterRelation)

        const fkColumn = await executeQuery(
          `SELECT data_type FROM information_schema.columns
           WHERE table_name = 'projets' AND column_name = 'client'`
        )
        expect(fkColumn.data_type).toBe('text')
      })

      await test.step('MIGRATION-EVOLUTION-ADD-RELATIONSHIP-002: existing rows survive and the new foreign key is usable and enforced', async () => {
        const legacy = await executeQuery(
          `SELECT title FROM projets WHERE title = 'Legacy project'`
        )
        expect(legacy.title).toBe('Legacy project')

        const linked = await executeQuery(
          `INSERT INTO projets (title, client) VALUES ('Roadmap', 'client-100') RETURNING client`
        )
        expect(linked.client).toBe('client-100')

        await expect(
          executeQuery(`INSERT INTO projets (title, client) VALUES ('Orphan', 'client-404')`)
        ).rejects.toThrow(/violates foreign key constraint/i)
      })
    }
  )
})
