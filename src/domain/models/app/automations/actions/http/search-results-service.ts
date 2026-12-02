/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The query an `http/search` step sends, and the results it answers.
 *
 * The query is the step's own input, so it is refused when it is empty,
 * longer than {@link MAX_SEARCH_QUERY_CHARACTERS} characters or holds a
 * control character, named by the bound or the code point and its position,
 * never quoted (a refusal reaches the run's error).
 *
 * The answer is the search service's, read as SearXNG's JSON: `results`, a
 * list of `{ title, url, content }`. Each result is rebuilt with three keys
 * and nothing else (a `__proto__` the service sends is a key of ITS object,
 * never copied), a result whose `url` is not `http` or `https` is dropped, a
 * title is cut at {@link MAX_RESULT_TITLE} characters and a snippet at
 * {@link MAX_RESULT_SNIPPET}, and control characters are dropped from both.
 * Pure.
 */

/** The longest query sent, in characters. */
export const MAX_SEARCH_QUERY_CHARACTERS = 400

/** The default number of results kept. */
export const DEFAULT_SEARCH_LIMIT = 5

/** The longest title kept, in characters. */
export const MAX_RESULT_TITLE = 300

/** The longest snippet kept, in characters. */
export const MAX_RESULT_SNIPPET = 1000

/** One result as the step answers it. */
export interface SearchResult {
  readonly title: string
  readonly url: string
  readonly snippet: string
}

/** What a reading gives: the value, or why it was refused. */
export type SearchReading<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string }

const isControl = (code: number): boolean => code < 0x20 || (code >= 0x7f && code <= 0x9f)

const codePointName = (code: number): string =>
  `U+${code.toString(16).toUpperCase().padStart(4, '0')}`

/**
 * Why `query` cannot be sent, or `undefined` when it can. Characters are
 * counted as code points, so an emoji is one.
 */
export const searchQueryRefusal = (query: string): string | undefined => {
  const characters = Array.from(query)
  if (characters.length === 0) {
    return `the query is empty; it must be 1 to ${String(MAX_SEARCH_QUERY_CHARACTERS)} characters`
  }
  if (characters.length > MAX_SEARCH_QUERY_CHARACTERS) {
    return `the query is ${String(characters.length)} characters, more than ${String(MAX_SEARCH_QUERY_CHARACTERS)}`
  }
  const position = characters.findIndex((character) => isControl(character.codePointAt(0) ?? 0))
  if (position === -1) return undefined
  const code = characters[position]?.codePointAt(0) ?? 0
  return `the query holds the control character ${codePointName(code)} at character ${String(position + 1)}`
}

/** `value` as text without its control characters, cut at `max` characters. */
const cutText = (value: unknown, max: number): string =>
  typeof value === 'string'
    ? Array.from(value.slice(0, max * 2))
        .filter((character) => !isControl(character.codePointAt(0) ?? 0))
        .slice(0, max)
        .join('')
    : ''

/** The result's address, when it is an `http` or `https` URL. */
const webAddress = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined
  const url = URL.parse(value)
  return url !== null && (url.protocol === 'http:' || url.protocol === 'https:')
    ? url.href
    : undefined
}

/** One result of the service, rebuilt, or `undefined` when it is dropped. */
const resultOf = (item: unknown): SearchResult | undefined => {
  if (item === null || typeof item !== 'object' || Array.isArray(item)) return undefined
  const fields = item as Readonly<Record<string, unknown>>
  const url = webAddress(Object.hasOwn(fields, 'url') ? fields['url'] : undefined)
  if (url === undefined) return undefined
  return {
    title: cutText(Object.hasOwn(fields, 'title') ? fields['title'] : undefined, MAX_RESULT_TITLE),
    url,
    snippet: cutText(
      Object.hasOwn(fields, 'content') ? fields['content'] : undefined,
      MAX_RESULT_SNIPPET
    ),
  }
}

/**
 * The first `limit` usable results of the service's JSON answer (already
 * parsed), or why the answer is not a search answer.
 */
export const searchResultsOf = (
  answer: unknown,
  limit: number
): SearchReading<readonly SearchResult[]> => {
  const results =
    answer !== null && typeof answer === 'object' && !Array.isArray(answer)
      ? (answer as Readonly<Record<string, unknown>>)['results']
      : undefined
  if (!Array.isArray(results)) {
    return { ok: false, reason: 'the search service answered JSON without a results list' }
  }
  const kept = results
    .map(resultOf)
    .filter((result): result is SearchResult => result !== undefined)
    .slice(0, limit)
  return { ok: true, value: kept }
}
