/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
import { StaleWriteError, ValidationError } from '@/domain/errors'
import { SHEET_SUMMARIES_COLUMN } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-document-service'
import { sheetWriteMarkOf } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-write-validation'
import { signatureKeptRefusal } from '@/domain/models/app/tables/fields/field-types/media/signature-value-validation'
import { isLanguageMerge } from '@/domain/models/app/tables/translatable-write-service'
import { sealWrittenValue } from '@/infrastructure/crypto/field-encrypt'
import { DatabaseError, type PortableTx } from '@/infrastructure/database'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { languageMergeSql } from '@/infrastructure/database/sql/sql-translatable-writes'
import { bindJsonTextOn } from '@/infrastructure/database/sql/sql-utils'
import {
  andWritableWithinReach,
  keepingOrganization,
  tenantRelation,
  tenantTarget,
  type TenantDialect,
  type TenantTransactionOn,
} from '../statement/tenant-relation'
import { validateColumnName } from '../statement/validation'
import { encodeColumnValue, givenEntries } from './column-value-encoding'
import { rowAfterTriggers } from './record-fetch-helpers'
import type { EncryptedColumns } from '@/domain/models/app/tables/write-only-field-service'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/**
 * Validate fields object is not empty
 * Returns the given entries or throws error (Promise-based for transaction use).
 * A key whose value is `undefined` is not given ({@link givenEntries}): it
 * leaves its column as stored, and a write of nothing else is refused as empty.
 */
export async function validateFieldsNotEmpty(
  fields: Readonly<Record<string, unknown>>
): Promise<readonly (readonly [string, unknown])[]> {
  const entries = givenEntries(fields)

  if (entries.length === 0) {
    throw new DatabaseError('Cannot update record with no fields', undefined)
  }

  return entries
}

/**
 * Build UPDATE SET clause with validated columns (CRUD version)
 *
 * `arrayColumnTypes` answers the same question it answers for the INSERT
 * builder, and is answered by the same function — {@link encodeColumnValue}.
 * Resolve the map with `resolveArrayColumnTypes`, because PostgreSQL rejects
 * the wrong choice outright ("column is of type text[] but expression is of
 * type jsonb").
 *
 * It is REQUIRED rather than optional, and that is the whole point. When it was
 * optional, two of the three update paths — the CRUD update and
 * `batch-update` — simply never passed it, and every `PATCH` of a
 * `multi-select` or `array` field answered 500 on PostgreSQL at every arity.
 * Nothing in the type system asked them to. A caller that genuinely has no
 * column introspection passes `{}` and states that; forgetting is no longer
 * spellable.
 *
 * An absent entry still means the JSONB-for-everything fallback, which is the
 * safe default: a JSONB literal written to a genuine array column fails loudly,
 * whereas guessing `text[]` for a JSONB column would silently corrupt data.
 *
 * `encrypted` is REQUIRED for the same reason, as on `buildInsertClauses`: each
 * non-empty value of an encrypted write-only column is sealed into its envelope
 * here, and no caller can forget to ask.
 */
export function buildUpdateSetClauseCRUD(
  on: { readonly dialect: TenantDialect; readonly tableName: string },
  entries: readonly (readonly [string, unknown])[],
  arrayColumnTypes: Readonly<Record<string, string>>,
  encrypted: EncryptedColumns
): Readonly<ReturnType<typeof sql.join>> {
  const dialect = on.dialect.kind
  keepingOrganization(
    on.dialect,
    on.tableName,
    entries.map(([key]) => key)
  )
  const setClauses = entries.map(([key, given]) => {
    validateColumnName(key)
    // A sheet document the engine computed is stored as the text its batch serialised once.
    const sheet = sheetWriteMarkOf(given)
    if (sheet !== undefined)
      return sql`${sql.identifier(key)} = ${bindJsonTextOn(dialect, sheet.serialized)}`
    const value = sealWrittenValue(given, encrypted.get(key))
    // A translatable field's write merges into its stored map, never replaces it.
    const written = isLanguageMerge(value)
      ? languageMergeSql(dialect, key, value)
      : encodeColumnValue(dialect, value, arrayColumnTypes[key])
    return sql`${sql.identifier(key)} = ${written}`
  })
  return sql.join(setClauses, sql.raw(', '))
}

