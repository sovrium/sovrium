/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { recordSchema } from '@/domain/models/api/tables/tables'
import recordFieldsAndAuthorshipBody from '@/presentation/api/tables/record-fields-and-authorship.docs.md' with { type: 'file' }
import recordsDuplicateBody from '@/presentation/api/tables/records-duplicate.docs.md' with { type: 'file' }
import recordsRestoreAndTrashBody from '@/presentation/api/tables/records-restore-and-trash.docs.md' with { type: 'file' }
import recordsUpdateBody from '@/presentation/api/tables/records-update.docs.md' with { type: 'file' }
import recordsWriteRefusalsBody from '@/presentation/api/tables/records-write-refusals.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/** The Records API articles on one record's shape and its writes: authorship, refusals, update, copy, restore. */
export const recordWriteArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'record-fields-and-authorship',
    title: 'Record Fields and Authorship',
    description:
      'What one record carries on the wire: its id, values, labels and AI state, and the authorship the server stamps on every write.',
    keywords: ['sovrium', 'createdBy', 'updatedBy', 'deletedBy', '_display', 'AI proposals'],
    order: 2402,
    sidebarLabel: 'Fields & Authorship',
    body: recordFieldsAndAuthorshipBody,
    documents: [recordSchema],
    stories: ['US-RECORDS-API-CRUD-OPERATIONS-TIMESTAMPS-ISO'],
  }),
  defineArticle({
    slug: 'records-write-refusals',
    title: 'Record Write Refusals',
    description:
      'The refusals every records write route shares, and the header that shows what a request cost the database.',
    keywords: ['sovrium', 'readonly field', '400', '404', 'X-Sovrium-Db-Queries', 'query cost'],
    order: 2404,
    sidebarLabel: 'Write Refusals',
    body: recordsWriteRefusalsBody,
    documents: [],
    stories: ['US-RECORDS-API-QUERY-COST'],
  }),
  defineArticle({
    slug: 'records-update',
    title: 'Updating a Record',
    description:
      'Change some fields of one record, replace its links, write translatable text, and refuse a write made on a stale version.',
    keywords: [
      'sovrium',
      'PATCH',
      'update record',
      'linkLists',
      'optimistic locking',
      '409 Conflict',
    ],
    order: 2411,
    sidebarLabel: 'Update',
    body: recordsUpdateBody,
    documents: [],
    stories: ['US-RECORDS-API-CRUD-OPERATIONS-UPDATE-RECORD'],
  }),
  defineArticle({
    slug: 'records-duplicate',
    title: 'Duplicating a Record',
    description:
      'Copy a record, optionally with its child records, from a script or from a row action on a page.',
    keywords: ['sovrium', 'duplicate', 'copy record', 'clone', 'children'],
    order: 2413,
    sidebarLabel: 'Duplicate',
    body: recordsDuplicateBody,
    documents: [],
    stories: ['US-RECORDS-API-CRUD-OPERATIONS-DUPLICATE'],
  }),
  defineArticle({
    slug: 'records-restore-and-trash',
    title: 'Restore and Trash',
    description:
      'Get a deleted record back, list what is in the trash, and read deleted rows beside live ones.',
    keywords: ['sovrium', 'restore', 'trash', 'includeDeleted', 'undo delete'],
    order: 2451,
    sidebarLabel: 'Restore & Trash',
    body: recordsRestoreAndTrashBody,
    documents: [],
    stories: ['US-RECORDS-API-SOFT-DELETE-RESTORE-RESTORE'],
  }),
]
