/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Filling chosen values into an author's HTML template: where each value
 * lands decides how it is written.
 *
 * A value is written only where the browser reads it as text: in element text
 * and in an attribute value, HTML-escaped, and at the head of an address under
 * the address check. Where the browser reads it as something else (a `<script>`
 * or `<style>` body, a `style` attribute, an event handler, an `srcdoc`, a tag
 * or attribute name, an SVG animation value: {@link emptyValuePlacesOf}), it is
 * written EMPTY, whatever it holds, and the author's own text there is kept.
 * The places are read off the author's template before any value is filled.
 *
 *  - an ADDRESS a chosen value begins (`href="$param.next"`): the value picks
 *    the scheme, so it is written only when {@link toSafeAssetUrl} admits it (a
 *    web address or a path on this site), and the address is left empty
 *    otherwise, quoted when the author left it unquoted so the next attribute
 *    stays one. A token after the author's own text (`href="/go/$param.x"`)
 *    does not choose the scheme and is filled as written;
 *  - an UNQUOTED attribute value (`title=$param.x`): a space ends it, so the
 *    value's spaces are written as character references, which decode to the
 *    same text and cannot end the value; a value that leaves it empty is
 *    written `""`, so the author's next attribute stays one;
 *  - a COMMENT: its `-`, `!` and `[` are written as character references too,
 *    and an empty value as a space, so a value cannot close the comment, or
 *    open one, next to the author's own characters.
 *
 * Every address and every event handler or `srcdoc` is ALSO found by a pattern
 * wherever the browser could read one: in a tag, and in text a simple tag split
 * takes for prose (`title="a>b" href=…`), after a space, a slash or a closing
 * quote (`<a/href=…>`, `title="x"href=…`), its name in any case, `xlink:href`
 * included. A match in real prose only writes the same text differently, so
 * over-matching is safe and under-matching is not: the scan errs toward the
 * first.
 */

import { heldCandidates, withoutParserLead } from '@/domain/kernel/url/address-candidates'
import { toSafeAssetUrl } from '@/domain/kernel/url/asset-url-safety'
import { keepLiteralDollars } from '@/domain/models/app/pages/literal-token-service'
import { FILL_PLACES, markupPlacesOf } from '@/domain/models/app/pages/markup-places-service'

/** Whether a token of `namespace` (`record`, `param`, `query` …) chooses the address it begins. */
export type HeldNamespace = (namespace: string) => boolean

/** A value encoder: what one substituted value is written as. */
type Encode = (value: string) => string

/**
 * How one pass fills an author's markup: `fill` substitutes a text, applying
 * `encode` to each value it writes; `prose`, when given, does the same for the
 * text between tags; `held` names the namespaces whose leading token chooses
 * an address, and `lead` reads that namespace off a value (`$record.site` →
 * `record` by default).
 */
export interface MarkupFill {
  readonly fill: (text: string, encode?: Encode) => string
  readonly prose?: (text: string, encode?: Encode) => string
  readonly held: HeldNamespace
  readonly lead?: (value: string) => string | undefined
}

/** A value opening on a namespaced token (`$record.site`): its namespace is capture 1. */
const LEADING_TOKEN = /^\$([a-zA-Z_]\w*)\.\w/

/** The namespace of the namespaced token `value` opens on. */
const leadingNamespace = (value: string): string | undefined => LEADING_TOKEN.exec(value)?.[1]

/**
 * A character reference the browser decodes to a control character or a space
 * (`&#32;`, `&#x09;`, `&Tab;`), which the URL parser then strips from the
 * front of an address.
 */
const INERT_REFERENCE =
  /^&(?:#0*(?:[0-9]|[12][0-9]|3[0-2])(?![0-9]);?|#x0*(?:[0-9a-f]|1[0-9a-f]|20)(?![0-9a-f]);?|tab;|newline;)/i

/** `value` without what the URL parser strips from its front: spaces, controls, their references. */
const withoutInertLead = (value: string): string => {
  const lead = withoutParserLead(value)
  const reference = INERT_REFERENCE.exec(lead)?.[0]
  return reference === undefined ? lead : withoutInertLead(lead.slice(reference.length))
}

/** Whether `value` opens on a token of a held namespace, the value then deciding its scheme. */
export const opensOnHeld = (
  value: string,
  held: HeldNamespace,
  lead: (value: string) => string | undefined = leadingNamespace
): boolean => {
  const namespace = lead(withoutInertLead(value))
  return namespace !== undefined && held(namespace)
}

/**
 * An address attribute wherever the browser could read one, after a space, a
 * slash or a closing quote. Capture 1 is the name; the lookahead's capture 2
 * is the value, quoted or not, which stops at `<` and `>` so it never runs
 * past a tag. Zero-width over the value, so a value that is not held is
 * scanned for attributes in turn.
 */
const ADDRESS_ATTRIBUTE =
  /(?<=[\t\n\f\r "'/])((?:xlink:)?(?:href|src|srcset|action|formaction|data))[\t\n\f\r ]*=[\t\n\f\r ]*(?=("[^"<>]*"?|'[^'<>]*'?|[^\t\n\f\r "'<>]+))/gi

