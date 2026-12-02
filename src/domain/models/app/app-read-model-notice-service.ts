/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { paramNameOf, readModelLinkOf, tableOfApp } from './app-read-model-service'
import { isFieldReadableByCaller } from './tables/field-read-filter-service'
import { noticeReadersOf } from './tables/formula-grant-notice-service'
import { mayReadRelatedTable } from './tables/related-field-read-service'
import { whoOf } from './tables/views/view-field-notice-service'
import type { ReadModelQuery } from './read-models'
import type { RelatedReader } from './tables/related-field-read-service'
import type { App, Table } from '@/domain/models/app'

/**
 * The notices `sovrium validate` prints for read models whose author wrote a
 * condition on a field some of their readers may not read. Such a condition is
 * applied as written, as a view's filter is: the rows those readers get follow
 * a value they never see. One notice per read model, table and field; the
 * config still loads. A condition reading a param is not named here: a reader
 * who may not read its field is answered 404 instead, since she steers it.
 */

type Condition = NonNullable<ReadModelQuery['where']>[number]

/** The fields of `table` the author's own conditions read (never a param's). */
const authoredFields = (conditions: readonly Condition[] | undefined): readonly string[] => [
  ...new Set(
    (conditions ?? [])
      .filter((condition) => paramNameOf(condition.value) === undefined)
      .map((condition) => condition.field)
  ),
]

/** Each table a read model's conditions read, with the authored fields read there. */
const conditionedTables = (
  app: App,
  model: ReadModelQuery,
  base: Table
): readonly (readonly [Table, readonly string[]])[] => [
  [base, authoredFields(model.where)],
  ...(model.include ?? []).flatMap((include) => {
    const link = readModelLinkOf(app, base, include.field)
    return typeof link === 'string'
      ? []
      : [[link.relatedTable, authoredFields(include.where)] as const]
  }),
]

/** The readers of `table` who may not read `field`. */
const blindReaders = (
  app: App,
  readers: readonly RelatedReader[],
  table: Table,
  field: string
): readonly RelatedReader[] =>
  readers
    .filter((reader) => mayReadRelatedTable(app, reader, table.name))
    .filter(
      (reader) =>
        !isFieldReadableByCaller(
          app,
          table.name,
          { role: reader.role, groups: reader.groups ?? [] },
          field
        )
    )

/** One notice per read model, table and field some of its readers may not read. Pure. */
export const readModelHiddenFieldNotices = (app: App): readonly string[] => {
  const readers = noticeReadersOf(app)
  return (app.readModels ?? []).flatMap((model) => {
    if (model.kind !== 'query') return []
    const base = tableOfApp(app, model.table)
    if (base === undefined) return []
    const pairs = conditionedTables(app, model, base).flatMap(([table, fields]) =>
      fields.map((field) => [table, field] as const)
    )
    const unique = pairs.filter(
      ([table, field], index) =>
        pairs.findIndex(([other, name]) => other.name === table.name && name === field) === index
    )
    return unique.flatMap(([table, field]) => {
      const blind = blindReaders(app, readers, table, field)
      return blind.length === 0
        ? []
        : [
            `Read model '${model.name}' filters on '${field}' of table '${table.name}', which ${whoOf(blind)} may not read: the rows it answers them follow that field.`,
          ]
    })
  })
}
