/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { section as fieldsSection } from './fields'
import { records as recordsSection } from './records'
import { regroup } from './regroup'
import { tables as tablesSection } from './tables'

/**
 * The Tables tab's rail groups. A rail group holds at most twenty articles,
 * so the Tables, Fields and Records API sections file part of their articles
 * in groups of their own; every article keeps its slug and its tab.
 */
const tablesSplit = regroup(tablesSection, {
  tableAccess: {
    slug: 'table-access',
    title: 'Table Access & Sharing',
    order: 2050,
    slugs: [
      'table-permissions',
      'table-public-access',
      'field-permissions',
      'hidden-fields',
      'record-sharing',
      'record-sharing-api',
      'shared-records-in-pages',
      'row-level-permissions',
      'assigned-records',
      'own-rows-access-page',
    ],
  },
  tableRulesAndLifecycle: {
    slug: 'table-rules-and-lifecycle',
    title: 'Rules, Webhooks & Data Lifecycle',
    order: 2060,
    slugs: [
      'table-rules',
      'table-rules-transitions',
      'table-rule-refusals',
      'table-data-protection',
      'table-data-blocking',
      'table-data-masking',
      'table-webhooks',
      'table-webhook-delivery',
      'table-retention',
      'table-calendar-feed',
      'table-calendar-feed-address',
      'table-record-templates',
      'table-repeating-record-templates',
      'table-date-dependencies',
    ],
  },
})

const fieldsSplit = regroup(fieldsSection, {
  fieldsAdvanced: {
    slug: 'fields-advanced',
    title: 'Files, Formulas, Buttons & AI Fields',
    order: 2300,
    slugs: [
      'attachment-fields',
      'signature-fields',
      'formula-fields',
      'formula-functions',
      'computed-fields',
      'button-fields',
      'button-links',
      'structured-fields',
      'ai-fields',
      'ai-field-status',
      'ai-field-review',
    ],
  },
})

const recordsSplit = regroup(recordsSection, {
  recordsQueries: {
    slug: 'records-queries',
    title: 'Queries & Read Models',
    order: 2420,
    slugs: [
      'records-filtering-sorting',
      'records-filters',
      'records-search',
      'records-links-in-lists',
      'records-grouping-views',
      'records-aggregate-read',
      'read-models',
      'read-model-api',
      'read-model-bindings',
      'read-model-loading',
      'read-model-params',
      'read-model-code',
      'read-model-code-limits',
      'read-model-permissions',
      'records-saved-views',
    ],
  },
  recordsHistoryRealtime: {
    slug: 'records-history-realtime',
    title: 'Batches, History & Real-Time',
    order: 2440,
    slugs: [
      'records-batch',
      'record-history',
      'record-versions',
      'record-comments',
      'record-comment-files',
      'records-soft-delete',
      'records-restore-and-trash',
      'records-realtime',
      'realtime-subscribe',
      'realtime-access',
      'write-receipts',
      'page-presence',
    ],
  },
  recordsExportsAi: {
    slug: 'records-exports-ai',
    title: 'Exports, Printing & AI on Records',
    order: 2470,
    slugs: [
      'records-import-export',
      'records-export',
      'records-email-export',
      'records-printing',
      'print-the-page',
      'records-ai-actions',
      'records-ai-drafts',
      'runtime-customization',
    ],
  },
})

export const tables = tablesSplit.parent
export const { tableAccess, tableRulesAndLifecycle } = tablesSplit.groups
export const fields = fieldsSplit.parent
export const { fieldsAdvanced } = fieldsSplit.groups
export const records = recordsSplit.parent
export const { recordsQueries, recordsHistoryRealtime, recordsExportsAi } = recordsSplit.groups
