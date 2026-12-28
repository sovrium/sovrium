/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, asc, count, desc, eq, lt } from 'drizzle-orm'
import {
  AiMemoryDatabaseError,
  AiMemoryRepository,
} from '@/application/ports/repositories/ai/ai-memory-repository'
import {
  currentLeaf,
  nextInstant,
  type BranchNode,
} from '@/domain/models/app/agents/conversation-branch-service'
import { writeWhileOrganizationOpen } from '@/infrastructure/database/account-hold'
import {
  elicitationOf,
  partsOf,
  storedCallsOf,
  toToolCalls,
} from '@/infrastructure/database/ai-message-codec'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import {
  aiConversations as aiConversationsPg,
  aiMessages as aiMessagesPg,
} from '@/infrastructure/database/drizzle/schema/ai'
import {
  aiConversations as aiConversationsSqlite,
  aiMessages as aiMessagesSqlite,
} from '@/infrastructure/database/drizzle/schema-sqlite/ai'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import {
  organizationOfOwnedRow,
  ownedOrNobodys,
} from '@/infrastructure/database/table-queries/statement/owned-rows'
import {
  layerWithinOrganization,
  type MembersWithinBoundary,
  type TenantDialect,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'
import {
  agentsThatReadFilesFor,
  shownConversations,
} from '@/infrastructure/database/withheld-conversation-scope'
import { devTimelineCreatedAt, onDevTimeline } from '@/infrastructure/process/server-boot-instant'
import type {
  AiMemoryMessage,
  AiMemoryThread,
  AiMessageElicitation,
  AiMessagePart,
} from '@/application/ports/repositories/ai/ai-memory-repository'
import type { StoredToolCall } from '@/domain/models/app/agents/stored-tool-call-service'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { PortableQueries } from '@/infrastructure/database/drizzle/portable-db'

const aiConversations = resolveDialectSchema(aiConversationsPg, aiConversationsSqlite)
const aiMessages = resolveDialectSchema(aiMessagesPg, aiMessagesSqlite)

/** A new conversation's stamps on a pinned host; the columns' defaults otherwise. */
const openedOnDevTimeline = () => {
  const { createdAt } = devTimelineCreatedAt()
  return createdAt === undefined ? {} : { createdAt, updatedAt: createdAt }
}

const failed = (cause: unknown) => new AiMemoryDatabaseError({ cause })

/** Wrap a DB promise, adapting failures to AiMemoryDatabaseError. */
const wrap = makeDbWrap(failed)

/** A conversation's title: its first user message, cut to 60 characters. */
const deriveTitle = (firstMessage: string): string => {
  const trimmed = firstMessage.trim()
  if (trimmed.length === 0) return 'New conversation'
  return trimmed.length > 60 ? `${trimmed.slice(0, 57)}...` : trimmed
}

/** Her own conversations, held in the organisation she works in. */
const hers = (dialect: TenantDialect, userId: string) =>
  and(eq(aiConversations.userId, userId), ownedOrNobodys(dialect, aiConversations.organizationId))

/**
 * Resolve the conversation row id for a `(userId, sessionId)` thread,
 * creating the row on first use. `firstMessage` seeds the auto-generated
 * title; `agentName` distinguishes per-agent threads.
 *
 * On every call the conversation's `updatedAt` is bumped so the retention
 * sweep and the most-recently-updated ordering both observe live activity.
 */
const ensureConversation = async (
  db: PortableQueries,
  dialect: TenantDialect,
  input: {
    readonly userId: string
    readonly sessionId: string
    readonly firstMessage: string
    readonly agentName: string | undefined
  }
): Promise<string> => {
  const existing = await db
    .select({ id: aiConversations.id })
    .from(aiConversations)
    .where(and(hers(dialect, input.userId), eq(aiConversations.sessionId, input.sessionId)))
    .limit(1)
  const found = existing[0]
  if (found !== undefined) {
    return db
      .update(aiConversations)
      .set({ updatedAt: onDevTimeline() })
      .where(eq(aiConversations.id, found.id))
      .then(() => found.id)
  }
  const [created] = await db
    .insert(aiConversations)
    .values({
      ...organizationOfOwnedRow(dialect),
      userId: input.userId,
      sessionId: input.sessionId,
      title: deriveTitle(input.firstMessage),
      ...(input.agentName !== undefined ? { agentName: input.agentName } : {}),
      ...openedOnDevTimeline(),
    })
    .returning({ id: aiConversations.id })
  // `returning()` always yields the inserted row; the fallback keeps the
  // function total against unexpected driver behaviour.
  return created?.id ?? ''
}

/**
 * The conversation row of the caller's `(userId, sessionId)` thread, or
 * `undefined` when she owns none by that id.
 */
const ownedConversation = async (
  db: PortableDb,
  dialect: TenantDialect,
  userId: string,
  sessionId: string
): Promise<{ readonly id: string; readonly agentName: string | null } | undefined> =>
  db
    .select({ id: aiConversations.id, agentName: aiConversations.agentName })
    .from(aiConversations)
    .where(and(hers(dialect, userId), eq(aiConversations.sessionId, sessionId)))
    .limit(1)
    .then((rows) => rows[0])

/** Every message of one conversation, every branch, oldest first. */
const messagesOf = async (
  db: PortableDb,
  conversationId: string
): Promise<ReadonlyArray<AiMemoryMessage>> =>
  db
    .select({
      id: aiMessages.id,
      parentId: aiMessages.parentId,
      role: aiMessages.role,
      content: aiMessages.content,
      status: aiMessages.status,
      createdAt: aiMessages.createdAt,
      toolCalls: aiMessages.toolCalls,
      parts: aiMessages.parts,
    })
    .from(aiMessages)
    .where(eq(aiMessages.conversationId, conversationId))
    .orderBy(asc(aiMessages.createdAt), asc(aiMessages.id))
    .then((rows) =>
      rows.map(({ toolCalls, parts, ...row }) => ({
        ...row,
        ...elicitationOf(toolCalls),
        ...storedCallsOf(toolCalls),
        ...partsOf(parts),
      }))
    )

/**
 * The tree of one conversation without its text: what deciding where a write
 * goes and when it is stamped needs, so a turn on a long thread does not read
 * every message back.
 */
const branchNodesOf = async (
  db: PortableQueries,
  conversationId: string
): Promise<ReadonlyArray<BranchNode & { readonly role: string }>> =>
  db
    .select({
      id: aiMessages.id,
      parentId: aiMessages.parentId,
      role: aiMessages.role,
      createdAt: aiMessages.createdAt,
    })
    .from(aiMessages)
    .where(eq(aiMessages.conversationId, conversationId))

/** One message of a chain {@link insertChain} writes. */
interface ChainMessage {
  /** The id to write the message under; minted here when absent. */
  readonly id?: string | undefined
  readonly role: 'user' | 'assistant'
  readonly content: string
  readonly model?: string | undefined
  /** A question the message asked that was cancelled, kept in its `tool_calls`. */
  readonly elicitation?: AiMessageElicitation | undefined
  /** On an answer: the calls its turn ran, one line each. */
  readonly toolCalls?: ReadonlyArray<StoredToolCall> | undefined
  /** A user message sent as parts: its parts, as references. */
  readonly parts?: ReadonlyArray<AiMessagePart> | undefined
}

/**
 * Write `chain` below `parentId`, each message following the one before it.
 *
 * Ids are minted here, not left to the column default, because each message
 * names the one before it as its parent. `created_at` is stamped EXPLICITLY,
 * one millisecond apart and after every message already in the conversation,
 * rather than left to the column default: the default gives a batch the SAME
 * instant (Postgres' `now()` is the transaction timestamp; two `new Date()`
 * calls land in one millisecond), and every reader orders by `created_at`.
 * Ordering belongs in the data — the answer happens after the question, and a
 * new sibling is the newest of its siblings, which is what makes it current.
 */
const insertChain = async (
  db: PortableQueries,
  conversationId: string,
  write: {
    readonly parentId: string | null
    readonly chain: ReadonlyArray<ChainMessage>
    /** The conversation's messages as they stand ({@link branchNodesOf}). */
    readonly existing: ReadonlyArray<BranchNode>
  }
): Promise<ReadonlyArray<string>> => {
  const { parentId, chain, existing } = write
  if (chain.length === 0) return []
  // A pinned development host stamps its messages on its timeline, in order.
  const firstAt = nextInstant(existing, onDevTimeline().getTime())
  const ids = chain.map((message) => message.id ?? crypto.randomUUID())
  const rows = chain.map((message, index) => ({
    id: ids[index] ?? crypto.randomUUID(),
    conversationId,
    parentId: index === 0 ? parentId : (ids[index - 1] ?? null),
    role: message.role,
    content: message.content,
    status: 'complete',
    createdAt: new Date(firstAt + index),
    ...(message.model !== undefined ? { model: message.model } : {}),
    ...(message.parts !== undefined ? { parts: message.parts } : {}),
    ...toToolCalls(message.elicitation, message.toolCalls),
  }))
  await db.insert(aiMessages).values(rows)
  return ids
}

const members: MembersWithinBoundary<typeof AiMemoryRepository> = {
  recordTurn: (db, dialect) => (turn) =>
    writeWhileOrganizationOpen(
      { client: db, dialect },
      async (held): Promise<void> => {
        const { userId, sessionId, agentName, userMessage, ids } = turn
        const thread = { userId, sessionId, firstMessage: userMessage, agentName }
        const conversationId = await ensureConversation(held, dialect, thread)
        // A new turn continues the branch it was asked on: below the message it
        // names when that message is an ANSWER of this thread (never another
        // thread's, and never a question, which would chain two questions), else
        // the thread's CURRENT branch.
        const existing = await branchNodesOf(held, conversationId)
        const named = existing.find(({ id, role }) => id === turn.parentId && role === 'assistant')
        await insertChain(held, conversationId, {
          parentId: named?.id ?? currentLeaf(existing)?.id ?? null,
          chain: [
            { id: ids?.question, role: 'user', content: userMessage, parts: turn.userParts },
            {
              id: ids?.answer,
              role: 'assistant',
              content: turn.assistantReply,
              model: turn.model,
              elicitation: turn.assistantElicitation,
              toolCalls: turn.assistantToolCalls,
            },
          ],
          existing,
        })
      },
      failed
    ),

  getThread:
    (db, dialect) =>
    ({ userId, sessionId }) =>
      wrap(async (): Promise<AiMemoryThread | undefined> => {
        const conversation = await ownedConversation(db, dialect, userId, sessionId)
        if (conversation === undefined) return undefined
        return {
          agentName: conversation.agentName,
          messages: await messagesOf(db, conversation.id),
        }
      }),

  appendBranch:
    (db, dialect) =>
    ({ userId, sessionId, parentId, messages }) =>
      wrap(async (): Promise<ReadonlyArray<string>> => {
        const conversation = await ownedConversation(db, dialect, userId, sessionId)
        if (conversation === undefined) return []
        const ids = await insertChain(db, conversation.id, {
          parentId,
          chain: messages,
          existing: await branchNodesOf(db, conversation.id),
        })
        await db
          .update(aiConversations)
          .set({ updatedAt: onDevTimeline() })
          .where(eq(aiConversations.id, conversation.id))
        return ids
      }),

  listConversations:
    (db, dialect) =>
    ({ userId, agentName, withheld, limit, offset }) =>
      wrap(async () => {
        const scope = and(
          hers(dialect, userId),
          agentName === undefined ? undefined : eq(aiConversations.agentName, agentName),
          shownConversations(db, withheld)
        )
        const page = db
          .select({
            id: aiConversations.id,
            sessionId: aiConversations.sessionId,
            title: aiConversations.title,
            agentName: aiConversations.agentName,
            createdAt: aiConversations.createdAt,
            updatedAt: aiConversations.updatedAt,
          })
          .from(aiConversations)
          .where(scope)
          .orderBy(desc(aiConversations.updatedAt), desc(aiConversations.id))
          .limit(limit)
          .offset(offset)
        // One after the other: a request path on the shared pool.
        const conversations = await page
        const totals = await db.select({ total: count() }).from(aiConversations).where(scope)
        return { conversations, total: Number(totals[0]?.total ?? 0) }
      }),

  listAgentsThatReadFiles: (db) => (input) => wrap(() => agentsThatReadFilesFor(db, input.userId)),

  deleteConversation:
    (db, dialect) =>
    ({ userId, sessionId }) =>
      wrap(() =>
        db
          .delete(aiConversations)
          .where(and(hers(dialect, userId), eq(aiConversations.sessionId, sessionId)))
          .returning({ id: aiConversations.id })
          .then((removed) => removed.length > 0)
      ),

  listExpired:
    (db, dialect) =>
    ({ userId, maxAgeDays }) =>
      wrap(async () => {
        const cutoff = new Date(onDevTimeline().getTime() - maxAgeDays * 24 * 60 * 60 * 1000)
        const expired = await db
          .select({ sessionId: aiConversations.sessionId })
          .from(aiConversations)
          .where(and(hers(dialect, userId), lt(aiConversations.updatedAt, cutoff)))
        return expired.flatMap((row) => (row.sessionId === null ? [] : [row.sessionId]))
      }),

  purgeExpired:
    (db, dialect) =>
    ({ userId, maxAgeDays }) =>
      wrap(async () => {
        const cutoff = new Date(onDevTimeline().getTime() - maxAgeDays * 24 * 60 * 60 * 1000)
        const removed = await db
          .delete(aiConversations)
          .where(and(hers(dialect, userId), lt(aiConversations.updatedAt, cutoff)))
          .returning({ id: aiConversations.id })
        return removed.length
      }),
}

/**
 * AI Memory Repository Implementation (Drizzle).
 *
 * Persists chat turns to `system.ai_conversations` / `system.ai_messages`.
 * `ai_messages.conversation_id` has `ON DELETE CASCADE`, so deleting a
 * conversation removes all its messages without an explicit message delete.
 */
export const AiMemoryRepositoryLive = layerWithinOrganization(AiMemoryRepository, members)
