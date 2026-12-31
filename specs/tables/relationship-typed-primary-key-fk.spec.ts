/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

/**
 * E2E Tests for Relationship FK against typed (TEXT/UUID) primary keys
 *
 * Source: src/infrastructure/database/sql/sql-type-mappings.ts (relationship -> INTEGER)
 *         src/infrastructure/database/sql/sql-key-constraints.ts (generateRelationshipConstraint)
 *         src/infrastructure/database/schema/schema-initializer.ts (applySchemaDefaults, scopeTables -> TEXT pk)
 *
 * The foreign-key COLUMN of a `relationship` field of `relationType: 'many-to-one'` takes the type
 * of the referenced table's primary key. PostgreSQL refuses a key whose two columns differ in type;
 * SQLite, dynamically typed, does not.
 *
 * The parent gets a TEXT id two ways:
 *   1. Explicit `primaryKey: { type: 'text' }` (or `{ type: 'uuid' }`).
 *   2. Implicit — the parent is in `auth.scopeTables`; `applySchemaDefaults`
 *      auto-assigns it `{ type: 'text', field: 'id' }` (the case an app meets without
 *      writing it).
 *
 * `resolveRelationshipColumnType` (sql-column-generators.ts) resolves the FK column type from the
 * referenced table's `primaryKey.type` via the `tablePrimaryKeyTypes` map, falling back to the
 * field-type map (`relationship: 'INTEGER'` in `sql-type-mappings.ts`) only when the related table
 * is unknown.
 */

