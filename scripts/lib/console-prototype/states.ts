/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A shell board's page-level states, and its sample text.
 *
 * States keep the page: the page header (its `h1` and description) is drawn in
 * every state, and only the DATA REGION below it changes — skeletonised while
 * loading, replaced by the page's empty state or its read failure where the
 * page has one, hidden behind the not-found page for a role with no access.
 *
 * Sample text replaces the field names the export drew for bound values
 * (`[automationLabel]`), and the route parameter it drew as `1`. Only text the
 * import never reads is touched: a stamped node's text is read back only where
 * the export marked it literal copy (`data-kit-content`), which a bound value
 * never is — so the null import still says "No change".
 */

import { formatRecordValue } from '@/presentation/render/props/record-value-format'
import { fill } from './board-parts'
import {
  decode,
  delAttr,
  elChildren,
  esc,
  find,
  findAll,
  fragment,
  getAttr,
  hasAttr,
  ownBox,
  insertAfter,
  insertAt,
  insertBefore,
  setAttr,
  textOf,
  walk,
  type El,
} from './html'
import { reportedFailure, SAMPLE_REQUEST_ID } from './report'
import { ICON } from './routes'
import { CRUMB_LABELS, IDENTITY, PAGE_RECORDS, sampleValue } from './samples'

/** The page header of a content area: the `header` holding its `h1`, else the `h1`'s own block. */
export const pageHeaderOf = (content: El): El | undefined => {
  const h1 = find(content, (e) => e.tag === 'h1')
  if (!h1) return undefined
  for (let e: El | undefined = h1; e && e !== content; e = e.parent)
    if (e.tag === 'header') return e
  return h1.parent === content ? h1 : h1.parent
}

/**
 * Mark the data region: everything after the page header, at the header's level
 * and every level above it up to the content area.
 */
export const markDataRegion = (content: El, header: El | undefined): void => {
  if (!header) {
    for (const child of elChildren(content)) setAttr(ownBox(child), 'data-proto-data', '')
    return
  }
  for (let e: El = header; e !== content && e.parent; e = e.parent) {
    const siblings = elChildren(e.parent)
    for (const after of siblings.slice(siblings.indexOf(e) + 1))
      setAttr(ownBox(after), 'data-proto-data', '')
  }
}

/** What a shell board's page-level states draw. */
export interface PageStates {
  readonly content: El
  readonly header: El | undefined
  readonly label: string
  /** The page's whole-page empty state (what, why, next), where the console has one. */
  readonly empty?: readonly [string | undefined, string | undefined, string | undefined]
  /** Whether a read failure replaces the data region (a page with no island of its own). */
  readonly pageError: boolean
  readonly t: (k: string, fallback: string) => string
  readonly retry: string
}

/** The empty and error branches, drawn right after the page header. */
export const drawPageStates = (s: PageStates): void => {
  const branches: string[] = []
  if (s.empty) {
    const [title, body, hint] = s.empty
    branches.push(
      `<div data-proto-state="empty"><div class="proto-empty"><div class="proto-empty-header"><div class="proto-empty-media">${ICON.inbox}</div><h2 class="proto-empty-title">${esc(title ?? 'Nothing here yet')}</h2>${body ? `<p class="proto-empty-description">${esc(body)}</p>` : ''}</div>${hint ? `<div class="proto-empty-content">${esc(hint)}</div>` : ''}</div></div>`
    )
  }
  if (s.pageError) {
    const msg = fill(
      s.t('sovrium.tree.loadFailed', '{label} could not be loaded. Refresh to try again.'),
      { label: s.label }
    )
    branches.push(
      `<div data-proto-state="error" class="px-4 py-4 lg:px-6">${reportedFailure({ sentence: msg, requestId: SAMPLE_REQUEST_ID, retry: s.retry })}</div>`
    )
  }
  if (branches.length === 0) return
  const nodes = fragment(branches.join(''))
  if (s.header) insertAfter(s.header, nodes)
  else insertBefore(elChildren(s.content)[0] as El, nodes)
}

