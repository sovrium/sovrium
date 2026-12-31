/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The start's check of an app serving customer organisations: every record of
 * their tables belongs to one. Records written before the app declared
 * `auth.organizations` belong to none, and nobody would read them, so the
 * start stops and says which command gives them to an organisation. It runs
 * once the tables are migrated: the column naming the organisation has to be
 * there for that command. The command line's own migrations never run it.
 */

import { Effect } from 'effect'
import { ConfigRejectedError } from '@/domain/errors/config-rejected'
import { SchemaInitializationError } from '@/domain/errors/schema-initialization-error'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import { Database } from '@/infrastructure/database/drizzle/layer'
import { countUnassignedRecords } from '@/infrastructure/database/organizations/organization-unassigned-records'
import type { TableRecordCount } from '@/application/ports/repositories/auth/organization-records-repository'
import type { App } from '@/domain/models/app'

/** What the start says: each table, how many records, and the two commands. */
export const unassignedRecordsRefusal = (tables: readonly TableRecordCount[]): string =>
  [
    'This app serves customer organisations (`auth.organizations`), and it holds records that belong to none:',
    ...tables.map(({ table, count }) => `  ${table}: ${count} record${count === 1 ? '' : 's'}`),
    'Give them to one organisation, then start again:',
    '  sovrium organizations create "<name>" --owner <email>   # unless it is already open; prints its id',
    '  sovrium organizations assign <organization id>',
    'A table every organisation reads goes in `auth.organizations.sharedTables` instead.',
  ].join('\n')

/**
 * Refuse the start while a record belongs to no organisation. An app without
 * `auth.organizations` runs no statement, and neither does a process that
 * renders and exits (`ephemeral`).
 */
export const refuseUnassignedRecords = (
  app: App,
  options: { readonly ephemeral?: boolean }
): Effect.Effect<void, SchemaInitializationError, Database> => {
  if (!servesOrganizations(app) || options.ephemeral === true) return Effect.void
  return Effect.gen(function* () {
    const database = yield* Database
    const tables = yield* Effect.tryPromise({
      try: () => countUnassignedRecords(database, app),
      catch: (cause) =>
        new SchemaInitializationError({
          message: 'The records of no organisation could not be counted',
          cause,
        }),
    })
    if (tables.length === 0) return
    const message = unassignedRecordsRefusal(tables)
    return yield* new SchemaInitializationError({
      message,
      cause: new ConfigRejectedError(message),
    })
  }).pipe(Effect.withSpan('server.refuse-unassigned-records'))
}
