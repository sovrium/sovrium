/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { recordHistoryEntrySchema } from '@/domain/models/api/tables/comments'
import { listRecordsQuerySchema } from '@/domain/models/api/tables/params'
import {
  batchCreateRecordsRequestSchema,
  upsertRecordsRequestSchema,
} from '@/domain/models/api/tables/records'
import { getRecordResponseSchema } from '@/domain/models/api/tables/tables'
import recordHistoryBody from '@/presentation/api/tables/record-history.docs.md' with { type: 'file' }
import recordsAiActionsBody from '@/presentation/api/tables/records-ai-actions.docs.md' with { type: 'file' }
import recordsBatchBody from '@/presentation/api/tables/records-batch.docs.md' with { type: 'file' }
import recordsCrudBody from '@/presentation/api/tables/records-crud.docs.md' with { type: 'file' }
import recordsFilteringSortingBody from '@/presentation/api/tables/records-filtering-sorting.docs.md' with { type: 'file' }
import recordsGroupingViewsBody from '@/presentation/api/tables/records-grouping-views.docs.md' with { type: 'file' }
import recordsImportExportBody from '@/presentation/api/tables/records-import-export.docs.md' with { type: 'file' }
import recordsOverviewBody from '@/presentation/api/tables/records-overview.docs.md' with { type: 'file' }
import recordsPrintingBody from '@/presentation/api/tables/records-printing.docs.md' with { type: 'file' }
import recordsRealtimeBody from '@/presentation/api/tables/records-realtime.docs.md' with { type: 'file' }
import recordsSheetOperationsBody from '@/presentation/api/tables/records-sheet-operations.docs.md' with { type: 'file' }
import recordsSoftDeleteBody from '@/presentation/api/tables/records-soft-delete.docs.md' with { type: 'file' }
import recordsUpsertDeleteBody from '@/presentation/api/tables/records-upsert-delete.docs.md' with { type: 'file' }
import runtimeCustomizationBody from '@/presentation/api/tables/runtime-customization.docs.md' with { type: 'file' }
import { defineArticle, defineSection } from './define'
import { recordCollaborationArticles } from './records-collaboration'
import { recordReadModelArticles } from './records-read-models'
import { recordReadArticles } from './records-reads'
import { recordSheetAndExportArticles } from './records-sheets-and-exports'
import { recordWriteArticles } from './records-writes'

