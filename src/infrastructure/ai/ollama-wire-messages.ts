/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An `effect/ai` prompt and its tools, in the shapes Ollama's native
 * `/api/chat` takes: `messages` (an image as base64 in `images`, a tool call
 * as `tool_calls`, a tool result as a `tool` message) and `tools` (the
 * chat-completions function shape).
 */

import * as Tool from 'effect/ai/Tool'
import type * as Prompt from 'effect/ai/Prompt'

const textOf = (parts: ReadonlyArray<{ readonly type: string; readonly text?: string }>): string =>
  parts
    .filter((part) => part.type === 'text')
    .map((part) => part.text ?? '')
    .join('')

/** A base64 image, the shape Ollama's `images` field takes. */
const imageData = (part: Prompt.FilePart): string | undefined => {
  if (!part.mediaType.startsWith('image/')) return undefined
  if (typeof part.data === 'string') return part.data.replace(/^data:[^;]+;base64,/, '')
  return part.data instanceof Uint8Array ? Buffer.from(part.data).toString('base64') : undefined
}

export const toOllamaMessages = (prompt: Prompt.Prompt): ReadonlyArray<Record<string, unknown>> =>
  prompt.content.flatMap((message): ReadonlyArray<Record<string, unknown>> => {
    switch (message.role) {
      case 'system':
        return [{ role: 'system', content: message.content }]
      case 'user': {
        const images = message.content
          .filter((part): part is Prompt.FilePart => part.type === 'file')
          .map(imageData)
          .filter((data): data is string => data !== undefined)
        return [
          {
            role: 'user',
            content: textOf(message.content),
            ...(images.length > 0 && { images }),
          },
        ]
      }
      case 'assistant': {
        const calls = message.content.filter(
          (part): part is Prompt.ToolCallPart => part.type === 'tool-call'
        )
        return [
          {
            role: 'assistant',
            content: textOf(message.content),
            ...(calls.length > 0 && {
              tool_calls: calls.map((call) => ({
                function: { name: call.name, arguments: call.params },
              })),
            }),
          },
        ]
      }
      case 'tool':
        return message.content
          .filter((part): part is Prompt.ToolResultPart => part.type === 'tool-result')
          .map((part) => ({
            role: 'tool',
            content: typeof part.result === 'string' ? part.result : JSON.stringify(part.result),
          }))
    }
  })

/** The advertised tools in the chat-completions shape Ollama's `tools` takes. */
export const toOllamaTools = (
  tools: ReadonlyArray<Tool.Any>
): ReadonlyArray<Record<string, unknown>> | undefined =>
  tools.length === 0
    ? undefined
    : tools.map((tool) => ({
        type: 'function',
        function: {
          name: tool.name,
          description: Tool.getDescription(tool) ?? '',
          parameters: Tool.getJsonSchema(tool),
        },
      }))
