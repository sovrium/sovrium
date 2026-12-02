/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The browser session a kept page was drawn under, as the page can read it.
 *
 * The server sets a session mark beside the session cookie, clears it with it,
 * and names on every page answer the mark that answer was drawn under
 * (`presentation/api/middleware/session-mark.ts`). The session cookie itself is
 * out of the page's reach, and a sign-in, a sign-out or an expiry made by a
 * request this tab never saw changes it without a word; the mark changes with
 * it. So before anything kept is used, the engine compares the mark the
 * browser holds now with the one its store was filled under: a difference
 * means another session, or none, and nothing kept may be shown.
 *
 * The names are spelled here rather than imported: this module is client-bundle
 * code, and the server module must never reach the browser.
 * `spa-nav-session-mark.test.ts` pins both spellings to the server's.
 */

/** The mark's name under a relaxed posture, and under a secure one. */
const MARK_NAMES: ReadonlySet<string> = new Set([
  'sovrium-session-mark',
  '__Host-sovrium-session-mark',
])

/** The attribute a page's region names its mark with, on a whole document and on a partial. */
export const MARK_STAMP = 'data-sovrium-mark'

/**
 * The mark a region's markup names on its opening tag, or `undefined` when it
 * names none (a static host's page, drawn for no session).
 */
export function markOf(html: string): string | undefined {
  const tag = html.slice(0, html.indexOf('>') + 1)
  return new RegExp(` ${MARK_STAMP}="([^"]*)"`).exec(tag)?.[1]
}

/**
 * What a cookie string holding several marks reads as: never a mark (a mark
 * is base64url), so it never equals the store's, and nothing kept is shown.
 */
const AMBIGUOUS = '#'

/**
 * The session mark a `document.cookie` string holds: `''` when it holds none
 * (a visitor, a static host), {@link AMBIGUOUS} when it holds more than one.
 */
export function sessionMarkIn(cookies: string): string {
  const marks = cookies.split(';').flatMap((pair) => {
    const separator = pair.indexOf('=')
    if (separator === -1) return []
    return MARK_NAMES.has(pair.slice(0, separator).trim()) ? [pair.slice(separator + 1).trim()] : []
  })
  if (marks.length > 1) return AMBIGUOUS
  return marks[0] ?? ''
}

/** A watch over the browser session the store was filled under. */
export interface SessionWatch {
  /** Whether the browser now holds another session than the one the store was filled under. */
  readonly changed: () => boolean
  /** Whether a region's markup names another session than the one the store was filled under. */
  readonly names: (html: string) => boolean
}

/**
 * Watch the session the store was filled under: `named`, the mark the opening
 * page names, or, when it names none (a page that answers no partial, a static
 * host), the mark the browser holds as the engine starts, before it keeps or
 * fetches anything. `read` reads the browser's cookies now.
 */
export function watchSession(
  named: string | null | undefined,
  read: () => string = () => document.cookie
): SessionWatch {
  const filledUnder = named ?? sessionMarkIn(read())
  return {
    changed: () => sessionMarkIn(read()) !== filledUnder,
    names: (html) => {
      const mark = markOf(html)
      return mark !== undefined && mark !== filledUnder
    },
  }
}

/**
 * Whether a kept page was drawn for a signed-in reader, from the reader it
 * names: anyone but a visitor (a static host's page names none). A second read
 * that cannot reach the server confirms nothing, so such a page is never left
 * on screen on that answer.
 */
export const drawnForSignedIn = (reader: string | undefined): boolean =>
  reader !== undefined && reader !== 'anonymous'
