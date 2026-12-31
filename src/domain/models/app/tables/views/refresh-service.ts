/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { ViewRefresh } from './refresh'

/** A view that stores its rows, as the refresh paths read it. */
export interface MaterializedViewDeclaration {
  readonly tableName: string
  readonly viewId: string
  /** The cron expression it is recomputed on, if any. */
  readonly schedule: string | undefined
  /**
   * Whether it is recomputed without blocking its readers: a view written as a
   * query that names `refresh.key`, the columns its unique index is created on.
   */
  readonly concurrently: boolean
}

/** A view as this module reads it. */
interface ViewLike {
  readonly id: string | number
  readonly query?: string | undefined
  readonly materialized?: boolean | undefined
  readonly refresh?: ViewRefresh | undefined
}

/**
 * Every view of the app that stores its rows on PostgreSQL, in config order: a
 * view declaring `materialized: true` that the database holds as a view of its
 * own (one written as a query, or one whose id is not a number).
 */
export const materializedViewsOf = (app: {
  readonly tables?:
    | ReadonlyArray<{
        readonly name: string
        readonly views?: ReadonlyArray<ViewLike> | undefined
      }>
    | undefined
}): readonly MaterializedViewDeclaration[] =>
  (app.tables ?? []).flatMap((table) =>
    (table.views ?? [])
      .filter(
        (view) =>
          view.materialized === true && (view.query !== undefined || typeof view.id !== 'number')
      )
      .map((view) => ({
        tableName: table.name,
        viewId: String(view.id),
        schedule: view.refresh?.schedule,
        concurrently: view.query !== undefined && view.refresh?.key !== undefined,
      }))
  )

/** How long a scheduled or `sovrium refresh` recompute may run before it is stopped. */
export const REFRESH_TIMEOUT_MINUTES = 15

/** PostgreSQL's code for a statement cancelled by its `statement_timeout`. */
const STATEMENT_TIMEOUT_CODE = '57014'

/**
 * The sentence for a recompute that failed with the database code `code`:
 * the timeout's own when the statement timeout stopped it, `undefined` for
 * any other failure, which is told in the database's words.
 */
export const refreshTimeoutSentence = (
  viewId: string,
  code: string | undefined
): string | undefined =>
  code === STATEMENT_TIMEOUT_CODE
    ? `The refresh of the materialized view "${viewId}" stopped after ${REFRESH_TIMEOUT_MINUTES} minutes, and it keeps its previous rows.`
    : undefined

/** What a scheduled tick does: run the recompute, or skip it while the previous one still runs. */
export const tickDecision = (
  running: ReadonlySet<string>,
  viewId: string
): { readonly run: true } | { readonly run: false; readonly sentence: string } =>
  running.has(viewId)
    ? {
        run: false,
        sentence: `Skipped the refresh of the materialized view "${viewId}": the previous refresh is still running.`,
      }
    : { run: true }
