/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Pure HTML sanitization for rich-text and custom-HTML content.
 *
 * Backed by `sanitize-html`, a parser-based (htmlparser2) sanitizer. It
 * tokenises HTML with a real parser instead of regex, so the bypass classes
 * that defeat every regex stripper — nested/interleaved tags
 * (`<scr<script>ipt>`), exotic tag terminators (`</script\t\n bar>`), URL
 * scheme obfuscation, and unconsidered schemes (`data:`, `vbscript:`) — are
 * closed by construction rather than patched case-by-case.
 *
 * Three entry points:
 *  - `sanitizeRichTextHTML` — allowlist sanitiser for HTML that is rendered
 *    into the page (`customHTML` page components, and, with the record
 *    profile `sanitizeRecordRichText` names, a record's rich text). Keeps a
 *    safe tag/attribute set; drops `<script>/<iframe>/<object>/<embed>`, all
 *    inline `on*` handlers, and any non-`http(s)`/`mailto` URL scheme.
 *  - `stripHtmlToText` — removes ALL markup, returning text content only.
 *    For inputs where HTML must never survive (the auth `name` field, the
 *    `{{stripHtml}}` template helper).
 *  - `sanitizeSvgDrawing` — allowlist sanitiser for one SVG file the operator
 *    shipped, written into the page so it can read the page's colours. Its own
 *    profile: nothing of it reaches the two above.
 *
 * Runs in pure JS with no DOM dependency, so it is safe to call from both
 * server (Bun/Node SSR) and client.
 *
 * This is the single canonical HTML sanitiser (security rule S2) — never add
 * a second one.
 * Asserted by a pages CRUD wysiwyg spec and APP-PAGES-CUSTOM-HTML-*.
 */

import sanitizeHtml from 'sanitize-html'
import { cellSpanBounded } from './cell-span'
import { commentOptionsFrom } from './comment-content-profile'
import { emailOptionsFrom } from './email-sanitize-profile'
import { DEFAULT_LINK_SCHEMES, linkSchemesWith } from './link-schemes'
import { listStartOnly } from './list-start'
import { formOptionsFrom, recordOptionsFrom } from './record-content-profile'
import { readSvgDrawing, svgDrawingProfile, type SvgDrawing } from './svg-drawing-profile'

export type { SvgDrawing } from './svg-drawing-profile'

/**
 * Tags permitted in rendered rich-text / customHTML. Structural and
 * text-formatting elements only — every element that can host its own JS
 * context (`script`, `iframe`, `object`, `embed`, `style`) is intentionally
 * absent and therefore stripped.
 */
const ALLOWED_TAGS: readonly string[] = [
  'p',
  'br',
  'hr',
  'span',
  'div',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'strong',
  'b',
  'em',
  'i',
  's',
  'u',
  'sub',
  'sup',
  'code',
  'pre',
  'blockquote',
  'a',
  'img',
  'ul',
  'ol',
  'li',
  'table',
  'caption',
  'thead',
  'tbody',
  'tr',
  'td',
  'th',
]

/**
 * Attributes permitted per tag — the XSS boundary for `sanitizeRichTextHTML`.
 * Deliberately minimal: `style` is excluded (CSS-injection surface) and no
 * `on*` handler is listed (event handlers are stripped by construction).
 *
 *  - `a`   — `href` (scheme-filtered via `allowedSchemes`) plus link metadata.
 *  - `img` — `src` (scheme-filtered) plus descriptive/size attributes.
 *  - `ol`  — `start`, kept only as a number (`list-start.ts`).
 *  - `th`/`td` — the attributes that tie a cell to its headers and spans
 *    (`scope`, `colspan`, `rowspan`, `headers`, `abbr`), so a table keeps
 *    what assistive technology reads it by; a span is bounded to 1..100
 *    (`cell-span.ts`).
 *  - `'*'` — `class`/`id` on every tag, so customHTML can be located by
 *    selector (`.custom`, `#sandbox-target`).
 */
// eslint-disable-next-line functional/prefer-immutable-types -- same library constraint as RICH_TEXT_OPTIONS below: sanitizeHtml.IOptions['allowedAttributes'] is mutable by design, and this value is assigned straight into that mutable option slot
const ALLOWED_ATTRIBUTES: sanitizeHtml.IOptions['allowedAttributes'] = {
  a: ['href', 'title', 'target', 'rel'],
  img: ['src', 'alt', 'title', 'width', 'height'],
  ol: ['start'],
  th: ['scope', 'colspan', 'rowspan', 'headers', 'abbr'],
  td: ['colspan', 'rowspan', 'headers'],
  '*': ['class', 'id'],
}

// eslint-disable-next-line functional/prefer-immutable-types -- sanitizeHtml.IOptions is mutable by library design (sanitize-html fills in defaults on the options object); a Readonly<> annotation would misrepresent it
const RICH_TEXT_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [...ALLOWED_TAGS],
  allowedAttributes: ALLOWED_ATTRIBUTES,
  // Only navigable, non-scripting schemes. `javascript:`, `data:` and
  // `vbscript:` are absent, so href/src carrying them are dropped.
  allowedSchemes: [...DEFAULT_LINK_SCHEMES],
  allowProtocolRelative: false,
  // These tags are dropped *together with* their text content.
  nonTextTags: ['script', 'style', 'textarea', 'option', 'noscript'],
  transformTags: { ol: listStartOnly, td: cellSpanBounded, th: cellSpanBounded },
}

