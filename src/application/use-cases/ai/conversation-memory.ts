/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  AiMemoryRepository,
  type AiMemoryConversationSummary,
  type AiMemoryDatabaseError,
  type AiMemoryMessage,
  type AiMemoryThread,
  type AiMessagePart,
  type AiMessageElicitation,
} from '@/application/ports/repositories/ai/ai-memory-repository'
import { deleteConversationAttachments } from '@/application/use-cases/ai/chat-attachments'
import { currentBranch } from '@/domain/models/app/agents/conversation-branch-service'
import {
  isConversationWithheld,
  type WithheldConversations,
} from '@/domain/models/app/agents/withheld-conversation-service'
import type {
  ChatAttachmentDatabaseError,
  ChatAttachmentRepository,
} from '@/application/ports/repositories/ai/chat-attachment-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { StorageError, StorageService } from '@/application/ports/services/storage-service'
import type { StoredToolCall } from '@/domain/models/app/agents/stored-tool-call-service'

/**
 * Application use-cases for durable AI chat memory.
 *
 * Each function is an `Effect.gen` program orchestrating the
 * `AiMemoryRepository` port — the presentation layer consumes them via
 * `Effect.runPromise`, the infrastructure layer supplies the live Drizzle
 * implementation. No direct database access happens here.
 */

/**
 * Persist a completed user/assistant chat exchange to durable storage,
 * upserting the conversation thread for `(userId, sessionId)`: below
 * `parentId` when the turn names the message it follows, else at the end of
 * the current branch.
 */
export const persistChatTurn = (input: {
  readonly userId: string
  readonly sessionId: string
  readonly userMessage: string
  readonly assistantReply: string
  readonly agentName?: string
  readonly model?: string
  readonly assistantElicitation?: AiMessageElicitation
  /** What the answer's turn ran, one line per call (`stored-tool-call-service.ts`). */
  readonly assistantToolCalls?: ReadonlyArray<StoredToolCall>
  readonly parentId?: string | undefined
  readonly ids?: { readonly question: string; readonly answer: string } | undefined
  readonly userParts?: ReadonlyArray<AiMessagePart>
}): Effect.Effect<void, AiMemoryDatabaseError, AiMemoryRepository | OrganizationBoundary> =>
  Effect.gen(function* () {
    const repo = yield* AiMemoryRepository
    yield* repo.recordTurn(input)
  }).pipe(Effect.withSpan('ai.persist-chat-turn'))

/** Whose thread is read, and what her session is not shown of her past conversations. */
interface ThreadRead {
  readonly userId: string
  readonly sessionId: string
  /** `undefined` when nothing is withheld; a required key, so no read forgets to say. */
  readonly withheld: WithheldConversations | undefined
}

/** The caller's thread, or none when she has none by that id or her session is not shown it. */
const readShownThread = (input: ThreadRead) =>
  Effect.gen(function* () {
    const repo = yield* AiMemoryRepository
    const thread = yield* repo.getThread({ userId: input.userId, sessionId: input.sessionId })
    if (thread === undefined) return undefined
    const { agentName, messages } = thread
    const calls = messages.flatMap((message) => message.toolCalls ?? [])
    return isConversationWithheld(input.withheld, { agentName, calls }) ? undefined : thread
  })

/**
 * Load the CURRENT branch of a `(userId, sessionId)` thread, in chronological
 * order: the history replayed to the model as prior turns. An edited question
 * or a regenerated answer has replaced what it was written in place of, so the
 * model never reads both. None for a thread the caller's session is not shown.
 */
export const loadChatHistory = (
  input: ThreadRead
): Effect.Effect<
  ReadonlyArray<AiMemoryMessage>,
  AiMemoryDatabaseError,
  AiMemoryRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const thread = yield* readShownThread(input)
    return thread === undefined ? [] : currentBranch(thread.messages)
  }).pipe(Effect.withSpan('ai.load-chat-history'))

