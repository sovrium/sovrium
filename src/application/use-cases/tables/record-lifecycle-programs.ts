/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The three verbs that change a record's EXISTENCE rather than its contents —
 * restore, soft-delete, and permanent delete.
 *
 * None of them writes a field, so none of them touches the authorship stamp,
 * the many-to-many split, or the attachment-URL enrichment the write programs
 * next door are mostly made of. What they share instead is the soft-delete
 * state machine: `deleted_at` is the only column any of them reads or moves,
 * and the interesting cases are all about that column already being in the
 * wrong state — a restore of a row that was never deleted, a delete that has to
 * report whether it nulled a reference or refused on one.
 *
 * {@link restoreRecordProgram} is the only one that echoes a record, so it is
 * the only one that filters fields; its siblings return a count or a boolean,
 * which is exactly why a read-permission leak could survive in it for as long
 * as it did. The single-record address refusal comes from
 * `read-record-programs.ts` — see its docstring for why every verb under
 * `/records/:recordId` raises it.
 */

import { Effect } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { NotFoundError, UniqueConstraintViolationError, ValidationError } from '@/domain/errors'
import { formsBookingInto } from '@/domain/models/app/forms/form-appointment-slot-service'
import { filterReadableFields } from '@/domain/models/app/tables/field-read-filter-service'
import { transformRecord } from '@/domain/models/app/tables/record-transformer-service'
import { omitFromWriteEcho, writeEchoReaderOf } from './hidden-lookup-omission'
import { deletesRecordsOf } from './permissions/unowned-create'
import { announceRecordWrites } from './record-change-announcement'
import { refuseWhenNoSingleIdAddress } from './single-record-address-refusal'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { InTransactionRuleJudge } from '@/application/ports/repositories/tables/in-transaction-rule-judge'
import type { TableReadError } from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { BusinessRuleViolationError, DatabaseError } from '@/domain/errors'
import type { RestoreRecordResponse } from '@/domain/models/api/tables/tables'
import type { App } from '@/domain/models/app'

/**
 * The restored row as its caller may read it — groups included — or as stored
 * when the caller is not named (an automation's restore).
 */
const readableEcho = (
  tableName: string,
  record: Readonly<Record<string, unknown>>,
  params:
    | { readonly app?: App; readonly userRole?: string; readonly userGroups?: readonly string[] }
    | undefined
): Readonly<Record<string, unknown>> => {
  const { app, userRole, userGroups = [] } = params ?? {}
  if (!app || !userRole) return record
  return filterReadableFields({
    app,
    tableName,
    caller: { role: userRole, groups: userGroups },
    record,
  })
}

/**
 * The refusal a restore's marker row stands for: a record not in the trash
 * (vs. a missing row), or a unique value a live record holds since.
 */
const restoreRefusalOf = (
  record: Readonly<Record<string, unknown>> | null
): Readonly<ValidationError> | Readonly<UniqueConstraintViolationError> | undefined => {
  if (record === null || !('_error' in record)) return undefined
  if (record['_error'] === 'not_deleted') return new ValidationError('Record is not deleted')
  if (record['_error'] === 'unique_conflict')
    return new UniqueConstraintViolationError(
      'Restore duplicates a unique value',
      undefined,
      String(record['field'])
    )
  return undefined
}

/**
 * The restored row less what its caller's read of it would leave out — judged
 * on the raw row, before the field filter can drop a lookup's key.
 */
const restoredEcho = (
  session: Readonly<UserSession>,
  tableName: string,
  record: Readonly<Record<string, unknown>>,
  params:
    | { readonly app?: App; readonly userRole?: string; readonly userGroups?: readonly string[] }
    | undefined
) =>
  omitFromWriteEcho(
    params?.app,
    tableName,
    [record],
    writeEchoReaderOf(session, params ?? {})
  ).pipe(Effect.map(([echoed]) => echoed ?? record))

