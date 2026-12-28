/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The files and the signing requests of one organisation. A file goes with its
 * stored bytes, owed a delete in the transaction that removes its row, so a
 * store that refuses keeps nothing: the next sweep retries it. A file a kept
 * record names stays with that record, and one a server is still sending for
 * the first time stays until its bytes are there, or its server is given up on.
 */

import { and, asc, eq, gt, inArray, like, not, notLike, or, sql, type SQL } from 'drizzle-orm'
import { parseJsonOr } from '@/domain/kernel/format/json-text'
import { organizationErasurePlan } from '@/domain/models/app/auth/organization-erasure-service'
import { ORGANIZATION_COLUMN } from '@/domain/models/app/auth/organizations-service'
import {
  signatureRequestEvidenceKey,
  SIGNATURE_REQUEST_EVIDENCE_PREFIX,
} from '@/domain/models/app/signatures/signature-capture-service'
import { isBeingSent } from '@/infrastructure/storage/catalog-claim'
import { removeErasedObjects } from '../account-purge-bytes'
import { deleteCatalogRowsWhere } from '../account-purge-objects'
import { fileStorageMetadataTable } from '../drizzle/dialect-schema'
import { bindingsOfCell } from '../record-attachment-links'
import { deleteRequestRowsOn } from '../signature-evidence-retention-queries'
import { executeRawOn } from '../sql/dialect-execute'
import { inTurn } from '../sql/statement-slices'
import { collectFileReferenceColumns } from '../storage-bucket-backfill'
import { ORGANIZATION_ERASURE_BATCH } from './organization-erasure-coverage'
import { asErasure } from './organization-erasure-rows'
import type { DatabaseService } from '../drizzle/layer'
import type { App } from '@/domain/models/app'

/** The image a signature cell names, whichever database wrote it. */
const signatureImageOf = (cell: unknown): readonly string[] => {
  const value: unknown = typeof cell === 'string' ? parseJsonOr(cell, undefined) : cell
  const image =
    typeof value === 'object' && value !== null
      ? (value as Readonly<Record<string, unknown>>)['image']
      : undefined
  return typeof image === 'string' && image !== '' ? [image] : []
}

/** Every storage key one cell names: an attachment, a list of them, or a signature. */
export const fileKeysOfCell = (cell: unknown, bucket: string): readonly string[] => [
  ...bindingsOfCell(cell, bucket).map(({ key }) => key),
  ...signatureImageOf(cell),
]

/** The files the records of kept tables name, which stay with them. */
const keptFileKeys = async (
  { client, dialect }: DatabaseService,
  app: App,
  organizationId: string
): Promise<ReadonlySet<string>> => {
  const kept = new Set(
    organizationErasurePlan(app).flatMap(({ name, keep }) => (keep === undefined ? [] : [name]))
  )
  const columns = collectFileReferenceColumns(app).filter(({ table }) => kept.has(table))
  const keys = await inTurn(columns, async ({ relation, column, bucket }) => {
    const rows = await executeRawOn(
      dialect.kind,
      client,
      sql`SELECT ${sql.identifier(column)} AS value FROM ${sql.identifier(relation)}
          WHERE ${sql.identifier(ORGANIZATION_COLUMN)} = ${organizationId}
            AND ${sql.identifier(column)} IS NOT NULL`
    )
    return rows.flatMap((row) => fileKeysOfCell(row['value'], bucket))
  })
  return new Set(keys.flat())
}

/**
 * Delete the catalog rows of those `keys` still filed under the organisation,
 * then their stored bytes once that is committed. Answers its keys left because
 * their bytes are still being sent: the delete itself passes over them, so one
 * whose send is recorded meanwhile is left too, whether or not it has landed by
 * the time this is read. One filed under another organisation since it was read
 * is that one's: neither deleted nor left.
 */
const eraseFileKeys = async (
  database: DatabaseService,
  organizationId: string,
  keys: readonly string[]
): Promise<readonly string[]> => {
  if (keys.length === 0) return []
  const files = fileStorageMetadataTable()
  const itsOwn = eq(files.organizationId, organizationId)
  const gone = await asErasure(database, ({ tx }) =>
    deleteCatalogRowsWhere(
      tx,
      and(itsOwn, inArray(files.key, [...keys]), not(isBeingSent(Date.now())))
    )
  )
  await removeErasedObjects(database, organizationId, gone)
  const deleted = new Set(gone)
  const passedOver = keys.filter((key) => !deleted.has(key))
  if (passedOver.length === 0) return []
  const left = await database.client
    .select({ key: files.key })
    .from(files)
    .where(and(itsOwn, inArray(files.key, passedOver)))
  return left.map(({ key }) => key)
}

