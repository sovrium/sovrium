/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isLocalizedPagePath, type DeclaredPagePath } from '@/domain/kernel/matching/localized-path'
import { findDeclaredLanguageCode } from '@/domain/models/app/languages/language-detection'
import type { Languages } from '@/domain/models/app/languages'

/**
 * Which declared languages a page is published in.
 *
 * A page with no `languages` is published in every language the app declares.
 * A page that lists them is published in those alone; each other declared
 * language is a draft of the page, which answers as an address that does not
 * exist and appears in no list a reader or a crawler is given (the sitemap,
 * `hreflang`, the language switcher, `llms.txt`, the static build), unless an
 * instance serves drafts for preview.
 */

/** The robots directive every answer of a previewed draft carries, as a header and a meta tag. */
export const DRAFT_ROBOTS_DIRECTIVE = 'noindex, nofollow'

/** The part of a page this module reads. */
interface PageWithLanguages {
  readonly languages?: readonly string[] | undefined
}

/**
 * Whether the page is published in `lang`, a declared language in either
 * spelling (`fr` or `fr-FR`). A language the app does not declare is answered
 * as published: the page is then drawn in the default language, which every
 * list holds.
 */
export const isPagePublishedIn = (
  page: PageWithLanguages,
  languages: Languages | undefined,
  lang: string | undefined
): boolean => {
  if (page.languages === undefined) return true
  const code = findDeclaredLanguageCode(languages, lang)
  return code === undefined || page.languages.includes(code)
}

/**
 * The page as a route sees it outside a preview: a path per language keeps the
 * addresses of the languages it is published in alone, so an address in a
 * draft language matches no route and no redirect leads to it or from it. A
 * page with one path, or listing no languages, is returned as it is.
 */
export const withPublishedAddresses = <
  P extends PageWithLanguages & { readonly path: DeclaredPagePath },
>(
  page: P
): P => {
  const listed = page.languages
  if (listed === undefined || !isLocalizedPagePath(page.path)) return page
  const entries = Object.entries(page.path)
  const published = entries.filter(([language]) => listed.includes(language))
  return published.length === entries.length
    ? page
    : { ...page, path: Object.fromEntries(published) }
}

/** Whether any of `pages` has an address in a draft language that a route would match. */
export const declaresDraftAddresses = (
  pages: ReadonlyArray<PageWithLanguages & { readonly path: DeclaredPagePath }>
): boolean => pages.some((page) => withPublishedAddresses(page) !== page)

/** The codes among `codes` the page is published in, in their order. */
export const publishedCodesOf = (
  page: PageWithLanguages,
  codes: readonly string[]
): readonly string[] => {
  const listed = page.languages
  return listed === undefined ? codes : codes.filter((code) => listed.includes(code))
}

/**
 * Whether a map entry keyed by `key` (a language code or locale, `fr` or
 * `fr-FR`) may travel with a page drawn in `lang`: its language is one the page
 * is published in, or the one it is drawn in. Always `true` for a page listing
 * no languages.
 */
const isShownKey = (
  key: string,
  published: readonly string[] | undefined,
  languages: Languages | undefined,
  lang: string | undefined
): boolean => {
  if (published === undefined) return true
  const code = findDeclaredLanguageCode(languages, key) ?? key.split('-')[0] ?? key
  return published.includes(code) || code === findDeclaredLanguageCode(languages, lang)
}

/**
 * The entries of a per-language map (a component's `i18n`, a dictionary of
 * `languages.translations`) a page drawn in `lang` may carry: a draft
 * language's copy stays in the configuration and is served to nobody, not
 * even inside a published page's switching data.
 */
export const shownLanguageEntries = <T>(
  map: Readonly<Record<string, T>>,
  published: readonly string[] | undefined,
  languages: Languages | undefined,
  lang: string | undefined
): Readonly<Record<string, T>> =>
  published === undefined
    ? map
    : Object.fromEntries(
        Object.entries(map).filter(([key]) => isShownKey(key, published, languages, lang))
      )

/**
 * The app's languages as a page drawn in `lang` carries them: the languages it
 * is published in, plus the one it is drawn in (a previewed draft names
 * itself), with their translations alone. A draft language is then in none of
 * the lists a published page hands the browser: its switching data, the
 * languages its client may switch to, its `og:locale:alternate` tags. A
 * fallback naming a draft is left out, so the default stands in for it.
 */
export const languagesShownOn = (
  languages: Languages | undefined,
  page: PageWithLanguages,
  lang: string | undefined
): Languages | undefined => {
  const listed = page.languages
  if (languages === undefined || listed === undefined) return languages
  const drawn = findDeclaredLanguageCode(languages, lang)
  const isShown = (code: string): boolean => listed.includes(code) || code === drawn
  const { fallback, translations, ...rest } = languages
  return {
    ...rest,
    supported: languages.supported.filter((language) => isShown(language.code)),
    ...(fallback !== undefined && isShown(fallback) ? { fallback } : {}),
    ...(translations !== undefined
      ? { translations: shownLanguageEntries(translations, listed, languages, lang) }
      : {}),
  }
}
