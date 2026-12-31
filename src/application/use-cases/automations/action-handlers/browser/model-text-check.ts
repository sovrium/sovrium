/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { textsWrittenIn } from '@/domain/models/app/automations/actions/browser/browser-model-text-service'
import { AGENT_TOOL_NAMES, type AgentAction } from './agent-tools'
import type { AgentProgress, AgentTraceEntry } from './agent-actions'
import type { ChatToolCall } from '@/application/ports/services/ai-service'
import type { BrowserSession } from '@/application/ports/services/browser-driver'

/**
 * The check made on what a model wrote, before the engine uses any of it:
 * a browser agent's tool call (its name and every value of its arguments), or
 * a self-healing suggestion. Each text is asked of the session on its own,
 * against the secrets remembered for the page it is on now.
 *
 * Only a yes or a no comes back, and the caller never tells the model which:
 * the agent's run ends without asking it again, and a suggestion is dropped
 * with a reason that quotes none of it.
 */
export const writesSecret = Effect.fn('automations.browser-model-text-check')(function* (
  session: BrowserSession,
  written: readonly unknown[]
) {
  const texts = written.flatMap((value) => textsWrittenIn(value))
  const held = yield* Effect.forEach(texts, (text) => session.holdsSecret(text))
  return held.includes(true)
})

/**
 * The most characters the arguments of one call may hold, written as JSON. A
 * longer call is not played. Every call played is remembered for the run
 * ({@link credentialWrittenBefore}), so the run keeps at most `maxSteps` times
 * this many characters of what its model wrote.
 */
export const MAX_CALL_CHARS = 16_000

/** Why `call` is too long to play, or `undefined`. Quotes none of it. */
export const callTooLong = (call: ChatToolCall): string | undefined =>
  JSON.stringify(call.arguments).length > MAX_CALL_CHARS
    ? `a call holds at most ${String(MAX_CALL_CHARS)} characters of arguments; this one was not played`
    : undefined

const WROTE_ON_PAGE =
  'agent_wrote_secret: a call of the model held a value typed as a secret on the page, so it was not played and the run ended'

const WROTE_BEFORE =
  'agent_wrote_secret: the model named a credential whose value it had already written in the run, so it was not typed and the run ended'

/** A trace entry with none of the call's arguments: its number, its verb, its status. */
const verbOnly = (entry: AgentTraceEntry): AgentTraceEntry => ({
  step: entry.step,
  do: entry.do,
  status: entry.status,
})

/**
 * The progress kept when a credential was written before it was named: from
 * the first action that held it on, each action keeps its verb and none of its
 * values, addresses or errors (a later page can still carry what that action
 * wrote, in its address or its text), and the address is the last one known
 * before it.
 */
const keptBefore = (progress: AgentProgress, firstWritten: number): AgentProgress => {
  const before = progress.trace.filter((entry) => entry.step < firstWritten)
  const url = before.findLast((entry) => entry.url !== undefined)?.url
  return {
    steps: progress.steps,
    trace: [...before, ...progress.trace.filter((e) => e.step >= firstWritten).map(verbOnly)],
    ...(url === undefined ? {} : { url }),
  }
}

/**
 * How a browser agent's run ends on a call that held a secret: the call is
 * traced by its tool's verb alone, failed, with none of its arguments, and
 * the error names neither the call, nor the value, nor the secret. When
 * `written` lists the actions whose values held it earlier in the run, the
 * run keeps nothing those actions wrote ({@link keptBefore}), and no picture
 * of the page, which can show it (`withholdPicture`).
 */
export const refusedCall = (
  progress: AgentProgress,
  toolName: string,
  written: readonly number[] = []
): {
  readonly progress: AgentProgress
  readonly code: string
  readonly error: string
  readonly withholdPicture: boolean
} => {
  const kept = written.length === 0 ? progress : keptBefore(progress, Math.min(...written))
  return {
    progress: {
      ...kept,
      trace: [
        ...kept.trace,
        {
          step: progress.steps + 1,
          do: AGENT_TOOL_NAMES.has(toolName) ? toolName.replace('browser_', '') : 'call',
          status: 'failed',
        },
      ],
    },
    code: 'agent_wrote_secret',
    error: written.length === 0 ? WROTE_ON_PAGE : WROTE_BEFORE,
    withholdPicture: written.length > 0,
  }
}

/**
 * Before a credential the model names is typed: compared with what every
 * action the model played in the run wrote. Holding it, the credential is
 * not typed and the run ends as {@link refusedCall} says; `undefined` to go on.
 * A credential typed from a step is never asked here.
 */
export const credentialWrittenBefore = Effect.fn('automations.browser-credential-written')(
  function* (input: {
    readonly session: BrowserSession
    readonly credentials: Readonly<Record<string, string>>
    readonly progress: AgentProgress
    readonly toolName: string
    readonly action: AgentAction
  }) {
    const { action } = input
    if (action.tool !== 'browser_fill' || !('credential' in action.fill)) return undefined
    const secret = input.credentials[action.fill.credential] ?? ''
    const written = yield* input.session.writtenHolding(secret)
    return written.length === 0 ? undefined : refusedCall(input.progress, input.toolName, written)
  }
)

/**
 * The end a browser agent's call reaches before it is played: a call holding
 * a secret remembered for the page ({@link refusedCall}), or a page that did
 * not answer the check, which fails the step as it is and is never taken for
 * a secret written. `undefined` to go on.
 */
export const refusalBeforePlaying = Effect.fn('automations.browser-call-check')(function* (
  session: BrowserSession,
  progress: AgentProgress,
  call: ChatToolCall
) {
  const held = yield* Effect.result(writesSecret(session, [call.name, call.arguments]))
  if (held._tag === 'Failure') {
    return { progress, code: held.failure.code, error: held.failure.message }
  }
  return held.success ? refusedCall(progress, call.name) : undefined
})
