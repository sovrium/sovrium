/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  DUPLICATE_ACCOUNT_IDENTITY_ROWS,
  dropReleasedBaseline,
  queryBaseline,
  seedBaselineRows,
  seedReleasedBaseline,
} from '@/specs/helpers/released-baseline'

/**
 * E2E Tests for the boot upgrade over a POPULATED previous-release database
 *
 * Source: src/infrastructure/database/storage-bucket-backfill.ts
 *
 * ## What these prove
 *
 * `boot-migration-ordering.spec.ts` boots over a previous-release database that
 * is EMPTY, so it proves the migration set drains and the app serves. It cannot say
 * anything about an operator's ROWS, and rows are where upgrades actually go
 * wrong: a value the new schema cannot hold, a column added with no backfill,
 * an object whose owner the new shape now demands and the old data never
 * recorded.
 *
 * `migrate-upgrade-path.test.ts` populates the same baseline, but it calls
 * `runMigrations` directly. Two things only a BOOT can answer live here:
 *
 *  - **Repairs the migrator deliberately does not do.** `perpetual_karma`
 *    adds `file_storage_metadata.bucket` with no backfill, because attribution
 *    needs the app CONFIG (which bucket a column declares) and a
 *    `drizzle/<migration>/migration.sql` file has none. Recovery is a boot step —
 *    `runDeferredStartupMaintenance` → `runStorageBucketBackfill`. Reads and
 *    deletes fail CLOSED on an unattributed object, so an upgrade that skipped
 *    this step would leave every pre-existing attachment and avatar
 *    permanently unreadable while the app looked healthy.
 *  - **What the operator is handed when the upgrade must refuse.** The
 *    pre-flight guards are covered against `runMigrations` (unit) and against
 *    `sovrium migrate --check` (`specs/cli/migrate-command.spec.ts`). Neither
 *    is the path a Procfile takes: `web: bin/sovrium start` makes migrating and
 *    booting the same action, so the refusal has to survive as far as the boot
 *    and still name the offending rows.
 *
 * ## Postgres only, deliberately
 *
 * `seedReleasedBaseline` provisions a database on the E2E Postgres container —
 * there is no SQLite equivalent, and the fixture tree it applies is the `pg`
 * one. The SQLite lane for populated upgrades therefore lives in
 * `migrate-upgrade-path.test.ts`, which always runs it. Stated rather than
 * implied: these specs make no claim about SQLite.
 *
 * ## Never regenerate the fixtures
 *
 * The seeded baseline is a byte-verbatim copy of the v0.22.2 tag, in the layout
 * that tag shipped: flat `<NNNN>_<label>.sql` files under a `meta/_journal.json`,
 * which is what the helper's legacy writer replays. Leaving it in that layout is
 * what makes the boot under test perform the one-time v0 → v1 bookkeeping-table
 * upgrade a real install performs exactly once — convert it and every spec here
 * goes green while proving nothing. Rows go in at runtime through
 * `seedBaselineRows`, never by editing a fixture.
 */

/** The bucket `buildIssuedAvatarUrl` mints URLs into (`avatar-url.ts`). */
const AVATAR_BUCKET = 'avatars'

/** An object the app can still name: an avatar, reachable from `auth.user.image`. */
const RECOVERABLE_KEY = 'avatars/2025/ada-portrait.png'

/**
 * An object nothing references. It is the ACCEPTED residual of failing closed —
 * an orphan, or something written to the object store out of band — and the
 * backfill must leave it alone rather than guess an owner for it.
 */
const ORPHAN_KEY = 'legacy/2024/unreferenced.bin'

