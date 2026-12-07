/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createContext, createElement, type ReactElement, type ReactNode } from 'react'
import { languageAlternates } from '@/domain/kernel/matching/localized-alternates'
import { appRoutePatterns, type PageAddress } from '@/domain/kernel/matching/localized-path'
import { findDeclaredLanguageCode } from '@/domain/models/app/languages/language-detection'
import {
  publishesFeed,
  resolveFeedPath,
} from '@/domain/models/app/pages/feed-path-uniqueness-validation'
import {
  languagesShownOn,
  publishedCodesOf,
} from '@/domain/models/app/pages/page-languages-service'
import { findRssPage, resolveRssChannelIdentity } from '@/domain/models/app/pages/rss-feed-builder'
import { publishedBaseUrl } from '@/domain/models/process-env/server'
import { renderEnv } from '@/presentation/render/page/render-env'
import { resolvePageLanguage } from './page-lang-resolver'
import type { App } from '@/domain/models/app'
import type { Languages } from '@/domain/models/app/languages'
import type { Page } from '@/domain/models/app/pages'

/**
 * What a document's head announces as its alternates, computed once per
 * document from the app: the page in its other languages, and the feed it
 * publishes.
 */

/**
 * The address of the page being rendered in every language it exists in —
 * what its `hreflang` alternates and its language switcher both name.
 *
 * A context rather than a prop because the two readers sit far apart (the
 * head's alternates, a switcher anywhere in the body) and neither otherwise
 * knows the app's other pages, which is what deciding whether a twin exists
 * needs. Provided once per document by `renderPageHtml`; empty outside a page
 * request.
 */
export const PageLanguageAlternatesContext = createContext<ReadonlyArray<PageAddress>>([])

/**
 * The language codes the page being rendered is published in, or `undefined`
 * when it lists none (published in every declared language). The language
 * switcher offers no draft language.
 */
export const PagePublishedLanguagesContext = createContext<readonly string[] | undefined>(undefined)

/**
 * The app's languages as the page carries them in the language it is drawn in:
 * a draft language's translations are left out of its switching data.
 */
export const languagesOnPage = (
  app: App,
  page: Page,
  request: { readonly detectedLanguage?: string; readonly urlLanguage?: string }
): Languages | undefined =>
  languagesShownOn(
    app.languages,
    page,
    resolvePageLanguage(page, app.languages, request.detectedLanguage, request.urlLanguage).lang
  )

/** What a document's two language contexts hold: its alternates, and the languages it is published in. */
export interface PageLanguages {
  readonly alternates: ReadonlyArray<PageAddress>
  readonly published: readonly string[] | undefined
}

/** The language contexts of the page rendered at `request`'s address. */
export const pageLanguagesOf = (
  app: App,
  page: Page,
  request: PageAlternatesRequest
): PageLanguages => ({
  alternates: pageLanguageAlternatesFor(app, page, request),
  published: page.languages,
})

/** Both language contexts of one document, provided together by `renderPageHtml`. */
export const PageLanguagesProvider = ({
  value,
  children,
}: {
  readonly value: PageLanguages
  readonly children: ReactNode
}): ReactElement =>
  createElement(
    PageLanguageAlternatesContext.Provider,
    { value: value.alternates },
    createElement(PagePublishedLanguagesContext.Provider, { value: value.published }, children)
  )

/** What a document's alternates are read from: its address, and its record's when it has one. */
export interface PageAlternatesRequest {
  /** The path the page was matched for, dynamic segments filled: what its alternates describe. */
  readonly renderedPath?: string
  /**
   * The record's address in each language it has a slug in, for a collection
   * page naming a slug field per language (`recordLanguageAddresses`). When
   * given, these ARE the alternates — the sitemap pairs the same ones — even
   * when only one language has a slug: the page then names itself alone.
   */
  readonly languageAddresses?: ReadonlyArray<PageAddress> | undefined
}

/**
 * The alternates of `page` rendered at `renderedPath`, computed by the domain's
 * one reading of page paths so the HTML pairs exactly what the sitemap pairs.
 */
const pageLanguageAlternatesFor = (
  app: App,
  page: Page,
  { renderedPath, languageAddresses }: PageAlternatesRequest
): ReadonlyArray<PageAddress> => {
  const languages = app.languages?.supported.map((language) => language.code) ?? []
  if (renderedPath === undefined || languages.length < 2) return []
  const alternates =
    languageAddresses ??
    languageAlternates({
      path: page.path,
      address: renderedPath,
      routes: appRoutePatterns(app.pages ?? []),
      languages,
    })
  // A draft language of the page has no address to offer: the alternates name its published ones.
  const published = publishedCodesOf(page, languages)
  return alternates.filter((address) => published.includes(address.language))
}

/** The feed a page announces in its head: its channel title and its address. */
export interface FeedAnnouncement {
  readonly title: string
  readonly path: string
}

/**
 * The feed a page announces in its head, or `undefined` when the page is not
 * the one its feed address is built from. Only that page links the feed, so
 * the autodiscovery link never points a reader at a feed of another page.
 */
export const resolveFeedAnnouncement = (app: App, page: Page): FeedAnnouncement | undefined => {
  if (!publishesFeed(page)) return undefined
  const path = resolveFeedPath(page)
  const rssPage = findRssPage(app, path)
  return rssPage !== undefined && rssPage.name === page.name
    ? { title: resolveRssChannelIdentity(app, rssPage).title, path }
    : undefined
}

/**
 * The canonical a page that declares none takes in a multi-language app: its
 * own address in the language it is read in, on `BASE_URL` (`SOVRIUM_BASE_URL`
 * during `sovrium build`). Without it, a language-agnostic page served at
 * `/en/about` and `/fr/about` carries no canonical at all, and a fixed one
 * would declare every other language a duplicate of the language it names.
 *
 * `undefined` when the page exists in a single language (no alternates) or no
 * public origin is declared: a relative canonical is worse than none.
 */
export const selfCanonicalFor = (
  alternates: ReadonlyArray<PageAddress>,
  lang: string,
  languages: Languages | undefined
): string | undefined => {
  const origin = publishedBaseUrl(renderEnv())?.replace(/\/$/, '')
  const code = findDeclaredLanguageCode(languages, lang)
  const own = alternates.find((alternate) => alternate.language === code)
  return origin === undefined || origin === '' || own === undefined
    ? undefined
    : `${origin}${own.path}`
}
