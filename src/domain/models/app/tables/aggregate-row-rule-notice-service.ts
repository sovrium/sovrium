/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rollups and counts that read past a row-level read rule, found from the
 * schema alone.
 *
 * A `rollup` or a `count` aggregates every record its link reaches, including
 * the records the related table's row-level `read` rule hides from the person
 * reading it: unlike a lookup, it does not answer to that rule. Whoever may
 * read the field therefore reads a total, or a number, taken over records she
 * may not list. This service names each such field, so `sovrium validate` can
 * say so before an author ships it.
 *
 * Readers asked: the visitor who is not signed in, and the built-in and custom
 * roles less the admin-equivalent ones (they read every row anyway). A field
 * no such reader may read, or whose related table none of them may read, is
 * not named.
 */

import { judgedRoles } from './lookup-empty-read-service'
import { relatedValueLinksOf, relatedValuesRefusedTo, type LookupLink } from './lookup-link-service'
import {
  mayReadRelatedField,
  mayReadRelatedTable,
  type RelatedReader,
} from './related-field-read-service'
import type { App } from '@/domain/models/app'

/** The visitor who is not signed in, as the records API asks for her. */
const VISITOR: RelatedReader = { role: '', signedOut: true }

/** The field types that aggregate the linked records rather than copy one value. */
const AGGREGATE_TYPES: Readonly<Record<string, string>> = { rollup: 'Rollup', count: 'Count' }

const noticeFor = (kind: string, tableName: string, link: LookupLink): string => {
  const related = link.relatedTable.name
  return `${kind} "${link.lookup}" on table "${tableName}" reads every record of table "${related}" it links to, including the records the row-level read rule of "${related}" hides from a reader: everyone who may read "${link.lookup}" reads the value over all of them.`
}

/**
 * One notice per `rollup` or `count` whose link targets a table declaring a
 * row-level `read` rule, when some reader other than an administrator may read
 * both the field and that table. Tables and fields in declaration order.
 * Empty for an app without `auth`.
 */
export const aggregateRowRuleNotices = (app: App): readonly string[] => {
  if (app.auth === undefined) return []
  const readers: readonly RelatedReader[] = [
    VISITOR,
    ...judgedRoles(app).map((role) => ({ role, signedOut: false })),
  ]
  return (app.tables ?? []).flatMap((table) => {
    const kinds = new Map(
      table.fields.flatMap((field) => {
        const kind = AGGREGATE_TYPES[field.type]
        return kind === undefined ? [] : [[field.name, kind] as const]
      })
    )
    if (kinds.size === 0) return []
    const ruled = relatedValueLinksOf(app, table.name).filter(
      (link) =>
        kinds.has(link.lookup) && link.relatedTable.rowLevelPermissions?.read?.when !== undefined
    )
    if (ruled.length === 0) return []
    const refusedTo = readers.map(
      (reader) => [reader, relatedValuesRefusedTo(app, table.name, reader)] as const
    )
    return ruled.flatMap((link) => {
      const readPast = refusedTo.some(
        ([reader, refused]) =>
          !refused.has(link.lookup) &&
          mayReadRelatedField(app, reader, table.name, link.lookup) &&
          mayReadRelatedTable(app, reader, link.relatedTable.name)
      )
      return readPast ? [noticeFor(kinds.get(link.lookup) ?? 'Rollup', table.name, link)] : []
    })
  })
}