export const records = defineSection({
  slug: 'records',
  title: 'Records API',
  order: 2400,
  tab: 'tables',
  articles: [
    ...recordWriteArticles,
    ...recordReadArticles,
    ...recordReadModelArticles,
    ...recordCollaborationArticles,
    ...recordSheetAndExportArticles,
    defineArticle({
      slug: 'records-overview',
      title: 'Records Overview',
      description:
        'Every declared table exposes a REST API for its rows: the URL layout, the request and list envelopes, and the rules every records endpoint obeys.',
      keywords: [
        'sovrium',
        'records',
        'REST API',
        'CRUD',
        'fields envelope',
        'createdBy',
        'updatedBy',
        'deletedBy',
        'anti-enumeration',
      ],
      order: 2400,
      sidebarLabel: 'Records Overview',
      body: recordsOverviewBody,
      documents: [],
      stories: ['US-TABLES-RATE-LIMITING'],
    }),
    defineArticle({
      slug: 'records-crud',
      title: 'Create, Read and Update',
      description:
        'Create one record and read it back: the request shape, the status each answers with, and the read parameters that surprise.',
      keywords: [
        'sovrium',
        'create record',
        'read record',
        'update record',
        'PATCH',
        'optimistic locking',
        '409 Conflict',
        'updatedAt',
      ],
      order: 2410,
      sidebarLabel: 'Create, Read & Update',
      body: recordsCrudBody,
      documents: [getRecordResponseSchema],
      stories: [
        'US-RECORDS-API-CRUD-OPERATIONS-CREATE-RECORD',
        'US-RECORDS-API-CRUD-OPERATIONS-CREATE-WITH-MANY-TO-MANY',
        'US-RECORDS-API-CRUD-OPERATIONS-DEFAULT-OVERRIDABLE',
        'US-RECORDS-API-CRUD-OPERATIONS-GET-SINGLE-RECORD',
        'US-RECORDS-API-CRUD-OPERATIONS-LINK-TARGET-READ',
      ],
    }),
    defineArticle({
      slug: 'records-sheet-operations',
      title: 'Writing a Sheet Field',
      description:
        'Write a sheet field document by batches of operations against a version, and what happens when someone else wrote first.',
      keywords: [
        'sovrium',
        'sheet field',
        'spreadsheet',
        'operations',
        'formulas',
        'goal seek',
        'find and replace',
      ],
      order: 2412,
      sidebarLabel: 'Writing a Sheet Field',
      body: recordsSheetOperationsBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'records-upsert-delete',
      title: 'Upsert and Delete',
      description:
        'Merge records on a unique key so a replayed sync never duplicates, and remove one record to the trash or for good.',
      keywords: [
        'sovrium',
        'upsert',
        'fieldsToMergeOn',
        'matchFields',
        'permanent delete',
        'purge',
        'format display',
        'timezone',
      ],
      order: 2414,
      sidebarLabel: 'Upsert & Delete',
      body: recordsUpsertDeleteBody,
      documents: [upsertRecordsRequestSchema],
      stories: [
        'US-RECORDS-API-UPSERT-MERGE-FIELD-PERMISSION-GATE',
        'US-RECORDS-API-UPSERT-RECORDS',
      ],
    }),
    defineArticle({
      slug: 'records-filtering-sorting',
      title: 'Filtering, Sorting and Pagination',
      description:
        "Page through a table's records, sort them, pick the columns returned, and revalidate a list cheaply.",
      keywords: [
        'sovrium',
        'filter',
        'sort',
        'pagination',
        'limit',
        'offset',
        'filterByFormula',
        'search',
        'field selection',
      ],
      order: 2420,
      sidebarLabel: 'Filtering, Sorting & Pagination',
      body: recordsFilteringSortingBody,
      documents: [listRecordsQuerySchema],
      stories: ['US-RECORDS-API-FILTERING-SORTING-LISTING'],
    }),
    defineArticle({
      slug: 'records-grouping-views',
      title: 'Grouping and Saved Views',
      description:
        "Split a records list into groups by a field's value and add totals to it, in the same request that returns the rows.",
      keywords: [
        'sovrium',
        'groupBy',
        'aggregate',
        'saved views',
        'aggregations',
        'includeDeleted',
        'trash',
        'aggregate read',
        'percentile',
      ],
      order: 2424,
      sidebarLabel: 'Grouping & Saved Views',
      body: recordsGroupingViewsBody,
      documents: [],
      stories: ['US-RECORDS-API-FILTERING-SORTING-VIEWS-GROUPING'],
    }),
    defineArticle({
      slug: 'records-batch',
      title: 'Batch Operations',
      description:
        'Write many records in one request: the five endpoints, their per-request ceilings, and the all-or-nothing rule.',
      keywords: [
        'sovrium',
        'batch create',
        'batch update',
        'batch delete',
        'batch restore',
        'transaction',
        'returnRecords',
      ],
      order: 2430,
      sidebarLabel: 'Batch Operations',
      body: recordsBatchBody,
      documents: [batchCreateRecordsRequestSchema],
      stories: [
        'US-RECORDS-API-BATCH-OPERATIONS-CREATE-UPDATE',
        'US-RECORDS-API-BATCH-OPERATIONS-DELETE-RESTORE-UPSERT',
        'US-RECORDS-API-BATCH-OPERATIONS-UPSERT-PARITY',
        'US-RECORDS-API-BATCH-OPERATIONS-WRITE-PARITY',
      ],
    }),
    defineArticle({
      slug: 'record-history',
      title: 'Record History and Comments',
      description:
        'Every record keeps a change history the server writes on its own: who changed which field, when, and what it held before.',
      keywords: [
        'sovrium',
        'record history',
        'audit trail',
        'comments',
        'mentions',
        'change diff',
        'activity',
      ],
      order: 2440,
      sidebarLabel: 'History & Comments',
      body: recordHistoryBody,
      documents: [recordHistoryEntrySchema],
      stories: ['US-RECORDS-API-RECORD-HISTORY-COMMENT-READ-AND-HISTORY'],
    }),
    defineArticle({
      slug: 'records-soft-delete',
      title: 'Soft Delete and Restore',
      description:
        'Deleting is non-destructive by default: what a soft delete stamps, what a permanent delete costs, and how linked rows follow.',
      keywords: [
        'sovrium',
        'soft delete',
        'restore',
        'trash',
        'permanent delete',
        'onDelete',
        'cascade',
        'deletedAt',
      ],
      order: 2450,
      sidebarLabel: 'Soft Delete & Restore',
      body: recordsSoftDeleteBody,
      documents: [],
      stories: ['US-RECORDS-API-SOFT-DELETE-RESTORE-DELETE'],
    }),
    defineArticle({
      slug: 'records-realtime',
      title: 'Real-Time Subscriptions',
      description:
        'How a page stays current without a reload when other people change its tables, and what it follows and what it does not.',
      keywords: [
        'sovrium',
        'realtime',
        'pollIntervalMs',
        'WebSocket',
        'SSE',
        'presence',
        'heartbeat',
      ],
      order: 2460,
      sidebarLabel: 'Real-Time Subscriptions',
      body: recordsRealtimeBody,
      documents: [],
      stories: [
        'US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-002',
        'US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-003',
        'US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-004',
        'US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-005',
        'US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-006',
        'US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-007',
        'US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-008',
      ],
    }),
    defineArticle({
      slug: 'records-import-export',
      title: 'Records Import and Export',
      description:
        'Import a CSV file into a table, from a wizard on a page or from a script, with duplicates skipped, overwritten or created.',
      keywords: [
        'sovrium',
        'CSV import',
        'export',
        'clipboard',
        'recordIds',
        'error report',
        'duplicate handling',
      ],
      order: 2470,
      sidebarLabel: 'Import & Export',
      body: recordsImportExportBody,
      documents: [],
      stories: [
        'US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-007',
        'US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-008',
      ],
    }),
    defineArticle({
      slug: 'records-printing',
      title: 'Printing Records',
      description:
        'Print a table or view from a document laid out for paper, a row or a block per record, or save it as a PDF.',
      keywords: ['sovrium', 'print', 'PDF', 'openPrint', 'page set-up', 'paper'],
      order: 2472,
      sidebarLabel: 'Printing',
      body: recordsPrintingBody,
      documents: [],
      stories: [
        'US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-003',
        'US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-004',
      ],
    }),
    defineArticle({
      slug: 'records-ai-actions',
      title: 'AI Summaries and Drafts',
      description:
        'A button that lets one of the app agents summarise a view, and answer questions about its rows, for the reader who clicks it.',
      keywords: ['sovrium', 'AI summary', 'openAiSummary', 'AI drafts', 'openAiDrafts', 'agent'],
      order: 2474,
      sidebarLabel: 'AI Summaries & Drafts',
      body: recordsAiActionsBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'runtime-customization',
      title: 'Runtime Data Customization',
      description:
        'What a reader can change about what she sees without a config change, what is kept for her next visit, and the boundary that stops it from widening her access.',
      keywords: ['sovrium', 'runtime filters', 'runtime sort', 'search', 'toolbar', 'export'],
      order: 2480,
      sidebarLabel: 'Runtime Customization',
      body: runtimeCustomizationBody,
      documents: [],
      stories: [],
    }),
  ],
})
