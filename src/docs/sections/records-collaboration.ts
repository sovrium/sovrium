/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { commentSchema } from '@/domain/models/api/tables/comments'
import pagePresenceBody from '@/presentation/api/tables/page-presence.docs.md' with { type: 'file' }
import realtimeAccessBody from '@/presentation/api/tables/realtime-access.docs.md' with { type: 'file' }
import realtimeSubscribeBody from '@/presentation/api/tables/realtime-subscribe.docs.md' with { type: 'file' }
import recordCommentFilesBody from '@/presentation/api/tables/record-comment-files.docs.md' with { type: 'file' }
import recordCommentsBody from '@/presentation/api/tables/record-comments.docs.md' with { type: 'file' }
import recordVersionsBody from '@/presentation/api/tables/record-versions.docs.md' with { type: 'file' }
import writeReceiptsBody from '@/presentation/api/tables/write-receipts.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/** The Records API articles on working together: versions, comments, live feeds, write receipts and presence. */
export const recordCollaborationArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'record-versions',
    title: 'Record Versions',
    description:
      'Bring a record back to an earlier version from its history, and name a version so it is easy to find again.',
    keywords: ['sovrium', 'restore version', 'label', 'history', 'undo'],
    order: 2441,
    sidebarLabel: 'Versions',
    body: recordVersionsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'record-comments',
    title: 'Record Comments',
    description:
      'The comment thread every record carries: post, edit and delete comments, mention a colleague, moderate, and track what each person read.',
    keywords: ['sovrium', 'comments', 'mentions', 'moderation', 'readTracking', 'unread'],
    order: 2442,
    sidebarLabel: 'Comments',
    body: recordCommentsBody,
    documents: [commentSchema],
    stories: [
      'US-RECORDS-API-RECORD-HISTORY-COMMENT-PERMISSION-ENFORCEMENT',
      'US-RECORDS-API-RECORD-HISTORY-COMMENT-READ-AND-UNREAD-STATE',
      'US-RECORDS-API-RECORD-HISTORY-COMMENT-WRITE',
    ],
  }),
  defineArticle({
    slug: 'record-comment-files',
    title: 'Comment Files and Counts',
    description:
      'Attach files to a record comment, download them, and count a record published comments, one record or many at once.',
    keywords: ['sovrium', 'comment attachments', 'comment count', 'files'],
    order: 2443,
    sidebarLabel: 'Comment Files',
    body: recordCommentFilesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'realtime-subscribe',
    title: 'Subscribing to Changes',
    description:
      "Follow a table's change feed from your own client over WebSocket or Server-Sent Events, and read the messages it pushes.",
    keywords: ['sovrium', 'WebSocket', 'SSE', 'change feed', 'subscribe', 'resync'],
    order: 2461,
    sidebarLabel: 'Subscribing',
    body: realtimeSubscribeBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'realtime-access',
    title: 'Realtime Access and Limits',
    description:
      'Who receives each change on a table feed, when the server closes a subscription and what to do then, and how many feeds one person may hold.',
    keywords: ['sovrium', 'realtime', '4401', '4001', 'subscription limits', 'heartbeat'],
    order: 2462,
    sidebarLabel: 'Realtime Access',
    body: realtimeAccessBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'write-receipts',
    title: 'Write Receipts',
    description:
      'The receipt every write answers with, naming the tables and records it changed, so a client refreshes exactly what moved.',
    keywords: [
      'sovrium',
      'X-Sovrium-Wrote',
      'X-Sovrium-Mutation-Id',
      'write generation',
      'receipt',
    ],
    order: 2463,
    sidebarLabel: 'Write Receipts',
    body: writeReceiptsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'page-presence',
    title: 'Page Presence',
    description:
      'Show who else is on a page or a record right now, as a row of avatars, and what happens when two people edit the same value at once.',
    keywords: ['sovrium', 'presence', 'avatars', 'conflict', 'collaboration'],
    order: 2464,
    sidebarLabel: 'Presence',
    body: pagePresenceBody,
    documents: [],
    stories: [],
  }),
]