/**
 * An event handler or an `srcdoc` wherever the browser could read one, its
 * name capture 1 and its value capture 2: a union over the tokenizer's places.
 */
const READ_ATTRIBUTE =
  /(?<=[\t\n\f\r "'/])(on[a-z]+|srcdoc)[\t\n\f\r ]*=[\t\n\f\r ]*("[^"]*"|'[^']*'|[^\t\n\f\r >]+)/gi

/**
 * A run the browser may read as an unquoted attribute value: from an `=` whose
 * value does not open on a quote, to a space or `>`.
 */
const UNQUOTED_RUN = /=[\t\n\f\r ]*[^\t\n\f\r "'>][^\t\n\f\r >]*/g

/** A tag, as the prose-or-tag split reads one. */
const TAG = /<[^>]*>/g

/** The spaces that end an unquoted attribute value, written as references. */
const spacesAsReferences = (value: string): string =>
  value.replace(/[\t\n\f\r ]/g, (space) => `&#${space.charCodeAt(0)};`)

/**
 * A value in a comment: the characters that end or open one next to the
 * author's own written as references, and an empty value as a space, so the
 * author's `--` and `>` around it stay apart.
 */
const commentMarksAsReferences = (value: string): string =>
  value === '' ? ' ' : value.replace(/[-![]/g, (mark) => `&#${mark.charCodeAt(0)};`)

interface Span {
  readonly start: number
  readonly end: number
}

interface HeldAddress extends Span {
  readonly name: string
}

/** The held address values of `markup`, left to right, none inside another. */
const heldAddressesOf = (markup: string, pass: MarkupFill): readonly HeldAddress[] =>
  [...markup.matchAll(ADDRESS_ATTRIBUTE)]
    .map((match) => {
      const start = match.index + match[0].length
      const value = match[2] ?? ''
      return { name: (match[1] ?? '').toLowerCase(), start, end: start + value.length, value }
    })
    .filter(({ name, value }) => {
      const inner = value.replace(/^["']/, '')
      return name === 'srcset'
        ? inner.split(',').some((candidate) => opensOnHeld(candidate, pass.held, pass.lead))
        : opensOnHeld(inner, pass.held, pass.lead)
    })
    .reduce<readonly HeldAddress[]>(
      (kept, address) =>
        address.start < (kept.at(-1)?.end ?? 0)
          ? kept
          : [...kept, { name: address.name, start: address.start, end: address.end }],
      []
    )

/** The event handler and `srcdoc` values of `markup`, by the pattern. */
const readValuesOf = (markup: string): readonly Span[] =>
  [...markup.matchAll(READ_ATTRIBUTE)].map((match) => {
    const value = match[2] ?? ''
    const end = match.index + match[0].length
    return { start: end - value.length, end }
  })

/** The spans of `markup` matching `pattern`. */
const spansOf = (markup: string, pattern: RegExp): readonly Span[] =>
  [...markup.matchAll(pattern)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
  }))

const covers = (spans: readonly Span[], at: number): boolean =>
  spans.some((span) => span.start <= at && at < span.end)

const overlaps = (a: Span, b: Span): boolean => a.start < b.end && b.start < a.end

/** Where `markup` is read, for a slice starting at `at`. */
interface Places {
  readonly addresses: readonly HeldAddress[]
  /** Where a value is written empty: not text (see the module note). */
  readonly empty: readonly Span[]
  readonly comments: readonly Span[]
  readonly unquoted: readonly Span[]
  /** The unquoted attribute values holding a token, as the tokenizer reads them. */
  readonly unquotedValues: readonly Span[]
  readonly tags: readonly Span[]
}

/** A value written where it is not text: nothing. */
const writtenEmpty: Encode = () => ''

/** The encoder for a value written at `at`: the escape, and what its place adds. */
const encoderAt = (places: Places, at: number, escape: Encode): Encode => {
  if (covers(places.empty, at)) return writtenEmpty
  if (covers(places.comments, at)) return (value) => commentMarksAsReferences(escape(value))
  return covers(places.unquoted, at) ? (value) => spacesAsReferences(escape(value)) : escape
}

/**
 * The places of `markup`: where a value is written empty (the tokenizer's and
 * the handler pattern's, each holding a `$`), and the addresses that lie
 * outside them. An address that reaches into an empty place is written empty
 * whole, which is the safe reading of the two.
 */
const placesOf = (markup: string, pass: MarkupFill): Places => {
  const holding = markupPlacesOf(markup).filter((span) =>
    markup.slice(span.start, span.end).includes('$')
  )
  const kind = (place: string): readonly Span[] => holding.filter((span) => span.place === place)
  const fillOnly = new Set<string>(Object.values(FILL_PLACES))
  const marked = [
    ...holding.filter((span) => !fillOnly.has(span.place)),
    ...readValuesOf(markup).filter((span) => markup.slice(span.start, span.end).includes('$')),
  ]
  const addresses = heldAddressesOf(markup, pass)
  const reaching = addresses.filter((address) => marked.some((span) => overlaps(span, address)))
  return {
    addresses: addresses.filter((address) => !reaching.includes(address)),
    empty: [...marked, ...reaching],
    comments: kind(FILL_PLACES.comment),
    unquoted: spansOf(markup, UNQUOTED_RUN),
    unquotedValues: kind(FILL_PLACES.unquoted),
    tags: pass.prose === undefined ? [] : spansOf(markup, TAG),
  }
}

/** A held candidate list: each candidate a held value begins checked, the rest filled. */
const heldList = (
  value: string,
  pass: MarkupFill,
  checked: (text: string) => string | undefined,
  escape: Encode
): string | undefined =>
  heldCandidates(
    value,
    (candidate) =>
      opensOnHeld(candidate, pass.held, pass.lead)
        ? checked(candidate)
        : pass.fill(candidate, escape),
    (descriptor) => pass.fill(descriptor, escape)
  )

/** An attribute value as written: its opening quote (or none), whether it closes, its text. */
const quotedParts = (
  raw: string
): { readonly quote: string; readonly closed: boolean; readonly value: string } => {
  const quote = raw.startsWith('"') || raw.startsWith("'") ? raw.charAt(0) : ''
  const closed = quote !== '' && raw.length > 1 && raw.endsWith(quote)
  return { quote, closed, value: raw.slice(quote.length, closed ? -1 : undefined) }
}

/** One address a held value begins, filled and checked; `undefined` when refused. */
const checkedAddress = (text: string, pass: MarkupFill, escape: Encode): string | undefined => {
  const safe = toSafeAssetUrl(pass.fill(text))
  return safe === undefined ? undefined : escape(keepLiteralDollars(safe))
}

/** One held address value: the address check on what it begins, each candidate of a list. */
const fillHeldAddress = (
  address: HeldAddress,
  raw: string,
  pass: MarkupFill,
  escape: Encode
): string => {
  const { quote, closed, value } = quotedParts(raw)
  const checked = (text: string): string | undefined => checkedAddress(text, pass, escape)
  const written =
    address.name === 'srcset' ? heldList(value, pass, checked, escape) : checked(value)
  // A refused address the author left unquoted is written `""`: a bare `href=`
  // would take the author's next attribute as its value.
  if (written === undefined && quote === '') return '""'
  return `${quote}${written ?? ''}${closed ? quote : ''}`
}

/**
 * Fill `markup`, an author's HTML template, by `pass`: each value escaped by
 * `escape` and written for the place it lands in (see the module note), or
 * written empty where it is not text. One pass per slice, so a filled value is
 * never scanned again.
 */
export const fillAuthorMarkup = (markup: string, pass: MarkupFill, escape: Encode): string => {
  const places = placesOf(markup, pass)
  const cuts = [
    ...new Set([
      0,
      markup.length,
      ...[
        ...places.addresses,
        ...places.empty,
        ...places.comments,
        ...places.unquoted,
        ...places.unquotedValues,
        ...places.tags,
      ].flatMap((span) => [span.start, span.end]),
    ]),
  ].toSorted((a, b) => a - b)
  const slices = cuts.slice(0, -1).map((start, index) => {
    const text = markup.slice(start, cuts[index + 1])
    const encode = encoderAt(places, start, escape)
    const address = places.addresses.find((span) => span.start <= start && start < span.end)
    if (address !== undefined) {
      const raw = markup.slice(address.start, address.end)
      return address.start === start ? fillHeldAddress(address, raw, pass, encode) : ''
    }
    const fill = pass.prose === undefined || covers(places.tags, start) ? pass.fill : pass.prose
    return fill(text, encode)
  })
  return keepUnquotedValues(slices, cuts, places.unquotedValues).join('')
}

/**
 * `slices`, each beginning at its cut, with each unquoted attribute value the
 * fill left empty written `""`: a bare `title=` would take the author's next
 * attribute as its value.
 */
const keepUnquotedValues = (
  slices: readonly string[],
  cuts: readonly number[],
  values: readonly Span[]
): readonly string[] => {
  const emptied = values.flatMap((value) => {
    const inside = slices.flatMap((slice, index) => {
      const at = cuts[index] ?? 0
      return value.start <= at && at < value.end ? [{ slice, index }] : []
    })
    const first = inside[0]
    return first !== undefined && inside.every(({ slice }) => slice === '') ? [first.index] : []
  })
  return emptied.length === 0
    ? slices
    : slices.map((slice, index) => (emptied.includes(index) ? '""' : slice))
}