/** A sheet's summary, recorded beside its document by the same update, under the field's id. */
export interface SheetSummaryWrite {
  /** The field's id, as text: the key the summary is recorded under. */
  readonly key: string
  readonly summary: unknown
}

const SUMMARY_KEY = /^[A-Za-z0-9_-]{1,64}$/

/**
 * The summaries column as stored, keeping only the entries under `kept`: an
 * entry whose id the table no longer declares as a sheet is dropped.
 */
const keptSummaries = (dialect: DatabaseDialect, kept: readonly string[]): Readonly<SQL> => {
  const column = sql.identifier(SHEET_SUMMARIES_COLUMN)
  const keys = sql.join(
    kept.map((key) => sql`${key}`),
    sql.raw(', ')
  )
  const among = kept.length === 0 ? sql`FALSE` : sql`key IN (${keys})`
  return dialect === 'sqlite'
    ? sql`(SELECT json_group_object(key, json(value)) FROM json_each(COALESCE(${column}, '{}')) WHERE ${among})`
    : sql`(SELECT COALESCE(jsonb_object_agg(key, value), '{}'::jsonb) FROM jsonb_each(COALESCE(${column}, '{}'::jsonb)) WHERE ${among})`
}

/**
 * The summaries column set to itself with each written sheet's summary under
 * its field's id, in the SAME update as the document: a list then never reads
 * the summary of a document that was not stored. The other sheet fields'
 * summaries are kept as they are; an entry under an id the table no longer
 * declares as a sheet (`kept`) is dropped.
 */
export const sheetSummariesSet = (
  dialect: DatabaseDialect,
  writes: readonly SheetSummaryWrite[],
  kept: readonly string[]
): Readonly<SQL> => {
  const column = sql.identifier(SHEET_SUMMARIES_COLUMN)
  const merged = writes.reduce<Readonly<SQL>>(
    (current, { key, summary }) => {
      if (!SUMMARY_KEY.test(key))
        throw new DatabaseError(`Invalid sheet summary key: ${key}`, undefined)
      const json = JSON.stringify(summary)
      return dialect === 'sqlite'
        ? sql`json_set(${current}, ${`$."${key}"`}, json(${json}))`
        : sql`jsonb_set(${current}, ARRAY[${key}::text], ${json}::text::jsonb)`
    },
    keptSummaries(dialect, kept)
  )
  return sql`${column} = ${merged}`
}

/**
 * The predicate that holds when the stored `updated_at` is the optimistic-lock
 * token, compared to the MILLISECOND — the precision a client reads the token
 * at, while PostgreSQL stores microseconds.
 *
 * SQLite keeps `updated_at` as ISO-8601 text: `julianday` parses it whatever its
 * offset notation, and its double resolves well below a millisecond at present
 * dates, so rounding recovers the exact millisecond. PostgreSQL truncates, the
 * way a microsecond timestamp reads back as a JavaScript `Date`.
 */
const updatedAtIs = (dialect: TenantDialect, epochMs: number): Readonly<SQL> => {
  const column = sql.identifier('updated_at')
  return dialect.kind === 'sqlite'
    ? sql`CAST(ROUND((julianday(${column}) - 2440587.5) * 86400000) AS INTEGER) = ${epochMs}`
    : sql`FLOOR(EXTRACT(EPOCH FROM ${column}) * 1000)::bigint = ${epochMs}`
}

/**
 * `col IS NULL AND …` over columns a write fills only while they are empty (a
 * signature's): the one condition every write road guards them with.
 */
export const columnsAreEmpty = (columns: readonly string[]): Readonly<SQL> =>
  sql.join(
    columns.map((column) => {
      validateColumnName(column)
      return sql`${sql.identifier(column)} IS NULL`
    }),
    sql` AND `
  )

