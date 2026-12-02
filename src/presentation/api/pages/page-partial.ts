/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The content-only partial of an app page — what in-page navigation swaps in
 * place of the page's `<main id="main-content">`.
 *
 * The partial is cut out of the FULL document the page pipeline already
 * rendered, after every gate that document passed (session, 401 / 302 / 404,
 * the page cache). It is never a second
 * render path and never a way around those gates: a request that would not get
 * the document gets no partial either.
 */

import { createHmac } from 'node:crypto'
import { resolveStorageSigningSecret } from '@/application/use-cases/buckets/signing-secret'
import {
  notePageSessionMark,
  SESSION_MARK_ATTRIBUTE,
} from '@/presentation/api/middleware/session-mark'
import {
  DENSITY_HEADER,
  extractDocumentDensity,
  extractElementsByAttribute,
  extractRegionElement,
  findRegionOpening,
  openingTagsCarrying,
  PARTIAL_ECHO_HEADER,
  partialEchoHeaders,
  READER_HEADER,
} from '@/presentation/api/runtime/content-partial'
import {
  loadsInFull,
  MAIN_REGION_ID,
  MAIN_REGION_TAG,
} from '@/presentation/render/page/main-region'
import {
  leadingBannerCount,
  splitTrailingFooter,
} from '@/presentation/render/page/page-main-layout'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Components } from '@/domain/models/app/components'
import type { Page } from '@/domain/models/app/pages'
import type { Context } from 'hono'

/** The id of the region an app page's navigation swaps — `PageMain`'s landmark. */
const APP_CONTENT_REGION_ID = MAIN_REGION_ID

/**
 * The opening tag of the page's main region in `html`: the `<main>` carrying
 * its id, whatever text the page draws from a record around it.
 */
const regionOpeningIn = (html: string) =>
  findRegionOpening(html, APP_CONTENT_REGION_ID, MAIN_REGION_TAG)

/**
 * Whether a page may be answered as a partial at all.
 *
 * A page carrying anything rendered OUTSIDE its main region that a partial
 * does not carry, or anything only a document load runs, is declined, so the
 * client loads it in full (its own banner and footer are carried, see
 * {@link pagePartialOf}):
 *   - `scripts` — a page's own scripts render outside the region, so a swap
 *     would drop them. Declining also keeps the swap's script runner
 *     (`runInjectedScripts`) to the renderer's own inline runtimes: authored
 *     page code is never brought to life by a swap;
 *   - `presence: true` — the presence indicator mounts beside the region;
 *   - `layout.sidebar` — the record-bound layout sidebar sits beside it too.
 *
 * The rule is the render layer's `loadsInFull`, the same one that marks the
 * region `data-loads-in-full`, so the two can never disagree.
 *
 * `undefined` (the implicit default homepage) is declined: it is not an
 * authored page and renders no navigation that could ask.
 */
export function isPartialEligible(page: Page | undefined): boolean {
  return page !== undefined && !loadsInFull(page)
}

/** The attributes of the page's own banner, drawn BEFORE its main region, and of its closing footer, drawn AFTER it (`PageMain`). */
const BANNER_ATTRIBUTE = 'data-page-banner'
const FOOTER_ATTRIBUTE = 'data-page-footer'

/**
 * Whether the page draws a banner or a footer of its own, outside its main
 * region. Each is an element carrying its attribute: text naming one is not.
 */
function drawsChromeOutsideRegion(html: string): boolean {
  const region = regionOpeningIn(html)?.start ?? -1
  const banner = openingTagsCarrying(html, BANNER_ATTRIBUTE).at(0)?.start
  const footer = openingTagsCarrying(html, FOOTER_ATTRIBUTE).at(-1)?.start
  return (banner !== undefined && banner < region) || (footer !== undefined && footer > region)
}

/** The element of `html` drawn as the page's own `attribute` chrome, naming `stamp`, or nothing. */
const chromeIn = (html: string, attribute: string, stamp: string): string => {
  const [element] = extractElementsByAttribute(html, attribute, new Set(['']))
  return element?.replace(`${attribute}=""`, `${attribute}="" ${stamp}`) ?? ''
}

