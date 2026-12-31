/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { FORM_WORD_KEYS, formWordLanguageOf, formWordTagOf, shipsFormWords } from './form-words'
import {
  ENGINE_KEY_PREFIX,
  LEGACY_BARE_ENGINE_KEYS,
  RENAMED_ENGINE_KEYS,
  RETIRED_ENGINE_KEYS,
} from './interpreter-ui-strings'
import type { Languages } from './language'

/**
 * Report engine keys an author still overrides under their BARE name.
 *
 * An author overrides the engine's interface text under the reserved
 * `sovrium.` prefix. Ten keys were read bare before the prefix existed, and a
 * released app may spell them that way, so the resolver keeps reading them —
 * and this notice says, once for the whole config, which ones to rename.
 *
 * ### Why a notice and not a refusal
 *
 * The config is VALID and keeps its wording. Refusing would break a released
 * app on upgrade for a spelling that worked.
 *
 * ### Why only the ten
 *
 * Any other bare key that happens to match a catalogue name is the author's
 * own vocabulary and does nothing to the engine. A notice there would call
 * every app with a `form.submit` of its own wrong, and teach readers to ignore
 * notices.
 */

/** The greppable token the notice carries. */
export const ENGINE_KEY_UNPREFIXED_TOKEN = 'engine-key-unprefixed'

/** The greppable token of the notice for an override of a retired engine key. */
export const ENGINE_KEY_RETIRED_TOKEN = 'engine-key-retired'

/** The greppable token of the notice for a form served in a language the engine does not ship. */
export const FORM_WORDS_FALLBACK_TOKEN = 'form-words-fallback'

/** The tokens of the engine-key notices, which the server also prints once at startup. */
export const ENGINE_KEY_NOTICE_TOKENS: readonly string[] = [
  ENGINE_KEY_UNPREFIXED_TOKEN,
  ENGINE_KEY_RETIRED_TOKEN,
  FORM_WORDS_FALLBACK_TOKEN,
]

const LEGACY_BARE_KEYS: ReadonlySet<string> = new Set(LEGACY_BARE_ENGINE_KEYS)

/** Retired keys under the prefix: the bare spelling is the author's own vocabulary. */
const RETIRED_PREFIXED_KEYS: ReadonlySet<string> = new Set(
  RETIRED_ENGINE_KEYS.map((key) => `${ENGINE_KEY_PREFIX}${key}`)
)

/** `translations.en` for an identifier-shaped code, `translations['en-US']` otherwise. */
const languagePath = (code: string): string =>
  /^[A-Za-z_$][\w$]*$/.test(code)
    ? `languages.translations.${code}`
    : `languages.translations['${code}']`

/** One occurrence, worded with the spelling that replaces it. */
const describeOccurrence = (code: string, key: string): string =>
  `${languagePath(code)}['${key}'] overrides engine interface text under its bare name, which is deprecated — write it as '${ENGINE_KEY_PREFIX}${key}'`

/**
 * The `engine-key-unprefixed` notice for a config, naming every bare legacy key
 * it writes, in declaration order — or no notice at all.
 *
 * @param languages - The config's `languages` block
 * @returns Zero or one notice
 */
export const collectUnprefixedEngineKeyNotices = (
  languages: Languages | undefined
): readonly string[] => {
  const occurrences = Object.entries(languages?.translations ?? {}).flatMap(([code, dictionary]) =>
    Object.keys(dictionary)
      .filter((key) => LEGACY_BARE_KEYS.has(key))
      .map((key) => describeOccurrence(code, key))
  )
  if (occurrences.length === 0) return []
  return [
    `${ENGINE_KEY_UNPREFIXED_TOKEN}: ${occurrences.join(', ')}. The bare name still works for the ten keys that accepted it before the prefix.`,
  ]
}

/**
 * The `engine-key-retired` notice for a config, naming every override of an
 * engine key that is no longer drawn anywhere, in declaration order — or no
 * notice at all.
 *
 * The key stays in the catalogue, so the override still validates; it simply
 * changes nothing. Only the prefixed spelling counts: a bare
 * `filePreview.cannotShow` never reached the engine.
 *
 * @param languages - The config's `languages` block
 * @returns Zero or one notice
 */
