/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { parseWordSearchQuery, searchWords } from './word-search-service'

/**
 * A search that tolerates one typo per word: the second try a search makes
 * when its exact answer holds no record.
 *
 * ## The rule
 *
 * The query is cut by the one tokenizer ({@link searchWords}). A query of more
 * than {@link TYPO_MAX_WORDS} words is never tried again. A bare word of
 * {@link TYPO_MIN_LETTERS} to {@link TYPO_MAX_LETTERS} letters matches a WHOLE
 * word of the searched text at most one edit away from it: one letter added,
 * removed or replaced, or two neighbouring letters swapped, never in its first
 * two letters. Any other word, and every word of a quoted phrase, matches as
 * the exact search matches it.
 *
 * ## Why the neighbours are listed
 *
 * The second try never reads rows to compare them: it asks the search index
 * the table already keeps for the exact words one edit away
 * ({@link oneEditNeighbours}), each one lookup in the index's sorted term
 * list. A request looks up at most {@link TYPO_NEIGHBOUR_BUDGET} of them
 * ({@link budgetTypoTerms}), decided by the query alone, never by the data.
 */

/** A query of more words than this is never tried again. */
export const TYPO_MAX_WORDS = 4

/** The shortest word a second try corrects. */
export const TYPO_MIN_LETTERS = 4

/** The longest word a second try corrects. */
export const TYPO_MAX_LETTERS = 20

/** How many leading letters of a word must be right. */
export const TYPO_FIXED_LETTERS = 2

/** The most neighbour words one request looks up, across every table it searches. */
export const TYPO_NEIGHBOUR_BUDGET = 4000

/** The letters a changed or added position may hold. */
const ALPHABET = [...'abcdefghijklmnopqrstuvwxyz0123456789']

/**
 * The internal filter operator a second try's word lookup travels as, from the
 * records route to the SQL WHERE builder, beside the word search's own. Not in
 * the records API's public filter vocabulary: only `?q=` produces it.
 */
export const TYPO_SEARCH_OPERATOR = 'matchesWordWithinOneEdit'

/** One term of a query, as a second try matches it. */
export type TypoQueryTerm =
  /** A bare word: corrected when `tolerant`, else matched as the exact search does. */
  | { readonly kind: 'word'; readonly word: string; readonly tolerant: boolean }
  /** A quoted phrase: never corrected. */
  | { readonly kind: 'phrase'; readonly words: readonly string[] }

/** Whether a bare word is long enough, and short enough, to correct. */
const correctable = (word: string): boolean => {
  const letters = [...word].length
  return letters >= TYPO_MIN_LETTERS && letters <= TYPO_MAX_LETTERS
}

/**
 * The terms of `query` for a second try, or `undefined` when there is none to
 * make: no word, more than {@link TYPO_MAX_WORDS} words, or no bare word of
 * {@link TYPO_MIN_LETTERS} to {@link TYPO_MAX_LETTERS} letters (the second try
 * would only repeat the first).
 */
export const typoQueryTerms = (query: string): readonly TypoQueryTerm[] | undefined => {
  const words = searchWords(query)
  if (words.length === 0 || words.length > TYPO_MAX_WORDS) return undefined
  const terms = parseWordSearchQuery(query).map((term): TypoQueryTerm =>
    term.kind === 'prefix'
      ? { kind: 'word', word: term.word, tolerant: correctable(term.word) }
      : { kind: 'phrase', words: term.words }
  )
  return terms.some((term) => term.kind === 'word' && term.tolerant) ? terms : undefined
}

/**
 * Every word at most one edit away from `word` that keeps its first
 * {@link TYPO_FIXED_LETTERS} letters, the word itself included: each letter
 * after them removed, replaced by a letter or digit, a letter or digit added,
 * and each neighbouring pair after them swapped. Counted by code point.
 */
export const oneEditNeighbours = (word: string): readonly string[] => {
  const letters = [...word]
  const fixed = letters.slice(0, TYPO_FIXED_LETTERS).join('')
  const rest = letters.slice(TYPO_FIXED_LETTERS)
  const at = (parts: readonly string[]): string => fixed + parts.join('')
  const positions = rest.map((_, index) => index)
  const removed = positions.map((i) => at(rest.toSpliced(i, 1)))
  const replaced = positions.flatMap((i) => ALPHABET.map((c) => at(rest.toSpliced(i, 1, c))))
  const added = [...positions, rest.length].flatMap((i) =>
    ALPHABET.map((c) => at(rest.toSpliced(i, 0, c)))
  )
  const swapped = positions
    .slice(0, -1)
    .map((i) => at(rest.toSpliced(i, 2, rest[i + 1]!, rest[i]!)))
  return [...new Set([word, ...removed, ...replaced, ...added, ...swapped])]
}

