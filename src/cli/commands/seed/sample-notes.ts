/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a seed run notes of the sample records and accounts it creates, so
 * `sovrium seed --remove` finds them later and nothing a person wrote. A file
 * marked `sample: false` notes its records as settings of the app, which keep
 * no sample they are only joined to; a file of `seed/import/` and an import
 * note nothing.
 */

import { Effect } from 'effect'
import { Database, type DatabaseService } from '@/infrastructure/database/drizzle/layer'
import {
  noteSampleAccounts,
  noteSampleRecords,
  renewSampleNotes,
  settleSampleAccountNotes,
} from '@/infrastructure/database/samples/sample-notes-sql'
import { organizationHeldIn } from './organization'
import { idOfKey } from './resolve'
import { selfLinksOf } from './row-links'
import { SeedWriteError } from './write-error'
import type { SeedKeyIndex } from './resolve'
import type { PlannedSeedTable } from '@/application/use-cases/seed/seed-plan'
import type { OrganizationReach } from '@/domain/models/app/auth/organization-reach-service'
import type { SeedAccount } from '@/domain/models/seed'

/** An account of a seed file, marked when it is a person's own data and no sample. */
export type LoadedAccount = SeedAccount & { readonly ownData?: true }

/** `accounts` as a person's own data. */
export const ownAccounts = (accounts: readonly LoadedAccount[]): readonly LoadedAccount[] =>
  accounts.map((account) => ({ ...account, ownData: true }))

/**
 * Note the rows `ids` a run created, as samples or as settings of the app, on
 * the transaction that created them; nothing for a person's own data.
 */
export const noteSamplesInUnit = (
  table: PlannedSeedTable,
  ids: readonly string[],
  reach: OrganizationReach | undefined
): Effect.Effect<void, SeedWriteError, Database> =>
  table.noteAs === undefined || ids.length === 0
    ? Effect.void
    : Effect.flatMap(Database, ({ client, dialect }) =>
        Effect.tryPromise({
          try: () =>
            noteSampleRecords(
              { client, dialect },
              {
                ...{ table: table.name, ids, kind: table.noteAs },
                organizationId:
                  reach === undefined ? undefined : organizationHeldIn(reach, table.name),
              }
            ),
          catch: (cause) =>
            new SeedWriteError(
              `${table.fileName}: the sample records could not be noted: ${cause instanceof Error ? cause.message : String(cause)}`
            ),
        })
      )

/**
 * Renew the notes of the records a replay wrote again, so none counts as
 * changed by somebody: those of `keys`, and every record linked to one of its
 * own table, whose link a replay always writes again.
 */
export const renewNotes = async (
  database: DatabaseService,
  table: PlannedSeedTable,
  index: SeedKeyIndex,
  keys: readonly string[]
): Promise<void> => {
  if (table.noteAs !== 'record') return
  const linked = table.records
    .filter(({ fields }) => Object.keys(selfLinksOf(table, fields)).length > 0)
    .map(({ key }) => key)
  const ids = [...new Set([...keys, ...linked])].flatMap(
    (key) => idOfKey(index, table.name, key) ?? []
  )
  await renewSampleNotes(database, { table: table.name, ids: ids.map(String) })
}

/**
 * Create accounts with the sample ones among them noted: the notes are written
 * first, then take each account's id, or go when the account was refused.
 */
export const withSampleAccountNotes = async <A>(
  database: DatabaseService,
  noted: {
    readonly accounts: readonly LoadedAccount[]
    readonly organization: string | undefined
  },
  create: () => Promise<A>
): Promise<A> => {
  const emails = noted.accounts
    .filter(({ ownData }) => ownData !== true)
    .map(({ email }) => email.toLowerCase())
  if (emails.length === 0) return create()
  await noteSampleAccounts(database, emails, noted.organization)
  return create().finally(() => settleSampleAccountNotes(database, emails))
}
