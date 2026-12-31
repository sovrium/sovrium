/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Scope-Table Upgrade Idempotency (recreate path FK type threading)
 *
 * Source: src/infrastructure/database/table-operations/migration-utils.ts
 *         (recreateTableWithDataEffect -> generateCreateTableSQL)
 *         src/infrastructure/database/schema/schema-initializer.ts
 *         (applySchemaDefaults -> scopeTables get a TEXT primary key)
 *         src/infrastructure/database/schema-migration/column-detection.ts
 *         (needsIdColumnRecreation)
 *
 * Regression guarantee for a boot over an existing Postgres database: the FIRST
 * boot provisions cleanly, and every SUBSEQUENT boot must too.
 *
 * `applySchemaDefaults` gives every table named in `auth.scopeTables` an implicit
 * `{ type: 'text', field: 'id' }` primary key, so the live `id` column is TEXT. A
 * table that points at it must keep a TEXT foreign-key column when the engine
 * rebuilds it, as when it creates it (APP-TABLES-FK-016). The checksum fast path
 * skips migration on a same-config reboot, so only a config change over a live
 * database exercises this.
 *
 * `-003` pins a second rule: a structurally correct TEXT-keyed scope table is not
 * rebuilt at all. A successful recreate leaves no residue and restores the
 * constraint, so neither a residue check nor a constraint count can see it;
 * `-003` therefore asserts the table's `regclass::oid` is unchanged, which a
 * DROP-and-recreate cannot fake.
 *
 * Postgres-only by construction. SQLite's dynamic typing accepts an INTEGER
 * column referencing a TEXT id, so a SQLite variant could not fail for the stated
 * reason. The harness defaults to Postgres (specs/fixtures/database.ts).
 */

/** A client portal's scope-table pair: `projets` points at `clients`. */
const clients = {
  id: 1,
  name: 'clients',
  // No explicit primaryKey — `auth.scopeTables` grants the implicit TEXT id.
  fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
}

const projets = {
  id: 2,
  name: 'projets',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
    {
      id: 2,
      name: 'client',
      type: 'relationship' as const,
      relatedTable: 'clients',
      relationType: 'many-to-one' as const,
    },
  ],
}

/**
 * A table the later config version adds. Its only role is to change the overall
 * schema checksum so the upgrade boot runs a FULL migration over the (otherwise
 * unchanged) scope tables instead of taking the fast-path skip — the same device
 * MIGRATION-UPGRADE-PATH-001 uses. Appended with a fresh `id` so the existing
 * tables keep their identity (table identity is `id`-keyed).
 */
const notes = {
  id: 3,
  name: 'notes',
  fields: [{ id: 1, name: 'body', type: 'long-text' as const, required: true }],
}

/**
 * A second unrelated table, added by the boot-3 config for the same reason
 * `notes` was added by boot 2: to flip the checksum so the migrate path actually
 * RUNS. Without it boot 3 takes the fast-path skip and asserts nothing about
 * migration behavior.
 */
const tags = {
  id: 4,
  name: 'tags',
  fields: [{ id: 1, name: 'label', type: 'single-line-text' as const, required: true }],
}

// `as const` is load-bearing: AppSchema types `strategies` as a NON-EMPTY tuple
// (`readonly [S, ...S[]]`). Hoisting the object out of the call site loses the
// contextual typing that would infer that, widening it to a plain array.
const auth = {
  strategies: [{ type: 'emailAndPassword' }],
  scopeTables: ['clients', 'projets'],
} as const

/** Boot 1: the version already running. */
const priorVersion = { name: 'partner', auth, tables: [clients, projets] }

/** Boot 2: the upgraded version — same scope tables, one table richer. */
const upgradedVersion = { name: 'partner', auth, tables: [clients, projets, notes] }

/**
 * Boot 3: a further unrelated change. The scope tables are untouched between
 * boot 2 and boot 3 — only `tags` is new — so a correct migrate path has nothing
 * to do to `projets`.
 */
const laterVersion = { name: 'partner', auth, tables: [clients, projets, notes, tags] }

