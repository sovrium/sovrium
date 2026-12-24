/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Authorship-field name resolution (pure domain).
 *
 * `created-by` / `updated-by`-typed table fields can carry ANY column name
 * (the literal `created_by` / `updated_by`, or a custom name like `author`).
 * They are generated `TEXT NOT NULL` when auth is configured, so a write that
 * leaves them unpopulated violates the NOT-NULL constraint.
 *
 * The infrastructure authorship injection only fills the LITERAL `created_by`
 * / `updated_by` columns (it discovers them by name via DB introspection and
 * has no access to the app schema's field-TYPE information). These helpers run
 * in the application layer — where the table schema IS available — to compute
 * the BY-NAME overrides for custom-named authorship fields, which the caller
 * folds into the record payload before the bound-table write.
 *
 * Pure-domain: no DB, no Effect. Operates on the minimal structural shape of a
 * table's fields so it can be shared by the forms and automations use-cases
 * without importing a feature-model type into a shared service.
 */

import { findTableByName } from './table-lookup-service'

/** Minimal structural shape of a table field needed for authorship resolution. */
interface AuthorshipFieldShape {
  readonly name: string
  readonly type: string
}

/** Minimal structural shape of a table needed for authorship resolution. */
interface AuthorshipTableShape {
  readonly id?: number | string | undefined
  readonly name: string
  readonly fields: ReadonlyArray<AuthorshipFieldShape>
}

/**
 * Names of the `created-by`-typed fields declared on the named table. Includes
 * the literal `created_by` as well as any custom-named field (e.g. `author`).
 */
export const createdByFieldNames = (
  tables: ReadonlyArray<AuthorshipTableShape> | undefined,
  tableName: string
): readonly string[] =>
  (findTableByName(tables, tableName)?.fields ?? [])
    .filter((field) => field.type === 'created-by')
    .map((field) => field.name)

/**
 * Names of the `updated-by`-typed fields declared on the named table.
 */
export const updatedByFieldNames = (
  tables: ReadonlyArray<AuthorshipTableShape> | undefined,
  tableName: string
): readonly string[] =>
  (findTableByName(tables, tableName)?.fields ?? [])
    .filter((field) => field.type === 'updated-by')
    .map((field) => field.name)

/**
 * Names of the `deleted-by`-typed fields declared on the named table.
 *
 * Completes the trio for consumers that must reason about the WHOLE authorship
 * surface rather than the write path alone — GDPR Art. 17 erasure being the
 * case that forced it. Erasure matched authorship by the LITERAL column names,
 * so a table declaring `{ name: 'author', type: 'created-by' }` had zero rows
 * deleted while reporting success.
 */
export const deletedByFieldNames = (
  tables: ReadonlyArray<AuthorshipTableShape> | undefined,
  tableName: string
): readonly string[] =>
  (findTableByName(tables, tableName)?.fields ?? [])
    .filter((field) => field.type === 'deleted-by')
    .map((field) => field.name)

/**
 * Build the override map that stamps `actorId` into every `created-by`-typed
 * field of the named table (on create, both created-by and updated-by fields
 * are stamped — authorship starts as "created and last-modified by the same
 * actor"). Returns `{}` when the table is unknown or declares no authorship
 * fields, so the caller can spread it unconditionally.
 */
export const buildCreateAuthorshipOverrides = (
  tables: ReadonlyArray<AuthorshipTableShape> | undefined,
  tableName: string,
  actorId: string
): Readonly<Record<string, string>> => {
  const names = [
    ...createdByFieldNames(tables, tableName),
    ...updatedByFieldNames(tables, tableName),
  ]
  return Object.fromEntries(names.map((name) => [name, actorId]))
}

/**
 * Build the override map that stamps `actorId` into every `updated-by`-typed
 * field of the named table on UPDATE. Created-by fields are NEVER touched on
 * update — only the last-writer is re-stamped.
 */
export const buildUpdateAuthorshipOverrides = (
  tables: ReadonlyArray<AuthorshipTableShape> | undefined,
  tableName: string,
  actorId: string
): Readonly<Record<string, string>> => {
  const names = updatedByFieldNames(tables, tableName)
  return Object.fromEntries(names.map((name) => [name, actorId]))
}

/** The one field `default` the server resolves itself rather than storing as written. */
const CURRENT_USER_DEFAULT = '$currentUser'

/**
 * True for a field `default` the server fills on create (`$currentUser`), which
 * no control can hold as a value. Any other text — even one starting with `$`,
 * such as "$5 plan" — is a plain default stored as written.
 */
export const isServerResolvedDefault = (value: unknown): boolean => value === CURRENT_USER_DEFAULT

/**
 * The `user` fields of the named table that default to the signed-in person
 * (`default: $currentUser`), filled with `actorId` where a new record leaves
 * them empty. Unlike a `created-by` stamp this is a DEFAULT: a value the
 * caller supplies wins, and the field stays editable afterwards.
 */
export const buildCurrentUserDefaults = (
  tables: ReadonlyArray<AuthorshipTableShape> | undefined,
  tableName: string,
  actorId: string,
  fields: Readonly<Record<string, unknown>>
): Readonly<Record<string, string>> => {
  const names = (findTableByName(tables, tableName)?.fields ?? [])
    .filter(
      (field) =>
        field.type === 'user' &&
        isServerResolvedDefault((field as { readonly default?: unknown }).default)
    )
    .map((field) => field.name)
    .filter((name) => fields[name] === undefined || fields[name] === null || fields[name] === '')
  return Object.fromEntries(names.map((name) => [name, actorId]))
}

/** The intrinsic authorship columns, written by the engine alone. */
const INTRINSIC_AUTHORSHIP_PERSON_COLUMNS = ['created_by', 'updated_by', 'deleted_by'] as const

/**
 * A change without any author value: every `created-by`, `updated-by` and
 * `deleted-by` field of the table, and the intrinsic columns of the same names,
 * are left out. No change through a route writes who made, changed or deleted a
 * record; the engine stamps `updated-by` itself.
 */
export const withoutAuthorshipPersonWrites = (
  tables: ReadonlyArray<AuthorshipTableShape> | undefined,
  tableName: string,
  fields: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const authored = new Set<string>([
    ...INTRINSIC_AUTHORSHIP_PERSON_COLUMNS,
    ...createdByFieldNames(tables, tableName),
    ...updatedByFieldNames(tables, tableName),
    ...deletedByFieldNames(tables, tableName),
  ])
  return Object.fromEntries(Object.entries(fields).filter(([name]) => !authored.has(name)))
}
