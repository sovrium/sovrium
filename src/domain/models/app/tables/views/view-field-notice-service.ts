/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The views whose filter or sort reads a field some of their readers may not
 * read (notice V1), found from the schema alone.
 *
 * A view's filter and sort are the author's fixed condition, compared the same
 * way for every reader: they decide which rows a reader sees and in what
 * order, never show her the field. The config loads; `sovrium validate` says
 * so, so the author knows the rows and their order follow a field those
 * readers do not see.
 *
 * Readers asked: those the formula notices ask ({@link noticeReadersOf}), each
 * as the view admits her: by its own `permissions` when it declares them,
 * else by its table's read.
 */

import {
  DENY_WHEN_UNDECLARED,
  evaluatePermission,
  permits,
  toPermissionValue,
} from '@/domain/models/app/auth/permission-evaluation'
import { isFieldReadableByCaller } from '@/domain/models/app/tables/field-read-filter-service'
import { noticeReadersOf } from '@/domain/models/app/tables/formula-grant-notice-service'
import {
  mayReadRelatedTable,
  type RelatedReader,
} from '@/domain/models/app/tables/related-field-read-service'
import { fieldsNamedIn } from '@/domain/models/app/tables/write-only-validation'
import type { App, Table } from '@/domain/models/app'

type TableView = NonNullable<Table['views']>[number]

/** Does `view` admit `reader`: its own grant when it declares one, else its table's read? */
const viewAdmits = (app: App, table: Table, view: TableView, reader: RelatedReader): boolean => {
  const permissions = view.permissions as unknown
  if (permissions === undefined || permissions === null) {
    return mayReadRelatedTable(app, reader, table.name)
  }
  if (typeof permissions === 'object' && 'public' in permissions) {
    return (permissions as { readonly public?: unknown }).public === true
  }
  return permits(
    evaluatePermission(
      toPermissionValue((permissions as { readonly read?: unknown }).read),
      reader.signedOut ? undefined : { role: reader.role, groups: reader.groups ?? [] },
      { whenUndeclared: DENY_WHEN_UNDECLARED, adminOverride: 'admin-outranks-role-list' }
    )
  )
}

const quoted = (names: readonly string[]): string => names.map((name) => `"${name}"`).join(', ')

/** `visitors`, `role "x"` or `roles "x", "y"`, joined by `and`, as the formula notices write it. */
export const whoOf = (readers: readonly RelatedReader[]): string => {
  const roles = readers.filter((reader) => !reader.signedOut).map((reader) => reader.role)
  return [
    ...(readers.some((reader) => reader.signedOut) ? ['visitors'] : []),
    ...(roles.length === 0 ? [] : [`${roles.length === 1 ? 'role' : 'roles'} ${quoted(roles)}`]),
  ].join(' and ')
}

/** The fields a view filters on, then the fields it sorts by, each once, with the verb. */
const comparedFields = (view: TableView): readonly (readonly [string, string])[] => [
  ...[...new Set(fieldsNamedIn(view.filters))].map((field) => ['filters on', field] as const),
  ...[...new Set((view.sorts ?? []).map((sort) => sort.field))].map(
    (field) => ['sorts by', field] as const
  ),
]

/**
 * One notice per view, verb and field: each field a view filters on or sorts
 * by that a reader the view admits may not read. Tables and views in
 * declaration order, filters before sorts. Empty for an app without `auth`.
 */
export const viewHiddenFieldNotices = (app: App): readonly string[] => {
  const readers = noticeReadersOf(app)
  return (app.tables ?? []).flatMap((table) =>
    (table.views ?? []).flatMap((view) => {
      const admitted = readers.filter((reader) => viewAdmits(app, table, view, reader))
      return comparedFields(view).flatMap(([verb, field]) => {
        const blind = admitted.filter(
          (reader) =>
            !isFieldReadableByCaller(
              app,
              table.name,
              { role: reader.role, groups: reader.groups ?? [] },
              field
            )
        )
        return blind.length === 0
          ? []
          : [
              `View '${String(view.id)}' of table '${table.name}' ${verb} '${field}', which ${whoOf(blind)} may not read: the rows it shows them, and their order, follow that field.`,
            ]
      })
    })
  )
}
