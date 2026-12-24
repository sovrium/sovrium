/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { detectLanguageFromHeader } from '@/domain/kernel/url/accept-language-parser'
import { ENGINE_KEY_PREFIX } from './interpreter-ui-strings'
import { BUSY_PAGE_UI_STRINGS } from './interpreter-ui-strings-busy-page'
import { findDeclaredLanguageCode } from './language-detection'
import { normalizeLanguageCode, resolveInterpreterString } from './translation-resolver'
import type { Languages } from './language'

/**
 * The busy page's language and words, decided from the request alone: the
 * busy page is answered before the app's middleware runs (at the door) or in
 * its place (past the idle guard), so nothing the app resolves for a page is
 * there to read. The language follows the app's own order: the language
 * segment of the address (`/fr/…`), read by its shape alone, never by finding
 * the page; then the reader's remembered choice (the `sovrium_language`
 * cookie, a language the app declares, anything else ignored); then
 * `Accept-Language`, unless the app turned browser detection off; then the
 * app's default. The signed-in reader's own preference is not read: it costs
 * the session lookup the refusal exists to spare. An app with no languages
 * speaks English.
 *
 * The words are all of ONE language, and `lang` names it: the language chosen
 * when the engine or the app (its `sovrium.busyPage.*` translations) holds
 * every word of the page in it, else the app's default on the same test, else
 * English. The same page for every address of one language, so it says
 * nothing of what an address holds.
 */
export interface BusyPageWords {
  /** The page's `lang`: the language its words are in, as the app codes it (`en` for English). */
  readonly lang: string
  readonly title: string
  readonly heading: string
  /** The sentence said while the page loads itself again after `seconds`. */
  readonly retryIn: (seconds: number) => string
  readonly stillBusy: string
  readonly tryAgain: string
}

/** What of a request the busy page reads its language from. */
export interface BusyPageAsk {
  /** The address's path (`URL.pathname`). */
  readonly path: string
  /** The request's `Cookie` header, raw. */
  readonly cookie?: string | null | undefined
  /** The request's `Accept-Language` header, raw. */
  readonly acceptLanguage?: string | null | undefined
}

/** How a server picks the busy page's words for a request. */
export type BusyPageSpeaker = (ask: BusyPageAsk) => BusyPageWords

/**
 * How much of `Accept-Language` the busy page reads. The page answers a server
 * already refusing work, before any gate, so a header of thousands of entries
 * must not make each refusal sort them all: a browser's own header fits many
 * times over.
 */
const ACCEPT_LANGUAGE_READ = 256

/** How much of the path is read for its language segment: far more than any language code. */
const PATH_READ = 64

/** How much of the `Cookie` header is read for the remembered choice. */
const COOKIE_READ = 4096

/** The address's first segment. */
const FIRST_SEGMENT = /^\/([^/]+)(?:\/|$)/

/** The remembered choice's value in a `Cookie` header (`LANGUAGE_PREFERENCE_COOKIE`). */
const PREFERENCE = /(?:^|;)\s*sovrium_language=([^;]*)/

/** The language the English words are named by. */
const ENGLISH = 'en'

/** Every word the busy page says. */
const BUSY_PAGE_KEYS = Object.keys(BUSY_PAGE_UI_STRINGS)

/** The app's code for the language segment of `path`, when its first segment is one. */
const addressedLanguage = (codes: readonly string[], path: string): string | undefined => {
  const segment = FIRST_SEGMENT.exec(path.slice(0, PATH_READ))?.[1]
  return segment !== undefined && codes.includes(segment) ? segment : undefined
}

/** The app's code for the language the reader chose, when the cookie names one the app declares. */
const chosenLanguage = (
  languages: Languages,
  cookie: string | null | undefined
): string | undefined => {
  const value = PREFERENCE.exec((cookie ?? '').slice(0, COOKIE_READ))?.[1]?.trim()
  return findDeclaredLanguageCode(languages, value)
}

/** The language the busy page is asked in, by the app's order (whether it has the words aside). */
export const busyPageLanguage = (languages: Languages | undefined, ask: BusyPageAsk): string => {
  if (languages === undefined) return ENGLISH
  const codes = languages.supported.map((language) => language.code)
  const browser =
    languages.detectBrowser === false
      ? undefined
      : detectLanguageFromHeader(ask.acceptLanguage?.slice(0, ACCEPT_LANGUAGE_READ), codes)
  return (
    addressedLanguage(codes, ask.path) ??
    chosenLanguage(languages, ask.cookie) ??
    browser ??
    languages.default
  )
}

/** Whether the engine or the app holds `key` in `lang`. */
const holdsWord = (key: string, lang: string, languages: Languages | undefined): boolean => {
  const shipped = BUSY_PAGE_UI_STRINGS[key]
  if (shipped?.[lang] !== undefined || shipped?.[lang.split('-')[0] ?? lang] !== undefined)
    return true
  const translations = languages?.translations
  if (translations === undefined) return false
  const authored = translations[normalizeLanguageCode(lang, translations)]
  return Boolean(authored?.[`${ENGINE_KEY_PREFIX}${key}`])
}

/** Whether every word of the busy page can be said in `lang`. */
const speaksAll = (lang: string, languages: Languages | undefined): boolean =>
  BUSY_PAGE_KEYS.every((key) => holdsWord(key, lang, languages))

/** The language the busy page's words are in: the one asked, else the app's default, else English. */
export const busyPageWordsLanguage = (languages: Languages | undefined, ask: BusyPageAsk): string =>
  [busyPageLanguage(languages, ask), languages?.default].find(
    (lang): lang is string => lang !== undefined && speaksAll(lang, languages)
  ) ?? ENGLISH

/** The busy page's words for `ask`, in the app's `languages`. */
export const busyPageWordsFor = (
  languages: Languages | undefined,
  ask: BusyPageAsk
): BusyPageWords => {
  const lang = busyPageWordsLanguage(languages, ask)
  const word = (key: string): string => resolveInterpreterString(key, lang, languages)
  return {
    lang,
    title: word('busyPage.title'),
    heading: word('busyPage.heading'),
    retryIn: (seconds) =>
      seconds === 1
        ? word('busyPage.retryInOne')
        : word('busyPage.retryIn').replace('{seconds}', String(seconds)),
    stillBusy: word('busyPage.stillBusy'),
    tryAgain: word('busyPage.tryAgain'),
  }
}

/** The speaker of an app with the `languages` it declares (none: English). */
export const busyPageSpeakerFor =
  (languages: Languages | undefined): BusyPageSpeaker =>
  (ask) =>
    busyPageWordsFor(languages, ask)
