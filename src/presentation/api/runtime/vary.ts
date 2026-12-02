/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `Vary: Accept-Language` — declared exactly where the header steered the
 * response.
 *
 * ## The rule
 *
 * A response carries `Vary: Accept-Language` if and only if `Accept-Language`
 * participated in choosing WHAT was sent. That is a narrow set:
 *
 *  - the root `/` — BOTH branches. The 302 to `/{lang}/` obviously negotiates,
 *    but so does the 200: it is served with `Cache-Control: public, max-age=300`
 *    and is what an English visitor gets *instead of* a redirect, so a shared
 *    cache that stores it under the bare `/` key hands the English document to
 *    a French visitor whose redirect then never runs at all;
 *  - the unprefixed-path language fallback 302, whose target is chosen from the
 *    header outright;
 *  - every answer to a page asked at an address with no `/{lang}/` segment and
 *    no remembered choice: the page drawn in the detected language, its `302`
 *    to that language's address, and the not-found page written in it
 *    (`negotiatedPageAddress`);
 *  - the trailing-slash 301, but ONLY on the branch where the stripped path is
 *    reachable via that same language fallback. A 301 is heuristically
 *    cacheable and browsers keep it near-permanently, so mislabelling it is the
 *    most operationally damaging of the three.
 *
 * ## Why not in `securityHeaders`
 *
 * That is a `use('*')`, so it would stamp `Vary` on every PNG, stylesheet and
 * API response — multiplying every CDN cache key by an unbounded header
 * cardinality for responses that never read the header. `Vary` is a cache
 * contract, not a security header, and blanket-applying it is a capacity
 * regression disguised as correctness.
 *
 * ## Append, never overwrite
 *
 * `Vary` is a comma-separated list and other layers may legitimately add to it
 * (`Accept-Encoding`, `Cookie`). Setting it would silently drop theirs, so this
 * appends and lets the HTTP layer join the values.
 */

import type { Context } from 'hono'

/** The request header whose value steers language-negotiated responses. */
const ACCEPT_LANGUAGE = 'Accept-Language'

/** The request header carrying a persisted language preference. */
const COOKIE = 'Cookie'

/** The request header that picks HTML or Markdown on a content-negotiated URL. */
const ACCEPT = 'Accept'

/**
 * Declare that this response varies on `Accept-Language`.
 *
 * Must be called BEFORE `c.redirect(...)` / `c.html(...)`: it writes into
 * Hono's prepared headers, which seed the response those helpers construct.
 *
 * @param c - The Hono request context.
 */
export function varyOnAcceptLanguage(c: Context): void {
  c.header('Vary', ACCEPT_LANGUAGE, { append: true })
}

/**
 * Declare that this response varies on `Cookie`.
 *
 * Narrow for the same reason as its sibling above: called only where a cookie
 * actually chose WHAT was sent. Today that is one thing — the persisted
 * language preference, which an ANONYMOUS visitor can carry, so the response it
 * steers is exactly one a shared cache may hold. A cached page ships
 * `Cache-Control: public, max-age=300`; without this header a CDN would store
 * the first visitor's language under the bare path and serve it to everyone.
 *
 * Deliberately NOT applied to session-bearing responses — those already carry
 * `private, no-cache` from the cache decision, so no shared cache stores them
 * and a `Vary` there would only inflate cache keys.
 *
 * @param c - The Hono request context.
 */
export function varyOnCookie(c: Context): void {
  c.header('Vary', COOKIE, { append: true })
}

/**
 * Declare that this response varies on `Accept`.
 *
 * Narrow in the same way: called only on a content-directory article URL, the
 * one address that answers HTML or Markdown depending on `Accept`. Both
 * representations carry it, or a shared cache hands the Markdown to a browser
 * or the HTML to an agent. The `.md` twin has one representation and needs
 * none.
 *
 * @param c - The Hono request context.
 */
export function varyOnAccept(c: Context): void {
  c.header('Vary', ACCEPT, { append: true })
}

/** The request header that asks a page for its content-only partial. */
const SOVRIUM_PARTIAL = 'X-Sovrium-Partial'

/**
 * Declare that this response varies on `X-Sovrium-Partial`.
 *
 * Applied to EVERY page response, partial or not: one URL answers either the
 * whole document or only its main region, depending on that header. A page may
 * ship `Cache-Control: public, max-age=300`, so without this header the browser
 * cache (or a shared one) could answer a later partial request with the full
 * document — or, worse, a full load with a bare region.
 *
 * @param c - The Hono request context.
 */
export function varyOnPartial(c: Context): void {
  c.header('Vary', SOVRIUM_PARTIAL, { append: true })
}
