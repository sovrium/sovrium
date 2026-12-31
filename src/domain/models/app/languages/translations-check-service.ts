/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sha256Hex, translationRuleBreaks } from './translation-rules-service'
import type { TranslationSettings } from './translation-settings'

/**
 * What `sovrium translations check` reports and what `sovrium translations
 * lock` records, from the `languages.translations` dictionaries alone. Pure:
 * it reads no file, sends nothing anywhere and writes nothing.
 */

/** The dictionaries of `languages.translations`, one per language code. */
export type TranslationDictionaries = Readonly<Record<string, Readonly<Record<string, string>>>>

/**
 * `translations.lock.json`: for each target language, each key holding a value
 * in both languages, the sha256 of the default-language text it was translated from.
 */
export interface TranslationsLock {
  readonly source: string
  readonly languages: Readonly<Record<string, Readonly<Record<string, string>>>>
}

/** What `check` reports for one target language. */
export interface LanguageTranslationFindings {
  readonly missing: readonly string[]
  readonly stale: readonly string[]
  readonly glossary: readonly {
    readonly key: string
    readonly term: string
    readonly expected: string
  }[]
  readonly excluded: readonly { readonly key: string; readonly term: string }[]
}

/** The whole report `check` prints, as `--json` prints it. */
export interface TranslationsReport {
  readonly source: string
  readonly languages: Readonly<Record<string, LanguageTranslationFindings>>
}

/** The inputs of a check or a lock. */
export interface TranslationsInput {
  /** The default language, which every other is translated from. */
  readonly source: string
  /** The target languages, in order. */
  readonly targets: readonly string[]
  readonly dictionaries: TranslationDictionaries | undefined
  readonly settings: TranslationSettings | undefined
}

const hasText = (value: string | undefined): value is string =>
  value !== undefined && value.trim() !== ''

/** The keys of the default language holding a text, in the dictionary's order. */
const sourceEntries = (input: TranslationsInput): readonly (readonly [string, string])[] =>
  Object.entries(input.dictionaries?.[input.source] ?? {}).filter(([, text]) => hasText(text))

/** What `check` finds in one target language. */
const findingsFor = (
  input: TranslationsInput,
  language: string,
  locked: Readonly<Record<string, string>>
): LanguageTranslationFindings => {
  const target = input.dictionaries?.[language] ?? {}
  const entries = sourceEntries(input)
  const translated = entries.flatMap(([key, source]) => {
    const value = target[key]
    return hasText(value) ? [{ key, source, value }] : []
  })
  const breaks = translated.flatMap(({ key, source, value }) =>
    translationRuleBreaks({ source, value, language, settings: input.settings }).map(
      (ruleBreak) => ({ key, ruleBreak })
    )
  )
  return {
    missing: entries.filter(([key]) => !hasText(target[key])).map(([key]) => key),
    stale: translated
      .filter(({ key, source }) => locked[key] !== undefined && locked[key] !== sha256Hex(source))
      .map(({ key }) => key),
    glossary: breaks.flatMap(({ key, ruleBreak }) =>
      ruleBreak.kind === 'glossary'
        ? [{ key, term: ruleBreak.term, expected: ruleBreak.expected }]
        : []
    ),
    excluded: breaks.flatMap(({ key, ruleBreak }) =>
      ruleBreak.kind === 'excluded' ? [{ key, term: ruleBreak.term }] : []
    ),
  }
}

/** The report of `check`: per target language, what is missing, stale or breaking a rule. */
export const checkTranslations = (
  input: TranslationsInput,
  lock: TranslationsLock | undefined
): TranslationsReport => ({
  source: input.source,
  languages: Object.fromEntries(
    input.targets.map((language) => [
      language,
      findingsFor(
        input,
        language,
        lock?.source === input.source ? (lock.languages[language] ?? {}) : {}
      ),
    ])
  ),
})

/** How many findings a report holds, every language and list counted. */
export const findingCount = (report: TranslationsReport): number =>
  Object.values(report.languages).reduce(
    (total, findings) =>
      total +
      findings.missing.length +
      findings.stale.length +
      findings.glossary.length +
      findings.excluded.length,
    0
  )

/**
 * The lock `lock` writes: each key holding a value in both the default and a
 * target language, with the sha256 of its default-language text. The target
 * languages are locked again; any other language the previous lock held stays.
 */
export const lockTranslations = (
  input: TranslationsInput,
  previous: TranslationsLock | undefined
): TranslationsLock => {
  const kept = previous?.source === input.source ? previous.languages : {}
  const locked = Object.fromEntries(
    input.targets.map((language) => {
      const target = input.dictionaries?.[language] ?? {}
      return [
        language,
        Object.fromEntries(
          sourceEntries(input)
            .filter(([key]) => hasText(target[key]))
            .map(([key, source]) => [key, sha256Hex(source)])
        ),
      ]
    })
  )
  return { source: input.source, languages: { ...kept, ...locked } }
}

/**
 * The lock a file holds, or `undefined` when it is not one: an object naming
 * its source language, and a text digest per key per language.
 */
export const parseTranslationsLock = (value: unknown): TranslationsLock | undefined => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const { source, languages } = value as { readonly source?: unknown; readonly languages?: unknown }
  if (typeof source !== 'string' || typeof languages !== 'object' || languages === null)
    return undefined
  const entries = Object.entries(languages as Readonly<Record<string, unknown>>)
  const valid = entries.every(
    ([, keys]) =>
      typeof keys === 'object' &&
      keys !== null &&
      Object.values(keys as Readonly<Record<string, unknown>>).every(
        (digest) => typeof digest === 'string'
      )
  )
  return valid
    ? {
        source,
        languages: languages as Readonly<Record<string, Readonly<Record<string, string>>>>,
      }
    : undefined
}
