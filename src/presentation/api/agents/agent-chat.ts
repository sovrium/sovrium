/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Agent-aware variant of the generic `POST /api/ai/chat` endpoint.
 *
 * When the chat request body carries an `agent` field naming an entry in
 * `app.agents[]`, the chat turn is bound to that agent's configuration:
 *
 *  - an AI agent prompt spec: the agent's `systemPrompt` is sent as the
 *    `system` message to the AI provider (and verbatim per agent — two agents
 *    with distinct prompts produce distinct system messages).
 *  - an AI agent prompt spec: the agent's `model` override is sent;
 *    when omitted, the platform default (`AI_MODEL`) is used.
 *  - an AI agent prompt spec: the agent's `temperature` override is
 *    sent; when omitted, the env default (`AI_TEMPERATURE`) is used, if any.
 *  - an AI agent prompt spec: auto-generated table context (one line
 *    per table its tools read for the person chatting, with the fields she
 *    may read) is appended AFTER the agent prompt so the LLM knows which data
 *    surfaces it may reason about.
 *  - `{{appName}}` / `{{userRole}}` template variables in the agent prompt
 *    are resolved before delivery; `{{userRole}}` is the role of the person
 *    chatting, since in a chat the agent acts as her.
 *  - the resolved system prompt is NEVER echoed back
 *    in the JSON response — only the model's `reply` is returned.
 *
 * TRANSPORT: this module resolves the agent BINDING only — it performs no
 * provider round-trip. The turn is dispatched by `ai-chat.ts` through the
 * `AiService` port, exactly like a generic turn.
 *
 * It does not `fetch` `${baseUrl}/chat/completions` directly, and the per-agent
 * `model` / `temperature` overrides are no reason to. `ChatInput` carries
 * `model`, `temperature`, `maxTokens` and `tools`, so the port puts every
 * override on the wire; and hard-coding the OpenAI-compatible path would make
 * the agent path unreachable on Ollama — the sovereignty-default provider —
 * which serves chat at the native `/api/chat`. There is no `OLLAMA_BASE_URL` an operator can set
 * that satisfies both a hard-coded `/chat/completions` and the native
 * `/api/chat`: one of the two always 404s. Only the port knows which shape a
 * provider speaks.
 *
 * Going through the port also earns the agent path the three things the raw
 * fetch structurally could not have: the tool-EXECUTION loop (it read replies
 * via `choices[0].message.content`, which is empty on a `tool_calls` reply, so
 * every tool call was silently dropped — an AI agent tools spec), a populated
 * `actions[]` instead of a hard-coded `[]`, and durable turns attributed to
 * the agent that produced them.
 */

import {
  isActionRefusedToCaller,
  isCallerDeniedAgentAction,
  isRecordAction,
  RECORD_ACTIONS,
} from '@/domain/models/app/agents/agent-gate-validation'
import { isSystemAgentName } from '@/domain/models/app/agents/agent-identity'
import { buildAgentActionTools } from '@/domain/models/app/agents/agent-turn-service'
import {
  buildSystemAgent,
  type SystemAgentTable,
} from '@/domain/models/app/agents/system-agent-service'
import { resolveAgentTemperature } from '@/presentation/api/runtime/agent-ai-config'
import type { AgentCaller } from '@/application/ports/services/agent-approval-store'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'
import type { App } from '@/domain/models/app'
import type { Agent } from '@/domain/models/app/agents/agent'
import type { ChatToolDefinition } from '@/domain/models/app/agents/ai-chat-tools'

/**
 * Resolve `{{appName}}` and `{{userRole}}` template variables in an agent's
 * system prompt; `userRole` is the role of the person the turn answers.
 * Unknown `{{...}}` tokens are left intact so a typo surfaces to the prompt
 * author rather than being silently dropped.
 */
const resolveTemplateVariables = (prompt: string, app: App, userRole: string): string =>
  prompt.replaceAll('{{appName}}', app.name).replaceAll('{{userRole}}', userRole)

/**
 * The tables, and the fields of each, an agent-bound turn describes to its
 * model: the ones its tools may read for the person it answers.
 */
export interface DescribedTable {
  readonly name: string
  readonly readableColumns: ReadonlyArray<string>
}

