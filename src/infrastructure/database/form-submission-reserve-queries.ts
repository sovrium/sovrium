/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
import { ORGANIZATION_COLUMN } from '@/domain/models/app/auth/organizations-service'
import { optionLimitsGuard } from '@/infrastructure/database/form-option-stock-queries'
import {
  andOwned,
  organizationColumnSql,
  organizationOfOwnedRow,
  ownedTowardsLimit,
  ownedWhereFiled,
} from '@/infrastructure/database/table-queries/statement/owned-rows'
import { devTimelineCreatedAt, onDevTimeline } from '@/infrastructure/process/server-boot-instant'
import type { TenantDialect } from '@/infrastructure/database/table-queries/statement/tenant-relation'

/**
 * The insert values of a top-level row of the submission ledger, and its
 * guarded reservation statement: one row inserted only while the form's cap
 * and its one-answer-per-account rule both allow it.
 */

/**
 * Build the insert values for a top-level form submission. Conditional
 * spreads keep the call site narrow when optional columns are absent.
 *
 * `data` is wrapped in `bindJsonb(...)` so the bound JSON lands in the
 * `jsonb` column as structure, not as a JSON string; see the helper's
 * docstring in `sql-utils.ts` for the full explanation.
 *
 * NOTE: the `create` method below (share-link path) does NOT yet apply the
 * same workaround for `submittedData`. That code path predates the JSONB
 * fix and is out of scope for D-3; if a downstream spec exposes a JSONB
 * extraction failure on share-link submissions, switch `submittedData` to
 * `bindJsonb(submittedData)` the same way.
 */
export interface TopLevelInsertInput {
  readonly formName: string
  readonly formId: number
  readonly status: string
  readonly statusReason?: string
  readonly data: Record<string, unknown>
  readonly linkedRecordTable?: string
  readonly linkedRecordId?: string
  /**
   * SHA-256(salt + raw IP) as 64 hex chars, over a salt derived from the
   * install's root secret and stable across restarts. A forms spec
   * + S5: raw IP is NEVER persisted on the top-level forms write path —
   * the hash lands in `submitter_ip_hash` and the legacy `ip_address`
   * column stays NULL.
   */
  readonly submitterIpHash?: string
  readonly userAgent?: string
  readonly submitterUserId?: string
  readonly guestEmail?: string
  readonly accessTokenHash?: string
  /** The form's classification label at acceptance, in the app's default language. */
  readonly classification?: string | undefined
}

export type ReserveInput = Readonly<
  TopLevelInsertInput & {
    readonly maxSubmissions?: number
    readonly countStatuses: readonly string[]
    readonly onePerSubmitter?: boolean
    readonly optionLimits?: ReadonlyArray<{
      readonly key: string
      readonly value: string
      readonly limit: number
    }>
  }
>

/**
 * A submission's `submittedAt` on a host pinned with `SOVRIUM_DEV_CLOCK` — the
 * instant on its development timeline — and `{}` otherwise, so the column's own
 * default stamps it as it always has.
 */
export const devTimelineSubmittedAt = (): { readonly submittedAt?: Date } => {
  const { createdAt } = devTimelineCreatedAt()
  return createdAt === undefined ? {} : { submittedAt: createdAt }
}

/** The Drizzle insert values of one top-level ledger row. */
export const buildTopLevelInsertValues = (
  dialect: TenantDialect,
  input: Readonly<TopLevelInsertInput>
) => ({
  ...organizationOfOwnedRow(dialect),
  ...devTimelineSubmittedAt(),
  formName: input.formName,
  formId: input.formId,
  status: input.status,
  data: dialect.sql.bindJsonb(input.data),
  ...(input.statusReason !== undefined ? { statusReason: input.statusReason } : {}),
  ...(input.linkedRecordTable !== undefined ? { linkedRecordTable: input.linkedRecordTable } : {}),
  ...(input.linkedRecordId !== undefined ? { linkedRecordId: input.linkedRecordId } : {}),
  ...(input.submitterIpHash !== undefined ? { submitterIpHash: input.submitterIpHash } : {}),
  ...(input.userAgent !== undefined ? { userAgent: input.userAgent } : {}),
  ...(input.submitterUserId !== undefined ? { submitterUserId: input.submitterUserId } : {}),
  ...(input.guestEmail !== undefined ? { guestEmail: input.guestEmail } : {}),
  ...(input.accessTokenHash !== undefined ? { accessTokenHash: input.accessTokenHash } : {}),
  ...(input.classification !== undefined ? { classification: input.classification } : {}),
})

/** Comma-separated SQL fragment of bound status literals for the `IN (...)` list. */
const buildStatusListFragment = (statuses: readonly string[]) =>
  statuses.length > 0
    ? sql.join(
        statuses.map((s) => sql`${s}`),
        sql.raw(', ')
      )
    : sql.raw(`''`)

/**
 * Columns this raw statement must supply itself on SQLite, and the values a
 * Drizzle-mapped insert would have generated for them.
 *
 * `id` and `submitted_at` are `NOT NULL` on both engines, but only Postgres
 * backs them with a DB-side default (`gen_random_uuid()` / `now()`). The
 * sqlite-core mirror declares them as ORM-side `$defaultFn`s, which a raw
 * `INSERT ... SELECT` bypasses entirely — so omitting them raised
 * `NOT NULL constraint failed: system_form_submissions.id`. The values
 * mirror the mirror's own `$defaultFn`s: a UUID, and `submitted_at` as epoch
 * milliseconds (the column is `integer` with `mode: 'timestamp_ms'`).
 *
 * Deliberately NOT fixed by adding defaults to the SQLite DDL: migration
 * `0000` is released and immutable (see the Drizzle infrastructure doc), and
 * the ORM-side defaults are correct for every Drizzle-mapped writer. Only
 * this hand-written statement needs to carry them.
 */
