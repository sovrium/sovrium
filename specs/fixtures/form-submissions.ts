/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { defaultDialect } from './default-database'
import type { DatabaseDialect } from './dialect-parameterize'
import type { ExecuteQueryFn } from './types'

/**
 * Physical name of the submission ledger on the active dialect.
 *
 * PostgreSQL namespaces it as `system.form_submissions`; SQLite has no schema
 * concept, so the `system` namespace is a flat `system_` table prefix and the
 * same ledger is `system_form_submissions`. Mirrors the production selector
 * `formSubmissionsTable()` in
 * `src/infrastructure/database/drizzle/dialect-schema.ts`.
 */
const submissionsTable = (dialect: DatabaseDialect): string =>
  dialect === 'sqlite' ? 'system_form_submissions' : 'system.form_submissions'

/**
 * Status values that the form-submission engine writes to
 * `system.form_submissions.status`.
 *
 * The database column is plain `text` (no CHECK constraint). The enum is enforced at
 * the application/API layer by `submissionStatusSchema` in
 * `src/domain/models/api/forms/submissions.ts`. Mirrored here so test helpers stay
 * self-contained without importing from the API layer.
 */
export type SubmissionStatus = 'received' | 'processing' | 'done' | 'spam'

/**
 * The ledger columns the forms specs read, as a hand-written row interface over
 * `src/infrastructure/database/drizzle/schema/form-submissions.ts`. One table holds
 * both kinds of submission: a form's (`form_name`, `form_id`, `status`,
 * `status_reason`, `data`, `submitter_user_id`, `submitter_ip_hash`,
 * `linked_record_table`, `linked_record_id`, `user_agent`) and a share link's
 * (`page_name`, `share_token`, `submitted_data`, `guest_email`, `ip_address`,
 * `submitted_at`, `deleted_at`).
 */
export interface FormSubmissionRow {
  readonly id: string
  // Fields the forms specs assert against.
  readonly form_name?: string
  readonly form_id?: number
  readonly status?: SubmissionStatus | string
  readonly status_reason?: string | null
  readonly data?: Record<string, unknown>
  readonly submitter_user_id?: string | null
  readonly submitter_ip_hash?: string | null
  readonly user_agent?: string | null
  readonly linked_record_table?: string | null
  readonly linked_record_id?: string | number | null
  // Share-link fields, for the share-link helpers.
  readonly page_name?: string
  readonly share_token?: string
  readonly table_name?: string
  readonly submitted_data?: Record<string, unknown>
  readonly guest_email?: string | null
  readonly ip_address?: string | null
  readonly submitted_at?: Date | string
  readonly deleted_at?: Date | string | null
}

// ---------------------------------------------------------------------------
// Form-name based helpers (the forms domain — top-level forms[])
// ---------------------------------------------------------------------------

/**
 * Latest persisted submission for a form by name.
 *
 * Throws if no submissions exist — the typical caller is a test that has
 * already exercised the form's submit path and expects the row to be present,
 * so a thrown error is more useful than a quiet `undefined`.
 */
export async function getLatestSubmissionByFormName(
  executeQuery: ExecuteQueryFn,
  formName: string
): Promise<FormSubmissionRow> {
  const result = await executeQuery(
    `SELECT * FROM system.form_submissions
     WHERE form_name = $1
     ORDER BY submitted_at DESC
     LIMIT 1`,
    [formName]
  )
  const row = result.rows[0] as FormSubmissionRow | undefined
  if (!row) {
    throw new Error(`No system.form_submissions row found for form_name='${formName}'`)
  }
  return row
}

/**
 * All persisted submissions for a form by name, newest-first.
 * @public
 */
export async function findSubmissionsByFormName(
  executeQuery: ExecuteQueryFn,
  formName: string
): Promise<readonly FormSubmissionRow[]> {
  const result = await executeQuery(
    `SELECT * FROM system.form_submissions
     WHERE form_name = $1
     ORDER BY submitted_at DESC`,
    [formName]
  )
  return result.rows as readonly FormSubmissionRow[]
}

/**
 * Count of submissions for a form by name. Cheap canary for create/list specs
 * that just want to confirm a row was inserted.
 */
export async function countSubmissionsByFormName(
  executeQuery: ExecuteQueryFn,
  formName: string,
  dialect: DatabaseDialect = defaultDialect()
): Promise<number> {
  if (dialect === 'sqlite') {
    const sqliteResult = await executeQuery(
      `SELECT COUNT(*) AS count FROM ${submissionsTable(dialect)} WHERE form_name = ?`,
      [formName]
    )
    return Number((sqliteResult.rows[0] as { count: number } | undefined)?.count ?? 0)
  }
  const result = await executeQuery(
    `SELECT COUNT(*)::int AS count FROM system.form_submissions WHERE form_name = $1`,
    [formName]
  )
  return Number((result.rows[0] as { count: number } | undefined)?.count ?? 0)
}

