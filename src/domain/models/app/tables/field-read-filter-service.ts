/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isNoAuthVisitor } from '@/domain/models/app/auth/anonymous-grant-service'
import {
  isGroupReference,
  stripGroupPrefix,
  toGroupReference,
} from '@/domain/models/app/auth/groups/group-reference'
import {
  isOrganizationReference,
  servesOrganizations,
} from '@/domain/models/app/auth/organizations-service'
import {
  DENY_WHEN_UNDECLARED,
  evaluatePermission,
  NO_GRANT_ROLE,
  permits,
  SIGNED_OUT_VISITOR_ROLE,
  type PermissionCaller,
} from '@/domain/models/app/auth/permission-evaluation'
import { assignableRoleNames, isAdminEquivalent } from '@/domain/models/app/auth/roles'
import {
  declaresMaskRules,
  maskedEditsOf,
  maskedFieldsFor,
  maskRecordFields,
  withoutMaskedEchoes,
  type BlockedValue,
  type MaskReader,
} from './data-protection-service'
import { formulaInputsOf } from './formula-read-set-service'
import { isHiddenColumnOf } from './hidden-engine-column-service'
import {
  isStoredValue,
  isWriteOnlyField,
  WRITE_ONLY_MASK,
  writeOnlyFieldNames,
} from './write-only-field-service'
import type { App } from '@/domain/models/app'
import type { TablePermission } from '@/domain/models/app/tables/permissions'

/**
 * The narrow reader a field's read and write rules are decided for when the
 * page renders without a session — a mounted operator console: her role and
 * groups, and nothing a `$user.*` reference, a visibility gate or a row filter
 * could read.
 */
export interface CallerFieldReader {
  readonly role: string
  readonly groups: readonly string[]
}

/** The field reader of a signed-in caller — her role and groups — or `undefined` without one. */
export const callerFieldReaderOf = (
  session: { readonly role: string; readonly groups?: readonly string[] | undefined } | undefined
): CallerFieldReader | undefined =>
  session === undefined ? undefined : { role: session.role, groups: session.groups ?? [] }

/**
 * System fields that are always preserved in record filtering
 * These include authorship metadata and timestamps
 */
const SYSTEM_FIELDS = new Set([
  'id',
  'created_at',
  'updated_at',
  'created_by',
  'updated_by',
  'deleted_by',
  'deleted_at',
])

/**
 * Check if field name is a system field
 */
export function isSystemField(fieldName: string): boolean {
  return SYSTEM_FIELDS.has(fieldName)
}

/**
 * Check if field is sensitive type (email, phone, currency)
 */
function isSensitiveFieldType(fieldType: string): boolean {
  const sensitiveTypes = new Set(['email', 'phone-number', 'currency'])
  return sensitiveTypes.has(fieldType)
}

/**
 * Check if field should be excluded for viewer role
 */
function shouldExcludeForViewer(fieldName: string, fieldType: string): boolean {
  const allowedFieldTypes = new Set(['single-line-text'])
  const allowedFieldNames = new Set(['name', 'title'])

  // Exclude sensitive field types
  if (isSensitiveFieldType(fieldType)) {
    return true
  }

  // Only allow specific field names or types
  if (!allowedFieldNames.has(fieldName) && !allowedFieldTypes.has(fieldType)) {
    return true
  }

  // For single-line-text, only allow if it's a name/title field
  if (fieldType === 'single-line-text' && !allowedFieldNames.has(fieldName)) {
    return true
  }

  return false
}

/**
 * Structural shape of a table needed to evaluate the built-in default rules.
 */
type FieldBearingTable = {
  readonly fields: readonly {
    readonly name: string
    readonly type: string
    readonly relationType?: string | undefined
    readonly narrowToReadable?: boolean | undefined
  }[]
}

/**
 * A link to many records opted in with `narrowToReadable: true`: the one field
 * the viewer default shows anyway, narrowed downstream to the linked records she
 * may read. Any other relation type, or a missing one, keeps it hidden.
 */
