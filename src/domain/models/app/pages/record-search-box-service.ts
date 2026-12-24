/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { tableLabelsFor } from '@/domain/models/app/auth/readable-name-service'
import {
  judgeTableReadGrant,
  judgeVisitorTableReadGrant,
  type ReadGrantTable,
} from '@/domain/models/app/auth/table-read-grant-service'
import { effectiveRolesOnTable } from '@/domain/models/app/tables/caller-record-gate-service'
import type { App } from '@/domain/models/app'
import type { Table } from '@/domain/models/app/tables'

/**
 * The groups a `search-input` declaring `scope: records` may draw for one
 * reader: the tables its `tables` names that she may read, in that order,
 * each with its plural label in the page's language.
 *
 * A table she may not read is left out here, so neither its name nor its
 * label reaches the page she is sent. The search endpoint answers her only
 * for the tables she may read anyway; this keeps the page from naming the
 * others.
 */

/** One group the box may draw: the table, by name, and its heading. */
export interface RecordSearchBoxGroup {
  readonly table: string
  readonly label: string
}

/**
 * Who asks: a signed-in reader's role, groups and access-assignment roles, or
 * a visitor not signed in, with the table passwords she typed on the site.
 */
export interface RecordSearchReader {
  readonly signedIn?:
    | {
        readonly role: string
        readonly groups: readonly string[]
        readonly accessRoles?: readonly string[] | undefined
      }
    | undefined
  readonly unlockedReadPasswords?: ReadonlySet<string> | undefined
}

/**
 * Whether the records search answers `table` for `reader`: THE one predicate
 * the grouped search endpoint and the page that draws its box both ask, so the
 * box never lists a table the endpoint refuses, nor leaves out one it answers.
 * A visitor reads a table open to everyone or one whose password she typed; a
 * signed-in reader, by her role, her groups and, on a table with row-level
 * rules, her access assignments.
 */
export const recordSearchTableOpen = (
  app: Pick<App, 'auth' | 'tables'>,
  table: Table,
  reader: RecordSearchReader
): boolean => {
  if (table.source !== undefined) return false
  const { signedIn } = reader
  if (signedIn === undefined) {
    return judgeVisitorTableReadGrant(table, reader.unlockedReadPasswords, app)._tag === 'Allowed'
  }
  const caller = { effectiveRoles: effectiveRolesOnTable(table, signedIn), signedOut: false }
  return judgeTableReadGrant(table as ReadGrantTable, caller, app)._tag === 'Allowed'
}

/** The names of `names` the records search answers for `reader`, in their order, once each. */
export const openRecordSearchTables = (
  app: Pick<App, 'auth' | 'tables'>,
  names: readonly string[],
  reader: RecordSearchReader
): readonly string[] =>
  [...new Set(names)].filter((name) => {
    const table = app.tables?.find((candidate) => candidate.name === name)
    return table !== undefined && recordSearchTableOpen(app, table, reader)
  })

/** The groups `names` draw, each headed by its table's plural label through `translate`. */
export const recordSearchBoxGroups = (
  tables: readonly Table[],
  names: readonly string[],
  translate: (text: string) => string
): readonly RecordSearchBoxGroup[] =>
  names.flatMap((name) => {
    const table = tables.find((candidate) => candidate.name === name)
    return table === undefined
      ? []
      : [{ table: name, label: tableLabelsFor(table, translate).labelPlural }]
  })
