/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SEARCH_STOPWORDS } from './search-tokens'

/**
 * English word forms and the small words of a request, for a search that reads
 * a person's sentence rather than a keyword.
 *
 * ## One form per word, by rule
 *
 * {@link wordForm} folds the common English endings onto one form, so
 * `invoices`, `invoiced` and `invoice` meet, and `booking`, `bookings` and
 * `book`. It is a suffix rule, not a dictionary: no download, no table to keep
 * in step, and the same answer on every run. Its output is a matching key, not
 * a word (`invoice` folds to `invoic`): both sides of a comparison go through
 * it, so only agreement matters.
 *
 * Deliberately NOT folded: `-er` (`order`, `user`, `folder` are not verbs plus
 * an agent ending) and `-ation`. A miss there costs one synonym in a page's
 * keywords; a wrong fold joins words that mean different things everywhere.
 */

/** The shortest key a fold may leave: `uses` stays `use`, never `u`. */
const MIN_FORM_LETTERS = 3

/**
 * The words of a request that carry no subject: the search stopwords plus the
 * pronouns and connectives a person speaks with (`my`, `when`, `each`).
 */
export const REQUEST_SMALL_WORDS: ReadonlySet<string> = new Set([
  ...SEARCH_STOPWORDS,
  'i',
  'me',
  'my',
  'we',
  'us',
  'our',
  'you',
  'your',
  'they',
  'them',
  'their',
  'he',
  'she',
  'his',
  'her',
  'it',
  'its',
  'this',
  'that',
  'these',
  'those',
  'so',
  'as',
  'than',
  'then',
  'there',
  'here',
  'when',
  'what',
  'which',
  'who',
  'whom',
  'whose',
  'how',
  'where',
  'why',
  'each',
  'every',
  'all',
  'any',
  'some',
  'not',
  'no',
  'from',
  'into',
  'want',
  'need',
  'please',
  'shall',
  'must',
])

/** Whether `word` ends in a doubled consonant a fold left behind (`plann`, `shipp`). */
const doubledConsonant = (word: string): boolean => {
  const last = word.at(-1) ?? ''
  return word.at(-2) === last && /[b-df-hj-km-np-rtv-z]/.test(last) && !/[lsz]/.test(last)
}

/** `stem` with a doubled final consonant undone. */
const undouble = (stem: string): string => (doubledConsonant(stem) ? stem.slice(0, -1) : stem)

/** One suffix rule: the ending, and what the remaining stem becomes. */
type SuffixRule = readonly [string, (stem: string) => string]

/** The plural endings, folded first: `bookings` becomes `booking`, then `book`. */
const PLURALS: readonly SuffixRule[] = [
  ['ies', (stem) => `${stem}y`],
  ['sses', (stem) => `${stem}ss`],
  ['es', (stem) => (/(?:s|x|z|ch|sh)$/.test(stem) ? stem : `${stem}e`)],
  ['s', (stem) => (/[siu]$/.test(stem) ? `${stem}s` : stem)],
]

/** The verb and adverb endings, folded after the plural. */
const DERIVATIONS: readonly SuffixRule[] = [
  ['ied', (stem) => `${stem}y`],
  ['ingly', undouble],
  ['edly', undouble],
  ['ing', undouble],
  ['ed', undouble],
  // `apply`, `reply`, `supply` end in `ly` without being adverbs.
  ['ly', (stem) => (stem.endsWith('p') ? `${stem}ly` : stem)],
]

/** `word` with the first ending of `rules` it carries folded, when the stem stays long enough. */
const foldEnding = (word: string, rules: readonly SuffixRule[]): string => {
  const rule = rules.find(
    ([ending]) => word.endsWith(ending) && word.length - ending.length >= MIN_FORM_LETTERS
  )
  if (rule === undefined) return word
  const [ending, rebuild] = rule
  const folded = rebuild(word.slice(0, -ending.length))
  return folded.length >= MIN_FORM_LETTERS ? folded : word
}

/** `word` without a final silent `e`, so `invoice` and `invoic(ed)` meet. */
const dropFinalE = (word: string): string =>
  word.length > MIN_FORM_LETTERS && word.endsWith('e') && !word.endsWith('ee')
    ? word.slice(0, -1)
    : word

/**
 * The irregular forms of common English verbs and nouns, read as their base:
 * no ending rule reaches `paid` from `pay` or `people` from `person`.
 */
const IRREGULAR_FORMS: ReadonlyMap<string, string> = new Map([
  ['paid', 'pay'],
  ['bought', 'buy'],
  ['sold', 'sell'],
  ['sent', 'send'],
  ['made', 'make'],
  ['wrote', 'write'],
  ['written', 'write'],
  ['chose', 'choose'],
  ['chosen', 'choose'],
  ['kept', 'keep'],
  ['seen', 'see'],
  ['saw', 'see'],
  ['built', 'build'],
  ['met', 'meet'],
  ['gave', 'give'],
  ['given', 'give'],
  ['took', 'take'],
  ['taken', 'take'],
  ['got', 'get'],
  ['gotten', 'get'],
  ['found', 'find'],
  ['told', 'tell'],
  ['brought', 'bring'],
  ['won', 'win'],
  ['lost', 'lose'],
  ['held', 'hold'],
  ['spent', 'spend'],
  ['led', 'lead'],
  ['ran', 'run'],
  ['began', 'begin'],
  ['begun', 'begin'],
  ['went', 'go'],
  ['gone', 'go'],
  ['came', 'come'],
  ['knew', 'know'],
  ['known', 'know'],
  ['shown', 'show'],
  ['drew', 'draw'],
  ['drawn', 'draw'],
  ['felt', 'feel'],
  ['hid', 'hide'],
  ['hidden', 'hide'],
  ['left', 'leave'],
  ['people', 'person'],
  ['children', 'child'],
  ['men', 'man'],
  ['women', 'woman'],
])

/**
 * British spellings read as American ones, so `colour` meets `color` and
 * `summarise` meets `summarize`: applied to the folded key, long words only
 * (`hour` and `this` keep theirs).
 */
const americanSpelling = (form: string): string =>
  form.length < 6 ? form : form.replace(/our$/, 'or').replace(/([iy])s$/, '$1z')

/**
 * The matching key of a lower-case word: `invoices`, `invoiced` and `invoice`
 * all give `invoic`; `planned` and `plans` give `plan`; `monthly` gives `month`;
 * `paid` gives `pay`'s; `colours` gives `color`'s. A word with a digit, or
 * shorter than four letters and not irregular, is its own key.
 */
export const wordForm = (word: string): string => {
  const base = IRREGULAR_FORMS.get(word) ?? word
  return base.length <= MIN_FORM_LETTERS || /\d/.test(base)
    ? base
    : americanSpelling(dropFinalE(foldEnding(foldEnding(base, PLURALS), DERIVATIONS)))
}