/**
 * The card a page draws its own record's read failure in, by the copy key of
 * its title: the Overview's "Needs attention" reads `/api/admin/attention`,
 * and the reference draws that read's failure inside the card, under its title.
 */
const RECORD_FAILURE_CARDS: Readonly<Record<string, readonly [string, string]>> = {
  'dashboard-overview': ['admin.welcome.pulse.heading', 'admin.welcome.pulse.region'],
}

/**
 * A page whose record read failed: the reported failure inside the card that
 * read it, in place of the card's rows (`RECORD_FAILURE_CARDS`).
 */
export const drawRecordFailure = (
  content: El,
  page: string,
  t: (k: string, fallback: string) => string
): void => {
  const keys = RECORD_FAILURE_CARDS[page]
  if (keys === undefined) return
  const title = t(keys[0], '')
  const titled = find(
    content,
    (e) => getAttr(e, 'data-slot') === 'card-title' && decode(textOf(e)).trim() === title
  )
  let header: El | undefined
  for (let up = titled; up; up = up.parent)
    if (getAttr(up, 'data-slot') === 'card-header') {
      header = up
      break
    }
  const card = header?.parent
  if (header === undefined || card === undefined) return
  for (const sibling of elChildren(card).slice(elChildren(card).indexOf(header) + 1))
    if (!hasAttr(sibling, 'data-proto-when'))
      setAttr(ownBox(sibling), 'data-proto-when', 'loaded offline undeclared loading empty')
  const sentence = fill(t('sovrium.datatable.loadFailedIn', '{table} couldn’t load.'), {
    table: t(keys[1], title),
  })
  insertAfter(
    header,
    fragment(
      // an element of a kind the card does not hold: an import comparing the card's drawing sets it aside
      `<aside data-slot="card-content" class="px-(--card-spacing)" data-proto-when="error">${reportedFailure({ sentence, requestId: SAMPLE_REQUEST_ID, retry: t('admin.offline.retry', 'Retry') })}</aside>`
    )
  )
}

/**
 * What a member or a viewer is shown on any console address (live's
 * `signedOutConsoleNotFound` for a signed-in caller): the app's own public
 * 404, with no console chrome, over the whole board while the 404 view is on.
 * Its sign-out leads to the sign-in board.
 */
export const drawPublicNotFound = (host: El, html: string, signIn: string): void => {
  const page = fragment(
    `<div class="proto-public-404" data-proto-state="forbidden" data-proto-public-not-found>${html}</div>`
  )
  for (const node of page)
    if (node.kind === 'el')
      for (const el of [node, ...walk(node)]) {
        if (el.tag === 'a') setAttr(el, 'href', '#')
        if (el.tag !== 'button') continue
        // signing out leads to the sign-in board
        el.tag = 'a'
        el.raw = undefined
        delAttr(el, 'type')
        delAttr(el, 'id')
        setAttr(el, 'href', signIn)
      }
  insertAt(host, host.children.length, page)
}

// ─── sample text ───────────────────────────────────────────────────────────

/** A bound placeholder as the export draws it: `[field]`, `[a.b]`; never `[SOME_ENV]` or `[]`. */
const PLACEHOLDER = /\[([a-z][\w]*(?:\.[\w]+)*)\](?:\.(\w+))?/g

/** The text of `raw` with every placeholder filled; a fallback chain `[a]|[b]` keeps its first value. */
export const fillPlaceholders = (
  raw: string,
  page: string,
  formats: ReadonlyMap<string, string> = new Map()
): string =>
  raw
    .replace(/(\[[a-z][\w.]*\])(\|\[[a-z][\w.]*\])+/g, '$1')
    .replace(PLACEHOLDER, (_m, field: string, prop: string | undefined) => {
      const name = prop && field === 'record' ? prop : field
      return esc(formattedSample(name, page, formats) ?? sampleValue(name, 0, page)).replace(
        /&quot;/g,
        '"'
      )
    })

/**
 * A bound value the config prints through a `format` (`format: duration` on
 * `$record.uptimeMs`), formatted as live formats it: the page record's value
 * through the engine's own `formatRecordValue`.
 */
