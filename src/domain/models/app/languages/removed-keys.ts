/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The keys removed from `languages` (the app's languages and how a reader
 * picks one), and what replaces each.
 *
 * Each entry is the pattern of the node that held the key (`languages`, or a
 * node under it) and, for each key removed there, the sentence that names its
 * replacement. The decoder refuses the key as excess; this module only
 * supplies the sentence appended to that refusal.
 *
 * `persistSelection` could turn off remembering the reader's language choice.
 * The choice is now always remembered, in the browser, in the cookie the
 * server reads and on a signed-in account.
 */

/** One node shape and the keys removed from it, each with its migration sentence. */
type RemovedOnNode = readonly [node: RegExp, removed: ReadonlyMap<string, string>]

/** Keys removed from `languages` or a node under it. */
const REMOVED_IN_LANGUAGES: readonly RemovedOnNode[] = [
  [
    /^languages$/,
    new Map([
      [
        'persistSelection',
        "`persistSelection` has been removed from `languages`: a reader's language choice is now always remembered, in the browser, in the cookie the server reads and on a signed-in account. A `/{lang}/` address still opens that language. Delete the key.",
      ],
    ]),
  ],
]

/**
 * The migration message for a key removed from `languages`, or `undefined` when
 * this module has nothing to say about it.
 *
 * @param path - Dotted path of the NODE holding the key, e.g. `languages`.
 * @param key - The property name the author wrote.
 */
export const migrationHintForRemovedLanguagesKey = (
  path: string,
  key: string
): string | undefined =>
  REMOVED_IN_LANGUAGES.find(([node, removed]) => node.test(path) && removed.has(key))?.[1].get(key)

/** Every removed key with its message, for the test that pins each message. @internal */
export const REMOVED_LANGUAGES_HINTS: readonly (readonly [key: string, hint: string])[] =
  REMOVED_IN_LANGUAGES.flatMap(([, removed]) => [...removed.entries()])