const isNarrowedToManyLink = (field: FieldBearingTable['fields'][number]): boolean =>
  field.type === 'relationship' &&
  field.narrowToReadable === true &&
  (field.relationType === 'many-to-many' || field.relationType === 'one-to-many')

/**
 * Check if field should be excluded based on the built-in default read rules.
 * Sensitive fields (like salary) are restricted for non-admin roles.
 *
 * These rules apply ONLY when the table declares no `permissions.fields` — an
 * explicit grant always wins (see {@link isFieldReadableByCaller}).
 *
 * Superuser handling lives in {@link isFieldReadableByCaller}, which short-circuits
 * on `isAdminEquivalent` before reaching here. The rules below key off the
 * built-in `viewer` / `member` role names and are inert for every other role.
 */
function isFieldExcludedByDefaultRules(
  fieldName: string,
  userRole: string,
  table: FieldBearingTable | undefined
): boolean {
  // Find field definition. An unknown field is never excluded here — field
  // existence is validated separately by the callers that care about it.
  const field = table?.fields.find((f) => f.name === fieldName)
  if (!field) return false

  // Viewer role, and a caller whose stored role grants nothing: most
  // restrictive access
  // `narrowToReadable` lifts the `viewer` branch only; a stored role that
  // grants nothing still reads no link.
  if (userRole === 'viewer' && isNarrowedToManyLink(field)) return false
  if (userRole === 'viewer' || userRole === NO_GRANT_ROLE) {
    return shouldExcludeForViewer(fieldName, field.type)
  }

  // Member role: restrict sensitive financial data
  if (userRole === 'member') {
    return fieldName === 'salary' && field.type === 'currency'
  }

  return false
}

/** The `read` a field's own `permissions.fields` entry declares, if any. */
const declaredReadRuleOf = (app: App, tableName: string, fieldName: string) =>
  app.tables
    ?.find((candidate) => candidate.name === tableName)
    ?.permissions?.fields?.find((entry) => entry.field === fieldName)?.read

/**
 * Whether `fieldName` is an engine column readable to every reader of the
 * record (identity, timestamps, authorship metadata, answered at the record's
 * root): one the table gives no `read` rule of its own. A field the table
 * declares under such a name with a `read` rule follows that rule, on every
 * read, like any other field.
 */
const isOpenEngineColumn = (app: App, tableName: string, fieldName: string): boolean =>
  isSystemField(fieldName) && declaredReadRuleOf(app, tableName, fieldName) === undefined

/**
 * Canonical predicate: may this CALLER read `fieldName` on `tableName`?
 *
 * This is the single source of truth for field-level read access. Every surface
 * that exposes a field's values — the record response itself, the query
 * parameters that can be used to infer them (`filter`, `sort`, `groupBy`,
 * `aggregate`, `search`), the table definition and the permission map — must
 * agree, or an unreadable field becomes an oracle: a caller who cannot see
 * `notes` can still enumerate its distinct values via `?groupBy=notes`.
 *
 * WHY IT TAKES A CALLER, NOT A ROLE: a field grant may name a group
 * (`read: ['group:finance']`), and `evaluatePermission` matches such an entry
 * against `caller.groups` — never against the role string. A role-only
 * predicate cannot satisfy a group grant at all; it once made every
 * `group:`-scoped field grant inert on the REST record read while the realtime
 * transport honoured it. There is deliberately no role-only entry point left:
 * a caller with no groups is `{ role, groups: [] }`, written out at the site.
 *
 * Precedence (mirrors {@link filterReadableFields}, which is built on it):
 * 0. A `writeOnly` field is readable by no caller, admin-equivalent included.
 * 1. Admin-equivalent roles (the app's resolved top role + built-in `admin`)
 *    bypass every field-level read restriction.
 * 2. System fields (id, timestamps, authorship metadata) are readable, unless
 *    the table declares a field under that name with a `read` rule of its
 *    own: that rule then decides, as step 3 does for any field.
 * 3. When the table declares `permissions.fields`, an entry carrying a `read`
 *    decides (role and `group:` entries alike); a missing entry (or one without
 *    `read`) inherits the table-level permission and is readable.
 * 4. Otherwise the built-in default rules apply.
 * 5. A field absent from `table.fields` is readable — existence is a separate
 *    concern, validated by the callers that need a 400.
 * 6. A formula is readable only when every field it reads, directly or through
 *    another formula, is readable too (`formulaInputsOf`, conservative).
 */
