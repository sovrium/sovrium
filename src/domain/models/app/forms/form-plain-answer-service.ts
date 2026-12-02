/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { escapeHtmlText } from '@/domain/kernel/sanitize/html-escaping'

/**
 * A rich-text answer posted as plain text, as a text area without JavaScript
 * sends it, read as HTML. Kept apart from the sanitizer, so a reading of a
 * starting value (the form's renderer) does not need it.
 */

/** An HTML tag: a `<` followed by a letter, a `/` or a `!`; a lone `<` is text. */
const HTML_TAG = /<[a-z/!]/i

/** Whether an answer holds an HTML tag, and so is read as HTML rather than as plain text. */
export const holdsHtmlTag = (answer: string): boolean => HTML_TAG.test(answer)

/**
 * A plain answer as HTML: escaped, a paragraph for each run of text between
 * blank lines, a `<br>` for each single line break inside one.
 */
export const plainAnswerToHtml = (answer: string): string =>
  answer
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t]*\n\s*/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph !== '')
    .map(
      (paragraph) =>
        `<p>${paragraph
          .split(/[ \t]*\n[ \t]*/)
          .map(escapeHtmlText)
          .join('<br>')}</p>`
    )
    .join('')
