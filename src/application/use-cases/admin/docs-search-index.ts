/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * THE MANUAL, INDEXED FOR ONE SEARCH, AND THE REQUEST, READ AS WORDS.
 *
 * Every article is cut into its parts (title, keywords, a use case's request
 * line, description, body) by the engine's one tokenizer, each word folded to
 * its word form. The request is read the same way: its small words dropped, a
 * word the manual never uses read as the manual word one edit away, a quoted
 * phrase kept as typed. `docs-search.ts` ranks the articles from both.
 */

import { REQUEST_SMALL_WORDS, wordForm } from '@/domain/kernel/matching/word-forms'
import { stripMarkdownToPlainText } from '@/domain/models/app/pages/content-dir-excerpt'
import {
  oneEditNeighbours,
  TYPO_MAX_LETTERS,
  TYPO_MIN_LETTERS,
} from '@/domain/models/app/tables/typo-search-service'
import { parseWordSearchQuery, searchWords } from '@/domain/models/app/tables/word-search-service'

/** One article, flattened to what a search reads. */
export interface SearchableArticle {
  /** `app-schema/llms-txt`. */
  readonly address: string
  readonly title: string
  readonly description: string
  readonly keywords: readonly string[]
  readonly body: string
}

/** The part of an article a word is found in. */
export type FieldName = 'title' | 'keywords' | 'request' | 'description' | 'body'

/** The line of a use case that lists the person's requests, verbatim. */
const REQUEST_LINE = 'Use when the person asks:'

export interface IndexedField {
  readonly name: FieldName
  readonly words: readonly string[]
  /** The words joined by single spaces, padded, for phrase lookups. */
  readonly text: string
}

export interface IndexedArticle {
  readonly article: SearchableArticle
  readonly plain: string
  readonly useCase: boolean
  readonly fields: readonly IndexedField[]
  /** Each word form the article uses, and the heaviest part it is found in. */
  readonly forms: ReadonlyMap<string, FieldName>
}

export interface Corpus {
  readonly articles: readonly IndexedArticle[]
  /** How many articles use each word form. */
  readonly spread: ReadonlyMap<string, number>
  /** How many times the manual writes each word. */
  readonly uses: ReadonlyMap<string, number>
  readonly formOf: (word: string) => string
}

const field = (name: FieldName, text: string): IndexedField => {
  const words = searchWords(text)
  return { name, words, text: ` ${words.join(' ')} ` }
}

/** The parts of an article, lightest first, so the heaviest part a form is in wins. */
const fieldsOf = (article: SearchableArticle, plain: string): readonly IndexedField[] => {
  const request = article.body.split('\n').find((line) => line.startsWith(REQUEST_LINE))
  return [
    field('body', plain),
    field('description', article.description),
    field('request', request ?? ''),
    field('keywords', article.keywords.join(' ')),
    field('title', `${article.title} ${article.address.split('/').at(-1) ?? ''}`),
  ]
}

/** Every article indexed once per search, with the counts the weights read. */
export const indexCorpus = (articles: readonly SearchableArticle[]): Corpus => {
  const parsed = articles.map((article) => {
    const plain = stripMarkdownToPlainText(article.body)
    return { article, plain, fields: fieldsOf(article, plain) }
  })
  const uses = new Map(
    [
      ...Map.groupBy(
        parsed.flatMap((entry) => entry.fields.flatMap((f) => f.words)),
        (w) => w
      ),
    ].map(([word, all]) => [word, all.length] as const)
  )
  const forms = new Map([...uses.keys()].map((word) => [word, wordForm(word)] as const))
  const formOf = (word: string): string => forms.get(word) ?? wordForm(word)
  const indexed = parsed.map((entry): IndexedArticle => ({
    ...entry,
    useCase: entry.fields.some((f) => f.name === 'request' && f.words.length > 0),
    forms: new Map(entry.fields.flatMap((f) => f.words.map((w) => [formOf(w), f.name] as const))),
  }))
  const spread = new Map(
    [
      ...Map.groupBy(
        indexed.flatMap((entry) => [...entry.forms.keys()]),
        (form) => form
      ),
    ].map(([form, all]) => [form, all.length] as const)
  )
  return { articles: indexed, spread, uses, formOf }
}

/**
 * One word of a request as the search reads it, or one quoted phrase. A word
 * `corrected` was typed as a word no page uses and read as its nearest one.
 */
export type RequestTerm =
  | { readonly kind: 'word'; readonly form: string; readonly corrected?: true }
  | { readonly kind: 'phrase'; readonly words: readonly string[] }

const isCorrected = (term: RequestTerm): boolean => term.kind === 'word' && term.corrected === true