export function isFieldReadableByCaller(
  app: App,
  tableName: string,
  caller: PermissionCaller,
  fieldName: string
): boolean {
  // 0. A write-only field is read by no caller, the admin included: the one
  // rule the admin bypass below does not cross.
  if (isWriteOnlyField(app, tableName, fieldName)) return false
  // The engine's hidden columns are no field (the hand colours reach a reader as `_cellColors`).
  if (isHiddenColumnOf(app, tableName, fieldName)) return false
  return isFieldReadableUnderFieldRules(app, tableName, asFieldReader(app, caller), fieldName)
}

/**
 * The caller a field's READ grant is judged for. The visitor of an app with no
 * `auth` block (the `guest` placeholder every request of such an app carries)
 * is a reader with no session, as she is everywhere else: she holds a field
 * open to `all`, never one kept to `authenticated` or to a list of roles, which
 * nobody can sign in to hold there. Every other caller is judged as she is.
 */
export const asFieldReader = (app: App, caller: PermissionCaller): PermissionCaller =>
  isNoAuthVisitor(caller.role ?? '', app) ? { ...caller, role: SIGNED_OUT_VISITOR_ROLE } : caller

/**
 * The ordinary field rules, without the write-only refusal: steps 1–5 of
 * {@link isFieldReadableByCaller}. Asked where the question is "could this
 * caller read the field were it not write-only" — who is told whether a
 * write-only value is set (`_writeOnly`), and who may write a field that has
 * no `write` audience of its own.
 */
export function isFieldReadableUnderFieldRules(
  app: App,
  tableName: string,
  caller: PermissionCaller,
  fieldName: string
): boolean {
  if (!isOwnFieldReadable(app, tableName, caller, fieldName)) return false
  // A formula is read only by a reader who may read every field it reads,
  // directly or through another formula: left out for any other reader
  // exactly as the field she may not read, on every door that asks here.
  const table = app.tables?.find((t) => t.name === tableName)
  return [...formulaInputsOf(table, fieldName)].every(
    (input) =>
      !isWriteOnlyField(app, tableName, input) && isOwnFieldReadable(app, tableName, caller, input)
  )
}

/**
 * Whether `caller` reads `fieldName` by its OWN rule, before what a formula
 * reads is judged: write-only refused, then steps 1–5 of
 * {@link isFieldReadableByCaller}. Asked only where a formula's own grant is
 * compared with what its inputs allow (the validate notice).
 */
export const isFieldReadableByOwnRule = (
  app: App,
  tableName: string,
  caller: PermissionCaller,
  fieldName: string
): boolean =>
  !isWriteOnlyField(app, tableName, fieldName) &&
  isOwnFieldReadable(app, tableName, asFieldReader(app, caller), fieldName)

