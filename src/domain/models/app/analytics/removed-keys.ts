/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The keys removed from `analytics` (the app's built-in, first-party
 * analytics), and what replaces each.
 *
 * Each entry is the pattern of the node that held the key (`analytics`, or a
 * node under it) and, for each key removed there, the sentence that names its
 * replacement. The decoder refuses the key as excess; this module only
 * supplies the sentence appended to that refusal.
 *
 * The two privacy-signal switches could only turn a visitor's opt-out off,
 * and the session window only moved a counting mechanism: the engine now
 * honours both signals and counts a 30-minute session on every road.
 */

/** One node shape and the keys removed from it, each with its migration sentence. */
type RemovedOnNode = readonly [node: RegExp, removed: ReadonlyMap<string, string>]

/** Keys removed from `analytics` or a node under it. */
const REMOVED_IN_ANALYTICS: readonly RemovedOnNode[] = [
  [
    /^analytics$/,
    new Map([
      [
        'respectDoNotTrack',
        '`respectDoNotTrack` has been removed from `analytics`: a visitor whose browser sends Do Not Track (`DNT: 1`) is never recorded, on every app. Delete the key.',
      ],
      [
        'respectGlobalPrivacyControl',
        '`respectGlobalPrivacyControl` has been removed from `analytics`: a visitor whose browser sends Global Privacy Control (`Sec-GPC: 1`) is never recorded, on every app. Delete the key.',
      ],
      [
        'sessionTimeout',
        "`sessionTimeout` has been removed from `analytics`: one visitor's events within 30 minutes always count as one session. Delete the key.",
      ],
    ]),
  ],
]

/**
 * The migration message for a key removed from `analytics`, or `undefined` when
 * this module has nothing to say about it.
 *
 * @param path - Dotted path of the NODE holding the key, e.g. `analytics`.
 * @param key - The property name the author wrote.
 */
export const migrationHintForRemovedAnalyticsKey = (
  path: string,
  key: string
): string | undefined =>
  REMOVED_IN_ANALYTICS.find(([node, removed]) => node.test(path) && removed.has(key))?.[1].get(key)

/** Every removed key with its message, for the test that pins each message. @internal */
export const REMOVED_ANALYTICS_HINTS: readonly (readonly [key: string, hint: string])[] =
  REMOVED_IN_ANALYTICS.flatMap(([, removed]) => [...removed.entries()])
