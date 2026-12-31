/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { emailTextFromHtml } from '@/domain/kernel/sanitize/email-text'
import {
  parseHtmlElementTree,
  serializeHtmlNodes,
  type HtmlNode,
} from '@/domain/kernel/sanitize/html-element-tree'
import { sanitizeRichTextHTML } from '@/domain/kernel/sanitize/html-sanitization'

/**
 * A received message as the inbound-mail adapter hands it over: decoded,
 * bounded, and nothing more. Everything an email trigger decides about a
 * message is decided from this shape, never from the raw bytes.
 */

/** One address of a message, its display name decoded (empty when absent). */
export interface ReceivedMailbox {
  readonly address: string
  readonly name: string
}

/** One header, its name lower-cased, its value unfolded; in the order the message carries them. */
export interface ReceivedHeader {
  readonly key: string
  readonly value: string
}

/** One attachment, an inline image included, with the type it claims and its bytes. */
export interface ReceivedAttachment {
  readonly name: string
  readonly contentType: string
  readonly bytes: Uint8Array
}

/** A parsed message. */
export interface ReceivedEmail {
  /** Every header, topmost first, duplicates included. */
  readonly headers: readonly ReceivedHeader[]
  readonly from: ReceivedMailbox
  readonly to: readonly ReceivedMailbox[]
  readonly cc: readonly ReceivedMailbox[]
  readonly replyTo: readonly ReceivedMailbox[]
  /** Decoded; empty when absent. */
  readonly subject: string
  /** The raw `Message-ID`, `In-Reply-To` and `References` values. */
  readonly messageId: string | undefined
  readonly inReplyTo: string | undefined
  readonly references: string | undefined
  /** The `Date` header as ISO 8601 when it parses, else as written. */
  readonly date: string | undefined
  /** The `text/plain` part, when the message has one. */
  readonly text: string | undefined
  /** The `text/html` part, when the message has one, as sent (unsanitised). */
  readonly html: string | undefined
  readonly attachments: readonly ReceivedAttachment[]
}

/** How much of a message's text a run receives. */
export const MAX_RECEIVED_TEXT_CHARACTERS = 100_000

/** How much of a subject the ledger keeps. */
export const MAX_LEDGER_SUBJECT_CHARACTERS = 200

/** U+0000 and the other C0 control characters but tab, line feed and carriage return. */
// eslint-disable-next-line no-control-regex -- the control characters are exactly what is matched
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g

/** A text without its control characters: a database refuses a NUL in a text column. */
export const withoutControlCharacters = (text: string): string =>
  text.replace(CONTROL_CHARACTERS, '')

/** Every string of a value without its control characters, nested lists and objects included. */
export const withoutControlCharactersDeep = <A>(value: A): A => {
  if (typeof value === 'string') return withoutControlCharacters(value) as A
  if (Array.isArray(value)) return value.map(withoutControlCharactersDeep) as A
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [key, withoutControlCharactersDeep(child)])
  ) as A
}

/** The values of every header named `key` (lower case), topmost first. */
export const headerValues = (
  email: Pick<ReceivedEmail, 'headers'>,
  key: string
): readonly string[] =>
  email.headers.filter((header) => header.key === key).map((header) => header.value)

/** A message id without its angle brackets or surrounding space. */
export const bareMessageId = (raw: string): string =>
  raw.trim().replace(/^<+/, '').replace(/>+$/, '').trim()

/**
 * The ids a `References` or `In-Reply-To` value lists, in order, without their
 * angle brackets. A value written without brackets is read as space-separated ids.
 */
export const messageIdsOf = (raw: string | undefined): readonly string[] => {
  if (raw === undefined) return []
  const bracketed = [...raw.matchAll(/<([^<>]+)>/g)].map((match) => (match[1] ?? '').trim())
  const ids = bracketed.length > 0 ? bracketed : raw.split(/\s+/).map(bareMessageId)
  return ids.filter((id) => id !== '')
}

