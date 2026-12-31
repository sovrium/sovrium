/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
import { Effect } from 'effect'
import { DatabaseError } from '@/domain/errors'
import { parseJsonOr } from '@/domain/kernel/format/json-text'
import { LIKE_ESCAPE_CHARACTER, escapeLikeMetacharacters } from '@/domain/kernel/sql/sql-formatting'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { extractAttachmentReferences } from '@/domain/models/app/buckets/attachment-reference-service'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { inTurn } from '@/infrastructure/database/sql/statement-slices'
import { collectFileReferenceColumns, type AttachmentColumn } from '../../storage-bucket-backfill'
import {
  tenantRelation,
  type TenantDatabase,
  type TenantDialect,
} from '../statement/tenant-relation'
import type {
  FileReferenceExclusion,
  NamedFile,
  NamingRecord,
} from '@/application/ports/repositories/tables/table-file-references'
import type { App } from '@/domain/models/app'
import type { PortableDb, PortableTx } from '@/infrastructure/database/drizzle/db'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'

/**
 * Whether a stored file is still named by a record: any attachment column of
 * any table, a single cell or a list, a bare key or a metadata object, or the
 * image of a signature, trashed records included. Read as the system — the question is about the file, not
 * about what one person may see.
 *
 * Each column is narrowed in SQL by a text match on the key, as itself or as
 * an address spells it (`CAST … AS TEXT` reads a PostgreSQL `jsonb` list and a
 * SQLite JSON text alike), then every candidate cell is parsed and compared
 * exactly, so a key that merely contains another one is not a match.
 */

// sql-literal: keyword -- the escape character is a module constant
const LIKE_ESCAPE = sql.raw(`'${LIKE_ESCAPE_CHARACTER}'`)

/** Candidates read per file asked about; a file with more of them than are read answers "named". */
const CANDIDATE_LIMIT = 50

/** The most rows one read about all of `keys` answers. */
export const candidateLimitOf = (keys: readonly string[]): number => CANDIDATE_LIMIT * keys.length

/** Where a reference is read: the shared client, or the transaction a removal or a write runs in. */
export interface ReferenceReader {
  readonly client: Readonly<PortableDb> | Readonly<PortableTx>
  readonly dialect: Dialect
}

/** The image a signature cell holds, besides the files an attachment value names. */
const signatureImageOf = (cell: Readonly<Record<string, unknown>>): readonly string[] =>
  typeof cell['image'] === 'string' && cell['image'] !== '' ? [cell['image']] : []

/** The storage keys one attachment or signature cell names, whatever shape it was stored in. */
export const keysInCell = (value: unknown): readonly string[] => {
  const parsed =
    typeof value === 'string' && (value.startsWith('[') || value.startsWith('{'))
      ? parseJsonOr(value, value)
      : value
  if (Array.isArray(parsed)) return parsed.flatMap(keysInCell)
  if (parsed === null || typeof parsed !== 'object') return extractAttachmentReferences(parsed)
  const cell = parsed as Readonly<Record<string, unknown>>
  return [...extractAttachmentReferences(cell), ...signatureImageOf(cell)]
}

/** A key JSON would escape could miss the text match, so it is never answered "not named". */
export const isJsonVerbatim = (key: string): boolean => !/["\\\p{Cc}]/u.test(key)

/** The `<uuid>-` an uploaded file's key opens with: unique alone, and spelled alike everywhere. */
const UUID_PREFIX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?=-)/i

/**
 * The texts a cell naming `key` contains one of: the key itself, or the key as
 * a download address spells it (`%C3%A9` for an accent, `%2F` or `/` in a path).
 */
const spellingsOf = (key: string): readonly string[] => {
  const prefix = UUID_PREFIX.exec(key)?.[0]
  if (prefix !== undefined) return [prefix]
  // A lone surrogate has no address: only the key itself can be in a cell.
  if (!key.isWellFormed()) return [key]
  return [...new Set([key, encodeURIComponent(key), encodeURI(key)])]
}

