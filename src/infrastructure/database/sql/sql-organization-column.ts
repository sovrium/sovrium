/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import {
  belongsToOrganizations,
  ORGANIZATION_COLUMN,
} from '@/domain/models/app/auth/organizations-service'
import type { App } from '@/domain/models/app'
import type { Table } from '@/domain/models/app/tables'

/**
 * The key marking, on a table, that each of its records belongs to one customer
 * organisation, so its relation carries {@link ORGANIZATION_COLUMN}. A symbol, so
 * it is no option of the app schema and never reaches a serialised config: only
 * the generators read it, and a table without it generates no such column.
 */
const HOLDS_ORGANIZATION: unique symbol = Symbol('sovrium.holdsOrganization')

type TableOfOrganizations = Table & { readonly [HOLDS_ORGANIZATION]?: true }

/** `tables` with every one whose records belong to an organisation marked. */
export const stampOrganizationColumn = (
  tables: readonly Table[],
  app: Readonly<Pick<App, 'auth'>>
): readonly Table[] =>
  tables.map((table) => {
    if (!belongsToOrganizations(app, table.name)) return table
    const stamped: TableOfOrganizations = { ...table, [HOLDS_ORGANIZATION]: true }
    return stamped
  })

const marked = new WeakMap<readonly Table[], readonly Table[]>()

/**
 * The same mark on an app's tables as a request reads them, from the database
 * `names` of those whose records belong to an organisation: what a computed
 * column rebuilt for one statement reads its links by, as its view does.
 */
export const markOrganizationTables = (
  tables: readonly Table[],
  names: ReadonlySet<string>
): readonly Table[] => {
  const known = marked.get(tables)
  if (known !== undefined) return known
  const read = tables.map((table): Table => {
    const held: TableOfOrganizations = { ...table, [HOLDS_ORGANIZATION]: true }
    return names.has(sanitizeTableName(table.name)) ? held : table
  })
  marked.set(tables, read)
  return read
}

/** Whether the relation of `table` carries the organisation each record belongs to. */
export const holdsOrganizationColumn = (table: Table): boolean =>
  (table as TableOfOrganizations)[HOLDS_ORGANIZATION] === true

/**
 * Whether a `created-by` column of `table` always holds somebody. A record of
 * an organisation, and one the law keeps, outlive the account of who filed them,
 * so there it may be empty; elsewhere it goes with her, in an app with accounts at all.
 */
export const alwaysNamesItsAuthor = (table: Table, hasAuthConfig: boolean = true): boolean =>
  hasAuthConfig && !holdsOrganizationColumn(table) && table.legalKeep === undefined

/**
 * The column's definition; none for any other table. It takes no value on its
 * own and refuses none: a record written before the app served organisations
 * belongs to nobody until someone says whose it is.
 */
export const generateOrganizationColumn = (table: Table): readonly string[] =>
  holdsOrganizationColumn(table) ? [`${ORGANIZATION_COLUMN} TEXT`] : []

/**
 * What the stored schema says of a table whose records belong to organisations.
 * `auth.organizations` sits outside the tables, which are all the checksum
 * reads: without this key, declaring it, or sharing one table more, would leave
 * the checksum as it was and the tables unmigrated.
 */
export const ORGANIZATION_SNAPSHOT_KEY = 'holdsOrganization'

/** `tables` as the stored schema keeps them; the very same list for an app without organisations. */
export const withOrganizationSnapshot = <T extends { readonly name: string }>(
  tables: readonly T[],
  app: Readonly<Pick<App, 'auth'>>
): readonly T[] =>
  app.auth?.organizations === undefined
    ? tables
    : tables.map((table) =>
        belongsToOrganizations(app, table.name)
          ? { ...table, [ORGANIZATION_SNAPSHOT_KEY]: true }
          : table
      )