/**
 * Build the one-line-per-table context block appended after the agent prompt.
 * Returns an empty string when no table is described.
 *
 * `tables` is the set the turn's tools read (`toToolCallTables`, for the
 * person chatting): a table she does not list and a field she may not read
 * are absent, so the prompt and the tool list never name different tables or
 * columns. The agent's `tools.tables` is not read: it binds unattended runs.
 */
const buildTableContext = (tables: ReadonlyArray<DescribedTable>): string => {
  if (tables.length === 0) return ''
  const lines = tables.map(
    (table) => `- ${table.name} (fields: ${table.readableColumns.join(', ')})`
  )
  return ['Available data tables:', ...lines].join('\n')
}

/**
 * Compose the effective system prompt delivered to the AI provider:
 * the agent's (template-resolved) prompt followed by auto-generated table
 * context. Either part may be empty; the join collapses blank segments so an
 * empty agent prompt yields just the table context.
 */
const buildAgentSystemPrompt = (app: App, agent: Agent, person: AnsweredPerson): string => {
  const resolvedPrompt = resolveTemplateVariables(agent.systemPrompt, app, person.userRole)
  const tableContext = buildTableContext(person.tables)
  return [resolvedPrompt, tableContext].filter((part) => part.trim().length > 0).join('\n\n')
}

/**
 * The tables each action of a declared agent names to its model. Answering a
 * person (`caller`), a record action names the tables she may reach with it
 * herself, whatever the agent's `tools.tables` lists: one her chat tools list
 * (`listed`), or for `record.create` any she may create in — never a table the
 * records API answers her as unknown. With no one to answer, the agent's
 * `tools.tables`.
 */
const actionTablesFor =
  (
    agent: Agent,
    app: App | undefined,
    caller: AgentCaller | undefined,
    listed: ReadonlySet<string>
  ) =>
  (action: string): ReadonlyArray<string> => {
    if (caller === undefined) return agent.tools?.tables ?? []
    return (app?.tables ?? [])
      .map((table) => table.name)
      .filter(
        (table) =>
          (action === 'record.create' || listed.has(table)) &&
          !isCallerDeniedAgentAction({ action, table, caller: caller.grantOn(table) }, app)
      )
  }

/**
 * The agent as a turn offers it to its model. Answering a person, it acts as
 * her: it offers each record action she may use on at least one of her tables
 * (the chat's data tools), whatever its `tools.actions` lists, and its other
 * actions as declared, less those no person may set in motion
 * (`isActionRefusedToCaller`), so the model is never told of a tool it could
 * only be refused. With no one to answer, unchanged.
 */
const agentOfferedTo = (
  agent: Agent,
  caller: AgentCaller | undefined,
  tablesFor: (action: string) => ReadonlyArray<string>
): Agent => {
  if (caller === undefined) return agent
  const records = RECORD_ACTIONS.filter((action) => tablesFor(action).length > 0)
  const others = (agent.tools?.actions ?? []).filter(
    (action) => !isRecordAction(action) && !isActionRefusedToCaller(action)
  )
  return { ...agent, tools: { ...agent.tools, actions: [...records, ...others] } }
}

/**
 * The agent's action tools for one chat turn: the actions it may offer the
 * person it answers ({@link agentOfferedTo}), each naming the tables she may
 * reach with it ({@link actionTablesFor}).
 */
export const agentActionToolsFor = (
  agent: Agent,
  app: App | undefined,
  caller: AgentCaller | undefined,
  listed: ReadonlySet<string>
): readonly ChatToolDefinition[] => {
  const tablesFor = actionTablesFor(agent, app, caller, listed)
  return buildAgentActionTools(agentOfferedTo(agent, caller, tablesFor), tablesFor)
}

/**
 * Default temperature applied when neither the agent nor the `AI_TEMPERATURE`
 * env var specifies one — a balanced value for chat-style completions. The
 * chat path always sends a temperature on the wire,
 * so this is the fallback handed to {@link resolveAgentTemperature}.
 */
const DEFAULT_TEMPERATURE = 0.7

/**
 * Everything an agent-bound turn contributes on top of a generic one: the
 * composed system prompt, the per-agent provider overrides, and the agent's
 * name (for its limits and for durable attribution). Deliberately data, not behaviour — the dispatch itself is the
 * generic path's, unchanged.
 */