/**
 * Load a `(userId, sessionId)` thread with EVERY message, every branch: what
 * the conversation routes read a branch, its siblings, or the message being
 * edited from. `undefined` when the caller owns no thread by that id, or when
 * her session is not shown it.
 */
export const loadConversationTree = (
  input: ThreadRead
): Effect.Effect<
  AiMemoryThread | undefined,
  AiMemoryDatabaseError,
  AiMemoryRepository | OrganizationBoundary
> => readShownThread(input).pipe(Effect.withSpan('ai.load-conversation-tree'))

/**
 * Write a new branch of a thread: `messages` below `parentId`, each following
 * the one before. An edited question is written below the edited message's
 * parent with its answer; a regenerated answer below its question. Answers the
 * ids written — none when the caller owns no thread by that id.
 */
export const recordConversationBranch = (input: {
  readonly userId: string
  readonly sessionId: string
  readonly parentId: string | null
  readonly messages: ReadonlyArray<{
    readonly role: 'user' | 'assistant'
    readonly content: string
    readonly parts?: ReadonlyArray<AiMessagePart> | undefined
    readonly toolCalls?: ReadonlyArray<StoredToolCall> | undefined
  }>
}): Effect.Effect<
  ReadonlyArray<string>,
  AiMemoryDatabaseError,
  AiMemoryRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const repo = yield* AiMemoryRepository
    return yield* repo.appendBranch(input)
  }).pipe(Effect.withSpan('ai.record-conversation-branch'))

/**
 * List the conversation threads owned by a user, most-recently-updated
 * first, optionally one agent's only, one page at a time, without those her
 * session is not shown, which are not counted either.
 */
export const listUserConversations = (input: {
  readonly userId: string
  readonly agentName?: string
  readonly withheld: WithheldConversations | undefined
  readonly limit: number
  readonly offset: number
}): Effect.Effect<
  {
    readonly conversations: ReadonlyArray<AiMemoryConversationSummary>
    readonly total: number
  },
  AiMemoryDatabaseError,
  AiMemoryRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const repo = yield* AiMemoryRepository
    return yield* repo.listConversations(input)
  }).pipe(Effect.withSpan('ai.list-user-conversations'))

/**
 * Delete a conversation thread and (by ON DELETE CASCADE) all its messages
 * Answers whether a thread was removed — `false` when
 * the caller owns no thread by that id, which the route answers as a 404.
 */
export const deleteUserConversation = (input: {
  readonly userId: string
  readonly sessionId: string
}): Effect.Effect<boolean, AiMemoryDatabaseError, AiMemoryRepository | OrganizationBoundary> =>
  Effect.gen(function* () {
    const repo = yield* AiMemoryRepository
    return yield* repo.deleteConversation(input)
  }).pipe(Effect.withSpan('ai.delete-user-conversation'))

/**
 * Apply the retention policy: delete every conversation owned by `userId`
 * whose `updatedAt` is older than `maxAgeDays` days, with the files sent in it
 * — their stored bytes and their rows, hard-deleted, as deleting the
 * conversation by hand does (S5). The files go first: a store that refuses a
 * delete fails the sweep before any conversation is removed, so the next sweep
 * asks again rather than leaving files no conversation holds.
 * Returns the number of threads removed.
 */
export const enforceRetentionPolicy = (input: {
  readonly userId: string
  readonly maxAgeDays: number
}): Effect.Effect<
  number,
  AiMemoryDatabaseError | ChatAttachmentDatabaseError | StorageError,
  AiMemoryRepository | OrganizationBoundary | ChatAttachmentRepository | StorageService
> =>
  Effect.gen(function* () {
    const repo = yield* AiMemoryRepository
    const expired = yield* repo.listExpired(input)
    yield* Effect.forEach(
      expired,
      (sessionId) => deleteConversationAttachments({ userId: input.userId, sessionId }),
      { discard: true }
    )
    return yield* repo.purgeExpired(input)
  }).pipe(Effect.withSpan('ai.enforce-retention-policy'))
