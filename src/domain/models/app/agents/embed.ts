/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * Agent Embed
 *
 * Lets an agent be opened as a chat widget on another website, by the launcher
 * script the engine serves at `/agents/embed.js`. The config says WHICH agents
 * may travel; the deployment says WHERE, with `SOVRIUM_AGENT_EMBED_ORIGINS`, as
 * a form embed does: either half missing, no other site may frame the agent.
 *
 * An embedded agent answers visitors who are not signed in, so its tools may
 * only read, and only tables everyone may read; its conversations name nobody.
 * The rules are checked when the config is read.
 */
export const AgentEmbedSchema = Schema.Struct({
  enabled: Schema.Boolean.annotate({
    description:
      'Lets the agent be opened as a chat widget on another website by the launcher script `/agents/embed.js`. The sites allowed to show it are named by the operator in `SOVRIUM_AGENT_EMBED_ORIGINS`; until one is named, no other site may frame it. An embedded agent answers visitors who are not signed in.',
  }),
  title: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description: 'The title shown at the top of the widget.',
        defaultNote: "the agent's name",
        examples: ['Ask the bakery'],
      }),
      Schema.check(Schema.isMinLength(1), Schema.isMaxLength(60))
    )
  ),
  greeting: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description: 'The first message the widget shows, before the visitor writes.',
        defaultNote: 'none',
        examples: ['Hello! Ask me about our opening hours or today’s bread.'],
      }),
      Schema.check(Schema.isMinLength(1), Schema.isMaxLength(500))
    )
  ),
}).annotate({
  identifier: 'AgentEmbed',
  title: 'Agent Embed',
  description:
    'Lets the agent be opened as a chat widget on another website, for visitors who are not signed in.',
})

/** @public */
export type AgentEmbed = Schema.Schema.Type<typeof AgentEmbedSchema>
