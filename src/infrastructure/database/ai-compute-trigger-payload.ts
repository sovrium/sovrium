/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How the person a record write is made for reaches the AI-field refinement
 * on PostgreSQL: the write's transaction sets a transaction-local setting
 * before its statements run, the AI-field triggers copy it into the
 * `pg_notify` payload, and the listener reads it back. The value is bound,
 * never interpolated, and lives only as long as the transaction.
 */

import { sql } from 'drizzle-orm'
import { executeRawOn, type RawSqlRunner } from '@/infrastructure/database/sql/dialect-execute'
import { NOTIFICATION_KEY_MARKER } from './notification-signature'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/** The transaction-local setting the AI-field triggers read the requester from. */
export const REFINEMENT_REQUESTER_SETTING = 'sovrium.requester_id'

/**
 * The `json_build_object` entry every AI-field trigger adds to its payload:
 * the requester the write's transaction set, or NULL for a write no person made.
 */
export const REQUESTER_PAYLOAD_ENTRY = `'requester', NULLIF(current_setting('${REFINEMENT_REQUESTER_SETTING}', true), '')`

/**
 * The notification entry naming the baseline's fingerprint. Only a trigger of
 * the current shape writes it (one that carries no record content), so it is
 * also the marker the upgrade probe reads.
 */
export const BASELINE_FINGERPRINT_KEY = 'baseline_fingerprint'

/**
 * The table a current trigger function writes its `pending` mark to: only a
 * function of the current shape names it, so it is also a marker the upgrade
 * probe reads.
 */
export const PENDING_MARK_MARKER = 'system.ai_compute_status'

/**
 * What only a trigger function trimming its source with the JavaScript
 * whitespace set contains (`trimWhitespaceSql` in `generators/ai-field-triggers.ts`):
 * the ideographic space, the last of the set's Unicode spaces.
 */
export const WHITESPACE_TRIM_MARKER = 'chr(12288)'

/**
 * Whether the installed trigger function named `$1` is of an older shape: it
 * notifies without the requester, still carries record content, does not
 * mark the field `pending` with its first draft, trims its source of
 * spaces only, or sends its notification unsigned (all written by earlier
 * releases). The schema checksum hashes the config alone, so without
 * this probe a deployment that upgrades without editing its config would keep
 * those functions: every person's writes would count against the app's
 * refinement budget only, and a long source would fail the write. PostgreSQL
 * only: SQLite has no AI-field triggers.
 */
export const STALE_AI_COMPUTE_TRIGGER_SQL = `SELECT EXISTS (
  SELECT 1 FROM pg_proc
   WHERE proname = $1
     AND (prosrc NOT LIKE '%${REFINEMENT_REQUESTER_SETTING}%'
          OR prosrc NOT LIKE '%${BASELINE_FINGERPRINT_KEY}%'
          OR prosrc NOT LIKE '%${PENDING_MARK_MARKER}%'
          OR prosrc NOT LIKE '%${WHITESPACE_TRIM_MARKER}%'
          OR prosrc NOT LIKE '%${NOTIFICATION_KEY_MARKER}%')
) as "exists"`

/** The trigger function a `CREATE OR REPLACE FUNCTION` statement writes, as the catalog stores its name. */
export const createdFunctionName = (statement: string): string | undefined => {
  const name = /^CREATE OR REPLACE FUNCTION ([A-Za-z0-9_]+)\(/.exec(statement)?.[1]
  // An unquoted identifier is folded to lower case and kept to 63 bytes.
  return name === undefined ? undefined : name.toLowerCase().slice(0, 63)
}

/**
 * Set the requester for the rest of the transaction `runner` belongs to, on
 * PostgreSQL only. SQLite refines in-process and needs no setting; no
 * requester sets nothing.
 */
export const stampRefinementRequester = async (
  runner: Readonly<RawSqlRunner>,
  dialect: DatabaseDialect,
  requester: string | undefined
): Promise<void> => {
  if (dialect !== 'postgres' || requester === undefined || requester === '') return
  await executeRawOn(
    dialect,
    runner,
    sql`SELECT set_config(${REFINEMENT_REQUESTER_SETTING}, ${requester}, true)`
  )
}

/** The baseline fingerprint a notification payload carries, or `undefined` when it carries none. */
export const fingerprintOfPayload = (payload: unknown): string | undefined => {
  if (typeof payload !== 'object' || payload === null) return undefined
  const fingerprint = (payload as Readonly<Record<string, unknown>>)[BASELINE_FINGERPRINT_KEY]
  return typeof fingerprint === 'string' ? fingerprint : undefined
}

/** The requester a notification payload carries, or `undefined` when it carries none. */
export const requesterOfPayload = (payload: unknown): string | undefined => {
  if (typeof payload !== 'object' || payload === null) return undefined
  const { requester } = payload as { readonly requester?: unknown }
  return typeof requester === 'string' && requester !== '' ? requester : undefined
}
