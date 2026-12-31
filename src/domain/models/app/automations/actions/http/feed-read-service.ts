/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Reading an RSS or Atom feed (`http/readFeed`) into one shape.
 *
 * The feed is untrusted XML, read under `data/parseXml`'s rules
 * (`parseXmlDocument`): a DOCTYPE or an ENTITY declaration is refused, no
 * entity is ever expanded, depth and node counts are bounded, a name an
 * object inherits is refused. Only the feed and XML types are read; any other
 * is refused by name.
 *
 * RSS 2.0, RSS 1.0 (RDF) and Atom all read into `{ title, link, items }`, each
 * item `{ id, title, link, published, updated, summary, author }`: the dates in
 * ISO 8601 UTC or `null`, `id` the guid (or Atom id), else the link, else
 * `null`. Every field is TEXT: a summary (an RSS description, an Atom summary
 * or content of `type="html"`) and every title, the feed's and each item's,
 * are read as HTML once into their text, their markup and the content of
 * their scripts and styles dropped, so text escaped twice reads as written
 * once; an Atom construct of `type="xhtml"` reads as the text of its markup;
 * another plain-text field keeps what the XML says, its entities decoded once
 * by the XML reader. A summary is cut at {@link MAX_SUMMARY_CHARACTERS}.
 * Nothing in a feed is fetched or followed: a link is data, and only an
 * absolute `http:` or `https:` address is kept as one, any other link reads
 * as `null`, so no template carries a `javascript:` or `data:` address into
 * an `href`.
 *
 * The output is held to the step output bound as it is built: each item is
 * measured as it is added, and the read fails naming the item at which it
 * would pass. Pure.
 */

import { DateTime, Option } from 'effect'
import { parseUrl } from '@/domain/kernel/url/parse-url'
import { SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES_VAR } from '@/domain/models/process-env/automation-run-ceilings'
import { jsonValueBytes } from '../data/json-size-service'
import { decodeXmlText, parseXmlDocument } from '../data/xml-service'
import { htmlPageText } from './page-text-service'
import { MAX_READ_PAGE_BYTES } from './read-page'

/** The longest summary kept, in characters. */
export const MAX_SUMMARY_CHARACTERS = 2000

/** The types a feed read takes. */
const FEED_TYPES: ReadonlySet<string> = new Set([
  'application/rss+xml',
  'application/atom+xml',
  'application/rdf+xml',
  'application/xml',
  'text/xml',
])

/** The longest type a refusal names. */
const MAX_NAMED_TYPE = 100

/** How far into a feed its XML declaration's encoding is looked for. */
const DECLARATION_PRESCAN_BYTES = 256

/**
 * The Atom text constructs kept as written: a `type="xhtml"` one holds markup,
 * which the XML reader would otherwise take apart, losing its order.
 */
const ATOM_TEXT_PATHS = [
  'feed.title',
  'feed.entry.title',
  'feed.entry.summary',
  'feed.entry.content',
] as const

/** The paths always read as lists, whether the feed holds one or many. */
const LIST_PATHS = [
  'rss.channel.item',
  'rdf:RDF.item',
  'feed.entry',
  'feed.link',
  'feed.entry.link',
  'feed.entry.author',
] as const

/** One item of a feed, in the one shape every format reads into. */
export interface FeedItem {
  readonly id: string | null
  readonly title: string
  readonly link: string | null
  readonly published: string | null
  readonly updated: string | null
  readonly summary: string
  readonly author: string | null
}

/** A feed read: its title, its link and its items, or why it is refused. */
export type FeedRead =
  | {
      readonly ok: true
      readonly title: string
      readonly link: string | null
      readonly items: readonly FeedItem[]
      /** The feed held more items than `maxItems`. */
      readonly truncated: boolean
    }
  | { readonly ok: false; readonly reason: string }

const refused = (reason: string): FeedRead => ({ ok: false, reason })

// eslint-disable-next-line unicorn/no-null -- a feed's absent link or date is `null` in the step's output, a JSON value a later step reads, never a dropped key
const NONE = null

type Node = Readonly<Record<string, unknown>>

const isNode = (value: unknown): value is Node =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/** A child of `node`, read by own key only. */
const childOf = (node: unknown, key: string): unknown =>
  isNode(node) && Object.hasOwn(node, key) ? node[key] : undefined

/** A value read as a list: a list as it is, one value as one, nothing as none. */
const listOf = (value: unknown): readonly unknown[] => {
  if (value === undefined) return []
  return Array.isArray(value) ? value : [value]
}

/** The text an element holds: itself when it is text, its `#text` beside attributes. */
const rawTextOf = (value: unknown): string | undefined => {
  const node = listOf(value)[0]
  if (typeof node === 'string') return node
  const text = childOf(node, '#text')
  return typeof text === 'string' ? text : undefined
}

/** Runs of whitespace, one space each (a no-break space included), the ends trimmed. */
const collapse = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** HTML read once into its text: markup, scripts and styles dropped, references decoded. */
const htmlText = (html: string): string => {
  const read = htmlPageText(html)
  return read.ok ? collapse(read.text) : ''
}

