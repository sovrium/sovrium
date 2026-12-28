/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a person does with the organisations she belongs to: list them, rename
 * one, choose the one she works in; and the list staff read.
 *
 * Her membership is read before the sign-in library is called, and its own
 * refusals never reach her: they tell an organisation that does not exist from
 * one she is not in. Here both are `undefined`, which the route answers 404. One
 * that closed while she belonged to it is told apart, to her alone.
 */

import { Data, Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import {
  OrganizationRepository,
  type StaffOrganizationQuery,
} from '@/application/ports/repositories/auth/organization-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import {
  OrganizationBoundary,
  withinReach,
} from '@/application/ports/services/organization-boundary'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { buildSystemSession } from '@/application/use-cases/automations/build-guest-session'
import { tableReadAdmits, type TableCaller } from '@/application/use-cases/tables/table-operations'
import { getUserAccessRoles, getUserGroups } from '@/application/use-cases/tables/user-groups'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import {
  openingStanding,
  organizationCreationMode,
} from '@/domain/models/app/auth/organization-opening-service'
import { reachOfInstanceJob } from '@/domain/models/app/auth/organization-reach-service'
import {
  openerRoleOf,
  requiredFieldsClosedTo,
} from '@/domain/models/app/auth/organization-record-service'
import { standsAsStaff } from '@/domain/models/app/auth/organizations-service'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import { isFieldReadableByCaller } from '@/domain/models/app/tables/field-read-filter-service'
import { recordTitleFields, recordTitleOf } from '@/domain/models/app/tables/record-title-service'
import { parseOrganizationsPerPerson } from '@/domain/models/process-env/organizations-per-person'
import {
  membershipOf,
  ownedOrganization,
  resolveActiveOrganization,
  type OrganizationCaller,
} from './active-organization'
import { closeLiveConnectionsOnGrantChange } from './close-live-connections'
import type { MemberActor } from './organization-members'
import type { OrganizationEngine } from '@/application/ports/contracts/organization-engine'
import type { App } from '@/domain/models/app'

/** The sign-in library refused or failed a change the engine had already allowed. */
export class OrganizationEngineError extends Data.TaggedError('OrganizationEngineError')<{
  readonly cause: unknown
}> {}

/** Who asks to open one, with her role and groups in the app when her session already carries them. */
interface OpeningActor extends MemberActor {
  /** As `getUserRole` answers it: given, it is not read again. */
  readonly roleInApp?: string
  /** As `getUserGroups` answers them: given, they are not read again. */
  readonly groupsInApp?: readonly string[] | undefined
}

/**
 * Whether the record of an organisation would lack a value `userId` may not
 * give, whatever she fills in. Her groups matter only when a field is closed to
 * her role, since they may open it: they are read then, unless they are given.
 */
const lacksWhatSheMayNotSet = Effect.fnUntraced(function* (
  app: App,
  { userId, groupsInApp }: OpeningActor,
  role: string
) {
  if (requiredFieldsClosedTo(app, { role, groups: [] }).length === 0) return false
  const groups = groupsInApp ?? (yield* getUserGroups(userId))
  return requiredFieldsClosedTo(app, { role, groups }).length > 0
})

/**
 * Where a person stands on opening an organisation for herself, from her role
 * and how she signed in, her address and the number she belongs to. Her address
 * is read only when the app opens at sign-up, the one mode that asks whether it
 * is verified. Where the record of one requires a value she may not give, only
 * staff open one, so she is refused.
 */
export const standingToOpen = Effect.fn('auth.standing-to-open-organization')(function* (
  app: App,
  actor: OpeningActor,
  belongsTo: number
) {
  const { userId, signInMethod, roleInApp } = actor
  const role = roleInApp ?? (yield* getUserRole(userId, app))
  const staff = standsAsStaff(app, role, signInMethod)
  const mode = organizationCreationMode(app)
  // Somebody who belongs to one already is refused there, whatever her address.
  const verified =
    !staff && mode === 'sign-up' && belongsTo === 0
      ? (yield* (yield* AuthRepository).findConfirmedEmailById(userId)) !== undefined
      : false
  const limit = parseOrganizationsPerPerson(yield* ProcessEnv)
  const asked = openingStanding(mode, { staff, verified, belongsTo }, limit)
  const closed =
    asked !== 'refused' &&
    (yield* lacksWhatSheMayNotSet(app, actor, openerRoleOf(app, role, staff)))
  return { role, staff, limit, standing: closed ? ('refused' as const) : asked }
})