/**
 * `sanitize-html` renders void elements as `<img ... />` (XHTML self-close).
 * The editor and existing stored content use the bare HTML5 void form
 * (`<img ...>`), so the trailing ` />` is normalised to `>`.
 *
 * This is unambiguous: `sanitize-html` HTML-escapes `>` to `&gt;` inside
 * attribute values, so a literal ` />` in its output is only ever a
 * void-element self-close — never attribute content.
 */
function normaliseVoidElements(html: string): string {
  return html.replace(/ \/>/g, '>')
}

/** The email profile: the rich-text one widened with inline styles and table layout. */
// eslint-disable-next-line functional/prefer-immutable-types -- sanitize-html options are mutable by library design (see RICH_TEXT_OPTIONS)
const EMAIL_OPTIONS: sanitizeHtml.IOptions = emailOptionsFrom(RICH_TEXT_OPTIONS, ALLOWED_TAGS)

/** The record profile: a record's rich text, written by the app's users (`record-content-profile.ts`). */
// eslint-disable-next-line functional/prefer-immutable-types -- sanitize-html options are mutable by library design (see RICH_TEXT_OPTIONS)
const RECORD_OPTIONS: sanitizeHtml.IOptions = recordOptionsFrom(RICH_TEXT_OPTIONS)

/** The form profile: a hosted form's rich-text answer, the record profile less `img`. */
// eslint-disable-next-line functional/prefer-immutable-types -- sanitize-html options are mutable by library design (see RICH_TEXT_OPTIONS)
const FORM_OPTIONS: sanitizeHtml.IOptions = formOptionsFrom(RECORD_OPTIONS)

/** The comment profile: a record comment's formatted text (`comment-content-profile.ts`). */
// eslint-disable-next-line functional/prefer-immutable-types -- sanitize-html options are mutable by library design (see RICH_TEXT_OPTIONS)
const COMMENT_OPTIONS: sanitizeHtml.IOptions = commentOptionsFrom(RICH_TEXT_OPTIONS)

/**
 * Which allowlist a sanitize runs: `rich-text` (content the operator writes:
 * `customHTML`, markdown, help texts — no `style`), `record` (a record's rich
 * text, written by the app's users, drawn inside the operator's pages; see
 * `record-content-profile.ts`), `form` (a hosted form's rich-text answer,
 * written by whoever opens the form: the record profile less `img`), or `email` (a message body the operator
 * authored — inline `style` and the table-layout attributes email clients
 * need, each style value checked against an allowlist), or `comment` (a record
 * comment's formatted text; see `comment-content-profile.ts`). A `<style>` element is
 * never kept, in any profile.
 */
export type SanitizeProfile = 'rich-text' | 'record' | 'form' | 'email' | 'comment'

