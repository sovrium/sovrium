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
import tableViewAccessBody from '@/domain/models/app/tables/views/view-access.docs.md' with { type: 'file' }
import tableViewsBody from '@/domain/models/app/tables/views/views.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/** The Tables articles on declared views and who may open them. */
export const viewArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'table-views',
    title: 'Views',
    description:
      'Declared ways of looking at a table: declarative filters, sorts, grouping and column selection, or a raw SQL query.',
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
    documents: [ViewSchema, ViewFilterConditionSchema, ViewSortSchema, ViewGroupBySchema],
    stories: [
      'US-TABLES-VIEWS-001',
      'US-TABLES-VIEWS-006',
      'US-TABLES-VIEWS-API-ACCESS',
      'US-TABLES-VIEWS-FILTER-OPERATOR-VOCABULARY',
      'US-TABLES-VIEWS-FILTER-ROUND-TRIP',
      'US-TABLES-VIEWS-FILTERING',
      'US-TABLES-VIEWS-READ-ONLY-GUARD',
    ],
  }),
  defineArticle({
    slug: 'table-view-access',
    title: 'View Access and Feeds',
    description:
      'Decide who may open a view, open one to visitors without an account, and publish a view as a file a spreadsheet reads live.',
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
    documents: [ViewPermissionsSchema, ViewFeedSchema],
    stories: [],
  }),
]
