/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  roleWithNoSession,
  servesNoAuthVisitor,
} from '@/domain/models/app/auth/anonymous-grant-service'
import { fieldNamesMatch } from '@/domain/models/app/tables/field-name-matching'
import { isFieldReadableByCaller } from '@/domain/models/app/tables/field-read-filter-service'
import {
  forbiddenWriteFields,
  writableWriteOnlyFields,
} from '@/domain/models/app/tables/field-write-permission-service'
import type { App } from '@/domain/models/app'
import type { CallerReader } from '@/domain/models/app/tables/caller-record-gate-service'

/** The names an edit form's own `fields` give, as its author wrote them. */
const askedNamesOf = (component: object): readonly string[] => {
  const { fields } = component as { readonly fields?: readonly { readonly field?: unknown }[] }
  return (fields ?? []).flatMap(({ field }) => (typeof field === 'string' ? [field] : []))
}

/**
 * The fields an edit form offers its reader beside those her permission map
 * names, each drawn empty: the write-only fields she may set and, in an app with
 * no `auth` block, every field its author asks for in `fields` that she may
 * write and not read. The save's own write predicate decides both.
 */
export function unreadFieldsOffered(
  component: object,
  tableName: string,
  { app, reader }: { readonly app: App; readonly reader: CallerReader | undefined }
): readonly string[] {
  const writeOnly = writableWriteOnlyFields(app, tableName, reader)
  if (!servesNoAuthVisitor(app)) return writeOnly
  const writer = { role: reader?.role ?? roleWithNoSession(app), groups: reader?.groups ?? [] }
  const asked = askedNamesOf(component)
  const declared = app.tables?.find((table) => table.name === tableName)?.fields ?? []
  const offered = declared
    .map((field) => field.name)
    .filter((name) => asked.some((named) => fieldNamesMatch(name, named)))
    .filter((name) => !isFieldReadableByCaller(app, tableName, writer, name))
    .filter((name) => forbiddenWriteFields(app, tableName, writer, { [name]: true }).length === 0)
  return [...new Set([...writeOnly, ...offered])]
}

/** The fields an edit form was stamped to offer unread ({@link unreadFieldsOffered}). */
export const stampedWritableWriteOnly = (component: {
  readonly props?: unknown
}): ReadonlySet<string> => {
  const stamped = (component.props as { readonly _writableWriteOnly?: unknown } | undefined)
    ?._writableWriteOnly
  return new Set(Array.isArray(stamped) ? (stamped as readonly string[]) : [])
}
