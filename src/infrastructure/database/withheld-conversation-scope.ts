/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, eq, exists, isNull, notExists, notInArray, or, sql } from 'drizzle-orm'
import { COMPUTER_TOOL_PREFIX } from '@/domain/models/app/agents/computer-agent-validation'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import {
  aiConversations as conversationsPg,
  aiMessages as messagesPg,
} from '@/infrastructure/database/drizzle/schema/ai'
import {
  aiConversations as conversationsSqlite,
  aiMessages as messagesSqlite,
} from '@/infrastructure/database/drizzle/schema-sqlite/ai'
import type { WithheldConversations } from '@/domain/models/app/agents/withheld-conversation-service'
import type { PortableDb } from '@/infrastructure/database'

/**
 * The messages of the conversation at hand in which a `computer.*` call was made.
 *
 * A message's calls are read as the text of their column. PostgreSQL writes a
 * space after a key and SQLite none, hence the two patterns; a quote inside a
 * stored value is escaped, so neither matches what somebody typed.
 */
const fileCallsIn = (db: PortableDb) => {
  const conversations = resolveDialectSchema(conversationsPg, conversationsSqlite)
  const messages = resolveDialectSchema(messagesPg, messagesSqlite)
  const calls = sql`CAST(${messages.toolCalls} AS TEXT)`
  return db
    .select({ id: messages.id })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversations.id),
        or(
          sql`${calls} LIKE ${`%"name": "${COMPUTER_TOOL_PREFIX}%`}`,
          sql`${calls} LIKE ${`%"name":"${COMPUTER_TOOL_PREFIX}%`}`
        )
      )
    )
}

/** The agents a `computer.*` call was made with in one of this person's conversations. */
export const agentsThatReadFilesFor = async (
  db: PortableDb,
  userId: string
): Promise<ReadonlyArray<string>> => {
  const conversations = resolveDialectSchema(conversationsPg, conversationsSqlite)
  const rows = await db
    .selectDistinct({ agentName: conversations.agentName })
    .from(conversations)
    .where(and(eq(conversations.userId, userId), exists(fileCallsIn(db))))
  return rows.flatMap(({ agentName }) => agentName ?? [])
}

/**
 * The rows of `ai_conversations` a session is shown when some are withheld
 * from it: the SQL form of `isConversationWithheld`, so that a page and its
 * total leave out the same ones. `undefined` when nothing is withheld.
 */
export const shownConversations = (db: PortableDb, withheld: WithheldConversations | undefined) => {
  if (withheld === undefined) return undefined
  const conversations = resolveDialectSchema(conversationsPg, conversationsSqlite)
  return and(
    withheld.agents.length === 0
      ? undefined
      : or(
          isNull(conversations.agentName),
          notInArray(conversations.agentName, [...withheld.agents])
        ),
    notExists(fileCallsIn(db))
  )
}
