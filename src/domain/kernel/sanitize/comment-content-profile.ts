/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The comment profile of the one canonical sanitizer (`html-sanitization.ts`,
 * security rule S2): what a record comment's formatted text may keep. A
 * comment is written by the app's users and anyone the table lets comment, a
 * guest included, so it keeps the formatting its Markdown gives and nothing
 * that loads or reaches past it:
 *
 * - paragraphs and line breaks, bold, italic, strikethrough, code, quotes and
 *   the two lists; no image, no table, no heading, no `class` and no `id`;
 * - every link is served with {@link COMMENT_LINK_REL}, whatever was written,
 *   and no `target`;
 * - a mention is a `span` carrying `data-comment-mention`, the one attribute a
 *   `span` keeps.
 *
 * This is a profile of that sanitizer, never a second one: only
 * `sanitizeRichTextHTML` runs it.
 */

import type sanitizeHtml from 'sanitize-html'

/** The relation every link of a comment is served with: user content, not endorsed. */
export const COMMENT_LINK_REL = 'nofollow ugc noopener'

/** The tags a comment's formatted text keeps. */
const COMMENT_TAGS: readonly string[] = [
  'p',
  'br',
  'strong',
  'b',
  'em',
  'i',
  's',
  'code',
  'pre',
  'blockquote',
  'a',
  'ul',
  'ol',
  'li',
  'span',
]

/** The `<a>` transform of the comment profile: no `target`, `rel` set to {@link COMMENT_LINK_REL}. */
export const commentLinkOnly = (
  tagName: string,
  attribs: Readonly<Record<string, string>>
): { readonly tagName: string; readonly attribs: Record<string, string> } => ({
  tagName,
  attribs: {
    ...Object.fromEntries(Object.entries(attribs).filter(([name]) => name !== 'target')),
    rel: COMMENT_LINK_REL,
  },
})

/**
 * The comment profile, built on the rich-text one (`richText`): its link
 * schemes and list rule, the tags above, and links served as
 * {@link commentLinkOnly} writes them.
 */
export const commentOptionsFrom = (
  // eslint-disable-next-line functional/prefer-immutable-types -- sanitize-html options are mutable by library design; the rich-text profile is spread, never changed
  richText: sanitizeHtml.IOptions
  // eslint-disable-next-line functional/prefer-immutable-types -- what sanitize-html takes: its options object is mutable by library design
): sanitizeHtml.IOptions => ({
  ...richText,
  allowedTags: [...COMMENT_TAGS],
  allowedAttributes: {
    a: ['href', 'rel'],
    ol: ['start'],
    span: ['data-comment-mention'],
  },
  transformTags: { ...richText.transformTags, a: commentLinkOnly },
})
