/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a `computer/search` walk matches and how it answers (ADR-115 D3, D5).
 *
 * The walk itself is the engine's (`infrastructure/computer`); what decides
 * which names match, how the matches are ordered and how much of them a step
 * answers lives here, pure. Only names are compared: the text inside a file is
 * never read.
 *
 * The bounds are the engine's, never keys (ADR-069): a window of
 * {@link SEARCH_WINDOW} results, a walk no deeper than {@link SEARCH_MAX_DEPTH}
 * subfolders, reading at most {@link SEARCH_MAX_ENTRIES} entries and running at
 * most {@link SEARCH_MAX_MS}. A walk a bound stopped says which. Hidden names
 * are the `folder` trigger's (`isHiddenName`), for files and folders alike.
 */

/** The most results a step answers; the true total is said beside them. */
export const SEARCH_WINDOW = 50

/** The deepest subfolder a walk enters, the folder itself being depth 0. */
export const SEARCH_MAX_DEPTH = 32

/** The most entries (files, subfolders, links) a walk reads. */
export const SEARCH_MAX_ENTRIES = 200_000

/** The longest a walk runs, in milliseconds. */
export const SEARCH_MAX_MS = 10_000

/** Which of the engine's bounds stopped a walk early. */
export type SearchStop = 'depth' | 'entries' | 'time'

/** One file a walk matched: its place in the folder, its name, its size and when it changed. */
export interface SearchMatch {
  /** Relative to the folder, `/`-separated. */
  readonly path: string
  readonly name: string
  readonly size: number
  /** Epoch milliseconds. */
  readonly modifiedAtMs: number
}

/** What a search step answers. */
export interface SearchAnswer {
  readonly results: readonly {
    readonly path: string
    readonly name: string
    readonly size: number
    readonly modifiedAt: string
  }[]
  readonly total: number
  readonly more: boolean
  readonly stoppedEarly: boolean
  readonly stoppedBy?: SearchStop
}

/** A text compared without letter case or accents: `Relevé` and `RELEVE` are the same word. */
export const foldForSearch = (text: string): string =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** The words of a rendered query, folded; empty words are dropped. */
export const searchWords = (query: string): readonly string[] =>
  foldForSearch(query)
    .split(/\s+/u)
    .filter((word) => word !== '')

/** The folded extensions a step keeps, or `undefined` for every type. */
export const searchFileTypes = (fileTypes: unknown): ReadonlySet<string> | undefined => {
  if (!Array.isArray(fileTypes)) return undefined
  const types = fileTypes
    .filter((type): type is string => typeof type === 'string' && type !== '')
    .map((type) => type.replace(/^\./, '').toLowerCase())
  return types.length === 0 ? undefined : new Set(types)
}

/** Whether `name` holds every word, and is of one of `fileTypes` when some are named. */
export const searchNameMatches = (
  name: string,
  words: readonly string[],
  fileTypes: ReadonlySet<string> | undefined
): boolean => {
  if (fileTypes !== undefined) {
    const dot = name.lastIndexOf('.')
    if (dot <= 0 || !fileTypes.has(name.slice(dot + 1).toLowerCase())) return false
  }
  const folded = foldForSearch(name)
  return words.every((word) => folded.includes(word))
}

/** Newest first; two files changed at the same instant in path order. */
const newestFirst = (a: SearchMatch, b: SearchMatch): number =>
  b.modifiedAtMs - a.modifiedAtMs || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)

/** The answer of a walk: the first window of its matches, newest first, with their true total. */
export const searchAnswer = (
  matches: readonly SearchMatch[],
  stoppedBy: SearchStop | undefined
): SearchAnswer => {
  const window = matches.toSorted(newestFirst).slice(0, SEARCH_WINDOW)
  return {
    results: window.map((match) => ({
      path: match.path,
      name: match.name,
      size: match.size,
      modifiedAt: new Date(match.modifiedAtMs).toISOString(),
    })),
    total: matches.length,
    more: matches.length > SEARCH_WINDOW,
    stoppedEarly: stoppedBy !== undefined,
    ...(stoppedBy === undefined ? {} : { stoppedBy }),
  }
}
