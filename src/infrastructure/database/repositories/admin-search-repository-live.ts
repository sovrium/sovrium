/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
import { Effect } from 'effect'
import {
  AdminSearchRepository,
  AdminSearchDatabaseError,
  type AdminSearchStaleness,
  type AdminSearchUpsertRow,
} from '@/application/ports/repositories/admin-search-repository'
import { toFiniteCount } from '@/domain/kernel/sql/count-coercion'
import {
  layerOverDatabase,
  type Dialect,
  type MembersOverDatabase,
} from '@/infrastructure/database/drizzle/layer'
import { organizationStillOpen } from '@/infrastructure/database/organizations/organization-hold'
import { makeDbWrap, SHARED_POOL_FANOUT_CONCURRENCY } from '@/infrastructure/database/sql/db-effect'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import {
  withinBoundary,
  type TenantDialect,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'
import {
  readConversations,
  readFiles,
  readRuns,
  readSubmissions,
  readUsers,
} from './admin-search-fixed-sources'
import { adminSearchContentTableRef, pruneAdminIndex, searchAdminIndex } from './admin-search-query'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * Admin Global Search Repository Implementation.
 *
 * Three raw concerns over the dedicated `_admin_search_index` store:
 *
 *   - `indexStaleness` — `count(*)` + `max(updated_at)` to gate the lazy rebuild.
 *   - `rebuildIndex`   — read each entity kind's EXISTING source (form
 *     submissions, automation runs, users, file names, agent conversations)
 *     and upsert one secret-free row per entity, plus the
 *     config-derived connection rows the use case supplies. Idempotent upsert on
 *     `(type, entity_id)`; on PostgreSQL the generated `content_tsv` refreshes
 *     automatically, on SQLite the FTS5 sync triggers fire.
 *   - `search` — the dialect-dispatched full-text query (`content_tsv @@
 *     plainto_tsquery` on PG; an FTS5 `MATCH` join on SQLite).
 *
 * Every per-source read is resilient: a missing/unreadable source table (e.g.
 * an app with no automations) is skipped rather than aborting the rebuild.
 */

/** Wrap a DB promise, adapting failures to AdminSearchDatabaseError. */
const wrap = makeDbWrap((cause) => new AdminSearchDatabaseError({ cause }))

/** Coerce an upsert row's `updatedAt` to the column's native form. */
const updatedAtValue = (dialect: Dialect, date: Date): SQL => dialect.sql.bindInstant(date)

// ─── Per-source readers (each resilient: a bad source yields []) ──────────────
//
// A title holds the entity's own name and never a word for its KIND: the index
// is built once and read by operators in every language, so the kind travels as
// `type` and is named at read time, in the reader's language.

/** What an index row is written from: its table, and the lock that holds it on PostgreSQL. */
const sourceOf = (
  { sql: dialectSql }: Dialect,
  type: AdminSearchUpsertRow['type']
): { readonly table: SQL; readonly held: SQL; readonly and?: SQL } | undefined => {
  const byKey = sql` FOR KEY SHARE`
  if (type === 'user') return { table: dialectSql.authTableRef('user'), held: byKey }
  if (type === 'file')
    return { table: dialectSql.systemTableRef('file_storage_metadata'), held: byKey }
  if (type === 'conversation')
    return { table: dialectSql.systemTableRef('ai_conversations'), held: byKey }
  if (type !== 'run') return undefined
  return {
    table: dialectSql.systemTableRef('automation_runs'),
    held: sql` FOR SHARE`,
    and: sql` AND values_erased_at IS NULL`,
  }
}

/**
 * The values of one index row. The kinds an erasure takes out of the index are
 * written only while their source still has something to index: the account, the
 * file or the conversation exists, the run was not emptied. It is judged by the
 * statement that writes, since the sources were read before it. On PostgreSQL
 * the source row is held, so a write meeting an erasure still open waits for its
 * end and is judged then (an erasure deletes the sources, and empties the runs,
 * before it edits the index: `account-purge-search.ts`). `filed` adds the
 * organisation the row is filed under, in an app of several, and `open` asks
 * that no erasure of that organisation has begun. It stands in the condition, so
 * the organisation's row is held as every write holds it, before the source's,
 * and never by the source's own lock.
 */
