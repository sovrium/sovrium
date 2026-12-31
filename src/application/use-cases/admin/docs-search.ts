/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * SEARCHING THE MANUAL: a person's request, read word by word.
 *
 * The reader is an AI, down to a small local model, that passes the person's
 * own words and opens the first address it gets. So the search answers a
 * REQUEST, not a phrase, and its first hit is the one that matters.
 *
 * ─── HOW A REQUEST IS READ ─────────────────────────────────────────────────
 *
 * The request is cut by the engine's one tokenizer (`searchWords`). Its small
 * words (`a`, `when`, `my`) are dropped, and every other word is folded to its
 * word form (`wordForm`: `invoices` meets `invoice`). A word the manual never
 * uses, one edit from a word it does, is read as that word, and the answer
 * says so (`didYouMean`); a quoted phrase is matched as typed, never corrected.
 * A page found through such a guess must be about every other word too.
 *
 * ─── HOW AN ARTICLE IS RANKED ──────────────────────────────────────────────
 *
 * Each word weighs what it says: a word few articles use (`invoice`) weighs
 * more than one most of them use (`page`), and a word found in a title,
 * keywords or a use case's request line counts more than one found in the
 * body. An article is offered only when it COVERS most of that weight with
 * what it is ABOUT: a reference page covers a request with its title,
 * keywords and description, never with words its body mentions in passing,
 * and a use case carries part of it outside its body. Sharing one word with a
 * page is not answering the request, and a request nothing covers is
 * answered with nothing. A use case outranks the reference
 * articles a plain request also matches, and the request found whole in a
 * page outranks everything but the article the caller resolved an exact
 * option name to. Ties break on the address, so the order is a pure function
 * of the manual and the request.
 *
 * An identifier typed alone (`SOVRIUM_PREVIEW_TOKEN`, `llms.full`,
 * `allowDestructive`) is matched as written, whole, before any word rule.
 */

import {
  foundIn,
  indexCorpus,
  readRequest,
  requestedWeight,
  termWeight,
} from '@/application/use-cases/admin/docs-search-index'
import { extractMatchExcerpt } from '@/domain/models/app/pages/content-dir-excerpt'
import type {
  Corpus,
  FieldName,
  IndexedArticle,
  ReadRequest,
  RequestTerm,
  SearchableArticle,
} from '@/application/use-cases/admin/docs-search-index'

export type { SearchableArticle } from '@/application/use-cases/admin/docs-search-index'

/** One hit, in the order the command prints them. */
export interface DocsSearchHit {
  readonly address: string
  readonly title: string
  /** A line of context around the match, the match itself flagged. */
  readonly excerpt: string
  /** Whether the query hit the address, title or keywords rather than the body. */
  readonly inHeading: boolean
}

/** What a search answers: the hits, and the request as corrected when a word was. */
export interface DocsSearchAnswer {
  readonly hits: readonly DocsSearchHit[]
  /** The request with each misspelled word read as the manual word, when one was. */
  readonly didYouMean?: string
}

/** What the caller resolved the request to, before any word is read. */
export interface DocsSearchOptions {
  /** The article documenting the option the request names exactly, listed first. */
  readonly owner?: string | undefined
}

/** How many hits are worth printing: a model reads the first, rarely the eighth. */
export const DOCS_SEARCH_RESULT_CAP = 8

/** The most bytes an answer prints, in Markdown and in JSON: a small model's budget. */
export const DOCS_SEARCH_ANSWER_BYTES = 4096

/** How much a word found in each part of an article counts. */
const FIELD_WEIGHTS: Readonly<Record<FieldName, number>> = {
  title: 5,
  keywords: 4,
  request: 4,
  description: 2,
  body: 1,
}

/**
 * How much of a word's weight a reference article's body covers: none. A word
 * only its body uses is mentioned in passing, and a page that merely mentions
 * `video` and `call` is not about a video call: the body ranks the page, but
 * what COVERS the request is what the page is about (its title, keywords and
 * description). A use case's body is one short page about one request, so
 * every word of it counts whole.
 */
const PASSING_MENTION_SHARE = 0

/**
 * The share of the coverage floor a use case must carry in what it is about:
 * a use case found only through its body is a page about something else that
 * happens to use the request's words.
 */
const ABOUT_SHARE = 0.5

/** How much more a use case counts than a reference article for a plain request. */
const USE_CASE_WEIGHT = 1.5

/**
 * The share of a request's weight an article must carry to be offered: half
 * for a reference article, less for a use case, whose page answers one
 * request and is found by fewer of the words a person might use for it.
 */
const COVERAGE_FLOOR = { reference: 0.5, useCase: 0.4 } as const

