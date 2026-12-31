/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { ViewColorsSchema } from './colors'
import { ViewFeedSchema } from './feed'
import { ViewFieldsSchema } from './fields'
import { ViewFiltersSchema } from './filters'
import { ViewGroupBySchema } from './group-by'
import { ViewIdSchema } from './id'
import { ViewNameSchema } from './name'
import { ViewPermissionsSchema } from './permissions'
import { ViewRefreshSchema } from './refresh'
import { ViewSectionSchema } from './section'
import { ViewSortSchema } from './sorts'

/**
 * View Schema
 *
 * Represents a database view configuration for a table.
 * Views can be defined in two modes:
 *
 * 1. **SQL Query Mode**: Define a raw SQL query that creates a PostgreSQL VIEW
 * 2. **JSON Config Mode**: Define filters, sorts, fields, and groupBy declaratively
 *
 * Views support materialized views for caching aggregations, recomputed by every migration that changes them.
 *
 * @example SQL Query Mode (PostgreSQL VIEW)
 * ```typescript
 * const activeUsersView = {
 *   id: 'active_users',
 *   name: 'Active Users',
 *   query: 'SELECT * FROM users WHERE active = true',
 * }
 * ```
 *
 * @example Materialized View
 * ```typescript
 * const orderStatsView = {
 *   id: 'order_stats',
 *   name: 'Order Statistics',
 *   query: 'SELECT customer_id, COUNT(*) as order_count FROM orders GROUP BY customer_id',
 *   materialized: true,
 * }
 * ```
 *
 * @example JSON Config Mode
 * ```typescript
 * const activeTasks = {
 *   id: 'active_tasks',
 *   name: 'Active Tasks',
 *   isDefault: true,
 *   filters: {
 *     and: [{ field: 'status', operator: 'equals', value: 'active' }]
 *   },
 *   sorts: [{ field: 'priority', direction: 'desc' }],
 * }
 * ```
 */
export const ViewSchema = Schema.Struct({
  id: ViewIdSchema,
  name: ViewNameSchema,

  /**
   * SQL query for creating a PostgreSQL VIEW or MATERIALIZED VIEW.
   * When provided, the view is created using CREATE VIEW statement.
   * When omitted, JSON config mode is used (filters, sorts, fields, groupBy).
   */
  query: Schema.optional(
    Schema.String.annotate({
      description:
        'SQL SELECT the view is built from. Leave it out to describe the view with filters, sorts, fields and grouping instead. The database holds a view written as a query for your own SQL clients, and nothing in the app serves it as records, so it takes no permissions and no feed, and no page binding may name it.',
    })
  ),

  /**
   * Whether this is a materialized view (PostgreSQL MATERIALIZED VIEW).
   * Only applicable when `query` is provided.
   * Materialized views cache query results for faster access.
   */
  materialized: Schema.optional(
    Schema.Boolean.annotate({
      description:
        'Stores the result of the query on disk instead of recomputing it on every read, which makes a heavy view fast but leaves it stale until refreshed. Only read when `query` is set.',
    })
  ),

  /**
   * When a materialized view is recomputed besides migrations: a schedule, and
   * a concurrent recompute keyed by the columns that identify one row.
   */
  refresh: Schema.optional(ViewRefreshSchema),

  /**
   * Whether this view is the default view for the table.
   * The default view's configuration is applied when no specific view is requested.
   */
  isDefault: Schema.optional(
    Schema.Boolean.annotate({
      description: 'Uses this view whenever the table is read without naming one.',
    })
  ),

  /**
   * The heading the view is listed under in the Views switcher.
   */
  section: Schema.optional(ViewSectionSchema),

  /**
   * Filter conditions for the view (JSON config mode).
   * Defines which records are included in the view.
   */
  filters: Schema.optional(ViewFiltersSchema),

  /**
   * Sort configuration for the view (JSON config mode).
   * Defines the order of records in the view.
   */
  sorts: Schema.optional(
    Schema.Array(ViewSortSchema).annotate({
      description:
        'Order records are returned in. Several entries break ties: the second is applied only where the first is equal.',
    })
  ),

  /**
   * Fields to include in the view (JSON config mode).
   * Array of field names in the order they should appear.
   */
  fields: Schema.optional(ViewFieldsSchema),

  /**
   * Group by configuration for the view (JSON config mode).
   * Defines how records are grouped.
   */
  groupBy: Schema.optional(ViewGroupBySchema),

  /**
   * Role-based access permissions for the view.
   */
  permissions: Schema.optional(ViewPermissionsSchema),

  /**
   * Publish the view as a live CSV or Excel file a spreadsheet links to.
   */
  feed: Schema.optional(ViewFeedSchema),

  /**
   * Colours drawn on the view's records: rules filling a row or a cell when a
   * condition holds, and scales filling a number column.
   */
  colors: Schema.optional(ViewColorsSchema),
}).pipe(
  Schema.annotate({
    title: 'View',
    description:
      'A database view configuration for a table. Supports both SQL query mode (PostgreSQL VIEW) and JSON config mode (declarative filters, sorts, grouping).',
    examples: [
      // SQL query mode - simple view
      {
        id: 'active_users',
        name: 'Active Users',
        query: 'SELECT * FROM users WHERE active = true',
      },
      // SQL query mode - materialized view
      {
        id: 'order_stats',
        name: 'Order Statistics',
        query:
          'SELECT customer_id, COUNT(*) as order_count, SUM(amount) as total FROM orders GROUP BY customer_id',
        materialized: true,
      },
      // JSON config mode
      {
        id: 1,
        name: 'Active Tasks',
        isDefault: true,
        filters: {
          and: [{ field: 'status', operator: 'equals', value: 'active' }],
        },
        sorts: [{ field: 'priority', direction: 'desc' as const }],
      },
    ],
  })
)

export type View = Schema.Schema.Type<typeof ViewSchema>

/**
 * Views Array Schema
 *
 * Array of views for a table.
 */
export const ViewsSchema = Schema.Array(ViewSchema).pipe(
  Schema.annotate({
    title: 'Views',
    description: 'Collection of saved views for a table.',
  })
)

/** @public */
export type Views = Schema.Schema.Type<typeof ViewsSchema>

// Re-export all sub-schemas for external use