const valuesOf = (
  dialect: Dialect,
  row: AdminSearchUpsertRow,
  { filed, open }: { readonly filed: Readonly<SQL>; readonly open: Readonly<SQL> | undefined }
): SQL => {
  const values = sql`${row.type}, ${row.entityId}, ${row.title}, ${row.body}, ${row.href}, ${updatedAtValue(dialect, row.updatedAt)}${filed}`
  const source = sourceOf(dialect, row.type)
  const whileOpen = open === undefined ? sql`` : sql` AND (${open}) IS NOT NULL`
  if (source === undefined) {
    return open === undefined
      ? sql`VALUES (${values})`
      : sql`SELECT ${values} WHERE true${whileOpen}`
  }
  const held = dialect.sql.byEngine({ postgres: source.held, sqlite: sql`` })
  return sql`SELECT ${values} FROM ${source.table} WHERE id = ${row.entityId}${source.and ?? sql``}${whileOpen}${held}`
}

/**
 * Upsert one index row (idempotent on `(type, entity_id)`). The rows of every
 * organisation are written by one rebuild: one filed in an organisation whose
 * erasure has begun is left out, in the same statement, and the others go on.
 */
const upsertRow = (
  db: PortableDb,
  dialect: TenantDialect,
  row: AdminSearchUpsertRow
): Promise<unknown> => {
  // Named in an app of several organisations only, so a row that changed hands is corrected too.
  const filed =
    dialect.reach.kind === 'neutral'
      ? { column: sql.empty(), value: sql.empty(), set: sql.empty() }
      : {
          column: sql`, organization_id`,
          value: sql`, ${row.organizationId ?? null}`,
          set: sql`,
              organization_id = excluded.organization_id`,
        }
  const open =
    row.organizationId === undefined || dialect.reach.kind === 'neutral'
      ? undefined
      : organizationStillOpen(dialect, row.organizationId)
  return executeRawOn(
    dialect.kind,
    db,
    sql`INSERT INTO ${adminSearchContentTableRef(dialect.kind)} (type, entity_id, title, body, href, updated_at${filed.column})
        ${valuesOf(dialect, row, { filed: filed.value, open })}
        ON CONFLICT (type, entity_id) DO UPDATE
          SET title = excluded.title,
              body = excluded.body,
              href = excluded.href,
              updated_at = excluded.updated_at${filed.set}`
  )
}

// ─── Bounded rebuild fan-outs ─────────────────────────────────────────────────
//
// Both stages of `rebuildIndex` fan out over the SHARED connection pool via
// the `db` facade, and `rebuildIndex` runs INLINE ON THE REQUEST PATH — the
// admin-search use case calls it lazily when `indexStaleness` reports the index
// empty or stale, so it competes with every other in-flight request for the same
// ten default pool slots. Each stage therefore states a ceiling; see
// `SHARED_POOL_FANOUT_CONCURRENCY` for why that ceiling is 2.

/**
 * Read the five fixed non-table sources into index rows.
 *
 * FAN-OUT WIDTH: `SHARED_POOL_FANOUT_CONCURRENCY`. This tuple is structurally
 * unwidenable — there are exactly five sources and adding a sixth is a code
 * change, not a config change — so it can never GROW into the incident. It is
 * still capped, for two reasons: five concurrent reads is already half the
 * default pool on a request path, and leaving one stage of the rebuild at 5
 * while the other is at 2 would make 5 the rebuild's real peak and the other
 * ceiling decorative.
 *
 * ERRORS / ORDER: as above — every reader ends in a logged `bestEffort`, and
 * `Effect.all` preserves the tuple positions the caller destructures.
 */
const readFixedSources = (
  db: PortableDb,
  dialect: TenantDialect,
  formTitles: Readonly<Record<string, string>>,
  now: Readonly<Date>
) =>
  Effect.all(
    [
      wrap(() => readSubmissions(db, dialect, formTitles, now)),
      wrap(() => readRuns(db, dialect, now)),
      wrap(() => readUsers(db, dialect, now)),
      wrap(() => readFiles(db, dialect, now)),
      wrap(() => readConversations(db, dialect, now)),
    ],
    { concurrency: SHARED_POOL_FANOUT_CONCURRENCY }
  )

