/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A web page read as text for the `http/readPage` step.
 *
 * The page is untrusted (a URL from trigger data), so it is read by a
 * hand-written scanner, not a DOM and not a regular expression over the
 * markup:
 *
 *  1. ONE pass over the decoded page, by index. A `<` that opens no tag is
 *     text, and the scan moves on from the next character, so a page made of
 *     nothing but `<` costs its length;
 *  2. every start tag is counted as it is read, and the scan stops at the
 *     first one past {@link MAX_PAGE_ELEMENTS}: such a page is refused, never
 *     half read;
 *  3. `script`, `style` (and the other raw-text elements) end only at their
 *     own end tag, so a `</div>` inside a script's string is script; the
 *     content of `script`, `style`, `noscript`, `template` and `svg` never
 *     reaches the text; comments, `<!...>` and `<?...>` are skipped;
 *  4. block elements become line breaks; runs of ASCII whitespace become one
 *     space, each line is trimmed and empty lines are dropped. A no-break
 *     space stays one;
 *  5. character references are decoded in one pass over each run of text:
 *     the common named ones, and decimal or hexadecimal ones, whose invalid
 *     code points (zero, a surrogate, past U+10FFFF) become U+FFFD;
 *  6. a control character (C0 but tab, line feed and carriage return, DEL,
 *     C1) is DROPPED from the text: the text is a reading of the page, and a
 *     stray control character must not fail every read of it.
 *
 * The text is data. It is never markup again: nothing here produces HTML.
 * Pure.
 */

/** The most elements a page may hold before it is refused. */
export const MAX_PAGE_ELEMENTS = 200_000

/** A page read: its title and its text, or why it was refused. */
export type PageTextResult =
  | { readonly ok: true; readonly title: string; readonly text: string }
  | { readonly ok: false; readonly reason: string }

/** Elements whose content is raw text, ending only at their own end tag. */
const RAW_TEXT_ELEMENTS: ReadonlySet<string> = new Set([
  'script',
  'style',
  'xmp',
  'iframe',
  'noembed',
  'noframes',
  'textarea',
  'title',
])

/** Raw-text elements whose content is text (character references decoded). */
const RCDATA_ELEMENTS: ReadonlySet<string> = new Set(['textarea', 'title'])

/** Elements whose content never reaches the text. */
const DROPPED_ELEMENTS: ReadonlySet<string> = new Set(['noscript', 'template', 'svg', 'math'])

/** Elements that break the text into lines. */
const BLOCK_ELEMENTS: ReadonlySet<string> = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'body',
  'br',
  'caption',
  'dd',
  'details',
  'dialog',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'head',
  'header',
  'hr',
  'html',
  'legend',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'summary',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'ul',
])

/** The named character references decoded; any other name is left as written. */
const NAMED_REFERENCES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  laquo: '«',
  raquo: '»',
  lsquo: '\u2018',
  rsquo: '\u2019',
  sbquo: '\u201a',
  ldquo: '\u201c',
  rdquo: '\u201d',
  bdquo: '\u201e',
  ndash: '\u2013',
  mdash: '\u2014',
  hellip: '\u2026',
  bull: '\u2022',
  middot: '\u00b7',
  copy: '\u00a9',
  reg: '\u00ae',
  trade: '\u2122',
  deg: '\u00b0',
  euro: '\u20ac',
  pound: '\u00a3',
  yen: '\u00a5',
  cent: '\u00a2',
  sect: '\u00a7',
  para: '\u00b6',
  times: '\u00d7',
  divide: '\u00f7',
  plusmn: '\u00b1',
  sup2: '²',
  sup3: '\u00b3',
  frac12: '\u00bd',
  frac14: '\u00bc',
  frac34: '\u00be',
  shy: '\u00ad',
  iexcl: '\u00a1',
  iquest: '\u00bf',
  agrave: 'à',
  aacute: '\u00e1',
  acirc: 'â',
  auml: '\u00e4',
  atilde: '\u00e3',
  aring: '\u00e5',
  aelig: '\u00e6',
  ccedil: '\u00e7',
  egrave: 'è',
  eacute: 'é',
  ecirc: '\u00ea',
  euml: '\u00eb',
  igrave: '\u00ec',
  iacute: '\u00ed',
  icirc: '\u00ee',
  iuml: '\u00ef',
  ntilde: '\u00f1',
  ograve: '\u00f2',
  oacute: '\u00f3',
  ocirc: '\u00f4',
  ouml: '\u00f6',
  otilde: '\u00f5',
  oslash: '\u00f8',
  oelig: '\u0153',
  ugrave: '\u00f9',
  uacute: '\u00fa',
  ucirc: '\u00fb',
  uuml: '\u00fc',
  yuml: '\u00ff',
  szlig: '\u00df',
  Agrave: '\u00c0',
  Aacute: '\u00c1',
  Acirc: '\u00c2',
  Auml: '\u00c4',
  Ccedil: '\u00c7',
  Egrave: '\u00c8',
  Eacute: '\u00c9',
  Ecirc: '\u00ca',
  Euml: '\u00cb',
  Icirc: '\u00ce',
  Iuml: '\u00cf',
  Ocirc: '\u00d4',
  Ouml: '\u00d6',
  OElig: '\u0152',
  Ugrave: '\u00d9',
  Ucirc: '\u00db',
  Uuml: '\u00dc',
}

