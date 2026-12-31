/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  LANGUAGE_PREFERENCE_COOKIE,
  resolvePreferredLanguage,
} from '@/domain/models/app/languages/language-detection'
import { varyOnCookie } from '@/presentation/api/runtime/vary'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Context } from 'hono'

/**
 * The persisted language preference, for a request carrying NO `/{lang}/`
 * prefix — and the `Vary: Cookie` that goes with honouring one.
 *
 * TWO stores, ranked: the signed-in reader's ACCOUNT first, then this browser's
 * cookie. See the body for why that order and not the other.
 *
 * It is threaded on as `urlLanguage` rather than through a channel of its own,
 * and that is a decision rather than a shortcut: `urlLanguage` is not "the URL
 * said so", it is "this ranks ABOVE the page's own `meta.lang`", which is
 * exactly where a preference belongs. Every consumer —
 * the locale resolver, the component filter that resolves `$t:` against the
 * active language, and the page cache key, which must vary or the first
 * visitor's language is served to the next — already reads that one field.
 *
 * Called ONLY from the two unprefixed page routes and from a hosted form's own
 * page, whose address has no language segment either (its `?lang=` outranks it). The `/:lang/` handlers own
 * `urlLanguage` for a second purpose (they strip the segment off the path and
 * 404 without it), and there the URL has already spoken: a preference must not
 * contradict an address a visitor typed, shared or was linked to.
 *
 * `Vary` is declared whenever the cookie was CONSULTED, not only when it
 * decided — a cache that stored the no-preference render under the bare path
 * would serve it to the next visitor either way.
 */
export const preferredLanguageFor = (
  config: { readonly app: App },
  cookies: Readonly<Record<string, string>>,
  c: Context,
  session: Pick<SessionInfo, 'language'> | undefined
): string | undefined => {
  const { languages } = config.app
  if (!languages) return undefined
  varyOnCookie(c)
  // The ACCOUNT outranks the browser. A preference saved on an account is a
  // deliberate statement that travels to every machine its owner signs in on;
  // the cookie is what one particular browser happens to remember. When they
  // disagree, the considered one wins.
  //
  // Both go through the same resolver, so both are clamped to what THIS app
  // declares. A second copy of that rule here is exactly how the two stores
  // would come to disagree about which languages count.
  //
  // `Vary: Cookie` covers this too: the session travels as a cookie, so a cache
  // keyed on it already tells two signed-in readers apart.
  return (
    resolvePreferredLanguage(languages, session?.language) ??
    resolvePreferredLanguage(languages, cookies[LANGUAGE_PREFERENCE_COOKIE])
  )
}
