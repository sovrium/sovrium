/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which records of a related table a write may name, for the check that runs
 * before it (`link-target-check.ts`) and for the keys an author declared
 * (`declared-key-check.ts`).
 *
 * In an app serving several customer organisations a related customer table
 * hides the records of every other organisation, from everybody and whatever
 * rules it states: its keys are always read, within what the write reaches, so
 * a record of another organisation is no more there than one that never was.
 */

import { Effect } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { belongsToOrganizations } from '@/domain/models/app/auth/organizations-service'
import { hasReadPermissionForCaller } from '@/domain/models/app/auth/permission-evaluator-service'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import { isRecordKeyShaped } from '@/domain/models/app/tables/record-id-service'
import { readableKeys, type LinkReader } from './linked-row-visibility'
import { buildEffectiveRoles } from './user-groups'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { TableReadError } from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App, Table } from '@/domain/models/app'

/** The keys a related table admits for this write, or `'all'` when it hides none. */
export type Admitted = ReadonlySet<string> | 'all'

/** Whether the writer is judged at all: an admin, or no writer identity, is not. */
const isRestricted = (app: App, reader: LinkReader | undefined): reader is LinkReader =>
  reader !== undefined && !isAdminEquivalent(reader.role, app)

/** The rows among `keys` that exist in `related`, whoever asks. */
const existingKeys = (
  related: Table,
  keys: readonly string[],
  session: Readonly<UserSession>
): Effect.Effect<ReadonlySet<string>, TableReadError, TableRepository | OrganizationBoundary> =>
  Effect.gen(function* () {
    const repo = yield* TableRepository
    const rows = yield* repo.listRecords({
      session,
      tableName: related.name,
      filter: { and: [{ field: 'id', operator: 'in', value: [...keys] }] },
    })
    return new Set(rows.map((row) => String(row.id)))
  })

/** {@link existingKeys} of a customer table: those the write reaches, their ids alone read. */
const reachedKeys = (
  app: App,
  related: Table,
  keys: readonly string[],
  session: Readonly<UserSession>
): Effect.Effect<ReadonlySet<string>, TableReadError, TableRepository | OrganizationBoundary> =>
  Effect.gen(function* () {
    // A key no record of the table could have is answered as one none has.
    const shaped = keys.filter((key) => isRecordKeyShaped(key, related, app.auth?.scopeTables))
    if (shaped.length === 0) return new Set<string>()
    const rows = yield* (yield* TableRepository).listRecords({
      session,
      tableName: related.name,
      filter: { and: [{ field: 'id', operator: 'in', value: shaped }] },
      columns: ['id'],
    })
    return new Set(rows.map((row) => String(row.id)))
  })

/**
 * The keys among `keys` the writer's read rules on `related` admit: its grant,
 * its row-level rule, and the records a grant names. `'all'` when they keep
 * none from her; nobody is asked whether the records exist.
 */
export const admittedByReadRules = (
  app: App,
  related: Table,
  keys: readonly string[],
  reader: LinkReader | undefined
): Effect.Effect<
  Admitted,
  TableReadError,
  TableRepository | DataSourceRepository | AuthRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    if (keys.length === 0 || !isRestricted(app, reader)) return 'all' as const
    const caller = {
      effectiveRoles: buildEffectiveRoles(reader.role, reader.groups ?? []),
      signedOut: isGuestSession(reader.session.userId),
    }
    if (!hasReadPermissionForCaller(related, caller, app)) return new Set<string>()
    return (yield* readableKeys(app, related, keys, reader)) ?? ('all' as const)
  }).pipe(Effect.withSpan('tables.link-keys-admitted-by-read-rules'))

/**
 * The keys `related` admits for `reader` among `keys`. `existence` asks for the
 * keys to be read even when the table hides nothing from this writer; those of
 * a customer table always are.
 */
export const admittedKeys = (
  app: App,
  related: Table,
  keys: readonly string[],
  context: {
    readonly session: Readonly<UserSession>
    readonly reader: LinkReader | undefined
    readonly existence: boolean
  }
): Effect.Effect<
  Admitted,
  TableReadError,
  TableRepository | DataSourceRepository | AuthRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const { session, reader, existence } = context
    if (keys.length === 0) return 'all' as const
    const readable = yield* admittedByReadRules(app, related, keys, reader)
    if (belongsToOrganizations(app, related.name)) {
      // A row rule has read the rows already, within her reach; a grant only names them.
      const read = readable !== 'all' && related.rowLevelPermissions?.read?.when !== undefined
      return read
        ? readable
        : yield* reachedKeys(app, related, readable === 'all' ? keys : [...readable], session)
    }
    if (readable !== 'all') return readable
    return existence ? yield* existingKeys(related, keys, session) : ('all' as const)
  }).pipe(Effect.withSpan('tables.admitted-link-keys'))
