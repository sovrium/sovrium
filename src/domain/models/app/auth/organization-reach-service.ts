/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { isKeySession } from './api-key-scope-service'
import {
  belongsToOrganizations,
  ORGANIZATION_COLUMN,
  ORGANIZATION_RECORD_KEY,
  referencesHeldAs,
  servesOrganizations,
  type OrganizationRole,
} from './organizations-service'
import { adminPlaneAdmits } from './passkeys-service'
import type { ReachStart } from './organization-start-service'

/**
 * Whose records a caller reaches in an app serving several customer
 * organisations, as a value: chosen once where she is resolved, and read by the
 * one module that writes the limit into SQL. Pure.
 */

/** The slice of an app these readings need. */
interface AppOfTables {
  readonly auth?: {
    readonly scopeTables?: ReadonlyArray<string> | undefined
    readonly organizations?: {
      readonly table?: string | undefined
      readonly sharedTables?: ReadonlyArray<string>
    }
  }
  readonly tables?: ReadonlyArray<{
    readonly name: string
    readonly primaryKey?: { readonly field?: unknown } | undefined
    readonly source?: unknown
  }>
}

const known = new WeakMap<object, ReadonlySet<string>>()

/**
 * The database names of the tables whose records each belong to one
 * organisation: the name a statement reads, and the `<name>_base` relation
 * holding the rows of a table with computed fields. Read once per app.
 */
export const organizationTablesOf = (app: AppOfTables): ReadonlySet<string> => {
  const read = known.get(app)
  if (read !== undefined) return read
  const names: ReadonlySet<string> = new Set(
    (app.tables ?? [])
      .filter((table) => belongsToOrganizations(app, table.name))
      .flatMap((table) => {
        const name = sanitizeTableName(table.name)
        return [name, `${name}_base`]
      })
  )
  // eslint-disable-next-line functional/no-expression-statements -- the answer kept beside its app, so a request reads it once
  known.set(app, names)
  return names
}

/**
 * The tables an access grant opens records of (`auth.scopeTables`): those every
 * organisation shares, by the name a grant holds, and those whose records each
 * belong to one, with the column a grant names them by. A table kept in an
 * outside database is neither: whose its records are cannot be read here.
 */
export interface GrantedTables {
  readonly shared: readonly string[]
  readonly owned: readonly { readonly name: string; readonly key: string }[]
}

const knownGranted = new WeakMap<object, GrantedTables>()

const readGrantedTables = (app: AppOfTables): GrantedTables => {
  const scopes = new Set(app.auth?.scopeTables)
  const granted = (app.tables ?? []).filter(({ name }) => scopes.has(name))
  return {
    shared: granted
      .filter(({ name }) => !belongsToOrganizations(app, name))
      .map(({ name }) => name),
    owned: granted
      .filter(({ name, source }) => source === undefined && belongsToOrganizations(app, name))
      .map(({ name, primaryKey }) => ({
        name,
        key:
          typeof primaryKey?.field === 'string' && primaryKey.field !== ''
            ? primaryKey.field
            : 'id',
      })),
  }
}

/** The {@link GrantedTables} of `app`, read once per app. */
const grantedTablesOf = (app: AppOfTables): GrantedTables =>
  knownGranted.getOrInsertComputed(app, readGrantedTables)

/** An app declaring no organisation: nothing is added to any statement. */
interface NeutralReach {
  readonly kind: 'neutral'
}

/** The tables whose records each belong to one organisation, by their database names. */
interface OnTables {
  readonly tables: ReadonlySet<string>
  /**
   * The table holding the one record that describes each organisation, when the
   * app names one: its records are created and deleted with their organisation.
   */
  readonly describing?: string | undefined
  /** The tables a grant opens records of; absent when the app declares none. */
  readonly granted?: GrantedTables | undefined
}

const onTablesOf = (app: AppOfTables): OnTables => {
  const describing = app.auth?.organizations?.table
  return {
    tables: organizationTablesOf(app),
    ...(describing === undefined ? {} : { describing: sanitizeTableName(describing) }),
    ...(app.auth?.scopeTables === undefined ? {} : { granted: grantedTablesOf(app) }),
  }
}

/** The person a reach was resolved for, and what she is in the organisation. */
export interface OrganizationHolder {
  readonly userId: string
  readonly role: OrganizationRole
}

/** One organisation, and the caller's role in it: a customer, or an administrator who belongs to one. */
export interface OneOrganizationReach extends OnTables {
  readonly kind: 'one'
  readonly organizationId: string
  /** The caller and her role in it; absent for the engine's own work on its behalf. */
  readonly holder?: OrganizationHolder | undefined
  /** Whether the engine is opening the organisation: the one time its describing record is created. */
  readonly opening?: true
}

/** Every organisation, read only: the operator's staff. */
interface StaffReach extends OnTables, ReachStart {
  readonly kind: 'staff'
}