export const collectRetiredEngineKeyNotices = (
  languages: Languages | undefined
): readonly string[] => {
  const occurrences = Object.entries(languages?.translations ?? {}).flatMap(([code, dictionary]) =>
    Object.keys(dictionary)
      .filter((key) => RETIRED_PREFIXED_KEYS.has(key))
      .map((key) => `${languagePath(code)}['${key}']`)
  )
  if (occurrences.length === 0) return []
  const one = occurrences.length === 1
  return [
    `${ENGINE_KEY_RETIRED_TOKEN}: ${occurrences.join(', ')} ${one ? 'overrides' : 'override'} engine interface text that is no longer drawn anywhere, so ${one ? 'it changes' : 'they change'} nothing. Delete ${one ? 'it' : 'them'}.`,
  ]
}

/** Each former prefixed name, with the prefixed key that replaced it. */
const RENAMED_PREFIXED_KEYS: ReadonlyMap<string, string> = new Map(
  Object.entries(RENAMED_ENGINE_KEYS).map(([to, renamed]) => [
    `${ENGINE_KEY_PREFIX}${renamed.from}`,
    `${ENGINE_KEY_PREFIX}${to}`,
  ])
)

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * One refusal per override written under a key's former name, naming where it
 * is and the name that replaced it. The former name is no longer read, so the
 * override would change nothing. Read on the config as written by the decode's
 * cross-field checks: `sovrium validate`, a start and a build refuse it alike.
 *
 * @param config - The config as written
 * @returns One refusal per occurrence, in declaration order
 */
export const collectRenamedEngineKeyRefusals = (config: unknown): readonly string[] => {
  const languages = isRecord(config) ? config['languages'] : undefined
  const translations = isRecord(languages) ? languages['translations'] : undefined
  if (!isRecord(translations)) return []
  return Object.entries(translations).flatMap(([code, dictionary]) =>
    isRecord(dictionary)
      ? Object.keys(dictionary).flatMap((key) => {
          const renamed = RENAMED_PREFIXED_KEYS.get(key)
          return renamed === undefined
            ? []
            : [
                `${languagePath(code)}['${key}'] overrides engine interface text under the key's former name, which is no longer read: it is now '${renamed}'. Rename the key.`,
              ]
        })
      : []
  )
}

/** The language a form's words fall back to: the fallback, else the default, else English. */
const formWordsFallbackOf = (languages: Languages, code: string): string =>
  [languages.fallback, languages.default].find(
    (candidate): candidate is string =>
      candidate !== undefined &&
      candidate !== code &&
      shipsFormWords(formWordTagOf(candidate, languages))
  ) ?? 'en'

/** A declared language's label, or English's own name for English. */
const labelOf = (languages: Languages, code: string): string =>
  languages.supported.find((entry) => entry.code === code)?.label ??
  (code === 'en' ? 'English' : code)

/**
 * The `form-words-fallback` notices of an app with a form: one per declared
 * language the engine does not ship a form's words in, naming the language the
 * words fall back to and how many of them the app has not written there.
 *
 * @param languages - The config's `languages` block
 * @param hasForm - Whether the app declares a form
 * @returns One notice per such language, or none
 */
export const collectFormWordsFallbackNotices = (
  languages: Languages | undefined,
  hasForm: boolean
): readonly string[] => {
  if (languages === undefined || !hasForm) return []
  return languages.supported.flatMap(({ code, label }) => {
    // A language is read by its declared locale: `zh` declared `zh-TW` ships no words.
    if (shipsFormWords(formWordTagOf(code, languages))) return []
    const written = languages.translations?.[code] ?? {}
    const count = FORM_WORD_KEYS.filter(
      (key) => written[`${ENGINE_KEY_PREFIX}${key}`] === undefined
    ).length
    if (count === 0) return []
    const fallback = formWordsFallbackOf(languages, code)
    return [
      `${FORM_WORDS_FALLBACK_TOKEN}: forms served in ${label} (${code}) show ${count} built-in words in ${labelOf(languages, fallback)} (${formWordLanguageOf(fallback) ?? fallback}); add ${ENGINE_KEY_PREFIX}<key> entries under ${languagePath(code)} to word them`,
    ]
  })
}

/**
 * Every engine-key notice for a config: bare legacy spellings, overrides of
 * retired keys, then the languages a form's words fall back from. An override
 * under a key's former name is refused instead ({@link collectRenamedEngineKeyRefusals}).
 *
 * @param languages - The config's `languages` block
 * @param forms - The config's forms, if any
 * @returns The notices, in that order
 */
export const collectEngineKeyNotices = (
  languages: Languages | undefined,
  forms?: readonly unknown[]
): readonly string[] => [
  ...collectUnprefixedEngineKeyNotices(languages),
  ...collectRetiredEngineKeyNotices(languages),
  ...collectFormWordsFallbackNotices(languages, (forms ?? []).length > 0),
]
