/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createContext } from 'react'
import type { App } from '@/domain/models/app'

/**
 * The name each agent of the app is shown by, keyed by the agent's `name`: its
 * `embed.title`, else its `name`. An `ai-chat` names the agent's turns by it.
 */
export type AgentTitles = Readonly<Record<string, string>>

/** The titles of `agents`, for {@link AgentTitlesContext}. */
export const agentTitlesOf = (agents: App['agents']): AgentTitles =>
  Object.fromEntries((agents ?? []).map((agent) => [agent.name, agent.embed?.title ?? agent.name]))

export const AgentTitlesContext = createContext<AgentTitles>({})
