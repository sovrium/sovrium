/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { REPORTED_TEXT_MAX } from './browser-page-runtime'
import { hideSecretsIn } from './browser-secret-text'
import type { BrowserLocator } from '@/application/ports/services/browser-driver'

/**
 * A browser agent's locator matches the page as its model reads it. The words
 * of a `text`, `label`, `placeholder` or `role` name locator are compared, in
 * the engine, with each element's text once every secret remembered for the
 * page reads `***` in it, as the outline shows it: an element holding the words
 * only through text the model reads as `***` holds nothing, for every rule the
 * page applies after (the innermost element holding a text, the search inside
 * components only when nothing outside matches, the count, `nth`). An element
 * matches only when its text holds the words both as the page shows it and as
 * the model reads it, so `***` in the words matches no hidden secret.
 *
 * The page script answers the texts it compared (`PageMatch.texts`); the
 * engine decides here, so no secret is handed to the page for this. Pure.
 */

const norm = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** The words a locator compares with a match's text, and how; `undefined` when it compares none. */
const wordsOf = (
  locator: BrowserLocator
): { readonly words: string; readonly exact: boolean } | undefined => {
  const words =
    locator.text ??
    locator.placeholder ??
    locator.label ??
    (locator.role === undefined ? undefined : locator.name)
  if (words === undefined) return undefined
  // A `text` locator's words are sought in every element holding them, the innermost
  // decided after (and `exact` checked there): always as a part of the element's text.
  return { words: norm(words), exact: locator.exact === true && locator.text === undefined }
}

/** Whether a locator with words compares them with the page's text. */
export const comparesWords = (locator: BrowserLocator): boolean =>
  locator.selector === undefined && locator.testId === undefined && wordsOf(locator) !== undefined

/** Whether `text`, as the model reads it, matches `words` as the page script compares them. */
const readsAsMatch = (
  text: string,
  secrets: readonly string[],
  wanted: { readonly words: string; readonly exact: boolean }
): boolean => {
  // A text cut by the page cannot be read whole: it is not taken as matching.
  if (text.length > REPORTED_TEXT_MAX) return false
  const read = norm(hideSecretsIn(text, secrets))
  return wanted.exact
    ? read === wanted.words
    : read.toLowerCase().includes(wanted.words.toLowerCase())
}

/**
 * The positions, among the elements the page reported, of those that hold
 * `locator`'s words only through a secret: none of their compared texts
 * matches once the secrets read `***`. The page then leaves them out before it
 * decides anything from them.
 */
export const matchesThroughSecrets = (
  locator: BrowserLocator,
  texts: readonly (readonly string[])[],
  secrets: readonly string[]
): readonly number[] => {
  const wanted = wordsOf(locator)
  if (wanted === undefined || secrets.length === 0) return []
  return texts.flatMap((compared, i) =>
    compared.some((text) => readsAsMatch(text, secrets, wanted)) ? [] : [i]
  )
}