/** What a sanitize runs with: its profile, and the link schemes it keeps beside the profile's. */
export interface SanitizeOptions {
  readonly profile?: SanitizeProfile
  /** Extra schemes an `<a href>` keeps (an email step's `allowedLinkSchemes`); see `link-schemes.ts`. */
  readonly linkSchemes?: readonly string[]
}

/** Each profile's sanitize-html options. */
const PROFILE_OPTIONS: Readonly<Record<SanitizeProfile, sanitizeHtml.IOptions>> = {
  'rich-text': RICH_TEXT_OPTIONS,
  record: RECORD_OPTIONS,
  form: FORM_OPTIONS,
  email: EMAIL_OPTIONS,
  comment: COMMENT_OPTIONS,
}

/** The sanitize-html options a sanitize runs: the profile's, with links widened to the extra schemes. */
// eslint-disable-next-line functional/prefer-immutable-types -- sanitize-html options are mutable by library design (see RICH_TEXT_OPTIONS)
const optionsFor = (options: SanitizeOptions): sanitizeHtml.IOptions => {
  const profile = PROFILE_OPTIONS[options.profile ?? 'rich-text']
  const a = linkSchemesWith(options.linkSchemes)
  const byTag = typeof profile.allowedSchemesByTag === 'object' ? profile.allowedSchemesByTag : {}
  return a === undefined ? profile : { ...profile, allowedSchemesByTag: { ...byTag, a: [...a] } }
}

/**
 * Allowlist-sanitise HTML that will be rendered into the page (rich-text
 * columns, customHTML components) or sent as an email body. Strips scripts,
 * embedding sinks, inline event handlers, and dangerous URL schemes while
 * preserving safe markup; see {@link SanitizeProfile} and {@link SanitizeOptions}.
 */
export function sanitizeRichTextHTML(input: string, options: SanitizeOptions = {}): string {
  return normaliseVoidElements(sanitizeHtml(input, optionsFor(options)))
}

/** A record's rich text as it is stored, served and drawn: {@link sanitizeRichTextHTML} with the record profile. */
export const sanitizeRecordRichText = (input: string): string =>
  sanitizeRichTextHTML(input, { profile: 'record' })

/** A hosted form's rich-text answer as it is stored and drawn: {@link sanitizeRichTextHTML} with the form profile. */
export const sanitizeFormRichText = (input: string): string =>
  sanitizeRichTextHTML(input, { profile: 'form' })

/** A link the sanitizer kept as text but stripped of its address, because of its scheme. */
export interface DroppedLink {
  /** The scheme the address used, without its colon (`sovrium`, `javascript`), lower case. */
  readonly scheme: string
  /** The link's visible text, whitespace collapsed. */
  readonly text: string
}

/** The scheme an address names, read as a browser reads it: inner whitespace and controls ignored. */
const schemeOf = (href: string): string | undefined =>
  /^([a-z][a-z0-9+.-]*):/i
    .exec([...href].filter((char) => char.charCodeAt(0) > 0x20).join(''))?.[1]
    ?.toLowerCase()

/** What the watch learned of one link: its address as written, then its verdict once it closes. */
type LinkWatch =
  { readonly written: string | undefined } | { readonly verdict: DroppedLink | 'kept' }

/**
 * {@link sanitizeRichTextHTML}, plus the links it refused to keep an address
 * for, in document order. It is the SAME pass with the SAME options, watched
 * by two hooks that change nothing: the `<a>` transform notes each link's
 * address as written (then runs the profile's own transform), and the
 * exclusive filter — which keeps every element — notes, as the link closes,
 * its text and whether its `href` survived the scheme allowlist. So the HTML
 * is byte-identical to {@link sanitizeRichTextHTML}'s. A link whose address
 * names no scheme (a protocol-relative `//host`) is not reported.
 */