/** Whether the text `cell` contains one of `keys`, in either spelling: the narrowing every exact match starts from. */
export const containsKeySql = (cell: Readonly<SQL>, keys: readonly string[]): SQL =>
  sql`(${sql.join(
    keys
      .flatMap(spellingsOf)
      .map(
        (text) => sql`${cell} LIKE ${`%${escapeLikeMetacharacters(text)}%`} ESCAPE ${LIKE_ESCAPE}`
      ),
    sql` OR `
  )})`

/** The attachment columns of one table: what one reference query reads. */
interface TableColumns {
  readonly table: string
  readonly relation: string
  readonly primaryKey: string
  readonly columns: readonly string[]
}

const byTable = (targets: readonly AttachmentColumn[]): readonly TableColumns[] =>
  Object.values(
    targets.reduce<Readonly<Record<string, TableColumns>>>((groups, target) => {
      const group = groups[target.table]
      const columns = [...(group?.columns ?? []), target.column]
      return { ...groups, [target.table]: { ...target, columns } }
    }, {})
  )

/** `AND <primary key> <> <id>` on the table a check leaves a record out of; empty elsewhere. */
const exclusionOf = (group: TableColumns, except: FileReferenceExclusion | undefined) =>
  except === undefined || except.tableName !== group.table
    ? sql``
    : sql` AND CAST(${sql.identifier(group.primaryKey)} AS TEXT) <> ${except.recordId}`

/** What one candidate read leaves out, which rows it reads from, and what it answers beside the cells. */
interface CandidateRead {
  readonly except?: FileReferenceExclusion | undefined
  /** The rows read: every one of the table when absent. */
  readonly from?: Readonly<SQL>
  /** Answer the rows' primary key too, for a table the group names the key of. */
  readonly withKey?: true
}

/** Whether an attachment cell of a row of `group` contains the text of one of `keys`, any column. */
const cellsContainSql = (
  group: TableColumns,
  keys: readonly string[],
  except: FileReferenceExclusion | undefined
): SQL => {
  const matches = group.columns.map((column) =>
    containsKeySql(sql`CAST(${sql.identifier(column)} AS TEXT)`, keys)
  )
  return sql`(${sql.join(matches, sql` OR `)})${exclusionOf(group, except)}`
}

/**
 * That no attachment cell of any record contains the key's text, one condition
 * per table: when all hold, {@link filesNamedOn} leaves it out. When one does
 * not, only the parsed cells tell.
 */
export const noCellContainsSql = (
  app: App,
  key: string,
  except?: FileReferenceExclusion
): readonly SQL[] =>
  byTable(collectFileReferenceColumns(app)).map(
    (group) =>
      sql`NOT EXISTS (SELECT 1 FROM ${sql.identifier(group.relation)} WHERE ${cellsContainSql(group, [key], except)})`
  )

/** The rows of `group` whose attachment cells contain the text of one of `keys`, any column. */
const candidatesOf = (
  { client: db, dialect }: ReferenceReader,
  group: TableColumns,
  keys: readonly string[],
  { except, from = sql`${sql.identifier(group.relation)}`, withKey }: CandidateRead
) => {
  const answered = withKey === true ? [group.primaryKey, ...group.columns] : group.columns
  return executeRawOn(
    dialect.kind,
    db,
    sql`SELECT ${sql.join(
      answered.map((column) => sql.identifier(column)),
      sql`, `
    )}
        FROM ${from}
        WHERE ${cellsContainSql(group, keys, except)}
        LIMIT ${candidateLimitOf(keys)}`
  )
}

/** The files one candidate row may name, as whether it names the key itself, not a longer one containing it. */
type Names = (key: string) => boolean

/** What one row of `group` names. */
const namesOfRow =
  (group: TableColumns) =>
  (row: Readonly<Record<string, unknown>>): Names => {
    const named = new Set(group.columns.flatMap((column) => keysInCell(row[column])))
    return (key) => named.has(key)
  }