/** `AND col IS NULL …` for the columns the write fills only while empty; nothing when none. */
export const emptyColumnsGuard = (columns: readonly string[]): Readonly<SQL> =>
  columns.length === 0 ? sql`` : sql` AND ${columnsAreEmpty(columns)}`

/** A `sheet` column a write holds only while the stored document is still at `version`. */
export interface FieldVersionCondition {
  readonly column: string
  readonly version: number
}

/**
 * `AND <version of the stored document> = <version read> …` for each sheet
 * column the write conditions on (an empty column is a document at version 0),
 * evaluated in the UPDATE's own `WHERE`: of two batches computed on the same
 * version, the second matches nothing.
 */
const fieldVersionsGuard = (
  dialect: TenantDialect,
  conditions: readonly FieldVersionCondition[] = []
): Readonly<SQL> =>
  conditions.length === 0
    ? sql``
    : sql` AND ${sql.join(
        conditions.map(({ column, version }) => {
          validateColumnName(column)
          const stored =
            dialect.kind === 'sqlite'
              ? sql`json_extract(${sql.identifier(column)}, '$.version')`
              : sql`(${sql.identifier(column)}->>'version')::bigint`
          return sql`COALESCE(${stored}, 0) = ${version}`
        }),
        sql` AND `
      )}`

/**
 * The first of `columns` the row holds a value in, read after an UPDATE that
 * matched nothing: the write found it filled, so it is refused as the write-once
 * rule refuses it. `undefined` when the row is gone or every column is empty.
 */
