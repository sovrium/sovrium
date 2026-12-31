/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { escapeHtmlDoubleQuotedAttribute } from '@/domain/kernel/sanitize/html-escaping'
import { sanitizeRichTextHTML } from '@/domain/kernel/sanitize/html-sanitization'
import { splitMentionMarkup } from '@/domain/models/app/tables/comment-mention-markup-service'
import { renderCommentMarkdown } from '@/infrastructure/markdown/comment-markdown-renderer'

/**
 * A comment's formatted text, as every answer carrying a comment serves it
 * (`contentHtml`): its stored Markdown rendered at read time, with each mention
 * resolved for this reader, through the one sanitizer (S2).
 *
 * A mention becomes a placeholder of private-use characters before the
 * Markdown is rendered, so no name ever passes through the Markdown parser,
 * and is replaced by its `span` before the sanitizer runs, so the sanitizer
 * judges the whole result. A placeholder inside a link's address is
 * percent-encoded by the parser and never replaced; one inside a quoted
 * attribute is replaced by markup carrying no quote, so it stays inside it.
 */

/** The marks a mention placeholder is written between; stripped from what a person wrote. */
const OPEN = ''
const CLOSE = ''
const PLACEHOLDER = /(\d+)/g
const MARKS = /[]/g

/** A person a comment names, as the reader may see her. */
interface NamedMention {
  readonly id: string
  readonly name: string
}

/** The formatted text of `content`, its mentions named from `mentions`, else `unknown`. */
export const commentContentHtml = (
  content: string,
  mentions: readonly NamedMention[],
  unknown: string
): string => {
  const nameOf = new Map(mentions.map((mention) => [mention.id, mention.name]))
  const segments = splitMentionMarkup(content.replace(MARKS, ''))
  // A placeholder carries its segment's position, so the mention is found again by it.
  const source = segments
    .map((segment, index) =>
      segment.kind === 'text' ? segment.text : `${OPEN}${String(index)}${CLOSE}`
    )
    .join('')
  const html = renderCommentMarkdown(source).replace(PLACEHOLDER, (_, index: string) => {
    const segment = segments[Number(index)]
    const name = segment?.kind === 'mention' ? nameOf.get(segment.id) : undefined
    const label = name === undefined ? unknown : `@${name}`
    return `<span data-comment-mention>${escapeHtmlDoubleQuotedAttribute(label)}</span>`
  })
  return sanitizeRichTextHTML(html, { profile: 'comment' }).trim()
}