/**
 * The files among `keys` that the candidate rows `read` answers name, asked
 * for together. A read that comes back full left rows unread: the files it did
 * not find are then asked for one at a time, and one whose own read is full is
 * answered "named".
 */
export const namedAmong = async (
  keys: readonly string[],
  read: (asked: readonly string[]) => Promise<readonly Names[]>
): Promise<readonly string[]> => {
  if (keys.length === 0) return []
  const rows = await read(keys)
  const full = rows.length >= candidateLimitOf(keys)
  if (full && keys.length === 1) return keys
  const found = keys.filter((key) => rows.some((names) => names(key)))
  if (!full) return found
  const unseen = keys.filter((key) => !found.includes(key))
  return [...found, ...(await inTurn(unseen, (key) => namedAmong([key], read))).flat()]
}

/** The files among `keys` a cell of `group` names. */
const namedIn = (
  on: ReferenceReader,
  group: TableColumns,
  keys: readonly string[],
  read: Omit<CandidateRead, 'withKey'>
): Promise<readonly string[]> =>
  namedAmong(keys, async (asked) =>
    (await candidatesOf(on, group, asked, read)).map(namesOfRow(group))
  )

/**
 * The files among `keys` a record of the app names, read on the client or
 * transaction `on` holds. A key JSON would escape is always one of them.
 */
export const filesNamedOn = async (
  on: ReferenceReader,
  app: App,
  keys: readonly string[],
  except?: FileReferenceExclusion
): Promise<ReadonlySet<string>> => {
  const named = new Set(keys.filter((key) => !isJsonVerbatim(key)))
  // One table at a time — every attachment column of it, and every file still
  // to be found, in one query — until each file is found: a check pays one
  // query per table holding attachments at most, whatever their width.
  for (const group of byTable(collectFileReferenceColumns(app))) {
    const left = keys.filter((key) => !named.has(key))
    if (left.length === 0) return named
    for (const key of await namedIn(on, group, left, { except })) named.add(key)
  }
  return named
}

/**
 * Whether a row of `table` the write reaches names the file `key` in its field
 * `column` now: in an app serving several organisations, a row of the writer's.
 */
export const isFileNamedInField = async (
  on: { readonly client: ReferenceReader['client']; readonly dialect: TenantDialect },
  field: { readonly table: string; readonly column: string },
  key: string
): Promise<boolean> => {
  if (!isJsonVerbatim(key)) return true
  const group = {
    table: field.table,
    relation: sanitizeTableName(field.table),
    primaryKey: 'id',
    columns: [field.column],
  }
  const from = tenantRelation(on.dialect, field.table)
  return (await namedIn(on, group, [key], { from })).length > 0
}

/**
 * The records of `file.tables` naming the file in an attachment field of its
 * bucket: one query per table, {@link CANDIDATE_LIMIT} rows each at most. Found
 * as the system, trashed records included; the reader is judged on each by
 * whoever asks.
 */
export const recordsNamingFile = (
  tenant: TenantDatabase,
  app: App,
  file: NamedFile
): Effect.Effect<readonly NamingRecord[], DatabaseError> => {
  const columns = collectFileReferenceColumns(app).filter(
    ({ table, bucket }) => bucket === file.bucket && file.tables.includes(table)
  )
  return Effect.map(
    Effect.forEach(byTable(columns), (group) =>
      Effect.tryPromise({
        try: () => candidatesOf(tenant, group, [file.key], { withKey: true }),
        catch: (error) =>
          new DatabaseError('Failed to read which records name a stored file', error),
      }).pipe(
        Effect.map((rows) =>
          rows
            .filter((row) => namesOfRow(group)(row)(file.key))
            .map((row) => ({ tableName: group.table, recordId: String(row[group.primaryKey]) }))
        )
      )
    ),
    (found) => found.flat()
  )
}