/**
 * The files of the organisation that are nobody else's to delete: all of them
 * but the evidence of a signing request still there, which goes with it.
 */
const besidesEvidenceKept = ({ dialect }: DatabaseService, organizationId: string): SQL => {
  const files = fileStorageMetadataTable()
  const evidence = sql`${SIGNATURE_REQUEST_EVIDENCE_PREFIX} || request.id || '/%'`
  return or(
    notLike(files.key, `${SIGNATURE_REQUEST_EVIDENCE_PREFIX}%`),
    sql`NOT EXISTS (
      SELECT 1 FROM ${dialect.sql.systemTableRef('signature_requests')} request
      WHERE request.${sql.identifier(ORGANIZATION_COLUMN)} = ${organizationId}
        AND ${files.key} LIKE ${evidence}
    )`
  ) as SQL
}

/**
 * Delete the files of the organisation, a batch at a time, but the ones a kept
 * record names. Answers the keys left because a server is still sending them
 * for the first time.
 */
export const eraseFilesOf = async (
  database: DatabaseService,
  app: App,
  organizationId: string
): Promise<readonly string[]> => {
  const kept = await keptFileKeys(database, app, organizationId)
  const files = fileStorageMetadataTable()
  const next = async (after: string, arriving: readonly string[]): Promise<readonly string[]> => {
    const rows = await database.client
      .select({ key: files.key })
      .from(files)
      .where(
        and(
          eq(files.organizationId, organizationId),
          besidesEvidenceKept(database, organizationId),
          gt(files.key, after)
        )
      )
      .orderBy(asc(files.key))
      .limit(ORGANIZATION_ERASURE_BATCH)
    const keys = rows.map(({ key }) => key)
    const left = await eraseFileKeys(
      database,
      organizationId,
      keys.filter((key) => !kept.has(key))
    )
    const last = keys[ORGANIZATION_ERASURE_BATCH - 1]
    const soFar = [...arriving, ...left]
    return last === undefined ? soFar : next(last, soFar)
  }
  return next('', [])
}

/**
 * Delete the signing requests of the organisation, each with its chain, its
 * signers and its files. A signed request whose own keeping has not run out
 * stays until that day, as it does when an account is erased. A file of one
 * still being sent is left to {@link eraseFilesOf}.
 */
export const eraseSignaturesOf = async (
  database: DatabaseService,
  organizationId: string
): Promise<void> => {
  const { client, dialect } = database
  const requests = dialect.sql.systemTableRef('signature_requests')
  const files = fileStorageMetadataTable()
  const now = dialect.kind === 'sqlite' ? sql`${Date.now()}` : sql`now()`
  const epoch = dialect.kind === 'sqlite' ? sql`0` : sql`to_timestamp(0)`
  const next = async (): Promise<void> => {
    const rows = await executeRawOn(
      dialect.kind,
      client,
      sql`SELECT id FROM ${requests}
          WHERE ${sql.identifier(ORGANIZATION_COLUMN)} = ${organizationId}
            AND (keep_until IS NULL OR keep_until < ${now})
          LIMIT ${ORGANIZATION_ERASURE_BATCH}`
    )
    await inTurn(rows, async (row) => {
      const id = String(row['id'])
      const gone = await asErasure(database, async ({ tx }) => {
        // The evidence is let go only past its date: one never dated ends now.
        await executeRawOn(
          dialect.kind,
          tx,
          sql`UPDATE ${requests} SET keep_until = ${epoch} WHERE id = ${id} AND keep_until IS NULL`
        )
        await deleteRequestRowsOn(tx, dialect, id)
        return deleteCatalogRowsWhere(
          tx,
          and(
            like(files.key, `${signatureRequestEvidenceKey(id, '')}%`),
            not(isBeingSent(Date.now()))
          )
        )
      })
      await removeErasedObjects(database, organizationId, gone)
    })
    if (rows.length === ORGANIZATION_ERASURE_BATCH) await next()
  }
  await next()
}