const sqliteGeneratedColumns = () => ({
  columns: sql.raw(', id, submitted_at'),
  // `onDevTimeline()` is now itself unless the host is pinned (`SOVRIUM_DEV_CLOCK`).
  values: sql`, ${crypto.randomUUID()}, ${onDevTimeline().getTime()}`,
})

/** On PostgreSQL, `submitted_at` is supplied only on a pinned host; else `now()` stamps it. */
const postgresGeneratedColumns = () => {
  const { createdAt: submittedAt } = devTimelineCreatedAt()
  return submittedAt === undefined
    ? { columns: sql.raw(''), values: sql.raw('') }
    : {
        columns: sql.raw(', submitted_at'),
        values: sql`, ${submittedAt.toISOString()}::timestamptz`,
      }
}

/**
 * The cap-guarded `INSERT ... SELECT ... WHERE (count) < cap` statement.
 *
 * The ledger is referenced through the dialect's `systemTableRef` rather than the
 * literal `system.form_submissions`: SQLite has no schemas, so the same table
 * is the flat `system_form_submissions` there. A hardcoded dotted name made
 * every capped submission fail on the zero-config default engine.
 */
export const reserveInsertSql = (dialect: TenantDialect, input: ReserveInput) => {
  const ledger = dialect.sql.systemTableRef('form_submissions')
  const generated =
    dialect.kind === 'sqlite' ? sqliteGeneratedColumns() : postgresGeneratedColumns()
  const ledgerRows = { ledger, statusList: buildStatusListFragment(input.countStatuses) }
  const filed = organizationColumnSql(organizationOfOwnedRow(dialect).organizationId)
  // Optional text columns bind as SQL NULL via `sql.raw('NULL')` (avoids
  // passing a JS `null` literal, which the project's lint rules forbid).
  const linkedTable =
    input.linkedRecordTable === undefined ? sql.raw('NULL') : sql`${input.linkedRecordTable}`
  const linkedId =
    input.linkedRecordId === undefined ? sql.raw('NULL') : sql`${input.linkedRecordId}`
  // A forms spec + S5: raw IP never lands in `ip_address` on the top-level
  // forms path — the hash goes to `submitter_ip_hash` instead.
  const ipHash =
    input.submitterIpHash === undefined ? sql.raw('NULL') : sql`${input.submitterIpHash}`
  const ua = input.userAgent === undefined ? sql.raw('NULL') : sql`${input.userAgent}`
  const submitter =
    input.submitterUserId === undefined ? sql.raw('NULL') : sql`${input.submitterUserId}`
  const classification =
    input.classification === undefined ? sql.raw('NULL') : sql`${input.classification}`
  return sql`INSERT INTO ${ledger}
          (form_name, form_id, status, data, linked_record_table, linked_record_id, submitter_ip_hash, user_agent, submitter_user_id, classification${generated.columns}${filed.column})
        SELECT ${input.formName}, ${input.formId}, ${input.status}, ${dialect.sql.bindJsonb(input.data)},
               ${linkedTable}, ${linkedId}, ${ipHash}, ${ua}, ${submitter}, ${classification}${generated.values}${filed.value}
        WHERE ${capGuard(dialect, ledgerRows, input)} AND ${submitterGuard(dialect, ledgerRows, input)}
          AND ${optionLimitsGuard(dialect, input)}
        RETURNING *`
}

/** The ledger, and the statuses counted in it, as the two guards write them. */
interface LedgerRows {
  readonly ledger: SQL
  readonly statusList: SQL
}

/** The ledger's own organisation column, inside a guard's subquery. */
const ORGANIZATION = sql.identifier(ORGANIZATION_COLUMN)

/** The cap half of the guard: counted rows strictly under `maxSubmissions`, or none without a cap. */
const capGuard = (dialect: TenantDialect, rows: LedgerRows, input: ReserveInput): SQL =>
  input.maxSubmissions === undefined
    ? sql.raw('1 = 1')
    : sql`(
          SELECT COUNT(*) FROM ${rows.ledger}
          WHERE form_name = ${input.formName}
            AND status IN (${rows.statusList})
            AND deleted_at IS NULL${andOwned(ownedTowardsLimit(dialect, input.linkedRecordTable, ORGANIZATION))}
        ) < ${input.maxSubmissions}`

/**
 * The one-answer-per-account half: no counted row of this form already names
 * the submitter, in the organisation it is sent from. Without a submitter id the guard never passes, so a form
 * asking one answer per account fails closed for a caller with no account.
 */
const submitterGuard = (dialect: TenantDialect, rows: LedgerRows, input: ReserveInput): SQL => {
  if (input.onePerSubmitter !== true) return sql.raw('1 = 1')
  if (input.submitterUserId === undefined) return sql.raw('1 = 0')
  return sql`NOT EXISTS (
          SELECT 1 FROM ${rows.ledger}
          WHERE form_name = ${input.formName}
            AND submitter_user_id = ${input.submitterUserId}
            AND status IN (${rows.statusList})
            AND deleted_at IS NULL${andOwned(ownedWhereFiled(dialect, ORGANIZATION))}
        )`
}
