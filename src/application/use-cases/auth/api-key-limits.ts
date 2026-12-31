/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The limits of an API key, judged twice: when a key is asked for, against what
 * its owner may point at, and each time the key is presented, against what is
 * left of what it names. In between, nothing moves them.
 */

import { Effect } from 'effect'
import {
  OrganizationRepository,
  type OrganizationDatabaseError,
  type OrganizationMembershipRecord,
} from '@/application/ports/repositories/auth/organization-repository'
import {
  DataSourceRepository,
  type DataSourceDatabaseError,
} from '@/application/ports/repositories/tables/data-source-repository'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import { callerRecordJudge } from '@/application/use-cases/tables/permissions/caller-record-gate'
import {
  reachOfNobody,
  reachOfOrganization,
} from '@/domain/models/app/auth/organization-reach-service'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import { isRecordKeyShaped } from '@/domain/models/app/tables/record-id-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { organizationRoleOf } from './active-organization'
import type { KeyLimitsJudgement } from '@/application/ports/contracts/auth-hook-policies'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import type { ApiKeyScopeAnswer } from '@/domain/models/api/auth/api-keys'
import type { App } from '@/domain/models/app'

/** The person a key acts for, and the organisation she works in now. */
export interface KeyOwner {
  readonly userId: string
  readonly activeOrganizationId: string | null | undefined
}

type KeyRecordsLimit = NonNullable<ApiKeyScopeAnswer['records']>

const refused = (
  reason: Extract<KeyLimitsJudgement, { ok: false }>['reason']
): KeyLimitsJudgement => ({ ok: false, reason })

/**
 * Run a read of the records a key names within the organisation the key works
 * in, as its owner: never the one she works in now, nor every organisation's.
 */
const asKeyOf = (app: App, ownerId: string, membership: OrganizationMembershipRecord | undefined) =>
  withinReach(
    membership === undefined
      ? reachOfNobody(app)
      : reachOfOrganization(app, {
          id: membership.id,
          holder: { userId: ownerId, role: organizationRoleOf(membership.role) },
        })
  )

/** The rows of the limited table whose id is one of `ids`, trashed ones included. */
const namedRows = (records: KeyRecordsLimit, fields: readonly string[]) =>
  Effect.flatMap(DataSourceRepository, (repository) =>
    repository.fetchRecords(records.table, {
      fields,
      filter: [{ field: 'id', operator: 'in', value: [...records.ids] }],
      decidesAccess: true,
    })
  )

/** Whether `owner` reads every record the limit names; a record nobody has is one she cannot read. */
const readsEveryRecord = (
  app: App,
  owner: KeyOwner,
  records: KeyRecordsLimit
): Effect.Effect<
  boolean,
  DataSourceDatabaseError,
  AuthRepository | DataSourceRepository | OrganizationBoundary | TableRepository
> =>
  Effect.gen(function* () {
    const table = findTableByName(app.tables, records.table)
    if (table === undefined) return false
    const scopeTables = app.auth?.scopeTables
    if (!records.ids.every((id) => isRecordKeyShaped(id, table, scopeTables))) return false
    const judge = yield* callerRecordJudge(app, table, owner.userId)
    if (!judge.listsAnyRow) return false
    // Whole rows: the table's row rule may read any column of them.
    const rows = yield* namedRows(records, [])
    const readable = new Set(
      rows
        .filter((row) => (row['deleted_at'] ?? null) === null && judge.admits(row))
        .map((row) => String(row['id']))
    )
    return records.ids.every((id) => readable.has(id))
  })

/**
 * The organisation a key asked for by `owner` works in: the one named, else the
 * one she works in now. Her membership is read either way, so an organisation
 * she left, one of someone else and one that never existed are refused alike.
 */
const organizationOf = (
  app: App,
  owner: KeyOwner,
  named: string | undefined
): Effect.Effect<
  { readonly membership: OrganizationMembershipRecord | undefined } | KeyLimitsJudgement,
  OrganizationDatabaseError,
  OrganizationRepository
> =>
  Effect.gen(function* () {
    if (!servesOrganizations(app)) {
      return named === undefined ? { membership: undefined } : refused('no-organizations')
    }
    const chosen = named ?? owner.activeOrganizationId ?? undefined
    if (chosen === undefined) return refused('unknown-organization')
    const repository = yield* OrganizationRepository
    const membership = yield* repository.findMembership(owner.userId, chosen)
    return membership === undefined ? refused('unknown-organization') : { membership }
  })

/**
 * The scope a key asked for by `owner` is minted with, or why it is refused:
 * the automations are the app's, the records are ones she reads, and the
 * organisation is one of hers, written out when she named none. A scope with
 * none of the three, in an app serving no organisations, is judged at no
 * statement.
 */
export const judgeKeyLimits = (
  app: App,
  owner: KeyOwner,
  scope: ApiKeyScopeAnswer
): Effect.Effect<
  KeyLimitsJudgement,
  DataSourceDatabaseError | OrganizationDatabaseError,
  AuthRepository | DataSourceRepository | OrganizationRepository | TableRepository
> =>
  Effect.gen(function* () {
    const { automations, records } = scope
    const served = new Set((app.automations ?? []).map(({ name }) => name))
    if (automations?.some((name) => !served.has(name)) === true) return refused('unknown-name')
    if (records !== undefined && findTableByName(app.tables, records.table) === undefined) {
      return refused('unknown-name')
    }
    const organization = yield* organizationOf(app, owner, scope.organization)
    if ('ok' in organization) return organization
    const { membership } = organization
    if (records !== undefined) {
      const readable = readsEveryRecord(app, owner, records)
      if (!(yield* readable.pipe(asKeyOf(app, owner.userId, membership)))) {
        return refused('unreadable-record')
      }
    }
    return {
      ok: true as const,
      scope: {
        ...scope,
        ...(membership === undefined ? {} : { organization: membership.id }),
      },
    }
  }).pipe(Effect.withSpan('auth.judge-key-limits'))

/**
 * Whether a key of `scope` still stands: its owner still belongs to the
 * organisation it works in, and one record it names still exists. A record in
 * the trash exists, since it may come back; one deleted for good does not. A
 * key with neither limit stands at no statement.
 */
export const keyLimitsStand = (
  app: App,
  ownerId: string,
  scope: ApiKeyScopeAnswer
): Effect.Effect<
  boolean,
  DataSourceDatabaseError | OrganizationDatabaseError,
  DataSourceRepository | OrganizationRepository
> =>
  Effect.gen(function* () {
    const { organization, records } = scope
    if (organization !== undefined && !servesOrganizations(app)) return false
    const membership =
      organization === undefined
        ? undefined
        : yield* (yield* OrganizationRepository).findMembership(ownerId, organization)
    if (organization !== undefined && membership === undefined) return false
    if (records === undefined) return true
    if (findTableByName(app.tables, records.table) === undefined) return false
    const rows = namedRows(records, ['id']).pipe(asKeyOf(app, ownerId, membership))
    return (yield* rows).length > 0
  }).pipe(Effect.withSpan('auth.key-limits-stand'))