export function restoreRecordProgram(
  session: Readonly<UserSession>,
  tableName: string,
  recordId: string,
  params?: {
    readonly app?: App
    readonly userRole?: string
    /** The caller's groups: a field read grant may name a group. */
    readonly userGroups?: readonly string[]
    /** The table's business rules, judged inside the restore on the trashed row. */
    readonly judge?: InTransactionRuleJudge | undefined
  }
): Effect.Effect<
  RestoreRecordResponse,
  | TableReadError
  | NotFoundError
  | ValidationError
  | UniqueConstraintViolationError
  | BusinessRuleViolationError,
  TableRepository | DataSourceRepository | AuthRepository | OrganizationBoundary
> {
  return Effect.gen(function* () {
    const repo = yield* TableRepository
    yield* refuseWhenNoSingleIdAddress(params?.app, tableName)
    const record = yield* repo.restoreRecord(session, tableName, recordId, params?.judge)
    const refusal = restoreRefusalOf(record)
    if (refusal !== undefined) return yield* Effect.fail(refusal)
    if (!record) return yield* Effect.fail(new NotFoundError('Record not found'))
    const restored = yield* restoredEcho(session, tableName, record, params)

    // The restore echo is a record-bearing response and must strip fields the
    // caller may not read, exactly like the GET/PATCH/POST echoes. The only
    // gate on this route is `permissions.delete`, so without this a role that
    // may restore a row but may not read one of its columns got that column
    // back in the echo. `restoreRecordProgram` previously took no `app` and no
    // `userRole` and therefore structurally could not filter. Its batch sibling
    // returns a count and has no such shape, which is why the leak survived.
    return {
      success: true as const,
      record: transformRecord(
        readableEcho(tableName, restored, params),
        params?.app ? { app: params.app, tableName } : undefined
      ),
    }
  }).pipe(announceRecordWrites(params?.app), Effect.withSpan('tables.restore-record-program'))
}

/**
 * What a delete is judged by: the app, whose name keys the delete of the
 * record's AI-field statuses, and the table's rules judged inside its transaction.
 */
interface DeleteRules {
  readonly app: App
  readonly judge?: InTransactionRuleJudge | undefined
}

/** The answer to a delete that found no record. */
const NOT_DELETED = { success: false, setNullPerformed: false, restrictViolation: false } as const

/** Soft-delete a record. Wraps Infrastructure for layer architecture. */
export function deleteRecordProgram(
  session: Readonly<UserSession>,
  tableName: string,
  recordId: string,
  { app, judge }: DeleteRules
): Effect.Effect<
  { success: boolean; setNullPerformed: boolean; restrictViolation: boolean },
  DatabaseError | ValidationError | BusinessRuleViolationError,
  TableRepository | OrganizationBoundary
> {
  return Effect.gen(function* () {
    const repo = yield* TableRepository
    yield* refuseWhenNoSingleIdAddress(app, tableName)
    if (!(yield* deletesRecordsOf(tableName))) return NOT_DELETED
    return yield* repo.deleteRecord(session, tableName, recordId, {
      app,
      ...(judge === undefined ? {} : { judge }),
    })
  }).pipe(announceRecordWrites(app), Effect.withSpan('tables.delete-record-program'))
}

/** Permanently delete a record. Wraps Infrastructure for layer architecture. */
export function permanentlyDeleteRecordProgram(
  session: Readonly<UserSession>,
  tableName: string,
  recordId: string,
  { app, judge }: DeleteRules
): Effect.Effect<
  boolean,
  DatabaseError | BusinessRuleViolationError,
  TableRepository | OrganizationBoundary
> {
  return Effect.gen(function* () {
    const repo = yield* TableRepository
    if (!(yield* deletesRecordsOf(tableName))) return false
    return yield* repo.permanentlyDeleteRecord(session, tableName, recordId, {
      ...(judge === undefined ? {} : { judge }),
      ...{ appId: app.name, tables: app.tables },
      // A booking deleted for good takes the form submission that made it.
      erasedForms: formsBookingInto(app.forms, tableName),
    })
  }).pipe(announceRecordWrites(app), Effect.withSpan('tables.permanently-delete-record-program'))
}
