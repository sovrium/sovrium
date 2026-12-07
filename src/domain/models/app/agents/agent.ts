/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { codeOnAddressableAgentMessage } from './agent-reach-validation'
import { AgentApprovalSchema } from './approval'
import { AgentDefinitionSchema } from './definition'
import { AgentEmbedSchema } from './embed'
import { AgentKnowledgeSchema } from './knowledge'
import { AgentLimitsSchema } from './limits'
import { AgentMcpSchema } from './mcp'
import { AgentMemorySchema } from './memory'
import { AgentPermissionsSchema } from './permissions'
import { AgentScheduleSchema } from './schedule'
import { AgentSkillsSchema } from './skills'
import { AgentCapabilitiesSchema } from './tools'

/**
 * AgentSchema composes all agent sub-schemas into a single configuration.
 *
 * The definition properties (name, role, model, systemPrompt, etc.) are
 * inlined directly at the top level. Optional sub-configs (approval, tools,
 * limits, permissions, schedule) are nested under their respective keys.
 *
 * Requires `auth` to be configured in the app schema and `AI_PROVIDER` env var to be set.
 */
export const AgentSchema = Schema.Struct({
  ...AgentDefinitionSchema.fields,

  /** Human-in-the-loop approval workflow configuration */
  approval: Schema.optional(AgentApprovalSchema),

  /** What an unattended run may use; in a chat the agent uses the person's tables */
  tools: Schema.optional(AgentCapabilitiesSchema),

  /** Rate limits, token budgets, and concurrency caps */
  limits: Schema.optional(AgentLimitsSchema),

  /** Memory configuration (conversation history, knowledge retrieval, learned facts) */
  memory: Schema.optional(AgentMemorySchema),

  /** RBAC integration model (agent-as-user storage) */
  permissions: Schema.optional(AgentPermissionsSchema),

  /** Periodic execution configuration using cron expressions */
  schedule: Schema.optional(
    AgentScheduleSchema.annotate({
      description: 'Runs the agent on a recurring schedule, written as a cron expression.',
    })
  ),

  /** Knowledge data sources to embed for RAG-based retrieval */
  knowledge: Schema.optional(AgentKnowledgeSchema),

  /** MCP client configuration for external tool servers */
  mcp: Schema.optional(AgentMcpSchema),

  /** Skill directories the agent may load on demand (Agent Skills format) */
  skills: Schema.optional(AgentSkillsSchema),

  /** A chat widget on another website, for visitors who are not signed in */
  embed: Schema.optional(AgentEmbedSchema),
}).pipe(
  Schema.annotate({
    identifier: 'Agent',
    title: 'Agent Configuration',
    description:
      'Complete AI agent configuration including identity, model parameters, approval workflows, tool access, limits, permissions, and scheduling.',
  })
)

export type Agent = Schema.Schema.Type<typeof AgentSchema>

/**
 * The name of the built-in System Agent every app carries.
 *
 * Reserved: an operator may NOT declare an agent with this name. The System
 * Agent is not a declaration — it is built by the engine from the app itself
 * (a prompt describing the app, read-only tools over its tables) and it owns
 * the conversations no declared agent claimed. A declaration named `system`
 * would put two different agents, and two different row sets, behind one name
 * and one URL, so the name is refused at config validation instead.
 *
 * `default` is NOT reserved: it was the old name of the general-purpose view
 * and is an ordinary agent name again.
 *
 * Kept local to the schema on purpose: the runtime identity module owns the
 * constant the resolvers read, and the schema must not reach for runtime
 * behaviour to know which single name it refuses.
 */
const RESERVED_SYSTEM_AGENT_NAME = 'system'

/**
 * AgentsSchema is an array of agent configurations.
 *
 * Used as the type for the `agents` property on AppSchema.
 */
export const AgentsSchema = Schema.Array(AgentSchema).pipe(
  Schema.check(
    // The reservation is checked HERE, on the array, rather than on the name
    // inside `AgentDefinitionSchema`: `system` is legal kebab-case, so the
    // per-name pattern has no business rejecting it, and the collision it
    // creates is a collision with the built-in System Agent — not with any
    // other declaration.
    //
    // ORDER IS LOAD-BEARING: it precedes `isMinLength`. The trailing
    // `Schema.annotate` below lands on the LAST check, and a `makeFilter` has
    // no JSON Schema representation, so a filter in final position swallows the
    // title + description and the PUBLISHED schema silently loses them —
    // measured, not assumed. Keeping a representable check last preserves them.
    //
    // The code rule is checked here too, rather than on `AgentSchema`: a check
    // on the agent struct takes its `Agent` definition out of the published
    // schema (measured), and the array check already names the agent it refuses.
    Schema.makeFilter((agents) =>
      agents.some((agent) => agent.name === RESERVED_SYSTEM_AGENT_NAME)
        ? `Agent name '${RESERVED_SYSTEM_AGENT_NAME}' is reserved for the built-in System Agent every app carries. Rename this agent.`
        : agents.map(codeOnAddressableAgentMessage).find((message) => message !== undefined)
    ),
    Schema.isMinLength(1)
  ),
  Schema.annotate({
    identifier: 'Agents',
    title: 'Agents Configuration',
    description:
      'Array of AI agent configurations. At least one agent must be defined when the agents property is present. The name `system` is reserved for the built-in System Agent, which every app has without declaring it.',
  })
)

/** @public */
export type Agents = Schema.Schema.Type<typeof AgentsSchema>