export interface AgentTurnBinding {
  /** The agent's declared name — RBAC role source and attribution key. */
  readonly name: string
  /**
   * The agent's declared role: the key of its rate limit and of the approver
   * level of a call it holds. In a chat its tools read as the person instead.
   */
  readonly role: string
  /** Agent prompt + auto-generated table context, template-resolved. */
  readonly systemPrompt: string
  /** The instance model (`AI_MODEL`), when set; else the provider default answers. */
  readonly model?: string
  /** Effective temperature — always defined, so it always reaches the wire. */
  readonly temperature: number
  /** Per-agent output-token cap, when declared. */
  readonly maxTokens?: number
  /**
   * `true` for the built-in System Agent only. It changes three things, each
   * because the System Agent is the caller's own read-only assistant rather
   * than a configured actor:
   *
   *  - it takes no actions: its tools are the caller's table lookups alone;
   *  - it replays the session's history like the generic chat does (it has no
   *    fact memory to re-learn from a replay);
   *  - its turns persist UNATTRIBUTED (`agent_name IS NULL`), which is the row
   *    set its admin conversation view is defined as.
   */
  readonly builtIn?: true
}

/**
 * The declared agent `agentName` names, or `undefined` when the app declares
 * none by that name (the caller maps that onto HTTP 404). The built-in System
 * Agent is not a declared one.
 */
export const findDeclaredAgent = (app: App, agentName: string): Agent | undefined =>
  isSystemAgentName(agentName)
    ? undefined
    : app.agents?.find((candidate) => candidate.name === agentName)

/**
 * The person a chat turn with a declared agent answers, as its prompt names
 * her: her role (`{{userRole}}`, empty for a visitor signed in to nothing) and
 * the tables her tools read for this turn ({@link DescribedTable}).
 */
export interface AnsweredPerson {
  readonly userRole: string
  readonly tables: ReadonlyArray<DescribedTable>
}

/**
 * Resolve the binding for a turn with the declared `agent`, answering
 * `person`.
 *
 * The composed system prompt is never echoed back in the response
 * — it is an input to the provider call only.
 */
export const resolveAgentTurnBinding = (
  app: App,
  agent: Agent,
  person: AnsweredPerson,
  env: ProcessEnvShape
): AgentTurnBinding => {
  // Deliberately NOT `resolveAgentModel`: that helper ends in a hard-coded
  // `'mock-model'`, which the raw-fetch path needed because it always had to put
  // SOME model on the wire. Through the port an absent model means "use the
  // provider's own default" (`llama3.1` on Ollama, the configured default on a
  // cloud provider) — strictly better than shipping a model name no real
  // provider serves. An agent declares no model: the operator's `AI_MODEL` decides.
  const model = env['AI_MODEL']
  return {
    name: agent.name,
    role: agent.role,
    systemPrompt: buildAgentSystemPrompt(app, agent, person),
    temperature: resolveAgentTemperature(agent, DEFAULT_TEMPERATURE, env),
    ...(model !== undefined && { model }),
    ...(agent.maxTokens !== undefined && { maxTokens: agent.maxTokens }),
  }
}

/**
 * The binding for a turn addressed to the built-in System Agent.
 *
 * `readableTables` are the tables (and readable columns) the CALLER may read —
 * the same RBAC-scoped set its tools are built from — so the prompt and the
 * tool list can never name different tables or columns. Model and temperature follow the platform defaults
 * (`AI_MODEL`, `AI_TEMPERATURE`): the System Agent declares no override.
 */
export const resolveSystemAgentTurnBinding = (
  app: App,
  readableTables: ReadonlyArray<DescribedTable>,
  env: ProcessEnvShape
): AgentTurnBinding => {
  const tables: ReadonlyArray<SystemAgentTable> = readableTables.map((table) => ({
    name: table.name,
    fields: table.readableColumns.map((name) => ({ name })),
  }))
  const agent = buildSystemAgent(
    { name: app.name, ...(app.description !== undefined && { description: app.description }) },
    tables
  )
  const model = env['AI_MODEL']
  return {
    name: agent.name,
    role: agent.role,
    systemPrompt: agent.systemPrompt,
    temperature: resolveAgentTemperature(agent, DEFAULT_TEMPERATURE, env),
    ...(model !== undefined && { model }),
    builtIn: true,
  }
}

/**
 * The name a turn's persisted row is attributed to: the agent's, except for the
 * System Agent, whose turns stay unattributed (`agent_name IS NULL`).
 */
export const agentAttribution = (agent: AgentTurnBinding | undefined): string | undefined =>
  agent === undefined || agent.builtIn === true ? undefined : agent.name