/** Two users an operator already had, one of them carrying an issued avatar URL. */
const OPERATOR_ROWS: readonly string[] = [
  `INSERT INTO "auth"."user" (id, name, email, image)
     VALUES ('ada', 'Ada Lovelace', 'ada@example.com', '/api/buckets/${AVATAR_BUCKET}/files/${RECOVERABLE_KEY}')`,
  `INSERT INTO "auth"."user" (id, name, email)
     VALUES ('grace', 'Grace Hopper', 'grace@example.com')`,
  `INSERT INTO "auth"."account" (id, account_id, provider_id, user_id)
     VALUES ('ada-password', 'ada', 'credential', 'ada')`,
  `INSERT INTO "auth"."account" (id, account_id, provider_id, user_id)
     VALUES ('grace-google', '99887766', 'google', 'grace')`,
  `INSERT INTO "system"."file_storage_metadata"
     (id, key, filename, mime_type, size, storage_provider)
     VALUES ('avatar-object', '${RECOVERABLE_KEY}', 'ada-portrait.png', 'image/png', 8192, 'local')`,
  `INSERT INTO "system"."file_storage_metadata"
     (id, key, filename, mime_type, size, storage_provider)
     VALUES ('orphan-object', '${ORPHAN_KEY}', 'unreferenced.bin', 'application/octet-stream', 12, 'local')`,
]

/**
 * The minimum auth-enabled config an operator runs. `avatars` is declared
 * because a real install that issued an avatar URL had to declare it — the
 * upload route requires it — not because the recovery reads it: avatar
 * attribution comes from `auth.user.image`, which is why an avatar is
 * recoverable even for a config that has since dropped the bucket.
 */
const operatorApp = {
  name: 'upgrading-operator-app',
  // `as const` on the WHOLE object, not per-field: `auth.strategies` is a
  // non-empty TUPLE in AppSchema, so a widened `[...]` array does not satisfy it.
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [{ name: AVATAR_BUCKET }],
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [{ id: 1, name: 'body', type: 'long-text', required: true }],
    },
  ],
} as const

/** The `bucket` a stored object was attributed to, or `null`. */
const bucketOf = async (databaseUrl: string, key: string): Promise<string | null> => {
  const row = await queryBaseline<{ bucket: string | null }>(
    databaseUrl,
    `SELECT bucket FROM "system"."file_storage_metadata" WHERE key = '${key}'`
  )
  return row.bucket
}

/** Ada's connection to a registered client, given before a connection could be read only. */
const PRE_CHOICE_CONSENT_ROWS = [
  `INSERT INTO "auth"."oauth_client" (id, client_id, redirect_uris)
     VALUES ('ledger-client', 'ledger-sync', ARRAY['http://localhost:33418/callback'])`,
  `INSERT INTO "auth"."oauth_consent" (id, user_id, client_id, scopes)
     VALUES ('ada-ledger-consent', 'ada', 'ledger-sync', ARRAY['openid', 'offline_access'])`,
] as const

