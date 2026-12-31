/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  CreatedAtFieldSchema,
  DateFieldSchema,
  DateTimeFieldSchema,
  DeletedAtFieldSchema,
  DurationFieldSchema,
  TimeFieldSchema,
  UpdatedAtFieldSchema,
} from '@/domain/models/app/tables/fields/field-types/date-time'
import auditTimestampsBody from '@/domain/models/app/tables/fields/field-types/date-time/audit-timestamps.docs.md' with { type: 'file' }
import datetimeValuesBody from '@/domain/models/app/tables/fields/field-types/date-time/date-time-instant.docs.md' with { type: 'file' }
import datetimeFieldsBody from '@/domain/models/app/tables/fields/field-types/date-time/date-time.docs.md' with { type: 'file' }
import timeDurationBody from '@/domain/models/app/tables/fields/field-types/date-time/time-duration.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/** The Fields articles on dates and times: the date field, date-and-time values, times and durations, and the audit timestamps. */
export const dateFieldArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'datetime-fields',
    title: 'Date & Time Fields',
    description:
      'The seven date and time field types, and the `date` field that stores a calendar day.',
    keywords: ['sovrium', 'date fields', 'date', 'due date', 'weekday', 'today', 'timezone'],
    order: 2230,
    sidebarLabel: 'Date & Time Fields',
    body: datetimeFieldsBody,
    documents: [DateFieldSchema],
    stories: [
      'US-DESIGN-SYSTEM-FIELD-TYPES-DATE-TIME',
      'US-TABLES-FIELD-TYPES-CROSS-CUTTING-TIMEZONE-HANDLING',
      'US-TABLES-FIELD-TYPES-DATETIME-DATE',
    ],
  }),
  defineArticle({
    slug: 'datetime-values',
    title: 'Date-and-Time Values',
    description:
      'The `datetime` field: a moment stored in UTC and shown in a chosen time zone and format.',
    keywords: ['sovrium', 'datetime', 'timeZone', 'timeFormat', 'dateFormat', 'UTC', 'local time'],
    order: 2232,
    sidebarLabel: 'Date-and-Time Values',
    body: datetimeValuesBody,
    documents: [DateTimeFieldSchema],
    stories: ['US-TABLES-FIELD-TYPES-DATETIME-DATETIME'],
  }),
  defineArticle({
    slug: 'time-and-duration-fields',
    title: 'Times of Day and Durations',
    description:
      'The `time` field for an hour of the day with no date, and the `duration` field for an elapsed time stored in seconds.',
    keywords: ['sovrium', 'time', 'duration', 'hours worked', 'opening hours', 'seconds'],
    order: 2234,
    sidebarLabel: 'Times & Durations',
    body: timeDurationBody,
    documents: [TimeFieldSchema, DurationFieldSchema],
    stories: ['US-TABLES-FIELD-TYPES-DATETIME-DURATION', 'US-TABLES-FIELD-TYPES-DATETIME-TIME'],
  }),
  defineArticle({
    slug: 'audit-timestamps',
    title: 'Audit Timestamps',
    description:
      'The `created_at`, `updated_at` and `deleted_at` dates Sovrium keeps on every record, and how to show them.',
    keywords: ['sovrium', 'created-at', 'updated-at', 'deleted-at', 'audit', 'soft delete'],
    order: 2236,
    sidebarLabel: 'Audit Timestamps',
    body: auditTimestampsBody,
    documents: [CreatedAtFieldSchema, UpdatedAtFieldSchema, DeletedAtFieldSchema],
    stories: [
      'US-TABLES-FIELD-TYPES-SYSTEM-CREATED-AT',
      'US-TABLES-FIELD-TYPES-SYSTEM-DELETED-AT',
      'US-TABLES-FIELD-TYPES-SYSTEM-UPDATED-AT',
    ],
  }),
]
