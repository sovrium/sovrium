/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Pure same-origin validation for caller-supplied redirect targets.
 *
 * Every redirect target that reaches a navigation sink — `location.assign`,
 * `location.href`, or a server-side `c.redirect(...)` — must be proven to stay
 * on this origin before it is used. The values arrive from places a visitor can
 * influence: DOM `data-*` attributes, `_redirect` form fields, and config path
 * templates interpolated with record data that any writer can set.
 *
 * The naive check this replaces was `value.startsWith('/')`. That test is
 * necessary but nowhere near sufficient, because the URL parser resolves
 * several `/`-leading forms to a *different* origin:
 *
 *  - `//evil.com`     — protocol-relative; inherits the current scheme.
 *  - `/\evil.com`     — backslashes are normalised to `/` for special schemes,
 *                       so this is `//evil.com` by the time it is resolved.
 *  - `/<TAB>/evil.com` — tab, LF and CR are stripped from a URL *anywhere* in
 *                       the string, so this collapses to `//evil.com` too.
 *
 * Rather than enumerate those forms and hope the list is complete, the check is
 * closed by construction: resolve the candidate against a fixed synthetic base
 * with the same WHATWG URL parser the browser and the HTTP client use, then
 * require the resulting origin to be unchanged. Any form that escapes the
 * origin fails, including forms not yet invented. One same-origin form is
 * refused too: a path that STARTS with `//` once dot segments are resolved
 * (`/.//evil.com`), whose rebuilt string would be protocol-relative.
 *
 * Note that `javascript:` and `data:` payloads were already excluded by the
 * leading-`/` requirement (a scheme cannot follow a slash) and remain so: a
 * value like `/javascript:alert(1)` resolves to an ordinary same-origin path.
 * The vulnerability class this closes is open redirect, not XSS.
 *
 * This is the single canonical redirect-target check — never add a second one,
 * and never re-inline a bare `startsWith('/')` at a navigation sink.
 */

/**
 * Synthetic base used only to resolve candidates. The `.invalid` TLD is
 * reserved by RFC 2606 and can never be a real host, so a candidate that
 * somehow resolves against it still cannot name a reachable origin. No DNS
 * lookup occurs — URL parsing is purely lexical.
 */
export const SAFE_ORIGIN = 'https://sovrium.invalid'

/**
 * True when `value` is a redirect target that provably stays on the current
 * origin: a non-empty absolute path (`/dashboard`, `/users/42?tab=1#top`) that
 * the URL parser resolves without changing the origin.
 *
 * Returns `false` for absolute URLs, protocol-relative URLs, scheme-bearing
 * values, and anything that is not a non-empty string — callers treat `false`
 * as "do not navigate" and fall through to their existing default.
 */
export const isSafeRedirectPath = (value: unknown): value is string => {
  if (typeof value !== 'string' || value === '') return false
  if (!value.startsWith('/')) return false
  try {
    const resolved = new URL(value, `${SAFE_ORIGIN}/`)
    // The origin check refuses the two best-known escapes, `//evil.com` and
    // `/\evil.com`. The path check refuses what is left once dot segments are
    // resolved: `/.//evil.com` stays on the origin, but its path is
    // `//evil.com`, so the string {@link toSafeRedirectPath} rebuilds from it
    // would be protocol-relative at the sink.
    return resolved.origin === SAFE_ORIGIN && resolved.pathname[1] !== '/'
  } catch {
    // A candidate the parser rejects outright is not a usable target either.
    return false
  }
}

