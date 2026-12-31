/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** A `<` and what makes it a tag, a closing tag, a comment or an instruction. */
const TAG_START = /<[a-z/!?]/i

/** A whole web address, as Markdown writes one between `<` and `>`. */
const WEB_ADDRESS = /^https?:\/\/[^\s<]+$/i

/**
 * `text` with each tag left out, from its `<` to the next `>`, for words shown
 * as text and never drawn as HTML. A web address between the two is kept, bare.
 * The text is cut once, at each `>`; one that closes no tag stays.
 */
const withoutClosedTags = (text: string): string =>
  text
    .split('>')
    .map((segment, index, segments) => {
      if (index === segments.length - 1) return segment
      const open = segment.search(TAG_START)
      if (open === -1) return `${segment}>`
      const inside = segment.slice(open + 1)
      return `${segment.slice(0, open)}${WEB_ADDRESS.test(inside) ? inside : ''}`
    })
    .join('')

/**
 * Words with their HTML tags left out, whatever the tags are nested in or cut
 * off by: in the result, no `<` is followed by what would make it a tag.
 *
 * Any other `<` is a character of the text and is kept with the words around
 * it, so a comparison (`a < 5 and b > 3`) is returned as it is. One written
 * against a word that no `>` closes (`a <b`) is set apart from it (`a < b`).
 */
export const textWithoutTags = (text: string): string =>
  withoutClosedTags(text)
    .split('<')
    .map((part, index) => (index > 0 && TAG_START.test(`<${part}`) ? ` ${part}` : part))
    .join('<')
