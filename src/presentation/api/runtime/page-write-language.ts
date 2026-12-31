/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { getCookie } from 'hono/cookie'
import { PAGE_READ_ENV_KEY } from '@/application/ports/services/read-set-cache'
import { parseUrl } from '@/domain/kernel/url/parse-url'
import {
  detectLanguageIfEnabled,
  LANGUAGE_PREFERENCE_COOKIE,
  resolvePreferredLanguage,
  servedPageLanguage,
  validateLanguageSubdirectory,
} from '@/domain/models/app/languages/language-detection'
import {
  ALL_LANGUAGES,
  requestedRecordLanguage,
} from '@/domain/models/app/languages/localized-value-service'
import { pathMatchesPagePattern } from '@/domain/models/app/pages/sidebar-requires-service'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/**
 * The language a write posted from one of the app's pages fills — a page form,
 * a form placed on a page, a bulk action — in an app that declares languages:
 * the language that page was SHOWN in, so an editor saves the text she read.
 *
 * `?lang=` when the request names one; else the page's served language, by the
 * renderer's own order ({@link servedPageLanguage}) over what the posting page's
 * request offered: the `/{lang}/` prefix of its address (read off the
 * `Referer`), else the remembered choice (the language cookie), then that
 * page's `meta.lang`, then the browser's `Accept-Language` when the app detects
 * it, then the default language. A choice saved on the account alone is not
 * read here; the switcher writes it to the cookie as well. The `Referer` only
 * ever selects one of the app's declared languages, so a forged one changes
 * nothing but which of them a plain string fills — never who may write.
 *
 * @returns a declared code, or `undefined` when the app declares no languages
 */
export const pageWriteLanguage = (c: Context, app: App): string | undefined => {
  const { languages } = app
  if (languages === undefined) return undefined
  const asked = c.req.query('lang') ?? servedLanguageOf(c, app)
  const language = requestedRecordLanguage(languages, asked, undefined)
  return language === ALL_LANGUAGES ? languages.default : language
}

/**
 * The language the person behind a request reads its page in: what a rule's
 * message is said to her in. As {@link pageWriteLanguage}, but the language her
 * account chose comes before the one this browser remembers, as it does when
 * the page is drawn, and a read of every language (`?lang=*`, a record opened
 * to edit its translations) names none, so it is the page's.
 *
 * @returns a declared code, or `undefined` when the app declares no languages
 */
export const pageReaderLanguage = (c: Context, app: App): string | undefined => {
  if (app.languages === undefined) return undefined
  const named = c.req.query('lang')
  const asked =
    named === undefined || named === ALL_LANGUAGES
      ? servedLanguageOf(c, app, getSessionContext(c)?.storedLanguage)
      : named
  return requestedRecordLanguage(app.languages, asked, undefined)
}

/**
 * The key, on the `env` a page hands its own reads, of the page's address: the
 * `Referer` those reads carry is the page she came FROM. Only this process can
 * set it: no header, query or body puts a symbol there.
 */
const PAGE_ADDRESS_ENV_KEY: unique symbol = Symbol('sovrium.page-address')

/** What the `env` of a page's own reads says of them: that they are one's, and which page's. */
export const pageReadMarks = (c: Context) => ({
  [PAGE_READ_ENV_KEY]: true,
  [PAGE_ADDRESS_ENV_KEY]: c.req.path,
})

/** The path of the page whose own read `c` is, when it is one. */
const pageReadFrom = (c: Context): string | undefined => {
  const { env }: { readonly env: unknown } = c
  if (env === null || typeof env !== 'object') return undefined
  const path = (env as { readonly [PAGE_ADDRESS_ENV_KEY]?: unknown })[PAGE_ADDRESS_ENV_KEY]
  return typeof path === 'string' ? path : undefined
}

/**
 * The language the page that posted the request was served in; `chosen`, the
 * language her account chose, before the one this browser remembers.
 */
const servedLanguageOf = (c: Context, app: App, chosen?: string): string => {
  const path = pageReadFrom(c) ?? pageSentFrom(c)?.pathname
  const address = path === undefined ? undefined : validateLanguageSubdirectory(app, path)
  const remembered =
    resolvePreferredLanguage(app.languages, chosen) ??
    resolvePreferredLanguage(app.languages, getCookie(c, LANGUAGE_PREFERENCE_COOKIE))
  return servedPageLanguage({
    languages: app.languages,
    addressed: address ?? remembered,
    pageLang: address === undefined && path !== undefined ? pageLangAt(app, path) : undefined,
    detected: detectLanguageIfEnabled(app, c.req.header('accept-language')),
  })
}

/** The address of the page a request was sent from: its `Referer`, if that is an address at all. */
export const pageSentFrom = (c: Context): URL | undefined => {
  const referer = c.req.header('referer')
  return referer === undefined ? undefined : parseUrl(referer)
}

/** A page's path patterns: one, or one per language when it translates its path. */
const patternsOf = (pattern: string | Readonly<Record<string, string>>): readonly string[] =>
  typeof pattern === 'string' ? [pattern] : Object.values(pattern)

/** The `meta.lang` of the page serving `path`: an exact path first, then a pattern. */
const pageLangAt = (app: App, path: string): string | undefined => {
  const pages = app.pages ?? []
  const page =
    pages.find((candidate) => patternsOf(candidate.path).includes(path)) ??
    pages.find((candidate) =>
      patternsOf(candidate.path).some((pattern) => pathMatchesPagePattern(path, pattern))
    )
  return page?.meta?.lang
}
