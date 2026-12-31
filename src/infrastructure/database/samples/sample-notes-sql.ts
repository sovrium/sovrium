/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The note a seed run leaves of each sample record and account it creates
 * (`system.sample_records`): what `sovrium seed --remove` takes out later. A
 * record of a `sample: false` file is noted apart, as a setting of the app: it
 * is never taken out, and its links to the samples are the seed's own.
 * Written beside the records, on the statements' own transaction, and read by
 * nobody else.
 */

import { sql, type SQL } from 'drizzle-orm'
import { holdOrganizationNamed } from '../organizations/organization-hold'
import { inReadWriteTransaction } from '../read-write-sweep'
import { executeRawOn } from '../sql/dialect-execute'
import { chunksOf, inList, inTurn } from '../sql/statement-slices'
import type { DatabaseService, Dialect } from '../drizzle/layer'
import type { RawSqlRunner } from '../sql/dialect-execute'

/** Where the notes are written: an open transaction, or the run's client. */
export interface NotesOn {
  readonly client: Readonly<RawSqlRunner>
  readonly dialect: Dialect
}

/** What a note of a record says it is: a sample, or a setting of the app. */
export type NotedKind = 'record' | 'setting'

/** The notes, as a statement names them. */
export const sampleNotesRef = (dialect: Dialect): Readonly<SQL> =>
  dialect.sql.systemTableRef('sample_records')

/**
 * The instant a note is written at, in the form its column stores: this very
 * moment, not the start of the transaction, so no record it is written after
 * reads as changed since.
 */
const nowOn = (dialect: Dialect): Readonly<SQL> =>
  dialect.kind === 'sqlite' ? sql`${Date.now()}` : sql`clock_timestamp()`

/** Note the records `ids` of `table` as samples, or as settings, or renew their note when the run wrote them again. */
export const noteSampleRecords = async (
  { client, dialect }: NotesOn,
  {
    table,
    ids,
    kind = 'record',
    organizationId,
  }: {
    readonly table: string
    readonly ids: readonly string[]
    readonly kind?: NotedKind | undefined
    readonly organizationId?: string | undefined
  }
): Promise<void> => {
  const organization = organizationId ?? null
  await inTurn(chunksOf(ids), (chunk) =>
    executeRawOn(
      dialect.kind,
      client,
      sql`INSERT INTO ${dialect.sql.systemTableRef('sample_records')} (kind, table_name, record_id, organization_id, noted_at)
          VALUES ${sql.join(
            chunk.map((id) => sql`(${kind}, ${table}, ${id}, ${organization}, ${nowOn(dialect)})`),
            sql`, `
          )}
          ON CONFLICT (kind, table_name, record_id) DO UPDATE SET noted_at = excluded.noted_at`
    )
  )
}

/** Renew the note of those of `ids` that have one: the run itself wrote them again. */
export const renewSampleNotes = async (
  { client, dialect }: NotesOn,
  { table, ids }: { readonly table: string; readonly ids: readonly string[] }
): Promise<void> => {
  await inTurn(chunksOf(ids), (chunk) =>
    executeRawOn(
      dialect.kind,
      client,
      sql`UPDATE ${sampleNotesRef(dialect)} SET noted_at = ${nowOn(dialect)}
          WHERE kind = 'record' AND table_name = ${table} AND record_id IN (${inList(chunk)})`
    )
  )
}

/** Drop the notes of a table's records, every one of them deleted. */
export const forgetSampleNotesOf = async (
  { client, dialect }: NotesOn,
  table: string
): Promise<void> => {
  await executeRawOn(
    dialect.kind,
    client,
    sql`DELETE FROM ${sampleNotesRef(dialect)} WHERE kind IN ('record', 'setting') AND table_name = ${table}`
  )
}

const insertAccountNotes = async (
  { client, dialect }: NotesOn,
  emails: readonly string[],
  organization: string | null
): Promise<void> => {
  await inTurn(chunksOf(emails), (chunk) =>
    executeRawOn(
      dialect.kind,
      client,
      sql`INSERT INTO ${dialect.sql.systemTableRef('sample_records')} (kind, table_name, record_id, email, organization_id, noted_at)
          VALUES ${sql.join(
            chunk.map(
              (email) =>
                sql`('account', '', ${email}, ${email}, ${organization}, ${nowOn(dialect)})`
            ),
            sql`, `
          )}
          ON CONFLICT (kind, table_name, record_id) DO UPDATE SET noted_at = excluded.noted_at`
    )
  )
}

/**
 * Note the accounts about to be created, by their lower-cased address: written
 * first, so a run killed in between leaves no sample account without a note.
 * In the transaction that holds `organizationId`, when the accounts are of one:
 * refused once its erasure has begun.
 */
export const noteSampleAccounts = (
  database: DatabaseService,
  emails: readonly string[],
  organizationId: string | undefined
): Promise<void> =>
  organizationId === undefined
    ? insertAccountNotes(database, emails, null)
    : inReadWriteTransaction(database, async (tx) => {
        await holdOrganizationNamed(tx, database.dialect, organizationId)
        await insertAccountNotes({ client: tx, dialect: database.dialect }, emails, organizationId)
      })

/**
 * Once the accounts were created, or some were refused: each note takes the id
 * of its account, and one whose account does not exist is dropped.
 */
export const settleSampleAccountNotes = async (
  { client, dialect }: NotesOn,
  emails: readonly string[]
): Promise<void> => {
  const notes = sampleNotesRef(dialect)
  const users = dialect.sql.authTableRef('user')
  await inTurn(chunksOf(emails), async (chunk) => {
    const pending = sql`kind = 'account' AND record_id = ${notes}.email AND record_id IN (${inList(chunk)})`
    await executeRawOn(
      dialect.kind,
      client,
      sql`UPDATE ${notes} SET record_id = (SELECT u.id FROM ${users} AS u WHERE lower(u.email) = ${notes}.email)
          WHERE ${pending} AND EXISTS (SELECT 1 FROM ${users} AS u WHERE lower(u.email) = ${notes}.email)`
    )
    await executeRawOn(dialect.kind, client, sql`DELETE FROM ${notes} WHERE ${pending}`)
  })
}