/** The longest named reference above, so a scan for one never runs past it. */
const LONGEST_NAME = 8

const REPLACEMENT = '\ufffd'

/** A control character dropped from the text: C0 but tab, LF and CR, DEL, C1. */
const isDroppedControl = (code: number): boolean =>
  (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) || (code >= 0x7f && code <= 0x9f)

const isAsciiLetter = (code: number): boolean =>
  (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)

const isAsciiDigit = (code: number): boolean => code >= 0x30 && code <= 0x39

const isHexDigit = (code: number): boolean =>
  isAsciiDigit(code) || (code >= 0x41 && code <= 0x46) || (code >= 0x61 && code <= 0x66)

/** A character that may continue a tag name. */
const isNameChar = (code: number): boolean =>
  isAsciiLetter(code) || isAsciiDigit(code) || code === 0x2d || code === 0x3a || code === 0x5f

/** The text a numeric reference names; an invalid code point is U+FFFD, a control nothing. */
const fromCodePoint = (code: number): string => {
  if (code === 0 || code > 0x10_ff_ff || (code >= 0xd8_00 && code <= 0xdf_ff)) return REPLACEMENT
  return isDroppedControl(code) ? '' : String.fromCodePoint(code)
}

/* eslint-disable functional/no-expression-statements, functional/immutable-data, functional/no-loop-statements, functional/no-let, functional/prefer-immutable-types, no-restricted-syntax -- the scan walks a page of up to 5 MiB once by index and appends each run of text as it completes; a functional fold would copy the text read so far at every run, and recursion would exhaust the stack on a page of many tags */

/** A numeric reference at `at` (just past `&#`): its text and where the scan goes on, or none. */
const numericReference = (
  text: string,
  at: number
): { readonly value: string; readonly next: number } | undefined => {
  const hex = text.charCodeAt(at) === 0x78 || text.charCodeAt(at) === 0x58
  const start = hex ? at + 1 : at
  let index = start
  let code = 0
  // Held at U+110000 once past U+10FFFF, so a long run of digits stays one
  // invalid code point instead of growing a number without bound.
  while (index < text.length && (hex ? isHexDigit : isAsciiDigit)(text.charCodeAt(index))) {
    code = Math.min(code * (hex ? 16 : 10) + parseInt(text.charAt(index), 16), 0x11_00_00)
    index += 1
  }
  if (index === start) return undefined
  const next = text.charCodeAt(index) === 0x3b ? index + 1 : index
  return { value: fromCodePoint(code), next }
}

/** A named reference at `at` (just past `&`): its text and where the scan goes on, or none. */
const namedReference = (
  text: string,
  at: number
): { readonly value: string; readonly next: number } | undefined => {
  let index = at
  while (
    index < text.length &&
    index - at <= LONGEST_NAME &&
    (isAsciiLetter(text.charCodeAt(index)) || isAsciiDigit(text.charCodeAt(index)))
  ) {
    index += 1
  }
  if (text.charCodeAt(index) !== 0x3b) return undefined
  const name = text.slice(at, index)
  return Object.hasOwn(NAMED_REFERENCES, name)
    ? { value: NAMED_REFERENCES[name] ?? '', next: index + 1 }
    : undefined
}