/** The manual word one edit from `word`, when `word` is one the manual never uses. */
const correctionOf = (corpus: Corpus, word: string): string | undefined => {
  const letters = [...word].length
  if (corpus.uses.has(word) || corpus.spread.has(corpus.formOf(word))) return undefined
  if (letters < TYPO_MIN_LETTERS || letters > TYPO_MAX_LETTERS) return undefined
  return oneEditNeighbours(word)
    .filter((neighbour) => neighbour !== word && corpus.uses.has(neighbour))
    .toSorted(
      (left, right) =>
        (corpus.uses.get(right) ?? 0) - (corpus.uses.get(left) ?? 0) || left.localeCompare(right)
    )[0]
}

/** A word that carries no subject: a small word of a sentence, or a lone letter (`'s`). */
const isSmallWord = (word: string): boolean => word.length < 2 || REQUEST_SMALL_WORDS.has(word)

/** The request with each corrected word replaced, quoted spans left as typed. */
const correctedRequest = (query: string, corrections: ReadonlyMap<string, string>): string =>
  query
    .split('"')
    .map((segment, index) =>
      index % 2 === 1
        ? segment
        : segment.replace(/[\p{L}\p{N}]+/gu, (word) => corrections.get(word.toLowerCase()) ?? word)
    )
    .join('"')
    .trim()

/** A request as the search reads it. */
export interface ReadRequest {
  readonly terms: readonly RequestTerm[]
  /** Every word of the request, small words included, for finding it whole. */
  readonly whole: readonly string[]
  readonly didYouMean?: string
}

/** What makes two terms the same: a word's form, whether typed or guessed, or the phrase. */
const keyOf = (term: RequestTerm): string => JSON.stringify(term.kind === 'word' ? term.form : term)

/** The request's terms, its corrections, and the words of the request read whole. */
export const readRequest = (corpus: Corpus, query: string): ReadRequest => {
  const parsed = parseWordSearchQuery(query)
  const corrections = new Map(
    parsed.flatMap((term) => {
      if (term.kind !== 'prefix' || isSmallWord(term.word)) return []
      const corrected = correctionOf(corpus, term.word)
      return corrected === undefined ? [] : [[term.word, corrected] as const]
    })
  )
  const terms = parsed.flatMap((term): readonly RequestTerm[] => {
    if (term.kind === 'phrase') return [term]
    if (isSmallWord(term.word)) return []
    const corrected = corrections.get(term.word)
    return corrected === undefined
      ? [{ kind: 'word', form: corpus.formOf(term.word) }]
      : [{ kind: 'word', form: corpus.formOf(corrected), corrected: true }]
  })
  // A form typed once and guessed once is a typed word: the typing wins.
  const unique = [
    ...new Map(
      terms.map((term) => {
        const typed = terms.find((other) => keyOf(other) === keyOf(term) && !isCorrected(other))
        return [keyOf(term), typed ?? term] as const
      })
    ).values(),
  ]
  return {
    terms: unique,
    whole: searchWords(query).map((word) => corrections.get(word) ?? word),
    ...(corrections.size === 0 ? {} : { didYouMean: correctedRequest(query, corrections) }),
  }
}

/** How much a word form weighs: the fewer articles use it, the more. */
const weightOf = (corpus: Corpus, form: string): number =>
  Math.log((corpus.articles.length + 1) / ((corpus.spread.get(form) ?? 0) + 0.5))

/** What a word no page uses weighs: the most a word can. */
const unusedWordWeight = (corpus: Corpus): number => Math.log((corpus.articles.length + 1) / 0.5)

export const termWeight = (corpus: Corpus, term: RequestTerm): number =>
  term.kind === 'word'
    ? weightOf(corpus, term.form)
    : term.words.reduce((sum, word) => sum + weightOf(corpus, corpus.formOf(word)), 0)

/**
 * How much of the request a term asks a page to cover. A corrected word asks
 * for the word AS TYPED, one no page uses, so a guess onto a common word never
 * makes the request easier to cover; found, it still counts its own weight.
 */
export const requestedWeight = (corpus: Corpus, term: RequestTerm): number =>
  isCorrected(term) ? unusedWordWeight(corpus) : termWeight(corpus, term)

/** The heaviest part of `entry` a term is found in. */
export const foundIn = (entry: IndexedArticle, term: RequestTerm): FieldName | undefined => {
  if (term.kind === 'word') return entry.forms.get(term.form)
  const phrase = ` ${term.words.join(' ')} `
  return entry.fields.toReversed().find((f) => f.text.includes(phrase))?.name
}
