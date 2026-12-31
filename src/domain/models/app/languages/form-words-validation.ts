/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { FORM_WORD_KEYS } from './form-words'
import { DEFAULT_INTERPRETER_LANG, INTERPRETER_UI_STRINGS } from './interpreter-ui-strings'

/**
 * The contract every shipped language's form words meet, read by each
 * language's own test:
 *
 * - every form word is there, and nothing else;
 * - each names exactly the placeholders of its English sentence;
 * - none is left in English, except a word the allow-list below names as the
 *   real word of that language;
 * - none is empty, padded with spaces, or holds markup;
 * - in a language whose plural forms for the counts 0 to 100 go beyond « one »
 *   and « other », a count never runs into a noun (« 5 pliki » and « 2 plików »
 *   cannot both be right): the count ends its clause (« Liczba plików: 5 »).
 */

/** Placeholders that carry a count, whose noun would take a plural form. */
const COUNT_PLACEHOLDERS: readonly string[] = ['count', 'min', 'max']

/**
 * Form words legitimately written as in English, per language. Formats whose
 * every part is a placeholder or a unit symbol are allowed in every language.
 */
const SAME_AS_ENGLISH_EVERYWHERE: ReadonlySet<string> = new Set(['form.durationValue'])
const SAME_AS_ENGLISH: Readonly<Record<string, readonly string[]>> = {
  // « Format » is the word itself in each of these languages, and so is
  // « Region » in the Germanic ones, « Optional » in German, « Latitude » and
  // « Longitude » in Portuguese.
  ca: ['form.maskFormat'],
  da: ['form.maskFormat', 'form.addressRegion'],
  de: ['form.maskFormat', 'form.addressRegion', 'form.optional'],
  id: ['form.maskFormat'],
  ms: ['form.maskFormat'],
  nb: ['form.maskFormat', 'form.addressRegion'],
  pl: ['form.maskFormat'],
  pt: ['form.locationLatitude', 'form.locationLongitude'],
  ro: ['form.maskFormat'],
  sv: ['form.maskFormat', 'form.addressRegion'],
}

/** The `{name}` placeholders a text names, sorted. */
const placeholdersOf = (text: string): string =>
  [...text.matchAll(/\{(\w+)\}/g)]
    .map((match) => match[1] ?? '')
    .toSorted()
    .join()

/** Whether the language's cardinal plural forms for 0 to 100 go beyond « one » and « other ». */
export const hasSeveralPluralForms = (code: string): boolean => {
  const rules = new Intl.PluralRules(code)
  return Array.from({ length: 101 }, (_, count) => rules.select(count)).some(
    (category) => category !== 'one' && category !== 'other'
  )
}

/** A count placeholder followed by a word rather than the end of its clause. */
const countRunsIntoWord = (text: string): boolean =>
  COUNT_PLACEHOLDERS.some((name) => new RegExp(`\\{${name}\\}\\s*[\\p{L}\\p{M}]`, 'u').test(text))

/** The shape problems of one word: empty, padded, or holding markup. */
const shapeProblems = (key: string, word: string): readonly string[] => [
  ...(word.trim() === '' ? [`${key} is empty`] : []),
  ...(word !== word.trim() ? [`${key} has leading or trailing spaces`] : []),
  ...(/<[a-z/!]/i.test(word) ? [`${key} holds markup`] : []),
]

/** Whether the word reads as English, and whether the allow-list names it for its language. */
const englishProblems = (code: string, key: string, word: string): readonly string[] => {
  const english = INTERPRETER_UI_STRINGS[key]?.[DEFAULT_INTERPRETER_LANG] ?? ''
  const listed = (SAME_AS_ENGLISH[code] ?? []).includes(key)
  const allowed = SAME_AS_ENGLISH_EVERYWHERE.has(key) || listed
  return [
    ...(word === english && !allowed ? [`${key} is left in English`] : []),
    ...(listed && word !== english ? [`${key} is allowed to read as English but does not`] : []),
  ]
}

/** The problems of one word, as readable sentences. */
const wordProblems = (
  code: string,
  key: string,
  word: string,
  plural: boolean
): readonly string[] => {
  const english = INTERPRETER_UI_STRINGS[key]?.[DEFAULT_INTERPRETER_LANG] ?? ''
  return [
    ...shapeProblems(key, word),
    ...(placeholdersOf(word) !== placeholdersOf(english)
      ? [`${key} names {${placeholdersOf(word)}}, English names {${placeholdersOf(english)}}`]
      : []),
    ...englishProblems(code, key, word),
    ...(plural && countRunsIntoWord(word) ? [`${key} runs a count into a word: ${word}`] : []),
  ]
}

/**
 * Every problem with one language's form words, or none.
 *
 * @param code - The language's ISO 639-1 code
 * @param words - Its form words, by key
 * @returns The problems, one sentence each
 */
export const formWordProblems = (
  code: string,
  words: Readonly<Record<string, string>>
): readonly string[] => {
  const known = new Set(FORM_WORD_KEYS)
  const plural = hasSeveralPluralForms(code)
  return [
    ...FORM_WORD_KEYS.filter((key) => words[key] === undefined).map((key) => `${key} is missing`),
    ...Object.keys(words)
      .filter((key) => !known.has(key))
      .map((key) => `${key} is not a form word`),
    ...Object.entries(words).flatMap(([key, word]) =>
      known.has(key) ? wordProblems(code, key, word, plural) : []
    ),
  ]
}
