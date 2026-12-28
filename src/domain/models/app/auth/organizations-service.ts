/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { adminPlaneAdmits, adminPlaneNeedsPasskey } from './passkeys-service'
import { toPermissionValue } from './permission-evaluation'
import { getEffectivePermissions, type TableList } from './permission-inheritance-service'
import { isAdminEquivalent, type AdminRoleResolvable } from './roles/role'

/**
 * The vocabulary of an app serving several customer organisations
 * (`auth.organizations`): the `organization:<role>` entry a role list may hold,
 * the name the engine keeps on every customer record, and which tables are
 * shared. Pure, read by the cross-field rules and by every layer above.
 */

/** Prefix marking an organisation role inside a role list. */
const ORGANIZATION_PREFIX = 'organization:'

/** The two roles a person may hold inside one organisation. */
export const ORGANIZATION_ROLES = ['owner', 'member'] as const

/** @public */
export type OrganizationRole = (typeof ORGANIZATION_ROLES)[number]

/** An organisation of a person's, with her role in it. */
export interface OwnOrganization {
  readonly id: string
  readonly name: string
  readonly role: OrganizationRole
}

/** The organisations a person works in: what `GET /api/organizations` answers her. */
export interface OwnOrganizations {
  /** Every one still open, by name. */
  readonly organizations: readonly OwnOrganization[]
  /** The id of the one she works in; `null` when she works in none. */
  readonly active: string | null
  /** Whether she may open one herself. */
  readonly canCreate: boolean
}

/** The two role-list entries, written out: `organization:owner` and `organization:member`. */
export const ORGANIZATION_ROLE_REFERENCES: readonly string[] = ORGANIZATION_ROLES.map(
  (role) => `${ORGANIZATION_PREFIX}${role}`
)

/** The entries somebody who is `role` in an organisation satisfies there: `member` admits owners too. */
export const referencesHeldAs = (role: OrganizationRole): readonly string[] =>
  role === 'owner' ? ORGANIZATION_ROLE_REFERENCES : [`${ORGANIZATION_PREFIX}${role}`]

/**
 * The name a record carries its organisation under in a job serving every
 * organisation, and the one field name a customer table may not declare.
 */
export const ORGANIZATION_RECORD_KEY = 'organization'

/** The column of a customer table holding the id of the organisation each record belongs to. */
export const ORGANIZATION_COLUMN = 'organization_id'

/** True when `entry` names a role inside the active organisation rather than an app role. */
export const isOrganizationReference = (entry: string): boolean =>
  entry.startsWith(ORGANIZATION_PREFIX)

/** The slice of an app these readings need. */
export interface OrganizationsAppLike {
  readonly auth?: {
    readonly organizations?: {
      readonly table?: string | undefined
      readonly sharedTables?: ReadonlyArray<string>
    }
  }
}

/** Whether the app serves separate customer organisations. */
export const servesOrganizations = (app: OrganizationsAppLike): boolean =>
  app.auth?.organizations !== undefined

/**
 * Whether the records of `table` each belong to one organisation. Every table
 * of an app serving organisations does, unless `auth.organizations.sharedTables`
 * lists it, so a table added later is separated until its author says otherwise.
 */
export const belongsToOrganizations = (app: OrganizationsAppLike, table: string): boolean =>
  servesOrganizations(app) && !(app.auth?.organizations?.sharedTables ?? []).includes(table)

/**
 * Whether a declared grant admits anyone but staff. Staff is a role equivalent
 * to `admin`; every other role, a group and an organisation role count as
 * customers, and an undeclared grant admits nobody here (the caller decides
 * what an omission means).
 */
export const admitsCustomers = (app: AdminRoleResolvable, grant: unknown): boolean => {
  const value = toPermissionValue(grant)
  if (value === undefined) return false
  return typeof value === 'string' || value.some((role) => !isAdminEquivalent(role, app))
}

/**
 * Whether `role`, signed in through `signInMethod`, stands as staff on the
 * addresses of organisations: an administrator of the app, holding what the app
 * asks of one (`auth.passkeys.requireForAdmin`). Asked before every act she may
 * do only because she administers the app; what she does as an owner or a
 * member is judged on her membership, never here.
 */
export const standsAsStaff = (
  app: AdminRoleResolvable & { readonly auth?: object },
  role: string,
  signInMethod: string | null | undefined
): boolean => adminPlaneAdmits(isAdminEquivalent(role, app), app, signInMethod)

/**
 * Whether the app, serving organisations, asks more of staff than their role: a
 * passkey. What they start and leave behind then keeps that they stood as staff,
 * since their role alone no longer says it.
 */
export const staffProveThemselves = (app: OrganizationsAppLike & { readonly auth?: object }) =>
  servesOrganizations(app) && adminPlaneNeedsPasskey(app, undefined)

/** Whether the customers of the app may read `table`, `inherit` and `override` applied. */
export const customersRead = (
  app: AdminRoleResolvable & { readonly tables?: TableList },
  table: TableList[number]
): boolean =>
  admitsCustomers(
    app,
    (getEffectivePermissions(table, app) as { readonly read?: unknown } | undefined)?.read
  )

/**
 * Why an account cannot go: it is the last owner of organisations still open,
 * which `names` lists. An organisation always has somebody who can close it.
 */
export const lastOwnerRemovalMessage = (names: readonly string[]): string =>
  `This account is the last owner of ${names.map((name) => `'${name}'`).join(', ')}. Name another owner there, or close it, first.`
