/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import type { TranslationSettings } from './translation-settings'

/**
 * The rules of `languages.translation` as they apply to one text and its
 * translation: which glossary entries and excluded terms the source uses, and
 * whether a translation keeps them. Read alike by the AI translation step of an
 * automation, which refuses to write a translation that breaks one, and by
 * `sovrium translations check`, which reports it.
 */

/** One glossary entry of `languages.translation.glossary`. */
export type TranslationGlossaryEntry = NonNullable<TranslationSettings['glossary']>[number]

/** A rule of `languages.translation` a translation breaks. */
export type TranslationRuleBreak =
  | { readonly kind: 'excluded'; readonly term: string }
  | { readonly kind: 'glossary'; readonly term: string; readonly expected: string }

/** The sha256 of `text`, as lowercase hexadecimal. */
export const sha256Hex = (text: string): string =>
  createHash('sha256').update(text, 'utf8').digest('hex')

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Whether `text` holds `term` as whole words, case ignored: "linen" is in
 * "Washed linen," and "Linen shirt", never in "linens" or "crinoline". A letter
 * or a digit on either side makes it part of another word, in any script.
 */
export const containsTerm = (text: string, term: string): boolean =>
  new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(term)}(?![\\p{L}\\p{N}])`, 'iu').test(text)

/** The glossary entries whose term `text` uses, in the glossary's order. */
export const glossaryEntriesIn = (
  text: string,
  glossary: readonly TranslationGlossaryEntry[] | undefined
): readonly TranslationGlossaryEntry[] =>
  (glossary ?? []).filter((entry) => containsTerm(text, entry.term))

/** The excluded terms `text` holds, exactly as written, in the list's order. */
export const excludedTermsIn = (
  text: string,
  exclude: readonly string[] | undefined
): readonly string[] => (exclude ?? []).filter((term) => text.includes(term))

/** The formality a translation into `language` takes, or `undefined` when none is set. */
export const formalityFor = (
  settings: TranslationSettings | undefined,
  language: string
): 'formal' | 'informal' | undefined => {
  const formality = settings?.formality
  return typeof formality === 'string' ? formality : formality?.[language]
}

/**
 * The rules a translation `value` of `source` into `language` breaks: each
 * excluded term the source holds that the translation does not keep exactly,
 * then each glossary term the source uses whose required translation into
 * `language` the translation does not use (whole words, case ignored). A
 * glossary entry with no translation for `language` asks nothing.
 */
export const translationRuleBreaks = (input: {
  readonly source: string
  readonly value: string
  readonly language: string
  readonly settings: TranslationSettings | undefined
}): readonly TranslationRuleBreak[] => {
  const { source, value, language, settings } = input
  const excluded = excludedTermsIn(source, settings?.exclude)
    .filter((term) => !value.includes(term))
    .map((term) => ({ kind: 'excluded', term }) as const)
  const glossary = glossaryEntriesIn(source, settings?.glossary).flatMap((entry) => {
    const expected = entry.translations[language]
    return expected === undefined || containsTerm(value, expected)
      ? []
      : [{ kind: 'glossary', term: entry.term, expected } as const]
  })
  return [...excluded, ...glossary]
}

/** The sentence a broken rule is reported with. */
export const ruleBreakReason = (ruleBreak: TranslationRuleBreak): string =>
  ruleBreak.kind === 'excluded'
    ? `excluded term changed: "${ruleBreak.term}"`
    : `glossary term not used: "${ruleBreak.term}" must be "${ruleBreak.expected}"`
