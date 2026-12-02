/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { StaleWriteError } from '@/domain/errors'
import { sheetWriteMarkOf } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-write-validation'
import { withoutUnchangedEncrypted } from '@/infrastructure/crypto/field-encrypt'
import { DatabaseError } from '@/infrastructure/database'
import { turnedAcceptances } from '@/infrastructure/database/ai-compute-status-sql'
import { confirmAccountsInTransaction } from './account-confirmation'
import { injectUpdateAuthorship } from './authorship-helpers'
import { resolveArrayColumnTypes } from './column-value-encoding'
import {
  removeManyToManyLinksInTransaction,
  writeManyToManyLinksInTransaction,
  type ManyToManyLink,
} from './many-to-many-helpers'
import { fetchRecordById } from './record-fetch-helpers'
import { judgeInTransaction } from './rule-judgement'
import {
  buildUpdateSetClauseCRUD,
  sheetSummariesSet,
  executeRecordUpdateCRUD,
  lockTokenToEnforce,
  storedRecordCarriesToken,
  validateFieldsNotEmpty,
} from './update-helpers'
import type { InTransactionRuleJudge } from '@/application/ports/repositories/tables/in-transaction-rule-judge'
import type { AccountReference } from '@/application/ports/repositories/tables/record-write-accounts'
import type { App } from '@/domain/models/app'
import type { EncryptedColumns } from '@/domain/models/app/tables/write-only-field-service'
import type { Session } from '@/infrastructure/auth/better-auth/schema'
import type { PortableTx } from '@/infrastructure/database'
import type { Dialect, TransactionOn } from '@/infrastructure/database/drizzle/layer'

/** What a single-record update writes, inside its one transaction. */
export interface UpdateRecordInput {
  readonly fields: Readonly<Record<string, unknown>>
  readonly app?: App
  /** Many-to-many links to add with the row (idempotent). */
  readonly links?: readonly ManyToManyLink[]
  /** Many-to-many links to remove with the row (a pair not linked is a no-op). */
  readonly unlinks?: readonly ManyToManyLink[]
  /** The optimistic-lock token the caller last read (`updatedAt`). */
  readonly expectedUpdatedAt?: string
  /**
   * Who the change is recorded as made through, when not the records API (a form
   * edit link: `{ form, submission }`). With it, the update's activity entry
   * holds this context and only the written fields whose values changed; without
   * it, the whole row before and after, as every records-API update records it.
   */
  readonly auditContext?: Readonly<Record<string, string>>
  /**
   * The reviewed AI fields whose waiting proposal the write accepts: its
   * activity entry records them as `acceptedProposals`, the person's own
   * update with values that came from a proposal.
   */
  readonly acceptedProposals?: readonly string[]
  /** Accounts its lists of people name, confirmed before anything else in the transaction. */
  readonly accounts?: readonly AccountReference[]
  /** The table's business rules, judged on the row as this transaction reads it. */
  readonly judge?: InTransactionRuleJudge
  /**
   * Columns written only while they are empty (a table's signature columns):
   * the UPDATE of any it carries requires it still `NULL`, and a write that
   * finds one filled is refused with a `ValidationError`.
   */
  readonly writeOnce?: readonly string[]
  /** The write-only columns stored encrypted, sealed by the SET builder. */
  readonly encrypted: EncryptedColumns
}

/** What the update transaction hands back to the logging that follows the commit. */
interface UpdateTransactionOutcome {
  readonly recordBefore: Record<string, unknown> | undefined
  readonly updatedRecord: Record<string, unknown>
  /** Whether the row itself was written — a links-only update leaves it as it is. */
  readonly rowWritten: boolean
  /** Whether a link of the record was added or removed: the record then changed, its row aside. */
  readonly linksWritten?: boolean
  /**
   * The row as its UPDATE wrote it, when `updatedRecord` was read again after
   * the links changed: what the activity entry records, which holds a row's
   * own columns.
   */
  readonly writtenRow?: Record<string, unknown>
}

/** The record an update targets, and who writes it. */
interface UpdateTarget {
  readonly session: Readonly<Session>
  readonly tableName: string
  readonly recordId: string
}

/**
 * Add then remove the record's many-to-many links on the open transaction, and
 * answer whether a link was added or removed: a list that names the links the
 * record already has, or removes none it has, changes nothing.
 */
const writeLinkChanges = async (
  { tx, dialect }: TransactionOn,
  target: { readonly sourceTable: string; readonly sourceId: string | number },
  input: Readonly<UpdateRecordInput>
): Promise<boolean> => {
  const added = await writeManyToManyLinksInTransaction(
    { tx, dialect },
    { ...target, links: input.links ?? [] }
  )
  const removed = await removeManyToManyLinksInTransaction(
    { tx, dialect },
    { ...target, links: input.unlinks ?? [] }
  )
  return added + removed > 0
}

