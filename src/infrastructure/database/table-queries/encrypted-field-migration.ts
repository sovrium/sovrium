/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import {
  writeOnlyStorageOf,
  type WriteOnlyColumnStorage,
} from '@/domain/models/app/tables/write-only-field-service'
import {
  encryptFieldValue,
  isFieldEnvelope,
  readStoredWriteOnlyValue,
} from '@/infrastructure/crypto/field-encrypt'
import { isRootSecretConfigured } from '@/infrastructure/crypto/root-secret'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { tableIdentifier, validateColumnName } from './statement/validation'
import type { FieldDecryptionReason } from '@/domain/errors/field-decryption-error'
import type { App } from '@/domain/models/app'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * The pass behind `sovrium migrate --encrypt-fields` and `--decrypt-fields`
 * ([internal ref] D5): every stored value of a write-only field, rewritten in batches
 * from plain text to its envelope, or back.
 *
 * It never runs at boot. It is idempotent: an envelope that authenticates is
 * skipped by the encrypt pass, plain text by the decrypt pass, so a second run
 * changes nothing and nothing is ever encrypted twice. An envelope that does
 * not authenticate (a wrong key, an altered tag) STOPS the pass, naming the
 * table, the field and the record, and never a value: rewriting around it
 * would leave a value nobody can read beside values that look migrated.
 *
 * `''` and `NULL` are left as they are, as every write leaves them. Each row
 * is rewritten only while it still holds the value read, so a write that lands
 * between the read and the rewrite is never overwritten.
 */

/** Which way the pass goes. */
export type EncryptedFieldPassDirection = 'encrypt' | 'decrypt'

/** What the pass did to one field. */
export interface EncryptedFieldPassOutcome {
  readonly table: string
  readonly field: string
  /** Values rewritten by this run. */
  readonly rewritten: number
}

/** The pass stopped on a value it cannot read; names the row, never the value. */
export class EncryptedFieldPassStop extends Error {
  readonly table: string
  readonly field: string
  readonly recordId: string
  readonly reason: FieldDecryptionReason

  constructor(at: {
    table: string
    field: string
    recordId: string
    reason: FieldDecryptionReason
  }) {
    super(
      `The value of ${at.table}.${at.field} in record ${at.recordId} cannot be read (${at.reason === 'key' ? 'it was encrypted under another key' : 'its envelope does not authenticate'}); nothing after it was rewritten`
    )
    this.name = 'EncryptedFieldPassStop'
    this.table = at.table
    this.field = at.field
    this.recordId = at.recordId
    this.reason = at.reason
  }
}

/**
 * The pass did not start: no key is in reach. Deriving one now would mint a new
 * key in a file the server may never read (or that vanishes with a one-off
 * container), and every value encrypted under it would be lost with that file.
 */
export class EncryptedFieldPassNoKey extends Error {
  constructor() {
    super(
      'Neither SOVRIUM_ENCRYPTION_KEY nor a key file in the data directory is in reach of this command.'
    )
    this.name = 'EncryptedFieldPassNoKey'
  }
}

/** Where the pass runs, and which way. */
interface PassContext {
  readonly db: PortableDb
  readonly dialect: DatabaseDialect
  readonly direction: EncryptedFieldPassDirection
}

/** Rows read per statement. */
const BATCH_SIZE = 500

/** The fields the pass rewrites: those declaring `encrypted` one way, those no longer declaring it the other. */
const fieldsToRewrite = (
  app: App,
  direction: EncryptedFieldPassDirection
): ReadonlyArray<{
  readonly table: string
  readonly field: string
  readonly column: WriteOnlyColumnStorage
}> =>
  (app.tables ?? []).flatMap((table) =>
    [...writeOnlyStorageOf(app, table.name)]
      .filter(([, column]) =>
        direction === 'encrypt' ? column.encrypted !== undefined : column.encrypted === undefined
      )
      .map(([field, column]) => ({ table: table.name, field, column }))
  )