/** A plain-text field: what the XML says, its whitespace collapsed. */
const plainField = (value: unknown): string => collapse(rawTextOf(value) ?? '')

/** A field the format defines as HTML. */
const htmlField = (value: unknown): string => htmlText(rawTextOf(value) ?? '')

/**
 * An Atom text construct, kept as written: the text of its markup when it says
 * `type="xhtml"`; otherwise its XML text, read as HTML once when it says
 * `type="html"` or when `asHtml` (a title), and as plain text else.
 */
const atomTextField = (value: unknown, asHtml: boolean): string => {
  const written = rawTextOf(value) ?? ''
  const type = childOf(listOf(value)[0], '@type')
  if (type === 'xhtml') return htmlText(written)
  const text = decodeXmlText(written)
  return type === 'html' || asHtml ? htmlText(text) : collapse(text)
}

/**
 * A link kept only when it is an absolute `http:` or `https:` address, else
 * `null`: a link is data a template may put in an `href`.
 */
const webLink = (text: string): string | null => {
  if (!/^https?:\/\//i.test(text)) return NONE
  const url = parseUrl(text)
  return url !== undefined && (url.protocol === 'http:' || url.protocol === 'https:') ? text : NONE
}

/** A field that may be absent: `null` when it holds no text. */
const orNull = (text: string): string | null => (text === '' ? NONE : text)

/** A date read as ISO 8601 UTC, or `null` when it is absent or not a date. */
const isoDate = (value: unknown): string | null => {
  const text = plainField(value)
  if (text === '') return NONE
  return Option.match(DateTime.make(text), {
    onNone: () => NONE,
    onSome: (instant) => DateTime.formatIso(instant),
  })
}

/** A summary cut at its bound, a surrogate pair never split. */
const cutSummary = (text: string): string =>
  text.length <= MAX_SUMMARY_CHARACTERS
    ? text
    : Array.from(text).slice(0, MAX_SUMMARY_CHARACTERS).join('')

/** An item's id: the one it declares, else its link, else `null`. */
const idOf = (declared: string, link: string | null): string | null =>
  declared === '' ? link : declared

/** One RSS 2.0 or RSS 1.0 item. */
const rssItem = (item: unknown): FeedItem => {
  const link = webLink(plainField(childOf(item, 'link')))
  const summary = childOf(item, 'description') ?? childOf(item, 'content:encoded')
  return {
    id: idOf(plainField(childOf(item, 'guid')), link),
    title: htmlField(childOf(item, 'title')),
    link,
    published: isoDate(childOf(item, 'pubDate') ?? childOf(item, 'dc:date')),
    updated: isoDate(childOf(item, 'atom:updated')),
    summary: cutSummary(htmlField(summary)),
    author: orNull(plainField(childOf(item, 'author') ?? childOf(item, 'dc:creator'))),
  }
}

/** The `href` of an Atom element's alternate link (or its link with no `rel`). */
const atomLinkOf = (node: unknown): string | null => {
  const links = listOf(childOf(node, 'link'))
  const alternate = links.find((link) => {
    const rel = childOf(link, '@rel')
    return rel === undefined || rel === 'alternate'
  })
  const href = childOf(alternate, '@href')
  return typeof href === 'string' ? webLink(collapse(href)) : NONE
}

/** One Atom entry. */
const atomEntry = (entry: unknown): FeedItem => {
  const link = atomLinkOf(entry)
  const author = listOf(childOf(entry, 'author'))[0]
  return {
    id: idOf(plainField(childOf(entry, 'id')), link),
    title: atomTextField(childOf(entry, 'title'), true),
    link,
    published: isoDate(childOf(entry, 'published')),
    updated: isoDate(childOf(entry, 'updated')),
    summary: cutSummary(
      atomTextField(childOf(entry, 'summary') ?? childOf(entry, 'content'), false)
    ),
    author: orNull(plainField(childOf(author, 'name'))),
  }
}

/** The feed's head and its raw items, by format, or `undefined` for a document that is no feed. */
const feedParts = (
  document: Node
):
  | {
      readonly title: string
      readonly link: string | null
      readonly items: readonly unknown[]
      readonly read: (item: unknown) => FeedItem
    }
  | undefined => {
  const atom = childOf(document, 'feed')
  if (atom !== undefined) {
    const items = listOf(childOf(atom, 'entry'))
    return {
      title: atomTextField(childOf(atom, 'title'), true),
      link: atomLinkOf(atom),
      items,
      read: atomEntry,
    }
  }
  const rss = childOf(childOf(document, 'rss'), 'channel')
  const rdf = childOf(document, 'rdf:RDF')
  const channel = rss ?? childOf(rdf, 'channel')
  if (channel === undefined) return undefined
  const items = listOf(childOf(rss === undefined ? rdf : rss, 'item'))
  const title = htmlField(childOf(channel, 'title'))
  return { title, link: webLink(plainField(childOf(channel, 'link'))), items, read: rssItem }
}

/** A media type as a refusal may name it, or `undefined` when nothing of it is safe to show. */
const shownType = (type: string): string | undefined =>
  /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(type) && type.length <= MAX_NAMED_TYPE
    ? type
    : undefined

/** The `charset` parameter of a content type, or `undefined`. */
const charsetOf = (contentType: string): string | undefined =>
  contentType
    .split(';')
    .slice(1)
    .map((part) => part.trim())
    .filter((part) => part.toLowerCase().startsWith('charset='))
    .map((part) => part.slice('charset='.length).trim().replace(/^"|"$/g, ''))
    .at(0)

/** The encoding an XML declaration names in the first bytes, read as Latin-1 so no byte is lost. */
const declaredEncoding = (bytes: Uint8Array): string | undefined => {
  const head = new TextDecoder('windows-1252').decode(bytes.subarray(0, DECLARATION_PRESCAN_BYTES))
  return /^<\?xml[^>]{0,200}?encoding\s{0,8}=\s{0,8}["']([A-Za-z0-9_.:-]{1,40})["']/.exec(head)?.[1]
}

/** The decoder for `label`, or UTF-8 when the label is unknown. */
const decoderFor = (label: string | undefined): TextDecoder => {
  if (label === undefined || label === '') return new TextDecoder('utf-8')
  try {
    return new TextDecoder(label.trim())
  } catch {
    return new TextDecoder('utf-8')
  }
}

/** Why a type is not read, naming it when it is safe to show. */
const typeRefusal = (type: string): string => {
  const accepted = [...FEED_TYPES].join(', ')
  if (type === '') return `the feed declares no content type; only ${accepted} are read`
  return `the feed is ${shownType(type) ?? 'of an unreadable type'}; only ${accepted} are read`
}

/* eslint-disable functional/no-expression-statements, functional/immutable-data, functional/no-let, functional/no-loop-statements, no-restricted-syntax -- one pass that stops at the bound: a functional fold would copy the kept items per item, or build them all before measuring */

/**
 * The items kept, each built and measured as it is added: the first
 * `maxItems`, or the 1-based item at which the output would pass
 * `maxOutputBytes`, no item after it built.
 */
const keptItems = (
  raw: readonly unknown[],
  read: (item: unknown) => FeedItem,
  bounds: { readonly maxItems: number; readonly maxOutputBytes: number; readonly headBytes: number }
): { readonly items: readonly FeedItem[] } | { readonly passedAt: number } => {
  const items: FeedItem[] = [] // eslint-disable-line functional/prefer-immutable-types -- filled by the pass below, returned read-only
  let bytes = bounds.headBytes
  const last = Math.min(raw.length, bounds.maxItems)
  for (let index = 0; index < last; index += 1) {
    const item = read(raw[index])
    bytes += jsonValueBytes(item) + (index === 0 ? 0 : 1)
    if (bytes > bounds.maxOutputBytes) return { passedAt: index + 1 }
    items.push(item)
  }
  return { items }
}

/* eslint-enable functional/no-expression-statements, functional/immutable-data, functional/no-let, functional/no-loop-statements, no-restricted-syntax -- end of the pass */

/**
 * Read a feed's bytes, as answered with `contentType`, into its title, link
 * and first `maxItems` items, or say why it is refused (see the module header).
 */
export const readFeedBytes = (
  bytes: Uint8Array,
  contentType: string | null,
  bounds: { readonly maxItems: number; readonly maxOutputBytes: number; readonly url: string }
): FeedRead => {
  const raw = contentType ?? ''
  const type = (raw.split(';')[0] ?? '').trim().toLowerCase()
  if (!FEED_TYPES.has(type)) return refused(typeRefusal(type))
  const text = decoderFor(charsetOf(raw) ?? declaredEncoding(bytes)).decode(bytes)
  const parsed = parseXmlDocument(text, {
    maxBytes: MAX_READ_PAGE_BYTES,
    arrayPaths: LIST_PATHS,
    stopPaths: ATOM_TEXT_PATHS,
  })
  if (!parsed.ok) return refused(parsed.reason)
  const parts = feedParts(parsed.value)
  if (parts === undefined) return refused('the document is not an RSS or Atom feed')
  // The head as written around the items, its count at its widest.
  const head = { url: bounds.url, title: parts.title, link: parts.link, count: 1000, items: [] }
  const kept = keptItems(parts.items, parts.read, {
    ...bounds,
    headBytes: jsonValueBytes({ ...head, truncated: true }),
  })
  if ('passedAt' in kept) {
    return refused(
      `item ${String(kept.passedAt)} would take the output past ${String(bounds.maxOutputBytes)} bytes, more than one step may keep (${SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES_VAR})`
    )
  }
  return {
    ok: true,
    title: parts.title,
    link: parts.link,
    items: kept.items,
    truncated: parts.items.length > bounds.maxItems,
  }
}