/** Every organisation, for an automation that says it serves them all. */
interface InstanceJobReach extends OnTables, ReachStart {
  readonly kind: 'job'
}

/** No organisation: lists are empty and a record is not found. */
interface NoReach extends OnTables, ReachStart {
  readonly kind: 'none'
}

export type OrganizationReach =
  NeutralReach | OneOrganizationReach | StaffReach | InstanceJobReach | NoReach

/** The value of an app declaring no organisation. */
export const NEUTRAL_REACH: OrganizationReach = { kind: 'neutral' }

/** The organisation a caller works in, as the boundary keeps it. */
export interface ReachedOrganization {
  readonly id: string
  readonly holder?: OrganizationHolder | undefined
  readonly opening?: true
}

/**
 * The reach of one organisation. An app declaring none has only the neutral
 * value, so a caller need not ask first.
 */
export const reachOfOrganization = (
  app: AppOfTables,
  organization: ReachedOrganization
): OrganizationReach =>
  servesOrganizations(app)
    ? {
        kind: 'one',
        organizationId: organization.id,
        holder: organization.holder,
        ...(organization.opening === true ? { opening: true } : {}),
        ...onTablesOf(app),
      }
    : NEUTRAL_REACH

/** The reach of a caller whose organisation is not known, or who belongs to none. */
export const reachOfNobody = (app: AppOfTables): OrganizationReach =>
  servesOrganizations(app) ? { kind: 'none', ...onTablesOf(app) } : NEUTRAL_REACH

/** The reach of the operator's staff: every organisation, read only. */
export const reachOfStaff = (app: AppOfTables): OrganizationReach =>
  servesOrganizations(app) ? { kind: 'staff', ...onTablesOf(app) } : NEUTRAL_REACH

/** The reach of an automation serving every organisation. */
export const reachOfInstanceJob = (app: AppOfTables): OrganizationReach =>
  servesOrganizations(app) ? { kind: 'job', ...onTablesOf(app) } : NEUTRAL_REACH

/**
 * Whether the caller is held to an organisation: the one she works in, or none
 * at all. Staff, the engine's own work and an app declaring none are not.
 */
export const isHeldToOrganization = (reach: OrganizationReach): boolean =>
  reach.kind === 'one' || reach.kind === 'none'

/**
 * What `userId` holds inside the organisation the reach is of. Anyone but the
 * person it was resolved for holds nothing here.
 */
export const organizationReferencesOf = (
  reach: OrganizationReach,
  userId: string
): readonly string[] => {
  if (reach.kind !== 'one' || reach.holder?.userId !== userId) return []
  return referencesHeldAs(reach.holder.role)
}

/**
 * Whether a caller of this reach reads what is kept outside the database under
 * `organizationId` (a call an agent holds): hers, and every one for staff and
 * for an automation serving them all. What is kept under none is theirs alone.
 */
export const readsFiledUnder = (
  reach: OrganizationReach,
  organizationId: string | undefined
): boolean =>
  reach.kind === 'one' ? reach.organizationId === organizationId : reach.kind !== 'none'

/** A short text naming the reach: two callers of different organisations never have the same. */
export const reachKeyOf = (reach: OrganizationReach): string =>
  reach.kind === 'one' ? `one:${reach.organizationId}:${reach.holder?.role ?? ''}` : reach.kind

/** Whether `tableName` holds the record describing each organisation, which only the engine creates and deletes. */
const isDescribing = (reach: OnTables, tableName: string): boolean =>
  reach.describing !== undefined && reach.describing === sanitizeTableName(tableName)

/**
 * Whether a caller of this reach may create a record of `tableName`: in one
 * organisation, or on a shared table. The record describing an organisation is
 * created with it, and by nobody afterwards.
 */
export const mayCreateIn = (reach: OrganizationReach, tableName: string): boolean => {
  if (reach.kind === 'neutral') return true
  if (isDescribing(reach, tableName)) return reach.kind === 'one' && reach.opening === true
  return reach.kind === 'one' || !reach.tables.has(sanitizeTableName(tableName))
}

/**
 * Whether a caller of this reach may add something about a record of `tableName`
 * (a comment, a share): in one organisation, or on a shared table. Staff read
 * every organisation and write in none.
 */
export const mayWriteBeside = (reach: OrganizationReach, tableName: string): boolean =>
  reach.kind === 'neutral' ||
  reach.kind === 'one' ||
  !reach.tables.has(sanitizeTableName(tableName))

/** Whether a record of `tableName` may be deleted on its own: not the one describing an organisation. */
export const mayDeleteIn = (reach: OrganizationReach, tableName: string): boolean =>
  reach.kind === 'neutral' || !isDescribing(reach, tableName)

