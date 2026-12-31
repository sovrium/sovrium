/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an agent embedded on another website (`agents[].embed`) may hold.
 *
 * An embedded agent answers visitors who are not signed in, on a site the app
 * does not control, so the config is held to three rules when it is read
 * (`sovrium validate` and `sovrium start` alike):
 *
 *  - its `tools.actions` may only read: {@link EMBED_READ_ACTIONS};
 *  - it may hold no browser, no MCP server and no skills;
 *  - every table in its `tools.tables` is readable by everyone
 *    (`permissions.read: 'all'`), so a visitor reads through the agent only
 *    what anyone may read on the app.
 *
 * The embed turn holds the agent to the same read actions again at run time.
 */

import { isEmbeddedAgent } from '@/domain/models/app/agent-embed'
import { isOpenToEveryone, toPermissionValue } from '@/domain/models/app/auth/permission-evaluation'

/** The actions an embedded agent may hold: it only reads. */
export const EMBED_READ_ACTIONS: readonly string[] = [
  'record.read',
  'record.list',
  'manual.search',
  'manual.read',
]

/** The part of an agent these rules read. */
interface LooseEmbeddedAgent {
  readonly name?: string
  readonly embed?: { readonly enabled?: boolean } | undefined
  readonly tools?:
    | {
        readonly tables?: ReadonlyArray<string>
        readonly actions?: ReadonlyArray<string>
        readonly browser?: unknown
      }
    | undefined
  readonly mcp?: unknown
  readonly skills?: unknown
}

/** The part of a table these rules read. */
interface LooseTable {
  readonly name?: string
  readonly permissions?: { readonly read?: unknown } | undefined
}

/** The part of the app these rules read. */
interface LooseAppForEmbed {
  readonly agents?: ReadonlyArray<LooseEmbeddedAgent>
  readonly tables?: ReadonlyArray<LooseTable>
}

/** The first action an embedded agent holds that writes, or `undefined`. */
const writingRefusal = (name: string, agent: LooseEmbeddedAgent): string | undefined => {
  const writer = (agent.tools?.actions ?? []).find((action) => !EMBED_READ_ACTIONS.includes(action))
  return writer === undefined
    ? undefined
    : `Agent '${name}' is embedded, so visitors who are not signed in reach it: its tools may only read. Remove '${writer}' from tools.actions, or the embed.`
}

/** A browser, an MCP server or skills held by an embedded agent, or `undefined`. */
const reachRefusal = (name: string, agent: LooseEmbeddedAgent): string | undefined =>
  agent.tools?.browser === undefined && agent.mcp === undefined && agent.skills === undefined
    ? undefined
    : `Agent '${name}' is embedded, so it cannot use a browser, an MCP server or skills. Remove tools.browser, mcp and skills, or the embed.`

/** The first of its tables not everyone may read, or `undefined`. */
const closedTableRefusal = (
  name: string,
  agent: LooseEmbeddedAgent,
  tables: ReadonlyArray<LooseTable>
): string | undefined => {
  const closed = (agent.tools?.tables ?? []).find(
    (table) =>
      !isOpenToEveryone(
        toPermissionValue(tables.find((declared) => declared.name === table)?.permissions?.read)
      )
  )
  return closed === undefined
    ? undefined
    : `Agent '${name}' is embedded, so its tables must be readable by everyone: table '${closed}' is not. Set its permissions.read to 'all', or remove it from tools.tables.`
}

/** Why one embedded agent may not be declared as it is, or `undefined`. */
const embeddedAgentRefusal = (
  agent: LooseEmbeddedAgent,
  tables: ReadonlyArray<LooseTable>
): string | undefined => {
  const name = agent.name ?? '<unnamed>'
  return (
    writingRefusal(name, agent) ??
    reachRefusal(name, agent) ??
    closedTableRefusal(name, agent, tables)
  )
}

/**
 * The first refusal of an embedded agent in `app`, or `undefined` when every
 * embedded agent only reads what anyone may read.
 */
export const validateEmbeddedAgents = (app: LooseAppForEmbed): string | undefined =>
  (app.agents ?? [])
    .filter(isEmbeddedAgent)
    .map((agent) => embeddedAgentRefusal(agent, app.tables ?? []))
    .find((refusal) => refusal !== undefined)
