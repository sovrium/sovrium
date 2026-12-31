/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Field-level WRITE permission, as one pure function.
 *
 * One rule: a value the caller may not read is never theirs to change. So:
 *
 * - a field whose `permissions.fields[].write` names an audience may be written
 *   only by a role in it — readable or not (a suggestion box: members write a
 *   note only admins read);
 * - a field with no such entry is writable exactly when the caller may READ it,
 *   by the records read's own predicate (field grants, `group:` entries and the
 *   built-in default rules included).
 *
 * An admin-equivalent role owns every field. Every door that writes a record
 * asks this question the same way — the records API, the MCP write tools, an
 * automation run someone started by hand, the record drawer's editable fields,
 * the AI chat's mutations and the permission map's `write` flags.
 *
 * Both are judged for the caller the field read grant sees: the visitor of an
 * app with no `auth` block is a caller with no session, so a `write` of
 * `authenticated` or a list of roles does not name her, and a field she may not
 * read is hers to write only where its `write` says `all`, on every road that
 * asks this question.
 *
 * The `write` audience is matched against the caller's ROLE and against the
 * roles she holds inside her organisation: a `group:` entry in a field's `write`
 * rule admits nobody. Only the read half takes her groups.
 */

import { isOrganizationReference } from '@/domain/models/app/auth/organizations-service'
import { hasPermission } from '@/domain/models/app/auth/permissions'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import { asFieldReader, isFieldReadableUnderFieldRules } from './field-read-filter-service'
import { writeOnlyFieldNames } from './write-only-field-service'
import type { App } from '@/domain/models/app'

/** Who is writing: the global role, and the groups the read half matches. */
export interface FieldWriter {
  readonly role: string
  readonly groups: readonly string[]
}

/** Whether a `write` audience names a role the writer holds inside her organisation. */
const namesHerOrganizationRole = (audience: unknown, writer: FieldWriter): boolean =>
  Array.isArray(audience) &&
  audience.some((entry) => isOrganizationReference(entry) && writer.groups.includes(entry))

/** The names in `fields` the writer may not write on `tableName` (empty when all are writable). */
export const forbiddenWriteFields = (
  app: App,
  tableName: string,
  writer: FieldWriter,
  fields: Readonly<Record<string, unknown>>
): readonly string[] => {
  const table = app.tables?.find((t) => t.name === tableName)
  if (table === undefined || isAdminEquivalent(writer.role, app)) return []
  const judged = asFieldReader(app, writer)
  return Object.keys(fields).filter((fieldName) => {
    const audience = table.permissions?.fields?.find((fp) => fp.field === fieldName)?.write
    if (audience !== undefined) {
      return (
        !hasPermission(audience, judged.role ?? '') && !namesHerOrganizationRole(audience, writer)
      )
    }
    return !isFieldReadableUnderFieldRules(app, tableName, judged, fieldName)
  })
}

/**
 * The fields of `tableName` the caller may read or write under the table's
 * field rules — what a form she may submit offers her where her records list
 * admits her no row. Every other field is one she may neither read nor write,
 * and so one the form never names to her.
 */
export const fieldsReadOrWritable = (
  app: App,
  tableName: string,
  caller: FieldWriter
): readonly string[] => {
  const table = app.tables?.find((t) => t.name === tableName)
  if (table === undefined) return []
  const reader = asFieldReader(app, caller)
  return table.fields
    .map((field) => field.name)
    .filter(
      (name) =>
        isFieldReadableUnderFieldRules(app, tableName, reader, name) ||
        forbiddenWriteFields(app, tableName, caller, { [name]: true }).length === 0
    )
}

/**
 * The write-only fields of `tableName` the reader may write: the records
 * write's own predicate ({@link forbiddenWriteFields}, the gate every write
 * door asks), so an edit form offers a set-or-replace control exactly where the
 * save would take its value. None for a reader the page names nobody for.
 */
export const writableWriteOnlyFields = (
  app: App,
  tableName: string,
  reader: FieldWriter | undefined
): readonly string[] => {
  if (reader === undefined) return []
  const writer = { role: reader.role, groups: reader.groups }
  return writeOnlyFieldNames(app, tableName).filter(
    (name) => forbiddenWriteFields(app, tableName, writer, { [name]: true }).length === 0
  )
}
