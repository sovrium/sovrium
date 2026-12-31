/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { BatchValidationError } from '@/application/ports/repositories/tables/batch-repository'
import {
  reportCommittedRows,
  type CommittedRowChange,
} from '@/application/ports/services/record-change-feed'
import { BusinessRuleViolationError } from '@/domain/errors'
import { signatureKeptRefusal } from '@/domain/models/app/tables/fields/field-types/media/signature-value-validation'
import { upsertUpdateChange } from '@/domain/models/app/tables/insert-only-field-service'
import { withoutUnchangedEncrypted } from '@/infrastructure/crypto/field-encrypt'
import { DatabaseError, ValidationError } from '@/infrastructure/database'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { withOutboxTransaction } from '@/infrastructure/webhooks/webhook-outbox-queries'
import { injectCreateAuthorship } from '../mutation-helpers/authorship-helpers'
import { givenEntries, resolveArrayColumnTypes } from '../mutation-helpers/column-value-encoding'
import { rowAfterTriggers } from '../mutation-helpers/record-fetch-helpers'
import { confirmBatchReferences } from '../mutation-helpers/reference-confirmation'
import { buildUpdateSetClauseCRUD, emptyColumnsGuard } from '../mutation-helpers/update-helpers'
import { activityEntriesWriter } from '../query-helpers/activity-log-helpers'
import { entriesBeforeCommit } from '../query-helpers/row-change-entries'
import {
  andWritableWithinReach,
  tenantTarget,
  type TenantDialect,
  type TenantTransactionOn,
} from '../statement/tenant-relation'
import { validateColumnName } from '../statement/validation'
import { createSingleRecord } from './batch-helpers'
import {
  findExistingRecord,
  judgedCreate,
  judgedMatch,
  judgedUpsert,
} from './batch-upsert-judgement'
import {
  refuseEmptyUpsert,
  validateAllRecordsHaveRequiredFields,
  validateMergeFieldsPresent,
} from './batch-upsert-validation'
import type { UpsertRowDrafter } from '@/application/ports/repositories/tables/batch-repository'
import type { UpsertRuleJudge } from '@/application/ports/repositories/tables/in-transaction-rule-judge'
import type { HeldReference } from '@/application/ports/repositories/tables/record-write-references'
import type { EncryptedColumns } from '@/domain/models/app/tables/write-only-field-service'
import type { Session } from '@/infrastructure/auth/better-auth/schema'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * Helper to update existing record
 *
 * The SET clause comes from the SINGLE shared builder
 * (`buildUpdateSetClauseCRUD`), the one the CRUD update and `batch-update`
 * already use. A private copy binding every value with `sql\`${value}\`` breaks
 * arrays, because drizzle expands a JS array into a SQL ROW CONSTRUCTOR —
 * `['a','b']` becomes `($1, $2)`. Array-valued fields (`multi-select`,
 * `multiple-attachments`, any JSON column holding an array) would then fail by
 * ARITY rather than by type: two or more elements raise a row-constructor
 * error, an empty array produces invalid syntax, and a ONE-element array binds
 * to `($1)` — legal scalar syntax — so the upsert answers 200 and silently
 * stores the bare string where the array belongs.
 *
 * Any path that COPIES the clause builder instead of calling it is exposed to
 * the same defect, so every path delegates.
 */
