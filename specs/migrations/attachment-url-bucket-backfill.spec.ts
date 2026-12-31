/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'

// Stays on the spawned server: it boots SQLite, and in-process the first engine a worker boots stays bound to its repositories.

/**
 * E2E Tests for the boot-time repair of `default`-bound attachment URLs
 *
 * Source: src/domain/models/app/buckets/field-bucket.ts
 *
 * UNDER TEST (DEC-073): a `single-attachment` column declaring `storeMetadata:
 * true` persists its file's URL into the row. Databases written by an older
 * release hold `/api/buckets/default/files/<key>` there, whatever bucket the
 * column declares.
 *
 * These specs assert the repair of those rows: a boot-time step that rewrites
 * the stored `url` to name the column's declared bucket — and, since the
 * implicit `default` bucket was hard-renamed to the built-in `system` bucket
 * (a `/api/buckets/default/...` URL now answers 404), rewrites the legacy
 * `default` URL of a column that declares NO bucket to `system`.
 *
 * ── Two things these specs are deliberately shaped around ─────────────────
 *
 * 1. Assertions read the STORED ROW, never the API response. The stored value
 *    is the thing being repaired; an API assertion would also be satisfied by
 *    a read-time recomputation, and so could not tell a backfill from a
 *    formatter.
 * 2. The repair must NOT live inside `executeMigrationSteps`. That path sits
 *    behind a checksum fast-path whose input is only `app.tables`, so an
 *    operator upgrading WITHOUT editing their config skips it entirely —
 *    precisely the install that holds such rows. -001 boots the same config
 *    twice for exactly this reason.
 *
 * Both `@spec` and `@regression` tests are dialect-parameterized via
 * `eachDialect` (the `formula-rollup.spec.ts` precedent, not the usual
 * regression-only rule) because the repair's mechanism is dialect-divergent:
 * the column is `JSONB` under Postgres and JSON-in-TEXT under SQLite, so the
 * value reads back parsed on one dialect and as a raw string on the other.
 */

/** The bucket the attachment columns below declare. */
const BUCKET = 'avatars'

// Storage keys in the shape `buildUploadStorageKey` emits: `<uuid>-<filename>`.
const PORTRAIT_KEY = '3f2504e0-4f89-11d3-9a0c-0305e82c3301-portrait.png'
const RESUME_KEY = '6ba7b810-9dad-11d1-80b4-00c04fd430c8-resume.pdf'
const BADGE_KEY = 'c232ab00-9414-11ec-b909-0242ac120002-badge.png'

/**
 * A key whose FILENAME carries the literal token `default`. Legal, and the
 * reason the repair must anchor on the legacy `/api/buckets/default/files/` prefix
 * rather than string-replacing `default` anywhere in the URL.
 */
const DECOY_KEY = '886313e1-3b8a-5372-9b90-0c9aee199e5d-default-avatar.png'

/**
 * The metadata object `enrichAttachmentMetadata` persists for a
 * `storeMetadata: true` column, as a SQL string literal. Serialized here
 * rather than hand-written so the assertions and the seed cannot drift.
 */
const stored = (
  bucket: string,
  key: string,
  meta: { readonly filename: string; readonly mimeType: string; readonly size: number }
): string =>
  JSON.stringify({
    filename: meta.filename,
    mimeType: meta.mimeType,
    size: meta.size,
    url: `/api/buckets/${bucket}/files/${key}`,
  })

/** The three seeded files, so a seed and its assertion cannot drift apart. */
const PORTRAIT = { filename: 'portrait.png', mimeType: 'image/png', size: 4096 } as const
const RESUME = { filename: 'resume.pdf', mimeType: 'application/pdf', size: 8192 } as const
const BADGE = { filename: 'badge.png', mimeType: 'image/png', size: 1024 } as const
const DECOY = { filename: 'default-avatar.png', mimeType: 'image/png', size: 2048 } as const

/** The stored-cell shape under assertion. */
interface StoredAttachment {
  readonly filename?: string
  readonly mimeType?: string
  readonly size?: number
  readonly url?: string
}

/**
 * Read one attachment cell back as an object, whichever dialect wrote it.
 *
 * Postgres stores the column as `jsonb` and `node-postgres` parses it into an
 * object; SQLite has no `jsonb`, so the JSON comes back verbatim as TEXT.
 * Normalizing here is what lets one assertion serve both dialects.
 *
 * The query must alias the column to `value`.
 */
