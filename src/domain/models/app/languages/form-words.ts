/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { FORM_WORDS_AF } from './form-words-af'
import { FORM_WORDS_AR } from './form-words-ar'
import { FORM_WORDS_BG } from './form-words-bg'
import { FORM_WORDS_BN } from './form-words-bn'
import { FORM_WORDS_CA } from './form-words-ca'
import { FORM_WORDS_CS } from './form-words-cs'
import { FORM_WORDS_DA } from './form-words-da'
import { FORM_WORDS_DE } from './form-words-de'
import { FORM_WORDS_EL } from './form-words-el'
import { FORM_WORDS_ES } from './form-words-es'
import { FORM_WORDS_ET } from './form-words-et'
import { FORM_WORDS_FA } from './form-words-fa'
import { FORM_WORDS_FI } from './form-words-fi'
import { FORM_WORDS_GA } from './form-words-ga'
import { FORM_WORDS_HE } from './form-words-he'
import { FORM_WORDS_HI } from './form-words-hi'
import { FORM_WORDS_HR } from './form-words-hr'
import { FORM_WORDS_HU } from './form-words-hu'
import { FORM_WORDS_ID } from './form-words-id'
import { FORM_WORDS_IS } from './form-words-is'
import { FORM_WORDS_IT } from './form-words-it'
import { FORM_WORDS_JA } from './form-words-ja'
import { FORM_WORDS_KO } from './form-words-ko'
import { FORM_WORDS_LT } from './form-words-lt'
import { FORM_WORDS_LV } from './form-words-lv'
import { FORM_WORDS_MS } from './form-words-ms'
import { FORM_WORDS_NB } from './form-words-nb'
import { FORM_WORDS_NL } from './form-words-nl'
import { FORM_WORDS_PL } from './form-words-pl'
import { FORM_WORDS_PT } from './form-words-pt'
import { FORM_WORDS_RO } from './form-words-ro'
import { FORM_WORDS_RU } from './form-words-ru'
import { FORM_WORDS_SK } from './form-words-sk'
import { FORM_WORDS_SL } from './form-words-sl'
import { FORM_WORDS_SR } from './form-words-sr'
import { FORM_WORDS_SV } from './form-words-sv'
import { FORM_WORDS_SW } from './form-words-sw'
import { FORM_WORDS_TH } from './form-words-th'
import { FORM_WORDS_TL } from './form-words-tl'
import { FORM_WORDS_TR } from './form-words-tr'
import { FORM_WORDS_UK } from './form-words-uk'
import { FORM_WORDS_UR } from './form-words-ur'
import { FORM_WORDS_VI } from './form-words-vi'
import { FORM_WORDS_ZH } from './form-words-zh'
import { INTERPRETER_UI_STRINGS } from './interpreter-ui-strings'

/**
 * A form's own words: every word a hosted form, a form placed on a page, its
 * closed page, its refusals and its mails draw. English and French live in
 * {@link INTERPRETER_UI_STRINGS} beside the rest of the engine's words; the
 * other languages ship these words only, one data file each
 * (`form-words-<code>.ts`), read on the server: a page carries the words of
 * its own language, never the whole table.
 */

/** The key prefixes of the form words, and the two keys outside them a form draws. */
const FORM_WORD_PREFIXES: readonly string[] = [
  'form.',
  'forms.',
  'datePicker.',
  'dateRangePicker.',
  'signaturePad.',
]
const FORM_WORD_SINGLE_KEYS: ReadonlySet<string> = new Set(['dialog.cancel', 'toast.dismiss'])

/**
 * Keys under a form prefix that ship in English and French only, like the rest
 * of the catalogue: the names a screen reader says of a calendar's month
 * buttons and of an edit form, and the letters of an empty date box. A word
 * joins the shipped languages once a review vouches for it in each; until then
 * a page in one of them reads English here.
 */
const NOT_FORM_WORD_KEYS: ReadonlySet<string> = new Set([
  'datePicker.previousMonth',
  'datePicker.nextMonth',
  'datePicker.dayLetters',
  'form.editNamed',
])

/** Whether `key` is one of a form's own words. */
export const isFormWordKey = (key: string): boolean =>
  !NOT_FORM_WORD_KEYS.has(key) &&
  (FORM_WORD_SINGLE_KEYS.has(key) || FORM_WORD_PREFIXES.some((prefix) => key.startsWith(prefix)))

/** Every form word, in catalogue order. */
export const FORM_WORD_KEYS: readonly string[] =
  Object.keys(INTERPRETER_UI_STRINGS).filter(isFormWordKey)

/**
 * The form words of each language shipped beside English and French, by ISO
 * 639-1 code: forty languages, each vouched for by a review.
 */
export const SHIPPED_FORM_WORDS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  af: FORM_WORDS_AF,
  ar: FORM_WORDS_AR,
  bg: FORM_WORDS_BG,
  bn: FORM_WORDS_BN,
  ca: FORM_WORDS_CA,
  cs: FORM_WORDS_CS,
  da: FORM_WORDS_DA,
  de: FORM_WORDS_DE,
  el: FORM_WORDS_EL,
  es: FORM_WORDS_ES,
  et: FORM_WORDS_ET,
  fa: FORM_WORDS_FA,
  fi: FORM_WORDS_FI,
  he: FORM_WORDS_HE,
  hi: FORM_WORDS_HI,
  hr: FORM_WORDS_HR,
  hu: FORM_WORDS_HU,
  id: FORM_WORDS_ID,
  it: FORM_WORDS_IT,
  ja: FORM_WORDS_JA,
  ko: FORM_WORDS_KO,
  lt: FORM_WORDS_LT,
  lv: FORM_WORDS_LV,
  ms: FORM_WORDS_MS,
  nb: FORM_WORDS_NB,
  nl: FORM_WORDS_NL,
  pl: FORM_WORDS_PL,
  pt: FORM_WORDS_PT,
  ro: FORM_WORDS_RO,
  ru: FORM_WORDS_RU,
  sk: FORM_WORDS_SK,
  sl: FORM_WORDS_SL,
  sr: FORM_WORDS_SR,
  sv: FORM_WORDS_SV,
  th: FORM_WORDS_TH,
  tr: FORM_WORDS_TR,
  uk: FORM_WORDS_UK,
  ur: FORM_WORDS_UR,
  vi: FORM_WORDS_VI,
  zh: FORM_WORDS_ZH,
}

