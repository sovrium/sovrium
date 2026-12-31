/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The email profile of the one canonical sanitizer (`html-sanitization.ts`,
 * security rule S2): what a message body the operator authored may keep beside
 * the rich-text allowlist. It is a profile of that sanitizer, never a second
 * one: only `sanitizeRichTextHTML` runs it.
 */

import type sanitizeHtml from 'sanitize-html'

/** One CSS length or keyword token: `0`, `24px`, `1.5em`, `100%`, `auto` — never negative. */
const LENGTH = String.raw`(?:0|\d+(?:\.\d+)?(?:px|em|rem|%|pt)?|auto)`
/** One to four lengths, as `padding` and `margin` take them. */
const LENGTHS = new RegExp(String.raw`^${LENGTH}(?:\s+${LENGTH}){0,3}$`, 'i')
const ONE_LENGTH = new RegExp(String.raw`^(?:${LENGTH}|normal)$`, 'i')
/** A colour: a hex value, a named colour, or `rgb()`/`rgba()`/`hsl()`/`hsla()` of plain numbers. */
const COLOR = String.raw`(?:#[0-9a-f]{3,8}|[a-z]+|rgba?\(\s*[\d.\s,%]+\)|hsla?\(\s*[\d.\s,%deg]+\))`
const COLOR_VALUE = new RegExp(String.raw`^${COLOR}$`, 'i')
/** A border shorthand or side: width, style and colour tokens, nothing that calls a function. */
const BORDER = new RegExp(
  String.raw`^(?:none|0|(?:(?:${LENGTH}|thin|medium|thick)\s+)?(?:none|solid|dotted|dashed|double)(?:\s+${COLOR})?)$`,
  'i'
)
// eslint-disable-next-line functional/prefer-immutable-types -- a RegExp is what sanitize-html's allowedStyles slot takes
const keyword = (...words: readonly string[]): RegExp => new RegExp(`^(?:${words.join('|')})$`, 'i')

/**
 * The inline CSS an email template may keep: the layout properties email
 * clients honour, each with an anchored value pattern. Nothing that loads a
 * resource (`url()`), computes (`expression`, `var()`, `calc()`), positions
 * outside the flow (`position`, `z-index`, `transform`) or hides text.
 */
// eslint-disable-next-line functional/prefer-immutable-types -- assigned straight into sanitize-html's mutable `allowedStyles` option slot
const EMAIL_STYLES: Record<string, RegExp[]> = {
  color: [COLOR_VALUE],
  'background-color': [COLOR_VALUE],
  'font-family': [/^[a-z0-9 ,'"-]+$/i],
  'font-size': [ONE_LENGTH],
  'font-weight': [keyword('normal', 'bold', 'bolder', 'lighter', '[1-9]00')],
  'font-style': [keyword('normal', 'italic', 'oblique')],
  'line-height': [ONE_LENGTH],
  'letter-spacing': [ONE_LENGTH],
  'text-align': [keyword('left', 'right', 'center', 'justify', 'start', 'end')],
  'text-decoration': [keyword('none', 'underline', 'line-through', 'overline')],
  'text-transform': [keyword('none', 'uppercase', 'lowercase', 'capitalize')],
  'vertical-align': [keyword('top', 'middle', 'bottom', 'baseline', 'text-top', 'text-bottom')],
  'white-space': [keyword('normal', 'nowrap', 'pre', 'pre-wrap', 'pre-line')],
  ...Object.fromEntries(
    ['padding', 'margin'].flatMap((side) => [
      [side, [LENGTHS]],
      ...['top', 'right', 'bottom', 'left'].map((edge) => [`${side}-${edge}`, [ONE_LENGTH]]),
    ])
  ),
  ...Object.fromEntries(
    ['border', 'border-top', 'border-right', 'border-bottom', 'border-left'].map((p) => [
      p,
      [BORDER],
    ])
  ),
  'border-radius': [LENGTHS],
  'border-collapse': [keyword('collapse', 'separate')],
  'border-spacing': [LENGTHS],
  width: [ONE_LENGTH],
  'min-width': [ONE_LENGTH],
  'max-width': [ONE_LENGTH],
  height: [ONE_LENGTH],
  display: [keyword('block', 'inline', 'inline-block', 'table', 'table-row', 'table-cell', 'none')],
  'mso-line-height-rule': [keyword('exactly', 'at-least')],
  'mso-table-lspace': [ONE_LENGTH],
  'mso-table-rspace': [ONE_LENGTH],
}

/** The table-layout attributes email clients still read. */
const LAYOUT_ATTRIBUTES: readonly string[] = ['align', 'valign', 'bgcolor', 'width', 'height']

/**
 * The email profile, built on the rich-text one (`richText`, its tags `tags`):
 * the sectioning elements a letterhead frames a message with, inline `style`
 * checked against {@link EMAIL_STYLES}, the table-layout attributes, images
 * over https or `cid:` only, and every link opened without a reference back.
 */
export const emailOptionsFrom = (
  // eslint-disable-next-line functional/prefer-immutable-types -- sanitize-html options are mutable by library design; the rich-text profile is spread, never changed
  richText: sanitizeHtml.IOptions,
  tags: readonly string[]
  // eslint-disable-next-line functional/prefer-immutable-types -- what sanitize-html takes: its options object is mutable by library design
): sanitizeHtml.IOptions => ({
  ...richText,
  // The sectioning elements a letterhead or a layout partial frames a message
  // with are structure only: no attribute beyond the global ones below.
  allowedTags: [
    ...tags,
    'center',
    'small',
    'tfoot',
    'caption',
    'colgroup',
    'col',
    'header',
    'footer',
    'main',
    'section',
    'article',
  ],
  allowedAttributes: {
    a: ['href', 'title', 'target', 'rel', 'style'],
    img: ['src', 'alt', 'title', 'width', 'height', 'border', 'style'],
    table: ['role', 'border', 'cellpadding', 'cellspacing', ...LAYOUT_ATTRIBUTES],
    td: ['colspan', 'rowspan', ...LAYOUT_ATTRIBUTES],
    th: ['colspan', 'rowspan', 'scope', ...LAYOUT_ATTRIBUTES],
    tr: [...LAYOUT_ATTRIBUTES],
    col: ['span', 'width'],
    '*': ['class', 'id', 'style', 'dir', 'lang', 'role', 'align'],
  },
  allowedStyles: { '*': EMAIL_STYLES },
  // Images over https or as an inline attachment (`cid:`), never `http:` or `data:`.
  allowedSchemesByTag: { img: ['https', 'cid'] },
  // A quote in text stays escaped as the template escaped it, so markup from
  // data reads as text in the source too (`&lt;a href=&quot;…`), not only on screen.
  textFilter: (text) => text.replace(/"/g, '&quot;'),
  // The rich-text profile's own (a list's start, a cell span bounded 1 to 100),
  // and a link leaves the message without handing the opener a reference to it.
  transformTags: {
    ...richText.transformTags,
    a: (tagName, attribs) => ({
      tagName,
      attribs: { ...attribs, rel: 'noopener noreferrer' },
    }),
  },
})