test.describe('US-MIGRATIONS-POPULATED-UPGRADE-PATH: An operator upgrade over a database that holds real rows preserves and repairs them', () => {
  test(
    "MIGRATION-POPULATED-UPGRADE-001: should carry an operator's existing users and accounts through the upgrade boot with the identity the new schema requires",
    { tag: ['@spec', '@domain:migrations'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a database at the v0.22.2 schema holding two users and their
      // accounts — one password credential, one social login.
      const databaseUrl = await seedReleasedBaseline()

      try {
        await seedBaselineRows(databaseUrl, OPERATOR_ROWS)

        // Pre-condition: `issuer` genuinely does not exist yet, so the
        // assertions below cannot pass vacuously against a column that was
        // already correct.
        const before = await queryBaseline<{ present: boolean }>(
          databaseUrl,
          `SELECT EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema='auth' AND table_name='account' AND column_name='issuer') AS present`
        )
        expect(before.present).toBe(false)

        // WHEN: the operator replaces the binary and restarts over that database.
        await startServerWithSchema(operatorApp, { rawDatabaseUrl: databaseUrl })
        const response = await page.goto('/')
        expect(response?.status()).toBe(200)

        // THEN: both rows are still there — an upgrade may not lose an account.
        const counts = await queryBaseline<{ users: number; accounts: number }>(
          databaseUrl,
          `SELECT (SELECT count(*)::int FROM "auth"."user") AS users,
                  (SELECT count(*)::int FROM "auth"."account") AS accounts`
        )
        expect(counts.users).toBe(2)
        expect(counts.accounts).toBe(2)

        // AND: each carries the issuer its own writer would use. A row whose
        // issuer is wrong — or left NULL — is invisible to credential lookups,
        // so the person it belongs to cannot sign in and nothing errors.
        const credential = await queryBaseline<{ issuer: string | null }>(
          databaseUrl,
          `SELECT issuer FROM "auth"."account" WHERE id = 'ada-password'`
        )
        expect(credential.issuer).toBe('local:credential')

        const social = await queryBaseline<{ issuer: string | null }>(
          databaseUrl,
          `SELECT issuer FROM "auth"."account" WHERE id = 'grace-google'`
        )
        expect(social.issuer).toBe('local:oauth:google')

        const unbackfilled = await queryBaseline<{ n: number }>(
          databaseUrl,
          `SELECT count(*)::int AS n FROM "auth"."account" WHERE issuer IS NULL`
        )
        expect(unbackfilled.n).toBe(0)
      } finally {
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'MIGRATION-POPULATED-UPGRADE-002: should attribute a stored object the config can still name to its bucket during the upgrade boot, and leave an unreferenced one alone',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a v0.22.2 database holding two stored objects written before
      // `file_storage_metadata.bucket` existed — an avatar `auth.user.image`
      // still points at, and one nothing references.
      const databaseUrl = await seedReleasedBaseline()

      try {
        await seedBaselineRows(databaseUrl, OPERATOR_ROWS)

        // WHEN: the operator upgrades.
        await startServerWithSchema(operatorApp, { rawDatabaseUrl: databaseUrl })

        // THEN: the avatar is attributed to the bucket its issued URL names.
        // The migration alone cannot do this — `perpetual_karma` adds it with no
        // backfill, asserted directly in `migrate-upgrade-path.test.ts` — so a
        // value here is evidence the boot-time recovery ran over real rows.
        // Without it the object is unreadable: reads fail closed on an
        // unattributed key rather than serving it through whichever bucket a
        // caller happens to name.
        expect(await bucketOf(databaseUrl, RECOVERABLE_KEY)).toBe(AVATAR_BUCKET)

        // AND: the unreferenced object keeps no owner. This is the positive
        // control for the assertion above: a recovery that attributed
        // everything to a default would satisfy the avatar check while
        // silently inventing an owner — and an invented owner is a permission
        // decision, since the bucket name selects the row that gates the
        // download.
        expect(await bucketOf(databaseUrl, ORPHAN_KEY)).toBeNull()
      } finally {
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'MIGRATION-POPULATED-UPGRADE-003: should refuse the upgrade boot and change nothing when the operator database holds rows the new schema rejects',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a v0.22.2 database holding two accounts that collide on
      // `(provider_id, account_id)` — legal on that release, rejected by the
      // UNIQUE index `crazy_beyonder` adds.
      const databaseUrl = await seedReleasedBaseline()

      try {
        await seedBaselineRows(databaseUrl, DUPLICATE_ACCOUNT_IDENTITY_ROWS)

        // WHEN: the operator restarts the new binary over it. On a platform
        // there is no separate migrate step — `web: bin/sovrium start` is the
        // only entry — so this boot IS the upgrade.
        // THEN: it refuses rather than crashing on a bare constraint error.
        await expect(
          startServerWithSchema(operatorApp, { rawDatabaseUrl: databaseUrl })
        ).rejects.toThrow(/provider_id=google/)

        // AND: nothing was changed. Refusing BEFORE any DDL is what makes this
        // recoverable — the operator deletes one row and restarts. A refusal
        // after partial DDL would leave a half-migrated database and no way
        // back, which is the outcome the guard exists to prevent.
        const upgraded = await queryBaseline<{ present: boolean }>(
          databaseUrl,
          `SELECT EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema='auth' AND table_name='account' AND column_name='issuer') AS present`
        )
        expect(upgraded.present).toBe(false)

        const accounts = await queryBaseline<{ n: number }>(
          databaseUrl,
          `SELECT count(*)::int AS n FROM "auth"."account"`
        )
        expect(accounts.n).toBe(2)
      } finally {
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'MIGRATION-POPULATED-UPGRADE-004: should keep an AI client connection a person gave before connections had a read-only choice able to read and change after the upgrade boot, since that is what her consent screen promised',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a v0.22.2 database where Ada connected a registered client,
      // before a connection could be read only: her consent holds no access
      // choice because the column does not exist yet
      const databaseUrl = await seedReleasedBaseline()

      try {
        await seedBaselineRows(databaseUrl, [...OPERATOR_ROWS, ...PRE_CHOICE_CONSENT_ROWS])
        const before = await queryBaseline<{ present: boolean }>(
          databaseUrl,
          `SELECT EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema='auth' AND table_name='oauth_consent' AND column_name='access') AS present`
        )
        expect(before.present).toBe(false)

        // WHEN: the operator restarts the new binary over that database
        await startServerWithSchema(operatorApp, { rawDatabaseUrl: databaseUrl })

        // THEN: Ada's consent says, in the database itself, that it reads and
        // changes: the engine reads a consent with no choice as read only, so
        // the upgrade must write the promise down rather than leave it empty
        const consent = await queryBaseline<{ access: string | null }>(
          databaseUrl,
          `SELECT access FROM "auth"."oauth_consent" WHERE id = 'ada-ledger-consent'`
        )
        expect(consent.access).toBe('full')
      } finally {
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  // ============================================================================
  // @regression — one operator upgrade over one populated database, end to end.
  // ============================================================================
  test(
    'MIGRATION-POPULATED-UPGRADE-REGRESSION: operator upgrades over a database holding real rows, which survive, get their new identity, and have their stored objects re-attributed',
    { tag: ['@regression', '@domain:migrations'] },
    async ({ page, startServerWithSchema }) => {
      // The refusal case (-003) drives its own database: a boot that must FAIL
      // cannot share a database with steps that need a running server.
      const blocked = await seedReleasedBaseline()
      try {
        await seedBaselineRows(blocked, DUPLICATE_ACCOUNT_IDENTITY_ROWS)

        await test.step('MIGRATION-POPULATED-UPGRADE-003: a database holding rejected rows refuses the boot and is left untouched', async () => {
          await expect(
            startServerWithSchema(operatorApp, { rawDatabaseUrl: blocked })
          ).rejects.toThrow(/provider_id=google/)

          const upgraded = await queryBaseline<{ present: boolean }>(
            blocked,
            `SELECT EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema='auth' AND table_name='account' AND column_name='issuer') AS present`
          )
          expect(upgraded.present).toBe(false)
        })
      } finally {
        await dropReleasedBaseline(blocked)
      }

      const databaseUrl = await seedReleasedBaseline()
      try {
        await seedBaselineRows(databaseUrl, [...OPERATOR_ROWS, ...PRE_CHOICE_CONSENT_ROWS])

        await test.step('MIGRATION-POPULATED-UPGRADE-001: the upgrade boot serves, and every account carries its new identity', async () => {
          await startServerWithSchema(operatorApp, { rawDatabaseUrl: databaseUrl })

          const response = await page.goto('/')
          expect(response?.status()).toBe(200)

          const counts = await queryBaseline<{ users: number; accounts: number }>(
            databaseUrl,
            `SELECT (SELECT count(*)::int FROM "auth"."user") AS users,
                    (SELECT count(*)::int FROM "auth"."account") AS accounts`
          )
          expect(counts.users).toBe(2)
          expect(counts.accounts).toBe(2)

          const unbackfilled = await queryBaseline<{ n: number }>(
            databaseUrl,
            `SELECT count(*)::int AS n FROM "auth"."account" WHERE issuer IS NULL`
          )
          expect(unbackfilled.n).toBe(0)
        })

        await test.step('MIGRATION-POPULATED-UPGRADE-002: the same boot re-attributed the recoverable object and left the orphan alone', async () => {
          expect(await bucketOf(databaseUrl, RECOVERABLE_KEY)).toBe(AVATAR_BUCKET)
          expect(await bucketOf(databaseUrl, ORPHAN_KEY)).toBeNull()
        })

        await test.step('MIGRATION-POPULATED-UPGRADE-004: the same boot recorded the earlier connection as read and change', async () => {
          const consent = await queryBaseline<{ access: string | null }>(
            databaseUrl,
            `SELECT access FROM "auth"."oauth_consent" WHERE id = 'ada-ledger-consent'`
          )
          expect(consent.access).toBe('full')
        })
      } finally {
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )
})
