/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useContext, type ReactElement } from 'react'
import { AgentTitlesContext, type AgentTitles } from './agent-titles-context'

/**
 * Draws `draw` with the names the app's agents are shown by: a renderer is a
 * plain function, and only a component reads a context.
 */
export function WithAgentTitles({
  draw,
}: {
  readonly draw: (titles: AgentTitles) => ReactElement
}): ReactElement {
  return draw(useContext(AgentTitlesContext))
}
