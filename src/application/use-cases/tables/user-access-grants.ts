/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A person's access grants over a table's records (`system.user_access`): the
 * access-grant routes mint, change, read and revoke them here, and the record
 * ids they name are read back for a caller relying on them.
 */

import { Effect, Option } from 'effect'
import {
  UserAccessRepository,
  type UserAccessChange,
  type UserAccessDatabaseError,
  type UserAccessInsertInput,
  type UserAccessMinted,
  type UserAccessRow,
} from '@/application/ports/repositories/auth/user-access-repository'
import { ForeignKeyViolationError } from '@/domain/errors/foreign-key-violation-error'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'

/** A grant refused because a value it names does not exist, naming the field to fix. */
export interface GrantValueRefusal {
  readonly field: 'user_id' | 'record_ids'
  readonly message: string
}

/** The column the records of `tableSlug` are keyed by. */
const keyColumnOf = (app: App, tableSlug: string): string =>
  findTableByName(app.tables, tableSlug)?.primaryKey?.field || 'id'

/**
 * The refusal of record ids that name no record of `tableSlug`, or `undefined`
 * when every id names one. A table the app does not declare holds no record,
 * so every id it is given is refused.
 */
export const grantRecordsRefusal = (
  app: App,
  tableSlug: string,
  recordIds: readonly string[]
): Effect.Effect<
  GrantValueRefusal | undefined,
  UserAccessDatabaseError,
  UserAccessRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const table = findTableByName(app.tables, tableSlug)
    const found =
      table === undefined
        ? []
        : yield* (yield* UserAccessRepository).findRecordIds(
            { tableName: table.name, primaryKey: table.primaryKey?.field || 'id' },
            recordIds
          )
    const existing = new Set(found)
    const missing = [...new Set(recordIds)].filter((id) => !existing.has(id))
    if (missing.length === 0) return undefined
    return {
      field: 'record_ids' as const,
      message: `record_ids names ${missing.map((id) => `'${id}'`).join(', ')}, which ${
        missing.length === 1 ? 'is no record' : 'are no records'
      } of '${tableSlug}'`,
    }
  }).pipe(Effect.withSpan('tables.grant-records-refusal'))

/**
 * Mint a grant from the access-grant routes: the account and every record it
 * names must exist, and nothing is stored when one does not. A grant the
 * account already holds over the table under that role is joined rather than
 * duplicated (see {@link UserAccessRepository} `mintGrant`).
 */
export const mintUserAccessGrant = (
  app: App,
  input: Readonly<UserAccessInsertInput>,
  createdBy: string
): Effect.Effect<
  GrantValueRefusal | UserAccessMinted,
  UserAccessDatabaseError,
  UserAccessRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const repo = yield* UserAccessRepository
    const noAccount: GrantValueRefusal = {
      field: 'user_id' as const,
      message: `user_id '${input.userId}' names no account`,
    }
    const accounts = yield* repo.findAccounts([input.userId])
    if (accounts.length === 0) return noAccount
    const refused = yield* grantRecordsRefusal(app, input.tableSlug, input.recordIds)
    if (refused !== undefined) return refused
    const minted = { ...input, primaryKey: keyColumnOf(app, input.tableSlug) }
    return yield* repo.mintGrant(minted, createdBy).pipe(
      // The account was erased since it was read: the answer it gets a moment later.
      Effect.catchIf(
        ({ cause }) => cause instanceof ForeignKeyViolationError,
        () => Effect.succeed(noAccount)
      )
    )
  }).pipe(Effect.withSpan('tables.mint-user-access-grant'))

/**
 * Change one grant from the access-grant routes: the records it would name are
 * checked as a new grant's are, and a refused change changes nothing. A role
 * change onto a role the account already holds over the table folds the grant
 * into the held one, which is the answer (see {@link UserAccessRepository}
 * `update`). None when no grant has the id.
 */
export const changeUserAccessGrant = (
  app: App,
  id: string,
  change: Readonly<UserAccessChange>
): Effect.Effect<
  GrantValueRefusal | Option.Option<UserAccessRow>,
  UserAccessDatabaseError,
  UserAccessRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const repo = yield* UserAccessRepository
    if (change.recordIds === undefined) return yield* repo.update(id, change)
    const held = yield* repo.get(id)
    if (Option.isNone(held)) return Option.none()
    const { tableSlug } = held.value
    const refusal = yield* grantRecordsRefusal(app, tableSlug, change.recordIds)
    if (refusal !== undefined) return refusal
    return yield* repo.update(id, { ...change, primaryKey: keyColumnOf(app, tableSlug) })
  }).pipe(Effect.withSpan('tables.change-user-access-grant'))

/** Read one grant for the access-grant routes; none when no grant has the id. */
export const readUserAccessGrant = (
  id: string
): Effect.Effect<
  Option.Option<UserAccessRow>,
  UserAccessDatabaseError,
  UserAccessRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    return yield* (yield* UserAccessRepository).get(id)
  }).pipe(Effect.withSpan('tables.read-user-access-grant'))

/**
 * Revoke one grant for the access-grant routes: a hard delete (see
 * {@link UserAccessRepository} `remove`). The erased grant, or none when no
 * grant has the id.
 */
export const revokeUserAccessGrant = (
  id: string
): Effect.Effect<
  Option.Option<UserAccessRow>,
  UserAccessDatabaseError,
  UserAccessRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    return yield* (yield* UserAccessRepository).remove(id)
  }).pipe(Effect.withSpan('tables.revoke-user-access-grant'))

/**
 * The record ids every grant of the account over `tableSlug` names, flattened.
 * An unreadable junction (a scope table reconfigured mid-run) reads as no
 * access, so a caller relying on it refuses.
 */
export const accessibleRecordIdsOf = (
  userId: string,
  tableSlug: string
): Effect.Effect<readonly string[], never, UserAccessRepository | OrganizationBoundary> =>
  Effect.gen(function* () {
    const repo = yield* UserAccessRepository
    return yield* repo.list({ userId })
  }).pipe(
    // effect-swallow: an unreadable junction reads as no access, which refuses.
    Effect.result,
    Effect.map((result) =>
      result._tag === 'Failure'
        ? []
        : result.success
            .filter((row) => row.tableSlug === tableSlug)
            .flatMap((row) => row.recordIds)
    ),
    Effect.withSpan('tables.accessible-record-ids-of')
  )