/** The ids that place a message in its conversation. */
export interface MessageIds {
  readonly messageId: string
  readonly inReplyTo: string | undefined
  readonly references: readonly string[]
  /** The first id of `References`, else `In-Reply-To`, else the message's own. */
  readonly threadId: string
}

/**
 * The message's ids, without angle brackets. A message without a `Message-ID`
 * is named by `fallbackId` (the engine mints one), so it still has a thread.
 */
export const messageIdsFor = (
  email: Pick<ReceivedEmail, 'messageId' | 'inReplyTo' | 'references'>,
  fallbackId: string
): MessageIds => {
  const own = email.messageId === undefined ? '' : bareMessageId(email.messageId)
  const messageId = own === '' ? fallbackId : own
  const inReplyTo = messageIdsOf(email.inReplyTo)[0]
  const references = messageIdsOf(email.references)
  return { messageId, inReplyTo, references, threadId: references[0] ?? inReplyTo ?? messageId }
}

/** A text cut at {@link MAX_RECEIVED_TEXT_CHARACTERS}, saying whether it was. */
export const cutReceivedText = (
  text: string
): { readonly text: string; readonly truncated: boolean } =>
  text.length > MAX_RECEIVED_TEXT_CHARACTERS
    ? { text: text.slice(0, MAX_RECEIVED_TEXT_CHARACTERS), truncated: true }
    : { text, truncated: false }

/** Elements that load something, or carry a script or style, removed with their content. */
const LOADING_ELEMENTS: ReadonlySet<string> = new Set([
  'img',
  'image',
  'picture',
  'source',
  'video',
  'audio',
  'track',
  'iframe',
  'frame',
  'object',
  'embed',
  'link',
  'style',
  'script',
  'svg',
])

/** Attributes that load something or style it. */
const LOADING_ATTRIBUTES: ReadonlySet<string> = new Set([
  'src',
  'srcset',
  'background',
  'poster',
  'style',
  'lowsrc',
  'dynsrc',
  'data',
  'formaction',
  // Nothing of the message names a page element or opens a window.
  'id',
  'class',
  'target',
])

/** The link schemes a person may follow from a received message. */
const FOLLOWABLE_LINK = /^(https?:|mailto:)/i

/** One attribute set without anything that loads, an `a` keeping only a followable link. */
const inertAttributes = (
  tag: string,
  attributes: Readonly<Record<string, string>>
): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(attributes).filter(([name, value]) => {
      const lower = name.toLowerCase()
      if (LOADING_ATTRIBUTES.has(lower) || lower.startsWith('on')) return false
      return lower !== 'href' || (tag === 'a' && FOLLOWABLE_LINK.test(value.trim()))
    })
  )

/** The nodes without anything that loads. */
const inertNodes = (nodes: readonly HtmlNode[]): readonly HtmlNode[] =>
  nodes.flatMap((node): readonly HtmlNode[] => {
    if (node.kind === 'text') return [node]
    if (LOADING_ELEMENTS.has(node.tag)) return []
    return [
      {
        ...node,
        attributes: inertAttributes(node.tag, node.attributes),
        children: inertNodes(node.children),
      },
    ]
  })

/**
 * A received message's HTML as a run receives it: through the one canonical
 * sanitiser, then without every reference that would load something (an
 * image, whatever its address, a frame, a media source, a style). Links are
 * kept as text a person may follow; nothing in Sovrium follows them. An HTML
 * part too large or too deep to read safely is answered empty.
 */
export const sanitizeReceivedHtml = (html: string): string => {
  const tree = parseHtmlElementTree(sanitizeRichTextHTML(html))
  return tree.ok ? serializeHtmlNodes(inertNodes(tree.nodes)) : ''
}

/** What a run reads as the message's text: its plain part, else the text of its sanitised HTML. */
export const receivedTextOf = (
  email: Pick<ReceivedEmail, 'text'>,
  sanitizedHtml: string | undefined
): { readonly text: string; readonly truncated: boolean } =>
  cutReceivedText(
    email.text ?? (sanitizedHtml === undefined ? '' : emailTextFromHtml(sanitizedHtml))
  )