/**
 * The same-origin path `value` denotes, rebuilt by the URL parser, or
 * `undefined` when it is not a safe target.
 *
 * The projection of {@link isSafeRedirectPath} that navigation sinks should
 * use. It answers the same question, but hands back a value the parser BUILT
 * rather than the caller's original string, which matters twice over:
 *
 *  - Normalisation. Tab, LF and CR are stripped, `..` segments are resolved,
 *    and non-ASCII is percent-encoded — so the string assigned to `location` is
 *    the one the browser was going to compute anyway, decided here where it can
 *    be tested rather than inside the navigation.
 *  - Provenance. The result always begins with `/`, because the predicate has
 *    proven the origin unchanged and the candidate `/`-led, so it cannot carry
 *    a `javascript:` or `data:` scheme. That holds without the reader having
 *    to trace the guard.
 *
 * ─── WHY THE RESULT IS READ OFF `href` ─────────────────────────────────────
 *
 * The string handed back is the parser's own serialisation with the synthetic
 * origin cut off, never a reassembly of `pathname`, `search` and `hash`. The
 * two are the same characters for every accepted input except a trailing EMPTY
 * query or fragment (`/?`, `/a#`), which `href` keeps and the reassembly
 * dropped. That is the input's own spelling, kept deliberately: it names the
 * same resource, and nothing here has a reason to rewrite it.
 *
 * The reason is static analysis, and it is precise rather than superstitious.
 * CodeQL's JavaScript taint library carries taint INTO a `URL` object through
 * its query- and fragment-bearing properties — `search`, `hash`, `searchParams` (the
 * `UrlSearchParamsTaintStep` in `semmle/javascript/dataflow/TaintTracking.qll`).
 * A value read off `search` or `hash` is therefore still the DOM attribute as
 * far as the analyser is concerned, so every navigation sink fed by the old
 * reassembly was reported as DOM text reinterpreted as a URL; `href` is not on
 * that list. Nor does the analyser model a cross-module type guard as a
 * barrier, so the predicate alone cannot clear a sink. Reading `href` makes it
 * see what is true: the string the sink receives was BUILT by the URL parser.
 * Do not reintroduce a reassembly from `search`/`hash` here.
 *
 * The safety decision itself is unchanged and still lives in one place — this
 * delegates to the predicate rather than re-deriving it.
 */
export const toSafeRedirectPath = (value: unknown): string | undefined => {
  if (!isSafeRedirectPath(value)) return undefined
  try {
    // `href` is `SAFE_ORIGIN` followed by the path, query and fragment: the
    // predicate proved the origin, and a `/`-led candidate has no credentials.
    return new URL(value, `${SAFE_ORIGIN}/`).href.slice(SAFE_ORIGIN.length)
  } catch {
    // Unreachable: the predicate already parsed this value against the same
    // base. Kept so a future change to either side cannot throw at a sink.
    return undefined
  }
}

/**
 * The address `value` denotes, rebuilt by the URL parser, when it sits on one of
 * the exact `allowOrigins` — or `undefined` when it is not a target an action
 * may send the reader to.
 *
 * The other-site sibling of {@link toSafeRedirectPath}, for the one case an
 * action leaves the site: `onSuccess.navigate` reading the address its run
 * returned (`$response.url`) beside an `allowOrigins` list. The origin is
 * compared EXACTLY — scheme, host and port — so a look-alike
 * (`https://pay.example.com.evil.test`) never matches `https://pay.example.com`;
 * a `javascript:` or `data:` value has the opaque origin `null` and never
 * matches; an address carrying credentials is refused, and so is plain `http:`
 * anywhere but `localhost` (which the server lists only outside production).
 * The result is the parser's own `href`, for the reason
 * {@link toSafeRedirectPath} gives: the sink receives a string the parser BUILT.
 */
export const toAllowedOriginAddress = (
  value: unknown,
  allowOrigins: readonly string[] | undefined
): string | undefined => {
  if (typeof value !== 'string' || allowOrigins === undefined) return undefined
  try {
    const url = new URL(value)
    const leavable = url.protocol === 'https:' || url.hostname === 'localhost'
    const clean = url.username === '' && url.password === ''
    return leavable && clean && allowOrigins.includes(url.origin) ? url.href : undefined
  } catch {
    // Not an absolute address: nothing on another site to go to.
    return undefined
  }
}
