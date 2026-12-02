/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The refusals a view written as a SQL `query` meets when the config is read.
 *
 * Such a view is a database object for the operator's own SQL clients: a query
 * may join, aggregate and read any table, and its output cannot carry a table's
 * row rule or field grants, so no road serves it as records. Every key that
 * would serve it is therefore refused, each sentence naming the view and what
 * to write instead: a `permissions` block (a role list, `'all'` or
 * `public: true`), a `feed`, and every place that names a view to be read as
 * records ({@link queryViewReadRefusal}).
 */

import { isQueryView } from './view-read-service'

/** A view as its query refusals read it. */
interface QueryViewCandidate {
  readonly id: string | number
  readonly query?: unknown
  readonly permissions?: unknown
  readonly feed?: unknown
}

type Refusal = { readonly message: string; readonly path: ReadonlyArray<string> }

const viewNamed = (view: QueryViewCandidate, tableName: string): string =>
  `View "${String(view.id)}" of table "${tableName}"`

/** The refusal of one view's grant or feed, or `undefined`. */
const queryViewRefusal = (tableName: string, view: QueryViewCandidate): string | undefined => {
  if (!isQueryView(view)) return undefined
  const named = viewNamed(view, tableName)
  if (view.permissions !== undefined) {
    return `${named}: a view written as a query is never served as records, so it takes no permissions and cannot be public. Remove permissions, or describe the view with fields, filters and sorts instead.`
  }
  if (view.feed !== undefined) {
    return `${named}: a view written as a query is never served as records, so it cannot be published as a feed. Remove feed, or describe the view with fields, filters and sorts instead.`
  }
  return undefined
}

/**
 * The first refusal of a table's views written as a query: a grant of any
 * shape, then a feed. A view with no `query` is not judged here.
 */
export const validateQueryViews = (
  tableName: string,
  views: ReadonlyArray<QueryViewCandidate>
): Refusal | undefined => {
  const message = views
    .map((view) => queryViewRefusal(tableName, view))
    .find((refusal) => refusal !== undefined)
  return message === undefined ? undefined : { message, path: ['views'] }
}

/**
 * The refusal of a config key at `at` that names, to read as records, the view
 * `viewId` of `tableName` written as a query: a page component's
 * `dataSource.view`, a page action's `view`, a graph source's `view`, a
 * relationship field's `selection.view`.
 */
export const queryViewReadRefusal = (
  at: string,
  viewId: string | number,
  tableName: string
): string =>
  `${at}: the view '${String(viewId)}' of table '${tableName}' is written as a query, which is never served as records. Bind the table directly, or a view described by fields, filters and sorts, instead.`
