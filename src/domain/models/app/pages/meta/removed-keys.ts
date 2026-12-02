/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The keys removed from a page's `meta` (title, description, social cards and
 * the head tags a page declares), and what replaces each.
 *
 * A key inside `meta.analytics` sits in an open record the decoder does not
 * refuse as excess; such a key needs its own semantic check, and this module
 * only words the sentence.
 *
 * A removal adds one entry: the pattern of the node that held the key
 * (`pages[N].meta`, or a node under it) and, for each key removed there, the
 * sentence that names its replacement. The decoder refuses the key as excess;
 * this module only supplies the sentence appended to that refusal.
 */

/** One node shape and the keys removed from it, each with its migration sentence. */
type RemovedOnNode = readonly [node: RegExp, removed: ReadonlyMap<string, string>]

/** Keys removed from `pages[].meta` or a node under it. */
const REMOVED_IN_PAGE_META: readonly RemovedOnNode[] = [
  [
    /^pages\[\d+\]\.meta$/,
    new Map([
      [
        'preload',
        "`preload` has been removed from a page's `meta`: the engine now preloads the font file the page draws with and fetches its first image first. Delete the key; a head element of your own still goes in `meta.customElements`.",
      ],
      [
        'dnsPrefetch',
        "`dnsPrefetch` has been removed from a page's `meta`: the engine now connects early to each outside origin the page loads a script, a stylesheet or fonts from. Delete the key; a `link` tag of your own still goes in `meta.customElements`.",
      ],
    ]),
  ],
]

/**
 * The sentence refusing `dnsPrefetch` on a `meta.analytics` provider. That key
 * sits in an open record the decoder does not refuse as excess, so the check in
 * `analytics-validation.ts` words its refusal with this sentence.
 */
export const REMOVED_ANALYTICS_PROVIDER_DNS_PREFETCH_HINT =
  "`dnsPrefetch` has been removed from analytics providers: the engine now connects early to the origin of a provider's `scripts`, once the visitor's consent allows it. Delete the key."

/**
 * The migration message for a key removed from `pages[].meta`, or `undefined` when
 * this module has nothing to say about it.
 *
 * @param path - Dotted path of the NODE holding the key, e.g. `pages[0].meta`.
 * @param key - The property name the author wrote.
 */
export const migrationHintForRemovedPageMetaKey = (path: string, key: string): string | undefined =>
  REMOVED_IN_PAGE_META.find(([node, removed]) => node.test(path) && removed.has(key))?.[1].get(key)

/** Every removed key with its message, for the test that pins each message. @internal */
export const REMOVED_PAGE_META_HINTS: readonly (readonly [key: string, hint: string])[] =
  REMOVED_IN_PAGE_META.flatMap(([, removed]) => [...removed.entries()])
