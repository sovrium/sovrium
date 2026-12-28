/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The stored files a run may still give back. A run of an automation with
 * `onFailure: rollback` keeps, in its journal, the values its writes replaced:
 * while an entry is there, the file its earlier value names may be put back on
 * the record, so it is named as surely as by a record.
 *
 * The journal is asked after the records, or with them in one statement, which
 * reads both at one instant. An entry is stored before its write
 * replaces anything, so a record found to name the file no more has its entry
 * stored already. The other way round, an undo holds the files it gives back
 * ({@link holdFilesGivenBack}) before it touches a record, as a write that names
 * a file does: a removal holding the file either sees both or comes first.
 */

import { sql, type SQL } from 'drizzle-orm'
import { Effect } from 'effect'
import { DatabaseError } from '@/domain/errors'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { holdFiles } from './table-queries/mutation-helpers/reference-confirmation'
import {
  CANDIDATE_LIMIT,
  containsKeySql,
  isFileNamedOn,
  isJsonVerbatim,
  keysInCell,
  noCellContainsSql,
  type ReferenceReader,
} from './table-queries/query-helpers/file-reference-helpers'
import type { FileReferenceExclusion } from '@/application/ports/repositories/tables/table-file-references'
import type { App } from '@/domain/models/app'
import type { PortableTx } from '@/infrastructure/database/drizzle/db'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'

/** Whether the values an entry would put back name the file. */
const givesBack = (previous: unknown, key: string): boolean => {
  const entry = parseJsonText(String(previous))
  // An entry nobody can read is not proof that it gives nothing back.
  if (!isRecord(entry) || !isRecord(entry['before'])) return true
  return Object.values(entry['before']).some((value) => keysInCell(value).includes(key))
}

/** Whether an automation of `app` undoes the runs that fail: only then is a journal asked. */
const undoesRuns = (app: App): boolean =>
  app.automations?.some(({ onFailure }) => onFailure === 'rollback') === true

/** The journal of what runs wrote, narrowed to the entries containing the key's text. */
const journalContaining = (dialect: Dialect, key: string) =>
  sql`FROM ${dialect.sql.systemTableRef('automation_run_writes')} WHERE (${containsKeySql(sql`previous`, key)})`

/** Whether a run may still put the file back; an app none of whose automations undoes a run reads nothing. */
const mayBeGivenBack = async (
  { client, dialect }: ReferenceReader,
  app: App,
  key: string
): Promise<boolean> => {
  if (!undoesRuns(app)) return false
  const rows = await executeRawOn(
    dialect.kind,
    client,
    sql`SELECT previous ${journalContaining(dialect, key)} LIMIT ${CANDIDATE_LIMIT}`
  )
  return rows.length >= CANDIDATE_LIMIT || rows.some((row) => givesBack(row['previous'], key))
}

/** Whether a record names the file, or a run may still put it back on one. */
export const isFileStillNamed = async (
  on: ReferenceReader,
  app: App,
  key: string,
  except?: FileReferenceExclusion
): Promise<boolean> =>
  (await isFileNamedOn(on, app, key, except)) || (await mayBeGivenBack(on, app, key))

/**
 * The conditions under which {@link isFileStillNamed} answers no without a cell
 * being read: nothing that could name the file contains its key's text.
 * `undefined` for a key a cell may spell otherwise, whose answer is never no.
 */
export const surelyNotNamedSql = (
  dialect: Dialect,
  app: App,
  key: string,
  except?: FileReferenceExclusion
): readonly SQL[] | undefined => {
  if (!isJsonVerbatim(key)) return undefined
  const cells = noCellContainsSql(app, key, except)
  return undoesRuns(app)
    ? [...cells, sql`NOT EXISTS (SELECT 1 ${journalContaining(dialect, key)})`]
    : cells
}

/** {@link isFileStillNamed}, as the repository answers it. */
export const isFileNamedByAnyRecord = (
  on: ReferenceReader,
  app: App,
  key: string,
  except?: FileReferenceExclusion
): Effect.Effect<boolean, DatabaseError> =>
  Effect.tryPromise({
    try: () => isFileStillNamed(on, app, key, except),
    catch: (error) => new DatabaseError('Failed to check which records name a stored file', error),
  })

/** The field types whose cells name stored files. */
const FILE_FIELD_TYPES: ReadonlySet<string> = new Set([
  'single-attachment',
  'multiple-attachments',
  'signature',
])

/**
 * Hold the files the undo of one write puts back on its record until the undo
 * commits. A file gone already is not an obstacle: the record gets its value
 * back as it was.
 */
export const holdFilesGivenBack = async (
  tx: Readonly<PortableTx>,
  dialect: Dialect,
  entry: {
    readonly tables: App['tables']
    readonly tableName: string
    readonly before: Readonly<Record<string, unknown>>
  }
): Promise<void> => {
  // One writer at a time: no removal is under way while the undo is.
  if (dialect.sql.singleWriter) return
  const table = entry.tables?.find(({ name }) => name === entry.tableName)
  const keys = (table?.fields ?? [])
    .filter(({ type }) => FILE_FIELD_TYPES.has(type))
    .flatMap(({ name }) => keysInCell(entry.before[name]))
  if (keys.length > 0) await holdFiles({ tx, dialect }, keys)
}
