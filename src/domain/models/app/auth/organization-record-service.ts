/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  forbiddenWriteFields,
  type FieldWriter,
} from '@/domain/models/app/tables/field-write-permission-service'
import { findMissingRequiredFieldNames } from '@/domain/models/app/tables/required-fields-validation'
import { organizationCreationMode } from './organization-opening-service'
import { ORGANIZATION_ROLE_REFERENCES } from './organizations-service'
import { isAdminEquivalent } from './roles/role'
import type { SessionInfo } from './session-info'
import type { App } from '@/domain/models/app'

/**
 * The record describing an organisation (`auth.organizations.table`), judged
 * before the organisation is opened: the values given with the opening are the
 * owner's, so the table's own field permissions decide which of them she may
 * set. Pure.
 */

/** The verdict on the values given with an opening. */
export type OrganizationRecordVerdict =
  /** The app names no table and none was described: there is no record to create. */
  | { readonly kind: 'none' }
  /** Values were given, and the app names no table to hold them. */
  | { readonly kind: 'no-table' }
  /** A value names a field she may not set, or one she cannot be told is absent. */
  | { readonly kind: 'refused' }
  /** Staff named a field the table does not declare. */
  | { readonly kind: 'undeclared'; readonly field: string }
  /** The table requires values nobody gave; only those she may set are named. */
  | { readonly kind: 'missing'; readonly fields: readonly string[] }
  | {
      readonly kind: 'record'
      readonly table: string
      readonly values: Readonly<Record<string, unknown>>
    }

/**
 * What the opener may be granted as: her app role and her groups, and both
 * roles inside the organisation she is about to own, since an owner holds what
 * is given to a member too.
 */
export const asOwnerToBe = (opener: FieldWriter): FieldWriter => ({
  ...opener,
  groups: [...new Set([...(opener.groups ?? []), ...ORGANIZATION_ROLE_REFERENCES])],
})

/** The role a person who signs up has, never one that administers the app. */
const signedUpRoleOf = (app: App): string => {
  const signedUp = app.auth?.defaultRole ?? 'member'
  return isAdminEquivalent(signedUp, app) ? 'member' : signedUp
}

/**
 * The role an opener's values are judged as: hers, unless it administers the
 * app while she does not stand as staff (her passkey is missing). She is then an
 * owner like any other, with the role a person who signs up has.
 */
export const openerRoleOf = (app: App, role: string, staff: boolean): string => {
  return staff || !isAdminEquivalent(role, app) ? role : signedUpRoleOf(app)
}

/** Whom a page asks for the record of an opening: the reader, as the opening itself judges her. */
export const openerOf = (
  app: App,
  { role, groups, standing }: Pick<SessionInfo, 'role' | 'groups' | 'standing'>
): FieldWriter => ({
  role: openerRoleOf(app, role, standing?.kind === 'staff'),
  groups: groups ?? [],
})

/** Whether the owner-to-be may set `field` on the record describing her organisation. */
const maySet = (app: App, table: string, opener: FieldWriter, field: string): boolean =>
  forbiddenWriteFields(app, table, asOwnerToBe(opener), { [field]: true }).length === 0

/** The verdict on the names given: a refusal, or `undefined` when she may set them all. */
const judgeNames = (
  app: App,
  table: string,
  opener: FieldWriter,
  names: readonly string[]
): Extract<OrganizationRecordVerdict, { readonly kind: 'refused' | 'undeclared' }> | undefined => {
  const declared = app.tables?.find(({ name }) => name === table)?.fields ?? []
  const undeclared = names.find((name) => !declared.some((field) => field.name === name))
  if (undeclared !== undefined && isAdminEquivalent(opener.role, app)) {
    return { kind: 'undeclared', field: undeclared }
  }
  const settable =
    undeclared === undefined && names.every((name) => maySet(app, table, opener, name))
  return settable ? undefined : { kind: 'refused' }
}

/**
 * The fields a page opening an organisation asks its opener for: those the
 * describing table requires and she may set, in the table's own order. What a
 * field she may not set requires is staff's to give, never named here.
 */
export const requiredFieldsToOpen = (app: App, opener: FieldWriter): readonly string[] => {
  const verdict = judgeOrganizationRecord(app, opener, {})
  return verdict.kind === 'missing' ? verdict.fields : []
}

/**
 * The fields that keep `opener` from opening any organisation: the describing
 * table requires them, gives them no default, and she may not set them. Empty
 * for staff, and in an app naming no table. Her groups can only shorten it.
 */
export const requiredFieldsClosedTo = (app: App, opener: FieldWriter): readonly string[] => {
  const name = app.auth?.organizations?.table
  if (name === undefined) return []
  const table = app.tables?.find((declared) => declared.name === name)
  return findMissingRequiredFieldNames(table, {}).filter(
    (field) => !maySet(app, name, opener, field)
  )
}

/**
 * What `validate` says of an app whose people open organisations, one line for
 * each field ({@link requiredFieldsClosedTo}) that keeps somebody who signs up
 * from opening any.
 */
export const closedOpeningWarnings = (app: App): readonly string[] =>
  organizationCreationMode(app) === 'staff'
    ? []
    : requiredFieldsClosedTo(app, { role: signedUpRoleOf(app), groups: [] }).map(
        (field) =>
          `Table "${app.auth?.organizations?.table}" requires "${field}", which a person opening an organisation may not set, so only an administrator can open one. Give the field a default, make it optional, or give its write to organization:owner.`
      )

/**
 * Judge the names of the values given with an opening, and nothing else: what
 * comes before the values on every write of a record. A field she may not set
 * and a name the table does not declare get one answer, except for staff, who
 * reads the whole table.
 */
export const judgeOrganizationRecordNames = (
  app: App,
  opener: FieldWriter,
  values: Readonly<Record<string, unknown>> | undefined
): Exclude<OrganizationRecordVerdict, { readonly kind: 'missing' }> => {
  const table = app.auth?.organizations?.table
  if (table === undefined) return { kind: values === undefined ? 'none' : 'no-table' }
  const given = values ?? {}
  return (
    judgeNames(app, table, opener, Object.keys(given)) ?? { kind: 'record', table, values: given }
  )
}

/**
 * {@link judgeOrganizationRecordNames}, and whether the table requires a value
 * nobody gave: the whole verdict on an opening that gives no value.
 */
export const judgeOrganizationRecord = (
  app: App,
  opener: FieldWriter,
  values: Readonly<Record<string, unknown>> | undefined
): OrganizationRecordVerdict => {
  const verdict = judgeOrganizationRecordNames(app, opener, values)
  if (verdict.kind !== 'record') return verdict
  const table = app.tables?.find(({ name }) => name === verdict.table)
  const missing = findMissingRequiredFieldNames(table, verdict.values)
  if (missing.length === 0) return verdict
  return {
    kind: 'missing',
    fields: missing.filter((name) => maySet(app, verdict.table, opener, name)),
  }
}