/** Steps 1–5 of {@link isFieldReadableByCaller} for the field's own rule alone. */
function isOwnFieldReadable(
  app: App,
  tableName: string,
  caller: PermissionCaller,
  fieldName: string
): boolean {
  const userRole = caller.role ?? ''
  // Admin-equivalent roles (the app's resolved top role + built-in `admin`)
  // bypass every field-level read restriction — the canonical superuser
  // predicate. Without this, a field grant that names only a custom top role
  // (e.g. Partner's `auteur` read: ['engineer']) strips the field from the
  // built-in-admin engineer stand-in too, hiding it from the very role that
  // should see it. Mirrors the table-level `evaluateFieldPermissions` admin
  // override.
  if (isAdminEquivalent(userRole, app)) return true

  if (isOpenEngineColumn(app, tableName, fieldName)) return true

  const table = app.tables?.find((t) => t.name === tableName)

  // An explicit `permissions.fields` declaration replaces the default rules.
  if (table?.permissions?.fields) {
    const fieldPermission = table.permissions.fields.find((fp) => fp.field === fieldName)

    // No specific read permission for this field: inherits table permission.
    if (!fieldPermission?.read) return true

    return hasFieldReadPermission(fieldPermission.read, caller)
  }

  return !isFieldExcludedByDefaultRules(fieldName, userRole, table)
}

/**
 * Whether `caller` reads `fieldName` of `tableName` only because it is a link
 * to many records that says `narrowToReadable`: the built-in viewer default
 * would hide it, and the opt-in lifts exactly that. The opt-in shows the
 * link's own records; a lookup, rollup or count read through the link is not
 * opted in with it, so the callers that judge such values ask this.
 */
export function isReadOnlyThroughNarrowing(
  app: App,
  tableName: string,
  caller: PermissionCaller,
  fieldName: string
): boolean {
  const role = asFieldReader(app, caller).role ?? ''
  if (role !== 'viewer' || isAdminEquivalent(role, app)) return false
  const table = app.tables?.find((t) => t.name === tableName)
  if (table === undefined || table.permissions?.fields !== undefined) return false
  const field = table.fields.find((f) => f.name === fieldName)
  return (
    field !== undefined &&
    isNarrowedToManyLink(field) &&
    shouldExcludeForViewer(fieldName, field.type)
  )
}

/**
 * Whether `tableName` declares field rules (`permissions.fields`), which then
 * replace the built-in role defaults ({@link isFieldReadableByCaller} step 3).
 */
export const declaresFieldRules = (app: App, tableName: string): boolean =>
  app.tables?.find((t) => t.name === tableName)?.permissions?.fields !== undefined

/** Whether `tableName`'s `permissions.fields` carries an entry of its own for `fieldName`. */
export const declaresFieldRuleFor = (app: App, tableName: string, fieldName: string): boolean =>
  (app.tables?.find((t) => t.name === tableName)?.permissions?.fields ?? []).some(
    (entry) => entry.field === fieldName
  )

/**
 * Filter fields from a record based on user's read permissions
 *
 * This implements Better Auth layer field read filtering.
 * Returns a record with only fields the user has permission to read.
 *
 * @param params - Configuration object
 * @param params.app - Application configuration
 * @param params.tableName - Name of the table
 * @param params.caller - The caller: role and group memberships
 * @param params.record - Record object to filter
 * @param params.includeWriteOnly - Keep write-only values the caller could
 *   otherwise read: set ONLY for an automation run nobody started, the one
 *   reader a write-only value is meant for
 * @returns Record with only readable fields
 */
export function filterReadableFields<T extends Record<string, unknown>>(
  params: Readonly<{
    app: App
    tableName: string
    caller: PermissionCaller
    record: T
    includeWriteOnly?: boolean | undefined
    /** Read `mask` data-protection values whole: an automation, acting for the app. */
    revealProtected?: boolean | undefined
  }>
): Readonly<Record<string, unknown>> {
  const { app, tableName, caller, record } = params
  const readable =
    params.includeWriteOnly === true ? isFieldReadableUnderFieldRules : isFieldReadableByCaller

  // One predicate per field, in step with the query-side validators: a field the
  // response strips must not remain queryable, and one it returns must.
  const kept = Object.keys(record).reduce<Record<string, unknown>>((acc, fieldName) => {
    // The engine's hidden columns are no field for any reader, an automation nobody started included.
    const hidden = isHiddenColumnOf(app, tableName, fieldName)
    if (hidden || !readable(app, tableName, caller, fieldName)) {
      return acc // Omit the field from the response
    }
    return { ...acc, [fieldName]: record[fieldName] }
  }, {})
  return params.revealProtected === true ? kept : maskedForCallers(app, tableName, [caller], kept)
}

