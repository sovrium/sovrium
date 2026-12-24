/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import MarkdownIt from 'markdown-it'
import { pinLinkifyBehaviour } from '@/infrastructure/markdown/pin-linkify-behaviour'

/**
 * The Markdown renderer behind a record comment's formatted text — a SEPARATE
 * frozen instance, because a comment is written by the app's users (a guest
 * included) and gets a narrower policy than a page:
 *
 *  - `html: false`: raw HTML in a comment is escaped to visible text, never parsed.
 *  - `breaks: true`: a single newline is a line break, so a plain comment
 *    written over several lines reads on as many lines.
 *  - images, headings and tables are off: `![alt](url)` stays text (an image
 *    is fetched the moment it is drawn), `#` stays a character.
 *
 * Links get their relation from the sanitizer's comment profile. The output
 * always passes the ONE canonical sanitizer before it reaches anyone (S2);
 * this renderer is the narrowing, not the boundary.
 */
const createCommentRenderer = () => {
  const md = new MarkdownIt({ html: false, linkify: true, breaks: true }).disable([
    'image',
    'heading',
    'lheading',
    'table',
  ])
  pinLinkifyBehaviour(md)
  return md
}

const COMMENT_RENDERER = createCommentRenderer()

Object.freeze(COMMENT_RENDERER.renderer.rules)

/** Render a comment's Markdown into HTML, for the canonical sanitizer to clean. */
export const renderCommentMarkdown = (source: string): string => COMMENT_RENDERER.render(source)
