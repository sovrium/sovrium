/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the `CREATE SCHEMA IF NOT EXISTS` post-processing step.
 *
 * WHY THIS EXISTS
 *
 * The script can become a SILENT NO-OP. Under drizzle v1 a migration is
 * `drizzle/<YYYYMMDDHHMMSS>_<name>/migration.sql`, so a walk reading `drizzle/`
 * one level deep for names ending in `.sql` matches zero files, prints its usual
 * "nothing needed patching" line and exits 0, and the next generated migration
 * carries a bare `CREATE SCHEMA "auth";` that fails on any database where the
 * schema already exists.
 *
 * Two properties are therefore load-bearing and both are pinned here:
 *
 *   1. It FINDS the files. A walk that finds nothing must throw, because
 *      "found nothing" and "nothing needed patching" are indistinguishable in
 *      the output and only one of them is healthy.
 *   2. It is IDEMPOTENT. Released migrations are frozen by
 *      `scripts/drift/check-released-migration-immutability.ts`, and drizzle v1 falls
 *      back to matching legacy `__drizzle_migrations` rows by content hash — so
 *      rewriting an already-correct released file is a gate failure at best and
 *      a boot failure for existing installs at worst.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { addIfNotExistsToSchemas, findMigrationFiles } from './postprocess-drizzle-migrations'

const PROJECT_ROOT = join(import.meta.dir, '..', '..')

describe('addIfNotExistsToSchemas', () => {
  test('patches a bare CREATE SCHEMA statement', () => {
    expect(addIfNotExistsToSchemas('CREATE SCHEMA "auth";\n')).toBe(
      'CREATE SCHEMA IF NOT EXISTS "auth";\n'
    )
  })

  test('patches every schema in a file, not just the first', () => {
    // `0000` declares both `auth` and `system`; a non-global regex would leave
    // the second one bare.
    const out = addIfNotExistsToSchemas('CREATE SCHEMA "auth";\nCREATE SCHEMA "system";\n')
    expect(out).toBe('CREATE SCHEMA IF NOT EXISTS "auth";\nCREATE SCHEMA IF NOT EXISTS "system";\n')
  })

  test('is idempotent — an already-patched statement is untouched', () => {
    // The property that keeps a frozen released migration byte-identical.
    const patched = 'CREATE SCHEMA IF NOT EXISTS "auth";\n'
    expect(addIfNotExistsToSchemas(patched)).toBe(patched)
    expect(addIfNotExistsToSchemas(addIfNotExistsToSchemas(patched))).toBe(patched)
  })

  test('leaves SQL with no CREATE SCHEMA byte-identical', () => {
    const sql = 'CREATE TABLE "contacts" ("id" serial PRIMARY KEY);\n'
    expect(addIfNotExistsToSchemas(sql)).toBe(sql)
  })
})

describe('findMigrationFiles', () => {
  let root: string

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'sovrium-pp-'))
    const put = (relPath: string): void => {
      const abs = join(root, relPath)
      mkdirSync(join(abs, '..'), { recursive: true })
      writeFileSync(abs, '-- sql\n')
    }
    put('20260602205447_icy_northstar/migration.sql')
    put('20260830063526_perpetual_karma/migration.sql')
    put('sqlite/20260602205456_mute_cassandra_nova/migration.sql')
    // Non-migration siblings that must be ignored.
    writeFileSync(join(root, '20260602205447_icy_northstar', 'snapshot.json'), '{}')
  })

  afterAll(() => {
    rmSync(root, { recursive: true, force: true })
  })

  const rel = (paths: readonly string[]): readonly string[] =>
    paths.map((p) => relative(root, p).split(sep).join('/')).toSorted()

  test('finds migration.sql one directory down — the v1 layout', async () => {
    // The regression itself: a flat `.sql` filter returns [] here.
    expect(rel(await findMigrationFiles(root))).toContain(
      '20260602205447_icy_northstar/migration.sql'
    )
  })

  test('excludes the nested sqlite dialect', async () => {
    // SQLite has no schemas to patch, and it is a separate migration set that
    // merely happens to live inside the PostgreSQL directory.
    expect(rel(await findMigrationFiles(root))).toEqual([
      '20260602205447_icy_northstar/migration.sql',
      '20260830063526_perpetual_karma/migration.sql',
    ])
  })

  test('ignores snapshot.json', async () => {
    expect(rel(await findMigrationFiles(root)).every((p) => p.endsWith('/migration.sql'))).toBe(
      true
    )
  })

  test('finds every pg migration in the real tree', async () => {
    // Backstop over the committed tree: this is the number that silently went
    // to zero under the v1 layout.
    const found = await findMigrationFiles(join(PROJECT_ROOT, 'drizzle'))
    expect(found.length).toBeGreaterThan(0)
    expect(found.every((p) => p.endsWith('migration.sql'))).toBe(true)
    expect(found.some((p) => p.includes(`${sep}sqlite${sep}`))).toBe(false)
  })
})
