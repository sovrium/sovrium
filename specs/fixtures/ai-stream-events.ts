/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Typed chat-stream events, for specs of the agent chat's SSE contract.
 *
 * A typed stream names each event in the SSE `event:` field (`content`,
 * `reasoning`, `tool_call`, `tool_result`, `elicit`, `done`) and carries JSON
 * in `data:`, then closes with the `data: [DONE]` sentinel. This parser keeps
 * the order of events, because the order IS part of the contract — a tool
 * result before the answer, `done` last.
 */

/** One typed event read from a chat stream. */
export interface ChatStreamEvent {
  /** The SSE `event:` field, or `message` when the event names none. */
  readonly event: string
  /** The parsed JSON `data:` payload, or the raw text when it is not JSON. */
  readonly data: Record<string, unknown> | string
}

const parseData = (raw: string): Record<string, unknown> | string => {
  try {
    const parsed: unknown = JSON.parse(raw)
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : raw
  } catch {
    return raw
  }
}

/**
 * Split an SSE body into its events, in order. The `[DONE]` sentinel is kept as
 * a `message` event whose data is the string `[DONE]`.
 */
export const parseChatStream = (body: string): readonly ChatStreamEvent[] =>
  body
    .split(/\r?\n\r?\n/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0)
    .map((block) => {
      const lines = block.split(/\r?\n/)
      const event =
        lines
          .find((line) => line.startsWith('event:'))
          ?.slice(6)
          .trim() ?? 'message'
      const data = lines
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n')
      return { event, data: parseData(data) }
    })

/** The event names of a stream, in order — the shape most ordering assertions need. */
export const eventNames = (events: readonly ChatStreamEvent[]): readonly string[] =>
  events.map((entry) => entry.event)

/** The payloads of every event of one type. */
export const eventsOfType = (
  events: readonly ChatStreamEvent[],
  type: string
): readonly Record<string, unknown>[] =>
  events
    .filter((entry) => entry.event === type && typeof entry.data !== 'string')
    .map((entry) => entry.data as Record<string, unknown>)

/** The answer text a stream carried, joined from its `content` events. */
export const streamedText = (events: readonly ChatStreamEvent[]): string =>
  eventsOfType(events, 'content')
    .map((data) => String(data['text'] ?? ''))
    .join('')
