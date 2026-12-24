/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an agent holding `computer.*` tools cannot do on this engine, said once
 * at start ([internal ref] D5): the app starts, and the operator reads why a tool is
 * not offered or answers with a code.
 *
 * - The family off: one `computer_unavailable` line per agent, which is
 *   offered no computer tool.
 * - No desktop app: one `computer_unsupported` line per agent holding
 *   `computer.notify` or `computer.open`, which are not offered.
 * - A folder of an agent's grant bound to nothing: one `folder_not_bound`
 *   line per folder; the agent's tools answer that code for it.
 *
 * Never a place on the machine.
 */

import { Effect } from 'effect'
import { computerToolsOutOfReach } from '@/domain/models/app/agents/computer-agent-service'
import { computerFailureMessage } from '@/domain/models/app/automations/actions/computer/computer-failure-service'
import { computerAccessRefusal } from '@/domain/models/process-env/computer'
import { logWarning } from '@/infrastructure/logging/logger'
import { configOf, currentBinding } from './computer-host-live'
import type { App } from '@/domain/models/app'

type Agent = NonNullable<App['agents']>[number]

/** Say one computer warning, opening with its code. */
const warn = (code: Parameters<typeof computerFailureMessage>[0], detail: string): void =>
  logWarning(`[computer] ${computerFailureMessage(code, detail)}`)

/** The agents holding at least one computer tool. */
const computerAgentsOf = (app: App): readonly Agent[] =>
  (app.agents ?? []).filter((agent) =>
    (agent.tools?.actions ?? []).some((action) => action.startsWith('computer.'))
  )

/** The granted folders nobody bound, each with the agents that may reach it. */
const unboundGrants = (
  agents: readonly Agent[],
  bound: (folder: string) => string | undefined
): ReadonlyMap<string, readonly string[]> =>
  agents.reduce((all, agent) => {
    const unbound = (agent.tools?.computer?.folders ?? []).filter(
      (folder) => bound(folder) === undefined
    )
    return new Map([
      ...all,
      ...unbound.map((folder) => [folder, [...(all.get(folder) ?? []), agent.name]] as const),
    ])
  }, new Map<string, readonly string[]>())

/** One warning per agent offered no computer tool, or none of the desktop's. */
const warnOutOfReach = (
  agents: ReadonlyArray<Agent>,
  refusal: NonNullable<ReturnType<typeof computerAccessRefusal>>,
  desktop: boolean
): void => {
  for (const agent of agents) {
    if (!desktop) {
      warn(refusal.code, `the agent "${agent.name}" is offered no computer tool: ${refusal.detail}`)
      continue
    }
    const away = computerToolsOutOfReach(agent.tools?.actions ?? [], { on: true, desktop: false })
    if (away.length > 0) {
      warn(
        refusal.code,
        `the agent "${agent.name}" is not offered ${away.join(' and ')}: ${refusal.detail}`
      )
    }
  }
}

/** Warn once about every computer tool of `app`'s agents this engine cannot use. */
export const warnComputerAgents = (app: App): Effect.Effect<void> =>
  Effect.gen(function* () {
    const agents = computerAgentsOf(app)
    if (agents.length === 0) return
    const config = configOf(process.env)
    const off = computerAccessRefusal(config, 'engine')
    if (off !== undefined) return warnOutOfReach(agents, off, false)
    const noDesktop = computerAccessRefusal(config, 'desktop')
    if (noDesktop !== undefined) warnOutOfReach(agents, noDesktop, true)
    const bound = yield* currentBinding(config)
    for (const [folder, names] of unboundGrants(agents, bound)) {
      warn(
        'folder_not_bound',
        `no folder is bound to the name "${folder}", which the agent ${names.map((name) => `"${name}"`).join(', ')} may reach: its tools answer folder_not_bound there until it is granted in the desktop app under Folders, or bound on a server with its environment variable.`
      )
    }
  }).pipe(Effect.withSpan('computer.warn-agents'))
