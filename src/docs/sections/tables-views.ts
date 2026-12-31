/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  ViewFeedSchema,
  ViewFilterConditionSchema,
  ViewGroupBySchema,
  ViewPermissionsSchema,
  ViewSchema,
  ViewSortSchema,
} from '@/domain/models/app/tables/views'
import sqlViewsBody from '@/domain/models/app/tables/views/sql-views.docs.md' with { type: 'file' }
import tableViewAccessBody from '@/domain/models/app/tables/views/view-access.docs.md' with { type: 'file' }
import viewFeedsBody from '@/domain/models/app/tables/views/view-feeds.docs.md' with { type: 'file' }
import viewFiltersBody from '@/domain/models/app/tables/views/view-filters.docs.md' with { type: 'file' }
import viewsOnPagesBody from '@/domain/models/app/tables/views/views-on-pages.docs.md' with { type: 'file' }
import tableViewsBody from '@/domain/models/app/tables/views/views.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/** The Tables articles on declared views and who may open them. */
export const viewArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'table-views',
    title: 'Views',
    description:
      'Declared ways of looking at a table: filters, sorts, grouping, sections and column selection, or a raw SQL query.',
    keywords: [
      'sovrium',
      'views',
      'saved views',
      'filters',
      'sorts',
      'group by',
      'materialized view',
      'default view',
      'query',
    ],
    order: 2030,
    sidebarLabel: 'Views',
    body: tableViewsBody,
    documents: [ViewSchema, ViewSortSchema, ViewGroupBySchema],
    stories: [
      'US-TABLES-VIEWS-001',
      'US-TABLES-VIEWS-006',
      'US-TABLES-VIEWS-API-ACCESS',
      'US-TABLES-VIEWS-FILTER-OPERATOR-VOCABULARY',
      'US-TABLES-VIEWS-FILTER-ROUND-TRIP',
      'US-TABLES-VIEWS-FILTERING',
      'US-TABLES-VIEWS-MATERIALIZED-DIALECT-GUARD',
      'US-TABLES-VIEWS-READ-ONLY-GUARD',
    ],
  }),
  defineArticle({
    slug: 'table-view-filters',
    title: 'View Filters',
    description:
      "The conditions a view keeps rows by: and/or groups, a view of each reader's own rows, relative dates, and how each operator reads values.",
    keywords: ['sovrium', 'views', 'filters', 'currentUser', 'relative date', 'my records'],
    order: 2030.1,
    sidebarLabel: 'View Filters',
    body: viewFiltersBody,
    documents: [ViewFilterConditionSchema],
    stories: [],
  }),
  defineArticle({
    slug: 'table-views-on-pages',
    title: 'Showing a View on a Page',
    description:
      "Bind a table, board, calendar, list or chart to a view, so the view's filters, sorts, grouping and columns apply on the server.",
    keywords: ['sovrium', 'views', 'dataSource', 'page binding', 'kanban', 'table component'],
    order: 2030.2,
    sidebarLabel: 'Views on Pages',
    body: viewsOnPagesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'table-sql-views',
    title: 'SQL Views',
    description:
      'A view written as a raw SQL query, stored as a database view for your own SQL clients and reports; nothing in the app serves its rows.',
    keywords: ['sovrium', 'views', 'sql', 'query', 'reporting', 'database view'],
    order: 2030.3,
    sidebarLabel: 'SQL Views',
    body: sqlViewsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'table-view-access',
    title: 'View Access and Feeds',
    description:
      'Decide who may open a view, open one to visitors without an account, and what a reader sees of a field hidden from her.',
    keywords: [
      'sovrium',
      'views',
      'permissions',
      'public view',
      'feed',
      'spreadsheet',
      'IMPORTDATA',
    ],
    order: 2030.5,
    sidebarLabel: 'View Access & Feeds',
    body: tableViewAccessBody,
    documents: [ViewPermissionsSchema],
    stories: [],
  }),
  defineArticle({
    slug: 'table-view-feeds',
    title: 'View Feeds for Spreadsheets',
    description:
      'Publish a view as a CSV or Excel file a spreadsheet links to and refreshes on its own schedule, read as one account you choose.',
    keywords: ['sovrium', 'views', 'feed', 'spreadsheet', 'IMPORTDATA', 'csv', 'xlsx'],
    order: 2030.6,
    sidebarLabel: 'View Feeds',
    body: viewFeedsBody,
    documents: [ViewFeedSchema],
    stories: [],
  }),
]
