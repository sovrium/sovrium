/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The busy page: what a page load is answered when the instance cannot serve
 * it now, whoever answers in the engine's place (the admission line, past its
 * bound; the listener's idle guard, past its deadline).
 *
 * One page for every address, so it says nothing of what the address holds
 * (S1): it loads itself again after the wait, and after two refusals offers a
 * "Try again" button instead, counted by a short-lived cookie so the refusal
 * reads nothing. It speaks the language of the address, else the reader's
 * chosen language, else her browser's, else the app's default, all its words
 * in the one language it names (`busy-page-words-service.ts`), decided from the
 * request alone.
 */

import { parseUrl } from '@/domain/kernel/url/parse-url'
import {
  busyPageWordsFor,
  type BusyPageSpeaker,
  type BusyPageWords,
} from '@/domain/models/app/languages/busy-page-words-service'

/** Where an address whose authority cannot be read is resolved: only its path and query count. */
const STANDIN_ORIGIN = 'http://localhost'

/** The scheme and authority an absolute address opens with. */
const SCHEME_AND_AUTHORITY = /^[a-z][a-z\d+.-]*:\/\/[^/?#]*/i

/**
 * A refused request's address, read without ever throwing: a refusal that
 * throws is no refusal (on a timer, it ends the process). Bun hands a request
 * that sent no `Host` a relative URL, and one whose `Host` is no valid
 * authority (`x:99999`) an address `new URL` refuses; only the path and the
 * query are read from either.
 */
export const refusedAddressOf = (raw: string): Readonly<URL> =>
  parseUrl(raw, STANDIN_ORIGIN) ??
  parseUrl(raw.replace(SCHEME_AND_AUTHORITY, ''), STANDIN_ORIGIN) ??
  new URL(STANDIN_ORIGIN)

/** The cookie counting a reader's refused page loads, so the second offers "Try again". */
export const BUSY_TRIES_COOKIE = 'sovrium-busy-tries'

/** The refused page loads the reader's cookie counts so far. */
export const busyTriesOf = (cookie: string | null | undefined): number => {
  const match = /(?:^|;\s*)sovrium-busy-tries=(\d)/.exec(cookie ?? '')
  return match === null ? 0 : Number(match[1])
}

const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (char) => `&#${String(char.charCodeAt(0))};`)

/**
 * The "Try again" form: a `GET` of the same address, its query carried as
 * fields. It names no `action`, so the browser sends it to the address it
 * loaded: a path written `//other.example/x` stays a path of this origin
 * instead of becoming an address on another site.
 */
const tryAgainForm = (url: Readonly<URL>, label: string): string => {
  const fields = [...url.searchParams.entries()]
    .map(
      ([name, value]) =>
        `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`
    )
    .join('')
  return `<form method="get">${fields}<button type="submit">${escapeHtml(label)}</button></form>`
}

/** The words of a server whose app declares no languages: English. */
const ENGLISH: BusyPageWords = busyPageWordsFor(undefined, { path: '/' })

/** The busy page: it loads itself again after `seconds`, or, refused twice, offers "Try again". */
export const busyPageHtml = (
  url: Readonly<URL>,
  seconds: number,
  offerTryAgain: boolean,
  words: BusyPageWords = ENGLISH
): string => {
  const reload = offerTryAgain ? '' : `<meta http-equiv="refresh" content="${String(seconds)}">`
  const next = offerTryAgain
    ? `<p>${escapeHtml(words.stillBusy)}</p>${tryAgainForm(url, words.tryAgain)}`
    : `<p>${escapeHtml(words.retryIn(seconds))}</p>`
  return `<!doctype html><html lang="${escapeHtml(words.lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">${reload}<title>${escapeHtml(words.title)}</title></head><body><main><h1>${escapeHtml(words.heading)}</h1>${next}</main></body></html>`
}

/** How each served app's busy page picks its words, declared on the app it serves. */
const speakers = new WeakMap<object, BusyPageSpeaker>()

/**
 * Declare on `app` how its busy page picks its words: the admission line
 * answers inside the app, the listener's idle guard in its place, outside its
 * middleware, and both read the same declaration. `app` is returned as is.
 */
export const declareBusyPageSpeaker = <A extends object>(app: A, speaker: BusyPageSpeaker): A => {
  speakers.set(app, speaker)
  return app
}

/** How `app`'s busy page picks its words, or `undefined` (English) when it declared none. */
export const busyPageSpeakerOf = (app: object): BusyPageSpeaker | undefined => speakers.get(app)

/** What a busy page is answered with: its body, and the headers that go with it. */
export interface BusyPage {
  readonly html: string
  readonly headers: Readonly<Record<string, string>>
}

/**
 * The busy page for a page load of `url` whose reader's cookie is `cookie`,
 * asking to wait `seconds`, in `words` (English when none are given): its
 * `Retry-After`, `no-store`, `Vary: Accept-Language, Cookie` (both choose its
 * language), and the cookie counting
 * this refusal.
 */
export const busyPageFor = (
  url: Readonly<URL>,
  cookie: string | null | undefined,
  seconds: number,
  words: BusyPageWords = ENGLISH
): BusyPage => {
  const tries = Math.min(9, busyTriesOf(cookie) + 1)
  return {
    html: busyPageHtml(url, seconds, tries >= 2, words),
    headers: {
      Vary: 'Accept-Language, Cookie',
      'Retry-After': String(seconds),
      'Cache-Control': 'no-store',
      'Set-Cookie': `${BUSY_TRIES_COOKIE}=${String(tries)}; Path=/; Max-Age=${String(seconds * 3 + 30)}; HttpOnly; SameSite=Lax`,
    },
  }
}
