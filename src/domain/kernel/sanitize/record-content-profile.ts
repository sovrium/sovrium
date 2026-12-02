/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The record profile of the one canonical sanitizer (`html-sanitization.ts`,
 * security rule S2): what a record's rich text may keep. A record's rich text
 * is written by the app's users and drawn inside pages the operator designed,
 * so it keeps its own formatting and nothing that reaches past it:
 *
 * - every link carries `rel="noopener noreferrer nofollow"`, the words the
 *   rich-text editor writes, whatever was stored; a `target` is kept only as
 *   `_blank`, so a link opens in a new tab or in this one;
 * - no `class` and no `id`, so a value never takes the page's own layout
 *   classes or ids. The editor writes neither for anything its toolbar offers,
 *   so nothing it writes is lost; a code block's language class, which only
 *   pasted HTML carries, goes and the block stays.
 *
 * `customHTML`, which the operator writes, keeps the rich-text profile and its
 * `class`, `id`, `target` and `rel` as written. This is a profile of that
 * sanitizer, never a second one: only `sanitizeRichTextHTML` runs it.
 */

import type sanitizeHtml from 'sanitize-html'

/** The relation every link of a record's rich text is served with. */
export const RECORD_LINK_REL = 'noopener noreferrer nofollow'

/**
 * The `<a>` transform of the record profile: `target` kept only as `_blank`,
 * `rel` set to {@link RECORD_LINK_REL}. The attributes keep their written
 * order, so what the editor writes is served back byte for byte.
 */
export const recordLinkOnly = (
  tagName: string,
  attribs: Readonly<Record<string, string>>
): { readonly tagName: string; readonly attribs: Record<string, string> } => ({
  tagName,
  attribs: {
    ...Object.fromEntries(
      Object.entries(attribs).filter(([name, value]) => name !== 'target' || value === '_blank')
    ),
    rel: RECORD_LINK_REL,
  },
})

/**
 * The record profile, built on the rich-text one (`richText`): the same tags
 * and link schemes, the per-tag attributes without the global `class` and
 * `id`, and links served as {@link recordLinkOnly} writes them.
 */
export const recordOptionsFrom = (
  // eslint-disable-next-line functional/prefer-immutable-types -- sanitize-html options are mutable by library design; the rich-text profile is spread, never changed
  richText: sanitizeHtml.IOptions
  // eslint-disable-next-line functional/prefer-immutable-types -- what sanitize-html takes: its options object is mutable by library design
): sanitizeHtml.IOptions => ({
  ...richText,
  allowedAttributes: {
    a: ['href', 'title', 'target', 'rel'],
    img: ['src', 'alt', 'title', 'width', 'height'],
    ol: ['start'],
  },
  transformTags: { ...richText.transformTags, a: recordLinkOnly },
})

/**
 * The form profile: a hosted form's rich-text answer, written by whoever opens
 * the form. The record profile less `img`, the one element of its allowlist
 * that fetches anything when drawn: an answer a stranger sends must load
 * nothing from a host he chose for whoever reads it.
 */
export const formOptionsFrom = (
  // eslint-disable-next-line functional/prefer-immutable-types -- sanitize-html options are mutable by library design; the record profile is spread, never changed
  record: sanitizeHtml.IOptions
  // eslint-disable-next-line functional/prefer-immutable-types -- what sanitize-html takes: its options object is mutable by library design
): sanitizeHtml.IOptions => {
  const tags = Array.isArray(record.allowedTags) ? record.allowedTags : []
  const attributes = record.allowedAttributes === false ? {} : (record.allowedAttributes ?? {})
  return {
    ...record,
    allowedTags: tags.filter((tag) => tag !== 'img'),
    allowedAttributes: Object.fromEntries(
      Object.entries(attributes).filter(([tag]) => tag !== 'img')
    ),
  }
}