export function sanitizeRichTextHTMLReportingLinks(
  input: string,
  options: SanitizeOptions = {}
): { readonly html: string; readonly droppedLinks: readonly DroppedLink[] } {
  const profile = optionsFor(options)
  const own = profile.transformTags?.['a']
  // Keyed by the attribute object a link's frame carries from the transform
  // on; a Map keeps insertion order, which is the order the links open in.
  const watch = new Map<sanitizeHtml.Attributes, LinkWatch>()
  // eslint-disable-next-line functional/prefer-immutable-types -- sanitize-html options are mutable by library design (see RICH_TEXT_OPTIONS)
  const watched: sanitizeHtml.IOptions = {
    ...profile,
    transformTags: {
      ...profile.transformTags,
      a: (tagName, attribs) => {
        const out =
          typeof own === 'function' ? own(tagName, attribs) : { tagName, attribs: { ...attribs } }
        // eslint-disable-next-line functional/immutable-data, functional/no-expression-statements -- an observation of this one parse, local to the call
        watch.set(out.attribs, { written: attribs['href'] })
        return out
      },
    },
    exclusiveFilter: (frame) => {
      const seen = frame.tag === 'a' ? watch.get(frame.attribs) : undefined
      if (seen === undefined || !('written' in seen)) return false
      const scheme = seen.written === undefined ? undefined : schemeOf(seen.written)
      const dropped = scheme !== undefined && frame.attribs['href'] === undefined
      // eslint-disable-next-line functional/immutable-data, functional/no-expression-statements -- an observation of this one parse, local to the call
      watch.set(frame.attribs, {
        verdict: dropped ? { scheme, text: frame.text.replace(/\s+/g, ' ').trim() } : 'kept',
      })
      return false
    },
  }
  const html = normaliseVoidElements(sanitizeHtml(input, watched))
  const droppedLinks = [...watch.values()].flatMap((seen) =>
    'verdict' in seen && seen.verdict !== 'kept' ? [seen.verdict] : []
  )
  return { html, droppedLinks }
}

/**
 * Sanitise one SVG file for writing into a page, or `undefined` when the file
 * has no `<svg>` at its root, whatever its name says. Same parser, its own
 * allowlist: see `svg-drawing-profile.ts`.
 *
 * @param idPrefix - written on every `id` and `url(#id)`, so that a file cannot
 *   pick an id the page holds, nor reach one.
 */
export function sanitizeSvgDrawing(source: string, idPrefix: string): SvgDrawing | undefined {
  const { options, root } = svgDrawingProfile(idPrefix)
  return readSvgDrawing(sanitizeHtml(source, options).trim(), root())
}

/**
 * Strip ALL markup, returning text content only. For inputs where HTML must
 * never reach storage or output — the auth `name` field and the
 * `{{stripHtml}}` template helper.
 *
 * `sanitize-html` HTML-escapes the surviving text content (`&` → `&amp;`,
 * `<` → `&lt;`, `>` → `&gt;`). Since this function's contract is *plain
 * text*, those three entities are decoded back so callers receive literal
 * characters (e.g. `Tom & Jerry`, not `Tom &amp; Jerry`). `&amp;` is decoded
 * last so a literal `&lt;` in the input survives as `&lt;`, not `<`.
 */
export function stripHtmlToText(input: string): string {
  return sanitizeHtml(input, { allowedTags: [], allowedAttributes: {} })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

/**
 * Convert HTML to a normalised set of plain-text lines, for the
 * `file/extractText` automation handler, which flattens an HTML file into
 * visible text while preserving block-level line breaks.
 *
 * Block-closing tags (`<br>`, `</p>`, `</h1-6>`, `</div>`, `</li>`) are turned
 * into newlines first so paragraph/heading structure survives the strip; then
 * `stripHtmlToText` performs robust, parser-based tag removal + entity decode
 * (closing the nested-tag bypass and decoding `&amp;` LAST to avoid
 * double-unescaping). Each resulting line has its intra-line whitespace
 * collapsed and trimmed, and empty lines are dropped.
 *
 * The block-tag regex is a targeted, closed set — not a general
 * `<[^>]*>` strip — so it carries no incomplete-sanitization risk: the actual
 * tag stripping is delegated entirely to the parser-based `stripHtmlToText`.
 */
export function htmlToTextLines(html: string): readonly string[] {
  return stripHtmlToText(html.replace(/<\s*(br|\/p|\/h[1-6]|\/div|\/li)\s*\/?\s*>/gi, '\n'))
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line !== '')
}
