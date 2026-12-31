/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an administrator's own export leaves out until she signs in with her
 * passkey: her past conversations that may quote a file of the server
 * (`withheld-conversation-service.ts`), and what their agents remember of her,
 * since a remembered fact repeats what the agent answered.
 *
 * The export names the two sections it leaves out of, whether or not anything
 * was, so that it does not tell such a session that a conversation exists. The
 * files she sent, her activity and the names of the tools called stay: none of
 * them holds what a file contains.
 */

import {
  isConversationWithheld,
  type WithheldConversations,
} from '@/domain/models/app/agents/withheld-conversation-service'
import type { AccountExportResponse } from '@/domain/models/api/auth/account/account'

type ExportedConversation = AccountExportResponse['aiConversations'][number]

/** The sections something may be missing from. */
const SECTIONS_LEFT_OUT_OF = ['aiConversations', 'aiFacts'] as const

/** The export as her session is given it: whole when nothing is withheld from it. */
export const exportWithoutWithheld = (
  body: AccountExportResponse,
  withheld: WithheldConversations | undefined
): AccountExportResponse => {
  if (withheld === undefined) return body
  const isWithheld = ({ agentName, messages }: ExportedConversation): boolean =>
    isConversationWithheld(withheld, {
      agentName,
      calls: messages.flatMap((message) => message.toolCalls ?? []),
    })
  const agents = new Set([
    ...withheld.agents,
    ...body.aiConversations.filter(isWithheld).flatMap(({ agentName }) => agentName ?? []),
  ])
  return {
    ...body,
    aiConversations: body.aiConversations.filter((one) => !isWithheld(one)),
    aiFacts: body.aiFacts.filter((fact) => !agents.has(fact.agentName)),
    availableWithPasskey: SECTIONS_LEFT_OUT_OF,
  }
}