/**
 * Whether the caller reads a field of `tableName` whole: she may read it and
 * reads it unmasked. The masked set is computed once, so the predicate may be
 * asked of every field of a row.
 */
export const unmaskedFieldReader = (
  app: App,
  tableName: string,
  caller: PermissionCaller
): ((fieldName: string) => boolean) => {
  const masked = maskedFieldNamesFor(app, tableName, [caller])
  return (fieldName) =>
    !masked.has(fieldName) && isFieldReadableByCaller(app, tableName, caller, fieldName)
}

/** The fields of `tableName` the callers read masked: none of them is revealed the value. */
export function maskedFieldNamesFor(
  app: App,
  tableName: string,
  callers: readonly PermissionCaller[]
): ReadonlySet<string> {
  const table = app.tables?.find((candidate) => candidate.name === tableName)
  if (!declaresMaskRules(table)) return new Set()
  return maskedFieldsFor(table, maskReaderOf(app, callers))
}

/**
 * An update's fields, less each masked field whose sent value is the masked
 * text the callers read of the stored value: sending a record back as read
 * keeps the stored number.
 */
export function withoutMaskedEchoesFor(
  scope: Readonly<{ app: App; tableName: string; callers: readonly PermissionCaller[] }>,
  change: Readonly<Record<string, unknown>>,
  stored: Readonly<Record<string, unknown>> | undefined
): Readonly<Record<string, unknown>> {
  const { app, tableName, callers } = scope
  const table = app.tables?.find((candidate) => candidate.name === tableName)
  if (!declaresMaskRules(table)) return change
  return withoutMaskedEchoes(table, change, stored, maskReaderOf(app, callers))
}

/**
 * An update's `fields` as its writer sends them, less each masked field sent
 * back as she reads it ({@link withoutMaskedEchoesFor}). A write no person
 * made (no `userRole`) sends what it read, which an automation reads unmasked.
 */
export function withoutWriterMaskedEchoes(
  write: Readonly<{
    app: App
    tableName: string
    fields: Readonly<Record<string, unknown>>
    userRole?: string | undefined
    userGroups?: readonly string[] | undefined
  }>,
  stored: Readonly<Record<string, unknown>> | undefined
): Readonly<Record<string, unknown>> {
  if (write.userRole === undefined) return write.fields
  const callers = [{ role: write.userRole, groups: write.userGroups ?? [] }]
  return withoutMaskedEchoesFor(
    { app: write.app, tableName: write.tableName, callers },
    write.fields,
    stored
  )
}

/**
 * The masked fields of an update its writer sent back edited from their masked
 * text ({@link maskedEditsOf}); none for a write no person made.
 */
export function writerMaskedEdits(
  write: Readonly<{
    app: App
    tableName: string
    fields: Readonly<Record<string, unknown>>
    userRole?: string | undefined
    userGroups?: readonly string[] | undefined
  }>,
  stored: Readonly<Record<string, unknown>> | undefined
): readonly BlockedValue[] {
  if (write.userRole === undefined) return []
  const table = write.app.tables?.find((candidate) => candidate.name === write.tableName)
  const callers = [{ role: write.userRole, groups: write.userGroups ?? [] }]
  return maskedEditsOf(table, write.fields, stored, maskReaderOf(write.app, callers))
}

/** Who reads a masked value, as the data-protection rules judge her. */
const maskReaderOf = (app: App, callers: readonly PermissionCaller[]): MaskReader => ({
  isAdmin: callers.some(
    (caller) =>
      caller.adminEquivalent === true ||
      (caller.role !== undefined && isAdminEquivalent(caller.role, app))
  ),
  roles: callers.flatMap((caller) => [
    ...(caller.role === undefined ? [] : [caller.role]),
    ...(caller.groups ?? []).map(toGroupReference),
  ]),
})

