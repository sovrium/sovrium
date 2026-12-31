/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { RecordTemplateSchema, TableDateDependenciesSchema } from '@/domain/models/app/tables'
import dateDependenciesBody from '@/domain/models/app/tables/date-dependencies.docs.md' with { type: 'file' }
import recordTemplatesBody from '@/domain/models/app/tables/record-templates.docs.md' with { type: 'file' }
import repeatingRecordTemplatesBody from '@/domain/models/app/tables/repeating-record-templates.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/** The Tables articles on how records start and move: templates and date dependencies. */
export const recordFlowArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'table-record-templates',
    title: 'Record Templates',
    description:
      'Start a new record from named values and child records, and fill every create that names no template from a default one.',
    keywords: [
      'sovrium',
      'record template',
      'template',
      'default values',
      'checklist',
      'sub-records',
      'repeating record',
      'recurring',
      'cron',
    ],
    order: 2090,
    sidebarLabel: 'Record Templates',
    body: recordTemplatesBody,
    documents: [RecordTemplateSchema],
    stories: ['US-TABLES-RECORD-TEMPLATES'],
  }),
  defineArticle({
    slug: 'table-repeating-record-templates',
    title: 'Repeating Record Templates',
    description:
      'Let a record template create a record on a cron schedule, such as a weekly review every Monday morning, in an IANA time zone.',
    keywords: ['sovrium', 'recurring record', 'repeat', 'cron', 'schedule', 'record template'],
    order: 2095,
    sidebarLabel: 'Repeating Templates',
    body: repeatingRecordTemplatesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'table-date-dependencies',
    title: 'Date Dependencies',
    description:
      "Move the records that follow a record whose end moved, keeping each one's length, in the same write, on records any writer may not see.",
    keywords: [
      'sovrium',
      'date dependencies',
      'dependencies',
      'gantt',
      'schedule',
      'predecessors',
      'push',
      'project plan',
    ],
    order: 2100,
    sidebarLabel: 'Date Dependencies',
    body: dateDependenciesBody,
    documents: [TableDateDependenciesSchema],
    stories: ['US-TABLES-DATE-DEPENDENCIES'],
  }),
]