/**
 * A links-only update: the row is left as it is (no UPDATE to carry the token,
 * so the token is compared on the row read inside this same transaction). It
 * is a change of the record all the same, and says so when a link was added
 * or removed.
 */
async function updateLinksOnly(
  { tx, dialect }: TransactionOn,
  target: UpdateTarget,
  input: Readonly<UpdateRecordInput>,
  before: Readonly<Record<string, unknown>> | undefined
): Promise<UpdateTransactionOutcome> {
  if (before === undefined) return { recordBefore: undefined, updatedRecord: {}, rowWritten: false }
  const tokenMs = lockTokenToEnforce(input.expectedUpdatedAt, before)
  if (tokenMs !== undefined && !storedRecordCarriesToken(before, tokenMs)) {
    throw new StaleWriteError(
      `Record ${target.recordId} in ${target.tableName} changed since it was read`,
      target.recordId
    )
  }
  const sourceId = before['id'] as string | number
  const linksWritten = await writeLinkChanges(
    { tx, dialect },
    { sourceTable: target.tableName, sourceId },
    input
  )
  // Read again once its links changed: the values a row computes from them moved with them.
  const after = linksWritten
    ? await fetchRecordById({ tx, dialect }, target.tableName, target.recordId)
    : undefined
  return {
    recordBefore: { ...before },
    updatedRecord: { ...(after ?? before) },
    rowWritten: false,
    linksWritten,
  }
}

/** The sheet columns a write carries a document the engine computed for, with their marks. */
const sheetWritesOf = (fields: Readonly<Record<string, unknown>>) =>
  Object.entries(fields).flatMap(([column, value]) => {
    const mark = sheetWriteMarkOf(value)
    return mark === undefined ? [] : [[column, mark] as const]
  })

/** Each sheet column the write holds only while its document keeps the version it was computed on. */
const sheetVersionConditionsOf = (fields: Readonly<Record<string, unknown>>) =>
  sheetWritesOf(fields).map(([column, mark]) => ({ column, version: mark.expectedVersion }))

/**
 * What the UPDATE holds on: the optimistic-lock token, the write-once columns
 * still empty, and each sheet column still at the version its batch read.
 */
const updateConditions = (
  input: Readonly<UpdateRecordInput>,
  before: Readonly<Record<string, unknown>> | undefined,
  fields: Readonly<Record<string, unknown>>
) => ({
  expectedUpdatedAtMs: lockTokenToEnforce(input.expectedUpdatedAt, before),
  emptyColumns: (input.writeOnce ?? []).filter((column) => Object.hasOwn(fields, column)),
  fieldVersions: sheetVersionConditionsOf(fields),
})

/** The SET clause, with each sheet batch's summary recorded beside its document in the same update. */
const withSheetSummaries = (
  dialect: Dialect,
  fields: Readonly<Record<string, unknown>>,
  fieldsSet: Readonly<ReturnType<typeof sql.join>>
): Readonly<ReturnType<typeof sql.join>> => {
  const marks = sheetWritesOf(fields).map(([, mark]) => mark)
  const summaries = marks.map((mark) => ({ key: mark.summaryKey, summary: mark.summary }))
  const kept = marks[0]?.summaryKeys ?? []
  return summaries.length === 0
    ? fieldsSet
    : sql.join([fieldsSet, sheetSummariesSet(dialect.kind, summaries, kept)], sql.raw(', '))
}

/** A stored `updated_at` as the token string the lock compares, when the row carries one. */
const tokenOf = (row: Readonly<Record<string, unknown>> | undefined): string | undefined => {
  const value = row?.['updated_at']
  if (value instanceof Date) return value.toISOString()
  return typeof value === 'string' ? value : undefined
}

/**
 * The business rules, judged on the row as this transaction reads it (see
 * `rule-judgement.ts`), and the optimistic-lock token the write then compares:
 * the caller's own when it sent one, else that of the row the rules were judged
 * on — so the row the UPDATE changes is the row the rules judged, or nothing
 * is written. A row the judgement cannot find (removed, or moved to the trash,
 * since the door read it) is not found. Without rules, only the caller's token.
 */
async function judgedToken(
  on: TransactionOn,
  target: UpdateTarget,
  input: Readonly<UpdateRecordInput>
): Promise<string | undefined> {
  if (input.judge === undefined) return input.expectedUpdatedAt
  const rows = await judgeInTransaction(on, target.tableName, [target.recordId], input.judge)
  const judged = rows.get(target.recordId)
  if (judged === undefined) throw new DatabaseError('Record not found or access denied', undefined)
  return input.expectedUpdatedAt ?? tokenOf(judged)
}

/**
 * The link changes of an update that wrote its row. Once a link was added or
 * removed the row is read again: the values it computes from its links moved
 * with them, and the answer holds one moment of the record.
 */