async function updateSingleRecord(
  on: TenantTransactionOn,
  tableName: string,
  recordId: string,
  params: {
    readonly fields: Record<string, unknown>
    readonly fieldsToMergeOn: readonly string[]
    readonly insertOnlyFields: readonly string[]
    readonly writeOnce: readonly string[]
    readonly encrypted: EncryptedColumns
  }
): Promise<Record<string, unknown> | undefined> {
  // A merge key is already equal, and an insert-only column (creation date,
  // created-by author) describes the row's creation, which happened once: an
  // update rewrites neither. SQLite has no trigger to restore `created_at`, so
  // dropping it here is what keeps the rule on both engines.
  const updateEntries = givenEntries(upsertUpdateChange(params.fields, params))
  if (updateEntries.length === 0) return undefined

  // Same array-encoding resolution the create branch performs, and for the same
  // reason: a `text[]` column needs a native array literal, a `jsonb` one needs
  // JSON, and PostgreSQL rejects the wrong choice outright.
  const setClause = buildUpdateSetClauseCRUD(
    { dialect: on.dialect, tableName },
    updateEntries,
    await resolveArrayColumnTypes(on, tableName, [Object.fromEntries(updateEntries)]),
    params.encrypted
  )

  // A write-once column (a signature) is filled only while empty: the matched row
  // holding one already is left as it is, and the upsert refused.
  const emptyColumns = params.writeOnce.filter((column) =>
    updateEntries.some(([name]) => name === column)
  )
  const guard = emptyColumnsGuard(emptyColumns)
  const result = await executeRawOn(
    on.dialect.kind,
    on.tx,
    sql`UPDATE ${tenantTarget(on.dialect, tableName)} SET ${setClause} WHERE id = ${recordId}${guard}${andWritableWithinReach(on.dialect, tableName)} RETURNING *`
  )

  const [updated] = result
  const [filled] = emptyColumns
  if (updated === undefined && filled !== undefined) throw signatureKeptRefusal(filled)
  return updated === undefined ? undefined : { ...(await rowAfterTriggers(on, tableName, updated)) }
}

type UpsertResult = {
  readonly records: readonly Record<string, unknown>[]
  readonly created: number
  readonly updated: number
  /** Every row the upsert wrote, reported once the transaction commits. */
  readonly committed: readonly CommittedRowChange[]
}

/** The accumulator after one row was written — counted, echoed, and kept for the change stream. */
const withCommitted = (
  acc: UpsertResult,
  kind: 'created' | 'updated',
  change: CommittedRowChange & { readonly row: Record<string, unknown> }
): UpsertResult => ({
  records: [...acc.records, change.row],
  created: acc.created + (kind === 'created' ? 1 : 0),
  updated: acc.updated + (kind === 'updated' ? 1 : 0),
  committed: [...acc.committed, change],
})

/**
 * Handle update path in upsert
 */
function handleUpsertUpdate(
  on: TenantTransactionOn,
  params: {
    readonly session: Readonly<Session>
    readonly tableName: string
    readonly fields: Record<string, unknown>
    readonly fieldsToMergeOn: readonly string[]
    readonly insertOnlyFields: readonly string[]
    readonly writeOnce: readonly string[]
    readonly encrypted: EncryptedColumns
    readonly existing: Record<string, unknown>
    readonly acc: UpsertResult
  }
): Effect.Effect<UpsertResult, DatabaseError | ValidationError> {
  return Effect.gen(function* () {
    const recordId = String(params.existing.id)
    const updated = yield* Effect.tryPromise({
      try: async () =>
        updateSingleRecord(on, params.tableName, recordId, {
          // An encrypted value rewritten unchanged is left as stored (ADR-060 D6).
          fields: {
            ...withoutUnchangedEncrypted(params.fields, params.existing, params.encrypted),
          },
          fieldsToMergeOn: params.fieldsToMergeOn,
          insertOnlyFields: params.insertOnlyFields,
          writeOnce: params.writeOnce,
          encrypted: params.encrypted,
        }),
      catch: (error) =>
        error instanceof ValidationError
          ? error
          : new DatabaseError(`Failed to update record in ${params.tableName}`, error),
    })

    if (!updated) {
      return {
        records: [...params.acc.records, params.existing],
        created: params.acc.created,
        updated: params.acc.updated + 1,
        committed: params.acc.committed,
      }
    }

    return withCommitted(params.acc, 'updated', {
      tableName: params.tableName,
      event: 'update',
      recordId,
      row: updated,
      previous: params.existing,
    })
  })
}

/**
 * Handle create path in upsert
 */
