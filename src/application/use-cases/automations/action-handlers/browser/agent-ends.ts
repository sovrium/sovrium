/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { describeSend, type AgentProgress } from './agent-actions'
import type { AgentAction, OutputType } from './agent-tools'
import type { AiError, ChatToolCall } from '@/application/ports/services/ai-service'
import type { BrowserSend, BrowserSession } from '@/application/ports/services/browser-driver'

/**
 * How a browser agent's loop ends: done with a checked result, failed with a
 * code, or parked on a gesture whose sends wait for a person. An error the
 * run records hides every secret remembered for the page, a provider's text
 * included.
 */

/** How the loop ended. */
export type AgentEnd =
  | {
      readonly kind: 'done'
      readonly summary: string
      readonly result: Readonly<Record<string, unknown>>
      readonly progress: AgentProgress
    }
  | {
      readonly kind: 'failed'
      readonly code: string
      readonly error: string
      readonly progress: AgentProgress
      /** No failure picture is taken: the page can show what the run keeps none of. */
      readonly withholdPicture?: boolean
    }
  /** A gesture whose sends the browser holds, waiting for a person. */
  | {
      readonly kind: 'submit'
      readonly call: ChatToolCall
      readonly held: readonly BrowserSend[]
      readonly progress: AgentProgress
    }

/** A failed end. */
export const failed = (
  progress: AgentProgress,
  code: string,
  error: string,
  withholdPicture = false
): AgentEnd => ({
  kind: 'failed',
  code,
  error,
  progress,
  ...(withholdPicture ? { withholdPicture } : {}),
})

/** A model that cannot take part: no provider, one that cannot call tools, or a refused call. */
const aiFailure = (progress: AgentProgress, error: Readonly<AiError>): AgentEnd => {
  if (error._tag === 'AgentCallRefused') {
    const code =
      error.reason === 'budget-exhausted'
        ? 'agent_daily_budget_exhausted'
        : error.reason === 'budget-unreadable'
          ? 'agent_daily_budget_unavailable'
          : 'agent_disabled'
    return failed(progress, code, `${code}: ${error.message}`)
  }
  const toolless =
    error._tag === 'AiConfigError' ||
    (error._tag === 'AiProviderError' &&
      error.statusCode >= 400 &&
      error.statusCode < 500 &&
      /tool/i.test(error.message))
  return toolless
    ? failed(
        progress,
        'agent_unavailable',
        `agent_unavailable: the model cannot drive a browser (${error.message})`
      )
    : failed(progress, 'step_failed', `the model could not be reached: ${error.message}`)
}

/**
 * The end a model that cannot take part reaches, its error (a provider's text
 * among it) with every secret remembered for the page hidden, as any error
 * the run records.
 */
export const aiFailureEnd = Effect.fn('automations.browser-agent-ai-failure')(function* (
  session: BrowserSession,
  progress: AgentProgress,
  error: Readonly<AiError>
) {
  const end = aiFailure(progress, error)
  if (end.kind !== 'failed') return end
  const hidden = yield* session.hideSecrets(end.error)
  return { ...end, error: hidden } satisfies AgentEnd
})

/** Check the result the model reported against `output`. */
const checkedResult = (
  output: Readonly<Record<string, OutputType>> | undefined,
  reported: Readonly<Record<string, unknown>> | undefined
): { readonly result: Readonly<Record<string, unknown>> } | { readonly error: string } => {
  if (output === undefined) return { result: {} }
  const missing = Object.keys(output).find((field) => reported?.[field] === undefined)
  if (missing !== undefined) {
    return { error: `output_invalid: the agent's answer has no "${missing}" field` }
  }
  const wrong = Object.entries(output).find(([field, type]) => {
    const value = reported?.[field]
    return type === 'number'
      ? typeof value !== 'number' || !Number.isFinite(value)
      : typeof value !== type
  })
  if (wrong !== undefined) {
    return {
      error: `output_invalid: "${wrong[0]}" should be a ${wrong[1]}, and the agent answered ${JSON.stringify(reported?.[wrong[0]])}`,
    }
  }
  return {
    result: Object.fromEntries(Object.keys(output).map((field) => [field, reported?.[field]])),
  }
}

/** The end a `browser_done` call reaches: the checked result, or `output_invalid`. */
export const doneEnd = (
  output: Readonly<Record<string, OutputType>> | undefined,
  progress: AgentProgress,
  action: Extract<AgentAction, { readonly tool: 'browser_done' }>
): AgentEnd => {
  const checked = checkedResult(output, action.output)
  return 'error' in checked
    ? failed(progress, 'output_invalid', checked.error)
    : { kind: 'done', summary: action.summary, result: checked.result, progress }
}

/** The end reached once `maxSteps` actions were taken. */
export const maxStepsReached = (maxSteps: number, progress: AgentProgress): AgentEnd =>
  failed(
    progress,
    'max_steps_reached',
    `max_steps_reached: the agent took its ${String(maxSteps)} actions (maxSteps) without reporting the goal done`
  )

/**
 * After an action: the end its sends reach — parked for a person when the
 * browser holds them (`approve`), `submit_requires_approval` when they were
 * refused (`refuse`) — or `undefined` to go on.
 */
export const sendEnd = (
  progress: AgentProgress,
  call: ChatToolCall,
  sends: { readonly held: readonly BrowserSend[]; readonly refused: readonly BrowserSend[] }
): AgentEnd | undefined => {
  if (sends.held.length > 0) return { kind: 'submit', call, held: sends.held, progress }
  if (sends.refused.length === 0) return undefined
  return failed(
    progress,
    'submit_requires_approval',
    `submit_requires_approval: this action sent data (${sends.refused.map(describeSend).join(', ')}), which a chat agent never does; the request was refused and nothing was sent`
  )
}
