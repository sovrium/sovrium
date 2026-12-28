/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { ErasureCoverageEntry } from './account-purge-coverage'

/**
 * The erasure verdicts of the stores derived from records, spread into
 * `ERASURE_COVERAGE` (`account-purge-coverage.ts`). None carries a user-shaped
 * column, so the schema scan does not flag them: they are listed because the
 * census is read. Each is deleted for every record the erasure removes by
 * `account-purge-derived-entries.ts`, in the erasure's transaction; a record
 * that only named her keeps its entries, since its text is still there.
 */
export const DERIVED_ERASURE_COVERAGE: Readonly<Record<string, ErasureCoverageEntry>> = {
  'system._admin_search_index': {
    verdict: 'delete',
    columns: [],
    reason:
      'A DERIVED projection rebuilt by an upsert: her `user` row holds her address ' +
      "(`type = 'user' AND entity_id`), and a `file` or `conversation` row the name of one " +
      'deleted with her (`account-purge-search.ts`). Records are no longer indexed here, but a ' +
      '`record` row an older version stored (keyed `<table>:<id>`) stays until the next ' +
      'rebuild, so the erasure deletes those of the records it removes.',
  },
  'system.ai_embeddings': {
    verdict: 'delete',
    columns: [],
    reason:
      'No user column: an embedding indexes CONTENT. But a chunk of a record the erasure ' +
      'removes holds what the record said, and only PostgreSQL tells the knowledge ' +
      'listener of a delete; SQLite has no such notice. So the erasure deletes the ' +
      "chunks of every record it removed (`source_type = 'table'`, matched on the " +
      "record's `<table>:<id>` after the agent prefix), on both engines. Document chunks " +
      'name no record and stay. Never probed: the migration baseline creates the table on ' +
      'both dialects.',
  },
  'system.ai_compute_status': {
    verdict: 'delete',
    columns: [],
    reason:
      "An AI field's status per record, whose `proposal` holds a value drawn from the record. " +
      "The engine's delete paths remove it with the record; the erasure's own statements do " +
      'not pass through them, so it deletes the statuses of every record it removed (by app, ' +
      'table name and record id) rather than leave them to the start-up and daily orphan sweeps.',
  },
  'system.record_translations': {
    verdict: 'delete',
    columns: [],
    reason:
      "The translation memory of a record's translatable fields (hashes of its source and " +
      'value). Deleted for every record the erasure removed, as the AI-field statuses are, ' +
      'rather than left to the orphan sweeps.',
  },
}
