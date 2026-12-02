/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A list row's body as the server prepares it for display, on every page the
 * list reads: the first page it draws into the island props
 * (`list-body-access.ts`) and every later page, which the list reads through
 * the records API with its `listBody` parameter (`api/tables/list-body-param.ts`).
 * The value is cleaned by the one sanitiser's record profile; the island only
 * inserts the HTML prepared here (`islands/list/list-island.tsx`).
 *
 * - **A bound per row.** A body longer than {@link LIST_BODY_BOUND} characters
 *   (its cleaned HTML for a `rich-text` field, its text otherwise) is drawn as
 *   its text, tags removed, cut at the last space before the
 *   {@link LIST_BODY_CUT}th character and followed by `…`, and marked cut. The
 *   whole value stays in the records API.
 * - **Headings.** A heading inside a rich-text body never outranks the page's:
 *   each `h1` to `h6` is drawn two levels lower, through a parser, never a
 *   pattern over the HTML.
 *
 * The cut is taken from the text, so a cleaned body is never cut inside a tag.
 */

import {
  parseHtmlElementTree,
  serializeHtmlNodes,
  type HtmlNode,
} from '@/domain/kernel/sanitize/html-element-tree'
import { escapeHtmlText } from '@/domain/kernel/sanitize/html-escaping'
import { stripHtmlToText } from '@/domain/kernel/sanitize/html-sanitization'
import {
  substituteRecordVars,
  withRecordText,
} from '@/domain/models/app/pages/substitute-record-vars'
import { cleanRichTextCell } from '@/domain/models/app/tables/record-transformer-service'

/** A body longer than this many characters is drawn cut. */
export const LIST_BODY_BOUND = 16_384

/** A cut body keeps its text up to the last space before this character. */
export const LIST_BODY_CUT = 1000

/** A body as the first page draws it: its value, and whether it was cut. */
export interface DrawnListBody {
  readonly value: string
  readonly cut: boolean
}

/** The first words of a text: up to the last space before the cut, then `…`. */
export const cutBodyText = (text: string): string => {
  const head = text.slice(0, LIST_BODY_CUT - 1)
  const space = head.lastIndexOf(' ')
  return `${(space > 0 ? head.slice(0, space) : head).trimEnd()}…`
}

const HEADING = /^h([1-6])$/

/**
 * Every heading of a tree drawn two levels lower, `h6` at most, in the same
 * order, and every image loaded as it nears the screen.
 */
const lowerHeadings = (nodes: readonly HtmlNode[]): readonly HtmlNode[] =>
  nodes.map((node) => {
    if (node.kind === 'text') return node
    const level = HEADING.exec(node.tag)?.[1]
    const tag = level === undefined ? node.tag : `h${String(Math.min(6, Number(level) + 2))}`
    const attributes =
      node.tag === 'img' ? { loading: 'lazy', ...node.attributes } : node.attributes
    return { ...node, tag, attributes, children: lowerHeadings(node.children) }
  })

/**
 * The most of an over-bound body read to find its first words: a cut keeps
 * under 1,000 characters, so the text of its first 64 KB is always enough, and
 * a value of any size costs the same.
 */
export const LIST_BODY_STRIP_WINDOW = 65_536

/** An over-bound rich-text body: the text of its first window, cut. */
const cutRichText = (html: string): DrawnListBody => ({
  value: escapeHtmlText(cutBodyText(stripHtmlToText(html.slice(0, LIST_BODY_STRIP_WINDOW)))),
  cut: true,
})

/** A cleaned rich-text body as the first page draws it: cut to text past the bound, else its headings lowered. */
export function drawnRichTextBody(cleaned: string): DrawnListBody {
  const tree = cleaned.length > LIST_BODY_BOUND ? undefined : parseHtmlElementTree(cleaned)
  if (tree?.ok !== true) return cutRichText(cleaned)
  return { value: serializeHtmlNodes(lowerHeadings(tree.nodes)), cut: false }
}

/** A text body as the first page draws it: cut past the bound, else whole. */
export const drawnTextBody = (text: string): DrawnListBody =>
  text.length > LIST_BODY_BOUND
    ? { value: cutBodyText(text), cut: true }
    : { value: text, cut: false }

/** A body that is not rich text: the field's displayed value, as a `$record.` token prints it. */
export const listBodyText = (record: Readonly<Record<string, unknown>>, field: string): string =>
  substituteRecordVars(`$record.${field}`, withRecordText(record))

/**
 * A rich-text body as a row draws it. A value past the strip window is cut
 * from its first window's text, with no cleaning (the cut drops every tag);
 * any other is cleaned by the record profile, unless the records API already
 * served it cleaned, then drawn by {@link drawnRichTextBody}.
 */
const drawnRichText = (value: string, cleaned: boolean): DrawnListBody => {
  if (value.length > LIST_BODY_STRIP_WINDOW) return cutRichText(value)
  return drawnRichTextBody(cleaned ? value : String(cleanRichTextCell(value)))
}

/** The record key a row's prepared body rides on, beside the record's own fields. */
export const LIST_BODY_KEY = '_listBody'

/**
 * A row's body as the list draws it: the whole element (`data-list-body`,
 * part `item-body`), marked `data-list-body-truncated` when cut, holding a
 * `rich-text` value cleaned by the record profile (once: a value the records
 * API served is `cleaned` already), bounded and with its headings lowered, or
 * any other value as escaped text. Its classes are on the
 * box the list inserts it in (`listBodyClassName`, kept beside the list's
 * renderer so only an app with a list compiles them). `undefined` for an
 * empty value, which draws no body.
 */
export function listBodyHtml(
  value: unknown,
  richText: boolean,
  { cleaned = false }: { readonly cleaned?: boolean } = {}
): string | undefined {
  if (typeof value !== 'string' || value.trim() === '') return undefined
  const drawn = richText ? drawnRichText(value, cleaned) : drawnTextBody(value)
  const inner = richText ? drawn.value : escapeHtmlText(drawn.value)
  const cut = drawn.cut ? ' data-list-body-truncated="true"' : ''
  return `<div data-slot="item-body" data-list-body=""${cut}>${inner}</div>`
}