/**
 * The `mask` data-protection rules of `tableName` applied to what the callers
 * read: a field is shown whole when one of them is an administrator or holds
 * a role (or group) its rule's `revealTo` lists, and masked otherwise.
 */
export function maskedForCallers(
  app: App,
  tableName: string,
  callers: readonly PermissionCaller[],
  record: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> {
  const table = app.tables?.find((candidate) => candidate.name === tableName)
  if (!declaresMaskRules(table)) return record
  return maskRecordFields(table, record, maskReaderOf(app, callers))
}

/**
 * {@link filterReadableFields} for a reader who reads a row under several
 * roles — her own, and each one a grant gives her on that row: every field any
 * of them may read. One caller is {@link filterReadableFields} itself.
 */
export function filterFieldsReadableByAny<T extends Record<string, unknown>>(
  params: Readonly<{
    app: App
    tableName: string
    callers: readonly PermissionCaller[]
    record: T
    includeWriteOnly?: boolean | undefined
    revealProtected?: boolean | undefined
  }>
): Readonly<Record<string, unknown>> {
  const { callers, revealProtected, ...rest } = params
  const readable = callers.reduce<Readonly<Record<string, unknown>>>(
    (merged, caller) => ({
      ...merged,
      ...filterReadableFields({ ...rest, caller, revealProtected: true }),
    }),
    {}
  )
  return revealProtected === true
    ? readable
    : maskedForCallers(rest.app, rest.tableName, callers, readable)
}

/**
 * The `_writeOnly` presence block for one stored row: each write-only field
 * of `tableName` the caller could read under the ordinary field rules, mapped
 * to whether a value is stored (`null`, `undefined` and `''` are "not set").
 * `undefined` when there is no such field, so a reply never carries an empty
 * block. It answers set or not set, never the value.
 */
export function writeOnlyPresence(
  params: Readonly<{
    app: App
    tableName: string
    caller: PermissionCaller
    record: Readonly<Record<string, unknown>>
  }>
): Readonly<Record<string, boolean>> | undefined {
  const { app, tableName, caller, record } = params
  const reader = asFieldReader(app, caller)
  const names = writeOnlyFieldNames(app, tableName).filter((name) =>
    isFieldReadableUnderFieldRules(app, tableName, reader, name)
  )
  if (names.length === 0) return undefined
  return Object.fromEntries(names.map((name) => [name, isStoredValue(record[name])]))
}

/**
 * The `_writeOnly` block a records-API answer carries beside `fields`, as a
 * spread: `{ _writeOnly: { <field>: true | false } }` for the write-only fields
 * the caller could read under the ordinary field rules, judged on the STORED
 * row (the value itself never reaches the answer). Empty when the table has no
 * such field, or when no caller is named — a write answered as stored.
 */
export const writeOnlyBlock = (input: {
  readonly app?: App | undefined
  readonly tableName: string
  readonly userRole?: string | undefined
  readonly userGroups?: readonly string[] | undefined
  readonly record: Readonly<Record<string, unknown>>
}): { readonly _writeOnly?: Readonly<Record<string, boolean>> } => {
  const { app, tableName, userRole, record } = input
  if (app === undefined || userRole === undefined || userRole === '') return {}
  const caller = { role: userRole, groups: input.userGroups ?? [] }
  const presence = writeOnlyPresence({ app, tableName, caller, record })
  return presence === undefined ? {} : { _writeOnly: presence }
}

const isValueMap = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Project a logged change set down to the fields the caller may read.
 *
 * A change set comes in two shapes: value maps keyed by side
 * (`{ before: {...}, after: {...} }`) and a per-field diff
 * (`{ status: { old, new } }`). Both are handled by the same two passes: a
 * top-level key that is a field the caller may not read is dropped, and every
 * value map left keeps only readable fields. Keys that name no field pass, as
 * {@link isFieldReadableByCaller} lets an unknown name through. Anything that
 * is not a value map (`null` for a delete) is returned as it came.
 *
 * A write-only field is stored in the history as {@link WRITE_ONLY_MASK} (or
 * `''` when unset), never as its value, so it stays named for a caller who
 * could read it under the ordinary field rules — and only in that masked form.
 */
export function filterReadableChanges(
  params: Readonly<{
    app: App
    tableName: string
    caller: PermissionCaller
    changes: unknown
  }>
): unknown {
  const { caller, ...rest } = params
  return filterChangesReadableByAny({ ...rest, callers: [caller] })
}

/**
 * {@link filterReadableChanges} for a reader who reads the changed row under
 * several roles — her own, and each one a grant gives her on that row
 * (`callersOfRow`): every field any of them may read, on every side of the
 * change, as {@link filterFieldsReadableByAny} shows the row itself.
 */
export function filterChangesReadableByAny(
  params: Readonly<{
    app: App
    tableName: string
    callers: readonly PermissionCaller[]
    changes: unknown
  }>
): unknown {
  const { app, tableName, callers, changes } = params
  if (!isValueMap(changes)) return changes
  const keepsMasked = (name: string, value: unknown): boolean =>
    (value === WRITE_ONLY_MASK || value === '') &&
    isWriteOnlyField(app, tableName, name) &&
    callers.some((caller) => isFieldReadableUnderFieldRules(app, tableName, caller, name))
  const readable = (record: Readonly<Record<string, unknown>>) => ({
    ...filterFieldsReadableByAny({ app, tableName, callers, record }),
    ...Object.fromEntries(
      Object.entries(record).filter(([name, value]) => keepsMasked(name, value))
    ),
  })
  return Object.fromEntries(
    Object.entries(readable(changes)).map(([key, value]) => [
      key,
      isValueMap(value) ? readable(value) : value,
    ])
  )
}

/**
 * Check if user's role has read permission.
 *
 * No admin override here: `isFieldReadableByCaller` already short-circuits on
 * `isAdminEquivalent` above, which is broader than the built-in `admin` role.
 */
function hasFieldReadPermission(permission: TablePermission, caller: PermissionCaller): boolean {
  return permits(
    evaluatePermission(permission, caller, {
      whenUndeclared: DENY_WHEN_UNDECLARED,
      adminOverride: 'no-admin-override',
    })
  )
}

/** The role list a field's `permissions.fields` entry declares as its `read`, if it is one. */
const declaredReadList = (
  app: App,
  tableName: string,
  fieldName: string
): readonly string[] | undefined => {
  const table = app.tables?.find((candidate) => candidate.name === tableName)
  const read = table?.permissions?.fields?.find((entry) => entry.field === fieldName)?.read
  return Array.isArray(read) ? (read as readonly string[]) : undefined
}

/**
 * Whether NO role and no group of the app may read `fieldName` on `tableName`
 * — a judgement on the declaration alone, with no caller.
 *
 * A `writeOnly` field always qualifies. Otherwise a field qualifies when its
 * `permissions.fields` entry has a `read` that is a role list naming no role
 * the app defines (a built-in role, an engine role or one of `auth.roles`) and
 * no declared group. `'all'`, `'authenticated'`, a missing entry and any list
 * naming a defined role or group keep the field —
 * an admin-only field included. The records API's admin bypass is deliberately
 * not counted: counted, no field would ever qualify.
 *
 * A formula qualifies when a field it reads does, directly or through another
 * formula.
 *
 * Used where a value leaves the app without a caller to judge it against, so a
 * field nobody may read never does: a webhook payload, its previous values and
 * changed fields, and a test send's sample.
 */
export const isFieldReadByNoOne = (app: App, tableName: string, fieldName: string): boolean =>
  isOwnFieldReadByNoOne(app, tableName, fieldName) ||
  [...formulaInputsOf(tableOf(app, tableName), fieldName)].some((input) =>
    isOwnFieldReadByNoOne(app, tableName, input)
  )

/** The table of `app` named `tableName`, if declared. */
const tableOf = (app: App, tableName: string) =>
  app.tables?.find((candidate) => candidate.name === tableName)

/** {@link isFieldReadByNoOne} on the field's own rule, before what a formula reads. */
const isOwnFieldReadByNoOne = (app: App, tableName: string, fieldName: string): boolean => {
  // The engine's hidden columns are no field: never carried in a payload as one.
  if (isHiddenColumnOf(app, tableName, fieldName)) return true
  if (isWriteOnlyField(app, tableName, fieldName)) return true
  const read = declaredReadList(app, tableName, fieldName)
  if (read === undefined) return false
  const roles = assignableRoleNames(app)
  const groups = new Set((app.auth?.groups ?? []).map((group) => group.name))
  return !read.some((entry: string) =>
    isGroupReference(entry)
      ? groups.has(stripGroupPrefix(entry))
      : roles.has(entry) || (servesOrganizations(app) && isOrganizationReference(entry))
  )
}

/** `record` without the fields of `tableName` no role or group may read. */
export const withoutFieldsReadByNoOne = (
  app: App,
  tableName: string,
  record: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> =>
  Object.fromEntries(
    Object.entries(record).filter(([name]) => !isFieldReadByNoOne(app, tableName, name))
  )

/**
 * Whether `fieldName` on `tableName` is kept for admins alone — a judgement on
 * the declaration, with no caller.
 *
 * A field qualifies when its `permissions.fields` entry has a `read` role list
 * every entry of which is admin-equivalent (the built-in `admin` or a role equal
 * to the app's top role, see `isAdminEquivalent`) and none of which is a
 * `group:` reference; `read: []` qualifies too. No entry, an entry without
 * `read`, `'all'`, `'authenticated'`, and any list naming a role below the admin
 * tier or a group do not. An engine column never does unless the table declares
 * a field under its name with a `read` rule of its own, which then decides as
 * for any field (the column carries the root author value too, so it goes with it).
 *
 * A formula qualifies when a field it reads does, directly or through another
 * formula.
 *
 * Used where a row leaves for an audience that is not one caller: the data a
 * record trigger hands its run, which every step may forward and run history
 * stores.
 */
export const isFieldAdminOnly = (app: App, tableName: string, fieldName: string): boolean =>
  isOwnFieldAdminOnly(app, tableName, fieldName) ||
  [...formulaInputsOf(tableOf(app, tableName), fieldName)].some((input) =>
    isOwnFieldAdminOnly(app, tableName, input)
  )

/** {@link isFieldAdminOnly} on the field's own rule, before what a formula reads. */
const isOwnFieldAdminOnly = (app: App, tableName: string, fieldName: string): boolean => {
  // The engine's hidden columns are no field: never carried in an automation's record.
  if (isHiddenColumnOf(app, tableName, fieldName)) return true
  // The engine-name rule every read follows: an engine column stays unless the
  // table gives a field under its name a read rule of its own (a rule names a
  // declared field only, `table-permission-fields-validation.ts`).
  if (isOpenEngineColumn(app, tableName, fieldName)) return false
  // A write-only field is narrower still: kept from the admin too, so never
  // carried where admin-only fields are not.
  if (isWriteOnlyField(app, tableName, fieldName)) return true
  const read = declaredReadList(app, tableName, fieldName)
  if (read === undefined) return false
  return read.every((entry: string) => !isGroupReference(entry) && isAdminEquivalent(entry, app))
}

/** `record` without the fields of `tableName` kept for admins alone. */
export const withoutAdminOnlyFields = (
  app: App,
  tableName: string,
  record: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> =>
  Object.fromEntries(
    Object.entries(record).filter(([name]) => !isFieldAdminOnly(app, tableName, name))
  )
