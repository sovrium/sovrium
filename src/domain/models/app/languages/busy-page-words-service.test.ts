/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  busyPageLanguage,
  busyPageSpeakerFor,
  busyPageWordsFor,
  busyPageWordsLanguage,
  type BusyPageAsk,
} from './busy-page-words-service'
import type { Languages } from './language'

/** A page load of `/orders` whose browser asks for `acceptLanguage`. */
const at = (acceptLanguage: string | null | undefined, ask: Partial<BusyPageAsk> = {}) => ({
  path: '/orders',
  acceptLanguage,
  ...ask,
})

const BILINGUAL = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' },
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
  ],
} as unknown as Languages

describe('busyPageLanguage', () => {
  test('is the first language of Accept-Language the app has, with no address or choice to say otherwise', () => {
    expect(busyPageLanguage(BILINGUAL, at('fr-FR,fr;q=0.9,en;q=0.5'))).toBe('fr')
    expect(busyPageLanguage(BILINGUAL, at('en-GB,en;q=0.8'))).toBe('en')
  })

  test("is the app's default when it has none of the reader's languages, or no header came", () => {
    expect(busyPageLanguage(BILINGUAL, at('de-DE,de;q=0.9'))).toBe('en')
    expect(busyPageLanguage(BILINGUAL, at(undefined))).toBe('en')
    expect(busyPageLanguage({ ...BILINGUAL, default: 'fr' } as Languages, at(null))).toBe('fr')
  })

  test('is the default of an app that turned browser detection off, and English with no languages', () => {
    const off = { ...BILINGUAL, detectBrowser: false } as Languages
    expect(busyPageLanguage(off, at('fr-FR'))).toBe('en')
    expect(busyPageLanguage(undefined, at('fr-FR'))).toBe('en')
  })

  test('reads only the head of an oversized header, where a browser puts its languages', () => {
    const padding = Array.from({ length: 4000 }, () => 'xx;q=0.1').join(',')
    expect(busyPageLanguage(BILINGUAL, at(`fr-FR,${padding}`))).toBe('fr')
    // A language named past the part read is not seen: the default answers.
    expect(busyPageLanguage(BILINGUAL, at(`${padding},fr-FR`))).toBe('en')
  })
})

describe('busyPageWordsFor', () => {
  test('speaks French to a French reader of a bilingual app', () => {
    const words = busyPageWordsFor(BILINGUAL, at('fr-FR,fr;q=0.9'))
    expect(words.lang).toBe('fr')
    expect(words.heading).toBe('Cette application est occupée pour le moment.')
    expect(words.retryIn(5)).toBe('Nouvel essai dans 5 secondes.')
    expect(words.retryIn(1)).toBe('Nouvel essai dans 1 seconde.')
  })

  test('speaks the English the busy page always said to everyone else', () => {
    const words = busyPageSpeakerFor(undefined)(at('fr-FR'))
    expect(words.lang).toBe('en')
    expect(words.title).toBe('Busy')
    expect(words.heading).toBe('This app is busy right now.')
    expect(words.retryIn(3)).toBe('It will try again in 3 seconds.')
    expect(words.stillBusy).toBe('It is still busy. Try again in a moment.')
    expect(words.tryAgain).toBe('Try again')
  })

  test("uses the author's own words for a key renamed under sovrium.", () => {
    const renamed = {
      ...BILINGUAL,
      translations: { en: { 'sovrium.busyPage.heading': 'The shop is full right now.' } },
    } as unknown as Languages
    expect(busyPageWordsFor(renamed, at('en')).heading).toBe('The shop is full right now.')
  })
})

/** The language asked by a reader whose browser asks for English and whose cookie is `cookie`. */
const choseWith = (cookie: string) => busyPageLanguage(BILINGUAL, at('en-GB,en;q=0.9', { cookie }))