function handleUpsertCreate(
  on: TenantTransactionOn,
  params: {
    readonly session: Readonly<Session>
    readonly tableName: string
    readonly fields: Record<string, unknown>
    readonly encrypted: EncryptedColumns
    readonly acc: UpsertResult
  }
): Effect.Effect<UpsertResult, DatabaseError | ValidationError> {
  return Effect.gen(function* () {
    const created = yield* Effect.tryPromise({
      try: async () => {
        // The literal `created_by`/`updated_by` columns get the session's
        // author, exactly as batch create does — without it an upsert into a
        // table with a NOT NULL author column could never insert.
        const fields = await injectCreateAuthorship(
          params.fields,
          params.session.userId,
          on,
          params.tableName
        )
        return createSingleRecord(
          on,
          params.tableName,
          fields,
          // Same array-encoding resolution the batch-create path uses. Scoped
          // to this record because upsert interleaves creates with updates, so
          // there is no batch-wide column union to hoist; the lookup skips its
          // round-trip when nothing here is array-shaped.
          {
            arrayColumnTypes: await resolveArrayColumnTypes(on, params.tableName, [fields]),
            encrypted: params.encrypted,
          }
        )
      },
      catch: (error) => {
        // If this is a ValidationError, propagate it as-is
        if (error instanceof ValidationError) {
          return error
        }
        return new DatabaseError(`Failed to create record in ${params.tableName}`, error)
      },
    })

    if (!created) return params.acc

    return withCommitted(params.acc, 'created', {
      tableName: params.tableName,
      event: 'insert',
      recordId: String(created.id),
      row: created,
    })
  })
}

/**
 * Process single upsert operation
 */
function processSingleUpsert(
  on: TenantTransactionOn,
  params: {
    readonly session: Readonly<Session>
    readonly tableName: string
    readonly fields: Record<string, unknown>
    readonly index: number
    readonly fieldsToMergeOn: readonly string[]
    readonly insertOnlyFields: readonly string[]
    readonly writeOnce: readonly string[]
    readonly encrypted: EncryptedColumns
    readonly hiddenIds: readonly string[]
    readonly judge: UpsertRuleJudge | undefined
    readonly drafted: UpsertRowDrafter | undefined
    readonly acc: UpsertResult
  }
): Effect.Effect<UpsertResult, DatabaseError | ValidationError | BusinessRuleViolationError> {
  return Effect.gen(function* () {
    const existing = yield* findExistingRecord(on, params.tableName, params.fields, params)
    // The row as it writes, against the record it matched (the SQLite first drafts).
    const fields = { ...(params.drafted?.(params.fields, existing) ?? params.fields) }

    if (existing) {
      yield* judgedMatch(on, params.tableName, { index: params.index, existing }, params.judge)
      return yield* handleUpsertUpdate(on, { ...params, fields, existing })
    }

    // No record matches — even one this row matched before the transaction
    // opened, since deleted or moved off the merge key: the row is judged as
    // the create it has become, on exactly the row it inserts.
    const created = { index: params.index, fields: params.fields }
    yield* judgedCreate(on, params.tableName, created, params.judge)
    return yield* handleUpsertCreate(on, { ...params, fields })
  })
}

/**
 * Every row of the upsert written in turn, inside its transaction: the rules
 * judged first on every row, as the update of the record it matches or the
 * create of the row it inserts, then each row matched again, judged once more
 * as what it has become, and written.
 */
const judgedUpsertRows = (
  on: TenantTransactionOn,
  recordsData: readonly Record<string, unknown>[],
  write: Omit<Parameters<typeof processSingleUpsert>[1], 'fields' | 'index' | 'acc'>
) =>
  Effect.gen(function* () {
    const { tableName, judge } = write
    yield* judgedUpsert(on, tableName, recordsData, { merge: write, judge })
    return yield* Effect.reduce(
      recordsData,
      () => ({ records: [], created: 0, updated: 0, committed: [] }) as UpsertResult,
      (acc, fields, index) => processSingleUpsert(on, { ...write, fields, index, acc })
    )
  })

