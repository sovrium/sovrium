/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Post-processing step chained after `drizzle-kit generate` (see the
 * `db:generate` script in package.json).
 *
 * drizzle-kit emits bare `CREATE SCHEMA "x";` statements with no
 * `IF NOT EXISTS` clause, and offers no config flag to change that. A manual
 * edit to a generated migration is therefore reverted on the next regeneration.
 * This script reapplies the `IF NOT EXISTS` rewrite every time, keeping the
 * change durable.
 *
 * LAYOUT: since drizzle v1 a migration is a DIRECTORY —
 * `drizzle/<YYYYMMDDHHMMSS>_<name>/migration.sql` — not a flat
 * `drizzle/<NNNN>_<tag>.sql`. The walk is recursive for that reason. A flat
 * `readdir` filtered on `.sql` (what this script did under v0) matches ZERO
 * files in the v1 layout, so it does not fail — it succeeds while doing
 * nothing, and the next generated migration silently ships without
 * `IF NOT EXISTS`. That is the failure this recursion exists to prevent, and
 * why `main` throws when it finds no candidates at all.
 *
 * `drizzle/sqlite/` is excluded: SQLite has no schemas, so it has no
 * `CREATE SCHEMA` to patch, and it is a separate dialect that merely happens
 * to be nested inside the PostgreSQL migration directory.
 *
 * IDEMPOTENCE is load-bearing, not a nicety. Released migrations are frozen
 * (`scripts/drift/check-released-migration-immutability.ts`), so a rewrite of an
 * already-correct file is a gate failure at best and, because drizzle v1 falls
 * back to matching legacy rows by content hash, a boot failure at worst. The
 * negative lookahead below guarantees the no-op, and `main` writes only when
 * the content actually changed.
 */

import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'

const MIGRATIONS_DIR = join(import.meta.dir, '..', '..', 'drizzle')

/** Nested sibling dialect — SQLite has no schemas, so nothing to patch. */
const EXCLUDED_DIRS = new Set(['sqlite'])

/**
 * Absolute paths of every `migration.sql` under the PostgreSQL migration tree.
 *
 * Recursive because a v1 migration lives one directory down; `drizzle/sqlite/`
 * is skipped at the top level.
 */
export const findMigrationFiles = async (dir: string, depth = 0): Promise<readonly string[]> => {
  const entries = await readdir(dir, { withFileTypes: true })
  const nested = await Promise.all(
    entries.map(async (entry): Promise<readonly string[]> => {
      if (entry.isDirectory()) {
        if (depth === 0 && EXCLUDED_DIRS.has(entry.name)) return []
        return findMigrationFiles(join(dir, entry.name), depth + 1)
      }
      return entry.isFile() && entry.name === 'migration.sql' ? [join(dir, entry.name)] : []
    })
  )
  return nested.flat()
}

/**
 * Rewrite bare `CREATE SCHEMA "x";` statements to
 * `CREATE SCHEMA IF NOT EXISTS "x";`.
 *
 * Must be idempotent: running it on already-patched SQL must NOT produce
 * `CREATE SCHEMA IF NOT EXISTS IF NOT EXISTS "x"`. Only schema names of the
 * form `"<quoted identifier>"` are targeted.
 */
export const addIfNotExistsToSchemas = (sql: string): string =>
  // Negative lookahead skips already-patched statements (idempotent); the `g`
  // flag rewrites every schema, since `0000` declares both `auth` and `system`.
  sql.replace(/CREATE SCHEMA (?!IF NOT EXISTS )("[^"]+")/g, 'CREATE SCHEMA IF NOT EXISTS $1')

const main = async (): Promise<void> => {
  const files = await findMigrationFiles(MIGRATIONS_DIR)

  // A zero-file walk means the layout moved under this script, which would make
  // it a silent no-op rather than a failure. Refuse instead.
  if (files.length === 0) {
    throw new Error(
      'postprocess-drizzle-migrations: found no drizzle/**/migration.sql to inspect. ' +
        'The migration layout has changed; this script would silently patch nothing.'
    )
  }

  const results = await Promise.all(
    files.map(async (path) => {
      const original = await readFile(path, 'utf8')
      const patched = addIfNotExistsToSchemas(original)
      // Write only on a real change: released migrations are frozen, and an
      // unconditional rewrite would touch mtimes and risk a byte-level diff.
      if (patched === original) return false
      await writeFile(path, patched, 'utf8')
      console.log(
        `Patched CREATE SCHEMA statements in ${relative(join(import.meta.dir, '..', '..'), path)}`
      )
      return true
    })
  )

  if (!results.some(Boolean)) {
    console.log(
      `postprocess-drizzle-migrations: no CREATE SCHEMA statements needed patching (${files.length} files inspected).`
    )
  }
}

// Guarded so importing this module (from its unit test) never rewrites a
// committed migration. Every real invocation is `bun run <this file>`, chained
// after `drizzle-kit generate` by the `db:generate` script.
if (import.meta.main) {
  await main()
}