/**
 * Count of submissions for a form by name filtered by lifecycle status.
 *
 * Accepts a single status or an array (for "non-spam" or "settled" predicates).
 * Mirrors `countRunsByNameAndStatus` from the automations fixture.
 *
 * The SQLite arm cannot reuse the Postgres SQL: the ledger is the flat
 * `system_form_submissions`, there is no `::int` cast and no array type for
 * `= ANY($2::text[])`, so the status set is expanded into a bound `IN (?, ?)`
 * list. `COUNT(*)` already returns a JS number on `bun:sqlite`, and `Number()`
 * normalizes Postgres's string-returning `COUNT` on the other arm.
 */
export async function countSubmissionsByFormNameAndStatus(
  executeQuery: ExecuteQueryFn,
  formName: string,
  status: SubmissionStatus | readonly SubmissionStatus[],
  dialect: DatabaseDialect = defaultDialect()
): Promise<number> {
  const statuses = Array.isArray(status) ? status : [status as SubmissionStatus]
  if (dialect === 'sqlite') {
    const placeholders = statuses.map(() => '?').join(', ')
    const sqliteResult = await executeQuery(
      `SELECT COUNT(*) AS count FROM ${submissionsTable(dialect)}
       WHERE form_name = ? AND status IN (${placeholders})`,
      [formName, ...statuses]
    )
    return Number((sqliteResult.rows[0] as { count: number } | undefined)?.count ?? 0)
  }
  const result = await executeQuery(
    `SELECT COUNT(*)::int AS count FROM system.form_submissions
     WHERE form_name = $1 AND status = ANY($2::text[])`,
    [formName, statuses]
  )
  return Number((result.rows[0] as { count: number } | undefined)?.count ?? 0)
}

/**
 * Extract a single JSONB key from the latest submission's `data` payload.
 *
 * Returns `null` when no submission exists OR when the key is absent. Use
 * `getLatestSubmissionByFormName(...).data?.[key]` directly when the spec
 * needs to distinguish "no submission" from "key absent".
 */
export async function getSubmittedDataField(
  executeQuery: ExecuteQueryFn,
  formName: string,
  jsonKey: string
): Promise<string | null> {
  const result = await executeQuery(
    `SELECT data->>$2 AS value FROM system.form_submissions
     WHERE form_name = $1
     ORDER BY submitted_at DESC
     LIMIT 1`,
    [formName, jsonKey]
  )
  const row = result.rows[0] as { value: string | null } | undefined
  return row?.value ?? null
}

/**
 * Insert a test submission row directly. Used by admin-list/export specs that
 * seed a known set of submissions, then exercise read-side endpoints.
 *
 * `submittedAt` accepts:
 * - a `Date` instance: used as-is
 * - the literal string `'now'`: equivalent to omitting (current timestamp)
 * - `{ offsetMinutes: N }`: `now() - N minutes` (used by paging tests that
 *   need rows spread across a time window)
 */
export async function seedSubmission(
  executeQuery: ExecuteQueryFn,
  args: {
    readonly formName: string
    readonly formId?: number
    readonly status?: SubmissionStatus
    readonly data: Record<string, unknown>
    readonly submittedAt?: Date | 'now' | { readonly offsetMinutes: number }
  }
): Promise<{ readonly id: string }> {
  const status = args.status ?? 'done'
  const formId = args.formId ?? 1
  const dataJson = JSON.stringify(args.data)

  let submittedAtSql = 'now()'
  const params: unknown[] = [args.formName, formId, status, dataJson]
  if (args.submittedAt instanceof Date) {
    submittedAtSql = '$5'
    params.push(args.submittedAt.toISOString())
  } else if (args.submittedAt && typeof args.submittedAt === 'object') {
    submittedAtSql = `now() - ($5 || ' minutes')::interval`
    params.push(String(args.submittedAt.offsetMinutes))
  }

  const result = await executeQuery(
    `INSERT INTO system.form_submissions (form_name, form_id, status, data, submitted_at)
     VALUES ($1, $2, $3, $4::jsonb, ${submittedAtSql})
     RETURNING id`,
    params
  )
  const row = result.rows[0] as { id: string }
  return { id: row.id }
}
