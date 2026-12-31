/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One word of the business given way to another in a text a person reads.
 *
 * The word is found whole, for one and for several, and the new one takes its
 * number and its case: "Add a client" is "Add a customer". A small word before
 * it that depends on how the next one starts follows ("an invoice", "a bill").
 * A text of more than six words is a sentence, where the same word may be a
 * verb: it is left as it is and said to be. What the engine fills in, an
 * address and a key are never read as words. Pure.
 */

import { pluralOf, singularOf } from '@/domain/kernel/matching/business-name-match'

/** A name, for one and for several. */
export interface WordForms {
  readonly one: string
  readonly many: string
}

/** The word that goes, the one that comes, and the language both are said in (none declared: any). */
export interface WordChange {
  readonly from: WordForms
  readonly to: WordForms
  readonly language: string | undefined
}

/** A text after a change of word, and whether it still says the old one. */
export interface ChangedText {
  readonly text: string
  readonly isLeft: boolean
}

/** The longest text that is a label and not a sentence, in words. */
const LABEL_WORDS_MAX = 6

/** What is filled in, named by a key, or an address: never words. */
const NOT_WORDS = [
  String.raw`\{\{[\s\S]*?\}\}`,
  String.raw`\{[\w$.:-]+\}`,
  String.raw`\$[\w.:-]+`,
  String.raw`https?:\S+`,
  String.raw`\S+@\S+`,
  String.raw`(?<!\S)/\S+`,
].join('|')

/** The small words before a name whose spelling depends on its first letter. */
const LEADS = String.raw`(?<=^|[^\p{L}\p{N}])(?:an?|le|la|de)\s+|(?<=^|[^\p{L}\p{N}])[ld]['’]`

/** What says that a word the same for one and for several is said of one. */
const OF_ONE = /(?:^|\s)(?:an?|one|new|this|each|every|une?|ce|cette|nouvelle?|nouveau)\s+$/i

const escaped = (words: string): string =>
  words.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`).replace(/\s+/g, String.raw`\s+`)

const patternOf = ({ one, many }: WordForms): Readonly<RegExp> => {
  const forms = [one, many].toSorted((a, b) => b.length - a.length).map(escaped)
  return new RegExp(
    String.raw`(?<filled>${NOT_WORDS})|(?<lead>${LEADS})?(?<![\p{L}\p{N}_]|[\p{L}\p{N}]-)(?<word>${forms.join('|')})(?![\p{L}\p{N}_]|-[\p{L}\p{N}])`,
    'giu'
  )
}

const upperFirst = (word: string): string => `${word.charAt(0).toUpperCase()}${word.slice(1)}`

/** `word` in small letters, a word written all in capitals ("VAT") kept so. */
const lowered = (word: string): string =>
  word.replace(/\p{L}+/gu, (each) => (/^\p{Lu}\p{Ll}*$/u.test(each) ? each.toLowerCase() : each))

/** `word` written as `like` is: its capitals, its small letters, or its first capital. */
export const inCaseOf = (word: string, like: string): string => {
  const isLoud = like.length > 1 && like === like.toUpperCase() && like !== like.toLowerCase()
  if (isLoud) return word.toUpperCase()
  const first = like.charAt(0)
  return first === first.toLowerCase() ? lowered(word) : upperFirst(word)
}

const opensWithVowel = (word: string): boolean => /^[aeiouyàâäéèêëîïôöùûüœh]/i.test(word)

/** Whether an English word is said with a vowel first: "an hour", "a union". */
const takesAn = (word: string): boolean =>
  /^(?:hour|honest|honou?r|heir)/i.test(word) ||
  (/^[aeiou]/i.test(word) && !/^(?:uni(?!n)|us[ea]|eu|one\b|once\b|ut[ei])/i.test(word))

/** The small word before `word`, spelled for it; nothing when its gender would have to be known. */
const leadFor = (lead: string, word: string, language: string | undefined): string | undefined => {
  const said = lead.trim().toLowerCase()
  const isEnglish = said === 'a' || said === 'an'
  // A small word of another language only looks like one: "a" is "has" in French.
  if (language !== undefined && !language.toLowerCase().startsWith(isEnglish ? 'en' : 'fr'))
    return lead
  if (isEnglish) return `${lead.charAt(0)}${takesAn(word) ? 'n' : ''} `
  const isElided = /['’]$/.test(said)
  if (isElided === opensWithVowel(word)) return lead
  if (isElided) return said.startsWith('d') ? `${lead.charAt(0)}e ` : undefined
  return `${lead.charAt(0)}’`
}

const sameWord = (a: string, b: string): boolean =>
  a.replace(/\s+/g, ' ').toLowerCase() === b.toLowerCase()

/** The form of the new word that takes the place of `word`, said after `before`. */
const formFor = (word: string, before: string, { from, to }: WordChange): string => {
  const isOne = sameWord(from.one, from.many) ? OF_ONE.test(before) : sameWord(word, from.one)
  return inCaseOf(isOne ? to.one : to.many, word)
}

interface FoundWord {
  readonly at: number
  readonly length: number
  /** What takes its place; nothing when no spelling is sure. */
  readonly replaced: string | undefined
}

const foundWords = (text: string, change: WordChange): readonly FoundWord[] =>
  [...text.matchAll(patternOf(change.from))].flatMap((match) => {
    const { lead = '', word } = match.groups ?? {}
    if (word === undefined) return []
    const form = formFor(word, `${text.slice(0, match.index)}${lead}`, change)
    const spelled = lead === '' ? '' : leadFor(lead, form, change.language)
    return [
      {
        at: match.index,
        length: match[0].length,
        replaced: spelled === undefined ? undefined : `${spelled}${form}`,
      },
    ]
  })

const wordCount = (text: string): number =>
  text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length

/** `text` with the old word given way to the new one, or left whole when it is a sentence. */
export const changeWord = (text: string, change: WordChange): ChangedText => {
  const found = foundWords(text, change)
  if (found.length === 0) return { text, isLeft: false }
  if (wordCount(text) > LABEL_WORDS_MAX || found.some(({ replaced }) => replaced === undefined))
    return { text, isLeft: true }
  return {
    text: found.reduceRight(
      (current, { at, length, replaced = '' }) =>
        `${current.slice(0, at)}${replaced}${current.slice(at + length)}`,
      text
    ),
    isLeft: false,
  }
}

/** The forms of a name, one of which may be known already. */
export const formsOf = (name: string, known: Partial<WordForms> = {}): WordForms => ({
  one: known.one ?? singularOf(name),
  many: known.many ?? pluralOf(name),
})