/**
 * Decode the character references of one run of text and drop its control
 * characters, in one pass: each `&` is read once, and a reference that is not
 * one is left as written.
 */
export const decodeCharacterReferences = (text: string): string => {
  let out = ''
  let copied = 0
  let index = 0
  while (index < text.length) {
    const code = text.charCodeAt(index)
    if (code === 0x26) {
      const reference =
        text.charCodeAt(index + 1) === 0x23
          ? numericReference(text, index + 2)
          : namedReference(text, index + 1)
      if (reference !== undefined) {
        out += text.slice(copied, index) + reference.value
        index = reference.next
        copied = index
        continue
      }
    } else if (isDroppedControl(code)) {
      out += text.slice(copied, index)
      copied = index + 1
    }
    index += 1
  }
  return copied === 0 ? text : out + text.slice(copied)
}

/** Drop the control characters of a plain-text page, keeping its layout as written. */
export const plainPageText = (text: string): string => {
  let out = ''
  let copied = 0
  for (let index = 0; index < text.length; index += 1) {
    if (isDroppedControl(text.charCodeAt(index))) {
      out += text.slice(copied, index)
      copied = index + 1
    }
  }
  return copied === 0 ? text : out + text.slice(copied)
}

/** Runs of ASCII whitespace, one space each: a single character class, linear. */
const ASCII_WHITESPACE = /[\t\n\f\r ]+/g

/** The tag at `at` (on `<`): its lower-case name, whether it ends one, and where it closes. */
interface Tag {
  readonly name: string
  readonly closing: boolean
  readonly selfClosing: boolean
  readonly next: number
}

/** Where a tag's attributes end: past the `>` outside quotes, or the end of the page. */
const tagEnd = (html: string, from: number): { readonly next: number; readonly slash: boolean } => {
  let index = from
  let quote = 0
  while (index < html.length) {
    const code = html.charCodeAt(index)
    if (quote !== 0) {
      if (code === quote) quote = 0
    } else if (code === 0x22 || code === 0x27) {
      quote = code
    } else if (code === 0x3e) {
      return { next: index + 1, slash: html.charCodeAt(index - 1) === 0x2f }
    }
    index += 1
  }
  return { next: html.length, slash: false }
}

/** The tag opening at `at`, or `undefined` when the `<` there opens none (it is text). */
const readTag = (html: string, at: number): Tag | undefined => {
  const closing = html.charCodeAt(at + 1) === 0x2f
  const nameStart = closing ? at + 2 : at + 1
  if (!isAsciiLetter(html.charCodeAt(nameStart))) return undefined
  let index = nameStart + 1
  while (index < html.length && isNameChar(html.charCodeAt(index))) index += 1
  const name = html.slice(nameStart, index).toLowerCase()
  const end = tagEnd(html, index)
  return { name, closing, selfClosing: end.slash, next: end.next }
}

/** Where markup that is not an element (`<!--\u2026-->`, `<!\u2026>`, `<?\u2026>`) ends, or `undefined`. */
const declarationEnd = (html: string, at: number): number | undefined => {
  const next = html.charCodeAt(at + 1)
  if (next !== 0x21 && next !== 0x3f) return undefined
  if (html.startsWith('<!--', at)) {
    const close = html.indexOf('-->', at + 4)
    return close === -1 ? html.length : close + 3
  }
  const close = html.indexOf('>', at + 2)
  return close === -1 ? html.length : close + 1
}

/** Where the raw text of `name`, starting at `from`, ends: the start of its end tag, or the page's end. */
const rawTextEnd = (html: string, from: number, name: string): number => {
  let index = html.indexOf('</', from)
  while (index !== -1) {
    const after = html.charCodeAt(index + 2 + name.length)
    if (
      html.slice(index + 2, index + 2 + name.length).toLowerCase() === name &&
      !isNameChar(after)
    ) {
      return index
    }
    index = html.indexOf('</', index + 2)
  }
  return html.length
}