/**
 * `terms` within a budget of `budget` neighbour lookups: tolerant words in
 * query order keep their correction while their neighbours fit; the word that
 * would pass the budget, and every tolerant word after it, is matched exactly.
 * Returns the budgeted terms and the lookups they spend.
 */
export const budgetTypoTerms = (
  terms: readonly TypoQueryTerm[],
  budget: number
): { readonly terms: readonly TypoQueryTerm[]; readonly spent: number } =>
  terms.reduce<{
    readonly terms: readonly TypoQueryTerm[]
    readonly spent: number
    readonly over: boolean
  }>(
    (state, term) => {
      if (term.kind !== 'word' || !term.tolerant) return { ...state, terms: [...state.terms, term] }
      const cost = oneEditNeighbours(term.word).length
      if (state.over || state.spent + cost > budget) {
        return { ...state, over: true, terms: [...state.terms, { ...term, tolerant: false }] }
      }
      return { ...state, spent: state.spent + cost, terms: [...state.terms, term] }
    },
    { terms: [], spent: 0, over: false }
  )

/**
 * The budget each of `tables` searches is left with for `query`, in their
 * order: every table is counted as if it tried again, so a table's allowance
 * depends on the query and the request alone, never on another table's rows.
 */
export const typoBudgetsFor = (query: string, tables: number): readonly number[] => {
  const terms = typoQueryTerms(query) ?? []
  return Array.from({ length: tables }).reduce<{
    readonly left: number
    readonly budgets: readonly number[]
  }>(
    (state) => {
      const { spent } = budgetTypoTerms(terms, state.left)
      return { left: state.left - spent, budgets: [...state.budgets, state.left] }
    },
    { left: TYPO_NEIGHBOUR_BUDGET, budgets: [] }
  ).budgets
}

/**
 * Whether `text` answers `query` on a second try: every corrected word is a
 * whole word of the text, or one edit away from one; every other word and
 * phrase occurs in the text as the exact search finds it. `false` when the
 * query gets no second try.
 */
export const matchesWithinOneEdit = (text: string, query: string): boolean => {
  const found = typoQueryTerms(query)
  if (found === undefined) return false
  const { terms } = budgetTypoTerms(found, TYPO_NEIGHBOUR_BUDGET)
  const lower = text.toLowerCase()
  const textWords = new Set(searchWords(text))
  return terms.every((term) => {
    if (term.kind === 'phrase') return lower.includes(term.words.join(' '))
    if (!term.tolerant) return lower.includes(term.word)
    return oneEditNeighbours(term.word).some((neighbour) => textWords.has(neighbour))
  })
}

/** Where a second try asks for its words: the index the table already has. */
export type TypoSearchGate =
  /** The command search index over the table's text columns, exactly as it was built. */
  | {
      readonly kind: 'table'
      readonly columns: readonly string[]
      readonly mapColumns: readonly string[]
      readonly castColumns: readonly string[]
    }
  /** The word index of each searched `fullTextSearch` field. */
  | { readonly kind: 'fields'; readonly fields: readonly string[] }

/** What a second try's lookup leaf carries: one corrected word's neighbours. */
export interface TypoSearchValue {
  /** The exact words looked up: the word and its one-edit neighbours. */
  readonly neighbours: readonly string[]
  /** The app table, which names its SQLite full-text mirror. */
  readonly table: string
  /** The searched columns the reader may read: the only ones a row may match through. */
  readonly columns: readonly string[]
  readonly gate: TypoSearchGate
}

/** Whether an unknown filter-leaf value is a {@link TypoSearchValue}. */
export const isTypoSearchValue = (value: unknown): value is TypoSearchValue => {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Readonly<Record<string, unknown>>
  return (
    Array.isArray(candidate['neighbours']) &&
    typeof candidate['table'] === 'string' &&
    Array.isArray(candidate['columns']) &&
    typeof candidate['gate'] === 'object' &&
    candidate['gate'] !== null
  )
}
