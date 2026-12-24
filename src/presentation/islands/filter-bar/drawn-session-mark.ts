/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The session a page was drawn for, as its view-state saves name it.
 *
 * A page keeps a reader's view state only for the account it was drawn for: each
 * save and forget names the session mark of the page it was made on, and the
 * server keeps or forgets nothing when that mark is not the caller's session's
 * (`presentation/api/tables/view-state-routes.ts`). A page left open after one
 * reader signed out and another signed in thus writes nothing into the second
 * reader's account.
 *
 * The mark is the one the served page names on its main region
 * (`data-sovrium-mark`, stamped per answer, never from a shared cache). A page
 * that names none (one that always loads in full) is read from the browser's
 * session mark as the island starts: the page's own answer set it to the mark it
 * was drawn under. The mark is a keyed digest of the session, never the session
 * itself, and no route reads it as a credential.
 *
 * The names are spelled here rather than imported: this module is island code,
 * and the server modules must never reach the browser. It is the filter bar's
 * own copy of `islands/runtime/drawn-session-mark.ts`, which the grid reads: a
 * module both islands imported would be a chunk of its own, one more request
 * in the bar's mount, which its chunk budget refuses.
 */

/** The header a save and a forget name the page's mark with (the server spells it too). */
const DRAWN_FOR_HEADER = 'X-Sovrium-Drawn-For'

/** The attribute a page's region names the mark it was drawn under with. */
const MARK_STAMP = 'data-sovrium-mark'

/** The session mark's cookie, under a relaxed and a secure posture. */
const MARK_NAMES: ReadonlySet<string> = new Set([
  'sovrium-session-mark',
  '__Host-sovrium-session-mark',
])

/** The one session mark the browser holds, `''` for none or for several. */
const cookieMark = (cookies: string): string => {
  const marks = cookies.split(';').flatMap((pair) => {
    const separator = pair.indexOf('=')
    if (separator === -1) return []
    return MARK_NAMES.has(pair.slice(0, separator).trim()) ? [pair.slice(separator + 1).trim()] : []
  })
  return marks.length === 1 ? (marks[0] ?? '') : ''
}

/**
 * The mark of the session the page around the island was drawn for: the page's
 * stamp, else the browser's mark now. Read once, as the island starts.
 */
export function drawnSessionMark(): string {
  if (typeof document === 'undefined') return ''
  const stamped = document.querySelector(`[${MARK_STAMP}]`)?.getAttribute(MARK_STAMP)
  return stamped ?? cookieMark(document.cookie)
}

/** The headers a view-state save or forget sends, naming the page's mark. */
export const drawnForHeaders = (mark: string): Readonly<Record<string, string>> =>
  mark === '' ? {} : { [DRAWN_FOR_HEADER]: mark }