test.describe('US-TABLES-RELATIONSHIPS: Relationship FK against typed primary keys', () => {
  // ==========================================================================
  // @spec tests
  // ==========================================================================

  test(
    'APP-TABLES-FK-015: should resolve FK column type for parent with explicit TEXT/UUID primary key',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a parent table with an explicit TEXT primary key, and a child
      //        table with a many-to-one relationship field referencing it.
      // WHEN: the schema initializes on Postgres.
      // THEN: schema init succeeds (no "cannot be implemented" FK error) and the
      //       FK is usable — a child row can reference a real parent text id.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'organizations',
            // Explicit TEXT primary key — the id column is TEXT, not INTEGER.
            primaryKey: { type: 'text', field: 'id' },
            fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
            permissions: { read: 'all' },
          },
          {
            id: 2,
            name: 'memberships',
            fields: [
              { id: 1, name: 'label', type: 'single-line-text' },
              {
                id: 2,
                name: 'organization_id',
                type: 'relationship',
                relatedTable: 'organizations',
                relationType: 'many-to-one',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // The FK column must match the parent's TEXT id type — not INTEGER.
      const fkColumn = await executeQuery(
        `SELECT data_type FROM information_schema.columns
         WHERE table_name = 'memberships' AND column_name = 'organization_id'`
      )
      expect(fkColumn.rows[0]).toMatchObject({ data_type: 'text' })

      // The FK actually works: insert a parent with a string id, then a child
      // referencing it. A real parent id must be accepted.
      await executeQuery(`INSERT INTO organizations (id, name) VALUES ('org-1', 'Acme')`)
      const child = await executeQuery(
        `INSERT INTO memberships (label, organization_id) VALUES ('owner', 'org-1') RETURNING organization_id`
      )
      expect(child.rows[0]).toMatchObject({ organization_id: 'org-1' })

      // Referential integrity is enforced: a non-existent parent id is rejected.
      await expect(
        executeQuery(`INSERT INTO memberships (label, organization_id) VALUES ('ghost', 'org-404')`)
      ).rejects.toThrow(/violates foreign key constraint/)
    }
  )

  test(
    'APP-TABLES-FK-016: should resolve FK column type for scope-table parent with implicit TEXT primary key',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a parent table listed in `auth.scopeTables` (so applySchemaDefaults
      //        auto-assigns it a TEXT primary key) with NO explicit primaryKey,
      //        and a child table with a many-to-one relationship FK to it.
      //        This is the implicit case: the config never names the id type.
      // WHEN: the schema initializes on Postgres.
      // THEN: schema init succeeds and the FK is usable against the implicit
      //       TEXT id.
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          scopeTables: ['clients'],
        },
        tables: [
          {
            id: 1,
            name: 'clients',
            // No explicit primaryKey — scopeTables grants an implicit TEXT id.
            fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
          },
          {
            id: 2,
            name: 'projets',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              {
                id: 2,
                name: 'client',
                type: 'relationship',
                relatedTable: 'clients',
                relationType: 'many-to-one',
              },
            ],
          },
        ],
      })

      // The implicit scope-table parent id is TEXT, so the FK column must be TEXT.
      const fkColumn = await executeQuery(
        `SELECT data_type FROM information_schema.columns
         WHERE table_name = 'projets' AND column_name = 'client'`
      )
      expect(fkColumn.rows[0]).toMatchObject({ data_type: 'text' })

      // The FK actually works against the implicit text id.
      await executeQuery(`INSERT INTO clients (id, name) VALUES ('client-1', 'Globex')`)
      const child = await executeQuery(
        `INSERT INTO projets (title, client) VALUES ('Roadmap', 'client-1') RETURNING client`
      )
      expect(child.rows[0]).toMatchObject({ client: 'client-1' })

      // Referential integrity is enforced against the implicit text id.
      await expect(
        executeQuery(`INSERT INTO projets (title, client) VALUES ('Orphan', 'client-404')`)
      ).rejects.toThrow(/violates foreign key constraint/)
    }
  )

  // ==========================================================================
  // @regression test — ONE optimized workflow, one test.step per @spec ID
  // ==========================================================================

  test(
    'APP-TABLES-FK-TYPED-PK-REGRESSION: user can complete full typed-primary-key relationship FK workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      await test.step('Setup: start server with explicit-TEXT-PK parent and scope-table parent, each with a many-to-one child FK', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            scopeTables: ['clients'],
          },
          tables: [
            // Explicit TEXT primary key parent + child FK
            {
              id: 1,
              name: 'organizations',
              primaryKey: { type: 'text', field: 'id' },
              fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
            },
            {
              id: 2,
              name: 'memberships',
              fields: [
                { id: 1, name: 'label', type: 'single-line-text' },
                {
                  id: 2,
                  name: 'organization_id',
                  type: 'relationship',
                  relatedTable: 'organizations',
                  relationType: 'many-to-one',
                },
              ],
            },
            // Implicit TEXT primary key (scopeTables) parent + child FK
            {
              id: 3,
              name: 'clients',
              fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
            },
            {
              id: 4,
              name: 'projets',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                {
                  id: 2,
                  name: 'client',
                  type: 'relationship',
                  relatedTable: 'clients',
                  relationType: 'many-to-one',
                },
              ],
            },
          ],
        })
      })

      await test.step('APP-TABLES-FK-015: FK column type resolves to TEXT for explicit TEXT/UUID parent PK and FK is usable', async () => {
        const fkColumn = await executeQuery(
          `SELECT data_type FROM information_schema.columns
           WHERE table_name = 'memberships' AND column_name = 'organization_id'`
        )
        expect(fkColumn.rows[0]).toMatchObject({ data_type: 'text' })

        await executeQuery(`INSERT INTO organizations (id, name) VALUES ('org-1', 'Acme')`)
        const child = await executeQuery(
          `INSERT INTO memberships (label, organization_id) VALUES ('owner', 'org-1') RETURNING organization_id`
        )
        expect(child.rows[0]).toMatchObject({ organization_id: 'org-1' })

        await expect(
          executeQuery(
            `INSERT INTO memberships (label, organization_id) VALUES ('ghost', 'org-404')`
          )
        ).rejects.toThrow(/violates foreign key constraint/)
      })

      await test.step('APP-TABLES-FK-016: FK column type resolves to TEXT for scope-table implicit parent PK and FK is usable', async () => {
        const fkColumn = await executeQuery(
          `SELECT data_type FROM information_schema.columns
           WHERE table_name = 'projets' AND column_name = 'client'`
        )
        expect(fkColumn.rows[0]).toMatchObject({ data_type: 'text' })

        await executeQuery(`INSERT INTO clients (id, name) VALUES ('client-1', 'Globex')`)
        const child = await executeQuery(
          `INSERT INTO projets (title, client) VALUES ('Roadmap', 'client-1') RETURNING client`
        )
        expect(child.rows[0]).toMatchObject({ client: 'client-1' })

        await expect(
          executeQuery(`INSERT INTO projets (title, client) VALUES ('Orphan', 'client-404')`)
        ).rejects.toThrow(/violates foreign key constraint/)
      })
    }
  )
})
