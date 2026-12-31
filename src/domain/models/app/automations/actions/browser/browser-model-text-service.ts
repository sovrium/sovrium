/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { parseUrl } from '@/domain/kernel/url/parse-url'

/**
 * Every text a MODEL wrote in a value it handed the engine: the arguments of
 * a browser agent's tool call, or the locator a self-healing suggestion
 * answered with. The engine compares each of them with the secrets typed on
 * the page before the value is used, so it lists all of them:
 *
 * - every string, wherever it sits (a locator field, a fill's text, a choice,
 *   a key, an address, an answer, a result field, an array item), and every
 *   key of an object, since an error may quote a key it does not know;
 * - each string also percent-decoded, and decoded with `+` read as a space,
 *   as a site reads an address it receives and may repeat it;
 * - a string that is an address also as the browser and the engine read it
 *   (`new URL`): its host lowercased and its wide or circled digits and
 *   letters made plain, as an error naming the host quotes it;
 * - every number, as written and plus one, as an error counts a match from
 *   one (`nth: 4` is "match 5").
 *
 * Each text is compared on its own: two fields are never joined into one.
 * Pure.
 */

/** `text` percent-decoded, or `undefined` when it holds no valid encoding. */
const decoded = (text: string): string | undefined => {
  try {
    return decodeURIComponent(text)
  } catch {
    return undefined
  }
}

/** `text` as the URL parser writes it, when it is an address spelled otherwise. */
const parsedAddress = (text: string): readonly string[] => {
  const href = parseUrl(text)?.href
  return href === undefined || href === text ? [] : [href]
}

/** A string as written and as an address would carry it, decoded. */
const spellingsOf = (text: string): readonly string[] =>
  [text, ...parsedAddress(text)].flatMap((written) => [
    written,
    ...[decoded(written), decoded(written.replace(/\+/g, ' '))].filter(
      (spelling): spelling is string => spelling !== undefined
    ),
  ])

/** The texts of one value, its nested ones included, in no particular order. */
const textsOf = (value: unknown): readonly string[] => {
  if (typeof value === 'string') return spellingsOf(value)
  if (typeof value === 'number' && Number.isFinite(value)) {
    return [String(value), String(value + 1)]
  }
  if (Array.isArray(value)) return value.flatMap(textsOf)
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([key, inner]) => [...spellingsOf(key), ...textsOf(inner)])
  }
  return []
}

/** Every text a model wrote in `value`, each once, none empty. */
export const textsWrittenIn = (value: unknown): readonly string[] => [
  ...new Set(textsOf(value).filter((text) => text !== '')),
]