/** Her organisations by name, the one she works in, and whether she may open one. */
export const listMyOrganizations = Effect.fn('auth.organizations.mine')(function* (
  app: App,
  caller: OrganizationCaller & MemberActor
) {
  const memberships = yield* (yield* OrganizationRepository).listMemberships(caller.userId)
  const active = yield* resolveActiveOrganization(app, caller)
  const { standing } = yield* standingToOpen(app, caller, memberships.length)
  return {
    organizations: memberships.map(membershipOf),
    active: active?.id ?? null,
    canCreate: standing === 'allowed',
  }
})

/** The ids of the open organisations she belongs to now, for a statement to keep to. */
export const openOrganizationsOf = Effect.fn('auth.organizations.open-of')(function* (
  userId: string
) {
  const memberships = yield* (yield* OrganizationRepository).listMemberships(userId)
  return memberships.map(({ id }) => id)
})

/** A change to one of her organisations, as the person who sent the request. */
export interface OrganizationChange {
  readonly userId: string
  readonly headers: Headers
  readonly organizationId: string
}

/** Rename one she owns: the organisation as renamed, or `undefined` when it is not hers to rename. */
export const renameOrganization = Effect.fn('auth.rename-organization')(function* (
  engine: OrganizationEngine,
  { userId, headers, organizationId }: OrganizationChange,
  name: string
) {
  const membership = yield* ownedOrganization(userId, organizationId)
  if (membership === undefined) return undefined
  yield* Effect.tryPromise({
    try: () => engine.rename({ headers, organizationId, name }),
    catch: (cause) => new OrganizationEngineError({ cause }),
  })
  return { ...membershipOf(membership), name }
})

/**
 * Make `organizationId` the one her session works in, and the one her next
 * sign-in returns her to. The caller has checked that she belongs to it.
 */
export const workIn = Effect.fn('auth.work-in-organization')(function* (
  engine: OrganizationEngine,
  { userId, headers, organizationId }: OrganizationChange
) {
  yield* Effect.tryPromise({
    try: () => engine.choose({ headers, organizationId }),
    catch: (cause) => new OrganizationEngineError({ cause }),
  })
  yield* (yield* OrganizationRepository).rememberChoice(userId, organizationId)
  // Her open pages were granted in the one she worked in: they connect again in this one.
  yield* closeLiveConnectionsOnGrantChange(userId)
})

/** Work in one she belongs to: that one, or `undefined`, and then nothing changed. */
export const chooseOrganization = Effect.fn('auth.choose-organization')(function* (
  engine: OrganizationEngine,
  change: OrganizationChange
) {
  const repository = yield* OrganizationRepository
  const membership = yield* repository.findMembership(change.userId, change.organizationId)
  if (membership === undefined) return undefined
  yield* workIn(engine, change)
  return membershipOf(membership)
})

/**
 * Whether the organisation she may not choose is one that closed while she
 * belonged to it. `false` for every other, which nothing tells apart.
 */
export const belongedWhenClosed = Effect.fn('auth.belonged-when-closed')(function* ({
  userId,
  organizationId,
}: Pick<OrganizationChange, 'userId' | 'organizationId'>) {
  const repository = yield* OrganizationRepository
  return (yield* repository.findClosedMembership(userId, organizationId)) !== undefined
})

/**
 * The table describing the app's organisations and who asks for them, when she
 * may read it, as its records decide it: `undefined` when she may not, and in
 * an app naming none. An administrator is read for her role alone; anybody else
 * for her groups too, and for her assignments where that table has rules on rows.
 */
