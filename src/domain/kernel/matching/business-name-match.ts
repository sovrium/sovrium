/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Names as a person says them: "Invoices", "invoice", "Due date", "due_date".
 *
 * A person (or the model speaking for them) names things in any letter case,
 * singular or plural, with spaces or underscores. Two names are the same name
 * when their normalised singular forms are equal, and a name that matches
 * nothing is answered with the nearest ones, within a tolerance that grows with
 * its length so a short word is never "corrected" into an unrelated one.
 *
 * English inflection only, by suffix rules: enough for the names a business
 * gives its records, and never a dictionary a binary has to carry. The few
 * words that are the same for one and for several are listed.
 */

import { editDistance } from '@/domain/kernel/config-parsing/key-suggestion'

/** Lower case, accents dropped, every run of separators one space. */
export const normalizeBusinessName = (name: string): string =>
  name
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

/** "addresses", "statuses", "boxes", "matches": the `es` is the plural's, not the word's. */
const SIBILANT_ES = /(?:ss|us|x|z|ch|sh)es$/

/** Words said the same for one and for several. */
const INVARIABLE: ReadonlySet<string> = new Set(['series', 'species', 'news'])

/** Whether a word is its own singular: it ends in no plural, or has none. */
const isSingular = (word: string): boolean =>
  INVARIABLE.has(word) || word.length <= 3 || !word.endsWith('s') || /(?:ss|us|is)$/.test(word)

/** The singular of one English word, by suffix. */
const singularWord = (word: string): string => {
  if (isSingular(word)) return word
  if (word.endsWith('ies')) return `${word.slice(0, -3)}y`
  return word.slice(0, SIBILANT_ES.test(word) ? -2 : -1)
}

/** The plural of one English word, by suffix. */
const pluralWord = (word: string): string => {
  if (INVARIABLE.has(word)) return word
  if (/[^aeiou]y$/.test(word)) return `${word.slice(0, -1)}ies`
  if (/(?:s|x|z|ch|sh)$/.test(word)) return `${word}es`
  return `${word}s`
}

/** Apply `inflect` to the last word of `phrase`, keeping the rest and its case. */
const inflectLastWord = (phrase: string, inflect: (word: string) => string): string => {
  const match = /^(.*?)(\p{L}+)$/u.exec(phrase.trim())
  if (match === null) return phrase.trim()
  const [, head = '', last = ''] = match
  const inflected = inflect(last.toLowerCase())
  const cased =
    last === last.toUpperCase() && last.length > 1
      ? inflected.toUpperCase()
      : last[0] === last[0]?.toUpperCase()
        ? `${inflected[0]?.toUpperCase() ?? ''}${inflected.slice(1)}`
        : inflected
  return `${head}${cased}`
}

/** "Invoices" → "Invoice"; "Enquiries" → "Enquiry". Already singular stays as it is. */
export const singularOf = (phrase: string): string => inflectLastWord(phrase, singularWord)

/** "Invoice" → "Invoices"; "Enquiry" → "Enquiries". Already plural stays as it is. */
export const pluralOf = (phrase: string): string =>
  inflectLastWord(phrase, (word) => pluralWord(singularWord(word)))

/** The form two names are compared in: normalised, then singular. */
const comparable = (name: string): string => singularOf(normalizeBusinessName(name))

/**
 * The singulars a name may be the plural of: the English one first, then the
 * word less its `s`, which is the singular of "Tâches" and of "Adresses".
 */
const singularsOf = (name: string): readonly string[] => {
  const said = normalizeBusinessName(name)
  const last = said.slice(said.lastIndexOf(' ') + 1)
  return isSingular(last) ? [singularOf(said)] : [singularOf(said), said.slice(0, -1)]
}

/** Whether two names a person would say mean the same thing. */
export const isSameBusinessName = (said: string, known: string): boolean => {
  const names = singularsOf(known)
  return singularsOf(said).some((name) => names.includes(name))
}

/**
 * The stored name of something new: "Due date" → `due_date`.
 *
 * `undefined` when the name holds no letter to start with, which the caller
 * refuses: a stored name must begin with a letter.
 */
export const storedNameOf = (name: string): string | undefined => {
  const stored = normalizeBusinessName(name).replaceAll(' ', '_')
  return /^[a-z][a-z0-9_]*$/.test(stored) ? stored : undefined
}

/** How far a known name may sit from what was said and still be offered. */
const toleranceFor = (said: string): number =>
  said.length <= 4 ? 1 : said.length <= 8 ? 2 : Math.ceil(said.length / 4)

/**
 * The known names nearest to `said`, nearest first, at most `limit`, each once.
 * Only names within the tolerance are offered: a wrong suggestion teaches the
 * reader to distrust the right ones.
 */
export const nearestBusinessNames = (
  said: string,
  known: readonly string[],
  limit = 5
): readonly string[] => {
  const target = comparable(said)
  const tolerance = toleranceFor(target)
  const scored = [...new Set(known)]
    .map((name) => ({ name, distance: editDistance(target, comparable(name)) }))
    .filter((candidate) => candidate.distance <= tolerance)
  return scored
    .toSorted((a, b) => a.distance - b.distance)
    .slice(0, limit)
    .map((candidate) => candidate.name)
}
