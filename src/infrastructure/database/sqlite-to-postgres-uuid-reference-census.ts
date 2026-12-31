/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every place the engine names a record by TEXT, in its own base tables: the
 * census a SQLite → PostgreSQL restore walks to spell a UUID that SQLite wrote
 * as 32 hex digits the way the copied key now reads (`sqlite-to-postgres-uuid-references.ts`).
 *
 * It is a list, not a scan by column name, for two reasons. The names vary
 * (`table_name` / `record_id`, `record_table`, `source_table` /
 * `source_record_id`, a list of ids, an id inside a composite string), and a
 * scan would also reach an app table whose own fields happen to carry those
 * names, whose values a restore must copy as they were. Only the `system`
 * schema is listed. `sqlite-to-postgres-uuid-reference-census.test.ts`
 * fails when the Drizzle schema gains a text column that names a record and
 * is neither listed here nor set aside with a reason.
 *
 * History kept as JSON is not listed: an activity entry's `changes`, a run's
 * trigger data, a submission's answers and an embedding's `metadata` read as
 * they were written.
 */

/** A base table of the engine. */
export interface CensusRelation {
  readonly schema: 'system'
  readonly table: string
}

/** A row filter: `<column> = <value>`, the value bound. */
export interface CensusOnly {
  readonly column: string
  readonly value: string
}

/**
 * A column holding one record id, beside the table it belongs to: a column
 * of its own, or a key of a JSON column (`jsonKey`).
 */
export interface ColumnReference {
  readonly kind: 'column'
  readonly relation: CensusRelation
  readonly table: { readonly column: string; readonly jsonKey?: string }
  readonly id: string
  readonly only?: CensusOnly
}

/** A `text[]` of record ids of one table. */
export interface ArrayReference {
  readonly kind: 'array'
  readonly relation: CensusRelation
  readonly table: { readonly column: string }
  readonly id: string
}

/**
 * A record id inside a composite string. `pattern` is a POSIX regular
 * expression with four groups: what precedes the id (ending with its
 * separator), the table name, the 32 hex digits, and what follows.
 */
export interface EmbeddedReference {
  readonly kind: 'embedded'
  readonly relation: CensusRelation
  readonly column: string
  readonly pattern: string
  readonly only?: CensusOnly
}

export type UuidReference = ColumnReference | ArrayReference | EmbeddedReference

const system = (table: string): CensusRelation => ({ schema: 'system', table })

/** `<table column>` + `<id column>` in a `system` table. */
const pair = (
  table: string,
  tableColumn: string,
  id: string,
  only?: CensusOnly
): ColumnReference => ({
  kind: 'column',
  relation: system(table),
  table: { column: tableColumn },
  id,
  ...(only === undefined ? {} : { only }),
})

const RECORD_ENTITY: CensusOnly = { column: 'entity_type', value: 'record' }

export const UUID_REFERENCE_CENSUS: readonly UuidReference[] = [
  pair('activity_logs', 'table_name', 'record_id'),
  pair('search_index', 'table_name', 'record_id'),
  pair('record_shares', 'table_name', 'record_id'),
  pair('sample_records', 'table_name', 'record_id'),
  pair('record_translations', 'table_name', 'record_id'),
  pair('read_state', 'table_name', 'record_id'),
  pair('webhook_outbox', 'table_name', 'record_id'),
  pair('automation_run_writes', 'table_name', 'record_id'),
  pair('automation_run_refs', 'table_name', 'record_id'),
  pair('template_runs', 'table_name', 'record_id'),
  pair('booking_links', 'table_name', 'record_id'),
  pair('signature_requests', 'table_name', 'record_id'),
  pair('file_storage_metadata', 'table_name', 'record_id'),
  pair('ai_field_cache', 'table_name', 'record_id'),
  pair('ai_compute_status', 'table_name', 'record_id'),
  pair('ai_tool_call_records', 'table_name', 'record_id'),
  pair('record_comments', 'table_id', 'record_id'),
  // Created on first use: absent from a database that never read a comment.
  pair('comment_read_state', 'table_id', 'record_id'),
  // The record-lock trigger compares it with the locked row's key.
  pair('automation_approval_requests', 'record_table', 'record_id'),
  pair('notifications', 'source_table', 'source_record_id'),
  pair('form_submissions', 'linked_record_table', 'linked_record_id'),
  pair('user_favorites', 'table_id', 'entity_id', RECORD_ENTITY),
  pair('user_recent_items', 'table_id', 'entity_id', RECORD_ENTITY),
  {
    kind: 'column',
    relation: system('audit_log'),
    table: { column: 'metadata', jsonKey: 'table' },
    id: 'resource_id',
    only: { column: 'resource_type', value: 'table.record' },
  },
  {
    kind: 'array',
    relation: system('user_access'),
    table: { column: 'table_slug' },
    id: 'record_ids',
  },
  {
    kind: 'embedded',
    relation: system('ai_embeddings'),
    column: 'source_id',
    pattern: '^(table-agent:.*:([^:]+):)([0-9a-fA-F]{32})()$',
    only: { column: 'source_type', value: 'table' },
  },
  {
    kind: 'embedded',
    relation: system('ai_embeddings'),
    column: 'source_ref',
    pattern: '^(table:([^:]+):)([0-9a-fA-F]{32})(:.*)$',
    only: { column: 'source_type', value: 'table' },
  },
]
