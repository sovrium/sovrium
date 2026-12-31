/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One-shot boot purge of `_admin_search_index`.
 *
 * `_admin_search_index` is a DERIVED CACHE, rebuilt from live sources by the lazy `rebuildIndex`
 * (admin-search-repository-live.ts) the first time anyone searches, so it does not outlive a
 * process restart. The rebuild only upserts; this purge is what removes the rows no live source
 * emits.
 *
 * ── Why DELETE, and why the WHOLE index ───────────────────────────────────
 * An `UPDATE` can only reach rows it can enumerate, and the rows to remove are the ones no live
 * source enumerates. Clearing the whole index needs no version flag to stay idempotent.
 *
 * ── Ordering, and SQLite ──────────────────────────────────────────────────
 * MUST run AFTER `runMigrations`, which is where `adminSearchFtsBootStatements()` creates the FTS5
 * virtual table and its content-sync triggers on SQLite. The SQLite index is EXTERNAL-CONTENT: the
 * inverted index lives in the vtab and is kept in step only by those triggers, so a content row has
 * to be deleted with the `…_ad` trigger in place for its tokens to go with it. On PostgreSQL
 * `content_tsv` is a generated column on the row itself and disappears with it.
 * `ADMIN-DASHBOARD-GLOBAL-SEARCH-REGRESSION-2` runs under `eachDialect` for this reason.
 *
 * SQLite's truncate optimization (which would skip the triggers) is disabled by construction here:
 * SQLite only takes it when the table has NO triggers, and the three FTS sync triggers exist by the
 * time this runs.
 *
 * ── Discipline ────────────────────────────────────────────────────────────
 * Log-and-continue, never fail-fast — the discipline of the sibling post-schema startup steps, not
 * of schema init. A database hiccup while dropping a derived cache must not take the app offline;
 * the next boot retries.
 */

import { sql } from 'drizzle-orm'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { logDebug, logError } from '@/infrastructure/logging/logger'
import { adminSearchContentTableRef } from './repositories/admin-search-query'
import type { DatabaseService } from './drizzle/layer'

/**
 * Drop every row of the admin global-search index so the next lazy rebuild
 * repopulates it from live sources under the current indexing rules.
 *
 * Never throws: a failure is logged and the boot proceeds.
 */
export const runAdminSearchIndexPurge = async ({
  client,
  dialect,
}: DatabaseService): Promise<void> => {
  try {
    await executeRawOn(
      dialect.kind,
      client,
      sql`DELETE FROM ${adminSearchContentTableRef(dialect.kind)}`
    )
    logDebug('[admin-search] index purged at boot — the next search rebuilds it from live sources')
  } catch (error) {
    logError('[admin-search] boot purge of the search index failed (non-fatal)', error)
  }
}
