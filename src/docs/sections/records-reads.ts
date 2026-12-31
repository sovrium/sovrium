/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  aggregateRecordsQuerySchema,
  aggregateRecordsResponseSchema,
} from '@/domain/models/api/tables/aggregate'
import recordsAggregateReadBody from '@/presentation/api/tables/records-aggregate-read.docs.md' with { type: 'file' }
import recordsBatchedReadsBody from '@/presentation/api/tables/records-batched-reads.docs.md' with { type: 'file' }
import recordsDisplayFormatBody from '@/presentation/api/tables/records-display-format.docs.md' with { type: 'file' }
import recordsFiltersBody from '@/presentation/api/tables/records-filters.docs.md' with { type: 'file' }
import recordsLinksInListsBody from '@/presentation/api/tables/records-links-in-lists.docs.md' with { type: 'file' }
import recordsSavedViewsBody from '@/presentation/api/tables/records-saved-views.docs.md' with { type: 'file' }
import recordsSearchBody from '@/presentation/api/tables/records-search.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/** The Records API articles on reading: filters, search, links, figures, views, batches and display values. */
export const recordReadArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'records-display-format',
    title: 'Raw and Display Values',
    description:
      'Read records with money, dates, durations and attachments rendered for a human, beside the raw value to calculate with.',
    keywords: ['sovrium', 'format display', 'displayValue', 'timezone', 'currency'],
    order: 2415,
    sidebarLabel: 'Display Values',
    body: recordsDisplayFormatBody,
    documents: [],
    stories: ['US-RECORDS-API-RECORD-FORMATTING'],
  }),
  defineArticle({
    slug: 'records-batched-reads',
    title: 'Batched Reads',
    description:
      'Ask up to 50 reads (records lists, single records, figures and view rows) in one request, each answered as its own GET would be.',
    keywords: ['sovrium', 'batched reads', '/api/reads', 'dashboard', 'rate limit'],
    order: 2416,
    sidebarLabel: 'Batched Reads',
    body: recordsBatchedReadsBody,
    documents: [],
    stories: ['US-PAGES-DATA-LOADING-BATCHED-READS'],
  }),
  defineArticle({
    slug: 'records-filters',
    title: 'Filtering Records',
    description:
      'The filter grammar of the records list: the shortcut, the and list of conditions, the operators and relative dates, and the shapes it refuses.',
    keywords: ['sovrium', 'filter', 'operators', 'relative dates', 'filterByFormula'],
    order: 2421,
    sidebarLabel: 'Filtering',
    body: recordsFiltersBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'records-search',
    title: 'Searching Records',
    description:
      'Search a whole table with one word, typos forgiven, and the size limits every list request is held to.',
    keywords: ['sovrium', 'search', 'q', 'typo', 'request limits'],
    order: 2422,
    sidebarLabel: 'Search',
    body: recordsSearchBody,
    documents: [],
    stories: ['US-RECORDS-API-FILTERING-SORTING-SEARCH'],
  }),
  defineArticle({
    slug: 'records-links-in-lists',
    title: 'Linked Records in a List',
    description:
      'Read a link label beside its key, embed linked records in one read, and list the records a link field offers on a form.',
    keywords: ['sovrium', 'expand', 'labels', '_display', 'offeredFor', 'relationship'],
    order: 2423,
    sidebarLabel: 'Linked Records',
    body: recordsLinksInListsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'records-aggregate-read',
    title: 'Aggregate Read',
    description:
      'Figures without rows for a dashboard: totals, groups, percentiles, time buckets, number ranges and ratios over every matching record.',
    keywords: ['sovrium', 'aggregate', 'percentile', 'interval', 'binWidth', 'ratio'],
    order: 2425,
    sidebarLabel: 'Aggregate Read',
    body: recordsAggregateReadBody,
    documents: [aggregateRecordsQuerySchema, aggregateRecordsResponseSchema],
    stories: [
      'US-RECORDS-API-FILTERING-SORTING-AGGREGATE-READ',
      'US-RECORDS-API-AGGREGATE-PERCENTILES',
    ],
  }),
  defineArticle({
    slug: 'records-saved-views',
    title: 'Saved Views over the API',
    description:
      'Read a table through one of its saved views: its stored filters and sorts on the list route, or the whole view on its own route.',
    keywords: ['sovrium', 'saved views', 'view records', '?view='],
    order: 2427,
    sidebarLabel: 'Saved Views',
    body: recordsSavedViewsBody,
    documents: [],
    stories: [],
  }),
]