test.describe('US-MIGRATIONS-SCOPE-TABLE-UPGRADE-IDEMPOTENCY: Idempotent re-initialization of scope tables carrying relationship foreign keys', () => {
  test(
    'MIGRATION-SCOPE-TABLE-UPGRADE-001: should start without crashing when a later version re-initializes over scope tables joined by a relationship',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a prior version provisioned two `auth.scopeTables` — `clients`
      // (implicit TEXT id) and `projets`, whose `client` relationship field
      // carries a foreign key to that TEXT id.
      await startServerWithSchema(priorVersion)

      // WHEN: a later version boots against the SAME database. The scope tables
      // are byte-identical, but the app grew a third table, so the checksum
      // differs and a full migration runs over the existing tables.
      await startServerWithSchema(upgradedVersion)

      // THEN: the upgrade boot completed — schema initialization did NOT crash
      // building `projets_migration_temp` with an INTEGER foreign key against a
      // TEXT parent id, and `projets` is still present and queryable.
      const present = await executeQuery(
        `SELECT to_regclass('public.projets') IS NOT NULL AS present`
      )
      expect(present.present).toBe(true)
    }
  )

  test(
    'MIGRATION-SCOPE-TABLE-UPGRADE-002: should preserve prior-version rows and keep the relationship foreign key TEXT-typed and enforced after an upgrade boot',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the prior version provisioned the pair and captured a real
      // client/project relation. Scope-table ids are TEXT, so the seeded ids are
      // strings in the reserved 100+ range.
      await startServerWithSchema(priorVersion)
      await executeQuery(`INSERT INTO clients (id, name) VALUES ('client-100', 'Globex')`)
      await executeQuery(
        `INSERT INTO projets (id, title, client) VALUES ('projet-100', 'Roadmap', 'client-100')`
      )

      // WHEN: the upgrade boot runs a full migration over the existing pair.
      await startServerWithSchema(upgradedVersion)

      // THEN: the project written under the prior version survived, still
      // pointing at its client.
      const row = await executeQuery(`SELECT title, client FROM projets WHERE id = 'projet-100'`)
      expect(row.title).toBe('Roadmap')
      expect(row.client).toBe('client-100')

      // AND: the foreign-key column kept the parent's TEXT type — it was NOT rebuilt
      // as INTEGER.
      const fkColumn = await executeQuery(
        `SELECT data_type FROM information_schema.columns
         WHERE table_name = 'projets' AND column_name = 'client'`
      )
      expect(fkColumn.data_type).toBe('text')

      // AND: referential integrity is still enforced against the TEXT id — a
      // project pointing at a non-existent client is rejected.
      await expect(
        executeQuery(
          `INSERT INTO projets (id, title, client) VALUES ('projet-404', 'Orphan', 'client-404')`
        )
      ).rejects.toThrow(/violates foreign key constraint/i)
    }
  )

  test(
    'MIGRATION-SCOPE-TABLE-UPGRADE-003: should not rebuild an untouched scope table when an unrelated config change forces a migration',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the prior version provisioned the pair, then the upgrade boot
      // re-initialized over it.
      await startServerWithSchema(priorVersion)
      await startServerWithSchema(upgradedVersion)

      // The identity of the physical table, and its foreign-key count, as they
      // stand after the upgrade boot. `regclass::oid` is the table's catalog
      // identity: a DROP-and-recreate mints a new one, a left-alone table keeps
      // it. This is the only observable that distinguishes "did nothing" from
      // "rebuilt it perfectly" — residue and constraint counts cannot, because a
      // SUCCESSFUL recreate cleans up after itself and restores the constraint.
      const beforeOid = await executeQuery(`SELECT 'public.projets'::regclass::oid AS oid`)
      const before = await executeQuery(
        `SELECT count(*)::int AS n FROM pg_constraint
         WHERE conrelid = 'public.projets'::regclass AND contype = 'f'`
      )

      // WHEN: a third boot adds one more unrelated table. The checksum differs
      // again, so the migrate path RUNS — but nothing about `clients` or
      // `projets` changed, so it has no work to do on them.
      await startServerWithSchema(laterVersion)

      // THEN: `projets` was left alone. Its catalog identity is unchanged, so it was
      // never dropped and rebuilt: a TEXT id is no type mismatch on a scope table.
      const afterOid = await executeQuery(`SELECT 'public.projets'::regclass::oid AS oid`)
      expect(String(afterOid.oid)).toBe(String(beforeOid.oid))

      // AND: no recreate residue — the `_migration_temp` scratch table a recreate
      // builds is absent from the catalog.
      const residue = await executeQuery(
        `SELECT to_regclass('public.projets_migration_temp') IS NULL AS clean`
      )
      expect(residue.clean).toBe(true)

      // AND: the relationship foreign key is still exactly the constraint it was —
      // neither dropped by a recreate nor duplicated by re-adding it.
      const after = await executeQuery(
        `SELECT count(*)::int AS n FROM pg_constraint
         WHERE conrelid = 'public.projets'::regclass AND contype = 'f'`
      )
      expect(Number(after.n)).toBe(Number(before.n))
      expect(Number(after.n)).toBeGreaterThan(0)
    }
  )

  // ============================================================================
  // @regression — consolidated upgrade workflow (one boot sequence covering all
  // three acceptance criteria above).
  // ============================================================================
  test(
    'MIGRATION-SCOPE-TABLE-UPGRADE-REGRESSION: operator upgrades over a live scope-table database and the relationship survives intact',
    { tag: ['@regression', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the prior version provisioned the scope-table pair and captured a
      // real client/project relation.
      await startServerWithSchema(priorVersion)
      await executeQuery(`INSERT INTO clients (id, name) VALUES ('client-100', 'Globex')`)
      await executeQuery(
        `INSERT INTO projets (id, title, client) VALUES ('projet-100', 'Roadmap', 'client-100')`
      )

      await test.step('MIGRATION-SCOPE-TABLE-UPGRADE-001: upgrade boot re-initializes over the related scope tables without crashing', async () => {
        await startServerWithSchema(upgradedVersion)

        const present = await executeQuery(
          `SELECT to_regclass('public.projets') IS NOT NULL AS present`
        )
        expect(present.present).toBe(true)
      })

      await test.step('MIGRATION-SCOPE-TABLE-UPGRADE-002: prior rows survive and the foreign key stays TEXT-typed and enforced', async () => {
        const row = await executeQuery(`SELECT title, client FROM projets WHERE id = 'projet-100'`)
        expect(row.title).toBe('Roadmap')
        expect(row.client).toBe('client-100')

        const fkColumn = await executeQuery(
          `SELECT data_type FROM information_schema.columns
           WHERE table_name = 'projets' AND column_name = 'client'`
        )
        expect(fkColumn.data_type).toBe('text')

        await expect(
          executeQuery(
            `INSERT INTO projets (id, title, client) VALUES ('projet-404', 'Orphan', 'client-404')`
          )
        ).rejects.toThrow(/violates foreign key constraint/i)
      })

      await test.step('MIGRATION-SCOPE-TABLE-UPGRADE-003: an unrelated config change forces a migration that does not rebuild the untouched scope table', async () => {
        const beforeOid = await executeQuery(`SELECT 'public.projets'::regclass::oid AS oid`)
        const before = await executeQuery(
          `SELECT count(*)::int AS n FROM pg_constraint
           WHERE conrelid = 'public.projets'::regclass AND contype = 'f'`
        )

        await startServerWithSchema(laterVersion)

        const afterOid = await executeQuery(`SELECT 'public.projets'::regclass::oid AS oid`)
        expect(String(afterOid.oid)).toBe(String(beforeOid.oid))

        const residue = await executeQuery(
          `SELECT to_regclass('public.projets_migration_temp') IS NULL AS clean`
        )
        expect(residue.clean).toBe(true)

        const after = await executeQuery(
          `SELECT count(*)::int AS n FROM pg_constraint
           WHERE conrelid = 'public.projets'::regclass AND contype = 'f'`
        )
        expect(Number(after.n)).toBe(Number(before.n))
        expect(Number(after.n)).toBeGreaterThan(0)
      })
    }
  )
})