const readStored = async (
  executeQuery: (sql: string) => Promise<Record<string, unknown>>,
  sql: string
): Promise<StoredAttachment> => {
  const row = await executeQuery(sql)
  const raw = row['value']
  return (typeof raw === 'string' ? JSON.parse(raw) : raw) as StoredAttachment
}

/**
 * Plain-table config. `avatar` binds to a declared bucket; `resume` declares
 * none, so `default` is CORRECT for it. Both carry `storeMetadata: true`, the
 * flag that makes the URL persist at all.
 *
 * The app declares exactly one bucket, and it is the one `avatar` names — so
 * an implementation that fell back to `buckets[0].name` instead of the
 * built-in `system` bucket would corrupt `resume` and fail -003.
 */
const backfillApp = {
  name: 'attachment-backfill-app',
  buckets: [{ name: BUCKET }],
  tables: [
    {
      id: 1,
      name: 'profiles',
      fields: [
        { id: 1, name: 'display_name', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'avatar',
          type: 'single-attachment' as const,
          bucket: BUCKET,
          storeMetadata: true,
        },
        { id: 3, name: 'resume', type: 'single-attachment' as const, storeMetadata: true },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

/**
 * A `teams` parent plus a `members` table carrying a `lookup` field — which is
 * what makes `shouldUseView` materialise `members` as a VIEW whose rows live in
 * the physical table `members_base`.
 */
const viewBackedTables = [
  {
    id: 2,
    name: 'teams',
    fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
    permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
  },
  {
    id: 3,
    name: 'members',
    fields: [
      {
        id: 1,
        name: 'team_id',
        type: 'relationship' as const,
        relatedTable: 'teams',
        relationType: 'many-to-one' as const,
      },
      {
        id: 2,
        name: 'badge',
        type: 'single-attachment' as const,
        bucket: BUCKET,
        storeMetadata: true,
      },
      {
        id: 3,
        name: 'team_name',
        type: 'lookup' as const,
        relationshipField: 'team_id',
        relatedField: 'name',
      },
    ],
    permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
  },
]

/** VIEW-backed config for -004, in isolation. */
const viewBackedApp = {
  name: 'attachment-backfill-view-app',
  buckets: [{ name: BUCKET }],
  tables: viewBackedTables,
}

/**
 * The regression drives ONE database through the whole workflow, so it carries
 * the plain and the view-backed tables together. Booting a narrower config over
 * the same database mid-test would make the schema initializer drop the tables
 * the earlier steps just asserted on.
 */
const regressionApp = {
  name: 'attachment-backfill-app',
  buckets: [{ name: BUCKET }],
  tables: [...backfillApp.tables, ...viewBackedTables],
}

/**
 * Seed one `file_storage_metadata` row as a prior binary wrote it, bypassing
 * the upload path so its `bucket` can carry the retired value `default`.
 * `id` and `created_at` are explicit: on SQLite both are Drizzle `$defaultFn`
 * defaults a raw INSERT bypasses (the `storage` fixture's precedent).
 */
const seedStoredObject = async (
  executeQuery: ExecuteQueryFn,
  dialect: string,
  row: { readonly key: string; readonly filename: string; readonly bucket: string }
): Promise<void> => {
  const sqlite = dialect === 'sqlite'
  const table = sqlite ? 'system_file_storage_metadata' : 'system.file_storage_metadata'
  const marks = sqlite
    ? ['?', '?', '?', '?', '?', '?', '?', '?']
    : ['$1', '$2', '$3', '$4', '$5', '$6', '$7', '$8']
  await executeQuery(
    `INSERT INTO ${table} (id, key, filename, mime_type, size, storage_provider, bucket, created_at)
     VALUES (${marks.join(', ')})`,
    [
      crypto.randomUUID(),
      row.key,
      row.filename,
      'application/pdf',
      8192,
      's3',
      row.bucket,
      sqlite ? Date.now() : new Date().toISOString(),
    ]
  )
}

/** The `bucket` recorded for a stored object, on either dialect. */
const recordedBucket = async (
  executeQuery: ExecuteQueryFn,
  dialect: string,
  key: string
): Promise<unknown> => {
  const table =
    dialect === 'sqlite' ? 'system_file_storage_metadata' : 'system.file_storage_metadata'
  const row = await executeQuery(`SELECT bucket FROM ${table} WHERE key = '${key}'`)
  return row['bucket']
}

eachDialect(
  'US-MIGRATIONS-ATTACHMENT-URL-BUCKET-BACKFILL: Attachment URL bucket backfill',
  (dialect) => {
    test(
      'MIGRATION-ATTACHMENT-URL-BACKFILL-001: should repair a default-bound stored attachment URL on the next boot of an unchanged config',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: `profiles.avatar` declares `bucket: avatars` + `storeMetadata: true`,
        // and a prior binary persisted a metadata object whose `url` names the retired
        // implicit `default` bucket instead.
        await startServerWithSchema(backfillApp, { databaseEngine: dialect })
        await executeQuery(
          `INSERT INTO profiles (display_name, avatar) VALUES ('Alice Marchand', '${stored('default', PORTRAIT_KEY, PORTRAIT)}')`
        )

        // WHEN: the operator restarts on the SAME config. The schema checksum is
        // therefore unchanged, `checkShouldSkipMigration` short-circuits, and
        // `executeMigrationSteps` never runs — so a repair hung off the migration
        // path is skipped here and this assertion fails.
        await startServerWithSchema(backfillApp, { databaseEngine: dialect })

        // THEN: the stored url names the bucket the column declares.
        const avatar = await readStored(
          executeQuery,
          `SELECT avatar AS value FROM profiles WHERE id = 1`
        )
        expect(avatar.url).toBe(`/api/buckets/${BUCKET}/files/${PORTRAIT_KEY}`)

        // AND: the operator's own metadata survives untouched — the repair
        // rewrites `url` and nothing else.
        expect(avatar.filename).toBe(PORTRAIT.filename)
        expect(avatar.mimeType).toBe(PORTRAIT.mimeType)
        expect(avatar.size).toBe(PORTRAIT.size)
      }
    )

    test(
      'MIGRATION-ATTACHMENT-URL-BACKFILL-002: should be idempotent and anchored, leaving an already-correct row byte-identical across boots',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: one stale row, and one row that is ALREADY correctly bound to
        // `avatars` but whose filename carries the literal token `default`.
        await startServerWithSchema(backfillApp, { databaseEngine: dialect })
        await executeQuery(
          `INSERT INTO profiles (display_name, avatar) VALUES ` +
            `('Alice Marchand', '${stored('default', PORTRAIT_KEY, PORTRAIT)}'), ` +
            `('Bruno Keller', '${stored(BUCKET, DECOY_KEY, DECOY)}')`
        )

        // WHEN: the operator boots twice more, so the repair runs over a row it
        // has already repaired once.
        await startServerWithSchema(backfillApp, { databaseEngine: dialect })
        await startServerWithSchema(backfillApp, { databaseEngine: dialect })

        // THEN: the stale row is repaired exactly once — a second application
        // would not produce this exact string.
        const repaired = await readStored(
          executeQuery,
          `SELECT avatar AS value FROM profiles WHERE id = 1`
        )
        expect(repaired.url).toBe(`/api/buckets/${BUCKET}/files/${PORTRAIT_KEY}`)

        // AND: the already-correct row is untouched. An unanchored
        // `replace('default', 'avatars')` would have rewritten its FILENAME to
        // `<uuid>-avatars-avatar.png`, corrupting a URL that pointed at a real file.
        const untouched = await readStored(
          executeQuery,
          `SELECT avatar AS value FROM profiles WHERE id = 2`
        )
        expect(untouched.url).toBe(`/api/buckets/${BUCKET}/files/${DECOY_KEY}`)
        expect(untouched.filename).toBe(DECOY.filename)
      }
    )

    test(
      'MIGRATION-ATTACHMENT-URL-BACKFILL-003: should rebind a column that declares no bucket from the retired default bucket to the built-in system bucket',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: one row carrying both a bucket-BOUND attachment (`avatar`) and an
        // UNBOUND one (`resume`), each written with a legacy `default`-bound
        // url. Both are now wrong: `avatar` belongs to its declared bucket, and
        // `resume` belongs to the built-in `system` bucket that replaced
        // `default` — whose URLs now answer 404.
        await startServerWithSchema(backfillApp, { databaseEngine: dialect })
        await executeQuery(
          `INSERT INTO profiles (display_name, avatar, resume) VALUES ('Chloe Nadeau', ` +
            `'${stored('default', PORTRAIT_KEY, PORTRAIT)}', ` +
            `'${stored('default', RESUME_KEY, RESUME)}')`
        )

        // WHEN: the repair runs.
        await startServerWithSchema(backfillApp, { databaseEngine: dialect })

        // THEN: the bound column is repaired to its declared bucket ...
        const avatar = await readStored(
          executeQuery,
          `SELECT avatar AS value FROM profiles WHERE id = 1`
        )
        expect(avatar.url).toBe(`/api/buckets/${BUCKET}/files/${PORTRAIT_KEY}`)

        // ... and the unbound column now names `system`. The app declares
        // exactly one bucket and it is `avatars`, so an implementation resolving
        // the fallback to `buckets[0].name` fails right here.
        const resume = await readStored(
          executeQuery,
          `SELECT resume AS value FROM profiles WHERE id = 1`
        )
        expect(resume.url).toBe(`/api/buckets/system/files/${RESUME_KEY}`)
      }
    )

    test(
      'MIGRATION-ATTACHMENT-URL-BACKFILL-004: should repair rows of a lookup-bearing table, whose rows live in the base table behind a view',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: `members` carries a `lookup` field, so it is materialised as a
        // VIEW and its rows live in the physical table `members_base`. A stale
        // badge url sits in that base table.
        await startServerWithSchema(viewBackedApp, { databaseEngine: dialect })
        await executeQuery(`INSERT INTO teams (name) VALUES ('Atelier Nord')`)
        await executeQuery(
          `INSERT INTO members_base (team_id, badge) VALUES (1, '${stored('default', BADGE_KEY, BADGE)}')`
        )

        // WHEN: the repair runs.
        await startServerWithSchema(viewBackedApp, { databaseEngine: dialect })

        // THEN: the row in the PHYSICAL table is repaired — the repair resolved
        // the table to `members_base` rather than skipping (or mis-targeting) a
        // relation that is a view.
        const badge = await readStored(
          executeQuery,
          `SELECT badge AS value FROM members_base WHERE id = 1`
        )
        expect(badge.url).toBe(`/api/buckets/${BUCKET}/files/${BADGE_KEY}`)

        // AND: the view still projects the repaired row alongside its lookup,
        // so the repair did not disturb the view that reads over it.
        const throughView = await executeQuery(`SELECT team_name FROM members WHERE id = 1`)
        expect(throughView['team_name']).toBe('Atelier Nord')
      }
    )

    test(
      'MIGRATION-ATTACHMENT-URL-BACKFILL-005: should re-attribute every stored object recorded under the retired default bucket to the system bucket, and leave other buckets alone',
      { tag: ['@spec', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: a database a prior binary filled — one object recorded under
        // the implicit `default` bucket (a resume uploaded through an unbound
        // attachment column) and one recorded under the declared `avatars`.
        // Reads and deletes compare the recorded bucket with the one the URL
        // names, so once `default` is retired an object still recorded under it
        // is reachable through NO bucket at all.
        await startServerWithSchema(backfillApp, { databaseEngine: dialect })
        await seedStoredObject(executeQuery, dialect, {
          key: RESUME_KEY,
          filename: RESUME.filename,
          bucket: 'default',
        })
        await seedStoredObject(executeQuery, dialect, {
          key: PORTRAIT_KEY,
          filename: PORTRAIT.filename,
          bucket: BUCKET,
        })

        // WHEN: the operator restarts on the new binary, config unchanged.
        await startServerWithSchema(backfillApp, { databaseEngine: dialect })

        // THEN: the retired attribution now names the built-in bucket ...
        expect(await recordedBucket(executeQuery, dialect, RESUME_KEY)).toBe('system')

        // ... and the declared bucket's object is untouched — the rewrite is
        // anchored on the exact value `default`, not on "anything not declared".
        expect(await recordedBucket(executeQuery, dialect, PORTRAIT_KEY)).toBe(BUCKET)
      }
    )

    // ── @regression ───────────────────────────────────────────────────────────

    test(
      'MIGRATION-ATTACHMENT-URL-BACKFILL-REGRESSION: operator upgrades over a live database and every stale attachment URL is repaired, once, without collateral',
      { tag: ['@regression', '@domain:migrations'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: a database a prior binary filled — a stale bound attachment
        // alongside a legitimately `default`-bound UNBOUND column, an
        // already-correct row whose filename contains `default`, and a stale row
        // on a VIEW-backed table.
        await startServerWithSchema(regressionApp, { databaseEngine: dialect })
        await executeQuery(
          `INSERT INTO profiles (display_name, avatar, resume) VALUES ` +
            `('Alice Marchand', '${stored('default', PORTRAIT_KEY, PORTRAIT)}', ` +
            `'${stored('default', RESUME_KEY, RESUME)}'), ` +
            `('Bruno Keller', '${stored(BUCKET, DECOY_KEY, DECOY)}', NULL)`
        )
        await executeQuery(`INSERT INTO teams (name) VALUES ('Atelier Nord')`)
        await executeQuery(
          `INSERT INTO members_base (team_id, badge) VALUES (1, '${stored('default', BADGE_KEY, BADGE)}')`
        )

        await test.step('MIGRATION-ATTACHMENT-URL-BACKFILL-001: an unchanged-config restart repairs the stale row and preserves its metadata', async () => {
          // Re-boot: the backfill runs at boot
          await startServerWithSchema(regressionApp, { databaseEngine: dialect })

          const avatar = await readStored(
            executeQuery,
            `SELECT avatar AS value FROM profiles WHERE id = 1`
          )
          expect(avatar.url).toBe(`/api/buckets/${BUCKET}/files/${PORTRAIT_KEY}`)
          expect(avatar.filename).toBe(PORTRAIT.filename)
          expect(avatar.mimeType).toBe(PORTRAIT.mimeType)
          expect(avatar.size).toBe(PORTRAIT.size)
        })

        await test.step('MIGRATION-ATTACHMENT-URL-BACKFILL-004: a lookup-bearing table is repaired in its base table, and its view still reads', async () => {
          const badge = await readStored(
            executeQuery,
            `SELECT badge AS value FROM members_base WHERE id = 1`
          )
          expect(badge.url).toBe(`/api/buckets/${BUCKET}/files/${BADGE_KEY}`)

          const throughView = await executeQuery(`SELECT team_name FROM members WHERE id = 1`)
          expect(throughView['team_name']).toBe('Atelier Nord')
        })

        await test.step('MIGRATION-ATTACHMENT-URL-BACKFILL-003: the unbound column moves from the retired default bucket to system', async () => {
          const resume = await readStored(
            executeQuery,
            `SELECT resume AS value FROM profiles WHERE id = 1`
          )
          expect(resume.url).toBe(`/api/buckets/system/files/${RESUME_KEY}`)
        })

        await test.step('MIGRATION-ATTACHMENT-URL-BACKFILL-005: an object recorded under the retired default bucket is re-attributed to system on restart', async () => {
          await seedStoredObject(executeQuery, dialect, {
            key: RESUME_KEY,
            filename: RESUME.filename,
            bucket: 'default',
          })
          // Re-boot: the backfill runs at boot
          await startServerWithSchema(regressionApp, { databaseEngine: dialect })
          expect(await recordedBucket(executeQuery, dialect, RESUME_KEY)).toBe('system')
        })

        await test.step('MIGRATION-ATTACHMENT-URL-BACKFILL-002: a further boot is a no-op, and the filename containing "default" is never rewritten', async () => {
          // Re-boot: a further boot must be a no-op
          await startServerWithSchema(regressionApp, { databaseEngine: dialect })

          const repaired = await readStored(
            executeQuery,
            `SELECT avatar AS value FROM profiles WHERE id = 1`
          )
          expect(repaired.url).toBe(`/api/buckets/${BUCKET}/files/${PORTRAIT_KEY}`)

          const untouched = await readStored(
            executeQuery,
            `SELECT avatar AS value FROM profiles WHERE id = 2`
          )
          expect(untouched.url).toBe(`/api/buckets/${BUCKET}/files/${DECOY_KEY}`)
          expect(untouched.filename).toBe(DECOY.filename)

          const badge = await readStored(
            executeQuery,
            `SELECT badge AS value FROM members_base WHERE id = 1`
          )
          expect(badge.url).toBe(`/api/buckets/${BUCKET}/files/${BADGE_KEY}`)
        })
      }
    )
  }
)