/**
 * What a record read by staff, or by an automation serving every organisation,
 * carries besides its fields: its organisation, under the name no field of a
 * customer table may take. Nothing for anyone else, whose records are all of
 * her own organisation, and nothing on a shared table.
 */
export const organizationShownOn = (
  reach: OrganizationReach,
  tableName: string,
  stored: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  if (reach.kind !== 'staff' && reach.kind !== 'job') return {}
  const id = stored[ORGANIZATION_COLUMN]
  return reach.tables.has(sanitizeTableName(tableName)) && id !== undefined
    ? { [ORGANIZATION_RECORD_KEY]: id }
    : {}
}

/** Whether a caller of this reach is staff reading `tableName`, whose records belong to customers. */
export const isStaffAmongCustomers = (
  reach: OrganizationReach | undefined,
  tableName: string
): boolean => reach?.kind === 'staff' && reach.tables.has(sanitizeTableName(tableName))

/** What a signed-in caller is to the app's organisations, before the surface she uses is known. */
export type OrganizationStanding =
  | { readonly kind: 'one'; readonly id: string; readonly role: OrganizationRole }
  /** An administrator who belongs to none. */
  | { readonly kind: 'staff' }
  | { readonly kind: 'none' }

/** Where she asks from: the app's own pages and routes, or the operator's console. */
export type ReachSurface = 'app' | 'console'

/** Who asks: her account, and what her session or her key says of an organisation. */
export interface ReachCaller {
  readonly userId: string
  readonly activeOrganizationId?: string | null | undefined
  /** Whether she asks with a key or a connected client, which holds no choice of its own. */
  readonly byKey?: boolean | undefined
  /** How the session she asks with was opened; a key or an address of hers says nothing of it. */
  readonly signInMethod?: string | null | undefined
}

/** What a session says of an organisation, or the key it stands for. */
interface SessionOfOrganization {
  readonly activeOrganizationId?: string | null | undefined
  readonly apiKeyScope?: { readonly organization?: string | undefined } | undefined
  readonly signInMethod?: string | null | undefined
}

/**
 * `userId` as the session she asks with presents her, or as the key it stands
 * for does: a key works in the organisation it names. THE one reading of a
 * session for whoever asks whose records its caller reaches.
 */
export const callerOfSession = (userId: string, session: SessionOfOrganization): ReachCaller => ({
  userId,
  activeOrganizationId: session.apiKeyScope?.organization ?? session.activeOrganizationId,
  byKey: isKeySession(session),
  signInMethod: isKeySession(session) ? undefined : session.signInMethod,
})

/**
 * Whether she asks with a key or a connected client naming an organisation: it
 * works there and nowhere else, wherever it asks from, an administrator's too.
 */
export const isHeldByCredential = (caller: ReachCaller): boolean =>
  caller.byKey === true && (caller.activeOrganizationId ?? undefined) !== undefined

/** The caller a reach is taken of, as her request resolved her. */
interface StandingReader {
  readonly userId: string
  /** Whether she stands as an administrator with the session she asks with (`standsAsStaff`). */
  readonly isAdministrator: boolean
  readonly standing?: OrganizationStanding | undefined
  /** Whether she asks with a credential naming one organisation, which holds her to it. */
  readonly heldToOrganization?: boolean | undefined
}

/**
 * Whose records a caller reaches. THE one table of who gets which value: an
 * administrator, once she proves what the app asks of one, reads every
 * organisation in the console, whether or not she belongs to one, and works in
 * hers everywhere else. Her key naming one works
 * there alone, in the console too.
 */
export const reachOfCaller = (
  app: AppOfTables,
  caller: StandingReader | undefined,
  surface: ReachSurface
): OrganizationReach => {
  if (caller === undefined) return reachOfNobody(app)
  const { standing, userId, isAdministrator, heldToOrganization } = caller
  if (surface === 'console' && isAdministrator && heldToOrganization !== true) {
    return reachOfStaff(app)
  }
  if (standing?.kind === 'one') {
    return reachOfOrganization(app, { id: standing.id, holder: { userId, role: standing.role } })
  }
  return standing?.kind === 'staff' ? reachOfStaff(app) : reachOfNobody(app)
}

/** {@link reachOfCaller} for the reader a page is drawn for. */
export const reachOfSession = (
  app: AppOfTables,
  session:
    | {
        readonly userId: string
        readonly isUnrestricted?: boolean
        readonly signInMethod?: string
        readonly standing?: OrganizationStanding
        readonly heldToOrganization?: true
      }
    | undefined,
  surface: ReachSurface
): OrganizationReach =>
  reachOfCaller(
    app,
    session === undefined
      ? undefined
      : {
          userId: session.userId,
          isAdministrator: adminPlaneAdmits(
            session.isUnrestricted === true,
            app,
            session.signInMethod
          ),
          standing: session.standing,
          heldToOrganization: session.heldToOrganization,
        },
    surface
  )
