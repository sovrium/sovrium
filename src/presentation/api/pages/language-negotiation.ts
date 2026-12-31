/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The language an unprefixed page request is served in when no `/{lang}/`
 * segment decides it: the remembered preference, the not-found page's
 * language, and the `/{lang}/` address a remembered choice redirects to.
 */

import { withLanguageSegment } from '@/domain/kernel/matching/localized-path'
import { toSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'
import { requestSearch } from '@/domain/kernel/url/request-search'
import {
  detectLanguageIfEnabled,
  findDeclaredLanguageCode,
} from '@/domain/models/app/languages/language-detection'
import { isPagePublishedIn } from '@/domain/models/app/pages/page-languages-service'
import {
  findDeclaredPage,
  resolvesToPublicDeclaredPage,
} from '@/domain/models/app/pages/page-path-resolvability'
import { preferredLanguageFor } from '@/presentation/api/runtime/preferred-language'
import { varyOnAcceptLanguage } from '@/presentation/api/runtime/vary'
import { routingAppFor } from './page-language-request'
import type { HonoAppConfig } from '../../../application/ports/contracts/hono-app-config'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Context } from 'hono'

/**
 * The language a not-found page is composed in when the path carried NO
 * declared `/{lang}/` segment: the remembered preference first, then the
 * browser. A 404 is still read by someone, and a French operator who mistyped
 * an address is owed the French page.
 */
export const notFoundLanguage = (
  config: HonoAppConfig,
  c: Context,
  request: {
    readonly session: SessionInfo | undefined
    readonly cookies: Readonly<Record<string, string>>
  }
): string | undefined =>
  preferredLanguageFor(config, request.cookies, c, request.session) ??
  detectLanguageIfEnabled(config.app, c.req.header('Accept-Language'))

/**
 * The `/{lang}/` segment a remembered choice should be READ at, or `undefined`
 * when the bare path is already the right address for it.
 *
 * ─── WHY A PREFERENCE REDIRECTS AT ALL ─────────────────────────────────────
 *
 * A remembered choice and a detected one are the same kind of answer — "this reader wants
 * French" — so both redirect. A preference rendered in place would leave one reader on a
 * URL that serves them something nobody else gets: not shareable, not bookmarkable, and
 * not somewhere they can be sent back to. Naming the address is what makes the two
 * answers agree.
 *
 * ─── THE CODE, NOT THE LOCALE ──────────────────────────────────────────────
 *
 * The preference arrives resolved to `supported[].locale`, because that is what
 * the DOCUMENT declares itself as. An address is spelled differently:
 * `/{lang}/` routing validates its segment against `supported[].code`, so a
 * target built from the locale reads `/fr-FR/`, which matches no route and
 * 404s. `findDeclaredLanguageCode` is the address half of that pair.
 *
 * ─── AND WHY THE DEFAULT LANGUAGE STAYS PUT ────────────────────────────────
 *
 * Redirecting `/` to `/en/` for a reader who chose the default gains nothing —
 * the bare path already serves exactly that document — and costs a second
 * canonical URL for one page. Browser detection declines the same redirect for
 * the same reason, and the two are deliberately kept in step.
 */
export const preferredAddressFor = (
  languages: HonoAppConfig['app']['languages'],
  preference: string | undefined
): string | undefined => {
  const code = findDeclaredLanguageCode(languages, preference)
  if (code === undefined) return undefined
  const defaultCode = findDeclaredLanguageCode(languages, languages?.default) ?? languages?.default
  return code === defaultCode ? undefined : code
}

/**
 * The address of the page at `c`'s path in `detected`, or `undefined` when it
 * has none to send a reader to: no public page there, or, outside a preview, a
 * language the page is not published in.
 */
const languageTwinAddress = (
  config: HonoAppConfig,
  c: Context,
  page: Parameters<typeof isPagePublishedIn>[0] | undefined,
  detected: string
): string | undefined => {
  const published = page === undefined || isPagePublishedIn(page, config.app.languages, detected)
  if (!published && config.draftLanguagesServed !== true) return undefined
  const target = withLanguageSegment(detected, c.req.path)
  if (!resolvesToPublicDeclaredPage(routingAppFor(config), target)) return undefined
  return toSafeRedirectPath(`${target}${requestSearch(c)}`)
}

/**
 * For a page asked at an address with no `/{lang}/` segment and no remembered
 * choice, the browser's language decides what is sent, so the answer declares
 * `Vary: Accept-Language` whatever it is (the page, its redirect, or the
 * not-found page). When that language is not the default and the page has a
 * public address in it, the answer is a `302` to that address, as the root
 * answers: the address returned here. `undefined` otherwise, and no `Vary` when
 * the header decided nothing (no languages, detection off, a remembered choice,
 * which declares `Vary: Cookie` instead, or a page whose own `meta.lang` ranks
 * above the browser's language and so is drawn in it whatever the header says).
 * A page not published in the detected language is not sent to an address in
 * it, which would answer not found: outside a preview it is drawn at the bare
 * address in the default language, still under `Vary: Accept-Language`.
 */
export const negotiatedPageAddress = (
  config: HonoAppConfig,
  c: Context,
  preferred: string | undefined
): string | undefined => {
  const { languages } = config.app
  if (!languages || languages.detectBrowser === false || preferred !== undefined) return undefined
  const page = findDeclaredPage(routingAppFor(config), c.req.path)?.page
  if (page?.meta?.lang !== undefined) return undefined
  varyOnAcceptLanguage(c)
  const detected = detectLanguageIfEnabled(config.app, c.req.header('Accept-Language'))
  if (detected === undefined || detected === languages.default) return undefined
  return languageTwinAddress(config, c, page, detected)
}