/**
 * Languages whose form words are written, complete, but held: a native review
 * has not vouched for them (`reviewed: false`), so a page in one of them reads
 * its app's fallback language, as a language the engine does not ship does.
 * A review turns one on by moving it into {@link SHIPPED_FORM_WORDS}.
 */
export const HELD_FORM_WORDS: Readonly<
  Record<string, { readonly reviewed: false; readonly words: Readonly<Record<string, string>> }>
> = {
  ga: { reviewed: false, words: FORM_WORDS_GA },
  is: { reviewed: false, words: FORM_WORDS_IS },
  sw: { reviewed: false, words: FORM_WORDS_SW },
  tl: { reviewed: false, words: FORM_WORDS_TL },
}

/**
 * Codes a browser or an author may send for a language under another name:
 * the macrolanguage `no` reads Bokmål, `fil` reads Filipino (`tl`), and the
 * withdrawn `iw` and `in` read Hebrew and Indonesian.
 */
const FORM_WORD_CODE_ALIASES: Readonly<Record<string, string>> = {
  no: 'nb',
  fil: 'tl',
  iw: 'he',
  in: 'id',
}

/** The script a shipped language is written in, when it is not Latin. */
const USUAL_SCRIPTS: Readonly<Record<string, readonly string[]>> = {
  ar: ['arab'],
  bg: ['cyrl'],
  bn: ['beng'],
  el: ['grek'],
  fa: ['arab'],
  he: ['hebr'],
  hi: ['deva'],
  ja: ['jpan'],
  ko: ['kore', 'hang'],
  ru: ['cyrl'],
  sr: ['cyrl'],
  th: ['thai'],
  uk: ['cyrl'],
  ur: ['arab'],
  zh: ['hans'],
}

/** The regions whose Chinese is written in traditional characters. */
const TRADITIONAL_CHINESE_REGIONS: ReadonlySet<string> = new Set(['tw', 'hk', 'mo'])

/** True when a tag's script, or for Chinese its region, is not the one the shipped words are in. */
const writtenOtherwise = (code: string, subtags: readonly string[]): boolean => {
  const script = subtags.find((subtag) => /^[a-z]{4}$/.test(subtag))
  const usual = Object.hasOwn(USUAL_SCRIPTS, code) ? USUAL_SCRIPTS[code] : undefined
  if (script !== undefined) return !(usual ?? ['latn']).includes(script)
  return code === 'zh' && subtags.some((subtag) => TRADITIONAL_CHINESE_REGIONS.has(subtag))
}

/**
 * The language whose form words a tag reads, or nothing when no words are
 * right for its reader: its primary subtag, lower-cased, through the aliases
 * above (`nb-NO` and `no` read `nb`; `pt-PT` and `pt-BR` share `pt`), except
 * Nynorsk (`nn`) and a tag written in another script than the shipped words
 * (`sr-Latn`, `zh-Hant`, `ms-Arab`) or, for Chinese, in a region writing
 * traditional characters (`zh-TW`, `zh-HK`, `zh-MO`).
 */
export const formWordLanguageOf = (tag: string): string | undefined => {
  const [first = tag, ...subtags] = tag.toLowerCase().split('-')
  // Own keys only: a tag such as `constructor` names no alias.
  const code = Object.hasOwn(FORM_WORD_CODE_ALIASES, first) ? FORM_WORD_CODE_ALIASES[first]! : first
  if (code === 'nn' || writtenOtherwise(code, subtags)) return undefined
  return code
}

/**
 * The tag a page's language reads its form words by: the `locale` the app
 * declares for that language (matched by its code, or by the code a tag such
 * as `pt-PT` starts with), else the language as given.
 */
export const formWordTagOf = (
  lang: string,
  languages:
    | { readonly supported: ReadonlyArray<{ readonly code: string; readonly locale?: string }> }
    | undefined
): string => {
  const wanted = lang.toLowerCase()
  const primary = wanted.split('-')[0]
  const declared =
    languages?.supported.find((entry) => entry.code.toLowerCase() === wanted) ??
    languages?.supported.find((entry) => entry.code.toLowerCase() === primary)
  return declared?.locale ?? lang
}

/**
 * The shipped form word for `key` in the language `lang` reads (by its
 * declared locale when `languages` is given), if the engine ships one.
 */
export const shippedFormWord = (
  key: string,
  lang: string,
  languages?: Parameters<typeof formWordTagOf>[1]
): string | undefined => {
  const code = formWordLanguageOf(formWordTagOf(lang, languages))
  return code === undefined ? undefined : SHIPPED_FORM_WORDS[code]?.[key]
}

/** Whether the engine ships the form words in the language `tag` reads (English and French included). */
export const shipsFormWords = (tag: string): boolean => {
  const code = formWordLanguageOf(tag)
  if (code === undefined) return false
  return code === 'en' || code === 'fr' || SHIPPED_FORM_WORDS[code] !== undefined
}
