/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Layer } from 'effect'
import { RefinementPacingLive } from '@/infrastructure/ai/refinement-pacing-live'
import { LinkPreviewReaderLive } from '@/infrastructure/egress/link-preview-reader-live'
import { CommentChangeFeedLive } from '@/infrastructure/realtime/comment-change-feed-live'
import { RecordChangeFeedLive } from '@/infrastructure/realtime/record-change-feed-live'
import { WriteGenerationsLive } from '@/infrastructure/server/cache/write-generations'
import { RecordWebhookDispatcherLive } from '@/infrastructure/webhooks/record-webhook-dispatcher-live'
import { WebhookDeliveryLogLive } from '@/infrastructure/webhooks/webhook-delivery-log-live'
import { AiComputeStatusRepositoryLive } from './repositories/ai/ai-compute-status-repository-live'
import { RecordTranslationMemoryRepositoryLive } from './repositories/ai/record-translation-memory-repository-live'
import { ActivityRepositoryLive } from './repositories/analytics/activity-repository-live'
import { AuthRepositoryLive } from './repositories/auth/auth-repository-live'
import { UserDirectoryRepositoryLive } from './repositories/auth/user-directory-repository-live'
import { CommentAttachmentRepositoryLive } from './repositories/comment-attachment-repository-live'
import { CommentRepositoryLive } from './repositories/comment-repository-live'
import { BatchRepositoryLive } from './repositories/tables/batch-repository-live'
import { DataSourceRepositoryLive } from './repositories/tables/data-source-repository-live'
import { TableRepositoryLive } from './repositories/tables/table-repository-live'

/**
 * Composite layer providing all table-related repository implementations
 *
 * Import this single layer in presentation routes to satisfy
 * all table, batch, comment, and activity repository requirements — plus the
 * auth repository, which a record read uses to name the accounts its `user`
 * fields store (the `_display` label of a user field) — and the user
 * directory, which names the people a comment mentions and narrows them to the
 * record's readers — and the live record-change feed, so every runtime that can
 * write a record announces it on the change stream — and the webhook
 * dispatcher, so the same runtimes fire the table's webhooks.
 *
 * @example
 * ```typescript
 * runEffect(c, program.pipe(Effect.provide(TableLive)), schema)
 * ```
 */
export const TableLive = Layer.mergeAll(
  TableRepositoryLive,
  BatchRepositoryLive,
  CommentRepositoryLive,
  // The files of comments, read with their threads and deleted with them.
  CommentAttachmentRepositoryLive,
  ActivityRepositoryLive,
  DataSourceRepositoryLive,
  AuthRepositoryLive,
  UserDirectoryRepositoryLive,
  RecordChangeFeedLive,
  // The per-table write generations a write bumps before it is announced and answered.
  WriteGenerationsLive,
  // The live comment feed a comment's post, edit, delete and moderation announce on.
  CommentChangeFeedLive,
  // The link previews a stored message asks for, read in the background.
  LinkPreviewReaderLive,
  // The table webhooks every record write fires, through the durable outbox.
  RecordWebhookDispatcherLive,
  // The delivery log the webhook management routes read and resend through.
  WebhookDeliveryLogLive,
  // The AI-compute status store: the `_aiCompute` read projection on record
  // reads, and the write-phase signal every record write sends.
  AiComputeStatusRepositoryLive,
  // The pace those refinements reach the provider at, held by the server.
  RefinementPacingLive,
  // The AI translation step's memory of what it wrote, hashes only.
  RecordTranslationMemoryRepositoryLive
)