/** Lines trimmed, empty ones dropped, each run of ASCII whitespace one space. */
const linesOf = (pieces: readonly string[]): string =>
  pieces
    .join('')
    .split('\n')
    .map((line) => line.replace(ASCII_WHITESPACE, ' ').trim())
    .filter((line) => line !== '')
    .join('\n')

/** The scanner's running state: the text read, the title, the element count, the drop nesting. */
interface ScanState {
  readonly pieces: string[]
  title: string | undefined
  elements: number
  dropped: string | undefined
  droppedDepth: number
}

/** Append a run of text, unless it sits inside a dropped element. */
const appendText = (state: ScanState, html: string, from: number, to: number): void => {
  if (to > from && state.dropped === undefined) {
    state.pieces.push(
      decodeCharacterReferences(html.slice(from, to).replace(ASCII_WHITESPACE, ' '))
    )
  }
}

/** Track entering and leaving a dropped element (nested ones of the same name included). */
const trackDropped = (state: ScanState, tag: Tag): void => {
  if (state.dropped === undefined) {
    if (!tag.closing && !tag.selfClosing && DROPPED_ELEMENTS.has(tag.name)) {
      state.dropped = tag.name
      state.droppedDepth = 1
    }
    return
  }
  if (tag.name !== state.dropped || tag.selfClosing) return
  state.droppedDepth += tag.closing ? -1 : 1
  if (state.droppedDepth === 0) state.dropped = undefined
}

/** Read a raw-text element's content (the scan stands past its start tag); where the scan goes on. */
const readRawText = (state: ScanState, html: string, tag: Tag): number => {
  const end = rawTextEnd(html, tag.next, tag.name)
  if (RCDATA_ELEMENTS.has(tag.name) && state.dropped === undefined) {
    const content = decodeCharacterReferences(
      html.slice(tag.next, end).replace(ASCII_WHITESPACE, ' ')
    )
    if (tag.name === 'title') state.title ??= content.trim()
    else state.pieces.push(content)
  }
  return end
}

/** The refusal of a page holding too many elements. */
const TOO_MANY_ELEMENTS = `the page holds more than ${String(MAX_PAGE_ELEMENTS)} elements`

/**
 * Take one tag: count it, track the dropped elements, break the line, read a
 * raw-text element's content. Where the scan goes on, or `undefined` once
 * the page holds more elements than its bound.
 */
const takeTag = (state: ScanState, html: string, tag: Tag): number | undefined => {
  if (!tag.closing) {
    state.elements += 1
    if (state.elements > MAX_PAGE_ELEMENTS) return undefined
  }
  trackDropped(state, tag)
  if (BLOCK_ELEMENTS.has(tag.name) && state.dropped === undefined) state.pieces.push('\n')
  const raw = !tag.closing && !tag.selfClosing && RAW_TEXT_ELEMENTS.has(tag.name)
  return raw ? readRawText(state, html, tag) : tag.next
}

/**
 * Read an HTML page into its title and text, or refuse it when it holds more
 * than {@link MAX_PAGE_ELEMENTS} elements. Linear in the page's length.
 */
export const htmlPageText = (html: string): PageTextResult => {
  const state: ScanState = {
    pieces: [],
    title: undefined,
    elements: 0,
    dropped: undefined,
    droppedDepth: 0,
  }
  let runStart = 0
  let index = html.indexOf('<')
  while (index !== -1) {
    const declaration = declarationEnd(html, index)
    const tag = declaration === undefined ? readTag(html, index) : undefined
    if (declaration === undefined && tag === undefined) {
      // A `<` that opens nothing is text; the run of text goes on past it.
      index = html.indexOf('<', index + 1)
      continue
    }
    appendText(state, html, runStart, index)
    const next = tag === undefined ? declaration : takeTag(state, html, tag)
    if (next === undefined) return { ok: false, reason: TOO_MANY_ELEMENTS }
    runStart = next
    index = html.indexOf('<', runStart)
  }
  appendText(state, html, runStart, html.length)
  return { ok: true, title: state.title ?? '', text: linesOf(state.pieces) }
}

/* eslint-enable functional/no-expression-statements, functional/immutable-data, functional/no-loop-statements, functional/no-let, functional/prefer-immutable-types, no-restricted-syntax -- the index scan ends here */
