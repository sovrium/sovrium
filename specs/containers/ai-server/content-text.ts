/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Message content as plain text, across the provider wire formats the mock AI
 * server speaks. The server matches seeds and derives its unseeded reply from
 * text, so every chat handler reduces a message's content to a string first:
 *
 * - OpenAI Chat Completions (and the Mistral / OpenAI-compatible routes):
 *   `content` is a string, `null` (an assistant turn that only calls tools), or
 *   an array of parts — `{ type: 'text', text }`, `{ type: 'image_url', … }`,
 *   `{ type: 'input_audio', … }`, `{ type: 'file', … }`.
 * - Anthropic Messages: `content` is a string or an array of blocks —
 *   `{ type: 'text', text }`, `{ type: 'image', … }`, `{ type: 'tool_use', … }`,
 *   `{ type: 'tool_result', … }`.
 * - Gemini `generateContent`: a turn's `parts` array — `{ text }`,
 *   `{ inlineData }`, `{ fileData }`, `{ functionCall }`, `{ functionResponse }`.
 *   A Gemini part carries no `type`.
 * - Ollama native `/api/chat`: `content` is a string; images travel in a
 *   separate `images` field, so they never reach this module.
 *
 * Only text parts contribute; an image, audio, file or tool part is skipped
 * rather than turned into an empty line. A shape none of these formats allows
 * is not guessed at: the caller gets a reason and answers 400 with it, instead
 * of throwing into a 500 that the engine reports as an opaque 502.
 */

/** The text of a content, or the reason it could not be read. */
export type ContentText =
  { readonly ok: true; readonly text: string } | { readonly ok: false; readonly reason: string }

function kindOf(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'an array'
  return typeof value
}

/**
 * The text of a parts array (OpenAI parts, Anthropic blocks, Gemini parts):
 * its text parts joined by a newline. A part is text when it has a string
 * `text` and either no `type` (Gemini) or `type: 'text'`.
 */
export function partsText(parts: readonly unknown[], where: string): ContentText {
  const texts: string[] = []
  for (const [index, part] of parts.entries()) {
    if (part === null || typeof part !== 'object' || Array.isArray(part)) {
      return { ok: false, reason: `${where}[${index}] must be an object, got ${kindOf(part)}` }
    }
    const { type, text } = part as { readonly type?: unknown; readonly text?: unknown }
    if (typeof text === 'string' && (type === undefined || type === 'text')) texts.push(text)
  }
  return { ok: true, text: texts.join('\n') }
}

/**
 * The text of one message's `content`: a string as is, `null` or absent as
 * empty (an OpenAI assistant turn that only calls tools), a parts array by
 * {@link partsText}. Anything else is refused with a reason naming `where`.
 */
export function messageContentText(content: unknown, where: string): ContentText {
  if (typeof content === 'string') return { ok: true, text: content }
  if (content === null || content === undefined) return { ok: true, text: '' }
  if (Array.isArray(content)) return partsText(content, where)
  return {
    ok: false,
    reason: `${where} must be a string, an array of content parts or null, got ${kindOf(content)}`,
  }
}

/** A chat message reduced to text, every other key of the original kept. */
export type TextMessage = Readonly<Record<string, unknown>> & {
  readonly role: string
  readonly content: string
}

/**
 * A `messages` array with each message's content reduced to text. Refuses a
 * `messages` that is not an array, a message that is not an object or has no
 * string `role`, and a content {@link messageContentText} cannot read.
 */
export function textMessages(
  messages: unknown,
  where = 'messages'
):
  | { readonly ok: true; readonly messages: readonly TextMessage[] }
  | { readonly ok: false; readonly reason: string } {
  if (messages === undefined) return { ok: true, messages: [] }
  if (!Array.isArray(messages)) {
    return { ok: false, reason: `${where} must be an array, got ${kindOf(messages)}` }
  }
  const out: TextMessage[] = []
  for (const [index, message] of messages.entries()) {
    const at = `${where}[${index}]`
    if (message === null || typeof message !== 'object' || Array.isArray(message)) {
      return { ok: false, reason: `${at} must be an object, got ${kindOf(message)}` }
    }
    const m = message as Readonly<Record<string, unknown>>
    if (typeof m.role !== 'string') {
      return { ok: false, reason: `${at}.role must be a string, got ${kindOf(m.role)}` }
    }
    const content = messageContentText(m.content, `${at}.content`)
    if (!content.ok) return content
    out.push({ ...m, role: m.role, content: content.text })
  }
  return { ok: true, messages: out }
}
