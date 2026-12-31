/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  credentialHostsOf,
  credentialValueOf,
} from '@/domain/models/app/automations/actions/browser/browser-credential-service'
import { goalPieces } from '@/domain/models/app/automations/actions/browser/browser-goal-service'
import { outputTypesOf } from './agent-park'
import { fillValue } from './step-values'
import type { ActionRunContext } from '../shared'
import type { BrowserAgentAction } from './settings'

/**
 * What a `browser/agent` run is asked, read from its props and the config as
 * written: the goal split into its words and the values its template inserts,
 * each credential's value and the hosts it belongs to.
 */

/** What the agent was asked, read from its props. */
export interface AgentOptions {
  readonly goal: string
  readonly startUrl: string
  /** The hosts each credential belongs to, in the `allowedHosts` syntax. */
  readonly credentialHosts: Readonly<Record<string, readonly string[]>>
  readonly maxSteps: number
  readonly approveSubmit: boolean
  readonly credentials: Readonly<Record<string, string>>
  readonly output: ReturnType<typeof outputTypesOf>
}

/**
 * The hosts each credential belongs to. A short form belongs to the host of
 * `startUrl` AS WRITTEN: a rendered address is chosen by the data it reads.
 */
const credentialHostsFor = (
  { props }: BrowserAgentAction,
  runContext: ActionRunContext | undefined
): Readonly<Record<string, readonly string[]>> => {
  const authored = runContext?.propsFinal === true ? undefined : runContext?.authoredProps
  const written = authored?.['startUrl']
  const startUrl = typeof written === 'string' ? written : props.startUrl
  return Object.fromEntries(
    Object.entries(props.credentials ?? {}).map(([name, credential]) => [
      name,
      credentialHostsOf(credential, { startUrl, allowedHosts: props.allowedHosts }),
    ])
  )
}

export const agentOptionsOf = (
  action: BrowserAgentAction,
  runContext: ActionRunContext | undefined
): AgentOptions => ({
  credentialHosts: credentialHostsFor(action, runContext),
  ...plainOptionsOf(action),
})

const plainOptionsOf = ({ props }: BrowserAgentAction) => ({
  goal: props.goal,
  startUrl: props.startUrl,
  maxSteps: props.maxSteps ?? 20,
  approveSubmit: props.approveSubmit !== false,
  credentials: Object.fromEntries(
    Object.entries(props.credentials ?? {}).map(([name, written]) => [
      name,
      credentialValueOf(written),
    ])
  ),
  output: outputTypesOf(props.output),
})

/** Every credential's value, filled in from `$env` (or a one-time code) now, inside the run. */
export const credentialValues = (
  options: AgentOptions,
  runContext: ActionRunContext | undefined,
  stepName: string
): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(options.credentials).map(([name, written]) => [
      name,
      fillValue({ runContext, stepName, extracted: {} }, written),
    ])
  )

/**
 * The goal as the model is sent it: the words written in the config as the
 * instruction, each value its template inserts named `[value N]` there and
 * sent apart, as data. Props a caller handed over as values (a code step's
 * call) and a goal with no template are the instruction as they are.
 */
export const goalOf = (
  rendered: string,
  runContext: ActionRunContext | undefined,
  stepName: string
): { readonly goal: string; readonly goalValues?: readonly string[] } => {
  const written = runContext?.authoredProps?.['goal']
  if (runContext === undefined || runContext.propsFinal === true || typeof written !== 'string') {
    return { goal: rendered }
  }
  const pieces = goalPieces(written)
  if (!pieces.some((piece) => piece.kind === 'value')) return { goal: rendered }
  const scope = { runContext, stepName, extracted: {} }
  const values = pieces.flatMap((piece) =>
    piece.kind === 'value' ? [fillValue(scope, piece.expression)] : []
  )
  const named = pieces.reduce<{ readonly text: string; readonly count: number }>(
    (sofar, piece) =>
      piece.kind === 'words'
        ? { ...sofar, text: sofar.text + piece.text }
        : { text: `${sofar.text}[value ${String(sofar.count + 1)}]`, count: sofar.count + 1 },
    { text: '', count: 0 }
  )
  return { goal: named.text, goalValues: values }
}
