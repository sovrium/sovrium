/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the erasure of a customer organisation does about every engine table
 * holding something of one, as a list the erasure RUNS and an operator can
 * read. `organization-erasure-coverage.test.ts` holds it against the live
 * schema of both databases and against the census of engine tables
 * (`scripts/baselines/organization-engine-tables.json`): a table gaining an
 * `organization_id` that is not here, or the census calling a table the
 * organisation's own or a record's without it, fails the build.
 */

/** How many rows one transaction deletes. */
export const ORGANIZATION_ERASURE_BATCH = 500

/** What removes the rows of one table. */
export type OrganizationErasureStep =
  /** Every row naming the organisation, in batches. */
  | 'rows'
  /** Everything giving access to it, ended when it closes and again when it is erased. */
  | 'access'
  /** The files, whose stored bytes go with them. */
  | 'files'
  /**
   * What the stores still owe of its files: never deleted by the erasure, which
   * would forget bytes a store still keeps. A row goes once its delete is
   * carried out, and the organisation is not said erased before the last one is.
   */
  | 'owed'
  /** The signing requests, each with its chain, signers, subjects and codes. */
  | 'signatures'
  /** Who belongs to it, and the organisation itself: the last step. */
  | 'identity'
  /** The closing state stays, and says the organisation is erased. */
  | 'marker'

/** One table naming the organisation its rows are of. */
export interface OwnedEngineTable {
  readonly namespace: 'auth' | 'system' | 'public'
  readonly table: string
  readonly column: 'organization_id' | 'reference_id' | 'id'
  readonly step: OrganizationErasureStep
}

const rows = (table: string): OwnedEngineTable => ({
  namespace: 'system',
  table,
  column: 'organization_id',
  step: 'rows',
})

const access = (
  table: string,
  column: 'organization_id' | 'reference_id' = 'organization_id',
  namespace: 'auth' | 'system' = 'auth'
): OwnedEngineTable => ({ namespace, table, column, step: 'access' })

/** Every engine table naming an organisation, and what removes its rows. */
export const OWNED_ENGINE_TABLES: readonly OwnedEngineTable[] = [
  // The runs before what they kept, whose rows may name them.
  rows('automation_runs'),
  rows('automation_approval_requests'),
  rows('automation_digest_buckets'),
  rows('automation_state'),
  rows('browser_sessions'),
  rows('activity_logs'),
  rows('record_comments'),
  rows('record_shares'),
  rows('sample_records'),
  rows('user_access'),
  rows('form_submissions'),
  rows('form_clocks'),
  rows('notifications'),
  rows('user_favorites'),
  rows('user_recent_items'),
  rows('template_runs'),
  rows('_admin_search_index'),
  rows('ai_activity_logs'),
  rows('ai_chat_attachments'),
  rows('ai_conversations'),
  rows('ai_embeddings'),
  rows('ai_facts'),
  rows('ai_tool_calls'),
  rows('webhook_deliveries'),
  rows('webhook_outbox'),
  { namespace: 'public', table: '_webhook_deliveries', column: 'organization_id', step: 'rows' },
  {
    namespace: 'system',
    table: 'signature_requests',
    column: 'organization_id',
    step: 'signatures',
  },
  { namespace: 'system', table: 'file_storage_metadata', column: 'organization_id', step: 'files' },
  { namespace: 'system', table: 'owed_object_deletes', column: 'organization_id', step: 'owed' },
  { namespace: 'system', table: 'replace_holds', column: 'organization_id', step: 'owed' },
  access('api_key'),
  access('device_code'),
  access('oauth_consent', 'reference_id'),
  access('oauth_access_token', 'reference_id'),
  access('oauth_refresh_token', 'reference_id'),
  access('calendar_feed_tokens', 'organization_id', 'system'),
  { namespace: 'auth', table: 'invitation', column: 'organization_id', step: 'identity' },
  { namespace: 'auth', table: 'member', column: 'organization_id', step: 'identity' },
  { namespace: 'auth', table: 'team', column: 'organization_id', step: 'identity' },
  { namespace: 'auth', table: 'organization', column: 'id', step: 'identity' },
  {
    namespace: 'system',
    table: 'organization_closures',
    column: 'organization_id',
    step: 'marker',
  },
]

/** One table filing its rows under a record: the columns naming the record's table and the record. */
export interface RecordEngineTable {
  readonly table: string
  readonly tableColumn: string
  readonly recordColumn: string
  /** Created only when a feature asks for it: touched only when it exists. */
  readonly optional?: true
}

/**
 * Every engine table whose rows are about one record, deleted with it whatever
 * organisation they name: some name none, and rows filed before the app served
 * organisations do not either.
 */
export const RECORD_ENGINE_TABLES: readonly RecordEngineTable[] = [
  { table: 'record_comments', tableColumn: 'table_id', recordColumn: 'record_id' },
  {
    table: 'comment_read_state',
    tableColumn: 'table_id',
    recordColumn: 'record_id',
    optional: true,
  },
  { table: 'read_state', tableColumn: 'table_name', recordColumn: 'record_id' },
  { table: 'activity_logs', tableColumn: 'table_name', recordColumn: 'record_id' },
  { table: 'record_shares', tableColumn: 'table_name', recordColumn: 'record_id' },
  { table: 'sample_records', tableColumn: 'table_name', recordColumn: 'record_id' },
  { table: 'record_translations', tableColumn: 'table_name', recordColumn: 'record_id' },
  { table: 'ai_compute_status', tableColumn: 'table_name', recordColumn: 'record_id' },
  { table: 'ai_field_cache', tableColumn: 'table_name', recordColumn: 'record_id' },
  { table: 'booking_links', tableColumn: 'table_name', recordColumn: 'record_id' },
  { table: 'search_index', tableColumn: 'table_name', recordColumn: 'record_id' },
  { table: 'template_runs', tableColumn: 'table_name', recordColumn: 'record_id' },
  { table: 'webhook_outbox', tableColumn: 'table_name', recordColumn: 'record_id' },
  { table: 'notifications', tableColumn: 'source_table', recordColumn: 'source_record_id' },
  { table: 'user_favorites', tableColumn: 'table_id', recordColumn: 'entity_id' },
  { table: 'user_recent_items', tableColumn: 'table_id', recordColumn: 'entity_id' },
  {
    table: 'form_submissions',
    tableColumn: 'linked_record_table',
    recordColumn: 'linked_record_id',
  },
  {
    table: 'automation_approval_requests',
    tableColumn: 'record_table',
    recordColumn: 'record_id',
  },
]