/**
 * A value as one stable string: keys in order, absent ones left out, so the
 * same state always reads the same.
 */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const record = value as Readonly<Record<string, unknown>>
    const entries = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .toSorted()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    return `{${entries.join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

const sortedSet = (values: readonly string[] | undefined): readonly string[] | undefined =>
  values === undefined ? undefined : [...new Set(values)].toSorted()

/** The key the reader keys are signed with: derived from the server's auth secret, once. */
let readerSecret: Buffer | undefined
const defaultReaderSecret = (): Buffer =>
  (readerSecret ??= createHmac('sha256', resolveStorageSigningSecret(process.env))
    .update('sovrium-page-reader-key')
    .digest())

/**
 * Which facts of a session name the reader: `true` for everything that decides
 * what she may see or how a page is drawn for her, `false` for what she may
 * change about herself without becoming someone else (the name she shows, the
 * mail she asks for). Every fact of a session is listed, so a new one cannot
 * join the session without being ruled on here.
 */
const NAMES_THE_READER: Readonly<Record<keyof Required<SessionInfo>, boolean>> = {
  userId: true,
  role: true,
  effectiveRoles: true,
  groups: true,
  attributes: true,
  isUnrestricted: true,
  email: true,
  emailVerified: true,
  language: true,
  twoFactorEnabled: true,
  signInMethod: true,
  name: false,
  notifyAutomationAlerts: false,
  notifyWeeklyDigest: false,
}

/** The facts of `session` that name the reader, sets sorted. */
const readerStateOf = (session: SessionInfo): Readonly<Record<string, unknown>> => {
  const facts: Readonly<Record<string, unknown>> = {
    ...session,
    groups: sortedSet(session.groups),
    effectiveRoles: sortedSet(session.effectiveRoles),
  }
  return Object.fromEntries(
    Object.entries(NAMES_THE_READER)
      .filter(([, names]) => names)
      .map(([fact]) => [fact, facts[fact]])
  )
}

/**
 * The reader a partial is drawn for, as {@link READER_HEADER} names it: an
 * opaque key, signed with a secret only the server holds, over everything of
 * her session that decides what she may see ({@link NAMES_THE_READER}). Any
 * change of person, role, group, attribute, address or language names someone
 * else, so the browser forgets every page it kept; the name she shows and the
 * mail she asks for do not. Nobody without the secret can tell whose key it
 * is, test a guessed id against it, or match it with another app's.
 * `anonymous` for a visitor.
 */
export function readerKeyOf(
  session: SessionInfo | undefined,
  secret: Buffer = defaultReaderSecret()
): string {
  if (session === undefined) return 'anonymous'
  return createHmac('sha256', secret)
    .update(canonicalJson(readerStateOf(session)))
    .digest('base64url')
    .slice(0, 22)
}

/** The attribute the full document's region names its reader with, for the page a tab opens on. */
export const READER_STAMP_ATTRIBUTE = 'data-sovrium-reader'

/**
 * Who a page answer is drawn for: the reader ({@link readerKeyOf}) and the
 * session mark of the browser session it is drawn under (`session-mark.ts`,
 * `''` for a visitor), so in-page navigation shows nothing it kept once the
 * browser holds another session.
 */
export interface PageReader {
  readonly reader: string
  readonly mark: string
}

/**
 * The reader a page answer is drawn for, when the page may answer partials,
 * else `undefined`. Every page answer notes its session mark on the way, so
 * the answer keeps the browser's mark in step with the session it was drawn
 * under, partial or not.
 */
export function pageReaderOf(
  c: Context,
  session: SessionInfo | undefined,
  eligible: boolean
): PageReader | undefined {
  const mark = notePageSessionMark(c, session !== undefined)
  return eligible ? { reader: readerKeyOf(session), mark } : undefined
}

/** `html` with `stamps` written into the opening tag of its region, or as it is without one. */
function stampRegion(html: string, stamps: string): string {
  const end = regionOpeningIn(html)?.idEnd
  if (end === undefined) return html
  return `${html.slice(0, end)} ${stamps}${html.slice(end)}`
}

/** The stamp naming the session mark a region was drawn under. */
const markStamp = (drawn: PageReader): string => `${SESSION_MARK_ATTRIBUTE}="${drawn.mark}"`

/**
 * The full document of a page that answers partials, its region stamped with
 * the reader it was drawn for and the session mark it was drawn under, so
 * in-page navigation keeps the page it opened on for that reader and that
 * session only. An answer no cache may store (`no-store`: a failed read, an
 * invitation, a page unlocked by a password) is stamped with an empty reader,
 * and navigation then never keeps it. A page that answers no partial is left as drawn.
 */
export function stampReader(
  html: string,
  drawn: PageReader | undefined,
  answer: { readonly cacheControl: string }
): string {
  if (drawn === undefined) return html
  const stamp = answer.cacheControl.includes('no-store') ? '' : drawn.reader
  return stampRegion(html, `${READER_STAMP_ATTRIBUTE}="${stamp}" ${markStamp(drawn)}`)
}

/** What a page's content-only partial says of the document around it, and whom it was drawn for. */
const partialHeadersOf = (html: string, drawn: PageReader): Readonly<Record<string, string>> => {
  const density = extractDocumentDensity(html)
  return {
    ...partialEchoHeaders(html),
    ...(density === undefined ? {} : { [DENSITY_HEADER]: density }),
    [READER_HEADER]: drawn.reader,
  }
}

/** The echo of a content-only partial sent in parts: the browser draws each part as it arrives. */
export const PARTIAL_IN_PARTS_VALUE = 'parts'

/**
 * Whether `page` draws a banner or a footer of its own, outside its main
 * region (`PageMain`), read from its config: such a page's partial is sent
 * whole, its banner and footer with it.
 */
export const drawsOwnChrome = (page: Page, templates: Components | undefined): boolean => {
  const components = page.components ?? []
  const banner = leadingBannerCount(components, templates)
  return banner > 0 || splitTrailingFooter(components.slice(banner), templates).footer.length > 0
}

/**
 * A page's content-only partial sent in parts, from `html`, the document drawn
 * around the sections that arrive after the rest: its headers (settled before
 * the first byte, like a partial sent whole), its first part cut down to its
 * region's opening, and what closes the region after the last part.
 * `undefined` when the document holds no region to open.
 */
export function pagePartialInParts(
  html: string,
  drawn: PageReader
):
  | {
      readonly headers: Readonly<Record<string, string>>
      readonly opening: (first: string) => string
      readonly closing: (documentClosing: string) => string
    }
  | undefined {
  if (regionOpeningIn(html) === undefined || drawsChromeOutsideRegion(html)) return undefined
  return {
    headers: { ...partialHeadersOf(html, drawn), [PARTIAL_ECHO_HEADER]: PARTIAL_IN_PARTS_VALUE },
    opening: (first) => {
      const stamped = stampRegion(first, markStamp(drawn))
      return stamped.slice(regionOpeningIn(stamped)?.start ?? 0)
    },
    // What follows the region's content is its closing tag, then the rest of the document.
    closing: (documentClosing) => documentClosing.slice(0, documentClosing.indexOf('>') + 1),
  }
}

/**
 * The headers and body of a page's content-only partial, drawn for `drawn`
 * ({@link pageReaderOf}): its main region, with the banner and the footer the
 * page draws of its own around it; or `undefined` when the document holds no region to
 * cut out — the caller then answers the full document with no echo, and the
 * client loads it in full.
 */
export function pagePartialOf(
  html: string,
  drawn: PageReader
): { readonly body: string; readonly headers: Readonly<Record<string, string>> } | undefined {
  // The region names the session mark it was drawn under, as the whole document's does.
  const stamped = stampRegion(html, markStamp(drawn))
  const region = extractRegionElement(stamped, APP_CONTENT_REGION_ID, MAIN_REGION_TAG)
  if (region === undefined) return undefined
  // A banner and a footer the page draws of its own travel with its region, in the page's
  // order, each naming the same mark: the browser puts them around the region it swaps in.
  const at = stamped.indexOf(region)
  const banner = chromeIn(stamped.slice(0, at), BANNER_ATTRIBUTE, markStamp(drawn))
  const footer = chromeIn(stamped.slice(at + region.length), FOOTER_ATTRIBUTE, markStamp(drawn))
  return { body: `${banner}${region}${footer}`, headers: partialHeadersOf(html, drawn) }
}
