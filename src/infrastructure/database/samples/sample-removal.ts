/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What `sovrium seed --remove` writes: the sample records and accounts of an
 * app, deleted for good in ONE transaction with the entry the activity log
 * keeps of it. The files go once it committed; each is owed a delete from
 * inside the transaction, so a run stopped in between leaves them to the next
 * sweep and nothing else to finish.
 */

import { and, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { recordDeletionPlan } from '@/domain/models/app/auth/organization-erasure-service'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import { isSignatureEvidenceKey } from '@/domain/models/app/signatures/signature-capture-service'
import { isAttachmentFieldType } from '@/domain/models/app/tables/field-type-classifier-service'
import { fileNamingColumnsOf } from '@/domain/models/app/tables/file-naming-columns-service'
import {
  accountVerdicts,
  heldSamples,
  recordKey,
  removesNothing,
  sampleRemovalReport,
  verdictsWithoutSignIn,
} from '@/domain/models/app/tables/sample-removal-service'
import { appendAuditEntryOrFail } from '@/infrastructure/audit-log/drizzle-store'
import { removeOwedObjects } from '../account-purge-bytes'
import {
  deleteCatalogRowsWhere,
  filesRecordsName,
  liveErasureSeams,
  readStoredAvatarImage,
  settleCommittedErasure,
} from '../account-purge-objects'
import { closeRequestsOnErasedRecords } from '../account-purge-record-locks'
import { fileStorageMetadataTable } from '../drizzle/dialect-schema'
import { fileKeysOfRow, fileNamingSelection } from '../file-naming-cells'
import {
  deleteRecordsById,
  physicalRelationOf,
} from '../organizations/organization-erasure-records'
import { asErasure } from '../organizations/organization-erasure-rows'
import { forgetRecordComments } from '../record-comments-memory-sql'
import { executeRawOn } from '../sql/dialect-execute'
import { chunksOf, inList, inTurn } from '../sql/statement-slices'
import { allowNobodyIn, requiredAmong } from './author-column-relaxation'
import {
  countNamed,
  countStayingNaming,
  namingTablesOf,
  readNotedAccounts,
  removeSampleAccount,
} from './sample-accounts-sql'
import { sampleNotesRef } from './sample-notes-sql'
import { heldTablesOf, readSampleLinks, readSampleRecords } from './sample-records-sql'
import type { DatabaseService, TransactionOn } from '../drizzle/layer'
import type { AuthorColumn } from './author-column-relaxation'
import type { StayingSamples } from './sample-accounts-sql'
import type { AuditLogEntry } from '@/domain/models/api/admin/audit-log/entry'
import type { App } from '@/domain/models/app'
import type { ErasedTable } from '@/domain/models/app/auth/organization-erasure-service'
import type {
  AccountVerdict,
  NotedAccount,
  SampleRemovalReport,
} from '@/domain/models/app/tables/sample-removal-service'

/** The app a removal runs in, and the organisation it is about, in an app serving several. */
export interface SampleScope {
  readonly app: App
  readonly organizationId?: string | undefined
}

/** What a removal would take out, and what it would leave. */
export interface SampleRemovalPlan {
  readonly report: SampleRemovalReport
  readonly verdicts: readonly AccountVerdict[]
  /** Whether the app has the sign-in its sample accounts are judged by. */
  readonly judged: boolean
  /** Whether a seed left any note in this app. */
  readonly noted: boolean
  /** The ids of the records that go, per table. */
  readonly going: ReadonlyMap<string, readonly string[]>
  readonly accounts: readonly NotedAccount[]
  /** The columns that must name somebody on a record that would name nobody. */
  readonly naming: readonly AuthorColumn[]
}

const idsByTable = (
  records: readonly { readonly table: string; readonly id: string }[]
): ReadonlyMap<string, readonly string[]> =>
  new Map(
    [...Map.groupBy(records, ({ table }) => table)].map(
      ([table, own]) => [table, own.map(({ id }) => id)] as const
    )
  )

const anyNote = async ({ tx, dialect }: TransactionOn): Promise<boolean> => {
  const found = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT 1 AS noted FROM ${sampleNotesRef(dialect)} LIMIT 1`
  )
  return found.length > 0
}

/** Read, on one transaction, everything a removal would do. */
const planOn = async (
  on: TransactionOn,
  { app, organizationId }: SampleScope,
  dryRun: boolean
): Promise<SampleRemovalPlan> => {
  const samples = await readSampleRecords(on, app, organizationId)
  const sampled = new Set(samples.map(({ table }) => table))
  const links = await readSampleLinks(on, { app, organizationId, tables: sampled })
  const held = heldSamples(samples, links)
  const staying: StayingSamples = {
    organizationId,
    held: idsByTable(samples.filter((sample) => held.has(recordKey(sample)))),
  }
  const tables = await namingTablesOf(on, app)
  const { accounts, ownAdministrators, judged } = await readNotedAccounts(on, app, tables, staying)
  const verdicts = judged
    ? accountVerdicts(accounts, ownAdministrators)
    : verdictsWithoutSignIn(accounts)
  const leaving = verdicts.flatMap(({ account, stays }) => (stays === undefined ? [account] : []))
  const leavingIds = leaving.map(({ id }) => id)
  const naming = await inTurn(tables, async (table) => {
    const authored = { people: table.authors, lists: [], accounts: leavingIds }
    const records = await countStayingNaming(on, table, authored, staying)
    const required = records === 0 ? [] : await requiredAmong(on, table.relation, table.authors)
    return required.map((column) => ({ relation: table.relation, column }))
  })
  return {
    report: sampleRemovalReport({
      dryRun,
      order: heldTablesOf(app).map(({ name }) => name),
      ...{ samples, held, verdicts },
      named: await countNamed(on, tables, leavingIds, staying),
    }),
    verdicts,
    judged,
    noted: await anyNote(on),
    going: idsByTable(samples.filter((sample) => !held.has(recordKey(sample)))),
    accounts: leaving,
    naming: naming.flat(),
  }
}

/** What a removal would take out of the app, read and nothing written. */
export const planSampleRemoval = (
  database: DatabaseService,
  scope: SampleScope
): Promise<SampleRemovalPlan> => asErasure(database, (on) => planOn(on, scope, true))

type Fields = NonNullable<App['tables']>[number]['fields']

/** The columns holding a file of the record's own: its attachments, and the mark of a signature. */
const fileHoldingColumnsOf = (fields: Fields | undefined): readonly string[] =>
  (fields ?? [])
    .filter(({ type }) => type === 'signature' || isAttachmentFieldType(type))
    .map(({ name }) => name)

/**
 * The files the records `ids` of a table hold, read while they exist. A file a
 * rich text shows by its address is not its record's: anybody's can be shown.
 */
const filesOf = async (
  { tx, dialect }: TransactionOn,
  app: App,
  table: string,
  ids: readonly string[]
): Promise<readonly string[]> => {
  const { fields } = app.tables?.find(({ name }) => name === table) ?? {}
  const files = { attachments: fileHoldingColumnsOf(fields), texts: [] }
  const selection = fileNamingSelection(files)
  if (selection === undefined) return []
  const read = await inTurn(chunksOf(ids), (chunk) =>
    executeRawOn(
      dialect.kind,
      tx,
      sql`SELECT ${selection.columns} FROM ${sql.identifier(physicalRelationOf(app, table))}
          WHERE ${selection.holdsOne} AND id IN (${inList(chunk)})`
    )
  )
  return read.flat().flatMap((row) => fileKeysOfRow(files, row))
}

/**
 * The catalogue rows of `keys` a removal may delete. In an app serving
 * organisations, a file recorded for another one than the run is about is
 * never among them, whatever a record of this one holds.
 */
const removableAmong = (
  { app, organizationId }: SampleScope,
  keys: readonly string[]
): SQL | undefined => {
  const files = fileStorageMetadataTable()
  const own =
    servesOrganizations(app) && organizationId !== undefined
      ? or(isNull(files.organizationId), eq(files.organizationId, organizationId))
      : undefined
  return and(inArray(files.key, [...keys]), own)
}

/** Delete the catalogue rows of `keys`, less those a record that stays holds or shows in a text. */
const deleteUnnamedFiles = async (
  { tx, dialect }: TransactionOn,
  scope: SampleScope,
  keys: readonly string[]
): Promise<readonly string[]> => {
  const tables = heldTablesOf(scope.app).map(({ name, fields }) => ({
    name,
    files: { ...fileNamingColumnsOf(fields), attachments: fileHoldingColumnsOf(fields) },
  }))
  // Evidence of a signature is kept until its own retention ends.
  const asked = [...new Set(keys)].filter((key) => !isSignatureEvidenceKey(key))
  const deleted = await inTurn(chunksOf(asked), async (chunk) => {
    const named = await filesRecordsName(
      { client: tx, dialect },
      tables,
      removableAmong(scope, chunk)
    )
    const alone = chunk.filter((key) => !named.has(key))
    return alone.length === 0 ? [] : deleteCatalogRowsWhere(tx, removableAmong(scope, alone))
  })
  return deleted.flat()
}

/**
 * What stands about sample records and is not theirs alone: a run waiting for an
 * approval on one is cancelled, and a form a person sent about one keeps what
 * she wrote.
 */
const settleAbout = async (
  { tx, dialect }: TransactionOn,
  table: ErasedTable,
  ids: readonly string[]
): Promise<void> => {
  await closeRequestsOnErasedRecords(
    { tx, dialect },
    new Map([[sanitizeTableName(table.name), new Set(ids)]])
  )
  await inTurn(chunksOf(ids), (chunk) =>
    executeRawOn(
      dialect.kind,
      tx,
      sql`UPDATE ${dialect.sql.systemTableRef('form_submissions')}
          SET linked_record_table = NULL, linked_record_id = NULL
          WHERE linked_record_table IN (${inList(table.knownAs)}) AND linked_record_id IN (${inList(chunk)})`
    )
  )
}

/** Empty the links between the records of a table that go, which would keep one another. */
const emptyLinks = async (
  { tx, dialect }: TransactionOn,
  app: App,
  { name, emptied }: ErasedTable,
  ids: readonly string[]
): Promise<void> => {
  if (emptied.length === 0) return
  await inTurn(chunksOf(ids), (chunk) =>
    executeRawOn(
      dialect.kind,
      tx,
      sql`UPDATE ${sql.identifier(physicalRelationOf(app, name))}
          SET ${sql.join(
            emptied.map((column) => sql`${sql.identifier(column)} = NULL`),
            sql`, `
          )} WHERE id IN (${inList(chunk)})`
    )
  )
}

/** Delete the sample records that go, in an order no link refuses; answers the keys of their files. */
const deleteSamples = async (
  on: TransactionOn,
  scope: SampleScope,
  going: SampleRemovalPlan['going']
): Promise<readonly string[]> => {
  const { app } = scope
  const tables = recordDeletionPlan(heldTablesOf(app)).flatMap((table) => {
    const ids = going.get(table.name)
    return ids === undefined ? [] : [{ table, ids }]
  })
  await inTurn(tables, ({ table, ids }) => emptyLinks(on, app, table, ids))
  const removed = await inTurn(tables, async ({ table, ids }) => {
    const attached = await filesOf(on, app, table.name, ids)
    const commentsOf = { tables: app.tables, tableName: table.name }
    const commented = await inTurn(chunksOf(ids), (chunk) =>
      forgetRecordComments(on, commentsOf, chunk)
    )
    await settleAbout(on, table, ids)
    await inTurn(chunksOf(ids), (chunk) =>
      deleteRecordsById(on, app, table, { ids: chunk, owners: 'nobody' })
    )
    return { attached, commented: commented.flat() }
  })
  const attached = await deleteUnnamedFiles(
    on,
    scope,
    removed.flatMap((one) => one.attached)
  )
  return [...removed.flatMap((one) => one.commented), ...attached]
}

/**
 * Drop the notes the run settled: those of every record, gone or the person's
 * from now on, and those of the accounts that went or are somebody's own. The
 * ones of an account that stays for now are kept, so a later run takes it. In
 * an app without sign-in no account is judged, and none loses its note.
 */
const settleNotes = async (
  { tx, dialect }: TransactionOn,
  { organizationId }: SampleScope,
  { verdicts, judged }: Pick<SampleRemovalPlan, 'verdicts' | 'judged'>
): Promise<void> => {
  const kept = verdicts.flatMap(({ account, stays }) =>
    stays === undefined || stays === 'renamed' ? [] : [account.id, account.notedEmail]
  )
  const within =
    organizationId === undefined ? sql`` : sql` AND organization_id = ${organizationId}`
  const notes = sampleNotesRef(dialect)
  await executeRawOn(dialect.kind, tx, sql`DELETE FROM ${notes} WHERE kind = 'record'${within}`)
  if (!judged) return
  await executeRawOn(
    dialect.kind,
    tx,
    sql`DELETE FROM ${notes} WHERE kind = 'account'${within}${
      kept.length === 0 ? sql`` : sql` AND record_id NOT IN (${inList(kept)})`
    }`
  )
}

/** One account removed: what is left to settle once the transaction committed. */
interface RemovedAccount {
  readonly id: string
  readonly objectKeys: readonly string[]
}

/**
 * Remove the sample records and accounts of an app. What goes is read again
 * inside the transaction, so a record linked to one since the plan keeps it.
 * `entryOf` answers what the activity log keeps of it, in that transaction.
 */
export const removeSamples = async (
  database: DatabaseService,
  scope: SampleScope,
  planned: SampleRemovalPlan,
  entryOf: (report: SampleRemovalReport) => Promise<Readonly<AuditLogEntry>>
): Promise<SampleRemovalReport> => {
  const { app } = scope
  await allowNobodyIn(database, planned.naming)
  const images = new Map(
    await inTurn(
      planned.accounts,
      async ({ id }) => [id, await readStoredAvatarImage(database, id)] as const
    )
  )
  const done = await asErasure(database, async (on) => {
    const plan = await planOn(on, scope, false)
    if (removesNothing(plan.report)) return { ...plan, files: [], removed: [] }
    const files = await deleteSamples(on, scope, plan.going)
    const tables = await namingTablesOf(on, app)
    const removed = await inTurn(plan.accounts, async (account): Promise<RemovedAccount> => ({
      id: account.id,
      objectKeys: await removeSampleAccount(on, app, tables, account),
    }))
    await settleNotes(on, scope, plan)
    await appendAuditEntryOrFail(on, await entryOf(plan.report))
    return { ...plan, files, removed }
  })
  await removeOwedObjects(database, done.files, '[samples]')
  const seams = liveErasureSeams(database)
  await inTurn(done.removed, ({ id, objectKeys }) =>
    settleCommittedErasure(id, { image: images.get(id) ?? null, objectKeys }, seams)
  )
  return done.report
}