/**
 * Upsert every assembled index row (idempotent on `(type, entity_id)`).
 *
 * FAN-OUT WIDTH: `SHARED_POOL_FANOUT_CONCURRENCY`. This is the widest fan-out in
 * the repository layer and the only one whose width is INPUT-SIZE bounded rather
 * than config-bounded: one statement per row, so roughly
 * `5 × 500 + |extraRows|` — up to 2,500 statements and more for an ordinary
 * app, every one of them competing for a slot in a pool of ten.
 *
 * The tempting argument for leaving it unbounded — "`bun:sqlite` runs the
 * statements synchronously so this is effectively sequential despite the
 * `Promise.all`" — is TRUE ON SQLITE ONLY. On PostgreSQL — `bun:sql`, genuinely
 * async and genuinely pooled, and the engine behind a production outage — the
 * statements would be issued all at once and saturate the pool for the whole
 * rebuild. A dialect-specific argument is not a safety argument for a
 * dual-dialect call site.
 *
 * NOT COLLAPSED INTO A MULTI-ROW `INSERT … VALUES (…), (…)`: that would cut the
 * statement count by ~100x, but it is not correct here. `_admin_search_index`
 * carries `unique(type, entity_id)`, and the config-derived rows are not
 * de-duplicated against the sources. One statement per row resolves a
 * collision by last-write-wins; a batched `ON CONFLICT DO UPDATE` cannot, because PostgreSQL rejects a statement that
 * proposes the same conflict key twice ("cannot affect row a second time"). So
 * batching could hard-fail the rebuild.
 * Collapsing the count is still worth doing, but it needs a de-duplication pass
 * that decides the winner explicitly — a separate change from bounding a width.
 *
 * ORDER: `Effect.all` preserves array order, and bounding makes the duplicate
 * resolution MORE deterministic, not less — statements now issue strictly in
 * array order two at a time, where `Promise.all` issued them all at once and let
 * pool scheduling decide which write landed last.
 *
 * ERRORS: `upsertRow` has no per-row guard, so a single failing statement failed
 * the whole rebuild before and still does — the port surfaces the identical
 * `AdminSearchDatabaseError`, carrying the identical cause. The only difference
 * is that `Effect.all` stops issuing the remaining statements instead of letting
 * them run, so a failed rebuild now writes strictly fewer rows. Nothing depends
 * on that: the upsert is idempotent and the next staleness check re-runs it.
 *
 * The row volume is capped per source (`LIMIT 500`). Every configured app
 * declares at least one searchable entity (a connection, the admin user, …), so
 * the index is never empty after a rebuild — the newest row's `updated_at` IS
 * the freshness marker `indexStaleness` reads.
 */
const upsertAllRows = (
  db: PortableDb,
  dialect: TenantDialect,
  rows: readonly AdminSearchUpsertRow[]
) =>
  Effect.forEach(rows, (row) => wrap(() => upsertRow(db, dialect, row)), {
    concurrency: SHARED_POOL_FANOUT_CONCURRENCY,
  }).pipe(Effect.asVoid)

const members: MembersOverDatabase<typeof AdminSearchRepository> = {
  indexStaleness: (db, dialect) =>
    wrap(async (): Promise<AdminSearchStaleness> => {
      const rows = await executeRawOn(
        dialect.kind,
        db,
        sql`SELECT COUNT(*) AS row_count, MAX(updated_at) AS last_built
            FROM ${adminSearchContentTableRef(dialect.kind)}`
      )
      const row = rows[0] ?? {}
      const count = toFiniteCount(row['row_count'])
      const lastRaw = row['last_built']
      const lastBuiltAt =
        lastRaw === null || lastRaw === undefined
          ? undefined
          : lastRaw instanceof Date
            ? lastRaw
            : new Date(typeof lastRaw === 'number' ? lastRaw : Number(lastRaw) || String(lastRaw))
      return { isEmpty: count === 0, lastBuiltAt }
    }),

  // Two sequential stages, each a fan-out with a stated ceiling — see the
  // "Bounded rebuild fan-outs" section above. They run one after another, so the
  // rebuild's peak pool usage is the widest single stage, not their sum.
  rebuildIndex:
    (db, dialect) =>
    ({ extraRows, formTitles, producedKinds, configKinds }) =>
      withinBoundary(dialect, (own) =>
        Effect.gen(function* () {
          const now = new Date()
          const [submissions, runs, users, files, conversations] = yield* readFixedSources(
            db,
            own,
            formTitles,
            now
          )
          const allRows = [
            ...submissions,
            ...runs,
            ...users,
            ...files,
            ...conversations,
            ...extraRows,
          ]
          // On SQLite each INSERT/DELETE additionally fires the FTS5 sync triggers.
          yield* upsertAllRows(db, own, allRows)
          yield* wrap(() =>
            pruneAdminIndex(db, dialect, { producedKinds, configKinds, configRows: extraRows })
          )
        })
      ),

  search: (db, dialect) => (query) =>
    withinBoundary(dialect, (own) => wrap(() => searchAdminIndex(db, own, query))),
}

/**
 * Admin Global Search Repository Live layer.
 */
export const AdminSearchRepositoryLive = layerOverDatabase(AdminSearchRepository, members)
