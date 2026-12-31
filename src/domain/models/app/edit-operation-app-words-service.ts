/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The words an app shows, read from its configuration as parsed: a text that
 * names a translation (`$t:clients.many`) is the word written for it in the
 * app's default language, so neither a person nor a model ever reads the key.
 */

import {
  collectTranslationsForKey,
  normalizeLanguageCode,
  resolveTranslation,
  splitLeadingTranslationKey,
} from './languages/translation-resolver'
import type { Languages } from './languages'

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

/** The words of one language, as written: whatever is not a word is skipped. */
const wordsIn = (dictionary: unknown): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(isRecord(dictionary) ? dictionary : {}).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string'
    )
  )

/** The languages a configuration declares, narrowed to what resolving a word reads. */
const languagesOf = (parsed: unknown): Languages | undefined => {
  const declared = isRecord(parsed) ? parsed['languages'] : undefined
  if (!isRecord(declared) || !isRecord(declared['translations'])) return undefined
  const fallback = text(declared['fallback'])
  return {
    default: text(declared['default']) ?? '',
    supported: [],
    translations: Object.fromEntries(
      Object.entries(declared['translations']).map(([code, words]) => [code, wordsIn(words)])
    ),
    ...(fallback === undefined ? {} : { fallback }),
  }
}

/** Reads a name as written in a configuration: the word it shows, or nothing when it shows none. */
export type AppWordReader = (written: unknown) => string | undefined

/**
 * The reader of `parsed`'s words. A text without a key is the word itself; a
 * key is its word in the default language, else in the fallback, else in any
 * language that has one; a key no language has a word for shows nothing.
 */
export const appWordReaderOf = (parsed: unknown): AppWordReader => {
  const languages = languagesOf(parsed)
  return (written) => {
    const said = text(written)
    if (said === undefined || !said.startsWith('$t:')) return said
    const split = splitLeadingTranslationKey(said)
    if (split === undefined) return undefined
    const words = Object.values(collectTranslationsForKey(split.key, languages) ?? {})
    const resolved = resolveTranslation(split.key, languages?.default ?? '', languages)
    // A key nothing translates resolves to itself: another language's word is still a word.
    const word = words.includes(resolved) ? resolved : words[0]
    return word === undefined ? undefined : text(`${word}${split.rest}`)
  }
}

/** `due_date` → "Due date": the word the app shows for a name given no label. */
export const humanize = (stored: string): string => {
  const words = stored.replace(/[_-]+/g, ' ').trim()
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`
}

/** The languages that have words, the default one first. */
const codesOf = (languages: Languages): readonly string[] => {
  const translations = languages.translations ?? {}
  const first = normalizeLanguageCode(languages.default, translations)
  return [first, ...Object.keys(translations).filter((code) => code !== first)]
}

/** Reads a name as written in a configuration: every word it shows, one per language that has one. */
export type AppShownWordsReader = (written: unknown) => readonly string[]

/**
 * The reader of every word `parsed` shows for a name, the default language's
 * first, so a person is understood in each language the app speaks. A text
 * without a key is its one word.
 */
export const shownWordsReaderOf = (parsed: unknown): AppShownWordsReader => {
  const languages = languagesOf(parsed)
  const translations = languages?.translations ?? {}
  const codes = languages === undefined ? [] : codesOf(languages)
  return (written) => {
    const said = text(written)
    if (said === undefined || !said.startsWith('$t:')) return said === undefined ? [] : [said]
    const split = splitLeadingTranslationKey(said)
    if (split === undefined) return []
    return codes.flatMap((code) => {
      const word = translations[code]?.[split.key]
      return word === undefined ? [] : (text(`${word}${split.rest}`) ?? [])
    })
  }
}

/** A language the app speaks, and the name a person reads for it. */
export interface AppLanguage {
  readonly code: string
  readonly label: string
  readonly isDefault: boolean
}

/** The languages `parsed` holds words in, the default one first; none for an app that declares none. */
export const appLanguagesOf = (parsed: unknown): readonly AppLanguage[] => {
  const languages = languagesOf(parsed)
  if (languages === undefined) return []
  const declared = isRecord(parsed) ? parsed['languages'] : undefined
  const supported = isRecord(declared) ? declared['supported'] : undefined
  const labels = new Map(
    (Array.isArray(supported) ? supported : [])
      .filter(isRecord)
      .flatMap(({ code, label }) =>
        typeof code === 'string' && typeof label === 'string' ? [[code, label] as const] : []
      )
  )
  return codesOf(languages).map((code, index) => ({
    code,
    label: labels.get(code) ?? code,
    isDefault: index === 0,
  }))
}

/** The reader of `parsed`'s words in one language, a text without a key being a word of the default one. */
export const wordReaderIn = (parsed: unknown, language: AppLanguage | undefined): AppWordReader => {
  const dictionary = languagesOf(parsed)?.translations?.[language?.code ?? ''] ?? {}
  return (written) => {
    const said = text(written)
    if (said === undefined || !said.startsWith('$t:'))
      return language === undefined || language.isDefault ? said : undefined
    const split = splitLeadingTranslationKey(said)
    const word = split === undefined ? undefined : dictionary[split.key]
    return word === undefined ? undefined : text(`${word}${split?.rest ?? ''}`)
  }
}