async function withLinkChanges(
  { tx, dialect }: TransactionOn,
  { tableName, recordId }: UpdateTarget,
  input: Readonly<UpdateRecordInput>,
  rows: {
    readonly before: Record<string, unknown> | undefined
    readonly updated: Record<string, unknown>
  }
): Promise<UpdateTransactionOutcome> {
  const { before, updated } = rows
  const sourceId = updated['id'] as string | number
  const linksWritten = await writeLinkChanges(
    { tx, dialect },
    { sourceTable: tableName, sourceId },
    input
  )
  if (!linksWritten) return { recordBefore: before, updatedRecord: updated, rowWritten: true }
  const after = await fetchRecordById({ tx, dialect }, tableName, recordId)
  return {
    recordBefore: before,
    updatedRecord: { ...(after ?? updated) },
    rowWritten: true,
    linksWritten,
    writtenRow: updated,
  }
}

/**
 * The update transaction: the business rules judged on the row as it stands,
 * the row (its optimistic-lock token checked in the UPDATE itself), then its
 * link changes, on the same `tx` — so a refusal, a refused link or a stale
 * token throws out of the body and the driver rolls back every part of the
 * change. With no columns to write, only the links change.
 */
export async function runUpdateRecordTransaction(
  tx: Readonly<PortableTx>,
  dialect: Dialect,
  target: UpdateTarget,
  params: Readonly<UpdateRecordInput>
): Promise<UpdateTransactionOutcome> {
  const { session, tableName, recordId } = target
  // First, before any row lock this write takes. An erasure takes the account
  // before any record too, so the two queue on the account and never hold a
  // record the other waits for.
  await confirmAccountsInTransaction(tx, dialect, params.accounts)
  const token = await judgedToken({ tx, dialect }, target, params)
  const before = await fetchRecordById({ tx, dialect }, tableName, recordId)
  const input = {
    ...params,
    ...(token === undefined ? {} : { expectedUpdatedAt: token }),
    fields: withoutUnchangedEncrypted(params.fields, before, params.encrypted),
  }
  if (Object.keys(input.fields).length === 0)
    return updateLinksOnly({ tx, dialect }, target, input, before)

  const fields = await injectUpdateAuthorship(
    input.fields,
    session.userId,
    { tx, dialect },
    tableName
  )
  const entries = await validateFieldsNotEmpty(fields)
  // Same resolution the CREATE path performs, and for the same reason: a
  // `text[]` column needs a native array literal, a `jsonb` one needs JSON, and
  // PostgreSQL rejects the wrong choice outright.
  const setClause = withSheetSummaries(
    dialect,
    fields,
    buildUpdateSetClauseCRUD(
      dialect.kind,
      entries,
      await resolveArrayColumnTypes({ tx, dialect }, tableName, [fields]),
      input.encrypted
    )
  )
  const updated = await executeRecordUpdateCRUD(
    tx,
    dialect,
    { tableName, recordId, ...updateConditions(input, before, fields) },
    setClause
  )
  return withLinkChanges({ tx, dialect }, target, input, { before, updated })
}

/**
 * What an update hands its activity entry: the rows before and after, which the
 * activity-log writer narrows to the fields whose value changed, and, for a
 * write made through another surface that names itself (`auditContext`, a form
 * edit link, a version restore), that context beside them.
 */
export function updateActivityChanges(
  params: Readonly<UpdateRecordInput>,
  before: Record<string, unknown> | undefined,
  after: Record<string, unknown>
): Record<string, unknown> {
  const changes = recordedChanges(params, before, after)
  const accepted = params.acceptedProposals ?? []
  return accepted.length === 0 ? changes : { ...changes, acceptedProposals: [...accepted] }
}

/** The values an update's activity entry records, before its accepted proposals are named. */
function recordedChanges(
  params: Readonly<UpdateRecordInput>,
  before: Record<string, unknown> | undefined,
  after: Record<string, unknown>
): Record<string, unknown> {
  // A sheet batch records its operations and versions, never the document (twice).
  const sheets = sheetWritesOf(params.fields)
  if (sheets.length > 0) {
    return { after: Object.fromEntries(sheets.map(([column, mark]) => [column, mark.history])) }
  }
  return { ...params.auditContext, before, after }
}

/**
 * {@link updateActivityChanges}, once the write committed: a reviewed field
 * named as accepted only where its proposal still waited at commit
 * (`turnedAcceptances`).
 */
export const committedUpdateChanges = (
  recordId: string,
  params: Readonly<UpdateRecordInput>,
  before: Record<string, unknown> | undefined,
  after: Record<string, unknown>
): Effect.Effect<Record<string, unknown>> =>
  Effect.map(turnedAcceptances(recordId, params.acceptedProposals), (acceptedProposals) =>
    updateActivityChanges({ ...params, acceptedProposals }, before, after)
  )