/** How an upsert matches, stamps, judges and guards its rows. */
interface UpsertOptions {
  readonly fieldsToMergeOn: readonly string[]
  readonly insertOnlyFields?: readonly string[]
  readonly hiddenIds?: readonly string[]
  readonly references?: readonly HeldReference[]
  /** The rules, judged on every row inside the transaction (keyed by row position). */
  readonly judge?: UpsertRuleJudge | undefined
  /** Columns a matched row has written only while empty (signatures). */
  readonly writeOnce?: readonly string[] | undefined
  /** The write-only columns stored encrypted (ADR-060), sealed by both builders. */
  readonly encrypted: EncryptedColumns
  /** The fields each row writes against the record it matched (the SQLite first drafts). */
  readonly drafted?: UpsertRowDrafter | undefined
}

/** The rows an upsert wrote: reported to the change stream, and each its activity entry's subject. */
const committedOf = (upserted: UpsertResult): readonly CommittedRowChange[] => upserted.committed

/**
 * Upsert records (create or update based on merge fields)
 */
export const upsertRecords =
  (db: PortableDb, dialect: TenantDialect) =>
  (
    session: Readonly<Session>,
    tableName: string,
    recordsData: readonly Record<string, unknown>[],
    options: UpsertOptions
  ): Effect.Effect<
    Omit<UpsertResult, 'committed'>,
    DatabaseError | BatchValidationError | ValidationError | BusinessRuleViolationError
  > => {
    const { fieldsToMergeOn, insertOnlyFields = [], hiddenIds = [], writeOnce = [] } = options
    return Effect.gen(function* () {
      yield* refuseEmptyUpsert(recordsData, fieldsToMergeOn)
      fieldsToMergeOn.forEach((field) => validateColumnName(field))
      yield* validateMergeFieldsPresent(recordsData, fieldsToMergeOn)

      const merge = { fieldsToMergeOn, insertOnlyFields, hiddenIds }
      const write = {
        ...{ session, tableName, ...merge, writeOnce, judge: options.judge },
        ...{ encrypted: options.encrypted, drafted: options.drafted },
      }
      const result = yield* withOutboxTransaction(
        { client: db, dialect },
        session.userId,
        committedOf,
        // The entries commit with the rows: their locks order them before a delete for good.
        entriesBeforeCommit(yield* activityEntriesWriter(dialect), session, committedOf)
      )(
        (tx) =>
          Effect.gen(function* () {
            const on = { tx, dialect }
            yield* confirmBatchReferences(on, tableName, options.references)
            yield* validateAllRecordsHaveRequiredFields(on, tableName, recordsData)
            return yield* judgedUpsertRows(on, recordsData, write)
          }),
        (error) => {
          if (error instanceof DatabaseError || error instanceof BusinessRuleViolationError) {
            return error
          }
          // A constraint rejection from the create branch arrives typed, carrying
          // the client-safe wording from `CONSTRAINT_MESSAGES`. Falling through to
          // the wrap below would, because `ValidationError` carries no `cause`,
          // produce a `DatabaseError` with a dead chain — which `sanitizeError`
          // can only read as an unexplained fault and answer 500. The SAME caller
          // mistake would then be a 400 through batch create and a 500 through
          // upsert, blaming the caller on one route and paging the operator on
          // the other. The return type already admitted this class.
          if (error instanceof ValidationError) return error
          if (error instanceof BatchValidationError) {
            // Re-wrap BatchValidationError as DatabaseError to match return type
            return new DatabaseError(error.message, error)
          }
          return new DatabaseError(`Failed to upsert records in ${tableName}`, error)
        }
      )

      const { committed, ...outcome } = result
      // Reported once the transaction has committed — a rolled-back batch changed nothing.
      yield* reportCommittedRows(committed)
      return outcome
    })
  }