/** What the request found whole in a page adds, in units of the request's weight. */
const WHOLE_REQUEST_BONUS = 4

/** An identifier typed alone: a dot, an underscore, a bracket, or a camelCase hump. */
const IDENTIFIER = /^(?=[\w.[\]:-]*(?:[._[\]]|[a-z][A-Z]))[A-Za-z][\w.[\]:-]*$/

/** The body word to centre an excerpt on: the heaviest request word the body uses. */
const excerptNeedle = (corpus: Corpus, entry: IndexedArticle, terms: readonly RequestTerm[]) => {
  const form = terms
    .filter(
      (term) =>
        term.kind === 'word' && entry.fields[0]?.words.some((w) => corpus.formOf(w) === term.form)
    )
    .toSorted((left, right) => termWeight(corpus, right) - termWeight(corpus, left))[0]
  if (form === undefined || form.kind !== 'word') return ''
  return (
    entry.plain
      .match(/[\p{L}\p{N}]+/gu)
      ?.find((w) => corpus.formOf(w.toLowerCase()) === form.form) ?? ''
  )
}

/** How much of a word's weight the part `at` of `entry` covers. */
const coverShare = (entry: IndexedArticle, at: FieldName): number =>
  at === 'body' && !entry.useCase ? PASSING_MENTION_SHARE : 1

/** A term, and the heaviest part of an article it is found in. */
type Found = readonly (readonly [RequestTerm, FieldName | undefined])[]

/**
 * Whether the found terms COVER the request: the article carries enough of its
 * weight, carries part of it in what it is about, and uses at least half its
 * words, so sharing one word with a page is not answering a request of three.
 */
const covers = (corpus: Corpus, entry: IndexedArticle, found: Found, total: number): boolean => {
  const at = found.flatMap(([term, part]) => (part === undefined ? [] : [[term, part] as const]))
  const share = (of: (part: FieldName) => number) =>
    at.reduce((sum, [term, part]) => sum + termWeight(corpus, term) * of(part), 0) / total
  const floor = COVERAGE_FLOOR[entry.useCase ? 'useCase' : 'reference']
  return (
    total > 0 &&
    share((part) => coverShare(entry, part)) >= floor &&
    share((part) => (part === 'body' ? 0 : 1)) >= floor * ABOUT_SHARE &&
    at.length * 2 >= found.length
  )
}

const isGuess = (term: RequestTerm): boolean => term.kind === 'word' && term.corrected === true

/**
 * Whether a page found through a guessed word is about every other word of the
 * request too. A guess onto a common word weighs heavily wherever it lands, so
 * "feed the goat" read as "feed the goal" must not reach a page about goals
 * that mentions feeding in passing: each typed word must be in what the page
 * is about (its title, keywords, description or a use case's request line).
 */
const aboutTheRestOfAGuess = (found: Found): boolean =>
  !found.some(([term, at]) => isGuess(term) && at !== undefined) ||
  found.every(([term, at]) => isGuess(term) || (at !== undefined && at !== 'body'))

/** One article scored against the request, or nothing when it does not cover it. */
const scoreArticle = (
  corpus: Corpus,
  entry: IndexedArticle,
  request: ReadRequest,
  total: number
):
  | { readonly entry: IndexedArticle; readonly score: number; readonly inHeading: boolean }
  | undefined => {
  const found = request.terms.map((term) => [term, foundIn(entry, term)] as const)
  const whole = request.whole.length > 1 ? ` ${request.whole.join(' ')} ` : undefined
  const wholeFound = whole !== undefined && entry.fields.some((f) => f.text.includes(whole))
  // A page that writes the request whole covers it, wherever it writes it.
  if (!wholeFound && !covers(corpus, entry, found, total)) return undefined
  if (!aboutTheRestOfAGuess(found)) return undefined
  const weighed = found.reduce(
    (sum, [term, at]) =>
      sum + (at === undefined ? 0 : termWeight(corpus, term) * FIELD_WEIGHTS[at]),
    0
  )
  return {
    entry,
    score:
      weighed * (entry.useCase ? USE_CASE_WEIGHT : 1) +
      (wholeFound ? total * WHOLE_REQUEST_BONUS : 0),
    inHeading: found.some(([, at]) => at !== undefined && at !== 'body'),
  }
}

const hitOf = (entry: IndexedArticle, needle: string, inHeading: boolean): DocsSearchHit => ({
  address: entry.article.address,
  title: entry.article.title,
  excerpt: extractMatchExcerpt(entry.plain, needle).excerpt,
  inHeading,
})