const formattedSample = (
  field: string,
  page: string,
  formats: ReadonlyMap<string, string>
): string | undefined => {
  const format = formats.get(field)
  const value = PAGE_RECORDS[page]?.[field]
  if (format === undefined || value === undefined) return undefined
  return formatRecordValue(value, {
    table: undefined,
    fieldName: undefined,
    format: format as never,
    locale: 'en-US',
  })
}

/** Whether an element's text is literal copy the import reads back. */
const isReadBack = (el: El): boolean => {
  for (let e: El | undefined = el; e; e = e.parent) {
    if (hasAttr(e, 'data-kit')) return hasAttr(e, 'data-kit-content')
  }
  return false
}

/**
 * Fill the board's placeholders, and name its route parameter: the
 * breadcrumb's last crumb (and a heading) the export drew as `1`.
 */
export const fillSampleText = (
  pageRoot: El,
  page: string,
  formats: ReadonlyMap<string, string> = new Map()
): void => {
  // a code block splits `[record].path` into two highlighted spans: join them back
  for (const el of walk(pageRoot)) {
    const text = el.children.length === 1 ? el.children[0] : undefined
    if (text?.kind !== 'text' || !/^\s*\[record\]$/.test(text.text) || isReadBack(el)) continue
    const next = el.parent?.children[el.parent.children.indexOf(el) + 1]
    const prop = next?.kind === 'el' ? /^\.(\w+)/.exec(textOf(next))?.[1] : undefined
    if (next?.kind !== 'el' || prop === undefined || isReadBack(next)) continue
    text.text = text.text.replace('[record]', esc(sampleValue(prop, 0, page)))
    // the span holding `.path` keeps its text, which the import compares, and is not drawn
    if (textOf(next).trim() === `.${prop}`) setAttr(next, 'style', 'display:none')
  }
  for (const el of [pageRoot, ...walk(pageRoot)]) {
    if (el.tag === 'script' || el.tag === 'style' || isReadBack(el)) continue
    for (const child of el.children) {
      if (child.kind !== 'text' || !/\[[a-z]/.test(child.text)) continue
      child.text = fillPlaceholders(child.text, page, formats)
    }
    for (const name of ['title', 'aria-label', 'alt']) {
      const value = getAttr(el, name)
      if (value !== undefined && /\[[a-z]/.test(value))
        setAttr(el, name, fillPlaceholders(value, page, formats))
    }
  }
  // a session template with text of its own (`Welcome[, [name]]`): CSS fills only the empty ones
  for (const el of findAll(pageRoot, (e) => hasAttr(e, 'data-session-template'))) {
    const text = el.children.find((c) => c.kind === 'text')
    if (!text || text.kind !== 'text') continue
    const filled = decode(getAttr(el, 'data-session-template') ?? '')
      .replace(/\[(name|email|roleLabel)\]/g, (_m, f: keyof typeof IDENTITY) => IDENTITY[f])
      .replace(/\[([^[\]]*)\]/g, '$1')
    text.text = esc(filled)
  }
  // a form control seeded from the session: the signed-in operator's own values
  for (const el of findAll(
    pageRoot,
    (e) => e.tag === 'input' && hasAttr(e, 'data-session-value')
  )) {
    const field = decode(getAttr(el, 'data-session-value') ?? '').replace(/^\[|\]$/g, '')
    if (getAttr(el, 'type') === 'checkbox') {
      if (field === 'notifyAutomationAlerts') {
        setAttr(el, 'checked', null)
        setAttr(el, 'aria-checked', 'true')
      }
    } else if (field in IDENTITY)
      setAttr(el, 'value', esc(IDENTITY[field as keyof typeof IDENTITY]))
  }
  const crumb = CRUMB_LABELS[page]
  if (crumb === undefined) return
  for (const el of findAll(
    pageRoot,
    (e) =>
      (getAttr(e, 'data-slot') === 'breadcrumb-page' || e.tag === 'h1') &&
      /^1\*?$/.test(decode(textOf(e)).trim())
  )) {
    const text = el.children.find((c) => c.kind === 'text')
    if (text && text.kind === 'text') text.text = esc(crumb)
  }
}