async function filledColumnOf(
  tx: Readonly<PortableTx>,
  dialect: TenantDialect,
  target: { readonly tableName: string; readonly recordId: string },
  columns: readonly string[]
): Promise<string | undefined> {
  if (columns.length === 0) return undefined
  const [row] = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT ${sql.join(
      columns.map((column) => sql.identifier(column)),
      sql`, `
    )} FROM ${tenantRelation(dialect, target.tableName)} WHERE id = ${target.recordId}`
  )
  return columns.find((column) => row?.[column] !== null && row?.[column] !== undefined)
}

/**
 * Why an UPDATE of one record matched nothing, thrown: a write-once column it
 * found filled, a stale optimistic-lock token, or a record not there.
 */
async function refuseUnwrittenRow(
  tx: Readonly<PortableTx>,
  dialect: TenantDialect,
  target: {
    readonly tableName: string
    readonly recordId: string
    readonly expectedUpdatedAtMs?: number | undefined
    readonly fieldVersions?: readonly FieldVersionCondition[]
  },
  emptyColumns: readonly string[]
): Promise<never> {
  const filled = await filledColumnOf(tx, dialect, target, emptyColumns)
  if (filled !== undefined) throw signatureKeptRefusal(filled)
  if (target.expectedUpdatedAtMs !== undefined || (target.fieldVersions ?? []).length > 0) {
    throw new StaleWriteError(
      `Record ${target.recordId} in ${target.tableName} changed since it was read`,
      target.recordId
    )
  }
  // No row was updated: the record is not found, or access is denied
  throw new Error(`Record not found or access denied`)
}

/** The row an UPDATE answers with: as it returned it, or as read after its triggers. */
const answeredRow = async (
  on: TenantTransactionOn,
  tableName: string,
  row: Readonly<Record<string, unknown>>,
  readsRowAgain: boolean | undefined
): Promise<Readonly<Record<string, unknown>>> =>
  readsRowAgain === false ? row : rowAfterTriggers(on, tableName, row)

/**
 * Execute the UPDATE of one record, optionally guarded by its optimistic-lock
 * token. Promise-based for transaction use.
 *
 * With `expectedUpdatedAtMs`, the token check is part of the UPDATE's own
 * `WHERE`: the comparison and the write are ONE statement, so no other write
 * can land between them. On PostgreSQL a concurrent edit holding the row makes
 * this statement wait, then re-evaluate its `WHERE` against the committed row
 * — whose `updated_at` has moved — and match nothing. Matching nothing while a
 * token was given is a {@link StaleWriteError}; the caller has already read the
 * row inside the same transaction, so "absent" is not the explanation.
 *
 * `emptyColumns` (a signature's columns) are written only while they hold
 * nothing: the same `WHERE` requires each to be `NULL`, so of two writes racing
 * to fill one, the second matches nothing and is refused as a change to a
 * stored signature — whichever of them read the row first.
 */
export async function executeRecordUpdateCRUD(
  tx: Readonly<PortableTx>,
  dialect: TenantDialect,
  target: {
    readonly tableName: string
    readonly recordId: string
    /** The optimistic-lock token to compare, as epoch milliseconds; absent skips the check. */
    readonly expectedUpdatedAtMs?: number | undefined
    /** Columns the write fills only while they are empty. */
    readonly emptyColumns?: readonly string[]
    /** Sheet columns the write holds only while their document keeps its version. */
    readonly fieldVersions?: readonly FieldVersionCondition[]
    /** `false` when the `RETURNING` row is the stored row (see `update-returning-answer.ts`). */
    readonly readsRowAgain?: boolean
  },
  setClause: Readonly<ReturnType<typeof sql.join>>
): Promise<Record<string, unknown>> {
  const { tableName, recordId, expectedUpdatedAtMs, emptyColumns = [], fieldVersions } = target
  const tokenGuard =
    expectedUpdatedAtMs === undefined
      ? sql``
      : sql` AND ${updatedAtIs(dialect, expectedUpdatedAtMs)}`
  try {
    const result = await executeRawOn(
      dialect.kind,
      tx,
      sql`UPDATE ${tenantTarget(dialect, tableName)} SET ${setClause} WHERE id = ${recordId}${tokenGuard}${emptyColumnsGuard(emptyColumns)}${fieldVersionsGuard(dialect, fieldVersions)}${andWritableWithinReach(dialect, tableName)} RETURNING *`
    )
    if (result.length === 0) await refuseUnwrittenRow(tx, dialect, target, emptyColumns)
    return { ...(await answeredRow({ tx, dialect }, tableName, result[0]!, target.readsRowAgain)) }
  } catch (error) {
    if (error instanceof StaleWriteError || error instanceof ValidationError) throw error
    // Preserve "not found" or "access denied" in wrapper message for API error handling
    const errorMsg = error instanceof Error ? error.message : String(error)
    if (errorMsg.includes('not found') || errorMsg.includes('access denied')) {
      throw new DatabaseError(errorMsg, error)
    }
    throw new DatabaseError(`Failed to update record ${recordId} in ${tableName}`, error)
  }
}

/** A stored or client-sent `updated_at` as epoch milliseconds; `undefined` when unreadable. */
const epochMsOf = (value: unknown): number | undefined => {
  const ms =
    value instanceof Date ? value.getTime() : typeof value === 'string' ? Date.parse(value) : NaN
  return Number.isNaN(ms) ? undefined : ms
}

/**
 * The optimistic-lock token to enforce for this write, as epoch milliseconds —
 * or `undefined` when there is nothing to enforce: the caller sent no token, the
 * record is absent, the table does not track `updated_at`, or either value is
 * unreadable (a malformed comparison skips the check rather than block a
 * legitimate write).
 */
export function lockTokenToEnforce(
  token: string | undefined,
  storedRecord: Readonly<Record<string, unknown>> | undefined
): number | undefined {
  if (token === undefined || storedRecord === undefined) return undefined
  if (epochMsOf(storedRecord['updated_at']) === undefined) return undefined
  return epochMsOf(token)
}

/**
 * Whether the record read inside the write transaction still carries the token.
 * For a write that changes no column of the row (only its links), where there
 * is no UPDATE to carry the comparison.
 */
export function storedRecordCarriesToken(
  storedRecord: Readonly<Record<string, unknown>>,
  tokenMs: number
): boolean {
  return epochMsOf(storedRecord['updated_at']) === tokenMs
}