const describingTableFor = Effect.fnUntraced(function* (app: App, readerId: string) {
  const table = app.tables?.find(({ name }) => name === app.auth?.organizations?.table)
  if (table === undefined) return undefined
  const role = yield* getUserRole(readerId, app)
  const known = isAdminEquivalent(role, app)
  const reader: TableCaller = {
    role,
    groups: known ? [] : yield* getUserGroups(readerId),
    accessRoles:
      known || table.rowLevelPermissions === undefined ? [] : yield* getUserAccessRoles(readerId),
  }
  return tableReadAdmits(app, table, reader) ? { table, reader } : undefined
})

/**
 * The record of `table` describing each of `ids`, by organisation, with the
 * fields asked for beside its id.
 */
const describingRecords = Effect.fnUntraced(function* (
  app: App,
  table: string,
  ids: readonly string[],
  fields: readonly string[] = []
) {
  const records = yield* (yield* TableRepository)
    .listRecords({
      session: buildSystemSession(),
      tableName: table,
      filter: { and: [{ field: 'organization_id', operator: 'in', value: [...ids] }] },
      sort: 'id:asc',
      columns: ['id', 'organization_id', ...fields],
    })
    .pipe(withinReach(reachOfInstanceJob(app)))
  return new Map(records.map((record) => [String(record['organization_id']), record] as const))
})

const recordIdOf = (record: Readonly<Record<string, unknown>> | undefined): string | null =>
  record === undefined ? null : String(record['id'])

/**
 * One page of every organisation of the app, each with the record describing
 * it where `readerId` may read their table, for staff, whose standing the route
 * already checked. A key naming one organisation is answered that one alone,
 * and none once it reaches none.
 */
export const listOrganizationsForStaff = Effect.fn('auth.organizations.for-staff')(function* (
  app: App,
  query: StaffOrganizationQuery,
  readerId: string
) {
  const reach = yield* OrganizationBoundary
  if (reach.kind === 'none') return { organizations: [], total: 0 }
  const { organizations, total } = yield* (yield* OrganizationRepository).listForStaff({
    ...query,
    ...(reach.kind === 'one' ? { only: reach.organizationId } : {}),
  })
  const described =
    organizations.length === 0 ? undefined : yield* describingTableFor(app, readerId)
  const records =
    described === undefined
      ? undefined
      : yield* describingRecords(
          app,
          described.table.name,
          organizations.map(({ id }) => id)
        )
  return {
    organizations: organizations.map((organization) => ({
      ...organization,
      recordId: recordIdOf(records?.get(organization.id)),
    })),
    total,
  }
})

/**
 * One organisation of the app as staff open it, wherever it stands, with the
 * record describing it as that table's lists call it: `undefined` for one that
 * does not exist, or that a key naming another organisation asks for. No record
 * is told to a reader who may not read its table. The title is read from the
 * fields she may read, and is the record's id when none of them holds one.
 */
export const readOrganizationForStaff = Effect.fn('auth.organizations.read-for-staff')(function* (
  app: App,
  organizationId: string,
  readerId: string
) {
  const reach = yield* OrganizationBoundary
  if (reach.kind === 'none') return undefined
  if (reach.kind === 'one' && reach.organizationId !== organizationId) return undefined
  const { organizations } = yield* (yield* OrganizationRepository).listForStaff({
    only: organizationId,
    limit: 1,
    offset: 0,
  })
  const [organization] = organizations
  if (organization === undefined) return undefined
  const described = yield* describingTableFor(app, readerId)
  if (described === undefined) return { ...organization, recordId: null, record: null }
  const { table, reader } = described
  const naming = table.fields.filter(({ name }) =>
    isFieldReadableByCaller(app, table.name, reader, name)
  )
  const records = yield* describingRecords(
    app,
    table.name,
    [organizationId],
    recordTitleFields(naming)
  )
  const record = records.get(organizationId)
  return {
    ...organization,
    recordId: recordIdOf(record),
    record:
      record === undefined
        ? null
        : { table: table.name, id: String(record['id']), title: recordTitleOf(naming, record) },
  }
})
