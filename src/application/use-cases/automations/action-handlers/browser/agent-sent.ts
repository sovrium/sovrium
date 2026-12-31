/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a browser agent's run already sent with a person's approval, as the
 * error of a run that fails afterwards says it first.
 *
 * The goal was not reached, so the run is failed; an error with only its
 * reason would read as "nothing happened" and invite a second send. So it
 * opens on what left, by method and address, and on not sending it again
 * before checking the site. A gesture that typed a credential is named as
 * that gesture, never with its address: what its page sent is that page's.
 */

import type { AgentTraceEntry } from './agent-actions'

/** What an approved run sent so far, oldest first. */
export interface SentSoFar {
  /** The approved gestures whose requests left, each as {@link approvedGesture} names it. */
  readonly sent: readonly string[]
  /** The one whose release failed: the browser cannot say whether the site received it. */
  readonly unsure?: string
}

export const NOTHING_SENT: SentSoFar = { sent: [] }

const TYPING_GESTURE = 'what the gesture typing a credential sends'

/** How a trace shows the value of a credential. */
const HIDDEN_VALUE = '***'

/**
 * Whether the last gesture of `trace` typed a credential: one stands among the
 * fills, choices and ticks that lead to it, the only actions such a gesture holds.
 */
export const lastGestureTyped = (trace: readonly AgentTraceEntry[]): boolean => {
  const before = trace.slice(0, -1)
  const start = before.findLastIndex(({ do: verb }) => !['fill', 'select', 'check'].includes(verb))
  return [...before.slice(start + 1), ...trace.slice(-1)].some(
    (entry) => entry.do === 'fill' && entry.value === HIDDEN_VALUE
  )
}

/** How an approved gesture is named: the requests it sent, or that it typed a credential. */
export const approvedGesture = (requests: readonly string[], typed: boolean): string =>
  typed ? TYPING_GESTURE : requests.join(', ')

/** `error`, opening on what the run had already sent when it stopped. */
export const errorAfterSends = ({ sent, unsure }: SentSoFar, error: string): string => {
  if (sent.length === 0 && unsure === undefined) return error
  const known =
    sent.length === 0 ? [] : [`Already sent after a person approved it (${sent.join(', ')}).`]
  const maybe =
    unsure === undefined ? [] : [`This may have been sent, after a person approved it (${unsure}).`]
  return [
    ...known,
    ...maybe,
    'Do not send it again before checking the site.',
    `The run then stopped: ${error}`,
  ].join(' ')
}

/** What a paused agent step kept of the sends approved before the one it waits for. */
export const sentBefore = (output: unknown): readonly string[] => {
  const lines =
    typeof output === 'object' && output !== null && 'sent' in output ? output.sent : undefined
  return Array.isArray(lines)
    ? lines.filter((line): line is string => typeof line === 'string')
    : []
}