/** Whether `text` names `identifier` whole, not as a piece of a longer name. */
const namesIdentifier = (text: string, identifier: string): boolean => {
  const lower = text.toLowerCase()
  const at = lower.indexOf(identifier.toLowerCase())
  return (
    at >= 0 &&
    !/[\w]/.test(lower[at - 1] ?? '') &&
    !/[\w]/.test(lower[at + identifier.length] ?? '')
  )
}

/** The articles naming an identifier typed alone, heading hits first. */
const identifierHits = (corpus: Corpus, identifier: string): readonly DocsSearchHit[] =>
  corpus.articles
    .flatMap((entry) => {
      const { article } = entry
      const heading = [article.address, article.title, article.description, ...article.keywords]
      const inHeading = heading.some((text) => namesIdentifier(text, identifier))
      if (!inHeading && !namesIdentifier(entry.plain, identifier)) return []
      return [hitOf(entry, identifier, inHeading)]
    })
    .toSorted(
      (left, right) =>
        Number(right.inHeading) - Number(left.inHeading) ||
        left.address.localeCompare(right.address)
    )

/** The articles covering a request in words, best first. */
const requestHits = (corpus: Corpus, request: ReadRequest): readonly DocsSearchHit[] => {
  const total = request.terms.reduce((sum, term) => sum + requestedWeight(corpus, term), 0)
  return corpus.articles
    .flatMap((entry) => scoreArticle(corpus, entry, request, total) ?? [])
    .toSorted(
      (left, right) =>
        right.score - left.score ||
        left.entry.article.address.localeCompare(right.entry.article.address)
    )
    .map(({ entry, inHeading }) =>
      hitOf(entry, excerptNeedle(corpus, entry, request.terms), inHeading)
    )
}

/** `hits` with the owner's article first, added when the words did not reach it. */
const ownerFirst = (
  corpus: Corpus,
  hits: readonly DocsSearchHit[],
  owner: string | undefined
): readonly DocsSearchHit[] => {
  const entry = corpus.articles.find((candidate) => candidate.article.address === owner)
  if (entry === undefined) return hits
  const own = hits.find((hit) => hit.address === owner) ?? hitOf(entry, '', true)
  return [own, ...hits.filter((hit) => hit.address !== owner)]
}

/**
 * The articles answering `query`, best first, and the request as corrected.
 *
 * @returns At most {@link DOCS_SEARCH_RESULT_CAP} hits; an empty query, or one
 *   nothing covers, has none, which the caller reports as a refusal.
 */
export const searchDocs = (
  articles: readonly SearchableArticle[],
  query: string,
  options: DocsSearchOptions = {}
): DocsSearchAnswer => {
  const trimmed = query.trim()
  if (trimmed.length === 0) return { hits: [] }
  const corpus = indexCorpus(articles)
  if (IDENTIFIER.test(trimmed)) {
    const named = ownerFirst(corpus, identifierHits(corpus, trimmed), options.owner)
    return { hits: named.slice(0, DOCS_SEARCH_RESULT_CAP) }
  }
  const request = readRequest(corpus, trimmed)
  const hits = ownerFirst(corpus, requestHits(corpus, request), options.owner)
  return {
    hits: hits.slice(0, DOCS_SEARCH_RESULT_CAP),
    ...(request.didYouMean === undefined || hits.length === 0
      ? {}
      : { didYouMean: request.didYouMean }),
  }
}

/** The hits as the markdown the command prints. */
export const renderSearchResults = (query: string, answer: DocsSearchAnswer): string =>
  [
    ...(answer.didYouMean === undefined ? [] : [`Did you mean "${answer.didYouMean}"?`, '']),
    `# Search — \`${query}\``,
    '',
    `> ${answer.hits.length} match(es). Read one with \`sovrium docs <address>\`.`,
    ...answer.hits.flatMap((hit) => ['', `## ${hit.title} — \`${hit.address}\``, '', hit.excerpt]),
    '',
  ].join('\n')

/** The hits as the JSON the command prints. */
const renderSearchJson = (query: string, answer: DocsSearchAnswer): string =>
  `${JSON.stringify({ query, ...answer }, null, 2)}\n`

/**
 * The answer in `format`, within {@link DOCS_SEARCH_ANSWER_BYTES}: the last
 * hits are dropped until it fits, never the first, never part of an address.
 */
export const renderSearchAnswer = (
  query: string,
  answer: DocsSearchAnswer,
  format: 'markdown' | 'json'
): string => {
  const render = format === 'json' ? renderSearchJson : renderSearchResults
  const fits = (count: number): string | undefined => {
    const text = render(query, { ...answer, hits: answer.hits.slice(0, count) })
    return count <= 1 || Buffer.byteLength(text, 'utf8') <= DOCS_SEARCH_ANSWER_BYTES
      ? text
      : fits(count - 1)
  }
  return fits(answer.hits.length) ?? render(query, answer)
}
