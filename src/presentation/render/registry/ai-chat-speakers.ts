/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { cn } from '@/presentation/design/class-merge'
import { computeMessageHeaderClasses } from '@/presentation/design/message-default-classes'
import type { AgentTitles } from './agent-titles-context'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

/**
 * Who speaks in an `ai-chat`, resolved on the server so the island only places
 * the words: every turn is named by its speaker for assistive technology, and
 * with `showNames` the name is also written above the turn, in the `name`
 * part's classes over the message header recipe.
 */
export interface AiChatSpeakers {
  /** The signed-in reader's account name, else the engine's « You »: never her email. */
  readonly reader?: string
  /** The agent's `embed.title`, else its name. */
  readonly agent?: string
  /** Present when the names are written above the turns: the name's classes. */
  readonly shown?: string
}

/**
 * The speakers of a chat with `agent`, read by `session`.
 *
 * @param input - the chat's agent, the reader's session, the app's agent
 *   titles, `showNames`, the `name` part's classes, and the word for a reader
 *   whose account has no name
 * @returns the speakers, each left out when unknown
 */
export const resolveAiChatSpeakers = (input: {
  readonly agent: string | undefined
  readonly session: SessionInfo | undefined
  readonly titles: AgentTitles
  readonly showNames: boolean
  readonly namePart: string | undefined
  /** The engine's word for the reader, in the page language (`aiChat.you`). */
  readonly you: string
}): AiChatSpeakers => {
  const reader = input.session === undefined ? undefined : input.session.name?.trim() || input.you
  const agent = input.agent === undefined ? undefined : (input.titles[input.agent] ?? input.agent)
  return {
    ...(reader !== undefined && reader !== '' && { reader }),
    ...(agent !== undefined && { agent }),
    ...(input.showNames && { shown: cn(computeMessageHeaderClasses(), input.namePart) }),
  }
}