describe("busyPageLanguage: the app's own order", () => {
  const ENGLISH_BROWSER = 'en-GB,en;q=0.9'

  test('reads the language segment of the address first', () => {
    expect(busyPageLanguage(BILINGUAL, at(ENGLISH_BROWSER, { path: '/fr/orders' }))).toBe('fr')
    expect(busyPageLanguage(BILINGUAL, at(ENGLISH_BROWSER, { path: '/fr' }))).toBe('fr')
    expect(
      busyPageLanguage(
        BILINGUAL,
        at(ENGLISH_BROWSER, { path: '/fr/', cookie: 'sovrium_language=en' })
      )
    ).toBe('fr')
  })

  test('reads a first segment by its shape alone: a segment the app does not declare is no language', () => {
    expect(busyPageLanguage(BILINGUAL, at(ENGLISH_BROWSER, { path: '/french/orders' }))).toBe('en')
    expect(busyPageLanguage(BILINGUAL, at(ENGLISH_BROWSER, { path: '/orders/fr' }))).toBe('en')
    expect(busyPageLanguage(BILINGUAL, at(ENGLISH_BROWSER, { path: '/' }))).toBe('en')
  })

  test('then the remembered choice, before the browser, a declared language only', () => {
    expect(choseWith('sovrium_language=fr')).toBe('fr')
    expect(choseWith('theme=dark; sovrium_language=fr; other=1')).toBe('fr')
    expect(choseWith('sovrium_language=fr-FR')).toBe('fr')
    expect(choseWith('sovrium_language=es')).toBe('en')
    expect(choseWith('sovrium_language=<b>fr</b>')).toBe('en')
    expect(choseWith('not_sovrium_language=fr')).toBe('en')
  })

  test('the remembered choice holds with browser detection off', () => {
    const off = { ...BILINGUAL, detectBrowser: false } as Languages
    expect(busyPageLanguage(off, at('fr-FR', { cookie: 'sovrium_language=fr' }))).toBe('fr')
  })

  test('reads a bounded head of an oversized path and cookie', () => {
    const long = `/${'x'.repeat(10_000)}`
    expect(busyPageLanguage(BILINGUAL, at(ENGLISH_BROWSER, { path: long }))).toBe('en')
    const padding = `pad=${'y'.repeat(10_000)}`
    expect(
      busyPageLanguage(
        BILINGUAL,
        at(ENGLISH_BROWSER, { cookie: `${padding}; sovrium_language=fr` })
      )
    ).toBe('en')
  })
})

describe('busyPageWordsLanguage: the words all of one language, which lang names', () => {
  const GERMAN_FIRST = {
    default: 'de',
    supported: [
      { code: 'de', locale: 'de-DE', label: 'Deutsch', direction: 'ltr' },
      { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
  } as unknown as Languages

  test('is English for a language neither the engine nor the app has the words in', () => {
    expect(busyPageWordsLanguage(GERMAN_FIRST, at('de-DE,de;q=0.9'))).toBe('en')
    const words = busyPageWordsFor(GERMAN_FIRST, at('de-DE'))
    expect(words.lang).toBe('en')
    expect(words.heading).toBe('This app is busy right now.')
  })

  test("is the app's default when the chosen language has no words and the default has them", () => {
    const frenchDefault = { ...GERMAN_FIRST, default: 'fr' } as Languages
    expect(busyPageWordsLanguage(frenchDefault, at('de-DE'))).toBe('fr')
    expect(busyPageWordsFor(frenchDefault, at('de-DE')).heading).toBe(
      'Cette application est occupée pour le moment.'
    )
  })

  test('is the chosen language once the app gives every word in it', () => {
    const keys = ['title', 'heading', 'retryIn', 'retryInOne', 'stillBusy', 'tryAgain']
    const german = Object.fromEntries(keys.map((key) => [`sovrium.busyPage.${key}`, `de ${key}`]))
    const translated = { ...GERMAN_FIRST, translations: { de: german } } as unknown as Languages
    expect(busyPageWordsFor(translated, at('de-DE')).lang).toBe('de')
    // One word missing: none of them is said in German.
    const { 'sovrium.busyPage.tryAgain': _left, ...partial } = german
    const short = { ...GERMAN_FIRST, translations: { de: partial } } as unknown as Languages
    const words = busyPageWordsFor(short, at('de-DE'))
    expect(words.lang).toBe('en')
    expect(words.heading).toBe('This app is busy right now.')
  })

  test('titles the French page « Application occupée »', () => {
    expect(busyPageWordsFor(BILINGUAL, at('fr-FR')).title).toBe('Application occupée')
  })
})