/** The value one stored value is rewritten to, `undefined` to leave it, or the reason it stops the pass. */
const rewriteOf = (
  stored: string,
  column: WriteOnlyColumnStorage,
  direction: EncryptedFieldPassDirection
): { readonly to: string | undefined } | { readonly stop: FieldDecryptionReason } => {
  if (!isFieldEnvelope(stored)) {
    return { to: direction === 'encrypt' ? encryptFieldValue(stored, column) : undefined }
  }
  const reading = readStoredWriteOnlyValue(stored, column)
  if (reading.kind === 'failed') return { stop: reading.reason }
  return { to: direction === 'decrypt' ? String(reading.value) : undefined }
}

/** One batch of non-empty values after `afterId`, in id order. */
const readBatch = (
  db: PortableDb,
  dialect: DatabaseDialect,
  target: { readonly table: string; readonly field: string },
  afterId: unknown
): Promise<ReadonlyArray<Record<string, unknown>>> => {
  const column = sql.identifier(target.field)
  const after = afterId === undefined ? sql`` : sql` AND id > ${afterId}`
  return executeRawOn(
    dialect,
    db,
    sql`SELECT id, ${column} AS value FROM ${tableIdentifier(target.table)} WHERE ${column} IS NOT NULL AND ${column} <> ''${after} ORDER BY id LIMIT ${BATCH_SIZE}`
  )
}

/** Rewrite one field, batch after batch; the number of values rewritten. */
const rewriteField = async (
  { db, dialect, direction }: PassContext,
  target: {
    readonly table: string
    readonly field: string
    readonly column: WriteOnlyColumnStorage
  },
  { afterId, rewritten }: { readonly afterId: unknown; readonly rewritten: number }
): Promise<number> => {
  const rows = await readBatch(db, dialect, target, afterId)
  const changes = rows.flatMap((row) => {
    const stored = String(row['value'])
    const rewrite = rewriteOf(stored, target.column, direction)
    if ('stop' in rewrite) {
      throw new EncryptedFieldPassStop({
        ...{ table: target.table, field: target.field },
        recordId: String(row['id']),
        reason: rewrite.stop,
      })
    }
    return rewrite.to === undefined ? [] : [{ id: row['id'], stored, to: rewrite.to }]
  })
  const column = sql.identifier(target.field)
  const updated = await Promise.all(
    changes.map((change) =>
      executeRawOn(
        dialect,
        db,
        sql`UPDATE ${tableIdentifier(target.table)} SET ${column} = ${change.to} WHERE id = ${change.id} AND ${column} = ${change.stored} RETURNING id`
      )
    )
  )
  const total = rewritten + updated.filter((result) => result.length > 0).length
  const last = rows.at(-1)
  return rows.length < BATCH_SIZE || last === undefined
    ? total
    : rewriteField({ db, dialect, direction }, target, { afterId: last['id'], rewritten: total })
}

/**
 * Run the pass over every field it concerns, in config order, stopping at the
 * first value it cannot read ({@link EncryptedFieldPassStop}). With a field to
 * rewrite and no key configured, it refuses before deriving one
 * ({@link EncryptedFieldPassNoKey}).
 */
export const runEncryptedFieldPass = async (
  db: PortableDb,
  dialect: DatabaseDialect,
  app: App,
  direction: EncryptedFieldPassDirection
): Promise<readonly EncryptedFieldPassOutcome[]> => {
  const targets = fieldsToRewrite(app, direction)
  if (targets.length > 0 && !isRootSecretConfigured()) throw new EncryptedFieldPassNoKey()
  return targets.reduce<Promise<readonly EncryptedFieldPassOutcome[]>>(async (done, target) => {
    const before = await done
    validateColumnName(target.field)
    const rewritten = await rewriteField({ db, dialect, direction }, target, {
      afterId: undefined,
      rewritten: 0,
    })
    return [...before, { table: target.table, field: target.field, rewritten }]
  }, Promise.resolve([]))
}
